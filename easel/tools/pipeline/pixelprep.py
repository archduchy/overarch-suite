"""pixelprep: turn image-model output into clean pixel-art layers.

Character-independent helpers, extracted from a working pipeline (see examples/prep.py and
examples/prep_attack.py for how they were used on one character):

- key_green()        flat #00FF00 background -> RGBA with despill and HARD alpha (0 or 255)
- grid_candidates()  find the sprite's native pixel grid in a big upscaled image
- load_image()       read any image as float RGB
- best_offset()      align a piece against a ground-truth image by an offset search
- label_layers()     give every ground-truth pixel to exactly one layer, so the rest-pose stack
                     rebuilds the ground truth exactly; hidden parts come from the pieces
- build_palette()    one shared small palette (weighted k-means in Lab, budget split by colour group)
- extend_palette()   add a few extra colours for new art that maps badly onto an existing palette
- quantise()         snap every opaque pixel to the nearest palette colour (Lab distance)
- fill_enclosed()    fill small see-through pockets inside a layer (e.g. where a handle passed a fist)
- clean_fringe()     recolour leftover fringe pixels (JPEG green/warm halo) from their neighbours
- drop_small_parts() remove detached specks

Requirements: Python 3.10+, Pillow, numpy.

Command line (quick use):
    python pixelprep.py grid  big.png                     # print native grid candidates
    python pixelprep.py key   big.png out.png --size 256  # key + downscale + hard alpha
    python pixelprep.py quant in.png out.png --colors 40  # build a palette from one image and snap to it
"""
from __future__ import annotations

import argparse
import json
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image


# ---------------------------------------------------------------- loading and keying
def load_image(path) -> np.ndarray:
    """Any image file -> float32 RGB array (H, W, 3)."""
    return np.asarray(Image.open(path).convert("RGB")).astype(np.float32)


def load_rgba(path) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGBA")).copy()


