"""Batch C (planning many chapters): payoff calendar, subplot grid, ending checklist, the chapter plan form and its
byte-preserving writes to outline/plan.yaml, the seed tracker and the scene bank. Everything runs on temp copies."""
from __future__ import annotations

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

from novelkit import app, features  # noqa: E402
from novelkit.book import Book, parse_yaml  # noqa: E402
from novelkit.features import planning, planplus, store  # noqa: E402

PAGE = HERE.parent / "novelkit" / "page" / "35-planplus.js"

# every chapter block, comment and blank line a hand-written plan can have
HEAD = "# The plan. This line must survive.\n# And this one.\n\n"
BLOCK5 = """5:   # the grave chapter
  pov: lin-feng   # whose eyes
  # about the cast
  cast: [lin-feng]
  beats:
    - Lin Feng visits the grave   # first beat
    # between the beats
    - Mei Ling finds a letter
  threads: [masked-man]
  goal: Find the letter # inline
  turn: Elder Qin hired him
  rests_on: [{ch: 3, quote: a quote}]
  notes: |
    Line one. # not a comment

    Line three.
"""
MID = "\n# ---- six, keep me ----\n"
BLOCK6 = '6: {goal: "Open the letter", payoff_type: none}\n'
BLOCK8 = "\n8:\n    goal: 'Indented with four'\n    hook_type: threat\n    seeded_details:\n      - the letter has a second seal\n"
TAIL = "\n# end of file comment\n"
PLAN = HEAD + BLOCK5 + MID + BLOCK6 + BLOCK8 + TAIL


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-pp-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.write_plan(PLAN)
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
        self.assertEqual(_books_guard.stop(), [], "a test wrote into the real books/ folder")

    def write_plan(self, text, book=None):
        ((book or self.book) / "outline" / "plan.yaml").write_bytes(text.encode("utf-8"))

    def plan_bytes(self):
        return (self.book / "outline" / "plan.yaml").read_bytes()

    def x(self, _action, **args):
        return self.api.x(_action, args)

    def ok(self, _action, **args):
        r = self.x(_action, **args)
        self.assertNotIn("error", r, f"{_action}: {r.get('error')}")
        return r

    def save(self, ch, **values):
        f = self.ok("planplus.form", path=self.p, ch=ch)
        return self.ok("planplus.save", path=self.p, ch=ch, values=values, stamp=f["stamp"])

    def data(self):
        return planning._norm_plan(parse_yaml(self.plan_bytes().decode("utf-8-sig"), "plan.yaml"))


