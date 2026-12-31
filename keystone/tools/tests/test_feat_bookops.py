"""Batch H5 (features/bookops.py): splitting and joining chapters, bringing in a finished text, the list of terms.
Everything runs on temp copies of the demo book or on generated books."""
from __future__ import annotations

import ast
import copy
import itertools
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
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
from novelkit.book import Book  # noqa: E402
from novelkit.features import bookops, canon, history, lore, reading, safety, store  # noqa: E402
from novelkit.lint import lint  # noqa: E402
from novelkit.model import Story  # noqa: E402

TWO = ("---\ntitle: Old Wu\n---\nTwo days later they climbed Azure Peak. Old Wu taught him to breathe.\n\n"
       "It cost him five spirit stones. “Again,” said Old Wu.\n\n"
       "\"I will return your sword one day,\" Lin Feng said.\n\nThe old man laughed 😀 and went to sleep.\n")
CUT = 4                                          # the line of "I will return ..."


FULL = bool(os.environ.get("NOVELKIT_FULL"))
MANY = 80 if FULL else 20              # a change of the novel in Broken takes more steps than this


class Crash(BaseException):
    """The PC stopped: nothing after this runs, no cleanup either."""


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="nk-bookops-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "bible.html"))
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

    def x(self, name, book=None, **args):
        return self.api.x("bookops." + name, {"book": book or self.p, **args})

    def ok(self, name, **args):
        r = self.x(name, **args)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, name, **args):
        r = self.x(name, **args)
        self.assertIn("error", r, r)
        self.assertNotRegex(r["error"], r"Error|Traceback|object at|NoneType|bad arguments|\.yaml|\.json|—|[A-Z]:\\")
        return r["error"]

    def put(self, rel, data):
        p = self.book / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        if not isinstance(data, (str, bytes)):
            data = json.dumps(data, ensure_ascii=False, indent=1)
        p.write_bytes(data.encode("utf-8") if isinstance(data, str) else data)
        return p

    def app_file(self, name):
        return json.loads((self.book / "app" / f"{name}.json").read_text(encoding="utf-8"))

    def files(self, times=False, folder=None):
        folder = folder or self.book
        out = {}
        for p in folder.rglob("*"):
            rel = p.relative_to(folder).as_posix()
            if p.is_file() and not rel.startswith(".cache"):
                out[rel] = (p.read_bytes(), p.stat().st_mtime_ns) if times else p.read_bytes()
        return out

    def same(self, a, b):
        self.assertEqual(sorted(a), sorted(b))
        for k in a:
            self.assertEqual(a[k], b[k], k)

    def state(self):
        return bookops.story_state(Story(Book(self.book)))

    def split(self, n=2, line=CUT, title="", moves=None, **kw):
        look = self.ok("split_look", n=n, line=line, title=title, moves=moves or [])
        return self.ok("split", n=n, line=line, title=title, moves=moves or [], key=look["key"], typed=look["type"], **kw)

    def join(self, n=2, **kw):
        look = self.ok("join_look", n=n)
        return self.ok("join", n=n, key=look["key"], typed=look["type"], **kw)

    def hold(self):
        d = self.tmp / "backups" / ".bookops" / "demo-copy"
        return sorted(p.name for p in d.iterdir()) if d.is_dir() else []


def problems(folder):
    b = Book(folder)
    return lint(b, Story(b))


def body_of(n, book):
    from novelkit.book import split_frontmatter
    return split_frontmatter((book / "chapters" / f"{n:04d}.md").read_bytes().decode("utf-8").replace("\r\n", "\n"), "x")[1].strip()


class Rich(Base):
    """The demo with every kind of file that holds a chapter number."""

    def setUp(self):
        super().setUp()
        self.put("chapters/0002.md", TWO)
        body = body_of(2, self.book)
        whole = bookops._sha(TWO)
        three = (self.book / "chapters/0003.md").read_bytes().decode("utf-8")

        def pin(quote, **kw):
            i = body.index(quote)
            return {"ch": 2, "quote": quote, "start": i, "before": body[max(0, i - 20):i], "after": body[i + len(quote):][:20],
                    "hash": whole, **kw}
        self.early, self.late = "five spirit stones", "the old man laughed 😀".replace("the", "The")
        b3 = body_of(3, self.book)
        q3 = {"ch": 3, "quote": b3[:12], "start": 0, "before": "", "after": b3[12:30], "hash": bookops._sha(three)}
        stamp = store.stamp
        self.samples = {
            "bookmarks": {"bookmarks": [pin(self.early, id="b1"), pin(self.late, id="b2"), {**q3, "id": "b3"}]},
            "notes": {"notes": [pin(self.early, id="n1", kind="note", text="x"), pin(self.late, id="n2", kind="note", text="y"),
                                {**q3, "id": "n3", "kind": "note", "text": "z"}]},
            "findings": {"items": [pin(self.late, id="f1"), {**q3, "id": "f2"}]},
            "comments": {"items": [{"id": "c1", "chapter": 3, "text": "good"}], "noted": {"c1": {"note": "n2", "ch": 2}}},
            "reactions": {"chapters": {"1": {"like": 1}, "2": {"like": 2}, "4": {"like": 4}}},
            "reading": {"pos": {"1": 1.0, "2": round((body.index("The old man") + 2) / len(body), 4), "3": 0.5}, "last": 2,
                        "at": "2026-12-01"},
            "calendar": {"sites": {"royal-road": {"first": 5, "published": {}}}, "elsewhere": [4], "releases": [{"chapter": 6}]},
            "publish-notes": {"chapters": {"3": {"before": "hi"}}},
            "tension": {"values": {"1": 3, "2": 5, "3": 8}},
            "revision": {"items": [{"id": "r", "ch": 4, "why": "slow"}],
                         "retcons": [{"id": "q", "chapters": [{"n": 1}, {"n": 3, "done": True}]}]},
            "brief": {"chapters": {"3": {"exemplar": "a"}}},
            "branches": {"branches": [{"id": "w", "chapters": {"5": {"goal": "g", "rests_on": [{"ch": 3, "quote": b3[:12]}]}}}]},
            "experiments": {"items": [{"id": "e", "start": 2, "end": 3}, {"id": "e2", "start": 5}]},
            "picks": {"picks": {"0003": "a", "0004-b": "b"}},
            "testpacks": {"packs": {"p": {"chapters": [1, 2, 3], "readers": {"kim": {"ratings": {"1": 4, "3": 5}}}}}},
            "seeds": {"links": {"3:the jade ring": {"ch": 3, "pay_ch": 7, "quote": "x"}}},
            "ending": {"items": {"sword-oath": {"ch": 40, "how": "paid"}}},
            "scenebank": {"items": [{"id": "s", "text": "a duel", "used": 3}, {"id": "s2", "text": "tea", "used": None}]},
            "calendar-story": {"births": {"lin-feng": {"ch": 3, "age": 16}},
                               "fine": {lore._key("span", 2, "Two days later"): pin("Two days later"),
                                        lore._key("age", 2, self.late): pin(self.late)}},
            "exports": {"chapters": {"3": {"at": "2026-12-01"}}},
            "edits": {"chapters": {"3": {"at": "x", "facts_stamp": stamp(self.book / "facts/0003.yaml")}}},
            "replace": {"files": [{"n": 1, "stamp": stamp(self.book / "chapters/0001.md")},
                                  {"n": 4, "stamp": stamp(self.book / "chapters/0004.md")}]},
            "comfort-mix": {"ch": {"3": {"x": 1}}}, "stats-cache": {"ch": {"4": {"w": 1}}},
        }
        for name, d in self.samples.items():
            self.put(f"app/{name}.json", d)
        self.put("app/published/0003.json", {"n": 3, "text": "as published", "at": "2026-12-01"})
        self.put("reader/0003.yaml", "chapter: 3   # diary\nhopes: [a win]\n")
        self.put("metrics/chapters.csv", "chapter,views,note\r\n3,10,\"two\r\nlines\"\r\n4,12,x\r\n")
        self.put("summaries/chunks/0001-0002.md", "first two")
        self.put("summaries/chunks/0003-0004.md", "next two")
        self.put("briefs/chapter-3-draft.md", "d")
        self.put("briefs/rollup-ch-0001-0004.md", "r")
        self.put("briefs/spans-0004.yaml", "s")
        self.put("briefs/metrics-2026.md", "year")
        plan = (self.book / "outline/plan.yaml").read_bytes().decode("utf-8")
        self.put("outline/plan.yaml", plan.rstrip("\n") + "\n6:   # later\n  goal: Rest\n  rests_on:\n    - {ch: 2, quote: "
                 "\"The old man laughed\"}\n    - {ch: 3, quote: \"" + b3[:12].replace('"', '') + "\"}\n")
        y = (self.book / "book.yaml").read_text(encoding="utf-8")
        self.put("book.yaml", y.rstrip("\n") + "\nlint_ignore:\n  - thread-stale:4:sword-oath   # fine\n  - \"no-plan:5\"\n")
        key = next((canon.problem_key(i.code, i.ch, i.ref, i.msg) for i in problems(self.book)
                    if isinstance(i.ch, int) and i.ch > 2), None)
        self.put("app/problems.json", {key: {"until": "2027-01-01"}, "abc": {"until": "never"}} if key else {"abc": {"until": "x"}})
        for rel in ("chapters/0002.md", "chapters/0003.md", "facts/0004.yaml"):
            history.save(self.book / rel, reason="edited")
        store.write(store.global_file("jobs"), {"jobs": [{"id": "j1", "book": self.p, "chapter": 4, "kind": "write"},
                                                         {"id": "j2", "book": "elsewhere", "chapter": 4, "kind": "write"}]})
        self.api = app.Api(dry_scrape=True)


