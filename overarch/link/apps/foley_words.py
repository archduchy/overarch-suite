"""Numbers into words and words into numbers. Used by the tools and by the child process; standard library only.

Nobody hears a sound here. Every word stands for a range of measured values, and MOODS is the whole list: change a range
there and both directions follow."""
from __future__ import annotations

import math
import re

# word: {value: (least, most)}   values as in foley_measure.py; None = no limit. "span" is the length without the silence.
MOODS = {
    # length
    "tiny": {"span": (None, 0.12)}, "short": {"span": (None, 0.6)}, "long": {"span": (4, None)},
    # how it starts
    "sharp": {"attack": (None, 0.012), "bright": (1500, None)}, "punchy": {"attack": (None, 0.02), "held": (None, 0.45), "span": (None, 1.5)},
    "soft": {"attack": (0.03, None), "bright": (None, 2500)}, "swelling": {"attack": (0.25, None)},
    # dark and bright
    "deep": {"bright": (None, 500)}, "dark": {"bright": (None, 1100)}, "warm": {"bright": (300, 1500), "noise": (None, 0.6)},
    "bright": {"bright": (3000, None)}, "airy": {"bright": (3000, None), "noise": (0.6, None), "attack": (0.02, None)},
    "low": {"pitch": (None, 200)}, "high": {"pitch": (700, None)},
    # tone and noise
    "tonal": {"noise": (None, 0.35)}, "noisy": {"noise": (0.65, None)}, "harsh": {"bright": (2500, None), "noise": (0.45, None), "held": (0.3, None)},
    # ring
    "dry": {"ring": (None, 0.2)}, "ringing": {"ring": (0.5, None), "noise": (None, 0.55)}, "echoing": {"ring": (0.8, None)},
    # what it is made of: only how such things usually measure
    "wooden": {"bright": (250, 2200), "ring": (None, 0.35), "attack": (None, 0.02), "noise": (0.1, None), "span": (None, 1.2)},
    "metallic": {"bright": (2000, None), "ring": (0.25, None), "noise": (None, 0.6)}, "glassy": {"bright": (3500, None), "attack": (None, 0.02), "ring": (0.1, 1.5)},
    "watery": {"bright": (600, 5000), "noise": (0.3, 0.9), "attack": (0.01, None)},
    # what it does
    "heavy": {"bright": (None, 900), "attack": (None, 0.06), "span": (0.12, None)}, "light": {"bright": (1800, None), "span": (None, 0.6)},
    "impact": {"attack": (None, 0.02), "held": (None, 0.4), "span": (None, 3)}, "thud": {"bright": (None, 700), "attack": (None, 0.03), "ring": (None, 0.6), "span": (None, 1.5)},
    "boom": {"bright": (None, 700), "ring": (0.5, None), "span": (0.8, None)}, "click": {"span": (None, 0.12), "attack": (None, 0.01), "bright": (1000, None)},
    "whoosh": {"noise": (0.55, None), "attack": (0.05, None), "span": (0.15, 2.5)}, "rumble": {"bright": (None, 450), "held": (0.5, None), "span": (1, None)},
    "hiss": {"bright": (4500, None), "noise": (0.75, None), "held": (0.5, None)}, "beep": {"noise": (None, 0.2), "held": (0.4, None), "span": (None, 1.5), "bright": (400, None)},
    "steady": {"held": (0.8, None), "span": (1, None)}, "loop": {"seam": (0, 1), "held": (0.6, None), "span": (1, None)},
    # mood
    "calm": {"attack": (0.05, None), "bright": (None, 2000), "lufs_max": (None, -18)}, "tense": {"bright": (None, 1500), "held": (0.6, None), "span": (2, None)},
    "scary": {"bright": (None, 1300), "span": (1, None), "ring": (0.3, None)}, "cute": {"pitch": (500, None), "span": (None, 0.8), "noise": (None, 0.45)},
    "happy": {"pitch": (400, None), "noise": (None, 0.4), "bright": (1200, None)}, "epic": {"lufs_max": (-16, None), "span": (1.2, None), "ring": (0.5, None)},
    # loudness and sides
    "loud": {"lufs_max": (-14, None)}, "quiet": {"lufs_max": (None, -28)}, "wide": {"width": (0.5, None)}, "mono": {"width": (None, 0.02)},
}
SAME = {"wood": "wooden", "metal": "metallic", "glass": "glassy", "water": "watery", "hard": "sharp", "crisp": "sharp", "snappy": "punchy", "gentle": "soft",
        "smooth": "soft", "dull": "dark", "muffled": "dark", "brilliant": "bright", "breathy": "airy", "musical": "tonal", "clean": "tonal", "melodic": "tonal",
        "rough": "harsh", "ring": "ringing", "resonant": "ringing", "reverb": "echoing", "echo": "echoing", "tail": "echoing", "knock": "impact", "hit": "impact", "bang": "impact",
        "thump": "thud", "explosion": "boom", "swoosh": "whoosh", "swish": "whoosh", "tick": "click", "tap": "click", "creepy": "scary", "spooky": "scary",
        "eerie": "scary", "peaceful": "calm", "relaxing": "calm", "suspense": "tense", "loopable": "loop", "even": "steady", "constant": "steady", "small": "light",
        "big": "heavy", "massive": "heavy", "noise": "noisy", "stereo": "wide", "silent": "quiet", "percussive": "impact", "brief": "short", "cheerful": "happy"}
