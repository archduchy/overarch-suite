"""Plays an effect in numbers and draws it: particles, beams, trails and lights on a ground with a figure, or on a screenshot.
Runs only in the child process. Builds on the particle preview of the picture tools (pics/w_particles.py)."""
from __future__ import annotations

import math
import re

import numpy as np
from PIL import Image, ImageDraw

import f_effect
import f_values as V
from w_base import Bad, ground, name_of, num, open_rgba
from w_particles import BORN_CAP, FACES, FPS_CAP, LIFE_CAP, RATE_CAP, Camera, Emitter, keys_of

PHONE_CAP = 100                        # documented: 100 particles a second and emitter on phones
FIGURE = 5.0                           # studs, a Roblox character
WAIT_CAP = 60.0
LIGHTS = {"day": {"sky": ((0.36, 0.55, 0.82), (0.78, 0.86, 0.94)), "ground": (0.43, 0.47, 0.42), "all": 0.92, "sun": 0.35},
          "night": {"sky": ((0.03, 0.04, 0.09), (0.09, 0.11, 0.19)), "ground": (0.12, 0.14, 0.18), "all": 0.24, "sun": 0.06}}
LIGHTS["low"] = LIGHTS["day"]


# ---- pictures ------------------------------------------------------------------------------------------------------------
class Pictures:
    """Which picture on the disk belongs to which part of the effect."""

    def __init__(self, chosen: list[dict], files: list[str], problems: list[str]):
        self.chosen, self.problems, self.made = chosen, problems, {}
        self.files: dict[str, str] = {}
        for f in files:
            self.files.setdefault(re.sub(r"\.\w+$", "", name_of(f)).lower(), f)

    def of(self, node: dict, parent: dict | None, label: str) -> tuple[str | None, str]:
        """(file, how it was found)"""
        tex = str(node["props"].get("Texture") or "")
        for c in self.chosen:
            m = c["match"].lower()
            if m in (node["name"].lower(), label.lower(), f"#{node['id']}") or (len(m) > 3 and m in tex.lower()):
                return c["path"], "named by you"
        end = re.sub(r"\.\w+$", "", re.split(r"[/:\\=]", tex)[-1]).lower()
        for s in (end, *(v.lower() for k, v in node["attributes"].items() if isinstance(v, str) and len(v) < 80)):
            if s and s in self.files:
                return self.files[s], "its texture"
        if end.isdigit() and len(end) > 5:
            for k, f in self.files.items():
                if end in k:
                    return f, "its texture's number"
        for s in (node["name"], parent["name"] if parent else ""):
            if s.lower() in self.files:
                return self.files[s.lower()], "its name"
        return None, ""


def soft(n=128) -> Image.Image:
    """The stand-in for a picture that is not on the disk: a soft round spot."""
    y, x = np.mgrid[:n, :n]
    r = np.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2)
    a = (np.clip(1 - r, 0, 1) ** 1.4 * 255).astype(np.uint8)
    return Image.merge("RGBA", [Image.new("L", (n, n), 255)] * 3 + [Image.fromarray(a)])


