"""Package A (Stats): import preview and save through metrics.import_csv, what works with sample-size rules, the
comment inbox and reader theories, the daily word log, audit measuring and style drift, goals / experiments / income,
the "Update my stats" guard, empty books and a 1,200-chapter book. Nothing touches books/ or starts a scrape."""
from __future__ import annotations

import base64
import contextlib
import datetime as dt
import io
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, cli, metrics  # noqa: E402
from novelkit.book import Book, BookError  # noqa: E402
from novelkit.features import history, stats, store  # noqa: E402

NODE = shutil.which("node")


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-stats-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        shutil.copytree(app.DEMO, self.books / "demo-copy",
                        ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html", "metrics", "app"))
        self.book = self.books / "demo-copy"
        empty = self.books / "empty"
        empty.mkdir()
        (empty / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.empty = empty
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.extra = []
        self.patch = mock.patch.object(app, "list_books", side_effect=lambda: [self.book, self.empty, *self.extra])
        self.patch.start()
        (self.tmp / "proj" / "scraper").mkdir(parents=True)
        self.oldroot = stats.OWN_ROOT
        stats.OWN_ROOT = self.tmp / "proj"   # ownstats reads an empty project, never the real exports
        self.api = app.Api(dry_scrape=True)
        self.b = str(self.book)

    def tearDown(self):
        stats.OWN_ROOT = self.oldroot
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, name, **kw):
        return self.api.x(name, kw)

    def csv_rows(self):
        return metrics.load(app.Book(self.book))


def xlsx(rows) -> bytes:
    """A minimal .xlsx with inline strings and numbers."""
    def cell(r, c, v):
        ref = chr(65 + c) + str(r + 1)
        if isinstance(v, (int, float)):
            return f'<c r="{ref}"><v>{v}</v></c>'
        return f'<c r="{ref}" t="inlineStr"><is><t>{v}</t></is></c>'
    sheet = ('<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
             + "".join(f'<row r="{i + 1}">' + "".join(cell(i, j, v) for j, v in enumerate(r)) + "</row>" for i, r in enumerate(rows))
             + "</sheetData></worksheet>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("xl/workbook.xml", "<workbook/>")
        z.writestr("xl/worksheets/sheet1.xml", sheet)
    return buf.getvalue()


class ImportTests(Base):
    def test_parse_handles_bom_tabs_semicolons_bad_rows_and_duplicates(self):
        p = stats.parse_import("﻿Chapter,Page Views,Comments,Extra\nCh. 1: The Gate,\"1,200\",14,x\n2,950,9,y\n"
                               "oops,5,5,z\n2,990,10,q\n3,abc,-4,\n")
        self.assertIsNone(p["fatal"])
        self.assertEqual([r["ch"] for r in p["rows"]], [1, 2, 3])
        self.assertEqual(p["rows"][0]["values"], {"views": "1200", "comments": "14"})
        self.assertEqual(p["rows"][1]["values"]["views"], "990")  # the last duplicate row wins
        self.assertTrue(any("chapter 2 is in 2 rows" in d for d in p["duplicates"]))
        self.assertTrue(any("row 4" in x and "no chapter" in x for x in p["problems"]))
        self.assertTrue(any("views 'abc'" in x for x in p["problems"]))
        self.assertTrue(any("comments '-4'" in x for x in p["problems"]))
        self.assertTrue(any("Extra" in x for x in p["problems"]))  # unknown column named, not imported
        tabs = stats.parse_import("chapter\tviews\tpublished\n4\t1.2k\t2026/12/01\n")
        self.assertEqual(tabs["rows"][0]["values"], {"views": "1200", "published": "2026-12-01"})
        semi = stats.parse_import("chapter;views\n5;700\n")
        self.assertEqual(semi["rows"][0], {"ch": 5, "values": {"views": "700"}})
        self.assertIn("chapter column", stats.parse_import("views,comments\n1,2\n")["fatal"])
        self.assertTrue(stats.parse_import("")["fatal"])
        self.assertTrue(stats.parse_import("chapter,views\nx,1\n")["fatal"])

    def test_xlsx_and_excel_dates(self):
        raw = xlsx([["Chapter", "Views", "Published"], [1, 1500, 46000], ["Chapter 2", 900.0, "2026-01-02"]])
        p = stats.parse_import(b64=base64.b64encode(raw).decode(), filename="stats.xlsx")
        self.assertIsNone(p["fatal"], p)
        self.assertEqual(p["rows"][0]["values"]["published"], (dt.date(1899, 12, 30) + dt.timedelta(days=46000)).isoformat())
        self.assertEqual(p["rows"][1]["values"]["views"], "900")
        self.assertIn("not a readable", stats.parse_import(b64=base64.b64encode(b"PKnot a zip").decode(), filename="a.xlsx")["fatal"])
        self.assertIn(".xls", stats.parse_import(b64=base64.b64encode(b"\xd0\xcf").decode(), filename="a.xls")["fatal"])

    def test_preview_writes_nothing_and_save_goes_through_metrics_import(self):
        text = "chapter,views,comments\n1,1000,5\n2,800,3\n"
        pv = self.x("stats.import_preview", book=self.b, text=text)
        self.assertEqual(pv["counts"], {"new": 2, "update": 0, "same": 0, "rows": 2})
        self.assertFalse((self.book / "metrics").exists())
        with mock.patch.object(metrics, "import_csv", wraps=metrics.import_csv) as spy:
            r = self.x("stats.import_save", book=self.b, text=text)
        self.assertTrue(r["ok"], r)
        spy.assert_called_once()
        self.assertIsNone(r["version"])
        rows = self.csv_rows()
        self.assertEqual(rows[1]["views"], "1000")
        self.assertTrue(rows[1]["logged"])
        self.assertTrue((self.book / "metrics" / "chapters.csv").read_bytes().startswith(b"\xef\xbb\xbf"))
        pv2 = self.x("stats.import_preview", book=self.b, text="chapter,views\n1,1000\n2,850\n3,700\n")
        self.assertEqual(pv2["counts"], {"new": 1, "update": 1, "same": 1, "rows": 3})
        self.assertEqual(pv2["rows"][1]["changes"], {"views": ["800", "850"]})
        r2 = self.x("stats.import_save", book=self.b, text="chapter,views\n2,850\n")
        self.assertTrue(r2["version"])  # the old file was kept as a version
        self.assertEqual(history.versions(self.book / "metrics" / "chapters.csv")[0]["id"], r2["version"])
        self.assertEqual(self.csv_rows()[1]["comments"], "5")  # other columns kept
        self.assertIn("error", self.x("stats.import_save", book=self.b, text="nothing useful"))

    def test_unknown_book_is_refused(self):
        self.assertIn("error", self.x("stats.readers", book=str(self.tmp)))
        self.assertIn("error", self.x("stats.import_save", book=str(self.tmp / "x"), text="chapter,views\n1,2\n"))


def write_metrics(book: Path, rows: list[tuple]):
    (book / "metrics").mkdir(exist_ok=True)
    lines = ["chapter,views,comments,judge"] + [",".join("" if v is None else str(v) for v in r) for r in rows]
    (book / "metrics" / "chapters.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")


class WhatWorksTests(Base):
    def test_few_chapters_are_never_ranked(self):
        write_metrics(self.book, [(1, 1000, 10, 80), (2, 800, 5, 70), (3, 700, 4, 75), (4, 650, 6, 82)])
        r = self.x("stats.works", book=self.b, n=4)
        for k in ("hook", "payoff", "length"):
            self.assertFalse(r[k]["ranked"], k)
            self.assertTrue(all(not g["ranked"] for g in r[k]["groups"]))
        self.assertIn("nothing is ranked", r["length"]["why"])
        self.assertIn("no chapters have", r["hook"]["why"])  # the demo records no hook types
        self.assertEqual(r["corr"], [])

    def test_groups_rank_with_enough_data_and_respect_the_slider(self):
        g = stats._groups([("a", 0.9)] * 4 + [("b", 0.5)] * 4 + [("c", 0.99)] * 2)
        self.assertTrue(g["ranked"])
        self.assertEqual([x["label"] for x in g["groups"]], ["a", "b", "c"])  # c has 2 chapters: listed, unranked
        self.assertFalse(g["groups"][2]["ranked"])
        self.assertEqual(stats._groups([("a", 0.9)] * 7)["why"], "only 7 chapters so far; nothing is ranked under 8")
        write_metrics(self.book, [(1, 1000, 10, 80), (2, 800, 5, 70), (3, 700, 4, 75), (4, 650, 6, 82)])
        r0 = self.x("stats.works", book=self.b, n=0)
        self.assertEqual(r0["chapters"], [])
        r2 = self.x("stats.works", book=self.b, n=2)
        self.assertEqual([c["ch"] for c in r2["chapters"]], [1, 2])
        self.assertIsNone(r2["chapters"][1]["next_retention"])  # ch 3 is past the slider


class FeedbackTests(Base):
    def test_rules_corrections_theories_and_deletes(self):
        self.assertEqual(stats.classify("I LOVE this chapter", stats.DEFAULT_RULES), ("praise", "love"))
        self.assertEqual(stats.classify("typo: 'teh' should be 'the'. love it", stats.DEFAULT_RULES)[0], "typo")
        self.assertEqual(stats.classify("I bet Old Wu is the sect master", stats.DEFAULT_RULES), ("theory", "i bet"))
        self.assertEqual(stats.classify("lovely weather", {"praise": ["love"]})[0], "other")  # whole words only
        r = self.x("stats.comments_add", book=self.b, text="I bet Old Wu was the sect master.\n\nSo boring.\n\n<script>x</script>", chapter=2)
        self.assertEqual(r["added"], 3)
        f = self.x("stats.feedback", book=self.b, n=4)
        self.assertEqual(f["counts"]["theory"], 1)
        self.assertEqual(f["counts"]["complaint"], 1)
        self.assertEqual(f["counts"]["other"], 1)
        theory = f["theories"][0]
        self.assertIn("wu-identity", [s["id"] for s in f["secrets"]])
        self.assertIn("error", self.x("stats.comment_set", book=self.b, id=theory["id"], secret="no-such-secret"))
        self.assertIn("error", self.x("stats.comment_set", book=self.b, id=theory["id"], cat="nonsense"))
        self.x("stats.comment_set", book=self.b, id=theory["id"], secret="wu-identity")
        boring = next(i for i in f["items"] if "boring" in i["text"])
        self.x("stats.comment_set", book=self.b, id=boring["id"], cat="praise")
        f2 = self.x("stats.feedback", book=self.b, n=4)
        sec = next(s for s in f2["secrets"] if s["id"] == "wu-identity")
        self.assertEqual(sec["theories"], [theory["id"]])
        b2 = next(i for i in f2["items"] if i["id"] == boring["id"])
        self.assertEqual((b2["cat"], b2["auto"], b2["corrected"]), ("praise", "complaint", True))
        self.x("stats.comment_set", book=self.b, id=boring["id"], cat="auto")
        self.assertEqual(next(i for i in self.x("stats.feedback", book=self.b)["items"] if i["id"] == boring["id"])["cat"], "complaint")
        # the slider: a secret from chapter 2 is not there at chapter 1, nor a theory about chapter 2
        f1 = self.x("stats.feedback", book=self.b, n=1)
        self.assertNotIn("wu-identity", [s["id"] for s in f1["secrets"]])
        self.assertEqual(f1["theories"], [])
        self.x("stats.comment_set", book=self.b, id=theory["id"], delete=True)
        self.assertEqual(self.x("stats.feedback", book=self.b)["counts"]["theory"], 0)
        self.assertIn("error", self.x("stats.comments_add", book=self.b, text="  \n "))

    def test_user_rules_and_defaults(self):
        self.x("stats.rules_set", book=self.b, rules={"praise": ["peak"], "complaint": "meh, mid"})
        self.x("stats.comments_add", book=self.b, text="this is peak\n\nkinda mid")
        f = self.x("stats.feedback", book=self.b)
        self.assertEqual(f["counts"]["praise"], 1)
        self.assertEqual(f["counts"]["complaint"], 1)
        self.assertEqual(f["rules"]["complaint"], ["meh", "mid"])
        self.x("stats.rules_set", book=self.b, rules=None)
        self.assertEqual(self.x("stats.feedback", book=self.b)["rules"], stats.DEFAULT_RULES)
        self.assertIn("error", self.x("stats.rules_set", book=self.b, rules={"praise": 5}))


class WritingTests(Base):
    def test_word_log_records_once_a_day_and_counts_real_growth(self):
        b = app.Book(self.book)
        d1 = dt.date(2026, 12, 1)
        stats.record_words(b, d1)
        p = self.book / "app" / "wordlog.json"
        m = p.stat().st_mtime_ns
        time.sleep(0.02)
        stats.record_words(b, d1)
        self.assertEqual(p.stat().st_mtime_ns, m)  # unchanged: no write
        log = store.read(p)
        log["days"]["2026-12-02"] = {"words": log["days"]["2026-12-01"]["words"] + 500, "chapters": 5}
        log["days"]["2026-12-03"] = {"words": log["days"]["2026-12-02"]["words"] + 300, "chapters": 5}
        log["days"]["2026-12-06"] = {"words": log["days"]["2026-12-03"]["words"] - 100, "chapters": 5}
        store.write(p, log)
        days = stats.word_days(store.read(p))
        self.assertIsNone(days[0]["delta"])
        self.assertEqual([x["delta"] for x in days[1:]], [500, 300, -100])
        self.assertEqual(days[3]["span"], 3)
        self.assertEqual(stats.streak(days, dt.date(2026, 12, 3)), {"current": 2, "best": 2})
        self.assertEqual(stats.streak(days, dt.date(2026, 12, 6))["current"], 0)

    def test_writing_view_measures_drift_and_forecast(self):
        w = self.x("stats.writing", book=self.b, n=4)
        self.assertTrue((self.book / "app" / "wordlog.json").is_file())
        self.assertEqual(w["totals"]["chapters"], 4)
        self.assertFalse(w["drift"]["enough"])
        self.assertEqual(w["drift"]["need"], 10)
        self.assertEqual(len(w["quality"]), 4)
        self.assertEqual(w["missing"], 0)
        self.assertEqual(self.x("stats.writing", book=self.b, n=0)["quality"], [])
        self.assertIn(w["forecast"]["target_source"], ("the outline and plan", None))
        cache = store.read(self.book / "app" / "stats-cache.json")
        self.assertEqual(set(cache["ch"]), {"1", "2", "3", "4"})
        nums = {n: {"words": 1000, "phrase_per_1k": 1.0, "contrast_per_1k": 0, "fragment_per_1k": 2,
                    "sentence_cv": 0.8, "audit_flags": 1} for n in range(1, 13)}
        for n in range(8, 13):
            nums[n] = {**nums[n], "phrase_per_1k": 2.0, "contrast_per_1k": 1.0}
        d = stats.drift(nums)
        rows = {r["key"]: r for r in d["rows"]}
        self.assertTrue(d["enough"])
        self.assertTrue(rows["phrase_per_1k"]["moved"])
        self.assertTrue(rows["contrast_per_1k"]["moved"])
        self.assertFalse(rows["words"]["moved"])

    def test_measure_is_budgeted_and_cached(self):
        b = app.Book(self.book)
        m0 = stats.measure(b, budget=0)
        self.assertEqual(len(m0["nums"]), 1)  # the budget check runs after the first chapter
        self.assertEqual(m0["missing"], 3)
        self.assertEqual(stats.measure(b)["missing"], 0)
        with mock.patch.object(stats.audit, "check_text", side_effect=AssertionError("re-measured")):
            self.assertEqual(len(stats.measure(b)["nums"]), 4)
        self.assertEqual(self.x("stats.measure", book=self.b, seconds=5)["missing"], 0)

    def test_pace_and_forecast_say_their_basis(self):
        today = dt.date(2026, 12, 10)
        days = [{"date": "2026-12-05", "words": 0, "chapters": 0, "delta": None, "span": None, "dch": None},
                {"date": "2026-12-08", "words": 3000, "chapters": 2, "delta": 3000, "span": 3, "dch": 2},
                {"date": "2026-12-10", "words": 4500, "chapters": 3, "delta": 1500, "span": 2, "dch": 1}]
        p = stats._pace(days, [], today)
        self.assertEqual(p["source"], "log")
        self.assertAlmostEqual(p["words"], 900)
        self.assertIn("daily log", p["basis"])
        self.assertIsNone(stats._pace([], [], today))
        files = [{"date": "2026-12-01", "chapters": 1, "words": 1000}, {"date": "2026-12-04", "chapters": 1, "words": 1000},
                 {"date": "2026-12-09", "chapters": 2, "words": 2000}]
        self.assertIn("file dates", stats._pace([], files, today)["basis"])


class GoalsTests(Base):
    def test_items_validate_and_goals_estimate(self):
        bad = [("goals", {"metric": "fame", "target": 5}), ("goals", {"metric": "words", "target": -1}),
               ("goals", {"metric": "words", "target": 10, "by": "soon"}), ("experiments", {"title": "", "start": 1}),
               ("experiments", {"title": "x", "start": 5, "end": 2}), ("income", {"month": "2026-13", "platform": "x", "amount": 1}),
               ("income", {"month": "2026-12", "platform": "", "amount": 1}), ("income", {"month": "2026-12", "platform": "x", "amount": 1, "currency": "dollars"}),
               ("nope", {})]
        for kind, item in bad:
            self.assertIn("error", self.x("stats.item_save", book=self.b, kind=kind, item=item), (kind, item))
        self.x("stats.item_save", book=self.b, kind="goals", item={"metric": "words", "target": 100000, "by": "2027-06-01"})
        self.x("stats.item_save", book=self.b, kind="goals", item={"metric": "views", "target": 5000})
        for m, plat, a, c in (("2026-11", "WebNovel", 12.5, "USD"), ("2026-12", "WebNovel", 20, "USD"), ("2026-12", "Patreon", 30, "EUR")):
            self.x("stats.item_save", book=self.b, kind="income", item={"month": m, "platform": plat, "amount": a, "currency": c})
        g = self.x("stats.goals", book=self.b)
        user = [x for x in g["goals"] if not x.get("auto")]
        self.assertEqual(len(user), 2)
        views = next(x for x in user if x["metric"] == "views")
        self.assertIsNone(views["current"])
        self.assertIsNone(views["eta"])
        self.assertTrue(any(x.get("auto") and x["metric"] == "words" for x in g["goals"]))
        self.assertEqual(g["income_totals"]["USD"]["total"], 32.5)
        self.assertEqual(g["income_totals"]["EUR"]["platforms"], {"Patreon": 30})
        iid = g["income"][0]["id"]
        self.x("stats.item_delete", book=self.b, kind="income", id=iid)
        self.assertEqual(len(self.x("stats.goals", book=self.b)["income"]), 2)

    def test_experiment_needs_three_chapters_each_side(self):
        write_metrics(self.book, [(n, 1000 - n * 10, 1, None) for n in range(1, 13)])
        self.x("stats.item_save", book=self.b, kind="experiments", item={"title": "short hooks", "start": 7, "end": 10})
        self.x("stats.item_save", book=self.b, kind="experiments", item={"title": "tiny", "start": 3, "end": 3})
        ex = {e["title"]: e["result"] for e in self.x("stats.goals", book=self.b)["experiments"]}
        self.assertTrue(ex["short hooks"]["enough"])
        self.assertEqual((ex["short hooks"]["during_n"], ex["short hooks"]["before_n"]), (4, 4))
        self.assertFalse(ex["tiny"]["enough"])
        self.assertNotIn("diff", ex["tiny"])


class AuditTests(Base):
    """Damaged files and edge cases."""

    def test_p3_damaged_wordlog_keeps_the_four_screens_open(self):
        f = self.book / "app" / "wordlog.json"
        f.parent.mkdir(exist_ok=True)
        for text in ('{"days": {"2026-01-01"', '{"days": [1, 2]}', '{"days": {"2026-01-01": {"words": "x"}, "2026-01-02": {}}}'):
            f.write_text(text, encoding="utf-8")
            for name in ("stats.readers", "stats.writing", "stats.goals", "stats.words"):
                self.assertNotIn("error", self.x(name, book=self.b), (name, text))
        f.write_text('{"days": {', encoding="utf-8")
        r = self.x("stats.writing", book=self.b)
        self.assertIn("wordlog.json", r["_damaged"][0]["message"])
        self.assertEqual(f.read_text(encoding="utf-8"), '{"days": {')

    def test_p8_a_chapter_that_is_not_utf8_does_not_close_writing(self):
        p = self.book / "chapters" / "0002.md"
        p.write_bytes(b"---\ntitle: Caf\xe9\n---\nThe caf\xe9 was open. He went in.\n")
        for _ in range(2):  # the second time from the cache
            r = self.x("stats.writing", book=self.b)
            self.assertNotIn("error", r)
            self.assertEqual(r["missing"], 0)
            self.assertIn("Chapter 2 is not saved as UTF-8", r["note"])
        p.write_text("---\ntitle: T\n---\nThe caf\u00e9 was open.\n", encoding="utf-8")
        self.assertIsNone(self.x("stats.writing", book=self.b)["note"])

    def test_p9_a_target_too_far_away_has_no_date(self):
        today = dt.date.today()
        tot = stats.book_totals(app.Book(self.book))
        days = {(today - dt.timedelta(days=k)).isoformat(): {"words": tot["words"] - k, "chapters": tot["chapters"] - (k > 5)}
                for k in range(10)}
        store.write(store.book_file(self.book, "wordlog"), {"days": days})
        self.assertNotIn("error", self.x("stats.item_save", book=self.b, kind="goals",
                                          item={"metric": "words", "target": 10 ** 10, "by": "2030-01-01"}))
        r = self.x("stats.goals", book=self.b)
        self.assertNotIn("error", r)
        g = next(x for x in r["goals"] if x["target"] == 10 ** 10)
        self.assertIsNone(g["eta"])
        self.assertIs(g["on_track"], False)
        self.assertIn("More than 100 years away", g["basis"])
        with open(self.book / "book.yaml", "a", encoding="utf-8") as f:
            f.write("\ntarget_chapters: 9000000000\n")
        w = self.x("stats.writing", book=self.b)
        self.assertNotIn("error", w)
        self.assertIsNone(w["forecast"]["date"])
        self.assertIn("100 years", w["forecast"]["basis"])

    def test_py2_an_open_quote_never_swallows_rows(self):
        f = metrics.path(Book(self.book))
        f.parent.mkdir(exist_ok=True)
        cases = ('chapter,views,notes\n1,10,a\n2,20,"open\n3,30,b\n4,40,c\n',       # open to the end of the file
                 'chapter,views,notes\n1,10,a\n2,20,"open\n3,30,b\n4,40,"c"\n',     # closed by a later row's quote
                 'chapter;views\n1;10\n2;20\n')                                     # no chapter column
        for text in cases:
            f.write_text(text, encoding="utf-8")
            with self.assertRaises(BookError):
                metrics.load(Book(self.book))
            r = self.x("stats.import_save", book=self.b, text="chapter,views\n5,50")
            self.assertIn("chapters.csv", r["error"])
            self.assertEqual(f.read_text(encoding="utf-8"), text)                   # never saved over
        r = self.x("stats.import_preview", book=self.b, text=cases[0])
        self.assertIn("quote mark", r["fatal"])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            cli.main(["--book", self.b, "status"])
        self.assertIn("Metrics: ", out.getvalue())                                  # PY8: status still ends with lint
        self.assertIn("Lint: ", out.getvalue())

    def test_py2_good_tables_with_quotes_still_read(self):
        f = metrics.path(Book(self.book))
        f.parent.mkdir(exist_ok=True)
        f.write_text('chapter,views,notes\n1,10,"The ""Gate"", twice"\n2,20,The "Gate"\n3,30,"two\nlines"\n'
                     , encoding="utf-8")
        rows = metrics.load(Book(self.book))
        self.assertEqual([rows[n]["notes"] for n in (1, 2, 3)], ['The "Gate", twice', 'The "Gate"', "two\nlines"])
        f.write_text('chapter,views,notes\n1,10,"Gate" opens\n2,20,x\n', encoding="utf-8")  # sloppy, but loses nothing
        rows = metrics.load(Book(self.book))
        self.assertEqual((rows[1]["notes"], rows[2]["views"]), ("Gate opens", "20"))

    def test_py7_a_sheet_in_an_unknown_encoding_is_told_in_plain_words(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("xl/worksheets/sheet1.xml", '<?xml version="1.0" encoding="shift_jis"?><worksheet/>')
        r = self.x("stats.import_preview", book=self.b, b64=base64.b64encode(buf.getvalue()).decode(), filename="a.xlsx")
        self.assertIn("not a readable spreadsheet", r["fatal"])

    def test_p14_import_errors_are_plain_words(self):
        big = "chapter,views\n1,\"" + "x" * 140000
        cases = [dict(text=big), dict(b64=base64.b64encode(b"PK\x03\x04 broken").decode(), filename="a.xlsx")]
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("xl/worksheets/sheet1.xml", "<worksheet><row")
        cases.append(dict(b64=base64.b64encode(buf.getvalue()).decode(), filename="b.xlsx"))
        for c in cases:
            for name in ("stats.import_preview", "stats.import_save"):
                r = self.x(name, book=self.b, **c)
                msg = r.get("fatal") or r.get("error")
                self.assertTrue(msg)
                for raw in ("field larger", "token", "unexpected error", "Error"):
                    self.assertNotIn(raw, msg)
        self.assertFalse(metrics.path(app.Book(self.book)).exists())

    def test_p14_p15_chapters_csv_damaged_or_open_in_excel(self):
        write_metrics(self.book, [(1, 100), (2, 80)])
        f = metrics.path(app.Book(self.book))
        before = f.read_bytes()
        real = os.replace

        def locked(a, b, **k):
            if Path(b) == f:
                raise PermissionError(13, "Permission denied")
            return real(a, b, **k)
        with mock.patch.object(metrics.os, "replace", side_effect=locked), \
                mock.patch.object(metrics.time, "sleep"):
            r = self.x("stats.import_save", book=self.b, text="chapter,views\n3,50")
        self.assertIn("open in another program", r["error"])
        self.assertEqual(f.read_bytes(), before)
        self.assertEqual([p.name for p in f.parent.iterdir()], [f.name])  # no temp file left
        r = self.x("stats.import_save", book=self.b, text="chapter,views\n3,50")
        self.assertEqual(r["count"], 1)
        self.assertEqual(sorted(self.csv_rows()), [1, 2, 3])
        self.assertTrue(f.read_bytes().startswith(b"\xef\xbb\xbf"))
        f.write_text('chapter,views\n1,"' + "x" * 140000, encoding="utf-8")
        self.assertNotIn("error", self.x("stats.readers", book=self.b))
        r = self.x("stats.import_save", book=self.b, text="chapter,views\n3,50")
        self.assertIn("quote mark", r["error"])
        self.assertNotIn("unexpected", r["error"])


class TrackTests(Base):
    def test_needs_confirm_and_never_starts_in_dry_mode(self):
        with mock.patch.object(subprocess, "Popen", side_effect=AssertionError("started a process")):
            self.assertIn("confirm", self.x("stats.track_start")["error"])
            r = self.x("stats.track_start", confirmed=True)
            self.assertFalse(r["started"])
            self.assertTrue(r["dry"])
            self.assertIn("track", r["command"])

    def test_fresh_lock_or_running_research_refuses(self):
        live = app.Api(dry_scrape=False)
        live._scrape = mock.Mock()
        live._scrape.status.return_value = {"running": False}
        lock = self.tmp / "proj" / "scraper" / ".run.lock"
        lock.write_text("run pid 1", encoding="utf-8")
        with mock.patch.object(subprocess, "Popen", side_effect=AssertionError("started a process")):
            self.assertIn("Another collector", live.x("stats.track_start", {"confirmed": True})["error"])
            os.utime(lock, (time.time() - 3 * 3600,) * 2)
            live._scrape.status.return_value = {"running": True}
            self.assertIn("research run", live.x("stats.track_start", {"confirmed": True})["error"])
            live._scrape.status.return_value = {"running": False}
            self.assertIn("run.ps1 not found", live.x("stats.track_start", {"confirmed": True})["error"])
        self.assertFalse(self.x("stats.track_status")["running"])
        self.assertTrue(self.x("stats.readers", book=self.b)["lock"]["fresh"] is False)

    def test_nothing_starts_while_it_is_unknown_whether_a_run_is_going(self):
        live = app.Api(dry_scrape=False)
        live._scrape = mock.Mock()
        live._scrape.status.side_effect = RuntimeError("no answer")
        with mock.patch.object(stats.RUNNER, "start", side_effect=AssertionError("started a run")):
            self.assertIn("Could not check for a running research run", live.x("stats.track_start", {"confirmed": True})["error"])
            live._scrape.status.side_effect = None
            live._scrape.status.return_value = {"running": False}
            lock = self.tmp / "proj" / "scraper" / ".run.lock"
            real = Path.stat

            def stat(p, *a, **k):
                if p == lock:
                    raise PermissionError(13, "locked")
                return real(p, *a, **k)
            with mock.patch.object(Path, "stat", stat):
                self.assertIn("Could not check whether another collector", live.x("stats.track_start", {"confirmed": True})["error"])

    def test_a_run_that_does_not_stop_is_not_called_stopped(self):
        p = mock.Mock(pid=0)
        p.poll.return_value = None
        p.wait.side_effect = subprocess.TimeoutExpired("x", 1)
        run = stats.TrackRunner()
        run.proc = p
        with mock.patch.object(stats.subprocess, "run"):
            self.assertIn("still running", run.stop()["error"])
        p.kill.assert_called_once()


class EmptyAndScaleTests(Base):
    def test_every_view_works_on_an_empty_book(self):
        e = str(self.empty)
        r = self.x("stats.readers", book=e)
        self.assertEqual(r["table"]["rows"], [])
        self.assertTrue(r["series"]["empty"])
        self.assertEqual(self.x("stats.works", book=e, n=0)["chapters"], [])
        self.assertEqual(self.x("stats.feedback", book=e, n=0)["items"], [])
        w = self.x("stats.writing", book=e, n=0)
        self.assertEqual(w["totals"], {"words": 0, "chapters": 0})
        self.assertIsNone(w["forecast"])
        self.assertNotIn("error", self.x("stats.goals", book=e))

    def test_1200_chapter_book_under_a_second_per_view(self):
        big = self.tmp / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        self.extra.append(big)
        write_metrics(big, [(n, 100000 - n * 50, n % 7, 70 + n % 20) for n in range(1, 1201)])
        api = app.Api(dry_scrape=True)
        api._entry(str(big))                 # the app has the book open already
        # warm the chapter word cache like Overview does, on the app's own Book
        stats.book_totals(api._entry(str(big))["book"])
        api._entry(str(big))["book"].chapter_numbers()
        api.x("settings.get", {})            # the first action imports the feature modules
        for name, kw in (("stats.readers", {}), ("stats.works", {"n": 1200}), ("stats.feedback", {"n": 600}),
                         ("stats.goals", {}), ("stats.writing", {"n": 1200}), ("stats.writing", {"n": 300})):
            t0 = time.perf_counter()
            r = api.x(name, {"book": str(big), **kw})
            took = time.perf_counter() - t0
            self.assertNotIn("error", r, name)
            self.assertLess(took, 1.0, f"{name} took {took:.2f}s")
        w = api.x("stats.writing", {"book": str(big), "n": 1200})
        self.assertGreater(w["missing"], 0)  # budgeted: the rest is measured from the button
        wk = api.x("stats.works", {"book": str(big), "n": 1200})
        self.assertTrue(wk["length"]["ranked"])


@unittest.skipUnless(NODE, "node not installed")
class PageTests(unittest.TestCase):
    def test_page_module_parses(self):
        r = subprocess.run([NODE, "--check", str(HERE.parent / "novelkit" / "page" / "10-stats.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_css_has_no_scrollbar_overrides_or_hard_colours(self):
        css = (HERE.parent / "novelkit" / "page" / "10-stats.css").read_text(encoding="utf-8")
        self.assertNotIn("scrollbar-width", css)
        self.assertNotIn("scrollbar-color", css)
        self.assertNotRegex(css, r"#[0-9a-fA-F]{3,6}\b")


if __name__ == "__main__":
    unittest.main()
