"""Opening, closing and restarting, on hidden dummy apps only. Run: python -m unittest discover tests (about a minute),
or one class at a time side by side."""
import json
import os
import socket
import subprocess
import sys
import time
import unittest
from unittest import mock

from common import HERE, PYW, Bench, wait
from hub import control, winapi  # noqa: F401
from link.start import LinkControl


class Base(unittest.TestCase):
    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)

    def go(self, c, action, id, seconds=40):
        self.assertTrue(c.do(action, id)["ok"], f"{action} {id} was refused")
        self.assertTrue(wait(lambda: id not in c.busy, seconds), f"{action} {id} did not finish")
        return c.messages.get(id, {}).get("text", "")

    def st(self, c, id):
        return c.look(c.reg.get(id), True)["state"]


class Opening(Base):
    def test_open_show_close(self):
        self.b.app("one")
        c = self.b.control()
        self.assertEqual(self.st(c, "one"), "closed")
        self.assertEqual(self.go(c, "open", "one"), "")
        self.assertEqual(self.st(c, "one"), "open")
        self.assertEqual(self.b.focused, [])  # the test is not the window in front: nobody is interrupted
        env = json.loads((self.b.root / "one" / "env.json").read_text())
        self.assertEqual(env["cwd"].lower(), str(self.b.root / "one").lower())
        self.assertFalse([k for k in env["env"] if k.startswith(("CLAUDE", "WEBVIEW2"))])
        self.go(c, "open", "one")  # already open: shown, no second copy
        self.assertEqual(len(self.b.focused), 1)
        self.assertEqual(self.b.focused[0], self.b.shown("one"))
        self.assertEqual(len(self.b.pids("one")), 1)
        self.assertEqual(self.go(c, "close", "one"), "")
        self.assertTrue(wait(lambda: self.st(c, "one") == "closed", 6))
        self.assertEqual(self.b.alive("one"), [])

    def test_window_of_the_shared_program(self):
        self.b.app("one", shell=True, cls="Chrome_WidgetWin_7")
        self.b.app("two", cls="Chrome_WidgetWin_7")  # the same kind of window without the app's mark: not counted
        c = self.b.control()
        self.assertEqual(self.go(c, "open", "one"), "")
        self.assertEqual((self.st(c, "one"), len(c.look(c.reg.get("one"), True)["wins"])), ("open", 1))
        subprocess.Popen([PYW, str(self.b.root / "two" / "app.pyw")])
        self.assertTrue(wait(lambda: (self.b.root / "two" / "shown").exists(), 10))
        self.assertEqual(self.st(c, "two"), "starting")
        self.go(c, "open", "one")
        self.assertEqual(self.b.focused, [self.b.shown("one")])
        self.go(c, "restart", "one")
        self.assertEqual((self.st(c, "one"), len(self.b.pids("one"))), ("open", 4))
        self.assertEqual(self.go(c, "close", "one"), "")
        self.assertTrue(wait(lambda: self.st(c, "one") == "closed", 6))
        self.assertEqual(self.b.alive("one"), [])

    def test_double_click_starts_once(self):
        self.b.app("one", delay=1)
        c = self.b.control()
        self.assertTrue(c.do("open", "one")["ok"])
        self.assertFalse(c.do("open", "one")["ok"])
        self.assertTrue(wait(lambda: "one" not in c.busy))
        self.assertEqual(len(self.b.pids("one")), 1)

    def test_starting_elsewhere_is_waited_for(self):
        d = self.b.app("one", delay=3)
        c = self.b.control()
        subprocess.Popen([PYW, str(d / "app.pyw")])
        self.assertTrue(wait(lambda: self.st(c, "one") == "starting", 5))
        self.go(c, "open", "one")
        self.assertEqual((self.st(c, "one"), len(self.b.pids("one"))), ("open", 1))

    def test_open_all(self):
        for i in ("one", "two", "three"):
            self.b.app(i)
        c = self.b.control()
        self.go(c, "open", "two")
        self.assertTrue(c.do("open_all")["ok"])
        self.assertFalse(c.do("open_all")["ok"])
        self.assertTrue(wait(lambda: not c.all_running, 40))
        self.assertEqual([len(self.b.pids(i)) for i in ("one", "two", "three")], [1, 1, 1])
        self.assertEqual([r["state"] for r in c.state()["apps"]], ["open"] * 3)


    def test_open_all_goes_on_after_one_that_breaks(self):
        for i in ("one", "two"):
            self.b.app(i)
        c = self.b.control()
        real = c.look

        def look(app, fresh=False, snap=None):
            if app.id == "one" and fresh:
                raise RuntimeError("made up")
            return real(app, fresh, snap)
        c.look = look
        self.assertTrue(c.do("open_all")["ok"])
        self.assertTrue(wait(lambda: not c.all_running, 40))
        one, two = c.state()["apps"]
        self.assertEqual((one["state"], two["state"]), ("closed", "open"))
        self.assertIn("One could not be opened", one["message"]["text"])
        self.assertIn("made up", "".join(self.b.logs))


