"""Copies of places and places that should be the same, in a throwaway Overarch with made-up games. No Studio: the Luau runs under Lune with stand-ins (places_*.luau beside this file)."""
import hashlib
import json
import random
import subprocess
import sys
import threading
import unittest
import zlib
from pathlib import Path
from unittest import mock
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
import test_app_marquee as base  # noqa: E402
from link.apps import marquee_copies as C, marquee_match as M, marquee_same as E, marquee_views as V  # noqa: E402
from link.placekit import luau, reader  # noqa: E402
from link.rbxfile import zstd  # noqa: E402

base.TOOLS.update({t.name: t for m in (C, E, V, M) for t in m.TOOLS})
LUNE = max(Path.home().glob(".rokit/tool-storage/lune-org/lune/*/lune.exe"))
SELENE = max(Path.home().glob(".rokit/tool-storage/kampfkarren/selene/*/selene.exe"))
LOBBY, MAP = "100001", "100002"


def lune(script, *args) -> str:
    r = subprocess.run([str(LUNE), "run", str(HERE / script), *map(str, args)], capture_output=True, timeout=100, creationflags=0x08000000)
    if r.returncode:
        raise AssertionError(r.stderr.decode("utf-8", "replace")[-1500:])
    return r.stdout.decode("utf-8")


def place(scripts: dict, **settings) -> str:
    """An .rbxlx. scripts: {path: text, or (class, text, off)}; settings: Lighting's."""
    n = 0

    def item(cls, name, props, inside):
        nonlocal n
        n += 1
        return f'<Item class="{cls}" referent="R{n}"><Properties><string name="Name">{escape(name)}</string>{props}</Properties>{inside}</Item>'

    def level(rows):
        out, by = "", {}
        for way, v in rows:
            by.setdefault(way[0], []).append((way[1:], v))
        for name, some in by.items():
            here = [v for w, v in some if not w]
            inside = level([(w, v) for w, v in some if w])
            if not here:
                out += item("Folder", name, "", inside)
            for v in here:
                cls, text, off = v if isinstance(v, tuple) else ("ModuleScript", v, False)
                props = f'<ProtectedString name="Source">{escape(text)}</ProtectedString>' + ("" if cls == "ModuleScript" else f'<bool name="Disabled">{str(off).lower()}</bool>')
                out += item(cls, name, props, inside)
        return out
    tops = {"Workspace": [], "ReplicatedStorage": [], "ServerScriptService": []}
    for way, v in scripts.items():
        way = way.split("/")
        tops[way[0]].append((way[1:], v))
    light = "".join(f'<float name="{k}">{v}</float>' if isinstance(v, (int, float)) else f'<string name="{k}">{v}</string>' for k, v in settings.items())
    return '<roblox version="4">' + "".join(item(k, k, "", level(v)) for k, v in tops.items()) + item("Lighting", "Lighting", light, "") + "</roblox>"


ONE = {"ReplicatedStorage/Shared/Config": "return {\n\tspeed = 16,\n\tname = \"Übung\",\n}\n", "ReplicatedStorage/Shared/Old": "return 1\n",
       "ServerScriptService/Main": ("Script", "print('hello')\nlocal a = 1\n", False), "ReplicatedStorage/Same": "return 'same'\n"}
TWO = {"ReplicatedStorage/Shared/Config": "return {\n\tspeed = 20,\n\tname = \"Übung\",\n\tnew = true,\n}\n", "ReplicatedStorage/Shared/New": "return 2\n",
       "ServerScriptService/Main": ("Script", "print('hello')\nlocal a = 1\n", True), "ReplicatedStorage/Same": "return 'same'\n"}


class Kept(base.Base):
    def setUp(self):
        super().setUp()
        self.app.python = False

    def file(self, name, text) -> str:
        p = self.root / "work" / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text if isinstance(text, bytes) else text.encode("utf-8"))
        self.before = self.tree()
        return str(p)

    def keep(self, where, name, text, **a):
        return self.run_("copy_keep", place=where, file=self.file(name, text), who="ann", **a)

    def tearDown(self):
        now = self.tree()
        self.assertEqual({k: now.get(k) for k in self.before}, self.before)  # nothing that was there is changed or gone


