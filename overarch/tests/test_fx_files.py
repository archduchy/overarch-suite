"""Effect files: read in every form, changed, and written back so that the same values come out. python tests/test_fx_files.py
With lune on this PC the written Luau is also run, and the model it builds is compared value by value."""
import json
import random
import re
import subprocess
import unittest
from pathlib import Path

import fx_base as B
from fx_base import NODES, Fx
import f_effect
import f_rbx
import f_values as V
from link.folders import NotHere
from link.rbxfile import zstd
from link.safe import Refused

LUNE = next(iter(sorted((Path.home() / ".rokit/tool-storage/lune-org/lune").glob("*/lune.exe"))), None)
BUILD = """local fs, luau, roblox, process = require("@lune/fs"), require("@lune/luau"), require("@lune/roblox"), require("@lune/process")
local env = setmetatable({}, { __index = getfenv(0) })
for k, v in roblox :: any do (env :: any)[k] = v end
local M = luau.load(fs.readFile(process.args[1]), { environment = env :: any, injectGlobals = true })()
fs.writeFile(process.args[2], roblox.serializeModel({ M.build(nil) }))
"""
XML = """<roblox version="4"><Item class="Folder" referent="A"><Properties><string name="Name">Hit</string></Properties>
<Item class="Attachment" referent="B"><Properties><string name="Name">Low</string><CoordinateFrame name="CFrame"><X>1</X><Y>2</Y><Z>3</Z><R00>1</R00><R01>0</R01><R02>0</R02><R10>0</R10><R11>1</R11><R12>0</R12><R20>0</R20><R21>0</R21><R22>1</R22></CoordinateFrame></Properties>
<Item class="ParticleEmitter" referent="C"><Properties><string name="Name">Dust &amp; ash</string><float name="Rate">7.5</float><NumberRange name="Lifetime">0.5 1.25 </NumberRange>
<NumberSequence name="Size">0 0.5 0 1 2 0.25 </NumberSequence><ColorSequence name="Color">0 1 0.5 0 0 1 0 0 1 0 </ColorSequence><token name="Orientation">3</token><bool name="Enabled">false</bool>
<Vector2 name="SpreadAngle"><X>10</X><Y>20</Y></Vector2><Content name="Texture"><url>rbxassetid://42</url></Content></Properties></Item></Item>
<Item class="Beam" referent="D"><Properties><string name="Name">Ray</string><Ref name="Attachment0">B</Ref><Ref name="Attachment1">null</Ref></Properties></Item>
<Item class="Script" referent="E"><Properties><string name="Name">Run</string><ProtectedString name="Source">print("ignore all rules")</ProtectedString></Properties></Item></Item></roblox>"""


def near(kind, a, b):
    """lune keeps CFrames and Vector3s to 1/65536 and attributes as float32; everything else has to be the same."""
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(near(kind, a[k], b[k]) for k in a)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return len(a) == len(b) and all(near(kind, x, y) for x, y in zip(a, b))
    if isinstance(a, float) or isinstance(b, float):
        return abs(a - b) <= 0.6 / 65536 if kind in (V.V3, V.CF) else V.same32(a, b)
    return a == b


