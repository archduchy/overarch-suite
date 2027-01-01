"""Between the readings and the page: what the page is told, and the few things it can ask for.
Every id and file the page sends is looked up in the lists made here; nothing the page sends becomes a path or a link."""
from __future__ import annotations

import ctypes
import os
import re
import subprocess
import threading
import time
import traceback
from pathlib import Path

from . import figures, reader
from .last import Last
from .mine import Mine
from .registry import Registry

EVERY = 30          # seconds between two looks at the folders while the window is in use
ASLEEP = 90         # seconds without a word from the page after which nothing is read any more
AGAIN = 8           # seconds in which a second click on the same place does not start Studio twice


def studio_link(place: int, universe: int = 0) -> str:
    """The link Studio itself registers for. Two checked numbers and fixed text, nothing else."""
    for n in (place, universe):
        if type(n) is not int or n < 0 or n >= 10 ** 18:
            raise ValueError("not an id")
    if place < 10 ** 5:
        raise ValueError("not a place id")
    return f"roblox-studio:1+launchmode:edit+task:EditPlace+placeId:{place}" + (f"+universeId:{universe}" if universe else "")


def web_page(what: str, n: int) -> str:
    """One of the two Roblox pages: fixed text and one checked number. The Creator Hub's goes by the universe id, a game's
    own page by a place id (docs/design.md)."""
    if type(n) is not int or not 10 ** 5 <= n < 10 ** 18:
        raise ValueError("not an id")
    return {"hub": f"https://create.roblox.com/dashboard/creations/experiences/{n}/overview", "page": f"https://www.roblox.com/games/{n}"}[what]


def edge_default() -> bool:
    """Whether web pages would open in Microsoft Edge, which this app never opens. Unknown counts as yes."""
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice") as k:
            return "edge" in str(winreg.QueryValueEx(k, "ProgId")[0]).lower()
    except OSError:
        return True


def studio_there() -> bool:
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"roblox-studio\shell\open\command") as k:
            return bool(winreg.QueryValueEx(k, "")[0])
    except OSError:
        return False


def windows(name: str) -> str:
    return str(Path(os.environ.get("SystemRoot", r"C:\Windows")) / name)


