"""Draws a board out of the list commons_look.mjs made. Runs only as a child (python -I), with one JSON on its input:
{"list", "region", "back", "width", "file"}. Needs Pillow. Prints one JSON answer."""
from __future__ import annotations

import json
import math
import sys
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont, ImageOps

FONTS = "C:/Windows/Fonts/"
Image.MAX_IMAGE_PIXELS = None  # Commons lets no picture over 8192 x 4096 onto a board; checked again below


@lru_cache(maxsize=256)
def font(size: int, bold=False, emoji=False):
    for f in (["seguiemj.ttf"] if emoji else ["segoeuib.ttf", "arialbd.ttf"] if bold else ["segoeui.ttf", "arial.ttf"]):
        try:
            return ImageFont.truetype(FONTS + f, max(4, size))
        except OSError as e:
            print(f"{f}: {e}", file=sys.stderr)
    return ImageFont.load_default(max(4, size))


def rgb(c: str, a=1.0):
    return (int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16), round(255 * max(0.0, min(1.0, a))))


def wrap(text: str, f, room: float) -> list[str]:
    out = []
    for para in text.split("\n"):
        row = ""
        for word in para.split(" "):
            new = f"{row} {word}" if row else word
            if f.getlength(new) <= room or not row and f.getlength(word) <= room:
                row = new
                continue
            if row:
                out.append(row)
            while f.getlength(word) > room and len(word) > 1:  # one long word
                n = max(1, int(len(word) * room / f.getlength(word)))
                out.append(word[:n])
                word = word[n:]
            row = word
        out.append(row)
    return out


