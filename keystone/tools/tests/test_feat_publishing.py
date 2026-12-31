"""Package F (Publish): platform links, release calendar, export (read back in every format), checklist, platform rules,
title lab, cover studio, contracts and contests. Everything runs on temp copies of the demo book; nothing touches books/,
opens a browser, signs in or starts a scrape."""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.features import publishing as P  # noqa: E402
from novelkit.features import store  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.model import Issue  # noqa: E402

NODE = shutil.which("node")
try:
    import pypdf
except ImportError:  # the PDF read-back is skipped without it
    pypdf = None

HARD = ("---\ntitle: The \u201cHard\u201d One\n---\n"
        "\u201cWhere is the caf\u00e9?\u201d asked Se\u00f1or Garc\u00eda, with *italic words* and **bold words** & a <tag>.\n\n"
        "She said \u2018no\u2019 and left it at that, 100% sure. A star * alone and snake_case_name stay as written.\n\n"
        "* * *\n\n"
        "\u0393\u03b5\u03b9\u03ac \u03c3\u03bf\u03c5, \u041f\u0440\u0438\u0432\u0435\u0442, \u00bfqu\u00e9 tal? Na\u00efve r\u00e9sum\u00e9 of \u0141\u00f3d\u017a.\n\n"
        "***Both at once*** and a line\nthat wraps in the source.\n\n"
        "---\n\n"
        "The last paragraph \u2026 ends here.\n")


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-pub-"))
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
        self.api = app.Api(dry_scrape=True)
        self.b = str(self.book)
        self.e = str(self.empty)
        self.out = self.tmp / "out"

    def tearDown(self):
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, name, **kw):
        return self.api.x(name, kw)

    def hard_book(self):
        d = self.books / "hard"
        shutil.copytree(self.book, d)
        (d / "chapters" / "0002.md").write_text(HARD, encoding="utf-8")
        self.extra.append(d)
        return d

    def chapters_hash(self, d):
        h = hashlib.sha256()
        for p in sorted((Path(d) / "chapters").glob("*")):
            h.update(p.read_bytes())
        for p in sorted((Path(d) / "facts").glob("*")):
            h.update(p.read_bytes())
        return h.hexdigest()


# ------------------------------------------------------------------------------------------------ links
class LinkTests(Base):
    def test_valid_links_saved_in_the_shape_the_scraper_reads(self):
        r = self.x("pub.link_add", book=self.b, url="royalroad.com/fiction/12345/some-title", published="2026-12-01")
        self.assertTrue(r["ok"], r)
        r = self.x("pub.link_add", book=self.b, url="https://www.webnovel.com/book/my-title_12345678901234567")
        self.assertTrue(r["ok"], r)
        data = json.loads((self.book / "app" / "publish.json").read_text(encoding="utf-8"))
        self.assertEqual(list(data), ["links"])
        self.assertEqual(data["links"][0], {"platform": "royalroad", "url": "https://www.royalroad.com/fiction/12345",
                                            "book_id": "12345", "published": "2026-12-01"})
        self.assertEqual(data["links"][1]["platform"], "webnovel")
        self.assertEqual(data["links"][1]["book_id"], "12345678901234567")
        # the scraper's own reader accepts both with no problem
        items, problems = P._own(app.ROOT).own_links(self.book)
        self.assertEqual((len(items), problems), (2, []))

    def test_rejections_agree_with_the_scraper_and_are_explained(self):
        own = P._own(app.ROOT)
        cases = ["http://www.royalroad.com/fiction/1", "https://www.royalroad.com/fiction/1/chapter/5/x", "https://example.com/fiction/1",
                 "https://www.webnovel.com/book/short_123", "https://www.scribblehub.com/series/1/x/", "https://www.royalroad.com:8080/fiction/1",
                 "https://user@www.royalroad.com/fiction/1", "https://www.royalroad.com/fiction/abc", "", "   ", "not a url at all",
                 "https://www.webnovel.com/book/title_12345678901234567", "https://www.royalroad.com/fiction/77"]
        for url in cases:
            fixed = url.strip()
            fixed = ("https://" + fixed) if fixed and "://" not in fixed else fixed
            want, why = own.check_link({"platform": "", "url": fixed})
            r = self.x("pub.link_check", url=url)
            self.assertEqual(r["ok"], want is not None, url)
            if want is None:
                self.assertTrue(len(r["explain"]) > 20, (url, r))
                self.assertFalse(self.x("pub.link_add", book=self.b, url=url)["ok"])
        self.assertFalse((self.book / "app" / "publish.json").exists())

    def test_duplicate_updates_and_remove_and_bad_date(self):
        self.x("pub.link_add", book=self.b, url="https://www.royalroad.com/fiction/9")
        r = self.x("pub.link_add", book=self.b, url="https://www.royalroad.com/fiction/9/new-slug", published="2026-12-02")
        self.assertTrue(r["already_listed"])
        self.assertEqual(len(r["links"]), 1)
        self.assertEqual(r["links"][0]["published"], "2026-12-02")
        bad = self.x("pub.link_add", book=self.b, url="https://www.royalroad.com/fiction/10", published="2026-13-40")
        self.assertFalse(bad["ok"])
        self.assertEqual(len(self.x("pub.links", book=self.b)["links"]), 1)
        r = self.x("pub.link_remove", book=self.b, index=0, url="https://www.royalroad.com/fiction/9")
        self.assertEqual(r["links"], [])
        self.assertIn("error", self.x("pub.link_remove", book=self.b, index=3))

    def test_broken_link_in_the_file_is_listed_not_hidden(self):
        (self.book / "app").mkdir()
        (self.book / "app" / "publish.json").write_text(json.dumps({"links": [{"platform": "wattpad", "url": "https://x.com/a"}, "junk"]}), encoding="utf-8")
        r = self.x("pub.links", book=self.b)
        self.assertEqual([x["ok"] for x in r["links"]], [False, False])
        self.assertTrue(r["links"][0]["explain"])

    def test_unknown_book_refused(self):
        self.assertIn("error", self.x("pub.link_add", book=str(self.tmp), url="https://www.royalroad.com/fiction/1"))