def _box_down(x: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    """Box (area-average) downscale of a float image channel to (w, h)."""
    return np.asarray(Image.fromarray(x.astype(np.float32)).resize(size, Image.BOX))


def key_green(rgb: np.ndarray, size: int | tuple[int, int] | None = None,
              lo: float = 30.0, hi: float = 120.0, cut: float = 0.5) -> np.ndarray:
    """Key a flat green (#00FF00) background out of an RGB image and return RGBA uint8.

    greenness = g - max(r, b); alpha falls from 1 to 0 as greenness goes lo -> hi.
    Despill: g is clamped to max(r, b), so green halos turn neutral instead of green.
    If size is given the image is box-downscaled to it (premultiplied, so the green
    does not bleed into edge colours), then alpha is made HARD: pixels with coverage
    >= cut are fully opaque, the rest fully transparent. Never keep partial alpha.
    """
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    green = g - np.maximum(r, b)
    alpha = 1 - np.clip((green - lo) / (hi - lo), 0, 1)
    desp = np.stack([r, np.minimum(g, np.maximum(r, b)), b], -1)
    if size is None:
        A = alpha
        P = desp * alpha[..., None]
    else:
        wh = (size, size) if isinstance(size, int) else tuple(size)
        A = _box_down(alpha, wh)
        P = np.stack([_box_down(desp[..., i] * alpha, wh) for i in range(3)], -1)
    out = np.zeros(A.shape + (4,), np.uint8)
    out[..., :3] = np.clip(P / np.maximum(A[..., None], 1e-3), 0, 255).round()
    out[..., 3] = 255
    out[A < cut] = 0
    return out


def grid_candidates(rgb: np.ndarray, native_range=(32, 512), top: int = 5, axis: int = 1):
    """Find the native grid of an upscaled pixel-art image.

    Image models return pixel art at some large size (2000 px, 2048 px...) where every
    native pixel is a block of about W/N image pixels, with soft or uneven block edges.
    The sum over rows of |horizontal colour change| peaks at block edges, so it is
    periodic with the block period. For every candidate native width N the strength of
    that period is measured (a normalised Fourier coefficient). Returns
    [(strength, N, period_px)] best first. Harmonics also score (N*2 can score close to
    N): prefer the SMALLEST N whose strength is near the best, and confirm by eye or by
    the downscale looking clean (outlines 1 px wide, no doubled rows).
    """
    a = rgb.mean(-1) if rgb.ndim == 3 else rgb
    s = np.abs(np.diff(a, axis=axis)).sum(1 - axis)
    x = np.arange(len(s))
    W = a.shape[axis]
    res = []
    for n in range(native_range[0], native_range[1] + 1):
        p = W / n
        if p < 2:
            break
        res.append((float(abs((s * np.exp(2j * np.pi * x / p)).sum()) / s.sum()), n, p))
    res.sort(reverse=True)
    return res[:top]


def native_size(rgb: np.ndarray, expected: int | None = None, tol: float = 0.1,
                native_range=(32, 512), rel: float = 0.8) -> int:
    """Native width of an upscaled pixel-art image.

    Prefer to KNOW it: it is the size of the original sprite you attached to the image model.
    With expected given, only widths within +-tol of it are searched and the strongest wins
    (a sanity check that the model kept the grid). A blind search can be fooled: image-model
    output carries its own periodic artefacts (one 2000 px output had a 10 px period, i.e.
    "200", far stronger than its true 7.8 px sprite grid of 256). Without expected, the
    smallest candidate within rel of the best strength is returned; check it by eye."""
    if expected:
        lo, hi = int(expected * (1 - tol)), int(expected * (1 + tol)) + 1
        return grid_candidates(rgb, (lo, hi), top=1)[0][1]
    c = grid_candidates(rgb, native_range, top=12)
    best = c[0][0]
    return min(n for s, n, _ in c if s >= rel * best)


# ---------------------------------------------------------------- alignment
def shift(img: np.ndarray, dx: int, dy: int) -> np.ndarray:
    """Whole-pixel shift, empty where nothing comes in."""
    out = np.zeros_like(img)
    h, w = img.shape[:2]
    xs0, xs1 = max(0, dx), min(w, w + dx)
    ys0, ys1 = max(0, dy), min(h, h + dy)
    out[ys0:ys1, xs0:xs1] = img[ys0 - dy:ys1 - dy, xs0 - dx:xs1 - dx]
    return out


def cdist(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Mean absolute RGB difference per pixel."""
    return np.abs(a[..., :3].astype(int) - b[..., :3].astype(int)).mean(-1)


def matches(layer: np.ndarray, ref: np.ndarray, dx: int, dy: int, tol: float = 30) -> int:
    sh = shift(layer, dx, dy)
    both = (sh[..., 3] > 0) & (ref[..., 3] > 0)
    return int((both & (cdist(sh, ref) < tol)).sum())


def best_offset(layer: np.ndarray, ref: np.ndarray, search: int = 5, tol: float = 30):
    """Offset (dx, dy) within +-search that makes the most opaque pixels of layer match ref
    in colour. Returns ((matches, dx, dy), matches_at_0_0). Only shift when the best beats
    (0, 0) clearly (the examples use > 3 %), otherwise noise moves good pieces."""
    base = matches(layer, ref, 0, 0, tol)
    best = (base, 0, 0)
    for dy in range(-search, search + 1):
        for dx in range(-search, search + 1):
            m = matches(layer, ref, dx, dy, tol)
            if m > best[0]:
                best = (m, dx, dy)
    return best, base


def align_to(layer: np.ndarray, ref: np.ndarray, search: int = 5, gain: float = 1.03):
    """Shift layer onto ref if that clearly helps. Returns (aligned, (dx, dy))."""
    (m, dx, dy), base = best_offset(layer, ref, search)
    if (dx, dy) != (0, 0) and m > base * gain:
        return shift(layer, dx, dy), (dx, dy)
    return layer, (0, 0)


def bbox(mask: np.ndarray):
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return None
    return [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())]


# ---------------------------------------------------------------- layers
def label_layers(truth: np.ndarray, pieces: dict[str, np.ndarray], order: list[str],
                 tol: float = 45, loose: float = 110, spread: int = 40):
    """Give every opaque pixel of the ground truth to exactly one layer.

    truth: RGBA ground truth (the whole figure as drawn). pieces: name -> RGBA cut-out of
    that part, already keyed, on the same grid and aligned. order: back -> front.
    A pixel goes to the FRONT-most piece whose colour there is within tol of the truth;
    leftovers go to the piece with the closest colour (if < loose); the rest take a
    neighbour's label. Each layer then shows the truth's colours where it is visible and
    keeps the piece's own drawing where it is hidden (so parts can move without holes).
    Returns (layers dict name -> RGBA, label map (H, W) int, rest-stack difference px).
    """
    top = truth[..., 3] > 0
    label = np.full(top.shape, -1, int)
    dists = [np.where(pieces[k][..., 3] > 0, cdist(pieces[k], truth), 999) for k in order]
    for i in reversed(range(len(order))):
        ok = top & (label < 0) & (dists[i] < tol)
        label[ok] = i
    st = np.stack(dists, 0)
    ok = top & (label < 0) & (st.min(0) < loose)
    label[ok] = st.argmin(0)[ok]
    for _ in range(spread):
        todo = top & (label < 0)
        if not todo.any():
            break
        for ddx, ddy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nb = np.roll(np.roll(label, ddy, 0), ddx, 1)
            take = todo & (label < 0) & (nb >= 0)
            label[take] = nb[take]
    layers = {}
    for i, k in enumerate(order):
        L = pieces[k].copy()
        L[(label >= 0) & (label < i)] = 0          # a layer further back is what shows here
        vis = label == i
        L[vis] = truth[vis]
        layers[k] = L
    comp = np.zeros_like(truth)
    for k in order:
        m = layers[k][..., 3] > 0
        comp[m] = layers[k][m]
    diff = int((comp != truth).any(-1).sum())
    return layers, label, diff


# ---------------------------------------------------------------- colour
def to_lab(rgb) -> np.ndarray:
    c = np.asarray(rgb, np.float64) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = c @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def nearest(rgb, pal) -> np.ndarray:
    """Index of the nearest palette colour (Lab distance) for each rgb row (chunked)."""
    a, b = to_lab(np.asarray(rgb).reshape(-1, 3)), to_lab(pal)
    out = np.empty(len(a), int)
    for k in range(0, len(a), 4096):
        out[k:k + 4096] = np.argmin(((a[k:k + 4096, None, :] - b[None, :, :]) ** 2).sum(-1), 1)
    return out


def kmeans(rgb, w, k, it=40) -> np.ndarray:
    """Weighted k-means in Lab over unique colours (farthest-point init); centres are member
    means in RGB."""
    k = min(k, len(rgb))
    x = to_lab(rgb)
    cen = [int(np.argmax(w))]
    d = ((x - x[cen[0]]) ** 2).sum(1)
    for _ in range(k - 1):
        cen.append(int(np.argmax(d * w)))
        d = np.minimum(d, ((x - x[cen[-1]]) ** 2).sum(1))
    c = x[cen]
    for _ in range(it):
        lab = np.argmin(((x[:, None] - c[None]) ** 2).sum(-1), 1)
        for j in range(k):
            m = lab == j
            if m.any():
                c[j] = (x[m] * w[m, None]).sum(0) / w[m].sum()
    lab = np.argmin(((x[:, None] - c[None]) ** 2).sum(-1), 1)
    out = [(rgb[lab == j] * w[lab == j, None]).sum(0) / w[lab == j].sum() for j in range(k) if (lab == j).any()]
    return np.clip(np.round(out), 0, 255).astype(np.uint8)


def colour_groups(rgb) -> np.ndarray:
    """Generic colour groups so every hue family keeps some palette entries: 0 dark, 1 neutral,
    2..7 six hue sextants. Replace with your own groups (the example used dark / purple / gold /
    skin / neutral / other) when one family matters more."""
    rgb = np.asarray(rgb).reshape(-1, 3)
    lab = to_lab(rgb)
    chroma = np.hypot(lab[:, 1], lab[:, 2])
    hue = (np.degrees(np.arctan2(lab[:, 2], lab[:, 1])) + 360) % 360
    g = 2 + (hue // 60).astype(int)
    g[chroma < 10] = 1
    g[lab[:, 0] < 22] = 0
    return g


def _unique_weighted(images, weights=None):
    px, wt = [], []
    for i, im in enumerate(images):
        op = im[..., 3] > 0
        px.append(im[op][:, :3])
        wt.append(np.full(int(op.sum()), 1.0 if weights is None else float(weights[i])))
    px, wt = np.concatenate(px), np.concatenate(wt)
    key = (px[:, 0].astype(np.int64) << 16) | (px[:, 1].astype(np.int64) << 8) | px[:, 2]
    uk, inv = np.unique(key, return_inverse=True)
    uw = np.bincount(inv, wt)
    urgb = np.stack([(uk >> 16) & 255, (uk >> 8) & 255, uk & 255], 1).astype(np.uint8)
    return urgb, uw


def build_palette(images, size: int = 40, weights=None, groups=colour_groups, min_per_group: int = 3):
    """One shared palette from every opaque pixel of every image (RGBA uint8 arrays).

    weights: per image (count the ground-truth image double, it is what shows). The budget
    is split between colour groups by sqrt(pixel share), at least min_per_group each, then
    weighted k-means runs inside each group. Returns (palette (K, 3) uint8, mean dE, max dE).
    40 colours held one detailed 256 px character well (mean dE about 2-4)."""
    urgb, uw = _unique_weighted(images, weights)
    grp = groups(urgb)
    ng = int(grp.max()) + 1
    share = np.array([np.sqrt(uw[grp == g].sum()) for g in range(ng)])
    alloc = np.where(share > 0, np.maximum(min_per_group, np.round(size * share / share.sum())), 0).astype(int)
    while alloc.sum() > size:
        alloc[np.argmax(alloc)] -= 1
    while alloc.sum() < size:
        alloc[np.argmax(share / np.maximum(alloc, 1))] += 1
    pal = np.concatenate([kmeans(urgb[grp == g], uw[grp == g], alloc[g]) for g in range(ng) if alloc[g] > 0])
    pal = np.unique(pal, axis=0)
    err = np.sqrt(((to_lab(urgb) - to_lab(pal[nearest(urgb, pal)])) ** 2).sum(1))
    return pal, float((err * uw).sum() / uw.sum()), float(err.max())


def extend_palette(pal, images, max_extra: int = 8, bad_de: float = 12.0, min_px: int = 25):
    """Keep pal (indices stay stable) and add up to max_extra colours for pixels of the new
    images that map worse than bad_de onto it (new expressions, effects). Returns the new
    palette."""
    urgb, uw = _unique_weighted(images)
    err = np.sqrt(((to_lab(urgb) - to_lab(pal[nearest(urgb, pal)])) ** 2).sum(1))
    bad = err > bad_de
    if uw[bad].sum() <= min_px:
        return np.asarray(pal, np.uint8)
    cand = kmeans(urgb[bad], uw[bad], max_extra)
    cnt = np.bincount(nearest(urgb[bad], cand), uw[bad], len(cand))
    extra = [c for c, n in zip(cand.tolist(), cnt) if n >= min_px and c not in np.asarray(pal).tolist()]
    return np.concatenate([np.asarray(pal, np.uint8), np.array(extra, np.uint8).reshape(-1, 3)])


def quantise(img: np.ndarray, pal) -> np.ndarray:
    """Snap every opaque pixel to its nearest palette colour; transparent pixels become 0."""
    pal = np.asarray(pal, np.uint8)
    out = img.copy()
    op = out[..., 3] > 0
    if op.any():
        out[op, :3] = pal[nearest(out[op, :3], pal)]
    out[~op] = 0
    out[op, 3] = 255
    return out


# ---------------------------------------------------------------- small repairs
def n8(op: np.ndarray) -> np.ndarray:
    """Number of opaque 8-neighbours per pixel."""
    acc = np.zeros(op.shape, np.int16)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy or dx:
                acc += np.roll(np.roll(op, dy, 0), dx, 1)
    return acc


def dilate(m: np.ndarray, r: int = 1) -> np.ndarray:
    for _ in range(r):
        m = m | (n8(m) > 0)
    return m


def fill_enclosed(im: np.ndarray, max_size: int = 80):
    """Fill transparent pockets of up to max_size px that are fully enclosed by the layer with
    the neighbours' majority colour, from the rim inwards. Returns (image, px filled)."""
    op = im[..., 3] > 0
    h, w = op.shape
    seen = np.zeros_like(op)
    out = im.copy()
    filled = 0
    for y0 in range(h):
        for x0 in range(w):
            if op[y0, x0] or seen[y0, x0]:
                continue
            comp, q, border = [], deque([(y0, x0)]), False
            seen[y0, x0] = True
            while q:
                y, x = q.popleft()
                comp.append((y, x))
                if y in (0, h - 1) or x in (0, w - 1):
                    border = True
                for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < h and 0 <= xx < w and not op[yy, xx] and not seen[yy, xx]:
                        seen[yy, xx] = True
                        q.append((yy, xx))
            if border or len(comp) > max_size:
                continue
            todo = set(comp)
            while todo:
                done = []
                for (y, x) in todo:
                    nb = [tuple(out[y + dy, x + dx]) for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1))
                          if (y + dy, x + dx) not in todo and out[y + dy, x + dx, 3] > 0]
                    if len(nb) >= 2 or (nb and len(todo) < 4):
                        out[y, x] = max(set(nb), key=nb.count)
                        done.append((y, x))
                if not done:
                    y, x = next(iter(todo))
                    nb = [tuple(out[y + dy, x + dx]) for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1))
                          if out[y + dy, x + dx, 3] > 0]
                    if nb:
                        out[y, x] = max(set(nb), key=nb.count)
                    done.append((y, x))
                todo -= set(done)
                filled += len(done)
    return out, filled


