"""Numbers about one picture, so it can be judged without looking at it. And: which ones break a set."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageFilter

from w_base import DARK, LIGHT, box_of, few_colours, hex_of, lightness, luminance, num, oklab, ratio, resize, rgb_of, solid, weight

SIDES = ("left", "top", "right", "bottom")


def layers(mask: np.ndarray, most=130) -> np.ndarray:
    """For each pixel, how many layers can be peeled off before it is reached (1 = at the rim)."""
    m = np.pad(mask, 1)
    depth = m.astype(np.int16)
    for i in range(1, most):
        p = m
        m = p[1:-1, 1:-1] & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
        if i % 2 == 0:
            m &= p[:-2, :-2] & p[2:, 2:] & p[:-2, 2:] & p[2:, :-2]
        if not m.any():
            break
        m = np.pad(m, 1)
        depth += m
    return depth[1:-1, 1:-1]


def main_colours(im: Image.Image, most=8) -> tuple[int, list[dict]]:
    """How many colours really carry the picture (half a percent or more, near ones counted as one), and the largest."""
    k = 160 / max(im.size)
    s = im if k >= 1 else im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.BOX)
    a = np.asarray(s)
    px = a[a[..., 3] > 200][:, :3]
    if not len(px):
        return 0, []
    lab = oklab(px)
    key = np.round(lab / 0.05).astype(np.int32)
    _, back, n = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    back = back.reshape(-1)
    order = np.argsort(-n)
    mean = np.stack([np.bincount(back, weights=px[:, c], minlength=len(n)) / n for c in range(3)], axis=1)
    labs = oklab(mean)
    groups: list[list] = []
    for i in order:
        for g in groups:
            if float(np.linalg.norm(labs[i] - g[0])) < 0.075:
                g[2] += int(n[i])
                break
        else:
            groups.append([labs[i], mean[i], int(n[i])])
    groups.sort(key=lambda g: -g[2])
    total = len(px)
    return sum(1 for g in groups if g[2] / total >= 0.005), [{"colour": hex_of(g[1]), "share": round(100 * g[2] / total, 1)} for g in groups[:most]]


def facts(im: Image.Image, grounds=(LIGHT, DARK)) -> dict:
    """Everything in percent of the picture's side or area, so pictures of different sizes can be compared."""
    W, H = im.size
    f: dict = {"width": W, "height": H, "transparent": not solid(im)}
    w = weight(im)
    b = box_of(w)
    if b is None:
        return {**f, "empty": True}
    f["empty"] = False
    f["content"] = [b[0], b[1], b[2] - b[0], b[3] - b[1]]
    edge = (b[0], b[1], W - b[2], H - b[3])
    f["edge_px"] = dict(zip(SIDES, edge))
    f["edge"] = {s: round(100 * e / (W if i % 2 == 0 else H), 1) for i, (s, e) in enumerate(zip(SIDES, edge))}
    rims = (w[:, 0], w[0], w[:, -1], w[-1])
    f["cut"] = {}
    if f["transparent"]:
        for s, r in zip(SIDES, rims):
            n = int((r > 0.5).sum())
            if n >= max(2, 0.02 * len(r)):
                f["cut"][s] = round(100 * n / len(r))
    f["off_centre"] = [round(100 * ((b[0] + b[2]) / 2 / W - 0.5), 1), round(100 * ((b[1] + b[3]) / 2 / H - 0.5), 1)]
    f["fills"] = round(100 * max((b[2] - b[0]) / W, (b[3] - b[1]) / H))
    f["coverage"] = round(100 * float(w.mean()), 1)
    # the rest at 256 px, also for smaller ones, so the thickness of a line does not depend on the picture's size
    c = im.crop(b)
    f["colours"], f["main_colours"] = main_colours(c)
    k = 256 / max(c.size)
    c = resize(c, c.width * k, c.height * k, k > 1 and few_colours(c))
    k = max(c.size) / max(b[2] - b[0], b[3] - b[1])
    side = max(W, H) * k   # the whole picture's side in these pixels
    a = np.asarray(c)
    m = weight(c) > 0.5
    if not m.any():
        m = weight(c) > 0.06
    rgb = a[..., :3]
    light = lightness(rgb)
    f["lightness"] = round(float(light[m].mean()))
    d = layers(m)
    # thickness of the parts: twice the depth of the pixels that lie deepest where they are
    big = np.pad(d, 1)
    ridge = m & (d >= np.max(np.stack([big[1:-1, :-2], big[1:-1, 2:], big[:-2, 1:-1], big[2:, 1:-1]]), axis=0))
    f["line"] = round(100 * float(np.median(d[ridge]) * 2 - 1) / side, 1) if ridge.any() else 0
    # dark outline: how many layers from the rim inward stay dark
    dark, n = 0, int(d.max())
    for i in range(1 if n < 4 else 2, min(n, 40) + 1):
        ring = d == i
        if float((light[ring] < 30).mean()) < 0.6:
            break
        dark = i
    f["outline"] = round(100 * dark / side, 1) if dark < n * 0.85 else 0
    # contrast: the better of rim and body, for each ground
    rim, y = m & (d <= max(2, round(0.02 * side))), luminance(rgb)
    f["contrast"] = {}
    for g in grounds:
        gy = float(luminance(np.array(rgb_of(g), dtype=np.float32)))
        r = ratio(y, gy)
        f["contrast"][{DARK: "dark", LIGHT: "light"}.get(g, g)] = round(max(float(np.median(r[rim])), float(np.median(r[m]))), 1)
    f["dark_part"] = round(100 * float((light[m] < 30).mean()))
    f["light_contrast"] = {g: round(float(np.quantile(ratio(y, float(luminance(np.array(rgb_of(c), dtype=np.float32))))[m], 0.8)), 1) for g, c in zip(f["contrast"], grounds)}
    f["light_from"], f["light_strength"] = light_side(light, m & (d > max(1, dark)))
    return f