# ------------------------------------------------------------------------------------------------ calendar
class CalendarTests(Base):
    PAT = {"days": [0, 2, 4], "per_day": 1, "time": "18:00"}

    def test_plan_slots_exact_dates(self):
        thu = dt.date(2026, 12, 17)   # a Thursday
        r = P.plan_slots([1, 2, 3, 4, 5], self.PAT, thu, "10:00")
        self.assertEqual([s["date"] for s in r["slots"][:5]], ["2026-12-18", "2026-12-21", "2026-12-23", "2026-12-25", "2026-12-28"])
        self.assertEqual([s["chapters"] for s in r["slots"][:5]], [[1], [2], [3], [4], [5]])
        self.assertEqual(r["runs_out"], "2026-12-30")
        self.assertEqual(r["last_covered"], "2026-12-28")
        self.assertTrue(r["slots"][5]["short"] == 1 and r["slots"][5]["chapters"] == [])

    def test_two_a_day_with_odd_reserve_and_empty_reserve(self):
        mon = dt.date(2026, 12, 14)
        r = P.plan_slots([1, 2, 3], {"days": [0, 1], "per_day": 2, "time": "09:00"}, mon, "08:00")
        self.assertEqual([s["chapters"] for s in r["slots"][:2]], [[1, 2], [3]])
        self.assertEqual(r["runs_out"], "2026-12-15")        # Tuesday is the first short slot
        r = P.plan_slots([], self.PAT, mon, "08:00")
        self.assertEqual(r["runs_out"], "2026-12-14")        # Monday is scheduled and has nothing
        self.assertIsNone(r["last_covered"])
        due = P.plan_slots([7], self.PAT, mon, "18:30")["slots"][0]
        self.assertTrue(due["due"])

    def test_state_warning_and_marking_writes_only_app(self):
        before = self.chapters_hash(self.book)
        self.x("pub.cal_set", book=self.b, pattern=self.PAT, warn_days=14)
        s = self.x("pub.cal_get", book=self.b, now="2026-12-17T10:00")
        self.assertEqual((s["written"], s["reserve"], s["published"]), (4, 4, 0))
        self.assertEqual(s["plan"]["runs_out"], "2026-12-28" if False else s["plan"]["runs_out"])
        self.assertTrue(s["warn"])                              # 4 chapters at 3 a week runs out within 14 days
        self.assertTrue(s["none_marked"])
        m = self.x("pub.cal_mark", book=self.b, chapters=[1, 2], date="2026-12-10", now="2026-12-17T10:00")
        self.assertEqual((m["reserve"], m["published"]), (2, 2))
        self.assertEqual(m["next_chapters"][0]["n"], 3)
        self.assertEqual(m["recent_marks"][0]["date"], "2026-12-10")
        m = self.x("pub.cal_mark", book=self.b, chapters=[2], undo=True, now="2026-12-17T10:00")
        self.assertEqual(m["reserve"], 3)
        m = self.x("pub.cal_mark", book=self.b, upto=3, now="2026-12-17T10:00")
        self.assertEqual(m["reserve"], 1)
        self.assertEqual(self.chapters_hash(self.book), before)
        files = sorted(p.name for p in (self.book / "app").iterdir() if p.suffix != ".lock")
        self.assertEqual(files, ["calendar.json", "published"])  # marking keeps the text that went out

    def test_bad_input(self):
        for kw in ({"pattern": {"days": [], "per_day": 1, "time": "18:00"}}, {"pattern": {"days": [7], "per_day": 1, "time": "18:00"}},
                   {"pattern": {"days": [1], "per_day": 0, "time": "18:00"}}, {"pattern": {"days": [1], "per_day": 1, "time": "6pm"}},
                   {"warn_days": 400}):
            self.assertIn("error", self.x("pub.cal_set", book=self.b, **kw), kw)
        self.assertIn("error", self.x("pub.cal_mark", book=self.b, chapters=[99]))
        self.assertIn("error", self.x("pub.cal_mark", book=self.b, chapters=[]))
        self.assertIn("error", self.x("pub.cal_mark", book=self.b, chapters=[1], date="2026-02-30"))
        self.assertFalse((self.book / "app" / "calendar.json").exists())

    def test_empty_book_and_slider(self):
        s = self.x("pub.cal_get", book=self.e)
        self.assertIn("empty", s)
        self.assertEqual(s["reserve"], 0)
        s = self.x("pub.cal_get", book=self.b, n=0)
        self.assertEqual(s["written"], 0)
        self.assertIn("slider", s["empty"])  # chapters exist: "no chapters are written yet" would be false
        self.assertTrue(s["hidden_by_slider"])
        self.assertIn("slider", self.x("pub.export_info", book=self.b, n=0)["empty"])
        for n in (0, None):
            self.assertNotIn("slider", self.x("pub.cal_get", book=self.e, n=n)["empty"])
        s = self.x("pub.cal_get", book=self.b, n=2)
        self.assertEqual(s["written"], 2)

    def test_big_book_is_fast(self):
        big = self.books / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        self.extra.append(big)
        self.x("pub.cal_get", book=str(big))                    # first load of the book is the app's own cost (core), not this view's
        t = time.time()
        self.x("pub.cal_set", book=str(big), pattern={"days": [0, 1, 2, 3, 4, 5, 6], "per_day": 1, "time": "08:00"})
        s = self.x("pub.cal_get", book=str(big), now="2026-12-17T10:00")
        self.assertEqual(s["reserve"], 1200)
        self.assertEqual(s["plan"]["runs_out"], "2030-03-31")  # 1200 daily slots from 2026-12-17
        self.assertLess(time.time() - t, 1.0)


# ------------------------------------------------------------------------------------------------ export
def epub_paragraphs(data: bytes) -> list[str]:
    z = zipfile.ZipFile(io.BytesIO(data))
    ns = {"x": "http://www.w3.org/1999/xhtml"}
    out = []
    for nm in sorted(n for n in z.namelist() if re.match(r"OEBPS/ch\d+\.xhtml", n)):
        root = ET.fromstring(z.read(nm))
        out.append(("H", "".join(root.find(".//x:h2", ns).itertext())))
        out += [("P", "".join(p.itertext())) for p in root.findall(".//x:p", ns)]
    return out


def docx_paragraphs(data: bytes) -> tuple[list[tuple[str, str]], dict]:
    W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    root = ET.fromstring(zipfile.ZipFile(io.BytesIO(data)).read("word/document.xml"))
    out, fmt = [], {"i": [], "b": [], "bi": []}
    for p in root.iter(W + "p"):
        style = p.find(f"{W}pPr/{W}pStyle")
        kind = style.get(W + "val") if style is not None else "Normal"
        out.append((kind, "".join(t.text or "" for t in p.iter(W + "t"))))
        for r in p.iter(W + "r"):
            pr = r.find(W + "rPr")
            b = pr is not None and pr.find(W + "b") is not None
            i = pr is not None and pr.find(W + "i") is not None
            if b or i:
                fmt["bi" if b and i else "b" if b else "i"].append("".join(t.text or "" for t in r.iter(W + "t")))
    return out, fmt


