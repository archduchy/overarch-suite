"""Batch E (features/release.py): the publishing run, kept published texts, author notes, calendar breaks and the
what-if, "Story so far", the glossary and the e-book extras. Temp copies of the demo book only; no browser."""
from __future__ import annotations

import datetime as dt
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import xml.dom.minidom
import zipfile
from pathlib import Path
from unittest import mock

import yaml

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, features  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import publishing, release, store  # noqa: E402
from novelkit.model import Story  # noqa: E402
import _books_guard  # noqa: E402

PAGE = HERE.parent / "novelkit" / "page"
NOW = "2026-03-02T08:00"  # a Monday
PATTERN = {"days": [0, 1, 2, 3, 4], "per_day": 1, "time": "18:00"}
# words that only canon after chapter 1 (or never the reader) holds in the demo book
LATER = ["Qi Condensation", "old beggar", "dies", "immortal", "true identity"]


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-release-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html", "metrics", "app"))
        self.empty = self.books / "empty"
        self.empty.mkdir()
        (self.empty / "book.yaml").write_text("title: Empty Book\n", encoding="utf-8")
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.listed = [self.book, self.empty]
        self.patches = [mock.patch.object(app, "list_books", side_effect=lambda *a: list(self.listed)),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo"),
                        mock.patch("webbrowser.open", side_effect=AssertionError("a test opened a browser"))]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [], "books/ was changed by a test")

    def x(self, name, /, **a):
        if name not in ("release.notes", "release.note_save", "release.note_delete"):
            a.setdefault("book", self.B)
        return self.api.x(name, a)

    def ok(self, name, /, **a):
        r = self.x(name, **a)
        self.assertNotIn("error", r, r)
        return r

    def err(self, name, /, **a):
        r = self.x(name, **a)
        self.assertIn("error", r, r)
        return r["error"].lower()

    def chapter(self, n) -> Path:
        return Book(self.book).chapter_files()[n]

    def facts(self, n, change):
        f = self.book / "facts" / f"{n:04d}.yaml"
        d = yaml.load(f.read_text("utf-8"), Loader=getattr(yaml, "CSafeLoader", yaml.SafeLoader))
        change(d)
        f.write_text(yaml.safe_dump(d, sort_keys=False, allow_unicode=True), encoding="utf-8")


