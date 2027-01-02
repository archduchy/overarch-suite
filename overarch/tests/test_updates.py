"""The update notice without its page: looking, getting, checking, starting, and what comes after. Against a pretend releases page
on this PC and a pretend installer that installs nothing. Run: python tests/test_updates.py [names] (about a minute).
Every bad case ends with nothing started, nothing changed, the right words and one log line: see bad()."""
import ctypes
import errno
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from update_common import (KEY2, NO_WINDOW, PLACE, STRANGER, UNCHANGED, Bench, Mutex, Page, content, end_installer, forget, free_to_leave, installer, job, k, lives, setup_file, signed,
                           starts, update_file, update_link, update_start, update_trust, updates, wait)

PAGE = None
SMALL = b"not a program, only bytes " * 400  # enough for everything before the start


def setUpModule():
    global PAGE
    free_to_leave()
    PAGE = Page()


class Case(unittest.TestCase):
    trust = {}

    def setUp(self):
        PAGE.clear()
        self.b = Bench(PAGE, **self.trust)

    def tearDown(self):
        left, gone = self.b.close()
        self.assertEqual(([], True), (left, gone), "something of the test was left behind")

    def bad(self, strip, kind, lines=1, kept=(), log=""):
        b = self.b
        self.assertEqual(kind, strip and strip["kind"], b.logs)
        bold, _, buttons, _ = updates.STRIP[kind]
        self.assertEqual((bold, [list(x) for x in buttons]), (strip["bold"], strip["buttons"]))
        self.assertEqual(UNCHANGED, b.unchanged())
        self.assertEqual(list(kept), b.kept())
        self.assertEqual(lines, len(b.logs), b.logs)
        self.assertIn(log, " ".join(b.logs))

    def gets(self, kind, lines=1, **more):
        """Update is pressed, and it ends badly."""
        u = self.b.new()
        self.bad(self.b.press(u, "get", "ready", "failed", "fake", "offline", "space", "done", "newer"), kind, lines, **more)
        return u

    def looked(self, u):
        """Waits for the daily look to end."""
        self.assertTrue(wait(lambda: u.looker and not u.looker.is_alive()))