class PlanWrites(Base):
    """outline/plan.yaml: only the edited chapter's block changes."""

    VARIANTS = {"lf": lambda t: t.encode("utf-8"),
                "crlf": lambda t: t.replace("\n", "\r\n").encode("utf-8"),
                "bom": lambda t: b"\xef\xbb\xbf" + t.replace("\n", "\r\n").encode("utf-8"),
                "no-final-newline": lambda t: t.rstrip("\n").encode("utf-8")}

    def check_outside(self, variant, ch, block, values):
        enc = self.VARIANTS[variant]
        before = enc(PLAN)
        (self.book / "outline" / "plan.yaml").write_bytes(before)
        self.save(ch, **values)
        after = self.plan_bytes()
        nl = b"\r\n" if b"\r\n" in before else b"\n"
        cut = block.encode("utf-8").replace(b"\n", nl)
        at = before.index(cut)
        head, tail = before[:at], before[at + len(cut):]
        self.assertTrue(after.startswith(head), f"{variant}: bytes before chapter {ch} changed")
        self.assertTrue(after.endswith(tail), f"{variant}: bytes after chapter {ch} changed")
        if nl == b"\r\n":
            self.assertEqual(after.count(b"\n"), after.count(b"\r\n"), "a bare LF got into a CRLF file")
        else:
            self.assertNotIn(b"\r", after)
        return after[len(head):len(after) - len(tail)].decode("utf-8")

    def test_every_field_keeps_every_other_byte_and_comment(self):
        values = {"pov": "mei-ling", "cast": ["lin-feng", "mei-ling"], "beats": "New beat\nSecond beat",
                  "threads": ["sword-oath"], "goal": "Burn the letter", "dread": "Someone watches",
                  "payoff_type": "reveal", "hook_type": "threat", "seeded_details": "a torn page",
                  "props": "Azure Peak", "notes": "Fresh note\nwith two lines", "words": "1400", "clash": "x"}
        for variant in self.VARIANTS:
            with self.subTest(variant):
                new = self.check_outside(variant, 5, BLOCK5, values)
                for comment in ("# the grave chapter", "# whose eyes", "# about the cast", "# first beat",
                                "# between the beats", "# inline"):
                    self.assertIn(comment, new)
                self.assertIn("turn: Elder Qin hired him", new)
                self.assertIn("rests_on: [{ch: 3, quote: a quote}]", new)
                d = self.data()
                self.assertEqual(d[5]["beats"], ["New beat", "Second beat"])
                self.assertEqual(d[5]["notes"], "Fresh note\nwith two lines")
                self.assertEqual(d[5]["words"], 1400)
                self.assertEqual(d[5]["turn"], "Elder Qin hired him")

    def test_one_field_changes_one_line(self):
        new = self.check_outside("crlf", 5, BLOCK5, {"goal": "Burn the letter"})
        self.assertEqual(new.replace("\r\n", "\n"),
                         BLOCK5.replace("goal: Find the letter # inline", "goal: Burn the letter # inline"))

    def test_emptied_fields_leave_their_comments(self):
        new = self.check_outside("lf", 5, BLOCK5, {"pov": "", "cast": [], "beats": "", "notes": ""})
        for comment in ("# whose eyes", "# about the cast", "# first beat", "# between the beats"):
            self.assertIn(comment, new)
        d = self.data()[5]
        self.assertFalse({"pov", "cast", "beats", "notes"} & set(d))
        self.assertEqual(d["goal"], "Find the letter")

    def test_other_block_shapes(self):
        for variant in self.VARIANTS:
            with self.subTest(variant):
                if variant == "no-final-newline":
                    continue
                self.check_outside(variant, 6, BLOCK6, {"goal": "Burn it"})       # one-line {flow} block
                self.assertEqual(self.data()[6], {"goal": "Burn it", "payoff_type": "none"})
                new = self.check_outside(variant, 8, BLOCK8.lstrip("\n"), {"goal": "New", "clash": "c"})
                self.assertIn("    clash: c", new)                                  # the block's own indent

    def test_last_block_of_a_file_without_a_final_newline(self):
        text = "5:\n  goal: a\n6:\n  goal: b"
        self.write_plan(text)
        self.save(6, goal="c")
        self.assertEqual(self.plan_bytes(), b"5:\n  goal: a\n6:\n  goal: c")

    def test_new_chapter_blocks_go_in_order_and_touch_nothing(self):
        for variant in self.VARIANTS:
            for ch in (7, 9, 30):
                with self.subTest(variant=variant, ch=ch):
                    before = self.VARIANTS[variant](PLAN)
                    (self.book / "outline" / "plan.yaml").write_bytes(before)
                    self.save(ch, goal=f"Goal {ch}", cast=["lin-feng"])
                    after = self.plan_bytes()
                    i = 0                                     # the old bytes are all there, in one or two pieces
                    while i < len(before) and before[i] == after[i]:
                        i += 1
                    self.assertTrue(after.endswith(before[i:]) or (i == len(before)),
                                    "adding a block changed other bytes")
                    self.assertEqual(self.data()[ch], {"goal": f"Goal {ch}", "cast": ["lin-feng"]})
                    order = [int(line.split(":")[0]) for line in after.decode("utf-8-sig").splitlines()
                             if line[:1].isdigit()]
                    self.assertEqual(order, sorted(order))
                    self.assertTrue(after.decode("utf-8-sig").startswith("# The plan."))

    def test_first_chapter_goes_under_the_header(self):
        self.write_plan("# header\n\n9:\n  goal: a\n")
        self.save(5, goal="b")
        self.assertEqual(self.plan_bytes(), b"# header\n\n5:\n  goal: b\n9:\n  goal: a\n")

    def test_no_plan_file_yet(self):
        (self.book / "outline" / "plan.yaml").unlink()
        self.save(5, goal="start", beats="one")
        self.assertEqual(self.data()[5], {"goal": "start", "beats": ["one"]})

    def test_undo_and_stale_stamp(self):
        before = self.plan_bytes()
        r = self.save(5, goal="changed")
        self.assertIn("error", self.x("planplus.undo", path=self.p, version=r["version"], stamp="1:2"))
        self.ok("planplus.undo", path=self.p, version=r["version"], stamp=r["stamp"])
        self.assertEqual(self.plan_bytes(), before)
        f = self.ok("planplus.form", path=self.p, ch=5)
        self.write_plan(PLAN + "# edited by hand\n")
        self.assertIn("error", self.x("planplus.save", path=self.p, ch=5, values={"goal": "z"}, stamp=f["stamp"]))
        self.assertIn(b"# edited by hand", self.plan_bytes())
        self.assertNotIn(b"goal: z", self.plan_bytes())
        self.assertIn("error", self.x("planplus.save", path=self.p, ch=5, values={"goal": "z"}))

    def test_blocks_it_cannot_change_safely_are_refused(self):
        cases = ["5: {goal: a,   # keep me\n    pov: b}\n",            # comment inside a flow block
                 "base: &b {goal: a}\n5:\n  <<: *b\n  pov: c\n",        # merge keys and anchors
                 "{5: {goal: a}}\n",                                      # the whole file in flow style
                 "5:\n  goal: [unclosed\n"]                               # not readable at all
        for text in cases:
            with self.subTest(text):
                self.write_plan(text)
                before = self.plan_bytes()
                f = self.x("planplus.form", path=self.p, ch=5)
                r = self.x("planplus.save", path=self.p, ch=5, values={"goal": "new"}, stamp=f.get("stamp") or "")
                if "error" not in r:                              # allowed only if the result is exactly right
                    self.assertEqual(self.data()[5]["goal"], "new")
                else:
                    self.assertEqual(self.plan_bytes(), before)

    def test_generator_book_is_never_written(self):
        (self.book / "outline" / "make_outline.py").write_text("# writes plan.yaml\n", encoding="utf-8")
        before, mtime = self.plan_bytes(), (self.book / "outline" / "plan.yaml").stat().st_mtime_ns
        f = self.ok("planplus.form", path=self.p, ch=5)
        self.assertTrue(f["generator"])
        pv = self.ok("planplus.preview", path=self.p, ch=5, values={"goal": "x"})
        self.assertEqual(pv["will"], "proposal")
        r = self.ok("planplus.save", path=self.p, ch=5, values={"goal": "x"}, stamp=f["stamp"])
        self.assertTrue(r["proposal"])
        self.ok("planplus.save", path=self.p, ch=30, values={"goal": "new one"}, stamp=f["stamp"])
        self.assertIn("error", self.x("planplus.undo", path=self.p, version="anything", stamp=f["stamp"]))
        self.assertEqual(self.plan_bytes(), before)
        self.assertEqual((self.book / "outline" / "plan.yaml").stat().st_mtime_ns, mtime)
        boards = store.read(self.book / "app" / "boards.json", {})
        self.assertEqual([p["kind"] for p in boards["proposals"]], ["chapter", "chapter"])
        self.assertEqual(boards["proposals"][0]["entry"]["goal"], "x")