def levels(im: Image.Image, most=512) -> list[Image.Image]:
    """The picture in halves of its size, its colour weighted with its alpha."""
    im = im.convert("RGBa")
    if max(im.size) > most:
        k = most / max(im.size)
        im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    out = [Image.frombytes("RGBX", im.size, im.tobytes())]
    while min(out[-1].size) > 8:
        out.append(out[-1].resize((out[-1].width // 2, out[-1].height // 2), Image.BOX))
    return out


# ---- the parts of an effect ------------------------------------------------------------------------------------------------
class Puffs(Emitter):
    """One ParticleEmitter, with what the picture tools' preview leaves out: turned attachments, shapes, squash, flat cards, quality."""
    kind = "ParticleEmitter"

    def __init__(self, node: dict, label: str, place: dict, part: list | None, picture: str | None, notes: list[str]):
        p, self.node, self.place, self.stand_in = node["props"], node, place, picture is None
        spec = {k: v for k, v in p.items() if k not in ("Texture", "Color", "TimeScale", "Squash", "LightInfluence", "VelocityInheritance", "WindAffectsDrag", "LockedToPart", "ShapeInOut",
                                                        "ShapePartial")}
        if "Color" in p:
            spec["Color"] = [[t, *V.rgb(c)] for t, c in p["Color"]]
        for a, b in (("EmitCount", "Emit"), ("EmitDelay", "EmitDelay"), ("EmitDuration", "EmitDuration")):
            x = f_effect.number(node, a)
            if x is not None and not (a == "EmitDuration" and x <= 0):
                spec[b] = max(0, x)
        if picture is None:
            spec.update(FlipbookLayout="None")
        spec.setdefault("Lifetime", [5, 10])
        super().__init__(spec, label, picture, notes)
        if f_effect.off(node) or not math.isfinite(self.rate):
            self.rate = self.emit = 0
        self.asked_rate = p.get("Rate", 20) if self.rate else 0
        self.speeded = min(1.0, max(0.0, p.get("TimeScale", 1)))
        self.squash = keys_of(p.get("Squash", 0), "Squash")
        self.influence, self.inherit = min(1, max(0, p.get("LightInfluence", 0))), p.get("VelocityInheritance", 0)
        self.locked, self.form, self.way = p.get("LockedToPart", False), p.get("Shape", "Box"), p.get("ShapeInOut", "Outward")
        self.partial = p.get("ShapePartial", 1)
        self.size_of = np.array(part if part else (0, 0, 0), dtype=float)
        self.rough = [f"{label}: Shape {self.form} is an estimate"] if self.form != "Box" else []
        self.frames = self.grid[0] * self.grid[1]
        self.turn = np.array(place["rotation"]).reshape(3, 3)
        self.pos = np.array(place["position"], dtype=float)
        self.travel, self.arrive = np.zeros(3), 0.0

    def load(self, path, notes) -> None:
        if path is None:
            self.levels = [[x] for x in levels(soft(), 128)]
            self.ink = 0.35
            return
        mine: list[str] = []
        super().load(path, mine)
        notes += [n.replace("Roblox would not play it as a flipbook", "the cells differ by a pixel, here they are drawn the same size; whether Roblox minds is not documented") for n in mine]
        n = self.levels[0][0].width                   # cells of a sheet that does not divide evenly differ by a pixel
        self.levels = [[f if f.size == lv[0].size else f.resize(lv[0].size, Image.BILINEAR) for f in lv] for lv in self.levels if lv[0].width <= n]
        self.ink = float(np.mean([(np.asarray(f)[..., 3] > 5).mean() for f in self.levels[0]]))

    def ends(self) -> float:
        """When its last particle is gone; for one that never stops, inf."""
        if self.steady:
            return math.inf
        s = max(self.speeded, 1e-3)
        return self.delay + (self.duration if self.duration and self.rate else 0) + self.life[1] / s if self.rate or self.emit else 0.0

    def begin(self, rng, start: float, end: float, quality: float, phone: bool) -> None:
        """All particles that will ever live. Their times are kept in the emitter's own clock (TimeScale)."""
        a = self.delay if not self.steady else start
        rate = min(self.rate, RATE_CAP) * quality
        rate = min(rate, PHONE_CAP) if phone else rate
        self.zero, s = a, self.speeded
        t = [0.0] * self.emit
        if rate > 0 and s > 0:
            last = min(end - a, self.duration if self.duration is not None else end - a) * s
            t += list(np.arange(1, max(0, math.floor(last * rate + 1e-9)) + 1) / rate)
        self.cut = len(t) > BORN_CAP
        b = self.born = np.array(t[:BORN_CAP], dtype=float)
        n = self.n = len(b)
        u = lambda r: rng.uniform(min(r), max(r), n)  # noqa: E731
        self.age = u(self.life)
        out = np.array(FACES[self.face], dtype=float)
        side = np.array((1.0, 0, 0)) if abs(out[0]) < 0.5 else np.array((0, -out[0], 0.0))
        third = np.cross(side, out)
        ax, az = np.radians(rng.uniform(-1, 1, n) * self.spread[0]), np.radians(rng.uniform(-1, 1, n) * self.spread[1])
        half, r = self.size_of / 2, rng.uniform(-1, 1, (n, 3))
        base = np.stack([side, out, third])           # rows: across, out, across
        lead = np.tile(out, (n, 1))
        if self.form == "Box" or not half.any():
            place = r * half
            if self.surface:
                k = int(np.argmax(np.abs(out)))
                place[:, k] = half[k] * out[k]
        else:
            g = rng.normal(size=(n, 3))
            if self.form != "Sphere":
                g[:, 1] = 0
            g /= np.maximum(np.linalg.norm(g, axis=1), 1e-9)[:, None]
            far = np.ones(n) if self.surface else rng.random(n) ** (1 / 3 if self.form == "Sphere" else 1 / 2)
            local = g * far[:, None]
            if self.form == "Sphere":
                local[:, 1] = np.where(local[:, 1] > 1 - 2 * (1 - self.partial), -local[:, 1], local[:, 1]) if self.partial < 1 else local[:, 1]
                g = np.where(np.abs(local) > 1e-9, local, g)
            elif self.form == "Cylinder":
                up = rng.uniform(-1, 1, n)
                local = local * (1 + (self.partial - 1) * (up + 1) / 2)[:, None]
                local[:, 1] = up
            elif self.partial < 1:
                inner = 1 - self.partial
                local = g * np.sqrt(inner ** 2 + (1 - inner ** 2) * far ** 2)[:, None]
            place = (local @ base) * half
            if self.form != "Disc" or self.surface:
                lead = g @ base
                lead /= np.maximum(np.linalg.norm(lead, axis=1), 1e-9)[:, None]
        if self.way != "Outward":
            lead = lead * (-1 if self.way == "Inward" else rng.choice((-1, 1), n)[:, None])
        # turned by the spread: round the two directions across the way out
        one = np.where(np.abs(lead @ side)[:, None] < 0.99, np.cross(lead, np.cross(side, lead)), np.cross(lead, np.cross(third, lead)))
        one /= np.maximum(np.linalg.norm(one, axis=1), 1e-9)[:, None]
        two = np.cross(one, lead)
        x, y, z = np.zeros(n), np.cos(ax), np.sin(ax)
        x, y = x * np.cos(az) - y * np.sin(az), x * np.sin(az) + y * np.cos(az)
        way = x[:, None] * one + y[:, None] * lead + z[:, None] * two
        self.v = way @ self.turn.T * u(self.speed)[:, None] + self.travel * self.inherit
        self.p0 = self.pos + place @ self.turn.T
        self.r0, self.rv = u(self.rot), u(self.rotspeed)
        self.f, self.f0 = u(self.fps), rng.random(n)
        self.es, self.et, self.eq = rng.uniform(-1, 1, n), rng.uniform(-1, 1, n), rng.uniform(-1, 1, n)
        self.order = rng.integers(0, 1 << 30, n)

    def now(self, t: float):
        """What is alive at t, or None: at() of the preview, in this emitter's own clock."""
        own = (t - self.zero) * self.speeded
        s = self.at(own)
        if s is None:
            return None
        a = own - self.born
        i = np.flatnonzero((a >= 0) & (a < self.age))
        s["who"], x = i, a[i] / self.age[i]
        s["x"] = x
        s["size"] = 2 * np.maximum(0, self.curve(self.size, x, self.es[i]))   # Size 1 is drawn 2 studs wide: measured in Studio
        q = np.clip(self.curve(self.squash, x, self.eq[i]), -3, 3)
        s["wide"], s["tall"] = s["size"] * 2.0 ** -q, s["size"] * 2.0 ** q
        if self.travel.any():
            when = np.full(len(i), t) if self.locked else self.zero + self.born[i] / max(self.speeded, 1e-6)
            s["p"] = s["p"] + self.travel * np.minimum(when, self.arrive)[:, None]
        return s


class Band:
    """A beam or a trail: a strip of cards."""

    def __init__(self, node: dict, label: str, ends, picture: str | None, notes: list[str]):
        p = node["props"]
        self.node, self.name, self.kind, self.ends_at, self.stand_in = node, label, node["class"], ends, picture is None
        self.trans, self.colour = keys_of(p.get("Transparency", 0), f"{label}: Transparency"), keys_of([[t, *V.rgb(c)] for t, c in p["Color"]] if "Color" in p else [1, 1, 1], f"{label}: Color", True)
        self.light, self.influence, self.bright, self.z = p.get("LightEmission", 0), p.get("LightInfluence", 0), p.get("Brightness", 1), p.get("ZOffset", 0)
        self.light = min(1, max(0, self.light))
        self.faces = p.get("FaceCamera", False)
        self.mode, self.long, self.moves = p.get("TextureMode", "Stretch"), p.get("TextureLength", 1) or 1, p.get("TextureSpeed", 0)
        self.w = (p.get("Width0", 1), p.get("Width1", 1))
        self.widths = keys_of(p.get("WidthScale", 1), f"{label}: WidthScale")
        self.life = min(LIFE_CAP, p.get("Lifetime", 2)) if self.kind == "Trail" else 0
        self.curve, self.segments = (p.get("CurveSize0", 0), p.get("CurveSize1", 0)), max(1, min(100, p.get("Segments", 10)))
        self.start = max(0.0, min(WAIT_CAP, f_effect.number(node, "EmitDelay", 0)))
        long = f_effect.number(node, "EmitDuration")
        self.steady = bool(p.get("Enabled", True)) and not long
        self.until = math.inf if self.steady else self.start + min(WAIT_CAP, long or 0)
        if f_effect.off(node):
            self.steady, self.until = False, self.start
        if self.steady and f_effect.number(node, "EmitDelay") is None:
            self.start = -math.inf
        self.travel, self.arrive = np.zeros(3), 0.0
        bare = picture is None and not p.get("Texture")
        if bare:
            self.stand_in = False
            notes.append(f"{label} has no Texture: drawn as a plain band, an assumption Roblox does not document")
        im = Image.new("RGBA", (64, 64), "white") if bare else soft(64).resize((16, 64)).resize((64, 64)) if picture is None else open_rgba(picture)
        if self.stand_in:                             # soft across, even along
            a = np.asarray(im).copy()
            a[..., 3] = a[..., 3].max(axis=0, keepdims=True)
            im = Image.fromarray(a)
        self.levels = levels(im)

    def ends(self) -> float:
        return self.until + (self.life if self.until > self.start else 0)

    def on(self, t: float) -> bool:
        return self.start <= t < self.until

    def strip(self, t: float, eye) -> dict | None:
        """Points down the middle, half widths as vectors, and where along the picture each point lies."""
        a, b = self.ends_at
        if self.kind == "Beam":
            if not self.on(t):
                return None
            move = self.travel * min(max(t, 0), self.arrive)
            (p0, r0), (p3, r3) = ((np.array(q["position"]) + move, np.array(q["rotation"]).reshape(3, 3)) for q in (a, b))
            p1, p2 = p0 + r0[:, 0] * self.curve[0], p3 - r3[:, 0] * self.curve[1]
            u = np.linspace(0, 1, self.segments + 1)[:, None]
            pts = (1 - u) ** 3 * p0 + 3 * (1 - u) ** 2 * u * p1 + 3 * (1 - u) * u ** 2 * p2 + u ** 3 * p3
            u = u[:, 0]
            half = (self.w[0] + (self.w[1] - self.w[0]) * u) / 2
            ways = np.gradient(pts, axis=0)
            flat = r0[:, 1] * (1 - u[:, None]) + r3[:, 1] * u[:, None]
            length = float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())
            across = (np.cross(ways, eye - pts) if self.faces else flat - ways * ((flat * ways).sum(1) / np.maximum((ways * ways).sum(1), 1e-12))[:, None])
        else:
            if not self.travel.any() or t < self.start:
                return None
            n = 24
            back = np.linspace(0, self.life, n + 1)
            when = np.clip(t - back, self.start, min(self.until, self.arrive))
            keep = np.append(True, np.diff(when) < -1e-6)
            if keep.sum() < 2 or t - min(self.until, self.arrive) > self.life:
                return None
            pa, pb = (np.array(q["position"]) for q in (a, b))
            mid, half_v = (pa + pb) / 2, (pa - pb) / 2
            pts, u = (mid + self.travel * when[:, None])[keep], (back / max(self.life, 1e-6))[keep]
            size = np.linalg.norm(half_v)
            half = size * np.interp(u, self.widths[:, 0], self.widths[:, 1])
            ways = np.gradient(pts, axis=0)
            across = np.cross(ways, eye - pts) if self.faces else np.tile(half_v, (len(pts), 1))
            length = float(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum())
        n = np.linalg.norm(across, axis=1)
        if length < 1e-4 or (n < 1e-9).all():
            return None
        across = across / np.maximum(n, 1e-9)[:, None]
        along = np.append(0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))) / length
        tiles = self.long if self.mode == "Stretch" else length / self.long
        shift = self.moves * (t - self.start if math.isfinite(self.start) else t)
        return {"p": pts, "half": across * half[:, None], "u": along * tiles - shift, "alpha": 1 - np.clip(np.interp(u, self.trans[:, 0], self.trans[:, 1]), 0, 1),
                "colour": np.stack([np.interp(u, self.colour[:, 0], self.colour[:, j]) for j in (1, 2, 3)], 1) * self.bright, "wide": 2 * half}


