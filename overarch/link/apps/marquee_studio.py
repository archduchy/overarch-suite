"""Studio windows, looked at from outside: how much memory they take, which versions of a place Roblox has, how to open one.
Nothing here opens, closes or changes a Studio window. place_versions asks Roblox through Studio's own MCP program, and only
when a session calls it; the one address it can ask for is the list of a place's versions."""
from __future__ import annotations

import ctypes
import json
import os
import queue
import re
import statistics
import subprocess
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

from ..safe import NO_CONSOLE, Job, Refused, choice, flag, line, log, obj, when
from ..tool import Tool
from .marquee_places import GAME, PLACE, own_locks_or_why, held_places, own_rule
from .marquee_store import Turn, ago, clock, full, game_of, load, place_of, save, store

GB = 1 << 30
STUDIO, HELPER = "robloxstudiobeta.exe", "studiomcp.exe"


# ---- memory ------------------------------------------------------------------------------------------------------------------
class _Info(ctypes.Structure):  # PERFORMANCE_INFORMATION, in pages
    _fields_ = [("cb", W.DWORD)] + [(n, ctypes.c_size_t) for n in ("commit", "limit", "peak", "ram", "free", "cache", "k1", "k2", "k3", "page")] + \
        [(n, W.DWORD) for n in ("handles", "processes", "threads")]


class _Mem(ctypes.Structure):  # PROCESS_MEMORY_COUNTERS_EX
    _fields_ = [("cb", W.DWORD), ("faults", W.DWORD)] + [(n, ctypes.c_size_t) for n in ("peakws", "ws", "a", "b", "c", "d", "commit", "peak", "private")]


def measure() -> dict:
    """Bytes: free and all RAM, what Windows can still promise (commit), and each Studio's own. Asks Windows, touches nothing."""
    from hub import winapi
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.argtypes, k.OpenProcess.restype = [W.DWORD, W.BOOL, W.DWORD], W.HANDLE
    k.K32GetProcessMemoryInfo.argtypes = [W.HANDLE, ctypes.c_void_p, W.DWORD]
    k.K32GetPerformanceInfo.argtypes = [ctypes.c_void_p, W.DWORD]
    k.CloseHandle.argtypes = [W.HANDLE]
    i = _Info()
    i.cb = ctypes.sizeof(i)
    if not k.K32GetPerformanceInfo(ctypes.byref(i), i.cb):
        raise Refused("Windows doesn't say how much memory is free right now.")
    titles: dict = {}
    for w in winapi.top_windows():
        if w["title"].endswith("Roblox Studio"):
            titles.setdefault(w["pid"], w["title"][:-len("Roblox Studio")].rstrip(" -"))
    found = []
    for pid, name in winapi.process_names().items():
        if name != STUDIO:
            continue
        h = k.OpenProcess(winapi.QUERY, False, pid)
        if not h:
            continue
        try:
            m = _Mem()
            m.cb = ctypes.sizeof(m)
            if k.K32GetProcessMemoryInfo(h, ctypes.byref(m), m.cb):
                found.append({"pid": pid, "title": titles.get(pid, ""), "ram": m.ws, "commit": m.commit})
        finally:
            k.CloseHandle(h)
    return {"ram_free": i.free * i.page, "ram": i.ram * i.page, "commit_free": max(0, i.limit - i.commit) * i.page, "commit_limit": i.limit * i.page, "studios": found}


def fits(m: dict, play=False) -> dict:
    """An estimate. What a Studio promises itself (commit) says more than what it holds right now: Windows moves the rest out."""
    typical = statistics.median([s["commit"] for s in m["studios"]] or [6 * GB])
    commit = max(5 * GB, typical) * (1.6 if play else 1)
    ram = (7 if play else 4) * GB
    by_ram, by_commit = max(0, m["ram_free"] - 2 * GB) / ram, max(0, m["commit_free"] - 6 * GB) / commit
    return {"fit": int(min(by_ram, by_commit)), "short": "free memory" if by_ram <= by_commit else "the memory Windows can still promise (its page file)", "ram": ram, "commit": commit}


def _gb(b) -> str:
    return f"{b / GB:.1f} GB"


