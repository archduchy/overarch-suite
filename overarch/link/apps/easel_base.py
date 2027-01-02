"""Shared by Easel's drawing helpers (easel_shape, easel_motion, easel_sim, easel_paint, easel_pixel). Runs only in the
child process: opening pictures and frames, colours, writing sheets and animations, the picture a session looks at.
Needs Pillow and numpy. Nothing here knows Easel itself, so Armature can use easel_shape.py with this file."""
from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageSequence

FORMATS = ["PNG", "JPEG", "WEBP", "GIF", "BMP"]
MOST_PIXELS = 40_000_000     # one picture
MOST_ALL = 60_000_000        # all frames of one call together: 240 MB
MOST_FRAMES = 240
TAU = 2 * math.pi
Image.MAX_IMAGE_PIXELS = None  # checked by hand, with a sentence that says what to do


class Bad(Exception):
    """One plain sentence for the session. Anything else is a fault."""


# ---- inputs --------------------------------------------------------------------------------------------------------------
def spec(v, what="spec"):
    """A JSON text or the parsed thing itself."""
    if not isinstance(v, str):
        return v
    try:
        return json.loads(v)
    except ValueError as e:
        raise Bad(f"{what} is not valid JSON: {e}.") from None


def keys(d, what: str, *names) -> dict:
    """A dict with only these names in it."""
    if not isinstance(d, dict):
        raise Bad(f"{what} has to be an object with {', '.join(names)}.")
    for k in d:
        if k not in names:
            raise Bad(f"{what} has no “{str(k)[:40]}”. It takes: {', '.join(names)}.")
    return d


def num(v, what: str, low=-1e6, high=1e6) -> float:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or not low <= v <= high:
        raise Bad(f"{what} has to be a number from {low:g} to {high:g}, not {str(v)[:40]}.")
    return float(v)


def whole(v, what: str, low: int, high: int) -> int:
    if isinstance(v, bool) or not isinstance(v, int) or not low <= v <= high:
        raise Bad(f"{what} has to be a whole number from {low} to {high}, not {str(v)[:40]}.")
    return v


def numbers(v, n: int, what: str, low=-1e6, high=1e6) -> list[float]:
    if not isinstance(v, (list, tuple)) or len(v) != n:
        raise Bad(f"{what} has to be a list of {n} numbers.")
    return [num(x, what, low, high) for x in v]


def items(v, what: str, most: int, least=1) -> list:
    if not isinstance(v, list) or not least <= len(v) <= most:
        raise Bad(f"{what} has to be a list with {least} to {most} entries.")
    return v


