"""The 3D model tools: look at a model, count it, check it for Roblox, without Blender or Studio. Nothing is changed or uploaded.

This file only checks the inputs, finds the files (link/folders.py) and starts worker.py in a Python that has Pillow and numpy.
The worker draws with numpy alone, reads the files bit by bit and is held to a fixed amount of memory."""
from __future__ import annotations

import os
import re
from pathlib import Path

from .. import folders, pics
from ..pics import DETAIL, GROUND, LONG, TITLE, TO
from ..safe import Refused, choice, decimal, flag, many, number, obj, path, run, text
from ..tool import Tool

HERE = Path(__file__).resolve().parent
KINDS = (".glb", ".gltf", ".obj", ".fbx", ".rbxm", ".rbxmx")
MESHES = (".glb", ".gltf", ".obj", ".fbx")
PICTURES = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tga", ".tif", ".tiff")
MOST_BESIDE, DEEP = 3000, 2      # files looked at beside a model, and how many folders down


def _work(app, tool: str, args: dict, cancel, place) -> dict:
    problems = args.pop("problems", [])
    return pics._with(pics._work(app, tool, args, cancel, LONG, place, HERE, run), problems)


# ---- finding the files -------------------------------------------------------------------------------------------------------
def _beside(top: Path, endings, into: dict, problems: list[str]) -> None:
    """The files of a folder and of the folders in it, by their way from there and by their name alone; the nearest one wins."""
    seen, level = 0, [(top, "")]
    for deep in range(DEEP + 1):
        below = []
        for at, way in level:
            try:
                with os.scandir(at) as it:
                    entries = sorted(it, key=lambda e: e.name.lower())
            except OSError as e:
                problems.append(f"{at.as_posix()} could not be looked at ({e.strerror or type(e).__name__}).")
                continue
            for e in entries:
                if e.is_dir(follow_symlinks=False):
                    below.append((at / e.name, f"{way}{e.name}/"))
                elif e.name.lower().endswith(endings):
                    seen += 1
                    if seen > MOST_BESIDE:
                        problems.append(f"{top.as_posix()} holds more than {MOST_BESIDE} files that could belong to a model; the rest was not looked at.")
                        return
                    try:
                        p = str(folders.read_path(str(at / e.name)))
                    except Refused as x:
                        problems.append(str(x))
                        continue
                    into.setdefault(f"{way}{e.name}".lower(), p)
                    into.setdefault(e.name.lower(), p)
        level = below[:200]


def _spec(p, a: dict, assets: dict, problems: list[str]) -> dict:
    real = folders.read_path(p, KINDS)
    files, end = {}, real.suffix.lower()
    if end in (".gltf", ".obj", ".fbx"):
        _beside(real.parent, PICTURES + (".bin", ".mtl"), files, problems)
    return {"path": str(real), "files": {**assets, **files}, **{k: a[k] for k in ("up", "studs_per_unit", "only") if k in a}}


def _assets(a: dict, problems: list[str]) -> dict:
    into: dict = {}
    for p in a.get("assets_from") or ():
        _beside(folders.read_folder(p), PICTURES + MESHES + (".bin", ".mtl"), into, problems)
    return into


def _all(a: dict, most: int) -> dict:
    """The named models and those of `folder`. One that can't be found is reported, the rest go on."""
    problems: list[str] = []
    assets, out = _assets(a, problems), []
    for p in a.get("models") or ():
        try:
            out.append(_spec(p, a, assets, problems))
        except Refused as e:
            problems.append(str(e))
    if a.get("folder"):
        top, want = folders.read_folder(a["folder"]), (a.get("find") or "*").lower()
        want = want if any(c in want for c in "*?[") else f"*{want}*"
        got = [p for p in sorted(top.iterdir(), key=lambda p: pics._natural(p.name)) if p.suffix.lower() in KINDS and p.is_file() and pics.fnmatch.fnmatchcase(p.name.lower(), want)]
        if not got:
            raise Refused(f"There are no models ({', '.join(KINDS)}) in {top.as_posix()}{' with such a name' if a.get('find') else ''}.")
        if len(got) > most:
            raise Refused(f"{top.as_posix()} has {len(got)} such models; {most} is the most for one call. Narrow it with `find`, such as “rock_*”.")
        out += [_spec(str(p), a, assets, problems) for p in got]
    if not out:
        raise Refused(" ".join(problems[:4]) or "Name the models in `models`, or give a `folder`.")
    if len(out) > most:
        raise Refused(f"{len(out)} models are too many; {most} is the most for one call.")
    return {**{k: v for k, v in a.items() if k not in ("folder", "find", "assets_from", "to")}, "models": out, "problems": problems}


