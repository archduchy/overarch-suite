"""A flat shape (leaf, petal, feather, paper, scale, coin) bent, turned and lit into a sheet of up to 8 x 8 frames, and
new colours for it from the saved light map without rendering again. Runs only in the child process. Knows nothing of
Easel or Armature: numpy, Pillow, scipy (one distance map) and easel_base.py are all it needs.

How it works: the shape lies flat, `u` across and `v` from its root (bottom) to its tip (top). Every frame it is bent as a
real sheet would be (rolled and curled on circles, so it never stretches), turned, and laid point by point into a grid
several times finer than the frame; the nearest point wins. Kept are only side, light, slant and u, v: that is the light map.
Colour comes last. All movement is made of whole turns of one phase, so the frame after the last one IS the first one."""
from __future__ import annotations

import math
import re

import numpy as np
from PIL import Image, ImageDraw

from easel_base import TAU, Bad, Out, grid, hexa, items, keys, loop_words, mix, num, page, post, rgb, rgba, seam, shrink, smooth, spec, whole

SUN = np.array([-.46, .70, .55], np.float32) / math.sqrt(.46 ** 2 + .70 ** 2 + .55 ** 2)
TEX = 512
BENDS = ("cup", "bend", "twist", "fold", "wave")
MOTIONS = {
    # value, or [base, swing, whole turns, phase]: base + swing * sin(turns * t + phase), in degrees (wave: % of the length)
    "rock": {"cup": [62, 11, 2, 0], "bend": [42, 12, 2, 90], "twist": [0, 14, 1, 0], "drift": [14, 5],
             "turn": [{"axis": "x", "base": 14, "swing": 26, "phase": 90}, {"axis": "y", "swing": 54}, {"axis": "z", "base": 30, "swing": 20}]},
    "tumble": {"cup": [58, 9, 1, 0], "bend": [48, 9, 2, 90], "twist": [-24, 9, 1, 90], "drift": [10, 4],
               "turn": [{"axis": "y", "base": 32}, {"axis": "x", "spin": 1}, {"axis": "y", "swing": 30, "turns": 2}, {"axis": "z", "base": -36, "swing": 14}]},
    "screw": {"fold": [48, 8, 1, 0], "bend": [46, 13, 2, 0], "twist": [58, 20, 1, 90], "drift": [8, 4],
              "turn": [{"axis": "y", "spin": 1}, {"axis": "x", "swing": 16, "turns": 2}, {"axis": "z", "base": 58, "swing": 17, "phase": 90}]},
    "spin": {"cup": [40, 8, 1, 0], "bend": [30, 10, 1, 90], "drift": [7, 3],
             "turn": [{"axis": "z", "spin": 1}, {"axis": "y", "swing": 34}, {"axis": "x", "swing": 34, "phase": 90}]},
    "flutter": {"cup": [16, 8, 1, 0], "bend": [26, 14, 1, 40], "wave": [6, 0, 1, 0], "twist": [0, 24, 1, 90], "drift": [9, 4],
                "turn": [{"axis": "x", "base": 24, "swing": 22, "phase": 90}, {"axis": "y", "swing": 36}, {"axis": "z", "base": -20, "swing": 16}]},
}


