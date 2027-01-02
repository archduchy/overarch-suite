"""How well a collision shape follows the visible model: both are looked at from six sides, as depth pictures."""
from __future__ import annotations

import numpy as np

from m_base import block, outward
from m_draw import SIDES, eye, spots

PX = 200


def hull(p: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """A convex shape round the points, from the farthest ones in 300 directions. None when they are flat."""
    k = np.arange(300) + 0.5
    a, b = np.arccos(1 - 2 * k / 300), np.pi * (1 + 5 ** 0.5) * k
    d = np.stack([np.cos(b) * np.sin(a), np.sin(b) * np.sin(a), np.cos(a)], 1)
    best, val = np.zeros(300, np.int64), np.full(300, -np.inf)
    for i in range(0, len(p), 100_000):
        v = p[i:i + 100_000] @ d.T
        j = v.argmax(0)
        m = v[j, np.arange(300)]
        best, val = np.where(m > val, j + i, best), np.maximum(m, val)
    q = np.unique(p[best], axis=0)
    size = float(np.ptp(q, 0).max())
    if len(q) < 4 or size <= 0:
        return None
    one = 0
    two = int(np.linalg.norm(q - q[one], axis=1).argmax())
    line = (q[two] - q[one]) / np.linalg.norm(q[two] - q[one])
    off = np.linalg.norm(np.cross(q - q[one], line), axis=1)
    three = int(off.argmax())
    n = np.cross(q[two] - q[one], q[three] - q[one])
    if off[three] < 1e-7 * size:
        return None
    n /= np.linalg.norm(n)
    high = (q - q[one]) @ n
    four = int(np.abs(high).argmax())
    if abs(high[four]) < 1e-6 * size:
        return None
    if high[four] > 0:
        two, three = three, two
    f = np.array([(one, two, three), (one, four, two), (two, four, three), (three, four, one)])
    eps = 1e-9 * size
    for i in range(len(q)):
        if i in (one, two, three, four):
            continue
        a, b, c = q[f[:, 0]], q[f[:, 1]], q[f[:, 2]]
        n = np.cross(b - a, c - a)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-30)
        see = ((q[i] - a) * n).sum(1) > eps
        if not see.any():
            continue
        edges = {(int(t[x]), int(t[(x + 1) % 3])) for t in f[see] for x in range(3)}
        rim = [(u, v) for u, v in edges if (v, u) not in edges]
        f = np.concatenate([f[~see], np.array([(u, v, i) for u, v in rim]).reshape(-1, 3)]).astype(np.int64)
    return q, outward(q, f)


def box(p: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    q, t = block()
    return q * (p.max(0) - p.min(0)) + (p.max(0) + p.min(0)) / 2, t


def depths(tri: np.ndarray, low: np.ndarray, high: np.ndarray, px: int) -> list[np.ndarray]:
    """For each side, how far off the first surface is, in studs; infinite where there is none."""
    out = []
    for name in SIDES:
        e = eye(name)
        c = e.flat(np.stack([low, high]))
        a, b = c.min(0), c.max(0)
        k = (px - 2) / max(b[0] - a[0], b[1] - a[1], 1e-9)
        q = e.flat(tri)
        q[:, :, :2] = (q[:, :, :2] - a[:2]) * k + 1
        d = np.full(px * px, np.inf)
        for _, x, z in spots(q, px, px):
            np.minimum.at(d, x, z)
        out.append(d)
    return out


def compare(seen: np.ndarray, hit: np.ndarray) -> dict | None:
    """seen, hit: (T, 3, 3) triangles of the visible model and of the collision shape. Shares from 0 to 1, distances in studs."""
    if not len(seen) or not len(hit):
        return None
    every = np.concatenate([seen.reshape(-1, 3), hit.reshape(-1, 3)])
    low, high = every.min(0), every.max(0)
    px = PX
    cost = lambda n: sum(float(np.prod(np.minimum(np.ptp(t, 1) / max(float((high - low).max()), 1e-9) * n, n) + 1, 1).sum()) for t in (seen, hit))  # noqa: E731
    while cost(px) > 4e8 and px > 40:
        px //= 2
    air = miss = both = solid = 0
    worst, side = 0.0, ""
    gaps = []
    for name, a, b in zip(SIDES, depths(seen, low, high, px), depths(hit, low, high, px)):
        s, c = np.isfinite(a), np.isfinite(b)
        air, miss, both, solid = air + int((c & ~s).sum()), miss + int((s & ~c).sum()), both + int(s.sum()), solid + int(c.sum())
        off = float((s ^ c).sum() / max((s | c).sum(), 1))
        worst, side = max((worst, side), (off, name))
        gaps.append(a[s & c] - b[s & c])
    g = np.concatenate(gaps)
    far = float((high - low).max())
    return {"air": air / max(solid, 1), "through": miss / max(both, 1), "off_middle": float(np.median(np.abs(g))) if len(g) else far, "off_most": float(np.percentile(np.abs(g), 95)) if len(g) else far,
            "before": float((g > 0.02 * far).mean()) if len(g) else 0.0, "behind": float((g < -0.02 * far).mean()) if len(g) else 0.0, "size": far, "worst": worst, "worst_side": side}


def told(r: dict | None) -> str:
    if r is None:
        return "nothing to compare"
    out = (f"{r['air'] * 100:.0f} % of its outline is empty air, {r['through'] * 100:.0f} % of the model's outline has no collision, its surface is {r['off_middle']:.2g} studs off "
           f"(95 % within {r['off_most']:.2g})")
    return out + (f"; seen from the {r['worst_side']}, {r['worst'] * 100:.0f} % of the outline differs" if r["worst"] >= 0.08 else "")


def close(r: dict | None) -> bool:
    """Follows the model closely enough that a player would hardly notice: under 8 % air or gaps,
    under 20 % from the worst side, and 95 % within a tenth of its size."""
    return bool(r) and r["air"] < 0.08 and r["through"] < 0.08 and r["worst"] < 0.2 and r["off_most"] < 0.1 * r["size"]