# ---- the tools ---------------------------------------------------------------------------------------------------------------
def model_look(app, a, cancel=None):
    problems: list[str] = []
    spec = _spec(a["model"], a, _assets(a, problems), problems)
    place = pics._one_file(a, re.sub(r"[^\w.-]+", "_", Path(spec["path"]).stem)[:60] or "model")
    args = {**{k: v for k, v in a.items() if k != "assets_from"}, "model": spec, "problems": problems}
    if a.get("background"):
        args["background"] = pics._grounds(a["background"])
    return _work(app, "model_look", args, cancel, place)


def model_measure(app, a, cancel=None):
    return _work(app, "model_measure", _all(a, 40), cancel, lambda files: [])


def model_check(app, a, cancel=None):
    args = _all(a, 40)
    want = a.get("collision")
    if want and want.lower().endswith(MESHES):
        if len(args["models"]) > 1:
            raise Refused("A collision file goes with one model. Name one model, or give a part of the names of the collision pieces.")
        args["collision"] = _spec(want, {k: a[k] for k in ("up", "studs_per_unit") if k in a}, {}, args["problems"])
    return _work(app, "model_check", args, cancel, lambda files: [])


MODEL = path("a .glb, .gltf, .obj, .fbx (binary), .rbxm or .rbxmx")
MODELS = many("the models", MODEL, 40)
FOLDER = path("or: all models in this folder")
FIND = text("only names like this in the folder, such as rock_*", 100)
STUDS = decimal("studs for one unit of the file (1, as Studio's importer starts with); a Blender file in centimetres may need 0.01", 0.000001, 100000)
UP = choice("the axis that points up in the file (y); .obj files don't say it", "y", "z")
ONLY = many("only pieces with one of these in their name", text("a part of the name", 100), 40)
ASSETS = many("folders with the meshes and textures a Roblox file only names: a file is taken when it is called like the asset number (123456.glb, 123456.png) or like the part (Blade.glb)",
              path("a folder"), 5)
GAP = decimal("surfaces nearer than this flicker, in studs (0.01; for a map seen from far off up to 0.15)", 0, 10)
VIEW = choice("a side; front looks at -Z, the side Roblox calls front (many .glb files face +Z, so their face is on “back”)", "front", "back", "left", "right", "top", "bottom", "three_quarter", "three_quarter_back",
              "three_quarter_left", "low")

TOOLS = [
    Tool("model_look", "Look at a 3D model without Blender or Studio: one sheet with several sides, the triangles as lines, and a player of 5 studs beside it. With its textures when the file holds them. "
         "Styles: look, clay, wire, pieces (a colour for each), faults (holes, flicker, doubled and flipped faces marked). Meshes in a Roblox file are only asset numbers: they are drawn by their stored "
         "collision shape or their box, and the answer says so.",
         obj(("model",), model=MODEL, views=many("the sides; left out: a good set", VIEW, 10), turn=number("instead of `views`: turn it, in this many pictures", 2, 16), height=decimal("for `turn`: degrees from above (15)", -89, 89),
             styles=many("one row of pictures for each (look)", choice("how it is drawn", "look", "clay", "wire", "pieces", "faults"), 5), only=ONLY, player=flag("false: no player beside it"),
             studs_per_unit=STUDS, up=UP, assets_from=ASSETS, flicker_gap=GAP, size=number("pixels for one picture (440)", 160, 900), background=text(GROUND, 1000), title=TITLE, to=TO), model_look, long=LONG),
    Tool("model_measure", "3D models in numbers: triangles, points, size, pieces and loose parts, holes (open edges), doubled and flipped faces, surfaces so near each other that they flicker, textures, pivot. "
         "Look at what it names with model_look and the style faults.",
         obj((), models=MODELS, folder=FOLDER, find=FIND, only=ONLY, studs_per_unit=STUDS, up=UP, assets_from=ASSETS, flicker_gap=GAP, detail=DETAIL), model_measure, long=LONG),
    Tool("model_check", "Is a 3D model ready for Roblox? Triangles for each mesh, texture sizes, materials, UVs, bones, holes, flicker, where the pivot is, how well Box, Hull or your own collision pieces "
         "follow the visible model, number of parts. Every limit names its source.",
         obj((), models=MODELS, folder=FOLDER, find=FIND, only=ONLY, collision=text("your collision shape: a model file, or a part of the names of its pieces in the same file, such as COL_", 1000),
             triangles=number("your budget for one mesh (10,000; Roblox's own limit is 20,000)", 1, 1_000_000), texture=number("your budget for a texture's side (1024; Roblox's own limit is 4096)", 1, 16384),
             studs_per_unit=STUDS, up=UP, assets_from=ASSETS, flicker_gap=GAP, detail=DETAIL), model_check, long=LONG),
]
