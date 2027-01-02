"""Which app takes a thing from the shelf, and by which tool and argument. Standard library only.

A row: kinds, endings (None: any), the app id to call, its tool, whether it changes something, and the arguments, in which
{path} stands for the file. The test holds the rows of Overarch's own apps against their tools."""
from __future__ import annotations

import json

from .store import ending

STILL = (".png", ".jpg", ".jpeg", ".webp")
EASEL = (*STILL, ".gif", ".bmp")
SOUND = (".wav", ".mp3", ".ogg", ".flac", ".m4a", ".aif", ".aiff", ".opus")
P = "{path}"
ROWS = {
    "easel": [
        (("sheet",), EASEL, "easel", "check", False, {"frames": P, "cols": 4, "rows": 2}, "cols and rows are examples: give the sheet's own"),
        (("sheet",), EASEL, "easel", "export", True, {"frames": P, "cols": 4, "rows": 2, "name": "export-name"}, "only for finished pixel art"),
        (("picture",), (".png", ".svg"), "easel", "shape_sheet", True, {"shape": P}, "a flat see-through shape becomes a turning sheet"),
        (("picture", "sheet"), EASEL, "easel", "paint", True, {"painting": {"size": [256, 256], "layers": [{"name": "base", "ops": [{"do": "picture", "file": P}]}]}}, "paints on top of it"),
    ],
    "foley": [
        (("sound",), SOUND, "foley", "sound_facts", False, {"sounds": [P]}, ""),
        (("sound",), SOUND, "foley", "sound_edit", True, {"sound": P}, "makes a new file"),
        (("sound",), SOUND, "foley", "variations", True, {"sound": P}, ""),
        (("sound",), SOUND, "foley", "lay_sounds", True, {"sounds": [{"sound": P, "at": 0}]}, ""),
    ],
    "airtime": [
        (("picture", "sheet"), STILL, "airtime", "cut_list", True, {"clips": [{"file": P}]}, "a still as a clip"),
        (("picture",), STILL, "airtime", "platform_preview", False, {"file": P}, ""),
        (("sound",), SOUND, "airtime", "cut_list", True, {"clips": [{"file": "<video>"}], "sounds": [{"sound": P, "at": 0}]}, ""),
    ],
    "commons": [
        (("picture", "sheet"), STILL, "commons", "board_file", True, {"name": "Shelf", "items": [{"kind": "picture", "picture": P}]}, "the owner imports the board"),
    ],
    "relay": [(("picture", "sheet"), (*STILL, ".gif"), "relay", "ask_owner", True, {"question": "<one question>", "pictures": [P]}, "asks the owner")],
    "overarch": [
        (("picture", "sheet"), EASEL, "overarch", "compare", False, {"pictures": [{"path": P}]}, ""),
        (("picture",), EASEL, "overarch", "icon_check", False, {"icons": [{"path": P}]}, ""),
        (("sheet",), EASEL, "overarch", "sheet_split", True, {"source": {"path": P, "grid": "4x2"}}, "the grid is an example: give the sheet's own"),
        (("picture", "sheet"), STILL, "overarch", "taste_ask", True, {"project": "<project>", "title": "<what is chosen>", "question": "<one question>", "pictures": [{"path": P, "label": "A"}]}, "asks the owner"),
    ],
    "emboss": [
        (("picture", "sheet"), (".png", ".jpg", ".jpeg", ".webp"), "emboss", "set_image_fill", True, {"id": "<layer>", "image_path": P},
         "Emboss opens files only in its own folders for designs. When it says “Path is outside the allowed roots”, give the file's bytes as base64 in image_data instead"),
        (("picture",), (".svg",), "emboss", "import_svg", True, {"svg": "<the text of the file>"}, f"it takes the text, not a path: read {P} and pass it on"),
    ],
    "blender": [
        (("model",), (".fbx", ".obj", ".glb", ".gltf", ".stl", ".blend"), "blender", "execute_blender_code", True, {"code": "<import the file by its path>"}, "Blender's own connector; it has to be open"),
        (("picture", "sheet"), None, "blender", "execute_blender_code", True, {"code": "bpy.data.images.load(r'{path}')"}, "Blender's own connector; it has to be open"),
    ],
    "armature": [
        (("model",), (".glb", ".gltf", ".obj", ".fbx", ".blend"), "armature", "add_model", True, {"file": P}, "its answer names the asset for edit_animation's addLayer in a scene"),
        (("sound",), SOUND, "armature", "take_sound", False, {"file": P}, "its answer is the file for edit_animation's op sound, do addFile"),
        (("model", "effect"), (".json",), "armature", "import_frames", True, {"source": P, "name": "<a name>"}, "only for a world-frames .json (an animation), under 50 MB"),
        (("model", "effect"), (".rbxmx",), "armature", "import_roblox", True, {"source": P, "name": "<a name>"}, "only for R6 animations (KeyframeSequence)"),
    ],
}
NO = {
    "emboss": "Emboss has no tool that takes this. Fonts: it uses the ones installed on this PC, and installing one is the owner's step.",
    "armature": "Armature has no tool that takes this: it takes models (.glb, .gltf, .obj, .fbx, .blend), sounds, and animations as a world-frames .json or .rbxmx.",
    "keystone": "Keystone works on text; it has no tool that takes files like this.",
    "marquee": "Checkpoint has no tool that takes a file: it keeps notes about uploaded assets by their Roblox id (asset_note).",
    "easel": "Easel has no tool that takes this: it works on pictures.",
    "foley": "Foley's tools take sounds only.",
    "airtime": "Airtime takes pictures, videos and sounds only.",
    "commons": "Commons takes pictures only (PNG, JPEG, WebP).",
    "relay": "Relay takes pictures only, with a question for the owner.",
    "blender": "Blender's connector can't use this.",
    "overarch": "Overarch's own tools here work on pictures.",
}
APPS = tuple(sorted({*NO, "inkwell", "studio"}))
UPLOAD = "Uploading is the owner's step. Afterwards note the id: shelf_put {thing}."


