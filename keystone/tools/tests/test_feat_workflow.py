"""Package D (running the work): Today, the pipeline, Claude jobs (with a harmless stand-in process, never claude),
Ask the book, the job runner (one at a time, Stop, kill on close) and usage per chapter. Everything runs on temp
copies of the demo book with temp appdata; books/ and the real appdata/ are never touched."""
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
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.features import store, workflow  # noqa: E402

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
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-wf-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        shutil.copytree(app.DEMO, self.books / "demo-copy", ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.book = self.books / "demo-copy"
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

    def tearDown(self):
        workflow.RUNNER.shutdown()
        # the runner's reader thread saves the job record: let it finish while the temp appdata is still configured
        self.assertTrue(workflow.RUNNER.wait(15), "job reader thread still running")
        workflow.RUNNER.notify, workflow.STANDIN_SECONDS = self.old_notify, self.old_secs
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def app_file(self, name, data):
        (self.book / "app").mkdir(exist_ok=True)
        p = self.book / "app" / name
        p.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
        return p


class PipelineTests(Base):
    def test_steps_from_files(self):
        r = self.api.x("workflow.pipeline", {"path": self.p})
        self.assertNotIn("error", r)
        self.assertEqual(r["steps"], workflow.STEPS)
        self.assertEqual(set(r["rules"]), set(workflow.STEPS))
        rows = {x["n"]: x for x in r["rows"]}
        self.assertEqual(rows[1]["steps"]["drafted"], "done")
        self.assertEqual(rows[1]["steps"]["ingested"], "done")
        self.assertEqual(rows[1]["steps"]["audited"], "missing")      # briefs/ not copied
        self.assertEqual(rows[1]["steps"]["published"], "unknown")    # nothing shows publishing: unknown, not "no"
        self.assertEqual(rows[5]["steps"]["planned"], "done")         # plan.yaml has chapter 5
        self.assertEqual(r["at"]["n"], 5)

        b = self.book / "briefs"
        b.mkdir()
        (b / "audit-0001.md").write_text("x", encoding="utf-8")
        old = time.time() - 3600
        os.utime(b / "audit-0001.md", (old, old))                     # older than the chapter: audited before an edit
        os.utime(self.book / "chapters" / "0001.md")
        (b / "audit-0002.md").write_text("x", encoding="utf-8")
        (b / "check-0002.md").write_text("x", encoding="utf-8")
        (b / "brief-0005.md").write_text("x", encoding="utf-8")
        (b / "draft-0005-a.md").write_text("x", encoding="utf-8")
        (b / "draft-0005-b.md").write_text("x", encoding="utf-8")
        (self.book / "chapter-2.txt").write_text("x", encoding="utf-8")
        (self.book / "Demo - Chapters 3-4.txt").write_text("x", encoding="utf-8")
        (self.book / "metrics").mkdir()
        (self.book / "metrics" / "chapters.csv").write_text("chapter,published\n1,2026-12-01\n", encoding="utf-8")
        self.app_file("calendar.json", {"releases": [{"date": "2026-12-02", "chapter": 2, "status": "published"}]})
        r = self.api.x("workflow.pipeline", {"path": self.p})
        rows = {x["n"]: x for x in r["rows"]}
        self.assertEqual(rows[1]["steps"]["audited"], "old")
        self.assertEqual(rows[2]["steps"]["audited"], "done")
        self.assertEqual(rows[2]["steps"]["checked"], "done")
        self.assertEqual(rows[5]["steps"]["briefed"], "done")
        self.assertEqual(rows[5]["steps"]["drafted"], "waiting")
        self.assertEqual(rows[5]["drafts"], ["a", "b"])
        self.assertEqual([rows[n]["steps"]["exported"] for n in (1, 2, 3, 4)], ["missing", "done", "done", "done"])
        self.assertEqual(rows[1]["steps"]["published"], "done")
        self.assertEqual(rows[2]["steps"]["published"], "done")
        self.assertEqual(rows[3]["steps"]["published"], "unknown")
        self.assertEqual(r["at"]["step"], "pick")

    def test_not_ingested_chapter_blocks_and_is_the_step(self):
        (self.book / "facts" / "0004.yaml").unlink()
        r = self.api.x("workflow.pipeline", {"path": self.p})
        self.assertEqual(r["not_ingested"], [4])
        self.assertEqual((r["at"]["n"], r["at"]["step"]), (4, "audit"))

    def test_empty_book_and_unknown_book(self):
        r = self.api.x("workflow.pipeline", {"path": str(self.empty)})
        self.assertNotIn("error", r)
        self.assertEqual(r["last"], 0)
        self.assertEqual(r["at"]["step"], "plan")
        self.assertIn("error", self.api.x("workflow.pipeline", {"path": str(self.tmp)}))


class TodayTests(Base):
    def test_today_reads_other_packages_files_and_survives_odd_shapes(self):
        r = self.api.x("workflow.today")
        self.assertNotIn("error", r)
        demo = next(b for b in r["books"] if b["slug"] == "demo-copy")
        self.assertEqual(demo["last"]["n"], 4)
        self.assertIsNone(demo["release"])
        self.assertTrue(demo["words"]["estimate"])
        self.assertEqual(next(b for b in r["books"] if b["slug"] == "empty")["last"], None)

        self.app_file("notes.json", {"notes": [{"ch": 1, "text": "fix this"}, {"ch": 2, "text": "done", "status": "done"},
                                               "junk", {"ch": 3, "text": "b", "resolved": True}]})
        self.app_file("calendar.json", [{"date": "2999-01-01", "chapter": 5, "title": "Next"},
                                        {"date": "2000-01-01", "chapter": 1}, {"date": "bad"}, 7])
        self.app_file("goals.json", {"daily": 500, "weekly": "x"})
        self.app_file("reading.json", {"read": [1, 2]})
        demo = next(b for b in self.api.x("workflow.today")["books"] if b["slug"] == "demo-copy")
        kinds = {n["kind"]: n for n in demo["needs"]}
        self.assertEqual(kinds["notes"]["count"], 1)
        self.assertEqual(kinds["read"]["count"], 2)
        self.assertEqual(demo["release"]["date"], "2999-01-01")
        self.assertEqual(demo["goal"]["daily"], 500)
        self.assertIsNone(demo["goal"]["weekly"])

        for bad in ("not json", "[1,2,3]", '"text"', "{\"notes\": 5}", "null"):
            for name in ("notes.json", "calendar.json", "goals.json", "reading.json"):
                self.app_file(name, bad)
            r = self.api.x("workflow.today")
            self.assertNotIn("error", r, bad)
            demo = next(b for b in r["books"] if b["slug"] == "demo-copy")
            self.assertFalse([n for n in demo["needs"] if n["kind"] in ("notes", "read")], bad)
            self.assertIsNone(demo["release"])

    def test_needs_show_not_ingested_and_drafts(self):
        (self.book / "facts" / "0004.yaml").unlink()
        (self.book / "briefs").mkdir()
        (self.book / "briefs" / "draft-0006-a.md").write_text("x", encoding="utf-8")
        demo = next(b for b in self.api.x("workflow.today")["books"] if b["slug"] == "demo-copy")
        kinds = {n["kind"] for n in demo["needs"]}
        self.assertIn("ingest", kinds)
        self.assertIn("drafts", kinds)


class AskTests(Base):
    def ask(self, q, n=None):
        r = self.api.x("workflow.ask", {"path": self.p, "question": q, "n": n})
        self.assertNotIn("error", r, q)
        return r

    def test_answers_with_chapter_links(self):
        r = self.ask("Is Old Wu alive?")
        self.assertEqual(r["kind"], "alive")
        self.assertIn("dead", r["items"][0]["text"])
        self.assertEqual(r["items"][0]["ch"], 3)
        r = self.ask("where is lin feng")
        self.assertEqual(r["kind"], "where")
        self.assertIn("Azure Peak", r["items"][0]["text"])
        r = self.ask("who knows that Old Wu was the sect master?")
        self.assertEqual(r["kind"], "knows")
        self.assertTrue(r["items"] and "Known by" in r["items"][0]["detail"])
        self.assertEqual(self.ask("which threads are open?")["kind"], "threads")
        self.assertEqual(self.ask("what does Lin Feng know")["kind"], "knowledge")
        self.assertEqual(self.ask("what did Lin Feng promise?")["kind"], "promise")
        self.assertEqual(self.ask("when did Old Wu die?")["items"][0]["ch"], 3)

    def test_spoiler_safe_with_slider(self):
        r = self.ask("Is Old Wu alive?", n=2)
        self.assertNotIn("dead", r["items"][0]["text"])
        self.assertEqual(r["as_of"], 2)
        r = self.ask("Is Old Wu alive?", n=0)
        self.assertIn("has not appeared", r["items"][0]["text"])

    def test_honest_when_not_understood(self):
        r = self.ask("purple monkey dishwasher")
        self.assertFalse(r["understood"])
        self.assertIn("didn't understand", r["answer"])
        self.assertIn("error", self.api.x("workflow.ask", {"path": self.p, "question": "  "}))
        r = self.api.x("workflow.ask", {"path": str(self.empty), "question": "is anyone alive"})
        self.assertFalse(r["understood"])


class PromptTests(Base):
    def test_prompts_args_and_token(self):
        for kind, extra in (("write", {}), ("check", {"n": 2}), ("ask", {"text": "who is Lin Feng"}),
                            ("free", {"text": "hello", "mode": "read"}), ("free", {"text": "hello", "mode": "edit"})):
            r = self.api.x("workflow.prompt", {"path": self.p, "kind": kind, **extra})
            self.assertNotIn("error", r, kind)
            self.assertTrue(r["prompt"])
            self.assertTrue(all("bypass" not in a.lower() and "dangerously" not in a.lower() for a in r["args"]))
            self.assertIn("-p", r["args"])
            if r["edit"]:
                self.assertEqual(r["args"][r["args"].index("--permission-mode") + 1], "acceptEdits")
            else:
                self.assertNotIn("--permission-mode", r["args"])
                self.assertIn("--tools", r["args"])
                self.assertNotIn("Edit", r["args"][r["args"].index("--tools") + 1])
        self.assertEqual(self.api.x("workflow.prompt", {"path": self.p, "kind": "write"})["chapter"], 5)
        self.assertIn("error", self.api.x("workflow.prompt", {"path": self.p, "kind": "check", "n": 99}))
        self.assertIn("error", self.api.x("workflow.prompt", {"path": self.p, "kind": "rm -rf"}))
        self.assertIn("error", self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": ""}))
        # notes: blocked while there is no open note; an old export on disk does not count
        self.app_file("notes-open.md", "- an old export that no longer matches the notes")
        self.assertTrue(self.api.x("workflow.prompt", {"path": self.p, "kind": "notes"})["blocked"])

    def test_write_is_blocked_while_an_earlier_chapter_is_not_ingested(self):
        (self.book / "facts" / "0003.yaml").unlink()
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "write"})
        self.assertIn("not ingested", r["blocked"])
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "write", "token": r["token"]})
        self.assertIn("not ingested", s["error"])
        self.assertFalse(workflow.RUNNER.running())

    def test_start_needs_the_shown_prompt(self):
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": "one"})
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": "two", "token": r["token"]})
        self.assertIn("prompt changed", s["error"])
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": "one", "token": "nope"})
        self.assertIn("prompt changed", s["error"])


