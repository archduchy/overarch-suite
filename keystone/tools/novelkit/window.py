"""Keystone's window: the suite's shared Electron window (shellwin.py) with the page-drawn title bar.

The frame, full screen, the size switches and the remembered place are the suite kit's (suitewin.py, shellwin.py: copies
that are never changed here). What is Keystone's own is in this file:
- full screen is above the taskbar only while Keystone is in use, keeps WS_CAPTION (Windows plays its minimize animation
  only for a window with a caption) and draws no frame or shadow onto a neighbouring monitor
- which messages of the page save, and so run one after another in the order they were sent
- closing waits for the page while something typed is not saved; signing out keeps the text in the rescue copies
- one window at a time: a second start brings the first one's window forward

app.py makes the page and the Api; nothing here imports it."""
from __future__ import annotations

import ctypes
import json
import os
import subprocess
import sys
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

from . import filedialog, shellwin, suitewin, winmotion
from .features import _log, settings as feat_settings

ORIGIN = "app://keystone"  # the page's own address; the window shows nothing else
SIZE, MIN_SIZE = (1280, 860), (800, 500)
LONGEST = 100_000_000  # characters of one message from the page: a whole novel, twice escaped, still goes through
ASK_LIMIT = 5.0  # seconds a page that hangs gets to answer when the window closes
SETTLE_LIMIT = 0.1  # seconds the first maximized size gets to settle, under the morph's first picture
FLUSH_LIMIT = 2.0  # seconds the page gets to hand over what was just typed, when Windows signs out
# a second start waits longer than a closing copy can take: its last calls, its window program, that one stopped by force
FIRST_LIMIT = shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT + 5.0

_vp, _int = ctypes.c_void_p, ctypes.c_int
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [_vp, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]
_k.GetCurrentThreadId.restype = W.DWORD
_u = ctypes.WinDLL("user32", use_last_error=True)  # private: the signatures set here are nobody else's
for _n, _a, _r in (
        ("GetWindowLongPtrW", [W.HWND, _int], ctypes.c_ssize_t), ("SetWindowLongPtrW", [W.HWND, _int, ctypes.c_ssize_t], ctypes.c_ssize_t),
        ("SetWindowPos", [W.HWND, W.HWND, _int, _int, _int, _int, W.UINT], W.BOOL),
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL), ("PostThreadMessageW", [W.DWORD, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        ("IsZoomed", [W.HWND], W.BOOL), ("IsIconic", [W.HWND], W.BOOL), ("ClientToScreen", [W.HWND, ctypes.POINTER(W.POINT)], W.BOOL),
        ("GetWindowRect", [W.HWND, ctypes.POINTER(W.RECT)], W.BOOL), ("GetClientRect", [W.HWND, ctypes.POINTER(W.RECT)], W.BOOL),
        ("MonitorFromWindow", [W.HWND, W.DWORD], W.HMONITOR), ("GetMonitorInfoW", [W.HMONITOR, _vp], W.BOOL),
        ("GetAncestor", [W.HWND, W.UINT], W.HWND), ("GetWindow", [W.HWND, W.UINT], W.HWND), ("GetForegroundWindow", [], W.HWND),
        ("GetClassNameW", [W.HWND, W.LPWSTR, _int], _int), ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("SetWinEventHook", [W.DWORD, W.DWORD, W.HMODULE, _vp, W.DWORD, W.DWORD, W.DWORD], _vp), ("UnhookWinEvent", [_vp], W.BOOL),
        ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE), ("EnumWindows", [_vp, W.LPARAM], W.BOOL), ("AllowSetForegroundWindow", [W.DWORD], W.BOOL),
        ("GetLayeredWindowAttributes", [W.HWND, _vp, ctypes.POINTER(ctypes.c_ubyte), ctypes.POINTER(W.DWORD)], W.BOOL)):
    _f = getattr(_u, _n)
    _f.argtypes, _f.restype = _a, _r
