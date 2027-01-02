import contextlib
import ctypes
import json
import sqlite3
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
from pathlib import Path

from common import Bench, HERE  # noqa: F401
from app import check, config, store


class LibraryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = Bench()
        cls.b.scan()
        cls.lib = cls.b.lib()

    @classmethod
    def tearDownClass(cls):
        cls.lib.close()
        cls.b.clean()

    def names(self, **q):
        self.assertTrue(check.query(q), q)
        return sorted(r["name"] for r in self.lib.find(q)["rows"])

    def test_words(self):
        for text, want in {"creak": ["creak_01.wav"], "doors slam": ["SlamHeavy02.wav"], "heavy 02": ["SlamHeavy02.wav"], "slamheavy": ["SlamHeavy02.wav"], "bob": ["SlamHeavy02.wav"],
                           "tag:wood": ["creak_01.wav"], '"heavy slam"': ["SlamHeavy02.wav"], '"slam heavy"': ["SlamHeavy02.wav"], "smoke": ["flipbook.png"], "zzz": [], "*": [], '"': [], "a OR b": [],
                           "tag:": [], "') --": []}.items():
            self.assertEqual(self.names(text=text), want, text)

    def test_every_word_counts(self):
        """Also the 13th and later, up to the longest text the search field takes."""
        many = "creak door " * 6
        self.assertEqual(self.names(text=many), ["creak_01.wav"])
        self.assertEqual(self.names(text=many + "zzz"), [])
        self.assertEqual(self.names(text=many + "-creak"), [])
        for text in ("c " * 100, "-c " * 66, "tag:c " * 33):
            self.assertTrue(check.query({"text": text}))
            self.names(text=text)

    def test_lists_are_whole(self):
        """Folders, copies in projects, formats and files that are gone: all of them, however many."""
        b = Bench()
        self.addCleanup(b.clean)
        b.scan()
        lib = b.lib()
        self.addCleanup(lib.close)
        uses = len(lib.details(lib.find({"text": "creak"})["rows"][0]["id"])["uses"])
        with lib.db:
            fid, path, cols = lib.db.execute("SELECT id, path FROM files WHERE name='creak_01.wav'").fetchone()[:2] + ("path, source, dir, name, ext, type",)
            source = lib.db.execute("SELECT source FROM files WHERE id=?", (fid,)).fetchone()[0]
            lib.db.executemany(f"INSERT INTO files({cols}) VALUES(?,?,?,?,?,?)", [(f"{path}.{i}", source, f"many\\f{i:04}", f"x{i}.wav", ".wav", "sound") for i in range(1600)])
            lib.db.executemany("INSERT INTO uses(file, project, path, kind) VALUES(?,?,?,?)", [(fid, f"game {i:02}", f"g\\{i}.wav", "copy") for i in range(60)])
            lib.db.execute("UPDATE files SET gkey=7 WHERE id=? OR name LIKE 'x__.wav'", (fid,))
            lib.db.executemany("INSERT INTO mine.stars VALUES(?,1)", [(f"C:\\gone\\{i}.wav",) for i in range(70)])
        self.assertEqual(len(lib.folders(source, "many")), 1600)
        d = lib.details(fid)
        self.assertEqual((len(d["uses"]), len(d["formats"]), len(lib.lost("stars"))), (uses + 60, 91, 70))

    def test_leave_words_out(self):
        both, creak, slam = ["SlamHeavy02.wav", "creak_01.wav"], ["creak_01.wav"], ["SlamHeavy02.wav"]
        for text, want in {"door": both, "door -creak": slam, "-creak door": slam, "door -creaking": slam, "door -creaks": slam, 'door -"heavy slam"': creak, 'door -"slam heavy"': creak, "door -tag:wood": slam,
                           "door -tag:heavy": both, "door -creak -slam": [], "door -": both, "door - creak": creak, "door --creak": slam, "door-creak": creak, "door -cre": both, 'door -"': both, "door -tag:": both,
                           "door -bob": creak, "-": [], "- -": [], '-""': []}.items():
            self.assertEqual(self.names(text=text), want, text)
        everything = self.names()
        self.assertEqual(self.names(text="-creak"), [n for n in everything if n != "creak_01.wav"])  # only a word to leave out: all the rest
        self.assertEqual(self.names(text="-door -tag:love"), [n for n in everything if n not in both + ["heart.png"]])
        self.assertEqual(self.names(text="-creak", type="sound"), ["SlamHeavy02.wav", "loose.wav"])
        self.assertEqual(self.lib.find({"text": "door -creak"})["counts"], {"sound": 1})
        self.assertEqual(store.match("sci-fi")[1], "")  # a minus inside a word is no sign
        self.assertEqual(self.names(text="creak_01-door"), creak)
        self.assertNotIn("carpet", store.forms("car"))
        self.assertTrue({"slamming", "slams"} <= set(store.forms("slam")) and "scraping" in store.forms("scrape"))

    def test_played(self):
        find = lambda **q: self.lib.find(q)["rows"]
        ids = {r["name"]: r["id"] for r in find()}
        self.assertEqual((self.names(heard="yes"), [r for r in find() if r["heard"]]), ([], []))
        for name in ("creak_01.wav", "theme.wav", "loose.wav", "creak_01.wav"):
            self.lib.played(ids[name])
            time.sleep(0.005)
        self.assertEqual([r["name"] for r in find(heard="yes")], ["creak_01.wav", "loose.wav", "theme.wav"])  # the last one first, each once
        self.assertEqual([r["name"] for r in find(heard="yes", sort="short")], ["loose.wav", "creak_01.wav", "theme.wav"])
        self.assertEqual([r["name"] for r in find(heard="yes", text="door")], ["creak_01.wav"])
        self.assertEqual(sorted(r["name"] for r in find() if r["heard"]), ["creak_01.wav", "loose.wav", "theme.wav"])
        with self.lib.db:
            self.lib.db.execute("UPDATE mine.heard SET at=at-86400000 WHERE path LIKE '%theme.wav'")
        self.assertEqual(({r["name"] for r in find() if r["heard"]}, len(find(heard="yes"))), ({"creak_01.wav", "loose.wav"}, 3))  # yesterday: found, but not quieter
        with unittest.mock.patch.object(store, "HEARD", 2):
            self.lib.played(ids["loose.wav"])
        self.assertEqual([r["name"] for r in find(heard="yes")], ["loose.wav", "creak_01.wav"])  # the oldest go
        self.lib.played(10 ** 9)  # a file that is gone
        self.lib.star([ids["loose.wav"]], True)
        self.lib.played_clear()
        self.assertEqual((find(heard="yes"), self.names(coll="stars")), ([], ["loose.wav"]))
        self.lib.star([ids["loose.wav"]], False)
        self.assertEqual(self.lib.paths([ids["loose.wav"], 10 ** 9]), {"ok": True, "paths": [str(self.b.sounds / "loose.wav")]})

    def test_filters(self):
        self.assertEqual(self.names(type="model"), ["barrel.glb", "rock.glb", "tree.glb"])  # one of each, not three formats
        self.assertEqual(self.names(folder="kit\\Models\\OBJ format", source="packs", type="model"), ["barrel.obj", "tree.obj"])
        self.assertEqual(self.names(lic="credit"), ["SlamHeavy02.wav", "heart.png"])
        self.assertEqual(self.names(length="5"), ["SlamHeavy02.wav", "theme.wav"])
        self.assertEqual(self.names(used="Game One"), ["creak_01.wav"])
        self.assertEqual(self.names(used="any"), ["creak_01.wav", "heart.png"])
        self.assertEqual(self.lib.find({"text": "door"})["counts"], {"sound": 2})
        self.assertEqual([r["name"] for r in self.lib.find({"source": "sounds", "sort": "short"})["rows"]], ["loose.wav", "creak_01.wav", "SlamHeavy02.wav", "theme.wav"])
        self.assertEqual([f["name"] for f in self.lib.folders("packs", "")], ["flipbook", "icons", "kit", "odd"])
        self.assertEqual([f["path"] for f in self.lib.folders("packs", "flipbook")], ["flipbook\\smoke"])

    def test_a_new_collection_and_its_files_are_saved_together(self):
        two = [r["id"] for r in self.lib.find({"type": "sound"})["rows"][:2]]
        self.assertTrue(self.lib.coll_new("Both", two)["ok"])
        self.assertEqual({c["name"]: c["n"] for c in self.lib.collections()}, {"Starred": 0, "Both": 2})
        self.lib.db.execute("CREATE TEMP TRIGGER full BEFORE INSERT ON mine.members BEGIN SELECT RAISE(ABORT, 'made up'); END")
        with self.assertRaises(sqlite3.Error):
            self.lib.coll_new("Half", two)
        self.lib.db.execute("DROP TRIGGER full")
        self.assertEqual([c["name"] for c in self.lib.collections()], ["Starred", "Both"])
        self.lib.coll_delete(self.lib.collections()[1]["id"])

    def test_stars_and_collections(self):
        i = self.lib.find({"text": "creak"})["rows"][0]["id"]
        self.lib.star([i], True)
        self.assertEqual(self.names(coll="stars"), ["creak_01.wav"])
        c = self.lib.coll_new("  Doors  ", [])
        self.assertEqual(c["name"], "Doors")
        self.assertFalse(self.lib.coll_new("doors", [i])["ok"])
        self.assertFalse(self.lib.coll_new(" ", [i])["ok"])
        self.lib.coll_put(c["id"], [i], True)
        self.assertEqual(self.names(coll=str(c["id"])), ["creak_01.wav"])
        (self.b.sounds / "doors" / "creak_01.wav").rename(self.b.root / "elsewhere.wav")
        self.b.scan()
        self.assertEqual(len(self.lib.lost("stars")), 1)  # gone from the disk: still in the collection, said as missing
        (self.b.root / "elsewhere.wav").rename(self.b.sounds / "doors" / "creak_01.wav")
        self.b.scan()
        self.assertEqual((self.lib.lost("stars"), self.names(coll="stars")), ([], ["creak_01.wav"]))
        self.assertTrue(self.lib.coll_rename(c["id"], "Old doors")["ok"])
        self.lib.coll_delete(c["id"])
        self.assertEqual([x["name"] for x in self.lib.collections()], ["Starred"])
        self.lib.star([self.lib.find({"text": "creak"})["rows"][0]["id"]], False)


