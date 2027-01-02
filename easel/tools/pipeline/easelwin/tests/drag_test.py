"""The title bar moves Easel's window and the strips at its top change its size: Easel itself with a made-up project, its window on
a hidden desktop of its own, pressed with window messages. The real mouse is only looked at, never moved.
Run under the lock: python -B drag_test.py [folder with other Easel code]. One line per check, ends with 1 if one failed."""
import ctypes
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from ctypes import wintypes as W
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
PIPE = HERE.parent.parent
PORT = 9560
u, k = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32", use_last_error=True)
u.OpenInputDesktop.restype = W.HANDLE
u.CreateDesktopW.restype = ctypes.c_void_p
u.PostMessageW.argtypes = u.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
MOVE, DOWN, UP = 0x0200, 0x0201, 0x0202
FREE = ("(()=>{for(let x=150;x<innerWidth-200;x+=10){const e=document.elementFromPoint(x,20);"
        "if(e&&e.closest('%s')&&!e.closest('button,select,input,a,label,.tabs'))return x}return 0})()")
bad = []


class Gui(ctypes.Structure):
    _fields_ = [("cb", W.DWORD), ("flags", W.DWORD)] + [(n, W.HWND) for n in ("active", "focus", "capture", "menu", "moving", "caret")] + [("rc", W.RECT)]


class Startup(ctypes.Structure):
    _fields_ = [("cb", W.DWORD), ("r1", W.LPWSTR), ("desktop", W.LPWSTR), ("title", W.LPWSTR), ("n", W.DWORD * 7), ("flags", W.DWORD),
                ("show", W.WORD), ("r2", W.WORD), ("r3", ctypes.c_void_p), ("h", W.HANDLE * 3)]


class Info(ctypes.Structure):
    _fields_ = [("process", W.HANDLE), ("thread", W.HANDLE), ("pid", W.DWORD), ("tid", W.DWORD)]


def check(name, ok, more=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if not ok else ""), flush=True)
    if not ok:
        bad.append(name)


def until(f, s=10.0):
    end = time.monotonic() + s
    while time.monotonic() < end:
        if f():
            return True
        time.sleep(0.05)
    return False


def pointer():
    """Where the real mouse is: only a thread on the person's own desktop may ask."""
    p = W.POINT()

    def ask():
        u.SetThreadDesktop(W.HANDLE(u.OpenInputDesktop(0, False, 0x0081)))
        u.GetCursorPos(ctypes.byref(p))
    t = threading.Thread(target=ask)
    t.start()
    t.join()
    return p.x, p.y


class Hand:
    """The left button, as the window's program and win_drag see it."""

    def __init__(self, hwnd, kit):
        self.h, self.down, self.slip = hwnd, False, False
        u.PeekMessageW(ctypes.byref(W.MSG()), None, 0, 0, 0)  # this thread gets its message queue
        self.tid = u.GetWindowThreadProcessId(W.HWND(hwnd), None)
        if not u.AttachThreadInput(k.GetCurrentThreadId(), self.tid, True):
            raise RuntimeError("the window's key state can't be shared")
        kit._u.GetAsyncKeyState = lambda key: -0x8000 if self.down else 0
        kit._u.GetCursorPos = self.at

    def at(self, ref):
        ref._obj.x, ref._obj.y = pointer()
        if self.slip:
            self.button(False)  # let go at the last moment, and the window has heard it
            u.SendMessageW(self.h, UP, 0, 0)
        return 1

    def button(self, on):
        keys = (ctypes.c_ubyte * 256)()
        u.GetKeyboardState(keys)
        keys[1] = 0x80 if on else 0
        u.SetKeyboardState(keys)
        self.down = on

    def press(self, x, y, by=(6, 4)):
        self.button(True)
        u.PostMessageW(self.h, DOWN, 1, y << 16 | x)
        time.sleep(0.1)
        u.PostMessageW(self.h, MOVE, 1, y + by[1] << 16 | x + by[0])

    def screen(self, x, y):
        p = W.POINT(x, y)
        u.ClientToScreen(W.HWND(self.h), ctypes.byref(p))
        return (p.y & 0xFFFF) << 16 | (p.x & 0xFFFF)

    def part(self, x, y):
        """What the window says is at this place (WM_NCHITTEST): 1 the page, 12 to 14 its top frame."""
        return u.SendMessageW(self.h, 0x0084, 0, self.screen(x, y))

    def press_frame(self, part, x, y):
        self.button(True)
        u.PostMessageW(self.h, 0x00A1, part, self.screen(x, y))

    def release(self):
        self.button(False)
        u.PostMessageW(self.h, UP, 0, 0)

    def moving(self):
        """Is Windows moving or sizing the window right now?"""
        g = Gui(cb=ctypes.sizeof(Gui))
        return bool(u.GetGUIThreadInfo(self.tid, ctypes.byref(g)) and g.flags & 2)


