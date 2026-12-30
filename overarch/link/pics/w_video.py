"""video_check: is this video ready to be shown? Length, size, loudness, silent gaps, black or frozen parts, the safe area."""
from __future__ import annotations

import re

import numpy as np
from PIL import Image

from w_base import BAD, Bad, DIM, GOOD, INK, LINE, MARK, PAD, Sheet, fit, listed, many, num
from w_clips import QUIET, Clip, probe, said, source_args, spread, tool

SAFE = {"tall": (10, 12, 20, 5), "wide": (5, 5, 5, 5)}   # top, right, bottom, left in percent


def spans(text: str, a: str, b: str) -> list[list[float]]:
    s = [float(x) for x in re.findall(a + r"[:=]\s*(-?[\d.]+)", text)]
    e = [float(x) for x in re.findall(b + r"[:=]\s*(-?[\d.]+)", text)]
    return [[round(max(0, x), 2), round(e[i], 2) if i < len(e) else -1] for i, x in enumerate(s)]


def texty(g: np.ndarray, b=12) -> np.ndarray:
    """Blocks that look like lettering: many hard edges between very light and darker. A guess, no reading."""
    edge = np.zeros_like(g, dtype=bool)
    edge[:, 1:] = np.abs(np.diff(g.astype(np.int16), axis=1)) > 70
    H, W = g.shape[0] // b * b, g.shape[1] // b * b

    def share(m):
        return m[:H, :W].reshape(H // b, b, W // b, b).mean(axis=(1, 3))
    t = (share(edge) > 0.09) & (share(g > 205) > 0.10) & (share(g < 110) > 0.08)
    row = np.pad(t, ((0, 0), (1, 1)))
    return t & (row[:, :-2] | row[:, 2:])   # letters stand beside letters


def one(path: str, a: dict, out, tag: str) -> tuple[list[str], dict]:
    i = probe(path)
    name = path.replace("\\", "/").rsplit("/", 1)[-1]
    length = max(i["seconds"], i["total"])
    if length > 1200:
        raise Bad(f"{name} is {length / 60:.0f} minutes long; 20 is the most here.")
    wrong, d = [], {"name": name, "seconds": round(length, 2), "width": i["w"], "height": i["h"], "fps": round(i["fps"], 2), "codec": i["codec"], "bytes": i["bytes"]}
    if a.get("size") and a["size"] != f"{i['w']}x{i['h']}":
        wrong.append(f"It is {i['w']} x {i['h']} px, not {a['size'].replace('x', ' x ')}.")
    if a.get("most_seconds") and length > a["most_seconds"] + 0.05:
        wrong.append(f"It is {num(length, 2)} s long, the most is {a['most_seconds']} s.")
    if a.get("least_seconds") and length < a["least_seconds"] - 0.05:
        wrong.append(f"It is {num(length, 2)} s long, the least is {a['least_seconds']} s.")
    if i["codec"] != "h264" or i["pixels"] not in ("yuv420p", "yuvj420p"):
        wrong.append(f"Its format ({i['codec']}, {i['pixels']}) doesn't play everywhere; h264 with yuv420p does.")
    # one pass for the picture and one for the sound
    cut = 0.9 / max(1, i["fps"])
    p = tool(["ffmpeg", "-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", "-threads", "2", *source_args(path), "-map", "0:v:0", "-vf",
              f"scale=320:-2:flags=fast_bilinear,blackdetect=d={cut:.4f}:pic_th=0.98:pix_th=0.08,freezedetect=n=0.0005:d=1.5", "-an", "-f", "null", "-"])
    if p.returncode:
        raise Bad(f"{name} could not be played to its end: {said(p)}.")
    log = p.stderr.decode("utf-8", "replace")
    black, frozen = spans(log, "black_start", "black_end"), spans(log, "freeze_start", "freeze_end")
    for s in black + frozen:
        s[1] = round(length, 2) if s[1] < 0 else s[1]
    d["black"], d["frozen"] = black, frozen

    def told(rows):
        return ", ".join(f"{num(x, 2)} to {num(y, 2)} s" for x, y in rows[:6]) + (f" and {len(rows) - 6} more" if len(rows) > 6 else "")
    if black:
        wrong.append(f"Black picture at {told(black)}.")
    if frozen:
        wrong.append(f"The picture stands still at {told(frozen)}.")
    level, gaps = None, []
    if not i["sound"]:
        d["sound"] = None
        wrong.append("It has no sound track.")
    else:
        q = tool(["ffmpeg", "-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", "-threads", "2", *source_args(path), "-map", "0:a:0", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"])
        tail = q.stderr.decode("utf-8", "replace").rsplit("Summary:", 1)[-1]

        def find(pat):
            m = re.search(pat, tail)
            return float(m[1]) if m else None
        loud, span, peak = find(r"I:\s*(-?[\d.]+) LUFS"), find(r"LRA:\s*(-?[\d.]+) LU"), find(r"Peak:\s*(-?[\d.]+) dBFS")
        raw = tool(["ffmpeg", *QUIET, "-threads", "2", *source_args(path), "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"]).stdout
        pcm = np.frombuffer(raw[:len(raw) // 800 * 800], dtype="<i2").reshape(-1, 400).astype(np.float32) / 32768   # 50 ms each
        level = 20 * np.log10(np.sqrt((pcm ** 2).mean(axis=1)) + 1e-6) if len(pcm) else np.full(1, -120.0)
        n = int(round(length * 20))
        level = np.pad(level, (0, max(0, n - len(level))), constant_values=-120.0)[:max(n, 1)]
        floor = max(-55.0, float(np.quantile(level, 0.95)) - 32)
        quiet, start = level < floor, None
        for k, v in enumerate([*quiet, False]):
            if v and start is None:
                start = k
            elif not v and start is not None:
                if k - start >= 6:
                    gaps.append([round(start / 20, 2), round(min(k / 20, length), 2)])
                start = None
        filled = round(100 * float((~quiet).mean()))
        s = i["sound"][0]
        d["sound"] = {"codec": s["codec"], "rate": s["rate"], "channels": s["channels"], "loudness_lufs": loud, "loudness_range": span, "true_peak_db": peak, "gaps": gaps, "sound_share": filled}
        if loud is None or loud < -69:
            wrong.append("Its sound track is silent.")
        else:
            if loud < -20 or loud > -9:
                wrong.append(f"It is {'quiet' if loud < -20 else 'very loud'}: {num(loud)} LUFS (social feeds play at about -14).")
            if peak is not None and peak > -0.1:
                wrong.append(f"The sound clips: peak {num(peak)} dB.")
            if gaps:
                total = sum(y - x for x, y in gaps)
                wrong.append(f"{many(len(gaps), 'silent gap')}, {num(total)} s in all: {told(gaps)}." + (" There is sound only now and then, not a bed under the whole video." if len(gaps) >= 3 and filled < 80 else ""))
    # the safe area
    tall = i["h"] > i["w"]
    top, right, bottom, left = (a.get("safe") or SAFE["tall" if tall else "wide"])
    d["safe_area"] = {"top": top, "right": right, "bottom": bottom, "left": left}
    clip = Clip({"kind": "clip", "path": path}, min(i["fps"], 4.0) if length < 60 else max(0.2, 240 / length))
    picks = spread(clip.n, 48)
    found, eight, show = {}, {}, set(spread(len(picks), 8))
    for k, (idx, im) in enumerate(clip.read(picks, 960)):
        W, H = im.size
        g = np.asarray(im.convert("L"))
        ys, xs = np.nonzero(texty(g))
        # a block counts when at least 3 of its 12 pixels lie past the line, so letters cut by the line count too
        for zone, m in (("top", ys * 12 + 3 <= H * top / 100), ("bottom", ys * 12 + 9 >= H * (1 - bottom / 100)),
                        ("left", xs * 12 + 3 <= W * left / 100), ("right", xs * 12 + 9 >= W * (1 - right / 100))):
            if m.sum() >= 3:
                found.setdefault(zone, []).append(round(idx / clip.fps, 1))
        if k in show:
            eight[idx] = fit(im, 640, 640)
    d["maybe_text_outside"] = {z: v for z, v in found.items() if len(v) >= 2}
    note = "; ".join(f"{z} ({num(v[0])} s{f' to {num(v[-1])} s' if v[-1] != v[0] else ''})" for z, v in d["maybe_text_outside"].items())
    rows = [f"{name}: {num(length, 2)} s, {i['w']} x {i['h']} px, {num(i['fps'], 2)} fps, {i['codec']}, {i['bytes'] / 1e6:.1f} MB."]
    if d.get("sound"):
        q = d["sound"]
        rows.append(f"Sound: {q['codec']}, {q['channels']} channel{'s' if q['channels'] != 1 else ''}, {num(q['loudness_lufs'] or -120)} LUFS, peak {num(q['true_peak_db'] or -120)} dB, sound in {q['sound_share']} % of the time.")
    rows += [f"- {w}" for w in wrong] or ["- No fault found: no black or frozen parts, no silent gaps."]
    rows.append(f"- Safe area (rough: {num(top)} % top, {num(right)} % right, {num(bottom)} % bottom, {num(left)} % left are covered by buttons and captions): "
                + (f"something like text lies outside it at the {note}. That is a guess; look at the picture." if note else "nothing that looks like text lies outside it."))
    d["problems"] = wrong
    out.page(board(name, rows[0].split(": ", 1)[1], eight, clip, d, level, gaps, black, frozen, length, (top, right, bottom, left)), tag)
    return rows, d


def board(name, sub, eight, clip, d, level, gaps, black, frozen, length, safe) -> Image.Image:
    ims = sorted(eight.items())
    z = 300 if clip.h > clip.w else 220
    w1, z = max(fit(im, 400, z).width for _, im in ims), max(fit(im, 400, z).height for _, im in ims)
    per = len(ims) if clip.h > clip.w else 4
    rows = -(-len(ims) // per)
    w = max(2 * PAD + per * (w1 + 10) - 10, 1000)
    s = Sheet(w, Sheet.TOP + rows * (z + 30) + 170, name, sub)
    top, right, bottom, left = safe
    for n, (i, im) in enumerate(ims):
        v = fit(im, 400, z)
        x, y = PAD + n % per * (w1 + 10), Sheet.TOP + n // per * (z + 30)
        s.put(v, x, y)
        s.d.rectangle((x + v.width * left / 100, y + v.height * top / 100, x + v.width * (1 - right / 100), y + v.height * (1 - bottom / 100)), outline=MARK)
        s.frame(x, y, v.width, v.height, LINE)
        s.text(x, y + v.height + 4, f"{i / clip.fps:.1f} s", 13, DIM)
    y = Sheet.TOP + rows * (z + 30) + 14
    s.text(PAD, y, "Sound over time" if level is not None else "No sound track", 15, INK, True)
    s.text(w - PAD, y, "yellow box: safe area   red: silent   white: black picture   blue: standing still", 13, DIM, anchor="ra")
    x0, x1, y0, y1 = PAD, w - PAD, y + 28, y + 108
    s.d.rectangle((x0, y0, x1, y1), fill="#22242a")
    X = lambda t: x0 + (x1 - x0) * min(1, t / max(length, 0.01))  # noqa: E731
    for g0, g1 in gaps:
        s.d.rectangle((X(g0), y0, max(X(g1), X(g0) + 2), y1), fill="#5c2f2c")
    if level is not None:
        n = x1 - x0
        for k in range(n):
            part = level[int(k * len(level) / n):max(int(k * len(level) / n) + 1, int((k + 1) * len(level) / n))]
            h = float(np.clip((part.max() + 60) / 60, 0, 1)) * (y1 - y0 - 4)
            if h > 0.5:
                s.d.line((x0 + k, y1 - 1, x0 + k, y1 - h), fill=GOOD)
    for rows_, colour in ((black, "#ffffff"), (frozen, "#6fa8ff")):
        for g0, g1 in rows_:
            s.d.rectangle((X(g0), y1 + 4, max(X(g1), X(g0) + 3), y1 + 10), fill=colour)
    s.text(x0, y1 + 14, "0 s", 13, DIM)
    s.text(x1, y1 + 14, f"{num(length, 1)} s", 13, DIM, anchor="ra")
    return s.done()


def video_check(a: dict, out) -> dict:
    text, data, problems = [], [], []
    vids = a["videos"]
    for n, p in enumerate(vids):
        try:
            r, d = one(p, a, out, f"-{n + 1}" if len(vids) > 1 else "")
            text += r
            data.append(d)
        except Bad as e:
            problems.append(str(e))
    if not data:
        raise Bad(" ".join(problems))
    return {"text": "\n".join(listed(text, a.get("detail", False), 40, 1900)), "data": {"videos": data}, "problems": problems}


__all__ = ["video_check", "BAD"]