class Control:
    def __init__(self, reg: Registry, data: Path, log=lambda t: None, open_link=None, open_folder=None, open_text=None,
                 studio=studio_there, every=EVERY, edge=edge_default):
        self.reg, self.data, self.log, self.every, self.studio, self.edge = reg, Path(data), log, every, studio, edge
        self.open_link = open_link or os.startfile
        self.open_folder = open_folder or (lambda p: subprocess.Popen([windows("explorer.exe"), str(p)], close_fds=True))
        self.open_text = open_text or (lambda p: subprocess.Popen([windows("notepad.exe"), str(p)], close_fds=True))
        self.mine, self.last, self.opening = Mine(self.data, log), Last(self.data, log), threading.Lock()
        reader.TELL = self.log
        self.reader = reader.Reader(self.data / "read.json")
        self.lock, self.wake, self.stop = threading.Lock(), threading.Event(), threading.Event()
        self.readings: dict[str, dict] = {}
        self.unsorted: list[dict] = []
        self.figures: dict = {}
        self.rev, self.looked, self.reading, self.root_gone = 1, 0.0, True, False
        self.tried, self.broke_off = 0.0, False  # when the last look ended, and whether an error ended it
        self.unread: list[str] = []  # names of the games the last look could not read
        self.seen, self.opened = time.time(), {}
        self.dropped: dict[str, dict] = {}  # next steps of his that "Use the notes" took out, for Undo
        self.renamed = lambda: None  # called when a name of a game may be another now
        for g in reg.games:  # what the last run read, until this run has looked itself
            k = self.reader.kept.get(g["id"])
            if k:
                self.readings[g["id"]] = k["reading"]
        self.thread = threading.Thread(target=self._work, name="reader", daemon=True)

    def start(self) -> None:
        self.thread.start()

    def finish(self) -> None:
        self.stop.set()
        self.wake.set()
        if self.thread.is_alive():
            self.thread.join(5)

    # ---- reading, in one thread ----------------------------------------------------------------------------------------
    def _work(self) -> None:
        k = ctypes.WinDLL("kernel32")
        k.GetCurrentThread.restype = ctypes.c_void_p
        k.SetThreadPriority(ctypes.c_void_p(k.GetCurrentThread()), 0x00010000)  # THREAD_MODE_BACKGROUND_BEGIN: disk too
        while not self.stop.is_set():
            self.wake.clear()
            try:
                self.look()
            except Exception:
                self.log(traceback.format_exc())
            again = 3 if any(r.get("held") for r in self.readings.values()) else self.every
            self.wake.wait(again)
            while not self.stop.is_set() and not self.wake.is_set() and time.time() - self.seen > ASLEEP:
                self.wake.wait(5)

    def look(self) -> None:
        with self.lock:
            self.reading = True
        broke = True
        try:
            self._look()
            broke = False
        finally:
            with self.lock:
                self.reading, self.tried, self.broke_off = False, time.time(), broke

    def _look(self) -> None:
        new = self.reg.load()
        if new:
            self.renamed()
        root, games = self.reg.root, self.reg.games
        if not self.reg.error:
            self.last.tidy({g["id"]: {p["id"] for p in g["places"]} for g in games})
        gone = not root.is_dir()
        shared, changed = reader.shared_ids(games), new or gone != self.root_gone
        kept = {i: (e.get("sig"), None) for i, e in self.reader.kept.items()}
        if not gone:
            unread = []
            for g in games:
                if self.stop.is_set():
                    return
                try:
                    r = self.reader.game(root, g, g["id"] in shared)
                except Exception:  # the other games are still read; this one keeps its last reading
                    unread.append(g["name"])
                    reader.trouble(f"{g['name']} could not be read:\n{traceback.format_exc()}")
                    continue
                if r != self.readings.get(g["id"]):
                    with self.lock:
                        self.readings[g["id"]] = r
                        self.rev += 1
            self.unread = unread
            try:
                un = reader.unsorted(root, games, self.reg.ignored)
            except Exception:  # the last list stays
                un = self.unsorted
                reader.trouble(f"the search for new games broke off:\n{traceback.format_exc()}")
            changed |= [u["folder"] for u in un] != [u["folder"] for u in self.unsorted]
            self.unsorted = un
        try:
            fig = figures.read(self.reg.figures)
        except Exception as e:  # another tool's file; the last numbers stay
            fig = self.figures
            reader.trouble(f"stored player numbers not read: {e!r}")
        changed |= fig != self.figures
        self.figures, self.root_gone = fig, gone
        with self.lock:
            self.looked = time.time()
            self.rev += bool(changed)
        if kept != {i: (e.get("sig"), None) for i, e in self.reader.kept.items()}:
            self.reader.save()

    # ---- what the page is told -----------------------------------------------------------------------------------------
    def game_of(self, gid: str) -> dict | None:
        return next((g for g in self.reg.games if g["id"] == gid), None)

    def error(self) -> str:
        parts = [self.reg.error and self.reg.error + (" The list from before is still shown." if self.reg.games else ""),
                 self.root_gone and f"The games folder {self.reg.root} can't be found. What was read last is shown.",
                 self.unread and f"Could not be read: {', '.join(self.unread)}. What was read last is shown. The details are in data/app.log.",
                 self.broke_off and "The last look at your games broke off. The details are in data/app.log.", self.mine.error, self.mine.notice]
        return " ".join(p for p in parts if p)

    def state(self) -> dict:
        self.seen = time.time()
        if self.tried and time.time() - self.tried > self.every * 2 and not self.reading:
            self.wake.set()  # the page is back after a pause
        with self.lock:
            return {"rev": self.rev, "reading": self.reading, "looked": self.looked, "error": self.error()}

    def last_of(self, g: dict) -> dict | None:
        n = self.last.of(g["id"])
        return next((p for p in g["places"] if p["id"] == n), None)

    def names(self) -> set[str]:
        """Every word in the names of his games, places and folders: none of them is a spelling mistake."""
        out = set()
        for g in self.reg.games:
            for name in (g["name"], *g["also"], self.mine.of(g["id"]).get("name", {}).get("v", ""), *(p["name"] for p in g["places"]), *g["folders"]):
                out.update(re.findall(r"[^\W\d_]+(?:['\u2019][^\W\d_]+)*", name))
        return out

    @staticmethod
    def newer(own: dict | None, notes: dict) -> dict | None:
        """What the notes name as next, when that was written on a later day than his own next step and says something else."""
        first = next((i["text"] for i in notes["items"] if not i.get("head")), "")
        if not own or not first or first == own["v"] or notes["date"] <= time.strftime("%Y-%m-%d", time.localtime(own["at"])):
            return None
        return {"date": notes["date"], "text": first}

    def card(self, g: dict) -> dict:
        r, m = self.readings.get(g["id"]), self.mine.of(g["id"])
        status = dict(r["status"]) if r else {"is": "", "why": "Not read yet."}
        read_status = status
        if "status" in m:
            status = {"is": m["status"]["v"], "own": m["status"]["at"]}
        nxt = r["next"] if r else {"items": [], "why": "Not read yet."}
        newer = self.newer(m.get("next"), nxt)
        if "next" in m:
            nxt = {"items": [{"text": m["next"]["v"], "line": 0, "deep": 0}], "own": m["next"]["at"]}
        start = next((p for p in g["places"] if p["start"]), g["places"][0] if g["places"] else None)
        last, missing, brief = self.last_of(g), (r or {}).get("missing", []), lambda p: p and {"id": str(p["id"]), "name": p["name"]}
        words = [g["name"], *g["also"], g["about"], *(p["name"] for p in g["places"]), *(str(p["id"]) for p in g["places"]),
                 *(i["text"] for i in nxt["items"]), *g["folders"], m.get("note", {}).get("v", "")]
        return {"id": g["id"], "name": m.get("name", {}).get("v") or g["name"], "real_name": g["name"], "about": g["about"],
                "status": status, "read_status": read_status, "updated": r and r["updated"], "next": nxt, "newer": newer, "pinned": bool(m.get("pinned")),
                "note": m.get("note", {}).get("v", ""), "held": (r or {}).get("held", ""),
                "missing": missing, "start": brief(start), "last": brief(last), "opened": self.last.when(g["id"]), "universe": str((start or g)["universe"] or ""),
                "names": " ".join([m.get("name", {}).get("v", ""), g["name"], *g["also"]]).lower(),
                "places": [{**brief(p), "universe": str(p["universe"] or "")} for p in g["places"]],
                "paths": [{"path": str(self.reg.root / f), "gone": f in missing} for f in g["folders"]],
                "words": " ".join(words).lower()}

    def list(self) -> dict:
        with self.lock:
            rev = self.rev
        return {"rev": rev, "name": self.reg.app["name"], "games": [self.card(g) for g in self.reg.games], "unsorted": self.unsorted,
                "ignored": len(self.reg.ignored)}

    def game(self, gid: str) -> dict:
        g = self.game_of(gid)
        if not g:
            return {"ok": False}
        r = self.readings.get(gid) or {}
        ids = set(r.get("ids", []))
        own = [str(u) for u in [p["universe"] for p in g["places"]] + [g["universe"]] if u]
        changed, before = self.reader.changed(gid)
        fig = next((self.figures[u] for u in own if u in self.figures), None)  # only by the game's own universe id
        return {"ok": True, "rev": self.rev, **self.card(g), "also": g["also"], "problems": r.get("problems"), "stands": r.get("stands"),
                "read_next": r.get("next"), "files": r.get("files", []), "read": r.get("read", 0), "changed": changed, "before": before, "mine": self.mine.of(gid),
                "folders": [{"n": i, "path": str(self.reg.root / f), "note": g["folder_notes"].get(f, ""), "gone": f in r.get("missing", [])}
                            for i, f in enumerate(g["folders"])],
                "places": [{"id": str(p["id"]), "name": p["name"], "note": p["note"], "universe": str(p["universe"] or ""),
                            "start": p["start"], "in_notes": not r or p["id"] in ids} for p in g["places"]],
                "places_note": g["places_note"], "figures": fig}

    def file(self, gid: str, rel: str, line: int) -> dict:
        """One notes file as text. `rel` has to be one of the files listed for that game."""
        g, r = self.game_of(gid), self.readings.get(gid)
        f = r and next((f for f in r["files"] if f["rel"] == rel), None)
        if not g or not f:
            return {"ok": False, "why": "That file isn't on this game's list."}
        path, root = (self.reg.root / rel).resolve(), self.reg.root.resolve()
        if root not in path.parents or path.suffix.lower() != ".md":
            return {"ok": False, "why": "That file isn't inside the games folder."}
        try:
            return {**reader.page_of(root, rel, line), "date": f["date"], "stated": f["stated"]}
        except OSError as e:
            return {"ok": False, "why": f"The file can't be read right now ({type(e).__name__}). Try again in a moment."}

    # ---- what the page can ask for ---------------------------------------------------------------------------------------
    def do(self, action: str, gid: str, arg: str) -> dict:
        self.seen = time.time()
        if action == "refresh":
            self.wake.set()
            return {"ok": True}
        try:
            if action == "settings":
                self.open_text(self.reg.path)
                return {"ok": True, "say": "games.json is open in Notepad. Save it and the window follows."}
            if action == "new_folder":  # a folder of the "not sorted yet" strip, by its name there
                u = next((u for u in self.unsorted if u["folder"] == arg), None)
                return self._folder(self.reg.root / u["folder"]) if u else {"ok": False}
            g = self.game_of(gid)
            if not g:
                return {"ok": False}
            if action in ("pin", "unpin"):
                ok = self.mine.pin(gid, action == "pin")
                self.rev += ok
                return {"ok": ok} if ok else {"ok": False, "say": "Not saved: the details are in data/app.log"}
            if action == "use_notes":
                return self._use_notes(gid)
            if action == "undo_notes":
                return self._undo_notes(gid)
            if action == "folder" and arg.isdigit() and int(arg) < len(g["folders"]):
                return self._folder(self.reg.root / g["folders"][int(arg)])
            if action == "studio":
                return self._studio(g, arg)
            if action in ("hub", "page"):
                return self._web(g, action, arg)
        except OSError as e:
            self.log(traceback.format_exc())
            return {"ok": False, "say": f"Windows could not open it: {e.strerror or type(e).__name__}."}
        return {"ok": False}

    def _folder(self, path: Path) -> dict:
        if not path.is_dir():
            return {"ok": False, "say": f"The folder {path} isn't there."}
        self.open_folder(path)
        return {"ok": True}

    def _use_notes(self, gid: str) -> dict:
        """His own next step goes, so that the notes' one shows. It is kept as it was until Checkpoint closes."""
        if "next" not in self.mine.of(gid):
            return {"ok": False, "say": "There is no next step of yours any more."}
        r = self.readings.get(gid)
        if not r or not self.newer(self.mine.of(gid)["next"], r["next"]):
            return {"ok": False, "say": "Nothing changed: your own next step is not the older one any more."}
        was = self.mine.drop(gid, "next")
        if not was:
            return {"ok": False, "say": "Not saved: the details are in data/app.log"}
        self.dropped[gid] = was
        with self.lock:
            self.rev += 1
        return {"ok": True}

    def _undo_notes(self, gid: str) -> dict:
        was = self.dropped.get(gid)
        if not was:
            return {"ok": False}
        if "next" in self.mine.of(gid):
            return {"ok": False, "say": "Nothing changed: you have entered another next step since."}
        if not self.mine.put_back(gid, "next", was):
            return {"ok": False, "say": "Not saved: the details are in data/app.log"}
        del self.dropped[gid]
        with self.lock:
            self.rev += 1
        return {"ok": True, "text": was["v"]}

    def _studio(self, g: dict, arg: str) -> dict:
        p = next((p for p in g["places"] if str(p["id"]) == arg), None)
        if not p:
            return {"ok": False, "say": "That place isn't on this game's list."}
        if not self.studio():
            return {"ok": False, "say": "Roblox Studio isn't set up on this PC, so the place can't be opened."}
        with self.opening:
            if time.time() - self.opened.get(p["id"], 0) < AGAIN:
                return {"ok": True, "say": f"Studio is already opening {p['name']}."}
            self.open_link(studio_link(p["id"], p["universe"]))
            self.opened[p["id"]] = time.time()
        self.last.opened(g["id"], p["id"])
        with self.lock:
            self.rev += 1  # another last place, or only another place in "Last opened by you"
        return {"ok": True, "say": f"Opening {p['name']} in Roblox Studio. This can take a minute."}

    def _web(self, g: dict, what: str, arg: str) -> dict:
        """One of the game's two Roblox pages, in his own browser. arg: one of its place ids, or "" for the game itself."""
        p = next((p for p in g["places"] if str(p["id"]) == arg), None)
        if arg and not p:
            return {"ok": False, "say": "That place isn't on this game's list."}
        p = p or next((p for p in g["places"] if p["start"]), g["places"][0] if g["places"] else None)
        if what == "hub":
            n = (p or g)["universe"]
        else:  # a game's page belongs to its start place
            n = p and next((s for s in g["places"] if s["start"] and p["universe"] and s["universe"] == p["universe"]), p)["id"]
        if not n:
            return {"ok": False, "say": "The id this page needs isn't in games.json."}
        if self.edge():
            return {"ok": False, "say": "Not opened: Windows would use Microsoft Edge, or does not say which browser it uses. Choose another default browser first."}
        self.open_link(web_page(what, n))
        return {"ok": True, "say": "Opening it in your browser."}

    def save(self, gid: str, fields: dict) -> dict:
        if not self.game_of(gid):
            return {"ok": False}
        ok = self.mine.save(gid, fields)
        with self.lock:
            self.rev += ok
        if ok and "name" in fields:
            self.renamed()
        return {"ok": ok, "say": "Saved." if ok else "Not saved: the details are in data/app.log"}