class ReviewFixTests(Base):
    """Jobs, their backups and what the screens read."""

    def add_note(self, text):
        r = self.api.x("reading.note_add", {"book": self.p, "n": 1, "start": 0, "end": 5, "kind": "fix", "text": text})
        self.assertNotIn("error", r)

    def test_fix_my_notes_exports_the_notes_as_they_are_now(self):
        self.app_file("notes-open.md", "- OLD EXPORT\n")
        self.add_note("first note")
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "notes"})
        self.assertFalse(r["blocked"])
        text = (self.book / "app" / "notes-open.md").read_text(encoding="utf-8")
        self.assertNotIn("OLD EXPORT", text)
        self.assertIn("first note", text)
        self.assertIn("1 open note", r["prompt"])
        self.add_note("second note")  # a note added after the prompt was shown: the token no longer matches
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "notes", "token": r["token"]})
        self.assertIn("prompt changed", s["error"])
        self.assertIn("second note", (self.book / "app" / "notes-open.md").read_text(encoding="utf-8"))

    def test_check_is_read_only_and_the_text_says_so(self):
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "check", "n": 2})
        tools = r["args"][r["args"].index("--tools") + 1]
        self.assertEqual(tools, "Read,Grep,Glob")
        self.assertNotIn("--allowedTools", r["args"])
        self.assertIn("only read files", r["access"])
        self.assertNotIn("python novel.py", r["prompt"])
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "check", "n": 2, "token": r["token"]})
        self.assertTrue(s.get("ok"), s)
        self.assertTrue((self.book / "briefs" / "check-0002.md").is_file())  # the app built the pack itself
        wait_done(self.api)
        for kind, extra in (("write", {}), ("ask", {"text": "who?"}), ("free", {"text": "x", "mode": "edit"}),
                            ("free", {"text": "x"})):
            r = self.api.x("workflow.prompt", {"path": self.p, "kind": kind, **extra})
            if r["edit"]:
                self.assertIn("may edit files", r["access"])
                self.assertIn("backed up", r["access"])
            else:
                self.assertIn("only read files", r["access"])
                self.assertNotIn("Bash", r["args"][r["args"].index("--tools") + 1])

    def test_edit_job_backs_up_the_book_and_lists_changes_with_restore(self):
        ch = self.book / "chapters" / "0001.md"
        before = ch.read_bytes()
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": "edit", "mode": "edit"})
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": "edit", "mode": "edit",
                                              "token": r["token"]})
        self.assertTrue(s.get("ok"), s)
        jid = s["job"]["id"]
        self.assertTrue(s["job"]["snapshot"])
        self.assertTrue((self.tmp / "appdata" / "snapshots" / f"{jid}.zip").is_file())
        wait_done(self.api)
        # what a job might do: change a chapter, add a file, remove a card
        ch.write_bytes(b"changed by the job\n")
        (self.book / "chapters" / "0099.md").write_text("new", encoding="utf-8")
        card = next((self.book / "canon").rglob("*.md"))
        card_bytes = card.read_bytes()
        card.unlink()
        c = self.api.x("workflow.job_changes", {"id": jid})
        got = {(f["rel"], f["change"]) for f in c["files"]}
        self.assertEqual(got, {("chapters/0001.md", "changed"), ("chapters/0099.md", "added"),
                               (card.relative_to(self.book).as_posix(), "removed")})
        for f in c["files"]:
            x = self.api.x("workflow.job_restore", {"id": jid, "rel": f["rel"]})
            self.assertTrue(x.get("ok"), x)
        self.assertEqual(ch.read_bytes(), before)
        self.assertEqual(card.read_bytes(), card_bytes)
        self.assertFalse((self.book / "chapters" / "0099.md").exists())
        self.assertEqual(self.api.x("workflow.job_changes", {"id": jid})["files"], [])
        from novelkit.features import history
        self.assertEqual(history.read(ch, history.versions(ch)[0]["id"]), "changed by the job\n")  # undoable
        for bad in ("../outside.md", "C:/x.md", "/etc/x"):
            self.assertIn("error", self.api.x("workflow.job_restore", {"id": jid, "rel": bad}))
        jobs = self.api.x("workflow.jobs", {"path": self.p})["jobs"]
        self.assertEqual(jobs[0]["snapshot"], jid)

    def test_a_notice_that_cannot_be_shown_is_logged(self):
        with mock.patch.object(workflow.subprocess, "run", side_effect=OSError("no powershell")), \
                mock.patch.object(workflow.threading, "Thread", side_effect=lambda target, **k: mock.Mock(start=target)), \
                mock.patch.object(workflow, "_log") as log:
            workflow._notify_windows({"title": "Check", "state": "done", "slug": "demo"})
        self.assertIn("no powershell", log.call_args[0][0])

    def test_edit_job_is_refused_when_the_backup_fails(self):
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": "edit", "mode": "edit"})
        with mock.patch.object(workflow.history, "snapshot", side_effect=OSError("disk full")):
            s = self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": "edit", "mode": "edit",
                                                  "token": r["token"]})
        self.assertIn("not started", s["error"])
        self.assertIn("disk full", s["error"])
        self.assertFalse(workflow.RUNNER.running())
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "ask", "text": "who?"})
        with mock.patch.object(workflow.history, "snapshot", side_effect=OSError("disk full")) as snap:
            s = self.api.x("workflow.job_start", {"path": self.p, "kind": "ask", "text": "who?", "token": r["token"]})
            self.assertFalse(snap.called)  # read-only jobs need no backup
        self.assertTrue(s.get("ok"), s)
        wait_done(self.api)

    def test_edit_job_is_refused_when_the_job_list_is_damaged(self):
        f = workflow.store.global_file("jobs")
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text('{"jobs": [', encoding="utf-8")
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": "edit", "mode": "edit"})
        s = self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": "edit", "mode": "edit",
                                              "token": r["token"]})
        self.assertIn("not started", s["error"])
        self.assertFalse(workflow.RUNNER.running())
        self.assertEqual(f.read_text(encoding="utf-8"), '{"jobs": [')

    def test_today_and_pipeline_read_what_publish_and_stats_save(self):
        import datetime as dt
        self.app_file("calendar.json", {"pattern": {"days": [0, 1, 2, 3, 4, 5, 6], "per_day": 1, "time": "23:59"},
                                        "warn_days": 7, "published": {"1": "2026-12-01", "2": "2026-12-02"}})
        today = dt.date.today()
        self.app_file("goals.json", {"items": [{"id": "g1", "metric": "words", "target": 1000000,
                                                "by": (today + dt.timedelta(days=10)).isoformat(), "label": ""}]})
        rows = {x["n"]: x for x in self.api.x("workflow.pipeline", {"path": self.p})["rows"]}
        self.assertEqual(rows[1]["steps"]["published"], "done")
        self.assertEqual(rows[2]["steps"]["published"], "done")
        self.assertNotEqual(rows[3]["steps"]["published"], "done")
        t = next(b for b in self.api.x("workflow.today")["books"] if b["slug"] == "demo-copy")
        self.assertIsNotNone(t["release"])
        self.assertEqual(t["release"]["ch"], 3)
        self.assertEqual(t["release"]["date"], today.isoformat())
        m = t["goal"]["items"]
        self.assertEqual(len(m), 1)
        self.assertEqual((m[0]["metric"], m[0]["want"], m[0]["days_left"]), ("words", 1000000, 10))
        self.assertGreater(m[0]["per_day"], 0)

    def test_job_records_stay_in_the_appdata_of_the_test(self):
        real = store.global_file("jobs")
        with mock.patch.object(workflow, "STANDIN_SECONDS", 0.6):
            r = self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": "late"})
            s = self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": "late", "token": r["token"]})
            self.assertTrue(s.get("ok"))
            elsewhere = self.tmp / "elsewhere"
            store.configure(appdata=elsewhere)  # what a teardown does while the job still runs
            try:
                self.assertTrue(workflow.RUNNER.wait(15))
            finally:
                store.configure(appdata=self.tmp / "appdata")
        self.assertFalse((elsewhere / "jobs.json").exists())
        ids = [x["id"] for x in store.read(real, {})["jobs"]]
        self.assertEqual(ids.count(s["job"]["id"]), 1)
        self.assertEqual(store.read(real, {})["jobs"][-1]["state"], "done")


