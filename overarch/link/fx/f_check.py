"""effect_check: four rules as numbers from the simulated effect. Nothing stands still, no flat plane, no sudden new shapes, smoke that
doesn't avoid the ground or the target. What the file doesn't show is "can't tell", never "fine"."""
from __future__ import annotations

import math
import re

import numpy as np
from PIL import Image, ImageFilter

import f_open
import f_sim
from w_base import Bad, listed, many, num

SMOKE = re.compile(r"smoke|steam|dust|mist|fog|cloud|fume|fire|flame|burn|tongue|haze", re.I)
SEEN = 0.06                            # less opaque than this counts as not there
SAME, GONE = 0.80, 0.25                # shape overlap from 60 degrees round; what is left of it seen edge-on
STEP = 1 / 60


class Rule:
    def __init__(self, key: str, title: str):
        self.key, self.title, self.faults, self.bad, self.blind, self.fine, self.data = key, title, [], set(), [], [], {}

    @property
    def state(self) -> str:
        return "fault" if self.faults else "can't tell" if self.blind and not self.fine else "partly" if self.blind else "fine"


def group(rows: list[tuple[str, str]], most=6) -> list[str]:
    """(name, what is wrong) with the same fault in one line."""
    by: dict[str, list[str]] = {}
    for name, why in rows:
        by.setdefault(why, []).append(name)
    return [f"{', '.join(n[:most])}{f' and {len(n) - most} more' if len(n) > most else ''}: {why}" for why, n in by.items()]


def hidden(fx) -> dict[int, str]:
    """Parts whose real movement is in the file only as an attribute for a script, themselves or through what they hang on."""
    by, out = {n["id"]: n for n in fx.nodes}, {}
    for x in fx.items:
        chain, n = [], x.node
        while n:
            chain.append(n)
            n = by.get(n["parent"])
        chain += [by[i] for i in (x.node["props"].get(k) for k in ("Attachment0", "Attachment1")) if i in by]
        tw = sorted({a for n in chain for a in n["attributes"] if a.startswith("Tween_")})
        if tw:
            out[id(x)] = ", ".join(tw[:4])
    return out


# ---- 1. nothing stands still ------------------------------------------------------------------------------------------------
def still(fx, seconds, scripted, limit) -> Rule:
    r, rows, longest = Rule("still", "Nothing stands still"), [], {}
    for e in fx.emitters:
        if e.ends() <= 0:
            continue
        n = min(len(e.born), 400)
        keep: dict[int, float] = {}
        worst, before = 0.0, None
        t = 0.0
        while t <= seconds:
            s = e.now(t)
            if s is not None:
                now = {int(w): j for j, w in enumerate(s["who"][:n]) if s["alpha"][j] > SEEN}
                if before is not None:
                    old_i, old = before
                    for w, j in now.items():
                        if w not in old_i:
                            continue
                        k = old_i[w]
                        size = max(s["size"][j], 1e-6)
                        way = 0 if e.locked and not e.travel.any() and e.speed == (0, 0) else np.linalg.norm(s["p"][j] - old["p"][k])
                        moves = way / STEP > 0.15 * size or abs(size - old["size"][k]) / STEP > 0.08 * size or abs(s["rot"][j] - old["rot"][k]) / STEP > 4 \
                            or abs(s["wide"][j] / size - old["wide"][k] / max(old["size"][k], 1e-6)) / STEP > 0.08
                        moves = moves or (e.frames > 1 and e.f[w] > 0)
                        keep[w] = 0.0 if moves else keep.get(w, 0.0) + STEP
                        worst = max(worst, keep[w])
                before = ({w: j for w, j in now.items()}, s)
            else:
                before = None
            t += STEP
        longest[e.name] = round(worst * 1000)
        if worst * 1000 >= limit:
            if id(e) in scripted:
                r.blind.append((e.name, "stands still in the file, but a script may move it"))
            else:
                fade = len({round(float(v), 3) for v in e.trans[:, 1]}) > 1
                rows.append((e.name, f"stands still for {worst * 1000:.0f} ms{' (it only fades)' if fade else ''}: no movement, growth, turn or flipbook"))
        else:
            r.fine.append(e.name)
    for b in fx.bands:
        if b.ends() <= 0:
            continue
        span = min(b.until, seconds) - max(b.start, 0)
        if b.moves or b.travel.any():
            r.fine.append(b.name)
        elif id(b) in scripted:
            r.blind.append((b.name, "stands still in the file, but a script may move it"))
        elif span * 1000 >= limit:
            longest[b.name] = round(span * 1000)
            rows.append((b.name, f"stands still for {span * 1000:.0f} ms: TextureSpeed 0 and fixed ends"))
        else:
            r.fine.append(b.name)
    r.bad = {n for n, _ in rows}
    r.faults, r.data = group(rows), {"longest_still_ms": longest, "limit_ms": limit}
    return r


