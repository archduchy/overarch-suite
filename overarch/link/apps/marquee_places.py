"""Who works in which Studio place: one lock for all sessions of all games, and a look at the locks games still keep themselves.

One file per place in data/link/places/. A lock ends by itself at its time; a crash leaves nothing that has to be cleaned up.
Only a hash of a holder's token is kept, so reading the file gives nobody the lock."""
from __future__ import annotations

import hashlib
import re
import secrets
import time
from pathlib import Path

from ..safe import Refused, choice, flag, line, number, obj, text
from ..tool import Tool
from .marquee_store import Turn, ago, clock, folder_of, full, game_of, games, known, load, place_of, save, store, words

LONGEST = 60         # minutes one lock or refresh can last
TICKET = 15 * 60     # a waiter that hasn't asked again for this long leaves the queue
GRACE = 3 * 60       # once the place is free, the first in the queue has it to itself for this long
QUEUE = 20
OLD_LOG = 3 * 3600   # a hand-written WRITING line older than this no longer counts as somebody there
BOTH = {("read", "read"), ("read", "play"), ("play", "read")}  # what goes side by side; writing goes with nothing
DOES = {"write": "writing", "play": "playtesting", "read": "reading"}


# ---- the shared lock ---------------------------------------------------------------------------------------------------------
def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()[:32]


def _file(p: dict) -> Path:
    return store("places", f"{p['id']}.json")


def _clash(a: str, b: str) -> bool:
    return (a, b) not in BOTH


def _tidy(d: dict, now: float) -> dict:
    """Takes out what has run out. A time too far ahead (the PC's clock was wrong) has run out too."""
    keep = []
    for h in d.get("holders", []):
        if now < h["until"] <= now + LONGEST * 60 + 5:
            keep.append(h)
        else:
            d["freed"] = max(d.get("freed", 0), min(h["until"], now))
            d["last"] = {"who": h["who"], "mode": h["mode"], "at": min(h["until"], now), "how": "ran out"}
    d["holders"] = keep
    d["queue"] = [w for w in d.get("queue", []) if -5 <= now - w["seen"] <= TICKET]
    return d


def _why_not(d: dict, me: dict, foreign: list, now: float) -> tuple[str, int]:
    """("" when it is free for me, how many wait before me)."""
    busy = [h for h in d["holders"] if h["id"] != me["id"] and _clash(h["mode"], me["mode"])]
    older = []
    for w in d["queue"]:
        if w["id"] == me["id"]:
            break
        if not _clash(w["mode"], me["mode"]):
            continue
        held = foreign or any(_clash(h["mode"], w["mode"]) for h in d["holders"])
        # who could have it now but doesn't come only keeps the others waiting for a moment, one after the other
        if held or now <= d.get("freed", 0) + GRACE * (len(older) + 1):
            older.append(w)
    if busy:
        return "; ".join(f"“{h['who']}” is {DOES[h['mode']]} there ({h['why']}) until {clock(h['until'])}" for h in busy), len(older)
    if foreign:
        return "; ".join(f"“{x['who']}” holds it in the game's own lock ({x['how']}), since {clock(x['since'])}" for x in foreign), len(older)
    if older:
        return f"“{older[0]['who']}” was first and has until {clock(max(now, d.get('freed', 0)) + GRACE)} to take it", len(older)
    return "", 0


def _waits(d: dict, me: str) -> str:
    n = [w for w in d["queue"] if w["id"] != me]
    return f" {len(n)} waiting (first: “{n[0]['who']}”, {DOES[n[0]['mode']]}): release it as soon as your Studio step ends." if n else ""