class RunTests(Base):
    def test_next_release_then_mark_keeps_exact_text(self):
        d = self.ok("release.state", now=NOW)
        self.assertEqual(d["next"]["n"], 1)
        self.assertEqual(d["next"]["text"], publishing.platform_text(Book(self.book), 1, "plain", False))
        self.assertTrue(d["next"]["copy_title"])
        self.ok("pub.cal_mark", chapters=[1], now=NOW)
        kept = json.loads((self.book / "app" / "published" / "0001.json").read_text(encoding="utf-8"))
        self.assertEqual(kept["body"], Book(self.book).chapter_body(1))
        self.assertEqual(kept["date"], "2026-03-02")
        self.assertEqual(len(kept["hash"]), 64)
        d = self.ok("release.state", now=NOW)
        self.assertEqual((d["next"]["n"], d["behind_total"], d["not_kept_total"]), (2, 0, 0))

    def test_behind_your_version(self):
        self.ok("pub.cal_mark", chapters=[1, 2], now=NOW)
        f = self.chapter(1)
        f.write_text(f.read_text(encoding="utf-8").replace("\n\n", "\n\n\n  \n"), encoding="utf-8")
        self.assertEqual(self.ok("release.state")["behind_total"], 0, "white space alone does not count")
        f.write_text(f.read_text(encoding="utf-8") + "\nThree brand words.\n", encoding="utf-8")
        d = self.ok("release.state")
        self.assertEqual([(r["n"], r["words"]) for r in d["behind"]], [(1, 3)])
        r = self.ok("release.diff", chapter=1)
        self.assertTrue(any(x.startswith("+") and "brand" in x for x in r["lines"]))
        self.ok("release.keep", chapters=[1])
        self.assertEqual(self.ok("release.state")["behind_total"], 0)

    def test_old_marks_have_no_text_until_you_keep_it(self):
        store.write(self.book / "app" / "calendar.json", {"published": {"1": "2026-01-01", "2": "2026-01-02"}})
        d = self.ok("release.state")
        self.assertEqual(d["not_kept"], [1, 2])
        self.assertIn("no published text", self.err("release.diff", chapter=1))
        self.assertEqual(self.ok("release.keep", chapters=[2])["kept"], [2])
        self.assertEqual(self.ok("release.keep")["kept"], [1])
        self.assertIn("no published chapter", self.err("release.keep"))
        self.assertIn("not marked", self.err("release.keep", chapters=[3]))
        self.assertEqual(json.loads((self.book / "app" / "published" / "0001.json").read_text("utf-8"))["date"], "2026-01-01")

    def test_marking_still_works_when_the_text_cannot_be_kept(self):
        with mock.patch.object(release.store, "write", side_effect=OSError("disk")):
            r = self.x("release.keep", chapters=[1])
            self.assertIn("error", r)
        with mock.patch.object(release, "keep_published", return_value={"kept": [], "failed": [1]}):
            self.assertEqual(self.ok("pub.cal_mark", chapters=[1])["not_kept"], [1])

    def test_open_site_only_a_saved_link(self):
        url = "https://www.royalroad.com/fiction/12345/a-story"
        self.assertIn("saved in links", self.err("release.open_site", url=url))
        store.write(self.book / "app" / "publish.json", {"links": [{"platform": "royalroad", "url": url},
                                                                  {"platform": "royalroad", "url": "file:///C:/x"}]})
        self.assertIn("saved in links", self.err("release.open_site", url="file:///C:/x"))
        self.assertEqual([x["url"] for x in self.ok("release.state")["links"]], [url])
        self.assertTrue(self.ok("release.open_site", url=url)["dry"])

    def test_author_notes(self):
        self.assertIn("name", self.err("release.note_save", name="", text="x"))
        self.assertIn("write", self.err("release.note_save", name="a", text=" "))
        nid = self.ok("release.note_save", name="Thanks",
                      text="Chapter {chapter} {title}. Next: {next_title} on {next_date}. Before: {recap}")["id"]
        self.ok("pub.cal_set", pattern=PATTERN, now=NOW)
        r = self.ok("release.note_fill", chapter=2, id=nid, now=NOW)
        bk = Book(self.book)
        self.assertIn("Chapter 2 " + bk.chapter_info(2)["meta"].get("title", ""), r["text"])
        self.assertIn(bk.facts()[1]["summary"].split()[0], r["text"])
        self.assertNotIn(bk.facts()[2]["summary"][:30], r["text"], "the recap is the chapter before, not this one")
        self.assertEqual(r["missing"], [])
        r = self.ok("release.note_fill", chapter=4, id=nid, now=NOW)
        self.assertEqual(r["missing"], ["next_date", "next_title"])
        self.assertIn("{next_date}", r["text"])
        self.ok("release.note_save", name="Thanks 2", text="t", id=nid)
        self.assertEqual([x["name"] for x in self.api.x("release.notes", {})["notes"]], ["Thanks 2"])
        self.assertIn("no longer", self.err("release.note_save", name="n", text="t", id="gone"))
        self.assertEqual(self.api.x("release.note_delete", {"id": nid})["notes"], [])
        self.assertIn("no longer", self.err("release.note_fill", chapter=1, id=nid))
        self.assertIn("does not exist", self.err("release.note_fill", chapter=99, id=nid))

    def test_breaks_move_later_dates_and_warn_only_with_a_stated_limit(self):
        self.ok("pub.cal_set", pattern=PATTERN, now=NOW)
        base = self.ok("pub.cal_get", now=NOW)["plan"]
        d = self.ok("release.break_add", start="2026-03-03", end="2026-03-10", reason="exams", now=NOW)
        self.assertEqual([s["date"] for s in d["plan"]["slots"]][:4],
                         ["2026-03-02", "2026-03-11", "2026-03-12", "2026-03-13"])
        self.assertGreater(d["plan"]["runs_out"], base["runs_out"])
        self.assertEqual(d["break_warnings"], {})
        d = self.ok("release.break_add", start="2026-05-01", end="2026-06-30", now=NOW)
        self.assertEqual(len(d["break_warnings"]), 1)
        self.assertIn("35 days", next(iter(d["break_warnings"].values())))
        long = self.ok("release.break_add", start="2026-03-03", end="2027-12-31", now=NOW)
        self.assertEqual(long["plan"]["slots"][1]["date"], "2028-01-03", "a long break still finds the next day")
        for b in long["breaks"]:
            last = self.ok("release.break_remove", id=b["id"], now=NOW)
        self.assertEqual(last["plan"], base)
        self.assertIn("before it starts", self.err("release.break_add", start="2026-03-05", end="2026-03-04"))
        self.assertIn("date", self.err("release.break_add", start="soon", end="2026-03-04"))

    def test_whatif_writes_nothing(self):
        self.assertIn("schedule", self.ok("release.whatif", per_week=5)["empty"])
        self.ok("pub.cal_set", pattern=PATTERN, now=NOW)
        f = self.book / "app" / "calendar.json"
        before = f.read_bytes()
        r = self.ok("release.whatif", per_week=0, now=NOW)
        self.assertEqual((r["reserve"], r["runs_out"]), (4, "2026-03-06"))
        self.assertIsNone(self.ok("release.whatif", per_week=7, now=NOW)["runs_out"])
        self.assertLess(self.ok("release.whatif", per_week=2, weeks_off=3, now=NOW)["runs_out"],
                        self.ok("release.whatif", per_week=2, weeks_off=0, now=NOW)["runs_out"])
        r = self.ok("release.whatif", per_week=0, until="2026-03-31", now=NOW)
        need = r["need"]
        self.assertGreater(need, 0)
        self.assertGreater(self.ok("release.whatif", per_week=need, now=NOW)["runs_out"] or "9999", "2026-03-31")
        self.assertLessEqual(self.ok("release.whatif", per_week=need - 1, now=NOW)["runs_out"], "2026-03-31")
        self.assertEqual(f.read_bytes(), before)
        self.assertIn("0 to 100", self.err("release.whatif", per_week=-1))
        self.assertIn("52", self.err("release.whatif", weeks_off=99))
        self.assertIn("today on", self.err("release.whatif", until="2020-01-01", now=NOW))


