"""The apps whose own code does the reading (Commons, Relay, Keystone, Airtime), each as a throwaway copy with made-up
content, and opening and closing with dummy apps whose windows nobody sees."""
import json
import os
import shutil
import subprocess
import sys
import time
import unittest
from pathlib import Path

from bench import LIVE, SKIP, World, put

NODE = shutil.which("node")
CONTENT, DRAFT = Path(r"D:\claude\content"), "2026-01-01_demo_v1_draft"
LINK_SECRET, SEED = "Ab3_" * 8, "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"
SESSION = "11111111-2222-4333-8444-555555555555"
MAKE = """
import { Boards } from %s;
import { newId } from %s;
const b = new Boards(process.argv[1]); await b.start();
const id = await b.create('Castle plans', [{ id: newId(), t: 'note', x: 0, y: 0, w: 200, h: 200, tx: 'dragon gate' },
  { id: newId(), t: 'note', x: 300, y: 0, w: 200, h: 200, tx: 'guests: http://192.168.1.5:4600/b/k3x9#' + process.argv[2] + ' my password is swordfish' }]);
console.log(id); process.exit(0);
"""


def files(d: Path):
    return {str(p.relative_to(d)): (p.stat().st_size, p.stat().st_mtime_ns) for p in d.rglob("*") if p.is_file()}


class RealTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        w = cls.w = World()
        c = w.app("commons")
        for part in ("host", "app", "node_modules"):
            shutil.copytree(LIVE["commons"] / part, c / part, ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy(LIVE["commons"] / "package.json", c)
        r = subprocess.run([NODE, "--input-type=module", "-e", MAKE % tuple(json.dumps((c / x).as_uri()) for x in ("host/boards.mjs", "app/page/shared/schema.js")), str(c / "data"), LINK_SECRET],
                           capture_output=True, text=True, timeout=60)
        cls.board = r.stdout.strip()
        cls.board_error = r.stderr
        put(c / "data/host.json", {"key": "HOSTKEY"})
        rel = w.app("relay")
        shutil.copytree(LIVE["relay"] / "src", rel / "src", ignore=SKIP)
        shutil.copy(LIVE["relay"] / "package.json", rel)
        put(rel / "data/usage.json", {"version": 1, "accounts": {"account2": {"plan": "Max", "readAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "windows": [{"label": "Weekly", "percentUsed": 41, "resetsAt": "2099-01-01T00:00:00Z"}]}}})
        cls.home = w.root / "home"
        said = [("user", "Please fix the door. My key is sk-ant-api03-" + "A1b2" * 20), ("assistant", "The door is fixed."),
                ("user", f"Tether PIN 482913, my password is swordfish, the setup key is {SEED}")]
        put(cls.home / ".claude/projects/D--x" / f"{SESSION}.jsonl", "".join(json.dumps(
            {"type": t, "uuid": f"u{i}", "sessionId": SESSION, "timestamp": "2026-12-28T20:00:00Z", "cwd": "D:\\x",
             "message": {"role": t, "content": [{"type": "text", "text": x}]}}) + "\n" for i, (t, x) in enumerate(said)))
        k = w.app("keystone")
        shutil.copytree(LIVE["keystone"] / "tools", k / "tools", ignore=SKIP)
        shutil.copy(LIVE["keystone"] / "novel.py", k)
        for a in (["new-book", "red-tower", "--title", "Red Tower"], ["--book", "red-tower", "new-entity", "character", "mara", "Mara Venn"]):
            r = subprocess.run([sys.executable, "-B", str(k / "novel.py"), *a], cwd=k, capture_output=True, text=True, timeout=60)
            assert r.returncode == 0, r.stderr + r.stdout
        a = w.app("airtime")
        shutil.copytree(LIVE["airtime"] / "app", a / "app", ignore=SKIP)
        s = (a / "app/settings.py").read_text(encoding="utf-8")
        put(a / "app/settings.py", s.replace(r'CONTENT = Path(r"D:\claude\content")', 'CONTENT = ROOT / "content"'))
        for part in ("dashboard", "posting", "analytics", "trends"):  # the rules Airtime reads with; its .py files only, no data
            shutil.copytree(CONTENT / "tools" / part, a / "content/tools" / part, ignore=lambda d, names: [
                n for n in names if not n.endswith(".py") and not (Path(d) / n).is_dir()])
        put(a / f"content/saves/other/{DRAFT}/episode.json", {"id": DRAFT, "title": "The known draft"})
        put(a / f"content/exports/{DRAFT}.mp4", "video")
        w.app("easel", mode={"title": "Dummy"})
        w.app("tether", mode={"title": "Dummy", "refuse": True, "life": 60})
        cls.c = w.client({"USERPROFILE": str(cls.home), "LOCALAPPDATA": str(cls.home), "HUB_USAGE_ROOT": str(cls.home)})
        cls.c.hello()

    @classmethod
    def tearDownClass(cls):
        cls.c.end()
        cls.w.clean()

    ok = lambda self, *a, **k: self._is(False, *a, **k)
    no = lambda self, *a, **k: self._is(True, *a, **k)

    def _is(self, want, *a, **k):
        bad, text = self.c.tool(*a, **k)
        self.assertEqual(bad, want, text + "\n" + b"".join(self.c.err[-15:]).decode("utf-8", "replace"))
        return text

    def read(self, app, tool, **args):
        return self.ok("read_app", app=app, tool=tool, arguments=args)

    def test_commons(self):
        self.assertTrue(self.board, self.board_error)
        before = files(self.w.root / "commons/data")
        self.assertIn("Castle plans", self.read("commons", "boards"))
        self.assertIn("dragon", self.read("commons", "search", text="dragon"))
        t = self.read("commons", "board", board=self.board)
        self.assertIn("dragon gate", t)
        door = json.loads((self.w.root / "commons/data/boards" / self.board / "door.json").read_text(encoding="utf-8"))
        self.assertIn("guests:", t)
        self.assertNotIn(LINK_SECRET, self.read("commons", "search", text="guests"))
        for secret in [*door["links"].values(), "HOSTKEY", LINK_SECRET, "swordfish"]:
            self.assertNotIn(secret, t)
        self.no("read_app", app="commons", tool="board", arguments={"board": "zzzzzzzzzzzz"})
        self.assertEqual(before, files(self.w.root / "commons/data"))

    def test_relay(self):
        before = files(self.w.root / "relay")
        t = self.read("relay", "usage")
        self.assertIn("41 % used", t)
        t = self.read("relay", "messages", session=SESSION)
        self.assertIn("The door is fixed.", t)
        self.assertIn("Tether PIN [hidden]", t)
        for secret in ("A1b2A1b2", "482913", "swordfish", SEED):
            self.assertNotIn(secret, t)
        self.read("relay", "sessions")
        self.assertIn("No messages", self.read("relay", "messages", session=SESSION.replace("1", "9")))
        self.assertEqual(before, files(self.w.root / "relay"))

    def test_keystone(self):
        own = lambda: {k: v for k, v in files(self.w.root / "keystone").items() if ".cache" not in k}  # Keystone's own cache
        before = own()
        self.assertIn("red-tower", self.read("keystone", "books"))
        B = {"book": "red-tower"}
        for tool, more in (("status", {}), ("who", {}), ("threads", {"all": True}), ("secrets", {}), ("timeline", {}), ("lint", {"level": "info"}),
                           ("search", {"text": "--help", "where": "all", "limit": 5}), ("entity", {"entity": "mara", "short": True})):
            with self.subTest(tool):
                t = self.read("keystone", tool, **B, **more)
                self.assertNotIn("usage:", t)
        self.assertIn("Mara Venn", self.read("keystone", "who", **B))
        self.no("read_app", app="keystone", tool="status", arguments={"book": "other"})
        self.assertEqual(before, own())

    def test_airtime(self):
        t = self.read("airtime", "drafts")
        self.assertIn("1 drafts wait", t)
        self.assertIn(DRAFT, t)
        self.assertIn(DRAFT, self.read("airtime", "video", id=DRAFT))

    # even_over_studio: a real Studio may be open on this PC, and the stand-in apps show nothing (the refusal itself: test_base_link)
    def test_open_and_close(self):
        self.assertIn("is open", self.ok("open_app", app="easel", even_over_studio=True))
        self.assertIn("already", self.ok("open_app", app="easel", even_over_studio=True))
        self.assertIn("easel: Easel, open", self.ok("apps"))
        env = json.loads((self.w.root / "easel/env.json").read_text())
        self.assertEqual(Path(env["cwd"]), self.w.root / "easel")
        self.assertNotIn("CLAUDECODE", env["env"])  # started by Explorer, not by us
        self.assertIn("is closed", self.ok("close_app", app="easel"))
        self.assertIn("closed already", self.ok("close_app", app="easel"))

    def test_close_never_forces(self):
        self.ok("open_app", app="tether", even_over_studio=True)
        self.assertIn("still open", self.no("close_app", app="tether"))
        self.assertIn("tether: Tether, open", self.ok("apps"))
        put(self.w.root / "tether/answer", "yes")
        time.sleep(2)
        self.assertIn("tether: Tether, closed", self.ok("apps"))


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=1))
