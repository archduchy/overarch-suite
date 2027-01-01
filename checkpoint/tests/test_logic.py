"""Reading, own entries, links and the page's requests, all on made-up folders. Run: python -m unittest test_logic"""
import contextlib
import ctypes
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from common import ALPHA, HAND, Bench, game
from marquee import figures, mine, reader, shellwin, window
from marquee.control import studio_link, web_page
from marquee.last import Last
from marquee.mine import Mine
from marquee.registry import Registry
from marquee.window import SORTS, Window


class Base(unittest.TestCase):
    def setUp(self):
        self.b = Bench().usual()
        self.addCleanup(self.b.clean)

    def look(self, c=None, **k):
        c = c or self.b.control(**k)
        c.look()
        return c

    def card(self, c, i):
        return next(g for g in c.list()["games"] if g["id"] == i)


class Reading(Base):
    def test_facts_carry_their_source(self):
        c = self.look()
        a = self.card(c, "alpha")
        self.assertEqual((a["status"]["is"], a["status"]["file"], a["status"]["line"], a["status"]["date"]),
                         ("live", "alpha/CLAUDE.md", 4, "2026-11-20"))
        self.assertEqual([i["text"] for i in a["next"]["items"]], ["Fix the Duck* pond so it holds water.", "Then the reeds.", "By the shore"])
        self.assertEqual((a["next"]["file"], a["next"]["line"], a["next"]["date"]), ("alpha/HANDOFF.md", 4, "2026-11-19"))
        self.assertEqual(a["updated"], {"date": "2026-11-20", "file": "alpha/CLAUDE.md", "stated": True})
        g = c.game("alpha")
        self.assertEqual(g["problems"]["items"][0]["text"], "The pond leaks.")
        self.assertIn("Make ducks", g["stands"]["items"][0]["text"])
        self.assertEqual([p["in_notes"] for p in g["places"]], [True, False])

    def test_paused_line_wins_and_unknown_is_said(self):
        c = self.look()
        self.assertEqual((self.card(c, "beta")["status"]["is"], self.card(c, "beta")["status"]["date"]), ("paused", "2026-11-01"))
        g = self.card(c, "gamma")
        self.assertEqual(g["status"]["is"], "")
        self.assertIn("don't say", g["status"]["why"])
        self.assertEqual((g["next"]["items"], g["next"]["why"]), ([], "The notes don't name a next step."))
        self.assertFalse(g["updated"]["stated"])

    def test_a_new_pause_overrules_the_settings(self):
        c = self.look()
        self.b.note("alpha/CLAUDE.md", ALPHA.replace("# Alpha\n", "# Alpha\n**PAUSED by the owner, 2026-11-21.**\n"))
        self.assertEqual(self.card(self.look(c), "alpha")["status"]["is"], "paused")

    def test_a_file_of_its_own_can_say_the_pause(self):
        c = self.look()
        self.b.note("alpha/PAUSED.md", "\n# ALPHA IS PAUSED AGAIN (the owner, 2026-11-25: \"stop\")\n\nStart nothing.\n")
        a = self.card(self.look(c), "alpha")
        self.assertEqual((a["status"]["is"], a["status"]["file"], a["status"]["line"], a["status"]["date"]), ("paused", "alpha/PAUSED.md", 2, "2026-11-25"))
        self.assertNotIn("doubt", a["status"])
        self.assertIn("alpha/PAUSED.md", [f["rel"] for f in c.game("alpha")["files"]])
        self.b.note("alpha/CLAUDE.md", ALPHA.replace("2026-11-20", "2026-11-28"))
        self.assertIn("doubt", self.card(self.look(c), "alpha")["status"], "notes written later may know better")
        self.b.note("alpha/PAUSED.md", "Wait for the owner.\n")
        self.assertEqual(self.card(self.look(c), "alpha")["status"]["is"], "paused", "the name of the file says it")
        for over in ("# THE PAUSE IS OVER (2026-11-29)\n\nIt was PAUSED.\n", "# Alpha is no longer paused\n", ""):
            self.b.note("alpha/PAUSED.md", over)
            self.assertEqual(self.card(self.look(c), "alpha")["status"]["is"], "live", over)

    def test_a_pause_file_in_a_shared_folder_counts_for_nobody(self):
        self.b.note("beta/CLAUDE.md", "# Two games\nOne is live here.\n")
        self.b.note("beta/PAUSED.md", "# PAUSED: the second one\n")
        self.b.games = [game("one", "beta", status={"is": "live", "file": "CLAUDE.md", "quote": "One is live here"}), game("two", "beta")]
        c = self.look()
        self.assertEqual([self.card(c, "one")["status"]["is"], self.card(c, "two")["status"]["is"]], ["live", ""])

    def test_notes_that_changed_since_checkpoint_was_last_open_are_named(self):
        c = self.look()
        self.assertEqual(c.game("alpha")["changed"], [], "the first reading has nothing to compare with")
        c.reader.save()
        self.b.note("alpha/HANDOFF.md", HAND + "More.\n")
        self.b.note("alpha/HANDOFF-pond.md", "# Pond\n")
        d = self.look()
        self.assertEqual(sorted(d.game("alpha")["changed"]), ["alpha/HANDOFF-pond.md", "alpha/HANDOFF.md"])
        self.assertAlmostEqual(d.game("alpha")["before"], c.game("alpha")["read"], delta=1)
        self.assertEqual(d.game("gamma")["changed"], [])
        self.b.note("alpha/CLAUDE.md", ALPHA + "And more.\n")
        self.look(d)
        self.assertEqual(len(d.game("alpha")["changed"]), 3, "they stay named until Checkpoint closes")
        cache = d.reader.cache
        kept = json.loads(cache.read_text(encoding="utf-8"))
        cache.write_text(json.dumps({**kept, "version": reader.VERSION - 1}), encoding="utf-8")
        self.b.note("gamma/CLAUDE.md", "# Gamma\nJust a game, now bigger.\n")
        self.assertEqual(self.look().game("gamma")["changed"], ["gamma/CLAUDE.md"], "a reading of an older version still tells what the files were")

    def test_a_sentence_that_is_gone_is_not_believed(self):
        c = self.look()
        self.b.note("alpha/CLAUDE.md", ALPHA.replace("is live since May", "was changed"))
        s = self.card(self.look(c), "alpha")["status"]
        self.assertEqual(s["is"], "")
        self.assertIn("no longer has the line", s["why"])

    def test_quote_over_a_line_break(self):
        self.b.note("alpha/CLAUDE.md", ALPHA.replace("is live since May", "is\n  live   since May"))
        self.assertEqual(self.card(self.look(), "alpha")["status"]["line"], 4)

    def test_published_later(self):
        self.b.games[2]["status"] = {"is": "in progress", "file": "CLAUDE.md", "quote": "Just a game"}
        c = self.look()
        self.assertEqual(self.card(c, "gamma")["status"]["is"], "in progress")
        self.b.note("gamma/CLAUDE.md", "# Gamma\nJust a game.\n**Published 2026-11-30 by the owner**\n")
        self.assertEqual(self.card(self.look(c), "gamma")["status"]["is"], "live")

    def test_live_since(self):
        self.b.games[2]["status"] = {"is": "in progress", "file": "CLAUDE.md", "quote": "Just a game"}
        c = self.look()
        self.b.note("gamma/CLAUDE.md", "# Gamma\nJust a game.\nLast updated: 2026-12-30. **LIVE in all five places since 2026-12-29 08:48 (published by the user): Lobby 1077.**\n")
        self.assertEqual(self.card(self.look(c), "gamma")["status"]["is"], "live")

    def test_shared_folder_marker_counts_for_nobody(self):
        self.b.note("beta/CLAUDE.md", "# Two games\n**PAUSED**: the second one.\nOne is live here.\n")
        self.b.games = [game("one", "beta", status={"is": "live", "file": "CLAUDE.md", "quote": "One is live here"}), game("two", "beta")]
        c = self.look()
        self.assertEqual([self.card(c, "one")["status"]["is"], self.card(c, "two")["status"]["is"]], ["live", ""])

    def test_odd_files(self):
        self.b.note("alpha/HANDOFF.md", "\ufeff" + HAND.replace("\n", "\r\n"))
        self.b.note("gamma/HANDOFF-x.md", "")
        (self.b.root / "gamma/HANDOFF.md").write_bytes(b"\xff\xfe\x00# Handoff 2099-01-01\n\x80")
        c = self.look()
        self.assertEqual(self.card(c, "alpha")["next"]["line"], 4)
        self.assertFalse(self.card(c, "gamma")["updated"]["stated"], "a date in the future is not believed")
        self.assertEqual(self.b.logs, [])

    def test_half_written_keeps_the_last_reading(self):
        self.b.note("alpha/HANDOFF.md", HAND + "x\n" * 300)
        c = self.look()
        self.b.note("alpha/HANDOFF.md", "# Hand")
        a = self.card(self.look(c), "alpha")
        self.assertEqual((a["held"], len(a["next"]["items"])), ("HANDOFF.md", 3))
        a = self.card(self.look(c), "alpha")  # still like that on the next look: then it is the new text
        self.assertEqual((a["held"], a["next"]["items"]), ("", []))

    def test_missing_folder_and_root(self):
        self.b.games.append(game("gone", "nowhere"))
        c = self.look()
        self.assertEqual((self.card(c, "gone")["missing"], self.card(c, "gone")["next"]["why"]), (["nowhere"], "The game's folder isn't there."))
        os.rename(self.b.root, self.b.base / "away")
        self.look(c)
        self.assertIn("can't be found", c.state()["error"])
        self.assertEqual(self.card(c, "alpha")["status"]["is"], "live")

    def test_new_folders(self):
        self.b.ignored = {"Newone": "no game"}
        self.assertEqual(self.look().list()["unsorted"], [])
        self.b.ignored = {}
        (self.b.root / ".hidden").mkdir()
        self.assertEqual([u["folder"] for u in self.look().list()["unsorted"]], ["newone"])

    def test_new_folders_only_roblox_games(self):
        n = self.b.note
        n("noted/CLAUDE.md", "# New\nA Roblox game about boats. Studio is the source of truth.\n")
        n("ided/HANDOFF.md", "# New\nRoblox, place 111222333444777\n")
        n("placed/Game.rbxl", "x")
        n("videos/CLAUDE.md", "# Videos about Roblox\nShort clips.\n")
        n("music/CLAUDE.md", "# Music\nFL Studio project, take 111222333444777\n")
        n("empty/x/readme.txt", "x")
        self.assertEqual({u["folder"] for u in self.look().list()["unsorted"]}, {"newone", "noted", "ided", "placed"})

    def test_a_missing_folder_does_not_end_the_search(self):
        self.b.games += [game("deep", "aaa/deep"), game("other", "zzz/other")]  # aaa is not there at all
        self.b.note("zzz/other/CLAUDE.md", "# Other\n")
        self.b.note("zzz/fresh/default.project.json", "{}")
        self.assertEqual({u["folder"] for u in self.look().list()["unsorted"]}, {"newone", "zzz/fresh"})
        self.assertEqual([("aaa" in x, "FileNotFoundError" in x) for x in self.b.logs if "new games" in x], [(True, True)])

    def fails(self, c, broken):
        real = c.reader.game

        def game_(root, g, shared):
            if g["id"] in broken:
                raise RuntimeError("odd notes")
            return real(root, g, shared)
        c.reader.game = game_

    def test_one_game_that_fails_does_not_end_the_look(self):
        c, broken = self.b.control(), {"alpha"}
        self.fails(c, broken)
        self.look(c)
        s = c.state()
        self.assertEqual((s["reading"], s["looked"] > 0), (False, True))
        self.assertIn("Could not be read: Alpha.", s["error"])
        self.assertEqual([self.card(c, i)["status"]["is"] or self.card(c, i)["status"]["why"] for i in ("alpha", "beta")], ["Not read yet.", "paused"])
        self.assertEqual([u["folder"] for u in c.list()["unsorted"]], ["newone"])
        said = [x for x in self.b.logs if "Alpha could not be read" in x]
        self.assertEqual((len(said), "Traceback" in said[0], "RuntimeError: odd notes" in said[0]), (1, True, True))
        broken.clear()
        self.look(c)
        self.assertEqual((c.state()["error"], self.card(c, "alpha")["status"]["is"]), ("", "live"))
        broken.add("alpha")  # what was read stays
        self.look(c)
        self.assertEqual(self.card(c, "alpha")["status"]["is"], "live")

    def test_a_look_that_breaks_off_is_over_and_said(self):
        c = self.look()
        with mock.patch.object(reader, "shared_ids", side_effect=RuntimeError("odd")), self.assertRaises(RuntimeError):
            c.look()
        s = c.state()
        self.assertEqual((s["reading"], "broke off" in s["error"]), (False, True))
        self.look(c)
        self.assertEqual(c.state()["error"], "")
        with mock.patch.object(reader, "unsorted", side_effect=RuntimeError("odd folder")):
            self.look(c)
        self.assertEqual((c.state()["error"], [u["folder"] for u in c.list()["unsorted"]]), ("", ["newone"]))
        self.assertTrue(any("RuntimeError: odd folder" in x for x in self.b.logs))

    def test_only_reads_and_reads_once(self):
        def state():
            return {str(p): (hashlib.md5(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns) for p in self.b.root.rglob("*") if p.is_file()}
        before = state()
        c = self.look()
        opened, real = [], c.reader.open_note
        c.reader.open_note = lambda *a: opened.append(a[1]["rel"]) or real(*a)
        rev = c.state()["rev"]
        self.look(c)
        self.assertEqual((opened, c.state()["rev"]), ([], rev))
        self.b.note("beta/CLAUDE.md", "# Beta\nchanged\n")
        self.look(c)
        self.assertEqual(opened, ["beta/CLAUDE.md"])
        now = state()
        self.assertEqual({k: v for k, v in now.items() if "beta" not in k}, {k: v for k, v in before.items() if "beta" not in k})

    def test_the_next_start_shows_the_last_reading_at_once(self):
        self.look()
        c = self.b.control()
        self.assertEqual(self.card(c, "alpha")["status"]["is"], "live")
        (self.b.data / "read.json").write_text("{ broken")
        self.assertEqual(self.card(self.b.control(), "alpha")["status"]["why"], "Not read yet.")

    def test_old_is_marked(self):
        self.b.note("alpha/HANDOFF.md", HAND.replace("2026-11-19", "2026-10-01"))
        self.assertTrue(self.card(self.look(), "alpha")["next"]["old"])

    def test_dates_never_from_the_future(self):
        self.assertEqual(reader.dates("2026-02-30 2026-01-05 2027-01-01", dt.date(2026, 6, 1)), ["2026-01-05"])


class Settings(Base):
    def test_a_mistake_keeps_the_last_list(self):
        c = self.look()
        for bad, words in (("{ oops", "line 1"), ('{"root": "x", "games": [{"id": "A"}]}', "usable"),
                           (json.dumps({"root": "x", "games": [game("a", "../../x")]}), "not a folder"),
                           (json.dumps({"root": "x", "games": [game("a", "C:/Windows")]}), "not a folder"),
                           (json.dumps({"root": "x", "games": [game("a", "x", places=[{"id": "1+launch", "name": "x"}])]}), "plain number"),
                           (json.dumps({"root": "x", "games": [game("a", "x", places=5)]}), "“a” “places” has to be a list"),
                           (json.dumps({"root": "x", "games": [game("a", "x", also=5)]}), "“a” “also” has to be a list"),
                           (json.dumps({"root": "x", "games": [game("a", "x", also="Other")]}), "“a” “also” has to be a list"),
                           (json.dumps({"root": "x", "games": [game("a", "x", files="CLAUDE.md")]}), "“a” “files” has to be a list"),
                           (json.dumps({"root": "x", "games": [game("a", "x", folder_notes=["old"])]}), "“folder_notes” has to look like"),
                           (json.dumps({"root": "x", "games": [game("a", "x"), game("a", "y")]}), "two games")):
            c.reg.path.write_text(bad, encoding="utf-8")
            self.assertEqual(Registry(c.reg.path).games, [], "a start with this file still opens")
            self.look(c)
            self.assertIn(words, c.state()["error"])
            self.assertEqual(len(c.list()["games"]), 3)
        self.b.write()
        self.look(c)
        self.assertEqual(c.state()["error"], "")

    def test_the_real_file(self):
        r = Registry(__import__("pathlib").Path(__file__).parent.parent / "games.json")
        self.assertEqual(r.error, "")
        self.assertGreater(len(r.games), 20)
        for g in r.games:
            for p in g["places"]:
                self.assertRegex(studio_link(p["id"], p["universe"]),
                                 r"^roblox-studio:1\+launchmode:edit\+task:EditPlace\+placeId:\d{6,18}(\+universeId:\d{6,18})?$")


class Own(Base):
    def test_wins_and_survives_a_restart(self):
        c = self.look()
        self.assertTrue(c.save("alpha", {"status": "paused", "name": "Ducks!", "next": "Sleep", "note": "n\nn"})["ok"])
        c.do("pin", "alpha", "")
        for c in (c, self.look()):
            a = self.card(c, "alpha")
            self.assertEqual((a["status"]["is"], a["name"], a["next"]["items"][0]["text"], a["pinned"], a["read_status"]["is"]),
                             ("paused", "Ducks!", "Sleep", True, "live"))
        c.save("alpha", {"status": "", "name": " ", "next": ""})
        a = self.card(c, "alpha")
        self.assertEqual((a["status"]["is"], a["name"], len(a["next"]["items"]), a["note"]), ("live", "Alpha", 3, "n\nn"))

    def test_damaged_file_is_set_aside(self):
        c = self.look()
        c.save("alpha", {"name": "One"})
        c.save("alpha", {"name": "Two"})
        (self.b.data / "mine.json").write_text("{ broken")
        m = Mine(self.b.data)
        self.assertEqual(m.of("alpha")["name"]["v"], "One")
        self.assertIn("damaged", m.error)
        self.assertEqual([p.read_text() for p in self.b.data.glob("mine-damaged-*.json")], ["{ broken"])

    def test_not_saved_is_said(self):
        c = self.look()
        (self.b.data / "mine.tmp").mkdir()
        self.assertFalse(c.save("alpha", {"name": "One"})["ok"])
        self.assertEqual(self.card(c, "alpha")["name"], "Alpha")


class Cut(BaseException):
    """The PC goes off or the program is ended: nothing after this point runs."""


@contextlib.contextmanager
def broken(at, error, again=False):
    """Every step a save makes on the disk is counted; number `at` goes wrong half done (again: and all after it)."""
    n, real = [0], {"open": open, "replace": os.replace, "fsync": os.fsync}

    def step(half=lambda: None):
        n[0] += 1
        if n[0] == at or (again and n[0] > at):
            half()
            raise error

    def replace(*a):
        step()
        real["replace"](*a)
        if isinstance(error, Cut):  # or just after it
            step()

    class File:
        def __init__(self, *a, **k):
            step()
            self.f = real["open"](*a, **k)

        def __enter__(self):
            return self

        def __exit__(self, *a):
            self.f.close()

        def write(self, text):
            step(lambda: self.f.write(text[:len(text) // 2]))
            self.f.write(text)

        def flush(self):
            self.f.flush()

        def fileno(self):
            return self.f.fileno()
    with mock.patch.object(mine, "open", File, create=True), mock.patch.object(os, "replace", replace), \
            mock.patch.object(os, "fsync", lambda f: (step(), real["fsync"](f))), mock.patch.object(time, "sleep", lambda s: None):
        yield n


@contextlib.contextmanager
def held(path):
    """Another program has the file open for itself alone: nobody can read, replace or rename it."""
    k = ctypes.WinDLL("kernel32")
    k.CreateFileW.restype, k.CreateFileW.argtypes = ctypes.c_void_p, [ctypes.c_wchar_p] + [ctypes.c_uint32] * 2 + [ctypes.c_void_p] + [ctypes.c_uint32] * 2 + [ctypes.c_void_p]
    h = k.CreateFileW(str(path), 0x80000000, 0, None, 3, 0, None)
    assert h != ctypes.c_void_p(-1).value, "not held"
    free = lambda: k.CloseHandle(ctypes.c_void_p(h))
    try:
        yield free
    finally:
        free()


class Saving(Base):
    """His entries survive a save that fails or is cut off anywhere."""

    def two(self):
        d = Path(self.b.base) / f"saves{time.monotonic_ns()}"
        d.mkdir()
        m = Mine(d)
        self.assertTrue(m.save("alpha", {"name": "One"}) and m.save("alpha", {"name": "Two"}))
        return d, m

    def name(self, x):
        got = x.of("alpha") if isinstance(x, Mine) else Mine._load(x)["alpha"]
        return got["name"]["v"]

    def test_cut_off_at_every_step(self):
        for at in range(1, 30):
            d, m = self.two()
            with broken(at, Cut()) as n, contextlib.suppress(Cut):
                m.save("alpha", {"name": "Three"})
            if n[0] < at:
                break
            again = Mine(d)
            self.assertIn(self.name(again), ("Two", "Three"), at)
            self.assertEqual(again.error, "", at)
            self.assertIn(self.name(d / "mine-before.json"), ("One", "Two"), at)  # and the spare is whole at every moment
            was = self.name(again)
            self.assertEqual(was, "Three" if at == 10 else "Two", at)
            self.assertTrue(again.save("alpha", {"name": "Four"}))
            self.assertEqual((self.name(Mine(d)), self.name(d / "mine-before.json")), ("Four", was), at)
        self.assertEqual(at, 11)  # open, write, to the disk, before and after it is put in place: for the spare, then for mine.json

    def test_fails_at_every_step(self):
        for error in (OSError("disk full"), PermissionError("held")):
            for again in (False, True):
                for at in range(1, 9):
                    d, m = self.two()
                    with broken(at, error, again):
                        ok = m.save("alpha", {"name": "Three"})
                    spare_fails = not (isinstance(error, PermissionError) and at == 4) and at <= 4  # a held file is tried again
                    self.assertEqual(ok, not again and (at <= 4 or (isinstance(error, PermissionError) and at == 8)), at)
                    self.assertEqual("so it is older" in m.notice, ok and spare_fails, at)
                    self.assertEqual((self.name(m), self.name(Mine(d))), ("Three",) * 2 if ok else ("Two",) * 2, at)
                    self.assertIn(self.name(d / "mine-before.json"), ("One", "Two"), at)

    def test_missing_file_takes_the_spare(self):
        d, _ = self.two()
        (d / "mine.json").unlink()
        m = Mine(d)
        self.assertEqual(self.name(m), "One")
        self.assertIn("missing", m.error)
        self.assertTrue(m.save("alpha", {"next": "Go on"}))
        self.assertEqual((self.name(Mine(d)), self.name(d / "mine-before.json")), ("One", "One"))
        self.assertEqual(Mine(d / "nothing here").error, "")  # a first start says nothing

    def test_a_damaged_file_never_replaces_the_spare(self):
        d, m = self.two()
        (d / "mine.json").write_text("{ broken")
        self.assertTrue(m.save("alpha", {"name": "Three"}))
        self.assertEqual((self.name(Mine(d)), self.name(d / "mine-before.json")), ("Three", "One"))

        kept = [p.read_text() for p in d.glob("mine-damaged-*.json")]
        self.assertEqual((kept, "mine-damaged-" in m.notice), (["{ broken"], True))  # the damaged one is kept, and named

    def test_a_damaged_file_is_named_when_the_spare_is_held(self):
        d, _ = self.two()
        (d / "mine.json").write_text("{ broken")
        with held(d / "mine-before.json"):
            m = Mine(d)
            self.assertFalse(m.save("alpha", {"note": "x"}))
            self.assertEqual((d / "mine.json").read_text(), "{ broken")  # nothing is moved until the spare could be read
        self.assertTrue(m.save("alpha", {"note": "x"}))
        kept = [p.name for p in d.glob("mine-damaged-*.json")]
        self.assertEqual(len(kept), 1)
        self.assertIn(kept[0], m.error)
        self.assertEqual((self.name(Mine(d)), (d / kept[0]).read_text()), ("One", "{ broken"))

    def test_a_held_spare_does_not_lose_an_entry(self):
        self.assertTrue(Mine(self.b.data).save("alpha", {"name": "One"}) and Mine(self.b.data).save("alpha", {"name": "Two"}))
        c = self.look()
        with held(self.b.data / "mine-before.json"):
            self.assertTrue(c.save("alpha", {"name": "Three"})["ok"])
            self.assertIn("mine-before.json) could not be renewed, so it is older", c.state()["error"])
        self.assertEqual((self.name(self.b.data / "mine.json"), self.name(self.b.data / "mine-before.json")), ("Three", "One"))
        self.assertTrue(any("mine-before.json was not renewed: PermissionError" in x for x in self.b.logs))
        self.assertTrue(c.save("alpha", {"name": "Four"})["ok"])
        self.assertEqual((c.state()["error"], self.name(self.b.data / "mine-before.json")), ("", "Three"))

    def test_two_damaged_files_are_both_kept(self):
        d, _ = self.two()
        for n in ("mine.json", "mine-before.json"):
            (d / n).write_text("{ broken " + n)
        m = Mine(d)
        self.assertTrue(m.save("alpha", {"name": "New"}) and m.save("alpha", {"name": "Newer"}))
        kept = {p.name: p.read_text() for p in d.glob("*-damaged-*.json")}
        self.assertEqual(sorted(kept.values()), ["{ broken mine-before.json", "{ broken mine.json"])
        self.assertTrue(all(n in m.error for n in kept), m.error)

    def test_a_held_file_is_not_an_empty_one(self):
        d, _ = self.two()
        with held(d / "mine.json"):
            m = Mine(d)
            self.assertEqual(self.name(m), "One")  # shown meanwhile
            self.assertIn("can't be read", m.error)
            self.assertFalse(m.save("alpha", {"note": "x"}))
        self.assertEqual((self.name(d / "mine.json"), self.name(d / "mine-before.json"), len(list(d.iterdir()))), ("Two", "One", 2))
        self.assertTrue(m.save("alpha", {"note": "x"}))
        self.assertEqual((self.name(Mine(d)), Mine(d).of("alpha")["note"]["v"], m.error), ("Two", "x", ""))
        (d / "mine.json").unlink()
        with held(d / "mine-before.json"):
            m = Mine(d)
            self.assertFalse(m.save("alpha", {"name": "Worse"}))
        self.assertEqual(self.name(d / "mine-before.json"), "Two")

    def test_settings_that_cannot_be_read_are_not_empty(self):
        w = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())
        p = self.b.data / "settings.json"
        self.assertEqual(w._read("settings.json"), {})
        self.assertTrue(w.look_save(theme="light") and w.look_save(sort="name"))
        with held(p):
            self.assertRaises(OSError, w._read, "settings.json")
            self.assertFalse(w.look_save(reduce_motion=True))
            again = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())  # starts with the usual look
            self.assertEqual((again.theme, again.sort), ("dark", "updated"))
        self.assertEqual(json.loads(p.read_text()), {"theme": "light", "sort": "name"})
        with held(p) as free:
            threading.Timer(0.3, free).start()  # for a moment only
            self.assertTrue(again.look_save(reduce_motion=True))
        self.assertEqual(json.loads(p.read_text()), {"theme": "light", "sort": "name", "reduce_motion": True})
        p.write_text("{ broken")
        self.assertEqual(w._read("settings.json"), {})
        self.assertEqual((self.b.data / "settings.json.damaged").read_text(), "{ broken")


class Opening(Base):
    def test_links(self):
        c = self.look()
        self.assertTrue(c.do("studio", "alpha", "111222333444555")["ok"])
        link = "roblox-studio:1+launchmode:edit+task:EditPlace+placeId:111222333444555+universeId:7770001"
        self.assertEqual(self.b.links, [link])
        self.assertIn("already", c.do("studio", "alpha", "111222333444555")["say"])
        self.assertEqual(self.b.links, [link])
        for g, p in (("alpha", "999"), ("alpha", "111222333444555+x"), ("beta", "111222333444555"), ("nope", "1"), ("alpha", "")):
            self.assertFalse(c.do("studio", g, p)["ok"])
        self.assertEqual(self.b.links, [link])
        for bad in ("1", 5, -1, True, 10 ** 18, 1.5):
            self.assertRaises(ValueError, studio_link, bad)
        self.assertEqual(studio_link(123456), "roblox-studio:1+launchmode:edit+task:EditPlace+placeId:123456")

    def test_no_studio(self):
        r = self.look(studio=lambda: False).do("studio", "alpha", "111222333444555")
        self.assertEqual((r["ok"], self.b.links), (False, []))
        self.assertIn("isn't set up", r["say"])

    def test_folders_and_files(self):
        c = self.look()
        self.assertTrue(c.do("folder", "alpha", "0")["ok"])
        self.assertTrue(c.do("new_folder", "", "newone")["ok"])
        for a, g, x in (("folder", "alpha", "1"), ("folder", "alpha", "-1"), ("new_folder", "", "alpha"), ("new_folder", "", ".."), ("folder", "", "0")):
            self.assertFalse(c.do(a, g, x)["ok"])
        self.assertEqual(self.b.folders, [self.b.root / "alpha", self.b.root / "newone"])
        c.do("settings", "", "")
        self.assertEqual(self.b.texts, [c.reg.path])
        f = c.file("alpha", "alpha/HANDOFF.md", 4)
        self.assertEqual((f["ok"], f["lines"][0], f["from"]), (True, "# Handoff, 2026-11-19", 1))
        for rel in ("beta/CLAUDE.md", "../data/mine.json", "alpha/../beta/CLAUDE.md", "C:/Windows/win.ini", "newone/readme.txt", ""):
            self.assertFalse(c.file("alpha", rel, 0)["ok"], rel)

    def test_the_two_roblox_pages(self):
        hub, page = "https://create.roblox.com/dashboard/creations/experiences/%s/overview", "https://www.roblox.com/games/%s"
        self.b.games[0]["places"].append({"id": 111222333444557, "name": "Other game's", "universe": 7770002})
        self.b.games[1]["universe"] = 7770003  # no places: only the Creator Hub's page can be known
        c = self.look()
        for a, g, x, want in (("hub", "alpha", "", hub % 7770001), ("hub", "alpha", "111222333444556", hub % 7770001), ("page", "alpha", "", page % 111222333444555),
                              ("page", "alpha", "111222333444556", page % 111222333444555),  # a game's page is its start place's
                              ("hub", "alpha", "111222333444557", hub % 7770002), ("page", "alpha", "111222333444557", page % 111222333444557), ("hub", "beta", "", hub % 7770003)):
            self.assertTrue(c.do(a, g, x)["ok"], (a, g, x))
            self.assertEqual(self.b.links.pop(), want)
        for a, g, x in (("page", "beta", ""), ("hub", "gamma", ""), ("page", "gamma", ""), ("hub", "nope", ""), ("page", "alpha", "999"), ("hub", "alpha", "7770001"),
                        ("page", "alpha", "111222333444555/../x"), ("hub", "beta", "111222333444555"), ("page", "", "")):
            self.assertFalse(c.do(a, g, x)["ok"], (a, g, x))
        self.assertEqual(self.b.links, [])
        for bad in ("7770001", "1/../x", 5, -7770001, True, 10 ** 18, 7770001.0, None):
            for what in ("hub", "page"):
                self.assertRaises(ValueError, web_page, what, bad)
        self.assertEqual([self.card(c, i)["universe"] for i in ("alpha", "beta", "gamma")], ["7770001", "7770003", ""])

    def test_never_in_edge(self):
        r = self.look(edge=lambda: True).do("hub", "alpha", "")
        self.assertEqual((r["ok"], self.b.links), (False, []))
        self.assertIn("Edge", r["say"])

    def test_an_odd_id_never_gets_into_the_list(self):
        c = self.look()
        for odd in ("7770001", "7770001/x", 77.5, True, -5):
            self.b.games[0]["universe"] = odd
            self.b.write()
            self.look(c)
            self.assertIn("universe has to be a plain number", c.error())
            self.assertEqual(self.card(c, "alpha")["universe"], "7770001")

    def test_what_can_be_copied(self):
        g = self.card(self.look(), "alpha")
        self.assertEqual(g["places"], [{"id": "111222333444555", "name": "Pond", "universe": "7770001"}, {"id": "111222333444556", "name": "Lab", "universe": "7770001"}])
        self.assertEqual(g["paths"], [{"path": str(self.b.root / "alpha"), "gone": False}])

    def test_long_file_in_parts(self):
        self.b.note("gamma/HANDOFF.md", "\n".join(f"line {i}" for i in range(1, 9001)))
        c = self.look()
        a, z = c.file("gamma", "gamma/HANDOFF.md", 0), c.file("gamma", "gamma/HANDOFF.md", 8000)
        self.assertEqual((a["from"], len(a["lines"]), a["total"]), (1, 3000, 9000))
        self.assertEqual(z["lines"][8000 - z["from"]], "line 8000")


class LastPlace(Base):
    LAB, POND = "111222333444556", "111222333444555"

    def last(self, c, i="alpha"):
        return (self.card(c, i)["last"] or {}).get("id")

    def test_kept_over_a_restart_per_game(self):
        self.b.games[1]["places"] = [{"id": 222222222222, "name": "Shed", "start": True}, {"id": 333333333333, "name": "Barn"}]
        c = self.look()
        self.assertEqual((self.last(c), self.card(c, "alpha")["start"]["id"]), (None, self.POND))
        rev = c.state()["rev"]
        c.do("studio", "alpha", self.LAB)
        self.assertGreater(c.state()["rev"], rev)  # so the page draws the card again
        c.do("studio", "beta", "333333333333")
        self.assertEqual((self.last(c), self.last(c, "beta"), self.last(c, "gamma")), (self.LAB, "333333333333", None))
        c = self.look(self.b.control())  # a new start
        self.assertEqual((self.last(c), self.last(c, "beta"), c.game("alpha")["last"]["name"]), (self.LAB, "333333333333", "Lab"))
        self.assertFalse((self.b.data / "mine.json").exists())  # not among his entries

    def test_only_what_really_opened(self):
        def no(_link):
            raise OSError(5, "made up")
        c = self.look(open_link=no)
        self.assertFalse(c.do("studio", "alpha", self.LAB)["ok"])
        self.assertIsNone(self.last(c))
        c = self.look(self.b.control(studio=lambda: False))
        c.do("studio", "alpha", self.LAB)
        c.do("hub", "alpha", self.LAB)
        self.assertIsNone(self.last(c))

    def test_a_place_that_is_gone_is_forgotten(self):
        c = self.look()
        c.do("studio", "alpha", self.LAB)
        places = self.b.games[0]["places"]
        (self.b.base / "games.json").write_text("{ oops")
        self.assertEqual(self.last(self.look(c)), self.LAB)  # a typing mistake forgets nothing
        self.b.games[0]["places"] = places[:1]
        self.b.write()
        self.assertIsNone(self.last(self.look(c)))
        self.b.games[0]["places"] = places
        self.b.write()
        self.assertIsNone(self.last(self.look(c)))
        self.assertIsNone(self.last(self.look(self.b.control())))

    def test_a_damaged_or_held_file(self):
        p = self.b.data / "last.json"
        for text in ("{ oops", "[]", '{"games": 5}', "\u00ff"):
            p.write_bytes(text.encode("latin-1"))
            c = self.look(self.b.control())
            self.assertIsNone(self.last(c))
            self.assertEqual(p.with_name("last.json.damaged").read_bytes(), text.encode("latin-1"))
        p.write_text(json.dumps({"games": {"alpha": {"place": "x", "at": 1}, "beta": 5, "../x": {"place": 1, "at": 1}, "gamma": {"place": True, "at": 1}}}))
        self.assertEqual(Last(self.b.data).games, {})
        text = json.dumps({"games": {"alpha": {"place": int(self.LAB), "at": 1.0}, "beta": {"place": 5, "at": 1.0}}})
        p.write_text(text)
        with held(p):
            l = Last(self.b.data)
            self.assertEqual((l.of("alpha"), l.unread), (0, True))
            l.opened("alpha", int(self.POND))
        self.assertEqual(p.read_text(), text)  # there but not readable: not saved over
        l.opened("gamma", 7)
        self.assertEqual({k: v["place"] for k, v in json.loads(p.read_text())["games"].items()}, {"alpha": int(self.POND), "beta": 5, "gamma": 7})


    def test_when_he_opened_a_game(self):
        c = self.look()
        self.assertEqual(self.card(c, "alpha")["opened"], 0)
        c.do("studio", "alpha", self.LAB)
        at, rev = self.card(c, "alpha")["opened"], c.state()["rev"]
        self.assertAlmostEqual(at, time.time(), delta=5)
        c.opened.clear()
        time.sleep(0.02)
        c.do("studio", "alpha", self.LAB)  # the same place again: another moment, so the page has to know
        self.assertGreater(self.card(c, "alpha")["opened"], at)
        self.assertGreater(c.state()["rev"], rev)
        self.assertGreater(self.card(self.look(self.b.control()), "alpha")["opened"], at)


class OldNext(Base):
    'Details left out.'

    def own(self, text, *day):
        at = time.mktime((*day, 12, 0, 0, 0, 0, -1))
        (self.b.data / "mine.json").write_text(json.dumps({"games": {"alpha": {"next": {"v": text, "at": at}}}}))
        return at

    def test_said_only_when_it_is_older_and_another(self):
        for text, day, want in (("Mine", (2026, 11, 18), "2026-11-19"), ("Mine", (2026, 11, 19), None), ("Mine", (2026, 12, 1), None),
                                ("Fix the Duck* pond so it holds water.", (2026, 11, 1), None)):
            self.own(text, *day)
            newer = self.card(self.look(), "alpha")["newer"]
            self.assertEqual(newer and newer["date"], want, (text, day))
        self.assertIsNone(self.card(self.look(), "beta")["newer"])  # nothing of his own
        (self.b.data / "mine.json").write_text(json.dumps({"games": {"beta": {"next": {"v": "Mine", "at": 1.0}}}}))
        self.assertIsNone(self.card(self.look(), "beta")["newer"])  # the notes name none

    def test_use_the_notes_and_undo(self):
        at = self.own("Mine", 2026, 11, 1)
        c = self.look()
        disk = lambda: json.loads((self.b.data / "mine.json").read_text())["games"].get("alpha", {}).get("next")
        rev = c.state()["rev"]
        self.assertTrue(c.do("use_notes", "alpha", "")["ok"])
        self.assertGreater(c.state()["rev"], rev)
        self.assertEqual((disk(), self.card(c, "alpha")["next"].get("own"), self.card(c, "alpha")["newer"]), (None, None, None))
        self.assertFalse(c.do("use_notes", "alpha", "")["ok"])  # none left
        self.assertTrue(c.do("undo_notes", "alpha", "")["ok"])
        self.assertEqual(disk(), {"v": "Mine", "at": at})
        self.assertFalse(c.do("undo_notes", "alpha", "")["ok"])  # once
        c.do("use_notes", "alpha", "")
        c.save("alpha", {"next": "Newer"})
        self.assertFalse(c.do("undo_notes", "alpha", "")["ok"])
        self.assertEqual(disk()["v"], "Newer")
        self.assertFalse(c.do("use_notes", "alpha", "")["ok"])  # his is the newer one now, so it stays
        self.assertEqual(disk()["v"], "Newer")

    def test_not_saved_is_said(self):
        self.own("Mine", 2026, 11, 1)
        c = self.look()
        (self.b.data / "mine.tmp").mkdir()
        self.assertFalse(c.do("use_notes", "alpha", "")["ok"])
        self.assertEqual(self.card(c, "alpha")["next"]["items"][0]["text"], "Mine")


class Words(Base):
    def test_names_are_never_wrong(self):
        self.b.games[1].update(name="Zorvath\u2019s Rise 2", also=["Old-Quimble"], places=[{"id": 222222222222, "name": "Grumblecave [TEST]"}])
        w = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())
        self.assertLessEqual({"Zorvath\u2019s", "Rise", "Old", "Quimble", "Grumblecave", "Pond"}, w.own_words())
        w.control.save("alpha", {"name": "Snarfblat"})
        self.assertIn("Snarfblat", w.own_words())

    def test_add_and_remove(self):
        w = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())
        self.assertTrue(w.own_word("Blorp", True) and w.own_word("aaa", True) and w.own_word("Pond", False))
        self.assertEqual(w._read("words.json"), {"words": ["aaa", "Blorp"], "not": ["pond"]})
        again = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())
        self.assertTrue({"aaa", "Blorp"} <= again.own_words() and "Pond" not in again.own_words())
        self.assertTrue(again.own_word("blorp", False) and again.own_word("Pond", True))
        self.assertEqual(again._read("words.json"), {"words": ["aaa", "Pond"], "not": []})
        with held(self.b.data / "words.json"):
            self.assertFalse(again.own_word("ccc", True))
        for text in ("{ oops", '{"words": null}', '{"words": [1, {}], "not": null}'):
            (self.b.data / "words.json").write_text(text)
            self.assertIn("Pond", again.own_words(), text)