_dwm = ctypes.WinDLL("dwmapi")
for _n in ("DwmSetWindowAttribute", "DwmGetWindowAttribute"):
    _f = getattr(_dwm, _n)
    _f.argtypes, _f.restype = [W.HWND, W.DWORD, _vp, W.DWORD], ctypes.c_long

CAPTION, THICKFRAME, TOPMOST = 0x00C00000, 0x00040000, 0x00000008

# Actions of the page (Api.x) that save nothing, or save under a lock of their own and take long: they run beside the others.
# Every other action waits for the one sent before it, so the last thing the user did is the one that stays. A name that is
# not here only costs time; one that saves must never be here (tests/test_window.py checks both).
READS = frozenset("""
arcs.check arcs.load arcs.story_checks arcs.volumes backup.list beta.info bookops.join_look bookops.last bookops.split_look
bookops.start bringin.part bringin.read bringin.rows bringin.split bringin.todo canon.changes canon.revision canon.source canon.who
claudeplus.brief claudeplus.edits claudeplus.findings claudeplus.fix_list claudeplus.prompt_fill claudeplus.prompt_form
claudeplus.prompts claudeplus.rule_draft claudeplus.rule_items claudeplus.rule_preview claudeplus.steps comfort.compare
comfort.filters comfort.polls edit.card_check edit.card_open edit.chapter_open edit.flags extras.focus_state extras.new_book_check
extras.new_book_defaults finding.bookmarks finding.lines finding.phrases finding.places finding.replace_preview
finding.replace_state finding.search_names history.diff history.files history.read history.versions ideas.list ideas.read
lore.calendar lore.calendar_text lore.ledger lore.power_plan lore.travel lore.trees market.gaps market.sites market.watch
market.watch_known outreach.comment_find outreach.launch outreach.packs outreach.sound_state outreach.sound_voices phone.status
plan.board plan.hooks plan.preview plan.promises plan.tension planplus.bank planplus.calendar planplus.check planplus.ending
planplus.form planplus.preview planplus.seeds planplus.subplots pub.cal_get pub.check_all pub.check_chapter pub.cover_list
pub.deals pub.export_info pub.export_text pub.link_check pub.links pub.rivals_suggest pub.rules pub.title_list pub.title_score
reading.blind reading.compare reading.continue reading.diary reading.drafts reading.name_card reading.notes
reading.search reading.versions release.diff release.extras_info release.glossary release.note_fill release.notes release.state
release.story revise.check revise.clashes revise.pane revise.repeats revise.rests revise.scenes revise.spelling safety.compare
safety.diff safety.move_check safety.novels safety.overview safety.rescue_get settings.errors settings.get spell.near spell.wrong
stats.feedback stats.import_preview stats.track_status stats.works terms.check terms.state whatif.list whatif.preview
workflow.cli workflow.job_changes workflow.job_log workflow.job_status workflow.jobs workflow.pipeline workflow.today
world.cardinfo world.depth world.map_get world.name_check world.names world.portraits world.power world.relations world.screen
world.voices""".split())
DIALOGS = frozenset("bringin.pick pub.pick_folder safety.pick_file safety.pick_folder".split())  # wait for the user
LONG = {"backup.now": "zips every novel, under history._BACKUP_LOCK", "safety.move_make": "packs every novel, under safety._MOVE",
        "workflow.ask": "waits for Claude"}
BESIDE = READS | DIALOGS | frozenset(LONG)


# ---- what Windows says about a window ------------------------------------------------------------------------------------
class _MONITOR(ctypes.Structure):
    _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD)]


def attr(h: int, n: int) -> int:
    v = _int(0)
    _dwm.DwmGetWindowAttribute(h, n, ctypes.byref(v), 4)
    return v.value


def rects(h: int) -> dict:
    """The window's rect and its monitor's, in physical pixels [left, top, right, bottom]."""
    if not h:
        return {}
    rc, mi = W.RECT(), _MONITOR(cbSize=ctypes.sizeof(_MONITOR))
    _u.GetWindowRect(h, ctypes.byref(rc))
    ok = _u.GetMonitorInfoW(_u.MonitorFromWindow(h, 2), ctypes.byref(mi))  # MONITOR_DEFAULTTONEAREST
    m = mi.rcMonitor
    return {"rect": [rc.left, rc.top, rc.right, rc.bottom], "monitor": [m.left, m.top, m.right, m.bottom] if ok else None}


