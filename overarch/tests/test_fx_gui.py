"""2D effects for guis, the numbers from a clip, and the real child process. python tests/test_fx_gui.py
With lune on this PC the written Luau is run against a small stand-in for Roblox and compared with the preview's own values."""
import json
import re
import subprocess
import unittest
from pathlib import Path

import fx_base as B
from fx_base import Fx, Image, disc, fx, np, pics
from link import folders
from link.folders import NotHere
from link.safe import Refused, check
import f_gui

LUNE = next(iter(sorted((Path.home() / ".rokit/tool-storage/lune-org/lune").glob("*/lune.exe"))), None)
# Instances are tables; RenderStepped is called by hand.
PLAY = """local fs, luau, process, roblox, serde = require("@lune/fs"), require("@lune/luau"), require("@lune/process"), require("@lune/roblox"), require("@lune/serde")
local made, step = {}, nil
local kinds = { ImageLabel = true }
local function new(class)
	local it = { ClassName = class, gone = false }
	it.IsA = function(_, c) return c == class end
	it.Destroy = function() it.gone = true end
	table.insert(made, it)
	return it
end
local env = setmetatable({
	game = { GetService = function() return { RenderStepped = { Connect = function(_, f) step = f return { Disconnect = function() step = nil end } end } } end },
	Instance = { new = new },
}, { __index = getfenv(0) })
for _, k in { "Vector2", "Vector3", "UDim", "UDim2", "Color3" } do env[k] = roblox[k] end
local effect = luau.load(fs.readFile(process.args[1]), { environment = env, injectGlobals = true })()
local out = { at = {}, seen = {} }
for ms = 0, effect.length * 1000, 25 do
	local now = {}
	for name, s in effect.at(ms) do
		now[name] = { x = s.x, y = s.y, w = s.w, h = s.h, turn = s.turn, transparency = s.transparency, frame = s.frame, r = s.colour.R, g = s.colour.G, b = s.colour.B }
	end
	out.at[tostring(ms)] = now
end
effect.play(new("Top"))
for i = 1, 5 do step(0.1) end
for _, it in made do
	if it.Name == "Book" then out.seen = { x = it.Position.X.Scale, w = it.Size.X.Scale, offset = { it.ImageRectOffset.X, it.ImageRectOffset.Y }, cell = it.ImageRectSize.X } end
end
for i = 1, 6 do if step then step(0.1) end end
out.stopped, out.cleared = step == nil, false
for _, it in made do if it.gone then out.cleared = true end end
print(serde.encode("json", out))
"""
WAY = {"name": "Level up", "milliseconds": 1000, "canvas": {"w": 200, "h": 100}, "layers": [
    {"name": "Book", "file": "tex/book.png", "asset": "123456", "grid": "4x4", "keys": [{"ms": 0, "x": 50, "y": 50, "w": 40, "h": 40, "frame": 0}, {"ms": 1000, "x": 150, "w": 60, "frame": 16, "turn": 90}]},
    {"name": "Box", "round": 0.5, "keys": [{"ms": 100, "x": 100, "y": 90, "w": 10, "h": 6, "colour": "#ff0000"}] + [
        {"ms": 200 + 90 * i, "w": 20 + 15 * (i % 3), "transparency": 0.1 * (i % 4), "colour": "#00ff00" if i % 2 else "#0000ff", "ease": e, "way": ("In", "Out", "InOut")[i % 3]}
        for i, e in enumerate(["Sine", "Quad", "Cubic", "Quart", "Exponential", "Back", "Elastic", "Bounce", "Hold"])]}]}


