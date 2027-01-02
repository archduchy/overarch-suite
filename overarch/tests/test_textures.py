"""The texture tools on made-up lists and pictures, in a throwaway folder. python tests/test_textures.py
PICS_KEEP=<folder> keeps the contact sheets there."""
import contextlib
import io
import json
import os
import re
import shutil
import sys
import tempfile
import time
import unittest
import _winapi
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import numpy as np  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from link import folders, pics  # noqa: E402
from link.pics import w_textures_host as host, w_textures_worker as worker  # noqa: E402
from link.safe import Refused, check  # noqa: E402
import w_textures as T  # noqa: E402  (the worker made this folder known)
import w_textures_list as L  # noqa: E402
import w_textures_used as U  # noqa: E402

BY = {t.name: t for t in pics.TOOLS}
child = pics.run
yy, xx = np.mgrid[0:128, 0:128] / 127.0
far = np.hypot(xx - 0.5, yy - 0.5) * 2   # 0 in the middle, 1 at the sides


def here(argv, cwd, seconds, feed, cancel=None, env=None, memory=None):
    """The worker without a new Python for every call; test_child uses the real one."""
    return json.dumps(json.loads(json.dumps(worker.answer(json.loads(feed)), default=worker.plain)))


def shape(a, colour=(255, 255, 255)):
    """A see-through picture from how much is there."""
    a = np.clip(a, 0, 1)
    return Image.fromarray(np.dstack([np.full(a.shape, c, dtype=np.uint8) for c in colour] + [(a * 255).astype(np.uint8)]), "RGBA")


def black(a, colour=(255, 255, 255)):
    a = np.clip(a, 0, 1)[..., None]
    return Image.fromarray((a * np.array(colour)).astype(np.uint8), "RGB")


DISC, GLOW = np.clip((0.8 - far) * 60, 0, 1), np.clip(1 - far, 0, 1) ** 1.5
WAVES = 0.5 + 0.25 * np.sin(2 * np.pi * 2 * np.arange(128) / 128)[None, :] + 0.25 * np.cos(2 * np.pi * 3 * np.arange(128) / 128)[:, None]


def leaf(turn=0, colour=(90, 150, 60)):
    im = Image.new("RGBA", (256, 256), colour + (0,))
    d = ImageDraw.Draw(im)
    d.polygon([(128, 14), (176, 90), (160, 180), (128, 214), (84, 170), (90, 80)], fill=colour + (255,))
    d.rectangle((125, 210, 131, 246), fill=colour + (255,))
    return im.rotate(turn).resize((128, 128), Image.BOX)


