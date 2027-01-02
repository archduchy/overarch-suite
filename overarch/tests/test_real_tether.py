"""Tether's one tool on the real Tether: a throwaway copy of its code starts its own server the way its window does, on a spare port.

Nobody sees or reaches it: the copy listens on this PC only (one address in the copy is changed), only for watching, and no phone signs in.
It gets a home folder of its own, so Tether's keys, its settings and its paired phones stay out of reach, and its codes never leave it.
Two things are played. A small program without a window stands where Tether draws its own, with Tether's own switch for the server in it.
And since the server listens on this PC only, its rows in Windows' list of connections get the addresses they would have at home.
Half a minute. python tests/test_real_tether.py"""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]
from link import folders, system  # noqa: E402
from link.apps import tether  # noqa: E402
from link.tools import Tools  # noqa: E402
from test_formats import folder  # noqa: E402

NOW = 0x08000000
PC, ONE, TWO = "127.0.0.1", "127.0.0.21", "127.0.0.22"   # all of them this PC: where a made-up phone's connection comes from
AT_HOME = {PC: "192.0.2.10", ONE: "192.0.2.21", TWO: "192.0.2.22"}
REAL = system.tcp
PAGE = '''"""In the place of Tether's window: its own switch for the server, and nothing to see. A line in, a line out; the codes stay in here."""
import json
import sys

from . import child, control
from .about import ROOT
from .consent import FILE, Consent


def main():
    ask = Consent(ROOT / "data" / FILE)
    ask.agree()
    command = [str(child.python()), str(ROOT / "server.py"), "--window", "--agreed", str(ask.path), "--http", "--view-only", "--port", sys.stdin.readline().strip()]
    c = control.Control(ROOT / "data", lambda: None, lambda text, secret: False, ask, command=command, find=lambda own: [])
    try:
        for line in sys.stdin:  # it ends with the test
            do, _, text = line.strip().partition(" ")
            if do == "on":
                c.turn_on()
            elif do == "off":
                c.turn_off()
            s = c.state()
            codes = [s["codes"][k] for k in ("pin", "url")] if s["codes"] else []
            print(json.dumps({"status": s["status"], "fail": s["fail"], "codes": len(codes), "told": any(v in text for v in codes)}), flush=True)
    finally:
        c.close()
'''


def spare() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait(what, seconds=90):
    end = time.monotonic() + seconds
    while not (r := what()):
        if time.monotonic() > end:
            raise AssertionError(f"not within {seconds} s")
        time.sleep(0.2)
    return r


