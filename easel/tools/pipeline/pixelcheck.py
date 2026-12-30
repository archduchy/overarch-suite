"""pixelcheck: validate pixel-art frames, export them, read the exports back, make review sheets.

Character-independent, extracted from a working pipeline (examples/animate.py and
examples/attack.py print the same checks on every render).

Validators (per frame and across frames):
- hard alpha (only 0 and 255), palette-only colours, colour count
- nothing touching the canvas edge
- lone pixels, 1 px holes, enclosed gaps, number of separate pieces
- a static region (planted feet) unchanged across frames
- per-tick changed pixels, isolated changed pixels, loop seam, identical neighbours, pops
- per-part centroid steps (largest jump) when you pass an ids map per frame
- first frame == last frame (loops and one-shots that must return to rest)

Exports (whole-number nearest-neighbour scales only):
- GIF with an exact palette (index per colour, one transparent index, disposal 2)
- lossless animated WebP (the large one is the one to zoom into)
- sprite sheet PNG + JSON (frame size, columns, durations, palette, sprite offset)
- PNG frames at 1x
and verify_export() reads each file back and compares it with the 1x frames zoomed.

Review sheets: contact sheet, onion skins (previous frame in faded red), strips of chosen
ticks; all on a grey background at whole-number zoom.

Requirements: Python 3.10+, Pillow, numpy.

Command line:
    python pixelcheck.py check  FRAMES_DIR [--loop] [--palette pal.json] [--static x0 y0 x1 y1]
    python pixelcheck.py export FRAMES_DIR OUT_DIR --name idle --ms 40 [--scales 1 4 8]
    python pixelcheck.py verify OUT_DIR --name idle --frames FRAMES_DIR
    python pixelcheck.py sheets FRAMES_DIR OUT_DIR
FRAMES_DIR holds 1x RGBA PNG frames, sorted by name.
"""
from __future__ import annotations

import argparse
import json
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageSequence

GREY = np.array([96, 110, 128], np.uint8)


# ---------------------------------------------------------------- basics
def pack(img: np.ndarray) -> np.ndarray:
    return np.ascontiguousarray(img).view(np.uint32)[..., 0]


def n8(op: np.ndarray) -> np.ndarray:
    acc = np.zeros(op.shape, np.int16)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy or dx:
                acc += np.roll(np.roll(op, dy, 0), dx, 1)
    return acc


def holes1(op: np.ndarray) -> np.ndarray:
    return ~op & np.roll(op, 1, 0) & np.roll(op, -1, 0) & np.roll(op, 1, 1) & np.roll(op, -1, 1)


def zoom(f: np.ndarray, k: int) -> np.ndarray:
    """Whole-number nearest-neighbour upscale. The only scaling pixel art should get."""
    assert int(k) == k and k >= 1, "pixel art scales by whole numbers only"
    return np.repeat(np.repeat(f, int(k), 0), int(k), 1)


def load_frames(folder) -> list[np.ndarray]:
    paths = sorted(Path(folder).glob("*.png"))
    return [np.asarray(Image.open(p).convert("RGBA")).copy() for p in paths]


def palette_keys(pal) -> np.ndarray:
    pal = np.asarray(pal, np.uint8).reshape(-1, 3)
    p4 = np.concatenate([pal, np.full((len(pal), 1), 255, np.uint8)], 1)
    return np.unique(pack(p4[None]).ravel())


def frames_palette(frames) -> np.ndarray:
    """All opaque colours used by the frames (K, 3)."""
    keys = np.unique(np.concatenate([pack(f)[f[..., 3] > 0] for f in frames]))
    rgba = np.ascontiguousarray(keys.astype(np.uint32)).view(np.uint8).reshape(-1, 4)
    return rgba[:, :3].copy()