def studios_fit(app, a, cancel) -> dict:
    m = measure()
    play = a.get("to") == "play"
    f = fits(m, play)
    say = {0: "None fits now", 1: "One more fits"}.get(f["fit"], f"{f['fit']} more fit")
    rows = [f"- {s['title'] or 'no place open, or still loading'}: {_gb(s['commit'])} asked for, {_gb(s['ram'])} in memory now" for s in sorted(m["studios"], key=lambda s: -s["commit"])]
    text = f"{say} ({'for a playtest' if play else 'to edit'})" + (f"; what is short is {f['short']}." if f["fit"] < 2 else ".") + \
        f"\nFree: {_gb(m['ram_free'])} of {_gb(m['ram'])} memory, and Windows can still promise {_gb(m['commit_free'])} of {_gb(m['commit_limit'])}." + \
        f"\nCounted for one more: {_gb(f['ram'])} memory and {_gb(f['commit'])} promised, with 2 GB and 6 GB left for everything else. An estimate: big maps take more." + \
        (f"\nOpen Studio windows, {len(rows)}:\n" + "\n".join(rows) if rows else "\nNo Studio is open.") + \
        ("\nWait, or ask the session that no longer needs its place (places_now) to close it. Never close another one's window." if not f["fit"] else "")
    return {"text": text, "data": {"fit": f["fit"], "ram_free": m["ram_free"], "commit_free": m["commit_free"], "studios": m["studios"]}}


# ---- versions ------------------------------------------------------------------------------------------------------------------
def command() -> list[str]:
    """Studio's own MCP program, as Roblox installs it."""
    top = Path(os.environ.get("LOCALAPPDATA", "")) / "Roblox" / "Versions"
    try:
        every = sorted(top.glob("*/StudioMCP.exe"), key=lambda p: p.stat().st_mtime)
    except OSError:
        every = []
    if not every:
        raise Refused("Studio's MCP program isn't on this PC, so the versions can't be read.")
    return [str(every[-1])]


def running() -> bool:
    """Studio is open and some session's MCP program too. Without one ours would become the centre the others connect to."""
    from hub import winapi
    names = set(winapi.process_names().values())
    return STUDIO in names and HELPER in names


class Mcp:
    """Two questions and no more: which places are open, and a place's versions."""

    def __init__(self, seconds: float, cancel=None):
        self.end, self.cancel, self.n, self.q = time.monotonic() + seconds, cancel, 0, queue.Queue()
        try:
            self.p = subprocess.Popen(command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=NO_CONSOLE)
        except OSError as e:
            raise Refused(f"Studio's MCP program could not be started ({e.strerror or type(e).__name__}).") from None
        self.job = Job(self.p)
        if self.job.loose and self.p.poll() is None:
            log(f"Studio's connection: its own programs are not tied to it: {self.job.loose}")
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()

    def __enter__(self):
        try:
            self._ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "checkpoint-versions", "version": "1"}})
            self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})
            return self
        except BaseException:
            self.__exit__()
            raise

    def __exit__(self, *a):
        try:
            self.p.stdin.close()
            self.p.wait(2)
        except (OSError, subprocess.TimeoutExpired):
            pass
        self.job.close()
        try:
            self.p.wait(2)
        except subprocess.TimeoutExpired:
            pass
        self.reader.join(2)
        if not self.reader.is_alive():
            self.p.stdout.close()

    def _read(self):
        for raw in self.p.stdout:
            try:
                m = json.loads(raw.decode("utf-8", "replace"))
            except (ValueError, RecursionError):
                continue
            if isinstance(m, dict):
                self.q.put(m)
        self.q.put(None)

    def _send(self, m):
        try:
            self.p.stdin.write((json.dumps(m) + "\n").encode())
            self.p.stdin.flush()
        except (OSError, ValueError):
            raise Refused("Studio's MCP program ended.") from None

    def _ask(self, method, params) -> dict:
        self.n += 1
        self._send({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params})
        while True:
            if self.cancel is not None and self.cancel.is_set():
                raise Refused("Cancelled.")
            if time.monotonic() > self.end:
                raise Refused("Studio didn't answer in time.")
            try:
                m = self.q.get(timeout=0.2)
            except queue.Empty:
                continue
            if m is None:
                raise Refused("Studio's MCP program ended.")
            if m.get("id") == self.n:
                if "error" in m:
                    raise Refused(f"Studio said: {line(m['error'], 200)}")
                return m.get("result") or {}

    def _tool(self, name, args) -> str:
        r = self._ask("tools/call", {"name": name, "arguments": args})
        said = "".join(c.get("text", "") for c in r.get("content", []) if isinstance(c, dict))
        if r.get("isError"):
            raise Refused(f"Studio said: {line(said, 250)}")
        return said

    def studios(self) -> list[dict]:
        d = _json(self._tool("list_roblox_studios", {}))
        return [s for s in d.get("studios") or [] if isinstance(s, dict) and s.get("id")]

    def versions(self, studio: str, place: int) -> list[dict]:
        d = _json(self._tool("open_cloud_invoke", {"studio_id": studio, "method": "GET", "endpoint": f"/assets/v1/assets/{int(place)}/versions?maxPageSize=50", "scopes": ["asset:read"]}))
        body = d.get("body", d)
        body = _json(body) if isinstance(body, str) else body
        if not isinstance(body, dict) or not isinstance(body.get("assetVersions"), list):
            raise Refused(f"Roblox gave no list: {line(body, 200)}")
        out = []
        for v in body["assetVersions"]:
            m = re.search(r"/(\d{1,9})$", str(v.get("path", ""))) if isinstance(v, dict) else None
            if m:
                out.append({"n": int(m[1]), "at": line(v.get("createTime"), 40), "live": v.get("published") is True})
        return sorted(out, key=lambda v: -v["n"])


