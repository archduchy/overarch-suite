"Foley's tools on the real Foley:"
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]
import numpy as np  # noqa: E402

from link import folders, safe  # noqa: E402
from link.apps import foley  # noqa: E402
from link.tools import Tools  # noqa: E402
from test_formats import folder  # noqa: E402

RATE, NOW = 44100, 0x08000000
HEAD = 65536  # Foley compares files by their beginning first, so there has to be a sound on either side of this size
CC0, BY = "http://creativecommons.org/publicdomain/zero/1.0/", "https://creativecommons.org/licenses/by/4.0/"
PNG = b"\x89PNG"
MINE = """
import sys
from pathlib import Path
from app import store
lib = store.Library(Path(sys.argv[1]))
ids = [int(x) for x in sys.argv[2:]]
lib.star(ids[:1], True)
lib.coll_new("Doors", ids)
lib.close()
"""


def t(seconds):
    return np.arange(int(RATE * seconds)) / RATE


def sounds() -> dict:
    r = np.random.default_rng(1)
    knock = lambda s, hz: 0.7 * np.sin(2 * np.pi * hz * t(s)) * np.exp(-t(s) * 45) + 0.3 * r.normal(size=len(t(s))) * np.exp(-t(s) * 60)
    return {"doors/oak knock.wav": np.concatenate([np.zeros(RATE // 2), knock(0.6, 300), np.zeros(RATE // 4)]), "doors/pine knock.wav": knock(0.3, 420),
            "doors/temple bell.wav": 0.3 * sum(np.sin(2 * np.pi * f * t(1.5)) * np.exp(-t(1.5) * 2.5) for f in (2093, 5200)),
            "doors/stone slam.wav": knock(0.5, 120), "loose hum.wav": 0.4 * np.sin(2 * np.pi * 220 * t(1.0))}


def write(p: Path, x) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(p), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(RATE)
        w.writeframes((np.clip(x, -1, 1) * 32767).round().astype("<i2").tobytes())


def length(p) -> float:
    with wave.open(str(p)) as w:
        return w.getnframes() / w.getframerate()


def sha(p: Path) -> str:
    return hashlib.sha1(p.read_bytes()).hexdigest()


def files(*tops) -> dict:
    return {str(p): (p.stat().st_size, p.stat().st_mtime_ns) for top in tops for p in Path(top).rglob("*") if p.is_file()}


def python(home: Path, *args) -> str:
    r = subprocess.run([sys.executable, "-B", *map(str, args)], cwd=home, capture_output=True, text=True, encoding="utf-8", timeout=120, creationflags=NOW)
    if r.returncode:
        raise AssertionError(f"Foley's own code failed: {r.stdout[-600:]}{r.stderr[-1500:]}")
    return r.stdout


class Foley:
    """A Foley in a folder of its own, with its own Overarch. code: {word: another} changes its format everywhere in its code."""

    def __init__(self, b: "Bench", name: str, code=None, scan=True):
        self.b, self.home, self.over = b, b.top / name / "foley", b.top / name / "overarch"
        shutil.copytree(b.live / "app", self.home / "app", ignore=shutil.ignore_patterns("__pycache__", "page", "*.log"))
        for n in ("Foley.pyw", "version.json"):
            shutil.copy(b.live / n, self.home)
        for p in (self.home / "app").glob("*.py") if code else ():
            s = p.read_text("utf-8")
            for a, z in code.items():
                s = re.sub(rf"\b{a}\b", z, s)
            p.write_text(s, "utf-8")
        self.settings(b.settings)
        if scan:
            self.scan()
        (self.over / "link/apps").mkdir(parents=True)
        shutil.copy(foley.__file__, self.over / "link/apps")  # Tools asks there whether an app has tools of its own
        (self.over / "apps.json").write_text(json.dumps({"hub": {"name": "Overarch"}, "apps": [
            {"id": "foley", "name": "Foley", "about": "x", "folder": str(self.home), "run": [str(Path(sys.executable).with_name("pythonw.exe")), "Foley.pyw"], "version": {"file": "version.json", "key": "version"}}]}))
        self.called = set()
        self.take()

    def take(self):
        """The link works in one Overarch and one project at a time."""
        self.tools = Tools(self.over, project=str(self.b.game), way="cli")
        folders.begin(self.over, self.b.game, guarded=([], []))

    def settings(self, d: dict):
        (self.home / "settings.json").write_text(json.dumps(d), "utf-8")

    def scan(self) -> dict:
        end = json.loads(python(self.home, "-m", "app.scan", "--settings", self.home / "settings.json", "--data", self.home / "data", "--alone").splitlines()[-1])
        if end.get("end") not in ("done", "ok", "ready") and "say" in end:
            raise AssertionError(f"Foley's scan: {end}")
        return end

    def go(self, tool, **a) -> dict:
        self.called.add(tool)
        return self.tools.do("foley", tool, a, cancel=threading.Event())

    def id(self, words: str) -> str:
        found = re.findall(r"(?m)^- (\d+): ", self.go("search", text=words)["text"])
        if len(found) != 1:
            raise AssertionError(f"{words}: {found}")
        return found[0]


class Bench(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.live = folder("foley", "app", "scan.py")
        cls.top = Path(os.path.realpath(tempfile.mkdtemp(prefix="ovrealfoley-")))
        cls.addClassCleanup(shutil.rmtree, cls.top)
        cls.lib, cls.packs, cls.game = cls.top / "sounds", cls.top / "packs", cls.top / "projects/Game One"
        for name, x in sounds().items():
            write(cls.lib / name, x)
        with open(cls.lib / "doors/_manifest.csv", "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows([["id", "file", "name", "username", "license", "url", "tags"], ["1", "oak knock.wav", "Oak knock", "Anna", CC0, "https://freesound.org/s/1/", "door wood"],
                                     ["2", "pine knock.wav", "Pine knock", "Anna", CC0, "https://freesound.org/s/2/", "door wood"], ["3", "temple bell.wav", "Temple bell", "Bob", BY, "https://freesound.org/s/3/", "metal"],
                                     ["4", "stone slam.wav", "Stone slam", "Cleo", CC0, "https://freesound.org/s/4/", "door stone"]])
        from PIL import Image
        for p, color, size in (("kit/Textures/barrel bark.png", (120, 80, 40), (64, 32)), ("kit/Previews/barrel.png", (0, 200, 0), (48, 48)), ("odd/Textures/barrel lid.png", (9, 9, 9), (16, 16))):
            (cls.packs / p).parent.mkdir(parents=True, exist_ok=True)
            Image.new("RGB", size, color).save(cls.packs / p)
        (cls.packs / "kit/Models").mkdir()
        (cls.packs / "kit/Models/barrel.glb").write_bytes(b"glb barrel")
        (cls.packs / "kit/License.txt").write_text(f"License: (Creative Commons Zero, CC0)\n{CC0}")
        (cls.game / "assets").mkdir(parents=True)
        for n in ("oak knock", "pine knock", "temple bell"):
            shutil.copy2(cls.lib / f"doors/{n}.wav", cls.game / f"assets/{n}.wav")
        subprocess.run([shutil.which("ffmpeg"), "-v", "error", "-f", "lavfi", "-i", "color=c=navy:s=64x48:r=10:d=2", "-pix_fmt", "yuv420p", str(cls.game / "walk.mp4")], check=True, creationflags=NOW, timeout=60)
        up = lambda id, name, **more: {"kind": "audio", "asset_id": id, "title": name, "at": "2026-11-22 17:03:59", "sha1": "", "path": "", "games": [], "meta": {"upload": {"moderation": "approved", "name": name, "group": "5"}}, **more}
        rows = [up("111222333", "oakKnock", sha1=sha(cls.lib / "doors/oak knock.wav"), path="D:\\games\\mill\\clips\\oakKnock.wav", games=["mill"]),
                up("222333444", "pineKnock", sha1=sha(cls.lib / "doors/pine knock.wav"), path="D:\\games\\mill\\clips\\pineKnock.wav", games=["mill"]),
                up("333444555", "ringing", path=str(cls.game / "assets/temple bell.wav")),   # its content was not noted, its place was
                up("444555666", "nobody knows where it lay"),
                up("", "slam", path=str(cls.lib / "doors/stone slam.wav"), games=["game-one"])]   # taken into the list for a game, never uploaded
        cls.registry = cls.top / "registry.jsonl"
        cls.registry.write_text("\n".join(map(json.dumps, rows)) + '\n{"kind": "audio", broken\n', "utf-8")
        cls.settings = {"sources": [{"id": "sounds", "name": "Sounds", "folder": str(cls.lib)}, {"id": "packs", "name": "Packs", "folder": str(cls.packs)}],
                        "catalogues": {"registry": str(cls.registry)}, "projects": {"inside": str(cls.game.parent), "skip": []}, "cache_mb": 20}
        cls.secret = cls.top / "private.wav"
        write(cls.secret, sounds()["loose hum.wav"])

    def answers(self, f: Foley) -> None:
        """What Foley's list says comes out right. The test of a changed format runs this too, and there it has to fail."""
        text = lambda tool, **a: f.go(tool, **a)["text"]
        self.assertIn("1 found.", text("search", text="oak knock"))
        self.assertRegex(text("search", text="oak"), r"- \d+: Oak knock \(sound, 1\.[34] s\), .*CC0")
        self.assertIn("2 found.", text("search", text="wood", type="sound", licence="cc0", longest=5))
        oak, bell, hum = f.id("oak"), f.id("temple"), f.id("hum")
        said = text("item", id=int(bell))
        for x in ("author: Bob", "CC BY 4.0", "credit needed: yes", 'credit line: "Temple bell" by Bob, https://freesound.org/s/3/', "used in: Game One: ", "temple bell.wav"):
            self.assertIn(x, said)
        self.assertEqual(f.go("item", id=int(oak))["data"], {"id": int(oak), "file": (self.lib / "doors/oak knock.wav").as_posix(), "licence": f.go("item", id=int(oak))["data"]["licence"],
                                                            "licence_group": "cc0", "may_be_used": "yes", "credit_needed": False})
        self.assertIn("may it be used: no, its licence is unknown", text("item", id=int(hum)))


class Answers(Bench):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.f = Foley(cls, "one")
        cls.n = {w: cls.f.id(w) for w in ("oak", "pine", "temple", "slam", "hum")}
        python(cls.f.home, "-c", MINE, cls.f.home / "data", cls.n["oak"], cls.n["temple"])
        cls.before = files(cls.f.home, cls.lib, cls.packs)
        cls.given = files(cls.game)

    def setUp(self):
        self.go = self.f.go

    def tearDown(self):
        """SQLite itself puts two helper files beside a list that it reads: one with its locks and an empty one. Nothing else may change."""
        now, data = files(self.f.home, self.lib, self.packs), str(self.f.home / "data/index.db")
        now.pop(data + "-shm", None)
        self.assertEqual(now.pop(data + "-wal", (0,))[0], 0, "something was written into Foley's list")
        self.assertEqual(now, self.before, "Foley's folder or the library was changed")
        now = files(self.game)
        self.assertEqual({p: now.get(p) for p in self.given}, self.given, "a file of the game was changed")

    def no(self, tool, **a) -> str:
        with self.assertRaises(safe.Refused) as e:
            self.go(tool, **a)
        return str(e.exception)

    def inside(self, *some) -> None:
        for p in some:
            self.assertTrue(Path(p).is_file(), p)
            self.assertTrue(any(folders._under(os.path.realpath(p), str(top)) for top in (self.game, folders.out())), p)

    # ---- the list --------------------------------------------------------------------------------------------------------
    def test_the_list(self):
        self.answers(self.f)

    def test_health(self):
        self.assertEqual(foley.health(self.f.tools.app("foley")), ["1 line about a sound in the list of uploads can't be read, so an upload may be missing here."])

    def test_collections(self):
        self.assertEqual(self.go("collections")["text"], "- Starred: 1\n- Doors: 2")
        self.assertEqual(self.go("collections", collection="Doors")["text"], f"- {self.n['oak']}: Oak knock (sound)\n- {self.n['temple']}: Temple bell (sound)")
        self.assertEqual(self.go("collections", collection="None")["text"], "Nothing in it.")

    def test_assets(self):
        r = self.go("find_assets", text="barrel")
        self.assertEqual({(x["name"], x["type"], x["may_be_used"]) for x in r["data"]["assets"]}, {("barrel bark.png", "texture", "yes"), ("barrel.glb", "model", "yes")}, r["text"])
        self.assertIn("64x32", r["text"])
        self.assertIn("1 more we may not use are left out", r["text"])
        self.assertEqual(r["problems"], [])   # the model shows the picture its pack has of it
        self.inside(*r["images"])
        self.assertEqual(Path(r["images"][0]).read_bytes()[:4], PNG)
        self.assertIn("MAY NOT BE USED", self.go("find_assets", text="lid", all_licences=True, picture=False)["text"])
        self.assertEqual(len(self.go("find_assets", text="barrel", kind="model", to="sheets/barrels.png")["images"]), 1)
        self.inside(self.game / "sheets/barrels.png")

    # ---- what is in Roblox ------------------------------------------------------------------------------------------------
    def test_uploads(self):
        r = self.go("roblox_sounds")
        self.assertEqual({x["id"] for x in r["data"]["sounds"]}, {"111222333", "222333444", "333444555", "444555666"})
        self.assertIn("can't be read, so an upload may be missing here", r["text"])
        self.assertEqual([x["id"] for x in self.go("roblox_sounds", text="knock", game="mill", state="approved")["data"]["sounds"]], ["111222333", "222333444"])
        self.assertIn("is in Roblox already, don't upload it again:\n- 111222333", self.go("roblox_sounds", sound=self.n["oak"])["text"])

    def test_an_upload_of_a_copy(self):
        self.assertIn("A copy of Temple bell is in Roblox already:\n- 333444555", self.go("roblox_sounds", sound=self.n["temple"])["text"])

    def test_no_upload_is_invented(self):
        """In Foley's list a file named for a game has no place there, and the list of uploads has one whose place nobody noted."""
        self.assertIn("This file was not uploaded", self.go("roblox_sounds", sound=self.n["slam"])["text"])

    def test_ids_in_a_search(self):
        """A short file and one that is longer than the part Foley compares first."""
        self.assertGreater((self.lib / "doors/oak knock.wav").stat().st_size, HEAD)
        self.assertLess((self.lib / "doors/pine knock.wav").stat().st_size, HEAD)
        got = {x["name"]: x["roblox_id"] for x in self.go("find_sounds", text="door", measure=False)["data"]["sounds"]}
        self.assertEqual(got, {"Oak knock": "111222333", "Pine knock": "222333444", "Stone slam": None, "Temple bell": "333444555"})

    # ---- measuring and finding ---------------------------------------------------------------------------------------------
    def test_facts(self):
        r = self.go("sound_facts", sounds=[self.n["hum"], "assets/temple bell.wav"])
        hum, bell = r["data"]["sounds"]
        self.assertAlmostEqual(hum["pitch"], 220, delta=1)
        self.assertEqual((hum["seconds"], hum["may_be_used"], bell["may_be_used"]), (1.0, "no, its licence is unknown", "yes, with the credit line"))
        self.inside(*r["images"])
        self.assertIn("outside the folders I may use", self.no("sound_facts", sounds=[str(self.secret)]))

    def test_measuring_and_finding(self):
        self.go("sound_index", text="knock", minutes=1)
        r = self.go("sound_index", minutes=1)
        self.assertEqual(r["data"]["left"], 0, r["text"])
        self.assertIn("Measured so far: 5 of 5 sounds.", r["text"])
        self.assertEqual(self.go("sound_coverage")["data"], {"all": 5, "measured": 5, "left": 0, "unreadable": 0, "running": False})
        self.assertEqual(self.go("sound_index", minutes=1)["data"]["now"], 0)   # Foley's sizes and times are the files' own
        r = self.go("find_sounds", pitch_min=200, pitch_max=240, all_licences=True)
        self.assertEqual([x["name"] for x in r["data"]["sounds"]], ["loose hum.wav"])
        self.assertIn("MAY NOT BE USED", r["text"])
        self.assertNotIn("loose hum", self.go("find_sounds", mood="short", near=True)["text"])
        r = self.go("sounds_like", sound=self.n["pine"])
        self.assertEqual(r["data"]["sounds"][0]["name"], "Oak knock", r["text"])
        self.assertEqual(r["data"]["sounds"][0]["roblox_id"], "111222333")
        self.assertIn("used in: Game One", r["text"])
        self.assertIn("Temple bell", self.go("sounds_like", description="bright metallic ring")["text"].splitlines()[1])

    # ---- making --------------------------------------------------------------------------------------------------------------
    def papers(self, where: Path) -> dict:
        return json.loads((where / "sound-sources.json").read_text("utf-8"))["files"]

    def test_edit(self):
        r = self.go("sound_edit", sound=self.n["oak"], trim=True, to="made/knock.wav", layers=[{"sound": self.n["temple"], "at": 0.1, "gain_db": -12}])
        self.inside(r["data"]["file"])
        self.assertIn("Needs the credit line of: Temple bell", r["text"])
        self.assertEqual([x["name"] for x in self.papers(self.game / "made")["knock.wav"]["from"]], ["Oak knock", "Temple bell"])
        cut = self.go("sound_edit", sound=self.n["oak"], start=0.5, end=0.8)   # without `to`: the results folder
        self.inside(cut["data"]["file"])
        self.assertAlmostEqual(length(cut["data"]["file"]), 0.3, delta=0.01)

    def test_never_outside(self):
        for to in (self.lib / "new.wav", self.f.home / "data/new.wav", self.top / "new.wav", "../new.wav"):
            self.assertIn("outside the folders I may use", self.no("sound_edit", sound=self.n["oak"], to=str(to)))
            self.assertIn("outside the folders I may use", self.no("lay_sounds", sounds=[{"sound": self.n["oak"], "at": 0}], to=str(to)))
        for tool, a in (("match_loudness", {"sounds": [self.n["oak"], self.n["pine"]]}), ("variations", {"sound": self.n["oak"]})):
            self.assertIn("outside the folders I may use", self.no(tool, **a, to=str(self.lib)))
        self.assertIn("outside the folders I may use", self.no("sound_edit", sound=str(self.secret)))
        for tool, a in (("sound_edit", {"sound": self.n["hum"]}), ("variations", {"sound": self.n["hum"]}), ("lay_sounds", {"sounds": [{"sound": self.n["hum"], "at": 0}]})):
            self.assertIn("may not be used: its licence is unknown", self.no(tool, **a))

    def test_loudness(self):
        two = [self.n["oak"], self.n["pine"]]
        self.assertIn("Would bring 2 sounds to -20.0 LUFS", self.go("match_loudness", sounds=two, target=-20, dry_run=True)["text"])
        r = self.go("match_loudness", sounds=two, target=-20, to="even")
        self.inside(*(x["to"] for x in r["data"]["sounds"]))
        self.assertEqual(set(self.papers(self.game / "even")), {"oak knock.wav", "pine knock.wav"})
        again = self.go("match_loudness", sounds=["even/oak knock.wav", "even/pine knock.wav"], target=-20, dry_run=True)
        self.assertTrue(all(abs(x["gain"]) < 0.2 for x in again["data"]["sounds"]), again["text"])

    def test_variations(self):
        r = self.go("variations", sound=self.n["pine"], count=3, to="steps")
        self.assertEqual([Path(x).name for x in r["data"]["files"]], ["pine knock-v1.wav", "pine knock-v2.wav", "pine knock-v3.wav"])
        self.inside(*r["data"]["files"], *r["images"])
        self.assertEqual(len({Path(x).read_bytes() for x in r["data"]["files"]}), 3)

    def test_laying(self):
        r = self.go("lay_sounds", video="walk.mp4", sounds=[{"sound": self.n["pine"], "at": 0.5}, {"sound": self.n["temple"], "frame": 10}], to="walk loud.mp4")
        self.inside(r["data"]["file"])
        self.assertAlmostEqual(r["data"]["seconds"], 2, delta=0.1)
        self.assertRegex(r["text"], r"- 0\.50 .*pine knock\.wav\n- 1\.00 .*temple bell\.wav")
        r = self.go("lay_sounds", sounds=[{"sound": self.n["pine"], "frame": 15}], fps=30, length=1, to="track.wav")
        self.assertAlmostEqual(length(r["data"]["file"]), 1, delta=0.01)

    # ---- a game's moments ------------------------------------------------------------------------------------------------------
    def test_moments(self):
        r = self.go("sound_gaps_note", game="Game One", moments=[{"moment": "door opens", "sound": self.n["oak"]}, {"moment": "bell tower"}])
        self.assertIn("1 of 2 moments have no sound: bell tower", r["text"])
        self.assertEqual({x["moment"]: x["state"] for x in self.go("sound_gaps", game="Game One")["data"]["moments"]}, {"door opens": "draft", "bell tower": "missing"})
        self.assertIn("- Game One: 2 moments, 1 without a sound", self.go("sound_gaps")["text"])

    def test_zz_as_claude_asks_and_every_tool(self):
        """Runs last, after all the others of this class: the same way as a session's call, and no tool of the link was left out."""
        said, bad = self.f.tools.call("read_app", {"app": "foley", "tool": "search", "arguments": {"text": "oak"}}, threading.Event())
        self.assertFalse(bad)
        self.assertIn("Oak knock", said[1]["text"])
        with self.assertRaisesRegex(safe.Refused, "Use change_app for it"):
            self.f.tools.call("read_app", {"app": "foley", "tool": "sound_edit", "arguments": {"sound": self.n["oak"]}}, threading.Event())
        self.assertEqual(self.f.called, {x.name for x in self.f.tools.own("foley")})


class Changed(Bench):
    """A Foley of another format, and one that lacks something."""

    PLAIN = (("search", {"text": "oak"}), ("item", {"id": 1}), ("collections", {}), ("find_assets", {"text": "barrel"}), ("find_sounds", {"text": "oak"}), ("sounds_like", {"description": "short dark"}),
             ("sound_coverage", {}), ("sound_index", {"minutes": 1}), ("sound_facts", {"sounds": ["1"]}), ("sound_edit", {"sound": "1"}), ("variations", {"sound": "1"}),
             ("match_loudness", {"sounds": ["1", "2"]}), ("lay_sounds", {"sounds": [{"sound": "1", "at": 0}]}), ("roblox_sounds", {"sound": "1"}))

    def refused(self, f: Foley, *words, tools=PLAIN) -> None:
        """Every one of these tools says it in a plain sentence."""
        for tool, a in tools:
            with self.subTest(tool), self.assertRaises(safe.Refused) as e:
                f.go(tool, **a)
            said = str(e.exception)
            self.assertTrue(any(w in said for w in words), f"{tool}: {said}")
            self.assertNotRegex(said, r"Traceback|sqlite3|broke:|no such")

    def test_another_format_is_noticed(self):
        """Foley calls one column differently, everywhere in its code: the right answers of this file must not come any more."""
        self.answers(Foley(self, "same"))
        f = Foley(self, "renamed", {"grp": "lic_group"})
        with self.assertRaises((AssertionError, safe.Refused)):
            self.answers(f)
        self.assertIn("Foley's database has no files.grp", foley.health(f.tools.app("foley")))
        self.refused(f, "Foley has nothing of that kind yet.", tools=[x for x in self.PLAIN if x[0] not in ("item", "collections")])

    def test_never_looked_yet(self):
        self.refused(Foley(self, "new", scan=False), "Foley has not looked through this PC yet. Open it once.")

    def test_damaged(self):
        f = Foley(self, "damaged")
        (f.home / "data/index.db").write_bytes(b"not a database " * 400)
        self.refused(f, "Foley's list can't be read right now.")

    def test_settings(self):
        f = Foley(self, "settings")
        oak = f.id("oak")
        for what in (None, "{", "[]", '{"sources": 7}', '{"sources": [7, {"folder": 7}], "catalogues": 7}'):
            with self.subTest(what):
                p = f.home / "settings.json"
                p.unlink(missing_ok=True) if what is None else p.write_text(what, "utf-8")
                self.refused(f, "lies outside Foley's sources", "can't be read", tools=[("sound_facts", {"sounds": [oak]}), ("sound_edit", {"sound": oak})])
                self.refused(f, "is not where Foley's settings say", "can't be read", tools=[("roblox_sounds", {})])
                self.assertIn("Oak knock", f.go("search", text="oak")["text"])

    def test_files_that_are_gone(self):
        f = Foley(self, "gone")
        oak, pine = f.id("oak"), f.id("pine")
        for p in (self.lib / "doors/oak knock.wav", self.registry):
            away = p.with_name("away")
            p.rename(away)
            self.addCleanup(lambda away=away, p=p: away.rename(p))
        self.refused(f, "is not there any more. Foley has to scan again.", tools=[("sound_facts", {"sounds": [oak]}), ("sound_edit", {"sound": oak}), ("variations", {"sound": oak})])
        self.assertIn("is not there any more", " ".join(f.go("sound_facts", sounds=[oak, pine], picture=False)["problems"]))
        self.assertIn("So no Roblox ids are shown.", f.go("find_sounds", text="pine", measure=False)["text"])
        self.refused(f, "The list of uploads", tools=[("roblox_sounds", {})])


if __name__ == "__main__":
    unittest.main()
