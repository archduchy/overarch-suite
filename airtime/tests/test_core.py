"""Reader, decider, lock and window rules, on a temporary copy of the content data. The real folder is only read.
Run: python -B tests/test_core.py"""
import hashlib
import json
import os
import struct
import subprocess
import sys
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import sandbox  # noqa: E402
from app import bridge, content, settings, window  # noqa: E402
from app.bridge import Bridge  # noqa: E402
from app.suiteparts import Parts  # noqa: E402
from app.window import Shell, build_page  # noqa: E402

DRAFT = "2026-10-31_brand2_v05_fourth-video"
KIT_SYNC = os.environ.get("KIT_SYNC", r"D:\claude\claude app\kit\sync.py")  # another one: a kit that isn't live yet
OTHER = "2026-11-30_myths_v01_fifth-video"
REAL_GATE = {n: hashlib.sha256((sandbox.REAL / "analytics" / n).read_bytes()).hexdigest() for n in sandbox.GATE}


def tree(root):
    return {str(p.relative_to(root)): (p.stat().st_size, p.stat().st_mtime_ns) for p in Path(root).rglob("*") if p.is_file()}


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = sandbox.make()
        cls.log = []
        cls.click = [True]
        cls.b = Bridge(cls.log.append, root=cls.root, own_click=lambda: cls.click[0])
        r = cls.b.load()
        assert r["ok"], cls.log
        cls.keep = {p: p.read_bytes() for p in (cls.root / "analytics").glob("*.json*")}
        cls.keep.update({p: p.read_bytes() for n in ("qa", "episode", "music") for p in (cls.root / "saves").rglob(n + ".json")})
        cls.keep.update({p: p.read_bytes() for p in (cls.root / "analytics" / "posts.csv", cls.root / "analytics" / "posting" / "ledger.jsonl")})

    @classmethod
    def tearDownClass(cls):
        cls.b.close()
        sandbox.drop(cls.root)

    def back(self):
        for p, x in self.keep.items():
            if not p.is_file() or p.read_bytes() != x:
                p.write_bytes(x)

    def lines(self, name="approvals.jsonl"):
        return (self.root / "analytics" / name).read_text(encoding="utf-8").rstrip("\n").split("\n")


class Reading(Base):
    def test_all_there_and_nothing_written(self):
        before = tree(self.root)
        d = self.b.load()["data"]
        self.assertEqual((d["refused"], d["problems"], d["numbers_changed"], d["can_decide"]), ([], [], False, True))
        self.assertEqual(self.b.video(DRAFT)["status"], "rereview")
        self.assertTrue(d["mode"]["paused"])
        self.assertGreater(len(self.b.thumbs()["thumbs"]), 10)
        self.assertEqual(tree(self.root), before)

    def test_missing_sources(self):
        self.spoiled("missing", lambda p: p.unlink())

    def test_damaged_sources(self):
        self.spoiled("damaged", lambda p: p.write_bytes(b"\xff\x00{oops\n\"a,b"))

    def spoiled(self, kind, spoil):
        a = self.root / "analytics"
        names = ("posts.csv", "analytics.csv", "accounts.csv", "posting.json", "trend-brief.md", "idea-bank.md",
                 "approvals.jsonl", "music-approvals.jsonl")
        keep = {n: (a / n).read_bytes() for n in names}
        for n in names:
            with self.subTest(kind=kind, file=n):
                spoil(a / n)
                try:
                    r = self.b.load()
                    self.assertTrue(r["ok"], self.log[-1:])
                    s = next(x for x in r["data"]["sources"] if x["file"].endswith(n) and "music-" + n not in x["file"])
                    self.assertNotEqual(s["state"], "ok", s)
                    self.assertEqual(r["data"]["refused"], [])
                    if n == "posting.json" or n == "approvals.jsonl":  # without the rules or the log: no approving
                        v = self.b.video(DRAFT)
                        self.assertNotIn("approve", v["may"] if v else [], n)
                    if n in ("posts.csv", "approvals.jsonl"):  # where it is posted or what he decided is unknown: nothing
                        self.assertEqual([x["id"] for x in r["data"]["videos"] if x["may"]], [], n)
                finally:
                    (a / n).write_bytes(keep[n])
        self.b.load()

    def test_no_project_at_all(self):
        b = Bridge(self.log.append, root=self.root / "nowhere", code=self.root / "nowhere")
        r = b.load()
        self.assertFalse(r["ok"] and r["data"]["can_decide"])


class Decisions(Base):
    def setUp(self):
        self.back()
        self.click[0] = True
        self.b.may_decide, self.b.code = True, sandbox.REAL
        self.b.load()

    def q(self, decision="approve", note="", vid=DRAFT, read=True):
        """The question, as if he had taken his time to read it."""
        q = self.b.prepare(vid, decision, note, (self.b.video(vid) or {}).get("mark"))
        if q["ok"] and read:
            self.b.ticket["from"] = 0
        return q

    def ask(self, vid, decision, note=""):
        q = self.q(decision, note, vid)
        return self.b.commit(q["token"]) if q["ok"] else q

    def refused(self, q, *words, saved="no"):
        """Not saved, said so, and neither file touched."""
        qa = self.root / "saves" / "other" / DRAFT / "qa.json"
        before = self.lines(), qa.read_bytes()
        r = self.b.commit(q["token"])
        self.assertEqual((r["ok"], r["saved"]), (False, saved), r)
        for w in words:
            self.assertIn(w, r["why"])
        self.assertEqual((self.lines(), qa.read_bytes()), before)
        return r

    def put(self, name, change):
        p = self.root / "analytics" / name if "." in name else self.root / "saves" / "other" / DRAFT / f"{name}.json"
        if name.endswith((".jsonl", ".csv")):
            with open(p, "a", encoding="utf-8", newline="") as f:
                f.write((change if isinstance(change, str) else json.dumps(change)) + "\n")
        else:
            p.write_text(json.dumps({**json.loads(p.read_text(encoding="utf-8")), **change}), encoding="utf-8")

    def with_code(self, *edit):
        root = sandbox.code(edit)
        self.addCleanup(sandbox.drop, root)
        self.b.code = root


