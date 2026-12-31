"""Measures sounds. Runs only in the child process (foley_worker.py); needs numpy, and ffmpeg for everything but WAV.

What one sound becomes (all times in seconds, all levels in dB below full scale):
  seconds, rate, channels, sampled (only the first, middle and last 20 s of a long one were read), silent
  lead, tail     silence at the start and at the end
  attack         from 10 % to 90 % of its first hit
  ring           from its last loud moment until it is 40 dB quieter (or the file ends: ring_cut)
  held           share of its time that stays within 12 dB of the loudest moment: 1 = goes on evenly, 0 = one short hit
  hits           separate hits
  hit_at         when each of them begins (at most 60; only when the whole sound was read)
  bed, bed_db    only when it begins with a quiet, steady background (hum, hiss): when the first hit ends it, and how far below the peak it lies
  peak, rms, lufs (whole, BS.1770 with gating), lufs_max (its loudest 0.4 s), clipped (share of samples at the limit)
  bright         where the middle of its spectrum lies, Hz
  noise          0 = tones only, 1 = noise only
  bands          share of the power in ten bands
  pitch          Hz, only when it has a clear one
  width          0 = the same on both sides, 1 = two independent sides, above 1 = the sides cancel each other
  seam_jump, seam_ratio, seam_level   what a loop does at its seam: the step from the last to the first sample, the same
                 against the usual step there, and how much louder the start is than the end"""
from __future__ import annotations

import os
import re
import struct
import subprocess
from pathlib import Path

import numpy as np

KINDS = {".wav": "wav", ".mp3": "mp3", ".ogg": "ogg", ".oga": "ogg", ".opus": "ogg", ".flac": "flac", ".aif": "aiff", ".aiff": "aiff", ".m4a": "mov",
         ".wma": "asf", ".mp4": "mov", ".mov": "mov", ".m4v": "mov", ".webm": "matroska", ".mkv": "matroska"}
WHOLE, PART = 60.0, 20.0   # a longer sound is read in three parts of 20 s
EDGES = (20, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000, 96000)
FRAME = 4096
TINY = 1e-12


class Bad(Exception):
    """One plain sentence about one sound."""


def tool(cmd: list[str], feed=None, seconds=280) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(cmd, input=feed, stdin=subprocess.DEVNULL if feed is None else None, capture_output=True, timeout=seconds)
    except FileNotFoundError:
        raise Bad(f"{cmd[0]} is not installed or not in PATH, so this kind of sound can't be read or written here.") from None
    except subprocess.TimeoutExpired:
        raise Bad(f"{cmd[0]} took longer than {seconds} seconds and was stopped.") from None


def said(p) -> str:
    rows = [x.strip() for x in p.stderr.decode("utf-8", "replace").splitlines() if x.strip()]
    return re.sub(r"[A-Za-z]:[\\/].*?(?=: |$)", "the file", rows[-1])[:200] if rows else "no reason given"


def source(path: str) -> list[str]:
    """Only a file, and only as the kind its name says: a playlist dressed up as a sound can't fetch anything."""
    kind = KINDS.get(Path(path).suffix.lower())
    if not kind:
        raise Bad(f"{Path(path).name}: this kind of file is not read as a sound ({', '.join(sorted(KINDS))}).")
    return ["-protocol_whitelist", "file", "-f", kind, "-i", path]


