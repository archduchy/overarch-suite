'The project shelf, on made-up projects in a temp folder.'
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import wave
import zlib
import _winapi
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from link import folders, shelf  # noqa: E402
from link.safe import Refused, check  # noqa: E402
from link.shelfkit import hand, store as st  # noqa: E402
from link.tools import Tools  # noqa: E402

BY = {t.name: t for t in shelf.TOOLS}


def png(p: Path, colour=(200, 40, 40), size=(24, 16)) -> Path:
    raw = b"".join(b"\0" + bytes(colour) * size[0] for _ in range(size[1]))
    part = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", *size, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(raw)) + part(b"IEND", b""))
    return p


def wav(p: Path, n=400) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(p), "wb") as w:
        w.setparams((1, 2, 8000, 0, "NONE", ""))
        w.writeframes(b"\1\0" * n)
    return p


def put(p: Path, s: str) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(s, encoding="utf-8")
    return p


WRITER = """
import sys; sys.path.insert(0, sys.argv[1])
from pathlib import Path
from link import folders, shelf
folders.begin(Path(sys.argv[2]), sys.argv[3], guarded=([], []))
me = sys.argv[4]
for n in range(8):
    src = Path(sys.argv[3]).parent / "more" / f"{me}-{n}.wav"
    shelf.shelf_put(None, {"path": str(src), "name": "Step"}, None)
    shelf.shelf_put(None, {"path": str(src), "name": f"Own {me} {n}"}, None)
    shelf.shelf_colour_set(None, {"colours": [{"name": f"w{me}.c{n}", "value": f"#0000{n:02x}"}]}, None)
"""


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(os.path.realpath(tempfile.mkdtemp(prefix="ovshelf-test-")))
        self.over, self.game, self.more = self.tmp / "overarch", self.tmp / "My Game", self.tmp / "more"
        for d in (self.over, self.game, self.more):
            d.mkdir()
        put(self.over / "data/link/folders.json", json.dumps({"folders": [str(self.more)]}))
        folders.begin(self.over, self.game, guarded=([], []))
        self.shelf = self.game / "project-shelf"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def do(self, tool, **a):
        check(BY[tool].schema, a)
        return BY[tool].fn(None, a, None)

    def no(self, part, tool, **a):
        with self.assertRaises(Refused) as e:
            self.do(tool, **a)
        self.assertRegex(str(e.exception), part)

    def lines(self, name="shelf.jsonl"):
        return [json.loads(x) for x in (self.shelf / name).read_text("utf-8").splitlines()]


