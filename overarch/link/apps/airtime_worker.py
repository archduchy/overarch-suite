"""The child process of Airtime's tools: one JSON request on stdin, one JSON answer on stdout. It cuts films, draws pictures and
looks at frames. It writes only into the folder it is told to. Started with Python -I; its first argument is where numpy and Pillow are."""
import json
import math
import os
import sys
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "pics")]
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.dont_write_bytecode = True

import numpy as np  # noqa: E402
from PIL import Image, ImageDraw, ImageFont  # noqa: E402

from airtime_zones import ZONES, covered  # noqa: E402
from w_base import BAD, DIM, GOOD, INK, LINE, MARK, PAD, PANEL, Bad, Sheet, fit, font, open_rgba, short, wrap  # noqa: E402
from w_clips import QUIET, VIDEO, probe, said, source_args, tool  # noqa: E402

RATE = 48000
FF = ["ffmpeg", *QUIET, "-threads", "2"]


def is_film(p: str) -> bool:
    return Path(p).suffix.lower() in VIDEO


def still(path: str, at: float, w: int, h: int) -> Image.Image | None:
    """One frame, fitted into w x h; None behind the end."""
    if not is_film(path):
        return fit(open_rgba(path), w, h).convert("RGB")
    i = probe(path)
    k = min(w / i["w"], h / i["h"])
    a, b = max(2, round(i["w"] * k)), max(2, round(i["h"] * k))
    p = tool([*FF, "-ss", f"{max(0, at):.3f}", *source_args(path), "-map", "0:v:0", "-frames:v", "1", "-vf", f"scale={a}:{b}:flags=bicubic", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], seconds=60)
    return Image.frombytes("RGB", (a, b), p.stdout[:a * b * 3]) if len(p.stdout) >= a * b * 3 else None


def store(im: Image.Image, staging: str, key: str) -> dict:
    p = os.path.join(staging, f"{key}.png")
    im.save(p, compress_level=6)
    if os.path.getsize(p) > 950_000:
        os.remove(p)
        p = p[:-3] + "jpg"
        im.convert("RGB").save(p, quality=86, subsampling=0)
    return {"staged": p, "key": key}


# ---- frames next to each other ----------------------------------------------------------------------------------------------
def frames(a, staging):
    """A sheet with one frame of every clip."""
    n = len(a["items"])
    cols = min(5, max(3, math.ceil(n / 3)))
    w, h = 250, 200
    s = Sheet(PAD * 2 + cols * (w + 14) - 14, 88 + math.ceil(n / cols) * (h + 72) + 10, a["title"], a["note"])
    wrong = []
    for i, it in enumerate(a["items"]):
        why = "it has no picture at that moment"
        x, y = PAD + i % cols * (w + 14), 88 + i // cols * (h + 72)
        s.d.rectangle((x, y, x + w - 1, y + h + 57), fill=PANEL)
        try:
            im = still(it["path"], it["at"], w, h)
        except (Bad, OSError) as e:
            im, why = None, str(e) if isinstance(e, Bad) else type(e).__name__
        if im:
            s.put(im, x, y, w, h)
        else:
            wrong.append(f"{it['name']}: {why}")
            s.text(x + w / 2, y + h / 2, "can't be shown", 14, DIM, anchor="mm")
        s.text(x + 10, y + h + 8, it["name"], 15, INK, True, width=w - 20)
        s.text(x + 10, y + h + 31, it["below"], 13, DIM, width=w - 20)
    return {"wrong": wrong, "files": [store(s.done(), staging, "sheet")]}


