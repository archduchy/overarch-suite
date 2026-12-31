"""Bringing in an existing novel (S30): reading DOCX, EPUB, TXT and MD, finding chapters, hostile files, the new folder."""
from __future__ import annotations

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
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import _books_guard  # noqa: E402,F401
import _log_guard  # noqa: E402,F401
from novelkit import app  # noqa: E402
from novelkit.book import Book, count_words  # noqa: E402
from novelkit.features import bringin, bookops, publishing, store  # noqa: E402

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
TXT = """The Lantern Road

by A. Writer

Chapter 1: The Ferry

Mira counted *seven* lamps.  Two spaces stay.
A second line of the same paragraph.

“No,” she said… naïve café 1–2.

* * *

    Four spaces stay too.

Chapter 2

Chapter 3 of the old book was lost, she said, and nobody missed it.

Then she slept.

CHAPTER THREE - Ash
The last page.
"""


def zipped(files: dict) -> bytes:
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED) as z:
        for k, v in files.items():
            z.writestr(k, v)
    return b.getvalue()


def docx(body: str, styles: str = "", core: str = "", **more) -> bytes:
    f = {"word/document.xml": f'<?xml version="1.0"?><w:document xmlns:w="{W}" xmlns:mc="mc"><w:body>{body}</w:body></w:document>', **more}
    if styles:
        f["word/styles.xml"] = f'<w:styles xmlns:w="{W}">{styles}</w:styles>'
    if core:
        f["docProps/core.xml"] = core
    return zipped(f)


def p(*runs, style="") -> str:
    out = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    for r in runs:
        t, fmt = r if isinstance(r, tuple) else (r, "")
        out += f'<w:r><w:rPr>{fmt}</w:rPr><w:t xml:space="preserve">{t}</w:t></w:r>'
    return f"<w:p>{out}</w:p>"


H1 = '<w:style w:styleId="H1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>'


def epub(pages: dict, toc=None, more=None, opf_dir="OEBPS/") -> bytes:
    items = "".join(f'<item id="i{k}" href="{n}" media-type="application/xhtml+xml"/>' for k, n in enumerate(pages))
    spine = "".join(f'<itemref idref="i{k}"/>' for k in range(len(pages)))
    f = {"mimetype": "application/epub+zip",
         "META-INF/container.xml": f'<container><rootfiles><rootfile full-path="{opf_dir}b.opf"/></rootfiles></container>',
         **{opf_dir + n: v for n, v in pages.items()}}
    if toc:
        items += '<item id="ncx" href="t.ncx" media-type="application/x-dtbncx+xml"/>'
        f[opf_dir + "t.ncx"] = "<ncx><navMap>" + "".join(
            f'<navPoint><navLabel><text>{t}</text></navLabel><content src="{h}"/></navPoint>' for h, t in toc.items()) + "</navMap></ncx>"
    f[opf_dir + "b.opf"] = ('<package xmlns:dc="d"><metadata><dc:title>The Book</dc:title></metadata><manifest>' + items
                            + '<item id="css" href="s.css" media-type="text/css"/></manifest><spine toc="ncx">' + spine + "</spine></package>")
    f[opf_dir + "s.css"] = "p{margin:0}.it2, span.it{font-style: italic}\n.bo{font-weight:700}"
    f.update(more or {})
    return zipped(f)


def page(body: str) -> str:
    return f'<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>{body}</body></html>'


class Base(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory(prefix="nk-bringin-")
        self.addCleanup(t.cleanup)
        self.tmp = Path(t.name).resolve()
        old = dict(store.PATHS)
        store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.tmp / "books")
        self.addCleanup(lambda: store.configure(**old))
        (self.tmp / "books").mkdir()
        m = mock.patch("novelkit.book.BOOKS_DIR", self.tmp / "books")
        m.start()
        self.addCleanup(m.stop)
        self.api = app.Api(dry_scrape=True)

    def x(self, name, **a):
        return self.api.x("bringin." + name, a)

    def file(self, name, data) -> str:
        f = self.tmp / name
        f.write_bytes(data.encode("utf-8") if isinstance(data, str) else data)
        return str(f)

    def read(self, name, data) -> dict:
        r = self.x("read", path=self.file(name, data))
        self.assertNotIn("error", r, r)
        return r

    def refused(self, name, data, say=""):
        t = time.perf_counter()
        r = self.x("read", path=self.file(name, data))
        self.assertIn("error", r)
        self.assertRegex(r["error"], say)
        self.assertNotIn(str(self.tmp), r["error"])
        self.assertLess(time.perf_counter() - t, 20)
        self.assertEqual(list((self.tmp / "books").iterdir()), [])

    def make(self, r, slug="my-novel", **a):
        return self.x("make", **{"token": r["token"], "marks": r["rows"], "slug": slug, "title": r["title"] or "T", **a})

    def made(self, r, **a) -> Book:
        m = self.make(r, **a)
        self.assertNotIn("error", m, m)
        return Book(Path(m["path"]))

    def lines(self, r):
        return bringin._OPEN[r["token"]].lines