class Copy:
    """Tether's code in a folder of its own, with an Overarch of its own. script: what its server's file is called in there."""

    def __init__(self, live: Path, top: Path, script="server.py"):
        self.home, self.over, self.port, self.p = top / "app/PhoneRemote", top / "link", spare(), None
        for n in ("tether", "static"):
            shutil.copytree(live / n, self.home / n, ignore=shutil.ignore_patterns("__pycache__"))
        for n in ("Tether.pyw", "pc_tools.py", "taste.py", "version.json"):
            shutil.copy(live / n, self.home)
        s, n = re.subn(r'\.bind\(\("0\.0\.0\.0", port\)\)', '.bind(("127.0.0.1", port))', (live / "server.py").read_text("utf-8"))
        if n != 1:
            raise AssertionError(f"Tether's server asks for its port in {n} places, or in another way: this test has to be looked at again")
        (self.home / script).write_text(s, "utf-8")
        (self.home / "tether/window.py").write_text(PAGE.replace("server.py", script), "utf-8")
        base = Path(re.search(r"(?m)^home *= *(.+)$", (live / ".venv/pyvenv.cfg").read_text("utf-8"))[1].strip())
        subprocess.run([base / "python.exe", "-m", "venv", "--without-pip", self.home / ".venv"], check=True, capture_output=True, creationflags=NOW, timeout=120)
        (self.home / ".venv/Lib/site-packages/live.pth").write_text(f"import sys, site; sys.dont_write_bytecode = True; site.addsitedir({str(live / '.venv/Lib/site-packages')!r})\n", "utf-8")
        own = top / "home"
        (own / "AppData/Local").mkdir(parents=True)
        self.env = {**{k: v for k, v in os.environ.items() if not k.upper().startswith(("PHONEREMOTE_", "PYTHON"))}, "USERPROFILE": str(own), "LOCALAPPDATA": str(own / "AppData/Local"), "APPDATA": str(own / "AppData")}
        self.pyw = str(base / "pythonw.exe")
        (self.over / "link/apps").mkdir(parents=True)
        shutil.copy(tether.__file__, self.over / "link/apps")  # Tools asks there whether an app has tools of its own
        (self.over / "apps.json").write_text(json.dumps({"hub": {"name": "Overarch"}, "apps": [
            {"id": "tether", "name": "Tether", "about": "x", "folder": str(self.home), "run": [self.pyw, "Tether.pyw"], "version": {"file": "version.json", "key": "version"}}]}))
        self.tools = Tools(self.over, project=str(ROOT), way="cli")
        folders.begin(self.over, ROOT, guarded=([], []))
        self.phones: list = []   # (address, its connection)

    # ---- the program ---------------------------------------------------------------------------------------------------------
    def open(self):
        self.p = subprocess.Popen([self.pyw, str(self.home / "Tether.pyw")], cwd=self.home, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        self.p.stdin.write(f"{self.port}\n")
        self.p.stdin.flush()

    def say(self, do: str) -> dict:
        self.p.stdin.write(do + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline() or '{"status": "gone"}')

    def turn(self, to: str):
        self.say(to)

        def there():
            s = self.say("look")
            if s["status"] == "gone" or s.get("fail"):
                raise AssertionError(f"Tether's own server did not start: {s}")
            return s["status"] == to
        wait(there)

    def close(self):
        for at in (PC, ONE, TWO):
            self.hang_up(at)
        if self.p:
            self.p.stdin.close()
            self.p.stdout.close()
            try:
                self.p.wait(40)
            except subprocess.TimeoutExpired:
                self.p.kill()   # started in open(); its server ends with it (a job object)
                self.p.wait(10)
                raise
            finally:
                self.p = None

    def connect(self, at: str):
        """A connection to the server, as a phone holds it before it signs in."""
        self.phones.append((at, socket.create_connection((PC, self.port), 10, (at, 0))))

    def hang_up(self, at: str):
        for x in [x for x in self.phones if x[0] == at]:
            x[1].close()
            self.phones.remove(x)

    # ---- the link ------------------------------------------------------------------------------------------------------------
    def rows(self) -> list:
        """Windows' own list. Only this server's rows get other addresses: those they have when it listens for the home network."""
        return [(state, "0.0.0.0" if state == system.LISTENS else AT_HOME[here], port, AT_HOME.get(there, there), pid) if port == self.port and here == PC else (state, here, port, there, pid)
                for state, here, port, there, pid in REAL()]

    def status(self) -> dict:
        with mock.patch.object(system, "tcp", self.rows):
            r = self.tools.do("tether", "status", {}, cancel=threading.Event())
            said, bad = self.tools.call("read_app", {"app": "tether", "tool": "status"}, threading.Event())
        every = json.dumps(r) + json.dumps(said)
        for no in (*AT_HOME, *AT_HOME.values(), self.home.as_posix(), json.dumps(str(self.home))[1:-1]):
            if no in every:
                raise AssertionError("an address or a path is in the answer")
        if bad or self.p and self.say("look " + re.sub(r"\s", " ", every)).get("told"):
            raise AssertionError("a code of the server is in the answer" if not bad else every)
        return r


OFF = {"running": False, "window": False, "server": False, "ports": [], "by_window": None, "devices": 0}


class Real(unittest.TestCase):
    maxDiff = None

    def copy(self, **more) -> Copy:
        top = Path(os.path.realpath(tempfile.mkdtemp(prefix="ovrealtether-")))
        self.addCleanup(shutil.rmtree, top)
        c = Copy(folder("tether", "tether", "control.py"), top, **more)
        self.addCleanup(c.close)
        return c

    def right(self, c: Copy) -> None:
        """The whole way once: off, on, with devices, off. The test of a changed Tether runs this too, and there it has to fail."""
        v = json.loads((c.home / "version.json").read_text("utf-8"))["version"]
        r = c.status()
        self.assertEqual(r["text"], f"Tether {v}: not running.\nIts server is off, so no phone can connect.")
        self.assertEqual(r["data"], OFF)
        c.open()
        self.assertEqual(c.say("look")["status"], "off")
        r = c.status()
        self.assertEqual(r["data"], {**OFF, "running": True})
        self.assertIn(f"Tether {v}: running without a window", r["text"])
        c.turn("on")
        on = {"running": True, "window": False, "server": True, "ports": [c.port], "by_window": True, "devices": 0}
        r = c.status()
        self.assertEqual(r["data"], on)
        self.assertIn(f"Its server is on, port {c.port}.\nConnected to it right now: no devices.", r["text"])
        self.assertEqual(c.say("look")["codes"], 2)   # so status() did look for the PIN and the address in every answer
        for at in (ONE, ONE, TWO, PC):   # one phone holds two connections, and this PC itself is no device
            c.connect(at)
        wait(lambda: len([1 for state, _, port, _, _ in REAL() if state == system.CONNECTED and port == c.port]) == 4, 10)
        r = c.status()
        self.assertEqual(r["data"], {**on, "devices": 2})
        self.assertIn("Connected to it right now: 2 devices.", r["text"])
        c.hang_up(ONE)
        wait(lambda: c.status()["data"]["devices"] == 1, 20)
        c.turn("off")
        self.assertEqual(c.status()["data"], {**OFF, "running": True})
        c.close()
        self.assertEqual(c.status()["data"], OFF)

    def test_status(self):
        c = self.copy()
        self.right(c)
        self.assertEqual([t.name for t in c.tools.own("tether")], ["status"], "a new tool of Tether has to be tested here too")
        with self.subTest("version.json"):
            for what in (None, "", "{", "[]", "7", '{"version": 7}', '{"number": "1.0.0"}'):
                p = c.home / "version.json"
                p.unlink(missing_ok=True) if what is None else p.write_text(what, "utf-8")
                self.assertTrue(c.status()["text"].startswith("Tether: not running."), what)

    def test_the_server_alone(self):
        """Started by hand, without the window. Its console, where the codes stand, goes nowhere."""
        c = self.copy()
        (c.home / "data").mkdir()
        (c.home / "data/agreed.json").write_text('{"agreed": true}')
        p = subprocess.Popen([c.home / ".venv/Scripts/python.exe", c.home / "server.py", "--http", "--view-only", "--port", str(c.port)], cwd=c.home, env=c.env, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=NOW)
        try:
            def on():
                if p.poll() is not None:
                    raise AssertionError(f"Tether's server ended with {p.returncode}")
                return c.status()["data"]["server"]
            wait(on)
            r = c.status()
            self.assertEqual(r["data"], {**OFF, "server": True, "ports": [c.port], "by_window": False})
            self.assertIn(f"port {c.port}, started without the window.", r["text"])
        finally:
            p.kill()   # the folder's Python; the one it has started ends with it (a job object)
            p.wait(10)
        wait(lambda: not any(port == c.port and state == system.LISTENS for state, _, port, _, _ in REAL()), 10)

    def test_another_tether_is_noticed(self):
        """Its server's file is called differently, everywhere in the copy: the right answers of this file must not come any more."""
        with self.assertRaises(AssertionError) as e:
            self.right(self.copy(script="host.py"))
        self.assertIn("'server': False", str(e.exception))


if __name__ == "__main__":
    unittest.main()
