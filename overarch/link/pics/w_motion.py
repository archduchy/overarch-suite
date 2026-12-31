"""Everything that moves: sheet_make, sheet_split, sheet_check, filmstrip, frames_to_video, anim_compare."""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

from w_base import (BAD, Bad, DARK, DIM, GOOD, INK, LIGHT, LINE, MARK, PAD, PAGE_H, PAGE_W, Sheet, box_of, few_colours, fit, ground, ground_name,
                    listed, many, num, resize, solid, weight)
from w_clips import Clip, Film, spread
from w_facts import layers

MOST_OUT = 300


# ---- sheet_make ----------------------------------------------------------------------------------------------------------
def bleed(im: Image.Image, floor=6) -> Image.Image:
    """Gives see-through pixels the colour of the nearest drawn ones; alpha stays as it is. Without it, scaling in the game
    mixes in whatever colour lies under the see-through part, which shows as a dark or white rim."""
    a = np.asarray(im)
    known = a[..., 3] > floor
    if known.all() or not known.any():
        return im
    step = [(np.where(known[..., None], a[..., :3], 0).astype(np.float32), known.astype(np.float32))]
    while max(step[-1][1].shape) > 1:  # averages at half the size, again and again ...
        c, n = step[-1]
        h, w = n.shape
        c, n = np.pad(c, ((0, h % 2), (0, w % 2), (0, 0))), np.pad(n, ((0, h % 2), (0, w % 2)))
        h, w = n.shape[0] // 2, n.shape[1] // 2
        t = n.reshape(h, 2, w, 2).sum(axis=(1, 3))
        s = (c * n[..., None]).reshape(h, 2, w, 2, 3).sum(axis=(1, 3))
        step.append((s / np.maximum(t, 1)[..., None], (t > 0).astype(np.float32)))
    c = step[-1][0]
    for d, n in reversed(step[:-1]):   # ... and back up into the holes
        up = c.repeat(2, axis=0).repeat(2, axis=1)[:n.shape[0], :n.shape[1]]
        c = np.where(n[..., None] > 0, d, up)
    out = np.array(im)
    out[..., :3] = np.where(known[..., None], a[..., :3], np.clip(c + 0.5, 0, 255).astype(np.uint8))
    return Image.fromarray(out)


def mix(p: Image.Image, q: Image.Image, k: float) -> Image.Image:
    """k of q, the rest p, clean at see-through edges."""
    return Image.blend(p.convert("RGBa"), q.convert("RGBa"), k).convert("RGBA")