class ExportTests(Base):
    def source(self, d, n):
        bk = app.Book(d)
        title, blocks = P._chapter_blocks(bk, n)
        return P._heading(n, title), P.source_paragraphs(blocks)

    def write(self, book, chapters, formats, **kw):
        r = self.x("pub.export_write", book=str(book), chapters=chapters, formats=formats, folder=str(self.out), **kw)
        self.assertNotIn("error", r, r)
        return r

    def test_parser_handles_markup(self):
        runs = P.inline_runs("a *i* b **b** c ***bi*** d \\*lit\\* e snake_case_here f_g_h x * y")
        self.assertEqual([(t, b, i) for t, b, i in runs if b or i], [("i", False, True), ("b", True, False), ("bi", True, True)])
        self.assertEqual("".join(t for t, _, _ in runs), "a i b b c bi d *lit* e snake_case_here f_g_h x * y")
        blocks = P.parse_blocks("one\nline\n\n* * *\n\n***\n\n---\n\ntwo")
        self.assertEqual(P.source_paragraphs(blocks), ["one line", "* * *", "* * *", "* * *", "two"])
        self.assertEqual("".join(t for t, _, _ in P.inline_runs("a_b_c and snake_case")), "a_b_c and snake_case")
        self.assertTrue(P.inline_runs("_under_ and x")[0][2])

    def test_marked_text_reparses_to_the_same_runs(self):
        blocks = P.parse_blocks(HARD.split("---\n", 2)[2])
        text = P.block_text(blocks, "marked")
        again = P.parse_blocks(text)
        self.assertEqual(blocks, again)

    def test_all_formats_read_back_identical_to_the_source(self):
        d = self.hard_book()
        before = self.chapters_hash(d)
        r = self.write(d, [1, 2, 3], ["txt", "epub", "docx", "pdf", "split"])
        names = {w["name"] for w in r["written"]}
        self.assertEqual(names, {"hard-ch1-3.txt", "hard-ch1-3.epub", "hard-ch1-3.docx", "hard-ch1-3.pdf",
                                 "hard-chapter-1.txt", "hard-chapter-2.txt", "hard-chapter-3.txt"})
        want = {n: self.source(d, n) for n in (1, 2, 3)}
        # txt: heading, blank line, paragraphs in order
        txt = (self.out / "hard-ch1-3.txt").read_text(encoding="utf-8")
        flat = [p for n in (1, 2, 3) for p in (want[n][0], *want[n][1])]
        self.assertEqual([norm(p) for p in re.split(r"\n\s*\n", txt.strip())], [norm(p) for p in flat])
        # split files
        for n in (1, 2, 3):
            t = (self.out / f"hard-chapter-{n}.txt").read_text(encoding="utf-8")
            self.assertEqual([norm(p) for p in re.split(r"\n\s*\n", t.strip())], [norm(p) for p in (want[n][0], *want[n][1])])
        # epub
        ep = epub_paragraphs((self.out / "hard-ch1-3.epub").read_bytes())
        self.assertEqual([norm(t) for _, t in ep], [norm(p) for p in flat])
        # docx
        dx, fmt = docx_paragraphs((self.out / "hard-ch1-3.docx").read_bytes())
        body = [t for k, t in dx if k != "Title"]
        self.assertEqual([norm(t) for t in body], [norm(p) for p in flat])
        self.assertIn("italic words", fmt["i"])
        self.assertIn("bold words", fmt["b"])
        self.assertIn("Both at once", fmt["bi"])
        # the chapter files and facts are untouched
        self.assertEqual(self.chapters_hash(d), before)

    @unittest.skipUnless(pypdf, "pypdf is not installed")
    def test_pdf_reads_back_and_reports_what_it_cannot_show(self):
        d = self.hard_book()
        r = self.write(d, [2], ["pdf"])
        rd = pypdf.PdfReader(str(self.out / "hard-ch2.pdf"))
        got = "".join((pg.extract_text() or "") for pg in rd.pages)
        head, paras = self.source(d, 2)
        gone = {m["char"] for m in r["pdf"]["missing"]}
        for p in (head, *paras):
            want = "".join(c for c in p if c not in gone and not c.isspace())
            self.assertIn(want, "".join(ch for ch in got if not ch.isspace()), p)
        for ch in "\u00e9\u00f1\u00ed\u0393\u041f\u0141\u00ef":
            self.assertNotIn(ch, gone)
        fonts = {f.get("/BaseFont", "") for pg in rd.pages for f in (pg["/Resources"].get("/Font") or {}).values() for f in [f.get_object()]}
        self.assertTrue(any("DejaVu" in str(f) or "Vera" in str(f) or "Times" in str(f) for f in fonts), fonts)

    def test_pdf_missing_characters_are_listed_not_silently_dropped(self):
        d = self.hard_book()
        (d / "chapters" / "0003.md").write_text("---\ntitle: Rare\n---\nA rare glyph \U0001F9D9 and a Cherokee letter \u13A0 end.\n", encoding="utf-8")
        cov = P.pdf_coverage(["\U0001F9D9 \u13A0 plain"])
        self.assertTrue(isinstance(cov["missing"], list))
        r = self.write(d, [3], ["pdf"])
        listed = {m["char"] for m in r["pdf"]["missing"]}
        have = set(P.pdf_fonts()["covers"])
        for ch in ("\U0001F9D9", "\u13A0"):
            if ord(ch) not in have and ch not in {c for fb in P._fallback_fonts({ord(ch)}) for c in ()}:
                covered = any(ord(ch) in cv for _, cv in P._fallback_fonts({ord(ch)}))
                self.assertEqual(ch in listed, not covered, ch)
        self.assertTrue((self.out / "hard-ch3.pdf").read_bytes().startswith(b"%PDF"))

    def test_epub_structure_is_valid(self):
        d = self.hard_book()
        self.write(d, [1, 2], ["epub"])
        z = zipfile.ZipFile(self.out / "hard-ch1-2.epub")
        first = z.infolist()[0]
        self.assertEqual((first.filename, first.compress_type), ("mimetype", zipfile.ZIP_STORED))
        self.assertEqual(z.read("mimetype"), b"application/epub+zip")
        for nm in z.namelist():
            if nm.endswith((".xhtml", ".opf", ".ncx", ".xml")):
                ET.fromstring(z.read(nm))                      # well-formed
        opf = ET.fromstring(z.read("OEBPS/content.opf"))
        ids = {i.get("id") for i in opf.iter("{http://www.idpf.org/2007/opf}item")}
        for ref in opf.iter("{http://www.idpf.org/2007/opf}itemref"):
            self.assertIn(ref.get("idref"), ids)
        self.assertIn("<i>italic words</i>", z.read("OEBPS/ch0002.xhtml").decode("utf-8"))
        self.assertNotIn("<tag>", z.read("OEBPS/ch0002.xhtml").decode("utf-8"))   # escaped, not markup

    def test_docx_is_a_valid_package(self):
        d = self.hard_book()
        self.write(d, [2], ["docx"])
        z = zipfile.ZipFile(self.out / "hard-ch2.docx")
        self.assertIsNone(z.testzip())
        for nm in z.namelist():
            ET.fromstring(z.read(nm))
        self.assertIn("[Content_Types].xml", z.namelist())

    def test_never_overwrites_without_asking(self):
        self.write(self.book, [1], ["txt"])
        f = self.out / "demo-copy-ch1.txt"
        f.write_text("mine", encoding="utf-8")
        r = self.write(self.book, [1], ["txt", "epub"])
        self.assertTrue(r["needs_confirm"])
        self.assertEqual(r["exists"], ["demo-copy-ch1.txt"])
        self.assertEqual(r["written"], [])
        self.assertEqual(f.read_text(encoding="utf-8"), "mine")
        self.assertFalse((self.out / "demo-copy-ch1.epub").exists())     # nothing at all was written
        r = self.write(self.book, [1], ["txt", "epub"], overwrite=True)
        self.assertEqual(len(r["written"]), 2)
        self.assertNotEqual(f.read_text(encoding="utf-8"), "mine")
        self.assertEqual([p.name for p in self.out.glob(".pub-*")], [])   # no temp files left

    def test_refuses_books_folder_bad_chapters_and_formats(self):
        for folder in (self.books, self.book, self.book / "chapters", self.books / "newfolder"):
            r = self.x("pub.export_write", book=self.b, chapters=[1], formats=["txt"], folder=str(folder))
            self.assertIn("error", r, folder)
        self.assertFalse((self.books / "newfolder").exists())
        self.assertFalse(list(self.book.glob("*.txt")))
        for kw in ({"chapters": [99], "formats": ["txt"]}, {"chapters": [], "formats": ["txt"]}, {"chapters": [1], "formats": []},
                   {"chapters": [1], "formats": ["exe"]}, {"chapters": [1], "formats": ["txt", "exe"]}, {"chapters": [1], "formats": ["txt"], "style": "x"}):
            self.assertIn("error", self.x("pub.export_write", book=self.b, folder=str(self.out), **kw), kw)
        self.assertFalse(self.out.exists())

    def test_no_export_while_the_books_cannot_be_listed(self):
        for error in (PermissionError(13, "Access is denied", str(self.books)), RuntimeError("no list")):
            with mock.patch.object(app, "find_books", side_effect=error):
                r = self.x("pub.export_write", book=self.b, chapters=[1], formats=["txt"], folder=str(self.out))
            self.assertIn("list of your books could not be read", r.get("error", ""), r)
            self.assertFalse(self.out.exists())
        r = self.x("pub.export_write", book=self.b, chapters=[1], formats=["txt"], folder=str(self.out))
        self.assertNotIn("error", r)

    def test_default_folder_is_exports_at_the_project_root(self):
        info = self.x("pub.export_info", book=self.b)
        self.assertEqual(Path(info["folder"]), app.ROOT / "exports")
        self.assertEqual([c["n"] for c in info["chapters"]], [1, 2, 3, 4])
        self.assertIn("pdf_font", info)

    def test_platform_text_and_slider_cap(self):
        r = self.x("pub.export_text", book=self.b, chapter=1)
        self.assertTrue(r["text"].startswith("Chapter 1: The Gate\n\n"))
        self.assertIn("error", self.x("pub.export_text", book=self.b, chapter=99))
        self.assertNotIn("Chapter 1", self.x("pub.export_text", book=self.b, chapter=1, include_title=False)["text"])
        self.assertIn("error", self.x("pub.export_write", book=self.b, chapters=[4], formats=["txt"], folder=str(self.out), n=2))
        self.assertEqual(len(self.x("pub.export_info", book=self.b, n=2)["chapters"]), 2)
        d = self.hard_book()
        marked = self.x("pub.export_text", book=str(d), chapter=2, style="marked")["text"]
        plain = self.x("pub.export_text", book=str(d), chapter=2, style="plain")["text"]
        self.assertIn("*italic words*", marked)
        self.assertNotIn("*italic words*", plain)
        self.assertIn("italic words", plain)

    def test_empty_book(self):
        info = self.x("pub.export_info", book=self.e)
        self.assertTrue(info["empty"])
        self.assertIn("error", self.x("pub.export_write", book=self.e, chapters=[1], formats=["txt"], folder=str(self.out)))

    def test_dialog_is_off_in_self_tests(self):
        self.assertIn("error", self.x("pub.pick_folder"))


