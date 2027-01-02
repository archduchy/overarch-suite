"""The app's window: the family's shared Electron window. Its frame, title bar, full screen, theme and saved place are the
suite's shared part (suitewin.py, shellwin.py and page/suite.*, copies from the kit: never edited here).

The page is one local text (index.html with its styles and scripts put into it): no web port, no network, no other page.
It can call the methods Shell.allowed names and nothing else; each call's arguments are checked before anything runs.
Videos and covers come from the content project's exports folder under a private name that exists only in this window."""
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

from . import savedialog, settings, suitewin
from .shellwin import CALL_LIMIT, END_LIMIT, KILL_LIMIT, ShellError
from .bridge import DECISIONS, NOTE_MAX, Bridge

ROOT = settings.ROOT
PAGE = Path(__file__).resolve().parent / "page"
ORIGIN = f"app://{settings.NAME.lower()}"  # the page's own address; the window shows nothing else
LOG_CAP = 200_000
VIDEO_ID = re.compile(r"\d{4}-\d{2}-\d{2}_[a-z]{1,20}_v\d{1,4}_[a-z0-9-]{1,80}")
PLATFORMS = ("tiktok", "youtube", "instagram")
BRANDS, RANGES = ("all", "brand1", "brand2"), ("7", "30", "90", "all")
SCREENS = ("today", "calendar", "drafts", "results", "ideas", "goingon", "system")  # TABS in app.js
METRICS = ("views", "watch", "pct", "like_rate", "share_rate", "follow_rate")  # what "What works" compares on, WK_METRICS in works.js
TABLE_MAX = 400_000  # characters of a table to save
ANSWER_S = 4  # an unsaved note holds the window this long for the page to put its question up, then it closes anyway
FREE_S = 2    # the same when no note is known to be unsaved
SAVES = {"app_view", "app_unsaved", "app_note", "decide_ask", "decide_cancel", "decide_do"}  # one after another, as the page sent them
CLICK_S = 3  # a decision needs a key or mouse press at most this long ago, in this window

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_vp = ctypes.c_void_p
for _n, _a, _r in (
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL), ("ShowWindow", [W.HWND, ctypes.c_int], W.BOOL),
        ("AllowSetForegroundWindow", [W.DWORD], W.BOOL), ("GetForegroundWindow", [], W.HWND),
        ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE), ("IsIconic", [W.HWND], W.BOOL),
        ("GetWindowLongPtrW", [W.HWND, ctypes.c_int], _vp),
        ("SetWindowPos", [W.HWND, W.HWND] + [ctypes.c_int] * 4 + [W.UINT], W.BOOL), ("EnumWindows", [_vp, W.LPARAM], W.BOOL)):
    _f = getattr(_u, _n)
    _f.argtypes, _f.restype = _a, _r
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [_vp, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]
_k.GetTickCount.restype = W.DWORD


class LASTINPUT(ctypes.Structure):
    _fields_ = [("cbSize", W.UINT), ("dwTime", W.DWORD)]


