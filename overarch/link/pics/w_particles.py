"""particles: Roblox ParticleEmitter values on a sheet from the disk, drawn here, before anything is uploaded.
Follows the documented meaning of each property (create.roblox.com, ParticleEmitter). What it can't show is said in the answer."""
from __future__ import annotations

import json
import math
import re

import numpy as np
from PIL import Image, ImageDraw

from w_base import (Bad, DARK, DIM, INK, LINE, MARK, PAD, PAGE_W, Sheet, ground, ground_name, listed, many, name_of, num, open_rgba, rgb_of, solid)
from w_clips import Film

RATE_CAP, LIFE_CAP, FPS_CAP, BORN_CAP, WAIT_CAP = 400, 20.0, 30.0, 20000, 60.0   # documented: 400 per second and emitter (100 on phones), 20 s, 30 frames a second
FOV = 70.0                                      # Roblox's own default, top to bottom
FACES = {"Top": (0, 1, 0), "Bottom": (0, -1, 0), "Right": (1, 0, 0), "Left": (-1, 0, 0), "Back": (0, 0, 1), "Front": (0, 0, -1)}
NOT_SHOWN = {"Squash", "LightInfluence", "VelocityInheritance", "WindAffectsDrag", "LockedToPart", "ShapeInOut", "ShapePartial", "TimeScale"}
KNOWN = {"Size", "Transparency", "Color", "Rate", "Lifetime", "Speed", "SpreadAngle", "Acceleration", "Drag", "Rotation", "RotSpeed", "FlipbookLayout", "FlipbookMode",
         "FlipbookFramerate", "FlipbookStartRandom", "FlipbookBlendFrames", "FlipbookSizeX", "FlipbookSizeY", "LightEmission", "Brightness", "ZOffset", "EmissionDirection",
         "Orientation", "Shape", "ShapeStyle", "Enabled", "Texture", "Emit", "EmitDelay", "EmitDuration", "Position", "PartSize"}


# ---- reading values, as a script, a Rojo model file or a person writes them ---------------------------------------------------
def floats(v, what: str) -> list[float]:
    if isinstance(v, bool):
        return [float(v)]
    if isinstance(v, (int, float)):
        return [float(v)]
    if isinstance(v, dict):
        v = next(iter(v.values()), []) if len(v) == 1 else [v[k] for k in ("Min", "Max", "min", "max", "X", "Y", "Z", "x", "y", "z") if k in v]
        return floats(v, what)
    if isinstance(v, (list, tuple)):
        return [y for x in v for y in floats(x, what)]
    s = re.sub(r"(NumberRange|NumberSequence|Vector[23]|ColorSequence)(\.new)?|[()\[\]{}]", " ", str(v))
    try:
        out = [float(x) for x in re.split(r"[\s,;]+", s.strip()) if x]
    except ValueError:
        out = []
    if not out or not all(math.isfinite(x) for x in out):
        raise Bad(f"{what}: “{str(v)[:60]}” is not a number or a list of numbers.")
    return out


def pair(v, what):
    f = floats(v, what)
    return (f[0], f[1]) if len(f) > 1 else (f[0], f[0])


def vec(v, n, what):
    f = floats(v, what)
    if len(f) != n:
        raise Bad(f"{what} needs {n} numbers, such as “{' '.join(['0'] * n)}”.")
    return f


def flagged(v) -> bool:
    return v if isinstance(v, bool) else str(v).strip().lower() in ("true", "1", "yes")