def _json(t: str) -> dict:
    try:
        d = json.loads(t[t.index("{"):t.rindex("}") + 1])
        return d if isinstance(d, dict) else {}
    except (ValueError, RecursionError):
        raise Refused("Studio's answer could not be read.") from None


def kept_versions(g: dict) -> dict:
    """{place id as text: {newest, newest_at, live, live_at, read}}: the last result, however old."""
    with Turn(store("versions")):
        d = load(store("versions", f"{g['id']}.json")).get("places")
    return d if isinstance(d, dict) else {}


def _fetch(g: dict, cancel) -> tuple[dict, dict]:
    """(new results, {place id: why not})."""
    ours = {str(p["id"]) for p in g["places"]}
    if not ours:
        raise Refused(f"{g['name']} has no place in Checkpoint's list.")
    if not running():
        raise Refused("Studio isn't open here, or no session is connected to it")
    got, bad = {}, {}
    with Mcp(45, cancel) as s:
        studio = next((x["id"] for x in s.studios() if str(x.get("placeId")) in ours), None)
        if not studio:
            raise Refused(f"no place of {g['name']} is open in Studio")
        for p in g["places"]:
            try:
                v = s.versions(studio, p["id"])
                live = next((x for x in v if x["live"]), None)
                got[str(p["id"])] = {"newest": v[0]["n"] if v else None, "newest_at": v[0]["at"] if v else "", "live": live and live["n"], "live_at": live["at"] if live else "",
                                     "looked": len(v), "read": time.time()}
            except Refused as e:
                bad[str(p["id"])] = str(e)
                if time.monotonic() > s.end or (cancel is not None and cancel.is_set()):
                    break
    return got, bad


