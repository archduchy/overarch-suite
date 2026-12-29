"""Batch B (finding things): bookmarks, first and last lines, repeated phrases, find and replace with its undo, search
with conditions, the shortcuts setting and the page's own logic (run in node). Temp copies of the demo book only."""
from __future__ import annotations

import json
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
import _books_guard  # noqa: E402

from novelkit import app  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import editing, store  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-find-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.patch = mock.patch.object(app, "list_books", return_value=[self.book])
        self.patch.start()
        self.dpatch = mock.patch.object(app, "DEMO", self.tmp / "no-demo")
        self.dpatch.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        self.dpatch.stop()
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [], "books/ was changed by a test")

    def ok(self, name, **args):
        r = self.api.x(name, args)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, name, **args):
        r = self.api.x(name, args)
        self.assertIn("error", r, r)
        return r["error"]

    def path(self, n):
        return self.book / "chapters" / f"{n:04d}.md"

    def write_ch(self, n, body, bom=False, crlf=False):
        text = f"---\ntitle: Rin\n---\n{body}\n"
        if crlf:
            text = text.replace("\n", "\r\n")
        data = (b"\xef\xbb\xbf" if bom else b"") + text.encode("utf-8")
        self.path(n).write_bytes(data)
        return data

    def empty_book(self):
        p = self.books / "empty"
        p.mkdir()
        (p / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        app.list_books.return_value = [self.book, p]
        return str(p)


class BookmarkTests(Base):
    def test_anchor_survives_edits_and_hides_after_the_slider(self):
        self.write_ch(5, "One line here.\n\nThe bell rang twice.")
        body = self.ok("reading.open", book=self.B, n=5)["body"]
        s = body.index("The bell")
        self.ok("finding.bookmark_add", book=self.B, n=5, start=s, end=s + 20, label="bell", quote="The bell rang twice.")
        self.write_ch(5, "A new first line.\n\nOne line here.\n\nThe bell rang twice.")
        x = self.ok("finding.bookmarks", book=self.B)["bookmarks"][0]
        self.assertEqual((x["where"], x["label"]), ("moved", "bell"))
        self.write_ch(5, "Nothing like it.")
        x = self.ok("finding.bookmarks", book=self.B)["bookmarks"][0]
        self.assertNotIn("s", x)
        r = self.ok("finding.bookmarks", book=self.B, upto=4)
        self.assertEqual((r["bookmarks"], r["hidden"]), ([], 1))
        self.assertNotIn("bell", json.dumps(r))
        self.assertEqual(self.ok("finding.bookmarks", book=self.B, upto=0)["bookmarks"], [])
        self.ok("finding.bookmark_del", book=self.B, id=x["id"])
        self.assertEqual(self.ok("finding.bookmarks", book=self.B)["bookmarks"], [])
        self.bad("finding.bookmark_add", book=self.B, n=5, start=9, end=900)
        self.bad("finding.bookmark_add", book=self.B, n=99, start=0, end=2)
        self.bad("finding.bookmark_del", book=self.B, id="nope")


class LinesAndPhraseTests(Base):
    def test_first_and_last_lines_with_repeats(self):
        for n in (5, 6, 7):
            self.write_ch(n, f'# Chapter\n\n"Stop right there," she said. Then {n} more.\n\nMiddle.\n\nShe turned. '
                             f'Mr. Sato walked away.', crlf=n == 6, bom=n == 6)
        rows = {r["n"]: r for r in self.ok("finding.lines", book=self.B)["rows"]}
        self.assertEqual(rows[6]["first"]["text"], '"Stop right there," she said.')
        self.assertEqual(rows[6]["last"]["text"], "Mr. Sato walked away.")
        self.assertIn("same two words as chapters 5, 7", " ".join(rows[6]["flags_first"]))
        self.assertIn("3 chapters in a row opening with dialogue", " ".join(rows[6]["flags_first"]))
        self.assertIn("ends with the same two words", " ".join(rows[6]["flags_last"]))
        self.assertEqual(self.ok("finding.lines", book=self.B, upto=0)["rows"], [])
        self.assertEqual(self.ok("finding.lines", book=self.empty_book())["rows"], [])

    def test_repeated_phrases(self):
        said = "he let out a breath"
        for n in (5, 6, 7):
            self.write_ch(n, f"Then {said}. And Lin Feng and Mei Ling and Lin Feng. It was in the end of it.")
        got = {p["text"]: p["count"] for p in self.ok("finding.phrases", book=self.B)["phrases"]}
        self.assertEqual(got.get("then he let out a breath"), 3)
        self.assertNotIn("he let out", got, "a part of a longer phrase is not listed again")
        self.assertNotIn("it was in the", got, "only common words")
        places = self.ok("finding.places", book=self.B, phrase=said)
        self.assertEqual([p["ch"] for p in places["places"]], [5, 6, 7])
        self.assertEqual(places["places"][0]["hit"], said)
        # a changed file is counted again
        self.write_ch(7, "Nothing.")
        self.assertNotIn("then he let out a breath", {p["text"] for p in self.ok("finding.phrases", book=self.B)["phrases"]})
        self.write_ch(7, f"Then {said}.")
        self.assertIn("then he let out a breath", {p["text"] for p in self.ok("finding.phrases", book=self.B)["phrases"]})
        self.assertEqual(self.ok("finding.phrases", book=self.B, upto=0)["phrases"], [])
        self.assertEqual(self.ok("finding.phrases", book=self.empty_book())["phrases"], [])
        self.bad("finding.phrases", book=self.B, least=4)
        self.bad("finding.phrases", book=self.B, scope="x")
        self.bad("finding.places", book=self.B, phrase="...")


class ReplaceTests(Base):
    def preview(self, find, repl, **kw):
        return self.ok("finding.replace_preview", book=self.B, find=find, replace=repl, **kw)

    def apply(self, p, find, repl, off=(), **kw):
        return self.ok("finding.replace_apply", book=self.B, find=find, replace=repl, chapters=p["chapters"],
                       off=list(off), **kw)

    def test_bytes_capitals_possessive_and_undo(self):
        before = self.write_ch(5, "Kai ran. KAI! kai? Kai's hat, Kai-like, Kairo stayed. Kai’s too.", bom=True, crlf=True)
        p = self.preview("Kai", "Ren", first=5)
        self.assertEqual([h["new"] for h in p["hits"]], ["Ren", "REN", "ren", "Ren", "Ren", "Ren"])
        self.assertEqual([h["shape"] for h in p["hits"]][3:], ["possessive", "part of a hyphenated word", "possessive"])
        self.assertEqual(self.path(5).read_bytes(), before, "a preview wrote")
        r = self.apply(p, "Kai", "Ren", off=["5:0"])
        self.assertEqual((r["count"], r["done"]), (5, [5]))
        want = before.replace(b"KAI", b"REN").replace(b"kai?", b"ren?").replace(b"Kai's", b"Ren's")
        want = want.replace(b"Kai-like", b"Ren-like").replace("Kai’s".encode(), "Ren’s".encode())
        self.assertEqual(self.path(5).read_bytes(), want)
        u = self.ok("finding.replace_undo", book=self.B)
        self.assertEqual((u["back"], u["edited"]), ([5], []))
        self.assertEqual(self.path(5).read_bytes(), before)
        self.bad("finding.replace_undo", book=self.B)

    def test_undo_can_be_pressed_again_for_a_locked_chapter(self):
        a, b = self.write_ch(5, "Kai ran."), self.write_ch(6, "Kai sat.")
        self.apply(self.preview("Kai", "Ren", first=5), "Kai", "Ren")
        real = store.safe_write

        def locked(path, *x, **k):
            if Path(path).name == self.path(6).name:
                raise PermissionError("in use")
            return real(path, *x, **k)
        with mock.patch.object(store, "safe_write", locked):
            u = self.ok("finding.replace_undo", book=self.B)
        self.assertEqual((u["back"], u["edited"], [x["ch"] for x in u["failed"]]), ([5], [], [6]))
        u = self.ok("finding.replace_undo", book=self.B)
        self.assertEqual((u["back"], u["failed"]), ([6], []))
        self.assertEqual((self.path(5).read_bytes(), self.path(6).read_bytes()), (a, b))
        self.bad("finding.replace_undo", book=self.B)

    def test_capitals_typed_in_the_new_text_stay(self):
        self.write_ch(5, "The demon king ran. the demon king.")
        p = self.preview("demon king", "Demon King", first=5)
        self.assertEqual({h["new"] for h in p["hits"]}, {"Demon King"})

    def test_curly_quotes_regex_characters_and_keeping_case_with_match_case(self):
        self.write_ch(5, "“Don’t (go),” he said. a.b axb")
        r = self.apply(self.preview('"Don\'t (go),"', "No.", first=5, words=False), '"Don\'t (go),"', "No.", words=False)
        self.assertEqual(r["count"], 1)
        p = self.preview("a.b", "c\\1", first=5)
        self.assertEqual([h["hit"] for h in p["hits"]], ["a.b"])
        self.apply(p, "a.b", "c\\1")
        self.assertIn("c\\1 axb", self.path(5).read_text(encoding="utf-8"))
        self.write_ch(6, "Kai KAI kai kAi")
        p = self.preview("Kai", "Ren", first=6, case=True)
        self.assertEqual([(h["hit"], h["new"]) for h in p["hits"]], [("Kai", "Ren"), ("KAI", "REN"), ("kai", "ren")])
        p = self.preview("Kai", "Ren", first=6, case=True, keep=False)
        self.assertEqual([h["hit"] for h in p["hits"]], ["Kai"])

    def test_a_file_changed_after_the_preview_is_skipped_and_undo_leaves_later_edits(self):
        self.write_ch(5, "Kai one.")
        self.write_ch(6, "Kai two.")
        p = self.preview("Kai", "Ren", first=5)
        newer = self.write_ch(6, "Kai two, edited.")
        r = self.apply(p, "Kai", "Ren")
        self.assertEqual((r["done"], r["skipped"]), ([5], [6]))
        self.assertEqual(self.path(6).read_bytes(), newer)
        self.write_ch(7, "Kai three.")
        p = self.preview("Kai", "Ren", first=6)
        self.apply(p, "Kai", "Ren")
        edited = self.write_ch(7, "Ren three, and more.")
        u = self.ok("finding.replace_undo", book=self.B)
        self.assertEqual((u["back"], u["edited"]), ([6], [7]))
        self.assertEqual(self.path(7).read_bytes(), edited)

    def test_marks_ingested_chapters_and_names_what_still_holds_the_old_text(self):
        cards = {p: p.read_bytes() for p in [*self.book.glob("canon/**/*.md"), *self.book.glob("facts/*.yaml")]}
        p = self.preview("Lin Feng", "Lin Fen")
        self.assertIn("1", p["chapters"])
        r = self.apply(p, "Lin Feng", "Lin Fen")
        self.assertIn(1, r["marked"])
        self.assertIn("1", json.dumps(editing.flags(Book(self.book))))
        self.assertIn("lin-feng", [c["id"] for c in r["left"]["cards"]])
        self.assertEqual({p: p.read_bytes() for p in cards}, cards, "a card or fact file was changed")

    def test_refused_and_empty(self):
        for find, repl in (("", "x"), ("  ", "x"), ("a", "a"), ("a\nb", "c")):
            self.bad("finding.replace_preview", book=self.B, find=find, replace=repl)
        self.assertEqual(self.ok("finding.replace_preview", book=self.empty_book(), find="a", replace="b")["total"], 0)
        self.assertEqual(self.preview("Lin", "Lun", last=0)["total"], 0)  # slider 0
        self.bad("finding.replace_apply", book=self.B, find="a", replace="b", chapters={})
        self.write_ch(5, "la " * 2100)
        p = self.preview("la", "lo", first=5)
        self.assertEqual((len(p["hits"]), p["total"], p["chapters"]["5"]["count"]), (2000, 2100, 2000))


class SearchTests(Base):
    def s(self, q, **kw):
        return self.ok("reading.search", q=q, book=self.B, **kw)

    def test_conditions(self):
        self.write_ch(5, 'Lin Feng waited by the river. The pendant was cold.\n\n"The pendant is mine," said Old Wu.\n\n'
                         "Far away, a pendant.\nMine.")
        r = self.s("pendant cold")
        self.assertEqual({x["ch"] for x in r["results"] if x["kind"] == "chapter"}, {5})
        self.assertEqual(self.s('"cold pendant"')["total"], 0)
        self.assertEqual(self.s('"pendant was cold" kind:chapter')["total"], 1)
        r = self.s('by:"Old Wu" pendant ch:5')
        self.assertEqual([(x["ch"], x["hit"].lower()) for x in r["results"]], [(5, "pendant")])
        self.assertIn("guess", r["note"])
        self.assertIn("No character called Nobody", self.s('by:"Nobody"')["why"])
        self.assertIn("No place called Mars", self.s("at:Mars")["why"])
        at = self.s('at:"Azure Peak" kind:fact')
        self.assertTrue(at["results"])
        self.assertEqual({x["kind"] for x in at["results"]}, {"fact"})
        self.assertEqual({x["ch"] for x in self.s("the kind:chapter ch:2-3")["results"]}, {2, 3})
        self.assertIn("ch:", self.s("ch:x-1")["why"])
        self.assertIn("kind:", self.s("kind:poem")["why"])
        self.assertEqual(self.s('"the pendant" kind:chapter', n=0)["results"], [])
        self.assertIn("No character", self.s('by:"Old Wu"', n=0)["why"])

    def test_a_single_word_gives_what_it_gave(self):
        one = self.s("pendant")
        self.assertTrue(one["results"])
        self.assertNotIn("note", one)
        self.assertEqual(self.s("p")["why"], "Type at least 2 letters.")

    def test_names_for_the_lists_stop_at_the_slider(self):
        r = self.ok("finding.search_names", book=self.B)
        self.assertIn("Old Wu", r["people"])
        self.assertEqual(self.ok("finding.search_names", book=self.B, upto=0), {"people": [], "places": []})


class SettingTests(Base):
    def test_shortcuts_are_saved(self):
        self.ok("settings.set", values={"shortcuts": {"Back": "Alt+J", "Forward": ""}})
        self.assertEqual(self.ok("settings.get")["settings"]["shortcuts"], {"Back": "Alt+J", "Forward": ""})
        self.bad("settings.set", values={"shortcuts": ["x"]})
        self.bad("settings.set", values={"shortcuts": {"Back": 3}})


def function(src, name):
    i = src.index(f"function {name}(")
    depth, j = 0, src.index("{", src.index(")", i))
    while True:
        depth += {"{": 1, "}": -1}.get(src[j], 0)
        j += 1
        if not depth:
            return src[i:j]


@unittest.skipUnless(NODE, "node is not installed")
class PageTests(unittest.TestCase):
    src = (PAGE / "25-finding.js").read_text(encoding="utf-8")

    def node(self, js):
        r = subprocess.run([NODE, "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_js_parses(self):
        for f in ("25-finding.js", "20-reading.js", "00-core.js"):
            r = subprocess.run([NODE, "--check", str(PAGE / f)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_find_matches_quotes_case_and_across_emphasis(self):
        js = function(self.src, "fdNorm") + function(self.src, "fdHits") + (
            'const t="I *really* DON’T know. “Go,” I don\'t.";'
            "process.stdout.write(JSON.stringify([\"i really don't\",'\"go,\"',\"don’t\",'',\"a.*\"]"
            ".map(q=>fdHits(t,q).map(([s,e])=>t.slice(s,e)))))")
        self.assertEqual(self.node(js), [["I *really* DON’T"], ["“Go,”"], ["DON’T", "don't"], [], []])

    def test_history_is_like_a_browser_and_stops_at_50(self):
        js = ("const HS={};" + self.src[self.src.index("const hkey="):self.src.index("\n", self.src.index("const hkey="))]
              + function(self.src, "hsAdd") +
              "const h={list:[],i:-1},p=v=>({book:'b',view:v,at:null,ch:null,scroll:0});"
              "for(let n=0;n<60;n++)hsAdd(h,p(n));const full=[h.list.length,h.i];"
              "h.i=10;hsAdd(h,p('new'));hsAdd(h,Object.assign(p('new'),{scroll:7}));"
              "process.stdout.write(JSON.stringify([full,h.list.length,h.i,h.list[h.i].scroll]))")
        self.assertEqual(self.node(js), [[50, 49], 12, 11, 7])

    def test_shortcut_refusals_and_search_conditions(self):
        core = (PAGE / "00-core.js").read_text(encoding="utf-8")
        taken = self.src[self.src.index("const TAKEN="):self.src.index("const PRETTY=")]
        arrows = core[core.index("const ARROWS="):core.index("\n", core.index("const ARROWS="))]
        js = (arrows + function(core, "normKeys") + "const OA={normKeys};" + taken + function(self.src, "refuse")
              + function(self.src, "withCond") +
              "const c=[{title:'A',keys:'Ctrl+Shift+F'}];"
              "process.stdout.write(JSON.stringify([['Ctrl+K','J','Shift+J','Ctrl+Shift+F','Alt+Tab','Ctrl+Shift+J','F6','Alt+Left']"
              ".map(k=>refuse(k,'B',c)===''),withCond('pendant by:\"Old Wu\"','by','Mei Ling'),withCond('x','ch','2-3')]))")
        self.assertEqual(self.node(js), [[False, False, False, False, False, True, True, True],
                                         'pendant by:"Mei Ling"', "x ch:2-3"])


if __name__ == "__main__":
    unittest.main()
