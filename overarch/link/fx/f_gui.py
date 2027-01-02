"""gui_effect_sheet and gui_effect_write: a 2D effect for a ScreenGui or BillboardGui from layers with keys. The script plays the
same formulas the preview is drawn with."""
from __future__ import annotations

import math
import re

import numpy as np
from PIL import Image

import f_effect
import f_values as V
from w_base import Bad, DIM, LINE, PAD, Sheet, ground, listed, many, name_of, num, open_rgba
from w_clips import Film, parse_grid

EASES = ("Linear", "Hold", "Sine", "Quad", "Cubic", "Quart", "Exponential", "Back", "Elastic", "Bounce")
WAYS = ("In", "Out", "InOut")
START = {"x": None, "y": None, "w": None, "h": None, "turn": 0.0, "transparency": 0.0, "frame": 0.0, "colour": "#ffffff"}


# ---- the timeline, the same formulas as in LUAU below ---------------------------------------------------------------------
def _in(style: str, x: float) -> float:
    if style == "Sine":
        return 1 - math.cos(x * math.pi / 2)
    if style in ("Quad", "Cubic", "Quart"):
        return x ** {"Quad": 2, "Cubic": 3, "Quart": 4}[style]
    if style == "Exponential":
        return 0.0 if x <= 0 else 2 ** (10 * x - 10)
    if style == "Back":
        return 2.70158 * x ** 3 - 1.70158 * x ** 2
    if style == "Elastic":
        return x if x in (0, 1) else -(2 ** (10 * x - 10)) * math.sin((x * 10 - 10.75) * 2 * math.pi / 3)
    if style == "Bounce":
        x = 1 - x
        if x < 1 / 2.75:
            y = 7.5625 * x * x
        elif x < 2 / 2.75:
            y = 7.5625 * (x - 1.5 / 2.75) ** 2 + 0.75
        elif x < 2.5 / 2.75:
            y = 7.5625 * (x - 2.25 / 2.75) ** 2 + 0.9375
        else:
            y = 7.5625 * (x - 2.625 / 2.75) ** 2 + 0.984375
        return 1 - y
    return x


def eased(style: str, way: str, x: float) -> float:
    if style == "Hold":
        return 1.0 if x >= 1 else 0.0
    if style == "Linear":
        return x
    if way == "In":
        return _in(style, x)
    if way == "Out":
        return 1 - _in(style, 1 - x)
    return _in(style, x * 2) / 2 if x < 0.5 else 1 - _in(style, 2 - x * 2) / 2


def tracks(layer: dict, i: int, seconds: float) -> dict:
    """{property: [[ms, value, ease, way], ...]} for one layer; a colour as three numbers from 0 to 1."""
    what, keys, out = f"Layer {i} ({layer['name']})", layer["keys"], {}
    if any(b["ms"] <= a["ms"] for a, b in zip(keys, keys[1:])):
        raise Bad(f"{what}: the keys have to rise in ms.")
    if keys[-1]["ms"] > seconds * 1000 + 0.5:
        raise Bad(f"{what}: its last key is at {num(keys[-1]['ms'])} ms, but the effect is only {num(seconds * 1000)} ms long.")
    for p, d in START.items():
        rows = [[float(k["ms"]), V.rgb(k[p]) if p == "colour" else float(k[p]), k.get("ease", "Linear"), k.get("way", "Out")] for k in keys if p in k]
        if not rows:
            if d is None:
                raise Bad(f"{what} never gets a value for {p}. The first key needs x, y, w and h, in pixels of the canvas.")
            rows = [[0.0, V.rgb(d) if p == "colour" else d, "Linear", "Out"]]
        elif d is not None and p not in keys[0]:
            rows.insert(0, [float(keys[0]["ms"]), V.rgb(d) if p == "colour" else d, "Linear", "Out"])
        out[p] = rows
    return out


def sample(rows: list, ms: float):
    if ms <= rows[0][0]:
        return rows[0][1]
    for a, b in zip(rows, rows[1:]):
        if ms < b[0]:
            k = eased(b[2], b[3], (ms - a[0]) / (b[0] - a[0]))
            return [p + (q - p) * k for p, q in zip(a[1], b[1])] if isinstance(b[1], list) else a[1] + (b[1] - a[1]) * k
    return rows[-1][1]


