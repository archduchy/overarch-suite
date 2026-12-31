"""Fixed cameras and scripted matches, in a throwaway Overarch with made-up games and made pictures. No Studio: the Luau runs under
Lune with stand-ins (places_match_standin.luau beside this file)."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import test_app_marquee_copies as kept  # noqa: E402
from link import pics  # noqa: E402
from link.apps import marquee_views as V  # noqa: E402

LOBBY, MAP, lune = kept.LOBBY, kept.MAP, kept.lune


WORLD = '''import sys, json
sys.path.insert(0, sys.argv[1])
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
for p in json.load(sys.stdin):
    w, h = p["size"]
    r = np.random.default_rng(p["world"])
    im = Image.fromarray(r.integers(20, 200, (9, 16, 3), dtype=np.uint8)).resize((w, h), Image.BICUBIC)
    if p.get("built"):
        ImageDraw.Draw(im).rectangle((w * .2, h * .2, w * .3, h * .4), fill=(250, 40, 40))
    if p.get("code"):
        k = .48 * h / 480
        x0, y0 = w / 2 - 240 * k, h / 2 + .43 * h - 45 * k
        d = ImageDraw.Draw(im)
        d.rectangle((x0, y0, x0 + 480 * k, y0 + 90 * k), fill=(0, 0, 0))
        for i, c in enumerate(p["code"]):
            if c == "1":
                x, y = x0 + (30 + i % 14 * 30) * k, y0 + (15 + i // 14 * 30) * k
                d.rectangle((x, y, x + 30 * k, y + 30 * k), fill=(255, 255, 255))
    a = np.asarray(im, dtype=float) * p.get("dim", 1)
    Image.fromarray(a.clip(0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(p.get("blur", 0))).save(p["to"], quality=p.get("quality", 85))
'''


class Views(kept.Kept):
    CAMS = [{"name": "gate", "at": [0, 20, 0], "look": [50, 10, 0]}, {"name": "market", "at": [100, 20, 0], "look": [150, 10, 40]}, {"name": "tower", "at": [0, 90, 0], "look": [5, 0, 0], "fov": 40}]

    def draw(self, pictures):
        exe, libs = pics._exe(self.app)
        s = self.t / "world.py"
        s.write_text(WORLD, "utf-8")
        rows = [{"size": [800, 450], **p, "to": str(self.root / "work" / p["to"])} for p in pictures]
        subprocess.run([exe, "-I", "-B", str(s), libs], input=json.dumps(rows).encode(), check=True, timeout=100, creationflags=0x08000000)
        self.before = self.tree()
        return [r["to"] for r in rows]

    def begin(self, version, **a):
        r = self.run_("view_shoot", place=MAP, who="ann", version=version, **a)
        book = json.loads((self.over / "data/link/views" / MAP / "views.json").read_text("utf-8"))
        s = book["sets"][-1]
        return f"#{s['n']}", {int(n): V.code(int(n), s["nonce"], int(MAP)) for n in s["cameras"]}, r

    def take(self, which, files, **a):
        return self.run_("view_take", place=MAP, set=which, pictures=[{"camera": str(n), "path": f} for n, f in files], **a)

    def setUp(self):
        super().setUp()
        self.run_("view_camera", place=MAP, who="ann", cameras=self.CAMS)

    def test_good_set_and_pairs(self):
        which, code, r = self.begin(1)
        self.assertIn('"look_at_position": [50, 10, 0]', Path(r["data"]["steps"]).read_text("utf-8"))
        f = self.draw([{"world": n, "code": code[n], "to": f"a{n}.jpg", "dim": 0.5} for n in (1, 2, 3)])
        r = self.take(which, zip((1, 2, 3), f))
        self.assertIn("3 of 3 pictures are kept, 3 proven", r["text"])
        self.assertIn("complete", r["text"])
        which, code, _ = self.begin(2)
        f = self.draw([{"world": n, "code": code[n], "to": f"b{n}.jpg", "dim": 0.5, "built": n == 2} for n in (1, 2, 3)])
        self.take(which, zip((1, 2, 3), f))
        r = self.run_("view_compare", place=MAP)
        self.assertGreater(r["data"]["changed"]["2"], 1.5)
        self.assertLess(max(r["data"]["changed"]["1"], r["data"]["changed"]["3"]), 0.2)  # the code itself is not a change
        self.assertIn("camera 2 market", r["text"].splitlines()[1])
        self.assertTrue(all(Path(p).is_file() for p in r["images"]))

    def test_one_view_behind(self):
        which, code, _ = self.begin(1)
        f = self.draw([{"world": 9, "to": "x1.jpg"}, {"world": 1, "code": code[1], "to": "x2.jpg"}, {"world": 2, "code": code[2], "to": "x3.jpg"}])
        r = self.take(which, zip((1, 2, 3), f))
        self.assertEqual((r["data"]["kept"], r["data"]["missing"], r["data"]["lagged"]), ([1, 2], [3], 2))
        self.assertIn("LAGS: it shows camera 1 gate", r["text"])
        self.assertIn("one behind", r["text"])
        r = self.run_("view_shoot", place=MAP, who="ann", again=which)
        self.assertEqual(r["data"]["cameras"], [3])

    def test_old_set_same_and_black(self):
        old, code, _ = self.begin(1)
        f = self.draw([{"world": 1, "code": code[1], "to": "o.jpg"}])
        which, code, _ = self.begin(2)
        self.assertIn("another set", self.take(which, [(1, f[0])])["text"])
        g = self.draw([{"world": 5, "to": "s1.jpg"}, {"world": 5, "to": "s2.jpg"}, {"world": 5, "dim": 0, "to": "s3.jpg"}])
        r = self.take(which, zip((1, 2, 3), g))
        self.assertEqual(r["data"]["kept"], [])
        for s in ("nothing proves", "the view did not change", "black or one colour"):
            self.assertIn(s, r["text"])

    def test_without_code_by_neighbours(self):
        which, code, _ = self.begin(1)
        self.take(which, zip((1, 2, 3), self.draw([{"world": n, "code": code[n], "to": f"n{n}.jpg"} for n in (1, 2, 3)])))
        which, _, _ = self.begin(2)
        r = self.take(which, zip((1, 2, 3), self.draw([{"world": 1, "built": True, "to": "m1.jpg"}, {"world": 1, "dim": 0.9, "to": "m2.jpg"}, {"world": 77, "to": "m3.jpg"}])))
        self.assertEqual(r["data"]["kept"], [1])
        self.assertIn("looks like camera 1 gate. Take it again", r["text"])
        r = self.take(which, zip((3,), self.draw([{"world": 77, "to": "m4.jpg"}])), unproven=True)
        self.assertEqual(r["data"]["kept"], [3])
        self.assertIn("1 not proven", self.run_("view_list", place=MAP)["text"])

    def test_every_grade_and_size(self):
        """All codes are read or not read, never read wrong."""
        which, code, _ = self.begin(1)
        rows = [{"world": n, "code": code[n], "to": f"g{i}.jpg", "size": size, "dim": dim, "quality": q, "blur": size[1] * b}
                for i, (n, size, dim, q, b) in enumerate((n, s, d, q, b) for n in (1, 3) for s in ([562, 316], [1000, 700], [1280, 720]) for d in (1, 0.4) for q, b in ((90, 0), (60, 0.003)))]
        seen = V.look(self.app, [{"path": f} for f in self.draw(rows)], [], int(MAP), None)
        self.assertEqual([s["camera"] for s in seen], [1] * 12 + [3] * 12)

    def test_boards_lie_in_the_picture(self):
        """The Luau's boards, seen from their cameras: where the reader looks, the right way round, with the right cells."""
        for play in ("edit", "play"):
            _, code, r = self.begin(1, **{"in": play})
            for on in r["data"]["files"][:-1]:
                said = json.loads(lune("places_match_standin.luau", "codes", on, r["data"]["files"][-1]))
                self.assertTrue(said["gone"])
                self.assertFalse(said["archivable"])
                for b in said["boards"]:
                    n = int(b["name"][4:])
                    cam = self.CAMS[n - 1]
                    fov = cam.get("fov", 60) if play == "play" else 60
                    want = [(-0.24, -0.385), (-0.24, -0.475), (0.24, -0.385), (0.24, -0.475)]
                    for corner, (x, y) in zip(b["corners"], want):
                        got = project(cam, fov, corner)
                        self.assertAlmostEqual(got[0], x, delta=0.003)
                        self.assertAlmostEqual(got[1], y, delta=0.003)
                    cells = {(30 + i % 14 * 30, 15 + i // 14 * 30) for i, c in enumerate(code[n]) if c == "1"}
                    self.assertEqual({tuple(c) for c in b["cells"]}, cells)
                if play == "play":
                    self.assertEqual(said["held"][:3], self.CAMS[int(Path(on).stem[7:]) - 1]["at"])

    def test_cameras(self):
        self.no("view_camera", "straight down", place=MAP, who="a", cameras=[{"name": "top", "at": [0, 90, 0], "look": [0, 0, 0]}])
        r = self.run_("view_camera", place=MAP, who="a", cameras=[{"name": "gate", "at": [0, 21, 0], "look": [50, 10, 0]}])
        self.assertIn("camera 4 gate (instead of camera 1", r["text"])
        self.no("view_shoot", "no cameras yet", place=LOBBY, who="a")
        self.no("view_compare", "no set", place=MAP)


def project(cam, fov, p):
    """Where a point lies in the picture, in picture heights from the middle, right and up."""
    import math

    def norm(v):
        n = math.hypot(*v)
        return [x / n for x in v]

    def cross(a, b):
        return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    look = norm([b - a for a, b in zip(cam["at"], cam["look"])])
    right = norm(cross(look, [0, 1, 0]))
    up = cross(right, look)
    d = [a - b for a, b in zip(p, cam["at"])]
    far = sum(a * b for a, b in zip(d, look))
    k = 2 * math.tan(math.radians(fov / 2)) * far
    return [sum(a * b for a, b in zip(d, v)) / k for v in (right, up)]


PLAN = kept.PLAN


class Match(kept.Kept):
    def play(self, plan, name="m", **a):
        top = self.root / "work" / name
        r = self.run_("match_start", place=MAP, who="ann", to=str(top), **({"plan": plan} if isinstance(plan, dict) else {"name": plan}), **a)
        lune("places_match_standin.luau", "match", top, MAP)
        self.before = self.tree()
        return r["data"]["run"], sorted(str(p) for p in top.glob("answer-*.txt"))

    def test_good_match_twice(self):
        run, answers = self.play(PLAN, version=3)
        shots = Views.draw(self, [{"world": 1, "to": "p4.jpg"}, {"world": 1, "to": "p7.jpg"}])
        shots = [{"step": n, "path": p} for n, p in zip((4, 7), shots)]
        dry = self.run_("match_result", place=MAP, run=run, who="ann", answers=answers, pictures=shots, dry_run=True)
        self.assertIn("Nothing was noted", dry["text"])
        r = self.run_("match_result", place=MAP, run=run, who="ann", answers=answers, pictures=shots)
        self.assertEqual((r["data"]["result"], [c["state"] for c in r["data"]["checks"]]), ("works", ["ok"] * 4))
        self.assertIn("same as the one of step 4", r["text"])
        self.assertTrue(r["images"])
        noted = self.run_("playtests", game="tower")
        self.assertIn("match: Walk: WORKS", noted["text"])
        self.no("match_result", "noted already", place=MAP, run=run, who="ann", answers=answers)
        run, answers = self.play("walk", "m2", version=4)  # the same plan for the next save
        r = self.run_("match_result", place=MAP, run=run, who="ann", answers=answers)
        self.assertIn("middle 16 (last time 16)", r["text"])
        self.assertIn("No picture for step 4, 7", r["text"])
        self.assertEqual(len(self.run_("matches", place=MAP)["data"]["runs"]), 2)

    def test_what_goes_wrong_is_said(self):
        plan = {"name": "Bad", "steps": [{"do": "check", "value": "nothing.x"}, {"do": "check", "value": "1 + 1", "is": "near", "want": 3, "within": 0.5}, {"do": "run", "code": "warn('w') error('boom')"},
                                         {"do": "until", "when": "false", "seconds": 0.2}, {"do": "check", "value": "true", "side": "client"}]}
        run, answers = self.play(plan)
        r = self.run_("match_result", place=MAP, run=run, who="ann", answers=answers)
        self.assertEqual([c["state"] for c in r["data"]["checks"]], ["error", "failed", "error", "failed", "ok"])
        self.assertEqual(r["data"]["result"], "partly")
        self.assertIn("boom", r["text"])
        self.assertIn("warning     1 times, server", r["text"])
        run, answers = self.play(plan, "again")
        r = self.run_("match_result", place=MAP, run=run, who="ann", answers=answers[:3], dry_run=True)
        self.assertIn("not reached", r["text"])
        self.assertIn("record of the", r["text"])
        cut = self.file("cut.txt", Path(answers[2]).read_text("utf-8")[:-20])
        self.no("match_result", place=MAP, run=run, who="ann", answers=[cut])
        self.no("match_result", "has no line of a match", place=MAP, run=run, who="ann", answers=[self.file("e.txt", "Error: attempt to index nil")])
        quoted = self.file("q.txt", json.dumps([{"type": "text", "text": Path(answers[2]).read_text("utf-8")}]))
        self.assertIn("1 of 5 checks" if "client" in Path(answers[2]).read_text() else "0 of 5 checks", self.run_("match_result", place=MAP, run=run, who="ann", answers=[quoted], dry_run=True)["text"])

    def test_plan_faults(self):
        self.no("match_start", "step 1 (wait) needs `seconds`", "checks nothing", place=MAP, who="a", plan={"name": "x", "steps": [{"do": "wait"}]})
        self.no("match_start", "needs a number", place=MAP, who="a", plan={"name": "x", "steps": [{"do": "check", "value": "1", "is": ">", "want_text": "a"}]})
        self.no("match_start", "is no key", place=MAP, who="a", plan={"name": "x", "steps": [{"do": "check", "value": "1"}, {"do": "keys", "keys": ["press the thing"]}]})
        self.no("match_start", "41 photos, at most 40", place=MAP, who="a", plan={"name": "x", "steps": [{"do": "check", "value": "1"}, *[{"do": "photo"}] * 41]})
        self.no("match_start", "No plan", place=MAP, who="a", name="nope")


if __name__ == "__main__":
    unittest.main()
