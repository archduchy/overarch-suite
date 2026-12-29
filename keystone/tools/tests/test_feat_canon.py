"""Batch D (continuity and safe revision): Who knows, Changes, the passage behind a fact, problems that act, the rework
list and the retcon log. Everything runs on temp copies of the demo book."""
from __future__ import annotations

import datetime as dt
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
from novelkit.features import canon, store  # noqa: E402

PAGE = HERE.parent / "novelkit" / "page" / "52-canon.js"

# chapter 5 holds things nothing earlier may show
LATER = """chapter: 5
title: ZZLATER title
day: 30
summary: ZZLATER summary
present: [lin-feng, mei-ling]
new: [zz-stranger]
changes:
  - {id: lin-feng, field: realm, value: ZZLATER realm}
  - {id: lin-feng, field: status, value: dead, note: ZZLATER death}
  - {id: zz-stranger, field: location, value: azure-peak}
relationships:
  - {a: lin-feng, b: mei-ling, value: ZZLATER enemies}
secrets:
  new:
    - {id: zz-new, text: ZZLATER secret, known_by: [mei-ling], reader: knows}
  learn:
    - {id: wu-identity, who: mei-ling, note: ZZLATER heard it}
  reader:
    - {id: wu-identity, state: knows, note: ZZLATER reader note}
  reveal:
    - {id: wu-identity, note: ZZLATER reveal}
threads:
  open:
    - {id: zz-thread, title: ZZLATER thread, kind: mystery}
  close:
    - {id: sword-oath, outcome: paid, note: ZZLATER closed}
"""

