"""The reference library, and that nothing only for study reaches an app."""
import json
import os
import shutil
import subprocess
import unittest
from pathlib import Path
from unittest import mock

from desk_base import Base, png, put
from link import folders, study
from link.desk import refs
from link.safe import Refused


class Refs(Base):
    def rows(self):
        return [json.loads(x) for x in (self.shelf / "references.jsonl").read_text("utf-8").splitlines()]

    def test_take_in_and_find(self):
        png(self.more / "a.png", (200, 30, 30), (64, 64), mark=(250, 250, 20))
        png(self.more / "b.png", (30, 30, 200), (64, 64))
        r = self.do("ref_put", items=[{"path": str(self.more / "a.png"), "name": "Red tower", "about": "flat colours", "tags": ["tower"]}, {"path": str(self.more / "b.png"), "name": "Blue sky"}])
        self.assertEqual(len(r["data"]["references"]), 2)
        self.assertTrue(all(x["study_only"] for x in self.rows()))
        self.assertTrue((self.game / r["data"]["references"][0]["file"]).is_file() or (self.shelf / r["data"]["references"][0]["file"]).is_file())
        t = self.do("ref_find", False, words="tower flat")["text"]
        self.assertIn("Red tower", t)
        self.assertNotIn("Blue sky", t)
        self.assertIn("ONLY FOR STUDY", t)
        png(self.more / "a2.png", (200, 30, 30), (128, 128), mark=(250, 250, 20))
        self.assertIn("1. " + r["data"]["references"][0]["id"], self.do("ref_find", False, like=str(self.more / "a2.png"))["text"])
        self.assertIn("in the library already", self.do("ref_put", items=[{"path": str(self.more / "a.png")}])["text"])

    def test_usable_needs_source_and_licence(self):
        p = str(png(self.more / "a.png"))
        for facts in ({}, {"source": "Kenney"}, {"source": "x", "licence": "unknown"}, {"source": "x", "licence": "All rights reserved"}):
            r = self.do("ref_put", items=[{"path": p, "study_only": False, **facts}])
            self.assertFalse(r["ok"], facts)
        r = self.do("ref_put", items=[{"path": p, "study_only": False, "source": "Kenney", "licence": "CC0"}])
        self.assertTrue(r["ok"])
        self.do("shelf_put", path=p, name="Free")
        self.no("Only the owner|Ask the owner", "ref_set", id=r["data"]["references"][0]["id"], study_only=False)
        self.do("ref_set", id=r["data"]["references"][0]["id"], study_only=True)
        self.no("only for study", "shelf_put", path=p, name="Free")

    def test_study_only_reaches_no_app(self):
        a = png(self.more / "a.png")
        r = self.do("ref_put", items=[{"path": str(a), "name": "Theirs"}])["data"]["references"][0]
        inside = next((self.shelf / "references").iterdir())
        other = self.game / "art/mine.png"
        other.parent.mkdir()
        shutil.copy(a, other)   # another name in another folder is still the same file
        for p in (a, inside, other):
            self.no("only for study", "shelf_put", path=str(p), name="Mine")
            self.no("only for study", "sheet_make", source={"frames": [str(p), str(p)]}, to="s.png")
            for args in ({"path": str(p)}, {"deep": [{"x": p.as_posix()}]}, {"url": p.as_uri()}):
                with self.assertRaises(Refused):
                    study.refuse_in(args)
        self.assertTrue(self.do("measure", False, pictures=[{"path": str(other)}])["ok"])
        self.do("ref_set", id=r["id"], take_out=True)
        self.assertNotIn("Theirs", self.do("ref_find", False)["text"])
        self.no("only for study", "shelf_put", path=str(other), name="Mine")

    def test_known_to_the_shelf_before(self):
        a = png(self.game / "a.png")
        self.do("shelf_put", path="a.png", name="Coin", source="x", licence="CC0")
        self.assertTrue(self.do("shelf_take", False, thing="Coin", app="easel")["ok"])
        self.do("ref_put", items=[{"path": str(a)}])
        with self.assertRaises(Refused) as e:
            self.do("shelf_take", False, thing="Coin", app="easel")
        self.assertIn("only for study", str(e.exception))

    def test_another_projects_library_counts(self):
        a = png(self.more / "Other/a.png")
        self.home(self.more, project=self.more / "Other")
        self.do("ref_put", items=[{"path": str(a)}])
        self.home(self.more)
        shutil.copy(a, self.game / "b.png")
        self.no("only for study", "shelf_put", path="b.png", name="B")

    def test_a_board_of_the_toolkit(self):
        b = self.more / "_boards/model/tower"
        png(b / "img/1.png", (9, 90, 9))
        png(b / "img/2.png", (90, 9, 9))
        png(self.more / "secret.png")
        put(b / "refs.json", {"pictures": [{"file": "img/1.png", "title": "Tower", "author": "Ann", "license": "cc-by", "source": "sketchfab", "page": "https://x.y/1"}, {"file": "img/2.png", "title": "Hut"}, {"file": "../../../secret.png", "title": "Out"}]})
        self.no("holds references", "sheet_make", source={"folder": str(b / "img")}, to="s.png")
        r = self.do("ref_put", folder=str(self.more / "_boards"), deep=True)
        got = {x["name"]: x for x in self.rows()}
        self.assertEqual(set(got), {"Tower", "Hut"})
        self.assertEqual((got["Tower"]["author"], got["Tower"]["licence"], got["Tower"]["link"], got["Tower"]["where"]), ("Ann", "cc-by", "https://x.y/1", "there"))
        self.assertEqual(got["Hut"]["licence"], "unknown")
        self.assertIn("1 with an unknown licence", r["text"])

    def test_a_torn_line_and_a_file_that_went(self):
        a = png(self.more / "a.png")
        r = self.do("ref_put", items=[{"path": str(a), "name": "Gone"}], leave=True)["data"]["references"][0]
        with open(self.shelf / "references.jsonl", "ab") as f:
            f.write(b'{"id": "ref-1", "na\n')
        a.unlink()
        got = self.do("ref_find", False)
        self.assertIn(r["id"], got["text"])
        self.assertFalse(got["ok"])
        self.assertIn("Gone", got["problems"][0])
        self.assertIn("1 references", " ".join(f(None)[0] for n, f in self.tools.asks("overarch", "health") if "desk" in n))

    def test_a_board_names_only_its_own_folder(self):
        b = self.more / "_boards/x"
        png(b / "ok.png")
        png(self.more / "out/f.jpg")
        png(self.more / "out/s.png")
        asked, real, stat = [], os.path.realpath, os.stat
        for way in ("//127.0.0.1/none/x", "\\\\127.0.0.1\\none\\x", "../../out", str(self.more / "out"), "C:out"):
            row = {"title": "R", "files": {"frames": way, "sheet": way + "/s.png"}}
            put(b / "refs.json", {"pictures": [{"file": "ok.png", "title": "Ok"}, {"file": way + "/s.png", "title": "Out"}], "clips": [row], "refs": [row]})
            note = lambda p, *a, **k: asked.append(str(p)) or real(p, *a, **k)  # noqa: E731, B023
            seen = lambda p, *a, **k: asked.append(str(p)) or stat(p, *a, **k)  # noqa: E731, B023
            with mock.patch("os.path.realpath", note), mock.patch("os.stat", seen):
                got = refs._board(b)
            self.assertNotIn("Out", [x["name"] for x in got or []], way)
            self.assertNotIn("out", [Path(x["path"]).parent.name for x in got or []], way)
        self.assertEqual([p for p in asked if p.replace("\\", "/").startswith("//127")], [])

    def test_no_folder_that_leads_elsewhere(self):
        png(self.more / "out/far.png")
        png(self.game / "in/near.png")
        subprocess.run(["cmd", "/c", "mklink", "/J", str(self.game / "in/way"), str(self.more / "out")], check=True, capture_output=True)
        rows, _ = refs._in_folder(self.game / "in", True)
        self.assertEqual([Path(x["path"]).name for x in rows], ["near.png"])


if __name__ == "__main__":
    unittest.main()