def client_size(h: int) -> tuple[int, int]:
    rc = W.RECT()
    _u.GetClientRect(h, ctypes.byref(rc))
    return rc.right - rc.left, rc.bottom - rc.top


def passing_size(h: int) -> bool:
    """Does the page of this maximized window end 2 px short of an edge of the monitor's work area?"""
    mi, c = _MONITOR(cbSize=ctypes.sizeof(_MONITOR)), winmotion.client_rect(h)
    if not c or not _u.GetMonitorInfoW(_u.MonitorFromWindow(h, 2), ctypes.byref(mi)):
        return False
    w = mi.rcWork
    return 2 in (c[0] - w.left, c[1] - w.top, w.right - c[2], w.bottom - c[3])


def taskbar_over(h: int) -> bool:
    """Is a taskbar of this window's monitor drawn above the window? (The self-test and the morph ask.)"""
    x, name = h, ctypes.create_unicode_buffer(64)
    for _ in range(2000):
        x = _u.GetWindow(x, 3)  # GW_HWNDPREV: the next window up
        if not x:
            return False
        _u.GetClassNameW(x, name, 64)
        if name.value in ("Shell_TrayWnd", "Shell_SecondaryTrayWnd") and _u.MonitorFromWindow(x, 2) == _u.MonitorFromWindow(h, 2):
            return True
    return False


def alpha(h: int) -> int:
    """How much of the window is to be seen: 0 (nothing) to 255."""
    a, flags = ctypes.c_ubyte(255), W.DWORD(0)
    if _u.GetLayeredWindowAttributes(h, None, ctypes.byref(a), ctypes.byref(flags)) and flags.value & 2:  # LWA_ALPHA
        return a.value
    return 255


def find_window(app_id: str) -> int:
    """The window of a running copy (it carries the id as a window property), or 0."""
    found = []

    def each(h, _lp):
        if _u.GetPropW(h, app_id):
            found.append(int(h))
            return False
        return True
    cb = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)(each)
    _u.EnumWindows(ctypes.cast(cb, _vp), 0)
    return found[0] if found else 0


def open_outside(target: str) -> None:
    """A web address or a local file, in the program the user has chosen for it. Never through a list of browsers to try."""
    os.startfile(target)


def message_box(text: str, title: str) -> None:
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(title), 0x10010)