class Deciding(Decisions):

    def test_approve_covers_the_shown_file(self):
        before, n = tree(self.root), len(self.lines())
        q = self.q(note="text that must not travel along")
        self.assertIn(["Version", "Without music"], q["facts"])
        self.assertIn(["Video", DRAFT], q["facts"])
        self.assertIn("paused", q["text"][1])
        self.assertIn(["Already on", "YouTube and Instagram"], q["facts"])
        self.assertIn(["Still open", "TikTok"], q["facts"])
        self.assertEqual(tree(self.root), before, "asking alone writes nothing")
        self.assertTrue(self.b.commit(q["token"])["ok"], self.log)
        e = json.loads(self.lines()[-1])
        self.assertEqual((e["video_id"], e["decision"], e["note"], e["artifact_stamp"], len(self.lines())),
                         (DRAFT, "approve", "", self.b.video(DRAFT)["export_stamp"], n + 1))
        after = tree(self.root)
        self.assertEqual({k for k in after if after[k] != before.get(k)},
                         {os.path.join("analytics", "approvals.jsonl"), os.path.join("saves", "other", DRAFT, "qa.json")})
        self.assertEqual(set(after), set(before))
        self.assertFalse(self.b.commit(q["token"])["ok"], "a ticket works once")
        self.assertEqual(len(self.lines()), n + 1)
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["decision"]["decision"], "approve")
        self.assertEqual(self.b.video(DRAFT)["may"], ["changes", "reject", "reset"])
        self.assertTrue(self.ask(DRAFT, "reset")["ok"])
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["decision"]["decision"], "reset")
        self.assertTrue(self.q()["ok"], "and it can be approved again")

    def test_changes_and_reject_need_a_note(self):
        for d in ("changes", "reject"):
            n = len(self.lines())
            self.assertFalse(self.ask(DRAFT, d, "  \n ")["ok"])
            self.assertEqual(len(self.lines()), n)
            self.assertTrue(self.ask(DRAFT, d, "Ton zu leise — bitte lauter <b>")["ok"], self.log)
            self.assertEqual(json.loads(self.lines()[-1])["note"], "Ton zu leise — bitte lauter <b>")
            self.b.load()

    def test_never_posted_and_posted(self):
        n = len(self.lines())
        myths = [v["id"] for v in self.b.data["videos"] if v["brand"] == "myths"]
        self.assertTrue(myths)
        for vid in myths:
            self.assertFalse(self.ask(vid, "approve")["ok"])
            v = self.b.video(vid)
            r = self.decider(dict(video_id=vid, decision="approve", note="", stamp=v.get("export_stamp"),
                                  last_at=(v.get("decision") or {}).get("at"), standing=v["standing"] or {}))
            self.assertFalse(r["ok"], "the decider itself refuses too")
        posted = next(v["id"] for v in self.b.data["videos"] if v["status"] == "posted" and len(set(v["posted_on"])) == 3)
        v = self.b.video(posted)
        for d in ("approve", "reset"):
            self.assertFalse(self.decider(dict(video_id=posted, decision=d, note="", stamp=v["export_stamp"], last_at=v["decision"]["at"], standing={}))["ok"])
        for d in ("approve", "changes", "reject", "reset"):
            self.assertFalse(self.ask(posted, d, "x")["ok"])
        self.assertEqual(len(self.lines()), n)

    def decider(self, ask, code=sandbox.REAL):
        p = subprocess.run([sys.executable, "-I", "-B", str(HERE.parent / "app" / "decide.py"), str(code), str(self.root)],
                           input=json.dumps(ask).encode(), capture_output=True, creationflags=0x08000000, timeout=60)
        return json.loads(p.stdout)

    def test_changed_file_and_second_decision(self):
        n, mp4 = len(self.lines()), self.root / "exports" / f"{DRAFT}.mp4"
        st = mp4.stat()
        q = self.q()
        os.utime(mp4, (st.st_atime, st.st_mtime + 60))
        try:
            r = self.b.commit(q["token"])
            self.assertFalse(r["ok"])
            self.assertIn("changed", r["why"])
        finally:
            os.utime(mp4, ns=(st.st_atime_ns, st.st_mtime_ns))
        q = self.q()
        v = self.b.video(DRAFT)
        with open(self.root / "analytics" / "approvals.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({**v["decision"], "at": "2026-12-24T10:00:00-05:00", "decision": "reject"}) + "\n")
        r = self.b.commit(q["token"])
        self.assertFalse(r["ok"])
        self.assertIn("another decision", r["why"])
        self.assertEqual(len(self.lines()), n + 1)

    def test_tickets_and_clicks(self):
        n = len(self.lines())
        q = self.q()
        self.assertFalse(self.b.commit("x" * 32)["ok"])
        self.assertFalse(self.b.commit(q["token"])["ok"], "a wrong try burns the ticket")
        q = self.q()
        self.b.cancel()
        self.assertFalse(self.b.commit(q["token"])["ok"])
        q = self.q()
        self.b.ticket["until"] = time.monotonic() - 1
        self.assertFalse(self.b.commit(q["token"])["ok"])
        q = self.q()
        self.click[0] = False
        self.assertFalse(self.b.commit(q["token"])["ok"])
        self.click[0] = True
        self.b.may_decide = False
        q = self.q()
        self.assertFalse(q["ok"] and self.b.commit(q["token"])["ok"])
        self.assertEqual(len(self.lines()), n)

    def test_bad_asks_to_the_decider(self):
        v = self.b.video(DRAFT)
        good = dict(video_id=DRAFT, decision="approve", note="", stamp=v["export_stamp"], last_at=v["decision"]["at"],
                    standing=v["standing"])
        n = len(self.lines())
        for change in ({"video_id": "../../x"}, {"video_id": DRAFT + "/.."}, {"decision": "post"}, {"stamp": None}, {"stamp": "1:1"},
                       {"note": 5}, {"note": "x" * 2001}, {"extra": 1}, {"decision": "changes"}, {"last_at": None},
                       {"standing": None}, {"standing": {}}, {"standing": {**v["standing"], "left": []}}):
            self.assertFalse(self.decider({**good, **change})["ok"], change)
        self.assertEqual(len(self.lines()), n)
        self.assertTrue(self.decider(good)["ok"], "and without a mistake in it, it is taken")

    def test_blocked_draft_cannot_be_approved(self):
        qa = self.root / "saves" / "other" / DRAFT / "qa.json"
        d = json.loads(qa.read_text(encoding="utf-8"))
        checks = d["checks"]
        items = checks if isinstance(checks, list) else [{"id": k, **(v if isinstance(v, dict) else {})} for k, v in checks.items()]
        hit = next(c for c in items if c.get("status") == "pass")
        hit["status"] = "fail"
        d["checks"] = items if isinstance(checks, list) else {c["id"]: {k: v for k, v in c.items() if k != "id"} for c in items}
        n = len(self.lines())
        q = self.q()  # asked before it was spoilt
        qa.write_text(json.dumps(d), encoding="utf-8")
        self.assertFalse(self.b.commit(q["token"])["ok"])
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["status"], "blocked")
        self.assertFalse(self.q()["ok"])
        self.assertEqual(len(self.lines()), n)


