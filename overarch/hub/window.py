"""The hub's window: pywebview (WinForms + WebView2) with the family's page-drawn title bar.

The page is one local text (index.html with app.css and app.js put into it): no web port, no network, no other page.
It can call the methods Hub.allowed names and nothing else; each call's arguments are checked before anything runs.
The frame, full screen, size switches, theme and remembered place are the suite kit's (suitewin.py, winmotion.py and
page/suite.css, suite.js, icons.js): copies that are never changed here."""
from __future__ import annotations

import ctypes
import inspect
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

from . import suitewin
from .control import BREAKAWAY, Control
from .registry import Registry
from .winapi import user_environment

ROOT = Path(__file__).resolve().parent.parent
PAGE = Path(__file__).resolve().parent / "page"
LOG_CAP = 200_000
ACTIONS = ("open", "close", "restart", "folder", "dismiss", "open_all", "settings", "refresh", "beta")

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
    """One hub window. data: its own folder (window place, theme, log, WebView profile). hidden: for the self-test,
    cloaked, never active, no taskbar button."""

    def __init__(self, config: Path = ROOT / "apps.json", data: Path = ROOT / "data", hidden=False, control_kw=None):
        self.data, self.hidden = Path(data), hidden
        self.data.mkdir(parents=True, exist_ok=True)
        self.log_lock = threading.Lock()
        self.reg = Registry(config)
        h = self.reg.hub
        self.title = h.get("window_title") or h.get("name") or "Overarch"
        self.app_id = (h.get("app_id") or "OverarchHub.Desktop.1") + (f".Test{os.getpid()}" if hidden else "")
        self.icon = Path(config).parent / (h.get("icon") or "icon/overarch-hub-1.ico")
        self.look_load()
        self.born = self.reg.version.read()  # the version this window runs
        self.again = False        # a newer hub is being opened in this one's place
        self.again_command = None if hidden else launch_command()
        self.control = Control(self.reg, log=self.log, **(control_kw or {}))
        self.hwnd, self.win, self.mutex = 0, None, None
        self.pages = 1            # how many times our own page may still be loaded
        self.blocked: list[str] = []
        self.refused = 0
        self.gave_up = False
        self.ready = threading.Event()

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
        try:
            d = json.loads((self.data / name).read_text(encoding="utf-8"))
            return d if isinstance(d, dict) else {}
        except (OSError, ValueError):
            return {}

    def _write(self, name: str, d: dict) -> None:
        try:
            tmp = self.data / (name + ".tmp")
            tmp.write_text(json.dumps(d), encoding="utf-8")
            os.replace(tmp, self.data / name)
        except OSError:
            self.log(traceback.format_exc())

    # ---- what the page may call --------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        if type(args) is not list:
            return False
        known = self.win_allowed(name, args)
        if known is not None:
            return known
        if name in ("hub_info", "hub_state"):
            return not args
        if name == "hub_do":
            return (len(args) == 2 and all(type(a) is str for a in args) and args[0] in ACTIONS
                    and (args[1] == "" or re.fullmatch(r"[a-z][a-z0-9-]{0,30}", args[1]) is not None))
        return False

    def parse(self, raw):
        """(name, args, call id) of a message from the page, or None: then nothing happens."""
        try:
            if type(raw) is not str or len(raw) > 2000:
                return None
            name, params, vid = json.loads(raw)
            if not (type(name) is str and type(params) is str and type(vid) is str
                    and re.fullmatch(r"[0-9A-Za-z-]{1,40}", vid)):
                return None
            args = json.loads(params)
            return (name, args, vid) if self.allowed(name, args) else None
        except (ValueError, TypeError):
            return None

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
            kw = dict(cwd=str(ROOT), env=user_environment(), close_fds=True)
            try:
                p = subprocess.Popen(self.again_command, creationflags=BREAKAWAY, **kw)
            except PermissionError:
                p = subprocess.Popen(self.again_command, creationflags=0x200, **kw)
            end = time.monotonic() + 40
            while time.monotonic() < end:
                h = find_window(self.app_id)
                if h and _u.IsWindowVisible(h):
                    time.sleep(1)  # its page draws itself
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

    def page(self) -> str:
        return build_page(self.look_class(), self.control.info())

    # ---- one hub at a time -------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first hub. A second start brings the first one's window forward and returns False."""
        end = time.time() + 10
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
                self.log("another hub holds the lock but has no window")
                if not self.hidden:
                    message_box("Overarch is already starting, or it is not responding. Try again in a moment.")
                return False
            time.sleep(0.2)

    # ---- running -----------------------------------------------------------------------------------------------------
    def run(self, then=None) -> int:
        if not self.first():
            return 0
        import webview
        self._patch_webview()
        if self.hidden:
            _never_active()
            os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (
                "--disable-features=ElasticOverscroll,CalculateNativeWinOcclusion --disable-renderer-backgrounding "
                "--disable-backgrounding-occluded-windows --disable-background-timer-throttling")
        try:
            ctypes.WinDLL("shell32").SetCurrentProcessExplicitAppUserModelID(ctypes.c_wchar_p(self.app_id))
        except OSError:
            self.log(traceback.format_exc())
        saved = self.place()
        kw = {"focus": False} if self.hidden else {}
        if saved:
            kw.update(x=0, y=0, maximized=saved["max"])
        self.win = webview.create_window(self.title, html=self.page(), js_api=Api(self), width=1060, height=760,
                                         min_size=suitewin.MIN_SIZE, shadow=False,
                                         background_color=suitewin.BACK[self.theme], **kw)

        def before_show():
            self.hwnd = int(self.win.native.Handle.ToInt64())
            _u.SetPropW(self.hwnd, self.app_id, 1)  # first: a second start finds this window by it
            self.win.native.browser.webview.AllowExternalDrop = False
            if not self.hidden:
                self._relaunch()
            self.dress(saved)

        def guarded():
            try:
                before_show()
            except Exception:
                self.log(traceback.format_exc())

        def closing():
            try:
                self.save_place()
                _u.RemovePropW(self.hwnd, self.app_id)  # from here on a new start opens its own window
            except Exception:
                self.log(traceback.format_exc())
        self.win.events.before_show += guarded
        self.win.events.loaded += self.ready.set
        self.win.events.closing += closing
        extra = {"icon": str(self.icon)} if self.icon.is_file() else {}
        try:
            webview.start(then, (self,) if then else None, gui="edgechromium", private_mode=False,
                          storage_path=str(self.data / ".webview"), **extra)
        finally:
            if self.mutex:
                _k.CloseHandle(self.mutex)
                self.mutex = None
        self.control.finish()
        return 0

    def _patch_webview(self) -> None:
        """Our own entry point for page messages, and a lock on what the window may show. When pywebview no longer
        looks the way this relies on, the hub does not open (better than open and unlocked)."""
        from webview.platforms import edgechromium as ec
        init = inspect.getsource(ec.EdgeChrome.__init__)
        ready = getattr(ec.EdgeChrome.on_webview_ready, "_hub_orig", ec.EdgeChrome.on_webview_ready)
        src = inspect.getsource(ready)
        if ("WebMessageReceived += self.on_script_notify" not in init
                or "CoreWebView2InitializationCompleted += self.on_webview_ready" not in init
                or "NewWindowRequested += self.on_new_window_request" not in src
                or not callable(getattr(ec, "js_bridge_call", None))):
            raise RuntimeError("this pywebview version is not the one the hub was built for (6.2.1)")
        hub = self

        def on_script_notify(self, _sender, args):
            got = hub.parse(str(args.get_WebMessageAsJson()))
            if got is None:
                hub.refused += 1
                return
            try:
                ec.js_bridge_call(self.pywebview_window, *got)
            except Exception:
                hub.log(traceback.format_exc())

        def guard(_sender, args):
            try:
                uri = str(args.Uri)
                if uri == "about:blank":
                    return
                if uri.startswith("data:text/html") and hub.pages > 0:
                    hub.pages -= 1
                    return
                hub.blocked.append(uri[:80])
            except Exception:
                hub.log(traceback.format_exc())
            args.Cancel = True

        def on_new_window_request(self, _sender, args):
            args.set_Handled(True)
            hub.blocked.append("new window")

        def failed(_sender, args):
            kind = str(args.ProcessFailedKind)
            hub.log(f"WebView2 process failed: {kind}")
            if kind in ("RenderProcessExited", "1"):
                threading.Thread(target=hub.redraw, name="redraw", daemon=True).start()
            elif kind in ("BrowserProcessExited", "0"):
                hub.give_up(kind)

        def on_webview_ready(self, sender, args):
            if args.IsSuccess:
                sender.CoreWebView2.NavigationStarting += guard
                sender.CoreWebView2.ProcessFailed += failed
            else:
                hub.give_up(str(args.InitializationException))
            ready(self, sender, args)

        def clear_user_data(self):  # on closing: let the browser write its profile and end
            try:
                from System import Convert
                from System.Diagnostics import Process
                pid = Convert.ToInt32(self.webview.CoreWebView2.BrowserProcessId)
                self.webview.Dispose()
                Process.GetProcessById(pid).WaitForExit(5000)
            except Exception:
                pass
        on_webview_ready._hub_orig = ready
        ec.EdgeChrome.on_script_notify = on_script_notify
        ec.EdgeChrome.on_new_window_request = on_new_window_request
        ec.EdgeChrome.on_webview_ready = on_webview_ready
        ec.EdgeChrome.clear_user_data = clear_user_data

    def give_up(self, why: str) -> None:
        """The page's engine is gone and with it the title bar the page draws: say so and close, not a blank window."""
        self.log(f"WebView2 is gone: {why}")
        if self.gave_up:
            return
        self.gave_up = True

        def tell():
            if not self.hidden:
                message_box("Overarch's window stopped working and will close. Your apps are not affected; open "
                            f"Overarch again.\n\nDetails: {self.data / 'app.log'}")
            _u.PostMessageW(self.hwnd, 0x0010, 0, 0)
        threading.Thread(target=tell, name="give-up", daemon=True).start()

    def redraw(self) -> None:
        time.sleep(1)
        self.pages += 1
        self.win.load_html(self.page())

    def _relaunch(self) -> None:
        """So a pinned hub keeps its own name and icon and starts Overarch.pyw, not bare Python."""
        from .shellprops import set_window_identity
        command = subprocess.list2cmdline(launch_command())
        try:
            set_window_identity(self.hwnd, self.app_id, command, self.title,
                                f"{self.icon},0" if self.icon.is_file() else "")
        except Exception:
            self.log(traceback.format_exc())


