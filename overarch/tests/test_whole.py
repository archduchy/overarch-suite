"""An answer of Emboss or Armature that is too long: cut for the session, whole in a file. Made-up answers in a temp folder.
python tests/test_whole.py"""
import os
import re
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True
from link import folders, whole  # noqa: E402
from link.safe import ANSWER_CAP, HIDDEN, obj  # noqa: E402
from link.tool import Tool  # noqa: E402
from link.tools import Tools  # noqa: E402

KEY = "sk-" + "a1B2" * 8
LONG = "\n".join(f"line {n} ü" for n in range(6000)) + f"\nthe key {KEY} was here\n" + "\n".join(f"end {n}" for n in range(400))


class Fake:
    """Stands in for the connection to the app."""
    said = LONG

    def listed(self, app):
        return []

    def call(self, app, name, args, may_change, cancel):
        return [{"type": "text", "text": self.said}], False


class Whole(unittest.TestCase):
    def setUp(self):
        self.t = Path(os.path.realpath(tempfile.mkdtemp(prefix="ovwhole-")))
        self.addCleanup(shutil.rmtree, self.t, True)
        (self.t / "work").mkdir()
        self.fake = Fake()
        self.tools = Tools(ROOT, emboss=self.fake, armature=self.fake, project=str(self.t / "work"), way="cli")
        folders.begin(self.t / "over", self.t / "work", guarded=([], []))
        apps = [SimpleNamespace(id=i, name=i.title(), missing=lambda: "", folder=self.t) for i in ("emboss", "armature", "easel")]
        self.tools.reg = SimpleNamespace(apps=apps, get=lambda i: next((a for a in apps if a.id == i), None), refresh=lambda: None)
        self.tools._own = {"emboss": [], "armature": [], "easel": [Tool("much", "x", obj(), lambda app, a, cancel: LONG)]}
        self.dir = self.t / "over/data/link/whole"

    def ask(self, app="emboss", tool="get_page_tree") -> str:
        content, bad = self.tools.call("read_app", {"app": app, "tool": tool, "arguments": {}}, None)
        self.assertFalse(bad)
        return content[-1]["text"]  # before it stands whose words these are

    def files(self):
        return sorted(self.dir.iterdir()) if self.dir.is_dir() else []

    def old(self, name, hours=0.0, words="x") -> Path:
        self.dir.mkdir(parents=True, exist_ok=True)
        p = self.dir / name
        p.write_text(words, "utf-8")
        os.utime(p, (time.time() - hours * 3600,) * 2)
        return p

    def test_the_whole_answer_is_in_the_file(self):
        for app in ("emboss", "armature"):
            said = self.ask(app)
            f = max(self.files(), key=lambda p: p.stat().st_mtime_ns)
            self.assertTrue(f.name.startswith(f"answer-{app}-"))
            words = f.read_bytes().decode("utf-8")
            self.assertEqual(words, LONG.replace(KEY, HIDDEN))
            self.assertNotIn(KEY, words + said)
            top, end = said.split("\n\n[Cut here: ")
            self.assertTrue(words.startswith(top) and ANSWER_CAP - 100 < len(top) <= ANSWER_CAP)
            self.assertTrue(end.startswith(f"{len(words):,} characters in all. The whole answer: {f.as_posix()}, {f.stat().st_size:,} bytes."), end)

    def test_the_command_line_too(self):
        r = self.tools.cleaned("emboss", self.tools.do("emboss", "get_page_tree", {}))
        f, = self.files()
        self.assertIn(f.as_posix(), r["text"])
        self.assertNotIn(KEY, r["text"] + f.read_text("utf-8"))

    def test_only_what_is_too_long_and_only_these_apps(self):
        self.fake.said = "x" * ANSWER_CAP
        self.assertEqual(self.ask(), self.fake.said)
        said = self.ask("easel", "much")
        self.assertIn("Ask for less, or for the next part.]", said)
        self.assertNotIn("The whole answer", said)
        self.assertEqual(self.files(), [])

    def test_the_newest_twenty_stay(self):
        some = [self.old(f"answer-emboss-20260101-1000{n:02d}-aaaaaa.txt", hours=n / 10) for n in range(24)]
        self.ask()
        left = self.files()
        self.assertEqual(len(left), whole.MOST)
        self.assertEqual({p for p in some if p in left}, set(some[:whole.MOST - 1]))

    def test_none_older_than_a_day(self):
        old, young = self.old("answer-emboss-20260101-100000-aaaaaa.txt", 24.1), self.old("answer-armature-20260101-100000-aaaaaa.txt", 23.9)
        whole.sweep()
        self.assertEqual(self.files(), [young])
        self.assertFalse(old.exists())

    def test_at_the_first_use_of_such_an_app(self):
        self.old("answer-emboss-20260101-100000-aaaaaa.txt", 30)
        with mock.patch.dict(self.tools._through, clear=True):
            self.tools.through("emboss")
        self.assertEqual(self.files(), [])

    def test_only_its_own_files_go(self):
        names = ("notes.txt", "answer-emboss.txt", "answer-emboss-20260101-100000-aaaaaa.txt.bak", "answer-emboss-20260101-100000-AAAAAA.txt", "x-answer-emboss-20260101-100000-aaaaaa.txt")
        some = [self.old(n, 300) for n in names]
        folder = self.dir / "answer-emboss-20260101-100000-bbbbbb.txt"
        folder.mkdir()
        os.utime(folder, (1, 1))
        beside = self.old("../answer-emboss-20260101-100000-cccccc.txt", 300)
        whole.sweep()
        self.assertTrue(all(p.exists() for p in [*some, folder, beside]))

    def test_a_file_that_can_not_be_written_is_said(self):
        self.dir.parent.mkdir(parents=True, exist_ok=True)
        self.dir.write_text("in the way")
        with mock.patch.object(whole, "log") as log:
            said = self.ask()
        self.assertTrue(log.called)
        self.assertRegex(said, r"The whole answer could not be written to a file \(.+\): ask for less")
        self.assertEqual(self.dir.read_text(), "in the way")

    def test_two_at_once_have_two_names(self):
        self.ask()
        self.ask()
        self.assertEqual(len(self.files()), 2)
        self.assertTrue(all(re.fullmatch(whole.NAME, p.name) for p in self.files()))


if __name__ == "__main__":
    unittest.main()
