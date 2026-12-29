"""Package G extras: the new novel wizard (strict names, no overwrite, nothing created before the final call, idea
prefill), focus sessions and goal progress, the year in review (real numbers, exports) and a 1,200-chapter speed check.
Books live in temp folders; the real books/ is never touched."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import extras, settings, stats, store  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"
GOOD = dict(slug="my-novel", title="My Novel", genre="LitRPG")


def tree(folder: Path) -> dict:
    return {p.relative_to(folder).as_posix(): hashlib.sha1(p.read_bytes()).hexdigest()
            for p in folder.rglob("*") if p.is_file()}


class Base(unittest.TestCase):
    extra_books: list = []

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-extras-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", return_value=[self.book, *self.extra_books]),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo")]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, name, **args):
        return self.api.x(name, args)

    def ok(self, name, **args):
        r = self.api.x(name, args)
        self.assertNotIn("error", r, r)
        return r


class WizardTests(Base):
    def test_defaults_prefill_and_length_from_the_guide(self):
        d = self.ok("extras.new_book_defaults", idea={"title": "My Big Idea!", "file": "x.md", "text": "t", "tags": ["a", "b", "A"]})
        self.assertEqual(d["slug"], "my-big-idea")
        self.assertEqual(d["tags"], ["a", "b"])
        self.assertEqual(d["words_per_chapter"], 1350)          # parsed from docs/writing-guide.md
        self.assertEqual(self.ok("extras.new_book_defaults")["title"], "")
        self.assertEqual(self.ok("extras.new_book_defaults", idea="junk")["title"], "")

    def test_strict_folder_names(self):
        for bad in ("", "My-Novel", "my novel", "my_novel", "../x", "a/b", "a\\b", "-ab", "ab-", "a--b", "ab", "con", "nul",
                    "com1", "x" * 61, "my-novel\n", ".hidden", "é-book", "demo-copy", "DEMO-COPY"):
            r = self.ok("extras.new_book_check", **{**GOOD, "slug": bad})
            self.assertFalse(r["ok"], repr(bad))
            self.assertTrue(r["problems"])
            r = self.x("extras.new_book", **{**GOOD, "slug": bad})
            self.assertIn("error", r, repr(bad))
        self.assertTrue(self.ok("extras.new_book_check", **GOOD)["ok"])
        self.assertEqual({p.name for p in self.books.iterdir()}, {"demo-copy"})

    def test_check_creates_nothing_and_create_only_on_the_call(self):
        before = {p.name for p in self.books.iterdir()}
        self.ok("extras.new_book_defaults")
        self.ok("extras.new_book_check", **GOOD)
        self.assertEqual({p.name for p in self.books.iterdir()}, before)
        r = self.ok("extras.new_book", **GOOD, pov="first person", tense="present", words_per_chapter=1400, tags=["litrpg", "system"])
        new = Path(r["path"])
        self.assertEqual(new, self.books / "my-novel")
        b = Book(new)
        self.assertEqual(b.title, "My Novel")
        self.assertEqual(b.config["pov"], "first person")
        self.assertEqual(b.config["tense"], "present")
        self.assertEqual(b.config["words_per_chapter"], 1400)
        self.assertEqual(b.config["genre"], "LitRPG")
        self.assertEqual(b.config["tags"], ["litrpg", "system"])
        self.assertTrue((new / "style.md").is_file() and (new / "outline" / "plan.yaml").is_file())

    def test_tricky_title_survives_yaml(self):
        r = self.ok("extras.new_book", slug="quote-book", title='He said: "Hi" # not a comment')
        self.assertEqual(Book(Path(r["path"])).title, 'He said: "Hi" # not a comment')

    def test_never_overwrites(self):
        self.ok("extras.new_book", **GOOD)
        snap = tree(self.books / "my-novel")
        for slug in ("my-novel", "My-Novel"):
            self.assertIn("error", self.x("extras.new_book", **{**GOOD, "slug": slug, "title": "Other"}))
        self.assertEqual(tree(self.books / "my-novel"), snap)
        demo = tree(self.book)
        self.assertIn("error", self.x("extras.new_book", **{**GOOD, "slug": "demo-copy"}))
        self.assertEqual(tree(self.book), demo)

    def test_bad_fields_refused_and_nothing_left_behind(self):
        for bad in ({"title": ""}, {"title": "x" * 121}, {"pov": "fourth person"}, {"tense": "future"},
                    {"words_per_chapter": 10}, {"words_per_chapter": "lots"}, {"genre": "g" * 61}):
            r = self.x("extras.new_book", **{**GOOD, **bad})
            self.assertIn("error", r, bad)
        self.assertEqual({p.name for p in self.books.iterdir()}, {"demo-copy"})

    def test_failure_half_way_cleans_up(self):
        with mock.patch.object(extras, "Book", side_effect=RuntimeError("boom")):
            self.assertIn("error", self.x("extras.new_book", **GOOD))
        self.assertFalse((self.books / "my-novel").exists())

    def test_idea_is_saved_and_prefills_tags(self):
        idea = {"title": "Dragon <b>", "file": "dragon.md", "text": "A boy meets a dragon.", "tags": ["dragon"]}
        r = self.ok("extras.new_book", **GOOD, idea=idea)
        note = (Path(r["path"]) / "outline" / "idea.md").read_text(encoding="utf-8")
        self.assertIn("A boy meets a dragon.", note)
        self.assertIn("dragon.md", note)
        self.assertEqual(Book(Path(r["path"])).config["tags"], ["dragon"])


class FocusTests(Base):
    def test_sessions_saved_and_summed(self):
        s = self.ok("extras.focus_state", book=self.B)
        self.assertEqual((s["sessions_today"], s["minutes_today"], s["goal"]), (0, 0, 0))
        self.ok("extras.focus_save", book=self.B, seconds=1500, note="draft")
        self.ok("extras.focus_save", book=self.B, seconds=300)
        s = self.ok("extras.focus_state", book=self.B)
        self.assertEqual((s["sessions_today"], s["minutes_today"], s["minutes_week"]), (2, 30, 30))
        self.assertEqual(s["recent"][0]["seconds"], 300)
        for bad in (0, 29, 12 * 3600 + 1, -5, "x"):
            self.assertIn("error", self.x("extras.focus_save", book=self.B, seconds=bad))
        self.assertEqual(len(json.loads((self.book / "app" / "focus.json").read_text("utf-8"))["sessions"]), 2)

    def test_goal_progress_from_the_daily_log(self):
        settings_file = store.global_file("settings")
        store.write(settings_file, {"daily_goal": 200})
        today = dt.date.today()
        log = {"days": {(today - dt.timedelta(days=1)).isoformat(): {"words": 100, "chapters": 1},
                        today.isoformat(): {"words": 152, "chapters": 4}}, "started": "x"}
        store.write(store.book_file(self.B, "wordlog"), log)
        with mock.patch.object(stats, "record_words", return_value=log):
            s = self.ok("extras.focus_state", book=self.B)
        self.assertEqual((s["goal"], s["words_today"], s["pct"]), (200, 52, 26))
        self.assertEqual(s["streak"]["current"], 1)

    def test_does_not_start_timers_or_processes(self):
        boom = mock.Mock(side_effect=AssertionError("process"))
        with mock.patch.object(subprocess, "Popen", boom), mock.patch.object(subprocess, "run", boom):
            self.ok("extras.focus_state", book=self.B)
            self.ok("extras.year_review", book=self.B, year=dt.date.today().year)
            self.ok("extras.new_book_check", **GOOD)


class YearTests(Base):
    def setUp(self):
        super().setUp()
        import os
        for n, day in ((1, "2025-03-04"), (2, "2026-01-10"), (3, "2026-01-10"), (4, "2026-06-30")):
            p = self.book / "chapters" / f"{n:04d}.md"
            t = dt.datetime.fromisoformat(day + "T12:00:00").timestamp()
            os.utime(p, (t, t))

    def facts(self, year):
        r = self.ok("extras.year_review", book=self.B, year=year)
        return r, {f["key"]: f for f in r.get("facts", [])}

    def test_real_numbers_for_the_chosen_year(self):
        r, f = self.facts(2026)
        self.assertEqual(f["chapters"]["value"], 3)
        words = {n: self.words(n) for n in (2, 3, 4)}
        self.assertEqual(f["words"]["value"], sum(words.values()))
        self.assertEqual(f["longest_chapter"]["ch"], max(words, key=lambda n: (words[n], -n)))
        self.assertEqual(f["best_day"]["text"].split(",")[0], "2026-01-10")
        self.assertEqual(f["best_day"]["value"], words[2] + words[3])
        self.assertEqual(f["chapters"]["estimate"], True)
        self.assertIn("estimate", r["estimate"])
        _, f25 = self.facts(2025)
        self.assertEqual(f25["chapters"]["value"], 1)
        self.assertEqual(r["years"], [2025, 2026])
        self.assertEqual(f["thread"]["label"], "Longest-open thread")
        self.assertIn("Lin Feng", f["character"]["text"])

    def words(self, n):
        return Book(self.book).chapter_info(n)["words"]

    def test_empty_year_says_what_will_appear(self):
        r = self.ok("extras.year_review", book=self.B, year=2019)
        self.assertEqual(r["facts"], [])
        self.assertIn("2019", r["empty"])
        self.assertIn("error", self.x("extras.year_export", book=self.B, year=2019))
        self.assertIn("error", self.x("extras.year_review", book=self.B, year=1500))

    def test_recorded_days_drive_best_day_and_streak(self):
        log = {"days": {f"2026-02-{d:02d}": {"words": w, "chapters": 1} for d, w in ((1, 100), (2, 400), (3, 450), (4, 450), (6, 900))}}
        store.write(store.book_file(self.B, "wordlog"), log)
        with mock.patch.object(stats, "record_words", return_value=log):
            _, f = self.facts(2026)
        self.assertEqual(f["best_day"]["text"], "2026-02-02, 300 words")
        self.assertEqual(f["streak"]["value"], 2)             # 2 and 3 grew; the 4th did not; the 6th has a gap before it
        self.assertEqual(f["active_days"]["value"], 2)

    def test_exports_are_local_files_and_escaped(self):
        h = self.ok("extras.year_export", book=self.B, year=2026, format="html")
        p = Path(h["path"])
        self.assertEqual(p.parent, (self.tmp / "appdata" / "year-in-review").resolve())
        text = p.read_text(encoding="utf-8")
        self.assertIn("2026 in review", text)
        self.assertIn("Chapters saved", text)
        self.assertNotIn("<script", text.lower())
        i = self.ok("extras.year_export", book=self.B, year=2026, format="png")
        data = Path(i["path"]).read_bytes()
        self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
        self.assertIn("error", self.x("extras.year_export", book=self.B, year=2026, format="exe"))
        self.assertFalse(list(self.book.rglob("year-in-review*")), "nothing is written inside the book")

    def test_html_escapes_titles(self):
        html = extras._page_html({"book": "<img src=x onerror=1>", "year": 2026, "estimate": "e",
                                  "facts": [{"label": "<b>", "text": "<script>", "estimate": False}]})
        self.assertNotIn("<img", html)
        self.assertNotIn("<script>", html)


class BigBookTests(Base):
    @classmethod
    def setUpClass(cls):
        cls.big_root = Path(tempfile.mkdtemp(prefix="feat-extras-big-"))
        cls.big = cls.big_root / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(cls.big)], check=True, capture_output=True)
        cls.extra_books = [cls.big]

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.big_root, ignore_errors=True)

    def test_views_under_a_second(self):
        B = str(self.big)
        year = dt.date.today().year
        self.ok("extras.year_review", book=B, year=year)          # builds the story once (the app keeps it)
        for name, args in (("extras.year_review", {"year": year}), ("extras.focus_state", {}), ("extras.new_book_check", GOOD)):
            t = time.perf_counter()
            self.ok(name, **({"book": B} if name != "extras.new_book_check" else {}), **args)
            self.assertLess(time.perf_counter() - t, 1.0, name)
        r = self.ok("extras.year_review", book=B, year=year)
        self.assertEqual(next(f for f in r["facts"] if f["key"] == "chapters")["value"], 1200)


@unittest.skipUnless(NODE, "node is not installed")
class PageTests(unittest.TestCase):
    def test_js_syntax(self):
        r = subprocess.run([NODE, "--check", str(PAGE / "80-extras.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_no_em_dashes_and_palette_key(self):
        src = (PAGE / "80-extras.js").read_text(encoding="utf-8")
        self.assertNotIn("\u2014", src)
        self.assertIn("Ctrl+Shift+K", src)
        self.assertNotIn("setInterval(reminderTick", src.split("OA.view({name:\"Year")[1])  # no timer started by the year view


if __name__ == "__main__":
    unittest.main()