class Form(Base):
    def test_form_shows_fields_extras_and_names(self):
        f = self.ok("planplus.form", path=self.p)
        self.assertEqual(f["ch"], 5)
        self.assertEqual(f["fields"]["cast"], ["lin-feng"])
        self.assertEqual(f["fields"]["threads"], ["masked-man"])
        self.assertEqual({x["key"] for x in f["extra"]}, {"turn", "rests_on"})
        self.assertIn("lin-feng", [e["id"] for e in f["entities"]])
        self.assertIn(30, self.ok("planplus.form", path=self.p, ch=30)["chapters"])
        self.assertEqual(self.ok("planplus.form", path=self.p, ch=2)["ch"], 5)      # a written chapter is not offered

    def test_names_are_resolved_and_unchanged_values_write_nothing(self):
        e = {x["id"]: x["name"] for x in self.ok("planplus.form", path=self.p)["entities"]}
        self.save(5, cast=[e["lin-feng"], e["mei-ling"].lower()], pov=e["mei-ling"])
        self.assertEqual(self.data()[5]["cast"], ["lin-feng", "mei-ling"])
        self.assertEqual(self.data()[5]["pov"], "mei-ling")
        f = self.ok("planplus.form", path=self.p, ch=5)
        before = self.plan_bytes()
        r = self.x("planplus.save", path=self.p, ch=5, values=f["fields"], stamp=f["stamp"])
        self.assertIn("othing was changed", r["error"])
        self.assertEqual(self.plan_bytes(), before)

    def test_live_checks_come_from_lint(self):
        r = self.ok("planplus.check", path=self.p, ch=5, values={"cast": ["nobody-here"], "threads": ["no-such"]})
        codes = {w["code"] for w in r["warnings"]}
        self.assertIn("outline-unknown-id", codes)
        self.assertIn("plan-unknown-thread", codes)
        r = self.ok("planplus.check", path=self.p, ch=5, values={"goal": ""})
        self.assertIn("no-goal", {w["code"] for w in r["warnings"]})
        r = self.ok("planplus.check", path=self.p, ch=7, values={"hook_type": "not-a-hook", "goal": "g"})
        self.assertTrue(any("hook" in w["code"] for w in r["warnings"]), r["warnings"])
        self.assertEqual(self.plan_bytes(), PLAN.encode())                          # a check writes nothing

    def test_a_field_the_form_cannot_hold_is_never_cut(self):
        many = "".join(f"    - beat {i}\n" for i in range(70))
        for key, block, new in (("notes", "  notes: " + "x" * 5000 + "\n", "short"),
                                ("beats", "  beats:\n" + many, ["one"]),
                                ("beats", "  beats:\n    - The door opens: nobody there\n", ["one"]),
                                ("props", "  props:\n    - |\n      two\n      lines\n", ["one"])):
            with self.subTest(block[:40]):
                self.write_plan("5:\n  goal: a\n" + block)
                before, f = self.plan_bytes(), self.ok("planplus.form", path=self.p, ch=5)
                self.assertEqual(list(f["locked"]), [key])
                r = self.x("planplus.save", path=self.p, ch=5, values={key: new}, stamp=f["stamp"])
                self.assertIn("plan.yaml", r["error"])
                self.assertEqual(self.plan_bytes(), before)
                self.ok("planplus.save", path=self.p, ch=5, values={"goal": "b"}, stamp=f["stamp"])
                self.assertEqual(self.plan_bytes(), before.replace(b"goal: a", b"goal: b"))
        f = self.ok("planplus.form", path=self.p, ch=5)
        r = self.x("planplus.save", path=self.p, ch=5, values={"goal": "x" * 4001}, stamp=f["stamp"])
        self.assertIn("too long", r["error"])

    def test_wrong_input(self):
        bad = [dict(ch=2, values={"goal": "g"}), dict(ch="abc", values={"goal": "g"}), dict(ch=0, values={}),
               dict(ch=5, values="goal"), dict(ch=5, values={"turn": "x"}), dict(ch=5, values={"goal": {"a": 1}}),
               dict(ch=5, values={"cast": [{"a": 1}]}), dict(ch=5, values={"words": "lots"}),
               dict(ch=5, values={"words": 5}), dict(ch=10 ** 9, values={"goal": "g"})]
        for a in bad:
            with self.subTest(a):
                self.assertIn("error", self.x("planplus.preview", path=self.p, **a))
        self.assertIn("error", self.x("planplus.form", path=str(self.tmp / "nope")))
        self.assertEqual(self.plan_bytes(), PLAN.encode())