class Page(Base):
    def test_only_the_listed_calls(self):
        w = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())
        msg = lambda n, *a: w.allowed(n, json.loads(json.dumps(list(a))))  # which names there are at all: window_check
        for ok in (("mq_list",), ("mq_state",), ("mq_game", "alpha"), ("mq_file", "alpha", "alpha/CLAUDE.md", 0), ("mq_do", "alpha", "pin", ""),
                   ("mq_do", "-", "refresh", ""), ("mq_do", "alpha", "hub", ""), ("mq_do", "alpha", "page", "111222333444555"), ("mq_save", "alpha", {"note": "\"\\\n\u00e9" * 1000, "status": "paused"}), ("mq_set", "sort", SORTS[1]), ("mq_set", "sort", "opened"), ("mq_do", "alpha", "use_notes", ""),
                   ("win_theme", "light"), ("win_motion", True), ("win_fullscreen",), ("win_drag", "move")):
            self.assertIs(msg(*ok), True, ok[0])
        for bad in (("mq_list", 1), ("mq_game",), ("mq_game", "../x"), ("mq_game", 1), ("mq_file", "alpha", "x", "0"), ("mq_file", "alpha", "x", True),
                    ("mq_file", "alpha", "x", -1), ("mq_do", "alpha", "run", ""), ("mq_do", "alpha", ["pin"], ""), ("mq_do", "alpha", "studio", 5), ("mq_do", "alpha", "hub", 7770001), ("mq_do", "alpha", "web", ""),
                    ("mq_save", "alpha", {}), ("mq_save", "alpha", {"places": "x"}), ("mq_save", "alpha", {"status": "great"}),
                    ("mq_save", "alpha", {"note": "x" * 4001}), ("mq_save", "alpha", {"note": 1}), ("mq_set", "theme", "light"), ("mq_set", "hwnd", "1"), ("win_theme", "x"), ("win_motion", 1), ("win_fullscreen", True),
                    ("_win",), ("look_save",), ("__class__",), ("win_drag", "s"), ("evaluate_js", "1")):
            self.assertIs(msg(*bad), False, bad)
        for name in ("mq_list", "win_state", None, 1, "", "[]", ["mq_list"], {}):
            for args in (None, "", "[]", {}, 0, *([[]] if name not in ("mq_list", "win_state") else [])):
                self.assertIs(w.allowed(name, args), False, (name, args))

    def test_notes_cannot_end_the_script(self):
        self.b.note("gamma/HANDOFF.md", "# Handoff\n## Next steps\n- </script><script>window.pwned=1</script>\n")
        w = Window(self.b.write(), self.b.data, hidden=True, control_kw=self.b.seams())
        w.control.look()
        self.assertEqual(w.page().count("</script>"), 4)  # the page's own four


