"""Tests for the Research tab's data (novelkit.research) on a tiny made-up scraper snapshot. Never scrapes."""
from __future__ import annotations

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

from novelkit import app, research  # noqa: E402
from novelkit.book import Book  # noqa: E402

DEMO = HERE / "fixtures" / "demo"
URL = "https://www.webnovel.com/book/x_"


def entry(board, rank, bid, title, genre="Fantasy", tags=(), day="2026-12-15"):
    return {"date": day, "board": board, "page": 1, "rank": rank, "book_id": bid, "title": title, "url": URL + bid,
            "author": "A" + bid, "genre": genre, "tags": list(tags), "blurb": "", "score_text": "", "score_value": None}


SEASON = "novel/season/power_rank"
OLD = [entry(SEASON, 1, "1", "Old One", tags=["ACTION"], day="2026-12-10"),
       entry(SEASON, 9, "2", "Climber", tags=["SYSTEM"], day="2026-12-10"),
       entry(SEASON, 3, "3", "Dropper", genre="Eastern", tags=["ACTION"], day="2026-12-10"),
       entry("home/Rising Fictions", 1, "1", "Old One", day="2026-12-10")]
NEW = [entry(SEASON, 1, "1", "Old One", tags=["ACTION", "SYSTEM"]),
       entry(SEASON, 2, "2", "Climber", tags=["SYSTEM"]),
       entry(SEASON, 3, "4", "Newcomer", genre="Eastern", tags=["CULTIVATION", "ACTION"]),
       entry("novel/all_time/popular_rank", 1, "3", "Dropper", genre="Eastern"),
       entry("home/Rising Fictions", 1, "4", "Newcomer"),
       entry("home/Rising Fictions", 2, "1", "Old One")]


class ResearchCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.scraper = self.root / "scraper"
        self.data = self.scraper / "data"
        for day, rows, state in (("2026-12-10", OLD, "complete"), ("2026-12-15", NEW, "partial")):
            d = self.data / day
            (d / "raw").mkdir(parents=True)
            (d / "entries.json").write_text(json.dumps(rows), encoding="utf-8")
            (d / "status.json").write_text(json.dumps({"state": state, "note": "test", "rows": len(rows)}), encoding="utf-8")
        (self.data / "2026-12-15" / "books.json").write_text(json.dumps(
            {"4": {"book_id": "4", "title": "Newcomer", "url": URL + "4", "author": "A4", "genre": "Eastern",
                   "tags": ["CULTIVATION"], "blurb": "A blurb.", "appearances": [{"board": SEASON, "rank": 3}]}}),
            encoding="utf-8")
        (self.data / "2026-12-15" / "metrics.json").write_text(json.dumps(
            {"4": {"chapters": 12, "views": 3400, "rating": 4.6, "rating_count": 9, "tags": ["CULTIVATION"]}}),
            encoding="utf-8")
        (self.data / "junk").mkdir()
        (self.scraper / "README.md").write_text("# Scraper\nsetup", encoding="utf-8")
        (self.root / "research_notes" / "topic").mkdir(parents=True)
        (self.root / "research_notes" / "topic" / "craft_notes.md").write_text("# Craft\nnotes", encoding="utf-8")
        (self.root / "reports").mkdir()
        (self.root / "reports" / "Report.md").write_text("report", encoding="utf-8")
        (self.root / "reports" / "image.png").write_bytes(b"\x89PNG")
        self.book = self.root / "mybook"
        shutil.copytree(DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        with open(self.book / "book.yaml", "a", encoding="utf-8") as f:
            f.write("tags: [Action, Cultivation Stories, Cooking]\n")

    def tearDown(self):
        self.tmp.cleanup()

    def data_(self, **kw):
        return research.research_data(self.scraper, books=[Book(self.book)], root=self.root, **kw)


class ResearchDataTests(ResearchCase):
    def test_latest_snapshot_and_history(self):
        d = self.data_()
        self.assertTrue(d["has_data"])
        self.assertEqual([s["date"] for s in d["snapshots"]], ["2026-12-10", "2026-12-15"])
        self.assertEqual(d["latest"]["date"], "2026-12-15")
        self.assertEqual(d["latest"]["state"], "partial")
        self.assertEqual(d["latest"]["prev"], "2026-12-10")
        self.assertEqual(d["latest"]["books"], 4)
        self.assertIn({"board": "home/Rising Fictions", "rows": 2, "home": True}, d["latest"]["boards"])

    def test_rising_climbers_and_frequency(self):
        d = self.data_()
        self.assertEqual(d["rising"]["mode"], "new")
        self.assertEqual([r["title"] for r in d["rising"]["rows"]], ["Newcomer"])
        home = d["rising"]["home"][0]
        self.assertEqual(home["section"], "Rising Fictions")
        self.assertEqual([(r["title"], r["new"]) for r in home["rows"]], [("Newcomer", True), ("Old One", False)])
        cl = d["climbers"]["prev"]
        self.assertEqual(cl["day"], "2026-12-10")
        self.assertEqual([(r["title"], r["prev_rank"], r["rank"], r["delta"]) for r in cl["rows"]], [("Climber", 9, 2, 7)])
        self.assertIsNone(d["climbers"]["week"])  # the week reference is the same day as "previous"
        tags = {r["name"]: r for r in d["freq"]["season"]["tags"]}
        self.assertEqual((tags["ACTION"]["books"], tags["ACTION"]["change"]), (2, 0))
        self.assertEqual(tags["SYSTEM"]["change"], 1)
        self.assertEqual(tags["CULTIVATION"]["change"], "new")
        genres = {r["name"]: r["books"] for r in d["freq"]["novel"]["genre"]}
        self.assertEqual(genres, {"Fantasy": 2, "Eastern": 2})

    def test_board_browser_and_trend(self):
        d = self.data_()
        self.assertEqual([r["rank"] for r in d["board_rows"][SEASON]], [1, 2, 3])
        self.assertNotIn("blurb", d["board_rows"][SEASON][0])
        self.assertEqual([x["date"] for x in d["trend"]["days"]], ["2026-12-10", "2026-12-15"])
        self.assertEqual(d["trend"]["days"][0]["tags"]["SYSTEM"], 1)
        self.assertEqual(d["trend"]["days"][1]["tags"]["SYSTEM"], 2)

    def test_a_new_session_reads_no_old_snapshot_again(self):
        def session():
            for k in [k for k in research._cache if k[0] in ("trend", "json")]:
                del research._cache[k]
            with mock.patch.object(research, "_trend_point", side_effect=research._trend_point) as read:
                return self.data_()["trend"], read.call_count
        first, n = session()
        self.assertEqual(n, 1)
        self.assertEqual(session(), (first, 0))
        old = self.data / "2026-12-10" / "entries.json"
        old.write_text(json.dumps(OLD[:1]), encoding="utf-8")  # a changed snapshot counts, and a damaged file is made again
        changed, n = session()
        self.assertEqual((n, changed["days"][0]["rows"], changed["days"][0]["tags"]["SYSTEM"]), (1, 1, 0))
        kept = self.root / ".cache" / "trend.json"
        kept.write_text("{half", encoding="utf-8")
        self.assertEqual(session(), (changed, 1))
        kept.write_text(kept.read_text(encoding="utf-8").replace("wn_report", "other"), encoding="utf-8")
        self.assertEqual(session(), (changed, 1))  # made by other code
        self.assertEqual(session(), (changed, 0))

    def test_my_novels_compared_with_trending_tags(self):
        c = self.data_()["compare"][0]
        self.assertEqual(c["genre"], "xianxia")
        self.assertEqual((c["genre_rank"], c["genre_books"]), (2, 1))  # xianxia counts as Eastern
        rows = {t["tag"]: t for t in c["tag_rows"]}
        self.assertEqual(rows["Action"]["books"], 2)
        self.assertEqual(rows["Cultivation Stories"]["books"], 1)
        self.assertEqual(rows["Cooking"]["books"], 0)
        self.assertEqual([m["tag"] for m in c["missing"]], ["SYSTEM"])

    def test_style_md_tags_line_counts_too(self):
        (self.book / "style.md").write_text("# Style\n- Tags: System, Harem\n", encoding="utf-8")
        tags = self.data_()["compare"][0]["tags"]
        self.assertEqual(tags, ["Action", "Cultivation Stories", "Cooking", "System", "Harem"])

    def test_first_snapshot_shows_the_top_of_the_rising_boards(self):
        shutil.rmtree(self.data / "2026-12-10")
        d = self.data_()
        self.assertEqual(d["rising"]["mode"], "top")
        self.assertEqual([r["rank"] for r in d["rising"]["rows"]], [1, 2, 3])
        self.assertIsNone(d["climbers"]["prev"])
        self.assertIsNone(d["freq"]["season"]["tags"][0]["change"])
        self.assertNotIn("trend", d)

    def test_empty_state_without_any_snapshot(self):
        shutil.rmtree(self.data)
        d = self.data_()
        self.assertFalse(d["has_data"])
        self.assertEqual(d["snapshots"], [])
        self.assertEqual(len(d["notes"]), 2)
        self.assertNotIn("latest", d)

    def test_book_detail_merges_board_and_page_data(self):
        b = research.book_detail("4", self.scraper)
        self.assertEqual(b["title"], "Newcomer")
        self.assertEqual(b["details"]["views"], 3400)
        self.assertEqual(b["url"], URL + "4")
        self.assertIn("error", research.book_detail("999", self.scraper))

    def test_book_detail_of_a_book_that_only_the_board_rows_name(self):
        b = research.book_detail("1", self.scraper)
        self.assertEqual((b["title"], b["url"], b["snapshot"]), ("Old One", URL + "1", "2026-12-15"))
        self.assertEqual(b["appearances"], [{"board": SEASON, "rank": 1}, {"board": "home/Rising Fictions", "rank": 2}])


class NotesTests(ResearchCase):
    def test_library_lists_markdown_notes_only(self):
        notes = research.notes_library(self.root)
        self.assertEqual([n["path"] for n in notes], ["research_notes/topic/craft_notes.md", "reports/Report.md"])
        self.assertEqual(notes[0]["group"], "topic")
        self.assertEqual(notes[0]["title"], "craft notes")

    def test_read_note_only_reads_listed_files(self):
        self.assertEqual(research.read_note("reports/Report.md", self.root)["body"], "report")
        self.assertIn("Scraper", research.read_note("scraper/README.md", self.root)["body"])
        for bad in ("../secret.txt", "reports/image.png", "book.yaml", str(self.root / "reports" / "Report.md")):
            self.assertIn("error", research.read_note(bad, self.root), bad)


class ScrapeRunnerTests(ResearchCase):
    def wait(self, r):
        for _ in range(100):
            s = r.status()
            if not s["running"]:
                return s
            time.sleep(0.1)
        self.fail("dry run did not finish")

    def test_dry_run_starts_once_and_reports_exit_meaning(self):
        r = research.ScrapeRunner(self.scraper, dry_run=True)
        self.assertEqual(r.status(), {"running": False, "job": None})
        s = r.start("quick")
        self.assertTrue(s["running"])
        self.assertIn("already running", r.start("full")["error"])
        s = self.wait(r)
        self.assertEqual(s["exit"], 0)
        self.assertIn("dry run", s["meaning"])
        self.assertIn("dry run finished", s["console"])
        self.assertTrue(r.start("full")["running"])  # free again after the first run ended
        self.wait(r)

    def test_real_command_lines(self):
        r = research.ScrapeRunner(self.scraper)
        self.assertEqual(r.command("quick", None)[-4:], [str(self.scraper / "run.ps1"), "run", "--pages", "1"])
        self.assertEqual(r.command("full", None)[-2:], [str(self.scraper / "run.ps1"), "run"])
        self.assertEqual(r.command("process", "2026-12-15")[-2:], ["process", "2026-12-15"])

    def test_bad_requests_are_refused_without_starting_anything(self):
        r = research.ScrapeRunner(self.scraper, dry_run=True)
        with mock.patch.object(subprocess, "Popen") as popen:
            self.assertIn("error", r.start("nuke"))
            self.assertIn("error", r.start("process", "2026-01-01"))
            self.assertIn("error", r.start("process", None))
            popen.assert_not_called()
        s = r.start("process", "2026-12-15")
        self.assertTrue(s["running"])
        self.assertEqual(s["log"], [])  # re-processing does not read the day's run.log
        self.wait(r)

    def test_exit_codes_have_meanings(self):
        self.assertIn("complete", research.EXIT_MEANING[0])
        self.assertIn("partial", research.EXIT_MEANING[2])
        self.assertIn("extension", research.EXIT_MEANING[3])

    def test_run_log_tail_only_shows_this_run(self):
        log = self.data / "2026-12-15" / "run.log"
        log.write_text("=== run old ===\nold line\n=== run new ===\nnew line\n", encoding="utf-8")
        self.assertEqual(research._tail(log, 10, since=0), ["=== run new ===", "new line"])
        self.assertEqual(research._tail(log, 10, since=time.time() + 60), [])


class ScheduledTaskTests(unittest.TestCase):
    def fake(self, out):
        return lambda *a, **k: subprocess.CompletedProcess(a, 0, stdout=out, stderr="")

    def test_not_installed(self):
        self.assertEqual(research.scheduled_task(runner=self.fake("none\n")), {"installed": False})

    def test_installed(self):
        t = research.scheduled_task(runner=self.fake("Ready|2026-12-16T10:00:00||267011\n"))
        self.assertEqual((t["installed"], t["state"], t["next"], t["last"]), (True, "Ready", "2026-12-16T10:00:00", None))

    def test_powershell_missing(self):
        def boom(*a, **k):
            raise OSError("no powershell")
        self.assertIsNone(research.scheduled_task(runner=boom)["installed"])


class ApiTests(unittest.TestCase):
    def test_open_url_only_opens_webnovel_links(self):
        api = app.Api(dry_scrape=True)
        with mock.patch.object(app.keywin.os, "startfile") as op:
            self.assertTrue(api.open_url("https://www.webnovel.com/book/x_1")["ok"])
            for bad in ("https://evil.example/", "file:///C:/Windows", "javascript:alert(1)",
                        "https://www.webnovel.com.evil.example/", 'https://www.webnovel.com/"x'):
                self.assertIn("error", api.open_url(bad), bad)
            self.assertEqual(op.call_count, 1)

    def test_research_api_returns_data_or_error(self):
        api = app.Api(dry_scrape=True)
        d = api.research()
        self.assertIn("has_data", d)
        self.assertIn("error", api.research_note("../CLAUDE.md"))
        self.assertTrue(api.scrape_status() == {"running": False, "job": None})


if __name__ == "__main__":
    unittest.main()
