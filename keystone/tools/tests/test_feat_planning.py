"""Package C (planning): plan board reorder with preview and apply, generator proposals, tension, hook and payoff
strips, promises at a chapter, the idea vault and what-if branches. Everything runs on temp copies of the demo book."""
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
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, features, lint as lintmod  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import planning, store  # noqa: E402
from novelkit.model import Story  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page" / "30-planning.js"

PLAN = """# Plan for the demo copy. This comment must survive a reorder.
5:
  pov: lin-feng
  cast: [lin-feng]
  beats: [Lin Feng visits Old Wu's grave with Mei Ling, finds the letter]
  threads: [masked-man]
  goal: Find the letter   # inline comment on 5
  payoff_type: setup
  hook_type: question
6:
  title: The Second Seal
  goal: Open the letter
  payoff_type: none
  hook_type: question
  seeded_details: [the letter has a second seal]
7:
  goal: Meet Elder Qin
  payoff_type: setup
  hook_type: threat
  threads: [sword-oath]
  notes: Pays off what ch 6 planted.
8:
  goal: The masked man returns
  payoff_type: reveal
  hook_type: cliffhanger
  turn: Elder Qin hired the masked man
  rests_on: [{ch: 3, quote: a quote}, {ch: 6, quote: the second seal}]
9:
  goal: Mei Ling leaves
  payoff_type: bond
  hook_type: decision
  loss: {who: lin-feng, lost: old-wu, kind: grief}
"""


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-plan-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        (self.book / "outline" / "plan.yaml").write_text(PLAN, encoding="utf-8", newline="\n")
        self.gen_book = self.books / "demo-gen"
        shutil.copytree(self.book, self.gen_book)
        (self.gen_book / "outline" / "make_outline.py").write_text("# writes outline/plan.yaml\n", encoding="utf-8")
        self.ideas = self.tmp / "ideas"
        self.ideas.mkdir()
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", return_value=[self.book, self.gen_book]),
                        mock.patch.object(planning, "IDEAS_DIR", self.ideas)]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.p = str(self.book)

    def tearDown(self):
        for p in self.patches:
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, _action, **args):
        return self.api.x(_action, args)

    def ok(self, _action, **args):
        r = self.x(_action, **args)
        self.assertNotIn("error", r, f"{_action}: {r.get('error')}")
        return r


