"""Easel's drawing tools in the link, with made-up drawings in throwaway folders and Easel's own code out of the folder that apps.json
names, which is only read.   python tests/test_easel_draw.py"""
import ast
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent.parent
LINK = HERE / "link"
sys.path[:0] = [str(HERE), str(HERE / "tests")]
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

from link import folders  # noqa: E402
from link.apps import easel_draw, easel_draw_worker as worker  # noqa: E402
from link.safe import Refused, check, hide  # noqa: E402
from test_formats import T  # noqa: E402

CODE = Path(T.app("easel").folder) / "tools/pipeline"
TOOLS = {t.name: t for t in easel_draw.TOOLS}
CHANGES = {"draw_pixels": {"layer": 1, "frame": 1, "do": [{"op": "pixels", "at": [[0, 0]], "colour": "#123456"}]}, "draw_palette": {"do": [{"op": "add", "colours": ["#123456"]}]},
           "draw_frames": {"do": [{"op": "add", "after": 1}]}, "draw_export": {"kind": "review"}}
run = easel_draw.run


def here(argv, cwd, seconds, feed, cancel=None, env=None, memory=None):
    """The worker without a new Python for every call. test_the_real_child uses one."""
    return json.dumps(json.loads(json.dumps(worker.answer(json.loads(feed)), default=worker.plain)))


@unittest.skipUnless((CODE / "easeldraw/store.py").is_file(), "Easel's drawing part is not on this PC")
class Case(unittest.TestCase):
    def setUp(self):
        self.top = Path(tempfile.mkdtemp(prefix="oveaseldraw-")).resolve()
        self.addCleanup(shutil.rmtree, self.top, True)
        self.p, self.easel = self.top / "project", self.top / "easel"
        for d in (self.p, self.top / "overarch", self.easel / "output", self.easel / ".pixelhub"):
            d.mkdir(parents=True)
        code = self.easel / "tools/pipeline"
        shutil.copytree(CODE / "easeldraw", code / "easeldraw", ignore=shutil.ignore_patterns("page", "__pycache__"))
        shutil.copy(CODE / "pixelcheck.py", code)
        self.app = SimpleNamespace(id="easel", name="Easel", folder=self.easel, exe=Path(sys.executable), python=True)
        folders.begin(self.top / "overarch", project=self.p, guarded=([], []))
        m = mock.patch.object(easel_draw, "run", here)
        m.start()
        self.addCleanup(m.stop)
        self.desk = worker.Desk(str(self.easel)) if "easeldraw" in sys.modules else self._first(code)
        self.doc, self.store = self.desk.doc, self.desk.store

    def _first(self, code):
        sys.path.append(str(code))
        return worker.Desk(str(self.easel))

    def use(self, tool, **a):
        check(TOOLS[tool].schema, a)
        t = TOOLS[tool]
        r = t.fn(self.app, a, threading.Event())
        if t.changes:
            self.assertTrue(t.now(self.app, a, r))
        return r

    def no(self, words, tool, **a):
        with self.assertRaises(Refused) as e:
            self.use(tool, **a)
        self.assertIn(words, str(e.exception))

    def new(self, name="Fox", **a):
        return self.use("draw_new", **{"name": name, "width": 20, "height": 16, "colours": ["#aa0000", "#00bb00", "#0000cc"], **a})["data"]["id"]

    def read(self, v="Fox"):
        return self.desk.read(v)[1]

    def cel(self, v="Fox", layer=0, frame=0):
        return self.doc.cel(self.read(v), layer, frame).astype(int)

    def draw(self, *do, v="Fox", layer=1, frame=1):
        return self.use("draw_pixels", drawing=v, layer=layer, frame=frame, do=list(do))

    def older(self, v="Fox", by=60):
        """As if the last change had been a while ago."""
        p = self.desk.find(v)["path"]
        t = time.time() - by
        os.utime(p, (t, t))

    def animation(self, name="hero-run", n=3):
        """A made-up animation in output/, as Easel writes them."""
        import pixelcheck
        r = np.random.default_rng(4)
        table = np.array([[200, 60, 40, 255], [30, 90, 160, 255], [240, 220, 120, 255], [0, 0, 0, 0]], np.uint8)
        pixelcheck.export_all(list(table[r.integers(0, 4, (n, 12, 10))]), self.easel / "output" / name, name, [80] * n, (1,))
        (self.easel / ".pixelhub/feedback.json").write_text('{"made": "up"}')

    def owner(self, d, saved, v="Fox"):
        """What Easel's page leaves on the disk while this drawing is open."""
        document, tiles = self.doc.pack(d)
        x = self.desk.find(v)
        g = self.store.begin_unsaved(d.id)
        if len(tiles):
            self.store.put_tiles(d.id, g, 1, tiles.tobytes())
        self.store.put_state(d.id, g, json.loads(json.dumps(document)), name=x["name"], target=x["path"], saved=saved)
        return self.store.own / "unsaved" / d.id / "state.json"


class Declared(unittest.TestCase):
    def test_six_tools_that_say_what_they_do(self):
        self.assertEqual(list(TOOLS), ["draw_new", "draw_open", "draw_pixels", "draw_palette", "draw_frames", "draw_export"])
        self.assertEqual([n for n, t in TOOLS.items() if not t.changes], ["draw_open"])
        for n, t in TOOLS.items():
            self.assertEqual(callable(t.now), t.changes, n)
            self.assertFalse(re.search(r"delete|approve|reject|trash|restore|unlock", json.dumps(t.schema)), n)

    def test_every_word_of_an_entry_is_known_to_the_worker(self):
        source = (LINK / "apps/easel_draw_worker.py").read_text(encoding="utf-8")
        for n in ("draw_pixels", "draw_palette", "draw_frames"):
            one = TOOLS[n].schema["properties"]["do"]["items"]["properties"]
            part = source[source.index(f"    def {n[5:]}(self, a):"):]
            takes = part[part.index("takes = {") + 8:part.index("        def ")]
            part = ast.literal_eval(takes[:takes.rindex("}") + 1])
            self.assertEqual(set(part), set(one["op"]["enum"]), n)
            self.assertEqual({w for a, b in part.values() for w in (*a, *b)}, set(one) - {"op"}, n)