OPPOSITE = {"ringing": "dry", "echoing": "dry", "dry": "echoing", "short": "long", "long": "short", "dark": "bright", "bright": "dark", "deep": "bright", "noisy": "tonal",
            "tonal": "noisy", "loud": "quiet", "quiet": "loud", "soft": "sharp", "sharp": "soft", "heavy": "light", "light": "heavy", "wide": "mono", "mono": "wide", "high": "low",
            "low": "high", "harsh": "soft", "metallic": "wooden"}
FILL = {"a", "an", "the", "and", "with", "of", "but", "very", "like", "sound", "sounds", "that", "is", "in", "for", "to", "some", "something", "quite", "kind", "rather", "or", "it"}
HOW = {  # value: (is it compared as a ratio?, how far apart counts as 1, its weight)
    "span": (True, 0.5, 1.2), "attack": (True, 0.8, 0.8), "ring": (True, 0.7, 0.8), "bright": (True, 0.35, 1.3), "noise": (False, 0.25, 1.0), "held": (False, 0.35, 0.6),
    "pitch": (True, 0.25, 0.7), "lufs_max": (False, 8.0, 0.3), "width": (False, 0.5, 0.2), "seam": (False, 1.0, 1.0)}
LEAST = {"attack": 0.004, "ring": 0.02, "span": 0.01}   # below that a difference can't be heard
UNITS = {"span": "s", "attack": "s", "ring": "s", "bright": "Hz", "pitch": "Hz", "noise": "", "held": "", "lufs_max": "LUFS", "width": "", "seam": ""}


def value(m: dict, k: str):
    if k == "span":
        return max(0.0, m["seconds"] - (m.get("bed") or m.get("lead") or 0) - (m.get("tail") or 0))
    if k == "seam":  # 0 clean, 1 fine, 2 a click or a gap
        return seam(m)[0]
    return m.get(k)


def seam(m: dict) -> tuple[int, str]:
    if m.get("seam_jump") is None:
        return 2, "unknown"
    gap = (m.get("lead") or 0) + (m.get("tail") or 0)
    if gap > 0.03:
        return 2, f"a gap of {span(gap)} each time round"
    if m["seam_jump"] > 0.02 and m["seam_ratio"] > 4:
        return 2, f"it clicks at the seam (a jump of {m['seam_jump']:.2f}, {m['seam_ratio']:.0f} times the usual step)"
    if abs(m["seam_level"]) > 4:
        return 2, f"no click, but the start is {abs(m['seam_level']):.0f} dB {'louder' if m['seam_level'] > 0 else 'quieter'} than the end"
    return (0 if m["seam_ratio"] <= 2 else 1), "clean: no jump, no gap, the same level on both sides"