# ---- reading ---------------------------------------------------------------------------------------------------------------
class Wav:
    """A WAV on the disk or in memory. Only what is asked for is read. None of the odd kinds: those go through ffmpeg."""

    def __init__(self, f):
        self.f = f
        head = f.read(12)
        if head[:4] not in (b"RIFF", b"RF64") or head[8:12] != b"WAVE":
            raise ValueError
        f.seek(0, 2)
        size = f.tell()
        at, fmt, long = 12, None, None
        while at + 8 <= size:
            f.seek(at)
            name, n = struct.unpack("<4sI", f.read(8))
            if name == b"ds64":
                long = struct.unpack("<QQ", f.read(16))[1]
            elif name == b"fmt ":
                raw = f.read(min(n, 40))
                kind, self.ch, self.rate, _, self.step, self.bits = struct.unpack("<HHIIHH", raw[:16])
                fmt = struct.unpack("<H", raw[24:26])[0] if kind == 0xFFFE and len(raw) >= 26 else kind
            elif name == b"data":
                self.at = at + 8
                n = long if n == 0xFFFFFFFF and long else n
                self.bytes = min(n, size - self.at) if n not in (0, 0xFFFFFFFF) else size - self.at
                break
            at += 8 + n + (n & 1)
        else:
            raise ValueError
        self.type = {(1, 8): "u1", (1, 16): "<i2", (1, 24): "24", (1, 32): "<i4", (3, 32): "<f4", (3, 64): "<f8"}.get((fmt, self.bits))
        if not self.type or not 1 <= self.ch <= 32 or not 1000 <= self.rate <= 400000 or self.step != self.ch * self.bits // 8:
            raise ValueError
        self.n = self.bytes // self.step
        self.seconds = self.n / self.rate

    def part(self, start=0.0, seconds=None) -> np.ndarray:
        a = min(self.n, max(0, int(round(start * self.rate))))
        n = self.n - a if seconds is None else min(self.n - a, int(round(seconds * self.rate)))
        self.f.seek(self.at + a * self.step)
        raw = self.f.read(n * self.step)
        raw = raw[:len(raw) // self.step * self.step]
        if self.type == "24":
            b = np.frombuffer(raw, np.uint8).reshape(-1, 3)
            x = np.zeros((len(b), 4), np.uint8)
            x[:, 1:] = b
            x = x.reshape(-1).view("<i4").astype(np.float32) / 2147483648
        elif self.type == "u1":
            x = (np.frombuffer(raw, np.uint8).astype(np.float32) - 128) / 128
        else:
            x = np.frombuffer(raw, self.type)
            x = x.astype(np.float32) / {"<i2": 32768, "<i4": 2147483648}.get(self.type, 1)
        x = x.reshape(-1, self.ch)
        return x if np.isfinite(x).all() else np.nan_to_num(x, nan=0.0, posinf=1.0, neginf=-1.0)


def length(path: str) -> float:
    p = tool(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=duration", "-select_streams", "a:0", "-of", "default=nw=1:nk=1", *source(path)], seconds=60)
    found = [float(x) for x in p.stdout.decode("ascii", "replace").split() if re.fullmatch(r"\d+(\.\d+)?", x)]
    if p.returncode or not found:
        raise Bad(f"{Path(path).name} can't be read as a sound: {said(p)}.")
    return max(found)


def decode(path: str, start=0.0, seconds=None, extra=(), rate=None, channels=None) -> tuple[np.ndarray, int]:
    """Through ffmpeg, as 32-bit samples. extra: its own filters."""
    import io
    cmd = ["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "2", *(["-ss", f"{start:.6f}"] if start else []),
           *(["-t", f"{seconds:.6f}"] if seconds is not None else []), *source(path), "-map", "0:a:0", "-vn", *(["-af", ",".join(extra)] if extra else []),
           *(["-ar", str(rate)] if rate else []), *(["-ac", str(channels)] if channels else []), "-c:a", "pcm_f32le", "-f", "wav", "pipe:1"]
    p = tool(cmd)
    if p.returncode:
        raise Bad(f"{Path(path).name} can't be read as a sound: {said(p)}.")
    try:
        w = Wav(io.BytesIO(p.stdout))
    except (ValueError, struct.error):
        raise Bad(f"{Path(path).name} has no sound in it, or none that can be read ({said(p)}).") from None
    return w.part(), w.rate


def parts(path: str, whole=False) -> tuple[list[np.ndarray], int, float]:
    """(the parts that are measured, samples a second, the length of all of it)"""
    if not os.path.isfile(path):
        raise Bad(f"{Path(path).name} is not there any more.")
    if path.lower().endswith(".wav"):
        with open(path, "rb") as f:
            try:
                w = Wav(f)
            except (ValueError, struct.error):
                w = None
            if w is not None:
                if whole or w.seconds <= WHOLE:
                    return [w.part()], w.rate, w.seconds
                return [w.part(a, PART) for a in (0, (w.seconds - PART) / 2, w.seconds - PART)], w.rate, w.seconds
    n = length(path)
    if whole or n <= WHOLE:
        most = n + 5 if whole else WHOLE + 5
        x, rate = decode(path, seconds=most)   # its header may claim less than there is
        if len(x) / rate > most - 1:
            raise Bad(f"{Path(path).name} says it is {n:.0f} seconds long, but it is longer. Save it again with another program.")
        return [x], rate, len(x) / rate
    got = [decode(path, a, PART) for a in (0, (n - PART) / 2, n - PART)]
    return [x for x, _ in got], got[0][1], n


# ---- loudness --------------------------------------------------------------------------------------------------------------
def _biquad(kind: str, f0: float, q: float, rate: int, gain=0.0):
    k = np.tan(np.pi * min(f0, rate * 0.45) / rate)
    if kind == "shelf":
        vh = 10 ** (gain / 20)
        vb = vh ** 0.4996667741545416
        a0 = 1 + k / q + k * k
        return ((vh + vb * k / q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / q + k * k) / a0), (1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0)
    a0 = 1 + k / q + k * k
    return (1.0, -2.0, 1.0), (1.0, 2 * (k * k - 1) / a0, (1 - k / q + k * k) / a0)


def weighted(x: np.ndarray, rate: int) -> np.ndarray:
    """K-weighting (BS.1770), done on the spectrum: the same loudness, without a loop over the samples."""
    n = len(x) + rate // 4
    size = 1 << int(np.ceil(np.log2(n)))
    size = next(s for s in (size * 9 // 16, size * 5 // 8, size * 3 // 4, size) if s >= n) if size > 4096 else size
    z = np.exp(-2j * np.pi * np.fft.rfftfreq(size))
    h = np.ones(len(z), np.complex128)
    for b, a in (_biquad("shelf", 1681.974450955533, 0.7071752369554196, rate, 3.999843853973347), _biquad("high", 38.13547087602444, 0.5003270373238773, rate)):
        h *= (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)
    h = h.astype(np.complex64)
    out = np.empty_like(x)
    for c in range(x.shape[1]):
        out[:, c] = np.fft.irfft(np.fft.rfft(x[:, c], size) * h, size)[:len(x)]
    return out


def blocks(x: np.ndarray, rate: int) -> np.ndarray:
    """The power of every 0.4 s, one each 0.1 s. One channel counts as played on both sides."""
    y = weighted(x[:, :2], rate)
    p = np.square(y, dtype=np.float32).sum(axis=1) * (2 if x.shape[1] == 1 else 1)
    hop = rate // 10
    n = max(4, -(-len(p) // hop))
    tenth = np.zeros(n)
    tenth[:-(-len(p) // hop)] = np.add.reduceat(p, np.arange(0, len(p), hop), dtype=np.float64)
    c = np.concatenate([[0.0], np.cumsum(tenth)])
    whole = max(1, len(p) // hop - 3)   # only blocks that are full, but always one
    return (c[4:] - c[:-4])[:whole] / (4 * hop)


def db(p) -> float:
    return float(-0.691 + 10 * np.log10(max(float(p), TINY)))


def loudness(power: np.ndarray) -> tuple[float, float]:
    """(of all of it, of its loudest 0.4 s) in LUFS."""
    top = db(power.max())
    some = power[power > 10 ** ((-70 + 0.691) / 10)]
    if not len(some):
        return top, top
    some = some[some > some.mean() * 0.1]
    return db(some.mean()), top


# ---- the measuring ---------------------------------------------------------------------------------------------------------
def level(x: np.ndarray, rate: int, ms=1.0) -> np.ndarray:
    """The highest sample of every millisecond."""
    hop = max(1, int(rate * ms / 1000))
    a = np.abs(x).max(axis=1)
    return np.maximum.reduceat(a, np.arange(0, len(a), hop)) if len(a) else np.zeros(1, np.float32)


def _attack(e: np.ndarray) -> float:
    """e: 1 ms peaks. The level is held for 12 ms, so the swings of a deep tone don't count as a rise."""
    held = np.lib.stride_tricks.sliding_window_view(np.concatenate([np.zeros(11, e.dtype), e]), 12).max(axis=1)
    top = held.max()
    half = int(np.argmax(held >= top * 0.5))
    full = int(np.argmax(held >= top * 0.9))
    gap = np.flatnonzero(held[half:full] < top * 0.2)   # the loudest hit is a later one: the first counts
    high = held[half:half + gap[0]].max() if len(gap) else top
    below = np.flatnonzero(held[:half + 1] < high * 0.1)
    a = int(below[-1]) if len(below) else 0
    return int(np.argmax(held[a:] >= high * 0.9)) / 1000


def _hits(e: np.ndarray) -> list[float]:
    """When each separate hit begins, in seconds. What rings into the next one, or follows within 50 ms, counts as one."""
    top, at, quiet = e.max(), [], 99
    k = len(e) // 10
    for i, v in enumerate(e[:k * 10].reshape(k, 10).max(axis=1) if k else []):
        if v >= top * 0.2:
            if quiet >= 5:
                at.append((i * 10 + int(np.argmax(e[i * 10:i * 10 + 10] >= top * 0.2))) / 1000)
            quiet = 0
        elif v < top * 0.05:
            quiet += 1
    return at or [int(np.argmax(e)) / 1000]


def bed(e: np.ndarray) -> tuple[float, float]:
    """(when the first hit begins, how many dB the quiet background before it lies below the peak), or (0, 0). e: 1 ms peaks.
    Only a steady one, 35 dB or more below the peak, that a sudden hit ends: what swells up, or plays softly, belongs to the sound."""
    k = len(e) // 40
    if k < 4:
        return 0.0, 0.0
    w = 20 * np.log10(np.maximum(e[:k * 40].reshape(k, 40).max(axis=1), 1e-6))   # 40 ms hold one swing of 25 Hz
    usual, top = float(np.median(w[:3])), float(w.max())
    n = int(np.argmax(w > usual + 8)) if (w > usual + 8).any() else 0
    if n < 2 or usual > top - 35 or w[n:n + 3].max() < usual + 25:
        return 0.0, 0.0
    high = e[:n * 40].max() * 1.5
    return (n * 40 + int(np.argmax(e[n * 40:] > high))) / 1000, round(top - usual, 1)


def _frames(m: np.ndarray, most=160) -> np.ndarray:
    if len(m) < FRAME:
        m = np.pad(m, (0, FRAME - len(m)))
    n = 1 + (len(m) - FRAME) // (FRAME // 2)
    at = np.unique(np.linspace(0, n - 1, min(n, most)).astype(int)) * (FRAME // 2)
    return m[at[:, None] + np.arange(FRAME)]


def _spectrum(m: np.ndarray, rate: int) -> dict:
    w = np.hanning(FRAME).astype(np.float32)
    f = _frames(m)
    p = np.square(np.abs(np.fft.rfft(f * w, axis=1))).astype(np.float64)
    hz = np.fft.rfftfreq(FRAME, 1 / rate)
    p[:, hz < 20] = 0
    e = p.sum(axis=1)
    if e.sum() <= TINY:
        return {"bright": None, "noise": None, "bands": [0] * (len(EDGES) - 1)}
    # between power and size: by power a faint hiss would not count at all, by size it would outweigh a loud tone
    mag = np.power(p, 0.75)
    middle = (mag * hz).sum(axis=1) / np.maximum(mag.sum(axis=1), TINY)
    total = p.sum(axis=0)
    bands = [float(total[(hz >= a) & (hz < b)].sum() / total.sum()) for a, b in zip(EDGES, EDGES[1:])]
    # noise: how even the spectrum is inside each octave, where the power is. A tone stands out, noise doesn't.
    flat, share, a = 0.0, 0.0, 88.0
    while a * 2 < min(rate / 2, 16000):
        s = p[:, (hz >= a) & (hz < a * 2)] + 1e-15 * e.max()
        mean = s.mean(axis=1)
        f_db = 10 * (np.log10(s).mean(axis=1) - np.log10(mean))
        flat, share, a = flat + float((f_db * mean * s.shape[1]).sum()), share + float((mean * s.shape[1]).sum()), a * 2
    return {"bright": float((middle * e).sum() / e.sum()), "noise": float(np.clip((flat / max(share, TINY) + 20) / 17, 0, 1)), "bands": [round(b, 4) for b in bands]}


def _pitch(m: np.ndarray, rate: int) -> float | None:
    """McLeod's way: how well the sound fits on itself, moved by one swing. Only when most of its loud parts agree."""
    n = min(FRAME * 2 if rate > 50000 else FRAME, len(m))
    if n < rate // 100:
        return None
    k = max(1, len(m) // (n // 2) - 1)
    starts = np.unique(np.linspace(0, max(0, len(m) - n), min(k, 200)).astype(int))
    power = np.array([float(np.square(m[s:s + n]).sum()) for s in starts])
    good = starts[np.argsort(-power)[:8]]
    good = [s for s, p in zip(good, np.sort(power)[::-1]) if p > power.max() * 0.03]
    found = []
    for s in good:
        x = m[s:s + n].astype(np.float64)
        x = x - x.mean()
        r = np.fft.irfft(np.square(np.abs(np.fft.rfft(x, 2 * n))))[:n]
        c = np.concatenate([[0], np.cumsum(x * x)])
        lag = np.arange(n)
        both = c[n - lag] + (c[n] - c[lag])
        fit = 2 * r / np.maximum(both, TINY)
        most = min(int(rate / 40), int(n * 0.6))
        below = np.flatnonzero(fit[:most] < 0)
        if not len(below) or most - below[0] < 3:
            continue
        a = max(int(below[0]), int(rate / 4500))
        z = fit[a:most]
        if len(z) < 3:
            continue
        tops = np.flatnonzero((z[1:-1] > z[:-2]) & (z[1:-1] >= z[2:])) + 1
        if not len(tops) or z[tops].max() < 0.82:
            continue
        t = int(tops[np.argmax(z[tops] >= z[tops].max() * 0.93)]) + a
        l, mid, h = fit[t - 1], fit[t], fit[min(t + 1, n - 1)]
        d = l - 2 * mid + h
        found.append(rate / (t + (0.5 * (l - h) / d if abs(d) > TINY else 0)))
    if len(found) < max(1, (len(good) + 1) // 2):
        return None
    mid = float(np.median(found))
    return mid if np.mean([abs(f / mid - 1) < 0.04 for f in found]) >= 0.6 else None


def measure(some: list[np.ndarray], rate: int, seconds: float) -> dict:
    first, last = some[0], some[-1]
    out = {"seconds": round(seconds, 4), "rate": rate, "channels": first.shape[1], "sampled": len(some) > 1, "silent": False}
    if not len(first):
        raise Bad("There is no sound in it: the file has a length of 0.")
    peak = max(float(np.abs(x).max()) for x in some)
    if peak < 3e-5:
        return {**out, "silent": True, "peak": -90.0, "lead": round(seconds, 4), "tail": 0.0}
    e = [level(x, rate) for x in some]
    floor = max(0.0001, peak * 0.00316)   # 50 dB below its peak, so a quiet copy measures like the loud one
    a = next((np.flatnonzero(v > floor) for v in e[:1]), [])
    b = np.flatnonzero(e[-1] > floor)
    lead = float(a[0]) / 1000 if len(a) else len(e[0]) / 1000
    tail = (len(e[-1]) - 1 - float(b[-1])) / 1000 if len(b) else len(e[-1]) / 1000
    z = e[-1]
    near = np.flatnonzero(z >= max(z.max(), TINY) * 0.5)
    still = np.flatnonzero(z >= max(z.max() * 0.01, 0.0001))
    ring = max(0.0, float(still[-1] - near[-1]) / 1000) if len(still) else 0.0
    body = np.concatenate(e)
    on = np.flatnonzero(body > floor)
    body = body[on[0]:on[-1] + 1]
    k = max(1, len(body) // 10)
    tens = body[:k * 10].reshape(k, -1).max(axis=1) if len(body) >= 10 else body
    power = np.concatenate([blocks(x, rate) for x in some])
    lufs, top = loudness(power)
    out.update(lead=round(lead, 3), tail=round(tail, 3), attack=round(_attack(e[0][int(lead * 1000):] if len(a) else e[0]), 3), ring=round(ring, 3),
               ring_cut=bool(len(still) and tail < 0.003 and z[-1] > z.max() * 0.03), held=round(float((tens >= body.max() * 0.25).mean()), 3),
               hits=len(at := _hits(e[0])), peak=round(20 * np.log10(peak), 2) + 0.0,
               rms=round(10 * np.log10(max(np.mean([float(np.square(x, dtype=np.float32).mean()) for x in some]), TINY)), 2),
               lufs=round(lufs, 2), lufs_max=round(top, 2),
               clipped=round(float(np.mean([(np.abs(x) >= 0.9995).mean() for x in some])), 6))
    if len(e) == 1:
        out["hit_at"] = [round(v, 3) for v in at[:60]]
    begins, below = bed(e[0])
    if begins > lead + 0.03:
        out.update(bed=round(begins, 3), bed_db=below)
    mono = [x[:, :2].mean(axis=1) for x in some]
    if first.shape[1] > 1 and max(np.abs(m).max() for m in mono) < peak * 0.02:
        mono = [x[:, 0] for x in some]   # the sides cancel each other: one of them, or there is nothing to measure
    whole = np.concatenate(mono) if len(mono) > 1 else mono[0][int(lead * rate):max(int(lead * rate) + 64, len(mono[0]) - int(tail * rate))]
    out.update({k: round(v, 3) if isinstance(v, float) else v for k, v in _spectrum(whole, rate).items()})
    p = _pitch(whole, rate)
    out["pitch"] = round(p, 1) if p else None
    if first.shape[1] > 1:
        ps = pm = 0.0
        for x in some:
            ps += float(np.square((x[:, 0] - x[:, 1]) / 2).sum())
            pm += float(np.square((x[:, 0] + x[:, 1]) / 2).sum())
        out["width"] = round(2 * ps ** 0.5 / max(ps ** 0.5 + pm ** 0.5, TINY), 3)
    else:
        out["width"] = 0.0
    n = max(2, min(rate // 50, len(first) // 2, len(last) // 2))
    jump = float(np.abs(first[0] - last[-1]).max())
    step = float(np.quantile(np.concatenate([np.abs(np.diff(first[:n], axis=0)).ravel(), np.abs(np.diff(last[-n:], axis=0)).ravel()]), 0.95))
    n = max(1, min(rate // 20, len(first)))

    def loud(x):
        return 10 * np.log10(max(float(np.square(x).mean()), 1e-9))
    out.update(seam_jump=round(jump, 4), seam_ratio=round(jump / max(step, 1e-4), 1), seam_level=round(loud(first[:n]) - loud(last[-n:]), 1))
    return out


def one(path: str) -> dict:
    some, rate, seconds = parts(path)
    return measure(some, rate, seconds)