def place_versions(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    why, bad = "", {}
    if not a.get("stored"):
        try:
            got, bad = _fetch(g, cancel)
            if not got:
                raise Refused(next(iter(bad.values()), "Roblox gave nothing"))
            with Turn(store("versions")):
                f = store("versions", f"{g['id']}.json")
                d = load(f)
                old = d.get("places") if isinstance(d.get("places"), dict) else {}
                for k, v in got.items():
                    if v["live"] is None and old.get(k, {}).get("live"):  # published longer ago than the list goes back
                        v.update(live=old[k]["live"], live_at=old[k]["live_at"], live_old=True)
                save(f, {"places": {**old, **got}})
        except Refused as e:
            if cancel is not None and cancel.is_set():
                raise
            why = str(e).rstrip(".")
    kept = kept_versions(g)
    if not kept:
        raise Refused(f"No versions known for {g['name']} yet" + (f": {why}" if why else "") + ". Open one of its places in Studio (place_open_help), then call this again.")
    rows, data = [], []
    for p in g["places"]:
        v = kept.get(str(p["id"]))
        if not v:
            rows.append(f"- {p['name']} ({p['id']}): not known" + (f" ({bad[str(p['id'])]})" if str(p["id"]) in bad else ""))
            continue
        live = f"live {v['live']}" + (f" ({when(v['live_at'])})" if v.get("live_at") else "") if v.get("live") else f"no published one among the newest {v.get('looked', 50)}"
        state = "" if not v.get("live") else ", the same" if v["live"] == v["newest"] else f", {v['newest'] - v['live']} newer than live"
        rows.append(f"- {p['name']} ({p['id']}): newest save {v['newest']} ({when(v['newest_at'])}), {live}{state}" + (f". Read {ago(time.time() - v['read'])}" if time.time() - v["read"] > 120 else "")
                    + (f"; not read now: {bad[str(p['id'])]}" if str(p["id"]) in bad else ""))
        data.append({"place": p["id"], "name": p["name"], **v})
    head = f"{g['name']}, versions " + (f"as last read; not read now: {why}." if why else "as last read." if a.get("stored") else "read from Roblox now.")
    return {"text": head + "\n" + "\n".join(rows), "data": {"game": g["id"], "fresh": not why and not a.get("stored"), "places": data}}


# ---- opening a place: said, never done -------------------------------------------------------------------------------------------
def place_open_help(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    m = measure()
    f = fits(m)
    there = next(iter(held_places({p["id"]})), None)
    now = [f"“{h['who']}” holds it until {clock(h['until'])}" for h in there["holders"]] if there else []
    own, why = own_locks_or_why(app, g, p["id"]) if g else ([], "")
    now += [f"“{x['who']}” in the game's own lock since {clock(x['since'])}" + (" (maybe left over)" if x["state"] == "old" else "") for x in own if x["state"] != "waiting"]
    now += [f"not known, the game's own lock: {why}"] if why else []
    uni = p["universe"] if type(p["universe"]) is int else None
    link = f"roblox-studio:1+launchmode:edit+task:EditPlace+placeId:{p['id']}" + (f"+universeId:{uni}" if uni else "")
    call = json.dumps({"studio_id": "<id>", "place_id": p["id"], **({"universe_id": uni} if uni else {})})
    steps = [
        f"Lock: place_lock {json.dumps({'place': str(p['id']), 'who': '<your name>', 'for': '<what>', 'mode': 'write'})}. Go on only when it says “Yours”.",
        f"Studio MCP `list_roblox_studios` {{}}. An entry with placeId {p['id']}: it is open already, use its id and never close it, it isn't yours.",
        f"An entry without a place (start page): `open_place` {call}. It comes back when the place is open.",
        f"No free Studio: in PowerShell, Start-Process \"{link}\", then `list_roblox_studios` every 10 seconds, up to 3 minutes, until placeId {p['id']} is there." if uni else
        "No free Studio: ask the owner to open one; the place's universe isn't in Checkpoint's list, so there is no link for it.",
        "`get_studio_state` {\"studio_id\": \"<id>\"}: Edit mode, then work. Ids change when a place opens or closes: take the id from the list, by placeId, before each piece of work.",
        "Finished: `save_place` if you changed something, then `close_place` {\"studio_id\": \"<id>\"}, only if YOU opened it. Then place_release with `saved`.",
    ]
    if not f["fit"]:
        first = f"STOP: no further Studio fits now ({_gb(m['ram_free'])} free, short is {f['short']}). Only step 2 is all right: use it if it is open already."
    else:
        first = f"Memory: {f['fit']} more fit."
    return {"text": f"To open {full(g, p)}. Nothing was opened by this tool.{' Note: ' + p['note'] if p['note'] else ''}\n{first}\nThere now: {'; '.join(now) or 'nobody known'}. {own_rule(app, g, p['id'])}\n"
                    + "\n".join(f"{n}. {s}" for n, s in enumerate(steps, 1)) + "\nPublishing stays the owner's.",
            "data": {"place": p["id"], "universe": uni, "fit": f["fit"], "taken": bool(now), "link": link}}


TOOLS = [
    Tool("studios_fit", "How many more Studio windows fit in memory now, and what each open one takes. Look before you open one.",
         obj(to=choice("what for; a playtest takes more", "edit", "play")), studios_fit),
    Tool("place_versions", "Newest saved and newest published version of each of a game's places, read from Roblox through Studio (reads only, no key; one of its places has to be open). "
         "Otherwise the last result with its time.", obj(("game",), game=GAME, stored=flag("only the last result, ask nobody")), place_versions),
    Tool("place_open_help", "The exact steps and calls to open a place in Studio, wait for it and close it again, with memory and locks looked at first. Opens nothing itself.",
         obj(("place",), place=PLACE, game=GAME), place_open_help),
]
