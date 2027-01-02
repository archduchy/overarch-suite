"""The hub's own small parts that need no window: its files, its lock, its folder, and whom it takes for an app."""
import ctypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
from ctypes import wintypes as W
from pathlib import Path

from common import HERE, PYW, Bench
from hub import winapi
from hub import shellwin, window as hw
from hub.control import Control
from hub.registry import Registry

k = ctypes.WinDLL("kernel32", use_last_error=True)
k.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
k.CreateFileW.restype, k.CloseHandle.argtypes = W.HANDLE, [W.HANDLE]
k.CreateMutexW.restype, k.CreateMutexW.argtypes = W.HANDLE, [ctypes.c_void_p, W.BOOL, W.LPCWSTR]


class Base(unittest.TestCase):
    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.b.app("one")
        self.data = self.b.root / "_data"
        self.hub = hw.Hub(self.b.write(), self.data, hidden=True)

    def held(self, name):
        """The file, held by "another program" that lets nobody read it."""
        h = k.CreateFileW(str(self.data / name), 0x80000000, 0, None, 3, 0, None)
        self.assertNotEqual(h, W.HANDLE(-1).value)
        return h

    def log(self):
        f = self.data / "app.log"
        return f.read_text(encoding="utf-8") if f.exists() else ""


class Files(Base):
    def test_a_missing_file_is_empty(self):
        self.assertEqual(self.hub._read("settings.json"), {})
        self.assertEqual(self.log(), "")

    def test_one_that_cannot_be_read_is_not_saved_over(self):
        text = '{"theme": "dark", "reduce_motion": true}'
        (self.data / "settings.json").write_text(text)
        h = self.held("settings.json")
        try:
            self.assertRaises(OSError, self.hub._read, "settings.json")
            self.assertFalse(self.hub.look_save(theme="light"))
        finally:
            k.CloseHandle(h)
        self.assertEqual((self.data / "settings.json").read_text(), text)
        self.assertEqual(self.hub.theme, "light")  # it counts until the window is closed
        self.assertTrue(self.hub.look_save(theme="light"))
        self.assertEqual(self.hub._read("settings.json"), {"theme": "light", "reduce_motion": True})

    def test_one_that_is_held_for_a_moment(self):
        (self.data / "settings.json").write_text('{"reduce_motion": true}')
        h = self.held("settings.json")
        threading.Timer(0.4, k.CloseHandle, (h,)).start()
        self.assertTrue(self.hub.look_save(theme="light"))
        self.assertEqual(self.hub._read("settings.json"), {"theme": "light", "reduce_motion": True})
        self.assertEqual(self.log(), "")

    def test_saving_waits_for_a_reader(self):
        (self.data / "window.json").write_text("{}")
        h = k.CreateFileW(str(self.data / "window.json"), 0x80000000, 3, None, 3, 0, None)  # may be read and written, not replaced
        threading.Timer(0.4, k.CloseHandle, (h,)).start()
        self.hub._write("window.json", {"max": True})
        self.assertEqual((self.hub._read("window.json"), self.log()), ({"max": True}, ""))

    def test_a_save_that_fails_says_so(self):
        self.assertIs(self.hub._write("settings.json", {"theme": "dark"}), True)
        with mock.patch.object(hw.os, "replace", side_effect=OSError("disk full")):
            self.assertIs(self.hub._write("settings.json", {"theme": "light"}), False)
            self.assertFalse(self.hub.look_save(theme="light"))
        self.assertIn("disk full", self.log())
        self.assertEqual(self.hub._read("settings.json"), {"theme": "dark"})

    def test_a_damaged_one_is_kept_aside(self):
        (self.data / "settings.json").write_text('{"theme": "li')
        self.assertTrue(self.hub.look_save(theme="light"))
        self.assertEqual((self.data / "settings.json.damaged").read_text(), '{"theme": "li')
        self.assertEqual(self.hub._read("settings.json"), {"theme": "light"})
        self.assertIn("was damaged", self.log())

    def test_what_1_7_1_kept_is_there(self):
        """Theme, less motion and the window's place, as the last version before the shared window wrote them."""
        (self.data / "settings.json").write_text('{"theme": "light", "reduce_motion": true}')
        (self.data / "window.json").write_text('{"rect": [120, 90, 1180, 850], "max": false}')
        h = hw.Hub(self.b.root / "apps.json", self.data, hidden=True)
        self.assertEqual((h.look_class(), h.place()), ("light oa-reduced", {"rect": (120, 90, 1180, 850), "max": False}))


