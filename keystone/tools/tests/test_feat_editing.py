"""Package H, feature 55 (in-app editing): chapter and card saves go through safe_write, keep front matter, BOM and
every untouched line ending byte for byte, refuse a stale file, validate cards, can be undone, flag an ingested
chapter as changed since ingest without touching its facts, and hold the app's close while edits are unsaved.
Runs on temp copies of the demo book; books/ is never touched."""
from __future__ import annotations

import hashlib
import re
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
from novelkit.features import editing, history, store  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"
import _books_guard  # noqa: E402  (tests/ is on sys.path when run by unittest discover)
REAL_BOOKS = HERE.parent.parent / "books"


def sha(p: Path) -> str:
    return hashlib.sha1(p.read_bytes()).hexdigest()


def tree(folder: Path) -> dict:
    if not folder.is_dir():
        return {}
    return {p.relative_to(folder).as_posix(): (p.stat().st_mtime_ns, p.stat().st_size)
            for p in folder.rglob("*") if p.is_file()}


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()  # every write into the real books/ by this process (any thread) is recorded
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-edit-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", return_value=[self.book]),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo")]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        editing._DIRTY["on"] = False
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [], "books/ was changed by a test")

    def x(self, name, **a):
        return self.api.x(name, a)

    def ok(self, name, **a):
        r = self.api.x(name, a)
        self.assertNotIn("error", r, r)
        return r

    def ch(self, n=1) -> Path:
        return self.book / "chapters" / f"{n:04d}.md"


class MergeTests(unittest.TestCase):
    def test_untouched_lines_keep_their_endings(self):
        orig = "a\r\nb\nc\r\nd"
        self.assertEqual(editing.merge_lines(orig, "a\nb\nc\nd"), orig)
        self.assertEqual(editing.merge_lines(orig, "a\nB\nc\nd"), "a\r\nB\nc\r\nd")
        self.assertEqual(editing.merge_lines(orig, "a\nb\nNEW\nc\nd"), "a\r\nb\nNEW\r\nc\r\nd")
        self.assertEqual(editing.merge_lines("x\r\ny\r\n", "x\ny\nz\n"), "x\r\ny\r\nz\r\n")
        self.assertEqual(editing.merge_lines("x\ny", "x\ny\n"), "x\ny\n")
        self.assertEqual(editing.merge_lines("x\ny\n", "x\ny"), "x\ny")
        self.assertEqual(editing.merge_lines("", "new"), "new")

    def test_big_text_is_fast(self):
        orig = "\r\n".join(f"line {i} with some words in it" for i in range(20000))
        new = orig.replace("\r\n", "\n").replace("line 10000 ", "LINE 10000 ")
        t = time.perf_counter()
        out = editing.merge_lines(orig, new)
        self.assertLess(time.perf_counter() - t, 1.0)
        self.assertEqual(out, orig.replace("line 10000 ", "LINE 10000 "))


