"""Cuts, layers, levels and writes sounds. Child process only: numpy for the sum, ffmpeg for reading, pitch, tempo and the file formats."""
from __future__ import annotations

import os
import random
import struct
from pathlib import Path

import numpy as np

import foley_measure as fm
from foley_measure import Bad, decode, said, tool

MOST = 300.0      # seconds of one result
CEILING = -1.0    # dB: no result gets louder than this at its peak
CODECS = {".wav": ["-c:a", "pcm_s16le"], ".flac": ["-c:a", "flac"], ".ogg": ["-c:a", "libvorbis", "-q:a", "6"], ".mp3": ["-c:a", "libmp3lame", "-q:a", "2"]}


def about(path: str) -> tuple[int, int, float]:
    """(samples a second, channels, seconds)"""
    if path.lower().endswith(".wav"):
        with open(path, "rb") as f:
            try:
                w = fm.Wav(f)
                return w.rate, w.ch, w.seconds
            except (ValueError, struct.error):   # a kind of wav that only ffmpeg reads
                pass
    p = tool(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels", "-of", "csv=p=0", *fm.source(path)], seconds=60)
    try:
        rate, ch = p.stdout.decode("ascii", "replace").strip().splitlines()[0].split(",")[:2]
        return int(rate), int(ch), fm.length(path)
    except (IndexError, ValueError):
        raise Bad(f"{Path(path).name} has no sound that can be read.") from None


def take(s: dict, rate: int | None = None, ch: int | None = None) -> tuple[np.ndarray, int]:
    """One source with its own cut, pitch and tempo. s: path, start, end, pitch (semitones), keep_length, speed, low_cut, high_cut."""
    r, c, total = about(s["path"])
    name = Path(s["path"]).name
    a, b = float(s.get("start") or 0), float(s["end"]) if s.get("end") is not None else total
    if a >= total or b <= a:
        raise Bad(f"{name} is {total:.2f} s long, so there is nothing from {a:g} to {b:g} s.")
    if min(b, total) - a > MOST:
        raise Bad(f"{name}: {min(b, total) - a:.0f} s is too much at once, {MOST:.0f} s is the most. Give start and end.")
    rate, ch = rate or min(r, 48000), ch or min(c, 2)
    f = []
    pitch, speed = 2 ** (float(s.get("pitch") or 0) / 12), float(s.get("speed") or 1)
    if pitch != 1 and not s.get("keep_length"):
        f += [f"aresample={r}", f"asetrate={round(r * pitch)}", f"aresample={r}"]
        pitch = 1
    if pitch != 1 or speed != 1:
        f.append(f"rubberband=tempo={speed:.6f}:pitch={pitch:.6f}:transients=crisp:window=short")
    if s.get("low_cut"):
        f.append(f"highpass=f={s['low_cut']}")
    if s.get("high_cut"):
        f.append(f"lowpass=f={s['high_cut']}")
    x, _ = decode(s["path"], a, (min(b, total) - a) if s.get("end") is not None or a else None, f, rate, ch)
    if not len(x):
        raise Bad(f"{name}: nothing came out of that part.")
    x = np.array(x)
    # a cut in the middle of a swing clicks: 3 ms are faded there
    n = min(int(rate * 0.003), len(x) // 4)
    if n > 1 and a > 0:
        x[:n] *= np.linspace(0, 1, n, dtype=np.float32)[:, None]
    if n > 1 and b < total - 0.001:
        x[-n:] *= np.linspace(1, 0, n, dtype=np.float32)[:, None]
    return x, rate


def trimmed(x: np.ndarray, rate: int) -> tuple[np.ndarray, str]:
    """Without the silence at both ends, and without a quiet steady background before the first hit. And what was cut, in words."""
    peak = float(np.abs(x).max()) if len(x) else 0
    if peak < 3e-5:
        raise Bad("There is only silence in it.")
    on = np.flatnonzero(np.abs(x).max(axis=1) > max(0.0001, peak * 0.00316))
    a, b, n = max(0, int(on[0]) - rate // 1000), min(len(x), int(on[-1]) + rate // 200), len(x)
    begins, below = fm.bed(fm.level(x, rate))
    hum = begins * rate > a + 0.03 * rate
    a = int((begins - 0.003) * rate) if hum else a
    told = f"{(n - b if hum else n - b + a) / rate:.3f} s of silence cut off" + (f"; {a / rate:.3f} s of quiet background before the first hit cut off as well (hum or hiss, {below:.0f} dB below the peak; start and end instead of trim keep it)" if hum else "")
    x = x[a:b].copy()
    n = min(rate // 1000, len(x) // 4)
    if n > 1 and a:
        x[:n] *= np.linspace(0, 1, n, dtype=np.float32)[:, None]
    n = min(rate // 200, len(x) // 4)
    if n > 1:
        x[-n:] *= np.linspace(1, 0, n, dtype=np.float32)[:, None]
    return x, told


def fade(x: np.ndarray, rate: int, first=0.0, last=0.0) -> None:
    for sec, end in ((first, False), (last, True)):
        n = min(len(x), int(rate * (sec or 0)))
        if n > 1:
            k = np.sin(np.linspace(0, np.pi / 2, n, dtype=np.float32))[:, None]
            if end:
                x[-n:] *= k[::-1]
            else:
                x[:n] *= k


def loud(x: np.ndarray, rate: int, how: str) -> float:
    whole, top = fm.loudness(fm.blocks(x, rate))
    return whole if how == "whole" else top


def peak_db(x: np.ndarray) -> float:
    return 20 * float(np.log10(max(float(np.abs(x).max()), 1e-6)))


def safe_gain(x: np.ndarray, want: float) -> tuple[float, str]:
    """The gain that is possible without clipping, and a sentence when it is less than wanted. A sound that already stands above
    the ceiling is not made quieter for that alone, only never louder."""
    p = peak_db(x)
    room = max(0.0, CEILING - p) if p <= 0 else CEILING - p
    if want > room + 0.05:
        return room, f"{want - room:.1f} dB less than asked: louder than that its peaks would clip"
    return want, ""


def level_to(x: np.ndarray, rate: int, target, how: str, gain=0.0) -> tuple[float, str]:
    want = float(gain or 0) + (target - loud(x, rate, how) if target is not None else 0)
    g, why = safe_gain(x, want)
    if want <= 0 and not why and target is None and gain == 0:
        return 0.0, ""
    x *= 10 ** (g / 20)
    return g, why


def limited(x: np.ndarray, rate: int, gain: float) -> float:
    """Makes x louder by gain dB and turns down only the few milliseconds around peaks above the ceiling. How much at most, in dB."""
    x *= 10 ** (gain / 20)
    hop, top = max(1, rate // 1000), 10 ** (CEILING / 20)
    peaks = np.maximum.reduceat(np.abs(x).max(axis=1), np.arange(0, len(x), hop))
    need = np.minimum(1, top / np.maximum(peaks, 1e-9))
    if need.min() >= 1:
        return 0.0
    wide = np.lib.stride_tricks.sliding_window_view(np.pad(need, 20, mode="edge"), 21).min(axis=1)   # 10 ms before and after
    soft = np.convolve(wide, np.ones(21) / 21, "valid")
    x *= np.interp(np.arange(len(x)), (np.arange(len(soft)) + 0.5) * hop, soft).astype(np.float32)[:, None]
    np.clip(x, -top, top, out=x)
    return -20 * float(np.log10(need.min()))


def save(x: np.ndarray, rate: int, to: str, staging: str) -> None:
    raw = os.path.join(staging, "raw.f32")
    np.ascontiguousarray(x, dtype="<f4").tofile(raw)
    p = tool(["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "2", "-f", "f32le", "-ar", str(rate), "-ac", str(x.shape[1]), "-i", raw, *CODECS[Path(to).suffix.lower()],
              "-map_metadata", "-1", "-y", to])
    os.remove(raw)
    if p.returncode:
        raise Bad(f"{Path(to).suffix} could not be written: {said(p)}.")


def put(mix: np.ndarray, x: np.ndarray, at: int, gain=1.0) -> int:
    """Adds x into mix; gives how many samples fell off the end."""
    a, b = max(0, at), min(len(mix), at + len(x))
    if b > a:
        mix[a:b] += x[a - at:b - at] * gain
    return max(0, at + len(x) - len(mix))


def edit(a: dict, staging: str) -> tuple[np.ndarray, int, list[str]]:
    notes = []
    layers = a.get("layers") or []
    r, c, _ = about(a["path"])
    if layers:
        every = [about(l["path"]) for l in layers]
        r, c = max([r, *(e[0] for e in every)]), max([c, *(e[1] for e in every)])
    rate, ch = a.get("rate") or min(r, 48000), 1 if a.get("mono") else min(c, 2)
    x, _ = take(a, rate, ch)
    if a.get("trim"):
        x, told = trimmed(x, rate)
        notes.append(told)
    if layers:
        some = []
        for l in layers:
            y, _ = take(l, rate, ch)
            if l.get("trim"):
                y, told = trimmed(y, rate)
                if "background" in told:
                    notes.append(f"{Path(l['path']).name}: {told}")
            fade(y, rate, l.get("fade_in"), l.get("fade_out"))
            some.append((int(round((l.get("at") or 0) * rate)), y, 10 ** ((l.get("gain_db") or 0) / 20)))
        n = max([len(x), *(s + len(y) for s, y, _ in some)])
        if n / rate > MOST:
            raise Bad(f"All together it would be {n / rate:.0f} s long; {MOST:.0f} s is the most.")
        mix = np.zeros((n, ch), np.float32)
        put(mix, x, 0)
        for s, y, g in some:
            put(mix, y, s, g)
        x = mix
    if a.get("reverse"):
        x = x[::-1].copy()
    fade(x, rate, a.get("fade_in"), a.get("fade_out"))
    if (over := peak_db(x) - CEILING) > 0.05 and (layers or over > -CEILING):
        x *= 10 ** (-over / 20)
        if a.get("loudness") is None:
            notes.append(f"made {over:.1f} dB quieter as a whole, so it doesn't clip")
    _, why = level_to(x, rate, a.get("loudness"), a.get("by") or "loudest", a.get("gain_db") or 0.0)
    if why:
        notes.append(why)
    return x, rate, notes


def tilt(x: np.ndarray, rate: int, per_octave: float) -> np.ndarray:
    """A little darker or brighter: so many dB per octave around 1 kHz."""
    n = len(x) + rate // 20
    hz = np.fft.rfftfreq(n, 1 / rate)
    g = 10 ** (np.clip(per_octave * np.log2(np.maximum(hz, 40) / 1000), -9, 9) / 20).astype(np.float32)
    return np.stack([np.fft.irfft(np.fft.rfft(x[:, c], n) * g, n)[:len(x)] for c in range(x.shape[1])], axis=1).astype(np.float32)


CHANGES = {"small": (0.8, 0.8, 0.4), "medium": (1.8, 1.5, 0.8), "large": (3.5, 2.5, 1.3)}   # semitones, dB, dB per octave


def plan(count: int, strength: str, seed: int) -> list[dict]:
    """Pitches spread evenly over the range, never the original itself, in a mixed order. The same seed gives the same set."""
    r = random.Random(seed)
    st, db, t = CHANGES[strength]
    low = (count + 1) // 2
    down = [-st * (i + 1) / low for i in range(low)]
    up = [st * (i + 1) / max(1, count - low) for i in range(count - low)]
    some = [p + r.uniform(-0.1, 0.1) * st / max(1, low) for p in down + up]
    r.shuffle(some)
    return [{"pitch": round(p, 2), "gain_db": round(r.uniform(-db, db), 1), "tilt": round(r.uniform(-t, t), 2)} for p in some]


def vary(path: str, c: dict) -> tuple[np.ndarray, int, float, str]:
    x, rate = take({"path": path, "pitch": c["pitch"]})
    x = tilt(x, rate, c["tilt"])
    g, why = safe_gain(x, c["gain_db"])
    return x * 10 ** (g / 20), rate, round(g, 1), why


def lay(a: dict, staging: str) -> tuple[np.ndarray, int, list[dict]]:
    """All sounds at their times on one track as long as the film."""
    rate = 48000
    n = int(round(a["seconds"] * rate))
    mix, rows = np.zeros((n, 2), np.float32), []
    if a.get("film") and a.get("keep_sound"):
        x, _ = decode(a["film"], 0, a["seconds"], (), rate, 2)
        put(mix, x, 0, 10 ** ((a.get("film_gain_db") or 0) / 20))
    kept: dict = {}
    for s in a["sounds"]:
        key = tuple(s.get(k) for k in ("path", "start", "end", "pitch", "speed", "fade_in", "fade_out"))
        if key not in kept:
            y, _ = take(s, rate, 2)
            fade(y, rate, s.get("fade_in"), s.get("fade_out"))
            kept = {key: y} if len(kept) > 12 or y.nbytes > 20_000_000 else {**kept, key: y}
        y = kept[key]
        at = int(round(s["at"] * rate))
        lost = put(mix, y, at, 10 ** ((s.get("gain_db") or 0) / 20))
        rows.append({"at": round(s["at"], 3), "to": round(min(n, at + len(y)) / rate, 3), "name": Path(s["path"]).name, "cut_off": round(lost / rate, 3)})
    return mix, rate, rows
