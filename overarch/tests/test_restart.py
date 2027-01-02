"""Restarting Claude and proving the link, with made-up Claude apps only (tests/fake_claude) in a throwaway home. The
person's own Claude can't be reached: restart.Apps sees only apps inside the folder of the test (test_blind).
OVERARCH_FAKE_AT: a folder on the drive of the window program, so the fake is made of hard links and not of copies."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from bench import CODE, SKIP, put

sys.path.insert(0, str(CODE))
sys.dont_write_bytecode = True
from hub import linking, winapi  # noqa: E402
from hub.window import Hub  # noqa: E402
from link import restart, seen  # noqa: E402
from link.claude import DAMAGED, Link  # noqa: E402

EXE = os.environ.get("CLAUDE_CODE_EXECPATH", "")
RUNTIME = Path(os.environ.get("OVERARCH_SHELL") or "D:/claude/overarch/shell/runtime")


def make(to: Path) -> Path:
    at = to / "WindowsApps/Claude_1.0.0.0_x64__fake/app"
    for f in RUNTIME.rglob("*"):
        rel = f.relative_to(RUNTIME)
        if f.is_dir() or rel.parts[0] == "resources":
            continue
        out = at / ("claude.exe" if str(rel) == "electron.exe" else rel)
        out.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(f, out)
        except OSError:  # another drive
            shutil.copy2(f, out)
    shutil.copytree(CODE / "tests" / "fake_claude", at / "resources" / "app")
    return at / "claude.exe"


def wait(what, limit=40):
    end = time.time() + limit
    while time.time() < end:
        if what():
            return True
        time.sleep(0.1)
    return False


class Store:
    _read, _write = Hub._read, Hub._write

    def __init__(self, data):
        self.data, self.lines = data, []

    def log(self, text):
        self.lines.append(text)


class Restart(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = Path(tempfile.mkdtemp(prefix="ovrestart-", dir=os.environ.get("OVERARCH_FAKE_AT")))
        cls.addClassCleanup(shutil.rmtree, cls.base, ignore_errors=True)
        cls.exe = make(cls.base)

    def setUp(self):
        self.t = Path(tempfile.mkdtemp(dir=self.base))
        self.root, self.home, self.diary = self.t / "over", self.t / "home", self.t / "diary.txt"
        for d in ("hub", "link"):
            shutil.copytree(CODE / d, self.root / d, ignore=SKIP)
        put(self.root / "version.json", {"version": "2.0.0"})
        put(self.root / "apps.json", {"hub": {"name": "Overarch"}, "apps": []})
        self.data = self.root / "data"
        self.env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("CLAUDE", "ELECTRON", "OVERARCH"))}
        self.env |= {"USERPROFILE": str(self.home), "HOME": str(self.home), "APPDATA": str(self.home / "Roaming"), "LOCALAPPDATA": str(self.home / "Local"),
                     "CLAUDE_CONFIG_DIR": str(self.home), "PATH": "", restart.WITHIN: str(self.base), "FAKE_LOG": str(self.diary)}
        self.home.mkdir()
        self.addCleanup(self.end)

    def end(self):
        """Only processes of the fake, found by their file in this test's folder."""
        for a in restart.Apps(self.env).running():
            assert a["exe"].lower().startswith(str(self.base).lower())
            if str(self.home).lower() in a["dir"].lower():
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(a["pid"])], capture_output=True)

    def account(self, n, *marks, settings="{}"):
        d = self.home / "Local" / f"Claude-Account{n}"
        put(d / "claude_desktop_config.json", settings)
        for m in marks:
            put(d / m, "")
        subprocess.Popen([str(self.exe), f"--user-data-dir={d}"], env=self.env)
        self.assertTrue(wait(lambda: f"claude-account{n} ready" in self.said()), self.said())
        return d

    def said(self):
        return self.diary.read_text(encoding="utf-8").lower() if self.diary.exists() else ""

    def pids(self):
        return {Path(a["dir"]).name.lower(): a["pid"] for a in restart.Apps(self.env).running() if str(self.home).lower() in a["dir"].lower()}

    def link(self):
        return Link(self.root, sys.executable, self.env)

    def go(self, stay=False, **waits):
        r = restart.Run(self.link(), self.data)
        real = r.apps.running
        r.apps.running = lambda: [a for a in real() if str(self.home).lower() in a["dir"].lower()]
        with mock.patch.multiple(restart, **{"CLOSE_WAIT": restart.CLOSE_WAIT, **waits}):
            return r.go(stay)

    def entry(self, d):
        return "overarch" in json.loads((d / "claude_desktop_config.json").read_text(encoding="utf-8")).get("mcpServers", {})


