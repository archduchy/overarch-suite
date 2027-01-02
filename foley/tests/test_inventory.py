"""Look through this PC: on made-up folders, never on a real drive."""
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tracemalloc
import unittest
from pathlib import Path

from common import HERE
from app import config, inventory, scan

ATTR = ctypes.WinDLL("kernel32", use_last_error=True).SetFileAttributesW
ATTR.argtypes = [ctypes.c_wchar_p, ctypes.c_uint]


def put(folder, *names, n=1, ext=".wav", size=10):
    """Files in a folder: the named ones, or n of one kind."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for x in names or [f"f{i}{ext}" for i in range(n)]:
        (folder / x).write_bytes(b"x" * size)
    return folder


class InventoryTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory(prefix="foleytest-")
        self.addCleanup(t.cleanup)
        self.top = Path(t.name).resolve()
        self.c, self.d = self.top / "c", self.top / "d"
        self.c.mkdir()
        self.data = self.top / "data"
        self.data.mkdir()

    def look(self, *roots, sources=(), skip=(), **more):
        x = inventory.Look([str(r) for r in roots or (self.c,)], [{"folder": str(s)} for s in sources], skip, **more)
        x.run()
        return x.result(0)

    def rows(self, r):
        """path below the drive -> counts that are not 0"""
        return {os.path.relpath(x["path"], self.c): {k: n for k, n in zip(r["kinds"], x["n"]) if n} for x in r["rows"]}

    def total(self, r):
        return sum(sum(d["n"]) for d in r["drives"])

    def test_kinds_counts_sizes(self):
        put(self.c / "Sounds" / "doors", n=5, size=100)
        put(self.c / "Sounds" / "Music", n=3, ext=".mp3")
        put(self.c / "art" / "icons", n=30, ext=".png")
        put(self.c / "art" / "Textures", n=30, ext=".tga")
        put(self.c / "art" / "vfx", n=4, ext=".png")
        put(self.c / "art" / "photos", n=6, ext=".jpg")
        put(self.c / "models", n=4, ext=".fbx")
        put(self.c / "notes", n=50, ext=".txt")
        r = self.look()
        self.assertEqual(self.rows(r), {"art": {"icon": 30, "texture": 30, "effect": 4, "picture": 6}, "Sounds": {"sound": 5, "music": 3}, "models": {"model": 4}})
        s = next(x for x in r["rows"] if x["path"].endswith("Sounds"))
        self.assertEqual((s["b"][0], s["b"][1]), (500, 30))
        self.assertEqual((r["stopped"], r["files"], r["drives"][0]["state"], r["few"]), (False, 132, "done", {"n": 0, "b": 0}))
        self.assertGreater(s["new"], time.time() - 600)

    def test_same_type_as_a_scan_gives(self):
        for folder, ext, kind in (("My Icons", ".png", "icon"), ("bgm", ".ogg", "music"), ("Wood Textures", ".jpg", "texture"), ("doors", ".wav", "sound"), ("x", ".blend", "model")):
            self.assertEqual(scan.guess("", ext, str(self.c / folder)), kind)
            put(self.c / folder, n=25, ext=ext)
            self.assertEqual(self.rows(self.look())[folder], {kind: 25})
        self.assertEqual(scan.guess("doors", ".wav", "D:\\Music"), "music")
        self.assertEqual(scan.guess("sfx", ".wav", "D:\\x"), "sound")

    def test_left_out(self):
        for n in ("Windows", "Program Files", "ProgramData", "$Recycle.Bin", "proj/node_modules", "proj/.git", "Users/me/AppData/Local", "proj/cache", "proj/Temp", "SteamLibrary/steamapps"):
            put(self.c / n, n=30)
        put(self.c / "proj" / "Windows", n=4)  # only at the top of a drive it is Windows itself
        put(self.c / "tool", "tool.exe", "a.dll", "b.dll", "c.dll", *[f"{i}.png" for i in range(40)])
        for n, a in (("hid", 2), ("sys", 4)):
            self.assertTrue(ATTR(str(put(self.c / n, n=30)), a))
        self.assertTrue(ATTR(str(put(self.c / "ok", "secret.wav") / "secret.wav"), 2))
        put(self.c / "ok", n=5)
        other = put(self.c / "elsewhere", n=30)
        r = self.look(skip=[str(other)])
        self.assertEqual(self.rows(r), {"ok": {"sound": 5}, "proj": {"sound": 4}})
        self.assertEqual(self.total(r), 9)
        self.assertEqual({k: v[0] for k, v in r["left_out"].items()}, {"program": 7, "hidden": 3, "private": 2, "cache": 2, "hidden file": 1})
        some = r["left_out"]["program"][1]  # a few examples, not all of them
        self.assertEqual((len(some), set(some) <= {str(self.c / x) for x in ("Windows", "Program Files", "ProgramData", "SteamLibrary/steamapps", "proj/node_modules", "elsewhere", "tool")}), (inventory.EXAMPLES, True), some)

    def test_links_are_not_followed(self):
        put(self.c / "a", n=5)
        put(self.top / "outside", n=50)
        for name, to in (("loop", self.c), ("away", self.top / "outside")):
            subprocess.run(["cmd", "/c", "mklink", "/J", str(self.c / "a" / name), str(to)], check=True, capture_output=True)
        try:
            r = self.look()
        finally:
            for n in ("loop", "away"):
                os.rmdir(self.c / "a" / n)
        self.assertEqual((self.rows(r), r["left_out"]["link"][0], r["files"]), ({"a": {"sound": 5}}, 2, 5))

    def test_only_online(self):
        """A file that is only in the cloud carries this mark. Its folder is not opened, it is not counted as here."""
        far = put(self.c / "cloud", n=5)
        put(self.c / "cloud" / "more", n=9)
        self.assertTrue(ATTR(str(far / "f0.wav"), 0x1000))
        self.assertTrue(ATTR(str(far / "more"), 0x1000))
        r = self.look()
        self.assertEqual(self.rows(r), {"cloud": {"sound": 4}})
        self.assertEqual((r["left_out"]["online"][0], r["left_out"]["online file"][0], r["files"]), (1, 1, 5))

    def test_no_access(self):
        put(self.c / "a", n=5)
        shut = put(self.c / "a" / "shut", n=5)
        who = os.environ["USERNAME"]
        subprocess.run(["icacls", str(shut), "/deny", f"{who}:(RD)"], check=True, capture_output=True)
        try:
            self.assertRaises(PermissionError, os.listdir, shut)
            r = self.look()
        finally:
            subprocess.run(["icacls", str(shut), "/remove:d", who], check=True, capture_output=True)
        self.assertEqual((self.rows(r), r["shut"], r["drives"][0]["state"]), ({"a": {"sound": 5}}, [1, [str(shut)]], "done"))
        self.assertTrue(r["rows"][0]["part"])

    def test_two_drives(self):
        put(self.c / "one", n=5)
        put(self.d / "two", n=7, ext=".fbx")
        r = self.look(self.c, self.d)
        self.assertEqual([(d["root"], sum(d["n"]), d["state"]) for d in r["drives"]], [(str(self.c), 5, "done"), (str(self.d), 7, "done")])
        self.assertEqual({(x["drive"], os.path.basename(x["path"])) for x in r["rows"]}, {(str(self.c), "one"), (str(self.d), "two")})

    def test_a_drive_is_taken_away(self):
        put(self.c / "one", n=5)
        for i in range(40):
            put(self.d / f"s{i:02}", n=5)
        look = inventory.Look([str(self.c), str(self.d)], threads=1)
        read, seen = look.read, []

        def one(node):
            if node.path.startswith(str(self.d)):
                seen.append(node.path)
                if len(seen) == 11:
                    self.d.rename(self.top / "gone")
            return read(node)
        look.read = one
        look.run()
        r = look.result(0)
        self.assertEqual([(d["state"], sum(d["n"])) for d in r["drives"]], [("done", 5), ("gone", 45)])
        self.assertEqual((r["shut"][0], r["stopped"], len(r["rows"])), (0, False, 10))
        r = self.look(self.c, self.top / "never")
        self.assertEqual([d["state"] for d in r["drives"]], ["done", "shut"])

    def test_odd_names(self):
        odd = ["ä ö ü 音 \U0001f600", "a'b”c", "100% & co", "-x", "‹b›", "a.b.c", "half \ud83d sign"]
        for n in odd:
            put(self.c / "all" / n, n=3)
        put(self.c / "dots", ".wav", "x.WAV", "y.Mp3", "no ending", "z.wav.txt", "w.ogg")
        r = self.look()
        self.assertEqual(self.rows(r), {"all": {"sound": 21}, "dots": {"sound": 3}})
        for n in odd:
            shutil.rmtree(self.c / "all" / n)
            put(self.c / n, n=3)
        r = self.look()
        inventory.save(self.data, r)
        self.assertEqual({x["path"] for x in json.loads((self.data / "inventory.json").read_text("utf-8"))["rows"]}, {str(self.c / n) for n in (*odd, "dots")})

    def test_very_deep(self):
        p = "\\\\?\\" + str(self.c)
        for i in range(300):
            p += f"\\level{i:03}"
            os.mkdir(p)
        for i in range(5):
            with open(f"{p}\\{i}.wav", "wb"):
                pass
        self.addCleanup(shutil.rmtree, "\\\\?\\" + str(self.c / "level000"))
        r = self.look()
        self.assertEqual((self.total(r), r["shut"][0], len(r["rows"])), (5, 0, 1))

    def test_a_person_s_folders_are_shown_one_by_one(self):
        me = self.c / "Users" / "me"
        put(me / "Documents" / "Synth" / "Loops", n=40)
        put(me / "Documents" / "Letters", n=90, ext=".txt")
        put(me / "Downloads" / "Pack A", n=40)
        put(me / "Downloads" / "Pack B", n=30, ext=".fbx")
        put(me / "Downloads", n=25, ext=".png")
        put(me / "Pictures" / "Trip", n=40, ext=".jpg")
        r = self.look()
        self.assertEqual(self.rows(r), {"Users\\me\\Downloads": {"sound": 40, "picture": 25, "model": 30}, "Users\\me\\Downloads\\Pack A": {"sound": 40},
                                        "Users\\me\\Downloads\\Pack B": {"model": 30}, "Users\\me\\Documents\\Synth": {"sound": 40}, "Users\\me\\Pictures": {"picture": 40}})
        self.assertEqual({os.path.basename(x["path"]): os.path.basename(x["under"]) for x in r["rows"] if x["under"]}, {"Pack A": "Downloads", "Pack B": "Downloads"})
        self.assertEqual(r["few"]["n"], 0)

    def test_many_small_ones_become_one(self):
        for i in range(60):
            put(self.c / "work" / "games" / f"game{i}" / "assets", n=5)
            put(self.c / "work" / "games" / f"game{i}" / "src", n=40, ext=".txt")
        self.assertEqual(self.rows(self.look()), {"work\\games": {"sound": 300}})

    def test_a_big_mixed_folder_is_shown_in_its_parts(self):
        put(self.c / "library" / "sfx", n=600)
        put(self.c / "library" / "art", n=600, ext=".png")
        self.assertEqual(self.rows(self.look()), {"library\\sfx": {"sound": 600}, "library\\art": {"picture": 600}})

    def test_folders_of_the_library(self):
        put(self.c / "all" / "mine", n=5)
        put(self.c / "all" / "other", n=5)
        put(self.c / ".hidden" / "lib", n=5)
        r = self.look(sources=[self.c / "all" / "mine", self.c / ".hidden" / "lib"])
        self.assertEqual({os.path.relpath(x["path"], self.c): x["have"] for x in r["rows"]}, {"all\\other": "", "all\\mine": "is", ".hidden\\lib": "is"})

    def test_nothing_is_touched(self):
        put(self.c / "a" / "b", n=5)
        now = lambda: {p: (os.stat(p).st_mtime_ns, os.stat(p).st_size, os.stat(p).st_atime_ns) for p in self.c.rglob("*") if p.is_file()}
        was = now()
        self.look()
        self.assertEqual(now(), was)

    def test_memory_and_rows_stay_small(self):
        """100,101 made-up folders: only the open ones and the longest rows are held."""
        look = inventory.Look([str(self.c)], threads=2)

        def read(node):
            last = node.deep == 3
            dirs = [] if last else [f"d{i}" for i in range(100 if node.deep == 0 else 100 if node.deep == 1 else 9)]
            return {"n": [5 if last else 0] + [0] * 7, "b": [0] * 8, "dirs": dirs, "out": [], "files": 400 if last else 0, "new": 1.0, "no": "", "some": []}
        look.read = read
        tracemalloc.start()
        try:
            look.run()
            most = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        r = look.result(0)
        self.assertEqual((self.total(r), look.folders), (450_000, 100_101))
        self.assertLessEqual(len(r["rows"]), inventory.ROWS)
        self.assertEqual(sum(sum(x["n"]) for x in r["rows"]) + r["few"]["n"], 450_000)
        self.assertLess(most, 30_000_000)
        self.assertFalse(look.open)

    def test_every_sum_is_right_when_stopped(self):
        for i in range(30):
            put(self.c / f"s{i:02}" / "in", n=5)
        look = inventory.Look([str(self.c)], threads=2)
        read, seen = look.read, []

        def one(node):
            seen.append(1)
            if len(seen) == 20:
                look.over = True
            return read(node)
        look.read = one
        look.run()
        r = look.result(0)
        self.assertEqual((r["stopped"], r["drives"][0]["state"]), (True, "stopped"))
        self.assertEqual(self.total(r), sum(look.found))
        self.assertGreater(self.total(r), 0)
        self.assertEqual(sum(sum(x["n"]) for x in r["rows"]) + r["few"]["n"], self.total(r))

    def test_stopped_before_the_first_folder(self):
        put(self.c / "one", n=5)
        self.d.mkdir()
        look = inventory.Look([str(self.c), str(self.d)])
        look.over = True
        look.run()
        r = look.result(0)
        self.assertEqual((r["stopped"], [d["state"] for d in r["drives"]], [d.top.part for d in look.drives]), (True, ["stopped"] * 2, [True] * 2))
        self.assertEqual((r["files"], r["rows"], self.total(r)), (0, [], 0))

    # ---- the worker as the app starts it
    def start(self, *roots):
        s = self.top / "settings.json"
        s.write_text(json.dumps({"sources": [{"id": "a", "name": "A", "folder": str(self.top / "lib")}]}))
        p = subprocess.Popen([sys.executable, "-m", "app.inventory", "--settings", str(s), "--data", str(self.data), *(x for r in roots for x in ("--root", str(r)))],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", cwd=HERE.parent, creationflags=0x08000000)
        self.addCleanup(lambda: (p.kill(), p.wait(), [f.close() for f in (p.stdin, p.stdout, p.stderr)]))
        return p

    def saved(self):
        return json.loads((self.data / "inventory.json").read_text("utf-8"))

    def test_worker(self):
        put(self.c / "one", n=5)
        p = self.start(self.c)
        said = [json.loads(x) for x in p.stdout.read().splitlines()]
        self.assertEqual(said[-1], {"end": "done", "files": 5, "found": 5, "kept": True})
        self.assertEqual((self.saved()["stopped"], len(self.saved()["rows"])), (False, 1))
        self.assertEqual(p.stderr.read(), "")
        self.assertEqual(sorted(x.name for x in self.data.iterdir()), ["inventory.json"])

    def big(self):
        """Windows' own folder: on every PC too large to be through before the other program has its say. Only its names are read."""
        return self.start(os.environ["SystemRoot"])

    def test_worker_stops_at_once_and_keeps_what_it_has(self):
        p = self.big()
        for line in p.stdout:
            if sum(json.loads(line).get("found", [])) > 0:
                break
        t = time.monotonic()
        p.stdin.write("stop\n")
        p.stdin.flush()
        last = json.loads(p.stdout.read().splitlines()[-1])
        self.assertEqual(p.wait(10), 0)
        self.assertLess(time.monotonic() - t, 3)
        self.assertEqual((last["end"], last["kept"], self.saved()["stopped"]), ("stopped", True, True))
        self.assertEqual(sum(sum(d["n"]) for d in self.saved()["drives"]), last["found"])

    def test_worker_stopped_while_it_starts_leaves_the_list_alone(self):
        put(self.c / "one", n=5)
        self.start(self.c).wait(60)
        was = self.saved()
        p = self.big()
        p.stdin.write("stop\n")
        p.stdin.flush()
        last = json.loads(p.stdout.read().splitlines()[-1])
        self.assertEqual((last["end"], p.wait(10), p.stderr.read()), ("stopped", 0, ""))
        self.assertEqual(self.saved() == was, not last["kept"])

    def test_closing_the_window_ends_it_and_keeps_the_whole_one_from_before(self):
        put(self.c / "one", n=5)
        self.start(self.c).wait(60)
        was = self.saved()
        p = self.big()
        p.stdout.readline()
        t = time.monotonic()
        p.stdin.close()
        last = json.loads(p.stdout.read().splitlines()[-1])
        p.wait(10)
        self.assertLess(time.monotonic() - t, 3)
        self.assertEqual((last["end"], last["kept"], self.saved()), ("stopped", False, was))

    def test_two_at_once(self):
        p = self.big()
        p.stdout.readline()
        q = self.start(self.c)
        self.assertEqual(json.loads(q.stdout.read().splitlines()[-1]), {"end": "busy"})

    def test_drives(self):
        d = inventory.fixed_drives()
        self.assertTrue(d and all(len(x) == 3 and x.endswith(":\\") for x in d), d)
        self.assertIn(os.environ["SystemDrive"] + "\\", d)


