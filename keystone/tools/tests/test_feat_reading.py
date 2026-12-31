"""Package B (reading): notes and their anchors, reactions, reader prefs and positions, clickable names (longest
match, whole words, no common-word false hits, no spoilers), version compare, the blind draft picker (nothing gives the
writer away before the pick), the cold reader diary, find everywhere, and speed on a 1,200-chapter book.
Everything runs on temp copies of the demo book; books/ is never touched."""
from __future__ import annotations

import hashlib
import json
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

from novelkit import app, features  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import reading, settings, store  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"


def digest(folder: Path) -> dict:
    return {p.relative_to(folder).as_posix(): hashlib.sha1(p.read_bytes()).hexdigest()
            for p in folder.rglob("*") if p.is_file() and "app" not in p.relative_to(folder).parts
            and ".cache" not in p.relative_to(folder).parts}


class Base(unittest.TestCase):
    extra_books: list = []

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-reading-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.patch = mock.patch.object(app, "list_books", return_value=[self.book, *self.extra_books])
        self.patch.start()
        self.dpatch = mock.patch.object(app, "DEMO", self.tmp / "no-demo")  # only the temp books are listed
        self.dpatch.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        self.dpatch.stop()
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, name, **args):
        return self.api.x(name, args)

    def ok(self, name, **args):
        r = self.api.x(name, args)
        self.assertNotIn("error", r, r)
        return r

    def write_ch(self, n: int, body: str, title: str = "T"):
        (self.book / "chapters" / f"{n:04d}.md").write_text(f"---\ntitle: {title}\n---\n{body}\n", encoding="utf-8")


class BrokenFactsTests(Base):
    def test_x17_the_reader_keeps_notes_and_reaction_with_a_broken_fact_file(self):
        (self.book / "facts" / "0002.yaml").write_text("chapter: [", encoding="utf-8")
        r = self.ok("reading.open", book=self.B, n=1)
        self.assertEqual(r["n"], 1)
        self.assertLessEqual({"notes", "names", "ents", "reaction", "pos"}, set(r))
        # the story fails between the two reads: the chapter opens without name links
        with mock.patch.object(reading, "_names_for", side_effect=TypeError("bad facts")):
            r = self.ok("reading.open", book=self.B, n=1)
        self.assertEqual((r["names"], r["ents"]), ([], {}))


