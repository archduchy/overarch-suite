"""The child process of Foley's tools: one JSON request on stdin, one JSON answer on stdout. It reads the sounds it is given and
writes only into the folder it is told to. Started with Python -I; its first argument is where numpy and Pillow are."""
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "pics")]
if sys.argv[1:] and sys.argv[1] not in sys.path:
    sys.path.append(sys.argv[1])
sys.dont_write_bytecode = True


def calm() -> None:
    """Behind everything the person does."""
    import ctypes
    k = ctypes.WinDLL("kernel32")
    k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x4000)


def measure(a, staging):
    import foley_measure as fm
    out, end = [], time.monotonic() + a.get("seconds", 60)
    for i, p in enumerate(a["paths"]):
        if i and time.monotonic() > end:
            break
        t = time.perf_counter()
        try:
            st = os.stat(p)
            out.append({"path": p, "size": st.st_size, "mtime": st.st_mtime_ns, "m": fm.one(p), "took": round(time.perf_counter() - t, 3)})
        except (fm.Bad, OSError, MemoryError) as e:
            why = str(e) if isinstance(e, fm.Bad) else f"{os.path.basename(p)} can't be read ({type(e).__name__})."
            out.append({"path": p, "error": why, "took": round(time.perf_counter() - t, 3)})
    return {"rows": out, "files": []}


def facts(a, staging):
    """Measured afresh, and drawn."""
    import foley_draw
    import foley_measure as fm
    rows, some = [], []
    for s in a["sounds"]:
        try:
            parts, rate, seconds = fm.parts(s["path"])
            m = fm.measure(parts, rate, seconds)
        except (fm.Bad, OSError) as e:
            rows.append({"path": s["path"], "error": str(e) if isinstance(e, fm.Bad) else f"{s['name']} can't be read ({type(e).__name__})."})
            continue
        st = os.stat(s["path"])
        rows.append({"path": s["path"], "size": st.st_size, "mtime": st.st_mtime_ns, "m": m})
        if a["picture"]:
            x = parts[0][:, :2].mean(axis=1)
            title = s["name"] + (f"  (the first {fm.PART:.0f} s of {seconds:.0f})" if m["sampled"] else "")
            some.append((title, x, rate, m))
        del parts
    files = []
    if some:
        im = foley_draw.sheet(some, a.get("note", ""))
        p = os.path.join(staging, "picture.png")
        im.save(p, compress_level=6)
        if os.path.getsize(p) > 950_000 and a.get("loose"):
            os.remove(p)
            p = p[:-3] + "jpg"
            im.save(p, quality=88, subsampling=0)
        files.append({"staged": p, "key": "picture"})
    return {"rows": rows, "files": files}


def waves(a, staging):
    """For the taste board: length, loudness and words of each sound, and its wave without a background, for a dark and a light page."""
    import foley_draw
    import foley_measure as fm
    import foley_words as fw
    from PIL import Image, ImageDraw
    rows, files = [], []
    for s in a["sounds"]:
        try:
            parts, rate, seconds = fm.parts(s["path"])
            if seconds > s["most"]:
                raise fm.Bad(f"it is {seconds:.0f} seconds long, {s['most']} is the most")
            m = fm.measure(parts, rate, seconds)
            if m["sampled"]:
                parts = fm.parts(s["path"], whole=True)[0]
        except (fm.Bad, OSError) as e:
            rows.append({"error": str(e) if isinstance(e, fm.Bad) else f"it can't be read ({type(e).__name__})"})
            continue
        if m.get("silent"):
            rows.append({"error": "it is silent"})
            continue
        rows.append({"seconds": seconds, "loud": m["lufs_max"], "words": fw.words(m)})
        im = Image.new("RGBA", (960, 200), (0, 0, 0, 0))
        foley_draw._wave(ImageDraw.Draw(im), parts[0][:, :2].mean(axis=1), rate, 0, 0, 960, 200, (47, 129, 247, 120), (47, 129, 247, 255), (128, 128, 128, 90))
        p = os.path.join(staging, f"{s['key']}.webp")
        im.save(p, "WEBP", quality=90)
        files.append({"staged": p, "key": s["key"]})
        del parts
    return {"rows": rows, "files": files}


def _made(x, rate, name, ext, staging):
    import foley_make as mk
    import foley_measure as fm
    p = os.path.join(staging, f"{name}{ext}")
    mk.save(x, rate, p, staging)
    return p, fm.one(p)


def edit(a, staging):
    import foley_make as mk
    x, rate, notes = mk.edit(a, staging)
    p, m = _made(x, rate, "result", a["ext"], staging)
    return {"m": m, "notes": notes, "files": [{"staged": p, "key": "result"}]}


