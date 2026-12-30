"""compare, difference, measure, icon_check: still pictures next to each other, and in numbers."""
from __future__ import annotations

import numpy as np
from PIL import Image

import w_facts as facts
from w_base import (BAD, Bad, DARK, DIM, GOOD, INK, LIGHT, LINE, MARK, MOST_PIXELS, PAD, PAGE_H, PAGE_W, Sheet, box_of, few_colours, fit, font,
                    grey, ground, ground_name, hex_of, lightness, listed, luminance, many, name_of, num, open_rgba, ratio, shape, short, weight, wrap)


def load_all(items: list[dict], work, problems: list[str]) -> list:
    """work(item, picture) for each; a bad file is named and left out."""
    out = []
    for it in items:
        try:
            out.append(work(it, open_rgba(it["path"])))
        except Bad as e:
            problems.append(str(e))
    return out


def label_of(it: dict) -> str:
    return it.get("label") or name_of(it["path"]).rsplit(".", 1)[0]


def cut_part(im: Image.Image, part, name: str) -> Image.Image:
    if not part:
        return im
    x, y, w, h = part
    if x >= im.width or y >= im.height or w < 1 or h < 1:
        raise Bad(f"{name}: the part {x}, {y}, {w}, {h} lies outside its {im.width} x {im.height} px.")
    return im.crop((x, y, min(im.width, x + w), min(im.height, y + h)))


