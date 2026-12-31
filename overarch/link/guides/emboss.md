# Emboss: designing screens, icons and vector art

Screens, menus, HUDs, icons, logos and vector art, built as editable layers. This is about Emboss 1.9.0.

**Not for:** retouching photos, pixel art and sprite sheets (Easel), animating characters (Armature). It can't
publish, upload or share. Stock photos, web search and picture generation go online and aren't available over the link.

## How to call
- Normally your session has Emboss's own connector: `mcp__emboss__<tool>`. No window is needed.
- Other way in: the link's `read_app` (looks) and `change_app` (changes, and any export to a `path`) with
  {"app": "emboss", "tool": ..., "arguments": {...}}. `app_tools` shows the inputs.
- Call `get_authoring_reference` before your first `render`.
- `list_documents` gives `document_id` and `page_id`. Pass `document_id` when more than one document is open.
  If you were given a name, pass it as `agent_name`.
- The link starts a helper for Emboss at the first call. It ends after 30 minutes without one, and the next call starts it
  again by itself; that call takes longer. The new one doesn't know which document you
  worked on, so name it with `document_id` in the first change.
- Files: Emboss reads and writes in its `designs` folder, in the folder your session works in, and in folders the owner chose
  in its config. A relative path starts in `designs`; give whole paths for your own folder. A refusal names the folders.
- Long text from a file: `render` {"jsx_path"}, `import_svg` {"svg_path"}, `import_mermaid` {"mermaid_path"}, `fill_template` {"csv_path"}.

## Five examples (connector; the values in <...> come from the step before)
1. New document: `create_document` {"path": "coin.fig", "kind": "design"}. First make sure no `coin.fig` exists.
2. Draw: `render` {"jsx": "<Frame name=\"Coin badge\" w={256} h={256} flex=\"col\" justify=\"center\" items=\"center\" bg=\"#1e1e2e\" rounded={48}><Ellipse name=\"Coin\" w={160} h={160} bg=\"#f5c542\" stroke=\"#8a5a00\" strokeWidth={10} strokeAlign=\"inside\" /></Frame>"}
3. Look at it: `export_image` {"ids": ["<frame id>"], "path": "coin-v1.png", "format": "PNG", "scale": 2}
4. Check it: `lint` {"preset": "accessibility"}, then `analyze_overlaps` {"severity": ["critical", "major"]}, then
   `save_document` {}
5. One screen for Roblox Studio: `export_file` {"format": "roblox", "ids": ["<frame id>"], "path": "coin-screen-v1.zip"}.
   It makes a zip with the screen, its pictures and a Read me. Nothing is uploaded.

To change a layer later: `get_jsx` {"id": "<id>"}, edit the text, `render` {"jsx": "...", "replace_id": "<id>"}.

## Icons for a game
This way worked for a set of 16 (tried 2026-12-31):
1. Write each icon as an SVG by hand, `viewBox="0 0 256 256"`, one closed outline round the whole. No text, no filters other than blur.
2. `import_svg` {"svg_path": "coin.svg", "name": "coin", "transparent": true, "x": 0, "y": 0}: one file a call, each at its own place.
   Without `transparent` it gets a white ground.
3. `export_set` {"folder": "icons-v1", "sizes": [64, 256]}: every top layer of the page to its own file.
4. overarch's `icon_check` {"folder": "icons-v1"}, and look at its sheet, at 64 px too. It only counts: a set without a fault can still look
   bad or be hard to tell apart, so look again after every repair, or ask a fresh eye (`blind_make`).
5. One sheet for the game: overarch's `sheet_make` {"source": {"folder": "icons-256"}, "animation": false, "crop": false, "margin": 0}, with one size in the folder.

To repair one: `import_svg` can't replace a layer. `find_nodes` finds the old one, `delete_nodes` takes it away, then import again and export into a new folder.
`get_authoring_reference` is about 40,000 characters and is about `render`; this way doesn't need it.

## Which tool for what (new in 1.7.0 to 1.9.0)
- **Lines and shading:** `draw_ink` (curves through points, width follows the light, pressure, wobble), `shade_shape` (shadow, bounce
  light, rim), `outline_group` (one outline round a group), `draw_inside` (keeps drawing inside a shape), `map_colors` (hard steps, recolour).