class DamageTest(unittest.TestCase):
    def test_stars_from_an_older_version(self):
        """mine.db as 1.2.1 wrote it, without the list of played sounds: it gets one, and the stars stay."""
        b = Bench()
        self.addCleanup(b.clean)
        b.scan()
        lib = b.lib()
        lib.star([1], True)
        with lib.db:
            lib.db.execute("DROP TABLE mine.heard")
        lib.close()
        lib = b.lib()
        self.addCleanup(lib.close)
        lib.played(1)
        self.assertEqual((lib.collections()[0]["n"], len(lib.find({"heard": "yes"})["rows"])), (1, 1))

    def test_damaged_index_starts_new_and_stars_stay(self):
        b = Bench()
        self.addCleanup(b.clean)
        b.scan()
        lib = b.lib()
        lib.star([1], True)
        lib.close()
        (b.data / "index.db").write_bytes(b"rubbish" * 1000)
        lib = b.lib()
        self.assertEqual((lib.summary()["total"], len(lib.lost("stars"))), (0, 1))
        lib.close()
        b.scan()
        lib = b.lib()
        self.assertEqual(lib.lost("stars"), [])
        lib.close()

    def test_damage_inside_is_met_by_a_query(self):
        """The file opens, but a page in the middle is rubbish: the window puts it aside, the stars stay."""
        from app import window
        b = Bench()
        self.addCleanup(b.clean)
        b.scan()
        lib = b.lib()
        lib.star([1], True)
        with lib.db:
            lib.db.executemany("INSERT INTO files(path, source, dir, name, ext, type, size, mtime) VALUES(?,'sounds','d','n','.wav','sound',1,1)",
                               [(f"x{i}" * 20,) for i in range(4000)])
        lib.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        lib.close()
        f = b.data / "index.db"
        d = bytearray(f.read_bytes())
        hit = [at for at in range(4096 * 8, len(d), 4096) if d[at] == 0x0D and b"x123x123" in d[at:at + 4096]]  # rows, not an index: it still opens
        self.assertTrue(hit)
        for at in hit:
            d[at:at + 4096] = b"\x55" * 4096
        f.write_bytes(d)
        app = window.App(b.settings, b.data, hidden=True)
        app.lib = store.Library(b.data, app.log)
        self.addCleanup(app.lib.close)
        with self.assertRaises(sqlite3.DatabaseError):
            app.lib.db.execute("SELECT max(length(path)), max(name) FROM files").fetchone()
        api = window.Api(app)
        r = api._do(lambda: app.lib.db.execute("SELECT max(length(path)), max(name) FROM files").fetchone())
        self.assertIn("stars and collections are safe", r["say"])
        self.assertEqual((api.find({})["rows"], len(app.lib.lost("stars")), api.info()["error"]), ([], 1, app.note))
        self.assertEqual(len(list(b.data.glob("index.damaged-*.db"))), 1)

    def test_reading_the_index_ahead(self):
        """No index yet is no fault, one that can't be opened is only logged, and the file is let go: a damaged one gets put aside."""
        b = Bench()
        self.addCleanup(b.clean)
        b.data.mkdir(exist_ok=True)
        said = []
        store.warm(b.data, said.append)
        self.assertEqual(said, [])
        with unittest.mock.patch("builtins.open", side_effect=PermissionError("held")), \
                unittest.mock.patch.object(Path, "is_file", return_value=True):
            store.warm(b.data, said.append)
        self.assertEqual(said, ["index.db could not be read ahead: held"])
        (b.data / "index.db").write_bytes(b"rubbish" * 1000)
        store.warm(b.data, said.append)
        lib = b.lib()
        self.assertEqual((lib.summary()["total"], len(said)), (0, 1))
        self.assertEqual(len(list(b.data.glob("index.damaged-*.db"))), 1)
        lib.close()

    def test_damaged_stars_are_never_replaced(self):
        b = Bench()
        self.addCleanup(b.clean)
        b.scan()
        for n in ("index.db", "mine.db"):
            (b.data / n).write_bytes(b"rubbish" * 1000)
        with self.assertRaises(store.MineDamaged):
            b.lib()
        self.assertEqual((b.data / "mine.db").read_bytes(), b"rubbish" * 1000)

    def test_settings(self):
        b = Bench()
        self.addCleanup(b.clean)
        for bad in ("{", "[]", '{"sources":[{"id":"A b","name":"x","folder":"C:\\\\x"}]}', '{"sources":[{"id":"a","name":"x","folder":"x"}]}', '{"sources":[{"id":"a","name":"x"}]}'):
            b.settings.write_text(bad)
            with self.assertRaises(config.ConfigError):
                b.cfg()
        config.load(HERE.parent / "settings.json")