class Lamp:
    kind = "Light"

    def __init__(self, node: dict, label: str, place: dict):
        p = node["props"]
        self.node, self.name, self.pos = node, label, np.array(place["position"], dtype=float)
        self.colour, self.bright, self.range = np.array(V.rgb(p.get("Color", "#ffffff"))), p.get("Brightness", 1), min(60.0, p.get("Range", 8))
        self.start, long = max(0.0, f_effect.number(node, "EmitDelay", 0)), f_effect.number(node, "EmitDuration")
        self.steady = bool(p.get("Enabled", True)) and not long
        self.until = math.inf if self.steady else self.start + (long or 0)
        if f_effect.off(node):
            self.steady, self.until = False, self.start
        if self.steady and f_effect.number(node, "EmitDelay") is None:
            self.start = -math.inf
        self.travel, self.arrive, self.stand_in = np.zeros(3), 0.0, False

    def ends(self) -> float:
        return self.until

    def on(self, t: float) -> bool:
        return self.start <= t < self.until


# ---- the whole effect ------------------------------------------------------------------------------------------------------
class Effect:
    def __init__(self, nodes: list, pictures: Pictures, notes: list[str], height=2.5, travel=None):
        """height: studs from the ground to the effect's own middle point. travel: {"to": studs, "seconds"}: it flies there."""
        by, label, world = {n["id"]: n for n in nodes}, f_effect.labels(nodes), {0: {"position": [0.0] * 3, "rotation": V.UNIT}}
        self.items, self.notes, self.drawn_not, self.found = [], notes, {}, {}
        inside = {}
        for n in nodes:
            up = world[n["parent"]]
            cf = n["props"].get("CFrame")
            if n["class"] == "Attachment":
                world[n["id"]] = V.onto(up, cf) if cf else up
            else:
                world[n["id"]] = cf if cf else up
            inside[n["id"]] = n["props"].get("Size") if n["class"] in ("Part", "MeshPart") else None
        fx = [n for n in nodes if n["class"] in V.EFFECT and n["class"] != "Attachment"]
        first = next((n for n in nodes if n["class"] in ("Part", "MeshPart")), None)
        spots = [world[n["parent"]] for n in fx]
        zero = world[first["id"]]["position"] if first else [0.0] * 3
        if spots and np.linalg.norm(np.mean([s["position"] for s in spots], axis=0) - np.array(zero)) > 40:
            zero = [float(x) for x in np.median([s["position"] for s in spots], axis=0)]
        shift = lambda q: {"position": [a - b for a, b in zip(q["position"], zero)], "rotation": q["rotation"]}  # noqa: E731
        def lifted(q):
            q = shift(q)
            return {"position": [q["position"][0], q["position"][1] + height, q["position"][2]], "rotation": q["rotation"]}
        self.middle = np.array((0.0, height, 0.0))
        self.nodes, self.labels, self.world = nodes, label, {k: lifted(v) for k, v in world.items() if k}
        self.bad = []
        for n in fx:
            up, name = by.get(n["parent"]), label[n["id"]]
            place = self.world.get(n["parent"], {"position": [0.0, height, 0.0], "rotation": V.UNIT})
            try:
                if n["class"] in ("PointLight", "SpotLight", "SurfaceLight"):
                    self.items.append(Lamp(n, name, place))
                    continue
                pic, how = pictures.of(n, up, name)
                if pic or n["class"] == "ParticleEmitter" or n["props"].get("Texture"):
                    self.found[name] = (name_of(pic), how) if pic else None
                if n["class"] == "ParticleEmitter":
                    self.items.append(Puffs(n, name, place, inside.get(n["parent"]), pic, notes))
                else:
                    ends = [self.world.get(n["props"].get(k)) for k in ("Attachment0", "Attachment1")]
                    if None in ends:
                        notes.append(f"{name} has no {'second ' if ends[0] else ''}attachment, so Roblox draws nothing")
                        continue
                    self.items.append(Band(n, name, ends, pic, notes))
            except (Bad, ValueError) as e:
                self.bad.append(str(e))
        for n in nodes:
            if n["class"] in ("Part", "MeshPart", "SpecialMesh", "Decal", "Texture") and n["props"].get("Transparency", 0) < 1 and n["class"] != "Part":
                self.drawn_not.setdefault("meshes and decals", []).append(n["name"])
            if any(a.startswith("Tween_") for a in n["attributes"]):
                self.drawn_not.setdefault("movements kept in Tween_ attributes", []).append(n["name"])
        if travel:
            way, sec = np.array(travel["to"], dtype=float), max(0.05, travel["seconds"])
            for x in self.items:
                x.travel, x.arrive = way / sec, sec
        elif any(x.kind == "Trail" for x in self.items):
            self.drawn_not["trails (nothing moves; give `travel`)"] = [x.name for x in self.items if x.kind == "Trail"]
        if not self.items:
            raise Bad(" ".join(self.bad) or "There is no emitter, beam, trail or light in it.")

    @property
    def emitters(self) -> list[Puffs]:
        return [x for x in self.items if x.kind == "ParticleEmitter"]

    @property
    def bands(self) -> list[Band]:
        return [x for x in self.items if x.kind in ("Beam", "Trail")]

    @property
    def lamps(self) -> list[Lamp]:
        return [x for x in self.items if x.kind == "Light"]

    def shown(self) -> list:
        return [x for x in self.items if x.ends() > 0]

    def length(self, asked: float | None) -> tuple[float, bool]:
        """(seconds to show, whether it never stops by itself)"""
        live = [x for x in self.shown() if x.kind != "Light"] or self.shown()
        steady = bool(live) and all(math.isinf(x.ends()) for x in live)
        if asked:
            return min(20.0, asked), steady
        if steady:
            life = max([e.life[1] for e in self.emitters if e.steady] or [1.0])
            return max(1.5, min(4.0, 1.5 * life)), True
        ends = [x.ends() for x in live if not math.isinf(x.ends())]
        some = [min(3.0, 1.5 * e.life[1]) for e in self.emitters if e.steady]
        return max(0.1, min(12.0, max(ends + some + [0.1]) + 0.05)), False

    def begin(self, seconds: float, steady: bool, seed: int, quality=1.0, phone=False, bursts=False) -> None:
        lead = max([e.life[1] / max(e.speeded, 1e-3) for e in self.emitters if e.steady] or [0.0]) if steady else 0.0
        for n, e in enumerate(self.emitters):
            keep = e.emit
            if bursts and keep:
                e.emit = max(1, round(keep * quality))
            e.begin(np.random.default_rng([seed, n]), -min(lead, 20.0), seconds, quality, phone)
            e.emit = keep

    def points(self, times, most_far=0.0):
        """Middle, half size and weight of everything that is seen, for the camera and the checks."""
        pts, rad, w = [], [], []
        for t in times:
            for e in self.emitters:
                s = e.now(t)
                if s is not None:
                    pts.append(s["p"])
                    rad.append(np.maximum(s["wide"], s["tall"]) / 2)
                    w.append(s["alpha"])
            for b in self.bands:
                s = b.strip(t, np.array((0, 5.0, 30.0)))
                if s:
                    pts.append(s["p"])
                    rad.append(s["wide"] / 2)
                    w.append(s["alpha"])
        if not pts:
            return np.zeros((0, 3)), np.zeros(0), np.zeros(0)
        return np.concatenate(pts), np.concatenate(rad), np.concatenate(w)


