import ctypes
import json
import os
import sqlite3
import subprocess
import sys
import time
import unittest
from pathlib import Path

from common import HERE, Bench, tone
from app import licenses, scan, store


class ScanTest(unittest.TestCase):
    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)

    def by(self, lib, name):
        r = lib.db.execute("SELECT id FROM files WHERE name=? ORDER BY lead DESC", (name,)).fetchone()
        return lib.details(r[0]) if r else None

    def test_all(self):
        before = self.b.everything()
        r = self.b.scan()
        self.assertEqual((r["end"], r["problems"], self.b.log), ("done", [], []))
        self.assertEqual(self.b.everything(), before)
        lib = self.b.lib()
        self.addCleanup(lib.close)
        d = self.by(lib, "creak_01.wav")
        self.assertEqual((d["grp"], d["author"], d["type"], d["audio"]), ("cc0", "Anna", "sound", "22.05 kHz, mono, 16-bit"))
        self.assertAlmostEqual(d["seconds"], 0.5, 2)
        self.assertTrue(d["lic_from"].endswith("_manifest.csv"))
        self.assertEqual([(u["project"], u["kind"]) for u in d["uses"]], [("Game One", "copy")])
        d = self.by(lib, "SlamHeavy02.wav")
        self.assertEqual((d["lic"], d["grp"]), ("CC BY 4.0", "credit"))
        self.assertEqual(d["credit"], '"Heavy slam" by Bob, https://freesound.org/s/2/ (CC BY 4.0)')
        d = self.by(lib, "loose.wav")
        self.assertEqual((d["grp"], d["lic"], d["uses"]), ("unknown", "", []))  # same name and size in a project is not a use
        self.assertEqual(self.by(lib, "theme.wav")["type"], "music")
        d = self.by(lib, "barrel.glb")
        self.assertEqual((d["type"], d["grp"], len(d["formats"]), d["thumb"]), ("model", "cc0", 3, True))
        self.assertTrue(lib.get(d["pic"])["path"].endswith("Previews\\barrel.png"))
        d = self.by(lib, "tree.glb")
        self.assertFalse(d["thumb"])
        self.assertTrue(lib.get(d["packpic"])["path"].endswith("kit\\Preview.png"))
        d = self.by(lib, "rock.glb")  # the pack's own file goes before the list, and the difference is shown
        self.assertEqual(d["lic"], "Odd Asset License (OAL) v1.0")
        self.assertEqual(len(d["others"]), 1)
        d = self.by(lib, "flipbook.png")
        self.assertEqual((d["title"], d["type"], d["sheet"]), ("Smoke puff", "effect", "4,4,14,20"))
        d = self.by(lib, "heart.png")
        self.assertEqual((d["type"], d["lic"], d["uses"]), ("icon", "CC BY 3.0", [{"project": "Game Two", "path": "", "kind": "registry"}]))
        self.assertEqual(lib.find({"text": "preview"})["rows"], [])

    def test_second_scan_reads_only_changes(self):
        self.b.scan()
        r = self.b.scan()
        self.assertEqual((r["end"], r["changed"]), ("done", 0))
        tone(self.b.sounds / "new.wav")
        (self.b.sounds / "loose.wav").unlink()
        self.assertEqual(self.b.scan()["changed"], 2)
        lib = self.b.lib()
        self.addCleanup(lib.close)
        self.assertIsNone(self.by(lib, "loose.wav"))
        self.assertIsNotNone(self.by(lib, "new.wav")["seconds"])

    def test_stop_anywhere_and_carry_on(self):
        whole = Bench()
        self.addCleanup(whole.clean)
        whole.scan()

        def facts(b):
            db = sqlite3.connect(b.data / "index.db")
            f = [str(b.root), ""]
            rows = db.execute("SELECT replace(path,?,?), type, seconds, width, title, tags, lic, grp, replace(lic_from,?,?), lead, pic IS NULL, sheet FROM files ORDER BY 1", f + f).fetchall()
            uses = db.execute("SELECT replace(f.path,?,?), project, kind FROM uses JOIN files f ON f.id=file ORDER BY 1,2", f).fetchall()
            words = db.execute("SELECT count(*) FROM words").fetchone()
            db.close()
            return rows, uses, words
        want, at, ended = facts(whole), 0, False
        while not ended:  # stopped at its 1st message, at its 2nd, and so on until one runs through
            at += 1
            s = scan.Scan(self.b.cfg(), self.b.data)
            seen = [0]

            def say(*a, _s=s, _n=at, **k):
                seen[0] += 1
                if seen[0] >= _n:
                    _s.stop.set()
                    raise scan.Stopped
            s.say = say
            ended = s.run()["end"] == "done"
            self.assertLess(at, 100)
        self.assertGreater(at, 5)
        self.assertEqual(facts(self.b), want)

    def test_missing_folder_keeps_what_was_found(self):
        self.b.scan()
        os.rename(self.b.sounds, self.b.root / "away")
        r = self.b.scan()
        self.assertEqual(r["end"], "done")
        self.assertIn("the folder is not there", r["problems"][0])
        lib = self.b.lib()
        self.addCleanup(lib.close)
        d = self.by(lib, "creak_01.wav")
        self.assertFalse(d["here"])
        self.assertEqual((d["grp"], d["author"], d["title"][:14]), ("cc0", "Anna", "Old door creak"))  # its papers are away too

    def test_huge_project_is_cut_off_and_says_so(self):
        """The nearest folders are looked through first; what the limit left out is told, never hidden."""
        import json as j
        from unittest import mock
        self.b.scan()
        copy = [u[0] for u in self.b.lib().db.execute("SELECT path FROM uses WHERE kind='copy' AND project='Game One'")]
        self.assertTrue(copy)
        deep = self.b.projects / "Game One" / "a" / "b" / "c"
        deep.mkdir(parents=True)
        (deep / "far.wav").write_bytes(Path(copy[0]).read_bytes())
        # the log gets a line when a project goes over the limit and when it is under it again, not at every scan
        for limit, far, lines in ((150_000, True, []), (1, False, ["Game One holds too many files"]), (1, False, []), (150_000, True, ["Game One no longer holds too many files"]), (150_000, True, [])):
            with mock.patch.object(scan, "PROJECT_LIMIT", limit):
                end = self.b.scan()
            lib = self.b.lib()
            files = [r[0] for r in lib.db.execute("SELECT path FROM uses WHERE kind='copy' AND project='Game One'")]
            limits = j.loads(store.meta(lib.db, "limits", "{}"))
            lib.close()
            self.assertEqual((any("far.wav" in f for f in files), end["problems"], list(limits)), (far, [], [] if far else ["Game One"]), limit)
            self.assertEqual([x.split(":")[0] for x in self.b.log], lines, limit)
            self.assertTrue(all(n >= limit for n in limits.values()), limits)

    def test_title_without_letters_is_no_name(self):
        """A catalogue that calls a file "?" leaves it with its file name, or with the next catalogue's title."""
        d = self.b.sounds / "doors"
        for n in ("104031522__.wav", "named.wav"):
            (d / n).write_bytes((d / "creak_01.wav").read_bytes())
        with open(d / "_manifest.csv", "a", newline="", encoding="utf-8") as f:
            f.write("4,104031522__.wav,?,Dan,CC0,,\r\n5,named.wav, - ?! ,Dan,CC0,,\r\n")
        self.b.scan()
        lib = self.b.lib()
        self.addCleanup(lib.close)
        r = self.by(lib, "104031522__.wav")
        self.assertEqual((r["title"], r["author"], r["grp"], self.by(lib, "named.wav")["title"]), ("", "Dan", "cc0", ""))
        self.assertTrue(store.credit_line(r).startswith('"104031522__.wav"'), store.credit_line(r))
        p = licenses.Papers.__new__(licenses.Papers)
        p.claims = lambda path, root: [{"title": "?"}, {"title": None}, {"title": "Энергия 2"}, {"title": "Later"}]
        self.assertEqual(p.answer("x", "y")["title"], "Энергия 2")

    def test_best_format_deleted(self):
        self.b.scan()
        (self.b.packs / "kit" / "Models" / "GLB format" / "barrel.glb").unlink()
        self.b.scan()
        lib = self.b.lib()
        self.addCleanup(lib.close)
        got = [r for r in lib.find({"text": "barrel", "type": "model"})["rows"]]
        self.assertEqual((len(got), got[0]["ext"]), (1, ".fbx"))

    def test_damaged_files_and_catalogues(self):
        (self.b.sounds / "broken.wav").write_bytes(b"RIFF\x00")
        (self.b.sounds / "empty.wav").write_bytes(b"")
        (self.b.packs / "icons" / "bad.png").write_bytes(b"no picture")
        (self.b.packs / "flipbook" / "smoke" / "puff" / "info.json").write_text("{ oops")
        self.b.write(catalogues={"registry": str(self.b.root / "nothere.jsonl")})
        r = self.b.scan()
        self.assertEqual(r["end"], "done")
        self.assertEqual(sorted(p.split(":")[0] for p in r["problems"]), ["Not found", "Not readable"])

    def test_a_sound_that_takes_too_long_is_told_and_given_up(self):
        from unittest import mock
        (self.b.sounds / "slow.mp3").write_bytes(b"x")

        def slow(path):
            raise subprocess.TimeoutExpired("ffprobe", 60)
        with mock.patch.object(scan, "probe", slow):
            for n in (1, 2, 3):
                self.b.scan()
                self.assertTrue(any("slow.mp3: reading it took too long" in x for x in self.b.log), (n, self.b.log))
                db = sqlite3.connect(self.b.data / "index.db")
                read = db.execute("SELECT read FROM files WHERE name='slow.mp3'").fetchone()[0]
                db.close()
                self.assertEqual(read, int(n == scan.SLOW_TRIES), n)
            self.b.scan()
            self.assertEqual(self.b.log, [])

    def test_a_sound_given_up_gets_one_more_try_a_day(self):
        from unittest import mock
        (self.b.sounds / "slow.mp3").write_bytes(b"x")

        def seconds():
            db = sqlite3.connect(self.b.data / "index.db")
            try:
                return db.execute("SELECT seconds FROM files WHERE name='slow.mp3'").fetchone()[0]
            finally:
                db.close()
        now = time.time()
        with mock.patch.object(scan, "probe", side_effect=subprocess.TimeoutExpired("ffprobe", 60)) as tried:
            for _ in range(5):
                self.b.scan()
            self.assertEqual(tried.call_count, 3)
            for day in (1, 2):
                with mock.patch.object(scan.time, "time", lambda: now + day * 90000):
                    self.b.scan()
                    self.b.scan()
                self.assertEqual(tried.call_count, 3 + day)
        with mock.patch.object(scan, "probe", return_value=(4.5, "mp3")) as tried, mock.patch.object(scan.time, "time", lambda: now + 3 * 90000):
            self.b.scan()
            self.assertEqual((tried.call_count, seconds()), (1, 4.5))
        with mock.patch.object(scan, "probe", return_value=(9, "mp3")) as tried, mock.patch.object(scan.time, "time", lambda: now + 9 * 90000):
            self.b.scan()
            self.assertEqual((tried.call_count, seconds()), (0, 4.5))

    def test_a_changed_sound_gets_all_its_tries_again(self):
        from unittest import mock
        f = self.b.sounds / "slow.mp3"

        def kept():
            db = sqlite3.connect(self.b.data / "index.db")
            try:
                return (db.execute("SELECT read FROM files WHERE name='slow.mp3'").fetchone() or [None])[0], json.loads(db.execute("SELECT v FROM meta WHERE k='slow'").fetchone()[0])
            finally:
                db.close()
        with mock.patch.object(scan, "probe", side_effect=subprocess.TimeoutExpired("ffprobe", 60)):
            for size, tries in ((1, 3), (2, 1), (3, 3)):  # given up; changed after one try; given up again
                f.write_bytes(b"x" * size)
                for n in range(1, tries + 1):
                    self.b.scan()
                    self.assertEqual([x.rsplit("(", 1)[1] for x in self.b.log], [f"{n} of 3)"], (size, n))
                    self.assertEqual((kept()[0], len(kept()[1])), (int(n == 3), int(n < 3)), (size, n))
            f.write_bytes(b"xxxx")
            self.b.scan()
            self.assertEqual(len(kept()[1]), 1)
            f.unlink()
            self.b.scan()
            self.assertEqual(kept(), (None, {}))

    def test_what_ffprobe_cannot_read_is_an_error(self):
        f = self.b.sounds / "no sound.mp3"
        f.write_bytes(b"not a sound at all")
        with self.assertRaisesRegex(ValueError, "ffprobe cannot read it: .+"):
            scan.probe(str(f))
        self.assertAlmostEqual(scan.probe(str(self.b.sounds / "loose.wav"))[0], 0.4, 2)
        self.assertEqual(self.b.scan()["end"], "done")
        self.assertTrue(any("no sound.mp3: ValueError: ffprobe cannot read it" in x for x in self.b.log), self.b.log)

    def test_one_project_that_cannot_be_looked_at_is_left_out_alone(self):
        from unittest import mock
        from app import config
        self.b.scan()
        (self.b.projects / "Game Two" / "new.wav").write_bytes((self.b.sounds / "loose.wav").read_bytes())
        real = config.is_link

        def is_link(e, bad=None):
            if e.name != "Game One":
                return real(e, bad)
            if bad is not None:
                bad.append(f"{e.path}: Access is denied")
            return True

        def uses():
            db = sqlite3.connect(self.b.data / "index.db")
            try:
                return sorted((p, os.path.basename(f)) for p, f in db.execute("SELECT project, path FROM uses WHERE kind='copy'"))
            finally:
                db.close()
        self.assertEqual(uses(), [("Game One", "door.wav")])
        with mock.patch.object(config, "is_link", is_link):
            r = self.b.scan()
        self.assertEqual(uses(), [("Game One", "door.wav"), ("Game Two", "new.wav")])
        self.assertEqual(len(r["problems"]), 1, r["problems"])
        self.assertTrue(r["problems"][0].startswith("Game One in the projects folder cannot be looked at ("), r["problems"])

    def test_a_projects_folder_that_cannot_be_listed_keeps_what_was_found(self):
        from unittest import mock
        self.b.scan()
        real = os.scandir

        def scandir(path):
            if Path(path) == self.b.projects:
                raise PermissionError(13, "Access is denied")
            return real(path)
        with mock.patch.object(scan.os, "scandir", scandir):
            r = self.b.scan()
        self.assertEqual([p.split(" (")[0] for p in r["problems"]], ["The projects folder cannot be read"])
        lib = self.b.lib()
        self.addCleanup(lib.close)
        self.assertEqual([x["project"] for x in self.by(lib, "creak_01.wav")["uses"]], ["Game One"])

    def test_bad_catalogue_line_is_told(self):
        with open(self.b.root / "registry.jsonl", "a", encoding="utf-8") as f:
            f.write("also not json\n")
        r = self.b.scan()
        self.assertEqual(r["problems"], [f"Partly readable: {self.b.root / 'registry.jsonl'} (1 line is left out)."])
        self.assertTrue(any("lines left out" in x for x in self.b.log), self.b.log)

    def test_what_cannot_be_opened_is_told(self):
        from unittest import mock
        real = os.scandir

        def scandir(path):
            if str(path).endswith("assets"):
                raise PermissionError(13, "Access is denied")
            return real(path)
        with mock.patch.object(scan.os, "scandir", scandir):
            r = self.b.scan()
        self.assertTrue(any(p.startswith("Game One: 1 folder or file cannot be opened") for p in r["problems"]), r["problems"])
        self.assertTrue(any("assets: cannot be opened" in x for x in self.b.log), self.b.log)

    def test_files_only_online_are_not_opened_and_stay_listed(self):
        """The mark of a cloud drive on a file and on a folder: reading them would fetch them."""
        attr = ctypes.windll.kernel32.SetFileAttributesW
        self.b.scan()
        for p in (self.b.sounds / "loose.wav", self.b.sounds / "music"):
            self.assertTrue(attr(str(p), 0x1000))
        new = self.b.sounds / "far.wav"
        tone(new, 0.1)
        self.assertTrue(attr(str(new), 0x1000))
        r = self.b.scan()
        self.assertEqual(r["problems"], ["Sounds: 3 files or folders are only online and not looked at."])
        lib = self.b.lib()
        self.addCleanup(lib.close)
        self.assertEqual([self.by(lib, n) is not None for n in ("loose.wav", "theme.wav", "far.wav")], [True, True, False])

    def test_a_name_windows_allows_and_nobody_can_write_down(self):
        """Half of a two-part sign in a name: that file is left out, the scan goes on."""
        tone(self.b.sounds / "odd\ud800.wav", 0.1)
        tone(self.b.sounds / "\u97f3 \u00e9 \U0001f514.wav", 0.1)
        r = self.b.scan()
        self.assertEqual((r["end"], len(r["problems"])), ("done", 1), r)
        lib = self.b.lib()
        self.addCleanup(lib.close)
        self.assertEqual(lib.db.execute("SELECT count(*) FROM files WHERE path LIKE '%odd%.wav'").fetchone()[0], 0)
        self.assertIsNotNone(self.by(lib, "\u97f3 \u00e9 \U0001f514.wav"))

    def test_the_folders_own_name_counts_last(self):
        """A folder called Music that is on the list by itself holds music; a folder in it that says more wins."""
        m = self.b.root / "Music"
        tone(m / "one.wav", 0.1)
        tone(m / "sfx" / "two.wav", 0.1)
        self.b.write(sources=[{"id": "m", "name": "M", "folder": str(m)}])
        self.b.scan()
        lib = self.b.lib()
        self.addCleanup(lib.close)
        self.assertEqual([self.by(lib, n)["type"] for n in ("one.wav", "two.wav")], ["music", "sound"])

    def test_source_taken_out(self):
        self.b.scan()
        self.b.write(sources=[{"id": "packs", "name": "Packs", "folder": str(self.b.packs)}])
        self.b.scan()
        lib = self.b.lib()
        self.addCleanup(lib.close)
        self.assertEqual(set(lib.summary()["sources"]), {"packs"})

    def test_worker_ends_with_its_input(self):
        """As the window runs it: a process of its own that ends when the pipe closes."""
        p = subprocess.Popen([sys.executable, "-m", "app.scan", "--settings", str(self.b.settings), "--data", str(self.b.data)], cwd=HERE.parent, stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, creationflags=0x08000000)
        out, _ = p.communicate(timeout=90)
        self.assertIn(json.loads(out.splitlines()[-1])["end"], ("stopped", "done"))
        self.assertEqual(p.returncode, 0)