class Name(unittest.TestCase):
    def test_one_name_everywhere_he_looks(self):
        top = Path(reader.__file__).resolve().parent.parent
        app = json.loads((top / "games.json").read_text(encoding="utf-8"))["app"]
        self.assertEqual((app["name"], app["app_id"]), ("Checkpoint", "Marquee.Desktop.2"))  # a second start finds the window by the id; the number went up with the new icon
        self.assertEqual(json.loads((top / "overarch-entry.json").read_text(encoding="utf-8"))["name"], app["name"])
        self.assertEqual([p.name for p in top.glob("*.lnk")], ["Checkpoint.lnk"])
        for f in [top / "Marquee.pyw", *(top / "marquee").glob("*.py"), *(top / "marquee" / "page").iterdir()]:
            if f.is_file():
                left = re.sub(r"Marquee\.(pyw|Desktop)|OLD = .*", "", f.read_text(encoding="utf-8"))
                self.assertNotIn("Marquee", left, f.name)

    def test_a_list_that_names_no_icon_gets_checkpoints_own(self):
        b = Bench()
        self.addCleanup(b.clean)
        (b.base / "games.json").write_text(json.dumps({"app": {"name": "Checkpoint", "icon": ""}, "games": []}), encoding="utf-8")
        for path in (b.base / "games.json", b.base / "not-there.json"):
            icon = Registry(path).app["icon"]
            self.assertTrue((window.ROOT / icon).is_file(), (path.name, icon))

    def test_the_shortcut_takes_over_from_the_old_name(self):
        from marquee import make_shortcut as ms
        b = Bench()
        self.addCleanup(b.clean)
        def games(name):
            (b.base / "games.json").write_text(json.dumps({"app": {"name": name, "icon": "x.ico", "app_id": "Marquee.SelfTest"}}), encoding="utf-8")
        def names():
            return sorted(p.name for p in b.base.glob("*.lnk"))
        games("Marquee")
        old = ms.main(b.base)
        games("Checkpoint")
        ms.main(b.base)
        self.assertEqual(names(), ["Checkpoint.lnk"])
        ms.ps(f"$s=(New-Object -ComObject WScript.Shell).CreateShortcut({ms.q(old)});$s.TargetPath='C:\\Windows\\notepad.exe';$s.Save()")
        ms.main(b.base)
        self.assertEqual(names(), ["Checkpoint.lnk", "Marquee.lnk"])  # somebody else's is never touched


