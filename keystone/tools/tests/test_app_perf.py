"""The app's Python side: crash fixes for odd files and the speed-ups (memo, scandir stats, lazy cache, fast lint),
which must not change any output. No window is opened and nothing is scraped."""
from __future__ import annotations

import itertools
import json
import os
import random
import shutil
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, research, viewer  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.lint import _name_issues, _norm, _within_one_edit, edit_distance  # noqa: E402
from novelkit.model import Issue  # noqa: E402

DEMO = HERE / "fixtures" / "demo"


def copy_demo(dest: Path) -> Path:
    shutil.copytree(DEMO, dest, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html", "metrics"))
    return dest


class TempCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.book = copy_demo(self.tmp / "book")

    def tearDown(self):
        self._tmp.cleanup()

    def api(self, paths=None):
        paths = paths or [self.book]
        patches = [mock.patch.object(app, "list_books", return_value=list(paths)),
                   mock.patch.object(app, "DEMO", self.tmp / "no-demo")]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        return app.Api(dry_scrape=True)


class BugFixTests(TempCase):
    def test_locked_book_yaml_does_not_break_books(self):
        api = self.api()
        with mock.patch.object(app, "Book", side_effect=PermissionError("locked")):
            out = api.books()
        self.assertNotIn("error", out)
        self.assertEqual(out["books"][0]["label"], "book")

    def test_arc_cast_that_is_not_a_list(self):
        p = self.book / "outline" / "arcs.yaml"
        p.write_text(p.read_text(encoding="utf-8").replace("cast: [lin-feng, old-wu]", "cast: 5"), encoding="utf-8")
        data = viewer.bible_data(Book(self.book))
        self.assertTrue(data["graph"]["nodes"])

    def test_bad_metrics_csv_does_not_mark_the_novel_broken(self):
        (self.book / "metrics").mkdir()
        csv = self.book / "metrics" / "chapters.csv"
        for raw in (b"chapter,views\n1,10\x00\n", b"chapter,views\n1,\x81\x8d\n",
                    b"chapter,views,rating\n1,nan,inf\n2,inf,4\n"):
            csv.write_bytes(raw)
            out = viewer.library_data([self.book])
            self.assertNotIn("error", out["books"][0], raw)
            self.assertEqual(out["totals"]["broken"], 0)
        self.assertEqual(out["books"][0]["reader"], {"chapters": 2, "rating": 4.0})
        csv.write_text("chapter,views\n1,100\n2,50\n", encoding="utf-8")  # good files are read as before
        self.assertEqual(viewer.library_data([self.book])["books"][0]["reader"],
                         {"chapters": 2, "views": 150, "retention": 0.5})

    def test_bad_number_setting_falls_back_to_default(self):
        with open(self.book / "book.yaml", "a", encoding="utf-8") as f:
            f.write("stale_thread_after: abc\ndue_soon_window: [1]\nlint_ignore: 5\n")
        book = Book(self.book)
        self.assertEqual(book.config["stale_thread_after"], 60)
        self.assertEqual(book.config["due_soon_window"], 10)
        self.assertEqual(book.config["lint_ignore"], [])
        data = viewer.bible_data(book)
        msgs = [i["msg"] for i in data["issues"] if i["code"] == "load-error"]
        self.assertTrue(any("stale_thread_after" in m for m in msgs), msgs)
        self.assertEqual(data["config"]["stale_thread_after"], 60)

    def test_valid_number_settings_are_kept_as_written(self):
        with open(self.book / "book.yaml", "a", encoding="utf-8") as f:
            f.write("stale_thread_after: '45'\nlength_tolerance: 0.3\n")
        book = Book(self.book)
        self.assertEqual(book.config["stale_thread_after"], "45")
        self.assertEqual(book.load_errors, [])

    def test_unwrapped_api_methods_return_errors(self):
        api = self.api()
        with mock.patch.object(app, "_log"):
            with mock.patch.object(research, "read_note", side_effect=OSError("disk")):
                self.assertIn("error", api.research_note("x"))
            with mock.patch.object(api._scrape, "status", side_effect=RuntimeError("x")):
                self.assertIn("error", api.scrape_status())
            with mock.patch.object(research, "scheduled_task", side_effect=RuntimeError("x")):
                self.assertIn("error", api.scrape_task())
        with mock.patch.object(app.keywin.os, "startfile") as op:
            for bad in ("https://www.webnovel.com/book/x\x00y", "https://www.webnovel.com/book/x\ty"):
                self.assertIn("error", api.open_url(bad))
            self.assertEqual(op.call_count, 0)

    def test_scrape_console_that_cannot_be_opened(self):
        runner = research.ScrapeRunner(dry_run=True)
        runner.console = self.tmp  # a folder: open() fails
        out = runner.start("quick")
        self.assertIn("error", out)
        self.assertEqual(runner.status(), {"running": False, "job": None})

    def test_old_scrape_consoles_are_removed(self):
        old, new, other = (self.tmp / "novelkit-scrape-1.log", self.tmp / "novelkit-scrape-2.log",
                           self.tmp / "novelkit-scrape-x.log")
        for p in (old, new, other):
            p.write_text("x", encoding="utf-8")
        past = time.time() - 3 * 86400
        os.utime(old, (past, past))
        os.utime(other, (past, past))
        research._clean_old_consoles(keep=self.tmp / "novelkit-scrape-9.log")
        self.assertEqual((old.exists(), new.exists(), other.exists()), (False, True, True))

    def test_log_appends_and_stays_small(self):
        log = self.tmp / "app.log"
        with mock.patch.object(app, "LOG", log), mock.patch.object(app, "LOG_CAP", 3000):
            for i in range(40):
                try:
                    raise ValueError(f"error number {i}")
                except ValueError:
                    app._log()
        text = log.read_text(encoding="utf-8")
        self.assertIn("error number 39", text)
        self.assertIn("error number 38", text)
        self.assertLess(len(text), 3000)
        self.assertTrue(text.startswith("--- "))


class ResearchRobustnessTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.scraper = Path(self._tmp.name) / "scraper"
        good = {"board": "novel/season/power_rank", "rank": 1, "book_id": "1", "title": "A", "genre": "Fantasy",
                "tags": ["ACTION"]}
        self.good = good
        for day in ("2026-12-10", "2026-12-14", "2026-12-15"):
            (self.scraper / "data" / day).mkdir(parents=True)
            (self.scraper / "data" / day / "status.json").write_text('{"state": "complete"}', encoding="utf-8")
            (self.scraper / "data" / day / "entries.json").write_text(json.dumps([good]), encoding="utf-8")
        research._cache.pop(("json", str(self.scraper / "data" / "2026-12-14" / "entries.json")), None)

    def tearDown(self):
        self._tmp.cleanup()

    def test_one_bad_file_or_row_does_not_darken_the_tab(self):
        d = self.scraper / "data"
        (d / "2026-12-14" / "entries.json").write_text('[{"board": "x", "rank"', encoding="utf-8")  # half written
        (d / "2026-12-10" / "status.json").write_text("[1, 2]", encoding="utf-8")
        rows = [self.good, {"rank": 2, "book_id": "2"}, "junk", {**self.good, "book_id": "3", "rank": "4"},
                {**self.good, "book_id": "5", "tags": None, "genre": None},
                {**self.good, "book_id": "6", "genre": ["x"], "tags": "SOLO"}]
        (d / "2026-12-15" / "entries.json").write_text(json.dumps(rows), encoding="utf-8")
        out = research.research_data(scraper=self.scraper, books=[], root=Path(self._tmp.name))
        self.assertEqual(out["latest"]["rows"], 4)
        ranks = {r["book_id"]: r["rank"] for r in out["board_rows"]["novel/season/power_rank"]}
        self.assertEqual(ranks, {"1": 1, "3": 4, "5": 1, "6": 1})
        self.assertEqual(out["snapshots"][0]["state"], "?")

    def test_entries_are_reused_until_the_file_changes(self):
        p = self.scraper / "data" / "2026-12-15" / "entries.json"
        a = research._entries(p)
        self.assertIs(research._entries(p), a)
        p.write_text(json.dumps([self.good, {**self.good, "book_id": "2"}]), encoding="utf-8")
        os.utime(p, ns=(time.time_ns() + 10**9, time.time_ns() + 10**9))
        self.assertEqual(len(research._entries(p)), 2)


class LintSpeedTests(unittest.TestCase):
    def test_within_one_edit_matches_edit_distance(self):
        rnd = random.Random(7)
        for la, lb in itertools.product(range(7), repeat=2):
            for _ in range(200):
                a = "".join(rnd.choice("ab c") for _ in range(la))
                b = "".join(rnd.choice("ab c") for _ in range(lb))
                self.assertEqual(_within_one_edit(a, b), edit_distance(a, b, 1) <= 1, (a, b))

    def test_name_issues_same_as_all_pairs(self):
        rnd = random.Random(3)
        ents = {}
        for i in range(120):
            name = "".join(rnd.choice("aeiknrt") for _ in range(rnd.randint(3, 7)))
            ents[f"e{i}"] = {"id": f"e{i}", "type": "character", "name": name,
                             "aliases": [name[::-1]] if i % 3 == 0 else []}
        story = mock.Mock(entities=ents)
        got = [i.as_dict() for i in _name_issues(story)]
        # the old all-pairs loop
        owners = {}
        for e in ents.values():
            for nm in {e["name"], *e["aliases"]}:
                if _norm(nm):
                    owners.setdefault(_norm(nm), set()).add(e["id"])
        want = []
        for n, ids in sorted(owners.items()):
            if len(ids) > 1:
                want.append(Issue("warn", "name-clash", f"'{n}' is a name or alias of {', '.join(sorted(ids))}",
                                  ref=n).as_dict())
        names = sorted(owners)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                if len(a) < 4 or len(b) < 4 or owners[a] & owners[b] or abs(len(a) - len(b)) > 1:
                    continue
                if edit_distance(a, b, 1) <= 1:
                    want.append(Issue("info", "name-near",
                                      f"'{a}' ({', '.join(sorted(owners[a]))}) and '{b}' "
                                      f"({', '.join(sorted(owners[b]))}) are one letter apart; readers may mix "
                                      "them up", ref=f"{a}|{b}").as_dict())
        self.assertEqual(got, want)
        self.assertTrue(any(i["code"] == "name-near" for i in got))


class CacheTests(TempCase):
    def test_title_does_not_parse_the_cache(self):
        viewer.bible_data(b := Book(self.book))
        b.save()
        book = Book(self.book)
        self.assertEqual(book.title, Book(self.book).title)
        self.assertIsNone(book.cache._data)

    def test_save_leaves_no_temp_files_and_warm_equals_cold(self):
        b = Book(self.book)
        cold = json.dumps(viewer.bible_data(b))
        b.save()
        self.assertEqual([p.name for p in (self.book / ".cache").iterdir()], ["files.json"])
        warm_book = Book(self.book)
        self.assertEqual(json.dumps(viewer.bible_data(warm_book)), cold)
        self.assertFalse(warm_book.cache.dirty)  # every file was a cache hit through the scandir stats


class MemoTests(TempCase):
    def test_refresh_reuses_and_any_change_rebuilds(self):
        api = self.api()
        path = str(self.book)
        first = api.load(path)
        self.assertEqual(json.dumps(first), json.dumps(viewer.bible_data(Book(self.book))))
        self.assertIs(api.load(path), first)  # nothing changed

        def bump(p: Path):
            future = time.time_ns() + 5 * 10**9
            os.utime(p, ns=(future, future))

        fact = self.book / "facts" / "0002.yaml"
        fact.write_text(fact.read_text(encoding="utf-8").replace("summary:", "summary: Edited.", 1), encoding="utf-8")
        bump(fact)
        second = api.load(path)
        self.assertIsNot(second, first)
        self.assertEqual(json.dumps(second), json.dumps(viewer.bible_data(Book(self.book))))

        extra = self.book / "chapters" / "0099.md"
        extra.write_text("New chapter text.", encoding="utf-8")
        third = api.load(path)
        self.assertIsNot(third, second)
        self.assertIn(99, [c["n"] for c in third["chapters"]])

        extra.rename(self.book / "chapters" / "0098.md")
        fourth = api.load(path)
        self.assertEqual([c["n"] for c in fourth["chapters"]][-1], 98)

        (self.book / "chapters" / "0098.md").unlink()
        fifth = api.load(path)
        self.assertNotIn(98, [c["n"] for c in fifth["chapters"]])
        self.assertEqual(json.dumps(fifth), json.dumps(viewer.bible_data(Book(self.book))))

    def test_library_matches_and_reuses_load(self):
        api = self.api()
        api.load(str(self.book))
        with mock.patch.object(app, "Story", side_effect=AssertionError("rebuilt")):
            lib = api.library()
        self.assertEqual(json.dumps(lib), json.dumps(viewer.library_data([self.book])))

    def test_concurrent_loads_build_once(self):
        api = self.api()
        calls = []
        real = app.Story

        def counting(book):
            calls.append(1)
            time.sleep(0.05)
            return real(book)
        out = []
        with mock.patch.object(app, "Story", side_effect=counting):
            ts = [threading.Thread(target=lambda: out.append(api.load(str(self.book)))) for _ in range(4)]
            for t in ts:
                t.start()
            for t in ts:
                t.join()
        self.assertEqual(len(calls), 1)
        self.assertTrue(all(o is out[0] for o in out))

    def test_broken_book_is_an_error_not_cached(self):
        api = self.api()
        (self.book / "book.yaml").write_text("title: [unclosed", encoding="utf-8")
        self.assertIn("error", api.load(str(self.book)))
        self.assertEqual(api._memo, {})
        lib = api.library()
        self.assertIn("error", lib["books"][0])

    def test_scheduled_task_is_reused_for_a_minute(self):
        api = self.api()
        with mock.patch.object(research, "scheduled_task", return_value={"installed": False}) as st:
            self.assertEqual(api.scrape_task(), {"installed": False})
            self.assertEqual(api.scrape_task(), {"installed": False})
        self.assertEqual(st.call_count, 1)

    def test_chapter_is_what_chapter_info_and_body_give(self):
        api = self.api()
        book = Book(self.book)
        for n in book.chapter_numbers():
            info = book.chapter_info(n) or {"meta": {}}
            self.assertEqual(api.chapter(str(self.book), n),
                             {"n": n, "title": info["meta"].get("title", ""), "body": book.chapter_body(n)})


class OptimizeTests(TempCase):
    """The 2026-12-21 speed-ups: the same answers as before, and every cache rebuilt by exactly the files it reads."""

    def test_allowed_is_the_find_books_set(self):
        other = copy_demo(self.tmp / "other")
        api = self.api([self.book])
        api._allowed(str(self.book))
        api._allowed(str(self.book) + os.sep)                     # same folder, other spelling
        for bad in (other, self.tmp, self.tmp / "nope", DEMO):     # DEMO is patched away in self.api
            with self.assertRaises(app.BookError):
                api._allowed(str(bad))
        with mock.patch.object(app, "DEMO", DEMO):
            api._allowed(str(DEMO))                                # the demo counts while it has a book.yaml
            self.assertIn(str(DEMO), [b["path"] for b in app.find_books()])
        with mock.patch.object(app, "DEMO", other / "gone"):
            with self.assertRaises(app.BookError):
                api._allowed(str(other / "gone"))

    def test_one_allowed_check_per_path_per_action(self):
        from novelkit import features
        api = self.api()
        ctx = features.Ctx(api)
        with mock.patch.object(app.Api, "_allowed", wraps=app.Api._allowed) as chk:
            ctx.book(str(self.book))
            ctx.story(str(self.book))
            ctx.issues(self.book)
            self.assertEqual(chk.call_count, 1)
            features.Ctx(api).book(str(self.book))               # a new action checks again
            self.assertEqual(chk.call_count, 2)
        with self.assertRaises(app.BookError):
            ctx.book(str(self.tmp))

    def test_warm_up_fills_the_memo_and_edits_still_rebuild(self):
        api = self.api()
        app._warm(api).join(30)
        with mock.patch.object(app, "Story", side_effect=AssertionError("rebuilt")):
            first = api.load(str(self.book))
            self.assertNotIn("error", first)
            api.library()
        ch = sorted((self.book / "chapters").glob("*.md"))[0]
        ch.write_text(ch.read_text(encoding="utf-8") + "\nOne more line.\n", encoding="utf-8")
        self.assertIsNot(api.load(str(self.book)), first)

    def test_research_is_kept_until_an_input_changes(self):
        root = self.tmp / "proj"
        sc = root / "scraper"
        day = sc / "data" / "2026-12-15"
        day.mkdir(parents=True)
        good = {"board": "novel/season/power_rank", "rank": 1, "book_id": "1", "title": "A", "genre": "Fantasy",
                "tags": ["ACTION"]}
        (day / "status.json").write_text('{"state": "complete"}', encoding="utf-8")
        (day / "entries.json").write_text(json.dumps([good]), encoding="utf-8")
        (root / "reports").mkdir()
        shutil.copy2(research.SCRAPER / "wn_report.py", sc / "wn_report.py")
        api = self.api()
        with mock.patch.object(research, "SCRAPER", sc), mock.patch.object(research, "ROOT", root):
            calls = []
            real = research.research_data
            with mock.patch.object(research, "research_data", side_effect=lambda *a, **k: calls.append(1) or real(*a, **k)):
                a = api.research()
                self.assertIs(api.research(), a)
                self.assertEqual(len(calls), 1)
                self.assertEqual(a["latest"]["rows"], 1)
                (day / "entries.json").write_text(json.dumps([good, {**good, "book_id": "2"}]), encoding="utf-8")
                self.assertEqual(api.research()["latest"]["rows"], 2)      # scraper data edited
                (root / "reports" / "note.md").write_text("# n", encoding="utf-8")
                self.assertEqual([n["title"] for n in api.research()["notes"]], ["note"])  # a new note
                y = self.book / "book.yaml"
                y.write_text(y.read_text(encoding="utf-8") + "\ntags: [Revenge]\n", encoding="utf-8")
                self.assertIn("Revenge", api.research()["mine"][0]["tags"])  # my book's tags
                (sc / "README.md").write_text("x", encoding="utf-8")
                self.assertTrue(api.research()["readme"])
                self.assertEqual(len(calls), 5)
                self.assertIs(api.research(), api.research())


class RenderTests(unittest.TestCase):
    def test_every_lt_in_the_data_blob_is_escaped(self):
        data = {"t": "a <!-- b <script>x</script> </SCRIPT c", "n": [1, "<"]}
        page = viewer.render_page("T", data)
        start = page.index("let D=") + len("let D=")
        blob = page[start:page.index(",E={};", start)]
        self.assertNotIn("<", blob)
        self.assertEqual(json.loads(blob), data)


if __name__ == "__main__":
    unittest.main()