@contextlib.contextmanager
def held(path):
    """Another program has the file open for itself alone: nobody can read, replace or rename it."""
    k = ctypes.WinDLL("kernel32")
    k.CreateFileW.restype, k.CreateFileW.argtypes = ctypes.c_void_p, [ctypes.c_wchar_p] + [ctypes.c_uint32] * 2 + [ctypes.c_void_p] + [ctypes.c_uint32] * 2 + [ctypes.c_void_p]
    h, open_ = k.CreateFileW(str(path), 0x80000000, 0, None, 3, 0, None), [1]
    assert h != ctypes.c_void_p(-1).value, "not held"

    def free():
        if open_:
            open_.clear()
            k.CloseHandle(ctypes.c_void_p(h))
    try:
        yield free
    finally:
        free()


class KeptTest(unittest.TestCase):
    """window-settings.json: theme, last project, picked folders. A file that can't be read is never empty."""

    def app(self):
        from app.window import App
        return App(self.b.settings, self.b.data, hidden=True)

    def setUp(self):
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.b.data.mkdir(exist_ok=True)
        self.p = self.b.data / "window-settings.json"
        self.now = lambda: json.loads(self.p.read_text("utf-8"))

    def test_kept_and_read_again(self):
        a = self.app()
        self.assertEqual((a.picked_folders(), a.last_used()), ([], None))
        for f in ("one", "two", "one"):
            a.keep_picked(f)
        a.keep_last({"project": "p", "sub": "s"})
        self.assertTrue(a.look_save(theme="light"))
        self.assertEqual(self.now(), {"picked": ["two", "one"], "last": {"project": "p", "sub": "s"}, "theme": "light"})
        b = self.app()
        self.assertEqual((b.picked_folders(), b.last_used(), b.theme), (["two", "one"], {"project": "p", "sub": "s"}, "light"))
        for i in range(25):
            b.keep_picked(str(i))
        self.assertEqual(self.now()["picked"], [str(i) for i in range(5, 25)])

    def test_listening(self):
        """Volume, again and again, play on select: nothing saved yet, values that make no sense, kept, read again."""
        usual = {"volume": 100, "loop": False, "follow": False}
        a = self.app()
        self.assertEqual(a.listening(), usual)
        self.p.write_text(json.dumps({"theme": "light", "listen": {"volume": 400, "loop": "yes", "follow": True, "old": 1}}))
        a = self.app()
        self.assertEqual(a.listening(), {**usual, "follow": True})
        a.keep_listening({"volume": 35})
        self.assertEqual(self.now(), {"theme": "light", "listen": {"volume": 35, "loop": False, "follow": True}})
        self.assertEqual(self.app().listening(), {"volume": 35, "loop": False, "follow": True})
        self.p.write_text(json.dumps({"listen": [1]}))
        self.assertEqual(self.app().listening(), usual)

    def test_listening_while_the_file_is_held(self):
        was = {"listen": {"volume": 20, "loop": True, "follow": False}}
        self.p.write_text(json.dumps(was))
        with held(self.p):
            a = self.app()
            a.keep_listening({"follow": True})
            self.assertEqual(a.listening()["follow"], True)
        self.assertEqual(self.now(), was)
        a.keep_listening({"follow": True})
        self.assertEqual(self.now(), {"listen": {"volume": 20, "loop": True, "follow": True}})

    def test_held_at_the_start_and_while_saving(self):
        was = {"picked": ["old"], "last": {"project": "p", "sub": ""}, "theme": "light"}
        self.p.write_text(json.dumps(was))
        with held(self.p):
            a = self.app()
            self.assertEqual((a.theme, a.picked_folders(), a.last_used()), ("dark", [], None))
            a.keep_picked("new")
            a.keep_last({"project": "q", "sub": ""})
            self.assertEqual((a.picked_folders(), a.last_used()["project"]), (["new"], "q"))  # they count all the same
        self.assertEqual(self.now(), was)
        a.keep_picked("newer")
        self.assertEqual((self.now()["picked"], self.now()["theme"]), (["old", "new", "newer"], "light"))
        with held(self.p) as free:
            threading.Timer(0.3, free).start()  # for a moment only
            a.keep_picked("last")
        self.assertEqual(self.now()["picked"], ["old", "new", "newer", "last"])

    def test_damaged_is_put_aside(self):
        self.p.write_text("{ broken")
        a = self.app()
        self.assertEqual((a.theme, a.picked_folders()), ("dark", []))
        self.assertEqual((self.b.data / "window-settings.json.damaged").read_text(), "{ broken")


