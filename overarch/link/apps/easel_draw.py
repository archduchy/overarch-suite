"Easel's drawings for Claude:"
from __future__ import annotations

import json
import os
import shutil
import tempfile
from pathlib import Path

from .. import folders, pics
from ..safe import MEDIA_MEMORY, Refused, choice, flag, inside, many, number, obj, path, run, text
from ..tool import Tool

HERE = Path(__file__).resolve().parent
ENDING = {"png": ".png", "frames": ".png", "sheet": ".png", "gif": ".gif", "webp": ".webp"}
MISSING = "This Easel has no drawing part yet: it comes with Easel 1.6.0."


# ---- the child -----------------------------------------------------------------------------------------------------------
def _ask(app, tool: str, a: dict, cancel, seconds=100, staging=None) -> dict:
    code = inside(app.folder, "tools", "pipeline")
    if not (code / "easeldraw" / "store.py").is_file():
        raise Refused(MISSING)
    exe, libs = pics._exe(app)
    said = run([exe, "-I", "-B", str(HERE / "easel_draw_worker.py"), libs], code, seconds,
               json.dumps({"tool": tool, "args": a, "easel": str(app.folder), "staging": str(staging or "")}), cancel,
               {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}, memory=MEDIA_MEMORY)
    r = json.loads(said)
    if r.get("refused"):
        raise Refused(r["refused"])
    return r


def _tool(name: str):
    return lambda app, a, cancel: _ask(app, name, a, cancel)


def _stands(app, a, r) -> str:
    """The drawing as it lies on the disk now."""
    return _ask(app, "stands", {"drawing": r["data"]["id"]}, None)["text"]


# ---- export --------------------------------------------------------------------------------------------------------------
def draw_export(app, a, cancel):
    kind, to, over = a["kind"], a.get("to"), a.get("overwrite", False)
    if kind == "review":
        if odd := sorted(set(a) - {"drawing", "kind"}):
            raise Refused(f"Review takes the whole drawing in its real size, so {' and '.join(odd)} can't be given.")
        return _ask(app, "review", a, cancel, 280)
    at = None
    if to is not None:
        at = folders.write_path(to, over or kind == "frames", endings=(ENDING[kind],), dry=True)     # frames: no file gets this very name
        top = os.path.normcase(str(inside(app.folder))) + os.sep
        if os.path.normcase(str(at)).startswith(top):
            raise Refused("An export doesn't go into Easel's own folder. Take kind “review” to put the drawing among the animations to judge, or another place.")
    staging = Path(tempfile.mkdtemp(prefix="oveasel-"))
    try:
        r = _ask(app, "export", {k: v for k, v in a.items() if k not in ("to", "overwrite")}, cancel, 280, staging)
        made, name = r.pop("files"), r["data"]["name"]
        if at is None and len(made) > 1:
            at = folders.write_folder(None, name=name) / name     # files that belong together lie together
        ways = [None if at is None else str(at.with_name(at.stem + f["end"]) if to is not None else f"{at}{f['end']}") for f in made]
        for p in ways:
            if p is not None:
                folders.write_path(p, over, dry=True)     # all or none
        done = r["data"]["files"] = []
        try:
            for p, f in zip(ways, made):
                done.append(folders.write(p, Path(f["staged"]).read_bytes(), over, name=f"{name}{f['end']}")["path"])
        except (OSError, Refused) as e:
            if left := folders.take_back(done):
                raise folders.NotHere(f"{e} Written before that, and still there: {', '.join(left[:4])}{' and more' * (len(left) > 4)}.") from None
            raise
        return {"text": r["text"], "data": r["data"], "images": done[:1] if kind in ("png", "sheet") else []}
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def _exported(app, a, r) -> str:
    """What lies there now: the files with their size, or the round in Review."""
    if a["kind"] == "review":
        return _ask(app, "sent", {"drawing": r["data"]["id"], "folder": r["data"]["folder"]}, None)["text"]
    return "; ".join(f"{p}, {os.path.getsize(p):,} bytes" for p in r["data"]["files"][:6]) + (f" and {len(r['data']['files']) - 6} more" if len(r["data"]["files"]) > 6 else "")


