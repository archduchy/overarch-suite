"""Easel's tools in the link, with made-up pictures in throwaway folders: python -B -m unittest test_app_easel"""
import json
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np
from PIL import Image

from link import folders
from link.apps import easel, easel_worker
from link.safe import Refused, check

REAL = Path("D:/claude/easel/tools/pipeline/pixelcheck.py")
TOOLS = {t.name: t for t in easel.TOOLS}
PETAL = "M50 100 C30 92 8 62 6 38 C4 14 22 0 38 4 C44 6 48 10 50 16 C52 10 58 5 66 4 C84 2 98 18 94 42 C90 66 70 92 50 100 Z"


def here(argv, cwd, seconds, feed, cancel=None, env=None, memory=None):
    """The worker without a new Python for every call. test_paint uses the real child."""
    return json.dumps(json.loads(json.dumps(easel_worker.answer(json.loads(feed)), default=easel_worker.plain)))


child, easel.run = easel.run, here


class Case(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.top = Path(tempfile.mkdtemp(prefix="oveaseltest-"))
        cls.p = cls.top / "project"
        app = cls.top / "easel"
        for d in (cls.p, cls.top / "overarch", app / "output", app / ".pixelhub", app / "tools" / "pipeline"):
            d.mkdir(parents=True)
        if REAL.is_file():
            shutil.copy(REAL, app / "tools" / "pipeline")
        cls.app = SimpleNamespace(id="easel", name="Easel", folder=app, exe=Path(sys.executable), python=True)
        folders.begin(cls.top / "overarch", project=cls.p, guarded=([], []))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.top, ignore_errors=True)

    def use(self, tool, **a):
        check(TOOLS[tool].schema, a)
        r = TOOLS[tool].fn(self.app, a, threading.Event())
        for p in r.get("images", []) if isinstance(r, dict) else []:
            Image.open(p).verify()
        return r

    def no(self, words, tool, **a):
        with self.assertRaises(Refused) as e:
            self.use(tool, **a)
        self.assertIn(words, str(e.exception))

    def pixel(self, name, n=6, soft=False, off=False, k=1):
        """A little square that bobs up and down: true pixel art."""
        d = self.p / name
        d.mkdir(exist_ok=True)
        for i in range(n):
            f = np.zeros((24, 20, 4), np.uint8)
            y = 6 + [0, 1, 2, 2, 1, 0][i % 6]
            f[y:y + 10, 5:15] = (200, 80, 60, 255)
            f[y + 1:y + 4, 6:9] = (250, 220, 120, 255)
            if soft and i == 2:
                f[y, 5] = (200, 80, 60, 120)
            if off and i == 3:
                f[y + 5, 9] = (1, 2, 3, 255)
            Image.fromarray(f).resize((20 * k, 24 * k), Image.NEAREST).save(d / f"f_{i + 1}.png")
        return str(d)

    def grid(self, path, cols, rows):
        a = np.asarray(Image.open(path).convert("RGBA"))
        h, w = a.shape[0] // rows, a.shape[1] // cols
        return [a[r * h:(r + 1) * h, c * w:(c + 1) * w] for r in range(rows) for c in range(cols)]


@unittest.skipUnless(REAL.is_file(), "Easel is not on this PC")
class Pixel(Case):
    def test_check_says_what_is_wrong(self):
        r = self.use("check", frames=self.pixel("clean"))
        self.assertTrue(r["data"]["clean"], r["text"])
        self.assertEqual(r["data"]["colours"], 2)
        r = self.use("check", frames=self.pixel("bad", soft=True, off=True), palette=["#c8503c", "#fadc78"])
        self.assertFalse(r["data"]["clean"])
        self.assertIn("half see-through pixels in frame 3", r["text"])
        self.assertIn("outside the palette in frame 3, 4", r["text"])
        r = self.use("check", frames=self.pixel("big", k=4))
        self.assertEqual((r["data"]["zoom"], r["data"]["frame"]), (4, [20, 24]))

    def test_export_reads_back_and_never_overwrites(self):
        src, to = self.pixel("walk"), str(self.p / "done")
        r = self.use("export", frames=src, name="walk", to=to, ms=[80, 80, 80, 200, 80, 85], dry_run=True)
        self.assertFalse((self.p / "done" / "walk.gif").exists())
        r = self.use("export", frames=src, name="walk", to=to, ms=[80, 80, 80, 200, 80, 85])
        self.assertIn("pixel for pixel", r["text"])
        self.assertIn("10 ms", r["text"])
        for f in ("walk_1x.gif", "walk.gif", "walk.webp", "walk_8x.webp", "walk_sheet.png", "walk_sheet.json"):
            self.assertTrue((self.p / "done" / f).is_file(), f)
        self.assertEqual(len(list((self.p / "done" / "frames").iterdir())), 6)
        self.assertEqual(json.loads((self.p / "done" / "walk_sheet.json").read_text("utf-8"))["frames"], 6)
        before = (self.p / "done" / "walk.gif").read_bytes()
        self.no("already has", "export", frames=src, name="walk", to=to)
        self.assertEqual(before, (self.p / "done" / "walk.gif").read_bytes())
        self.use("export", frames=src, name="walk", to=to, overwrite=True)
        self.no("not clean pixel art", "export", frames=self.pixel("bad2", soft=True), name="x")

    def test_the_owners_art_is_never_written_over(self):
        d = self.app.folder / "output" / "wave"
        d.mkdir(parents=True)
        (d / "wave.gif").write_bytes(b"his")
        folders.begin(self.top / "overarch", project=self.app.folder, guarded=([], []))
        try:
            self.no("never written over", "export", frames=str(self._inside()), name="wave", to=str(d), overwrite=True)
        finally:
            folders.begin(self.top / "overarch", project=self.p, guarded=([], []))
        self.assertEqual((d / "wave.gif").read_bytes(), b"his")

    def _inside(self):
        d = self.app.folder / "mine"
        shutil.copytree(self.pixel("clean3"), d)
        return d


