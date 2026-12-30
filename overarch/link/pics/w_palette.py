"""palette: count the colours, lock a picture to a palette, swap colours, or recolour it whole for rarity versions."""
from __future__ import annotations

import numpy as np
from PIL import Image

from w_base import Bad, DARK, DIM, INK, PAD, PAGE_H, Sheet, few_colours, fit, hex_of, listed, many, name_of, num, oklab, open_rgba, rgb_of
from w_facts import main_colours

MOST = 17_000_000


def pack(a):
    v = a[..., 0].astype(np.uint32)
    for c in (1, 2):
        v <<= 8
        v |= a[..., c]
    return v


def unpack(v):
    return np.stack([(v >> 16) & 255, (v >> 8) & 255, v & 255], axis=-1).astype(np.uint8)


def back_to_rgb(lab: np.ndarray) -> np.ndarray:
    m2 = np.array([[1, 0.3963377774, 0.2158037573], [1, -0.1055613458, -0.0638541728], [1, -0.0894841775, -1.2914855480]], dtype=np.float32)
    m1 = np.array([[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.7076147010]], dtype=np.float32)
    c = np.clip((lab @ m2.T) ** 3 @ m1.T, 0, 1)
    return (np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055) * 255 + 0.5).astype(np.uint8)


def moved_shade(lab: np.ndarray, src: np.ndarray, dst: np.ndarray) -> np.ndarray:
    """A shade beside `from` becomes the same shade beside `to`: as much lighter, the hue turned as far, the strength in proportion."""
    c, f, t = (v[:, 1].astype(np.float64) + 1j * v[:, 2] for v in (lab, src, dst))
    vivid = np.abs(f) > 0.03   # a grey has no hue to turn
    turn = np.where(vivid, t / np.where(vivid, f, 1), 0)
    turn *= np.minimum(1, 3 / np.maximum(np.abs(turn), 1e-6))
    c = np.where(vivid, t + (c - f) * turn, c - f + t)
    return np.stack([lab[:, 0] - src[:, 0] + dst[:, 0], c.real, c.imag], axis=1).astype(np.float32)


def nearest(lab: np.ndarray, pal: np.ndarray):
    """(which, how far) in pieces."""
    which, far = np.empty(len(lab), dtype=np.int32), np.empty(len(lab), dtype=np.float32)
    for i in range(0, len(lab), 32768):
        d = ((lab[i:i + 32768, None] - pal[None]) ** 2).sum(-1)
        which[i:i + 32768] = d.argmin(1)
        far[i:i + 32768] = np.sqrt(d.min(1))
    return which, far


def colours_from(paths: list[str], listed_colours: list[str]) -> list[str]:
    out = [hex_of(rgb_of(c)) for c in listed_colours]
    for p in paths:
        im = open_rgba(p)
        n = im.getcolors(4096)
        if n is not None and len({c[:3] for _, c in n if c[3] > 128}) <= 256:
            out += [hex_of(c) for _, c in sorted(n, reverse=True) if c[3] > 128]
        else:
            out += [c["colour"] for c in main_colours(im, 32)[1]]
    out = list(dict.fromkeys(out))
    if not out:
        raise Bad("The palette is empty. Give `colours`, or `palette_from` with a picture.")
    if len(out) > 256:
        raise Bad(f"The palette has {len(out)} colours; 256 is the most.")
    return out


def count_one(im: Image.Image) -> dict:
    a = np.asarray(im)
    al = a[..., 3]
    v, n = np.unique(pack(a)[al > 0], return_counts=True)
    rgb = unpack(v)
    d = {"size": list(im.size), "colours": int(len(v)), "half_transparent": round(100 * float(((al > 0) & (al < 255)).mean()), 1)}
    d["main_count"], d["main"] = main_colours(im, 16)
    d["near_twins"] = []
    if 1 < len(v) <= 256:  # pixel art: two colours nobody can tell apart are usually a slip
        lab = oklab(rgb)
        for i in range(len(v)):
            far = np.linalg.norm(lab[i + 1:] - lab[i], axis=1)
            for j in np.flatnonzero(far < 0.02):
                p, q = sorted((i, i + 1 + int(j)), key=lambda k: -n[k])
                d["near_twins"].append({"keep": hex_of(rgb[p]), "twin": hex_of(rgb[q]), "pixels": int(n[q])})
        d["all"] = [{"colour": hex_of(rgb[i]), "pixels": int(n[i])} for i in np.argsort(-n)[:64]]
    return d