class Looking(Case):
    def test_the_daily_look_finds_it(self):
        PAGE.release(body=SMALL)
        u = self.b.new(looks=True)
        self.assertIsNone(u.do("state")["strip"])
        s = self.b.until(u, "found")
        self.assertEqual(("Update available.", "It's a 1 MB download. Everything you made stays.", ["Drawing is faster", "Two small faults are repaired"],
                          [["get", "Update"], ["later", "Later"]]), (s["bold"], s["text"], s["news"], s["buttons"]))
        self.assertEqual(("2.5.0", self.b.time[0]), (self.b.words()["highest"], self.b.words()["looked"]))
        self.assertEqual([], self.b.logs)

    def test_it_says_only_that_it_is_overarch(self):
        PAGE.release(body=SMALL)
        self.looked(self._begun(looks=True))
        self.assertEqual(3, len(PAGE.hits))
        for _, _, head in PAGE.hits:
            self.assertEqual({"Host", "Accept-Encoding", "User-Agent"}, set(head))
            self.assertEqual(("Overarch", "identity"), (head["User-Agent"], head["Accept-Encoding"]))

    def _begun(self, **more):
        u = self.b.new(**more)
        u.do("state")
        return u

    def test_what_settings_says_about_looking_is_true(self):
        """A look that failed is done again at the next start, and the text says so."""
        u = self.b.new(looks=True)
        PAGE.routes.clear()
        self.b.trust.PAGE, self.b.trust.HOSTS = "https://127.0.0.1:1/x", ("127.0.0.1:1",)
        self.assertTrue(u.do("state")["card"]["text"].startswith("At most once a day, and again at the next start if that didn't work, Overarch looks at its download page on GitHub. "))
        for _ in range(2):
            self.looked(u)
            self.assertEqual(1, len([x for x in self.b.logs if "the look did not work" in x]), self.b.logs)
            self.b.logs.clear()
            u.close()
            u = self.b.new(looks=True)
            u.do("state")
        self.looked(u)

    def test_once_a_day_and_the_strip_is_there_again_after_a_restart(self):
        PAGE.release(body=SMALL)
        self.looked(self._begun(looks=True))
        n = len(PAGE.hits)
        for hours, looks in ((1, False), (23, False), (25, True)):
            self.b.time[0] = 1_800_000_000.0 + hours * 3600
            u = self.b.new(looks=True)
            self.assertEqual("found", self.b.kind(u))  # from the kept file, before any look
            if u.looker:
                self.looked(u)
            self.assertEqual(looks, len(PAGE.hits) > n, hours)

    def test_clock_set_back(self):
        PAGE.release(body=SMALL)
        self.looked(u := self._begun(looks=True))
        u.do("later")
        self.assertIsNone(self.b.strip(u))
        self.b.time[0] -= 400 * 86_400
        self.assertEqual("found", self.b.kind(u))
        n = len(PAGE.hits)
        self.looked(self._begun(looks=True))
        self.assertGreater(len(PAGE.hits), n)

    def test_a_kept_file_is_proved_again(self):
        PAGE.news(None)
        (self.b.data / "update.txt").write_bytes(signed(content(), STRANGER))
        self.assertIsNone(self.b.strip(self.b.new()))
        (self.b.data / "update.txt").write_bytes(signed(content()))
        self.assertEqual("found", self.b.kind(self.b.new()))

    def test_t10_held_back(self):
        """404, an error, no network, no answer: nothing is said, and the next start tries again."""
        def hang(h):
            time.sleep(1.2)
        for name, route, lines in (("404", None, 0), ("error", (500, b""), 1), ("silence", hang, 1)):
            with self.subTest(name):
                PAGE.news(b"")
                PAGE.routes["files", "/news?a=1&b=2"] = route
                self.b.logs.clear()
                u = self.b.new(looks=True)
                u.look_limits = (0.3, 5.0)
                u.do("state")
                self.looked(u)
                self.assertIsNone(self.b.strip(u))
                self.assertEqual(lines, len(self.b.logs), self.b.logs)
                self.assertEqual("looked" in self.b.words() and self.b.words()["looked"] > 0, name == "404")
                (self.b.data / "update.json").unlink(missing_ok=True)
        self.b.trust.PAGE = "https://127.0.0.1:1/x/releases"
        self.b.trust.HOSTS = ("127.0.0.1:1",)
        self.b.logs.clear()
        u = self._begun(looks=True)
        self.looked(u)
        self.assertEqual((None, 1), (self.b.strip(u), len(self.b.logs)))

    def test_t1_t8_t11_a_wrong_file_says_nothing(self):
        for name, raw in (("stranger", signed(content(), STRANGER)), ("17 KB", signed(content(extra="x" * 17_000))), ("rubbish", b"\0" * 900), ("empty", b"")):
            with self.subTest(name):
                PAGE.news(raw)
                self.b.logs.clear()
                (self.b.data / "update.json").unlink(missing_ok=True)
                u = self._begun(looks=True)
                self.looked(u)
                self.assertEqual((None, UNCHANGED, 1), (self.b.strip(u), self.b.unchanged(), len(self.b.logs)))
                self.assertFalse((self.b.data / "update.txt").exists())
                self.assertNotIn("highest", self.b.words())

    def test_t8_a_file_without_an_end_is_cut_at_its_limit(self):
        sent = []

        def endless(h):
            h.send_response(200)
            h.end_headers()
            for _ in range(2000):
                h.wfile.write(b"x" * 10_000)
                sent.append(1)
        PAGE.news(b"")
        PAGE.routes["files", "/news?a=1&b=2"] = endless
        u = self._begun(looks=True)
        self.looked(u)
        self.assertIn("longer than it may be", self.b.logs[0])
        self.assertLess(len(sent), 1000)

    def test_t3_an_old_genuine_file_and_r2_the_repair(self):
        b = self.b
        PAGE.release("2.6.0", SMALL)
        self.looked(self._begun(looks=True))
        b.time[0] += 90_000
        PAGE.release("2.5.0", SMALL)  # the bad one is withdrawn and the old one is the newest again
        u = self._begun(looks=True)
        self.looked(u)
        self.assertEqual((None, "2.6.0", 1), (b.strip(u), b.words()["highest"], len(b.logs)))
        self.assertIsNone(b.strip(b.new()))  # nor from a kept file
        b.time[0] += 90_000
        PAGE.release("2.6.1", SMALL)
        self.looked(u := self._begun(looks=True))
        self.assertEqual(("found", "2.6.1"), (b.kind(u), b.words()["highest"]))

    def test_withdrawn(self):
        PAGE.release(body=SMALL)
        u = self._begun(looks=True)
        self.looked(u)
        PAGE.news(None)
        self.assertEqual("done", self.b.press(u, "get", "done", "ready", "failed")["kind"])
        self.assertEqual((UNCHANGED, [], []), (self.b.unchanged(), self.b.kept(), self.b.logs))
        self.assertIsNone(self.b.strip(self.b.new()))

    def test_r5_only_the_copy_that_the_installer_put_here(self):
        b = self.b
        PAGE.release(body=SMALL)
        moved = b.top / "moved"
        for name, root in (("trial or made by hand", None), ("no object", "x"), ("a copied folder", {"root": str(moved)}), ("another one's", {"root": str(b.root / "overarch")}),
                           ("an unfinished path", {"root": "Overarch apps"}), ("no text", {"root": 7}), ("empty", {"root": ""})):
            with self.subTest(name):
                b.list["updates"] = root
                b.write()
                u = b.new(looks=True)
                for word in ("state", "look", "get", "start", "on", "look"):
                    s = u.do(word)
                time.sleep(0.05)
                self.assertEqual((0, None, False, updates.NOT_THIS_COPY, None), (len(PAGE.hits), s["strip"], s["card"]["may"], s["card"]["text"], s["card"]["offer"]))
        shutil.rmtree(b.root / "Setup files")
        u = b.new(looks=True)
        self.assertFalse(u.do("look")["card"]["may"])
        time.sleep(0.05)
        self.assertEqual(0, len(PAGE.hits))
        b.write(updates={"root": str(b.root).upper() + "\\"})
        self.looked(self._begun(looks=True))
        self.assertEqual(3, len(PAGE.hits))

    def test_switch(self):
        PAGE.release(body=SMALL)
        u = self._begun()
        self.assertFalse(u.do("off")["card"]["on"])
        self.b.time[0] += 48 * 3600  # so the day is over: only the switch is left to keep it from looking
        u = self._begun(looks=True)
        self.assertIsNone(u.looker)
        s = u.do("look")
        self.assertEqual("Looking\u2026", s["card"]["answer"])
        self.assertTrue(wait(lambda: u.do("state")["card"]["answer"] == "An update is there."))
        self.assertEqual("found", self.b.kind(u))
        self.assertIsNone(self.b.strip(self._begun()))  # off: not by itself
        self.assertTrue(u.do("on")["card"]["on"])
        self.assertEqual("found", self.b.kind(self._begun()))

    def test_switched_off_just_before_the_look(self):
        PAGE.release(body=SMALL)
        n = len(PAGE.hits)
        u = self.b.new(looks=True)
        u.first_look = 0.5
        u.do("state")
        self.assertIsNotNone(u.looker)
        u.do("off")
        u.looker.join()
        self.assertEqual(n, len(PAGE.hits))

    def test_look_now_and_its_answers(self):
        PAGE.release("2.4.0", SMALL)
        u = self._begun()
        answer = lambda: u.do("state")["card"]["answer"]
        for make, says in ((lambda: None, "You have the newest version."), (lambda: PAGE.news(b"x"), "That didn't work. Check your internet and try again."),
                           (lambda: PAGE.release("2.4.1", SMALL, apps={"overarch": "2.4.1", "keystone": "1.3.0"}),
                            "Keystone is newer on this PC than in the update, so there is nothing to install."),
                           (lambda: PAGE.release("2.5.0", SMALL), "An update is there.")):
            make()
            u.do("look")
            wait(lambda: answer() != "Looking\u2026")
            self.assertEqual(says, answer())

    def test_later(self):
        PAGE.release(body=SMALL)
        u = self._begun(looks=True)
        self.looked(u)
        s = u.do("later")
        self.assertEqual((None, ["get", "Update"]), (s["strip"], s["card"]["offer"]))
        self.b.time[0] += 86_399
        self.assertIsNone(self.b.strip(u))
        self.assertIsNone(self.b.strip(self.b.new()))
        self.b.time[0] += 2
        self.assertEqual("found", self.b.kind(u))


