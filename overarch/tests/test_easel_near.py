"""The picture mathematics of Easel's drawing (link/apps/easel_near.py), against slow sums and against numbers SciPy gave once; SciPy itself
isn't needed. And: nothing in link/ needs more than Python, numpy and Pillow. python tests/test_easel_near.py"""
import ast
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LINK = Path(__file__).resolve().parent.parent / "link"
sys.path[:0] = [str(LINK / "apps")]
import numpy as np  # noqa: E402

import easel_near as near  # noqa: E402

SPOT = np.zeros((5, 7), np.float32)
SPOT[1:4, 2:5] = SPOT[2, 6] = 1


def masks():
    r = np.random.default_rng(3)
    for h, w in ((1, 1), (1, 9), (9, 1), (5, 7), (70, 33), (20, 80)):
        for p in (.05, .5, .97):
            m = r.random((h, w)) < p
            m[r.integers(h), r.integers(w)] = False
            yield m


class Near(unittest.TestCase):
    def test_distance_and_nearest(self):
        for m in masks():
            free, at = np.argwhere(~m), np.indices(m.shape)
            for high, wide in ((1, 1), (.3, 2.5)):
                want = np.sqrt((((at[:, None] - free.T[:, :, None, None]) * np.array([high, wide])[:, None, None, None]) ** 2).sum(0).min(0))
                np.testing.assert_allclose(near.distance(m, high, wide), want, rtol=1e-13)
                close = near.distance(m, high, wide, most=3)
                np.testing.assert_allclose(np.minimum(close, 3), np.minimum(want, 3), rtol=1e-13)
            y, x = near.nearest(m)
            self.assertFalse(m[y, x].any())
            np.testing.assert_array_equal(np.hypot(y - at[0], x - at[1]), near.distance(m))
        y, x = near.nearest(np.array([[False, True, False], [True, True, True], [False, True, False]]))     # as far to all four corners: up, then left
        self.assertEqual((y[1, 1], x[1, 1]), (0, 0))

    def test_wider_and_area(self):
        for m in masks():
            at = np.indices(m.shape)
            on = np.argwhere(m)
            for k in (1, 3):
                want = (np.abs(at[:, None] - on.T[:, :, None, None]).sum(0) <= k).any(0) if len(on) else m
                np.testing.assert_array_equal(near.wider(m, k), want)
            for y, x in on[::max(1, len(on) // 5)]:
                want, now = m & False, [(y, x)]
                while now:
                    p, q = now.pop()
                    if 0 <= p < m.shape[0] and 0 <= q < m.shape[1] and m[p, q] and not want[p, q]:
                        want[p, q] = True
                        now += [(p + 1, q), (p - 1, q), (p, q + 1), (p, q - 1)]
                np.testing.assert_array_equal(near.area(m, y, x), want)

    def test_blur(self):
        np.testing.assert_allclose(near.blur(SPOT, .8), BLUR_08, atol=1e-5)
        np.testing.assert_allclose(near.blur(SPOT, 3)[2], BLUR_3, atol=1e-5)
        np.testing.assert_array_equal(near.blur(SPOT, .1), SPOT)
        wide = np.zeros((40, 40), np.float32)
        wide[20, 20] = 1
        far = near.blur(wide, 2) > 0
        self.assertEqual((far.sum(), far[12, 12], far[11, 20]), (17 * 17, True, False))     # nothing past four sigmas, not even almost nothing


class Imports(unittest.TestCase):
    def test_only_python_numpy_and_pillow(self):
        files = [p for p in LINK.rglob("*.py*") if p.suffix in (".py", ".pyw") and "outside" not in p.relative_to(LINK).parts]
        own = {p.stem for p in files} | {p.name for p in LINK.rglob("*") if p.is_dir()} | {"link"}
        fine = set(sys.stdlib_module_names) | own | {"numpy", "PIL", "hub"}     # hub: Overarch's own folder next to link/
        odd = []
        for p in files:
            for n in ast.walk(ast.parse(p.read_text(encoding="utf-8"))):
                names = [a.name for a in n.names] if isinstance(n, ast.Import) else [n.module or ""] if isinstance(n, ast.ImportFrom) and not n.level else []
                odd += [f"{p.relative_to(LINK).as_posix()}: {x.split('.')[0]}" for x in names if x.split(".")[0] not in fine]
        self.assertEqual(set(odd), {"rbxfile/zstd.py: zstandard",           # taken when it is there; the same file unpacks without it
                                    "apps/keystone_child.py: novelkit",     # Keystone's own code, out of Keystone's folder
                                    "apps/easel_draw_worker.py: easeldraw"})    # Easel's own code, out of Easel's folder
        self.assertGreater(len(files), 60)


# scipy.ndimage.gaussian_filter(SPOT, 0.8) and row 2 of gaussian_filter(SPOT, 3), SciPy on this PC, once
BLUR_08 = [[.00622, .06843, .20446, .26082, .20496, .07403, .02247], [.01708, .18783, .56118, .71594, .56628, .24496, .18306], [.02177, .23946, .71542, .91281, .72657, .36424, .3843],
           [.01708, .18783, .56118, .71594, .56628, .24496, .18306], [.00622, .06843, .20446, .26082, .20496, .07403, .02247]]
BLUR_3 = [.256, .2664, .28177, .29488, .30131, .30163, .29997]

if __name__ == "__main__":
    unittest.main()
