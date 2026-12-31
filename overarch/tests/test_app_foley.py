"Foley's tools:"
import _winapi
import json
import os
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import wave
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import numpy as np  # noqa: E402

from link import folders, safe, small  # noqa: E402
from link.apps import foley, foley_measure as fm, foley_store as st, foley_words as fw  # noqa: E402

RATE = 44100
T = {t.name: t for t in foley.TOOLS}


def write(p: Path, x, rate=RATE):
    p.parent.mkdir(parents=True, exist_ok=True)
    x = np.asarray(x, float)
    x = x[:, None] if x.ndim == 1 else x
    with wave.open(str(p), "wb") as w:
        w.setnchannels(x.shape[1])
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(x, -1, 1) * 32767).round().astype("<i2").tobytes())


def t(seconds):
    return np.arange(int(RATE * seconds)) / RATE


def sounds() -> dict:
    r = np.random.default_rng(1)
    s = np.sin(2 * np.pi * 440 * t(1.0))
    dull = np.convolve(r.normal(size=len(t(0.25))), np.ones(12) / 12, "same")
    knock = np.sin(2 * np.pi * 500 * t(0.25)) * np.exp(-t(0.25) * 45) + 0.9 * dull * np.exp(-t(0.25) * 60)
    bell = sum(np.sin(2 * np.pi * f * t(2)) * np.exp(-t(2) * 2.5) for f in (2093, 5200, 8100)) / 3
    env = np.sin(np.pi * t(0.8) / 0.8) ** 2
    return {"sine tone.wav": 0.5 * s, "white noise.wav": 0.2 * r.normal(size=RATE), "click tick.wav": np.concatenate([[0.9, -0.8, 0.5, -0.2], np.zeros(400)]),
            "late knock.wav": np.concatenate([np.zeros(RATE // 2), 0.7 * knock, np.zeros(RATE // 4)]), "wood knock.wav": 0.7 * knock, "metal bell.wav": 0.6 * bell,
            "air whoosh.wav": 1.2 * env * np.convolve(r.normal(size=len(env)), np.ones(30) / 30, "same"), "good loop.wav": 0.4 * np.sin(2 * np.pi * 220 * t(2.0)), "bad loop.wav": 0.4 * np.sin(2 * np.pi * 220.3 * t(1.0) + 0.9),
            "opposite sides.wav": np.stack([0.4 * s, -0.4 * s], 1), "both sides.wav": np.stack([0.4 * s, 0.4 * s], 1), "nothing.wav": np.zeros(RATE // 2),
            "quiet knock.wav": 0.07 * knock, "bought knock.wav": 0.5 * knock}


def here(cmd, cwd, seconds, feed="", cancel=None, env=None, memory=None):
    """The child's work in this process, which saves starting Python and numpy 40 times. Facts uses the real child."""
    sys.path.insert(0, str(Path(st.__file__).parent))
    import foley_worker
    return foley_worker.answer(json.loads(feed))


class Base(unittest.TestCase):
    CHILD = False

    @classmethod
    def setUpClass(cls):
        st.run = safe.run if cls.CHILD else here
        cls.top = Path(tempfile.mkdtemp(prefix="ovfoley-"))
        cls.home, cls.lib, cls.proj = cls.top / "foley", cls.top / "library", cls.top / "project"
        (cls.home / "data").mkdir(parents=True)
        cls.proj.mkdir()
        db = sqlite3.connect(cls.home / "data/index.db")
        db.executescript("""CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT UNIQUE COLLATE NOCASE, source, dir, name, ext, type, size, mtime, seconds, width, height, title DEFAULT '', tags DEFAULT '', author DEFAULT '',
          url DEFAULT '', lic DEFAULT '', grp DEFAULT 'unknown', lic_from DEFAULT '', lic_note DEFAULT '', lead DEFAULT 1, pic INTEGER, packpic INTEGER, hidden DEFAULT 0);
          CREATE VIRTUAL TABLE words USING fts5(title, name, tags, folder, author); CREATE TABLE uses(file, project, path, kind); CREATE TABLE hashes(path TEXT PRIMARY KEY COLLATE NOCASE, size, mtime, sha1);""")
        cls.id = {}
        for i, (name, x) in enumerate(sounds().items(), 1):
            p = cls.lib / name
            write(p, x)
            cls.id[p.stem] = str(i)
            grp, lic = ("unknown", "") if "bought" in name else ("credit", "CC BY 4.0") if "bell" in name else ("cc0", "CC0")
            db.execute("INSERT INTO files(id,path,source,dir,name,ext,type,size,mtime,seconds,author,lic,grp) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                       (i, str(p), "library", "", name, ".wav", "sound", p.stat().st_size, p.stat().st_mtime_ns, len(x) / RATE, "Ann", lic, grp))
            db.execute("INSERT INTO words(rowid,title,name,tags,folder,author) VALUES(?,?,?,?,?,?)", (i, "", name, "", "", "Ann"))
        from PIL import Image
        Image.new("RGBA", (64, 40), (200, 30, 30, 255)).save(cls.lib / "oak.png")
        for i, n, ty, pic, grp in ((100, "oak.png", "texture", None, "cc0"), (101, "oak.fbx", "model", 100, "cc0"), (102, "oak bought.png", "texture", None, "other")):
            db.execute("INSERT INTO files(id,path,source,dir,name,ext,type,size,mtime,pic,lic,grp) VALUES(?,?,?,?,?,?,?,1,1,?,?,?)", (i, str(cls.lib / n), "library", "", n, Path(n).suffix, ty, pic, "CC0", grp))
            db.execute("INSERT INTO words(rowid,title,name,tags,folder,author) VALUES(?,?,?,?,?,?)", (i, "", n, "", "", ""))
        copy = cls.proj / "sounds/knock copy.wav"
        copy.parent.mkdir()
        shutil.copy(cls.lib / "bought knock.wav", copy)
        db.execute("INSERT INTO uses VALUES(?,?,?,?)", (int(cls.id["bought knock"]), "My game", str(copy), "copy"))
        db.execute("INSERT INTO uses VALUES(?,?,?,?)", (int(cls.id["wood knock"]), "My game", "x", "copy"))
        db.execute("INSERT INTO hashes VALUES(?,1,1,?)", (str(cls.lib / "wood knock.wav"), st.sha1(str(cls.lib / "wood knock.wav"))))
        db.commit()
        db.close()
        reg = cls.top / "registry.jsonl"
        up = [{"kind": "audio", "asset_id": "111222333", "title": "woodKnock", "sha1": st.sha1(str(cls.lib / "wood knock.wav")), "path": "D:\\games\\mygame\\clips\\woodKnock.ogg", "at": "2026-11-22 17:03:59",
               "meta": {"upload": {"moderation": "approved", "name": "woodKnock", "group": "5"}}},
              {"kind": "audio", "asset_id": "444555666", "title": "bellRing", "sha1": "x", "path": "D:\\games\\other\\bellRing.ogg", "at": "2026-11-23", "meta": {"upload": {"moderation": "reviewing"}}}, {"kind": "model", "asset_id": "9"}]
        reg.write_text("\n".join(json.dumps(u) for u in up) + "\nbroken\n", "utf-8")
        (cls.home / "settings.json").write_text(json.dumps({"sources": [{"id": "l", "folder": str(cls.lib)}], "catalogues": {"registry": str(reg)}}), "utf-8")
        cls.app = SimpleNamespace(id="foley", name="Foley", folder=cls.home, python=True, exe=Path(sys.executable), missing=lambda: "")
        folders.begin(cls.top / "over", cls.proj, guarded=([], []))
        cls.before = {p: (p.stat().st_size, p.stat().st_mtime_ns) for p in [*cls.lib.rglob("*"), *cls.home.rglob("*")]}

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.top, ignore_errors=True)

    def go(self, tool, **a):
        safe.check(T[tool].schema, a)
        r = T[tool].fn(self.app, a, threading.Event())
        return {"text": r} if isinstance(r, str) else r

    def no(self, tool, **a) -> str:
        with self.assertRaises(safe.Refused) as e:
            self.go(tool, **a)
        return str(e.exception)

    def facts(self, *names) -> dict:
        r = self.go("sound_facts", sounds=[self.id[n] for n in names], picture=False)
        return dict(zip(names, r["data"]["sounds"]))


class Facts(Base):
    CHILD = True

    def test_numbers(self):
        m = self.facts("sine tone", "white noise", "click tick", "late knock", "wood knock", "metal bell", "good loop", "bad loop", "opposite sides", "both sides", "nothing", "air whoosh")
        s = m["sine tone"]
        self.assertAlmostEqual(s["pitch"], 440, delta=2)
        self.assertAlmostEqual(s["bright"], 440, delta=40)
        self.assertLess(s["noise"], 0.1)
        self.assertAlmostEqual(s["peak"], -6.0, delta=0.1)
        self.assertAlmostEqual(s["rms"], -9.0, delta=0.1)
        self.assertIn("A4", s["words"])
        self.assertGreater(m["white noise"]["noise"], 0.9)
        self.assertIsNone(m["white noise"]["pitch"])
        self.assertGreater(m["white noise"]["bright"], 8000)
        self.assertIn("click", m["click tick"]["words"])
        self.assertAlmostEqual(m["late knock"]["lead"], 0.5, delta=0.005)
        self.assertGreater(m["late knock"]["tail"], 0.25)
        self.assertLess(m["wood knock"]["attack"], 0.015)
        self.assertIn("knock", m["wood knock"]["words"])
        self.assertIn("no ring", m["wood knock"]["words"])
        self.assertGreater(m["metal bell"]["ring"], 0.8)
        self.assertIn("metal-like", m["metal bell"]["words"])
        self.assertGreater(m["air whoosh"]["attack"], 0.1)
        self.assertIn("whoosh", m["air whoosh"]["words"])
        self.assertEqual(fw.seam(m["good loop"])[0], 0)
        self.assertIn("clicks at the seam", fw.seam(m["bad loop"])[1])
        self.assertAlmostEqual(m["opposite sides"]["width"], 2, delta=0.01)
        self.assertEqual(m["both sides"]["width"], 0)
        self.assertAlmostEqual(m["opposite sides"]["pitch"], 440, delta=2)
        self.assertTrue(m["nothing"]["silent"])

    def test_loudness_is_the_standard_one(self):
        p = self.proj / "ref.wav"   # BS.1770: a 997 Hz tone at 0 dBFS on one side is -3.01 LUFS
        write(p, np.stack([np.sin(2 * np.pi * 997 * t(3)) * 0.5, np.zeros(3 * RATE)], 1))
        r = self.go("sound_facts", sounds=["ref.wav"], picture=False)
        self.assertAlmostEqual(r["data"]["sounds"][0]["lufs"], -3.01 - 6.02, delta=0.1)
        self.assertIn("ask who made", r["text"])

    def test_picture_and_problems(self):
        r = self.go("sound_facts", sounds=[self.id["wood knock"], "99999", self.id["nothing"]], to="look.png")
        self.assertEqual(len(r["problems"]), 1)
        from PIL import Image
        with Image.open(self.proj / "look.png") as im:
            self.assertGreater(im.width, 1000)
        self.assertEqual(len(r["images"]), 1)
        self.assertIn("nobody listened", r["text"])
        self.assertIn("is there already", self.no("sound_facts", sounds=[self.id["wood knock"]], to="look.png"))

    def test_long_ones_are_sampled(self):
        write(self.proj / "long.wav", np.tile(0.3 * np.sin(2 * np.pi * 300 * t(1)), 90))
        m = self.go("sound_facts", sounds=["long.wav"], picture=False)["data"]["sounds"][0]
        self.assertTrue(m["sampled"])
        self.assertAlmostEqual(m["seconds"], 90, delta=0.01)

    def test_words_and_numbers_agree(self):
        r, known, rest = fw.read("short, dark, wooden-like knock, no ring")
        self.assertEqual(rest, [])
        self.assertIn("ring", r)
        self.assertEqual(r["ring"][1], 0.2)
        self.assertEqual(fw.read("purple elephant")[2], ["purple", "elephant"])
        for w in fw.MOODS:
            self.assertTrue(all(k in fw.HOW for k in fw.MOODS[w]), w)
        for w in fw.SAME.values():
            self.assertIn(w, fw.MOODS)


class Find(Base):
    def test_all(self):
        self.assertIn("0 of 14", self.go("sound_coverage")["text"])
        r = self.go("find_sounds", text="knock", mood="short wooden")
        self.assertIn("Left out: 1", r["text"])
        self.assertNotIn("bought", r["text"])
        self.assertIn(self.id["wood knock"] + ": wood knock.wav", r["text"])
        self.assertIn("used in: My game", r["text"])
        self.assertIn("Roblox id 111222333", r["text"])
        r = self.go("find_sounds", text="knock", all_licences=True)
        self.assertIn("MAY NOT BE USED: its licence is unknown", r["text"])
        self.assertIn("not measured yet", self.go("find_sounds", mood="soft whoosh")["text"])
        # measured piece by piece, and it goes on where it stopped
        r = self.go("sound_index", text="loop")
        self.assertEqual(r["data"]["now"], 2)
        r = self.go("sound_index")
        self.assertEqual(r["data"]["left"], 0)
        self.assertEqual(self.go("sound_index")["data"]["now"], 0)
        r = self.go("find_sounds", mood="soft whoosh")
        self.assertTrue(r["text"].split("\n")[1].startswith(f"- {self.id['air whoosh']}:"), r["text"])
        self.assertNotIn("Only a part", r["text"])
        r = self.go("find_sounds", pitch_min=430, pitch_max=450)
        self.assertEqual({s["id"] for s in r["data"]["sounds"]}, {int(self.id[n]) for n in ("sine tone", "opposite sides", "both sides")})
        self.assertIn("needs its credit line", self.go("find_sounds", ring_min=0.8, mood="metallic")["text"])
        self.assertIn("No mood word: sword", self.no("find_sounds", mood="sword"))
        self.assertIn("nearest", self.go("find_sounds", seconds_min=100)["text"])
        # like this one, like that
        r = self.go("sounds_like", sound=self.id["wood knock"])
        self.assertIn("knock", r["data"]["sounds"][0]["name"])
        self.assertLess(r["data"]["sounds"][0]["distance"], r["data"]["sounds"][-1]["distance"])
        r = self.go("sounds_like", description="long ringing metal, zzz")
        self.assertIn("metal bell", r["text"].split("\n")[1])
        self.assertIn("Not understood, so not counted: zzz", r["text"])
        # a file that changed is measured again
        p = self.lib / "sine tone.wav"
        old = p.read_bytes(), p.stat()
        write(p, 0.5 * np.sin(2 * np.pi * 880 * t(1)))
        db = sqlite3.connect(self.home / "data/index.db")
        try:
            db.execute("UPDATE files SET size=?, mtime=? WHERE id=?", (p.stat().st_size, p.stat().st_mtime_ns, self.id["sine tone"]))
            db.commit()
            self.assertEqual(self.go("sound_coverage")["data"]["left"], 1)
            self.go("sound_index")
            self.assertEqual([s["id"] for s in self.go("find_sounds", pitch_min=800, pitch_max=900)["data"]["sounds"]], [int(self.id["sine tone"])])
        finally:
            p.write_bytes(old[0])
            os.utime(p, ns=(old[1].st_atime_ns, old[1].st_mtime_ns))
            db.execute("UPDATE files SET size=?, mtime=? WHERE id=?", (old[1].st_size, old[1].st_mtime_ns, self.id["sine tone"]))
            db.commit()
            db.close()

    def test_one_writer(self):
        lock = st.hold()
        try:
            self.assertIn("Another session is measuring", self.no("sound_index"))
        finally:
            lock.close()
        self.assertIn("background", self.no("sound_index", minutes=30))

    def test_uploads(self):
        self.assertIn("2 of 2", self.go("roblox_sounds")["text"])
        self.assertIn("444555666", self.go("roblox_sounds", text="bell")["text"])
        self.assertIn("in Roblox already", self.go("roblox_sounds", sound=self.id["wood knock"])["text"])
        r = self.go("roblox_sounds", sound=self.id["metal bell"])
        self.assertIn("was not uploaded", r["text"])
        self.assertIn("bellRing", r["text"])

    def test_assets(self):
        r = self.go("find_assets", text="oak")
        self.assertIn("2 found", r["text"])
        self.assertIn("1 more we may not use", r["text"])
        self.assertEqual(len(r["images"]), 1)
        self.assertIn("MAY NOT BE USED", self.go("find_assets", text="oak", all_licences=True, picture=False)["text"])
        self.assertEqual(r["problems"], [])
        oak, kept = self.lib / "oak.png", (self.lib / "oak.png").stat()
        whole = oak.read_bytes()
        try:
            oak.write_bytes(b"no picture")
            self.assertIn("No picture of 100", self.go("find_assets", text="oak")["problems"][0])
        finally:
            oak.write_bytes(whole)
            os.utime(oak, ns=(kept.st_atime_ns, kept.st_mtime_ns))


def humming(first=0.4, hum=0.004, gaps=(0.0, 0.5, 1.0), end=0.6):
    """Knocks over a low hum: the first after `first` seconds."""
    knock = sounds()["wood knock.wav"]
    x = hum * np.sin(2 * np.pi * 50 * t(first + gaps[-1] + end))
    for g in gaps:
        a = int(RATE * (first + g))
        x[a:a + len(knock)] += knock
    return x


class Asked(Base):
    """What three helpers without prior knowledge got wrong answers to, or none (2.4.0)."""
    def one(self, name, x, rate=RATE, **a):
        write(self.proj / name, x, rate)
        r = self.go("sound_facts", sounds=[name], picture=False, **a)
        return r["data"]["sounds"][0], r["text"]

    def test_a_hum_is_no_first_hit(self):
        m, said = self.one("hum.wav", humming())
        self.assertAlmostEqual(m["bed"], 0.4, delta=0.012)
        self.assertRegex(said, r"the first hit begins at 0\.(39|40) s.*quiet, steady background")
        r = self.go("sound_edit", sound="hum.wav", trim=True, to="hum-cut.wav")
        self.assertLess(r["data"]["values"]["lead"], 0.02)
        self.assertAlmostEqual(r["data"]["values"]["hit_at"][0], 0, delta=0.02)
        self.assertRegex(r["text"], r"0\.(39|40)\d? s of quiet background before the first hit cut off")

    def test_what_belongs_to_the_sound_stays(self):
        swell = np.linspace(0, 1, RATE) ** 3 * np.sin(2 * np.pi * 300 * t(1.0)) * 0.6
        steps = np.concatenate([0.05 * np.sin(2 * np.pi * 300 * t(0.5)), 0.7 * sounds()["wood knock.wav"]])     # 23 dB below: a part of it
        for name, x in (("swell.wav", swell), ("intro.wav", steps), ("plain.wav", sounds()["wood knock.wav"]), ("tone.wav", sounds()["sine tone.wav"])):
            m, said = self.one(name, x)
            self.assertNotIn("bed", m, name)
            r = self.go("sound_edit", sound=name, trim=True, to=f"cut-{name}")
            self.assertNotIn("background", said + r["text"], name)
        self.assertAlmostEqual(self.one("intro.wav", steps)[0]["seconds"], 0.75, delta=0.01)
        self.assertGreater(self.go("sound_edit", sound="intro.wav", trim=True, to="intro-2.wav")["data"]["values"]["seconds"], 0.6)

    def test_when_the_hits_are(self):
        m, said = self.one("three.wav", humming())
        for a, b in zip(m["hit_at"], (0.4, 0.9, 1.4), strict=True):
            self.assertAlmostEqual(a, b, delta=0.02)
        self.assertRegex(said, r"hits begin at about 0\.\d\d, 0\.\d\d, 1\.\d\d s")
        m, said = self.one("long.wav", np.concatenate([humming(), np.zeros(RATE * 62)]))
        self.assertNotIn("hit_at", m)
        self.assertIn("their times only in a piece of up to a minute", said)

    def test_match_says_what_became_of_the_format(self):
        write(self.proj / "high.wav", np.stack([np.repeat(humming(), 2)] * 2, 1), RATE * 2)
        write(self.proj / "low.wav", humming())
        r = self.go("match_loudness", sounds=["high.wav", "low.wav"], target=-24, to="even")
        self.assertIn("88.2 kHz became 48 kHz", r["text"])
        self.assertEqual([(x["rate"], x["channels"]) for x in r["data"]["sounds"]], [(48000, 2), (44100, 1)])
        self.assertIn("mono: true", r["text"])
        self.assertIn("88.2 kHz would become 48 kHz", self.go("match_loudness", sounds=["high.wav", "low.wav"], target=-24, dry_run=True)["text"])

    def test_credit_yes_or_no(self):
        item = next(x for x in small.FOLEY if x.name == "item")

        def ask(name):
            r = item.fn(self.app, {"id": int(self.id[name])}, threading.Event())
            return r["text"], r["data"]
        said, d = ask("metal bell")
        self.assertRegex(said, r"may it be used: yes, with the credit line\ncredit needed: yes\ncredit line: ")
        self.assertEqual((d["credit_needed"], Path(d["file"]).name), (True, "metal bell.wav"))
        said, d = ask("wood knock")
        self.assertRegex(said, r"may it be used: yes\ncredit needed: no")
        self.assertNotIn("\ncredit line:", said)
        self.assertFalse(d["credit_needed"])
        said, d = ask("bought knock")
        self.assertRegex(said, r"may it be used: no, its licence is unknown")
        self.assertIsNone(d["credit_needed"])

    def test_one_common_word_is_no_similar_name(self):
        write(self.proj / "Wood Hits Heavy Stone.wav", humming())
        r = self.go("roblox_sounds", sound="Wood Hits Heavy Stone.wav")
        self.assertIn("no upload has a similar name", r["text"])
        write(self.proj / "Knocking Wood.wav", humming(first=0.2))
        self.assertIn("woodKnock", self.go("roblox_sounds", sound="Knocking Wood.wav")["text"])

    def test_find_says_that_it_saves(self):
        self.assertIn("saved in Overarch's own list", T["find_sounds"].about)


class Make(Base):
    def measure(self, *p):
        """One child for several results."""
        r = self.go("sound_facts", sounds=[str(x) for x in p], picture=False)["data"]["sounds"]
        return r if len(p) > 1 else r[0]

    def test_edit(self):
        r = self.go("sound_edit", sound=self.id["late knock"], to="a.wav", trim=True)
        self.assertIn("silence cut off", r["text"])
        papers = json.loads((self.proj / "sound-sources.json").read_text("utf-8"))["files"]["a.wav"]
        self.assertEqual(papers["from"][0]["licence"], "CC0")
        self.assertLess(r["data"]["values"]["lead"], 0.01)
        self.assertLess(r["data"]["values"]["seconds"], 0.4)
        m = self.go("sound_edit", sound=self.id["sine tone"], to="b.wav", pitch=12, start=0.2, end=0.7, fade_out=0.05)["data"]["values"]
        self.assertAlmostEqual(m["pitch"], 880, delta=8)
        self.assertAlmostEqual(m["seconds"], 0.25, delta=0.01)
        m = self.go("sound_edit", sound=self.id["sine tone"], to="c.ogg", pitch=12, keep_length=True, loudness=-20, by="whole")["data"]["values"]
        self.assertAlmostEqual(m["pitch"], 880, delta=10)
        self.assertAlmostEqual(m["seconds"], 1.0, delta=0.05)
        self.assertAlmostEqual(m["lufs"], -20, delta=0.5)
        r = self.go("sound_edit", sound=self.id["sine tone"], to="e.wav", layers=[{"sound": self.id["metal bell"], "at": 0.5}, {"sound": self.id["both sides"], "gain_db": 0}], gain_db=30)
        m = r["data"]["values"]
        self.assertAlmostEqual(m["seconds"], 2.5, delta=0.02)
        self.assertLessEqual(m["peak"], -0.9)
        self.assertIn("Needs the credit line of: metal bell.wav", r["text"])
        self.assertIn("peaks would clip", r["text"])
        self.assertIn("nothing from 5 to", self.no("sound_edit", sound=self.id["sine tone"], start=5))
        self.assertIn("is there already", self.no("sound_edit", sound=self.id["sine tone"], to="a.wav"))

    def test_licence(self):
        self.assertIn("may not be used", self.no("sound_edit", sound=self.id["bought knock"], to="z.wav"))
        self.assertIn("may not be used", self.no("sound_edit", sound="sounds/knock copy.wav", to="z.wav"))
        r = self.go("sound_edit", sound=self.id["bought knock"], to="z.wav", any_licence=True)
        self.assertIn("MAY NOT BE USED", r["text"])
        self.assertIn("made from something that may not be used", self.no("sound_edit", sound="z.wav", to="z2.wav"))

    def test_damaged_sources_file(self):
        d = self.proj / "torn"
        write(d / "a.wav", sounds()["wood knock.wav"])
        (d / st.SOURCES).write_text('{"files": {"a.wav": {"from', "utf-8")
        self.assertIn("can't be read", self.no("sound_edit", sound="torn/a.wav", to="torn/b.wav"))
        self.assertFalse((d / "b.wav").exists())
        r = self.go("sound_edit", sound=self.id["wood knock"], to="torn/c.wav")
        self.assertIn("sound-sources-2.json", r["text"])
        self.assertEqual((d / st.SOURCES).read_text("utf-8"), '{"files": {"a.wav": {"from')

    def test_two_writers_lose_no_entry(self):
        d = self.proj / "both"
        d.mkdir()
        code = ("import sys; from pathlib import Path; from link import folders; from link.apps import foley_store as st; folders.begin(Path(sys.argv[1]), sys.argv[2], guarded=([], []))\n"
                "for i in range(15): st.note_sources(Path(sys.argv[2]) / 'both', {f'{sys.argv[3]}{i}.wav': {'how': 'x', 'from': [{'may_be_used': 'no: bought'}]}})")
        both = [subprocess.Popen([sys.executable, "-B", "-c", code, str(self.top / "over"), str(self.proj), n], cwd=Path(__file__).resolve().parent.parent, stderr=subprocess.PIPE, creationflags=0x08000000) for n in "ab"]
        for p in both:
            self.assertEqual((p.communicate(timeout=90)[1][-1500:], p.returncode), (b"", 0))
        self.assertEqual(len(json.loads((d / st.SOURCES).read_text("utf-8"))["files"]), 30)

    def test_a_list_that_is_held_is_said(self):
        d = self.proj / "held"
        d.mkdir()
        (d / st.SOURCES).write_text('{"files": {}}', "utf-8")
        h = _winapi.CreateFile(str(d / st.SOURCES), _winapi.GENERIC_READ, 0, 0, _winapi.OPEN_EXISTING, 0, 0)
        try:
            with self.assertRaisesRegex(safe.Refused, "Where the sounds come from could not be written into .*held/sound-sources.json"):
                st.note_sources(d, {"a.wav": {"how": "x", "from": []}})
            # a sound without its papers would later pass as one nobody knows: the new one goes, the old one comes back
            with folders.listen():
                t = self.no("sound_edit", sound=self.id["bought knock"], to="held/new.wav", any_licence=True)
            self.assertIn("nothing new was left there", t)
            self.assertFalse((d / "new.wav").exists())
            write(d / "old.wav", sounds()["wood knock.wav"])
            old = (d / "old.wav").read_bytes()
            with folders.listen():
                self.no("sound_edit", sound=self.id["bought knock"], to="held/old.wav", any_licence=True, overwrite=True)
            self.assertEqual((d / "old.wav").read_bytes(), old)
            self.assertEqual(sorted(x.name for x in d.iterdir()), ["old.wav", "sound-sources.json"])
        finally:
            _winapi.CloseHandle(h)

    def test_own_list_under_another_name(self):
        d = self.proj / "other"
        d.mkdir()
        (d / st.SOURCES).write_text("[1]", "utf-8")
        self.go("sound_edit", sound=self.id["wood knock"], to="other/a.wav")
        self.go("sound_edit", sound="other/a.wav", to="other/c.wav")
        self.go("sound_edit", sound=self.id["bought knock"], to="other/a.wav", any_licence=True, overwrite=True)
        self.assertEqual(sorted(x.name for x in d.glob("*.json")), ["sound-sources-2.json", "sound-sources.json"])  # one list, kept up
        self.assertEqual((d / st.SOURCES).read_text("utf-8"), "[1]")
        self.assertIn("made from something that may not be used", self.no("sound_edit", sound="other/a.wav", to="other/b.wav"))

    def test_match(self):
        ids = [self.id["wood knock"], self.id["quiet knock"], self.id["late knock"]]
        r = self.go("match_loudness", sounds=ids, dry_run=True)
        self.assertIn("Would bring 3", r["text"])
        self.assertEqual(r["data"]["sounds"][0]["to"], None)
        r = self.go("match_loudness", sounds=ids, target=-24, to="set")
        now = [x["lufs_max"] for x in self.measure(*(x["to"] for x in r["data"]["sounds"]))]
        self.assertTrue(all(abs(n + 24) < 0.4 for n in now), now)
        self.assertIn("would make the set even", self.go("match_loudness", sounds=ids, target=-6, dry_run=True)["text"])
        self.assertIn("already lies in", self.no("match_loudness", sounds=["set/wood knock.wav", "set/quiet knock.wav"], to="set"))

    def test_variations(self):
        r = self.go("variations", sound=self.id["wood knock"], count=4, seed=3, to="v")
        self.assertEqual(len(r["data"]["files"]), 4)
        self.assertEqual(len(r["images"]), 1)
        self.assertEqual(len({Path(f).read_bytes() for f in r["data"]["files"]}), 4)
        again = self.go("variations", sound=self.id["wood knock"], count=4, seed=3, to="w", picture=False)
        self.assertEqual([Path(f).read_bytes() for f in r["data"]["files"]], [Path(f).read_bytes() for f in again["data"]["files"]])
        self.assertTrue(all(abs(c["pitch"]) <= 1 and abs(c["gain_db"]) <= 1 for c in r["data"]["changes"]))

    def test_lay(self):
        r = self.go("lay_sounds", sounds=[{"sound": self.id["wood knock"], "frame": 15}, {"sound": self.id["wood knock"], "at": 9}], fps=30, length=2, to="t.wav")
        m = self.measure("t.wav")
        self.assertAlmostEqual(m["lead"], 0.5, delta=0.01)
        self.assertAlmostEqual(m["seconds"], 2, delta=0.001)
        self.assertEqual(len(r["problems"]), 1)
        import subprocess
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64:r=20:d=1.5", "-pix_fmt", "yuv420p", "-threads", "2", str(self.proj / "film.mp4")], check=True)
        r = self.go("lay_sounds", video="film.mp4", sounds=[{"sound": self.id["click tick"], "frame": 20}], to="film2.mp4")
        self.assertAlmostEqual(r["data"]["seconds"], 1.5, delta=0.06)
        self.assertIn("copied unchanged", r["text"])
        self.assertIn("Would lay 1", self.go("lay_sounds", video="film.mp4", sounds=[{"sound": self.id["click tick"], "at": 0}], dry_run=True)["text"])
        self.assertIn("either at", self.no("lay_sounds", sounds=[{"sound": self.id["click tick"]}]))

    def test_gaps(self):
        self.go("sound_gaps_note", game="My Game!", moments=[{"moment": "Door opens"}, {"moment": "sword hits", "sound": "111222333", "state": "done"}])
        r = self.go("sound_gaps_note", game="my game", moments=[{"moment": "door opens", "sound": "door.ogg"}, {"moment": "rain"}])
        self.assertIn("1 new, 1 changed. 1 of 3", r["text"])
        self.assertEqual([m["moment"] for m in self.go("sound_gaps", game="my game", only="missing")["data"]["moments"]], ["rain"])
        self.assertIn("3 moments, 1 without", self.go("sound_gaps")["text"])

    def test_zz_sources_untouched(self):
        now = {p: (p.stat().st_size, p.stat().st_mtime_ns) for p in [*self.lib.rglob("*"), *self.home.rglob("*")]}
        self.assertEqual(now, self.before)

    def test_health(self):
        self.assertEqual(foley.health(self.app), [])

    def test_a_sound_longer_than_it_says(self):
        """An mp3 whose first frame claims 200 frames, and holds 90 seconds."""
        p = self.top / "claims.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=48000:duration=90", "-b:a", "32k", "-write_xing", "1", "-y", str(p)], check=True, timeout=60)
        b = bytearray(p.read_bytes())
        k = max(b.find(b"Info", 0, 4000), b.find(b"Xing", 0, 4000))
        b[k + 8:k + 12] = struct.pack(">I", 200)
        p.write_bytes(b)
        self.assertLess(fm.length(str(p)), 60)
        with self.assertRaisesRegex(fm.Bad, "it is longer"):
            fm.parts(str(p))
        self.assertEqual(fm.said(SimpleNamespace(stderr=b"D:\\My Game\\a b.wav: Invalid data")), "the file: Invalid data")

    def test_what_is_missing_is_said(self):
        home, reg = self.top / "foley2", self.top / "registry2.jsonl"
        (home / "data").mkdir(parents=True)
        shutil.copy(self.home / "data/index.db", home / "data/index.db")
        (home / "settings.json").write_text(json.dumps({"sources": [{"folder": str(self.lib)}], "catalogues": {"registry": str(reg)}}), "utf-8")
        other = SimpleNamespace(**{**vars(self.app), "folder": home})
        say = lambda: T["find_sounds"].fn(other, {"text": "wood knock"}, threading.Event())["text"]  # noqa: E731
        self.assertIn("So no Roblox ids are shown", say())
        self.assertEqual(len(foley.health(other)), 1)
        reg.write_text('{"kind": "audio", "asset_id": "1", "ti\n', "utf-8")
        self.assertIn("1 line about a sound in the list of uploads can't be read", say())
        db = sqlite3.connect(home / "data/index.db")
        db.execute("ALTER TABLE hashes RENAME COLUMN sha1 TO sum")
        db.commit()
        db.close()
        self.assertIn("Foley's database has no hashes.sha1", foley.health(other))


if __name__ == "__main__":
    begun = time.time()
    unittest.main(verbosity=1, exit=False)
    print(f"{time.time() - begun:.0f} s")