def _components(m: np.ndarray, conn8=True):
    lab = np.zeros(m.shape, np.int32)
    sizes = [0]
    nbrs = [(dy, dx) for dy in (-1, 0, 1) for dx in (-1, 0, 1) if (dy or dx) and (conn8 or not (dy and dx))]
    for y0, x0 in zip(*np.where(m)):
        if lab[y0, x0]:
            continue
        j = len(sizes)
        lab[y0, x0] = j
        q, cnt = deque([(y0, x0)]), 0
        while q:
            y, x = q.popleft()
            cnt += 1
            for dy, dx in nbrs:
                yy, xx = y + dy, x + dx
                if 0 <= yy < m.shape[0] and 0 <= xx < m.shape[1] and m[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = j
                    q.append((yy, xx))
        sizes.append(cnt)
    return lab, np.array(sizes)


# ---------------------------------------------------------------- per-frame checks
def enclosed_gaps(f: np.ndarray, max_size: int = 16):
    """Transparent 4-connected regions that do not reach the border of the figure's box: holes
    inside the figure (a gap between arm and body that was not in the art, a torn feather).
    Returns sizes of those up to max_size (bigger ones are usually real negative space)."""
    op = f[..., 3] > 0
    if not op.any():
        return []
    ys, xs = np.where(op)
    y0, y1, x0, x1 = max(0, ys.min() - 1), ys.max() + 2, max(0, xs.min() - 1), xs.max() + 2
    sub = ~op[y0:y1, x0:x1]
    lab, sz = _components(sub, conn8=False)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])).tolist())
    return [int(sz[j]) for j in range(1, len(sz)) if j not in border and sz[j] <= max_size]


def frame_report(f: np.ndarray, pal_keys=None, min_piece: int = 1) -> dict:
    """Numbers for one RGBA frame. pal_keys from palette_keys(); None skips the palette test."""
    op = f[..., 3] > 0
    alpha_vals = set(np.unique(f[..., 3]).tolist())
    keys = np.unique(pack(f)[op])
    off = int((~np.isin(keys, pal_keys)).sum()) if pal_keys is not None else 0
    edge = int(op[0].sum() + op[-1].sum() + op[:, 0].sum() + op[:, -1].sum())
    _, sz = _components(op)
    return {
        "hard_alpha": alpha_vals <= {0, 255},
        "partial_alpha_px": int(((f[..., 3] != 0) & (f[..., 3] != 255)).sum()),
        "colours": int(len(keys)),
        "off_palette_colours": off,
        "edge_px": edge,
        "lone_px": int((op & (n8(op) == 0)).sum()),
        "holes_1px": int(holes1(op).sum()),
        "enclosed_gaps": enclosed_gaps(f),
        "pieces": int((sz[1:] >= min_piece).sum()),
    }


# ---------------------------------------------------------------- across frames
def static_region_changes(frames, mask: np.ndarray, ref: int = 0) -> list[int]:
    """Pixels inside mask (e.g. boxes round planted boots) that differ from frame `ref`, per frame.
    Should be 0 everywhere unless you planned the change (a heel lift)."""
    return [int(((f != frames[ref]).any(-1) & mask).sum()) for f in frames]


def box_mask(shape, boxes) -> np.ndarray:
    m = np.zeros(shape[:2], bool)
    for x0, y0, x1, y1 in boxes:
        m[y0:y1 + 1, x0:x1 + 1] = True
    return m


def motion_report(frames, loop: bool = True, pop_ratio: float = 3.0) -> dict:
    """How much changes from tick to tick (the closest thing to 'watching' it numerically).
    changed[k] = pixels that differ from frame k-1 (changed[0] = loop seam if loop).
    isolated[k] = changed pixels with no changed neighbour (shimmer; should be near 0 unless
    you dither on purpose). pops = ticks whose change is > pop_ratio x the median of the 4
    neighbouring ticks (a jump in an otherwise smooth run)."""
    n = len(frames)
    ks = range(n) if loop else range(1, n)
    changed, iso = {}, {}
    for k in ks:
        c = (frames[k] != frames[k - 1]).any(-1)
        changed[k] = int(c.sum())
        iso[k] = int((c & (n8(c) == 0)).sum())
    vals = [changed[k] for k in ks]
    med = int(np.median(vals)) if vals else 0
    pops = []
    for k in ks:
        nb = [changed[j % n] for j in (k - 2, k - 1, k + 1, k + 2) if (j % n) in changed and j % n != k]
        if nb and changed[k] > pop_ratio * max(1.0, float(np.median(nb))) and changed[k] > 50:
            pops.append((k, changed[k]))
    return {
        "changed": [changed[k] for k in ks],
        "isolated": [iso[k] for k in ks],
        "median_step": med,
        "max_step": max(vals) if vals else 0,
        "seam": changed.get(0) if loop else None,
        "identical_neighbours": sum(v == 0 for v in vals),
        "isolated_share": round(sum(iso.values()) / max(1, sum(vals)), 4),
        "pops": pops,
        "first_equals_last": bool(np.array_equal(frames[0], frames[-1])),
    }