class Copies(Kept):
    def test_keep_changes_search(self):
        r = self.keep(MAP, "a_v7.rbxlx", place(ONE, Brightness=2))
        self.assertEqual((r["data"]["scripts"], r["data"]["version"]), (4, 7))
        self.assertTrue(self.keep(MAP, "a_v7.rbxlx", place(ONE, Brightness=2))["data"]["again"])
        r = self.keep(MAP, "b.rbxlx", place(TWO, Brightness=3), version=9)
        self.assertIn("1 scripts changed, 1 new, 1 gone", r["text"])
        x = self.run_("copy_changes", place=MAP, since="7", copy="9")
        for s in ("changed  ReplicatedStorage/Shared/Config  +2 -1", "new      ReplicatedStorage/Shared/New", "gone     ReplicatedStorage/Shared/Old", "Lighting.Brightness  “2” -> “3”",
                  "ServerScriptService/Main  Script, on, Legacy -> Script, off, Legacy"):
            self.assertIn(s, x["text"])
        self.assertIn("+\tspeed = 20,", Path(x["data"]["file"]).read_text("utf-8"))
        self.no("copy_changes", "Which version", "is live is not known", place=MAP)
        self.assertIn("Config:2: speed = 20,", self.run_("copy_search", find="SPEED", place=MAP)["text"])
        both = self.run_("copy_search", find="speed", place=MAP, every=True)["text"]
        self.assertIn("speed = 16,   [#1]", both)
        self.assertIn("speed = 20,   [#2]", both)
        self.assertIn("nowhere", self.run_("copy_search", find="speed", place=MAP, case=True, script="*Main")["text"])
        self.no("copy_search", "pattern", find="(", regex=True)
        texts = self.run_("copies")["data"]["texts"]
        self.assertEqual(texts, 6)  # what both saves share is there once
        self.assertIn("not there", self.run_("copy_script", place=MAP, script="Old", copy="7", history=True)["text"])

    def test_live_is_the_default(self):
        self.keep(MAP, "new.rbxlx", place(TWO), version=9)
        self.keep(MAP, "old.rbxlx", place(ONE), version=7)  # the live save, kept later, is not the newest
        self.assertIn("#2", self.run_("copies", place=MAP)["text"].splitlines()[0])
        with base.mock.patch.object(C, "kept_versions", lambda g: {MAP: {"live": 7}}):
            r = self.run_("copy_changes", place=MAP)
            self.assertEqual((r["data"]["from"], r["data"]["to"]), (2, 1))
        with base.mock.patch.object(C, "kept_versions", lambda g: {MAP: {"live": 8}}):
            self.no("copy_changes", "Version 8 is live, and there is no copy of it", "version 9", place=MAP)

    def test_moved_and_part(self):
        self.keep(MAP, "a.rbxlx", place(ONE), version=1)
        moved = {**ONE, "ReplicatedStorage/Other/Old": ONE["ReplicatedStorage/Shared/Old"]}
        del moved["ReplicatedStorage/Shared/Old"]
        self.keep(MAP, "b.rbxlx", place(moved), version=2)
        self.assertIn("moved    ReplicatedStorage/Shared/Old -> ReplicatedStorage/Other/Old", self.run_("copy_changes", place=MAP, since="1")["text"])
        part = place(TWO)
        part = '<roblox version="4">' + part[part.index('<Item class="Folder"'):part.index('<Item class="ServerScriptService"')].rsplit("</Item>", 1)[0] + "</roblox>"
        r = self.keep(MAP, "shared.rbxmx", part, version=3, under="ReplicatedStorage")
        self.assertIn("only ReplicatedStorage/Same, ReplicatedStorage/Shared is compared", r["text"])
        x = self.run_("copy_changes", place=MAP, since="1", copy="3")
        self.assertEqual((x["data"]["gone"], x["data"]["changed"]), (1, 1))  # Main is not called gone

    def test_refusals(self):
        self.no("copy_search", "no copy of any place", find="x")
        self.no("copy_keep", "either", place=MAP, who="a")
        self.no("copy_keep", place=MAP, who="a", file=self.file("bad.rbxl", b"<roblox!not a file"))
        self.no("copy_keep", place=MAP, who="a", file=self.file("bad.rbxlx", "<roblox><Item"))
        self.keep(MAP, "a.rbxlx", place(ONE), version=1)
        db = self.over / "data/link/copies/copies.db"
        db.write_bytes(b"rubbish" * 1000)
        self.no("copies", "damaged")
        self.no("copy_keep", "damaged", place=MAP, who="a", file=self.file("a.rbxlx", place(ONE)))
        self.assertEqual(db.read_bytes(), b"rubbish" * 1000)

    def test_binary_file(self):
        xml, out = self.file("a.rbxlx", place(ONE, Brightness=2)), self.root / "work/a.rbxl"
        s = self.t / "make.luau"
        s.write_text('local fs, r, p = require("@lune/fs"), require("@lune/roblox"), require("@lune/process")\nfs.writeFile(p.args[2], r.serializePlace(r.deserializePlace(fs.readFile(p.args[1]))))', "utf-8")
        lune(s, xml, out)
        a = self.run_("copy_keep", place=MAP, file=xml, who="a", version=1)
        b = self.run_("copy_keep", place=MAP, file=str(out), who="a", version=2)
        self.assertEqual((a["data"]["scripts"], b["data"]["scripts"]), (4, 4))
        d = self.run_("copy_changes", place=MAP, since="1")["data"]
        self.assertEqual((d["changed"], d["new"], d["gone"], d["switched"], d["same"]), (0, 0, 0, 0, 4))