class Shell(suitewin.Window):
    """The app's window. data: its own folder (window place, theme, log, the window's profile). hidden: for the self-test,
    not to be seen, never active, no taskbar button. content: the content project's data, or a copy of it in tests."""
    # the kit's parts this app uses (suiteparts.py). keep: what left.json may hold
    parts = {"text": True, "size": True, "words": True, "drag": True, "keep": {"screen": SCREENS, "calendar": ("month", "week", "day")}}
    NOTES = "notes.json"  # {video id: typed text}: notes that are not saved yet

    def __init__(self, data: Path = ROOT / "data", hidden=False, content: Path = settings.CONTENT):
        self.data, self.hidden, self.content = Path(data), hidden, Path(content)
        self.data.mkdir(parents=True, exist_ok=True)
        self.log_lock = threading.Lock()
        self.title = settings.NAME + (" test" if hidden else "")
        self.app_id = settings.APP_ID + (f".Test{os.getpid()}" if hidden else "")
        self.icon = settings.ICON
        self.look_load()  # theme, reduced motion and what the shared window part keeps
        real = settings.is_real(self.content)
        # a hidden test never decides on the real data; on a copy nobody clicks, so the click rule can't apply there
        self.bridge = Bridge(self.log, root=self.content, may_decide=not (hidden and real),
                             own_click=(lambda: not real) if hidden else self.own_click)
        self.mutex = None
        self.blocked: list[str] = []
        self.refused = 0
        self.ready = threading.Event()  # the page has been there once
        self.here = threading.Event()   # and it is there now: loaded, not crashed
        self.unsaved = False            # a typed note is not saved: the page says so (noteKeep in drafts.js)
        self.note_lock = threading.Lock()  # around notes.json
        self.ending = False             # Windows is signing out: no box may hold it up
        self.no_drag: dict[str, str] = {}  # {video id: why its last drag was refused}
        self.notes_shut = False

    def own_click(self) -> bool:
        """The window is in front and the last input anywhere is at most CLICK_S old (moving the mouse counts). The page
        takes only trusted clicks, and the question can't be answered in its first second."""
        li = LASTINPUT(ctypes.sizeof(LASTINPUT), 0)
        return (_u.GetForegroundWindow() == self.hwnd and bool(_u.GetLastInputInfo(ctypes.byref(li)))
                and ((_k.GetTickCount() - li.dwTime) & 0xFFFFFFFF) < CLICK_S * 1000)

    def info(self) -> dict:
        return {"name": settings.NAME, "version": settings.version(), "host": settings.MEDIA_HOST, "test": self.hidden,
                "view": self.view(), "left": self.left(), "notes": self.notes()}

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

    def view(self) -> dict:
        """The brand, platform, range and measure chosen last time; what isn't one of ours falls back to everything."""
        v = self.kept(self.LOOK).get("view")
        v = v if isinstance(v, dict) else {}
        return {k: v[k] if v.get(k) in ok else ("all" if "all" in ok else ok[0])
                for k, ok in (("brand", BRANDS), ("platform", ("all", *PLATFORMS)), ("range", RANGES), ("metric", METRICS))}

    def left(self) -> dict:
        'Details left out.'
        v = self.kept("left.json")
        return {k: v[k] if type(v.get(k)) is str and v[k] in ok else ok[0] if k == "screen" else "week" for k, ok in self.parts["keep"].items()}

    # ---- a video dragged out of the window (the kit's "drag") -----------------------------------------------------------
    def drag_folders(self) -> list:
        return [self.content / "exports"]

    def drag_file(self, vid: str):
        'Details left out.'
        if not VIDEO_ID.fullmatch(vid):
            return None
        got = self.bridge.may_leave(vid)
        if got["ok"]:
            return self.content / "exports" / f"{vid}.mp4"
        self.no_drag = {vid: got["why"]}  # the last one only: the page asks at once
        return None

    # ---- notes that are not saved yet ----------------------------------------------------------------------------------
    def notes(self) -> dict:
        """What a sign-out, a crash or a window that had to close left behind; the page offers it (keptBar in drafts.js)."""
        try:
            with self.note_lock:
                d = self._read(self.NOTES)
        except OSError as e:  # the file stays as it is, for the next start
            self.log(f"{self.NOTES} can't be read just now: {e!r}")
            return {}
        return {k: v for k, v in d.items() if VIDEO_ID.fullmatch(k) and type(v) is str and v.strip() and len(v) <= NOTE_MAX}

    def notes_set(self, new: dict, last=False) -> bool:
        """new: {video id: text}, an empty text takes the note out. The others in the file stay. last: nothing after this."""
        with self.note_lock:
            if self.notes_shut:
                return False
            self.notes_shut = last
            try:
                had = self._read(self.NOTES)
                d = {k: v for k, v in {**had, **new}.items() if type(v) is str and v.strip()}
                if d == had:
                    return True
                if d:
                    return self._write(self.NOTES, d)
                (self.data / self.NOTES).unlink(missing_ok=True)
                return True
            except OSError as e:
                self.log(f"a note was not kept: {e!r}")
                return False

    def ask_where(self, name: str):
        "Windows' own save window."
        if self.hidden or not self.hwnd:
            return None
        got = savedialog.pick(self.hwnd, name, str(Path.home() / "Downloads"))
        return Path(got) if got else None

    # ---- what the page may call --------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        if type(name) is not str or type(args) is not list:
            return False
        known = self.win_allowed(name, args)  # the shared window messages
        if known is not None:
            return known
        text = all(type(a) is str for a in args)
        video = text and bool(args) and VIDEO_ID.fullmatch(args[0]) is not None
        if name in ("app_info", "app_load", "app_thumbs", "decide_cancel", "show_saved"):
            return not args
        if name == "app_note":
            return len(args) == 2 and video and len(args[1]) <= NOTE_MAX
        if name == "app_unsaved":
            return len(args) == 1 and type(args[0]) is bool
        if name == "app_view":
            return (len(args) == 4 and text and args[0] in BRANDS and args[1] in ("all", *PLATFORMS) and args[2] in RANGES
                    and args[3] in METRICS)
        if name == "save_table":
            return (len(args) == 2 and text and re.fullmatch(r"[a-z0-9-]{1,60}", args[0]) is not None
                    and 0 < len(args[1]) <= TABLE_MAX)
        if name in ("show_file", "drag_look", "drag_why"):
            return len(args) == 1 and video
        if name == "open_post":
            return len(args) == 2 and video and args[1] in PLATFORMS
        if name == "decide_ask":
            return (len(args) == 4 and video and args[1] in DECISIONS and len(args[2]) <= NOTE_MAX
                    and re.fullmatch(r"[0-9a-f]{16}", args[3]) is not None)
        if name == "decide_do":
            return len(args) == 1 and text and re.fullmatch(r"[A-Za-z0-9_-]{20,60}", args[0]) is not None
        return False

    def in_order(self, name, args) -> bool:
        'What saves or decides:'
        return name in SAVES

    def page(self) -> str:
        return build_page(self.look_class(), self.info())

    # ---- closing with an unsaved note ----------------------------------------------------------------------------------
    def on_close(self) -> bool:
        'Every way of closing ends here (the red button, Alt+F4, the taskbar, Overarch), in a thread of its own.'
        savedialog.close(self.hwnd)  # while it is open the window under it takes no answer
        if self.here.is_set() and self.page_asks():
            self.in_sight()
            return False
        self.bridge.halt()
        return True

    def page_asks(self) -> bool:
        'True:'
        for limit in (FREE_S, ANSWER_S - FREE_S):
            try:
                got = self.shell.js("closeAsk()", timeout=limit)
                if isinstance(got, dict):
                    self.notes_set({k: "" for k in got["drop"]}, last=True)
                return got == "asked"
            except ShellError as e:
                if not self.here.is_set() or self.shell.gone.is_set():
                    return False  # it crashed over the question, and the note went with it
                if "did not answer" not in str(e):
                    if self.unsaved:
                        raise
                    self.log(f"closed without asking about a note: {e}")
                    return False
            if not self.unsaved:
                break
        self.log("closed without asking about " + ("the unsaved note" if self.unsaved else "a note") + ": the page did not answer")
        return False

    def in_sight(self) -> None:
        """Not minimized and above the other windows, also where Windows keeps the focus with the program in use."""
        h = self.hwnd
        if _u.IsIconic(h):
            _u.ShowWindow(h, 4 if self.hidden else 9)
        self.forward()
        try:
            self.shell.do("state", 2)  # answers once the window program has had the chance to come forward
        except ShellError as e:
            self.log(f"the window could not be asked whether it came forward: {e}")
        if _u.GetForegroundWindow() != h and not (_u.GetWindowLongPtrW(h, -20) or 0) & 8:  # 8: always on top already
            for after in (-1, -2):  # on top, and at once no longer always on top
                _u.SetWindowPos(h, after, 0, 0, 0, 0, 0x0013)  # no size, no move, no focus

    def signing_out(self) -> None:
        self.unsaved = False  # Windows ends: nothing is asked any more
        self.ending = True
        self.bridge.halt()

    # ---- one at a time  -------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first one. A second start brings the first one's window forward and returns False."""
        end = time.time() + CALL_LIMIT + END_LIMIT + KILL_LIMIT + 2  # the one before may take this long to end; only then is the way free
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
                note.look()
                time.sleep(0.2)
        self.log("another one holds the lock but has no window")
        if not self.hidden:
            message_box(f"{settings.NAME} is still closing or starting, or it is not responding. Try again in a moment.")
        return False

    # ---- running -----------------------------------------------------------------------------------------------------
    def run(self, then=None) -> int:
        if not self.first():
            return 0
        try:
            self.bridge.begin()
            self.show_window(Api(self), html=self.page(), origin=ORIGIN, profile=self.data / ".window", icon=self.icon,
                             relaunch=self._relaunch(), then=then, size=(1360, 880), longest=2 * TABLE_MAX,
                             media={settings.MEDIA_HOST: str(self.content / "exports")})
        finally:
            self.bridge.close()
            if self.mutex:
                _k.CloseHandle(self.mutex)
                self.mutex = None
        if self.lost:
            self.say_lost()
        if self.bridge.late and not self.ending:
            self.say_late()
        return 0

    def window_event(self, m: dict) -> None:
        ev = m.get("ev")
        if ev == "loaded":
            self.here.set()
            self.ready.set()
        elif ev == "blocked":
            self.blocked.append(m["url"][:80])
        elif ev == "link":  # the page has no links of its own: open_post asks Python
            self.blocked.append("new window")
        elif ev == "page-gone":
            self.here.clear()
            self.unsaved = False  # the note went with the page
            threading.Thread(target=self.redraw, name="redraw", daemon=True).start()

    def window_lost(self, why: str) -> None:
        self.log(f"the window is gone: {why}")

    def say_late(self) -> None:
        """A decision that didn't end well after the window had closed: the page could not say so any more."""
        self.log("said after closing: " + " | ".join(self.bridge.late))
        if not self.hidden:
            message_box("\n\n".join(self.bridge.late))

    def say_lost(self) -> None:
        """The window program ended by itself: say so, not just a window that vanishes."""
        if not self.hidden:
            message_box(f"{settings.NAME}'s window stopped working and has closed. Open "
                        f"{settings.NAME} again.\n\nDetails: {self.data / 'app.log'}")

    def redraw(self) -> None:
        time.sleep(1)
        self.here.clear()
        self.unsaved = False
        self.shell.post("html", html=self.page())

    def _relaunch(self) -> str:
        """So a pinned window keeps its own name and icon and starts the launcher, not the window program."""
        exe = Path(sys.executable).with_name("pythonw.exe")
        return subprocess.list2cmdline([str(exe if exe.is_file() else sys.executable), str(settings.LAUNCHER)])


