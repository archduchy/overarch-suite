'Every way a hub can end, and what stays open then:'
import ctypes
import json
import os
import subprocess
import sys
import threading
import time
from ctypes import wintypes as W
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
from common import Bench, wait  # noqa: E402
from hub import winapi  # noqa: E402
from hub import window as hw  # noqa: E402
from window_check import NO_WINDOW, Focus, bad, check, end_session, last, log_of, out_window, u  # noqa: E402

k = ctypes.WinDLL("kernel32")
k.OpenProcess.restype, k.TerminateProcess.argtypes, k.CloseHandle.argtypes = W.HANDLE, [W.HANDLE, W.UINT], [W.HANDLE]
u.GetWindow.restype, u.GetWindow.argtypes = W.HWND, [W.HWND, W.UINT]


def child(root):
    """The hub: opens both apps with its page's own button, says where it is, and then waits for its end."""
    import no_box
    no_box.forbid()
    root = Path(root)
    hub = hw.Hub(root / "apps.json", root / "_data", hidden=True, control_kw=dict(focus=print))

    def drive(hub):
        up = hub.ready.wait(60)
        hub.shell.js("document.getElementById('all').click()")
        both = wait(lambda: hub.shell.js("document.getElementById('count').textContent") == "2 of 2 open", 60)
        wait(lambda: not hub.control.busy and not hub.control.all_running, 20)
        tmp = root / "hub.tmp"
        tmp.write_text(json.dumps({"ok": bool(up and both), "hwnd": hub.hwnd, "window": hub.shell.pid, "app_id": hub.app_id}))
        os.replace(tmp, root / "hub.json")
    Focus(lambda: hub.hwnd, lambda: None)
    sys.exit(hub.run(drive))


def bench():
    b = Bench()
    b.app("one", life=240)
    b.app("two", life=240, shell=True, cls="Chrome_WidgetWin_1")
    b.write()
    return b


def end_window_program(pid, data):
    """Ends the window's program at once, after making sure that it is this test's: the shared program on this test's own folder."""
    p = winapi.process(pid)
    if not p or Path(p["exe"]).name != "electron.exe" or f"--user-data-dir={(data / '.window').resolve()}" not in p["argv"]:
        return False
    h = k.OpenProcess(1, False, pid)
    ok = bool(k.TerminateProcess(h, 1))
    k.CloseHandle(h)
    return ok


def ending(name, end, code, must=(), may=()):
    """One hub, ended by end(process, facts): its window and window program go, both apps stay, and a new hub finds them open.
    must, may: how the entries in its log begin, the ones that have to be there and one that can follow."""
    b = bench()
    p = subprocess.Popen([sys.executable, "-B", str(Path(__file__).resolve()), "--hub", str(b.root)], creationflags=NO_WINDOW,
                         stdout=subprocess.DEVNULL, stderr=open(b.root / "said.txt", "w"))
    try:
        at = {}

        def there():
            try:
                at.update(json.loads((b.root / "hub.json").read_text()))
            except OSError:  # not there yet, or still held by the one that writes it
                return p.poll() is not None
            return True
        wait(there, 120)
        check(f"{name}: a hub opens both apps", p.poll() is None and at.get("ok") is True, (b.root / "said.txt").read_text()[-600:])
        if not at:
            return
        before = {i: b.alive(i) for i in ("one", "two")}
        check(f"{name}: they run", [len(v) for v in before.values()] == [1, 2], before)
        t0 = time.monotonic()
        check(f"{name}: it is ended", end(p, at) is True)
        check(f"{name}: its window goes", wait(lambda: not u.IsWindow(W.HWND(at["hwnd"])), 25))
        # page and storage are done in 0.5 s; on a full PC Windows takes long to clear the program away, and the kit waits for that
        check(f"{name}: its window program too", wait(lambda: not winapi.process(at["window"]), hw.FREE_WAIT))
        check(f"{name}: and the hub's own program", wait(lambda: p.poll() is not None, hw.FREE_WAIT) and (code is None or p.returncode == code), p.poll())
        print(f"      {name}: all gone after {time.monotonic() - t0:.1f} s")
        time.sleep(3)
        check(f"{name}: both apps stay open", {i: b.alive(i) for i in before} == before
              and all(u.IsWindow(W.HWND(b.shown(i))) for i in before), {i: b.alive(i) for i in before})
        rest = log_of(b.root / "_data")
        check(f"{name}: the log says only that", len(must) <= len(rest) <= len(must) + len(may) and all(x.startswith(w) for x, w in zip(rest, [*must, *may])), rest)
        c = b.control()
        check(f"{name}: a new hub finds both open", [c.look(a, True)["state"] for a in c.reg.apps] == ["open", "open"])
        for i in before:
            c.do("close", i)
        check(f"{name}: and closes them", wait(lambda: not c.busy and not b.alive("one") and not b.alive("two"), 20), c.messages)
    finally:
        if p.poll() is None:
            p.kill()
            p.wait(20)
        b.clean()