class Pieces(unittest.TestCase):
    def test_a_piece_of_a_list_reads_as_a_step(self):
        got = reader.items(list(enumerate(["Still open, per the design page:", "- the final cat design (a plain one stands in);", "- voice lines; and",
                                           "- a second map.", "", "Next: ask the owner,", "", "- next is playtesting", "- `rojo build` first", "- docs/plan.md, step 2",
                                           "- Wave 2:"], 1)))
        self.assertEqual([i["text"] for i in got], ["Still open, per the design page:", "The final cat design (a plain one stands in)", "Voice lines",
                                                    "A second map.", "Ask the owner", "Next is playtesting", "rojo build first", "docs/plan.md, step 2", "Wave 2:"])
        self.assertEqual([i.get("card") for i in got[:4]], [None, "Still open, per the design page: the final cat design (a plain one stands in)", None, None])
        self.assertEqual([bool(i.get("head")) for i in got], [True] + [False] * 8)


class Figures(unittest.TestCase):
    def test_newest_day_read_only(self):
        b = Bench()
        self.addCleanup(b.clean)
        p = b.base / "f.db"
        db = sqlite3.connect(p)
        db.execute("create table games(game text, universe_id text, name text, added text, note text)")
        db.execute("create table daily(game text, date text, metric text, dim text, value real, source text, at text, flag text, imp text)")
        db.execute("insert into games values('duck','7770001','Duck','','')")
        for d, v in (("2026-11-01", 5), ("2026-11-02", 9)):
            db.execute("insert into daily values('duck',?,'visits_total','',?,'','','','')", (d, v))
        db.commit()
        db.close()
        before = p.read_bytes()
        self.assertEqual(figures.read(p)["7770001"], {"universe": "7770001", "date": "2026-11-02", "rows": [["Visits in total", 9]]})
        self.assertEqual((p.read_bytes(), figures.read(b.base / "none.db"), figures.read(None)), (before, {}, {}))
        b.usual()
        b.figures = p
        c = b.control()
        c.look()
        self.assertEqual((c.game("alpha")["figures"]["date"], c.game("beta")["figures"]), ("2026-11-02", None))
        # another game's figures under this game's name never show: only the universe id counts
        for x in b.games:
            if x["id"] == "alpha":
                x["universe"], x["figures_name"] = 7770009, "duck"
                x["places"] = [{k: v for k, v in q.items() if k != "universe"} for q in x["places"]]
                x["name"] = "Duck"
        b.write()
        c.look()
        self.assertEqual((c.game("alpha")["name"], c.game("alpha")["figures"]), ("Duck", None))
        p.write_bytes(b"not a database" * 100)
        c.look()
        self.assertTrue(c.looked and any("player numbers" in t for t in b.logs))