def keys_of(v, what: str, colour=False) -> np.ndarray:
    """Rows of time, value(s), envelope: from "0 1, 1 0", a single value, or a model file's keypoints."""
    rows = []
    if isinstance(v, dict) and len(v) == 1 and "keypoints" not in v:
        return keys_of(next(iter(v.values())), what, colour)
    if isinstance(v, dict) and "keypoints" in v:
        for k in v["keypoints"]:
            t = float(k["time"])
            rows.append([t, *(floats(k.get("color", k.get("value")), what)[:3])] if colour else [t, float(k["value"]), float(k.get("envelope", 0))])
    elif isinstance(v, (int, float)):
        rows = [[0, v, 0]]
    elif isinstance(v, (list, tuple)):
        if colour and len(v) == 3 and all(isinstance(x, (int, float)) for x in v):
            rows = [[0, *v]]
        else:
            rows = [floats(x, what) for x in v]
    else:
        for part in str(v).split(","):
            bits = part.split()
            if not bits:
                continue
            if colour:
                c = [x / 255 for x in rgb_of(bits[-1])]
                rows.append([floats(bits[0], what)[0] if len(bits) > 1 else 0.0, *c])
            else:
                f = floats(part, what)
                rows.append([0.0, f[0], 0.0] if len(f) == 1 else [*f, 0.0][:3])
    n = 4 if colour else 3
    rows = [[*r, *([0.0] * (n - len(r)))][:n] for r in rows]
    if not rows:
        raise Bad(f"{what} is empty.")
    a = np.array(rows, dtype=np.float64)
    if (np.diff(a[:, 0]) < 0).any() or a[0, 0] < 0 or a[-1, 0] > 1.0001:
        raise Bad(f"{what}: the times have to rise from 0 to 1.")
    return a