def recolour(im: Image.Image, fn) -> tuple[Image.Image, np.ndarray, np.ndarray]:
    """fn(rgb of each colour in it, how many pixels) -> new rgb. Alpha stays."""
    a = np.array(im)
    v, n = np.unique(pack(a)[a[..., 3] > 0], return_counts=True)
    if not len(v):
        raise Bad("It is empty: every pixel is see-through.")
    old = unpack(v)
    new = fn(old, n)
    for y in range(0, len(a), 256):  # in strips, for the memory
        part = a[y:y + 256]
        m = part[..., 3] > 0
        part[m, :3] = new[np.searchsorted(v, pack(part)[m])]
    return Image.fromarray(a), (old != new).any(axis=1), n


def palette(a: dict, out) -> dict:
    do, problems, lines, data, shown = a.get("action", "count"), [], [], [], []
    pictures = a["pictures"]
    pal = colours_from(a.get("palette_from") or [], a.get("colours") or []) if do == "lock" else []
    versions = a.get("versions") or []
    if do in ("swap", "ramp") and not versions:
        raise Bad(f"“{do}” needs `versions`, each with a name and its {'swaps (from, to)' if do == 'swap' else 'colours, dark to light'}.")
    for ver in versions:
        if do == "swap" and not ver.get("swaps"):
            raise Bad(f"Version “{ver['name']}” has no `swaps`.")
        if do == "ramp" and len(ver.get("colours") or []) < 2:
            raise Bad(f"Version “{ver['name']}” needs at least two `colours`, dark to light.")
    if len(pictures) * max(1, len(versions)) > 200:
        raise Bad("That would write more than 200 pictures. Do it in parts.")
    for it in pictures:
        name = it.get("label") or name_of(it["path"]).rsplit(".", 1)[0]
        try:
            im = open_rgba(it["path"])
            if im.width * im.height > MOST:
                raise Bad(f"{name}: {im.width} x {im.height} px is too large for this; 17 million pixels is the most.")
            if do == "count":
                d = {"label": name, **count_one(im)}
                data.append(d)
                lines.append(f"- {name}: {many(d['colours'], 'colour')} in all, {d['main_count']} carry it: " + ", ".join(f"{c['colour']} {num(c['share'])} %" for c in d["main"][:8])
                             + f". Half see-through: {num(d['half_transparent'])} %."
                             + (f" {len(d['near_twins'])} near twins, such as {d['near_twins'][0]['twin']} beside {d['near_twins'][0]['keep']}." if d["near_twins"] else ""))
                shown.append((name, [("", fit(im, 220, 220, few_colours(im)))], [c["colour"] for c in d["main"]]))
                continue
            row = [("Before", fit(im, 200, 200, few_colours(im)))]
            jobs = [{"name": "locked"}] if do == "lock" else versions
            for ver in jobs:
                if do == "lock":
                    target = oklab(np.array([rgb_of(c) for c in pal], dtype=np.float32))
                    prgb, seen = np.array([rgb_of(c) for c in pal], dtype=np.uint8), {}

                    def fn(old, n):
                        w, far = nearest(oklab(old), target)
                        seen["far"], seen["used"] = far, len(np.unique(w))
                        return prgb[w]
                elif do == "swap":
                    src = oklab(np.array([rgb_of(s["from"]) for s in ver["swaps"]], dtype=np.float32))
                    dst = oklab(np.array([rgb_of(s["to"]) for s in ver["swaps"]], dtype=np.float32))
                    tol, seen = a.get("tolerance", 8) / 100, {}

                    def fn(old, n):
                        lab = oklab(old)
                        w, far = nearest(lab, src)
                        hit = far <= tol
                        seen["missed"] = [ver["swaps"][i]["from"] for i in range(len(src)) if not (hit & (w == i)).any()]
                        new = old.copy()
                        if hit.any():
                            new[hit] = back_to_rgb(moved_shade(lab[hit], src[w[hit]], dst[w[hit]]))
                        return new
                else:
                    ramp, seen = oklab(np.array([rgb_of(c) for c in ver["colours"]], dtype=np.float32)), {}

                    def fn(old, n):
                        light = oklab(old)[:, 0]
                        o = np.argsort(light)
                        share = np.cumsum(n[o]) / n.sum()
                        lo, hi = light[o][np.searchsorted(share, 0.02)], light[o][min(len(o) - 1, np.searchsorted(share, 0.98))]
                        x = np.clip((light - lo) / max(1e-3, hi - lo), 0, 1) * (len(ramp) - 1)
                        return back_to_rgb(np.stack([np.interp(x, np.arange(len(ramp)), ramp[:, k]) for k in range(3)], axis=1).astype(np.float32))
                new, moved, n = recolour(im, fn)
                share = 100 * float(n[moved].sum()) / max(1, n.sum())
                file = f"{name_of(it['path']).rsplit('.', 1)[0]}-{ver['name']}.png"
                out.picture(new, name=file, show=False)
                d = {"label": name, "version": ver["name"], "file": file, "changed": round(share, 1)}
                words = f"- {file}: {num(share)} % of its pixels changed"
                if do == "lock":
                    d["colours"], d["farthest"] = int(seen["used"]), round(100 * float(seen["far"].max()), 1)
                    words += f", now {many(d['colours'], 'colour')}; the farthest moved {num(d['farthest'])} (2 is just visible)"
                if seen.get("missed"):
                    d["not_found"] = seen["missed"]
                    problems.append(f"{file}: {', '.join(seen['missed'])} is not in {name_of(it['path'])}; a higher `tolerance` finds shades near it.")
                data.append(d)
                lines.append(words + ".")
                row.append((ver["name"], fit(new, 200, 200, few_colours(new))))
            shown.append((name, row, pal if do == "lock" else []))
        except Bad as e:
            problems.append(str(e))
    if not data:
        raise Bad("Nothing could be done. " + " ".join(problems[:3]))
    page(a, do, shown, out)
    head = {"count": f"{many(len(data), 'picture')} counted.", "lock": f"{many(len(data), 'picture')} locked to {many(len(pal), 'colour')}.",
            "swap": f"{many(len(data), 'picture')} written with swapped colours.", "ramp": f"{many(len(data), 'picture')} written, recoloured by lightness."}[do]
    return {"text": "\n".join([head] + listed(lines, a.get("detail", False))), "data": {"action": do, "palette": pal, "pictures": data}, "problems": problems}


