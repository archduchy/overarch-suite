"""inbetween (cut-outs moved from one drawing to the next along given paths), onion (before and after shown faintly, with
the arcs things move along) and loop_make (hides the seam of a loop). Runs only in the child process."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from easel_base import Bad, Out, font, frames, items, keys, loop_words, num, numbers, on, over, page, post, pre, rgba, seam, smooth, spec, step

EASES = {
    "linear": lambda t: t, "in": lambda t: t * t, "out": lambda t: 1 - (1 - t) ** 2, "in-out": lambda t: t * t * (3 - 2 * t),
    "overshoot": lambda t: 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2, "hold": lambda t: float(t >= 1),
}


# ---- inbetween -----------------------------------------------------------------------------------------------------------
def way(points: list, bends=24) -> callable:
    """A smooth line through the points; asked with 0 to 1 it answers the place, evenly along its length."""
    p = np.array(points, float)
    if len(p) == 2 or np.allclose(p, p[0]):
        return lambda t: p[0] + (p[-1] - p[0]) * t
    q = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]])
    t = np.linspace(0, 1, bends, endpoint=False)[:, None]
    out = [.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3) for a, b, c, d in zip(q, q[1:], q[2:], q[3:])]
    line = np.concatenate([*out, p[-1:]])
    far = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])

    def at(s):  # beyond the ends (overshoot) it goes straight on
        d = s * far[-1]
        if s > 1:
            v = line[-1] - line[-2]
            return line[-1] + v / (np.linalg.norm(v) + 1e-9) * (d - far[-1])
        return np.array([np.interp(d, far, line[:, 0]), np.interp(d, far, line[:, 1])])
    return at


class Part:
    def __init__(self, d: dict, shape, n: int):
        keys(d, "a part", "name", "area", "area_b", "pivot", "to", "via", "turn", "scale", "bend", "along", "length", "start", "end", "ease", "layer", "layer_b")
        self.name = str(d.get("name") or f"part {n}")[:40]
        self.own = None  # (first, second) from pictures of the part alone: nothing is cut out then
        if d.get("layer"):
            self.own = [pre(rgba(d["layer"])), pre(rgba(d["layer_b"])) if d.get("layer_b") else None]
            if any(x is not None and x.shape[:2] != shape[:2] for x in self.own):
                raise Bad(f"{self.name}: its layer needs the same size as the drawings.")
            self.a, self.b = self.own[0][..., 3] > 0, None
        else:
            if d.get("layer_b"):
                raise Bad(f"{self.name}: layer_b needs layer too.")
            self.a = area(d.get("area"), shape, self.name)
            self.b = area(d["area_b"], shape, self.name) if d.get("area_b") else None
        ys, xs = np.where(self.a)
        if not len(xs):
            raise Bad(f"{self.name}: its area is empty.")
        self.p0 = np.array(numbers(d["pivot"], 2, "pivot") if "pivot" in d else [xs.mean(), ys.mean()], float)
        p1 = numbers(d["to"], 2, "to") if "to" in d else self.p0
        self.path = way([self.p0, *[numbers(v, 2, "via") for v in items(d.get("via", []), "via", 30, 0)], p1])
        self.turn = math.radians(num(d.get("turn", 0), "turn", -3600, 3600))
        s = d.get("scale", 1)
        self.scale = np.array(numbers(s, 2, "scale", .02, 50) if isinstance(s, list) else [num(s, "scale", .02, 50)] * 2)
        self.bend = math.radians(num(d.get("bend", 0), "bend", -300, 300))
        far = np.stack([xs - self.p0[0], ys - self.p0[1]], 1)
        tip = far[np.hypot(*far.T).argmax()]
        self.along = math.radians(num(d["along"], "along", -360, 360)) if "along" in d else math.atan2(tip[1], tip[0])
        self.length = num(d.get("length") or max(4.0, float((far @ [math.cos(self.along), math.sin(self.along)]).max())), "length", 1, 1e5)
        self.t0, self.t1 = num(d.get("start", 0), "start", 0, 1), num(d.get("end", 1), "end", 0, 1)
        if self.t1 <= self.t0:
            raise Bad(f"{self.name}: end has to be after start (both from 0 to 1).")
        if d.get("ease", "in-out") not in EASES:
            raise Bad(f"{self.name}: ease is one of {', '.join(EASES)}.")
        self.ease = EASES[d.get("ease", "in-out")]

    def pose(self, t: float) -> dict:
        s = float(self.ease(min(1.0, max(0.0, (t - self.t0) / (self.t1 - self.t0)))))
        return {"at": self.path(s), "turn": self.turn * s, "scale": np.maximum(self.scale ** s, .01), "bend": self.bend * s}

    def back(self, p: dict, x, y):
        """Where the place (x, y) of the finished frame lies in the part at rest, from its pivot."""
        x, y = x - p["at"][0], y - p["at"][1]
        c, s = math.cos(p["turn"]), math.sin(p["turn"])
        x, y = (x * c + y * s) / p["scale"][0], (-x * s + y * c) / p["scale"][1]
        if abs(p["bend"]) < 1e-4:
            return x, y
        c, s = math.cos(self.along), math.sin(self.along)
        u, v = x * c + y * s, -x * s + y * c  # along the part, across it
        r = self.length / p["bend"]
        g = math.copysign(1, r)
        a = np.arctan2(u * g, (r - v) * g)
        ring = r - g * np.hypot(u, r - v)
        # up to the pivot straight, then on the circle, beyond the tip straight again
        e, big = p["bend"], abs(p["bend"])
        eu, ev = u - math.sin(e) * r, v - (r - math.cos(e) * r)
        tu, tv = eu * math.cos(e) + ev * math.sin(e), -eu * math.sin(e) + ev * math.cos(e)
        on_ring = (a * g >= 0) & (a * g <= big) & (np.abs(ring) < abs(r))
        past = ~on_ring & (tu > 0) & (np.abs(tv) < self.length)
        U = np.where(on_ring, a * r, np.where(past, self.length + tu, np.minimum(u, 0)))
        V = np.where(on_ring, ring, np.where(past, tv, np.where(u <= 0, v, 1e6)))
        return U * c - V * s, U * s + V * c

    def there(self, p: dict, x, y):
        """The way back: a place of the part at rest (from its pivot) in the finished frame."""
        if abs(p["bend"]) >= 1e-4:
            c, s = math.cos(self.along), math.sin(self.along)
            u, v = x * c + y * s, -x * s + y * c
            r = self.length / p["bend"]
            a = np.clip(u, 0, self.length) / r
            rest = u - np.clip(u, 0, self.length)
            U, V = np.sin(a) * (r - v) + rest * np.cos(a), r - np.cos(a) * (r - v) + rest * np.sin(a)
            x, y = U * c - V * s, U * s + V * c
        x, y = x * p["scale"][0], y * p["scale"][1]
        c, s = math.cos(p["turn"]), math.sin(p["turn"])
        return x * c - y * s + p["at"][0], x * s + y * c + p["at"][1]


def area(v, shape, name: str) -> np.ndarray:
    """[x, y, width, height] or a list of corners [[x, y], ...] -> a mask."""
    if not isinstance(v, list) or not v:
        raise Bad(f"{name} needs `area`: [x, y, width, height], or its outline as [[x, y], [x, y], ...] in px of the drawing.")
    im = Image.new("1", (shape[1], shape[0]))
    d = ImageDraw.Draw(im)
    if isinstance(v[0], list):
        d.polygon([tuple(numbers(p, 2, "a corner")) for p in items(v, "area", 2000, 3)], fill=1)
    else:
        x, y, w, h = numbers(v, 4, "area")
        d.rectangle([x, y, x + w - 1, y + h - 1], fill=1)
    return np.asarray(im)


def sample(f: np.ndarray, x, y, near: bool) -> np.ndarray:
    """The picture (weighted with alpha) at any places; outside it there is nothing."""
    h, w = f.shape[:2]
    if near:
        i, j = np.floor(x + .5).astype(np.int32), np.floor(y + .5).astype(np.int32)
        ok = (i >= 0) & (j >= 0) & (i < w) & (j < h)
        out = np.zeros((*x.shape, 4), np.float32)
        out[ok] = f[j[ok], i[ok]]
        return out
    x, y = np.clip(x, -2, w + 1), np.clip(y, -2, h + 1)
    i, j = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    fx, fy = (x - i).astype(np.float32), (y - j).astype(np.float32)
    out = np.zeros((*x.shape, 4), np.float32)
    for dj, di, k in ((0, 0, (1 - fx) * (1 - fy)), (0, 1, fx * (1 - fy)), (1, 0, (1 - fx) * fy), (1, 1, fx * fy)):
        a, b = i + di, j + dj
        ok = (a >= 0) & (b >= 0) & (a < w) & (b < h)
        out += np.where(ok, k, 0)[..., None] * f[np.clip(b, 0, h - 1), np.clip(a, 0, w - 1)]
    return out


def is_pixel(fs) -> bool:
    """True pixel art: no half see-through pixel and few colours."""
    for f in fs[:6]:
        a = f[..., 3]
        if ((a > 0) & (a < 255)).any() or len(np.unique(f[a > 0][:, :3].astype(np.uint32) @ [65536, 256, 1])) > 64:
            return False
    return True


def inbetween(a: dict, out: Out) -> dict:
    A8, B8 = rgba(a["a"]), rgba(a["b"])
    if A8.shape != B8.shape:
        raise Bad(f"The two drawings need one size. They are {A8.shape[1]} x {A8.shape[0]} and {B8.shape[1]} x {B8.shape[0]} px.")
    n = a.get("frames", 8)
    if A8.shape[0] * A8.shape[1] * n > 60_000_000:
        raise Bad("That many frames of this size need too much memory. Take fewer or smaller ones.")
    near = a.get("pixel") if a.get("pixel") is not None else is_pixel([A8, B8])
    parts = [Part(d, A8.shape, i) for i, d in enumerate(items(spec(a["parts"], "parts"), "parts", 40), 1)]
    w0, w1 = numbers(a.get("change", [.35, .65]), 2, "change", 0, 1)
    A, B = pre(A8), pre(B8)
    h, w = A.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    ends, cutA, cutB, takenA, takenB = [], [], [], np.zeros((h, w), bool), np.zeros((h, w), bool)
    for p in reversed(parts):  # a later part lies on top, so it owns what both areas cover
        end = p.pose(1)
        if p.own:
            ends.insert(0, end)
            cutA.insert(0, p.own[0])
            cutB.insert(0, p.own[1])
            continue
        mb = p.b
        if mb is None:  # what belongs to it in the second drawing: where the movement brings its shape, and a little round it
            u, v = p.back(end, xx, yy)
            mb = sample(A * (p.a & ~takenA)[..., None], u + p.p0[0], v + p.p0[1], near)[..., 3] > .02
            if (g := 0 if near else max(1, round(max(h, w) * .012))):
                mb = np.asarray(Image.fromarray(mb).convert("L").filter(ImageFilter.MaxFilter(2 * g + 1))) > 0
        ma, mb = p.a & ~takenA, mb & ~takenB
        takenA |= ma
        takenB |= mb
        ends.insert(0, end)
        cutA.insert(0, A * ma[..., None])
        cutB.insert(0, B * mb[..., None])
    restA = np.where(takenA[..., None], np.where(takenB[..., None], 0, B), A)  # what a part uncovers comes from the other drawing
    restB = np.where(takenB[..., None], np.where(takenA[..., None], 0, A), B)
    hole = int((takenA & takenB & (A[..., 3] > 0) & (B[..., 3] > 0)).sum())
    layers = any(p.own for p in parts)
    out_f, fit = [], []
    for i in range(n):
        if not layers and i in (0, n - 1):
            out_f.append(B8 if i else A8)
            continue
        t = i / (n - 1)
        k = whole_k = float(t >= (w0 + w1) / 2) if near else float(smooth(w0, max(w1, w0 + 1e-3), t))
        f = restA + (restB - restA) * k
        for p, end, ca, cb in zip(parts, ends, cutA, cutB):
            pose = p.pose(t)
            k = 0.0 if cb is None else whole_k  # a part drawn once stays that drawing
            u, v = p.back(pose, xx, yy)
            pic = sample(ca, u + p.p0[0], v + p.p0[1], near) * (1 - k) if k < 1 else 0
            if k > 0:
                x, y = p.there(end, u, v)
                pic = pic + sample(cb, x, y, near) * k
            f = over(f, pic)
        out_f.append(post(f))
    for p, end, ca, cb in zip(parts, ends, cutA, cutB):  # how well the moved cut-out lands on the second drawing
        if cb is None:
            continue
        u, v = p.back(end, xx, yy)
        m = sample(ca, u + p.p0[0], v + p.p0[1], near)
        same = np.abs(m - (cb if p.own else B)).max(-1) < .22  # the same colour in the same place
        m = m[..., 3] > .5
        fit.append({"part": p.name, "fit": round(float((m & same).sum() / max(1, m.sum())) * 100)})
    said = out.movie(out_f, a.get("ms", 83), a.get("cols"), edges=not near)
    steps = [round(step(x, y), 1) for x, y in zip(out_f, out_f[1:])]
    out.look(page(out_f, 16, title=f"{n} frames, {len(parts)} moving part{'s' * (len(parts) > 1)}", pixel=near))
    bad = [f"{x['part']} ({x['fit']} %)" for x in fit if x["fit"] < 70]
    text = (f"{n} frames. " + ("The parts come from their own layers, laid over the two drawings and moved along your paths; " if layers else
                               "The first and last are your two drawings unchanged. Between them the parts are cut out and moved along your paths; ")
            + ("" if all(p.own and p.own[1] is None for p in parts) and np.array_equal(A8, B8) else f"{'the picture switches in the middle (pixel art, no new colours)' if near else 'the picture blends in the middle'}: ") + f"nothing is redrawn, so check hands, faces and overlaps. "
            + (f"These don't land where the second drawing has them, so correct to, turn, scale or area: {', '.join(bad)}. " if bad else "Every part lands on its place in the second drawing. " if fit else "")
            + (f"{hole:,} px lie under a moving part in both drawings, so nothing is known there: they stay see-through when uncovered. Give the part its own `layer` picture to avoid that. " if hole else "")
            + f"Change from frame to frame in %: {', '.join(map(str, steps[:40]))}.")
    return {"text": text, "data": {**said, "parts": fit, "steps": steps, "uncovered_px": hole, "pixel": bool(near)}}


# ---- onion ---------------------------------------------------------------------------------------------------------------
BEFORE, AFTER = (255, 122, 89), (86, 156, 255)
LINES = ((255, 209, 82), (126, 230, 150), (240, 130, 220), (130, 220, 245), (255, 150, 90), (200, 180, 255))


def follow(fs: list, start: int, x: float, y: float) -> tuple[list, list]:
    """The place of one spot in every frame, by looking for the same little picture near its last place. (places, how alike)."""
    h, w = fs[0].shape[:2]
    small = max(1, math.ceil(max(h, w) / 240))
    g = []
    for f in fs:
        p = pre(f)
        q = np.concatenate([p[..., :3] + (1 - p[..., 3:4]) * .5, p[..., 3:4]], -1)[:h // small * small, :w // small * small]
        g.append(q.reshape(h // small, small, w // small, small, 4).mean((1, 3)))
    H, W = g[0].shape[:2]
    r, s = max(3, round(max(H, W) * .035)), max(4, round(max(H, W) * .09))
    cx, cy = min(W - 1, int(x / small)), min(H - 1, int(y / small))
    while r < max(H, W) * .12 and g[start][max(0, cy - r + 1):cy + r, max(0, cx - r + 1):cx + r].std((0, 1)).max() < .09:
        r += 1  # a spot of one colour looks alike everywhere: take in its edge
    at, like = [None] * len(fs), [0.0] * len(fs)

    def patch(k, cx, cy):
        q = np.pad(g[k], ((r, r), (r, r), (0, 0)), mode="edge")
        return q[cy:cy + 2 * r + 1, cx:cx + 2 * r + 1]
    x0, y0 = min(W - 1, int(x / small)), min(H - 1, int(y / small))
    first = patch(start, x0, y0)
    at[start], like[start] = (x0, y0), 1.0
    for way_ in (range(start + 1, len(fs)), range(start - 1, -1, -1)):
        cx, cy, ref, v = x0, y0, first, (0, 0)
        for k in way_:
            best = None
            gx, gy = cx + v[0], cy + v[1]
            for yy in range(max(0, gy - s), min(H, gy + s + 1)):
                for xx in range(max(0, gx - s), min(W, gx + s + 1)):
                    if (yy + xx) % 2 and max(H, W) > 160:
                        continue
                    p = patch(k, xx, yy)
                    d = float(np.abs(p - ref).mean()) * .5 + float(np.abs(p - first).mean()) * .5 + .0004 * math.hypot(xx - gx, yy - gy)
                    if best is None or d < best[0]:
                        best = (d, xx, yy)
            if best is None:
                break
            v = (best[1] - cx, best[2] - cy)
            cx, cy = best[1], best[2]
            ref = patch(k, cx, cy)
            at[k], like[k] = (cx, cy), max(0.0, 1 - best[0] * 5)
    return [((p[0] + .5) * small, (p[1] + .5) * small) if p else None for p in at], like


def onion(a: dict, out: Out) -> dict:
    fs, _ = frames(a["src"])
    n, i = len(fs), a["frame"] - 1
    if not 0 <= i < n:
        raise Bad(f"There are {n} frames, frame {i + 1} is not among them.")
    before, after, by, loop = a.get("before", 2), a.get("after", 2), a.get("every", 1), a.get("loop", False)
    h, w = fs[0].shape[:2]
    k = max(1, round(900 / max(h, w))) if max(h, w) < 900 else 1
    near = is_pixel(fs)
    im = Image.new("RGBA", (w, h), (236, 238, 243, 255) if a.get("light") else (30, 32, 40, 255))
    shown = []
    for side, count, tint in ((-1, before, BEFORE), (1, after, AFTER)):
        for c in range(count, 0, -1):
            j = i + side * c * by
            if loop:
                j %= n
            if not 0 <= j < n or j == i:
                continue
            f = fs[j].astype(np.float32)
            f[..., :3] = f[..., :3] * .35 + np.array(tint) * .65
            f[..., 3] *= .46 * (1 - (c - 1) / (count + 1))
            im.alpha_composite(Image.fromarray(f.astype(np.uint8)))
            shown.append(j + 1)
    top = fs[i].copy()
    top[..., 3] = (top[..., 3] * .92).astype(np.uint8)
    im.alpha_composite(Image.fromarray(top))
    im = im.convert("RGB").resize((w * k, h * k), Image.NEAREST if near else Image.BICUBIC)
    d = ImageDraw.Draw(im)
    lines, said = [], []
    if a.get("arcs"):
        for v in items(spec(a["arcs"], "arcs"), "arcs", 12):
            lines.append(("given", [tuple(numbers(p, 2, "a point")) for p in items(v, "an arc", 240, 2)], None))
    for v in items(spec(a.get("follow") or [], "follow"), "follow", 6, 0):
        x, y = numbers(v, 2, "a place to follow")
        if not (0 <= x < w and 0 <= y < h):
            raise Bad(f"The place {x:g}, {y:g} lies outside the {w} x {h} px frame.")
        if not fs[i][max(0, int(y) - 2):int(y) + 3, max(0, int(x) - 2):int(x) + 3, 3].any():
            raise Bad(f"At {x:g}, {y:g} nothing is drawn in frame {i + 1}, so there is nothing to follow.")
        at, like = follow(fs, i, x, y)
        lines.append((f"{x:g}, {y:g}", at, like))
    if not lines:
        c = []
        yy, xx = np.mgrid[0:h, 0:w]
        for f in fs:
            s = float(f[..., 3].sum())
            c.append((float((f[..., 3] * xx).sum() / s), float((f[..., 3] * yy).sum() / s)) if s else None)
        lines.append(("middle of the drawing", c, None))
    for (name, at, like), colour in zip(lines, LINES * 3):
        pts = [((p[0] + (.5 if like is None else 0)) * k, (p[1] + (.5 if like is None else 0)) * k) for p in at if p]
        if loop and len(pts) > 2:
            pts.append(pts[0])
        if len(pts) > 1:
            d.line(pts, fill=(12, 13, 16), width=max(4, k + 3))
            d.line(pts, fill=colour, width=max(2, k + 1))
        for q, p in enumerate(at):
            if p:
                x, y = pts[sum(1 for z in at[:q] if z)]
                r = 6 if q == i else 3
                d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255) if q == i else colour, outline=(12, 13, 16))
        gaps = [math.dist(p, q) for p, q in zip(at, at[1:]) if p and q]
        turns = kinks(at)
        lost = [q + 1 for q, x in enumerate(like or []) if x < .55]
        said.append({"line": name, "points": [[round(p[0], 1), round(p[1], 1)] if p else None for p in at], "steps_px": [round(g, 1) for g in gaps],
                     "kinks_at": turns, **({"unsure_at": lost} if like else {})})
    f = font(14)
    d.text((10, 8), f"frame {i + 1} of {n}", (20, 22, 28) if a.get("light") else (240, 241, 245), f)
    d.text((10, 27), "before", BEFORE, f)
    d.text((64, 27), "after", AFTER, f)
    out.picture("to", im)
    text = f"Frame {i + 1} of {n}, faintly with it {', '.join(map(str, sorted(shown))) or 'no other'} (orange before, blue after)."
    for s in said:
        g = s["steps_px"]
        text += (f" Line “{s['line']}”: steps {min(g, default=0):g} to {max(g, default=0):g} px" + (f", sharp turns at frame {', '.join(map(str, s['kinks_at'][:12]))}" if s["kinks_at"] else ", a clean arc")
                 + (f", not sure at frame {', '.join(map(str, s['unsure_at'][:12]))}" if s.get("unsure_at") else "") + ".")
    return {"text": text, "data": {"frames": n, "shown": sorted(shown), "lines": said}, "show": "to"}


def kinks(at: list) -> list[int]:
    """Frames where the way turns by more than 60 degrees although it moves: a jerk, or a meant change of direction."""
    out = []
    gaps = [math.dist(p, q) for p, q in zip(at, at[1:]) if p and q]
    least = max(.75, .35 * (float(np.median(gaps)) if gaps else 0))
    for q in range(1, len(at) - 1):
        a, b, c = at[q - 1:q + 2]
        if a and b and c:
            u, v = np.subtract(b, a), np.subtract(c, b)
            m = float(np.hypot(*u) * np.hypot(*v))
            if min(np.hypot(*u), np.hypot(*v)) > least and u @ v / m < .5:
                out.append(q + 1)
    return out


# ---- loop_make -----------------------------------------------------------------------------------------------------------
def _mix(a: np.ndarray, b: np.ndarray, k: float) -> np.ndarray:
    if k <= 0 or k >= 1:
        return a if k <= 0 else b
    return post(pre(a) * (1 - k) + pre(b) * k)


def _double(pairs: list) -> float:
    """How much of a double picture the blending makes, in %: pictures that differ, mixed half and half, are the worst."""
    return sum(4 * k * (1 - k) * step(a, b) for a, b, k in pairs) / max(1, len(pairs))


def _cut(fs, least: int):
    """The stretch whose end runs best into its beginning."""
    n, small = len(fs), []
    q = max(1, max(fs[0].shape[:2]) // 96)
    for f in fs:
        small.append(pre(f[::q, ::q]))
    best = None
    for i in range(0, n - least + 1):
        for j in range(i + least - 1, n):
            d = float(np.abs(small[j] - small[i]).mean())
            if j + 1 < n:  # the frame that really came next is the one the first should look like
                d = float(np.abs(small[(j + 1)] - small[i]).mean())
            d *= 1 + .15 * (n - (j - i + 1)) / n
            if best is None or d < best[0] - 1e-9:
                best = (d, i, j)
    return best[1], best[2]


def loop_make(a: dict, out: Out) -> dict:
    fs, ms = frames(a["src"])
    n = len(fs)
    if n < 4:
        raise Bad(f"A loop needs at least 4 frames, there are {n}.")
    ms = a.get("ms") or ms or 83
    near = a.get("pixel") if a.get("pixel") is not None else is_pixel(fs)
    was, how = seam(fs), a.get("how", "auto")
    tries = {}

    def times(idx):
        return [ms[i] for i in idx] if isinstance(ms, list) else ms

    def cut():
        i, j = _cut(fs, max(3, math.ceil(n * .6)))
        return fs[i:j + 1], times(range(i, j + 1)), 0.0, f"kept frames {i + 1} to {j + 1}, whose end runs best into their beginning"

    def blend():
        k = a.get("overlap") or max(2, round(n * .25))
        if k > n // 2:
            raise Bad(f"overlap can be at most half the frames ({n // 2}).")
        w = [float(smooth(0, 1, (i + 1) / (k + 1))) for i in range(k)]
        made = [_mix(fs[n - k + i], fs[i], w[i]) for i in range(k)] + fs[k:n - k]
        return made, times(range(n - k)), _double([(fs[n - k + i], fs[i], w[i]) for i in range(k)]), f"the last {k} frames fade into the first {k}, so it is {k} frames shorter"

    def shift():
        w = [math.sin(math.pi * i / n) ** 2 for i in range(n)]
        pairs = [(fs[(i + n // 2) % n], fs[i], w[i]) for i in range(n)]
        return [_mix(*p) for p in pairs], times(range(n)), _double(pairs), "two copies half a loop apart, each faded out where it has its seam"

    def pingpong():
        idx = [*range(n), *range(n - 2, 0, -1)]
        return [fs[i] for i in idx], times(idx), 0.0, "forward and then backward, so nothing jumps, but the movement turns back"
    ways = {"cut": cut, "blend": blend, "shift": shift, "pingpong": pingpong}
    if how == "auto":
        if was["ratio"] <= 1.35:
            best, made = "none", (fs, times(range(n)), 0.0, "nothing had to be done")
        else:
            for w in ("cut",) if near else ("cut", "blend", "shift"):
                m = ways[w]()
                s = seam(m[0])
                tries[w] = {"ratio": s["ratio"], "double": round(m[2], 1), "score": round(max(0, s["ratio"] - 1) * 30 + m[2] + (n - len(m[0])) / n * 12, 1)}
                tries[w]["made"] = m
            best = min(tries, key=lambda w: tries[w]["score"])
            made = tries[best]["made"]
            for t in tries.values():
                t.pop("made")
    else:
        if near and how in ("blend", "shift"):
            raise Bad(f"These frames are pixel art: {how} would mix new colours into them. Take cut or pingpong, or say pixel: false.")
        best, made = how, ways[how]()
    got, ms, double, words = made
    now = seam(got)
    said = out.movie(got, ms, a.get("cols"), edges=not near)
    # the look: the frames round the seam, before and after
    row = [*fs[-3:], *fs[:3]], [*got[-3:], *got[:3]]
    out.look(_seam_page(row, was, now, near))
    good = "clean" if now["ratio"] <= 1.35 and double < 12 else "usable" if now["ratio"] <= 2 and double < 30 else "poor"
    text = (f"Done by {best}: {words}. The step back to the first frame was {was['ratio']} times a usual step, now {now['ratio']}: {loop_words(now)}. "
            + (f"Where two pictures are mixed they differ by {double:.0f} %{', which shows as a double picture' if double >= 12 else ''}. " if double else "") + f"Verdict: {good}."
            + (" Pixel art, so only cutting was tried; pingpong is the other way without new colours." if near and how == "auto" and best == "cut" else ""))
    return {"text": text, "data": {**said, "how": best, "before": was, "after": now, "double": round(double, 1), "verdict": good, **({"tried": tries} if tries else {})}}


def _seam_page(rows, was, now, near) -> Image.Image:
    h, w = rows[0][0].shape[:2]
    cell = 180 // w * w if near and w <= 180 else 180
    ch = max(1, round(h * cell / w))
    im = Image.new("RGB", (6 * (cell + 8) + 24, 2 * (ch + 34) + 6), (18, 19, 24))
    d = ImageDraw.Draw(im)
    for r, (fs, name, s) in enumerate(zip(rows, ("before", "after"), (was, now))):
        y = r * (ch + 34)
        d.text((8, y + 6), f"{name}: the last three frames, then the first three (seam {s['ratio']} x a usual step)", (240, 241, 245), font(14))
        for c, f in enumerate(fs):
            im.paste(on(f, (27, 29, 36)).resize((cell, ch), Image.NEAREST if near else Image.LANCZOS), (8 + c * (cell + 8) + (16 if c > 2 else 0), y + 28))
        d.line([(3 * (cell + 8) + 12, y + 28), (3 * (cell + 8) + 12, y + 28 + ch)], fill=(255, 209, 82), width=2)
    return im