def launch_command() -> list[str]:
    exe = Path(sys.executable).with_name("pythonw.exe")
    return [str(exe if exe.is_file() else sys.executable), str(ROOT / "Overarch.pyw")]


def _never_active() -> None:
    'Hidden checks only:'
    from webview.platforms import winforms as wf
    form, keep = wf.BrowserView.BrowserForm, []
    init = form.__init__
    proto = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_int, W.WPARAM, W.LPARAM)
    _u.CallNextHookEx.argtypes, _u.CallNextHookEx.restype = [W.HANDLE, ctypes.c_int, W.WPARAM, W.LPARAM], ctypes.c_ssize_t
    _u.SetWindowsHookExW.argtypes, _u.SetWindowsHookExW.restype = [ctypes.c_int, _vp, W.HANDLE, W.DWORD], W.HANDLE

    def hooked(self, *a, **k):
        cb = proto(lambda code, wp, lp: 1 if code == 5 else _u.CallNextHookEx(None, code, wp, lp))  # HCBT_ACTIVATE
        keep.append(cb)
        if not _u.SetWindowsHookExW(5, ctypes.cast(cb, _vp), None, _k.GetCurrentThreadId()):
            raise OSError("no hook")
        init(self, *a, **k)
    form.__init__ = hooked
    form.on_shown = lambda self, *_: self.shown.set()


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
             "THEME": look, **suitewin.page_parts()}
    return re.sub("|".join(re.escape(k) for k in parts), lambda m: parts[m.group()], read("index.html"))


def message_box(text: str) -> None:
    ctypes.WinDLL("user32").MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p("Overarch"), 0x10010)


def main() -> int:
    hub = None
    try:
        check = os.environ.get("OVERARCH_HUB_CHECK")  # a data folder: run hidden with it (to test the shortcut itself)
        hub = Hub(data=Path(check), hidden=True) if check else Hub()
        return hub.run()
    except Exception as e:
        if hub:
            hub.log(traceback.format_exc())
        message_box(f"Overarch could not open its window.\n\n{type(e).__name__}: {e}\n\n"
                    f"Details: {ROOT / 'data' / 'app.log'}")
        return 1