class LogTest(unittest.TestCase):
    def setUp(self):
        from app.window import App
        self.b = Bench()
        self.addCleanup(self.b.clean)
        self.b.scan()
        self.app = App(self.b.settings, self.b.data, hidden=True)
        self.app.open_library()
        self.addCleanup(self.app.lib.close)

    def test_a_log_that_cannot_be_written_is_said_on_the_page(self):
        from app.window import Api
        log, api = self.b.data / "app.log", Api(self.app)
        self.assertEqual(api.info()["error"], "")
        log.mkdir()  # nothing can be written to that name
        with contextlib.redirect_stderr(None):
            self.app.log("first")
            said = api._do(lambda: 1 / 0)["say"]
        self.assertIn("ZeroDivisionError", said)
        for _ in range(2):
            self.assertRegex(api.info()["error"], r"^data\\app\.log cannot be written \(.+\)\. The last thing for it: ZeroDivisionError")
        log.rmdir()
        self.assertEqual(api.info()["error"], "")
        text = log.read_text("utf-8")
        self.assertEqual((text.count("first"), text.count("ZeroDivisionError")), (1, 1))  # nothing got lost

    def test_the_page_hears_which_projects_cannot_be_listed(self):
        from app.window import Api
        self.app.log = lambda text: None
        with unittest.mock.patch.object(config.os, "scandir", side_effect=PermissionError(13, "Permission denied", "x", 5)):
            r = Api(self.app).projects()
        self.assertEqual((r["projects"], len(r["unread"])), ([], 1))
        self.assertIn(self.app.cfg["projects_in"], r["unread"][0])
        self.assertEqual(Api(self.app).projects()["unread"], [])

    def test_the_projects_folder_is_told_once(self):
        from app.window import Api
        api, said = Api(self.app), []
        self.app.log = said.append

        def broken(cfg, bad=None, left=None):
            left.append(("x", "x: Access is denied"))
            return []
        for fn, lines in ((broken, 1), (broken, 1), (config.projects, 1), (broken, 2)):
            with unittest.mock.patch.object(config, "projects", fn):
                self.assertEqual(api.projects()["last"], None)
            self.assertEqual(len(said), lines, said)


