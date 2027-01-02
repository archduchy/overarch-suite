"""Shared by every picture tool. Runs only in the child process (worker.py): opening pictures safely, backgrounds, labels,
and the pages the results are drawn on. Needs Pillow and numpy."""
from __future__ import annotations

import json
import math
import os
import re
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

FORMATS = ["PNG", "JPEG", "WEBP", "GIF", "BMP", "TGA", "TIFF"]
MOST_PIXELS = 17_000_000    # one picture (4096 x 4096), 68 MB once open
PAGE_W, PAGE_H = 1900, 1900  # a result page never gets larger, so a session can still look at it whole
PAGE, PANEL, LINE, INK, DIM, BAD, GOOD, MARK = ("#17181c", "#22242a", "#3a3d46", "#f1f2f5", "#a3a8b4", "#ff7a6b", "#79d29a", "#ffc24d")
DARK, LIGHT = "#16181f", "#eceef2"
PAD = 24
Image.MAX_IMAGE_PIXELS = None  # checked by hand below, with a sentence that says what to do


class Bad(Exception):
    """One plain sentence about one file or one input. Everything else goes on."""


class Out:
    """What the parent moves into place once everything worked."""

    def __init__(self, folder: str, loose=False):
        self.folder, self.files, self.loose = Path(folder), [], loose

    def path(self, tag: str = "", ext: str = "png", show=True, name: str = "") -> str:
        """tag: added to the result's name ("-p2"). name: a file of its own inside the result folder."""
        p = self.folder / f"{len(self.files):04d}.{ext}"
        self.files.append({"staged": str(p), "tag": tag, "ext": ext, "show": show, "name": name})
        return str(p)

    def picture(self, im: Image.Image, tag: str = "", show=True, name: str = "") -> None:
        im.save(self.path(tag, "png", show, name), compress_level=6)

    def page(self, im: Image.Image, tag: str = "", name: str = "") -> None:
        """A page to look at. Over a megabyte it would not be shown to the session, so then it becomes a JPEG if nobody named the file."""
        self.picture(im, tag, True, name)
        f = self.files[-1]
        if self.loose and os.path.getsize(f["staged"]) > 950_000:
            os.remove(f["staged"])
            f["staged"], f["ext"] = f["staged"][:-3] + "jpg", "jpg"
            for q in (93, 85, 75):
                im.convert("RGB").save(f["staged"], quality=q, subsampling=0)
                if os.path.getsize(f["staged"]) <= 950_000:
                    break


# ---- pictures ------------------------------------------------------------------------------------------------------------
def name_of(path: str) -> str:
    return Path(path).name


def opened(path: str) -> Image.Image:
    """Only the header is read here."""
    try:
        im = Image.open(path, formats=FORMATS)
    except FileNotFoundError:
        raise Bad(f"{name_of(path)} is not there.") from None
    except Exception:
        raise Bad(f"{name_of(path)} can't be opened as a picture (PNG, JPEG, WebP, GIF, BMP, TGA or TIFF).") from None
    if im.width * im.height > MOST_PIXELS:
        raise Bad(f"{name_of(path)} has {im.width} x {im.height} px; {MOST_PIXELS // 1_000_000} million pixels is the most. Give a smaller copy.")
    return im


def as_rgba(im: Image.Image) -> Image.Image:
    if im.mode in ("I;16", "I;16B", "I;16L", "I"):
        im = Image.fromarray((np.asarray(im).astype(np.uint32) >> 8).clip(0, 255).astype(np.uint8))
    return im if im.mode == "RGBA" else im.convert("RGBA")


def open_rgba(path: str) -> Image.Image:
    im = opened(path)
    try:
        im.load()
        return as_rgba(ImageOps.exif_transpose(im))
    except Bad:
        raise
    except Exception as e:
        raise Bad(f"{name_of(path)} is damaged and can't be read ({type(e).__name__}).") from None


def resize(im: Image.Image, w: int, h: int, pixel=False) -> Image.Image:
    """Clean at see-through edges: the colour is weighted with its alpha. pixel: hard pixels, for pixel art."""
    w, h = max(1, round(w)), max(1, round(h))
    if (w, h) == im.size:
        return im
    if pixel:
        return im.resize((w, h), Image.NEAREST)
    if im.mode != "RGBA":
        return im.resize((w, h), Image.LANCZOS)
    return im.convert("RGBa").resize((w, h), Image.LANCZOS if w < im.width else Image.BICUBIC).convert("RGBA")


def fit(im: Image.Image, w: int, h: int, pixel=False, grow=True) -> Image.Image:
    k = min(w / im.width, h / im.height)
    if not grow:
        k = min(k, 1)
    if pixel and k > 1:
        n = math.ceil(k - 0.001)  # hard pixels first, then down to the size wanted: crisp, and as large as the others
        im, k = resize(im, im.width * n, im.height * n, True), k / n
    return resize(im, im.width * k, im.height * k)