class Launcher(unittest.TestCase):
    'Overarch.pyw with a hub that breaks at its start:'

    def box(self, data_is_a_file):
        t = Path(tempfile.mkdtemp(prefix="hubtest-"))
        self.addCleanup(shutil.rmtree, t, True)
        shutil.copy(HERE.parent / "Overarch.pyw", t)
        (t / "hub").mkdir()
        (t / "hub/window.py").write_text("def main():\n    raise RuntimeError('made up')\n")
        if data_is_a_file:
            (t / "data").write_text("")
        p = subprocess.run([sys.executable, "-B", str(HERE / "no_box.py"), "Overarch.pyw"], cwd=t, capture_output=True, text=True, timeout=60, creationflags=0x08000000)
        self.assertEqual((p.returncode, p.stderr), (0, ""))
        return t, p.stdout

    def test_no_way_to_a_real_box_is_left(self):
        """In the tests each of Overarch's own boxes becomes a line: loaded before no_box or after it, and with no_box.forbid() the process ends."""
        ask = ("import sys; sys.path[:0] = sys.argv[1:3]\n"
               "{}\n"
               "import ctypes\n"
               "assert all(u.MessageBoxW is no_box.box for u in (ctypes.windll.user32, ctypes.WinDLL('user32'), suitewin._u))\n"
               "update_start.box('one'); window.message_box('two\\nlines'); no_box.forbid(); window.message_box('three'); print('went on')")
        load = ["import no_box", "from hub import suitewin, update_start, window"]
        for order in (load, load[::-1]):
            p = subprocess.run([sys.executable, "-B", "-c", ask.format("\n".join(order)), str(HERE), str(HERE.parent)], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
            self.assertEqual((p.returncode, p.stdout.splitlines()), (97, ["box: one", "box: two|lines", "box: three"]), p.stderr)

    def test_the_log_is_named(self):
        t, said = self.box(False)
        self.assertIn("Overarch could not start.", said)
        self.assertIn(str(t / "data" / "app.log"), said)
        self.assertIn("made up", (t / "data/app.log").read_text())

    def test_without_a_log_the_box_says_the_fault(self):
        said = self.box(True)[1]
        self.assertIn("RuntimeError: made up", said)
        self.assertIn("The log could not be written", said)


class OneAtATime(Base):
    def test_no_wait_is_shorter_than_the_kits(self):
        """What the shared window may take from the click on close until its program is gone."""
        kit = shellwin.CLOSE_WAIT + shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT + 3 * hw.suitewin.winmotion.THREAD_LIMIT
        self.assertGreater(hw.FREE_WAIT, kit)
        self.assertGreater(Control.end_wait, kit)

    def test_waits_for_the_old_program_to_end(self):
        m = k.CreateMutexW(None, False, "Local\\" + self.hub.app_id)
        t0 = time.monotonic()
        threading.Timer(hw.FREE_WAIT - 4, k.CloseHandle, (m,)).start()
        self.assertTrue(self.hub.first())
        self.assertGreater(time.monotonic() - t0, hw.FREE_WAIT - 5)
        hw._k.CloseHandle(self.hub.mutex)
        self.assertEqual(self.log(), "")

    def test_a_box_says_that_the_last_run_is_still_closing(self):
        """Only while that one is closing, not while it is starting."""
        from hub import suitewin
        k.CreateEventW.argtypes, k.CreateEventW.restype = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_wchar_p], ctypes.c_void_p
        said = []
        self.hub.hidden = False
        for closing in (False, True):
            m = k.CreateMutexW(None, False, "Local\\" + self.hub.app_id)
            mark = k.CreateEventW(None, True, False, suitewin._closing_name(self.hub.app_id)) if closing else None
            threading.Timer(3, lambda m=m, mark=mark: [k.CloseHandle(x) for x in (m, mark) if x]).start()
            with mock.patch.object(suitewin.StillClosing, "_show", lambda note: said.append(note.text())):
                self.assertTrue(self.hub.first())
            hw._k.CloseHandle(self.hub.mutex)
            self.assertEqual([x[:38] for x in said], [f"{self.hub.title} is still closing from last time"[:38]] if closing else [])

    def test_gives_up_when_it_never_ends(self):
        m = k.CreateMutexW(None, False, "Local\\" + self.hub.app_id)
        self.addCleanup(k.CloseHandle, m)
        t0 = time.monotonic()
        self.assertFalse(self.hub.first())
        self.assertTrue(hw.FREE_WAIT - 1 < time.monotonic() - t0 < hw.FREE_WAIT + 5)
        self.assertIn("holds the lock but has no window", self.log())

    def test_two_window_programs_never_share_a_folder(self):
        other = hw.Hub(self.b.root / "apps.json", self.data, hidden=True)  # the newer one that takes over
        third = hw.Hub(self.b.root / "apps.json", self.data, hidden=True)
        self.assertEqual([self.hub._profile().name, other._profile().name], [".window", ".window-2"])
        self.assertRaises(RuntimeError, third._profile)
        hw._k.CloseHandle(self.hub.profile_lock)
        self.assertEqual(third._profile().name, ".window")
        for h in (other, third):
            hw._k.CloseHandle(h.profile_lock)