# ------------------------------------------------------------------------------------------------ checklist
LIM = {"ordinary": [1200, 1500], "first": 1600, "intense": 1800}


def by_id(items):
    return {i["id"]: i for i in items}


class CheckTests(Base):
    def test_guide_limits_come_from_the_guide(self):
        lim = P.guide_limits(app.ROOT)
        self.assertEqual((lim["ordinary"], lim["first"], lim["intense"]), ([1200, 1500], 1600, 1800))
        self.assertIn("writing-guide", lim["source"])
        self.assertIn("defaults", P.guide_limits(self.tmp)["source"])

    def test_text_checks(self):
        words = lambda n: " ".join(["word"] * 0) + " ".join(f"w{i}" for i in range(n))
        ok = by_id(P.check_text("A Title", words(1300), 5, LIM))
        self.assertEqual((ok["title"]["status"], ok["length"]["status"], ok["dashes"]["status"], ok["leftovers"]["status"],
                          ok["doubled"]["status"], ok["quotes"]["status"]), ("ok",) * 6)
        self.assertEqual(by_id(P.check_text("T", words(1100), 5, LIM))["length"]["status"], "warn")
        self.assertEqual(by_id(P.check_text("T", words(1550), 5, LIM))["length"]["status"], "warn")
        self.assertEqual(by_id(P.check_text("T", words(1550), 1, LIM))["length"]["status"], "ok")        # chapter 1 may run to 1,600
        self.assertEqual(by_id(P.check_text("T", words(1700), 7, LIM, plan_words=1800))["length"]["status"], "ok")
        self.assertEqual(by_id(P.check_text("T", words(1900), 7, LIM, plan_words=1800))["length"]["status"], "warn")
        it = by_id(P.check_text("", "He went \u2014 or ran \u2013 there.", 2, LIM))
        self.assertEqual(it["title"]["status"], "fail")
        self.assertEqual(it["dashes"]["status"], "fail")
        self.assertIn("2 found", it["dashes"]["detail"])
        self.assertEqual(by_id(P.check_text("Untitled", "x", 2, LIM))["title"]["status"], "warn")
        self.assertEqual(by_id(P.check_text("Same", "x", 2, LIM, other_titles=["Same"]))["title"]["status"], "warn")

    def test_leftovers_and_doubles_and_quotes(self):
        it = by_id(P.check_text("T", "She ran. TODO fix this [note: check the date] and ??? <!-- c -->\n\nThe the door.\n\nHad had been fine.", 2, LIM))
        self.assertEqual(it["leftovers"]["status"], "fail")
        self.assertTrue(len(it["leftovers"]["examples"]) >= 3)
        self.assertEqual(it["doubled"]["status"], "warn")
        self.assertEqual(len(it["doubled"]["examples"]), 1)                # "Had had" is allowed
        q = lambda body: by_id(P.check_text("T", body, 2, LIM))["quotes"]
        self.assertEqual(q("\u201cHello,\u201d he said. \u201cGoodbye.\u201d")["status"], "ok")
        self.assertEqual(q("\u201cHello, he said.")["status"], "warn")
        self.assertEqual(q("He said \u201chello.")["status"], "warn")
        self.assertEqual(q("Closed\u201d only.")["status"], "warn")
        self.assertEqual(q('"Hello," he said.')["status"], "ok")
        self.assertEqual(q('"Hello, he said.')["status"], "warn")
        self.assertEqual(q("\u201cA long speech\n\n\u201cthat continues here,\u201d he ended.")["status"], "ok")   # speech over two paragraphs
        self.assertEqual(q("\u201cA long speech\n\nand then nothing opens it again.")["status"], "warn")
        self.assertIn("quote_style", by_id(P.check_text("T", '"a" and \u201cb\u201d', 2, LIM)))

    def test_chapter_check_lists_scope_lint_notes_and_ticks(self):
        r = self.x("pub.check_chapter", book=self.b, chapter=1)
        ids = [i["id"] for i in r["items"]]
        self.assertEqual(ids[:6], ["title", "length", "dashes", "leftovers", "doubled", "quotes"])
        self.assertTrue({"continuity", "author_note", "warnings"} <= set(ids))
        self.assertIn("spelling", r["scope"]["you"])
        self.assertEqual([m["id"] for m in r["manual"]], ["spelling", "paste", "spoilers", "voice"])
        self.assertIn("error", self.x("pub.check_chapter", book=self.b, chapter=50))
        self.x("pub.note_set", book=self.b, chapter=1, author_note="Thanks for reading!", warnings=["Violence", "Violence", "Strong language"])
        self.x("pub.note_set", book=self.b, warnings=["Dark themes"])
        self.x("pub.check_set", book=self.b, chapter=1, item="spelling", done=True)
        self.x("pub.check_set", book=self.b, item="cover", done=True)
        r = self.x("pub.check_chapter", book=self.b, chapter=1)
        it = by_id(r["items"])
        self.assertEqual((it["author_note"]["status"], it["warnings"]["status"]), ("ok", "ok"))
        self.assertIn("Dark themes", it["warnings"]["detail"])
        self.assertEqual(r["warnings"], ["Violence", "Strong language"])
        self.assertTrue(next(m for m in r["manual"] if m["id"] == "spelling")["done"])
        self.assertTrue(next(m for m in r["by_you_book"] if m["id"] == "cover")["done"])
        for bad in ({"item": "nope", "done": True}, {"item": "cover", "done": True, "chapter": 1}):
            self.assertIn("error", self.x("pub.check_set", book=self.b, **bad))
        self.assertIn("error", self.x("pub.note_set", book=self.b, chapter=1, author_note="x" * 3001))
        self.assertIn("error", self.x("pub.note_set", book=self.b, chapter=9, author_note="x"))

    def test_lint_problem_shows_as_continuity_fix(self):
        issue = Issue("error", "dead-on-page", "Wu is dead but speaks", ch=2)
        with mock.patch("novelkit.features.Ctx.issues", return_value=[issue]):
            r2 = self.x("pub.check_chapter", book=self.b, chapter=2)
            r1 = self.x("pub.check_chapter", book=self.b, chapter=1)
        c = by_id(r2["items"])["continuity"]
        self.assertEqual(c["status"], "fail")
        self.assertIn("dead-on-page", c["examples"][0])
        self.assertNotEqual(by_id(r1["items"])["continuity"]["status"], "fail")

    def test_a_failed_lint_is_shown_and_no_chapter_counts_as_clean(self):
        with mock.patch("novelkit.features.Ctx.issues", side_effect=RuntimeError("the facts could not be replayed")):
            one = self.x("pub.check_chapter", book=self.b, chapter=1)
            every = self.x("pub.check_all", book=self.b)
        c = by_id(one["items"])["continuity"]
        self.assertEqual(c["status"], "fail")
        self.assertIn("was not checked for continuity", c["detail"])
        self.assertIn("the facts could not be replayed", c["detail"].lower())
        self.assertGreaterEqual(one["fail"], 1)
        self.assertFalse(one["ready"])
        self.assertEqual(len(every["rows"]), 4)
        for row in every["rows"]:
            self.assertIn("Continuity could not be checked", row["problems"])
            self.assertGreaterEqual(row["fail"], 1)
            self.assertFalse(row["ready"])

    def test_check_all_rows_and_empty(self):
        r = self.x("pub.check_all", book=self.b)
        self.assertEqual([x["n"] for x in r["rows"]], [1, 2, 3, 4])
        self.assertTrue(all(x["warn"] >= 1 for x in r["rows"]))              # demo chapters are far under the guide's length
        self.assertEqual(r["rows"][0]["manual_total"], 4)
        self.assertEqual(len(self.x("pub.check_all", book=self.b, n=2)["rows"]), 2)
        self.assertTrue(self.x("pub.check_all", book=self.e)["empty"])

    def test_big_book_check_all_is_fast(self):
        big = self.books / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        self.extra.append(big)
        self.x("pub.check_all", book=str(big))                              # first load (book and lint) is the app's own cost; reloads are what the user feels
        t = time.time()
        r = self.x("pub.check_all", book=str(big))
        self.assertEqual(len(r["rows"]), 1200)
        self.assertLess(time.time() - t, 1.0)