class JobTests(Base):
    def start(self, text="hello"):
        r = self.api.x("workflow.prompt", {"path": self.p, "kind": "free", "text": text})
        return self.api.x("workflow.job_start", {"path": self.p, "kind": "free", "text": text, "token": r["token"]})

    def test_dry_job_runs_a_stand_in_and_records_it(self):
        s = self.start()
        self.assertTrue(s.get("ok"), s)
        self.assertTrue(s["job"]["dry"])
        r = wait_done(self.api)
        self.assertEqual(r["job"]["state"], "done")
        self.assertIn("Stand-in", "\n".join(r["lines"]))
        self.assertTrue(any("<b>" in x for x in r["lines"]))   # raw text: the page escapes it
        self.assertEqual(r["job"]["usage"]["output_tokens"], 340)
        log = store.PATHS["appdata"] / "jobs" / r["job"]["log"]
        self.assertTrue(log.is_file())
        self.assertEqual(Path(store.PATHS["appdata"]).resolve(), (self.tmp / "appdata").resolve())
        jobs = self.api.x("workflow.jobs", {"path": self.p})
        self.assertEqual(jobs["jobs"][0]["state"], "done")
        self.assertEqual(jobs["per_chapter"], [])            # stand-in usage never counts
        self.assertIn("only", jobs["note"])
        lg = self.api.x("workflow.job_log", {"id": r["job"]["id"]})
        self.assertIn("hello", lg["prompt"])
        self.assertIn("error", self.api.x("workflow.job_log", {"id": "../../x"}))
        r2 = self.api.x("workflow.job_status", {"since": r["next"]})
        self.assertEqual(r2["lines"], [])

    def test_one_at_a_time_and_stop_kills_it(self):
        workflow.STANDIN_SECONDS = 30
        s = self.start()
        self.assertTrue(s.get("ok"))
        proc = workflow.RUNNER.proc
        self.assertIn("already running", self.start("again")["error"])
        self.assertTrue(self.api.x("workflow.job_stop")["ok"])
        self.assertIsNotNone(proc.poll())
        r = wait_done(self.api)
        self.assertEqual(r["job"]["state"], "stopped")
        self.assertFalse(self.api.x("workflow.job_stop")["ok"])

    def test_app_close_kills_the_job(self):
        workflow.STANDIN_SECONDS = 30
        self.assertTrue(self.start().get("ok"))
        proc = workflow.RUNNER.proc
        if os.name == "nt":
            self.assertIsNotNone(workflow.RUNNER.wjob.h)       # in a kill-on-close job object
        workflow.RUNNER.shutdown()                            # what atexit runs when the window closes
        self.assertIsNotNone(proc.poll())

    def test_usage_per_chapter_from_real_jobs_only(self):
        job = {"kind": "check", "title": "Check this chapter", "book": self.p, "slug": "demo-copy", "chapter": 2,
               "edit": False, "prompt": "x", "args": [], "cwd": str(self.tmp)}
        s = workflow.RUNNER.start(job, workflow.standin_argv(0.05), dry=False)   # recorded like a real job
        self.assertTrue(s.get("ok"))
        wait_done(self.api)
        j = self.api.x("workflow.jobs", {"path": self.p})
        self.assertEqual(j["per_chapter"][0]["ch"], 2)
        self.assertEqual(j["per_chapter"][0]["tokens"], 1200 + 340 + 5000 + 800)
        self.assertAlmostEqual(j["total"]["cost_usd"], 0.0123)


