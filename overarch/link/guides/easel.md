# Easel: pixel art, animation, moving pictures

Two halves. **Easel's own part** (`check`, `export`, `rounds`, `notes`, `review`, `animations`, `answer_note`) is about true pixel art and what the owner said to it. **The drawing helpers** (`shape_sheet`, `shape_recolour`, `inbetween`, `onion`, `loop_make`, `sim`, `paint`) take any picture, also large smooth drawings.

Over MCP: `read_app` for what only looks (check, rounds, notes, onion), `change_app` for what writes files, both with {"app": "easel", "tool": ..., "arguments": {...}}.
Command line: `python <Overarch>/link/cli.py run easel <tool> --in job.json` (good for long JSON).

## What it can take
- Smooth drawings with soft edges, any size: yes, in all drawing helpers and in overarch's picture tools (`compare`, `sheet_make`, `sheet_split`, `sheet_check`, `filmstrip`, `frames_to_video`, `palette`, `particles`). Those are not repeated here.
- `check` and `export`: only true pixel art. Every pixel is there or not (no half see-through edge), few flat colours, enlarged only by whole numbers. Smooth art is refused by `export`, with the reason.
- `frames` is always one of: a folder of PNGs (sorted by the numbers in their names), a GIF or WebP, or a sheet with `cols` and `rows`. PNG, JPEG, WebP, GIF, BMP. At most 240 frames, 60 million pixels together; one picture 40 million.
- Easel's own Python tools can be run too, from its folder: `tools/pipeline/pixelcheck.py check <frames> --loop`. Its CLAUDE.md says how the animations there are built.

## Can't
- It doesn't draw for you and doesn't invent the frames between two drawings: `inbetween` moves cut-outs, `sim` follows rules.
- Approving, rejecting and closing notes are the owner's. Nothing here writes `feedback.json` or replaces a file in Easel's `output/`.
- Which one looks better is a matter of taste: ask the owner with overarch's `taste_ask`.

## Only in the window
- **The owner's review:** Approve, Reject, notes and boxes on a frame, closing a note, taking a mark back, marking several at once.
- **Gemini requests:** Copy all images, Copy prompt, dropping or pasting the pictures that came back, "Send it back" and "File it anyway".
- Playing with speed, single frames, the older rounds and single parts side by side by eye, measuring with the ruler, copying a frame.
- Putting an animation away, notes about changes, version history of Easel itself, backups, the beta, Settings.

## Results
`to` ends in .png (a sheet), .gif or .webp (an animation). Without `to` it goes to Overarch's results folder. A file that is there is refused unless `overwrite: true`; the old one is kept. `frames_to` also writes single frames. Rendering takes 5 seconds to a minute; `background: true` gives a job number.

## Examples
1. A falling leaf, 8 x 8 frames, 1024 px; the shape's root at the bottom, its tip at the top:
   `shape_sheet {"shape": "art/leaf.png", "motion": {"like": "tumble"}, "to": "art/leaf-sheet.png"}`
   From a path instead: `{"svg": "M50 100 C30 92 8 62 6 38 ... Z", "colours": {"front": "#ffc3da", "root": "#d8457f", "tones": 3}}`
2. The same leaf in autumn, without rendering again (8 s):
   `shape_recolour {"light_map": "art/leaf-sheet-light.npz", "colours": {"front": "#d8542f", "back": "#e9a06a", "vein": "#ffd9a0"}, "to": "art/leaf-autumn.png"}`
3. An arm that swings up. Best with the part as its own picture of the same size, so nothing is torn open behind it:
   `inbetween {"first": "body.png", "parts": [{"layer": "arm.png", "pivot": [122, 112], "turn": -95, "bend": -35, "ease": "overshoot"}], "frames": 12, "to": "wave.webp"}`
   Between two full drawings: `{"first": "a.png", "second": "b.png", "parts": [{"area": [60, 40, 45, 25], "pivot": [60, 52], "to": [64, 50], "turn": 60}]}`. The answer says how well each part lands.
4. Look at the movement (`follow`: where a hand, say, is in that frame), then hide the seam:
   `onion {"frames": "walk.webp", "frame": 6, "follow": [[170, 110]], "loop": true}` and `loop_make {"frames": "smoke.webp", "to": "smoke-loop.webp"}`
5. Finished pixel art: `check {"frames": "build/hop", "still": [[20, 80, 60, 95]]}`, then `export {"frames": "build/hop", "name": "hop", "ms": [83], "to": "done/hop"}`
6. `sim {"kind": "fire", "shape": "flame", "tones": 4, "seed": 7, "size": 128, "frames": 24}`; another `seed`, another flame. `pixel: true` gives hard pixels.

## shape_sheet: motion
`like`: rock (sways), tumble (over the tip), screw (about its long axis), spin (like a wheel), flutter. Then only what differs:
- `cup` (rolled across), `bend` (along its length), `twist`, `fold` (along the middle), `wave` (in % of the length, `waves` how many): a number of degrees, or `[base, swing, whole turns, phase]`.
- `turn`: a list, done in order: `{"axis": "x|y|z", "base": 20, "swing": 30, "turns": 1, "phase": 90, "spin": 1}`; `spin` = whole turns per loop. x tips it over, y turns it about its long axis, z like a wheel.
- `drift` [sideways, up and down] in % of the length (makes the shape smaller in its cell), `view` how far from above it is seen (38). Only whole turns are possible, so every loop closes.
- Colours: `front, front_dark, back, back_dark, tip, root, vein, edge, rim`; `tones` 2 to 5 hard tones or 0 smooth; `shade_from` -50 to 95: higher is darker. A PNG keeps its own colours unless `front` is given.

## inbetween: a part
`area` [x, y, width, height] or corners, or `layer` (and `layer_b`); `pivot` the joint, `to` where it ends, `via` points on the way; `turn` degrees clockwise, `scale`, `bend` degrees over its length; `start` and `end` 0 to 1; `ease` linear, in, out, in-out, overshoot, hold. Later parts lie on top.

## paint: ops of a layer
`stroke` {points [[x, y, pressure]], size, hardness, colour, opacity, taper, grain, smooth}, `erase` (the same), `smudge` {points, size, strength}, `shape` {points or svg, colour, to_colour, angle, soft, line, line_colour}, `fill` {at, colour, tolerance}, `picture` {file, at, size, turn}. Layers: `blend` normal, multiply, screen, overlay, add, darken, lighten, soft-light, difference; `opacity`; `clip` (only on the layer below). Up to 9 million pixels.
