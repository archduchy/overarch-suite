"""The title bar moves the window and the strips at its top change its size: a real hub window on a hidden desktop of its own,
pressed with window messages. The real mouse is only looked at. Run: python tests/window_drag.py (about half a minute)."""
import ctypes
import json
import sys
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import hidden  # noqa: E402
from common import Bench, wait  # noqa: E402
from hub import suitewin  # noqa: E402
from hub import window as hw  # noqa: E402

u, k = ctypes.WinDLL("user32", use_last_error=True), ctypes.WinDLL("kernel32")
u.OpenInputDesktop.restype = W.HANDLE
u.PostMessageW.argtypes = u.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
DOWN, UP, MOVE = 0x0201, 0x0202, 0x0200
bad = []


class Gui(ctypes.Structure):
    _fields_ = [("cb", W.DWORD), ("flags", W.DWORD)] + [(n, W.HWND) for n in ("active", "focus", "capture", "menu", "moving", "caret")] + [("rc", W.RECT)]


def check(name, ok, more=""):
    print(("ok    " if ok else "FAIL  ") + name + (f"  {more}" if more != "" and not ok else ""), flush=True)
    if not ok:
        bad.append(name)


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

    def __init__(self, hwnd):
        self.h, self.down, self.slip = hwnd, False, False
        u.PeekMessageW(ctypes.byref(W.MSG()), None, 0, 0, 0)  # this thread gets its message queue
        self.tid = u.GetWindowThreadProcessId(W.HWND(hwnd), None)
        if not u.AttachThreadInput(k.GetCurrentThreadId(), self.tid, True):
            raise SystemExit("the window's key state can't be shared")
        suitewin._u.GetAsyncKeyState = lambda key: -0x8000 if self.down else 0
        suitewin._u.GetCursorPos = self.at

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

    def release(self):
        self.button(False)
        u.PostMessageW(self.h, UP, 0, 0)

    def moving(self):
        """Is Windows moving or sizing the window right now?"""
        g = Gui(cb=ctypes.sizeof(Gui))
        return bool(u.GetGUIThreadInfo(self.tid, ctypes.byref(g)) and g.flags & 2)


def main():
    b = Bench()
    b.app("one", {})
    (b.root / "_data").mkdir()
    (b.root / "_data" / "claude-link.json").write_text(json.dumps({"shown": 1}))  # no first-start question over the title bar
    hub = hw.Hub(b.write(), b.root / "_data", control_kw=b.seams())

    def drive(hub):
        try:
            check("the window opens", hub.ready.wait(30))
            js = hub.shell.js
            check("the title bar is free", wait(lambda: js("document.elementFromPoint(150,20).closest('.chrome')!==null"), 10))
            hand, wide = Hand(hub.hwnd), js("innerWidth")
            js("window.seen=0;addEventListener('mousemove',()=>seen++);1")
            check("the page takes the mouse", wait(lambda: u.PostMessageW(hub.hwnd, MOVE, 0, 30 << 16 | 200) and js("seen") > 0, 10))  # Chromium drops it until the page is drawn
            for name, x, y in (("the title bar moves the window", 150, 20), ("and again", 300, 25), ("the left corner sizes it", 7, 8), ("the right corner sizes it", wide - 7, 8)):
                hand.press(x, y)
                check(name, wait(hand.moving, 3), js("document.elementFromPoint(%d,%d).className" % (x, y)))
                hand.release()
                check("  and ends with the button", wait(lambda: not hand.moving(), 3))
            hand.slip = True
            hand.press(150, 20)
            time.sleep(1.5)
            check("let go too early: the window doesn't stick to the mouse", not hand.moving())
            hand.slip = False
            hand.release()
            hub.shell.do("max")
            check("maximized", wait(lambda: u.IsZoomed(W.HWND(hub.hwnd)), 5))
            hand.press(150, 20)
            check("the title bar of a maximized window moves it too", wait(hand.moving, 3))
            hand.release()
            js("window.n=0;document.querySelector('#refresh').addEventListener('click',()=>n++);1")
            x, y = js("(()=>{const r=document.querySelector('#refresh').getBoundingClientRect();return [r.left+r.width/2|0,r.top+r.height/2|0]})()")
            hand.press(x, y, (0, 0))
            u.PostMessageW(hub.hwnd, UP, 0, y << 16 | x)
            check("a button takes the next click", wait(lambda: js("n") == 1, 5), js("n"))
            hand.release()
        finally:
            hub.shell.post("close")
    try:
        check("ends cleanly", hub.run(drive) == 0)
        log = b.root / "_data" / "app.log"
        check("nothing in the log", not log.exists(), log.exists() and log.read_text(encoding="utf-8"))
    finally:
        b.clean()
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main() if "--here" in sys.argv else hidden.run(Path(__file__).resolve(), seconds=180))
