"""Smoke, fire, water and lightning as stylised, looping shapes: clear silhouettes in a few flat tones. Drawn from rules, not
a physical simulation. One seed always gives the same frames. Runs only in the child process.

Why the loops close: every puff, drop and wave goes through a whole number of lives or periods in the loop, so the time just
after the last frame is the time of the first."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw

from easel_base import TAU, Bad, Out, items, loop_words, mix, page, post, rgb, seam, shrink, smooth
from easel_near import distance

SHAPES = {"smoke": ("column", "burst"), "fire": ("flame", "ball"), "water": ("surface", "fountain"), "lightning": ("bolt", "orb")}
COLOURS = {  # from the outermost, darkest tone to the innermost, lightest one
    "smoke": ("#4a4c5e", "#75788c", "#a5a9b9", "#d5d8e0", "#f3f4f7"),
    "fire": ("#b8242c", "#ea4b26", "#fb8a28", "#ffc93f", "#fff3b8"),
    "water": ("#1c4f9c", "#2c7fd0", "#51b2ea", "#9adff6", "#f0fcff"),
    "lightning": ("#5a39c8", "#7f6cf2", "#a9b6ff", "#dfeaff", "#ffffff"),
}


class Noise:
    """Soft noise that repeats every `per` cells in both directions."""

    def __init__(self, rng, per: int):
        self.per, self.g = per, rng.random((per, per)).astype(np.float32) * 2 - 1

    def __call__(self, x, y):
        i, j = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
        u, v = (x - i).astype(np.float32), (y - j).astype(np.float32)
        u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
        p, g = self.per, self.g
        a, b, c, d = g[j % p, i % p], g[j % p, (i + 1) % p], g[(j + 1) % p, i % p], g[(j + 1) % p, (i + 1) % p]
        return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v


def balls(X, Y, list_) -> np.ndarray:
    """Round lumps melted into one field: 1 in the middle of a lump, 0 at its edge, below outside."""
    f = np.full(X.shape, -1.0, np.float32)
    for x, y, r in list_:
        if r <= .002:
            continue
        d = 1 - np.sqrt((X - x) ** 2 + (Y - y) ** 2) / r
        k = .22  # a smooth union, so neighbours flow together
        h = np.clip(.5 + .5 * (d - f) / k, 0, 1)
        f = f + (d - f) * h + k * h * (1 - h) * .5
    return f


# ---- the kinds: each gives a field, positive inside; the tones are cut at rising heights of it ---------------------------------
def smoke_column(X, Y, t, s):
    out = []
    for b in s["puffs"]:
        age = (t * b["lives"] + b["born"]) % 1
        rise = 1 - (1 - age) ** 1.25
        y = .90 - rise * .74
        x = .5 + b["x"] * (.03 + .13 * rise) + .055 * rise * math.sin(TAU * (age * 1.2 + b["sway"]))
        r = b["r"] * (.055 + .125 * age ** .7) * (1 - smooth(.62, 1, age)) * smooth(0, .07, age)
        out.append((x, y, float(r)))
    f = balls(X, Y, out)
    return f + .17 * s["n1"](X * 9, Y * 9 + t * 9) + .08 * s["n2"](X * 20, Y * 20 + t * 20), (-.35, .55)


def smoke_burst(X, Y, t, s):
    out, go = [], 1 - (1 - t) ** 2.6
    for b in s["puffs"]:
        far = go * (.12 + .23 * b["far"])
        r = b["r"] * (.05 + .115 * min(1, t * 5)) * (1 - smooth(.30 + .3 * b["born"], .9, t)) * smooth(0, .05, t + .012)
        out.append((.5 + math.cos(b["a"]) * far, .56 + math.sin(b["a"]) * far * .82 - .16 * t * t, float(r)))
    return balls(X, Y, out) + .15 * s["n1"](X * 9, Y * 9 + go * 3) + .07 * s["n2"](X * 20, Y * 20), (-.35, .55)


def fire_flame(X, Y, t, s):
    up = (.92 - Y) / .80  # 0 at the foot, 1 at the tip
    k = np.clip(up, 0, 1)
    lick = s["n1"](X * 5, Y * 4.5 + t * 9) * .62 + s["n2"](X * 10 + 3, Y * 9 + t * 20) * .30
    mid = .5 + (.05 * math.sin(TAU * t) + .035 * np.sin(TAU * (t * 2 - k * 1.1))) * k ** 1.2 + .05 * lick * k
    wide = .235 * (np.sqrt(np.clip(k * 7, 0, 1)) * (1 - k) ** .72 + .02)
    f = 1 - np.abs(X - mid) / np.maximum(wide, 1e-3)
    f = f + lick * (.15 + 1.25 * k) - .42 * k * k
    f = np.where((up < 0) | (up > 1.05), -1, f)
    sparks = [(.5 + b["x"] * .20 + .05 * math.sin(TAU * (a + b["sway"])), .55 - a * .50, .017 * b["r"] * (1 - a)) for b in s["puffs"][:9]
              for a in [(t * b["lives"] + b["born"]) % 1]]
    return np.maximum(f, np.clip(balls(X, Y, sparks), -1, .3)), (.15, -.95)


def fire_ball(X, Y, t, s):
    dx, dy = X - .5, Y - .60
    r, a = np.sqrt(dx * dx + dy * dy), np.arctan2(dy, dx)
    tail = np.clip(-(dy) / .5, 0, 1)
    lick = s["n1"](X * 6, Y * 5 + t * 9) * .6 + s["n2"](X * 12, Y * 10 + t * 20) * .32
    edge = .225 + .25 * tail * np.clip(np.cos(a + math.pi / 2), 0, 1) ** 3
    return 1 - r / edge + lick * (.22 + .75 * tail) - 2 * smooth(.20, .05, Y), (.2, -.3)


def water_surface(X, Y, t, s):
    h = .47 * np.ones_like(X)
    for w in s["waves"]:
        p = TAU * (w["n"] * X + w["go"] * t + w["at"])
        h += w["h"] * (np.sin(p) + .32 * np.sin(2 * p + .6))
    f = (Y - h) / .53
    ripple = s["n1"](X * 9 + t * 9, Y * 18) * .5 + s["n2"](X * 20 - t * 20, Y * 40) * .3
    foam = (f > 0) & (f < .055 + .03 * ripple)
    glint = (ripple > .33) & (f > .12) & (f < .85)
    return np.where(foam, 9, np.where(f <= 0, -1, np.where(glint, .62 - .35 * f, np.maximum(.02, .30 - .42 * f + .05 * ripple)))), None


def water_fountain(X, Y, t, s):
    drops = []
    for b in s["puffs"]:
        age = (t * b["lives"] + b["born"]) % 1
        T = age * 1.12
        x = .5 + b["x"] ** 3 * .40 * T + b["x"] * .05 * T
        y = .88 - 3.05 * (b["up"] * T - T * T)
        if y < .90:
            drops.append((x, y, .046 * b["r"] * (1 - .5 * age) * float(smooth(0, .06, age))))
    f = balls(X, Y, drops)
    pool = 1 - np.sqrt(((X - .5) / (.33 + .015 * math.sin(TAU * t))) ** 2 + ((Y - .895) / .052) ** 2)
    ring = np.sin(TAU * (np.abs(X - .5) * 9 - t * 3)) * .10
    return np.maximum(f * .9, np.where(pool > 0, pool * .55 + ring, -1)) - .3 * (Y > .955), (-.4, .6)


def bolt(rng, a, b, rough, deep=6) -> np.ndarray:
    p = np.array([a, b], float)
    for _ in range(deep):
        d = np.diff(p, axis=0)
        n = np.stack([-d[:, 1], d[:, 0]], 1)
        m = (p[:-1] + p[1:]) / 2 + n * (rng.random((len(d), 1)) - .5) * rough
        q = np.empty((len(p) + len(m), 2))
        q[::2], q[1::2] = p, m
        p, rough = q, rough * .93
    return np.where(p > .96, .96 - (p - .96) * .6, np.where(p < .04, .04 + (.04 - p) * .6, p))  # bent back at the frame's edge


def strike(seed: int, kind: str) -> list:
    """The lines of one strike: [(points, how thick)]."""
    rng = np.random.default_rng(seed)
    if kind == "bolt":
        main = bolt(rng, (.5 + (rng.random() - .5) * .16, .03), (.5 + (rng.random() - .5) * .22, .95), .95)
        out = [(main, 1.0)]
        for _ in range(4):
            i = int(rng.integers(len(main) // 7, len(main) * 3 // 4))
            side = 1 if rng.random() < .5 else -1
            to = main[i] + [side * (.13 + .16 * rng.random()), .10 + .17 * rng.random()]
            out.append((bolt(rng, main[i], np.clip(to, .03, .97), .9, 5), .48))
        return out
    out = []
    for _ in range(6):
        a = rng.random() * TAU
        r = .30 + .12 * rng.random()
        out.append((bolt(rng, (.5 + .07 * math.cos(a), .5 + .07 * math.sin(a)), (.5 + r * math.cos(a), .5 + r * math.sin(a)), 1.0, 5), .72))
    return out


GLOW = 2      # from here on, in lengths of the glow, nothing of a bolt is seen, however soft its edge


def lightning(n: int, S: int, seed: int, kind: str, speed: int) -> list[np.ndarray]:
    """Fields for all frames: a new strike every few frames, thick at first and then thin."""
    hold = max(1, round(n / (speed * 4)))
    fields = []
    for i in range(n):
        k, age = i // hold, (i % hold) / hold
        thick = (1 - .72 * age) * (1.0 if k % 2 == 0 or kind == "orb" else .55)
        f = np.full((S, S), -1.0, np.float32)
        im = Image.new("L", (S, S))
        d = ImageDraw.Draw(im)
        for p, w in strike(seed * 1000 + k, kind):
            for q in range(len(p) - 1):  # thinner towards the end
                w2 = max(1, round(S * .017 * w * thick * (1 - .62 * q / len(p))))
                d.line([tuple(p[q] * S), tuple(p[q + 1] * S)], fill=255, width=w2)
        reach = .020 * (.45 + .55 * thick)
        far = distance(np.asarray(im) == 0, most=GLOW * reach * S) / S
        inside = distance(np.asarray(im) > 0) / S
        f = np.where(far > 0, -far / reach, inside / (.0085 * thick)).astype(np.float32)  # -1 at the end of the glow, 0 at the edge, 1 in the core
        if kind == "orb":
            y, x = np.mgrid[0:S, 0:S] / S - .5
            f = np.maximum(f, 1.35 - np.hypot(x, y) / (.066 * (.92 + .12 * math.sin(TAU * k * .37))))
        fields.append(f)
    return fields


KINDS = {("smoke", "column"): smoke_column, ("smoke", "burst"): smoke_burst, ("fire", "flame"): fire_flame, ("fire", "ball"): fire_ball,
         ("water", "surface"): water_surface, ("water", "fountain"): water_fountain}


def sim(a: dict, out: Out) -> dict:
    kind = a["kind"]
    shape = a.get("shape") or SHAPES[kind][0]
    if shape not in SHAPES[kind]:
        raise Bad(f"{kind} comes as {' or '.join(SHAPES[kind])}, not {shape}.")
    n, size, tones, speed, seed = a.get("frames", 24), a.get("size", 128), a.get("tones", 3), a.get("speed", 1), a.get("seed", 1)
    pixel, soft = a.get("pixel", False), a.get("soft", 0) / 100
    if a.get("colours"):
        cols = [rgb(c) for c in items(a["colours"], "colours", 5, 1)]
        tones = len(cols)
    else:
        every = COLOURS[kind]
        cols = [rgb(every[round(i * 4 / (tones - 1))] if tones > 1 else every[2]) for i in range(tones)]
    k = 1 if pixel else 3 if size <= 256 else 2
    S = size * k
    if S * S * n > 200_000_000:
        raise Bad(f"{n} frames of {size} px are too many. Take fewer or smaller ones.")
    rng = np.random.default_rng(seed)
    count = {"column": 17, "burst": 13, "fountain": 60}.get(shape, 12)
    s = {"n1": Noise(rng, 9), "n2": Noise(rng, 20),
         "puffs": [{"born": (i + rng.random() * .6) / count, "lives": speed, "x": float(rng.random() * 2 - 1), "r": .75 + .5 * float(rng.random()),
                    "sway": float(rng.random()), "a": TAU * (i + rng.random() * .5) / count, "far": float(rng.random()), "up": .72 + .28 * float(rng.random())} for i in range(count)],
         "waves": [{"n": m, "go": g * speed, "h": h, "at": float(rng.random())} for m, g, h in ((1, 1, .040), (2, -1, .021), (3, 2, .012))]}
    yy, xx = ((np.mgrid[0:S, 0:S].astype(np.float32) + .5) / S)
    storm = lightning(n, S, seed, shape, speed) if kind == "lightning" else None
    fs = []
    for i in range(n):
        t = i / n
        if storm:
            f = lit = storm[i]
            cuts = np.linspace(-1, .35, tones + 1)[:tones] if tones > 1 else [0]
        else:
            f, light = KINDS[kind, shape](xx, yy, t if shape in ("column", "fountain", "surface") else t * speed % 1, s)
            cuts = {"fire": np.linspace(0, .80, tones + 1)[:tones], "smoke": np.linspace(0, .92, tones + 1)[:tones]}.get(kind, np.linspace(0, .66, tones + 1)[:tones])
            if kind != "fire" and light and tones > 1:  # smoke and drops are lit from above on the left, fire glows from its middle
                gy, gx = np.gradient(f)
                m = np.hypot(gx, gy) + 1e-6
                # the tones sit towards the light: the field is read a little further away from it
                lit = np.clip(f, 0, 1) + .34 * np.clip((gx * -light[0] + gy * light[1]) / m, -1, 1) * np.clip(1 - f, 0, 1) * (f > 0)
            else:
                lit = f
        e = max(soft, 1.2 / S if not pixel else 0)
        inside = smooth(cuts[0] - e, cuts[0] + e, f) if not pixel else (f > cuts[0]).astype(np.float32)
        col = np.broadcast_to(cols[0], (S, S, 3)).copy()
        for c, at in zip(cols[1:], cuts[1:]):
            col = mix(col, c, smooth(at - e, at + e, lit) if not pixel else (lit > at).astype(np.float32))
        fs.append(post(shrink(np.concatenate([col * inside[..., None], inside[..., None]], -1), k)))
    said = out.movie(fs, a.get("ms", 42), a.get("cols"), edges=not pixel)
    q = seam(fs)
    out.look(page(fs, 16, title=f"{kind}, {shape}: {n} frames of {size} px, seed {seed}", pixel=pixel))
    loop = "it closes: every frame follows from the rules, the strikes simply begin again" if storm else \
        "a burst that grows and dissolves once; played again it starts from nothing, as meant" if shape == "burst" else loop_words(q)
    full = [i + 1 for i, f in enumerate(fs) if not f[..., 3].any()]
    text = (f"{kind} as {shape}: {n} frames of {size} x {size} px in {tones} tone{'s' * (tones > 1)}, seed {seed} (the same seed gives the same frames). Loop: {loop}."
            + (" It also tiles sideways." if shape == "surface" else "") + (f" Empty frames: {', '.join(map(str, full[:12]))}." if full else "")
            + " It is a drawn, stylised effect, not a physical simulation.")
    return {"text": text, "data": {**said, "loop": q, "seed": seed, "tones": tones}}