class AuditTests(Base):
    """Damaged files and edge cases."""

    def steps(self, path=None):
        r = self.api.x("workflow.pipeline", {"path": path or self.p})
        self.assertNotIn("error", r)
        return [x["n"] for x in r["rows"] if x["steps"]["exported"] == "done"]

    def test_p5_the_apps_own_exports_count(self):
        out = self.tmp / "out"
        root = self.tmp / "exports"
        root.mkdir()
        with mock.patch.object(workflow, "EXPORT_ROOT", root):
            self.assertEqual(self.steps(), [])
            r = self.api.x("pub.export_write", {"book": self.p, "chapters": [1, 3], "formats": ["txt"], "folder": str(out)})
            self.assertNotIn("error", r)
            self.assertEqual(self.steps(), [1, 3])                      # "ch1-3" holds only 1 and 3
            (self.book / "app" / "exports.json").unlink()
            (root / "xdemo-copy-ch4.txt").write_text("another book", encoding="utf-8")
            (root / "demo-copy-2-ch4.txt").write_text("another book", encoding="utf-8")
            self.assertEqual(self.steps(), [])
            (root / "demo-copy-chapter-4.txt").write_text("x", encoding="utf-8")
            (root / "demo-copy-ch1-2.epub").write_text("x", encoding="utf-8")  # exported before the record existed
            self.assertEqual(self.steps(), [1, 2, 4])
            self.app_file("exports.json", "{")                          # a damaged record: no crash, no failed export
            r = self.api.x("pub.export_write", {"book": self.p, "chapters": [2], "formats": ["txt"], "folder": str(out)})
            self.assertEqual(len(r["written"]), 1)
            self.assertEqual(self.steps(), [1, 2, 4])

    def test_p12_a_job_left_running_by_a_closed_app_is_stopped(self):
        jid = "20260101-120000-001-ask"
        rec = {"id": jid, "kind": "ask", "title": "T", "book": self.p, "slug": "demo-copy", "chapter": 1,
               "state": "running", "started": 1000.0, "ended": None}
        store.write(store.global_file("jobs"), {"jobs": [rec, {**rec, "id": jid.replace("001", "002"), "state": "done", "ended": 5.0}]})
        log = self.tmp / "appdata" / "jobs" / f"{jid}.jsonl"
        log.parent.mkdir(parents=True)
        log.write_text("{}\n", encoding="utf-8")
        os.utime(log, (1060, 1060))
        jobs = {x["id"]: x for x in self.api.x("workflow.jobs", {"path": self.p})["jobs"]}
        self.assertEqual((jobs[jid]["state"], jobs[jid]["ended"]), ("stopped", 1060))
        self.assertEqual(jobs[jid.replace("001", "002")]["state"], "done")
        self.assertEqual(workflow._job_rec(jid)["state"], "stopped")
        with mock.patch.object(workflow.RUNNER, "job", {**rec}):         # this app's own running job stays running
            self.assertEqual(workflow._saved_jobs()[0]["state"], "running")

    def test_py6_a_job_recorded_during_the_read_is_running(self):
        rec = {"id": "20260101-120000-001-ask", "kind": "ask", "state": "running", "started": 1000.0, "ended": None}
        with mock.patch.object(workflow.RUNNER, "job", None):
            def start(*_a, **_k):                                        # the job starts while the file is read
                workflow.RUNNER.job = rec
                return {"jobs": [rec]}
            with mock.patch.object(workflow.store, "read", side_effect=start):
                self.assertEqual(workflow._saved_jobs()[0]["state"], "running")


