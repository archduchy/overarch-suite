"""Tether's status, with a made-up process list and made-up connections. Tether itself is never touched.
python tests/test_app_tether.py"""
import json
import os
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
from hub import winapi  # noqa: E402
from hub.registry import Registry  # noqa: E402
from link import folders, system  # noqa: E402
from link.apps import tether  # noqa: E402
from link.tools import Tools  # noqa: E402

PIN = "12345678"
PC, ONE, TWO = "192.0.2.10", "192.0.2.21", "192.0.2.22"
L, C, WAITS = system.LISTENS, system.CONNECTED, 8


class Status(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory(prefix="ovtether-")
        cls.addClassCleanup(tmp.cleanup)
        cls.t = Path(os.path.realpath(tmp.name))
        cls.home = cls.t / "PhoneRemote"
        (cls.home / "data").mkdir(parents=True)
        for name in ("Tether.pyw", "server.py", "data/server.log", "data/phones.json"):
            (cls.home / name).write_text(f"PIN: {PIN}", "utf-8")
        (cls.home / "version.json").write_text('{"version": "1.6.2"}')
        cls.pyw, cls.venv = str(Path(sys.executable).with_name("pythonw.exe")), str(cls.home / ".venv/Scripts/python.exe")
        (cls.t / "apps.json").write_text(json.dumps({"hub": {"name": "Overarch"}, "apps": [
            {"id": "tether", "name": "Tether", "about": "x", "folder": str(cls.home), "run": [cls.pyw, "Tether.pyw"], "version": {"file": "version.json", "key": "version"}}]}))
        cls.tools = Tools(cls.t, project=str(ROOT), way="cli")
        cls.app = Registry(cls.t / "apps.json").get("tether")
        folders.begin(cls.t / "over", ROOT, guarded=([], []))

    WINDOW = property(lambda self: {10: (1, self.pyw, [self.pyw, str(self.home / "Tether.pyw")])})

    def server(self, by, script="server.py", exe=sys.executable, more=("--pin", PIN)):
        """As Windows shows it: the folder's own Python starts the real one, and both have the same command line."""
        return {20: (by, self.venv, [self.venv, script, *more]), 21: (20, exe, [self.venv, script, *more])}

    def ask(self, procs=None, rows=(), windows=(), tcp=None, programs=None):
        procs = procs or {}
        one = lambda n: {"pid": n, "born": n, "key": (n, n), "exe": procs[n][1], "argv": procs[n][2]} if n in procs and procs[n][2] else None
        with mock.patch.multiple(winapi, processes=programs or (lambda: {n: (Path(p[1]).name.lower(), p[0]) for n, p in procs.items()}), process=one,
                                 top_windows=lambda: [{"pid": n, "title": t} for n, t in windows]), mock.patch.object(system, "tcp", tcp or (lambda: list(rows))), \
                mock.patch.object(tether, "log"):
            r = tether.status(self.app, {}, None)
        for no in (PIN, PC, ONE, TWO, str(self.home), "pid"):
            self.assertNotIn(no, json.dumps(r))
        return r

    def test_not_running(self):
        r = self.ask()
        self.assertEqual(r["text"], "Tether 1.6.2: not running.\nIts server is off, so no phone can connect.")
        self.assertEqual(r["data"], {"running": False, "window": False, "server": False, "ports": [], "by_window": None, "devices": 0})

    def test_the_window(self):
        r = self.ask(self.WINDOW, windows=[(10, "Tether")])
        self.assertIn("running, its window is open.\nIts server is off", r["text"])
        self.assertIn("beside the clock", self.ask(self.WINDOW, windows=[(99, "Another")])["text"])
        self.assertIn("whether it runs can't be told", self.ask({10: (1, self.pyw, [self.pyw, "Tether.pyw"])})["text"])

    def test_phones(self):
        """One phone holds some connections at once; one that is ending, this PC itself and another program's don't count."""
        rows = [(L, "0.0.0.0", 8766, "0.0.0.0", 21), (C, PC, 8766, ONE, 21), (C, PC, 8766, ONE, 21), (C, PC, 8766, TWO, 21), (WAITS, PC, 8766, "192.0.2.30", 0), (C, PC, 8766, PC, 21),
                (C, "127.0.0.1", 8766, "127.0.0.1", 21), (C, PC, 50000, "198.51.100.7", 21), (C, PC, 443, "198.51.100.8", 30)]
        r = self.ask({**self.WINDOW, **self.server(10)}, rows, [(10, "Tether")])
        self.assertEqual({k: r["data"][k] for k in ("server", "ports", "by_window", "devices")}, {"server": True, "ports": [8766], "by_window": True, "devices": 2})
        self.assertIn("Its server is on, port 8766.\nConnected to it right now: 2 devices. Whether they are signed in", r["text"])
        self.assertIn("right now: 1 device.", self.ask(self.server(1), rows[:3])["text"])

    def test_a_server_without_the_window(self):
        for some in (self.server(1), self.server(1, str(self.home / "rebuild/server.py"))):
            r = self.ask(some, [(L, "0.0.0.0", 8765, "0.0.0.0", 21)])
            self.assertIn("not running.\nIts server is on, port 8765, started without the window.\nConnected to it right now: no devices.", r["text"])

    def test_other_servers(self):
        """A server.py of another folder, another script, and one that only this PC reaches."""
        other = {21: (1, sys.executable, [sys.executable, str(self.t / "other/server.py")])}
        short = {21: (1, sys.executable, [sys.executable, "server.py"])}
        beside = {21: (1, sys.executable, [sys.executable, str(self.t / "PhoneRemote2/server.py")])}
        script = {21: (1, self.venv, [self.venv, str(self.home / "pc_tools.py")])}
        for some in (other, short, beside, script):
            self.assertIs(self.ask(some, [(L, "0.0.0.0", 8765, "0.0.0.0", 21)])["data"]["server"], False)
        self.assertIs(self.ask(self.server(1), [(L, "127.0.0.1", 8765, "0.0.0.0", 21)])["data"]["server"], False)

    def test_what_can_not_be_told(self):
        def no():
            raise OSError("no")
        r = self.ask(programs=no)
        self.assertEqual(r["text"], "Tether 1.6.2: whether it runs can't be told from here.\nWhether its server is on can't be told from here.")
        r = self.ask(self.WINDOW, tcp=no)
        self.assertTrue(r["data"]["running"])
        self.assertIsNone(r["data"]["devices"])
        self.assertIn("Whether its server is on can't be told from here.", r["text"])
        hidden = {21: (1, sys.executable, [])}  # Windows won't let it be looked at
        self.assertIsNone(self.ask(hidden, [(L, "0.0.0.0", 8765, "0.0.0.0", 21)])["data"]["server"])

    def test_nothing_of_tether_is_opened(self):
        """Only its version file; and nothing is sent to its server."""
        app, seen, on = Registry(self.t / "apps.json").get("tether"), [], [True]  # a new one has read no version yet
        sys.addaudithook(lambda event, args: seen.append((event, str(args[0]))) if on and event in ("open", "socket.__new__", "socket.connect", "subprocess.Popen") else None)
        with mock.patch.object(self, "app", app):
            self.ask({**self.WINDOW, **self.server(10)}, [(L, "0.0.0.0", 8765, "0.0.0.0", 21)])
        on.clear()
        self.assertEqual({(e, Path(p).name) for e, p in seen if e != "open" or str(self.home) in p}, {("open", "version.json")})

    def test_only_reading(self):
        self.assertEqual([(t.name, t.changes, t.long) for t in tether.TOOLS], [("status", False, False)])


class Connections(unittest.TestCase):
    def test_a_real_one(self):
        with socket.create_server(("127.0.0.1", 0)) as s, socket.create_connection(s.getsockname()):
            port, rows = s.getsockname()[1], system.tcp()
            self.assertIn((L, "127.0.0.1", port, "0.0.0.0", os.getpid()), rows)
            self.assertTrue(any(r[0] == C and r[3] == "127.0.0.1" and r[4] == os.getpid() for r in rows))
            self.assertEqual(winapi.port_owner(port), os.getpid())


if __name__ == "__main__":
    unittest.main()