def place_lock(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    who, why, mode, minutes = words(a["who"], 80), words(a["for"], 200), a["mode"], a.get("minutes", 15)
    token, end = a.get("token") or secrets.token_hex(8), time.monotonic() + a.get("wait", 0)
    me = {"id": _hash(token), "who": who, "why": why, "mode": mode, "minutes": minutes}
    f, said, first = _file(p), "", True
    while True:
        own = own_locks(app, g, p["id"]) if g else []
        there = [x for x in own if x["state"] == "held" and x["place"] == p["id"] and _clash(x["mode"], mode)]
        theirs = [x for x in there if not a.get("own_lock_is_mine") and x["who"].strip() != who]
        with Turn(store("places")):
            now = time.time()
            d = _tidy(load(f), now)
            if d.pop("damaged", None):
                said += "This place's lock file was damaged and is put aside, so who was there before is not known: look at the place first. "
            d.update(place=p["id"], name=full(g, p))
            mine = next((h for h in d["holders"] if h["id"] == me["id"]), None)
            if mine and mine["mode"] != mode:
                raise Refused(f"You hold it for {DOES[mine['mode']]}. Release it first, then ask for {DOES[mode]}.")
            wait = next((w for w in d["queue"] if w["id"] == me["id"]), None)
            if first and a.get("token") and not mine and not wait:
                said += "Your old number was no longer in the queue, so you got a new place in it. "
            if theirs:
                d["freed"] = now  # when it gets free there, the first in this queue has its moment
            # who already has the game's own lock is in there: the shared queue waits for them, not they for it
            why_not, before = ("", 0) if mine else _why_not({**d, "queue": []} if there and not theirs else d, me, theirs, now)
            if not why_not:
                d["queue"] = [w for w in d["queue"] if w["id"] != me["id"]]
                d["holders"] = [h for h in d["holders"] if h["id"] != me["id"]]
                until = now + minutes * 60
                d["holders"].append({**me, "since": mine["since"] if mine else now, "seen": now, "until": until})
                save(f, d)
                waits = _waits(d, me["id"])
                break
            if wait:
                wait.update(me, seen=now)
            elif len(d["queue"]) >= QUEUE:
                raise Refused(f"{QUEUE} sessions wait for {full(g, p)} already. Work in another place first.")
            else:
                d["queue"].append({**me, "asked": now, "seen": now})
            save(f, d)
            place_no = before + 1
        first = False
        if cancel is not None and cancel.is_set():
            _drop(f, me["id"])
            raise Refused("Cancelled, nothing taken.")
        if time.monotonic() >= end:
            return {"ok": False, "text": f"NOT yours yet: {full(g, p)}. {said}{why_not}. You are number {place_no} in the queue. Don't {'write' if mode == 'write' else 'play' if mode == 'play' else 'read'} there. "
                            f"Ask again with token {token} within {TICKET // 60} minutes to keep your number (`wait` up to 50 seconds), or place_release to leave the queue.",
                    "data": {"got": False, "place": p["id"], "token": token, "queue": place_no, "why": why_not}}
        time.sleep(min(1.0, max(0.05, end - time.monotonic())))
    also = own_rule(app, g, p["id"])
    old = [x for x in own if (x["state"] == "old" and x["place"] == p["id"]) or (x["state"] != "waiting" and x["place"] is None)]
    extra = "".join(f" Careful: {x['how']} has “{x['who']}” since {clock(x['since'])} ({x['label']}): that may be this place or a leftover, so look before you write." for x in old)
    return {"text": f"Yours: {full(g, p)}, {DOES[mode]}, until {clock(until)}. {said}Token {token}: needed for place_refresh and place_release; it ends by itself after {minutes} minutes.{waits}"
                    + (f" {also}" if also else "") + extra,
            "data": {"got": True, "place": p["id"], "token": token, "until": until, "mode": mode}}


def _drop(f: Path, me: str) -> None:
    with Turn(store("places")):
        d = _tidy(load(f), time.time())
        d["queue"] = [w for w in d["queue"] if w["id"] != me]
        save(f, d)


def place_refresh(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    me = _hash(a["token"])
    with Turn(store("places")):
        now = time.time()
        d = _tidy(load(_file(p)), now)
        mine = next((h for h in d["holders"] if h["id"] == me), None)
        if not mine:
            others = "; ".join(f"“{h['who']}” is {DOES[h['mode']]} there until {clock(h['until'])}" for h in d["holders"])
            if any(w["id"] == me for w in d["queue"]):
                raise Refused(f"You only wait for {full(g, p)}, you don't have it. Ask with place_lock and your token.")
            raise Refused(f"You don't hold {full(g, p)} (any more): the time ran out, or the token is not the one you got. "
                          + (f"Now {others}. Stop writing there." if others else "Nobody else has taken it. Take it again with place_lock."))
        mine.update(seen=now, until=now + a.get("minutes", 15) * 60)
        save(_file(p), d)
        return {"text": f"{full(g, p)} is yours until {clock(mine['until'])}.{_waits(d, me)}", "data": {"place": p["id"], "until": mine["until"]}}


def place_release(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    me = _hash(a["token"])
    with Turn(store("places")):
        now = time.time()
        d = _tidy(load(_file(p)), now)
        mine = next((h for h in d["holders"] if h["id"] == me), None)
        waited = any(w["id"] == me for w in d["queue"])
        if mine:
            d["holders"].remove(mine)
            d["freed"] = now
            d["last"] = {"who": mine["who"], "mode": mine["mode"], "at": now, "how": "released", **({"saved": a["saved"]} if a.get("saved") else {})}
        d["queue"] = [w for w in d["queue"] if w["id"] != me]
        if mine or waited:
            save(_file(p), d)
        nxt = f" Next in the queue: “{d['queue'][0]['who']}”." if d["queue"] else ""
    if not mine:
        if waited:
            return {"text": f"You left the queue for {full(g, p)}.", "data": {"released": False, "left": True}}
        return {"ok": False, "text": f"Nothing of yours there: the lock on {full(g, p)} had already run out, or the token is another one's. Nothing was changed."
                + (f" Version {a['saved']} is not noted: look what others saved since, then game_note it." if a.get("saved") else ""), "data": {"released": False}}
    kept = ""
    if a.get("saved") and g:
        from .marquee_games import put_note
        put_note(g, {"kind": "saved", "text": f"Saved as version {a['saved']}" + (f": {mine['why']}" if mine["why"] else ""), "who": mine["who"],
                     "source": "place_release", "place": p["id"], "version": a["saved"]})
        kept = f" Version {a['saved']} noted as saved."
    also = " Free the game's own lock too, if you took it." if own_rule(app, g, p["id"]) else ""
    return {"text": f"Released: {full(g, p)}.{kept}{nxt}{also}", "data": {"released": True}}


def held_places(only: set | None = None) -> list[dict]:
    """Every place with somebody in it or waiting, as it is right now."""
    out = []
    with Turn(store("places")):
        now = time.time()
        for f in sorted(store("places").glob("*.json")):
            if not f.stem.isdigit() or (only is not None and int(f.stem) not in only):
                continue
            d = _tidy(load(f), now)
            out.append({"place": int(f.stem), "name": line(d.get("name") or f"place {f.stem}", 200), "holders": d["holders"], "queue": d["queue"], "last": d.get("last")})
    return out


def _row(x: dict) -> str:
    return (f"{x['name']}: " + ("; ".join(f"“{h['who']}” {DOES[h['mode']]} ({h['why']}), until {clock(h['until'])}" for h in x["holders"]) or "free")
            + (". Waiting: " + ", ".join(f"{n}. “{w['who']}” {DOES[w['mode']]} since {clock(w['asked'])}" for n, w in enumerate(x["queue"], 1)) if x["queue"] else ""))


def _lock_now(app, a, r) -> str:
    g, p = place_of(app, a["place"], a.get("game"))
    x = next(iter(held_places({p["id"]})), None)
    return f"{_row(x) if x else full(g, p) + ': free'}." + (f" Last: “{x['last']['who']}”, {x['last']['how']} {clock(x['last']['at'])}." if x and x["last"] and not x["holders"] else "")


def places_now(app, a, cancel) -> dict:
    g = game_of(app, a["game"]) if a.get("game") else None
    now, rows, data = time.time(), [], []
    for x in held_places({p["id"] for p in g["places"]} if g else None):
        clean = lambda h: {k: h[k] for k in ("who", "why", "mode", "since", "until", "asked") if k in h}  # noqa: E731
        if x["holders"] or x["queue"]:
            rows.append(f"- {_row(x)}")
            data.append({"place": x["place"], "lock": "shared", "holders": [clean(h) for h in x["holders"]], "queue": [clean(w) for w in x["queue"]]})
    out = ["Shared lock (place_lock):\n" + ("\n".join(rows) or "- nobody")]
    for one in [g] if g else games(app)[1]:
        own, why = own_locks_or_why(app, one)
        rule = own_rule(app, one)
        if not own and not why and not (rule and g):
            continue
        lines = [f"- not known: {why}"] if why else []
        for x in own:
            state = {"held": f"“{x['who']}” {DOES[x['mode']]}, since {clock(x['since'])}" + (f", last sign {ago(now - x['seen'])}" if x["seen"] > x["since"] + 60 else ""),
                     "old": f"“{x['who']}”, a line from {clock(x['since'])}: may be left over, ask or look before you write",
                     "waiting": f"“{x['who']}” waits since {clock(x['since'])}"}[x["state"]]
            lines.append(f"- {x['label']}: {state}")
        out.append(f"{one['name']}, the game's OWN lock. {rule}\n" + ("\n".join(lines) or "- nobody"))
        data += [{"game": one["id"], "lock": "own", **{k: x[k] for k in ("place", "label", "who", "mode", "state", "since")}} for x in own]
        data += [{"game": one["id"], "lock": "own", "unread": why}] if why else []
    if g and not own_rule(app, g):
        out.append(f"{g['name']} has no lock of its own: only the shared one counts.")
    return {"text": "\n\n".join(out), "data": {"now": data}}


# ---- the locks games keep themselves (looked at, never touched) -----------------------------------------------------------------
SCRIPT = "tools/studio-lock.ps1"
OWN_LINES = "tools/.gameplace.lock"
OWN_PLAYTEST = "tools/playtest-lock.sh"
STAMP = re.compile(r"(20\d\d-\d\d-\d\d)[ T](\d\d:\d\d(?::\d\d)?)\s*$")


def _unread(p: Path, e: OSError) -> Refused:
    return Refused(f"{p.as_posix()} can't be read right now ({e.strerror or type(e).__name__}), so it isn't known who is there. Try again.")


def _read(p: Path, cap=200_000) -> str:
    """"" when there is none. Refused when it is there and can't be read: that never counts as free."""
    for left in range(10, -1, -1):
        try:
            with open(p, "rb") as f:
                f.seek(0, 2)
                size = f.tell()
                f.seek(max(0, size - cap))
                return f.read(cap).decode("utf-8-sig", "replace")
        except FileNotFoundError:
            return ""
        except PermissionError as e:
            if not left:
                raise _unread(p, e) from None
            time.sleep(0.05)
        except OSError as e:
            raise _unread(p, e) from None


def _age(p: Path) -> float | None:
    """When it was last changed; None when it isn't there."""
    try:
        return p.stat().st_mtime
    except FileNotFoundError:
        return None
    except OSError as e:
        raise _unread(p, e) from None


def _when(s: str) -> float:
    m = STAMP.search(s.strip())
    try:
        return time.mktime(time.strptime(f"{m[1]} {m[2][:5]}", "%Y-%m-%d %H:%M")) if m else 0
    except (ValueError, OverflowError):
        return 0


def _dirs(app, g) -> list[Path]:
    root, _ = games(app)
    return [d for n in g["folders"] if (d := folder_of(root, n))]


def own_rule(app, g, place: int | None = None) -> str:
    """Which lock counts for that game, in words; "" when it has none of its own."""
    if not g:
        return ""
    for d in _dirs(app, g):
        if (d / OWN_LINES).is_dir():
            return f"It still counts for this game: also write your line into {(d / OWN_LINES / 'owner').as_posix()}, as the others do."
        if (d / SCRIPT).is_file():
            which = next((k for k, v in known()["own"].get(g["id"], {}).items() if v == place), "main" if len(g["places"]) == 1 else "<the word it uses for this place>")
            return f"It still counts for this game: also take it, powershell -File \"{(d / SCRIPT).as_posix()}\" acquire -Owner <your name> -Place {which}."
        if (d / OWN_PLAYTEST).is_file():
            return f"It still counts for playtests of this game: bash \"{(d / OWN_PLAYTEST).as_posix()}\" acquire <your name>, in Git Bash."
    return ""


def _script_locks(g, d: Path, now: float, read) -> list[dict]:
    'tools/studio-lock.ps1:'
    mine, out, L = known()["own"].get(g["id"], {}), [], d / ".locks"
    ids = lambda k: mine.get(k) or (g["places"][0]["id"] if k == "main" and len(g["places"]) == 1 else None)  # noqa: E731

    def one(folder: str, keys, how):
        s = read(L / folder / "owner.txt").strip()
        seen = _age(L / folder)
        if seen is None:
            return
        if not s or s.startswith("studio-lock-v2") or now - seen > 15 * 60:  # the marker of the two others, or stale: the script gives it away
            return
        for k in keys:
            out.append({"place": ids(k), "label": _label(g, ids(k), k), "who": line(s.split(" ")[0], 80), "mode": "write", "since": _when(s) or seen, "seen": seen, "state": "held", "how": how})
    one("studio", ("main", "combat"), SCRIPT)
    for k in ("main", "combat"):
        one(f"studio-{k}", (k,), SCRIPT)
    try:
        tickets = sorted((L / "studio-queue").glob("*.t"))[:40]
    except OSError:
        tickets = []
    for t in tickets:
        part = t.stem.split("_", 3)
        try:
            seen, since = t.stat().st_mtime, int(part[0]) / 1e7 - 62135596800  # .NET ticks, local time
            since = time.mktime(time.gmtime(since)[:8] + (-1,))
        except (OSError, ValueError, OverflowError, IndexError):
            continue
        if len(part) == 4 and now - seen <= 180:
            for k in ("main", "combat") if part[2] == "both" else (part[2],):
                out.append({"place": ids(k), "label": _label(g, ids(k), k), "who": line(part[3], 80), "mode": "write", "since": since, "seen": seen, "state": "waiting", "how": SCRIPT})
    return out


def _label(g, place, else_) -> str:
    return next((f"{p['name']} ({p['id']})" for p in g["places"] if p["id"] == place), f"“{line(else_, 60)}” (place not known here)")


def _log_locks(g, d: Path, now: float, read) -> list[dict]:
    """The hand-written list: "<who>, <place> only, WRITING; <time>" or "..., FREE (saved 308); <time>". Whoever's last line for a
    place doesn't say FREE is still there."""
    from .marquee_store import _same, names_of
    last: dict = {}
    for s in read(d / OWN_LINES / "owner").splitlines():
        s = " ".join(s.split())
        if not s:
            continue
        m = re.search(r"^(.*?),\s*([^,;]{1,40}?) only,\s*(.*)$", s)
        who, where, state = (m[1], m[2], m[3]) if m else (s.split(";")[0], "", s)
        last[_same(who.split("(")[0]) or who, _same(where)] = (who, where, state, s)
    out = []
    for who, where, state, s in last.values():
        if re.search(r"\bFREE\b", state):
            continue
        since = _when(s)
        p = next((p["id"] for p in g["places"] if where and _same(where) in names_of(p)), None)
        out.append({"place": p, "label": _label(g, p, where or "no place named"), "who": line(who, 80), "mode": "write" if "WRITING" in state or not re.search(r"play", state, re.I) else "play",
                    "since": since, "seen": since, "state": "held" if now - since <= OLD_LOG else "old", "how": f"{OWN_LINES}/owner"})
    return out


def _play_locks(g, d: Path, now: float, read) -> list[dict]:
    """tools/playtest-lock.sh: a folder or a file with the holder's name first; ends 150 s after its last renewal."""
    out = []
    for f, stamp in ((d / ".locks/playtest/owner.txt", d / ".locks/playtest"), (d / ".claude/playtest.lock",) * 2):
        s = read(f, 2000).strip()
        seen = _age(stamp)
        if seen is None:
            continue
        if s and now - seen <= 150:
            p = known()["own"].get(g["id"], {}).get("play") or (g["places"][0]["id"] if len(g["places"]) == 1 else None)
            out.append({"place": p, "label": _label(g, p, "play"), "who": line(s.split()[0], 80), "mode": "play", "since": seen, "seen": seen, "state": "held", "how": OWN_PLAYTEST})
    return out


def own_locks(app, g, place: int | None = None, read=_read) -> list[dict]:
    out, now = [], time.time()
    for d in _dirs(app, g):
        if (d / ".locks").is_dir() and (d / SCRIPT).is_file():
            out += _script_locks(g, d, now, read)
        if (d / OWN_LINES).is_dir():
            out += _log_locks(g, d, now, read)
        if (d / OWN_PLAYTEST).is_file():
            out += _play_locks(g, d, now, read)
    return [x for x in out if place is None or x["place"] in (place, None)]


def own_locks_or_why(app, g, place: int | None = None) -> tuple[list[dict], str]:
    """(the locks that can be read, why the others can't), for an answer that says more than the locks."""
    why = []

    def read(*a) -> str:
        try:
            return _read(*a)
        except Refused as e:
            why.append(str(e))
            return ""
    return own_locks(app, g, place, read), " ".join(dict.fromkeys(why))


PLACE = text("the place's id, or its name as Checkpoint lists it (with `game` when several games have one of that name)", 80)
GAME = text("the game's id or name", 60)
TOKEN = text("what place_lock gave you", 16, pattern=r"[0-9a-f]{16}")
MINUTES = number("how long, 15 if left out; ends by itself, place_refresh makes it longer", 1, LONGEST)
TOOLS = [
    Tool("places_now", "Who works in which Studio place, until when, and who waits: the shared lock and the locks games still keep themselves.", obj(game=GAME), places_now),
    Tool("place_lock", "Take a Studio place before you write, play or read in it. Taken already: you get a number in the queue. Shared by all sessions of all games.",
         obj(("place", "who", "for", "mode"), place=PLACE, game=GAME, who=text("your session's name", 80), **{"for": text("what you do there, short", 200)},
             mode=choice("write (alone), play (a playtest: with readers, no writer or second player) or read (with others)", "write", "play", "read"), minutes=MINUTES,
             token=text("your token, when you ask again from the queue", 16, pattern=r"[0-9a-f]{16}"), wait=number("wait up to this many seconds for it", 0, 50),
             own_lock_is_mine=flag("true when the game's own lock there is held by you, under a name that isn't letter for letter `who`")), place_lock, changes=True, now=_lock_now),
    Tool("place_refresh", "You still work there: the lock runs on from now.", obj(("place", "token"), place=PLACE, game=GAME, token=TOKEN, minutes=MINUTES), place_refresh, changes=True, now=_lock_now),
    Tool("place_release", "Give a place back, or leave its queue. With `saved`, the version you saved is noted for the game.",
         obj(("place", "token"), place=PLACE, game=GAME, token=TOKEN, saved=number("the version number your save made", 1, 10_000_000)), place_release, changes=True, now=_lock_now),
]
