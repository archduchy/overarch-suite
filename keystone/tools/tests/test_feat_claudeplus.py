"""Batch F (working with Claude): cost before you start, the rest of the chapter loop as buttons, saved prompts,
accepting a job's edits one by one, the brief inspector, findings to tick off and rules from notes. Everything runs on
temp copies of the demo book with temp appdata and a harmless stand-in process: claude itself is never started."""
from __future__ import annotations

import json
import os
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
import _books_guard  # noqa: E402
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import claudeplus, history, store, workflow  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"


def wait_done(api, seconds=15.0):
    end = time.time() + seconds
    while time.time() < end:
        r = api.x("workflow.job_status", {"since": 0})
        if not r.get("running"):
            return r
        time.sleep(0.05)
    raise AssertionError("job did not finish")


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-cp-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.empty = self.books / "empty"
        self.empty.mkdir()
        (self.empty / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.patch = mock.patch.object(app, "list_books", return_value=[self.book, self.empty])
        self.patch.start()
        self.api = app.Api(dry_scrape=True)
        self.p = str(self.book)
        self.old_notify, self.old_secs = workflow.RUNNER.notify, workflow.STANDIN_SECONDS
        workflow.RUNNER.notify = None  # never a Windows toast from a test
        workflow.STANDIN_SECONDS = 0.05

    def tearDown(self):
        workflow.RUNNER.shutdown()
        self.assertTrue(workflow.RUNNER.wait(15), "job reader thread still running")
        workflow.RUNNER.notify, workflow.STANDIN_SECONDS = self.old_notify, self.old_secs
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [])

    def x(self, name, path=None, /, **args):
        return self.api.x("claudeplus." + name, {"book": path or self.p, **args})

    def ok(self, name, path=None, /, **args):
        r = self.x(name, path, **args)
        self.assertNotIn("error", r, r)
        return r

    def prompt(self, kind, path=None, **args):
        return self.api.x("workflow.prompt", {"path": path or self.p, "kind": kind, **args})

    def start(self, kind, **args):
        r = self.prompt(kind, **args)
        self.assertNotIn("error", r, r)
        return self.api.x("workflow.job_start", {"path": self.p, "kind": kind, "token": r["token"], **args})

    def records(self, *recs):
        base = {"kind": "check", "book": self.p, "slug": "demo-copy", "chapter": 2, "dry": False, "state": "done",
                "title": "T", "started": 1000.0, "ended": 1000.0 + 600}
        jobs = [{"id": f"20260101-120000-{i:03d}-check", **base, **r} for i, r in enumerate(recs)]
        store.write(store.global_file("jobs"), {"jobs": jobs})

    @staticmethod
    def usage(n):
        return {"input_tokens": n, "output_tokens": 0, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}


class CostTests(Base):
    def test_median_range_and_chapter_total_from_records(self):
        self.records({"usage": self.usage(100)}, {"usage": self.usage(500), "ended": 1000 + 1200, "chapter": 3},
                     {"usage": self.usage(300), "ended": 1000 + 1800},
                     {"usage": self.usage(9999), "dry": True},                       # stand-in: never counts
                     {"usage": self.usage(7000), "state": "stopped"},                 # not finished: only in the chapter
                     {"usage": None}, {"usage": self.usage(50), "kind": "write"},
                     {"usage": self.usage(40), "book": str(self.empty)})              # another book: kind counts
        c = self.prompt("check", n=2)["cost"]
        self.assertEqual(c["jobs"], 4)
        self.assertEqual(c["tokens"], {"median": 200, "min": 40, "max": 500})
        self.assertEqual((c["minutes"]["min"], c["minutes"]["max"]), (10, 30))
        self.assertEqual(c["chapter"], {"ch": 2, "jobs": 4, "tokens": 100 + 300 + 7000 + 50})

    def test_only_the_last_ten_and_none(self):
        self.records(*[{"usage": self.usage(1000 if i < 5 else 10)} for i in range(15)])
        self.assertEqual(self.prompt("check", n=1)["cost"]["tokens"]["max"], 10)
        c = self.prompt("ask", text="who?")["cost"]
        self.assertEqual((c["jobs"], c["tokens"], c["minutes"], c["chapter"]), (0, None, None, None))
        store.global_file("jobs").write_text("{", encoding="utf-8")                   # damaged: no crash, no numbers
        self.assertEqual(self.prompt("check", n=1)["cost"]["jobs"], 0)


