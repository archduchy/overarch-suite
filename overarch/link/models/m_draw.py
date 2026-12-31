"""Draws triangles without a graphics card: seen from far away (no perspective), so sizes can be compared between the pictures."""
from __future__ import annotations

import colorsys
from dataclasses import dataclass

import numpy as np

from m_base import linear1
from w_base import Bad

FRAGMENTS = 260_000_000     # pixels touched for one picture; past that it is drawn coarser
ROWS, SPOTS = 600_000, 1_200_000
VIOLET, ORANGE, RED, YELLOW = (0.72, 0.18, 0.95), (1.0, 0.42, 0.0), (1.0, 0.10, 0.08), (1.0, 0.85, 0.1)
CLAY = (0.72, 0.73, 0.76)
SIDES = {"front": (0, 0, -1), "back": (0, 0, 1), "right": (1, 0, 0), "left": (-1, 0, 0), "top": (0, 1, 0), "bottom": (0, -1, 0)}
SEEN = {"front": "from -Z", "back": "from +Z", "right": "from +X", "left": "from -X", "top": "from above", "bottom": "from below"}
ANGLED = {"three_quarter": (35, 22), "three_quarter_back": (215, 22), "three_quarter_left": (-35, 22), "low": (35, -22)}


@dataclass
class Eye:
    name: str
    to: np.ndarray       # from the model to the eye
    right: np.ndarray
    up: np.ndarray

    def flat(self, p: np.ndarray) -> np.ndarray:
        """x to the right, y down, z away from the eye."""
        return np.stack([p @ self.right, -(p @ self.up), -(p @ self.to)], -1)


def eye(name: str, turn: float | None = None, high: float = 12) -> Eye:
    if turn is None and name in SIDES:
        to = np.array(SIDES[name], float)
    else:
        a, h = (turn, high) if turn is not None else ANGLED[name]
        a, h = np.radians(a), np.radians(h)
        to = np.array([np.sin(a) * np.cos(h), np.sin(h), -np.cos(a) * np.cos(h)])
    up = np.array([0, 0, 1.0]) if to[1] > 0.99 else np.array([0, 0, -1.0]) if to[1] < -0.99 else np.array([0, 1.0, 0])
    right = np.cross(-to, up)
    right /= np.linalg.norm(right)
    return Eye(name, to, right, np.cross(right, -to))


