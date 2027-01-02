"""The app's own window (the family's shared Electron window) round the same pages a browser gets.

It starts the host (node host/main.mjs --child) as its child, opens the home page signed in with the host's key, and ends
the host when it closes. The frame, title bar, full screen and colours are the suite kit's (suitewin.py, shellwin.py,
winmotion.py): copies that are never changed here.

Two addresses: the host's (http://127.0.0.1:<port>) and app://local for our own small page while the host has none to give.
The window shows nothing else. The guard lets a request to the port through only while our own host program is running: the
host's key goes along with the page's requests, and a stranger on the port must never get one.

What the page keeps in its browser storage is also kept in window-data/page.json (kept.py), because the engine writes its
own storage up to some seconds late and that storage does not outlive a change of the engine.

Where things lie: data/ is the host's (boards). window-data/ is the window's own: place, look, log, the page's choices."""
from __future__ import annotations

import ctypes
import html
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
from ctypes import wintypes as W
from pathlib import Path

from . import savedialog, shellwin, suitewin
from .shellwin import ShellError
from .brand import APP_ID, ICON, LAUNCHER, NAME, ROOT
from .kept import Kept, Saving

LOG_CAP = 200_000
WINDOW = {n for n in vars(suitewin.WinApi) if n.startswith("win_")}  # the kit's messages
LOCAL = tuple(sorted(WINDOW)) + ("host_again",)  # what our own small page may call
IN_ORDER = {"page_keep", "save_part", "save_end"}  # what saves: one after another, as the page sent it
PORT = 4390         # the host's own default (host/main.mjs)
START_LIMIT = 40    # seconds: a big board folder on a slow disk
END_LIMIT = 24      # seconds: the host itself gives up saving after 20
CLOSING = shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT + END_LIMIT + 6  # the longest a closing copy may take: its window program, then its host
PAGE_LIMIT = 3.5    # seconds a closing window gives the page to send what was just drawn; the page itself stops after 2.5
LONGEST = 14_000_000  # characters of one call: the browser storage holds 5 million, more in JSON; a piece of a file 4 million
CALM = 600          # seconds of quiet after which a stopped host is started again by itself once more

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_vp = ctypes.c_void_p
for _n, _a, _r in (
        ("PostMessageW", [W.HWND, W.UINT, W.WPARAM, W.LPARAM], W.BOOL),
        ("AllowSetForegroundWindow", [W.DWORD], W.BOOL),
        ("GetWindowThreadProcessId", [W.HWND, ctypes.POINTER(W.DWORD)], W.DWORD),
        ("GetPropW", [W.HWND, W.LPCWSTR], W.HANDLE),
        ("EnumWindows", [_vp, W.LPARAM], W.BOOL)):
    _f = getattr(_u, _n)
    _f.argtypes, _f.restype = _a, _r
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [_vp, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]


class Host:
    """One run of the host program. It ends when its input is closed, also when this window is killed."""

    def __init__(self, data: Path, port: int | None, log):
        node = find_node()
        if not node:
            raise HostError("node")
        args = [node, str(ROOT / "host" / "main.mjs"), "--child", "--data", str(data)]
        if port is not None:
            args += ["--port", str(port)]
        self.log, self.first, self.said = log, {}, threading.Event()
        self.last: dict = {}  # its last line: whether everything is saved
        self.unsaved = ""     # what was not saved, or not confirmed, when it was asked to end
        self.proc = subprocess.Popen(args, cwd=str(ROOT), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.PIPE, creationflags=0x08000000)
        self.out = threading.Thread(target=self._read, name="host-out", daemon=True)
        self.out.start()
        threading.Thread(target=self._errors, name="host-err", daemon=True).start()

    def _read(self) -> None:
        for line in self.proc.stdout:
            try:
                d = json.loads(line)
            except ValueError:
                self.log("host: " + line[:2000].decode("utf-8", "replace").strip())
                continue
            if self.said.is_set():
                self.last = d
            else:
                self.first = d
                self.said.set()
        self.said.set()

    def _errors(self) -> None:
        text = self.proc.stderr.read(20_000).decode("utf-8", "replace").strip()
        if text:
            self.log("host: " + text)
        self.proc.stderr.read()

    def ready(self) -> dict:
        """{port, url}, or HostError with the reason."""
        self.said.wait(START_LIMIT)
        if not self.first.get("ready"):
            why = str(self.first.get("error") or ("silent" if self.proc.poll() is None else "ended"))
            self.end()
            raise HostError(why)
        return self.first

    def alive(self) -> bool:
        return self.proc.poll() is None

    def end(self, limit: float = END_LIMIT) -> None:
        ran = bool(self.first.get("ready")) and self.alive()
        try:
            self.proc.stdin.close()
        except OSError as e:
            self.log(f"the host could not be asked to end: {e!r}")
        try:
            self.proc.wait(limit)
        except subprocess.TimeoutExpired:
            self.log("the host did not end in time and was stopped")
            self.proc.kill()
            self.proc.wait(5)
        self.out.join(2)
        if ran and self.last.get("saved") is not True:
            names = ", ".join(f"“{n}”" for n in self.last.get("lost") or [])
            self.unsaved = f"Not everything could be saved on: {names}." if names else "It is not certain that everything was saved."


