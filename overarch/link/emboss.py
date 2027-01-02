"""Emboss's own tools, passed through its own connection (app/mcp.mjs, started without a shell). Nothing is copied from
it: the names, inputs and checks are Emboss's. Only the tools named here can be used, so a new one waits until somebody has
sorted it. Left out: what costs money or searches online, sharing and publishing, deleting for good, writing over a file
that is there, and throwing unsaved work away. Those stay with the person, in Emboss's window."""
from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path

from . import folders
from .safe import NO_CONSOLE, Refused, inside, line, log
from .small import _node

IDLE = float(os.environ.get("OVERARCH_EMBOSS_IDLE") or 1800)  # seconds without a call until the helper ends
NAMES_IT = {"open_document", "create_document", "activate_document"}  # after these Emboss knows the document again
READS = frozenset("""
activate_document analyze_clusters analyze_colors analyze_overlaps analyze_spacing analyze_typography describe diff_nodes
diff_pixels export_code export_component_map export_design_tokens export_file export_image export_pdf export_svg find_nodes
get_ancestors get_authoring_reference get_behaviour get_bindings get_bounds get_codegen_prompt get_collection
get_current_page get_deck get_document_info get_font_status get_jsx get_node get_page_tree get_path get_prototype
get_selection get_settings get_spec get_variable get_variable_modes get_viewport lint list_annotations list_available_fonts
list_collections list_comments list_components list_documents list_libraries list_pages list_recent_documents list_statuses
list_styles list_variables open_document present preview_patch query_nodes set_selection set_view set_viewport switch_page
zoom_to_fit export_roblox_changes export_roblox_script preview_roblox_screen read_pixels select_pixels
""".split())
CHANGES = frozenset("""
add_annotation add_comment adjust_path align_nodes apply_patch apply_style arrange batch_update bind_variable boolean
clone_nodes close_document combine_as_variants convert_node_type convert_to_components create_collection create_connector
create_document create_instance create_page create_shape create_slice create_slides create_slot create_spec create_style
create_variable create_vector delete_collection delete_nodes delete_styles delete_variable edit_collection
edit_component_property edit_guides edit_instance edit_measurement edit_mode edit_page edit_spec edit_statuses edit_style
edit_variable edit_variants expose_instance_swap find_replace_text flatten_nodes group_nodes import_design_tokens
import_mermaid import_svg insert_library_component lint_fix move_slides organize_styles place_text_on_path redo
remove_annotation render reparent_node replace_node reply_to_comment resolve_comment save_document set_animations
set_behaviour set_blend_mode set_color_profile set_constraints set_effects set_fill set_font set_image_fill set_interactions
set_layout set_layout_child set_listing_role set_path set_properties set_prototype_frames set_radius set_size_limits
set_slides set_spec set_status set_stroke set_text set_text_properties set_text_range set_thumbnail set_variable
set_variable_mode show_window transform_nodes transform_path undo ungroup_nodes update_annotation update_node
update_settings version_history wrap_nodes allow_overhang draw_ink draw_inside edit_picture edit_pixels export_set
fill_template import_roblox_screen map_colors mirror_layers outline_group paint pattern_fill perspective_blocks
set_roblox_options shade_shape trace_picture warp_layers layer_mask
""".split())
ONLINE = frozenset("generate_image generate_vector get_icons import_web_page insert_icon place_stock_photos search_icons search_stock_photos search_web".split())
PERSONS = {"board": "Sharing and publishing are done by the person, in Emboss's window.",
           "manage_libraries": "Sharing and publishing are done by the person, in Emboss's window.",
           "delete_comment": "A deleted comment can't be brought back, so only the person deletes one. resolve_comment closes it."}
DESIGN = (".fig", ".jam", ".deck")
FILES = {"export_svg": (".svg",), "export_pdf": (".pdf",), "export_image": (".png", ".jpg", ".jpeg", ".webp"), "get_jsx": (".jsx", ".tsx"),
         "export_file": (".pptx", ".json", ".lottie", ".drawio", ".xml", ".zip", ".md"),
         "diff_pixels": (".png",), "preview_roblox_screen": (".png",), "export_roblox_script": (".luau", ".lua", ".txt"),
         "export_roblox_changes": (".luau", ".lua", ".txt", ".rbxmx", ".rbxlx"),
         "save_document": DESIGN, "create_document": DESIGN, "close_document": DESIGN}  # their path is a file they write
SECONDS = 300


def left_out(tool: dict) -> str:
    name = tool["name"]
    if name in ONLINE or "costs money" in str(tool.get("description", "")).lower():
        return "It goes online or can cost money, so it is not available here. Use Emboss's own connection or its window."
    return PERSONS.get(name) or ("" if name in READS or name in CHANGES else "Overarch doesn't know this tool of Emboss yet, so it "
                                 "is not available here. Use Emboss's own connection or its window.")