class FolderWindowTest(unittest.TestCase):
    """Windows' folder window up to the moment it would appear, and what comes after it."""

    def pick(self, answer, start=""):
        from app import folderdialog as fd
        real, seen, opt = fd._call, [], ctypes.c_uint32()

        def call(obj, place, *args, types=()):
            seen.append(place)
            if place == fd.SHOW:
                real(obj, fd.GET_OPTIONS, ctypes.byref(opt), types=[ctypes.c_void_p])
                return answer
            return real(obj, 13 if place == fd.GET_RESULT else place, *args, types=types)  # 13: the folder it stands in
        with unittest.mock.patch.object(fd, "_call", call):
            try:
                return fd.pick(0, start), seen, opt.value
            finally:
                self.assertEqual(seen.count(fd.RELEASE), 1 + bool(start) + (fd.GET_RESULT in seen))

    def test_a_folder_comes_back(self):
        d = tempfile.mkdtemp(prefix="foleytest-\u00e4 ")
        self.addCleanup(os.rmdir, d)
        got, _, opt = self.pick(0, d)
        self.assertTrue(os.path.samefile(got, d), got)
        self.assertEqual(opt & 0x68, 0x68)

    def test_cancel_and_failure(self):
        self.assertEqual(self.pick(0x800704C7)[0], "")
        with self.assertRaisesRegex(OSError, "80004005"):
            self.pick(0x80004005)