class Works(Restart):
    def test_two_apps_restart_and_answer(self):
        dirs = [self.account(2), self.account(3)]
        before = self.pids()
        r = self.go()
        after = self.pids()
        self.assertTrue(r["ok"] and r["tested"], r)
        self.assertIn("All 2 Claude apps opened the link", r["text"])
        self.assertEqual(set(after), {"claude-account2", "claude-account3"})
        self.assertFalse(set(before.values()) & set(after.values()))
        self.assertTrue(all(map(self.entry, dirs)))
        self.assertEqual(self.said().count(" quit"), 2)  # both left by themselves
        self.assertEqual({Path(k).name for k in seen.last(self.data)}, {"claude-account2", "claude-account3"})
        r = self.go()  # it is all there: nobody is restarted again
        self.assertTrue(r["tested"], r)
        self.assertEqual(self.pids(), after)

    def test_from_the_window_with_its_own_program(self):
        self.account(2)
        before, store = self.pids(), Store(self.data)
        self.data.mkdir()
        hub = linking.Linking(store, self.link)
        s = hub.do("ask")
        self.assertEqual((s["ask"], s["open"], s["tested"]), (True, 1, False), s)
        self.assertEqual(hub.do("link"), {"busy": True})
        self.assertEqual(hub.do("unlink"), {"busy": True})  # not while it runs
        self.assertTrue(hub.do("state")["busy"])
        steps, got = [], {}

        def done():
            h = hub.do("how")
            if h.get("step") != (steps or [None])[-1]:
                steps.append(h.get("step"))
            got.update(h)
            return h.get("step") == "done"
        self.assertTrue(wait(done, 90), steps)
        r = got["result"]
        self.assertTrue(r["ok"] and r["tested"], (r, (self.data / "link/restart.log").read_text()))
        self.assertIn("closing", steps)
        self.assertNotEqual(self.pids(), before)
        self.assertEqual((hub.do("how"), store._read(linking.FILE)["last"], store.lines), ({}, "linked", []))
        s = hub.do("state")
        self.assertTrue(s["tested"] and "last opened the link at" in s["said"], s)
        self.assertFalse(hub.do("unlink")["linked"])
        self.assertEqual(seen.last(self.data), {})

    def test_without_a_restart(self):
        d = self.account(2)
        before = self.pids()
        r = self.go(stay=True)
        self.assertEqual((r["ok"], r["tested"], self.pids(), self.entry(d)), (True, False, before, True), r)
        self.assertIn("after a restart", r["text"])


    def test_open_code_sessions_are_counted(self):
        exe = self.base / "claude-code" / "claude.exe"
        exe.parent.mkdir()
        shutil.copy(Path(os.environ["SystemRoot"]) / "System32/cmd.exe", exe)
        put(self.home / "Local/Claude-Account2/session", str(exe))
        self.account(2)
        self.account(3)
        apps = [a for a in restart.Apps(self.env).running() if str(self.home).lower() in a["dir"].lower()]
        self.assertTrue(wait(lambda: restart.Apps.sessions(apps) == 1, 10))
        self.assertEqual(restart.Apps.sessions([a for a in apps if a["app"].endswith("claude-account3")]), 0)
        self.assertEqual(restart.Apps.sessions([]), 0)


class Trouble(Restart):
    def test_one_that_does_not_quit_is_left_open(self):
        self.account(2, "stubborn")
        before = self.pids()
        r = self.go(CLOSE_WAIT=4)
        self.assertEqual((r["ok"], r["tested"], self.pids()), (True, False, before), r)
        self.assertIn("did not close by itself", r["text"])

    def test_one_that_never_opens_the_link(self):
        self.account(2, "deaf")
        r = self.go(ANSWER_WAIT=6)
        self.assertEqual((r["ok"], r["tested"], len(self.pids())), (True, False, 1), r)
        self.assertIn("not opened the link yet", r["text"])

    def test_a_fault_while_linking_still_opens_claude_again(self):
        self.account(2)
        before = self.pids()
        with mock.patch.object(Link, "link", side_effect=RuntimeError("bang")):
            self.assertRaises(RuntimeError, self.go)
        self.assertTrue(wait(lambda: self.pids() and self.pids() != before), self.pids())

    def test_damaged_settings_restart_nothing(self):
        self.account(2, settings="{not json")
        before = self.pids()
        r = self.go()
        self.assertEqual((r["ok"], self.pids()), (False, before), r)
        self.assertIn(DAMAGED, r["text"])
        self.assertIn(r"Claude-Account2\claude_desktop_config.json", r["text"])  # which one it is

    def test_the_helper_dies(self):
        self.data.mkdir()
        store = Store(self.data)
        hub = linking.Linking(store, self.link)
        with mock.patch.object(Link, "start", lambda *_: subprocess.Popen([sys.executable, "-c", "raise SystemExit(3)"])):
            hub.do("link")
        got = []
        self.assertTrue(wait(lambda: got.append(hub.do("how")) or got[-1].get("step") == "done", 20))
        self.assertEqual((got[-1]["result"]["ok"], got[-1]["result"]["text"], store._read(linking.FILE)["last"]), (False, linking.ENDED, "failed"))