class ChapterTests(Base):
    def test_open_hides_front_matter_and_save_keeps_it(self):
        p = self.ch(2)
        raw = b"\xef\xbb\xbf---\r\ntitle: The  Climb\r\nx: [1, 2]\r\n---\r\nFirst line.\r\n\r\nSecond line.\nThird.\r\n"
        p.write_bytes(raw)
        r = self.ok("edit.chapter_open", book=self.B, n=2)
        self.assertEqual(r["body"], "First line.\n\nSecond line.\nThird.\n")
        self.assertEqual(r["title"], "The  Climb")
        self.assertNotIn("title:", r["body"])
        self.assertEqual(r["words"], 5)
        s = self.ok("edit.chapter_save", book=self.B, n=2, body=r["body"].replace("Second", "Next"), stamp=r["stamp"])
        self.assertTrue(s["ok"])
        self.assertEqual(p.read_bytes(), raw.replace(b"Second", b"Next"))
        self.assertTrue(s["version"])
        self.assertEqual(history.read(p, s["version"]).encode("utf-8"), raw)

    def test_ingested_chapter_is_flagged_and_facts_untouched(self):
        facts = self.book / "facts" / "0001.yaml"
        before = sha(facts)
        orig = self.ch(1).read_bytes()
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        self.assertTrue(r["ingested"])
        self.assertFalse(r["changed_since_ingest"])
        s = self.ok("edit.chapter_save", book=self.B, n=1, body=r["body"] + "\nOne more line.\n", stamp=r["stamp"])
        self.assertTrue(s["changed_since_ingest"])
        self.assertEqual(sha(facts), before)
        self.assertEqual([f["n"] for f in self.ok("edit.flags", book=self.B)["changed"]], [1])
        self.assertTrue((self.book / "app" / "edits.json").is_file())
        # undo puts the exact old bytes back, and the flag goes away
        u = self.ok("edit.undo", book=self.B, n=1, version=s["version"], stamp=s["stamp"])
        self.assertEqual(self.ch(1).read_bytes(), orig)
        self.assertFalse(u["changed_since_ingest"])
        self.assertEqual(self.ok("edit.flags", book=self.B)["changed"], [])
        # the undone text is a version too
        self.assertGreaterEqual(len(history.versions(self.ch(1))), 2)
        self.assertEqual(sha(facts), before)

    def test_reingest_clears_flag(self):
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        self.ok("edit.chapter_save", book=self.B, n=1, body=r["body"] + "More.\n", stamp=r["stamp"])
        self.assertEqual(len(self.ok("edit.flags", book=self.B)["changed"]), 1)
        facts = self.book / "facts" / "0001.yaml"
        time.sleep(0.02)
        facts.write_bytes(facts.read_bytes() + b"\n")  # what an ingest would do
        self.assertEqual(self.ok("edit.flags", book=self.B)["changed"], [])

    def test_unwritten_chapter_is_not_flagged(self):
        (self.book / "facts" / "0004.yaml").unlink()
        r = self.ok("edit.chapter_open", book=self.B, n=4)
        self.assertFalse(r["ingested"])
        s = self.ok("edit.chapter_save", book=self.B, n=4, body=r["body"] + "x\n", stamp=r["stamp"])
        self.assertFalse(s["changed_since_ingest"])
        self.assertEqual(self.ok("edit.flags", book=self.B)["changed"], [])

    def test_stale_file_is_refused_with_both_versions(self):
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        time.sleep(0.02)
        self.ch(1).write_text(self.ch(1).read_text(encoding="utf-8") + "Someone else wrote this.\n", encoding="utf-8")
        on_disk = self.ch(1).read_bytes()
        s = self.x("edit.chapter_save", book=self.B, n=1, body="mine\n", stamp=r["stamp"])
        self.assertTrue(s.get("stale"))
        self.assertIn("Someone else wrote this.", s["disk"])
        self.assertEqual(self.ch(1).read_bytes(), on_disk)
        s2 = self.ok("edit.chapter_save", book=self.B, n=1, body="mine\n", stamp=s["stamp"])
        self.assertTrue(s2["ok"])
        self.assertTrue(self.ch(1).read_text(encoding="utf-8").endswith("mine\n"))
        self.assertTrue(self.ch(1).read_text(encoding="utf-8").startswith("---"))

    def test_undo_refused_after_a_later_change(self):
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        s = self.ok("edit.chapter_save", book=self.B, n=1, body=r["body"] + "x\n", stamp=r["stamp"])
        time.sleep(0.02)
        self.ch(1).write_text("changed again\n", encoding="utf-8")
        u = self.x("edit.undo", book=self.B, n=1, version=s["version"], stamp=s["stamp"])
        self.assertTrue(u.get("stale"))
        self.assertEqual(self.ch(1).read_text(encoding="utf-8"), "changed again\n")

    def test_unchanged_save_writes_nothing(self):
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        before = self.ch(1).stat().st_mtime_ns
        s = self.ok("edit.chapter_save", book=self.B, n=1, body=r["body"], stamp=r["stamp"])
        self.assertTrue(s["unchanged"])
        self.assertEqual(self.ch(1).stat().st_mtime_ns, before)
        self.assertEqual(history.versions(self.ch(1)), [])

    def test_em_dash_count(self):
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        s = self.ok("edit.chapter_save", book=self.B, n=1, body=r["body"] + "He paused—then—ran.\n", stamp=r["stamp"])
        self.assertEqual(s["em_dashes"], 2)
        self.assertEqual(self.ok("edit.chapter_open", book=self.B, n=1)["em_dashes"], 2)

    def test_bad_input(self):
        self.assertIn("error", self.x("edit.chapter_open", book=self.B, n=99))
        self.assertIn("error", self.x("edit.chapter_open", book=self.B, n="x"))
        self.assertIn("error", self.x("edit.chapter_open", book=str(self.tmp), n=1))
        self.assertIn("error", self.x("edit.chapter_open", book=self.B + "/../..", n=1))
        r = self.ok("edit.chapter_open", book=self.B, n=1)
        self.assertIn("error", self.x("edit.chapter_save", book=self.B, n=1, body=None, stamp=r["stamp"]))
        self.assertIn("error", self.x("edit.chapter_save", book=self.B, n=1, body=["x"], stamp=r["stamp"]))
        self.assertIn("error", self.x("edit.undo", book=self.B, n=1, version="../../x", stamp=r["stamp"]))
        self.assertIn("error", self.x("edit.undo", book=self.B, version="x", stamp=r["stamp"]))

    def test_non_utf8_is_refused(self):
        self.ch(3).write_bytes("---\ntitle: x\n---\ncaf\xe9\n".encode("cp1252"))
        r = self.x("edit.chapter_open", book=self.B, n=3)
        self.assertIn("UTF-8", r["error"])

    def test_empty_book(self):
        for d in ("chapters", "facts"):
            shutil.rmtree(self.book / d)
        self.assertIn("error", self.x("edit.chapter_open", book=self.B, n=1))
        self.assertEqual(self.ok("edit.flags", book=self.B)["changed"], [])

    def test_flags_fast_on_many_entries(self):
        chs = {str(n): {"ingest_hash": "x", "facts_stamp": "1:1", "at": "t"} for n in range(1, 1201)}
        store.write(store.book_file(self.book, "edits"), {"chapters": chs})
        t = time.perf_counter()
        self.assertEqual(self.ok("edit.flags", book=self.B)["changed"], [])
        self.assertLess(time.perf_counter() - t, 1.0)


