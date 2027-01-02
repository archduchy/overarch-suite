"""Easel's own window: the family's shared Electron window round the page that pixelhub.py serves on 127.0.0.1.

The frame, full screen and colours are the suite kit's (suitewin.py, shellwin.py, winmotion.py): copies, never changed here.
The settings stay pixelhub's: it alone writes settings.json and tells the window with look(). This file writes window.json
(the place), and through kept.py page.json (the page's own choices).

HEAD_JS goes into the page's head, before its own script; the page then uses window.EaselStore in place of its browser storage.
A normal browser has no window.pywebview: there EaselStore is missing and the page keeps to its browser storage."""
from __future__ import annotations

import ctypes
import json
import os
import re
import subprocess
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

from . import oldchoices, suitewin
from .kept import FILE, Kept
from .shellwin import ShellError

APP_ID = "PixelArtAnimation.PixelArtHub"  # the first name on purpose: pins and the shortcut carry it
PAGE_LIMIT = 3.5  # seconds a closing window gives the page to hand over its last choices; the page itself stops after 2.5
KIT_LOOK = ("win_theme", "win_motion")  # not for this page: they would write settings.json past pixelhub

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
_k.CreateMutexW.argtypes, _k.CreateMutexW.restype = [ctypes.c_void_p, W.BOOL, W.LPCWSTR], W.HANDLE
_k.CloseHandle.argtypes = [W.HANDLE]
_k.OpenMutexW.argtypes, _k.OpenMutexW.restype = [W.DWORD, W.BOOL, W.LPCWSTR], W.HANDLE
PICK = {"easel": "Drawing", "png": "PNG picture", "gif": "GIF", "webp": "WebP"}  # what the page may ask a place for
PLAIN = re.compile(r'[^<>:"/\\|?*\x00-\x1f]{1,200}')

HEAD_JS = """(()=>{const p=window.pywebview,v=/*__KEPT__*/null;if(!p||!v)return;
const want=new Map(),nap=ms=>new Promise(r=>setTimeout(r,ms));let run=null,left=false;
async function work(){let miss=0;while(want.size){const part=Object.fromEntries(want);want.clear();let r=null;
try{r=await p.api.page_keep(part)}catch(e){oaNote('choices not kept, sent again',e)}
if(r&&r.ok){miss=0;continue}
for(const k in part)if(!want.has(k))want.set(k,part[k]);
const till=performance.now()+Math.min(300*2**miss++,10000);do await nap(100);while(!left&&performance.now()<till)}}
const go=()=>run||(run=work().finally(()=>{run=null;if(want.size)go()}));
const put=(k,x)=>{if(x===null?!(k in v):v[k]===x)return;if(x===null)delete v[k];else v[k]=x;want.set(k,x);go()};
window.EaselStore={get:(k,d)=>Object.prototype.hasOwnProperty.call(v,k)?v[k]:d,set:(k,x)=>put(k,String(x)),drop:k=>put(k,null)};
window.leaveNow=async()=>{dispatchEvent(new Event('easel-leave'));left=true;const end=performance.now()+2500;while(want.size||run){if(performance.now()>end)return false;await nap(20)}return true}})();"""

FRAME_JS = """(()=>{const nap=ms=>new Promise(r=>setTimeout(r,ms));let round=0;
async function frame(){const p=window.pywebview&&window.pywebview.api;if(!p||!p.win_frame)return;const mine=++round,end=performance.now()+1000;
try{do{const s=await p.win_state();if(!s||mine!==round||!s.hidden)return;
await Promise.race([new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),nap(120)]);if(mine!==round)return;
const r=await p.win_frame(Math.round(innerWidth*devicePixelRatio),Math.round(innerHeight*devicePixelRatio),!!s.fullscreen);
if(!r||!r.hidden||r.staged)return;await nap(16)}while(performance.now()<end)}catch(e){oaNote('the drawn size was not reported',e)}}
addEventListener('resize',frame);window.easelFrame=()=>{frame();setTimeout(frame,90)}})();"""


