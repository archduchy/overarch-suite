"""Where the update notice is joined to Overarch: who gets one, what the page may say to it, the check before anything is loaded, the end
of the window, and that Claude's link knows nothing of it. Without a window; with one: window_update_hub.py.
The notice itself: test_update_file.py and test_updates.py."""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from common import HERE, Bench
from hub import update_start, update_trust, window as hw

ROOT = HERE.parent
NO_WINDOW = 0x08000000
KEY = {"test-1": "A" * 43 + "="}  # no real one, and nothing is ever signed with it here
WORDS = ("state", "look", "get", "stop", "start", "later", "on", "off", "page")


class Recorder:
    """In the place of the notice: writes down what reaches it."""

    def __init__(self, said=None):
        self.said = [] if said is None else said

    def do(self, word):
        self.said.append(word)
        return {"ok": True, "word": word}

    def close(self, seconds):
        self.said.append(("close", seconds))


class Base(unittest.TestCase):
    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.b.app("one")
        self.config = self.b.write()
        self.top = self.b.root / "All apps"  # a made-up folder with all the apps, Overarch's own in it
        (self.top / "overarch").mkdir(parents=True)

    def hub(self, **more):
        """As Overarch makes it, but it never opens its window."""
        return hw.Hub(self.config, self.b.root / "_data", **more)

    def put_in(self, text=None):
        """What the installer leaves behind."""
        f = self.top / "Setup files" / "installed.json"
        f.parent.mkdir(exist_ok=True)
        f.write_text(json.dumps({"apps": {}, "updates": {"root": str(self.top)}}) if text is None else text, encoding="utf-8")

    def start(self, keys, **more):
        with mock.patch.object(hw, "ROOT", self.top / "overarch"), mock.patch.object(update_trust, "KEYS", keys):
            return self.hub(**more)


class Who(Base):
    """Which copy of Overarch has a notice."""

    def test_the_installers_copy_with_a_key(self):
        self.put_in()
        hub = self.start(KEY)
        from hub import updates
        u = hub.updates
        self.assertIsInstance(u, updates.Updates)
        self.assertEqual((u.root, u.data, u.folder), (Path(os.path.realpath(self.top)), hub.data, updates.update_folder()))
        self.assertTrue(u._may(), "the folder above Overarch's own is the one that the installer named")
        self.assertEqual(u.open_apps(), [])
        u.log("heard")
        self.assertIn("heard", (hub.data / "app.log").read_text(encoding="utf-8"))

    def test_nobody_else(self):
        for what, keys, listed, more in (("no key is known", {}, True, {}), ("no installer made this copy", KEY, False, {}), ("a hidden hub", KEY, True, {"hidden": True})):
            with self.subTest(what):
                shutil.rmtree(self.top / "Setup files", ignore_errors=True)
                if listed:
                    self.put_in()
                hub = self.start(keys, **more)
                self.assertIsNone(hub.updates)
                self.assertIn('"updates": false', hub.page())
                for word in WORDS:
                    self.assertFalse(hub.allowed("hub_update", [word]))
                    self.assertEqual(hw.Api(hub).hub_update(word), {"ok": False})
                self.assertFalse((hub.data / "app.log").exists(), "nothing to say about it in the log")

    def test_this_copy_has_no_key(self):
        self.assertEqual(update_trust.KEYS, {})

    def test_a_notice_that_cannot_start_keeps_nobody_out(self):
        self.put_in()
        with mock.patch.dict(sys.modules, {"hub.updates": None}):  # its code can't be loaded
            hub = self.start(KEY)
        self.assertIsNone(hub.updates)
        self.assertIn("there is no update notice this time", (hub.data / "app.log").read_text(encoding="utf-8"))

    def test_an_update_that_was_cut_short_is_in_the_log(self):
        """Without a key nobody is told of it in the window, so the log has to say it."""
        half = json.dumps({"apps": {}, "updates": {"root": str(self.top)}, "unfinished": {"version": "9.9.9"}})
        for what, keys, text, more, lines in (("no key", {}, half, {}, 1), ("a key", KEY, half, {}, 1), ("a whole one", KEY, None, {}, 0), ("a hidden hub", {}, half, {"hidden": True}, 0)):
            with self.subTest(what):
                self.put_in(text)
                hub = self.start(keys, **more)
                log = hub.data / "app.log"
                said = log.read_text(encoding="utf-8") if log.exists() else ""
                log.unlink(missing_ok=True)
                self.assertEqual((said.count("---"), said.count("was cut short"), said.count("9.9.9")), (lines, lines, lines), said)
                self.assertEqual(hub.updates is not None, keys is KEY)

    def test_a_list_that_cannot_be_read_is_in_the_log(self):
        for keys in ({}, KEY):
            self.put_in("{")
            hub = self.start(keys)
            log = hub.data / "app.log"
            self.assertIn("JSONDecodeError", log.read_text(encoding="utf-8") if log.exists() else "")
            self.assertEqual(hub.updates is not None, keys is KEY, "the notice itself knows what to do with such a list")