class LoopTests(Base):
    def drop_facts(self, *ns):
        for n in ns:
            (self.book / "facts" / f"{n:04d}.yaml").unlink()
        self.api = app.Api(dry_scrape=True)

    def test_prompts_name_agent_book_and_chapter(self):
        agents = {"plan": ("story-planner", 6), "craft": ("craft-judge", 4), "coldread": ("cold-reader", 4)}
        for kind, (agent, n) in agents.items():
            r = self.prompt(kind)
            self.assertNotIn("error", r, r)
            self.assertIn(agent, r["prompt"])
            self.assertIn("demo-copy", r["prompt"])
            self.assertIn(f"chapter {n}", r["prompt"])
            self.assertEqual((r["chapter"], r["blocked"]), (n, None))
            self.assertEqual(r["edit"], kind != "craft")
            self.assertNotIn("bypass", " ".join(r["args"]).lower())
        self.assertIn("Read,Grep,Glob", self.prompt("craft")["args"])
        self.assertNotIn("acceptEdits", self.prompt("craft")["args"])

    def test_the_cold_reader_is_never_told_the_plan(self):
        for n in (1, 4):
            p = self.prompt("coldread", n=n)["prompt"].lower()
            for word in ("plan", "outline", "canon", "contract", "dread", "secret", "skill", "claude.md"):
                self.assertNotIn(word, p)
            self.assertIn(f"briefs/read-{n:04d}.md", p)

    def test_cold_read_builds_its_pack_after_the_backup(self):
        d = self.book / "reader"
        d.mkdir(exist_ok=True)
        (d / "0004.yaml").write_text("chapter: 4\nfelt: old diary\n", encoding="utf-8")
        self.api = app.Api(dry_scrape=True)
        r = self.prompt("coldread", n=4)
        self.assertTrue(any("already has a diary" in w for w in r["warnings"]), r["warnings"])
        self.assertTrue((d / "0004.yaml").exists())            # looking at the prompt moves nothing
        s = self.start("coldread", n=4)
        self.assertTrue(s.get("ok"), s)
        done = wait_done(self.api)["job"]
        self.assertTrue((self.book / "briefs" / "read-0004.md").is_file())
        self.assertFalse((d / "0004.yaml").exists())
        self.assertTrue(history.restore_file(done["snapshot"], "reader/0004.yaml"))
        self.assertIn("old diary", (d / "0004.yaml").read_text(encoding="utf-8"))

    def test_a_pack_that_fails_stops_the_start(self):
        with mock.patch("novelkit.reader.build_readpack", side_effect=OSError("disk full")):
            s = self.start("coldread", n=4)
        self.assertIn("disk full", s["error"])
        self.assertFalse(workflow.RUNNER.running())

    def test_ingest_goes_in_order(self):
        s = self.ok("steps")["steps"]
        self.assertEqual(s["ingest"]["blocked"], "Every written chapter is ingested.")
        self.assertIn("error", self.prompt("ingest"))
        self.drop_facts(3, 4)
        s = self.ok("steps")["steps"]
        self.assertEqual((s["ingest"]["n"], s["ingest"]["blocked"]), (3, None))
        r = self.prompt("ingest")
        self.assertIn("`ingester` agent on chapter 3 only", r["prompt"])
        self.assertEqual(r["chapter"], 3)
        late = self.start("ingest", n=4)
        self.assertIn("Chapter 3 is not ingested yet", late["error"])
        self.assertFalse(workflow.RUNNER.running())
        self.assertIn("not ingested", s["plan"]["blocked"])
        self.assertIn("not ingested", self.start("plan")["error"])

    def test_rollup_due_and_not_due(self):
        self.assertIn("rollup", self.ok("steps")["steps"])
        due = [("arc", "arc-1", [1, 4]), ("chunk", "0001-0002", [1, 2])]
        with mock.patch("novelkit.brief.rollup_list", return_value=due):
            s = self.ok("steps")["steps"]["rollup"]
            self.assertEqual((s["key"], s["range"], s["blocked"]), ("ch-0001-0002", [1, 2], None))   # chunks before arcs
            r = self.prompt("rollup")
            self.assertIn("rollup --prep ch-0001-0002", r["prompt"])
            self.assertIsNone(r["chapter"])
            from novelkit.book import Book
            from novelkit.brief import rollup_prep
            self.assertIn("ch 1-2", rollup_prep(Book(self.book), s["key"])[1])               # the command takes this key
            self.drop_facts(2)
            self.assertIn("Chapter 2 is not ingested", self.ok("steps")["steps"]["rollup"]["blocked"])
        with mock.patch("novelkit.brief.rollup_list", return_value=[]):
            self.assertEqual(self.ok("steps")["steps"]["rollup"]["blocked"], "No rollup is due.")
            self.assertIn("error", self.prompt("rollup"))

    def test_empty_book_and_wrong_input(self):
        s = self.ok("steps", str(self.empty))["steps"]
        self.assertEqual((s["plan"]["n"], s["plan"]["blocked"]), (1, None))
        self.assertIn("No chapter is written yet", self.prompt("plan", str(self.empty))["prompt"])
        for k in ("craft", "coldread", "ingest", "rollup"):
            self.assertTrue(s[k]["blocked"], k)
            self.assertIn("error", self.prompt(k, str(self.empty)))
        for k in ("craft", "coldread", "ingest"):
            for bad in (99, -1, 0):
                self.assertIn("error", self.prompt(k, n=bad), (k, bad))

    def test_the_write_prompt_is_unchanged(self):
        p = self.prompt("write")["prompt"]
        self.assertTrue(p.startswith("Write chapter 5 of the novel in "))
        self.assertTrue(p.endswith("the file paths, and what needs my decision."))

    def test_a_loop_job_counts_for_its_chapter(self):
        s = self.start("craft", n=2)
        self.assertTrue(s.get("ok"), s)
        self.assertEqual((s["job"]["chapter"], s["job"]["snapshot"]), (2, None))
        wait_done(self.api)
        self.assertIn("error", self.api.x("workflow.job_start", {"path": self.p, "kind": "craft", "n": 2, "token": "x"}))


