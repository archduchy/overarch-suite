# Armature: animating Roblox R6 characters and 3D models

Keyframes for the R6 rig (with sword, katana, greatsword, wand, staff or grimoire), scenes with a camera, your own models and
their bones, simple 2D projects, sounds, and the way into and out of Roblox Studio. This is about Armature 1.5.1.

**Not for:** game effects (VFX), still design (Emboss), pixel art (Easel). An R15 body, a creature or a tower only as a model with
bones (`add_model`), and those don't go to Roblox. Nothing is uploaded: that is the owner's step.

## How to call
- `read_app` or `change_app` with {"app": "armature", "tool": ..., "arguments": {...}}. `app_tools` shows the inputs.
  Command line: `python <Overarch>/link/cli.py run armature <tool> --in args.json`.
- **It needn't be open.** The first call starts it without a window (a few seconds); it ends by itself after ten minutes without a
  call, and when the owner opens Armature. Only `open_in_app`, `snapshot`, `promote_take` and `layout` need the window: `open_app`
  {"app": "armature"} first. While Roblox Studio is open that refuses: ask the owner before "even_over_studio": true.
- Looking: `status`, `list_animations`, `read_animation`, `sample_pose`, `describe_rig`, `check_movement`, `render_frames`,
  `list_game_moves`, `find_sounds`, `take_sound`, `sound_layout`, `export_status`, `studio_places`, `open_in_app`, `snapshot`.
- Changing: `new_animation`, `new_scene`, `new_2d_project`, `new_take`, `edit_animation`, `add_model`, `import_frames`,
  `import_game_move`, `import_roblox`, `export_file`, `send_to_studio`, `promote_take`.
- Both: `layout`, `export_status` and `read_from_studio` read with `read_app`; with something to change (a panel, `stop`, a `where`
  and `name`) they need `change_app`.
- `t` is in seconds, `frames` are whole numbers (60 a second unless set), angles in degrees, distances in studs. Paths are full
  paths as the tools return them.

## Examples (`<path>` is what step 1 returned)
1. `new_animation` {"name": "Claude wave", "length": 1.5, "ops": [{"op": "key", "prop": "RightShoulder.rotation.pitch", "t": 0, "v": 0}, {"op": "key", "prop": "RightShoulder.rotation.pitch", "t": 0.5, "v": 120}, {"op": "marker", "t": 0.5, "name": "Hit"}]}
2. Check with numbers first: `check_movement` {"path": "<path>"}: sliding feet, parts through each other, jumps, balance. Hints,
   not faults: look at the frames it names. For a walk on the spot give "speed": 16.
3. Look: `render_frames` {"path": "<path>", "frames": [0, 30, 60], "views": ["front", "left"], "size": 256}
4. Change: `edit_animation` {"path": "<path>", "ops": [{"op": "key", "prop": "Neck.rotation.yaw", "t": 0.5, "v": 25}, {"op": "closeLoop"}]}
5. A foot that stays: `edit_animation` with {"op": "pin", "layer": "RightHip", "from": 0.2, "to": 0.6, "by": "both"}
6. A sound: `find_sounds` {"text": "sword whoosh", "longest": 1}, `take_sound` {"foley": <id>}, then `edit_animation` with
   {"op": "sound", "do": "addFile", "file": <the file it gave>}; `app_tools` has the ops that place it.
7. A second version: `new_take` {"of": "<path>", "note": "faster swing"}, then `promote_take` {"path": "<take path>"}, which asks
   the owner in the app and waits for the answer.

Prop ids: `<Joint>.rotation.<pitch|yaw|roll>` with Neck, Root, RightShoulder, LeftShoulder, RightHip, LeftHip;
`Body.<Lift|Forward|Side|Air>`; `Weapon.rotation.<pitch|yaw|roll>`. `describe_rig` says what each one does. Other ops: `pull`
(bring a limb's end to a place), `weapon`, `marker`, `mirrorLater`, `insertFrames`, `reverseKeys`, `shake` (see `app_tools`).

## Out of Armature
- `export_file` {"path": "<path>", "what": "gif"}: mp4, webm, gif, series (PNGs), roblox (.rbxmx), wav, tracks, clips, list,
  credits. It goes into the folder Exports beside the animation, never over a file. A long one goes on: ask `export_status`.
- Into Studio: `studio_places`, then `send_to_studio` {"path": "<path>", "place": "<key>"}. It goes into ServerStorage > Armature
  of that place and replaces only what was sent before from the same animation. Only a place that belongs to your task.
- Out of Studio: `read_from_studio` {"place": "<key>"} lists, with "where" and "name" it becomes a new animation. From a file:
  `import_roblox` {"source": "D:/my game/walk.rbxmx", "name": "Walk"}. R6 only, at most 60 seconds.
- "ends": true gives a marker with a length a second event where it ends.

## Only in the window
- **The owner's own files:** opening, changing, saving, "Save as Next Take", Restore after a crash, older saves and backups. A take becomes
  the master only by the owner's yes there.
- **Bringing pictures in:** Import Pictures, Import Picture Series, dropping files. The drawing ops of a 2D project need none.
- **Export** as a sprite sheet, as a folder for Easel, with a background, shadow, grid or "As Shown Now"; Sounds to Roblox Studio (its Roblox ids).
- **Presets:** saving, renaming, bringing in and deleting ease and effect presets. The op `applyPreset` uses one that is there.
- **Working by hand:** Auto Key, dragging handles, Copy and Paste of keys, the graph, In-Between, onion skin, camera tools, playing with sound,
  Undo. `edit_animation` has no undo: make a take first, or give the old values again.
- **Sounds by hand:** dragging them from the library or from Explorer onto the timeline. Whether waveforms show, and the strip of sounds under
  the keyframes: View > Waveforms, View > Sounds on Timeline.
- Settings, keyboard shortcuts, saving panel layouts.

## Limits
- `edit_animation` changes only Claude's own files that the owner never saved and that aren't open with unsaved changes. The
  owner's animations stay as they are.
- Ops are all or nothing, at most 5,000 a call. `sample_pose`: 600 frames. `render_frames`: 24 pictures, 512 px.
- An R6 limb stays stiff: `pull` and `pin` by "limb" only turn it towards the place.
- A reply over 80,000 characters is refused: give `props`, `from`/`to` or `"summaryOnly": true` to `read_animation`.
- `take_sound` and `add_model` only hold a file ready: use what they gave before Armature ends.
- `layout` changes the owner's window: only when they ask. `snapshot` shows their screen of Armature: only when they ask or agree.

## Common errors
- "Armature has to be open for its tools": an older Armature. `open_app`, wait, call again.
- "Armature runs without a window now": the tool needs the window: `open_app`.
- "Armature did not accept the key" or "key for its tools isn't there": the owner closes and opens Armature.
- "Another program uses the address of Armature's tools": the owner closes that program and reopens Armature.
- "Armature took too long": read the animation first; the change may be done, or a question may wait for the owner.
- "Armature's connection has ended": the owner opened Armature meanwhile. Look at the animation, then call again.
