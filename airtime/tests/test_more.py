"""What the reader adds beyond videos and results, on a temporary copy. The real folder is only read.
Run: python -B tests/test_more.py"""
import csv
import ctypes
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from ctypes import wintypes as W
from datetime import datetime
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import sandbox  # noqa: E402
from app import savedialog, settings, window  # noqa: E402
from app.shellwin import ShellError  # noqa: E402
from app.suiteparts import Parts  # noqa: E402
from app.window import Api, Shell  # noqa: E402
from test_core import Base, tree  # noqa: E402

KEYS = ("public_read", "hold", "gpu", "health", "posting", "live", "replies", "going_on")
WATCHED = ("posting/ledger.jsonl", "comments/store.json", "feedback/hold.json", "feedback/usage.json", "attention/state.json")


def real_marks():
    return {n: hashlib.sha256((sandbox.REAL / "analytics" / n).read_bytes()).hexdigest() for n in WATCHED if (sandbox.REAL / "analytics" / n).is_file()}


class Summary(unittest.TestCase):
    def test_a_folder_left_behind_shows_in_a_green_run(self):
        """tests/run.py and tests/all.sh themselves, with stand-ins for the checks."""
        d = Path(tempfile.mkdtemp(prefix="airtime-"))
        self.addCleanup(shutil.rmtree, d)
        for n in ("run.py", "all.sh"):
            shutil.copy2(HERE / n, d)
        line, tests = "left behind, a file in it is still held: X:/", "".join(f"    def test_{i}(self): pass\n" for i in range(4))
        for f, names in (("core", ("Second", "Truth")), ("page", ("Drafts",)), ("more", ())):
            (d / f"test_{f}.py").write_text("import sys, unittest\n" + "".join(f"class {n}(unittest.TestCase):\n{tests}" for n in names)
                                            + f"if __name__ == '__main__':\n    sys.stderr.write('...{line}{f}\\nRan 1 test\\n')\n", encoding="utf-8")
        for w in ("close", "check", "screens", "kit"):
            (d / f"window_{w}.py").write_text(f"print('ok    a check\\n{line}{w}')\n", encoding="utf-8")
        r = subprocess.run([shutil.which("sh") or r"C:\Program Files\Git\bin\sh.exe", (d / "all.sh").as_posix()], capture_output=True, text=True, timeout=120, creationflags=0x08000000)
        self.assertEqual((r.returncode, r.stdout.count("FAILED")), (0, 0), r.stdout + r.stderr)
        self.assertEqual({x.rsplit("/", 1)[1] for x in r.stdout.splitlines() if x.startswith(line)}, {"core", "page", "more", "close", "check", "screens", "kit"}, r.stdout)


