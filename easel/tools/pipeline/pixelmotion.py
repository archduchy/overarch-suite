"""pixelmotion: move pixel-art layers without breaking the pixel art.

Character-independent helpers, extracted from a working pipeline (examples/animate.py,
examples/attack.py show them in use):

- paste()          put a layer at a WHOLE-pixel offset (the only way most parts should move)
- scale2x(), rotsprite()
                   turn a drawing by a few degrees (RotSprite: Scale2x three times, then
                   nearest sampling). Palette colours and hard alpha survive. Keep turns small
                   (about 8 deg or less): past roughly 8-10 deg feathers tear and limbs detach;
                   get another drawing instead.
- ease(), keyed(), pchip()
                   animation curves. pchip is monotone: it never overshoots a key, so every
                   overshoot is one you keyed on purpose.
- Snap             hysteresis rounding: a part moves to the next whole pixel (or angle step) only
                   once its target is clearly past it. Kills 1 px back-and-forth shimmer.
- spring()         damped spring driven by a force curve, run until periodic (loops)
- chain_sim()      pinned chain (cloth panel, sash, hair lock) in the body's frame: gravity,
                   the body's acceleration, wind, drag, links that keep their length
- cleanup(), stabilise(), deboil()
                   per-frame and across-frame tidying: lone pixels, 1 px holes, isolated pixel
                   changes, A-B-A blips
- bayer(), dither_switch()
                   ordered dither for gradual changes (a glow swelling) without partial alpha
- outline_jogs(), pinned_turn()
                   big limb turns (about 10 deg and up): slide the turned drawing by under 1 px so
                   the 1 px steps of its edge land on features (knee, ankle) and stay there
- swap_frame()     which frame of a move should show a new drawing: the fastest one
- eyelid_wipe()    a blink or eye swap over 3 frames, rows switching top to bottom (no dither)
- subpixel_shade() a drift under 1 px (head bob, breath) shown on the outline with existing
                   palette colours between two whole positions; has its own off switch
- squash_rows()    a squash or stretch of at most 2 px (breathing, a weight shift, a small
                   bounce): a few calm WHOLE rows removed or repeated, followers moved rigidly;
                   has its own off switch
- squash_part(), breath_curve()
                   squash ONE rig part (chest for breathing, an arm for a 1 px settle) by whole
                   rows anchored at its parent joint; returns the offset the far end rides by;
                   one slow breath curve with a single turning point; has its own off switch

Requirements: Python 3.10+, numpy (Pillow only for the examples).
All images are RGBA uint8 numpy arrays (H, W, 4) with alpha 0 or 255.
"""
from __future__ import annotations

import math

import numpy as np


# ---------------------------------------------------------------- packing (one uint32 per pixel)
def pack(img: np.ndarray) -> np.ndarray:
    return np.ascontiguousarray(img).view(np.uint32)[..., 0]


def unpack(keys: np.ndarray) -> np.ndarray:
    return np.ascontiguousarray(keys.astype(np.uint32)).view(np.uint8).reshape(keys.shape + (4,))


def n8(op: np.ndarray) -> np.ndarray:
    acc = np.zeros(op.shape, np.int16)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy or dx:
                acc += np.roll(np.roll(op, dy, 0), dx, 1)
    return acc


def holes1(op: np.ndarray) -> np.ndarray:
    """Transparent pixels with opaque pixels on all 4 sides."""
    return ~op & np.roll(op, 1, 0) & np.roll(op, -1, 0) & np.roll(op, 1, 1) & np.roll(op, -1, 1)


def interior(m: np.ndarray) -> np.ndarray:
    return m & np.roll(m, 1, 0) & np.roll(m, -1, 0) & np.roll(m, 1, 1) & np.roll(m, -1, 1)