class Owner(Case):
    def test_rounds_and_notes(self):
        d = self.app.folder / "output" / "hop"
        for k, x in (("", b"new one"), ("prev2", b"second"), ("prev1", b"first")):
            (d / k).mkdir(parents=True, exist_ok=True)
            (d / k / "hop.gif").write_bytes(x)
        tag = easel._tag(d / "prev1" / "hop.gif")
        feedback = {"notes": [{"id": "n1", "anim": "hop/hop", "a": 3, "b": 5, "status": "open", "text": "the foot slides", "t": "2026-12-20 18:05", "reasons": ["timing"]},
                              {"id": "n2", "anim": "hop/hop", "a": 1, "b": 1, "status": "closed", "text": "too fast", "t": "2026-12-18 09:00", "closed": "2026-12-19 14:30"}],
                    "marks": {"hop/hop": {tag: {"mark": "rejected", "t": "2026-12-19 14:33"}, "1-2": {"mark": "approved", "t": "2026-12-01 08:00"}}}}
        p = self.app.folder / ".pixelhub" / "feedback.json"
        p.write_text(json.dumps(feedback), "utf-8")
        was = p.read_bytes()
        r = self.use("rounds", animation="hop")
        self.assertIn("prev1: hop", r["text"])
        self.assertIn("rejected 2026-12-19 2:33 PM", r["text"])
        self.assertIn("no longer there", r["text"])
        self.assertIn("current: hop", r["text"].splitlines()[1])
        self.assertIn("2026-12-19 2:33 PM: hop/hop, rejected", self.use("rounds")["text"])
        r = self.use("notes", status="closed")
        self.assertIn("n2 hop/hop, frames 1 to 1, closed 2026-12-19 2:30 PM", r["text"])
        self.assertNotIn("n1", r["text"])
        self.assertIn("OPEN", self.use("notes")["text"])
        self.no("no animation", "rounds", animation="nothing")
        self.no("folder's name", "rounds", animation="..")
        self.assertEqual(p.read_bytes(), was)