class New(Case):
    def test_empty(self):
        r = self.use("draw_new", name="Fox", width=70, height=9, frames=4, colours=["#AA0000", "#aa0000", "#00bb0080"])
        d = self.read(r["data"]["id"])
        self.assertEqual((d.w, d.h, [f["ms"] for f in d.frames], d.colours, d.palette), (70, 9, [80, 80, 90, 80], [[0] * 4, [170, 0, 0, 255], [0, 187, 0, 128]], [0, 1, 2]))
        self.assertEqual(Path(self.desk.find("fox")["path"]), self.easel / "drawings/Fox/Fox.easel")
        self.assertIn("“Fox 2” is made", self.use("draw_new", name="Fox", width=1, height=1)["text"])

    def test_copies(self):
        self.animation()
        i = self.use("draw_new", name="Hero", copy_of={"animation": "hero-run"})["data"]["id"]
        d = self.read(i)
        self.assertEqual((d.w, d.h, len(d.frames), d.copied_from["folder"]), (10, 12, 3, "hero-run"))
        j = self.use("draw_new", name="Hero", copy_of={"drawing": "Hero"})["data"]["id"]
        self.assertNotEqual(i, j)
        np.testing.assert_array_equal(self.cel(i, 0, 2), self.cel(j, 0, 2))
        k = self.use("draw_new", name="Villain", width=5, height=5, colours_of={"animation": "hero-run"})["data"]["id"]
        self.assertEqual(self.read(k).colours, d.colours)

    def test_refusals(self):
        self.no("needs width and height", "draw_new", name="Fox", width=3)
        self.no("has to be from 1 to 1024", "draw_new", name="Fox", width=1025, height=3)
        self.no("has to be a", "draw_new", name="Fox", width=3.0, height=3)
        self.no("not both", "draw_new", name="Fox", width=3, height=3, colours=["#000000"], colours_of={"animation": "x"})
        self.no("can't be given with copy_of", "draw_new", name="Fox", width=3, copy_of={"drawing": "x"})
        self.no("takes either", "draw_new", name="Fox", copy_of={})
        self.no("takes either", "draw_new", name="Fox", copy_of={"drawing": "x", "round": "prev1"})
        self.no("some alpha", "draw_new", name="Fox", width=3, height=3, colours=["#12345600"])
        self.no("no drawing “Nobody”", "draw_new", name="Fox", copy_of={"drawing": "Nobody"})
        self.no("not there any more", "draw_new", name="Fox", copy_of={"animation": "nothing"})
        self.assertFalse((self.easel / "drawings").exists())


class Open(Case):
    def test_list(self):
        self.assertIn("0 drawings", self.use("draw_open")["text"])
        self.new()
        self.older()
        self.new("Owl")
        r = self.use("draw_open")
        self.assertEqual([x["name"] for x in r["data"]["drawings"]], ["Owl", "Fox"])
        self.assertRegex(r["text"], r"“Owl”, 20 x 16, 1 frame, 1 layer, \d{4}-\d\d-\d\d \d{1,2}:\d\d [AP]M, id [0-9a-f]{32}")
        self.assertEqual(len(self.use("draw_open", find="ow")["data"]["drawings"]), 1)
        self.assertIn("1 more", self.use("draw_open", limit=1)["text"])

    def test_one(self):
        i = self.new(frames=3)
        self.draw({"op": "rows", "x": 2, "y": 1, "rows": ["1 2 3", ". 0 3"]}, frame=2)
        text = self.use("draw_open", drawing=i, pixels={"layer": 1, "frame": 2, "x": 1, "y": 1, "width": 5, "height": 2})["text"]
        self.assertTrue(text.endswith("\n0 1 2 3 0\n0 0 0 3 0"), text)
        for s in ("20 x 16", "1 “Layer 1”", "80 80 90", "0 transparent, 1 #aa0000, 2 #00bb00, 3 #0000cc"):
            self.assertIn(s, text)
        rows = self.use("draw_open", drawing="Fox", pixels={"layer": 1, "frame": 2})["text"].splitlines()[-16:]
        np.testing.assert_array_equal([[int(v) for v in r.split()] for r in rows], self.cel(frame=1))

    def test_refusals(self):
        self.new(width=200, height=100)
        self.no("no layer 2", "draw_open", drawing="Fox", pixels={"layer": 2, "frame": 1})
        self.no("no frame 2", "draw_open", drawing="Fox", pixels={"layer": 1, "frame": 2})
        self.no("at most 8,192", "draw_open", drawing="Fox", pixels={"layer": 1, "frame": 1})
        self.no("is outside", "draw_open", drawing="Fox", pixels={"layer": 1, "frame": 1, "y": 100})
        self.no("belongs to the list", "draw_open", drawing="Fox", find="x")
        self.no("needs the drawing", "draw_open", pixels={"layer": 1, "frame": 1})
        self.no("The newest are: “Fox”", "draw_open", drawing="Ox")

    def test_a_broken_file_is_named_and_left_alone(self):
        p = self.easel / "drawings/Bad/Bad.easel"
        p.parent.mkdir(parents=True)
        p.write_bytes(b"nothing")
        self.assertIn("“Bad”: ", self.use("draw_open")["text"])
        self.no("can't be opened", "draw_open", drawing="Bad")
        self.assertEqual(p.read_bytes(), b"nothing")

    def test_rows_of_large_numbers_come_back_whole(self):
        """hide() takes groups of four letters or digits from 2 to 7 for a sign-in secret, and a drawing can have more than 2,222 colours."""
        self.new()
        d, large = self.read(), [*range(2342, 2348), *range(2352, 2358)]
        d.colours += [[n >> 8, n & 255, 7, 255] for n in range(2800)]
        cel = self.doc.cel(d, 0, 0).astype(int)
        cel[:] = np.resize(large, 20)
        self.doc.set_cels(d, [(0, 0, cel)])
        d.ramps.append(large)
        d.palette += large
        self.desk.keep(d, self.desk.find("Fox")["path"], "x", time.time())
        text = self.use("draw_open", drawing="Fox", pixels={"layer": 1, "frame": 1})["text"]
        self.assertEqual(hide(text), text)
        rows = text.splitlines()[-16:]
        self.draw({"op": "fill", "at": [[x, 0] for x in range(20)], "colour": "0"}, {"op": "rows", "x": 0, "y": 0, "rows": rows})
        np.testing.assert_array_equal(self.cel(), cel)
        with self.assertRaises(Refused) as e:
            self.use("draw_palette", drawing="Fox", do=[{"op": "order", "numbers": [1]}])
        self.assertIn("2342", str(e.exception))
        self.assertEqual(hide(str(e.exception)), str(e.exception))

    def test_two_of_one_id(self):
        i = self.new()
        shutil.copy(self.desk.find(i)["path"], self.easel / "drawings/Other.easel")
        self.no("2 drawings go by", "draw_open", drawing=i)


