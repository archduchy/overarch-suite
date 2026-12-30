"""Painting from one JSON: layers with blend modes, strokes with pressure along a path, filled shapes, flood fill, smudge,
eraser, placed pictures. Runs only in the child process."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw

from easel_base import Bad, Out, items, keys, num, numbers, post, pre, rgb, rgba, shrink, smooth, spec, whole
from easel_shape import outline

BLENDS = {
    "normal": lambda b, s: s, "multiply": lambda b, s: b * s, "screen": lambda b, s: b + s - b * s, "add": lambda b, s: np.minimum(b + s, 1),
    "darken": np.minimum, "lighten": np.maximum, "overlay": lambda b, s: np.where(b <= .5, 2 * b * s, 1 - 2 * (1 - b) * (1 - s)),
    "soft-light": lambda b, s: (1 - 2 * s) * b * b + 2 * s * b, "difference": lambda b, s: np.abs(b - s),
}
STROKE = ("do", "points", "colour", "size", "hardness", "opacity", "taper", "smooth", "grain")
OPS = {
    "stroke": STROKE, "erase": tuple(k for k in STROKE if k != "colour"), "smudge": ("do", "points", "size", "strength", "hardness", "smooth"),
    "shape": ("do", "points", "svg", "colour", "opacity", "to_colour", "angle", "line", "line_colour", "soft"),
    "fill": ("do", "at", "colour", "tolerance", "opacity"), "picture": ("do", "file", "at", "size", "turn", "opacity"),
}


def track(o: dict, k: float, least=1) -> np.ndarray:
    """The stroke's points as x, y, pressure, close together; smooth unless it is said otherwise."""
    pts = items(o.get("points"), "points", 5000, least)
    p = np.array([[*numbers(q[:2], 2, "a point"), num(q[2], "pressure", 0, 2) if len(q) > 2 else 1.0] if isinstance(q, list) and 2 <= len(q) <= 3
                  else numbers(q, 3, "a point") for q in pts], np.float64)
    if len(p) == 1:
        return p * [k, k, 1]
    if o.get("smooth", True) and len(p) > 2:
        q = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]])
        t = np.linspace(0, 1, 13)[:-1, None]
        line = [.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3) for a, b, c, d in zip(q, q[1:], q[2:], q[3:])]
        p = np.concatenate([*line, p[-1:]])
        p[:, 2] = np.clip(p[:, 2], 0, 2)
    return p * [k, k, 1]


def cover(p: np.ndarray, size: float, hard: float, taper: float, H: int, W: int):
    """How much a round brush drawn along p covers, 0 to 1. Overlaps of one stroke don't add up. (coverage, its box)."""
    if taper and len(p) > 1:  # share of the length over which it swells and thins out
        far = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))])
        u = far / (far[-1] or 1)
        p = p.copy()
        p[:, 2] *= np.clip(np.minimum(u, 1 - u) / taper, .04, 1) ** .7
    r = np.maximum(p[:, 2] * size / 2, .25)
    m = r.max() + 2
    x0, x1 = max(0, int(p[:, 0].min() - m)), min(W, int(p[:, 0].max() + m) + 1)
    y0, y1 = max(0, int(p[:, 1].min() - m)), min(H, int(p[:, 1].max() + m) + 1)
    if x0 >= x1 or y0 >= y1:
        return None, None
    out = np.zeros((y1 - y0, x1 - x0), np.float32)
    edge = max(1.0, (1 - hard) * size / 2)
    if len(p) == 1:
        p, r = np.repeat(p, 2, 0), np.repeat(r, 2)
    for (ax, ay, _), (bx, by, _), ra, rb in zip(p, p[1:], r, r[1:]):
        q = max(ra, rb) + 2
        i0, i1 = max(x0, int(min(ax, bx) - q)), min(x1, int(max(ax, bx) + q) + 1)
        j0, j1 = max(y0, int(min(ay, by) - q)), min(y1, int(max(ay, by) + q) + 1)
        if i0 >= i1 or j0 >= j1:
            continue
        X, Y = np.arange(i0, i1, dtype=np.float32) + .5, (np.arange(j0, j1, dtype=np.float32) + .5)[:, None]
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        t = np.clip(((X - ax) * dx + (Y - ay) * dy) / L, 0, 1) if L > 1e-9 else np.zeros((j1 - j0, i1 - i0), np.float32)
        rr = ra + (rb - ra) * t
        d = np.hypot(X - ax - t * dx, Y - ay - t * dy)
        soft = np.minimum(edge, np.maximum(rr, .5) * 2 * (1 - hard) + 1)
        c = np.clip((rr + .5 - d) / soft, 0, 1) if hard > .98 else smooth(0, 1, (rr + .5 - d) / soft)
        w = out[j0 - y0:j1 - y0, i0 - x0:i1 - x0]
        np.maximum(w, c, out=w)
    return out, (slice(y0, y1), slice(x0, x1))