def few_colours(im: Image.Image, most=64) -> bool:
    """Pixel art, so it is shown with hard pixels when it is made larger."""
    return max(im.size) <= 256 and im.getcolors(most) is not None


def weight(im: Image.Image) -> np.ndarray:
    """How much is there at each pixel, 0 to 1: alpha, or the distance from the ground colour when nothing is see-through."""
    a = np.asarray(im.getchannel("A"))
    if a.min() < 250:
        return a.astype(np.float32) / 255
    rgb = np.asarray(im)[..., :3]
    g = np.median(np.stack([rgb[0, 0], rgb[0, -1], rgb[-1, 0], rgb[-1, -1]]), axis=0).astype(np.int16)
    out = np.empty(rgb.shape[:2], dtype=np.float32)
    for y in range(0, len(rgb), 256):  # in strips, for the memory
        out[y:y + 256] = (np.abs(rgb[y:y + 256].astype(np.int16) - g).max(axis=2) * np.float32(2 / 255)).clip(0, 1)
    return out


def solid(im: Image.Image) -> bool:
    return im.getchannel("A").getextrema()[0] >= 250


def box_of(w: np.ndarray, least=0.06):
    """The box round what is drawn (left, top, right, bottom), or None when it is empty."""
    m = w > least
    ys, xs = np.flatnonzero(m.any(axis=1)), np.flatnonzero(m.any(axis=0))
    return (int(xs[0]), int(ys[0]), int(xs[-1]) + 1, int(ys[-1]) + 1) if len(xs) else None


# ---- colour --------------------------------------------------------------------------------------------------------------
def rgb_of(colour: str) -> tuple[int, int, int]:
    c = {"dark": DARK, "light": LIGHT, "black": "#000000", "white": "#ffffff", "grey": "#808080"}.get(colour.lower(), colour)
    m = re.fullmatch(r"#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})", c)
    if not m:
        raise Bad(f"“{colour[:40]}” is not a colour. Write it as #rrggbb.")
    h = m[1] if len(m[1]) == 6 else "".join(x * 2 for x in m[1])
    return int(h[:2], 16), int(h[2:4], 16), int(h[4:], 16)


def hex_of(c) -> str:
    return "#%02x%02x%02x" % tuple(int(round(float(x))) for x in c[:3])


def linear(rgb: np.ndarray) -> np.ndarray:
    c = np.asarray(rgb, dtype=np.float32) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def luminance(rgb) -> np.ndarray:
    return linear(rgb) @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def lightness(rgb) -> np.ndarray:
    """L* from 0 (black) to 100 (white)."""
    y = luminance(rgb)
    return np.where(y > 0.008856, 116 * np.cbrt(y) - 16, 903.3 * y)


def oklab(rgb) -> np.ndarray:
    m1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
                   [0.0883024619, 0.2817188376, 0.6299787005]], dtype=np.float32)
    m2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
                   [0.0259040371, 0.7827717662, -0.8086757660]], dtype=np.float32)
    return np.cbrt(linear(rgb) @ m1.T) @ m2.T


def ratio(a, b) -> np.ndarray:
    """The contrast of two luminances as WCAG counts it, 1 to 21."""
    a, b = np.asarray(a, dtype=np.float32), np.asarray(b, dtype=np.float32)
    return (np.maximum(a, b) + 0.05) / (np.minimum(a, b) + 0.05)


# ---- grounds -------------------------------------------------------------------------------------------------------------
@lru_cache(maxsize=4)
def _ground_picture(path: str) -> Image.Image:
    im = open_rgba(path).convert("RGB")
    im.thumbnail((1920, 1920), Image.LANCZOS)
    return im


