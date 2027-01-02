"""The effect tools: read, change, show, count and check Roblox effects from files, 2D effects for guis, and the movement in a clip.
Runs in Overarch's own process, standard library only; the work is done in worker.py, a child process with Pillow and numpy.
Nothing is uploaded and nothing is started in Roblox."""
from __future__ import annotations

import re
from pathlib import Path

from .. import folders, pics
from ..pics import DETAIL, GROUND, LONG, OVER, SOURCE, STILL, TITLE, TO
from ..safe import Refused, choice, decimal, flag, line, many, number, obj, path, text
from ..tool import WRITTEN, Tool

HERE = Path(__file__).resolve().parent
EFFECT = (".rbxm", ".rbxmx", ".rbxl", ".rbxlx", ".json")
MOST_PICTURES = 3000
SIDES = ("front", "around", "side", "back", "above")


def _work(app, tool: str, args: dict, cancel, place) -> dict:
    r = pics._work(app, tool, args, cancel, LONG, place, HERE)
    if r["data"]["files"] and not r["images"]:
        r["text"] += f"\nWritten: {', '.join(r['data']['files'])}"
    return r


def _one_text(a: dict, name: str, endings: tuple):
    """One text file, exactly where `to` says."""
    to, over = a.get("to"), a.get("overwrite", False)
    if to is not None:
        folders.write_path(to, over, endings=endings, dry=True)      # said before the work, not after it

    def place(files):
        return [folders.write_path(to, over, name=f"{name}.{f['ext']}", endings=endings if to else None) for f in files]
    return place


def _effect(a: dict) -> dict:
    """The file and its pictures as checked paths."""
    w = {k: v for k, v in a.items() if k != "texture_folders"}
    w["file"] = str(folders.read_path(a["file"], EFFECT))
    w["textures"] = [{**t, "path": str(folders.read_path(t["path"], STILL))} for t in a.get("textures") or []]
    w["picture_files"] = [f for d in a.get("texture_folders") or [] for f in pics._in_folder(d, None, STILL, MOST_PICTURES)]
    return w


def _side(s: str):
    if s.lower() in SIDES:
        return s.lower()
    m = re.fullmatch(r"\s*(-?\d{1,3}(?:\.\d+)?)(?:[ ,]+(-?\d{1,2}(?:\.\d+)?))?\s*", s)
    if not m or abs(float(m[2] or 10)) > 85:
        raise Refused(f"“{line(s, 40)}” is no side. Take {', '.join(SIDES)}, or degrees round it and above it, such as “45 20” (above: up to 85).")
    return {"yaw": float(m[1]), "pitch": float(m[2] or 10)}


def effect_read(app, a, cancel):
    return _work(app, "effect_read", _effect(a), cancel, _one_text(a, "effect", (".json",)))


def effect_write(app, a, cancel):
    return _work(app, "effect_write", _effect(a), cancel, _one_text(a, "effect", (".luau", ".lua", ".json")))


def effect_sheet(app, a, cancel):
    w = _effect(a)
    if a.get("sides"):
        w["sides"] = [_side(s) for s in a["sides"]]
    if a.get("screenshot"):
        w["screenshot"] = str(folders.read_path(a["screenshot"], STILL))
    return _work(app, "effect_sheet", w, cancel, pics._one_file(a, "effect"))


def effect_cost(app, a, cancel):
    return _work(app, "effect_cost", _effect(a), cancel, lambda files: [])


def effect_check(app, a, cancel):
    return _work(app, "effect_check", _effect(a), cancel, lambda files: [])


def effect_align(app, a, cancel):
    return _work(app, "effect_align", _effect(a), cancel, _one_text(a, "aligned", (".luau", ".lua", ".json")))


def _gui(a: dict) -> dict:
    w = dict(a)
    w["layers"] = [{**y, "file": str(folders.read_path(y["file"], STILL))} if y.get("file") else y for y in a["layers"]]
    if a.get("behind"):
        w["behind"] = pics._grounds(a["behind"])
    return w