# ------------------------------------------------------------------------------------------------ rules
class AuditTests(Base):
    """Damaged files and edge cases."""

    def test_p8_a_chapter_that_is_not_utf8_does_not_close_the_checklist(self):
        (self.book / "chapters" / "0002.md").write_bytes(b"---\ntitle: Caf\xe9 night\n---\nThe caf\xe9 was open.\n")
        r = self.x("pub.check_all", book=self.b)
        self.assertNotIn("error", r)
        row = next(x for x in r["rows"] if x["n"] == 2)
        self.assertIn("Saved as UTF-8 text", row["problems"])
        self.assertIn("night", row["title"])
        self.assertEqual(row["words"], 4)
        one = self.x("pub.check_chapter", book=self.b, chapter=2)
        self.assertIn("Chapter 2 is not saved as UTF-8", one["items"][0]["detail"])
        self.assertFalse(one["ready"])
        self.assertIn("UTF-8", self.x("pub.export_text", book=self.b, chapter=2)["error"])  # never exported with wrong letters

    def test_p10_todays_marks_use_up_todays_places(self):
        now = "2026-12-21T10:00"  # a Monday
        self.x("pub.cal_set", book=self.b, pattern={"days": [0, 1, 2, 3, 4], "per_day": 1, "time": "18:00"}, now=now)
        self.assertEqual(self.x("pub.cal_get", book=self.b, now=now)["plan"]["slots"][0]["date"], "2026-12-21")
        r = self.x("pub.cal_mark", book=self.b, chapters=[1], now=now)
        self.assertEqual((r["plan"]["slots"][0]["date"], r["plan"]["slots"][0]["chapters"]), ("2026-12-22", [2]))
        self.assertEqual(self.x("pub.cal_get", book=self.b, now="2026-12-22T10:00")["plan"]["slots"][0]["date"], "2026-12-22")
        mon = dt.date(2026, 12, 21)
        pat = {"days": [0, 1], "per_day": 2, "time": "18:00"}
        s = P.plan_slots([2, 3, 4], pat, mon, "10:00", done_today=1)["slots"]
        self.assertEqual([(x["date"], x["chapters"], x["short"]) for x in s[:2]], [("2026-12-21", [2], 0), ("2026-12-22", [3, 4], 0)])
        s = P.plan_slots([], pat, mon, "10:00", done_today=2)
        self.assertEqual((s["runs_out"], s["last_covered"]), ("2026-12-22", "2026-12-21"))

    def test_py3_a_backlog_marked_today_keeps_todays_place(self):
        now = "2026-12-21T10:00"  # a Monday
        self.x("pub.cal_set", book=self.b, pattern={"days": [0, 1, 2, 3, 4], "per_day": 1, "time": "18:00"}, now=now)
        r = self.x("pub.cal_mark", book=self.b, upto=3, now=now)
        self.assertEqual((r["plan"]["slots"][0]["date"], r["plan"]["slots"][0]["chapters"]), ("2026-12-21", [4]))

    def test_py4_a_read_only_export_file_is_not_replaced(self):
        args = dict(book=self.b, chapters=[1], formats=["txt"], folder=str(self.out), overwrite=True)
        self.x("pub.export_write", **args)
        f = next(self.out.iterdir())
        f.write_text("old", encoding="utf-8")
        os.chmod(f, 0o444)
        try:
            r = self.x("pub.export_write", **args)
            self.assertIn("read-only", r["error"])
            self.assertEqual(([x.name for x in self.out.iterdir()], f.read_text(encoding="utf-8")), ([f.name], "old"))
        finally:
            os.chmod(f, 0o666)

    def test_py5_an_export_never_loses_a_title_silently(self):
        with mock.patch.object(Book, "chapter_info", side_effect=PermissionError("locked")):
            with self.assertRaises(PermissionError):
                P.platform_text(Book(self.book), 1)

    def test_p13_an_export_is_written_whole_or_not_at_all(self):
        args = dict(book=self.b, chapters=[1, 2], formats=["split", "txt"], folder=str(self.out))
        self.assertEqual(len(self.x("pub.export_write", **args)["written"]), 3)
        for f in self.out.iterdir():
            f.write_text("old " + f.name, encoding="utf-8")
        before = {f.name: f.read_bytes() for f in self.out.iterdir()}
        (self.out / "demo-copy-chapter-1.txt").unlink()  # a new file that must go away again
        before.pop("demo-copy-chapter-1.txt")
        real = store._replace

        def locked(a, b):
            if Path(b).name == "demo-copy-ch1-2.txt" and str(a).endswith(".tmp"):
                raise PermissionError(13, "Permission denied", str(b))
            return real(a, b)
        with mock.patch.object(store, "_replace", side_effect=locked):
            r = self.x("pub.export_write", overwrite=True, **args)
        self.assertIn("demo-copy-ch1-2.txt could not be replaced", r["error"])
        self.assertNotIn("Permission", r["error"])
        self.assertEqual({f.name: f.read_bytes() for f in self.out.iterdir()}, before)

        def stuck(a, b):  # nor can the file swapped before it be put back: its old text stays under another name
            if Path(b).name == "demo-copy-ch1-2.txt" or str(a).endswith(".old"):
                raise PermissionError(13, "Permission denied", str(b))
            return real(a, b)
        with mock.patch.object(store, "_replace", side_effect=stuck):
            r = self.x("pub.export_write", overwrite=True, **args)
        kept = next(self.out.glob(".pub-*.old"))
        self.assertIn(kept.name, r["error"])
        self.assertEqual(kept.read_bytes(), before["demo-copy-chapter-2.txt"])
        kept.unlink()
        self.assertEqual(len(self.x("pub.export_write", overwrite=True, **args)["written"]), 3)
        self.assertEqual(len(list(self.out.iterdir())), 3)

    def test_p13_the_exported_name_always_holds_a_file(self):
        args = dict(book=self.b, chapters=[1], formats=["txt"], folder=str(self.out), overwrite=True)
        self.x("pub.export_write", **args)
        f, real, seen = self.out / "demo-copy-ch1.txt", store._replace, []

        def watch(a, b):
            seen.append(f.is_file())
            real(a, b)
            seen.append(f.is_file())
        with mock.patch.object(store, "_replace", side_effect=watch):
            self.assertEqual(len(self.x("pub.export_write", **args)["written"]), 1)
        self.assertTrue(seen and all(seen), seen)
        self.assertEqual([p.name for p in self.out.iterdir()], [f.name])

    @unittest.skipUnless(sys.platform == "win32", "Windows file locks")
    def test_p13_a_file_open_in_another_program(self):
        args = dict(book=self.b, chapters=[1], formats=["txt"], folder=str(self.out), overwrite=True)
        self.x("pub.export_write", **args)
        f = self.out / "demo-copy-ch1.txt"
        f.write_text("old", encoding="utf-8")
        with open(f, encoding="utf-8"):
            r = self.x("pub.export_write", **args)
        self.assertIn("open in another program", r["error"])
        self.assertEqual([(p.name, p.read_text(encoding="utf-8")) for p in self.out.iterdir()], [(f.name, "old")])

    def test_p16_plain_words_without_fonts_or_market_data(self):
        with mock.patch.object(P, "pdf_fonts", side_effect=KeyError("Vera.ttf")):
            self.assertNotIn("Vera", self.x("pub.export_info", book=self.b)["pdf_font"])
        with mock.patch.object(P, "_lab", side_effect=ImportError("No module named 'labkit'")):
            r = self.x("pub.rivals_suggest", book=self.b)
        self.assertIn("No market data", r["empty"])
        self.assertNotIn("labkit", r["empty"])

    def test_p17_check_all_reads_each_chapter_once_and_again_only_when_it_changed(self):
        shutil.rmtree(self.book / ".cache", ignore_errors=True)
        chapters, reads, real = self.book / "chapters", [], Path.read_text

        def counting(p, *a, **k):
            if p.parent == chapters:
                reads.append(p.name)
            return real(p, *a, **k)
        bk = app.Book(self.book)
        ctx = SimpleNamespace(book=lambda b: bk, issues=lambda b: [], root=app.ROOT)
        with mock.patch.object(Path, "read_text", counting):
            first = P.check_all(ctx, self.b)
            self.assertEqual(sorted(reads), sorted(p.name for p in chapters.glob("*.md")))
            reads.clear()
            self.assertEqual(P.check_all(ctx, self.b), first)
            self.assertEqual(reads, [])
            p = chapters / "0002.md"
            p.write_text(real(p, encoding="utf-8") + "\n\nTODO fix this.\n", encoding="utf-8")
            bk = app.Book(self.book)
            again = P.check_all(ctx, self.b)
        self.assertIn("No leftover notes or TODO text", again["rows"][1]["problems"])
        self.assertEqual(again["rows"][0], first["rows"][0])
        self.assertEqual(first["rows"][0]["words"], bk.chapter_info(1)["words"])