class Pixels(Case):
    def test_each_kind(self):
        self.new()
        self.draw({"op": "rect", "from": [2, 2], "to": [9, 7], "colour": "1", "inside": "2"}, {"op": "pixels", "at": [[0, 0], [19, 15]], "colour": "#123456"}, {"op": "fill", "at": [[5, 5]], "colour": "3"},
                  {"op": "line", "from": [-3, 12], "to": [30, 12], "colour": "2"}, {"op": "rows", "x": 1, "y": 9, "rows": ["1 . 2", ".", "3"]})
        want = np.zeros((16, 20), int)
        want[2:8, 2:10] = 1
        want[3:7, 3:9] = 3
        want[0, 0] = want[15, 19] = 4
        want[12] = 2
        want[9, 1], want[9, 3], want[11, 1] = 1, 2, 3
        np.testing.assert_array_equal(self.cel(), want)
        d = self.read()
        self.assertEqual((d.colours[4], d.palette), ([0x12, 0x34, 0x56, 255], [0, 1, 2, 3]))
        self.assertIn("Also used: 4 #123456", self.use("draw_open", drawing="Fox")["text"])
        self.draw({"op": "fill", "at": [[19, 0], [5, 5]], "colour": "0"})
        want[want == 3] = np.where(np.indices((16, 20))[0][want == 3] < 9, 0, 3)
        np.testing.assert_array_equal(self.cel(), want)

    def test_fill_does_not_go_around_corners(self):
        self.new(width=6, height=6)
        self.draw({"op": "line", "from": [0, 5], "to": [5, 0], "colour": "1"}, {"op": "fill", "at": [[0, 0]], "colour": "2"})
        y, x = np.indices((6, 6))
        np.testing.assert_array_equal(self.cel(), np.select([x + y == 5, x + y < 5], [1, 2], 0))

    def test_locks(self):
        self.new()
        self.draw({"op": "rect", "from": [0, 0], "to": [5, 5], "inside": "1"})
        d = self.read()
        d.layers[0]["lockAlpha"] = True
        self.desk.keep(d, self.desk.find("Fox")["path"], "x", time.time())
        self.draw({"op": "rect", "from": [3, 3], "to": [9, 9], "inside": "2"}, {"op": "pixels", "at": [[0, 0]], "colour": "0"})
        want = np.zeros((16, 20), int)
        want[:6, :6] = 1
        want[3:6, 3:6] = 2
        np.testing.assert_array_equal(self.cel(), want)
        d = self.read()
        d.layers[0]["lock"] = True
        self.desk.keep(d, self.desk.find("Fox")["path"], "x", time.time())
        self.no("is locked", "draw_pixels", drawing="Fox", layer=1, frame=1, do=[{"op": "fill", "at": [[0, 0]], "colour": "3"}])
        self.no("is locked", "draw_frames", drawing="Fox", do=[{"op": "layer_add"}, {"op": "layer_remove", "layer": 1}])
        self.assertIn("without the locked layer 1", self.use("draw_palette", drawing="Fox", do=[{"op": "replace", "from": "1", "to": "2"}, {"op": "add", "colours": ["#010203"]}])["text"])
        np.testing.assert_array_equal(self.cel(), want)

    def test_refusals_change_nothing(self):
        self.new(width=300, height=300)
        x = self.desk.find("Fox")
        was = Path(x["path"]).read_bytes()
        good = {"op": "pixels", "at": [[1, 1]], "colour": "1"}
        for words, op in (("“fill” needs at and colour", {"op": "fill"}), ("takes no rows", {**good, "rows": ["1"]}), ("no colour 4", {**good, "colour": "4"}), ("300, 1 is outside", {**good, "at": [[300, 1]]}),
                          ("-1, 1 is outside", {**good, "at": [[-1, 1]]}), ("up to 65,536", {"op": "fill", "at": [[0, 0]], "colour": "1"}), ("up to 65,536", {"op": "rect", "from": [0, 0], "to": [299, 299], "inside": "1"}),
                          ("needs colour for", {"op": "ellipse", "from": [0, 0], "to": [9, 9]}), ("has “x” in it", {"op": "rows", "x": 0, "y": 0, "rows": ["1 x"]}), ("no colour 77", {"op": "rows", "x": 0, "y": 0, "rows": ["77"]}),
                          ("is outside", {"op": "rows", "x": 299, "y": 0, "rows": ["1 1"]}), ("is outside", {"op": "rows", "x": 0, "y": 299, "rows": ["1", "1"]}), ("has to be from -1024", {**good, "at": [[5000, 1]]}),
                          ("right form", {**good, "colour": "red"}), ("needs 2 to 2", {**good, "at": [[1]]}), ("has to be an integer", {**good, "at": [[1.5, 1]]}), ("has to be one of", {"op": "spray"})):
            self.no(words, "draw_pixels", drawing="Fox", layer=1, frame=1, do=[good, op])
        self.no("no layer 2", "draw_pixels", drawing="Fox", layer=2, frame=1, do=[good])
        self.no("no frame 2", "draw_pixels", drawing="Fox", layer=1, frame=2, do=[good])
        self.assertEqual(Path(x["path"]).read_bytes(), was)
        self.assertFalse(self.store.copies(x["id"]))

    def test_nothing_new_writes_nothing(self):
        i = self.new()
        self.assertIn("nothing was written", self.draw({"op": "pixels", "at": [[1, 1]], "colour": "0"})["text"])
        self.assertEqual(self.store.copies(i), [])

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_the_same_pixels_as_the_editor(self):
        r = random.Random(5)
        shapes = [[r.choice(("line", "rect", "ellipse")), *(r.randint(-6, 45) for _ in range(4)), r.choice((None, 2))] for _ in range(300)] + [["ellipse", 0, 0, w, h, 2] for w in range(9) for h in range(9)]
        js = f"""import {{ Shape }} from {json.dumps((CODE / 'easeldraw/page/strokes.js').as_uri())}; import {{ Editor, newState, readArea }} from {json.dumps((CODE / 'easeldraw/page/model.js').as_uri())};
            const out = []; for (const [kind, x0, y0, x1, y1, fill] of {json.dumps(shapes)}) {{
              const ed = new Editor({{ state: newState(40, 36, {{ colours: [[9, 9, 9], [8, 8, 8]] }}), settings: {{ mirror: {{ on: 'off', x: 39, y: 35 }}, grid: {{ show: false, size: 16 }} }}, info: {{ id: 'a'.repeat(32), extra: {{}} }} }});
              new Shape(ed, x0, y0, {{ kind, colour: 1, fill: kind === 'line' ? null : fill }}).to(x1, y1).end(); out.push([...readArea(ed.state, 0, 0, 0, 0, 40, 36)]); }}
            process.stdout.write(JSON.stringify(out));"""
        r = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
        self.assertEqual(r.returncode, 0, r.stderr[-800:])
        for s, want in zip(shapes, json.loads(r.stdout), strict=True):
            put = worker.Put(np.zeros((36, 40), np.int64), False)
            put.do({"op": s[0], "from": s[1:3], "to": s[3:5], "colour": "1", **({"inside": "2"} if s[5] and s[0] != "line" else {})}, int)
            np.testing.assert_array_equal(put.now, np.reshape(want, (36, 40)), str(s))