class Picture(Base):
    """What one look at the running programs costs and remembers."""
    def told(self, c, rows, runs):
        """The next picture sees these programs: rows {pid: (name, parent, number)}, runs {pid: process() or None}. Gives the pids asked."""
        asked = []
        with mock.patch.object(winapi, "programs", lambda: rows), \
                mock.patch.object(winapi, "process", lambda pid: (asked.append(pid), runs[pid])[1]):
            c.pic = c.snapshot(True)
        return asked

    def one(self, c, script, pid=7, born=1):
        return {"pid": pid, "key": (pid, born), "born": float(born), "exe": PYW, "argv": [PYW, str(script)]}

    def test_the_quick_list_is_windows_own_list(self):
        for _ in range(5):
            before, quick, after = winapi._toolhelp(), winapi.programs(), winapi._toolhelp()
            both = {pid for pid in before if pid and before[pid] == after.get(pid)}
            self.assertGreater(len(both), 20)
            self.assertEqual({p: before[p][:2] for p in both}, {p: quick[p][:2] for p in both & quick.keys()})
            self.assertEqual(both - quick.keys(), set())
        with mock.patch.object(winapi, "programs", lambda: quick):
            self.assertEqual(winapi.processes(), {pid: (name, by) for pid, (name, by, _) in quick.items()})
            self.assertEqual(winapi.process_names(), {pid: name for pid, (name, _, _) in quick.items()})
        numbers = [n for _, _, n in quick.values() if n]
        self.assertEqual(len(numbers), len(set(numbers)))

    def test_an_older_windows(self):
        """It knows no quick list: then nothing is remembered from one picture to the next, and all works the same."""
        self.b.app("one")
        c = self.b.control()
        with mock.patch.object(winapi._nt, "NtQuerySystemInformation", return_value=0xC0000003):
            self.assertEqual(self.go(c, "open", "one"), "")
            self.assertEqual(self.st(c, "one"), "open")
            self.assertEqual({n for _, _, n in winapi.programs().values()}, {0})
            n = len(c._strangers)
            with mock.patch.object(winapi, "process", side_effect=winapi.process) as asked:
                c.snapshot(True)
            self.assertGreaterEqual(asked.call_count, min(n, 1))
            self.assertEqual({number for _, number in c._strangers} - {0}, set())
            self.assertEqual(self.go(c, "close", "one"), "")
            self.assertTrue(wait(lambda: self.st(c, "one") == "closed", 6))

    def test_a_long_list_is_read_whole(self):
        real, sizes = winapi._nt.NtQuerySystemInformation, []

        def ask(what, buf, size, need):
            sizes.append(size)
            if len(sizes) == 1:  # as if more programs ran than fit
                need._obj.value = size + 1000
                return 0xC0000004
            return real(what, buf, size, need)
        with mock.patch.object(winapi._nt, "NtQuerySystemInformation", ask):
            self.assertIn(os.getpid(), winapi.programs())
        self.assertGreater(sizes[1], sizes[0] + 1000)

    def test_a_used_again_pid_is_another_program(self):
        d = self.b.app("one")
        c = self.b.control()
        a, other, mine = c.reg.get("one"), self.one(c, d / "other.pyw"), self.one(c, d / "app.pyw", born=2)
        self.assertEqual(self.told(c, {7: ("pythonw.exe", 1, 50)}, {7: other}), [7])
        self.assertEqual(c.look(a, snap=c.pic)["keys"], [])
        self.assertEqual(self.told(c, {7: ("pythonw.exe", 1, 50)}, {7: other}), [])       # the same one: known
        self.assertEqual(self.told(c, {7: ("pythonw.exe", 1, 51)}, {7: mine}), [7])       # its number is another: asked
        self.assertEqual(c.look(a, snap=c.pic)["keys"], [(7, 2)])
        self.assertEqual(self.told(c, {7: ("pythonw.exe", 1, 52)}, {7: other}), [7])
        self.assertEqual(c.look(a, snap=c.pic)["keys"], [])
        for _ in range(2):                                                                # no numbers: asked every time
            self.assertEqual(self.told(c, {7: ("pythonw.exe", 1, 0)}, {7: mine}), [7])
        self.assertEqual(c.look(a, snap=c.pic)["keys"], [(7, 2)])

    def test_an_apps_own_program_is_asked_at_every_look(self):
        """Ended, and only a handle keeps it on the list: that is closed."""
        d = self.b.app("one")
        c = self.b.control()
        a, row = c.reg.get("one"), {7: ("pythonw.exe", 1, 50)}
        for _ in range(3):
            self.assertEqual(self.told(c, row, {7: self.one(c, d / "app.pyw")}), [7])
            self.assertEqual(c.look(a, snap=c.pic)["keys"], [(7, 1)])
        self.assertEqual(self.told(c, row, {7: None}), [7])
        self.assertEqual((c.look(a, snap=c.pic)["state"], c.pic["procs"]), ("closed", []))

    def test_seen_first_while_another_app_was_looked_at(self):
        """The same for one that nobody had looked at yet while it ran."""
        self.b.app("one")
        d = self.b.app("two")
        c, row = self.b.control(), {7: ("pythonw.exe", 1, 50)}
        self.told(c, row, {7: self.one(c, d / "app.pyw")})
        self.assertEqual(c.look(c.reg.get("one"), snap=c.pic)["state"], "closed")
        self.assertEqual(self.told(c, row, {7: None}), [7])
        self.assertEqual(c.look(c.reg.get("two"), snap=c.pic)["state"], "closed")

    def test_started_by_hand_and_ended(self):
        """Its path doesn't tell which app it is. While it runs no second copy is started; ended, but held, it is in nobody's way."""
        self.b.app("one")
        c, row = self.b.control(), {7: ("pythonw.exe", 1, 50)}
        runs = {7: self.one(c, "app.pyw")}
        for _ in range(2):
            self.assertEqual(self.told(c, row, runs), [7])
            self.assertTrue(any(c.reg.get("one").may_be_mine(p) for p in c.pic["procs"]))
        self.assertEqual(self.told(c, row, {7: None}), [7])
        self.assertEqual(c.pic["procs"] + c.pic["strangers"], [])

    def test_an_app_taken_off_the_list_while_it_closes(self):
        d = self.b.app("one")
        self.b.app("two")
        c, row = self.b.control(), {7: ("pythonw.exe", 1, 50)}
        old, runs = c.reg.get("one"), {7: self.one(c, d / "app.pyw")}
        self.told(c, row, runs)
        self.assertEqual(c.look(old, snap=c.pic)["keys"], [(7, 1)])
        del self.b.entries[0]
        self.b.write()
        c.do("refresh")
        self.told(c, row, runs)
        for now, keys, state in ((runs[7], [(7, 1)], "background"), (None, [], "closed"), (self.one(c, d / "app.pyw", born=2), [], "closed")):
            with mock.patch.object(winapi, "process", lambda pid: now):  # runs, has ended but is held, and its pid used again
                l = c.look(old, snap=c.pic)
            self.assertEqual((l["keys"], l["state"]), (keys, state))

    def test_started_by_hand_while_its_app_is_taken_off_the_list(self):
        self.b.app("one")
        self.b.app("two")
        c, row = self.b.control(), {7: ("pythonw.exe", 1, 50)}
        old, runs = c.reg.get("one"), {7: self.one(c, "app.pyw")}
        for e in self.b.entries:
            e["run"][-1] = "other.pyw"
        self.b.write()
        c.do("refresh")
        self.told(c, row, runs)
        self.assertEqual((c.pic["procs"], c.pic["strangers"]), ([], [runs[7]]))
        link = LinkControl(c.reg, self.b.root, start=self.fail)
        link._strangers, link._apps = c._strangers, c._apps
        for who in (c, link):
            with mock.patch.object(winapi, "programs", lambda: row), mock.patch.object(winapi, "process", runs.get), \
                    mock.patch.object(control.subprocess, "Popen", side_effect=AssertionError("a second copy was started")), mock.patch.object(who, "say") as say:
                who._launch(old)
            self.assertIn("A second copy was not started", say.call_args.args[2])

    def test_a_program_still_being_built_is_asked_again(self):
        c, row = self.b.control(), {7: ("pythonw.exe", 1, 50)}
        self.assertEqual([self.told(c, row, {7: None}) for _ in range(2)], [[7], [7]])

    def test_a_new_list_of_apps_judges_anew(self):
        d = self.b.app("one")
        c, row = self.b.control(), {7: ("pythonw.exe", 1, 50)}
        runs = {7: self.one(c, d / "second.pyw")}
        self.told(c, row, runs)
        self.assertEqual(c.look(c.reg.get("one"), snap=c.pic)["keys"], [])
        self.b.entries[0]["run"] = [PYW, "second.pyw"]
        self.b.write()
        c.do("refresh")
        self.told(c, row, runs)
        self.assertEqual(c.look(c.reg.get("one"), snap=c.pic)["keys"], [(7, 1)])

    def test_what_is_forgotten_is_gone(self):
        mine = winapi.process(os.getpid())["key"]
        gone = {(2**32 - 1 - n, 1): ("x", ["x"]) for n in range(20)}  # no pid is that high
        with mock.patch.dict(winapi._seen, gone), mock.patch.object(winapi, "_room", 600):
            winapi._forget()
            self.assertIn(mine, winapi._seen)
            self.assertFalse(gone.keys() & winapi._seen.keys())
            held = {(os.getpid(), n): ("x", ["x"]) for n in range(1000)}
            winapi._seen.update(held)
            winapi._forget()
            self.assertGreaterEqual(winapi._room, 2000)  # they all run: the next look has room and does not start over
            self.assertTrue(held.keys() <= winapi._seen.keys())