class Truth(Decisions):
    """A decision counts only for what the question said, and the answer says what is really in the files."""

    def test_h1_too_quick_an_answer(self):
        n, q = len(self.lines()), self.q(read=False)
        r = self.b.commit(q["token"])
        self.assertEqual((r["ok"], r.get("early"), len(self.lines())), (False, True, n))
        time.sleep(1.1)
        self.assertTrue(self.b.commit(q["token"])["ok"], "the question stayed open")
        self.assertEqual(len(self.lines()), n + 1)

    def test_h2_posting_changed_since_the_question(self):
        for change in ({"paused": False}, {"mode": "approval"}):
            q = self.q()
            self.put("posting.json", change)
            self.refused(q, "something changed", "the posting mode or the pause", "again")
            self.back()
        q = self.q()
        self.with_code(("posting/config.json", '"brand2": false', '"brand2": true'))
        self.refused(q, "something changed", "switched on")
        self.b.code = sandbox.REAL
        q = self.q()
        self.put("posting/ledger.jsonl", {"at": "2026-12-24T10:00:00-05:00", "event": "scheduled", "video_id": DRAFT, "platform": "tiktok"})
        self.refused(q, "something changed", "on its way")
        self.back()
        q = self.q()
        self.put("posts.csv", f"{DRAFT},brand2,tiktok,,,2026-12-24T10:00:00-05:00,,,")
        self.refused(q)

    def test_h3_captions_or_checks_changed_since_the_question(self):
        for name, change, says in (("episode", {"note": "x"}, "captions"), ("qa", {"note": "x"}, "check results")):
            for decision in ("approve", "reject"):
                q = self.q(decision, "why")
                self.put(name, change)
                self.refused(q, "something changed", says)
                self.back()

    def test_h3_the_page_showed_an_older_reading(self):
        old = self.b.video(DRAFT)["mark"]
        self.put("qa", {"note": "x", "checks": json.loads((self.root / "saves" / "other" / DRAFT / "qa.json").read_text(encoding="utf-8"))["checks"][:-1]})
        self.b.load()
        r = self.b.prepare(DRAFT, "reject", "why", old)
        self.assertEqual((r["ok"], r.get("old"), self.b.ticket), (False, True, None))

    def test_h5_already_planned_on_a_platform(self):
        for event, says in (("scheduled", "planned for 2026-12-28 11:00 AM"), ("inbox", "a draft waits"), ("uncertain", "may be there")):
            self.put("posting/ledger.jsonl", {"at": "2026-12-24T10:00:00-05:00", "event": event, "video_id": DRAFT, "platform": "tiktok",
                                              "publish_at": "2026-12-28T11:00:00-05:00"})
            self.b.load()
            self.assertEqual(self.b.video(DRAFT)["may"], ["changes", "reject", "reset"], "no platform is left to approve it for")
            for decision in ("changes", "reject"):
                q = self.q(decision, "why")
                self.assertIn(says, dict(q["facts"])["On its way"])
                self.assertIn("doesn't stop what is on its way to TikTok. Remove that on the platform itself.", " ".join(q["text"]))
                self.assertNotIn("won't be posted", " ".join(q["text"]))
            self.back()

    def test_m6_approved_version_with_music(self):
        self.assertIn("No version with music gets made from here", self.q()["text"][0])
        A, stamp = content.approvals(sandbox.REAL), self.b.video(DRAFT)["export_stamp"]
        pick = {"export_stamp": stamp, "picked_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "picking": False, "problem": None, "redo": None,
                "platforms": {"tiktok": {"id": "s1", "title": "Song", "artist": "Band"}}}
        pick["key"] = A.music_key(pick)
        self.put("music", pick)
        self.put("music-approvals.jsonl", {"at": "2026-12-24T10:00:00-05:00", "video_id": DRAFT, "decision": "approve", "note": "",
                                           "artifact_stamp": stamp, "music_key": pick["key"], "volume_pct": 15})
        self.b.load()
        q = self.q()
        self.assertEqual(self.b.video(DRAFT)["standing"]["approve"], {"tiktok": "music"})
        self.assertIn("On TikTok the version with music goes out instead", q["text"][0])
        self.assertNotIn("without music, for", q["text"][0])

    def test_m7_goes_out_without_approval(self):
        self.assertIn("even without your approval", " ".join(self.q()["text"]))
        self.put("posting.json", {"mode": "approval"})
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["standing"]["approve"], {"tiktok": "plain"})
        self.assertNotIn("without your approval", " ".join(self.q()["text"]))
        self.assertNotIn("without your approval", " ".join(self.q("reset")["text"]))

    def test_m8_partly_posted_without_a_decision_can_be_stopped(self):
        log = self.root / "analytics" / "approvals.jsonl"
        log.write_text("".join(x + "\n" for x in self.lines() if DRAFT not in x), encoding="utf-8")
        self.b.load()
        v = self.b.video(DRAFT)
        self.assertEqual((v["status"], v["decision"], v["may"]), ("posted", None, ["changes", "reject"]))
        self.assertIn("won't be posted on TikTok", self.q("reject", "why")["text"][0])
        self.assertTrue(self.ask(DRAFT, "reject", "why")["ok"], self.log)
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["standing"]["now"], {"tiktok": None})


