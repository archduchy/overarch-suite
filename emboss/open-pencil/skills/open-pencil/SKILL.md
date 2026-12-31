---
name: open-pencil
description: Work with Figma .fig design files and the running Emboss editor — inspect structure, query nodes, analyze design tokens, export PNG/SVG/PDF/JSX, and modify designs programmatically. Use when asked to open, inspect, export, analyze, or edit .fig files, or to control the running Emboss app.
---

# Emboss

Emboss provides a CLI and MCP server for `.fig` design files and the running Emboss editor.

Use two modes:

- **App mode** — connect to the running Emboss editor by omitting the file argument.
- **Headless mode** — work with `.fig` files directly by passing a file path.

```bash
# App mode — operates on the document open in the editor
openpencil tree

# Headless mode — operates on a .fig file
openpencil tree design.fig
```

Use `openpencil --help`, per-command help, and the connected MCP server’s tool schemas to check the installed version’s capabilities.

Both come with this copy of Emboss; install neither from npm, where the packages of those names are not Emboss's. In the Emboss source folder, run the CLI as `node packages/cli/bin/openpencil.js` wherever this skill writes `openpencil`, after `bun run build:packages`. For the MCP server see [MCP setup](references/mcp-setup.md).

## References

Read the one the task needs; each is complete on its own.

- [CLI](references/cli.md) — commands with examples: inspect, find and XPath query, export and convert, analyze and lint, diff, documents, settings, and `tool` for calling any MCP tool from the shell.
- [Scripting](references/scripting.md) — `eval` scripts: Figma's rules for fonts, text ranges, and paints, and the `openpencil` API for variables and formulas, control behaviours, comments, and statuses.
- [Design authoring](references/design-authoring.md) — read before creating or modifying designs with JSX. It is generated from the renderer's own guidance, tested examples, and metadata; over MCP, `get_authoring_reference` returns the connected version's copy.
- [MCP setup](references/mcp-setup.md) — client configuration, HTTP server, authentication, the filesystem root, WebMCP, and tool access settings.

## The window

Emboss works without a window when you use it, so do your work there. Show the window only when the user asks to see or open Emboss ("show me Emboss"), with `show_window`; never to check your own work, which `export_image` does. A user who opens Emboss themselves gets a normal window with the same documents, and your tools then work in it.

`show_window {}` takes no arguments and answers once the window is ready, with the open documents, their unsaved changes, and the same IDs. Coming from an editor without a window, undo starts anew there. `present` (all but `status`, `stop`, and `pause_motion`), `board` with `show_share_panel` or `show_join`, and `manage_libraries` with `show_publish` need the person at the window: without one they answer that it has to be shown first. Ask the user, call `show_window`, then call them again. After a pause without calls the editor closes by itself; the next call starts it with the documents that were open last.

## MCP workflow

Tool schemas from the connected server are authoritative: availability varies by version, mode, and the user's tool access settings, so discover tools there rather than from a copied list.

1. **Find or open a document** — `list_documents` for open tabs and their IDs; `open_document { path }` within the effective filesystem root (`list_recent_documents` lists recently opened files there), or `create_document {}` (`kind: "board"` or `"slides"`, or a `.jam` or `.deck` path, for a board or a deck). Pass `document_id` and `page_id` explicitly. A call that names none works on the document your MCP session last named, opened, created, or activated (at first, the active tab), so a tab the user brings to the front does not redirect it; `activate_document { document_id }` makes a tab the active one, which the user sees when the window is open.
2. **Query** — `get_page_tree`, `find_nodes`, `query_nodes`, `get_node`, `list_pages`, `get_current_page`.
3. **Inspect** — `get_jsx`, `diff_nodes`, `diff_pixels`, `describe`, `export_image`, `export_svg`, `export_pdf`.
4. **Modify** — `render`, `batch_update`, `update_node`, `set_fill`, `set_layout`, `create_shape`, `import_svg`, etc. To fill a layer with a photo, pass `set_image_fill` the file as `image_path` inside the MCP root rather than its Base64 as `image_data`, which a client can cut short. For a flowchart, write it as Mermaid and call `import_mermaid { mermaid }`: it lays out FigJam shapes, sections, and connectors without overlaps and returns each node's layer id, instead of placing shapes and connectors by hand. To start from or compare against a live site, call `import_web_page { url, width? }`: the running app reads the page, runs its scripts on desktop, and places it as layers in one frame that keeps its address; headless runs cannot. When layers you created overlap, call `arrange { ids }`: it spreads them apart and keeps each near where it was. `arrange` also packs screens (`mode: "pack"`) and lays shapes out along the connectors joining them (`mode: "flow"` for flows, `"tree"` for hierarchies, `"radial"` for mind maps, `"network"` for relationship maps).
   - **Pictures** — to paint on pixels: `edit_picture` (`info`, `new`, or `from_layers`), then `select_pixels`, `paint`, and `edit_pixels` on the picture layer, with coordinates in picture pixels. To cut something out, select it (`quick`, `wand`, or `polygon`; `refine` betters the edge) and call `layer_mask` with `add`: the mask hides the rest and can be changed or taken off later. For hair and fur, `cut_out` takes two closed lines you work out as points, one inside the object and one outside it. `layer_mask` with `clip` shows any layer only where the one below it is. Check the result with `read_pixels` before exporting an image. A tool refuses while a person is painting in that picture; try again after their stroke. Selections aren't saved in the file, so separate headless runs don't share them.
   - **Drawing** — comic and game art as editable layers: `draw_ink`, `shade_shape`, `pattern_fill`, `draw_inside`, `outline_group`, `mirror_layers`, `perspective_blocks`, `warp_layers`, `map_colors`, and `trace_picture`. Draw the plain shapes first, then ink and shade them with one light (`from`), and look at an `export_image`.
   - **Cards from a table** — `fill_template { id, csv_path }` (or `csv`, or `rows`) makes one card per row from a layer or component with `{column}` in its texts and layer names; `replace_id` refills the frame of an earlier call.