- **Shapes:** `mirror_layers` (draw one half), `perspective_blocks` (under-drawing in perspective), `warp_layers` (bend, pinch, wave),
  `pattern_fill` (halftone, hatching, speed lines, silk, metal, paper), `trace_picture` (a picture to vectors, on this PC).
- **Painting on a picture layer:** `edit_picture` {"action": "new"}, then `paint` (stroke with hairs, own tip, smudge, fill, gradient),
  `select_pixels`, `edit_pixels`, `read_pixels`.
- **Hide without erasing (a mask):** `select_pixels`, then `layer_mask` {"action": "add"} shows only what is selected. Its actions
  "set" (on, density, feather), "invert", "remove" and "apply" (works it into the pixels for good) change it; `read_pixels` with
  "part": "mask" or "picture" reads either side.
- **Cutting out:** `select_pixels` {"action": "quick"} goes along "points" and finds the edges, {"action": "refine"} betters the edge.
  For fine edges such as hair: `layer_mask` {"action": "cut_out"} with "inner" (closed lines inside the object) and "outer" (closed
  lines outside it), points you work out from the picture. It makes a new mask ("replace_mask": true over one that is there).
- **Cleaning a cut-out:** `edit_pixels` "remove_background_color", "remove_fringe" (wrong colour along the edge), "trim" (empty rest).
  For a game, `export_image` {"bleed_edges": true} (PNG only) keeps dark lines away when the game draws it smaller.
- **Clipping:** `layer_mask` {"action": "clip"} shows any layer only where the layer below it is; "unclip" ends that.
- **Many at once:** `export_set` (each layer to its own file, several sizes, into one folder), `fill_template` (one card per table row).
- **Colours that follow another:** `create_variable` with a `formula` such as `darken({piece}, 40)`.
- **Roblox screens:** `import_roblox_screen` opens a ScreenGui; `export_roblox_changes` writes only the changed look back;
  `export_roblox_script` makes a test screen in Studio; `set_roblox_options`; `preview_roblox_screen` shows it on phones and tablets
  and names what lies under the thumbstick or is too small. Nothing is uploaded: a published game still needs the pictures uploaded.

## Watch out
- An export never replaces a file by itself. The connector takes `overwrite: true`; the link refuses it, so take a new name or folder there.
- Exports and imports say what they lost (`dropped`, `not_shown`, `not_written`, warnings in the zip): read it.
- `analyze_overlaps` calls a layer that sticks far out of its parent "critical". If you meant it: `allow_overhang`.
- `outline_group`, `shade_shape` and `warp_layers` don't follow later changes: run them again. `mirror_layers` does follow.
- A line that touches the mirror line shows as a seam: close the shape a little past it.
- `warp_layers` doesn't bend frames, instances and pictures, and turns text into vectors.
- On a shared board, colour formulas need 1.8.0 on both sides.
- What a mask hides, and the picture from before painting, stay in the saved `.fig`. PNG, SVG and PDF exports don't take them along.
- Older versions of Emboss show a see-through layer through a photo that is clipped to it.
- Over the link every `layer_mask` action, "info" too, needs `change_app`.

## Limits
- One `export_image` of several ids is one picture. For separate files use `export_set`.
- `trace_picture` is for flat art of few colours, not photos. `shade_shape` knows only the outline, not the volume.

## Only in the window
- **Together:** sharing and joining boards, their links and rights, publishing libraries, deleting a comment.
- **Online:** stock photos, icon search, web search, pictures and vectors made by a model, "Open from URL". Some of it can cost money or sends something out, so it is the owner's.
- "Forget the original" and "Save a clean copy" (a new file without originals, masks and what they hide).
- Painting on a mask by hand, the edge lasso, drawing the two cut lines with the mouse.
- Zipping several exports at once, writing over an exported file, throwing unsaved work away, deleting a saved version.
- Views for the eye: rulers, outlines, pixel preview, split view, playing a prototype or slides, spell check, simple mode, shortcuts, theme,
  autosave, Diagnostics, Settings.
- `show_window` only when the owner asks to see Emboss. Undo can't go back past that moment if there was no window before.
- Don't use `close_document` with "discard": unsaved work may not be yours. Over the link it is refused.
