"""Batch H1 (safe revision and close reading): what a revision breaks, facts that disagree, the spelling list, the scene
list and the reader's second pane. Everything runs on temp copies of the demo book."""
from __future__ import annotations

import json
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
import _books_guard  # noqa: E402
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.features import revise, store  # noqa: E402

PAGE = HERE.parent / "novelkit" / "page"


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-revise-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.listed = [self.book]
        self.patch = mock.patch.object(app, "list_books", side_effect=lambda *a, **k: list(self.listed))
        self.patch.start()
        self.api = app.Api(dry_scrape=True)
        self.p = str(self.book)

    def tearDown(self):
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [])

    def x(self, name, path=None, **args):
        return self.api.x(name, {"book": path or self.p, **args})

    def ok(self, name, path=None, **args):
        r = self.x(name, path, **args)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, name, **args):
        r = self.x(name, **args)
        self.assertIn("error", r, r)
        self.assertNotIn("Traceback", r["error"])
        return r["error"]

    def write(self, rel, text):
        p = self.book / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        self.api = app.Api(dry_scrape=True)
        return p

    def empty_book(self):
        other = self.books / "empty"
        other.mkdir(exist_ok=True)
        (other / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.listed.append(other)
        return str(other)

    def files(self):
        """Every canon, fact, plan and chapter file, to prove that nothing in them changed."""
        return {p.relative_to(self.book).as_posix(): p.read_bytes() for d in ("canon", "facts", "chapters", "outline")
                for p in (self.book / d).rglob("*") if p.is_file()}


class Rests(Base):
    def setUp(self):
        super().setUp()
        plan = self.book / "outline" / "plan.yaml"
        self.write("outline/plan.yaml", plan.read_text(encoding="utf-8") +
                   "6:\n  turn: The sword comes back\n  rests_on: [{ch: 2, quote: return your sword one day}]\n")
        ch4 = self.book / "chapters" / "0004.md"
        self.write("chapters/0004.md", ch4.read_text(encoding="utf-8") +
                   "\n\n“I will return your  sword one day,” he had said.\n")
        self.body = self.ok("edit.chapter_open", n=2)["body"]
        self.r = self.ok("revise.rests", n=2)

    def item(self, kind, part=""):
        got = [x for x in self.r["items"] if x["kind"] == kind and part in x["text"]]
        self.assertTrue(got, (kind, part, self.r["items"]))
        return got[0]

    def state(self, body, it):
        return self.ok("revise.check", n=2, body=body, token=self.r["token"])["states"][it["key"]]

    def test_every_piece_taken_from_the_chapter_is_listed(self):
        kinds = {x["kind"] for x in self.r["items"]}
        self.assertEqual(kinds, {"quote", "change", "secret", "thread"}, self.r["items"])
        self.assertTrue(self.r["ingested"])
        self.assertIn("spirit stones: 10 → 5", self.item("change", "spirit stones")["text"])
        self.assertEqual(self.item("quote")["found"], "exact")

    def test_a_quote_is_matched_word_for_word(self):
        q = self.item("quote")
        self.assertEqual(self.state(self.body, q)["state"], "here")
        self.assertEqual(self.state(self.body.replace("“", '"').replace("one day", "one  day"), q)["state"], "here")
        self.assertEqual(self.state(self.body.replace("your sword", "the sword"), q)["state"], "gone")
        self.assertEqual(self.state("", q)["state"], "gone")
        at = self.state("🌿🌿 New first line.\n\n" + self.body, q)["at"]
        text = ("🌿🌿 New first line.\n\n" + self.body).encode("utf-16-le")[at * 2:].decode("utf-16-le")
        self.assertIn("return your sword", text.split("\n")[0])

    def test_a_guess_says_what_changed(self):
        it = self.item("change", "spirit stones")
        self.assertEqual(it["found"], "guess")
        self.assertEqual(self.state(self.body, it)["state"], "here")
        self.assertEqual(self.state("Nothing of the sort happened on the road.", it)["state"], "gone")

    def test_a_changed_number_is_noticed(self):
        self.write("facts/0002.yaml", (self.book / "facts/0002.yaml").read_text(encoding="utf-8")
                   .replace("changes:", "facts:\n  - {id: azure-peak, text: The stair up the mountain has 99 steps}\nchanges:", 1))
        p = self.book / "chapters" / "0002.md"
        self.write("chapters/0002.md", p.read_text(encoding="utf-8") + "\nThe stair up the mountain had 99 steps, all worn.\n")
        self.r = self.ok("revise.rests", n=2)
        body = self.ok("edit.chapter_open", n=2)["body"]
        it = self.item("fact", "99 steps")
        self.assertEqual(self.state(body, it)["state"], "here")
        got = self.state(body.replace("99", "108"), it)
        self.assertEqual((got["state"], got["lost"]), ("changed", ["99"]))

    def test_later_chapters(self):
        q = self.item("quote")
        self.assertEqual([(x["ch"], x["written"]) for x in q["later"]], [(6, False)])
        rep = self.ok("revise.repeats", n=2, token=self.r["token"])["chapters"]
        self.assertEqual(rep, {q["key"]: [4]})
        oath = next(x for x in self.r["items"] if x["kind"] == "thread")
        self.assertTrue(all(x["ch"] > 2 and x["why"] for x in oath["later"]))
        secret = self.item("secret")
        self.assertIn(3, [x["ch"] for x in secret["later"]])

    def test_after_a_save_the_old_text_still_counts(self):
        """The facts were taken from the text before the edit, so reopening the editor must still show what was lost."""
        o = self.ok("edit.chapter_open", n=2)
        new = o["body"].replace("I will return your sword one day", "Keep the sword")
        self.assertTrue(self.ok("edit.chapter_save", n=2, body=new, stamp=o["stamp"])["changed_since_ingest"])
        self.r = self.ok("revise.rests", n=2)
        self.assertTrue(self.r["older"])
        self.assertEqual(self.state(new, self.item("quote"))["state"], "gone")

    def test_adding_to_revision(self):
        before = self.files()
        r = self.ok("revise.to_revision", rows=[{"ch": 3, "reason": "The oath changed"}, {"ch": 4, "reason": "Says it again"},
                                                {"ch": 6, "reason": "Only planned"}])
        self.assertEqual((r["added"], r["already"], r["skipped"]), (2, 0, [6]))
        self.assertEqual(self.ok("revise.to_revision", rows=[{"ch": 3, "reason": "Again"}])["already"], 1)
        items = self.ok("canon.revision")["items"]
        self.assertEqual([(x["ch"], x["reason"]) for x in items], [(3, "The oath changed; Again"), (4, "Says it again")])
        self.assertEqual(self.files(), before)

    def test_bad_input(self):
        self.bad("revise.rests", n=99)
        self.bad("revise.rests", n="two")
        self.bad("revise.check", n=2, body=5)
        self.bad("revise.to_revision", rows=[])
        self.bad("revise.to_revision", rows=[{"ch": 3, "reason": " "}])
        self.bad("revise.to_revision", rows="3")
        self.bad("revise.look", values=3)
        r = self.ok("revise.check", n=2, body=self.body, token="gone")   # the server forgot it: worked out again
        self.assertNotEqual(r["token"], "gone")
        self.assertTrue(r["states"])

    def test_a_chapter_without_facts(self):
        self.write("chapters/0005.md", "---\ntitle: New\n---\nWords.\n")
        r = self.ok("revise.rests", n=5)
        self.assertEqual((r["ingested"], r["items"]), (False, []))
        self.bad("revise.rests", path=self.empty_book(), n=1)

    def test_the_choice_is_remembered(self):
        self.assertTrue(self.api.x("revise.look", {})["look"]["rests"])
        self.api.x("revise.look", {"values": {"rests": False, "pane": "nope", "step": 9}})
        got = self.api.x("revise.look", {})["look"]
        self.assertEqual(got, {"rests": False, "open": False, "pane": "plan", "step": 2})


class Clash(Base):
    """Facts that disagree: found by rules, over facts and card text."""

    def facts(self, eid, *texts, extra=""):
        """Record one fact per chapter from chapter 4 on; None leaves a chapter without one."""
        for k, t in enumerate(texts):
            n = 4 + k
            self.write(f"chapters/{n:04d}.md", f"---\ntitle: T{n}\n---\nWords here.\n")
            self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\ntitle: T{n}\nday: {20 + n}\npresent: [lin-feng]\nsummary: x\n"
                       + (f"facts:\n  - {{id: {eid}, text: {json.dumps(t)}}}\n" if t else "") + (extra if k == 1 else ""))
        return self.ok("revise.clashes")

    def test_a_card_and_a_fact(self):
        d = self.facts("azure-peak", "There are 108 steps to the main hall")
        self.assertEqual(d["total"], 1, d["rows"])
        x = d["rows"][0]
        self.assertEqual((x["a"]["ch"], x["b"]["ch"], x["b"]["written"], x["name"]), (0, 4, True, "Azure Peak"))
        self.assertIn("99 steps", x["a"]["text"])
        self.assertEqual(x["why"], "99 steps or 108 steps")

    def test_pairs_that_clash(self):
        for eid, a, b, kind in (
                ("lin-feng", "Has grey eyes", "His eyes are brown", "colour"),
                ("lin-feng", "Brown-eyed and thin", "Blue eyes, sunburnt", "colour"),
                ("lin-feng", "A scar on the left hand", "The scar across his right hand itches", "side"),
                ("lin-feng", "Left-handed", "A right-handed swordsman", "hand"),
                ("mei-ling", "Is seventeen years old", "Fifteen years old", "age"),
                ("mei-ling", "17 years old", "A 25-year-old healer", "age"),
                ("mei-ling", "Has three brothers", "Has two brothers", "count"),
                ("lin-village", "Lies north of the river", "South of the river, on dry ground", "direction"),
                ("mei-ling", "Cannot swim", "Swims well", "not"),
                ("mei-ling", "Has no sister", "Her sister works the mill", "not")):
            with self.subTest(a=a, b=b):
                d = self.facts(eid, a, b)
                self.assertEqual([x["kind"] for x in d["rows"]], [kind], d["rows"])
                self.assertEqual((d["rows"][0]["a"]["text"], d["rows"][0]["b"]["text"]), (a, b))
                self.assertTrue(d["rows"][0]["why"])

    def test_innocent_pairs(self):
        for eid, a, b in (
                ("lin-feng", "A left hand scar", "A right hand ring"),
                ("lin-feng", "Grey eyes", "Tired, gray eyes"),
                ("lin-feng", "Grey eyes", "Met a woman with brown eyes"),
                ("lin-feng", "Brown eyes", "Mei Ling's grey eyes unsettle him"),
                ("lin-feng", "One blue eye and one brown eye", "Brown eyes"),
                ("lin-feng", "His left eye is blue", "His right eye is brown"),
                ("lin-feng", "Has black hair", "His hair is now white"),
                ("lin-feng", "Wears a red robe", "Wears a blue robe"),
                ("lin-feng", "Has 30 silver coins", "Has 5 silver coins"),
                ("lin-feng", "Has three sons", "Killed two men"),
                ("lin-feng", "About 40 years old", "38 years old"),
                ("lin-feng", "Cannot swim", "Learned to swim in the lake"),
                ("lin-feng", "Never lies", "Sleeps lightly"),
                ("lin-village", "The north gate is shut", "The south gate stands open"),
                ("lin-village", "Twelve stone wells", "Two wooden wells"),
                ("lin-village", "Holds 412 people", "Holds 412 people")):
            with self.subTest(a=a, b=b):
                self.assertEqual(self.facts(eid, a, b)["rows"], [])

    def test_a_recorded_change_explains_it(self):
        change = "changes:\n  - {id: lin-feng, field: eyes, value: gold, note: the pendant changed them}\n"
        self.assertEqual(self.facts("lin-feng", "Has grey eyes", "His eyes are red", extra=change)["rows"], [])
        self.assertEqual(self.facts("lin-feng", "Has grey eyes", "His eyes are red")["total"], 1)

    def test_what_someone_says_aloud_is_not_a_fact(self):
        p = self.book / "canon/places/azure-peak.md"
        self.write("canon/places/azure-peak.md", p.read_text(encoding="utf-8") + '\n"There are 12 steps to the main hall," he lies.\n')
        self.assertEqual(self.ok("revise.clashes")["rows"], [])

    def test_judging(self):
        key = self.facts("azure-peak", "There are 108 steps to the main hall")["rows"][0]["key"]
        before = self.files()
        self.ok("revise.clash_set", key=key, reason="Two stairs")
        d = self.ok("revise.clashes")
        self.assertEqual((d["total"], d["judged_total"], d["judged"][0]["reason"]), (0, 1, "Two stairs"))
        self.api = app.Api(dry_scrape=True)   # it stays judged after a restart
        self.assertEqual(self.ok("revise.clashes")["total"], 0)
        self.ok("revise.clash_set", key=key, judged=False)
        self.assertEqual(self.ok("revise.clashes")["total"], 1)
        self.ok("revise.clash_set", key=key)  # the reason is optional
        self.assertEqual(self.files(), before)
        self.bad("revise.clash_set", key="nope")
        self.bad("revise.clash_set", key=key, judged="yes")
        self.bad("revise.clash_set", key=key, reason="x" * 201)

    def test_the_list_is_capped_and_empty_safe(self):
        lines = "".join(f"  - {{id: azure-peak, text: Hall number {k} has {200 + k} steps}}\n" for k in range(18))
        self.write("facts/0004.yaml", "chapter: 4\ntitle: T\nfacts:\n" + lines)
        d = self.ok("revise.clashes")
        self.assertEqual(len(d["rows"]), 100)
        self.assertGreater(d["total"], 100)
        self.assertEqual(self.ok("revise.clashes", path=self.empty_book())["rows"], [])