def match(a, staging):
    import foley_make as mk
    import foley_measure as fm
    rows, files, ch = [], [], 1 if a.get("mono") else None
    for i, s in enumerate(a["sounds"]):
        row = {"path": s["path"]}
        try:
            was = mk.about(s["path"])
            x, rate = mk.take({"path": s["path"]}, ch=ch)
            row.update(was_rate=was[0], was_channels=was[1], rate=rate, channels=x.shape[1])
            row.update(now=round(mk.loud(x, rate, a["by"]), 1), peak=round(mk.peak_db(x), 1))
            if row["peak"] < -89:
                raise fm.Bad(f"{os.path.basename(s['path'])} is silent.")
            row["seconds"], row["room"] = round(len(x) / rate, 2), mk.safe_gain(x, 200)[0]
        except (fm.Bad, OSError) as e:
            row["error"] = str(e)
        rows.append(row)
    good = sorted(r["now"] for r in rows if "now" in r and "error" not in r)
    target = a.get("target")
    if target is None and good:
        target = good[len(good) // 2] if len(good) % 2 else round((good[len(good) // 2 - 1] + good[len(good) // 2]) / 2, 1)
    for i, (s, row) in enumerate(zip(a["sounds"], rows)):
        if "error" in row:
            continue
        want = target - row["now"]
        gain = min(want, row.pop("room"))
        row.update(gain=round(gain, 1), then=round(row["now"] + gain, 1), short=round(max(0, want - gain), 1))
        if not a["dry_run"]:
            try:
                x, rate = mk.take({"path": s["path"]}, ch=ch)
                p = os.path.join(staging, f"{i:04d}{s['ext']}")
                mk.save(x * 10 ** (gain / 20), rate, p, staging)
                files.append({"staged": p, "key": str(i)})
            except (fm.Bad, OSError) as e:
                row["error"] = str(e)
    return {"rows": rows, "target": target, "files": files}


def vary(a, staging):
    import foley_draw
    import foley_make as mk
    import foley_measure as fm
    rows, files, some = [], [], []
    parts, rate, seconds = fm.parts(a["path"])
    first = fm.measure(parts, rate, seconds)
    some.append(("the original", parts[0][:, :2].mean(axis=1), rate, first))
    for i, c in enumerate(mk.plan(a["count"], a["strength"], a["seed"]), 1):
        x, rate, g, why = mk.vary(a["path"], c)
        p, m = _made(x, rate, f"{i:02d}", a["ext"], staging)
        rows.append({**c, "gain_db": g, "m": m})
        files.append({"staged": p, "key": str(i)})
        some.append((f"version {i}", x.mean(axis=1), rate, m))
    if a["picture"]:
        p = os.path.join(staging, "picture.png")
        foley_draw.sheet(some[:9], "The original and what was made of it").save(p)
        files.append({"staged": p, "key": "picture"})
    return {"first": first, "rows": rows, "files": files}


def lay(a, staging):
    import foley_make as mk
    import foley_measure as fm
    film = a.get("film")
    if film:
        p = fm.tool(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,avg_frame_rate,duration:format=duration", "-of", "json", *fm.source(film)], seconds=60)
        d = json.loads(p.stdout or b"{}")
        v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), None)
        if p.returncode or not v:
            raise fm.Bad(f"{os.path.basename(film)} can't be read as a video.")
        a["seconds"] = float(v.get("duration") or d["format"]["duration"])
        up, _, down = str(v.get("avg_frame_rate") or "0/1").partition("/")
        a["fps"] = a.get("fps") or (float(up) / float(down or 1) if float(down or 1) else 0)
        a["keep_sound"] = a.get("keep_sound", True) and any(s.get("codec_type") == "audio" for s in d["streams"])
    late = []
    for i, s in enumerate(a["sounds"], 1):
        if s.get("frame") is not None:
            if not a.get("fps"):
                raise fm.Bad("Frames need fps: how many frames a second the animation has.")
            s["at"] = s["frame"] / a["fps"]
    if not a.get("seconds"):
        a["seconds"] = max(s["at"] + mk.about(s["path"])[2] for s in a["sounds"])
    if a["seconds"] > mk.MOST:
        raise fm.Bad(f"{a['seconds']:.0f} s is too long; {mk.MOST:.0f} s is the most.")
    keep = []
    for i, s in enumerate(a["sounds"], 1):
        if s["at"] >= a["seconds"]:
            late.append(f"sound {i} ({os.path.basename(s['path'])}) would start at {s['at']:.2f} s, after the end ({a['seconds']:.2f} s)")
        else:
            keep.append(s)
    if not keep:
        raise fm.Bad("No sound starts before the end, so nothing was made: " + "; ".join(late[:3]) + ".")
    a["sounds"] = keep
    if a["dry_run"]:
        return {"seconds": a["seconds"], "rows": [{"at": round(s["at"], 3), "name": os.path.basename(s["path"])} for s in keep], "late": late, "notes": [], "files": []}
    x, rate, rows = mk.lay(a, staging)
    notes = []
    if mk.peak_db(x) < -89:
        raise fm.Bad("The result would be silent.")
    if a.get("loudness") is not None:
        _, why = mk.level_to(x, rate, a["loudness"], "whole")
        notes += [why] if why else []
    elif mk.peak_db(x) > mk.CEILING:
        over = mk.peak_db(x) - mk.CEILING
        x *= 10 ** (-over / 20)
        notes.append(f"made {over:.1f} dB quieter as a whole, so the sum doesn't clip")
    whole, _ = fm.loudness(fm.blocks(x, rate))
    e = fm.level(x, rate, 50)
    quiet, best, at = 0, 0, 0
    for i, v in enumerate(e):
        quiet = quiet + 1 if v < 0.003 else 0
        if quiet > best:
            best, at = quiet, i + 1 - quiet
    sound = os.path.join(staging, "sound.wav" if film else f"result{a['ext']}")
    mk.save(x, rate, sound, staging)
    peak = mk.peak_db(x)
    del x
    out = sound
    if film:
        out = os.path.join(staging, f"result{a['ext']}")
        p = fm.tool(["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-threads", "2", *fm.source(film), "-i", sound, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac",
                     "-b:a", "192k", "-movflags", "+faststart", "-map_metadata", "-1", "-y", out])
        os.remove(sound)
        if p.returncode:
            raise fm.Bad(f"The video could not be written: {fm.said(p)}.")
    return {"seconds": a["seconds"], "rows": rows, "late": late, "notes": notes, "lufs": round(whole, 1), "peak": round(peak, 1), "gap": [round(at / 20, 2), round(best / 20, 2)],
            "files": [{"staged": out, "key": "result"}]}