class Failing(Base):
    def test_a_start_that_stays_tied_is_in_the_log(self):
        self.b.app("one")
        c, real = self.b.control(), control.subprocess.Popen

        def start(*a, creationflags=0, **k):
            if creationflags == control.BREAKAWAY:
                raise PermissionError(5, "no")
            return real(*a, creationflags=creationflags, **k)
        with mock.patch.object(control.subprocess, "Popen", start):
            self.assertEqual(self.go(c, "open", "one"), "")
        self.assertIn("without breakaway", "".join(self.b.logs))

    def test_ends_at_once(self):
        self.b.app("one", exit=0)
        self.b.app("two", exit=3)
        c = self.b.control()
        for i in ("one", "two"):
            self.assertIn("ended again before it showed a window", self.go(c, "open", i))
        self.assertEqual(self.st(c, "one"), "closed")

    def test_missing_file(self):
        d = self.b.app("one")
        (d / "app.pyw").unlink()
        c = self.b.control()
        self.assertIn("is not there", self.go(c, "open", "one"))
        self.assertTrue(c.state()["apps"][0]["missing"])
        self.assertEqual(c.do("dismiss", "one"), {"ok": True})
        self.assertIsNone(c.state()["apps"][0]["message"])

    def test_slow_start_is_said_and_forgotten(self):
        self.b.app("one", {"start_seconds": 2}, delay=5)
        c = self.b.control()
        self.assertIn("has not shown a window after 2 seconds", self.go(c, "open", "one"))
        self.assertTrue(wait(lambda: c.state()["apps"][0]["state"] == "open", 10))
        self.assertIsNone(c.state()["apps"][0]["message"])

    def test_not_a_program(self):
        d = self.b.app("one")
        (d / "bad.exe").write_text("not a program")
        self.b.entries[0]["run"] = ["bad.exe"]
        self.assertIn("could not be started", self.go(self.b.control(), "open", "one"))

    def test_page_cannot_choose_a_program(self):
        self.b.app("one")
        c = self.b.control()
        for action, id in (("open", "C:\\Windows\\notepad.exe"), ("run", "one"), ("open", "two"), ("open", None),
                           ("_launch", "one"), ("folder", "../one")):
            self.assertFalse(c.do(action, id)["ok"])
        self.assertEqual(self.b.pids("one"), [])

    def test_folder_and_settings(self):
        self.b.app("one")
        c = self.b.control()
        c.do("folder", "one")
        c.do("settings")
        self.assertEqual((self.b.folders, self.b.texts), ([self.b.root / "one"], [self.b.root / "apps.json"]))


