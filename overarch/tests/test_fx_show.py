"""Effects simulated, drawn, counted, checked against the four rules and lined up with an attack. python tests/test_fx_show.py
PICS_KEEP=<folder> keeps the sheets there."""
import unittest
from pathlib import Path

import fx_base as B
from fx_base import Fx, Image, disc, np, puff
import f_effect
import f_sim
from link.safe import Refused


def flipbook(n=128, by=4, colour=(255, 200, 90)):
    big = Image.new("RGBA", (n * by, n * by), (0, 0, 0, 0))
    for i in range(by * by):
        r = n - round(abs(i - by * by / 2) * 2 * 0.8 * n / (by * by))
        big.paste(disc(max(r, 8), colour), (i % by * n + (n - max(r, 8)) // 2, i // by * n + (n - max(r, 8)) // 2))
    return big


class Show(Fx):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        disc().save(cls.p / "tex/111.png")
        flipbook().save(cls.p / "tex/222.png")
        disc(64, (255, 160, 60)).save(cls.p / "tex/333.png")

    def fx(self, nodes, seconds=2.0, seed=1, **more):
        f = f_effect.load(str(self.p / self.put("sim.json", B.effect(nodes))))
        e = f_sim.Effect(f["nodes"], f_sim.Pictures([], [], []), [], 0)
        e.begin(seconds, False, seed, **more)
        return e

    # ---- the simulation ----
    def test_numbers_measured_in_studio(self):
        e = self.fx(puff("one", (1, 2, 3), Size=1.5, Speed=[4, 4], SpreadAngle=[0, 0], EmissionDirection="Top"))
        s = e.emitters[0].now(0.5)
        self.assertAlmostEqual(float(s["wide"][0]), 3.0, 5)              # Size 1 is 2 studs wide
        np.testing.assert_allclose(s["p"][0], [1, 4, 3], atol=1e-6)      # 4 studs a second for half a second, up
        rate = self.fx(puff("stream", attributes={"EmitDuration": 1}, Rate=10)).emitters[0]
        np.testing.assert_allclose(rate.born, np.arange(1, 11) / 10)     # the first one comes after 1 / Rate

    def test_delay_burst_and_stream(self):
        e = self.fx(puff("both", attributes={"EmitDelay": 0.5, "EmitCount": 5, "EmitDuration": 0.5}, Rate=20, Lifetime=[0.25, 0.25])).emitters[0]
        alive = [0 if (s := e.now(t)) is None else len(s["p"]) for t in (0.4, 0.51, 0.99, 1.3)]
        self.assertEqual((alive[0], alive[1], alive[3], e.n), (0, 5, 0, 15))
        self.assertAlmostEqual(e.ends(), 1.25)

    def test_quality_and_phone(self):
        nodes = puff("stream", attributes={"EmitDuration": 1, "EmitCount": 7}, Rate=200)
        for more, n in (({}, 207), ({"quality": 0.3}, 67), ({"phone": True}, 107), ({"quality": 0.3, "phone": True}, 67)):
            self.assertEqual(self.fx(nodes, **more).emitters[0].n, n, more)

    def test_same_seed_same_effect(self):
        nodes = puff("many", attributes={"EmitCount": 50}, Speed=[1, 9], SpreadAngle=[180, 180])
        a, b, c = (self.fx(nodes, seed=s).emitters[0].now(0.5)["p"] for s in (1, 1, 2))
        self.assertTrue((a == b).all())
        self.assertFalse((a == c).all())

    # ---- the sheet ----
    def test_sheet(self):
        r = self.go("effect_sheet", file=self.put("fx.json", B.effect()), texture_folders=["tex"], sides=["front", "45 20"], looks=["day", "night", "low"], count=4, to="sheet.png", video="gif", height=2)
        self.assertEqual([Path(f).suffix for f in r["data"]["files"]], [".png", ".gif"])
        rows = r["data"]["rows"]
        self.assertEqual([(x["side"], x["look"]) for x in rows], [("front", "day"), ("45° / 20°", "day"), ("front", "night"), ("front", "low")])
        self.assertTrue(all(max(m["covers"] for m in x["moments"]) > 0.5 for x in rows))
        self.assertLessEqual(max(m["live"] for m in rows[3]["moments"]), max(m["live"] for m in rows[0]["moments"]))
        self.assertEqual(len(r["data"]["pictures"]), 3)
        for word in ("Not like Roblox", "no formula", "one user"):
            self.assertIn(word, r["text"])
        with Image.open(self.p / "sheet.gif") as g:
            self.assertGreater(g.n_frames, 10)

    def test_a_screenshot_behind_it(self):
        Image.new("RGB", (640, 360), (20, 90, 200)).save(self.p / "shot.png")
        self.go("effect_sheet", file=self.put("fx.json", B.effect()), texture_folders=["tex"], sides=["front"], count=3, screenshot="shot.png", to="on.png")
        with Image.open(self.p / "on.png") as im:
            blue = (np.abs(np.asarray(im.convert("RGB")).astype(int) - (20, 90, 200)).max(axis=2) < 4).mean()
        self.assertGreater(blue, 0.15)

    def test_what_is_missing_is_said(self):
        r = self.go("effect_sheet", file=self.put("fx.json", B.effect()), sides=["front"], count=2)
        self.assertIn("No picture on the disk for", r["text"])
        self.assertIn("texture_folders", r["text"])
        self.assertEqual(r["data"]["stand_ins"], ["Smoke puffs", "Sparks", "Ray"])
        self.assertRegex(r["text"], "Tail has no Texture: drawn as a plain band")

    def test_several_effects_in_one_file(self):
        f = self.put("two.json", B.effect(puff("left") + puff("right")))
        self.assertRegex(self.go("effect_cost", file=f)["text"], "2 things side by side.*at left, at right")
        self.assertNotIn("side by side", self.go("effect_cost", file=f, only="left")["text"])

    def test_refusals(self):
        f = self.put("off.json", B.effect(puff("asleep", attributes={})))
        for tool in ("effect_sheet", "effect_cost", "effect_check"):
            with self.assertRaisesRegex(Refused, "ever switches on"):
                self.go(tool, file=f)
        with self.assertRaisesRegex(Refused, "no side"):
            self.go("effect_sheet", file=f, sides=["left"])
        with self.assertRaisesRegex(Refused, "It has: asleep"):
            self.go("effect_cost", file=f, only="Nothing")

    # ---- cost ----
    def test_cost(self):
        n = puff("steady cloud", attributes={"EmitDuration": 2}, Rate=200, Lifetime=[1, 1], Size=2, Texture="rbxassetid://111")
        r = self.go("effect_cost", file=self.put("c.json", B.effect(n)), texture_folders=["tex"], copies=2)
        d = r["data"]
        self.assertAlmostEqual(d["peak"]["computer"], 400, delta=8)
        self.assertAlmostEqual(d["peak"]["phone"], 200, delta=4)
        self.assertEqual(d["textures"]["bytes_raw"], round(128 * 128 * 4 * 4 / 3))
        self.assertGreater(d["overdraw"]["layers_most"], 50)
        self.assertIn("100 particles a second", r["text"])
        self.assertIn("No frame rate can be told", r["text"])
        far = self.go("effect_cost", file="c.json", texture_folders=["tex"], copies=2, distance=100)["data"]["overdraw"]["screens"]
        self.assertAlmostEqual(d["overdraw"]["screens"] / far, 16, delta=4)      # four times as far, a sixteenth of the pixels

    # ---- the four rules ----
    def rules(self, nodes, **a):
        r = self.go("effect_check", file=self.put("r.json", B.effect(nodes)), texture_folders=["tex"], **a)
        return {x["rule"]: x for x in r["data"]["rules"]}, r["text"]

    def test_standing_still(self):
        bad = puff("frozen card", Size=1, Transparency=[[0, 0, 0], [1, 1, 0]], Texture="rbxassetid://111")
        good = puff("growing", Size=[[0, 0.2, 0], [1, 2, 0]], Transparency=[[0, 0, 0], [1, 1, 0]], Texture="rbxassetid://111")
        turning = puff("turning", RotSpeed=[90, 90], Transparency=[[0, 0, 0], [1, 1, 0]], Texture="rbxassetid://111")
        r, text = self.rules(bad + good + turning)
        self.assertEqual(r["still"]["state"], "fault")
        self.assertIn("frozen card", str(r["still"]["faults"]))
        self.assertEqual(set(r["still"]["fine"]), {"growing", "turning"})
        self.assertGreater(r["still"]["longest_still_ms"]["frozen card"], 800)
        self.assertEqual(self.rules(good + turning)[0]["still"]["state"], "fine")

    def test_a_flat_card(self):
        card = puff("card", Size=[[0, 1, 0], [1, 2, 0]], Texture="rbxassetid://111")
        self.assertEqual(self.rules(card)[0]["flat"]["state"], "fault")
        many = []
        for i in range(14):
            a = i * 2.4
            many += puff(f"piece {i}", (2.5 * np.cos(a), i * 0.25, 1.2 * np.sin(a) * (i % 3)), Size=[[0, 0.3, 0], [1, 0.8, 0]], Speed=[0.5, 1], Texture="rbxassetid://111")
        self.assertEqual(self.rules(many)[0]["flat"]["state"], "fine")

    def test_sudden_shapes(self):
        base = puff("first", Size=[[0, 0, 0], [1, 2, 0]], Transparency=[[0, 0, 0], [1, 1, 0]], Texture="rbxassetid://111")
        pop = puff("late pop", attributes={"EmitCount": 1, "EmitDelay": 0.5}, Size=[[0, 1.5, 0], [1, 2, 0]], Transparency=[[0, 0, 0], [1, 1, 0]], Texture="rbxassetid://111")
        cut = puff("cut off", Size=[[0, 0, 0], [1, 2, 0]], Transparency=0, Texture="rbxassetid://111")
        book = puff("book", Size=[[0, 1, 0], [1, 1.5, 0]], FlipbookLayout="Grid4x4", FlipbookMode="OneShot", Texture="rbxassetid://222")
        r, text = self.rules(base + pop + cut + book)
        said = str(r["sudden"]["faults"])
        self.assertEqual(r["sudden"]["state"], "fault")
        self.assertRegex(said, "late pop.*pops in at 100 %")
        self.assertRegex(said, "cut off.*cut off hard")
        self.assertEqual(set(r["sudden"]["fine"]), {"first", "book"})

    def smoke(self, spots, name="smoke", **more):
        out = []
        for i, p in enumerate(spots):
            out += puff(f"{name} {i}", p, Size=[[0, 0.5, 0], [1, 1.2, 0]], Texture="rbxassetid://111", Acceleration=[0, 1, 0], Transparency=[[0, 0.2, 0], [1, 1, 0]], **more)
        return out

    def test_smoke_and_the_target(self):
        hole, _ = self.rules(self.smoke([(x, y, z) for x in (-3, 3) for y in (0, 1.5, 3) for z in (-3, 3)]), height=1)
        self.assertRegex(str(hole["smoke"]["faults"]), "leaves a hole where the target stands")
        over, _ = self.rules(self.smoke([(x, y, z) for x in (-1.5, 0, 1.5) for y in (0, 2, 3.5) for z in (-1.5, 1.5)]), height=1)
        self.assertEqual(over["smoke"]["state"], "fine", over["smoke"])
        away, text = self.rules(self.smoke([(x, 5, 0) for x in (-1, 0, 1)]), height=2)
        self.assertRegex(str(away["smoke"]["faults"]), "never comes nearer to the ground than")
        side, _ = self.rules(self.smoke([(0, 0, 0), (1, 1, 0)], Speed=[3, 3], SpreadAngle=[0, 0], EmissionDirection="Right"), height=1)
        self.assertRegex(str(side["smoke"]["faults"]), "sideways")

    def test_cannot_tell(self):
        r, text = self.rules(puff("thing", Size=[[0, 0, 0], [1, 1, 0]], Transparency=[[0, 0, 0], [1, 1, 0]], Texture="rbxassetid://111"))
        self.assertEqual(r["smoke"]["state"], "can't tell")
        self.assertIn("Smoke doesn't avoid the ground or the target: can't tell", text)
        r, text = self.rules(self.smoke([(0, 0, 0)]))
        self.assertRegex(str(r["smoke"]["cannot_tell"]), "does not say how high")

    # ---- lining up ----
    def test_align(self):
        n = puff("muzzle flash", attributes={"EmitCount": 1, "EmitDelay": 0.05}, Lifetime=[0.2, 0.2], Texture="rbxassetid://111") + puff("impact", attributes={"EmitCount": 1, "EmitDelay": 0.2}, Lifetime=[0.3, 0.3], Texture="rbxassetid://111")
        f = self.put("a.json", B.effect(n))
        r = self.go("effect_align", file=f, hit={"frame": 30}, muzzle={"ms": 100}, fps=60)
        got = {c["to"]: c for c in r["data"]["cues"]}
        self.assertAlmostEqual(got["muzzle"]["is_ms"], 50, delta=9)
        self.assertAlmostEqual(got["hit"]["is_ms"], 200, delta=9)
        self.assertRegex(r["text"], "Hit at 500 ms: .*too early")
        self.assertEqual(r["data"]["files"], [])
        dry = self.go("effect_align", file=f, hit={"frame": 30}, muzzle={"ms": 100}, to="b.json", dry_run=True)
        self.assertEqual((dry["data"]["files"], (self.p / "b.json").exists()), ([], False))
        self.go("effect_align", file=f, hit={"frame": 30}, muzzle={"ms": 100}, to="b.json")
        new = {x["name"]: x["attributes"] for x in f_effect.load(str(self.p / "b.json"))["nodes"]}
        self.assertAlmostEqual(new["impact"]["EmitDelay"], 0.5, delta=0.009)
        self.assertAlmostEqual(new["muzzle flash"]["EmitDelay"], 0.1, delta=0.009)
        again = self.go("effect_align", file="b.json", hit={"frame": 30}, muzzle={"ms": 100})
        self.assertNotRegex(again["text"], "too early|too late")
        self.assertIn("on time", again["text"])

    def test_align_too_late(self):
        f = self.put("late.json", B.effect(puff("impact", Texture="rbxassetid://111")))
        r = self.go("effect_align", file=f, hit={"ms": 100}, starts_milliseconds=300)
        self.assertRegex(r["text"], "200 ms.*too late")
        self.assertRegex(r["text"], "start")       # a delay can't go below 0: the effect has to start earlier


if __name__ == "__main__":
    unittest.main()
