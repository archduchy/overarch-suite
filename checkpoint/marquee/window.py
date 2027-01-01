"""Checkpoint's window: the family's shared Electron window (shellwin.py) with the page-drawn title bar.

The page is one local text (index.html with app.css and app.js put into it): no web port, no network, no other page.
It can call the methods Window.allowed names and nothing else; each call's arguments are checked before anything runs.
The frame, full screen, size switches, theme and remembered place are the suite kit's (suitewin.py, shellwin.py, winmotion.py and
page/suite.css, suite.js, icons.js): copies that are never changed here."""
from __future__ import annotations

import ctypes
import json
import os
import re
import subprocess
import sys
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

from . import shellwin, suitewin
from .control import Control
from .mine import LIMITS, valid
from .registry import ID, Registry

ROOT = Path(__file__).resolve().parent.parent
PAGE = Path(__file__).resolve().parent / "page"
LOG_CAP = 200_000
ACTIONS = ("folder", "studio", "hub", "page", "pin", "unpin", "new_folder", "settings", "refresh", "use_notes", "undo_notes")
SORTS = ("updated", "name", "status", "opened")
ORIGIN = "app://marquee"  # the page's own address; the window shows nothing else
ENDING = shellwin.END_LIMIT + shellwin.KILL_LIMIT + 5  # seconds a second start waits for a copy that is just ending
FLUSH_LIMIT = 2.0  # seconds the page gets to hand over what he has just typed, when the window closes
LONGEST = 40_000  # characters of one message from the page: a full note, twice escaped

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_vp = ctypes.c_void_p
for _n, _a, _r in (
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        ("AllowSetForegroundWindow", [W.DWORD], W.BOOL),
        ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE), ("EnumWindows", [_vp, W.LPARAM], W.BOOL)):
    _f = getattr(_u, _n)
    _f.argtypes, _f.restype = _a, _r
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [_vp, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]