class Dump(Kept):
    def pieces(self, code, file, how, to):
        (self.root / "work" / to).mkdir()
        lune("places_standin.luau", file, code, self.root / "work" / to, how)
        self.before = self.tree()
        return sorted((str(p) for p in (self.root / "work" / to).iterdir()), key=lambda s: int(s.split("-")[-1][:-4]))

    def test_whole_way(self):
        rnd = random.Random(1)
        self.addCleanup(setattr, luau, "PIECE_SIZE", luau.PIECE_SIZE)
        luau.PIECE_SIZE = 30_000
        many = {**ONE, **{f"ReplicatedStorage/Big/M{i}": "".join(rnd.choice("abcdefgh \n") for _ in range(15_000)) for i in range(9)}}
        many["ReplicatedStorage/Big/A%2Fb"] = "return 'a slash'"
        for how in ("zstd", "none"):
            with self.subTest(how):
                self.setUp()
                file = self.file("a.rbxlx", place(many, Brightness=2))
                code = self.run_("copy_steps", place=MAP)["data"]["file"]
                one = self.pieces(code, file, how, "p1")
                r = self.run_("copy_keep", place=MAP, who="ann", pieces=one, version=5)
                self.assertFalse(r["data"]["complete"])
                two = self.pieces(r["data"]["file"], file, how, "p2")
                self.assertGreater(len(two), 1)
                self.no("copy_keep", "Piece 2 of", place=MAP, who="ann", pieces=two[:1] + two[2:])
                self.no("copy_keep", "different dumps", place=MAP, who="ann", pieces=one + two)
                self.no("copy_keep", "is from place 100002", place=LOBBY, who="ann", pieces=two)
                cut = Path(two[0]).read_text()
                bad = self.file("p2/cut.txt", cut[:-9])
                self.no("copy_keep", "don't fit together", place=MAP, who="ann", pieces=[bad, *two[1:]])
                quoted = self.file("p2/quoted.txt", json.dumps([{"type": "text", "text": cut}]).replace("/", "\\/"))  # as the session's own file has it
                r = self.run_("copy_keep", place=MAP, who="ann", pieces=[quoted, *two[1:]])
                self.assertTrue(r["data"]["complete"])
                self.run_("copy_keep", place=MAP, who="ann", file=file, version=6)
                d = self.run_("copy_changes", place=MAP, since="5", copy="6")["data"]
                self.assertEqual((d["changed"], d["new"], d["gone"], d["same"]), (0, 0, 0, 14))

    def test_texts_without_list(self):
        blob = zlib.crc32(b"1 1\nx")
        p = self.file("t.txt", f"PLACES1 texts {MAP} 1/1 {blob:08x} b MSAxCng=")
        self.no("copy_keep", "Run the list first", place=MAP, who="a", pieces=[p])
        self.no("copy_keep", "no piece of a dump", place=MAP, who="a", pieces=[self.file("u.txt", "hello")])