class Text(Base):
    def test_txt_word_for_word(self):
        r = self.read("lantern_road.txt", TXT.replace("\n", "\r\n"))
        self.assertEqual([(x["title"], x["keep"], x["own"]) for x in r["rows"]],
                         [("", False, ""), ("The Ferry", True, "1"), ("", True, "2"), ("Ash", True, "THREE")])
        self.assertEqual((r["title"], r["para"], r["chapters"], r["out"]), ("The Lantern Road", "blank", 3, 1))
        bk = self.made(r)
        src = TXT.split("Chapter 1: The Ferry\n\n")[1].split("\n\nChapter 2\n\n")
        end = src[1].split("\n\nCHAPTER THREE - Ash\n")
        got = [(bk.path / f"chapters/{n:04d}.md").read_bytes().decode("utf-8").split("---\n\n", 1)[1] for n in (1, 2, 3)]
        self.assertEqual(got, [src[0] + "\n", end[0] + "\n", end[1]])
        self.assertEqual((bk.title, bk.chapter_info(1)["meta"]["title"]), ("The Lantern Road", "The Ferry"))
        note = (bk.path / "outline/source.md").read_text(encoding="utf-8")
        self.assertIn("lantern_road.txt", note)
        self.assertIn("Left out:\n- The Lantern Road", note.replace("by A. Writer", ""))
        self.assertNotIn(str(self.tmp), note)
        self.assertEqual([q.name for q in (self.tmp / "books").iterdir()], ["my-novel"])

    def test_every_line_is_somewhere(self):
        r = self.read("a.txt", TXT)
        seen = [i for x in r["rows"] for i in range(x["at"], x["end"])]
        self.assertEqual(seen, list(range(len(TXT.split("\n")))))

    def test_one_line_per_paragraph(self):
        body = "\n".join(["Chapter 1", *[f"Line {i} ends here." for i in range(9)], "", "Chapter 2", *[f"Row {i} ends." for i in range(9)]])
        r = self.read("a.txt", body)
        self.assertEqual((r["para"], r["canPara"]), ("line", True))
        self.assertTrue(self.made(r).chapter_body(1).startswith("Line 0 ends here.\n\nLine 1"))
        r = self.read("a.txt", body)
        self.assertTrue(self.made(r, slug="other-one", para="blank").chapter_body(1).startswith("Line 0 ends here.\nLine 1"))

    def test_list_of_contents_is_not_chapters(self):
        toc = "Contents\nChapter 1: A\nChapter 2: B\nChapter 3: C\n\n"
        r = self.read("a.txt", toc + "".join(f"Chapter {i}: {t}\n\nSome words here.\n\n" for i, t in ((1, "A"), (2, "B"), (3, "C"))))
        self.assertEqual([(x["title"], x["keep"]) for x in r["rows"]], [("", False), ("A", True), ("B", True), ("C", True)])

    def test_markdown(self):
        r = self.read("a.md", "# Book\n\n## Prologue\n\n**Bold** and _it_ ![x](http://a.b/c.png) see [here](https://a.b/x).\n\n"
                              "## Chapter 1\n\n```\n## not a title\n```\n\ntext\n\n## Chapter 2\n\nmore\n")
        self.assertEqual([x["title"] for x in r["rows"] if x["keep"]], ["Prologue", "", ""])
        self.assertEqual(self.made(r).chapter_body(1), "**Bold** and _it_  see here.")
        self.assertEqual(len(r["notes"]), 2)

    def test_number_lines_and_own_rule(self):
        r = self.read("a.txt", "".join(f"{i}\n\nWords of it.\n\n" for i in range(1, 6)))
        self.assertEqual((r["mode"], r["chapters"]), ("numbers", 5))
        r = self.read("a.txt", "".join(f"Night {i}\n\nWords of it.\n\n" for i in range(1, 6)))
        self.assertEqual((r["mode"], r["chapters"]), ("whole", 1))
        s = self.x("split", token=r["token"], begin="night")
        self.assertEqual([(x["title"], x["words"]) for x in s["rows"]], [(f"Night {i}", 3) for i in range(1, 6)])
        self.assertIn("error", self.x("split", token=r["token"], begin="Day"))
        self.assertIn("error", self.x("split", token=r["token"], mode="nope"))
        self.assertEqual(self.x("split", token=r["token"], mode="whole")["chapters"], 1)

    def test_paste_encodings(self):
        r = self.x("read", text="Chapter 1\n\nHi.\n\nChapter 2\n\nHo.")
        self.assertEqual((r["chapters"], r["name"]), (2, ""))
        self.assertIn("pasted text", (self.made(r).path / "outline/source.md").read_text(encoding="utf-8"))
        self.assertEqual(self.x("read", text="# One\n\nHi.\n\n# Two\n\nHo.")["chapters"], 2)
        for enc in ("utf-16", "utf-8-sig"):
            r = self.read("a.txt", "Chapter 1\n\nnaïve".encode(enc))
            self.assertEqual(self.lines(r)[-1], "naïve")
        r = self.read("a.txt", "Chapter 1\n\nnaïve “x”".encode("cp1252"))
        self.assertEqual(self.lines(r)[-1], "naïve “x”")
        self.assertIn("encoding", r["notes"][0])

    def test_chapter_lines(self):
        for line, want in {"Chapter 12: The Gate": ("12", "The Gate"), "**Chapter 3**": ("3", ""), "Ch. 4 - Ash": ("4", "Ash"),
                           "CHAPTER TWENTY-ONE": ("TWENTY-ONE", ""), "Chapter IV. Fire": ("IV", "Fire"), "第十二章 灯": ("十二", "灯"),
                           "Episode 7 | Rain": ("7", "Rain"), "Epilogue": ("", "Epilogue"), "Prologue: Dust": ("", "Prologue: Dust"),
                           "Chapter 3 was lost": None, "Chapters 3 and 4": None, "Chapter house": None, "Chapter mixed": None,
                           "Extra salt on the table.": None, "She read chapter 4": None, "Epilogues are long": None}.items():
            self.assertEqual(bringin._chapter_line(line), want, line)