class Words(Case):
    def test_anything_else_is_refused(self):
        u = self.b.new()
        for word in ("", "State", "install", "close", "__init__", None, 7, ["get"], {"do": "get"}, True, "get\n", "start /VERYSILENT"):
            self.assertEqual({"ok": False}, u.do(word))
        self.assertFalse(u.begun)

    def test_a_list_that_windows_holds_for_a_moment(self):
        """As a virus scanner does with a file that the installer has just written."""
        u = self.b.new()
        k.CreateFileW.restype = ctypes.c_void_p
        h = k.CreateFileW(ctypes.c_wchar_p(str(self.b.root / "Setup files" / "installed.json")), 0x80000000, 0, None, 3, 0, None)  # shared with nobody
        with self.assertRaises(PermissionError):
            (self.b.root / "Setup files" / "installed.json").read_bytes()
        threading.Timer(0.4, k.CloseHandle, (ctypes.c_void_p(h),)).start()
        self.assertEqual((True, []), (u.do("state")["card"]["may"], self.b.logs))

    def test_presses_that_do_not_fit_do_nothing(self):
        PAGE.release(body=SMALL)
        u = self.b.new()
        for word in ("stop", "start", "later", "start"):
            self.assertIsNone(u.do(word)["strip"])
        self.assertEqual((UNCHANGED, [], []), (self.b.unchanged(), self.b.logs, PAGE.hits))

    def test_page_opens_only_the_fixed_address(self):
        self.b.new().do("page")
        self.assertEqual([PAGE.url + "/latest"], self.b.opened)

    def test_files_that_can_not_be_read_or_written(self):
        """Folders stand where the files should be. Overarch's page gets its answer all the same, and the right words."""
        b = self.b
        PAGE.release(body=SMALL)
        (b.data / "update.txt").mkdir()
        (b.data / "update.json.new").mkdir()
        part = b.folder / "2.5.0-abcdefgh"
        (part / update_file.NAME).mkdir(parents=True)
        u = b.new(looks=False)
        self.assertTrue(u.do("state")["ok"])
        self.assertEqual("ready", b.press(u, "get", "ready", "failed", "offline", "space")["kind"])
        self.assertTrue(any("signed file could not be kept" in x for x in b.logs), b.logs)

    def test_r11_update_json_changed_by_hand(self):
        PAGE.release(body=SMALL)
        evil = {"on": "no", "looked": "x", "later": [1], "highest": "C:\\Windows\\System32\\calc.exe", "started": "2.5.0 /VERYSILENT", "tether_was_on": "yes", "path": "C:\\Windows\\notepad.exe",
                "command": "calc", "page": "https://elsewhere.example/", "root": "C:\\"}
        for text in (json.dumps(evil), '{"later": 1e999, "looked": NaN}'):
            with self.subTest(text[:20]):
                (self.b.data / "update.json").write_text(text)
                u = self.b.new(looks=True)
                self.assertEqual("found", self.b.until(u, "found")["kind"])
                self.looked(u)
                u.do("page")
                u.close()
        self.assertEqual((UNCHANGED, {PAGE.url + "/latest"}), (self.b.unchanged(), set(self.b.opened)))
        self.assertEqual({"on", "looked", "later", "highest", "started", "tether_was_on"}, set(self.b.words()))

    def test_a_damaged_update_json_counts_as_switched_off(self):
        """Nobody can tell any more what the person had chosen. It stays as it is until the person uses the switch."""
        PAGE.release(body=SMALL)
        f = self.b.data / "update.json"
        for raw in (b"{", b"[]", b"7", b"", b"\0" * 50, b"[" * 50_000, b"\xff\xfe\x00", b'{"on": false, "looked": 17'):
            for switch in ("on", "off"):
                with self.subTest(raw[:20], switch=switch):
                    f.write_bytes(raw)
                    PAGE.hits.clear()
                    self.b.logs.clear()
                    u = self.b.new(looks=True)
                    a = u.do("state")
                    self.assertEqual((None, False), (a["strip"], a["card"]["on"]))
                    self.assertIsNone(u.looker)
                    self.assertEqual("found", self.b.press(u, "look", "found")["kind"])      # a press still looks, and what it finds can be put off
                    self.assertIsNone(u.do("later")["strip"])
                    self.assertEqual("ready", self.b.press(u, "get", "ready", "failed", "fake")["kind"])
                    self.assertEqual(raw, f.read_bytes())
                    self.assertEqual(1, len([x for x in self.b.logs if "update.json" in x]), self.b.logs)
                    self.assertEqual(switch == "on", u.do(switch)["card"]["on"])
                    self.assertEqual((switch == "on", "2.5.0", self.b.time[0]), tuple(self.b.words()[x] for x in ("on", "highest", "looked")))
                    u.close()
                    self.assertEqual(switch == "on", self.b.new(looks=True).do("state")["card"]["on"])

    def test_an_older_one_is_passed_over_while_update_json_is_damaged(self):
        u = self.b.new()
        (self.b.data / "update.json").write_bytes(b"{")
        PAGE.release("2.6.0", SMALL)
        self.assertEqual("found", self.b.press(u, "look", "found")["kind"])
        PAGE.release("2.5.0", SMALL)
        u.do("look")
        self.assertTrue(wait(lambda: u.do("state")["card"]["answer"] != "Looking\u2026"))
        self.assertEqual("You have the newest version.", u.do("state")["card"]["answer"])