class Api(suitewin.WinApi):
    """Everything the page can reach (Shell.allowed has checked the name and arguments before)."""

    _saved = None  # the table exported last, for show_saved

    def _safe(self, fn, *a):
        try:
            return fn(*a)
        except Exception:
            self._win.log(traceback.format_exc())
            return {"ok": False}

    def app_info(self):
        return self._win.info()

    def app_load(self):
        return self._safe(self._win.bridge.load)

    def app_thumbs(self):
        return self._safe(self._win.bridge.thumbs)

    def app_unsaved(self, on):
        self._win.unsaved = on
        return {"ok": True}

    def app_note(self, vid, text):
        """What the note says by now, kept until it is saved with a decision or thrown away."""
        return {"ok": self._win.notes_set({vid: text})}

    def app_view(self, brand, platform, days, metric):
        w = self._win
        with suitewin._saving:  # the kit writes the theme, the text size and more into the same file
            try:
                kept = w._read(w.LOOK)
            except OSError as e:  # the file stays as it is
                w.log(f"the choices were not saved, {w.LOOK} can't be read just now: {e!r}")
                return {"ok": False}
            return {"ok": w._write(w.LOOK, {**kept, "view": {"brand": brand, "platform": platform, "range": days, "metric": metric}})}

    def save_table(self, name, text):
        'Details left out.'
        return self._safe(self._save_table, name, text)

    def _save_table(self, name, text):
        to = self._win.ask_where(f"{name}-{time.strftime('%Y-%m-%d')}.csv")
        if not to:
            return {"ok": False, "why": ""}
        if to.suffix.lower() != ".csv":  # Windows asked about the name without it
            to = to.with_name(to.name + ".csv")
            if to.exists():
                return {"ok": False, "why": f"There is already a file called {to.name} there. Save it again under another name."}
        if any(settings.is_real(p) for p in (to.parent, *to.parent.parents, *to.parent.resolve().parents, to.parent.resolve())):
            return {"ok": False, "why": "Nothing is saved into the content project. Choose another folder."}
        try:
            to.write_text(text, encoding="utf-8-sig", newline="")
        except OSError as e:
            return {"ok": False, "why": f"It could not be saved there: {e.strerror or e}"}
        self._saved = to
        return {"ok": True, "name": to.name}

    def show_saved(self):
        """Explorer with the table that was exported last. The page can't name a file here."""
        to = self._saved
        if not to or not to.is_file():
            return {"ok": False}
        if not self._win.hidden:
            subprocess.Popen(f'explorer.exe /select,"{to}"')
        return {"ok": True}

    def show_file(self, vid):
        """Explorer with the finished video marked. Opens nothing else."""
        v = self._win.bridge.video(vid)
        p = self._win.content / "exports" / f"{vid}.mp4"
        if not v or not v.get("file") or not p.is_file():
            return {"ok": False}
        if not self._win.hidden:
            subprocess.Popen(f'explorer.exe /select,"{p}"')
        return {"ok": True}

    def drag_look(self, vid):
        """The pointer rests on the button: look up the approval now, so that a drag doesn't have to wait for it."""
        return {"ok": self._safe(self._win.bridge.may_leave, vid)["ok"]}

    def drag_why(self, vid):
        """Why this video was not dragged out just now."""
        return {"why": self._win.no_drag.pop(vid, "")}

    def open_post(self, vid, platform):
        'Details left out.'
        w = self._win
        url = w.bridge.post_url(vid, platform)
        return {"ok": bool(url) and w.open_link({"url": url, "gesture": w.hidden or w.own_click()})}

    def decide_ask(self, vid, decision, note, mark):
        return self._safe(self._win.bridge.prepare, vid, decision, note, mark)

    def decide_cancel(self):
        return self._win.bridge.cancel()

    def decide_do(self, token):
        r = self._safe(self._win.bridge.commit, token)
        if r.get("ok") and r.get("decision") in ("changes", "reject"):  # the note went with it; the window may be closing
            self._win.notes_set({r["video_id"]: ""})
        return r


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