class LicenseTest(unittest.TestCase):
    def test_kinds(self):
        for text, want in {"http://creativecommons.org/publicdomain/zero/1.0/": "cc0", "Creative Commons 0": "cc0", "CC0": "cc0", "cc-by": "credit", "https://creativecommons.org/licenses/by/4.0/": "credit",
                           "Attribution NonCommercial 4.0": "limited", "http://creativecommons.org/licenses/by-nc/3.0/": "limited", "http://creativecommons.org/licenses/sampling+/1.0/": "limited",
                           "terms:own": "own", "unknown": "unknown", "": "unknown", "Sonniss GDC royalty-free": "free", "Own royalty-free licence, not CC0": "free", "Some terms": "other",
                           "CC BY-SA 4.0": "limited", "not CC0": "other",
                           "CC0, no attribution, not in Content ID": "cc0", "no attribution, not in Content ID, CC0": "cc0", "CC0 (changed from CC-BY 3.0 by its maker)": "cc0", "CC0 by Sandra": "cc0",
                           "Public domain by Sandra": "cc0", "Not public domain": "other", "no CC0": "other", "https://creativecommons.org/publicdomain/mark/1.0/": "other",
                           "No rights reserved, CC0": "cc0", "Attribution-NoDerivs": "limited", "Attribution 3.0": "credit"}.items():
            self.assertEqual(licenses.kind(text)[1], want, text)

    def test_license_files(self):
        legal = "The text of the Creative Commons public licenses is dedicated to the public domain under the CC0 Public Domain Dedication."
        for text, want in {"Creative Commons Attribution 4.0 International Public License. By exercising... " + legal: ("CC BY 4.0", "credit"),
                           "Attribution-NonCommercial 4.0 International. " + legal: ("CC BY-NC", "limited"),
                           "Models are CC BY 4.0, only the textures are CC0.": ("Several licenses, see L.txt", "other"),
                           "CC BY 4.0 for props, CC BY-SA 4.0 for the rest": ("Several licenses, see L.txt", "other"),
                           "License: (Creative Commons Zero, CC0) http://creativecommons.org/publicdomain/zero/1.0/": ("CC0, public domain", "cc0"),
                           "This is not CC0. Ask me.": ("Own terms, see L.txt", "other"), "Do what you want": ("Own terms, see L.txt", "other"),
                           "https://creativecommons.org/licenses/by/3.0/ (CC BY)": ("CC BY 3.0", "credit")}.items():
            got = licenses.license_text(text, "L.txt")
            self.assertEqual((got[1], got[0] if want[1] != "limited" else want[0]), (want[1], want[0]), text)

    def test_private_names_are_never_papers(self):
        for n in ("credentials.json", "token.json", "my_api_key.json", "config.json", "client_secret.json"):
            self.assertFalse(licenses.is_paper(n), n)
        for n in ("info.json", "game-icons-skoll-ak47.json", "_manifest.csv", "License.txt"):
            self.assertTrue(licenses.is_paper(n), n)

    def test_names(self):
        self.assertEqual(licenses.kind("https://creativecommons.org/licenses/by/3.0/")[0], "CC BY 3.0")
        self.assertEqual(licenses.kind("http://creativecommons.org/licenses/by-nc-sa/4.0/")[0], "CC BY-NC-SA 4.0")


if __name__ == "__main__":
    unittest.main()