class More(Base):
    def data(self):
        r = self.b.load()
        self.assertTrue(r["ok"], self.log)
        return r["data"]

    def spoil(self, name, text):
        p = self.root / name
        old = p.read_bytes() if p.is_file() else None

        def back():
            p.write_bytes(old) if old is not None else p.unlink(missing_ok=True)
        self.addCleanup(back)
        if text is None:
            p.unlink(missing_ok=True)
        else:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding="utf-8")

    def test_all_there(self):
        before, marks = tree(self.root), real_marks()
        d = self.data()
        self.assertEqual((d["refused"], d["problems"]), ([], []))
        for k in KEYS:
            self.assertTrue(d[k], k)
        self.assertEqual(tree(self.root), before)
        self.assertEqual(real_marks(), marks)

    def test_values(self):
        d, a = self.data(), self.root / "analytics"
        self.assertEqual(d["hold"], json.loads((a / "feedback" / "hold.json").read_text(encoding="utf-8")))
        self.assertEqual(d["public_read"]["at"], json.loads((a / "public-stats.json").read_text(encoding="utf-8")).get("at"))
        want = json.loads((a / "posting.json").read_text(encoding="utf-8"))
        for b, x in d["posting"]["brands"].items():
            for p, y in x["platforms"].items():
                self.assertFalse(y["live"], (b, p))
                self.assertIsNone(y["connected"], "a sign-in is never claimed either way")
        self.assertIsNone(d["posting"]["task_installed"])
        self.assertEqual(bool(d["posting"]["posting"]["paused"]), bool(want.get("paused")))
        last = [json.loads(x) for x in (a / "posting" / "ledger.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]
        self.assertIn(d["posting"]["recent"][0]["at"], [x.get("at") for x in last])
        self.assertTrue(all(p["signed_in"] is None for p in d["gpu"]["providers"]))
        led = json.loads((sandbox.REAL / "tools" / "gpu" / "usage.json").read_text(encoding="utf-8"))["runs"]
        done = [r for r in led if not r.get("pending")]
        self.assertEqual([r["at"] for r in d["gpu"]["recent"]], [r["at"] for r in done[::-1][:12]])
        self.assertEqual(sum(p["pending"] for p in d["gpu"]["providers"]), len(led) - len(done))
        self.assertEqual({k for r in d["gpu"]["recent"] for k in r}, {"provider", "kind", "at", "seconds", "ok"})
        ups = [u for v in d["videos"] if v["music"] for u in v["music"]["uploads"].values()]
        self.assertTrue(ups)
        for u in ups:
            self.assertEqual(set(u), {"state", "at"})
            self.assertIn(u["state"], ("posted", "scheduled", "needs_app", "none"))
        with open(a / "accounts.csv", encoding="utf-8-sig", newline="") as f:
            self.assertGreater(len(list(csv.DictReader(f))), 0)
        self.assertTrue(any("paused" in i["title"].lower() for i in d["going_on"]["items"]))

    def test_the_tags_of_each_video(self):
        with_tags = 0
        for v in self.data()["videos"]:
            ep = json.loads((self.root / "saves" / "other" / v["id"] / "episode.json").read_text(encoding="utf-8")) if (
                self.root / "saves" / "other" / v["id"] / "episode.json").is_file() else {}
            for k, x in (ep.get("features") or {}).items():
                self.assertEqual(v["features"][k], x, (v["id"], k))
                with_tags += 1
        self.assertGreater(with_tags, 20)

    def test_nothing_secret_in_it(self):
        text = json.dumps(self.data())
        self.assertIsNone(re.search(r"(access_token|refresh_token|client_secret|api_key|Bearer )", text))
        self.assertNotIn(str(self.root).replace("\\", "\\\\"), json.dumps([v["music"] for v in self.data()["videos"]]))

    def test_replies(self):
        r = self.data()["replies"]
        self.assertIsInstance(r["queue"], list)
        self.assertTrue(r["send"], "one switch per platform")
        self.assertFalse(any(r["send"].values()), "sending is off for every platform")

    def test_two_readings_of_the_same_files_differ_only_in_their_stamps(self):
        """app.js leaves the page alone when nothing is new. What it skips there has to be all that differs."""
        js = (HERE.parent / "app" / "page" / "app.js").read_text(encoding="utf-8")
        stamps = re.findall(r"\['(\w+)', '(\w+)'\]", re.search(r"const STAMPS = (.*);", js)[1])
        self.assertEqual(len(stamps), 4)
        a = self.data()
        time.sleep(1.2)
        b = self.data()
        for d in (a, b):
            for k in ("read_at", "took"):
                d.pop(k)
            for k, t in stamps:
                self.assertIn(t, d[k])
                d[k].pop(t)
        self.assertEqual(a, b)

    def test_old_sessions_are_left_out_and_kept_on_disk(self):
        d = self.root / "analytics" / "feedback" / "live"
        d.mkdir(parents=True, exist_ok=True)
        self.addCleanup(shutil.rmtree, d)
        for name, age in (("new", 3600), ("old", 9 * 3600)):
            at = datetime.fromtimestamp(time.time() - age).astimezone().isoformat(timespec="seconds")
            (d / f"{name}.json").write_text(json.dumps({"kind": "video", "key": name, "at": at, "started": at, "state": "idle"}), encoding="utf-8")
        self.assertEqual([s["key"] for s in self.data()["live"]["sessions"]], ["new"])
        self.assertEqual(len(list(d.glob("*.json"))), 2, "nothing is deleted from here")

    def test_a_new_pause_note_is_shown(self):
        self.spoil("analytics/feedback/hold.json", json.dumps({"note": "a test note", "at": "2026-12-24T10:00:00-05:00"}))
        self.assertEqual(self.data()["hold"]["note"], "a test note")

    def test_damaged_and_missing(self):
        # one source at a time: its own part says so, everything else stays, and nothing is opened that isn't allowed
        for name, key in (("analytics/feedback/hold.json", "hold"), ("analytics/public-stats.json", "public_read")):
            for text in ("{oops", None):
                with self.subTest(name=name, text=text):
                    self.spoil(name, text)
                    d = self.data()
                    self.assertEqual(d["refused"], [])
                    self.assertGreater(len(d["videos"]), 20)
                    if text:
                        self.assertIsNone(d[key])
                        self.assertTrue(d["problems"], name)
                    self.doCleanups()

    def test_everything_new_damaged(self):
        for n in ("comments/store.json", "attention/state.json", "feedback/usage.json", "posting/runs.jsonl", "trends/live.json",
                  "trends/reference-sounds.json", "feedback/hold.json", "public-stats.json", "voice-test.json"):
            self.spoil("analytics/" + n, "\x00{oops")
        for n in sandbox.BESIDE:
            self.spoil(n, "\x00oops")
        d = self.data()
        self.assertEqual(d["refused"], [])
        self.assertGreater(len(d["videos"]), 20)
        self.assertTrue(d["schedule"])

    def test_everything_new_missing(self):
        for n in ("comments/store.json", "attention/state.json", "feedback/usage.json", "posting/runs.jsonl", "trends/live.json",
                  "trends/reference-sounds.json", "feedback/hold.json", "public-stats.json"):
            self.spoil("analytics/" + n, None)
        for n in sandbox.BESIDE:
            self.spoil(n, None)
        d = self.data()
        self.assertEqual(d["refused"], [])
        self.assertGreater(len(d["videos"]), 20)
        self.assertIsNone(d["hold"])


class Page(unittest.TestCase):
    """What the page may ask of the window for the new screens."""

    def setUp(self):
        self.dir = Path(sandbox.tempfile.mkdtemp(prefix="airtime-w-"))
        self.addCleanup(sandbox.shutil.rmtree, self.dir, True)
        self.s = Shell(self.dir / "data", hidden=True, content=self.dir)
        self.api = Api(self.s)

    def test_messages(self):
        for name, args in (("app_view", ["brand1", "tiktok", "30", "pct"]), ("app_view", ["all", "all", "all", "views"]), ("save_table", ["new-views", "a,b\r\n"])):
            self.assertTrue(self.s.allowed(name, args), (name, args))
        for name, args in (("app_view", ["myths", "tiktok", "30", "views"]), ("app_view", ["all", "x", "30", "views"]), ("app_view", ["all", "all", 30, "views"]), ("app_view", ["all", "all", "30"]),
                           ("app_view", ["all", "all", "30", "likes"]), ("app_view", ["all", "all", "30", None]), ("app_view", ["all", "all", "30", "views", "views"]),
                           ("app_view", [["all"], "all", "all", "views"]), ("save_table", ["../x", "a"]), ("save_table", ["a.exe", "a"]), ("save_table", ["a", ""]),
                           ("save_table", ["a", "x" * 400_001]), ("save_table", ["a", None]), ("save_table", ["a"])):
            self.assertFalse(self.s.allowed(name, args), (name, str(args)[:60]))
        self.assertTrue(self.s.allowed("save_table", ["a", "x" * 300_000]))
        self.assertFalse(self.s.allowed("win_theme", ["x" * 20_000]))

    def test_saves_keep_their_order(self):
        names = {n for n in dir(Api) if not n.startswith("_")}
        self.assertLessEqual(window.SAVES, names)
        for n in ("app_view", "app_unsaved", "app_note", "decide_ask", "decide_cancel", "decide_do"):
            self.assertTrue(self.s.in_order(n, []), n)
        for n in ("app_load", "app_thumbs", "save_table", "show_file", "open_post"):  # these wait, and hold up nobody
            self.assertFalse(self.s.in_order(n, []), n)

    def test_a_locked_file_is_not_an_empty_one(self):
        """settings.json is there and can't be read just now: nothing is saved over it, and the page is told."""
        f, kept = self.dir / "data" / "settings.json", {"theme": "light", "reduce_motion": True, "view": {"brand": "brand2"}}
        f.write_text(json.dumps(kept), encoding="utf-8")
        k = ctypes.WinDLL("kernel32")
        k.CreateFileW.restype, k.CreateFileW.argtypes = W.HANDLE, [W.LPCWSTR, W.DWORD, W.DWORD, ctypes.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
        k.CloseHandle.argtypes = [W.HANDLE]
        h = k.CreateFileW(str(f), 0x80000000, 0, None, 3, 0, None)  # shared with nobody
        try:
            with self.assertRaises(OSError):
                self.s._read("settings.json")
            self.assertEqual(self.api.app_view("brand1", "tiktok", "30", "pct"), {"ok": False})
            self.assertFalse(self.s.look_save(theme="dark"))
            self.assertEqual(self.s.view()["brand"], "all")
        finally:
            k.CloseHandle(h)
        self.assertEqual(json.loads(f.read_text(encoding="utf-8")), kept)
        self.assertEqual(self.api.app_view("brand1", "tiktok", "30", "pct"), {"ok": True})
        self.assertEqual(json.loads(f.read_text(encoding="utf-8")), {**kept, "view": {"brand": "brand1", "platform": "tiktok", "range": "30", "metric": "pct"}})

    def test_opens_where_he_left(self):
        start, f = {"screen": "today", "calendar": "week"}, self.dir / "data" / "left.json"
        self.assertEqual(self.s.info()["left"], start)
        parts = Parts(self.s, None, "")
        for name, value in (("screen", "drafts"), ("calendar", "month")):
            self.assertTrue(parts.allowed("win_keep", [name, value]))
            self.assertTrue(parts.win_keep(name, value)["ok"])
        self.assertEqual(Shell(self.dir / "data", hidden=True, content=self.dir).info()["left"], {"screen": "drafts", "calendar": "month"})
        for odd in (["screen", "home"], ["calendar", "year"], ["brand", "all"], ["screen", ["drafts"]], ["screen"]):
            self.assertFalse(parts.allowed("win_keep", odd), odd)
        for text, want in (('{"screen": "home", "calendar": "day"}', {"screen": "today", "calendar": "day"}), ('{"screen": ["drafts"], "calendar": 5}', start), ('{"scr', start), ("[]", start)):
            f.write_text(text, encoding="utf-8")
            self.assertEqual(self.s.left(), want, text)
        tabs = re.search(r"const TABS = (.*)", (window.PAGE / "app.js").read_text(encoding="utf-8")).group(1)
        self.assertEqual(tuple(re.findall(r"\['(\w+)', '", tabs)), window.SCREENS, "the page's tabs and the ones that may be kept")

    def test_the_kits_choices_and_ours_dont_undo_each_other(self):
        """The text size and the brand live in one file and are saved by different threads."""
        parts, slow = Parts(self.s, None, ""), self.s._read

        def read(name):
            d = slow(name)
            time.sleep(0.02)
            return d
        with mock.patch.object(self.s, "_read", read):
            for i in range(5):
                both = [threading.Thread(target=lambda: self.api.app_view("brand1", "tiktok", ("7", "30")[i % 2], "pct")), threading.Thread(target=lambda: parts._save(text_size=100 + 10 * i))]
                for t in both:
                    t.start()
                for t in both:
                    t.join()
                d = json.loads((self.dir / "data" / "settings.json").read_text(encoding="utf-8"))
                self.assertEqual((d["text_size"], d["view"]["range"]), (100 + 10 * i, ("7", "30")[i % 2]))

    def test_a_damaged_file_is_kept(self):
        f = self.dir / "data" / "settings.json"
        f.write_text('{"theme": "li', encoding="utf-8")
        self.api.app_view("brand1", "tiktok", "30", "pct")
        self.assertEqual((self.dir / "data" / "settings.json.damaged").read_text(encoding="utf-8"), '{"theme": "li')
        self.assertEqual(self.s.view()["brand"], "brand1")

    def test_a_note_is_kept_until_it_is_saved(self):
        f, A, B = self.dir / "data" / "notes.json", "2026-10-29_brand1_v04_first-video", "2026-10-29_brand1_v05_second-video"
        on_disk = lambda: json.loads(f.read_text(encoding="utf-8")) if f.exists() else None
        self.assertEqual((self.s.notes(), on_disk()), ({}, None))
        self.assertEqual(self.api.app_note(A, "too fast\n\u00e9"), {"ok": True})
        self.api.app_note(B, "b")
        self.assertEqual(on_disk(), {A: "too fast\n\u00e9", B: "b"})
        self.assertEqual(self.s.info()["notes"], on_disk())
        self.api.app_note(B, "  \n")
        self.assertEqual(on_disk(), {A: "too fast\n\u00e9"})
        self.api.app_note(A, "")
        self.assertFalse(f.exists(), "nothing left: no file")
        self.assertEqual(self.api.app_note(A, ""), {"ok": True})
        # what isn't a note of ours is not offered
        f.write_text(json.dumps({"../x": "a", A: 5, B: "ok", "2026-10-29_brand1_v06_third-video": "x" * 2001}), encoding="utf-8")
        self.assertEqual(self.s.notes(), {B: "ok"})
        # another program holds the file: nothing is written over it
        real, self.s._read = self.s._read, lambda n: (_ for _ in ()).throw(PermissionError("held"))
        was = f.read_bytes()
        self.assertEqual((self.api.app_note(A, "new"), self.s.notes(), f.read_bytes()), ({"ok": False}, {}, was))
        self.s._read = real
        f.write_text('{"a": "b', encoding="utf-8")
        self.assertEqual(self.s.notes(), {})
        self.assertEqual((self.dir / "data" / "notes.json.damaged").read_text(encoding="utf-8"), '{"a": "b')

    def test_a_saved_decision_takes_its_note_along(self):
        A, B = "2026-10-29_brand1_v04_first-video", "2026-10-29_brand1_v05_second-video"
        for answer, left in (({"ok": False, "error": "x"}, {A: "a", B: "b"}), ({"ok": True, "decision": "approve", "video_id": A}, {A: "a", B: "b"}), ({"ok": True, "decision": "changes", "video_id": A}, {B: "b"}), ({"ok": True, "decision": "reject", "video_id": B}, {A: "a"})):
            self.api.app_note(A, "a")
            self.api.app_note(B, "b")
            self.s.bridge.commit = lambda token: answer
            self.assertEqual((self.api.decide_do("x" * 32), self.s.notes()), (answer, left))

    def test_closing_without_saving_drops_the_note(self):
        A, B = "2026-10-29_brand1_v04_first-video", "2026-10-29_brand1_v05_second-video"
        for answers in (["asked"], ["free"], [99, 99]):  # asked and not answered, nothing new, no answer at all
            self.api.app_note(A, "a")
            self.closing(answers, True)
            self.assertEqual(self.s.notes(), {A: "a"}, answers)
        self.api.app_note(B, "from last time")
        self.assertEqual(self.closing([{"drop": [A]}], False)[0], True)
        self.assertEqual(self.s.notes(), {B: "from last time"})
        self.assertEqual((self.api.app_note(A, "a late one"), self.s.notes()), ({"ok": False}, {B: "from last time"}))

    def closing(self, answers, unsaved, here=True):
        """on_close with a page that answers like this: a text, seconds it stays silent for (99: for good), or an error."""
        asked = []

        class Page:
            gone = threading.Event()

            def js(_, code, timeout):
                asked.append((code, timeout))
                a = answers[min(len(asked), len(answers)) - 1]
                if isinstance(a, Exception):
                    raise a
                if a == 99:
                    raise ShellError("The window did not answer (js).")
                return a

            def do(_, *a):
                return {}

            def post(_, *a, **k):
                return True
        self.s.shell, self.s.unsaved = Page(), unsaved
        (self.s.here.set if here else self.s.here.clear)()
        self.s.bridge.halted = False
        f = self.dir / "data" / "app.log"
        f.unlink(missing_ok=True)
        try:
            out = self.s.on_close()
        except ShellError:
            out = "error"
        return out, [t for _, t in asked], f.read_text(encoding="utf-8") if f.exists() else ""

    def test_closing_asks_the_page(self):
        whole = window.ANSWER_S
        self.assertEqual(self.closing(["asked"], True)[:2], (False, [window.FREE_S]))
        self.assertFalse(self.s.bridge.halted, "a window that stays goes on reading")
        self.assertEqual(self.closing(["asked"], False)[0], False, "a note typed this moment: the page knows it first")
        self.assertEqual(self.closing(["free"], True), (True, [window.FREE_S], ""))
        self.assertTrue(self.s.bridge.halted)
        out, times, log = self.closing([99, 99], True)
        self.assertEqual((out, sum(times)), (True, whole))
        self.assertIn("closed without asking about the unsaved note: the page did not answer", log)
        self.assertEqual(self.closing([99, "asked"], True)[0], False, "a slow page still gets to ask")
        self.assertEqual(self.closing([99], False)[:2], (True, [window.FREE_S]))
        self.assertEqual(self.closing([ShellError("Script failed")], True)[0], "error", "then the kit asks the owner")
        self.assertEqual(self.closing([ShellError("Script failed")], False)[0], True)
        self.assertEqual(self.closing(["asked"], True, here=False), (True, [], ""))

    def test_a_post_opens_in_the_browser_after_a_click_only(self):
        got, real = [], self.s.open_link
        self.s.open_link = lambda m: (got.append(m), real(m))[1]
        self.s.bridge.data = {"schedule": [{"video_id": "2026-10-31_brand2_v05_fourth-video", "platform": "youtube", "url": "https://youtu.be/AAAAAAAAAAA"}]}
        self.assertEqual(self.api.open_post("2026-10-31_brand2_v05_fourth-video", "youtube"), {"ok": True})
        self.assertEqual(self.api.open_post("2026-10-31_brand2_v05_fourth-video", "tiktok"), {"ok": False})
        self.assertEqual(got, [{"url": "https://youtu.be/AAAAAAAAAAA", "gesture": True}])
        self.s.hidden, self.s.own_click = False, lambda: False
        self.assertEqual(self.api.open_post("2026-10-31_brand2_v05_fourth-video", "youtube"), {"ok": False})

    def test_the_save_window(self):
        """Built as it would open, looked at, not opened."""
        seen = {}

        def look(dlg, owner):
            opt, name = W.DWORD(), ctypes.c_void_p()
            savedialog._call(dlg, savedialog.GET_OPTIONS, ctypes.byref(opt), types=[ctypes.c_void_p])
            savedialog._call(dlg, savedialog.GET_NAME, ctypes.byref(name), types=[ctypes.c_void_p])
            seen.update(owner=owner, options=opt.value, name=ctypes.wstring_at(name.value))
            savedialog._ole.CoTaskMemFree(name)
            return seen["answer"]
        seen["answer"] = savedialog.CANCELLED
        self.assertEqual(savedialog.pick(7, "new-views-2026-12-28.csv", str(self.dir), show=look), "")
        self.assertEqual((seen["owner"], seen["name"]), (7, "new-views-2026-12-28.csv"))
        self.assertEqual(seen["options"] & 0x4A, 0x4A, "asks before it replaces a file, stays in its folder, real places only")
        self.assertEqual(savedialog.pick(7, "a.csv", str(self.dir / "not there"), show=look), "")
        seen["answer"] = -2147467259  # E_FAIL
        with self.assertRaises(OSError):
            savedialog.pick(7, "a.csv", show=look)
        self.assertFalse(savedialog.close(0))

    def test_closing_cancels_an_open_save_window(self):
        """Two empty windows far off the screen stand in for both."""
        u = ctypes.WinDLL("user32")
        u.CreateWindowExW.restype = W.HWND
        u.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD] + [ctypes.c_int] * 4 + [W.HWND, W.HMENU, W.HINSTANCE, ctypes.c_void_p]
        new = lambda owner: u.CreateWindowExW(0x08000080, "Static", "", 0x90000000, -32000, -32000, 5, 5, owner, None, None, None)  # popup, never active
        own, m = new(None), W.MSG()
        try:
            self.assertFalse(savedialog.close(own))
            box = new(own)
            self.assertTrue(savedialog.close(own))
            self.assertTrue(u.PeekMessageW(ctypes.byref(m), W.HWND(box), 0x0111, 0x0111, 1))
            self.assertEqual((m.hWnd, m.wParam), (box, 2))
        finally:
            u.DestroyWindow(W.HWND(own))  # and with it the one it owns

    def test_closing_ends_a_reading_not_a_decision(self):
        b, ended = self.s.bridge, []

        class P:
            def __init__(self, name):
                self.args = ["python", name]

            def kill(self):
                ended.append(self.args[1])
        b.procs = {P("reader.py"), P("decide.py")}
        b.halt()
        self.assertEqual(ended, ["reader.py"])
        self.assertEqual(b.load()["ok"], False)
        self.assertFalse((self.dir / "data" / "app.log").exists(), "a reading that was called off is no fault")

    def test_choices_are_kept(self):
        self.assertEqual(self.s.view(), {"brand": "all", "platform": "all", "range": "all", "metric": "views"})
        self.api.app_view("brand2", "youtube", "90", "pct")
        self.s.look_save(theme="light")  # the kit keeps its own choices in the same file
        self.assertEqual(self.s.view(), {"brand": "brand2", "platform": "youtube", "range": "90", "metric": "pct"})
        self.assertEqual(self.s.info()["view"]["brand"], "brand2")
        for broken in ({"view": 5}, {"view": {"brand": ["x"], "platform": "</script>", "range": None, "metric": {"a": 1}}}):
            self.s._write("settings.json", broken)
            self.assertEqual(self.s.view(), {"brand": "all", "platform": "all", "range": "all", "metric": "views"})

    def test_save_a_table(self):
        self.assertFalse(self.api.save_table("a", "x")["ok"], "a hidden test has no save window")
        to, text = self.dir / "out.csv", "a,b\r\n1,\u00e9\r\n"
        self.s.ask_where = lambda name: to
        self.assertEqual(self.api.save_table("a", text), {"ok": True, "name": "out.csv"})
        self.assertEqual(to.read_bytes(), text.encode("utf-8-sig"))
        self.s.ask_where = lambda name: self.dir / "run.bat"
        self.assertEqual(self.api.save_table("a", text)["name"], "run.bat.csv")
        a = self.api.save_table("a", "other")
        self.assertFalse(a["ok"], "Windows only asked about run.bat")
        self.assertIn("already a file called run.bat.csv", a["why"])
        self.assertEqual((self.dir / "run.bat.csv").read_text(encoding="utf-8-sig").replace("\r", ""), text.replace("\r", ""))
        self.assertFalse((self.dir / "run.bat").exists())

    def test_show_the_saved_table(self):
        """Only the file of the last export, never a path from the page, and nothing opens in a hidden test."""
        self.assertEqual(self.api.show_saved(), {"ok": False}, "nothing exported yet")
        self.assertTrue(self.s.allowed("show_saved", []))
        self.assertFalse(self.s.allowed("show_saved", ["C:/x.csv"]))
        to = self.dir / "shown.csv"
        self.s.ask_where = lambda name: to
        self.api.save_table("a", "x")
        with mock.patch("app.window.subprocess.Popen") as opened:
            self.assertEqual(self.api.show_saved(), {"ok": True})
            opened.assert_not_called()
            with mock.patch.object(self.s, "hidden", False):
                self.assertEqual(self.api.show_saved(), {"ok": True})
            self.assertIn(f'/select,"{to}"', opened.call_args[0][0])
            to.rename(self.dir / "moved.csv")
            self.assertEqual(self.api.show_saved(), {"ok": False})
            self.assertEqual(opened.call_count, 1)

    def test_never_into_the_content_project(self):
        real = settings.CONTENT
        with mock.patch.object(Path, "write_text", side_effect=AssertionError("wrote")):
            for p in (real / "a.csv", real / "analytics" / "a.csv", Path(str(real).upper()) / "exports" / "a.csv", Path("\\\\?\\" + str(real)) / "a.csv",
                      real / "tools" / ".." / "a.csv"):
                self.s.ask_where = lambda name, p=p: p
                a = self.api.save_table("a", "x")
                self.assertFalse(a["ok"], p)
                self.assertIn("content project", a["why"])


if __name__ == "__main__":
    unittest.main(verbosity=1)