def ground(spec: str, w: int, h: int) -> Image.Image:
    """A colour, "checker", or a picture that fills the place."""
    if spec == "checker":
        s = 10
        y, x = np.ogrid[:h, :w]
        g = np.where(((x // s) + (y // s)) % 2, 150, 190).astype(np.uint8)
        return Image.merge("RGBA", [Image.fromarray(g)] * 3 + [Image.new("L", (w, h), 255)])
    if re.search(r"[\\/]", spec):
        im = _ground_picture(spec)
        k = max(w / im.width, h / im.height)
        im = im.resize((max(w, round(im.width * k)), max(h, round(im.height * k))), Image.LANCZOS)
        x, y = (im.width - w) // 2, (im.height - h) // 2
        return im.crop((x, y, x + w, y + h)).convert("RGBA")
    return Image.new("RGBA", (w, h), rgb_of(spec) + (255,))


def ground_name(spec: str) -> str:
    return name_of(spec) if re.search(r"[\\/]", spec) else {DARK: "dark", LIGHT: "light"}.get(spec, spec)


# ---- drawing -------------------------------------------------------------------------------------------------------------
@lru_cache(maxsize=32)
def font(size: int, bold=False):
    d = os.path.join(os.environ.get("SYSTEMROOT", r"C:\Windows"), "Fonts")
    for n in (("segoeuib.ttf", "arialbd.ttf") if bold else ("segoeui.ttf", "arial.ttf")):
        try:
            return ImageFont.truetype(os.path.join(d, n), size)
        except OSError as e:
            log(f"{n}: {e}")
    return ImageFont.load_default(size)


def short(text: str, f, width: float) -> str:
    text = " ".join(str(text).split())
    if f.getlength(text) <= width:
        return text
    lo, hi = 0, len(text)
    while lo < hi:
        mid = (lo + hi + 1) // 2
        lo, hi = (mid, hi) if f.getlength(text[:mid].rstrip() + "…") <= width else (lo, mid - 1)
    return text[:lo].rstrip() + "…"


def wrap(text: str, f, width: float, most=99) -> list[str]:
    rows, cur = [], ""
    for word in str(text).split():
        if cur and f.getlength(cur + " " + word) > width:
            rows.append(cur)
            cur = word
        else:
            cur = f"{cur} {word}".strip()
    rows.append(cur)
    if len(rows) > most:
        rows = rows[:most - 1] + [" ".join(rows[most - 1:])]
    return [short(r, f, width) for r in rows if r]


class Sheet:
    """A page to draw on: a title, a line below it, then whatever a tool puts there."""

    def __init__(self, w: int, h: int, title: str, sub: str = ""):
        self.im = Image.new("RGBA", (max(int(w), 480), int(h)), PAGE)
        self.d = ImageDraw.Draw(self.im)
        self.text(PAD, 16, title, 24, bold=True, width=self.im.width - 2 * PAD)
        if sub:
            self.text(PAD, 50, sub, 15, DIM, width=self.im.width - 2 * PAD)

    TOP = 88

    def text(self, x, y, s, size=15, fill=INK, bold=False, width=None, anchor="la") -> None:
        f = font(size, bold)
        self.d.text((x, y), short(s, f, width) if width else s, font=f, fill=fill, anchor=anchor)

    def put(self, im: Image.Image, x: int, y: int, w: int | None = None, h: int | None = None, spec: str | None = None) -> None:
        """im in the middle of a w x h place at x, y; spec draws the ground first."""
        w, h = w or im.width, h or im.height
        if spec is not None:
            self.im.paste(ground(spec, w, h), (x, y))
        self.im.alpha_composite(as_rgba(im), (x + (w - im.width) // 2, y + (h - im.height) // 2))

    def frame(self, x, y, w, h, colour=LINE, width=1) -> None:
        self.d.rectangle((x - width, y - width, x + w + width - 1, y + h + width - 1), outline=colour, width=width)

    def done(self) -> Image.Image:
        return self.im.convert("RGB")


def grey(im: Image.Image) -> Image.Image:
    a = im.getchannel("A")
    return Image.merge("RGBA", [im.convert("RGB").convert("L")] * 3 + [a])


def shape(im: Image.Image, colour=(0, 0, 0)) -> Image.Image:
    a = Image.fromarray((weight(im) * 255).astype(np.uint8))
    out = Image.new("RGBA", im.size, colour + (0,))
    out.putalpha(a)
    return out


# ---- words ---------------------------------------------------------------------------------------------------------------
def num(v: float, digits=1) -> str:
    s = f"{float(v):.{digits}f}"
    return s.rstrip("0").rstrip(".") if "." in s else s


def many(n: int, one: str, more: str = "") -> str:
    return f"{n} {one if n == 1 else more or one + 's'}"


def listed(rows: list[str], detail: bool, most=14, chars=1500) -> list[str]:
    """The first rows, and how many are left out. detail shows them all."""
    if detail:
        return rows
    out, n = [], 0
    for r in rows:
        if len(out) >= most or n + len(r) > chars:
            return out + [f"... and {len(rows) - len(out)} more (detail: true, or in data)."]
        out.append(r)
        n += len(r)
    return out


def log(text: str) -> None:
    print(text, file=sys.stderr, flush=True)


# ---- the child process -----------------------------------------------------------------------------------------------------
def answer(req: dict, parts: dict, less: str) -> dict:
    """One request of a worker. parts: {tool: its file}; less: what to take less of when the memory runs out."""
    out = Out(req["staging"], not req["args"].get("to"))
    try:
        if req["tool"] not in parts:
            raise Bad("There is no such tool.")
        r = getattr(__import__(parts[req["tool"]]), req["tool"])(req["args"], out)
    except Bad as e:
        return {"refused": str(e)}
    except MemoryError:
        return {"refused": less}
    return {**r, "files": out.files}


def plain(v):
    """numpy's numbers as plain ones."""
    return v.tolist() if hasattr(v, "tolist") else str(v)


def serve(answer, problem: str = "") -> None:
    """problem: something the caller has to be told with the answer."""
    done = answer(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    if problem and "text" in done:
        done["problems"].append(problem)
    sys.stdout.buffer.write(json.dumps(done, ensure_ascii=False, default=plain).encode("utf-8"))