class PromptTests(Base):
    def y(self, name, /, **args):
        return self.api.x("claudeplus." + name, args)

    def test_add_change_delete_and_fill(self):
        r = self.y("prompt_save", name="  Voice   check ", text="Look at {character} in chapter {Chapter} of {book}.\r\n{other}")
        self.assertTrue(r.get("ok"), r)
        p = self.y("prompts")["prompts"][0]
        self.assertEqual((p["name"], p["blanks"]), ("Voice check", ["book", "chapter", "character"]))
        f = self.ok("prompt_form", id=r["id"], n=1)
        self.assertEqual(f["chapter"], 1)
        t = self.ok("prompt_fill", id=r["id"], values={"chapter": "3", "character": "Mei {book}"})["text"]
        self.assertEqual(t, f"Look at Mei {{book}} in chapter 3 of {f['book']}.\n{{other}}")   # a value is never filled again
        job = self.prompt("free", text=t, mode="read")
        self.assertEqual(job["prompt"], t)
        self.assertIn("error", self.y("prompt_save", name="voice check", text="x"))
        self.assertTrue(self.y("prompt_save", id=r["id"], name="Voice check", text="new {chapter}")["ok"])
        self.assertEqual([x["text"] for x in self.y("prompts")["prompts"]], ["new {chapter}"])
        self.assertTrue(self.y("prompt_delete", id=r["id"])["ok"])
        self.assertEqual(self.y("prompts")["prompts"], [])
        self.assertIn("error", self.y("prompt_delete", id=r["id"]))

    def test_characters_follow_the_slider(self):
        r = self.y("prompt_save", name="c", text="{character}")
        names = [set(self.ok("prompt_form", id=r["id"], n=n)["characters"]) for n in (0, 1, 4)]
        self.assertEqual(names[0], set())
        self.assertTrue(names[1] < names[2], names)
        self.assertEqual(self.ok("prompt_form", str(self.empty), id=r["id"], n=0)["characters"], [])

    def test_wrong_input_and_a_damaged_file(self):
        for bad in ({"name": "", "text": "x"}, {"name": "x", "text": " "}, {"name": 5, "text": "x"},
                    {"name": "x", "text": "y" * 8001}, {"name": "x" * 81, "text": "y"}, {"name": "x", "text": "y", "id": "nope"}):
            self.assertIn("error", self.y("prompt_save", **bad), bad)
        r = self.y("prompt_save", name="n", text="{chapter} {character}")
        for v in (None, {}, [], {"chapter": "x", "character": "a"}, {"chapter": 0, "character": "a"}, {"chapter": 2, "character": " "}):
            self.assertIn("error", self.x("prompt_fill", id=r["id"], values=v), v)
        f = store.global_file("prompts")
        f.write_text('{"prompts": [', encoding="utf-8")
        self.assertIn("error", self.y("prompt_save", name="z", text="z"))
        self.assertEqual(f.read_text(encoding="utf-8"), '{"prompts": [')


