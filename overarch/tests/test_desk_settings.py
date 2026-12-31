"""The project's settings: one file for all sessions, and no way to more folders or commands."""
import json
import unittest

from desk_base import Base, put


class Settings(Base):
    def test_set_and_look(self):
        (self.game / "art").mkdir()
        self.do("shelf_colour_set", colours=[{"name": "ui.back", "value": "#102030"}])
        self.do("project_set", title="Tower", folders=[{"name": "art", "path": "art"}, {"name": "packs", "path": str(self.more)}], languages=["de", "es_ES"], add_words=["Kunai"], styles=[{"name": "button", "font": "Fredoka One", "size": 20, "background": "ui.back"}])
        self.do("project_set", about="A game", styles=[{"name": "button", "corner": 8}])
        d = json.loads((self.shelf / "project.json").read_text("utf-8"))
        self.assertEqual(d["folders"]["art"], "art")
        self.assertEqual(d["languages"], ["de", "es-es"])
        self.assertEqual(d["styles"]["button"], {"font": "Fredoka One", "size": 20, "background": "ui.back", "corner": 8})
        r = self.do("project_look", False)
        for part in ("Tower", "A game", "Kunai", "ui.back (#102030)", (self.game / "art").as_posix(), self.more.as_posix(), "es-es"):
            self.assertIn(part, r["text"])
        self.assertEqual(r["data"]["colours"], {"ui.back": "#102030"})
        self.do("project_set", drop_words=["Kunai"], drop_folders=["packs"])
        self.assertNotIn("Kunai", self.do("project_look", False)["text"])

    def test_no_more_rights(self):
        out = self.tmp / "closed"
        out.mkdir()
        self.no("outside the folders", "project_set", folders=[{"name": "x", "path": str(out)}])
        put(self.shelf / "project.json", {"folders": {"x": str(out)}})
        r = self.do("project_look", False)
        self.assertFalse(r["data"]["folders"]["x"]["usable"])
        self.assertIn("can not be used", r["text"])
        self.no("no .?simulators|has no", "project_set", simulators={})
        self.no("Overarch|outside|closed", "project_set", folders=[{"name": "x", "path": str(self.over)}])

    def test_a_broken_file_is_not_replaced(self):
        for raw in ("{ nope", "[]", '{"words": "x"}'):
            p = put(self.shelf / "project.json", raw)
            self.no("by hand|has to hold", "project_set", title="T")
            self.assertEqual(p.read_text("utf-8"), raw)

    def test_an_unknown_part_stays(self):
        put(self.shelf / "project.json", {"title": "A", "later": {"x": 1}})
        self.do("project_set", title="B")
        self.assertEqual(json.loads((self.shelf / "project.json").read_text("utf-8")), {"title": "B", "later": {"x": 1}})

    def test_colour_has_to_be_there(self):
        self.no("no colour on the shelf", "project_set", styles=[{"name": "b", "colour": "gold"}])


if __name__ == "__main__":
    unittest.main()