class Closing(Base):
    def test_app_that_asks(self):
        self.b.app("one", refuse=True)
        c = self.b.control()
        self.go(c, "open", "one")
        self.assertIn("still open", self.go(c, "close", "one"))
        self.assertEqual(self.st(c, "one"), "open")          # never forced
        self.assertEqual(len(self.b.alive("one")), 1)
        self.assertEqual(len(self.b.focused), 1)             # its question was brought to the front
        (self.b.root / "one" / "answer").touch()
        self.assertTrue(wait(lambda: self.st(c, "one") == "closed", 6))
        self.assertIsNone(c.state()["apps"][0]["message"])   # and the message goes by itself

    def test_dialog_open(self):
        self.b.app("one", disabled=True)
        c = self.b.control()
        self.go(c, "open", "one")
        c.fade = 1
        self.assertIn("has a dialog open", self.go(c, "close", "one"))
        self.assertTrue(wait(lambda: c.state()["apps"][0]["message"] is None, 5))
        self.assertFalse((self.b.root / "one" / "asked").exists())

    def test_not_responding(self):
        self.b.app("one", hang=60, life=60)
        c = self.b.control()
        self.go(c, "open", "one")
        h = self.b.shown("one")
        import ctypes
        ctypes.WinDLL("user32").PostMessageW(ctypes.c_void_p(h), 0x8001, 0, 0)
        self.assertTrue(wait(lambda: self.st(c, "one") == "hung", 20))
        self.assertIn("not responding", self.go(c, "close", "one"))
        self.assertIn("not responding", self.go(c, "restart", "one"))
        self.assertEqual(len(self.b.alive("one")), 1)
        self.b.end("one")
        self.assertTrue(wait(lambda: c.state()["apps"][0] | {"windows": 0} == c.state()["apps"][0]
                             and c.state()["apps"][0]["message"] is None, 6))


class Restarting(Base):
    def test_restart_waits_for_the_program_to_end(self):
        self.b.app("one", linger=2)
        c = self.b.control()
        self.go(c, "open", "one")
        self.assertEqual(self.go(c, "restart", "one"), "")
        self.assertEqual((self.st(c, "one"), len(self.b.pids("one")), len(self.b.alive("one"))), ("open", 2, 1))

    def test_an_older_picture_never_says_closing(self):
        """The page draws from a picture that can be a moment old. When the new window came right after it was taken, the
        card said "Closing" in the middle of a restart (seen 2026-12-30 on a busy PC)."""
        self.b.app("one", delay=2)
        c = self.b.control()
        a = c.reg.get("one")
        self.go(c, "open", "one")
        old = {p["key"] for p in c.snapshot(True)["procs"] if a.is_mine(p)}
        self.assertTrue(c.do("restart", "one")["ok"])

        def begun():  # the new copy runs and has no window yet
            s = c.snapshot(True)
            mine = [p for p in s["procs"] if a.is_mine(p)]
            return s if mine and not old & {p["key"] for p in mine} and not c.look(a, snap=s)["wins"] else None
        self.assertTrue(wait(lambda: self.__dict__.update(pic=begun()) or self.pic, 30))
        self.assertTrue(wait(lambda: "one" not in c.busy, 40))
        row = c._row(a, self.pic)
        self.assertEqual((row["state"], row["busy"]), ("starting", "restart"))
        row = c._row(a, c.snapshot(True))
        self.assertEqual((row["state"], row["busy"]), ("open", ""))

    def test_late_answer(self):
        self.b.app("one", refuse=True)
        c = self.b.control()
        self.go(c, "open", "one")
        c.do("restart", "one")
        self.assertTrue(wait(lambda: "starts again" in c.messages.get("one", {}).get("text", "")))
        (self.b.root / "one" / "answer").touch()
        self.assertTrue(wait(lambda: "one" not in c.busy))
        self.assertEqual((self.st(c, "one"), len(self.b.pids("one"))), ("open", 2))

    def test_restart_called_off(self):
        self.b.app("one", refuse=True)
        c = self.b.control()
        self.go(c, "open", "one")
        c.do("restart", "one")
        self.assertTrue(wait(lambda: "call that off" in c.messages.get("one", {}).get("text", "")))
        n = len(self.b.focused)
        self.assertTrue(c.do("open", "one")["ok"])           # Show still works while it asks
        self.assertEqual(len(self.b.focused), n + 1)
        c.do("dismiss", "one")
        self.assertTrue(wait(lambda: "one" not in c.busy, 5))
        (self.b.root / "one" / "answer").touch()
        self.assertTrue(wait(lambda: self.st(c, "one") == "closed", 6))
        time.sleep(1)
        self.assertEqual((len(self.b.pids("one")), c.messages), (1, {}))

    def test_answer_was_no(self):
        self.b.app("one", refuse=True)
        c = self.b.control()
        c.restart_wait = 2
        self.go(c, "open", "one")
        self.assertIn("was not restarted", self.go(c, "restart", "one"))
        self.assertEqual(len(self.b.pids("one")), 1)

    def test_open_while_it_still_saves(self):
        self.b.app("one", linger=3)
        c = self.b.control()
        self.go(c, "open", "one")
        self.go(c, "close", "one")
        self.assertEqual(self.st(c, "one"), "closing")
        self.go(c, "open", "one")
        self.assertEqual((self.st(c, "one"), len(self.b.alive("one"))), ("open", 1))


