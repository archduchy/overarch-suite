'Details left out.'
from __future__ import annotations

import base64
import json
import os
import re
import secrets
import time

import numpy as np
from PIL import Image

from w_base import DIM, GOOD, INK, LINE, MARK, PAD, Bad, Sheet, few_colours, fit, hex_of, lightness, log, oklab, open_rgba, resize
from w_clips import guess_grid
from w_textures_list import Gone, Row, clean, finder, load

VERSION = 1            # raise it when judge() changes: the kept numbers are made again then
C = 128                # one cell is judged at this size
SECONDS = 75           # so long may one call measure new pictures; the next call goes on
KEPT_FILES, CACHE_CAP = 30, 60_000_000
ON_BLACK, SEEN, FILLED = "on black", "see-through", "filled"
GROUND, GREY = "#16181f", "#8b8f99"


# ---- judging one picture -------------------------------------------------------------------------------------------------
def _around(a: np.ndarray, r: int) -> np.ndarray:
    """The largest value within r pixels."""
    for axis in (0, 1):
        p = np.pad(a, [(r, r) if i == axis else (0, 0) for i in (0, 1)])
        a = np.max([np.take(p, range(k, k + a.shape[axis]), axis) for k in range(2 * r + 1)], axis=0)
    return a


def _edge(w: np.ndarray) -> float:
    """How steep it is, at its outline or where most of its change lies (a hard shape in a soft glow): from 0.5 it jumps from
    nothing to full within a pixel, 0.02 is a glow. -1: no outline."""
    p = np.pad(w, 1, mode="edge")
    gy, gx = (p[2:, 1:-1] - p[:-2, 1:-1]) / 2, (p[1:-1, 2:] - p[1:-1, :-2]) / 2
    own = np.hypot(gx, gy)
    g, top = _around(own, 1), _around(w, 4)
    on = w > 0.12 * w.max()
    q = np.pad(on, 1, constant_values=True)   # where the picture is cut off is no outline
    rim = on & ~(q[2:, 1:-1] & q[:-2, 1:-1] & q[1:-1, 2:] & q[1:-1, :-2])
    if rim.sum() < 8:
        return -1.0
    every = np.sort(own.ravel())[::-1]
    most = float(every[np.searchsorted(np.cumsum(every), every.sum() * 0.4)]) / float(w.max())   # 40 % of the change is steeper
    return max(float(np.median((g[rim] / np.maximum(top[rim], 0.05)).clip(0, 1))), most)