class Spelling(Base):
    """The novel's own word list, and what comes close to a listed word."""

    def text(self, n, body):
        self.write(f"chapters/{n:04d}.md", f"---\ntitle: T{n}\n---\n{body}\n")

    def rows(self, **k):
        return {r["found"]: r["word"] for r in self.ok("revise.spelling", seconds=30, **k)["rows"]}

    def test_an_empty_list_marks_nothing(self):
        self.text(5, "Lin Fang walked on.")
        d = self.ok("revise.spelling")
        self.assertEqual((d["words"], d["rows"]), ([], []))
        self.assertFalse((self.book / "app" / "spelling.json").exists())

    def test_the_cards_fill_it(self):
        p = self.book / "canon/places/azure-peak.md"
        self.write("canon/places/azure-peak.md", p.read_text(encoding="utf-8") + "\nBuilt by the Cloudgate Sect. Nobody goes there.\n")
        before = self.files()
        self.assertGreater(self.ok("revise.spelling_seed")["added"], 5)
        words = self.ok("revise.spelling")["words"]
        for w in ("Lin Feng", "Mei Ling", "Azure Peak", "Cloudgate Sect"):
            self.assertIn(w, words)
        for w in ("Nobody", "Built", "the old beggar", "Forty"):
            self.assertNotIn(w, words)
        self.assertEqual(self.ok("revise.spelling_seed")["added"], 0)
        self.assertEqual(self.files(), before)

    def test_near_misses(self):
        self.ok("revise.spelling_set", add=["Lin Feng", "Mei Ling", "Bartholomew", "dantian"])
        self.text(5, "🌿 Lin Fang met Mai Ling. “Bartolomew’s here,” said Feng Lin.\n\nHis dantain ached. Lin Feng laughed.\n\nA loss. Loss is loss.")
        self.assertEqual(self.rows(), {"Lin Fang": "Lin Feng", "Mai Ling": "Mei Ling", "Bartolomew": "Bartholomew",
                                       "Feng Lin": "Lin Feng", "dantain": "dantian"})
        d = self.ok("revise.spelling", seconds=30)
        r = next(x for x in d["rows"] if x["found"] == "Lin Fang")
        at = r["places"][0]
        body = "🌿 Lin Fang met Mai Ling.".encode("utf-16-le")
        self.assertEqual(body[at["s"] * 2:at["e"] * 2].decode("utf-16-le"), "Lin Fang")
        self.assertEqual((r["count"], r["chapters"], at["ch"]), (1, 1, 5))

    def test_real_listed_words_and_ordinary_words_are_left_alone(self):
        self.ok("revise.spelling_set", add=["Lin Feng", "Fang Rui", "Joss", "Stone"])
        self.text(5, "Fang Rui saw Lin Feng. Lin Fang is not marked, Fang being a listed name. The boss came. Boss, he said. "
                     "Joss's hand, the Stones.")
        self.assertEqual(self.rows(), {})

    def test_right_too(self):
        self.ok("revise.spelling_set", add=["Lin Feng"])
        self.text(5, "Lin Fang waved.")
        self.assertIn("Lin Fang", self.rows())
        self.ok("revise.spelling_set", add=["Lin Fang"])
        self.assertEqual(self.rows(), {})
        self.assertEqual(self.ok("revise.spelling_set", remove=["Lin Fang"])["removed"], 1)
        self.assertIn("Lin Fang", self.rows())

    def test_the_slider(self):
        self.ok("revise.spelling_set", add=["Lin Feng", "Mei Ling"])
        self.text(5, "Lin Fang waved.")
        self.assertEqual(self.rows(upto=4), {})
        self.assertEqual(self.rows(upto=0), {})
        d = self.ok("revise.spelling", upto=2)   # Mei Ling first appears in chapter 3
        self.assertEqual((d["words"], d["hidden"]), (["Lin Feng"], 1))

    def test_the_writing_check_leaves_listed_words_alone(self):
        from novelkit import audit
        from novelkit.book import Book
        limits = audit.load_settings(Book(self.book))
        text = "Thorne came in. Thorne sat down. " + "He whispered to the wind. " * 30
        count = lambda code: next(f.value for f in audit.check_text(  # noqa: E731
            audit.Text(text), audit.load_settings(Book(self.book)), names=set(), previous=[]) if f.code == code)
        self.assertEqual(count("default-names"), 2)
        self.ok("revise.spelling_set", add=["Captain Thorne", "Silver Whisper"])
        now = audit.load_settings(Book(self.book))
        self.assertEqual(count("default-names"), 0)
        self.assertNotIn("whisper", now["allow"])
        self.assertEqual({k: v for k, v in now.items() if k != "allow"}, {k: v for k, v in limits.items() if k != "allow"})
        (self.book / "app" / "spelling.json").write_text("{broken", encoding="utf-8")
        self.assertEqual(audit.load_settings(Book(self.book))["allow"], limits["allow"])

    def test_bad_input(self):
        self.bad("revise.spelling_set", add="Lin")
        self.bad("revise.spelling_set", add=[""])
        self.bad("revise.spelling_set", add=["123"])
        self.bad("revise.spelling_set", add=["x" * 81])
        self.bad("revise.spelling", upto="soon")
        e = self.empty_book()
        self.assertEqual(self.ok("revise.spelling_seed", path=e)["count"], 0)
        self.assertEqual(self.ok("revise.spelling", path=e)["rows"], [])