class Summary(unittest.TestCase):
    def test_a_folder_left_behind_shows_in_a_green_run(self):
        """tests/all.sh itself, with stand-ins for the checks."""
        d = Path(tempfile.mkdtemp(prefix="mqtest-"))
        self.addCleanup(shutil.rmtree, d)
        shutil.copy2(Path(__file__).with_name("all.sh"), d)
        (d / "test_logic.py").write_text("import unittest\n\n\nclass T(unittest.TestCase):\n    def test(self):\n"
                                         "        print('left behind, a file in it is still held: X:/one')\n")
        (d / "window_check.py").write_text("import sys\nprint('ok    a check')\n"
                                           "if 'words' in sys.argv:\n    print('left behind, a file in it is still held: X:/two')\nprint('all ok')\n")
        sh = shutil.which("sh") or r"C:\Program Files\Git\bin\sh.exe"
        r = subprocess.run([sh, (d / "all.sh").as_posix()], capture_output=True, text=True, timeout=120, creationflags=0x08000000)
        self.assertEqual((r.returncode, r.stdout.count("FAILED")), (0, 0), r.stdout + r.stderr)
        self.assertEqual([x for x in ("X:/one", "X:/two") if f"left behind, a file in it is still held: {x}" in r.stdout], ["X:/one", "X:/two"], r.stdout)


