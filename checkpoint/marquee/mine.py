'Details left out.'
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

from .registry import ID, STATUSES

LIMITS = {"status": 20, "name": 80, "next": 600, "note": 4000}


def valid(field: str, v) -> bool:
    if field not in LIMITS or type(v) is not str or len(v) > LIMITS[field] or "\x00" in v:
        return False
    return field != "status" or v == "" or v in STATUSES


def _put(path: Path, text: str) -> None:
    """The whole text or nothing: written beside the file first, then put in its place in one step."""
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    for left in range(20, -1, -1):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:  # somebody reads the file just now (a virus scanner): once more in a moment
            if not left:
                raise
            time.sleep(0.05)


class Mine:
    def __init__(self, data: Path, log=lambda t: None):
        self.data, self.path, self.spare, self.log, self.error = data, data / "mine.json", data / "mine-before.json", log, ""
        self.notice = ""  # what the last save has to say although it worked
        self.lock = threading.Lock()
        self.games: dict[str, dict] = {}
        self.unread = not self._open()  # then nothing is saved until the files could be read
        if self.error:
            log(self.error)

    def _open(self) -> bool:
        """Reads the entries: mine.json, else the spare. False when one of them is there but can't be read just now."""
        self.error, damaged = "", False
        try:
            got = self._load(self.path)
        except OSError:
            return self._wait_for(self.path)
        except ValueError:
            got, damaged = None, True
        if got is None:
            own, copy = "Your own entries (mine.json) were missing", ""
            try:  # before mine.json is moved: self.error has to name every file that is set aside
                got = self._load(self.spare)
                if got is None and not damaged:
                    self.games = {}  # simply the first start
                    return True
            except OSError:
                return self._wait_for(self.spare)
            except ValueError as e:
                try:
                    copy = f". The copy from before the last change was damaged too and is kept as {self._aside(self.spare)}"
                except OSError:
                    return self._wait_for(self.spare)
                self.log(f"mine-before.json was damaged and is set aside: {e!r}")
            if damaged:
                try:
                    own = f"Your own entries (mine.json) were damaged. The file is kept as {self._aside(self.path)}"
                except OSError:
                    return self._wait_for(self.path)
            self.error = f"{own}{copy}; " + ("the copy from before the last change is used." if got is not None else "you start without entries.")
        self.games = got or {}
        return True

    @staticmethod
    def _aside(path: Path) -> str:
        """Moves a damaged file to a name of its own, so that nothing is written over it."""
        to = path.with_name(f"{path.stem}-damaged-{time.strftime('%Y%m%d-%H%M%S')}.json")
        os.replace(path, to)
        return to.name

    def _wait_for(self, path: Path) -> bool:
        """The file is there, only held by something. What the spare says is shown meanwhile."""
        self.error = f"Your own entries ({path.name}) can't be read just now, so nothing can be saved here yet. The file is left alone."
        try:
            self.games = self._load(self.spare) or {}
        except (OSError, ValueError):
            self.games = {}
        return False

    @staticmethod
    def _load(path: Path) -> dict | None:
        """None: no such file. OSError: it can't be read. ValueError: it is damaged."""
        for left in range(20, -1, -1):
            try:
                text = path.read_text(encoding="utf-8")
                break
            except FileNotFoundError:
                return None
            except OSError:
                if not left:
                    raise
                time.sleep(0.05)
        try:
            out = {}
            for gid, e in json.loads(text)["games"].items():
                if ID.fullmatch(gid) and type(e) is dict:
                    keep = {k: {"v": x["v"], "at": float(x["at"])} for k, x in e.items()
                            if type(x) is dict and valid(k, x.get("v")) and x["v"] and isinstance(x.get("at"), (int, float))}
                    if e.get("pinned") is True:
                        keep["pinned"] = True
                    out[gid] = keep
            return out
        except (KeyError, TypeError, AttributeError, OverflowError) as x:
            raise ValueError(f"not a list of entries: {x!r}") from x

    def of(self, gid: str) -> dict:
        with self.lock:
            return json.loads(json.dumps(self.games.get(gid, {})))

    def _change(self, gid: str, change) -> bool:
        """Changes one game's entries on disk first, then in memory: what is shown as saved is saved."""
        with self.lock:
            if self.unread:
                self.unread = not self._open()
                if self.unread:
                    self.log(f"mine.json was not saved: {self.error}")
                    return False
                if self.error:
                    self.log(self.error)
            new = json.loads(json.dumps(self.games))
            e = new.setdefault(gid, {})
            change(e)
            if not e:
                del new[gid]
            try:
                notice = self._keep_spare()
                _put(self.path, json.dumps({"games": new}, ensure_ascii=False, indent=1))
            except OSError as x:
                self.log(f"mine.json was not saved: {x!r}")
                return False
            self.games, self.notice = new, notice
            return True

    def _keep_spare(self) -> str:
        """A copy of mine.json as it is, before it changes. mine.json stays where it is, and only a good one is copied.
        What to say when the copy could not be written, else "". OSError: mine.json itself can't be read."""
        try:
            if self._load(self.path) is None:
                return ""
            text = self.path.read_text(encoding="utf-8")
        except ValueError as x:
            kept = self.path.with_name(f"{self.path.stem}-damaged-{time.strftime('%Y%m%d-%H%M%S')}.json")
            kept.write_bytes(self.path.read_bytes())  # a copy: mine.json is replaced in one step, never missing for a moment
            self.log(f"mine.json was damaged while the app was open and is kept as {kept.name}; the spare copy stays as it was: {x!r}")
            return f"Your entries are saved. mine.json had been damaged; the damaged file is kept as {kept.name}."
        try:
            _put(self.spare, text)
            return ""
        except OSError as x:
            self.log(f"{self.spare.name} was not renewed: {x!r}")
            return f"Your entries are saved, but their spare copy ({self.spare.name}) could not be renewed, so it is older."

    def save(self, gid: str, fields: dict) -> bool:
        def change(e):
            for k, v in fields.items():
                v = v.strip()
                if not v:
                    e.pop(k, None)
                elif e.get(k, {}).get("v") != v:
                    e[k] = {"v": v, "at": time.time()}
        return self._change(gid, change)

    def drop(self, gid: str, field: str) -> dict | None:
        """Takes one entry out and hands it over, with its time, so that it can come back. None: there was none, or not saved."""
        was = self.of(gid).get(field)
        return was if was and self._change(gid, lambda e: e.pop(field, None)) else None

    def put_back(self, gid: str, field: str, was: dict) -> bool:
        """What drop() gave, as it was. Something he entered since then stays."""
        return self._change(gid, lambda e: e.setdefault(field, dict(was)))

    def pin(self, gid: str, on: bool) -> bool:
        return self._change(gid, lambda e: e.update(pinned=True) if on else e.pop("pinned", None))