class Palette(Case):
    def change(self, *do):
        return self.use("draw_palette", drawing="Fox", do=list(do))

    def test_each_kind(self):
        self.new(frames=2)
        for f in (1, 2):
            self.draw({"op": "rect", "from": [0, 0], "to": [3, 3], "inside": "1"}, frame=f)
        self.change({"op": "add", "colours": ["#111111", "#aa0000"]}, {"op": "change", "number": 2, "colour": "#00bb01"}, {"op": "order", "numbers": [4, 3, 2, 1]}, {"op": "replace", "from": "1", "to": "#222222", "frames": [2]})
        d = self.read()
        self.assertEqual((d.palette, d.colours[2], d.colours[4], d.colours[5]), ([0, 4, 3, 2, 1], [0, 187, 1, 255], [17, 17, 17, 255], [34, 34, 34, 255]))
        self.assertEqual((self.cel()[0, 0], self.cel(frame=1)[0, 0]), (1, 5))
        self.assertIn("3 5", self.use("draw_palette", drawing="Fox", do=[{"op": "ramp", "numbers": [5, 3]}])["text"])
        self.change({"op": "ramp", "numbers": [4, 2], "steps": 3})
        d = self.read()
        want = [[int(17 + (v - 17) * k / 4 + .5) for v in (0, 187, 1)] + [255] for k in (1, 2, 3)]
        self.assertEqual((d.colours[6:], d.ramps[-1], d.palette[-3:]), (want, [4, 6, 7, 8, 2], [6, 7, 8]))

    def test_refusals(self):
        self.new()
        for words, op in (("no colour 9", {"op": "change", "number": 9, "colour": "#000000"}), ("fully transparent", {"op": "change", "number": 1, "colour": "#00000000"}), ("numbers 1 2 3", {"op": "order", "numbers": [1, 2]}),
                          ("twice", {"op": "order", "numbers": [1, 2, 2]}), ("can't be replaced", {"op": "replace", "from": "0", "to": "1"}), ("no frame 2", {"op": "replace", "from": "1", "to": "2", "frames": [2]}),
                          ("2 to 64 different", {"op": "ramp", "numbers": [1]}), ("some alpha", {"op": "add", "colours": ["#00000000"]}), ("has to be from 1", {"op": "change", "number": 0, "colour": "#000000"}),
                          ("has no colour #123456", {"op": "replace", "from": "#123456", "to": "1"})):
            self.no(words, "draw_palette", drawing="Fox", do=[op])
        self.assertEqual(len(self.read().colours), 4)