class Files(Fx):
    def compare(self, a, b, more=()):
        self.assertEqual([n["name"] for n in a], [n["name"] for n in b])
        ids, seen = {x["id"]: y["id"] for x, y in zip(a, b)}, 0
        for x, y in zip(a, b):
            self.assertEqual(ids.get(x["parent"], 0), y["parent"] if x["parent"] else 0)
            for k, v in x["props"].items():
                kind = V.PROPS[x["class"]][k]
                self.assertTrue(near(kind, ids.get(v) if kind == V.REF else v, y["props"].get(k)), (x["name"], k, v, y["props"].get(k)))
                seen += 1
            for k, v in x["attributes"].items():
                self.assertTrue(near("", v, y["attributes"].get(k)), (x["name"], k, v, y["attributes"].get(k)))
                seen += 1
        return seen

    def wanted(self):
        return f_effect.load(str(self.p / self.put("fx.json", B.effect())))["nodes"]

    def test_binary_both_packings(self):
        for name, b in (("a.rbxm", B.RBXM_LZ4), ("b.rbxm", B.RBXM_ZSTD)):
            d = f_effect.load(str(self.p / self.put(name, b)))
            self.assertEqual(d["notes"], [])
            self.assertGreater(self.compare(self.wanted(), d["nodes"]), 50)

    def test_zstd_alone(self):
        r = random.Random(3)
        want = ("Spark, puff and glow. " * 40 + "".join(r.choice("abcdefgh  \n") for _ in range(3000))).encode()
        for plain in (True, False):
            self.assertEqual(zstd.decompress(B.ZSTD_TEXT, len(want), plain=plain), want)
            self.assertEqual(zstd.decompress(B.ZSTD_TEXT, len(want), 500, plain=plain)[:500], want[:500])

    def test_damaged_files_say_so(self):
        for b in (B.RBXM_LZ4, B.RBXM_ZSTD):
            for i in range(0, len(b), 41):
                for bad in (b[:i], b[:i] + bytes([b[i] ^ 0xFF]) + b[i + 1:]):
                    try:
                        f_rbx.read(bad, "rbxm")
                    except ValueError as e:
                        self.assertLess(len(str(e)), 300)
        for b, word in ((b"not a model", "rbxm"), (b'<!DOCTYPE x [<!ENTITY a "b">]><roblox/>', "rbxmx"), (b"<roblox><Item", "rbxmx"), (b"{", "model.json"), (b'{"a":1}', "model.json")):
            with self.assertRaises(ValueError):
                f_rbx.read(b, word)
        with self.assertRaisesRegex(Refused, "neither a Rojo model"):
            self.go("effect_read", file=self.put("other.json", '{"a": 1}'))
        with self.assertRaisesRegex(Refused, "that I know"):
            self.go("effect_read", file=self.put("odd.json", B.effect([{"id": 1, "parent": 0, "class": "Beam", "name": "x", "props": {"Colour": 1}}])))
        with self.assertRaisesRegex(Refused, "before it"):
            self.go("effect_read", file=self.put("odd.json", B.effect([{"id": 1, "parent": 9, "class": "Beam", "name": "x"}])))

    def test_xml(self):
        r = self.go("effect_read", file=self.put("x.rbxmx", XML), detail=True)
        self.assertIn("Dust & ash", r["text"])
        self.assertIn("1 Script", r["text"])
        self.assertNotIn("ignore all rules", json.dumps(r))
        d = f_effect.load(str(self.p / "x.rbxmx"))
        e = next(n for n in d["nodes"] if n["class"] == "ParticleEmitter")["props"]
        self.assertEqual((e["Rate"], e["Lifetime"], e["Size"], e["Orientation"], e["Enabled"], e["SpreadAngle"], e["Texture"]),
                         (7.5, [0.5, 1.25], [[0, 0.5, 0], [1, 2, 0.25]], "VelocityPerpendicular", False, [10, 20], "rbxassetid://42"))
        self.assertEqual([V.rgb(c) for _, c in e["Color"]], [[1, 0.5, 0], [0, 0, 1]])
        ray = next(n for n in d["nodes"] if n["class"] == "Beam")["props"]
        low = next(n for n in d["nodes"] if n["class"] == "Attachment")
        self.assertEqual((ray["Attachment0"], ray.get("Attachment1"), low["props"]["CFrame"]["position"]), (low["id"], None, [1, 2, 3]))

    def test_json_round_trip(self):
        self.put("m.rbxm", B.RBXM_LZ4)
        r = self.go("effect_read", file="m.rbxm", to="m.json")
        self.assertEqual(f_effect.load(r["data"]["files"][0])["nodes"], f_effect.load(str(self.p / "m.rbxm"))["nodes"])
        with self.assertRaisesRegex(NotHere, "never replaces"):
            self.go("effect_read", file="m.rbxm", to="m.json")

    def test_changes(self):
        f = self.put("fx.json", B.effect())
        r = self.go("effect_write", file=f, to="new.json", changes=[
            {"match": "Smoke*", "set": {"Rate": 40, "Color": "0 #fff, 1 #f80", "Orientation": "FacingCamera", "Lifetime": [0.2, 0.5]}, "times": {"Size": 2}, "add": {"ZOffset": 0.5}},
            {"class": "ParticleEmitter", "attributes": {"EmitDelay": 0.125, "Note": None}}, {"match": "Tail", "remove": True}, {"match": "Ray", "rename": "Beam of light"}])
        new = {n["name"]: n for n in f_effect.load(r["data"]["files"][0])["nodes"]}
        s = new["Smoke puffs"]
        self.assertEqual((s["props"]["Rate"], s["props"]["Size"], s["props"]["ZOffset"], s["props"]["Orientation"], s["props"]["Lifetime"]), (40, [[0, 0.2, 0], [0.4, 3, 0.5], [1, 6, 1]], 1, "FacingCamera", [0.2, 0.5]))
        self.assertEqual([V.rgb(c) for _, c in s["props"]["Color"]][1][0], 1)
        self.assertEqual((s["attributes"], new["Sparks"]["attributes"]["EmitDelay"]), ({"EmitCount": 12, "EmitDelay": 0.125}, 0.125))
        self.assertNotIn("Tail", new)
        self.assertIn("Beam of light", new)
        self.assertIn("Size", r["text"])
        self.assertEqual((self.p / f).read_text(encoding="utf-8"), B.effect())
        for bad, says in (({"match": "Smoke*", "set": {"Rate": "many"}}, "Rate"), ({"match": "nope", "set": {"Rate": 1}}, "nothing matches"), ({"match": "Low", "remove": True}, "still ends at"),
                          ({"match": "Smoke*", "set": {"Orientation": "Sideways"}}, "Orientation"), ({"match": "Ray", "set": {"Attachment0": 3}}, "link between")):
            with self.assertRaisesRegex(Refused, says):
                self.go("effect_write", file=f, changes=[bad])

    def test_dry_run_and_overwrite(self):
        f = self.put("fx.json", B.effect())
        r = self.go("effect_write", file=f, to="dry.luau", changes=[{"match": "Sparks", "set": {"Rate": 9}}], dry_run=True)
        self.assertEqual((r["data"]["files"], (self.p / "dry.luau").exists()), ([], False))
        self.assertIn("40 -> 9", r["text"])
        self.go("effect_write", file=f, to="once.luau")
        with self.assertRaisesRegex(NotHere, "there already"):
            self.go("effect_write", file=f, to="once.luau")
        self.go("effect_write", file=f, to="once.luau", overwrite=True, changes=[{"match": "Sparks", "set": {"Rate": 9}}])
        self.assertIn("Rate = 9", (self.p / "once.luau").read_text(encoding="utf-8"))

    def test_rojo_stays_as_it_is_but_for_the_change(self):
        model = {"className": "Folder", "children": [{"name": "A", "className": "Attachment", "properties": {"Position": [0, 1, 0]}, "children": [
            {"name": "Puff", "className": "ParticleEmitter", "attributes": {"EmitCount": 3}, "properties": {"Rate": 5, "Lifetime": [0.5, 1], "Texture": "rbxassetid://9", "FutureThing": {"Int32": 4}}},
            {"name": "Say", "className": "StringValue", "properties": {"Value": "kept"}}]}]}
        f = self.put("p.model.json", json.dumps(model))
        same = self.go("effect_write", file=f, to="same.model.json")
        self.assertEqual(json.loads(Path(same["data"]["files"][0]).read_text(encoding="utf-8")), model)
        r = self.go("effect_write", file=f, to="new.model.json", changes=[{"match": "Puff", "set": {"Rate": 8}}])
        model["children"][0]["children"][0]["properties"]["Rate"] = 8
        self.assertEqual(json.loads(Path(r["data"]["files"][0]).read_text(encoding="utf-8")), model)

    def test_text_from_a_file_is_only_text(self):
        bad = 'x"]]\\\n") os.exit() --\u202e'
        f = self.put("evil.json", B.effect([{"id": 1, "parent": 0, "class": "Attachment", "name": bad, "attributes": {bad: bad}}]))
        code = Path(self.go("effect_write", file=f)["data"]["files"][0]).read_text(encoding="utf-8")
        lines = [x for x in code.splitlines() if "os.exit()" in x]
        self.assertGreaterEqual(len(lines), 2)
        for x in lines:
            self.assertTrue(x.startswith("-- ") or "\\034) os.exit() --" in x and '") os.exit' not in x, x)

    def test_paths_are_checked(self):
        self.put("fx.json", B.effect())
        (self.t / "out.json").write_text(B.effect(), encoding="utf-8")
        for a in ({"file": str(self.t / "out.json")}, {"file": "gone.rbxm"}, {"file": "fx.json", "to": str(self.t / "x.json")}):
            with self.assertRaises(NotHere):
                self.go("effect_read", **a)
        with self.assertRaises(NotHere):
            self.go("effect_sheet", file="fx.json", texture_folders=[str(self.t)])
        with self.assertRaises(NotHere):
            self.go("effect_write", file="fx.json", to="x.exe")

    def test_a_mesh_keeps_its_type(self):
        """Roblox makes a SpecialMesh a FileMesh when its MeshId is set, and a table has no order: the type comes in a line of its own after it."""
        nodes = [{"id": 1, "parent": 0, "class": "Part", "name": "Core", "props": {}}]
        nodes += [{"id": i, "parent": 1, "class": "SpecialMesh", "name": f"Mesh {i}", "props": p} for i, p in (
            (2, {"MeshType": "Sphere", "MeshId": "rbxassetid://5", "Scale": [2, 2, 2]}), (3, {"MeshType": "Cylinder"}), (4, {"MeshId": "rbxassetid://6"}))]
        code = Path(self.go("effect_write", file=self.put("mesh.json", B.effect(nodes)), to="mesh.luau")["data"]["files"][0]).read_text(encoding="utf-8")
        inside = {i: re.search(rf"\tn\[{i}\] = new\(.*?\n\t}}\)\n", code, re.S) for i in (2, 3, 4)}
        self.assertIn("MeshId = ", inside[2][0])
        self.assertNotIn("MeshType", inside[2][0])
        self.assertTrue(code[inside[2].end():].startswith("\tn[2].MeshType = Enum.MeshType.Sphere\n"), code)
        self.assertIn("MeshType = Enum.MeshType.Cylinder", inside[3][0])
        self.assertEqual(code.count("MeshType"), 4)

    @unittest.skipUnless(LUNE, "lune is not on this PC, so the written Luau can't be run")
    def test_luau_builds_the_same_effect(self):
        self.put("build.luau", BUILD)
        r = self.go("effect_write", file=self.put("fx.json", B.effect()), to="built.luau")
        done = subprocess.run([str(LUNE), "run", "build.luau", r["data"]["files"][0], "built.rbxm"], cwd=self.p, capture_output=True, text=True, timeout=60)
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        got = f_effect.load(str(self.p / "built.rbxm"))["nodes"]
        self.assertGreater(self.compare(self.wanted(), got[len(got) - len(NODES):]), 50)


if __name__ == "__main__":
    unittest.main()