class Putting(Base):
    def test_a_copy_and_a_file_of_the_project(self):
        r = self.do("shelf_put", path=str(png(self.more / "coin.png")), name="Gold Coin", source="Kenney", licence="CC0", author="Kenney", app="easel", tags=["coin", "ui"])
        self.assertEqual((self.shelf / "pictures/gold-coin-v1.png").read_bytes(), (self.more / "coin.png").read_bytes())
        self.assertEqual((r["data"]["width"], r["data"]["height"], r["data"]["kind"]), (24, 16, "picture"))
        self.assertTrue((self.shelf / "README.txt").is_file())
        wav(self.game / "assets/hit.wav")
        r = self.do("shelf_put", path="assets/hit.wav", name="Hit")
        self.assertIn("not copied", r["text"])
        self.assertFalse((self.shelf / "sounds").exists())
        self.assertEqual(self.lines()[1]["file"], "assets/hit.wav")
        self.assertRegex(r["text"], "LICENCE UNKNOWN")
        self.assertNotIn("licence", self.lines()[1])
        self.assertIn("Note: Its source and licence are unknown", r["text"])
        self.assertEqual(r["problems"], [])
        self.assertEqual(r["data"]["licence"], "unknown")
        self.assertFalse(list(self.shelf.glob(".*.part")))

    def test_versions(self):
        a = png(self.more / "a.png")
        self.do("shelf_put", path=str(a), name="Coin", source="Kenney", licence="CC0")
        first = (self.shelf / "pictures/coin-v1.png").read_bytes()
        r = self.do("shelf_put", path=str(a), name="coin", tags=["round"])
        self.assertFalse(r["data"]["new"])
        self.assertEqual(r["data"]["tags"], ["round"])
        png(a, (0, 0, 255))
        r = self.do("shelf_put", path=str(a), name="COIN")
        self.assertEqual((r["data"]["version"], r["data"]["licence"]), (2, "unknown"))
        self.assertIn("Version 1 had source “Kenney”, licence “CC0”", r["text"])
        self.assertEqual((self.shelf / "pictures/coin-v1.png").read_bytes(), first)
        r = self.do("shelf_put", path=str(png(a, (0, 255, 0))), thing=r["data"]["thing"], as_before=True, licence="CC BY 4.0")
        self.assertEqual((r["data"]["version"], r["data"]["licence"], r["data"]["source"]), (3, "CC BY 4.0", "unknown"))
        r = self.do("shelf_put", thing="Coin", version=1, roblox_id="rbxassetid://123456789")
        self.assertEqual((r["data"]["version"], r["data"]["roblox_id"], r["data"]["licence"]), (1, "123456789", "CC0"))
        r = self.do("shelf_put", thing="Coin", version=1, licence="CC0 1.0")
        self.assertIn("licence was “CC0”", r["text"])
        self.assertEqual([t["version"] for t in self.do("shelf_look", thing="coin")["data"]["things"]], [3, 2, 1])
        self.no("no version 9", "shelf_take", thing="Coin", version=9)

    def test_refusals(self):
        big = self.more / "big.wav"
        with open(big, "wb") as f:
            f.truncate(st.COPY_CAP + 1)
        self.no("larger than 100 MB", "shelf_put", path=str(big), name="Big")
        self.no("no .exe", "shelf_put", path=str(put(self.more / "x.exe", "x")), name="X")
        self.no("empty", "shelf_put", path=str(put(self.more / "x.wav", "")), name="X")
        self.no("can't be a sound", "shelf_put", path=str(png(self.more / "a.png")), name="X", kind="sound")
        self.no("Say in `kind`", "shelf_put", path=str(put(self.more / "a.rbxm", "x")), name="X")
        self.no("Give a `name`", "shelf_put", path=str(self.more / "a.png"))
        self.no("no Roblox id", "shelf_put", path=str(self.more / "a.png"), name="A", roblox_id="abc")
        self.no("outside the folders", "shelf_put", path=str(wav(self.tmp / "else.wav")), name="X")
        self.no("facts to add", "shelf_put", thing="X")
        self.no("There is no “X”", "shelf_put", thing="X", licence="CC0")
        self.assertFalse((self.shelf / "shelf.jsonl").exists())
        self.assertFalse([p for p in self.shelf.rglob("*") if p.is_file() and p.name not in (".lock", "README.txt")])
        self.do("shelf_put", path=str(wav(self.more / "s.wav")), name="X")
        self.no("is a sound, and a.png", "shelf_put", path=str(self.more / "a.png"), thing="X")

    def test_odd_names(self):
        for n, name in enumerate(("CON", "Münze: gold/№1", "...", "../../up", "a" * 100, "GOLD coin", "gold-coin", "💥")):
            r = self.do("shelf_put", path=str(png(self.more / f"{n}.png", (n, 0, 0))), name=name)
            self.assertEqual(Path(r["data"]["path"]).parent, self.shelf / "pictures", name)
            self.assertEqual(r["data"]["version"], 1)
        self.assertEqual(len(list((self.shelf / "pictures").iterdir())), 8)
        self.assertEqual(len(self.do("shelf_look")["data"]["things"]), 8)
        self.assertEqual(self.do("shelf_put", path=str(png(self.more / "z.png", (9, 9, 9))), name="gold-coin")["data"]["version"], 2)

    def test_sound_sources_of_foley(self):
        wav(self.more / "mix.wav")
        put(self.more / "sound-sources.json", json.dumps({"files": {"mix.wav": {"from": [
            {"source": "Freesound", "licence": "CC0", "author": "Ann", "link": "https://example.org/1"}, {"source": "Sonniss", "licence": "unknown", "author": "Bo"}]}}}))
        r = self.do("shelf_put", path=str(self.more / "mix.wav"), name="Mix", author="me")
        self.assertEqual((r["data"]["source"], r["data"]["licence"], r["data"]["author"]), ("Freesound + Sonniss", "unknown", "me"))
        put(self.more / "sound-sources.json", '{"files": {"wav2')
        wav(self.more / "mix2.wav", 150)
        with mock.patch.object(shelf, "log") as log:
            r = self.do("shelf_put", path=str(self.more / "mix2.wav"), name="Mix two", author="me")
        self.assertNotIn("Freesound", json.dumps(r["data"]))
        self.assertIn("beside mix2.wav can't be read", log.call_args[0][0])

    def test_two_writers_lose_nothing(self):
        for me in "ab":
            for n in range(8):
                wav(self.more / f"{me}-{n}.wav", 100 + n + (me == "b") * 50)
        runs = [subprocess.Popen([sys.executable, "-c", WRITER, str(ROOT), str(self.over), str(self.game), me], stderr=subprocess.PIPE) for me in "ab"]
        for r in runs:
            err = r.communicate(timeout=100)[1]
            self.assertEqual(r.returncode, 0, err.decode())
        s = st.which()
        things = {t["name"]: t for t in s.things()}
        self.assertEqual([v["version"] for v in things["Step"]["versions"]], list(range(1, 17)))
        self.assertEqual((len(things), len(s.colours()), s.bad), (17, 16, []))
        self.assertTrue(all(s.look(v)[1] == "" for t in things.values() for v in t["versions"]))
        self.assertEqual(len(list((self.shelf / "sounds").iterdir())), 32)