class Paper:
    """One layer, weighted with alpha."""

    def __init__(self, H, W, k, rng):
        self.a, self.H, self.W, self.k, self.rng = np.zeros((H, W, 4), np.float32), H, W, k, rng

    def lay(self, c, m, box=(slice(None), slice(None))):
        b = self.a[box]
        m = m[..., None]
        b *= 1 - m
        b[..., :3] += c * m
        b[..., 3:] += m

    def stroke(self, o, erase=False):
        k = self.k
        size, hard = num(o.get("size", 12), "size", .1, 4000) * k, num(o.get("hardness", 90), "hardness", 0, 100) / 100
        m, box = cover(track(o, k), size, hard, num(o.get("taper", 0), "taper", 0, 50) / 100, self.H, self.W)
        if m is None:
            return
        m = m * num(o.get("opacity", 100), "opacity", 0, 100) / 100
        if g := num(o.get("grain", 0), "grain", 0, 100) / 100:  # dry brush: a paper that catches the paint
            q = max(1, round(2 * k))
            n = self.rng.random((m.shape[0] // q + 2, m.shape[1] // q + 2)).astype(np.float32)
            n = np.asarray(Image.fromarray(n).resize((n.shape[1] * q, n.shape[0] * q), Image.BICUBIC))[:m.shape[0], :m.shape[1]]
            m = m * (1 - g * smooth(.35, .75, n))
        if erase:
            self.a[box] *= 1 - m[..., None]
        else:
            self.lay(rgb(o.get("colour", "#202028"), "colour"), m, box)

    def erase(self, o):
        self.stroke(o, True)

    def smudge(self, o):
        """Drags the colour along: each dab lays down some of what the one before picked up."""
        k = self.k
        p = track(o, k, 2)
        size, hard = num(o.get("size", 24), "size", 1, 1000) * k, num(o.get("hardness", 30), "hardness", 0, 100) / 100
        strong = num(o.get("strength", 70), "strength", 0, 100) / 100
        r = max(1, int(size / 2))
        g = np.hypot(*np.mgrid[-r:r + 1, -r:r + 1].astype(np.float32)) / r
        dab = (smooth(1, min(hard, .95), g) if hard < .95 else (g <= 1).astype(np.float32))[..., None]
        far = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p[:, :2], axis=0).T))])
        n = min(4000, max(2, int(far[-1] / max(1, r / 6))))
        at = np.linspace(0, far[-1], n)
        xs, ys, ps = (np.interp(at, far, p[:, i]) for i in range(3))
        b = np.pad(self.a, ((r, r), (r, r), (0, 0)))
        held = None
        keep = strong ** (1 / 6)  # said for one brush width, spread over its dabs
        for x, y, w in zip(xs, ys, ps):
            i, j = int(round(x)), int(round(y))
            if not (0 <= i < self.W and 0 <= j < self.H):
                continue
            cut = b[j:j + 2 * r + 1, i:i + 2 * r + 1]
            if held is None:
                held = cut.copy()
                continue
            held = held * keep + cut * (1 - keep)
            cut += (held - cut) * dab * min(1, w) * strong
        self.a = b[r:-r, r:-r].copy()

    def shape(self, o):
        k = self.k
        if ("svg" in o) == ("points" in o):
            raise Bad("shape needs either points (corners) or svg (a path's text).")
        rings = outline(str(o["svg"])[:200_000]) if "svg" in o else [track({"points": o["points"], "smooth": False}, 1, 3)[:, :2]]
        q = 1 if k > 1 else 3  # smooth edges also without the finer grid
        m = np.zeros((self.H * q, self.W * q), bool)
        for r in rings:
            im = Image.new("1", (self.W * q, self.H * q))
            ImageDraw.Draw(im).polygon([tuple(v * k * q) for v in r], fill=1)
            m ^= np.asarray(im)
        m = shrink(m.astype(np.float32), q)
        if s := num(o.get("soft", 0), "soft", 0, 500) * k:
            from scipy.ndimage import gaussian_filter
            m = gaussian_filter(m, s / 2)
        c = rgb(o.get("colour", "#808088"), "colour")
        if o.get("to_colour"):  # a run of colour across the shape
            ys, xs = np.where(m > 0)
            if len(xs):
                a = math.radians(num(o.get("angle", 90), "angle", -360, 360))
                yy, xx = np.mgrid[0:self.H, 0:self.W].astype(np.float32)
                t = xx * math.cos(a) + yy * math.sin(a)
                e = t[ys, xs]
                c = c + (rgb(o["to_colour"], "to_colour") - c) * np.clip((t - e.min()) / max(1e-6, e.max() - e.min()), 0, 1)[..., None]
        op = num(o.get("opacity", 100), "opacity", 0, 100) / 100
        self.lay(c, m * op)
        if w := num(o.get("line", 0), "line", 0, 500):
            for r in rings:
                self.stroke({"points": [*r.tolist(), r[0].tolist()], "smooth": False, "size": w, "hardness": 100, "opacity": op * 100, "colour": o.get("line_colour", "#202028")})

    def fill(self, o):
        from scipy.ndimage import binary_dilation, label
        x, y = (int(v * self.k) for v in numbers(o.get("at"), 2, "at"))
        if not (0 <= x < self.W and 0 <= y < self.H):
            raise Bad(f"fill: the place {o.get('at')} lies outside the picture.")
        tol = num(o.get("tolerance", 12), "tolerance", 0, 100) / 100
        same = np.abs(self.a - self.a[y, x]).max(-1) <= tol
        parts, _ = label(same)
        m = parts == parts[y, x]
        if self.k > 1 or tol:  # under the soft edge of a line, so no gap shows
            m = binary_dilation(m, iterations=max(1, self.k))
        m = m.astype(np.float32) * num(o.get("opacity", 100), "opacity", 0, 100) / 100
        c, under = rgb(o.get("colour", "#808088"), "colour"), self.a
        hold = ~same & (m > 0)  # the line itself stays on top
        kept = under[hold].copy()
        self.lay(c, m)
        self.a[hold] = kept + (np.append(c, 1) * m[hold][:, None]) * (1 - kept[:, 3:4])

    def picture(self, o):
        im = Image.fromarray(rgba(o["file"])).convert("RGBa")
        w, h = im.size
        if "size" in o:
            w, h = numbers(o["size"], 2, "size", 1, 20000)
        w, h = max(1, round(w * self.k)), max(1, round(h * self.k))
        if w * h > 40_000_000:
            raise Bad("picture: that size is too large.")
        im = im.resize((w, h), Image.LANCZOS if w < im.width else Image.BICUBIC)
        x, y = (v * self.k for v in numbers(o.get("at", [0, 0]), 2, "at"))
        if t := num(o.get("turn", 0), "turn", -3600, 3600):
            r = im.rotate(-t, Image.BICUBIC, expand=True)
            x, y, im = x + (w - r.width) / 2, y + (h - r.height) / 2, r
        full = Image.new("RGBa", (self.W, self.H))
        full.paste(im, (round(x), round(y)))
        f = np.asarray(full).astype(np.float32) / 255 * num(o.get("opacity", 100), "opacity", 0, 100) / 100
        self.a = f + self.a * (1 - f[..., 3:4])