# ---- numbers into words ----------------------------------------------------------------------------------------------------
def span(s: float) -> str:
    return f"{s * 1000:.0f} ms" if s < 0.1 else f"{s:.2f} s" if s < 10 else f"{int(s // 60)}:{int(s % 60):02d} min" if s >= 60 else f"{s:.1f} s"


def note(hz: float) -> str:
    n = round(69 + 12 * math.log2(hz / 440))
    return f"{'C C# D D# E F F# G G# A A# B'.split()[n % 12]}{n // 12 - 1}"


def fits(m: dict, word: str) -> bool:
    return all((v := value(m, k)) is not None and (lo is None or v >= lo) and (hi is None or v <= hi) for k, (lo, hi) in MOODS[word].items())


def kind(m: dict) -> str:
    """The nearest everyday word, or "sound"."""
    s, b, n = value(m, "span"), m.get("bright") or 0, m.get("noise") or 0
    hit = m["attack"] <= 0.025 and m["held"] <= 0.45
    if fits(m, "beep") and m.get("pitch"):
        return "beep"
    if fits(m, "click"):
        return "click"
    if hit and s <= 3:
        if m["ring"] > 0.35 and n < 0.5 and b > 1500:
            return "bell- or metal-like ring"
        if b < 500:
            return "boom" if m["ring"] > 0.6 else "thud"
        if fits(m, "wooden"):
            return "wooden-like knock"
        return "hit"
    for w, name in (("whoosh", "whoosh"), ("rumble", "rumble"), ("hiss", "hiss")):
        if fits(m, w):
            return name
    if s >= 4 and m["held"] > 0.7:
        return "steady background sound"
    if m.get("pitch") and n < 0.35:
        return "tone"
    return "sound"


def words(m: dict) -> str:
    """One short line, such as: short, dark, wooden-like knock, no ring."""
    if m.get("silent"):
        return "silence: nothing in it can be heard"
    s, b, n, out = value(m, "span"), m.get("bright") or 0, m.get("noise") or 0, []
    out.append("very short" if s < 0.12 else "short" if s < 0.6 else "" if s < 4 else "long" if s < 30 else "very long")
    out.append("very dark" if b < 450 else "dark" if b < 1200 else "middle-bright" if b < 2800 else "bright" if b < 6000 else "very bright")
    k = kind(m)
    if k in ("sound", "hit", "click", "steady background sound", "tone"):
        how = "tonal" if n < 0.3 else "noisy" if n > 0.7 else "half tone, half noise"
        k = how if k == "sound" and how.startswith("half") else k if k == "tone" else f"{how} {k}"
    out.append(k)
    a, r = m["attack"], m["ring"]
    if a > 0.04:
        out.append(f"swells up over {span(a)}" if a > 0.2 else f"soft start ({span(a)})")
    if m["hits"] > 1 and not k.endswith(("steady background sound", "rumble", "hiss")):
        out.append(f"{m['hits']} hits")
    if (m["held"] < 0.7 or r > 0.3) and (s < 4 or m["hits"] <= 2):   # in a long one with many hits only the last would be meant
        out.append("no ring" if r < 0.15 else f"short tail ({span(r)})" if r < 0.5 else f"{'rings' if n < 0.5 else 'dies away'} for {span(r)}")
    if m.get("ring_cut"):
        out.append("cut off at the end")
    if m.get("pitch"):
        out.append(f"pitch {m['pitch']:.0f} Hz ({note(m['pitch'])})")
    if m["lead"] > 0.03:
        out.append(f"{span(m['lead'])} of silence before it")
    if m.get("bed"):
        out.append(f"the first hit begins at {m['bed']:.2f} s, after a quiet, steady background")
    if m["clipped"] > 0.0005:
        out.append("distorted: samples stand at the limit")
    if m["width"] > 1.2:
        out.append("its sides cancel each other: nearly gone in mono")
    return ", ".join(x for x in out if x)


# ---- words into numbers ----------------------------------------------------------------------------------------------------
def plain(w: str) -> str | None:
    """The word of the list that is meant, or None."""
    for x in (w, w.removesuffix("-like"), w.removesuffix("like"), w.removesuffix("y"), w.removesuffix("ing"), w.removesuffix("s")):
        if x in MOODS:
            return x
        if x in SAME:
            return SAME[x]
    return None