class Trouble(Base):
    def test_damaged_lines(self):
        self.do("shelf_put", path=str(wav(self.more / "a.wav")), name="A")
        f = self.shelf / "shelf.jsonl"
        good = f.read_bytes()
        evil = {**json.loads(good), "thing": "s0001", "file": "../../secret.wav"}
        f.write_bytes(b"{broken\n" + good + json.dumps(evil).encode() + b"\n\xff\xfe\n" + b"[" * 5000 + b"\n" + b'{"do": "put", "thi')
        r = self.do("shelf_look")
        self.assertEqual([t["name"] for t in r["data"]["things"]], ["A"])
        said = " ".join(r["problems"])
        for n in (1, 3, 4, 5):
            self.assertIn(f"line {n},", said)
        self.assertNotIn("line 6", said)
        self.assertEqual(len(shelf.health(None)), 4)
        r = self.do("shelf_put", path=str(wav(self.more / "b.wav", 90)), name="B")
        self.assertEqual(r["problems"], [])
        self.assertIn("Note: shelf.jsonl, line 6, is damaged", self.do("shelf_put", thing="B", note="x")["text"] + r["text"])
        r = self.do("shelf_look")
        self.assertEqual({t["name"] for t in r["data"]["things"]}, {"A", "B"})
        self.assertIn("line 6", " ".join(r["problems"]))
        self.assertIn(b"{broken", f.read_bytes())

    def test_a_copy_without_its_line_is_not_written_over(self):
        self.do("shelf_put", path=str(wav(self.more / "a.wav")), name="A")
        put(self.shelf / "sounds/a-v2.wav", "older")
        r = self.do("shelf_put", path=str(wav(self.more / "a.wav", 99)), name="A")
        self.assertEqual(r["data"]["version"], 3)
        self.assertEqual((self.shelf / "sounds/a-v2.wav").read_text(), "older")

    def test_moved_and_changed(self):
        png(self.game / "art/coin.png")
        png(self.game / "art/gem.png", (1, 2, 3))
        a = self.do("shelf_put", path="art/coin.png", name="Coin")["data"]["thing"]
        self.do("shelf_put", path="art/gem.png", name="Gem")
        (self.game / "new").mkdir()
        os.rename(self.game / "art/coin.png", self.game / "new/taler.png")
        png(self.game / "art/gem.png", (30, 200, 100), (40, 20))
        r = self.do("shelf_look")
        self.assertIn("no longer at art/coin.png", r["text"])
        self.assertIn("art/gem.png was changed", r["text"])
        self.no("no longer at", "shelf_take", thing="Coin")
        self.assertIn("not the version on the shelf", " ".join(self.do("shelf_take", thing="Gem")["problems"]))
        r = self.do("shelf_used")
        self.assertIn(f"{a} “Coin”, version 1, moved: art/coin.png is now new/taler.png", r["text"])
        r = self.do("shelf_put", path="new/taler.png", thing="Coin")
        self.assertIn("new place is noted", r["text"])
        self.assertNotIn("no longer", self.do("shelf_look")["text"])
        r = self.do("shelf_put", path="art/gem.png", name="Gem")
        self.assertEqual(r["data"]["version"], 2)
        self.assertIn("art/gem.png holds version 2 now", self.do("shelf_look", thing="Gem")["text"])

    def test_links_do_not_lead_out(self):
        away = self.tmp / "away"
        wav(away / "secret.wav")
        _winapi.CreateJunction(str(away), str(self.game / "door"))
        self.no("outside the folders", "shelf_put", path="door/secret.wav", name="S")
        _winapi.CreateJunction(str(away), str(self.shelf))
        for tool, a in (("shelf_put", {"path": str(wav(self.more / "a.wav")), "name": "A"}), ("shelf_look", {}), ("shelf_colour_set", {"colours": [{"name": "a", "value": "#ffffff"}]})):
            self.no("outside the folders", tool, **a)
        self.assertEqual([p.name for p in away.iterdir()], ["secret.wav"])
        os.rmdir(self.shelf)
        self.do("shelf_put", path=str(self.more / "a.wav"), name="A")
        shutil.rmtree(self.shelf / "sounds")
        _winapi.CreateJunction(str(away), str(self.shelf / "sounds"))
        self.no("outside the folders", "shelf_put", path=str(wav(self.more / "b.wav", 50)), name="B")
        self.assertIn("can't be read", self.do("shelf_look")["text"])
        self.assertEqual([p.name for p in away.iterdir()], ["secret.wav"])
        self.assertFalse(list(self.shelf.glob(".*.part")))

    def test_which_shelf(self):
        r = self.do("shelf_put", project="Other Game", path=str(png(self.more / "a.png")), name="A", licence="CC0", source="x")
        self.assertIn("/data/link/shelf/other-game-", r["data"]["path"])
        self.assertNotEqual(st.which("Other Game").root, st.which("other-game").root)
        r = self.do("shelf_take", project="Other Game", thing="A", app="easel")
        self.assertIn("/data/link/out/", r["data"]["path"])
        self.assertEqual(folders.read_path(r["data"]["path"]).read_bytes(), (self.more / "a.png").read_bytes())
        self.no("Name it in `folder`", "shelf_used", project="Other Game")
        self.do("shelf_put", path=str(self.more / "a.png"), name="A")
        (self.game / "src/ui").mkdir(parents=True)
        self.assertEqual(st.which("src/ui").root, self.shelf)
        folders.begin(self.over, None, guarded=([], []))
        self.no("No project folder", "shelf_look")
        self.assertEqual((shelf.health(None), shelf.search(None, "a", None)), ([], []))
        tree = self.game / ".claude/worktrees/x"
        tree.mkdir(parents=True)
        folders.begin(self.over, tree, guarded=([], []))
        s = st.which()
        self.assertEqual((s.top, "throwaway copy" in s.note), (None, True))