class Getting(Case):
    def test_good(self):
        PAGE.release(body=SMALL)
        u = self.b.ready()
        self.assertEqual("Overarch closes for it and opens again when it's done.", self.b.strip(u)["text"])
        folder = self.b.kept()[0]
        self.assertRegex(folder, r"^2\.5\.0-\w{8}$")
        self.assertEqual([folder, f"{folder}/Overarch.Setup.2.5.0.exe", f"{folder}/{update_file.NAME}"], self.b.kept())
        self.assertEqual((UNCHANGED, []), (self.b.unchanged(), self.b.logs))

    def test_t2_changed_or_cut_or_longer(self):
        PAGE.release(body=SMALL, given=SMALL[:-1] + b"!")
        self.gets("fake", log="not the installer that was signed")
        PAGE.release(body=SMALL, given=SMALL + b"!")
        self.b.logs.clear()
        self.gets("fake", log="longer than it may be")
        PAGE.release(body=SMALL, given=SMALL[:-1])
        self.b.logs.clear()
        self.gets("failed", log="bytes came")

    def test_t4_signed_file_of_another_version(self):
        PAGE.release(body=SMALL, given=b"the installer of 2.4.0 " * 400)
        self.gets("failed" if 9200 < len(SMALL) else "fake")
        PAGE.release(body=SMALL, given=b"A" * len(SMALL))
        self.b.logs.clear()
        self.gets("fake")

    def test_t7_sent_on_to_other_places(self):
        """Each of these would give the real file if it were followed."""
        PAGE.release(body=SMALL)
        for name in ("elsewhere", "plain", "impostor"):
            PAGE.routes[name, "/it"] = (200, SMALL)
        here = ("github", PAGE.file_path("2.5.0"))
        self.b.trust.HOSTS += (PAGE.at["plain"], PAGE.at["impostor"])  # only http, and only the certificate, are wrong with these two
        for name, to in {"another address": f"https://{PAGE.at['elsewhere']}/it", "http": f"http://{PAGE.at['plain']}/it", "a wrong certificate": f"https://{PAGE.at['impostor']}/it",
                         "a name before it": f"https://{PAGE.at['files']}@{PAGE.at['elsewhere']}/it", "a file": "file:///C:/Windows/notepad.exe", "no host": "https:///it"}.items():
            with self.subTest(name):
                PAGE.routes[here] = (302, b"", to)
                self.b.logs.clear()
                PAGE.hits.clear()
                self.gets("failed", log={"a wrong certificate": "CERTIFICATE_VERIFY_FAILED", "no host": "0 of"}.get(name, "address that is not the download page's"))  # no host: the same page again, which has nothing there
                self.assertEqual([], [h for h in PAGE.hits if h[0] in ("elsewhere", "plain", "impostor")])

    def test_t7_in_a_circle(self):
        PAGE.release(body=SMALL)
        path = PAGE.file_path("2.5.0")
        PAGE.routes["github", path] = (302, b"", path)
        self.gets("failed", log="too often")
        self.assertEqual(5, PAGE.count("Setup.2.5.0"))

    def test_t7_four_hops_are_fine(self):
        PAGE.release(body=SMALL)
        for i, to in enumerate(("/hop1", "/hop2", "/hop3", f"https://{PAGE.at['files']}/file-2.5.0")):
            PAGE.routes["github", f"/hop{i}" if i else PAGE.file_path("2.5.0")] = (302, b"", to)
        self.b.ready()

    def test_t7_the_real_list_of_hosts(self):
        ok = lambda url: updates.address(url, update_trust.HOSTS)[0]
        self.assertEqual("github.com", ok("https://GitHub.com/a?b"))
        self.assertEqual("release-assets.githubusercontent.com", ok("https://release-assets.githubusercontent.com/x"))
        for url in ("http://github.com/a", "https://github.com.example/a", "https://notgithub.com/a", "https://gist.github.com/a", "https://githubusercontent.com/", "https://xgithubusercontent.com/",
                    "https://github.com:8443/a", "https://github.com@other.example/a", "https://other.example/https://github.com/", "https://other.example#github.com", "https://github.com\\.other.example/",
                    "ftp://github.com/a", "//github.com/a", "https://g\u0456thub.com/a", "https://github.com%2eother.example/"):
            with self.subTest(url), self.assertRaises(updates.Refused):
                ok(url)

    def test_t8_slow_silent_and_without_an_end(self):
        def says(length, *pieces, pause=0.0, hold=0.0):
            def go(h):
                h.send_response(200)
                if length is not None:
                    h.send_header("Content-Length", str(length))
                h.end_headers()
                for p in pieces:
                    h.wfile.write(p)
                    time.sleep(pause)
                time.sleep(hold)
            return go
        n = len(SMALL)
        for name, route, limits, kind in (("one byte after the other", says(n, *[b"n"] * 200, pause=0.05), (1.0, 0.6), "failed"), ("silence", says(n, SMALL[:50], hold=2.0), (0.3, 9.0), "failed"),
                                          ("silence, ended from outside", says(n, SMALL[:50], hold=3.0), (9.0, 0.5), "failed"), ("no end", says(None, *[SMALL] * 300), (1.0, 9.0), "fake"),
                                          ("a length that is too much", says(n * 2, SMALL * 2), (1.0, 9.0), "fake"), ("a length that is not true", says(n, SMALL[:9000]), (1.0, 9.0), "failed"),
                                          ("an error", (503, b""), (1.0, 9.0), "failed"), ("nothing there", None, (1.0, 9.0), "failed")):
            with self.subTest(name):
                PAGE.release(body=SMALL)
                PAGE.routes["files", "/file-2.5.0"] = route
                self.b.logs.clear()
                u = self.b.new()
                u.load_limits = limits
                at = time.monotonic()
                self.bad(self.b.press(u, "get", "ready", "failed", "fake"), kind)
                self.assertLess(time.monotonic() - at, 2.0)

    def test_offline_after_the_press(self):
        PAGE.release(body=SMALL)
        self.b.trust.PAGE, self.b.trust.HOSTS = "https://127.0.0.1:1/x", ("127.0.0.1:1",)
        self.gets("offline")

    def test_wrong_signed_file_after_the_press(self):
        PAGE.news(signed(content(), STRANGER))
        self.gets("failed", log="not believed")

    def test_t3_an_old_one_after_the_press(self):
        PAGE.release("2.5.0", SMALL)
        self.b.words(highest="2.6.0")
        self.gets("done", log="passed over")

    def test_newer_here(self):
        PAGE.release("2.5.0", SMALL, apps={"overarch": "2.5.0", "keystone": "1.3.9"})
        self.gets("newer", 0)
        (self.b.data / "update.json").unlink()
        PAGE.release("2.4.0", SMALL)
        self.gets("done", 0)

    def _slow(self):
        """A download that goes on until the other side hangs up."""
        ended = threading.Event()

        def go(h):
            h.send_response(200)
            h.send_header("Content-Length", str(len(SMALL)))
            h.end_headers()
            h.wfile.write(SMALL[:5000])
            try:
                while not ended.wait(0.05):
                    h.wfile.write(b"n")
            finally:
                ended.set()
        PAGE.release(body=SMALL)
        PAGE.routes["files", "/file-2.5.0"] = go
        self.addCleanup(ended.set)
        return ended

    def test_cancel(self):
        ended = self._slow()
        u = self.b.new()
        u.do("get")
        self.assertTrue(wait(lambda: u.got >= 5000))
        s = self.b.strip(u)
        self.assertEqual(("downloading", "0 of 1 MB. You can keep working.", [["stop", "Cancel"]]), (s["kind"], s["text"], s["buttons"]))
        self.assertTrue(0.4 < s["part"] < 0.9)
        self.bad(self.b.press(u, "stop", "stopped", "failed"), "stopped", 0)
        self.assertTrue(ended.wait(2))
        PAGE.release(body=SMALL)
        self.assertEqual("ready", self.b.press(u, "get", "ready", "stopped", "failed")["kind"])

    def test_cancel_while_the_page_says_nothing(self):
        PAGE.release(body=SMALL)
        PAGE.routes["files", "/file-2.5.0"] = lambda h: time.sleep(3)
        u = self.b.new()
        u.do("get")
        self.assertTrue(wait(lambda: PAGE.count("/file-2.5.0")))
        at = time.monotonic()
        self.bad(self.b.press(u, "stop", "stopped", "failed"), "stopped", 0)
        self.assertLess(time.monotonic() - at, 1.0)

    def test_overarch_is_closed_during_the_download(self):
        ended = self._slow()
        u = self.b.new()
        u.do("get")
        self.assertTrue(wait(lambda: u.got >= 5000))
        u.close()
        self.assertTrue(ended.wait(2))
        self.assertEqual(([], UNCHANGED, [], {"ok": False}), (self.b.kept(), self.b.unchanged(), self.b.logs, u.do("get")))

    def test_disk_full(self):
        PAGE.release(body=SMALL, space=3_600_000_000)
        with mock.patch.object(shutil, "disk_usage", lambda p: mock.Mock(free=3_600_000_000)):
            self.assertIn("about 4 GB", self.b.strip(self.gets("space"))["text"])
        self.assertEqual(0, PAGE.count("Setup.2.5.0"))
        self.b.logs.clear()
        real = os.fsync

        def full(fd):
            if os.fstat(fd).st_size == len(SMALL):
                raise OSError(errno.ENOSPC, "No space left on device")
            real(fd)
        PAGE.release(body=SMALL)
        with mock.patch.object(os, "fsync", full):
            self.gets("space")

    def test_space_is_counted_per_drive(self):
        u = self.b.new()
        c = {"size": 600, "space": 500}
        for free, other, ok in ((1100, False, True), (1099, False, False), (600, True, True), (599, True, False)):
            u.folder = Path("Q:\\x") if other else self.b.folder
            with mock.patch.object(shutil, "disk_usage", lambda p: mock.Mock(free=free)):
                self.assertEqual(ok, u._enough(c), (free, other))

    def test_a_whole_download_is_used_again(self):
        b = self.b
        PAGE.release(body=SMALL)
        b.ready().close()
        PAGE.hits.clear()
        b.ready()
        self.assertEqual(0, PAGE.count("Setup.2.5.0"))

    def test_a_kept_file_that_was_changed_is_not(self):
        b = self.b
        PAGE.release(body=SMALL)
        b.ready().close()
        old = b.folder / b.kept()[0]
        (old / "Overarch.Setup.2.5.0.exe").write_bytes(b"A" * len(SMALL))
        PAGE.hits.clear()
        b.ready()
        self.assertEqual((1, False, 1), (PAGE.count("/file-2.5.0"), old.exists(), len(b.logs)))

    def test_size_and_checksum_both_count(self):
        f = self.b.top / "x"
        f.write_bytes(b"abc")
        held = updates.Held(f)
        right = hashlib.sha256(b"abc").hexdigest()
        says = [held.is_it(3, right), held.is_it(4, right), held.is_it(3, "0" * 64)]
        held.close()
        self.assertEqual([True, False, False], says)

    def test_left_over_parts_go_and_other_things_stay(self):
        b = self.b
        for name in ("2.5.0-abcdefgh", "2.3.0-abcdefgh", "mine", "2.5.0-abcdefgh2"):
            (b.folder / name).mkdir(parents=True)
            (b.folder / name / "Overarch.Setup.2.5.0.exe").write_bytes(b"part")
        b.new().do("state")
        self.assertTrue(wait(lambda: len(b.kept()) == 4))
        self.assertEqual(["2.5.0-abcdefgh2", "mine"], [x for x in b.kept() if "/" not in x])