class Shapes(Case):
    def test_sheet_loops_and_takes_new_colours(self):
        r = self.use("shape_sheet", svg=PETAL, motion={"like": "rock"}, colours={"front": "#ffc3da"}, frames=16, size=256, to=str(self.p / "petal.png"), frames_to=str(self.p / "petals"))
        d = r["data"]
        self.assertEqual((d["cols"], d["rows"], d["frame"]), (4, 4, [64, 64]))
        self.assertLess(d["loop"]["ratio"], 1.6)
        self.assertFalse(d["touches_edge"])
        self.assertTrue((self.p / "petal-light.npz").is_file())
        self.assertEqual(len(list((self.p / "petals").iterdir())), 16)
        self.use("shape_recolour", light_map=d["map_to"], colours={"front": "#40a0ff", "tones": 0}, to=str(self.p / "blue.png"))
        a, b = (np.asarray(Image.open(self.p / f)) for f in ("petal.png", "blue.png"))
        self.assertTrue((a[..., 3] == b[..., 3]).all())  # the same shape, other colours
        on = b[..., 3] > 250
        self.assertGreater(int(b[on][:, 2].mean()), int(b[on][:, 0].mean()) + 40)
        self.no("blue", "shape_recolour", light_map=d["map_to"], colours={}, to=str(self.p / "blue.png"))

    def test_too_many_pixels_are_refused_before_they_are_read(self):
        from link.apps import easel_base as eb
        fs = [str(self.p / f"big{k}.png") for k in range(3)]
        for k, f in enumerate(fs):
            Image.new("RGBA", (40 + (k == 2), 40)).save(f)
        with mock.patch.object(eb, "rgba", side_effect=AssertionError("the pixels were read")):
            with mock.patch.object(eb, "MOST_ALL", 3 * 1600 - 1), self.assertRaisesRegex(eb.Bad, "too much memory"):
                eb.frames({"files": fs})
            with mock.patch.object(eb, "MOST_FRAMES", 2), self.assertRaisesRegex(eb.Bad, "too many"):
                eb.frames({"files": fs})
            with self.assertRaisesRegex(eb.Bad, "big2.png is 41 x 40 px, the first frame 40 x 40"):
                eb.frames({"files": fs})
        self.assertEqual(len(eb.frames({"files": fs[:2]})[0]), 2)

    def test_bad_shapes(self):
        Image.new("RGBA", (20, 20), (1, 2, 3, 255)).save(self.p / "full.png")
        self.no("background", "shape_sheet", shape=str(self.p / "full.png"), frames=4, size=64)
        self.no("begin with M", "shape_sheet", svg="hello", frames=4, size=64)
        self.no("motion has no", "shape_sheet", svg=PETAL, motion={"wobble": 3}, frames=4, size=64)


class Motion(Case):
    def figure(self, name, turn, body=True, arm=True):
        im = Image.new("RGBA", (120, 120))
        if body:
            im.paste((60, 110, 180, 255), (40, 30, 60, 110))
        if arm:
            a = Image.new("RGBA", (120, 120))
            a.paste((230, 160, 70, 255), (60, 48, 100, 56))
            im.alpha_composite(a.rotate(-turn, Image.BICUBIC, center=(60, 52)))
        im.save(self.p / name)
        return str(self.p / name)

    def test_inbetween_moves_the_part(self):
        a, b = self.figure("a.png", 0), self.figure("b.png", 60)
        r = self.use("inbetween", first=a, second=b, parts=[{"name": "arm", "area": [60, 40, 45, 25], "pivot": [60, 52], "turn": 60}], frames=7, to=str(self.p / "arm.png"), pixel=False)
        self.assertGreater(r["data"]["parts"][0]["fit"], 75, r["text"])
        fs = self.grid(self.p / "arm.png", r["data"]["cols"], r["data"]["rows"])
        self.assertTrue((fs[0][..., 3] == np.asarray(Image.open(a))[..., 3]).all())
        self.assertTrue((fs[6][..., 3] == np.asarray(Image.open(b))[..., 3]).all())
        x, y = 60 + 36 * np.cos(np.pi / 6), 52 + 36 * np.sin(np.pi / 6)  # half way the arm points 30 degrees down
        self.assertGreater(fs[3][int(y), int(x), 3], 200)
        self.assertLess(max(r["data"]["steps"]), 40)
        r = self.use("inbetween", first=self.figure("body.png", 0, arm=False), parts=[{"layer": self.figure("only.png", 0, body=False), "pivot": [60, 52], "turn": 90, "bend": 40}], frames=5)
        self.assertIn("own layers", r["text"])
        self.assertEqual(r["data"]["uncovered_px"], 0)
        wrong = self.use("inbetween", first=a, second=b, parts=[{"name": "arm", "area": [60, 40, 45, 25], "pivot": [60, 52], "turn": -30}], frames=3)
        self.assertIn("don't land", wrong["text"])
        self.no("ease is one of", "inbetween", first=a, second=b, parts=[{"area": [60, 40, 45, 25], "ease": "zoom"}])

    def ball(self, name, at):
        d = self.p / name
        d.mkdir(exist_ok=True)
        for i, (x, y) in enumerate(at, 1):
            im = Image.new("RGBA", (100, 80))
            im.paste((90, 60, 40, 255), (0, 70, 100, 80))
            im.paste((230, 90, 60, 255), (int(x) - 6, int(y) - 6, int(x) + 6, int(y) + 6))
            im.save(d / f"{i}.png")
        return str(d)

    def test_onion_follows_and_names_the_kink(self):
        way = [(15 + 9 * i, 50 - 3 * i) for i in range(5)] + [(51, 29), (51, 20), (51, 12)]
        r = self.use("onion", frames=self.ball("ball", way), frame=3, follow=[[33, 44]], to=str(self.p / "onion.png"))
        got = r["data"]["lines"][0]["points"]
        self.assertLess(max(np.hypot(p[0] - x, p[1] - y) for p, (x, y) in zip(got, way)), 3)
        self.assertIn(5, r["data"]["lines"][0]["kinks_at"])
        self.assertEqual(r["data"]["shown"], [1, 2, 4, 5])
        self.no("not among them", "onion", frames=str(self.p / "ball"), frame=40)

    def test_loop_make(self):
        rng = np.random.default_rng(3)
        noise = np.asarray(Image.fromarray((rng.random((5, 5, 3)) * 255).astype(np.uint8)).resize((40, 40), Image.BICUBIC))
        d = self.p / "drift"
        d.mkdir()
        for i in range(16):  # a cloud that drifts on and never comes back
            f = np.dstack([np.asarray(Image.fromarray(np.roll(noise, i, 1).astype(np.uint8)).resize((60, 60), Image.BICUBIC)), np.full((60, 60), 255)]).astype(np.uint8)
            Image.fromarray(f).save(d / f"{i:02}.png")
        r = self.use("loop_make", frames=str(d), how="blend", to=str(self.p / "loop.webp"))
        self.assertGreater(r["data"]["before"]["ratio"], r["data"]["after"]["ratio"])
        self.assertEqual(r["data"]["frames"], 12)
        self.assertIn(self.use("loop_make", frames=str(d))["data"]["how"], ("cut", "blend", "shift"))
        way = [(50 + 25 * np.cos(i * np.pi / 6), 35 + 25 * np.sin(i * np.pi / 6)) for i in range(12)]
        r = self.use("loop_make", frames=self.ball("round", way))  # closes already
        self.assertEqual(r["data"]["how"], "none")
        self.no("pixel art", "loop_make", frames=str(self.p / "round"), how="blend")