class SecondStartTest(unittest.TestCase):
    """Closed and opened again at once: the program that is just ending still holds the lock."""

    def test_waits_for_the_one_that_is_ending(self):
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateMutexW.argtypes, k.CreateMutexW.restype = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p], ctypes.c_void_p
        k.CloseHandle.argtypes = [ctypes.c_void_p]
        a, said = Window.__new__(Window), []
        a.app_id, a.title, a.hidden, a.mutex, a.log = f"Checkpoint.Test.Ending{os.getpid()}", "Checkpoint", True, None, said.append
        held = k.CreateMutexW(None, False, "Local\\" + a.app_id)  # made-up name, never the real app's
        self.assertTrue(held)
        other = threading.Timer(12, k.CloseHandle, [held])
        other.start()
        self.addCleanup(other.join)
        self.assertTrue(a.first(), said)
        k.CloseHandle(a.mutex)

    def start(self, free_after):
        """A second start on a made-up clock; the first one lets go after that many seconds. How long it waited, and what it said."""
        clock, said, logs = [1000.0], [], []
        a = Window.__new__(Window)
        a.app_id, a.title, a.hidden, a.mutex, a.log = "Checkpoint.Test.Clock", "Checkpoint", False, None, logs.append

        class Lock:
            def CreateMutexW(self, *_a):
                ctypes.set_last_error(183 if clock[0] < 1000 + free_after else 0)
                return 1

            def CloseHandle(self, _m):
                return 1
        fake = mock.Mock(time=lambda: clock[0], sleep=lambda s: clock.__setitem__(0, clock[0] + s))
        with mock.patch.multiple(window, _k=Lock(), time=fake, find_window=lambda _i: 0, message_box=lambda t, _h: said.append(t)):
            ok = a.first()
        return ok, clock[0] - 1000, said, logs

    def test_waits_longer_than_the_slowest_ending(self):
        self.assertGreater(window.ENDING, shellwin.END_LIMIT + shellwin.KILL_LIMIT)
        self.assertGreater(window.ENDING, 40)
        ok, took, said, logs = self.start(42)
        self.assertEqual((ok, said, logs), (True, [], []))
        self.assertGreaterEqual(took, 42)

    def test_says_plainly_when_the_way_never_gets_free(self):
        ok, took, said, logs = self.start(10 ** 6)
        self.assertFalse(ok)
        self.assertTrue(window.ENDING - 1 < took < window.ENDING + 5, took)
        self.assertEqual(len(said), 1)
        self.assertIn("is still ending, or it is not responding. Try again", said[0])


if __name__ == "__main__":
    unittest.main()