class Docx(Base):
    def test_bold_italic_and_what_is_left_out(self):
        body = (p("The Book", style="H1") + p("Chapter 1: Sea", style="H1")
                + p("A ", ("very ", "<w:i/>"), ("old", '<w:i/><w:b w:val="0"/>'), " sea.") + p(("Loud", "<w:b/><w:i/>"), "!")
                + p("5 * 3 and *x* and a_b_c") + p("* * *") + p("Tom", ("", ""), " &amp; I &lt;b&gt;")
                + '<w:p><w:r><w:t>one</w:t><w:br/><w:t>two</w:t><w:br w:type="page"/></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del>'
                  '<w:ins><w:r><w:t> new</w:t></w:r></w:ins><w:r><w:drawing><x/></w:drawing><w:footnoteReference/></w:r></w:p>'
                + p("Chapter 2", style="H1") + p("End."))
        r = self.read("b.docx", docx(body, H1, '<c xmlns:dc="d"><dc:title>My  Sea</dc:title></c>'))
        self.assertEqual((r["title"], r["chapters"], r["out"]), ("My Sea", 2, 1))
        self.assertEqual(self.made(r).chapter_body(1),
                         "A *very old* sea.\n\n***Loud***!\n\n5 \\* 3 and \\*x\\* and a\\_b\\_c\n\n* * *\n\nTom & I <b>\n\none\n\ntwo new")
        self.assertEqual(len(r["notes"]), 3)

    def test_our_own_export_comes_back_the_same(self):
        demo = Book(Path(__file__).parent / "fixtures/demo")
        ch = [(publishing._heading(n, publishing._title_of(demo, n)), publishing.parse_blocks(demo.chapter_body(n))) for n in demo.chapter_numbers()]
        for name, data in (("b.docx", publishing.build_docx("Demo", "Me", ch)), ("b.epub", publishing.build_epub("Demo", "Me", "en", ch))):
            r = self.read(name, data)
            bk = self.made(r, slug="from-" + name[-4:])
            self.assertEqual(bk.chapter_numbers(), demo.chapter_numbers(), name)
            for n in demo.chapter_numbers():
                self.assertEqual(publishing.parse_blocks(bk.chapter_body(n)), publishing.parse_blocks(demo.chapter_body(n)))
                self.assertEqual(publishing._title_of(bk, n), publishing._title_of(demo, n))

    def test_two_line_titles_and_styles(self):
        st = H1 + '<w:style w:styleId="K"><w:name w:val="Kid"/><w:basedOn w:val="H1"/></w:style><w:style w:styleId="L"><w:basedOn w:val="L"/></w:style>'
        r = self.read("b.docx", docx("".join(p(f"Chapter {i}", style="H1") + p(f"Name {i}", style="K") + p("Words.", style="L") for i in (1, 2, 3)), st))
        self.assertEqual([(x["title"], x["words"], x["keep"]) for x in r["rows"]], [(f"Name {i}", 1, True) for i in (1, 2, 3)])


