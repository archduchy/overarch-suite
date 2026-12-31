"""clip_motion: timing, sizes and speed of an effect in a clip, as numbers. For study: the sheet shows curves and outlines, not the clip's pictures."""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw

from w_base import Bad, DIM, GOOD, LINE, MARK, PAD, Sheet, num
from w_clips import Clip, spread

BOX = 240
MOST = 400


def across(n) -> float:
    """How many columns (or rows) it spans, without the few single specks far out."""
    i = np.flatnonzero(n >= max(1, 0.04 * n.max()))
    return float(i[-1] - i[0] + 1)


def clip_motion(a: dict, out) -> dict:
    src = dict(a["source"])
    clip = Clip(src, a.get("fps", 0))
    if clip.n < 4:
        raise Bad(f"{clip.name} has only {clip.n} frames; at least 4 are needed to measure movement.")
    every = max(1, math.ceil(clip.n / MOST))
    picks = list(range(0, clip.n, every))
    see_through, frames, got = False, [], []
    area = a.get("area")
    for i, im in clip.read(picks, 0 if area else BOX):
        im = im.convert("RGBA")
        if area:
            x, y, w, h = area["x"], area["y"], area["w"], area["h"]
            if x + w > clip.w or y + h > clip.h:
                raise Bad(f"`area` reaches past the picture; it is {clip.w} x {clip.h} px.")
            k = im.width / clip.w
            im = im.crop((round(x * k), round(y * k), round((x + w) * k), round((y + h) * k)))
            if max(im.size) > BOX:
                q = BOX / max(im.size)
                im = im.resize((max(2, round(im.width * q)), max(2, round(im.height * q))), Image.BOX)
        x = np.asarray(im).astype(np.float32) / 255
        see_through = see_through or float((x[..., 3] < 0.5).mean()) > 0.02
        frames.append(x)
        got.append(i)
    if len(frames) < 4:
        raise Bad(f"Only {len(frames)} frames of {clip.name} could be read.")
    f, fps = np.stack(frames), clip.fps
    full_w = area["w"] if area else clip.w
    px = full_w / f.shape[2]                          # pixels of the clip for one of the small ones
    how = a.get("empty") or ("alpha" if see_through else "median")
    notes = []
    if how == "alpha":
        diff = f[..., 3]
        colour = f[..., :3]
    else:
        colour = f[..., :3]
        first = max(1, min(len(f) // 4, 3))
        back = np.median(f[..., :3], axis=0) if how == "median" else f[:first, ..., :3].mean(axis=0) if how == "first" else np.zeros_like(f[0, ..., :3])
        if how == "median":                           # an effect that fills a place most of the time would count as background there
            other = f[:first, ..., :3].mean(axis=0)
            last = f[-first:, ..., :3].mean(axis=0)
            same = np.abs(other - last).max(axis=2) < 0.06
            if np.abs(other - last).mean() < 0.02 and (same & (np.abs(back - other).max(axis=2) > 0.1)).mean() > 0.0005:
                back, how = np.where(same[..., None], other, back), "ends"
        diff = np.abs(colour - back).max(axis=3)
        edge = np.concatenate([diff[:, :6].reshape(len(f), -1), diff[:, -6:].reshape(len(f), -1), diff[:, :, :6].reshape(len(f), -1), diff[:, :, -6:].reshape(len(f), -1)], axis=1)
        moving = float(np.median((edge > 0.12).mean(axis=1)))
        if moving > 0.15:
            notes.append(f"the camera or the background moves ({moving * 100:.0f} % of the picture's edge changes in a usual frame), so these numbers also count that; cut out the effect with `area`")
    noise = float(np.quantile(np.abs(np.diff(diff, axis=0)), 0.5)) * 4 if how != "alpha" else 0.0
    level = max(0.10, min(0.4, noise + 0.06))
    mask = diff > level
    n, H, W = mask.shape
    yy, xx = np.mgrid[:H, :W]
    t = np.array(got) / fps * 1000 + src.get("start", 0) * 1000
    t0 = t[0]
    size = mask.mean(axis=(1, 2))
    top = float(size.max())
    if top < 0.0008:
        raise Bad(f"Nothing in {clip.name} stands out from its background, so there is nothing to measure. Take a tighter `area`, or `empty`: first, black.")
    weight = np.where(mask, diff, 0)
    s = weight.sum(axis=(1, 2)) + 1e-9
    seen = size > 0.02 * top
    cx, cy = (weight * xx).sum(axis=(1, 2)) / s, (weight * yy).sum(axis=(1, 2)) / s
    origin = int(np.argmax(seen))
    ox, oy = cx[origin], cy[origin]
    reach, high, wide = np.zeros(n), np.zeros(n), np.zeros(n)
    for i in range(n):
        if seen[i]:
            m = mask[i]
            reach[i] = np.quantile(np.hypot(xx[m] - ox, yy[m] - oy), 0.95)
            wide[i], high[i] = across(m.sum(axis=0)), across(m.sum(axis=1))
    bright = np.array([float(colour[i][mask[i]].max(axis=1).mean()) if mask[i].any() else 0.0 for i in range(n)])
    peak = int(size.argmax())
    start = int(np.argmax(size > 0.05 * top))
    after = np.flatnonzero(size > 0.05 * top)
    end = int(after[-1])
    ninety = np.flatnonzero(size >= 0.9 * top)
    grown, held = int(ninety[0]), int(ninety[-1])
    dt = every / fps
    calm = np.array([np.median(reach[max(0, i - 1):i + 2]) for i in range(n)])   # a single far speck in one frame is no speed
    calm[start] = reach[start]
    speed = np.zeros(n)
    speed[1:] = np.where(seen[1:] & seen[:-1], np.diff(calm) / dt, 0)
    speed[:start + 1] = 0
    speed[size < 0.05 * top] = 0
    fast = int(speed.argmax())
    fresh = np.array([0.0] + [float((mask[i] & ~mask[i - 1]).mean()) for i in range(1, n)])
    pops = [i for i in range(1, n - 1) if fresh[i] > 0.25 * max(fresh.max(), 1e-9) and fresh[i] >= fresh[i - 1] and fresh[i] > fresh[i + 1]]
    if size[0] > 0.3 * top:
        notes.append("it is already there in the first frame, so its start and growth are cut off")
    if size[-1] > 0.3 * top:
        notes.append("it is still there in the last frame, so its end is not in the clip" + (" (or it loops)" if abs(size[-1] - size[0]) < 0.2 * top else ""))
    swells, low = [], True
    for i in range(n):
        if low and size[i] >= 0.8 * top:
            swells.append(i)
            low = False
        elif size[i] < 0.5 * top:
            low = True
    if len(swells) > 1:
        notes.append(f"it swells up {len(swells)} times (at {', '.join(num(float(t[i] - t0)) for i in swells[:6])} ms), so these times span all of them; cut one out with the source's `start` and `end` (seconds)")
    if every > 1:
        notes.append(f"only every {every}th frame is measured, {len(f)} in all")
    scale = a.get("scale")
    unit, k = ("studs", px * scale["studs"] / scale["pixels"]) if scale else ("px", px)
    span = lambda v: num(float(v) * k, 2 if scale else 0)  # noqa: E731
    move = (cx[end] - cx[start], cy[end] - cy[start])
    far = math.hypot(*move) / max((t[end] - t[start]) / 1000, dt)
    where = "" if math.hypot(*move) < 0.02 * max(W, H) else f", its middle moves {num((math.degrees(math.atan2(-move[1], move[0])) + 360) % 360)}° (0 right, 90 up) at {span(far)} {unit}/s"

    def tint(i):
        m = mask[i]
        if not m.any():
            return None
        d = weight[i][m]
        return "#" + "".join(f"{round(255 * float(x)):02x}" for x in np.clip(np.average(colour[i][m], axis=0, weights=d), 0, 1))
    keys = sorted({start, (start + grown) // 2, grown, held, (held + end) // 2, end})
    rows = [{"ms": round(float(t[i] - t0), 1), "size": round(float(max(wide[i], high[i])) * k, 3), "wide": round(float(wide[i]) * k, 3), "high": round(float(high[i]) * k, 3), "share_of_peak": round(float(size[i] / top), 3), "brightness": round(float(bright[i]), 3), "colour": tint(i)} for i in keys]
    dur = float(t[end] - t[start]) + dt * 1000
    lines = [f"{clip.about()}. Measured: {len(f)} frames{' in the area' if area else ''}, background {dict(alpha='see-through', median='what stays the same over time', first='the first frames', ends='what the clip begins and ends with', black='black')[how]}. Times count from the start of the clip or its cut-out, exact to {num(dt * 1000, 1)} ms.",
             f"- Starts {num(float(t[start] - t0))} ms, nearly full {num(float(t[grown] - t0))} ms, biggest {num(float(t[peak] - t0))} ms, starts to go {num(float(t[held] - t0))} ms, gone {num(float(t[end] - t0) + dt * 1000)} ms: grows {num(float(t[grown] - t[start]))}, holds {num(float(t[held] - t[grown]))}, fades {num(float(t[end] - t[held]))} ms, {num(dur)} ms in all.",
             f"- At its biggest {span(wide[peak])} x {span(high[peak])} {unit}, {num(100 * top, 1)} % of the picture{where}.",
             f"- Its edge runs out fastest at {num(float(t[fast] - t0))} ms with {span(speed[fast])} {unit}/s; reaches {span(reach.max())} {unit} from where it began.",
             f"- New shapes appear most at {', '.join(num(float(t[i] - t0)) for i in pops[:8]) or num(float(t[int(fresh.argmax())] - t0))} ms{f' and {len(pops) - 8} more times' if len(pops) > 8 else ''}.",
             "- Over time (ms, largest side, brightness, colour): " + "; ".join(f"{num(r['ms'])}: {num(r['size'], 2 if scale else 0)} {unit}, {num(r['brightness'], 2)}, {r['colour'] or 'none'}" for r in rows) + "."]
    data = {"fps": fps, "times_ms": {"start": round(float(t[start] - t0), 1), "full": round(float(t[grown] - t0), 1), "peak": round(float(t[peak] - t0), 1), "fade": round(float(t[held] - t0), 1), "end": round(float(t[end] - t0 + dt * 1000), 1)}, "unit": unit,
            "peak": {"wide": round(float(wide[peak]) * k, 3), "high": round(float(high[peak]) * k, 3), "share_of_picture": round(top, 4)}, "fastest": {"ms": round(float(t[fast] - t0), 1), "per_second": round(float(speed[fast]) * k, 3)}, "keys": rows,
            "new_shapes_ms": [round(float(t[i] - t0), 1) for i in pops], "curve": {"ms": [round(float(x - t0), 1) for x in t], "size": [round(float(x), 5) for x in size], "reach": [round(float(x) * k, 3) for x in reach], "brightness": [round(float(x), 3) for x in bright]}}
    if scale:
        big = float(max(wide[peak], high[peak])) * k
        size_keys = [[round((r["ms"] - rows[0]["ms"]) / max(1.0, rows[-1]["ms"] - rows[0]["ms"]), 3), round(r["size"] / 2, 3)] for r in rows]
        data["roblox"] = {"Lifetime": round(dur / 1000, 3), "Size": size_keys, "Speed": round(float(speed[fast]) * k, 2)}
        lines.append(f"- As a start for one card that does all of it: Lifetime {num(dur / 1000, 2)}, Size " + ", ".join(f"{num(x, 2)}: {num(y, 2)}" for x, y in size_keys) + f" (Size 1 is 2 studs wide, so half of the {num(big, 2)} studs). For pieces that fly out: Speed about {num(float(speed[fast]) * k, 1)} at first.")
    else:
        lines.append("- No scale known: give `scale` (how many pixels are how many studs, for example a figure that is 5 studs high) for sizes in studs and Roblox values.")
    lines += [f"- Careful: {x}." for x in notes]
    lines.append("Numbers for study only; the sheet shows curves and outlines, no picture of the clip. Everything that moves counts, a character or a tower too (cut out the effect with `area`), glow counts as part of it, and what looks like the background is missed.")
    chart(out, a, clip, f, mask, t - t0, size / top, reach / max(reach.max(), 1e-9), bright, {"start": start, "full": grown, "biggest": peak, "fades": held, "gone": end}, unit, k, wide, high)
    data["notes"] = notes
    return {"text": "\n".join(lines), "problems": [], "data": data}


def chart(out, a, clip, f, mask, t, size, reach, bright, marks, unit, k, wide, high) -> None:
    W, H = 1240, 300
    n = 8
    w = (W - 7 * 8) // n
    h = min(260, max(20, round(w * f.shape[1] / f.shape[2])))
    s = Sheet(W + 2 * PAD, Sheet.TOP + H + 60 + h + 40, a.get("title") or f"{clip.name}, measured", f"Size, reach and brightness over time, each as a share of its largest value. Outlines at {n} moments.")
    x0, y0 = PAD, Sheet.TOP + 6
    d = ImageDraw.Draw(im := Image.new("RGB", (W, H), (28, 29, 33)))
    long = max(float(t[-1]), 1.0)
    at = lambda i, v: (float(t[i]) / long * (W - 1), (1 - float(v)) * (H - 8) + 4)  # noqa: E731
    for v, c in ((size, GOOD), (reach, MARK), (bright / max(bright.max(), 1e-9), DIM)):
        d.line([at(i, q) for i, q in enumerate(v)], fill=c, width=3)
    for i in marks.values():
        x = at(i, 0)[0]
        d.line((x, 0, x, H), fill=LINE, width=1)
    s.put(im, x0, y0)
    s.frame(x0, y0, W, H, LINE)
    last = {}
    for name, i in sorted(marks.items(), key=lambda q: q[1]):
        x = at(i, 0)[0]
        row = next(r for r in range(9) if x - last.get(r, -999) > 110)
        last[row] = x
        if row < 3:
            s.text(int(min(W - 100, x0 + x)), y0 + H + 4 + row * 15, f"{name} {num(float(t[i]))} ms", 12, DIM)
    for j, (name, c) in enumerate((("size", GOOD), ("reach from its start", MARK), ("brightness", DIM))):
        s.text(x0 + W - 330 + j * 90 + (60 if j == 2 else 0), Sheet.TOP - 22, name, 13, c, True)
    y1 = y0 + H + 56
    for j, i in enumerate(spread(len(f), n)):
        m = Image.fromarray((mask[i] * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR)
        p = Image.new("RGB", (w, h), (28, 29, 33))
        p.paste(GOOD, (0, 0), m.point(lambda v: v * 2 // 3))
        s.put(p, x0 + j * (w + 8), y1 + 16)
        s.frame(x0 + j * (w + 8), y1 + 16, w, h, LINE)
        s.text(x0 + j * (w + 8), y1, f"{num(float(t[i]))} ms", 12, DIM)
    out.page(s.done())


__all__ = ["clip_motion"]
