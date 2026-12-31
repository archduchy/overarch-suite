# Emboss: designing screens, icons and vector art

Screens, menus, HUDs, icons, logos and vector art, built as editable layers. This is about Emboss 1.6.0.

**Not for:** painting or retouching pictures, pixel art and sprite sheets (Easel), animating characters (Armature). It can't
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
- Files must be inside `{folder:emboss}/designs` or `{folder:emboss}/open-pencil/designs.local`. A relative path starts in `designs`.

## Five examples (connector; the values in <...> come from the step before)
1. New document: `create_document` {"path": "coin.fig", "kind": "design"}. First make sure no `coin.fig` exists.
2. Draw: `render` {"jsx": "<Frame name=\"Coin badge\" w={256} h={256} flex=\"col\" justify=\"center\" items=\"center\" bg=\"#1e1e2e\" rounded={48}><Ellipse name=\"Coin\" w={160} h={160} bg=\"#f5c542\" stroke=\"#8a5a00\" strokeWidth={10} strokeAlign=\"inside\" /></Frame>"}
3. Look at it: `export_image` {"ids": ["<frame id>"], "path": "coin-v1.png", "format": "PNG", "scale": 2}
4. Check it: `lint` {"preset": "accessibility"}, then `analyze_overlaps` {"severity": ["critical", "major"]}, then
   `save_document` {}
5. One screen for Roblox Studio: `export_file` {"format": "roblox", "ids": ["<frame id>"], "path": "coin-screen-v1.zip"}.
   It makes a zip with the screen, its pictures and a Read me. Nothing is uploaded.

To change a layer later: `get_jsx` {"id": "<id>"}, edit the text, `render` {"jsx": "...", "replace_id": "<id>"}.

## Watch out (1.6.0)
- **An export through the connector replaces a file of the same name.** Take a new name every time.
  The link refuses instead: "There is a file with that name already".
- An outline on `Text` made by script may be drawn around the text's box, not the letters (found in the code, not tried).
  Look at the export; if it is a box, drop the stroke and use `shadow="0 3 0 #000"` or similar.
- `import_svg` drops SVG filters such as blur without saying so, and has no switch for a see-through frame. Look after importing.
- `export_svg` turns a mesh gradient into a picture without a warning.
- Roblox export: gradient outlines and slanted shapes become pictures, and text gets no `UITextSizeConstraint`. Read the
  warnings in the zip.
- `analyze_overlaps` calls a layer that sticks more than 25 % out of its parent "critical", also when you meant it.
- "Unsupported node type" from `flatten_nodes` doesn't name the layer: try smaller groups of ids.

## Limits
- One export of several ids is one picture. For separate icon files, call `export_image` once per icon and size.
- No tracing of pictures, no perspective or mirror drawing.
- "Path is outside the allowed roots": use the two folders above, then copy the file yourself.

## Only in the window
- Zipping several exports at once, sharing and joining boards, publishing libraries.
- `show_window` only when the owner asks to see Emboss. Undo can't go back past that moment if there was no window before.
- Don't use `close_document` with "discard": unsaved work may not be yours. Over the link it is refused.