class NotesTests(Base):
    BODY = ("The bell rang twice. Lin Feng ran.\n\nHe stopped at the gate.\n\n"
            "Later the bell rang twice again, and he did not run.")

    def add(self, quote, nth=0, kind="fix", text="x", n=5):
        body = self.ok("reading.open", book=self.B, n=n)["body"]
        i = -1
        for _ in range(nth + 1):
            i = body.index(quote, i + 1)
        return self.ok("reading.note_add", book=self.B, n=n, start=i, end=i + len(quote), kind=kind, text=text,
                       quote=quote)["note"]

    def test_add_resolve_and_text_changes(self):
        self.write_ch(5, self.BODY)
        before = digest(self.book)
        second = self.add("the bell rang twice", nth=0)   # lowercase "the bell" appears once ("Later the bell...")
        twice = self.add("rang twice", nth=1)              # the SECOND "rang twice"
        span = self.add("Lin Feng ran.\n\nHe stopped", kind="question")   # across paragraphs
        self.assertEqual(digest(self.book), before, "adding notes changed a book file")
        r = self.ok("reading.open", book=self.B, n=5)
        got = {x["id"]: x for x in r["notes"]}
        body = r["body"]
        self.assertEqual(body[got[twice["id"]]["s"]:got[twice["id"]]["e"]], "rang twice")
        self.assertGreater(got[twice["id"]]["s"], body.index("Later"))
        self.assertEqual(got[span["id"]]["where"], "ok")
        # edit: text inserted at the start, paragraphs re-flowed, the first "rang twice" sentence reworded
        self.write_ch(5, "A new first line.\n\nThe bell rang twice. Lin Feng ran.\n\n\nHe   stopped at the gate.\n\n"
                         "Much later the bell rang twice again, and he did not run.")
        r = self.ok("reading.open", book=self.B, n=5)
        got, body = {x["id"]: x for x in r["notes"]}, r["body"]
        t = got[twice["id"]]
        self.assertEqual(t["where"], "moved")
        self.assertGreater(t["s"], body.index("Much later"), "the note jumped to the other 'rang twice'")
        sp = got[span["id"]]
        self.assertIn(sp["where"], ("moved", "ok"))
        self.assertTrue(body[sp["s"]:sp["e"]].startswith("Lin Feng ran.") and body[sp["s"]:sp["e"]].endswith("stopped"))
        # the quote is gone: the note stays, marked as text changed
        self.write_ch(5, "Something else entirely.")
        notes = self.ok("reading.notes", book=self.B)["notes"]
        self.assertEqual(len(notes), 3)
        self.assertEqual({x["where"] for x in notes}, {"changed"})
        self.assertNotIn("s", notes[0])
        self.assertTrue(second["id"])

    def test_notes_of_a_chapter_that_cannot_be_read_are_logged(self):
        self.write_ch(5, self.BODY)
        self.add("the bell rang twice")
        with mock.patch.object(reading, "_chapter", side_effect=PermissionError(13, "in use")), mock.patch.object(reading, "_log") as log:
            rows = reading._resolved(Book(self.book), reading._load_notes(Book(self.book)))
        self.assertEqual([x["where"] for x in rows], ["missing"])
        self.assertIn("the notes of chapter 5", log.call_args[0][0])

    def test_bad_input_and_stale_quote(self):
        self.write_ch(5, self.BODY)
        self.assertIn("error", self.x("reading.note_add", book=self.B, n=5, start=5, end=5))
        self.assertIn("error", self.x("reading.note_add", book=self.B, n=5, start=0, end=9999))
        self.assertIn("error", self.x("reading.note_add", book=self.B, n=5, start=0, end=4, kind="nope"))
        self.assertIn("error", self.x("reading.note_add", book=self.B, n=99, start=0, end=4))
        self.assertIn("changed", self.x("reading.note_add", book=self.B, n=5, start=0, end=4, quote="Xxxx")["error"])
        self.assertIn("error", self.x("reading.note_add", book=str(self.tmp), n=5, start=0, end=4))  # not a listed book
        self.assertIn("error", self.x("reading.note_set", book=self.B, id="nope", text="a"))
        self.assertIn("error", self.x("reading.note_del", book=self.B, id="nope"))

    def test_utf16_offsets_with_emoji(self):
        self.write_ch(5, "Smile \U0001F600 then Lin Feng waved. \U0001F600 Done.")
        r = self.ok("reading.open", book=self.B, n=5)
        js = r["body"].encode("utf-16-le")
        q = "Lin Feng waved"
        start = js.decode("utf-16-le").index(q)  # code points here...
        u16 = len(r["body"][:start].encode("utf-16-le")) // 2  # ...what the page sends
        note = self.ok("reading.note_add", book=self.B, n=5, start=u16, end=u16 + len(q), quote=q)["note"]
        self.assertEqual(note["now"], q)
        self.assertEqual((note["s"], note["e"]), (u16, u16 + len(q)))
        hit = [m for m in r["names"] if m[2] == ["lin-feng"]][0]
        self.assertEqual(hit[0], u16)

    def test_edit_done_delete_and_export(self):
        self.write_ch(5, self.BODY)
        a = self.add("bell rang", kind="fix", text="Make it louder")
        b = self.add("gate", kind="love", text="")
        c = self.add("did not run", kind="typo", text="done already")
        self.ok("reading.note_set", book=self.B, id=c["id"], status="done")
        self.ok("reading.note_set", book=self.B, id=b["id"], text="Keep this", kind="love")
        self.ok("reading.react", book=self.B, n=5, r="confusing", text="Who rang the bell?")
        r = self.ok("reading.notes_export", book=self.B)
        self.assertEqual(r["count"], 2)
        text = (self.book / "app" / "notes-open.md").read_text(encoding="utf-8")
        self.assertEqual(text, r["text"])
        self.assertRegex(text, r"app on \d{4}-\d\d-\d\d (1[0-2]|[1-9]):[0-5]\d [AP]M\. ")  # 12-hour
        self.assertIn('"bell rang"', text)
        self.assertIn("Make it louder", text)
        self.assertIn("Keep this", text)
        self.assertNotIn("done already", text)
        self.assertIn("Reaction: confusing: Who rang the bell?", text)
        self.assertLess(text.index("Fix"), text.index("Love it"))
        self.ok("reading.note_del", book=self.B, id=a["id"])
        self.assertEqual(len(self.ok("reading.notes", book=self.B)["notes"]), 2)

    def test_reactions_positions_continue_prefs(self):
        self.assertIn("error", self.x("reading.react", book=self.B, n=1, r="meh"))
        self.assertIn("error", self.x("reading.react", book=self.B, n=99, r="good"))
        self.assertEqual(self.ok("reading.react", book=self.B, n=1, r="loved", text="Yes")["reaction"]["r"], "loved")
        self.assertEqual(self.ok("reading.open", book=self.B, n=1)["reaction"]["text"], "Yes")
        self.assertIsNone(self.ok("reading.react", book=self.B, n=1, r="", text="")["reaction"])
        self.assertEqual(self.ok("reading.continue", book=self.B)["n"], 1)   # opened above
        self.ok("reading.pos", book=self.B, n=2, frac=0.4)
        c = self.ok("reading.continue", book=self.B)
        self.assertEqual((c["n"], c["frac"]), (2, 0.4))
        self.ok("reading.pos", book=self.B, n=2, frac=1)
        self.assertEqual(self.ok("reading.continue", book=self.B)["n"], 3)
        self.assertEqual(self.ok("reading.open", book=self.B, n=2)["pos"], 1)
        self.assertIn("error", self.x("reading.pos", book=self.B, n=2, frac="x"))
        p = self.ok("reading.prefs", values={"font": "sans", "size": 99, "theme": "sepia", "width": "bad"})["prefs"]
        self.assertEqual((p["font"], p["size"], p["theme"]), ("sans", 30, "sepia"))
        self.assertEqual(settings.load()["reader"]["theme"], "sepia")
        self.assertEqual(self.ok("reading.prefs")["prefs"]["font"], "sans")
        p = self.ok("reading.prefs", values={"font": "<script>", "theme": "neon"})["prefs"]
        self.assertEqual((p["font"], p["theme"]), ("sans", "sepia"))