class Board:
    def __init__(self, a: dict):
        x, y, w, h = a["region"]
        big = min(a["width"] / max(w, h), 4)  # pixels for one step of the board
        self.size = max(1, round(w * big)), max(1, round(h * big))
        self.up = 2 if self.size[0] * self.size[1] <= 3_000_000 else 1  # drawn twice as large, for smooth edges
        self.x, self.y, self.s = x, y, big * self.up
        self.im = Image.new("RGB", (self.size[0] * self.up, self.size[1] * self.up), a["back"])
        self.tiny = 0

    def at(self, pts):
        return [((pts[i] - self.x) * self.s, (pts[i + 1] - self.y) * self.s) for i in range(0, len(pts), 2)]

    def box(self, b):
        return (b[0] - self.x) * self.s, (b[1] - self.y) * self.s, b[2] * self.s, b[3] * self.s

    def layer(self, pts, pad, paint, alpha):
        """Paints on a piece of its own when something shines through, else straight onto the board."""
        W, H = self.im.size
        if alpha >= 0.999:
            paint(ImageDraw.Draw(self.im), pts, 1)
            return
        l, t = max(0, int(min(p[0] for p in pts) - pad)), max(0, int(min(p[1] for p in pts) - pad))
        r, b = min(W, int(max(p[0] for p in pts) + pad) + 1), min(H, int(max(p[1] for p in pts) + pad) + 1)
        if r <= l or b <= t:
            return
        mask = Image.new("RGBA", (r - l, b - t))
        paint(ImageDraw.Draw(mask), [(x - l, y - t) for x, y in pts], 1)
        mask.putalpha(mask.getchannel("A").point(lambda v: round(v * alpha)))
        self.im.paste(mask, (l, t), mask)

    def stroke(self, d, pts, c, w, dash=None):
        w = max(1, round(w * self.s))
        if dash:
            on, off, left, show = dash[0] * self.s, dash[1] * self.s, dash[0] * self.s, True
            for (x, y), (X, Y) in zip(pts, pts[1:]):
                far, at = math.hypot(X - x, Y - y), 0.0
                if far > 40 * max(self.im.size):
                    return self.stroke(d, pts, c, w / self.s)
                while at < far:
                    n = min(left, far - at)
                    if show:
                        d.line([(x + (X - x) * at / far, y + (Y - y) * at / far), (x + (X - x) * (at + n) / far, y + (Y - y) * (at + n) / far)], c, w)
                    at, left = at + n, left - n
                    if left <= 1e-6:
                        show = not show
                        left = on if show else off
            return None
        if len(pts) == 1 or all(p == pts[0] for p in pts):
            pts = pts[:1]
        else:
            d.line(pts, c, w, joint="curve")
        if w > 3:
            for x, y in (pts[0], pts[-1]):
                d.ellipse((x - w / 2, y - w / 2, x + w / 2, y + w / 2), c)
        return None

    def poly(self, o):
        pts, line = self.at(o["pts"]), o.get("line")

        def paint(d, p, _):
            if o.get("fill"):
                d.polygon(p, rgb(o["fill"]))
            if line and o.get("w"):
                self.stroke(d, [*p, p[0]], rgb(line), o["w"], o.get("dash"))
        self.layer(pts, o.get("w", 0) * self.s + 2, paint, o.get("a", 1))

    def way(self, o):
        self.layer(self.at(o["pts"]), o["w"] * self.s + 2, lambda d, p, _: self.stroke(d, p, rgb(o["line"]), o["w"], o.get("dash")), o.get("a", 1))

    def img(self, o):
        x, y, w, h = self.box(o["box"])
        W, H = max(1, round(w)), max(1, round(h))
        full = self.im.size
        if x > full[0] or y > full[1] or x + w < 0 or y + h < 0:
            return
        with Image.open(o["file"], formats=["PNG", "JPEG", "WEBP"]) as im:
            if im.size[0] * im.size[1] > 40_000_000:
                raise ValueError("too large")
            im.draft("RGB", (W, H)) if not o["cp"] else None
            im = ImageOps.exif_transpose(im).convert("RGBA")
            if o["cp"]:
                l, t, cw, ch = o["cp"]
                im = im.crop((round(l * im.width), round(t * im.height), max(round(l * im.width) + 1, round((l + cw) * im.width)), max(round(t * im.height) + 1, round((t + ch) * im.height))))
            if max(W, H) > 3 * max(full):  # only a small part of it is seen
                l, t, r, b = max(0, -x), max(0, -y), min(w, full[0] - x), min(h, full[1] - y)
                im = im.crop((int(l / w * im.width), int(t / h * im.height), max(int(l / w * im.width) + 1, int(r / w * im.width)), max(int(t / h * im.height) + 1, int(b / h * im.height))))
                x, y, W, H = x + l, y + t, max(1, round(r - l)), max(1, round(b - t))
            im = im.resize((W, H), Image.LANCZOS)
        if o["ms"]:
            m = Image.new("L", (W, H))
            d, form = ImageDraw.Draw(m), {"triangle": [(.5, 0), (1, 1), (0, 1)], "diamond": [(.5, 0), (1, .5), (.5, 1), (0, .5)], "hexagon": [(.22, 0), (.78, 0), (1, .5), (.78, 1), (.22, 1), (0, .5)],
                                          "star": [(.5 + (.21 if i % 2 else .5) * math.cos(i * math.pi / 5 - math.pi / 2), .52 + 1.04 * (.21 if i % 2 else .5) * math.sin(i * math.pi / 5 - math.pi / 2)) for i in range(10)]}
            if o["ms"] in form:
                d.polygon([(u * W, v * H) for u, v in form[o["ms"]]], 255)
            elif o["ms"] == "ellipse":
                d.ellipse((0, 0, W - 1, H - 1), 255)
            else:
                d.rounded_rectangle((0, 0, W - 1, H - 1), min(W, H) * 0.12, 255)
            im.putalpha(Image.composite(im.getchannel("A"), Image.new("L", (W, H)), m))
        if o["a"] < 1:
            im.putalpha(im.getchannel("A").point(lambda v: round(v * o["a"])))
        self.put(im, x + w / 2 if W == round(w) else x + W / 2, y + h / 2 if H == round(h) else y + H / 2, o["rot"])

    def put(self, im, cx, cy, rot):
        if rot:
            im = im.rotate(-rot, Image.BICUBIC, expand=True)
        self.im.paste(im, (round(cx - im.width / 2), round(cy - im.height / 2)), im)

    def text(self, o):
        x, y, w, h = self.box(o["box"])
        if w < 2 or h < 2:
            return
        bold = bool(o["b"]) or bool(o.get("title"))
        size = o["fs"] * self.s
        if not size:  # it fills its box, as large as fits
            lo, hi = 4, max(5, int(min(h, (o.get("most") or 96) * self.s)))
            while lo < hi:
                m = (lo + hi + 1) // 2
                f = font(m, bold)
                rows = wrap(o["tx"], f, w)
                whole = all(f.getlength(q) <= w for q in o["tx"].split() if len(q) < 30)
                lo, hi = (m, hi) if whole and len(rows) * m * 1.3 <= h and (not o.get("title") or len(rows) == 1) else (lo, m - 1)
            size = lo
        size = int(size)
        if size < 4 * self.up:
            self.tiny += 1
        if size < 4 or size > 4000:
            return
        f, step = font(size, bold), size * 1.3
        rows = wrap(o["tx"], f, w * 1.02)
        tall = len(rows) * step
        top = 0 if o["va"] == "t" or o["al"] == "l" and o["box"][3] < 40 else h - tall if o["va"] == "b" else (h - tall) / 2
        top = max(0, top) if tall > h else top
        H = int(min(max(h, top + tall), 3 * max(self.im.size))) + 4
        turned = o["rot"]
        im = Image.new("RGBA", (max(1, int(w) + 4), H)) if turned or o.get("a", 1) < 1 else None
        d, ox, oy = (ImageDraw.Draw(im), 0, 0) if im else (ImageDraw.Draw(self.im), x, y)
        for i, q in enumerate(rows):
            at = {"l": 0, "c": (w - f.getlength(q)) / 2, "r": w - f.getlength(q)}[o["al"]]
            if -step < oy + top + i * step < (im or self.im).height:
                d.text((ox + at, oy + top + i * step), q, rgb(o["color"]), f)
        if im:
            if o.get("a", 1) < 1:
                im.putalpha(im.getchannel("A").point(lambda v: round(v * o["a"])))
            if turned:
                mx, my = (o["mid"][0] - self.x) * self.s, (o["mid"][1] - self.y) * self.s
                a, dx, dy = math.radians(turned), x + im.width / 2 - mx, y + im.height / 2 - my
                self.put(im, mx + dx * math.cos(a) - dy * math.sin(a), my + dx * math.sin(a) + dy * math.cos(a), turned)
            else:
                self.im.paste(im, (round(x), round(y)), im)

    def label(self, o):
        f = font(int(o["fs"] * self.s))
        x, y = self.at(o["at"])[0]
        l, t, r, b = f.getbbox(o["tx"])
        d, p = ImageDraw.Draw(self.im), 3 * self.s
        d.rectangle((x - (r - l) / 2 - p, y - (b - t) / 2 - p, x + (r - l) / 2 + p, y + (b - t) / 2 + p), o["back"])
        d.text((x, y), o["tx"], o["color"], f, anchor="mm")

    def emoji(self, o):
        x, y, w, h = self.box(o["box"])
        size = int(min(w, h) * 0.75)
        if 4 <= size <= 2000:
            ImageDraw.Draw(self.im).text((x + w / 2, y + h / 2), o["tx"], "#444444", font(size, emoji=True), anchor="mm", embedded_color=True)

    def pin(self, o):
        x, y = self.at(o["at"])[0]
        r, d = 13 * self.up, ImageDraw.Draw(self.im)
        d.ellipse((x - r, y - r, x + r, y + r), "#2f5bff", "#ffffff", 2 * self.up)
        d.text((x, y), str(o["n"]), "#ffffff", font(14 * self.up, True), anchor="mm")


def main():
    a = json.loads(sys.stdin.buffer.read())
    b, bad = Board(a), 0
    for o in a["list"]:
        try:
            getattr(b, {"poly": "poly", "way": "way", "img": "img", "text": "text", "label": "label", "emoji": "emoji", "pin": "pin"}[o["k"]])(o)
        except (OSError, ValueError, SyntaxError, OverflowError, MemoryError):
            bad += 1
    out = b.im if b.up == 1 else b.im.resize(b.size, Image.LANCZOS)
    out.save(a["file"], "PNG", compress_level=6)
    print(json.dumps({"size": out.size, "bad": bad, "tiny": b.tiny}))


main()
