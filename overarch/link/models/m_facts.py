"""Faults of the triangles: open edges, doubled and flipped faces, surfaces that flicker, loose pieces. Points are joined by place first,
since files split a point wherever its colour or texture place changes."""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from m_draw import eye, spots, touched

GAP = 0.01
GRID, OVERLAPS = 900, 6_000_000   # pixels along the longest side when overlaps are looked for; most fragments kept for one direction
FEW = 3000      # triangles facing one way that are first compared with each other, so that only near ones are drawn


@dataclass
class Facts:
    loose: np.ndarray            # (T,) the number of the loose part each triangle belongs to
    doubled: np.ndarray          # (T,) bool: a second copy of a face
    flicker: np.ndarray          # (T,) bool
    open_lines: np.ndarray       # (E, 2, 3)
    seen: np.ndarray             # (T,) bool: seen from outside
    rows: list = field(default_factory=list)      # numbers for each piece
    pairs: list = field(default_factory=list)     # surfaces that flicker
    total: dict = field(default_factory=dict)
    notes: list = field(default_factory=list)


def joined(n: int, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """The smallest number of the group each of n things is in, when a[i] and b[i] belong together."""
    lab = np.arange(n)
    while len(a):
        x, y = lab[a], lab[b]
        k = x != y
        if not k.any():
            break
        a, b, x, y = a[k], b[k], x[k], y[k]
        np.minimum.at(lab, np.maximum(x, y), np.minimum(x, y))
        while True:
            up = lab[lab]
            if (up == lab).all():
                break
            lab = up
    return lab


def mixed(*cols) -> np.ndarray:
    """Several whole numbers as one key."""
    out = np.zeros(len(cols[0]), np.uint64)
    with np.errstate(over="ignore"):
        for c in cols:
            out = (out ^ c.astype(np.int64).view(np.uint64)) * np.uint64(0x9E3779B97F4A7C15)
            out ^= out >> np.uint64(29)
    return out


def weld(soup) -> tuple[np.ndarray, np.ndarray]:
    """(T, 3) numbers of the joined points, and each point's place."""
    first, back = np.unique(soup.welded, return_index=True)[1], np.unique(soup.welded, return_inverse=True)[1].reshape(-1)
    p, piece = soup.p.reshape(-1, 3)[first].astype(np.float64), np.repeat(soup.piece, 3)[first]
    n = int(soup.piece.max()) + 1
    low, high = np.full((n, 3), np.inf), np.full((n, 3), -np.inf)
    np.minimum.at(low, piece, p)
    np.maximum.at(high, piece, p)
    size = np.linalg.norm(np.where(np.isfinite(high), high - low, 0), axis=1)
    tol = np.maximum(np.maximum(size * 1e-5, 3e-7 * np.abs(p).max()), 1e-12)[piece][:, None]
    a = np.unique(mixed(piece, *np.floor(p / tol).T), return_inverse=True)[1]
    b = np.unique(mixed(piece, *np.floor(p / tol + 0.5).T), return_inverse=True)[1]
    lab = joined(int(a.max()) + 1, *leaders(a, b))[a]
    _, one, small = np.unique(lab, return_index=True, return_inverse=True)
    return small[back].reshape(-1, 3), p[one]


def leaders(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Links between groups of a that share a group of b."""
    k = np.lexsort((a, b))
    same = b[k][1:] == b[k][:-1]
    return a[k][1:][same], a[k][:-1][same]


def look(model, soup, gap: float = GAP) -> Facts:
    t = len(soup.p)
    pieces = len(model.pieces)
    real = np.array([p.kind in ("mesh", "part") for p in model.pieces])[soup.piece]   # stand-ins have no faults of their own
    w, place = weld(soup)
    p = soup.p.astype(np.float64)
    cross = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    twice = np.linalg.norm(cross, axis=1)
    longest = np.max([np.linalg.norm(p[:, i] - p[:, i - 1], axis=1) for i in range(3)], 0)
    point = (w[:, 0] == w[:, 1]) | (w[:, 1] == w[:, 2]) | (w[:, 2] == w[:, 0])
    thin = point | (twice < longest * longest * 1e-6)

    s = np.sort(w, 1)
    odd = ((w[:, 0] > w[:, 1]).astype(int) + (w[:, 1] > w[:, 2]) + (w[:, 0] > w[:, 2])) % 2
    key = mixed(*s.T)
    order = np.lexsort((np.arange(t), odd, key))
    k0, o0 = key[order], odd[order]
    again = np.zeros(t, bool)
    again[order[1:]] = (k0[1:] == k0[:-1]) & (o0[1:] == o0[:-1])
    again &= ~point
    _, inv, many = np.unique(key, return_inverse=True, return_counts=True)
    ways = np.bincount(inv, odd, len(many))
    sheet = (many[inv] > 1) & (ways[inv] > 0) & (ways[inv] < many[inv]) & ~point   # the same face once each way round

    ok = np.flatnonzero(~point & ~again)
    a, b = w[ok][:, [0, 1, 2]].reshape(-1), w[ok][:, [1, 2, 0]].reshape(-1)
    who = np.repeat(ok, 3)
    low, high = np.minimum(a, b), np.maximum(a, b)
    k = np.lexsort((high, low))
    low, high, who, way = low[k], high[k], who[k], (a < b)[k]
    new = np.ones(len(k), bool)
    new[1:] = (low[1:] != low[:-1]) | (high[1:] != high[:-1])
    start = np.flatnonzero(new)
    n = np.diff(np.append(start, len(k)))
    one, two = start[n == 1], start[n == 2]
    knots = start[n > 2]
    ends = low[one], high[one]
    one_real = one[real[who[one]]]
    lines = np.stack([place[low[one_real]], place[high[one_real]]], 1).astype(np.float32) if len(one_real) else np.zeros((0, 2, 3), np.float32)

    lab = joined(len(place), np.concatenate([w[:, 0], w[:, 1]]), np.concatenate([w[:, 1], w[:, 2]]))
    loose = np.unique(lab[w[:, 0]], return_inverse=True)[1]
    parts = int(loose.max()) + 1

    # which way round: every triangle twice, once turned; neighbours that agree are tied as they are, the others crosswise
    u, v = who[two], who[two + 1] if len(two) else who[two]
    cross_ = (way[two] == way[two + 1]).astype(int) if len(two) else np.zeros(0, int)
    side = joined(2 * t, np.concatenate([2 * u, 2 * u + 1]), np.concatenate([2 * v + cross_, 2 * v + 1 - cross_]))
    turned = side[0::2] > side[1::2]
    hopeless = side[0::2] == side[1::2]
    patch = np.unique(np.minimum(side[0::2], side[1::2]), return_inverse=True)[1]   # triangles tied over edges, not only over points
    centre = np.zeros((parts, 3))
    np.add.at(centre, loose, p.mean(1))
    centre /= np.bincount(loose, minlength=parts)[:, None]
    q = p - centre[loose][:, None]
    six = np.einsum("ij,ij->i", q[:, 0], np.cross(q[:, 1], q[:, 2]))
    patches = int(patch.max()) + 1
    volume = np.bincount(patch, np.where(turned, -six, six), patches)
    size = np.bincount(patch, np.abs(six), patches)
    opened = np.bincount(patch[who[one]], minlength=patches)
    closed = (opened == 0) & (np.abs(volume) > 1e-6 * np.maximum(size, 1e-30))
    less = np.bincount(patch, turned & ~thin, patches) * 2 > np.bincount(patch, ~thin, patches)
    wrong = np.where(closed, volume < 0, less)              # closed: outward is known; open: the many are right
    flipped = (turned != wrong[patch]) & ~hopeless & ~thin & real & ~sheet
    del s, key, order, k0, o0, inv, a, b, k, low, high, way, new, start, lab, u, v, cross_, side, q, six, turned, p, longest, point

    seen, back = from_outside(model, soup, cross)
    pairs, flick, note = flickers(model, soup, w, cross, twice, thin | ~real | ~there(model, soup), gap, seen)
    f = Facts(loose, again | (sheet & (odd == 1)), flick, lines, seen, pairs=pairs)
    if note:
        f.notes.append(note)

    def count(mask) -> np.ndarray:
        return np.bincount(soup.piece[mask], minlength=pieces)
    p = soup.p
    edge = np.bincount(soup.piece[who[one]], minlength=pieces)
    knot = np.bincount(soup.piece[who[knots]], minlength=pieces)
    rim = np.unique(joined(len(place), *ends)[ends[0]], return_index=True)[1]
    holes = np.bincount(soup.piece[who[one[rim]]], minlength=pieces)
    first = np.unique(loose, return_index=True)[1]
    islands = np.bincount(soup.piece[first], minlength=pieces)
    tri, dbl, sht, flp, thn = count(np.ones(t, bool)), count(again), count(sheet), count(flipped), count(thin)
    points = np.bincount(soup.piece[np.unique(w, return_index=True)[1] // 3], minlength=pieces)
    low3, high3 = np.full((pieces, 3), np.inf), np.full((pieces, 3), -np.inf)
    np.minimum.at(low3, soup.piece, p.min(1))
    np.maximum.at(high3, soup.piece, p.max(1))
    for i, x in enumerate(model.pieces):
        own = x.kind in ("mesh", "part")
        f.rows.append({"name": x.name, "kind": x.kind, "triangles": int(tri[i]), "points": int(points[i]), "size": [round(float(v), 4) for v in np.nan_to_num(high3[i] - low3[i], neginf=0)],
                       "middle": [round(float(v), 4) for v in np.nan_to_num((high3[i] + low3[i]) / 2) + soup.zero], "loose": int(islands[i]),
                       "open_edges": int(edge[i]) if own else 0, "holes": int(holes[i]) if own else 0, "doubled": int(dbl[i]) if own else 0, "two_sided": int(sht[i]) // 2 if own else 0,
                       "flipped": int(flp[i]), "edges_of_three": int(knot[i]) if own else 0, "no_area": int(thn[i]) if own else 0})
    f.total = {k: sum(r[k] for r in f.rows) for k in ("triangles", "points", "loose", "open_edges", "holes", "doubled", "two_sided", "flipped", "edges_of_three", "no_area")}
    f.total["backs_seen"] = back
    if hopeless.any():
        f.notes.append("Some faces are joined so that no way round is the outside; they were left out of the count of flipped faces.")
    return f


def there(model, soup) -> np.ndarray:
    """(T,) bool: not of a part that is wholly see-through."""
    return np.array([p.colour is None or p.colour[3] > 0.001 for p in model.pieces])[soup.piece]


def from_outside(model, soup, cross) -> tuple[np.ndarray, float]:
    """Looks from 14 sides: which triangles are seen at all, and how much of what is seen is a back (0 to 1)."""
    seen = np.zeros(len(soup.p), bool)
    which = np.flatnonzero(there(model, soup))
    if not len(which):
        return seen, 0.0
    double = np.array([m.double for m in model.materials] + [False])[soup.mat]
    own = [p.double for p in model.pieces]
    if any(x is not None for x in own):
        double = np.array([bool(x) for x in own])[soup.piece]
    stand_in = np.array([p.kind not in ("mesh", "part") for p in model.pieces])[soup.piece]
    backs = every = 0
    p = soup.p[which]
    for name, turn, high in [(n, None, 0) for n in ("front", "back", "left", "right", "top", "bottom")] + [("", a, h) for a in (45, 135, 225, 315) for h in (35, -35)]:
        e = eye(name, turn, high)
        q = e.flat(p).astype(np.float32)
        low, wide = q[:, :, :2].min((0, 1)), max(float(np.ptp(q[:, :, 0])), float(np.ptp(q[:, :, 1])), 1e-9)
        px = 360
        while True:
            k = (px - 2) / wide
            r = np.concatenate([(q[:, :, :2] - low) * k + 1, q[:, :, 2:] * k], 2)
            if touched(r, px, px) < 25_000_000 or px <= 90:
                break
            px //= 2
        depth, ids = np.full(px * px, np.inf), np.full(px * px, -1, np.int64)
        for t, x, z in spots(r, px, px):
            np.minimum.at(depth, x, z)
            hit = depth[x] == z
            ids[x[hit]] = t[hit]
        t = which[ids[ids >= 0]]
        seen[t] = True
        t = t[~stand_in[t]]
        backs += int(((cross[t] @ e.to < 0) & ~double[t]).sum())
        every += len(t)
    return seen, backs / every if every else 0.0


def rivals(p: np.ndarray, n: np.ndarray, w: np.ndarray, axis: int, gap: float) -> np.ndarray:
    """(T,) bool: triangles that have another one so near and facing the same way that a closer look is needed."""
    out = np.zeros(len(p), bool)
    low, high = p.min(1).astype(np.float32), p.max(1).astype(np.float32)
    grow = np.full(3, -1e-6, np.float32)
    grow[axis] = 2 * gap + 1e-6 * float(np.abs(p).max())
    for at in range(0, len(p), 256):
        k = slice(at, at + 256)
        near = n[k] @ n.T > 0.998
        for x in range(3):
            near &= (low[k, None, x] < high[None, :, x] + grow[x]) & (high[k, None, x] > low[None, :, x] - grow[x])
        a, b = np.nonzero(near)
        a += at
        shared = (w[a][:, :, None] == w[b][:, None, :]).sum((1, 2))
        out[a[(shared != 2) & (a != b)]] = True
    return out


def flickers(model, soup, w, cross, twice, leave, gap, seen):
    """Surfaces facing the same way, over each other, less than `gap` apart. ([pairs of pieces], triangles, a note)"""
    t = len(soup.p)
    flick = np.zeros(t, bool)
    n = cross / np.maximum(twice, 1e-30)[:, None]
    p = soup.p.astype(np.float64)
    found: dict = {}
    coarse, left_out = 0.0, []
    for axis in range(3):
        which = np.flatnonzero((np.abs(n[:, axis]) > 0.5) & ~leave)
        if 0 < len(which) <= FEW:
            which = which[rivals(p[which], n[which], w[which], axis, gap)]
        if not len(which):
            continue
        i, j = (axis + 1) % 3, (axis + 2) % 3
        low, high = p[which].min((0, 1)), p[which].max((0, 1))
        wide = max(high[i] - low[i], high[j] - low[j], 1e-9)
        px = GRID
        while True:
            k = (px - 2) / wide
            q = np.stack([(p[which][:, :, i] - low[i]) * k + 1, (p[which][:, :, j] - low[j]) * k + 1, p[which][:, :, axis]], 2)
            if touched(q, px, px) < OVERLAPS or px < 60:
                break
            px = int(px / 1.5)
        coarse = max(coarse, 1 / k)
        if touched(q, px, px) > 1.5 * OVERLAPS:
            left_out.append("XYZ"[axis])
            continue
        got = [(which[a].astype(np.int32), b.astype(np.int32), c) for a, b, c in spots(q, px, px)]
        if not got:
            continue
        tri, pix, z = (np.concatenate([g[m] for g in got]) for m in range(3))
        del got
        up = n[tri, axis] > 0
        order = np.lexsort((z, pix * 2 + up))
        tri, where, z = tri[order], (pix * 2 + up)[order], z[order]
        for lag in (1, 2):
            a, b = tri[:-lag], tri[lag:]
            near = (where[:-lag] == where[lag:]) & (a != b)
            d = (z[lag:] - z[:-lag]) * np.minimum(np.abs(n[a, axis]), np.abs(n[b, axis]))
            near &= d < gap
            at = np.flatnonzero(near)
            a, b, d = a[at], b[at], d[at]
            keep = ((n[a] * n[b]).sum(1) > 0.9985) & (np.abs(n[a]).argmax(1) == axis)
            a, b, d = a[keep], b[keep], d[keep]
            shared = (w[a][:, :, None] == w[b][:, None, :]).sum((1, 2))
            keep = (shared < 2) | (shared > 2)
            a, b, d = a[keep], b[keep], d[keep]
            if not len(a):
                continue
            flick[a] = flick[b] = True
            area = 1 / (k * k * np.abs(n[a, axis]))
            x, y = np.minimum(soup.piece[a], soup.piece[b]), np.maximum(soup.piece[a], soup.piece[b])
            out = seen[a] | seen[b]
            u, inv = np.unique(x.astype(np.int64) * len(model.pieces) + y, return_inverse=True)
            many, whole, open_ = (np.bincount(inv, v, len(u)) for v in (None, area, area * out))
            most = np.zeros(len(u))
            np.maximum.at(most, inv, d)
            for m, key in enumerate(u.tolist()):
                r = found.setdefault(divmod(key, len(model.pieces)), [0.0, 0.0, 0.0, 0])
                r[0] += float(whole[m])
                r[1] += float(open_[m])
                r[2] = max(r[2], float(most[m]))
                r[3] += int(many[m])
    pairs = [{"pieces": [model.pieces[c].name, model.pieces[e].name] if c != e else [model.pieces[c].name], "area": round(r[0], 5), "area_seen": round(r[1], 5), "gap": round(r[2], 5)}
             for (c, e), r in found.items() if r[3] > 3]   # three pixels are the edge of a triangle, no surface
    pairs.sort(key=lambda x: (-x["area_seen"], -x["area"]))
    said = [f"Surfaces narrower than about {coarse:.3g} studs were not compared for flicker."] if coarse else []
    if left_out:
        said.append(f"Too many surfaces lie over each other along {' and '.join(left_out)}: flicker was not looked for there. Use `only` for a part of the model.")
    return pairs, flick, " ".join(said)