class Second(Decisions):
    """What the question says about uploads, damaged files and posts on their way."""

    def upload(self, event, platform="tiktok", at="2026-12-24T10:00:00-05:00", **more):
        self.put("posting/ledger.jsonl", {"at": at, "event": event, "video_id": DRAFT, "platform": platform, **more})

    def test_1_line_ends_inside_a_note(self):
        n, note = len(self.lines()), "one\u2028two\u2029three\x85four\x0bfive\x0csix\r\nseven\x00\x1b\ud800eight\tnine"
        q = self.q("reject", note)
        self.assertEqual(q["note"], "one\ntwo\nthree\nfour\nfive\nsix\nseven   eight nine")
        r = self.b.commit(q["token"])
        self.assertTrue(r["ok"], r)
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["decision"]["note"], q["note"])
        self.assertTrue(self.ask(OTHER, "changes", "why")["ok"], self.log[-1:])
        self.assertEqual(len(self.lines()), n + 2)

    def test_1_such_a_note_saved_by_another_program(self):
        raw = {"video_id": OTHER, "decision": "changes", "note": "a\u2028b\u2029c\x85d", "at": "2026-12-24T10:00:00-05:00", "artifact_stamp": "x"}
        self.put("approvals.jsonl", json.dumps(raw, ensure_ascii=False))
        d = self.b.load()["data"]
        self.assertEqual([s["state"] for s in d["sources"] if s["file"] == "analytics/approvals.jsonl"], ["ok"])
        q = self.q("reject", "why")
        self.b.ticket["ask"]["note"] = "a\u2028b\u2029c\x85d"  # as if it had come past prepare()
        self.assertEqual(self.b.commit(q["token"])["ok"], True, q)

    def test_2_a_log_emptied_while_saving_is_said(self):
        spot = '    with open(p["log"], "a", encoding="utf-8") as f:\n'
        real = (sandbox.REAL / "tools" / "dashboard" / "approvals.py").read_text(encoding="utf-8")
        self.assertIn(spot, real)
        for after, saved, says in (("", "yes", "Your new one is in it"), ('        raise OSError("disk full")\n', "unsure", "Your new one is not in it")):
            q = self.q("reject", "why")
            self.with_code(("dashboard/approvals.py", spot, spot + "        f.truncate(0)\n" + after))
            r = self.b.commit(q["token"])
            self.assertEqual((r["ok"], r["saved"]), (False, saved), r)
            for w in ("Earlier decisions", "changed or lost", says, "repaired in the content project"):
                self.assertIn(w, r["why"])
            self.b.code = sandbox.REAL
            self.back()
            self.b.load()

    def test_3_an_upload_that_failed_for_good_is_not_there(self):
        for _ in range(3):
            self.upload("start")
            self.upload("failed", retry_ok=True, error="timeout")
        self.b.load()
        v = self.b.video(DRAFT)
        self.assertEqual((v["on_way"], v["standing"]["left"], v["standing"]["failed"]), ([], ["tiktok"], ["tiktok"]))
        self.assertEqual(v["may"], ["approve", "changes", "reject", "reset"])
        for decision in ("approve", "reject"):
            q = self.q(decision, "why")
            self.assertIn("TikTok: it isn't there", dict(q["facts"])["Upload failed"])
            self.assertNotIn("On its way", dict(q["facts"]))
            self.assertNotIn("may be there", str(q))
        self.assertNotIn("go out", " ".join(self.q()["text"]), "it isn't tried again by itself")
        self.assertIn("won't be posted on TikTok", q["text"][0])
        self.assertTrue(self.ask(DRAFT, "reject", "why")["ok"], self.log[-1:])
        self.back()
        self.upload("failed", error="no answer")  # not clean: it may be there
        self.b.load()
        v = self.b.video(DRAFT)
        self.assertEqual((v["standing"]["failed"], v["standing"]["left"]), ([], []))
        self.assertIn("may be there", v["on_way"][0])

    def test_5_a_damaged_file_is_named(self):
        for name, line, off in (("posts.csv", "only,two", ()), ("posting/ledger.jsonl", "{oops", ()), ("approvals.jsonl", "{oops", ()),
                                ("music-approvals.jsonl", "{oops", ("changes", "reject"))):
            with self.subTest(file=name):
                self.put(name, line)
                n = len(self.lines(name))
                self.put(name, (self.root / "analytics" / name).read_text(encoding="utf-8").split("\n")[1])  # a good one after it
                self.b.load()
                v = self.b.video(DRAFT)
                self.assertEqual(tuple(v["may"]), off)
                for w in (name, "1 of ", f"line {n})", "Reading again won't help", "repaired in the content project"):
                    self.assertIn(w, v["cannot"])
                self.assertEqual(self.q("approve")["why"], v["cannot"])
                self.back()
        self.b.load()
        self.assertEqual({v["cannot"] for v in self.b.data["videos"]}, {None})

    def test_6_an_upload_under_way(self):
        for events, state, says in (((("start", {}),), "running", "may come too late for the upload to TikTok"),
                                    ((("start", {}), ("progress", {"stage": "file"})), "running", "may come too late for the upload to TikTok"),
                                    ((("start", {}), ("progress", {"stage": "publish", "irreversible": True})), "sending", "doesn't stop what is on its way to TikTok")):
            for e, more in events:
                self.upload(e, **more)
            self.b.load()
            v = self.b.video(DRAFT)
            self.assertEqual([x[:2] for x in v["standing"]["on_way"]], [["tiktok", state]])
            self.assertIn("TikTok: an upload started 2026-12-24 ", v["on_way"][0])
            self.assertIn("hasn't reported an end", v["on_way"][0])
            self.assertEqual(v["may"], ["changes", "reject", "reset"])
            q = self.q("reject", "why")
            self.assertIn("hasn't reported an end", dict(q["facts"])["On its way"])
            self.assertIn(says, " ".join(q["text"]))
            self.assertNotIn("won't be posted", " ".join(q["text"]))
            self.assertLessEqual(len(q["text"]), 3)
            self.back()
        self.b.load()
        q = self.q("reject", "why")
        self.upload("start")
        self.refused(q, "something changed", "on its way")

    def test_6_a_broken_off_upload_is_covered_by_the_question(self):
        posts = self.root / "analytics" / "posts.csv"
        posts.write_text("".join(x + "\n" for x in self.lines("posts.csv") if not (DRAFT in x and ",youtube," in x)), encoding="utf-8")
        led = self.root / "analytics" / "posting" / "ledger.jsonl"
        led.write_text("".join(x + "\n" for x in self.lines("posting/ledger.jsonl") if DRAFT not in x), encoding="utf-8")
        self.upload("start")
        self.b.load()
        self.assertEqual(self.b.video(DRAFT)["standing"]["left"], ["youtube"])
        q = self.q()
        self.assertIn("for YouTube.", q["text"][0])
        self.assertIn("If the upload to TikTok broke off, your approval counts there too.", q["text"][0])
        self.assertIn("It can then go to YouTube and TikTok without your approval", self.q("reset")["text"][1])
        self.assertIn("won't be posted on YouTube", self.q("reject", "why")["text"][0])


class Saving(Decisions):
    """What the answer says when the files can't be written, or not both."""

    def test_h4_log_that_cannot_be_written(self):
        log, q = self.root / "analytics" / "approvals.jsonl", self.q("reject", "why")
        os.chmod(log, 0o444)
        try:
            self.refused(q, "Not saved", "can't be written")
        finally:
            os.chmod(log, 0o666)

    def test_h4_half_saved_is_said(self):
        spot = '    os.makedirs(os.path.dirname(p["log"]), exist_ok=True)\n'
        n, q = len(self.lines()), self.q("reject", "why")
        self.with_code(("dashboard/approvals.py", spot, '    raise OSError("disk full")\n'))
        r = self.b.commit(q["token"])
        self.assertEqual((r["ok"], r["saved"], len(self.lines())), (False, "half", n), r)
        for w in ("Only half saved", "doesn't count yet", "disk full"):
            self.assertIn(w, r["why"])
        self.assertNotIn("Not saved", r["why"])
        self.b.code = sandbox.REAL
        self.b.load()
        self.assertTrue(self.ask(DRAFT, "reject", "why")["ok"], "after reading again it can be decided")

    def test_h4_nothing_saved_is_said(self):
        q = self.q("reject", "why")
        self.with_code(("dashboard/approvals.py", "        _save(qa_path, qa)\n", '        raise OSError("locked")\n'))
        self.refused(q, "Not saved", "locked")

    def test_h4_another_decision_right_after(self):
        spot = '        f.write(json.dumps(entry, ensure_ascii=False) + "\\n")\n    return entry\n\n\ndef main'
        for other, saved, ok in (("dict(entry, decision='approve', note='')", "yes", False), ("dict(entry, video_id='2026-10-30_brand1_v09_x')", "yes", True)):
            q, n = self.q("reject", "why"), len(self.lines())
            self.with_code(("dashboard/approvals.py", spot, spot.replace("    return", f'        f.write(json.dumps({other}) + "\\n")\n    return')))
            r = self.b.commit(q["token"])
            self.assertEqual((r["ok"], r["saved"], len(self.lines())), (ok, saved, n + 2), r)
            self.assertIn("came in right after", r.get("why", "came in right after"))
            self.b.code = sandbox.REAL
            self.back()
            self.b.load()

    def test_m9_log_that_ends_in_the_middle_of_a_line(self):
        log = self.root / "analytics" / "approvals.jsonl"
        log.write_bytes(log.read_bytes().rstrip(b"\r\n"))
        self.b.load()
        self.refused(self.q("reject", "why"), "Not saved", "middle of a line")