def head_script(values: dict[str, str]) -> str:
    """HEAD_JS with the choices in it, safe inside a <script>."""
    text = json.dumps(values).replace("<", "\\u003c")
    return HEAD_JS.replace("/*__KEPT__*/null", text)


class App(suitewin.Window):
    """data: Easel's .pixelhub folder. log(text): pixelhub's own log. old: the profile folder oldchoices.py reads.
    app_id: the taskbar button it belongs to. beta: its own choices and profile, and it leaves the remembered place alone. theme: wins over the setting (PIXELHUB_THEME).
    hidden: for the tests, not to be seen, never active, no taskbar button."""

    parts = {"text": True}  # the kit's right-click menu in text; the page draws it itself (pixelreview.py)

    def __init__(self, data: Path, log, *, name="Easel", app_id=APP_ID, old: Path | None = None, beta=False, hidden=False, theme: str | None = None):
        self.data, self._log, self.title, self.beta, self.hidden = Path(data), log, name, beta, hidden
        self.app_id = app_id + (f".Test{os.getpid()}" if hidden else "")
        self.file_lock = threading.Lock()
        self.look_load()
        if theme in ("dark", "light"):
            self.theme = theme
        self.page_file = "page-beta.json" if beta else FILE
        self.page = Kept(lambda _: self._read(self.page_file), lambda _, d: self._write(self.page_file, d), log,
                         (lambda: oldchoices.read(old)) if old else None)
        self.origin = self.url = ""
        self.mutex = None
        self.crashed = False
        self.leaving = False  # the window is on its way out: a second start opens its own
        self.sure = False  # a self-test closes its window without the question
        self.secret, self.outside = "", lambda url: url  # pixelhub's pass for its page, and how a file's address gets its own key
        self.told: dict = {}  # what the window program was told for the taskbar, for the self-test
        self.refused = self.asked = 0
        self.links: list[str] = []
        self.blocked: list[str] = []
        self.ready = threading.Event()  # the page has been shown
        self.draw = None  # pixeldraw.Waiting: the drawings with unsaved changes
        self.asking = threading.Lock()  # one question about them at a time

    # ---- small files
    def log(self, text: str) -> None:
        self._log(text)

    def _read(self, name: str) -> dict:
        """Only a missing file is empty. OSError: it is there and can't be read just now, so nothing may be saved over it."""
        p = self.data / name
        for left in range(20, -1, -1):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                if not isinstance(d, dict):
                    raise ValueError("not a list of names and values")
                break
            except FileNotFoundError:
                return {}
            except (OSError, ValueError) as e:
                if left:
                    time.sleep(0.05)
                    continue
                if isinstance(e, OSError):
                    raise
                kept, k = self.data / (name + ".damaged"), 1
                while kept.exists():
                    k += 1
                    kept = self.data / f"{name}.damaged-{k}"
                os.rename(p, kept)
                self.log(f"{name} was damaged and is kept as {kept.name}: {e!r}")
                return {}
        if name == "window.json" and "rect" not in d and "width" in d:  # the older form of the file
            try:
                x, y, w, h = (int(d[k]) for k in ("x", "y", "width", "height"))
                return {"rect": [x, y, x + w, y + h], "max": bool(d.get("maximized"))}
            except (KeyError, TypeError, ValueError) as e:
                self.log(f"the window's remembered place can't be read: {e!r}")
                return {}
        return d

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

    def save_place(self) -> None:
        if not self.beta:
            super().save_place()

    # ---- what the page may call
    def allowed(self, name, args) -> bool:
        if type(name) is not str or type(args) is not list or name in KIT_LOOK:
            return False
        if name == "page_keep":
            return len(args) == 1 and self.page.fits(args[0])
        if name == "page_pass":
            return not args
        if name == "page_pick":
            return len(args) == 2 and type(args[0]) is str and args[0] in PICK and type(args[1]) is str and PLAIN.fullmatch(args[1]) is not None
        return self.win_allowed(name, args) is True

    def in_order(self, name, args) -> bool:
        return name == "page_keep"

    def win_state(self) -> dict:
        return {**super().win_state(), "chrome": True, "canFull": True}

    def look(self, theme: str, reduce: bool) -> None:
        """pixelhub has saved new settings."""
        self.theme, self.reduce_motion = "light" if theme == "light" else "dark", reduce is True
        if self.shell and self.hwnd:
            self.tint()
            self.shell.post("back", color=suitewin.BACK[self.theme])

    # ---- the page
    def js(self, script: str, limit: float = 4.0):
        try:
            return self.shell.js(script, timeout=limit)
        except ShellError as e:
            self.log(f"the page did not do it: {e}")
            return None

    def window_event(self, m: dict) -> None:
        """The window's reader thread: nothing here waits."""
        ev = m.get("ev")
        if ev == "loaded":
            self.crashed = False
            self.ready.set()
        elif ev == "link":  # "Open in the browser" and web addresses, only after a real press
            (self.links if self.open_link(m) else self.blocked).append(str(m.get("url"))[:200])
        elif ev == "blocked":
            self.blocked.append(str(m.get("url"))[:200])
        elif ev == "page-gone":
            self.crashed = True
            threading.Thread(target=self._redraw, name="redraw", daemon=True).start()

    def _redraw(self) -> None:
        """The page crashed. Unsaved drawings are asked about before it loads again."""
        self.ready.clear()
        if not self.drawings_left(lambda: self.shell.post("load", url=self.url)):
            time.sleep(1)
            self.shell.post("load", url=self.url)

    # ---- drawings
    def question(self, options: dict) -> int:
        """The number of the button. A window that is gone answers like Escape."""
        try:
            return self.shell.do("ask", 86400, options={**options, "title": self.title, "noLink": True})
        except ShellError as e:
            self.log(f"a question was not answered: {e}")
            return options["cancelId"]

    def drawings_left(self, load=None) -> bool:
        """Asks about drawings that were not saved when Easel stopped. load(): the page has to load again first. False: nothing to ask."""
        with self.asking:
            again = self.draw.stopped(self.question) if self.draw and not self.leaving else None
        if again is None:
            return False
        if load:
            load()
        if again and (not self.ready.wait(60) or self.js(f"easelDraw.open({json.dumps(again)})", 60) != 1):
            self.log("a drawing was not opened again; it waits in Draw")
        return True

    def drawings_done(self) -> bool:
        """Before closing: what the page still holds goes to the disk, then the unsaved drawings are asked about. False: stay open."""
        if not self.draw:
            return True
        if not self.asking.acquire(blocking=False):  # the question stands on the screen already
            return False
        try:
            kept = 1 if self.crashed else self.js("window.easelDraw?easelDraw.keep():1", PAGE_LIMIT)
            if kept == 2 and self.question({"type": "error", "message": "The last changes to the drawing are not kept.", "detail": "If you close now, what you drew last is lost.",
                                            "buttons": ["Keep open", "Close anyway"], "defaultId": 0, "cancelId": 0}) != 1:
                return False
            if kept is None:
                self.log("closing: the page did not say whether the drawing is kept")
            return self.draw.closing(self.question)
        finally:
            self.asking.release()

    def pick(self, kind: str, name: str) -> str | None:
        """Windows' own "Save as". Only what it answers becomes a place the page may name. None: no place was chosen, or it can't be used."""
        if self.hidden or not self.draw:
            return None
        path = self.shell.do("dialog", 86400, kind="save", options={
            "title": "Save as", "defaultPath": str(self.data.parent / "drawings" / name), "filters": [{"name": PICK[kind], "extensions": [kind]}]})
        why = self.draw.picked(kind, path) if path else ""
        if why:
            self.question({"type": "error", "message": "This place can't be used.", "detail": why, "buttons": ["OK"], "defaultId": 0, "cancelId": 0})
        return path if path and not why else None

    def open_link(self, m: dict) -> bool:
        'Details left out.'
        return super().open_link({**m, "url": self.outside(str(m.get("url") or ""))})

    # ---- closing
    def page_done(self, limit: float) -> None:
        if not self.crashed and self.js("Promise.all([window.leaveNow?leaveNow().then(v=>v?1:2):1,window.easelDraw?easelDraw.keep():1]).then(a=>Math.max(...a))", limit) != 1:
            self.log("closed before the page had handed over its last choices")

    def on_close(self) -> bool:
        if not self.sure and not self.crashed and self.js("window.easelTyped&&easelTyped()?1:0", 3) == 1 and not self.ask_leave():
            return False
        if not self.sure and not self.drawings_done():
            return False
        self.page_done(PAGE_LIMIT)
        self.leaving = True
        return True

    def ask_leave(self) -> bool:
        """Something typed was not saved. True: close all the same."""
        self.asked += 1
        return self.shell.do("ask", 86400, options={
            "type": "warning", "title": self.title, "message": "You typed something that is not saved yet.",
            "detail": f"If you close {self.title} now, it is lost.", "buttons": ["Keep open", "Close anyway"],
            "defaultId": 0, "cancelId": 0, "noLink": True}) == 1

    def _drawn(self) -> bool:
        return self.reduce_motion or super()._drawn()  # without a morph there is no picture to wait for

    def _stage_begin(self, seq: int, why: str, drawn: bool = True) -> bool:
        if self.reduce_motion:  # Reduce motion also stops the window's own morph
            if self.full.stage:
                self.full.stage.cancel("reduced motion")
            self.full.path = "cloak: reduced motion"
            return False
        return super()._stage_begin(seq, why, drawn)

    def signing_out(self) -> None:
        self.page_done(0.8)

    # ---- running
    def lock(self) -> bool:
        """Held while Easel runs, so that putting a new version live can ask. pixelhub's port decides about a second start;
        one that takes over from an Easel just closing holds it too (False: it was held already)."""
        ctypes.set_last_error(0)
        self.mutex = _k.CreateMutexW(None, False, "Local\\" + self.app_id)
        return bool(self.mutex) and ctypes.get_last_error() != 183  # ERROR_ALREADY_EXISTS

    def unlock(self) -> None:
        if self.mutex:
            _k.CloseHandle(self.mutex)
            self.mutex = None

    def run(self, url: str, *, icon: Path | None = None, relaunch: list[str] | None = None, then=None, size=(1280, 860), min_size=(800, 500)) -> str:
        """Shows the page and returns when the window is gone: "" or why its program ended by itself."""
        self.url, self.origin = url, "/".join(url.split("/")[:3])
        start, self.api = subprocess.list2cmdline(relaunch) if relaunch else "", Api(self)
        self.told = {"app_id": self.app_id, "title": self.title, "icon": str(icon or ""), "relaunch": start}
        self.show_window(self.api, url=url, origin=self.origin, icon=icon, size=size, min_size=min_size, then=then,
                         profile=self.data / (".window-beta" if self.beta else ".window"), relaunch=start)
        return self.lost


class Api(suitewin.WinApi):
    """Everything the page can call: the kit's window messages and the choices (App.allowed has checked them before)."""

    def page_keep(self, new):
        return self._win.page.keep(new)

    def page_pass(self):
        """pixelhub's server answers only a page that shows this."""
        return self._win.secret

    def page_pick(self, kind, name):
        """Where a drawing or an export shall go."""
        return self._win.pick(kind, name)


def is_open(app_id: str) -> bool:
    """True while an Easel with this id runs (App.lock)."""
    h = _k.OpenMutexW(0x00100000, False, "Local\\" + app_id)  # SYNCHRONIZE
    if h:
        _k.CloseHandle(h)
    return bool(h)


def message_box(text: str, name="Easel") -> None:
    _u.MessageBoxW(None, ctypes.c_wchar_p(text), ctypes.c_wchar_p(name), 0x10010)
