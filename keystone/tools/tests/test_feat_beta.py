"""The beta build (features/beta.py, tools/make_beta.py): it lives in its own folder, gets fresh copies of the data each
time it is opened, and never writes to the real books."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

import make_beta  # noqa: E402
from novelkit.features import beta  # noqa: E402


def write(p: Path, t: str) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(t, encoding="utf-8")
    return p


class Beta(unittest.TestCase):
    def setUp(self):
        self._t = tempfile.TemporaryDirectory()
        self.addCleanup(self._t.cleanup)
        self.root = Path(self._t.name) / "proj"
        write(self.root / "novel.py", "cli")
        write(self.root / "NovelBible.pyw", "app")
        write(self.root / "tools/novelkit/page/95-motion.js", "old")
        write(self.root / "tools/tests/test_x.py", "t")
        write(self.root / "books/a/chapters/0001.md", "real text")
        write(self.root / "appdata/settings.json", "{}")
        write(self.root / "scraper/data/2026-12-16/raw/big.html", "x")
        write(self.root / "scraper/data/2026-12-16/entries.json", "[]")
        self.other = Path(self._t.name) / "copy"
        write(self.other / "tools/novelkit/page/95-motion.js", "new")
        self.beta = self.root / "beta"

    def ctx(self, root=None, dry=False):
        return SimpleNamespace(root=root or self.root, dry=dry)

    def make(self):
        return make_beta.make(self.root, "warp", self.other, ["tools/novelkit/page/95-motion.js"])

    def test_no_beta(self):
        self.assertFalse(beta.info(self.ctx())["available"])
        self.assertIn("error", beta.open_beta(self.ctx()))

    def test_make_takes_the_named_files_and_leaves_the_project_alone(self):
        self.make()
        self.assertEqual((self.beta / "tools/novelkit/page/95-motion.js").read_text(), "new")
        self.assertEqual((self.root / "tools/novelkit/page/95-motion.js").read_text(), "old")
        self.assertFalse((self.beta / "tools/tests").exists())
        i = beta.info(self.ctx())
        self.assertTrue(i["available"] and not i["here"] and not i["running"])
        self.assertEqual(i["note"], "warp")
        self.assertTrue(beta.info(self.ctx(self.beta))["here"])

    def test_make_refuses_bad_input(self):
        for take in ("../x", "tools/none.js", str(self.root / "novel.py")):
            with self.assertRaises(SystemExit):
                make_beta.make(self.root, "", self.other, [take])
        write(self.beta / "mine.txt", "keep me")
        with self.assertRaises(SystemExit):
            self.make()
        self.assertEqual((self.beta / "mine.txt").read_text(), "keep me")

    def test_open_copies_fresh_data_and_never_touches_the_real_books(self):
        self.make()
        with mock.patch.object(beta.subprocess, "Popen", return_value=SimpleNamespace(pid=1)) as po:
            self.assertTrue(beta.open_beta(self.ctx())["ok"])
            self.assertEqual(po.call_args.kwargs["cwd"], str(self.beta))
            self.assertEqual(po.call_args.args[0][1], str(self.beta / "NovelBible.pyw"))
            ch = self.beta / "books/a/chapters/0001.md"
            self.assertEqual(ch.read_text(), "real text")
            self.assertTrue((self.beta / "scraper/data/2026-12-16/entries.json").is_file())
            self.assertFalse((self.beta / "scraper/data/2026-12-16/raw").exists())
            ch.write_text("changed in the beta", encoding="utf-8")
            write(self.beta / "books/new/book.yaml", "x")
            self.assertTrue(beta.open_beta(self.ctx())["ok"])
        self.assertEqual(ch.read_text(), "real text")
        self.assertFalse((self.beta / "books/new").exists())
        self.assertEqual((self.root / "books/a/chapters/0001.md").read_text(), "real text")

    def test_open_in_a_beta_or_dry_starts_nothing(self):
        self.make()
        with mock.patch.object(beta.subprocess, "Popen") as po:
            self.assertIn("error", beta.open_beta(self.ctx(self.beta)))
            self.assertTrue(beta.open_beta(self.ctx(dry=True))["dry"])
            po.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "file locks")
    def test_only_one_at_a_time(self):
        self.make()
        beta.hold(self.beta)
        try:
            self.assertTrue(beta.running(self.beta))
            self.assertIn("already open", beta.open_beta(self.ctx())["error"])
            with self.assertRaises(SystemExit):
                self.make()
        finally:
            while beta._HELD:
                beta._HELD.pop().close()
        self.assertFalse(beta.running(self.beta))
        with mock.patch.object(beta, "_lock", side_effect=OSError(5, "device error")):
            self.assertTrue(beta.running(self.beta), "a lock that can't be tested counts as running")

    def test_mirror_stays_inside_the_beta(self):
        self.make()
        with self.assertRaises(ValueError):
            beta.mirror(self.root / "books", self.root / "elsewhere", self.beta)
        with self.assertRaises(ValueError):
            beta.mirror(self.beta, self.beta / "x", self.beta)


if __name__ == "__main__":
    unittest.main()
