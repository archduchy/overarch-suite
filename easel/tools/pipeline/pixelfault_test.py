#!/usr/bin/env python3
"""What Easel does when something is damaged, locked or missing: it keeps the file, writes the fault down and says so.
Run: python -B pixelfault_test.py (made-up projects in temp folders; no window, no browser, no clipboard)."""
import http.client
import io
import itertools
import json
import os
import re
import select
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from contextlib import contextmanager, redirect_stderr
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
CODE = HERE.parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import pixelhub as hub  # noqa: E402
import pixelmore as pm  # noqa: E402
import pixelver as pv  # noqa: E402


@contextmanager
def held(path):
    """The file is open in a way that lets nobody else read, write or replace it."""
    import ctypes
    from ctypes import wintypes as W
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateFileW.argtypes, k.CreateFileW.restype = [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE], W.HANDLE
    k.CloseHandle.argtypes = [W.HANDLE]
    h = k.CreateFileW(str(path), 0x80000000, 0, None, 3, 0, None)
    if h == W.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        yield
    finally:
        k.CloseHandle(h)


class Unread:
    """A folder's entry whose file can't be read."""
    def __init__(self, e):
        self.name, self.path = e.name, e.path

    def is_dir(self):
        return False

    def is_file(self):
        return True

    def stat(self):
        raise PermissionError(13, "refused", self.path)


