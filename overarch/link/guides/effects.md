# Effects: Roblox particles, beams, trails and 2D effects from files

**For:** reading an effect out of a file, changing it, seeing it from several sides, its cost, four checks, its timing against an
attack, 2D effects for guis, and numbers from a reference clip. All in `overarch`, without Studio and without a Roblox call.

**Not for:** the last word. Every picture is drawn here, not by Roblox. Look at the effect in Studio before it is done.

## In this order
1. `effect_read` `{"file": "fx/Slash.rbxm"}`. Also .rbxmx, .rbxl, .rbxlx, a Rojo .model.json, a .json from `effect_read`. Several effects
   in one file: add `"only": "Slash"`.
2. `effect_sheet` `{"file": "fx/Slash.rbxm", "texture_folders": ["art/vfx"], "sides": ["front", "side", "above"], "looks": ["day", "night", "low"]}`.
   Always one side view: a flat effect shows only there. `"screenshot": "shots/map.png"` puts it on your own picture.
3. `effect_check` `{"file": ..., "texture_folders": [...]}`: fault, fine or can't tell for each rule, with the parts to blame.
4. `effect_cost` `{"file": ..., "copies": 4}`: as many as play at the same time in the game.
5. `effect_align` `{"file": ..., "fps": 30, "hit": {"frame": 14}, "muzzle": {"frame": 9, "place": [0, 1.5, -2]}}`. It says what is early or late.
   With `"to"` it writes a new file with the right delays; `"dry_run": true` first.
6. `effect_write` (`change_app`) `{"file": ..., "to": "fx/Slash.luau", "changes": [{"match": "Smoke*", "times": {"Lifetime": 1.5}}], "dry_run": true}`.

## Values
- Sequences: `"0 1, 0.5 2, 1 0"` (time value), a third number is the envelope. Colours: `"0 #ffffff, 1 #ff8000"`. Ranges: `[0.2, 0.5]`. Enums by name.
- `EmitCount`, `EmitDelay`, `EmitDuration` are attributes. Without them an emitter plays by its Rate. `VfxOff: true` is not played.
- Pictures come from your disk. An asset id is matched by the file's name or number, or give `textures`. Nothing is downloaded. A missing
  picture is drawn as a soft spot, and the answer says so.

## 2D effects
`gui_effect_sheet` draws, `gui_effect_write` gives a Luau module, both from the same layers:
`{"milliseconds": 600, "layers": [{"name": "ring", "file": "art/ring.png", "keys": [{"ms": 0, "x": 200, "y": 200, "w": 40, "h": 40}, {"ms": 600, "w": 360, "h": 360, "transparency": 1, "ease": "Quad"}]}]}`.
The canvas is 400 x 400 unless you say otherwise. `"gui": "BillboardGui"` for the world. The module needs the pictures' asset ids (`asset`).
`behind` is a colour or a screenshot.

## A reference clip
`clip_motion` `{"source": {"path": "refs/hit.mp4", "start": 1.2, "end": 2.0}, "area": {...}, "scale": {"pixels": 180, "studs": 5}}`. `start` and `end` are
seconds. Cut out one hit, and cut out the effect with `area`: everything that moves is counted. Numbers for study; never put the clip's frames in a game.

## What it can't show
Meshes, parts and decals of the effect, bloom, shadows, Roblox's own tone, scripts and `Tween_*` attributes. Low graphics thins streams by a
player's measurement, not by a Roblox document, and leaves bursts whole.