class EditTests(Base):
    REL = "chapters/0001.md"

    def job(self, change, rel=None, before=None):
        """A finished edit job whose stand-in is `change(path)`; `before` replaces the file first."""
        p = self.book / (rel or self.REL)
        if before is not None:
            p.write_bytes(before)
        jid = workflow.new_job_id("free")
        history.snapshot(self.book, jid)
        change(p)
        self.records()
        store.write(store.global_file("jobs"), {"jobs": [{"id": jid, "kind": "free", "book": self.p, "slug": "demo-copy",
                                                          "state": "done", "snapshot": jid, "started": 1, "ended": 2}]})
        self.api = app.Api(dry_scrape=True)
        return jid

    def e(self, name, /, **args):
        return self.api.x("claudeplus." + name, args)

    def test_the_mix_keeps_line_endings_and_bom_and_history(self):
        old = "\ufeff---\r\ntitle: T\r\n---\r\nThe first line was here.\r\n\r\nMiddle stays.\r\n\r\nThe last line was there.\r\n".encode("utf-8")
        new = old.replace(b"first line was here", b"first line stood here").replace(b"last line was there", b"last line lay there")
        jid = self.job(lambda p: p.write_bytes(new), before=old)
        r = self.e("edits", id=jid, rel=self.REL)
        self.assertNotIn("error", r, r)
        self.assertEqual([(h["old"][-24:], h["same"]) for h in r["hunks"]],
                         [("The first line was here.", 0), ("The last line was there.", 1)])
        s = self.e("edits_save", id=jid, rel=self.REL, stamp=r["stamp"], back=[1])
        self.assertEqual((s.get("put_back"), s.get("kept")), (1, 1), s)
        p = self.book / self.REL
        self.assertEqual(p.read_bytes(), old.replace(b"first line was here", b"first line stood here"))
        self.assertEqual(history.read_bytes(p, s["version"]), new)              # the job's text is in history
        again = self.e("edits_save", id=jid, rel=self.REL, stamp=r["stamp"], back=[0])
        self.assertIn("changed on disk", again["error"])                        # old stamp: nothing written
        r = self.e("edits", id=jid, rel=self.REL)
        self.assertTrue(self.e("edits_save", id=jid, rel=self.REL, stamp=r["stamp"], back=[0])["ok"])
        self.assertEqual(p.read_bytes(), old)
        self.assertTrue(self.e("edits", id=jid, rel=self.REL)["same"])

    def test_added_and_removed_paragraphs(self):
        jid = self.job(lambda p: p.write_text("One is the start.\n\nA new one came in.\n\nThree is the end.\n", encoding="utf-8", newline=""),
                       before=b"One is the start.\n\nTwo went away for good.\n\nThree is the end.")
        r = self.e("edits", id=jid, rel=self.REL)
        self.assertTrue(any(not h["old"] for h in r["hunks"]) or len(r["hunks"]) == 1, r["hunks"])
        everything = [h["i"] for h in r["hunks"]]
        self.assertTrue(self.e("edits_save", id=jid, rel=self.REL, stamp=r["stamp"], back=everything)["ok"])
        self.assertEqual((self.book / self.REL).read_bytes(), b"One is the start.\n\nTwo went away for good.\n\nThree is the end.")

    def test_yaml_goes_line_by_line_and_never_ends_up_broken(self):
        rel = "facts/0001.yaml"
        jid = self.job(lambda p: p.write_bytes(b"chapter: 1\nlist:\n  - a\n  - b\n"), rel, b"chapter: 1\nlist: none\n")
        r = self.e("edits", id=jid, rel=rel)
        self.assertEqual(r["unit"], "line")
        jid2 = self.job(lambda p: p.write_bytes(b"chapter: 1\nx: [1,\n  2]\ny: 3\nz: 5\n"), rel, b"chapter: 1\nx: 9\ny: 3\nz: 4\n")
        r = self.e("edits", id=jid2, rel=rel)
        self.assertEqual(len(r["hunks"]), 2)
        self.assertTrue(self.e("edits_save", id=jid2, rel=rel, stamp=r["stamp"], back=[1])["ok"])
        self.assertEqual((self.book / rel).read_bytes(), b"chapter: 1\nx: [1,\n  2]\ny: 3\nz: 4\n")
        with mock.patch.object(claudeplus, "_mix", return_value="a: [1\n"):
            r = self.e("edits", id=jid2, rel=rel)
            with mock.patch.object(claudeplus, "_hunks", return_value=[{"old": [1, 2], "new": [1, 3]}, {"old": [3, 4], "new": [4, 5]}]):
                s = self.e("edits_save", id=jid2, rel=rel, stamp=r["stamp"], back=[0])
        self.assertIn("could no longer be read", s["error"])

    def test_wrong_input(self):
        jid = self.job(lambda p: p.write_bytes(b"changed\n"))
        r = self.e("edits", id=jid, rel=self.REL)
        for back in ([], None, [99], ["x"], [True], [-1]):
            self.assertIn("error", self.e("edits_save", id=jid, rel=self.REL, stamp=r["stamp"], back=back), back)
        for stamp in ("", None, "1:2"):
            self.assertIn("error", self.e("edits_save", id=jid, rel=self.REL, stamp=stamp, back=[0]), stamp)
        for rel in ("../demo-copy/book.yaml", "/x", "C:/x", "chapters/9999.md"):
            self.assertIn("error", self.e("edits", id=jid, rel=rel), rel)
        self.assertIn("error", self.e("edits", id="../x", rel=self.REL))
        self.assertEqual((self.book / self.REL).read_bytes(), b"changed\n")
        bin_ = self.job(lambda p: p.write_bytes(b"\xff\x00\x01"))
        self.assertIn("not text", self.e("edits", id=bin_, rel=self.REL)["error"])
        with mock.patch.object(workflow.RUNNER, "running", return_value=True):
            self.assertIn("finished", self.e("edits_save", id=jid, rel=self.REL, stamp="x", back=[0])["error"])