class NameTests(Base):
    def test_longest_whole_word_and_common_words(self):
        ents = {"will-rudd": {"id": "will-rudd", "name": "Will Rudd", "type": "character", "aliases": ["Will"]},
                "mother": {"id": "mother", "name": "Mother", "type": "character", "aliases": ["Mom", "the old woman", "hope"]},
                "demon-king": {"id": "demon-king", "name": "the Demon King", "type": "character", "aliases": ["Demon King"]}}
        nm = reading.Names(ents)
        text = ('Will you come? said Will. Will Rudd left. I will go. Willow grew. Mom said hi. "Thanks, Mom." '
                "I hope so. The old woman sat. the old woman stood. The Demon King laughed; the demon king did not.")
        hits = [(text[s:e], ids) for s, e, ids in nm.find(text)]
        got = [h[0] for h in hits]
        self.assertEqual(got, ["Will", "Will Rudd", "Mom", "The old woman", "the old woman", "Demon King"])
        self.assertEqual(text.index("Will Rudd"), [s for s, e, i in nm.find(text) if text[s:e] == "Will Rudd"][0])
        self.assertEqual(text.find("Will", 1), [s for s, e, i in nm.find(text)][0])  # "said Will", not "Will you"

    def test_chapter_names_and_cards_without_spoilers(self):
        r = self.ok("reading.open", book=self.B, n=3)
        found = {r["body"][s:e] for s, e, ids in r["names"]}
        self.assertIn("Mei Ling", found)
        self.assertIn("Old Wu", found)
        self.assertNotIn("Ling", found)  # inside "Mei Ling": longest match wins
        c3 = self.ok("reading.name_card", book=self.B, n=3, ids=["old-wu", "mei-ling"])
        wu = c3["cards"][0]
        self.assertEqual(c3["upto"], 2)
        self.assertNotEqual(wu["fields"].get("status"), "dead", "chapter 3's death leaked into its own card")
        self.assertFalse(wu["dead"])
        self.assertIsNone(c3["cards"][1]["first"])  # Mei Ling is new in chapter 3
        c4 = self.ok("reading.name_card", book=self.B, n=4, ids=["old-wu"])
        self.assertTrue(c4["cards"][0]["dead"])
        lf = self.ok("reading.name_card", book=self.B, n=3, ids=["lin-feng"])["cards"][0]
        self.assertEqual(lf["fields"]["location"], "Azure Peak")  # an id shown as the entity's name