class Window(suitewin.Window):
    """One window. data: its own folder (window place, theme, log, browser profile). hidden: for the self-test,
    not to be seen, never active, no taskbar button."""

    # What the shared kit adds (its suiteparts.py). keep: what the list looked like, never anything he typed
    parts = {"text": True, "size": True, "words": True,
             "keep": {"status": ("all", "live", "in progress", "paused", "idea", "retired", "unknown"), "scroll": range(0, 100_001),
                      "game": "id", "retired": bool}}

    def __init__(self, config: Path = ROOT / "games.json", data: Path = ROOT / "data", hidden=False, control_kw=None):
        self.data, self.hidden = Path(data), hidden
        self.data.mkdir(parents=True, exist_ok=True)
        self.log_lock = threading.Lock()
        self.reg = Registry(config)
        a = self.reg.app
        self.title = a["name"]
        self.app_id = a["app_id"] + (f".Test{os.getpid()}" if hidden else "")
        self.icon = ROOT / a["icon"]
        if hidden:
            control_kw = {**{k: (lambda _x: None) for k in ("open_link", "open_folder", "open_text")}, **(control_kw or {})}
        self.control_kw = control_kw or {}
        self.mutex, self.waited = None, False
        self.blocked: list[str] = []
        self.refused = 0
        self.ready = threading.Event()
        self.read_kept()

    def read_kept(self) -> None:
        """What the data folder holds: the look, his own entries, the places he had last."""
        self.look_load()
        sort = self.kept(self.LOOK).get("sort")  # beside the theme and "Reduce motion"
        self.sort = sort if sort in SORTS else "updated"
        self.control = Control(self.reg, self.data, log=self.log, **self.control_kw)
        self.names = self.control.names()
        self.control.renamed = self._renamed

    # ---- small files -------------------------------------------------------------------------------------------------
    def log(self, text: str) -> None:
        line = f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} [{threading.current_thread().name}]\n{text.rstrip()}\n"
        p = self.data / "app.log"
        with self.log_lock:
            try:
                if p.is_file() and p.stat().st_size > LOG_CAP:
                    p.write_text(p.read_text(encoding="utf-8", errors="replace")[-LOG_CAP // 2:], encoding="utf-8")
                with open(p, "a", encoding="utf-8") as f:
                    f.write(line)
            except OSError as e:
                if sys.stderr:
                    print(f"app.log can't be written: {e!r}\n{line}", file=sys.stderr)

    def _read(self, name: str) -> dict:
        """Only a missing file is empty. OSError: it is there and can't be read just now, so nothing may be saved over it."""
        p = self.data / name
        for left in range(20, -1, -1):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(d, dict):
                    return d
                raise ValueError("not a list of names and values")
            except FileNotFoundError:
                return {}
            except (OSError, ValueError) as e:
                if left:
                    time.sleep(0.05)
                    continue
                if isinstance(e, OSError):
                    raise
                os.replace(p, self.data / (name + ".damaged"))  # kept, and the next save starts a new one
                self.log(f"{name} was damaged and is kept as {name}.damaged: {e}")
                return {}

    def _write(self, name: str, d: dict) -> bool:
        try:
            tmp = self.data / (name + ".tmp")
            tmp.write_text(json.dumps(d), encoding="utf-8")
            for left in range(20, -1, -1):
                try:
                    os.replace(tmp, self.data / name)
                    break
                except PermissionError:  # somebody reads the file just now (a virus scanner): once more in a moment
                    if not left:
                        raise
                    time.sleep(0.05)
            return True
        except OSError:
            self.log(traceback.format_exc())
            return False

    # ---- what the page may call --------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        if type(args) is not list:
            return False
        known = self.win_allowed(name, args)
        if known is not None:
            return known
        if name in ("mq_list", "mq_state"):
            return not args
        if name == "mq_set":
            return args in [["sort", x] for x in SORTS]
        if not args or type(args[0]) is not str:
            return False
        game = ID.fullmatch(args[0]) is not None
        if name == "mq_game":
            return len(args) == 1 and game
        if name == "mq_file":  # which files a game has is looked up in Control.file
            return len(args) == 3 and game and type(args[1]) is str and len(args[1]) < 300 and type(args[2]) is int and 0 <= args[2] < 10 ** 7
        if name == "mq_do":
            return (len(args) == 3 and args[1] in ACTIONS and type(args[2]) is str and len(args[2]) < 300 and (game or args[0] == "-"))
        if name == "mq_save":
            return (len(args) == 2 and game and type(args[1]) is dict and 0 < len(args[1]) <= len(LIMITS)
                    and all(valid(k, v) for k, v in args[1].items()))
        return False

    def in_order(self, name, args) -> bool:
        """What saves: one after another, so the last thing he did is the one that stays."""
        return name in ("mq_save", "mq_set") or (name == "mq_do" and len(args) > 1 and args[1] in ("pin", "unpin", "use_notes", "undo_notes"))

    def page(self) -> str:
        return build_page(self.look_class(), {**self.control.list(), "sort": self.sort})

    # ---- red lines: names of games are never wrong, and neither are the words he added (words.json) ----------------------
    def own_words(self) -> set[str]:
        w = self.kept("words.json")
        mine, no = ({str(x) for x in w.get(k) or []} for k in ("words", "not"))
        return mine | {n for n in self.names if n.lower() not in no}

    def own_word(self, word: str, add: bool) -> bool:
        """"Add to my words" and "Remove from my words". A game's name that he removes is remembered as removed."""
        low = word.lower()
        try:
            w = self._read("words.json")
            mine, no = ([x for x in w.get(k) or [] if str(x).lower() != low] for k in ("words", "not"))
            if add:
                mine.append(word)
            elif low in {n.lower() for n in self.names}:
                no.append(low)
            return self._write("words.json", {"words": sorted(mine, key=str.lower), "not": sorted(no)})
        except OSError as e:
            self.log(f"words.json: {e!r}")
            return False

    def _renamed(self) -> None:
        names = self.control.names()
        if names != self.names:
            self.names = names
            if self.more and self.ready.is_set():
                try:
                    self.more.new_words()
                except shellwin.ShellError as e:
                    if not self.shell.gone.is_set():
                        self.log(f"the red lines did not get the new names: {e}")

    # ---- one window at a time -------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first one. A second start brings the first one's window forward and returns False."""
        end = time.time() + ENDING  # the window's program can need half a minute to end after closing, and only then is the way free
        with suitewin.StillClosing(self.title, self.app_id, quiet=self.hidden) as note:
            while True:
                ctypes.set_last_error(0)
                m = _k.CreateMutexW(None, False, "Local\\" + self.app_id)
                if m and ctypes.get_last_error() != 183:  # ERROR_ALREADY_EXISTS
                    self.mutex = m
                    return True
                if m:
                    _k.CloseHandle(m)
                h = find_window(self.app_id)
                if h:
                    pid = W.DWORD()
                    _u.GetWindowThreadProcessId(h, ctypes.byref(pid))
                    _u.AllowSetForegroundWindow(pid.value)
                    _u.PostMessageW(h, suitewin.WM_BRING, 0, 0)
                    return False
                if time.time() > end:
                    break
                self.waited = True
                note.look()
                time.sleep(0.2)
        self.log("another start holds the lock but has no window")
        if not self.hidden:
            message_box(f"{self.title} was just closed and is still ending, or it is not responding. Try again in a moment.", self.title)
        return False

    # ---- running -----------------------------------------------------------------------------------------------------
    def run(self, then=None) -> int:
        if not self.first():
            return 0
        if self.waited:  # the copy that was ending may have saved his last words since this one read them
            self.read_kept()
        self.control.start()
        try:
            self.show_window(Api(self), html=self.page(), origin=ORIGIN, profile=self.data / ".window", icon=self.icon,
                             relaunch=self._relaunch(), then=then, longest=LONGEST)
        finally:
            if self.mutex:
                _k.CloseHandle(self.mutex)
                self.mutex = None
            self.control.finish()
        if self.lost:  # a box waits for him, so only now: nothing of this run holds up a new start any more
            self.say_lost()
        return 0

    # ---- closing -----------------------------------------------------------------------------------------------------
    def on_close(self) -> bool:
        """Alt+F4 or the taskbar's Close while he types: what the page has not sent yet is saved first. Nothing that goes
        wrong here keeps the window open."""
        try:
            self.shell.js("window.MQ_flush ? window.MQ_flush() : 0", timeout=FLUSH_LIMIT)
        except Exception as e:
            self.log(f"closing: the page did not hand over its last entry: {e}")
        return True

    def signing_out(self) -> None:
        self.on_close()

    def window_event(self, m: dict) -> None:
        ev = m.get("ev")
        if ev == "loaded":
            self.ready.set()
        elif ev == "blocked":
            self.blocked.append(m["url"][:80])
        elif ev == "link":  # the page has no links of its own
            self.blocked.append("new window")
        elif ev == "page-gone":
            threading.Thread(target=self.redraw, name="redraw", daemon=True).start()

    def window_lost(self, why: str) -> None:
        self.log(f"the window is gone: {why}")

    def say_lost(self) -> None:
        """The window program ended by itself: say so, not just a window that vanishes."""
        if not self.hidden:
            message_box(f"{self.title}'s window stopped working and has closed. What was shown as saved is "
                        f"saved. Open it again.\n\nDetails: {self.data / 'app.log'}", self.title)

    def redraw(self) -> None:
        time.sleep(1)
        self.shell.post("html", html=self.page())

    def _relaunch(self) -> str:
        """So a pinned window keeps its own name and icon and starts Marquee.pyw, not the window program."""
        exe = Path(sys.executable).with_name("pythonw.exe")
        return subprocess.list2cmdline([str(exe if exe.is_file() else sys.executable), str(ROOT / "Marquee.pyw")])


class Api(suitewin.WinApi):
    """Everything the page can reach (Window.allowed has checked the name and arguments before)."""

    def _safe(self, fn, *a):
        try:
            return fn(*a)
        except Exception:
            self._win.log(traceback.format_exc())
            return {"ok": False}

    def mq_list(self):
        return self._safe(self._win.control.list)

    def mq_state(self):
        return self._safe(self._win.control.state)

    def mq_game(self, gid):
        return self._safe(self._win.control.game, gid)

    def mq_file(self, gid, rel, line):
        return self._safe(self._win.control.file, gid, rel, line)

    def mq_do(self, gid, action, arg):
        return self._safe(self._win.control.do, action, "" if gid == "-" else gid, arg)

    def mq_save(self, gid, fields):
        return self._safe(self._win.control.save, gid, fields)

    def mq_set(self, key, value):
        return {"ok": self._win.look_save(**{key: value})}


def find_window(app_id: str) -> int:
    found = []

    def each(h, _lp):
        if _u.GetPropW(h, app_id):
            found.append(int(h))
            return False
        return True
    cb = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(each)
    _u.EnumWindows(ctypes.cast(cb, _vp), 0)
    return found[0] if found else 0


def build_page(theme: str, info: dict, extra: str = "") -> str:
    def read(name):
        return (PAGE / name).read_text(encoding="utf-8")
    data = json.dumps(info).replace("<", "\\u003c")
    parts = {**suitewin.page_parts(), "/*CSS*/": read("app.css"), "/*DATA*/null": data, "/*EXTRA*/": extra,
             "/*JS*/": read("app.js"), "THEME": theme}
    return re.sub("|".join(re.escape(k) for k in parts), lambda m: parts[m.group()], read("index.html"))


def message_box(text: str, title: str) -> None:
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(title), 0x10010)


def main() -> int:
    me = None
    try:
        check = os.environ.get("MARQUEE_CHECK")  # a data folder: run hidden with it (to test the launcher itself)
        me = Window(data=Path(check), hidden=True) if check else Window()
        return me.run()
    except Exception as e:
        if me:
            me.log(traceback.format_exc())
        if not os.environ.get("MARQUEE_CHECK"):
            name = me.title if me else "Checkpoint"
            message_box(f"{name} could not open its window.\n\n{type(e).__name__}: {e}\n\n"
                        f"Details: {ROOT / 'data' / 'app.log'}", name)
        return 1