class BoardTests(Base):
    def test_board_cards_states_and_arcs(self):
        b = self.ok("plan.board", path=self.p)
        cards = {c["n"]: c for c in b["cards"]}
        self.assertEqual(sorted(cards), list(range(1, 10)))
        self.assertEqual(cards[1]["state"], "ingested")
        self.assertGreater(cards[1]["words"], 0)
        self.assertEqual(cards[7]["state"], "planned")
        self.assertEqual(cards[7]["target"], 3000)  # words_per_chapter of the demo
        self.assertEqual(cards[6]["title"], "The Second Seal")
        self.assertEqual(cards[3]["arc"], "grove")
        self.assertEqual(b["movable"], [5, 6, 7, 8, 9])
        self.assertIsNone(b["generator"])
        self.assertTrue(b["stamp"])

    def test_wrong_order_is_refused(self):
        for bad in ([5, 6, 7, 8], [5, 6, 7, 8, 8], [1, 5, 6, 7, 8], "5,6", [5, 6, 7, 8, "x"]):
            self.assertIn("error", self.x("plan.preview", path=self.p, order=bad), bad)
        self.assertIn("error", self.x("plan.board", path=str(self.tmp)))  # not a listed book

    def test_preview_warns_and_writes_nothing(self):
        before = (self.book / "outline" / "plan.yaml").read_text(encoding="utf-8")
        r = self.ok("plan.preview", path=self.p, order=[5, 7, 6, 9, 8])
        self.assertEqual(r["mapping"], [{"from": 7, "to": 6}, {"from": 6, "to": 7}, {"from": 9, "to": 8}, {"from": 8, "to": 9}])
        text = " ".join(w["text"] for w in r["warnings"])
        self.assertIn("second seal", text)                 # seeded detail moves
        self.assertIn("planned turn", text)                # turn moves
        self.assertIn("planned loss", text)                # loss moves, bonds counted
        self.assertIn("mentions chapter 6", text)          # free text that names a moved chapter
        self.assertIn("rests on ch 6, which becomes ch 7", text)
        self.assertEqual(r["will"], "write")
        self.assertTrue(r["kept_comments"])
        self.assertTrue(any(l.startswith("+") for l in r["diff"]["lines"]))
        self.assertEqual((self.book / "outline" / "plan.yaml").read_text(encoding="utf-8"), before)

    def test_thread_due_window_warning(self):
        # ch 5 works on masked-man (due 20-80) ... move the sword-oath chapter (7, due by 40) - fine; make a due window
        plan = (self.book / "outline" / "plan.yaml").read_text(encoding="utf-8")
        f = self.book / "facts" / "0003.yaml"
        f.write_text(f.read_text(encoding="utf-8").replace("due: [20, 80]", "due: [5, 7]"), encoding="utf-8")
        r = self.ok("plan.preview", path=self.p, order=[9, 6, 7, 8, 5])
        self.assertTrue(any("outside the due window" in w["text"] and w["level"] == "warn" for w in r["warnings"]))
        self.assertEqual((self.book / "outline" / "plan.yaml").read_text(encoding="utf-8"), plan)

    def test_apply_renumbers_keeps_comments_and_history(self):
        r = self.ok("plan.preview", path=self.p, order=[5, 7, 6, 8, 9])
        self.assertIn("error", self.x("plan.apply", path=self.p, order=[5, 7, 6, 8, 9], stamp="1:1"))  # stale stamp
        a = self.ok("plan.apply", path=self.p, order=[5, 7, 6, 8, 9], stamp=r["stamp"])
        self.assertFalse(a["proposal"])
        text = (self.book / "outline" / "plan.yaml").read_text(encoding="utf-8")
        self.assertIn("This comment must survive", text)
        self.assertIn("# inline comment on 5", text)
        plan = Book(self.book).plan()
        self.assertEqual(plan[6]["goal"], "Meet Elder Qin")
        self.assertEqual(plan[7]["title"], "The Second Seal")
        self.assertEqual([x["ch"] for x in plan[8]["rests_on"]], [3, 7])  # the reference followed ch 6 -> 7
        self.assertEqual(list(plan), sorted(plan))
        from novelkit.features import history
        self.assertTrue(history.versions(self.book / "outline" / "plan.yaml"))
        # the old stamp is now stale: applying again is refused
        self.assertIn("error", self.x("plan.apply", path=self.p, order=[5, 7, 6, 8, 9], stamp=r["stamp"]))

    def test_generator_book_saves_a_proposal_and_leaves_plan_alone(self):
        g = str(self.gen_book)
        before = (self.gen_book / "outline" / "plan.yaml").read_bytes()
        b = self.ok("plan.board", path=g)
        self.assertEqual(b["generator"], "outline/make_outline.py")
        r = self.ok("plan.preview", path=g, order=[6, 5, 7, 8, 9])
        self.assertEqual(r["will"], "proposal")
        a = self.ok("plan.apply", path=g, order=[6, 5, 7, 8, 9], stamp=r["stamp"])
        self.assertTrue(a["proposal"])
        self.assertIn("make_outline.py", a["message"])
        self.assertEqual((self.gen_book / "outline" / "plan.yaml").read_bytes(), before)
        boards = json.loads((self.gen_book / "app" / "boards.json").read_text(encoding="utf-8"))
        self.assertEqual(boards["proposals"][-1]["order"], [6, 5, 7, 8, 9])
        self.assertEqual(len(self.ok("plan.board", path=g)["proposals"]), 1)
        self.ok("plan.proposal_clear", path=g)
        self.assertEqual(self.ok("plan.board", path=g)["proposals"], [])

    def test_generator_found_anywhere_under_the_book(self):
        (self.gen_book / "outline" / "make_outline.py").unlink()
        (self.gen_book / "briefs" / "old").mkdir(parents=True)
        (self.gen_book / "briefs" / "old" / "make_outline.py").write_text("#\n", encoding="utf-8")
        self.assertEqual(self.ok("plan.board", path=str(self.gen_book))["generator"], "briefs/old/make_outline.py")

    def test_rebuild_falls_back_when_a_block_is_odd(self):
        text = "# head\n5: {goal: a}\n6:\n  goal: b\n"
        out, kept = planning.rebuild(text, {5: {"goal": "b"}, 6: {"goal": "a"}}, {5: 6, 6: 5})
        self.assertTrue(out.startswith("# head"))
        self.assertEqual(planning._norm_plan(__import__("yaml").safe_load(out)), {5: {"goal": "b"}, 6: {"goal": "a"}})


