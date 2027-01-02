"""The hub's window: the family's shared Electron window with a page-drawn title bar (no Edge, no WebView2).

The page is one local text (index.html with app.css and app.js put into it): no web port, no network, no other page.
It can call the methods Hub.allowed names and nothing else; each call's arguments are checked before anything runs.
The frame, full screen, size switches, theme and remembered place are the suite kit's (suitewin.py, shellwin.py, winmotion.py
and page/suite.css, suite.js, icons.js): copies that are never changed here.
The window belongs to a child program that ends with the hub. The apps are started from this program, not from that one, so
they stay open however either of the two ends.
Only the update notice (updates.py) talks to the internet, and only in a copy that the installer made; the page sends it one word."""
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

from . import shellwin, suitewin, winapi
from .control import BREAKAWAY, Control
from .linking import WORDS, Linking
from .registry import Registry
from .taste import Taste

ROOT = Path(__file__).resolve().parent.parent
PAGE = Path(__file__).resolve().parent / "page"
ORIGIN = "app://overarch"  # the page's own address; the window shows nothing else
LOG_CAP = 200_000
ACTIONS = ("open", "close", "restart", "folder", "dismiss", "open_all", "settings", "refresh", "beta")
# A hub that closes keeps its lock until its window's program is gone (the kit waits at most 111 s for that) and its three helper
# threads too (2 s each), so a second start waits a little longer; only then is the way free.
FREE_WAIT = shellwin.CLOSE_WAIT + shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT + 3 * suitewin.winmotion.THREAD_LIMIT + 4
UPDATE_STOP = 5.0  # seconds: a download that runs when the window closes gets this long to end and clean up
PROFILES = (".window", ".window-2")  # the window program's own files; the second one while a newer hub takes over

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_vp = ctypes.c_void_p
for _n, _a, _r in (
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        ("AllowSetForegroundWindow", [W.DWORD], W.BOOL),
        ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("SetPropW", [W.HWND, W.LPCWSTR, W.HANDLE], W.BOOL), ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE),
        ("RemovePropW", [W.HWND, W.LPCWSTR], W.HANDLE), ("EnumWindows", [_vp, W.LPARAM], W.BOOL)):
    _f = getattr(_u, _n)
    _f.argtypes, _f.restype = _a, _r
_u.IsWindowVisible.argtypes, _u.IsWindowVisible.restype = [W.HWND], W.BOOL
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [_vp, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]