class VersionTests(Base):
    def backups(self, *names):
        """Backup folders with a first chapter."""
        for name in names:
            (self.tmp / "backups" / name / "chapters").mkdir(parents=True)
            (self.tmp / "backups" / name / "chapters" / "0001.md").write_text(name, encoding="utf-8")

    def shown(self):
        r = self.ok("reading.versions", book=self.B, n=1)
        return [v["id"] for v in r["versions"] if v["kind"] == "backup"], r["note"]

    def test_only_a_backup_that_is_surely_its_own_is_shown_while_the_books_cannot_be_listed(self):
        self.backups("demo-copy", "demo-copy-2026-01-01", "demo-copy-2-2026-01-01", "other-2026-01-01")
        (self.books / "demo-copy-2").mkdir()
        (self.books / "demo-copy-2" / "book.yaml").write_text("title: Two\n", encoding="utf-8")
        own = ["k:demo-copy-2026-01-01", "k:demo-copy"]
        self.assertEqual(self.shown(), (own, ""))
        real = Path.iterdir

        def locked(p):
            if p.name == self.books.name:
                raise PermissionError(13, "locked")
            return real(p)
        with mock.patch.object(Path, "iterdir", locked):
            ids, note = self.shown()
            self.assertEqual(ids, own[1:])
            for name in ("demo-copy-2026-01-01", "demo-copy-2-2026-01-01"):
                self.assertIn(f"the backup {name} (it may belong to another novel", note)
                self.assertIn("error", self.x("reading.compare", book=self.B, n=1, a="k:" + name, b="cur"))
            self.assertNotIn("other-2026", note)

    def test_a_neighbour_that_cannot_be_read_hides_only_the_backups_that_may_be_its_own(self):
        self.backups("demo-copy", "demo-copy-2026-01-01", "demo-copy-2-2026-01-01")
        (self.books / "demo-copy-2").mkdir()
        (self.books / "zz-other").mkdir()
        real = Path.is_file

        def locked(p):
            if p.name == "book.yaml" and p.parent.name in ("demo-copy-2", "zz-other"):
                raise PermissionError(13, "locked")
            return real(p)
        with mock.patch.object(Path, "is_file", locked):
            ids, note = self.shown()
        self.assertEqual(ids, ["k:demo-copy-2026-01-01", "k:demo-copy"])
        self.assertIn("the backup demo-copy-2-2026-01-01 (it may belong to another novel: the folder demo-copy-2 can't be read)", note)
        self.assertNotIn("zz-other", note)

    def test_a_backup_that_cannot_be_read_is_named_and_the_others_stay(self):
        self.backups("demo-copy", "demo-copy-2026-01-01")
        (self.tmp / "backups" / "auto").mkdir(parents=True)
        (self.tmp / "backups" / "auto" / "books-2026-01-02.zip").write_bytes(b"not a zip")
        real = Path.is_file

        def locked(p):
            if p.parts[-3:] == ("demo-copy-2026-01-01", "chapters", "0001.md"):
                raise PermissionError(13, "locked")
            return real(p)
        with mock.patch.object(Path, "is_file", locked):
            ids, note = self.shown()
        self.assertEqual(ids, ["k:demo-copy"])
        self.assertIn("the backup demo-copy-2026-01-01", note)
        self.assertIn("the daily backup books-2026-01-02", note)

    @unittest.skipUnless(NODE, "node is not installed")
    def test_the_compare_window_says_what_is_left_out(self):
        src = (PAGE / "20-reading.js").read_text(encoding="utf-8")
        fn = src[src.index("async function compareModal("):]
        fn = fn[:fn.index("\nasync function ") if "\nasync function " in fn else fn.index("\nfunction ")]
        for count in (1, 2):
            vs = [{"id": f"v{i}", "label": "L", "at": "", "kind": "backup"} for i in range(count)]
            js = """const shown=[];const esc=s=>String(s).replace(/</g,"&lt;");const diffHtml=()=>"";
const el={querySelector:()=>({value:"v0",checked:true}),querySelectorAll:()=>[]};
const OA={cur:()=>"b",when:x=>x,toast:t=>shown.push("toast "+t),modal:h=>{shown.push(h);return{el}},
 call:async a=>a==="reading.versions"?{versions:%s,note:"Left out: <one>"}:{ops:[]}};
%s
compareModal(1).then(()=>console.log(JSON.stringify(shown)));""" % (json.dumps(vs), fn)
            r = subprocess.run([NODE, "-e", js], capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(r.returncode, 0, r.stderr)
            shown = json.loads(r.stdout)
            self.assertEqual(len(shown), 1, shown)
            self.assertIn("Left out: &lt;one>", shown[0])

    def test_versions_and_word_diff(self):
        cp = self.book / "chapters" / "0001.md"
        old_text = cp.read_text(encoding="utf-8")
        store.safe_write(cp, old_text.replace("pendant", "jade pendant", 1), store.stamp(cp), reason="test edit")
        (self.book / "briefs").mkdir()
        (self.book / "briefs" / "draft-0001-a.md").write_text("---\ntitle: X\n---\nA draft of one.", encoding="utf-8")
        (self.book / "briefs" / "audit-draft-0001-a.md").write_text("not a draft", encoding="utf-8")
        (self.book / "briefs" / "draft-0011-a.md").write_text("other chapter", encoding="utf-8")
        bk = self.tmp / "backups" / "demo-copy-2026-01-01-before"
        shutil.copytree(self.book / "chapters", bk / "chapters")
        (self.tmp / "backups" / "auto").mkdir(parents=True)
        with zipfile.ZipFile(self.tmp / "backups" / "auto" / "books-2026-01-02.zip", "w") as z:
            z.writestr("books/demo-copy/chapters/0001.md", old_text)
        v = self.ok("reading.versions", book=self.B, n=1)["versions"]
        ids = [x["id"] for x in v]
        self.assertEqual(ids[0], "cur")
        self.assertTrue(any(i.startswith("h:") for i in ids))
        self.assertIn("d:draft-0001-a.md", ids)
        self.assertNotIn("d:audit-draft-0001-a.md", ids)
        self.assertNotIn("d:draft-0011-a.md", ids)
        self.assertIn("k:demo-copy-2026-01-01-before", ids)
        self.assertIn("z:books-2026-01-02.zip", ids)
        h = [i for i in ids if i.startswith("h:")][0]
        d = self.ok("reading.compare", book=self.B, n=1, a=h, b="cur")
        self.assertEqual(d["added"], 1)
        self.assertEqual(d["removed"], 0)
        self.assertEqual([t.strip() for o, t in d["ops"] if o == "+"], ["jade"])
        a_txt = "".join(t for o, t in d["ops"] if o != "+")
        b_txt = "".join(t for o, t in d["ops"] if o != "-")
        self.assertEqual(b_txt, reading._body_of(cp.read_text(encoding="utf-8")))
        self.assertEqual(a_txt, reading._body_of(old_text))
        self.assertTrue(self.ok("reading.compare", book=self.B, n=1, a="z:books-2026-01-02.zip", b=h)["same"])
        for bad in ("d:../book.yaml", "d:draft-0011-a.md", "k:../../x", "h:nope", "x:y", "z:../a.zip"):
            self.assertIn("error", self.x("reading.compare", book=self.B, n=1, a=bad, b="cur"), bad)

    def test_word_diff_unit(self):
        d = reading.word_diff("The cat sat.", "The black cat stood.")
        self.assertEqual([(o, t.strip()) for o, t in d["ops"] if o != "="], [("+", "black"), ("-", "sat"), ("+", "stood")])
        self.assertEqual("".join(t for o, t in d["ops"] if o != "+"), "The cat sat.")
        self.assertEqual("".join(t for o, t in d["ops"] if o != "-"), "The black cat stood.")
        self.assertEqual((d["added"], d["removed"]), (2, 1))


class AuditTests(Base):
    """Damaged files and edge cases."""

    def make_book(self, slug):
        d = self.books / slug
        (d / "chapters").mkdir(parents=True)
        (d / "book.yaml").write_text(f"title: {slug}\n", encoding="utf-8")
        (d / "chapters" / "0001.md").write_text(f"---\ntitle: T\n---\nNow {slug}.\n", encoding="utf-8")
        return d

    def test_p1_p11_backups_of_a_book_with_a_similar_name_are_not_mixed_up(self):
        king, two = self.make_book("king"), self.make_book("king-2")
        self.make_book("demon-king")
        root = self.tmp / "backups"
        (root / "auto").mkdir(parents=True)
        with zipfile.ZipFile(root / "auto" / "books-2026-01-02.zip", "w") as z:
            z.writestr("books/demon-king/chapters/0001.md", "demon text")
            z.writestr("books/king/briefs/rejected/king/chapters/0001.md", "rejected text")
            z.writestr("books/king/chapters/0001.md", "king text")
        with zipfile.ZipFile(root / "auto" / "books-2026-01-01.zip", "w") as z:
            z.writestr("books/demon-king/chapters/0001.md", "demon text")
        for name in ("king-2026-01-01-before", "king-before-edit", "king-2-2026-01-01", "kingdom-2026-01-01"):
            (root / name / "chapters").mkdir(parents=True)
            (root / name / "chapters" / "0001.md").write_text(name, encoding="utf-8")
        books = [self.book, king, two]
        with mock.patch.object(app, "list_books", return_value=books):
            ids = [v["id"] for v in self.ok("reading.versions", book=str(king), n=1)["versions"]]
            self.assertEqual([i for i in ids if i[0] in "kz"],
                             ["k:king-before-edit", "k:king-2026-01-01-before", "z:books-2026-01-02.zip"])
            bk = app.Book(king)
            self.assertEqual(reading._version_text(bk, 1, "z:books-2026-01-02.zip"), "king text")
            for bad in ("z:books-2026-01-01.zip", "k:king-2-2026-01-01", "k:kingdom-2026-01-01"):
                self.assertIn("error", self.x("reading.compare", book=str(king), n=1, a=bad, b="cur"), bad)
            ids = [v["id"] for v in self.ok("reading.versions", book=str(two), n=1)["versions"]]
            self.assertIn("k:king-2-2026-01-01", ids)

    def test_p4_damaged_reading_json_still_opens_chapters(self):
        f = self.book / "app" / "reading.json"
        f.parent.mkdir(exist_ok=True)
        for text in ('{"pos": {"1": 0.5}', "[1]"):
            f.write_text(text, encoding="utf-8")
            r = self.ok("reading.open", book=self.B, n=1)
            self.assertTrue(r["body"])
            self.assertEqual(r["pos"], 0)
            self.assertIn("reading.json", r["_damaged"][0]["message"])
            self.assertEqual(f.read_text(encoding="utf-8"), text)          # never saved over
        self.assertTrue(list(f.parent.glob("reading.json.corrupt-*")))


class BlindTests(Base):
    def setUp(self):
        super().setUp()
        bd = self.book / "briefs"
        bd.mkdir()
        (bd / "draft-0002-a.md").write_text("---\ntitle: Same\n---\nOpus wrote nothing here; this is text A.", encoding="utf-8")
        (bd / "draft-0002-b.md").write_text("---\ntitle: Same\n---\nThis is text B.", encoding="utf-8")
        (bd / "draft-key-0002.txt").write_text("Chapter 2 key drafts (coin flip): A = Opus (default), B = Fable.", encoding="utf-8")
        (bd / "draft-0003-review1-a.md").write_text("Three A", encoding="utf-8")
        (bd / "draft-0003-review1-b.md").write_text("Three B", encoding="utf-8")
        (bd / "draft-0004-a.md").write_text("lonely, no b", encoding="utf-8")
        (self.book / "feedback").mkdir()
        (self.book / "feedback" / "draft-picks.md").write_text("- ch 2: Fable won (89-82).\n- ch 12: other.\n", encoding="utf-8")

    def test_nothing_gives_the_writer_away_before_the_pick(self):
        before = digest(self.book)
        pairs = self.ok("reading.drafts", book=self.B)["pairs"]
        self.assertEqual([p["pair"] for p in pairs], ["0002", "0003-review1"])
        seen = [json.dumps(pairs)]
        sides = []
        for _ in range(12):
            r = self.ok("reading.blind", book=self.B, pair="0002")
            seen.append(json.dumps({k: v for k, v in r.items()}))
            sides.append(r["left"]["text"].endswith("text A."))
        leak = "\n".join(seen).replace("Opus wrote nothing here", "")
        for word in ("Fable", "Opus", "draft-", ".md", "key", '"a"', '"b"', "briefs", "writer", "letter"):
            self.assertNotIn(word, leak, f"{word!r} reached the page before the pick")
        self.assertEqual(set(sides), {True, False}, "12 opens never swapped sides")
        self.assertNotIn("title", leak)
        # pick the side that holds draft B
        r = self.ok("reading.blind", book=self.B, pair="0002")
        side = "L" if r["left"]["text"] == "This is text B." else "R"
        p = self.ok("reading.pick", book=self.B, token=r["token"], side=side, why="punchier")["picked"]
        self.assertEqual((p["chose"]["letter"], p["chose"]["writer"], p["other"]["writer"]), ("B", "Fable", "Opus"))
        self.assertEqual(p["chose"]["file"], "briefs/draft-0002-b.md")
        self.assertEqual(p["judge"], ["ch 2: Fable won (89-82)."])
        self.assertEqual(p["why"], "punchier")
        self.assertIn("error", self.x("reading.pick", book=self.B, token=r["token"], side=side))  # token used up
        self.assertIn("error", self.x("reading.pick", book=self.B, token="forged", side="L"))
        self.assertEqual(digest(self.book), before, "picking changed a book file")
        stored = json.loads((self.book / "app" / "picks.json").read_text(encoding="utf-8"))
        self.assertEqual(stored["picks"]["0002"]["letter"], "b")
        after = self.ok("reading.drafts", book=self.B)["pairs"]
        self.assertEqual(after[0]["picked"]["chose"]["writer"], "Fable")
        self.assertNotIn("picked", after[1])
        r3 = self.ok("reading.blind", book=self.B, pair="0003-review1")
        p3 = self.ok("reading.pick", book=self.B, token=r3["token"], side="L")["picked"]
        self.assertIn("no key file", p3["chose"]["writer"])
        self.assertIn("error", self.x("reading.blind", book=self.B, pair="0004"))
        self.assertIn("error", self.x("reading.pick", book=self.B, token=r3["token"], side="X"))


class DiaryTests(Base):
    def test_diary_next_to_plan(self):
        self.assertEqual(self.ok("reading.diary", book=self.B)["rows"], [])
        (self.book / "reader").mkdir()
        (self.book / "reader" / "0002.yaml").write_text(
            'chapter: 2\nfelt: "tense"\nhopes: ["Lin Feng wins"]\nexpects:\n  - {text: "a betrayal", confidence: 70}\n',
            encoding="utf-8")
        (self.book / "reader" / "0003.yaml").write_text("hopes: [unclosed\n", encoding="utf-8")
        d = self.ok("reading.diary", book=self.B)
        self.assertEqual([r["n"] for r in d["rows"]], [2])
        row = d["rows"][0]
        self.assertEqual(row["lists"]["hopes"], ["Lin Feng wins"])
        self.assertEqual(row["lists"]["expects"], ["a betrayal (confidence: 70)"])
        self.assertEqual(row["felt"], "tense")
        self.assertEqual(d["bad"][0][0], 3)
        self.assertIsInstance(row["plan"], dict)


class SearchTests(Base):
    def test_no_card_is_shown_while_its_first_chapter_is_unknown(self):
        with mock.patch.object(features.Ctx, "story", side_effect=ValueError("the story cannot be replayed")):
            r = self.ok("reading.search", q="pendant", book=self.B, n=1)
        self.assertNotIn("card", {x["kind"] for x in r["results"]})
        self.assertGreater(r["hidden"], 0)
        self.assertIn("could not be replayed", r["note"])

    def test_find_everywhere(self):
        r = self.ok("reading.search", q="pendant", book=self.B)
        kinds = {x["kind"] for x in r["results"]}
        self.assertTrue({"chapter", "card", "fact"} <= kinds, kinds)
        hit = r["results"][0]
        self.assertEqual(hit["hit"].lower(), "pendant")
        self.write_ch(5, "Nothing.")
        body = self.ok("reading.open", book=self.B, n=1)["body"]
        i = body.index("Lin Feng")
        self.ok("reading.note_add", book=self.B, n=1, start=i, end=i + 8, text="zebra crossing here")
        notes = self.ok("reading.search", q="ZEBRA", book=self.B)["results"]
        self.assertEqual([(x["kind"], x["ch"]) for x in notes], [("note", 1)])
        capped = self.ok("reading.search", q="pendant", book=self.B, n=1)
        self.assertGreater(capped["hidden"], 0)
        self.assertTrue(all(x["ch"] is None or x["ch"] <= 1 for x in capped["results"]))
        self.assertIn("why", self.ok("reading.search", q="a"))
        self.assertEqual(self.ok("reading.search", q="(.*[")["results"], [])  # treated as text, not a regex


class BigBookTests(Base):
    @classmethod
    def setUpClass(cls):
        cls.big_root = Path(tempfile.mkdtemp(prefix="feat-reading-big-"))
        cls.big = cls.big_root / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(cls.big)], check=True, capture_output=True)
        cls.extra_books = [cls.big]

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.big_root, ignore_errors=True)

    def test_views_under_a_second(self):
        B = str(self.big)
        self.ok("reading.open", book=B, n=1)  # builds the story once (the app keeps it)
        body = self.ok("reading.open", book=B, n=1200)["body"]
        for n in (1200, 600):
            t = time.perf_counter()
            r = self.ok("reading.open", book=B, n=n)
            self.assertLess(time.perf_counter() - t, 1.0, f"open {n}")
            self.assertTrue(r["names"])
        i = body.index("sword")
        self.ok("reading.note_add", book=B, n=1200, start=i, end=i + 5, text="x")
        for name, args in (("reading.notes", {}), ("reading.drafts", {}), ("reading.diary", {}),
                           ("reading.versions", {"n": 1200}), ("reading.name_card", {"n": 1200, "ids": ["c1", "c2"]})):
            t = time.perf_counter()
            self.ok(name, book=B, **args)
            self.assertLess(time.perf_counter() - t, 1.0, name)
        self.ok("reading.search", q="sword", book=B)
        t = time.perf_counter()
        r = self.ok("reading.search", q="Placep7", book=B, n=900)
        self.assertLess(time.perf_counter() - t, 1.0, "search")
        self.assertGreater(r["total"], 100)
        self.assertGreater(r["hidden"], 0)


