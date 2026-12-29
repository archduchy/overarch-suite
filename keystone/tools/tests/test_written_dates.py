"""The "Written" date in the Chapters view: the chapter file's creation time, kept when an edit is saved."""
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import viewer  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import store  # noqa: E402


class WrittenDates(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        shutil.copytree(HERE / "fixtures" / "demo", self.tmp / "demo")
        self.root = self.tmp / "demo"

    def test_every_written_chapter_has_a_date(self):
        data = viewer.bible_data(Book(self.root))
        files = Book(self.root).chapter_files()
        self.assertTrue(files)
        for c in data["chapters"]:
            if c["n"] in files:
                self.assertRegex(c["written"], r"^\d{4}-\d\d-\d\d")
                self.assertLessEqual(c["written"][:10], c["edited"][:10])

    def test_frontmatter_date_wins(self):
        b = Book(self.root)
        n = min(b.chapter_files())
        self.assertEqual(viewer.written_dates(b, n, {"written": "2025-03-04"})["written"], "2025-03-04")
        self.assertNotEqual(viewer.written_dates(b, n, {"written": "soon"})["written"], "soon")

    def test_chapter_without_a_file_has_no_date(self):
        self.assertEqual(viewer.written_dates(Book(self.root), 9999, {}), {})

    @unittest.skipUnless(os.name == "nt", "creation times are kept on Windows only")
    def test_saving_keeps_the_creation_time(self):
        p = self.tmp / "a.md"
        p.write_text("one")
        old = os.stat(p).st_ctime
        import time
        time.sleep(1.2)
        store._atomic(p, b"two")
        self.assertEqual(p.read_bytes(), b"two")
        self.assertAlmostEqual(os.stat(p).st_ctime, old, delta=.05)
        self.assertGreater(os.stat(p).st_mtime, old + 1)


if __name__ == "__main__":
    unittest.main()