class Payoffs(Base):
    def add_threads(self):
        ths = "".join(f"    - {{id: c{i}, title: Crowd {i}, kind: mystery, due: [10, {20 + i}]}}\n" for i in range(8))
        (self.book / "facts" / "0005.yaml").write_text(
            "chapter: 5\ntitle: Five\nsummary: x\nthreads:\n  open:\n" + ths +
            "    - {id: far, title: Far one, kind: mystery, due: [200, 210]}\n"
            "    - {id: loose, title: No due one, kind: mystery}\n"
            "    - {id: late, title: Late one, kind: mystery, due: 5}\n", encoding="utf-8")
        (self.book / "chapters" / "0005.md").write_text("Lin Feng waits.\n", encoding="utf-8")

    def test_calendar_bars_lanes_and_findings(self):
        self.add_threads()
        d = self.ok("planplus.calendar", path=self.p, n=5)
        ids = [b["id"] for b in d["bars"]]
        self.assertIn("masked-man", ids)
        self.assertNotIn("pendant-secret", ids)                                     # closed in ch 4
        self.assertEqual([x["id"] for x in d["nodue"]], ["loose"])
        self.assertEqual([x["id"] for x in d["overdue"]], ["late"])
        for a in d["bars"]:
            for b in d["bars"]:
                if a is not b and a["lane"] == b["lane"]:
                    self.assertTrue(a["hi"] <= max(b["lo"], 5) or b["hi"] <= max(a["lo"], 5) or
                                    a["hi"] < b["lo"] or b["hi"] < a["lo"], (a, b))
        self.assertGreaterEqual(d["crowds"][0]["count"], 8)
        self.assertTrue(any(g["from"] < 100 < g["to"] for g in d["gaps"]), d["gaps"])
        self.assertEqual(d["end"], 210)
        self.assertGreater(max(d["density"]["ys"]), 0)
        self.ok("planplus.gap_set", path=self.p, gap=500)
        self.assertEqual(self.ok("planplus.calendar", path=self.p, n=5)["gaps"], [])
        for bad in (1, "x", 10 ** 6):
            self.assertIn("error", self.x("planplus.gap_set", path=self.p, gap=bad))

    def test_subplots(self):
        d = self.ok("planplus.subplots", path=self.p, n=4)
        rows = {r["id"]: r for r in d["rows"]}
        self.assertEqual(len(d["cols"]), 4)
        self.assertEqual(d["rows"][-1]["id"], "pendant-secret")                     # closed ones last
        cells = dict(rows["pendant-secret"]["cells"])
        self.assertIn("open", cells[0])
        self.assertIn("paid", cells[3])
        self.assertIn(5, d["planned"])
        self.assertEqual(dict(rows["masked-man"]["cells"])[4], {"plan": 1})
        self.assertEqual(self.ok("planplus.subplots", path=self.p, n=2)["rows"][0]["closed"], None)
        y = self.book / "book.yaml"
        y.write_text(y.read_text(encoding="utf-8") + "\nstale_thread_after: 1\n", encoding="utf-8")
        rows = {r["id"]: r for r in self.ok("planplus.subplots", path=self.p, n=4)["rows"]}
        self.assertEqual(rows["sword-oath"]["quiet"], 2)

    def test_ending_checklist_saves_and_never_writes_canon(self):
        canon = {f: f.read_bytes() for d in ("facts", "canon", "outline") for f in (self.book / d).rglob("*") if f.is_file()}
        d = self.ok("planplus.ending", path=self.p, n=4)
        keys = {x["key"]: x for x in d["items"]}
        self.assertIn("t:sword-oath", keys)
        self.assertNotIn("s:wu-identity", keys)                                   # the reader learns it in ch 3
        self.assertIn("s:wu-identity", [x["key"] for x in self.ok("planplus.ending", path=self.p, n=2)["items"]])
        self.assertTrue(any(k.startswith("q:2:") for k in keys))
        self.assertNotIn("t:pendant-secret", keys)
        undecided = d["totals"]["undecided"]
        self.assertEqual(undecided, len(d["items"]))
        self.ok("planplus.ending_set", path=self.p, key="t:sword-oath", choice="pay", ch=40, note="at the peak", n=4)
        d = self.ok("planplus.ending", path=self.p, n=4)
        self.assertEqual(d["totals"]["undecided"], undecided - 1)
        self.assertEqual(d["totals"]["pay"], 1)
        for bad in (dict(key="t:sword-oath", choice="pay", ch=3), dict(key="t:sword-oath", choice="pay", ch="2.5"),
                    dict(key="t:sword-oath", choice="maybe"), dict(key="t:nothing", choice="pay")):
            self.assertIn("error", self.x("planplus.ending_set", path=self.p, n=4, **bad), bad)
        self.ok("planplus.ending_set", path=self.p, key="t:pendant-secret", choice="pay", ch=4, n=3)
        done = {x["key"]: x for x in self.ok("planplus.ending", path=self.p, n=4)["items"]}["t:pendant-secret"]
        self.assertEqual(done["done"], 4)                                           # closed in the facts later
        self.ok("planplus.ending_set", path=self.p, key="t:sword-oath", n=4)
        self.assertEqual(self.ok("planplus.ending", path=self.p, n=4)["totals"]["pay"], 0)
        self.assertEqual(canon, {f: f.read_bytes() for f in canon})

    def test_slider_at_zero(self):
        for a in ("planplus.calendar", "planplus.subplots", "planplus.ending", "planplus.seeds", "planplus.bank",
                  "planplus.form"):
            self.ok(a, path=self.p, n=0)
        self.assertEqual(self.ok("planplus.subplots", path=self.p, n=0)["rows"], [])
        self.assertEqual(self.ok("planplus.calendar", path=self.p, n=0)["bars"], [])