class Whose(Base):
    WINDOW = str(HERE.parent / "shell" / "runtime" / "electron.exe")  # where it lies on a PC that has it

    def hub_programs(self, window):
        """Overarch's program, by its own command and by hand, and its window program."""
        command = hw.launch_command()
        return [{"exe": exe, "argv": argv} for exe, argv in (
            (command[0], command), (PYW, [PYW, str(HERE.parent / "Overarch.pyw")]),
            (window, [window, f"--user-data-dir={self.data / '.window'}", f"--shell-name={self.hub.app_id}"]))]

    def none_is_the_hub(self, reg, window=WINDOW):
        for a in [x for app in reg.apps for x in (app, app.beta_build) if x]:
            for p in self.hub_programs(window):
                self.assertFalse(a.is_mine(p) or a.may_be_mine(p), (a.id, p["exe"]))

    def test_none_of_the_apps_is_the_hub(self):
        """A made-up list with every kind of app there is, some of them named like parts of the hub."""
        self.b.app("server", {"server": {"port": 1, "program": "node.exe", "pid_file": "hub.pid"}})
        self.b.app("commands", {"also_commands": [["Overarch.pyw", "app"]]})
        self.b.app("versions", {"also_runs_as": ["versions/*/Overarch.pyw"]})
        self.b.app("namesake", {"run": [PYW, "Overarch.pyw"]})
        self.b.app("web", {"run": ["Web.exe"], "edge_profile": "data/window-profile", "window_class": "Chrome_WidgetWin_"})
        self.b.app("shell", {"run": ["electron.exe"], "window_class": "Chrome_WidgetWin_"})
        self.b.app("inside", {"start_in": "inner", "run": ["inner/Overarch.exe"]})
        self.b.beta("server")
        self.b.beta("web", entry={"run": ["beta/Web.exe"], "edge_profile": "beta/window-profile"})
        reg = Registry(self.b.write())
        self.assertEqual((len(reg.apps), sum(bool(a.beta_build) for a in reg.apps), reg.error), (8, 2, ""))
        self.none_is_the_hub(reg)
        self.b.app("hub", {"run": [PYW, str(HERE.parent / "Overarch.pyw")]})  # the hub in its own list would be found
        self.assertTrue(Registry(self.b.write()).apps[-1].is_mine(self.hub_programs(self.WINDOW)[1]))

    def test_none_of_the_apps_on_this_pc_is_the_hub(self):
        """The real list, only read."""
        real = HERE.parent / "apps.json"
        if not real.exists():
            print("\nNOTE  the real apps.json is not here, so only the made-up list was checked", file=sys.stderr)
            self.skipTest("the real apps.json is not here")
        reg = Registry(real)
        self.assertGreaterEqual(len(reg.apps), 10)
        from hub.shellwin import runtime
        self.none_is_the_hub(reg, str(runtime()))

    def test_its_window_is_left_to_it(self):
        """The hub's window has the class of every app of the new kind, and a title."""
        self.b.app("shell", {"window_class": "Chrome_WidgetWin_"})
        self.b.app("web", {"run": [PYW, "app.pyw"], "edge_profile": "data/window-profile", "window_class": "Chrome_WidgetWin_"})
        c = self.b.control()
        own = {"hwnd": 1, "pid": os.getpid(), "shell": True, "cls": "Chrome_WidgetWin_1", "title": "Overarch"}
        snap = {**c.snapshot(True), "wins": [own]}
        for a in c.reg.apps:
            self.assertEqual((c.look(a, snap=snap)["state"], c.look(a, snap=snap)["wins"]), ("closed", []), a.id)