def rgb(v, what="a colour") -> np.ndarray:
    """"#e866aa" -> three floats from 0 to 1."""
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", v) if isinstance(v, str) else None
    if not m:
        raise Bad(f"{what} has to look like #e866aa, not {str(v)[:40]}.")
    return np.array([int(m[1][i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def hexa(c) -> str:
    return "#" + "".join(f"{int(round(float(x) * 255)):02x}" for x in np.clip(c, 0, 1))


def smooth(a, b, x):
    t = np.clip((np.asarray(x, np.float32) - a) / (b - a if b != a else 1e-6), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * np.asarray(t, np.float32)[..., None]


# ---- pictures ------------------------------------------------------------------------------------------------------------
def opened(path) -> Image.Image:
    name = Path(path).name
    try:
        im = Image.open(path, formats=FORMATS)
    except Exception:
        raise Bad(f"{name} can't be opened as a picture (PNG, JPEG, WebP, GIF or BMP).") from None
    if im.width * im.height > MOST_PIXELS:
        raise Bad(f"{name} has {im.width} x {im.height} px, {MOST_PIXELS // 10 ** 6} million pixels is the most.")
    return im


def _size(path) -> tuple[int, int]:
    """From the file's head, without its pixels."""
    with opened(path) as im:
        return im.size


def rgba(path) -> np.ndarray:
    im = opened(path)
    try:
        return np.asarray(im.convert("RGBA")).copy()
    except Exception as e:
        raise Bad(f"{Path(path).name} is damaged ({type(e).__name__}).") from None


def frames(src: dict) -> tuple[list[np.ndarray], list[int] | None]:
    """src: {"files": [...]} single pictures in order, or one GIF, WebP or sheet with "cols" and "rows".
    (frames, how long each stands in ms or None)."""
    files = src["files"]
    if len(files) > 1:
        w, h = _size(files[0])
        _limit((h, w), len(files))
        for p in files:
            if (got := _size(p)) != (w, h):
                raise Bad(f"{Path(p).name} is {got[0]} x {got[1]} px, the first frame {w} x {h}. All frames need one size.")
        return [rgba(p) for p in files], None
    im = opened(files[0])
    n = getattr(im, "n_frames", 1)
    if n > 1:
        _limit((im.height, im.width), n)
        out, ms = [], []
        for f in ImageSequence.Iterator(im):
            out.append(np.asarray(f.convert("RGBA")).copy())
            ms.append(int(f.info.get("duration") or 100))
        return out, ms
    cols, rows = src.get("cols") or 1, src.get("rows") or 1
    a = rgba(files[0])
    if cols * rows == 1:
        raise Bad(f"{Path(files[0]).name} is one still picture. Name a folder of frames, a GIF or WebP, or give cols and rows for a sheet.")
    h, w = a.shape[0] // rows, a.shape[1] // cols
    if h < 1 or w < 1 or a.shape[0] % rows or a.shape[1] % cols:
        raise Bad(f"{Path(files[0]).name} is {a.shape[1]} x {a.shape[0]} px, which {cols} columns and {rows} rows don't divide evenly.")
    out = [a[r * h:(r + 1) * h, c * w:(c + 1) * w].copy() for r in range(rows) for c in range(cols)]
    n = src.get("count")
    if n:
        out = out[:n]
    else:
        while len(out) > 1 and not out[-1][..., 3].any():
            out.pop()
    _limit(out[0].shape, len(out))
    return out, None


def _limit(shape, n: int) -> None:
    if n > MOST_FRAMES:
        raise Bad(f"{n} frames are too many, {MOST_FRAMES} is the most.")
    if shape[0] * shape[1] * n > MOST_ALL:
        raise Bad(f"{n} frames of {shape[1]} x {shape[0]} px need too much memory. Give smaller or fewer frames.")


def pre(a: np.ndarray) -> np.ndarray:
    """uint8 RGBA -> floats 0..1 with the colour weighted by alpha, so edges mix cleanly."""
    f = a.astype(np.float32) / 255
    f[..., :3] *= f[..., 3:4]
    return f


def post(f: np.ndarray) -> np.ndarray:
    """Back to uint8. See-through pixels keep no colour of their own."""
    a = np.clip(f[..., 3:4], 0, 1)
    c = np.where(a > 1e-4, f[..., :3] / np.maximum(a, 1e-4), 0)
    return (np.clip(np.concatenate([c, a], -1), 0, 1) * 255 + .5).astype(np.uint8)


def over(low: np.ndarray, top: np.ndarray) -> np.ndarray:
    """top on low, both weighted with alpha."""
    return top + low * (1 - top[..., 3:4])


def shrink(f: np.ndarray, k: int) -> np.ndarray:
    if k == 1:
        return f
    h, w = f.shape[0] // k, f.shape[1] // k
    return f[:h * k, :w * k].reshape(h, k, w, k, *f.shape[2:]).mean((1, 3))


def bleed(a: np.ndarray, rounds=6) -> np.ndarray:
    """Gives the see-through pixels round a shape its colour, so a game that blurs or shrinks the sheet shows no dark hem."""
    a = a.copy()
    known = a[..., 3] > 0
    c = np.where(known[..., None], a[..., :3], 0).astype(np.float32)
    k = known.astype(np.float32)
    for _ in range(rounds):
        s, n = np.zeros_like(c), np.zeros_like(k)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            s += np.roll(c * k[..., None], (dy, dx), (0, 1))
            n += np.roll(k, (dy, dx), (0, 1))
        new = (k == 0) & (n > 0)
        c[new] = s[new] / n[new][:, None]
        k[new] = 1
    a[..., :3] = np.where(known[..., None], a[..., :3], (c + .5).astype(np.uint8))
    return a


# ---- results -------------------------------------------------------------------------------------------------------------
class Out:
    """The parent moves what is listed here into place once everything worked."""

    def __init__(self, folder: str, want: dict):
        self.folder, self.want, self.files = Path(folder), want, []

    def path(self, key: str, ext: str) -> str:
        p = self.folder / f"{len(self.files):04d}{ext}"
        self.files.append({"key": key, "staged": str(p)})
        return str(p)

    def picture(self, key: str, a) -> None:
        (a if isinstance(a, Image.Image) else Image.fromarray(a)).save(self.path(key, ".png"))

    def movie(self, fs: list[np.ndarray], ms, cols=None, edges=True) -> dict:
        """The frames in the kind the parent asked for: a sheet (.png), .gif or .webp, and single frames beside it."""
        ext = self.want.get("to", ".png")
        ms = [int(x) for x in ms] if isinstance(ms, (list, tuple)) else [int(ms)] * len(fs)
        h, w = fs[0].shape[:2]
        said = {"frames": len(fs), "frame": [w, h], "ms": ms[0] if len(set(ms)) == 1 else ms}
        if ext == ".png":
            cols = cols or grid(len(fs))
            rows = -(-len(fs) // cols)
            sheet = np.zeros((rows * h, cols * w, 4), np.uint8)
            for i, f in enumerate(fs):
                r, c = divmod(i, cols)
                sheet[r * h:(r + 1) * h, c * w:(c + 1) * w] = bleed(f) if edges else f
            self.picture("to", sheet)
            said |= {"cols": cols, "rows": rows}
        else:
            save_moving(fs, ms, self.path("to", ext))
        if "frames_to" in self.want:
            for f in fs:
                self.picture("frames_to", f)
        return said

    def look(self, im: Image.Image) -> None:
        """The one picture a session is shown."""
        im.save(self.path("look", ".png"))


def grid(n: int) -> int:
    return next(c for c in (1, 2, 4, 8, 16) if c * c >= n)


def whole_webp(ims: list, ms, path: str) -> bool:
    """libwebp 1.6.0 forgets to say that an animation is see-through when only opaque parts change after the first frame; it
    then shows on black. Such a file is written again with every frame whole. True when that was needed."""
    with Image.open(path) as im:
        fine = im.mode == "RGBA"
    if fine or not any(i.getextrema()[3][0] < 255 for i in ims):
        return False
    ims[0].save(path, save_all=True, append_images=ims[1:], duration=ms, loop=0, lossless=True, quality=80, method=2, kmin=0, kmax=1)
    return True


def save_moving(fs, ms, path: str) -> None:
    ims = [Image.fromarray(f) for f in fs]
    if path.endswith(".webp"):
        ims[0].save(path, save_all=True, append_images=ims[1:], duration=ms, loop=0, lossless=True, quality=80, method=2)
        whole_webp(ims, ms, path)
        return
    out = []
    for f in fs:  # a GIF pixel is there or not
        im = Image.fromarray(np.dstack([f[..., :3]])).quantize(255, dither=Image.Dither.NONE)
        a = np.asarray(im).copy()
        a[f[..., 3] < 128] = 255
        q = Image.fromarray(a, "P")
        q.putpalette((im.getpalette() + [0] * 768)[:765] + [0, 0, 0])
        out.append(q)
    out[0].save(path, save_all=True, append_images=out[1:], duration=[max(20, x) for x in ms], loop=0, disposal=2, transparency=255, optimize=False)


DARK, LIGHT, INK, DIM = (27, 29, 36), (232, 235, 241), (240, 241, 245), (150, 156, 168)


def font(size: int):
    for f in ("segoeui.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(f, size)
        except OSError as e:
            print(f"{f}: {e}", file=sys.stderr)
    return ImageFont.load_default()


def on(a: np.ndarray, colour) -> Image.Image:
    im = Image.new("RGBA", (a.shape[1], a.shape[0]), (*colour, 255))
    im.alpha_composite(Image.fromarray(a))
    return im.convert("RGB")


def page(fs: list[np.ndarray], most=16, width=1180, title="", pixel=False, light=True, first=1) -> Image.Image:
    """Up to `most` frames on dark, and the same few on light below, each with its number."""
    n = len(fs)
    pick = sorted({round(i * (n - 1) / max(1, min(most, n) - 1)) for i in range(min(most, n))})
    h, w = fs[0].shape[:2]
    cols = min(8, max(1, math.ceil(math.sqrt(len(pick) * h / w * 1.9))), len(pick))
    cell = min(width // cols - 8, max(w, 300))
    if pixel and w < cell:
        cell = max(1, cell // w) * w
    k = cell / w
    ch = max(1, round(h * k))
    rows = -(-len(pick) // cols)
    if rows * (ch + 26) > 1300:
        k *= 1300 / (rows * (ch + 26))
        cell, ch = max(1, round(w * k)), max(1, round(h * k))
    show2 = light and len(pick) > 1
    top = 30 if title else 6
    tail = ch if show2 else 0
    im = Image.new("RGB", (max(cols * (cell + 8) + 8, 420 if title else 0), top + rows * (ch + 26) + (tail + 14 if show2 else 0)), (18, 19, 24))
    d = ImageDraw.Draw(im)
    if title:
        d.text((10, 6), title, INK, font(15))
    how = Image.NEAREST if pixel else Image.LANCZOS if k < 1 else Image.BICUBIC
    for i, j in enumerate(pick):
        r, c = divmod(i, cols)
        at = (8 + c * (cell + 8), top + r * (ch + 26))
        im.paste(on(fs[j], DARK).resize((cell, ch), how), at)
        d.text((at[0] + 2, at[1] + ch + 3), str(j + first), DIM, font(13))
    if show2:
        y = top + rows * (ch + 26)
        few = [pick[round(i * (len(pick) - 1) / max(1, cols - 1))] for i in range(cols)]
        for c, j in enumerate(few):
            im.paste(on(fs[j], LIGHT).resize((cell, ch), how), (8 + c * (cell + 8), y))
    return im


def step(a: np.ndarray, b: np.ndarray) -> float:
    """How much changes from one frame to the next, in percent of what is drawn."""
    x, y = pre(a), pre(b)
    drawn = max(1.0, float(np.maximum(x[..., 3], y[..., 3]).sum()))
    return float(np.abs(x - y).max(-1).sum()) / drawn * 100


def seam(fs: list[np.ndarray]) -> dict:
    """The jump from the last frame back to the first, next to the usual step between frames."""
    steps = [step(fs[i], fs[i + 1]) for i in range(len(fs) - 1)]
    back = step(fs[-1], fs[0])
    usual = float(np.median(steps)) if steps else 0.0
    ratio = back / usual if usual > 1e-6 else (0.0 if back < 1e-6 else 99.0)
    return {"seam": round(back, 2), "usual": round(usual, 2), "largest": round(max(steps, default=0), 2), "ratio": round(min(ratio, 99), 2)}


def loop_words(s: dict) -> str:
    r = s["ratio"]
    return ("it closes: the step back to the first frame is like any other" if r <= 1.35 else
            "nearly: a slight jump at the seam" if r <= 2 else "it doesn't close: a jump that will be seen") + f" ({s['seam']} against {s['usual']} usually)"