class Seeds(Base):
    def test_found_probably_missing_and_links(self):
        self.write_plan("1:\n  seeded_details: [a warm jade pendant, the pendant is green, a silver dragon boat]\n")
        (self.book / "chapters" / "0002.md").write_text(
            "He held a warm jade pendant.\n\nThe cracked green stone of the pendant shone.\n", encoding="utf-8")
        rows = {r["text"]: r for r in self.ok("planplus.seeds", path=self.p, n=4)["rows"]}
        self.assertEqual(rows["a warm jade pendant"]["where"], "found")
        self.assertEqual(rows["the pendant is green"]["where"], "probably")
        self.assertEqual(rows["a silver dragon boat"]["where"], "no")
        key = rows["a warm jade pendant"]["key"]
        self.ok("planplus.seed_link", path=self.p, key=key, pay_ch=3)
        self.ok("planplus.seed_link", path=self.p, key=rows["a silver dragon boat"]["key"], thread="masked-man")
        rows = {r["text"]: r for r in self.ok("planplus.seeds", path=self.p, n=4)["rows"]}
        self.assertTrue(rows["a warm jade pendant"]["paid"])
        self.assertTrue(rows["a silver dragon boat"]["linked"] and not rows["a silver dragon boat"]["paid"])
        self.write_plan("1:\n  seeded_details: [a warm jade pendant stone]\n")           # the plan was edited
        rows = self.ok("planplus.seeds", path=self.p, n=4)["rows"]
        kept = [r for r in rows if r["changed"]]
        self.assertEqual(sorted(r["text"] for r in kept), ["a silver dragon boat", "a warm jade pendant"])
        self.ok("planplus.seed_unlink", path=self.p, key=key)
        self.assertEqual(len(self.ok("planplus.seeds", path=self.p, n=4)["rows"]), 2)
        for bad in (dict(key="9:abc", pay_ch=3), dict(key=kept[0]["key"], pay_ch=0), dict(key=kept[0]["key"]),
                    dict(key=kept[0]["key"], thread="nope")):
            self.assertIn("error", self.x("planplus.seed_link", path=self.p, **bad), bad)