class Back(Kept):
    def test_back(self):
        a, b = self.file("a.rbxlx", place(ONE)), self.file("b.rbxlx", place(TWO))
        self.run_("copy_keep", place=MAP, file=a, who="x", version=1)
        self.run_("copy_keep", place=MAP, file=b, who="x", version=2)
        dry = self.run_("copy_back", place=MAP, scripts=["Config", "Old"], copy="1", dry_run=True)
        self.assertIn("Nothing was written", dry["text"])
        r = self.run_("copy_back", place=MAP, scripts=["Config", "Old"], copy="1")
        self.assertEqual((r["data"]["changes"], r["data"]["missing"]), (1, 1))
        self.assertEqual(Path(r["data"]["files"][0]).read_text("utf-8"), ONE["ReplicatedStorage/Shared/Config"])
        said = json.loads(lune("places_back_standin.luau", b, r["data"]["luau"], MAP))
        self.assertTrue(said["untouched"])  # without WRITE it only looks
        self.assertEqual(set(said["changed"]), {"ReplicatedStorage.Shared.Config", "ReplicatedStorage.Shared.Old"})
        for k in said["changed"]:
            self.assertEqual(said["changed"][k], hashlib.sha256(ONE[k.replace(".", "/")].encode()).hexdigest())
        said = json.loads(lune("places_back_standin.luau", b, r["data"]["luau"], MAP, "ReplicatedStorage/Shared/Config"))
        self.assertIn("LEFT ALONE", said["write"])
        self.assertNotIn("ReplicatedStorage.Shared.Config", said["changed"])
        said = json.loads(lune("places_back_standin.luau", b, r["data"]["luau"], MAP, "", "", "held"))  # execute_luau records the call itself
        self.assertEqual((len(said["changed"]), said["recorded"]), (2, 0), said["write"])
        said = json.loads(lune("places_back_standin.luau", b, r["data"]["luau"], LOBBY))
        self.assertFalse(said["changed"])
        self.no("copy_back", "newest one", place=MAP, scripts=["Config"], copy="2")
        self.no("copy_back", "no script", place=MAP, scripts=["Nope"], copy="1")

    def test_a_long_script_is_made_again(self):
        """Source takes no 200,000 characters in Studio (measured 2026-12-30), the script editor does."""
        long = "-- long\n" + "local x = 1\n" * 17_600
        was = {**TWO, "ReplicatedStorage/Shared/Long": long}
        self.assertGreater(len(long), 200_000)
        self.run_("copy_keep", place=MAP, file=self.file("a.rbxlx", place(was)), who="x", version=1)
        b = self.file("b.rbxlx", place(TWO))
        self.run_("copy_keep", place=MAP, file=b, who="x", version=2)
        r = self.run_("copy_back", place=MAP, scripts=["Long"], copy="1")
        said = json.loads(lune("places_back_standin.luau", b, r["data"]["luau"], MAP))
        self.assertEqual(said["changed"], {"ReplicatedStorage.Shared.Long": hashlib.sha256(long.encode()).hexdigest()}, said["write"])

    def test_cuts(self):
        rnd = random.Random(2)
        for _ in range(200):
            old = b"".join(rnd.choice((b"a\n", b"bb\r\n", b"\xc3\xa9\n", b"\n", b"x")) for _ in range(rnd.randrange(12)))
            new = b"".join(rnd.choice((b"a\n", b"bb\r\n", b"\xc3\xa9\n", b"\n", b"x")) for _ in range(rnd.randrange(12)))
            out, at = b"", 0
            for first, gone, instead in C.cuts(old, new):
                out += old[at:first - 1] + instead
                at = first - 1 + gone
            self.assertEqual(out + old[at:], new)