def gui_effect_sheet(app, a, cancel):
    return _work(app, "gui_effect_sheet", _gui(a), cancel, pics._one_file(a, "gui-effect"))


def gui_effect_write(app, a, cancel):
    return _work(app, "gui_effect_write", _gui(a), cancel, _one_text(a, "gui-effect", (".luau", ".lua")))


def clip_motion(app, a, cancel):
    return _work(app, "clip_motion", {**a, "source": pics._source(a["source"])}, cancel, pics._one_file(a, "clip-motion"))


# ---- what they take ------------------------------------------------------------------------------------------------------
FILE = path("the effect: .rbxm, .rbxmx, .rbxl, .rbxlx, a Rojo .model.json, or a .json from effect_read")
ONLY = text("only this part of the file: a name in it, or its path such as Effects/Slash", 200)
SEED = number("another number, another random draw")
MS = number("how long; left out: until the last particle is gone", 50, 20000)
PLACE = lambda about: many(about, decimal("studs", -1000, 1000), 3, 3)  # noqa: E731
PICTURES = {"textures": many("which picture stands for which part", obj(("match", "path"), match=text("a name, a texture, or a part of its asset id", 100), path=path("the picture")), 100),
            "texture_folders": many("folders with the pictures; found by the texture's name or number, or by the part's name", path("a folder"), 8)}
SHOWN = {**PICTURES, "height": decimal("studs from the ground up to the effect's own middle (2.5)", -50, 200), "seed": SEED, "milliseconds": MS,
         "travel": obj(("to", "seconds"), to=PLACE("it flies this far, x y z"), seconds=decimal("in this time", 0.05, 20))}
FIGURE_AT = PLACE("where the 5 studs high figure stands, x y z; the effect's middle is over 0 0 0")
LOOSE = lambda about: {"type": "object", "description": about, "properties": {}, "required": [], "additionalProperties": True}  # noqa: E731
CHANGE = obj((), match=text("which parts: a name, a path such as Slash/Smoke, #12 from effect_read, or * (all)", 200), **{"class": text("only this class, such as ParticleEmitter", 40)},
             set=LOOSE('new values by property: {"Rate": 40, "Size": "0 1, 1 3", "Color": "0 #fff, 1 #f80", "Lifetime": [0.2, 0.5], "Orientation": "VelocityParallel"}'),
             times=LOOSE('multiply: {"Size": 1.5, "Lifetime": 0.8}'), add=LOOSE('add: {"ZOffset": 0.5, "Position": [0, 1, 0]}'), attributes=LOOSE('attributes such as {"EmitDelay": 0.1}; null takes one away'),
             rename=text("a new name", 100), remove=flag("true: take them out, with what is in them"))
WHEN = lambda about, **more: obj((), ms=decimal("milliseconds into the attack", 0, 60000), frame=decimal("or: the frame, the first one is 0", 0, 10000), **more)  # noqa: E731
KEY = obj(("ms",), ms=decimal("when", 0, 60000), x=decimal("place in canvas pixels, from the left", -10000, 10000), y=decimal("from the top", -10000, 10000), w=decimal("width in canvas pixels", 0, 10000), h=decimal("height", 0, 10000),
          turn=decimal("degrees, clockwise", -36000, 36000), colour=text("#rrggbb: the picture is multiplied with it", 7), transparency=decimal("0 to 1", 0, 1), frame=decimal("flipbook picture, the first is 0", 0, 1024),
          ease=choice("how it gets here from the key before (Linear)", "Linear", "Hold", "Sine", "Quad", "Cubic", "Quart", "Exponential", "Back", "Elastic", "Bounce"), way=choice("(Out)", "In", "Out", "InOut"))