class ReaderTests(Base):
    def test_story_so_far_never_reads_past_the_chapter(self):
        s = self.book / "summaries"
        (s / "arcs").mkdir(parents=True, exist_ok=True)
        (s / "volumes").mkdir(parents=True, exist_ok=True)
        for n in (1, 2, 3, 4):
            self.facts(n, lambda d, n=n: d.update(summary=f"ZCHAP{n} happens. ZSECOND{n} too."))
        (s / "arcs" / "gate.md").write_text("# gate\nZARC12 first. Second. Third.\n", encoding="utf-8")
        (s / "arcs" / "grove.md").write_text("ZARC36 later.", encoding="utf-8")
        (s / "volumes" / "volume-01.md").write_text("ZVOL later.", encoding="utf-8")
        for upto, want, never in ((1, ["ZCHAP1"], ["ZARC12", "ZCHAP2", "ZCHAP3", "ZCHAP4", "ZARC36", "ZVOL"]),
                                  (2, ["ZARC12"], ["ZCHAP1", "ZCHAP2", "ZCHAP3", "ZCHAP4", "ZARC36", "ZVOL"]),
                                  (3, ["ZARC12", "ZCHAP3"], ["ZCHAP4", "ZARC36", "ZVOL"])):
            r = self.ok("release.story", upto=upto)
            for w in want:
                self.assertIn(w, r["text"], (upto, w))
            for w in never:
                self.assertNotIn(w, r["text"], (upto, w))
        slid = self.ok("release.story", upto=4, n=2)
        self.assertEqual(slid["upto"], 2, "the as-of slider wins")
        self.assertNotIn("ZCHAP3", slid["text"])
        short = self.ok("release.story", upto=3, length="short")["text"]
        self.assertIn("ZCHAP3 happens.", short)
        self.assertNotIn("ZSECOND3", short)
        self.assertNotIn("Third", short)
        self.assertEqual(self.ok("release.story", upto=0)["upto"], 0)
        self.assertIn("length", self.err("release.story", length="huge"))

    def test_glossary_holds_only_what_was_known(self):
        all_later = self.ok("release.glossary", upto=4)
        one = self.ok("release.glossary", upto=1)
        names = {r["name"] for r in one["rows"]}
        doc = self.ok("release.save_page", page="glossary", fmt="text", upto=1,
                      ids=[r["id"] for r in all_later["rows"]])["text"]
        blob = json.dumps(one["rows"]) + doc
        for word in LATER:
            self.assertNotIn(word.lower(), blob.lower(), word)
        s = Story(Book(self.book), upto=4)
        late = {e["name"] for e in s.entities.values() if e["first"] and e["first"] > 1}
        self.assertFalse(late & names)
        for r in all_later["rows"]:
            e = s.entities.get(r["id"][2:])
            if e:
                for alias in e["aliases"] + e["tags"]:
                    self.assertNotIn(f" {alias.lower()} ", f" {r['line'].lower()} ", (r["name"], alias))

    def test_a_secret_the_reader_does_not_have_hides_the_details(self):
        line = lambda upto: {r["id"]: r for r in self.ok("release.glossary", upto=upto)["rows"]}["e:lin-feng"]["line"]
        self.assertIn("Qi Condensation", line(2))
        self.assertNotIn("Qi Condensation", line(1))
        self.facts(2, lambda d: d["secrets"]["new"].append(
            {"id": "feng-blood", "about": ["lin-feng"], "text": "He is not from the village.", "reader": "hidden"}))
        rows = self.ok("release.glossary", upto=2)["rows"]
        self.assertNotIn("Qi Condensation", json.dumps(rows))
        self.assertNotIn("village.", json.dumps(rows))

    def test_a_name_not_in_the_text_starts_unticked_and_ticks_stay(self):
        (self.book / "canon" / "characters" / "ghost.md").write_text(
            "---\nid: ghost\ntype: character\nname: Zephyrine Quill\n---\n", encoding="utf-8")
        self.facts(1, lambda d: d.setdefault("present", []).append("ghost"))
        rows = {r["id"]: r for r in self.ok("release.glossary", upto=1)["rows"]}
        self.assertFalse(rows["e:ghost"]["in"])
        self.assertTrue(rows["e:lin-feng"]["in"])
        self.ok("release.tick", id="e:ghost", on=True)
        self.ok("release.tick", id="e:lin-feng", on=False)
        rows = {r["id"]: r for r in self.ok("release.glossary", upto=1)["rows"]}
        self.assertEqual((rows["e:ghost"]["in"], rows["e:lin-feng"]["in"]), (True, False))
        self.assertIn("unknown", self.err("release.tick", id="nope", on=True))

    def test_save_as_file(self):
        out = self.tmp / "out"
        ids = [r["id"] for r in self.ok("release.glossary")["rows"] if r["in"]]
        for page, fmt in (("story", "md"), ("glossary", "md"), ("glossary", "html")):
            r = self.ok("release.save_page", page=page, fmt=fmt, ids=ids, folder=str(out))
            self.assertTrue((out / r["written"][0]).read_text("utf-8"))
        again = self.ok("release.save_page", page="story", fmt="md", folder=str(out))
        self.assertTrue(again["needs_confirm"])
        self.assertEqual(self.ok("release.save_page", page="story", fmt="md", folder=str(out), overwrite=True)["written"],
                         again["exists"])
        rec = json.loads((self.book / "app" / "exports.json").read_text("utf-8"))
        self.assertEqual(len(rec["files"]), 3)
        self.assertNotIn("chapters", rec, "a recap is not an export of chapters")
        self.assertIn("tick", self.err("release.save_page", page="glossary", fmt="html", ids=[], folder=str(out)))
        self.assertIn("inside", self.err("release.save_page", page="story", fmt="md", folder=str(self.book)).lower())
        self.assertIn("unknown", self.err("release.save_page", page="x", fmt="md"))

    def test_html_is_escaped(self):
        rows = [{"section": "character", "name": "<b>x</b>", "line": "a & <script>"}]
        doc = release._glossary_doc(Book(self.book), 1, rows, "html")
        self.assertNotIn("<script>", doc)
        self.assertIn("&lt;b&gt;x", doc)

    def test_empty_book_and_slider_zero(self):
        for a in ({"book": str(self.empty)}, {"n": 0}):
            self.assertTrue(self.ok("release.state", **a)["empty"])
            self.assertTrue(self.ok("release.story", **a)["empty"])
            self.assertTrue(self.ok("release.glossary", **a)["empty"])
            self.assertIn("no chapter", self.err("release.save_page", page="story", fmt="text", **a))
        self.assertTrue(self.ok("release.whatif", book=str(self.empty))["empty"])
        self.ok("release.extras_info", book=str(self.empty))
        for name in ("release.state", "release.story", "release.glossary", "release.diff"):
            self.assertIn("error", self.api.x(name, {"book": str(self.tmp / "nope"), "chapter": 1}))