def ready(a: dict) -> dict:
    """The spec, checked, with every layer's picture and timeline."""
    seconds, W, H = a["milliseconds"] / 1000, a.get("canvas", {}).get("w", 400), a.get("canvas", {}).get("h", 400)
    names = [y["name"] for y in a["layers"]]
    if len(set(names)) != len(names):
        raise Bad(f"Two layers are called {next(n for n in names if names.count(n) > 1)}; every layer needs its own name.")
    layers, notes = [], []
    for i, y in enumerate(a["layers"], 1):
        t, im, cols, rows, cells = tracks(y, i, seconds), None, 1, 1, 1
        if y.get("grid"):
            cols, rows = parse_grid(y["grid"])
            cells = min(cols * rows, y.get("frames") or cols * rows)
        if y.get("file"):
            im = open_rgba(y["file"])
            if im.width % cols or im.height % rows:
                notes.append(f"{y['name']}: {name_of(y['file'])} is {im.width} x {im.height} px and does not divide by {y['grid']}, so its frames sit a little off")
            k = 1024 / max(im.size)
            if k < 1:
                im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
                notes.append(f"{y['name']}: {name_of(y['file'])} is larger than 1024 px; Roblox scales it down, and the script counts in the scaled size")
        elif y.get("grid") and not y.get("picture_size"):
            raise Bad(f"Layer {i} ({y['name']}) has a grid but no `file`; the script needs the sheet's size, so give `picture_size` as [width, height].")
        size = im.size if im else tuple(y["picture_size"]) if y.get("picture_size") else None
        if y.get("asset") and not re.fullmatch(r"(rbxassetid://)?\d{4,20}", y["asset"]):
            raise Bad(f"Layer {i} ({y['name']}): `asset` should be an id such as rbxassetid://1234567890.")
        top = max(r[1] for r in t["frame"])
        if top >= cells + 0.001:
            notes.append(f"{y['name']}: frame {num(top)} is past its {cells} frames; the last one stays")
        layers.append({"name": y["name"], "tracks": t, "im": im, "cols": cols, "rows": rows, "cells": cells, "size": size, "asset": y.get("asset"), "file": y.get("file"),
                       "anchor": y.get("anchor", [0.5, 0.5]), "z": y.get("z", i), "round": y.get("round", 0), "box": not (y.get("file") or y.get("asset") or y.get("picture_size"))})
    return {"seconds": seconds, "w": W, "h": H, "loop": a.get("loop", False), "gui": a.get("gui", "ScreenGui"), "layers": layers, "notes": notes, "name": a.get("name", "GuiEffect")}


def state(y: dict, ms: float) -> dict:
    s = {p: sample(r, ms) for p, r in y["tracks"].items()}
    s["w"], s["h"] = max(0.0, s["w"]), max(0.0, s["h"])
    s["frame"] = max(0, min(y["cells"] - 1, math.floor(s["frame"] + 1e-6)))
    s["transparency"] = min(1.0, max(0.0, s["transparency"]))
    return s