class Frames(Case):
    def change(self, *do, v="Fox"):
        return self.use("draw_frames", drawing=v, do=list(do))

    def test_each_kind(self):
        self.new(frames=3)
        for f in (1, 2, 3):
            self.draw({"op": "pixels", "at": [[f, 0]], "colour": str(f)}, frame=f)
        self.change({"op": "tag", "name": "walk", "from": 1, "to": 2, "play": "pingpong"}, {"op": "add", "after": 1, "copy": True}, {"op": "add", "after": 0}, {"op": "duration", "ms": 120, "frames": [1]},
                    {"op": "layer_add", "name": "Ink"}, {"op": "layer_duplicate", "layer": 1}, {"op": "layer_move", "layer": 3, "to": 1}, {"op": "layer_set", "layer": 1, "show": False}, {"op": "tag", "name": "walk", "colour": 5})
        d = self.read()
        self.assertEqual([la["name"] for la in d.layers], ["Ink", "Layer 1", "Layer 1 copy"])
        self.assertEqual(([la["show"] for la in d.layers], [f["ms"] for f in d.frames]), ([False, True, True], [120, 80, 80, 80, 90]))
        self.assertEqual(d.tags, [{"name": "walk", "from": 1, "to": 3, "play": "pingpong", "colour": 5}])
        self.assertEqual([[int(self.doc.cel(d, k, f).max()) for f in range(5)] for k in range(3)], [[0] * 5, [0, 1, 1, 2, 3], [0, 1, 1, 2, 3]])
        self.change({"op": "remove", "frames": [1, 2]}, {"op": "move", "frames": [3], "before": 1}, {"op": "layer_remove", "layer": 3}, {"op": "duration", "per_second": 12}, {"op": "untag", "name": "walk"})
        d = self.read()
        self.assertEqual(([int(self.doc.cel(d, 1, f).max()) for f in range(3)], [f["ms"] for f in d.frames], d.tags, len(d.layers)), ([3, 1, 2], [80, 80, 90], [], 2))

    def test_refusals(self):
        self.new(frames=2)
        for words, op in (("at least one frame", {"op": "remove", "frames": [1, 2]}), ("no frame 3", {"op": "duplicate", "frames": [3]}), ("no frame 3", {"op": "add", "after": 3}), ("before the beginning", {"op": "add", "after": 0, "copy": True}),
                          ("at most 3", {"op": "move", "frames": [1], "before": 4}), ("steps of 10", {"op": "duration", "ms": 15}), ("either ms or", {"op": "duration"}), ("either ms or", {"op": "duration", "ms": 20, "per_second": 3}),
                          ("no tag “x” yet", {"op": "tag", "name": "x"}), ("ends before", {"op": "tag", "name": "x", "from": 2, "to": 1}), ("no tag “x”", {"op": "untag", "name": "x"}), ("needs a name", {"op": "tag", "name": " ", "from": 1, "to": 1}),
                          ("at least one layer", {"op": "layer_remove", "layer": 1}), ("no layer 2", {"op": "layer_move", "layer": 1, "to": 2}), ("no layer 2", {"op": "layer_add", "above": 2}), ("needs name, show", {"op": "layer_set", "layer": 1})):
            self.no(words, "draw_frames", drawing="Fox", do=[op])
        self.no("would overlap", "draw_frames", drawing="Fox", do=[{"op": "tag", "name": "a", "from": 1, "to": 2}, {"op": "tag", "name": "b", "from": 2, "to": 2}])
        self.no("up to 32 layers", "draw_frames", drawing="Fox", do=[{"op": "layer_add"}] * 32)
        self.assertEqual(self.store.copies(self.read().id), [])

    def test_too_many_frames(self):
        self.new(frames=240)
        self.no("up to 240 frames", "draw_frames", drawing="Fox", do=[{"op": "duplicate", "frames": [1]}])

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_the_same_order_and_tags_as_the_editor(self):
        r, cases = random.Random(9), []
        for _ in range(400):
            n, tags, at = r.randint(2, 9), [], 0
            while at < n and r.random() < .7:
                a = r.randint(at, n - 1)
                b = r.randint(a, n - 1)
                tags.append([a, b])
                at = b + 1
            cases.append([n, tags, r.choice(("move", "remove", "duplicate", "add")), r.sample(range(n), r.randint(1, n)), r.randint(0, n)])
        js = f"""import * as m from {json.dumps((CODE / 'easeldraw/page/model.js').as_uri())}; const out = [];
            for (const [n, tags, op, c, to] of {json.dumps(cases)}) {{ let s = m.newState(4, 4, {{ frames: n }}); tags.forEach(([from, t], i) => s = m.addTag(s, {{ name: 't' + i, from, to: t }}));
              try {{ s = op === 'move' ? m.moveFrames(s, c, to) : op === 'remove' ? m.removeFrames(s, c) : op === 'duplicate' ? m.duplicateFrames(s, c) : m.addFrame(s, c[0], true);
                out.push([s.frames.map(f => [f.id, f.ms]), s.tags.map(t => [t.name, t.from, t.to])]); }} catch (e) {{ out.push(null); }} }}
            process.stdout.write(JSON.stringify(out));"""
        r = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True, timeout=60, creationflags=0x08000000)
        self.assertEqual(r.returncode, 0, r.stderr[-800:])
        refused = 0
        for (n, tags, op, c, to), want in zip(cases, json.loads(r.stdout), strict=True):
            d = self.doc.new_drawing(4, 4, (), n)
            d.tags = [{"name": f"t{i}", "colour": 0, "play": "forward", "from": a, "to": b} for i, (a, b) in enumerate(tags)]
            x = {"op": op, "frames": [f + 1 for f in c], "before": to + 1, "after": c[0] + 1, "copy": True}
            try:
                worker.Row(self.doc, d).do(x)
                got = [[[f["id"], f["ms"]] for f in d.frames], [[t["name"], t["from"], t["to"]] for t in d.tags]]
            except worker.Bad:
                got, refused = None, refused + 1
            self.assertEqual(got, want, (n, tags, op, c, to))
        self.assertGreater(refused, 5)