class Starts(Case):
    """With the pretend installer as a real program."""

    def setUp(self):
        super().setUp()
        PAGE.release(body=installer())

    def started(self, u, **more):
        u.do("start")
        self.assertTrue(wait(starts, 20), (self.b.logs, self.b.strip(u)))
        self.assertEqual("starting", self.b.kind(u))
        return starts()[0]


class Licence(Starts):
    GOOD = {"version": "1.1", "day": "2027-01-01", "text": "a" * 64}

    def test_licence(self):
        """Without the pages only if exactly this licence was accepted here. In every other case the strip says it first."""
        good = self.GOOD
        self._cases([("the same", good, "1.1", True), ("another", {**good, "version": "1.0"}, "1.1", False), ("a newer one than the update's", {**good, "version": "1.2"}, "1.1", False),
                 ("the same number written differently", {**good, "version": "1.10"}, "1.1", False), ("no file", None, "1.1", False), ("the update does not say", good, None, False),
                 ("neither says", None, None, False)])

    def test_licence_files_that_are_broken(self):
        good = self.GOOD
        whole = json.dumps(good).encode()
        broken = {"empty": b"", "cut": whole[:-9], "no JSON": b"1.1", "rubbish": b"\xff\xfe\0", "a list": b'["1.1"]', "twice": whole[:-1] + b', "version": "1.1"}', "too long": whole + b" " * 4096,
                  "deep": b"[" * 3000, "a number": {**good, "version": 1.1}, "true": {**good, "version": True}, "nothing": {**good, "version": None}, "a list in it": {**good, "version": ["1.1"]},
                  "no version": {"text": "a" * 64}, "no wording": {"version": "1.1"}, "wrong wording": {**good, "text": "a" * 63}}
        self._cases([(k, v, "1.1", False) for k, v in broken.items()], broken=True)

    def _cases(self, cases, broken=False):
        b, bare = self.b, content(body=installer())
        del bare["licence"]
        for name, file, number, silent in cases:
            with self.subTest(name):
                forget()
                b.logs.clear()
                b.accepted(file)
                there = b.root / "Setup files" / "accepted.json"
                before = there.read_bytes() if there.exists() else None
                PAGE.news(signed(content(body=installer(), licence=number) if number else bare))
                u = b.ready()
                text = b.strip(u)["text"]
                self.assertEqual(not silent, text.startswith("The installer opens and shows a new licence. "), text)
                self.assertEqual(broken, any("counts as not accepted" in x for x in b.logs), b.logs)
                s = self.started(u)
                self.assertEqual(not silent, "Read its licence" in b.strip(u)["text"])
                want = f'{"/SILENT " if silent else ""}/NORESTART /open=1 "/DIR={b.root}"'
                self.assertIn(f'" {want}' if s["words"].startswith('"') else want, s["words"])
                self.assertEqual(silent, "SILENT" in s["words"].upper())
                self.assertEqual(s["words"].split("/NORESTART")[1], update_link.read(b.link)["arguments"].split("/NORESTART")[1])
                self.assertEqual(silent, "/SILENT" in update_link.read(b.link)["arguments"])
                self.assertEqual(before, there.read_bytes() if there.exists() else None)
                end_installer(2)
                self.assertEqual("not_installed", b.until(u, "not_installed")["kind"])
                u.close()

    def test_a_licence_file_that_can_not_be_opened(self):
        b = self.b
        b.accepted(None)
        (b.root / "Setup files" / "accepted.json").mkdir()
        u = b.ready()
        self.assertIn("shows a new licence", b.strip(u)["text"])
        self.assertNotIn("SILENT", self.started(u)["words"])

    def test_a_licence_that_goes_after_the_strip_was_read(self):
        """What counts is the file at the moment of the press."""
        u = self.b.ready()
        self.assertNotIn("licence", self.b.strip(u)["text"])
        self.b.accepted(None)
        self.assertNotIn("SILENT", self.started(u)["words"])