def part_steps(ids_list, parts: dict[str, int], shake=None, big: float = 6.0, ratio: float = 3.0):
    """Centroid step per part per tick from per-frame ids maps (which layer drew each pixel).
    parts: name -> id. shake: optional list of (dx, dy) camera shake per tick to undo first.
    Returns ({part: [steps]}, [(part, tick, step)] pops: steps > big px and > ratio x the local
    median). Outside the strike frames no part should step more than about 10-15 px a tick."""
    steps, pops = {}, []
    for name, pid in parts.items():
        cs = []
        for k, ids in enumerate(ids_list):
            ys, xs = np.where(ids == pid)
            if shake is not None:
                xs, ys = xs - shake[k][0], ys - shake[k][1]
            cs.append((xs.mean(), ys.mean()) if len(xs) else (np.nan, np.nan))
        cs = np.array(cs)
        st = np.hypot(*np.diff(cs, axis=0).T)
        steps[name] = [None if np.isnan(s) else round(float(s), 1) for s in st]
        for k in range(len(st)):
            loc = [st[j] for j in range(max(0, k - 3), min(len(st), k + 4)) if j != k and not np.isnan(st[j])]
            if not np.isnan(st[k]) and st[k] > big and loc and st[k] > ratio * max(0.5, float(np.median(loc))):
                pops.append((name, k + 1, round(float(st[k]), 1)))
    return steps, pops


# ---------------------------------------------------------------- export
def save_gif(frames, path, durations, pal=None):
    """GIF with an exact palette: every colour gets its own index, transparency is one extra
    index, disposal 2 (clear) so moving parts leave no trails. Fails if > 255 colours."""
    pal = frames_palette(frames) if pal is None else np.asarray(pal, np.uint8).reshape(-1, 3)
    assert len(pal) <= 255, f"{len(pal)} colours: a GIF holds 255 + transparency"
    index = {(int(r) << 16) | (int(g) << 8) | int(b): k for k, (r, g, b) in enumerate(pal.tolist())}
    tr = len(pal)
    flat = pal.ravel().tolist() + [0, 255, 0]
    ims = []
    for f in frames:
        key = (f[..., 0].astype(np.int64) << 16) | (f[..., 1].astype(np.int64) << 8) | f[..., 2]
        idx = np.full(key.shape, tr, np.uint8)
        op = f[..., 3] > 0
        u, inv = np.unique(key[op], return_inverse=True)
        idx[op] = np.array([index[int(v)] for v in u], np.uint8)[inv]
        im = Image.fromarray(idx, "P")
        im.putpalette(flat)
        ims.append(im)
    ims[0].save(path, save_all=True, append_images=ims[1:], duration=list(durations), loop=0,
                disposal=2, transparency=tr, optimize=False)


def save_webp(frames, path, durations, k=1):
    """Lossless animated WebP at whole-number scale k (streamed: big scales use a lot of memory)."""
    def write(**more):
        rest = (Image.fromarray(zoom(f, k)) for f in frames[1:])
        Image.fromarray(zoom(frames[0], k)).save(path, save_all=True, append_images=rest, duration=list(durations),
                                                 loop=0, lossless=True, quality=100, method=4, **more)

    write()
    # libwebp can leave out the file's see-through mark when, after the first frame, only fully opaque parts change
    # (sprites zoomed k times that move by whole pixels): the animation then shows on black. Every frame whole keeps it.
    with Image.open(path) as im:
        lost = im.mode != "RGBA" and any((f[..., 3] < 255).any() for f in frames)
    if lost:
        write(kmin=0, kmax=1)