class Gui(Fx):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        big = Image.new("RGBA", (256, 256))
        for i in range(16):
            big.paste(disc(20 + i * 2, (255, 255 - i * 15, 0)), (i % 4 * 64 + 5, i // 4 * 64 + 5))
        big.save(cls.p / "tex/book.png")
        cls.clip(cls)

    def clip(self):
        """24 frames at 24 a second: empty, then from frame 6 on a white disc whose radius grows 4 px a frame up to 40 px, holds, and is gone after frame 19."""
        (self.p / "frames").mkdir()
        y, x = np.mgrid[0:200, 0:200]
        for i in range(24):
            r = 0 if i < 6 or i > 19 else min(40, 4 * (i - 5))
            a = np.zeros((200, 200, 3), np.uint8)
            a[np.hypot(x - 100, y - 100) <= r - 0.5 if r else x < 0] = (255, 128, 0)
            Image.fromarray(a).save(self.p / f"frames/{i:03d}.png")

    def test_strip_and_gif(self):
        r = self.go("gui_effect_sheet", **WAY, count=5, fps=20, to="g.png")
        self.assertEqual([Path(f).suffix for f in r["data"]["files"]], [".png", ".gif"])
        with Image.open(self.p / "g.gif") as g:
            self.assertEqual((g.n_frames, g.size), (20, (200, 100)))
            g.seek(0)
            a = np.asarray(g.convert("RGB")).astype(int)
            hot = np.argwhere((a[..., 0] > 200) & (a[..., 2] < 60) & (np.arange(100)[:, None] < 80))
        np.testing.assert_allclose(hot.mean(axis=0), [30 + 40 * 15 / 64] * 2, atol=1.5)       # the disc of the first cell, where the key puts it
        self.assertIn("no glow", r["text"])

    def test_same_values_as_the_formulas(self):
        spec = f_gui.ready({**WAY, "layers": [{**WAY["layers"][0], "file": str(self.p / "tex/book.png")}, WAY["layers"][1]]})
        self.assertAlmostEqual(f_gui.state(spec["layers"][0], 500)["x"], 100)
        self.assertEqual([f_gui.state(spec["layers"][0], t)["frame"] for t in (0, 62, 63, 500, 1000)], [0, 0, 1, 8, 15])
        self.assertEqual([f_gui.state(spec["layers"][0], t)["turn"] for t in (0, 500, 1000)], [0, 45, 90])
        for style in f_gui.EASES:
            self.assertAlmostEqual(f_gui.eased(style, "Out", 1), 1)
            self.assertAlmostEqual(f_gui.eased(style, "In", 0), 0)

    def test_a_colour_that_swings_past_its_end(self):
        """Back and Elastic go below 0 and above 1 for a moment; the script stops the colour there, and so does the preview."""
        size = {"x": 20, "y": 20, "w": 40, "h": 40}
        for style, way in (("Back", "In"), ("Back", "Out"), ("Elastic", "In"), ("Elastic", "Out")):
            spec, past = f_gui.ready({"milliseconds": 1000, "canvas": {"w": 40, "h": 40}, "layers": [
                {"name": "Box", "keys": [{"ms": 0, **size, "colour": "#ff0000"}, {"ms": 1000, "colour": "#00ff00", "ease": style, "way": way}]}]}), 0
            for ms in range(0, 1001, 50):
                colour = f_gui.state(spec["layers"][0], ms)["colour"]
                past += min(colour) < -0.01 or max(colour) > 1.01
                got = f_gui.draw(spec, ms, Image.new("RGB", (40, 40)), 1).getpixel((20, 20))[:3]
                np.testing.assert_allclose(got, [255 * min(1, max(0, c)) for c in colour], atol=1.01, err_msg=f"{style} {way} at {ms} ms")
            self.assertGreater(past, 0)

    @unittest.skipUnless(LUNE, "lune is not on this PC, so the written Luau can't be run")
    def test_luau_plays_what_the_preview_shows(self):
        self.put("play.luau", PLAY)
        for gui in ("ScreenGui", "BillboardGui"):
            r = self.go("gui_effect_write", **WAY, gui=gui, to=f"{gui}.luau")
            done = subprocess.run([str(LUNE), "run", "play.luau", r["data"]["files"][0]], cwd=self.p, capture_output=True, text=True, timeout=60)
            self.assertEqual((done.returncode, done.stderr), (0, ""))
            got = json.loads(done.stdout)
            spec = f_gui.ready({**WAY, "layers": [{**WAY["layers"][0], "file": str(self.p / "tex/book.png")}, WAY["layers"][1]]})
            seen = 0
            for ms, layers in got["at"].items():
                for y in spec["layers"]:
                    want, is_ = f_gui.state(y, float(ms)), layers[y["name"]]
                    want.update(zip("rgb", (min(1, max(0, c)) for c in want.pop("colour"))))
                    for k, v in want.items():
                        self.assertAlmostEqual(is_[k], v, delta=2e-5 * max(1, abs(v)), msg=(gui, ms, y["name"], k))
                        seen += 1
            self.assertGreater(seen, 700)
            self.assertAlmostEqual(got["seen"]["x"], 0.5, 4)          # half way: x 100 of 200
            self.assertEqual((got["seen"]["offset"], got["seen"]["cell"]), ([0, 128], 64))   # picture 8
            self.assertTrue(got["stopped"] and got["cleared"])

    def test_what_is_said_and_refused(self):
        r = self.go("gui_effect_write", **{**WAY, "layers": [{"name": "Dot", "file": "tex/book.png", "keys": [{"ms": 0, "x": 5, "y": 5, "w": 5, "h": 5}]}]}, dry_run=True)
        self.assertEqual(r["data"]["files"], [])
        self.assertIn("Dot stands still", r["text"])
        self.assertEqual(r["data"]["without_id"], ["Dot"])
        key = {"ms": 0, "x": 5, "y": 5, "w": 5, "h": 5}
        for layers, says in (([{"name": "a", "keys": [key]}] * 2, "Two layers"), ([{"name": "a", "grid": "4x4", "keys": [key]}], "picture_size"), ([{"name": "a", "asset": "x);evil()", "keys": [key]}], "should be an id"),
                             ([{"name": "a", "keys": [key, {**key, "ms": 0}]}], "ms|rising")):
            with self.assertRaisesRegex(Refused, says):
                self.go("gui_effect_write", milliseconds=500, layers=layers)
        with self.assertRaises(NotHere):
            self.go("gui_effect_sheet", milliseconds=500, layers=[{"name": "a", "file": str(self.t / "x.png"), "keys": [key]}])

    def test_a_layer_called_like_a_part_of_the_script(self):
        for gui in ("ScreenGui", "BillboardGui"):
            written = []
            for i, name in enumerate(("%OPEN% %MS% %ROWS%", "Plain")):
                self.go("gui_effect_write", milliseconds=500, gui=gui, layers=[{"name": name, "asset": "rbxassetid://1234567890", "keys": [{"ms": 0, "x": 5, "y": 5, "w": 5, "h": 5}, {"ms": 400, "x": 9}]}],
                        to=f"own{i}{gui}.luau")
                written.append((self.p / f"own{i}{gui}.luau").read_text("utf-8"))
            self.assertIn('name = "%OPEN% %MS% %ROWS%"', written[0])
            self.assertEqual(written[0].replace("%OPEN% %MS% %ROWS%", "Plain"), written[1])   # nothing was filled into the name, and nothing else differs
            self.assertEqual(re.findall(r"%[A-Z_]+%", written[1]), [])                          # and no part was left open (a single % is Luau's remainder)

    # ---- a clip ----
    def test_numbers_of_a_known_clip(self):
        r = self.go("clip_motion", source={"folder": "frames"}, fps=24, scale={"pixels": 40, "studs": 2}, to="c.png")
        d, ms = r["data"], 1000 / 24
        self.assertAlmostEqual(d["times_ms"]["start"], 7 * ms, delta=1.1 * ms)
        self.assertAlmostEqual(d["times_ms"]["end"], 20 * ms, delta=0.2 * ms)
        self.assertAlmostEqual(d["times_ms"]["full"], 15 * ms, delta=1.1 * ms)
        self.assertAlmostEqual(d["peak"]["wide"], 4, delta=0.25)               # 80 px, 40 px are 2 studs
        self.assertAlmostEqual(d["fastest"]["per_second"], 4 / 20 / (ms / 1000), delta=1)   # 4 px a frame, 4.8 studs a second
        self.assertIn("Lifetime", r["text"])
        self.assertIn("study only", r["text"])
        self.assertNotIn("swells", r["text"])

    def test_a_clip_that_plays_twice(self):
        (self.p / "twice").mkdir()
        for i in range(48):
            (self.p / f"twice/{i:03d}.png").write_bytes((self.p / f"frames/{i % 24:03d}.png").read_bytes())
        r = self.go("clip_motion", source={"folder": "twice"}, fps=24)
        self.assertIn("swells up 2 times", r["text"])

    # ---- the tools as a whole ----
    def test_the_real_child(self):
        pics.run = B.CHILD
        try:
            r = self.go("effect_read", file=self.put("fx.json", B.effect()))
            with self.assertRaisesRegex(Refused, "it is not JSON"):
                self.go("effect_read", file=self.put("bad.json", "{"))
        finally:
            pics.run = B.here
        self.assertIn("Smoke puffs", r["text"])
        self.assertEqual([x for x in Path(folders.store()).rglob("*.part")], [])

    def test_the_list_of_tools(self):
        self.assertEqual({t.name for t in fx.TOOLS if t.changes}, {"effect_write", "gui_effect_write"})
        for t in fx.TOOLS:
            self.assertLess(len(t.about), 520, t.name)
            self.assertFalse(t.long and "background" in t.schema["properties"], t.name)     # the link keeps that word for itself
            with self.assertRaises(Refused):
                check(t.schema, {**{k: None for k in t.schema["required"]}, "shell": "x"})


if __name__ == "__main__":
    unittest.main()