# ---- the place it plays in --------------------------------------------------------------------------------------------------
class Boxes:
    """A plain figure, 5 studs high, standing on the ground."""
    PARTS = [((-0.5, 1, 0), (0.96, 2, 0.96), 0.72), ((0.5, 1, 0), (0.96, 2, 0.96), 0.72), ((0, 3, 0), (2, 2, 1), 0.86), ((-1.5, 3, 0), (0.96, 2, 0.96), 0.8), ((1.5, 3, 0), (0.96, 2, 0.96), 0.8),
             ((0, 4.55, 0), (1.15, 1.1, 1.1), 0.95)]

    def __init__(self, at):
        self.at = np.array(at, dtype=float)

    def inside(self, p) -> np.ndarray:
        p = np.asarray(p) - self.at
        out = np.zeros(len(p), dtype=bool)
        for c, s, _ in self.PARTS:
            out |= (np.abs(p - np.array(c)) <= np.array(s) / 2 + 1e-6).all(axis=1)
        return out


class Stage:
    """What stands behind and in the effect from one side: colours, and how far away each pixel is."""

    def __init__(self, cam: Camera, look: str, figures: list[Boxes], picture: str | None):
        W, H, self.cam, self.look, self.lamp = cam.w, cam.h, cam, look, LIGHTS[look]
        y, x = np.mgrid[:H, :W].astype(np.float32)
        ray = cam.ahead + ((x + 0.5 - W / 2) / cam.k)[..., None] * cam.right - ((y + 0.5 - H / 2) / cam.k)[..., None] * cam.up   # one stud of depth long
        self.depth = np.full((H, W), 1e6, dtype=np.float32)
        self.picture = bool(picture)
        self.solid = np.zeros((H, W), dtype=bool)
        if picture:
            self.base = np.asarray(ground(picture, W, H).convert("RGB")).astype(np.float32) / 255
            self.albedo = self.base * 0.8
        else:
            top, low = (np.array(c) for c in self.lamp["sky"])
            up = np.clip(ray[..., 1] / np.linalg.norm(ray, axis=2) * 2.2, 0, 1)[..., None]
            self.base = (low + (top - low) * up).astype(np.float32)
            down = ray[..., 1] < -1e-4
            far = np.where(down, -cam.eye[1] / np.where(down, ray[..., 1], -1), 1e6)
            hit = cam.eye + ray * np.minimum(far, 1e5)[..., None]
            tile = ((np.floor(hit[..., 0] / 4) + np.floor(hit[..., 2] / 4)) % 2)[..., None]
            tone = np.array(self.lamp["ground"]) * (0.94 + 0.12 * tile)
            for f in figures:
                d = np.hypot(hit[..., 0] - f.at[0], hit[..., 2] - f.at[2])
                tone = tone * (1 - 0.35 * np.clip(1.5 - d / 1.6, 0, 1))[..., None]
            fog = np.clip(far / 160, 0, 1)[..., None] ** 0.7
            seen = down & (cam.eye[1] > 0)
            self.base = np.where(seen[..., None], tone * (1 - fog) + low * fog, self.base).astype(np.float32)
            self.albedo = np.where(seen[..., None], tone / max(self.lamp["all"], 0.1) * 0.9, 0).astype(np.float32)
            self.depth = np.where(seen, far, self.depth).astype(np.float32)
        self.normal = np.zeros((H, W, 3), dtype=np.float32)
        self.normal[..., 1] = 1
        for f in figures:
            self.figure(f, ray)
        self.at = (cam.eye + ray * np.minimum(self.depth, 1e4)[..., None]).astype(np.float32)

    def figure(self, f: Boxes, ray) -> None:
        cam, sun = self.cam, np.array((0.45, 0.8, 0.4)) / 0.98
        for c, s, tone in f.PARTS:
            lo, hi = f.at + np.array(c) - np.array(s) / 2, f.at + np.array(c) + np.array(s) / 2
            with np.errstate(divide="ignore", invalid="ignore"):
                a, b = (lo - cam.eye) / ray, (hi - cam.eye) / ray
            near, far = np.minimum(a, b), np.maximum(a, b)
            t, out = near.max(axis=2), far.min(axis=2)
            hit = (t <= out) & (t > 0.1) & (t < self.depth)
            if not hit.any():
                continue
            k = near.argmax(axis=2)[hit]
            n = np.zeros((len(k), 3), dtype=np.float32)
            n[np.arange(len(k)), k] = -np.sign(ray[hit][np.arange(len(k)), k])
            lit = self.lamp["all"] * (0.62 + self.lamp["sun"] * np.clip(n @ sun, 0, 1))
            self.base[hit] = np.array((0.80, 0.82, 0.86)) * tone * lit[:, None]
            self.albedo[hit] = 0.75 * tone
            self.depth[hit], self.normal[hit], self.solid[hit] = t[hit], n, True

    def lit(self, lamps: list[Lamp], t: float) -> np.ndarray:
        """The ground and the figure under the effect's own lights. An estimate of how far they reach, without shadows."""
        out = self.base
        for x in lamps:
            if not x.on(t) or x.bright <= 0 or x.range <= 0:
                continue
            d = x.pos + x.travel * min(max(t, 0), x.arrive) - self.at
            r = np.sqrt((d * d).sum(axis=2))
            near = np.clip(1 - r / x.range, 0, 1) ** 2
            face = np.clip((d * self.normal).sum(axis=2) / np.maximum(r, 1e-3), 0, 1) * 0.8 + 0.2
            out = out + self.albedo * (near * face * min(x.bright, 20) * 0.5)[..., None] * x.colour
        return np.array(out, dtype=np.float32) if out is self.base else out.astype(np.float32)