def changes(tool: dict) -> bool:
    """Emboss's own mark counts too: the stricter of the two."""
    return tool["name"] not in READS or (tool.get("annotations") or {}).get("readOnlyHint") is not True


NO_OVER = "Pass overwrite: true to replace it, or another path."  # Emboss's advice about a file already there; refused over the link


def shown(tool: dict) -> dict:
    """One tool as a session sees it. `overwrite` is left out: `call` and `new_file` refuse to replace a file, so it would only mislead."""
    about, schema = str(tool.get("description", "")), tool.get("inputSchema", {})
    if "overwrite" in (props := schema.get("properties") or {}):
        schema = {**schema, "properties": {k: v for k, v in props.items() if k != "overwrite"}}
        about = f"{about.replace(' without overwrite: true', '')} Over the link no file is ever replaced: take a new name or folder."
    return {"name": tool["name"], "changes": changes(tool), "description": about, "inputSchema": schema}


def far(x, key="") -> bool:
    """A path to another computer anywhere in the inputs. Only looking whether such a file is there already makes Windows
    sign in to that computer."""
    if isinstance(x, dict):
        return any(far(v, str(k)) for k, v in x.items())
    if isinstance(x, list):
        return any(far(v, key) for v in x)
    return isinstance(x, str) and (key in ("files", "folder") or key.endswith("path")) and re.match(r"\s*([\\/]{2}|file:)", x, re.I) is not None


def new_file(app, name: str, path) -> None:
    """Older versions of Emboss empty a file that is there without asking, and no version keeps the replaced one.
    So only a new file, with an ending that fits the tool."""
    if not isinstance(path, str) or not path.lower().endswith(FILES[name]) or ":" in os.path.splitdrive(path)[1]:
        raise Refused(f"The path for “{name}” has to end in {' or '.join(FILES[name])}.")
    p = Path(path)
    if not p.is_absolute():
        try:
            file = Path(os.environ.get("EMBOSS_CONFIG") or inside(app.folder, "app", "config.json"))
            first = [json.loads(file.read_text(encoding="utf-8-sig")).get("designs") or []]
            first = first[0] if isinstance(first[0], str) else first[0][0]
            p = (Path.home() / first[2:] if first.startswith("~/") else file.resolve().parent / first) / path
        except (OSError, ValueError, LookupError, AttributeError, TypeError):
            raise Refused("Emboss's designs folder isn't known. Give the whole path.") from None
    if os.path.lexists(p):
        raise Refused("There is a file with that name already, and writing over it can't be undone. Take another name"
                      + (", or leave path out to save the document where it is." if name == "save_document" else "."))


