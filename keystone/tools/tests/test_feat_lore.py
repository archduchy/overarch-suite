"""Batch H2 (features/lore.py): family and faction trees, items and debts, travel, the story calendar, the power plan.
Everything runs on temp copies of the demo book."""
from __future__ import annotations

import json
import os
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
from novelkit.features import lore, store  # noqa: E402

PAGE = HERE.parent / "novelkit" / "page" / "54-lore.js"


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-lore-"))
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
        return self.api.x("lore." + name, {"path": path or self.p, **args})

    def ok(self, name, **args):
        r = self.x(name, **args)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, name, **args):
        r = self.x(name, **args)
        self.assertIn("error", r, r)
        self.assertNotRegex(r["error"], r"Error|Traceback|object|NoneType|bad arguments")
        return r["error"]

    def write(self, rel, text):
        p = self.book / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        self.api = app.Api(dry_scrape=True)
        return p

    def card(self, kind, eid, name, extra="", body=""):
        folder = {"character": "characters", "faction": "factions", "place": "places", "item": "items",
                  "system": "systems"}[kind]
        self.write(f"canon/{folder}/{eid}.md", f"---\nid: {eid}\nname: {name}\ntype: {kind}\n{extra}---\n{body}\n")

    def fact(self, n, text):
        self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\ntitle: Chapter {n}\nsummary: Something happens.\n{text}")

    def prose(self, n, text):
        self.write(f"chapters/{n:04d}.md", f"---\ntitle: Chapter {n}\n---\n{text}\n")

    def copy_upto(self, n):
        """The same book as it was when only chapters 1..n had facts."""
        other = self.books / f"upto-{n}"
        shutil.copytree(self.book, other)
        for f in (other / "facts").glob("*.yaml"):
            if int(f.stem) > n:
                f.unlink()
        self.listed.append(other)
        return str(other)

    def empty_book(self):
        other = self.books / "empty"
        if not other.is_dir():
            other.mkdir()
            (other / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
            self.listed.append(other)
        return str(other)

    def untouched(self, before):
        """Nothing outside app/ changed."""
        self.assertEqual(before, self.files())

    def files(self):
        return {str(p.relative_to(self.book)): p.read_bytes() for p in self.book.rglob("*")
                if p.is_file() and p.relative_to(self.book).parts[0] not in ("app", ".cache", "briefs")}


class Ties(unittest.TestCase):
    """What a relationship's text says, and above all what it does not say."""

    def tie(self, text):
        return lore.read_tie(text, ["Ann Reed", "Ann"], ["Bob"])

    def test_direction_is_read(self):
        for text, kind, up in (
                ("father of", "parent", 1), ("the late father of", "parent", 1), ("Ann is Bob's mother", "parent", 1),
                ("Bob's daughter", "parent", -1), ("Ann's son", "parent", 1), ("son of Ann", "parent", 1),
                ("child of", "parent", -1), ("adopted son of Bob", "parent", -1), ("adopted by", "parent", -1),
                ("stepmother of", "parent", 1), ("grandfather of", "grandparent", 2), ("niece of Bob", "uncle", -1),
                ("Bob is the uncle of Ann", "uncle", -1), ("disciple of", "master", -1), ("teacher of Bob", "master", 1),
                ("leader of", "leader", 1), ("sworn to", "leader", -1), ("father of Bob; they never speak", "parent", 1)):
            t = self.tie(text)
            self.assertIsNotNone(t, text)
            self.assertEqual((t["kind"], t["up"], t["clear"]), (kind, up, True), text)

    def test_same_row_and_unclear(self):
        for text, kind in (("twins", "sibling"), ("half-brother", "sibling"), ("older sister", "sibling"),
                           ("husband and wife", "spouse"), ("married", "spouse"), ("cousins", "cousin"),
                           ("brother-in-law", "in-law"), ("sworn brothers", "sworn")):
            t = self.tie(text)
            self.assertEqual((t["kind"], t["up"], t["clear"]), (kind, 0, True), text)
        for text in ("father and daughter", "mother", "her son", "disciple and master", "captain and soldier"):
            self.assertFalse(self.tie(text)["clear"], text)
        self.assertTrue(self.tie("ex-wife")["ended"])
        self.assertTrue(self.tie("no longer husband and wife")["ended"])

    def test_innocent_texts_are_no_tie(self):
        for text in ("friends", "enemies", "sworn enemies", "like brothers", "not siblings", "brothers in arms",
                     "she remembers him killing her father", "enemies; his mother killed hers", "mother figure",
                     "head over heels for", "a parent of doubt", "wary of his uncle's money", "rival leaders",
                     "works with her brother", "she looks after his son on market days", "pretends to be his wife",
                     "knows who the father is", "", None, 5, ["father of"], "sister ship of", "master key"):
            self.assertIsNone(self.tie(text), text)


class Trees(Base):
    def setUp(self):
        super().setUp()
        for eid, name in (("ann", "Ann"), ("bob", "Bob"), ("cid", "Cid"), ("dot", "Dot"), ("eve", "Eve")):
            self.card("character", eid, name)
        self.card("faction", "crane-sect", "Crane Sect", "initial: {leader: old-wu}\n")

    def rows(self, r):
        return {p["id"]: p["row"] for g in r["groups"] for p in g["nodes"]}

    def test_rows_and_places(self):
        self.fact(5, """relationships:
  - {a: ann, b: cid, value: mother of}
  - {a: bob, b: cid, value: father of}
  - {a: ann, b: bob, value: married}
  - {a: cid, b: dot, value: siblings}
  - {a: eve, b: ann, value: mother of}
""")
        r = self.ok("trees")
        self.assertEqual(self.rows(r), {"eve": 0, "ann": 1, "bob": 1, "cid": 2, "dot": 2})
        g = r["groups"][0]
        x = {p["id"]: p["x"] for p in g["nodes"]}
        self.assertEqual(abs(x["ann"] - x["bob"]), 1, "a couple stands side by side")
        seen = {}
        for p in g["nodes"]:
            for q in seen.get(p["row"], []):
                self.assertGreaterEqual(abs(p["x"] - q), 1, "boxes on one row never overlap")
            seen.setdefault(p["row"], []).append(p["x"])
        self.assertEqual(r["unclear"], [])
        self.assertEqual(r["ties"], 5)

    def test_unclear_is_not_guessed_until_he_says_it(self):
        self.fact(5, "relationships:\n  - {a: ann, b: bob, value: father and daughter}\n")
        r = self.ok("trees")
        self.assertEqual(self.rows(r), {"ann": 0, "bob": 0})
        self.assertEqual([(u["a"], u["b"], u["top"]) for u in r["unclear"]], [("ann", "bob", "")])
        before = self.files()
        self.ok("tie_set", tree="family", a="ann", b="bob", top="bob")
        r = self.ok("trees")
        self.assertEqual(self.rows(r), {"ann": 1, "bob": 0})
        self.assertEqual(r["unclear"][0]["top"], "bob")
        self.ok("tie_set", tree="family", a="bob", b="ann", top="")
        self.assertEqual(self.rows(self.ok("trees")), {"ann": 0, "bob": 0})
        self.untouched(before)

    def test_slider_and_later_changes(self):
        self.fact(5, "relationships:\n  - {a: ann, b: bob, value: married}\n  - {a: ann, b: cid, value: mother of}\n")
        self.fact(6, "relationships:\n  - {a: ann, b: bob, value: strangers}\n  - {a: ann, b: cid, value: enemies}\n"
                     "changes:\n  - {id: cid, field: status, value: dead}\n")
        self.assertEqual(self.ok("trees", n=4)["groups"], [])
        now = self.ok("trees", n=5)
        self.assertFalse(any(t["earlier"] for g in now["groups"] for t in g["lines"]))
        r = self.ok("trees", n=6)
        by = {(t["a"], t["b"]): t for g in r["groups"] for t in g["lines"]}
        self.assertTrue(by["ann", "bob"]["earlier"])
        self.assertEqual(by["ann", "bob"]["now"], "strangers")
        self.assertFalse(by["ann", "cid"]["earlier"], "a mother stays a mother")
        self.assertTrue([p for g in r["groups"] for p in g["nodes"] if p["id"] == "cid"][0]["dead"])
        for tree in ("family", "faction"):
            a, b = self.ok("trees", n=5, tree=tree), self.x("trees", self.copy_upto(5) if tree == "family" else
                                                             str(self.books / "upto-5"), tree=tree)
            a.pop("last"), b.pop("last")
            self.assertEqual(a, b)

    def test_factions_from_fields_and_words(self):
        self.fact(5, """changes:
  - {id: ann, field: sect, value: crane-sect}
  - {id: bob, field: faction, value: River Guild}
relationships:
  - {a: cid, b: crane-sect, value: outer disciple}
  - {a: dot, b: crane-sect, value: hates}
""")
        self.fact(6, "changes:\n  - {id: ann, field: sect, value: River Guild}\n")
        r = self.ok("trees", tree="faction", n=5)
        rows, names = self.rows(r), {p["id"]: p["name"] for g in r["groups"] for p in g["nodes"]}
        self.assertEqual(names["text:River Guild"], "River Guild")
        self.assertGreater(rows["ann"], rows["crane-sect"])
        self.assertGreater(rows["cid"], rows["crane-sect"])
        self.assertNotIn("dot", rows)
        r = self.ok("trees", tree="faction", n=6)
        mine = {t["b"]: t["ended"] for g in r["groups"] for t in g["lines"] if t["a"] == "ann"}
        self.assertEqual(mine, {"crane-sect": True, "text:River Guild": False})

    def test_demo_master_and_others_counted(self):
        r = self.ok("trees", tree="faction")
        self.assertEqual({p["id"] for g in r["groups"] for p in g["nodes"]} >= {"lin-feng", "old-wu"}, True)
        self.assertEqual(self.ok("trees")["groups"], [])
        self.assertEqual(self.ok("trees")["neither"], 1)            # friends

    def test_kin_field_on_a_card(self):
        self.card("character", "ann", "Ann", "initial: {father: Bob, twin: cid, mother: the old queen}\n")
        self.fact(5, "present: [ann, bob]\n")
        r = self.ok("trees")
        self.assertEqual(self.rows(r), {"ann": 1, "cid": 1, "bob": 0})
        self.assertEqual(self.ok("trees", n=4)["groups"], [], "Ann is not in the story yet")

    def test_many_members_fold(self):
        text = "relationships:\n"
        for i in range(30):
            self.card("character", f"m{i}", f"Member {i}")
            text += f"  - {{a: m{i}, b: crane-sect, value: member of}}\n"
        self.fact(5, text)
        r = self.ok("trees", tree="faction")
        self.assertEqual(r["folded"], 21)
        self.assertIn("fold:crane-sect", self.rows(r))
        self.assertEqual({t["kind"] for g in r["groups"] for t in g["lines"] if t["a"].startswith("fold:")}, {"more"})
        full = self.ok("trees", tree="faction", all=True)
        self.assertEqual(full["folded"], 0)
        self.assertGreaterEqual(len(self.rows(full)), 31)

    def test_a_ring_of_parents_does_not_hang(self):
        self.fact(5, "relationships:\n  - {a: ann, b: bob, value: father of}\n  - {a: bob, b: cid, value: father of}\n"
                     "  - {a: cid, b: ann, value: father of}\n  - {a: ann, b: ann, value: father of}\n")
        self.assertEqual(len(self.rows(self.ok("trees"))), 3)

    def test_wrong_input_and_empty(self):
        self.bad("trees", tree="nonsense")
        self.bad("tie_set", tree="family", a="ann", b="nobody", top="ann")
        self.bad("tie_set", tree="family", a="ann", b="ann", top="ann")
        self.bad("tie_set", tree="family", a="ann", b="bob", top="cid")
        self.bad("tie_set", tree=None, a="ann", b="bob", top="")
        for tree in ("family", "faction"):
            self.assertEqual(self.x("trees", self.empty_book(), tree=tree)["groups"], [])
            self.assertEqual(self.ok("trees", n=0, tree=tree)["groups"], [])
        self.write("app/families.json", '{"family": 3, "faction": ["x"]}')
        self.fact(5, "relationships:\n  - {a: ann, b: bob, value: father and daughter}\n")
        self.assertEqual(len(self.ok("trees")["unclear"]), 1)


class Ledger(Base):
    def setUp(self):
        super().setUp()
        self.card("character", "ann", "Ann")
        self.card("character", "bob", "Bob", "initial: {gold: 10, debt: 0}\n")
        self.card("item", "moon-blade", "Moon Blade", "initial: {holder: ann}\n")

    def item(self, r=None, eid="moon-blade"):
        return next(i for i in (r or self.ok("ledger"))["items"] if i["id"] == eid)

    def test_hand_overs_by_the_items_own_field(self):
        self.fact(5, "present: [ann, bob, moon-blade]\n")
        self.fact(6, "changes:\n  - {id: moon-blade, field: holder, value: bob, note: a gift}\n"
                     "facts:\n  - {id: moon-blade, text: The edge hums at night.}\n")
        i = self.item()
        self.assertEqual((i["holder"], i["since"], i["gaps"]), ("bob", 6, []))
        self.assertEqual([h["ch"] for h in i["history"]], [0, 6, 6])
        self.assertEqual(i["history"][1]["note"], "a gift")
        self.assertEqual(self.item(self.ok("ledger", n=5))["holder"], "ann")
        self.assertNotIn("moon-blade", [x["id"] for x in self.ok("ledger", n=4)["items"]])

    def test_used_by_somebody_who_never_got_it(self):
        self.fact(5, "present: [ann, bob, moon-blade]\ntimeline:\n  - {event: Bob draws the Moon Blade and attacks, who: [bob]}\n")
        r = self.ok("ledger")
        self.assertEqual([(g["what"], g["ch"], g["of"]) for g in r["gaps"]], [("use", 5, "Moon Blade")])
        self.assertIn("Ann had it last", r["gaps"][0]["text"])

    def test_innocent_uses(self):
        self.fact(5, """present: [ann, bob, moon-blade]
timeline:
  - {event: Ann draws the Moon Blade, who: [ann]}
  - {event: Bob wants to use the Moon Blade, who: [bob]}
  - {event: Bob never used the Moon Blade, who: [bob]}
  - {event: Bob draws a copy of the Moon Blade, who: [bob]}
  - {event: Bob sees Ann. The Moon Blade shines, who: [bob]}
  - {event: Bob draws his bow while Ann holds the Moon Blade, who: [bob]}
""")
        self.assertEqual(self.ok("ledger")["gaps"], [])
        self.fact(6, "flashback: true\npresent: [bob]\ntimeline:\n  - {event: Bob wields the Moon Blade, who: [bob]}\n")
        self.assertEqual(self.ok("ledger")["gaps"], [])

    def test_carried_by_a_field_and_two_holders(self):
        self.fact(5, "changes:\n  - {id: bob, field: weapon, value: the Moon Blade}\n")
        r = self.ok("ledger")
        self.assertEqual([g["what"] for g in r["gaps"]], ["two"])
        self.assertEqual(self.item(r)["holder"], "bob")
        self.fact(5, "changes:\n  - {id: moon-blade, field: holder, value: null}\n  - {id: bob, field: weapon, value: the Moon Blade}\n")
        self.assertEqual(self.ok("ledger")["gaps"], [], "it was put down first")
        self.fact(6, "changes:\n  - {id: bob, field: weapon, value: lost the Moon Blade}\n")
        self.assertEqual(self.item()["holder"], "")
        self.assertEqual([x["value"] for x in self.ok("ledger")["loose"]], ["lost the Moon Blade"])

    def test_dead_holder(self):
        self.fact(5, "present: [ann, moon-blade]\nchanges:\n  - {id: ann, field: status, value: dead}\n")
        r = self.ok("ledger")
        self.assertEqual([(g["what"], g["ch"]) for g in r["gaps"]], [("dead", 5)])
        self.fact(6, "changes:\n  - {id: moon-blade, field: location, value: azure-peak}\n")
        i = self.item()
        self.assertEqual((i["holder"], i["place"], i["gaps"]), ("", "azure-peak", []))
        self.fact(6, "changes:\n  - {id: moon-blade, field: status, value: destroyed}\n")
        self.assertEqual(self.item()["gaps"], [])

    def test_below_zero(self):
        self.fact(5, "changes:\n  - {id: bob, field: gold, delta: -15, note: the bridge toll}\n  - {id: bob, field: debt, value: -4}\n")
        r = self.ok("ledger")
        c = next(c for c in r["counts"] if c["field"] == "gold")
        self.assertEqual((c["now"], c["gaps"][0]["ch"]), (-5, 5))
        self.assertEqual(c["history"][-1], {"ch": 5, "text": "10 to -5", "note": "the bridge toll"})
        self.assertEqual(len(r["gaps"]), 1, "a debt may be negative")

    def test_debts(self):
        self.fact(5, """quotes:
  - {who: ann, to: bob, text: I will pay you back by spring., why: debt}
  - {who: bob, text: Nice weather., why: banter}
threads:
  open:
    - {id: ann-loan, title: Ann owes Bob nine coins, kind: debt, about: [ann, bob], due: 6}
    - {id: who-is-it, title: Who is it, kind: mystery, about: [ann]}
bonds:
  - {a: bob, b: ann, kind: favour, text: Bob hid her from the guards}
""")
        r = self.ok("ledger")
        by = {d["title"]: d for d in r["debts"]}
        loan = by["Ann owes Bob nine coins"]
        self.assertEqual((loan["who"], loan["to"], loan["state"]), ("ann", "bob", "open"))
        self.assertIn("I will pay you back", loan["history"][1]["text"])
        self.assertNotIn("Who is it", by)
        self.assertNotIn("Nice weather.", by)
        self.assertEqual(by["Bob hid her from the guards"]["state"], "said")
        self.assertEqual(by["Bob hid her from the guards"]["who"], "", "the text does not say who owes")
        self.fact(6, "present: [ann]\n")
        self.fact(7, "present: [ann]\n")
        self.assertEqual([g["what"] for g in self.ok("ledger")["gaps"]], ["late"])
        self.fact(7, "threads:\n  close:\n    - {id: ann-loan, outcome: paid, note: in full}\n")
        d = next(d for d in self.ok("ledger")["debts"] if d["title"].startswith("Ann owes"))
        self.assertEqual((d["state"], d["end"], d["outcome"]), ("settled", 7, "paid in full"))
        self.assertEqual(self.ok("ledger")["gaps"], [])

    def test_slider_shows_nothing_later(self):
        self.fact(5, "present: [ann, bob, moon-blade]\n")
        self.fact(6, "changes:\n  - {id: moon-blade, field: holder, value: bob}\n  - {id: bob, field: gold, delta: -99}\n"
                     "quotes:\n  - {who: bob, to: ann, text: ZZLATER, why: oath}\n")
        a, b = self.ok("ledger", n=5), self.x("ledger", self.copy_upto(5))
        self.assertEqual(a, b)
        self.assertNotIn("ZZLATER", json.dumps(a))

    def test_odd_values_and_empty(self):
        self.fact(5, """changes:
  - {id: bob, field: inventory, value: {Moon Blade: 1, rope: 2}}
  - {id: ann, field: carrying, value: [lamp, {a: b}, 3, null]}
  - {id: moon-blade, field: holder, value: [nobody, 4]}
""")
        r = self.ok("ledger")
        self.assertEqual(self.item(r)["holder"], "bob")
        for n in (0, -3, 99, "x", None):
            self.ok("ledger", n=n)
        self.assertEqual(self.x("ledger", self.empty_book())["items"], [])


class Travel(Base):
    def setUp(self):
        super().setUp()
        for eid, name in (("ann", "Ann"), ("bob", "Bob")):
            self.card("character", eid, name)
        for eid, name, more in (("river-town", "River Town", ""), ("old-fort", "Old Fort", ""),
                                ("far-coast", "Far Coast", ""), ("fort-cellar", "Fort Cellar", "initial: {part_of: old-fort}\n")):
            self.card("place", eid, name, more)

    def at(self, n, day, place, who="[ann]", more=""):
        self.fact(n, f"day: {day}\nlocation: {place}\npresent: {who}\n{more}")

    def kinds(self, **a):
        return [(w["kind"], w["a"]["ch"], w["b"]["ch"]) for w in self.ok("travel", **a)["warnings"]]

    def test_two_places_on_one_day(self):
        self.at(5, 20, "river-town", "[ann, bob]")
        self.at(6, 20, "old-fort", "[ann, bob]")
        r = self.ok("travel")
        self.assertEqual([(w["kind"], w["a"]["ch"], w["b"]["ch"]) for w in r["warnings"]], [("two", 5, 6)])
        self.assertEqual(sorted(p["id"] for p in r["warnings"][0]["people"]), ["ann", "bob"])
        self.ok("travel_set", a="old-fort", b="river-town", days=0)
        self.assertEqual(self.kinds(), [], "he said they are close by")

    def test_no_warning_when_it_can_be_true(self):
        self.at(5, 20, "river-town")
        self.at(6, 21, "old-fort")
        self.assertEqual(self.kinds(), [], "another day and no table: nothing to say")
        self.at(6, 20, "old-fort", more="changes:\n  - {id: ann, field: location, value: old-fort}\n")
        self.assertEqual(self.kinds(), [], "the move is written down")
        self.at(6, 20, "old-fort", more="flashback: true\n")
        self.assertEqual(self.kinds(), [], "a flashback")
        self.at(5, 20, "old-fort")
        self.at(6, 20, "fort-cellar")
        self.assertEqual(self.kinds(), [], "the cellar is in the fort")
        self.at(5, 20, "a road somewhere")
        self.at(6, 20, "old-fort")
        self.assertEqual(self.kinds(), [], "no known place")
        self.at(5, 20, "river-town", "[bob]")
        self.assertEqual(self.kinds(), [], "somebody else")

    def test_trip_length_through_known_places(self):
        self.at(5, 20, "river-town")
        self.at(6, 23, "far-coast")
        self.ok("travel_set", a="river-town", b="old-fort", days=2)
        self.assertEqual(self.kinds(), [], "no way to the coast yet")
        self.ok("travel_set", a="far-coast", b="old-fort", days=3)
        w = self.ok("travel")["warnings"][0]
        self.assertEqual((w["kind"], w["need"], w["had"], w["route"]), ("trip", 5, 3, ["River Town", "Old Fort", "Far Coast"]))
        self.ok("travel_set", a="river-town", b="far-coast", days=3)
        self.assertEqual(self.kinds(), [], "a shorter way")
        self.ok("travel_set", a="river-town", b="far-coast", days=None)
        self.assertEqual(len(self.kinds()), 1)
        self.at(6, 25, "far-coast")
        self.assertEqual(self.kinds(), [], "five days are enough for five days")
        self.at(5, 20, "fort-cellar")
        self.at(6, 21, "far-coast")
        self.assertEqual(self.ok("travel")["warnings"][0]["need"], 3, "from the cellar it is as far as from the fort")

    def test_a_move_inside_a_chapter_may_take_until_the_next(self):
        self.ok("travel_set", a="river-town", b="old-fort", days=4)
        self.at(5, 20, "river-town")
        self.at(6, 20, "river-town", more="changes:\n  - {id: ann, field: location, value: old-fort}\n")
        self.assertEqual(self.kinds(), [], "nothing after it yet")
        self.at(7, 24, "old-fort")
        self.assertEqual(self.kinds(), [])
        self.at(7, 21, "far-coast", "[bob]")
        self.assertEqual(self.kinds(), [], "leaving and arriving in one chapter is not checked")

    def test_stays_and_slider(self):
        self.at(5, 20, "river-town")
        self.at(6, 22, "river-town")
        self.at(7, 25, "old-fort")
        r = self.ok("travel", who="ann")
        self.assertEqual([(s["name"], s["ch"], s["to"], s["day"], s["to_day"]) for s in r["stays"]],
                         [("River Town", 5, 6, 20, 22), ("Old Fort", 7, 7, 25, 25)])
        self.assertEqual(self.ok("travel", n=6), self.x("travel", self.copy_upto(6)))
        self.assertEqual(self.ok("travel", who="nobody")["who"], self.ok("travel")["who"])

    def test_wrong_input_and_odd_files(self):
        for a in ({"a": "river-town", "b": "nowhere", "days": 1}, {"a": "river-town", "b": "river-town", "days": 1},
                  {"a": "ann", "b": "river-town", "days": 1}, {"a": "river-town", "b": "old-fort", "days": -1},
                  {"a": "river-town", "b": "old-fort", "days": "many"}, {"a": "river-town", "b": "old-fort", "days": float("nan")},
                  {"a": "river-town", "b": "old-fort", "days": 1e9}, {"a": "river-town", "b": "old-fort", "days": True},
                  {"a": None, "b": [], "days": 1}):
            self.bad("travel_set", **a)
        self.assertEqual(self.ok("travel")["roads"], [])
        self.write("app/travel.json", '{"roads": [5, {"a": "x"}, {"a": "old-fort", "b": "gone-place", "days": 2}, '
                                      '{"a": "old-fort", "b": "river-town", "days": "soon"}]}')
        self.assertEqual(len(self.ok("travel")["roads"]), 1)
        self.assertEqual(self.x("travel", self.empty_book())["warnings"], [])
        self.fact(5, "day: 20\ntimeline:\n  - {event: x, who: [ann], where: 7, day: soon}\n")
        self.ok("travel")


CAL = {"months": [{"name": "Thaw", "days": 30, "season": "Spring"}, {"name": "Blaze", "days": 30, "season": "Summer"},
                  {"name": "Rust", "days": 30, "season": "Autumn"}, {"name": "Frost", "days": 30, "season": "Winter"}],
       "start": {"year": 7, "month": 1, "day": 1}, "start_day": 1}


class Calendar(Base):
    def setUp(self):
        super().setUp()
        self.card("character", "ann", "Ann")
        self.card("character", "bob", "Bob", "initial: {age: 40}\n")

    def text(self, n=None):
        out, frm = [], 0
        while frm is not None:
            r = self.ok("calendar_text", n=n, frm=frm)
            out += r["warnings"]
            frm = r["next"]
        return out

    def said(self, body, day=20, last=11, after=None, label=""):
        """The warnings for a chapter 5 with this text; chapter 4 of the demo is on day 11."""
        self.fact(5, f"day: {day}\npresent: [ann, bob]\n{label}")
        if after is not None:
            self.fact(6, f"day: {after}\npresent: [ann]\n")
        self.prose(5, body)
        return [(w["what"], w["quote"]) for w in self.text() if w["ch"] == 5]

    def test_no_calendar_until_he_starts_one(self):
        r = self.ok("calendar")
        self.assertIsNone(r["calendar"])
        self.assertEqual([c["date"] for c in r["chapters"]], [""] * 4)
        self.assertEqual(r["suggest"]["start"], {"year": 1, "month": 3, "day": 1}, "from the first chapter's own date")
        before = self.files()
        self.ok("calendar_set", calendar=r["suggest"])
        r = self.ok("calendar")
        self.assertEqual([c["date"] for c in r["chapters"]], ["1 March, year 1", "3 March, year 1", "10 March, year 1",
                                                              "11 March, year 1"])
        self.assertEqual(r["chapters"][0]["season"], "Spring")
        self.assertEqual(self.text(), [], "the demo's own dates agree")
        self.ok("calendar_set", calendar=None)
        self.assertIsNone(self.ok("calendar")["calendar"])
        self.untouched(before)

    def test_own_months_and_year_turn(self):
        self.ok("calendar_set", calendar=CAL)
        self.fact(5, "day: 121\n")
        self.fact(6, "day: 91\nflashback: true\n")
        r = self.ok("calendar")
        self.assertEqual([c["date"] for c in r["chapters"]][4:], ["1 Thaw, year 8", "1 Frost, year 7"])
        self.assertEqual((r["year_days"], r["today"]), (120, "1 Thaw, year 8"))

    def test_ages(self):
        self.ok("calendar_set", calendar=CAL)
        self.fact(5, "day: 20\npresent: [ann, bob]\n")
        self.fact(6, "day: 200\npresent: [ann, bob]\n")
        self.ok("birth_set", who="ann", birth={"age": 17, "ch": 5})
        ages = lambda **a: {p["id"]: p["age"] for p in self.ok("calendar", **a)["people"]}
        self.assertEqual((ages(n=5)["ann"], ages()["ann"]), ("17", "18 or 19"), "180 days are one and a half years here")
        self.assertEqual(ages(n=5)["bob"], "40", "the card's age counts from the first chapter")
        self.ok("birth_set", who="ann", birth={"age": 17, "ch": 5, "month": 2, "day": 1})
        r = self.ok("calendar")
        self.assertEqual({p["id"]: p["age"] for p in r["people"]}["ann"], "19")
        self.assertEqual([(b["date"], b["age"], b["between"]) for b in r["birthdays"]],
                         [("1 Blaze, year 7", 18, [5, 6]), ("1 Blaze, year 8", 19, [5, 6])])
        self.ok("birth_set", who="ann", birth={"year": 1, "month": 1, "day": 20})
        self.assertEqual(ages(n=5)["ann"], "6")
        self.ok("birth_set", who="ann", birth=None)
        self.assertEqual(ages()["ann"], "")

    def test_spans_that_do_not_fit(self):
        self.assertEqual(self.said("Three days later, Ann came back. She was tired.", day=12), [("span", "Three days later, Ann came back.")])
        self.assertEqual(self.said("Three days later, Ann came back.", day=14), [])
        self.assertEqual(self.said("Three years later, Ann came back.", day=14), [("span", "Three years later, Ann came back.")])
        self.assertEqual(self.said("It was two weeks later. Ann came back.", day=25), [])
        self.assertEqual(self.said("A day later Ann came back.", day=90), [("span", "A day later Ann came back.")])
        w = [w for w in self.text() if w["ch"] == 5][0]
        self.assertEqual(w["s"], 0)
        self.assertIn("79 days between chapter 4 and this one", w["why"])
        # in the middle of a chapter the days up to the next chapter count
        mid = "Ann slept.\n\nTen days passed.\n\nShe woke."
        self.assertEqual(self.said(mid, day=12, after=13), [("span", "Ten days passed.")])
        self.assertEqual(self.said(mid, day=12, after=22), [])

    def test_innocent_spans(self):
        for body in ("Ann would think of it three years later.", "Three years later, she would regret it.",
                     '"Three years later, he came home," Ann said.', "Three years had passed since the fire.",
                     "Ann waited. Three years later was a long time off.", "A few days later, Ann came back.",
                     "Several years later Ann came back.", "Three or four years later, Ann came back.",
                     "About three years later, Ann came back.", "If three years later he still lived, fine.",
                     "Three years after the war, the inn still stood.", "*Three years later*", "> Three years later, he died.",
                     "Three days passed before she spoke, or maybe four.", "Later, Ann came back.", "Three men passed the gate.",
                     "Not three days later, Ann came back."):
            self.assertEqual(self.said(body, day=12), [], body)

    def test_ages_in_the_text(self):
        self.ok("birth_set", who="ann", birth={"age": 17, "ch": 4})
        for body in ("Ann was nineteen years old.", "Ann was only 19 years old and already tired.", "The nineteen-year-old Ann sat down.",
                     "Ann turned nineteen today.", '"Ann is nineteen years old," said Bob.', "Bob was twenty-one years old."):
            self.assertEqual([x[0] for x in self.said(body)], ["age"], body)
        for body in ("Ann was seventeen years old.", "Ann was 17 years old.", "Bob was forty years old.", "Bob is forty years old.",
                     "Ann was nineteen years old when the war began.", "Ann looked nineteen years old.",
                     '"Ann was nineteen years old," said Bob.', '"I am nineteen years old," said Ann.', "Ann turned nineteen pages.",
                     "If Ann was nineteen years old, nobody knew.", "Ann was almost nineteen years old.", "Ann was not nineteen years old.",
                     "The house was nineteen years old.", "Cid was nineteen years old.", "Ann had turned nineteen.",
                     "Annabel was nineteen years old.", "She remembered that Ann was ten years old.", "Joann was ten years old."):
            self.assertEqual(self.said(body), [], body)
        self.said("Ann sat.", label="facts:\n  - {id: ann, text: nineteen years old}\n  - {id: bob, text: He was ten years old when the inn burned}\n"
                                    "changes:\n  - {id: bob, field: age, value: 12}\n")
        self.assertEqual(sorted((w["what"], w["quote"]) for w in self.text()), [("age", "age: 12"), ("age", "nineteen years old")])

    def test_dates_on_chapters(self):
        self.ok("calendar_set", calendar=CAL)
        for label, bad in (("Year 7, Spring", False), ("Year 9, Spring", True), ("Winter", True), ("late winter", False), ("Frost 3", True),
                           ("Thaw 20", False), ("Day 20", False), ("from winter to spring", False), ("market day", False)):
            got = self.said("Ann sat.", label=f"date: {label}\n")
            self.assertEqual([g[0] for g in got], ["date"] if bad else [], label)
        self.assertEqual(self.said("Ann sat.", label="date: Winter\nflashback: true\n"), [])

    def test_fine_and_back(self):
        self.said("Three years later, Ann came back.", day=12)
        w = self.text()[0]
        self.assertFalse(w["fine"])
        self.ok("fine_set", key=w["key"], fine=True, ch=w["ch"], quote=w["quote"])
        self.assertTrue(self.text()[0]["fine"])
        self.ok("fine_set", key=w["key"], fine=False)
        self.assertFalse(self.text()[0]["fine"])

    def test_offsets_count_like_the_page(self):
        self.said("\U0001F33F Ann slept.\n\nThree years later, Ann came back.", day=12, after=13)
        w = [w for w in self.text() if w["what"] == "span"][0]
        body = "\U0001F33F Ann slept.\n\nThree years later, Ann came back."
        self.assertEqual(body.encode("utf-16-le")[2 * w["s"]:].decode("utf-16-le"), "Three years later, Ann came back.")

    def test_slider(self):
        self.said("Three years later, Ann came back.", day=12)
        self.assertEqual(self.text(4), [])
        self.assertEqual(self.ok("calendar", n=4), self.x("calendar", self.copy_upto(4)))
        for n in (0, -1, 99, "x"):
            self.ok("calendar", n=n)
            self.ok("calendar_text", n=n)

    def test_wrong_input(self):
        def cal(**k):
            return {**CAL, **k}
        for c in (5, [], {}, cal(months=[]), cal(months=[{"name": "", "days": 3}]), cal(months=[{"name": "A", "days": 0}]),
                  cal(months=[{"name": "A", "days": 1.5}]), cal(months=[{"name": "A", "days": 3}, {"name": "a", "days": 3}]),
                  cal(months=[{"name": "A" * 41, "days": 3}]), cal(months=[3]), cal(start={"year": 1, "month": 5, "day": 1}),
                  cal(start={"year": 1, "month": 1, "day": 31}), cal(start={"year": None, "month": 1, "day": 1}), cal(start_day=None),
                  cal(start_day="x"), cal(months=[{"name": str(i), "days": 1} for i in range(61)])):
            self.bad("calendar_set", calendar=c)
        self.bad("birth_set", who="ann", birth={"month": 1, "day": 1, "age": 3, "ch": 1})      # no calendar yet
        for b in (4, {}, {"age": -1, "ch": 1}, {"age": 4, "ch": 88}, {"age": "x", "ch": 1}, {"age": 5}):
            self.bad("birth_set", who="ann", birth=b)
        self.bad("birth_set", who="azure-peak", birth={"age": 4, "ch": 1})
        self.bad("birth_set", who="ghost", birth={"age": 4, "ch": 1})
        self.bad("fine_set", key="../x")
        self.write("app/calendar-story.json", '{"calendar": {"months": "x", "start": 4}, "births": [1], "fine": 7}')
        self.assertIsNone(self.ok("calendar")["calendar"])
        self.ok("calendar_text")
        self.write("app/calendar-story.json", '{"births": {"ann": {"age": "old", "ch": 1}, "bob": 5}, "fine": {}}')
        self.ok("calendar")
        self.assertEqual(self.x("calendar", self.empty_book())["people"], [])
        self.assertEqual(self.x("calendar_text", self.empty_book())["warnings"], [])

    def test_a_chapter_that_is_not_text(self):
        self.said("Ann sat.")
        (self.book / "chapters" / "0005.md").write_bytes(b"caf\xe9 \x81 bad")
        self.assertIn("5", self.ok("calendar_text")["bad"] or "")


class PowerPlan(Base):
    ARCS = """arcs:
  - {id: one, title: First steps, chapters: [1, 4], power_change: Mortal to Qi Condensation 3}
  - {id: two, title: The climb, chapters: [5, 10], power_change: Qi Condensation 3 to Foundation 1}
  - {id: three, title: Nothing said, chapters: [11, 20]}
"""

    def setUp(self):
        super().setUp()
        self.write("outline/arcs.yaml", self.ARCS)

    def test_plan_beside_text(self):
        r = self.ok("power_plan")
        self.assertEqual(r["rungs"], ["Mortal", "Qi Condensation 1", "Qi Condensation 2", "Qi Condensation 3", "Foundation 1"])
        self.assertEqual([(a["target"], a["diff"]) for a in r["arcs"]], [("Qi Condensation 3", -2), ("Foundation 1", None), ("", None)])
        self.assertEqual(r["sentence"], "2 levels behind the plan at chapter 4.")
        at = dict(zip(r["xs"], zip(r["plan"], r["real"])))
        self.assertEqual((at[1], at[4], at[10]), ((0, 0), (3, 1), (4, None)))
        self.fact(5, "changes:\n  - {id: lin-feng, field: realm, value: Foundation 1}\n")
        self.assertRegex(self.ok("power_plan")["sentence"], r"^1 level ahead of the plan at chapter 5\.$")
        self.assertEqual(self.ok("power_plan", n=4)["sentence"], "2 levels behind the plan at chapter 4.")

    def test_own_target_wins(self):
        self.ok("power_target_set", field="lin-feng|realm", arc="one", target="Qi Condensation 1")
        r = self.ok("power_plan")
        self.assertEqual((r["arcs"][0]["target"], r["arcs"][0]["diff"], r["sentence"]), ("Qi Condensation 1", 0, "On plan at chapter 4."))
        self.ok("power_target_set", field="lin-feng|realm", arc="one", target=" ")
        self.assertEqual(self.ok("power_plan")["arcs"][0]["target"], "Qi Condensation 3")

    def test_an_unknown_level_is_asked_about_first(self):
        r = self.ok("power_target_set", field="lin-feng|realm", arc="one", target="banana")
        self.assertEqual((r["ok"], r["unknown"]), (False, "banana"))
        self.assertNotIn("banana", self.ok("power_plan")["names"])
        self.assertTrue(self.ok("power_target_set", field="lin-feng|realm", arc="two", target="Golden Core 2", fresh=True)["ok"])
        self.assertIn("Golden Core", self.ok("power_plan")["names"])
        self.assertTrue(self.ok("power_target_set", field="lin-feng|realm", arc="one", target="golden core 1")["ok"])

    def test_systems_card_orders_the_levels(self):
        self.card("system", "path", "The Path", body="Levels:\n\n- Mortal: nothing\n- Bone Forging\n- **Qi Condensation** (nine steps)\n- Foundation\n\nMore text.")
        r = self.ok("power_plan")
        self.assertEqual(r["names"], ["Mortal", "Bone Forging", "Qi Condensation", "Foundation"])
        self.assertEqual(r["system"], "The Path")
        self.card("system", "path", "The Path", "initial: {ranks: [Mortal, Qi Condensation, Foundation]}\n")
        self.assertEqual(self.ok("power_plan")["names"], ["Mortal", "Qi Condensation", "Foundation"])
        self.card("system", "path", "The Path", body="Mortal > Iron > Qi Condensation > Foundation")
        self.assertEqual(self.ok("power_plan")["names"], ["Mortal", "Iron", "Qi Condensation", "Foundation"])
        self.card("system", "path", "The Path", body="The level of a man says little. He walks on.")
        self.assertEqual(self.ok("power_plan")["system"], "")

    def test_numbers(self):
        self.write("outline/arcs.yaml", "arcs:\n  - {id: one, title: A, chapters: [1, 5], power_change: Level 1 to Level 12}\n")
        self.card("character", "lin-feng", "Lin Feng", "tags: [protagonist]\ninitial: {level: 1}\n")
        for n in (1, 2, 3, 4):
            self.fact(n, "present: [lin-feng]\n")
        self.fact(5, "present: [lin-feng]\nchanges:\n  - {id: lin-feng, field: level, value: 14}\n")
        r = self.ok("power_plan")
        self.assertTrue(r["numeric"])
        self.assertEqual((r["arcs"][0]["target"], r["sentence"]), ("12", "2 levels ahead of the plan at chapter 5."))

    def test_unread_lines_and_other_people(self):
        self.write("outline/arcs.yaml", "arcs:\n  - {id: one, title: A, chapters: [1, 4], power_change: he learns to fight and then some more words that go on for a very long time indeed, far past any name of a level at all}\n")
        r = self.ok("power_plan")
        self.assertEqual((r["has_plan"], r["unread"], r["sentence"]), (False, ["one"], ""))
        self.write("outline/arcs.yaml", "arcs:\n  - {id: one, title: A, chapters: [1, 4], power_change: servant to spy}\n")
        self.assertEqual(self.ok("power_plan")["names"], ["Mortal", "Qi Condensation"], "a change of station is no level")
        self.write("outline/arcs.yaml", self.ARCS)
        self.fact(5, "present: [mei-ling]\nchanges:\n  - {id: mei-ling, field: rank, value: Guard 2}\n")
        r = self.ok("power_plan", field="mei-ling|rank")
        self.assertEqual(r["field"], "mei-ling|rank")
        self.assertFalse(r["has_plan"], "the outline's line is about the main character")
        self.assertEqual(self.ok("power_plan", field="gone|gone")["field"], "lin-feng|realm")

    def test_wrong_input_empty_and_slider(self):
        self.bad("power_target_set", field="lin-feng|realm", arc="nine", target="x")
        self.bad("power_target_set", field="ghost|realm", arc="one", target="x")
        self.bad("power_target_set", field="lin-feng", arc="one", target="x")
        self.bad("power_target_set", field="lin-feng|realm", arc="one", target="x" * 90)
        self.bad("power_target_set", field="lin-feng|realm", arc="one", target=["x"])
        self.write("app/power-plan.json", '{"targets": {"lin-feng|realm": {"one": 5, "two": "?"}}}')
        self.ok("power_plan")
        self.assertEqual(self.x("power_plan", self.empty_book())["series"], [])
        self.assertEqual(self.ok("power_plan", n=0)["series"], [])
        self.fact(5, "changes:\n  - {id: lin-feng, field: realm, value: ZZLATER}\n")
        self.assertEqual(self.ok("power_plan", n=4), self.x("power_plan", self.copy_upto(4)))


class Page(unittest.TestCase):
    def test_syntax_and_words(self):
        text = PAGE.read_text(encoding="utf-8")
        self.assertNotIn("—", text)
        node = shutil.which("node")
        if node:
            r = subprocess.run([node, "--check", str(PAGE)], capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)


class Big(unittest.TestCase):
    """1,200 chapters: every action in under a second once the book is loaded."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="feat-lore-big-"))
        cls.book = cls.tmp / "books" / "big"
        cls.book.mkdir(parents=True)
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(cls.book)], check=True,
                       capture_output=True, timeout=600)
        (cls.book / "canon" / "items").mkdir(parents=True, exist_ok=True)
        for k in range(100):  # the generator makes no items, kin, promises or ages
            (cls.book / "canon" / "items" / f"it{k}.md").write_text(
                f"---\nid: it{k}\nname: Relic number {k}\ntype: item\ninitial: {{holder: c{k}}}\n---\n", encoding="utf-8")
            with open(cls.book / "facts" / f"{k + 1:04d}.yaml", "a", encoding="utf-8") as f:
                f.write(f"\nbonds:\n  - {{a: c{k}, b: c{k + 1}, kind: favour, text: Helped}}\n"
                        f"quotes:\n  - {{who: c{k}, to: c{k + 1}, text: I swear it, why: oath}}\n")
        cls.old = store.configure(appdata=cls.tmp / "appdata", backups=cls.tmp / "backups", books=cls.tmp / "books")
        cls.patch = mock.patch.object(app, "list_books", side_effect=lambda *a, **k: [cls.book])
        cls.patch.start()
        cls.api = app.Api(dry_scrape=True)
        cls.api._entry(str(cls.book))
        p = str(cls.book)
        cls.api.x("lore.birth_set", {"path": p, "who": "c1", "birth": {"age": 20, "ch": 1}})
        cls.api.x("lore.calendar_set", {"path": p, "calendar": CAL})
        for k in range(49):
            cls.api.x("lore.travel_set", {"path": p, "a": f"p{k}", "b": f"p{k + 1}", "days": 1})

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        store.configure(**cls.old)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_under_a_second(self):
        times = {}
        calls = [("trees", {}), ("trees", {"tree": "faction", "all": True}), ("ledger", {}), ("travel", {}), ("calendar", {}),
                 ("power_plan", {})]
        frm = 0
        while frm is not None:
            t = time.perf_counter()
            r = self.api.x("lore.calendar_text", {"path": str(self.book), "n": 1200, "frm": frm})
            times[f"calendar_text from {frm}"] = round(time.perf_counter() - t, 3)
            self.assertNotIn("error", r)
            frm = r["next"]
        for name, args in calls:
            t = time.perf_counter()
            r = self.api.x("lore." + name, {"path": str(self.book), "n": 1200, **args})
            times[f"{name} {args}"] = round(time.perf_counter() - t, 3)
            self.assertNotIn("error", r, (name, r))
            self.assertLess(len(json.dumps(r)), 3_000_000, name)
        print(times, file=sys.stderr)
        self.assertLess(max(times.values()), 1.0, times)


if __name__ == "__main__":
    unittest.main()