class Effects(Case):
    def test_sim_is_the_same_for_one_seed(self):
        for kind, shape in (("fire", "flame"), ("smoke", "column"), ("water", "surface"), ("lightning", "bolt")):
            r = self.use("sim", kind=kind, shape=shape, frames=8, size=48, pixel=True, tones=3, to=str(self.p / f"{kind}.png"))
            a = np.asarray(Image.open(self.p / f"{kind}.png"))
            self.assertLessEqual(len(np.unique(a[a[..., 3] > 0][:, :3], axis=0)), 3, kind)
            self.assertLessEqual(set(np.unique(a[..., 3])), {0, 255})
            self.assertGreater((a[..., 3] > 0).mean(), .01, kind)
        self.use("sim", kind="fire", frames=8, size=48, pixel=True, to=str(self.p / "again.png"))
        self.assertEqual((self.p / "fire.png").read_bytes(), (self.p / "again.png").read_bytes())
        self.no("comes as", "sim", kind="fire", shape="bolt")

    def test_paint(self):
        job = {"size": [60, 40], "background": "#ffffff", "layers": [
            {"ops": [{"do": "stroke", "points": [[5, 20, .2], [30, 20, 1], [55, 20, .2]], "size": 12, "hardness": 100, "colour": "#ff0000"},
                     {"do": "shape", "points": [[2, 2], [14, 2], [14, 10], [2, 10]], "colour": "#ffffff", "line": 1, "line_colour": "#000000"}, {"do": "fill", "at": [8, 6], "colour": "#00ff00"}]},
            {"blend": "multiply", "ops": [{"do": "shape", "points": [[30, 0], [60, 0], [60, 40], [30, 40]], "colour": "#8080ff"}]}]}
        easel.run = child
        try:
            self.use("paint", painting=job, to=str(self.p / "p.png"))
        finally:
            easel.run = here
        a = np.asarray(Image.open(self.p / "p.png").convert("RGB")).astype(int)
        self.assertEqual(a[20, 28].tolist(), [255, 0, 0])
        self.assertEqual(a[6, 8].tolist(), [0, 255, 0])
        self.assertLess(abs(a[20, 40] - [128, 0, 0]).max(), 3)  # red times blue
        self.assertLess(abs(a[2, 50] - [128, 128, 255]).max(), 3)
        wide = lambda x: int((a[:, x, 1] < 128).sum())
        self.assertGreater(wide(29), wide(7) + 3)  # pressure
        (self.p / "job.json").write_text(json.dumps(job), "utf-8")
        self.use("paint", painting_file=str(self.p / "job.json"))
        self.no("layer 1, entry 1", "paint", painting={"size": [9, 9], "layers": [{"ops": [{"do": "stroke", "points": [[1]]}]}]})
        self.no("C:", "paint", painting={"size": [9, 9], "layers": [{"ops": [{"do": "picture", "file": "C:/Windows/win.png"}]}]})
        self.no("Give either", "paint")


if __name__ == "__main__":
    unittest.main()