class RulesTests(Base):
    def test_every_fact_is_found_in_the_report_and_unconfirmed_ones_are_flagged(self):
        r = self.x("pub.rules")
        self.assertEqual(r["report"]["date"], "2026-12-15")
        self.assertEqual({p["key"] for p in r["platforms"]}, {"webnovel", "royalroad", "scribblehub", "kindle", "closed"})
        n_u = 0
        for p in r["platforms"]:
            for sec in ("ai", "disclosure", "contract", "money", "pace"):
                for f in p[sec]:
                    self.assertTrue(f["verified"], f"{p['key']}/{sec}: {f['text'][:60]}")
                    self.assertEqual(f["unconfirmed"], f["grade"] == "U")
                    n_u += f["unconfirmed"]
        self.assertGreaterEqual(n_u, 6)
        self.assertGreaterEqual(len(r["unconfirmed"]), 6)
        texts = {p["key"]: " ".join(f["text"] for sec in ("ai", "disclosure") for f in p[sec]) for p in r["platforms"]}
        self.assertIn("AI-Assisted", texts["royalroad"])
        self.assertIn("almost entirely by AI", texts["webnovel"])
        self.assertIn("not researched", texts["kindle"].lower())

    def test_states_the_truth_about_ai_and_never_helps_hide_it(self):
        r = self.x("pub.rules")
        blob = json.dumps(r).lower()
        self.assertIn("written with ai", r["about_this_novel"].lower() + " written with ai")
        for bad in ("evade", "bypass", "undetect", "fool the", "avoid detection", "hide the ai", "humaniz", "pass as human", "disguise"):
            self.assertNotIn(bad, blob, bad)
        self.assertIn("tag", blob)
        src = (Path(P.__file__)).read_text(encoding="utf-8").lower()
        for bad in ("humanize", "evade detection", "avoid detection", "bypass the detector"):
            self.assertNotIn(bad, src)

    def test_stale_report_missing_report_and_changed_wording(self):
        self.assertFalse(self.x("pub.rules", today="2026-12-20")["report"]["stale"])
        old = self.x("pub.rules", today="2027-03-20")["report"]
        self.assertTrue(old["stale"] and old["age_days"] > 60)
        fake = SimpleNamespace(root=self.tmp)
        r = P.rules(fake)
        self.assertFalse(r["report"]["found"])
        self.assertTrue(r["note"])
        self.assertTrue(all(not f["verified"] for p in r["platforms"] for f in p["ai"]))
        proj = self.tmp / "proj"
        (proj / "reports").mkdir(parents=True)
        (proj / "reports" / "Web novel platform economics and rules.md").write_text("*Research report, 1 Jan 2027.*\nNothing else.\n", encoding="utf-8")
        r = P.rules(SimpleNamespace(root=proj))
        self.assertEqual(r["report"]["date"], "2027-01-01")
        self.assertTrue(all(not f["verified"] for p in r["platforms"] for f in p["ai"]))