class Desk:
    """Stands in for Windows: which window lies over which, which one is in front, and every call that changes it."""
    HUB, APP, ASKS, OTHER, UNSEEN = 1, 2, 3, 4, 5

    def __init__(self):
        self.z, self.front, self.did = [self.HUB, self.UNSEEN, self.OTHER, self.APP], self.HUB, []
        self.topmost, self.hung, self.popup, self.small, self.stuck, self.on_wait = set(), set(), {}, set(), False, None

    def GetForegroundWindow(self): return self.front
    def GetWindowThreadProcessId(self, h, p): return 1
    def GetPropW(self, h, name): return os.getpid() if h == self.HUB else None
    def GetLastActivePopup(self, h): return self.popup.get(h, h)
    def GetWindowLongW(self, h, i): return 8 if h in self.topmost else 0
    def IsHungAppWindow(self, h): return h in self.hung
    def IsWindowVisible(self, h): return h != self.UNSEEN
    def ShowWindowAsync(self, h, how): self.did.append(("restore", h)); self.small.discard(h)
    def FlashWindow(self, h, on): self.did.append(("flash", h))

    def IsIconic(self, h):
        if self.on_wait and self.did:
            self.on_wait()
        return h in self.small

    def GetWindow(self, h, which):
        return ([*self.z, None])[self.z.index(h) + 1]

    def SetForegroundWindow(self, h):
        self.did.append(("ask", h))
        return 0

    def SetWindowPos(self, h, after, *_rest):
        assert _rest[-1] & 0x4013 == 0x4013  # no size, no move, not active, waits for nobody
        self.did.append(("top" if after < 0 else "under", h) if after < 0 else ("under", h, after))
        if self.stuck and after > 0:
            return 1
        self.z.remove(h)
        self.z.insert(0 if after < 0 else self.z.index(after) + 1, h)
        return 1

    def blur(self, until):
        """What the window program does, by Chromium's own rule: the next visible window below."""
        self.did.append(("blur",))
        self.until = until
        self.front = next(h for h in self.z[self.z.index(self.HUB) + 1:] if h != self.UNSEEN)


class HandOver(unittest.TestCase):
    """The keyboard goes from the hub's window to the app that was opened. No real window and no real keyboard here."""

    def setUp(self):
        self.d = d = Desk()
        p = mock.patch.object(winapi, "_u", d)
        p.start()
        self.addCleanup(p.stop)
        self.ON_TOP = [("top", d.APP), ("top", d.APP), ("flash", d.APP)]  # in full view, and its button says it waits

    def forward(self, let_go="blur", hub=Desk.HUB):
        t0 = time.monotonic()
        ok = winapi.bring_forward(Desk.APP, hub, self.d.blur if let_go == "blur" else let_go)
        self.took = time.monotonic() - t0
        return ok

    def test_right_under_the_hub_first_and_only_then_asked(self):
        self.assertTrue(self.forward())
        d = self.d
        self.assertEqual(d.did, [("ask", d.APP), ("under", d.APP, d.HUB), ("blur",)])
        self.assertEqual(d.front, d.APP)

    def test_windows_allows_it_at_once(self):
        self.d.SetForegroundWindow = lambda h: self.d.did.append(("ask", h)) or 1
        self.assertTrue(self.forward())
        self.assertEqual(self.d.did, [("ask", Desk.APP)])

    def test_its_dialog_gets_it(self):
        d = self.d
        d.popup[d.APP] = d.ASKS
        d.z.insert(d.z.index(d.APP), d.ASKS)
        self.assertTrue(self.forward())
        self.assertEqual((d.front, d.z[:3]), (d.ASKS, [d.HUB, d.ASKS, d.APP]))

    def test_a_minimized_one_comes_back_first(self):
        self.d.small.add(Desk.APP)
        self.assertTrue(self.forward())
        self.assertEqual(self.d.did[0], ("restore", Desk.APP))

    def test_an_older_window_program_does_nothing(self):
        said = []
        self.assertFalse(self.forward(said.append))
        self.assertEqual(self.d.did[-3:], self.ON_TOP)
        self.assertEqual((self.d.front, self.d.z[0], len(said)), (Desk.HUB, Desk.APP, 1))
        self.assertLess(self.took, 1)

    def test_it_asks_with_an_end_and_moves_on_only_after_it(self):
        """A late answer would bring forward whatever lies under the hub by then."""
        said, d, move, tops = [], self.d, self.d.SetWindowPos, []
        d.SetWindowPos = lambda h, after, *r: (after < 0 and tops.append(time.time()), move(h, after, *r))
        t0 = time.time()
        self.forward(said.append)
        self.assertTrue(0 < said[0] - t0 <= 0.35 and tops[0] > said[0])

    def test_nothing_is_asked_while_another_window_lies_between(self):
        self.d.stuck = True
        self.assertFalse(self.forward())
        self.assertNotIn(("blur",), self.d.did)
        self.assertEqual(self.d.did[-3:], self.ON_TOP)

    def test_another_window_came_forward(self):
        self.assertFalse(self.forward(lambda until: setattr(self.d, "front", Desk.OTHER)))
        self.assertEqual(self.d.did[-3:], self.ON_TOP)

    def test_one_that_hangs_is_not_waited_for(self):
        self.d.hung.add(Desk.APP)
        self.assertFalse(self.forward())
        self.assertEqual(self.d.did, [("ask", Desk.APP), *self.ON_TOP])
        self.assertLess(self.took, 0.1)

    def test_always_on_top_stays_on_top(self):
        self.d.topmost.add(Desk.APP)
        self.assertFalse(self.forward())
        self.assertEqual(self.d.did, [("ask", Desk.APP), ("flash", Desk.APP)])  # it lies over the hub already

    def test_the_owner_is_elsewhere(self):
        self.d.front = Desk.OTHER
        self.assertFalse(self.forward())
        self.assertEqual((self.d.did, self.d.front), ([("ask", Desk.APP), ("flash", Desk.APP)], Desk.OTHER))

    def test_the_owner_goes_elsewhere_meanwhile(self):
        self.d.on_wait = lambda: setattr(self.d, "front", Desk.OTHER) if self.d.did[-1][0] == "under" else None
        self.assertFalse(self.forward())
        self.assertNotIn(("blur",), self.d.did)
        self.assertEqual(self.d.front, Desk.OTHER)

    def test_no_window_of_its_own(self):
        self.assertFalse(self.forward(None))
        self.assertFalse(self.forward(hub=0))
        self.assertEqual([x for x in self.d.did if x[0] in ("under", "blur")], [])