PROSE = """---
title: The Bamboo Grove
---
The morning was cold and the path was long. Nobody spoke of anything that mattered.

Old Wu had once been the sect master, Lin Feng overheard him say to the masked man in the bamboo grove. 🌿

Mei Ling gathered herbs beside the stream and did not look up.

"I will return your sword one day," Lin Feng said, and Old Wu only laughed.
"""


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-canon-"))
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

    def ok(self, name, **args):
        r = self.x(name, **args)
        self.assertNotIn("error", r, r)
        return r

    def write(self, rel, text):
        p = self.book / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
        self.api = app.Api(dry_scrape=True)
        return p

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
        other.mkdir()
        (other / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.listed.append(other)
        return str(other)


class Spoilers(Base):
    """Nothing recorded after the slider's chapter may show."""

    def setUp(self):
        super().setUp()
        self.write("facts/0005.yaml", LATER)
        self.write("canon/characters/zz-stranger.md", "---\nid: zz-stranger\nname: ZZLATER Stranger\ntype: character\n---\n")

    def test_who_knows_is_the_same_as_a_book_that_stops_there(self):
        for n in range(0, 5):
            here = self.ok("canon.who", n=n)
            there = self.x("canon.who", path=self.copy_upto(n), n=n)
            self.assertEqual(here, there, f"slider {n}")
            self.assertNotIn("ZZLATER", json.dumps(here), f"slider {n}")

    def test_changes_is_the_same_as_a_book_that_stops_there(self):
        for n in range(0, 5):
            here = self.ok("canon.changes", a=0, b=n, n=n)
            there = self.x("canon.changes", path=self.copy_upto(n), a=0, b=n, n=n)
            self.assertEqual(here, there, f"slider {n}")
            self.assertNotIn("ZZLATER", json.dumps(here), f"slider {n}")

    def test_pickers_cannot_reach_past_the_slider(self):
        r = self.ok("canon.changes", a=99, b=99, n=3)
        self.assertEqual((r["a"], r["b"]), (3, 3))
        r = self.ok("canon.changes", a=1, b=5, n=4)
        self.assertEqual(r["b"], 4)
        self.assertNotIn("ZZLATER", json.dumps(r))

    def test_the_later_chapter_does_show_at_its_own_slider(self):
        self.assertIn("ZZLATER", json.dumps(self.ok("canon.who", n=5)))
        self.assertIn("ZZLATER", json.dumps(self.ok("canon.changes", a=4, b=5, n=5)))


class Who(Base):
    def test_cells_reader_and_how(self):
        r = self.ok("canon.who", n=2)
        s = r["secrets"][0]
        self.assertEqual((s["id"], s["reader"]["state"], list(s["cells"])), ("wu-identity", "hidden", ["old-wu"]))
        self.assertIn("appears", s["cells"]["old-wu"]["how"])
        s = self.ok("canon.who", n=3)["secrets"][0]
        self.assertEqual(s["cells"]["lin-feng"], {"ch": 3, "note": "overheard", "how": "learns it"})
        self.assertEqual((s["reader"]["state"], s["reader"]["ch"]), ("knows", 3))

    def test_most_secrets_first(self):
        chars = self.ok("canon.who", n=4)["chars"]
        self.assertEqual([c["count"] for c in chars], sorted((c["count"] for c in chars), reverse=True))
        self.assertIn("mei-ling", [c["id"] for c in chars])

    def test_slider_zero_empty_book_and_junk(self):
        self.assertEqual(self.ok("canon.who", n=0)["secrets"], [])
        r = self.x("canon.who", path=self.empty_book(), n=0)
        self.assertEqual((r["secrets"], r["chars"]), ([], []))
        self.assertEqual(len(self.ok("canon.who", n="junk")["secrets"]), 1)
        self.assertIn("error", self.x("canon.who", path=str(self.tmp / "nope")))


class Changes(Base):
    def test_fields_relationships_threads_secrets_deaths_days(self):
        r = self.ok("canon.changes", a=1, b=4, n=4)
        by = {g["id"]: g for g in r["groups"]}
        lin = [x["text"] for x in by["lin-feng"]["lines"]]
        self.assertTrue(any(t.startswith("realm: ") and t.endswith("→ Qi Condensation 1") for t in lin), lin)
        self.assertTrue(any("disciple and master" in t for t in lin), lin)
        self.assertIn("Dies", [x["text"] for x in by["old-wu"]["lines"]])
        self.assertTrue(by["mei-ling"]["new"])
        self.assertIn(("sword-oath", "opened"), [(t["id"], t["kind"]) for t in r["threads"]])
        self.assertIn(("pendant-secret", "closed"), [(t["id"], t["kind"]) for t in r["threads"]])
        said = [x["text"] for x in r["secrets"][0]["lines"]]
        self.assertIn("Lin Feng knows it", said)
        self.assertEqual(r["days"], 10)
        self.assertIn("Days passed: 10", r["text"])
        self.assertIn("- Dies (ch 3)", r["text"])

    def test_default_pickers_and_nothing_changed(self):
        r = self.ok("canon.changes", n=4)
        self.assertEqual((r["a"], r["b"]), (0, 4))
        r = self.ok("canon.changes", a=4, b=4, n=4)
        self.assertEqual((r["groups"], r["threads"], r["secrets"]), ([], [], []))
        self.assertIn("Nothing changed.", r["text"])
        r = self.ok("canon.changes", a=4, b=1, n=4)
        self.assertEqual((r["a"], r["b"]), (1, 4))

    def test_slider_zero_empty_book_and_junk(self):
        r = self.ok("canon.changes", n=0)
        self.assertEqual((r["a"], r["b"], r["groups"]), (0, 0, []))
        self.assertEqual(self.x("canon.changes", path=self.empty_book())["groups"], [])
        self.assertIn("error", self.x("canon.changes", a="x", n=4))


class Source(Base):
    def setUp(self):
        super().setUp()
        self.write("chapters/0003.md", PROSE)

    def at(self, r):
        from novelkit.book import split_frontmatter
        body = split_frontmatter(PROSE, "x")[1].strip()
        raw = body.encode("utf-16-le")[2 * r["s"]:]
        return raw.decode("utf-16-le").split("\n")[0]

    def test_exact_quote(self):
        r = self.ok("canon.source", ch=3, text='Lin Feng\'s oath: "I will return your sword one day."', ids=["lin-feng"])
        self.assertEqual(r["kind"], "exact")
        self.assertTrue(self.at(r).startswith('"I will return'), r)

    def test_best_match_and_offset_after_an_emoji(self):
        r = self.ok("canon.source", ch=3, text="Old Wu was once sect master", ids=["old-wu"])
        self.assertIn(r["kind"], ("exact", "best"))
        self.assertTrue(self.at(r).startswith("Old Wu had once"), r)
        r = self.ok("canon.source", ch=3, text="Mei Ling collects herbs by the stream", ids=["mei-ling"])
        self.assertEqual(r["kind"], "best")
        self.assertTrue(self.at(r).startswith("Mei Ling gathered"), r)

    def test_not_found_is_said_so(self):
        r = self.ok("canon.source", ch=3, text="The dragon emperor burned the capital", ids=["lin-feng"])
        self.assertEqual((r["kind"], r["s"], r["written"]), ("none", None, True))

    def test_unwritten_and_wrong_input(self):
        r = self.ok("canon.source", ch=40, text="anything")
        self.assertEqual((r["kind"], r["written"]), ("none", False))
        self.assertIn("no text yet", r["why"])
        for bad in ({"ch": 0, "text": "a"}, {"ch": "x", "text": "a"}, {"ch": 3, "text": 5}, {"ch": 3, "ids": "old-wu"}):
            self.assertIn("error", self.x("canon.source", **bad), bad)


class Problems(Base):
    def setUp(self):
        super().setUp()
        self.write("facts/0005.yaml", "chapter: 5\nsummary: s\npresent: [old-wu, nobody-here]\n")

    def rows(self):
        return self.ok("canon.problems")["rows"]

    def test_every_row_has_somewhere_to_go_and_matches_lint(self):
        rows = self.rows()
        self.assertTrue(rows)
        self.assertEqual(len(rows), len(self.api._entry(self.p)["issues"]))
        for r in rows:
            self.assertIn(r["target"]["kind"], ("chapter", "card", "thread", "secret", "plan", "file", "view"), r)

    def test_open_goes_to_a_place_that_can_show_it(self):
        from types import SimpleNamespace as I
        st = self.api._entry(self.p)["story"]
        files = {1: None, 2: None}

        def go(code, ch=None, ref=None):
            return canon._target(st, files, I(code=code, ch=ch, ref=ref))

        self.assertEqual(go("plan-no-contract", 9), {"kind": "plan", "ch": 9})
        self.assertEqual(go("hook-repeat", 2), {"kind": "chapter", "ch": 2})
        self.assertEqual(go("thread-stale", 2, "sword-oath"), {"kind": "thread", "id": "sword-oath"})
        self.assertEqual(go("secret-unknown", 2, "wu-identity"), {"kind": "secret", "id": "wu-identity"})
        self.assertEqual(go("no-engine", None, "lin-feng"), {"kind": "card", "id": "lin-feng"})
        self.assertEqual(go("dead-present", 2, "old-wu"), {"kind": "chapter", "ch": 2})
        self.assertEqual(go("load-error", None, "facts/x.yaml")["kind"], "file")
        self.assertEqual(go("thread-no-due"), {"kind": "view", "view": "Threads"})

    def test_ignore_needs_a_reason_and_survives_a_new_run(self):
        row = next(r for r in self.rows() if r["code"] == "dead-present")
        self.assertIn("error", self.x("canon.problem_set", key=row["key"], state="ignored", reason="  "))
        self.ok("canon.problem_set", key=row["key"], state="ignored", reason="a memory scene")
        self.api = app.Api(dry_scrape=True)
        got = self.ok("canon.problems")
        kept = next(r for r in got["rows"] if r["key"] == row["key"])
        self.assertEqual((kept["state"], kept["reason"]), ("ignored", "a memory scene"))
        self.assertEqual(got["counts"]["ignored"], 1)
        self.ok("canon.problem_set", key=row["key"], state="open")
        self.assertEqual(self.ok("canon.problems")["counts"]["ignored"], 0)

    def test_key_ignores_counts(self):
        a = canon.problem_key("thread-stale", 9, "t", "not touched for 12 chapters")
        self.assertEqual(a, canon.problem_key("thread-stale", 9, "t", "not touched for 13 chapters"))
        self.assertNotEqual(a, canon.problem_key("thread-stale", 9, "u", "not touched for 12 chapters"))

    def test_a_vanished_problem_is_dropped_after_thirty_days(self):
        row = self.rows()[0]
        self.ok("canon.problem_set", key=row["key"], state="later")
        path = self.book / "app" / "problems.json"
        data = store.read(path, {})
        data["gone-one"] = {"state": "later"}
        data["old-one"] = {"state": "later", "gone": (dt.date.today() - dt.timedelta(days=31)).isoformat()}
        store.write(path, data)
        self.rows()
        data = store.read(path, {})
        self.assertNotIn("old-one", data)
        self.assertIn("gone", data["gone-one"])
        self.assertNotIn("gone", data[row["key"]])

    def test_wrong_input_and_empty_book(self):
        self.assertIn("error", self.x("canon.problem_set", key="nope", state="later"))
        self.assertIn("error", self.x("canon.problem_set", key=self.rows()[0]["key"], state="maybe"))
        r = self.x("canon.problems", path=self.empty_book())
        self.assertNotIn("error", r, r)
        self.assertEqual(r["counts"]["later"], 0)


class Revision(Base):
    def test_add_status_note_order_remove(self):
        self.ok("canon.revision_add", ch=2, reason="slow opening")
        self.ok("canon.revision_add", ch=3, reason="fight is unclear")
        self.assertTrue(self.ok("canon.revision_add", ch=2, reason="weak ending")["already"])
        items = self.ok("canon.revision")["items"]
        self.assertEqual([i["ch"] for i in items], [2, 3])
        self.assertEqual(items[0]["reason"], "slow opening; weak ending")
        two, three = items[0]["id"], items[1]["id"]
        self.ok("canon.revision_move", id=three, to=0)
        self.ok("canon.revision_set", id=three, status="checked", note="line one\nline two")
        r = self.ok("canon.revision")
        self.assertEqual([(i["id"], i["status"]) for i in r["items"]], [(three, "checked"), (two, "todo")])
        self.assertEqual((r["done"], r["total"], r["items"][0]["note"]), (1, 2, "line one\nline two"))
        self.ok("canon.revision_remove", id=two)
        self.assertEqual(self.ok("canon.revision")["total"], 1)

    def test_changed_since_ingest_shows(self):
        self.ok("canon.revision_add", ch=2, reason="r")
        opened = self.ok("edit.chapter_open", n=2)
        self.ok("edit.chapter_save", n=2, body=opened["body"] + "\n\nOne more line.", stamp=opened["stamp"])
        self.assertTrue(self.ok("canon.revision")["items"][0]["changed"])

    def test_wrong_input_and_empty_book(self):
        for bad in ({"ch": 99, "reason": "r"}, {"ch": 2, "reason": " "}, {"ch": "two", "reason": "r"}):
            self.assertIn("error", self.x("canon.revision_add", **bad), bad)
        self.assertIn("error", self.x("canon.revision_set", id="nope", status="done"))
        self.ok("canon.revision_add", ch=2, reason="r")
        rid = self.ok("canon.revision")["items"][0]["id"]
        self.assertIn("error", self.x("canon.revision_set", id=rid, status="finished"))
        r = self.x("canon.revision", path=self.empty_book())
        self.assertEqual((r["items"], r["retcons"], r["suggest"], r["total"]), ([], [], [], 0))

    def test_damaged_file_is_not_overwritten(self):
        path = self.book / "app" / "revision.json"
        path.parent.mkdir(exist_ok=True)
        path.write_text("{broken", encoding="utf-8")
        self.assertIn("error", self.x("canon.revision_add", ch=2, reason="r"))
        self.assertEqual(path.read_text(encoding="utf-8"), "{broken")

    def test_retcon_log(self):
        self.assertIn("error", self.x("canon.retcon_save", what=""))
        self.assertIn("error", self.x("canon.retcon_save", what="w", chapters="3-x"))
        self.assertIn("error", self.x("canon.retcon_save", what="w", day="yesterday"))
        rid = self.ok("canon.retcon_save", what="Renamed the grove", why="clash", chapters="1, 3-4",
                      note="Small fix.", day="2026-12-01")["id"]
        self.ok("canon.retcon_tick", id=rid, ch=3, done=True)
        self.assertIn("error", self.x("canon.retcon_tick", id=rid, ch=2, done=True))
        self.ok("canon.retcon_save", id=rid, what="Renamed the grove twice", chapters="3, 5", day="2026-12-02")
        row = self.ok("canon.revision")["retcons"][0]
        self.assertEqual(row["chapters"], [{"n": 3, "done": True}, {"n": 5, "done": False}])
        self.assertEqual(row["what"], "Renamed the grove twice")
        self.ok("canon.retcon_remove", id=rid)
        self.assertEqual(self.ok("canon.revision")["retcons"], [])

    def test_published_chapters_edited_since(self):
        store.write(store.book_file(self.book, "calendar"), {"published": {"1": "2026-01-01", "2": "2099-01-01",
                                                                          "junk": "x"}})
        for n in (1, 2):
            f = next((self.book / "chapters").glob(f"000{n}*"))
            os.utime(f, (time.time(), time.time()))
        self.assertEqual([s["n"] for s in self.ok("canon.revision")["suggest"]], [1])
        self.ok("canon.retcon_save", what="fixed", chapters="1")
        self.assertEqual(self.ok("canon.revision")["suggest"], [])


class Page(unittest.TestCase):
    def test_syntax_and_words(self):
        text = PAGE.read_text(encoding="utf-8")
        self.assertNotIn("—", text)
        for name in ("Who knows", "Changes", "Revision"):
            self.assertIn(f'name:"{name}"', text)
        node = shutil.which("node")
        if node:
            r = subprocess.run([node, "--check", str(PAGE)], capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)


class Big(unittest.TestCase):
    """1,200 chapters: every view's action in under a second once the book is loaded."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="feat-canon-big-"))
        cls.book = cls.tmp / "books" / "big"
        cls.book.mkdir(parents=True)
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(cls.book)], check=True,
                       capture_output=True, timeout=600)
        for k in range(1, 301):  # the generator makes no secrets
            with open(cls.book / "facts" / f"{k:04d}.yaml", "a", encoding="utf-8") as f:
                f.write(f"\nsecrets:\n  new:\n    - {{id: sec{k}, text: Secret number {k}, known_by: [c{k % 250}, c{k % 7}]}}\n")
        cls.old = store.configure(appdata=cls.tmp / "appdata", backups=cls.tmp / "backups", books=cls.tmp / "books")
        cls.patch = mock.patch.object(app, "list_books", side_effect=lambda *a, **k: [cls.book])
        cls.patch.start()
        cls.api = app.Api(dry_scrape=True)
        cls.api._entry(str(cls.book))

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        store.configure(**cls.old)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_under_a_second(self):
        times = {}
        for name, args in (("canon.who", {"n": 1200}), ("canon.who", {"n": 700}),
                           ("canon.changes", {"a": 0, "b": 1200, "n": 1200}), ("canon.changes", {"n": 650}),
                           ("canon.source", {"ch": 600, "text": "a note about the sect", "ids": []}),
                           ("canon.problems", {}), ("canon.revision", {})):
            t = time.perf_counter()
            r = self.api.x(name, {"book": str(self.book), **args})
            times[f"{name} {args}"] = round(time.perf_counter() - t, 3)
            self.assertNotIn("error", r, (name, r))
        print(times, file=sys.stderr)
        self.assertLess(max(times.values()), 1.0, times)


if __name__ == "__main__":
    unittest.main()