def save_sheet(frames, png_path, json_path, durations, cols=8, pal=None, extra=None):
    """1x sprite sheet + JSON (frame size, columns, count, per-frame durations, palette)."""
    h, w = frames[0].shape[:2]
    rows = -(-len(frames) // cols)
    sheet = np.zeros((h * rows, w * cols, 4), np.uint8)
    for k, f in enumerate(frames):
        sheet[(k // cols) * h:(k // cols + 1) * h, (k % cols) * w:(k % cols + 1) * w] = f
    Image.fromarray(sheet).save(png_path)
    meta = {"frame_w": w, "frame_h": h, "columns": cols, "frames": len(frames), "scale": 1,
            "duration_ms": list(durations), "total_ms": int(sum(durations)),
            "palette": (frames_palette(frames) if pal is None else np.asarray(pal)).tolist()}
    meta.update(extra or {})
    Path(json_path).write_text(json.dumps(meta, indent=1))


def save_frames(frames, folder, stem="frame"):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    for k, f in enumerate(frames):
        Image.fromarray(f).save(folder / f"{stem}_{k:02d}.png")


def export_all(frames, out_dir, name, durations, scales=(1, 4, 8), pal=None, cols=8, extra=None):
    """The standard set: name_1x.gif, name.gif (4x), name_8x.webp (lossless, for zooming),
    name.webp (4x), name_sheet.png/.json, frames/name_NN.png. Returns the written paths."""
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    written = []
    for k in scales:
        if k == 1:
            save_gif(frames, out / f"{name}_1x.gif", durations, pal)
            written.append(out / f"{name}_1x.gif")
        elif k <= 4:
            save_gif([zoom(f, k) for f in frames], out / f"{name}.gif", durations, pal)
            save_webp(frames, out / f"{name}.webp", durations, k)
            written += [out / f"{name}.gif", out / f"{name}.webp"]
        else:
            save_webp(frames, out / f"{name}_{k}x.webp", durations, k)
            written.append(out / f"{name}_{k}x.webp")
    save_sheet(frames, out / f"{name}_sheet.png", out / f"{name}_sheet.json", durations, cols, pal, extra)
    save_frames(frames, out / "frames", name)
    return written + [out / f"{name}_sheet.png", out / f"{name}_sheet.json"]


def verify_export(path, frames, k, pal_keys=None, durations=None) -> dict:
    """Read an exported animation back. Every frame must be the 1x frame zoomed k times
    (nearest), alpha 0/255, palette-only. Encoders may merge identical neighbours; that is
    accepted, and their times then add up. Durations are compared when given (GIF stores 10 ms steps)."""
    with Image.open(path) as im:
        n = getattr(im, "n_frames", 1)
        merged = [frames[0]] + [frames[j] for j in range(1, len(frames)) if not np.array_equal(frames[j], frames[j - 1])]
        ref = frames if n == len(frames) else merged
        bad_col = bad_px = 0
        durs = []
        colours = set()
        for fr, e in zip(ImageSequence.Iterator(im), ref):
            g = np.asarray(fr.convert("RGBA")).copy()
            durs.append(fr.info.get("duration"))     # a WebP's first frame knows it only once it is read
            g[g[..., 3] == 0] = 0
            op = g[..., 3] > 0
            ks = np.unique(pack(g)[op])
            colours |= set(ks.tolist())
            if pal_keys is not None:
                bad_col += int((~np.isin(ks, pal_keys)).sum())
            z = zoom(e, k).copy()
            z[z[..., 3] == 0] = 0
            bad_px += int((g != z).any(-1).sum()) + int(((g[..., 3] != 0) & (g[..., 3] != 255)).sum())
        out = {"file": Path(path).name, "frames": n, "expected": len(frames), "size": im.size,
               "colours": len(colours), "off_palette": bad_col, "px_differ": bad_px,
               "durations_ms": durs, "ok": n in (len(frames), len(merged)) and bad_col == 0 and bad_px == 0}
    if durations is not None and n > 1:              # a single picture has no time
        want = list(durations)
        if n != len(frames):
            want = []
            for j, d in enumerate(durations):
                if j and np.array_equal(frames[j], frames[j - 1]):
                    want[-1] += d
                else:
                    want.append(d)
        out["durations_ok"] = len(want) == n and all(d is not None and abs(d - e) <= 10 for d, e in zip(durs, want))
        out["ok"] = out["ok"] and out["durations_ok"]
    return out


# ---------------------------------------------------------------- review sheets
def on_grey(f, k=1):
    out = np.where(f[..., 3:4] > 0, f[..., :3], GREY)
    return zoom(out.astype(np.uint8), k)


def contact_sheet(frames, cols=8, k=1, label_gap=2):
    tiles = [on_grey(f, k) for f in frames]
    th, tw = tiles[0].shape[:2]
    rows = -(-len(tiles) // cols)
    cs = np.full((rows * (th + label_gap), cols * (tw + label_gap), 3), 40, np.uint8)
    for j, t in enumerate(tiles):
        r, c = divmod(j, cols)
        cs[r * (th + label_gap):r * (th + label_gap) + th, c * (tw + label_gap):c * (tw + label_gap) + tw] = t
    return cs


def onion(frames, ticks, k=2):
    """Each tick drawn over the previous one in faded red: jumps and pops stand out."""
    out = []
    for t in ticks:
        a, b = frames[t - 1], frames[t]
        img = np.zeros(b.shape[:2] + (3,), np.uint8) + GREY
        pa, pb = a[..., 3] > 0, b[..., 3] > 0
        img[pa] = (0.45 * a[pa][:, :3] + 0.55 * np.array([200, 60, 60])).astype(np.uint8)
        img[pb] = b[pb][:, :3]
        out.append(zoom(img, k))
    return out


def strip(frames, ticks, box=None, k=3):
    """Ticks side by side, cropped to box (x0, y0, x1, y1), on grey, white separators."""
    tiles = []
    for t in ticks:
        f = frames[t] if box is None else frames[t][box[1]:box[3], box[0]:box[2]]
        tiles += [on_grey(f, k), np.full((f.shape[0] * k, 4, 3), 255, np.uint8)]
    return np.concatenate(tiles[:-1], 1)


# ---------------------------------------------------------------- command line
def _main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check"); c.add_argument("frames"); c.add_argument("--loop", action="store_true")
    c.add_argument("--palette", default=""); c.add_argument("--static", type=int, nargs=4, action="append")
    e = sub.add_parser("export"); e.add_argument("frames"); e.add_argument("out")
    e.add_argument("--name", default="anim"); e.add_argument("--ms", type=int, default=40)
    e.add_argument("--scales", type=int, nargs="+", default=[1, 4, 8])
    v = sub.add_parser("verify"); v.add_argument("out"); v.add_argument("--name", default="anim")
    v.add_argument("--frames", required=True); v.add_argument("--ms", type=int, default=40)
    s = sub.add_parser("sheets"); s.add_argument("frames"); s.add_argument("out")
    a = ap.parse_args()
    frames = load_frames(a.frames)
    print(f"{len(frames)} frames of {frames[0].shape[1]}x{frames[0].shape[0]}")
    if a.cmd == "check":
        pk = palette_keys(json.loads(Path(a.palette).read_text())) if a.palette else palette_keys(frames_palette(frames))
        worst = {}
        for i, f in enumerate(frames):
            r = frame_report(f, pk)
            for key, val in r.items():
                val = len(val) if isinstance(val, list) else val
                if isinstance(val, bool):
                    worst[key] = worst.get(key, True) and val
                else:
                    worst[key] = max(worst.get(key, 0), val)
        print("worst over all frames:", worst)
        if a.static:
            m = box_mask(frames[0].shape, a.static)
            print("static region px changed vs frame 0 (max):", max(static_region_changes(frames, m)))
        print("motion:", {k: v for k, v in motion_report(frames, a.loop).items() if k not in ("changed", "isolated")})
    elif a.cmd == "export":
        for p in export_all(frames, a.out, a.name, [a.ms] * len(frames), a.scales):
            print("wrote", p)
    elif a.cmd == "verify":
        pk = palette_keys(frames_palette(frames))
        out = Path(a.out)
        for f in sorted(out.glob(f"{a.name}*.gif")) + sorted(out.glob(f"{a.name}*.webp")):
            k = Image.open(f).size[0] // frames[0].shape[1]      # scale from the file's width
            print(verify_export(f, frames, k, pk, [a.ms] * len(frames)))
    elif a.cmd == "sheets":
        out = Path(a.out)
        out.mkdir(parents=True, exist_ok=True)
        Image.fromarray(contact_sheet(frames)).save(out / "contact_sheet.png")
        tl = onion(frames, list(range(1, len(frames))))
        rows = [np.concatenate(tl[i:i + 6] + [np.zeros_like(tl[0])] * (6 - len(tl[i:i + 6])), 1) for i in range(0, len(tl), 6)]
        Image.fromarray(np.concatenate(rows, 0)).save(out / "onion.png")
        print("wrote", out / "contact_sheet.png", "and", out / "onion.png")


if __name__ == "__main__":
    _main()
