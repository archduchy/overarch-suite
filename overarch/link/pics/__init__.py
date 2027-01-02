"""The shared picture tools: next to each other, in numbers, as sheets, as film, as Roblox particles. Nothing is uploaded.

This file only checks the inputs, finds the files (link/folders.py) and starts worker.py in a Python that has Pillow and numpy.
The worker writes into a throwaway folder; what worked is then moved to where it belongs, so nothing half done is left behind.

Tools that only look (changes=False) may put their result picture at `to`, but never over a file that is there. Tools that make
files for use (changes=True) also know `overwrite`; the old file is kept then."""
from __future__ import annotations

import fnmatch
import json
import os
import re
import secrets
import shutil
import sys
import tempfile
from pathlib import Path

from .. import folders
from ..safe import FILE_MEMORY, MEDIA_MEMORY, Refused, choice, decimal, flag, line, many, number, obj, path, python_exe, run, text
from ..tool import WRITTEN, Tool

HERE = Path(__file__).resolve().parent
STILL = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tga", ".tif", ".tiff")
VIDEO = (".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi")
COLOUR = re.compile(r"#?(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})")
WORDS = ("dark", "light", "black", "white", "grey", "checker")
QUICK, LONG = 100, 280   # seconds
_python: list[str] = []


# ---- the child -----------------------------------------------------------------------------------------------------------
def _libs(exe: str) -> str:
    """The folder that has Pillow and numpy for this Python, or "". They may lie in the person's own site folder, which -I leaves out,
    so the worker is told the place."""
    p = Path(exe).parent
    p = p.parent if p.name.lower() == "scripts" else p
    ways = [p / "Lib/site-packages"]
    if os.environ.get("APPDATA") and re.fullmatch(r"Python3\d+", p.name):
        ways.append(Path(os.environ["APPDATA"]) / "Python" / p.name / "site-packages")
    return next((str(x) for x in ways if (x / "PIL").is_dir() and (x / "numpy").is_dir()), "")


def _exe(app) -> list[str]:
    """[a Python with Pillow and numpy, where those are]; nothing is started to find out."""
    if not _python:
        first = [python_exe(app) if app is not None else sys.executable, sys.executable]
        home = Path(os.environ.get("LOCALAPPDATA", r"C:\nowhere")) / "Programs/Python"
        first += [str(p) for p in sorted(home.glob("Python3*/python.exe"))]
        for x in first:
            x = str(Path(x).with_name("python.exe"))
            if Path(x).is_file() and (libs := _libs(x)):
                _python[:] = [x, libs]
                break
        else:
            raise Refused("No Python with Pillow and numpy was found on this PC, so the picture tools can't run. The owner can install both with: pip install pillow numpy")
    return _python


def health(app) -> list[str]:
    out = []
    try:
        _exe(app)
    except Refused as e:
        out.append(str(e))
    out += [f"{x} is not in PATH: the picture tools can't read or write videos" for x in ("ffmpeg", "ffprobe") if not shutil.which(x)]
    return out