# ---- compare -------------------------------------------------------------------------------------------------------------
def compare(a: dict, out) -> dict:
    problems: list[str] = []
    grounds = a.get("backgrounds") or [DARK, LIGHT]
    large, sizes = a.get("large", 320), a.get("sizes")

    def take(it, im):
        im = cut_part(im, a.get("part"), label_of(it))
        full = im.size
        if a.get("trim"):
            b = box_of(weight(im))
            im = im.crop(b) if b else im
        px = few_colours(im)
        keep = im if max(im.size) <= large else fit(im, large, large)
        return {"label": label_of(it), "ref": it.get("reference", False), "size": full, "pixel": px, "im": keep,
                "facts": facts.facts(im), "tiny": np.asarray(fit(im, 64, 64).resize((64, 64)), dtype=np.int16), "name": name_of(it["path"])}
    got = load_all(a["pictures"], take, problems)
    if not got:
        raise Bad("None of the pictures could be opened. " + " ".join(problems[:3]))
    got = [g for g in got if not g["ref"]] + [g for g in got if g["ref"]]
    own = False
    if sizes is None:
        sides = [max(g["size"]) for g in got]
        if max(sides) <= 256 and max(sides) < large:
            sizes, own = sorted(set(sides), reverse=True)[:1], True
        else:
            sizes = [76, 40] if all(0.6 < g["size"][0] / g["size"][1] < 1.7 for g in got) else []
    sizes = [s for s in sizes if s < large]
    for g in got:
        g["big"] = fit(g["im"], large, large, g["pixel"])
    row_h = max(g["big"].height for g in got)
    cell_w = max(max(g["big"].width for g in got), sum(sizes) + 14 * max(0, len(sizes) - 1), 170)
    small_h = (max(sizes) + 18) if sizes else 0
    looks = [(s, False) for s in grounds] + ([(grounds[0], True)] if a.get("grey") else [])
    block = row_h + 16 + small_h + 14
    per_row = max(1, (PAGE_W - 2 * PAD + 16) // (cell_w + 16))
    rows = [got[i:i + per_row] for i in range(0, len(got), per_row)]
    head, tall = 46, 46 + len(looks) * block + 14
    per_page = max(1, (PAGE_H - Sheet.TOP) // tall)
    pages = [rows[i:i + per_page] for i in range(0, len(rows), per_page)]
    if len(pages) > 6:
        raise Bad(f"That would be {len(pages)} pages. Give fewer pictures, or a smaller `large`.")
    title = a.get("title") or ("Compare: " + ", ".join(g["label"] for g in got[:4]) + (" ..." if len(got) > 4 else ""))
    sub = f"Large ({large} px)" + (f" and at {', '.join(str(s) for s in sizes)} px" if sizes else "") + f" on {', '.join(ground_name(s) for s in grounds)}" + (", and in grey" if a.get("grey") else "")
    for n, page in enumerate(pages):
        widest = max(len(r) for r in page)
        s = Sheet(max(2 * PAD + widest * (cell_w + 16) - 16, 620), Sheet.TOP + len(page) * tall + 4, title, sub + (f", page {n + 1} of {len(pages)}" if len(pages) > 1 else ""))
        for r, row in enumerate(page):
            y = Sheet.TOP + r * tall
            for c, g in enumerate(row):
                x = PAD + c * (cell_w + 16)
                s.text(x, y, g["label"], 17, MARK if g["ref"] else INK, True, cell_w)
                s.text(x, y + 22, f"{'reference, ' if g['ref'] else ''}{g['size'][0]} x {g['size'][1]} px", 13, DIM, width=cell_w)
                for i, (spec, gray) in enumerate(looks):
                    yy = y + head + i * block
                    h = row_h + (16 + small_h if sizes else 0)
                    behind = ground(spec, cell_w, h)
                    s.im.paste(grey(behind) if gray else behind, (x, yy))
                    s.put(grey(g["big"]) if gray else g["big"], x, yy, cell_w, row_h)
                    xx = x + (cell_w - sum(sizes) - 14 * max(0, len(sizes) - 1)) // 2
                    for z in sizes:
                        t = fit(g["im"], z, z, g["pixel"], grow=g["pixel"])
                        s.put(grey(t) if gray else t, xx, yy + row_h + 10, z, small_h - 8)
                        xx += z + 14
                    s.frame(x, yy, cell_w, h, MARK if g["ref"] else LINE)
        out.page(s.done(), f"-p{n + 1}" if len(pages) > 1 else "")
    text, first = [f"{many(len(got), 'picture')} side by side" + (f" on {len(pages)} pages" if len(pages) > 1 else "") + f": {sub[0].lower() + sub[1:]}."], got[0]
    if own:
        text[0] += " The small one is its own size."
    lines, data = [], []
    for g in got:
        d = {"label": g["label"], "reference": g["ref"], **g["facts"]}
        words = f"- {g['label']}{' (reference)' if g['ref'] else ''}: {facts.line_of(g['facts'])}"
        if g is not first:
            d["unlike_first"] = round(float(np.abs(g["tiny"] - first["tiny"]).mean()) / 2.55, 1)
            words += f"; {num(d['unlike_first'])} % unlike {first['label']}"
        lines.append(words + ".")
        data.append(d)
    return {"text": "\n".join(text + listed(lines, a.get("detail", False))), "data": {"pictures": data}, "problems": problems}


# ---- difference ----------------------------------------------------------------------------------------------------------
def areas_of(hit: np.ndarray, reach=1) -> list[tuple[int, int, int, int]]:
    """Boxes (left, top, right, bottom, in cells) round cells that touch, with `reach` empty cells bridged."""
    todo = {(int(y), int(x)) for y, x in zip(*np.nonzero(hit))}
    out = []
    while todo:
        y, x = todo.pop()
        x0 = x1 = x
        y0 = y1 = y
        line = [(y, x)]
        while line:
            y, x = line.pop()
            x0, x1, y0, y1 = min(x0, x), max(x1, x), min(y0, y), max(y1, y)
            for dy in range(-reach - 1, reach + 2):
                for dx in range(-reach - 1, reach + 2):
                    if (y + dy, x + dx) in todo:
                        todo.discard((y + dy, x + dx))
                        line.append((y + dy, x + dx))
        out.append((x0, y0, x1 + 1, y1 + 1))
    return out


def place(x, y, w, h, W, H) -> str:
    cx, cy = (x + w / 2) / W, (y + h / 2) / H
    v, u = ("top" if cy < 0.34 else "bottom" if cy > 0.66 else ""), ("left" if cx < 0.34 else "right" if cx > 0.66 else "")
    return f"{v} {u}".strip() or "middle"


def difference(a: dict, out) -> dict:
    b, n = open_rgba(a["before"]), open_rgba(a["after"])
    lb, ln = a.get("before_label") or "Before", a.get("after_label") or "After"
    notes = []
    if b.size != n.size:
        if a.get("scale"):
            notes.append(f"The sizes differ ({b.width} x {b.height} and {n.width} x {n.height} px); the older one was scaled to the new size, so every edge may count as changed a little.")
            b = b.resize(n.size, Image.LANCZOS)
        else:
            notes.append(f"The sizes differ: {b.width} x {b.height} px before, {n.width} x {n.height} px after. Compared from the top left corner; what only one of them has counts as changed.")
    W, H = max(b.width, n.width), max(b.height, n.height)
    if W * H > MOST_PIXELS:
        raise Bad(f"Together they span {W} x {H} px, which is too large. Cut out the part you mean.")
    if b.size != (W, H):
        b = b.crop((0, 0, W, H))
    if n.size != (W, H):
        n = n.crop((0, 0, W, H))
    tol = a.get("tolerance", 6)
    A, B = np.asarray(b), np.asarray(n)
    diff = np.empty((H, W), dtype=np.uint8)
    for y in range(0, H, 512):  # in strips, so two large pictures fit in memory
        p, q = A[y:y + 512].astype(np.int32), B[y:y + 512].astype(np.int32)
        d = np.abs(p[..., :3] * p[..., 3:] - q[..., :3] * q[..., 3:]).max(axis=2) // 255
        diff[y:y + 512] = np.maximum(d, np.abs(p[..., 3] - q[..., 3])).clip(0, 255)
    hit = diff > tol
    total = int(hit.sum())
    share = 100 * total / (W * H)
    if not total:
        most = int(diff.max())
        text = f"No difference{'' if most == 0 else f' above {tol} of 255 (the largest is {most})'}: {name_of(a['before'])} and {name_of(a['after'])}, {W} x {H} px."
        return {"text": "\n".join([text, *notes]), "data": {"changed_pixels": 0, "changed_share": 0, "largest": most, "areas": []}, "problems": []}
    cell = max(2, round(max(W, H) / 160))
    hh, ww = -(-H // cell), -(-W // cell)
    pad = np.zeros((hh * cell, ww * cell), dtype=bool)
    pad[:H, :W] = hit
    cells = pad.reshape(hh, cell, ww, cell).any(axis=(1, 3))
    rows = []
    for x0, y0, x1, y1 in areas_of(cells):
        X, Y, X1, Y1 = x0 * cell, y0 * cell, min(W, x1 * cell), min(H, y1 * cell)
        m = hit[Y:Y1, X:X1]
        ys, xs = np.flatnonzero(m.any(axis=1)), np.flatnonzero(m.any(axis=0))
        X, X1, Y, Y1 = X + int(xs[0]), X + int(xs[-1]) + 1, Y + int(ys[0]), Y + int(ys[-1]) + 1
        m = hit[Y:Y1, X:X1]
        thin = max(1, int((m.size / 400_000) ** 0.5))  # for the mean colour, a sample of a large area is enough
        thin = thin if m[::thin, ::thin].any() else 1
        p, q = A[Y:Y1:thin, X:X1:thin][m[::thin, ::thin]], B[Y:Y1:thin, X:X1:thin][m[::thin, ::thin]]
        pa, qa = float(p[:, 3].mean()), float(q[:, 3].mean())

        def mean(v):
            t = v[:, 3].sum()
            return hex_of((v[:, :3] * (v[:, 3:] / 255.0)).sum(axis=0) / (t / 255.0)) if t else "nothing"
        what = "new here" if pa < 25 <= qa else "gone" if qa < 25 <= pa else f"{mean(p)} to {mean(q)}"
        rows.append({"x": X, "y": Y, "w": X1 - X, "h": Y1 - Y, "pixels": int(m.sum()), "largest": int(diff[Y:Y1, X:X1].max()), "change": what,
                     "where": place(X, Y, X1 - X, Y1 - Y, W, H)})
    rows.sort(key=lambda r: -r["pixels"])
    # the picture
    wide = W / H > 1.6
    box_w, box_h = (1200, 520) if wide else (560, 900)
    spec = a.get("background") or DARK
    k = min(box_w / W, box_h / H)
    pixel = k >= 2 and max(W, H) <= 256
    k = float(int(k)) if pixel else min(k, 4)
    w, h = max(1, round(W * k)), max(1, round(H * k))
    faint = grey(fit(n, w, h, pixel))
    marked = ground("#000000", w, h)
    faint.putalpha(faint.getchannel("A").point(lambda v: v * 45 // 100))
    marked.alpha_composite(faint)
    heat = Image.fromarray(hit.view(np.uint8) * 255).resize((w, h), Image.NEAREST if pixel else Image.BOX if k < 1 else Image.BILINEAR)
    red = Image.new("RGBA", (w, h), (255, 70, 50, 0))
    red.putalpha(heat.point(lambda v: min(255, v * 3)))
    marked.alpha_composite(red)
    views = [(lb, fit(b, w, h, pixel)), (ln, fit(n, w, h, pixel)), ("Changed", marked)]
    gap = 18
    sw = 2 * PAD + (w if wide else 3 * w + 2 * gap)
    sh = Sheet.TOP + (3 * (h + 44) if wide else h + 44)
    s = Sheet(max(sw, 760), sh, a.get("title") or f"{lb} and {ln}", f"{num(share, 2)} % of the pixels changed, in {many(len(rows), 'area')}")
    for i, (t, im) in enumerate(views):
        x, y = (PAD, Sheet.TOP + i * (h + 44)) if wide else (PAD + i * (w + gap), Sheet.TOP)
        s.text(x, y, t, 16, INK, True, w)
        s.put(im, x, y + 26, w, h, spec if i < 2 else None)
        s.frame(x, y + 26, w, h)
        if i:
            for j, r in enumerate(rows[:20]):
                X, Y = x + round(r["x"] * k) - 3, y + 26 + round(r["y"] * k) - 3
                X1, Y1 = x + round((r["x"] + r["w"]) * k) + 2, y + 26 + round((r["y"] + r["h"]) * k) + 2
                X, Y, X1, Y1 = max(X, x), max(Y, y + 26), min(X1, x + w - 1), min(Y1, y + 25 + h)
                s.d.rectangle((X, Y, max(X, X1), max(Y, Y1)), outline=MARK, width=2)
                if i == 2:
                    ty = Y - 21 if Y - 21 >= y + 26 else min(Y1 + 2, y + 26 + h - 20)
                    n_w = int(font(14, True).getlength(str(j + 1))) + 10
                    tx = min(X, x + w - n_w)
                    s.d.rectangle((tx, ty, tx + n_w, ty + 19), fill=MARK)
                    s.text(tx + 5, ty, str(j + 1), 14, "#000000", True)
    out.page(s.done())
    lines = [f"{i + 1}. {r['where']}, at {r['x']}, {r['y']}, {r['w']} x {r['h']} px, {r['pixels']:,} px: {r['change']}" for i, r in enumerate(rows[:200])]
    text = [f"{num(share, 2)} % of the pixels changed ({total:,} of {W * H:,}) in {many(len(rows), 'area')}, largest first:", *notes, *listed(lines, a.get("detail", False), 12)]
    return {"text": "\n".join(text), "data": {"changed_pixels": total, "changed_share": round(share, 3), "size": [W, H], "areas": rows[:200], "area_count": len(rows)}, "problems": []}


# ---- measure -------------------------------------------------------------------------------------------------------------
def ink(im: Image.Image) -> dict:
    """Text or a mark in a box: its contrast with the ground, and the height of its lines."""
    a = np.asarray(im)
    y = luminance(a[..., :3])
    edge = np.concatenate([y[0], y[-1], y[:, 0], y[:, -1]])
    back = float(np.median(edge))
    r = ratio(y, back)
    m = r > max(1.25, float(np.quantile(r, 0.995)) ** 0.5)
    out = {"contrast": 1.0, "line_height": 0}
    if m.sum() < 4:
        return out
    out["contrast"] = round(float(np.quantile(r[m], 0.75)), 1)
    rows = m.any(axis=1)
    runs, start = [], None
    for i, v in enumerate([*rows, False]):
        if v and start is None:
            start = i
        elif not v and start is not None:
            runs.append(i - start)
            start = None
    out["line_height"] = int(np.median([x for x in runs if x > 2] or runs))
    return out


def measure(a: dict, out) -> dict:
    problems, data, lines = [], [], []
    grounds = tuple(a.get("backgrounds") or (LIGHT, DARK))
    boxes = a.get("boxes") or []

    def one(it, im):
        f = {"label": label_of(it), "path": it["path"], **facts.facts(im, grounds)}
        said = [x for x in facts.faults(f) if not x.startswith("it has no")]
        rows = []
        if boxes:
            full = ground("#ffffff", *im.size)
            full.alpha_composite(im)
            for b in boxes:
                x, y, w, h = b["x"], b["y"], b["w"], b["h"]
                r = {"name": b["name"]}
                over = [s for s, v in (("left", x < 0), ("top", y < 0), ("right", x + w > im.width), ("bottom", y + h > im.height)) if v]
                if over:
                    r["outside"] = over
                    said.append(f"“{b['name']}” goes past the picture's {', '.join(over)} border")
                c = full.crop((max(0, x), max(0, y), min(im.width, x + w), min(im.height, y + h))) if x < im.width and y < im.height else None
                if c and min(c.size) > 2:
                    r.update(ink(c))
                    if r["contrast"] < 4.5:
                        said.append(f"“{b['name']}” has a contrast of {num(r['contrast'])} to 1 (4.5 is the least for small text, 3 for large)")
                    if 0 < r["line_height"] < 9:
                        said.append(f"“{b['name']}” is only {r['line_height']} px tall")
                rows.append(r)
            f["boxes"] = rows
        f["problems"] = said
        data.append(f)
        lines.append(f"- {f['label']}: {facts.line_of(f)}."
                     + (" Main colours: " + ", ".join(f"{c['colour']} {num(c['share'])} %" for c in f["main_colours"][:5]) + "." if f.get("main_colours") else "")
                     + "".join(f"\n  {r['name']}: contrast {num(r.get('contrast', 0))} to 1, {r.get('line_height', 0)} px tall" for r in rows)
                     + (" Problems: " + "; ".join(said) + "." if said else ""))
    load_all(a["pictures"], one, problems)
    if not data:
        raise Bad("None of the pictures could be opened. " + " ".join(problems[:3]))
    laps = []
    for i, p in enumerate(boxes):
        for q in boxes[i + 1:]:
            w = min(p["x"] + p["w"], q["x"] + q["w"]) - max(p["x"], q["x"])
            h = min(p["y"] + p["h"], q["y"] + q["h"]) - max(p["y"], q["y"])
            if w > 0 and h > 0:
                inner = w * h == min(p["w"] * p["h"], q["w"] * q["h"])
                laps.append({"a": p["name"], "b": q["name"], "w": w, "h": h, "inside": inner})
    told = [f"“{x['a']}” and “{x['b']}” overlap by {x['w']} x {x['h']} px." for x in laps if not x["inside"]]
    return {"text": "\n".join([*told, *listed(lines, a.get("detail", False))]), "data": {"pictures": data, "overlaps": laps}, "problems": problems}


# ---- icon_check ----------------------------------------------------------------------------------------------------------
def icon_check(a: dict, out) -> dict:
    problems: list[str] = []
    sizes = sorted(a.get("sizes") or [76, 40, 26], reverse=True)
    light, dark = ((a.get("backgrounds") or [LIGHT, DARK]) * 2)[:2]
    grounds = (light, dark) if all("/" not in g and "\\" not in g and g != "checker" for g in (light, dark)) else (LIGHT, DARK)
    big = a.get("large", 150)
    rules = a.get("rules") or {}

    def take(it, im):
        f = facts.facts(im, grounds)
        return {"label": label_of(it), "im": fit(im, 256, 256, grow=False), "pixel": few_colours(im), "facts": f, "name": name_of(it["path"]),
                "broken": facts.against_rules(f, im, rules)}
    icons = load_all(a["icons"], take, problems)
    if not icons:
        raise Bad("None of the icons could be opened. " + " ".join(problems[:3]))
    refs = load_all(a.get("references") or [], take, problems)
    odd = facts.outliers([i["facts"] for i in icons])
    for n, i in enumerate(icons):
        i["wrong"], i["odd"] = facts.faults(i["facts"]), odd.get(n, [])
    per_page, page = a.get("per_page", 8), a.get("page", 1)
    pages = -(-len(icons) // per_page)
    if page > pages:
        raise Bad(f"There are only {pages} pages.")
    small_w = sum(sizes) + 14 * (len(sizes) + 1)
    small_h = max(sizes) + 20
    half = max(small_h, (big + 20) // 2)
    row_h = 2 * half + 22
    cols = [("Large", big + 20), ("At " + ", ".join(map(str, sizes)) + " px, light over dark", small_w), ("Grey", big + 20), ("Shape", big + 20)]
    x_text = PAD + sum(w + 14 for _, w in cols) + 6
    text_w = 520
    drawn = 0

    def row(s, y, g, ref):
        x = PAD
        h = 2 * half
        for i, (_, w) in enumerate(cols):
            if i == 1:
                for j, spec in enumerate((light, dark)):
                    s.im.paste(ground(spec, w, half), (x, y + j * half))
                    xx = x + 14
                    for z in sizes:
                        s.put(fit(g["im"], z, z, g["pixel"]), xx, y + j * half, z, half)
                        xx += z + 14
            else:
                v = fit(g["im"], big, big, g["pixel"])
                s.put(v if i == 0 else grey(v) if i == 2 else shape(v), x, y, w, h, "#ffffff" if i == 3 else dark)
            s.frame(x, y, w, h, MARK if ref else LINE)
            x += w + 14
        f = g["facts"]
        s.text(x_text, y - 2, g["label"], 18, MARK if ref else INK, True, text_w)
        rows = [("reference", MARK)] if ref else []
        if not f.get("empty"):
            e = f["edge"]
            rows += [(f"{f['width']} x {f['height']} px, empty edge {num(e['left'])} / {num(e['top'])} / {num(e['right'])} / {num(e['bottom'])} % (l/t/r/b)", DIM),
                     (f"drawn {num(f['coverage'])} %, lightness {f['lightness']}, {many(f['colours'], 'colour')}, " + (f"light from the {facts.side_name(f['light_from'])}" if f["light_from"] is not None else "evenly lit"), DIM),
                     (f"parts {num(f['line'])} %, outline {num(f['outline'])} % thick, contrast " + ", ".join(f"{num(c)} on {k}" for k, c in f["contrast"].items()), DIM)]
        if not ref:
            told = [(t, BAD) for t in g["wrong"] + g["broken"]] + [(t, MARK) for t in g["odd"]]
            rows += told or [("fits the set" if len(icons) >= 4 else "no fault found", GOOD)]
        yy, room = y + 24, y + h
        for t, colour in rows:
            for part in wrap(t[0].upper() + t[1:], font(14), text_w, 2):
                if yy + 18 > room:
                    break
                s.text(x_text, yy, part, 14, colour)
                yy += 19
    for n in range(page - 1, min(pages, page - 1 + a.get("pages", 3))):
        mine = icons[n * per_page:(n + 1) * per_page]
        h = Sheet.TOP + 26 + (len(refs[:3]) + len(mine)) * row_h + 6
        s = Sheet(x_text + text_w + PAD, h, a.get("title") or "Icon check", f"{many(len(icons), 'icon')}" + (f", page {n + 1} of {pages}" if pages > 1 else "")
                  + (f", {many(len(refs[:3]), 'reference')} on top" if refs else ""))
        x = PAD
        for t, w in cols:
            s.text(x, Sheet.TOP, t, 14, DIM, width=w)
            x += w + 14
        y = Sheet.TOP + 26
        for g, ref in [(r, True) for r in refs[:3]] + [(i, False) for i in mine]:
            row(s, y, g, ref)
            y += row_h
        out.page(s.done(), f"-p{n + 1}" if pages > 1 else "")
        drawn += 1
    bad = [i for i in icons if i["wrong"] or i["broken"]]
    off = [i for i in icons if i["odd"]]
    text = [f"{many(len(icons), 'icon')} checked: {len(bad)} with a fault, {len(off)} unlike the rest of the set, {sum(1 for i in icons if not (i['wrong'] or i['broken'] or i['odd']))} fine."]
    if len(icons) < 4:
        text.append("Fewer than four icons, so there is no set to compare them with.")
    if pages > drawn:
        text.append(f"Pages {page} to {page - 1 + drawn} of {pages} are drawn; ask for the rest with `page`. The numbers cover all icons.")
    lines = []
    for i in icons:
        why = [*i["wrong"], *i["broken"], *i["odd"]]
        if why:
            lines.append(f"- {i['label']}: " + "; ".join(why) + ".")
    ok = [i["facts"] for i in icons if not i["facts"].get("empty")]
    middle = {}
    if ok:
        middle = {k: round(float(np.median([get(f) for f in ok])), 1) for k, get, *_ in facts.SET}
        text.append(f"The middle of the set: fills {num(middle['fills'])} %, drawn {num(middle['coverage'])} %, lightness {num(middle['lightness'])}, {num(middle['colours'])} colours, "
                    f"parts {num(middle['line'])} % and outline {num(middle['outline'])} % thick.")
    for r in refs[:3]:
        text.append(f"Reference {r['label']}: {facts.line_of(r['facts'])}.")
    data = {"icons": [{"label": i["label"], **i["facts"], "faults": i["wrong"], "breaks_rules": i["broken"], "unlike_the_set": i["odd"]} for i in icons],
            "references": [{"label": r["label"], **r["facts"]} for r in refs], "middle": middle, "pages": pages}
    return {"text": "\n".join(text + listed(lines, a.get("detail", False))), "data": data, "problems": problems}


__all__ = ["compare", "difference", "measure", "icon_check", "short", "lightness"]