class Owner(Case):
    'Details left out.'

    def refused(self, words):
        before = look(self.easel, all_=True)
        for t, a in CHANGES.items():
            self.no(words, t, drawing="Fox", **a)
        self.assertEqual(look(self.easel, all_=True), before)
        self.assertIn(words, self.use("draw_open", drawing="Fox")["text"])

    def test_unsaved_changes(self):
        self.new()
        state = self.owner(self.read(), False)
        os.utime(state, (1e9, 1e9))
        self.refused("It has changes that are not saved yet")
        self.use("draw_new", name="Fox copy", copy_of={"drawing": "Fox"})
        self.assertIn("they are not in this", self.use("draw_export", drawing="Fox", kind="png")["text"])

    def test_changed_a_moment_ago(self):
        self.new()
        state = self.owner(self.read(), True)
        self.refused("It was changed a moment ago")
        os.utime(state, (time.time() - 11,) * 2)
        for t, a in CHANGES.items():
            self.use(t, drawing="Fox", **a)

    def test_saved_by_the_owner_a_moment_ago(self):
        self.new()
        d, p = self.read(), self.desk.find("Fox")["path"]
        self.store.clock = lambda: time.time() + 3
        self.store.save(d, p, replace=True)
        self.refused("It was changed a moment ago")
        self.older(by=11)
        self.draw({"op": "fill", "at": [[0, 0]], "colour": "1"})
        self.draw({"op": "fill", "at": [[0, 0]], "colour": "2"})         # its own change does not hold a tool up

    def test_every_write_keeps_the_one_before(self):
        i = self.new()
        for n in range(1, 4):
            was = Path(self.desk.find(i)["path"]).read_bytes()
            self.draw({"op": "pixels", "at": [[n, 0]], "colour": str(n)})
            have = self.store.copies(i)
            self.assertEqual(len(have), n)
            self.assertEqual((self.store.own / "copies" / i / have[0]["name"]).read_bytes(), was)
        note = self.read().extra["claude"]
        self.assertEqual(note, {"at": self.read().saved_at, "did": "Pixels"})

    def test_a_save_that_fails_leaves_the_file(self):
        self.new()
        was = Path(self.desk.find("Fox")["path"]).read_bytes()
        with mock.patch.object(type(self.store), "_keep_copy", side_effect=self.doc.Refused("disk", "full")):
            self.no("safety copy", "draw_pixels", drawing="Fox", **CHANGES["draw_pixels"])
        self.assertEqual(Path(self.desk.find("Fox")["path"]).read_bytes(), was)


class Export(Case):
    def drawn(self):
        self.new(frames=3)
        for f in (1, 2, 3):
            self.draw({"op": "rect", "from": [f, 2], "to": [f + 5, 9], "colour": "1", "inside": "2"}, frame=f)
        self.use("draw_frames", drawing="Fox", do=[{"op": "tag", "name": "hop", "from": 2, "to": 3}])

    def test_each_kind(self):
        self.drawn()
        want = self.doc.compose(self.read(), 1)
        r = self.use("draw_export", drawing="Fox", kind="png", frame=2, scale=2, to=str(self.p / "fox.png"))
        self.assertEqual((r["data"]["files"], r["images"]), ([(self.p / "fox.png").as_posix()],) * 2)
        np.testing.assert_array_equal(np.asarray(Image.open(self.p / "fox.png").convert("RGBA"))[::2, ::2], want)
        r = self.use("draw_export", drawing="Fox", kind="sheet", tag="hop", layout="row", to=str(self.p / "hop.png"))
        self.assertEqual([Path(f).name for f in r["data"]["files"]], ["hop.png", "hop.json"])
        self.assertEqual(json.loads((self.p / "hop.json").read_text())["frames"], 2)
        self.assertEqual(len(self.use("draw_export", drawing="Fox", kind="frames", to=str(self.p / "one.png"))["data"]["files"]), 3)
        self.assertEqual(sorted(p.name for p in self.p.glob("one*")), ["one_00.png", "one_01.png", "one_02.png"])
        for kind in ("gif", "webp"):
            with Image.open(self.use("draw_export", drawing="Fox", kind=kind, to=str(self.p / f"fox.{kind}"))["data"]["files"][0]) as im:
                self.assertEqual(im.n_frames, 3)
        for kind, n in (("sheet", 2), ("frames", 3), ("gif", 1)):           # without a place: together in Overarch's results
            files = [Path(f) for f in self.use("draw_export", drawing="Fox", kind=kind)["data"]["files"]]
            self.assertEqual((len(files), len({f.parent for f in files})), (n, 1))
            self.assertTrue(files[0].is_relative_to(self.top / "overarch/data/link/out"))

    def test_what_is_there_stays(self):
        self.drawn()
        (self.p / "a.json").write_text("mine")
        self.no("is there already", "draw_export", drawing="Fox", kind="sheet", to=str(self.p / "a.png"))
        self.assertEqual(sorted(p.name for p in self.p.iterdir()), ["a.json"])
        self.use("draw_export", drawing="Fox", kind="sheet", to=str(self.p / "a.png"), overwrite=True)
        self.assertEqual([p.read_text() for p in (self.top / "overarch/data/link/kept").iterdir()], ["mine"])
        for to in (self.easel / "output/hero/x.png", self.easel / "x.png", self.easel / "drawings/Fox/x.png"):
            self.no("Easel's own folder" if to.is_relative_to(self.easel) and self.allowed() else "outside the folders", "draw_export", drawing="Fox", kind="png", to=str(to))

    def test_all_of_an_export_or_none(self):
        """The second file can't be written: the first one goes again, and what it replaced is back."""
        self.drawn()
        write = folders.write

        def full(p, *a, **k):
            if str(p).endswith(".json"):
                raise folders.NotHere("the disk is full")
            return write(p, *a, **k)
        for old in (None, b"mine"):
            if old:
                (self.p / "a.png").write_bytes(old)
            with folders.listen() as call, mock.patch.object(folders, "write", full):
                self.no("the disk is full", "draw_export", drawing="Fox", kind="sheet", to=str(self.p / "a.png"), overwrite=True)
            self.assertEqual({p.name: p.read_bytes() for p in self.p.iterdir()}, {"a.png": old} if old else {})
            self.assertEqual([f["bytes"] for f in call.files()], [len(old)] if old else [])

    def test_a_place_as_git_bash_writes_it(self):
        self.drawn()
        to = f"/{self.p.drive[0].lower()}{self.p.as_posix()[2:]}/fox.png"
        self.assertEqual(self.use("draw_export", drawing="Fox", kind="png", to=to)["data"]["files"], [(self.p / "fox.png").as_posix()])
        self.assertEqual(len(self.use("draw_export", drawing="Fox", kind="sheet", to=to.replace("fox", "sheet"))["data"]["files"]), 2)

    def test_single_frames_beside_a_picture_of_that_name(self):
        self.drawn()
        (self.p / "fox.png").write_text("mine")
        self.assertEqual(len(self.use("draw_export", drawing="Fox", kind="frames", to=str(self.p / "fox.png"))["data"]["files"]), 3)
        self.assertEqual((self.p / "fox.png").read_text(), "mine")

    def allowed(self):
        'Details left out.'
        folders.begin(self.top / "overarch", project=self.top, guarded=([], []))
        return True

    def test_refusals(self):
        self.drawn()
        self.no("no tag “run”. There are: hop", "draw_export", drawing="Fox", kind="gif", tag="run")
        self.no("takes no frame", "draw_export", drawing="Fox", kind="gif", frame=1)
        self.no("takes no tag", "draw_export", drawing="Fox", kind="png", tag="hop")
        self.no("no frame 4", "draw_export", drawing="Fox", kind="png", frame=4)
        self.no("has to end in .gif", "draw_export", drawing="Fox", kind="gif", to=str(self.p / "a.png"))
        self.no("scale can't be given", "draw_export", drawing="Fox", kind="review", scale=2)

    def test_review(self):
        self.drawn()
        self.animation("fox")                                               # somebody's animation that has nearly the same name
        mine = look(self.easel)
        r = self.use("draw_export", drawing="Fox", kind="review")
        self.assertEqual((r["data"]["folder"], r["data"]["before"]), ("draw-fox", None))
        self.assertIn("Nothing is approved", r["text"])
        self.draw({"op": "fill", "at": [[0, 0]], "colour": "3"})
        self.assertEqual(self.use("draw_export", drawing="Fox", kind="review")["data"]["before"], "prev1")
        self.assertIn("1 earlier round", TOOLS["draw_export"].now(self.app, {"kind": "review"}, {"data": r["data"]}))
        self.assertEqual(look(self.easel), mine)