class AuditTests(Base):
    def test_p2_damaged_edits_json_does_not_make_a_save_look_failed(self):
        f = self.book / "app" / "edits.json"
        f.parent.mkdir(exist_ok=True)
        f.write_text('{"chapters": {', encoding="utf-8")
        o = self.ok("edit.chapter_open", book=self.B, n=1)
        r = self.ok("edit.chapter_save", book=self.B, n=1, body=o["body"] + "\n\nOne more line.", stamp=o["stamp"])
        self.assertTrue(r["ok"])
        self.assertTrue(r["changed_since_ingest"])
        self.assertIn("One more line.", self.ch(1).read_text(encoding="utf-8"))
        self.assertEqual(r["stamp"], store.stamp(self.ch(1)))
        self.assertIn("edits.json", r["_damaged"][0]["message"])
        self.assertEqual(f.read_text(encoding="utf-8"), '{"chapters": {')
        self.assertTrue(list(f.parent.glob("edits.json.corrupt-*")))
        self.assertIn("Ingest chapter 1 again", r["note"])                    # PY1: the lost mark is told

    def test_py1_a_mark_that_cannot_be_recorded_is_told(self):
        real = store.update

        def locked(path, *a, **k):  # only edits.json: the version history saves as usual
            if Path(path).name == "edits.json":
                raise PermissionError("locked")
            return real(path, *a, **k)
        f = self.book / "app" / "edits.json"
        f.parent.mkdir(exist_ok=True)
        f.write_text('{"chapters": []}', encoding="utf-8")                    # valid JSON of the wrong shape
        o = self.ok("edit.chapter_open", book=self.B, n=1)
        r = self.ok("edit.chapter_save", book=self.B, n=1, body=o["body"] + "\n\nOne.", stamp=o["stamp"])
        self.assertTrue(r["changed_since_ingest"])
        self.assertIn("could not record", r["note"])
        self.assertEqual(f.read_text(encoding="utf-8"), '{"chapters": []}')
        f.unlink()
        with mock.patch.object(store, "update", side_effect=locked):
            r = self.ok("edit.chapter_save", book=self.B, n=1, body=o["body"] + "\n\nTwo.", stamp=r["stamp"])
        self.assertIn("could not record", r["note"])
        r = self.ok("edit.chapter_save", book=self.B, n=1, body=o["body"] + "\n\nThree.", stamp=r["stamp"])
        self.assertNotIn("note", r)                                           # recorded now
        with mock.patch.object(store, "update", side_effect=locked):
            r = self.ok("edit.chapter_save", book=self.B, n=1, body=o["body"] + "\n\nFour.", stamp=r["stamp"])
        self.assertTrue(r["changed_since_ingest"])
        self.assertNotIn("note", r)                                           # the earlier mark still holds: nothing lost
        self.assertEqual([x["n"] for x in self.ok("edit.flags", book=self.B)["changed"]], [1])