class Starting(Starts):
    def refused(self, *tries):
        for name, go in tries:
            with self.subTest(name), self.assertRaises(OSError):
                go()

    def _attacks(self, exe):
        other = self.b.top / "other.exe"
        other.write_bytes(b"something else")
        return (("write", lambda: open(exe, "r+b")), ("write anew", lambda: open(exe, "wb")), ("delete", lambda: os.unlink(exe)), ("rename", lambda: os.rename(exe, exe + "x")),
                ("replace", lambda: os.replace(other, exe)), ("rename its folder", lambda: os.rename(Path(exe).parent, str(Path(exe).parent) + "x")))

    def test_how_it_is_started_and_t6_and_r9(self):
        b = self.b
        u = b.ready()
        exe = str(u.held.path)
        self.refused(*self._attacks(exe))
        s = self.started(u)
        self.refused(*self._attacks(exe))
        self.assertEqual((exe, str(Path(exe).parent), "the person's own"), (s["exe"], s["folder"], s["mark"]))
        want = f'/SILENT /NORESTART /open=1 "/DIR={b.root}" "/LOG={Path(exe).parent / "setup.log"}"'
        self.assertTrue(s["words"].endswith(want), s["words"])
        self.assertNotRegex(s["words"].upper(), "VERYSILENT|SUPPRESS")
        self.assertEqual({"target": exe, "arguments": want}, update_link.read(b.link))
        self.assertEqual(("2.5.0", False), (b.words()["started"], b.words()["tether_was_on"]))
        u.close()  # Overarch ends first, as the installer will ask it to
        self.assertTrue(lives(s["pid"]))
        self.refused(*self._attacks(exe))
        b.installed()
        end_installer(0)
        self.assertTrue(wait(lambda: not lives(s["pid"])))
        u = b.new()
        t = b.strip(u)
        self.assertEqual(("done", "Everything you made is still there.", "", [["later", "OK"]]), (t["kind"], t["text"], t["more"], t["buttons"]))
        self.assertTrue(wait(lambda: not b.kept() and not b.link.exists()), (b.kept(), b.logs))
        self.assertIsNone(u.do("later")["strip"])
        self.assertIsNone(b.strip(b.new()))
        self.assertEqual([], [x for x in b.logs if "has ended" not in x])

    def test_a_closed_overarch_leaves_the_end_to_the_next_one(self):
        """The window is closed, but the program is not gone yet when the installer ends."""
        b = self.b
        u = b.ready()
        self.started(u)
        u.close()
        b.installed()
        end_installer(0)
        u.work.join(15)
        self.assertEqual((False, "2.5.0"), (u.work.is_alive(), b.words()["started"]))
        self.assertEqual("done", b.kind(b.new()))

    def test_closed_at_the_moment_of_the_start(self):
        """Nothing stands between the last look at the lock and the start any more: the checked file has to stay held."""
        b = self.b
        u = b.ready()
        exe, real, tried = str(u.held.path), u.environment, []

        def closes():
            u.close()
            for name, go in self._attacks(exe):
                try:
                    go()
                    tried.append(name)
                except OSError:
                    pass
            return real()
        u.environment = closes
        u.do("start")
        self.assertTrue(wait(starts, 20), b.logs)
        s = starts()[0]
        self.assertEqual(([], exe, "2.5.0"), (tried, s["exe"], b.words()["started"]))
        self.assertEqual(hashlib.sha256(installer()).hexdigest(), hashlib.sha256(Path(exe).read_bytes()).hexdigest())
        end_installer(0)
        u.work.join(15)
        self.assertEqual((False, None), (u.work.is_alive(), u.held))

    def test_closed_just_before_the_start(self):
        """The installer isn't started any more, and the next Overarch finds nothing of it. What a half update needs stays."""
        b, real = self.b, update_link.make
        for half in (False, True):
            with self.subTest(half=half):
                if half:
                    b.unfinished()
                u = b.ready()

                def closes(*a):
                    real(*a)
                    u.close()
                with mock.patch.object(update_link, "make", closes):
                    u.do("start")
                    u.work.join(15)
                self.assertEqual((False, None, []), (u.work.is_alive(), u.held, starts()))
                self.assertEqual((half, "2.5.0" if half else ""), (b.link.exists(), b.words()["started"]))
                self.assertEqual("unfinished" if half else "found", b.kind(b.new()))
                self.assertEqual([], [x for x in b.logs if "closed before" not in x])

    def _ends(self, code, kind, before=lambda: None, **more):
        b = self.b
        u = b.ready()
        s = self.started(u)
        before()
        end_installer(code)
        t = b.until(u, kind)
        self.assertEqual((kind, [s["pid"]], [f"update: the installer has ended with {code}"]), (t["kind"], [x["pid"] for x in starts()], b.logs))
        return u, t

    def test_r7_newer_here(self):
        _, t = self._ends(7, "newer")
        self.assertEqual(("You already have a newer version.", "Nothing was changed."), (t["bold"], t["text"]))
        self.assertTrue(wait(lambda: not self.b.link.exists()))
        self.assertEqual("", self.b.words()["started"])

    def test_r7_cancelled_and_tried_again(self):
        for code in (2, 5, 1):
            with self.subTest(code):
                u, t = self._ends(code, "not_installed")
                self.assertEqual(("The update wasn't installed.", "You can keep using your apps."), (t["bold"], t["text"]))
                self.assertTrue(wait(lambda: not self.b.link.exists()))
                self.assertEqual(3, len([x for x in self.b.kept() if not x.endswith('setup.log')]))
                PAGE.hits.clear()
                u.do("later")
                self.assertEqual(["get", "Update"], u.do("state")["card"]["offer"])
                self.assertEqual("ready", self.b.press(u, "get", "ready", "failed")["kind"])
                self.assertEqual(0, PAGE.count("/file-"))
                u.close()
                forget()
                self.b.logs.clear()

    def test_r3_stopped_half_way_while_overarch_is_open(self):
        u, t = self._ends(1, "unfinished", self.b.unfinished)
        self.assertEqual(("The update didn't finish.", "Some apps may not work until it does. Nothing you made is lost.", True), (t["bold"], t["text"], t["bad"]))
        self.assertTrue(self.b.link.exists())

    def test_r3_power_cut_try_again_and_the_desktop_shortcut(self):
        b = self.b
        u = b.ready()
        s = self.started(u)
        b.unfinished()
        u.close()
        end_installer(1)
        u.work.join(15)  # its last line in the log
        self.assertEqual((False, False), (u.work.is_alive(), lives(s["pid"])))
        forget()
        b.time[0] += 90_000
        # Overarch opens: the strip, Later for a day, then again
        u = b.new()
        self.assertEqual("unfinished", b.kind(u))
        self.assertIsNone(u.do("later")["strip"])
        self.assertIsNone(b.strip(b.new()))
        b.time[0] += 86_401
        u = b.new()
        self.assertEqual("unfinished", b.kind(u))
        self.assertTrue(b.link.exists())
        # Try again, without the internet: the kept installer is proved and used
        b.trust.PAGE, b.trust.HOSTS = "https://127.0.0.1:1/x", ("127.0.0.1:1",)
        b.logs.clear()
        self.assertEqual("ready", b.press(u, "get", "ready", "failed", "offline")["kind"])
        self.assertEqual(1, len(b.logs), b.logs)
        again = self.started(u)
        end_installer(1)
        self.assertTrue(wait(lambda: not lives(again["pid"])))
        b.until(u, "unfinished")
        forget()
        # Overarch does not open at all: the shortcut does the same
        os.startfile(b.link)
        self.assertTrue(wait(starts, 20))
        third = starts()[0]
        self.assertEqual([s[x] for x in ("exe", "folder")], [third[x] for x in ("exe", "folder")])
        self.assertTrue(third["words"].endswith(s["words"][s["words"].index("/SILENT"):]), third["words"])
        b.installed()
        end_installer(0)
        self.assertTrue(wait(lambda: not lives(third["pid"])))
        self.assertEqual("done", b.kind(b.new()))
        self.assertTrue(wait(lambda: not b.link.exists() and not b.kept()))

    def test_r15_tether(self):
        b = self.b
        tether = {"id": "tether", "name": "Tether", "window": False}
        u = b.ready()
        self.assertEqual("", b.strip(u)["more"])
        b.apps[:] = [tether]
        self.assertEqual(updates.TETHER_ON, b.strip(u)["more"])
        t = b.press(u, "start", "tether")
        self.assertEqual(("Tether is still on.", UNCHANGED), (t["bold"], b.unchanged()))
        self.assertEqual("", b.words().get("started"))
        b.apps[:] = [{"id": "keystone", "name": "Keystone", "window": True}, {"id": "easel", "name": "Easel", "window": True}, {**tether, "window": True}]
        b.press(u, "later", "")
        b.time[0] += 90_000
        u.kind = "ready"
        t = b.strip(u)
        self.assertEqual(("Keystone, Easel and Tether are open and get closed for it, so save your work first. Overarch opens again when it's done.", updates.TETHER_ON), (t["text"], t["more"]))
        b.apps.pop()
        self.assertTrue(b.strip(u)["text"].startswith("Keystone and Easel are open and get"))
        b.apps[:] = [{**tether, "window": True}]
        self.assertTrue(b.strip(u)["text"].startswith("Tether is open and gets"))
        self.started(u)
        b.installed()
        u.close()
        end_installer(0)
        b.apps.clear()
        u = b.new()
        self.assertEqual(("done", updates.TETHER_WAS_ON), (b.strip(u)["kind"], b.strip(u)["more"]))

    def test_opened_while_the_installer_is_still_there(self):
        """The installer opens Overarch and ends a moment later. And: somebody opens Overarch while it still unpacks."""
        b = self.b
        b.words(started="2.5.0")
        with Mutex(b.trust.MUTEX) as m:
            u = b.new()
            self.assertEqual("starting", b.kind(u))
            self.assertEqual({"ok": True}, {"ok": u.do("get")["ok"]})
            self.assertEqual("starting", b.kind(u))
            m.go()
            self.assertEqual("not_installed", b.kind(u))
        b.words(started="2.5.0")
        b.installed()
        with Mutex(b.trust.MUTEX):
            self.assertEqual("done", b.kind(b.new()))

    def test_the_shortcut_cannot_be_made(self):
        b = self.b
        b.link.write_bytes(b"somebody else's file")
        u = b.ready()
        self.started(u)
        self.assertEqual((1, b"somebody else's file"), (len(b.logs), b.link.read_bytes()))

    def test_a_file_that_windows_does_not_start(self):
        PAGE.release(body=SMALL)
        u = self.b.ready()
        t = self.b.press(u, "start", "refused")
        self.assertTrue(wait(lambda: not self.b.link.exists()))
        self.bad(t, "refused", kept=self.b.kept())
        u.do("page")
        self.assertEqual(([PAGE.url + "/latest"], ""), (self.b.opened, self.b.words()["started"]))

    def _overarch(self, flags):
        """Overarch as a program of its own, in a Windows job with these limits."""
        b = self.b
        f = b.top / "plan.json"
        f.write_text(json.dumps({"root": str(b.root), "data": str(b.data), "folder": str(b.folder), "desktop": str(b.desktop), "place": str(PLACE), "trust": vars(b.trust)}), encoding="utf-8")
        p = subprocess.Popen([sys.executable, "-B", "-X", "utf8", str(Path(__file__).with_name("update_common.py")), str(f)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                             creationflags=NO_WINDOW)
        self.addCleanup(lambda: (p.kill(), p.wait(), p.stdin.close(), p.stdout.close()))
        h = job(flags)
        self.assertTrue(k.AssignProcessToJobObject(h, int(p._handle)))
        p.stdin.write("\n")
        p.stdin.flush()
        self.assertEqual("ready", p.stdout.readline().strip())
        return p, h

    def test_r8_no_way_out_of_the_job(self):
        p, h = self._overarch(0x2000)
        self.assertRegex(p.stdout.readline(), "^log update: Windows did not start the installer")
        self.assertEqual("refused", p.stdout.readline().strip())
        self.assertTrue(wait(lambda: self.b.unchanged() == UNCHANGED))
        k.CloseHandle(h)

    def test_r8_overarch_ends_and_the_installer_lives_on(self):
        p, h = self._overarch(0x2800)
        self.assertEqual("starting", p.stdout.readline().strip())
        k.CloseHandle(h)  # everything in the job ends, as with the window program
        p.wait(10)
        time.sleep(0.3)
        self.assertTrue(lives(starts()[0]["pid"]))


class Unfinished(Case):
    """A leftover "unfinished" in the installer's list, without a kept installer."""

    def test_try_again_gets_the_same_version_again(self):
        self.b.installed()
        self.b.unfinished()
        PAGE.release(body=SMALL)
        u = self.b.new()
        self.assertEqual("unfinished", self.b.kind(u))
        self.assertEqual("ready", self.b.press(u, "get", "ready", "failed", "done")["kind"])

    def test_a_newer_one_is_taken_instead(self):
        PAGE.release("2.5.0", SMALL)
        self.b.ready().close()
        self.b.unfinished()
        PAGE.release("2.5.1", SMALL + b"more")
        u = self.b.ready()
        self.assertEqual("Overarch.Setup.2.5.1.exe", u.held.path.name)

    def _kept(self, version):
        """A whole download from before, signed with a good key."""
        to = self.b.folder / f"{version}-abcdefgh"
        to.mkdir(parents=True)
        (to / f"Overarch.Setup.{version}.exe").write_bytes(SMALL)
        (to / update_file.NAME).write_bytes(signed(content(version, SMALL)))

    def test_an_older_kept_installer_repairs_nothing(self):
        for name, here, half, kept, good in (("below the half one", "2.4.0", "2.5.0", "2.4.9", False), ("below the installed one", "2.6.0", None, "2.5.9", False), ("below both", "2.5.0", "2.5.0", "2.3.0", False),
                                             ("the half one itself", "2.4.0", "2.5.0", "2.5.0", True), ("the installed one", "2.5.0", None, "2.5.0", True), ("part by part", "2.9.0", "2.10.0", "2.9.9", False)):
            with self.subTest(name):
                self.b.list["apps"]["overarch"] = self.b.an_app(here)
                self.b.write(unfinished={"since": "2026-12-31 10:00:00", **({"version": half} if half else {})})
                self._kept(kept)
                u = self.b.new()
                self.assertEqual("unfinished", self.b.kind(u))
                self.assertEqual("ready" if good else "failed", self.b.press(u, "get", "ready", "failed", "offline", "fake")["kind"])
                self.assertEqual(good, bool(u.held))
                u.close()
                self.b.words(on=False)                      # without the page only a kept one can repair
                self.assertEqual("unfinished" if good else "by_hand", self.b.kind(self.b.new()))
                self.b.words(on=True)
                shutil.rmtree(self.b.folder)

    def test_without_the_internet(self):
        self.b.unfinished()
        self.b.trust.PAGE, self.b.trust.HOSTS = "https://127.0.0.1:1/x", ("127.0.0.1:1",)
        self.gets("offline")

    def test_by_hand(self):
        self.b.unfinished()
        self.b.words(on=False)
        for root in ({"root": str(self.b.root)}, None):
            self.b.write(updates=root) if root else (self.b.list.pop("updates"), self.b.write())
            u = self.b.new()
            t = self.b.strip(u)
            self.assertEqual(("by_hand", "The last setup didn't finish.", [["later", "Later"]]), (t["kind"], t["bold"], t["buttons"]))
            u.do("get")
            self.assertEqual("by_hand", self.b.kind(u))
        self.assertEqual(0, len(PAGE.hits))
        self.assertIsNone(u.do("later")["strip"])

    def test_later_was_about_the_one_before(self):
        self.b.time[0] = time.mktime((2026, 12, 31, 9, 0, 0, 0, 0, -1))
        self.b.unfinished(since="2026-12-31 10:00:00")
        self.b.words(later=self.b.time[0])
        self.b.time[0] += 7200
        self.assertEqual("unfinished", self.b.kind(self.b.new()))


class StartCheck(Case):
    """R16: what Overarch does first."""

    def may(self, seconds=20.0):
        said, at = [], time.monotonic()
        return update_start.may_start(self.b.root, self.b.trust, said.append, seconds), said, time.monotonic() - at

    def test_nothing_unfinished(self):
        with Mutex(self.b.trust.MUTEX):
            ok, said, took = self.may()
        self.assertEqual((True, []), (ok, said))
        self.assertLess(took, 0.4)

    def test_a_leftover_never_locks_overarch(self):
        self.b.unfinished()
        ok, said, took = self.may()
        self.assertEqual((True, []), (ok, said))
        self.assertLess(took, 0.4)

    def test_an_installer_that_ends_after_a_moment(self):
        self.b.unfinished()
        with Mutex(self.b.trust.MUTEX) as m:
            threading.Timer(1.2, m.go).start()
            ok, said, took = self.may()
        self.assertEqual((True, []), (ok, said))
        self.assertTrue(1.0 < took < 3.0, took)

    def test_an_installer_at_work(self):
        self.b.unfinished()
        with Mutex(self.b.trust.MUTEX):
            self.assertEqual((False, ["The Overarch installer is still at work. You can open Overarch when it's done."]), self.may(1.0)[:2])
        self.assertEqual(20.0, update_start.WAIT)

    def test_missing_or_damaged_list(self):
        f = self.b.root / "Setup files" / "installed.json"
        with Mutex(self.b.trust.MUTEX):
            for raw in (b"", b"{", b"\0" * 400, b"[]", b'{"unfinished": 7}', b"[" * 100_000, b"\xff\xfe\x00"):
                f.write_bytes(raw)
                self.assertEqual((True, []), self.may(0.6)[:2], raw[:9])
            f.unlink()
            self.assertEqual((True, []), self.may(0.6)[:2])

    def test_it_needs_only_pythons_own_library(self):
        """It runs before anything else of Overarch, which may be half replaced then."""
        f = Path(update_start.__file__)
        text = ("import sys, types; p = types.ModuleType('hub'); p.__path__ = [sys.argv[1]]; sys.modules['hub'] = p; import hub.update_start; "
                "look = lambda: print(*sorted(m for m in sys.modules if m.startswith('hub.') or m in ('ssl', 'cryptography'))); look(); "
                "hub.update_start.may_start(sys.argv[2]); look()")
        r = subprocess.run([sys.executable, "-I", "-S", "-B", "-c", text, str(f.parent), str(self.b.root)], capture_output=True, text=True, creationflags=NO_WINDOW)
        self.assertEqual(["hub.update_start", "hub.update_start hub.update_trust"], r.stdout.splitlines(), r.stderr)

    def test_the_line_comes_also_when_update_trust_is_damaged(self):
        """A half update can leave that file damaged. The question itself fails then, so that Overarch.pyw logs it and goes on."""
        self.b.unfinished()
        mine = self.b.top / "half" / "hub"
        mine.mkdir(parents=True)
        for name in ("update_start.py", "update_link.py"):
            shutil.copy(Path(update_start.__file__).with_name(name), mine)
        text = ("import sys; sys.path.insert(0, sys.argv[1]); from hub import update_start as s; print(s.error_line(sys.argv[2], sys.argv[3]))\n"
                "try:\n    s.may_start(sys.argv[2])\nexcept Exception:\n    print('it fails')")
        for damage in (None, "PAGE = (", "\0" * 300, "raise RuntimeError('made up')"):
            with self.subTest(damage=damage):
                if damage is not None:
                    (mine / "update_trust.py").write_text(damage, encoding="utf-8")
                r = subprocess.run([sys.executable, "-I", "-B", "-c", text, str(mine.parent), str(self.b.root), str(self.b.link)], capture_output=True, text=True, creationflags=NO_WINDOW)
                self.assertEqual([update_start.BY_HAND, "it fails"], r.stdout.splitlines(), r.stderr)

    def test_the_line_in_the_error_box(self):
        self.assertEqual("", update_start.error_line(self.b.root, self.b.link))
        self.b.unfinished()
        self.assertEqual("The last setup didn't finish. Open the installer file again.", update_start.error_line(self.b.root, self.b.link))
        self.b.link.write_bytes(b"x")
        self.assertEqual('The update didn\'t finish. Open "Finish the Overarch update" on your Desktop.', update_start.error_line(self.b.root, self.b.link))
        self.assertEqual("", update_start.error_line(self.b.top / "nowhere", self.b.link))


class Wiring(unittest.TestCase):
    def test_r13_the_real_constants_stay_as_they_are(self):
        self.assertEqual({}, update_trust.KEYS)
        self.assertEqual("https://github.com/OWNER/overarch-suite/releases", update_trust.PAGE)

    def test_names_that_the_installer_looks_for(self):
        self.assertEqual(("Overarch update", "Finish the Overarch update.lnk"), (updates.FOLDER, update_link.NAME))
        self.assertEqual(Path(os.environ["LOCALAPPDATA"]) / "Overarch update", updates.update_folder())

    def test_the_mutex_is_the_installers(self):
        iss = setup_file("installer/overarch.iss")
        if not iss:
            self.skipTest("the installer's source is not on this PC")
        self.assertRegex(iss.read_text(encoding="utf-8-sig"), rf"(?m)^SetupMutex={update_trust.MUTEX}\b")

    def test_which_apps_count_as_open(self):
        row = lambda id, state, windows: {"id": id, "state": state, "windows": windows}
        rows = [row("keystone", "open", 1), row("emboss", "background", 0), row("relay", "background", 0), row("tether", "background", 0), row("easel", "closed", 0), row("foley", "starting", 0)]
        control = mock.Mock()
        control.reg.apps = [mock.Mock(id=r["id"]) for r in rows]
        for a in control.reg.apps:
            a.name = a.id.title()
        control.state.return_value = {"apps": rows}
        self.assertEqual([("keystone", True), ("tether", False), ("foley", False)], [(a["id"], a["window"]) for a in updates.open_apps_of(control)])


if __name__ == "__main__":
    unittest.main()