class EmptyBookTests(Base):
    def test_book_with_no_chapters(self):
        empty = self.books / "empty"
        empty.mkdir()
        (empty / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        with mock.patch.object(app, "list_books", return_value=[self.book, empty]):
            E = str(empty)
            self.assertEqual(self.ok("reading.notes", book=E)["notes"], [])
            self.assertIsNone(self.ok("reading.continue", book=E)["n"])
            self.assertEqual(self.ok("reading.drafts", book=E)["pairs"], [])
            self.assertEqual(self.ok("reading.diary", book=E)["rows"], [])
            self.assertEqual(self.ok("reading.versions", book=E, n=1)["versions"], [])
            self.assertIn("error", self.x("reading.open", book=E, n=1))
            self.assertIn("No open notes", self.ok("reading.notes_export", book=E)["text"])


@unittest.skipUnless(NODE, "node is not installed")
class PageTests(unittest.TestCase):
    def test_js_parses(self):
        r = subprocess.run([NODE, "--check", str(PAGE / "20-reading.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_text_is_escaped_before_markup(self):
        """Run prose() from the page module in node on hostile text and check no markup gets through."""
        src = (PAGE / "20-reading.js").read_text(encoding="utf-8")
        start, end = src.index("function prose("), src.index("function endBlock(")
        js = ("const esc=s=>String(s??'').replace(/[&<>\"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]));"
              + src[start:end] +
              "const body='<img src=x onerror=1> & \"Lin\" <b>\\n\\nsecond';"
              "const h=prose(body,[{id:'n1',kind:'fix',s:0,e:4,status:'open'},{id:'n2',kind:'love\"><x',s:2,e:20,status:'open'}],[[14,19,['a\"b']]]);"
              "process.stdout.write(h)")
        r = subprocess.run([NODE, "-e", js], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        h = r.stdout
        self.assertNotIn("<img", h)
        self.assertNotIn("<b>", h)
        self.assertNotIn('<x', h)
        import re
        text = re.sub(r"<[^>]+>", "", h).replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&amp;", "&")
        self.assertEqual(text, '<img src=x onerror=1> & "Lin" <b>\n\nsecond')


if __name__ == "__main__":
    unittest.main()