def versions(a, staging):
    """Rows: the versions; columns: the same moments. A yellow frame: this moment looks different from the version above."""
    some, rows = a["versions"], []
    for v in some:
        rows.append({**v, **{k: x for k, x in probe(v["path"]).items() if k in ("w", "h", "fps", "seconds")}})
    longest = max(r["seconds"] for r in rows)
    count = a["columns"]
    times = [round(longest * (k + 0.5) / count, 2) for k in range(count)] if not a.get("times") else a["times"][:12]
    tall = rows[0]["h"] >= rows[0]["w"]
    w, h = (140, 249) if tall else (230, 130)
    left = 236
    s = Sheet(PAD * 2 + left + len(times) * (w + 10) - 10, 118 + len(rows) * (h + 16) + 6, a["title"], "Every column is the same moment. Yellow frame: it looks different from the version above it.")
    for k, t in enumerate(times):
        s.text(PAD + left + k * (w + 10) + w / 2, 92, f"{t:.1f} s", 14, DIM, anchor="ma")
    above = None
    for r, v in enumerate(rows):
        y = 118 + r * (h + 16)
        s.text(PAD, y + 2, v["name"], 17, INK, True, width=left - 14)
        yy = y + 28
        for t in (f"{v['seconds']:.1f} s, {v['w']} x {v['h']}", *v["notes"]):
            for x in wrap(t, font(13), left - 16, 4):
                if yy < y + h - 14:
                    s.text(PAD, yy, x, 13, DIM)
                    yy += 18
        now, changed = [], []
        for k, t in enumerate(times):
            x = PAD + left + k * (w + 10)
            im = still(v["path"], t, w, h) if t < v["seconds"] else None
            now.append(None if im is None else np.asarray(im.convert("L").resize((36, 64)), np.float32))
            s.d.rectangle((x, y, x + w - 1, y + h - 1), fill=PANEL)
            if im is None:
                s.text(x + w / 2, y + h / 2, "over", 14, DIM, anchor="mm")
            else:
                s.put(im, x, y, w, h)
            if above is not None:
                a_, b_ = above[k], now[k]
                other = (a_ is None) != (b_ is None) or (a_ is not None and float(np.abs(a_ - b_).mean()) > 7)
                if other:
                    changed.append(t)
                    s.frame(x, y, w, h, MARK, 3)
        v["changed"] = changed if above is not None else None
        above = now
    return {"rows": [{k: v[k] for k in ("name", "seconds", "w", "h", "fps", "changed")} for v in rows], "times": times, "files": [store(s.done(), staging, "sheet")]}


# ---- a film from a cut list -------------------------------------------------------------------------------------------------
def heavy() -> str | None:
    """The file of the heavy letters, if this PC has them."""
    fonts = os.path.join(os.environ.get("SYSTEMROOT", r"C:\Windows"), "Fonts")
    return next((p for n in ("seguibl.ttf", "ariblk.ttf") if os.path.isfile(p := os.path.join(fonts, n))), None)


def lettering(t: dict, W: int, H: int) -> tuple[Image.Image, int, int]:
    """The picture of one text and where its left upper corner goes."""
    size = max(12, round(min(W, H * 9 / 16) * (t.get("size") or 7) / 100))
    f, most = ImageFont.truetype(h, size) if (h := heavy()) else font(size, True), W * (t.get("width") or 74) / 100
    lines = [x for part in t["text"].split("\n") for x in (wrap(part, f, most) or [""])]
    edge = max(2, round(size * 0.13)) if t.get("style", "outline") == "outline" else 0
    pad = edge + 2 if edge else round(size * 0.42)
    step = round(size * 1.16)
    w = math.ceil(max(f.getlength(x) for x in lines)) + 2 * pad
    h = step * len(lines) + 2 * pad
    if w > W or h > H:
        raise Bad(f"The text “{short(t['text'], font(12), 300)}” doesn't fit into the picture. Take a smaller size or fewer words.")
    im = Image.new("RGBA", (w, h))
    d = ImageDraw.Draw(im)
    if not edge:
        d.rounded_rectangle((0, 0, w - 1, h - 1), round(size * 0.35), fill=t.get("ground") or "#000000d0")
    for i, x in enumerate(lines):
        d.text((w / 2, pad + step * (i + 0.5)), x, font=f, fill=t.get("colour") or "#ffffff", anchor="mm", stroke_width=edge, stroke_fill="#000000")
    mid = t["y"] if t.get("y") is not None else {"top": 18, "middle": 45, "low": 68}[t.get("place", "low")]
    return im, (W - w) // 2, max(0, min(H - h, round(H * mid / 100 - h / 2)))