def flat(data: bytes) -> list:
    z = zipfile.ZipFile(io.BytesIO(data))
    return [(n, re.sub(rb"urn:uuid:[0-9a-f-]+|\d{4}-\d\d-\d\dT[\d:]+Z", b"X", z.read(n))) for n in z.namelist()]


class ExtrasTests(Base):
    def export(self, extras, folder, formats=("epub", "docx", "pdf")):
        r = self.ok("pub.export_write", chapters=[1, 2], formats=list(formats), folder=str(self.tmp / folder), extras=extras)
        return {Path(w["path"]).suffix: Path(w["path"]).read_bytes() for w in r["written"]}

    def test_nothing_ticked_is_the_same_as_before(self):
        base = self.export(None, "a")
        # as it was before extras existed: the builders called without the argument
        bk = Book(self.book)
        chs = [(publishing._heading(c, publishing._title_of(bk, c)), publishing.parse_blocks(bk.chapter_body(c))) for c in (1, 2)]
        t, a, lang = publishing._book_meta(bk)
        self.assertEqual(flat(base[".epub"]), flat(publishing.build_epub(t, a, lang, chs)))
        self.assertEqual(flat(base[".docx"]), flat(publishing.build_docx(t, a, chs)))
        self.assertEqual(base[".pdf"], publishing.build_pdf(t, a, chs)[0])
        for i, extras in enumerate(({}, {"title_page": False, "cover": False, "cast": False, "also_by": False},
                                    {"junk": True})):
            got = self.export(extras, f"b{i}")
            self.assertEqual(flat(got[".epub"]), flat(base[".epub"]))
            self.assertEqual(flat(got[".docx"]), flat(base[".docx"]))
            self.assertEqual(got[".pdf"], base[".pdf"])
        self.assertNotIn(b"Cast", b"".join(v for _, v in flat(base[".epub"])))

    def test_every_extra_is_added(self):
        from PIL import Image
        media = self.book / "app" / "media"
        media.mkdir(parents=True)
        Image.new("RGB", (60, 90), (20, 40, 60)).save(media / "c.png")
        store.write(self.book / "app" / "covers.json", {"covers": [{"id": "c1", "file": "c.png", "name": "Blue"}], "chosen": "c1"})
        other = self.books / "other"
        shutil.copytree(self.book, other, ignore=shutil.ignore_patterns("app", ".cache"))
        (other / "book.yaml").write_text("title: My Other Novel\n", encoding="utf-8")
        self.listed.append(other)
        store.write(other / "app" / "calendar.json", {"published": {"1": "2026-01-01"}})
        self.api.x("settings.set", {"values": {"author_name": "A. Writer"}})
        info = self.ok("release.extras_info")
        self.assertEqual((info["author_name"], info["cover"]), ("A. Writer", "Blue"))
        self.assertIn("My Other Novel", info["also_by"])
        got = self.export({"title_page": True, "cover": True, "cast": True, "also_by": ["My Other Novel"]}, "all")
        epub = dict(flat(got[".epub"]))
        self.assertIn("OEBPS/cover.jpg", epub)
        self.assertIn(b"A. Writer", epub["OEBPS/title.xhtml"])
        self.assertIn(b"Volume 1", epub["OEBPS/title.xhtml"])
        self.assertIn(b"Lin Feng", epub["OEBPS/back1.xhtml"])
        self.assertIn(b"My Other Novel", epub["OEBPS/back2.xhtml"])
        for name, data in epub.items():
            if name.endswith((".xhtml", ".opf", ".ncx")):
                xml.dom.minidom.parseString(data)
        docx = dict(flat(got[".docx"]))
        self.assertIn("word/media/cover.jpg", docx)
        for word in (b"A. Writer", b"Volume 1", b"Cast", b"Also by", b"My Other Novel"):
            self.assertIn(word, docx["word/document.xml"])
        xml.dom.minidom.parseString(docx["word/document.xml"])
        plain = self.export(None, "plain")
        self.assertGreater(len(got[".pdf"]), len(plain[".pdf"]))

    def test_also_by_lists_only_novels_readers_can_find(self):
        for name in ("private", "public-from-2026-01-02", "public"):
            shutil.copytree(self.book, self.books / name, ignore=shutil.ignore_patterns("app", ".cache"))
            (self.books / name / "book.yaml").write_text(f"title: {name}\n", encoding="utf-8")
            self.listed.append(self.books / name)
            if name != "private":
                store.write(self.books / name / "app" / "calendar.json", {"published": {"1": "2026-01-01"}})
        self.assertEqual(self.ok("release.extras_info")["also_by"], ["public"])
        epub = b"".join(v for _, v in flat(self.export({"title_page": True, "also_by": ["private", "public"]}, "some")[".epub"]))
        self.assertIn(b"Also by", epub)
        self.assertNotIn(b"private", epub)

    def test_a_chapter_changed_after_it_was_shown_is_not_marked(self):
        shown = self.ok("release.state")["next"]["shown"]
        p = Book(self.book).chapter_files()[1]
        p.write_text(p.read_text(encoding="utf-8") + "\nOne more line.\n", encoding="utf-8")
        self.assertIn("was changed", self.x("pub.cal_mark", chapters=[1], shown=shown)["error"])
        nxt = self.ok("release.state")["next"]
        self.assertEqual(nxt["n"], 1)
        self.ok("pub.cal_mark", chapters=[1], shown=nxt["shown"])
        self.assertEqual(self.ok("release.state")["next"]["n"], 2)

    def test_cast_obeys_the_last_exported_chapter_and_cover_must_exist(self):
        bk = Book(self.book)
        added = release.export_extras(bk, [1], {"cast": True})
        blob = json.dumps(added)
        for word in LATER:
            self.assertNotIn(word.lower(), blob.lower(), word)
        self.assertIn("no chosen cover", self.err("pub.export_write", chapters=[1], formats=["epub"],
                                                  folder=str(self.tmp / "o"), extras={"cover": True}))
        self.assertFalse((self.tmp / "o").exists() and list((self.tmp / "o").iterdir()))