def _shapes(w: np.ndarray, core=False) -> tuple[int, np.ndarray]:
    """(how many separate shapes there are, a mask without the specks). core: only what is really solid counts."""
    k = max(1, -(-max(w.shape) // 64))
    h, b = -(-w.shape[0] // k), -(-w.shape[1] // k)
    v = np.pad(w, ((0, h * k - w.shape[0]), (0, b * k - w.shape[1]))).reshape(h, k, b, k)
    on = v.mean(axis=(1, 3)) > 0.5 * float(w.max()) if core else v.max(axis=(1, 3)) > max(0.04, 0.05 * float(w.max()))
    left, parts = {(int(y), int(x)) for y, x in np.argwhere(on)}, []
    while left:
        todo, part = [left.pop()], []
        while todo:
            y, x = at = todo.pop()
            part.append(at)
            for q in ((y, x - 1), (y, x + 1), (y - 1, x), (y + 1, x), (y - 1, x - 1), (y - 1, x + 1), (y + 1, x - 1), (y + 1, x + 1)):
                if q in left:
                    left.remove(q)
                    todo.append(q)
        parts.append(part)
    most, keep = max(map(len, parts), default=0), np.zeros((h, b), dtype=bool)
    for part in parts:
        if len(part) >= 0.02 * most:
            keep[tuple(np.array(part).T)] = True
    return sum(len(x) >= 0.2 * most for x in parts), keep.repeat(k, 0).repeat(k, 1)[:w.shape[0], :w.shape[1]]


def _fade(w: np.ndarray, box, hard: bool) -> tuple[str, bool]:
    """(where it fades to, is it a ring)"""
    x0, y0, x1, y1 = box
    s = w[y0:y1, x0:x1]
    h, b = s.shape
    if min(h, b) < 6:
        return "", False
    across, down = np.sort(s, axis=0)[-3:].mean(axis=0), np.sort(s, axis=1)[:, -3:].mean(axis=1)   # the brightest of each column and row
    low = {}
    for one, two, line in (("left", "right", across), ("top", "bottom", down)):
        n = max(2, round(len(line) * 0.1))
        top = max(float(np.percentile(line, 95)), 1e-3)
        low[one], low[two] = float(line[:n].mean()) / top, float(line[-n:].mean()) / top
        for end, at in ((one, len(line) // 4), (two, -len(line) // 4)):
            if hard and line[at] > 0.85 * top:
                low[end] = 1.0   # full until shortly before its end: that is a tip, not a fade
    if hard:   # a cone that fades upwards is no fade to its sides, and a thin bolt is only thin
        on, says = s > 0.05 * float(s.max()), []
        for axis in (0, 1):   # how much of the change goes along each axis
            n = on.sum(axis=axis)
            mean = (s * on).sum(axis=axis) / np.maximum(n, 1)
            says.append(float((n * (mean - s[on].mean()) ** 2).sum()) / max(float(((s[on] - s[on].mean()) ** 2).sum()), 1e-6))
        thin = float(on.mean()) < 0.42
        for (one, two), mine, other in ((("left", "right"), says[0], says[1]), (("top", "bottom"), says[1], says[0])):
            if thin or mine < max(0.55, 0.5 * other):
                low[one] = low[two] = 1.0
    off = [k for k, v in low.items() if v < 0.42]
    yy, xx = np.mgrid[0:h, 0:b]
    dx, dy = (xx - (b - 1) / 2) / (b / 2), (yy - (h - 1) / 2) / (h / 2)
    r, turn = np.hypot(dx, dy), ((np.arctan2(dy, dx) + np.pi) / (2 * np.pi) * 24).astype(int) % 24
    ring = False
    if max(h, b) < 1.6 * min(h, b):   # nearly all the way round at one distance, and little in the middle
        for at in (0.5, 0.6, 0.7, 0.8, 0.9):
            belt = np.abs(r - at) < 0.1
            strong = np.array([float(s[belt & (turn == k)].mean()) for k in range(24) if (belt & (turn == k)).any()])
            ring = ring or float((strong > 0.35 * strong.max()).mean()) > 0.7 and float(s[r < 0.25].mean()) < 0.25 * float(np.median(strong))
    if len(off) == 4 or len(off) == 3 and max(low.values()) < 0.7:
        return "outward", bool(ring)
    other = {"left": "right", "right": "left", "top": "bottom", "bottom": "top"}
    if len(off) == 1 and low[other[off[0]]] < 0.7 or len(off) == 2 and other[off[0]] != off[1]:
        off = []   # uneven, but no clear direction
    return "towards the " + ", ".join(off[:-1]) + " and " * (len(off) > 1) + off[-1] if off else "", bool(ring)


def _repeats(p: np.ndarray, w: np.ndarray) -> tuple[bool, bool]:
    """Does it go on without a seam when it is laid next to itself: (left to right, top to bottom)?"""
    out = []
    for q, v in ((p.transpose(1, 0, 2), w.T), (p, w)):   # the rows of q are the columns or the rows of the picture
        rim = float(np.maximum(v[0], v[-1]).mean())
        if len(q) < 24 or rim < 0.02 or rim < 0.2 * float(np.median(v.mean(axis=1))):
            out.append(False)   # its border is (nearly) empty: next to itself there is a gap
            continue
        step = np.abs(np.diff(q, axis=0)).mean(axis=(1, 2))
        bend = np.abs(q[2:] - 2 * q[1:-1] + q[:-2]).mean(axis=(1, 2))
        seam = float(np.abs(q[0] - q[-1]).mean())
        kink = max(float(np.abs(q[1] - 2 * q[0] + q[-1]).mean()), float(np.abs(q[0] - 2 * q[-1] + q[-2]).mean()))
        out.append(seam <= 1.6 * float(np.median(step)) + 0.006 and kink <= 2.0 * float(np.median(bend)) + 0.008)
    return out[0], out[1]


def _grid(row: Row, im: Image.Image) -> tuple[int, bool]:
    """(cells in a row, was it guessed)"""
    if row.grid:
        return int(row.grid[0]), False
    if row.frames:
        return 1, False
    g = guess_grid(im) if im.width == im.height and im.width >= 128 else None
    return (g[0], True) if g else (1, False)


def judge(row: Row, im: Image.Image) -> dict:
    """What a texture is like, in plain numbers and words, and its fingerprint for the comparison."""
    n, guessed = _grid(row, im)
    k = min(1, C * n / max(im.size))
    small = im.convert("RGBa").resize((max(n, round(im.width * k / n) * n), max(n, round(im.height * k / n) * n)), Image.BOX)
    p = np.asarray(small, dtype=np.float32) / 255
    h, b = p.shape[0] // n, p.shape[1] // n
    cells = [p[y * h:(y + 1) * h, x * b:(x + 1) * b] for y in range(n) for x in range(n)]
    if float((p[..., 3] < 0.98).mean()) > 0.01:
        ground, ws = SEEN, [c[..., 3] for c in cells]
    else:
        light = [c[..., :3].max(axis=2) for c in cells]
        rims = np.concatenate([np.concatenate([v[0], v[-1], v[:, 0], v[:, -1]]) for v in light])
        ground = ON_BLACK if float(np.median(rims)) < 0.06 or "black" in row.ground else FILLED
        ws = light if ground == ON_BLACK else [np.ones_like(v) for v in light]
    much = [float(w.mean()) for w in ws]
    best = int(np.argmax(much))
    w, q = ws[best], cells[best]
    f = {"size": list(im.size), "grid": f"{n}x{n}" if n > 1 else "", "guessed": guessed, "ground": ground, "frame": best, "frames": sum(m > 0.001 for m in much), "empty": much[best] < 0.001,
         "shapes": 1, "edge": "", "steep": 0, "fade": "", "ring": False, "repeats": [False, False], "cover": round(float((w > 0.1).mean()), 3), "pixel": few_colours(im)}
    if f["empty"]:
        return {**f, "colour": "#000000", "tint": "", "dark": False, "print": None}
    parts, m = _shapes(w) if ground != FILLED else (1, np.ones_like(w, dtype=bool))
    m &= w > max(0.04, 0.05 * float(w.max()))
    ys, xs = np.flatnonzero(m.any(axis=1)), np.flatnonzero(m.any(axis=0))
    box = (int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1) if len(xs) else (0, 0, b, h)
    f["shapes"] = parts
    if float((w > 0.5).mean()) <= 0.97:   # otherwise it fills its square and has no outline of its own
        some = [w] + [ws[i] for i in np.linspace(0, len(ws) - 1, 7).astype(int) if i != best and much[i] > 0.15 * much[best]]
        steep = [s for s in map(_edge, some) if s >= 0]
        if steep:
            f["steep"] = round(float(np.median(steep)), 3)
            f["edge"] = "hard" if f["steep"] >= 0.27 else "soft" if f["steep"] < 0.17 else "fairly soft"
        if f["edge"] == "hard":   # shapes that touch only by a stem or in their glow
            n_core, core = _shapes(w, True)
            f["shapes"] = max(parts, n_core) if core.sum() > 0.45 * m.sum() else parts
        f["fade"], f["ring"] = _fade(w, box, f["edge"] == "hard")
        if f["shapes"] > 1 and f["edge"] == "hard":
            f["fade"] = ""   # that would only be how the shapes lie
    if n == 1:
        f["repeats"] = list(_repeats(q, w))
        if any(f["repeats"]):
            f["shapes"] = 1
    f["ring"] = f["ring"] and f["shapes"] < 5
    colour = (q[..., :3].sum(axis=(0, 1)) / max(float(w.sum()), 1e-3)).clip(0, 1) * 255
    f["colour"] = hex_of(colour)
    f["tint"] = "white" if colour.min() > 225 else "grey" if colour.max() - colour.min() < 14 else ""
    f["dark"] = ground == SEEN and float(lightness(colour)) < 42
    f["print"] = _print(q, w, box, colour, f["steep"])
    return f


def _print(q, w, box, colour, steep) -> dict:
    """The fingerprint: the shape in its own box, 16 x 16; how fine its detail is; its proportions and its colour."""
    v = w if float(w.min()) < 0.9 else q[..., :3] @ np.array([0.3, 0.6, 0.1], dtype=np.float32)
    v = v / max(float(v.max()), 1e-3)
    x0, y0, x1, y1 = box
    im = Image.fromarray((v * 255).astype(np.uint8)).crop(box)
    s = max(im.size)
    sq = Image.new("L", (s, s))
    sq.paste(im, ((s - im.width) // 2, (s - im.height) // 2))
    fine, last = [], np.asarray(sq.resize((64, 64), Image.BOX if s >= 64 else Image.BICUBIC), dtype=np.float32) / 255
    mean = max(float(last.mean()), 0.02)
    for side in (32, 16, 8):
        low = last.reshape(side, 2, side, 2).mean(axis=(1, 3))
        fine.append(round(float(np.abs(last - low.repeat(2, 0).repeat(2, 1)).mean()) / mean, 4))
        last = low
    lab = oklab(np.array(colour, dtype=np.float32))
    return {"map": base64.b64encode(np.asarray(sq.resize((16, 16), Image.BOX)).tobytes()).decode(), "fine": fine, "steep": steep, "long": round(min(x1 - x0, y1 - y0) / max(x1 - x0, y1 - y0), 3),
            "lab": [round(float(x), 3) for x in lab]}


# ---- comparing -----------------------------------------------------------------------------------------------------------
def _map(p: dict) -> np.ndarray:
    return np.frombuffer(base64.b64decode(p["map"]), np.uint8).reshape(16, 16).astype(np.float32) / 255


def closeness(p: dict, every: list[dict]) -> np.ndarray:
    """0 to 100 for each. A particle turns, so the best of the eight ways to lay it down counts."""
    m, all_ = _map(p), np.stack([_map(x) for x in every])
    best = np.full(len(every), 9, dtype=np.float32)
    for flip in (m, m[:, ::-1]):
        for turn in range(4):
            t, d = np.rot90(flip, turn), 0
            for side in (16, 8):
                a = t.reshape(side, 16 // side, side, 16 // side).mean(axis=(1, 3))
                b = all_.reshape(-1, side, 16 // side, side, 16 // side).mean(axis=(2, 4))
                d = d + 0.5 * np.abs(b - a).sum(axis=(1, 2)) / np.maximum((b + a).sum(axis=(1, 2)), 1e-3)
            best = np.minimum(best, d)

    def off(key, k):
        return np.minimum(np.abs(np.array([x[key] for x in every], dtype=np.float32) - np.array(p[key], dtype=np.float32)) * k, 1)
    lab = np.minimum(np.sqrt((((np.array([x["lab"] for x in every]) - np.array(p["lab"])) * [0.5, 1, 1]) ** 2).sum(axis=1)) * 4, 1)
    far = 0.6 * np.minimum(best * 1.3, 1) + 0.14 * off("fine", 2.5).mean(axis=1) + 0.12 * off("steep", 2.2) + 0.06 * off("long", 1.5) + 0.08 * lab
    return (100 * (1 - far)).clip(0, 100)


# ---- the lists and their kept numbers ------------------------------------------------------------------------------------
class Lists:
    def __init__(self, a: dict):
        self.rows, self.notes, self.problems, self.kept, self.new, self.of = [], [], [], {}, set(), {}
        self.cache, self.broken = a["cache"], {}
        for spec in a["lists"]:
            try:
                rows, notes = load(spec, a["closed"])
            except (Gone, OSError) as e:
                self.problems.append(str(e) if isinstance(e, Gone) else f"{spec['name']} can't be read ({e.strerror or type(e).__name__}).")
                continue
            self.rows += rows
            self.notes += notes
            keys = {r.key for r in rows if r.key}
            self.kept.update({k: v for k, v in self._read(spec["key"]).items() if k in keys})
            self.of.update(dict.fromkeys(keys, spec["key"]))
        if not self.rows:
            raise Bad(" ".join(self.problems) or "There is no texture list.")

    def _read(self, key: str) -> dict:
        try:
            p = os.path.join(self.cache, key + ".json")
            if os.path.getsize(p) > CACHE_CAP:
                return {}
            with open(p, encoding="utf-8") as f:
                d = json.load(f)
            return d["seen"] if d.get("version") == VERSION and isinstance(d.get("seen"), dict) else {}
        except (OSError, ValueError, AttributeError, KeyError, RecursionError):
            return {}

    def save(self) -> None:
        """Only numbers: the key of a picture is a checksum, not its name."""
        for key in {self.of[k] for k in self.new}:
            seen = {**{k: v for k, v in self._read(key).items() if k in self.of}, **{k: v for k, v in self.kept.items() if self.of.get(k) == key}}
            part = os.path.join(self.cache, f"{key}.{secrets.token_hex(3)}.part")
            try:
                with open(part, "w", encoding="utf-8") as f:
                    json.dump({"version": VERSION, "seen": seen}, f, separators=(",", ":"))
                os.replace(part, os.path.join(self.cache, key + ".json"))
                old = sorted((e for e in os.scandir(self.cache) if e.is_file(follow_symlinks=False)), key=lambda e: e.stat().st_mtime, reverse=True)
                for e in old[KEPT_FILES:]:
                    os.remove(e.path)
            except OSError as e:
                log(f"the measured numbers of {key} were not kept: {e}")
                try:
                    os.remove(part)
                except OSError:
                    pass
        self.new.clear()

    def facts(self, r: Row, im: Image.Image | None = None) -> dict | None:
        """None when its picture can't be read; `broken` says why."""
        if r.key not in self.kept:
            if r.key in self.broken:
                return None
            try:
                self.kept[r.key] = json.loads(json.dumps(judge(r, im or open_rgba(r.file)), default=lambda v: v.item()))
                if r.key in self.of:
                    self.new.add(r.key)
            except Bad as e:
                self.broken[r.key] = str(e)
                return None
        return self.kept[r.key]

    def measure(self, rows: list, seconds: float) -> int:
        """Judges those not judged yet. Gives how many are still left when the time is up."""
        end, open_ = time.monotonic() + seconds, [r for r in rows if r.key and r.key not in self.kept]
        for n, r in enumerate(open_):
            if time.monotonic() > end:
                self.save()
                return len(open_) - n
            self.facts(r)
            if n % 200 == 199:
                self.save()
        self.save()
        return 0


# ---- words ---------------------------------------------------------------------------------------------------------------
def behaves(f: dict | None, brief=False) -> list[str]:
    """How it will look as a particle, in a few words: outline, tiling, ground, colour."""
    if f is None:
        return []
    if f["empty"]:
        return ["EMPTY: nothing to see in it"]
    first = f"{f['edge']} edge" if f["edge"] else "fills its whole square"
    if f["ring"]:
        first += ", hollow middle"
    if f["fade"]:
        first += ", fades " + f["fade"].replace("towards the ", "to " if brief else "towards the ")
    if f["shapes"] > 1:
        first += f", {f['shapes'] if f['shapes'] < 13 else 'many'} separate shapes{'' if brief else ' in one particle'}"
    out, (x, y) = [first], f["repeats"]
    if not f["grid"]:
        out.append("tiles both ways" if x and y else "tiles left to right" if x else "tiles top to bottom" if y else "does not tile")
    return out + [f["ground"], f["colour"] + (f" ({f['tint']})" if f["tint"] else "")]


def layout(r: Row, f: dict | None) -> str:
    grid = f["grid"] if f else r.grid
    if not grid:
        return "single"
    count = int(grid[0]) ** 2
    seen = f"{f['frames']} of {count} frames filled" if f and f["frames"] < count else f"{count} frames"
    return ", ".join(x for x in (f"{grid} sheet{' (guessed)' if f and f['guessed'] else ''}", seen, r.mode, f"{r.fps} fps" if r.fps else "") if x)


FREE = re.compile(r"cc.?0\b.*|public domain.*|ours|own|none needed|unlicense", re.I)


def licence(r: Row, detail=False) -> str:
    if not r.licence:
        return "licence unknown" + (f", by {r.author}" if r.author else "")
    if FREE.fullmatch(r.licence):
        return r.licence + (f", by {r.author}" if r.author else "")
    return f"{r.licence}, CREDIT NEEDED: {r.author or 'the maker'}" + (f", {r.source}" if r.source and detail else "")


def told(n: int, r: Row, f: dict | None, why: str, many_lists: bool, detail: bool, lead="") -> str:
    parts = [f"{n}. {r.name or '(no name)'}{lead}", f"id {r.id}" if r.id else "not uploaded (no id)", r.category, layout(r, f)]
    parts += behaves(f) if f else [f"NOT SEEN: {why or 'no picture of it on this PC'}"]
    return " · ".join(p for p in [*parts, licence(r, detail), r.list if many_lists else ""] if p)


def as_data(n: int, r: Row, f: dict | None, why: str) -> dict:
    d = {"n": n, "id": r.id, "texture": f"rbxassetid://{r.id}" if r.id else "", "name": r.name, "category": r.category, "list": r.list, "seen": bool(f), "file": r.file.replace("\\", "/"),
         "license": r.licence, "author": r.author, "source": r.source, "use": r.use, "layout": (f["grid"] if f else r.grid) or "single", "mode": r.mode, "fps": r.fps, "why": why}
    if f:
        d |= {k: f[k] for k in ("size", "frames", "shapes", "edge", "steep", "fade", "ring", "ground", "colour", "cover")} | {"tiles_x": f["repeats"][0], "tiles_y": f["repeats"][1]}
    return {k: v for k, v in d.items() if v not in ("", None)}


# ---- the contact sheet ---------------------------------------------------------------------------------------------------
CARD, BIG, SIDE, GAP, HIGH = 336, 236, 76, 14, 330


def _on(im: Image.Image, f: dict) -> Image.Image:
    """The way the game shows it: one on black is added to the ground, so its black is gone."""
    if f["ground"] != ON_BLACK:
        return im
    ground = np.array([int(GROUND[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.int16)
    return Image.fromarray((np.asarray(im.convert("RGB")).astype(np.int16) + ground).clip(0, 255).astype(np.uint8)).convert("RGBA")


def _cell(im: Image.Image, f: dict, i: int) -> Image.Image:
    n = int(f["grid"][0]) if f["grid"] else 1
    w, h = im.width // n, im.height // n
    return im.crop((i % n * w, i // n * h, i % n * w + w, i // n * h + h))


def card(s: Sheet, x: int, y: int, im: Image.Image, f: dict, lines: list[str], head: str, colour=LINE) -> None:
    spec = GREY if f["dark"] else GROUND
    n = int(f["grid"][0]) ** 2 if f["grid"] else 1
    s.put(_on(fit(_cell(im, f, f["frame"]), BIG, BIG, f["pixel"]), f), x, y, BIG, BIG, spec)
    s.frame(x, y, BIG, BIG, colour, 1 if colour == LINE else 3)
    sx, sy = x + BIG + 8, y
    if n > 1:      # moments of the sheet
        for i in (0, (n - 1) // 2, n - 1):
            s.put(_on(fit(_cell(im, f, i), SIDE - 2, SIDE - 2, f["pixel"]), f), sx, sy, SIDE, SIDE, spec)
            s.text(sx + 3, sy + SIDE - 16, str(i + 1), 11, "#202228" if f["dark"] else DIM)
            sy += SIDE + 4
    else:          # next to itself when it tiles, and small as in a game
        if any(f["repeats"]):
            nx, ny = 1 + f["repeats"][0], 1 + f["repeats"][1]
            one = _on(fit(im, SIDE // max(nx, ny), SIDE // max(nx, ny)), f)
            s.im.paste(Image.new("RGBA", (SIDE, SIDE), spec), (sx, sy))
            for k in range(nx * ny):
                s.put(one, sx + (SIDE - nx * one.width) // 2 + k % nx * one.width, sy + (SIDE - ny * one.height) // 2 + k // nx * one.height)
            s.frame(sx, sy, SIDE, SIDE, GOOD)
            s.text(sx, sy + SIDE + 2, "tiled", 11, GOOD)
            sy += SIDE + 20
        for z in (48, 24):
            s.put(_on(fit(im, z, z), f), sx, sy, SIDE, z + 8, spec)
            sy += z + 12
    s.text(x, y + BIG + 6, head, 17, INK if colour == LINE else colour, True, CARD - 14)
    for i, t in enumerate(lines[:4]):
        s.text(x, y + BIG + 29 + i * 17, t, 13, INK if i == 0 else DIM, width=CARD - 14)


def _lines(r: Row, f: dict) -> list[str]:
    b = behaves(f, True)
    if f["empty"]:
        return [f"id {r.id}" if r.id else "not uploaded", *b]
    kind = [layout(r, f)] + b[1:2] * (not f["grid"])
    return [f"id {r.id}" if r.id else "not uploaded", b[0], " · ".join(kind), " · ".join(b[-2:] + ["shown on grey"] * f["dark"])]


def contact(cards: list, title: str, sub: str) -> Image.Image:
    """cards: (picture, its facts, lines, headline[, colour])"""
    across = min(4, max(2, len(cards)))
    rows = -(-len(cards) // across)
    s = Sheet(2 * PAD + across * (CARD + GAP) - GAP, Sheet.TOP + rows * (HIGH + GAP) + 6, title, sub)
    for i, c in enumerate(cards):
        card(s, PAD + i % across * (CARD + GAP), Sheet.TOP + i // across * (HIGH + GAP), *c)
    return s.done()


def _show(lists: Lists, r: Row):
    """(the picture, no larger than it is drawn; its facts), or None"""
    try:
        im = open_rgba(r.file)
    except Bad as e:
        lists.broken[r.key] = str(e)
        return None
    f = lists.facts(r, im)
    if f is None:
        return None
    n = int(f["grid"][0]) if f["grid"] else 1
    k = min(1, 2 * BIG * n / max(im.size))
    return (resize(im, max(n, im.width * k // n * n), max(n, im.height * k // n * n)) if k < 1 else im), f


# ---- the tools -----------------------------------------------------------------------------------------------------------
def _chosen(lists: Lists, a: dict) -> list:
    rows = lists.rows
    if a.get("category"):
        want = a["category"].lower()
        rows = [r for r in rows if r.category.lower() == want] or [r for r in rows if want in r.category.lower()]
        if not rows:
            raise Bad(f"There is no category “{clean(a['category'], 60)}”. There are: {_categories(lists)}.")
    if a.get("kind"):   # a sheet that no list calls one shows only once it was looked at
        rows = [r for r in rows if bool(r.grid or (not r.frames and lists.kept.get(r.key, {}).get("grid"))) == (a["kind"] == "sheet")]
    return rows


def _categories(lists: Lists) -> str:
    names: dict[str, int] = {}
    for r in lists.rows:
        if r.category:
            names[r.category] = names.get(r.category, 0) + bool(r.file)
    every = sorted(names, key=lambda k: -names[k])
    return ", ".join(f"{k} ({names[k]})" for k in every[:40]) + (" ..." if len(every) > 40 else "") + "; the number is how many have a picture here" if every else "none"


def _left(n: int, what: str) -> list[str]:
    return [f"{n:,} pictures are not measured yet, so {what} may be missing. Call again: it goes on where it stopped."] if n else []


def texture_search(a: dict, out) -> dict:
    lists = Lists(a)
    left = lists.measure([r for r in lists.rows if not r.frames and not r.grid], SECONDS) if a.get("kind") else 0
    rows, words, note = _chosen(lists, a), a.get("words", ""), []
    if words:
        fits = finder(words, a.get("makers", False))
        if not fits.words:
            raise Bad("There is no word in `words`.")
        found = [(n, s, r) for r in rows for n, s in (fits(r),) if n]
        top = max((n for n, _, _ in found), default=0)
        if 0 < top < fits.words:
            note.append(f"Nothing has all {fits.words} words; these have {top} of them.")
        found = sorted(((s, r) for n, s, r in found if n == top), key=lambda x: (not x[1].file, -x[0]))
        rows = [r for _, r in found]
    else:
        rows = sorted(rows, key=lambda r: not r.file)
    seen, measured = [r for r in rows if r.file], bool(a.get("edge") or "tiles" in a)
    unseen = len(rows) - len(seen)
    if a.get("with_picture", True):
        rows = seen
    if measured:
        left = max(left, lists.measure(seen, SECONDS))
        soft = {"soft": ("soft", "fairly soft"), "hard": ("hard",)}.get(a.get("edge"))
        rows = [r for r in seen if (f := lists.kept.get(r.key)) and not f["empty"] and (not soft or f["edge"] in soft) and ("tiles" not in a or any(f["repeats"]) == a["tiles"])]
    note += _left(left, "some")
    if unseen and (measured or a.get("with_picture", True)):
        note.append(f"{unseen:,} more fit by name alone, with no picture on this PC" + (", so nothing can be measured." if measured else " (with_picture: false lists them; nobody has looked at them)."))
    what = f"“{clean(words, 60)}”" if words else "these choices"
    if not rows:
        text = [f"No texture{' with a picture' * a.get('with_picture', True)} for {what}.", f"Categories: {_categories(lists)}.", *["Makers' names are searched only with makers: true."] * bool(words and not a.get("makers")), *note, *lists.notes]
        return {"text": "\n".join(text), "data": {"found": 0, "without_picture": unseen, "textures": []}, "problems": lists.problems}
    per, page = a.get("per_page", 12), a.get("page", 1)
    pages = -(-len(rows) // per)
    if page > pages:
        raise Bad(f"There {'is only 1 page' if pages == 1 else f'are only {pages} pages'}.")
    first, cards, text, data = (page - 1) * per, [], [], []
    many_lists = len({r.list for r in lists.rows}) > 1
    for n, r in enumerate(rows[first:first + per], first + 1):
        got = _show(lists, r) if r.file else None
        f, why = (got[1], "") if got else (None, lists.broken.get(r.key, ""))
        if got:
            cards.append((got[0], f, _lines(r, f), f"{n}  {r.name}"))
        text.append(told(n, r, f, why, many_lists, a.get("detail", False)))
        data.append(as_data(n, r, f, why))
    lists.save()
    head = f"{len(rows):,} texture{'s' * (len(rows) != 1)}" + f" for {what}" * bool(words) + (f", page {page} of {pages:,}" if pages > 1 else "")
    if cards:
        out.page(contact(cards, a.get("title") or head, "Large, then small as in a game, or three moments of a sheet. Pictures on black are added to the ground, as with LightEmission 1."))
    return {"text": "\n".join([head + ".", *text, *note, *lists.notes]), "data": {"found": len(rows), "pages": pages, "without_picture": unseen, "textures": data}, "problems": lists.problems}


def texture_similar(a: dict, out) -> dict:
    lists = Lists(a)
    if a.get("id"):
        mine = [r for r in lists.rows if r.id == a["id"]]
        if not mine:
            raise Bad(f"No list has a texture with the id {a['id']}. Give its picture with `picture` instead.")
        r = next((x for x in mine if x.file), None)
        if r is None:
            raise Bad(f"{mine[0].name} ({a['id']}) is in a list, but its picture is not on this PC, so nothing can be compared with it. If you have the picture, give it with `picture`.")
    else:
        r = Row("", 0, a["picture"], "yours", "", clean(os.path.basename(a["picture"]), 60), *[""] * 10)
    got = _show(lists, r)
    if got is None:
        raise Bad(lists.broken[r.key])
    im, f = got
    if not f["print"]:
        raise Bad(f"{r.name} is empty, so nothing is like it.")
    left = lists.measure(lists.rows, SECONDS)
    others = [x for x in _chosen(lists, a) if x.key != r.key and lists.kept.get(x.key, {}).get("print")]
    if not others:
        raise Bad("There is no other picture to compare it with.")
    near = closeness(f["print"], [lists.kept[x.key]["print"] for x in others])
    order = np.argsort(-near, kind="stable")[:a.get("count", 11)]
    many_lists = len({x.list for x in lists.rows}) > 1
    cards, text, data = [(im, f, _lines(r, f) if r.id else ["your picture"] + _lines(r, f)[1:], f"THIS ONE  {r.name}", MARK)], [], []
    for n, i in enumerate(order, 1):
        x, per_cent = others[i], int(round(float(near[i])))
        shown = _show(lists, x)
        if shown is None:
            continue
        cards.append((shown[0], shown[1], _lines(x, shown[1]), f"{n}  {per_cent} %  {x.name}"))
        text.append(told(n, x, shown[1], "", many_lists, a.get("detail", False), f", {per_cent} % ({word(per_cent)})"))
        data.append({**as_data(n, x, shown[1], ""), "close": per_cent})
    out.page(contact(cards, a.get("title") or f"Like {r.name}", "Yellow frame: the one it was compared with. 100 % is the same picture; how it is turned does not count."))
    head = [f"Closest to {r.name}{f' (id {r.id})' if r.id else ''}, among {len(others):,} pictures. It is: {' · '.join([layout(r, f), *behaves(f)])}."]
    if near[order[0]] < 65:
        head.append("Nothing is really close to it.")
    note = _left(left, "a closer one")
    if lists.broken:
        note.append(f"{len(lists.broken)} of the pictures can't be read, such as: {next(iter(lists.broken.values()))}")
    return {"text": "\n".join(head + text + note + lists.notes), "data": {"like": as_data(0, r, f, ""), "compared": len(others), "textures": data}, "problems": lists.problems}


def word(near: int) -> str:
    return "nearly the same" if near >= 93 else "close" if near >= 80 else "a bit alike" if near >= 65 else "not alike"