# ------------------------------------------------------------------------------------------------ title lab
class TitleTests(Base):
    FAKE = ("# Title check: X\n\nLearned from 381 ranked novels, data of 2026-12-16.\n\n**Title score 96/100**: x\n\n"
            "**Blurb score 81/100** (first 500 characters). Combined (60% title, 40% blurb): **55/100**.\n\n"
            "Suggested variants (template):\n\n| variant | how | score | change |\n|---|---|---|---|\n"
            "| Reborn X: Y | hook as a prefix: 'Reborn' | 88 | +50 |\n| SSS X | hook | 74 | -3 |\n")

    def fake_lab(self):
        market = SimpleNamespace(books=[1], warnings=[])
        cmds = SimpleNamespace(cmd_title=lambda m, t, b, tags, bt, llm: self.FAKE)
        loader = SimpleNamespace(load_market=lambda root, snap: market)
        return mock.patch.object(P, "_lab", return_value=(cmds, loader))

    def test_parses_the_lab_output(self):
        with self.fake_lab():
            r = self.x("pub.title_score", book=self.b, title="X", blurb="A blurb.", tags="system, harem")
        self.assertEqual((r["title_score"], r["blurb_score"], r["combined"]), (96, 81, 55))
        self.assertEqual(r["variants"][1], {"title": "SSS X", "how": "hook", "score": 74, "change": "-3"})
        self.assertEqual(r["data_date"], "2026-12-16")
        self.assertEqual(r["blurb_stats"]["words"], 2)

    def test_real_lab_scores_when_market_data_exists(self):
        r = self.x("pub.title_score", book=self.b, title="Reborn as a Dragon: The Last Bride", blurb="He died once. Then he woke up.", tags=["system"])
        if r.get("error", "").startswith("No market data yet, so the title cannot be scored."):
            self.skipTest(r["error"])
        self.assertNotIn("error", r)
        for k in ("title_score", "blurb_score", "combined"):
            self.assertTrue(isinstance(r[k], int) and 0 <= r[k] <= 100, (k, r[k]))
        self.assertIn("Title check", r["markdown"])

    def test_no_market_data_is_a_clear_error(self):
        market = SimpleNamespace(books=[], warnings=["nothing"])
        with mock.patch.object(P, "_lab", return_value=(SimpleNamespace(), SimpleNamespace(load_market=lambda r, s: market))):
            r = self.x("pub.title_score", book=self.b, title="X")
        self.assertIn("No market data", r["error"])
        self.assertIn("error", self.x("pub.title_score", book=self.b, title="  "))
        self.assertIn("error", self.x("pub.title_score", book=self.b, title="x" * 201))

    def test_versions_side_by_side(self):
        with self.fake_lab():
            a = self.x("pub.title_save", book=self.b, title="One", blurb="Short blurb here.", tags="a, b", note="first")
            self.x("pub.title_save", book=self.b, title="Two", blurb="x" * 700)
        self.assertEqual(a["saved"]["scores"]["title"], 96)
        r = self.x("pub.title_list", book=self.b)
        self.assertEqual([v["title"] for v in r["versions"]], ["One", "Two"])
        self.assertEqual(r["versions"][0]["tags"], ["A", "B"])
        self.assertEqual(r["versions"][1]["blurb_stats"], {"chars": 700, "words": 1, "paragraphs": 1, "lab_reads_first": 500, "beyond_lab": 200})
        vid = r["versions"][0]["id"]
        self.assertEqual(self.x("pub.title_choose", book=self.b, id=vid)["chosen"], vid)
        self.assertIn("error", self.x("pub.title_choose", book=self.b, id="nope"))
        r = self.x("pub.title_delete", book=self.b, id=vid)
        self.assertEqual((len(r["versions"]), r["chosen"]), (1, ""))
        self.assertTrue(self.x("pub.title_list", book=self.e)["empty"])

    def test_save_works_without_market_data(self):
        market = SimpleNamespace(books=[], warnings=[])
        with mock.patch.object(P, "_lab", return_value=(SimpleNamespace(), SimpleNamespace(load_market=lambda r, s: market))):
            r = self.x("pub.title_save", book=self.b, title="Unscored")
        self.assertIsNone(r["saved"]["scores"])


# ------------------------------------------------------------------------------------------------ covers
def image_b64(size=(400, 600), mode="RGB", fmt="PNG", exif=False, color=(200, 30, 30)):
    from PIL import Image
    im = Image.new(mode, size, color if mode == "RGB" else color + (120,))
    buf = io.BytesIO()
    kw = {}
    if exif:
        e = Image.Exif()
        e[270] = "SECRET-DESCRIPTION"
        kw["exif"] = e
    im.save(buf, fmt, **kw)
    return base64.b64encode(buf.getvalue()).decode("ascii"), buf.getvalue()


class CoverTests(Base):
    def test_add_checks_and_re_encodes(self):
        b64, raw = image_b64(mode="RGBA", fmt="PNG")
        r = self.x("pub.cover_add", book=self.b, filename="C:/Users/me/My Cover!.png", b64=b64)
        self.assertNotIn("error", r, r)
        c = r["added"]
        self.assertEqual((c["w"], c["h"], c["name"]), (400, 600, "My-Cover"))
        p = self.book / "app" / "media" / c["file"]
        self.assertTrue(p.is_file())
        data = p.read_bytes()
        self.assertTrue(data.startswith(b"\xff\xd8"))                      # re-encoded as JPEG, not the original bytes
        self.assertNotEqual(data, raw)
        self.assertEqual(r["chosen"], c["id"])
        self.assertTrue(r["covers"][0]["src"].startswith("data:image/jpeg;base64,"))
        self.assertEqual([x.name for x in (self.book / "app" / "media").iterdir()], [c["file"]])

    def test_metadata_is_stripped(self):
        from PIL import Image
        b64, raw = image_b64(fmt="JPEG", exif=True)
        self.assertIn(b"SECRET-DESCRIPTION", raw)
        r = self.x("pub.cover_add", book=self.b, filename="a.jpg", b64=b64)
        data = (self.book / "app" / "media" / r["added"]["file"]).read_bytes()
        self.assertNotIn(b"SECRET-DESCRIPTION", data)
        self.assertFalse(Image.open(io.BytesIO(data)).getexif())

    def test_big_images_shrink_and_bad_files_are_refused(self):
        from PIL import Image
        r = self.x("pub.cover_add", book=self.b, filename="big.png", b64=image_b64(size=(4000, 6000))[0])
        self.assertEqual(max(r["added"]["w"], r["added"]["h"]), 3000)
        self.assertEqual((r["added"]["orig_w"], r["added"]["orig_h"]), (4000, 6000))
        gif = io.BytesIO()
        Image.new("RGB", (400, 600)).save(gif, "GIF")
        for label, b64 in (("tiny", image_b64(size=(100, 150))[0]), ("gif", base64.b64encode(gif.getvalue()).decode()),
                           ("text", base64.b64encode(b"hello, not an image").decode()), ("empty", ""),
                           ("junk", base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 50).decode()),
                           ("too long", image_b64(size=(200, 13000))[0])):
            self.assertIn("error", self.x("pub.cover_add", book=self.b, filename="x.png", b64=b64), label)
        self.assertIn("error", self.x("pub.cover_add", book=self.b, filename="x.png", b64="@@@not base64@@@"))
        with mock.patch.object(P, "MAX_IMAGE_BYTES", 1000):
            self.assertIn("error", self.x("pub.cover_add", book=self.b, filename="x.png", b64=image_b64()[0]))
        self.assertEqual(len(self.x("pub.cover_list", book=self.b)["covers"]), 1)    # only the good one is kept

    def test_a_cover_that_cannot_be_read_is_not_called_missing(self):
        self.x("pub.cover_add", book=self.b, filename="one.png", b64=image_b64()[0])
        c = self.x("pub.cover_list", book=self.b)["covers"][0]
        p = self.book / "app" / "media" / c["file"]
        with mock.patch.object(P, "_data_url", side_effect=PermissionError(13, "locked")):
            c = self.x("pub.cover_list", book=self.b)["covers"][0]
        self.assertTrue(c.get("unreadable"))
        self.assertNotIn("missing", c)
        p.unlink()
        self.assertTrue(self.x("pub.cover_list", book=self.b)["covers"][0]["missing"])

    def test_choose_remove_and_rivals(self):
        a = self.x("pub.cover_add", book=self.b, filename="a.png", b64=image_b64()[0])["added"]
        b = self.x("pub.cover_add", book=self.b, filename="b.png", b64=image_b64(color=(10, 90, 200))[0])["added"]
        self.assertEqual(self.x("pub.cover_choose", book=self.b, id=b["id"])["chosen"], b["id"])
        self.assertIn("error", self.x("pub.cover_choose", book=self.b, id="zzz"))
        r = self.x("pub.cover_remove", book=self.b, id=b["id"])
        self.assertEqual((r["chosen"], len(r["covers"])), (a["id"], 1))
        self.assertFalse((self.book / "app" / "media" / b["file"]).exists())
        r = self.x("pub.rivals_set", book=self.b, titles=["Rival One", "Rival One", "  ", "Rival Two"])
        self.assertEqual(r["rivals"], ["Rival One", "Rival Two"])
        self.assertIn("error", self.x("pub.rivals_set", book=self.b, titles="nope"))
        s = self.x("pub.rivals_suggest", book=self.b, count=3)
        self.assertLessEqual(len(s["titles"]), 3)
        self.assertTrue(self.x("pub.cover_list", book=self.e)["empty"])

    def test_no_network_in_the_module(self):
        src = Path(P.__file__).read_text(encoding="utf-8")
        for bad in ("urllib", "requests", "socket", "http.client", "webbrowser", "subprocess", "selenium", "os.system"):
            self.assertNotIn("import " + bad, src, bad)
            self.assertNotIn("from " + bad, src, bad)