def paint(a: dict, out: Out) -> dict:
    d = keys(spec(a["painting"], "painting"), "painting", "size", "background", "layers", "seed")
    w, h = numbers(d.get("size"), 2, "size", 1, 4096)
    w, h = int(w), int(h)
    layers = items(d.get("layers"), "layers", 40)
    k = 2 if w * h <= 1_600_000 else 1
    if w * h > 9_000_000:
        raise Bad("The picture can have 9 million pixels at most, such as 3000 x 3000.")
    rng = np.random.default_rng(whole(d.get("seed", 1), "seed", 0, 10 ** 9))
    H, W = h * k, w * k
    done = np.zeros((H, W, 4), np.float32)
    if d.get("background"):
        done[..., :3], done[..., 3] = rgb(d["background"], "background"), 1
    below, count, said = None, 0, []
    for i, l in enumerate(layers, 1):
        name = str(l.get("name") or f"layer {i}")[:40] if isinstance(l, dict) else f"layer {i}"
        keys(l, name, "name", "blend", "opacity", "clip", "ops")
        p = Paper(H, W, k, rng)
        for j, o in enumerate(items(l.get("ops"), f"{name}: ops", 2000), 1):
            do = o.get("do") if isinstance(o, dict) else None
            if do not in OPS:
                raise Bad(f"{name}, entry {j}: do is one of {', '.join(OPS)}.")
            keys(o, f"{name}, entry {j} ({do})", *OPS[do])
            try:
                getattr(p, do)(o)
            except Bad as e:
                raise Bad(f"{name}, entry {j} ({do}): {e}") from None
            count += 1
        f = p.a
        if l.get("clip"):  # only where the layer below has something
            if below is None:
                raise Bad(f"{name}: clip needs a layer below it.")
            f = f * below[..., None]
        else:
            below = f[..., 3].copy()
        f = f * (num(l.get("opacity", 100), "opacity", 0, 100) / 100)
        if l.get("blend", "normal") not in BLENDS:
            raise Bad(f"{name}: blend is one of {', '.join(BLENDS)}.")
        ab, as_ = done[..., 3:4], f[..., 3:4]
        if l.get("blend", "normal") != "normal":
            cb = np.where(ab > 1e-4, done[..., :3] / np.maximum(ab, 1e-4), 0)
            cs = np.where(as_ > 1e-4, f[..., :3] / np.maximum(as_, 1e-4), 0)
            m = np.clip(BLENDS[l["blend"]](cb, cs), 0, 1)
            f = np.concatenate([((1 - ab) * cs + ab * m) * as_, as_], -1)
        done = f + done * (1 - f[..., 3:4])
        said.append(name)
    im = Image.fromarray(post(shrink(done, k)))
    out.picture("to", im)
    return {"text": f"Painted {w} x {h} px: {count} step{'s' * (count != 1)} on {len(layers)} layer{'s' * (len(layers) != 1)} ({', '.join(said[:12])}).",
            "data": {"size": [w, h], "steps": count, "layers": said}, "show": "to"}
