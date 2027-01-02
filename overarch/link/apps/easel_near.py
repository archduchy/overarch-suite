"""Four things Easel's drawing needs from picture mathematics, in numpy alone: a soft blur, a wider mask, one joined area, and the
distance to the nearest empty pixel. Runs only in the child process."""
from __future__ import annotations

import numpy as np

STRIPE = 64      # rows or columns worked on together, so they stay in the processor's fast memory


def blur(m: np.ndarray, sigma: float) -> np.ndarray:
    """A round blur [H, W] as float32. The picture goes on mirrored past its edges; past four sigmas a pixel counts for nothing."""
    r = int(4 * sigma + .5)
    if r < 1:
        return m.astype(np.float32)
    at = np.arange(-r, r + 1)
    bell = np.exp(-.5 * (at / sigma) ** 2)
    out = m
    for _ in range(2):      # down the columns, then the same for the turned picture
        n, a = len(out), out
        ring = np.bincount(at % (2 * n), bell / bell.sum(), 2 * n)      # a mirrored picture repeats after twice its length
        ring, out = np.fft.rfft(ring)[:, None], np.empty(a.shape[::-1])
        lie = np.maximum(np.arange(n) - r, 0), np.minimum(np.arange(n) + r + 1, n)
        for x in range(0, a.shape[1], STRIPE):
            b = a[:, x:x + STRIPE].astype(float)
            got = np.fft.irfft(np.fft.rfft(np.concatenate([b, b[::-1]]), axis=0) * ring, 2 * n, axis=0)[:n]
            have = np.concatenate([np.zeros((1, b.shape[1]), int), np.cumsum(b != 0, 0)])
            got[have[lie[1]] == have[lie[0]]] = 0       # nothing in reach: really nothing, not almost
            out[x:x + STRIPE] = got.T
    return out.astype(np.float32)


def wider(m: np.ndarray, steps: int) -> np.ndarray:
    """The mask and what touches it along a row or column, so many times over."""
    for _ in range(steps):
        x = m.copy()
        x[1:] |= m[:-1]
        x[:-1] |= m[1:]
        x[:, 1:] |= m[:, :-1]
        x[:, :-1] |= m[:, 1:]
        m = x
    return m


def area(m: np.ndarray, y: int, x: int) -> np.ndarray:
    """The part of the mask that is joined to the pixel (y, x) along rows and columns."""
    first = m.copy()
    first[:, 1:] &= ~m[:, :-1]
    run = np.cumsum(first.ravel(), dtype=np.int32).reshape(m.shape) - 1     # every pixel's run: a row's pixels without a gap
    both = m[1:] & m[:-1]
    both[:, 1:] &= ~(m[1:, 1:] & m[:-1, 1:] & m[1:, :-1] & m[:-1, :-1])     # one contact of two runs is enough
    a, b = run[:-1][both], run[1:][both]
    root = np.arange(run[-1, -1] + 1, dtype=np.int32)
    while len(a):
        low, high = np.minimum(root[a], root[b]), np.maximum(root[a], root[b])
        np.minimum.at(root, high, low)
        while (root != (up := root[root])).any():
            root = up
        open_ = root[a] != root[b]
        a, b = a[open_], b[open_]
    return m & (root[run] == root[run[y, x]])


def _down(m: np.ndarray) -> np.ndarray:
    """For every pixel the row of the nearest empty one in its own column; far outside when there is none."""
    n, far = len(m), 4 * (len(m) + m.shape[1])
    y = np.arange(n)[:, None]
    up = np.maximum.accumulate(np.where(m, -far, y), 0)
    low = np.minimum.accumulate(np.where(m, far, y)[::-1], 0)[::-1]
    return np.where(y - up <= low - y, up, low)


def _along(g: np.ndarray, cost, stop) -> np.ndarray:
    """The least of g[y, x + d] + cost(d) for every pixel; stop(d) is what every pixel further off costs at least."""
    out, wide = g.copy(), g.shape[1]
    for y in range(0, len(g), STRIPE):
        a, b = g[y:y + STRIPE], out[y:y + STRIPE]
        for d in range(1, wide):
            if d % 8 == 1 and stop(d) >= b.max():
                break
            np.minimum(b[:, d:], a[:, :-d] + cost(-d), out=b[:, d:])
            np.minimum(b[:, :-d], a[:, d:] + cost(d), out=b[:, :-d])
    return out


def distance(m: np.ndarray, high: float = 1.0, wide: float = 1.0, most: float = np.inf) -> np.ndarray:
    """How far every pixel of the mask is from the nearest empty one. high, wide: the size of a pixel. The mask must have an empty pixel.
    most: what is further off than this only has to come out larger than it, which is much quicker."""
    row = _down(m)
    far = np.where((row < 0) | (row >= len(m)), np.inf, ((row - np.arange(len(m))[:, None]) * high) ** 2)
    return np.sqrt(_along(far, lambda d: (d * wide) ** 2, lambda d: (d * wide) ** 2 if d * wide <= most else np.inf))


def nearest(m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(rows, columns) of the nearest empty pixel for every pixel. The mask must have one."""
    wide, row = m.shape[1], _down(m)
    y, x = np.indices(m.shape)
    size = 2 * wide      # the distance and the way there in one whole number, so the least one brings its way along
    best = _along((row - y) ** 2 * size + wide, lambda d: d * d * size + d, lambda d: (d * d - 1) * size)
    x += best % size - wide
    return row[y, x], x