class WithoutInstaller(unittest.TestCase):
    """A copy that no installer made, as on the PC where the apps are made: Overarch is as it was before there was a notice."""

    def test_nothing_of_it_is_loaded_written_or_asked(self):
        for listed in (False, True):  # True: the installer's copy, as long as the list of keys is empty
            t = Path(tempfile.mkdtemp(prefix="hubtest-"))
            self.addCleanup(shutil.rmtree, t, True)
            mine = t / "apps" / "overarch"
            for part in ("hub", "link"):
                shutil.copytree(ROOT / part, mine / part, ignore=shutil.ignore_patterns("__pycache__"))
            (mine / "icon").mkdir()
            (mine / "apps.json").write_text('{"hub": {"name": "Overarch", "app_id": "OverarchHub.SelfTest"}, "apps": []}')
            shutil.copy(ROOT / "Overarch.pyw", mine)
            if listed:
                (t / "apps" / "Setup files").mkdir()
                (t / "apps" / "Setup files" / "installed.json").write_text(json.dumps({"apps": {}, "updates": {"root": str(t / "apps")}}))
            (mine / "look.py").write_text(
                "import json, re, runpy, socket, sys, threading\n"
                "asked = []\n"
                "sys.addaudithook(lambda what, a: asked.append(what) if what.startswith('socket.') or what != 'compile' and re.search('update.json|Overarch update', str(a[:1])) else None)\n"
                f"sys.path[:0] = ['.', {str(ROOT / 'tests')!r}]\n"
                "import no_box\n"
                "import hub.window as w\n"
                "before = threading.active_count()\n"
                "def run(hub):\n"
                "    html = hub.page()\n"
                "    print(json.dumps({'hidden': hub.hidden, 'notice': hub.updates is not None, 'page': '\"updates\": false' in html, 'asked': asked, 'threads': threading.active_count() - before,\n"
                "                      'loaded': sorted(m for m in sys.modules if m in ('ssl', 'http.client', 'cryptography', 'hub.updates', 'hub.update_file', 'hub.update_link'))}))\n"
                "w.Hub.run = run\n"
                "runpy.run_path('Overarch.pyw')\n")
            env = {k: v for k, v in os.environ.items() if k != "OVERARCH_HUB_CHECK"}
            r = subprocess.run([sys.executable, "-B", "look.py"], cwd=mine, env=env, capture_output=True, text=True, timeout=60, creationflags=NO_WINDOW)
            self.assertEqual((r.returncode, r.stderr), (0, ""))
            self.assertEqual(json.loads(r.stdout), {"hidden": False, "notice": False, "page": True, "asked": [], "threads": 0, "loaded": []}, f"installer's list: {listed}")
            self.assertEqual(sorted(f.name for f in (mine / "data").iterdir()), [], "nothing was written")