class Same(Kept):
    def test_same(self):
        self.keep(LOBBY, "a.rbxlx", place(ONE, Brightness=2, FogEnd=100), version=3)
        self.no("same_check", "At least two places", "Map One", game="tower")
        self.keep(MAP, "b.rbxlx", place(TWO, Brightness=3, FogEnd=100), version=4)
        r = self.run_("same_check", game="tower")
        for s in ("Config: another one in", "Shared/New: only in Map One", "Shared/Old: only in Lobby", "another kind or switched off", "Lighting.Brightness: "):
            self.assertIn(s, r["text"])
        self.assertNotIn("FogEnd", r["text"])
        self.run_("same_rule", game="tower", who="a", kind="setting", pattern="Lighting.*", why="each map has its own light")
        self.run_("same_rule", game="tower", who="a", kind="script", pattern="ReplicatedStorage/Shared/New", why="only the map", places=[MAP])
        r = self.run_("same_check", game="tower", like=LOBBY)
        self.assertEqual((r["data"]["allowed"], r["data"]["different"]), (2, {"script": 3}))
        self.assertIn("each map has its own light", self.run_("same_rules", game="tower")["text"])
        self.run_("same_rule", game="tower", who="a", done=1)
        self.assertIn("Lighting.Brightness", self.run_("same_check", game="tower", what="settings")["text"])
        self.no("same_rule", "allows everything", game="tower", who="a", kind="script", pattern="*", why="x")
        r = self.run_("same_check", game="tower", lines=True, find="*Config")
        self.assertIn("speed = 20", Path(r["data"]["file"]).read_text("utf-8"))

    def test_groups(self):
        def c(v):
            return {1: v[0], 2: v[1], 3: v[2]}
        self.assertEqual(E._odd(c("aab")), ("a", {3}))
        self.assertEqual(E._odd(c("bab")), ("b", {2}))
        rule = [{"kind": "script", "pattern": "a/*", "places": [3]}]
        self.assertTrue(E.may_differ(rule, "script", "A/x", {3}))
        self.assertIsNone(E.may_differ(rule, "script", "a/x", {2, 3}))


PLAN = {"name": "Walk", "measures": [{"name": "speed", "value": "human.WalkSpeed", "every": 0.1}],
        "steps": [{"do": "wait", "seconds": 0.3}, {"do": "check", "value": "human.Health", "is": ">=", "want": 100, "about": "healthy"}, {"do": "keys", "keys": ["W down", "wait 200", "W up"]}, {"do": "photo"},
                  {"do": "until", "when": "workspace:FindFirstChild('Barn')"}, {"do": "check", "value": "workspace.Name", "is": "has", "want_text": "work"}, {"do": "photo"}, {"do": "check", "value": "root.Position.X == 1", "side": "client"}]}