class Lock(unittest.TestCase):
    """guard.py alone: what a helper process cannot do once it is on."""

    def test_refusals(self):
        root = Path(sandbox.tempfile.mkdtemp(prefix="airtime-guard-"))
        try:
            (root / "in").mkdir()
            (root / "in" / "a.txt").write_text("a")
            (root / "in" / "token.json").write_text("s")
            (root / "in" / "ok.txt").write_text("a")
            (root / "in" / "log.txt").write_text("a")
            (root / "out.txt").write_text("a")
            code = f'''
import sys, os; sys.path.insert(0, {str(HERE.parent / "app")!r})
import guard, subprocess, socket, shutil, _xxsubinterpreters as early
from pathlib import Path
from unittest import mock
R = Path({str(root)!r})
refused = guard.install(read=(R / "in",), write=(R / "in" / "ok.txt",), append=(R / "in" / "log.txt",))
def no(what, f):
    try: f()
    except BaseException: return
    print("ALLOWED", what)
assert open(R / "in" / "a.txt").read() == "a"
open(R / "in" / "ok.txt", "a").write("b")
with open(R / "in" / "log.txt", "a") as f: f.write("b")
for how in ("w", "r+", "a+", "w+"): no("log " + how, lambda: open(R / "in" / "log.txt", how))
no("empty the log", lambda: os.open(R / "in" / "log.txt", os.O_WRONLY | os.O_APPEND | os.O_TRUNC))
no("truncate", lambda: os.truncate(R / "in" / "log.txt", 0))
for name in ("a.txt", "log.txt"): no("gone on closing " + name, lambda: os.close(os.open(R / "in" / name, os.O_RDONLY | os.O_TEMPORARY)))
no("second interpreter, module there already", lambda: early.create())
del sys.modules["_xxsubinterpreters"]
no("second interpreter", lambda: __import__("_xxsubinterpreters"))
for name in ("_testcapi", "_testinternalcapi", "_testmultiphase"): no(name, lambda: __import__(name))
no("outside", lambda: open(R / "out.txt").read())
no("secret", lambda: open(R / "in" / "token.json").read())
no("write", lambda: open(R / "in" / "a.txt", "w"))
no("new file", lambda: open(R / "in" / "new.txt", "w"))
no("append fd", lambda: os.open(R / "in" / "a.txt", os.O_WRONLY | os.O_APPEND))
no("up", lambda: open(R / "in" / ".." / "out.txt").read())
no("remove", lambda: os.remove(R / "in" / "a.txt"))
no("rename", lambda: os.replace(R / "in" / "a.txt", R / "in" / "b.txt"))
no("rmtree", lambda: shutil.rmtree(R / "in"))
no("copy", lambda: shutil.copyfile(R / "in" / "a.txt", R / "in" / "c.txt"))
no("mkdir", lambda: os.mkdir(R / "in" / "d"))
no("run", lambda: subprocess.run(["cmd", "/c", "echo hi"]))
no("system", lambda: os.system("echo hi"))
no("startfile", lambda: os.startfile(R / "in" / "a.txt"))
no("socket", lambda: socket.create_connection(("127.0.0.1", 9)))
no("urlopen", lambda: __import__("urllib.request").request.urlopen("http://127.0.0.1:9"))
no("ctypes", lambda: __import__("ctypes").CDLL("kernel32"))
print("done", len(refused) > 5)
'''
            p = subprocess.run([sys.executable, "-I", "-B", "-c", code], capture_output=True, text=True, timeout=60,
                               creationflags=0x08000000)
            self.assertEqual(p.stdout.strip(), "done True", p.stderr[-800:])
            self.assertEqual([(root / "in" / n).read_text() for n in ("a.txt", "log.txt")], ["a", "ab"])
        finally:
            sandbox.shutil.rmtree(root, ignore_errors=True)