class BigTests(Base):
    def test_the_big_book_is_fast(self):
        big = self.books / "big"
        big.mkdir()
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        self.listed.append(big)
        p = str(big)
        store.write(big / "app" / "calendar.json", {"published": {str(c): "2026-01-01" for c in range(1, 1101)}})
        t = time.perf_counter()
        self.ok("pub.cal_get", book=p)
        base = max(1.0, time.perf_counter() - t)
        t = time.perf_counter()
        self.ok("release.keep", book=p)
        print(f"keep 1100: {time.perf_counter() - t:.2f}s")
        timed = {}
        for name in ("release.state", "release.story", "release.glossary"):
            t = time.perf_counter()
            self.ok(name, book=p)
            first = time.perf_counter() - t
            t = time.perf_counter()
            r = self.ok(name, book=p)
            timed[name] = time.perf_counter() - t
            print(f"{name}: first {first:.2f}s again {timed[name]:.2f}s size {len(json.dumps(r))}")
        slow = {k: round(v, 2) for k, v in timed.items() if v > 1.0}
        if slow:  # a loaded PC: compare with an existing action
            self.assertLess(max(slow.values()), 2 * base, (slow, base))


class PageTests(unittest.TestCase):
    def test_views_and_words(self):
        js = (PAGE / "65-release.js").read_text("utf-8")
        self.assertEqual(re.findall(r'OA\.view\(\{name:"([^"]+)",group:"Publish",order:(\d+)', js),
                         [("Release", "5"), ("Reader pages", "25")])
        app.Api(dry_scrape=True).x("release.notes", {})  # loads the feature modules
        for name in re.findall(r'(?:OA\.call|call)\("((?:release|pub|settings)\.\w+)"', js):
            self.assertIn(name, features.ACTIONS, name)
        for f in (PAGE / "65-release.js", PAGE / "65-release.css", Path(release.__file__)):
            self.assertNotIn("\u2014", f.read_text("utf-8"), f.name)


if __name__ == "__main__":
    unittest.main()
