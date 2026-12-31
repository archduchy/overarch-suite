"""The blind look: nothing in it says what is meant, and the answers are compared and kept."""
import json
import re
import unittest
from pathlib import Path
from unittest import mock

from desk_base import Base, png
from link.desk import blind


class Blind(Base):
    def make(self, **more):
        png(self.game / "art/SecretChest.png", (180, 120, 30), (32, 32), b"Title\0Secret chest of My Game")
        png(self.game / "art/BlueSword.png", (30, 30, 200), (900, 600))
        return self.do("blind_make", pictures=[{"path": "art/SecretChest.png", "meant": "wooden treasure chest", "also": ["loot box"]}, {"path": "art/BlueSword.png", "meant": "sword"}], **more)

    def test_nothing_tells(self):
        r = self.make()
        said = r["data"]["order"]
        for word in ("chest", "sword", "secret", "my game", "treasure", "art/"):
            self.assertNotIn(word, said.lower())
        for f in r["data"]["pictures"]:
            raw = Path(f).read_bytes()
            self.assertNotIn(b"Secret", raw)
            self.assertNotIn(b"tEXt", raw)
            self.assertRegex(f, r"/data/link/out/[^/]+/look-?[0-9a-f-]*/[AB]\.png$")
        self.assertIn(said, r["text"])
        for k, q in blind.QUESTIONS:
            self.assertIn(q, said)

    def test_the_order_is_random(self):
        seen = set()
        two = json.dumps({"got": [{"size": [1, 1], "moving": False}] * 2})
        with mock.patch.object(blind, "run", return_value=two), mock.patch.object(blind.pics, "_move"):
            for _ in range(40):
                seen.add(tuple(p["meant"] for p in blind._load(self.make()["data"]["look"])["pictures"]))
        self.assertEqual(len(seen), 2)

    def test_answers(self):
        r = self.make()
        id, by = r["data"]["look"], {p["meant"]: p["name"] for p in blind._load(r["data"]["look"])["pictures"]}
        say = lambda chest, sword: json.dumps({"look": id, "answers": [{"picture": by["wooden treasure chest"], "what": chest, "first": "the lid", "wrong": "nothing", "sure": 4}, {"picture": by["sword"], "what": sword, "first": "blue", "wrong": "too dark", "sure": 2}]})
        got = self.do("blind_answers", answers="Here it is:\n```json\n" + say("Wooden chests with treasures", "a fish") + "\n```", helper="one")
        self.assertEqual({a["meant"]: a["verdict"] for a in got["data"]["answers"]}, {"wooden treasure chest": "seen", "sword": "not seen"})
        got = self.do("blind_answers", answers=say("a chest", "the secret sword"))
        self.assertEqual({a["meant"]: a["verdict"] for a in got["data"]["answers"]}, {"wooden treasure chest": "partly", "sword": "seen"})
        self.assertRegex(got["text"], "Careful.*secret")
        self.assertIn("1 of 2 saw it", self.do("blind_look", False, look=id)["text"])
        self.assertIn(id, self.do("blind_look", False)["text"])
        self.no("kept already", "blind_answers", answers=say("a chest", "the secret sword"))
        self.no("not the JSON", "blind_answers", answers="I think it is a chest", look=id)
        self.no("one of the pictures", "blind_answers", answers=json.dumps({"look": id, "answers": [{"picture": "Z"}]}))

    def test_words(self):
        self.assertEqual(blind.compare("sword", ["blade"], "a glowing blade")[0], "seen")
        self.assertEqual(blind.compare("fire wolf", [], "A wolf")[0], "partly")
        self.assertEqual(blind.compare("cup", [], "a cupboard")[0], "not seen")
        self.assertEqual(blind.compare("leaf", [], "green leaves")[0], "seen")
        self.assertIsNone(re.search("look-[0-9a-f]{8}", self.tmp.as_posix()))


if __name__ == "__main__":
    unittest.main()
