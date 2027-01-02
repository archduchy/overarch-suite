"""Emboss's tools through its own connection, against a stand-in for its server on free ports, in a throwaway folder."""
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from bench import LINK, SKIP, World, put

sys.path.insert(0, str(LINK.parent))
from link import emboss  # noqa: E402

REAL = json.loads((Path(__file__).parent / "emboss_tools.json").read_text(encoding="utf-8"))  # Emboss 1.9.0: name -> its own mark "only reads"
OUT = {"generate_image", "generate_vector", "search_web", "import_web_page", "search_stock_photos", "place_stock_photos", "search_icons",
       "get_icons", "insert_icon", "board", "manage_libraries", "delete_comment"}
APP = Path(r"D:\claude\design app\app")
NODE = shutil.which("node")
R, W = "{ annotations: { readOnlyHint: true } }", "{ annotations: { readOnlyHint: false, destructiveHint: true } }"
LIST = """[
 { name: 'list_documents', description: 'Lists the open documents. More.', inputSchema: { type: 'object' }, ...%(R)s },
 { name: 'export_file', description: 'Exports.', inputSchema: { type: 'object' }, ...%(R)s },
 { name: 'open_document', description: 'Opens.', inputSchema: { type: 'object' }, ...%(R)s },
 { name: 'set_text', description: 'Sets a text.', inputSchema: { type: 'object', properties: { document_id: { type: 'string' } } }, ...%(W)s },
 { name: 'close_document', description: 'Closes.', inputSchema: { type: 'object' }, ...%(W)s },
 { name: 'unmarked', description: 'No hints.', inputSchema: { type: 'object' } },
 { name: 'new_thing', description: 'Each one costs money.', inputSchema: { type: 'object' }, ...%(R)s },
 { name: 'board', description: 'Shares.', inputSchema: { type: 'object' }, ...%(R)s },
 { name: 'search_web', description: 'Looks online.', inputSchema: { type: 'object' }, ...%(R)s },
 ...%(MORE)s
]""" % {"R": R, "W": W, "MORE": json.dumps([{"name": n, "description": "Long. " + "x" * 400, "inputSchema": {"type": "object"},
                                              "annotations": {"readOnlyHint": r}} for n, r in REAL.items()
                                             if n not in ("list_documents", "export_file", "open_document", "set_text", "close_document", "board", "search_web")])}


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class EmbossTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        w = cls.w = World()
        e = w.app("emboss")
        for part in ("lib", "mcp.mjs", "version.json", "package.json"):
            src = APP / part
            if src.is_dir():
                shutil.copytree(src, e / "app" / part, ignore=SKIP)
            elif src.is_file():
                (e / "app").mkdir(exist_ok=True)
                shutil.copy(src, e / "app" / part)
        fake = re.search(r"`\n(.*)`", (APP / "test/fake-mcp.mjs").read_text(encoding="utf-8"), re.S)[1]
        fake = fake.replace("[{ name: 'one' }, { name: 'two' }]", LIST).replace(
            "text: params?.name ?? ''", "text: JSON.stringify(params)").replace("?? 'no_app'", "?? 'ok'")
        assert "list_documents" in fake and "JSON.stringify(params)" in fake
        data = w.root / "emboss-data"
        # The editor's page as Emboss's own tests stand it in: it asks for the place and says when it is ready. Emboss starts it for the first call.
        page = re.search(r"const PAGE = `(.*?)`", (APP / "test/hidden.test.mjs").read_text(encoding="utf-8"), re.S)[1]
        assert "'claim'" in page and "'settled'" in page and "${" not in page
        put(data / "builds/one/web/index.html", page)
        put(data / "builds/one/mcp/server.mjs", fake)
        put(data / "builds/current.json", {"id": "one"})
        put(w.root / "emboss-config.json", {"repo": ".", "appPort": port(), "mcpPort": port(), "designs": ["designs"]})
        cls.logo = put(w.root / "designs/logo.fig", "a design")
        put(w.root / "designs/old.svg", "a picture")
        cls.env = {"EMBOSS_CONFIG": str(w.root / "emboss-config.json"), "EMBOSS_DATA": str(data)}
        cls.c = w.client(cls.env)
        cls.c.hello()

    @classmethod
    def tearDownClass(cls):
        import os
        cls.c.end()
        subprocess.run([NODE, str(cls.w.root / "emboss/app/lib/open.mjs"), "--stop"], env={**os.environ, **cls.env}, capture_output=True, timeout=60)
        cls.w.clean()

    def run_(self, want, how, tool, **args):
        bad, t = self.c.tool(how, app="emboss", tool=tool, arguments=args)
        self.assertEqual(bad, want, t)
        return t

    def test_list(self):
        bad, t = self.c.tool("app_tools", app="emboss")
        self.assertFalse(bad, t)
        self.assertLess(len(t), 40_000)
        self.assertIn("list_documents (read_app): Lists the open documents", t)
        for gone in (*OUT, "new_thing", "unmarked"):
            self.assertNotIn(f"- {gone} ", t)
        bad, t = self.c.tool("app_tools", app="emboss", find="set_text")
        self.assertEqual(json.loads(t)["name"], "set_text")

    def test_a_damaged_line_is_said_and_the_next_one_counts(self):
        c = next(x() for x in vars(emboss).values() if isinstance(x, type) and hasattr(x, "_read"))
        p, new = SimpleNamespace(stdout=[b"secret words\n", b'{"id": 1, "result": {}}\n', b'{"id": 2, "result": {}}\n']), SimpleNamespace()
        c.p, w, other = new, [threading.Event(), None, p], [threading.Event(), None, new]
        c.waiting.update({1: w, 2: other})
        with mock.patch.object(emboss, "log") as log:
            c._read(p)
        self.assertEqual(w[1], {"id": 1, "result": {}})
        self.assertFalse(other[0].is_set())  # the end of the old helper ends no question to the new one
        c.waiting[3] = late = [threading.Event(), None, p]
        c._read(SimpleNamespace(stdout=[]))
        self.assertFalse(late[0].is_set())
        p.stdout = []
        c._read(p)
        self.assertTrue(late[0].is_set())    # and nobody waits for an old one that is gone
        self.assertEqual([x[0][0] for x in log.call_args_list], ["Emboss: a line that is no JSON was left out"])

    def test_every_real_tool_is_sorted(self):
        tools = [{"name": n, "annotations": {"readOnlyHint": r}} for n, r in REAL.items()]
        self.assertEqual(len(tools), 199)
        self.assertEqual({t["name"] for t in tools if emboss.left_out(t)}, OUT)
        self.assertEqual({t["name"] for t in tools if t["name"] not in OUT and emboss.changes(t)}, {n for n, r in REAL.items() if not r} - OUT)
        self.assertTrue(emboss.left_out({"name": "a_tool_of_tomorrow", "annotations": {"readOnlyHint": True}}))
        self.assertTrue(emboss.changes({"name": "describe", "annotations": {"readOnlyHint": False}}))  # Emboss turned it into a changing one

    def test_what_the_link_refuses_is_not_offered(self):
        t = {"name": "export_set", "description": "Many files. Never replaces a file without overwrite: true.", "annotations": {},
             "inputSchema": {"type": "object", "properties": {"folder": {"type": "string"}, "overwrite": {"type": "boolean"}}}}
        shown = emboss.shown(t)
        self.assertEqual(list(shown["inputSchema"]["properties"]), ["folder"])
        self.assertIn("Over the link no file is ever replaced", shown["description"])
        self.assertNotIn("overwrite: true", shown["description"])
        self.assertIn("overwrite", t["inputSchema"]["properties"])   # Emboss's own list stays whole
        other = {"name": "paint", "description": "Paints.", "annotations": {}, "inputSchema": {"type": "object"}}
        self.assertEqual((emboss.shown(other)["description"], emboss.shown(other)["inputSchema"]), ("Paints.", {"type": "object"}))

    def test_an_answer_gives_no_advice_the_link_refuses(self):
        e = emboss.Emboss.__new__(emboss.Emboss)
        e.rested = False
        said = {"content": [{"type": "text", "text": "a.png is there already. Pass overwrite: true to replace it, or another path."}, {"type": "image", "data": "x"}], "isError": True}
        with mock.patch.object(e, "list", lambda app: [{"name": "export_set", "annotations": {}, "inputSchema": {}}]), mock.patch.object(e, "_ask", lambda *a: said):
            self.assertEqual(e.call(SimpleNamespace(folder=self.w.root / "emboss"), "export_set", {"folder": "icons"}, True, None),
                             ([{"type": "text", "text": "a.png is there already. Take another name or folder."}, {"type": "image", "data": "x"}], True))

    def test_no_file_is_written_over(self):
        designs = self.w.root / "designs"
        for tool, path in (("export_svg", "logo.fig"), ("export_svg", str(designs / "logo.fig")), ("export_svg", "old.svg"), ("export_svg", "OLD.SVG"),
                           ("export_svg", "x/../old.svg"), ("export_svg", "logo.fig:x.svg"), ("export_file", "a.fig"), ("get_jsx", "a.svg"),
                           ("save_document", "logo.fig"), ("create_document", str(designs / "logo.fig")), ("export_pdf", 5),
                           ("preview_roblox_screen", "old.svg"), ("export_roblox_script", "a.rbxmx"), ("diff_pixels", "logo.fig")):
            with self.subTest(tool=tool, path=path):
                self.assertRegex(self.run_(True, "change_app", tool, path=path), "with that name already|has to end in")
        self.assertIn("Leave overwrite out", self.run_(True, "change_app", "export_set", folder="icons", overwrite=True))
        self.assertIn('{"folder":"icons"}', self.run_(False, "change_app", "export_set", folder="icons"))
        with mock.patch.dict(os.environ, self.env):
            for tool, path in (("export_svg", "new.svg"), ("create_document", str(designs / "new.fig")), ("export_image", "sub/a.PNG")):
                emboss.new_file(SimpleNamespace(folder=self.w.root / "emboss"), tool, path)

    def test_a_path_to_another_computer_is_refused_before_anything_looks_at_it(self):
        there = "\\\\server\\share\\x"
        with mock.patch.object(emboss.os.path, "lexists", side_effect=AssertionError("it looked")), \
                mock.patch.object(emboss.Emboss, "_ask", side_effect=AssertionError("it asked Emboss")):
            for name, args in (("export_image", {"path": there + ".png"}), ("export_svg", {"path": "//server/share/x.svg"}),
                               ("open_document", {"path": there + ".fig"}), ("save_document", {"path": " \\\\?\\UNC\\server\\x.fig"}),
                               ("set_image_fill", {"image_path": "file://server/share/x.png"}),
                               ("export_set", {"folder": there}), ("fill_template", {"csv_path": there + ".csv"}),
                               ("import_design_tokens", {"files": ["a.json", there + ".json"]})):
                with self.subTest(name), mock.patch.object(emboss.Emboss, "list", lambda s, app, n=name: [{"name": n}]):
                    with self.assertRaisesRegex(emboss.Refused, "Only files on this PC"):
                        emboss.Emboss().call(None, name, args, True, None)
        self.assertFalse(emboss.far({"path": "M0 0L10 10Z", "text": "//no path", "files": ["C:/a.json"]}))

    def test_emboss_is_told_the_folder_the_session_works_in(self):
        """Its own rules decide what may be read and written there; without a folder nothing of another session is passed on."""
        folder = self.w.root / "told"
        put(folder / "app/mcp.mjs", "// stands in")
        for at in (self.w.root / "game", None):
            with self.subTest(at), mock.patch.dict(os.environ, {"CLAUDE_PROJECT_DIR": "C:\\somebody"}), \
                    mock.patch.object(emboss.folders, "project", return_value=at), mock.patch.object(emboss, "_node", return_value=NODE), \
                    mock.patch.object(emboss.subprocess, "Popen", side_effect=OSError(2, "no")) as started:
                with self.assertRaises(emboss.Refused):
                    emboss.Emboss()._start(SimpleNamespace(folder=folder))
                self.assertEqual(started.call_args.kwargs["env"].get("CLAUDE_PROJECT_DIR"), str(at) if at else None)

    def test_the_helper_ends_when_nobody_uses_it(self):
        app = SimpleNamespace(folder=self.w.root / "emboss")
        with mock.patch.dict(os.environ, self.env), mock.patch.object(emboss, "IDLE", 2.0), \
                mock.patch.object(emboss, "new_file", lambda *a: None):
            e = emboss.Emboss()
            self.addCleanup(e.close)
            e.call(app, "set_text", {}, True, None)  # the first call may leave the document to Emboss
            first = e.p
            for _ in range(5):  # in use: it stays
                time.sleep(0.8)
                e.call(app, "list_documents", {}, False, None)
            self.assertIs(e.p, first)
            self.assertIsNone(first.poll())
            self.assertEqual(first.wait(20), 0)  # it ended by itself, not by force
            self.assertIsNone(e.p)
            with self.assertRaisesRegex(emboss.Refused, "Give document_id"):
                e.call(app, "set_text", {}, True, None)
            self.assertIsNot(e.p, first)
            e.call(app, "list_documents", {}, False, None)  # reading needs no name, and does not count as one
            with self.assertRaisesRegex(emboss.Refused, "Give document_id"):
                e.call(app, "set_text", {}, True, None)
            self.assertFalse(e.call(app, "set_text", {"document_id": "d1"}, True, None)[1])
            self.assertFalse(e.call(app, "set_text", {}, True, None)[1])  # known again

    def test_a_long_call_is_not_cut_off(self):
        e = emboss.Emboss()
        p = SimpleNamespace(poll=lambda: None if not ended else 0, stdin=SimpleNamespace(close=lambda: ended.append(1)))
        ended = []
        e.p, e.waiting[1] = p, [threading.Event(), None]
        with mock.patch.object(emboss, "IDLE", 0.4):
            t = threading.Thread(target=e._rest, args=(p,), daemon=True)
            t.start()
            time.sleep(1.5)
            self.assertEqual(ended, [])
            e.waiting.clear()
            t.join(5)
        self.assertEqual(ended, [1])

    def test_rights(self):
        self.assertIn("Use change_app", self.run_(True, "read_app", "set_text"))
        self.run_(True, "change_app", "unmarked")
        self.run_(True, "change_app", "delete_comment", id="1")
        self.run_(True, "read_app", "search_icons", query="x")
        self.assertIn("given a path", self.run_(True, "read_app", "export_file", path="x.svg").lower())
        self.run_(True, "change_app", "board", action="stop_sharing")
        self.run_(True, "change_app", "search_web", query="x")
        self.run_(True, "change_app", "new_thing")
        self.run_(True, "change_app", "nothing")
        self.assertIn("unsaved", self.run_(True, "change_app", "close_document", unsaved="discard"))


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=1))