class Looking(Base):
    def setUp(self):
        super().setUp()
        self.do("shelf_put", path=str(png(self.more / "a.png")), name="Coin", source="Kenney", licence="CC0", app="easel", tags=["gold"], link="https://example.org/a?b=1")
        self.do("shelf_put", path=str(wav(self.more / "a.wav")), name="Hit [x](http://bad)", source="Freesound", licence="CC BY 4.0", author="<b>Ann</b>")
        self.do("shelf_put", path=str(png(self.more / "b.png", (0, 9, 0), (300, 90))), name="Run", kind="sheet", app="easel")
        self.do("shelf_put", path=str(put(self.more / "i.svg", "<svg/>")), name="Icon", licence="Unknown", source="made here")

    def names(self, **a):
        return {t["name"] for t in self.do("shelf_look", **a)["data"]["things"]}

    def test_filters(self):
        self.assertEqual(self.names(words="gold cc0"), {"Coin"})
        self.assertEqual(self.names(app="Easel"), {"Coin", "Run"})
        self.assertEqual(self.names(kind="sound", words="ann"), {"Hit [x](http://bad)"})
        self.assertEqual(self.names(show="missing"), {"Run", "Icon"})
        self.assertEqual(self.names(words="nothing"), set())
        self.assertEqual(len(shelf.search(None, "coin", None)), 1)
        self.no("no page 2", "shelf_look", page=2)

    def test_sheet(self):
        os.remove(self.shelf / "sheets/run-v1.png")
        r = self.do("shelf_look", show="sheet", to="look.png")
        self.assertEqual([t["number"] for t in r["data"]["things"]], [1, 2, 3])
        self.assertEqual(r["images"], [(self.game / "look.png").as_posix()])
        self.assertGreater(folders.pixels(self.game / "look.png")[0], 900)
        self.no("is there already", "shelf_look", show="sheet", to="look.png")

    def test_credits(self):
        r = self.do("shelf_look", show="credits")
        self.assertIn("## CC0\n\n- Coin (picture), by an unknown author, from Kenney, <https://example.org/a?b=1>", r["text"])
        self.assertIn(r"- Hit \[x\]\(http://bad\) (sound), by \<b\>Ann\</b\>, from Freesound", r["text"])
        self.assertGreater(r["text"].index("## Licence unknown"), r["text"].index("## CC BY 4.0"))
        self.assertIn("2 things without a source or licence", r["text"])
        self.assertEqual(r["problems"], [])
        self.do("shelf_look", show="credits", to="CREDITS.txt")
        self.assertIn("Credits: My Game", (self.game / "CREDITS.txt").read_text("utf-8"))
        self.no("is there already", "shelf_look", show="credits", to="CREDITS.txt")
        self.no(r"\.md", "shelf_look", show="credits", to="CREDITS.exe")