# ---- pixels --------------------------------------------------------------------------------------------------------------
def spread(n: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """For counts [2, 3]: whose it is [0 0 1 1 1], and its number there [0 1 0 1 2]."""
    who = np.repeat(np.arange(len(n)), n)
    return who, np.arange(len(who)) - np.repeat(np.cumsum(n) - n, n)


def touched(q: np.ndarray, w: int, h: int) -> float:
    """About how many pixels the triangles cover, before anything is made."""
    low, high = np.maximum(q[:, :, :2].min(1), 0), np.minimum(q[:, :, :2].max(1), (w, h))
    return float(np.prod(np.maximum(high - low, 0), 1).sum() / 2 + np.maximum(high - low, 0)[:, 1].sum())


def spots(q: np.ndarray, w: int, h: int, back: np.ndarray | None = None):
    """Yields (triangle, pixel number, depth) for every pixel whose middle lies in a triangle; q: (T, 3, 3) in pixels."""
    y0 = np.clip(np.ceil(q[:, :, 1].min(1) - 0.5), 0, h).astype(np.int64)
    y1 = np.clip(np.ceil(q[:, :, 1].max(1) - 0.5), 0, h).astype(np.int64)
    out = (q[:, :, 0].max(1) < 0) | (q[:, :, 0].min(1) > w)
    tall = np.where(out, 0, np.maximum(y1 - y0, 0))
    ends = np.cumsum(tall)
    at = 0
    while at < len(q):
        to = max(int(np.searchsorted(ends, (ends[at - 1] if at else 0) + ROWS, "right")), at + 1)
        n = tall[at:to]
        who, row = spread(n)
        if len(who):
            yield from rows(q[at:to], who, y0[at:to][who] + row, at, w)
        at = to


def rows(q: np.ndarray, who: np.ndarray, y: np.ndarray, base: int, w: int):
    mid = y + 0.5
    left, right = np.full(len(who), np.inf), np.full(len(who), -np.inf)
    for i in range(3):
        a, b = q[:, i], q[:, (i + 1) % 3]
        turn = a[:, 1] > b[:, 1]          # always counted from the upper end, so neighbours agree on their shared edge
        a, b = np.where(turn[:, None], b, a), np.where(turn[:, None], a, b)
        tall = b[:, 1] - a[:, 1]
        slope = (b[:, 0] - a[:, 0]) / np.where(tall > 0, tall, 1)
        x = a[who, 0] + (mid - a[who, 1]) * slope[who]
        hit = (a[who, 1] <= mid) & (mid < b[who, 1])
        left = np.where(hit, np.minimum(left, x), left)
        right = np.where(hit, np.maximum(right, x), right)
    ok = left <= right
    x0 = np.where(ok, np.clip(np.ceil(np.where(ok, left, 0) - 0.5), 0, w), 0).astype(np.int64)
    x1 = np.where(ok, np.clip(np.ceil(np.where(ok, right, 0) - 0.5), 0, w), 0).astype(np.int64)
    wide = np.maximum(x1 - x0, 0)
    e1, e2 = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
    area = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
    area = np.where(np.abs(area) < 1e-12, np.inf, area)
    zx = (e1[:, 2] * e2[:, 1] - e2[:, 2] * e1[:, 1]) / area
    zy = (e2[:, 2] * e1[:, 0] - e1[:, 2] * e2[:, 0]) / area
    low, high = q[:, :, 2].min(1), q[:, :, 2].max(1)
    ends, at = np.cumsum(wide), 0
    while at < len(wide):
        to = max(int(np.searchsorted(ends, (ends[at - 1] if at else 0) + SPOTS, "right")), at + 1)
        r, k = spread(wide[at:to])
        if len(r):
            r += at
            t, x = who[r], x0[r] + k
            z = q[t, 0, 2] + zx[t] * (x + 0.5 - q[t, 0, 0]) + zy[t] * (mid[r] - q[t, 0, 1])
            yield t + base, y[r] * w + x, np.clip(z, low[t], high[t])
        at = to


def corners(q: np.ndarray, t: np.ndarray, pix: np.ndarray, w: int) -> np.ndarray:
    """How near each pixel is to the three corners of its triangle; the three sum to 1."""
    x, y = pix % w + 0.5, pix // w + 0.5
    a, b, c = q[t, 0], q[t, 1], q[t, 2]
    area = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    area = np.where(np.abs(area) < 1e-12, 1, area)
    u = ((x - a[:, 0]) * (c[:, 1] - a[:, 1]) - (y - a[:, 1]) * (c[:, 0] - a[:, 0])) / area
    v = ((b[:, 0] - a[:, 0]) * (y - a[:, 1]) - (b[:, 1] - a[:, 1]) * (x - a[:, 0])) / area
    out = np.stack([1 - u - v, u, v], 1).clip(0, 1)
    return out / out.sum(1, keepdims=True)


# ---- textures ----------------------------------------------------------------------------------------------------------------
LUT = linear1(np.arange(256) / 255).astype(np.float32)


class Texture:
    """A picture in smaller and smaller copies, so that it does not glitter from afar."""

    def __init__(self, im):
        self.steps = [np.asarray(im)]
        while max(im.size) > 1:
            im = im.resize((max(1, im.width // 2), max(1, im.height // 2)), 4)   # 4 is BOX
            self.steps.append(np.asarray(im))

    def at(self, uv: np.ndarray, step: np.ndarray) -> np.ndarray:
        """Linear colour and alpha. step: which copy, for each pixel."""
        out = np.empty((len(uv), 4), np.float32)
        step = step.clip(0, len(self.steps) - 1)
        for s in np.unique(step):
            k = np.flatnonzero(step == s)
            a = self.steps[s]
            h, w = a.shape[:2]
            x, y = (uv[k, 0] % 1) * w - 0.5, (uv[k, 1] % 1) * h - 0.5
            x0, y0 = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
            fx, fy = (x - x0)[:, None].astype(np.float32), (y - y0)[:, None].astype(np.float32)

            def get(i, j):
                c = a[(y0 + j) % h, (x0 + i) % w]
                return np.concatenate([LUT[c[:, :3]], c[:, 3:].astype(np.float32) / 255], 1)
            out[k] = (get(0, 0) * (1 - fx) + get(1, 0) * fx) * (1 - fy) + (get(0, 1) * (1 - fx) + get(1, 1) * fx) * fy
        return out


def bright(n: int) -> np.ndarray:
    """Colours that can be told apart, linear."""
    return linear1(np.array([colorsys.hsv_to_rgb((i * 0.61803 + 0.02) % 1, 0.62 if i % 2 else 0.42, 0.95 if i % 3 else 0.72) for i in range(n)]).reshape(-1, 3)).astype(np.float32)


# ---- the scene --------------------------------------------------------------------------------------------------------------
class Scene:
    """A model ready to be drawn from any side in any style."""

    def __init__(self, model, soup, facts=None):
        self.model, self.s, self.facts = model, soup, facts
        p = soup.p.astype(np.float64)
        n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
        long = np.linalg.norm(n, axis=1)
        self.flat = (n / np.maximum(long, 1e-30)[:, None]).astype(np.float32)
        t = len(p)
        mats = model.materials
        table = np.array([m.colour for m in mats] + [(0.6, 0.6, 0.62, 1.0)], np.float32)
        colour = table[soup.mat]
        picture = np.array([m.picture for m in mats] + [-1])[soup.mat]
        mode = np.array([{"OPAQUE": 0, "MASK": 1, "BLEND": 2}[m.mode] for m in mats] + [0])[soup.mat]
        double = np.array([m.double for m in mats] + [False])[soup.mat]
        cut = np.array([m.cutoff for m in mats] + [0.5])[soup.mat]
        shown = np.ones(t, bool)
        for i, x in enumerate(model.pieces):
            if x.colour is None and x.picture < 0 and x.double is None:
                continue
            k = soup.piece == i if len(model.pieces) < 40 else slice(*np.searchsorted(soup.piece, (i, i + 1)))
            if x.colour is not None:
                a = min(x.colour[3], 0.35) if x.kind == "box" else x.colour[3]   # a stand-in must not hide what it stands before
                colour[k] = (*linear1(np.array(x.colour[:3])), a)
                mode[k] = 2 if a < 0.999 else mode[k]
                shown[k] = x.colour[3] > 0.001
            if x.picture >= 0:
                picture[k] = x.picture
                if model.pictures[x.picture].image is not None:
                    colour[k, :3] = 1
            if x.double is not None:
                double[k] = x.double
        ok = np.array([p.image is not None for p in model.pictures] + [False])
        picture = np.where(ok[picture], picture, -1)
        if soup.uv is None:
            picture[:] = -1
        mode = np.where((mode == 1) & (picture < 0), 0, mode)
        self.colour, self.picture, self.mode, self.double, self.cut, self.shown = colour, picture, mode, double, cut, shown
        self.textures = {int(i): Texture(model.pictures[i].image) for i in np.unique(picture[shown]) if i >= 0}
        self.uv = soup.uv
        shifts = {i: m.shift for i, m in enumerate(mats) if m.shift}
        if shifts and self.uv is not None:
            self.uv = self.uv.copy()
            for i, (ox, oy, r, sx, sy) in shifts.items():
                k = soup.mat == i
                x, y = self.uv[k, :, 0] * sx, self.uv[k, :, 1] * sy
                self.uv[k] = np.stack([x * np.cos(r) + y * np.sin(r) + ox, -x * np.sin(r) + y * np.cos(r) + oy], 2)
        self.solid = np.flatnonzero(shown & (mode < 2))
        self.clear = np.flatnonzero(shown & (mode == 2))
        self.hues = None

    def extent(self, e: Eye) -> np.ndarray:
        k = self.shown if self.shown.any() else slice(None)
        q = e.flat(self.s.p[k].reshape(-1, 3))
        return np.stack([q.min(0), q.max(0)])

    # -- one picture
    def draw(self, e: Eye, scale: float, w: int, h: int, middle, style: str, extra=None) -> tuple[np.ndarray, float]:
        """(h x w x 4 picture, how much coarser than wanted it had to be). scale: pixels for a stud. extra: more triangles with
        their colour, [(T, 3, 3), (T, 3)], for the figure."""
        finer, k = 2.0, 1.0
        while True:
            W, H = max(1, int(w * finer)), max(1, int(h * finer))
            q = e.flat(self.s.p.astype(np.float64))
            q[:, :, 0] = (q[:, :, 0] - middle[0]) * scale * finer + W / 2
            q[:, :, 1] = (q[:, :, 1] - middle[1]) * scale * finer + H / 2
            q[:, :, 2] *= scale * finer
            cost = touched(q[self.solid], W, H) + 4 * touched(q[self.clear], W, H)
            if cost <= FRAGMENTS:
                break
            finer, k = finer / 2, k * 2
            if finer < 0.2:
                raise Bad(f"{self.model.name} has so many large triangles over each other that it can't be drawn in the time there is. Look at a part of it with `only`.")
        depth, ids = np.full(W * H, np.inf), np.full(W * H, -1, np.int64)
        see = style in ("look",)
        solid = self.solid if see else np.flatnonzero(self.shown)
        self.lay(q, solid, W, H, depth, ids, see)
        rgb, a = np.zeros((W * H, 3), np.float32), np.zeros(W * H, np.float32)
        pix = np.flatnonzero(ids >= 0)
        if len(pix):
            rgb[pix], a[pix] = self.paint(e, q, ids[pix], pix, W, style)[:, :3], 1
        if extra is not None:
            f = e.flat(extra[0].astype(np.float64))
            f[:, :, 0] = (f[:, :, 0] - middle[0]) * scale * finer + W / 2
            f[:, :, 1] = (f[:, :, 1] - middle[1]) * scale * finer + H / 2
            f[:, :, 2] *= scale * finer
            fids = np.full(W * H, -1, np.int64)
            for t, x, z in spots(f, W, H):
                np.minimum.at(depth, x, z)
                hit = depth[x] == z
                fids[x[hit]] = t[hit]
            at = np.flatnonzero(fids >= 0)
            n = np.cross(extra[0][:, 1] - extra[0][:, 0], extra[0][:, 2] - extra[0][:, 0])
            n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
            rgb[at], a[at] = extra[1][fids[at]] * light(e, n[fids[at]])[:, None], 1
        if see and len(self.clear):
            self.glass(e, q, W, H, depth, rgb, a, style)
        if style == "faults" and self.facts is not None:
            self.lines(e, q, W, H, depth, rgb, a, scale * finer, middle)
        im = np.concatenate([rgb * 1.0, a[:, None]], 1).reshape(H, W, 4)
        if finer >= 2:
            im = im.reshape(h, 2, w, 2, 4).mean((1, 3))
        elif finer < 1:
            im = im[np.minimum((np.arange(h) * finer).astype(int), H - 1)][:, np.minimum((np.arange(w) * finer).astype(int), W - 1)]
        c = im[:, :, :3] / np.maximum(im[:, :, 3:], 1e-6)
        c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - 0.055)
        return (np.concatenate([c, im[:, :, 3:]], 2) * 255 + 0.5).clip(0, 255).astype(np.uint8), k

    def lay(self, q, which, W, H, depth, ids, see) -> None:
        """The nearest triangle for each pixel. see: holes cut by a texture count."""
        for t, x, z in spots(q[which], W, H):
            t = which[t]
            if see:
                m = self.mode[t] == 1
                if m.any():
                    k = np.flatnonzero(m)
                    keep = np.ones(len(t), bool)
                    keep[k] = self.sample(q, t[k], x[k], W)[:, 3] >= self.cut[t[k]]
                    t, x, z = t[keep], x[keep], z[keep]
            np.minimum.at(depth, x, z)
            hit = depth[x] == z
            ids[x[hit]] = t[hit]

    def sample(self, q, t, pix, W, near=None) -> np.ndarray:
        """Base colour with its texture and point colours, linear."""
        near = corners(q, t, pix, W) if near is None else near
        out = self.colour[t].copy()
        if self.s.col is not None:
            out *= (self.s.col[t] * near[:, :, None]).sum(1).astype(np.float32)
        p = self.picture[t]
        for i in self.textures:
            k = np.flatnonzero(p == i)
            if not len(k):
                continue
            tk, tex = t[k], self.textures[i]
            uv = (self.uv[tk] * near[k][:, :, None]).sum(1)
            u = self.uv[tk]
            h, w = tex.steps[0].shape[:2]
            grain = np.abs((u[:, 1, 0] - u[:, 0, 0]) * (u[:, 2, 1] - u[:, 0, 1]) - (u[:, 1, 1] - u[:, 0, 1]) * (u[:, 2, 0] - u[:, 0, 0])) * w * h
            c = q[tk]
            area = np.abs((c[:, 1, 0] - c[:, 0, 0]) * (c[:, 2, 1] - c[:, 0, 1]) - (c[:, 1, 1] - c[:, 0, 1]) * (c[:, 2, 0] - c[:, 0, 0]))
            step = np.floor(0.5 * np.log2(np.maximum(grain, 1e-9) / np.maximum(area, 1e-9)) + 0.35).astype(np.int64)
            out[k] *= tex.at(uv, step)
        return out

    def paint(self, e, q, t, pix, W, style) -> np.ndarray:
        near = corners(q, t, pix, W)
        n = self.flat[t]
        away = n @ e.to < 0
        if style == "look" and self.s.nor is not None:
            smooth = (self.s.nor[t] * near[:, :, None]).sum(1)
            long = np.linalg.norm(smooth, axis=1, keepdims=True)
            n = np.where((long > 0.1) & ((smooth * n).sum(1, keepdims=True) > 0), smooth / np.maximum(long, 1e-9), n)
        n = np.where(away[:, None], -n, n)
        if style == "look":
            c = self.sample(q, t, pix, W, near)
        else:
            c = np.empty((len(t), 4), np.float32)
            c[:] = (*linear1(np.array(CLAY)), 1)
            if style == "pieces":
                own = self.owner()[t]
                c[:, :3] = self.hues[own]
        if style == "faults" and self.facts is not None:
            c[self.facts.flicker[t], :3] = linear1(np.array(ORANGE))
            c[self.facts.doubled[t], :3] = linear1(np.array(YELLOW))
        if style in ("look", "faults", "clay"):
            c[away if style == "faults" else away & ~self.double[t], :3] = linear1(np.array(VIOLET))
        c[:, :3] *= light(e, n)[:, None]
        if style == "wire":
            a, b, d = q[t, 0, :2], q[t, 1, :2], q[t, 2, :2]
            area = np.abs((b[:, 0] - a[:, 0]) * (d[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (d[:, 0] - a[:, 0]))
            long = np.stack([np.linalg.norm(b - d, axis=1), np.linalg.norm(a - d, axis=1), np.linalg.norm(a - b, axis=1)], 1)
            far = (near * area[:, None] / np.maximum(long, 1e-9)).min(1)
            c[:, :3] = np.where((far < np.minimum(1.1, 0.12 * area / np.maximum(long.max(1), 1e-9)))[:, None], linear1(np.array((0.05, 0.28, 0.75))).astype(np.float32), c[:, :3])
        return c

    def owner(self) -> np.ndarray:
        """The number of the piece each triangle belongs to; of its loose part, when the file has one piece."""
        own = self.facts.loose if self.facts is not None and len(self.model.pieces) == 1 else self.s.piece
        if self.hues is None:
            self.hues = bright(int(own.max()) + 1)
        return own

    def glass(self, e, q, W, H, depth, rgb, a, style) -> None:
        """See-through surfaces, the nearest four over each other."""
        last, left = np.full(W * H, -np.inf), np.ones(W * H, np.float32)
        front = np.zeros((W * H, 3), np.float32)
        for _ in range(4):
            near, ids = np.full(W * H, np.inf), np.full(W * H, -1, np.int64)
            for t, x, z in spots(q[self.clear], W, H):
                ok = (z > last[x]) & (z < depth[x])
                t, x, z = self.clear[t[ok]], x[ok], z[ok]
                np.minimum.at(near, x, z)
                hit = near[x] == z
                ids[x[hit]] = t[hit]
            pix = np.flatnonzero(ids >= 0)
            if not len(pix):
                break
            c = self.paint(e, q, ids[pix], pix, W, style)
            front[pix] += c[:, :3] * (left[pix] * c[:, 3])[:, None]
            left[pix] *= 1 - c[:, 3]
            last[pix] = near[pix]
        rgb[:] = front + rgb * left[:, None]
        a[:] = 1 - left * (1 - a)

    def lines(self, e, q, W, H, depth, rgb, a, scale, middle) -> None:
        """Open edges in red; faint where something is before them."""
        p = self.facts.open_lines
        if not len(p):
            return
        f = e.flat(p.astype(np.float64))
        x = np.stack([(f[:, :, 0] - middle[0]) * scale + W / 2, (f[:, :, 1] - middle[1]) * scale + H / 2, f[:, :, 2] * scale], 2)
        n = np.minimum(np.ceil(np.linalg.norm(x[:, 1, :2] - x[:, 0, :2], axis=1)) + 1, 2 * (W + H)).astype(np.int64)
        many = int(n.sum())
        step = max(1, many // 6_000_000 + 1)
        who, i = spread(np.maximum(n // step, 2))
        at = x[who, 0] + (x[who, 1] - x[who, 0]) * (i / (np.maximum(n // step, 2)[who] - 1))[:, None]
        red = linear1(np.array(RED)).astype(np.float32)
        for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1), (-1, 0), (0, -1)):
            u, v = np.floor(at[:, 0] + dx).astype(np.int64), np.floor(at[:, 1] + dy).astype(np.int64)
            k = (u >= 0) & (u < W) & (v >= 0) & (v < H)
            pix, z = v[k] * W + u[k], at[k, 2]
            seen = z <= depth[pix] + 3
            hid = np.unique(pix[~seen])
            if (dx, dy) == (0, 0):
                rgb[hid] = rgb[hid] * 0.6 + red * 0.4 * np.maximum(a[hid], 0.3)[:, None]
                a[hid] = np.maximum(a[hid], 0.3)
            pix = np.unique(pix[seen])
            rgb[pix], a[pix] = red, 1


def light(e: Eye, n: np.ndarray) -> np.ndarray:
    """A lamp up at the eye's left and a soft light from the sky."""
    key = e.to * 0.75 - e.right * 0.45 + e.up * 0.65
    key = key / np.linalg.norm(key)
    return (0.28 + 0.12 * n[:, 1] + 0.64 * np.maximum(n @ key, 0)).astype(np.float32)


# ---- the player --------------------------------------------------------------------------------------------------------------
def figure(foot: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """A blocky figure, 5 studs tall, 4 wide, standing on `foot`, looking to -Z."""
    from m_base import block
    p, t = block()
    out, col = [], []
    skin, shirt, legs = (0.95, 0.76, 0.35), (0.16, 0.42, 0.85), (0.22, 0.55, 0.28)
    for at, size, c in (((-.5, 1, 0), (.96, 2, 1), legs), ((.5, 1, 0), (.96, 2, 1), legs), ((0, 3, 0), (2, 2, 1), shirt), ((-1.5, 3, 0), (.96, 2, 1), skin), ((1.5, 3, 0), (.96, 2, 1), skin),
                        ((0, 4.5, 0), (1.1, 1, 1.1), skin)):
        out.append((p * size + at + foot)[t])
        col.append(np.tile(linear1(np.array(c)), (len(t), 1)))
    return np.concatenate(out), np.concatenate(col).astype(np.float32)