class CliTests(Base):
    def setUp(self):
        super().setUp()
        workflow._CLI_GLOB.clear()  # the folder search and PATH lookup are reused for a few minutes
        self.addCleanup(workflow._CLI_GLOB.clear)

    def test_cli_search_cache_is_rechecked(self):
        """The desktop-app search is reused for CLI_GLOB_TTL seconds while the folders holding the versions are
        unchanged; a new version is found at once, a removed copy is never handed out, and the time limit still holds."""
        la = self.tmp / "la2"
        old = la / "Claude-Data" / "claude-code" / "2.1.9" / "abc"
        old.mkdir(parents=True)
        (old / "claude.exe").write_bytes(b"")
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(la)}), mock.patch.object(workflow.shutil, "which", return_value=None):
            self.assertIn("2.1.9", workflow.find_cli()["path"])
            with mock.patch.object(workflow.glob, "glob", side_effect=AssertionError("searched again")):
                self.assertIn("2.1.9", workflow.find_cli()["path"])  # nothing changed: the kept search
            new = la / "Claude-Data" / "claude-code" / "2.1.10" / "abc"
            new.mkdir(parents=True)
            (new / "claude.exe").write_bytes(b"")
            self.assertIn("2.1.10", workflow.find_cli()["path"])      # a new version folder: searched again
            real = workflow.glob.glob
            with mock.patch.object(workflow, "CLI_GLOB_TTL", 0), \
                    mock.patch.object(workflow.glob, "glob", side_effect=real) as g:
                workflow.find_cli()                                   # time up: searched again anyway
                self.assertTrue(g.called)
            (new / "claude.exe").unlink()
            self.assertIn("2.1.9", workflow.find_cli()["path"])      # a removed copy is skipped at once
            (old / "claude.exe").unlink()
            self.assertFalse(workflow.find_cli()["found"])

    def test_finds_the_cli_in_the_desktop_app_folders(self):
        la = self.tmp / "la"
        for v in ("2.1.9", "2.1.10"):
            d = la / "Claude-Account2" / "claude-code" / v / "abc"
            d.mkdir(parents=True)
            (d / "claude.exe").write_bytes(b"")
        d = la / "Claude-Data" / "claude_x" / "claude-code" / "2.1.10" / "abc"
        d.mkdir(parents=True)
        (d / "claude.exe").write_bytes(b"")
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(la)}), mock.patch.object(workflow.shutil, "which", return_value=None):
            r = workflow.find_cli()
            self.assertTrue(r["found"])
            self.assertIn("2.1.10", r["path"])
            self.assertIn("Claude-Data", r["path"])   # main data folder before the extra accounts
            info = self.api.x("workflow.cli", {"check": True})
            self.assertNotIn("version", info)        # dry: never runs it
        with mock.patch.dict(os.environ, {"LOCALAPPDATA": str(self.tmp / "none")}), \
                mock.patch.object(workflow.shutil, "which", return_value=None):
            r = workflow.find_cli()
            self.assertFalse(r["found"])
            self.assertIn("claude_cli", r["fix"])