class Scenes(Base):
    def test_cut_at_the_breaks(self):
        self.write("chapters/0005.md", "---\ntitle: T\n---\n🌿 Lin Feng climbed Azure Peak alone.\n\n***\n\nMei Ling and Lin Feng waited "
                   "in Lin Village. Lin Village was quiet.\n\n* * *\n\n---\n\nNobody came.\n\n#\n\nOld Wu slept.\n\n***\n")
        d = self.ok("revise.scenes", seconds=30)
        self.assertEqual(d["missing"], 0)
        s = [x for x in d["scenes"] if x["ch"] == 5]
        self.assertEqual([(x["i"], x["of"]) for x in s], [(1, 4), (2, 4), (3, 4), (4, 4)])
        self.assertEqual([sorted(x["people"]) for x in s], [["lin-feng"], ["lin-feng", "mei-ling"], [], ["old-wu"]])
        self.assertEqual([(x["place"], x["place_sure"]) for x in s],
                         [("azure-peak", False), ("lin-village", False), (None, False), (None, False)])
        self.assertEqual(s[2]["first"], "Nobody came.")
        self.assertEqual(s[2]["words"], 2)
        body = self.ok("reading.open", n=5)["body"].encode("utf-16-le")
        for x in s:
            self.assertTrue(body[x["s"] * 2:].decode("utf-16-le").startswith(x["first"][:12]), x)

    def test_one_scene_uses_the_facts(self):
        d = self.ok("revise.scenes", seconds=30)
        s = next(x for x in d["scenes"] if x["ch"] == 3)
        self.assertEqual((s["of"], s["place"], s["place_sure"], s["pov"], s["pov_sure"]), (1, "azure-peak", True, "lin-feng", True))
        self.assertEqual(d["names"]["azure-peak"], "Azure Peak")
        self.assertIn("mei-ling", s["people"])

    def test_the_slider_and_an_empty_book(self):
        self.assertEqual({x["ch"] for x in self.ok("revise.scenes", upto=2, seconds=30)["scenes"]}, {1, 2})
        self.assertEqual(self.ok("revise.scenes", upto=0)["scenes"], [])
        self.assertEqual(self.ok("revise.scenes", path=self.empty_book())["scenes"], [])
        self.bad("revise.scenes", upto="soon")

    def test_the_exporters_marks_and_the_checks_marks_both_count(self):
        body = "One.\n\n___\n\nTwo.\n\n◇\n\nThree.\n\n~~~\n\nFour."
        self.assertEqual([body[s:e].strip() for s, e in revise.scene_spans(body)], ["One.", "Two.", "Three.", "Four."])


