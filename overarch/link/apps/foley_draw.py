"""Pictures of sounds: the wave over time, below it what stands in it from low to high, and the average beside it.
Child process only. The page, the letters and the colours are those of the picture tools (link/pics/w_base.py)."""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw

from w_base import DIM, INK, LINE, PAD, PANEL, Sheet, font, wrap

import foley_words as fw

WAVE, BODY = (84, 160, 255), (150, 200, 255)   # one sound, one hue
RAMP = np.array([(23, 24, 28), (24, 46, 84), (30, 86, 160), (74, 144, 235), (160, 205, 255), (240, 248, 255)], np.float32)   # quiet to loud, one hue
LOW, HIGH = 40.0, 16000.0
TICKS = ((100, "100"), (500, "500"), (1000, "1k"), (2000, "2k"), (5000, "5k"), (10000, "10k"))
FLOOR = -70.0


def _y(hz, h: int):
    return h - 1 - np.log(np.asarray(hz, float) / LOW) / np.log(HIGH / LOW) * (h - 1)


def _steps(seconds: float, w: int) -> list[float]:
    step = next((s for s in (0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600) if seconds / s <= max(2, w / 90)), 1200)
    return [i * step for i in range(int(seconds / step + 1e-6) + 1)]


def _wave(d: ImageDraw.ImageDraw, x: np.ndarray, rate: int, x0: int, y0: int, w: int, h: int, peaks=WAVE, body=BODY, zero=LINE) -> None:
    n = len(x)
    at = np.linspace(0, n, w + 1).astype(int)[:-1]
    at = np.minimum(at, n - 1)
    lo, hi = np.minimum.reduceat(x, at), np.maximum.reduceat(x, at)
    if n < w:   # more pixels than samples
        lo = hi = x[at]
    half = max(int(rate * 0.006), n // w // 2, 1)   # the usual level, over 12 ms at least: less than one swing of a deep tone says nothing
    c = np.concatenate([[0.0], np.cumsum(np.square(x, dtype=np.float64))])
    mid_ = at + n // w // 2
    a_, b_ = np.clip(mid_ - half, 0, n), np.clip(mid_ + half, 0, n)
    rms = np.sqrt((c[b_] - c[a_]) / np.maximum(1, b_ - a_))
    mid = y0 + h / 2
    k = (h / 2 - 1)
    d.line((x0, mid, x0 + w, mid), fill=zero)
    for i in range(w):
        a, b = mid - min(1, hi[i]) * k, mid - max(-1, lo[i]) * k
        d.line((x0 + i, a, x0 + i, max(b, a + 1)), fill=peaks)
        r = min(rms[i], max(abs(lo[i]), abs(hi[i]))) * k
        if r > 1.5:
            d.line((x0 + i, max(a, mid - r), x0 + i, min(b, mid + r)), fill=body)


def _spectra(x: np.ndarray, rate: int, w: int, h: int) -> tuple[np.ndarray, np.ndarray]:
    """(rows x columns in dB below the loudest, the average per row in dB)"""
    size = 2048 if len(x) > 8192 else 512
    big = 4096 if size == 2048 else 2048
    x = np.pad(x, (size // 2, size // 2 + 1))
    at = np.linspace(0, len(x) - size, w).astype(int)
    f = x[at[:, None] + np.arange(size)] * np.hanning(size).astype(np.float32)
    p = np.square(np.abs(np.fft.rfft(f, big, axis=1))).astype(np.float32)
    edge = LOW * (HIGH / LOW) ** ((h - np.arange(h + 1)) / h)   # from the top row down
    bins = np.clip(edge / (rate / big), 0, p.shape[1] - 1)
    c = np.concatenate([np.zeros((w, 1), np.float32), np.cumsum(p, axis=1, dtype=np.float64)], axis=1)
    rows = np.empty((h, w), np.float32)
    for i in range(h):
        a, b = bins[i + 1], bins[i]
        if b - a >= 1.5:
            lo, hi = int(a), int(np.ceil(b))
            rows[i] = (c[:, hi] - c[:, lo]) / (hi - lo)
        else:   # fewer bins than rows down here: in between them
            m = (a + b) / 2
            k = min(int(m), p.shape[1] - 2)
            rows[i] = p[:, k] * (1 - (m - k)) + p[:, k + 1] * (m - k)
    rows[edge[:-1] > rate / 2] = 0
    top = max(float(rows.max()), 1e-12)
    mean = rows.mean(axis=1)
    return 10 * np.log10(np.maximum(rows / top, 1e-9)), 10 * np.log10(np.maximum(mean / max(float(mean.max()), 1e-12), 1e-9))


def panel(im: Image.Image, x: np.ndarray, rate: int, m: dict, box, title: str, side=0) -> None:
    """One sound in box (x, y, w, h). side: the width of the average on the right, 0 = none."""
    X, Y, W, H = box
    d = ImageDraw.Draw(im)
    small, bold = font(13), font(17, True)
    d.rectangle((X, Y, X + W - 1, Y + H - 1), fill=PANEL)
    left, right = X + 52, X + W - 14 - (side + 26 if side else 0)
    w = right - left
    from w_base import short
    d.text((X + 14, Y + 10), short(title, bold, W - 28), font=bold, fill=INK)
    y = Y + 36
    for row in wrap(fw.words(m)[:1].upper() + fw.words(m)[1:] + ".", font(14), W - 28, 2):
        d.text((X + 14, y), row, font=font(14), fill=DIM)
        y += 19
    if m.get("silent"):
        d.text((X + 14, y + 20), "Nothing to draw.", font=small, fill=DIM)
        return
    y += 10
    free = Y + H - 30 - y
    hw = int(free * 0.4)
    hs = free - hw - 12
    peak = 10 ** (m["peak"] / 20)
    _wave(d, x / max(peak, 1e-6), rate, left, y, w, hw)
    d.text((left - 8, y + 2), "wave", font=small, fill=DIM, anchor="ra")
    ys = y + hw + 12
    rows, mean = _spectra(x, rate, w, hs)
    t = np.clip((rows - FLOOR) / -FLOOR, 0, 1) * (len(RAMP) - 1)
    k = np.minimum(t.astype(int), len(RAMP) - 2)
    rgb = RAMP[k] + (RAMP[k + 1] - RAMP[k]) * (t - k)[..., None]
    im.paste(Image.fromarray(rgb.astype(np.uint8)), (left, ys))
    for hz, label in TICKS:
        q = ys + float(_y(hz, hs))
        d.line((left - 5, q, left - 1, q), fill=DIM)
        d.text((left - 8, q), label, font=small, fill=DIM, anchor="rm")
    d.text((left - 8, ys + hs - 1), "Hz", font=small, fill=DIM, anchor="rd")
    seconds = len(x) / rate
    ms = seconds < 0.4
    marks = _steps(seconds, w)
    for i, s in enumerate(marks):
        q = left + s / seconds * (w - 1)
        d.line((q, ys + hs, q, ys + hs + 4), fill=DIM)
        label = f"{s * 1000:g}" if ms else f"{s:g}"
        last = i == len(marks) - 1
        d.text((q, ys + hs + 6), label + ((" ms" if ms else " s") if last else ""), font=small, fill=DIM, anchor="ra" if last and right - q < 24 else "la" if not i else "ma")
    if m.get("bright"):   # where its middle lies
        q = ys + float(_y(min(max(m["bright"], LOW), HIGH), hs))
        d.line((right + 1, q, right + 7, q), fill=INK, width=2)
    if side:
        sx = right + 26
        d.rectangle((sx, ys, sx + side - 1, ys + hs - 1), outline=LINE)
        for v in (-20, -40, -60):
            q = sx + side * (1 + v / -FLOOR)
            d.line((q, ys, q, ys + hs), fill=LINE)
            d.text((q, ys + hs + 6), str(v), font=small, fill=DIM, anchor="ma")
        pts = [(sx + side * (1 + max(v, FLOOR) / -FLOOR) - 1, ys + i) for i, v in enumerate(mean)]
        d.line(pts, fill=WAVE, width=2)
        d.text((sx, ys - 6), "average, dB", font=small, fill=DIM, anchor="ld")
        for i, (k, v) in enumerate((("peak", f"{m['peak']:.1f} dB"), ("loudness", f"{m['lufs']:.1f} LUFS"), ("middle", f"{m['bright'] or 0:,.0f} Hz"))):
            d.text((sx, y + i * 20), k, font=font(14), fill=DIM)
            d.text((sx + side - 1, y + i * 20), v, font=font(14), fill=INK, anchor="ra")


def sheet(sounds: list[tuple], note="") -> Image.Image:
    """sounds: (title, mono samples, rate, measured values)"""
    note = note or "Each wave fills its own height. Below it: low to high, brighter is louder. The white mark at the right is the brightness."
    n = len(sounds)
    if n == 1:
        s = Sheet(1240, 88 + 520 + PAD, "What this sound looks like", note)
        panel(s.im, sounds[0][1], sounds[0][2], sounds[0][3], (PAD, 88, 1240 - 2 * PAD, 520), sounds[0][0], side=230)
        return s.done()
    cols = 2 if n <= 8 else 3
    w, h = (820, 330) if cols == 2 else (600, 300)
    rows = -(-n // cols)
    s = Sheet(PAD + cols * (w + 16) - 16 + PAD, 88 + rows * (h + 16) - 16 + PAD, f"{n} sounds", note)
    for i, (title, x, rate, m) in enumerate(sounds):
        panel(s.im, x, rate, m, (PAD + i % cols * (w + 16), 88 + i // cols * (h + 16), w, h), f"{i + 1}  {title}")
    return s.done()