class Real(Case):
    def test_the_real_child(self):
        with mock.patch.object(easel_draw, "run", run):
            i = self.new()
            self.draw({"op": "ellipse", "from": [1, 1], "to": [9, 9], "colour": "1"})
            self.no("Nothing was changed", "draw_pixels", drawing=i, layer=1, frame=1, do=[{"op": "fill"}])
            self.use("draw_export", drawing=i, kind="png")
        self.assertEqual([p.name for p in (self.easel / "tools/pipeline").rglob("__pycache__")], [])

    def test_an_older_easel(self):
        shutil.rmtree(self.easel / "tools/pipeline/easeldraw")
        for t, a in {**CHANGES, "draw_open": {}, "draw_new": {"name": "Fox", "width": 1, "height": 1}}.items():
            with self.assertRaises(Refused) as e:
                TOOLS[t].fn(self.app, {**({"drawing": "Fox"} if t in CHANGES else {}), **a}, None)
            self.assertEqual(str(e.exception), easel_draw.MISSING)


# ---- protection ----------------------------------------------------------------------------------------------------------
def look(root, all_=False):
    """{path: (size, time, SHA-256)} of every file and {path: None} of every folder outside drawing's own places; all_: of everything but the lock."""
    sent = root / ".pixelhub/draw/sent.json"
    own = [root / "drawings", root / ".pixelhub/draw"] + [root / "output" / n for n in (json.loads(sent.read_text()) if sent.is_file() else ())]
    out = {}
    for p in root.rglob("*"):
        if "__pycache__" in p.parts or (p.name in ("lock", "tmp") and p.parent == own[1] if all_ else p in own or any(o in p.parents for o in own)):
            continue
        st = p.stat()
        out[p.relative_to(root).as_posix()] = (st.st_size, st.st_mtime_ns, hashlib.sha256(p.read_bytes()).hexdigest()) if p.is_file() else None
    return out


def junction(at, to):
    subprocess.run(["cmd", "/c", "mklink", "/J", str(at), str(to)], check=True, capture_output=True, creationflags=0x08000000)


def faults(source, writes=()):
    """Ways to write in a source: [(line, what)]. writes: the calls that are allowed."""
    bad = {"open", "write", "write_text", "write_bytes", "write_path", "write_folder", "mkdir", "makedirs", "unlink", "remove", "rmdir", "rename", "replace", "move", "copy", "copyfile", "copytree", "copy2", "rmtree", "touch", "symlink_to",
           "hardlink_to", "tofile", "savez", "delete", "restore", "forget_unsaved", "finish_unsaved", "save_unsaved", "put_state", "put_tiles", "send", "place", "choose", "system", "Popen", "exec", "eval", "mkdtemp"}
    free = {"place", "self.now.copy", "cel.copy", "c.copy"}                # a position from 1, and numpy's own copy in memory
    out = []
    for n in ast.walk(ast.parse(source)):
        if isinstance(n, ast.Call):
            name = ast.unparse(n.func)
            if name.split(".")[-1] in bad and name not in free and name not in writes:
                out.append((n.lineno, name))
    return out