class Emitter:
    def __init__(self, spec: dict, name: str, texture: str, notes: list[str]):
        p = {k: v for k, v in spec.items() if v is not None}
        self.name, W = name, f"{name}: "
        unknown = sorted(k for k in p if k not in KNOWN and k not in NOT_SHOWN)
        if unknown:
            notes.append(f"{W}{', '.join(unknown)} is not a value I know; left out.")
        self.hidden = sorted(k for k in p if k in NOT_SHOWN and not (k == "LightInfluence" and floats(p[k], k)[0] == 0))
        get = lambda k, d: p.get(k, d)  # noqa: E731
        self.size, self.trans = keys_of(get("Size", 1), W + "Size"), keys_of(get("Transparency", 0), W + "Transparency")
        self.colour = keys_of(get("Color", "#ffffff"), W + "Color", True)
        self.life = pair(get("Lifetime", "5 10"), W + "Lifetime")
        self.speed, self.spread = pair(get("Speed", 5), W + "Speed"), pair(get("SpreadAngle", 0), W + "SpreadAngle")
        self.acc = np.array(vec(get("Acceleration", "0 0 0"), 3, W + "Acceleration"))
        self.drag = floats(get("Drag", 0), W + "Drag")[0]
        self.rot, self.rotspeed = pair(get("Rotation", 0), W + "Rotation"), pair(get("RotSpeed", 0), W + "RotSpeed")
        self.light, self.bright = min(1, max(0, floats(get("LightEmission", 0), W + "LightEmission")[0])), floats(get("Brightness", 1), W + "Brightness")[0]
        self.z = floats(get("ZOffset", 0), W + "ZOffset")[0]
        self.pos = np.array(vec(get("Position", "0 0 0"), 3, W + "Position"))
        self.part = np.array(vec(get("PartSize", "0 0 0"), 3, W + "PartSize"))
        word = lambda k, d: str(get(k, d)).split(".")[-1]  # noqa: E731
        self.face = word("EmissionDirection", "Top")
        if self.face not in FACES:
            raise Bad(f"{W}EmissionDirection has to be one of {', '.join(FACES)}.")
        self.orient, self.mode = word("Orientation", "FacingCamera"), word("FlipbookMode", "Loop")
        if self.mode not in ("Loop", "OneShot", "PingPong", "Random"):
            raise Bad(f"{W}FlipbookMode has to be Loop, OneShot, PingPong or Random.")
        self.rough = []
        if self.orient == "VelocityPerpendicular":
            self.rough.append(f"{self.name}: VelocityPerpendicular is drawn facing the camera")
        if word("Shape", "Box") != "Box":
            self.rough.append(f"{self.name}: Shape {word('Shape', 'Box')} is drawn as a box")
        self.surface = word("ShapeStyle", "Volume") == "Surface"
        layout = word("FlipbookLayout", "None")
        self.grid = {"None": (1, 1), "Grid2x2": (2, 2), "Grid4x4": (4, 4), "Grid8x8": (8, 8),
                     "Custom": (int(floats(get("FlipbookSizeX", 1), W + "FlipbookSizeX")[0]), int(floats(get("FlipbookSizeY", 1), W + "FlipbookSizeY")[0]))}.get(layout)
        if not self.grid or not 1 <= self.grid[0] <= 32 or not 1 <= self.grid[1] <= 32:
            raise Bad(f"{W}FlipbookLayout has to be None, Grid2x2, Grid4x4, Grid8x8 or Custom.")
        self.fps = pair(get("FlipbookFramerate", 1), W + "FlipbookFramerate")
        self.startrandom, self.blend = flagged(get("FlipbookStartRandom", False)), flagged(get("FlipbookBlendFrames", False)) or self.mode == "Random"
        self.emit, self.delay = int(floats(get("Emit", 0), W + "Emit")[0]), floats(get("EmitDelay", 0), W + "EmitDelay")[0]
        self.duration = floats(p["EmitDuration"], W + "EmitDuration")[0] if "EmitDuration" in p else None
        self.rate = floats(get("Rate", 20), W + "Rate")[0]
        if self.emit > BORN_CAP:
            notes.append(f"{W}Emit {num(self.emit)}: {BORN_CAP} particles are drawn.")
        self.emit, self.delay = max(0, min(self.emit, BORN_CAP)), max(0.0, min(self.delay, WAIT_CAP))
        if self.duration is not None:
            self.duration = max(0.0, min(self.duration, WAIT_CAP))
        if not flagged(get("Enabled", True)) and self.duration is None:
            self.rate = 0
        elif self.emit and "Rate" not in p and self.duration is None:
            self.rate = 0
        if self.rate > RATE_CAP:
            notes.append(f"{W}Rate {num(self.rate)} is over Roblox's {RATE_CAP} per second and emitter; {RATE_CAP} is drawn.")
            self.rate = RATE_CAP
        elif self.rate > 100:
            notes.append(f"{W}Rate {num(self.rate)}: phones get 100 per second at most.")
        if self.life[1] > LIFE_CAP:
            notes.append(f"{W}Lifetime over {num(LIFE_CAP)} s is cut to {num(LIFE_CAP)}.")
        self.life = (max(0, min(self.life[0], LIFE_CAP)), max(0, min(self.life[1], LIFE_CAP)))
        if self.fps[1] > FPS_CAP:
            notes.append(f"{W}FlipbookFramerate over 30 plays at 30.")
        self.fps = (max(0, min(self.fps[0], FPS_CAP)), max(0, min(self.fps[1], FPS_CAP)))
        self.steady = self.rate > 0 and self.duration is None
        self.load(texture, notes)

    def load(self, path: str, notes) -> None:
        im = open_rgba(path)
        c, r = self.grid
        if im.width % c or im.height % r:
            notes.append(f"{self.name}: {name_of(path)} is {im.width} x {im.height} px and does not divide by {c}x{r}, so its cells differ by a pixel; whether Roblox minds is not documented.")
        if max(im.size) > 1024:
            notes.append(f"{self.name}: {name_of(path)} is {im.width} x {im.height} px; Roblox scales it to 1024.")
        if solid(im):
            notes.append(f"{self.name}: {name_of(path)} has no see-through ground, so each particle is a full square{' (black disappears only at LightEmission 1)' if self.light < 1 else ''}.")
        self.levels: list[list[Image.Image]] = [[]]
        W, H = im.size
        for i in range(c * r):
            x, y = i % c, i // c
            f = im.crop((W * x // c, H * y // r, W * (x + 1) // c, H * (y + 1) // r)).convert("RGBa")
            n = min(256, max(W // c, H // r))
            if f.size != (n, n):
                f = f.resize((n, n), Image.LANCZOS)
            self.levels[0].append(Image.frombytes("RGBX", f.size, f.tobytes()))  # weighted colour, so turning and scaling stays clean
        while self.levels[-1][0].width > 8:
            n = self.levels[-1][0].width // 2
            self.levels.append([f.resize((n, n), Image.BOX) for f in self.levels[-1]])

    def births(self, start: float, end: float) -> np.ndarray:
        t = []
        if self.emit:
            t += [self.delay] * self.emit
        if self.rate > 0:
            a = self.delay if self.duration is not None else start
            b = min(end, self.delay + self.duration) if self.duration is not None else end
            t += list(a + np.arange(1, max(0, math.floor((b - a) * self.rate + 1e-9)) + 1) / self.rate)
        return np.array(t[:BORN_CAP], dtype=np.float64)

    def seed(self, rng, start: float, end: float) -> None:
        """All particles that will ever live, each with its own random draw."""
        b = self.births(start, end)
        n = self.n = len(b)
        u = lambda r: rng.uniform(min(r), max(r), n)  # noqa: E731
        self.born, self.age = b, u(self.life)
        ax, az = np.radians(rng.uniform(-1, 1, n) * self.spread[0]), np.radians(rng.uniform(-1, 1, n) * self.spread[1])
        # in the frame of the face: y is out, spread turns round x, then round z
        x, y, z = np.zeros(n), np.cos(ax), np.sin(ax)
        x, y = x * np.cos(az) - y * np.sin(az), x * np.sin(az) + y * np.cos(az)
        out = np.array(FACES[self.face], dtype=float)
        side = np.array((1.0, 0, 0)) if abs(out[0]) < 0.5 else np.array((0, -out[0], 0.0))
        third = np.cross(side, out)
        self.v = (x[:, None] * side + y[:, None] * out + z[:, None] * third) * u(self.speed)[:, None]
        place = rng.uniform(-0.5, 0.5, (n, 3)) * self.part
        if self.surface:
            k = int(np.argmax(np.abs(out)))
            place[:, k] = 0.5 * self.part[k] * out[k]
        self.p0 = self.pos + place
        self.r0, self.rv = u(self.rot), u(self.rotspeed)
        self.f, self.f0 = u(self.fps), rng.random(n)
        self.es, self.et = rng.uniform(-1, 1, n), rng.uniform(-1, 1, n)
        self.order = rng.integers(0, 1 << 30, n)

    def curve(self, keys, x, wob):
        return np.interp(x, keys[:, 0], keys[:, 1]) + wob * np.interp(x, keys[:, 0], keys[:, 2])

    def at(self, t: float) -> dict | None:
        a = t - self.born
        i = np.flatnonzero((a >= 0) & (a < self.age))
        if not len(i):
            return None
        a = a[i]
        x = a / self.age[i]
        k = self.drag * math.log(2)   # speed halves Drag times a second: with 0 nothing slows down, below 0 it grows
        s = a[:, None]
        if abs(k) < 1e-6:
            p, v = self.p0[i] + self.v[i] * s + self.acc * s * s / 2, self.v[i] + self.acc * s
        else:
            e, end = np.exp(np.clip(-k * s, -50, 20)), self.acc / k
            p, v = self.p0[i] + end * s + (self.v[i] - end) * (1 - e) / k, end + (self.v[i] - end) * e
        c = np.stack([np.interp(x, self.colour[:, 0], self.colour[:, j]) for j in (1, 2, 3)], axis=1)
        n = self.grid[0] * self.grid[1]
        if n == 1:
            f = np.zeros(len(i))
        elif self.mode == "OneShot":
            f = np.minimum(x * n, n - 1e-4 if not self.blend else n - 1)
        else:
            f = a * self.f[i] + (np.floor(self.f0[i] * n) if self.startrandom else 0)
        g = np.floor(f).astype(int)
        part = f - g if self.blend and n > 1 else np.zeros(len(i))
        if self.mode == "Random" and n > 1:
            def pick(m):
                h = (self.order[i].astype(np.uint64) + m.astype(np.uint64) * np.uint64(2654435761)) % np.uint64(1 << 32)
                return ((h * np.uint64(48271)) % np.uint64(2147483647) % np.uint64(n)).astype(int)
            f0, f1 = pick(g), pick(g + 1)
        elif self.mode == "PingPong" and n > 1:
            def fold(m):
                m = m % (2 * n - 2)
                return np.where(m < n, m, 2 * n - 2 - m)
            f0, f1 = fold(g), fold(g + 1)
        else:
            f0, f1 = g % n, (np.minimum(g + 1, n - 1) if self.mode == "OneShot" else (g + 1) % n)
        return {"p": p, "v": v, "size": 2 * np.maximum(0, self.curve(self.size, x, self.es[i])), "alpha": 1 - np.clip(self.curve(self.trans, x, self.et[i]), 0, 1),
                "colour": c * self.bright, "rot": self.r0[i] + self.rv[i] * a, "f0": f0, "f1": f1, "mix": part}


# ---- the camera ----------------------------------------------------------------------------------------------------------
class Camera:
    """Looks at one point from +Z, `pitch` degrees above it, turned by `yaw`."""

    def __init__(self, look, distance, pitch, yaw, w, h):
        p, y = math.radians(pitch), math.radians(yaw)
        away = np.array((math.sin(y) * math.cos(p), math.sin(p), math.cos(y) * math.cos(p)))
        self.eye = np.asarray(look, dtype=float) + away * distance
        self.right = np.array((math.cos(y), 0, -math.sin(y)))
        self.up = np.cross(away, self.right)
        self.ahead, self.w, self.h = -away, w, h
        self.k = h / 2 / math.tan(math.radians(FOV / 2))

    def see(self, p):
        d = p - self.eye
        z = d @ self.ahead
        s = self.k / np.maximum(z, 0.05)
        return self.w / 2 + d @ self.right * s, self.h / 2 - d @ self.up * s, z, s


def auto_camera(sets, times, pitch, yaw, w, h, look, distance):
    """Far enough away that nearly everything fits."""
    pts, rad = [], []
    for ems in sets:
        for t in times:
            for e in ems:
                s = e.at(t)
                if s is not None:
                    keep = s["alpha"] > 0.05
                    pts.append(s["p"][keep])
                    rad.append(s["size"][keep] / 2)
    if not pts or not sum(len(p) for p in pts):
        return Camera(look if look is not None else (0, 0, 0), distance or 10, pitch, yaw, w, h), distance or 10
    pts, rad = np.concatenate(pts), np.concatenate(rad)
    if look is None:
        lo, hi = np.quantile(pts, 0.03, axis=0), np.quantile(pts, 0.97, axis=0)
        look = (lo + hi) / 2
    if not distance:
        for distance in (1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 22, 27, 33, 40, 50, 60, 80, 100, 130, 170, 220, 300, 400):
            x, y, z, s = Camera(look, distance, pitch, yaw, w, h).see(pts)
            r = rad * s
            inside = (x - r > w * 0.02) & (x + r < w * 0.98) & (y - r > h * 0.02) & (y + r < h * 0.98) & (z > 0.5)
            if inside.mean() >= 0.95:
                break
    return Camera(look, distance, pitch, yaw, w, h), distance


# ---- drawing -------------------------------------------------------------------------------------------------------------
class Painter:
    def __init__(self, cam: Camera, back: np.ndarray):
        self.cam, self.back, self.drawn, self.filled, self.biggest = cam, back, 0, 0.0, 0.0

    def frame(self, ems: list[Emitter], t: float) -> tuple[Image.Image, dict]:
        c, cam = self.back.copy(), self.cam
        H, W = c.shape[:2]
        seen = [(e, s) for e in ems if (s := e.at(t)) is not None]
        order = []
        for e, s in seen:
            s["x"], s["y"], s["z"], s["k"] = cam.see(s["p"])
            order.append((float(np.linalg.norm(e.pos - cam.eye)) - e.z, e, s))
        live = 0
        for _, e, s in sorted(order, key=lambda o: -o[0]):
            for i in np.argsort(-s["z"]):
                if s["z"][i] < 0.3 or s["alpha"][i] < 0.004:
                    continue
                live += 1
                px = float(s["size"][i] * s["k"][i])
                self.biggest = max(self.biggest, px)
                if px < 0.35:
                    continue
                self.one(c, e, s, i, px, W, H)
        im = Image.fromarray((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8))
        lit = np.abs(c - self.back).max(axis=2) > 0.03
        white = (c.min(axis=2) >= 0.985) & lit
        return im, {"live": live, "lit": float(lit.mean()), "white": float(white.sum() / max(1, lit.sum())), "layers": self._take() / max(1, lit.sum())}

    def _take(self):
        v, self.filled = self.filled, 0.0
        return v

    def one(self, c, e, s, i, px, W, H) -> None:
        turn = math.radians(float(s["rot"][i]))
        if e.orient == "VelocityParallel":
            v = s["v"][i]
            vx, vy = float(v @ self.cam.right), float(v @ self.cam.up)
            if abs(vx) + abs(vy) > 1e-6:
                turn += math.atan2(vx, vy) + math.pi / 2
        co, si = math.cos(turn), math.sin(turn)
        r = px / 2 * (abs(co) + abs(si)) + 1
        x, y = float(s["x"][i]), float(s["y"][i])
        x0, y0, x1, y1 = max(0, math.floor(x - r)), max(0, math.floor(y - r)), min(W, math.ceil(x + r)), min(H, math.ceil(y + r))
        if x1 <= x0 or y1 <= y0:
            return
        lv = 0
        while lv + 1 < len(e.levels) and e.levels[lv + 1][0].width >= px:
            lv += 1
        f = e.levels[lv][int(s["f0"][i])]
        if s["mix"][i] > 0.02 and s["f1"][i] != s["f0"][i]:
            f = Image.blend(f, e.levels[lv][int(s["f1"][i])], float(s["mix"][i]))
        k, n = f.width / px, f.width / 2
        dx, dy = x0 - x, y0 - y   # clockwise on the screen for a rising angle
        m = (co * k, si * k, (co * dx + si * dy) * k + n, -si * k, co * k, (-si * dx + co * dy) * k + n)
        a = np.asarray(f.transform((x1 - x0, y1 - y0), Image.AFFINE, m, Image.BILINEAR)).astype(np.float32) / 255
        al = float(s["alpha"][i])
        d = c[y0:y1, x0:x1]
        d *= 1 - a[..., 3:] * (al * (1 - e.light))
        d += a[..., :3] * (s["colour"][i] * al).astype(np.float32)
        self.drawn += 1
        self.filled += float((a[..., 3] > 0.02).sum())


# ---- the tool ------------------------------------------------------------------------------------------------------------
def from_file(path: str, textures: list[dict], notes, problems) -> list[Emitter]:
    """Every ParticleEmitter in a Rojo model file (.model.json), with the attributes EmitCount, EmitDelay and EmitDuration."""
    try:
        with open(path, encoding="utf-8-sig") as f:
            root = json.loads(f.read(8_000_000))
    except (OSError, ValueError, RecursionError):
        raise Bad(f"{name_of(path)} can't be read as JSON.") from None
    out = []

    def low(d, k, default=None):
        return d.get(k, d.get(k[0].upper() + k[1:], default)) if isinstance(d, dict) else default

    def walk(o, at, depth):
        if not isinstance(o, dict) or depth > 60:
            return
        props, name = low(o, "properties", {}) or {}, str(low(o, "name", "?"))
        if low(o, "className") == "ParticleEmitter":
            spec = dict(props)
            for k, v in (low(o, "attributes", {}) or {}).items():
                if k in ("EmitCount", "EmitDelay", "EmitDuration"):
                    spec["Emit" if k == "EmitCount" else k] = v
            tex = str(spec.pop("Texture", ""))
            hit = next((t["path"] for t in textures if t["match"] == name or t["match"].lower() in tex.lower()), None)
            try:
                if not hit:
                    raise Bad(f"{name}: no picture given for {tex or 'it'}. Add it to `textures`.")
                spec["Position"] = list(at)
                out.append(Emitter(spec, name, hit, notes))
            except Bad as e:
                problems.append(str(e))
            return
        here = at
        v = props.get("Position")
        c = props.get("CFrame")
        if low(o, "className") == "Attachment":
            c = next(iter(c.values())) if isinstance(c, dict) and len(c) == 1 else c
            v = v if v is not None else c.get("position") if isinstance(c, dict) else c[:3] if isinstance(c, list) else None
            if v is not None:
                here = at + np.array(vec(v, 3, f"{name}: Position"))
        for x in low(o, "children", []) or []:
            walk(x, here, depth + 1)
    walk(root, np.zeros(3), 0)
    if not out and not problems:
        raise Bad(f"{name_of(path)} has no ParticleEmitter in it.")
    return out


def side(d: dict, notes, problems) -> list[Emitter]:
    ems = from_file(d["file"], d.get("textures") or [], notes, problems) if d.get("file") else []
    for n, e in enumerate(d.get("emitters") or []):
        e = dict(e)
        name, tex = e.pop("name", None) or f"Emitter {n + 1}", e.pop("texture")
        try:
            ems.append(Emitter(e, name, tex, notes))
        except Bad as x:
            problems.append(str(x))
    return ems


def burst_times(every, seconds) -> list[float]:
    """Eight moments, closer together at the start, and none before the first or after the last particle."""
    fine = np.linspace(0, seconds, 121)
    live = [t for t in fine if any(e.at(t) is not None for e in every)] or [0.0, seconds]
    return [float(live[0] + (live[-1] - live[0]) * x) for x in (0.03, 0.09, 0.17, 0.28, 0.41, 0.56, 0.73, 0.9)]


def particles(a: dict, out) -> dict:
    notes, problems = [], []
    named = [("Before", a["before"])] if a.get("before") else []
    named.append(("After" if a.get("before") else "Preview", a["effect"]))
    sides = []
    for label, d in named:
        ems = side(d, notes, problems)
        if ems:
            sides.append((d.get("label") or label, ems))
    if not sides:
        raise Bad(" ".join(problems) or "There is no emitter to show.")
    W, H = a.get("width", 480), a.get("height", 480)
    every = [e for _, ems in sides for e in ems]
    steady = all(e.steady and not e.emit for e in every)
    ends = [e.delay + (e.duration or 0) + e.life[1] for e in every if not e.steady]
    seconds = a["milliseconds"] / 1000 if a.get("milliseconds") else (max(1.5, min(4.0, 1.5 * max(e.life[1] for e in every))) if steady else min(10.0, max(ends) + 0.1))
    seconds = min(20.0, seconds)
    begin = -max(e.life[1] for e in every) if steady else 0.0   # a steady effect is shown as it looks after running for a while
    seed = a.get("seed", 1)
    for _, ems in sides:
        for n, e in enumerate(ems):
            e.seed(np.random.default_rng([seed, n]), begin, seconds)
    look = np.array(vec(a["look_at"], 3, "look_at")) if a.get("look_at") else None
    cam, distance = auto_camera([ems for _, ems in sides], np.linspace(0, seconds, 14), a.get("pitch", 10), a.get("yaw", 0), W, H, look, a.get("distance"))
    spec = a.get("background") or DARK
    back = np.asarray(ground(spec, W, H).convert("RGB")).astype(np.float32) / 255
    # too much to draw is said, not waited for
    fps = 30
    probe = [sum(0 if (s := e.at(t)) is None else len(s["p"]) for e in every) for t in np.linspace(0, seconds, 14)]
    guess = float(np.mean(probe)) * seconds * fps
    video = a.get("video", "mp4")
    if guess > 90_000 and video != "none":
        fps = max(8, int(fps * 90_000 / guess))
        notes.append(f"Many particles ({max(probe)} at once), so the film has {fps} frames a second.")
    times = a.get("moments")
    times = [m / 1000 for m in times] if times else [seconds * (i + 0.5) / 8 for i in range(8)] if steady else burst_times(every, seconds)
    per = min(len(times), max(1, (PAGE_W - 2 * PAD + 10) // (min(W, 226) + 10)))
    if len(times) > per:
        per = -(-len(times) // -(-len(times) // per))  # even rows
    zw = min(W, (PAGE_W - 2 * PAD + 10) // per - 10, 300)
    zh = round(zw * H / W)
    rows = -(-len(times) // per)
    blocks = 34 + rows * (zh + 28) + 12
    s = Sheet(per * (zw + 10) - 10 + 2 * PAD, Sheet.TOP + len(sides) * blocks, a.get("title") or "Particle preview",
              f"{num(seconds, 2)} s, camera {num(distance)} studs away, on {ground_name(spec)}, seed {seed}. A preview, not Roblox itself.")
    lines, data = [], []
    for r, (label, ems) in enumerate(sides):
        paint = Painter(cam, back)
        y = Sheet.TOP + r * blocks
        s.text(PAD, y, label, 18, INK, True, 600)
        stats = []
        for n, t in enumerate(times):
            im, st = paint.frame(ems, t)
            stats.append({"at": round(t, 3), "live": st["live"], "covers": round(100 * st["lit"], 1), "blown_out": round(100 * st["white"]), "layers": round(st["layers"], 1)})
            x, yy = PAD + n % per * (zw + 10), y + 34 + n // per * (zh + 28)
            s.put(im.resize((zw, zh), Image.LANCZOS), x, yy)
            s.frame(x, yy, zw, zh, LINE)
            s.text(x, yy + zh + 4, f"{t:.2f} s, {st['live']} live", 13, DIM, width=zw)
        top = max(stats, key=lambda q: q["covers"])
        d = {"label": label, "emitters": [e.name for e in ems], "particles": int(sum(e.n for e in ems)), "most_live": max(q["live"] for q in stats),
             "biggest_px": round(paint.biggest), "moments": stats}
        data.append(d)
        line = (f"- {label}: {many(len(ems), 'emitter')}, up to {d['most_live']} particles at once; largest {d['biggest_px']} px of the {H} px high view; "
                f"covers {num(top['covers'])} % at its widest ({num(top['at'], 2)} s); about {num(top['layers'])} layers over each other there")
        white = max(q["blown_out"] for q in stats)
        lines.append(line + (f"; {white} % of it is blown out to white" if white >= 10 else "") + ".")
        dead = [e.name for e in ems if e.n == 0 or e.life[1] <= 0]
        if dead:
            lines.append(f"  Nothing comes from {', '.join(dead)} (Rate 0 and no Emit, or Lifetime 0).")
    out.page(s.done())
    if video != "none":
        n = max(2, round(seconds * fps))
        again = max(1, min(4, round(3 * fps / n)))
        gap, head = 12, 30
        w = len(sides) * W + (len(sides) - 1) * gap
        base = Image.new("RGB", (w, H + head), "#17181c")
        d = ImageDraw.Draw(base)
        from w_base import font
        for r, (label, _) in enumerate(sides):
            d.text((r * (W + gap) + 8, 5), label, font=font(15, True), fill=INK)
        f, keep = Film(out.path("", video, False), w, H + head, fps, video), []
        try:
            painters = [Painter(cam, back) for _ in sides]
            for m in range(n):
                c = base.copy()
                for r, (_, ems) in enumerate(sides):
                    c.paste(painters[r].frame(ems, m / fps)[0], (r * (W + gap), head))
                f.add(c)
                if again > 1:
                    keep.append(c)
            for _ in range(again - 1):
                for c in keep:
                    f.add(c)
        finally:
            f.close()
        lines.append(f"As {video.upper()}: {num(f.n / fps)} s, {fps} fps{', side by side' if len(sides) > 1 else ''}{f', played {again} times' if again > 1 else ''}.")
    hidden = sorted({k for e in every for k in e.hidden})
    cannot = "Not shown: the game's lighting, bloom, beams, trails, parts in front of it, and quality settings that thin out particles" + (f"; also set but not shown: {', '.join(hidden)}" if hidden else "") + "."
    rough = [x for e in every for x in e.rough]
    if any(e.drag for e in every):
        rough.append("Drag is taken as how often the speed halves per second")
    text = [f"Particle preview, {num(seconds, 2)} s, {num(distance)} studs away, field of view {num(FOV)}, seed {seed}.", *lines]
    tail = [cannot] + ([". ".join(rough) + "."] if rough else [])
    return {"text": "\n".join(text + listed([f"- {n}" for n in dict.fromkeys(notes)], a.get("detail", False), 8, 900) + tail),
            "data": {"seconds": seconds, "distance": distance, "seed": seed, "sides": data, "notes": notes, "not_shown": hidden}, "problems": problems}


__all__ = ["particles", "MARK"]