# ---- the window ----------------------------------------------------------------------------------------------------------
class Window(suitewin.Window):
    """page() -> the page's text. data: the window's own folder (its place, the browser profile). hidden: for the self-test,
    not to be seen, never active, no taskbar button. dirty() -> bool: something typed is not saved."""

    parts = {"text": True}  # win_edit for the page's own text menu (page/94-textmenu.js); the red marks are Keystone's own

    def __init__(self, page, *, data: Path, title: str = "Keystone", app_id: str, log, icon: Path | None = None, hidden: bool = False,
                 dirty=lambda: False, closed=lambda: None, relaunch: Path | None = None):
        self.page, self.data, self.title, self.hidden, self.write_log = page, Path(data), title, hidden, log
        self.app_id = app_id + (f".Test{os.getpid()}" if hidden else "")
        self.icon, self.dirty, self.closed_by, self.start_file = icon, dirty, closed, relaunch
        self.data.mkdir(parents=True, exist_ok=True)
        self.mutex, self.refused, self.links, self.blocked = None, 0, [], []
        self.ready = threading.Event()
        self.over = False     # above the taskbar (full screen, Keystone in use)
        self.watching = 0     # the thread that follows which window is in use
        self.crashed = False
        self.bar_hides = False  # this PC's taskbar hides itself
        self.close_now = False  # the self-test closes its window without asking the page
        self.look_load()

    # ---- the look: the theme is one of Keystone's settings ----------------------------------------------------------------
    def look_load(self) -> None:
        suitewin.sharp()
        self.theme, self.reduce_motion, self.brought, self.full = current_theme(), False, 0, suitewin._Full()

    def set_theme(self, dark: bool) -> None:
        """The Settings page has switched the theme."""
        self.theme = "dark" if dark else "light"
        if self.hwnd:
            super().tint()
            self.shell.post("back", color=suitewin.BACK[self.theme])

    # ---- small files --------------------------------------------------------------------------------------------------------
    def log(self, text: str) -> None:
        self.write_log(str(text).rstrip())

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
        """False: it is not on the disk (the log says why), so the caller must not take it for saved."""
        try:
            tmp = self.data / (name + ".tmp")
            tmp.write_text(json.dumps(d), encoding="utf-8")
            for left in range(20, -1, -1):
                try:
                    os.replace(tmp, self.data / name)
                    return True
                except PermissionError:  # somebody reads the file just now (a virus scanner): once more in a moment
                    if not left:
                        raise
                    time.sleep(0.05)
        except OSError:
            self.log(traceback.format_exc())
        return False

    # ---- what the page may call --------------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        """The page is Keystone's own text and gets the Api's public names only; what an action is given is checked by
        features.dispatch and by the Api's methods themselves."""
        if type(args) is not list or name in ("win_theme", "win_motion"):
            return False
        known = self.win_allowed(name, args)
        if known is not None:
            return known
        return len(args) <= 8

    def in_order(self, name: str, args: list) -> bool:
        return name == "scrape_start" or (name == "x" and not (args and args[0] in BESIDE))

    # ---- one window at a time ----------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first one. A second start brings the first one's window forward and returns False."""
        end = time.time() + FIRST_LIMIT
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
                self.log("another start holds the lock but has no window")
                if not self.hidden:
                    message_box(f"{self.title} is already starting, or it is not responding. Try again in a moment.", self.title)
                return False
            time.sleep(0.2)

    def free(self) -> None:
        m, self.mutex = self.mutex, None
        if m:
            _k.CloseHandle(m)

    # ---- running ------------------------------------------------------------------------------------------------------------
    def run(self, api, then=None, **more) -> int:
        """Opens the window and returns when it is gone. first() comes before it."""
        api._win = self
        try:
            self.show_window(api, html=self.page(), origin=ORIGIN, size=SIZE, min_size=MIN_SIZE, profile=self.data / "profile",
                             icon=self.icon, relaunch=self._relaunch(), then=then, longest=LONGEST, **more)
        finally:
            self._watch(False)
            try:
                self.closed_by()  # phone access and the like end with the window
            except Exception:
                self.log(traceback.format_exc())
            self.free()
        if self.lost:  # a box waits for the user, so only now: nothing of this run holds up a new start any more
            self.say_lost()
        return 0

    def say_lost(self) -> None:
        """The window program ended by itself: say so, not just a window that vanishes."""
        if not self.hidden:
            message_box(f"{self.title}'s window stopped working and has closed. Open {self.title} again: text you had not saved "
                        "is offered there.\n\nDetails are in app.log in Keystone's folder.", self.title)

    def _relaunch(self) -> str:
        """So a pinned window keeps its own name and icon and starts Keystone, not the window program."""
        if not self.start_file:
            return ""
        exe = Path(sys.executable).with_name("pythonw.exe")
        return subprocess.list2cmdline([str(exe if exe.is_file() else sys.executable), str(self.start_file)])

    def window_event(self, m: dict) -> None:
        ev = m.get("ev")
        if ev == "loaded":
            self.crashed = False
            self.ready.set()
        elif ev == "blocked":
            self.blocked.append(str(m.get("url"))[:200])
        elif ev == "link":
            self.links.append((str(m.get("url"))[:200], self.open_link(m)))
        elif ev == "page-gone":
            self.crashed = True  # until it is back: it can't be asked, and its text is in the rescue copies
            threading.Thread(target=self.redraw, name="redraw", daemon=True).start()

    def redraw(self) -> None:
        """The page's own process has crashed: the page comes back by itself and offers the rescued text."""
        time.sleep(1)
        self.shell.post("html", html=self.page())

    # ---- closing ------------------------------------------------------------------------------------------------------------
    def on_close(self) -> bool:
        """While something typed is not saved, the page asks, and closes the window itself when the answer is yes. A page that
        does not answer at all goes to the kit's own question (Keep open, Close anyway)."""
        if self.hwnd:
            filedialog.close(self.hwnd)
        if self.close_now or self.crashed or not self.dirty():
            return True
        asked = self.shell.js("window.__oaEditClose?(window.__oaEditClose(),true):false", timeout=ASK_LIMIT)
        return asked is not True

    def signing_out(self) -> None:
        """Text typed in the last two seconds goes into its rescue copy; the next start offers it."""
        try:
            self.shell.js("window.OA&&OA.rescue&&OA.rescue.flush?OA.rescue.flush():0", timeout=FLUSH_LIMIT)
        except Exception as e:
            self.log(f"signing out: the page did not hand over its last text: {e}")
        self.closed_by()

    # ---- full screen ---------------------------------------------------------------------------------------------------------
    def tint(self) -> None:
        super().tint()
        self._frame()

    def _frame(self) -> None:
        """In full screen: the caption style back (the window program drops it, and without it Windows plays no minimize
        animation), no frame to size it by, no frame or shadow drawn by Windows. Out of it: no longer above all others."""
        h, fs = self.hwnd, self.full.on
        flags = 0x0002 | 0x0001 | 0x0010 | 0x0200  # NOMOVE | NOSIZE | NOACTIVATE | NOOWNERZORDER
        if fs:
            style = _u.GetWindowLongPtrW(h, -16)
            want = (style | CAPTION) & ~THICKFRAME
            if want != style:
                _u.SetWindowLongPtrW(h, -16, want)
                _u.SetWindowPos(h, None, 0, 0, 0, 0, flags | 0x0020 | 0x0004)  # FRAMECHANGED | NOZORDER
        elif _u.GetWindowLongPtrW(h, -20) & TOPMOST:
            _u.SetWindowPos(h, -2, 0, 0, 0, 0, flags)
        self.over = self.over and fs
        _dwm.DwmSetWindowAttribute(h, 2, ctypes.byref(_int(1 if fs else 0)), 4)  # NCRENDERING_POLICY: disabled, or as the style says
        self._watch(fs)

    def level(self, fg: int) -> None:
        """Above the taskbar while the app (or its own dialog) is in use or the work is on another monitor; behind the window
        in use when that one is on the same monitor, so Alt+Tab and the Start menu behave as usual."""
        h = self.hwnd
        if _u.GetAncestor(fg, 3) == h or _u.MonitorFromWindow(fg, 2) != _u.MonitorFromWindow(h, 2):  # GA_ROOTOWNER
            after = -1  # HWND_TOPMOST
        elif _u.GetWindowLongPtrW(fg, -20) & TOPMOST:
            after = -2  # HWND_NOTOPMOST: the window in use is topmost itself
        else:
            after = fg  # right behind it
        self.over = after == -1
        _u.SetWindowPos(h, after, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010 | 0x0200)

    def _watch(self, on: bool) -> None:
        """While full screen, a thread is told by Windows whenever another window comes to the front."""
        if not on:
            tid, self.watching = self.watching, 0
            if tid > 0:
                _u.PostThreadMessageW(tid, 0x0012, 0, 0)  # WM_QUIT
        elif not self.watching:
            self.watching = -1
            threading.Thread(target=self._follow, name="in-use", daemon=True).start()

    def _follow(self) -> None:
        def changed(_hook, _event, fg, *_):
            try:
                if self.full.on and fg:
                    self.level(fg)
            except Exception:
                self.log(traceback.format_exc())
        msg = W.MSG()
        ctypes.WinDLL("user32").PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)  # from here on the thread has a queue
        cb = ctypes.WINFUNCTYPE(None, _vp, W.DWORD, W.HWND, W.LONG, W.LONG, W.DWORD, W.DWORD)(changed)
        hook = _u.SetWinEventHook(3, 3, None, ctypes.cast(cb, _vp), 0, 0, 0)  # EVENT_SYSTEM_FOREGROUND
        me = _k.GetCurrentThreadId()
        if self.watching != -1:  # full screen was left before this thread was up
            _u.PostThreadMessageW(me, 0x0012, 0, 0)
        else:
            self.watching = me
        u = ctypes.WinDLL("user32")
        while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            u.DispatchMessageW(ctypes.byref(msg))
        if hook:
            _u.UnhookWinEvent(hook)

    # ---- size switches that morph ----------------------------------------------------------------------------------------------
    def _make_stage(self) -> None:
        """The kit's, with the taskbar looked after before the morph's last picture goes."""
        super()._make_stage()
        if self.full.stage:
            self.full.stage.taskbar_over = self._taskbar_before_end

    def _taskbar_before_end(self) -> bool:
        over = self.full.on and taskbar_over(self.hwnd)
        if over:
            self.level(self.hwnd)
        return over

    def _stage_begin(self, seq: int, why: str, drawn: bool = True) -> bool:
        path = os.environ.get("NOVELKIT_STAGE_PATH") if self.hidden else None  # the self-test's mixed-DPI round
        if path and path != "stage" and self.full.stage:
            self.full.path = path
            self.full.stage.cancel("mixed-dpi")
            return False
        staged = super()._stage_begin(seq, why, drawn)
        if self.full.path != "stage" and not self._off_screen():
            self.log(f"window switch {why}: {self.full.path}")
        return staged

    def _size_moved(self, seq: int) -> None:
        """The first time a window is maximized, Chromium leaves 2 px free at the bottom until Windows has told it whether the
        taskbar hides itself, then takes them back. The morph must not aim at that passing size: its last picture would be
        2 px off and the page's new picture would not fit."""
        end = time.perf_counter() + SETTLE_LIMIT
        while not self.bar_hides and not self.full.on and _u.IsZoomed(self.hwnd) and passing_size(self.hwnd):
            if time.perf_counter() > end:
                self.bar_hides = True  # the taskbar does hide itself: the 2 px stay
                self.log("the maximized window keeps 2 px free for a taskbar that hides itself")
                break
            time.sleep(0.002)
        super()._size_moved(seq)

    def end_morph(self, why: str) -> bool:
        """The real window is shown and the stage goes at once. True when there was something to end."""
        s = self.full.stage
        if not (s and (s.run is not None or s.hand is not None or s.shown)):
            return False
        self.fs_reveal(self.full.seq, why)
        return s.cancel(why)

    def fs_reveal(self, seq: int, why: str) -> bool:
        if not super().fs_reveal(seq, why):
            return False
        for e in reversed(self.full.log):  # for the self-test: where the window was when it came back
            if e["ev"] == "reveal" and e["seq"] == seq:
                e["client"] = list(winmotion.client_rect(self.hwnd) or [])
                break
        if self.full.on:
            self.level(self.hwnd)
        return True

    # ---- the page's messages --------------------------------------------------------------------------------------------------
    def win_state(self) -> dict:
        st = self.full.stage
        return {"chrome": True, **super().win_state(), "taskbarOver": bool(self.over and taskbar_over(self.hwnd)),
                # the morph's curve and duration (winmotion reads them from page/95-motion.*), Windows' own animation
                # switches, and whether the stage is up (the self-test waits for it to go)
                "motion": {"ease": winmotion._TOK["ease"], "ms": winmotion.DUR_MS, **winmotion.anim_settings()},
                "stage": {"ok": bool(st and st.ok), "active": bool(st and (st.run is not None or st.hand is not None)),
                          "error": st.error if st else "off"},
                **rects(self.hwnd)}


def current_theme() -> str:
    """Dark is the app's look whatever the Windows theme. OVERARCH_THEME wins; otherwise the Settings page's theme."""
    env = feat_settings.env_theme()
    if env:
        return env
    try:
        return "light" if feat_settings.load().get("theme") == "light" else "dark"
    except Exception as exc:
        _log(f"current_theme: {exc}")
        return "dark"