class HostError(Exception):
    SAY = {
        "node": ("Node.js is missing", "The boards run on Node.js, a free program. Install version 22 or newer from nodejs.org, then press Try again."),
        "running": ("Already running somewhere else", "The host is already running with these boards, for example in a black start window. Close it there, then press Try again."),
        "settings": ("The settings can't be read", "The file host.json in the folder of your boards can't be read or saved right now. Nothing in it was changed. Close any program that may have it open, then press Try again."),
        "EADDRINUSE": ("The door number is taken", "Another program uses the port this app needs. Close that program, then press Try again."),
    }

    def say(self) -> tuple[str, str]:
        return self.SAY.get(str(self), ("The boards could not be started", "Press Try again. If it keeps happening, the log says why."))


def find_node() -> str | None:
    for p in (os.environ.get("COMMONS_NODE"), shutil.which("node"), r"C:\Program Files\nodejs\node.exe"):
        if p and os.path.isfile(p):
            return p
    return None


class App(suitewin.Window):
    """boards: the host's folder. data: the window's own folder. hidden: for the tests, not to be seen, never active, no
    taskbar button. port: only for the tests (0: any free one)."""
    LOOK = "look.json"
    parts = {"text": True, "words": True}  # the kit's right-click menu in text, and red lines from its own word list; own words in words.json

    def __init__(self, boards: Path = ROOT / "data", data: Path = ROOT / "window-data", hidden=False, port: int | None = None):
        self.boards, self.data, self.hidden, self.port = Path(boards), Path(data), hidden, port
        self.data.mkdir(parents=True, exist_ok=True)
        self.log_lock, self.file_lock = threading.Lock(), threading.Lock()
        self.title = NAME
        self.app_id = APP_ID + (f".Test{os.getpid()}" if hidden else "")
        self.look_load()
        self.mutex = None
        self.host: Host | None = None
        self.host_lock = threading.Lock()
        self.origin = self.url = ""      # http://127.0.0.1:<port>, and the first page with the key
        self.again_at = -CALM            # when the host was last started again by itself
        self.restarts = 0
        self.local = ""                  # which of our own small pages is shown: "", "starting", "problem"
        self.sure = self.ending = self.crashed = False
        self.asked = 0                   # how often closing asked first
        self.unsaved = ""                # what the host could not save at the end
        self.behind: list[str] = []      # boards the host can't save right now, as far as it said
        self.signed_out = False
        self.page = Kept(self)           # what the page keeps
        self.saving = Saving(self)       # files the page saves
        self.blocked: list[str] = []
        self.refused = 0
        self.ready = threading.Event()   # the window has shown its first page

    # ---- small files -------------------------------------------------------------------------------------------------
    def log(self, text: str) -> None:
        text = re.sub(r"#host=[\w-]+", "#host=...", text)
        line = f"--- {time.strftime('%Y-%m-%d %I:%M:%S %p')} [{threading.current_thread().name}]\n{text.rstrip()}\n"
        p = self.data / "app.log"
        with self.log_lock:
            try:
                if p.is_file() and p.stat().st_size > LOG_CAP:
                    p.write_text(p.read_text(encoding="utf-8", errors="replace")[-LOG_CAP // 2:], encoding="utf-8")
                with open(p, "a", encoding="utf-8") as f:
                    f.write(line)
            except OSError as e:
                if sys.stderr:  # there is none under pythonw
                    print(f"{p} could not be written: {e!r}\n{line}", file=sys.stderr, flush=True)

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
                self.log(f"{name} was damaged and is kept as {name}.damaged: {type(e).__name__}")
                return {}

    def _write(self, name: str, d: dict) -> bool:
        with self.file_lock:
            try:
                tmp = self.data / (name + ".tmp")
                tmp.write_text(json.dumps(d), encoding="utf-8")
                for left in range(20, -1, -1):
                    try:
                        os.replace(tmp, self.data / name)
                        return True
                    except PermissionError:  # somebody reads the file just now: once more in a moment
                        if not left:
                            raise
                        time.sleep(0.05)
            except OSError:
                self.log(traceback.format_exc())
        return False

    # ---- the host ----------------------------------------------------------------------------------------------------
    def plan(self) -> None:
        """The host's address, fixed before the window opens: the window shows no other one. It is the port the host would
        take by itself, so the page finds what it has kept there; another free one only when that is taken."""
        want = PORT if self.port is None else self.port
        if self.port is None:
            for name in ("host.json", "host.json.prev"):
                try:
                    want = int(json.loads((self.boards / name).read_text(encoding="utf-8")).get("port") or PORT)
                    break
                except FileNotFoundError:
                    continue
                except (OSError, ValueError, TypeError, AttributeError) as e:
                    self.log(f"the port could not be read from {name}: {type(e).__name__}")
        for port in (want, 0):
            with socket.socket() as s:
                try:
                    s.bind(("127.0.0.1", port))
                    got = s.getsockname()[1]
                    break
                except (OSError, OverflowError) as e:
                    self.log(f"port {port} can't be used: {e!r}")
        else:
            got = want  # the host says what is wrong
        self.origin = f"http://127.0.0.1:{got}"

    def start_host(self) -> None:
        """Starts the host and opens the home page, or shows why it did not start. In a thread that may wait."""
        with self.host_lock:
            if self.ending or (self.host and self.host.alive()):
                return
            self.url = ""
            try:
                self._launch()
            except HostError as e:
                self.log(f"the host did not start: {e}")
                return self.show_problem(*e.say())
            except Exception:
                self.log(traceback.format_exc())
                return self.show_problem(*HostError("start").say())
            if self.local and not self.ending:
                self.go(self.url)

    def _launch(self) -> None:
        """Always the same port: open boards, here and at the guests', then come back by themselves."""
        host = self.host = Host(self.boards, int(self.origin.rsplit(":", 1)[1]), self.log)
        first = host.ready()
        at, _, key = str(first["url"]).partition("/#host=")
        if at != self.origin or not re.fullmatch(r"[\w-]{16,200}", key):
            host.end()
            raise HostError("address")
        self.url = f"{self.origin}/p/window.html?{self.look_class().replace(' ', '&')}#host={key}"
        threading.Thread(target=self._watch, args=(host,), name="host-watch", daemon=True).start()

    def gate(self, url: str, page: bool) -> bool:
        """Asked before every request to the port: only while our own host has it. Its key goes along with them."""
        h = self.host
        return bool(h and h.first.get("ready") and h.alive())

    def _watch(self, host: Host) -> None:
        code = host.proc.wait()
        if self.ending or self.host is not host:
            return
        self.log(f"the host stopped by itself (code {code})")
        if time.monotonic() - self.again_at < CALM:
            return self.show_problem("The boards stopped again", "They were started again a moment ago and stopped once more. "
                                     "What was confirmed as saved is on the disk. The log says more.")
        self.again_at = time.monotonic()
        self.start_host()
        if self.host is not host and self.host.alive():
            self.restarts += 1
            self.tell("The host had stopped. It runs again, with everything that was saved.", "warn")

    def guests(self) -> int | None:
        """How many guests are on the boards now; None when the host does not run or does not say so in time."""
        if not self.gate("", False):
            return None
        try:
            boards = self.ask_host("state")["boards"]
            self.behind = [str(b["name"]) for b in boards if b.get("trouble")]
            return sum(int(b.get("guests") or 0) for b in boards)
        except Exception as e:
            self.log(f"the host did not say how many guests there are: {e!r}")
            return None

    def ask_host(self, what: str) -> dict:
        if not self.gate("", False):
            raise HostError("ended")
        q = urllib.request.Request(f"{self.origin}/api/host/{what}", headers={"x-key": self.url.split("#host=")[1]})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # never through a proxy: the key goes along
        with opener.open(q, timeout=2.5) as a:
            return json.load(a)

    # ---- what the window shows ---------------------------------------------------------------------------------------
    def js(self, script: str, limit: float = 4.0):
        """Runs a script in the page; None when the page does not answer in time."""
        try:
            return self.shell.js(script, timeout=limit)
        except ShellError as e:
            if not self.ending:
                self.log(f"the page did not do it: {e}")
            return None

    def tell(self, text: str, kind: str = "ok") -> None:
        self.js(f"window.Suite&&Suite.toast({json.dumps(text)},{{kind:{json.dumps(kind)},ms:6000}});0")

    def go(self, url: str) -> None:
        self.ready.wait(30)
        if not self.ending:
            self.local = ""
            self.shell.post("load", url=url)

    def show_problem(self, title: str, text: str) -> None:
        self.ready.wait(30)
        if not self.ending:
            self.local = "problem"
            self.shell.post("html", html=self.small_page(title, text, True))

    def small_page(self, title: str, text: str, again: bool) -> str:
        """Our own small page, for as long as the host has none to give. It has the kit's title bar and nothing to load."""
        p = suitewin.page_parts()
        look = self.look_class()
        body = f'<h1>{html.escape(title)}</h1><p class="say">{html.escape(text)}</p>'
        if again:
            body += (f'<p class="btns"><button class="btn primary" id="again" type="button">Try again</button></p>'
                     f'<p class="mute copyable">{html.escape(str(self.boards / "host.log"))}</p>')
        return (f'<!doctype html><html lang="en" class="{look}"><head><meta charset="utf-8"><title>{html.escape(NAME)}</title>'
                f'<style>{p["/*SUITE_CSS*/"]}\n#gear{{display:none}}.top{{display:none}}.shell{{max-width:640px;padding-top:12vh}}'
                '.say{font-size:15px;line-height:1.55;color:var(--ink2)}.btns{margin:22px 0}</style></head><body>'
                f'<header class="chrome"><div class="tbar"><span class="wtitle"><span class="wlogo" role="img" aria-label="{html.escape(NAME)}">{logo_parts("light" in look, self.log)}</span></span></div>'
                f'<div class="top"><div class="tright"></div></div></header><main class="scroller"><div class="shell">{body}</div></main>'
                f'<script>{p["/*SUITE_ICONS*/"]}</script><script>{p["/*SUITE_JS*/"]}</script><script>Suite.init();'
                'const b=document.getElementById("again");if(b)b.onclick=()=>{b.setAttribute("aria-disabled","true");b.textContent="Starting…";Suite.ready(()=>Suite.callLong("host_again"))}'
                '</script></body></html>')

    # ---- what the page may call --------------------------------------------------------------------------------------
    def allowed(self, name, args) -> bool:
        if type(name) is not str or type(args) is not list:
            return False
        known = self.win_allowed(name, args)
        if known is not None:
            return known
        if name in ("host_again", "end_now", "page_start"):
            return not args
        if name == "page_keep":
            return len(args) == 1 and self.page.fits(args[0])
        return self.saving.fits(name, args)

    def in_order(self, name, args) -> bool:
        'save_begin is not in here:'
        return name in IN_ORDER

    # ---- closing -----------------------------------------------------------------------------------------------------
    def on_close(self) -> bool:
        """Every way of closing ends here (the red button, Alt+F4, the taskbar, Overarch), in a thread of its own. First the
        page sends or stores what was just drawn. With guests on the boards the window stays and the page asks; the answer
        closes the window anew (end_now). Every wait has a limit, and a page that does not answer never holds the window."""
        savedialog.close(self.hwnd)  # while it is open the window under it takes no answer
        if not self.local and not self.crashed:
            self.page_done(PAGE_LIMIT)
        if not self.sure and self.host and self.host.alive():
            n = self.guests()
            if n and not self.may_close(n):
                return False
        self.ending = True
        return True

    def page_done(self, limit: float) -> None:
        """What was just drawn is with the host, or in the page's store and page.json, from where it is sent next time."""
        if self.js("window.leaveNow?leaveNow().then(()=>1):1", limit) != 1:
            self.log("closed without an answer from the page")

    def may_close(self, n: int) -> bool:
        self.asked += 1
        who = "1 guest is on a board" if n == 1 else f"{n} guests are on your boards"
        text = f"{who} right now. When you close this window, the boards close for everybody. The links work again the next time you open the app. "
        if self.behind:
            text += "Not everything is saved right now on: " + ", ".join(f"“{x}”" for x in self.behind) + ". It is tried once more while closing."
        else:
            text += "The boards are saved while closing, and you are told if something could not be."
        self.forward()
        shown = self.js("(()=>{const p=window.pywebview&&pywebview.api;if(!window.Suite||!p||!p.end_now)return 0;if(window.leaving)return 1;window.leaving=true;"
                        f"Suite.confirm({{title:'Close for everybody?',text:{json.dumps(text)},ok:'Close the app',cancel:'Keep open',danger:true}})"
                        ".then(v=>{window.leaving=false;if(v)p.end_now()});return 1})()")
        if shown == 1:
            return False
        try:  # the page can't ask: the window's own box
            return self.hidden or self.shell.do("ask", 600, options={
                "type": "warning", "title": self.title, "message": "Close for everybody?", "detail": text,
                "buttons": ["Keep open", "Close the app"], "defaultId": 0, "cancelId": 0, "noLink": True}) == 1
        except ShellError as e:
            self.log(f"closing without having asked about the guests: {e}")
            return True

    def end_now(self) -> None:
        self.sure = True
        self.shell.post("close")

    def signing_out(self) -> None:
        """Windows waits about 5 seconds in all, 3 of them for this."""
        if not self.local and not self.crashed:
            self.page_done(0.8)
        self.ending = self.signed_out = True
        if self.host:
            self.host.end(2.0)

    # ---- one at a time ------------------------------------------------------------------------------------------------
    def first(self) -> bool:
        """True for the first window. A second start brings the first one's window forward and returns False."""
        end = time.time() + CLOSING  # one that is just closing may still be saving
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
        self.log("another window holds the lock but has no window")
        if not self.hidden:
            message_box(f"{NAME} is already starting, or it is not responding. Try again in a moment.")
        return False

    # ---- running -----------------------------------------------------------------------------------------------------
    def run(self, then=None) -> int:
        if not self.first():
            return 0
        try:
            self.plan()
            self.local = "starting"
            threading.Thread(target=self.start_host, name="start-host", daemon=True).start()  # while the window opens
            self.show_window(Api(self), html=self.small_page("Opening your boards…", "This takes a moment.", False), origin=self.origin,
                             profile=self.data / ".window", icon=ICON, relaunch=self._relaunch(), then=then, size=(1280, 860), guard=self.gate,
                             local_api=LOCAL, longest=LONGEST, permissions=["clipboard-sanitized-write", "clipboard-read"])
        finally:
            self.ending = True
            self.ready.set()
            with self.host_lock:  # one that is just starting is waited for, then ended
                if self.host:
                    self.host.end()
                    self.unsaved = self.host.unsaved
                    if self.unsaved:
                        self.log(f"closed: {self.unsaved}")
            self.saving.close()
            if self.mutex:  # only now: the next start finds the boards free
                _k.CloseHandle(self.mutex)
                self.mutex = None
        if self.lost:
            self.say_lost()
        elif self.unsaved:
            self.say_unsaved()
        return 0

    def ours(self, url: str) -> bool:
        return url == self.origin or url.startswith(self.origin + "/")

    def window_event(self, m: dict) -> None:
        """The window's reader thread: nothing here waits."""
        ev = m.get("ev")
        if ev == "loaded":
            self.crashed = False
            self.ready.set()
        elif ev == "link":
            if self.ours(m["url"]):
                self.shell.post("load", url=m["url"])
            elif not self.open_link(m):
                self.blocked.append("new window")
        elif ev == "blocked":
            self.blocked.append(str(m.get("url"))[:80])
        elif ev == "load-failed":  # the host was gone just when a page was asked for: our own page, the engine's has no title bar
            self.ready.set()
            if not self.local:
                threading.Thread(target=self._no_page, name="no-page", daemon=True).start()
        elif ev == "page-gone":
            self.crashed = True
            threading.Thread(target=self._redraw, name="redraw", daemon=True).start()

    def _redraw(self) -> None:
        """The page crashed: what it had not sent is in its store, and the home page comes back."""
        time.sleep(1)
        if self.host and self.host.alive():
            self.go(self.url)
        else:
            self.show_problem(*HostError("start").say())

    def _no_page(self) -> None:
        self.show_problem("The boards do not answer", "They may be starting again right now. This page goes away by itself then, or press Try again.")
        if self.host and self.host.alive():  # it was only slow, or it has been started again meanwhile
            time.sleep(1.5)
            if self.local and self.guests() is not None:
                self.go(self.url)

    def host_again(self) -> None:
        if self.host and self.host.alive():
            self.go(self.url)
        else:
            self.again_at = -CALM  # asked for by hand: it may be started again by itself once more
            self.start_host()

    def window_lost(self, why: str) -> None:
        self.log(f"the window is gone: {why}")

    def say_lost(self) -> None:
        """The window program ended by itself: say so, not just a window that vanishes."""
        if not self.hidden:
            saved = "Your boards are saved." if self.host and self.host.last.get("saved") is True else self.unsaved or "What was confirmed as saved is on the disk."
            message_box(f"{NAME}'s window stopped working and has closed. {saved} Open {NAME} again.\n\n"
                        f"Details: {self.data / 'app.log'}")

    def say_unsaved(self) -> None:
        """The host ended without having saved everything. When Windows signs out nobody could read a box: then only the log has it."""
        if not self.hidden and not self.signed_out:
            message_box(f"{self.unsaved}\n\nThe disk may be full, or another program may have the files open. "
                        f"Details: {self.boards / 'host.log'}")

    def _relaunch(self) -> str:
        """So a pinned window keeps its own name and icon and starts the launcher, not the window program."""
        exe = Path(sys.executable).with_name("pythonw.exe")
        return subprocess.list2cmdline([str(exe if exe.is_file() else sys.executable), str(LAUNCHER)])


def logo_parts(light: bool, log) -> str:
    """The logo in the title bar of our own small page: the same files as on the start page, written into it. The name if they are not there."""
    pages = ROOT / "app" / "page"
    try:
        mark = (pages / "icon.svg").read_text(encoding="utf-8")
        word = (pages / "logo" / ("word.svg" if light else "word-on-dark.svg")).read_text(encoding="utf-8")
    except OSError as e:
        log(f"the logo could not be read: {e!r}")
        return html.escape(NAME)
    return (mark.replace("<svg ", '<svg style="width:16px;height:16px;margin-right:5px;align-self:center" ', 1)
            + word.replace("<svg ", '<svg style="height:13px;align-self:center;transform:translateY(-15%)" ', 1))


class Api(suitewin.WinApi):
    """Everything the page can reach: the kit's window messages and ours (App.allowed has checked them before)."""

    def host_again(self):
        self._win.host_again()
        return {"ok": True}

    def end_now(self):
        self._win.end_now()
        return {"ok": True}

    def page_start(self):
        return self._win.page.start()

    def page_keep(self, new):
        return self._win.page.keep(new)

    def save_begin(self, name):
        return self._win.saving.begin(name)

    def save_part(self, ticket, text):
        return self._win.saving.part(ticket, text)

    def save_end(self, ticket, whole):
        return self._win.saving.end(ticket, whole)

    def save_show(self, ticket):
        return self._win.saving.show(ticket)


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


def message_box(text: str) -> None:
    if os.environ.get("TESTS_SILENT") == "1":  # a test: Windows plays a sound with a box, and nobody is there to press OK
        return print(f"BOX {text}", file=sys.stderr, flush=True)
    _u.MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(NAME), 0x10010)


def main() -> int:
    app = None
    try:
        app = App()
        return app.run()
    except Exception as e:
        if app:
            app.log(traceback.format_exc())
        message_box(f"{NAME} could not open its window.\n\n{type(e).__name__}: {e}\n\nDetails: {ROOT / 'window-data' / 'app.log'}")
        return 1