class Bank(Base):
    def test_add_edit_use_delete(self):
        r = self.ok("planplus.bank_save", path=self.p,
                    item={"text": " A joke about soup ", "kind": "joke", "tags": "food, masked-man, food",
                          "people": ["lin-feng"]})
        x = self.ok("planplus.bank", path=self.p, n=4)["items"][0]
        self.assertEqual((x["text"], x["kind"], x["tags"], x["people"]),
                         ("A joke about soup", "joke", ["food", "masked-man"], ["lin-feng"]))
        self.ok("planplus.bank_save", path=self.p, item={**x, "text": "Better soup"})
        self.ok("planplus.bank_used", path=self.p, id=r["id"], ch=3)
        d = self.ok("planplus.bank", path=self.p, n=4)
        self.assertEqual((len(d["items"]), d["items"][0]["text"], d["items"][0]["used"]), (1, "Better soup", 3))
        self.assertTrue(self.ok("planplus.bank", path=self.p, n=2)["items"][0]["later"])
        self.assertEqual(self.ok("planplus.form", path=self.p)["bank"], [])          # used ones are not offered
        self.ok("planplus.bank_used", path=self.p, id=r["id"], ch="")
        self.assertEqual(len(self.ok("planplus.form", path=self.p)["bank"]), 1)
        self.assertEqual(self.plan_bytes(), PLAN.encode())
        self.ok("planplus.bank_delete", path=self.p, id=r["id"])
        self.assertEqual(self.ok("planplus.bank", path=self.p)["items"], [])
        for a, args in (("planplus.bank_save", dict(item={"text": "  "})), ("planplus.bank_save", dict(item="x")),
                        ("planplus.bank_save", dict(item={"text": "a", "kind": "poem"})),
                        ("planplus.bank_save", dict(item={"text": "a", "arc": "no-arc"})),
                        ("planplus.bank_save", dict(item={"id": "gone", "text": "a"})),
                        ("planplus.bank_used", dict(id="gone")), ("planplus.bank_delete", dict(id="gone"))):
            self.assertIn("error", self.x(a, path=self.p, **args), (a, args))


