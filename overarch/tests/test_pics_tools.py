"""The picture tools on made-up pictures with known faults, in a throwaway folder. python tests/test_pics_tools.py
PICS_KEEP=<folder> keeps the result pictures there."""
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np  # noqa: E402
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from link import folders, pics  # noqa: E402
from link.pics import worker  # noqa: E402
from link.safe import Refused, check  # noqa: E402

BY = {t.name: t for t in pics.TOOLS}
child = pics.run


def here(argv, cwd, seconds, feed, cancel=None, env=None, memory=None):
    """The worker without a new Python for every call. test_compare uses the real child."""
    return json.dumps(json.loads(json.dumps(worker.answer(json.loads(feed)), default=worker.plain)))


def disc(size, x, y, r, colour=(240, 80, 60, 255), rim=None, k=4):
    """A clean disc, drawn larger and scaled down."""
    im = Image.new("RGBA", (size * k, size * k), colour[:3] + (0,))
    d = ImageDraw.Draw(im)
    if rim:
        d.ellipse([k * v for v in (x - r, y - r, x + r - 1 / k, y + r - 1 / k)], fill=(20, 16, 24, 255))
        r -= rim
    d.ellipse([k * v for v in (x - r, y - r, x + r - 1 / k, y + r - 1 / k)], fill=colour)
    return im.resize((size, size), Image.BOX)