def sheet():
    big = Image.new("RGBA", (256, 256), (255, 255, 255, 0))
    for i in range(16):
        big.paste(shape(np.clip(0.25 + i * 0.05 - far, 0, 1) * 3).resize((64, 64), Image.BOX), (i % 4 * 64, i // 4 * 64))
    return big


HEAD = "file,asset_id,name,category,frames,layout,background,use,author,license,source_page"
ROWS = [
    "nature/leaf_a.png,1000000001,Summer Leaf,Nature,1,None,transparent,falling leaves,Willow Smokewood,CC0 1.0,https://example.org/a",
    "nature/leaf_b.png,1000000002,summer leaf turned,Nature,1,None,transparent,,Willow Smokewood,CC-BY 4.0,https://example.org/b",
    "glow.png,1000000003,soft dot,Glow,1,None,transparent,,Someone,MIT,",
    "disc.png,1000000004,coin,Shapes,1,None,transparent,,Someone,CC0 1.0,",
    "black.png,1000000005,flare on black,Glow,1,None,black,,Someone,CC0 1.0,",
    "sheet.png,1000000006,smoke puff,Smoke,16,4x4,transparent,,Someone,CC0 1.0,",
    "waves.png,1000000007,waves,Pattern,1,None,opaque,,Someone,CC0 1.0,",
    "gone.png,1000000008,lost leaf,Nature,1,None,transparent,,Someone,CC0 1.0,",
    "store/list.csv,1000000009,store leaf,Nature,1,None,transparent,,Someone,CC0 1.0,",
    'odd/ünï (1) & co.png,1000000010,"odd, name\u202e <b>",Ödd,1,None,transparent,,Someone,CC0 1.0,',
    "../outside.png,1000000011,outside one,Nature,1,None,transparent,,Someone,CC0 1.0,",
    "away/secret.png,1000000012,through a link,Nature,1,None,transparent,,Someone,CC0 1.0,",
    "broken.png,1000000013,broken picture,Nature,1,None,transparent,,Someone,CC0 1.0,",
    "huge.png,1000000014,huge picture,Nature,1,None,transparent,,Someone,CC0 1.0,",
]


class Textures(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pics.run = here
        cls.t = Path(os.path.realpath(tempfile.mkdtemp(prefix="tex-test-")))
        cls.p, cls.x, cls.o = cls.t / "project", cls.t / "my textures", cls.t / "elsewhere"
        for d in (cls.p, cls.x / "nature", cls.x / "odd", cls.x / "store", cls.o):
            d.mkdir(parents=True)
        folders.begin(cls.t / "overarch", cls.p, guarded=([], []))
        leaf().save(cls.x / "nature/leaf_a.png")
        leaf(90).save(cls.x / "nature/leaf_b.png")
        shape(GLOW).save(cls.x / "glow.png")
        shape(DISC, (230, 180, 40)).save(cls.x / "disc.png")
        black(GLOW, (255, 120, 40)).save(cls.x / "black.png")
        sheet().save(cls.x / "sheet.png")
        Image.fromarray((WAVES * 255).astype(np.uint8)).save(cls.x / "waves.png")
        leaf(45).save(cls.x / "odd/ünï (1) & co.png")
        leaf().save(cls.t / "outside.png")
        leaf().save(cls.o / "secret.png")
        _winapi.CreateJunction(str(cls.o), str(cls.x / "away"))
        (cls.x / "broken.png").write_bytes(b"\x89PNG\r\n\x1a\nnothing")
        Image.new("1", (30000, 30000)).save(cls.x / "huge.png")
        cls.index = "\ufeff" + "\r\n".join([HEAD, *ROWS]) + "\r\n"
        (cls.x / "index.csv").write_text(cls.index, encoding="utf-8", newline="")
        cls.settings = folders.store() / "textures.json"

    @classmethod
    def tearDownClass(cls):
        pics.run = child
        os.rmdir(cls.x / "away")   # the link only
        shutil.rmtree(cls.t, ignore_errors=True)

    def setUp(self):
        self.name([{"name": "Mine", "folder": str(self.x)}])

    def name(self, lists):
        self.settings.parent.mkdir(parents=True, exist_ok=True)
        self.settings.write_text(lists if isinstance(lists, str) else json.dumps({"lists": lists}), encoding="utf-8")

    def go(self, tool, **a):
        t = BY[tool]
        check(t.schema, a)
        with folders.listen() as call:
            r = t.fn(None, a, None)
        self.assertEqual({Path(f["path"]) for f in call.files()}, {Path(f) for f in r["data"]["files"]})
        self.assertLessEqual(len(r["text"]), 4000)
        json.dumps(r)
        for f in r["images"] if os.environ.get("PICS_KEEP") else []:
            shutil.copy(f, Path(os.environ["PICS_KEEP"]) / f"{self._testMethodName}-{Path(f).name}")
        return r

    def found(self, **a):
        return [x["id"] for x in self.go("texture_search", **a)["data"]["textures"]]

    def refused(self, tool, **a):
        with self.assertRaises(Refused) as e:
            self.go(tool, **a)
        return str(e.exception)

    # ---- search
    def test_words(self):
        r = self.go("texture_search", words="leaves")
        ids = [x["id"] for x in r["data"]["textures"]]
        self.assertEqual(set(ids[:2]), {"1000000001", "1000000002"})
        self.assertEqual(len(r["images"]), 1)
        self.assertNotIn("1000000009", ids)
        self.assertRegex(r["text"], r"\d more fit by name alone, with no picture on this PC")
        self.assertIn("CC0 1.0, by Willow Smokewood", r["text"])
        self.assertIn("CREDIT NEEDED: Willow Smokewood", r["text"])
        self.assertNotIn("example.org", r["text"])
        self.assertIn("example.org", self.go("texture_search", words="leaves", detail=True)["text"])
        self.assertEqual(self.found(words="1000000004"), ["1000000004"])

    def test_makers_only_when_asked(self):
        self.assertEqual(self.found(words="smokewood"), [])
        self.assertIn("makers: true", self.go("texture_search", words="willow")["text"])
        self.assertEqual(set(self.found(words="willow", makers=True)), {"1000000001", "1000000002"})
        self.assertEqual(self.found(words="smoke"), ["1000000006"])

    def test_choices(self):
        self.assertEqual(self.found(kind="sheet"), ["1000000006"])
        self.assertNotIn("1000000006", self.found(kind="single"))
        self.assertEqual(set(self.found(category="glow")), {"1000000003", "1000000005"})
        self.assertIn("Glow (2)", self.refused("texture_search", category="cars"))
        self.assertEqual(self.found(tiles=True), ["1000000007"])
        self.assertEqual(set(self.found(edge="soft", kind="single")), {"1000000003", "1000000005"})
        self.assertIn("1000000004", self.found(edge="hard"))

    def test_pages(self):
        one, two = self.go("texture_search", per_page=3), self.go("texture_search", per_page=3, page=2)
        self.assertIn("page 1 of ", one["text"])
        self.assertIn("\n4. ", two["text"])
        self.assertFalse({x["id"] for x in one["data"]["textures"]} & {x["id"] for x in two["data"]["textures"]})
        self.assertIn("only", self.refused("texture_search", per_page=3, page=99))

    def test_unseen_are_said_to_be_unseen(self):
        r = self.go("texture_search", words="store leaf", with_picture=False)
        line = next(x for x in r["text"].split("\n") if "1000000009" in x)
        self.assertRegex(line, r"(?i)no picture|unseen|not seen|nobody")
        self.assertNotRegex(line, "edge|tile")

    # ---- damaged and hostile lists
    def test_links_and_paths_out_are_not_followed(self):
        rows, notes = L.load(host._spec("Mine", str(self.x)), host.CLOSED)
        by = {r.id: r for r in rows}
        for id in ("1000000008", "1000000009", "1000000011", "1000000012"):
            self.assertEqual(by[id].file, "", id)
        self.assertTrue(by["1000000010"].file)
        self.assertNotIn("\u202e", by["1000000010"].name)
        self.assertTrue(any("3 pictures" in n for n in notes), notes)
        self.assertFalse([rel for rel, _ in L.walk(str(self.x), host.CLOSED, L.STILL) if "away" in rel])

    def test_a_folder_that_cannot_be_opened_is_said(self):
        real = os.scandir

        def scandir(p):
            if str(p).replace("\\", "/").rstrip("/").endswith(("my textures/nature", "project/shut")):
                raise PermissionError(13, "Access is denied")
            return real(p)
        (self.p / "shut").mkdir(exist_ok=True)
        with mock.patch.object(L.os, "scandir", scandir):
            _, notes = L.load(host._spec("Mine", str(self.x)), host.CLOSED)
            r = self.go("texture_used", ids=["1000000099"], folders=["."])
        self.assertTrue(any("1 folder can't be opened" in n and "nature" in n for n in notes), notes)
        self.assertFalse(r["data"]["complete"])
        self.assertIn("project/shut", r["text"])

    def test_a_font_or_a_cache_that_fails_is_said(self):
        fonts, said = sys.modules["w_base"].ImageFont, io.StringIO()
        real = fonts.truetype

        def truetype(f, *a, **k):
            if isinstance(f, str):
                raise OSError("no such font")
            return real(f, *a, **k)
        with contextlib.redirect_stderr(said), mock.patch.object(fonts, "truetype", truetype):
            sys.modules["w_base"].font(977)
        self.assertIn("segoeui.ttf: no such font", said.getvalue())
        said = io.StringIO()
        with contextlib.redirect_stderr(said), mock.patch.object(T.os, "replace", side_effect=PermissionError("in use")):
            shutil.rmtree(folders.store() / "textures", ignore_errors=True)
            self.go("texture_search", words="leaf")
        self.assertRegex(said.getvalue(), "were not kept: in use")

    def test_broken_and_huge_pictures(self):
        r = self.go("texture_search", words="picture")
        self.assertEqual({x["id"] for x in r["data"]["textures"]}, {"1000000013", "1000000014"})
        self.assertFalse(r["images"])
        self.assertRegex(r["text"], r"(?i)too (large|big)|million|pixels")

    def test_damaged_csv(self):
        d = self.p / "damaged"
        d.mkdir()
        shape(GLOW).save(d / "a.png")
        good = "a.png,2000000001,first,Glow"
        (d / "index.csv").write_bytes("\n".join(["file,id,name,category", good, 'a.png,2000000002,"lost quote,Glow', "too,few", "", good.replace("01,first", "03,last"), "x\x00\xff"]).encode("latin-1"))
        r = self.go("texture_search", folder=str(d))
        self.assertEqual({x["id"] for x in r["data"]["textures"]}, {"2000000001", "2000000003"})
        self.assertRegex(r["text"], r"\d damaged rows? of its index.csv left out")
        self.assertFalse(r["problems"])
        for n, text in enumerate(("", "colour,size\nred,3\n", "file,id\n")):
            (d / "index.csv").write_text(text)
            with self.subTest(n):
                try:
                    r = self.go("texture_search", folder=str(d))
                    self.assertTrue(r["problems"])
                except Refused as e:
                    self.assertIn("index.csv", str(e))

    def test_just_pictures(self):
        d = self.p / "plain" / "sparks"
        d.mkdir(parents=True)
        shape(GLOW).save(d / "big_spark-3000000001.png")
        sheet().save(d / "puff_4x4.png")
        r = self.go("texture_search", folder="plain", words="spark")
        self.assertEqual(r["data"]["textures"][0]["id"], "3000000001")
        self.assertIn("big spark", r["text"])
        self.assertEqual(len(self.go("texture_search", folder="plain", kind="sheet")["data"]["textures"]), 1)

    def test_settings(self):
        self.name("{not json")
        self.assertIn("damaged", self.refused("texture_search"))
        self.name([{"name": "All", "folder": "C:/"}, {"name": "Rel", "folder": "art"}, 7, {"folder": 3}])
        self.assertIn("is not used", self.refused("texture_search"))
        self.name([{"name": "Away", "folder": str(self.t / "nowhere")}, {"name": "Mine", "folder": str(self.x)}])
        r = self.go("texture_search", words="coin")
        self.assertEqual(r["data"]["found"], 1)
        self.assertTrue(r["problems"])
        self.settings.unlink()
        self.assertIn('"lists"', self.refused("texture_search"))
        self.refused("texture_search", folder=str(self.x))   # not listed, and not a folder of the session
        self.setUp()
        self.assertIn("Mine", self.refused("texture_search", list="Other"))
        with self.assertRaises(Refused):   # being listed lets only these tools in
            folders.read_path(str(self.x / "disc.png"), pics.STILL)

    def test_only_numbers_are_kept(self):
        self.go("texture_search", words="leaf")
        kept = "".join(f.read_text(encoding="utf-8") for f in (folders.store() / "textures").iterdir())
        self.assertIn("steep", kept)
        for word in ("leaf", "Willow", "1000000001", "my textures"):
            self.assertNotIn(word, kept)

    # ---- the judgement
    def like(self, im, grid="", ground=""):
        return T.judge(L.Row("", 0, "", "k", "", "x", "", "", grid, "", "", ground, *[""] * 4), im.convert("RGBA"))

    def test_judgement(self):
        ring = np.clip(1 - np.abs(far - 0.75) * 8, 0, 1)
        up = np.clip(yy, 0, 1) * ((xx > 0.3) & (xx < 0.7))
        two = np.clip((0.3 - np.hypot(xx - 0.25, yy - 0.5) * 2) * 60, 0, 1) + np.clip((0.3 - np.hypot(xx - 0.75, yy - 0.5) * 2) * 60, 0, 1)
        side = np.clip(0.2 + 0.8 * (0.5 + 0.5 * np.sin(2 * np.pi * np.arange(128) / 128)), 0, 1)[None, :] * np.exp(-((yy - 0.5) * 9) ** 2)
        for name, im, want in (
                ("disc", shape(DISC), {"edge": "hard", "fade": "", "ring": False, "repeats": [False, False], "ground": T.SEEN, "shapes": 1}),
                ("glow", shape(GLOW), {"edge": "soft", "fade": "outward", "repeats": [False, False]}),
                ("glow on black", black(GLOW), {"edge": "soft", "fade": "outward", "ground": T.ON_BLACK}),
                ("ring", shape(ring), {"ring": True}),
                ("column", shape(up), {"edge": "hard", "fade": "towards the top"}),
                ("two", shape(two), {"shapes": 2, "edge": "hard", "fade": ""}),
                ("waves", Image.fromarray((WAVES * 255).astype(np.uint8)), {"repeats": [True, True], "ground": T.FILLED, "edge": ""}),
                ("slope", Image.fromarray(((0.3 + 0.6 * xx) * 255).astype(np.uint8)), {"repeats": [False, True]}),
                ("beam", shape(side), {"repeats": [True, False]}),
                ("empty", shape(np.zeros((64, 64))), {"empty": True})):
            f = self.like(im)
            with self.subTest(name):
                self.assertEqual({k: f[k] for k in want}, want)
        f = self.like(sheet(), "4x4")
        self.assertEqual((f["grid"], f["frames"]), ("4x4", 16))
        self.assertEqual(self.like(shape(DISC, (230, 180, 40)))["colour"], "#e6b428")
        self.assertEqual(self.like(black(DISC, (0, 0, 255)))["colour"], "#0000ff")

    # ---- similar
    def test_similar(self):
        r = self.go("texture_similar", id="1000000001", count=3)
        first = r["data"]["textures"][0]
        self.assertIn(first["id"], ("1000000002", "1000000010"))
        self.assertGreaterEqual(first["close"], 80)
        self.assertEqual([x["close"] for x in r["data"]["textures"]], sorted((x["close"] for x in r["data"]["textures"]), reverse=True))
        leaf(180).save(self.p / "mine.png")
        r = self.go("texture_similar", picture="mine.png", count=2)
        self.assertGreaterEqual(r["data"]["textures"][0]["close"], 90)
        self.assertIn("not on this PC", self.refused("texture_similar", id="1000000009"))
        self.assertIn("No list", self.refused("texture_similar", id="999999999"))
        self.assertIn("either", self.refused("texture_similar"))
        self.refused("texture_similar", picture=str(self.t / "outside.png"))

    # ---- used
    def test_used(self):
        d = self.p / "game" / "src"
        (d / "node_modules").mkdir(parents=True)
        (d / "a.luau").write_text('local x = 1\n\nlocal T = "rbxassetid://1000000001"\nlocal no = 91000000001\nlocal no2 = 10000000012\n')
        (d / "fx.rbxmx").write_text('<Item>\n<string name="Name">LeafBurst</string>\n<url>rbxassetid://1000000001</url>\n</Item>')
        (d / "b.model.json").write_text('{"Name": "Puff",\n "Texture": "rbxassetid://1000000003"}')
        (d / "c.txt").write_text("1000000001")
        (d / "node_modules/n.lua").write_text("1000000001")
        (d / "p.rbxm").write_bytes(b"<roblox!1000000001")
        (d / ".env").write_text("1000000001")
        (self.o / "z.lua").write_text("1000000001")
        _winapi.CreateJunction(str(self.o), str(d / "link"))
        try:
            r = self.go("texture_used", ids=["rbxassetid://1000000001", "1000000003", "1000000004"], folders=["game", "game/src"])
        finally:
            os.rmdir(d / "link")
        places = {(Path(h["file"]).name, h["line"], h["id"]) for h in r["data"]["places"]}
        self.assertEqual(places, {("a.luau", 3, "1000000001"), ("fx.rbxmx", 3, "1000000001"), ("b.model.json", 2, "1000000003")})
        self.assertIn("(in LeafBurst)", r["text"])
        self.assertIn("(in Puff)", r["text"])
        self.assertIn("1000000004: not found\n", r["text"])
        self.assertIn("1 packed Roblox file", r["text"])
        self.assertTrue(r["data"]["complete"])
        self.refused("texture_used", ids=["1000000001"], folders=[str(self.o)])

    def test_used_over_the_piece_borders(self):
        f, old = self.p / "borders.lua", U.PIECE
        f.write_text("".join(f"line {i}\n" * (i % 5) + "x = 1000000001\n" for i in range(300)))
        want = [i for i, x in enumerate(f.read_text().split("\n"), 1) if "1000000001" in x]
        try:
            for U.PIECE in (70, 101, 997):
                got = [h[1] for h in U._hits(str(f), re.compile(rb"(?<!\d)1000000001(?!\d)"), f.stat().st_size, lambda: False)]
                self.assertEqual(got, want, U.PIECE)
        finally:
            U.PIECE = old
            f.unlink()

    def test_used_stops_in_time(self):
        d = self.p / "many"
        d.mkdir()
        for i in range(20):
            (d / f"{i}.lua").write_text("x" * i)
        r = U.texture_used({"ids": ["1000000001"], "folders": [str(d)], "closed": host.CLOSED, "seconds": 0})
        self.assertFalse(r["data"]["complete"])
        self.assertIn("not found so far", r["text"])
        self.assertIn("NOT everything", r["text"])

    # ---- the real child, and what may stand in this folder
    def test_child(self):
        pics.run = child
        try:
            began = time.monotonic()
            r = self.go("texture_search", words="leaf")
            self.assertEqual(len(r["images"]), 1)
            with Image.open(r["images"][0]) as im:
                self.assertGreater(min(im.size), 300)
            self.assertIn("not found", self.go("texture_used", ids=["1000000099"], folders=["."])["text"])
            self.assertLess(time.monotonic() - began, 60)
        finally:
            pics.run = here

    def test_server_side_needs_no_pillow(self):
        for f in ("w_textures_host.py", "w_textures_used.py", "w_textures_list.py"):
            self.assertNotRegex((ROOT / "link/pics" / f).read_text(encoding="utf-8"), r"(?m)^\s*(?:import|from) (?:PIL|numpy)")


if __name__ == "__main__":
    unittest.main()