class Project(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory(prefix="easel-fault-")
        self.addCleanup(t.cleanup)
        self.root = Path(t.name)
        self.data = self.root / ".pixelhub"
        self.data.mkdir()
        hub.HOME["root"] = self.root
        hub.SAY.clear()
        hub._FAULTS.clear()
        hub._more(), hub._ver()                      # both write into app.log from here on

    def log(self):
        p = self.data / "app.log"
        return p.read_text(encoding="utf-8") if p.is_file() else ""

    def said(self):
        return " | ".join(f"{t}: {x}" for t, x in hub.SAY)

    def serve(self):
        srv = hub.Server(("127.0.0.1", 0), hub.Handler)
        srv.ctx = {"root": self.root, "ignore": []}
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        self.port = srv.server_address[1]
        return srv

    def ask(self, path, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            c.request("GET" if body is None else "POST", path, None if body is None else json.dumps(body),
                      {"X-Hub": "1", "Content-Type": "application/json"})
            r = c.getresponse()
            return r.status, r.read().decode("utf-8")
        finally:
            c.close()


class Settings(Project):
    def damaged(self):
        return sorted(p.read_text(encoding="utf-8") for p in self.data.glob("settings.damaged-*.json"))

    def test_a_damaged_file_is_kept_and_said(self):
        for text in ('{"theme": "light", "backup', '["light"]'):
            hub.settings_file(self.root).write_text(text, encoding="utf-8")
            hub.save_settings(self.root, {"theme": "light"})
        self.assertEqual(self.damaged(), sorted(['{"theme": "light", "backup', '["light"]']))
        self.assertEqual(hub.load_settings(self.root)["theme"], "light")
        self.assertIn("settings.json was damaged", self.log())
        self.assertIn("Your settings file was damaged", self.said())

    def test_reading_keeps_it_too(self):
        hub.settings_file(self.root).write_text("{", encoding="utf-8")
        self.assertEqual(hub.load_settings(self.root), hub.SETTINGS)
        self.assertEqual(self.damaged(), ["{"])

    def test_a_file_that_cannot_be_read_is_not_written_over(self):
        p = hub.settings_file(self.root)
        p.mkdir()                                    # reading it is refused, as with a file another program holds
        with mock.patch.object(hub.time, "sleep"):
            with self.assertRaises(OSError):
                hub.save_settings(self.root, {"theme": "light"})
            self.assertEqual(hub.load_settings(self.root), hub.SETTINGS)
        self.assertTrue(p.is_dir())
        self.assertIn("could not be read", self.said())

    def test_the_first_start_is_silent(self):
        self.assertEqual(hub.load_settings(self.root), hub.SETTINGS)
        self.assertEqual((self.log(), self.said()), ("", ""))


class Notes(Project):
    @contextmanager
    def other_window(self):
        """Another program has the notes' lock."""
        hold = ("import msvcrt,sys\nf=open(sys.argv[1],'a+b');f.seek(0);msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)\n"
                "print('held',flush=True);sys.stdin.read()")
        other = subprocess.Popen([sys.executable, "-c", hold, str(self.data / "feedback.lock")], stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, text=True)
        try:
            self.assertEqual(other.stdout.readline().strip(), "held")
            yield
        finally:
            other.stdin.close()
            other.wait(10)
            other.stdout.close()

    def written(self, *texts):
        """Notes with these texts, saved one after the other: the backup has all but the last."""
        with pm.LOCK(self.root):
            for t in texts:
                d = pm.load(self.root)
                d["notes"].append({"id": f"n{d['next']}", "anim": "one/a", "v": "1", "date": "", "a": 0, "b": 0, "ms0": 0, "ms1": 0,
                                   "part": "", "box": None, "reasons": [], "text": t, "t": "", "status": "open"})
                d["next"] += 1
                pm.save(self.root, d)

    def texts(self):
        return [n["text"] for n in pm.load(self.root)["notes"]]

    def test_nothing_is_saved_without_the_lock(self):
        with self.other_window():
            code, r = pm.handle("seen", {}, self.root, hub)
            self.assertEqual(code, 400)
            self.assertIn("Another Easel window is using the notes", r["error"])
            self.assertIn("nothing was saved", r["error"])
            self.assertFalse((self.data / "feedback.json").exists())
        with pm.LOCK(self.root):                     # free again, and this thread did not keep it either
            pm.save(self.root, pm.load(self.root))
        self.assertTrue((self.data / "feedback.json").is_file())

    def test_a_backup_that_fails_is_in_the_activity_and_the_log(self):
        with pm.LOCK(self.root):
            pm.save(self.root, pm.load(self.root))
            (self.data / "feedback.bak.json").mkdir()
            with mock.patch.object(pm.time, "sleep"):
                pm.save(self.root, pm.load(self.root))
            d = pm.load(self.root)
        self.assertTrue(any("could not be kept" in e["text"] for e in d["log"]), d["log"])
        self.assertIn("feedback.bak.json not written", self.log())

    def test_damaged_notes_that_cannot_be_moved_are_not_written_over(self):
        p = self.data / "feedback.json"
        p.write_text('{"notes": [', encoding="utf-8")
        real = os.replace

        def refuse(a, b):
            if "broken" in str(b):
                raise PermissionError(13, "in use", str(a))
            return real(a, b)
        with mock.patch.object(pm.os, "replace", refuse), self.assertRaises(OSError):
            pm.load(self.root)
        self.assertEqual(p.read_text(encoding="utf-8"), '{"notes": [')

    def test_damaged_notes_come_back_when_a_file_beside_them_is_held(self):
        p = self.data / "feedback.json"
        for n in ("feedback.bak.json", "answers.md", "REVIEW.md"):
            with self.subTest(n):
                for q in self.data.glob("feedback*.json"):
                    q.unlink()
                (self.data / "answers.md").write_text("n1: fixed", encoding="utf-8")
                self.written("keep me", "the last one")
                p.write_text('{"notes": [', encoding="utf-8")
                with held(self.data / n), mock.patch.object(pm.time, "sleep"), self.assertRaises(OSError):
                    pm.load(self.root)
                self.assertEqual(p.read_text(encoding="utf-8"), '{"notes": [')
                self.assertEqual(self.texts(), ["keep me"])
                self.written("a", "b")
                self.assertEqual(self.texts(), ["keep me", "a", "b"])
                self.assertEqual([q.read_text(encoding="utf-8") for q in self.data.glob("feedback.broken-*.json")], ['{"notes": ['])

    def test_missing_notes_come_back_from_their_copy(self):
        self.written("keep me", "the last one")
        p = self.data / "feedback.json"
        p.unlink()
        self.assertEqual(self.texts(), ["keep me"])
        self.assertIn("The notes file was missing.", p.read_text(encoding="utf-8"))
        self.written("a", "b")
        self.assertEqual(self.texts(), ["keep me", "a", "b"])

    def test_missing_notes_beside_a_damaged_copy_keep_the_copy(self):
        (self.data / "feedback.bak.json").write_text("{", encoding="utf-8")
        self.assertEqual(self.texts(), [])
        self.written("a", "b")
        self.assertEqual([q.read_text(encoding="utf-8") for q in self.data.glob("*broken-*.json")], ["{"])

    def test_an_error_while_keeping_the_damaged_file_is_told_as_it_is(self):
        p = self.data / "feedback.json"
        p.write_text("{", encoding="utf-8")
        with mock.patch.object(pm, "_write", side_effect=OSError(28, "disk full")), self.assertRaises(OSError) as c:
            pm.load(self.root)
        self.assertEqual(c.exception.errno, 28)
        self.assertEqual(p.read_text(encoding="utf-8"), "{")

    def test_a_damaged_backup_is_kept_too(self):
        for n in ("feedback.json", "feedback.bak.json"):
            (self.data / n).write_text("{" + n, encoding="utf-8")
        self.assertEqual(self.texts(), [])
        self.written("a", "b")
        self.assertEqual(sorted(q.read_text(encoding="utf-8") for q in self.data.glob("*broken-*.json")), ["{feedback.bak.json", "{feedback.json"])

    def test_a_recovery_that_cannot_be_written_leaves_both_files(self):
        self.written("keep me", "the last one")
        p = self.data / "feedback.json"
        p.write_text("{", encoding="utf-8")
        real = os.replace

        def refuse(a, b):
            if Path(b) == p:
                raise PermissionError(13, "in use", str(a))
            return real(a, b)
        with mock.patch.object(pm.os, "replace", refuse), mock.patch.object(pm.time, "sleep"), self.assertRaises(OSError):
            pm.load(self.root)
        self.assertEqual(sorted(q.name for q in self.data.glob("feedback*")), ["feedback.bak.json", "feedback.json", "feedback.lock"])
        self.assertEqual(p.read_text(encoding="utf-8"), "{")
        self.assertEqual(self.texts(), ["keep me"])

    def test_a_scan_without_the_lock_says_what_was_not_read(self):
        with self.other_window(), mock.patch.object(pm.time, "monotonic", side_effect=itertools.count(0, 10)):
            hub.scan(self.root, [])
        self.assertIn("Notes and marks not read: Another Easel window is using the notes", self.said())
        self.assertNotIn("saved", self.said())
        self.assertNotIn("Characters not read", self.said())
        self.assertNotIn("Traceback", self.log())

    def test_answers_that_cannot_be_read_leave_the_notes(self):
        (self.data / "answers.md").write_text("n1: fixed in prev2", encoding="utf-8")
        self.written("keep me")
        hub.scan(self.root, [])
        review = (self.data / "REVIEW.md").read_text(encoding="utf-8")
        self.assertIn("prev2", review)
        with held(self.data / "answers.md"), mock.patch.object(pm.time, "sleep"):
            more = hub.scan(self.root, []).get("more") or {}
        self.assertEqual([(n["text"], n["answer"]) for n in more.get("notes", [])], [("keep me", None)])
        self.assertIn("answers.md", self.said())
        self.assertIn("answers.md can't be read", self.log())
        self.assertEqual((self.data / "REVIEW.md").read_text(encoding="utf-8"), review)

    def test_the_page_never_runs_without_its_features(self):
        with mock.patch.dict(sys.modules, {"pixelreview": None}):
            with self.assertRaises(ImportError):
                hub.page()
            self.serve()
            code, text = self.ask("/")
        self.assertEqual(code, 500)
        self.assertIn("app.log", text)
        self.assertIn("pixelreview", self.log())

    def test_the_frame_script_is_in_the_page_or_the_page_fails(self):
        with mock.patch.dict(sys.modules, {"easelwin.window": None}), self.assertRaises(ImportError):
            hub.page()


class Server(Project):
    def test_the_page_hears_that_changes_are_not_seen(self):
        self.serve()
        def blind(root, ignore):
            raise RuntimeError("made up")
        with mock.patch.object(hub, "fingerprint", blind):
            says = [json.loads(self.ask("/api/ping", {})[1]).get("say") for _ in range(3)]
        self.assertEqual(says[:2], [[], []])
        self.assertIn("does not see changes", str(says[2]))
        self.assertEqual(self.log().count("changes can't be seen"), 1)

    def test_answers_of_the_sessions_that_cannot_be_read_are_a_fault(self):
        with mock.patch.object(pm, "stamp", side_effect=OSError("made up")), self.assertRaises(OSError):
            hub.fingerprint(self.root, [])

    def test_the_page_can_write_into_the_log(self):
        self.serve()
        self.assertEqual(self.ask("/api/note", {"text": "video a.mp4:\nno picture " + "x" * 3000})[0], 200)
        line = self.log().splitlines()[-1]
        self.assertIn("page: video a.mp4: no picture", line)
        self.assertLess(len(line), 1600)
        self.assertEqual([self.ask("/api/note", b)[0] for b in ({}, {"text": 5}, {"text": " "}, [])], [400] * 4)

    def test_a_note_of_the_page_in_any_script_is_in_the_log(self):
        self.serve()
        self.assertEqual(self.ask("/api/note", {"text": "\u6f22" * 1500})[0], 200)
        self.assertIn("\u6f22" * 1500, self.log())
        self.assertEqual(self.ask("/api/note", {"text": "cut in an emoji \ud83d"})[0], 200)
        self.assertIn("cut in an emoji ?", self.log())

    def test_what_is_solved_is_not_said_again(self):
        self.serve()
        (self.root / "output").mkdir()
        say = lambda: str(json.loads(self.ask("/api/ping", {})[1])["say"])
        real, bad = os.scandir, [True]

        def refuse(p="."):
            if bad and Path(p).name == "output":
                raise PermissionError(13, "refused", str(p))
            return real(p)
        with mock.patch.object(hub.os, "scandir", refuse):
            for _ in range(2):                       # as long as it is so, every scan says it
                hub.scan(self.root, [])
                self.assertIn("Folders that can't be read", say())
            bad.clear()
            hub.scan(self.root, [])
            self.assertEqual(say(), "[]")

    def test_an_answer_that_fails_is_in_the_log(self):
        self.serve()
        with mock.patch.object(hub.Handler, "_host_ok", side_effect=RuntimeError("made up")), self.assertRaises(http.client.HTTPException):
            self.ask("/api/hello")
        end = time.time() + 5
        while "made up" not in self.log() and time.time() < end:
            time.sleep(0.02)
        self.assertIn("an answer failed", self.log())


class Enter(Project):
    def test_what_was_sent_is_read_before_the_answer(self):
        """Windows cuts a connection that is closed with something unread, and the answer is lost with it."""
        self.serve()
        with socket.create_connection(("127.0.0.1", self.port), timeout=20) as s:
            s.sendall(b"POST /api/enter HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nContent-Length: 2\r\n\r\n" % self.port)
            self.assertEqual(select.select([s], [], [], 0.5)[0], [], "answered before the body was there")
            s.sendall(b"{}")
            self.assertIn(b" 200 ", s.recv(200))


class Exports(Project):
    def setUp(self):
        super().setUp()
        self.out = self.root / "output" / "one"
        self.out.mkdir(parents=True)

    def scan(self):
        return hub.scan(self.root, [])

    def export(self):
        from PIL import Image
        Image.new("RGBA", (8, 8), (9, 9, 9, 255)).save(self.out / "a.webp", save_all=True, duration=80, lossless=True,
                                                       append_images=[Image.new("RGBA", (8, 8), (200, 9, 9, 255))])

    def test_a_torn_picture_is_named(self):
        (self.out / "torn.webp").write_bytes(b"RIFF\x10\0\0\0WEBPVP8 ")
        self.assertIn("one/torn", self.scan()["broken"])
        self.assertIn("torn.webp", self.log())

    def test_a_video_that_cannot_be_read_is_named_and_asked_again(self):
        self.export()
        (self.out / "parts").mkdir()
        (self.out / "parts" / "film.mp4").write_bytes(b"no film")
        slow = subprocess.TimeoutExpired("ffprobe", 20)
        with mock.patch("shutil.which", return_value="ffprobe"), mock.patch.object(hub.subprocess, "run", side_effect=slow) as run:
            first = self.scan()["broken"]
            asked = run.call_count
            self.scan()
            self.assertGreater(run.call_count, asked)
        self.assertIn("one/parts/film", first)
        self.assertIn("film.mp4", self.log())

    def test_a_damaged_sheet_is_named(self):
        self.export()
        self.assertEqual(self.scan()["broken"], [])
        for text in ("{", '{"frames": -3}'):
            (self.out / "a_sheet.json").write_text(text, encoding="utf-8")
            self.assertIn("one/a_sheet.json", self.scan()["broken"])

    def test_a_damaged_sheet_leaves_the_size(self):
        self.export()
        size = lambda: [(a["w"], a["h"]) for a in self.scan()["animations"]]
        self.assertEqual(size(), [(8, 8)])
        (self.out / "a_sheet.json").write_text("{", encoding="utf-8")
        self.assertEqual(size(), [(8, 8)])

    def test_a_file_that_cannot_be_read_is_named_and_left_out_alone(self):
        self.export()
        src, refs = self.root / "source", self.root / "refs"
        bad = [self.out / "held.webp", src / "held.png", refs / "held.png"]
        for p in (*bad, src / "good.png"):
            p.parent.mkdir(exist_ok=True)
            p.write_bytes((self.out / "a.webp").read_bytes())
        (self.root / "prompts").mkdir()
        (self.root / "prompts" / "p.md").write_text(
            "## 1. One\n**Attach:** `refs/held.png`\n**Save as:** `held.png`, `good.png`\n\n```\nx\n```\n", encoding="utf-8")
        ls, stat = hub._ls, Path.stat

        def refuse(p, **k):
            if p.name in ("held.webp", "held.png"):
                raise PermissionError(13, "refused", str(p))
            return stat(p, **k)
        with mock.patch.object(hub, "_ls", lambda d: [Unread(e) if e.name.startswith("held.") else e for e in ls(d)]), \
                mock.patch.object(Path, "stat", refuse):
            s = self.scan()
        self.assertEqual([a["name"] for a in s["animations"]], ["a"])
        r = s["groups"][0]["requests"][0]
        self.assertEqual(([x["ok"] for x in r["attach"]], [x["state"] for x in r["results"]]), ([False], ["missing", "saved"]))
        self.assertIn("notes", s.get("more", {}))
        for p in bad:
            self.assertIn(p.relative_to(self.root).as_posix(), self.said())
            self.assertIn(p.relative_to(self.root).as_posix(), self.log())

    def test_a_folder_that_cannot_be_read_is_said(self):
        real = os.scandir

        def refuse(p="."):
            if Path(p).name == "one":
                raise PermissionError(13, "refused", str(p))
            return real(p)
        with mock.patch.object(hub.os, "scandir", refuse):
            self.scan()
        self.assertIn("Folders that can't be read", self.said())
        self.assertIn("one", self.said())


class Versions(Project):
    def test_every_file_the_app_needs_is_saved_with_a_version(self):
        files = pv.app_files(CODE)
        self.assertTrue(files)
        for n in files:
            if not n.endswith((".py", ".pyw")):
                continue
            here, text = (CODE / n).parent, (CODE / n).read_text(encoding="utf-8")
            wanted = set()
            for names in re.findall(r"(?m)^\s*from \. import ([\w, ]+)", text):
                wanted |= {here / (x.strip() + ".py") for x in names.split(",")}
            wanted |= {here / (x + ".py") for x in re.findall(r"(?m)^\s*from \.(\w+) import", text)}
            for p in wanted:
                if p.is_file():
                    self.assertIn(p.relative_to(CODE).as_posix(), files, f"asked for by {n}")

    def test_a_version_without_a_part_its_window_needs_is_refused(self):
        win = "tools/pipeline/easelwin/"
        files = [win + "shellwin.py", win + "suitewin.py"]
        (self.root / win).mkdir(parents=True)

        def write(text, asks):
            (self.root / files[0]).write_text(text, encoding="utf-8")
            (self.root / files[1]).write_text(f"from . import {asks}\n# {text}", encoding="utf-8")
        write("whole", "shellwin")
        whole = pv.save(self.root, files, good=True)["id"]
        write("lacks a part", "shellwin, suiteparts")
        lacks = pv.save(self.root, files, good=True)["id"]
        write("now", "suiteparts")
        (self.root / win / "suiteparts.py").write_text("now", encoding="utf-8")
        have = lambda: {p.relative_to(self.root).as_posix(): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        was = have()
        with self.assertRaises(ValueError) as e:
            pv.restore(self.root, lacks)
        self.assertIn("suiteparts.py", str(e.exception))
        self.assertIn("can't be put back", str(e.exception))
        self.assertEqual(have(), was)
        self.assertEqual(pv.restore(self.root)["restored"]["id"], whole)     # without an id: the newest that can be put back
        self.assertEqual((self.root / files[0]).read_text(encoding="utf-8"), "whole")

    def test_a_damaged_version_is_said(self):
        d = pv.vdir(self.root) / "20260101-101010-abcdef01"
        d.mkdir(parents=True)
        (d / "meta.json").write_text("{", encoding="utf-8")
        with mock.patch.dict(hub.VER, {"on": True}):
            hub.scan(self.root, [])
        self.assertIn(d.name, self.said())
        self.assertIn(d.name, self.log())

    def test_a_beta_that_cannot_lock_does_not_start(self):
        b = self.root / "beta"
        (b / pv.BETA_LOCK).mkdir(parents=True)       # can be neither opened nor made
        with self.assertRaises(OSError):
            pv.hold(b)

    def test_a_second_beta_is_refused(self):
        b = self.root / "beta"
        b.mkdir()
        was = len(pv._HELD)
        try:
            self.assertTrue(pv.hold(b))
            self.assertFalse(pv.hold(b))
            self.assertTrue(pv.running(b))
        finally:
            for f in pv._HELD[was:]:
                f.close()
            del pv._HELD[was:]

    def test_a_failed_backup_is_said(self):
        logged = []
        with mock.patch.object(pv, "backup", side_effect=OSError("disk full")):
            pv.backup_async(self.root, log=logged.append, tell=hub.tell).join(10)
        self.assertIn("disk full", str(logged))
        self.assertIn("backup failed", self.said())


class Backup(Project):
    """The daily backup with a folder of which only the scripts and notes go in (BACKUP_TEXT)."""
    LEFT = {"tools/lab/scratch": [".py", ".md"]}

    def setUp(self):
        super().setUp()
        for n, size in (("source/a.png", 4000), ("tools/b.py", 20), ("tools/lab/keep.png", 300),
                        ("tools/lab/scratch/wave/f.png", 90000), ("tools/lab/scratch/wave/cut.PY", 30),
                        ("tools/lab/scratch/RESULT.md", 40), ("tools/lab/scratch-2/g.png", 500)):
            p = self.root / n
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(os.urandom(size))

    def daily(self, **more):
        return pv.backup(self.root, ("source", "tools"), **more)

    def test_what_is_in_it_comes_back_byte_for_byte(self):
        made = self.daily(text=self.LEFT)
        back = self.root / "back"
        with zipfile.ZipFile(made["made"]) as z:
            self.assertIsNone(z.testzip())
            z.extractall(back)
        got = {p.relative_to(back).as_posix() for p in back.rglob("*") if p.is_file()}
        self.assertEqual(got & {"tools/lab/scratch/wave/f.png"}, set())
        self.assertLessEqual({"source/a.png", "tools/b.py", "tools/lab/keep.png", "tools/lab/scratch/wave/cut.PY",
                              "tools/lab/scratch/RESULT.md", "tools/lab/scratch-2/g.png"}, got)
        for n in got:
            self.assertEqual((back / n).read_bytes(), (self.root / n).read_bytes(), n)

    def old_ones(self):
        """20 earlier daily backups; the newest holds the whole folder, as they did before."""
        d = pv.bdir(self.root)
        whole = Path(self.daily(text={})["made"])
        for i in range(1, 20):
            zipfile.ZipFile(d / f"project-2026-01-{i:02d}.zip", "w").close()
        whole.rename(d / "project-2026-01-20.zip")
        return d

    def test_leaving_a_folder_out_is_not_taken_for_a_loss(self):
        d = self.old_ones()
        made = self.daily(text=self.LEFT)
        self.assertEqual(made["note"], "")
        self.assertEqual(len(made["removed"]), 21 - pv.KEEP_BACKUPS)
        self.assertEqual(len(list(d.glob("*.zip"))), pv.KEEP_BACKUPS)

    def test_a_real_loss_still_stops_the_clearing(self):
        d = self.old_ones()
        (self.root / "source" / "a.png").unlink()
        made = self.daily(text=self.LEFT)
        self.assertIn("much smaller", made["note"])
        self.assertEqual((made["removed"], len(list(d.glob("*.zip")))), ([], 21))


class Launcher(Project):
    """PixelArtHub.pyw on a made-up folder with a stand-in for the hub; the message box is recorded, never shown."""
    RUN = ("import ctypes,runpy,sys\nbox=lambda *a:print('BOX',a[1].value.replace('\\n',' '))\n"
           "ctypes.windll.user32.MessageBoxW=box\nsys.argv=[sys.argv[1]]\nrunpy.run_path(sys.argv[0],run_name='__main__')")

    def start(self, folder, hub_text):
        pipe = folder / "tools" / "pipeline"
        pipe.mkdir(parents=True, exist_ok=True)
        (folder / "PixelArtHub.pyw").write_bytes((CODE / "PixelArtHub.pyw").read_bytes())
        (pipe / "pixelhub.py").write_text(hub_text, encoding="utf-8")
        env = {k: v for k, v in os.environ.items() if not k.startswith("PIXELHUB_")}
        r = subprocess.run([sys.executable, "-B", "-c", self.RUN, str(folder / "PixelArtHub.pyw")], env=env, capture_output=True,
                           text=True, timeout=60)
        return r.stdout + r.stderr

    def test_a_damaged_beta_never_starts_as_the_app(self):
        beta = self.root / "beta"
        beta.mkdir()
        for text in ("{", "[]"):
            (beta / "beta-build.json").write_text(text, encoding="utf-8")
            out = self.start(beta, "print('STARTED', __file__)")
            self.assertNotIn("STARTED", out)
            self.assertIn("The beta build is damaged", out)
            self.assertIn("beta-build.json is damaged", self.log())

    def test_when_the_log_takes_nothing_the_box_says_what_is_wrong(self):
        d = self.root / "nolog"
        (d / ".pixelhub" / "app.log").mkdir(parents=True)
        out = self.start(d, "raise ValueError('made-up fault')")
        self.assertIn("BOX Easel could not start.", out)
        self.assertIn("made-up fault", out.split("BOX", 1)[1])

    def test_a_version_without_the_kits_parts_is_passed_over(self):
        for k, parts in (("20260101-101010-abcdef01", True), ("20260102-101010-abcdef02", False)):
            d = pv.vdir(self.root) / k
            w = d / "tools" / "pipeline" / "easelwin"
            w.mkdir(parents=True)
            (w / "suitewin.py").write_text("from . import suiteparts", encoding="utf-8")
            (w / "shellwin.py").write_text("", encoding="utf-8")
            if parts:
                (w / "suiteparts.py").write_text("", encoding="utf-8")
            (d / "PixelArtHub.pyw").write_text("", encoding="utf-8")
            (d / "meta.json").write_text(json.dumps({"id": k, "good": True, "runnable": True, "files": [
                "PixelArtHub.pyw", "tools/pipeline/easelwin/shellwin.py"]}), encoding="utf-8")
        (pv.vdir(self.root) / "20260103-101010-abcdef03").mkdir()
        (pv.vdir(self.root) / "20260103-101010-abcdef03" / "meta.json").write_text("{", encoding="utf-8")
        self.start(self.root, "raise RuntimeError('made up')")
        self.assertIn("starting the earlier version 20260101-101010-abcdef01", self.log())
        self.assertIn("version 20260103-101010-abcdef03 can't be used", self.log())


class Window(Project):
    def test_a_second_damaged_file_does_not_replace_the_first(self):
        from easelwin.window import App
        app, said = object.__new__(App), []
        app.data, app._log = self.data, said.append
        with mock.patch("easelwin.window.time.sleep"):
            for text in ("{1", "{2"):
                (self.data / "page.json").write_text(text, encoding="utf-8")
                self.assertEqual(app._read("page.json"), {})
        self.assertEqual(sorted(p.read_text(encoding="utf-8") for p in self.data.glob("page.json.damaged*")), ["{1", "{2"])
        self.assertEqual(len(said), 2)

    def test_a_choice_that_was_not_saved_is_not_called_saved(self):
        from easelwin.window import App
        said, d = [], self.root / "local"
        d.mkdir()
        app = App(d, said.append, theme="dark", hidden=True)
        (d / App.LOOK).mkdir()                                       # can't be written or replaced
        with mock.patch("easelwin.window.time.sleep"):
            self.assertIs(app._write(App.LOOK, {"theme": "light"}), False)
            self.assertIs(app.look_save(theme="light"), False)
        self.assertTrue(any("not saved" in s for s in said), said)


class OldVersions(Project):
    """fingerprint() reads the folders of old versions again only every 5 to 14 seconds; everything else each time."""
    def test_what_is_seen_at_once_and_what_a_little_later(self):
        d = self.root / "output" / "wave"
        old = d / "prev1"
        (old / "parts").mkdir(parents=True)
        (d / "parts").mkdir()
        now = [1000.0]

        def sig():
            return hub.fingerprint(self.root, [])

        def changed(file, data=b"x"):
            before = sig()
            file.parent.mkdir(exist_ok=True)
            file.write_bytes(data)
            return sig() != before
        with mock.patch.object(hub.time, "monotonic", lambda: now[0]), mock.patch.dict(hub._OLD, clear=True):
            for f in (d / "wave.gif", old / "wave.gif", old / "parts" / "arm.webp"):
                f.write_bytes(b"first")
            first = sig()
            self.assertEqual([sig(), sig()], [first, first])
            self.assertTrue(changed(d / "wave.gif", b"a new render"))
            self.assertTrue(changed(d / "parts" / "arm.webp"))
            self.assertTrue(changed(d / "prev2" / "wave.gif"), "a new old version")
            for f in (old / "wave.gif", old / "parts" / "arm.webp"):
                was = sig()
                self.assertFalse(changed(f, b"changed by hand"))
                now[0] += 15
                seen = sig()
                self.assertNotEqual(seen, was, "seen within 14 seconds")
                f.write_bytes(b"and once more")
                self.assertNotEqual(sig(), seen, "until a look finds nothing new it is read each time")
                self.assertEqual(sig(), sig())
            was = sig()
            for f in (old / "parts" / "arm.webp", old / "wave.gif"):
                f.unlink()
            (old / "parts").rmdir()
            old.rmdir()
            self.assertNotEqual(sig(), was, "a removed old version")


class SelfTest(Project):
    def test_its_copy_of_the_project_goes_also_when_no_window_opens(self):
        tmp = self.root / "temp"
        tmp.mkdir()
        run = ("import sys;sys.path.insert(0,sys.argv[1]);import pixelhub as h\n"
               "def no(*a):\n raise RuntimeError('no window here')\n"
               "h.run_window=no;h.main([sys.argv[2],'--selftest','window','--port','9561'])")
        r = subprocess.run([sys.executable, "-B", "-c", run, str(HERE), str(self.root)], capture_output=True, text=True, timeout=60,
                           env={**os.environ, "TEMP": str(tmp), "TMP": str(tmp), "LOCALAPPDATA": str(tmp / "local")})
        self.assertIn("no window here", r.stderr)
        self.assertEqual(list(tmp.glob("arthub-motion-*")), [])


class Log(Project):
    def test_a_log_that_cannot_be_written_goes_to_the_error_stream(self):
        (self.data / "app.log").mkdir()
        with redirect_stderr(io.StringIO()) as err:
            hub.log(self.root, "made up")
        self.assertIn("made up", err.getvalue())


if __name__ == "__main__":
    unittest.main()