class Roundtrip(Rich):
    def test_split_moves_everything(self):
        was = self.files()
        before = self.state()
        r = self.split()
        self.assertEqual(r["checkpoint"], "Before splitting chapter 2")
        self.assertEqual(self.state(), before)
        now = self.files()
        body = TWO.split("\"I will")
        self.assertEqual(now["chapters/0002.md"].decode(), body[0])
        self.assertEqual(now["chapters/0003.md"].decode(), "\"I will" + body[1])
        for a, b in (("chapters/0003.md", "chapters/0004.md"), ("chapters/0004.md", "chapters/0005.md"),
                     ("summaries/chunks/0003-0004.md", "summaries/chunks/0004-0005.md"), ("briefs/audit-0004.md", "briefs/audit-0005.md"),
                     ("summaries/chunks/0001-0002.md", "summaries/chunks/0001-0003.md"), ("briefs/chapter-3-draft.md", "briefs/chapter-4-draft.md"),
                     ("briefs/rollup-ch-0001-0004.md", "briefs/rollup-ch-0001-0005.md"), ("briefs/spans-0004.yaml", "briefs/spans-0005.yaml"),
                     ("briefs/brief-0005.md", "briefs/brief-0006.md"), ("briefs/metrics-2026.md", "briefs/metrics-2026.md")):
            self.assertEqual(now[b], was[a], b)
        self.assertEqual(now["reader/0004.yaml"], b"chapter: 4   # diary\nhopes: [a win]\n")
        self.assertEqual(now["metrics/chapters.csv"], b'chapter,views,note\r\n4,10,"two\r\nlines"\r\n5,12,x\r\n')
        self.assertIn(b"due: 41", now["facts/0002.yaml"])
        self.assertEqual(now["facts/0003.yaml"].decode(),
                         "chapter: 3\ndate: Year 1, Spring, Day 3\nday: 3\nlocation: azure-peak\n")
        self.assertTrue(now["facts/0004.yaml"].replace(b"\r\n", b"\n").startswith(b"chapter: 4\n"))
        plan = now["outline/plan.yaml"].decode()
        self.assertRegex(plan, r"(?m)^6:")
        self.assertIn("7:   # later", plan)
        self.assertIn("{ch: 3, quote: \"The old man laughed\"}", plan)       # its words are in the second half now
        self.assertIn(b"thread-stale:5:sword-oath   # fine", now["book.yaml"])
        self.assertIn(b'"no-plan:6"', now["book.yaml"])
        self.assertEqual(json.loads(now["app/published/0004.json"])["n"], 4)

        b2, b3 = body_of(2, self.book), body_of(3, self.book)
        for name, box in (("notes", "notes"), ("bookmarks", "bookmarks")):
            rows = self.app_file(name)[box]
            self.assertEqual([x["ch"] for x in rows], [2, 3, 4])
            for x, text, sha in zip(rows, (b2, b3), (body[0], "\"I will" + body[1])):
                s, e, how = reading.resolve(x, text, bookops._sha(sha))
                self.assertEqual((text[s:e], how), (x["quote"], "ok"))
        self.assertEqual([x["ch"] for x in self.app_file("findings")["items"]], [3, 4])
        c = self.app_file("comments")
        self.assertEqual((c["items"][0]["chapter"], c["noted"]["c1"]["ch"]), (4, 3))
        self.assertEqual(list(self.app_file("reactions")["chapters"]), ["1", "2", "5"])
        d = self.app_file("reading")
        self.assertEqual((d["last"], d["pos"]["2"], d["pos"]["4"]), (3, 1.0, 0.5))
        self.assertAlmostEqual(d["pos"]["3"] * len(b3), b3.index("The old man") + 2, delta=0.1)
        d = self.app_file("calendar")
        self.assertEqual((d["sites"]["royal-road"]["first"], d["elsewhere"], d["releases"]), (6, [5], [{"chapter": 7}]))
        self.assertEqual(list(self.app_file("tension")["values"]), ["1", "2", "4"])
        d = self.app_file("revision")
        self.assertEqual((d["items"][0]["ch"], [x["n"] for x in d["retcons"][0]["chapters"]]), (5, [1, 4]))
        d = self.app_file("branches")["branches"][0]["chapters"]
        self.assertEqual((list(d), d["6"]["rests_on"][0]["ch"]), (["6"], 4))
        self.assertEqual([(x["start"], x.get("end")) for x in self.app_file("experiments")["items"]], [(2, 4), (6, None)])
        self.assertEqual(list(self.app_file("picks")["picks"]), ["0004", "0005-b"])
        d = self.app_file("testpacks")["packs"]["p"]
        self.assertEqual((d["chapters"], list(d["readers"]["kim"]["ratings"])), ([1, 2, 4], ["1", "4"]))
        self.assertEqual(self.app_file("seeds")["links"], {"4:the jade ring": {"ch": 4, "pay_ch": 8, "quote": "x"}})
        self.assertEqual(self.app_file("ending")["items"]["sword-oath"]["ch"], 41)
        self.assertEqual([x["used"] for x in self.app_file("scenebank")["items"]], [4, None])
        d = self.app_file("calendar-story")
        self.assertEqual(d["births"]["lin-feng"]["ch"], 4)
        self.assertEqual(sorted(d["fine"]), sorted([lore._key("span", 2, "Two days later"), lore._key("age", 3, self.late)]))
        d = self.app_file("edits")["chapters"]
        self.assertEqual(d["4"]["facts_stamp"], store.stamp(self.book / "facts/0004.yaml"))
        d = self.app_file("replace")["files"]
        self.assertEqual([(x["n"], x["stamp"]) for x in d], [(1, store.stamp(self.book / "chapters/0001.md")),
                                                            (5, store.stamp(self.book / "chapters/0005.md"))])
        jobs = store.read(store.global_file("jobs"))["jobs"]
        self.assertEqual([j["chapter"] for j in jobs], [5, 4])
        # the kept versions went along, and name the right file
        self.assertEqual([v["reason"] for v in history.versions(self.book / "chapters/0004.md")], ["edited"])
        self.assertEqual([v["reason"] for v in history.versions(self.book / "facts/0005.yaml")], ["edited"])
        self.assertEqual(history.versions(self.book / "chapters/0003.md"), [])

    def test_every_sample_changes(self):
        """A sample that a split leaves alone would test nothing."""
        was = self.files()
        self.split()
        now = self.files()
        for name in bookops.APP:
            self.assertNotEqual(was[f"app/{name}.json"], now[f"app/{name}.json"], name)

    def test_split_then_join_is_byte_identical(self):
        was, state = self.files(), self.state()
        self.split()
        self.join()
        self.same(self.files(), was)
        self.assertEqual(self.state(), state)

    def test_split_then_join_at_every_line(self):
        was = self.files()
        for r in self.ok("start", n=2)["rows"]:
            self.split(line=r["line"])
            self.join()
            self.same(self.files(), was)

    def test_split_then_undo(self):
        was, jobs = self.files(times=True), store.read(store.global_file("jobs"))
        hist = sorted(p.relative_to(self.tmp).as_posix() for p in (self.tmp / "appdata/history").rglob("*") if p.is_dir())
        self.split(title="The oath")
        self.assertIn(b"title: \"The oath\"", self.files()["chapters/0003.md"])
        self.assertEqual(self.ok("last")["last"]["why"], "")
        self.ok("undo")
        now = self.files(times=True)
        self.same(now, was)
        self.assertEqual(store.read(store.global_file("jobs")), jobs)
        self.assertEqual(sorted(p.relative_to(self.tmp).as_posix() for p in (self.tmp / "appdata/history").rglob("*")
                                if p.is_dir()), hist)
        for f in (self.tmp / "appdata/history").rglob("index.json"):
            self.assertEqual(Path(json.loads(f.read_text(encoding="utf-8"))["path"]).name, f.parent.name)
        self.assertEqual(self.hold(), [])
        self.assertIn("no split or join", self.bad("undo"))

    def test_join_then_undo(self):
        for n in (1, 2, 3):
            was = self.files(times=True)
            self.join(n)
            self.assertFalse((self.book / f"chapters/{5 - 1:04d}.md").exists())
            self.ok("undo")
            self.same(self.files(times=True), was)
        self.assertEqual([v["reason"] for v in history.versions(self.book / "facts/0004.yaml")], ["edited"])

    def test_join_when_only_the_second_has_a_title(self):
        self.put("chapters/0002.md", "No title here.\n")
        self.assertTrue(any("has no title" in w for w in self.ok("join_look", n=2)["warn"]))

    def test_join_real_neighbours(self):
        state = self.state()
        a, b = body_of(2, self.book), body_of(3, self.book)
        look = self.ok("join_look", n=2)
        self.assertTrue(any("title of chapter 3" in w for w in look["warn"]))
        self.assertTrue(any("keeps its own title" in w for w in look["warn"]))
        self.join(2)
        self.assertEqual(body_of(2, self.book), a + "\n\n" + b)
        self.assertEqual(self.state(), state)
        rows = self.app_file("notes")["notes"]
        text = body_of(2, self.book)
        sha = bookops._sha((self.book / "chapters/0002.md").read_bytes().decode("utf-8"))
        for x in rows:
            s, e, how = reading.resolve(x, text, sha)
            self.assertEqual((x["ch"], how, text[s:e]), (2, "ok", x["quote"]))
        self.assertIn("audit-0002-joined.md", [p.name for p in (self.book / "briefs").iterdir()])
        self.assertEqual({v["reason"] for v in history.versions(self.book / "chapters/0002.md")},
                         {"edited", "before joining chapters 2 and 3", "chapter 3 before joining: edited",
                          "chapter 3 before joining: before joining chapters 2 and 3"})
        for v in history.versions(self.book / "chapters/0002.md"):
            self.assertTrue(history.read(self.book / "chapters/0002.md", v["id"]))
        self.assertFalse([i for i in problems(self.book) if i.level == "error"])

    def test_windows_line_ends_and_bom(self):
        raw = b"\xef\xbb\xbf" + TWO.replace("\n", "\r\n").encode("utf-8")
        self.put("chapters/0002.md", raw)
        self.put("facts/0003.yaml", (self.book / "facts/0003.yaml").read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
        was = self.files()
        self.split()
        self.assertTrue((self.book / "chapters/0003.md").read_bytes().startswith(b'"I will'))
        self.join()
        self.same(self.files(), was)

    def test_read_on_then_undo(self):
        """Reading further is no change of the novel: the undo works and the place moves back with the numbers."""
        self.split()
        d = self.app_file("reading")
        d["pos"]["5"], d["last"] = 0.25, 5
        store.write(self.book / "app/reading.json", d)
        self.ok("undo")
        d = self.app_file("reading")
        self.assertEqual((d["last"], d["pos"]["4"]), (4, 0.25))

    def test_moved_facts(self):
        d = self.ok("start", n=2)
        self.assertEqual(d["title"], "Old Wu")
        ids = {x["text"]: x["id"] for x in d["facts"]}
        oath = next(v for k, v in ids.items() if "oath" in k)
        quote = next(v for k, v in ids.items() if "return your sword" in k)
        was, state = self.files(), self.state()
        self.split(moves=[oath, quote])
        self.assertEqual(self.state(), state)
        facts = Book(self.book).facts()
        self.assertEqual(facts[3]["threads"]["open"][0]["due"], 41)
        self.assertNotIn("threads", facts[2])
        self.assertNotIn("quotes", facts[2])
        self.assertEqual(facts[3]["day"], 3)
        self.join()
        self.assertEqual(self.state(), state)
        self.assertEqual(Book(self.book).facts()[2]["threads"]["open"][0]["due"], 40)
        self.assertEqual({k: v for k, v in self.files().items() if k != "facts/0002.yaml"},
                         {k: v for k, v in was.items() if k != "facts/0002.yaml"})

    def edit(self, rel, *pairs):
        p = self.book / rel
        text = p.read_text(encoding="utf-8")
        for a, b in pairs:
            self.assertIn(a, text)
            text = text.replace(a, b, 1)
        p.write_text(text, encoding="utf-8")

    def events(self):
        return [(e["event"], e["day"], e["date"]) for e in Story(Book(self.book)).timeline]

    def test_join_ends_where_the_second_chapter_ends(self):
        """Day 10 and day 11 in one chapter end on day 11, and what happened on day 10 still did."""
        self.edit("facts/0004.yaml", ("location: azure-peak", "location: lin-village"))
        was, state, events = self.files(), self.state(), self.events()
        look = self.ok("join_look", n=3)
        self.assertTrue(any("gets the day and the place of chapter 4" in w for w in look["warn"]), look["warn"])
        self.join(3)
        f = Book(self.book).facts()[3]
        self.assertEqual((f["day"], f["date"], f["location"], f["pov"]), (11, "Year 1, Spring, Day 11", "lin-village", "lin-feng"))
        self.assertEqual(self.events(), events)
        self.assertEqual(self.state(), state)
        self.ok("undo")
        self.same(self.files(), was)

    def test_join_keeps_what_the_second_chapter_does_not_say(self):
        self.edit("facts/0004.yaml", ("date: Year 1, Spring, Day 11\n", ""), ("day: 11\n", ""), ("location: azure-peak\n", ""))
        state = self.state()
        self.join(3)
        f = Book(self.book).facts()[3]
        self.assertEqual((f["day"], f["date"], f["location"]), (10, "Year 1, Spring, Day 10", "azure-peak"))
        self.assertEqual(self.state(), state)

    def test_join_with_a_flashback_stays_in_the_present(self):
        self.edit("facts/0004.yaml", ("day: 11\n", "day: 2\nflashback: true\ntimeline:\n  - {event: The fire, who: [lin-feng]}\n"),
                  ("date: Year 1, Spring, Day 11", "date: Long ago"), ("location: azure-peak", "location: lin-village"))
        state, events = self.state(), self.events()
        self.join(3)
        f = Book(self.book).facts()[3]
        self.assertEqual((f["day"], f["location"], f.get("flashback")), (10, "azure-peak", None))
        self.assertEqual((self.events(), self.state()), (events, state))

    def test_split_of_a_flashback(self):
        self.edit("facts/0002.yaml", ("day: 3\n", "day: 0\nflashback: true\n"))
        was, state = self.files(), self.state()
        self.split()
        self.assertTrue(Book(self.book).facts()[3]["flashback"])
        self.assertEqual(self.state(), state)
        self.join()
        self.same(self.files(), was)

    def test_the_check_sees_another_day_or_place(self):
        a = self.state()
        for key, val in (("day", 9), ("date", "x"), ("location", "lin-village")):
            story = Story(Book(self.book))
            story.chapters[max(story.chapters)][key] = val
            self.assertIn("day or the place", bookops._state_gap(a, bookops.story_state(story), story))

    def test_undo_with_new_briefs(self):
        """A brief or a report the app wrote since does not block the undo, and is still there after it."""
        made = {"brief-0002.md": b"new 2", "brief-0003.md": b"new 3", "audit-0004.md": b"new 4", "check-0006.md": b"new 6",
                "rollup-ch-0001-0002.md": b"new roll", "metrics.md": b"new table"}
        for op, n in (("split", 2), ("join", 2), ("join", 3)):
            with self.subTest(op=op, n=n):
                was = self.files()
                getattr(self, op)(n)
                there = {p.name for p in (self.book / "briefs").iterdir()} | made.keys()
                for name, data in made.items():
                    self.put(f"briefs/{name}", data)
                self.assertEqual(self.ok("last")["last"]["why"], "")
                self.ok("undo")
                now = self.files()
                for k, data in was.items():
                    if not bookops.GENERATED.fullmatch(k):
                        self.assertEqual(now[k], data, k)
                texts = [v for k, v in now.items() if k.startswith("briefs/")]
                for name, data in made.items():
                    self.assertEqual(texts.count(data), 1, name)
                self.assertEqual(len(texts), len(there))
                for p in (self.book / "briefs").iterdir():     # as before for the next round
                    if f"briefs/{p.name}" not in was:
                        p.unlink()
                for k, data in was.items():
                    if k.startswith("briefs/"):
                        self.put(k, data)

    def test_undo_with_a_brief_taken_away_or_made_again(self):
        self.split()
        (self.book / "briefs/audit-0005.md").unlink()
        self.put("briefs/brief-0006.md", "made again")
        self.ok("undo")
        self.assertFalse((self.book / "briefs/audit-0004.md").exists())
        self.assertEqual((self.book / "briefs/brief-0005.md").read_bytes(), b"made again")

    def test_a_draft_written_since_still_blocks_the_undo(self):
        self.split()
        self.put("briefs/chapter-4-draft-new.md", "mine")
        self.assertIn("changed since", self.bad("undo"))

    def test_join_says_what_the_plans_lose(self):
        p = self.book / "outline/plan.yaml"
        text = p.read_text(encoding="utf-8")
        self.put("outline/plan.yaml", text + "7:\n  title: Late\n  goal: Go # slowly\n  payoff_type: reveal\n  words: 1200\n"
                 "  hook_type: question\n\n# the big fight\n8:\n  title: Later\n  goal: Stay\n  payoff_type: fight\n"
                 "  words: 1500\n  hook_type: threat\n# from here on: volume two\n9:\n  goal: \"no # remark\"\n10:\n  goal: Out\n")
        for n in (5, 6, 7, 8, 9, 10):
            self.put(f"chapters/{n:04d}.md", f"---\ntitle: T{n}\n---\nText {n}.\n")
        self.api = app.Api(dry_scrape=True)
        warn = "\n".join(self.ok("join_look", n=7)["warn"])
        self.assertIn("Remarks (after a #) in the plans of chapters 7 and 8", warn)
        self.assertRegex(warn, r"only one title, payoff or number of words, so what the plan of chapter 8")
        self.assertRegex(warn, r"only one hook, so what the plan of chapter 7")
        self.assertNotIn("goal", warn)
        warn = "\n".join(self.ok("join_look", n=9)["warn"])
        self.assertNotIn("Remarks", warn)
        self.assertNotIn("the plan of", warn)
        self.join(7)
        text = p.read_text(encoding="utf-8")
        self.assertIn("# the big fight\n# from here on: volume two\n8:\n", text)       # remarks of what follows stay
        self.assertEqual(Book(self.book).plan()[7]["goal"], "Go Stay")

    def test_join_says_what_stood_above_the_text(self):
        self.put("chapters/0004.md", "---\ntitle: Ashes\nauthor_note: thanks\n# ask Kim\n---\nThe end.\n")
        warn = "\n".join(self.ok("join_look", n=3)["warn"])
        self.assertIn("more than a title: author note and remarks (after a #)", warn)
        self.put("chapters/0004.md", "---\ntitle: \"Ashes # 2\"\n---\nThe end.\n")
        self.assertNotIn("more than a title", "\n".join(self.ok("join_look", n=3)["warn"]))

    def test_moving_a_line_that_changes_the_end_is_refused(self):
        self.put("facts/0002.yaml", "chapter: 2\ntitle: Old Wu\nchanges:\n  - {id: lin-feng, field: realm, value: Qi 1}\n"
                 "  - {id: lin-feng, field: realm, value: Qi 2}\n")
        self.api = app.Api(dry_scrape=True)
        was = self.files(times=True)
        self.ok("split_look", n=2, line=CUT, moves=["changes:1"])
        said = self.bad("split_look", n=2, line=CUT, moves=["changes:0"])
        self.assertRegex(said, "Lin Feng's realm would end up different|error|different")
        self.bad("split_look", n=2, line=CUT, moves=["changes:9"])
        self.bad("split_look", n=2, line=CUT, moves=["nonsense"])
        self.same(self.files(times=True), was)


class Broken(Rich):
    """A write that fails at any step leaves the novel as it was. With NOVELKIT_FULL=1 with every kind of file in the novel
    (about 200 steps for each test, many minutes); else with fewer files, which go through the same steps."""

    def setUp(self):
        super().setUp()
        if not FULL:
            for f in (self.book / "app").glob("*.json"):
                if f.stem not in ("notes", "calendar", "reading"):
                    f.unlink()
            for sub in ("briefs", "metrics", "reader", "summaries/chunks"):
                shutil.rmtree(self.book / sub)
            self.api = app.Api(dry_scrape=True)
        self.was = self.files(times=True)
        self.jobs = store.read(store.global_file("jobs"))
        p = mock.patch.object(safety, "save_checkpoint", lambda *a, **k: {"id": "x", "name": "x", "at": "x"})
        p.start()
        self.addCleanup(p.stop)
        real, made = bookops._prepare, {}

        def once(*a, **k):                       # the novel is the same before every try, so what moves is worked out once
            key = repr((a[1:], sorted(k.items())))
            if key not in made:
                made[key] = real(*a, **k)
            c = copy.copy(made[key])
            for name, v in vars(c).items():
                if isinstance(v, (dict, list, set)):
                    setattr(c, name, v.copy())
            return c
        p = mock.patch.object(bookops, "_prepare", once)
        p.start()
        self.addCleanup(p.stop)

    def hist(self):
        top = self.tmp / "appdata/history"
        out = {}
        for f in top.rglob("index.json"):
            d = json.loads(f.read_text(encoding="utf-8"))
            self.assertEqual(Path(d["path"]).name, f.parent.name)
            for v in d["versions"]:
                self.assertTrue((f.parent / f"{v['id']}.v").is_file())
            out[f.parent.relative_to(top).as_posix()] = len([v for v in d["versions"] if v["reason"] == "edited"])
        return out

    def go(self, op):
        self.api = app.Api(dry_scrape=True)
        if op == "undo":
            return self.x("undo")
        if op == "split":
            look = self.ok("split_look", n=2, line=CUT, moves=["quotes:0"])
            return self.x("split", n=2, line=CUT, moves=["quotes:0"], key=look["key"], typed=2)
        look = self.ok("join_look", n=2)
        return self.x("join", n=2, key=look["key"], typed=2)

    def each_step(self, op, what, make):
        """Let call number 1, 2, 3 ... of `what` fail until the change gets through. -> how many steps were broken."""
        real, k = getattr(bookops, what), 0
        was, hist, job = self.files(times=True), self.hist(), self.job()
        while True:
            count, dead, lock = [0], [], threading.Lock()

            def broken(*a, _k=k):
                with lock:
                    count[0] += 1
                    mine = count[0] == _k + 1
                    if dead:                         # the PC is off: the other threads write nothing more either
                        raise Crash()
                    if mine and make != self.fail:   # == on purpose: a bound method is a new object each time
                        dead.append(1)
                return make(real, *a) if mine else real(*a)
            with mock.patch.object(bookops, what, broken):
                try:
                    r = self.go(op)
                except Crash:
                    r = {"error": "crash"}
            if dead:                                     # the app starts again
                self.api = app.Api(dry_scrape=True)
                self.assertNotIn("error", self.api.x("bookops.recover", {}))
                if self.hold() == ["last"] and op != "undo":     # cut off right after the very last step
                    r = {"ok": True}
            if count[0] <= k:
                self.assertNotIn("error", r, r)
                return k
            if "error" in r:
                self.same(self.files(times=True), was)
                self.assertEqual(self.job(), job)
                self.assertEqual({x: n for x, n in self.hist().items() if n}, {x: n for x, n in hist.items() if n}, f"step {k + 1}")
                self.assertNotIn("now", self.hold())
                self.assertFalse([p for p in self.book.rglob("*") if history.is_temp(p.name) or p.name.endswith(".kept")])
            else:                                    # a step after the change was complete: then it has to be complete
                self.assertTrue(op == "undo" or (self.book / "chapters/0005.md").exists() == (op == "split"))
                return k
            k += 1
            self.assertLess(k, 400)

    def fail(self, real=None, *a):
        if isinstance(real, str) or real is None:
            return super().fail(real)
        raise OSError(28, "No space left on device", str(a[0]))

    @staticmethod
    def crash(real, *a):
        raise Crash()

    @staticmethod
    def crash_after(real, *a):
        real(*a)
        raise Crash()

    def test_split_disk_full_while_moving(self):
        self.assertGreater(self.each_step("split", "_mv", self.fail), MANY)

    def test_split_disk_full_while_writing(self):
        self.assertGreater(self.each_step("split", "_write_new", self.fail), MANY // 3)

    def test_join_disk_full_while_moving(self):
        self.assertGreater(self.each_step("join", "_mv", self.fail), MANY)

    def test_join_index_fails(self):
        self.assertGreater(self.each_step("join", "_fix_index", self.fail), 0)

    def test_split_index_fails(self):
        self.assertGreater(self.each_step("split", "_fix_index", self.fail), 1)

    def test_split_power_cut_before_each_move(self):
        self.assertGreater(self.each_step("split", "_mv", self.crash), MANY)

    def test_join_power_cut_after_each_move(self):
        self.assertGreater(self.each_step("join", "_mv", self.crash_after), MANY)

    def test_undo_fails_at_each_step(self):
        self.split()
        self.assertGreater(self.each_step("undo", "_mv", self.fail), MANY)
        self.same(self.files(times=True), self.was)

    def test_undo_power_cut_at_each_step(self):
        self.split()
        self.assertGreater(self.each_step("undo", "_mv", self.crash), MANY)
        self.same(self.files(times=True), self.was)

    def damaged_hold(self, text='{"old": ['):
        now = bookops._hold_root() / self.book.name / "now"
        now.mkdir(parents=True)
        (now / "list.json").write_text(text, encoding="utf-8")
        (now / "0").write_text("the old chapter", encoding="utf-8")
        return now

    def kept(self):
        """The hold folders of this novel that still have the old chapter."""
        return [p.parent for p in (bookops._hold_root() / self.book.name).glob("*/0")]

    def test_a_damaged_list_is_told_once_and_the_novel_can_be_split_again(self):
        for text in ('{"old": [', "", "[]", '{"book": "x", "old": [["a"]], "new": [], "index": {}}'):
            with self.subTest(text=text):
                now = self.damaged_hold(text)
                with mock.patch.object(bookops, "_log") as log:
                    r = self.api.x("bookops.recover", {})
                self.assertIn("the list of moved files", log.call_args[0][0])
                self.assertFalse(r["ok"])
                aside, = self.kept()
                self.assertTrue(aside.name.startswith("now-damaged-"), aside)
                self.assertEqual((aside / "0").read_text(encoding="utf-8"), "the old chapter")
                self.assertFalse(now.exists())
                for part in (str(aside), "Nothing was deleted", "Chapters may be missing", "Settings, Backups"):
                    self.assertIn(part, r["message"])
                self.assertNotIn("start the app again", r["message"])
                self.assertEqual(self.api.x("bookops.recover", {}), {"done": False})
                was = self.files()
                self.split()
                self.join()
                self.same(self.files(), was)
                self.assertEqual(self.kept(), [aside])
                shutil.rmtree(aside)

    def test_a_list_that_is_gone_or_misses_a_file_deletes_none_of_the_old_files(self):
        for text in (None, json.dumps({"book": str(self.book), "old": [], "new": [], "index": {}})):
            with self.subTest(text=text):
                now = self.damaged_hold("")
                (now / "old").mkdir()
                os.rename(now / "0", now / "old" / "0")
                (now / "list.json").unlink() if text is None else (now / "list.json").write_text(text, encoding="utf-8")
                r = self.api.x("bookops.recover", {})
                self.assertFalse(r.get("ok", True), r)
                aside, = now.parent.glob("now-damaged-*")
                self.assertEqual((aside / "old" / "0").read_text(encoding="utf-8"), "the old chapter")
                self.assertIn(str(aside), r["message"])
                shutil.rmtree(aside)

    @unittest.skipUnless(os.name == "nt", "Windows file locks")
    def test_a_finished_change_that_could_not_be_cleared_is_not_called_damaged(self):
        now = self.damaged_hold('{"book": "x", "old": [], "new": [], "index": {}}')
        (now / "old").mkdir()
        os.rename(now / "0", now / "old" / "0")
        with open(now / "old" / "0", "rb"):
            bookops._away(now)
        self.assertTrue(now.exists())
        self.assertEqual(self.api.x("bookops.recover", {}), {"done": False})
        self.assertFalse(now.exists())

    @unittest.skipUnless(os.name == "nt", "Windows file locks")
    def test_a_damaged_list_with_a_file_in_use_waits_and_deletes_nothing(self):
        now = self.damaged_hold()
        with open(now / "0", "rb"):
            for _ in range(2):                             # two starts of the app
                r = self.api.x("bookops.recover", {})
                self.assertFalse(r["ok"])
                self.assertIn(f"{now}.", r["message"])
                self.assertIn("Another program has a file in that folder open", r["message"])
                self.assertEqual(self.kept(), [now])
        self.bad("split_look", n=2, line=CUT, title="", moves=[])
        self.assertIn("now-damaged-", self.api.x("bookops.recover", {})["message"])
        self.assertEqual(len(self.kept()), 1)
        self.ok("split_look", n=2, line=CUT, title="", moves=[])

    def test_a_damaged_undo_is_told_and_its_old_files_stay(self):
        self.split()
        last = bookops._hold_root() / self.book.name / "last"
        olds = sorted(p.name for p in (last / "old").iterdir())
        self.assertTrue(olds)
        (last / "list.json").write_text("{", encoding="utf-8")
        self.assertIn(str(last), self.ok("last")["why"])
        self.assertIn(str(last), self.x("undo")["error"])
        self.join()                                        # the next change does not delete them either
        aside, = last.parent.glob("last-damaged-*")
        self.assertEqual(sorted(p.name for p in (aside / "old").iterdir()), olds)
        self.assertEqual(self.ok("last")["last"]["op"], "join")

    def test_power_cut_again_while_putting_back(self):
        """Cut off in the second half, then cut off again at each step of putting it back."""
        real, late = bookops._mv, MANY + 5
        for k in range(0, 200, 7 if FULL else 3):
            count = itertools.count(1)

            def later(*a):
                if next(count) >= late:
                    raise Crash()
                return real(*a)
            with mock.patch.object(bookops, "_mv", later), self.assertRaises(Crash):
                self.go("split")
            again = [0]

            def cut(*a, _k=k):
                again[0] += 1
                if again[0] > _k:
                    raise Crash()
                return real(*a)
            with mock.patch.object(bookops, "_mv", cut):
                try:
                    self.api.x("bookops.recover", {})
                except Crash:
                    pass
            r = self.api.x("bookops.recover", {})
            self.assertNotIn("error", r)
            self.same(self.files(times=True), self.was)
            if again[0] <= k:
                break

    def job(self):
        return next(x["chapter"] for x in store.read(store.global_file("jobs"))["jobs"] if x["id"] == "j1")

    def test_power_cut_after_the_jobs_moved(self):
        """Cut off when the files are in and the list of Claude jobs has the new numbers: both go back."""
        for op, moved in (("split", 5), ("join", 3)):
            for what in ("_keep", "_put_jobs"):
                with self.subTest(op=op, what=what):
                    seen, real = [], getattr(bookops, what)

                    def cut(*a):
                        if what == "_put_jobs":
                            real(*a)
                        seen.append(self.job())
                        raise Crash()
                    with mock.patch.object(bookops, what, cut), self.assertRaises(Crash):
                        self.go(op)
                    self.assertEqual(seen, [moved])
                    self.assertTrue(self.api.x("bookops.recover", {})["ok"])
                    self.same(self.files(times=True), self.was)
                    self.assertEqual(self.job(), 4)
        self.split()
        real = bookops._put_jobs

        def cut(*a):
            real(*a)
            raise Crash()
        was = self.files()
        with mock.patch.object(bookops, "_put_jobs", cut), self.assertRaises(Crash):
            self.x("undo")
        self.assertEqual(self.job(), 4)
        self.api.x("bookops.recover", {})
        self.assertEqual(self.job(), 5)
        self.same(self.files(), was)
        self.ok("undo")
        self.assertEqual(self.job(), 4)

    def test_until_it_is_put_back_nothing_else_starts(self):
        real, count = bookops._mv, itertools.count(1)

        def cut(*a):
            if next(count) >= MANY * 3 // 4:
                raise Crash()
            return real(*a)
        with mock.patch.object(bookops, "_mv", cut), self.assertRaises(Crash):
            self.go("split")
        self.api = app.Api(dry_scrape=True)
        r = self.x("undo")
        self.assertIn("cut off", r["error"])
        r = self.api.x("bookops.recover", {})
        self.assertTrue(r["done"] and r["ok"], r)
        self.assertEqual(self.api.x("bookops.recover", {}), {"done": False})
        self.same(self.files(times=True), self.was)

    @unittest.skipUnless(os.name == "nt", "Windows file locks")
    def test_a_file_held_open_by_another_program(self):
        held = subprocess.Popen([sys.executable, "-c", "import sys,msvcrt,os\nimport ctypes\n"
                                 "h=ctypes.windll.kernel32.CreateFileW(sys.argv[1],0x80000000,1,None,3,0,None)\n"
                                 "print('held',flush=True)\nsys.stdin.read()", str(self.book / "facts/0004.yaml")],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        try:
            self.assertEqual(held.stdout.readline().strip(), b"held")
            r = self.go("split")
            self.assertIn("Everything was put back", r["error"])
            self.same(self.files(times=True), self.was)
        finally:
            held.stdin.close()
            held.wait(20)
            held.stdout.close()
        self.assertNotIn("error", self.go("split"))


class Refused(Rich):
    def unchanged(self, name, said, **args):
        was = self.files(times=True)
        r = self.bad(name, **args)
        self.assertRegex(r, said)
        self.same(self.files(times=True), was)

    def test_wrong_input(self):
        self.unchanged("start", "no text", n=77)
        self.unchanged("start", "whole number|number", n="x")
        self.unchanged("split_look", "can't be split at that line", n=2, line=1)
        self.unchanged("split_look", "can't be split at that line", n=2, line=0)
        self.unchanged("split_look", "can't be split at that line", n=2, line=999)
        self.unchanged("split_look", ".", n=2, line="x")
        self.unchanged("join_look", "no text for chapter 5", n=4)
        self.unchanged("join_look", "no text", n=0)
        self.unchanged("split", "changed since", n=2, line=CUT, key="", typed=2)
        self.assertIn("error", self.x("start", book=str(self.tmp), n=1))

    def test_one_paragraph(self):
        self.put("chapters/0004.md", "Just one line.")
        self.unchanged("start", "only one paragraph", n=4)

    def test_stale_list(self):
        for rel in ("chapters/0004.md", "facts/0001.yaml", "app/notes.json", "canon/characters/lin-feng.md"):
            key = self.ok("split_look", n=2, line=CUT)["key"]
            p = self.book / rel
            p.write_bytes(p.read_bytes() + b"\n")
            self.unchanged("split", "changed since", n=2, line=CUT, key=key, typed=2)

    def test_changed_at_the_last_moment(self):
        """Somebody saves a file between the check and the move."""
        key = self.ok("split_look", n=2, line=CUT)["key"]
        real = bookops._old_rows

        def late(paths):
            out = real(paths)
            p = self.book / "facts/0004.yaml"
            p.write_bytes(p.read_bytes() + b"# more\n")
            return out
        with mock.patch.object(bookops, "_old_rows", late):
            self.assertIn("changed since", self.bad("split", n=2, line=CUT, key=key, typed=2))
        self.assertTrue((self.book / "facts/0004.yaml").read_bytes().endswith(b"# more\n"))
        self.assertFalse((self.book / "chapters/0005.md").exists())

    def test_undo_refused_once_something_changed(self):
        for rel in ("chapters/0005.md", "app/notes.json", "canon/characters/lin-feng.md", "outline/new.md"):
            self.split()
            p = self.book / rel
            old = p.read_bytes() if p.exists() else None
            p.write_bytes((old or b"") + b" ")
            self.assertIn("changed since", self.ok("last")["last"]["why"])
            self.unchanged("undo", "changed since")
            os.utime(p) if old is None else p.write_bytes(old)
            if old is None:
                p.unlink()
            self.join()

    def test_damaged_files(self):
        for rel, bad, said in (("app/notes.json", "{", "damaged"), ("facts/0004.yaml", "a: [", "chapter 4 has a mistake"),
                               ("facts/0002.yaml", "a: [", "chapter 2 has a mistake"), ("outline/plan.yaml", "a: [", "mistake"),
                               ("outline/arcs.yaml", "a: [", "mistake"), ("chapters/0002.md", b"\xff\xfe\x00x", "."),
                               ("app/published/0003.json", "]", "damaged")):
            old = (self.book / rel).read_bytes()
            self.put(rel, bad)
            self.api = app.Api(dry_scrape=True)
            self.unchanged("split_look", said, n=2, line=CUT)
            self.put(rel, old)

    def test_files_in_the_way(self):
        self.put("chapters/2.md", "again")
        self.api = app.Api(dry_scrape=True)
        self.unchanged("split_look", "two text files", n=2, line=CUT)
        (self.book / "chapters/2.md").unlink()
        self.put("briefs/chapter-4-draft.md/x", "a folder in the way")
        self.unchanged("split_look", "in the way", n=2, line=CUT)

    def test_read_only(self):
        p = self.book / "chapters/0004.md"
        os.chmod(p, 0o444)
        try:
            self.unchanged("split_look", "read-only", n=2, line=CUT)
        finally:
            os.chmod(p, 0o666)

    def test_unsaved_text(self):
        key = self.ok("split_look", n=2, line=CUT)["key"]
        with mock.patch.object(safety, "_entries", lambda: {"a": {"kind": "chapter", "book": self.p, "ref": 4}}):
            self.unchanged("split", "unsaved", n=2, line=CUT, key=key, typed=2)

    def test_only_the_second_has_facts(self):
        (self.book / "facts/0002.yaml").unlink()
        self.api = app.Api(dry_scrape=True)
        self.unchanged("join_look", "chapter 2 isn.t", n=2)

    def test_single_chapter_arc(self):
        self.put("outline/arcs.yaml", "arcs:\n  - {id: a, title: One, chapters: [1, 2]}\n  - {id: b, title: Two, chapters: [3, 3]}\n")
        self.api = app.Api(dry_scrape=True)
        self.unchanged("join_look", "Two", n=2)

    def test_two_at_once(self):
        key = self.ok("split_look", n=2, line=CUT)["key"]
        self.assertTrue(bookops._OP.acquire(blocking=False))
        try:
            self.unchanged("split", "still being made", n=2, line=CUT, key=key, typed=2)
        finally:
            bookops._OP.release()
        let_go = bookops._busy()
        try:
            self.unchanged("split", "Another window", n=2, line=CUT, key=key, typed=2)
        finally:
            let_go()


class Published(Rich):
    def setUp(self):
        super().setUp()
        d = self.app_file("calendar")
        d["sites"]["royal-road"]["published"] = {"1": "2026-12-01", "2": "2026-12-02", "3": "2026-12-03"}
        self.put("app/calendar.json", d)
        self.api = app.Api(dry_scrape=True)

    def test_the_number_has_to_be_typed(self):
        look = self.ok("split_look", n=2, line=CUT)
        self.assertEqual(look["type"], 2)
        self.assertIn("published", look["warn"][0])
        was = self.files(times=True)
        for typed in (None, "", "3", "x", True):
            self.assertIn("Type 2", self.bad("split", n=2, line=CUT, key=look["key"], typed=typed))
        self.same(self.files(times=True), was)
        self.ok("split", n=2, line=CUT, key=look["key"], typed="2")
        d = self.app_file("calendar")["sites"]["royal-road"]["published"]
        self.assertEqual(d, {"1": "2026-12-01", "2": "2026-12-02", "4": "2026-12-03"})

    def test_after_the_newest_no_typing(self):
        self.put("chapters/0004.md", "One.\n\nTwo.\n")
        self.api = app.Api(dry_scrape=True)
        look = self.ok("split_look", n=4, line=2)
        self.assertIsNone(look["type"])
        self.ok("split", n=4, line=2, key=look["key"])


def app_names(root: Path) -> tuple[set, dict]:
    """Every name used for a file of the app inside a novel, also through helpers that pass the name on."""
    trees = {p: ast.parse(p.read_text(encoding="utf-8")) for p in root.rglob("*.py")}
    helpers, found, grew = {"book_file": (1, "name")}, set(), True
    while grew:
        grew = False
        for p, tree in trees.items():
            const = {x.targets[0].id: x.value.value for x in tree.body if isinstance(x, ast.Assign) and
                     isinstance(x.targets[0], ast.Name) and isinstance(x.value, ast.Constant)}
            for fn in [tree, *(f for f in ast.walk(tree) if isinstance(f, ast.FunctionDef))]:
                args = [a.arg for a in fn.args.args] if fn is not tree else []
                for c in ast.walk(fn):
                    if not isinstance(c, ast.Call):
                        continue
                    f = c.func.attr if isinstance(c.func, ast.Attribute) else getattr(c.func, "id", "")
                    home = p.with_name(c.func.value.id + ".py") if isinstance(c.func, ast.Attribute) and \
                        isinstance(c.func.value, ast.Name) else p
                    at = helpers.get("book_file") if f == "book_file" else helpers.get((home, f))
                    if not at:
                        continue
                    a = c.args[at[0]] if len(c.args) > at[0] else next((k.value for k in c.keywords if k.arg == at[1]), None)
                    if isinstance(a, ast.Constant):
                        found.add(a.value)
                    elif isinstance(a, ast.Name) and a.id in const:
                        found.add(const[a.id])
                    elif isinstance(a, ast.Name) and a.id in args and (p, fn.name) not in helpers:
                        helpers[(p, fn.name)] = (args.index(a.id), a.id)
                        grew = True
    return found, helpers


class Known(Rich):
    def test_every_app_file_is_known(self):
        """A new file of the app has to say whether it holds chapter numbers: add it to APP (and to the samples here) or to
        NO_CHAPTERS in features/bookops.py."""
        found, _ = app_names(Path(bookops.__file__).resolve().parent.parent)
        self.assertGreater(len(found), 40)
        known = bookops.APP.keys() | bookops.APP_STALE.keys() | bookops.NO_CHAPTERS
        self.assertEqual(found - known, set())
        self.assertEqual(set(bookops.APP) - set(self.samples) - {"problems"}, set())
        self.assertEqual(set(bookops.APP) - set(bookops.WORDS) - {"comfort-mix", "stats-cache"}, set())

    def test_the_finder_sees_a_new_file(self):
        root = self.tmp / "code"
        root.mkdir()
        (root / "a.py").write_text("def _bf(b, name):\n    return store.book_file(b, name)\ndef f(b):\n    return _bf(b, 'brandnew')\n",
                                   encoding="utf-8")
        self.assertEqual(app_names(root)[0], {"brandnew"})


class Small(Base):
    def test_empty_book_and_no_facts(self):
        other = self.books / "empty"
        other.mkdir()
        (other / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.listed.append(other)
        self.assertIn("no text", self.bad("start", book=str(other), n=1))
        self.assertEqual(self.ok("last", book=str(other)), {"last": None})
        (other / "chapters").mkdir()
        (other / "chapters/1.md").write_bytes(b"One.\nTwo.\nThree.")
        self.api = app.Api(dry_scrape=True)
        self.assertEqual([r["line"] for r in self.ok("start", book=str(other), n=1)["rows"]], [1, 2])
        key = self.ok("split_look", book=str(other), n=1, line=2)["key"]
        self.ok("split", book=str(other), n=1, line=2, key=key)
        self.assertEqual({p.name: p.read_bytes() for p in (other / "chapters").iterdir()}, {"1.md": b"One.\nTwo.\n", "2.md": b"Three."})
        key = self.ok("join_look", book=str(other), n=1)["key"]
        self.ok("join", book=str(other), n=1, key=key)

    def test_reader_offers_the_line_he_looks_at(self):
        self.put("chapters/0002.md", TWO)
        self.assertEqual(self.ok("start", n=2, line=5)["line"] in (4, 6), True)
        self.assertEqual(self.ok("start", n=2, line=6)["line"], 6)

    def test_nothing_written_by_looking(self):
        was = self.files(times=True)
        self.ok("start", n=2)
        self.ok("split_look", n=2, line=self.ok("start", n=2)["line"])
        self.ok("join_look", n=1)
        self.same(self.files(times=True), was)
        self.assertEqual(self.hold(), [])


class Big(Base):
    def test_1200_chapters(self):
        big = self.books / "big"
        big.mkdir()
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True, timeout=300)
        self.listed.append(big)
        p = big / "chapters/0600.md"
        p.write_bytes(p.read_bytes().replace(b"sword ", b"sword.\n\n", 40))
        b = str(big)
        times = {}

        def timed(name, **args):
            t = time.perf_counter()
            r = self.ok(name, book=b, **args)
            times[name] = round(time.perf_counter() - t, 2)
            return r
        was = self.files(folder=big)
        self.api.x("arcs.load", {"path": b})
        t = time.perf_counter()
        safety.save_checkpoint(big, "yardstick")
        times["checkpoint"] = round(time.perf_counter() - t, 2)
        s = timed("start", n=600)
        self.assertGreater(len(s["rows"]), 30)
        line = s["line"]
        look = timed("split_look", n=600, line=line)
        timed("split", n=600, line=line, key=look["key"])
        self.assertEqual(len(list((big / "chapters").iterdir())), 1201)
        look = timed("join_look", n=600)
        timed("join", n=600, key=look["key"])
        self.same(self.files(folder=big), was)
        timed("undo")
        self.assertEqual(len(list((big / "chapters").iterdir())), 1201)
        print("\n1,200 chapters, seconds:", times, file=sys.stderr)
        self.assertLess(times["split"], 60)
        self.assertLess(times["join"], 60)



@unittest.skipUnless(shutil.which("node"), "node is not installed")
class PageNumbers(unittest.TestCase):
    """Every chapter number the page remembers moves along with a split, a join and their undo."""
    page = Path(bookops.__file__).resolve().parents[1] / "page"

    def src(self, name):
        return (self.page / name).read_text(encoding="utf-8")

    def hook(self, name, n=0):
        """The n-th OA.onMoved(...) of a page file, as it is written there."""
        t, i = self.src(name), -1
        for _ in range(n + 1):
            i = t.index("OA.onMoved(", i + 1)
        depth, j = 0, t.index("(", i)
        while True:
            depth += {"(": 1, ")": -1}.get(t[j], 0)
            j += 1
            if not depth:
                return t[i:j] + ";"

    def node(self, js):
        r = subprocess.run([shutil.which("node"), "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_the_numbers_move(self):
        core, ops, plan = self.src("00-core.js"), self.src("87-bookops.js"), self.src("35-planplus.js")
        moved = core[core.index("const MOVED="):core.index("function send(name,args)")]
        shift = ops[ops.index("const shift="):ops.index("\n", ops.index("const shift="))]
        js = """const DRAFT=new Map(),OA_ERR=[],at={value:5,max:9},cur="b";const OA={cur:()=>cur,onMoved:f=>MOVED.push(f)};
const S0="\\u0001";""" + moved + shift + """
let D={};const HS={list:[{book:"b",at:null,ch:6},{book:"b",at:3,ch:null},{book:"x",at:6,ch:6}]},LS_={drop(){}},LV={open:3};let dropped=0;const FS={drop(){dropped++}};
const RP={book:"b",first:"2",last:"6",result:1,undone:1},rpReset=()=>{};
const REF={"b|left":"6","b|right":"old","x|left":"6"};
const AT={b:{n:6,ch:7}},FOUND={["b"+S0+"6"]:1,["x"+S0+"6"]:1};
const T={chapter:6,result:1};
const one1={ST:{b:{ch:6,undo:1,forms:{6:{d:1,v:"six"},7:{d:0,v:"seven"},4:{d:1,v:"four"}}}}},one2={ST:{b:{a:2,b:6,form:{chapters:"3, 6-8"}}}};
""" + self.hook("25-finding.js") + "{const ST=FS;" + self.hook("25-finding.js", 1) + "}" + self.hook("27-revise.js") + self.hook("45-claudeplus.js") \
            + "{const ST=one1.ST,dirty=f=>!!f.d;" + self.hook("35-planplus.js") + "}{const ST=one2.ST;" + self.hook("52-canon.js") + "}" \
            + self.hook("87-bookops.js") + """
for(const [k,v] of [["Chapter plan"+S0+"b"+S0+"#oapp-c6-goal",1],["Replace"+S0+"b"+S0+"#fdLast",2],["Chapter plan"+S0+"x"+S0+"#oapp-c6-goal",3],["Notes"+S0+"b"+S0+"#text",4]])DRAFT.set(k,v);
const see=()=>JSON.parse(JSON.stringify({at:[+at.value,+at.max],hist:HS.list.map(p=>[p.at,p.ch]),rp:[RP.first,RP.last,RP.result],ref:REF,ask:AT.b,found:Object.keys(FOUND).length,
 term:[T.chapter,T.result],plan:[one1.ST.b.ch,one1.ST.b.undo,Object.entries(one1.ST.b.forms).map(([n,f])=>n+f.v)],canon:[one2.ST.b.a,one2.ST.b.b,one2.ST.b.form.chapters],draft:[...DRAFT.keys()].map(k=>k.split(S0).slice(1).join())}));
const out=[];moved("b",shift("split",3));out.push(see());moved("b",shift("join",3));out.push(see());out.push(OA_ERR);
process.stdout.write(JSON.stringify(out))"""
        self.assertIn("d.gen!==(S.gen||0)", plan)       # an answer about the old numbers is not shown
        a, b, err = self.node(js)
        self.assertEqual(err, [])
        self.assertEqual(a, {"at": [6, 10], "hist": [[None, 7], [3, None], [6, 6]], "rp": ["2", "7", None],
                             "ref": {"b|left": "7", "b|right": "old", "x|left": "6"}, "ask": {"n": 7, "ch": 8}, "found": 1,
                             "term": [7, None], "plan": [7, None, ["5four", "7six"]], "canon": [2, 7, "3, 7-9"],
                             "draft": ["b,#oapp-c7-goal", "x,#oapp-c6-goal", "b,#text"]})
        self.assertEqual([b["at"], b["hist"][0], b["plan"], b["canon"], b["ask"], b["draft"][0]],
                         [[5, 9], [None, 6], [6, None, ["4four", "6six"]], [2, 6, "3, 6-8"], {"n": 6, "ch": 7}, "b,#oapp-c6-goal"])

    def test_split_join_and_undo_tell_the_page(self):
        t = self.src("87-bookops.js")
        self.assertRegex(t, r'made\([^\n]*,n\+1,"split",n\)')
        self.assertRegex(t, r'made\([^\n]*,n,"join",n\)')
        self.assertIn('after(book,r.n,r.op==="split"?"join":"split",r.n)', t)
        i = t.index("async function after(")
        self.assertLess(t.index("OA.moved(book", i), t.index("OA.reload", i))
        self.assertNotIn(" | ${r.after", t)
        self.assertIn('${say(r.before,"word")} above, ${say(r.after,"word")} from here on', t)


if __name__ == "__main__":
    unittest.main()