# ---- the shape -----------------------------------------------------------------------------------------------------------
def outline(d: str) -> list[np.ndarray]:
    """The closed outlines of an SVG path (all its commands), curves cut into short lines."""
    tok = re.findall(r"[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", d)
    if not tok or tok[0] not in "Mm":
        raise Bad("The SVG path has to begin with M, such as “M 50 100 C 10 60 20 20 50 0 C 80 20 90 60 50 100 Z”.")
    if len(tok) > 20000:
        raise Bad("The SVG path is too long (20,000 numbers and letters are the most).")
    need = {"M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "T": 2, "A": 7, "Z": 0}
    out, now, at, start, i, cmd, last, ctrl = [], [], (0.0, 0.0), (0.0, 0.0), 0, "", "", (0.0, 0.0)

    def curve(*p):
        t = np.linspace(0, 1, 25)[1:, None]
        p = [np.array(q, float) for q in p]
        c = ((1 - t) ** 3 * p[0] + 3 * (1 - t) ** 2 * t * p[1] + 3 * (1 - t) * t * t * p[2] + t ** 3 * p[3]) if len(p) == 4 else \
            ((1 - t) ** 2 * p[0] + 2 * (1 - t) * t * p[1] + t * t * p[2])
        now.extend(map(tuple, c))
    while i < len(tok):
        if tok[i].isalpha():
            cmd = tok[i]
            i += 1
        elif cmd in "Zz" or not cmd:
            raise Bad(f"The SVG path has a number where a letter should be (near “{' '.join(tok[max(0, i - 3):i + 3])}”).")
        up, rel = cmd.upper(), cmd.islower()
        n = need[up]
        try:
            a = [float(x) for x in tok[i:i + n]]
        except ValueError:
            a = []
        if len(a) < n:
            raise Bad(f"The SVG path stops in the middle of a “{cmd}”: it needs {n} numbers.")
        i += n
        ox, oy = at if rel else (0.0, 0.0)
        if up == "Z":
            if len(now) > 2:
                out.append(np.array(now))
            now, at = [], start
        elif up == "M":
            if len(now) > 2:
                out.append(np.array(now))
            at = start = (a[0] + ox, a[1] + oy)
            now, cmd = [at], "l" if rel else "L"
        elif up in "LHV":
            at = (a[0] + ox, a[1] + oy) if up == "L" else (a[0] + ox, at[1]) if up == "H" else (at[0], a[0] + oy)
            now = now or [start]
            now.append(at)
        elif up == "A":
            now = now or [at]
            to = (a[5] + ox, a[6] + oy)
            now.extend(_arc(at, to, abs(a[0]), abs(a[1]), math.radians(a[2]), a[3] != 0, a[4] != 0))
            at = to
        else:
            now = now or [at]
            p = [(a[k] + ox, a[k + 1] + oy) for k in range(0, n, 2)]
            if up in "ST":
                p.insert(0, (2 * at[0] - ctrl[0], 2 * at[1] - ctrl[1]) if last in ("CS" if up == "S" else "QT") and last else at)
            curve(at, *p)
            ctrl, at = p[-2], p[-1]
        last = up
    if len(now) > 2:
        out.append(np.array(now))
    if not out:
        raise Bad("The SVG path encloses nothing.")
    return out


def _arc(p, q, rx, ry, phi, large, sweep) -> list:
    if p == q:
        return []
    if not rx or not ry:
        return [q]
    c, s = math.cos(phi), math.sin(phi)
    dx, dy = (p[0] - q[0]) / 2, (p[1] - q[1]) / 2
    x, y = c * dx + s * dy, -s * dx + c * dy
    k = (x / rx) ** 2 + (y / ry) ** 2
    if k > 1:
        rx, ry = rx * math.sqrt(k), ry * math.sqrt(k)
    m = max(0.0, (rx * ry) ** 2 / ((rx * y) ** 2 + (ry * x) ** 2) - 1)
    m = math.sqrt(m) * (-1 if large == sweep else 1)
    cx, cy = m * rx * y / ry, -m * ry * x / rx
    a = math.atan2((y - cy) / ry, (x - cx) / rx)
    b = math.atan2((-y - cy) / ry, (-x - cx) / rx) - a
    b += TAU if sweep and b < 0 else -TAU if not sweep and b > 0 else 0
    t = a + b * np.linspace(0, 1, max(6, int(abs(b) * 12)))[1:]
    X, Y = rx * np.cos(t) + cx, ry * np.sin(t) + cy
    return list(zip(c * X - s * Y + (p[0] + q[0]) / 2, s * X + c * Y + (p[1] + q[1]) / 2))


class Shape:
    """The flat shape: a mask in any size, its proportions, and what colouring needs (own colours, distance to the edge)."""

    def __init__(self, src: dict):
        if src.get("file", "").lower().endswith(".svg") or "svg" in src:
            text = src.get("svg") or open(src["file"], encoding="utf-8", errors="replace").read(4_000_000)
            ds = re.findall(r"\sd\s*=\s*[\"']([^\"']+)[\"']", text) if "<" in text else [text]
            if not ds:
                raise Bad("That SVG file has no path in it. Give the path's text (its d=\"...\") as `svg`.")
            self.lines = [o for d in ds[:200] for o in outline(d)]
            every = np.concatenate(self.lines)
            lo, size = every.min(0), np.ptp(every, axis=0)
            if min(size) <= 0:
                raise Bad("The shape is a line: it has no width.")
            self.lines = [(o - lo) / size for o in self.lines]
            self.pic = None
        else:
            a = rgba(src["file"])
            on = a[..., 3] > 127
            if not on.any():
                raise Bad("The picture is empty: every pixel is see-through.")
            if on.all():
                raise Bad("The picture has no see-through background, so its shape can't be told. Cut the shape out first.")
            ys, xs = np.where(on.any(1))[0], np.where(on.any(0))[0]
            self.pic = Image.fromarray(a[ys[0]:ys[-1] + 1, xs[0]:xs[-1] + 1])
            size = np.array(self.pic.size, float)
        big = float(max(size))
        self.w, self.h = float(size[0]) / big, float(size[1]) / big
        if min(self.w, self.h) < .02:
            raise Bad("The shape is too thin: one side is more than 50 times the other.")

    def mask(self, nu: int, nv: int) -> np.ndarray:
        """[nv, nu], row 0 at the root (bottom)."""
        if self.pic is not None:
            m = np.asarray(self.pic.getchannel("A").resize((nu, nv), Image.BICUBIC if nu > self.pic.width else Image.BOX)) > 127
        else:
            m = np.zeros((nv, nu), bool)
            for o in self.lines:  # a line inside another one cuts a hole
                im = Image.new("1", (nu, nv))
                ImageDraw.Draw(im).polygon([(x * (nu - 1), y * (nv - 1)) for x, y in o], fill=1)
                m ^= np.asarray(im)
        return m[::-1]

    def flat(self) -> np.ndarray:
        """[TEX, TEX, 4] uint8: own colours (white for a path) and the distance to the edge, 255 = 25 % of the width inside."""
        from scipy.ndimage import distance_transform_edt
        m = np.pad(self.mask(TEX, TEX), 1)
        far = distance_transform_edt(m, sampling=(self.h / TEX, self.w / TEX))[1:-1, 1:-1] / min(self.w, self.h)
        out = np.full((TEX, TEX, 4), 255, np.uint8)
        if self.pic is not None:
            a = np.asarray(self.pic.resize((TEX, TEX), Image.LANCZOS))[::-1]
            idx = _nearest(a[..., 3] > 200)
            out[..., :3] = a[..., :3][idx]
        out[..., 3] = (np.clip(far * 4, 0, 1) * 255).astype(np.uint8)
        return out


def _nearest(known: np.ndarray):
    """For every texel the nearest one that has a colour, so edges don't pick up the see-through part's."""
    from scipy.ndimage import distance_transform_edt
    if not known.any():
        return tuple(np.indices(known.shape))
    return tuple(distance_transform_edt(~known, return_distances=False, return_indices=True))


# ---- movement ------------------------------------------------------------------------------------------------------------
def _wave_of(v, what: str):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        v = [v, 0, 1, 0]
    if not isinstance(v, list) or not 1 <= len(v) <= 4:
        raise Bad(f"{what} is a number, or [base, swing, whole turns, phase].")
    v = list(v) + [0, 0, 1, 0][len(v):]
    return num(v[0], what, -720, 720), num(v[1], what + " swing", -720, 720), whole(v[2], what + " turns", 0, 8), num(v[3], what + " phase", -3600, 3600)


def movement(v) -> dict:
    v = v if v not in (None, "") else "tumble"
    if isinstance(v, str) and v in MOTIONS:
        v = {"like": v}
    d = dict(keys(spec(v, "motion"), "motion", "like", *BENDS, "drift", "turn", "view", "waves"))
    like = d.pop("like", None)
    if like is not None:
        if like not in MOTIONS:
            raise Bad(f"motion: “{str(like)[:30]}” is not one of {', '.join(MOTIONS)}.")
        d = {**MOTIONS[like], **d}
    out = {k: _wave_of(d.get(k, 0), k) for k in BENDS}
    out["waves"] = num(d.get("waves", 1), "waves", 0, 6)
    drift = d.get("drift", [0, 0])
    if not isinstance(drift, list) or len(drift) != 2:
        raise Bad("drift is [sideways, up and down] in percent of the length.")
    out["drift"] = [num(x, "drift", -200, 200) / 100 for x in drift]
    out["view"] = num(d.get("view", 38), "view", -90, 90)
    out["turn"] = []
    for t in items(d.get("turn", []), "turn", 8, 0):
        keys(t, "an entry of turn", "axis", "base", "swing", "turns", "phase", "spin")
        if t.get("axis") not in ("x", "y", "z"):
            raise Bad("turn: axis is x (over the tip), y (about its long axis) or z (like a wheel).")
        out["turn"].append((t["axis"], *_wave_of([t.get("base", 0), t.get("swing", 0), t.get("turns", 1), t.get("phase", 0)], "turn"),
                            whole(t.get("spin", 0), "spin (whole turns per loop)", -8, 8)))
    return out


def rot(axis: str, a: float) -> np.ndarray:
    c, s = math.cos(a), math.sin(a)
    return np.array({"x": [[1, 0, 0], [0, c, -s], [0, s, c]], "y": [[c, 0, s], [0, 1, 0], [-s, 0, c]], "z": [[c, -s, 0], [s, c, 0], [0, 0, 1]]}[axis], np.float32)


def _at(w, ph: float) -> float:
    return w[0] + w[1] * math.sin(w[2] * ph + math.radians(w[3]))


def roll(a, b, angle: float, length: float):
    """Lays the sheet's direction a on a circle, `angle` over `length`; b is the height above it. Never stretches."""
    if abs(angle) < 1e-3:
        return a, b
    r = length / angle
    q = a / r
    return np.sin(q) * (r - b), r - np.cos(q) * (r - b)


def bent(x, y, mv: dict, ph: float, w: float, h: float):
    """The sheet's points in space. x across from the middle, y along from the root."""
    r = {k: math.radians(_at(mv[k], ph)) for k in ("cup", "bend", "twist", "fold")}
    z = np.zeros_like(x)
    x, z = roll(x, z, r["cup"], w)
    if r["fold"]:
        z, x = z + np.abs(x) * math.sin(r["fold"] / 2), x * math.cos(r["fold"] / 2)
    lift = _at((mv["wave"][0], mv["wave"][1], 1, mv["wave"][3]), ph) / 100
    if lift:  # runs along the length, whole rounds per loop
        z = z + lift * np.sin(TAU * mv["waves"] * y / h - mv["wave"][2] * ph) * (.3 + .7 * y / h)
    if r["twist"]:
        a = r["twist"] * (y / h - .5)
        c, s = np.cos(a), np.sin(a)
        x, z = x * c - z * s, x * s + z * c
    y, z = roll(y - h / 2, z, r["bend"], h)
    return np.stack([x, y, z], -1)


def placed(p, mv: dict, ph: float):
    """(points, turning): turned, seen from the view's height, with the drift baked in."""
    m = np.eye(3, dtype=np.float32)
    for axis, *w, spin in mv["turn"]:
        m = rot(axis, math.radians(_at(w, ph)) + spin * ph) @ m
    m = rot("x", math.radians(-mv["view"])) @ m
    at = np.array([mv["drift"][0] * math.sin(ph), -mv["drift"][1] * math.sin(2 * ph), 0], np.float32)
    return p @ m.T + at, m


# ---- rendering -----------------------------------------------------------------------------------------------------------
def fine(cell: int, sheet: int) -> int:
    return 4 if sheet <= 1024 else 3 if sheet <= 1536 else 2


def light_map(shape: Shape, mv: dict, n: int, cell: int, cols: int, margin: float) -> dict:
    """{"s": side (0 none, 1 front, 2 back), "l": light, "g": slant, "u", "v"} for all frames, several times finer than the sheet."""
    rows = -(-n // cols)
    k = fine(cell, max(cols, rows) * cell)
    C = cell * k
    # how far it reaches in all frames together, so that it fills the cell and never touches its edge
    m = shape.mask(64, 64)
    vi, ui = np.where(m)
    x0, y0 = ((ui + .5) / 64 - .5) * shape.w, (vi + .5) / 64 * shape.h
    x0, y0 = x0.astype(np.float32), y0.astype(np.float32)
    lo, hi, stretch = np.full(2, 9e9), np.full(2, -9e9), 1.0
    e = 1 / 64
    for i in range(n):
        ph = TAU * i / n
        base = bent(x0, y0, mv, ph, shape.w, shape.h)
        p, _ = placed(base, mv, ph)
        lo, hi = np.minimum(lo, p[:, :2].min(0)), np.maximum(hi, p[:, :2].max(0))
        for q in (bent(x0 + e, y0, mv, ph, shape.w, shape.h), bent(x0, y0 + e, mv, ph, shape.w, shape.h)):
            stretch = max(stretch, float(np.linalg.norm(q - base, axis=1).max()) / e)
    pad = 1 / 64  # the 64 points of the mask lie half a step inside its edge
    mid, reach = (lo + hi) / 2, float((hi - lo).max()) + pad
    scale = C * (1 - 2 * margin) / reach
    dense = min(2600, int(math.ceil(stretch * scale * max(shape.w, shape.h) / .62)) + 2)
    nu, nv = max(8, round(dense * shape.w)), max(8, round(dense * shape.h))
    on = shape.mask(nu, nv)
    vi, ui = np.where(on)
    U, V = ((ui + .5) / nu).astype(np.float32), ((vi + .5) / nv).astype(np.float32)
    x, y = (U - .5) * shape.w, V * shape.h
    kind = np.uint8 if cell <= 160 else np.uint16
    most = np.iinfo(kind).max
    qu, qv = (U * most).astype(kind), (V * most).astype(kind)
    H, W = rows * C, cols * C
    out = {"s": np.zeros((H, W), np.uint8), "l": np.zeros((H, W), np.uint8), "g": np.zeros((H, W), np.uint8),
           "u": np.zeros((H, W), kind), "v": np.zeros((H, W), kind)}
    e = 1e-3
    size = []
    for i in range(n):
        ph = TAU * i / n
        base = bent(x, y, mv, ph, shape.w, shape.h)
        nrm = np.cross(bent(x + e, y, mv, ph, shape.w, shape.h) - base, bent(x, y + e, mv, ph, shape.w, shape.h) - base)
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
        p, turn = placed(base, mv, ph)
        nrm = nrm @ turn.T
        px = np.clip(((p[:, 0] - mid[0]) * scale + C / 2).astype(np.int32), 0, C - 1)
        py = np.clip((C / 2 - (p[:, 1] - mid[1]) * scale).astype(np.int32), 0, C - 1)
        order = np.argsort(p[:, 2], kind="stable")  # the nearest is written last, so it wins
        at = (py * C + px)[order]
        won = np.full(C * C, -1, np.int32)
        won[at] = order
        won = won.reshape(C, C)
        for dy, dx in ((0, 1), (1, 0)):  # a single gap between two points of the sheet
            gap = (won < 0) & (np.roll(won, (dy, dx), (0, 1)) >= 0) & (np.roll(won, (-dy, -dx), (0, 1)) >= 0)
            won[gap] = np.roll(won, (dy, dx), (0, 1))[gap]
        yy, xx = np.where(won >= 0)
        w = won[yy, xx]
        back = nrm[w, 2] < 0
        f = nrm[w] * np.where(back, -1, 1)[:, None].astype(np.float32)
        r, c = divmod(i, cols)
        yy, xx = yy + r * C, xx + c * C
        out["s"][yy, xx] = 1 + back
        out["l"][yy, xx] = ((f @ SUN) * .5 + .5).clip(0, 1) * 255
        out["g"][yy, xx] = f[:, 2].clip(0, 1) * 255
        out["u"][yy, xx], out["v"][yy, xx] = qu[w], qv[w]
        size.append(len(w) / (k * k))
    return {**out, "flat": shape.flat(), "info": np.array([n, cell, cols, k]), "own": np.array([shape.pic is not None]), "size": np.array(size)}


# ---- colour --------------------------------------------------------------------------------------------------------------
NAMES = ("front", "front_dark", "back", "back_dark", "tip", "root", "vein", "edge", "edge_width", "rim", "tones", "soft", "shade_from")


def darker(c):
    return mix(np.asarray(c) * .70, np.array([.29, .22, .46], np.float32), np.float32(.20))


def palette(v, own: bool) -> dict:
    d = dict(keys(spec(v or {}, "colours"), "colours", *NAMES))
    p = {k: rgb(d[k], k) for k in ("front", "front_dark", "back", "back_dark", "tip", "root", "vein", "edge", "rim") if d.get(k)}
    p["own"] = own and "front" not in p
    if p["own"]:
        p["front"] = np.ones(3, np.float32)
        p.setdefault("front_dark", np.array([.66, .58, .80], np.float32))  # multiplies the picture's own colours
        p.setdefault("back", np.array([.86, .84, .90], np.float32))
        p.setdefault("back_dark", np.array([.56, .50, .72], np.float32))
    else:
        p.setdefault("front", rgb("#7db84a"))
        p.setdefault("front_dark", darker(p["front"]))
        grey = float(p["front"] @ np.array([.3, .59, .11], np.float32))
        p.setdefault("back", mix(mix(p["front"], np.full(3, grey, np.float32), np.float32(.10)), np.ones(3, np.float32), np.float32(.22)))
        p.setdefault("back_dark", darker(p["back"]))
    p["tones"] = whole(d.get("tones", 2), "tones (0 = smooth)", 0, 5)
    if p["tones"] == 1:
        raise Bad("tones is 0 for smooth shading, or 2 to 5.")
    p["soft"] = num(d.get("soft", 4), "soft", 0, 50) / 100
    p["width"] = num(d.get("edge_width", 5), "edge_width", 0, 25) / 100
    p["from"] = num(d.get("shade_from", 34), "shade_from", -50, 95) / 100
    return p


def _lit(l, p: dict):
    """0 in the dark tone, 1 in the light one."""
    n, s, t = p["tones"], max(p["soft"], .004), p["from"]
    if not n:
        return smooth(t - .55, t + .45, l)
    if n == 2:
        return smooth(t - s, t + s, l)
    at = np.linspace(t - .28, t + .34, n - 1)
    return sum(smooth(a - s, a + s, l) for a in at) / (n - 1)


def paint(m: dict, p: dict) -> list[np.ndarray]:
    """The finished frames, uint8 RGBA."""
    n, cell, cols, k = (int(x) for x in m["info"])
    C, flat = cell * k, m["flat"].astype(np.float32) / 255
    most = np.iinfo(m["u"].dtype).max
    out = []
    for i in range(n):
        r, c = divmod(i, cols)
        cut = (slice(r * C, (r + 1) * C), slice(c * C, (c + 1) * C))
        side = m["s"][cut]
        yy, xx = np.where(side > 0)
        s = side[yy, xx]
        l = m["l"][cut][yy, xx].astype(np.float32) / 127.5 - 1
        g = m["g"][cut][yy, xx].astype(np.float32) / 255
        u, v = m["u"][cut][yy, xx].astype(np.float32) / most, m["v"][cut][yy, xx].astype(np.float32) / most
        tex = flat[(v * (TEX - 1)).astype(np.int32), (u * (TEX - 1)).astype(np.int32)]
        back = (s == 2)
        t = _lit(l + .018 * np.sin(v * 8 + u * 5), p)  # the edge of a tone is drawn by hand, not by a ruler
        front = mix(p["front_dark"], p["front"], t)
        rear = mix(p["back_dark"], p["back"], np.asarray(_lit(l - .08, p)))
        col = np.where(back[:, None], rear, front)
        if p["own"]:
            col = col * tex[:, :3]
        shade = (.72 + .28 * t)[:, None]
        if "root" in p:
            col = mix(col, p["root"] * shade, .85 * smooth(.42, .02, v + .05 * np.cos(u * 17)))
        if "tip" in p:
            col = mix(col, p["tip"] * shade, .88 * smooth(.45, .98, v + .05 * np.sin(u * 9)))
        far = tex[:, 3] / 4  # distance to the edge, in widths
        if "vein" in p:
            mid = np.exp(-((u - .5) / .022) ** 2) * smooth(.98, .80, v)
            w = np.abs(u - .5) * 2
            ribs = np.exp(-((((v * 6.5 - w * 1.5) % 1) - .5) / .085) ** 2) * smooth(.05, .2, w) * smooth(.02, .10, far) * smooth(.97, .85, v)
            col = mix(col, p["vein"] * shade, np.where(back, .5, 1) * np.maximum(.85 * mid, .42 * ribs))
        if "edge" in p:
            col = mix(col, p["edge"] * shade, smooth(p["width"] * 1.15, p["width"] * .85, far))
        if "rim" in p:
            col = mix(col, p["rim"], .85 * smooth(.62, .30, g) * smooth(.05, .30, l))
        a = np.zeros((C, C, 4), np.float32)
        a[yy, xx, :3], a[yy, xx, 3] = np.clip(col, 0, 1), 1
        out.append(post(shrink(a, k)))
    return out


# ---- the two calls -------------------------------------------------------------------------------------------------------
def sheet(a: dict, out: Out) -> dict:
    n, size = a.get("frames", 64), a.get("size", 1024)
    cols = a.get("cols") or grid(n)
    rows = -(-n // cols)
    if size % max(cols, rows):
        raise Bad(f"{size} px don't divide evenly by {max(cols, rows)} cells. Take 1024, 512 or 256.")
    cell = size // max(cols, rows)
    if cell < 16:
        raise Bad(f"The cells would be only {cell} px wide. Take fewer frames or a larger size.")
    shape, mv = Shape(a["shape"]), movement(a.get("motion"))
    p = palette(a.get("colours"), shape.pic is not None)
    m = light_map(shape, mv, n, cell, cols, a.get("margin", 6) / 100)
    np.savez_compressed(out.path("map_to", ".npz"), **m)
    return _finish(m, p, a, out, "Rendered")


def recolour(a: dict, out: Out) -> dict:
    """Several colourings of one saved light map; nothing is rendered again."""
    try:
        with np.load(a["map"], allow_pickle=False) as z:
            m = {k: z[k] for k in ("s", "l", "g", "u", "v", "flat", "info", "own", "size")}
        n, cell, cols, k = (int(x) for x in m["info"])
        if not (1 <= n <= 256 and 1 <= cell <= 2048 and m["s"].shape == (-(-n // cols) * cell * k, cols * cell * k) == m["u"].shape):
            raise ValueError
    except (OSError, ValueError, KeyError, ZeroDivisionError):
        raise Bad("That is not a light map of shape_sheet (.npz).") from None
    return _finish(m, palette(a.get("colours"), bool(m["own"][0])), a, out, "Recoloured from the light map")


def _finish(m: dict, p: dict, a: dict, out: Out, did: str) -> dict:
    fs = paint(m, p)
    n, cell, cols, _ = (int(x) for x in m["info"])
    ms = a.get("ms", 33)
    said = out.movie(fs, ms, cols)
    s = seam(fs)
    edge = max(int(max(f[0, :, 3].max(), f[-1, :, 3].max(), f[:, 0, 3].max(), f[:, -1, 3].max())) for f in fs)
    size = m["size"]
    thin = int(size.argmin())
    out.look(page(fs, 16, title=f"{n} frames of {cell} px, {'its own colours' if p['own'] else hexa(p['front'])}"))
    text = (f"{did}: {n} frames of {cell} x {cell} px, {cols} columns. Loop: {loop_words(s)}. "
            + ("No frame touches its cell's edge. " if not edge else "A frame touches its cell's edge: take a larger margin. ")
            + f"Thinnest is frame {thin + 1}, {size[thin] / size.max() * 100:.0f} % of the largest.")
    return {"text": text, "data": {**said, "loop": s, "thinnest": {"frame": thin + 1, "percent": round(float(size[thin] / size.max() * 100))}, "touches_edge": bool(edge)}}