def light_side(light: np.ndarray, m: np.ndarray):
    """Where the lighter side lies, in degrees (0 right, 90 top), and how strong: a plane laid through the lightness."""
    ys, xs = np.nonzero(m)
    if len(xs) < 50:
        return None, 0
    x, y, z = (xs - xs.mean()) / (np.ptp(xs) + 1), -(ys - ys.mean()) / (np.ptp(ys) + 1), light[ys, xs]
    s, *_ = np.linalg.lstsq(np.stack([x, y, np.ones_like(x)], axis=1), z, rcond=None)
    power = float(math.hypot(s[0], s[1]))
    return (round(math.degrees(math.atan2(s[1], s[0]))) % 360 if power > 8 else None), round(power)


def side_name(deg) -> str:
    return "flat" if deg is None else ("right", "top right", "top", "top left", "left", "bottom left", "bottom", "bottom right")[round(deg / 45) % 8]


# What is compared in a set: key, how to get it, how far off always is fine, the words.
SET = (
    ("fills", lambda f: f["fills"], 9, "it fills {v} % of the picture, the others about {m} %"),
    ("coverage", lambda f: f["coverage"], 16, "{v} % of its area is drawn, the others about {m} %"),
    ("lightness", lambda f: f["lightness"], 17, "its mean lightness is {v} of 100, the others about {m}"),
    ("colours", lambda f: f["colours"], 6, "it has {v} main colours, the others about {m}"),
    ("line", lambda f: f["line"], 4.5, "its parts are about {v} % thick, the others {m} %"),
    ("outline", lambda f: f["outline"], 1.3, "its dark outline is {v} % thick, the others {m} %"),
    ("left_right", lambda f: f["off_centre"][0], 5, "it sits {v} % off the middle sideways, the others {m} %"),
    ("up_down", lambda f: f["off_centre"][1], 5, "it sits {v} % off the middle in height, the others {m} %"),
)


def outliers(all_facts: list[dict]) -> dict[int, list[str]]:
    """Which ones differ from the middle of the set, and why, in words. Needs four or more."""
    ok = [(i, f) for i, f in enumerate(all_facts) if f and not f.get("empty")]
    why: dict[int, list[str]] = {}
    if len(ok) < 4:
        return why
    for _, get, free, words in SET:
        v = np.array([get(f) for _, f in ok], dtype=float)
        mid = float(np.median(v))
        far = max(free, 3.5 * 1.4826 * float(np.median(np.abs(v - mid))))
        for (i, _), x in zip(ok, v):
            if abs(x - mid) > far:
                why.setdefault(i, []).append(words.format(v=num(x), m=num(mid)))
    sizes = [(f["width"], f["height"]) for _, f in ok]
    usual = max(set(sizes), key=sizes.count)
    if sizes.count(usual) > len(ok) / 2:
        for (i, f), s in zip(ok, sizes):
            if s != usual:
                why.setdefault(i, []).append(f"it is {s[0]} x {s[1]} px, the others {usual[0]} x {usual[1]} px")
    lit = [(i, f["light_from"]) for i, f in ok if f["light_from"] is not None and f["light_strength"] >= 14]
    if len(lit) >= 4 and len(lit) >= len(ok) * 0.6:
        z = np.exp(1j * np.radians([d for _, d in lit])).mean()
        if abs(z) > 0.55:
            mean = math.degrees(math.atan2(z.imag, z.real)) % 360
            for i, d in lit:
                off = abs((d - mean + 180) % 360 - 180)
                if off > 90:
                    why.setdefault(i, []).append(f"its light comes from the {side_name(d)}, the others' from the {side_name(mean)}")
    return why