class Slow(Restart):
    def test_one_that_quits_late_is_opened_again(self):
        self.account(2, "slow")
        before = self.pids()
        r = self.go(CLOSE_WAIT=1)
        self.assertTrue(r["tested"] and self.pids() and self.pids() != before, r)

    def test_late_and_a_fault_while_linking(self):
        self.account(2, "slow")
        before = self.pids()
        with mock.patch.object(Link, "link", side_effect=RuntimeError("bang")):
            self.assertRaises(RuntimeError, self.go, CLOSE_WAIT=1)
        self.assertTrue(wait(lambda: self.pids() and self.pids() != before), self.pids())

    def test_steps_that_cannot_be_written(self):
        self.account(2)
        before = self.pids()
        with mock.patch.object(restart.Run, "say", side_effect=OSError("disk full")):
            r = self.go()
        self.assertTrue(r["tested"] and self.pids() != before, r)

    def test_one_that_does_not_come_back(self):
        self.account(2)
        with mock.patch.object(restart.Apps, "open"):
            r = self.go(ANSWER_WAIT=3)
        self.assertEqual((r["ok"], r["tested"]), (True, False))
        self.assertIn("could not be opened again", r["text"])

    def test_two_helpers_wait_for_each_other(self):
        # The first keeps its place until its input closes, so a busy PC can't end it before the second has asked.
        code = "import sys;sys.path.insert(0,sys.argv[1]);from pathlib import Path;from link import restart;h=restart.alone(Path(sys.argv[2]),float(sys.argv[3]));print('in',flush=True);sys.stdin.read()"
        line = lambda limit: [sys.executable, "-B", "-c", code, str(CODE), str(self.data), limit]
        second = lambda: subprocess.run(line("0.5"), capture_output=True, text=True, stdin=subprocess.DEVNULL)
        with subprocess.Popen(line("9"), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as one:
            self.assertEqual(one.stdout.readline().strip(), "in")
            late = second()
            self.assertIsNone(one.poll())
            self.assertNotEqual(late.returncode, 0)
            self.assertNotIn("in", late.stdout.split())
        r = second()
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "in"), r.stderr)


