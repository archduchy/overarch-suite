"""The page's own small choices (which tab, zoom, sorting, sound ...), kept in .pixelhub/page.json.

A choice is on the disk as soon as the page has made it, whatever the port.
{"n": how often it was written, "v": {name: text}}. A name that is not in KEPT is refused.

read(name) and write(name, dict) come from the window: only a missing file reads as {}; OSError means it is there and
can't be read just now, and then nothing is written over it. write says True when it is on the disk."""
from __future__ import annotations

import re
import threading

FILE = "page.json"
KEPT = re.compile(r"view|zoom|filter|char|anim|auto|note|reduce"           # pixelhub
                  r"|sort|compact|sound|flash|cards|scene|refs|rvlast|rvbg|rvlines"  # pixelextra, pixelreview
                  r"|sent:[^\x00-\x1f\x7f]{1,200}")                         # "sent" ticks: sent:<request file>:<number>-<title>
NAMES = 5000
LONGEST = 2_000_000  # characters of one value


def good(k, x) -> bool:
    return type(k) is str and KEPT.fullmatch(k) is not None and type(x) is str and len(x) <= LONGEST


class Kept:
    def __init__(self, read, write, log, first=None):
        """first() -> {name: text}: the choices from before there was a file. Asked once; an exception means "try again at
        the next start", and until then nothing says that they have been brought along."""
        self.read, self.write, self.log, self.first = read, write, log, first
        self.lock = threading.Lock()
        self.now: dict | None = None  # {"n", "v"}; None: not read yet
        self.early: dict = {}  # changed while the first choices could not be brought along: they win over those

    def _load(self) -> dict:
        """With the lock."""
        if self.now is None:
            d = self.read(FILE)
            v, n = d.get("v"), d.get("n")
            if d and (type(v) is not dict or not all(good(k, x) for k, x in v.items())):
                self.log(f"{FILE} holds choices this version does not know; they are left out")
            now = {"n": n if type(n) is int and n > 0 else 0,
                   "v": {k: x for k, x in v.items() if good(k, x)} if type(v) is dict else {}}
            if not now["n"] and self.first:
                old = {k: x for k, x in self.first().items() if good(k, x)}
                v = {**old, **now["v"]}
                if not self.write(FILE, {"n": 1, "v": v}):
                    raise OSError(f"{FILE} can't be written")
                now = {"n": 1, "v": v}
                self.log(f"{len(old)} choices brought along from the old window")
            self.now = now
        return self.now

    def start(self) -> dict:
        """The choices, for the page's first paint. Never fails: what can't be read just now is left out of this start."""
        with self.lock:
            try:
                return dict(self._load()["v"])
            except Exception as e:
                self.log(f"the page's choices can't be read just now: {e!r}")
                return dict(self.early)

    def fits(self, new) -> bool:
        return type(new) is dict and 0 < len(new) <= NAMES and all(good(k, "" if x is None else x) for k, x in new.items())

    def keep(self, new: dict) -> dict:
        """None takes a name out. ok only when it is on the disk: the page sends it again otherwise."""
        with self.lock:
            try:
                now = self._load()
            except Exception as e:
                self.early.update({k: x for k, x in new.items() if x is not None})
                self.log(f"the page's choices were not saved, {FILE} can't be read just now: {e!r}")
                return {"ok": False}
            v = {k: x for k, x in {**now["v"], **new}.items() if x is not None}
            if len(v) > NAMES:
                self.log(f"the page's choices were not saved: more than {NAMES}")
                return {"ok": False}
            if v != now["v"] or not now["n"]:
                if not self.write(FILE, {"n": now["n"] + 1, "v": v}):
                    return {"ok": False}
                self.now = {"n": now["n"] + 1, "v": v}
            return {"ok": True}