class Hub(suitewin.Window):
    """One hub window. data: its own folder (window place, theme, log, the window's profile). hidden: for the self-test,
    not to be seen, never active, no taskbar button."""

    def __init__(self, config: Path = ROOT / "apps.json", data: Path = ROOT / "data", hidden=False, control_kw=None, link=None, updates=None):
        self.data, self.hidden = Path(data), hidden
        self.data.mkdir(parents=True, exist_ok=True)
        self.log_lock = threading.Lock()
        self.reg = Registry(config, log=self.log)
        h = self.reg.hub
        self.title = h.get("window_title") or h.get("name") or "Overarch"
        self.app_id = (h.get("app_id") or "OverarchHub.Desktop.1") + (f".Test{os.getpid()}" if hidden else "")
        self.icon = Path(config).parent / (h.get("icon") or "icon/overarch-hub-1.ico")
        self.look_load()
        self.born = self.reg.version.read()  # the version this window runs
        self.again = False        # a newer hub is being opened in this one's place
        self.again_command = None if hidden else launch_command()
        self.control = Control(self.reg, log=self.log, **{"focus": self.bring_forward, **(control_kw or {})})
        self.linking = Linking(self, link or (None if hidden else Linking.real))
        self.taste = Taste(self.data / "taste", log=self.log)
        self.updates = (updates or update_notice)(self)
        self.mutex = self.profile_lock = None
        self.blocked: list[str] = []
        self.refused = 0
        self.ready = threading.Event()  # the page has been there once
        self.here = threading.Event()   # and it is there now: loaded, not crashed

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
            except OSError:
                pass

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
                except PermissionError:  # somebody reads the file just now: once more in a moment
                    if not left:
                        raise
                    time.sleep(0.05)
            return True
        except OSError:
            self.log(traceback.format_exc())
            return False

    # ---- what the page may call --------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        if type(name) is not str or type(args) is not list:
            return False
        known = self.win_allowed(name, args)
        if known is not None:
            return known
        if name in ("hub_info", "hub_state"):
            return not args
        if name == "hub_link":
            return len(args) == 1 and type(args[0]) is str and args[0] in WORDS
        if name == "hub_update":
            if self.updates is None:  # no notice in this copy, so there is nothing to say to it
                return False
            from .updates import WORDS as UPDATE_WORDS
            return len(args) == 1 and type(args[0]) is str and args[0] in UPDATE_WORDS
        if name == "hub_taste":
            return self.taste.allowed(args)
        if name == "hub_do":
            return (len(args) == 2 and all(type(a) is str for a in args) and args[0] in ACTIONS
                    and (args[1] == "" or re.fullmatch(r"[a-z][a-z0-9-]{0,30}", args[1]) is not None))
        return False

    def in_order(self, name, args) -> bool:
        """What changes something runs one after another, as the page sent it. These two only show something."""
        if type(args) is not list or not args or type(args[0]) is not str:
            return False  # odd arguments: the call itself refuses them
        if name == "hub_taste":
            return self.taste.changes(args)
        return name == "hub_do" and args[0] not in ("folder", "settings")  # hub_link and hub_update have their own locks, and a link may take a while

    def refresh(self) -> dict:
        """The refresh button. A newer hub than the running one: it opens in this one's place. Otherwise the list and
        everything on the tiles is read again."""
        now = self.reg.version.read()
        if now and now != self.born and self.again_command:
            if not self.again:
                self.again = True
                threading.Thread(target=self._start_again, name="start-again", daemon=True).start()
            return {"ok": True}
        return self.control.do("refresh")

    def _start_again(self) -> None:
        """The new hub opens first, in the same place; this window closes once that one is on the screen. When it does
        not come up, this one stays."""
        try:
            self.save_place()
            _u.RemovePropW(self.hwnd, self.app_id)  # the new one is now the hub that a further start finds
            if self.mutex:
                _k.CloseHandle(self.mutex)
                self.mutex = None
            kw = dict(cwd=str(ROOT), env=winapi.user_environment(), close_fds=True)
            try:
                p = subprocess.Popen(self.again_command, creationflags=BREAKAWAY, **kw)
            except PermissionError:  # no breakaway allowed here
                self.log("the new hub: started without breakaway, so it can end together with what started this one")
                p = subprocess.Popen(self.again_command, creationflags=0x200, **kw)
            end = time.monotonic() + 40
            while time.monotonic() < end:
                h = find_window(self.app_id)
                if h and _u.IsWindowVisible(h):
                    if not self.hidden and winapi.foreground_is_mine():
                        self.bring_forward(h)  # right above this one, so it is the next in front when this one goes
                    time.sleep(1)
                    _u.PostMessageW(self.hwnd, 0x0010, 0, 0)
                    return
                if p.poll() is not None and not h:
                    break
                time.sleep(0.1)
            self.log(f"the new hub did not open (exit code {p.poll()})")
        except Exception:
            self.log(traceback.format_exc())
        self.again = False
        _u.SetPropW(self.hwnd, self.app_id, 1)
        self.mutex = _k.CreateMutexW(None, False, "Local\\" + self.app_id)
        if not self.hidden:
            message_box("The new version of Overarch did not start, so this one stays open.")

    def bring_forward(self, h: int) -> bool:
        """Another program's window."""
        shell = self.shell
        return winapi.bring_forward(h, self.hwnd, shell and (lambda until: shell.post("blur", until=int(until * 1000))))

    def page(self) -> str:
        return build_page(self.look_class(), {**self.control.info(), "updates": self.updates is not None})

    # ---- one hub at a time -------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first hub. A second start brings the first one's window forward and returns False."""
        end = time.time() + FREE_WAIT + (UPDATE_STOP if self.updates else 0)
        with suitewin.StillClosing(self.title, self.app_id, quiet=self.hidden) as note:
            while time.time() <= end:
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
                note.look()
                time.sleep(0.2)
        self.log("another hub holds the lock but has no window")
        if not self.hidden:
            message_box("Overarch is already starting, or it is not responding. Try again in a moment.")
        return False

    # ---- running -----------------------------------------------------------------------------------------------------
    def run(self, then=None) -> int:
        if not self.first():
            return 0
        try:
            self.show_window(Api(self), html=self.page(), origin=ORIGIN, profile=self._profile(), icon=self.icon,
                             relaunch=subprocess.list2cmdline(launch_command()), then=then, size=(1060, 760),
                             media={"taste": str(self.taste.root)})  # its pictures: media://taste/<board>/<picture>, from this folder only
        finally:
            try:
                if self.updates:  # first: the next hub must not find a download of this one still at work
                    self.updates.close(UPDATE_STOP)
            finally:
                for h in (self.profile_lock, self.mutex):
                    if h:
                        _k.CloseHandle(h)
                self.profile_lock = self.mutex = None
        if self.lost:
            self.say_lost()
        self.control.finish()
        return 0

    def _profile(self) -> Path:
        """The window program's folder. Two of them must never share one: while a newer hub opens beside this one
        (_start_again), it takes the other."""
        for name in PROFILES:
            ctypes.set_last_error(0)
            m = _k.CreateMutexW(None, False, f"Local\\{self.app_id}{name}")
            if m and ctypes.get_last_error() != 183:
                self.profile_lock = m
                return self.data / name
            if m:
                _k.CloseHandle(m)
        raise RuntimeError("two other hubs are still closing; open Overarch again in a moment")

    def window_event(self, m: dict) -> None:
        ev = m.get("ev")
        if ev == "loaded":
            self.here.set()
            self.ready.set()
        elif ev == "blocked":
            self.blocked.append(m["url"][:80])
        elif ev == "link":  # the page has no links
            self.blocked.append("new window")
        elif ev == "page-gone":
            self.here.clear()
            threading.Thread(target=self.redraw, name="redraw", daemon=True).start()

    def window_lost(self, why: str) -> None:
        self.log(f"the window is gone: {why}")

    def say_lost(self) -> None:
        """The window program ended by itself: say so, not just a window that vanishes."""
        if not self.hidden:
            message_box("Overarch's window stopped working and has closed. Your apps are not affected; open "
                        f"Overarch again.\n\nDetails: {self.data / 'app.log'}")

    def redraw(self) -> None:
        time.sleep(1)
        self.here.clear()
        self.shell.post("html", html=self.page())