class Files(Restart):
    def test_a_helper_that_cannot_get_free_restarts_nothing(self):
        lines = []

        def popen(line, **kw):
            lines.append(line)
            if len(lines) % 2:
                raise PermissionError
        for within in (None, "x"):
            env = {k: v for k, v in self.env.items() if k != restart.WITHIN} | ({restart.WITHIN: within} if within else {})
            with mock.patch("link.claude.subprocess.Popen", popen):
                Link(self.root, sys.executable, env).start(self.data, False)
        self.assertEqual(["--stay" in lines[1], "--stay" in lines[3]], [True, False])

    def test_a_damaged_note(self):
        put(seen.folder(self.data) / "a.json", "")
        put(seen.folder(self.data) / "b.json", {"app": "code", "at": 5})
        self.assertEqual(seen.last(self.data), {"code": 5.0})

    def test_an_answer_from_before_the_app_was_started(self):
        put(seen.folder(self.data) / "a.json", {"app": "store:main", "at": 100})
        put(self.home / "Roaming/Claude/claude_desktop_config.json", {})
        self.link().link()
        hub = linking.Linking(Store(self.data), self.link)
        for born, tested in ((50, True), (150, False)):
            with mock.patch.object(restart.Apps, "running", lambda _: [{"app": "store:main", "born": born, "pid": 0, "exe": "", "dir": ""}]):
                self.assertEqual(hub.do("state")["tested"], tested)

    def test_settings_without_a_private_copy_stay_whole(self):
        usual = self.home / "Roaming/Claude"
        private = self.home / "Local/Packages/Claude_x/LocalCache/Roaming/Claude"
        put(usual / "claude_desktop_config.json", {"mcpServers": {"mine": {"command": "x"}}})
        put(private / "config.json", {})
        self.assertTrue(self.link().link()["ok"])
        self.assertFalse((private / "claude_desktop_config.json").exists())  # it would hide the person's other links
        self.assertEqual(set(json.loads((usual / "claude_desktop_config.json").read_text())["mcpServers"]), {"mine", "overarch"})

    def test_both_builds_keep_the_link(self):
        usual = self.home / "Roaming/Claude"
        private = self.home / "Local/Packages/Claude_x/LocalCache/Roaming/Claude"
        put(self.home / "Local/AnthropicClaude/claude.exe", "")
        for d in (usual, private):
            put(d / "claude_desktop_config.json", {})
        for _ in range(2):
            self.assertTrue(self.link().link()["ok"])
            self.assertTrue(self.entry(usual) and self.entry(private))

    def test_linked_twice_by_a_program_that_claude_started(self):
        """There the usual path and the private one are one file. A hard link stands for that."""
        usual, private = self.home / "Local/Claude-Account2", self.home / "Local/Packages/Claude_x/LocalCache/Local/Claude-Account2"
        put(private / "claude_desktop_config.json", {})
        self.assertTrue(self.link().link()["ok"])
        usual.mkdir(parents=True)
        os.link(private / "claude_desktop_config.json", usual / "claude_desktop_config.json")
        self.assertEqual(self.link().left_over(), [])
        self.assertTrue(self.link().link()["ok"] and self.entry(private))

    def test_blind(self):
        """A throwaway home without the test's folder: nothing is seen, whatever Claude the person has open."""
        env = {k: v for k, v in self.env.items() if k != restart.WITHIN}
        self.assertEqual(restart.Apps(env).running(), [])
        self.assertEqual(restart.Apps({}).running(), [])
        for a in restart.Apps(self.env).running():
            self.assertTrue(a["exe"].lower().startswith(str(self.base).lower()))

    def test_the_private_copy_is_the_one_that_counts(self):
        ours = {"command": sys.executable, "args": ["-E", str(self.root / "link" / "server.py")]}
        stale = self.home / "Local/Claude-Account2"
        real = self.home / "Local/Packages/Claude_x/LocalCache/Local/Claude-Account2"
        put(stale / "claude_desktop_config.json", {"mcpServers": {"overarch": ours, "x": {}}})  # as 1.9.0 left it
        put(real / "claude_desktop_config.json", {"theme": "dark"})
        l = self.link()
        self.assertEqual(l.desktops(), [real])
        self.assertFalse(l.state()["linked"])
        self.assertTrue(l.link()["ok"])
        self.assertTrue(self.entry(real) and not self.entry(stale))
        l.more = [str(stale)]  # the app names it by the usual path
        self.assertEqual(l.desktops(), [real])
        self.assertTrue(l.unlink()["ok"] and not self.entry(real))
        self.assertEqual(json.loads((stale / "claude_desktop_config.json").read_text()), {"mcpServers": {"x": {}}})

    def test_a_folder_somewhere_else(self):
        d = self.home / "my claude"
        put(d / "claude_desktop_config.json", {})
        l = self.link()
        l.more = [str(d)]
        self.assertTrue(l.link()["ok"] and self.entry(d))

    def test_words(self):
        noon = time.mktime((2026, 3, 4, 12, 5, 0, 0, 0, -1))
        self.assertTrue(restart.clock(noon).endswith("Mar 4, 12:05 PM"), restart.clock(noon))
        self.assertTrue(restart.clock(noon - 12 * 3600).endswith("12:05 AM"))
        store, other = r"C:\Program Files\WindowsApps\Claude_1_x64__p\app\claude.exe", r"C:\u\AnthropicClaude\app-1\claude.exe"
        self.assertEqual((seen.key(store, ""), seen.key(other, ""), seen.key(store, "C:/x/Account2/")), ("store:main", "installer:main", r"store:c:\x\account2"))
        text = self.link().prompt()
        self.assertIn(str(self.root / "link" / "claude.py"), text)

    def test_the_prompt_works_as_written(self):
        """Its commands, taken out of the text and run in PowerShell, with a folder name that needs quoting."""
        odd = self.t / "it's & O\u2019Brien"
        shutil.copytree(self.root, odd)
        put(self.home / "Roaming/Claude/claude_desktop_config.json", {})
        lines = [x[x.index("& '"):] for x in Link(odd, sys.executable, self.env).prompt().splitlines() if "& '" in x]
        self.assertEqual(len(lines), 3)
        for x in lines:
            r = subprocess.run([r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe", "-NoProfile", "-Command", x], capture_output=True, text=True, env=self.env, timeout=60)
            got = json.loads(r.stdout or "{}")
            if x.endswith("--check"):
                self.assertIn("apps", got, r)
            else:
                self.assertEqual(got.get("linked"), x.endswith(" link"), (x, r))

    @unittest.skipUnless(EXE, "Claude Code is not here")
    def test_claude_code_really_opens_it(self):
        self.env["PATH"] = str(Path(EXE).parent)
        put(self.home / ".claude.json", {})
        r = self.go()
        self.assertTrue(r["ok"] and r["tested"], r)
        self.assertEqual(set(seen.last(self.data)), {"code"})


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=1))