class Pane(Base):
    """The second pane beside the chapter being read. Nothing in it may come from a later chapter."""

    def test_a_sheet_stands_as_the_chapter_begins(self):
        d = self.ok("revise.pane", n=2, what="sheet")
        names = {x["id"] for x in d["options"]}
        self.assertIn("lin-feng", names)
        self.assertNotIn("mei-ling", names)   # first seen in chapter 3
        self.assertEqual(d["ref"], "lin-feng")
        self.assertNotIn("mei-ling", self.ok("revise.pane", n=2, what="sheet", ref="mei-ling")["ref"])
        status = lambda n: self.ok("revise.pane", n=n, what="sheet", ref="old-wu")["card"]["fields"].get("status")  # noqa: E731
        self.assertNotEqual(status(3), "dead")
        self.assertEqual(status(4), "dead")
        for f in self.ok("revise.pane", n=2, what="sheet", ref="lin-feng")["card"]["facts"]:
            self.assertLess(f["ch"], 2)

    def test_parts_marked_as_spoilers_stay_apart(self):
        p = self.book / "canon/characters/lin-feng.md"
        self.write("canon/characters/lin-feng.md", p.read_text(encoding="utf-8")
                   + "\n## Notes (SPOILER)\nThe hidden end.\n### More\nStill hidden.\n## Looks\nPlain to see.\n")
        d = self.ok("revise.pane", n=2, what="sheet", ref="lin-feng")
        self.assertIn("Plain to see.", d["body"])
        self.assertNotIn("hidden", d["body"])
        self.assertIn("Still hidden.", d["held"])

    def test_another_chapter(self):
        d = self.ok("revise.pane", n=3, what="chapter")
        self.assertEqual(([x["id"] for x in d["options"]], d["ref"]), (["1", "2"], "2"))
        self.assertEqual(self.ok("revise.pane", n=3, what="chapter", ref="1")["ref"], "1")
        self.assertEqual(self.ok("revise.pane", n=3, what="chapter", ref="4")["ref"], "2")
        self.assertEqual(self.ok("revise.pane", n=1, what="chapter")["options"], [])

    def test_notes(self):
        for n in (1, 2, 3):
            body = self.ok("reading.open", n=n)["body"]
            i = next(i for i, c in enumerate(body) if c.isalpha())
            self.ok("reading.note_add", n=n, start=i, end=i + 12, text=f"note {n}")
        d = self.ok("revise.pane", n=2, what="notes")
        self.assertEqual([x["text"] for x in d["here"]], ["note 2"])
        self.assertEqual([x["text"] for x in d["before"]], ["note 1"])

    def test_the_facts_of_the_chapter(self):
        d = self.ok("revise.pane", n=3, what="facts")
        self.assertTrue(d["ingested"])
        self.assertIn(["Point of view", "Lin Feng"], d["head"])
        self.assertIn("herb girl", d["summary"])
        self.assertIn("change", {x["kind"] for x in d["items"]})
        self.assertFalse(self.ok("revise.pane", n=99, what="facts")["ingested"])

    def test_bad_input_and_an_empty_book(self):
        for bad in ("plan", "", "card", None):
            self.bad("revise.pane", n=1, what=bad)
        self.bad("revise.pane", n="x", what="notes")
        e = self.empty_book()
        for what in ("sheet", "chapter", "notes", "facts"):
            self.ok("revise.pane", path=e, n=1, what=what)

    def test_the_choice_is_remembered(self):
        self.api.x("revise.look", {"values": {"pane": "notes", "step": 3, "open": True}})
        self.api.x("revise.look", {"values": {"pane": "nonsense", "step": 9, "open": 1}})
        look = self.api.x("revise.look", {})["look"]
        self.assertEqual((look["pane"], look["step"], look["open"]), ("notes", 3, True))