LAYER = obj(("name", "keys"), name=text("its own name", 60), file=path("the picture or sheet on the disk; without file and asset it is a plain box"), asset=text("its Roblox id, rbxassetid://...", 60),
            grid=text("a flipbook sheet's columns x rows, such as 4x4", 5), frames=number("frames in it, when the last cells are empty", 1, 256), picture_size=many("the sheet's pixels, when there is no file", number("pixels", 1, 1024), 2, 2),
            anchor=many("the point of it that lies at x, y (0.5 0.5)", decimal("0 to 1", 0, 1), 2, 2), z=number("what lies on top (the order of the list)", 0, 1000), round=decimal("a box: round corners, 0 to 1", 0, 1),
            keys=many("its timeline, rising in ms; a value left out goes on; turn, transparency, frame and colour begin at 0 and white", KEY, 200))
GUI = {"name": text("the effect's name", 60), "gui": choice("where it plays (ScreenGui)", "ScreenGui", "BillboardGui"), "canvas": obj(("w", "h"), w=number("pixels the keys count in (400)", 16, 4000), h=number("pixels (400)", 16, 4000)),
       "milliseconds": number("how long", 50, 60000), "loop": flag("true: round and round"), "layers": many("from the back to the front", LAYER, 60)}

TOOLS = [
    Tool("effect_read", "What is in a Roblox effect file: every emitter, beam, trail, light and attachment as plain values (sequences, ranges, enums, colours, EmitDelay and the other attributes). "
         "With `to` all of it goes into a JSON file. Meshes' shapes, scripts and other classes are not read, and the answer counts them.",
         obj(("file",), file=FILE, only=ONLY, match=text("list only these: a name, * is allowed", 200), **{"class": text("list only this class", 40)}, page=number("the next page", 1, 1000), to=path("a new .json for all of it"), detail=DETAIL), effect_read),
    Tool("effect_write", "Changes values in an effect and writes it: as Luau that builds and plays the same effect, as JSON, or back into the Rojo model it came from. Says every value that is another one now. The source file stays as it is.",
         obj(("file",), file=FILE, only=ONLY, changes=many("done one after the other", CHANGE, 200), **{"as": choice("left out: from the ending of `to`, else luau", "luau", "json", "rojo")},
             to=path("where it goes, .luau, .json or .model.json; left out: Overarch's results folder"), overwrite=OVER, dry_run=flag("true: only say what would change"), detail=DETAIL), effect_write, changes=True, now=WRITTEN),
    Tool("effect_sheet", "One effect file from several sides, over time, on one sheet: emitters, beams, trails and lights on a ground with a figure 5 studs high, by day, at night and at low graphics, or on your screenshot. "
         "A preview drawn here, not by Roblox; the answer names what is missing.",
         obj(("file",), file=FILE, only=ONLY, **SHOWN, sides=many("(front, around, side, above) or degrees round and above it, such as “45 20”; around is 60 degrees", text("a side", 20), 8),
             looks=many("(day) the first one from all sides, the others from the first side", choice("light", "day", "night", "low"), 3), quality=number("graphics level for low, 1 to 10 (3)", 1, 10),
             count=number("moments (7)", 1, 12), moments=many("or: exactly these moments", number("ms", 0, 20000), 12), screenshot=path("a screenshot behind it instead of the ground"),
             figure=flag("false: no figure (it is left out on a screenshot)"), figure_at=FIGURE_AT, distance=decimal("studs from the camera; left out: so that it fits", 0.5, 1000),
             camera=obj((), look_at=PLACE("the point it looks at"), distance=decimal("studs", 0.5, 1000)), shape=decimal("height of a picture for its width (1)", 0.3, 2), video=choice("a film from the first side (none)", "mp4", "gif", "none"),
             title=TITLE, to=TO, detail=DETAIL), effect_sheet, long=LONG),
    Tool("effect_cost", "What an effect asks of a phone: particles at the peak, how many see-through layers lie over each other and which part causes them, textures and their memory. An estimate from the file; its assumptions are in the answer.",
         obj(("file",), file=FILE, only=ONLY, **SHOWN, copies=number("how many play at the same time (1)", 1, 200), distance=decimal("studs from the camera (25)", 2, 500), detail=DETAIL), effect_cost, long=LONG),
    Tool("effect_check", "Four rules as numbers from the simulated effect: nothing stands still, no flat plane, no sudden new shapes, smoke doesn't avoid the ground or the target. Says fault, fine or can't tell for each, with the parts.",
         obj(("file",), file=FILE, only=ONLY, **SHOWN, smoke=many("names of the parts that are smoke, steam, dust or fire; left out: by their names", text("a name or a part of it", 60), 20), figure_at=FIGURE_AT,
             still_milliseconds=number("standing still this long is a fault (120)", 20, 5000), detail=DETAIL), effect_check, long=LONG),
    Tool("effect_align", "Lines an effect up with an attack: what comes too early or too late for the hit and the muzzle, in ms and frames, and which EmitDelay each part needs. Writes nothing without `to`; `to` is a new file.",
         obj(("file",), file=FILE, only=ONLY, hit=WHEN("the hit"), muzzle=WHEN("the shot", place=PLACE("where it happens, in studs from the effect's middle")), fps=decimal("the attack's frame rate (60)", 1, 480),
             starts_milliseconds=decimal("when the game starts the effect in the attack (0)", 0, 60000),
             cues=many("which parts belong to what; left out: guessed from their names", obj(("match", "to"), match=text("a name, a path, or * ", 200), to=choice("lines up with", "hit", "muzzle"), peak=flag("true: when it is biggest, not when it is first seen")), 20),
             tolerance_milliseconds=decimal("off by no more than this is on time (half a frame)", 0, 1000), seed=SEED, **{"as": choice("left out: from the ending of `to`", "luau", "json", "rojo")}, to=path("a new file for the effect with the new delays"),
             dry_run=flag("true: with `to`, only look"), detail=DETAIL), effect_align, long=LONG),
    Tool("gui_effect_sheet", "A 2D effect for a ScreenGui or BillboardGui as a strip of moments and a GIF: layers with keys for place, size, turn, colour, transparency and flipbook picture. Also says which layer stands still.",
         obj(("milliseconds", "layers"), **GUI, count=number("moments (10)", 2, 24), fps=number("of the film (30)", 5, 60), video=choice("the film (gif)", "gif", "mp4", "none"), behind=text(GROUND, 1000), title=TITLE, to=TO, detail=DETAIL), gui_effect_sheet, long=LONG),
    Tool("gui_effect_write", "The same 2D effect as a Luau ModuleScript that builds the gui and plays the timeline, with the formulas the preview is drawn with.",
         obj(("milliseconds", "layers"), **GUI, place=obj((), x=decimal("0 to 1 of the screen (0.5)", 0, 1), y=decimal("0 to 1 (0.5)", 0, 1), share=decimal("how much of the screen the canvas may take (0.5)", 0.01, 1)),
             studs_wide=decimal("BillboardGui: its width in studs (6)", 0.1, 500), studs_offset=PLACE("BillboardGui: StudsOffset"), always_on_top=flag("BillboardGui: seen through walls"), to=path("a .luau; left out: Overarch's results folder"), overwrite=OVER,
             dry_run=flag("true: only look"), detail=DETAIL), gui_effect_write, changes=True, now=WRITTEN),
    Tool("clip_motion", "Timing, sizes and speed of an effect in a reference clip as numbers: when it starts, is full, fades and is gone, how large, how fast its edge runs, brightness and colour over time; with a scale also as Roblox values. "
         "For study only: the sheet shows curves and outlines, no picture of the clip.",
         obj(("source",), source=SOURCE, area=obj(("x", "y", "w", "h"), x=number("pixels", 0, 20000), y=number("pixels", 0, 20000), w=number("pixels", 4, 20000), h=number("pixels", 4, 20000)), fps=decimal("measure this many frames a second", 1, 60),
             empty=choice("what counts as empty; left out: worked out", "median", "first", "black"), scale=obj(("pixels", "studs"), pixels=decimal("so many pixels of the clip", 1, 20000), studs=decimal("are so many studs", 0.01, 10000)),
             title=TITLE, to=TO, detail=DETAIL), clip_motion, long=LONG),
]

