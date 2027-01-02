"""check and export: calls on Easel's own tools/pipeline/pixelcheck.py, so a session gets the same numbers and files as Easel's
own build. True pixel art only. Runs only in the child process."""
from __future__ import annotations

import importlib.util
import os

import numpy as np
from PIL import Image

from easel_base import Bad, Out, frames, num, numbers, page, rgb, spec, whole_webp


def easel(a: dict):
    p = os.path.join(a["pipeline"], "pixelcheck.py")
    if not os.path.isfile(p):
        raise Bad("This Easel has no tools/pipeline/pixelcheck.py, so its checks can't be called.")
    s = importlib.util.spec_from_file_location("easel_pixelcheck", p)
    m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    return m


def zoomed(fs) -> int:
    """How many times these frames were enlarged: the largest k whose k x k blocks each have one colour."""
    h, w = fs[0].shape[:2]
    for k in range(min(16, h // 8, w // 8), 1, -1):
        if h % k or w % k:
            continue
        if all((f == np.repeat(np.repeat(f[::k, ::k], k, 0), k, 1)).all() for f in fs[:4]):
            return k
    return 1


def load(a: dict):
    fs, ms = frames(a["src"])
    for f in fs:
        f[f[..., 3] == 0] = 0
    k = zoomed(fs)
    return [f[::k, ::k].copy() for f in fs] if k > 1 else fs, ms, k


def colours(v, pc):
    if not v:
        return None
    return pc.palette_keys([[int(round(float(x) * 255)) for x in rgb(c, "a palette colour")] for c in v])


def some(at: list, most=12) -> str:
    return ", ".join(map(str, at[:most])) + (f" and {len(at) - most} more" if len(at) > most else "")


def judged(pc, fs, pal, loop: bool, still) -> tuple[list[str], list[str], dict]:
    """(what is wrong, what to look at, all numbers)."""
    rows, wrong, look = [], [], []
    for f in fs:
        r = pc.frame_report(f, pal)
        rows.append({**r, "enclosed_gaps": [int(x) for x in r["enclosed_gaps"]]})

    def at(key):
        return [i for i, r in enumerate(rows, 1) if r[key]]
    if x := at("partial_alpha_px"):
        wrong.append(f"half see-through pixels in frame {some(x)}")
    if x := at("off_palette_colours"):
        wrong.append(f"colours outside the palette in frame {some(x)}")
    every = len(pc.frames_palette(fs)) if any(f[..., 3].any() for f in fs) else 0
    if every > 255:
        wrong.append(f"{every} colours: a GIF holds 255, and pixel art needs far fewer")
    if x := at("edge_px"):
        look.append(f"the drawing touches the frame's edge in frame {some(x)}")
    if x := at("lone_px"):
        look.append(f"single loose pixels in frame {some(x)}")
    if x := at("holes_1px"):
        look.append(f"holes of one pixel in frame {some(x)}")
    if x := at("enclosed_gaps"):
        look.append(f"small see-through gaps inside the drawing in frame {some(x)}")
    data = {"colours": every, "frames": rows}
    if len(fs) > 1:
        m = pc.motion_report(fs, loop)
        m["pops"] = [{"frame": int(k) + 1, "changed_px": int(v)} for k, v in m["pops"]]
        data["motion"] = m
        if m["pops"]:
            look.append(f"sudden jumps at frame {some([p['frame'] for p in m['pops']])}")
        if m["isolated_share"] > .02:
            look.append(f"shimmer: {m['isolated_share'] * 100:.1f} % of all changed pixels stand alone")
        if loop and m["first_equals_last"]:
            look.append("the first and last frame are the same, so the loop stands still for one frame")
        if m["identical_neighbours"]:
            look.append(f"{m['identical_neighbours']} frame(s) equal the one before (a hold, if that is meant)")
        if still:
            mask = pc.box_mask(fs[0].shape, [[int(v) for v in numbers(b, 4, "still", 0, 1e5)] for b in still])
            c = pc.static_region_changes(fs, mask)
            data["still"] = c
            if x := [i for i, v in enumerate(c, 1) if v]:
                wrong.append(f"the part that should stand still changes in frame {some(x)}")
    return wrong, look, data


def check(a: dict, out: Out) -> dict:
    pc = easel(a)
    fs, ms, k = load(a)
    wrong, look, data = judged(pc, fs, colours(a.get("palette"), pc), a.get("loop", True), spec(a.get("still") or [], "still"))
    h, w = fs[0].shape[:2]
    out.look(page(fs, 16, title=f"{len(fs)} frames of {w} x {h} px", pixel=True))
    text = (f"{'Not clean' if wrong else 'Clean pixel art'}: {len(fs)} frames of {w} x {h} px, {data['colours']} colours" + (f", given {k} times enlarged" if k > 1 else "") + ". "
            + (f"Wrong: {'; '.join(wrong)}. " if wrong else "") + (f"Worth a look: {'; '.join(look)}." if look else "Nothing else stands out."))
    if len(fs) > 1:
        m = data["motion"]
        text += f" Movement: usually {m['median_step']:,} px change per frame, at most {m['max_step']:,}" + (f", {m['seam']:,} at the loop's seam." if m["seam"] is not None else ".")
    if not a.get("detail"):
        data = {"clean": not wrong, "colours": data["colours"], "zoom": k, "wrong": wrong, "look_at": look}
    return {"text": text, "data": {**data, "frame": [w, h], "count": len(fs), **({"ms": ms} if ms else {})}}


def export(a: dict, out: Out) -> dict:
    pc = easel(a)
    fs, had, k = load(a)
    n = len(fs)
    ms = a.get("ms") or had or [83]
    if len(ms) == 1:
        ms = ms * n
    if len(ms) != n:
        raise Bad(f"ms has {len(ms)} times for {n} frames. Give one time for all, or one for each.")
    ms = [int(num(x, "ms", 10, 60000)) for x in ms]
    loop = a.get("loop", True)
    wrong, look, data = judged(pc, fs, colours(a.get("palette"), pc), loop, None)
    if wrong:
        raise Bad(f"Not exported, this is not clean pixel art: {'; '.join(wrong)}. Fix the frames first. (For smooth drawings use overarch's sheet_make or frames_to_video.)")
    big = max(a.get("scales") or [1, 4, 8])
    if fs[0].shape[0] * fs[0].shape[1] * big * big > 16_000_000:
        raise Bad(f"{big} times enlarged, one frame would have more than 16 million pixels. Give smaller scales.")
    name, scales = a["name"], sorted(set(a.get("scales") or [1, 4, 8]))
    if sum(1 for z in scales if 1 < z <= 4) > 1:
        raise Bad("Easel names every size from 2 to 4 the same (name.gif, name.webp), so take only one of them.")
    made = os.path.join(str(out.folder), "export")
    pc.export_all(fs, made, name, ms, scales=tuple(scales), cols=a.get("cols") or 8)
    keys = pc.palette_keys(pc.frames_palette(fs))
    bad, tested = [], 0
    for z in scales:
        for f in ([f"{name}_1x.gif"] if z == 1 else [f"{name}.gif", f"{name}.webp"] if z <= 4 else [f"{name}_{z}x.webp"]):
            if f.endswith(".webp"):
                whole_webp([Image.fromarray(pc.zoom(x, z)) for x in fs], ms, os.path.join(made, f))
            r = pc.verify_export(os.path.join(made, f), fs, z, keys, ms if f.endswith(".webp") else None)
            tested += 1
            if not r["ok"]:
                bad.append(f"{f}: {r['px_differ']} pixels differ, {r['off_palette']} strange colours, {r['frames']} of {n} frames")
    if bad:
        raise Bad(f"The export was read back and is not the same as your frames: {'; '.join(bad)}. Nothing was written.")
    for top, _, files in os.walk(made):
        for f in sorted(files):
            p = os.path.join(top, f)
            out.files.append({"key": "export", "staged": p, "name": os.path.relpath(p, made).replace("\\", "/")})
    odd = [x for x in ms if x % 10]
    h, w = fs[0].shape[:2]
    text = (f"{n} frames of {w} x {h} px, {sum(ms)} ms, sizes {', '.join(f'{z}x' for z in scales)}. Read back: all {tested} animations are the same as your frames, pixel for pixel."
            + (" GIF counts in steps of 10 ms, so there the times are rounded; WebP has them exactly." if odd else "") + (f" Worth a look: {'; '.join(look)}." if look else ""))
    return {"text": text, "data": {"frame": [w, h], "count": n, "ms": ms if len(set(ms)) > 1 else ms[0], "scales": scales, "colours": data["colours"], "look_at": look}}