def _work(app, tool: str, args: dict, cancel, seconds: int, place, here=HERE, start=None) -> dict:
    """Runs the worker of the folder `here` and moves its files. place(files) -> one checked path for each."""
    staging = Path(tempfile.mkdtemp(prefix="ovpics-"))
    try:
        exe, libs = _exe(app)
        said = (start or run)([exe, "-I", "-B", str(here / "worker.py"), libs], staging, seconds, json.dumps({"tool": tool, "args": args, "staging": str(staging)}), cancel,
                   {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"},
                   memory=FILE_MEMORY if here.name == "fx" else MEDIA_MEMORY)
        r = json.loads(said)
        if r.get("refused"):
            raise Refused(r["refused"])
        shown = []
        for f, to in zip(r["files"], place(r["files"])):
            _move(f["staged"], to, args.get("overwrite", False))
            if f["show"] and f["ext"] != "mp4":
                shown.append(to.as_posix())
            f["to"] = to.as_posix()
        return {"text": r["text"], "data": {**r["data"], "files": [f["to"] for f in r["files"]]}, "images": shown, "problems": r["problems"]}
    finally:
        shutil.rmtree(staging, ignore_errors=True)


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


def _one_file(a: dict, name: str, endings=(".png",)):
    """Results that share one name: x.png, x-p2.png, x.mp4."""
    to, over = a.get("to"), a.get("overwrite", False)
    if to is not None:
        folders.write_path(to, over, endings=endings, dry=True)  # said before the work, not after it

    def place(files):
        if not files:
            return []
        if to is None:
            stem = folders.write_path(None, name=f"{name}.png")
        else:
            stem = folders.write_path(to, over, endings=endings, dry=True)
        ways = [str(stem.with_name(f"{stem.stem}{f['tag']}.{f['ext']}")) for f in files]
        if to is not None and len(files) == 1 and stem.suffix.lower().lstrip(".") == files[0]["ext"]:
            ways = [str(stem)]
        for w in ways:
            folders.write_path(w, over, dry=True)
        return [folders.write_path(w, over) for w in ways]
    return place


def _many_files(a: dict, name: str):
    """Results with names of their own go into the folder `to`; the overview beside them is called overview.png."""
    to, over = a.get("to"), a.get("overwrite", False)
    if to is not None:
        folders.write_folder(to, dry=True)

    def place(files):
        if not files:
            return []
        top = folders.write_folder(to, name)
        ways = [str(top / (_safe(f["name"]) if f["name"] else f"overview{f['tag']}.{f['ext']}")) for f in files]
        if len({w.lower() for w in ways}) < len(ways):
            raise Refused("Two results would get the same name. Give the pictures or versions different names.")
        for w in ways:
            folders.write_path(w, over, dry=True)
        return [folders.write_path(w, over) for w in ways]
    return place


def _safe(name: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")[:120] or "result.png"


# ---- finding the files ---------------------------------------------------------------------------------------------------
def _natural(s: str):
    return [(0, int(x)) if x.isdigit() else (1, x) for x in re.split(r"(\d+)", s.lower()) if x]


def _in_folder(folder: str, find: str | None, endings, most: int) -> list[str]:
    top = folders.read_folder(folder)
    want = (find or "*").lower()
    want = want if any(c in want for c in "*?[") else f"*{want}*"
    with os.scandir(top) as it:
        names = sorted((e.name for e in it if e.is_file() and e.name.lower().endswith(endings) and fnmatch.fnmatchcase(e.name.lower(), want)), key=_natural)
    if not names:
        raise Refused(f"There are no pictures{f' like “{line(find, 60)}”' if find else ''} in {top.as_posix()}.")
    if len(names) > most:
        raise Refused(f"{top.as_posix()} has {len(names)} such pictures; {most} is the most for one call. Narrow it with `find`, such as “icon_*”.")
    return [str(folders.read_path(str(top / n))) for n in names]


def _pictures(a: dict, key: str, problems: list[str], most: int) -> list[dict]:
    """The named pictures and those of `folder`. One that can't be found is reported, the rest go on."""
    out = []
    for p in a.get(key) or []:
        try:
            out.append({**p, "path": str(folders.read_path(p["path"], STILL))})
        except Refused as e:
            problems.append(str(e))
    if a.get("folder"):
        out += [{"path": p} for p in _in_folder(a["folder"], a.get("find"), STILL, most)]
    if not out:
        raise Refused(" ".join(problems[:4]) or f"Name the pictures in `{key}`, or give a `folder`.")
    return out


def _grounds(v):
    """Colours and words as they are; anything else is a picture on the disk."""
    if v is None:
        return None
    one = [v] if isinstance(v, str) else v
    out = [x.lower() if x.lower() in WORDS else (x if x.startswith("#") else "#" + x) if COLOUR.fullmatch(x) else str(folders.read_path(x, STILL)) for x in one]
    return out[0] if isinstance(v, str) else out


def _source(s: dict) -> dict:
    """A sheet, a GIF, a video, or a folder of pictures."""
    if bool(s.get("path")) + bool(s.get("folder")) + bool(s.get("frames")) != 1:
        raise Refused("A source is one of: `path` (a sheet, GIF or video), `folder` (pictures in the order of their names), or `frames` (a list of pictures).")
    out = {k: s[k] for k in ("grid", "count", "start", "end") if k in s}
    if s.get("path"):
        return {**out, "kind": "clip", "path": str(folders.read_path(s["path"], STILL + VIDEO))}
    if s.get("folder"):
        return {**out, "kind": "frames", "paths": _in_folder(s["folder"], s.get("find"), STILL, 1200)}
    return {**out, "kind": "frames", "paths": [str(folders.read_path(p, STILL)) for p in s["frames"]]}


def _drop(a: dict, *keys) -> dict:
    return {k: v for k, v in a.items() if k not in keys}


def _ready(a: dict) -> dict:
    """The inputs every tool shares, made ready for the worker."""
    a = dict(a)
    for k in ("background", "backgrounds"):
        if k in a:
            a[k] = _grounds(a[k])
    return a


def _with(r: dict, problems: list[str]) -> dict:
    r["problems"] = problems + r["problems"]
    return r


# ---- the tools -----------------------------------------------------------------------------------------------------------
def compare(app, a, cancel):
    problems: list[str] = []
    w = {**_ready(a), "pictures": _pictures(a, "pictures", problems, 40)}
    return _with(_work(app, "compare", w, cancel, QUICK, _one_file(a, "compare")), problems)


def icon_check(app, a, cancel):
    problems: list[str] = []
    w = {**_ready(a), "icons": _pictures(a, "icons", problems, 300)}
    w["references"] = _pictures({"references": a["references"]}, "references", problems, 3) if a.get("references") else []
    return _with(_work(app, "icon_check", w, cancel, LONG, _one_file(a, "icon-check")), problems)


def difference(app, a, cancel):
    w = {**_ready(a), "before": str(folders.read_path(a["before"], STILL)), "after": str(folders.read_path(a["after"], STILL))}
    return _work(app, "difference", w, cancel, QUICK, _one_file(a, "difference"))


def measure(app, a, cancel):
    problems: list[str] = []
    w = {**_ready(a), "pictures": _pictures(a, "pictures", problems, 100)}
    if any("\\" in g or "/" in g or g == "checker" for g in w.get("backgrounds") or []):
        raise Refused("measure takes plain colours as backgrounds, because it counts the contrast against them.")
    return _with(_work(app, "measure", w, cancel, QUICK, _one_file({}, "measure")), problems)


def sheet_make(app, a, cancel):
    return _work(app, "sheet_make", {**a, "source": _source(a["source"])}, cancel, LONG, _one_file(a, "sheet"))


def sheet_split(app, a, cancel):
    return _work(app, "sheet_split", {**a, "source": _source(a["source"])}, cancel, LONG, _many_files(a, "frames"))


def sheet_check(app, a, cancel):
    problems, sheets = [], []
    for s in a["sheets"]:
        try:
            sheets.append({**s, "kind": "clip", "path": str(folders.read_path(s["path"], STILL))})
        except Refused as e:
            problems.append(str(e))
    if not sheets:
        raise Refused(" ".join(problems))
    return _with(_work(app, "sheet_check", {**a, "sheets": sheets}, cancel, QUICK, _one_file(a, "sheet-check")), problems)


def filmstrip(app, a, cancel):
    return _work(app, "filmstrip", {**_ready(a), "source": _source(a["source"])}, cancel, LONG, _one_file(a, "filmstrip"))


def frames_to_video(app, a, cancel):
    kind = a.get("format") or (Path(a["to"]).suffix.lower().lstrip(".") if a.get("to") else "mp4")
    if kind not in ("mp4", "gif"):
        raise Refused("`to` has to end in .mp4 or .gif.")
    return _work(app, "frames_to_video", {**_ready(a), "format": kind, "source": _source(a["source"])}, cancel, LONG, _one_file(a, "film", (f".{kind}",)))


def anim_compare(app, a, cancel):
    w = {**_ready(a), "before": _source(a["before"]), "after": _source(a["after"])}
    return _work(app, "anim_compare", w, cancel, LONG, _one_file(a, "in-step"))


def video_check(app, a, cancel):
    problems, vids = [], []
    for p in a["videos"]:
        if str(p).lower().endswith(".gif"):
            problems.append(f"{Path(p).name} is a GIF, which has no sound and no fixed size to check: `filmstrip` shows its frames and times, `anim_compare` compares two, and `frames_to_video` makes an MP4 of it for this check.")
            continue
        try:
            vids.append(str(folders.read_path(p, VIDEO)))
        except Refused as e:
            problems.append(str(e))
    if not vids:
        raise Refused(" ".join(problems))
    return _with(_work(app, "video_check", {**a, "videos": vids}, cancel, LONG, _one_file(a, "video-check")), problems)


def palette(app, a, cancel):
    problems: list[str] = []
    w = {**a, "pictures": _pictures(a, "pictures", problems, 60)}
    if a.get("palette_from"):
        w["palette_from"] = [str(folders.read_path(p, STILL)) for p in a["palette_from"]]
    if a.get("action", "count") == "count":
        if a.get("to"):
            raise Refused("“count” makes no pictures for use, so it takes no `to`; the overview goes to Overarch's results folder.")
        return _with(_work(app, "palette", w, cancel, QUICK, _one_file({}, "colours")), problems)
    return _with(_work(app, "palette", w, cancel, LONG, _many_files(a, "recoloured")), problems)


def particles(app, a, cancel):
    def effect(d):
        if not d.get("emitters") and not d.get("file"):
            raise Refused("An effect needs `emitters`, or a `file` (a Rojo .model.json).")
        d = dict(d)
        if d.get("emitters"):
            d["emitters"] = [{**e, "texture": str(folders.read_path(e["texture"], STILL))} for e in d["emitters"]]
        if d.get("file"):
            d["file"] = str(folders.read_path(d["file"], (".json",)))
            d["textures"] = [{**t, "path": str(folders.read_path(t["path"], STILL))} for t in d.get("textures") or []]
        return d
    w = {**_ready(a), "effect": effect(a["effect"])}
    if a.get("before"):
        w["before"] = effect(a["before"])
    return _work(app, "particles", w, cancel, LONG, _one_file(a, "particles"))


# ---- what they take ------------------------------------------------------------------------------------------------------
GROUND = 'a colour (#rrggbb), "dark", "light", "checker", or the path of a screenshot'
TO = path("where the result picture goes, a new .png (several pages: x-p1.png, x-p2.png ...); left out: Overarch's results folder")
OVER = flag("true: replace what is there; the old file is kept")
TITLE = text("a heading on the picture", 120)
DETAIL = flag("true: every row in the text, not only the first ones")
LABEL = text("its name on the picture; left out: the file's name", 60)
PICTURE = obj(("path",), path=path("the picture"), label=LABEL)
FOLDER = path("all pictures in this folder, in the order of their names")
FIND = text("only names like this in the folder, such as icon_*", 100)
SOURCE = obj((), path=path("a flipbook sheet, a GIF or a video"), folder=path("or: a folder with one picture per frame"), find=FIND,
             frames=many("or: the pictures, in order", path("a picture"), 300), grid=text("a sheet's columns x rows, such as 8x8; left out: guessed", 5),
             count=number("frames in the sheet, when its last cells are empty", 1, 256), start=decimal("a video: from this second", 0, 100000), end=decimal("a video: up to this second", 0, 100000))
SECOND = obj(("path",), path=path("the sheet"), grid=text("columns x rows, such as 8x8; left out: guessed", 5), count=number("frames, when the last cells are empty", 1, 256))
EFFECT = obj((), label=text("its name on the picture", 60), file=path("a Rojo .model.json: every ParticleEmitter in it, with EmitCount, EmitDelay and EmitDuration"),
             textures=many("for `file`: which picture stands for which emitter", obj(("match", "path"), match=text("the emitter's name, or a part of its asset id", 100), path=path("the picture")), 60),
             emitters=many("the emitters, with Roblox's own property names", {
                 "type": "object", "required": ["texture"], "additionalProperties": True,
                 "description": "texture (a path) and name, then any of: Size, Transparency (\"0 1, 0.5 2, 1 0\" = time value, or [[0,1],[1,0]], or one number; a third value is the envelope), "
                                "Color (\"#ffcc00\" or \"0 #fff, 1 #f00\"), Rate, Lifetime, Speed, Rotation, RotSpeed, FlipbookFramerate (a number or [least, most]), SpreadAngle [x, y], "
                                "Acceleration [x, y, z], Drag, FlipbookLayout (None, Grid2x2, Grid4x4, Grid8x8), FlipbookMode (Loop, OneShot, PingPong, Random), FlipbookStartRandom, "
                                "FlipbookBlendFrames, LightEmission, Brightness, ZOffset, EmissionDirection, Orientation, Position and PartSize [x, y, z] in studs; "
                                "for a burst: Emit (how many at once), EmitDelay, EmitDuration (seconds)",
                 "properties": {"texture": path("the sheet or picture on the disk"), "name": text("its name", 60)}}, 24))
SIDE = number("pixels", 8, 1080)
SHEET_SIZE = {"type": "integer", "description": "the sheet's side: 256, 512 or 1024 (1024 is Roblox's most)", "minimum": 128, "maximum": 1024}

TOOLS = [
    Tool("compare", "Any number of pictures side by side in one picture: labels, large and at the size they are seen in use, on the backgrounds you choose, also in grey; references stand "
         "last with a yellow frame. The answer has each one's numbers and how far it is from the first.",
         obj((), pictures=many("the pictures, such as old and new", obj(("path",), path=path("the picture"), label=LABEL, reference=flag("true: it is the reference")), 40), folder=FOLDER, find=FIND,
             backgrounds=many(GROUND, text(GROUND, 1000), 4), large=number("side of the large view", 64, 900), sizes=many("small sizes, such as 76 and 40", number("pixels", 8, 512), 6),
             grey=flag("true: one more row in grey"), trim=flag("true: cut the empty edge off first"), part=many("only this part of each: x, y, width, height", number("pixels", 0, 40000), 4, 4),
             title=TITLE, to=TO, detail=DETAIL), compare),
    Tool("icon_check", "Icons as a set. Each one large, at 76, 40 and 26 px on light and dark, in grey and as a black shape, under up to three references. In numbers: empty edges, cut off, "
         "contrast, colours, line and outline weight, light direction; then which icons break the set or your rules, and why.",
         obj((), icons=many("the icons", PICTURE, 200), folder=FOLDER, find=FIND, references=many("what they should look like", PICTURE, 3),
             rules=obj((), margin_least=decimal("smallest empty edge, % of the side", 0, 50), margin_most=decimal("most, for the smallest edge, %", 0, 50), line_least=decimal("thickness of the parts, %", 0, 100),
                       line_most=decimal("%", 0, 100), outline_least=decimal("thickness of the dark outline, %", 0, 100), outline_most=decimal("%", 0, 100), colours_most=number("main colours", 1, 64),
                       colours=many("the only colours allowed", text("#rrggbb", 7), 64), size=text("such as 512x512", 11, pattern=r"\d{1,5}x\d{1,5}"),
                       light=choice("where the light comes from", "top", "top left", "top right", "left", "right", "bottom", "bottom left", "bottom right")),
             sizes=many("other small sizes", number("pixels", 8, 200), 5), backgrounds=many("two grounds, first the light one: " + GROUND, text(GROUND, 1000), 2), large=number("side of the large view", 64, 300),
             per_page=number("icons on one page", 1, 10), page=number("first page to draw", 1, 300), pages=number("how many pages to draw (3)", 1, 6), title=TITLE, to=TO, detail=DETAIL), icon_check, long=LONG),
    Tool("difference", "What changed between two versions of a picture: before, after and the changed spots marked and numbered, and the same as a list with place, size and colours.",
         obj(("before", "after"), before=path("the old one"), after=path("the new one"), before_label=LABEL, after_label=LABEL, tolerance=number("smaller differences don't count (6 of 255)", 0, 254),
             scale=flag("true: scale the old one when the sizes differ"), background=text(GROUND, 1000), title=TITLE, to=TO, detail=DETAIL), difference),
    Tool("measure", "Pictures in numbers, without looking: size, empty edges, cut off, coverage, contrast, colours with their share, line weight. With `boxes` (what stands where in a design): overlaps, "
         "parts past the border, contrast and letter height in each box.",
         obj((), pictures=many("the pictures", PICTURE, 100), folder=FOLDER, find=FIND, backgrounds=many("colours to count the contrast against", text("#rrggbb, dark or light", 20), 4),
             boxes=many("parts of the picture, in pixels", obj(("name", "x", "y", "w", "h"), name=text("what it is", 80), x=number("left", -20000, 40000), y=number("top", -20000, 40000),
                                                                w=number("width", 1, 40000), h=number("height", 1, 40000)), 100), detail=DETAIL), measure),
    Tool("sheet_make", "Frames, a GIF or a video into a Roblox flipbook sheet, or single pictures into an atlas, sprite sheet or icon sheet (animation: false): 2x2, 4x4 or 8x8, up to 1024 px, the same crop for every frame, a margin, and colour carried into the see-through edges so "
         "no dark or white rim shows. Can hide the seam of a loop. The finished sheet is checked at once.",
         obj(("source",), source=SOURCE, layout=choice("cells (4x4)", "2x2", "4x4", "8x8"), size=SHEET_SIZE, margin=number("empty pixels round each frame; left out: 3 % of the cell", 0, 200),
             loop=flag("false: it plays once (first and last frame are both kept)"),
             animation=flag("false: single pictures (icons) that only share a sheet: nothing about jumps or a loop, and data.cells says where each lies"), hide_seam=number("fade this many frames after the end into the first ones", 0, 32),
             fill=choice("too few frames: show some twice evenly (spread), repeat the last (hold), or leave cells empty", "spread", "hold", "empty"), crop=flag("false: keep each frame's own empty edge"),
             bleed=flag("false: leave the colour under see-through pixels as it is"), pixel=flag("true: pixel art, no smoothing"), source_fps=decimal("a video: frames a second to take", 0.1, 60),
             to=path("the new .png"), overwrite=OVER, detail=DETAIL), sheet_make, changes=True, long=LONG, now=WRITTEN),
    Tool("sheet_split", "A sheet, GIF or video into single PNG frames in a folder.",
         obj(("source",), source=SOURCE, fps=decimal("a video: frames a second to take", 0.1, 60), most=number("most frames, taken evenly (120)", 1, 300), size=number("long side of each frame; left out: as it is", 8, 4096),
             skip_empty=flag("true: leave empty frames out"), to=path("the folder"), overwrite=OVER, dry_run=flag("true: only say what would be written")), sheet_split, changes=True, long=LONG, now=WRITTEN),
    Tool("sheet_check", "Flipbook sheets checked frame by frame: touches its cell's edge, too thin, empty, jumps in position or brightness, does the loop close. With a picture: all frames numbered, "
         "at 56, 40, 26 and 16 px on dark and light, and how much changes from frame to frame.",
         obj(("sheets",), sheets=many("the sheets", SECOND, 8), loop=flag("false: it plays once, so the end needn't meet the start"), to=TO, detail=DETAIL), sheet_check),
    Tool("filmstrip", "Frames of a sheet, GIF, video or folder in one picture, numbered and with their time. Also as a real video file if you want.",
         obj(("source",), source=SOURCE, count=number("how many, evenly (12)", 1, 100), frames=many("or exactly these, counted from 1", number("frame", 1, 100000), 100), fps=decimal("frames a second", 0.1, 60),
             size=number("long side of each frame", 32, 900), columns=number("frames in a row", 1, 40), background=text(GROUND, 1000), video=choice("also write it as a film", "mp4", "gif"),
             video_size=number("the film's long side (512)", 32, 1920), title=TITLE, to=TO), filmstrip, long=LONG),
    Tool("frames_to_video", "Frames, a sheet, a GIF or a part of a video as an MP4 that plays everywhere, or as a GIF.",
         obj(("source",), source=SOURCE, fps=decimal("frames a second (24; a video keeps its own)", 0.1, 60), format=choice("the kind of file", "mp4", "gif"), size=number("long side in pixels", 16, 1920),
             background=text(GROUND, 1000), times=number("play it this often", 1, 50), back_and_forth=flag("true: forward, then back"), to=path("the new .mp4 or .gif"), overwrite=OVER), frames_to_video, changes=True, long=LONG, now=WRITTEN),
    Tool("anim_compare", "Two animations (sheets, GIFs, videos, folders) in step: a strip with one row each, how far they differ at each moment, and both side by side as a film at any speed.",
         obj(("before", "after"), before=SOURCE, after=SOURCE, before_label=LABEL, after_label=LABEL, fps_before=decimal("its frames a second", 0.1, 60), fps_after=decimal("its frames a second", 0.1, 60),
             by=choice("the same moment, or the same share of the way when they differ in length", "time", "progress"), speed=number("the film's speed in percent", 5, 400), count=number("moments in the strip (8)", 2, 16),
             size=SIDE, loop=flag("false: the shorter one stops at its end"), times=number("play the film this often", 1, 20), background=text(GROUND, 1000), video=choice("the film", "mp4", "gif", "none"),
             title=TITLE, to=TO), anim_compare, long=LONG),
    Tool("video_check", "Is this video ready to be shown? Length, size, frames a second, loudness, silent gaps, clipped sound, black and frozen parts, and what lies outside the safe area. With frames and the sound over time as a picture.",
         obj(("videos",), videos=many("the videos", path("a video"), 6), size=text("the size it should have, such as 1080x1920", 11, pattern=r"\d{2,5}x\d{2,5}"), most_seconds=number("longest it may be", 1, 1200),
             least_seconds=number("shortest it may be", 1, 1200), safe=many("covered by buttons and captions, in %: top, right, bottom, left (tall videos: 10, 12, 20, 5)", number("%", 0, 45), 4, 4), to=TO, detail=DETAIL),
         video_check, long=LONG),
    Tool("palette", "Colours: count them (with near twins in pixel art), lock pictures to a palette, swap colours with their shades, or recolour by lightness, such as one version per rarity. Alpha stays.",
         obj((), action=choice("what to do (count)", "count", "lock", "swap", "ramp"), pictures=many("the pictures", PICTURE, 60), folder=FOLDER, find=FIND, colours=many("lock: the palette", text("#rrggbb", 7), 256),
             palette_from=many("lock: take the palette from these pictures", path("a picture"), 4), tolerance=number("swap: how far a shade may be from `from` (8)", 0, 60),
             versions=many("swap and ramp: one result for each", obj(("name",), name=text("goes into the file's name", 40), swaps=many("swap", obj(("from", "to"), **{"from": text("#rrggbb", 7), "to": text("#rrggbb", 7)}), 64),
                                                                     colours=many("ramp: from dark to light", text("#rrggbb", 7), 12)), 12),
             title=TITLE, to=path("the folder for the results"), overwrite=OVER, detail=DETAIL), palette, changes=True, long=LONG, now=WRITTEN),
    Tool("particles", "Roblox particles without uploading: a sheet or picture from the disk with real ParticleEmitter values, on a screenshot or a colour, old next to new, as a strip of moments and a film. "
         "A preview: the game's lighting, beams and trails are not in it, and the answer names what else is missing.",
         obj(("effect",), effect=EFFECT, before=EFFECT, background=text(GROUND, 1000), milliseconds=number("how long; left out: until the last particle is gone", 100, 20000),
             moments=many("the strip's moments, in milliseconds", number("ms", 0, 20000), 24), seed=number("another number, another random draw"), distance=decimal("studs from the camera; left out: so that it fits", 0.5, 1000),
             pitch=number("degrees the camera looks down from (10)", -80, 80), yaw=number("degrees it is turned round the effect", -180, 180), look_at=text('the point it looks at, "x y z"', 60),
             width=number("pixels (480)", 128, 960), height=number("pixels (480)", 128, 960), video=choice("the film", "mp4", "gif", "none"), title=TITLE, to=TO, detail=DETAIL), particles, long=LONG),
]

from . import w_textures_host  # noqa: E402  (it uses what stands above)
TOOLS += w_textures_host.TOOLS