def join(a: tuple, b: tuple) -> tuple:
    lo = max((x for x in (a[0], b[0]) if x is not None), default=None)
    hi = min((x for x in (a[1], b[1]) if x is not None), default=None)
    return lo, hi


def read(said: str) -> tuple[dict, list[str], list[str]]:
    """(ranges, the words it understood, the words it didn't: those are looked for in the names)."""
    ranges, known, rest = {}, [], []
    no = False
    for w in re.findall(r"[a-z]+(?:-like)?|[0-9.]+", said.lower().replace("don't", "no")):
        if w in ("no", "not", "without", "non"):
            no = True
            continue
        if w in FILL:
            continue
        k = plain(w)
        if k and no:
            o = OPPOSITE.get(k)
            if not o:
                no = False
                continue
            known.append(f"no {w} = {o}")
            k = o
        elif k:
            known.append(w if w == k else f"{w} = {k}")
        elif not no and not re.fullmatch(r"[0-9.]+", w):
            rest.append(w)
        no = False
        if k:
            for v, r in MOODS[k].items():
                both = join(ranges.get(v, (None, None)), r)
                # two words that shut each other out ("soft click"): the later one counts
                ranges[v] = r if None not in both and both[0] > both[1] else both
    return ranges, known, rest


def told(ranges: dict) -> str:
    def one(k, lo, hi):
        u = " " + UNITS[k] if UNITS[k] else ""
        name = {"span": "length", "bright": "brightness", "lufs_max": "loudest moment", "seam": "loop seam"}.get(k, k)
        return f"{name} {f'{lo:g} to {hi:g}' if None not in (lo, hi) else f'up to {hi:g}' if lo is None else f'from {lo:g}'}{u}"
    return ", ".join(one(k, *r) for k, r in ranges.items())


# ---- how far apart -----------------------------------------------------------------------------------------------------------
def _away(k: str, a: float, b: float) -> float:
    ratio, unit, _ = HOW[k]
    if ratio:
        least = LEAST.get(k, 1.0)
        return abs(math.log2(max(a, least) / max(b, least))) / unit / 2
    return abs(a - b) / unit


def outside(m: dict, ranges: dict) -> float:
    """0 when every value lies inside its range; else how far out it is."""
    far = 0.0
    for k, (lo, hi) in ranges.items():
        v = value(m, k)
        if v is None:
            far += 1.5 * HOW[k][2]
        elif lo is not None and v < lo:
            far += _away(k, v, lo) * HOW[k][2]
        elif hi is not None and v > hi:
            far += _away(k, v, hi) * HOW[k][2]
    return far


def apart(a: dict, b: dict) -> tuple[float, str]:
    """(0 = measures the same, 1 = clearly another sound, what differs most)"""
    total, weight, most = 0.0, 0.0, (0.0, "")
    for k, (_, _, w) in HOW.items():
        x, y = value(a, k), value(b, k)
        if k == "seam" or (x is None and y is None) or k == "width" and not (x or y):
            continue
        d = 1.0 if x is None or y is None else min(3.0, _away(k, x, y))
        total, weight = total + w * d * d, weight + w
        if d * w > most[0] and k not in ("width",):
            say = {"span": ("longer", "shorter"), "attack": ("softer start", "harder start"), "ring": ("rings longer", "rings shorter"), "bright": ("brighter", "darker"),
                   "noise": ("noisier", "more tonal"), "held": ("steadier", "more like one hit"), "pitch": ("higher", "lower"), "lufs_max": ("louder", "quieter")}[k]
            most = (d * w, ("has no clear pitch" if y is None else "has a clear pitch") if x is None or y is None else say[0] if y > x else say[1])
    p, q = a.get("bands") or [], b.get("bands") or []
    if p and len(p) == len(q):
        d = sum(abs(x - y) for x, y in zip(p, q)) / 2 * 2.5
        total, weight = total + 1.5 * d * d, weight + 1.5
    return math.sqrt(total / max(weight, 0.01)), most[1] if most[0] > 0.25 else ""