# ---- 2. no flat plane --------------------------------------------------------------------------------------------------------
def shape(fx, t, yaw, dist, size=160):
    cam = f_sim.Camera(np.array(fx.middle), dist, 10, yaw, size, size)
    brush = f_sim.Brush(f_sim.Stage(cam, "day", [], None), veiled=True)
    brush.stage.depth[:] = 1e6
    brush.frame(fx, t, only=[*fx.emitters, *fx.bands])
    return brush.veil.copy()


def centred(v):
    """The picture moved so that its middle lies in the middle."""
    s = v.sum()
    if s <= 0:
        return v
    y, x = np.mgrid[:v.shape[0], :v.shape[1]]
    return np.roll(v, (round(v.shape[0] / 2 - (y * v).sum() / s), round(v.shape[1] / 2 - (x * v).sum() / s)), axis=(0, 1))


def flat(fx, seconds, scripted, dist) -> Rule:
    r = Rule("flat", "No flat plane")
    weigh = [(sum(float((s["alpha"] * s["wide"] * s["tall"]).sum()) for e in fx.emitters if (s := e.now(t)) is not None)
              + sum(float((s["alpha"] * s["wide"]).sum()) for b in fx.bands if (s := b.strip(t, np.array((0, 5.0, 30.0))))), float(t)) for t in np.linspace(0, seconds, 46)]
    top = max(w for w, _ in weigh)
    if top <= 0:
        r.blind.append(("the effect", "nothing of it is seen at any moment"))
        return r
    full = [t for w, t in weigh if w >= 0.35 * top]
    rows = []
    for t in dict.fromkeys((full[0], full[len(full) // 2], full[-1])):
        a, b, c = (shape(fx, t, y, dist) for y in (0, 60, 90))
        base = float(a.sum())
        if base < 1:
            continue
        u, v = centred(a), centred(b)
        rows.append({"at": round(t, 3), "same_from_60": round(float(np.minimum(u, v).sum() / np.maximum(u, v).sum()), 2), "left_from_the_side": round(float(c.sum()) / base, 2)})
    if not rows:
        r.blind.append(("the effect", "too small to measure"))
        return r
    same, gone = min(x["same_from_60"] for x in rows), max(x["left_from_the_side"] for x in rows)
    few = [e.name for e in fx.emitters if e.n and e.orient.startswith("FacingCamera") and max((len(s["p"]) for t in full if (s := e.now(t)) is not None), default=0) == 1]
    r.data = {"moments": rows, "single_cards": few}
    if same > SAME:
        r.faults.append(f"the shape is {same * 100:.0f} % the same from the front and from 60 degrees round, at every moment looked at: a flat card that turns with the camera"
                        + (f". Single cards in it: {', '.join(few[:6])}{' ...' if len(few) > 6 else ''}" if few else ""))
    elif gone < GONE:
        r.faults.append(f"from the side at most {gone * 100:.0f} % of it is left: a flat sheet seen edge-on")
    else:
        r.fine.append(f"from 60 degrees round the shape is {same * 100:.0f} % the same (over {SAME * 100:.0f} % would be a flat card), from the side {gone * 100:.0f} % of it is left")
    if scripted and not r.faults:
        r.blind.append((many(len(scripted), "part"), "moved by a script this file does not hold"))
    return r


# ---- 3. no sudden new shapes ----------------------------------------------------------------------------------------------------
def cells(e) -> tuple[list, np.ndarray]:
    """The flipbook's pictures, small, and how full each is compared with the fullest."""
    lv = next((x for x in e.levels if x[0].width <= 64), e.levels[-1])
    f = [np.asarray(x)[..., :4].astype(np.float32) / 255 for x in lv]
    full = np.array([x.max(axis=2).mean() for x in f])
    return f, full / max(float(full.max()), 1e-6)


def jump(f: list) -> tuple[float, float]:
    """(biggest step inside the flipbook, step from the last picture back to the first) as a multiple of the usual step; 0 when the
    two pictures still share most of what is on them, or are nearly empty."""
    most = max(float(x.mean()) for x in f)

    def step(a, b):
        return float(np.abs(a - b).mean() / max((a.mean() + b.mean()) / 2, 1e-4)) if min(a.mean(), b.mean()) > 0.15 * most or max(a.mean(), b.mean()) > 0.6 * most else 0.0
    steps = [step(a, b) for a, b in zip(f, f[1:])]
    usual = max(float(np.median([x for x in steps if x] or [0])), 0.05)
    big, back = max(steps), step(f[-1], f[0])
    return big / usual if big > 0.8 else 0.0, back / usual if back > 0.8 else 0.0


def sudden(fx, seconds, steady, scripted) -> Rule:
    r, rows = Rule("sudden", "No sudden new shapes"), []
    begin = min((x.zero + float(x.born.min()) for x in fx.emitters if x.n), default=0.0)
    for e in fx.emitters:
        if not e.n:
            continue
        why = []
        grow, clear = e.size[:, 1], 1 - np.clip(e.trans[:, 1], 0, 1)
        big = max(grow.max(), 1e-6)
        x = np.linspace(0, 1, 61)
        size, seen = np.interp(x, e.size[:, 0], grow) / big, np.interp(x, e.trans[:, 0], clear)
        pics = e.frames > 1 and e.f.max(initial=0) > 0 and not e.stand_in
        if pics:                                     # a flipbook can start from nothing and end in nothing by itself
            f, full = cells(e)
            if e.mode != "Random" and not e.startrandom:
                last = e.frames - 1 if e.mode == "OneShot" else int(float((e.f * e.age).mean())) % e.frames
                seen[0], seen[-1] = seen[0] * min(1, full[0] * 2), seen[-1] * min(1, full[last] * 2)
        first = e.zero + float(e.born.min()) / max(e.speeded, 1e-3)
        share = 2 * big / 5
        if (first > begin + 0.05 or e.steady) and seen[0] > 0.5 and size[0] > 0.5 and share > 0.1:
            why.append(f"pops in at {seen[0] * 100:.0f} % opacity and {size[0] * 100:.0f} % of its size" + ("" if e.steady else f", {num((first - begin) * 1000)} ms after the start"))
        if seen[-1] > 0.3 and size[-1] > 0.3:
            why.append(f"cut off hard at its end: still {seen[-1] * 100:.0f} % opaque at {size[-1] * 100:.0f} % of its size")
        if e.frames > 1 and e.f.max(initial=0) > 0:
            if e.mode == "Random":
                why.append("FlipbookMode Random shows another shape every frame")
            elif not e.stand_in:
                inner, back = jump(f)
                if inner > 5:
                    why.append(f"one step in its flipbook is {num(inner)} times the usual one: a new shape in the middle")
                if e.mode == "Loop" and back > 3 and float((e.f * e.age).max()) > e.frames * 1.02:
                    why.append(f"its flipbook runs longer than one round, and the step from the last picture to the first is {num(back)} times the usual one")
            else:
                r.blind.append((e.name, "its flipbook is not on the disk"))
        rows += [(e.name, w) for w in why]
        if not why:
            r.fine.append(e.name)
    for b in fx.bands:
        if b.ends() <= 0:
            continue
        if id(b) in scripted:
            r.blind.append((b.name, "a script may fade it"))
            continue
        a = float((1 - np.clip(b.trans[:, 1], 0, 1)).max())
        if b.kind == "Beam" and a > 0.3 and (b.start > max(begin, 0) + 0.05 or not b.steady):
            rows.append((b.name, f"switches {'on and ' if b.start > max(begin, 0) + 0.05 else ''}off hard at {a * 100:.0f} % opacity"))
        else:
            r.fine.append(b.name)
    r.faults, r.bad = group(rows), {n for n, _ in rows}
    return r


# ---- 4. smoke around the ground and the target ------------------------------------------------------------------------------------
def smoke(fx, seconds, a, dist) -> Rule:
    r = Rule("smoke", "Smoke doesn't avoid the ground or the target")
    if a.get("smoke"):
        want = [w.lower() for w in a["smoke"]]
        puffs = [e for e in fx.emitters if e.n and any(w in e.name.lower() for w in want)]
        if not puffs:
            raise Bad(f"No emitter is called {', '.join(a['smoke'])}. There are: {', '.join(e.name for e in fx.emitters[:14])}.")
    else:
        puffs = [e for e in fx.emitters if e.n and SMOKE.search(f"{e.name} {e.node['props'].get('Texture') or ''}")]
    if not puffs:
        r.blind.append(("the effect", "nothing in it is called smoke, steam, dust, mist, fire or the like; name the parts in `smoke` if it has some"))
        return r
    figure = f_sim.Boxes(a.get("figure_at") or (0, 0, 0))
    low, drift, weight, over, beside = math.inf, np.zeros(3), 0.0, {}, {}
    times = np.linspace(0, seconds, 25)[1:]
    before = {}
    for t in times:
        for e in puffs:
            s = e.now(t)
            if s is None:
                continue
            seen = s["alpha"] > SEEN
            if seen.any():
                low = min(low, float((s["p"][seen, 1] - np.maximum(s["wide"], s["tall"])[seen] / 2).min()))
            w = s["alpha"] * s["wide"] * s["tall"]
            for j, k in enumerate(s["who"]):
                was = before.get((id(e), int(k)))
                if was is not None:
                    drift += (s["p"][j] - was) * w[j]
                    weight += w[j]
                before[id(e), int(k)] = s["p"][j].copy()
    n = 140
    for yaw, side in ((0, "front"), (90, "right"), (180, "back"), (270, "left")):
        cam = f_sim.Camera(figure.at + (0, 2.5, 0), 16, 5, yaw, n, n)
        body = f_sim.Stage(cam, "day", [figure], None).solid
        ring = np.asarray(Image.fromarray(body).filter(ImageFilter.MaxFilter(31))) & ~body
        brush = f_sim.Brush(f_sim.Stage(cam, "day", [], None), veiled=True)
        brush.stage.depth[:] = 1e6
        x = y = 0.0
        for t in times[::2]:
            brush.frame(fx, t, only=puffs)
            if brush.veil[ring].mean() + brush.veil[body].mean() > x + y:
                x, y = float(brush.veil[body].mean()), float(brush.veil[ring].mean())
        over[side], beside[side] = round(x, 3), round(y, 3)
    names = ", ".join(e.name for e in puffs[:6]) + (" ..." if len(puffs) > 6 else "")
    on, off = float(np.mean(list(over.values()))), float(np.mean(list(beside.values())))
    r.data = {"smoke": [e.name for e in puffs], "over_the_target": over, "beside_it": beside, "lowest_edge_studs": None if math.isinf(low) else round(low, 2)}
    if on + off < 0.004:
        r.blind.append((names, "hardly any of it near the target at `figure_at`; is that where the target stands?"))
    elif on < 0.5 * off:
        r.faults.append(f"{names}: covers {num(100 * on, 1)} % of the target but {num(100 * off, 1)} % of the space right beside it, so it leaves a hole where the target stands")
    else:
        r.fine.append(f"counted as smoke: {names}")
        r.fine.append(f"it covers {num(100 * on, 1)} % of the target and {num(100 * off, 1)} % of the space beside it (mean of 4 sides, at the fullest moment)")
    if a.get("height") is None:
        r.blind.append(("the ground", f"the file does not say how high it plays. At 2.5 studs its lowest edge is {num(low, 2)} studs over the ground; give `height`"))
    elif low > 0.5:
        r.faults.append(f"{names}: never comes nearer to the ground than {num(low, 2)} studs")
    else:
        r.fine.append(f"it reaches the ground (lowest edge {num(low, 2)} studs)")
    if weight:
        d = drift / weight * (len(times) / seconds)
        flat_ = float(np.hypot(d[0], d[2]))
        r.data["drift_studs_per_second"] = [round(float(x), 2) for x in d]
        if flat_ > max(0.3, d[1]):
            r.faults.append(f"{names}: drifts {num(flat_, 1)} studs a second sideways ({num(float(d[0]), 1)}, {num(float(d[2]), 1)} in x and z) but only {num(float(d[1]), 1)} up")
        else:
            r.fine.append(f"it moves {num(float(d[1]), 1)} studs a second up and {num(flat_, 1)} sideways")
    if any(e.node["props"].get("WindAffectsDrag") for e in puffs):
        r.blind.append((names, "wind moves it in the game"))
    return r


def effect_check(a: dict, out) -> dict:
    notes, problems = [], []
    fx = f_open.effect_of(a, notes, problems)
    if not fx.shown():
        raise Bad("Nothing in it ever switches on, so there is nothing to check: everything has Enabled off and no EmitCount or EmitDuration above 0 (or VfxOff). A script may start it in the game; to see it here, set those attributes with effect_write.")
    seconds, steady = fx.length(a["milliseconds"] / 1000 if a.get("milliseconds") else None)
    fx.begin(seconds, steady, a.get("seed", 1))
    scripted = hidden(fx)
    p, rad, w = fx.points(np.linspace(0, seconds, 24))
    p, rad = p[w > SEEN], rad[w > SEEN]
    far = float(np.quantile(np.linalg.norm(p - fx.middle, axis=1) + rad, 0.95)) if len(p) else 3.0
    dist = min(300.0, max(2.0, far * 1.7))
    rules = [still(fx, seconds, scripted, a.get("still_milliseconds", 120)), flat(fx, seconds, scripted, dist), sudden(fx, seconds, steady, scripted), smoke(fx, seconds, a, dist)]
    lines = [f"{fx.nodes[0]['name']}: {f_open.count(fx)}, {num(seconds, 2)} s, seed {a.get('seed', 1)}. "
             + ", ".join(f"{sum(r.state == s for r in rules)} {s}" for s in ("fault", "fine", "partly", "can't tell") if any(r.state == s for r in rules)) + "."]
    for r in rules:
        lines.append(f"{r.title}: {r.state.upper() if r.state == 'fault' else r.state}")
        lines += listed([f"- {x}" for x in r.faults], a.get("detail", False), 5, 700)
        if r.key in ("flat", "smoke"):
            lines += [f"- {x}" for x in r.fine]
        elif r.fine:
            whole = len(r.bad | set(r.fine) | {n for n, _ in r.blind})
            lines.append(f"- {len(r.fine)} of {whole} parts are fine." if len(r.fine) < whole else f"- all {whole} parts are fine.")
        lines += listed([f"- can't tell: {x}" for x in group(r.blind, 4)], a.get("detail", False), 3, 400)
    never = [x.name for x in fx.items if x.ends() <= 0]
    if never:
        lines.append(f"Never switched on, so not checked: {', '.join(never[:5])}{f' and {len(never) - 5} more' if len(never) > 5 else ''}.")
    lines.append("Not looked at: meshes, parts, decals, lights, and what a script does. These are measures, not taste: look at effect_sheet too.")
    lines += [x for x in f_open.cannot(fx) if x.startswith("No picture")]
    return {"text": "\n".join(lines), "problems": problems,
            "data": {"seconds": seconds, "rules": [{"rule": r.key, "state": r.state, "faults": r.faults, "fine": r.fine, "cannot_tell": [list(x) for x in r.blind], **r.data} for r in rules], "notes": notes}}


__all__ = ["effect_check"]