class Used(Base):
    def test_places_and_outdated(self):
        a = self.do("shelf_put", path=str(png(self.more / "a.png")), name="Coin", roblox_id="1234567890")["data"]["thing"]
        self.do("shelf_put", path=str(png(self.more / "a.png", (5, 5, 5))), name="Coin", roblox_id="9876543210")
        wav(self.game / "snd/big hit.wav")
        self.do("shelf_put", path="snd/big hit.wav", name="Hit")
        self.do("shelf_put", path=str(wav(self.more / "q.wav", 70)), name="Quiet")
        shutil.copy(self.shelf / "pictures/coin-v1.png", self.game / "snd/renamed.png")
        put(self.game / "src/a.luau", "-- top\nlocal COIN = \"rbxassetid://1234567890\"\nlocal x = 91234567890\n")
        put(self.game / "src/b.json", '{"a": "../snd/BIG HIT.wav", "n": "see big%20hit.wav"}')
        put(self.game / "src/c.md", "The file big hit.wav, not xbig hit.wavy.\nid 9876543210")
        put(self.game / "node_modules/x.js", "1234567890")
        put(self.game / ".env", "1234567890")
        put(self.game / "p.rbxl", "x")
        put(self.game / "empty.lua", "")
        r = self.do("shelf_used")
        by = {(u["name"], u["version"]): u for u in r["data"]["used"]}
        self.assertEqual({(p["file"], p.get("line")) for p in by["Coin", 1]["places"]}, {("src/a.luau", 2), ("snd/renamed.png", None)})
        self.assertTrue(by["Coin", 1]["outdated"])
        self.assertEqual([(p["file"], p["line"]) for p in by["Coin", 2]["places"]], [("src/c.md", 2)])
        self.assertEqual([p["file"] for p in by["Hit", 1]["places"]], ["src/b.json", "src/b.json", "src/c.md"])
        self.assertIn("Quiet", r["text"].split("Not found: ")[1])
        self.assertIn("OUTDATED: version 1, the newest is 2", r["text"].split("\n")[1])
        self.assertIn("1 packed Roblox file", r["text"])
        r = self.do("shelf_used", thing=a, folder="src")
        self.assertEqual(sum(len(u["places"]) for u in r["data"]["used"]), 2)


    def test_a_large_file_is_read_in_windows(self):
        """Places at the edge of a window are found once, with their line."""
        self.do("shelf_put", path=str(png(self.more / "a.png")), name="Coin", roblox_id="1234567890")
        self.do("shelf_colour_set", colours=[{"name": "c", "value": "#aabbcc"}])
        edge, line = 1 << 20, b"x" * 63 + b"\n"
        raw = bytearray(line * (4 * edge // 64))
        for at, what in ((edge - 5, b"1234567890"), (2 * edge, b"1234567890"), (edge * 3 - 2, b"#abc"), (edge * 4 - 40, b"#AABBCC")):
            raw[at - 1:at + len(what) + 1] = b" " + what + b" "
        (self.game / "big.rbxlx").write_bytes(raw[:2 * edge - 100] + b"\n" + raw[2 * edge - 99:])
        r = self.do("shelf_used")
        want = [bytes(raw[:at]).count(b"\n") for at in (edge - 5, 2 * edge)]
        self.assertEqual([p["line"] for p in r["data"]["used"][0]["places"]], [want[0] + 1, want[1] + 2])
        r = self.do("shelf_colour_set", colours=[{"name": "c", "value": "#000000"}])
        self.assertEqual(len(r["data"]["old"]["#aabbcc"]), 2)


class Colours(Base):
    def test_round_trip(self):
        odd = "Gotham \"Bold\"; }</style>"
        self.do("shelf_colour_set", colours=[{"name": "rarity.rare", "value": "#3A7BD5", "note": "frames"}, {"name": "rarity.end", "value": "#FA0"}, {"name": "radius.card", "value": "8"},
                                             {"name": "space.gap", "value": "12px"}, {"name": "font.title", "value": odd}])
        self.assertEqual(self.do("shelf_colours")["data"]["colours"], {"rarity.rare": "#3a7bd5", "rarity.end": "#ffaa00", "radius.card": 8, "space.gap": "12px", "font.title": odd})
        got = json.loads(self.do("shelf_colours", form="list")["text"].split("\n")[0])
        self.assertEqual(got, ["#ffaa00", "#3a7bd5"])
        own = {x.name: x for x in Tools(ROOT, project=str(ROOT), way="cli").own("overarch")}
        folders.begin(self.over, self.game, guarded=([], []))
        check(own["palette"].schema, {"action": "lock", "colours": got})
        check(own["icon_check"].schema, {"rules": {"colours": got}})
        lua = self.do("shelf_colours", form="luau")["text"]
        self.assertIn('\t\t["end"] = Color3.fromHex("#ffaa00"),', lua)
        self.assertIn('title = "Gotham \\"Bold\\"; }</style>"', lua)
        self.do("shelf_colours", form="css", to="ui/c.css")
        css = (self.game / "ui/c.css").read_text("utf-8")
        self.assertIn("--rarity-rare: #3a7bd5;", css)
        self.assertIn("--space-gap: 12px;", css)
        self.assertNotIn("</style", css)
        self.do("shelf_colours", form="emboss", names=["rarity", "space.gap"], to="t.json")
        self.assertEqual(json.loads((self.game / "t.json").read_text("utf-8")), {
            "rarity": {"end": {"$type": "color", "$value": "#ffaa00"}, "rare": {"$type": "color", "$value": "#3a7bd5"}},
            "space": {"gap": {"$type": "dimension", "$value": {"value": 12, "unit": "px"}}}})
        self.no("There is no nope", "shelf_colours", names=["nope"])

    def test_a_change_keeps_and_finds_the_old_one(self):
        self.do("shelf_colour_set", colours=[{"name": "rarity.rare", "value": "#3a7bd5"}])
        put(self.game / "a.luau", "x = Color3.fromRGB(58, 123, 213)\ny = Color3.fromHex(\"3A7BD5\")\nz = Color3.fromRGB(58, 123, 21)")
        put(self.game / "b.css", "a { color: #3a7bd5; b: #3a7bd580; c: #3a7bd5e }")
        r = self.do("shelf_colour_set", colours=[{"name": "Rarity.Rare", "value": "#112233"}])
        self.assertRegex(r["text"], r"rarity.rare: #112233, was #3a7bd5 since .+[AP]M")
        self.assertIn("in 4 places of 2 text files", r["text"])
        self.assertEqual([(p["file"], p["line"]) for p in r["data"]["old"]["#3a7bd5"]], [("a.luau", 1), ("a.luau", 2), ("b.css", 1), ("b.css", 1)])
        self.assertEqual([x["value"] for x in self.lines("colours.jsonl")], ["#3a7bd5", "#112233"])
        self.assertRegex(self.do("shelf_colours", names=["rarity"])["text"], "#112233; before .*: #3a7bd5")
        self.assertIn("already", self.do("shelf_colour_set", colours=[{"name": "rarity.rare", "value": "#112233"}])["text"])
        self.no("value and a group", "shelf_colour_set", colours=[{"name": "rarity", "value": "#112233"}])
        self.no("no colour", "shelf_colour_set", colours=[{"name": "ok", "value": "#112233"}, {"name": "x", "value": "#12"}])
        self.assertEqual(len(self.lines("colours.jsonl")), 2)
        with self.assertRaises(Refused):
            self.do("shelf_colour_set", colours=[{"name": "a b", "value": "#112233"}])


class HandOver(Base):
    def test_rows_fit_the_apps_own_tools(self):
        """Overarch's own apps: the tool is there, it changes something or not as the row says, and it takes these arguments."""
        t = Tools(ROOT, project=str(ROOT), way="cli")
        for app, rows in hand.ROWS.items():
            for kinds, ends, to, tool, changes, args, note in rows:
                self.assertTrue(set(kinds) <= set(st.KINDS))
                if to in ("emboss", "blender", "armature"):   # their connectors are not part of this folder
                    continue
                own = {x.name: x for x in t.own(to)}
                self.assertIn(tool, own, app)
                self.assertEqual(own[tool].changes, changes, tool)
                check(own[tool].schema, hand._fill(args, "D:/x/a.png"))
        self.assertEqual(set(hand.ROWS) - set(hand.NO), set())

    def test_answers(self):
        self.do("shelf_put", path=str(png(self.more / "a.png")), name="Coin", licence="CC0", source="made here")
        r = self.do("shelf_take", thing="Coin")
        self.assertIn(f'- emboss `set_image_fill` {{"id": "<layer>", "image_path": "{r["data"]["path"]}"}}', r["text"])
        self.assertIn("the owner's step", self.do("shelf_take", thing="Coin", app="inkwell")["text"])
        self.do("shelf_put", thing="Coin", roblox_id="123456789")
        self.assertEqual(self.do("shelf_take", thing="Coin", app="inkwell")["data"]["ways"][0]["arguments"]["props"], {"Texture": "rbxassetid://123456789"})
        for app in ("armature", "keystone", "marquee"):
            r = self.do("shelf_take", thing="Coin", app=app)
            self.assertEqual(r["data"]["ways"], [])
            self.assertIn("no tool", r["text"])
        self.do("shelf_put", path=str(put(self.more / "f.ttf", "x")), name="Font")
        for app in hand.APPS:
            self.assertEqual(self.do("shelf_take", thing="Font", app=app)["data"]["ways"], [], app)


if __name__ == "__main__":
    unittest.main()