class EmptyAndBig(Base):
    def test_empty_book(self):
        empty = self.books / "empty"
        empty.mkdir()
        (empty / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        for d in ("chapters", "facts", "canon", "outline", "summaries"):
            (empty / d).mkdir()
        self.listed.append(empty)
        p = str(empty)
        for a in ("planplus.calendar", "planplus.subplots", "planplus.ending", "planplus.seeds", "planplus.bank"):
            self.ok(a, path=p)
        f = self.ok("planplus.form", path=p)
        self.assertEqual((f["ch"], f["planned"], f["threads"], f["entities"]), (1, False, [], []))
        self.ok("planplus.save", path=p, ch=1, values={"goal": "begin"}, stamp=f["stamp"])
        self.assertEqual((empty / "outline" / "plan.yaml").read_text(encoding="utf-8"), "1:\n  goal: begin\n")

    def test_the_big_book_is_fast(self):
        big = self.books / "big"
        big.mkdir()
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        (big / "outline" / "plan.yaml").write_text(
            "".join(f"{c}:\n  goal: g{c}\n  hook_type: question\n  payoff_type: setup\n"
                    f"  seeded_details: [a sword for Char{c % 9}]\n" for c in range(1150, 1261)), encoding="utf-8")
        self.listed.append(big)
        p = str(big)
        t = time.perf_counter()
        self.ok("planplus.bank", path=p)                       # reads the book and replays it, once
        base = max(1.0, time.perf_counter() - t)
        timed = {}
        for name, args in (("calendar", {}), ("subplots", {}), ("ending", {}), ("seeds", {}), ("form", {"ch": 1201}),
                           ("check", {"ch": 1201, "values": {"goal": "g", "cast": ["c1"]}})):
            self.ok("planplus." + name, path=p, **args)        # the first call may read chapter files
            t = time.perf_counter()
            r = self.ok("planplus." + name, path=p, **args)
            timed[name] = time.perf_counter() - t
        slow = {k: round(v, 2) for k, v in timed.items() if v > 1.0}
        if slow:                                               # a loaded PC: compare with the plan board instead
            t = time.perf_counter()
            self.ok("plan.hooks", path=p)
            ref = max(base, time.perf_counter() - t)
            self.assertTrue(all(v < 2 * ref for v in slow.values()), (slow, ref))


class Page(unittest.TestCase):
    def test_every_action_the_page_calls_exists(self):
        import re
        js = PAGE.read_text(encoding="utf-8")
        names = set(re.findall(r'"(planplus\.[a-z_]+)"', js))
        names |= {"planplus." + n for n in ("calendar", "subplots", "ending")}
        missing = names - set(features.actions() if hasattr(features, "actions") else features.ACTIONS)
        self.assertEqual(missing, set())
        self.assertNotIn("\u2014", js)


if __name__ == "__main__":
    unittest.main()