class SettingsTest(unittest.TestCase):
    """The list of folders, changed in the app."""
    def setUp(self):
        t = tempfile.TemporaryDirectory(prefix="foleytest-")
        self.addCleanup(t.cleanup)
        self.top = Path(t.name).resolve()
        self.a, self.b = self.top / "My Sounds", self.top / "x" / "My Sounds"
        for p in (self.a, self.b, self.a / "in", self.top / "x" / "ö!", self.top / "other"):
            p.mkdir(parents=True, exist_ok=True)
        self.file = self.top / "settings.json"
        self.text = json.dumps({"_help": "Words.", "sources": [{"id": "first", "name": "First", "folder": str(self.a), "skip": ["no"], "mine": 1}], "cache_mb": 7, "else": {"ü": [1]}}, indent=4)
        self.file.write_text(self.text, encoding="utf-8")

    def read(self):
        return json.loads(self.file.read_text("utf-8"))

    def test_add(self):
        new, out = config.add(self.file, [str(self.b), str(self.top / "x" / "ö!")])
        self.assertEqual(([(s["id"], s["name"]) for s in new], out), ([("o", "ö!"), ("my-sounds", "My Sounds")], []))
        d, was = self.read(), json.loads(self.text)
        self.assertEqual(({k: v for k, v in d.items() if k != "sources"}, d["sources"][0]), ({k: v for k, v in was.items() if k != "sources"}, was["sources"][0]))
        self.assertEqual([s["folder"] for s in config.load(self.file)["sources"]], [str(self.a), str(self.top / "x" / "ö!"), str(self.b)])
        self.assertEqual((self.top / "data" / "settings-before.json").read_text("utf-8"), self.text)
        self.assertIn('\n    "sources"', self.file.read_text("utf-8"))
        self.assertEqual(sorted(p.name for p in self.top.iterdir() if p.is_file()), ["settings.json"])

    def test_same_names_get_their_own(self):
        taken = {"my sounds"}
        self.assertEqual(config._name(str(self.b), taken), "My Sounds (x)")
        taken.add("my sounds (x)")
        self.assertEqual(config._name(str(self.b), taken), "My Sounds (x) 2")
        self.assertEqual(config._name("E:\\", set()), "Drive E")
        ids = set()
        for n in ("音", "音", "A b", "a-b", "x" * 99, "x" * 99, "-"):
            ids.add(config._id(n, ids))
        self.assertEqual(ids, {"folder", "folder-2", "a-b", "a-b-2", "x" * 24, "x" * 24 + "-2", "folder-3"})

    def test_refused(self):
        for folder, word in ((self.a, "already"), (self.a / "in", "lies in First"), (self.top, "First lies in it"), (self.top / "none", "not there"), (os.environ["SystemDrive"] + "\\", "Windows itself")):
            new, out = config.add(self.file, [str(folder)])
            self.assertEqual(new, [])
            self.assertIn(word, out[0][1])
        self.assertIn("not there", config.refusal("other", []))
        self.assertEqual(self.file.read_text("utf-8"), self.text)
        self.assertFalse((self.top / "data" / "settings-before.json").exists())
        new, out = config.add(self.file, [str(self.top / "x"), str(self.b)])  # one in the other
        self.assertEqual(([s["name"] for s in new], len(out)), (["x"], 1))

    def test_rename_and_remove(self):
        config.add(self.file, [str(self.b)])
        config.rename(self.file, "first", "  New   name ")
        self.assertEqual((self.read()["sources"][0]["name"], self.read()["sources"][0]["id"], self.read()["sources"][0]["mine"]), ("New name", "first", 1))
        for name in ("", "my sounds"):
            self.assertRaises(config.ConfigError, config.rename, self.file, "first", name)
        self.assertRaises(config.ConfigError, config.remove, self.file, "nope")
        config.remove(self.file, "first")
        self.assertEqual([s["id"] for s in self.read()["sources"]], ["my-sounds"])
        self.assertTrue((self.a / "in").is_dir())
        config.remove(self.file, "my-sounds")  # an empty list is a list
        self.assertEqual(config.load(self.file)["sources"], [])
        self.assertEqual([s["name"] for s in config.add(self.file, [str(self.a)])[0]], ["My Sounds"])

    def test_a_file_with_a_mistake_is_never_written_over(self):
        for bad in ("{", '{"sources": 3}', '{"sources": [{"id": "A B", "name": "x", "folder": "C:\\\\x"}]}'):
            self.file.write_text(bad, encoding="utf-8")
            self.assertRaises(config.ConfigError, config.add, self.file, [str(self.b)])
            self.assertRaises(config.ConfigError, config.rename, self.file, "first", "x")
            self.assertEqual(self.file.read_text("utf-8"), bad)

    def test_many_at_the_same_time(self):
        for i in range(12):
            (self.top / f"p{i}").mkdir()
        bad = []

        def one(i):
            try:
                config.add(self.file, [str(self.top / f"p{i}")])
            except config.ConfigError as e:
                bad.append(str(e))
        ts = [threading.Thread(target=one, args=(i,)) for i in range(12)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual((bad, len(self.read()["sources"])), ([], 13))


if __name__ == "__main__":
    unittest.main()
