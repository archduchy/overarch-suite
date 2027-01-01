import json
import os
import subprocess
import threading
import time
import unittest
import unittest.mock
from pathlib import Path

from common import Bench
from app import send


class SendTest(unittest.TestCase):
    def setUp(self):
        self.b = Bench()
        self.b.scan()
        self.lib = self.b.lib()
        self.s = send.Sender(self.lib)
        self.cfg = self.b.cfg()
        self.game = str(self.b.projects / "Game Two")
        self.addCleanup(self.b.clean)
        self.addCleanup(self.lib.close)

    def ids(self, *names):
        return [self.lib.db.execute("SELECT id FROM files WHERE name=? AND lead=1", (n,)).fetchone()[0] for n in names]

    def new(self, before):
        now = self.b.everything()
        self.assertEqual({k: v for k, v in now.items() if k in before}, before)  # nothing that was there was touched
        return sorted(os.path.relpath(k, self.game) for k in now if k not in before)

    def test_plan_writes_nothing_and_copy_is_the_plan(self):
        before = self.b.everything()
        p = self.s.plan(self.cfg, self.ids("creak_01.wav", "SlamHeavy02.wav", "loose.wav"), self.game, "assets/sounds")
        self.assertEqual(self.new(before), [])
        self.assertFalse((Path(self.game) / "assets").exists())
        self.assertEqual((p["count"], p["makes"], p["lics"]["unknown"], p["lics"]["credit"]), (3, True, 1, 1))
        r = self.s.do(p["token"])
        self.assertEqual((r["ok"], r["copied"], r["failed"]), (True, 3, []))
        got = self.new(before)
        note = Path(r["credits"])
        self.assertEqual(got, sorted(["assets\\sounds\\" + n for n in ("SlamHeavy02.wav", "creak_01.wav", "loose.wav", note.name)]))
        for st in p["steps"]:
            self.assertEqual(Path(st["to"]).read_bytes(), Path(st["src"]).read_bytes())
        text = note.read_text("utf-8")
        for part in ("CC BY 4.0 (credit needed)", '"Heavy slam" by Bob, https://freesound.org/s/2/ (CC BY 4.0)', "License: unknown. Find out before publishing.", "https://creativecommons.org/licenses/by/4.0/"):
            self.assertIn(part, text)
        self.assertFalse(self.s.do(p["token"])["ok"])  # a list counts once

    def test_never_overwrites(self):
        d = Path(self.game) / "s"
        d.mkdir()
        (d / "creak_01.wav").write_bytes(b"mine")
        (d / "SlamHeavy02.wav").write_bytes((self.b.sounds / "doors" / "SlamHeavy02.wav").read_bytes())
        before = self.b.everything()
        p = self.s.plan(self.cfg, self.ids("creak_01.wav", "SlamHeavy02.wav"), self.game, "s")
        self.assertEqual([(s["name"], s["state"]) for s in p["steps"]], [("creak_01 (2).wav", "renamed"), ("SlamHeavy02.wav", "same")])
        r = self.s.do(p["token"])
        self.assertEqual(r["copied"], 1)
        self.assertEqual(self.new(before), sorted(["s\\creak_01 (2).wav", "s\\" + Path(r["credits"]).name]))

    def test_name_taken_after_the_list(self):
        p = self.s.plan(self.cfg, self.ids("creak_01.wav", "loose.wav"), self.game, "s")
        (Path(self.game) / "s").mkdir()
        (Path(self.game) / "s" / "creak_01.wav").write_bytes(b"mine")
        t = self.b.sounds / "loose.wav"
        t.write_bytes(t.read_bytes() + b"xx")
        r = self.s.do(p["token"])
        self.assertEqual((r["copied"], [f["why"] for f in r["failed"]]), (0, ["a file with that name is there by now", "it changed since the list was made"]))
        self.assertEqual((Path(self.game) / "s" / "creak_01.wav").read_bytes(), b"mine")
        self.assertEqual([x.name for x in (Path(self.game) / "s").iterdir()], ["creak_01.wav"])

    def test_model_brings_its_files(self):
        obj = self.lib.db.execute("SELECT id FROM files WHERE name='barrel.obj'").fetchone()[0]
        p = self.s.plan(self.cfg, [obj], self.game, "m")
        self.assertEqual(sorted(os.path.relpath(s["to"], self.game) for s in p["steps"]), ["m\\Textures\\colormap.png", "m\\barrel.mtl", "m\\barrel.obj"])
        (Path(self.game) / "m" / "Textures").mkdir(parents=True)
        (Path(self.game) / "m" / "Textures" / "colormap.png").write_bytes(b"other")
        p = self.s.plan(self.cfg, [obj], self.game, "m")
        self.assertEqual([(s["state"], s["why"]) for s in p["steps"]], [("clash", "Textures\\colormap.png")])
        self.assertEqual(p["count"], 0)

    def test_companions_stay_inside(self):
        d = self.b.packs / "kit" / "Models" / "OBJ format"
        (self.b.packs / "secret.txt").write_text("x")
        for name in ("../../../secret.txt", str(self.b.packs / "secret.txt"), "\\\\server\\share\\x.mtl", "a\0b"):
            (d / "bad.obj").write_text(f"mtllib {name}\n")
            self.assertEqual(send.needs(str(d / "bad.obj"))[0], [], name)

    def test_model_whose_files_cannot_be_read_is_said(self):
        ids = self.gltf("tex/a.png")
        (self.b.packs / "odd" / "car.gltf").write_text("{ oops")
        logged = []
        self.s.log = logged.append
        p = self.s.plan(self.cfg, ids, self.game, "")
        self.assertEqual(p["say"], ["car.gltf: the files it uses cannot be read from it, so none are copied with it."])
        self.assertIn("car.gltf", logged[0])

    def test_only_a_model_that_names_files_can_be_too_large(self):
        """The other kinds have nothing to read in them, whatever their size."""
        d = self.b.packs / "odd"
        for n in ("big.stl", "big.blend", "big.glb"):
            with open(d / n, "wb") as f:
                subprocess.run(["fsutil", "sparse", "setflag", str(d / n)], capture_output=True, creationflags=0x08000000)
                f.truncate(200_000_001)
        self.b.scan()
        for n, said in (("big.stl", 0), ("big.blend", 0), ("big.glb", 1)):
            bad = []
            self.assertEqual((send.needs(str(d / n), bad), len(bad)), (([], []), said), n)
        ids = [self.lib.db.execute("SELECT id FROM files WHERE name=?", (n,)).fetchone()[0] for n in ("big.stl", "big.blend", "big.glb")]
        with unittest.mock.patch.object(send.shutil, "disk_usage", return_value=type("Room", (), {"free": 10**12})):
            self.assertEqual(self.s.plan(self.cfg, ids, self.game, "")["say"], ["big.glb: the files it uses cannot be read from it, so none are copied with it."])

    def test_a_file_that_does_not_open_is_not_called_missing(self):
        ids, src, stat = self.ids("creak_01.wav"), self.lib.get(self.ids("creak_01.wav")[0])["path"], os.stat
        for error, state in ((PermissionError(13, "Access is denied"), "shut"), (FileNotFoundError(2, "No such file"), "gone")):
            def refuse(p, *a, **k):
                if str(p) == src:
                    raise error
                return stat(p, *a, **k)
            with unittest.mock.patch.object(send.os, "stat", refuse):
                p = self.s.plan(self.cfg, ids, self.game, "")
            self.assertEqual([(s["state"], s.get("why")) for s in p["steps"]], [(state, "Access is denied" if state == "shut" else None)])
            self.assertEqual(p["count"], 0)

    def test_a_trouble_goes_into_the_log_once(self):
        """Every pause in typing makes a new list. The page says it each time, the log when it is new."""
        ids, car, logged = self.gltf("tex/a.png"), self.b.packs / "odd" / "car.gltf", []
        good = car.read_text()
        self.s.log = logged.append
        for text, said, lines in (("{ oops", 1, 1), ("{ oops", 1, 1), (good, 0, 1), ("{ oops", 1, 2), ("[1]", 1, 3), ("[1]", 1, 3)):
            car.write_text(text)
            self.assertEqual((len(self.s.plan(self.cfg, ids, self.game, "")["say"]), len(logged)), (said, lines), (text, logged))
        car.write_text(good)
        (Path(self.game) / "car.gltf").write_text(good)
        del logged[:]
        with unittest.mock.patch.object(send.filecmp, "cmp", side_effect=PermissionError(13, "Access is denied")):
            for _ in range(3):
                self.assertEqual(self.s.plan(self.cfg, ids, self.game, "")["steps"][0]["state"], "renamed")
        self.assertEqual(len(logged), 1, logged)

    def gltf(self, *files):
        d = self.b.packs / "odd"
        for n in files:
            (d / n).parent.mkdir(parents=True, exist_ok=True)
            (d / n).write_bytes(b"x " + n.encode())
        (d / "car.gltf").write_text(json.dumps({"images": [{"uri": n} for n in files]}))
        self.b.scan()
        return self.ids("car.gltf")

    def test_companions_only_where_a_file_may_go(self):
        ids = self.gltf(".git/hooks/post-checkout", ".git/hooks/a.png", "run.exe", "tex/a.png", "./tex/A.png")
        p = self.s.plan(self.cfg, ids, self.game, "")
        self.assertEqual([os.path.relpath(s["to"], self.game) for s in p["steps"]], ["car.gltf", "tex\\a.png"])
        self.assertEqual(len(p["say"]), 3)

    def test_companions_not_into_a_source_or_through_a_link(self):
        ids = self.gltf("tex/a.png", "lib/a.png", "lib/deep/b.png")
        self.cfg["sources"].append({"id": "x", "name": "X", "folder": str(Path(self.game) / "tex"), "skip": set()})
        outside = self.b.root / "outside"
        outside.mkdir()
        p = self.s.plan(self.cfg, ids, self.game, "")
        self.assertEqual([os.path.relpath(s["to"], self.game) for s in p["steps"]], ["car.gltf", "lib\\a.png", "lib\\deep\\b.png"])
        subprocess.run(["cmd", "/c", "mklink", "/J", str(Path(self.game) / "lib"), str(outside)], capture_output=True, creationflags=0x08000000)
        r = self.s.do(p["token"])
        self.assertEqual((r["copied"], [x["why"] for x in r["failed"]]), (1, ["its folder leads somewhere else"] * 2))
        self.assertEqual(list(outside.iterdir()), [])

    def test_credits_are_those_of_the_list(self):
        p = self.s.plan(self.cfg, self.ids("SlamHeavy02.wav"), self.game, "a")
        with self.lib.db:
            self.lib.db.execute("DELETE FROM files WHERE name='SlamHeavy02.wav'")
        self.assertIn("CC BY 4.0 (credit needed)", Path(self.s.do(p["token"])["credits"]).read_text("utf-8"))

    def test_credits_when_only_the_textures_are_new(self):
        ids = self.gltf("tex/a.png")
        (Path(self.game) / "m").mkdir()
        (Path(self.game) / "m" / "car.gltf").write_bytes((self.b.packs / "odd" / "car.gltf").read_bytes())
        r = self.s.do(self.s.plan(self.cfg, ids, self.game, "m")["token"])
        text = Path(r["credits"]).read_text("utf-8")
        self.assertEqual(r["copied"], 1)
        self.assertIn("(belongs to car.gltf)", text)
        self.assertIn("Odd Asset License", text)

    def test_refused_places(self):
        ids = self.ids("creak_01.wav")
        outside = self.b.root / "outside"
        outside.mkdir()
        subprocess.run(["cmd", "/c", "mklink", "/J", str(Path(self.game) / "door"), str(outside)], capture_output=True, creationflags=0x08000000)
        self.assertTrue((Path(self.game) / "door").exists())
        for sub in ("..", "a/../..", "../Game One", "C:\\Windows", "/abs", "\\\\srv\\x", "a:b", "con", "a/NUL.txt", "x.", " y /z", "door", "door/deeper", ".git", ".claude/x", "a\0", "/".join("a" * 13)):
            with self.assertRaises(send.Refused, msg=sub):
                self.s.plan(self.cfg, ids, self.game, sub)
        for project in ("", "Game Two", "D:\\", str(self.b.sounds), str(self.b.packs / "kit"), str(self.b.root / "no"), os.environ["SystemRoot"], str(send.ROOT), str(send.ROOT / "data")):
            with self.assertRaises(send.Refused, msg=project):
                self.s.plan(self.cfg, ids, project, "")
        self.assertEqual(list(outside.iterdir()), [])
        self.assertTrue(self.s.allowed_project(self.cfg, self.game, set()))
        self.assertFalse(self.s.allowed_project(self.cfg, str(self.b.projects / "skipme"), set()))
        self.assertFalse(self.s.allowed_project(self.cfg, self.game + "\\..", set()))

    def test_folder_turned_into_a_link_after_the_list(self):
        p = self.s.plan(self.cfg, self.ids("creak_01.wav"), self.game, "late")
        outside = self.b.root / "outside"
        outside.mkdir()
        subprocess.run(["cmd", "/c", "mklink", "/J", str(Path(self.game) / "late"), str(outside)], capture_output=True, creationflags=0x08000000)
        self.assertFalse(self.s.do(p["token"])["ok"])
        self.assertEqual(list(outside.iterdir()), [])

    def test_stop_leaves_no_half_file(self):
        big = self.b.sounds / "big.wav"
        with open(big, "wb") as f:
            f.truncate(300_000_000)
        self.b.scan()
        p = self.s.plan(self.cfg, self.ids("big.wav"), self.game, "b")
        got = []
        t = threading.Thread(target=lambda: got.append(self.s.do(p["token"])))
        t.start()
        end = time.monotonic() + 20
        while not self.s.busy["done"] and time.monotonic() < end:
            time.sleep(0.001)
        self.s.halt.set()
        t.join()
        self.assertEqual((got[0]["copied"], got[0]["stopped"]), (0, True))
        self.assertEqual(list((Path(self.game) / "b").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
