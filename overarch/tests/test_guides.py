"""The guides say what is true: each app has one, each says what works only in the app's window, and every tool named in one really exists."""
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
from link import armature, emboss, shared  # noqa: E402
from link.tools import Tools  # noqa: E402

T = Tools(HERE.parent)
GUIDES = {f.stem: f.read_text(encoding="utf-8") for f in (HERE.parent / "link" / "guides").glob("*.md")}
ABOUT_NO_APP = {*shared.TOPICS, "news"}  # about a kind of file, or what is new: there is no window to speak of
CONNECTOR = {"apps", "open_app", "close_app", "app_tools", "read_app", "change_app"}
PASSED = {"emboss": emboss.READS | emboss.CHANGES, "armature": armature.READS | armature.CHANGES}
HEAD = "## Only in the window"
# What else stands in `these marks` and looks like a tool's name: fields of an answer or a file, parts of an input. A word nobody uses any more fails too.
WORDS = {
    "armature": "frames from marker name pin props pull shake stop t to weapon where",
    "commons": "at",
    "easel": "area bend blend clip cup drift ease end erase fill fold front layer layer_b like opacity picture pivot scale shade_from smudge spin start stroke turn twist via view wave waves",
    "emboss": "agent_name designs document_id dropped formula not_shown not_written page_id path transparent",
    "news": "batch serve",
    "overarch": "cells data key ok plus problems serve",
    "formats": "a c characters concepts date day duration_ms e f factions facts files fl folder_notes folders frame id ignored img influence initial inputs is items k length line location mentioned name "
               "new next note null o objs ok parent pics places places_note pov precomp problems quote quotes relationships root schema section shape src st stands starts state statics summary systems t take "
               "text title tracks tx u universe v w weapon x y z zoom also about answers camera changes file h look start",
}


def names(id: str) -> set:
    return set(PASSED[id]) if id in PASSED else {t.name for t in T.own(id)}


def inputs(schema, found: set) -> set:
    """Every name an input has, at any depth."""
    if isinstance(schema, dict):
        for k, v in schema.items():
            if k == "properties":
                found |= set(v)
            inputs(v, found)
    elif isinstance(schema, list):
        for v in schema:
            inputs(v, found)
    return found


def section(text: str, head: str = HEAD) -> str:
    m = re.search(rf"^{re.escape(head)}\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    return m[1].strip() if m else ""


APPS = {a.id for a in T.every()}
OWN = {id: names(id) for id in APPS}


def unknown(guide: str, text: str) -> tuple[set, set]:
    """(names that no tool has, words of WORDS that aren't in the guide)."""
    app = guide if guide in APPS else "overarch"
    plain = re.sub(r"```.*?```", "", text, flags=re.S)
    named = set(re.findall(r"`([a-z][a-z0-9]*(?:_[a-z0-9]+)*)`", plain)) | set(re.findall(r'"tool": *"(\w+)"', plain))
    words = set(WORDS.get(guide, "").split())
    fields = set() if guide in PASSED else {n for t in T.own(app) for n in inputs(t.schema, set())}
    tools = CONNECTOR | OWN["overarch"] | (set().union(*OWN.values()) if guide in ABOUT_NO_APP else OWN[app])
    return named - tools - APPS - ABOUT_NO_APP - fields - words, words - named


class Guides(unittest.TestCase):
    def test_each_app_has_one(self):
        self.assertEqual(APPS, set(GUIDES) - ABOUT_NO_APP)
        self.assertLessEqual(ABOUT_NO_APP, set(GUIDES))

    def test_only_in_the_window(self):
        for id in sorted(APPS):
            with self.subTest(id):
                self.assertEqual(GUIDES[id].count(f"\n{HEAD}\n"), 1)
                said = section(GUIDES[id])
                self.assertGreaterEqual(len(re.findall(r"(?m)^- ", said)), 3)
                self.assertLessEqual(len(said.splitlines()), 18)  # complete, but short
                self.assertLess(len(said), 2200)
        for id in sorted(ABOUT_NO_APP):
            self.assertNotIn(HEAD, GUIDES[id])

    def test_tools_exist(self):
        for guide, text in sorted(GUIDES.items()):
            with self.subTest(guide):
                self.assertEqual(unknown(guide, text), (set(), set()))
        self.assertEqual(set(WORDS) - set(GUIDES), set())

    def test_a_made_up_tool_is_found(self):
        self.assertEqual(unknown("tether", "`status` and `turn_on`")[0], {"turn_on"})
        self.assertEqual(unknown("emboss", 'read_app {"app": "emboss", "tool": "draw_all"}')[0], {"draw_all"})
        self.assertEqual(unknown("keystone", "`usage`")[0], {"usage"})  # another app's tool isn't Keystone's
        self.assertEqual(section("# A\n## Other\n- x\n"), "")

    def test_guides_are_within_reach(self):
        guide = next(t for t in shared.make(T) if t.name == "guide")
        for id in GUIDES:
            with self.subTest(id):
                if id != "news":  # that one is the tool news
                    self.assertIn(GUIDES[id].splitlines()[0], guide.fn(T.app("overarch"), {"app": id}, None))
        for topic in shared.TOPICS:
            self.assertIn(topic, guide.about + str(guide.schema))
            self.assertIn(f"`{topic}`", GUIDES["overarch"])


if __name__ == "__main__":
    unittest.main()