def closed():
    """The usual way: what the red button, Alt+F4 and the taskbar end in."""
    ending("closed", lambda p, at: bool(u.PostMessageW(W.HWND(at["hwnd"]), 0x0010, 0, 0)), 0)


def lost():
    """The window program dies or is ended in Task Manager."""
    ending("window program killed", lambda p, at: end_window_program(at["window"], Path(p.args[4]) / "_data"), 0,
           ["the window is gone: "], ["window: its program had not ended after 1 s and was stopped"])


def killed():
    """Overarch itself is ended in Task Manager."""
    ending("hub killed", lambda p, at: p.kill() is None, None)


def signout():
    """Windows asks, tells and then ends the hub's program; the apps are Windows' own business then, never the hub's."""
    def end(p, at):
        out = out_window(p.pid)
        ok = end_session(out, 0x0011, 0) == 1 and end_session(out, 0x0016, 1) == 0
        p.kill()
        return ok
    ending("signed out", end, None)


def told():
    """The window program dies: noticed at once, said once, and by then nothing holds up a new start."""
    b = Bench()
    b.app("one")
    config = b.write()
    hub, other = (hw.Hub(config, b.root / "_data", hidden=True, control_kw=b.seams()) for _ in range(2))
    noticed, said, tell = [], [], hub.window_lost
    hub.window_lost = lambda why: (noticed.append(time.monotonic()), tell(why))
    hub.say_lost = lambda: said.append((hub.mutex, hub.profile_lock, hub.shell.proc.poll() is not None, other.first()))  # stands in for the box
    t0 = [0.0]

    def drive(hub):
        check("window opens", hub.ready.wait(60))
        t0[0] = time.monotonic()
        hub.shell.proc.kill()
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        check("ends", hub.run(drive) == 0)
        check("noticed at once", len(noticed) == 1 and noticed[0] - t0[0] < 4, noticed and noticed[0] - t0[0])
        check("said once, when a new start gets its turn", said == [(None, None, True, True)], said)
    finally:
        if other.mutex:
            hw._k.CloseHandle(other.mutex)  # the next part starts a hub in this process
        focus.done.set()
        b.clean()


def above(h):
    """The windows over this one, from the nearest up."""
    out, x = [], u.GetWindow(W.HWND(h), 3)
    while x:
        out.append(x)
        x = u.GetWindow(W.HWND(x), 3)
    return out


