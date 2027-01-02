"""The faults of `particles` and of the option `background` that came up with the effect tools. python tests/test_fx_mends.py"""
import json
import unittest
from types import SimpleNamespace

from fx_base import Fx, Image, disc, np, pics
from link import folders
from link.safe import Refused
from link.pics import worker
from link.tools import Tools
from w_particles import Emitter

ME = SimpleNamespace(id="overarch", name="Overarch")


def here(argv, cwd, seconds, feed, cancel=None, env=None, memory=None):
    return json.dumps(json.loads(json.dumps(worker.answer(json.loads(feed)), default=worker.plain)))


class Mends(Fx):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        pics.run = here

    def emitter(self, tex, **more):
        said = []
        return Emitter({"Lifetime": 1, "Speed": 0, **more}, "E", str(self.p / tex), said), said

    def test_background_is_a_colour_or_a_job(self):
        disc(64).save(self.p / "dot.png")
        tools = Tools.__new__(Tools)
        done = []
        t = next(t for t in pics.TOOLS if t.name == "particles")
        tools.own = lambda id: [t]
        tools._later = lambda app, tool, a: done.append(a) or {"later": True}
        a = {"effect": {"emitters": [{"texture": "dot.png", "Emit": 1, "Speed": 0}]}, "video": "none", "moments": [100], "width": 130, "height": 130}
        with folders.listen() as call:
            tools._do(ME, "particles", {**a, "background": "#ff0000"}, False, None)
        im = Image.open(call.files()[0]["path"]).convert("RGB")
        self.assertGreater((np.asarray(im) == (255, 0, 0)).all(axis=2).sum(), 5000)
        self.assertEqual(done, [])
        self.assertEqual(tools._do(ME, "particles", {**a, "background": True}, False, None), {"later": True})
        self.assertEqual(done, [a])
        with self.assertRaisesRegex(Refused, "true or false"):
            tools._do(ME, "particles", {**a, "background": 3}, False, None)
        said = t.listed()["inputSchema"]["properties"]["background"]
        self.assertEqual(said["type"], ["string", "boolean"])

    def test_a_sheet_that_does_not_divide_evenly_blends(self):
        Image.new("RGBA", (103, 103), (255, 255, 255, 255)).save(self.p / "odd.png")
        e, said = self.emitter("odd.png", FlipbookLayout="Custom", FlipbookSizeX=5, FlipbookSizeY=5, FlipbookBlendFrames=True, FlipbookMode="OneShot", Emit=1)
        self.assertEqual(len({f.size for f in e.levels[0]}), 1)
        self.assertIn("not documented", " ".join(said))
        r = self.go_pics(effect={"emitters": [{"texture": "odd.png", "Emit": 1, "Speed": 0, "FlipbookLayout": "Custom", "FlipbookSizeX": 5, "FlipbookSizeY": 5, "FlipbookBlendFrames": True, "FlipbookMode": "OneShot"}]},
                         video="none", moments=[150, 450], width=130, height=130)
        self.assertEqual(r["data"]["sides"][0]["most_live"], 1)

    def go_pics(self, **a):
        with folders.listen():
            return next(t for t in pics.TOOLS if t.name == "particles").fn(None, a, None)

    def test_a_stream_begins_after_one_gap(self):
        disc(64).save(self.p / "dot.png")
        e, _ = self.emitter("dot.png", Rate=10, EmitDuration=0.5, EmitDelay=0.2)
        np.testing.assert_allclose(e.births(0, 5), [0.3, 0.4, 0.5, 0.6, 0.7])


if __name__ == "__main__":
    unittest.main()