# ---- drawing ---------------------------------------------------------------------------------------------------------------
def through(quad, n, m):
    """The eight numbers that lead from the screen back into an n x m picture, for the four corners (left top, right top, right bottom, left bottom)."""
    rows, right = [], []
    for (x, y), (u, v) in zip(quad, ((0, 0), (n, 0), (n, m), (0, m))):
        rows += [(x, y, 1, 0, 0, 0, -u * x, -u * y), (0, 0, 0, x, y, 1, -v * x, -v * y)]
        right += [u, v]
    try:
        return np.linalg.solve(np.array(rows, dtype=float), np.array(right, dtype=float))
    except np.linalg.LinAlgError:
        return None


class Brush:
    def __init__(self, stage: Stage, veiled=False):
        """veiled: also keep how much of each pixel is hidden or lit, 0 to 1."""
        self.stage, self.cam = stage, stage.cam
        self.cost = np.zeros((stage.cam.h, stage.cam.w), dtype=np.float32)
        self.veil = np.zeros((stage.cam.h, stage.cam.w), dtype=np.float32) if veiled else None

    def card(self, c, quad, pic: list[Image.Image], colour, alpha, light, depth, count=True) -> None:
        """One flat picture on the screen. depth: how far away it is, or a depth for each of the quad's pixels is left to the ground."""
        W, H = self.cam.w, self.cam.h
        xs, ys = quad[:, 0], quad[:, 1]
        x0, y0, x1, y1 = max(0, math.floor(xs.min())), max(0, math.floor(ys.min())), min(W, math.ceil(xs.max()) + 1), min(H, math.ceil(ys.max()) + 1)
        if x1 <= x0 or y1 <= y0:
            return
        long = max(math.hypot(*(quad[1] - quad[0])), math.hypot(*(quad[2] - quad[3])))
        tall = max(math.hypot(*(quad[3] - quad[0])), math.hypot(*(quad[2] - quad[1])))
        if long * tall < 0.1:
            return
        lv = 0
        while lv + 1 < len(pic) and pic[lv + 1].width >= long and pic[lv + 1].height >= tall:
            lv += 1
        f = pic[lv]
        m = through(quad - (x0, y0), f.width, f.height)
        if m is None:
            return
        a = np.asarray(f.transform((x1 - x0, y1 - y0), Image.PERSPECTIVE, tuple(m), Image.BILINEAR)).astype(np.float32) / 255
        free = np.clip((self.stage.depth[y0:y1, x0:x1] - depth) * 4 + 1, 0, 1)[..., None]     # a soft edge where it meets something solid
        d = c[y0:y1, x0:x1]
        k = a * free
        d *= 1 - k[..., 3:] * (alpha * (1 - light))
        d += k[..., :3] * (np.asarray(colour) * alpha).astype(np.float32)
        if self.veil is not None:
            v = self.veil[y0:y1, x0:x1]
            v += (1 - v) * np.clip(np.maximum(k[..., 3] * (1 - light), k[..., :3].max(axis=2) * float(np.max(colour))) * alpha, 0, 1)
        if count:
            self.cost[y0:y1, x0:x1] += (a[..., 3] > 0.004) | (a[..., :3].max(axis=2) > 0.004)

    def frame(self, fx: Effect, t: float, only=None) -> tuple[np.ndarray, dict]:
        """The picture at t (0 to 1, not cut off) and what was in it. only: just these parts, for the checks."""
        cam, stage = self.cam, self.stage
        c = stage.lit(fx.lamps, t) if only is None else np.zeros((cam.h, cam.w, 3), dtype=np.float32)
        self.cost[:] = 0
        if self.veil is not None:
            self.veil[:] = 0
        jobs, live = [], 0
        for e in fx.emitters:
            if only is not None and e not in only:
                continue
            s = e.now(t)
            if s is None:
                continue
            x, y, z, k = cam.see(s["p"])
            quads = self.cards(e, s, x, y, k)
            tone = (1 - e.influence) + e.influence * stage.lamp["all"]
            for i in range(len(z)):
                if z[i] < 0.3 or s["alpha"][i] < 0.004 or quads[i] is None:
                    continue
                live += 1
                jobs.append((z[i] - e.z, "p", e, s, i, quads[i], tone))
        for b in fx.bands:
            if only is not None and b not in only:
                continue
            s = b.strip(t, cam.eye)
            if s is None:
                continue
            tone = (1 - b.influence) + b.influence * stage.lamp["all"]
            left, right = cam.see(s["p"] - s["half"]), cam.see(s["p"] + s["half"])
            for i in range(len(s["p"]) - 1):
                z = (left[2][i:i + 2].mean() + right[2][i:i + 2].mean()) / 2
                if min(left[2][i:i + 2].min(), right[2][i:i + 2].min()) > 0.3:
                    jobs.append((z - b.z, "b", b, s, i, (left, right), tone))
        for depth, what, e, s, i, q, tone in sorted(jobs, key=lambda j: -j[0]):
            if what == "p":
                pic = [lv[int(s["f0"][i])] for lv in e.levels]
                if s["mix"][i] > 0.02 and s["f1"][i] != s["f0"][i]:
                    pic = [Image.blend(p, lv[int(s["f1"][i])], float(s["mix"][i])) for p, lv in zip(pic, e.levels)]
                self.card(c, q, pic, s["colour"][i] * tone, float(s["alpha"][i]), e.light, depth)
            else:
                self.piece(c, e, s, i, q, tone, depth)
        return c, {"live": live, "layers": self.cost.copy()}

    def cards(self, e: Puffs, s: dict, x, y, k) -> list:
        """The four corners on the screen for each particle: left top, right top, right bottom, left bottom."""
        cam, turn = self.cam, np.radians(s["rot"])
        if e.orient == "VelocityPerpendicular":
            v = s["v"] / np.maximum(np.linalg.norm(s["v"], axis=1), 1e-9)[:, None]
            v = np.where(np.linalg.norm(s["v"], axis=1)[:, None] < 1e-6, e.turn[:, 1], v)
            helper = np.where(np.abs(v[:, 1:2]) > 0.95, np.array([[0.0, 0, 1]]), np.array([[0.0, 1, 0]]))
            a = np.cross(helper, v)
            a /= np.maximum(np.linalg.norm(a, axis=1), 1e-9)[:, None]
            b = np.cross(v, a)
            co, si = np.cos(turn)[:, None], np.sin(turn)[:, None]
            a, b = a * co - b * si, b * co + a * si
            out, corner = [None] * len(x), []
            for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1)):
                corner.append(cam.see(s["p"] + a * (sx * s["wide"] / 2)[:, None] + b * (sy * s["tall"] / 2)[:, None]))
            for i in range(len(x)):
                if min(q[2][i] for q in corner) > 0.2:
                    out[i] = np.array([(q[0][i], q[1][i]) for q in corner])
            return out
        if e.orient == "VelocityParallel":
            vx, vy = s["v"] @ cam.right, s["v"] @ cam.up
            turn = turn + np.where(np.abs(vx) + np.abs(vy) > 1e-6, np.arctan2(vx, vy) + math.pi / 2, 0)   # measured in Studio: the picture lies on its side, at Rotation -90 its top leads
        co, si = np.cos(turn), np.sin(turn)
        w, h = s["wide"] / 2 * k, s["tall"] / 2 * k
        out = []
        for i in range(len(x)):
            r, u = np.array((co[i], si[i])) * w[i], np.array((si[i], -co[i])) * h[i]          # clockwise on the screen for a rising angle
            m = np.array((x[i], y[i]))
            out.append(np.array((m - r + u, m + r + u, m + r - u, m - r - u)))
        return out

    def piece(self, c, b: Band, s: dict, i: int, q, tone, depth) -> None:
        """One segment of a strip, cut where the picture starts again. The picture's top lies at the first attachment."""
        left, right = q
        u0, u1 = float(s["u"][i]), float(s["u"][i + 1])
        cuts = [u0, *[x for x in range(math.floor(min(u0, u1)) + 1, math.ceil(max(u0, u1))) if min(u0, u1) < x < max(u0, u1)][:12], u1]
        for a, z in zip(cuts, cuts[1:]):
            if abs(z - a) < 1e-6:
                continue
            fa, fz = (a - u0) / (u1 - u0), (z - u0) / (u1 - u0)
            at = lambda side, f: np.array((side[0][i] + (side[0][i + 1] - side[0][i]) * f, side[1][i] + (side[1][i + 1] - side[1][i]) * f))  # noqa: E731
            base = math.floor((a + z) / 2)
            v0, v1 = a - base, z - base
            pic = []
            for lv in b.levels:
                top, low = max(0, min(v0, v1)) * lv.height, min(1, max(v0, v1)) * lv.height
                pic.append(lv.crop((0, math.floor(top), lv.width, max(math.floor(top) + 1, math.ceil(low)))))
            quad = np.array((at(left, fa), at(right, fa), at(right, fz), at(left, fz)))   # measured in Studio: top at the first attachment, and mirrored when it faces the camera
            if v1 < v0:
                quad = quad[[3, 2, 1, 0]]
            f = (fa + fz) / 2
            self.card(c, quad, pic, (s["colour"][i] * (1 - f) + s["colour"][i + 1] * f) * tone, float(s["alpha"][i] * (1 - f) + s["alpha"][i + 1] * f), b.light, depth)