def smooth(e0, e1, x):
    """Smoothstep from e0 to e1 (works with e0 > e1 too)."""
    t = np.clip((np.asarray(x, np.float64) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- placing
def paste(canvas: np.ndarray, layer: np.ndarray, dx: int, dy: int, ids: np.ndarray | None = None, lid: int = 0):
    """Draw layer onto canvas at a whole-pixel offset wherever layer is opaque (hard alpha, no
    blending). Optional ids map records which layer owns each pixel (for per-part checks)."""
    H, W = canvas.shape[:2]
    h, w = layer.shape[:2]
    x0, y0 = max(0, dx), max(0, dy)
    x1, y1 = min(W, dx + w), min(H, dy + h)
    if x0 >= x1 or y0 >= y1:
        return
    src = layer[y0 - dy:y1 - dy, x0 - dx:x1 - dx]
    m = src[..., 3] > 0
    canvas[y0:y1, x0:x1][m] = src[m]
    if ids is not None:
        ids[y0:y1, x0:x1][m] = lid


# ---------------------------------------------------------------- RotSprite
def scale2x(k: np.ndarray) -> np.ndarray:
    """Scale2x (EPX) on a packed uint32 image: doubles the size, keeps only existing colours."""
    P = np.pad(k, 1, mode="edge")
    E = P[1:-1, 1:-1]
    A, D = P[:-2, 1:-1], P[2:, 1:-1]
    Cc, B = P[1:-1, :-2], P[1:-1, 2:]
    e0 = np.where((Cc == A) & (Cc != D) & (A != B), A, E)
    e1 = np.where((A == B) & (A != Cc) & (B != D), B, E)
    e2 = np.where((D == Cc) & (D != B) & (Cc != A), Cc, E)
    e3 = np.where((B == D) & (B != A) & (D != Cc), D, E)
    out = np.empty((k.shape[0] * 2, k.shape[1] * 2), k.dtype)
    out[0::2, 0::2], out[0::2, 1::2], out[1::2, 0::2], out[1::2, 1::2] = e0, e1, e2, e3
    return out


class RotSprite:
    """Prepare a drawing once (Scale2x x3 = 8x), then sample it at any angle.

    r = RotSprite(layer)
    out = r.render(deg, piv_src=(x, y), piv_dst=(x, y), shape=(H, W))
    deg is clockwise on screen (y down). piv_src is a point of the drawing (pixel corner
    coordinates, so a pixel centre is x + 0.5); it lands on piv_dst in the output.
    bend=(deg_at_tip, length): the turn grows with the distance from the pivot (a wing tip
    lagging, a cupped feather row); turning keeps distances, so nothing tears.
    stretch=(axis_deg, along, across): scale about the pivot along the drawing's own axis
    before the turn (a wing spreading as it sweeps down). Use sparingly.
    """

    def __init__(self, layer: np.ndarray):
        op = layer[..., 3] > 0
        ys, xs = np.where(op)
        self.x0, self.y0 = int(xs.min()) - 2, int(ys.min()) - 2
        x1, y1 = int(xs.max()) + 3, int(ys.max()) + 3
        H, W = layer.shape[:2]
        sub = np.zeros((y1 - self.y0, x1 - self.x0, 4), np.uint8)
        sy0, sx0 = max(0, self.y0), max(0, self.x0)
        sub[sy0 - self.y0:min(H, y1) - self.y0, sx0 - self.x0:min(W, x1) - self.x0] = layer[sy0:min(H, y1), sx0:min(W, x1)]
        k = pack(sub)
        for _ in range(3):
            k = scale2x(k)
        self.k = k

    def render(self, deg, piv_src, piv_dst, shape, bend=None, stretch=None, clean=True):
        H, W = shape
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float64)
        px, py = xx + 0.5 - piv_dst[0], yy + 0.5 - piv_dst[1]
        t = math.radians(deg)
        if bend:
            t = t + np.radians(bend[0]) * np.clip(np.hypot(px, py) / bend[1], 0, 1.2) ** 1.5
        ct, st = np.cos(t), np.sin(t)
        qx = ct * px + st * py
        qy = -st * px + ct * py
        if stretch is not None:
            ax, s_al, s_ac = stretch
            u = (math.cos(math.radians(ax)), math.sin(math.radians(ax)))
            al = (qx * u[0] + qy * u[1]) / s_al
            ac = (-qx * u[1] + qy * u[0]) / s_ac
            qx, qy = al * u[0] - ac * u[1], al * u[1] + ac * u[0]
        bx = np.floor((qx + piv_src[0] - self.x0) * 8).astype(int)
        by = np.floor((qy + piv_src[1] - self.y0) * 8).astype(int)
        ok = (bx >= 0) & (bx < self.k.shape[1]) & (by >= 0) & (by < self.k.shape[0])
        out = np.zeros((H, W), np.uint32)
        out[ok] = self.k[by[ok], bx[ok]]
        img = unpack(out)
        img[img[..., 3] < 255] = 0
        if clean:
            op = img[..., 3] > 0
            img[op & (n8(op) == 0)] = 0
            fill_holes(img)
        return img


def rotsprite(layer, deg, piv_src, piv_dst=None, shape=None, **kw):
    """One-off RotSprite turn (see RotSprite; cache the object when turning one drawing often)."""
    return RotSprite(layer).render(deg, piv_src, piv_src if piv_dst is None else piv_dst,
                                   layer.shape[:2] if shape is None else shape, **kw)


# ---------------------------------------------------------------- curves
def ease(kind: str, t: float) -> float:
    """'in' (t^2), 'out', anything else = smoothstep in-out."""
    if kind == "in":
        return t ** 2.0
    if kind == "out":
        return 1 - (1 - t) ** 2
    return t * t * (3 - 2 * t)


def keyed(keys, f, period=None):
    """keys = [(tick, value, ease into this key), ...]; extremes sit on keys. With period the
    curve loops."""
    if period:
        f = f % period
    for (f0, v0, _), (f1, v1, e) in zip(keys, keys[1:]):
        if f0 <= f <= f1:
            return v0 + (v1 - v0) * ease(e, (f - f0) / (f1 - f0))
    return keys[0][1] if f < keys[0][0] else keys[-1][1]


def pchip(keys):
    """Monotone cubic through (t, value) keys (value a number or a tuple). Slope 0 at both ends
    and at every turning point, so the curve never overshoots a key and the velocity is
    continuous: one smooth action instead of point-to-point tweens. Returns f(t)."""
    x = np.array([k[0] for k in keys], float)
    y = np.array([np.atleast_1d(np.asarray(k[1], float)) for k in keys])
    n, h = len(x), np.diff(x)
    d = np.diff(y, axis=0) / h[:, None]
    m = np.zeros_like(y)
    for k in range(1, n - 1):
        for c in range(y.shape[1]):
            if d[k - 1, c] * d[k, c] > 0:
                w1, w2 = 2 * h[k] + h[k - 1], h[k] + 2 * h[k - 1]
                m[k, c] = (w1 + w2) / (w1 / d[k - 1, c] + w2 / d[k, c])

    def f(t):
        t = np.clip(np.asarray(t, float), x[0], x[-1])
        k = np.clip(np.searchsorted(x, t, side="right") - 1, 0, n - 2)
        hk = h[k][..., None]
        s = ((t - x[k]) / h[k])[..., None]
        out = ((2 * s ** 3 - 3 * s ** 2 + 1) * y[k] + (s ** 3 - 2 * s ** 2 + s) * hk * m[k]
               + (-2 * s ** 3 + 3 * s ** 2) * y[k + 1] + (s ** 3 - s ** 2) * hk * m[k + 1])
        return out[..., 0] if y.shape[1] == 1 else out
    return f


class Snap:
    """Hysteresis quantiser: holds its value until the target is `hyst` away, then snaps to
    the grid. Use one per channel, step 1 px with hyst 0.75 for positions, step 2 deg with hyst
    1.5 for angles. Compose the whole transform in decimals and round ONCE, here."""

    def __init__(self, step=1.0, hyst=0.75, origin=0.0):
        self.step, self.hyst, self.v = step, hyst, None
        self.o = np.atleast_1d(np.asarray(origin, float))

    def __call__(self, target, exact=False):
        t = np.atleast_1d(np.asarray(target, float)) - self.o
        q = np.round(t / self.step) * self.step
        if self.v is None or exact:
            self.v = q
        else:
            self.v = np.where(np.abs(t - self.v) >= self.hyst, q, self.v)
        return self.o + self.v.copy()


# ---------------------------------------------------------------- secondary motion
def spring(force, n, period, zeta, loops=6, sub=16, normalise=True):
    """Damped spring x'' = force(t) - w^2 x - 2 zeta w x', simulated over n ticks until
    periodic. Returns n samples (scaled to max |x| = 1 if normalise). zeta 0.45-0.5 gave one
    swing and a small return (weighted); lower zeta reads as bouncy."""
    w = 2 * math.pi / period
    x = v = 0.0
    out = np.zeros(n)
    for lp in range(loops):
        for i in range(n):
            if lp == loops - 1:
                out[i] = x
            for s in range(sub):
                a = force(i + s / sub) - w * w * x - 2 * zeta * w * v
                v += a / sub
                x += v / sub
    if normalise and np.abs(out).max() > 0:
        out = out / np.abs(out).max()
    return out


def chain_sim(rest, n, push, drag, gravity=2.0, body_acc=None, inertia=1.0, bend=0.0, home=0.0,
              pin=1, flap=None, loops=5, sub=8, iters=4, periodic=True):
    """A hanging chain pinned at its first `pin` nodes, simulated in the body's frame with
    position-based dynamics (Verlet step, then every link projected back to its rest length).

    rest: (M, 2) node positions of the drawn pose (x right, y down), root first.
    n: ticks. push(t, p) -> (M, 2) air acceleration per node (wind, gusts, downwash).
    drag: 1/tick, scalar or per node (raise it toward the tip for hair).
    body_acc(t) -> (ax, ay): the anchor's acceleration; the chain feels -inertia * that.
    bend: pull toward the drawn link directions (stiffness). home: pull toward the drawn node
    positions (shape memory, per node; strong at the root, about 1/4 at the tip) so it
    settles on the art. flap(t, s) -> per-node force across the chain at arclength s (a
    flutter wave running root -> tip, for light cloth only).
    The forcing should repeat every n ticks; the sim runs `loops` times and keeps the last,
    so frame 0 and frame n line up (spread the small seam if periodic).
    Returns (n, M, 2) displacement from rest. Measure motion from the steady mean-wind pose
    (run again with the mean wind only and subtract) so calm frames sit on the drawing.
    """
    rest = np.asarray(rest, np.float64)
    M = len(rest)
    drag = np.asarray(drag, np.float64).reshape(-1, 1) if np.ndim(drag) else drag
    home = np.asarray(home, np.float64).reshape(-1, 1) if np.ndim(home) else home
    seg = np.diff(rest, axis=0)
    L = np.hypot(seg[:, 0], seg[:, 1])
    s_arc = np.concatenate([[0.0], np.cumsum(L)])
    nrm = np.vstack([seg[:1], seg])
    nrm = np.stack([-nrm[:, 1], nrm[:, 0]], 1) / np.hypot(nrm[:, 0], nrm[:, 1])[:, None]
    p, v = rest.copy(), np.zeros_like(rest)
    out = np.zeros((n + 1, M, 2))
    dt = 1.0 / sub
    for lp in range(loops):
        for i in range(n):
            if lp == loops - 1:
                out[i] = p
            for k in range(sub):
                t = i + k * dt
                a = push(t, p) - drag * v
                a[:, 1] += gravity
                if body_acc is not None:
                    ax, ay = body_acc(t)
                    a[:, 0] -= inertia * ax
                    a[:, 1] -= inertia * ay
                a += home * (rest - p)
                a += bend * (np.vstack([p[:1], p[:-1] + seg]) - p)
                if flap is not None:
                    a += flap(t, s_arc)[:, None] * nrm
                q = p + v * dt + a * dt * dt
                for _ in range(iters):
                    q[:pin] = rest[:pin]
                    for j in range(pin, M):
                        d = q[j] - q[j - 1]
                        nn = math.hypot(d[0], d[1])
                        c = (nn - L[j - 1]) / nn * d
                        if j == pin:
                            q[j] -= c
                        else:
                            q[j] -= 0.5 * c
                            q[j - 1] += 0.5 * c
                q[:pin] = rest[:pin]
                v = (q - p) / dt
                p = q
    out[n] = p
    out = out[:n]
    if periodic:
        out = out - (p - out[0])[None] * (np.arange(n) / n)[:, None, None]
    return out - rest


# ---------------------------------------------------------------- tidying
def fill_holes(f: np.ndarray, keep: np.ndarray | None = None) -> int:
    """Fill 1 px holes (not in keep, e.g. holes the source art has) with the commonest of the
    4 neighbours. Returns px filled."""
    op = f[..., 3] > 0
    h = holes1(op) if keep is None else holes1(op) & ~keep
    k = pack(f)
    for y, x in zip(*np.where(h)):
        nb = [int(k[y - 1, x]), int(k[y + 1, x]), int(k[y, x - 1]), int(k[y, x + 1])]
        f[y, x] = unpack(np.array([max(set(nb), key=nb.count)], np.uint32))[0]
    return int(h.sum())


def cleanup(f: np.ndarray, keep_lone: np.ndarray | None = None, keep_holes: np.ndarray | None = None):
    """Remove lone pixels and detached 2 px crumbs (except keep_lone: single pixels the source
    art really has, like a horn tip) and fill 1 px holes the rest pose does not have.
    Returns (removed, filled)."""
    op = f[..., 3] > 0
    nb = n8(op)
    lone = op & (nb == 0)
    one = op & (nb == 1)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy or dx:
                lone |= one & np.roll(np.roll(one, dy, 0), dx, 1)
    if keep_lone is not None:
        lone &= ~keep_lone
    f[lone] = 0
    return int(lone.sum()), fill_holes(f, keep_holes)


def stabilise(frames, protect=None, passes=2, loop=True) -> int:
    """Shimmer hysteresis across frames: a pixel that changes while none of its 8 neighbours
    changes keeps its previous value. protect[k] (bool masks) may change freely (dithered glow,
    planted feet you check separately). loop=True also treats the seam (last -> first); for a
    one-shot animation pass loop=False and the first and last frames are left alone.
    Returns how many pixel changes were held back."""
    n = 0
    rng = range(len(frames)) if loop else range(1, len(frames) - 1)
    for _ in range(passes):
        for k in rng:
            prev, cur = frames[k - 1], frames[k]
            for _ in range(2):
                c = (cur != prev).any(-1)
                po, co = prev[..., 3] > 0, cur[..., 3] > 0
                single = (po & (n8(po) == 0)) | (co & (n8(co) == 0))     # 1 px strand ends may move
                iso = c & (n8(c) == 0) & ~single
                if protect is not None:
                    iso &= ~protect[k]
                n += int(iso.sum())
                cur[iso] = prev[iso]
    return n


def components(m: np.ndarray):
    """8-connected components: (label image, sizes array with sizes[0] = 0)."""
    from collections import deque
    lab = np.zeros(m.shape, np.int32)
    sizes = [0]
    for y0, x0 in zip(*np.where(m)):
        if lab[y0, x0]:
            continue
        j = len(sizes)
        lab[y0, x0] = j
        q, cnt = deque([(y0, x0)]), 0
        while q:
            y, x = q.popleft()
            cnt += 1
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = y + dy, x + dx
                    if 0 <= yy < m.shape[0] and 0 <= xx < m.shape[1] and m[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = j
                        q.append((yy, xx))
        sizes.append(cnt)
    return lab, np.array(sizes)


def deboil(frames, quiet, skip=None) -> int:
    """For calm ticks only (k in quiet, not the strike or the shake): a 1-2 px blip that goes
    A -> B -> A is put back to A. Use with stabilise(). skip: mask never touched."""
    n = 0
    for k in range(1, len(frames) - 1):
        if k not in quiet or k + 1 not in quiet:
            continue
        prev, cur, nxt = frames[k - 1], frames[k], frames[k + 1]
        blip = (cur != prev).any(-1) & (nxt == prev).all(-1)
        if skip is not None:
            blip &= ~skip
        if blip.any():
            lab, sz = components(blip)
            m = np.isin(lab, [j for j in range(1, len(sz)) if sz[j] <= 2])
            cur[m] = prev[m]
            n += int(m.sum())
    return n


# ---------------------------------------------------------------- dither (gradual change, hard alpha)
_B4 = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]])


