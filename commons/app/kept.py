'What the page hands over for keeping:'
from __future__ import annotations

import base64
import binascii
import json
import os
import re
import secrets
import subprocess
import threading
import traceback
from pathlib import Path

from . import savedialog

FILE = "page.json"
KEPT = re.compile(r"(look|calm|home|loved|device|set|style|name|color|ownColor|emojis|export|tips|shareat|timer|votes)"
                  r"|(cam|read|chat|color):[\w-]{1,40}|[hg]/q:[\w-]{1,40}:[\w-]{1,40}")
NAMES = 5000            # that many at most
PIECE = 4_000_000       # characters of one piece of a file, base64
LARGEST = 600_000_000   # bytes of one file


class Kept:
    def __init__(self, win):
        self.win, self.lock = win, threading.Lock()
        self.now: dict | None = None  # {"n", "v"}; None: not read yet

    def _load(self) -> dict:
        """With the lock. OSError: it can't be read just now, and then nothing is written over it either."""
        if self.now is None:
            d = self.win._read(FILE)
            v, n = d.get("v"), d.get("n")
            self.now = {"n": n if type(n) is int and n > 0 else 0,
                        "v": {k: x for k, x in v.items() if KEPT.fullmatch(k) and type(x) is str} if type(v) is dict else {}}
        return self.now

    def start(self) -> dict:
        'For the first page (page/js/begin.js).'
        w = self.win
        with self.lock:
            now = self._load()
            if not now["n"]:
                try:
                    me = w.ask_host("me")
                except Exception as e:  # asked again at the next start
                    w.log(f"the host did not say the owner's name: {e!r}")
                    me = None
                now["v"] = {**first_values(me or {}), "look": w.theme, "calm": "1" if w.reduce_motion else "0", **now["v"]}
                if me is not None and w._write(FILE, {"n": 1, "v": now["v"]}):
                    now["n"] = 1
            return {"n": now["n"], "v": dict(now["v"])}

    def fits(self, new) -> bool:
        return (type(new) is dict and 0 < len(new) <= NAMES
                and all(KEPT.fullmatch(k) and (x is None or type(x) is str) for k, x in new.items()))

    def keep(self, new: dict) -> dict:
        """None takes a name out. The answer says only yes when it is on the disk: the page sends it again otherwise."""
        with self.lock:
            try:
                now = self._load()
            except OSError as e:
                self.win.log(f"the page's choices were not saved, {FILE} can't be read just now: {e!r}")
                return {"ok": False}
            v = {k: x for k, x in {**now["v"], **new}.items() if x is not None}
            if len(v) > NAMES:
                self.win.log(f"the page's choices were not saved: {len(v)} names, {NAMES} at most")
                return {"ok": False}
            if v != now["v"] or not now["n"]:
                if not self.win._write(FILE, {"n": now["n"] + 1, "v": v}):
                    return {"ok": False}
                self.now = {"n": now["n"] + 1, "v": v}
            return {"ok": True, "n": self.now["n"]}


def first_values(me: dict) -> dict:
    out, colour = {}, lambda c: type(c) is int and 0 <= c < 12
    if type(me.get("name")) is str and me["name"]:
        out["name"] = json.dumps(me["name"])
    if colour(me.get("color")):
        out["color"] = str(me["color"])
    for i, c in (me.get("colors") if type(me.get("colors")) is dict else {}).items():
        if colour(c) and KEPT.fullmatch("color:" + str(i)):
            out["color:" + i] = str(c)
    return out


class Saving:
    'A file from the page, in pieces:'

    def __init__(self, win):
        self.win, self.turn, self.lock = win, threading.Lock(), threading.Lock()
        self.open: dict[str, list] = {}   # ticket: [where, file beside it, open file, bytes so far]
        self.to: Path | None = None       # the tests' answer to the save window
        self.done: list[str] = []
        self.saved: dict[str, Path] = {}  # ticket: what the page saved last, for "Show in folder"
        self.shown: list[str] = []        # instead of Explorer in a hidden window (tests)

    def fits(self, name, args) -> bool:
        if name == "save_begin":
            return len(args) == 1 and type(args[0]) is str and 0 < len(args[0]) <= 200 and args[0].isprintable() and not re.search(r'[\\/:*?"<>|]', args[0])
        if name == "save_part":
            return len(args) == 2 and all(type(a) is str for a in args) and len(args[1]) <= PIECE
        if name == "save_end":
            return len(args) == 2 and type(args[0]) is str and type(args[1]) is bool
        if name == "save_show":
            return len(args) == 1 and type(args[0]) is str
        return False

    def begin(self, name: str) -> dict:
        'Details left out.'
        w = self.win
        try:
            with self.turn:  # one save window at a time
                if w.ending:
                    return {}
                if w.hidden:
                    got = str(self.to / name) if self.to else ""
                else:
                    got = savedialog.pick(w.hwnd, name)
            if not got:
                return {}
            to, ticket = Path(got), secrets.token_urlsafe(12)
            beside = to.with_name(f"{to.name}.{ticket[:6]}.part")
            f = open(beside, "xb")
        except Exception:
            w.log(traceback.format_exc())
            return {"bad": True}
        with self.lock:
            self.open[ticket] = [to, beside, f, 0]
        return {"ticket": ticket}

    def part(self, ticket: str, text: str) -> dict:
        x = self.open.get(ticket)
        try:
            data = base64.b64decode(text, validate=True)
            if x and x[3] + len(data) <= LARGEST:
                x[2].write(data)
                x[3] += len(data)
                return {"ok": True}
        except (OSError, ValueError, binascii.Error):
            self.win.log(traceback.format_exc())
        self._drop(ticket)
        return {"ok": False}

    def end(self, ticket: str, whole: bool) -> dict:
        x = self.open.get(ticket)
        if x and whole:
            try:
                x[2].close()
                os.replace(x[1], x[0])
                with self.lock:
                    self.open.pop(ticket, None)
                self.done.append(str(x[0]))
                self.saved[ticket] = x[0]
                while len(self.saved) > 20:
                    self.saved.pop(next(iter(self.saved)))
                return {"ok": True, "name": x[0].name}
            except OSError:
                self.win.log(traceback.format_exc())
        self._drop(ticket)
        return {"ok": False}

    def show(self, ticket: str) -> dict:
        """Explorer with the saved file marked. The page names only its ticket, never a place."""
        to = self.saved.get(ticket)
        if not to or not to.is_file():
            return {"ok": False}
        if self.win.hidden:
            self.shown.append(str(to))
        else:
            subprocess.Popen(f'explorer.exe /select,"{to}"')  # Explorer wants its own quoting; a path has no quotes
        return {"ok": True}

    def _drop(self, ticket: str) -> None:
        with self.lock:
            x = self.open.pop(ticket, None)
        if x:
            try:
                x[2].close()
                x[1].unlink(missing_ok=True)
            except OSError:
                self.win.log(traceback.format_exc())

    def close(self) -> None:
        for ticket in list(self.open):
            self._drop(ticket)
