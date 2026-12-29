"""Tests for the All novels view's data (viewer.library_data, app.Api.library)."""
from __future__ import annotations

import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.viewer import library_data  # noqa: E402

DEMO = HERE / "fixtures" / "demo"


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def copy(self, slug, title=None):
        p = self.root / slug
        shutil.copytree(DEMO, p, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        for f in p.rglob("*"):   # the demo files keep their old dates, and "pace" counts the last 7 and 30 days
            os.utime(f)
        if title:
            cfg = p / "book.yaml"
            cfg.write_text(cfg.read_text(encoding="utf-8").replace('title: "Demo: The Jade Pendant"', f'title: "{title}"'),
                           encoding="utf-8")
        return p

    def test_totals_add_up_across_three_books(self):
        paths = [self.copy("a", "Alpha"), self.copy("b", "Beta"), self.copy("c", "Gamma")]
        (paths[2] / "chapters" / "0004.md").unlink()  # c has 3 chapter files
        d = library_data(paths)
        self.assertEqual([b["title"] for b in d["books"]], ["Alpha", "Beta", "Gamma"])
        a = d["books"][0]
        self.assertEqual((a["chapters"], a["ingested"], a["latest"]["n"]), (4, 4, 4))
        self.assertGreater(a["words"], 0)
        self.assertEqual(a["spark"], [d["books"][1]["spark"][i] for i in range(4)])
        self.assertEqual(len(a["spark"]), 4)
        self.assertEqual(sum(a["threads"].values()), 3)
        self.assertEqual(a["threads"]["closed"], 1)
        self.assertEqual(a["characters"], 3)
        self.assertEqual(a["secrets"], 1)
        self.assertEqual(a["over_time"][-1][1], 4)
        self.assertEqual(a["pace"]["7"], 4)
        self.assertIsNone(a["reader"])
        t = d["totals"]
        self.assertEqual(t["books"], 3)
        self.assertEqual(t["broken"], 0)
        self.assertEqual(t["chapters"], 11)
        self.assertEqual(t["words"], sum(b["words"] for b in d["books"]))
        self.assertEqual(t["threads"]["closed"], 3)
        self.assertEqual(t["errors"], sum(b["errors"] for b in d["books"]))
        self.assertIsNone(t["views"])
        self.assertEqual(d["books"][2]["latest"]["n"], 4)  # chapter 4 is still ingested (fact file)

    def test_no_books(self):
        d = library_data([])
        self.assertEqual(d["books"], [])
        self.assertEqual(d["totals"]["books"], 0)
        self.assertEqual(d["totals"]["chapters"], 0)

    def test_one_book(self):
        d = library_data([self.copy("solo")])
        self.assertEqual(len(d["books"]), 1)
        self.assertEqual(d["totals"]["chapters"], d["books"][0]["chapters"])

    def test_broken_book_is_an_error_entry_not_an_exception(self):
        bad = self.root / "bad"
        bad.mkdir()
        (bad / "book.yaml").write_text("title: [unclosed\n", encoding="utf-8")
        missing = self.root / "missing"
        d = library_data([self.copy("ok"), bad, missing])
        self.assertNotIn("error", d["books"][0])
        self.assertIn("YAML", d["books"][1]["error"])
        self.assertIn("error", d["books"][2])
        self.assertEqual(d["totals"]["broken"], 2)
        self.assertEqual(d["totals"]["chapters"], 4)

    def test_reader_metrics_are_included_when_logged(self):
        p = self.copy("m")
        (p / "metrics").mkdir()
        (p / "metrics" / "chapters.csv").write_text(
            "chapter,views,comments,rating\n1,1000,5,4.5\n2,800,3,4.0\n3,,,\n", encoding="utf-8")
        d = library_data([p])
        r = d["books"][0]["reader"]
        self.assertEqual((r["chapters"], r["views"], r["comments"], r["rating"]), (3, 1800, 8, 4.25))
        self.assertEqual(r["retention"], 0.8)
        self.assertEqual(d["totals"]["views"], 1800)

    def test_sparkline_is_capped(self):
        from novelkit.viewer import SPARK_POINTS, _spark
        self.assertEqual(len(_spark(list(range(1000)))), SPARK_POINTS)
        self.assertEqual(_spark([5, 6]), [5, 6])

    def test_api_library_uses_real_books_or_the_demo(self):
        with mock.patch.object(app, "list_books", return_value=[]):
            d = app.Api().library()
            self.assertEqual([Path(b["path"]) for b in d["books"]], [app.DEMO.resolve()])
            self.assertEqual(app.Api().books()["novels"], 1)
        paths = [self.copy("x"), self.copy("y")]
        with mock.patch.object(app, "list_books", return_value=paths):
            d = app.Api().library()
            self.assertEqual([b["slug"] for b in d["books"]], ["x", "y"])  # the demo is left out
            self.assertEqual(app.Api().books()["novels"], 2)


if __name__ == "__main__":
    unittest.main()
