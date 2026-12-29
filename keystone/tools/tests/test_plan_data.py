"""Tests for the plan and outline data the Chapters tab shows (viewer.plan_data, bible_data()["outline"])."""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit.book import Book  # noqa: E402
from novelkit.viewer import bible_data, plan_data, render_page  # noqa: E402

DEMO = HERE / "fixtures" / "demo"

PLAN = """\
3:
  pov: lin-feng
  cast: [lin-feng, mei-ling]
  goal: Lin Feng wants to give his master a proper burial
  beats: [the grave, the letter]
  payoff_type: reveal
  hook_type: decision
  dread: the masked man knows where Mei Ling sleeps
  turn: Elder Qin hired the masked man
  rejected: [one, two]
  rests_on: [{ch: 1, quote: exact words}]
  loss: {who: lin-feng, lost: old-wu, kind: death}
  seeded_details: [the letter has a second seal]
  props: [Willow Hill]
  threads: [masked-man]
  words: 2200
  notes: Quiet and short.
  secret_field_not_known: ignored
5:
  pov: lin-feng
  beats: [Lin Feng visits the grave]
7: just a note
"""


class PlanDataTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p = Path(self.tmp.name) / "demo"
        shutil.copytree(DEMO, self.p, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        (self.p / "outline" / "plan.yaml").write_text(PLAN, encoding="utf-8")
        self.book = Book(self.p)

    def tearDown(self):
        self.tmp.cleanup()

    def test_plan_fields_arc_volume_and_planned_only(self):
        d = plan_data(self.book, set(self.book.chapter_numbers()))
        p = d["plans"]["3"]
        self.assertEqual(p["goal"], "Lin Feng wants to give his master a proper burial")
        self.assertEqual(p["cast"], ["lin-feng", "mei-ling"])
        self.assertEqual(p["loss"], {"who": "lin-feng", "lost": "old-wu", "kind": "death"})
        self.assertEqual(p["rests_on"], [{"ch": 1, "quote": "exact words"}])
        self.assertEqual(p["words"], 2200)
        self.assertNotIn("secret_field_not_known", p)
        self.assertEqual(d["plans"]["7"], {"notes": "just a note"})
        self.assertEqual(d["planned"], [5, 7])  # 1-4 have prose
        self.assertEqual(d["chapter_arc"]["3"], {"arc": "grove", "volume": 1})
        self.assertEqual(d["chapter_arc"]["1"]["arc"], "gate")
        self.assertEqual(d["chapter_arc"]["5"]["arc"], "grove")
        self.assertNotIn("7", d["chapter_arc"])  # beyond every arc: no arc, no volume
        self.assertEqual(d["volumes"][0]["title"], "The Outer Sect")

    def test_bible_data_carries_it_without_prose(self):
        d = bible_data(self.book)
        self.assertIn("outline", d)
        self.assertEqual(d["outline"]["planned"], [5, 7])
        self.assertEqual([c["n"] for c in d["chapters"]], [1, 2, 3, 4])  # planned-only stay out of chapters
        body = self.book.chapter_body(1) if hasattr(self.book, "chapter_body") else ""
        if body:
            self.assertNotIn(body.strip()[:80], json.dumps(d["outline"]))

    def test_no_plan_file_gives_empty_plans(self):
        (self.p / "outline" / "plan.yaml").unlink()
        d = plan_data(Book(self.p), set(Book(self.p).chapter_numbers()))
        self.assertEqual((d["plans"], d["planned"]), ({}, []))
        self.assertIn("1", d["chapter_arc"])

    def test_page_embeds_plan_data_for_the_static_bible(self):
        page = render_page("x", bible_data(self.book))
        self.assertIn("Elder Qin hired the masked man", page)


if __name__ == "__main__":
    unittest.main()