class TensionHooksTests(Base):
    def test_tension_from_fields_manual_override_and_flat(self):
        t = self.ok("plan.tension", path=self.p, n=4)
        rows = {r["ch"]: r for r in t["rows"]}
        self.assertEqual(rows[8]["raw"], 4 + 5 + 2)  # reveal 4 + cliffhanger 5 + turn 2
        self.assertEqual(rows[8]["auto"], round(11 * 10 / 15, 1))  # scaled to 0-10, not cut off
        self.assertTrue(any(p[0] == "turn" for p in rows[8]["parts"]))
        self.assertIn("payoff", t["weights"])
        self.assertIn("error", self.x("plan.tension_set", path=self.p, ch=6, value=11))
        self.assertIn("error", self.x("plan.tension_set", path=self.p, ch=6, value="lots"))
        self.ok("plan.tension_set", path=self.p, ch=6, value=7)
        rows = {r["ch"]: r for r in self.ok("plan.tension", path=self.p, n=4)["rows"]}
        self.assertEqual(rows[6]["value"], 7)
        self.assertEqual(rows[6]["manual"], 7)
        self.ok("plan.tension_set", path=self.p, ch=6, value=None)
        rows = {r["ch"]: r for r in self.ok("plan.tension", path=self.p, n=4)["rows"]}
        self.assertIsNone(rows[6]["manual"])
        self.assertEqual(planning.flat_runs([(1, 2), (2, 2), (3, 3), (4, 2), (5, 9), (6, 9)]), [[1, 4]])
        self.assertEqual(planning.flat_runs([(1, 2), (2, 2), (4, 2), (5, 2)]), [])  # a gap breaks the run

    def test_tension_is_scaled_labelled_and_a_rating_wins(self):
        self.assertEqual(planning.TENSION_SCALE, 15)
        self.assertEqual(planning.tension_score(9), 6.0)
        self.assertEqual(planning.tension_score(13), 8.7)
        self.assertEqual(planning.tension_score(30), 10.0)
        self.assertEqual(planning.tension_score(0), 0.0)
        self.assertLess(planning.tension_score(1), planning.FLAT_SPREAD + 1e-9)  # one raw point still fits a flat run
        t = self.ok("plan.tension", path=self.p, n=4)
        self.assertIn("estimate", t["estimate_note"])
        self.assertIn("not a reader's rating", t["estimate_note"])
        rows = {r["ch"]: r for r in t["rows"]}
        self.assertTrue(all(r["value"] is None or 0 <= r["value"] <= 10 for r in rows.values()))
        self.assertEqual(rows[8]["kind"], "plan estimate")  # not written yet: fewer inputs
        written = [r for r in rows.values() if r["from"] == "written"]
        self.assertTrue(written and all(r["kind"] == "estimate" for r in written))
        self.ok("plan.tension_set", path=self.p, ch=1, value=6)
        r1 = {r["ch"]: r for r in self.ok("plan.tension", path=self.p, n=4)["rows"]}[1]
        self.assertEqual((r1["value"], r1["manual"], r1["kind"]), (6, 6, "rated"))
        self.assertEqual(r1["auto"], rows[1]["auto"])  # the estimate stays next to the rating
        # the file keeps the plain format the user's real tension.json has
        self.assertEqual(json.loads((self.book / "app" / "tension.json").read_text(encoding="utf-8")),
                         {"values": {"1": 6.0}})
        js = PAGE.read_text(encoding="utf-8")
        for needle in ("data-pl-rate", "estimate_note", "dots:pts", "Rate chapter", "oaplRClr"):
            self.assertIn(needle, js)

    def test_slider_zero_uses_only_the_plan(self):
        t = self.ok("plan.tension", path=self.p, n=0)
        self.assertTrue(all(r["from"] != "written" for r in t["rows"]))
        h = self.ok("plan.hooks", path=self.p, n=0)
        self.assertTrue(all(r["hook_from"] != "written" for r in h["rows"]))

    def test_hook_marks_match_lint(self):
        h = self.ok("plan.hooks", path=self.p)
        book = Book(self.book)
        issues = lintmod._craft_issues(book)
        self.assertEqual(sorted(i.ch for i in issues if i.code == "hook-repeat"), h["marks"]["repeat"])
        self.assertEqual(sorted(i.ch for i in issues if i.code == "payoff-drought"), [d[1] for d in h["marks"]["droughts"]])
        self.assertIn(6, h["marks"]["repeat"])  # 5 and 6 both end on a question
        self.assertTrue(h["hook_types"])