class PageFiles(unittest.TestCase):
    def test_words_on_screen(self):
        for name in ("27-revise.js", "27-revise.css"):
            text = (PAGE / name).read_text(encoding="utf-8")
            self.assertNotIn("—", text)
            self.assertNotIn("scrollbar-", text)

    def test_the_script_parses(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("node is not installed")
        r = subprocess.run([node, "--check", str(PAGE / "27-revise.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class BigBook(Base):
    """The 1,200-chapter book. Limits are compared with work the app already does, so a loaded PC does not fail them."""

    @classmethod
    def setUpClass(cls):
        cls.root = Path(tempfile.mkdtemp(prefix="feat-revise-big-"))
        cls.big = cls.root / "books" / "big"
        cls.big.mkdir(parents=True)
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(cls.big)], check=True, capture_output=True)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.root, ignore_errors=True)

    def setUp(self):
        super().setUp()
        store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.root / "books")
        self.listed = [self.big]
        self.p = str(self.big)
        self.ok("canon.changes", n=1200)  # warm: the book is read

    def best(self, limit, fn, tries=6):
        got = []
        for _ in range(tries):
            t = time.perf_counter()
            fn()
            got.append(time.perf_counter() - t)
            if got[-1] < limit:
                return got[-1]
        self.fail(f"best of {tries}: {min(got):.3f} s, the limit is {limit} s")

    def test_a_check_while_typing(self):
        r = self.ok("revise.rests", n=600)
        self.assertGreater(len(r["items"]), 8)
        words = ("Lin walked down to the river and counted his coins again , because nobody else would . " * 380).split()
        paras = [" ".join(words[i:i + 40]) + "." for i in range(0, 6000, 40)]
        i = [0]

        def one():
            i[0] += 1
            paras[70] = f"He typed line {i[0]} just now and stopped."
            self.ok("revise.check", n=600, body="\n\n".join(paras), token=r["token"])
        one()
        self.best(0.15, one)

    def test_facts_that_disagree(self):
        def fresh():
            revise._CLASH_CACHE.clear()
            self.ok("revise.clashes")
        self.best(1.0, fresh)

    def finish(self, name):
        """Ask until every chapter is read, as the page does. Every answer has to come quickly."""
        for _ in range(200):
            r = self.ok(name)
            if not r["missing"]:
                return r
        self.fail("never done")

    def test_spelling_and_scenes(self):
        self.addCleanup(lambda: shutil.rmtree(self.big / "app", ignore_errors=True))
        self.assertGreater(self.ok("revise.spelling_seed")["added"], 300)
        made = [a + b + c for a in ("Bran", "Cor", "Dal", "Fen", "Gor", "Hal", "Ist", "Jor") for b in ("a", "e", "o", "u")
                for c in ("dric", "mund", "wen", "thas", "lind", "gar", "vek", "nor")]
        self.ok("revise.spelling_set", add=[*made, "Lin Feng"])
        p = self.big / "chapters" / "0700.md"
        old = p.read_bytes()
        self.addCleanup(p.write_bytes, old)
        p.write_bytes(old + "\n\nLin Fang met Brandaric.\n".encode())
        d = self.finish("revise.spelling")
        self.assertEqual(d["chapters"], 1200)
        got = {r["found"]: (r["word"], r["places"][0]["ch"]) for r in d["rows"]}
        self.assertEqual(got.get("Lin Fang"), ("Lin Feng", 700))
        self.assertEqual(got.get("Brandaric"), ("Branadric", 700))
        self.best(1.0, lambda: self.ok("revise.spelling"))
        self.assertEqual(len(self.finish("revise.scenes")["scenes"]), 1200)
        self.best(1.0, lambda: self.ok("revise.scenes"))

    def test_pane(self):
        for what in ("sheet", "chapter", "notes", "facts"):
            self.ok("revise.pane", n=900, what=what)
            self.best(1.0, lambda w=what: self.ok("revise.pane", n=900, what=w))

    def test_opening(self):
        self.best(1.0, lambda: self.ok("revise.rests", n=600))


if __name__ == "__main__":
    unittest.main()