def clean_fringe(L: np.ndarray, is_bad, passes: int = 3) -> int:
    """Recolour fringe pixels (is_bad(rgba) -> bool mask) from their commonest good 8-neighbour.
    Example: warm JPEG halo inside black feathers: is_bad = lambda a: a[...,0].astype(int) >
    a[...,2].astype(int) + 20. Returns how many bad pixels are left."""
    H, W = L.shape[:2]
    for _ in range(passes):
        op = L[..., 3] > 0
        bad = op & is_bad(L)
        if not bad.any():
            break
        for y, x in zip(*np.where(bad)):
            nb = [tuple(L[yy, xx]) for yy in range(max(0, y - 1), min(H, y + 2))
                  for xx in range(max(0, x - 1), min(W, x + 2))
                  if (yy, xx) != (y, x) and op[yy, xx] and not bad[yy, xx]]
            if nb:
                L[y, x] = max(set(nb), key=nb.count)
    return int(((L[..., 3] > 0) & is_bad(L)).sum())


def components(m: np.ndarray):
    """8-connected components: (label image, sizes array with sizes[0] = 0)."""
    lab = np.zeros(m.shape, np.int32)
    sizes = [0]
    for y0, x0 in zip(*np.where(m)):
        if lab[y0, x0]:
            continue
        n = len(sizes)
        lab[y0, x0] = n
        q, cnt = deque([(y0, x0)]), 0
        while q:
            y, x = q.popleft()
            cnt += 1
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < m.shape[0] and 0 <= xx < m.shape[1] and m[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n
                        q.append((yy, xx))
        sizes.append(cnt)
    return lab, np.array(sizes)


def drop_small_parts(img: np.ndarray, min_px: int = 4) -> int:
    """Remove detached pieces smaller than min_px. Returns px removed."""
    lab, sz = components(img[..., 3] > 0)
    small = np.isin(lab, np.where(sz < min_px)[0][1:])
    img[small] = 0
    return int(small.sum())


# ---------------------------------------------------------------- command line
def _main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("grid"); g.add_argument("image")
    g.add_argument("--expected", type=int, default=0, help="native size you expect (the original sprite's width)")
    k = sub.add_parser("key"); k.add_argument("image"); k.add_argument("out")
    k.add_argument("--size", type=int, default=0, help="native size (0 = detect; better: give the original's width)")
    q = sub.add_parser("quant"); q.add_argument("image"); q.add_argument("out")
    q.add_argument("--colors", type=int, default=40); q.add_argument("--palette-json", default="")
    a = ap.parse_args()
    if a.cmd == "grid":
        rgb = load_image(a.image)
        for s, n, p in grid_candidates(rgb, top=8):
            print(f"native {n:4d}  period {p:6.3f} px  strength {s:.3f}")
        if a.expected:
            print(f"strongest within 10 % of {a.expected}:", native_size(rgb, a.expected))
        else:
            print("blind guess (check it; prefer --expected):", native_size(rgb))
    elif a.cmd == "key":
        rgb = load_image(a.image)
        n = a.size or native_size(rgb)
        h = round(rgb.shape[0] * n / rgb.shape[1])
        out = key_green(rgb, (n, h))
        Image.fromarray(out).save(a.out)
        print(f"keyed to {n}x{h}, opaque px {int((out[..., 3] > 0).sum())}, alpha values {sorted(set(np.unique(out[..., 3]).tolist()))}")
    elif a.cmd == "quant":
        im = load_rgba(a.image)
        pal, mean_de, max_de = build_palette([im], a.colors)
        Image.fromarray(quantise(im, pal)).save(a.out)
        print(f"palette {len(pal)} colours, mapping dE mean {mean_de:.1f} max {max_de:.1f}")
        if a.palette_json:
            Path(a.palette_json).write_text(json.dumps(pal.tolist()))


if __name__ == "__main__":
    _main()