class Epub(Base):
    def test_order_titles_classes(self):
        r = self.read("b.epub", epub({
            "cover.xhtml": page('<img src="http://evil.example/x.png"/>'), "copyright.xhtml": page("<p>All rights.</p>"),
            "Text/c%201.xhtml": page("<p>x</p>"),
            "Text/two.xhtml": page('<h2>Chapter 2: Tea</h2><p class="it">All &nbsp;<b>of</b>\n it</p><p>a<br/>b &mdash; <span class="bo">c</span></p><hr/><p>z</p>'),
            "Text/more.xhtml": page("<p>still two</p>"), "Text/three.xhtml": page("<script>bad()</script><p>third</p>")},
            {"copyright.xhtml": "Copyright", "Text/two.xhtml#a": "Two", "Text/three.xhtml": "Chapter 3"}))
        self.assertIn("missing", " ".join(r["notes"]))           # "c 1.xhtml" is not in the zip under that name
        rows = [(x["title"], x["keep"], x["own"], x["words"]) for x in r["rows"]]
        self.assertEqual(rows, [("Copyright", False, "", 2), ("Tea", True, "2", 9), ("", True, "3", 1)])
        self.assertEqual(self.made(r).chapter_body(1), "*All* \u00a0***of*** *it*\n\na\n\nb \u2014 **c**\n\n* * *\n\nz\n\nstill two")

    def test_without_contents_every_file_is_a_part(self):
        r = self.read("b.epub", epub({f"{i}.xhtml": page(f"<p>Part {i} words.</p>") for i in range(4)}, opf_dir=""))
        self.assertEqual((r["mode"], r["chapters"]), ("files", 4))

    def test_locked(self):
        self.refused("b.epub", epub({"a.xhtml": page("<p>x</p>")}, more={"META-INF/encryption.xml": '<e><r URI="OEBPS/a.xhtml"/></e>'}), "locked")


