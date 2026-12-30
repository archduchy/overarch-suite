# Armature: animating Roblox R6 characters and 3D models

Keyframes for the R6 rig (with sword, katana, greatsword, wand, staff or grimoire), scenes with a camera, your own models and
simple 2D projects. This is about Armature 1.0.0.

**Not for:** R15 rigs, sounds or game effects (VFX), still design (Emboss), pixel art (Easel). No tool exports or uploads anything.

## How to call
- **Its tools work only while Armature is open, with its window.** First the `overarch` connector's `open_app` {"app": "armature"}
  and give it a moment. While Roblox Studio is open it refuses: ask the owner before using "even_over_studio": true.
- Then `read_app` or `change_app` with {"app": "armature", "tool": ..., "arguments": {...}}. `app_tools` shows the inputs.
  Command line: `python <Overarch>/link/cli.py run armature <tool> --in args.json`.
- Looking: `status`, `list_animations`, `read_animation`, `sample_pose`, `render_frames`, `list_game_moves`, `open_in_app`,
  `snapshot`. Changing: `new_animation`, `new_scene`, `new_2d_project`, `new_take`, `edit_animation`, `import_frames`,
  `import_game_move`, `promote_take`.
- `t` is in seconds, `frames` are whole numbers (60 a second unless set), angles in degrees, distances in studs. Paths are full
  paths as the tools return them.

## Five examples (`<path>` is what step 1 returned)
1. `new_animation` {"name": "Claude wave", "length": 1.5, "ops": [{"op": "key", "prop": "RightShoulder.rotation.pitch", "t": 0, "v": 0}, {"op": "key", "prop": "RightShoulder.rotation.pitch", "t": 0.5, "v": 120}, {"op": "marker", "t": 0.5, "name": "Hit"}]}
2. Look: `render_frames` {"path": "<path>", "frames": [0, 30, 60], "view": "three-quarter", "size": 256}
3. Numbers: `sample_pose` {"path": "<path>", "frames": [30], "world": true}
4. Change: `edit_animation` {"path": "<path>", "ops": [{"op": "key", "prop": "Neck.rotation.yaw", "t": 0.5, "v": 25}, {"op": "closeLoop"}]}
5. A second version: `new_take` {"of": "<path>", "note": "faster swing"}, then `promote_take` {"path": "<take path>"}, which asks
   the owner in the app and waits for the answer.

Prop ids: `<Joint>.rotation.<pitch|yaw|roll>` with Neck, Root, RightShoulder, LeftShoulder, RightHip, LeftHip;
`Body.<Lift|Forward|Side|Air>`; `Weapon.rotation.<pitch|yaw|roll>`. Other ops: `pull` (bring a limb's end to a place),
`weapon`, `marker`, `mirrorLater`, `insertFrames`, `reverseKeys`, `shake` (see `app_tools`).

## Limits
- `edit_animation` changes only Claude's own files that the owner never saved and that aren't open with unsaved changes. The
  owner's animations stay as they are.
- Ops are all or nothing, at most 5,000 a call. `sample_pose`: 600 frames. `render_frames`: 24 frames, 512 px.
- `pull` sets one moment: it does not pin a hand or foot over a span, and an R6 limb stays stiff.
- No checks for foot sliding, self-intersection or balance: look at the pictures and the numbers.
- A reply over 80,000 characters is refused: give `props`, `from`/`to` or `"summaryOnly": true` to `read_animation`.

## Only in the window
- Export: video, PNG series, sprite sheet, folder for Easel, and the Roblox file (.rbxmx). Ask the owner to use File > Export.
- Importing your own model. A marker's length is lost in the Roblox file.
- Uploading to Roblox is the owner's step.
- `snapshot` shows the owner's own screen of Armature: only when they ask or agree.

## Common errors
- "Armature has to be open for its tools": `open_app`, wait, call again.
- "Armature did not accept the key" or "key for its tools isn't there": the owner closes and opens Armature.
- "Another program uses the address of Armature's tools": the owner closes that program and reopens Armature.
- "Armature took too long": read the animation first; the change may be done, or a question may wait for the owner.