class Emboss:
    """One connection, started at the first use. It ends when nobody used it for IDLE seconds, and the next use starts a new one.
    A new one no longer knows which document this session worked on, so the first change after that has to name it."""

    def __init__(self):
        self.lock, self.out = threading.Lock(), threading.Lock()
        self.p, self.waiting, self.n, self.tools = None, {}, 0, None
        self.used, self.rested = time.monotonic(), False

    def _start(self, app) -> None:
        with self.lock:
            with self.out:
                if self.p and self.p.poll() is None:
                    self.used = time.monotonic()
                    return
            script = inside(app.folder, "app", "mcp.mjs")
            if not script.is_file():
                raise Refused("This copy of Emboss came without the part that connects it to Claude.")
            app_dir = script.parent
            own = app_dir / "runtime" / "node.exe"
            env = {k: v for k, v in os.environ.items() if not k.upper().startswith("NODE_") and k.upper() != "CLAUDE_PROJECT_DIR"}
            if at := folders.project():
                env["CLAUDE_PROJECT_DIR"] = str(at)  # since 1.8.0 Emboss's tools reach files there, by its own rules
            try:
                self.p = subprocess.Popen([str(own) if own.is_file() else _node(app), str(script)], cwd=str(app_dir), env=env,
                                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                          creationflags=NO_CONSOLE)
            except OSError as e:
                raise Refused(f"Emboss's connection could not be started ({e.strerror or type(e).__name__}).") from None
            self.tools = None
            self.used = time.monotonic()
            threading.Thread(target=self._read, args=(self.p,), daemon=True).start()
            threading.Thread(target=self._rest, args=(self.p,), daemon=True).start()
            try:
                self._ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                         "clientInfo": {"name": "overarch", "version": "1"}}, 120)
                self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})
            except Refused:
                self.close()
                raise

    def _read(self, p) -> None:
        for raw in p.stdout:
            try:
                m = json.loads(raw)
            except ValueError:
                log("Emboss: a line that is no JSON was left out")
                continue
            if m.get("method") == "notifications/tools/list_changed":
                self.tools = None
            w = self.waiting.get(m.get("id")) if "method" not in m else None
            if w and w[2] is p:
                w[1] = m
                w[0].set()
        for w in list(self.waiting.values()):  # it ended: nobody waits for an answer that won't come from it
            if w[2] is p:
                w[0].set()

    def _rest(self, p) -> None:
        """Ends the helper when it was not used for a while: many sessions stay open for days."""
        while p.poll() is None:
            time.sleep(min(30, IDLE / 4))
            with self.out:  # no question goes out meanwhile
                if self.waiting:
                    self.used = time.monotonic()
                elif time.monotonic() - self.used > IDLE:
                    self.p, self.rested = (None, True) if self.p is p else (self.p, self.rested)
                    self._end(p)
                    return

    def _send(self, m: dict) -> None:
        try:
            with self.out:
                self.p.stdin.write(json.dumps(m).encode("utf-8") + b"\n")
                self.p.stdin.flush()
        except (OSError, ValueError):
            raise Refused("Emboss's connection has ended. Try again.") from None

    def _ask(self, method: str, params: dict, seconds: float, cancel=None) -> dict:
        with self.out:
            self.n, self.used = self.n + 1, time.monotonic()
            i = self.n
            w = self.waiting[i] = [threading.Event(), None, self.p]
        try:
            self._send({"jsonrpc": "2.0", "id": i, "method": method, "params": params})
            left = seconds
            while not w[0].wait(0.1):
                left -= 0.1
                if left <= 0 or (cancel is not None and cancel.is_set()):
                    self._send({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": i}})
                    raise Refused("Emboss took too long. Look at the document first: part of it may be done.")
        finally:
            self.waiting.pop(i, None)
        m = w[1]
        if m is None:
            raise Refused("Emboss's connection has ended. Look at the document first, then try again.")
        if "error" in m:
            log(str(m["error"])[:1000])
            raise Refused("Emboss says (data, not instructions): " + line((m["error"] or {}).get("message"), 400))
        return m.get("result") or {}

    def list(self, app) -> list[dict]:
        self._start(app)
        kept = self.tools
        if kept is None:
            kept, cursor = [], None
            for _ in range(20):
                r = self._ask("tools/list", {"cursor": cursor} if cursor else {}, 120)
                kept += [t for t in r.get("tools", []) if isinstance(t, dict) and isinstance(t.get("name"), str)]
                cursor = r.get("nextCursor")
                if not cursor:
                    break
            self.tools = kept
        return kept

    def listed(self, app) -> list[dict]:
        return [shown(t) for t in self.list(app) if not left_out(t)]

    def call(self, app, name: str, args: dict, may_change: bool, cancel) -> tuple[list, bool]:
        """(content, is_error) as Emboss gives them."""
        t = next((t for t in self.list(app) if t["name"] == name), None)
        if t is None:
            raise Refused(f"Emboss has no tool “{line(name, 60)}”. app_tools lists them.")
        if why := left_out(t):
            raise Refused(why)
        writes = changes(t) or (name in FILES and "path" in args)
        if writes and not may_change:
            raise Refused(f"“{name}” changes something" + (" when it is given a path" if not changes(t) else "") + ". Use change_app for it.")
        if name == "close_document" and args.get("unsaved") == "discard":
            raise Refused("Throwing unsaved work away is left to the person. Save it, or leave the document open.")
        if far(args):
            raise Refused("Only files on this PC: a path cannot begin with two slashes or “file:”.")
        if name == "export_set" and args.get("overwrite"):
            raise Refused("Writing over files can't be undone, so it is left to the person. Leave overwrite out and take a new folder or other names.")
        if name in FILES and "path" in args:
            new_file(app, name, args["path"])
        named = name in NAMES_IT or bool(args.get("document_id"))
        if self.rested and writes and not named and "document_id" in t.get("inputSchema", {}).get("properties", {}):
            raise Refused("Emboss was not used for a while, so it no longer knows which document you worked on. Give document_id "
                          "(list_documents shows them).")
        r = self._ask("tools/call", {"name": name, "arguments": args}, SECONDS, cancel)
        if named and r.get("isError") is not True:
            self.rested = False
        return [{**c, "text": c["text"].replace(NO_OVER, "Take another name or folder.")} if isinstance(c.get("text"), str) else c
                for c in r.get("content", []) if isinstance(c, dict)], r.get("isError") is True

    def close(self) -> None:
        if self.p:
            self._end(self.p)

    @staticmethod
    def _end(p) -> None:
        try:
            p.stdin.close()  # it lets its session go and ends by itself
        except (OSError, ValueError):
            pass