class Window(unittest.TestCase):
    def test_second_start_waits_out_the_first(self):
        """Opened again while the one before is still ending: the longest that may take is waited out, and only then does it give up."""
        from app import shellwin, window
        longest = shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT
        for frees in (longest, None):
            s, now, said = Shell.__new__(Shell), [1000.0], []
            s.title, s.app_id, s.hidden, s.mutex, s.log = "Airtime", f"Airtime.Wait{os.getpid()}", True, None, said.append
            held = [window._k.CreateMutexW(None, False, "Local\\" + s.app_id)]

            def sleep(n):
                now[0] += n
                if held and frees and now[0] - 1000 >= frees:
                    window._k.CloseHandle(held.pop())
            with mock.patch.object(window, "time", mock.Mock(time=lambda: now[0], sleep=sleep)), mock.patch.object(window, "find_window", lambda a: 0):
                got = s.first()
            for h in held + [s.mutex] * bool(s.mutex):
                window._k.CloseHandle(h)
            self.assertEqual((got, said), (True, []) if frees else (False, ["another one holds the lock but has no window"]))
            self.assertLess(now[0] - 1000, longest + 5)

    def test_messages(self):
        s = Shell.__new__(Shell)
        for name, args in (("app_load", []), ("win_theme", ["dark"]), ("win_motion", [True]), ("win_fullscreen", []), ("win_state", []), ("win_frame", [1360, 880, False]), ("open_post", [DRAFT, "tiktok"]), ("show_file", [DRAFT]), ("drag_why", [DRAFT]),
                           ("decide_ask", [DRAFT, "approve", "", "0af" + "1" * 13]), ("decide_ask", [DRAFT, "changes", "x" * 2000, "a" * 16]),
                           ("decide_do", ["a" * 32]), ("decide_cancel", []), ("win_drag", ["move"]), ("app_unsaved", [True]), ("app_unsaved", [False]), ("app_note", [DRAFT, "x" * 2000]), ("app_note", [DRAFT, ""])):
            self.assertTrue(s.allowed(name, args), name)
        for name, args in (("app_load", [1]), ("app_load", None), ("open_post", ["https://x.y", "tiktok"]), ("open_post", [DRAFT, "x"]),
                           ("show_file", ["../../x"]), ("drag_why", ["../../x"]), ("drag_why", []), ("show_file", [DRAFT + "\n"]), ("decide_ask", [DRAFT, "post", "", "a" * 16]),
                           ("decide_ask", [DRAFT, "approve", ""]), ("decide_ask", [DRAFT, "approve", 1, "a" * 16]), ("decide_ask", [DRAFT, "approve", "", "x" * 16]),
                           ("decide_ask", [DRAFT, "changes", "x" * 2001, "a" * 16]),
                           ("decide_do", [""]), ("decide_do", [{}]), ("app_theme", ["dark"]), ("win_theme", ["blue"]), ("win_theme", []), ("win_theme", [["dark"]]), ("win_motion", [1]),
                           ("win_motion", ["true"]), ("win_fullscreen", [True]), ("win_state", [1]), ("win_close", ["x"]), ("win_zoom", {}), ("win_drag", ["s"]), ("win_drag", [["n"]]),
                           ("win_drag", []), ("win_frame", [1360, 880]), ("win_frame", ["1360", 880, False]), ("win_frame", [-1, 880, False]), ("win_frame", [1360, 880, 1]),
                           ("app_note", [DRAFT, "x" * 2001]), ("app_note", ["../x", "a"]), ("app_note", [DRAFT]), ("app_note", [DRAFT, None]), ("app_note", [DRAFT, "a", "b"]),
                           ("app_unsaved", []), ("app_unsaved", [1]), ("app_unsaved", ["true"]), ("close_seen", []), (["app_load"], []), (None, []), ("win_open", []), ("resume", []), ("post", [DRAFT]), ("_hub", []), ("__init__", [])):
            self.assertFalse(s.allowed(name, args), name)

    def test_no_edge_and_no_pywebview(self):
        """The window is the family's own. window.pywebview is only the name the page knows Python by."""
        for p in [HERE.parent / "Airtime.pyw", *(HERE.parent / "app").rglob("*.py")]:
            t = p.read_text(encoding="utf-8")
            if p.name not in ("shellwin.py", "suitewin.py", "winmotion.py"):  # the kit's say in words what they replace
                self.assertNotRegex(t, r"(?i)webview|msedge|edgechromium", p.name)
            self.assertNotRegex(t, r"(?m)^\s*(import|from)\s+(webview|clr|System)\b", p.name)
        page = build_page("dark", {})
        self.assertNotIn("unsafe-eval", page)
        self.assertNotRegex(page, r"chrome\.webview|localStorage|sessionStorage|indexedDB|document\.cookie")
        self.assertIn("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: media://exports; media-src media://exports\"", page)

    def test_only_real_post_addresses_open(self):
        b = Bridge(print)
        Y, T, I = "youtube", "tiktok", "instagram"
        for p, url, ok in ((Y, "https://www.youtube.com/shorts/AAAAAAAAAAA", True), (Y, "https://www.youtube.com/watch?v=AAAAAAAAAAA", True),
                           (Y, "https://youtu.be/AAAAAAAAAAA", True), (T, "https://www.tiktok.com/@brand2/video/7000000000000000001", True),
                           (I, "https://www.instagram.com/reel/AAAAAAAAAA1/", True), (I, "https://www.instagram.com/brand1/reel/AAAAAAAAA--/", True),
                           (Y, "http://www.youtube.com/shorts/AAAAAAAAAAA", False), (Y, "https://evil.example/www.youtube.com/shorts/AAAAAAAAAAA", False),
                           (Y, "https://www.youtube.com@evil.example/shorts/AAAAAAAAAAA", False), (Y, "https://www.youtube.com/shorts/AAAAAAAAAAA?x=1", False),
                           (Y, "https://www.youtube.com/redirect?q=https://evil.example", False), (Y, "https://www.youtube.com/shorts/AAAAAAAAAAA\n", False),
                           (Y, "https://www.tiktok.com/@brand2/video/7000000000000000001", False), (T, "https://www.tiktok.com/logout", False),
                           (T, "https://www.tiktok.com/@brand2", False), (I, "https://www.instagram.com/accounts/edit/", False),
                           (Y, "file:///C:/x", False), (Y, None, False)):
            b.data = {"schedule": [{"video_id": DRAFT, "platform": p, "url": url}]}
            self.assertEqual(bool(b.post_url(DRAFT, p)), ok, url)

    def test_real_folder_however_it_is_written(self):
        real = str(settings.CONTENT)
        for p in (real, real.upper(), real.replace("\\", "/") + "/", "\\\\?\\" + real, real + "\\analytics\\.."):
            self.assertTrue(settings.is_real(p), p)
        for p in (sandbox.tempfile.gettempdir(), real + "\\analytics", real + "2"):
            self.assertFalse(settings.is_real(p), p)

    def test_name_in_one_place(self):
        for p in (HERE.parent / "app").rglob("*"):
            if p.suffix in (".py", ".js", ".css", ".html") and p.name != "settings.py":
                self.assertNotIn(settings.NAME, p.read_text(encoding="utf-8"), p.name)

    def test_kit_copies_are_unchanged(self):
        r = subprocess.run([sys.executable, "-B", KIT_SYNC, "--check", str(HERE.parent)], capture_output=True, text=True, timeout=30, creationflags=0x08000000)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_page_builds_nodes_never_markup(self):
        for p in (HERE.parent / "app" / "page").glob("*.js"):
            self.assertNotRegex(p.read_text(encoding="utf-8"), r"innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser", p.name)

    def test_logo_and_entry(self):
        root, entry = HERE.parent, json.loads((HERE.parent / "overarch-entry.json").read_text(encoding="utf-8"))
        self.assertEqual(root / entry["icon"], settings.ICON)
        for p in (settings.ICON, root / entry["wordmark"]["dark"], root / entry["wordmark"]["light"]):
            self.assertTrue(p.is_file(), p)
        self.assertEqual(settings.ICON.read_bytes(), (root / "logo" / "airtime" / "icons" / "airtime.ico").read_bytes())

    def test_hidden_on_real_data_cannot_decide(self):
        d = Path(sandbox.tempfile.mkdtemp(prefix="airtime-w-"))
        try:
            s = Shell(d, hidden=True)
            self.assertFalse(s.bridge.may_decide)
            self.assertFalse(s.bridge.own_click())
        finally:
            sandbox.shutil.rmtree(d, ignore_errors=True)