# ---- what each takes -----------------------------------------------------------------------------------------------------
DRAWING = text("its id from draw_open, or its name", 80)
COLOUR = r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|[0-9]{1,5}"
ANY = text("a colour: its number in this drawing, 0 for transparent, or #rrggbb (#rrggbbaa)", 9, pattern=COLOUR)
HEX = text("#rrggbb or #rrggbbaa", 9, pattern=r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?")
FRAME, LAYER = number("counted from 1", 1, 240), number("counted from 1, the lowest", 1, 32)
FRAMES = many("frames, counted from 1", FRAME, 240)
SPOT = many("x, y from the upper left corner, which is 0, 0", number("x or y", -1024, 2047), 2, 2)


def _is(name, about):
    return text(f"{name}: {about}", 80)


ANIMATION = {"animation": text("a folder name in output/, from `animations`", 200), "round": text("an earlier round of it, such as prev3", 20, pattern=r"prev[0-9]{1,6}"),
             "name": text("which one, when the folder holds several", 200)}

TOOLS = [
    Tool("draw_new", "Make a new drawing in Easel, for pixel art by hand or with draw_pixels: empty, or as a copy of a drawing or of an animation.",
         obj(("name",), name=text("its name; one that is taken gets a number", 60), width=number("for an empty one", 1, 1024), height=number("for an empty one", 1, 1024),
             frames=number("for an empty one: how many, 1 if left out", 1, 240), colours=many("for an empty one: its palette", HEX, 256),
             colours_of=obj(("animation",), **ANIMATION) | {"description": "for an empty one: the palette of this character's animation"},
             copy_of=obj(drawing=DRAWING, **ANIMATION) | {"description": "a drawing, as it was last saved, or an animation in output/, which stays as it is"}),
         _tool("new"), changes=True, now=_stands),
    Tool("draw_open", "Easel's drawings, newest first; or one: size, layers, frames, tags, colours by number, and an area of pixels as rows of numbers.",
         obj(drawing=DRAWING, find=text("for the list: only names with this in them", 80), limit=number("for the list: how many", 1, 300),
             pixels=obj(("layer", "frame"), layer=LAYER, frame=FRAME, x=number("", 0, 1023), y=number("", 0, 1023), width=number("", 1, 1024), height=number("", 1, 1024))
             | {"description": "also the pixels of this layer and frame; x, y, width and height choose an area of at most 8,192"}), _tool("open")),
    Tool("draw_pixels", "Draw on one layer and frame of a drawing, up to 65,536 pixels a call, one undo step. Every pixel is hard; what lies over the edge is cut off. "
         "pixels: at, colour. rows: x, y, rows. line: from, to, colour. rect, ellipse: from, to, colour for the outline and/or inside. fill: at, colour; the connected area of one colour.",
         obj(("drawing", "layer", "frame", "do"), drawing=DRAWING, layer=LAYER, frame=FRAME,
             do=many("one after the other", obj(("op",), **{
                 "op": choice("what", "pixels", "rows", "line", "rect", "ellipse", "fill"), "at": many("pixels, fill: points [x, y]", SPOT, 8192), "colour": ANY, "inside": ANY,
                 "from": SPOT, "to": SPOT, "x": number("rows: left edge", 0, 1023), "y": number("rows: upper edge", 0, 1023),
                 "rows": many("rows: numbers with spaces between, as draw_open gives them; a dot leaves a pixel as it is", text("0 3 3 . 4", 6200), 1024)}), 500)),
         _tool("pixels"), changes=True, now=_stands),
    Tool("draw_palette", "The colours of a drawing. add: colours. change: number, colour; every pixel with it changes. order: numbers, all of them in their new order. "
         "replace: from, to, frames (all if left out). ramp: numbers for the Shade tool, steps makes that many colours between each two.",
         obj(("drawing", "do"), drawing=DRAWING, do=many("one after the other", obj(("op",), **{
             "op": choice("what", "add", "change", "order", "replace", "ramp"), "colours": many("add", HEX, 256), "number": number("change", 1, 65534), "colour": HEX, "from": ANY, "to": ANY,
             "frames": FRAMES, "numbers": many("order, ramp", number("a colour's number", 1, 65534), 4096), "steps": number("ramp", 1, 30)}), 100)),
         _tool("palette"), changes=True, now=_stands),
    Tool("draw_frames", "Frames, layers and tags of a drawing. add: after (0: at the beginning), copy. duplicate, remove: frames. move: frames, before (the frame they land in front of; one more "
         "than there are: to the end). duration: ms or per_second, frames. tag: name, from, to, play, colour; one of this name is changed. untag: name. layer_add: name, above. layer_duplicate, layer_remove: "
         "layer. layer_move: layer, to. layer_set: layer, name, show. Each entry counts as it is after the one before.",
         obj(("drawing", "do"), drawing=DRAWING, do=many("one after the other", obj(("op",), **{
             "op": choice("what", "add", "duplicate", "move", "remove", "duration", "tag", "untag", "layer_add", "layer_duplicate", "layer_move", "layer_remove", "layer_set"),
             "after": number("add", 0, 240), "copy": flag("add: a copy of the frame before it, otherwise empty"), "frames": FRAMES, "before": number("move", 1, 241),
             "ms": number("duration: 10 to 10000 in steps of 10", 10, 10000), "per_second": number("duration: pictures a second", 1, 100), "name": text("of a tag or a layer", 80),
             "from": FRAME, "to": number("tag: its last frame; layer_move: the new place", 1, 240), "play": choice("tag", "forward", "backward", "pingpong"), "colour": number("tag: one of 8", 0, 7),
             "layer": LAYER, "above": number("layer_add: 0 for the lowest; the highest if left out", 0, 32), "show": flag("layer_set")}), 100)),
         _tool("frames"), changes=True, now=_stands),
    Tool("draw_export", "Export a drawing as it was last saved: png (one frame), frames (single PNGs), sheet (PNG with JSON), gif, webp. Or review: puts it among the animations the owner judges. "
         "Nothing is approved by that.",
         obj(("drawing", "kind"), drawing=DRAWING, kind=choice("what", "png", "frames", "sheet", "gif", "webp", "review"), to=path("the file; frames and sheet name theirs after it. Left out: Overarch's own results folder"),
             overwrite=flag("replace files that are there (the old ones are kept)"), scale=number("how many times as large, 1 if left out", 1, 16), frame=number("png: which, 1 if left out", 1, 240),
             tag=text("only the frames of this tag", 80), layer=LAYER, layout=choice("sheet", "grid", "row", "column"), columns=number("sheet: in a grid", 1, 240),
             trim=flag("without the empty edge that all frames share"), padding=number("empty pixels around each frame", 0, 64)),
         draw_export, changes=True, long=280, now=_exported),
]