class Pics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pics.run = here
        cls.t = Path(tempfile.mkdtemp(prefix="pics-test-"))
        cls.p = cls.t / "project"
        cls.p.mkdir()
        folders.begin(cls.t / "overarch", cls.p, guarded=([], []))

    @classmethod
    def tearDownClass(cls):
        pics.run = child
        shutil.rmtree(cls.t, ignore_errors=True)

    def go(self, name, **a):
        t = BY[name]
        check(t.schema, a)
        with folders.listen() as call:
            r = t.fn(None, a, None)
        r["files"] = call.files()
        self.assertEqual({Path(f["path"]) for f in r["files"]}, {Path(f) for f in r["data"]["files"]})
        self.assertLessEqual(len(r["text"]), 3000, r["text"])
        keep = os.environ.get("PICS_KEEP")
        for f in r["files"] if keep else []:
            shutil.copy(f["path"], Path(keep) / f"{self._testMethodName}-{Path(f['path']).name}")
        json.dumps(r)
        return r

    def save(self, im, name):
        p = self.p / name
        p.parent.mkdir(parents=True, exist_ok=True)
        im.save(p)
        return str(p)

    def frames(self, folder, n, fn):
        for i in range(n):
            self.save(fn(i), f"{folder}/f{i + 1}.png")
        return str(self.p / folder)

    def sheet(self, name, g, cell, fn):
        s = Image.new("RGBA", (g * cell, g * cell), (0, 0, 0, 0))
        for i in range(g * g):
            im = fn(i)
            if im:
                s.paste(im, (i % g * cell, i // g * cell))
        return self.save(s, name)

    # ---- still pictures ----
    def test_compare(self):
        pics.run = child
        self.addCleanup(setattr, pics, "run", here)
        a, b, c = self.save(disc(128, 64, 64, 50, rim=6), "old.png"), self.save(disc(128, 64, 64, 40, (60, 120, 240, 255)), "new.png"), self.save(disc(300, 150, 150, 120), "ref.png")
        shot = self.save(Image.effect_mandelbrot((640, 360), (-2, -1.2, 1, 1.2), 40).convert("RGB"), "shot.png")
        (self.p / "broken.png").write_bytes(b"\x89PNG\r\n\x1a\nnothing")
        r = self.go("compare", pictures=[{"path": c, "label": "Reference", "reference": True}, {"path": a, "label": "Old"}, {"path": b}, {"path": "broken.png"}, {"path": "gone.png"}],
                    backgrounds=["dark", "checker", shot], grey=True, to="out/cmp.png")
        self.assertEqual([p["label"] for p in r["data"]["pictures"]], ["Old", "new", "Reference"])
        self.assertEqual(len(r["problems"]), 2)
        self.assertIn("broken.png", " ".join(r["problems"]))
        self.assertGreater(r["data"]["pictures"][1]["unlike_first"], 5)
        self.assertTrue((self.p / "out/cmp.png").is_file())
        with self.assertRaisesRegex(Refused, "there already"):
            self.go("compare", pictures=[{"path": a}], to="out/cmp.png")
        with self.assertRaisesRegex(Refused, "outside the folders"):
            self.go("compare", pictures=[{"path": r"C:\Windows\Web\x.png"}])

    def test_difference(self):
        im = Image.new("RGBA", (400, 300), (30, 40, 60, 255))
        a = self.save(im, "d1.png")
        d = ImageDraw.Draw(im)
        d.rectangle((20, 30, 59, 49), fill=(255, 0, 0, 255))
        d.rectangle((300, 200, 319, 259), fill=(0, 255, 0, 255))
        r = self.go("difference", before=a, after=self.save(im, "d2.png"))
        self.assertEqual(r["data"]["changed_pixels"], 40 * 20 + 20 * 60)
        self.assertEqual([(x["x"], x["y"], x["w"], x["h"]) for x in r["data"]["areas"]], [(300, 200, 20, 60), (20, 30, 40, 20)])
        self.assertIn("#1e283c to #00ff00", r["text"])
        self.assertEqual(self.go("difference", before=a, after=a)["data"]["changed_pixels"], 0)
        r = self.go("difference", before=a, after=self.save(im.crop((0, 0, 200, 300)), "d3.png"))
        self.assertIn("sizes differ", r["text"])

    def test_measure(self):
        im = Image.new("RGBA", (300, 200), (255, 255, 255, 255))
        d = ImageDraw.Draw(im)
        for x in range(20, 100, 8):
            d.rectangle((x, 20, x + 3, 39), fill=(0, 0, 0, 255))
            d.rectangle((x, 120, x + 3, 125), fill=(225, 225, 225, 255))
        p = self.save(im, "m.png")
        r = self.go("measure", pictures=[{"path": p}], boxes=[{"name": "Title", "x": 10, "y": 10, "w": 120, "h": 40}, {"name": "Faint", "x": 10, "y": 110, "w": 120, "h": 30},
                                                                   {"name": "Late", "x": 100, "y": 30, "w": 260, "h": 50}])
        t, f, late = r["data"]["pictures"][0]["boxes"]
        self.assertAlmostEqual(t["contrast"], 21, delta=0.2)
        self.assertEqual(t["line_height"], 20)
        self.assertLess(f["contrast"], 1.6)
        self.assertEqual(f["line_height"], 6)
        self.assertEqual(late["outside"], ["right"])
        self.assertEqual(r["data"]["overlaps"], [{"a": "Title", "b": "Late", "w": 30, "h": 20, "inside": False}])
        r = self.go("measure", pictures=[{"path": self.save(disc(200, 110, 100, 50), "off.png")}])
        e = r["data"]["pictures"][0]
        self.assertEqual((e["edge_px"]["left"], e["edge_px"]["right"], e["edge_px"]["top"]), (60, 40, 50))
        self.assertAlmostEqual(e["coverage"], 100 * math.pi * 50 ** 2 / 200 ** 2, delta=0.3)

    def test_icon_check(self):
        good = [self.save(disc(256, 128, 128, 100, c, rim=10), f"set/i{n}.png") for n, c in enumerate([(240, 90, 60, 255), (90, 200, 90, 255), (90, 140, 240, 255), (230, 190, 70, 255), (190, 110, 220, 255)])]
        self.save(disc(256, 200, 128, 100, rim=10), "set/cut.png")
        self.save(disc(256, 128, 128, 45, rim=10), "set/small.png")
        self.save(disc(256, 128, 128, 100), "set/norim.png")
        self.save(disc(256, 128, 128, 100, (18, 20, 26, 255)), "set/dark.png")
        self.save(disc(128, 64, 64, 50, rim=5), "set/size.png")
        self.save(Image.new("RGBA", (256, 256)), "set/empty.png")
        r = self.go("icon_check", folder="set", references=[{"path": good[0], "label": "Approved"}], rules={"margin_least": 8}, detail=True, per_page=6)
        by = {i["label"]: i for i in r["data"]["icons"]}
        self.assertEqual(len(r["files"]), 2)
        for n in range(5):
            self.assertEqual(by[f"i{n}"]["faults"] + by[f"i{n}"]["breaks_rules"] + by[f"i{n}"]["unlike_the_set"], [], by[f"i{n}"])
        self.assertIn("right", by["cut"]["cut"])
        self.assertTrue(by["cut"]["breaks_rules"])
        self.assertTrue(any("fills" in w for w in by["small"]["unlike_the_set"]))
        self.assertTrue(any("outline" in w for w in by["norim"]["unlike_the_set"]))
        self.assertTrue(any("hard to see on dark" in w for w in by["dark"]["faults"]))
        self.assertTrue(any("128 x 128" in w for w in by["size"]["unlike_the_set"]))
        self.assertEqual(by["empty"]["faults"], ["it is empty"])
        self.assertEqual(len(by["size"]["unlike_the_set"]), 1, by["size"])
        self.assertAlmostEqual(by["i0"]["line"], by["size"]["line"], delta=2)
        self.assertAlmostEqual(by["i0"]["outline"], 10 / 2.56, delta=0.8)

    # ---- sheets ----
    def test_sheet_check(self):
        turn = lambda i, r=14: disc(64, 32 + 12 * math.cos(i / 16 * math.tau), 32 + 12 * math.sin(i / 16 * math.tau), r)  # noqa: E731
        good = self.sheet("good.png", 4, 64, turn)

        def faulty(i):
            if i == 3:
                return disc(64, 58, 32, 14)
            if i == 6:
                return None
            if i == 9:
                return Image.fromarray(np.where(np.arange(64)[:, None, None] == 32, np.uint8([[[255, 255, 255, 255]]]), np.uint8([[[0, 0, 0, 0]]])).repeat(64, 1)[:, :, :] * (np.abs(np.arange(64) - 32) < 9)[None, :, None].astype(np.uint8))
            return turn(i)
        bad = self.sheet("bad.png", 4, 64, faulty)
        drift = self.sheet("drift.png", 4, 64, lambda i: disc(64, 16 + 2 * i, 32, 10))
        r = self.go("sheet_check", sheets=[{"path": good}, {"path": bad, "grid": "4x4"}, {"path": drift, "grid": "4x4"}, {"path": "no.png"}], detail=True)
        g, b, d = r["data"]["sheets"]
        self.assertEqual((g["grid"], g["faults"], g["loop_closes"]), ("4x4", 0, True), r["text"])
        self.assertEqual((b["touching"], b["empty"], b["thin"]), ([4], [7], [10]))
        self.assertTrue(b["position_jumps"])
        self.assertFalse(d["loop_closes"])
        self.assertEqual(len(r["problems"]), 1)
        once = self.go("sheet_check", sheets=[{"path": drift, "grid": "4x4"}], loop=False)["data"]["sheets"][0]
        self.assertEqual(once["faults"], 0, once)

    def test_icon_sheet(self):
        """Pictures that are no animation: nothing about jumps, steps or a loop, and where each one lies."""
        d = self.p / "coins"
        for i in range(14):
            self.save(disc(128, 64, 64, 30 + 2 * (i % 5), [(240, 80, 60, 255), (30, 40, 160, 255), (250, 250, 200, 255)][i % 3]), f"coins/icon-{i:02d}.png")
        r = self.go("sheet_make", source={"folder": str(d)}, layout="4x4", size=512, animation=False, crop=False, margin=0, to="icons.png")
        for word in ("jump", "differ", "loop", "fault found", "taken"):
            self.assertNotIn(word, r["text"].replace("no fault found", ""))
        self.assertIn("14 pictures, 2 cells stay empty", r["text"])
        self.assertEqual(len(r["data"]["cells"]), 14)
        self.assertEqual(r["data"]["cells"][5], {"name": "icon-05", "x": 128, "y": 128, "w": 128, "h": 128})
        self.assertNotIn("roblox", r["data"])
        with Image.open(self.p / "icons.png") as im:
            self.assertGreater(im.getpixel((128 + 64, 128 + 64))[3], 250)
            self.assertEqual(im.getpixel((3 * 128 + 64, 3 * 128 + 64))[3], 0)
        with self.assertRaisesRegex(Refused, "14 pictures and only 4 cells"):
            self.go("sheet_make", source={"folder": str(d)}, layout="2x2", animation=False)
        with self.assertRaisesRegex(Refused, "hide_seam"):
            self.go("sheet_make", source={"folder": str(d)}, animation=False, hide_seam=3)
        self.assertIn("animation: false", self.go("sheet_make", source={"folder": str(d)}, layout="4x4", size=512, fill="empty")["text"])

    def test_icon_check_says_what_it_measures(self):
        """A light body in a thick dark outline: the middle pixel is outline."""
        thick, thin = (self.save(disc(256, 128, 128, 96, (250, 220, 90, 255), rim), f"rims/{n}.png") for n, rim in (("thick", 34), ("thin", 12)))
        by = {x["label"]: x for x in self.go("icon_check", icons=[{"path": thick}, {"path": thin}])["data"]["icons"]}
        said = next(w for w in by["thick"]["faults"] if "hard to see on dark" in w)
        for part in ("at least 1.8", "middle value of all its drawn pixels", "% of what is drawn is dark", "thinner outline", "its light parts have"):
            self.assertIn(part, said)
        self.assertFalse([w for w in by["thin"]["faults"] if "hard to see" in w])

    def test_a_gif_is_sent_to_the_right_tool(self):
        p = self.p / "a.gif"
        disc(32, 16, 16, 9).convert("P").save(p, save_all=True, append_images=[disc(32, 12, 16, 9).convert("P")])
        with self.assertRaisesRegex(Refused, "a.gif is a GIF.*filmstrip.*frames_to_video"):
            self.go("video_check", videos=[str(p)])

    def test_sheet_make_and_split(self):
        folder = self.frames("walk", 20, lambda i: disc(200, 100 + 30 * math.cos(i / 20 * math.tau), 100, 40, (255, 255, 255, 255)))
        r = self.go("sheet_make", source={"folder": folder}, layout="4x4", size=512, to="walk.png")
        s = Image.open(self.p / "walk.png")
        self.assertEqual((s.size, s.mode), ((512, 512), "RGBA"))
        a = np.asarray(s)
        self.assertGreater(int(a[..., :3].min()), 245, "the colour has to reach under the see-through part")
        self.assertEqual(int(a[..., 3].min()), 0)
        self.assertEqual(r["data"]["check"]["faults"], 0, r["text"])
        self.assertEqual(self.go("sheet_check", sheets=[{"path": "walk.png"}])["data"]["sheets"][0]["grid"], "4x4")
        with self.assertRaisesRegex(Refused, "walk-2.png"):
            self.go("sheet_make", source={"folder": folder}, to="walk.png")
        r = self.go("sheet_make", source={"folder": folder}, layout="2x2", size=256, to="walk.png", overwrite=True)
        self.assertTrue(r["files"][0]["kept"])
        # an open loop, its seam hidden
        folder = self.frames("open", 24, lambda i: disc(100, 25 + 2 * i, 50, 18))
        plain = self.go("sheet_make", source={"folder": folder}, layout="4x4", size=512)["data"]["check"]
        soft = self.go("sheet_make", source={"folder": folder}, layout="4x4", size=512, hide_seam=5)["data"]["check"]
        self.assertFalse(plain["loop_closes"])
        self.assertLess(soft["last_to_first"], plain["last_to_first"] / 2)
        r = self.go("sheet_split", source={"path": "walk.png", "grid": "2x2"}, to="cells", dry_run=True)
        self.assertFalse((self.p / "cells").exists())
        r = self.go("sheet_split", source={"path": "walk.png", "grid": "2x2"}, to="cells")
        self.assertEqual(sorted(p.name for p in (self.p / "cells").iterdir()), [f"frame_{i:02d}.png" for i in range(1, 5)])
        self.assertEqual((r["files"][0]["width"], r["data"]["written"]), (128, 4))

    # ---- film ----
    def test_film(self):
        folder = self.frames("roll", 30, lambda i: disc(120, 30 + 2 * i, 60, 20))
        r = self.go("frames_to_video", source={"folder": folder}, fps=15, to="roll.mp4")
        self.assertEqual((r["data"]["frames"], r["data"]["seconds"]), (30, 2.0))
        r = self.go("filmstrip", source={"path": "roll.mp4"}, count=5, video="gif", video_size=64)
        self.assertEqual((r["data"]["frames"], r["data"]["fps"], len(r["data"]["shown"])), (30, 15.0, 5))
        self.assertNotIn("could not be read", r["text"])
        self.assertEqual({Path(f["path"]).suffix for f in r["files"]}, {".png", ".gif"})
        gif = next(f["path"] for f in r["files"] if f["path"].endswith("gif"))
        r = self.go("sheet_split", source={"path": gif}, most=200)
        self.assertEqual(r["data"]["written"], 30)
        slow = self.frames("slow", 15, lambda i: disc(120, 30 + 4 * i, 60, 20))
        r = self.go("anim_compare", before={"folder": folder}, after={"folder": slow}, fps_before=30, fps_after=15, before_label="Fast", after_label="Slow", speed=50)
        self.assertLess(max(r["data"]["difference"]), 1.2, r["data"])
        self.assertEqual({Path(f["path"]).suffix for f in r["files"]}, {".png", ".mp4"})
        r = self.go("anim_compare", before={"folder": folder}, after={"folder": slow}, fps_before=30, fps_after=30, video="none")
        self.assertGreater(max(r["data"]["difference"]), 2)
        self.assertIn("0.50 s shorter", r["text"])
        fake = self.p / "list.mp4"
        fake.write_text("#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n")
        with self.assertRaisesRegex(Refused, "can't be read as a video"):
            self.go("filmstrip", source={"path": str(fake)})

    def test_video_check(self):
        """Six seconds: black from 2 to 2.5 s, silent from 1 to 2 s and from 4 s to the end."""
        p = str(self.p / "post.mp4")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-threads", "2", "-f", "lavfi", "-i", "testsrc2=s=270x480:r=30:d=6", "-f", "lavfi", "-i", "sine=f=440:d=4:r=44100",
                        "-vf", "drawbox=c=black:t=fill:enable='between(t,2,2.49)'", "-af", "volume=0:enable='between(t,1,2)'", "-c:v", "libx264", "-preset", "ultrafast",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", p], check=True, stdin=subprocess.DEVNULL)
        r = self.go("video_check", videos=[p, "none.mp4"], size="1080x1920", most_seconds=5)
        v = r["data"]["videos"][0]
        self.assertAlmostEqual(v["seconds"], 6, delta=0.1)
        self.assertEqual(len(v["black"]), 1, v)
        self.assertAlmostEqual(v["black"][0][0], 2, delta=0.1)
        self.assertAlmostEqual(v["black"][0][1], 2.5, delta=0.1)
        self.assertEqual(len(v["sound"]["gaps"]), 2, v)
        self.assertAlmostEqual(v["sound"]["gaps"][0][0], 1, delta=0.15)
        self.assertAlmostEqual(v["sound"]["gaps"][1][1], 6, delta=0.15)
        said = " ".join(v["problems"])
        for w in ("270 x 480", "the most is 5", "Black picture", "2 silent gaps"):
            self.assertIn(w, said)
        self.assertEqual(len(r["problems"]), 1)

    def test_text_outside_the_safe_area(self):
        def page(y):
            im = Image.new("RGB", (540, 960), (40, 70, 110))
            ImageDraw.Draw(im).text((110, y), "NEW TOWER", fill="white", font=ImageFont.truetype(r"C:\Windows\Fonts\segoeuib.ttf", 52))
            return im
        self.go("frames_to_video", source={"folder": self.frames("high", 5, lambda i: page(20))}, fps=4, to="high.mp4")
        self.go("frames_to_video", source={"folder": self.frames("mid", 5, lambda i: page(400))}, fps=4, to="mid.mp4")
        a, b = self.go("video_check", videos=["high.mp4", "mid.mp4"])["data"]["videos"]
        self.assertEqual((list(a["maybe_text_outside"]), b["maybe_text_outside"]), (["top"], {}))

    # ---- colours ----
    def test_palette(self):
        im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.rectangle((4, 4, 27, 15), fill=(200, 40, 40, 255))
        d.rectangle((4, 16, 27, 27), fill=(120, 20, 20, 255))
        im.putpixel((5, 5), (201, 40, 40, 255))
        p = self.save(im, "gem.png")
        c = self.go("palette", pictures=[{"path": p}])["data"]["pictures"][0]
        self.assertEqual((c["colours"], len(c["near_twins"])), (3, 1))
        r = self.go("palette", action="lock", pictures=[{"path": p}], colours=["#c82828", "#781414", "#00ff00"], to="locked")
        out = Image.open(self.p / "locked/gem-locked.png")
        self.assertEqual({c for _, c in out.getcolors()}, {(0, 0, 0, 0), (200, 40, 40, 255), (120, 20, 20, 255)})
        r = self.go("palette", action="swap", pictures=[{"path": p}], versions=[{"name": "blue", "swaps": [{"from": "#c82828", "to": "#2850c8"}, {"from": "#00ff00", "to": "#000000"}]}], to="rare")
        blue = Image.open(self.p / "rare/gem-blue.png")
        self.assertEqual((blue.getpixel((10, 10)), blue.getpixel((10, 20)), blue.getpixel((0, 0))[3]), ((40, 80, 200, 255), (120, 20, 20, 255), 0))
        self.assertIn("#00ff00", " ".join(r["problems"]))
        r = self.go("palette", action="ramp", pictures=[{"path": p}], versions=[{"name": "gold", "colours": ["#402000", "#ffe080"]}, {"name": "grey", "colours": ["#202020", "#e0e0e0"]}])
        gold = Image.open(next(f["path"] for f in r["files"] if "gold" in f["path"]))
        self.assertEqual((gold.getpixel((10, 20))[:3], gold.getpixel((10, 10))[:3]), ((64, 32, 0), (255, 224, 128)))

    # ---- particles ----
    def test_particles(self):
        tex = self.sheet("puff.png", 2, 64, lambda i: disc(64, 32, 32, 10 + 5 * i, [(255, 0, 0, 255), (0, 255, 0, 255), (0, 0, 255, 255), (255, 255, 255, 255)][i]))
        e = {"texture": tex, "name": "Puff", "Emit": 1, "Lifetime": 1, "Speed": 0, "Size": 2, "FlipbookLayout": "Grid2x2", "FlipbookMode": "OneShot", "Squash": 1, "Wrong": 3}
        a = {"effect": {"emitters": [e]}, "distance": 10, "pitch": 0, "look_at": "0 0 0", "background": "#000000", "video": "none", "moments": [100, 400, 600, 900], "width": 300, "height": 300}
        r = self.go("particles", **a)
        side = r["data"]["sides"][0]
        self.assertEqual(side["most_live"], 1)
        self.assertAlmostEqual(side["biggest_px"], 4 * 150 / math.tan(math.radians(35)) / 10, delta=1)  # Size 2 is 4 studs, seen from 10
        self.assertEqual(r["data"]["not_shown"], ["Squash"])
        self.assertIn("Wrong is not a value", r["text"])
        im = Image.open(r["files"][0]["path"]).convert("RGB")
        seen = [im.getpixel((24 + 150 + n * 310, 122 + 150)) for n in range(4)]
        self.assertEqual([int(np.argmax(c)) for c in seen[:3]], [0, 1, 2], seen)
        self.assertGreater(min(seen[3]), 240)
        again = self.go("particles", **a)
        self.assertEqual(Path(r["files"][0]["path"]).read_bytes(), Path(again["files"][0]["path"]).read_bytes())
        fall = {"texture": tex, "Rate": 60, "Lifetime": [0.5, 1], "Speed": [4, 8], "SpreadAngle": [20, 20], "Acceleration": [0, -20, 0], "Drag": 1, "Size": "0 0.5, 1 0", "Transparency": [[0, 0], [1, 1]],
                "Color": "0 #ffffff, 1 #ff8000", "RotSpeed": [-90, 90], "FlipbookLayout": "Grid2x2", "FlipbookFramerate": 12, "FlipbookStartRandom": True, "LightEmission": 1}
        r = self.go("particles", effect={"emitters": [fall, {"texture": tex, "Size": "x"}]}, before={"emitters": [{**fall, "LightEmission": 0, "Rate": 900}]}, width=200, height=200)
        self.assertEqual(len(r["data"]["sides"]), 2)
        self.assertEqual(len(r["problems"]), 1)
        self.assertIn("400 is drawn", r["text"])
        self.assertEqual({Path(f["path"]).suffix for f in r["files"]}, {".png", ".mp4"})
        model = {"className": "Folder", "name": "Fx", "children": [{"className": "Attachment", "name": "A", "properties": {"Position": [0, 2, 0]}, "children": [
            {"className": "ParticleEmitter", "name": "Spark", "attributes": {"EmitCount": {"Float64": 5}}, "properties": {
                "Enabled": False, "Texture": "rbxassetid://123", "Lifetime": {"NumberRange": [0.4, 0.5]}, "Size": {"NumberSequence": {"keypoints": [{"time": 0, "value": 1, "envelope": 0}, {"time": 1, "value": 0, "envelope": 0}]}},
                "Color": {"ColorSequence": {"keypoints": [{"time": 0, "color": [1, 0.5, 0]}, {"time": 1, "color": [1, 0, 0]}]}}}},
            {"className": "ParticleEmitter", "name": "Lost", "properties": {"Texture": "rbxassetid://9"}}]}]}
        (self.p / "fx.model.json").write_text(json.dumps(model))
        r = self.go("particles", effect={"file": "fx.model.json", "textures": [{"match": "123", "path": tex}]}, video="none")
        self.assertEqual((r["data"]["sides"][0]["emitters"], r["data"]["sides"][0]["most_live"]), (["Spark"], 5))
        self.assertIn("Lost", r["problems"][0])

    def test_particles_count_before_they_take_memory(self):
        """No list as long as the wish: that would take gigabytes before the cap."""
        code = ("import tracemalloc, sys; sys.path.insert(0, sys.argv[1]); from w_particles import Emitter; from PIL import Image\n"
                "Image.new('RGBA', (8, 8)).save(sys.argv[2]); said = []; tracemalloc.start()\n"
                "for more in ({'Emit': 5_000_000}, {'Rate': 400, 'EmitDuration': 1e5, 'EmitDelay': -1e5}): print(len(Emitter(more, 'E', sys.argv[2], said).births(0, 10)))\n"
                "print(tracemalloc.get_traced_memory()[1] < 5e6, *said)")
        out = subprocess.run([sys.executable, "-B", "-c", code, str(Path(pics.__file__).parent), str(self.p / "dot.png")], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
        self.assertEqual(out.returncode, 0, out.stderr[-800:])
        n, m, small, *said = out.stdout.split(None, 3)
        self.assertEqual((n, m, small), ("20000", "4000", "True"), out.stdout)
        self.assertIn("20000 particles are drawn", said[0])

    def test_health(self):
        self.assertEqual(pics.health(None), [])
        self.assertEqual(len(BY), 16)


if __name__ == "__main__":
    unittest.main()