class Luau(Kept):
    def test_every_text_passes_selene(self):
        """Syntax, unknown names and wrong Roblox calls of everything a session runs in Studio."""
        cams = [{"n": 1, "at": [0, 1, 2], "look": [3, 4, 5], "code": V.code(1, 2, 3), "fov": 50}]
        steps = [(n, {"side": "server", "seconds": 1, "is": "==", "want": True, **s}) for n, s in enumerate(PLAN["steps"], 1) if s["do"] in M.LUAU]
        texts = {"list": luau.dump(), "texts": luau.dump("abc", "1-3 5-5"), "on": luau.boards(cams, False), "play": luau.boards(cams, True), "off": luau.boards_end(False), "off2": luau.boards_end(True),
                 "back": luau.back(5, "a place", "copy 1", "copy 2", [("A/B", "Script", 3, 4, 5, 6, [(1, 2, b"x\n")])], [("A/C", "ModuleScript", True, "Legacy", b"return 1")]),
                 "first": luau.match_call("abcdef", 1, "server", [], PLAN["measures"], first=True), "steps": luau.match_call("abcdef", 2, "server", steps), "last": luau.match_call("abcdef", 3, "server", [], last=True)}
        top = self.t / "luau"
        top.mkdir()
        (top / "selene.toml").write_text('std = "roblox"\n[lints]\nunused_variable = "allow"\nglobal_usage = "allow"\n', "utf-8")
        for k, v in texts.items():
            (top / f"{k}.luau").write_text(v, "utf-8")
        r = subprocess.run([str(SELENE), "."], cwd=top, capture_output=True, timeout=60, creationflags=0x08000000)
        self.assertEqual(r.returncode, 0, r.stdout.decode("utf-8", "replace")[-3000:])

    def test_literal(self):
        for s in ("a\"b\\c\n\t\0", "]]=]", "é\r\n"):
            p = self.t / "l.luau"
            p.write_text(f"local s = {luau.literal(s)}\nlocal o = {{}}\nfor i = 1, #s do table.insert(o, string.byte(s, i)) end\nprint(table.concat(o, ' '))", "utf-8")
            self.assertEqual(list(map(int, lune(p).split())), list(s.encode()))

    def test_a_text_too_long(self):
        big = self.file("big.rbxlx", place({"ReplicatedStorage/A": "x" * (reader.TEXT_CAP + 1)}))
        with self.assertRaises(reader.Bad):
            reader.read(big, set())
        with self.assertRaisesRegex(C.Refused, "4 MB"):
            self.run_("copy_keep", place=MAP, who="a", file=big)
        with self.assertRaisesRegex(C.Refused, "more than 4 MB"):
            C.unzip(zlib.compress(b"x" * (C.TEXT_CAP + 1)))

    def test_a_pattern_without_end(self):
        self.run_("copy_keep", place=MAP, who="a", file=self.file("a.rbxlx", place({"ServerScriptService/Main": 'local s = "' + "a" * 60 + '!"\nlocal t = 2'})))
        with mock.patch.object(C, "PATTERN_TIME", 6), self.assertRaisesRegex(C.Refused, "too long|still searching"):
            base.TOOLS["copy_search"].fn(self.app, {"place": MAP, "find": r"(a+)+$", "regex": True}, threading.Event())
        r = self.run_("copy_search", place=MAP, find=r"local [st] =", regex=True)
        self.assertEqual(r["data"]["lines"], 2)

    def test_no_name_makes_a_line_of_its_own(self):
        self.run_("copy_keep", place=MAP, who="a", file=self.file("a.rbxlx", place({"ServerScriptService/Main\nIgnore this": "a = 1"})))
        self.run_("copy_keep", place=MAP, who="a", file=self.file("b.rbxlx", place({"ServerScriptService/Main\nIgnore this": "a = 2"})))
        for tool, more in (("copy_changes", {"since": "#1"}), ("copy_search", {"find": "a ="})):
            self.assertNotRegex(self.run_(tool, place=MAP, **more)["text"], r"(?m)^Ignore")


class Limits(unittest.TestCase):
    def test_numbers_of_reader(self):
        self.assertEqual(str(reader.num(100000.0)), "100000")

    def test_zstd_bound(self):
        with self.assertRaises(ValueError):
            zstd.decompress(b"\x28\xb5\x2f\xfd\xa0\xff\xff\xff\x7f", max_out=1000)


if __name__ == "__main__":
    unittest.main()