class BriefTests(Base):
    def setUp(self):
        super().setUp()
        from novelkit.book import Book
        self.Book = Book

    def built(self, n=5):
        from novelkit.brief import build_brief
        return build_brief(self.Book(self.book), n)[1]

    def test_parts_add_up_to_the_brief_and_nothing_is_written(self):
        before = sorted(str(p) for p in self.book.rglob("*"))
        r = self.ok("brief")
        self.assertEqual([p for p in sorted(str(p) for p in self.book.rglob("*")) if ".cache" not in p], before)
        self.assertEqual((r["ch"], r["written"]), (5, False))
        text = self.built()
        self.assertEqual(r["tokens"], len(text) // 4)
        for p in r["parts"]:
            self.assertIn(p["text"], text, p["key"])
            self.assertAlmostEqual(p["tokens"], len(p["text"]) // 4, delta=1, msg=p["key"])
        self.assertIn("recent_full_chapters", next(x for x in r["left"] if x["key"] == "text:1")["why"])
        self.assertFalse((self.book / "app" / "brief.json").exists())

    def test_drop_pin_and_back_again(self):
        plain = self.built()
        self.ok("brief_set", ch=5, key="time", how="drop")
        self.ok("brief_set", ch=5, key="text:1", how="pin")
        text = self.built()
        self.assertNotIn("## Where we are in time", text)
        self.assertIn("## Full text of chapter 1", text)
        said = [x for x in text.splitlines() if x.startswith("The author chose the parts")]
        self.assertEqual(said, ["The author chose the parts for this chapter by hand: kept whole: Chapter 1, word for word; "
                                "left out: Where we are in time."])
        r = self.ok("brief")
        self.assertEqual([p["key"] for p in r["parts"] if p["dropped"]], ["time"])
        self.assertEqual([x["key"] for x in r["whole"]], ["text:1"])
        self.assertEqual(self.built(4).count("The author chose"), 0)     # another chapter keeps its own brief
        self.ok("brief_set", ch=5, key="time")
        self.ok("brief_set", ch=5, key="text:1")
        self.assertEqual(self.built(), plain)

    def test_pinned_facts_and_binding_quotes_stay(self):
        f = self.book / "facts" / "0004.yaml"
        text = f.read_text(encoding="utf-8")
        self.assertNotIn("quotes:", text)
        self.assertEqual(text.count("facts:\n"), 1)
        f.write_text(text.replace("facts:\n", "facts:\n  - {id: lin-feng, text: Has six fingers, pin: true}\n"
                                  "  - {id: lin-feng, text: Likes tea}\n") + "\nquotes:\n- {who: lin-feng, why: oath, text: I will come back}\n- {who: lin-feng, why: joke, text: Tea first}\n",
                     encoding="utf-8")
        plain = self.built()
        for x in ("Has six fingers", "Likes tea", "I will come back", "Tea first"):
            self.assertIn(x, plain)
        self.ok("brief_set", ch=5, key="cast:lin-feng", how="drop")
        self.ok("brief_set", ch=5, key="quotes", how="drop")
        text = self.built()
        self.assertIn("Has six fingers", text)
        self.assertIn("I will come back", text)
        self.assertNotIn("Likes tea", text)
        self.assertNotIn("Tea first", text)
        self.assertIn("## Cast for this chapter", text)

    def test_a_pin_brings_back_what_the_limits_cut(self):
        y = self.book / "book.yaml"
        y.write_text(y.read_text(encoding="utf-8") + "\ncard_chars_in_brief: 20\n", encoding="utf-8")
        body = "I always pay back."                             # the last line of the card
        self.assertNotIn(body, self.built())
        r = self.ok("brief")
        self.assertIn("characters of the card", next(x for x in r["left"] if x["key"] == "cast:lin-feng")["what"])
        self.ok("brief_set", ch=5, key="cast:lin-feng", how="pin")
        self.assertIn(body, self.built())

    def test_wrong_input_and_a_damaged_file(self):
        plain = self.built()
        for ch, key, how in ((5, "plan", "drop"), (5, "head", "drop"), (5, "nope", "drop"), (5, "", "drop"), (5, "", "pin"),
                             (5, "time", "pin"), (5, "time", "x"), (0, "time", "drop"), (7, "time", "drop"), ("x", "time", "drop")):
            self.assertIn("error", self.x("brief_set", ch=ch, key=key, how=how), (ch, key, how))
        self.assertEqual(self.built(), plain)
        f = self.book / "app" / "brief.json"
        f.parent.mkdir(exist_ok=True)
        for bad in ("{", "[]", '{"chapters": 3}', '{"chapters": {"5": 4}}', '{"chapters": {"5": {"pin": 3, "drop": {"a": 1}}}}'):
            f.write_text(bad, encoding="utf-8")
            self.assertNotIn("error", self.x("brief"), bad)
            self.built()
        f.write_text("{", encoding="utf-8")
        self.assertIn("could not be read", self.built())
        self.assertIn("error", self.x("brief_set", ch=5, key="time", how="drop"))
        self.assertEqual(f.read_text(encoding="utf-8"), "{")

    def test_slider_and_empty_book(self):
        self.assertEqual(self.ok("brief", n=0)["ch"], 1)
        self.assertEqual(self.ok("brief", n=2)["ch"], 3)
        self.assertEqual(self.ok("brief", n=99)["ch"], 5)
        r = self.ok("brief", str(self.empty))
        self.assertEqual((r["ch"], r["planned"]), (1, False))
        self.assertIn("error", self.x("brief", n="x"))


JUDGE = """## Verdicts

1. **Verdict line** "The rain had not stopped for three days." The narrator says it twice.
2. **Signpost** "Nobody in this chapter ever said these words." Not needed.
3. No quote in this one at all.

**Reader-pull score: 6/10**
"""


class FindingTests(Base):
    def setUp(self):
        super().setUp()
        self.file = self.book / "chapters" / "0004.md"
        self.text = ('---\ntitle: Four\n---\n\n\u201cStay,\u201d she said. The rain had not stopped for three days.\n\n'
                     'He did *not* look back at the \u2018old\u2019 gate, and \U0001F600 nobody asked him why he should.\n')
        self.file.write_text(self.text, encoding="utf-8")

    def items(self, **a):
        return self.ok("findings", **a)["items"]

    def test_a_suggestion_from_a_session_is_named_and_not_offered_for_pasting(self):
        claudeplus._merge(Book(self.book), 4, {"session": [{"quote": "nobody asked him why", "text": "say it", "kind": "Wording"}]}, False)
        r = self.ok("findings", ch=4)
        self.assertEqual([x["source"] for x in r["items"]], ["session"])
        self.assertEqual(r["sources"]["session"], "Session")
        page = (PAGE / "45-claudeplus.js").read_text(encoding="utf-8")
        self.assertIn('Object.entries(d.sources).filter(([k])=>k!=="session")', page)

    def test_a_pasted_report_is_split_by_its_quotes(self):
        r = self.ok("findings_paste", ch=4, source="judge", text=JUDGE)
        self.assertEqual((r["added"], r["found"], r["missing"]), (2, 2, 1))
        self.assertGreaterEqual(r["without"], 1)
        got = {x["quote"]: x for x in self.items()}
        hit = got["The rain had not stopped for three days."]
        self.assertEqual((hit["where"], hit["kind"]), ("ok", "Verdict line"))
        body = self.text.split("---\n\n", 1)[1]
        self.assertEqual(hit["s"], body.index("The rain"))
        self.assertEqual(got["Nobody in this chapter ever said these words."]["where"], "changed")
        self.assertEqual(self.ok("findings_paste", ch=4, source="judge", text=JUDGE)["added"], 0)

    def test_quotes_match_through_marks_italics_and_surrogates(self):
        rep = ("NEEDS FIXES\n\n- high: \"He did not look back at the 'old' gate\" contradicts chapter 2 (\"the new gate stood open\")\n"
               "- low: \"nobody asked him why he should.\" Fix: cut it.\n")
        r = self.ok("findings_paste", ch=4, source="continuity", text=rep)
        self.assertEqual((r["added"], r["missing"], r["without"]), (2, 0, 0))   # the canon's own quote is not a finding
        a, b = self.items()
        self.assertEqual((a["kind"], b["kind"]), ("High", "Low"))
        body = self.text.split("---\n\n", 1)[1]
        self.assertEqual(body.encode("utf-16-le")[2 * b["s"]:].decode("utf-16-le")[:6], "nobody")

    def test_only_the_failed_points_of_a_checklist_count(self):
        body = self.text.split("---\n\n", 1)[1]
        rep = ('# Checklist ("Stay," 3 lines)\n- Counts ("nobody asked him why")\n- 57 PASS: fine ("he should"), FAIL on the dose: '
               '"The rain had not stopped" again.\n- 33 FAIL:\n  - "nobody asked him why he should" is false drama\n'
               '- 48 PASS: he goes quiet ("for three days")\n  - "look back at" is good\n')
        got, _ = claudeplus.split_report(rep, claudeplus._Finder(body), True)
        self.assertEqual([(x["quote"], x["kind"]) for x in got],
                         [("The rain had not stopped", "Check 57"), ("nobody asked him why he should", "Check 33")])

    def test_collect_reads_audit_diary_and_checklist(self):
        (self.book / "reader").mkdir(exist_ok=True)
        (self.book / "reader" / "0004.yaml").write_text(
            "drifted:\n- {quote: The rain had not stopped, why: seen it before}\nhopes: [she stays]\n", encoding="utf-8")
        (self.book / "briefs").mkdir(exist_ok=True)
        (self.book / "briefs" / "checklist-0004.md").write_text(
            '- 12 PASS "The rain had not stopped for three days."\n- 14 FAIL "nobody asked him why" vague\n', encoding="utf-8")
        self.file.write_text(self.text + "\nHe waited \u2014 and waited \u2014 and waited \u2014 there.\n", encoding="utf-8")
        r = self.ok("findings_collect", ch=4)
        self.assertEqual((r["found"]["reader"], r["found"]["judge"]), (1, 1))
        self.assertGreater(r["found"]["audit"], 0)
        audit = [x for x in self.items() if x["source"] == "audit" and x["quote"]]
        self.assertTrue(audit and all(x["where"] == "ok" for x in audit), audit)
        self.assertEqual(self.ok("findings_collect", ch=4)["added"], 0)
        self.assertEqual(self.file.read_text(encoding="utf-8").count("\u2014"), 3)   # collecting never touches prose
        self.assertFalse((self.book / "metrics" / "chapters.csv").exists() and
                         not (app.DEMO / "metrics" / "chapters.csv").exists())
        keep = audit[0]["id"]
        self.ok("finding_set", id=keep, state="accepted")
        self.file.write_text(self.text, encoding="utf-8")
        self.assertGreater(self.ok("findings_collect", ch=4)["gone"] + len(audit), 0)
        left = {x["id"]: x for x in self.items()}
        self.assertEqual(left[keep]["where"], "changed")         # decided ones stay, open ones that are gone go

    def test_collect_reads_the_last_reports_of_jobs(self):
        jobs = self.tmp / "appdata" / "jobs"
        jobs.mkdir(parents=True, exist_ok=True)
        jid = "20261222-101010-123-craft"
        store.write(store.global_file("jobs"), {"jobs": [{"id": jid, "kind": "craft", "chapter": 4, "state": "done",
                                                          "book": self.p, "started": 1, "ended": 2}]})
        (jobs / f"{jid}.jsonl").write_text("noise\n" + json.dumps({"type": "result", "result": JUDGE}) + "\n", encoding="utf-8")
        r = self.ok("findings_collect", ch=4)
        self.assertEqual(r["found"]["judge"], 1)                 # only quotes that are in the chapter
        self.assertIn("the last craft check", r["seen"])
        self.assertNotIn("judge", self.ok("findings_collect", ch=3)["found"])

    def test_decide_fix_list_and_clear(self):
        self.ok("findings_paste", ch=4, source="judge", text=JUDGE)
        self.assertIn("error", self.x("fix_list", ch=4))
        a, b = self.items()
        self.ok("finding_set", id=a["id"], state="accepted")
        self.ok("finding_set", id=b["id"], state="rejected", reason="I like it")
        self.assertEqual({x["id"]: (x["state"], x["reason"]) for x in self.items()},
                         {a["id"]: ("accepted", ""), b["id"]: ("rejected", "I like it")})
        t = self.ok("fix_list", ch=4)
        self.assertEqual(t["count"], 1)
        self.assertIn(a["quote"], t["text"])
        self.assertNotIn(b["quote"], t["text"])
        self.assertIn("error", self.x("fix_list", n=3))
        self.ok("finding_set", id=a["id"], state="done")
        self.assertEqual(self.ok("findings_clear", ch=4, states=["done"])["gone"], 1)
        self.assertEqual([x["id"] for x in self.items()], [b["id"]])

    def test_slider_empty_book_and_wrong_input(self):
        self.ok("findings_paste", ch=4, source="judge", text=JUDGE)
        self.assertEqual((self.ok("findings", n=3)["items"], self.ok("findings", n=3)["counts"]), ([], []))
        self.assertIsNone(self.ok("findings", n=0)["ch"])
        self.assertEqual([self.ok("findings", n=3, ch=c)["ch"] for c in (2, 4, 0, "x", None)], [2, 3, 3, 3, 3])
        self.assertEqual(len(self.ok("findings", n=4, ch=4)["items"]), 2)
        self.assertIsNone(self.ok("findings", str(self.empty))["ch"])
        self.assertIn("error", self.x("findings_collect", str(self.empty), ch=1))
        for a in ({"ch": 9, "source": "judge", "text": JUDGE}, {"ch": 4, "source": "x", "text": JUDGE},
                  {"ch": 4, "source": "judge", "text": ""}, {"ch": 4, "source": "judge", "text": "no quotes"},
                  {"ch": 4, "source": "judge", "text": 5}):
            self.assertIn("error", self.x("findings_paste", **a), a)
        self.assertIn("error", self.x("finding_set", id="nope", state="done"))
        self.assertIn("error", self.x("finding_set", id=self.items()[0]["id"], state="x"))
        for s in ([], None, ["x"], "done"):
            self.assertIn("error", self.x("findings_clear", ch=4, states=s), s)
        f = self.book / "app" / "findings.json"
        f.write_text("{", encoding="utf-8")
        self.assertEqual(self.items(), [])
        self.assertIn("error", self.x("findings_paste", ch=4, source="judge", text=JUDGE))
        self.assertEqual(f.read_text(encoding="utf-8"), "{")


class RuleTests(Base):
    def setUp(self):
        super().setUp()
        self.style = self.book / "style.md"
        store.write(self.book / "app" / "notes.json", {"notes": [
            {"id": f"n{i}", "ch": i, "kind": "fix", "text": t, "quote": f"quote {i}", "status": "open"}
            for i, t in ((1, "Too many similes."), (2, "too many similes"), (4, "Name the speaker"))]})

    def test_from_notes_to_the_style_file_and_back(self):
        r = self.ok("rule_items")
        self.assertEqual([x["ref"] for x in r["items"]], ["n:n4", "n:n2", "n:n1"])
        self.assertEqual([x["ref"] for x in self.ok("rule_items", n=2)["items"]], ["n:n2", "n:n1"])
        self.assertEqual(self.ok("rule_draft", refs=["n:n1", "n:n2", "n:n4"])["rule"], "Too many similes; Name the speaker")
        old = self.style.read_bytes()
        pre = self.ok("rule_preview", rule="One simile per page.", refs=["n:n1"])
        self.assertEqual([x["quote"] for x in pre["examples"]], ["quote 1"])
        self.assertIn("+- One simile per page.", pre["diff"])
        self.assertEqual(self.style.read_bytes(), old)
        a = self.ok("rule_add", rule="One simile per page.", stamp=pre["stamp"])
        text = self.style.read_text(encoding="utf-8")
        self.assertTrue(text.rstrip().endswith("## Rules from notes\n\n- One simile per page."), text[-200:])
        from novelkit.book import Book
        from novelkit.brief import build_brief
        self.assertIn("One simile per page.", build_brief(Book(self.book), 5)[1])
        self.assertIn("already", self.x("rule_preview", rule="- one simile per page.")["error"])
        self.ok("rule_undo", stamp=a["stamp"], version=a["version"])
        self.assertEqual(self.style.read_bytes(), old)

    def test_a_draft_leaves_out_the_quoted_line(self):
        self.ok("findings_paste", ch=4, source="judge", text='1. **Verdict line** "The rain fell on." Said twice.')
        ref = "f:" + self.ok("findings", ch=4)["items"][0]["id"]
        self.assertEqual(self.ok("rule_draft", refs=[ref])["rule"], "Said twice")

    def test_sections_endings_and_a_stale_file(self):
        self.style.write_bytes("\ufeff# Style\r\n\r\n## Voice\r\n\r\n- Plain.\r\n\r\n## Rhythm\r\n\r\nShort.\r\n".encode("utf-8"))
        p = self.ok("rule_preview", rule="No similes", section="Voice")
        self.ok("rule_add", rule="No similes", stamp=p["stamp"], section="Voice")
        p = self.ok("rule_preview", rule="Vary it", section="Rhythm")
        self.ok("rule_add", rule="Vary it", stamp=p["stamp"], section="Rhythm")
        self.assertEqual(self.style.read_bytes().decode("utf-8"), "\ufeff# Style\r\n\r\n## Voice\r\n\r\n- Plain.\r\n- No similes"
                         "\r\n\r\n## Rhythm\r\n\r\nShort.\r\n\r\n- Vary it\r\n")
        now = self.style.read_bytes()
        for stamp in (p["stamp"], "", None):
            self.assertIn("error", self.x("rule_add", rule="Another", stamp=stamp), stamp)
        for a in ({"rule": ""}, {"rule": 5}, {"rule": "x", "section": "Gone"}, {"rule": "y" * 500}):
            self.assertIn("error", self.x("rule_preview", **a), a)
        self.assertIn("error", self.x("rule_undo", stamp="1:2", version=None))
        self.assertIn("error", self.x("rule_draft", refs="n:n1"))
        self.assertEqual(self.style.read_bytes(), now)

    def test_a_book_without_a_style_file(self):
        e, f = str(self.empty), self.empty / "style.md"
        self.assertEqual(self.ok("rule_items", e)["items"], [])
        p = self.ok("rule_preview", e, rule="Short lines")
        self.assertFalse(p["exists"] or f.exists())
        a = self.ok("rule_add", e, rule="Short lines", stamp=p["stamp"])
        self.assertEqual(f.read_text(encoding="utf-8"), "## Rules from notes\n\n- Short lines\n")
        self.ok("rule_undo", e, stamp=a["stamp"], version=a["version"])
        self.assertFalse(f.exists())


class ScaleTests(unittest.TestCase):
    """The new views on a 1,200-chapter book: under a second each once the book is open."""

    def test_views_under_a_second(self):
        tmp = Path(tempfile.mkdtemp(prefix="feat-cp-big-"))
        self.addCleanup(shutil.rmtree, tmp, True)
        big = tmp / "books" / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True, timeout=600)
        old = store.configure(appdata=tmp / "appdata", backups=tmp / "backups", books=tmp / "books")
        self.addCleanup(lambda: store.configure(**old))
        store.write(big / "app" / "findings.json", {"items": [
            {"id": f"f{i}", "ch": 1200 - i % 1200, "source": "audit", "state": "open", "quote": f"quote {i}", "text": "why"}
            for i in range(11000)]})
        with mock.patch.object(app, "list_books", return_value=[big]):
            api = app.Api(dry_scrape=True)
            api.x("claudeplus.steps", {"book": str(big)})
            slow = {}
            for name, a in (("steps", {}), ("brief", {}), ("brief", {"n": 700}), ("findings", {}), ("findings", {"n": 700}),
                            ("rule_items", {}), ("findings_collect", {"ch": 1200})):
                best = 9e9
                for _ in range(3):
                    t = time.perf_counter()
                    r = api.x("claudeplus." + name, {"book": str(big), **a})
                    best = min(best, time.perf_counter() - t)
                    self.assertNotIn("error", r, name)
                slow[f"{name} {a}"] = round(best, 3)
        print("\n  claudeplus on 1,200 chapters:", slow)
        self.assertTrue(all(v < 1 for v in slow.values()), slow)


@unittest.skipUnless(NODE, "node not installed")
class PageTests(unittest.TestCase):
    def test_page_js_parses(self):
        for f in ("40-workflow.js", "45-claudeplus.js", "80-extras.js"):
            r = subprocess.run([NODE, "--check", str(PAGE / f)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_brief_screen_draws_with_a_shortened_cast_member(self):
        """A cast member the budget shortened, one left out and one pinned: the screen crashed on the first of them."""
        src = (PAGE / "45-claudeplus.js").read_text(encoding="utf-8")
        d = {"at": 9, "ch": 10, "tokens": 50, "planned": True, "problem": "", "made": False,
             "parts": [{"key": "cast:a", "title": "Ana", "tokens": 5, "now": 5, "locked": "", "dropped": False, "stays": ""}],
             "left": [{"key": "cast:a", "what": "Ana: 3 older facts", "why": "the limits per person in book.yaml (card_chars_in_brief, facts_in_brief)"},
                      {"key": "cast:b", "what": "Bo: all but one line", "why": "not in this chapter's cast"}],
             "whole": [{"key": "text:3", "what": "The full text of chapter 3"}]}
        js = ("const VIEWS={};const OA=new Proxy({view:v=>{VIEWS[v.name]=v},esc:s=>String(s),fk:String,cur:()=>'b',tab:()=>'Brief',"
              "settings:null},{get:(t,k)=>k in t?t[k]:()=>{}});const window={OA,addEventListener(){}};let after=()=>{};const main=null;const document={addEventListener(){},querySelector(){},"
              "getElementById(){}};class MutationObserver{observe(){}}\n" + src +
              "\nconst h=VIEWS.Brief.render(9," + json.dumps(d) + ");console.log(JSON.stringify(h))")
        r = subprocess.run([NODE, "-"], input=js, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr[-800:])
        h = json.loads(r.stdout)
        self.assertIn('data-cp-set="cast:b" data-how="pin"', h)
        self.assertEqual(h.count('data-cp-set="cast:a" data-how="pin"'), 1)   # on its row, not again in the list below
        self.assertIn("Pinned, so it is in: The full text of chapter 3", h)
        self.assertNotIn("card_chars", re.sub(r'title="[^"]*"', "", h))   # setting names only in the tip

    def test_no_em_dash_in_words_on_screen(self):
        for f in (PAGE / "45-claudeplus.js", HERE.parent / "novelkit" / "features" / "claudeplus.py"):
            self.assertNotIn("\u2014", f.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
