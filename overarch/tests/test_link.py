"""Linking and unlinking in a throwaway home folder, with Claude Code's real command writing into that folder."""
import json
import os
import sys
import tempfile
import unittest
import shutil
from pathlib import Path

from bench import LINK, put

sys.path.insert(0, str(LINK.parent))
sys.dont_write_bytecode = True
from link.claude import BACKUP, BROKEN, DAMAGED, NO_CLAUDE, ODD, PARTLY, TAKEN, Link  # noqa: E402

EXE = os.environ.get("CLAUDE_CODE_EXECPATH", "")


class LinkTest(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp(prefix="ovlink-c-"))
        self.root = self.t / "Overarch & co"
        put(self.root / "link/server.py", "")
        self.home = self.t / "home"
        self.home.mkdir()
        self.desk = self.home / "Roaming/Claude/claude_desktop_config.json"
        self.code = self.home / ".claude.json"

    def tearDown(self):
        shutil.rmtree(self.t, ignore_errors=True)

    def link(self, code=False, root=None):
        env = {k: v for k, v in os.environ.items() if k.upper() in ("SYSTEMROOT", "COMSPEC", "TEMP", "TMP", "SYSTEMDRIVE", "PATHEXT")}
        env |= {"USERPROFILE": str(self.home), "HOME": str(self.home), "APPDATA": str(self.home / "Roaming"), "LOCALAPPDATA": str(self.home / "Local"),
                "CLAUDE_CONFIG_DIR": str(self.home), "PATH": str(Path(EXE).parent) if code else ""}
        return Link(root or self.root, sys.executable, env)

    def test_no_claude(self):
        l = self.link()
        self.assertEqual(l.state()["claude"], False)
        self.assertEqual(l.link()["text"], NO_CLAUDE)
        self.assertEqual(list(self.home.iterdir()), [])

    def test_desktop(self):
        old = {"mcpServers": {"obsidian": {"command": "x", "args": ["ü"]}}, "preferences": {"b": 1.50, "a": [1, None]}}
        put(self.desk, old)
        before = self.desk.read_bytes()
        l = self.link()
        r = l.link()
        self.assertTrue(r["ok"], r)
        d = json.loads(self.desk.read_bytes())
        self.assertEqual(d["mcpServers"].pop("overarch"), {"command": sys.executable, "args": ["-E", str(self.root / "link/server.py")]})
        self.assertEqual(d, old)
        self.assertEqual(self.desk.with_name(self.desk.name + BACKUP).read_bytes(), before)
        now = self.desk.read_bytes()
        self.assertTrue(l.link()["ok"])
        self.assertEqual(self.desk.read_bytes(), now)
        r = l.unlink()
        self.assertTrue(r["ok"], r)
        self.assertEqual(json.loads(self.desk.read_bytes()), old)
        self.assertEqual({p.name for p in self.desk.parent.iterdir()}, {self.desk.name, self.desk.name + BACKUP})

    def test_somebody_elses(self):
        put(self.desk, {"mcpServers": {"overarch": {"command": "other", "args": ["--x"]}}})
        before = self.desk.read_bytes()
        r = self.link().link()
        self.assertEqual((r["ok"], r["linked"]), (False, False))
        self.assertIn(TAKEN, r["text"])
        self.link().unlink()
        self.assertEqual(self.desk.read_bytes(), before)

    def test_moved(self):
        put(self.desk, {"mcpServers": {"overarch": {"command": "py", "args": [str(self.t / "gone/link/server.py")]}}})
        self.assertTrue(self.link().link()["ok"])
        other = self.t / "second"
        put(other / "link/server.py", "")
        self.assertIn(TAKEN, self.link(root=other).link()["text"])  # a second copy doesn't take over a working one

    def test_damaged(self):
        for bad in ("{not json", "[]", '{"mcpServers": []}', '{"a":1,"a":2}'):
            put(self.desk, bad)
            r = self.link().link()
            self.assertFalse(r["ok"])
            self.assertIn(DAMAGED, r["text"])
            self.assertEqual(self.desk.read_text(encoding="utf-8"), bad)

    def test_odd_values(self):
        put(self.desk, '{"n": 1e999}')
        r = self.link().link()
        self.assertEqual((r["ok"], r["linked"]), (False, False))
        self.assertIn(ODD, r["text"])
        self.assertEqual(self.desk.read_text(encoding="utf-8"), '{"n": 1e999}')
        for word in ("NaN", "Infinity"):  # Claude can't read these either
            put(self.desk, f'{{"n": {word}}}')
            self.assertIn(DAMAGED, self.link().link()["text"])
        put(self.desk, r'{"half": "\ud83d", "name": "ü"}')
        l = self.link()
        self.assertTrue(l.link()["ok"])
        self.assertIn("\\ud83d", self.desk.read_bytes().decode("utf-8"))
        self.assertTrue(l.state()["linked"] and not l.state()["part"])
        self.assertTrue(l.unlink()["ok"])
        self.assertEqual(json.loads(self.desk.read_bytes()), {"half": "\ud83d", "name": "ü", "mcpServers": {}})

    def test_unlink_says_when_it_could_not_look(self):
        put(self.desk, "{not json")
        r = self.link().unlink()
        self.assertEqual((r["ok"], DAMAGED in r["text"]), (False, True), r)

    def test_connected_only_when_whole(self):
        second = self.home / "Local/Claude-Data/claude_two/claude_desktop_config.json"
        put(self.desk, {})
        put(second, {})
        l = self.link()
        l.link()
        full = json.loads(second.read_bytes())
        self.assertEqual((l.state()["linked"], l.state()["part"], l.state()["note"]), (True, False, ""))
        ours = full["mcpServers"]["overarch"]
        for change in ({}, {"overarch": {**ours, "disabled": True}}, {"overarch": {**ours, "env": {"PYTHONPATH": "x"}}},
                       {"overarch": {**ours, "command": "other.exe"}}, {"overarch": {**ours, "args": ours["args"][1:]}}):
            with self.subTest(change=change):
                put(second, {"mcpServers": change})
                s = l.state()
                self.assertTrue(s["linked"] and s["part"] and s["note"].startswith(PARTLY), s)
                r = l.link()
                self.assertEqual((r["ok"], r["part"], json.loads(second.read_bytes())), (True, False, full), r)
        put(second, {"mcpServers": {"overarch": {**ours, "disabled": True}}})
        self.assertFalse(l.unlink()["linked"])
        l.link()
        (self.root / "link/server.py").unlink()
        self.assertTrue(l.state()["part"] and BROKEN in l.state()["note"])
        self.assertTrue(l.unlink()["ok"])

    def test_claude_code_is_gone(self):
        ours = {"type": "stdio", "command": sys.executable, "args": ["-E", str(self.root / "link/server.py")], "env": {}}
        put(self.code, {"mcpServers": {"overarch": ours, "x": {"command": "x"}}, "n": 7})
        l = self.link()
        s = l.state()
        self.assertEqual((s["claude"], s["linked"], s["part"]), (False, True, True))
        r = l.unlink()
        self.assertEqual((r["ok"], r["linked"]), (True, False), r)
        self.assertEqual(json.loads(self.code.read_bytes()), {"mcpServers": {"x": {"command": "x"}}, "n": 7})

    def test_the_copy_is_without_our_entry(self):
        put(self.desk, {"first": 1})
        l = self.link()
        l.link()
        copy = self.desk.with_name(self.desk.name + BACKUP)
        l.unlink()
        self.assertEqual(json.loads(copy.read_bytes()), {"first": 1})
        put(self.desk, {"later": 2})
        l.link()
        self.assertEqual(json.loads(copy.read_bytes()), {"later": 2})

    @unittest.skipUnless(EXE, "Claude Code is not here")
    def test_only_one_of_two(self):
        put(self.desk, "{not json")
        r = self.link(code=True).link()
        self.assertEqual((r["ok"], r["linked"], r["part"]), (True, True, True), r)
        self.assertTrue(r["text"].startswith("Connected, but not everywhere.") and DAMAGED in r["text"], r)

    @unittest.skipUnless(EXE, "Claude Code is not here")
    def test_code(self):
        real = Path(os.environ["USERPROFILE"]) / ".claude.json"
        had = "overarch" in json.loads(real.read_text(encoding="utf-8")).get("mcpServers", {})
        put(self.code, {"mcpServers": {"emboss": {"type": "stdio", "command": "node", "args": ["mcp.mjs"], "env": {}}}, "numStartups": 7})
        l = self.link(code=True)
        r = l.link()
        self.assertTrue(r["ok"] and r["code"], r)
        d = json.loads(self.code.read_text(encoding="utf-8"))
        self.assertEqual((d["mcpServers"]["overarch"]["command"], d["mcpServers"]["overarch"]["args"]), (sys.executable, ["-E", str(self.root / "link/server.py")]))
        self.assertEqual((d["mcpServers"]["emboss"]["args"], d["numStartups"]), (["mcp.mjs"], 7))
        r = l.unlink()
        self.assertTrue(r["ok"] and not r["linked"], r)
        self.assertEqual(list(json.loads(self.code.read_text(encoding="utf-8"))["mcpServers"]), ["emboss"])
        self.assertEqual("overarch" in json.loads(real.read_text(encoding="utf-8")).get("mcpServers", {}), had)


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=1))