class PromiseTests(Base):
    def test_promises_follow_the_slider(self):
        at2 = self.ok("plan.promises", path=self.p, n=2)
        ids = [x["id"] for x in at2["items"] if x["kind"] == "thread"]
        self.assertEqual(set(ids), {"pendant-secret", "sword-oath"})      # masked-man opens in ch 3
        self.assertTrue(any(x["kind"] == "oath" for x in at2["items"]))   # the sword oath quote
        at4 = self.ok("plan.promises", path=self.p, n=4)
        ids4 = [x["id"] for x in at4["items"] if x["kind"] == "thread"]
        self.assertNotIn("pendant-secret", ids4)                        # closed in ch 4
        self.assertIn("masked-man", ids4)
        mm = next(x for x in at4["items"] if x["id"] == "masked-man")
        self.assertEqual(mm["age"], 1)
        self.assertEqual(mm["planned_in"], [5])
        self.assertEqual(self.ok("plan.promises", path=self.p, n=0)["items"], [])

    def test_overdue_sorts_first(self):
        r = self.ok("plan.promises", path=self.p, n=45)  # sword-oath due by 40
        first = r["items"][0]
        self.assertEqual((first["id"], first["state"]), ("sword-oath", "overdue"))


class IdeaTests(Base):
    def test_ideas_cards_meta_quick_and_files_untouched(self):
        f = self.ideas / "space.md"
        f.write_text("# Space Farm\n\n## Pitch\nA farmer on Mars.\n", encoding="utf-8")
        (self.ideas / "sample.md").write_text("---\ntitle: The Man at the Door\n---\nHe knocked.\n", encoding="utf-8")
        (self.ideas / "skip.png").write_bytes(b"x")
        before = f.read_bytes()
        r = self.ok("ideas.list")
        self.assertEqual([c["title"] for c in r["cards"]], ["The Man at the Door", "Space Farm"])
        self.assertEqual(r["cards"][0]["excerpt"], "He knocked.")
        r["cards"] = r["cards"][1:]
        self.assertEqual(r["cards"][0]["title"], "Space Farm")
        self.assertEqual(r["cards"][0]["sections"], ["Pitch"])
        self.assertIn("new-book space-farm", r["cards"][0]["command"])
        self.assertFalse(r["new_book"]) if "extras.new_book" not in features.ACTIONS else None
        self.ok("ideas.set", id="space.md", values={"rating": 4, "tags": "scifi, farm, SciFi", "notes": "good"})
        self.assertIn("error", self.x("ideas.set", id="space.md", values={"rating": 9}))
        self.assertIn("error", self.x("ideas.set", id="../x.md", values={"rating": 1}))
        self.assertIn("error", self.x("ideas.read", name="..\\..\\CLAUDE.md"))
        c = self.ok("ideas.list")["cards"][1]
        self.assertEqual((c["rating"], c["tags"], c["notes"]), (4, ["scifi", "farm"], "good"))
        self.assertEqual(f.read_bytes(), before)
        self.assertIn("error", self.x("ideas.add", text="   "))
        q = self.ok("ideas.add", text="A cat who runs a bank")
        cards = self.ok("ideas.list")["cards"]
        self.assertTrue(any(x["kind"] == "quick" and x["id"] == q["id"] for x in cards))
        self.ok("ideas.set", id=q["id"], kind="quick", values={"rating": 2})
        self.ok("ideas.remove", id=q["id"])
        self.assertIn("error", self.x("ideas.remove", id=q["id"]))
        self.assertEqual(self.ok("ideas.read", name="space.md")["text"], f.read_text(encoding="utf-8"))

    def test_empty_and_missing_folder(self):
        shutil.rmtree(self.ideas)
        r = self.ok("ideas.list")
        self.assertEqual(r["cards"], [])
        self.assertFalse(r["folder_exists"])