class Said(Base):
    """What the page may say."""

    def setUp(self):
        super().setUp()
        self.said = []
        self.h = self.hub(hidden=True, updates=lambda hub: Recorder(self.said))

    def call(self, name, args):
        """As suitewin.show_window lets a message through: first the name and the arguments, and only then the method."""
        if not self.h.allowed(name, args):
            raise PermissionError(name)
        return getattr(hw.Api(self.h), name)(*args)

    def test_one_of_the_nine_words(self):
        from hub import updates
        self.assertEqual(updates.WORDS, WORDS)
        for word in WORDS:
            self.assertEqual(self.call("hub_update", [word]), {"ok": True, "word": word})
        self.assertEqual(self.said, list(WORDS))

    def test_anything_else_is_refused_before_anything_runs(self):
        class Text(str):
            pass
        for args in ([], ["state", "state"], ["get", ""], [""], ["STATE"], ["state "], ["state\n"], ["close"], ["do"], ["__init__"], ["get start"], ["../state"], ["https://example.com"],
                     [None], [True], [0], [["state"]], [{"word": "state"}], [b"state"], [Text("state")], ("state",), {"0": "state"}, "state", None, 1):
            with self.subTest(args=args):
                self.assertRaises(PermissionError, self.call, "hub_update", args)
        for name in ("hub_updates", "hub_Update", "update", "updates", "hub_update "):
            self.assertRaises(PermissionError, self.call, name, ["state"])
        self.assertEqual(self.said, [])

    def test_a_fault_in_it_is_logged(self):
        self.h.updates.do = mock.Mock(side_effect=RuntimeError("made up"))
        self.assertEqual(self.call("hub_update", ["state"]), {"ok": False})
        self.assertIn("made up", (self.h.data / "app.log").read_text(encoding="utf-8"))

    def test_the_page_knows_that_there_is_one(self):
        self.assertIn('"updates": true', self.h.page())


class End(Base):
    """The window has closed."""

    def ended(self, fails=False):
        """run() with a window that closes at once. What happened, in order."""
        did = []
        hub = self.hub(hidden=True, updates=lambda hub: Recorder(did))
        close, free = hub.updates.close, hw._k.CloseHandle

        def closing(seconds):
            close(seconds)
            if fails:
                raise RuntimeError("made up")
        hub.updates.close = closing
        hub.show_window = lambda *a, **kw: did.append("window")
        with mock.patch.object(hw, "_k", mock.Mock(wraps=hw._k)) as k, mock.patch.object(hub.control, "finish", lambda: did.append("finish")):
            k.CloseHandle = lambda h: (did.append("free"), free(h))[1]
            self.assertRaises(RuntimeError, hub.run) if fails else self.assertEqual(hub.run(), 0)
        self.assertEqual((hub.mutex, hub.profile_lock), (None, None))
        return did

    def test_a_download_ends_before_the_next_hub_may_start(self):
        self.assertEqual(self.ended(), ["window", ("close", hw.UPDATE_STOP), "free", "free", "finish"])

    def test_the_way_is_free_also_when_that_fails(self):
        self.assertEqual(self.ended(fails=True), ["window", ("close", hw.UPDATE_STOP), "free", "free"])

    def test_a_second_start_waits_for_it_too(self):
        now = [1000.0]
        for updates, want in ((None, hw.FREE_WAIT), (lambda hub: Recorder(), hw.FREE_WAIT + hw.UPDATE_STOP)):
            hub, t0 = self.hub(hidden=True, updates=updates), now[0]
            held = hw._k.CreateMutexW(None, False, "Local\\" + hub.app_id)
            try:
                with mock.patch.object(hw, "time", mock.Mock(wraps=time, time=lambda: now[0], sleep=lambda s: now.__setitem__(0, now[0] + s))):
                    self.assertFalse(hub.first())
            finally:
                hw._k.CloseHandle(held)
            self.assertTrue(want <= now[0] - t0 < want + 1, (want, now[0] - t0))

    def test_no_thread_of_it_holds_up_the_end(self):
        """A checked installer that is just being started stays held until the program ends, so nothing may wait for it."""
        code = ("import sys, tempfile, threading, time; sys.path.insert(0, sys.argv[1]); from hub.updates import Updates; from pathlib import Path\n"
                "t = Path(sys.argv[2]); u = Updates(t, t, t / 'kept')\n"
                "u.kind, u.looker = 'starting', threading.Timer(60, print); u.looker.daemon = True; u.looker.start(); u._start_work(lambda: time.sleep(60))\n"
                "print(time.time()); u.close(); print(u.kind)")
        r = subprocess.run([sys.executable, "-B", "-c", code, str(ROOT), str(self.b.root)], capture_output=True, text=True, timeout=50, creationflags=NO_WINDOW)
        now, (began, kind) = time.time(), r.stdout.split()
        self.assertEqual((r.returncode, kind, r.stderr), (0, "starting", ""))
        self.assertLess(now - float(began), 10)  # from the end's beginning on: starting Python is not what is measured