class Ahead(unittest.TestCase):
    """The first reading, begun while the window is still being made (Bridge.begin)."""

    def setUp(self):
        self.root = sandbox.make()
        self.addCleanup(sandbox.drop, self.root)
        self.log, self.runs, self.now, self.most, self.procs = [], 0, 0, 0, []
        self.b = self.watched(Bridge(self.log.append, root=self.root))
        self.addCleanup(self.b.close)

    def watched(self, b):
        run, count = b._run, threading.Lock()

        def counted(*a, **k):
            with count:
                self.runs, self.now = self.runs + 1, self.now + 1
                self.most = max(self.most, self.now)
            try:
                return run(*a, **k)
            finally:
                with count:
                    self.now -= 1
        b._run = counted
        return b

    def started(self, b):
        """The helper of the reading under way."""
        end = time.monotonic() + 20
        while not b.procs and time.monotonic() < end:
            time.sleep(0.005)
        return list(b.procs)[0]

    def test_the_first_request_gets_it_and_no_other(self):
        self.b.begin()
        with ThreadPoolExecutor(2) as pool:  # two requests at once: one gets it, the other one is read anew
            got = [f.result() for f in [pool.submit(self.b.load) for _ in range(2)]]
        self.assertTrue(got[0]["ok"] and got[1]["ok"], self.log)
        self.assertIsNot(got[0]["data"], got[1]["data"])
        self.assertEqual((self.runs, self.most), (2, 1), "two readings, one after the other")
        brief = self.root / "analytics" / "trend-brief.md"
        brief.write_text("Changed since.", encoding="utf-8")
        self.assertIn("Changed since.", json.dumps(self.b.load()["data"]["texts"]))
        self.assertEqual(self.runs, 3)

    def test_an_old_one_is_read_again(self):
        self.b.begin()
        t, got = self.b.ahead
        t.join(60)
        (self.root / "analytics" / "trend-brief.md").write_text("Changed since.", encoding="utf-8")
        got["at"] -= bridge.AHEAD_S + 1
        self.assertIn("Changed since.", json.dumps(self.b.load()["data"]["texts"]))
        self.assertEqual(self.runs, 2)

    def test_a_failed_one_says_so_and_the_next_reads_again(self):
        run, self.b._run = self.b._run, lambda *a, **k: {}["reader.py took too long"]
        self.b.begin()
        self.assertEqual(self.b.load(), {"ok": False, "why": "The content project could not be read."})
        self.assertEqual(len(self.log), 1)
        self.b._run = run
        self.assertTrue(self.b.load()["ok"])

    def test_closing_early_leaves_no_helper(self):
        self.b.begin()
        p = self.started(self.b)
        self.b.halt()
        self.assertIsNotNone(p.wait(5))
        self.assertFalse(self.b.load()["ok"])
        self.assertEqual((self.b.procs, self.log), (set(), []))
        self.b.begin()
        self.b.ahead[0].join(5)
        self.assertEqual(self.b.procs, set(), "closing: none is started any more")

    def test_with_the_window(self):
        d = Path(sandbox.tempfile.mkdtemp(prefix="airtime-w-"))
        self.addCleanup(sandbox.shutil.rmtree, d, True)
        s = Shell(d, hidden=True, content=self.root)
        s.first = lambda: False
        s.run()
        self.assertIsNone(s.bridge.ahead, "a second start only brings the window forward")
        del s.first

        def broken(*a, **k):
            self.procs.append(self.started(s.bridge))
            raise RuntimeError("no window")
        s.show_window = broken
        self.assertRaisesRegex(RuntimeError, "no window", s.run)
        self.assertIsNotNone(self.procs[0].wait(5))