def update_notice(hub: Hub):
    """The update notice (updates.py), or None: for a hidden hub, in a copy that no installer made, and as long as no key is known,
    because nothing could be believed then. Its code, with the network in it, is loaded only when there is a notice.
    Each of its files is loaded in here, never at the top: an update that was cut short can have damaged it, and Overarch opens all the same."""
    apps = ROOT.parent  # the folder with all the apps
    if hub.hidden or not os.path.exists(apps / "Setup files" / "installed.json"):
        return None
    try:
        from . import update_start
        if half := update_start.unfinished(apps):
            hub.log(f"the last setup or update of the apps was cut short: {str(half)[:200]}")
    except Exception:
        hub.log("whether the last update was cut short can't be told:\n" + traceback.format_exc())
    try:
        from . import update_trust
        if not update_trust.KEYS:
            return None
        from .updates import Updates, open_apps_of, update_folder
        return Updates(apps, hub.data, update_folder(), open_apps=lambda: open_apps_of(hub.control), log=hub.log)
    except Exception:  # Overarch itself works without it
        hub.log("there is no update notice this time:\n" + traceback.format_exc())
        return None


def launch_command() -> list[str]:
    exe = Path(sys.executable).with_name("pythonw.exe")
    return [str(exe if exe.is_file() else sys.executable), str(ROOT / "Overarch.pyw")]


class Api(suitewin.WinApi):
    """Everything the page can reach (Hub.allowed has checked the name and arguments before)."""

    def _safe(self, fn, *a):
        try:
            return fn(*a)
        except Exception:
            self._win.log(traceback.format_exc())
            return {"ok": False}

    def hub_info(self):
        return self._safe(self._win.control.info)

    def hub_state(self):
        return self._safe(self._win.control.state)

    def hub_link(self, word):
        return self._safe(self._win.linking.do, word)

    def hub_update(self, word):
        return self._safe(self._win.updates.do, word) if self._win.updates else {"ok": False}

    def hub_taste(self, word, args):
        return self._safe(self._win.taste.do, word, args)

    def hub_do(self, action, app_id):
        if action == "refresh":
            return self._safe(self._win.refresh)
        return self._safe(self._win.control.do, action, app_id)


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
    """look: the classes of <html> (Hub.look_class)."""
    def read(name):
        return (PAGE / name).read_text(encoding="utf-8")
    data = json.dumps(info).replace("<", "\\u003c")
    parts = {"/*CSS*/": read("app.css"), "/*DATA*/null": data, "/*EXTRA*/": extra, "/*JS*/": read("app.js"),
             "/*TASTE_CSS*/": read("taste.css"), "/*TASTE_JS*/": read("taste.js"),
             "/*UPDATE_CSS*/": read("update.css"), "/*UPDATE_JS*/": read("update.js"), "THEME": look, **suitewin.page_parts()}
    return re.sub("|".join(re.escape(k) for k in parts), lambda m: parts[m.group()], read("index.html"))


def message_box(text: str) -> None:
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p("Overarch"), 0x10010)


def setup_line(hub: Hub | None) -> str:
    """One more line for the error box when a cut-short update may be the reason, else "". update_start.py can be damaged by it too."""
    try:
        from . import update_start
        return update_start.error_line(ROOT.parent)
    except Exception:
        if hub:  # without one, Overarch.pyw has logged it: it asks that file before it loads this one
            hub.log(traceback.format_exc())
        return ""


def main() -> int:
    hub = None
    try:
        check = os.environ.get("OVERARCH_HUB_CHECK")  # a data folder: run hidden with it (to test the shortcut itself)
        hub = Hub(data=Path(check), hidden=True) if check else Hub()
        return hub.run()
    except Exception as e:
        if hub:
            hub.log(traceback.format_exc())
        message_box("\n\n".join(x for x in ("Overarch could not open its window.", setup_line(hub), f"{type(e).__name__}: {e}",
                                           f"Details: {ROOT / 'data' / 'app.log'}") if x))
        return 1