5. **Save/export** — `save_document`, `export_image`, `export_svg`, `export_pdf`, `export_code`, or CLI `export`. When a save answers with `left_out`, the file is saved without the damaged values it lists: tell the user which layers they were on.
6. **Close** — `close_document { document_id, unsaved }` closes a document tab after the workflow. With unsaved changes it fails unless `unsaved` is `"save"` or `"discard"`; automation never prompts in the app.

Use `undo` / `redo { document_id }` to step back your own changes. They refuse when the newest step was made by the user in the editor; never work around that. `get_settings` and `update_settings { settings }` read and change editor preferences such as theme, language, and snapping; they never expose credentials, models, or tool access.

## Working rules

- Start with `info` or `get_page_tree`, then narrow with `tree --depth 2` or `query_nodes` (XPath) rather than reading a whole large document.
- Build layers with `render` from JSX strings, and read any node back with `get_jsx` in the same format. Long JSX comes back outlined: deep layers are written with `keepChildren` and a comment naming their ID to read next, and rendering the outline with `replace_id` on that node keeps those layers' children.
- For Roblox: `import_roblox_screen` opens a game's screen (from a file, or from what `export_roblox_script` with `kind: "read_screen"` gives in Studio), `export_roblox_changes` writes only the changed look back, `set_roblox_options` chooses how layers are written, and `preview_roblox_screen` checks devices before `export_file` with `format: "roblox"`. `export_roblox_script` gives Luau to run in the Studio you choose; compare a screen shot from there with `diff_pixels` and `picture_path`.
- Check your work by looking at it: `export_image` of the affected nodes (`--node` in the CLI), and `diff_pixels` to confirm an edit changed only the intended region. `diff_nodes` compares two nodes as a patch of JSX attributes; `preview_patch` previews one and `apply_patch` applies it only if the nodes still match.
- `export_svg` lists the effects SVG cannot draw, such as glass, in `warnings`; the SVG leaves them out.
- `lint` lists findings with their `fix` and `suggestions`; `lint_fix` applies the safe fixes, and the first suggestion of each finding with `suggestions: true`.
- The running editor shows each MCP session as an agent at the layers its tools touch, and follows it when the user has Follow agents on. When you were given a name to work under, pass it as `agent_name` with every call: calls with one name show as one agent under that name, so agents sharing a session stay apart. Leave the user's selection and view alone (`zoom_to_fit`, `set_viewport`) unless they ask to be shown something.
- Before turning a design into frontend code, call `get_codegen_prompt` for the connected version's guidelines. `export_code` generates layers as Vue or React components or HTML, as the Code panel does; start from its files rather than writing components from `get_jsx`.
- Write design documentation as a spec with `create_spec`: Markdown on the canvas, one layer per block, with `::instance{component="Button" variant="Primary"}` blocks that render real instances. Read it with `get_spec`, then change part of it with `edit_spec`'s `old_string`/`new_string`.
- Make a design clickable over MCP: `set_interactions` links a layer to a top-level frame (`{ "actions": [{ "do": "NAVIGATE", "target": "<frame ID>" }] }`, on a click by default), and the first link starts a flow. `set_prototype_frames` sets flows, scrolling, and overlays; `get_prototype` reads it all back, with the screens each flow reaches.
- Give a prototype state with variables: in `set_interactions`, `{ "do": "SET_VARIABLE", "variable": "count", "formula": "{count} + 1" }` sets a variable to a `value` or `formula`, `{ "do": "SET_VARIABLE_MODE", "collection": "Theme", "mode": "Dark" }` changes the page's mode, and `{ "do": "CONDITIONAL", "blocks": [{ "if": "{count} >= 3", "actions": [...] }, { "actions": [...] }] }` plays the first block whose condition is true, or a last one without `if` as the else. They change the playing prototype only, never the document.
- What a person does in the panels and menus has tools of its own while the document is open in the app: `align_nodes`, `transform_nodes`, `wrap_nodes`, and `set_properties` for layers; `edit_page`; `edit_instance`, `edit_component_property`, and `edit_variants` for components; `edit_variable`, `edit_collection`, and `edit_mode` for variables; `organize_styles`; `find_replace_text`; and `adjust_path` and `place_text_on_path`. Headless runs do not have them.
- Show or play something only when asked: `present` plays a prototype or deck in the app’s window, which must be showing first. `version_history` saves a named version, which is worth doing before a large change; `export_file` writes PowerPoint, Lottie, draw.io, and Markdown.
- Sharing is the user’s to do. `board` reports who is on a live board and opens the Share panel (in a showing window); no tool starts sharing, gives the link, or lets a guest in, so ask the user to.
- A deck (`.deck`) is slides in sections. Over MCP, `get_deck` outlines it, `create_slides` and `move_slides` build its order, `set_slides` sets notes, skipping, and transitions, and `set_animations` makes layers steps of a slide's build; a slide's ID is the parent for what you draw on it. A duration or easing takes a value or a variable by name, as `{ "duration": { "variable": "Motion/Slow" } }`.
- Use `openpencil tool call` for MCP tools without a dedicated CLI command, `eval` for Figma Plugin API operations no tool covers, and `--json` when piping CLI output to scripts.
- In app mode, `eval` and MCP changes show live in the editor, when its window is open.