def against_rules(f: dict, im: Image.Image, rules: dict) -> list[str]:
    """What breaks the rules the caller wrote down for this set."""
    if f.get("empty"):
        return []
    out = []
    least = min(f["edge"].values())
    if "margin_least" in rules and least < rules["margin_least"]:
        s = min(f["edge"], key=f["edge"].get)
        out.append(f"empty edge {s} is {num(least)} %, the rule asks for {num(rules['margin_least'])} % or more")
    if "margin_most" in rules and least > rules["margin_most"]:
        out.append(f"the smallest empty edge is {num(least)} %, the rule allows {num(rules['margin_most'])} % at most")
    for key, word in (("line", "parts"), ("outline", "dark outline")):
        lo, hi = rules.get(key + "_least"), rules.get(key + "_most")
        if lo is not None and f[key] < lo:
            out.append(f"{word} {num(f[key])} % thick, the rule asks for {num(lo)} % or more")
        if hi is not None and f[key] > hi:
            out.append(f"{word} {num(f[key])} % thick, the rule allows {num(hi)} % at most")
    if "colours_most" in rules and f["colours"] > rules["colours_most"]:
        out.append(f"{f['colours']} main colours, the rule allows {rules['colours_most']}")
    if rules.get("size") and rules["size"] != f"{f['width']}x{f['height']}":
        out.append(f"{f['width']} x {f['height']} px, the rule asks for {rules['size'].replace('x', ' x ')} px")
    if rules.get("light"):
        want = {"right": 0, "top right": 45, "top": 90, "top left": 135, "left": 180, "bottom left": 225, "bottom": 270, "bottom right": 315}[rules["light"]]
        d = f["light_from"]
        if d is not None and abs((d - want + 180) % 360 - 180) > 67:
            out.append(f"light from the {side_name(d)}, the rule says {rules['light']}")
    if rules.get("colours"):
        s = im.copy()
        s.thumbnail((128, 128), Image.BOX)
        a = np.asarray(s)
        px = a[a[..., 3] > 200][:, :3]
        if len(px):
            have = oklab(np.array([rgb_of(c) for c in rules["colours"]], dtype=np.float32))
            lab = oklab(px)
            far = np.sqrt(((lab[:, None] - have[None]) ** 2).sum(-1)).min(1)
            off = far > 0.09
            if off.mean() > 0.04:
                most = px[off].mean(axis=0)
                out.append(f"{100 * off.mean():.0f} % of it is not in the rule's colours (mostly around {hex_of(most)})")
    return out


def _why(f: dict, g: str) -> str:
    """The usual case on a dark ground: more dark outline than fill. The middle pixel is outline then, although the fills may be easy to see."""
    if g != "dark" or f["dark_part"] < 50:
        return ""
    return f": {f['dark_part']} % of what is drawn is dark, its light parts have {num(f['light_contrast'][g])} to 1; larger light fills or a thinner outline help, a light rim too"


def faults(f: dict) -> list[str]:
    """Wrong with this picture on its own."""
    if f.get("empty"):
        return ["it is empty"]
    out = []
    if f["cut"]:
        out.append("cut off at the " + ", ".join(f"{s} border ({p} % of it)" for s, p in f["cut"].items()))
    for g, c in f["contrast"].items():
        if c < 1.8:
            out.append(f"hard to see on {g} (contrast {num(c)} to 1, at least 1.8 is asked; measured is the middle value of all its drawn pixels, or of its rim if that is better)" + _why(f, g))
    if not f["transparent"]:
        out.append("it has no see-through ground")
    return out


def line_of(f: dict) -> str:
    """The numbers in one line."""
    if f.get("empty"):
        return f"{f['width']} x {f['height']} px, empty"
    e = f["edge"]
    return (f"{f['width']} x {f['height']} px, empty edge {num(e['left'])}/{num(e['top'])}/{num(e['right'])}/{num(e['bottom'])} % (l/t/r/b), "
            f"drawn {num(f['coverage'])} %, lightness {f['lightness']}, {f['colours']} colours, parts {num(f['line'])} % thick, "
            f"outline {num(f['outline'])} %, contrast " + ", ".join(f"{num(c)} on {g}" for g, c in f["contrast"].items()))


def smooth(im: Image.Image, r: float) -> Image.Image:
    return im.filter(ImageFilter.GaussianBlur(r))