class AuditTests(Base):
    def test_p7_one_file_in_another_encoding_does_not_close_ideas(self):
        (self.ideas / "good.md").write_text("# Good\nText", encoding="utf-8")
        (self.ideas / "old.txt").write_bytes(b"Caf\xe9 idea\nMore")
        r = self.api.x("ideas.list", {})
        self.assertNotIn("error", r)
        self.assertEqual([c["name"] for c in r["cards"] if c["kind"] == "file"], ["good.md", "old.txt"])
        self.assertIn("Idea file old.txt is not saved as UTF-8", r["note"])
        self.assertIn("idea", self.api.x("ideas.read", {"name": "old.txt"})["text"])
        (self.ideas / "old.txt").unlink()
        self.assertIsNone(self.api.x("ideas.list", {})["note"])


class WhatIfTests(Base):
    def test_branch_save_compare_preview_apply(self):
        self.assertIn("error", self.x("whatif.save", path=self.p, branch={"name": ""}))
        self.assertIn("error", self.x("whatif.save", path=self.p, branch={"name": "x", "chapters": {"3": {"goal": "a"}}}))
        b = self.ok("whatif.save", path=self.p, branch={"name": "Darker"})["branch"]
        self.assertEqual(sorted(b["chapters"], key=int), ["5", "6", "7", "8", "9"])  # copy of the unwritten plan
        ch = b["chapters"]
        ch["7"]["goal"] = "Elder Qin dies"
        ch["10"] = {"goal": "Aftermath", "hook_type": "QUIET", "payoff_type": "none", "beats": "one\n\ntwo"}
        self.ok("whatif.save", path=self.p, branch={"id": b["id"], "name": "Darker", "chapters": ch})
        lst = self.ok("whatif.list", path=self.p)["branches"][0]
        self.assertEqual(lst["changed"], [7, 10])
        row7 = next(r for r in lst["rows"] if r["ch"] == 7)
        self.assertEqual(row7["diff"], ["goal"])
        self.assertTrue(next(r for r in lst["rows"] if r["ch"] == 10)["new"])
        before = (self.book / "outline" / "plan.yaml").read_text(encoding="utf-8")
        pv = self.ok("whatif.preview", path=self.p, id=b["id"])
        self.assertEqual(pv["changed"], [7, 10])
        self.assertEqual((self.book / "outline" / "plan.yaml").read_text(encoding="utf-8"), before)  # preview writes nothing
        self.assertIn("error", self.x("whatif.apply", path=self.p, id=b["id"]))                     # no stamp
        self.ok("whatif.apply", path=self.p, id=b["id"], stamp=pv["stamp"])
        plan = Book(self.book).plan()
        self.assertEqual(plan[7]["goal"], "Elder Qin dies")
        self.assertEqual(plan[10]["beats"], ["one", "two"])
        self.assertEqual(plan[10]["hook_type"], "quiet")
        text = (self.book / "outline" / "plan.yaml").read_text(encoding="utf-8")
        self.assertIn("# inline comment on 5", text)  # unchanged blocks keep their comments
        self.ok("whatif.delete", path=self.p, id=b["id"])
        self.assertEqual(self.ok("whatif.list", path=self.p)["branches"], [])

    def test_a_plan_that_does_not_parse_is_never_replaced(self):  # review finding 3
        b = self.ok("whatif.save", path=self.p, branch={"name": "B"})["branch"]
        b["chapters"]["7"]["goal"] = "changed"
        self.ok("whatif.save", path=self.p, branch={"id": b["id"], "name": "B", "chapters": b["chapters"]})
        pp = self.book / "outline" / "plan.yaml"
        broken = PLAN + "10:\n  goal: [unclosed\n"
        pp.write_text(broken, encoding="utf-8", newline="\n")
        for name, args in (("whatif.preview", {"id": b["id"]}), ("plan.preview", {"order": [5, 7, 6, 8, 9]})):
            r = self.x(name, path=self.p, **args)
            self.assertIn("plan.yaml could not be read", r.get("error", ""), name)
        self.assertIn("error", self.x("whatif.apply", path=self.p, id=b["id"], stamp=store.stamp(pp)))
        self.assertIn("error", self.x("plan.apply", path=self.p, order=[5, 7, 6, 8, 9], stamp=store.stamp(pp)))
        self.assertEqual(pp.read_text(encoding="utf-8"), broken)
        pp.write_text("- just\n- a list\n", encoding="utf-8", newline="\n")
        self.assertIn("must map chapter numbers", self.x("whatif.preview", path=self.p, id=b["id"])["error"])

    def test_branch_on_generator_book_is_a_proposal(self):
        g = str(self.gen_book)
        b = self.ok("whatif.save", path=g, branch={"name": "B", "chapters": {"6": {"goal": "new"}}})["branch"]
        before = (self.gen_book / "outline" / "plan.yaml").read_bytes()
        pv = self.ok("whatif.preview", path=g, id=b["id"])
        a = self.ok("whatif.apply", path=g, id=b["id"], stamp=pv["stamp"])
        self.assertTrue(a["proposal"])
        self.assertEqual((self.gen_book / "outline" / "plan.yaml").read_bytes(), before)