def sheet_make(a: dict, out) -> dict:
    clip = Clip(a["source"], a.get("source_fps") or 0)
    n_side = {"2x2": 2, "4x4": 4, "8x8": 8}[a.get("layout", "4x4")]
    size, cells = a.get("size", 1024), n_side * n_side
    cell = size // n_side
    margin = a.get("margin", max(2, round(cell * 0.03)))
    if margin * 2 >= cell * 0.7:
        raise Bad(f"A margin of {margin} px leaves too little of a {cell} px cell.")
    room, seam, notes = cell - 2 * margin, a.get("hide_seam", 0), []
    want, still = cells + seam, a.get("animation", True) is False
    if still:
        if seam:
            raise Bad("hide_seam is for an animation; with animation: false there is none.")
        if clip.n > cells:
            raise Bad(f"There are {clip.n} pictures and only {cells} cells. Take a finer `layout`, or make two sheets.")
    if seam and seam > cells // 2:
        raise Bad(f"hide_seam can be {cells // 2} at most for {cells} frames.")
    if clip.n >= want and not still:
        picks = [int(i * clip.n / want) for i in range(want)] if a.get("loop", True) else [round(i * (clip.n - 1) / (want - 1)) for i in range(want)]
        if clip.n > want:
            notes.append(f"{want} of its {clip.n} frames were taken, evenly.")
    elif still:
        picks = list(range(clip.n))
        notes.append(f"{many(clip.n, 'picture')}, {many(cells - clip.n, 'cell')} stay empty." if clip.n < cells else "Every cell is filled.")
    elif a.get("fill") == "empty" and not seam:
        picks = list(range(clip.n))
        notes.append(f"Only {clip.n} frames for {cells} cells: the last {cells - clip.n} are empty.")
    elif a.get("fill") == "hold" and not seam:
        picks = list(range(clip.n)) + [clip.n - 1] * (cells - clip.n)
        notes.append(f"Only {clip.n} frames for {cells} cells: the last one is repeated {cells - clip.n} times.")
    else:
        picks = [int(i * clip.n / want) for i in range(want)]
        notes.append(f"Only {clip.n} frames for {want} places: some are shown twice, evenly.")
    # one box for all frames, so nothing moves that did not move before
    box, see_through = None, True
    if a.get("crop", True):
        for _, im in clip.read(picks, 256):
            see_through = see_through and not solid(im)
            b = box_of(weight(im), 0.02)
            if b:
                b = (b[0] / im.width, b[1] / im.height, b[2] / im.width, b[3] / im.height)
                box = b if box is None else (min(box[0], b[0]), min(box[1], b[1]), max(box[2], b[2]), max(box[3], b[3]))
        if box is None:
            raise Bad(f"{clip.name}: every frame is empty.")
        if not see_through:
            box = None
    x0, y0, x1, y1 = (0, 0, clip.w, clip.h) if box is None else (int(box[0] * clip.w), int(box[1] * clip.h), -(-box[2] * clip.w // 1), -(-box[3] * clip.h // 1))
    if box is not None:  # a square round the middle of the box
        s = max(x1 - x0, y1 - y0)
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        x0, y0 = round(cx - s / 2), round(cy - s / 2)
        x1, y1 = x0 + int(s), y0 + int(s)
        if s < max(clip.w, clip.h) * 0.98:
            notes.append(f"Every frame is cut to the same {int(s)} px square round what is drawn in any of them.")
    k = min(room / (x1 - x0), room / (y1 - y0))
    pixel = a.get("pixel", False)
    if pixel and k > 1:
        k = float(int(k))
    if k > 1.01:
        notes.append(f"The frames are smaller than the cells, so they were made {num(k, 2)} times larger.")
    kept: dict[int, Image.Image] = {}

    def ready(im):
        im = im.crop((x0, y0, x1, y1))
        return resize(im, im.width * k, im.height * k, pixel)
    sheet = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    places: dict[int, list[int]] = {}
    for place, i in enumerate(picks):
        places.setdefault(i, []).append(place)

    def put(place, im):
        c = Image.new("RGBA", (cell, cell), (0, 0, 0, 0))
        c.paste(im, ((cell - im.width) // 2, (cell - im.height) // 2))
        if a.get("bleed", True) and see_through:
            c = bleed(c)
        sheet.paste(c, (place % n_side * cell, place // n_side * cell))
    for i, im in clip.read(picks):
        if i in places:
            im = ready(im)
            if solid(im):
                see_through = False
            for p in places[i]:
                if seam and (p < seam or p >= cells):
                    kept[p] = im
                else:
                    put(p, im)
    for p in range(seam):  # the frames after the end fade into the first ones: the seam lies inside the fade
        if p in kept and cells + p in kept:
            put(p, mix(kept[cells + p], kept[p], (p + 1) / (seam + 1)))
    if seam:
        notes.append(f"The seam is hidden: the {seam} frames after the end fade into the first {seam}.")
    if not see_through:
        notes.append("The frames have no see-through ground, so there was nothing to bleed or to crop. For an additive effect that is fine; otherwise cut the ground out first.")
    out.picture(sheet)
    if still:
        return _stills(clip, sheet, n_side, margin, notes, a)
    look = judge(Clip_of(sheet, n_side), a.get("loop", True))
    if clip.kind == "frames" and (look["data"]["faults"] or look["usual"] < 0.02):
        notes.append("If these are single pictures (icons) and no animation: `animation: false` leaves out what only matters for one and says where each picture lies.")
    text = [f"{a.get('layout', '4x4')} sheet, {size} x {size} px: {cells} cells of {cell} px with {margin} px margin, from {clip.about()}.", *notes, "Checked: " + look["verdict"]]
    lines = [f"- {r}" for r in look["rows"]]
    return {"text": "\n".join(text + listed(lines, a.get("detail", False), 8)),
            "data": {"layout": a.get("layout", "4x4"), "size": size, "cell": cell, "margin": margin, "frames": cells, "picked": picks[:cells],
                     "roblox": {"FlipbookLayout": f"Grid{n_side}x{n_side}"}, "check": look["data"]}, "problems": []}


def _stills(clip: Clip, sheet: Image.Image, n: int, margin: int, notes: list, a: dict) -> dict:
    """The answer for pictures that only share a sheet: what can be wrong in one cell, and where each picture lies."""
    cell = sheet.width // n
    look = judge(Clip_of(sheet, n, clip.n), False)["data"]
    rows = [f"Touches its cell's edge: cell {runs(look['touching'])}. The neighbour can show there; give more margin."] if look["touching"] else []
    rows += [f"Empty: cell {runs(look['empty'])}."] if look["empty"] else []
    rows += [f"Too thin to see at 56 px: cell {runs(look['thin'])}."] if look["thin"] else []
    names = [Path(p).stem for p in clip.paths] if clip.kind == "frames" else [str(i + 1) for i in range(clip.n)]
    places = [{"name": m, "x": i % n * cell, "y": i // n * cell, "w": cell, "h": cell} for i, m in enumerate(names)]
    text = [f"{n}x{n} sheet of single pictures, {sheet.width} x {sheet.height} px: cells of {cell} px with {margin} px margin, left to right, top to bottom.", *notes,
            "Checked: " + (f"{many(len(rows), 'kind')} of fault found." if rows else "no fault found."),
            "Where each picture lies is in the data (`cells`: name, x, y, w, h in pixels): in Roblox, ImageRectOffset is x, y and ImageRectSize is w, h."]
    return {"text": "\n".join(text + [f"- {r}" for r in rows]), "problems": [],
            "data": {"layout": f"{n}x{n}", "size": sheet.width, "cell": cell, "margin": margin, "cells": places,
                     "check": {"faults": len(rows), "touching": look["touching"], "empty": look["empty"], "thin": look["thin"]}}}


def Clip_of(sheet: Image.Image, n: int, count=0) -> Clip:
    c = Clip.__new__(Clip)
    c.kind, c.sheet, c.cols, c.rows, c.name, c.fps, c.guessed = "sheet", sheet, n, n, "the sheet", 24.0, False
    c.w, c.h, c.n = sheet.width // n, sheet.height // n, count or n * n
    return c


# ---- sheet_check ---------------------------------------------------------------------------------------------------------
def runs(ids: list[int]) -> str:
    """1, 2, 3, 7 as 1-3, 7."""
    out, i = [], 0
    while i < len(ids):
        j = i
        while j + 1 < len(ids) and ids[j + 1] == ids[j] + 1:
            j += 1
        out.append(str(ids[i]) if i == j else f"{ids[i]}-{ids[j]}")
        i = j + 1
    return ", ".join(out)


def judge(clip: Clip, loop: bool) -> dict:
    """Every frame in numbers. Frames are counted from 1, left to right, top to bottom."""
    frames, small = [], []
    for i in range(clip.n):
        im = clip.cell(i)
        w = weight(im)
        if solid(im):  # an additive sheet on black: what is dark is not there
            w = np.asarray(im)[..., :3].max(axis=2).astype(np.float32) / 255
        rims = {"left": w[:, 0], "top": w[0], "right": w[:, -1], "bottom": w[-1]}
        touch = [s for s, r in rims.items() if int((r > 0.12).sum()) >= max(2, 0.015 * len(r))]
        total = float(w.sum())
        f = {"frame": i + 1, "coverage": round(100 * float(w.mean()), 2), "touches": touch, "empty": float(w.max()) < 0.04 or total < 1}
        if not f["empty"]:
            ys, xs = np.arange(w.shape[0]), np.arange(w.shape[1])
            f["x"], f["y"] = round(100 * float((w.sum(0) * xs).sum() / total) / w.shape[1], 1), round(100 * float((w.sum(1) * ys).sum() / total) / w.shape[0], 1)
            rgb = np.asarray(im)[..., :3]
            f["brightness"] = round(float((rgb.max(axis=2) * w).sum() / total) / 2.55, 1)
            t = Image.fromarray((w * 255).astype(np.uint8)).resize((56, 56), Image.BOX)
            m = np.asarray(t) > 60
            f["thick"] = int(layers(m).max()) * 2 - 1 if m.any() else 0   # px at 56 px
        frames.append(f)
        t = np.asarray(resize(im, 64, 64)).astype(np.float32) / 255
        small.append(np.concatenate([t[..., :3] * t[..., 3:], t[..., 3:]], axis=2))
    full = [f for f in frames if not f["empty"]]
    step = [float(np.abs(small[i + 1] - small[i]).mean()) * 100 for i in range(len(small) - 1)]
    wrap = float(np.abs(small[0] - small[-1]).mean()) * 100 if len(small) > 1 else 0
    usual = float(np.median(step)) if step else 0
    rows = []
    touch = [f["frame"] for f in frames if f["touches"]]
    if touch:
        sides = sorted({s for f in frames for s in f["touches"]})
        rows.append(f"Touches its cell's edge ({', '.join(sides)}): frame {runs(touch)}. The neighbour frame can show there; give the sheet more margin.")
    empty = [f["frame"] for f in frames if f["empty"]]
    if empty:
        rows.append(f"Empty: frame {runs(empty)}.")
    thin = [f["frame"] for f in full if f["thick"] <= 1]
    if thin:
        rows.append(f"Too thin to see at 56 px (about 1 px or less): frame {runs(thin)}.")
    jumps, flash = [], []
    pairs = [(i, i + 1) for i in range(len(frames) - 1)] + ([(len(frames) - 1, 0)] if loop and len(frames) > 2 else [])
    pairs = [(i, j) for i, j in pairs if not frames[i]["empty"] and not frames[j]["empty"]]
    if len(pairs) > 2:
        way = [np.array([frames[j]["x"] - frames[i]["x"], frames[j]["y"] - frames[i]["y"]]) for i, j in pairs]
        move = [float(np.hypot(*v)) for v in way]
        glow = [frames[i]["brightness"] - frames[j]["brightness"] for i, j in pairs]
        body = [frames[j]["coverage"] / max(0.01, frames[i]["coverage"]) for i, j in pairs]
        mm, gm = float(np.median(move)), float(np.median(np.abs(glow)))
        for n, ((i, j), d, g, b) in enumerate(zip(pairs, move, glow, body)):
            near = [glow[m % len(glow)] for m in (n - 1, n + 1) if loop or 0 <= m < len(glow)]
            ramp = any(x * g > 0 and abs(x) > 0.5 * abs(g) for x in near)  # it goes on in the same direction: a turn, not a flash
            end = " (the seam)" if j == 0 else ""
            back = any(float(way[m % len(way)] @ way[n]) < -0.5 * d * d for m in (n - 1, n + 1) if loop or 0 <= m < len(way))
            if d > max(4.0 if back else 7.0, 3.5 * mm):  # a small one counts only when the shape jumps there and back
                jumps.append(f"{i + 1} to {j + 1}{end}: {num(d)} % of the cell")
            if abs(g) > max(9.0, 4 * gm) and not ramp:
                flash.append(f"{i + 1} to {j + 1}{end}: {'darker' if g > 0 else 'brighter'} by {num(abs(g))} of 100")
            elif max(b, 1 / b) > 2.2 and min(frames[i]["coverage"], frames[j]["coverage"]) > 0.6:
                flash.append(f"{i + 1} to {j + 1}{end}: {num(max(b, 1 / b))} times {'more' if b > 1 else 'less'} drawn")
    if jumps:
        rows.append(f"Position jumps, frame {'; '.join(jumps[:6])}{' and more' if len(jumps) > 6 else ''} (the usual step is {num(mm)} %).")
    if flash:
        rows.append(f"Brightness jumps, frame {'; '.join(flash[:6])}{' and more' if len(flash) > 6 else ''}.")
    if usual < 0.02 and len(frames) > 1:
        rows.append("The frames hardly differ from one another.")
    times = wrap / max(usual, 0.05)
    closes = bool(len(frames) < 2 or wrap <= max(1.8 * usual, 1.1 * float(np.quantile(step, 0.95)), 0.15))
    if loop and len(frames) > 1:
        rows.append(f"The loop {'closes' if closes else 'does not close'}: last to first frame differs by {num(wrap, 2)} %, the usual step is {num(usual, 2)} % ({num(times)} times)." )
    bad = len([1 for x in (touch, empty, thin, jumps, flash) if x]) + (1 if loop and not closes else 0)
    verdict = "no fault found." if not bad else f"{many(bad, 'kind')} of fault found."
    return {"verdict": verdict, "rows": rows, "marks": sorted(set(touch + empty + thin)), "step": step, "wrap": wrap, "usual": usual, "closes": closes,
            "data": {"frames": frames, "steps": [round(s, 2) for s in step], "last_to_first": round(wrap, 2), "usual_step": round(usual, 2),
                     "loop_closes": closes if loop else None, "faults": bad, "touching": touch, "empty": empty, "thin": thin, "position_jumps": jumps, "brightness_jumps": flash}}


def sheet_check(a: dict, out) -> dict:
    loop, problems, text, data = a.get("loop", True), [], [], []
    sources = a["sheets"]
    for n, src in enumerate(sources):
        try:
            clip = Clip(src)
            if clip.kind != "sheet":
                raise Bad(f"{clip.name} is not a sheet. Use filmstrip for a video or a GIF.")
            j = judge(clip, loop)
        except Bad as e:
            problems.append(str(e))
            continue
        side = clip.sheet.width
        rows = [f"{clip.name}, {clip.sheet.width} x {clip.sheet.height} px, {clip.grid}{' (guessed)' if clip.guessed else ''}, cells of {clip.w} px: {j['verdict']}"]
        if side > 1024 or clip.sheet.height > 1024:
            rows.append("Larger than 1024 px: Roblox scales it down.")
        if clip.sheet.width % clip.cols or clip.sheet.height % clip.rows:
            rows.append(f"{clip.sheet.width} x {clip.sheet.height} px does not divide evenly by {clip.grid}, so the frames wander.")
        text += rows + [f"- {r}" for r in j["rows"]]
        data.append({"name": clip.name, "grid": clip.grid, "grid_guessed": clip.guessed, "size": list(clip.sheet.size), **j["data"]})
        out.page(check_page(clip, j, loop), f"-{n + 1}" if len(sources) > 1 else "")
    if not data:
        raise Bad(" ".join(problems))
    return {"text": "\n".join(listed(text, a.get("detail", False), 30, 1900)), "data": {"sheets": data}, "problems": problems}


def check_page(clip: Clip, j: dict, loop: bool) -> Image.Image:
    z, gap, n = 72, 6, clip.n
    per = min(16, clip.cols * (1 if clip.cols > 8 else 16 // clip.cols))
    rows = -(-n // per)
    left_w = per * (z + gap) - gap
    w = max(left_w + 2 * PAD, 900)
    few = [i for i in spread(n, 16) if not j["data"]["frames"][i]["empty"]] or [0]
    sizes = (56, 40, 26, 16)
    small_h = sum(sizes) + 12 * (len(sizes) + 1)
    y1 = Sheet.TOP + rows * (z + 24)
    y2 = y1 + 40 + small_h + 34
    h = y2 + 150
    s = Sheet(w, h, f"{clip.name}, {clip.grid}", j["verdict"][0].upper() + j["verdict"][1:] + (" " + j["rows"][0] if j["rows"] else ""))
    for i in range(n):
        x, y = PAD + i % per * (z + gap), Sheet.TOP + i // per * (z + 24)
        s.put(fit(clip.cell(i), z, z), x, y, z, z, DARK if i % 2 else "#1e212a")
        bad = i + 1 in j["marks"]
        s.frame(x, y, z, z, BAD if bad else LINE, 2 if bad else 1)
        s.text(x, y + z + 2, str(i + 1), 12, BAD if bad else DIM)
    s.text(PAD, y1 + 8, "At 56, 40, 26 and 16 px, on dark and on light", 15, INK, True)
    half = (w - 2 * PAD - 12) // 2
    for b, spec in enumerate((DARK, LIGHT)):
        x0, yy = PAD + b * (half + 12), y1 + 36
        s.im.paste(ground(spec, half, small_h), (x0, yy))
        s.frame(x0, yy, half, small_h)
        yy += 12
        for size in sizes:
            fits = max(1, (half - 12) // (size + 8))
            for c, i in enumerate(few[::max(1, -(-len(few) // fits))][:fits]):
                s.put(fit(clip.cell(i), size, size), x0 + 12 + c * (size + 8), yy, size, size)
            yy += size + 12
    s.text(PAD, y2, "How much changes from each frame to the next" + (", and from the last back to the first" if loop else ""), 15, INK, True)
    bars = j["step"] + ([j["wrap"]] if loop else [])
    if bars:
        top, bw = max(max(bars), 0.01), (w - 2 * PAD) / len(bars)
        base = y2 + 128
        for i, v in enumerate(bars):
            last = loop and i == len(bars) - 1
            x = PAD + i * bw
            s.d.rectangle((x, base - max(1, 92 * v / top), x + max(1, bw - 3), base), fill=(GOOD if j["closes"] else BAD) if last else "#6d7482")
        y = base - 92 * j["usual"] / top
        s.d.line((PAD, y, w - PAD, y), fill=MARK)
        s.text(w - PAD, y2 + 2, "yellow line: the usual step", 12, MARK, anchor="ra")
    return s.done()


# ---- sheet_split ---------------------------------------------------------------------------------------------------------
def sheet_split(a: dict, out) -> dict:
    clip = Clip(a["source"], a.get("fps") or 0)
    most = min(a.get("most", 120), MOST_OUT)
    picks = spread(clip.n, most)
    text = [clip.about() + "."]
    if len(picks) < clip.n:
        text.append(f"{len(picks)} of {clip.n} frames, evenly (set `most` up to {MOST_OUT}, or a lower `fps`).")
    digits = max(2, len(str(len(picks))))
    data = {"frames": len(picks), "picked": picks, "fps": round(clip.fps, 3), "size": [clip.w, clip.h]}
    if a.get("dry_run"):
        text.insert(0, f"Dry run: {len(picks)} PNG files would be written, frame_{1:0{digits}d}.png to frame_{len(picks):0{digits}d}.png.")
        return {"text": "\n".join(text), "data": {**data, "dry_run": True}, "problems": []}
    n, empty = 0, []
    skip = a.get("skip_empty", False)
    for i, im in clip.read(picks, a.get("size", 0)):
        if not float(weight(im).max()) > 0.04:
            empty.append(i + 1)
            if skip:
                continue
        n += 1
        out.picture(im, name=f"frame_{n:0{digits}d}.png", show=False)
    if empty:
        text.append(f"Empty: frame {runs(empty)}{', left out' if skip else ''}.")
    if n < len(picks) - len(empty) * skip:
        text.append(f"The last {len(picks) - n - len(empty) * skip} could not be read.")
    text.insert(0, f"{many(n, 'frame')} written.")
    return {"text": "\n".join(text), "data": {**data, "written": n, "empty": empty}, "problems": []}


# ---- filmstrip and video -------------------------------------------------------------------------------------------------
def film_out(clip: Clip, out, a: dict, spec: str, box: int, kind: str, tag="", show=False) -> dict:
    """The whole clip as one video on a ground."""
    pixel = clip.kind != "video" and few_colours(next(clip.read([0]))[1])
    long = max(clip.w, clip.h)
    if pixel and box > long:
        box = long * (box // long)
    k = min(box / long, 1 if clip.kind == "video" else 8)
    w, h = max(2, round(clip.w * k)), max(2, round(clip.h * k))
    back = None if a.get("keep_ground") else ground(spec, w, h)
    most = min(clip.n, 900)
    times = a.get("times", 1)
    order = list(range(most)) + (list(range(most - 2, 0, -1)) if a.get("back_and_forth") else [])
    again = len(order) != most or times > 1
    if again and most * w * h * 3 > 150_000_000:
        raise Bad(f"{most} frames of {w} x {h} px are too many to repeat. Give a smaller `size`, or times: 1.")
    path = out.path(tag, kind, show)
    film, keep = Film(path, w, h, clip.fps, kind), []
    try:
        for _, im in clip.read(list(range(most)), 0 if clip.kind != "video" else max(w, h)):
            c = back.copy()
            c.alpha_composite(fit(im, w, h, pixel).crop((0, 0, w, h)))
            c = c.convert("RGB")
            if again:
                keep.append(c)
            else:
                film.add(c)
        for _ in range(times if again else 0):
            for i in order:
                if i < len(keep):
                    film.add(keep[i])
    finally:
        film.close()
    return {"frames": film.n, "fps": round(clip.fps, 3), "seconds": round(film.n / clip.fps, 2), "w": film.w, "h": film.h, "cut": clip.n - most}


def filmstrip(a: dict, out) -> dict:
    clip = Clip(a["source"], a.get("fps") or 0)
    want = a.get("frames")
    if want:
        picks = [i - 1 for i in want if 1 <= i <= clip.n]
        if not picks:
            raise Bad(f"{clip.name} has {clip.n} frames; none of the ones you named is among them.")
    else:
        picks = spread(clip.n, a.get("count", 12))
    spec, wide = a.get("background") or DARK, clip.w / clip.h
    size = a.get("size") or (240 if wide < 1.3 else 360)
    cw, ch = (size, round(size / wide)) if wide >= 1 else (round(size * wide), size)
    per = a.get("columns") or max(1, min(len(picks), (PAGE_W - 2 * PAD + 10) // (cw + 10)))
    if per * (cw + 10) + 2 * PAD > PAGE_W + 100:
        per = max(1, (PAGE_W - 2 * PAD + 10) // (cw + 10))
    rows = -(-len(picks) // per)
    if Sheet.TOP + rows * (ch + 32) > PAGE_H + 300:
        raise Bad(f"{len(picks)} frames at {size} px don't fit on one page. Take fewer, or a smaller `size`.")
    ims = dict(clip.read(picks, 0 if clip.kind == "sheet" else size))
    s = Sheet(max(per * (cw + 10) + 2 * PAD - 10, 560), Sheet.TOP + rows * (ch + 32) + 8, a.get("title") or clip.name, clip.about().split(": ", 1)[-1])
    for n, i in enumerate(picks):
        x, y = PAD + n % per * (cw + 10), Sheet.TOP + n // per * (ch + 32)
        if i in ims:
            im = ims[i]
            s.put(fit(im, cw, ch, few_colours(im)), x, y, cw, ch, spec)
        s.frame(x, y, cw, ch)
        s.text(x, y + ch + 4, f"{i + 1}, {i / clip.fps + getattr(clip, 'start', 0):.2f} s", 13, DIM, width=cw)
    out.page(s.done())
    text = [f"Film strip of {clip.about()}.", f"Shown: frame {', '.join(str(i + 1) for i in picks[:30])}{' ...' if len(picks) > 30 else ''}, on {ground_name(spec)}."]
    lost = [i + 1 for i in picks if i not in ims]
    if lost:
        text.append(f"Frame {runs(lost)} could not be read.")
    data = {"frames": clip.n, "fps": round(clip.fps, 3), "shown": [i + 1 for i in picks]}
    if a.get("video"):
        v = film_out(clip, out, {}, spec, a.get("video_size", 512), a["video"])
        text.append(f"And as {a['video'].upper()}: {v['w']} x {v['h']} px, {v['frames']} frames, {num(v['seconds'], 2)} s.")
        data["video"] = v
    return {"text": "\n".join(text), "data": data, "problems": []}


def frames_to_video(a: dict, out) -> dict:
    clip = Clip(a["source"], a.get("fps") or 0)
    kind, spec = a.get("format", "mp4"), a.get("background") or DARK
    if kind == "gif" and clip.fps > 50:
        clip = Clip(a["source"], 50)
    v = film_out(clip, out, a, spec, a.get("size", 1080 if clip.kind == "video" else 512), kind)
    text = [f"{kind.upper()} written: {v['w']} x {v['h']} px, {v['frames']} frames at {num(v['fps'], 2)} fps, {num(v['seconds'], 2)} s, on {ground_name(spec)}.", f"From {clip.about()}."]
    if v["cut"]:
        text.append(f"Only the first 900 frames; {v['cut']} are left out. Give `start` and `end` for another part.")
    if v["seconds"] < 0.5:
        text.append("Very short: `times` repeats it.")
    return {"text": "\n".join(text), "data": v, "problems": []}


# ---- anim_compare --------------------------------------------------------------------------------------------------------
def anim_compare(a: dict, out) -> dict:
    def take(src, fps):
        c = Clip(src, fps or 0)
        return Clip(src, 30) if c.kind == "video" and c.fps > 31 and not fps else c   # the film has 30 a second anyway
    A, B = take(a["before"], a.get("fps_before")), take(a["after"], a.get("fps_after"))
    la, lb = a.get("before_label") or "Before", a.get("after_label") or "After"
    spec, by = a.get("background") or DARK, a.get("by", "time")
    speed, fps = a.get("speed", 100) / 100, 30.0
    ta, tb = A.n / A.fps, B.n / B.fps
    size = a.get("size") or max(160, min(384, int((290_000_000 / 4 / (A.n + B.n)) ** 0.5)))
    longest = max(ta, tb)
    if longest > 20:
        raise Bad(f"The longer one takes {longest:.1f} s; 20 s is the most. Give `start` and `end`.")
    if (A.n + B.n) * size * size * 4 > 300_000_000:
        raise Bad(f"{A.n + B.n} frames at {size} px are too many at once. Give a smaller `size`, or `start` and `end`.")
    fa, fb = dict(A.read(range(A.n), size)), dict(B.read(range(B.n), size))

    def at(c, frames, t, total):
        """The frame at t seconds; a shorter clip starts again, in step it is stretched to the same length."""
        i = int(t / longest * c.n) if by == "progress" else int(t * c.fps + 1e-6)
        if a.get("loop", True):
            i %= c.n
        i = min(i, c.n - 1)
        while i not in frames and i:
            i -= 1
        if i not in frames:
            raise Bad(f"{c.name}: no frame could be read.")
        return i, frames[i]
    fw = max(fit(fa[min(fa)], size, size).width, fit(fb[min(fb)], size, size).width)
    fh = max(fit(fa[min(fa)], size, size).height, fit(fb[min(fb)], size, size).height)
    back = ground(spec, fw, fh)

    def shown(im, w, h, g):
        c = g.copy()
        v = fit(im, w, h, few_colours(im))
        c.alpha_composite(v, ((w - v.width) // 2, (h - v.height) // 2))
        return c

    def gap(x, y):
        p, q = (np.asarray(resize(i, 64, 64)).astype(np.float32) / 255 for i in (x, y))
        return float(np.abs(np.dstack([p[..., :3] * p[..., 3:], p[..., 3:]]) - np.dstack([q[..., :3] * q[..., 3:], q[..., 3:]])).mean()) * 100
    # the strip
    count = a.get("count", 8)
    moments = [longest * (i + 0.5) / count for i in range(count)]
    z = min(size, (PAGE_W - 2 * PAD - 90) // count - 8)
    k = z / max(fw, fh)
    zw, zh = round(fw * k), round(fh * k)
    s = Sheet(2 * PAD + 90 + count * (zw + 8), Sheet.TOP + 2 * (zh + 10) + 34, a.get("title") or f"{la} and {lb}, in step",
              f"{la}: {A.n} frames, {ta:.2f} s. {lb}: {B.n} frames, {tb:.2f} s. " + ("The same moment in each column." if by == "time" else "The same share of the way in each column."))
    small, diffs = ground(spec, zw, zh), []
    for r, (c, frames, total, label) in enumerate(((A, fa, ta, la), (B, fb, tb, lb))):
        y = Sheet.TOP + r * (zh + 10)
        s.text(PAD, y + zh // 2 - 10, label, 16, INK, True, 84)
        for n, t in enumerate(moments):
            i, im = at(c, frames, t, total)
            x = PAD + 90 + n * (zw + 8)
            s.im.paste(shown(im, zw, zh, small), (x, y))
            s.frame(x, y, zw, zh)
            if r:
                d = gap(at(A, fa, t, ta)[1], im)
                diffs.append(round(d, 1))
                s.text(x, y + zh + 5, f"{t:.2f} s, {num(d)} % off" if zw >= 100 else f"{t:.2f} s", 13, DIM, width=zw + 6)
    out.page(s.done())
    # the film
    kind = a.get("video", "mp4")
    text = [f"In step by {'time' if by == 'time' else 'progress'}: {A.about()}; {B.about()}."]
    data = {"before": {"frames": A.n, "seconds": round(ta, 3)}, "after": {"frames": B.n, "seconds": round(tb, 3)}, "difference_at": [round(m, 2) for m in moments], "difference": diffs}
    if abs(ta - tb) > 0.02:
        text.append(f"{lb} is {abs(tb - ta):.2f} s {'longer' if tb > ta else 'shorter'}.")
    worst = int(np.argmax(diffs))
    text.append(f"They differ by {num(float(np.mean(diffs)))} % on average, most at {moments[worst]:.2f} s ({num(diffs[worst])} %)." if max(diffs) > 0.05 else "No difference at the moments shown.")
    if kind != "none":
        head = 34
        n = max(1, round(longest / speed * fps))
        n = min(n * (a.get("times") or max(1, min(4, round(3 * fps / n)))), 1800)
        f = Film(out.path("", kind, False), 2 * fw + 12, fh + head, fps, kind)
        try:
            base = Sheet(2 * fw + 12, fh + head, "").im.crop((0, 0, 2 * fw + 12, fh + head))
            page = Sheet(480, 40, "")
            page.im = base
            from PIL import ImageDraw
            page.d = ImageDraw.Draw(base)
            page.text(8, 6, la, 16, INK, True, fw - 12)
            page.text(fw + 20, 6, lb, 16, INK, True, fw - 12)
            for m in range(n):
                t = m / fps * speed
                t = t % longest if m * speed / fps >= longest else t
                c = base.copy()
                c.paste(shown(at(A, fa, t, ta)[1], fw, fh, back), (0, head))
                c.paste(shown(at(B, fb, t, tb)[1], fw, fh, back), (fw + 12, head))
                f.add(c)
        finally:
            f.close()
        data["video"] = {"seconds": round(n / fps, 2), "speed": a.get("speed", 100)}
        text.append(f"Side by side as {kind.upper()}, {n / fps:.1f} s at {a.get('speed', 100)} % speed.")
    return {"text": "\n".join(text), "data": data, "problems": []}