class Dragging(Decisions):
    """Which videos may be dragged out of the window. Asked the way the kit asks (Parts._files), on a temporary copy."""

    def setUp(self):
        super().setUp()
        self.dir = Path(sandbox.tempfile.mkdtemp(prefix="airtime-w-"))
        self.addCleanup(sandbox.shutil.rmtree, self.dir, True)
        self.addCleanup(self.back)
        self.s = Shell(self.dir, hidden=True, content=self.root)
        self.s.bridge.load()
        self.parts = Parts(self.s, None, "")
        self.file = self.root / "exports" / f"{DRAFT}.mp4"

    def drag(self, vid):
        """The file that would be handed over, or why none is."""
        self.assertTrue(self.parts.allowed("win_dragout", [[vid]]))
        got = self.parts._files([vid])
        return Path(got[0]) if got else self.s.no_drag.pop(vid, "")

    def test_only_with_his_own_approval_of_this_file(self):
        before = tree(self.root)
        self.assertIn("The file has changed since you approved it", self.drag(DRAFT))  # it was approved before it was made again
        self.assertEqual(tree(self.root), before, "asking writes nothing")
        self.assertTrue(self.ask(DRAFT, "approve")["ok"])
        self.assertEqual(self.drag(DRAFT), self.file.resolve(), "a new look, not what was read before")
        st = self.file.stat()
        self.addCleanup(os.utime, self.file, ns=(st.st_atime_ns, st.st_mtime_ns))
        os.utime(self.file, (st.st_atime, st.st_mtime + 5))
        self.assertIn("The file has changed since you approved it", self.drag(DRAFT))
        os.utime(self.file, ns=(st.st_atime_ns, st.st_mtime_ns))
        self.b.load()
        for decision, why in (("reset", "You haven't approved"), ("changes", "You asked for changes"), ("reject", "You rejected")):
            self.assertTrue(self.ask(DRAFT, decision, "x")["ok"], decision)
            self.b.load()
            self.assertIn(why, self.drag(DRAFT))

    def test_an_approval_with_music_is_not_one_without(self):
        log = self.root / "analytics" / "approvals.jsonl"
        log.write_text("".join(x + "\n" for x in self.lines() if DRAFT not in x), encoding="utf-8")
        with open(self.root / "analytics" / "music-approvals.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"video_id": DRAFT, "decision": "approve", "at": "2026-12-01T10:00:00+01:00", "artifact_stamp": self.b.video(DRAFT)["export_stamp"]}) + "\n")
        self.assertIn("You haven't approved this video yet", self.drag(DRAFT))

    def test_never_posted(self):
        with open(self.root / "analytics" / "approvals.jsonl", "a", encoding="utf-8") as f:  # even with a line that says so
            f.write(json.dumps({"video_id": OTHER, "decision": "approve", "at": "2026-12-01T10:00:00+01:00", "artifact_stamp": self.b.video(OTHER)["export_stamp"]}) + "\n")
        self.assertIn("The brand myths is never posted", self.drag(OTHER))

    def test_in_doubt_it_stays(self):
        self.assertTrue(self.ask(DRAFT, "approve")["ok"])
        self.assertEqual(self.drag(DRAFT), self.file.resolve())
        log = self.root / "analytics" / "approvals.jsonl"
        whole = log.read_bytes()
        log.write_bytes(whole + b'{"video_id": "' + DRAFT.encode() + b'", "decision": "rej\n')  # it may have been the one that takes it back
        self.assertIn("It isn't certain", self.drag(DRAFT))
        log.unlink()
        self.assertIn("It isn't certain", self.drag(DRAFT))
        log.write_bytes(whole)
        keep = self.file.with_suffix(".away")
        self.file.rename(keep)
        self.addCleanup(lambda: keep.exists() and keep.rename(self.file))
        self.assertIn("The file isn't there any more", self.drag(DRAFT))
        keep.rename(self.file)
        with mock.patch.object(self.s.bridge, "code", self.root / "nowhere"):
            self.assertIn("It could not be checked", self.drag(DRAFT))
        self.assertEqual(self.drag(DRAFT), self.file.resolve())
        self.s.bridge.halt()
        self.assertIn("It could not be checked", self.drag(DRAFT))

    def test_a_look_beforehand_makes_the_drag_quick(self):
        """The pointer on the button looks the approval up. The drag then asks no helper, unless anything it rests on moved."""
        self.assertTrue(self.ask(DRAFT, "approve")["ok"])
        api, run, asked = window.Api(self.s), self.s.bridge._run, []
        self.s.bridge._run = lambda *a, **k: (asked.append(a[1][0]), run(*a, **k))[1]
        self.assertTrue(self.s.allowed("drag_look", [DRAFT]))
        self.assertFalse(self.s.allowed("drag_look", ["../x"]))
        self.assertEqual(api.drag_look(DRAFT), {"ok": True})
        self.assertEqual((self.drag(DRAFT), asked), (self.file.resolve(), ["leave"]))
        log = self.root / "analytics" / "approvals.jsonl"
        whole, st = log.read_bytes(), log.stat()
        log.write_bytes(whole.replace(b'"approve"', b'"reject" '))  # as long as before and at the same time
        os.utime(log, ns=(st.st_atime_ns, st.st_mtime_ns))
        self.assertIn("You rejected this video", self.drag(DRAFT))
        self.assertEqual(asked, ["leave"] * 2)
        log.write_bytes(whole)
        self.assertEqual(self.drag(DRAFT), self.file.resolve())
        self.s.bridge.halt()
        self.assertIn("It could not be checked", self.drag(DRAFT))

    def test_ids_only(self):
        self.assertTrue(self.ask(DRAFT, "approve")["ok"])
        extra = self.root / "exports" / "2026-10-31_brand2_v99_made-up.mp4"  # it is there, but the app doesn't show it
        extra.write_bytes(b"x")
        self.addCleanup(extra.unlink)
        for odd in (str(self.file), f"{DRAFT}.mp4", f"../exports/{DRAFT}", DRAFT + "\n", "2026-10-31_brand2_v98_nobody", extra.stem, "x"):
            with mock.patch.object(self.s.bridge, "_run", side_effect=AssertionError("asked")):
                self.assertFalse(self.parts._files([odd]), odd)
        self.assertIsNone(self.parts._files([DRAFT, extra.stem]), "one that may not go stops the rest")
        self.assertIn("not dragged out", (self.dir / "app.log").read_text(encoding="utf-8"))
        for odd in ([], [DRAFT], [[]], [[1]], [[DRAFT], 1], [None]):
            self.assertFalse(self.parts.allowed("win_dragout", odd), odd)


class Late(unittest.TestCase):
    """What became of a decision whose window had closed meanwhile. No helper is started."""

    def bridge(self, answer):
        b = Bridge(lambda t: None, own_click=lambda: True)
        b.ticket = {"token": "x" * 32, "from": 0, "until": time.monotonic() + 60, "title": "A video", "ask": {"decision": "approve", "video_id": DRAFT}}
        b._run = lambda *a, **k: answer(b)
        return b

    def test_one_that_was_refused_is_told_after_closing(self):
        def no(b):
            b.halt()
            return {"ok": False, "saved": "no", "why": "the video file changed"}
        b = self.bridge(no)
        b.commit("x" * 32)
        b.close()
        self.assertEqual(b.late, ["A video: Not saved: the video file changed."])

    def test_one_that_was_saved_or_told_by_the_page_is_not(self):
        for answer in (lambda b: (b.halt(), {"ok": True})[1], lambda b: {"ok": False, "saved": "no", "why": "x"}):
            b = self.bridge(answer)
            b.commit("x" * 32)
            b.close()
            self.assertEqual(b.late, [])

    def test_closing_waits_for_the_answer_and_says_it_once(self):
        go = threading.Event()

        def slow(b):
            go.wait(10)
            return {"ok": False, "saved": "half", "why": "Only half saved"}
        b = self.bridge(slow)
        t = threading.Thread(target=b.commit, args=("x" * 32,))
        t.start()
        while not b.saving.locked():
            time.sleep(0.01)
        b.halt()
        threading.Timer(0.3, go.set).start()
        b.close()
        t.join()
        self.assertEqual(b.late, ["A video: Only half saved."])

    def test_the_picture_rate_comes_from_the_file(self):
        sys.path.insert(0, str(Path(window.__file__).parent))
        import film
        box = lambda name, inner: struct.pack(">I4s", len(inner) + 8, name) + inner  # noqa: E731

        def file(scale, runs, kind=b"vide"):
            stts = box(b"stts", struct.pack(">II", 0, len(runs)) + b"".join(struct.pack(">II", *r) for r in runs))
            return box(b"ftyp", b"isom") + box(b"mdat", b"x" * 99) + box(b"moov", box(b"trak", box(b"mdia", box(b"mdhd", struct.pack(">IIIIII", 0, 0, 0, scale, 1, 0))
                                                                           + box(b"hdlr", struct.pack(">II", 0, 0) + kind + b"\0" * 12) + box(b"minf", box(b"stbl", stts)))))
        with sandbox.tempfile.TemporaryDirectory(prefix="airtime-w-") as d:
            p = Path(d) / "a.mp4"
            for data, want in ((file(24000, [(48, 1001)]), 23.976), (file(600, [(60, 10)]), 60.0), (file(48000, [(9, 1024)], b"soun"), None), (b"not a film", None), (file(600, [(60, 10)])[:-9], None), (b"", None)):
                p.write_bytes(data)
                self.assertEqual(film.rate(p), want)
            self.assertIsNone(film.rate(Path(d) / "gone.mp4"))


class ZLast(unittest.TestCase):
    def test_real_gate_files_untouched(self):
        self.assertEqual(REAL_GATE, {n: hashlib.sha256((sandbox.REAL / "analytics" / n).read_bytes()).hexdigest() for n in sandbox.GATE})


if __name__ == "__main__":
    unittest.main()