def framing(c: dict, W: int, H: int) -> str:
    """The filter that brings a clip to the size of the film."""
    how, z = c.get("fit", "cover"), float(c.get("zoom") or 1)
    fx, fy = (c.get("focus_x", 50)) / 100, (c.get("focus_y", 50)) / 100
    big = f"scale={round(W * z)}:{round(H * z)}:force_original_aspect_ratio=increase:flags=bicubic,crop={W}:{H}:(iw-{W})*{fx:.3f}:(ih-{H})*{fy:.3f}"
    if how == "cover":
        return f"[0:v]{big}[v0]"
    small = f"scale={W}:{H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic"
    if how == "bars":
        return f"[0:v]{small},pad={W}:{H}:-1:-1:black[v0]"
    a, b = W // 8 // 2 * 2, H // 8 // 2 * 2
    return (f"[0:v]split[a][b];[a]scale={a}:{b}:force_original_aspect_ratio=increase,crop={a}:{b},boxblur=8:2,scale={W}:{H}:flags=bicubic,eq=brightness=-0.12[bg];"
            f"[b]{small}[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[v0]")


def runs_through(path: str, start: float, n: int) -> tuple[np.ndarray, list[str]]:
    """Music for n samples. Too short: it begins again, with a soft change of one second."""
    import foley_make as mk
    notes, total = [], mk.about(path)[2]
    x, _ = mk.take({"path": path, "start": start, "end": min(total, start + n / RATE + 3)}, RATE, 2)
    if len(x) < n:
        x = mk.trimmed(x, RATE)
        if len(x) < 3 * RATE:
            raise Bad(f"{os.path.basename(path)} has only {len(x) / RATE:.1f} s of music; under 3 s nothing can run through.")
        over = min(RATE, len(x) // 4)
        up = np.sin(np.linspace(0, np.pi / 2, over, dtype=np.float32))[:, None]
        times = math.ceil((n - over) / (len(x) - over))
        out = np.zeros((times * (len(x) - over) + over, 2), np.float32)
        for k in range(times):
            y = x.copy()
            if k:
                y[:over] *= up
            if k < times - 1:
                y[-over:] *= up[::-1]
            out[k * (len(x) - over):k * (len(x) - over) + len(x)] += y
        x = out
        notes.append(f"the music is shorter than the film, so it starts again every {(len(y) - over) / RATE:.1f} s with a soft change; listen to those places")
    return x[:n].copy(), notes


def quiet(x: np.ndarray, under=0.003) -> list[float]:
    """[where the longest quiet stretch begins, how long it is]"""
    import foley_measure as fm
    best, at, run = 0, 0, 0
    for i, v in enumerate(fm.level(x, RATE, 50)):
        run = run + 1 if v < under else 0
        if run > best:
            best, at = run, i + 1 - run
    return [round(at / 20, 2), round(best / 20, 2)]


def plan(a) -> tuple[list[dict], int]:
    """Checks every clip and says at which frame each begins."""
    fps, at, wrong = a["fps"], 0, []
    seen: dict = {}
    for k, c in enumerate(a["clips"], 1):
        name = os.path.basename(c["path"])
        try:
            if is_film(c["path"]):
                i = seen.get(c["path"]) or probe(c["path"])
                seen[c["path"]] = i
                c["start"], end = float(c.get("start") or 0), c.get("end")
                end = c["start"] + c["seconds"] * float(c.get("speed") or 1) if end is None and c.get("seconds") else i["seconds"] if end is None else float(end)
                if c["start"] >= i["seconds"] or end > i["seconds"] + 0.05:
                    raise Bad(f"{name} is {i['seconds']:.2f} s long; {c['start']:g} to {end:g} s isn't in it")
                c["end"], c["heard"] = min(end, i["seconds"]), bool(i["sound"]) and not c.get("mute")
                long = (c["end"] - c["start"]) / float(c.get("speed") or 1)
                c["small"] = c.get("fit", "cover") == "cover" and i["w"] * i["h"] and min(i["w"] / a["w"], i["h"] / a["h"]) * 1 / float(c.get("zoom") or 1) < 0.6
            else:
                if not c.get("seconds"):
                    raise Bad(f"{name} is a picture: say how many seconds it stays")
                open_rgba(c["path"])
                c["start"], long, c["heard"], c["small"] = 0.0, float(c["seconds"]), False, False
        except (Bad, OSError) as e:
            wrong.append(f"Clip {k}: {e if isinstance(e, Bad) else name + ' cannot be read'}".rstrip(".") + ".")
            continue
        c["frames"] = max(1, round(long * fps))
        if long < 0.05:
            wrong.append(f"Clip {k}: {name} would be shown for {long:.2f} s only.")
        c["first"], at = at, at + c["frames"]
    if wrong:
        raise Bad(" ".join(wrong[:12]))
    if at / fps > a["most"]:
        raise Bad(f"The film would be {at / fps:.0f} s long; {a['most']} s is the most.")
    return a["clips"], at


def cut(a, staging):
    W, H, fps = a["w"], a["h"], a["fps"]
    clips, total = plan(a)
    T = total / fps
    pics, wrong = [], []
    for k, t in enumerate(a["texts"], 1):
        t["to"] = min(T, t["to"] if t.get("to") is not None else T)
        if t["at"] >= t["to"]:
            wrong.append(f"Text {k} would run from {t['at']:g} to {t['to']:g} s; the film is {T:.2f} s long.")
            continue
        im, x, y = lettering(t, W, H)
        box = [round(100 * v, 1) for v in (x / W, y / H, (x + im.width) / W, (y + im.height) / H)]
        pics.append({"im": im, "x": x, "y": y, "at": t["at"], "to": t["to"], "text": t["text"], "box": box})
    for k, s in enumerate(a["sounds"], 1):
        if s["at"] >= T:
            wrong.append(f"Sound {k} would start at {s['at']:g} s, after the end ({T:.2f} s).")
    if wrong:
        raise Bad(" ".join(wrong[:12]))
    rows = [{"at": round(c["first"] / fps, 3), "seconds": round(c["frames"] / fps, 3), "name": os.path.basename(c["path"]), "from": round(c["start"], 3), "small": bool(c["small"])} for c in clips]
    texts = [{k: p[k] for k in ("text", "at", "to", "box")} for p in pics]
    over = [f"“{p['text'][:40]}” and “{q['text'][:40]}” stand on each other at {max(p['at'], q['at']):.1f} s" for i, p in enumerate(pics) for q in pics[i + 1:]
            if min(p["to"], q["to"]) - max(p["at"], q["at"]) > 0.02 and min(p["box"][3], q["box"][3]) > max(p["box"][1], q["box"][1]) and min(p["box"][2], q["box"][2]) > max(p["box"][0], q["box"][0])]
    if a["dry_run"]:
        return {"seconds": T, "clips": rows, "texts": texts, "over": over, "notes": [], "files": []}

    # the sound first: if a file can't be read, no minute was spent on the picture
    import foley_make as mk
    import foley_measure as fm
    n, notes, music_gap = int(round(T * RATE)), [], None
    if a["texts"] and not heavy():
        notes.append("neither Segoe UI Black nor Arial Black is installed, so the texts have thinner letters")
    mix = np.zeros((n, 2), np.float32)
    for c in clips:
        if c["heard"]:
            x, _ = mk.take({"path": c["path"], "start": c["start"], "end": c["end"], "speed": c.get("speed")}, RATE, 2)
            mk.put(mix, x[:int(c["frames"] / fps * RATE) + 1], int(round(c["first"] / fps * RATE)), 10 ** ((c.get("gain_db") or 0) / 20))
    for s in a["sounds"]:
        x, _ = mk.take({k: s.get(k) for k in ("path", "start", "end", "pitch", "speed")}, RATE, 2)
        mk.fade(x, RATE, s.get("fade_in"), s.get("fade_out"))
        if mk.put(mix, x, int(round(s["at"] * RATE)), 10 ** ((s.get("gain_db") or 0) / 20)) > RATE * 0.05:
            notes.append(f"{os.path.basename(s['path'])} at {s['at']:g} s is cut off by the end of the film")
    m = a.get("music")
    if m:
        x, more = runs_through(m["path"], float(m.get("start") or 0), n)
        notes += more
        mk.fade(x, RATE, m.get("fade_in"), m.get("fade_out", min(1.0, T / 4)))
        music_gap = quiet(x[:max(1, n - int(RATE * m.get("fade_out", min(1.0, T / 4))))])
        mk.put(mix, x, 0, 10 ** (m.get("gain_db", -10.0) / 20))
        del x
    silent = mk.peak_db(mix) < -89
    if not silent:
        for _ in range(2):   # holding peaks down takes a little loudness away: the second round makes up for it
            held = mk.limited(mix, RATE, a["loudness"] - mk.loud(mix, RATE, "whole"))
        if held > 6:
            notes.append(f"single peaks were held down by up to {held:.0f} dB to reach {a['loudness']:g} LUFS; make the loudest sound quieter if it sounds squeezed")
    lufs, peak, gap = (None, None, [0, T]) if silent else (round(fm.loudness(fm.blocks(mix, RATE))[0], 1), round(mk.peak_db(mix), 1), quiet(mix))
    wav = os.path.join(staging, "sound.wav")
    mk.save(mix, RATE, wav, staging)
    del mix

    names = []
    for k, c in enumerate(clips):
        p = os.path.join(staging, f"c{k:03d}.mp4")
        if is_film(c["path"]):
            src = ["-ss", f"{c['start']:.4f}", "-t", f"{c['end'] - c['start']:.4f}", *source_args(c["path"])]
        else:
            q = os.path.join(staging, f"p{k:03d}.png")
            im = open_rgba(c["path"])
            ground = Image.new("RGBA", im.size, "#000000")
            ground.alpha_composite(im)
            ground.convert("RGB").save(q, compress_level=1)
            src = ["-loop", "1", "-framerate", f"{fps:g}", "-t", f"{c['seconds'] + 0.2:.3f}", "-i", q]
        g = framing(c, W, H) + f";[v0]setpts=PTS/{float(c.get('speed') or 1):g},fps={fps:g},tpad=stop_mode=clone:stop=-1,setsar=1[v]"
        ins, last, first = [], "v", c["first"] / fps
        for j, t in enumerate(x for x in pics if x["at"] < first + c["frames"] / fps and x["to"] > first):
            f = os.path.join(staging, f"t{pics.index(t):03d}.png")
            if not os.path.exists(f):
                t["im"].save(f)
            ins += ["-i", f]
            g += f";[{last}][{j + 1}:v]overlay={t['x']}:{t['y']}:enable='between(t,{max(0, t['at'] - first) - 0.0005:.4f},{t['to'] - first - 0.0005:.4f})'[o{j}]"
            last = f"o{j}"
        r = tool([*FF, *src, *ins, "-filter_complex", g + f";[{last}]format=yuv420p[out]", "-map", "[out]", "-frames:v", str(c["frames"]), "-r", f"{fps:g}", "-an", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "18",
                  "-video_track_timescale", "90000", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-map_metadata", "-1", "-y", p], seconds=900)
        if r.returncode:
            raise Bad(f"Clip {k + 1} ({os.path.basename(c['path'])}) could not be made: {said(r)}.")
        names.append(p)
    with open(os.path.join(staging, "list.txt"), "w", encoding="utf-8") as f:
        f.write("".join(f"file '{os.path.basename(p)}'\n" for p in names))
    out = os.path.join(staging, f"film{a['ext']}")
    r = tool([*FF, "-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", os.path.join(staging, "list.txt"), "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
              "-movflags", "+faststart", "-map_metadata", "-1", "-t", f"{T:.4f}", "-y", out], seconds=300)
    if r.returncode:
        raise Bad(f"The clips could not be put together: {said(r)}.")
    i = probe(out)
    if abs(i["seconds"] - T) > 0.12:
        notes.append(f"the film became {i['seconds']:.2f} s long instead of {T:.2f}")
    return {"seconds": T, "clips": rows, "texts": texts, "over": over, "notes": notes, "lufs": lufs, "peak": peak, "quiet": gap, "music_quiet": music_gap, "files": [{"staged": out, "key": "film"}]}


# ---- what the platform draws over it ------------------------------------------------------------------------------------------
def heart(x, y, r):
    pts = []
    for k in range(40):
        t = 2 * math.pi * k / 40
        pts.append((x + r * math.sin(t) ** 3, y - r * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 16.5))
    return pts


def overlay(platform: str, w: int, h: int, a: dict) -> Image.Image:
    """The buttons and texts of the app over a w x h picture: own plain shapes, drawn at double size. Nobody's logo."""
    W, H, z = w * 2, h * 2, ZONES[platform]
    u = W / 100
    im = Image.new("RGBA", (W, H))
    top, side, low = z["parts"]
    dark = np.zeros((H, 1), np.float32)   # the soft shade below the caption and the tabs
    y0 = int(H * (low[2] - 6) / 100)
    dark[y0:, 0] = np.linspace(0, 150, H - y0)
    y1 = int(H * top[4] / 100)
    dark[:y1, 0] = np.linspace(80, 0, y1)
    im.putalpha(Image.fromarray(dark.astype(np.uint8)).resize((W, H)))
    d = ImageDraw.Draw(im)
    white, soft = "#ffffff", "#ffffffc8"
    f = lambda px, bold=False: font(max(10, round(px * u)), bold)  # noqa: E731
    my = H * (top[2] + top[4] + 2) / 200
    if z["tabs"]:
        d.text((W / 2, my) if platform == "tiktok" else (5 * u, my), z["tabs"], font=f(4.4, True), fill=white, anchor="mm" if platform == "tiktok" else "lm")
    x = W - 7 * u
    d.ellipse((x - 2.2 * u, my - 2.2 * u, x + 1.4 * u, my + 1.4 * u), outline=white, width=round(0.7 * u))
    d.line((x + 1 * u, my + 1 * u, x + 2.8 * u, my + 2.8 * u), fill=white, width=round(0.8 * u))
    # the column at the right
    cx, a0, b0 = W * (side[1] + side[3]) / 200, H * side[2] / 100, H * side[4] / 100
    names = {"tiktok": ["face", "Like", "Comment", "Save", "Share"], "shorts": ["Like", "Dislike", "Comment", "Share", "Remix"], "reels": ["Like", "Comment", "Send", "Save", "More"]}[platform]
    step = (b0 - a0) / len(names)
    r = min(3.6 * u, step * 0.27)
    for i, n in enumerate(names):
        y = a0 + step * (i + 0.4)
        if n == "face":
            d.ellipse((cx - r * 1.4, y - r * 1.4, cx + r * 1.4, y + r * 1.4), fill="#8b90a0", outline=white, width=round(0.4 * u))
            d.ellipse((cx - r * 0.5, y + r * 0.95, cx + r * 0.5, y + r * 1.95), fill="#ff4d5e")
            d.line((cx - r * 0.25, y + r * 1.45, cx + r * 0.25, y + r * 1.45), fill=white, width=round(0.4 * u))
            d.line((cx, y + r * 1.2, cx, y + r * 1.7), fill=white, width=round(0.4 * u))
            continue
        if n == "Like" and platform != "shorts":
            d.polygon(heart(cx, y, r * 1.05), fill=white)
        elif n in ("Like", "Dislike"):   # a thumb, as an arrow
            s = 1 if n == "Like" else -1
            d.polygon([(cx, y - s * r), (cx + r, y + s * r * 0.1), (cx + r * 0.45, y + s * r * 0.1), (cx + r * 0.45, y + s * r), (cx - r * 0.45, y + s * r), (cx - r * 0.45, y + s * r * 0.1), (cx - r, y + s * r * 0.1)], fill=white)
        elif n == "Comment":
            d.ellipse((cx - r, y - r * 0.9, cx + r, y + r * 0.8), fill=white)
            d.polygon([(cx - r * 0.7, y + r * 0.3), (cx - r * 0.8, y + r * 1.1), (cx, y + r * 0.7)], fill=white)
        elif n == "Save":
            d.polygon([(cx - r * 0.7, y - r), (cx + r * 0.7, y - r), (cx + r * 0.7, y + r), (cx, y + r * 0.35), (cx - r * 0.7, y + r)], fill=white)
        elif n == "More":
            for k in (-1, 0, 1):
                d.ellipse((cx + k * r * 0.75 - r * 0.2, y - r * 0.2, cx + k * r * 0.75 + r * 0.2, y + r * 0.2), fill=white)
            continue
        elif n == "Remix":
            d.rounded_rectangle((cx - r, y - r, cx + r, y + r), r * 0.4, outline=white, width=round(0.7 * u))
            d.ellipse((cx - r * 0.35, y - r * 0.35, cx + r * 0.35, y + r * 0.35), fill=white)
        else:
            d.polygon([(cx + r, y), (cx + r * 0.05, y - r * 0.95), (cx + r * 0.05, y - r * 0.4), (cx - r, y + r * 0.8), (cx + r * 0.05, y + r * 0.4), (cx + r * 0.05, y + r * 0.95)], fill=white)
        d.text((cx, y + r * 1.25), n, font=f(2.3), fill=soft, anchor="ma")
    # name, caption, sound
    y, right = H * low[2] / 100 + 1.4 * u, W * 0.8
    d.text((4 * u, y), a.get("name") or "yourname", font=f(3.9, True), fill=white)
    y += 6 * u
    for row in wrap(a.get("caption") or "The caption of the post stands here and takes two lines before it is cut off.", f(3.5), right - 4 * u, 2):
        d.text((4 * u, y), row, font=f(3.5), fill=white)
        y += 4.9 * u
    d.text((4 * u, y + 0.6 * u), "Sound: " + (a.get("sound") or "the name of the music"), font=f(3.0), fill=soft)
    return im.resize((w, h), Image.LANCZOS)


def lettered(im: Image.Image) -> list[list[float]]:
    """Where something like text stands, in percent: a guess from hard edges between light and dark."""
    from w_video import texty
    W, H = im.size
    t = texty(np.asarray(im.convert("L")))
    b, out = 12, []
    rows = np.flatnonzero(t.sum(axis=1) >= 3)
    for part in np.split(rows, np.flatnonzero(np.diff(rows) > 2) + 1) if len(rows) else []:
        xs = np.flatnonzero(t[part[0]:part[-1] + 1].any(axis=0))
        out.append([round(v, 1) for v in (100 * xs[0] * b / W, 100 * part[0] * b / H, min(100, 100 * (xs[-1] + 1) * b / W), min(100, 100 * (part[-1] + 1) * b / H))])
    return out


def tall(im: Image.Image, w: int, h: int) -> Image.Image:
    """As the app shows it: fitted into the width of the phone, black around it."""
    im = fit(im, w, h)
    c = Image.new("RGB", (w, h))
    c.paste(im.convert("RGB"), ((w - im.width) // 2, (h - im.height) // 2))
    return c


def preview(a, staging):
    path, film = a["path"], is_film(a["path"])
    i = probe(path) if film else None
    seconds = i["seconds"] if i else 0
    at = min(a["at"], max(0, seconds - 0.05)) if film and a.get("at") is not None else seconds * 0.3
    known = a.get("boxes") is not None
    first = still(path, at, 720, 1280)
    if first is None:
        raise Bad("There is no picture at that moment.")
    if known:
        found, looked = a["boxes"], 0
    else:
        found, looked = [], 0
        for t in [seconds * (k + 0.5) / 12 for k in range(12)] if film else [0]:
            im = still(path, t, 720, 1280)
            if im is not None:
                looked += 1
                found += [{"at": round(t, 1), "to": round(t, 1), "box": b, "text": ""} for b in lettered(tall(im, 720, 1280))]
    rows = {}
    for p in a["platforms"]:
        hits = []
        for b in found:
            c = covered(b["box"], p)
            if not known:
                c = [x for x in c if x[1] >= 12]   # a guessed box counts from 12 % overlap
            if c:
                hits.append({**b, "by": c})
        if not known:   # and in a film from two moments on
            many: dict = {}
            for x in hits:
                for what, _ in x["by"]:
                    many.setdefault(what, set()).add(x["at"])
            hits = [{"by": [(w, 0)], "at": min(s), "to": max(s), "text": "", "frames": len(s)} for w, s in many.items() if len(s) >= (2 if film else 1)]
        rows[p] = hits
    files = []
    n = len(a["platforms"])
    w, h = (486, 864) if n == 1 else (400, 711)
    lines = {p: [ZONES[p]["name"]] + ([("covered: " if known else "maybe text ") + (f"“{x['text'][:30]}” " if x["text"] else "") + "under " + " and ".join(b[0] for b in x["by"]) for x in rows[p][:4]] or ["nothing covered" if known else "no text found under it (a guess)"]) for p in a["platforms"]}
    page = Sheet(max(2 * PAD + n * (w + 26) - 26, 560), 88 + h + 134, f"{a['title']}", (f"At {at:.1f} s. " if film else "") + ("Green: free, red: covered" if known else "Red: covered by the app"))
    ground = tall(first, w, h)
    for k, p in enumerate(a["platforms"]):
        x = PAD + k * (w + 26)
        im = ground.convert("RGBA")
        tint = Image.new("RGBA", im.size)
        d = ImageDraw.Draw(tint)
        bad = {b[0] for r in rows[p] for b in r["by"]}
        for what, x0, y0, x1, y1 in ZONES[p]["parts"]:
            if what in bad:
                d.rectangle((x0 * w / 100, y0 * h / 100, x1 * w / 100, y1 * h / 100), fill="#ff3b3048")
        im.alpha_composite(tint)
        im.alpha_composite(overlay(p, w, h, a))
        if known:
            d = ImageDraw.Draw(im)
            for b in found:
                if b["at"] <= at < b["to"]:
                    d.rectangle([v * s / 100 for v, s in zip(b["box"], (w, h, w, h))], outline=BAD if covered(b["box"], p) else GOOD, width=2)
        page.put(im, x, 88)
        page.frame(x, 88, w, h, LINE)
        y = 88 + h + 12
        page.text(x, y, lines[p][0], 17, INK, True)
        y += 26
        for t in lines[p][1:]:
            for row in wrap(t, font(13), w, 2):
                if y < 88 + h + 122:
                    page.text(x, y, row, 13, BAD if rows[p] else GOOD)
                    y += 18
    files.append(store(page.done(), staging, "sheet"))
    if a.get("film") and film:
        p = a["platforms"][0]
        q, out = os.path.join(staging, "over.png"), os.path.join(staging, "film.mp4")
        overlay(p, 540, 960, a).save(q)
        start = min(a.get("start") or 0, max(0, seconds - 1))
        r = tool([*FF, "-ss", f"{start:.3f}", "-t", f"{a['seconds']:.3f}", *source_args(path), "-i", q, "-filter_complex", "[0:v]scale=540:960:force_original_aspect_ratio=decrease,pad=540:960:-1:-1:black,setsar=1[v];[v][1:v]overlay=0:0,format=yuv420p[o]",
                  "-map", "[o]", "-an", "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "21", "-movflags", "+faststart", "-map_metadata", "-1", "-y", out], seconds=280)
        if r.returncode:
            raise Bad(f"The film could not be written: {said(r)}.")
        files.append({"staged": out, "key": "film"})
    return {"at": round(at, 2), "known": known, "looked": looked, "rows": rows, "size": [i["w"], i["h"]] if i else None, "files": files}


def answer(req: dict) -> str:
    import foley_measure as fm
    try:
        out = {"frames": frames, "versions": versions, "cut": cut, "preview": preview}[req["op"]](req["args"], req["staging"])
    except (Bad, fm.Bad) as e:
        out = {"refused": str(e)}
    except MemoryError:
        out = {"refused": "That needs more memory than this PC has free right now. Take fewer or shorter clips."}
    return json.dumps(out, ensure_ascii=False, default=lambda v: v.item() if hasattr(v, "item") else str(v))


def main() -> None:
    sys.stdout.buffer.write(answer(json.loads(sys.stdin.buffer.read().decode("utf-8"))).encode("utf-8"))


if __name__ == "__main__":
    main()