class Hostile(Base):
    def test_entities(self):
        bomb = '<!DOCTYPE x [<!ENTITY a "ha"><!ENTITY b "&a;&a;">]>'
        out = '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///C:/Windows/win.ini">]>'
        for dtd in (bomb, out):
            doc = f'{dtd}<w:document xmlns:w="{W}"><w:body><w:p><w:r><w:t>&a;</w:t></w:r></w:p></w:body></w:document>'
            self.refused("b.docx", zipped({"word/document.xml": doc}), "entities")
            self.refused("b.docx", zipped({"word/document.xml": doc.encode("utf-16")}), "entities")
            self.refused("b.docx", docx(p("x"), **{"word/styles.xml": dtd + "<a>&a;</a>"}), "entities")
            self.refused("b.epub", epub({"a.xhtml": dtd + "<html><body><p>&a;</p></body></html>"}), "entities")
            self.refused("b.epub", epub({"a.xhtml": page("<p>x</p>")}, more={"META-INF/container.xml": dtd + "<c>&a;</c>"}), "entities")

    def test_zip_bomb(self):
        with mock.patch.object(bringin, "MAX_PART", 3_000_000), mock.patch.object(bringin, "MAX_ALL", 5_000_000):
            self.refused("b.docx", docx(" " * 4_000_000), "far more")
            self.refused("b.epub", epub({f"{i}.xhtml": page("<p>x</p>" + " " * 2_500_000) for i in range(3)}), "far more")
            data = bytearray(docx(" " * 4_000_000))             # a zip that lies about its size
            i = data.index(b"PK\x01\x02")
            data[i + 24:i + 28] = (100).to_bytes(4, "little")
            self.refused("b.docx", bytes(data), "damaged|far more")

    def test_bad_names(self):
        for n in ("../../x", "/etc/x", "C:/x", "a/con", "..\\x"):
            self.refused("b.docx", docx(p("x"), **{n: "x"}), "not safe")

    def test_links_that_point_out(self):
        base = "OEBPS/t/b.opf"
        for h in ("../../../x", "/x", "file:///C:/x", "http://a.b/c", "C:\\x", "%2e%2e/%2e%2e/%2e%2e/x"):
            self.assertEqual(bringin._near(base, h), "", h)
        self.assertEqual(bringin._near(base, "../a%20b.xhtml#q"), "OEBPS/a b.xhtml")

    def test_not_what_it_says(self):
        self.refused("a.docx", b"hello", "can't be opened")
        self.refused("a.docx", b"\xd0\xcf\x11\xe0" + b"x" * 99, "password")
        self.refused("a.docx", zipped({"a": "b"}), "not a Word")
        self.refused("a.epub", zipped({"a": "b"}), "not an e-book")
        self.refused("a.txt", b"MZ\0\0\x01", "not a text")
        self.refused("a.txt", b"  \n\n", "no text")
        self.refused("a.docx", docx(""), "no text")
        self.refused("a.docx", docx("<w:p>"), "damaged")
        self.refused("a.doc", b"x", "DOCX first")
        self.refused("a.exe", b"x", "Only DOCX")
        good = docx(p("hello there") * 200)
        self.refused("a.docx", good[:len(good) // 2], "can't be opened")
        for path in ("", "nope.txt", "C:/nope/x.txt", str(self.tmp), "NUL", "a\0b"):
            self.assertIn("error", self.x("read", path=path))
        for bad in ({"path": 3}, {"text": ["x"]}, {}):
            self.assertIn("error", self.x("read", **bad))

    def test_too_big(self):
        f = self.tmp / "big.txt"
        with open(f, "wb") as h:
            h.truncate(bringin.MAX_FILE + 1)
        self.assertIn("too big", self.x("read", path=str(f))["error"])
        with mock.patch.object(bringin, "MAX_TEXT", 1000):
            self.refused("a.txt", "x " * 900, "too big")
            self.assertIn("too big", self.x("read", text="x " * 900)["error"])
        with mock.patch.object(bringin, "MAX_LINES", 50):
            self.refused("a.txt", "x\n" * 90, "too many lines")

    def test_slow_patterns(self):
        """Text made to keep a search busy ends in time."""
        t = time.perf_counter()
        for s in ("*a " * 60_000, "[" * 60_000 + "](", "![" * 30_000, "Chapter " * 9000, "one " * 30_000, "_" * 90_000,
                  "chapter " + "one " * 34, "\n".join(["*a " * 3900] * 20)):
            for name in ("a.md", "a.txt"):
                self.read(name, s + "\nword")
            self.read("a.docx", docx(p((s.replace("\n", " "), "<w:i/>")) + p("w")))
        self.assertLess(time.perf_counter() - t, 60)

    def test_html_in_the_text_stays_text(self):
        r = self.read("a.txt", "Chapter 1 <img src=x onerror=alert(1)>\n\n<script>x</script>")
        self.assertEqual(self.made(r).chapter_body(1), "<script>x</script>")


LONG = " ".join(f"word{i}" for i in range(120))


class LongLines(Base):
    """No word of the file may go without a note, and no chapter may go into the one before it silently."""
    def everything(self, r) -> Book:
        lines = self.lines(r)                                    # the app lets go of them once the novel is made
        bk = self.made(r)
        text = " ".join(bk.chapter_info(n)["meta"].get("title", "") + " " + bk.chapter_body(n) for n in bk.chapter_numbers())
        src = " ".join(x for q in r["rows"] if q["keep"] for x in lines[q["at"]:q["end"]])
        self.assertEqual(set(re.findall(r"[^\W\d]\w*", src)) - set(re.findall(r"\w+", text)), set())     # chapter numbers may go
        return bk

    def test_a_heading_too_long_for_a_title(self):
        para = '<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>%s</w:t></w:r></w:p>'
        for name, data in (("a.md", f"# One\n\nHello.\n\n# {LONG}\n\nMore text.\n\n# Three\n\nEnd.\n"),
                           ("a.epub", epub({"a.xhtml": page("<h1>One</h1><p>Hello.</p>"), "b.xhtml": page(f"<h1>{LONG}</h1><p>More text.</p>"),
                                            "c.xhtml": page("<h1>Three</h1><p>End.</p>")})),
                           ("a.docx", docx(para % "One" + p("Hello.") + para % LONG + p("More text.") + para % "Three" + p("End.")))):
            with self.subTest(name):
                r = self.read(name, data)
                self.assertEqual(r["chapters"], 3)
                bk = self.everything(r) if name == "a.md" else self.made(r, slug="my-" + name[2:])
                self.assertIn(LONG, bk.chapter_body(2))
                self.assertIn("More text.", bk.chapter_body(2))
                title = bk.chapter_info(2)["meta"]["title"]
                self.assertTrue(title.startswith("word0 word1 ") and title.endswith("…") and len(title) < 110, title)

    def test_a_long_chapter_line_is_named_not_swallowed(self):
        r = self.read("a.txt", f"Chapter 1: A\n\nHello there.\n\nChapter 2: {LONG}\n\nMore text.\n\nChapter 3: End\n\nThe end.\n")
        self.assertEqual([bool(x["long"]) for x in r["rows"]], [True, False])
        self.assertTrue(r["rows"][0]["long"].startswith("Chapter 2: word0"))
        s = self.x("split", token=r["token"], begin="Chapter")
        self.assertEqual([x["n"] for x in s["rows"]], [1, 2, 3])
        self.assertFalse(any(x["long"] for x in s["rows"]))
        self.assertIn(LONG, self.everything({**r, "rows": s["rows"]}).chapter_body(2))

    def test_a_changed_title_is_noted(self):
        r = self.read("a.txt", TXT)
        r["rows"][1]["title"] = "The Boat"
        note = (self.made(r).path / "outline/source.md").read_text(encoding="utf-8")
        self.assertIn("Titles that were changed:\n- Chapter 1 was called “Chapter 1: The Ferry”.", note)
        self.assertNotIn("Chapter 3 was called", note)

    def test_a_missing_word_stops_it(self):
        r = self.read("a.txt", TXT)
        real = bringin.Doc.text
        with mock.patch.object(bringin.Doc, "text", lambda *a: real(*a).replace("lamps", "")):
            self.assertIn("error", self.make(r))
        self.assertEqual(list((self.tmp / "books").iterdir()), [])

    def test_hash_at_the_end_of_a_title(self):
        r = self.read("a.md", "# Learning C#\n\nOne.\n\n# Two ##\n\nTwo.\n")
        self.assertEqual([x["title"] for x in r["rows"]], ["Learning C#", "Two"])

    def test_line_ends_inside_word_text(self):
        r = self.read("b.docx", docx(p("Chapter 1") + p("a&#13;b&#13;&#10;c") + p("Chapter 2") + p("End.")))
        self.assertEqual(self.made(r).chapter_body(1), "a b c")

    def test_many_spaces_and_many_rows_stay_quick(self):
        t = time.perf_counter()
        for n in (1, 3):
            self.read("a.md", "\n".join(["# a" + " " * 390 + "b" + " " * n + "x"] * 4000) + "\nword\n")
        self.assertLess(time.perf_counter() - t, 10)
        toc = "".join(f"Chapter {i}: T{i}\n" for i in range(1, 6001))
        t = time.perf_counter()
        r = self.read("a.txt", toc + "\n" + "".join(f"Chapter {i}: T{i}\n\nSome words.\n\n" for i in range(1, 6001)))
        self.assertEqual(r["chapters"], 6000)
        self.assertLess(time.perf_counter() - t, 10)

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_the_list_shows_the_long_line(self):
        src = (Path(bringin.__file__).resolve().parents[1] / "page/87-bookops.js").read_text(encoding="utf-8")
        part = src[src.index("function rowHtml("):src.index("function pickHtml(")]
        js = ("const esc=s=>String(s).replace(/</g,'&lt;'),say=(n,w)=>n+' '+w,rowName=()=>'x';" + part +
              "const r={at:0,title:'A',keep:true,n:1,words:9,first:'Hi',own:'',long:'Chapter 2: <b>'};"
              "process.stdout.write(JSON.stringify([rowHtml(r,0),rowHtml({...r,long:''},0)]))")
        res = subprocess.run([shutil.which("node"), "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(res.returncode, 0, res.stderr)
        with_, without = json.loads(res.stdout)
        self.assertIn("“Chapter 2: &lt;b>”. If it is, press Split", with_)
        self.assertNotIn("bo-long", without)


class Making(Base):
    def test_a_leftover_that_cannot_be_deleted_is_logged(self):
        d = self.tmp / "books" / ".new-0123abcd"
        d.mkdir()
        (d / "a.md").write_text("x", encoding="utf-8")
        os.utime(d, (1, 1))
        with open(d / "a.md", encoding="utf-8"), mock.patch("novelkit.features._log") as log:
            bringin._sweep(self.tmp / "books")
        self.assertTrue(any("a.md" in c[0][0] for c in log.call_args_list), log.call_args_list)
        bringin._sweep(self.tmp / "books")
        self.assertFalse(d.exists())

    def test_joined_split_renamed_left_out(self):
        r = self.read("a.txt", TXT)
        rows = r["rows"]
        rows[2]["title"] = "  Sleep\n"
        del rows[1 + 2]                                          # join chapter 3 with the one before it
        x = self.x("rows", token=r["token"], marks=rows)
        self.assertEqual([(q["title"], q["n"]) for q in x["rows"]], [("", None), ("The Ferry", 1), ("Sleep", 2)])
        self.assertEqual(x["words"] - r["words"], count_words("CHAPTER THREE - Ash"))             # "CHAPTER THREE - Ash" is text now
        part = self.x("part", token=r["token"], at=rows[2]["at"], end=x["rows"][2]["end"])
        at = next(q for q in part["lines"] if q["text"].startswith("CHAPTER THREE"))
        self.assertEqual((at["title"], at["body"], part["next"]), ("Ash", at["i"] + 1, None))
        rows.append({"at": at["i"], "body": at["i"], "title": "", "keep": False})
        bk = self.made({**r, "rows": rows})
        self.assertEqual(bk.chapter_numbers(), [1, 2])
        self.assertTrue(bk.chapter_body(2).endswith("Then she slept."))
        self.assertIn("CHAPTER THREE", (bk.path / "outline/source.md").read_text(encoding="utf-8"))

    def test_lists_that_do_not_fit(self):
        r = self.read("a.txt", TXT)
        ok = r["rows"]
        for bad in (None, [], [1], ok[1:], [{**ok[0], "at": -1}], ok + [{"at": 10 ** 6, "body": 10 ** 6, "keep": True}],
                    [ok[0], ok[2], ok[1], ok[3]], [{**ok[0], "body": 99}, *ok[1:]], [{**ok[0], "at": True}], [{**ok[0], "keep": 1}],
                    [ok[0], ok[0]]):
            self.assertIn("error", self.x("rows", token=r["token"], marks=bad))
            self.assertIn("error", self.make({**r, "rows": bad}))
        self.assertIn("error", self.make({**r, "rows": [{**q, "keep": False} for q in ok]}))
        self.assertIn("no text", self.make({**r, "rows": [*ok[:2], {**ok[2], "at": ok[2]["at"], "body": ok[3]["at"]}, ok[3]]})["error"])
        self.assertIn("error", self.make({**r, "token": "x"}))
        self.assertIn("error", self.make(r, para="odd"))
        for a in ((0, 0), (5, 2), (0, 10 ** 7), ("0", 3)):
            self.assertIn("error", self.x("part", token=r["token"], at=a[0], end=a[1]))
        self.assertEqual(list((self.tmp / "books").iterdir()), [])

    def test_only_ever_a_new_folder(self):
        old = self.tmp / "books/my-novel"
        (old / "chapters").mkdir(parents=True)
        (old / "chapters/0001.md").write_text("mine", encoding="utf-8")
        r = self.read("a.txt", TXT)
        for slug in ("my-novel", "MY-NOVEL", "../x", "con", "", "a b"):
            self.assertIn("error", self.make(r, slug=slug))
        with mock.patch.object(bringin.extras, "_slug_problem", lambda s: None):          # it appeared at the last moment
            self.assertIn("already exists", self.make(r)["error"])
        self.assertEqual([(q.name, q.read_text(encoding="utf-8")) for q in old.rglob("*.md")], [("0001.md", "mine")])
        self.assertEqual([q.name for q in (self.tmp / "books").iterdir()], ["my-novel"])

    def test_a_failure_leaves_nothing(self):
        r = self.read("a.txt", TXT)
        real, n = bookops._write_new, [0]
        for k in range(1, 5):
            n[0] = 0

            def broken(*a, _k=k):
                n[0] += 1
                if n[0] == _k:
                    raise OSError(28, "No space left on device")
                return real(*a)
            with mock.patch.object(bookops, "_write_new", broken):
                self.assertIn("error", self.make(r))
            self.assertEqual(list((self.tmp / "books").iterdir()), [])
        for what in ("_compare", "_name_it"):
            with mock.patch.object(bringin, what, side_effect=OSError(5, "x")):
                self.assertIn("error", self.make(r))
            self.assertEqual(list((self.tmp / "books").iterdir()), [])
        self.made(r)

    def test_left_overs_go_later(self):
        b = self.tmp / "books"
        for name in (".new-0123abcd", ".new-01234567", ".new-mine", "keep"):
            (b / name).mkdir()
        os.utime(b / ".new-0123abcd", (1, 1))
        os.utime(b / ".new-mine", (1, 1))
        os.utime(b / "keep", (1, 1))
        self.made(self.read("a.txt", TXT))
        self.assertEqual(sorted(q.name for q in b.iterdir()), [".new-01234567", ".new-mine", "keep", "my-novel"])

    def test_ingest_list(self):
        bk = self.made(self.read("a.txt", TXT))
        t = self.x("todo", book=str(bk.path))
        self.assertEqual((t["next"], t["total"], t["done"], [q["n"] for q in t["after"]]), ({"n": 1, "title": "The Ferry"}, 3, 0, [2, 3]))
        (bk.path / "facts/0001.yaml").write_text("chapter: 1\nsummary: x\n", encoding="utf-8")
        self.api = app.Api(dry_scrape=True)
        self.assertEqual(self.x("todo", book=str(bk.path))["next"]["n"], 2)
        pr = self.api.x("workflow.prompt", {"path": str(bk.path), "kind": "ingest", "n": 2})
        self.assertNotIn("error", pr, pr)
        (bk.path / "app/bringin.json").unlink()
        self.assertEqual(self.x("todo", book=str(bk.path)), {"show": False})

    def test_1200_chapters(self):
        body = "".join(f"Chapter {i}: Name {i}\n\n" + "\n\n".join(f"Paragraph {k} of chapter {i} with some words in it." for k in range(60)) + "\n\n"
                       for i in range(1, 1201))
        took = {}

        def timed(name, fn):
            t = time.perf_counter()
            out = fn()
            took[name] = round(time.perf_counter() - t, 2)
            return out
        r = timed("read", lambda: self.read("a.txt", body))
        self.assertEqual(r["chapters"], 1200)
        timed("rows", lambda: self.x("rows", token=r["token"], marks=r["rows"]))
        bk = timed("make", lambda: self.made(r))
        self.assertEqual("".join(f"Chapter {n}: Name {n}\n\n{bk.chapter_body(n)}\n\n" for n in bk.chapter_numbers()), body)
        timed("todo", lambda: self.x("todo", book=str(bk.path)))
        print("\nimport of 1,200 chapters, seconds:", took, file=sys.stderr)
        self.assertLess(took["rows"], 2)
        self.assertLess(took["make"], 60)


if __name__ == "__main__":
    unittest.main()