class Guide(Case):
    TEXT = re.search(r"(?ms)^## Drawing\b.*?(?=^## |\Z)", (LINK / "guides/easel.md").read_text("utf-8"))[0]

    def test_the_example_works(self):
        calls = re.findall(r"`(draw_\w+) (\{.*?\})`", self.TEXT.split("Example:")[1])
        self.assertEqual({n for n, _ in calls}, {"draw_new", "draw_pixels", "draw_frames", "draw_open", "draw_export"})
        said = []
        for n, a in calls:
            a = json.loads(a)
            if "to" in a:
                a["to"] = str(self.p / a["to"])
                Path(a["to"]).parent.mkdir(exist_ok=True)
            said.append(self.use(n, **a)["text"])
        d = self.read("Ball")
        self.assertEqual([(self.cel("Ball", 0, f) > 0).any(1).argmax() for f in range(3)], [7, 4, 1])
        self.assertEqual([t["play"] for t in d.tags], ["pingpong"])
        with Image.open(self.p / "done/ball.gif") as im:
            self.assertEqual(im.size, (128, 128))
            self.assertGreaterEqual(im.n_frames, 3)
        self.assertTrue(any((self.easel / "output").iterdir()))

    def test_only_names_that_there_are(self):
        named = set(re.findall(r"`([a-z][a-z0-9]*(?:_[a-z0-9]+)*)`", self.TEXT))
        known = set(TOOLS) | set(re.findall(r'"(\w+)"', json.dumps([t.schema for t in TOOLS.values()])))
        self.assertEqual(named - known, set())


class Protection(Case):
    def setUp(self):
        super().setUp()
        for n in ("hero-run", "mage-walk"):
            self.animation(n)
            self.easel.joinpath("output", n, "prev1").mkdir()
            self.easel.joinpath("output", n, "prev1", "old.gif").write_bytes(b"old")
        for n in ("source/hero.png", "layers/hero/arm.png", "parts/p.png", "prompts/p.md", "version.json", ".pixelhub/notes.json"):
            p = self.easel / n
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(n.encode())
        self.before = look(self.easel)

    def test_every_tool_leaves_the_rest_alone(self):
        self.new()
        self.use("draw_new", name="Hero", copy_of={"animation": "hero-run"})
        for v in ("Fox", "Hero"):
            self.draw({"op": "rect", "from": [0, 0], "to": [5, 5], "colour": "1", "inside": "2"}, v=v)
            self.use("draw_palette", drawing=v, do=[{"op": "add", "colours": ["#010203"]}, {"op": "replace", "from": "1", "to": "2"}])
            self.use("draw_frames", drawing=v, do=[{"op": "duplicate", "frames": [1]}, {"op": "layer_add"}, {"op": "remove", "frames": [1]}])
            self.use("draw_open", drawing=v)
            for kind in ("png", "frames", "sheet", "gif", "webp", "review", "review"):
                self.use("draw_export", drawing=v, kind=kind)
        self.assertEqual(look(self.easel), self.before)
        self.assertEqual(len(self.store.list()), 2)
        self.assertEqual(self.store.trash(), [])

    def test_names_that_are_paths(self):
        for name in ("../output/hero-run", "..\\output", "C:\\x", "a/b", "..", ".", "CON", "nul.txt", "x:y", " . "):
            with self.assertRaises(Refused, msg=name):
                self.use("draw_new", name=name, width=4, height=4)
        for folder in ("../source", "..", "OUTPUT/../hero-run", "hero-run/prev1", "C:\\Windows"):
            with self.assertRaises(Refused, msg=folder):
                self.use("draw_new", name="x", copy_of={"animation": folder})
        self.assertEqual(look(self.easel), self.before)
        self.assertEqual(self.store.list(), [])

    def test_a_link_for_a_folder(self):
        self.new()
        keep = self.top / "moved"
        os.rename(self.easel / "drawings", keep)
        junction(self.easel / "drawings", self.easel / "output/hero-run")
        for t, a in {**CHANGES, "draw_new": {"name": "Bat", "width": 4, "height": 4}}.items():
            with self.assertRaises(Refused, msg=t):
                self.use(t, **({"drawing": "Fox"} if t in CHANGES else {}), **a)
        os.rmdir(self.easel / "drawings")
        os.rename(keep, self.easel / "drawings")
        junction(self.easel / "drawings/Link", self.easel / "output/mage-walk")
        shutil.copy(self.desk.find("Fox")["path"], self.top / "Bat.easel")
        self.assertEqual([x["name"] for x in self.store.list()], ["Fox"])
        os.rmdir(self.easel / "drawings/Link")
        self.assertEqual(look(self.easel), self.before)

    def test_review_never_takes_another_folder(self):
        i = self.new()
        at = self.easel / "output/draw-fox"
        at.mkdir()
        (at / "made-by.json").write_text(json.dumps({"app": "easel-draw", "drawing": i}))      # forged: it is not in Easel's list
        before = look(self.easel)
        r = self.use("draw_export", drawing="Fox", kind="review")
        self.assertEqual(r["data"]["folder"], "draw-fox-2")
        self.assertEqual(look(self.easel), before)
        self.store._write_json(self.store.own / "sent.json", {"hero-run": i})
        with self.assertRaises(Refused):
            self.use("draw_export", drawing="Fox", kind="review")
        self.assertEqual({k: v for k, v in look(self.easel).items() if k in self.before}, {k: v for k, v in self.before.items() if not k.startswith("output/hero-run")})
        self.assertEqual(sorted(p.name for p in (self.easel / "output/hero-run").iterdir()), sorted({k.split("/")[2] for k in self.before if k.startswith("output/hero-run/")}))

    def test_the_sources_write_nowhere_else(self):
        front, back = ((LINK / "apps" / n).read_text(encoding="utf-8") for n in ("easel_draw.py", "easel_draw_worker.py"))
        may = {"folders.write", "folders.write_path", "folders.write_folder", "tempfile.mkdtemp", "shutil.rmtree"}
        self.assertEqual(faults(front, may), [])
        self.assertEqual(faults(back, {"sys.stdout.buffer.write", "was.replace"}), [])
        self.assertEqual(re.findall(r"self\.store\.(\w+)", back).count("save"), 1)
        self.assertEqual(len(re.findall(r"rmtree\(staging", front)), front.count("rmtree("))
        for planted in ("open('x', 'w')", "p.write_bytes(b'')", "os.replace(a, b)", "self.store.delete(p)", "self.store.choose(p)", "np.savez(p)"):
            self.assertTrue(faults(back + f"\n{planted}\n", {"sys.stdout.buffer.write"}), planted)


if __name__ == "__main__":
    unittest.main()