def build_page(look: str, info: dict, extra: str = "") -> str:
    """look: the classes of <html> (Shell.look_class)."""
    def read(name):
        return (PAGE / name).read_text(encoding="utf-8")

    def data(x):
        return json.dumps(x).replace("<", "\\u003c")
    scripts = "\n".join(read(n) for n in ("numbers.gen.js", "base.js", "plain.js", "video.js", "calendar.js", "drafts.js",
                                          "results.js", "ideas.js", "cards.js", "results-growth.js", "results-viewers.js",
                                          "works.js", "today.js", "video-numbers.js", "goingon.js", "system.js", "replies.js",
                                          "jump.js", "app.js"))
    parts = {"/*CSS*/": read("app.css") + read("cards.css"), "/*DATA*/null": data(info), "/*EXTRA*/": extra, "/*JS*/": scripts,
             "THEME": look, "MEDIAHOST": settings.MEDIA_HOST, "APPNAME": settings.NAME, **suitewin.page_parts()}
    return re.sub("|".join(re.escape(k) for k in parts), lambda m: parts[m.group()], read("index.html"))


def message_box(text: str) -> None:
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(settings.NAME), 0x10010)


def main() -> int:
    app = None
    try:
        check = os.environ.get(settings.CHECK)  # a data folder: run hidden with it (to test the shortcut itself)
        copy = os.environ.get(settings.CHECK_CONTENT)
        app = Shell(data=Path(check), hidden=True, **({"content": Path(copy)} if copy else {})) if check else Shell()
        return app.run()
    except Exception as e:
        if app:
            app.log(traceback.format_exc())
        message_box(f"{settings.NAME} could not open its window.\n\n{type(e).__name__}: {e}\n\n"
                    f"Details: {ROOT / 'data' / 'app.log'}")
        return 1