class TheHubsButtons(Base):
    def test_they_use_the_hand_over(self):
        sent = []
        self.hub.shell, self.hub.hwnd = mock.Mock(post=lambda do, **kw: sent.append((do, kw))), 77
        with mock.patch.object(winapi, "bring_forward", lambda h, hub, let_go: (let_go(12.3456), (h, hub))[1]):
            self.assertEqual(self.hub.control.focus(5), (5, 77))
        self.assertEqual(sent, [("blur", {"until": 12345})])


class NoEdge(unittest.TestCase):
    def test_nothing_of_it_is_left(self):
        for f in [HERE.parent / "Overarch.pyw", *(HERE.parent / "hub").glob("*.py")]:
            t = f.read_text(encoding="utf-8")
            self.assertIsNone(re.search(r"^\s*(import|from)\s+(webview|clr|System)\b|msedge|edgechromium|WEBVIEW2_", t, re.M), f.name)
        self.assertNotIn("unsafe-eval", (HERE.parent / "hub" / "page" / "index.html").read_text(encoding="utf-8"))


class Messages(Base):
    def test_what_changes_something_keeps_its_order(self):
        for args, want in ((["open", "one"], True), (["close", "one"], True), (["restart", "one"], True), (["refresh", ""], True), (["dismiss", "one"], True),
                           (["folder", "one"], False), (["settings", ""], False)):
            self.assertIs(self.hub.in_order("hub_do", args), want, args)
        self.assertIs(self.hub.in_order("hub_state", []), False)
        for args in ([], None, {"x": 1}, [None, None], [{"x": 1}, "one"], [["open"], "one"]):  # the call itself refuses these
            for name in ("hub_do", "hub_taste"):
                self.assertIs(self.hub.in_order(name, args), False, (name, args))
                self.assertFalse(self.hub.allowed(name, args), (name, args))

    def test_only_the_named_calls(self):
        h = self.hub
        self.assertTrue(h.allowed("hub_do", ["open", "one"]) and h.allowed("hub_state", []) and h.allowed("win_theme", ["dark"]))
        for name, args in (("hub_do", ["open"]), ("hub_do", ["kill", "one"]), ("hub_do", ["open", "../x"]), ("hub_do", {}), (None, []), ("run", []), ("hub_state", [1])):
            self.assertFalse(h.allowed(name, args), (name, args))


if __name__ == "__main__":
    unittest.main()