class Matching(Base):
    def test_only_the_exact_app(self):
        d = self.b.app("one")
        beta = self.b.app("beta")
        self.b.entries.pop()
        c = self.b.control()
        subprocess.Popen([PYW, str(beta / "app.pyw")])       # same file name and window title, other folder
        subprocess.Popen([PYW, str(d / "app.pyw"), "--x"])   # same script, but doing something else
        self.assertTrue(wait(lambda: (beta / "shown").exists() and (d / "shown").exists()))
        self.assertEqual(self.st(c, "one"), "closed")

    def test_started_by_hand(self):
        d = self.b.app("one", {"run": [PYW, "byhand.pyw"]})
        (d / "app.pyw").rename(d / "byhand.pyw")             # a name of its own: tests run side by side
        c = self.b.control()
        subprocess.Popen([PYW, "byhand.pyw"], cwd=d)            # a short path: whose app this is cannot be told
        self.assertTrue(wait(lambda: (d / "shown").exists()))
        self.assertEqual(self.st(c, "one"), "closed")
        self.assertIn("may already be running", self.go(c, "open", "one"))
        self.assertEqual(len(self.b.pids("one")), 1)

    def test_its_other_command(self):
        d = self.b.app("one", {"also_commands": [["app.pyw", "app"]]})
        c = self.b.control()
        subprocess.Popen([PYW, str(d / "app.pyw"), "app"])
        self.assertTrue(wait(lambda: self.st(c, "one") == "open"))
        self.go(c, "open", "one")
        self.assertEqual((len(self.b.pids("one")), len(self.b.focused)), (1, 1))

    def test_server_port(self):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        s.listen()
        port = s.getsockname()[1]
        self.b.app("one", {"server": {"port": port, "program": "python.exe", "pid_file": "s.pid"}})
        c = self.b.control()
        a = c.reg.get("one")
        self.assertEqual(c.server(a), "other")
        import os
        (a.folder / "s.pid").write_text(json.dumps({"pid": os.getpid()}))
        self.assertEqual(c.server(a), "on")
        s.close()
        self.assertEqual(c.server(a), "off")


