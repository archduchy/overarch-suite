"Easel's tools for Claude:"
from __future__ import annotations

import json
import os
import re
import secrets
import shutil
import tempfile
from pathlib import Path

from .. import folders, pics
from ..safe import MEDIA_MEMORY, Refused, choice, flag, inside, line, many, number, obj, path, read_json, run, text, when
from ..small import _d, _l
from ..tool import WRITTEN, Tool
from . import easel_draw

HERE = Path(__file__).resolve().parent
PICTURE = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp")
MOVING = (".png", ".gif", ".webp")
MOST_JSON = 4_000_000


# ---- the child -----------------------------------------------------------------------------------------------------------
def _draw(app, tool: str, a: dict, args: dict, cancel, seconds: int, name: str, endings=(".png",), extra=None) -> dict:
    """Runs one drawing tool. Its main result goes to `to`; extra: {key: checked path} for more files.
    Everything that could refuse a path is asked before the work starts."""
    to, over = a.get("to"), a.get("overwrite", False)
    ways = {"to": to} | (extra or {})
    for k, p in ways.items():
        if p is not None and k != "frames_to":
            _spare(app, folders.write_path(p, over, endings=(".npz",) if k == "map_to" else endings, dry=True))
    if ways.get("frames_to") is not None:
        _spare(app, folders.write_folder(ways["frames_to"], dry=True))
    want = {k: True for k in ways if ways[k] is not None or k == "map_to"}
    want["to"] = Path(to).suffix.lower() if to else endings[0]
    staging = Path(tempfile.mkdtemp(prefix="oveasel-"))
    try:
        r = _child(app, tool, args, want, staging, seconds, cancel)
        done, shown, n = {}, None, 0
        single = Path(folders.write_folder(ways["frames_to"])) if ways.get("frames_to") is not None else None
        for f in r["files"]:
            k = f["key"]
            if k == "frames_to":
                n += 1
                at = folders.write_path(str(single / f"frame_{n:03d}.png"), over)
                done[k] = str(single)
            elif k == "look":
                at = folders.write_path(None, name=f"{name}-look.png")
                shown = at
            elif k == "map_to":
                at = folders.write_path(ways[k], over) if ways[k] is not None else folders.write_path(None, name=f"{name}-light.npz")
                done[k] = at.as_posix()
            else:
                at = folders.write_path(to, over) if to is not None else folders.write_path(None, name=f"{name}{endings[0]}")
                done[k] = at.as_posix()
            _move(f["staged"], at, over)
        if r.get("show"):
            shown = done.get(r["show"])
        return {"text": r["text"], "data": {**r["data"], **done}, "images": [str(shown)] if shown else []}
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def _child(app, tool, args, want, staging, seconds, cancel) -> dict:
    exe, libs = pics._exe(app)
    said = run([exe, "-I", "-B", str(HERE / "easel_worker.py"), libs], staging, seconds,
               json.dumps({"tool": tool, "args": args, "want": want, "staging": str(staging)}), cancel, {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"},
               memory=MEDIA_MEMORY)
    r = json.loads(said)
    if r.get("refused"):
        raise Refused(r["refused"])
    return r


def _move(staged: str, to: Path, over: bool) -> None:
    part = to.with_name(f"{to.name[:200]}.{secrets.token_hex(3)}.part")
    try:
        shutil.copyfile(staged, part)
        (os.replace if over else os.rename)(part, to)  # rename says no when somebody was faster
    except OSError as e:
        try:
            os.remove(part)
        except OSError:
            pass
        raise Refused(f"{to.as_posix()} could not be written ({e.strerror or type(e).__name__}).") from None


def _spare(app, p) -> None:
    'Details left out.'
    p = Path(p)
    top = os.path.normcase(str(inside(app.folder, "output"))) + os.sep
    if os.path.normcase(str(p)).startswith(top) and p.is_file():
        raise Refused(f"{p.as_posix()} is a finished file in Easel's output/. Those are never written over; take a new name or folder.")


# ---- inputs --------------------------------------------------------------------------------------------------------------
def _source(a: dict) -> dict:
    """`frames`: a folder of pictures, a GIF or WebP, or a sheet with cols and rows."""
    p = a["frames"]
    if Path(p).suffix.lower() not in PICTURE:
        top = folders.read_folder(p)
        fs = [folders.read_path(str(e)) for e in top.iterdir() if e.suffix.lower() in PICTURE and e.is_file()]
        kinds = {Path(f).suffix.lower() for f in fs}
        fs = [f for f in fs if Path(f).suffix.lower() == ".png"] if ".png" in kinds else fs
        if len(fs) < 2:
            raise Refused(f"{p} has {len(fs)} picture{'s' * (len(fs) != 1)} in it. A folder of frames needs at least 2 PNGs.")
        files = [str(f) for f in sorted(fs, key=lambda f: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", Path(f).name.lower())])]
    else:
        files = [str(folders.read_path(p, PICTURE))]
    return {"files": files, **{k: a[k] for k in ("cols", "rows", "count") if k in a}}


def _given(a: dict, key: str, what: str):
    """The JSON itself, or the same as a file."""
    f = a.get(f"{key}_file")
    if (a.get(key) is None) == (f is None):
        raise Refused(f"Give either `{key}` ({what}) or `{key}_file` (a .json file with it).")
    if f is None:
        return a[key]
    p = folders.read_path(f, (".json",))
    if p.stat().st_size > MOST_JSON:
        raise Refused(f"{p.name} is larger than {MOST_JSON // 10 ** 6} MB.")
    try:
        return json.loads(p.read_text(encoding="utf-8-sig"))
    except ValueError as e:
        raise Refused(f"{p.name} is not valid JSON: {line(e, 120)}.") from None


def _inner(d, *names) -> None:
    """Picture paths inside a JSON go through the same check as every other path."""
    for k in names:
        if isinstance(d, dict) and d.get(k) is not None:
            if not isinstance(d[k], str):
                raise Refused(f"{k} has to be a path.")
            d[k] = str(folders.read_path(d[k], PICTURE))


def _keep(a: dict, *names) -> dict:
    return {k: a[k] for k in names if k in a}


# ---- Easel's own check and export ----------------------------------------------------------------------------------------
def easel_check(app, a, cancel):
    args = {"pipeline": str(inside(app.folder, "tools", "pipeline")), "src": _source(a), **_keep(a, "palette", "loop", "still", "detail")}
    return _draw(app, "check", {}, args, cancel, 100, "pixel-check")


def easel_export(app, a, cancel):
    args = {"pipeline": str(inside(app.folder, "tools", "pipeline")), "src": _source(a), **_keep(a, "name", "ms", "palette", "loop", "scales", "cols")}
    over = a.get("overwrite", False)
    staging = Path(tempfile.mkdtemp(prefix="oveasel-"))
    try:
        if a.get("to") is not None:
            folders.write_folder(a["to"], dry=True)
        r = _child(app, "export", args, {}, staging, 280, cancel)
        to = Path(folders.write_folder(a.get("to"), name=a["name"]))
        ways = [(f["staged"], str(to / f["name"])) for f in r["files"]]
        there = []
        for _, w in ways:  # all of them before the first is written
            _spare(app, w)
            if os.path.exists(w) and not over:
                there.append(Path(w).name)
        if there:
            raise Refused(f"{to.as_posix()} already has {', '.join(there[:4])}{' and more' * (len(there) > 4)}. Take another folder or name, or overwrite: true (the old files are kept).")
        if a.get("dry_run"):
            return {"text": f"Would write {len(ways)} files into {to.as_posix()}. {r['text']}", "data": {**r["data"], "to": to.as_posix(), "files": [f["name"] for f in r["files"]]}}
        for staged, w in ways:
            (to / Path(w).relative_to(to).parent).mkdir(parents=True, exist_ok=True)
            _move(staged, folders.write_path(w, over), over)
        main = [f["name"] for f in r["files"] if "/" not in f["name"]]
        return {"text": f"Exported to {to.as_posix()}: {', '.join(main)} and the single frames in frames/. {r['text']}", "data": {**r["data"], "to": to.as_posix(), "files": main}}
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def _store(app) -> dict:
    return _d(read_json(app.folder, ".pixelhub", "feedback.json"))


def _tag(p) -> str:
    s = os.stat(p)
    return f"{s.st_size}-{s.st_mtime_ns}"


def _exports(d: Path) -> dict:
    """{export: [its gif and webp files]} of one folder."""
    out = {}
    try:
        for e in os.scandir(d):
            if e.is_file(follow_symlinks=False) and e.name.lower().endswith((".gif", ".webp")):
                out.setdefault(re.sub(r"_(\d+)x$", "", Path(e.name).stem), []).append(Path(e.path))
    except OSError:
        pass
    return out


def easel_rounds(app, a, cancel):
    store = _store(app)
    marks = _d(store.get("marks"))
    folder = a.get("animation")
    if not folder:  # every verdict there is, newest first
        rows = [(str(_d(m).get("t")), key, _d(m).get("mark")) for key, ms in marks.items() for m in _d(ms).values()]
        rows = sorted((r for r in rows if r[2]), reverse=True)
        return _paged(a, [f"- {when(t) or t}: {key}, {line(m, 20)}" for t, key, m in rows], "verdicts of the owner, newest first",
                      "The owner has not judged any round yet.", [{"animation": k, "mark": m, "when": when(t)} for t, k, m in rows])
    if not re.fullmatch(r"[\w][\w .-]{0,80}", folder) or folder.endswith("."):
        raise Refused("animation is the folder's name, as `animations` lists it.")
    top = inside(app.folder, "output", folder)
    if not top.is_dir():
        raise Refused(f"There is no animation “{line(folder, 60)}” in Easel. `animations` lists them.")
    places = [("current", top)]
    try:
        places += [(e.name, Path(e.path)) for e in os.scandir(top) if e.is_dir(follow_symlinks=False) and e.name.lower().startswith("prev")]
    except OSError:
        pass
    rows, seen = [], set()
    for key, d in places:
        for name, files in _exports(d).items():
            ms, m = _d(marks.get(f"{folder}/{name}")), None
            for f in files:
                t = _tag(f)
                if t in ms:
                    m = _d(ms[t])
                    seen.add((name, t))
            rows.append({"round": key, "export": name, "changed": max(f.stat().st_mtime for f in files), "files": [f.name for f in sorted(files)],
                         "path": d.as_posix(), "mark": line(_d(m).get("mark"), 20) if m else "", "judged": when(_d(m).get("t")) if m else ""})
    rows.sort(key=lambda r: (r["round"] != "current", -r["changed"]))
    for r in rows:
        r["changed"] = when(r["changed"])
    gone = [{"export": key.split("/", 1)[1], "mark": line(_d(m).get("mark"), 20), "judged": when(_d(m).get("t"))}
            for key, ms in marks.items() if key.startswith(folder + "/") for t, m in _d(ms).items() if (key.split("/", 1)[1], t) not in seen]
    lines = [f"- {r['round']}: {r['export']}, changed {r['changed']}" + (f", {r['mark']} {r['judged']}" if r["mark"] else ", not judged") for r in rows]
    lines += [f"- {g['export']}, {g['mark']} {g['judged']}: that file is no longer there" for g in gone]
    return _paged(a, lines, f"rounds of {folder}, the current one first", f"{folder} has no exports yet.", [*rows, *gone])


def easel_notes(app, a, cancel):
    d, want, find = _store(app), a.get("status", "all"), a.get("animation", "").lower()
    ns = [_d(n) for n in [*_l(d.get("notes")), *_l(d.get("archive"))]]
    rows = []
    for n in ns:
        st = "open" if n.get("status") == "open" else "closed"
        if not n.get("id") or want not in ("all", st) or find not in str(n.get("anim", "")).lower():
            continue
        what = "; ".join(x for x in (", ".join(line(r, 60) for r in _l(n.get("reasons"))), line(n.get("text"), 400)) if x) or "look at this"
        rows.append({"id": line(n["id"], 10), "animation": line(n.get("anim"), 100), "status": st, "frames": [n.get("a"), n.get("b")], "box": n.get("box"),
                     "said": what, "written": when(n.get("t")), "closed": when(n.get("closed")) if st == "closed" else ""})
    rows.sort(key=lambda r: (r["status"] != "open", r["closed"] or r["written"]))
    lines = [f"- {r['id']} {r['animation']}, " + (f"frames {r['frames'][0]} to {r['frames'][1]}, " if r["frames"][0] is not None else "")
             + (f"closed {r['closed']}".strip() if r["status"] == "closed" else "OPEN") + (f", written {r['written']}" if r["written"] else "") + f": “{r['said']}”" for r in rows]
    return _paged(a, lines, f"notes of the owner{'' if want == 'all' else f', {want}'}", "There are no such notes.", rows)


def _paged(a, lines, what, none, rows):
    if not lines:
        return {"text": none, "data": {"rows": [], "total": 0}}
    n, p = 30, a.get("page", 1)
    pages = -(-len(lines) // n)
    if p > pages:
        raise Refused(f"There are only {pages} pages.")
    at = slice((p - 1) * n, p * n)
    return {"text": f"{len(lines)} {what}" + (f", page {p} of {pages}" if pages > 1 else "") + ":\n" + "\n".join(lines[at]), "data": {"rows": rows[at], "total": len(lines), "page": p, "pages": pages}}


# ---- drawing helpers -----------------------------------------------------------------------------------------------------
def shape_sheet(app, a, cancel):
    if (a.get("shape") is None) == (a.get("svg") is None):
        raise Refused("Give either `shape` (a PNG with a see-through background, or an .svg file) or `svg` (the text of a path).")
    src = {"svg": a["svg"]} if a.get("svg") else {"file": str(folders.read_path(a["shape"], (*PICTURE, ".svg")))}
    beside = a.get("light_map")
    if beside is None and a.get("to") is not None:
        beside = str(Path(a["to"]).with_suffix("")) + "-light.npz"
    return _draw(app, "shape_sheet", a, {"shape": src, **_keep(a, "motion", "colours", "frames", "size", "cols", "margin", "ms")}, cancel, 280, "shape",
                 MOVING, {"map_to": beside, "frames_to": a.get("frames_to")})


def shape_recolour(app, a, cancel):
    p = folders.read_path(a["light_map"], (".npz",))
    if p.stat().st_size > 200_000_000:
        raise Refused(f"{p.name} is too large for a light map.")
    return _draw(app, "shape_recolour", a, {"map": str(p), **_keep(a, "colours", "ms")}, cancel, 280, "shape", MOVING, {"frames_to": a.get("frames_to")})


def inbetween(app, a, cancel):
    parts = _given(a, "parts", "the moving parts")
    for p in parts if isinstance(parts, list) else ():
        _inner(p, "layer", "layer_b")
    first = str(folders.read_path(a["first"], PICTURE))
    second = str(folders.read_path(a["second"], PICTURE)) if a.get("second") else first
    return _draw(app, "inbetween", a, {"a": first, "b": second, "parts": parts, **_keep(a, "frames", "ms", "cols", "change", "pixel")}, cancel, 280, "inbetween",
                 MOVING, {"frames_to": a.get("frames_to")})


def onion(app, a, cancel):
    return _draw(app, "onion", a, {"src": _source(a), **_keep(a, "frame", "before", "after", "every", "loop", "light", "arcs", "follow")}, cancel, 100, "onion")


def loop_make(app, a, cancel):
    return _draw(app, "loop_make", a, {"src": _source(a), "ms": a.get("ms"), "cols": a.get("to_cols"), **_keep(a, "how", "overlap", "pixel")}, cancel, 280, "loop",
                 MOVING, {"frames_to": a.get("frames_to")})


def sim(app, a, cancel):
    return _draw(app, "sim", a, _keep(a, "kind", "shape", "frames", "size", "tones", "colours", "speed", "seed", "soft", "pixel", "ms", "cols"), cancel, 280, a["kind"],
                 MOVING, {"frames_to": a.get("frames_to")})


def paint(app, a, cancel):
    d = _given(a, "painting", "size and layers")
    for l in _l(_d(d).get("layers")):
        for o in _l(_d(l).get("ops")):
            if _d(o).get("do") == "picture":
                _inner(o, "file")
    return _draw(app, "paint", a, {"painting": d}, cancel, 200, "painting")


FREE = {"type": "object", "additionalProperties": True}
FRAMES = path("a folder of PNG frames, a GIF or WebP, or one sheet (then with cols and rows)")
SHEET = {"cols": number("for a sheet: its columns", 1, 64), "rows": number("for a sheet: its rows", 1, 64), "count": number("for a sheet: how many cells are used", 1, 240)}
TO = path("where to: .png makes a sheet, .gif or .webp an animation. Left out: a new file in Overarch's own results folder")
OVER = flag("replace a file that is there (the old one is kept); otherwise it is refused")
SINGLE = path("also write every frame as a PNG into this folder")
MS = number("how long a frame stands, in ms", 10, 10000)
COLOUR = text("a colour such as #7db84a", 7, pattern=r"#[0-9a-fA-F]{6}")
SHAPE_COLOURS = {**FREE, "description": "front, front_dark, back, back_dark, tip, root, vein, edge, rim: colours; tones (0 smooth, 2 to 5), soft, edge_width, shade_from: numbers. Without front a PNG keeps its own colours"}

TOOLS = [
    Tool("check", "Easel's own check of pixel art frames: hard edges, palette, loose pixels, holes, jumps, shimmer, the loop's seam. Gives a verdict and a picture.",
         obj(("frames",), frames=FRAMES, **SHEET, palette=many("the only colours allowed", COLOUR, 255), loop=flag("it loops (default true)"),
             still=many("boxes [x0, y0, x1, y1] that must not change", many("a box", number("px", 0, 100000), 4, 4), 20), detail=flag("all numbers of every frame")), easel_check),
    Tool("export", "Easel's standard export of finished pixel art frames: GIF, WebP, sheet with its JSON and single frames, read back pixel for pixel. Refuses anything that isn't clean pixel art.",
         obj(("frames", "name"), frames=FRAMES, **{k: v for k, v in SHEET.items() if k != "cols"}, cols=number("columns, of a given sheet and of the new one", 1, 64),
             name=text("the export's name", 60, pattern=r"[a-z0-9][a-z0-9_-]*"), to=path("the folder for it; left out: a new one in Overarch's results folder"),
             ms=many("ms per frame: one number for all, or one for each", number("ms", 10, 60000), 240), scales=many("whole-number sizes (default 1, 4, 8)", number("times", 1, 16), 5),
             palette=many("the only colours allowed", COLOUR, 255), loop=flag("it loops (default true)"), overwrite=OVER, dry_run=flag("only say what would be written")),
         easel_export, changes=True, long=True, now=WRITTEN),
    Tool("rounds", "The versions (rounds) of one animation with dates and the owner's verdict on each; without a name, all verdicts, newest first.",
         obj(animation=text("the folder's name, as `animations` lists it", 81), page=number("page", 1, 1000)), easel_rounds),
    Tool("notes", "The owner's notes, open and closed, with their dates. `review` has the open ones in Easel's own words.",
         obj(animation=text("only animations with this in their name", 80), status=choice("which", "all", "open", "closed"), page=number("page", 1, 1000)), easel_notes),
    Tool("shape_sheet", "Turn a flat shape (leaf, petal, feather, paper) into a looping sheet: really bent, turned in space and lit, never squashed. Saves a light map for new colours.",
         obj(shape=path("a PNG with a see-through background, or an .svg file; its root at the bottom, its tip at the top"), svg=text("instead: the text of an SVG path", 200000),
             motion={**FREE, "description": "{\"like\": rock, tumble (default), screw, spin or flutter} and what differs: cup, bend, twist, fold, wave, turn, drift, view (see the guide)"},
             colours=SHAPE_COLOURS, frames=number("how many (default 64)", 2, 64), size=number("the sheet's width in px (default 1024)", 32, 2048), cols=number("columns", 1, 16),
             margin=number("space round it in % of the cell (default 6)", 0, 30), ms=MS, to=TO, light_map=path("where the light map (.npz) goes; default: beside `to`"),
             frames_to=SINGLE, overwrite=OVER), shape_sheet, changes=True, long=True, now=WRITTEN),
    Tool("shape_recolour", "New colours for a sheet of shape_sheet from its light map, without rendering again.",
         obj(("light_map", "colours"), light_map=path("the .npz that shape_sheet wrote"), colours=SHAPE_COLOURS, ms=MS, to=TO, frames_to=SINGLE, overwrite=OVER), shape_recolour, changes=True, now=WRITTEN),
    Tool("inbetween", "Frames between two drawings: parts are cut out (or given as layers) and moved, turned, scaled and bent along your paths. It moves drawings, it doesn't redraw.",
         obj(("first",), first=path("the first drawing"), second=path("the second drawing, same size; left out: the first one again (then use layers)"),
             parts=many("each: area [x,y,w,h] or corners, or layer (a picture of the part alone); pivot, to, via, turn, scale, bend, start, end, ease", FREE, 40),
             parts_file=path("instead: a .json file with that list"), frames=number("how many, with both drawings (default 8)", 3, 120), change=many("when the first drawing blends into the second, 0 to 1 (default 0.35, 0.65)", {"type": "number", "minimum": 0, "maximum": 1}, 2, 2),
             pixel=flag("pixel art: no blending, no new colours (default: found out)"), ms=MS, cols=number("columns of the sheet", 1, 16), to=TO, frames_to=SINGLE, overwrite=OVER), inbetween, changes=True, long=True, now=WRITTEN),
    Tool("onion", "One frame with the ones before (orange) and after (blue) shown faintly, and the arcs things move along as lines, with kinks named.",
         obj(("frames", "frame"), frames=FRAMES, **SHEET, frame=number("which frame, from 1", 1, 240), before=number("how many before (default 2)", 0, 8), after=number("how many after (default 2)", 0, 8),
             every=number("every how many frames (default 1)", 1, 30), loop=flag("it loops"), light=flag("on light instead of dark"),
             follow=many("places [x, y] in this frame to follow through all frames", many("x, y", number("px", 0, 100000), 2, 2), 6),
             arcs=many("instead: known ways, each a list of [x, y] per frame", many("a way", many("x, y", {"type": "number", "minimum": -100000, "maximum": 100000}, 2, 2), 240, 2), 12),
             to=path("where the picture goes (.png)")), onion),
    Tool("loop_make", "Hide the seam of a loop: cut to the best stretch, blend the end into the beginning, lay two copies half a loop apart, or forward and back. Says which and how good it is.",
         obj(("frames",), frames=FRAMES, **SHEET, how=choice("default auto: tries and takes the best", "auto", "cut", "blend", "shift", "pingpong"), overlap=number("for blend: how many frames", 1, 120),
             pixel=flag("pixel art: only ways without new colours (default: found out)"), ms=MS, to_cols=number("columns of the new sheet", 1, 16), to=TO, frames_to=SINGLE, overwrite=OVER), loop_make, changes=True, long=True, now=WRITTEN),
    Tool("sim", "Looping smoke, fire, water or lightning as clear stylised shapes in a few flat tones. The same seed always gives the same frames. Drawn, not physically simulated.",
         obj(("kind",), kind=choice("what", "smoke", "fire", "water", "lightning"), shape=choice("smoke: column, burst; fire: flame, ball; water: surface (tiles sideways), fountain; lightning: bolt, orb",
             "column", "burst", "flame", "ball", "surface", "fountain", "bolt", "orb"), frames=number("how many (default 24)", 4, 64), size=number("px of a frame (default 128)", 16, 512), tones=number("how many (default 3)", 1, 5),
             colours=many("own tones instead, from the outside in", COLOUR, 5), speed=number("lives per loop (default 1)", 1, 4), seed=number("another number, another shape (default 1)", 0, 1000000000),
             soft=number("softness of the edges (default 0)", 0, 50), pixel=flag("hard pixels for pixel art"), ms=MS, cols=number("columns of the sheet", 1, 16), to=TO, frames_to=SINGLE, overwrite=OVER), sim, changes=True, long=True, now=WRITTEN),
    Tool("paint", "Paint a picture from one JSON: layers with blend modes, strokes with pressure, shapes, flood fill, smudge, eraser, placed pictures.",
         obj(painting={**FREE, "description": "{size: [w, h], background, layers: [{name, blend, opacity, clip, ops: [{do: stroke, erase, smudge, shape, fill or picture, ...}]}]} (see the guide)"},
             painting_file=path("instead: a .json file with it"), to=path("where the picture goes (.png)"), overwrite=OVER), paint, changes=True, long=True, now=WRITTEN),
    *easel_draw.TOOLS,
]


def health(app) -> list[str]:
    return [] if (Path(app.folder) / "tools/pipeline/pixelcheck.py").is_file() else ["Easel's tools/pipeline/pixelcheck.py is missing: check and export can't run"]
