"""Tests for the desktop app's Python side (no window is opened)."""
from __future__ import annotations

import contextlib
import io
import json
import re
import shutil
import subprocess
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
from novelkit.book import Book  # noqa: E402
from novelkit.viewer import bible_data, render_page  # noqa: E402


class AppApiTests(unittest.TestCase):
    def test_demo_book_is_listed_when_no_real_books(self):
        with mock.patch.object(app, "list_books", return_value=[]):
            books = app.find_books()
        self.assertEqual([Path(b["path"]) for b in books], [app.DEMO])
        self.assertIn("demo", books[0]["label"].lower())

    def test_real_books_come_first_and_current_wins(self):
        tmp = Path(tempfile.mkdtemp())
        try:
            for slug in ("a", "b"):
                shutil.copytree(app.DEMO, tmp / slug, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
            (tmp / ".current").write_text("b", encoding="utf-8")
            with mock.patch.object(app, "list_books", return_value=[tmp / "a", tmp / "b"]), \
                    mock.patch.object(app, "BOOKS_DIR", tmp):
                books = app.find_books()
                self.assertEqual([Path(b["path"]).name for b in books], ["a", "b", "demo"])
                self.assertEqual(Path(app.default_book(books)).name, "b")
                (tmp / ".current").unlink()
                self.assertEqual(Path(app.default_book(books)).name, "a")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_a_book_that_cannot_be_opened_is_logged_once(self):
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "bad"
            bad.mkdir()
            (bad / "book.yaml").write_text("title: [unclosed\n", encoding="utf-8")
            with mock.patch.object(app, "list_books", return_value=[bad]), mock.patch.object(app, "_log") as log:
                self.assertEqual([app.find_books()[0]["label"] for _ in range(3)], ["bad"] * 3)
                self.assertEqual(log.call_count, 1)
                self.assertIn("bad can't be opened: book.yaml: YAML error", log.call_args[0][0])
                (bad / "book.yaml").write_text("title: Mended\n", encoding="utf-8")
                self.assertEqual(app.find_books()[0]["label"], "Mended")
                (bad / "book.yaml").write_text("title: [unclosed\n", encoding="utf-8")
                app.find_books()
                self.assertEqual(log.call_count, 2)

    def test_load_matches_bible_data(self):
        # pinned to the demo book: a real book in books/ may have no ingested chapters yet
        with mock.patch.object(app, "list_books", return_value=[]):
            self._test_load_matches_bible_data()

    def _test_load_matches_bible_data(self):
        api = app.Api()
        path = api.books()["current"]
        got = api.load(path)
        want = bible_data(Book(path))
        self.assertEqual(got["title"], want["title"])
        self.assertEqual(got["upto"], want["upto"])
        self.assertEqual(len(got["entities"]), len(want["entities"]))
        self.assertGreater(got["upto"], 0)

    def test_load_refuses_paths_that_are_not_listed_books(self):
        out = app.Api().load(str(HERE))
        self.assertIn("error", out)

    def test_chapter_returns_prose_and_unknown_chapter_errors(self):
        # pinned to the demo book: a real book in books/ may have no ingested chapters yet
        with mock.patch.object(app, "list_books", return_value=[]):
            self._test_chapter_returns_prose_and_unknown_chapter_errors()

    def _test_chapter_returns_prose_and_unknown_chapter_errors(self):
        api = app.Api()
        path = api.books()["current"]
        ch = api.chapter(path, 1)
        self.assertEqual(ch["n"], 1)
        self.assertTrue(ch["body"])
        self.assertIn("error", api.chapter(path, 9999))
        self.assertIn("error", api.chapter(str(HERE), 1))

    def test_no_books_at_all(self):
        with mock.patch.object(app, "list_books", return_value=[]), mock.patch.object(app, "DEMO", HERE / "nope"):
            self.assertEqual(app.Api().books(), {"books": [], "current": "", "novels": 0})


class FirstPaintTests(unittest.TestCase):
    def test_x38_the_saved_text_size_is_in_the_page_from_the_start(self):
        page = "<html><head></head><body></body></html>"
        for size, want in ((100, None), (120, "--oa-zoom:1.2}")):
            with mock.patch.object(app.feat_settings, "load", return_value={"text_size": size}):
                out = app._first_paint(page)
            self.assertTrue(out == page if want is None else want in out.split("</head>")[0], out)

    def test_x3_a_book_that_cannot_load_gives_a_clear_error(self):
        tmp = Path(tempfile.mkdtemp(prefix="overarch-x3-"))
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        book = tmp / "b"
        shutil.copytree(app.DEMO, book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        (book / "book.yaml").write_text("title: [", encoding="utf-8")
        with mock.patch.object(app, "list_books", return_value=[book]):
            api = app.Api(dry_scrape=True)
            r = api.load(str(book))
            self.assertIn("book.yaml", r["error"])
            with mock.patch.object(app, "Story", side_effect=RuntimeError("")):
                shutil.copy(app.DEMO / "book.yaml", book / "book.yaml")
                self.assertTrue(api.load(str(book))["error"].strip())
            self.assertNotIn("error", api.load(str(book)))                    # repaired: loads again

    def test_py9_a_test_run_never_logs_into_the_project(self):
        self.assertNotIn(app.ROOT, Path(app.LOG).parents)


class SelftestWindowTests(unittest.TestCase):
    """A self-test whose window never opens ends with an error instead of hanging."""

    class Window:
        def __init__(self, up, breaks):
            self.shell, self.ready = mock.Mock(), mock.Mock()
            self.shell.shown.wait.return_value = self.ready.wait.return_value = up
            self.destroy = mock.Mock(side_effect=RuntimeError("Main window failed to start") if breaks else None)

    def test_wait_for_the_window(self):
        app._await_window(self.Window(True, False), .2)
        with self.assertRaisesRegex(RuntimeError, "did not open within 0.2 s"):
            app._await_window(self.Window(False, True), .2)

    def test_a_window_that_never_came_ends_the_process(self):
        w = self.Window(True, False)
        with mock.patch.object(app.os, "_exit") as gone:
            app._close_selftest(w, {"ok": True})
        w.destroy.assert_called_once()
        gone.assert_not_called()
        said = io.StringIO()
        with mock.patch.object(app.os, "_exit") as gone, mock.patch.object(app, "_log"), \
                mock.patch.dict(app._ST, clear=True), contextlib.redirect_stdout(said):
            app._close_selftest(self.Window(False, True), {"ok": False, "why": "no window"})
        gone.assert_called_once_with(1)
        self.assertEqual(json.loads(said.getvalue()), {"ok": False, "why": "no window"})


class PageTests(unittest.TestCase):
    def test_app_page_has_no_embedded_data_and_static_page_has(self):
        page = render_page("T", None, app=True)
        self.assertIn("const APP=true;", page)
        self.assertIn("let D=null,E={};", page)
        self.assertNotIn("__DATA__", page)
        static = render_page("T", bible_data(Book(app.DEMO)))
        self.assertIn("const APP=false;", static)
        self.assertIn('"entities"', static)

    def test_page_script_is_valid_javascript(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node not installed")
        for page in (render_page("T", None, app=True), render_page("T", bible_data(Book(app.DEMO)))):
            js = re.search(r"<script>(.*)</script>", page, re.S).group(1)
            tmp = Path(tempfile.mkdtemp()) / "page.js"
            tmp.write_text(js, encoding="utf-8")
            res = subprocess.run([node, "--check", str(tmp)], capture_output=True, text=True)
            shutil.rmtree(tmp.parent, ignore_errors=True)
            self.assertEqual(res.returncode, 0, res.stderr)

    def test_dark_is_the_default_theme_and_light_is_opt_in(self):
        page = render_page("T", None, app=True)
        css = re.search(r"<style>(.*?)</style>", page, re.S).group(1)
        root = re.search(r":root\{color-scheme:dark;[^}]*\}", css)
        self.assertIsNotNone(root)
        self.assertIn("--canvas:#111115", root.group(0))
        self.assertIn(":root.light{", css)
        self.assertNotIn("prefers-color-scheme", page)  # the OS theme never switches the look
        with mock.patch.dict(app.os.environ, {"OVERARCH_THEME": ""}), \
                mock.patch.object(app.feat_settings, "load", return_value={}):
            self.assertTrue(app._is_dark())
        with mock.patch.dict(app.os.environ, {"OVERARCH_THEME": "light"}):
            self.assertFalse(app._is_dark())

    def test_date_and_time_fields_use_the_apps_own_picker(self):
        page = (Path(__file__).resolve().parents[1] / "novelkit" / "bible_page.html").read_text(encoding="utf-8")
        self.assertIn("input::-webkit-calendar-picker-indicator{display:none!important}", page)
        self.assertIn("HTMLInputElement.prototype.showPicker=", page)
        self.assertIn('m.id="dpmenu"', page)

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_times_are_shown_in_12_hour_form_and_stored_as_before(self):
        kit = Path(__file__).resolve().parents[1] / "novelkit"
        page = (kit / "bible_page.html").read_text(encoding="utf-8")
        core = (kit / "page" / "00-core.js").read_text(encoding="utf-8")
        # the time field draws the clock: its rule is as strong as the date/time rule (calendar) and comes after it
        sel = "input:not(#_):not(#q)"
        self.assertLess(page.index(sel + ":is([type=date],[type=month],[type=time])"), page.index(sel + "[type=time]{background-image:var(--ic-clock)}"))
        parts = [re.search(pat, src, re.M).group(0) for pat, src in (
            (r"^const dpTo12=.*$", page), (r"^function clock\(s\).*$", page), (r"^const when=\(t,sec\)=>.*$", core))]
        js = "\n".join(parts) + """
console.log(JSON.stringify([[0,1,11,12,13,23].map(dpTo12),
 [[12,false],[12,true],[1,false],[1,true],[11,true]].map(([h,p])=>dpFrom12(h,p)),
 [...Array(24).keys()].every(h=>dpFrom12(dpTo12(h),h>=12)===h),
 when("2026-12-22 00:05"),when("2026-12-22 17:31:22"),clock("2026-12-22T12:00")]))"""
        res = subprocess.run([shutil.which("node"), "-e", js], capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertEqual(json.loads(res.stdout), [
            [12, 1, 11, 12, 1, 11], [0, 12, 1, 13, 23], True,
            "2026-12-22 12:05 AM", "2026-12-22 5:31 PM", "2026-12-22 12:00 PM"])
        self.assertNotIn('col("h",24', page)

    def test_standard_scrollbar_properties_only_behind_the_supports_guard(self):
        # In Chromium 121+ scrollbar-width/-color switch off every ::-webkit-scrollbar rule, so the page sets them
        # only for engines without ::-webkit-scrollbar, and never from JS or inline styles.
        page = render_page("T", None, app=True)
        css = re.search(r"<style>(.*?)</style>", page, re.S).group(1)
        guard = re.search(r"@supports not selector\(::-webkit-scrollbar\)\{[^{}]*\{[^{}]*\}\s*\}", css)
        self.assertIsNotNone(guard)
        self.assertNotRegex(css.replace(guard.group(0), ""), r"scrollbar-(width|color)")
        self.assertNotRegex(page, r"scrollbar(Width|Color)\s*=|setProperty\(\s*[\"']scrollbar-")
        self.assertGreaterEqual(css.count("::-webkit-scrollbar"), 4)


if __name__ == "__main__":
    unittest.main()
