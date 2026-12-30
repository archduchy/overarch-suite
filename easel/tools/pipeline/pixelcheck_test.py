#!/usr/bin/env python3
"""Tests of pixelcheck's export and read-back. Run: python pixelcheck_test.py (made-up sprites in a temp folder)."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image, ImageSequence

import pixelcheck as pc


def moving(n=6):
    """A sprite of solid 4 x 4 blocks on a see-through ground that moves by whole pixels, one pixel a frame."""
    rng = np.random.default_rng(1)
    pal = np.array([[20, 20, 28, 255], [200, 60, 90, 255], [240, 200, 170, 255], [60, 90, 200, 255]], np.uint8)
    art = pal[rng.integers(0, 4, (24, 16))]
    out = []
    for k in range(n):
        f = np.zeros((48, 40, 4), np.uint8)
        f[10:34, 8 + k:24 + k] = art
        out.append(f)
    return out


def still_ground(n=5):
    """See-through only round the figure; after the first frame only opaque pixels change."""
    out = []
    for k in range(n):
        f = np.zeros((32, 32, 4), np.uint8)
        f[4:28, 4:28] = (20, 20, 28, 255)
        f[8:12, 6 + 3 * k:9 + 3 * k] = (200, 60, 90, 255)
        out.append(f)
    return out


class WebPTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def check(self, frames, k):
        path = self.dir / f"a{k}.webp"
        durs = [83] * len(frames)
        pc.save_webp(frames, path, durs, k)
        with Image.open(path) as im:
            self.assertEqual(im.mode, "RGBA", f"see-through mark lost at {k}x")
            got = [np.asarray(f.convert("RGBA")).copy() for f in ImageSequence.Iterator(im)]
        self.assertEqual(len(got), len(frames))
        for g, f in zip(got, frames):
            z = pc.zoom(f, k)
            self.assertTrue(np.array_equal(g[..., 3], z[..., 3]))
            self.assertTrue(np.array_equal(g[z[..., 3] > 0], z[z[..., 3] > 0]))
        r = pc.verify_export(path, frames, k, durations=durs)
        self.assertTrue(r["ok"], r)

    def test_enlarged_sprite_moving_by_whole_pixels(self):
        for k in (1, 2, 4, 8):
            with self.subTest(k=k):
                self.check(moving(), k)

    def test_only_opaque_parts_change(self):
        for k in (1, 4, 8):
            with self.subTest(k=k):
                self.check(still_ground(), k)

    def test_opaque_animation(self):
        frames = [np.full((8, 8, 4), (v, v, v, 255), np.uint8) for v in (10, 90, 200)]
        path = self.dir / "o.webp"
        pc.save_webp(frames, path, [83] * 3, 2)
        self.assertTrue(pc.verify_export(path, frames, 2)["ok"])

    def test_times_are_checked_when_equal_neighbours_are_merged(self):
        one = np.full((8, 8, 4), (10, 90, 200, 255), np.uint8)
        frames = [one, one, np.full((8, 8, 4), (200, 90, 10, 255), np.uint8)]
        for name, save in (("m.gif", lambda p, d: pc.save_gif(frames, p, d)), ("m.webp", lambda p, d: pc.save_webp(frames, p, d))):
            with self.subTest(name=name):
                path = self.dir / name
                save(path, [100, 100, 100])
                self.assertTrue(pc.verify_export(path, frames, 1, durations=[100, 100, 100])["ok"])
                self.assertFalse(pc.verify_export(path, frames, 1, durations=[100, 200, 100])["ok"])

    def test_verify_export_closes_its_files(self):
        frames = moving()
        durs = [83] * len(frames)
        pc.save_webp(frames, self.dir / "c.webp", durs, 2)
        pc.save_gif([pc.zoom(f, 2) for f in frames], self.dir / "c.gif", durs)
        opened, real = [], Image.open                # kept alive here, so only close() can shut them

        def keep(*a, **kw):
            opened.append(real(*a, **kw))
            return opened[-1]

        for name in ("c.webp", "c.gif"):
            with mock.patch.object(pc.Image, "open", keep):
                pc.verify_export(self.dir / name, frames, 2)
            (self.dir / name).unlink()              # Windows refuses this while the file is open


if __name__ == "__main__":
    unittest.main()
