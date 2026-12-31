"""Texts of a game: found in all kinds of files, and checked."""
import time
import unittest

from desk_base import Base, put
from link.desk import luau, spell, textread, texts
from link.safe import Refused

PLACE = """<roblox version="4"><Item class="ScreenGui"><Properties><string name="Name">Hud</string></Properties>
<Item class="TextLabel"><Properties><string name="Name">Small</string><string name="Text">Collect all the coins</string><float name="TextSize">20</float>
<UDim2 name="Size"><XS>0</XS><XO>60</XO><YS>0</YS><YO>24</YO></UDim2></Properties></Item>
<Item class="TextLabel"><Properties><string name="Name">Wide</string><string name="Text">&lt;b&gt;Play&lt;/b&gt;</string><bool name="RichText">true</bool><float name="TextSize">20</float>
<UDim2 name="Size"><XS>0.5</XS><XO>0</XO><YS>0</YS><YO>24</YO></UDim2></Properties></Item>
<Item class="TextLabel"><Properties><string name="Name">Bad</string><string name="Text">Oct 1 \u00e2\u20ac\u201c 5</string><bool name="TextScaled">true</bool></Properties></Item>
</Item></roblox>"""
LOC = "Key,Source,Context,Example,de\na,Buy {n} coins,,,{n} M\u00fcnzen kaufen\nb,Wave %d of %d,,,Welle %d\nc,Open the door,,,\nd,Jump over it,,,Jump over it\n"