def page(a, do, shown, out) -> None:
    cell, tall = 232, 290 + (34 if any(p for *_, p in shown) else 0)
    cols = min(7, max(len(r) for _, r, _ in shown))
    w = max(2 * PAD + cols * cell, 760)
    rows = []
    for name, row, pal in shown:
        for i in range(0, len(row), cols):
            rows.append((name if i == 0 else "", row[i:i + cols], pal if i + cols >= len(row) else []))
    most = max(1, (PAGE_H - Sheet.TOP) // tall)
    left, rows = len(rows) - most, rows[:most]
    s = Sheet(w, Sheet.TOP + len(rows) * tall, a.get("title") or {"count": "Colours", "lock": "Locked to the palette", "swap": "Colours swapped", "ramp": "Recoloured"}[do],
              f"{many(len(shown), 'picture')}" + (f"; the last {left} rows are not drawn" if left > 0 else ""))
    for r, (name, row, pal) in enumerate(rows):
        y = Sheet.TOP + r * tall
        s.text(PAD, y, name, 16, INK, True, w - 2 * PAD)
        for c, (label, im) in enumerate(row):
            x = PAD + c * cell
            s.put(im, x, y + 26, cell - 12, cell - 12, "checker" if do == "count" else DARK)
            s.frame(x, y + 26, cell - 12, cell - 12)
            s.text(x, y + 26 + cell - 8, label, 13, DIM, width=cell - 12)
        if pal:
            n = min(len(pal), 32)
            bw = min(72, (w - 2 * PAD) // n)
            yy = y + tall - 44
            for i, h in enumerate(pal[:n]):
                s.d.rectangle((PAD + i * bw, yy, PAD + i * bw + bw - 3, yy + 16), fill=h)
                if bw >= 60:
                    s.text(PAD + i * bw, yy + 17, h, 11, DIM)
    out.page(s.done())