def _fill(v, path: str):
    if isinstance(v, dict):
        return {k: _fill(x, path) for k, x in v.items()}
    if isinstance(v, list):
        return [_fill(x, path) for x in v]
    return v.replace(P, path) if isinstance(v, str) else v


def _roblox(app: str, t: dict, v: dict) -> tuple[list[dict], str]:
    id, note = v.get("roblox_id"), UPLOAD.replace("{thing}", json.dumps({"thing": t["id"], "roblox_id": "<id>"}))
    if t["kind"] == "font":
        return [], "Roblox takes no font files." if app == "studio" else "Inkwell has no use for a font."
    if app == "studio":
        return [], f"It is in Roblox as rbxassetid://{id}." if id else f"Studio needs an uploaded id, and none is noted for version {v['version']}. {note}"
    if t["kind"] == "effect":
        return [], "Inkwell's ink_load reads only its own library folder, by name. The owner copies a .model.json there, or drags the file into Studio."
    if not id:
        return [], f"Inkwell takes uploaded Roblox ids, never files, and none is noted for version {v['version']}. {note}"
    if t["kind"] == "model":
        way = {"tool": "ink_add_layer", "arguments": {"effect": "<effect>", "kind": "mesh", "class_name": "MeshPart", "props": {"MeshId": f"rbxassetid://{id}"}}}
    else:
        way = {"tool": "ink_set", "arguments": {"effect": "<effect>", "layer": "<layer>", "props": {"SoundId" if t["kind"] == "sound" else "Texture": f"rbxassetid://{id}"}}}
    return [{"app": "inkwell", **way, "changes": True, "note": "Inkwell's own connector"}], ""


def ways(app: str, t: dict, v: dict, path: str) -> tuple[list[dict], str]:
    """([{"app", "tool", "arguments", "changes", "note"}], why there is none)"""
    if app in ("inkwell", "studio"):
        return _roblox(app, t, v)
    out = [{"app": to, "tool": tool, "arguments": _fill(args, path), "changes": changes, "note": _fill(note, path)}
           for kinds, ends, to, tool, changes, args, note in ROWS.get(app, ()) if t["kind"] in kinds and (ends is None or ending(path) in ends)]
    return out, "" if out else NO[app]