def pictures(a, staging):
    """A sheet of small pictures for the asset search."""
    from PIL import Image, ImageDraw

    from w_base import DIM, INK, PAD, PANEL, Bad, Sheet, fit, font, ground, open_rgba, short
    n, cols = len(a["items"]), min(6, max(3, -(-len(a["items"]) // 3)))
    w, h = 210, 168
    rows = -(-n // cols)
    s = Sheet(PAD + cols * (w + 14) - 14 + PAD, 88 + rows * (h + 58 + 14) - 14 + PAD, a["title"], a["note"])
    d = ImageDraw.Draw(s.im)
    wrong = []
    for i, it in enumerate(a["items"]):
        x, y = PAD + i % cols * (w + 14), 88 + i // cols * (h + 58 + 14)
        d.rectangle((x, y, x + w - 1, y + h + 57), fill=PANEL)
        s.im.paste(ground("checker", w, h).point(lambda v: v // 3 + 28) if it.get("picture") else Image.new("RGBA", (w, h), PANEL), (x, y))
        try:
            if not it.get("picture"):
                raise Bad("no picture")
            if os.path.getsize(it["picture"]) > 60_000_000:
                raise Bad("too large to show")
            with Image.open(it["picture"]) as im:
                im.draft("RGB", (w * 2, h * 2))   # a large JPEG is opened small
            small = fit(open_rgba(it["picture"]), w - 12, h - 12)
            s.put(small, x, y, w, h)
        except (Bad, OSError, ValueError) as e:
            if it.get("picture"):
                wrong.append(f"{it['name']}: {e if isinstance(e, Bad) else type(e).__name__}")
            d.text((x + w / 2, y + h / 2), "no picture" if str(e) == "no picture" else "can't be shown", font=font(14), fill=DIM, anchor="mm")
        d.text((x + 10, y + h + 8), short(it["name"], font(15, True), w - 20), font=font(15, True), fill=INK)
        d.text((x + 10, y + h + 31), short(it["below"], font(13), w - 20), font=font(13), fill=DIM)
    p = os.path.join(staging, "sheet.png")
    im = s.done()
    im.save(p)
    if os.path.getsize(p) > 950_000 and a.get("loose"):
        os.remove(p)
        p = p[:-3] + "jpg"
        im.save(p, quality=88)
    return {"wrong": wrong, "files": [{"staged": p, "key": "sheet"}]}


def answer(req: dict) -> str:
    import foley_measure as fm
    from w_base import Bad
    try:
        said = {"measure": measure, "facts": facts, "waves": waves, "edit": edit, "match": match, "vary": vary, "lay": lay, "pictures": pictures}[req["op"]](req["args"], req["staging"])
    except (fm.Bad, Bad) as e:
        said = {"refused": str(e)}
    except MemoryError:
        said = {"refused": "That needs more memory than this PC has free right now. Take fewer or shorter sounds."}
    return json.dumps(said, ensure_ascii=False, default=lambda v: v.item() if hasattr(v, "item") else str(v))


def main() -> None:
    req = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    if req["args"].get("calm"):
        calm()
    sys.stdout.buffer.write(answer(req).encode("utf-8"))


if __name__ == "__main__":
    main()