class EmptyAndScaleTests(Base):
    def test_empty_book(self):
        e = self.books / "empty"
        e.mkdir()
        (e / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        with mock.patch.object(app, "list_books", return_value=[e]):
            api = app.Api(dry_scrape=True)
            for name, args in (("plan.board", {}), ("plan.tension", {"n": 0}), ("plan.hooks", {"n": 0}),
                               ("plan.promises", {"n": 0}), ("whatif.list", {})):
                r = api.x(name, {"path": str(e), **args})
                self.assertNotIn("error", r, name)
            self.assertEqual(api.x("plan.board", {"path": str(e)})["cards"], [])
            self.assertEqual(api.x("plan.preview", {"path": str(e), "order": []})["mapping"], [])
            self.assertIn("error", api.x("plan.apply", {"path": str(e), "order": [], "stamp": ""}))

    def test_big_book_each_view_under_a_second(self):
        big = self.tmp / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        root = next(p.parent for p in big.rglob("book.yaml"))
        with mock.patch.object(app, "list_books", return_value=[root]):
            api = app.Api(dry_scrape=True)
            api.x("plan.board", {"path": str(root)})  # warm the memo (story replay is the app's, not ours)
            for name, args in (("plan.board", {}), ("plan.tension", {"n": 600}), ("plan.hooks", {"n": 600}),
                               ("plan.promises", {"n": 600}), ("whatif.list", {})):
                t = time.perf_counter()
                r = api.x(name, {"path": str(root), **args})
                dt = time.perf_counter() - t
                self.assertNotIn("error", r, name)
                self.assertLess(dt, 1.0, f"{name} took {dt:.2f}s")


@unittest.skipUnless(NODE, "node not installed")
class PageTests(unittest.TestCase):
    def test_page_js_syntax(self):
        r = subprocess.run([NODE, "--check", str(PAGE)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