def bayer(h: int, w: int) -> np.ndarray:
    """4x4 ordered-dither thresholds in (0, 1), tiled to h x w."""
    return (np.tile(_B4, (h // 4 + 1, w // 4 + 1))[:h, :w] + 0.5) / 16


def dither_switch(a: np.ndarray, b: np.ndarray, frac: float) -> np.ndarray:
    """Switch pixels from drawing a to drawing b one by one in Bayer order: frac 0 = a, 1 = b.
    A glow that swells over several ticks instead of popping from one drawing to the next."""
    return np.where((bayer(*a.shape[:2]) < frac)[..., None], b, a)


# ---------------------------------------------------------------- techniques for in-between frames
# None of them dithers, every output pixel is a colour the inputs or the given palette already have, and
# alpha stays 0 or 255. Limits are in each docstring and in reference/lessons.md.
def _jogs_1d(v) -> list:
    """v: one outline profile (nan = no pixel in that row). Indices of 1-sample runs between two
    longer runs (>= 2) with the profile moving the same way across them: a 1 px jog on a straight
    edge."""
    idx = [i for i, x in enumerate(v) if not np.isnan(x)]
    out = []
    if not idx:
        return out
    stretches, cur = [], [idx[0]]
    for i in idx[1:]:
        if i == cur[-1] + 1:
            cur.append(i)
        else:
            stretches.append(cur)
            cur = [i]
    stretches.append(cur)
    for st in stretches:
        vals = [v[i] for i in st]
        runs, s = [], 0
        for k in range(1, len(vals) + 1):
            if k == len(vals) or vals[k] != vals[s]:
                runs.append((s, k - s, vals[s]))
                s = k
        for r in range(1, len(runs) - 1):
            p, c, nx = runs[r - 1], runs[r], runs[r + 1]
            if c[1] == 1 and p[1] >= 2 and nx[1] >= 2 and (c[2] - p[2]) * (nx[2] - c[2]) > 0:
                out.append(st[c[0]])
    return out


def outline_jogs(img: np.ndarray, rows=None) -> list:
    """The 1 px jogs ("stair steps") on the left and right outline of a mostly upright part (a
    leg, a hanging arm): [(y, x, side), ...], side 'L' or 'R', left side first, each in row order.
    rows=(y0, y1) keeps only rows y0..y1 (inclusive)."""
    op = img[..., 3] > 0
    has = op.any(1)
    w = op.shape[1]
    prof = {"L": np.where(has, op.argmax(1), np.nan),
            "R": np.where(has, w - 1 - op[:, ::-1].argmax(1), np.nan)}
    out = []
    for side in ("L", "R"):
        v = prof[side].astype(np.float64)
        for y in _jogs_1d(v):
            if rows is None or rows[0] <= y <= rows[1]:
                out.append((int(y), int(v[y]), side))
    return out


def pinned_turn(rs: "RotSprite", deg, piv_src, piv_dst, shape, rows, features=(), state=None,
                min_deg=10.0, reach=0.75, step=0.25, tol=2, **kw) -> np.ndarray:
    """Step pinning for BIG limb turns: a RotSprite turn whose 1 px edge steps sit on features
    and stay there instead of crawling along the limb from frame to frame.

    Same arguments as rs.render(deg, piv_src, piv_dst, shape, **kw), plus:
    rows=(y0, y1): the output rows of the limb's straight edge to judge (e.g. the calf).
    features: output rows where a step is welcome (knee, ankle, a stocking top); a step within
    tol rows of one does not count.
    state: a dict you keep per limb across frames (start with {}); it holds the chosen offset.
    The turn is rendered with piv_dst slid by (dx, dy) on a step-px grid within +-reach px; the
    slide with the fewest steps off the features wins. Ties: the previous frame's slide, then the
    one whose steps moved least since the previous frame, then the smallest slide. While deg and
    the pivots stay the same the previous slide is reused without a new search.
    Under min_deg it is exactly rs.render (small turns: pinning is no better there,
    a near-vertical edge turned 1-2 deg must jog once and no code removes that).
    Limits: the part moves up to `reach` px sideways and down, so re-check the joints it meets
    (thigh/pelvis, shoulder) and the planted feet; up to (2*reach/step+1)^2 = 49 renders per new
    angle, so cache per angle when the angle repeats.
    """
    sd = (tuple(map(float, piv_src)), tuple(map(float, piv_dst)))
    if abs(deg) < min_deg:
        if state is not None:
            state.update(deg=deg, piv=sd, offset=None, rows=[])
        return rs.render(deg, piv_src, piv_dst, shape, **kw)

    def render(dx, dy):
        return rs.render(deg, piv_src, (piv_dst[0] + dx, piv_dst[1] + dy), shape, **kw)

    def judge(o):
        j = outline_jogs(o, rows)
        off = sum(1 for (y, _, _) in j if not any(abs(y - f) <= tol for f in features))
        return off, sorted(y for (y, _, _) in j)

    st = state if state is not None else {}
    if st.get("deg") == deg and st.get("piv") == sd and st.get("offset") is not None:
        dx, dy = st["offset"]
        o = render(dx, dy)
        st["rows"] = judge(o)[1]
        return o
    grid = [round(float(g), 6) for g in np.arange(-reach, reach + 1e-9, step)]
    cands = []
    for dx in grid:
        for dy in grid:
            o = render(dx, dy)
            off, ys = judge(o)
            cands.append((off, dx, dy, o, ys))
    best = min(c[0] for c in cands)
    ok = [c for c in cands if c[0] == best]
    prev, prow = st.get("offset"), st.get("rows") or []

    def key(c):
        same = prev is not None and abs(c[1] - prev[0]) < 1e-9 and abs(c[2] - prev[1]) < 1e-9
        trav = sum(min(abs(y - p) for p in prow) for y in c[4]) if prow and c[4] else 0
        return (0 if same else 1, trav, abs(c[1]) + abs(c[2]), c[1], c[2])

    ok.sort(key=key)
    _, dx, dy, o, ys = ok[0]
    st.update(deg=deg, piv=sd, offset=(dx, dy), rows=ys, steps_off_features=best)
    return o


def swap_frame(track, start=0, stop=None, scale=None) -> int:
    """Which frame should first show a NEW drawing (an arm drawing, a hand shape) during a move:
    the frame the move enters fastest, where the eye expects the biggest change anyway.

    track: the move sampled on the frames, (n,) or (n, channels), e.g.
    f(np.arange(n) / 12) of a pchip track at 12 fps. scale: per-channel weights to put channels
    in the same unit (px per degree, say). Returns i in start+1..stop (stop default n-1) with the
    largest step |track[i] - track[i-1]|; the earliest one on a tie.
    Standing practice: never swap on a slow or still frame. Limit: it hides
    the swap in the motion but it does
    not hide a SHAPE jump (hand at the knot -> hand on the hip still reads as a jump); for that the
    fix is in-between drawings.
    """
    v = np.asarray(track, np.float64)
    if v.ndim == 1:
        v = v[:, None]
    if scale is not None:
        v = v * np.asarray(scale, np.float64)
    n = len(v)
    stop = n - 1 if stop is None else min(int(stop), n - 1)
    lo = max(int(start) + 1, 1)
    if lo > stop:
        raise ValueError("swap_frame: need at least two frames between start and stop")
    sp = np.sqrt((np.diff(v, axis=0) ** 2).sum(1))      # sp[i - 1] = step into frame i
    return int(lo + np.argmax(sp[lo - 1:stop]))


def eyelid_wipe(open_img: np.ndarray, closed_img: np.ndarray, n=3, rows=None, opening=False) -> list:
    """A blink (or any eye swap) over n frames instead of a hard cut: inside the rows where the
    two frames differ, rows switch from open_img to closed_img top to bottom, like a lid coming
    down. Whole rows, no dither pattern; every pixel is a pixel of one of the two frames.

    open_img, closed_img: full frames (the same frame with the open and the closed eyes).
    Returns n frames. Closing: wipe 1/n, 2/n, ..., then closed_img. opening=True: the lid goes up,
    the same frames in reverse ending on open_img ((n-1)/n, ..., 1/n, open_img).
    rows=(y0, y1) overrides the measured changed rows (inclusive).
    At 12 fps use n=3 (two in-between frames + the closed frame). Limit: a real blink drawing set (half, closed, half) is still
    better when it exists.
    """
    a, b = open_img, closed_img
    if rows is None:
        ys = np.where((a != b).any(-1).any(1))[0]
        if not len(ys):
            return [(a if opening else b).copy() for _ in range(n)]
        rows = (int(ys.min()), int(ys.max()))
    y0, y1 = rows
    t = (np.arange(a.shape[0]) - y0 + 0.5) / max(1, (y1 - y0 + 1))

    def wipe(frac):
        return np.where((t < frac)[:, None, None], b, a)

    mids = [wipe(j / n) for j in range(1, n)]
    return mids[::-1] + [a.copy()] if opening else mids + [b.copy()]


def _lab(rgb) -> np.ndarray:
    """sRGB (0-255) -> CIE Lab (D65), same formula as pixelprep.to_lab."""
    c = np.asarray(rgb, np.float64) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = c @ m.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def _thin_lines(img: np.ndarray, axis=0, dl=8.0, thick=1) -> np.ndarray:
    """Dark lines along `axis`: runs of `thick` (1 or 2) opaque pixels whose Lab L is more than dl
    below BOTH pixels just outside the run along the axis (all opaque). thick=2 also returns the
    1 px lines. Edges of the canvas never count."""
    op = img[..., 3] > 0
    L = np.where(op, _lab(img[..., :3])[..., 0], np.nan)
    H = L.shape[axis]

    def sh(m, k, fill):                               # value at i + k along the axis (fill outside)
        r = np.full(m.shape, fill, m.dtype)
        src, dst = [slice(None)] * 2, [slice(None)] * 2
        if k >= 0:
            src[axis], dst[axis] = slice(k, None), slice(None, H - k)
        else:
            src[axis], dst[axis] = slice(None, H + k), slice(-k, None)
        r[tuple(dst)] = m[tuple(src)]
        return r

    with np.errstate(invalid="ignore"):
        out = (L < sh(L, -1, np.nan) - dl) & (L < sh(L, 1, np.nan) - dl)
        if thick >= 2:                                # pixels i, i + 1 both below i - 1 and i + 2
            lo, nx = sh(L, -1, np.nan), sh(L, 2, np.nan)
            two = (L < lo - dl) & (L < nx - dl) & (sh(L, 1, np.nan) < lo - dl) & (sh(L, 1, np.nan) < nx - dl)
            out |= two | sh(two, -1, False)
    return out & op


def _detail_px(img: np.ndarray, small=12) -> np.ndarray:
    """Pixels of small details: per colour, the 8-connected pieces of at most `small` px (eyelid,
    nostril, earring, highlight) and the parts of a piece at most 2 px thick (a 3x3 opening removes
    them: outlines, strands, 1-2 px tone runs). Broad areas of one colour are left out."""
    from scipy import ndimage
    op = img[..., 3] > 0
    k = pack(img)
    out = np.zeros(op.shape, bool)
    s8 = np.ones((3, 3), bool)
    for c in np.unique(k[op]):
        m = (k == c) & op
        lab_, n = ndimage.label(m, s8)
        sizes = np.bincount(lab_.ravel())
        out |= (sizes[lab_] <= small) & m
        out |= m & ~ndimage.binary_opening(m, s8)
    return out


def subpixel_shade(img_s: np.ndarray, img_o: np.ndarray, mask_s: np.ndarray, mask_o: np.ndarray, w,
                   palette, axis=0, on=None, protect_lines=False, line_dl=8.0, tol=None,
                   margin=1, small=12) -> np.ndarray:
    """Show a slow drift of under 1 px (a head bob, a breath) between two whole-pixel positions,
    on the moving part's outline only, with EXISTING palette colours (no new colour, no dither,
    alpha untouched).

    img_s: the full frame with the part at its snapped whole position s; img_o: the same frame
    with the part at the next whole position toward the true one (s + 1 or s - 1).
    mask_s, mask_o: the part's visible pixels in each. w: |true - s|, 0..1.
    palette: (N, 3) or (N, 4) uint8, every colour the frame may use (the base palette plus any
    extend_palette colours). axis: 0 = the drift is vertical (bob), 1 = horizontal.
    The band is the outline ring that differs between s and o plus the row (column) beside it;
    each band pixel opaque in both frames becomes the palette colour that lies between its two
    colours (Lab: d(c0, c) + d(c, c1) <= 1.1 d(c0, c1) + 2) nearest to fraction w. Pixels next to
    transparency, and colours not in the palette, keep img_s, so the whole step still happens
    on the same frame as without shading.
    on: the switch. False = return img_s unchanged; None (default) = on unless the environment
    variable PIXELMOTION_SUBPIXEL is "0". Give builds their own SUBPIXEL = True/False like SMEAR.
    Limits: only for moves under about 1 px in total and slow (several frames per pixel); it
    softens the outline, not the 1 px jump inside the part (eyes,
    mouth); risk of a shimmering outline, so it is switchable.

    protect_lines (default False = the result above, byte for byte): the default
    turns a 1 px dark line (chin, jaw, hair-lock outline) into two half-dark rows on a shaded frame,
    so the line pulses crisp 1 px / soft ~1.5 px as the part moves (head bob: 48 such columns).
    True: details are never shaded: 1-2 px dark lines along `axis` (L more than line_dl below the
    pixels on both sides) and, per colour, pieces of at most `small` (12) px and the parts of a
    piece at most 2 px thick (outlines, strands, eyelids, highlights, tone runs), in img_s or img_o,
    plus `margin` (1) px beside them along the axis. They keep img_s like everything outside the
    band, so every detail moves in one whole-pixel jump, all of it on the snap frame, never lighter,
    thinner, doubled or broken; only broad edges between large areas get an in-between colour.
    Head-bob numbers: reference/lessons.md.
    tol: None (default) = off. A number: a band pixel whose nearest in-between colour sits more than
    tol (as a fraction of c0 -> c1) from w keeps img_s.
    """
    if on is None:
        import os
        on = os.environ.get("PIXELMOTION_SUBPIXEL", "1") != "0"
    out = img_s.copy()
    w = float(w)
    if not on or w <= 0:
        return out
    w = min(w, 1.0)
    pal = np.asarray(palette, np.uint8).reshape(-1, np.asarray(palette).shape[-1])[:, :3]
    pal_lab = _lab(pal)
    idx = {int(k): i for i, k in enumerate(pack(np.concatenate([pal, np.full((len(pal), 1), 255, np.uint8)], 1)[None])[0])}
    ring = mask_s ^ mask_o
    adj = (np.roll(ring, 1, axis) | np.roll(ring, -1, axis)) & (mask_s | mask_o)
    band = (ring | adj) & (img_s != img_o).any(-1) & (img_s[..., 3] > 0) & (img_o[..., 3] > 0)
    if protect_lines:
        def nb(m):                                    # m or its neighbour along the axis, no wrap
            r = m.copy()
            a, b = [slice(None)] * 2, [slice(None)] * 2
            a[axis], b[axis] = slice(1, None), slice(None, -1)
            r[tuple(a)] |= m[tuple(b)]
            r[tuple(b)] |= m[tuple(a)]
            return r
        # details move as whole units with the rest of the part: their pixels are never shaded, so they
        # keep the snapped position (img_s) like every pixel outside the band and jump on the same
        # frame as the whole part; only broad edges (both colours from large areas) are shaded
        keep = (_thin_lines(img_s, axis, line_dl, 2) | _thin_lines(img_o, axis, line_dl, 2)
                | _detail_px(img_s, small) | _detail_px(img_o, small))
        for _ in range(margin):                       # and the pixels beside them along the axis
            keep = nb(keep)
        band = band & ~keep
    ks, ko = pack(img_s), pack(img_o)
    cache = {}
    for y, x in zip(*np.where(band)):
        i0, i1 = idx.get(int(ks[y, x])), idx.get(int(ko[y, x]))
        if i0 is None or i1 is None:
            continue
        if (i0, i1) not in cache:
            l0, l1 = pal_lab[i0], pal_lab[i1]
            d01 = float(np.linalg.norm(l1 - l0))
            d0 = np.linalg.norm(pal_lab - l0, axis=1)
            d1 = np.linalg.norm(pal_lab - l1, axis=1)
            ok = d0 + d1 <= 1.1 * d01 + 2.0
            ok[[i0, i1]] = True
            tt = np.where(ok, d0 / np.maximum(d0 + d1, 1e-9), 9.0)
            tt[i0], tt[i1] = 0.0, 1.0
            cache[(i0, i1)] = tt
        j = int(np.argmin(np.abs(cache[(i0, i1)] - w)))
        if tol is not None and abs(cache[(i0, i1)][j] - w) > tol:
            continue                                  # no good in-between colour: keep img_s
        out[y, x, :3] = pal[j]
        out[y, x, 3] = 255
    return out

# ---------------------------------------------------------------- squash rows
SQUASH_MAX = 2      # px: the hard limit of squash_rows


def _seam_rows(img_list, rows, n, window):
    """n seam rows out of `rows`, near even spacing, each the calmest row within +-window
    (fewest pixels that differ from the row below in the composite of img_list)."""
    comp = np.zeros_like(img_list[0])
    for im in img_list:
        paste(comp, im, 0, 0)
    k = pack(comp)
    H = k.shape[0]
    score = {r: int((k[r] != k[r + 1]).sum()) for r in rows if r + 1 < H}
    rows = sorted(score)
    if n > len(rows):
        raise ValueError("squash_rows: not enough rows to place the seams in")
    chosen = []
    for i in range(n):
        ideal = rows[min(len(rows) - 1, int((i + 0.5) * len(rows) / n))]
        cand = [r for r in rows if abs(r - ideal) <= window and all(abs(r - c) > 1 for c in chosen)]
        if not cand:
            cand = [r for r in rows if all(abs(r - c) > 1 for c in chosen)] or [r for r in rows if r not in chosen]
        chosen.append(min(cand, key=lambda r: (score[r], abs(r - ideal), r)))
    return sorted(chosen)


def squash_rows(img, band, amount, followers=None, snap=None, seams=None, limit=SQUASH_MAX, window=6, on=None):
    """Squash or stretch an upright part (a torso: breathing, a weight shift, a small bounce) by
    removing or repeating a few WHOLE rows, so the part gets shorter or taller by at most 2 px with
    no resampled pixels. Everything above the band rides on the top by whole pixels; the pieces
    listed in `followers` move rigidly with the row they hang from.

    img: one RGBA layer, or a list/tuple of layers squashed together (same seams for all).
    band: (top, bottom). Seams go only in rows top .. bottom-1; rows from `bottom` down never move
      (the anchor: the waist on the planted legs), rows above the top seam move by -k.
    amount: the per-frame height change from a curve, in px, a float: + taller (stretch), - shorter
      (squash). Clamped to +-limit (never more than SQUASH_MAX = 2), then rounded ONCE: through
      `snap` (a Snap(1, 0.75) the build keeps for this channel, hysteresis) if given, else round().
    followers: {name: pin_row} or {name: (pin_row, layer)}: rigid pieces that hang from a row of the
      squashed part (tee knot, hair tails, arms on the shoulder). Each gets a whole-pixel dy: the
      shift of its pin row. Give the layer for pieces drawn ON the part inside the band (knot, hair
      tails): no seam is placed in the rows they cover, so they never get cut or slide against the
      rows under them. Give only the pin for pieces that cover the part's edges (arms). No seam is
      placed on a pin row.
    seams: fixed seam rows to use (the first |k| are used); None = chosen from img: near even
      spacing over the free rows, each the calmest row within +-window (fewest pixels that differ
      from the row below). Same img, same |k| -> same seams, so pass the REST layers (not a per-frame
      changed copy) or the seams can hop between frames; info["seams"] lets a build lock them.
    on: the switch. False = no squash (img unchanged, every dy 0); None (default) = on unless the
      environment variable PIXELMOTION_SQUASH is "0". Give builds their own SQUASH = True/False.

    Returns (out, info): out like img (array or list), info = {"k": whole px applied, "seams": rows,
      "top_dy": -k (offset for everything above the band: neck, head, hair), "dy": {name: dy}, "on"}.
    A squash (k < 0) removes row s for each seam (rows above move down 1 per seam below them); a
    stretch (k > 0) shows row s twice (rows above move up 1 per seam). Palette and alpha are
    untouched: pixels are only moved or repeated. Limits: vertical, upright parts only, at most
    2 px; each seam changes the silhouette by one row, so calm rows matter; keep the anchor row
    where the part meets a part that does not move.
    """
    if on is None:
        import os
        on = os.environ.get("PIXELMOTION_SQUASH", "1") != "0"
    many = isinstance(img, (list, tuple))
    imgs = list(img) if many else [img]
    lim = int(min(int(limit), SQUASH_MAX))
    a = float(np.clip(float(amount), -lim, lim))
    k = int(np.round(snap(a)[0])) if snap is not None else int(np.round(a))
    k = int(np.clip(k, -lim, lim)) if on else 0
    fol = {}
    for name, v in (followers or {}).items():
        if isinstance(v, (tuple, list)):
            pin, lay = int(math.floor(v[0])), v[1]
            ys = np.where((lay[..., 3] > 0).any(1))[0]
            fol[name] = (pin, (int(ys.min()), int(ys.max())) if len(ys) else None)
        else:
            fol[name] = (int(math.floor(v)), None)
    top, bottom = int(band[0]), int(band[1])
    n = abs(k)
    if n == 0:
        sel = []
    elif seams is not None:
        sel = sorted(int(s) for s in list(seams)[:n])
        if len(sel) < n:
            raise ValueError("squash_rows: fewer seams than |k|")
    else:
        free = [y for y in range(top, bottom)
                if all(y != p and not (sp and sp[0] <= y <= sp[1]) for p, sp in fol.values())]
        sel = _seam_rows(imgs, free, n, window)
    H = imgs[0].shape[0]
    src = []
    for y in range(H - 1, -1, -1):
        if y in sel:
            if k > 0:
                src += [y, y]
        else:
            src.append(y)
    src = np.array(src[:H])
    outs = []
    for im in imgs:
        o = np.zeros_like(im)
        o[H - 1 - np.arange(len(src))] = im[src]
        outs.append(o)

    def dy(y):
        c = sum(1 for s in sel if s > y)
        return c if k < 0 else -c
    info = {"k": k, "seams": sel, "top_dy": -k, "dy": {nm: dy(p) for nm, (p, _) in fol.items()}, "on": bool(on)}
    return (outs if many else outs[0]), info


# ---------------------------------------------------------------- per-part squash
# squash_part: one part between its two
# joints, a few whole rows, anchored at the parent joint. squash_rows above stays for old callers.
SQUASH_PARTS = ("chest", "upperarm", "forearm")     # the parts squash_part accepts (L/R suffix allowed)
SQUASH_NEVER = ("knee", "pelvis", "thigh", "hip", "leg", "shin", "foot", "head", "face", "neck", "hand",
                "navel", "knot", "band", "hair", "stomach", "belly")


def _squash_part_name(part) -> str:
    p = str(part).lower().replace(" ", "").replace("-", "_")
    for suf in ("_l", "_r", "_left", "_right"):
        if p.endswith(suf):
            p = p[: -len(suf)]
    p = p.replace("_", "")
    p = {"upperarms": "upperarm", "arm": "upperarm", "arms": "upperarm", "forearms": "forearm",
         "torso": "chest", "tee": "chest"}.get(p, p)
    if p not in SQUASH_PARTS:
        why = next((w for w in SQUASH_NEVER if w in p), None)
        raise ValueError(f"squash_part: part {part!r} is not squashable"
                         + (f" ({why}: stays rigid; knees, pelvis and thighs move the whole body,"
                            " fine detail must not be cut)" if why else "")
                         + f"; allowed: {', '.join(SQUASH_PARTS)}")
    return p


def squash_seams(img, band, anchor="below", keep=(), visible=None):
    """The seam rows squash_part would pick for a part: {1: [row], 2: [row, row]} (2 is None when the
    band has no second, non-adjacent row), plus the score of every candidate row.

    Candidate rows r are band[0] .. band[1]-1. Score of r = the visible colour change if row r is
    removed: per column, the RGB distance between row r and row r+1 of the part (442 where only one of
    them has a pixel), counted only where `visible` (bool H x W: where the part shows in the composed
    rest frame; default the part's own alpha) is set on row r or r+1. So flat rows and rows hidden
    under an overlapping layer (sleeve, hair lock) cost nothing. A row is never a candidate when a box
    of `keep` ((x0, y0, x1, y1) inclusive, rest coords: navel, knot, bra band, neckline...) lies over
    the part's columns with y0-1 <= r <= y1. The calmest row is the first seam, the calmest row not
    next to it the second; |k| = 1 uses the one of the two nearest the anchor. Lock them from the REST
    layers once and pass them back as squash_part(rows=...) so they never hop between frames.
    """
    imgs = list(img) if isinstance(img, (list, tuple)) else [img]
    lay = np.zeros_like(imgs[0])
    for im in imgs:
        paste(lay, im, 0, 0)
    H = lay.shape[0]
    alpha = lay[..., 3] > 0
    vis = alpha if visible is None else np.asarray(visible, bool)
    cols = alpha.any(0)
    c = lay.astype(np.float64)
    scores = {}
    for r in range(int(band[0]), int(band[1])):
        if r < 0 or r + 1 >= H:
            continue
        if any(cols[int(x0):int(x1) + 1].any() and int(y0) - 1 <= r <= int(y1) for x0, y0, x1, y1 in keep):
            continue
        a, b = c[r], c[r + 1]
        d = np.linalg.norm(a[:, :3] - b[:, :3], axis=1)
        d[(a[:, 3] > 0) != (b[:, 3] > 0)] = 442.0
        scores[r] = float((d * (vis[r] | vis[r + 1])).sum())
    if not scores:
        raise ValueError(f"squash_seams: no free row in band {tuple(band)} (every row crosses a keep box)")
    order = sorted(scores, key=lambda r: (scores[r], r))
    a = order[0]
    b = next((r for r in order[1:] if abs(r - a) > 1), None)
    if b is None:
        return {1: [a], 2: None}, scores
    two = sorted([a, b])
    return {1: [two[-1] if anchor == "below" else two[0]], 2: two}, scores


def squash_part(img, part, amount, band=None, rows=None, anchor="below", keep=(), visible=None, snap=None,
                limit=1, on=None):
    """Squash or stretch ONE rig part between its two joints, along its own (vertical) axis, by
    removing (squash) or repeating (stretch) whole rows of that part's layer(s). The rows on the parent
    side never move; the rows past the seam and every layer hanging on the far end ride rigidly by
    info["far_dy"] (whole pixels). Nothing is resampled: pixels are only moved or repeated, so palette
    and alpha 0/255 are untouched, and no layer other than the part is touched.

    img: the part's RGBA layer, or a list/tuple of layers squashed together (same rows for all, e.g.
      both upper arms). Pass full-canvas REST layers, before any offset of this frame.
    part: what it is: "chest" (the torso layer for breathing), "upperarm" or "forearm" (L/R suffix
      allowed). Anything else raises ValueError (see Limits).
    amount: px, float: + taller (stretch), - shorter (squash). Clamped to +-limit, then rounded ONCE:
      through `snap` (a Snap(1, 0.75) the build keeps for this channel) if given, else half away from
      zero. `limit` defaults to 1 and can never exceed SQUASH_MAX = 2.
    band: (top, bottom) rows the seams may go in (top .. bottom-1); needed when rows is None.
    rows: the seam rows to use (the first |k|, in the order given), e.g. a locked squash_seams result
      {1: [...], 2: [...]} or a list. Rows must hide the change: flat colour, or under an overlap.
    anchor: where the parent joint is. "below": the part stands on it (chest on the waist): rows below
      the seam stay, rows above and the far end (neck, head, hair, arms) move by far_dy = -k.
      "above": the part hangs from it (upper arm from the shoulder, forearm from the elbow): rows above
      stay, rows below and the far end (forearm, hand) move by far_dy = +k.
    keep, visible: detail boxes the seams never cross and the visibility mask; see squash_seams.
    on: the switch. False = off (copies of img, k 0, far_dy 0); None (default) = on unless the
      environment variable PIXELMOTION_SQUASH is "0". Give each build its own SQUASH = False switch.

    Returns (out, info): out like img (array or list); info = {"k": whole px applied, "rows": seams
      used, "far_dy": offset of everything on the far end, "anchor", "part", "on", "locked": the
      {1: .., 2: ..} rows chosen when rows was None}.

    Limits:
    - Breathing = the chest only: the tee between the collar and the hem, 1 px (k 0 -> +1 -> 0), one
      slow cycle (breath_curve: about 3.5 s, 42 frames at 12 fps, one turning point). Head, hair and
      arms ride by far_dy; hips, legs, stomach, navel and knot stay pixel-identical to the rest frame.
    - Upper arms and forearms: only a 1 px settle after a fast arm move; off by default in builds.
    - Never knees, pelvis or thighs: a squash there moves the whole body above it. Parts with fine detail (face, navel, knot,
      thigh band, hands) stay rigid: pass their boxes in `keep` so no seam goes through them.
    - A layer drawn over the chest must be checked together with it: the
      squash moves rows of the tee under the panels.
    """
    p = _squash_part_name(part)
    if anchor not in ("below", "above"):
        raise ValueError("squash_part: anchor is 'below' or 'above'")
    if on is None:
        import os
        on = os.environ.get("PIXELMOTION_SQUASH", "1") != "0"
    many = isinstance(img, (list, tuple))
    imgs = list(img) if many else [img]
    lim = int(min(int(limit), SQUASH_MAX))
    a = float(np.clip(float(amount), -lim, lim))
    if snap is not None:
        k = int(np.round(snap(a)[0]))
    else:
        k = int(math.copysign(math.floor(abs(a) + 0.5), a))
    k = int(np.clip(k, -lim, lim)) if on else 0
    info = {"k": k, "rows": [], "far_dy": 0, "anchor": anchor, "part": p, "on": bool(on), "locked": None}
    if k == 0:
        return ([im.copy() for im in imgs] if many else imgs[0].copy()), info
    n = abs(k)
    if rows is None:
        if band is None:
            raise ValueError("squash_part: give band or rows")
        locked, _ = squash_seams(imgs, band, anchor, keep, visible)
        info["locked"] = locked
        sel = locked[n]
        if sel is None:
            raise ValueError(f"squash_part: band {tuple(band)} has no second seam row for |k| = 2")
    else:
        sel = rows[n] if isinstance(rows, dict) else list(rows)
        if sel is None or len(sel) < n:
            raise ValueError("squash_part: fewer rows than |k|")
    sel = sorted(int(s) for s in list(sel)[:n])
    H = imgs[0].shape[0]

    def op(im, seams):
        if anchor == "above":
            return op_below(im[::-1], [H - 1 - s for s in seams])[::-1].copy()
        return op_below(im, seams)

    def op_below(im, seams):
        sl = set(seams)
        src = []
        for y in range(H - 1, -1, -1):
            if y in sl:
                if k > 0:
                    src += [y, y]
            else:
                src.append(y)
        src = np.array(src[:H])
        o = np.zeros_like(im)
        o[H - 1 - np.arange(len(src))] = im[src]
        return o

    outs = [op(im, sel) for im in imgs]
    info["rows"] = sel
    info["far_dy"] = -k if anchor == "below" else k
    return (outs if many else outs[0]), info


def breath_curve(n_frames=None, fps=12, amplitude=1.0, seconds=3.5):
    """One breath as a list of n_frames floats (a loop: frame n_frames == frame 0): ease in from 0 to
    `amplitude` (inhale, the first 15/42 of the loop), ease out back to 0 (exhale, a little longer, to
    32/42), then rest at 0. Smoothstep segments: zero speed at the top and at both ends of the rest, one
    turning point. n_frames None = round(seconds * fps): 42 frames at 12 fps. Feed it to
    squash_part(amount=...): with amplitude 1 the chest is +1 on frames 8-23 of 42 (the lab's BREATH
    CHEST schedule). At 42 frames no value sits on 0.5, so rounding has no ties.
    """
    n = int(round(seconds * fps)) if n_frames is None else int(n_frames)
    if n < 4:
        raise ValueError("breath_curve: need at least 4 frames")
    top = max(1, int(round(n * 15 / 42)))
    end = min(n - 1, max(top + 1, int(round(n * 32 / 42))))
    out = []
    for i in range(n):
        if i <= top:
            v = smooth(0.0, top, i)
        elif i <= end:
            v = 1.0 - smooth(top, end, i)
        else:
            v = 0.0
        out.append(float(amplitude) * float(v))
    return out
