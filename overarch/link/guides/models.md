# 3D models: look, count, check

**For:** seeing and checking a `.glb`, `.gltf`, `.obj`, `.fbx` (binary), `.rbxm` or `.rbxmx` without opening Blender or Studio.

**Not for:** changing a model, a finished render (no perspective, no shadows, no shine), animations, or uploading.

## The three tools (app `overarch`, all with `read_app`)
- `model_look`: one sheet with pictures. Without more inputs: six sides, the triangles as lines, a player of 5 studs beside it.
- `model_measure`: triangles, points, size, pieces, holes, doubled and flipped faces, flicker, textures, pivot. Up to 40 models at once.
- `model_check`: the same model held against Roblox's limits, each with its source, and how well a collision shape follows it.

## Examples
1. A first look: `model_look` `{"model": "art/crate.glb"}`
2. A turntable: `model_look` `{"model": "art/crate.glb", "turn": 8, "height": 20}`
3. Where are the faults: `model_look` `{"model": "art/crate.glb", "styles": ["look", "faults"], "views": ["three_quarter", "back", "top"]}`.
   Red: open edge. Orange: flickers. Yellow: there twice. Violet: the back of a face, which Roblox does not draw.
4. All models of a folder: `model_check` `{"folder": "art/props", "find": "rock_*"}`
5. Your own collision pieces: `model_check` `{"models": ["art/arch.fbx"], "collision": "COL_"}`, or a file: `"collision": "art/arch_hit.obj"`
6. A Roblox file with its real meshes: `model_look` `{"model": "pack.rbxm", "assets_from": ["art/meshes"]}`. A file there is taken when it is
   called like the asset number (`123456789.glb`, `123456789.png`) or like the part (`Blade.glb`).

## What to know before you believe a picture
- **Meshes in a Roblox file are only asset numbers.** Without `assets_from` they are drawn by the collision shape Studio stored with
  them (blunter than the mesh), or as a see-through box. The answer says how many. Their triangles, holes and flicker are then unknown.
- **Sizes:** one unit of the file is taken as one stud. If the player beside it looks wrong, set `studs_per_unit`.
- **Front** looks at the -Z side, as in Roblox. Many `.glb` files face +Z: their face is on "back". If the model lies on its side: `"up": "z"`.
- Pieces that lie far apart: only the largest group is drawn; the answer names pieces of the others for `only`.
- Flicker is looked for on a grid. The answer names the narrowest surface it could see; on a large map name a part of it in `only`.
  The gap is 0.01 studs; for a map seen from far off take `"flicker_gap": 0.05` or more.
- An open edge is no fault by itself (a leaf, a flag, a piece that ends inside another one). It is one where a player sees behind it.
- Default and Precise collision are made by Studio and can't be looked at here. Box and Hull are worked out here and compared.
- The limits and where they come from are in `data.limits`. "own budget" is the owner's rule, not Roblox's.