class Start(unittest.TestCase):
    """Overarch.pyw, with a made-up hub in a made-up folder."""
    HUB = "print('the hub is loaded')\ndef main():\n    print('the hub runs')\n"
    BROKEN = "raise RuntimeError('made up')\n"

    def setUp(self):
        self.top = Path(tempfile.mkdtemp(prefix="hubtest-"))
        self.addCleanup(shutil.rmtree, self.top, True)
        self.mine = self.top / "overarch"
        (self.mine / "hub").mkdir(parents=True)
        shutil.copy(ROOT / "Overarch.pyw", self.mine)
        for f in ("update_start.py", "update_trust.py", "update_link.py"):
            shutil.copy(ROOT / "hub" / f, self.mine / "hub")
        self.mutex = f"OverarchHooksTest{os.getpid()}"  # never the real one: it would keep the real Overarch waiting

    def unfinished(self):
        f = self.top / "Setup files" / "installed.json"
        f.parent.mkdir(exist_ok=True)
        f.write_text('{"apps": {}, "unfinished": {"version": "9.9.9", "since": "2026-12-31 10:00:00"}}')

    def run_it(self, hub=HUB, wait=0.6):
        """What Overarch.pyw does, in order, as lines."""
        (self.mine / "hub" / "window.py").write_text(hub)
        (self.mine / "go.py").write_text(
            "import runpy, sys, types\n"
            f"sys.path[:0] = ['.', {str(ROOT / 'tests')!r}]\n"
            "import no_box\n"
            "try:\n"
            "    from hub import update_start as s\n"
            "    d = s.may_start.__defaults__\n"
            "    assert d == (None, s.box, s.WAIT)\n"
            f"    s.may_start.__defaults__ = (types.SimpleNamespace(MUTEX={self.mutex!r}), lambda text: print('small box: ' + text), {wait})\n"
            "except (ImportError, SyntaxError):\n"
            "    print('that file is damaged')\n"
            "runpy.run_path('Overarch.pyw')\n")
        r = subprocess.run([sys.executable, "-B", "go.py"], cwd=self.mine, capture_output=True, text=True, timeout=60, creationflags=NO_WINDOW)
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        return r.stdout.splitlines()

    def at_work(self):
        m = hw._k.CreateMutexW(None, False, self.mutex)
        self.addCleanup(hw._k.CloseHandle, m)

    def test_as_usual(self):
        self.assertEqual(self.run_it(), ["the hub is loaded", "the hub runs"])
        self.at_work()  # an installer that has changed nothing yet
        self.assertEqual(self.run_it(), ["the hub is loaded", "the hub runs"])
        self.assertFalse((self.mine / "data").exists())

    def test_nothing_is_loaded_while_the_installer_replaces_files(self):
        self.unfinished()
        self.at_work()
        self.assertEqual(self.run_it(), ["small box: " + update_start.AT_WORK])

    def test_a_leftover_without_an_installer_starts(self):
        self.unfinished()
        self.assertEqual(self.run_it(), ["the hub is loaded", "the hub runs"])

    def test_the_error_box_names_the_update_that_was_cut_short(self):
        self.assertEqual(self.run_it(self.BROKEN), [f"box: Overarch could not start.||Details: {self.mine / 'data' / 'app.log'}"])
        self.unfinished()
        said = self.run_it(self.BROKEN)
        self.assertEqual(len(said), 1)
        self.assertRegex(said[0], rf"^box: Overarch could not start\.\|\|({re.escape(update_start.BY_HAND)}|{re.escape(update_start.ON_DESKTOP)})\|\|Details: ")

    def test_the_check_itself_is_damaged(self):
        self.unfinished()
        for text in ("def may_start(", "", None):
            f = self.mine / "hub" / "update_start.py"
            f.write_text(text) if text is not None else f.unlink()
            if text == "":  # it is there but empty, as after a power cut
                (self.mine / "hub" / "update_start.py").write_text("WAIT = box = None\ndef may_start(a=None, b=box, c=WAIT): raise RuntimeError('made up too')\n")
            said = self.run_it()
            self.assertEqual(said[-2:], ["the hub is loaded", "the hub runs"], text)
            log = self.mine / "data" / "app.log"
            self.assertIn("[launcher]", log.read_text(encoding="utf-8"))
            self.assertRegex(self.run_it(self.BROKEN)[-1], r"^box: Overarch could not start\.\|\|Details: ")
            log.unlink()

    def test_the_real_hub_opens_when_a_half_update_damaged_either_file(self):
        """Everything of Overarch is real here but the window: run() says that it would open now, or fails."""
        shutil.rmtree(self.mine / "hub")
        for part in ("hub", "link"):
            shutil.copytree(ROOT / part, self.mine / part, ignore=shutil.ignore_patterns("__pycache__"))
        trust = self.mine / "hub" / "update_trust.py"  # never the real name: a real installer may be at work on this PC
        trust.write_text(re.sub(r'(?m)^MUTEX = ".*"$', f'MUTEX = "{self.mutex}"', trust.read_text(encoding="utf-8")), encoding="utf-8")
        self.assertIn(self.mutex, trust.read_text(encoding="utf-8"))
        (self.mine / "icon").mkdir()
        (self.mine / "apps.json").write_text('{"hub": {"name": "Overarch", "app_id": "OverarchHub.SelfTest"}, "apps": []}')
        (self.mine / "go.py").write_text(
            "import runpy, sys\n"
            f"sys.path[:0] = ['.', {str(ROOT / 'tests')!r}]\n"
            "import no_box\n"
            "def run(hub):\n"
            "    if sys.argv[1:]:\n"
            "        raise RuntimeError('made up')\n"
            "    print('the hub runs, notice:', hub.updates)\n"
            "try:\n"
            "    import hub.window as w\n"
            "    w.Hub.run = run\n"
            "except Exception as e:\n"
            "    print('hub/window.py fails:', e)\n"
            "runpy.run_path('Overarch.pyw')\n")
        self.unfinished()
        env = {k: v for k, v in os.environ.items() if k != "OVERARCH_HUB_CHECK"}
        log = self.mine / "data" / "app.log"

        def go(*args):
            r = subprocess.run([sys.executable, "-B", "go.py", *args], cwd=self.mine, env=env, capture_output=True, text=True, timeout=60, creationflags=NO_WINDOW)
            self.assertEqual((r.returncode, r.stderr), (0, ""))
            return r.stdout.splitlines()
        self.assertEqual(go(), ["the hub runs, notice: None"])
        whole = log.read_text(encoding="utf-8") if log.exists() else ""
        self.assertNotIn("Traceback", whole)
        for name in ("update_start.py", "update_trust.py"):
            f = self.mine / "hub" / name
            good = f.read_bytes()
            for damage in (good[:len(good) // 2] + b"\n(", b"", b"\0" * len(good), None):
                with self.subTest(name, damage=damage if damage is None else len(damage)):
                    log.unlink(missing_ok=True)
                    f.unlink(missing_ok=True) if damage is None else f.write_bytes(damage)
                    self.assertEqual(go(), ["the hub runs, notice: None"])
                    said = log.read_text(encoding="utf-8")
                    self.assertIn("Traceback", said)
                    self.assertIn(f.stem, said)
                    # and its box comes too, with the line about the update as long as the file that knows it is whole
                    box, = go("fails")
                    hint = rf"({re.escape(update_start.BY_HAND)}|{re.escape(update_start.ON_DESKTOP)})\|\|" if name == "update_trust.py" else ""
                    self.assertRegex(box, rf"^box: Overarch could not open its window\.\|\|{hint}RuntimeError: made up\|\|Details: ")
            f.write_bytes(good)

    def test_the_box_of_a_hub_that_opens_no_window(self):
        for line in ("", update_start.BY_HAND):
            with (mock.patch.object(hw, "Hub", side_effect=RuntimeError("made up")), mock.patch.object(hw, "message_box") as box,
                  mock.patch.object(update_start, "error_line", return_value=line) as ask):
                self.assertEqual(hw.main(), 1)
            ask.assert_called_once_with(ROOT.parent)
            self.assertEqual(box.call_args[0][0].split("\n\n")[:-1], ["Overarch could not open its window.", *([line] if line else []), "RuntimeError: made up"])


class NotForClaude(unittest.TestCase):
    """Claude's link gets no tool for updates: nobody but the person starts one, or switches the looking off."""
    ABOUT = re.compile(r"hub_update|update_(?:start|file|link|trust|notice|folder)|Overarch update|update\.json|hub\.updates|from hub import[^\n]*\bupdates\b|\bUpdates\(", re.I)

    def test_no_tool_and_no_action(self):
        code = ("import json, sys; sys.path.insert(0, sys.argv[1]); from pathlib import Path; from link.tools import Tools\n"
                "t = Tools(Path(sys.argv[1]), project=sys.argv[2]); out = {'top': t.listed(), 'own': [[x.name, x.about, x.schema] for x in t.own('overarch')]}\n"
                "out['loaded'] = sorted(m for m in sys.modules if m.startswith('hub.update')); print(json.dumps(out))")
        t = tempfile.mkdtemp(prefix="hubtest-")
        self.addCleanup(shutil.rmtree, t, True)
        r = subprocess.run([sys.executable, "-B", "-X", "utf8", "-c", code, str(ROOT), t], capture_output=True, text=True, encoding="utf-8", timeout=60, creationflags=NO_WINDOW)
        self.assertEqual(r.returncode, 0, r.stderr)
        got = json.loads(r.stdout)
        self.assertEqual([x["name"] for x in got["top"]], ["apps", "open_app", "close_app", "app_tools", "read_app", "change_app"])
        self.assertGreater(len(got["own"]), 20)
        for name, about, schema in [(x["name"], x["description"], x["inputSchema"]) for x in got["top"]] + got["own"]:
            self.assertNotRegex(name, r"updat|upgrade|install")
            self.assertNotRegex(json.dumps([about, schema]), self.ABOUT, name)
        self.assertEqual(got["loaded"], [], "the link loads nothing of the notice")

    def test_its_code_does_not_know_the_notice(self):
        files = [f for f in (ROOT / "link").rglob("*") if f.suffix in (".py", ".mjs", ".md") and "__pycache__" not in f.parts]
        self.assertGreater(len(files), 100)
        for f in files:
            self.assertIsNone(self.ABOUT.search(f.read_text(encoding="utf-8")), f)


if __name__ == "__main__":
    unittest.main()
