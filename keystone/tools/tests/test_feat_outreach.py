"""Group H3 (readers and platforms): comment follow-up, test-reader pack, a schedule per site, launch planner, sound
files. Runs on temp copies of the demo book; books/ is never touched, nothing is posted, played or opened."""
from __future__ import annotations

import json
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
import _log_guard  # noqa: E402,F401

from novelkit import app  # noqa: E402
from novelkit.features import outreach, publishing, store  # noqa: E402
import _books_guard  # noqa: E402

ROOT = HERE.parent.parent
NODE = shutil.which("node")
NOW = "2026-12-21T10:00"      # a Monday


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-outreach-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.listed = [self.book]
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", side_effect=lambda *a, **k: list(self.listed)),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo")]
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

    def x(self, action_, **a):
        a.setdefault("book", self.B)
        return self.api.x(action_, a)

    def ok(self, action_, **a):
        r = self.x(action_, **a)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, action_, **a):
        r = self.x(action_, **a)
        self.assertIn("error", r, r)
        return r["error"]

    def body(self, n):
        return outreach.loose_chapter(app.Api._entry(self.api, self.B)["book"], n)[0]

    def empty_book(self):
        p = self.books / "empty"
        for d in ("chapters", "facts", "canon", "outline"):
            (p / d).mkdir(parents=True)
        (p / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.listed.append(p)
        return str(p)


# ---------------------------------------------------------------------------------------------- comment follow-up (S32)
class Comments(Base):
    def add(self, text, chapter=None, author="Mira"):
        self.ok("stats.comments_add", text=text, chapter=chapter, author=author)
        return next(i for i in self.ok("stats.feedback")["items"] if i["text"] == text)

    def item(self, id):
        return next(i for i in self.ok("stats.feedback")["items"] if i["id"] == id)

    def test_state_and_answer_are_kept_beside_the_comment(self):
        c = self.add("Loved this one!")
        self.assertEqual((c["state"], c["draft"], c["noted"]), ("todo", "", None))
        self.ok("outreach.comment_state", id=c["id"], state="leave")
        self.assertEqual(self.item(c["id"])["state"], "leave")
        self.ok("outreach.comment_draft", id=c["id"], text="  Thank you <b>!  ", state="answered")
        got = self.item(c["id"])
        self.assertEqual((got["state"], got["draft"]), ("answered", "Thank you <b>!"))
        self.ok("outreach.comment_state", id=c["id"], state="todo")
        self.assertEqual(json.loads((self.book / "app" / "comments.json").read_text("utf-8"))["state"], {})
        self.ok("stats.comment_set", id=c["id"], delete=True)
        self.assertEqual(json.loads((self.book / "app" / "comments.json").read_text("utf-8"))["drafts"], {})

    def test_a_collected_review_can_be_followed_up(self):
        rv = {"reviews": [{"platform": "webnovel", "review_id": "9", "text": "typo in 'teh'", "author_name": "Ann"}]}
        with mock.patch("novelkit.ownstats.reviews", return_value=rv):
            self.ok("outreach.comment_state", id="r:webnovel:9", state="fixed")
            self.assertEqual(self.item("r:webnovel:9")["state"], "fixed")
            self.assertIn("no such comment", self.bad("outreach.comment_state", id="r:webnovel:10", state="fixed").lower())

    def test_a_typo_report_is_put_on_its_line(self):
        body = self.body(2)
        words = re.findall(r"[A-Za-z]{5,}", body)
        rare = next(w for w in words if len(re.findall(rf"\b{w}\b", body, re.I)) == 1)
        c = self.add(f'Typo in chapter 2: "{rare}" should be "the"')
        f = self.ok("outreach.comment_find", id=c["id"])
        self.assertEqual((f["q"], f["named"], f["total"], f["terms"]), (rare, [2], 1, [rare]))
        h = f["hits"][0]
        self.assertEqual((h["ch"], h["hit"], h["quote"]), (2, rare, rare))
        r = self.ok("outreach.comment_note", id=c["id"], chapter=2, start=h["s"], end=h["e"], quote=h["quote"])
        note = next(x for x in self.ok("reading.notes")["notes"] if x["id"] == r["note"]["id"])
        self.assertEqual((note["ch"], note["kind"], note["where"], note["now"]), (2, "typo", "ok", rare))
        self.assertIn("Mira", note["text"])
        self.assertEqual(self.item(c["id"])["noted"], 2)
        self.ok("reading.note_del", id=note["id"])
        self.assertIsNone(self.item(c["id"])["noted"])     # the button goes when the note is gone

    def test_the_kind_dropdown_leaves_the_state_dropdown_alone(self):
        """Both are .oastsel on the Feedback screen; the older handler once took over the new one."""
        page = Path(outreach.__file__).parent.parent / "page"
        self.assertIn('oastsel or-set', (page / "66-outreach.js").read_text("utf-8"))
        self.assertIn('querySelectorAll(".oastsel:not(.or-set)")', (page / "10-stats.js").read_text("utf-8"))

    def test_guesses(self):
        g = outreach.guess_terms
        self.assertEqual(g("\u201cteh sword\u201d is wrong"), ["teh sword"])
        self.assertEqual(g("it's 'recieve', right? don't"), ["recieve"])
        self.assertEqual(g("recieve should be receive"), ["recieve"])
        self.assertEqual(g("there is a typo here"), [])
        self.assertEqual(g(""), [])

    def test_the_wrong_word_comes_first_wherever_it_stands(self):
        """The chapter has the wrong word, so that is the one to search, not the correction."""
        for text in ('"walked" not "waked"', 'it should be "walked" not "waked"', 'it says "waked", not "walked"',
                     "It should be walked not waked", "walked, not waked, in ch 2", 'not "waked" but "walked"',
                     '"waked" instead of "walked"', "you wrote waked instead of walked", "use walked instead of waked",
                     'should be "walked" instead of "waked"', 'should read "walked" rather than "waked"',
                     "\u201cwaked\u201d should be \u201cwalked\u201d", "change waked to walked", '"waked" -> "walked"',
                     "it's not 'waked', it's 'walked'", "the word waked must be walked"):
            self.assertEqual(outreach.guess_terms(text)[:1], ["waked"], text)

    def test_very_common_short_words_are_never_offered(self):
        for text in ('"it" is wrong', 'Typo: "it" not "its"', "to should be too", '"a" should be "an"', "there should be a comma",
                     "I am not sure about this", "I did not like it", "it is good, not bad"):
            self.assertEqual(outreach.guess_terms(text), [], text)
        for text in ('"walked" not "waked", it is in ch 2', 'It says "waked" and "it" twice, not "walked"'):
            self.assertFalse({x.lower() for x in outreach.guess_terms(text)} & outreach._COMMON, text)

    def test_instead_of_is_settled_by_the_chapter(self):
        """"X instead of Y" is said both ways round; the word the chapter has is the one to show."""
        w = next(w for w in re.findall(r"[a-z]{6,}", self.body(1)) if w not in outreach._PLAIN)
        for text in (f'"{w}" instead of "zzqqx"', f'"zzqqx" instead of "{w}"'):
            f = self.ok("outreach.comment_find", id=self.add(text, chapter=1)["id"])
            self.assertEqual((f["terms"][0], f["hits"][0]["hit"].lower()), (w, w), text)

    def test_words_without_quotes_all_chapters_and_no_hit(self):
        body = self.body(1)
        rare = next(w for w in re.findall(r"[a-z]{6,}", body) if len(re.findall(rf"\b{w}\b", body, re.I)) == 1
                    and w not in outreach._PLAIN)
        c = self.add(f"typo near {rare} I think", chapter=1)
        f = self.ok("outreach.comment_find", id=c["id"])
        self.assertEqual((f["q"], f["chapters"], f["hits"][0]["hit"].lower()), (rare, [1], rare))
        f = self.ok("outreach.comment_find", id=c["id"], q="the", all=True)
        self.assertTrue(f["all"])
        self.assertGreater(len({h["ch"] for h in f["hits"]}), 1)
        f = self.ok("outreach.comment_find", id=c["id"], q="zzqqx")
        self.assertEqual((f["total"], f["hits"]), (0, []))

    def test_wrong_input(self):
        c = self.add("hello there")
        for kw in ({"state": "nope"}, {"state": None}, {"state": ["fixed"]}):
            self.bad("outreach.comment_state", id=c["id"], **kw)
        self.bad("outreach.comment_state", id="gone", state="fixed")
        self.bad("outreach.comment_draft", id=c["id"], text=["x"])
        self.bad("outreach.comment_draft", id=c["id"], text="x" * 8001)
        self.bad("outreach.comment_find", id=c["id"], q="a\nb")
        self.bad("outreach.comment_note", id=c["id"], chapter=1, start=0, end=3, quote="")
        self.assertIn("changed", self.bad("outreach.comment_note", id=c["id"], chapter=1, start=0, end=3, quote="zzz"))
        self.assertEqual(self.ok("reading.notes")["notes"], [])
        store.write(self.book / "app" / "comments.json", {"items": [{"id": "a", "text": "x"}], "state": [1], "noted": {"a": 5}})
        self.assertEqual(self.item("a")["state"], "todo")


# ---------------------------------------------------------------------------------------------- test-reader pack (S29)
class Packs(Base):
    def make(self, chapters=(1, 2), **kw):
        kw = {"to": "Anna", "hello": "Hi! <Tell me> where you got bored.", "folder": str(self.tmp / "out"), **kw}
        r = self.ok("outreach.pack_make", chapters=list(chapters), **kw)
        return r, Path(r["path"]).read_text("utf-8")

    def back(self, r, notes=(), ratings=None, rid="ab" * 8, name="Anna", **kw):
        return json.dumps({"reader_notes": 1, "pack": r["packs"][0]["id"], "title": "x", "rid": rid, "name": name,
                           "ratings": ratings or {}, "notes": list(notes), **kw})

    def note(self, id="11" * 8, ch=1, quote="", text="hm", kind="fix", before="", after=""):
        return {"id": id, "ch": ch, "kind": kind, "text": text, "quote": quote, "before": before, "after": after}

    def test_the_file_holds_only_the_chosen_text(self):
        (self.book / "chapters" / "0002.md").write_text(
            "---\ntitle: Second\nnotes: SECRET-FRONT\n---\n\nA *very* <script>alert(1)</script> line.\n\n* * *\n\n{css} & [note: fix me] end.\n",
            encoding="utf-8")
        r, t = self.make()
        self.assertIn("A <i>very</i> &lt;script&gt;alert(1)&lt;/script&gt; line.", t)
        self.assertIn("{css} &amp; [note: fix me] end.", t)
        self.assertIn("Hi! &lt;Tell me&gt; where", t)
        self.assertEqual(r["marks_left"], [2])                       # a note to himself in the text is pointed out
        self.assertEqual(t.count("<script"), 2)
        for never in ("SECRET-FRONT", str(self.tmp), "demo-copy", "chapters/", "http:", "https:", "src=", "url(", "@import", "app.log"):
            self.assertNotIn(never, t, never)
        self.assertIn("default-src 'none'", t)
        third = re.findall(r"[A-Za-z]{4,} [A-Za-z]{4,} [A-Za-z]{4,}", self.body(3))[0]
        self.assertNotIn(third, t)                                   # a chapter that was not chosen
        book = app.Api._entry(self.api, self.B)["book"]
        for f in book.facts().values():
            if f.get("summary"):
                self.assertNotIn(" ".join(str(f["summary"]).split())[:40], t)
        import base64
        import hashlib
        js = re.findall(r"<script>(.*?)</script>", t, re.S)[0]
        self.assertIn("'sha256-" + base64.b64encode(hashlib.sha256(js.encode()).digest()).decode() + "'", t)
        for word in ("fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "import(", "EventSource", "eval("):
            self.assertNotIn(word, js)
        r2, _ = self.make()
        self.assertNotEqual(r2["name"], r["name"])                   # an earlier file is never replaced

    @unittest.skipUnless(NODE, "node not installed")
    def test_the_page_works_and_its_notes_land_on_their_lines(self):
        p = self.book / "chapters" / "0001.md"
        p.write_text("---\ntitle: One\n---\nPlain first line.\n\nShe said it *twice, softly*, and **left**.\nStill the same paragraph.\n\n***\n\n"
                     "The door closed behind her.\n\nThe last \U0001f600 one.\n", encoding="utf-8")
        r, _ = self.make()
        run = subprocess.run([NODE, str(HERE / "pack_dom.js"), r["path"]], capture_output=True, text=True, encoding="utf-8", timeout=120)
        self.assertEqual(run.stderr.strip(), "")
        out = json.loads(run.stdout)
        self.assertEqual(out["errors"], [])
        s = out["steps"]
        whole = "She said it twice, softly, and left. Still the same paragraph."
        self.assertEqual((s["shown"], s["sections"], s["offered"], s["asked"]), (1, 2, True, True))
        self.assertEqual((s["marked"], s["whole"], s["italic"], s["textSame"], s["listed"]), (whole, whole, 1, True, 2))
        self.assertEqual(s["again"], {"button": "My notes (2)", "name": "Anna", "theme": "dark", "marks": True, "second": True})
        self.assertRegex(s["savedAs"], r"^notes-Anna-[0-9a-f]{6}\.json$")
        self.assertIn('Typo: "' + whole + '"', out["copied"])
        self.assertIn("4 of 5. Good one", out["copied"])
        d = self.ok("outreach.pack_import", text=out["file"])
        self.assertEqual((d["name"], d["added"], d["lost"], d["rated"], d["skipped"]), ("Anna", 2, 0, 1, 0))
        notes = self.ok("reading.notes")["notes"]
        self.assertEqual([x["where"] for x in notes], ["ok", "ok"])
        first = next(x for x in notes if x["kind"] == "typo")
        self.assertEqual(first["quote"], "She said it *twice, softly*, and **left**.\nStill the same paragraph.")
        self.assertEqual(first["text"], "Anna (test reader): A <b>note</b> & more")
        self.assertEqual(next(x for x in notes if x["kind"] == "fix")["quote"].split("\n\n")[-1], "The")
        reader = d["packs"][0]["readers"][0]
        self.assertEqual((reader["name"], reader["notes"], reader["ratings"]), ("Anna", 2, [{"ch": 1, "stars": 4, "text": "Good one"}]))

    def test_a_second_import_adds_only_what_is_new(self):
        r, _ = self.make()
        w = re.findall(r"[A-Za-z]+ [A-Za-z]+ [A-Za-z]+", self.body(1))[3]
        a, b = self.note(quote=w), self.note(id="22" * 8, quote="words that are not there", kind="question")
        d = self.ok("outreach.pack_import", text=self.back(r, [a]))
        self.assertEqual((d["added"], d["same"]), (1, 0))
        d = self.ok("outreach.pack_import", text=self.back(r, [a, b]))
        self.assertEqual((d["added"], d["same"], d["lost"]), (1, 1, 1))
        notes = {x["kind"]: x for x in self.ok("reading.notes")["notes"]}
        self.assertEqual((notes["fix"]["where"], notes["question"]["where"]), ("ok", "changed"))
        d = self.ok("outreach.pack_import", text=self.back(r, [{**a, "text": "clearer"}, b]))
        self.assertEqual((d["added"], d["updated"]), (0, 1))
        self.assertIn("clearer", next(x for x in self.ok("reading.notes")["notes"] if x["kind"] == "fix")["text"])
        self.ok("reading.note_set", id=notes["fix"]["id"], text="my own words")
        self.ok("reading.note_del", id=notes["question"]["id"])
        d = self.ok("outreach.pack_import", text=self.back(r, [{**a, "text": "newest"}, b]))
        self.assertEqual((d["added"], d["updated"]), (0, 0))         # his edit and his delete stand
        self.assertEqual([x["text"] for x in self.ok("reading.notes")["notes"]], ["my own words"])
        d = self.ok("outreach.pack_import", text=self.back(r, [a], rid="cd" * 8, name="Ben"))
        self.assertEqual((d["added"], len(d["packs"][0]["readers"])), (1, 2))

    def test_a_wrong_file_changes_nothing(self):
        r, _ = self.make([1])
        n = self.note(quote="the")
        good = self.back(r, [n])
        for text in ("", "hello", "[1]", "[" * 100000, "{}", good[:-3], None, 5, " " * (outreach.MAX_BACK + 1),
                     self.back(r, [n], pack="../../x"), self.back(r, [n], rid=5), self.back(r, {"a": 1}), self.back(r, [{**n, "ch": "1"}]),
                     self.back(r, [{**n, "ch": True}]), self.back(r, [{**n, "kind": "evil"}]), self.back(r, [{**n, "quote": ["x"]}]),
                     self.back(r, [{**n, "id": "<b>"}]), self.back(r, [n], ratings={"1": {"stars": 9}}), self.back(r, [n], ratings={"x": {}}),
                     self.back(r, [n], name={"a": 1}), self.back(r, [n] * (outreach.MAX_BACK_NOTES + 1)), self.back(r, [n], reader_notes=2)):
            self.bad("outreach.pack_import", text=text)
        self.assertIn("not made from this novel", self.bad("outreach.pack_import", text=self.back(r, [n], pack="0" * 16)))
        self.assertEqual(self.ok("reading.notes")["notes"], [])
        d = self.ok("outreach.pack_import", text=self.back(r, [{**n, "ch": 2}, {**n, "quote": " "}], name="A\u202e\x07nn\na"))
        self.assertEqual((d["added"], d["skipped"], d["name"]), (0, 2, "Ann a"))
        self.ok("outreach.pack_forget", id=r["packs"][0]["id"])
        self.bad("outreach.pack_forget", id=r["packs"][0]["id"])
        self.bad("outreach.pack_import", text=good)

    def test_wrong_input_and_empty_book(self):
        for kw in ({"chapters": []}, {"chapters": [99]}, {"chapters": [2], "n": 1}, {"chapters": [1], "to": "x" * 81},
                   {"chapters": [1], "hello": "x" * 2001}, {"chapters": [1], "folder": str(self.book)}):
            self.bad("outreach.pack_make", **kw)
        e = self.empty_book()
        self.assertEqual(self.ok("outreach.packs", book=e)["packs"], [])
        self.bad("outreach.pack_make", book=e, chapters=[1])


# ---------------------------------------------------------------------------------------- one schedule per site (S26)
class Sites(Base):
    RR, WN = "royalroad:12345", "webnovel:12345678901234567"
    PAT = {"days": [0, 1, 2, 3, 4], "per_day": 1, "time": "18:00"}

    def setUp(self):
        super().setUp()
        store.write(store.book_file(app.Api._entry(self.api, self.B)["book"], "publish"), {"links": [
            {"platform": "webnovel", "url": "https://www.webnovel.com/book/x_12345678901234567", "book_id": "12345678901234567"},
            {"platform": "royalroad", "url": "https://www.royalroad.com/fiction/12345", "book_id": "12345"}]})
        self.ok("pub.cal_set", pattern=self.PAT, warn_days=2)

    def cal(self, site="", **kw):
        return self.ok("pub.cal_get", now=NOW, site=site, **kw)

    def readers(self):
        """What every reader of the schedule says."""
        from novelkit.features import workflow
        b = app.Api._entry(self.api, self.B)["book"]
        c, r = self.cal(), self.ok("release.state", now=NOW)
        return [{k: v for k, v in c.items() if k != "links"}, r, self.ok("release.whatif", per_week=1, now=NOW), workflow._next_release(b),
                workflow._cal_published(self.book), [x["published"] for x in self.ok("pub.export_info")["chapters"]]]

    def test_nothing_changes_until_a_site_is_set_apart(self):
        self.ok("pub.cal_mark", chapters=[1], date="2026-12-19", now=NOW)
        before = self.readers()
        self.assertEqual((before[0]["sites"], before[0]["reserve"], before[0]["plan"]["runs_out"]), ([], 3, "2026-12-24"))
        file = (self.book / "app" / "calendar.json").read_text("utf-8")
        self.assertNotIn("elsewhere", file)
        self.ok("pub.cal_site", site=self.RR, apart=True, now=NOW)
        self.assertEqual(self.readers()[2], before[2])               # the shared schedule itself did not move
        self.ok("pub.cal_site", site=self.RR, apart=False, now=NOW)
        self.assertEqual(self.readers(), before)

    def test_a_site_apart_has_its_own_days_marks_and_run_out(self):
        self.ok("pub.cal_mark", chapters=[1], date="2026-12-19", now=NOW)
        self.ok("pub.cal_site", site=self.RR, apart=True, now=NOW)
        d = self.ok("pub.cal_set", site=self.RR, pattern={"days": [1], "per_day": 1, "time": "09:00"}, first=2, ahead=3, now=NOW)
        self.assertEqual((d["site"], d["first"], d["ahead"], d["reserve"], d["warn"]), (self.RR, 2, 3, 3, False))
        self.assertEqual([x["date"] for x in d["plan"]["slots"][:3]], ["2026-12-22", "2026-12-29", "2027-01-05"])
        self.assertEqual(d["plan"]["runs_out"], "2027-01-12")
        self.assertEqual([(x["key"], x["name"], x["reserve"]) for x in d["sites"]], [("", "WebNovel", 3), (self.RR, "Royal Road", 3)])
        self.assertEqual(self.cal()["pattern"], self.PAT)            # the shared one stayed
        d = self.ok("pub.cal_mark", chapters=[2], date="2026-12-20", site=self.RR, now=NOW)
        self.assertEqual((d["reserve"], d["warn"]), (2, True))
        self.assertEqual((self.cal()["reserve"], self.cal()["published"]), (3, 1))   # not out on WebNovel yet
        self.assertEqual(self.ok("release.state", now=NOW)["next"]["n"], 2)
        self.assertEqual(self.ok("release.state", now=NOW, site=self.RR)["next"]["n"], 3)
        from novelkit.features import workflow
        self.assertEqual(workflow._cal_published(self.book), {1: "2026-12-19", 2: "2026-12-20"})   # out somewhere
        nxt = workflow._next_release(app.Api._entry(self.api, self.B)["book"])
        self.assertIn(nxt["platform"], ("WebNovel", "Royal Road"))
        # the text kept is the one that went out first; marking it on the other site does not replace it
        kept = self.book / "app" / "published" / "0002.json"
        first = kept.read_bytes()
        p = self.book / "chapters" / "0002.md"
        p.write_text(p.read_text("utf-8") + "\nOne more line.\n", encoding="utf-8")
        self.ok("pub.cal_mark", chapters=[2], date="2026-12-21", now=NOW)
        self.assertEqual(kept.read_bytes(), first)
        self.assertEqual(self.cal()["reserve"], 2)
        # undo on one site leaves the other one alone
        self.ok("pub.cal_mark", chapters=[2], undo=True, now=NOW)
        self.assertEqual((self.cal()["reserve"], self.cal(self.RR)["reserve"]), (3, 2))
        self.ok("pub.cal_mark", chapters=[2], undo=True, site=self.RR, now=NOW)
        self.assertEqual(self.cal(self.RR)["reserve"], 3)
        self.assertEqual(workflow._cal_published(self.book), {1: "2026-12-19"})

    def test_breaks_for_all_or_one_site(self):
        self.ok("pub.cal_site", site=self.RR, apart=True, now=NOW)
        self.ok("release.break_add", start="2026-12-21", end="2026-12-22", now=NOW)
        d = self.ok("release.break_add", start="2026-12-23", end="2026-12-24", site=self.RR, only=True, now=NOW)
        self.assertEqual(d["plan"]["slots"][0]["date"], "2026-12-25")
        self.assertEqual(self.cal()["plan"]["slots"][0]["date"], "2026-12-23")
        self.assertEqual((len(self.cal()["breaks"]), len(d["breaks"])), (1, 2))
        self.assertNotEqual(self.ok("release.whatif", now=NOW)["runs_out"], self.ok("release.whatif", now=NOW, site=self.RR)["runs_out"])
        self.bad("release.break_add", start="2026-12-23", end="2026-12-24", site=self.WN, only=True, now=NOW)

    def test_every_site_apart_then_one_back(self):
        for s in (self.RR, self.WN):
            self.ok("pub.cal_site", site=s, apart=True, now=NOW)
        d = self.cal()
        self.assertEqual((d["site"], [x["key"] for x in d["sites"]]), (self.WN, [self.WN, self.RR]))
        self.assertEqual(self.ok("release.state", now=NOW)["site"], self.WN)
        self.ok("pub.cal_mark", chapters=[1], site=self.WN, now=NOW)
        d = self.ok("pub.cal_site", site=self.WN, apart=False, now=NOW)
        self.assertEqual((d["site"], d["published"]), ("", 1))       # the shared schedule is WebNovel's again
        store.write(store.book_file(app.Api._entry(self.api, self.B)["book"], "publish"), {"links": []})
        d = self.cal(self.RR)                                        # the links are gone: only the shared schedule is left
        self.assertEqual((d["site"], d["sites"], d["links"]), ("", [], []))

    def test_wrong_input_and_damaged_data(self):
        self.bad("pub.cal_site", site="nope", apart=True)
        self.bad("pub.cal_set", site=self.RR, pattern=self.PAT)      # not set apart
        self.bad("pub.cal_mark", chapters=[1], site=self.RR)
        self.ok("pub.cal_site", site=self.RR, apart=True, now=NOW)
        for kw in ({"first": 0}, {"ahead": -1}, {"first": "x"}, {"pattern": {"days": []}}):
            self.bad("pub.cal_set", site=self.RR, **kw)
        d = self.ok("pub.cal_set", site=self.RR, first=50, now=NOW)
        self.assertEqual((d["reserve"], "Chapter 50" in d["empty"]), (0, True))
        self.assertEqual(self.cal(self.RR, n=0)["reserve"], 0)
        f = store.book_file(app.Api._entry(self.api, self.B)["book"], "calendar")
        store.write(f, {"pattern": self.PAT, "elsewhere": ["x", None, "2"], "published": {"2": "2026-12-01"}, "breaks": [{"from": 1}],
                        "sites": {self.RR: {"on": True, "first": "a", "ahead": [], "pattern": {"days": "x"}, "published": 5}, "x": 1, self.WN: None}})
        d = self.cal(self.RR)
        self.assertEqual((d["first"], d["ahead"], d["pattern"], d["reserve"]), (1, 0, None, 4))
        self.ok("pub.cal_mark", chapters=[2], undo=True, now=NOW)
        self.ok("pub.cal_mark", chapters=[3], site=self.RR, now=NOW)


# ---------------------------------------------------------------------------------------------- launch planner (F25)
class Launch(Base):
    def plan(self, **kw):
        kw = {"date": "2027-01-20", "sites": ["royalroad"], "day_one": 6, "per_week": 7, "now": NOW, **kw}
        return self.ok("outreach.launch_set", **kw)

    def test_the_list_and_its_numbers(self):
        d = self.ok("outreach.launch", now=NOW)
        self.assertEqual((d["rows"], d["date"], d["late"]), ([], "", 0))
        d = self.plan()
        rows = {r["id"]: r for r in d["rows"]}
        self.assertEqual(rows["go:royalroad"], {"id": "go:royalroad", "date": "2027-01-20", "text": "Publish chapters 1 to 6 on Royal Road",
                                                "done": False, "own": False, "moved": False, "late": False, "days": 0})
        self.assertEqual((rows["week:royalroad"]["days"], rows["month:royalroad"]["days"]), (7, 30))
        self.assertTrue(all(-30 <= r["days"] <= 30 for r in d["rows"]))
        self.assertEqual((d["need"], d["written"], d["days_left"]), (36, 4, 30))   # 6 + 30 days at 7 a week
        self.assertEqual(d["write"], {"missing": 32, "per_week": 8})
        self.assertIn("36", rows["reserve"]["text"])
        self.assertNotIn("go:webnovel", rows)
        self.assertEqual(d["hints"]["day_one"][0]["value"], 6)
        self.assertNotIn("month:webnovel", d["hints"])
        d = self.plan(day_one=0, per_week=0, sites=["webnovel"], other="My blog")
        self.assertEqual((d["need"], d["write"]), (None, None))
        self.assertEqual([r["id"] for r in d["rows"] if r["id"].startswith("go:")], ["go:webnovel", "go:other"])
        self.assertIn("My blog", next(r["text"] for r in d["rows"] if r["id"] == "go:other"))

    def test_enough_chapters_is_never_late(self):
        def reserve():
            d = self.plan(date="2026-12-24", day_one=1, per_week=1)
            return d["need"], next(r["late"] for r in d["rows"] if r["id"] == "reserve")
        self.assertEqual(reserve(), (6, True))                       # 4 written, its day is past
        for c in (5, 6):
            (self.book / "chapters" / f"{c:04d}.md").write_text("---\ntitle: x\n---\nWords here.\n", encoding="utf-8")
        self.assertEqual(reserve(), (6, False))

    def test_every_number_stands_in_the_report(self):
        d = self.ok("outreach.launch", now=NOW)
        rep = publishing._report(mock.Mock(root=ROOT))
        self.assertEqual(sum(map(len, d["hints"].values())), len(outreach.HINTS))
        for hs in d["hints"].values():
            for h in hs:
                self.assertEqual(h["from"], publishing.REPORT_REL)
                self.assertTrue((ROOT / h["from"]).is_file())
                for num in re.findall(r"\d[\d,.]*\d|\d", h["text"]):
                    self.assertTrue(num in rep["text"] or num in "6", num)
        old = publishing.REPORT_REL
        try:
            publishing.REPORT_REL = "reports/not-there.md"
            self.assertEqual(self.ok("outreach.launch", now=NOW)["hints"], {})   # no source, no number
        finally:
            publishing.REPORT_REL = old

    def test_ticks_dates_words_and_own_steps(self):
        self.plan()
        self.ok("outreach.launch_item", id="cover", done=True, now=NOW)
        self.ok("outreach.launch_item", id="blurb", date="2027-01-02", text="Blurb  with <b>", now=NOW)
        d = self.ok("outreach.launch_add", text="Ask Ben", date="2027-01-05", now=NOW)
        own = next(r for r in d["rows"] if r["own"])
        d = self.plan(date="2027-02-20")                             # moving the launch keeps his own dates
        rows = {r["id"]: r for r in d["rows"]}
        self.assertEqual((rows["cover"]["done"], rows["cover"]["date"]), (True, "2027-01-27"))
        self.assertEqual((rows["blurb"]["date"], rows["blurb"]["text"]), ("2027-01-02", "Blurb with <b>"))
        self.assertEqual(rows[own["id"]]["date"], "2027-01-05")
        self.assertEqual([r["date"] for r in d["rows"]], sorted(r["date"] for r in d["rows"]))
        d = self.ok("outreach.launch_item", id="blurb", date="", text="", now=NOW)
        self.assertEqual(next(r for r in d["rows"] if r["id"] == "blurb")["date"], "2027-01-31")
        self.ok("outreach.launch_remove", id=own["id"], now=NOW)
        d = self.ok("outreach.launch_remove", id="tags", now=NOW)
        self.assertEqual((d["hidden"], {"tags", own["id"]} & {r["id"] for r in d["rows"]}), (1, set()))
        d = self.ok("outreach.launch_remove", back=True, now=NOW)
        self.assertIn("tags", {r["id"] for r in d["rows"]})
        self.assertEqual(self.ok("outreach.launch_clear", now=NOW)["rows"], [])

    def test_late_steps_are_on_today(self):
        from novelkit.features import workflow
        b = app.Api._entry(self.api, self.B)["book"]
        story = app.Api._entry(self.api, self.B)["story"]
        needs = lambda: [x for x in workflow.book_today(b, story, [])["needs"] if x["kind"] == "launch"]
        self.assertEqual(needs(), [])
        self.plan(date="2020-01-20")
        late = needs()
        self.assertEqual((late[0]["view"], late[0]["count"]), ("Calendar", len(outreach.STEPS)))
        for r in self.ok("outreach.launch")["rows"]:
            self.ok("outreach.launch_item", id=r["id"], done=True)
        self.assertEqual(needs(), [])

    def test_wrong_input_and_damaged_plan(self):
        for kw in ({"date": ""}, {"date": "soon"}, {"sites": []}, {"sites": ["x"]}, {"sites": "royalroad"}, {"day_one": -1}, {"per_week": 141},
                   {"day_one": "a"}, {"other": "x" * 61}):
            self.bad("outreach.launch_set", **{"date": "2027-01-20", "sites": ["royalroad"], **kw})
        self.bad("outreach.launch_item", id="cover", done=True)      # no plan yet
        self.plan()
        self.bad("outreach.launch_item", id="nope", done=True)
        self.bad("outreach.launch_item", id="cover", date="2027-13-01")
        self.bad("outreach.launch_remove", id="nope")
        self.bad("outreach.launch_add", text=" ", date="2027-01-01")
        self.bad("outreach.launch_add", text="x", date="")
        f = store.book_file(app.Api._entry(self.api, self.B)["book"], "launch")
        for bad in ([], {"date": 5}, {"date": "2027-01-20", "sites": 1, "items": [1], "day_one": "x"},
                    {"date": "2027-01-20", "sites": ["x"], "items": {"cover": 1, "own1": {"own": True, "date": "x"}}, "per_week": 10**9}):
            store.write(f, bad)
            self.ok("outreach.launch", now=NOW)
        e = self.empty_book()
        self.assertEqual(self.ok("outreach.launch", book=e, now=NOW)["written"], 0)


# ------------------------------------------------------------------------------------------------- sound files (F24)
STANDIN = r"""
import json, sys, time
from pathlib import Path
d = Path(sys.argv[1]); job = json.loads((d / "job.json").read_text("utf-8")); mode = sys.argv[2]
def say(**k): print(json.dumps(k)); sys.stdout.flush()
if job["mode"] == "voices":
    say(t="voices", m4a=True, voices=[] if mode == "none" else [{"engine": "winrt", "id": "v1", "name": "Test voice", "lang": "en-US"}]); sys.exit()
for k, it in enumerate(job["items"]):
    if mode == "break" and k: print("At line:1 something broke"); sys.exit(1)
    for i, p in enumerate(it["parts"]):
        say(t="part", id=it["id"], done=i + 1, of=len(it["parts"]))
        if mode == "slow" and k: time.sleep(60)
    (d / (it["id"] + ".m4a")).write_bytes(json.dumps([job["voice"], job["rate"], it["parts"]]).encode())
    say(t="file", id=it["id"], ext="m4a", seconds=2.5)
say(t="end")
"""


class Sound(Base):
    mode = "ok"

    def setUp(self):
        super().setUp()
        (self.tmp / "standin.py").write_text(STANDIN, encoding="utf-8")
        self.cmds = []

        def cmd(folder):
            self.cmds.append([sys.executable, str(self.tmp / "standin.py"), str(folder), self.mode])
            return self.cmds[-1]
        self.sound = outreach._Sound()
        for p in (mock.patch.object(outreach, "_voice_cmd", cmd), mock.patch.object(outreach, "SOUND", self.sound)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.sound.shutdown)
        self.out = self.tmp / "sound"

    def go(self, chapters=(1, 2), **kw):
        kw = {"voice": "v1", "folder": str(self.out), **kw}
        return self.api.x("outreach.sound_start", {"book": self.B, "chapters": list(chapters), **kw})

    def end(self, want, secs=60):
        t = time.time() + secs
        while self.ok("outreach.sound_state", book=None)["state"] == "running" and time.time() < t:
            time.sleep(0.05)
        self.sound.thread.join(30)
        d = self.ok("outreach.sound_state", book=None)
        self.assertEqual(d["state"], want, d)
        for c in self.cmds:
            self.assertFalse(Path(c[2]).exists())                    # the temporary folder with the text is gone
        return d

    def ok(self, name, book="", **kw):
        return super().ok(name, **kw) if book is not None else self.api.x(name, {})

    def test_one_file_per_chapter_from_the_text(self):
        (self.book / "chapters" / "0002.md").write_text("---\ntitle: Two\n---\nShe said *no* & \u201cleft\u201d.\n\n* * *\n\n" + "Word one. " * 400 + "\n",
                                                        encoding="utf-8")
        v = self.api.x("outreach.sound_voices", {})
        self.assertEqual((v["voices"][0]["name"], v["m4a"], v["empty"]), ("Test voice", True, ""))
        self.go(rate=1.1)
        d = self.end("done")
        self.assertEqual([(f["ch"], f["seconds"]) for f in d["files"]], [(1, 2.5), (2, 2.5)])
        self.assertEqual(sorted(p.name for p in self.out.iterdir()), sorted(f["name"] for f in d["files"]))
        voice, rate, parts = json.loads((self.out / d["files"][1]["name"]).read_text("utf-8"))
        self.assertEqual((voice, rate, parts[:4]), ("v1", 1.1, ["Chapter 2: Two", None, "She said no & \u201cleft\u201d.", None]))
        self.assertTrue(all(len(x) <= outreach.MAX_PART for x in parts if x))
        self.assertEqual(" ".join(parts[4:]), ("Word one. " * 400).strip())
        self.assertFalse([c for c in self.cmds if "She said" in " ".join(c)])    # never on the command line
        self.go([1])
        again = self.end("done")["files"][0]["name"]
        self.assertNotEqual(again, d["files"][0]["name"])            # an earlier file is never replaced

    def test_stop_one_at_a_time_and_no_half_file(self):
        self.mode = "slow"
        self.api.x("outreach.sound_voices", {})
        self.assertEqual(self.go()["state"], "running")
        self.assertIn("already", self.go()["error"])
        t = time.time() + 60
        while not self.sound.state["done"] and time.time() < t:
            time.sleep(0.05)
        child = self.sound.proc
        self.assertEqual(self.api.x("outreach.sound_stop", {})["state"], "stopped")
        child.wait(20)
        d = self.end("stopped")
        self.assertEqual((d["done"], len(list(self.out.iterdir()))), (1, 1))
        self.assertEqual(self.api.x("outreach.sound_stop", {})["state"], "stopped")   # again does nothing

    def test_closing_the_app_ends_the_child(self):
        self.mode = "slow"
        self.go()
        child = self.sound.proc
        self.sound.shutdown()
        self.assertIsNotNone(child.wait(20))
        self.end("stopped")

    def test_a_child_that_breaks_says_so(self):
        self.mode = "break"
        self.go()
        d = self.end("error")
        self.assertIn("something broke", d["error"])
        self.assertEqual(d["done"], 1)

    def test_wrong_input_and_no_voice(self):
        for kw in ({"chapters": []}, {"chapters": [99]}, {"voice": "v2"}, {"rate": 5}, {"rate": "x"}, {"folder": str(self.book)}, {"n": 0}):
            self.assertIn("error", self.go(**{"chapters": [1], **kw}), kw)
        (self.book / "chapters" / "0001.md").write_text("---\ntitle: x\n---\n\n", encoding="utf-8")
        self.assertIn("no text", self.go([1])["error"])
        self.mode, self.sound.voices = "none", None
        self.assertIn("No voice", self.api.x("outreach.sound_voices", {})["empty"])
        self.assertIn("No voice", self.go([2])["error"])
        self.assertFalse(self.out.exists())


@unittest.skipUnless(sys.platform == "win32", "Windows voices")
class RealVoice(unittest.TestCase):
    def test_a_real_sentence_becomes_a_file(self):
        """The real child, into a temporary folder. Nothing is played: the voice writes to a file only."""
        s = outreach._Sound()
        v = s.list()
        if not v["voices"]:
            self.skipTest("no voice on this PC")
        tmp = Path(tempfile.mkdtemp(prefix="feat-voice-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        self.addCleanup(s.shutdown)
        s.start("b", "b", [{"id": "1", "parts": ["The caf\u00e9 door closed.", None, "She waited."]}], {"1": "one"}, tmp, v["voices"][0], 1.0, v["m4a"])
        s.thread.join(120)
        self.assertEqual((s.state["state"], s.state["error"]), ("done", ""))
        f = s.state["files"][0]
        data = (tmp / f["name"]).read_bytes()
        self.assertTrue(1.5 < f["seconds"] < 15, f)
        self.assertGreater(len(data), 5000)
        self.assertEqual(data[4:8] if v["m4a"] else data[:4], b"ftyp" if v["m4a"] else b"RIFF")


if __name__ == "__main__":
    unittest.main()
