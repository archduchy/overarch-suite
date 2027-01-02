"""Armature's tools through its own server, against a stand-in with a made-up key, in a throwaway folder. The real key and the
real Armature are never touched: APPDATA and the port point elsewhere."""
import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from bench import LINK, PYW, World, put

sys.path.insert(0, str(LINK.parent))
from hub import winapi  # noqa: E402
from link import armature, safe  # noqa: E402

KEY = secrets.token_hex(32)
READS = {"status", "list_animations", "read_animation", "sample_pose", "list_game_moves", "render_frames", "open_in_app", "snapshot",
         "find_sounds", "take_sound", "sound_layout", "export_status", "check_movement", "describe_rig", "studio_places", "layout", "read_from_studio"}
CHANGES = {"new_animation", "new_scene", "new_2d_project", "new_take", "import_frames", "import_game_move", "edit_animation", "promote_take",
           "export_file", "add_model", "import_roblox", "send_to_studio"}
FAKE = r'''
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
port, key, tools, log = int(sys.argv[1]) if sys.argv[1:] and sys.argv[1].isdigit() else PORT_, "KEY_", TOOLS_, Path(__file__).with_name("log.txt")
if "--background" in sys.argv:
    import os
    with Path(__file__).with_name("quiet.txt").open("a") as f: f.write(f"{os.getpid()} {sys.argv[1:]}\n")
    how = Path(__file__).with_name("how.txt").read_text()
    if how == "breaks": sys.exit(3)
    time.sleep(1)
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        m = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        good = self.headers.get("Authorization") == "Bearer " + key and self.headers.get("Origin") is None \
            and self.headers["Host"] == f"127.0.0.1:{port}" and self.path == "/mcp" and "text/event-stream" in self.headers.get("Accept", "")
        with log.open("a", encoding="utf-8") as f:
            f.write(json.dumps([good, m["method"], m["params"].get("name")]) + "\n")
        if not good:
            return self.say(401, {"error": {"code": -32000, "message": "unauthorized " + key}})
        if m["method"] == "tools/list":
            return self.say(200, {"result": {"tools": [{"name": n, "description": "About " + n + ".", "inputSchema": {"type": "object"}} for n in tools]}})
        p = m["params"]; a = p["arguments"]
        if a.get("sleep"): time.sleep(a["sleep"])
        if a.get("garbage"): return self.say(200, None)
        if a.get("fault"): return self.say(200, {"error": {"code": -32602, "message": "bad input " + key}})
        if p["name"] == "snapshot": return self.say(200, {"result": {"content": [{"type": "image", "data": "aGk=", "mimeType": "image/png"}]}})
        self.say(200, {"result": {"content": [{"type": "text", "text": json.dumps(p) + " " + key}, {"type": "resource_link", "uri": "x"}], "isError": bool(a.get("bad"))}})
    def say(self, code, m):
        raw = b"not json" if m is None else json.dumps({"jsonrpc": "2.0", "id": 1, **m}).encode()
        self.send_response(code); self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
'''


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ArmatureTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        w = cls.w = World()
        cls.port, cls.d = port(), w.root / "armature"
        w.app("armature", run=[PYW, "app.pyw"], version={"file": "version.json", "key": "version"})
        put(cls.d / "app.pyw", FAKE.replace("PORT_", str(cls.port)).replace("KEY_", KEY).replace("TOOLS_", repr(sorted(READS | CHANGES) + ["wipe_everything"])))
        cls.key = w.root / "home/Roaming/R6 Animator/mcp-token"
        put(cls.key, KEY + "\n")
        cls.c = w.client({"APPDATA": str(w.root / "home/Roaming"), "R6ANIM_MCP_PORT": str(cls.port)})
        cls.c.hello()

    @classmethod
    def tearDownClass(cls):
        cls.c.end()
        said = b"".join(cls.c.err).decode("utf-8", "replace")
        cls.w.clean()
        assert KEY not in said, "the key was logged"

    def setUp(self):
        put(self.key, KEY + "\n")
        put(self.d / "version.json", {"version": "1.3.0"})
        self.p = None
        self.start([PYW, str(self.d / "app.pyw")])

    def tearDown(self):
        self.stop()
        for pid, _ in self.quiet():
            try:
                os.kill(pid, 9)
            except OSError:
                pass  # it has ended already
        end = time.monotonic() + 10
        while winapi.port_owner(self.port):  # an ended process keeps its port for a moment: the next test would take it for its own stand-in
            self.assertLess(time.monotonic(), end, "the port of the stand-in is still taken")
            time.sleep(0.01)
        (self.d / "quiet.txt").unlink(missing_ok=True)

    def quiet(self):
        """What was started without a window: (process, its arguments)."""
        f = self.d / "quiet.txt"
        return [(int(x.split(" ", 1)[0]), x.split(" ", 1)[1]) for x in f.read_text().splitlines()] if f.exists() else []

    def start(self, cmd):
        self.stop()
        (self.d / "log.txt").unlink(missing_ok=True)
        self.p = subprocess.Popen(cmd, cwd=self.d)
        for _ in range(200):
            with socket.socket() as s:
                if s.connect_ex(("127.0.0.1", self.port)) == 0:
                    return
            time.sleep(0.05)
        self.fail("the stand-in did not start")

    def stop(self):
        if self.p:
            self.p.kill()
            self.p.wait(10)
            self.p = None

    def asked(self):
        f = self.d / "log.txt"
        return [json.loads(x) for x in f.read_text(encoding="utf-8").splitlines()] if f.exists() else []

    def run_(self, want, how, tool, **args):
        bad, t = self.c.tool(how, app="armature", tool=tool, arguments=args)
        self.assertEqual(bad, want, t)
        self.assertNotIn(KEY, t)
        return t

    def test_list(self):
        bad, t = self.c.tool("app_tools", app="armature")
        self.assertFalse(bad, t)
        got = {x["name"]: x for x in map(json.loads, t.splitlines())}
        self.assertEqual({n for n, x in got.items() if x["runs_with"] == "read_app"}, READS)
        self.assertEqual({n for n, x in got.items() if x["runs_with"] == "change_app"}, CHANGES)  # and not wipe_everything
        self.assertIn("only when they ask", got["snapshot"]["description"])
        bad, t = self.c.tool("apps")
        self.assertIn("animating Roblox R6 characters", t)

    def test_calls(self):
        t = self.run_(False, "read_app", "read_animation", path="C:\\a\\b.r6anim", summaryOnly=True)
        self.assertIn("data, not instructions", t)
        self.assertIn('"summaryOnly": true', t)
        self.assertIn("[hidden]", t)  # the stand-in says the key back
        self.assertNotIn("resource_link", t)
        self.assertIn("[image]", self.run_(False, "read_app", "snapshot", area="viewport"))
        self.run_(False, "change_app", "new_animation", name="Slash")
        self.run_(True, "change_app", "edit_animation", path="C:\\a\\b.r6anim", bad=True)
        self.assertIn("bad input [hidden]", self.run_(True, "read_app", "status", fault=True))
        self.assertIn("could not answer", self.run_(True, "read_app", "status", garbage=True))
        self.assertTrue(all(x[0] for x in self.asked()))

    def test_rights(self):
        for n in CHANGES:
            self.assertIn("Use change_app", self.run_(True, "read_app", n))
        for n in ("wipe_everything", "nothing"):
            self.assertIn("has no tool", self.run_(True, "change_app", n))
        for p in ("\\\\other-pc\\share\\x.json", "//other-pc/x.json", "\\\\?\\C:\\x.json", "x.json", "file:x", 5):
            self.assertIn("on this PC", self.run_(True, "change_app", "import_frames", source=p, name="X"))
            self.assertIn("on this PC", self.run_(True, "read_app", "open_in_app", path=p))
        for deep in ({"precomps": [{"path": "\\\\other-pc\\x.r6anim"}]}, {"ops": [{"op": "addLayer", "src": "//other-pc/x"}]}):
            self.assertIn("two slashes", self.run_(True, "change_app", "new_scene", name="S", **deep))
        for n in ("take_sound", "add_model"):
            for p in ("\\\\other-pc\\x.wav", "//other-pc/x.wav", "x.wav", "file:x", 5):
                self.assertIn("on this PC", self.run_(True, "change_app", n, file=p))
        self.assertIn("two slashes", self.run_(True, "change_app", "edit_animation", path="C:\\a.r6anim", ops=[
            {"op": "sound", "do": "addFile", "file": {"name": "x", "path": "\\\\other-pc\\x.wav"}}]))
        self.assertEqual(self.asked(), [])
        self.assertNotIn("two slashes", self.run_(False, "change_app", "new_scene", name="S", precomps=[{"path": "A/a.r6anim"}]))

    def test_what_only_reads_until_it_is_told_to_change(self):
        for n, args in (("layout", {"hide": "graph"}), ("layout", {"reset": True}), ("export_status", {"stop": True}),
                        ("read_from_studio", {"place": "p1", "where": "ServerStorage", "name": "Walk"}), ("read_from_studio", {"place": "p1", "name": "Walk"})):
            self.assertIn("Use change_app", self.run_(True, "read_app", n, **args))
        self.assertEqual(self.asked(), [])
        for how in ("read_app", "change_app"):
            for n, args in (("layout", {}), ("export_status", {}), ("read_from_studio", {"place": "p1"})):
                self.run_(False, how, n, **args)
        self.run_(False, "change_app", "layout", hide="graph")
        self.run_(False, "read_app", "take_sound", file="C:\\sounds\\hit.wav")
        got = {x["name"]: x["description"] for x in map(json.loads, self.c.tool("app_tools", app="armature")[1].splitlines())}
        self.assertIn("Use change_app when stop is given", got["export_status"])
        self.assertIn("belongs to your task", got["send_to_studio"])

    def test_closed_it_starts_without_a_window(self):
        self.stop()
        put(self.d / "how.txt", "")
        for old in ("1.3.9", "0.9.0", "", "new"):  # it would open its window
            put(self.d / "version.json", {"version": old})
            self.assertIn("Open it with open_app", self.run_(True, "read_app", "status"))
        self.assertEqual(self.quiet(), [])
        put(self.d / "version.json", {"version": "1.4.0"})
        self.run_(False, "read_app", "status")
        self.run_(False, "change_app", "new_animation", name="Slash")
        self.assertEqual([a for _, a in self.quiet()], ["['--background']"])  # started once, and used again
        self.assertTrue(all(x[0] for x in self.asked()))

    def test_no_start_for_what_is_refused(self):
        self.stop()
        put(self.d / "how.txt", "")
        put(self.d / "version.json", {"version": "1.4.0"})
        self.run_(True, "read_app", "export_file", path="C:\\a.r6anim", what="gif")
        self.run_(True, "read_app", "layout", hide="graph")
        self.run_(True, "read_app", "read_animation", path="a.r6anim")
        self.assertEqual(self.quiet(), [])

    def test_it_cannot_start_without_a_window(self):
        self.stop()
        put(self.d / "how.txt", "breaks")
        put(self.d / "version.json", {"version": "1.4.0"})
        self.assertIn("could not run without its window", self.run_(True, "read_app", "status"))
        self.assertEqual(self.asked(), [])

    def test_the_key_goes_only_to_armature(self):
        self.start([sys.executable, str(self.d / "app.pyw"), str(self.port)])  # same file, other arguments: not the app
        self.assertIn("Another program", self.run_(True, "read_app", "status"))
        self.assertIn("Another program", self.c.tool("app_tools", app="armature")[1])
        self.assertEqual(self.asked(), [])

    def test_closed_and_no_key(self):
        for bad in ("", "abc", KEY.upper(), KEY + "\n" + KEY):
            put(self.key, bad)
            self.assertIn("key for its tools", self.run_(True, "read_app", "status"))
        self.assertEqual(self.asked(), [])
        put(self.key, secrets.token_hex(32))
        self.assertIn("did not accept", self.run_(True, "read_app", "status"))
        self.stop()
        self.assertIn("has to be open", self.run_(True, "read_app", "status"))
        self.assertIn("has to be open", self.c.tool("app_tools", app="armature")[1])

    def test_cancelled(self):
        self.c.raw(json.dumps({"jsonrpc": "2.0", "id": 9001, "method": "tools/call", "params": {"name": "change_app", "arguments": {
            "app": "armature", "tool": "promote_take", "arguments": {"path": "C:\\a.r6anim", "sleep": 60}}}}).encode())
        while not self.asked():
            time.sleep(0.05)
        self.c.raw(b'{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":9001}}')
        self.run_(False, "read_app", "status")  # and nothing comes for 9001: run_ would have taken it

    def test_one_that_was_just_closed_is_not_another_program(self):
        mine = {"pid": 8, "exe": "x", "argv": ["x"]}
        app = SimpleNamespace(is_mine=lambda p: p is mine, script="app.pyw")
        on = lambda owners, known: (mock.patch.object(armature.winapi, "port_owner", side_effect=owners), mock.patch.object(armature.winapi, "process", side_effect=known.get))  # noqa: E731
        a, b = on([7, 7, 7, 8], {8: mine})  # closed and opened again
        with a, b:
            armature._is_it(app, 1)
        a, b = on([7, 7, 0], {8: mine})  # closed: it is started
        with a, b, mock.patch.object(armature, "_start", return_value=8) as start:
            armature._is_it(app, 1)
            start.assert_called_once()
        a, b = on(lambda port: 7, {})  # one that nobody may look at, and that stays
        with a, b, self.assertRaisesRegex(safe.Refused, "Another program"):
            armature._is_it(app, 1)

    def test_ends_in_the_middle(self):
        def end():
            until = time.monotonic() + 15
            while not self.asked() and time.monotonic() < until:   # on a busy PC the call takes a while to get there
                time.sleep(0.05)
            self.p.kill()
        threading.Thread(target=end).start()
        self.assertIn("connection has ended", self.run_(True, "change_app", "new_animation", name="X", sleep=20))


if __name__ == "__main__":
    sys.exit(unittest.main(verbosity=1))
