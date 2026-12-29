"""Line charts are drawn as smooth curves that still tell the truth: every point is hit and nothing overshoots."""
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

KIT = Path(__file__).resolve().parents[1] / "novelkit"


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class SmoothLines(unittest.TestCase):
    def curve(self, ys):
        page = (KIT / "bible_page.html").read_text(encoding="utf-8")
        fn = re.search(r"function smoothPath\(P\)\{.*?return d\}", page, re.S).group(0)
        js = fn + f";console.log(smoothPath({json.dumps([[i * 10, y] for i, y in enumerate(ys)])}))"
        return subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True).stdout.strip()

    def test_hits_every_point_and_never_overshoots(self):
        ys = [90, 80, 100, 100, 100, 70, 100, 100, 80, 70, 100, 40, 70, 80, 90, 40, 40, 90, 20, 80]
        parts = self.curve(ys).split("C")
        self.assertEqual(len(parts), len(ys))
        for i, part in enumerate(parts[1:]):
            _, y1, _, y2, x, y = map(float, part.split())
            self.assertEqual((x, y), ((i + 1) * 10, ys[i + 1]))
            lo, hi = sorted((ys[i], ys[i + 1]))
            for c in (y1, y2):  # a curve stays inside the box of its control points
                self.assertTrue(lo - 0.01 <= c <= hi + 0.01, (i, c, lo, hi))

    def test_short_lines(self):
        self.assertEqual(self.curve([]), "")
        self.assertEqual(self.curve([5]), "M0.00 5.00")
        self.assertEqual(self.curve([5, 7]), "M0.00 5.00L10.00 7.00")

    def test_no_chart_draws_straight_segments(self):
        for f in (KIT / "bible_page.html", KIT / "page" / "00-core.js"):
            self.assertNotIn('"L":"M"', f.read_text(encoding="utf-8"))