# ---- the preview ------------------------------------------------------------------------------------------------------------
def draw(spec: dict, ms: float, back: Image.Image, k: float) -> Image.Image:
    """One frame, k pictures pixels for one of the canvas. Like Roblox: turned round the middle, nothing brighter than its colour."""
    c = back.convert("RGBA")
    for y in sorted(spec["layers"], key=lambda q: q["z"]):
        s = state(y, ms)
        w, h, clear = max(1, round(s["w"] * k)), max(1, round(s["h"] * k)), 1 - s["transparency"]
        if s["w"] * k < 0.5 or s["h"] * k < 0.5 or clear < 0.004 or w > 6000 or h > 6000:
            continue
        if y["im"] is not None:
            W, H = y["im"].size
            i, j = s["frame"] % y["cols"], s["frame"] // y["cols"]
            im = y["im"].crop((W // y["cols"] * i, H // y["rows"] * j, W // y["cols"] * (i + 1), H // y["rows"] * (j + 1))).convert("RGBa").resize((w, h), Image.BILINEAR if w > 40 else Image.BOX)
        else:
            im = Image.new("RGBA", (w, h), (255, 255, 255, 255))
            if y["round"] or not y["box"]:
                from PIL import ImageDraw
                mask = Image.new("L", (w * 2, h * 2), 0)
                ImageDraw.Draw(mask).rounded_rectangle((0, 0, w * 2 - 1, h * 2 - 1), radius=min(w, h) * (y["round"] or 1) / 2, fill=255)
                im.putalpha(mask.resize((w, h), Image.BOX))
            im = im.convert("RGBa")
        x = np.asarray(im).astype(np.float32) * np.array([*np.clip(s["colour"], 0, 1), 1.0], dtype=np.float32) * clear
        im = Image.frombytes("RGBa", im.size, (x + 0.5).astype(np.uint8).tobytes())
        mx, my = (s["x"] + (0.5 - y["anchor"][0]) * s["w"]) * k, (s["y"] + (0.5 - y["anchor"][1]) * s["h"]) * k
        if s["turn"] % 360:
            im = im.rotate(-s["turn"], Image.BICUBIC, expand=True)
        im = im.convert("RGBA")
        lay = Image.new("RGBA", c.size)
        lay.paste(im, (round(mx - im.width / 2), round(my - im.height / 2)))
        c = Image.alpha_composite(c, lay)
    return c


def stillness(spec: dict) -> list[str]:
    """Layers that stand still while they are seen: no change of place, size, turn or frame."""
    out, step = [], 1000 / 60
    for y in spec["layers"]:
        run = worst = seen = 0.0
        before = None
        for i in range(int(spec["seconds"] * 60) + 1):
            s = state(y, i * step)
            if s["transparency"] > 0.94 or s["w"] < 1 or s["h"] < 1:
                before, run = None, 0.0
                continue
            seen += step
            if before is not None:
                size = max(s["w"], s["h"])
                moves = math.hypot(s["x"] - before["x"], s["y"] - before["y"]) > 0.0025 * size or abs(s["w"] - before["w"]) + abs(s["h"] - before["h"]) > 0.0015 * size \
                    or abs(s["turn"] - before["turn"]) > 0.07 or s["frame"] != before["frame"]
                run = 0.0 if moves else run + step
                worst = max(worst, run)
            before = s
        cell = 1000 / 12 if y["cells"] > 1 else 0
        if worst >= 120 + cell:
            out.append(f"{y['name']} stands still for {num(worst)} ms")
        if not seen:
            out.append(f"{y['name']} is never seen")
    return out


def gui_effect_sheet(a: dict, out) -> dict:
    spec, n = ready(a), a.get("count", 10)
    W, H, seconds = spec["w"], spec["h"], spec["seconds"]
    cols = min(n, max(1, min(6, (1900 - 2 * PAD) // 190)))
    w = min(300, (1900 - 2 * PAD) // cols - 8)
    h = max(20, round(w * H / W))
    if h > 420:
        w, h = max(20, round(420 * W / H)), 420
    back = a.get("behind") or "dark"
    rows = -(-n // cols)
    s = Sheet(max(560, cols * (w + 8) - 8 + 2 * PAD), Sheet.TOP + rows * (h + 28) + 12, a.get("title") or spec["name"], f"{spec['gui']}, {W} x {H} px, {num(seconds, 2)} s{', loops' if spec['loop'] else ''}. A preview, not Roblox itself.")
    bg = ground(back, w, h)
    times = [seconds * 1000 * (i / n if spec["loop"] else i / max(1, n - 1)) for i in range(n)]
    for i, t in enumerate(times):
        x, y = PAD + i % cols * (w + 8), Sheet.TOP + i // cols * (h + 28)
        s.put(draw(spec, t, bg, w / W).convert("RGB"), x, y + 20)
        s.frame(x, y + 20, w, h, LINE)
        s.text(x, y, f"{num(t)} ms", 13, DIM, width=w)
    out.page(s.done())
    fps, video = a.get("fps", 30), a.get("video", "gif")
    line = ""
    if video != "none":
        k = min(1.0, 640 / max(W, H))
        fw, fh = max(2, round(W * k)), max(2, round(H * k))
        frames, bg = max(2, round(seconds * fps)), ground(back, fw, fh)
        f = Film(out.path("", video, False), fw, fh, fps, video)
        try:
            for i in range(frames):
                f.add(draw(spec, i * 1000 / fps, bg, k))
        finally:
            f.close()
        line = f"{video.upper()}: {frames} frames at {num(fps)} a second, {fw} x {fh} px."
    still = stillness(spec)
    lines = [f"{spec['name']}: {many(len(spec['layers']), 'layer')}, {num(seconds, 2)} s, {W} x {H} px, {spec['gui']}.", line]
    lines += [f"- {x}." for x in still] or ["- Every layer keeps moving, growing, turning or changing its picture while it is seen."]
    lines += listed([f"- {x}." for x in spec["notes"]], a.get("detail", False), 5, 500)
    no = [y["name"] for y in spec["layers"] if y["im"] is None and not y["box"]]
    if no:
        lines.append(f"No picture on the disk for {', '.join(no)}: a round box stands in.")
    lines.append("Not like Roblox: a gui has no glow, so nothing adds light here either; Roblox smooths pictures a little differently" + ("; a BillboardGui also shrinks with distance and can be hidden by the world" if spec["gui"] == "BillboardGui" else "") + ".")
    return {"text": "\n".join(x for x in lines if x), "problems": [], "data": {"moments_ms": [round(t, 1) for t in times], "layers": {y["name"]: [{k: ([round(c, 3) for c in v] if isinstance(v, list) else round(v, 3)) for k, v in state(y, t).items()} for t in times] for y in spec["layers"]} if a.get("detail") else {},
                                                                              "still": still, "notes": spec["notes"]}}


# ---- the script -------------------------------------------------------------------------------------------------------------
HEAD = '''--!strict
-- %TITLE%: a 2D effect for a %GUI%, %MS% ms%LOOP%. Client only.
--   local effect = require(path.to.this)
--   local stop = effect.play(%USE%)
local RunService = game:GetService("RunService")

type Key = { any }
type Layer = { name: string, z: number, anchor: Vector2, image: string?, cols: number, cell: Vector2, frames: number, round: number, keys: { [string]: { Key } } }

local WIDTH, HEIGHT, LENGTH, LOOP = %W%, %H%, %MS%, %LOOPS%
local LAYERS: { Layer } = {
'''
TAIL = '''}

local function into(style: string, x: number): number
	if style == "Sine" then
		return 1 - math.cos(x * math.pi / 2)
	elseif style == "Quad" then
		return x ^ 2
	elseif style == "Cubic" then
		return x ^ 3
	elseif style == "Quart" then
		return x ^ 4
	elseif style == "Exponential" then
		return if x <= 0 then 0 else 2 ^ (10 * x - 10)
	elseif style == "Back" then
		return 2.70158 * x ^ 3 - 1.70158 * x ^ 2
	elseif style == "Elastic" then
		return if x == 0 or x == 1 then x else -(2 ^ (10 * x - 10)) * math.sin((x * 10 - 10.75) * 2 * math.pi / 3)
	elseif style == "Bounce" then
		x = 1 - x
		local y
		if x < 1 / 2.75 then
			y = 7.5625 * x * x
		elseif x < 2 / 2.75 then
			y = 7.5625 * (x - 1.5 / 2.75) ^ 2 + 0.75
		elseif x < 2.5 / 2.75 then
			y = 7.5625 * (x - 2.25 / 2.75) ^ 2 + 0.9375
		else
			y = 7.5625 * (x - 2.625 / 2.75) ^ 2 + 0.984375
		end
		return 1 - y
	end
	return x
end

local function eased(style: string, way: string, x: number): number
	if style == "Hold" then
		return if x >= 1 then 1 else 0
	elseif style == "Linear" then
		return x
	elseif way == "In" then
		return into(style, x)
	elseif way == "Out" then
		return 1 - into(style, 1 - x)
	end
	return if x < 0.5 then into(style, x * 2) / 2 else 1 - into(style, 2 - x * 2) / 2
end

local function sample(keys: { Key }, ms: number): any
	if ms <= keys[1][1] then
		return keys[1][2]
	end
	for i = 2, #keys do
		local a, b = keys[i - 1], keys[i]
		if ms < b[1] then
			local k = eased(b[3], b[4], (ms - a[1]) / (b[1] - a[1]))
			if type(b[2]) == "number" then
				return a[2] + (b[2] - a[2]) * k
			end
			return Color3.new(
				math.clamp(a[2].R + (b[2].R - a[2].R) * k, 0, 1),
				math.clamp(a[2].G + (b[2].G - a[2].G) * k, 0, 1),
				math.clamp(a[2].B + (b[2].B - a[2].B) * k, 0, 1)
			)
		end
	end
	return keys[#keys][2]
end

local Effect = { length = LENGTH / 1000 }

-- What every layer looks like at a moment, in pixels of the canvas.
function Effect.at(ms: number): { [string]: { [string]: any } }
	local out = {}
	for _, layer in LAYERS do
		local s: { [string]: any } = {}
		for property, keys in layer.keys do
			s[property] = sample(keys, ms)
		end
		s.w, s.h = math.max(0, s.w), math.max(0, s.h)
		s.frame = math.clamp(math.floor(s.frame + 1e-6), 0, layer.frames - 1)
		s.transparency = math.clamp(s.transparency, 0, 1)
		out[layer.name] = s
	end
	return out
end

local function build(parent: Instance): (Frame, { [string]: GuiObject })
	local canvas = Instance.new("Frame")
	canvas.Name = "%TITLE%"
	canvas.BackgroundTransparency = 1
	canvas.AnchorPoint = Vector2.new(0.5, 0.5)
	canvas.Position = UDim2.fromScale(%X%, %Y%)
	canvas.Size = UDim2.fromScale(%SHARE%, %SHARE%)
	local ratio = Instance.new("UIAspectRatioConstraint")
	ratio.AspectRatio = WIDTH / HEIGHT
	ratio.Parent = canvas
	local made: { [string]: GuiObject } = {}
	for _, layer in LAYERS do
		local item: GuiObject
		if layer.image then
			local picture = Instance.new("ImageLabel")
			picture.Image = layer.image
			picture.BackgroundTransparency = 1
			if layer.cell.X > 0 then
				picture.ImageRectSize = layer.cell
			end
			item = picture
		else
			item = Instance.new("Frame")
			if layer.round > 0 then
				local corner = Instance.new("UICorner")
				corner.CornerRadius = UDim.new(layer.round / 2, 0)
				corner.Parent = item
			end
		end
		item.Name = layer.name
		item.BorderSizePixel = 0
		item.AnchorPoint = layer.anchor
		item.ZIndex = layer.z
		item.Parent = canvas
		made[layer.name] = item
	end
	canvas.Parent = parent
	return canvas, made
end

-- Shows the effect as it is at a moment.
local function show(made: { [string]: GuiObject }, ms: number)
	local now = Effect.at(ms)
	for _, layer in LAYERS do
		local item, s = made[layer.name], now[layer.name]
		item.Position = UDim2.fromScale(s.x / WIDTH, s.y / HEIGHT)
		item.Size = UDim2.fromScale(s.w / WIDTH, s.h / HEIGHT)
		item.Rotation = s.turn
		if item:IsA("ImageLabel") then
			item.ImageColor3 = s.colour
			item.ImageTransparency = s.transparency
			if layer.cell.X > 0 then
				item.ImageRectOffset = Vector2.new(s.frame % layer.cols * layer.cell.X, s.frame // layer.cols * layer.cell.Y)
			end
		else
			item.BackgroundColor3 = s.colour
			item.BackgroundTransparency = s.transparency
		end
	end
end

-- Plays it once (or round and round) and clears it away. The function it returns stops it early.
function Effect.play(%ARGS%): () -> ()
%OPEN%	local canvas, made = build(%INTO%)
	local ms = 0
	show(made, 0)
	local running: RBXScriptConnection
	local function stop()
		running:Disconnect()
		%CLOSE%:Destroy()
	end
	running = RunService.RenderStepped:Connect(function(dt: number)
		ms += dt * 1000
		if ms >= LENGTH and not LOOP then
			stop()
			return
		end
		show(made, ms % LENGTH)
	end)
	return stop
end

return Effect
'''
BILLBOARD = '''	local board = Instance.new("BillboardGui")
	board.Name = "%TITLE%"
	board.Size = UDim2.fromScale(%STUDS_W%, %STUDS_H%)
	board.StudsOffset = Vector3.new(%OFFSET%)
	board.AlwaysOnTop = %TOP%
	board.LightInfluence = 0
	board.Adornee = adornee
	board.Parent = adornee
'''


def gui_effect_write(a: dict, out) -> dict:
    spec = ready(a)
    fig, rows, open_ = f_effect.figure, [], []
    for y in spec["layers"]:
        cell = (0, 0)
        if y["cells"] > 1:
            cell = (y["size"][0] // y["cols"], y["size"][1] // y["rows"])
        image = "nil"
        if not y["box"]:
            asset = y["asset"] or ""
            if not asset:
                open_.append(y["name"])
            image = f_effect.word(asset if asset.startswith("rbx") or not asset else f"rbxassetid://{asset}")
        rows.append(f"	{{ name = {f_effect.word(y['name'])}, z = {y['z']}, anchor = Vector2.new({fig(y['anchor'][0])}, {fig(y['anchor'][1])}), image = {image}, cols = {y['cols']}, "
                    f"cell = Vector2.new({cell[0]}, {cell[1]}), frames = {y['cells']}, round = {fig(y['round'])}, keys = {{")
        for p, keys in y["tracks"].items():
            val = lambda v: f"Color3.new({', '.join(fig(round(c, 6)) for c in v)})" if isinstance(v, list) else fig(v)  # noqa: E731
            rows.append(f"		{p} = {{ " + ", ".join(f'{{ {fig(t)}, {val(v)}, "{e}", "{w}" }}' for t, v, e, w in keys) + " },")
        rows.append("	} },")
    board = spec["gui"] == "BillboardGui"
    place, name = a.get("place") or {}, re.sub(r"[^\w ]", "", spec["name"]).strip() or "GuiEffect"
    studs = a.get("studs_wide", 6)
    s = HEAD + "%ROWS%\n" + TAIL
    s = s.replace("%OPEN%", BILLBOARD if board else "")
    for k, v in {"TITLE": name, "GUI": spec["gui"], "MS": fig(float(a["milliseconds"])), "LOOP": ", round and round" if spec["loop"] else "", "LOOPS": str(spec["loop"]).lower(), "W": spec["w"], "H": spec["h"],
                 "USE": "part" if board else "screenGui", "ARGS": "adornee: Instance" if board else "parent: GuiBase2d", "INTO": "board" if board else "parent", "CLOSE": "board" if board else "canvas",
                 "X": fig(0.5 if board else place.get("x", 0.5)), "Y": fig(0.5 if board else place.get("y", 0.5)), "SHARE": fig(1 if board else place.get("share", 0.5)),
                 "STUDS_W": fig(studs), "STUDS_H": fig(round(studs * spec["h"] / spec["w"], 4)), "OFFSET": ", ".join(fig(q) for q in a.get("studs_offset", [0, 0, 0])), "TOP": str(a.get("always_on_top", False)).lower()}.items():
        s = s.replace(f"%{k}%", str(v))
    s = s.replace("%ROWS%", "\n".join(rows))   # last: a layer may be called %OPEN%
    lines = [f"{spec['name']}: a ModuleScript that plays {many(len(spec['layers']), 'layer')} for {num(a['milliseconds'])} ms in a {spec['gui']}; play({'part' if board else 'screenGui'}) returns a function that stops it."]
    if open_:
        lines.append(f"No asset id yet, so these stay empty until you put one in: {', '.join(open_)}.")
    lines += [f"- {x}." for x in stillness(spec)]
    lines += listed([f"- {x}." for x in spec["notes"]], a.get("detail", False), 5, 500)
    lines.append("It plays the same formulas the preview is drawn with, so times and places match. It runs on the client and clears itself away.")
    if a.get("dry_run"):
        lines.append("Dry run: no file was written.")
    else:
        with open(out.path("", "luau", False), "w", encoding="utf-8", newline="\n") as f:
            f.write(s)
    return {"text": "\n".join(lines), "problems": [], "data": {"characters": len(s), "without_id": open_, "notes": spec["notes"]}}


__all__ = ["gui_effect_sheet", "gui_effect_write"]