class CardTests(Base):
    def card(self, name="lin-feng") -> Path:
        return self.book / "canon" / "characters" / f"{name}.md"

    def test_card_edit_keeps_bytes_outside_edit(self):
        p = self.card()
        raw = b"\xef\xbb\xbf" + p.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        p.write_bytes(raw)
        r = self.ok("edit.card_open", book=self.B, id="lin-feng")
        self.assertNotIn("\r", r["text"])
        self.assertFalse(r["text"].startswith("﻿"))
        new = r["text"].replace("Thin, sunburnt", "Thin, wiry")
        s = self.ok("edit.card_save", book=self.B, id="lin-feng", text=new, stamp=r["stamp"])
        self.assertTrue(s["ok"])
        self.assertEqual(p.read_bytes(), raw.replace(b"Thin, sunburnt", b"Thin, wiry"))
        u = self.ok("edit.undo", book=self.B, id="lin-feng", version=s["version"], stamp=s["stamp"])
        self.assertEqual(p.read_bytes(), raw)
        self.assertIn("Thin, sunburnt", u["text"])

    def test_bad_card_is_refused_and_not_written(self):
        p = self.card()
        before = p.read_bytes()
        r = self.ok("edit.card_open", book=self.B, id="lin-feng")
        cases = {
            "yaml": r["text"].replace("aliases: [Feng, Young Master Lin]", "aliases: [Feng, Young"),
            "id": r["text"].replace("id: lin-feng", "id: someone-else"),
            "initial": r["text"].replace("initial:\n  status: alive", "initial: 5\nx:\n  status: alive"),
            "nofm": "just text, no front matter\n",
            "name": r["text"].replace("name: Lin Feng", "name: ''"),
        }
        for why, text in cases.items():
            chk = self.ok("edit.card_check", book=self.B, id="lin-feng", text=text)
            self.assertFalse(chk["ok"], why)
            s = self.ok("edit.card_save", book=self.B, id="lin-feng", text=text, stamp=r["stamp"])
            self.assertFalse(s["ok"], why)
            self.assertTrue(s["problems"], why)
            self.assertEqual(p.read_bytes(), before, why)
        self.assertTrue(self.ok("edit.card_check", book=self.B, id="lin-feng", text=r["text"])["ok"])

    def test_card_stale_and_lookup(self):
        r = self.ok("edit.card_open", book=self.B, id="azure-peak")
        time.sleep(0.02)
        p = self.book / "canon" / "places" / "azure-peak.md"
        p.write_text(p.read_text(encoding="utf-8") + "Edited elsewhere.\n", encoding="utf-8")
        s = self.ok("edit.card_save", book=self.B, id="azure-peak", text=r["text"] + "mine\n", stamp=r["stamp"])
        self.assertTrue(s["stale"])
        self.assertIn("Edited elsewhere.", s["disk"])
        for bad in ("../book", "..\\..\\book", "nobody", "", "canon/characters/lin-feng"):
            self.assertIn("error", self.x("edit.card_open", book=self.B, id=bad), bad)


class CloseGuardTests(Base):
    def test_closing_is_held_while_dirty(self):
        win = app.keywin.Window(lambda: "", data=self.tmp / "window", app_id="Test.Close", log=print, hidden=True, dirty=editing.is_dirty)
        win.shell = mock.Mock()
        win.shell.js.return_value = True  # the page asks its question; it closes the window itself after a yes
        self.ok("edit.dirty", on=True, what="chapter 1")
        self.assertIs(win.on_close(), False)
        self.assertIn("__oaEditClose", win.shell.js.call_args[0][0])
        win.shell.js.side_effect = app.shellwin.ShellError("no answer")  # a page that hangs: the kit asks Keep open or Close anyway
        with self.assertRaises(app.shellwin.ShellError):
            win.on_close()
        self.assertTrue(editing.is_dirty())
        win.shell.js.reset_mock(side_effect=True)
        self.ok("edit.dirty", on=False)
        self.assertIs(win.on_close(), True)
        win.shell.js.assert_not_called()  # nothing to lose: no question


@unittest.skipUnless(NODE, "node not installed")
class PageTests(unittest.TestCase):
    def test_js_syntax(self):
        for f in ("85-edit.js", "86-phone.js"):
            r = subprocess.run([NODE, "--check", str(PAGE / f)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_css_has_no_scrollbar_colour_props(self):
        for f in ("85-edit.css", "86-phone.css"):
            t = re.sub(r"/\*.*?\*/", "", (PAGE / f).read_text(encoding="utf-8"), flags=re.S)
            self.assertNotIn("scrollbar-width", t)
            self.assertNotIn("scrollbar-color", t)


if __name__ == "__main__":
    unittest.main()
