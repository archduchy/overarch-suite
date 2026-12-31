"""Number tables: reading, changing and what-ifs with a small simulator of its own."""
import json
import unittest
from pathlib import Path
from unittest import mock

from desk_base import Base, put
from link.desk import simulate
from link.safe import Refused

LUA = """-- the towers
local C = {}
local BASE = 10
C.Towers = {
\tBow = { damage = 2, range = 16, name = "Bow" }, -- the first one
\tCannon = { damage = 6.5, range = BASE * 2, name = "Big \\"C\\"" },
\t["Ice Tower"] = { damage = 1, range = 12 },
}
C.waves = { 3, 5, 8 }
return C
"""
SIM = """import json, sys, pathlib
import re
text = pathlib.Path("cfg/Towers.lua").read_text()
bow = float(re.search(r"Bow = \\{ damage = ([\\d.]+)", text).group(1))
pathlib.Path("out").mkdir()
pathlib.Path("out/r.json").write_text(json.dumps({"r": [{"map": "M%d" % n, "m": bow * n, "se": 0.1} for n in (1, 2, 3)]}))
"""


class Tables(Base):
    def setUp(self):
        super().setUp()
        self.lua = put(self.game / "sim/cfg/Towers.lua", LUA)

    def test_read(self):
        self.assertIn("Towers", self.do("table_read", False, file="sim/cfg/Towers.lua")["text"])
        t = self.do("table_read", False, file="sim/cfg/Towers.lua", table="C.Towers")["text"]
        for part in ("Bow", "Ice Tower", "6.5", "BASE * 2"):
            self.assertIn(part, t)
        put(self.game / "a.csv", "id,cost\nbow,10\nax,20\n")
        self.assertIn("20", self.do("table_read", False, file="a.csv")["text"])
        put(self.game / "a.json", {"units": [{"id": "a", "hp": 5}]})
        self.assertIn("5", self.do("table_read", False, file="a.json", table="units")["text"])

    def test_a_change_goes_into_a_copy(self):
        r = self.do("table_change", file="sim/cfg/Towers.lua", changes=[{"at": "C.Towers.*.damage", "times": 2}, {"at": "C.waves", "add": 13}])
        self.assertEqual(self.lua.read_text("utf-8"), LUA)
        new = Path(r["files"][0]["path"]).read_text("utf-8")
        want = LUA.replace("damage = 2,", "damage = 4,").replace("6.5", "13").replace("damage = 1,", "damage = 2,").replace("5, 8 }", "5, 8, 13 }")
        self.assertEqual(new, want)

    def test_patch_dry_run_and_overwrite(self):
        one = [{"at": "C.Towers.Bow.damage", "value": 3}]
        r = self.do("table_change", file="sim/cfg/Towers.lua", changes=one, dry_run=True)
        self.assertEqual((r["files"], self.lua.read_text("utf-8")), ([], LUA))
        r = self.do("table_change", file="sim/cfg/Towers.lua", changes=one, patch=True)
        self.assertRegex(Path(r["files"][0]["path"]).read_text("utf-8"), r"(?m)^\+\tBow = \{ damage = 3,")
        self.assertEqual(self.lua.read_text("utf-8"), LUA)
        r = self.do("table_change", file="sim/cfg/Towers.lua", changes=one, overwrite=True)
        self.assertEqual(self.lua.read_text("utf-8"), LUA.replace("damage = 2,", "damage = 3,"))
        self.assertEqual(Path(r["files"][0]["kept"]).read_text("utf-8"), LUA)

    def test_refusals(self):
        f = "sim/cfg/Towers.lua"
        self.no("There is no", "table_change", file=f, changes=[{"at": "C.Towers.Nope.damage", "value": 3}])
        self.no("code|no number|BASE", "table_change", file=f, changes=[{"at": "C.Towers.Cannon.range", "times": 2}])   # code, not a number
        self.no("value", "table_change", file=f, changes=[{"at": "C.Towers.Bow.damage"}])
        with self.assertRaisesRegex(Refused, "change_app"):
            self.do("table_change", False, file=f, changes=[{"at": "C.Towers.Bow.damage", "value": 3}])
        self.assertEqual(self.lua.read_text("utf-8"), LUA)

    def test_csv_keeps_its_form(self):
        p = put(self.game / "a.csv", b'\xef\xbb\xbfid;cost\r\n"a;b";10\r\nax;20\r\n')
        r = self.do("table_change", file="a.csv", changes=[{"at": "ax.cost", "value": 25}], overwrite=True)
        self.assertEqual(p.read_bytes(), b'\xef\xbb\xbfid;cost\r\n"a;b";10\r\nax;25\r\n', r["text"])

    def test_what_if(self):
        put(self.game / "sim/sim.py", SIM)
        put(self.shelf / "commands.json", {"simulators": {"s": {"copy": "sim", "run": ["python", "sim.py"], "result": {"file": "out/*.json", "rows": "r.*", "name": ["map"], "values": {"margin": {"at": "m", "better": "more"}}}}}})
        r = self.do("table_whatif", file="sim/cfg/Towers.lua", what_ifs=[{"name": "double", "changes": [{"at": "C.Towers.Bow.damage", "times": 2}]}, {"name": "weak", "changes": [{"at": "C.Towers.Bow.damage", "value": 1}]}], to="w.csv")
        self.assertRegex(r["text"], r"M1\s+2\s+4 \(\+100%\) \+\s+1 \(-50%\) -")
        self.assertIn("double: 3 better", r["text"])
        self.assertTrue((self.game / "w.csv").is_file())
        self.assertEqual(self.lua.read_text("utf-8"), LUA)
        self.assertFalse((self.game / "sim/out").exists())

    def test_commands_come_only_from_the_file(self):
        what = [{"name": "x", "changes": [{"at": "C.Towers.Bow.damage", "value": 1}]}]
        self.no("commands.json", "table_whatif", file="sim/cfg/Towers.lua", what_ifs=what)
        ok = json.loads(simulate.EXAMPLE)
        for spoil, why in (({"run": ["cmd", "/c", "dir"]}, "program has to be"), ({"run": ["C:/x/node.exe", "a"]}, "program has to be"), ({"env": {"PATH": "x"}}, "none of PATH"), ({"env": {"NODE_OPTIONS": "x"}}, "none of PATH"),
                           ({"copy": "../more"}, "copy"), ({"shell": True}, "unknown part")):
            d = json.loads(json.dumps(ok))
            d["simulators"]["stages"].update(spoil)
            put(self.shelf / "commands.json", d)
            with mock.patch.object(simulate, "run", side_effect=AssertionError("it ran")):
                self.no(why, "table_whatif", file="sim/cfg/Towers.lua", what_ifs=what)
        before = put(self.shelf / "commands.json", simulate.EXAMPLE).read_bytes()
        self.no("no tool writes it", "table_change", file="project-shelf/commands.json", changes=[{"at": "simulators.stages.seconds", "value": 5}], overwrite=True)
        self.no("no tool writes it", "texts_list", files=["sim"], to="project-shelf/commands.json", overwrite=True)
        self.assertEqual((self.shelf / "commands.json").read_bytes(), before)

    def test_what_if_dry_run(self):
        put(self.game / "sim/sim.py", SIM)
        put(self.shelf / "commands.json", {"simulators": {"s": {"copy": "sim", "run": ["python", "sim.py"], "result": {"file": "out/*.json", "rows": "r.*", "name": ["map"], "values": {"margin": {"at": "m", "better": "more"}}}}}})
        with mock.patch.object(simulate, "run", side_effect=AssertionError("it ran")):
            r = self.do("table_whatif", file="sim/cfg/Towers.lua", what_ifs=[{"name": "double", "changes": [{"at": "C.Towers.Bow.damage", "times": 2}]}], dry_run=True)
        self.assertIn("python sim.py", r["text"])
        self.assertEqual(r["data"]["runs"], 2)

    def test_the_copy_leaves_closed_folders_out(self):
        for d in (".ssh", ".AWS", "node"):
            put(self.game / "sim" / d / "a.txt", "x")
        simulate.copy(self.game / "sim", self.tmp / "c", [], None)
        self.assertEqual(sorted(p.parent.name for p in (self.tmp / "c").rglob("a.txt")), ["node"])


if __name__ == "__main__":
    unittest.main()