class Betas(Base):
    """The Beta button: a second program beside the app, neither ever touches the other."""

    def bench(self, **mode):
        d = self.b.app("one")
        self.b.beta("one", **mode)
        return d, self.b.control()

    def press(self, c, seconds=40):
        self.assertTrue(c.do("beta", "one")["ok"], "the beta was refused")
        self.assertTrue(wait(lambda: "one:beta" not in c.busy, seconds), "the beta did not finish")
        return c.messages.get("one:beta", {}).get("text", "")

    def both(self, c):
        r = c.state()["apps"][0]
        return r["state"], r["beta_build"]["state"]

    def is_both(self, c, *want):
        self.assertTrue(wait(lambda: self.both(c) == want, 6), f"{self.both(c)} is not {want}")

    def test_open_show_and_its_own_x(self):
        d, c = self.bench()
        self.assertEqual(self.press(c), "")
        self.is_both(c, "closed", "open")
        env = json.loads((d / "beta" / "env.json").read_text())
        self.assertEqual(env["cwd"].lower(), str(d / "beta").lower())
        self.assertFalse([k for k in env["env"] if k.startswith(("CLAUDE", "WEBVIEW2"))])
        self.assertEqual(self.b.focused, [])
        self.press(c)  # already open: shown, no second copy
        self.assertEqual((self.b.focused, len(self.b.pids("one/beta"))), ([self.b.shown("one/beta")], 1))
        winapi.ask_close(self.b.focused[0])  # what the X of its window does
        self.is_both(c, "closed", "closed")
        self.assertEqual(self.b.pids("one"), [])

    def test_the_app_and_its_beta_leave_each_other_alone(self):
        d, c = self.bench()
        self.press(c)
        self.go(c, "open", "one")
        self.is_both(c, "open", "open")
        shown = {n: self.b.shown(f"one/{n}") for n in (".", "beta")}
        self.b.focused.clear()
        self.go(c, "open", "one")
        self.press(c)
        self.assertEqual(self.b.focused, [shown["."], shown["beta"]])  # each button brings its own window
        self.go(c, "restart", "one")
        self.assertEqual((len(self.b.pids("one")), self.b.pids("one/beta")), (2, self.b.alive("one/beta")))
        self.go(c, "close", "one")
        self.is_both(c, "closed", "open")
        self.assertFalse((d / "beta" / "asked").exists())
        self.go(c, "close", "one")  # the app is closed already: its beta is not asked in its place
        self.go(c, "open", "one")
        winapi.ask_close(shown["beta"])
        self.is_both(c, "open", "closed")
        self.assertEqual(len(self.b.alive("one")), 1)

    def test_starting_is_said_and_starts_once(self):
        d, c = self.bench(delay=2)
        self.assertTrue(c.do("beta", "one")["ok"])
        self.assertFalse(c.do("beta", "one")["ok"])
        r = c.state()["apps"][0]
        self.assertEqual((r["state"], r["busy"], r["beta_build"]["busy"]), ("closed", "", "open"))
        self.assertEqual(self.go(c, "open", "one"), "")  # the app opens meanwhile
        self.assertTrue(wait(lambda: "one:beta" not in c.busy))
        self.assertEqual((self.both(c), len(self.b.pids("one/beta"))), (("open", "open"), 1))

    def test_greyed_out_means_refused(self):
        d, c = self.bench(new="1.0.0")
        self.b.app("two")
        self.b.write()
        c.state()
        for id in ("one", "two", "three", "", "one:beta", None):
            self.assertFalse(c.do("beta", id)["ok"], id)
        self.assertFalse(c.do("open", "one:beta")["ok"])
        self.assertFalse(c.do("close", "one:beta")["ok"])
        self.assertEqual((self.b.pids("one/beta"), self.b.pids("one"), self.b.pids("two")), ([], [], []))

    def test_a_release_turns_it_off_once_it_is_closed(self):
        d, c = self.bench()
        self.press(c)
        (d / "v.json").write_text('{"version": "1.1.0" }')
        self.assertEqual(c.state()["apps"][0]["beta_build"]["why"], "")  # still open: its button still brings it forward
        self.press(c)
        self.assertEqual(len(self.b.focused), 1)
        winapi.ask_close(self.b.focused[0])
        self.is_both(c, "closed", "closed")
        self.assertIn("v1.1.0 is the newest", c.state()["apps"][0]["beta_build"]["why"])
        self.assertFalse(c.do("beta", "one")["ok"])

    def test_open_all_leaves_betas_out(self):
        d, c = self.bench()
        self.assertTrue(c.do("open_all")["ok"])
        self.assertTrue(wait(lambda: not c.all_running, 40))
        self.assertEqual((self.both(c), self.b.pids("one/beta")), (("open", "closed"), []))

    def test_its_trouble_is_said_in_its_name(self):
        d, c = self.bench(exit=3)
        self.assertIn("One beta ended again before it showed a window", self.press(c))
        row = lambda: c.state()["apps"][0]
        self.assertIn("One beta ended", row()["message"]["text"])
        c.say(c.reg.get("one"), "warn", "The app's own.")
        self.assertEqual(row()["message"]["text"], "The app's own.")  # the app's sentence first, then the beta's
        c.busy["one"] = "restart"
        c.do("dismiss", "one")
        self.assertEqual(c.called_off, {"one"})
        c.called_off.clear()
        self.assertIn("One beta ended", row()["message"]["text"])
        c.do("dismiss", "one")
        self.assertEqual((row()["message"], c.called_off), (None, set()))  # the beta's box never calls off the app's restart