def picture(c: np.ndarray) -> Image.Image:
    return Image.fromarray((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8))


# ---- cameras ----------------------------------------------------------------------------------------------------------------
SIDES = {"front": (0, 10), "around": (60, 10), "side": (90, 10), "back": (180, 10), "above": (0, 80)}


def cameras(fx: Effect, times, sides: list[dict], w: int, h: int, look, distance: float | None, figures: list[Boxes]):
    """One camera for each side, all equally far away, far enough that nearly everything fits."""
    p, r, a = fx.points(times)
    keep = a > 0.05
    p, r = p[keep], r[keep]
    whole = 0                                         # the figure is always in the picture from head to foot
    for f in figures:
        p = np.concatenate([p, f.at + np.array([[0, 0.3, 0], [0, 4.7, 0], [-1.6, 3, 0], [1.6, 3, 0]])])
        r, whole = np.concatenate([r, np.full(4, 0.4)]), whole + 4
    if not len(p):
        p, r = np.array([fx.middle]), np.array([1.0])
    if look is None:
        look = (np.quantile(p, 0.03, axis=0) + np.quantile(p, 0.97, axis=0)) / 2
    make = lambda d: [Camera(look, d, s["pitch"], s["yaw"], w, h) for s in sides]  # noqa: E731
    if not distance:
        for distance in (*(() if figures else (2, 3, 4, 5)), 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 23, 26, 30, 35, 40, 50, 60, 80, 100, 130, 170, 220, 300):
            share = []
            for cam in make(distance):
                x, y, z, k = cam.see(p)
                q = r * k * 0.8
                fits = (x - q > 0) & (x + q < w) & (y - q > 0) & (y + q < h) & (z > 0.5)
                share.append(fits.mean() if fits[len(fits) - whole:].all() else 0)
            if min(share) >= 0.95:
                break
    return make(distance), distance, look


def moments(fx: Effect, seconds: float, steady: bool, n: int) -> list[float]:
    """n times: even for one that never stops, closer together at the start for one that bursts."""
    if steady:
        return [seconds * (i + 0.5) / n for i in range(n)]
    fine = np.linspace(0, seconds, 181)
    live = [t for t in fine if any((s := e.now(t)) is not None and (s["alpha"] > 0.02).any() for e in fx.emitters) or any(b.strip(t, np.array((0, 5.0, 30.0))) for b in fx.bands)] or [0.0, seconds]
    return [float(live[0] + (live[-1] - live[0]) * ((i + 0.35) / n) ** 1.35) for i in range(n)]


__all__ = ["Effect", "Pictures", "Stage", "Brush", "Boxes", "cameras", "moments", "picture", "SIDES", "RATE_CAP", "FPS_CAP", "num", "ImageDraw"]