class CheckTest(unittest.TestCase):
    def test_only_the_list(self):
        for name, args in [("find", [{}]), ("find", [{"text": "a", "offset": 100}]), ("item", [5]), ("thumbs", [[1, 2]]), ("star", [[1], True]), ("plan", [[1], "D:\\x", "a/b"]), ("scan_start", []),
                           ("find", [{"heard": "yes", "sort": "heard"}]), ("listen", [{"volume": 0}]), ("listen", [{"volume": 100, "loop": True, "follow": False}]), ("heard", [5]), ("heard_clear", []), ("paths", [[1, 2]]), ("copy_files", [[1, 2]]), ("credits", [[1]])]:
            self.assertTrue(check.allowed(name, args), (name, args))
        for name, args in [("find", [{"text": "a", "x": 1}]), ("find", [{"sort": "name; DROP"}]), ("find", [{"offset": -1}]), ("find", [{"type": ["a"]}]), ("find", [[]]), ("find", []), ("find", [{"coll": "1 OR 1"}]),
                           ("find", [{"offset": ""}]), ("find", [{"text": "a\0b"}]), ("item", ["5"]), ("item", [True]), ("item", [0]), ("thumbs", [list(range(1, 40))]), ("star", [[1], 1]), ("_hub", []), ("__class__", []),
                           ("send", ["../x"]), ("plan", [[], "a", "b"]), ("plan", [list(range(1, 600)), "a", "b"]), ("theme", ["dark"]), ("win_theme", ["dark"]), ("win_close", []), ("scan_start", [1]), ("info.__class__", []), (["find"], []),
                           ("find", [{"heard": "no"}]), ("listen", [{}]), ("listen", [{"volume": 101}]), ("listen", [{"volume": -1}]), ("listen", [{"volume": 5.5}]), ("listen", [{"volume": True}]), ("listen", [{"loop": 1}]),
                           ("listen", [{"x": 1}]), ("listen", [[]]), ("heard", ["5"]), ("heard", []), ("heard_clear", [1]), ("paths", [[]]), ("paths", [["C:\\"]]),
                           ("copy_files", [["C:\\Windows\\win.ini"]]), ("copy_files", [[]]), ("copy_files", [5]), ("copy_files", [list(range(1, 502))]), ("credits", [["1"]])]:
            self.assertFalse(check.allowed(name, args), (name, args))

    def test_every_action_exists(self):
        from app.window import Api
        for name in set(check.RULES) | check.NONE:
            self.assertTrue(callable(getattr(Api, name, None)), name)
        self.assertEqual({n for n in vars(Api) if not n.startswith("_")}, set(check.RULES) | check.NONE)

    def test_the_window_messages(self):
        """The page's whole reach is check.py's list and the kit's nine, each with its own check."""
        from app.window import WINDOW, Api, App
        self.assertEqual(WINDOW, {"win_state", "win_min", "win_zoom", "win_close", "win_fullscreen", "win_drag", "win_frame", "win_theme", "win_motion"})
        self.assertEqual({n for n in dir(Api) if not n.startswith("_")}, set(check.RULES) | check.NONE | WINDOW)
        may = App.__new__(App).allowed  # no window and no data needed for it
        for name, args in [("win_state", []), ("win_min", []), ("win_zoom", []), ("win_close", []), ("win_fullscreen", []), ("win_drag", ["move"]), ("win_drag", ["nw"]),
                           ("win_frame", [1240, 820, False]), ("win_theme", ["dark"]), ("win_theme", ["light"]), ("win_motion", [True]), ("find", [{}]), ("scan_start", [])]:
            self.assertTrue(may(name, args), (name, args))
        for name, args in [("win_state", [1]), ("win_min", ["x"]), ("win_close", [None]), ("win_fullscreen", [True]), ("win_drag", ["s"]), ("win_drag", []), ("win_frame", [1240, 820]), ("win_frame", ["1", 2, True]), ("win_frame", [1, 2, 1]),
                           ("win_frame", [-1, 820, False]), ("win_theme", ["red"]), ("win_theme", [["dark"]]), ("win_motion", [1]), ("win_motion", ["true"]), ("theme", ["dark"]), ("win_post", [16]), ("_win", []), ("_do", []), (["win_min"], []), ("win_min", {}), ("find", [{"x": 1}])]:
            self.assertFalse(may(name, args), (name, args))

    def test_the_messages_of_the_parts(self):
        """What the kit's parts add to the page's reach, and nothing more: no words, no icon beside the clock, no start entry, no hotkey."""
        from app.suiteparts import Parts
        from app.window import App
        app = App.__new__(App)
        app.kept = lambda name: {}
        parts = Parts(app, "", "x")
        self.assertEqual(set(parts.names), {"win_edit", "win_size", "win_keep", "win_kept", "win_dragout", "win_parts"})
        for name, args in [("win_keep", ["view", "grid"]), ("win_keep", ["sort", ""]), ("win_keep", ["sort", "new"]), ("win_keep", ["kind", "model"]), ("win_dragout", [["1", "2"]])]:
            self.assertTrue(parts.allowed(name, args), (name, args))
        for name, args in [("win_keep", ["view", ""]), ("win_keep", ["sort", "heard"]), ("win_keep", ["kind", "x"]), ("win_keep", ["text", "door"]), ("win_dragout", [[1]]), ("win_dragout", [["1"] * 51])]:
            self.assertFalse(parts.allowed(name, args), (name, args))

    def test_what_saves_runs_in_order(self):
        'Details left out.'
        from app.window import SAVES, App
        app = App.__new__(App)
        self.assertEqual(SAVES, {"star", "coll_new", "coll_rename", "coll_delete", "coll_put", "send", "listen", "heard", "heard_clear",
                                 "look_add", "source_rename", "source_remove"})
        self.assertTrue(SAVES <= set(check.RULES) | check.NONE and all(app.in_order(n, []) for n in SAVES))
        self.assertFalse(any(app.in_order(n, []) for n in (set(check.RULES) | check.NONE) - SAVES))

    def test_no_edge_anywhere(self):
        """The window is the family's own program: nothing opens, needs or falls back to Edge or WebView2."""
        for f in [HERE.parent / "Foley.pyw", *(HERE.parent / "app").rglob("*")]:
            if f.suffix in (".py", ".pyw", ".js", ".html"):
                t = f.read_text("utf-8").lower()
                self.assertFalse([w for w in ("import webview", "webview2_", "edgechromium", "msedge") if w in t], f.name)

    def test_a_file_left_open_turns_the_checks_red(self):
        """tests/all.sh: what is left open is told while it is cleared away, where an error can't end the program."""
        start = (HERE / "all.sh").read_text("utf-8").split("\nfor t in ")[0].replace('cd "$(dirname "$0")"', "true")
        for code, want in (("f = open('all.sh'); f = None", "1"), ("f = open('all.sh'); f.close()", "0"), ("raise SystemExit(3)", "3")):
            r = subprocess.run(["sh", "-c", start + '\none leak -c "$1"; cat "$L/leak.code"; rm -r "$L"', "sh", code], cwd=HERE, capture_output=True, text=True)
            self.assertEqual(r.stdout.strip(), want, (code, r.stderr))

    def test_the_kit_is_unchanged(self):
        """The copies of the suite kit are the kit's own files (kit/sync.py takes a new version over)."""
        kit = Path(os.environ.get("OVERARCH_KIT") or r"D:\claude\claude app\kit") / "sync.py"  # another folder: a kit that is not in use yet
        if not kit.is_file():
            self.fail("the kit is not on this PC")
        r = subprocess.run([sys.executable, "-B", str(kit), "--check", str(HERE.parent)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_no_look_or_icon_of_its_own(self):
        css, js, html = ((HERE.parent / "app" / "page" / f).read_text("utf-8") for f in ("app.css", "app.js", "index.html"))
        self.assertNotRegex(css, r"(?m)^:root\{|#[0-9a-f]{6}|@keyframes")
        self.assertNotIn("createElementNS", js)
        self.assertEqual(html.count("<svg"), 3)  # the logo's two and the kit's search icon
        self.assertNotRegex(js + html, r"innerHTML|insertAdjacentHTML|https?://(?!www\.w3\.org)")


class LeavingTest(unittest.TestCase):
    """Files dragged out or copied: only by their number in the list, only from the folders in the settings. The clipboard is a stand-in."""

    def setUp(self):
        from app.suiteparts import Parts
        from app.window import Api, App
        self.b = Bench()
        self.b.scan()
        self.app = App(self.b.settings, self.b.data, hidden=True)
        self.app.open_library()
        self.api, self.parts = Api(self.app), Parts(self.app, "", "x")
        self.id = {r["name"]: r["id"] for r in self.app.lib.find({})["rows"]}

    def tearDown(self):
        self.app.finish()
        self.b.clean()

    def drag(self, *names):
        return self.parts._files([str(self.id.get(n, n)) for n in names])

    def test_what_may_leave(self):
        slam, loose = str(self.b.sounds / "doors" / "SlamHeavy02.wav"), str(self.b.sounds / "loose.wav")
        self.assertEqual(self.drag("SlamHeavy02.wav", "loose.wav"), [slam, loose])
        self.assertEqual(self.api.copy_files([self.id["SlamHeavy02.wav"], self.id["loose.wav"], self.id["loose.wav"]]), {"ok": True, "n": 2})
        self.assertEqual(self.app.copied, [[slam, loose]])
        for odd in ("999999", "0", "-1", "1.0", " 1", "\u0661", "9" * 200, loose, "x"):
            self.assertIsNone(self.parts._files([odd]), odd)
            self.assertIsNone(self.drag("loose.wav", odd), odd)
        self.assertFalse(self.api.copy_files([999999])["ok"])

    def test_a_file_that_is_gone(self):
        (self.b.sounds / "loose.wav").unlink()
        self.assertIsNone(self.drag("loose.wav"))
        r = self.api.copy_files([self.id["SlamHeavy02.wav"], self.id["loose.wav"]])
        self.assertFalse(r["ok"])
        self.assertIn("loose.wav is no longer there", r["say"])
        self.assertEqual(self.app.copied, [], "all or none")

    def test_only_from_the_folders_in_the_settings(self):
        self.b.write(sources=[{"id": "packs", "name": "Packs", "folder": str(self.b.packs)}])
        self.app.reload()
        self.assertIsNone(self.drag("loose.wav"))
        self.assertIn("not in one of your folders", self.api.copy_files([self.id["loose.wav"]])["say"])
        self.assertTrue(self.drag("heart.png"))

    def test_not_through_a_link(self):
        doors, away = self.b.sounds / "doors", self.b.root / "elsewhere"
        doors.rename(away)
        subprocess.run(["cmd", "/c", "mklink", "/J", str(doors), str(away)], check=True, capture_output=True)
        try:
            self.assertTrue((doors / "SlamHeavy02.wav").is_file())
            self.assertIsNone(self.drag("SlamHeavy02.wav"))
            self.assertFalse(self.api.copy_files([self.id["SlamHeavy02.wav"]])["ok"])
        finally:
            os.rmdir(doors)  # the link only

    def test_who_wants_credit(self):
        r = self.api.credits([self.id[n] for n in ("creak_01.wav", "SlamHeavy02.wav", "loose.wav")])
        self.assertEqual((r["credit"], r["unknown"], len(r["lines"])), (1, 1, 1))
        self.assertIn('"Heavy slam" by Bob', r["lines"][0])
        self.assertEqual(self.api.credits([self.id["creak_01.wav"]]), {"ok": True, "credit": 0, "unknown": 0, "lines": []})

    def test_the_clipboard(self):
        """The real steps on a stand-in clipboard; Windows' own reader takes the list apart."""
        from app import clipboard
        shell, k = ctypes.WinDLL("shell32"), clipboard._k
        shell.DragQueryFileW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_wchar_p, ctypes.c_uint]
        files = [str(self.b.sounds / "loose.wav"), "D:\\M\u00fcsik \u97f3\\t\u00fcr 1.wav"]

        class Board:
            def __init__(self, busy=0, full=False):
                self.busy, self.full, self.did, self.got = busy, full, [], {}

            def CreateWindowExW(self, *a):
                return 77

            def DestroyWindow(self, h):
                self.did.append("destroy")

            def OpenClipboard(self, h):
                self.busy -= 1
                if self.busy >= 0:
                    return 0
                self.did.append(("open", h))
                return 1

            def EmptyClipboard(self):
                self.did.append("empty")
                return 1

            def RegisterClipboardFormatW(self, name):
                return {"Preferred DropEffect": 50000}[name]

            def SetClipboardData(self, kind, h):
                if self.full:
                    return 0
                if kind == clipboard.CF_HDROP:
                    out = []
                    for i in range(shell.DragQueryFileW(h, 0xFFFFFFFF, None, 0)):
                        buf = ctypes.create_unicode_buffer(400)
                        shell.DragQueryFileW(h, i, buf, 400)
                        out.append(buf.value)
                    self.got["files"] = out
                else:
                    self.got[kind] = ctypes.string_at(k.GlobalLock(h), 4)
                    k.GlobalUnlock(h)
                k.GlobalFree(h)
                return h

            def CloseClipboard(self):
                self.did.append("close")
        u = Board(busy=2)
        clipboard.put(files, u)
        self.assertEqual(u.got, {50000: b"\1\0\0\0", "files": files}, "a copy, never a move")
        self.assertEqual(u.did, [("open", 77), "empty", "close", "destroy"])
        u = Board(busy=99)
        with self.assertRaises(clipboard.Busy):
            clipboard.put(files, u, tries=2)
        self.assertEqual(u.did, ["destroy"], "a busy clipboard keeps what it has")
        u = Board(full=True)
        with self.assertRaises(OSError):
            clipboard.put(files, u)
        self.assertEqual(u.did[-2:], ["close", "destroy"])
        with self.assertRaises(ValueError):
            clipboard.put([], u)

    def test_a_check_never_reaches_the_real_clipboard(self):
        from app import clipboard
        with unittest.mock.patch.object(clipboard, "put", side_effect=AssertionError):
            self.assertTrue(self.api.copy_files([self.id["loose.wav"]])["ok"])
        self.app.hidden = False
        try:
            with unittest.mock.patch.object(clipboard, "put") as put:
                self.assertTrue(self.api.copy_files([self.id["loose.wav"]])["ok"])
            put.assert_called_once_with([str(self.b.sounds / "loose.wav")])
            with unittest.mock.patch.object(clipboard, "put", side_effect=clipboard.Busy):
                self.assertIn("Another program", self.api.copy_files([self.id["loose.wav"]])["say"])
        finally:
            self.app.hidden = True


class SecondStartTest(unittest.TestCase):
    """Closed and opened again at once: the program that is just ending still holds the lock."""

    def test_waits_for_the_one_that_is_ending(self):
        from app import shellwin
        from app.window import REOPEN, App
        self.assertGreater(REOPEN, shellwin.CALL_LIMIT + shellwin.END_LIMIT + shellwin.KILL_LIMIT)  # the longest an ending copy may take
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateMutexW.argtypes, k.CreateMutexW.restype = [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p], ctypes.c_void_p
        k.CloseHandle.argtypes = [ctypes.c_void_p]
        a, said = App.__new__(App), []
        a.app_id, a.title, a.hidden, a.mutex, a.log = f"Foley.Test.Ending{os.getpid()}", "Foley", True, None, said.append
        held = k.CreateMutexW(None, False, "Local\\" + a.app_id)  # made-up name, never the real app's
        self.assertTrue(held)
        other = threading.Timer(28, k.CloseHandle, [held])
        other.start()
        self.addCleanup(other.join)
        self.assertTrue(a.first(), said)
        k.CloseHandle(a.mutex)


class ScanEndTest(unittest.TestCase):
    """With the window a scan ends too: by itself, or by force when it does not listen; and then it is really gone."""

    def test_one_that_does_not_listen_is_gone_afterwards(self):
        from app.window import Scanner
        s, said, t = Scanner(None), [], []
        s.app = type("App", (), {"log": staticmethod(said.append)})

        class Deaf:  # takes three seconds to be cleared away after it was stopped by force
            stdin = type("In", (), {"write": staticmethod(lambda b: t.append(b)), "flush": staticmethod(lambda: None)})
            dead = None

            def poll(self):
                return 1 if self.dead and time.monotonic() > self.dead else None

            def kill(self):
                self.dead = time.monotonic() + 3

            def wait(self, limit):
                end = time.monotonic() + min(limit, 8 if self.dead else 0.1)
                while self.poll() is None:
                    if time.monotonic() > end:
                        raise subprocess.TimeoutExpired("scan", limit)
                    time.sleep(0.02)
        s.proc = Deaf()
        s.end()
        self.assertEqual((t, s.proc.poll(), said), ([b"stop\n"], 1, ["the scan did not stop by itself within 8 s and is ended"]))


if __name__ == "__main__":
    unittest.main()