class Browsers(Base):
    """Emboss's way: an .exe starts a browser with a profile folder of its own, shows the page there and ends."""

    def browser_app(self, file=None):
        import shutil
        from pathlib import Path
        d = self.b.app("one")
        (d / "data").mkdir()
        home = Path(sys.executable).parent
        for f in ("python3.dll", "python310.dll", "vcruntime140.dll"):
            shutil.copy(home / f, d / f)
        shutil.copy(PYW, d / "Fake.exe")
        (d / "python310._pth").write_text(f"{home / 'Lib'}\n{home / 'DLLs'}\n{d}\n")
        (d / "launch.py").write_text(f"import subprocess\nsubprocess.Popen([{PYW!r}, {str(d / 'app.pyw')!r}])\n")
        self.b.entries[0].update(run=["Fake.exe", "launch.py"], edge_profile="data/edge-profile", window_class="",
                                 browser_file="data/browser.json")
        if file:
            (d / "data" / "browser.json").write_text(json.dumps(file))
        c = self.b.control()
        c.settle = 6
        return d, c

    def browser(self, d, engine, profile, **mode):
        """What the app's window will be: a stand-in browser of this engine on this profile folder."""
        how = {"profile": profile, "cls": "Chrome_WidgetWin_1"} if engine == "chromium" else \
              {"remote": profile, "cls": "MozillaWindowClass"}
        (d / "mode.json").write_text(json.dumps({**how, **mode}))

    def other(self, id, engine, profile):
        """The same browser under another profile, as the person's own is."""
        d = self.b.app(id)
        self.b.entries.pop()
        self.browser(d, engine, profile)
        subprocess.Popen([PYW, str(d / "app.pyw")])
        self.assertTrue(wait(lambda: (d / "shown").exists()))
        return d

    def opens_shows_restarts(self, d, c):
        self.assertEqual(self.go(c, "open", "one"), "")
        self.assertEqual(self.st(c, "one"), "open")
        self.go(c, "open", "one")
        self.assertEqual((len(self.b.pids("one")), len(self.b.focused)), (1, 1))
        self.assertEqual(self.go(c, "restart", "one"), "")
        self.assertEqual((self.st(c, "one"), len(self.b.pids("one"))), ("open", 2))

    def test_a_starter_that_still_runs_is_cleaned_up(self):
        """It is in no pids.txt. One that waited for a window stayed for hours after its test, and its folder with it."""
        (d, _), b = self.browser_app(), self.b
        (d / "launch.py").write_text("import time\nopen('runs', 'w').close()\ntime.sleep(90)\n")
        p = subprocess.Popen([str(d / "Fake.exe"), "launch.py"], cwd=d)
        other = subprocess.Popen([PYW, "-c", "import time; time.sleep(90)"])  # not from this folder: left alone
        self.addCleanup(other.wait)
        self.addCleanup(other.kill)
        self.assertTrue(wait((d / "runs").exists))
        self.assertEqual(b.starters(), [p.pid])
        b.clean()
        self.assertEqual((p.wait(10), other.poll(), b.root.exists()), (0, None, False))

    def test_edge_as_before(self):
        d, c = self.browser_app()  # no browser.json, as every version before it
        self.browser(d, "chromium", str(d / "data" / "edge-profile"), delay=2)
        self.opens_shows_restarts(d, c)

    def test_edge_without_the_new_key(self):
        d, c = self.browser_app({"profile": "chrome-profile"})
        del self.b.entries[0]["browser_file"]
        c = self.b.control()
        c.settle = 6
        self.browser(d, "chromium", str(d / "data" / "edge-profile"))
        self.opens_shows_restarts(d, c)

    def test_another_chromium(self):
        d, c = self.browser_app({"id": "chrome", "engine": "chromium", "exe": "x", "profile": "chrome-profile"})
        self.browser(d, "chromium", str(d / "data" / "chrome-profile"), delay=2)
        self.opens_shows_restarts(d, c)

    def test_firefox(self):
        d, c = self.browser_app({"id": "firefox", "engine": "firefox", "exe": "x", "profile": "firefox-profile"})
        self.browser(d, "firefox", str(d / "data" / "firefox-profile").upper(), delay=2)
        self.opens_shows_restarts(d, c)

    def test_firefox_that_still_ends(self):
        """Its last windows are gone a while before the program is: a new one started then would end again without a window."""
        d, c = self.browser_app({"profile": "firefox-profile"})
        c.end_wait = 30
        self.browser(d, "firefox", str(d / "data" / "firefox-profile"), alone=True, until=True)
        self.assertEqual(self.go(c, "open", "one"), "")

        def waits(n):
            """Its windows are gone, it is still ending: that is seen, and no other one is started meanwhile."""
            self.assertTrue(wait(lambda: not c.look(c.reg.get("one"), True)["wins"], 20))
            for _ in range(10):
                self.assertEqual((self.st(c, "one"), len(self.b.pids("one")), len(self.b.alive("one"))), ("closing", n, 1))
                time.sleep(0.1)

        self.assertTrue(c.do("restart", "one")["ok"])
        waits(1)
        (d / "end").touch()
        self.assertTrue(wait(lambda: "one" not in c.busy, 40))
        (d / "end").unlink()
        self.assertEqual((c.messages, self.st(c, "one"), len(self.b.pids("one"))), ({}, "open", 2))
        self.assertEqual(self.go(c, "close", "one"), "")
        waits(2)
        with c.lock:  # its end counts from here: the looks above and below can take longer than its 30 s
            c.had_window = dict.fromkeys(c.had_window, time.time())
        self.assertTrue(c.do("open", "one")["ok"])
        waits(2)
        (d / "end").touch()
        self.assertTrue(wait(lambda: "one" not in c.busy, 40))
        self.assertEqual((c.messages, self.st(c, "one"), len(self.b.pids("one"))), ({}, "open", 3))
        self.assertFalse((d / "clash").exists())  # no start ever met the one before it

    def test_it_moves_to_another_browser_while_it_starts(self):
        d, c = self.browser_app({"profile": "chrome-profile"})
        self.browser(d, "firefox", str(d / "data" / "firefox-profile"))
        (d / "launch.py").write_text(  # nothing to see for longer than an ended program is given, then the file, then the window
            f"import subprocess, time\ntime.sleep(4)\nopen({str(d / 'data' / 'browser.json')!r}, 'w').write("
            f"'{{\"profile\": \"firefox-profile\"}}')\nsubprocess.Popen([{PYW!r}, {str(d / 'app.pyw')!r}])\n"
            f"import os\nend = time.time() + 90\n"  # as long as dummy.py lives: it must not wait for ever when the test is over
            f"while not os.path.exists({str(d / 'shown')!r}) and time.time() < end: time.sleep(0.05)\n")  # its own start may take longer than the 1 s below
        c.settle = 1
        self.assertTrue(c.do("open", "one")["ok"])
        self.assertTrue(wait(lambda: self.st(c, "one") == "starting"))
        self.assertTrue(wait(lambda: "one" not in c.busy))
        self.assertEqual((self.st(c, "one"), c.messages, len(self.b.pids("one"))), ("open", {}, 1))

    def test_the_same_browser_under_another_profile_is_left_alone(self):
        for engine in ("chromium", "firefox"):
            with self.subTest(engine):
                self.b = Bench()
                self.addCleanup(self.b.clean)
                d, c = self.browser_app({"profile": "web-profile"})
                own = str(d / "data" / "web-profile")
                self.browser(d, engine, own)
                others = [self.other(f"other{i}", engine, p) for i, p in enumerate(
                    (r"C:\Users\someone\Browser\User Data", own + "-2", own + r"\Default", str(d / "data" / "edge-profile"),
                     str(d / "web-profile")))]
                self.assertEqual(self.st(c, "one"), "closed")
                self.go(c, "close", "one")
                self.go(c, "open", "one")
                look = c.look(c.reg.get("one"), True)
                self.assertEqual([w["pid"] for w in look["wins"]], self.b.alive("one"))
                self.assertEqual(self.go(c, "restart", "one"), "")
                self.assertEqual(len(self.b.pids("one")), 2)
                self.assertEqual(self.go(c, "close", "one"), "")
                self.assertEqual((self.st(c, "one"), self.b.alive("one")), ("closed", []))
                for o in others:
                    self.assertEqual((len(self.b.alive(o.name)), (o / "asked").exists()), (1, False), o.name)

    def test_a_beta_in_the_same_browser_has_its_own_window(self):
        """Emboss and its beta: two starters, two profile folders, one browser."""
        import shutil
        d, c = self.browser_app({"profile": "chrome-profile"})
        self.browser(d, "chromium", str(d / "data" / "chrome-profile"))
        e = self.b.beta("one", entry={"run": ["beta/Fake.exe", "launch.py"], "edge_profile": "beta/data/edge-profile",
                                      "browser_file": "beta/data/browser.json", "window_class": ""})
        (e / "data").mkdir()
        (e / "data" / "browser.json").write_text('{"profile": "chrome-profile"}')
        for f in ("python3.dll", "python310.dll", "vcruntime140.dll", "Fake.exe", "python310._pth"):
            shutil.copy(d / f, e / f)
        (e / "launch.py").write_text(f"import subprocess\nsubprocess.Popen([{PYW!r}, {str(e / 'app.pyw')!r}])\n")
        self.browser(e, "chromium", str(e / "data" / "chrome-profile"))
        c = self.b.control()
        c.settle = 6
        state = lambda: (lambda r: (r["state"], r["beta_build"]["state"]))(c.state()["apps"][0])
        self.assertTrue(c.do("beta", "one")["ok"])
        self.assertTrue(wait(lambda: "one:beta" not in c.busy))
        self.assertEqual((state(), c.messages), (("closed", "open"), {}))
        self.go(c, "open", "one")
        self.assertEqual(state(), ("open", "open"))
        self.go(c, "restart", "one")
        self.go(c, "close", "one")
        self.assertEqual((state(), len(self.b.pids("one")), len(self.b.alive("one/beta")), (e / "asked").exists()),
                         (("closed", "open"), 2, 1, False))
        c.do("beta", "one")
        self.assertTrue(wait(lambda: "one:beta" not in c.busy))
        self.assertEqual(self.b.focused[-1], self.b.shown("one/beta"))

    def test_one_that_does_not_close_is_never_ended(self):
        d, c = self.browser_app({"profile": "firefox-profile"})
        self.browser(d, "firefox", str(d / "data" / "firefox-profile"), refuse=True)
        self.go(c, "open", "one")
        self.assertIn("still open", self.go(c, "close", "one"))
        self.assertIn("was not restarted", self.go(c, "restart", "one"))
        self.assertEqual((self.st(c, "one"), len(self.b.pids("one")), len(self.b.alive("one"))), ("open", 1, 1))
        for f in (HERE.parent / "hub").glob("*.py"):
            text = f.read_text(encoding="utf-8")
            if f.name == "shellwin.py":  # the kit's: it may end its own child, the window program, and nothing else
                self.assertEqual((text.count("self.proc = "), text.count("self.proc = subprocess.Popen([str(exe), ")), (2, 1))  # first none
                text = text.replace("self.proc.kill()", "").replace("self.kill()", "")
            self.assertNotRegex(text, r"TerminateProcess|taskkill|\.(kill|terminate)\(", f.name)


class Leaving(Base):
    SRC = ("import sys,time;sys.path.insert(0,{t!r});from common import *;"
           "c=Control(Registry(Path({p!r})),focus=print);c.ask_after=1;c.do({a!r},'one');{w};c.finish(30)")

    def child(self, action, then):
        src = self.SRC.format(t=str(HERE), p=str(self.b.write()), a=action, w=then)
        return subprocess.run([sys.executable, "-c", src], timeout=60, capture_output=True, text=True)

    def test_app_outlives_the_hub(self):
        self.b.app("one")
        r = self.child("open", "wait(lambda:'one' not in c.busy)")
        self.assertEqual(r.returncode, 0, r.stderr)
        time.sleep(1)
        self.assertEqual(len(self.b.alive("one")), 1)

    def test_restart_is_finished_after_the_hub_closed(self):
        self.b.app("one", linger=1)
        c = self.b.control()
        self.go(c, "open", "one")
        r = self.child("restart", "None")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual((len(self.b.pids("one")), len(self.b.alive("one"))), (2, 1))


if __name__ == "__main__":
    unittest.main()