class ScaleTests(unittest.TestCase):
    def test_1200_chapter_book_under_a_second_per_view(self):
        tmp = Path(tempfile.mkdtemp(prefix="feat-wf-big-"))
        try:
            big = tmp / "big"
            big.mkdir()
            subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, timeout=300)
            old = store.configure(appdata=tmp / "appdata", backups=tmp / "b", books=tmp)
            try:
                with mock.patch.object(app, "list_books", return_value=[big]):
                    api = app.Api(dry_scrape=True)
                    api.x("workflow.pipeline", {"path": str(big)})   # first call builds the memoised story
                    for name, args in (("workflow.pipeline", {"path": str(big)}), ("workflow.today", {}),
                                       ("workflow.ask", {"path": str(big), "question": "where is c7"}),
                                       ("workflow.ask", {"path": str(big), "question": "is c7 alive", "n": 600}),
                                       ("workflow.jobs", {"path": str(big)})):
                        t = time.perf_counter()
                        r = api.x(name, args)
                        dt = time.perf_counter() - t
                        self.assertNotIn("error", r, name)
                        self.assertLess(dt, 1.0, f"{name} took {dt:.2f}s")
            finally:
                store.configure(**old)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(NODE, "node not installed")
class PageTests(unittest.TestCase):
    def test_page_js_parses(self):
        for f in ("05-today.js", "40-workflow.js"):
            r = subprocess.run([NODE, "--check", str(PAGE / f)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)

    def test_job_output_is_escaped_or_text(self):
        src = (PAGE / "40-workflow.js").read_text(encoding="utf-8")
        self.assertIn("pre.textContent=lines", src)        # live log goes in as text
        self.assertIn('esc(r.lines.join("\\n"))', src)     # saved log is escaped


if __name__ == "__main__":
    unittest.main()