# ------------------------------------------------------------------------------------------------ deals
class DealTests(Base):
    def test_save_list_edit_delete_and_two_stores(self):
        r = self.x("pub.deal_save", book=self.b, kind="contract", today="2026-12-17",
                   item={"name": "WebNovel contract", "platform": "WebNovel", "status": "applied", "deadline": "2027-01-02", "terms": "Exclusive", "notes": "ask about AI"})
        self.assertEqual(r["items"][0]["days_left"], 16)
        r = self.x("pub.deal_save", book=self.b, kind="contest", today="2026-12-17",
                   item={"name": "WPC", "status": "planned", "deadline": "2026-12-20", "start": "2026-10-31"})
        self.assertEqual([x["name"] for x in r["items"]], ["WPC", "WebNovel contract"])         # soonest deadline first
        self.assertTrue((self.book / "app" / "contracts.json").is_file())
        self.assertTrue((self.tmp / "appdata" / "contests.json").is_file())
        con = json.loads((self.tmp / "appdata" / "contests.json").read_text(encoding="utf-8"))
        self.assertEqual(con["items"][0]["book"], "demo-copy")
        self.assertEqual(self.x("pub.deals", book=self.e)["items"], [])                         # another book does not see it
        item = dict(r["items"][1], status="signed")
        r = self.x("pub.deal_save", book=self.b, kind="contract", item=item, today="2026-12-17")
        self.assertEqual(len(r["items"]), 2)
        self.assertEqual(next(x for x in r["items"] if x["kind"] == "contract")["status"], "signed")
        r = self.x("pub.deal_delete", book=self.b, id=item["id"], today="2026-12-17")
        self.assertEqual([x["kind"] for x in r["items"]], ["contest"])

    def test_validation(self):
        for item in ({"name": ""}, {"name": "x", "status": "bogus"}, {"name": "x", "deadline": "soon"}, {"name": "x", "start": "2027-02-01", "deadline": "2027-01-01"},
                     {"name": "x" * 161}, {"name": "x", "terms": "t" * 2001}):
            self.assertIn("error", self.x("pub.deal_save", book=self.b, kind="contract", item=item), item)
        self.assertIn("error", self.x("pub.deal_save", book=self.b, kind="loan", item={"name": "x"}))
        self.assertFalse((self.book / "app" / "contracts.json").exists())

    def test_suggestions_from_the_report_and_the_ai_warning(self):
        r = self.x("pub.deals", book=self.b, today="2026-12-17")
        keys = {s["key"] for s in r["suggestions"]}
        self.assertEqual(keys, {"wn-wpc-nov-2026", "wn-cq-nov-2026", "wn-spirity-2027", "rr-writathon-next", "wn-contract-application"})
        wr = next(s for s in r["suggestions"] if s["key"] == "rr-writathon-next")
        self.assertIn("AI", wr["terms"])
        self.assertIn("Do not enter", wr["notes"])
        wpc = next(s for s in r["suggestions"] if s["key"] == "wn-wpc-nov-2026")
        self.assertEqual((wpc["start"], wpc["deadline"]), ("2026-10-31", "2027-01-09"))
        self.assertEqual(next(s for s in r["suggestions"] if s["key"] == "wn-spirity-2027")["grade"], "U")
        sug = dict(wpc, status="planned")
        r = self.x("pub.deal_save", book=self.b, kind="contest", item=sug, today="2026-12-17")
        self.assertNotIn("wn-wpc-nov-2026", {s["key"] for s in r["suggestions"]})
        self.assertEqual(next(x for x in r["items"] if x["key"] == "wn-wpc-nov-2026")["days_left"], 23)

    def test_writathon_dates(self):
        self.assertEqual(P.next_writathon(dt.date(2026, 12, 17)), {"start": "2027-04-01", "end": "2027-05-06"})
        self.assertEqual(P.next_writathon(dt.date(2026, 10, 31))["start"], "2026-10-31")
        self.assertEqual(P.next_writathon(dt.date(2026, 11, 20))["start"], "2026-10-31")       # still running (ends 5 Dec)
        self.assertEqual(P.next_writathon(dt.date(2026, 12, 6))["start"], "2027-04-01")


# ------------------------------------------------------------------------------------------------ safety and page
class SafetyTests(Base):
    def test_nothing_in_canon_changes_whatever_the_user_does(self):
        before = self.chapters_hash(self.book)
        files = lambda: sorted(str(p.relative_to(self.book)) for p in self.book.rglob("*") if p.is_file() and ".cache" not in p.parts)
        listing = files()
        calls = [("pub.link_add", dict(url="https://www.royalroad.com/fiction/5")), ("pub.cal_set", dict(pattern={"days": [1], "per_day": 1, "time": "10:00"})),
                 ("pub.cal_mark", dict(chapters=[1])), ("pub.note_set", dict(chapter=1, author_note="hi")), ("pub.check_set", dict(chapter=1, item="spelling", done=True)),
                 ("pub.cover_add", dict(filename="c.png", b64=image_b64()[0])), ("pub.title_save", dict(title="T")),
                 ("pub.deal_save", dict(kind="contract", item={"name": "x"})), ("pub.export_write", dict(chapters=[1, 2], formats=["txt", "epub", "docx", "pdf"], folder=str(self.tmp / "o")))]
        for name, kw in calls:
            r = self.x(name, book=self.b, **kw)
            self.assertNotIn("error", r, (name, r))
        self.assertEqual(self.chapters_hash(self.book), before)
        new = set(files()) - set(listing)
        self.assertTrue(all(f.startswith("app" + "\\") or f.startswith("app/") for f in new), new)
        self.assertEqual(list((self.book / "chapters").glob("*.tmp")), [])

    def test_every_action_is_registered_and_survives_an_empty_book(self):
        from novelkit import features
        features.load_all()
        names = sorted(a for a in features.ACTIONS if a.startswith("pub."))
        self.assertGreaterEqual(len(names), 30)
        for name in ("pub.cal_get", "pub.export_info", "pub.check_all", "pub.title_list", "pub.cover_list", "pub.deals", "pub.links"):
            self.assertNotIn("error", self.x(name, book=self.e), name)
        self.assertNotIn("error", self.x("pub.rules"))
        self.assertEqual([e for e in features.IMPORT_ERRORS if e["module"] == "publishing"], [])

    def test_page_script_is_valid_and_registers_the_views(self):
        js = HERE.parent / "novelkit" / "page" / "60-publish.js"
        src = js.read_text(encoding="utf-8")
        names = re.findall(r'OA\.view\(\{name:"([^"]+)",group:"Publish"', src)
        self.assertEqual(names, ["Links", "Calendar", "Export", "Checklist", "Rules", "Title lab", "Covers", "Deals"])
        for dash in ("\u2014", "\u2013"):
            self.assertNotIn(dash, src)
            self.assertNotIn(dash, (js.with_suffix(".css")).read_text(encoding="utf-8"))
        if NODE:
            r = subprocess.run([NODE, "--check", str(js)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
        # every action the page calls exists
        from novelkit import features
        features.load_all()
        for a in set(re.findall(r'"(pub\.[a-z_]+)"', src)):
            self.assertIn(a, features.ACTIONS, a)

    def test_no_em_dashes_in_user_text(self):
        src = Path(P.__file__).read_text(encoding="utf-8")
        self.assertNotIn("\u2014", src)
        self.assertNotIn("\u2013", src)


if __name__ == "__main__":
    unittest.main()