def drive(app, kit):
    js = lambda code: app.shell.js(code, timeout=30)
    drawn = app.ready.wait(60) and until(lambda: js("!!(document.querySelector('.card')&&document.body.classList.contains('chrome')&&!MO)") is True, 60)
    check("Easel's page is drawn, with its title bar", drawn)
    hand, wide = Hand(app.hwnd, kit), js("innerWidth")
    js("window.seen=0;addEventListener('mousemove',()=>seen++);1")
    check("the page takes the mouse", until(lambda: u.PostMessageW(app.hwnd, MOVE, 0, 300 << 16 | 200) and js("seen") > 0))  # dropped until the page is drawn
    bar = js(FREE % "#chromebar")
    check("the title bar has a free place", bar)
    for name, x, y in (("the title bar moves the window", bar, 20), ("and again", bar + 20, 25), ("the left corner sizes it", 7, 8),
                       ("the right corner sizes it", wide - 7, 8)):
        hand.press(x, y)
        check(name, until(hand.moving, 3), js("(document.elementFromPoint(%d,%d)||{}).className" % (x, y)))
        hand.release()
        check("  and ends with the button", until(lambda: not hand.moving(), 3))
    # the outermost 5 px are Windows' own frame: a press there never reaches the page
    for name, part, x in (("the top edge", 12, wide // 2), ("the outermost left corner", 13, 2), ("the outermost right corner", 14, wide - 3)):
        check(f"{name} is the frame", hand.part(x, 2) == part, hand.part(x, 2))
        hand.press_frame(part, x, 2)
        check("  and sizes the window", until(hand.moving, 3))
        hand.release()
        check("  and ends with the button", until(lambda: not hand.moving(), 3))
    hand.slip = True
    hand.press(bar, 20)
    time.sleep(1.5)
    check("let go too early: the window does not stick to the mouse", not hand.moving())
    hand.slip = False
    hand.release()
    js("window.box=modal('made up',{title:'Made up'});1")
    top = js(FREE % ".oacap")
    hand.press(top, 20)
    check("the title bar moves the window while a dialog is open", top and until(hand.moving, 3), top)
    hand.release()
    until(lambda: not hand.moving(), 3)
    js("box.close();1")
    app.shell.do("max")
    check("maximized", until(lambda: u.IsZoomed(W.HWND(app.hwnd)), 5))
    hand.press(js(FREE % "#chromebar"), 20)
    check("the title bar of a maximized window moves it too", until(hand.moving, 3))
    hand.release()
    until(lambda: not hand.moving(), 3)
    js("window.clicks=0;document.querySelector('#oagear').addEventListener('click',()=>clicks++);1")
    x, y = js("(()=>{const r=document.querySelector('#oagear').getBoundingClientRect();return [r.left+r.width/2|0,r.top+r.height/2|0]})()")
    hand.press(x, y, (0, 0))
    u.PostMessageW(app.hwnd, UP, 0, y << 16 | x)
    check("a button takes the next click", until(lambda: js("clicks") == 1, 5), js("clicks"))
    hand.release()


def here(pipe, tmp):
    """Easel's own main(), on the hidden desktop."""
    sys.path[:0] = [str(pipe), str(PIPE)]
    import pixelhub as hub
    import pixelmore_test
    import pixelver
    from easelwin import shellwin, window
    if os.environ.get("OVERARCH_SHELL"):  # Easel takes it for a hidden window only, and this one is shown, on the hidden desktop
        shellwin.runtime = lambda test=False: Path(os.environ["OVERARCH_SHELL"]) / "electron.exe"
    root = tmp / "project"
    root.mkdir()
    pixelmore_test.make_project(root)
    boxes = []
    pixelver.backup_async = lambda *a, **kw: None
    window.message_box = lambda text, name="": boxes.append(text)
    hub.webbrowser.open = lambda *a, **kw: check("no browser is opened", False, a)

    class App(window.App):
        def __init__(self, *a, **kw):
            super().__init__(*a, **{**kw, "app_id": f"Easel.DragTest{os.getpid()}"})

        def run(self, *a, then=None, **kw):
            def both(win):
                def go():
                    try:
                        drive(win, window.suitewin)
                    except Exception:
                        check("no error in the test", False, traceback.format_exc()[-900:])
                    finally:
                        win.sure = True
                        win.shell.post("close")
                threading.Thread(target=go, daemon=True).start()
                then(win)
            return super().run(*a, then=both, **kw)
    window.App = App
    check("ends cleanly", hub.main([str(root), "--app", "--port", str(PORT)]) == 0 and not boxes, boxes)
    log = root / ".pixelhub" / "app.log"
    lines = log.read_text(encoding="utf-8").splitlines() if log.exists() else []
    check("the log has only the line of a first start", len(lines) == 1 and lines[0].endswith(" 0 choices brought along from the old window"), lines[-9:])
    print(f"{len(bad)} failed" if bad else "all ok", flush=True)
    return 1 if bad else 0


def main(pipe):
    """Runs this file again on a hidden desktop of its own, so that no window shows on the person's screen."""
    tmp = Path(tempfile.mkdtemp(prefix="easel-drag-"))
    name, out = f"easel-drag-{os.getpid()}", tmp / "out.txt"
    (tmp / "local").mkdir()
    try:
        if not u.CreateDesktopW(name, None, None, 0, 0x10000000, None):
            raise SystemExit("no hidden desktop")
        line = subprocess.list2cmdline([sys.executable, "-B", "-X", "utf8", "-u", str(Path(__file__).resolve()), "--here", str(pipe), str(tmp)])
        env = "\0".join(f"{n}={v}" for n, v in {**os.environ, "LOCALAPPDATA": str(tmp / "local")}.items()) + "\0\0"
        si, pi = Startup(), Info()
        si.cb, si.desktop = ctypes.sizeof(si), "winsta0\\" + name
        if not k.CreateProcessW(None, ctypes.create_unicode_buffer(f'cmd.exe /d /s /c "{line} > "{out}" 2>&1"'), None, None, False, 0x08000400,
                                ctypes.create_unicode_buffer(env), str(HERE), ctypes.byref(si), ctypes.byref(pi)):
            raise SystemExit(f"start failed: {ctypes.get_last_error()}")
        late = k.WaitForSingleObject(W.HANDLE(pi.process), 240000)
        if late:
            subprocess.run(["taskkill", "/PID", str(pi.pid), "/T", "/F"], capture_output=True, creationflags=0x08000000)  # started right above
        code = W.DWORD()
        k.GetExitCodeProcess(W.HANDLE(pi.process), ctypes.byref(code))
        print(out.read_text(encoding="utf-8", errors="replace"), end="")
        if late:
            print("FAIL  it did not end in 4 minutes")
        return 1 if late else code.value
    finally:
        for _ in range(40):
            shutil.rmtree(tmp, ignore_errors=True)
            if not tmp.exists():
                break
            time.sleep(0.25)
        else:
            print(f"left behind: {tmp}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["--here"]:
        sys.exit(here(Path(sys.argv[2]), Path(sys.argv[3])))
    sys.exit(main(Path(sys.argv[1]) / "tools/pipeline" if sys.argv[1:] else PIPE))