def front():
    """Windows lets only the program in front hand over the keyboard, and in front is the hub's window program. A refused app
    gets it from there; when that fails it is put over the hub's window. The calls that could really take the keyboard are stood
    in for: Windows' own by one that is refused, and a hidden window's program never gives anything away."""
    b = Bench()
    b.app("one")
    b.app("two", hang=6)
    b.app("three", dialog=True)
    hub = hw.Hub(b.write(), b.root / "_data", hidden=True)
    real, asked, at = {n: getattr(winapi._u, n) for n in ("SetForegroundWindow", "GetForegroundWindow", "FlashWindow", "GetLastActivePopup")}, [], [0]
    winapi._u.SetForegroundWindow = lambda h: asked.append(int(h)) or 0
    winapi._u.GetForegroundWindow = lambda: at[0]
    flashed, ran = [], []
    winapi._u.FlashWindow = lambda h, on: flashed.append(int(h))

    def drive(hub):
        ran.append(1)
        try:
            check("window opens", hub.ready.wait(60))
            opened = {}
            for i in ("one", "three", "two"):  # not from the hub: they open without being asked about
                subprocess.Popen([sys.executable.replace("python.exe", "pythonw.exe"), str(b.root / i / "app.pyw")])
                opened[i] = b.shown(i)
            one, two = opened["one"], opened["two"]
            at[0] = one
            check("another program in front: not the hub's", winapi.foreground_is_mine() is False)
            at[0] = 0
            check("nothing in front: not the hub's", winapi.foreground_is_mine() is False)
            at[0] = hub.hwnd
            check("its own window in front counts, though its window program owns it", winapi.foreground_is_mine() is True)

            below = lambda h: u.SetWindowPos(W.HWND(h), W.HWND(hub.hwnd), 0, 0, 0, 0, 0x13)  # right under the hub's window
            before = real["GetForegroundWindow"]()
            below(one)
            check("an app under the hub's window", wait(lambda: one not in above(hub.hwnd), 5))
            hub.control.do("open", "one")  # Show
            check("Show asks Windows first", wait(lambda: asked == [one], 10), asked)
            check("refused: it is put over the hub's window and its taskbar button flashes", wait(lambda: one in above(hub.hwnd) and flashed == [one], 5), flashed)
            flashed.clear()
            lay, post = [], hub.shell.post

            def let_go(do, **kw):  # what lies right under the hub's window at the moment its program is asked
                if do == "blur":
                    lay.append(winapi.next_below(hub.hwnd))
                    at[0] = lay[-1] if gives else hub.hwnd
                return post(do, **kw)
            hub.shell.post, gives = let_go, True
            check("the window program knows the hand-over", hub.shell.do("blur", until=0) is None)
            check("given away: the app is next under the hub's window and gets it", hub.bring_forward(one) is True and lay == [one], (lay, one))
            check("and is not put on top as well, nothing flashes", one not in above(hub.hwnd) and not flashed, flashed)
            at[0], gives, t0 = hub.hwnd, False, time.monotonic()
            check("not given away: it is put over the hub's window", hub.bring_forward(one) is False and time.monotonic() - t0 < 1 and lay == [one, one]
                  and wait(lambda: one in above(hub.hwnd), 5) and flashed == [one], (lay, one, flashed, time.monotonic() - t0))
            three = opened["three"]
            asks = u.GetWindow(W.HWND(three), 6)  # GW_ENABLEDPOPUP; Windows names a dialog "last active" only after it had the keyboard
            winapi._u.GetLastActivePopup = lambda h: asks if h == three else real["GetLastActivePopup"](h)
            at[0], gives = hub.hwnd, True
            check("an app with a dialog: the dialog gets it", asks and asks != three and hub.bring_forward(three) is True and lay[-1] == asks, (lay, three, asks))
            check("and its window lies right under that", winapi.next_below(asks) == three)
            at[0] = hub.hwnd
            hub.shell.post("no-such-thing", until=1)  # what an older window program makes of it
            check("an unknown wish is no error", hub.shell.js("1+1") == 2 and not log_of(b.root / "_data"))
            asked.clear()
            check("not kept on top of everything", wait(lambda: not u.GetWindowLongW(W.HWND(one), -20) & 8, 3))
            check("nobody's keyboard was touched", real["GetForegroundWindow"]() == before or last[0] is None, (before, real["GetForegroundWindow"]()))
            at[0] = before or 1
            below(one)
            wait(lambda: one not in above(hub.hwnd), 5)
            asked.clear()
            flashed.clear()
            winapi.bring_forward(one)
            time.sleep(0.5)
            check("the owner is elsewhere: nothing jumps in front, its taskbar button flashes", asked == [one] and flashed == [one] and one not in above(hub.hwnd))
            at[0], t0 = hub.hwnd, time.monotonic()
            (b.root / "two" / "app.pyw").exists()
            winapi.put_on_top(two)
            check("an app that hangs holds nobody up", time.monotonic() - t0 < 0.5, time.monotonic() - t0)
            t0, n = time.monotonic(), len(lay)
            hub.bring_forward(two)
            check("nor does the hand-over to it", time.monotonic() - t0 < 1 and len(lay) == n, (time.monotonic() - t0, lay[n:]))
        except Exception as e:
            check("the check itself", False, repr(e))
        finally:
            hub.shell.post("close")
    focus = Focus(lambda: hub.hwnd, b.clean)
    try:
        check("ends", hub.run(drive) == 0 and ran == [1], ran)
        check("nothing in the log", not log_of(b.root / "_data"), log_of(b.root / "_data"))
    finally:
        for n, f in real.items():
            setattr(winapi._u, n, f)
        focus.done.set()
        b.clean()


PARTS = {f.__name__: f for f in (closed, lost, killed, signout, told, front)}


def main():
    if sys.argv[1:2] == ["--hub"]:
        child(sys.argv[2])
    names = sys.argv[1:] or list(PARTS)
    for n in names:
        PARTS[n]()
    print(f"{len(bad)} failed" if bad else "all ok")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