class Texts(Base):
    def test_all_kinds_in_one_table(self):
        put(self.game / "t/p.rbxlx", PLACE)
        put(self.game / "t/loc.csv", LOC)
        put(self.game / "t/c.luau", 'return { a = { text = "Win a match" }, icon = "rbxassetid://12" }')
        put(self.game / "t/d.json", {"quests": [{"title": "Break the big wall"}]})
        r = self.do("texts_list", files=["t"], to="all.csv")
        for part in ("Collect all the coins", "Buy {n} coins", "Win a match", "Break the big wall", "Languages: de"):
            self.assertIn(part, r["text"])
        self.assertNotIn("rbxassetid", r["text"])
        self.assertIn("M\u00fcnzen", (self.game / "all.csv").read_text("utf-8-sig"))
        self.no("overwrite|exists|there", "texts_list", files=["t"], to="all.csv")

    def test_no_entities_from_a_place(self):
        put(self.game / "x.rbxlx", '<!DOCTYPE a [<!ENTITY e "boom">]><roblox><Item class="TextLabel"><Properties><string name="Text">&e;</string></Properties></Item></roblox>')
        self.no("DOCTYPE|entit|own names", "texts_check", files=["x.rbxlx"])

    def test_languages(self):
        put(self.game / "loc.csv", LOC)
        r = self.do("texts_check", False, files=["loc.csv"], checks=["languages"], languages=["fr"])
        self.assertEqual(r["data"]["missing"], {"de": 1, "fr": 4})
        got = {(x["id"].split(".")[-1].split(": ")[-1], x["language"]): x["wrong"] for x in r["data"]["languages"]}
        self.assertEqual(got[("c", "de")], "missing")
        self.assertIn("lacks %d", got[("b", "de")])
        self.assertIn("not translated", got[("d", "de")])
        self.assertNotIn(("a", "de"), got)

    @unittest.skipUnless(texts.fonts()[0], "Roblox's fonts are not on this PC")
    def test_width(self):
        put(self.game / "p.rbxlx", PLACE)
        r = self.do("texts_check", False, files=["p.rbxlx"], checks=["width"])
        self.assertEqual([x["text"] for x in r["data"]["width"]], ["Collect all the coins"])
        self.assertIn("TextScaled", r["text"])
        self.assertEqual(len(r["data"]["broken"]), 1)
        put(self.game / "c.luau", 'return { a = { text = "Win a match" }, b = { text = "Win a very long match" } }')
        r = self.do("texts_check", False, files=["c.luau"], checks=["width"], limits=[{"texts": "*text", "letters": 12}])
        self.assertEqual([x["text"] for x in r["data"]["width"]], ["Win a very long match"])

    @unittest.skipUnless(spell.load("en")[0], "no English word list on this PC")
    def test_spelling(self):
        put(self.game / "c.luau", 'return { a = { text = "Win a mtach against Tanjiru" }, b = { text = "Say hi to Tanjiru and <b>player_93x</b>" }, c = { text = "Pick your colour" } }')
        rows = {x["word"]: x["sort"] for x in self.do("texts_check", False, files=["c.luau"], checks=["spelling"])["data"]["spelling"]}
        self.assertEqual(rows, {"mtach": "wrong?", "Tanjiru": "own name?", "colour": "other English"})
        self.do("project_set", add_words=["Tanjiru"])
        rows = [x["word"] for x in self.do("texts_check", False, files=["c.luau"], checks=["spelling"])["data"]["spelling"]]
        self.assertNotIn("Tanjiru", rows)

    def test_doubled(self):
        put(self.game / "c.luau", 'return { a = { text = "Open the big crate" }, b = { text = "Open the big crates" }, c = { text = "Win now!" }, d = { text = "win now" }, e = { text = "TOP FIVE CLASS A" }, f = { text = "TOP FIVE CLASS B" } }')
        got = [(x["sort"], x["texts"]) for x in self.do("texts_check", False, files=["c.luau"], checks=["doubled"])["data"]["doubled"]]
        self.assertEqual(sorted(s for s, _ in got), ["almost the same", "differs only in signs, capitals or tags"])
        self.assertFalse(any("TOP" in t for _, x in got for t in x))

    def test_no_text_holds_it_up(self):
        t0 = time.monotonic()
        for s in ("a" + "A" * 5000 + " ", "Aa" * 3000 + " ", "A" * 5000 + "!", "_" * 5000 + "!"):
            textread.human(s)
        for s in ("%" + "0" * 30000, "%" + "1" * 30000 + "$", "{" * 30000):
            texts.HOLE.findall(s)
        for s in ("[[" * 20000, "--[[\n" * 20000, "[=[" * 20000, '"\\' * 20000):
            with self.assertRaises(Refused):
                luau.tokens(s)
        self.assertLess(time.monotonic() - t0, 5)

    def test_luau_as_before(self):
        s = "--[==[ a ]] b\n]==] local a = [[x\ny]] -- c\n--[ d\nlocal b = [=[ ]] ]=] .. `t{1}` .. 'q'"
        self.assertEqual([t.text for t in luau.tokens(s)], ["local", "a", "=", "[[x\ny]]", "local", "b", "=", "[=[ ]] ]=]", "..", "`t{1}`", "..", "'q'"])
        with self.assertRaisesRegex(Refused, "comment that begins in line 2"):
            luau.tokens("local a = 1\n--[[ open")

    def test_a_damaged_script_spoils_only_itself(self):
        put(self.game / "p.rbxlx", PLACE.replace("</Item></roblox>", '<Item class="ModuleScript"><Properties><string name="Name">M</string><string name="Source">return {[[</string></Properties></Item></Item></roblox>'))
        r = self.do("texts_list", files=["p.rbxlx"], scripts=True)
        self.assertIn("Collect all the coins", r["text"])
        self.assertIn("has no end", r["text"])

    def test_csv_says_what_excel_would_do(self):
        put(self.game / "d.json", {"quests": [{"title": "=HYPERLINK of a wall"}]})
        r = self.do("texts_list", files=["d.json"], to="a.csv")
        self.assertIn("=HYPERLINK of a wall", (self.game / "a.csv").read_text("utf-8-sig"))
        self.assertIn("Excel", r["text"])


if __name__ == "__main__":
    unittest.main()
