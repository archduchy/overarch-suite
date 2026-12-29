"""Package E (world): character depth, relationships, screen time, voice check, world map, power tracker, portraits and
the name generator. Everything runs on temp copies of the demo book; nothing touches books/."""
from __future__ import annotations

import base64
import io
import json
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.features import store, world  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page" / "50-world.js"

CH2 = '''---
title: Old Wu
---
"I will return your sword one day," Lin Feng said. "I always pay back."
Mei Ling asked, "Why do you count everything?"
"Because I have to," he said quietly.
Old Wu laughed. "Fine," said Old Wu, "have it your way."
The sign read "Azure Peak Sect" and nothing more.
"Wait!" Ling shouted. "Don't go."
'''


def png(color=(200, 30, 30), size=(300, 200), mode="RGB", fmt="PNG"):
    from PIL import Image
    buf = io.BytesIO()
    Image.new(mode, size, color).save(buf, fmt)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-world-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        (self.book / "chapters" / "0002.md").write_text(CH2, encoding="utf-8", newline="\n")
        self.empty = self.books / "empty"
        (self.empty / "chapters").mkdir(parents=True)
        (self.empty / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.patch = mock.patch.object(app, "list_books", return_value=[self.book, self.empty])
        self.patch.start()
        self.api = app.Api(dry_scrape=True)
        self.p = str(self.book)

    def tearDown(self):
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, _action, **args):
        return self.api.x(_action, args)

    def ok(self, _action, **args):
        r = self.x(_action, **args)
        self.assertNotIn("error", r, f"{_action}: {r.get('error')}")
        return r


class DepthTests(Base):
    def test_engine_and_lacking(self):
        r = self.ok("world.depth", path=self.p)
        rows = {x["id"]: x for x in r["rows"]}
        self.assertEqual(rows["lin-feng"]["missing"], [])
        self.assertEqual(rows["old-wu"]["missing"], ["want", "fear", "wound", "false_belief", "line"])
        self.assertEqual([x["id"] for x in r["lacking"]], ["old-wu"])
        self.assertEqual((r["major"], r["complete"]), (3, 2))

    def test_engine_change_respects_slider(self):
        f = self.book / "facts" / "0003.yaml"
        f.write_text(f.read_text(encoding="utf-8") + "\n", encoding="utf-8")
        t = (self.book / "facts" / "0003.yaml").read_text(encoding="utf-8")
        t = t.replace("changes:", "changes:\n  - {id: lin-feng, field: engine.false_belief, value: some gifts are free, note: grove}", 1) \
            if "changes:" in t else t + "changes:\n  - {id: lin-feng, field: engine.false_belief, value: some gifts are free}\n"
        (self.book / "facts" / "0003.yaml").write_text(t, encoding="utf-8")
        early = {x["id"]: x for x in self.ok("world.depth", path=self.p, n=2)["rows"]}
        late = {x["id"]: x for x in self.ok("world.depth", path=self.p, n=4)["rows"]}
        self.assertEqual(early["lin-feng"]["engine"]["false_belief"], "every kindness is a debt")
        self.assertEqual(late["lin-feng"]["engine"]["false_belief"], "some gifts are free")
        self.assertEqual(late["lin-feng"]["changes"][0]["ch"], 3)

    def test_empty_book_and_bad_path(self):
        r = self.ok("world.depth", path=str(self.empty))
        self.assertEqual(r["rows"], [])
        self.assertIn("error", self.x("world.depth", path=str(self.tmp)))
        self.assertIn("error", self.x("world.depth"))


class RelationTests(Base):
    def test_pair_detail(self):
        r = self.ok("world.relations", path=self.p, a="lin-feng", b="old-wu")
        d = r["detail"]
        self.assertEqual(d["shared"], [1, 2, 3])
        self.assertEqual(len(d["bonds"]), 2)
        self.assertEqual(d["relationships"][0]["ch"], 2)
        self.assertEqual(r["pairs"][0]["a"], "lin-feng")
        early = self.ok("world.relations", path=self.p, n=1, a="lin-feng", b="old-wu")["detail"]
        self.assertEqual(early["shared"], [1])
        self.assertEqual(early["relationships"], [])
        self.assertEqual(len(early["bonds"]), 1)

    def test_bad_pair_and_empty(self):
        self.assertIn("error", self.ok("world.relations", path=self.p, a="lin-feng", b="lin-feng")["detail"])
        self.assertIn("error", self.ok("world.relations", path=self.p, a="nobody", b="old-wu")["detail"])
        self.assertEqual(self.ok("world.relations", path=str(self.empty))["pairs"], [])


class ScreenTests(Base):
    def test_heatmap_and_slider(self):
        r = self.ok("world.screen", path=self.p)
        self.assertEqual(r["rows"][0]["id"], "lin-feng")
        self.assertEqual(r["cells"][0], [1, 1, 1, 1])
        s0 = self.ok("world.screen", path=self.p, n=0)
        self.assertTrue(s0["empty"])
        s2 = self.ok("world.screen", path=self.p, n=2)
        self.assertEqual(s2["total"], 2)
        self.assertNotIn("mei-ling", [x["id"] for x in s2["rows"]])

    def test_vanished(self):
        # Mei Ling appears in ch 3 and 4 only; make Old Wu (alive) reappear 3 times then go quiet for 12 chapters
        for n in range(5, 21):
            (self.book / "facts" / f"{n:04d}.yaml").write_text(
                f"chapter: {n}\npresent: [lin-feng{', mei-ling' if n < 7 else ''}]\nsummary: x\n", encoding="utf-8")
        r = self.ok("world.screen", path=self.p)
        v = {x["id"]: x for x in r["vanished"]}
        self.assertIn("mei-ling", v)
        self.assertEqual(v["mei-ling"]["last"], 6)
        self.assertNotIn("old-wu", v)           # dead, so not "vanished"
        self.assertNotIn("lin-feng", v)


class VoiceTests(Base):
    def test_attribution_counts_and_no_guessing(self):
        r = self.ok("world.voices", path=self.p)
        rows = {x["id"]: x for x in r["rows"]}
        self.assertEqual(rows["lin-feng"]["lines"] , 2)          # "...one day," and "I always pay back." (carried)
        self.assertEqual(rows["mei-ling"]["lines"], 3)           # asked + "Wait!" + "Don't go."
        self.assertEqual(rows["old-wu"]["lines"], 3)             # ch 1 "Keep that hidden" + "Fine," + "have it your way."
        self.assertGreaterEqual(r["unattributed"]["count"], 1)   # "Because I have to," he said
        self.assertTrue(any("Because I have to" in s["text"] for s in r["unattributed"]["samples"]))
        self.assertEqual(r["total"], r["attributed"] + r["unattributed"]["count"])
        self.assertNotIn("Azure Peak Sect", json.dumps(r))        # a quoted sign is not speech

    def test_measures_and_slider(self):
        r = self.ok("world.voices", path=self.p)
        mei = {x["id"]: x for x in r["rows"]}["mei-ling"]
        self.assertEqual(mei["questions"], 33)
        self.assertEqual(mei["longest"], 5)
        one = self.ok("world.voices", path=self.p, n=1)
        self.assertEqual([x["id"] for x in one["rows"]], ["old-wu"])      # only chapter 1 is spoken yet
        self.assertEqual(self.ok("world.voices", path=self.p, n=0)["rows"], [])
        self.assertEqual(self.ok("world.voices", path=str(self.empty))["rows"], [])

    def test_cache_follows_edits(self):
        a = self.ok("world.voices", path=self.p)["total"]
        time.sleep(0.02)
        (self.book / "chapters" / "0002.md").write_text(CH2 + '"One more," Lin Feng said.\n', encoding="utf-8")
        self.assertEqual(self.ok("world.voices", path=self.p)["total"], a + 1)


class AuditTests(Base):
    def test_p8_a_chapter_that_is_not_utf8_does_not_close_voices(self):
        good = self.ok("world.voices", path=self.p)
        self.assertIsNone(good["note"])
        (self.book / "chapters" / "0002.md").write_bytes(CH2.replace("sword", "caf\u00e9").encode("cp1252"))
        for _ in range(2):  # the second time from the cache
            r = self.ok("world.voices", path=self.p)
            self.assertEqual(r["total"], good["total"])
            self.assertIn("Chapter 2 is not saved as UTF-8", r["note"])
            self.assertTrue(r["rule"].startswith(r["note"]))


class MapTests(Base):
    def test_place_who_is_where_and_journeys(self):
        r = self.ok("world.map_get", path=self.p)
        self.assertEqual({p["id"] for p in r["places"]}, {"azure-peak", "lin-village"})
        self.assertTrue(all(not p["placed"] for p in r["places"]))
        self.assertEqual(sorted(x["id"] for x in r["here"]["azure-peak"]), ["lin-feng", "mei-ling", "old-wu"])
        self.assertEqual(r["journeys"][0]["from"], "lin-village")
        self.ok("world.map_place", path=self.p, id="azure-peak", x=0.25, y=0.75)
        self.ok("world.map_place", path=self.p, id="lin-village", x=0.1, y=0.2)
        r = self.ok("world.map_get", path=self.p)
        pl = {p["id"]: p for p in r["places"]}
        self.assertTrue(pl["azure-peak"]["placed"])
        self.assertEqual((pl["azure-peak"]["x"], pl["azure-peak"]["y"]), (0.25, 0.75))
        saved = json.loads((self.book / "app" / "map.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["places"]["lin-village"], {"x": 0.1, "y": 0.2})
        r1 = self.ok("world.map_get", path=self.p, n=1)
        self.assertEqual(r1["journeys"], [])
        self.assertEqual([x["id"] for x in r1["here"]["lin-village"]][:1], ["lin-feng"])
        self.ok("world.map_place", path=self.p, id="azure-peak")        # back to the tray
        self.assertFalse({p["id"]: p for p in self.ok("world.map_get", path=self.p)["places"]}["azure-peak"]["placed"])

    def test_bad_placements(self):
        for kw in ({"id": "lin-feng", "x": .5, "y": .5}, {"id": "azure-peak", "x": 2, "y": .5},
                   {"id": "azure-peak", "x": .5}, {"id": "azure-peak", "x": "a", "y": .5}, {"id": "nope", "x": .5, "y": .5}):
            self.assertIn("error", self.x("world.map_place", path=self.p, **kw), kw)
        self.assertFalse((self.book / "app" / "map.json").exists())

    def test_map_image_is_reencoded(self):
        r = self.ok("world.map_image", path=self.p, data=png(size=(3000, 1500)))
        self.assertEqual(r["width"], 2000)
        from PIL import Image
        with Image.open(self.book / "app" / "media" / r["image"]) as im:
            self.assertEqual(im.size, (2000, 1000))
        g = self.ok("world.map_get", path=self.p)
        self.assertTrue(g["image"].startswith("data:image/"))
        self.assertAlmostEqual(g["aspect"], 2.0, places=2)
        self.ok("world.map_image", path=self.p, clear=True)
        self.assertIsNone(self.ok("world.map_get", path=self.p)["image"])
        self.assertFalse((self.book / "app" / "media" / r["image"]).exists())

    def test_map_json_cannot_point_outside_media(self):  # review of world.py: a tampered image name
        card = next((self.book / "canon").rglob("*.md"))
        before = card.read_bytes()
        (self.book / "app").mkdir(exist_ok=True)
        rel = "../../" + card.relative_to(self.book).as_posix()
        for bad in (rel, str(card), "C:/Windows/win.ini"):
            (self.book / "app" / "map.json").write_text(json.dumps({"image": bad, "places": {}}), encoding="utf-8")
            self.assertIsNone(self.ok("world.map_get", path=self.p)["image"])
            self.ok("world.map_image", path=self.p, clear=True)
            self.ok("world.map_image", path=self.p, data=png())
            self.assertEqual(card.read_bytes(), before)

    def test_damaged_map_or_portraits_are_not_overwritten(self):  # review finding 2, in world.py
        (self.book / "app").mkdir(exist_ok=True)
        mf = self.book / "app" / "map.json"
        mf.write_text('{"places": {"azure-peak": {"x": .5', encoding="utf-8")
        self.assertIn("damaged", self.x("world.map_place", path=self.p, id="azure-peak", x=.2, y=.2)["error"])
        self.assertIn("damaged", self.x("world.map_image", path=self.p, data=png()).get("error", ""))
        self.assertEqual(mf.read_text(encoding="utf-8"), '{"places": {"azure-peak": {"x": .5')
        self.assertTrue(list((self.book / "app").glob("map.json.corrupt-*")))

    def test_new_map_picture_replaces_the_old_one_safely(self):
        a = self.ok("world.map_image", path=self.p, data=png())  # map.jpg
        b = self.ok("world.map_image", path=self.p, data=png(mode="RGBA"))  # map.png: the old jpg goes, after the switch
        self.assertEqual((a["image"], b["image"]), ("map.jpg", "map.png"))
        self.assertFalse((self.book / "app" / "media" / "map.jpg").exists())
        self.ok("world.map_image", path=self.p, data=png(mode="RGBA", color=(1, 2, 3)))  # same name: old one in history
        from novelkit.features import history
        self.assertEqual(len(history.versions(self.book / "app" / "media" / "map.png")), 1)

    def test_not_a_picture_is_refused(self):
        junk = "data:image/png;base64," + base64.b64encode(b"not a picture at all" * 10).decode()
        self.assertIn("error", self.x("world.map_image", path=self.p, data=junk))
        svg = "data:image/svg+xml;base64," + base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>").decode()
        self.assertIn("error", self.x("world.map_image", path=self.p, data=svg))
        self.assertIn("error", self.x("world.map_image", path=self.p, data="!!!"))
        self.assertFalse((self.book / "app" / "media").exists() and any((self.book / "app" / "media").iterdir()))


class PowerTests(Base):
    def test_system_book(self):
        r = self.ok("world.power", path=self.p)
        self.assertTrue(r["system"])
        s = {(x["id"], x["field"]): x for x in r["series"]}
        self.assertEqual(s[("lin-feng", "spirit_stones")]["kind"], "money")
        self.assertEqual(s[("lin-feng", "realm")]["kind"], "level")
        self.assertEqual(s[("lin-feng", "spirit_stones")]["current"], 5)
        early = {(x["id"], x["field"]): x for x in self.ok("world.power", path=self.p, n=1)["series"]}
        self.assertEqual(early[("lin-feng", "spirit_stones")]["current"], 10)
        self.assertNotIn(("lin-feng", "location"), s)

    def test_not_a_system_novel(self):
        for c in (self.book / "canon").rglob("*.md"):
            t = c.read_text(encoding="utf-8").replace("  realm: Mortal\n", "").replace("  spirit_stones: 10\n", "")
            c.write_text(t, encoding="utf-8")
        for f in (self.book / "facts").glob("*.yaml"):
            t = "\n".join(l for l in f.read_text(encoding="utf-8").splitlines()
                          if "realm" not in l and "spirit_stones" not in l) + "\n"
            f.write_text(t, encoding="utf-8")
        r = self.ok("world.power", path=self.p)
        self.assertFalse(r["system"])
        self.assertTrue(r["reads"])
        self.assertEqual(self.ok("world.power", path=str(self.empty))["system"], False)


class PortraitTests(Base):
    def test_set_clear_and_reencode(self):
        r = self.ok("world.portrait_set", path=self.p, id="lin-feng", data=png(size=(900, 400)))
        self.assertTrue(r["image"].startswith("data:image/png"))
        files = list((self.book / "app" / "media").glob("portrait-*.png"))
        self.assertEqual(len(files), 1)
        from PIL import Image
        with Image.open(files[0]) as im:
            self.assertEqual(im.size, (400, 400))                      # square crop, no upscaling
        info = self.ok("world.cardinfo", path=self.p)
        self.assertIn("lin-feng", info["portraits"])
        rows = {x["id"]: x for x in self.ok("world.portraits", path=self.p)["rows"]}
        self.assertTrue(rows["lin-feng"]["image"])
        self.assertIsNone(rows["mei-ling"]["image"])
        self.ok("world.portrait_clear", path=self.p, id="lin-feng")
        self.assertEqual(list((self.book / "app" / "media").glob("portrait-*.png")), [])
        self.assertEqual(self.ok("world.portraits", path=self.p)["have"], 0)

    def test_refusals(self):
        self.assertIn("error", self.x("world.portrait_set", path=self.p, id="nobody", data=png()))
        self.assertIn("error", self.x("world.portrait_set", path=self.p, id="lin-feng", data="data:image/png;base64,AAAA"))
        self.assertIn("error", self.x("world.portrait_set", path=self.p, id="lin-feng", data=""))
        big = "A" * (13 * 1024 * 1024 * 4 // 3)
        self.assertIn("error", self.x("world.portrait_set", path=self.p, id="lin-feng", data=big))
        self.assertIn("error", self.x("world.portrait_set", path=self.p, id="../../evil", data=png()))
        self.assertFalse((self.book / "app" / "media").exists() and any((self.book / "app" / "media").iterdir()))

    def test_entity_id_never_makes_a_path(self):
        self.ok("world.portrait_set", path=self.p, id="old-wu", data=png())
        names = [p.name for p in (self.book / "app" / "media").iterdir()]
        self.assertTrue(all(n.startswith("portrait-") and n.endswith(".png") for n in names), names)


class NameTests(Base):
    def test_every_name_is_checked(self):
        for style in world.STYLES:
            r = self.ok("world.names", path=self.p, style=style, count=15, seed=7)
            self.assertTrue(r["names"], style)
            for n in r["names"]:
                low = n["name"].lower()
                self.assertNotIn(low, {"lin feng", "mei ling", "old wu", "feng", "ling", "wu", "azure peak", "lin village"}, n)
                self.assertTrue(all(p["kind"] not in ("same", "near") for p in n["problems"]))

    def test_same_seed_same_names_and_bad_style(self):
        a = self.ok("world.names", path=self.p, style="elvish", seed=3)
        b = self.ok("world.names", path=self.p, style="elvish", seed=3)
        self.assertEqual([n["name"] for n in a["names"]], [n["name"] for n in b["names"]])
        self.assertIn("error", self.x("world.names", path=self.p, style="klingon"))

    def test_banned_names_are_refused(self):
        for nm in ("Kael", "Elara Stone", "Marcus Vance", "voss"):
            r = self.ok("world.name_check", path=self.p, name=nm)
            self.assertEqual((r["clear"], r["problems"][0]["kind"]), (False, "banned"), nm)
        for style in world.STYLES:
            for n in self.ok("world.names", path=self.p, style=style, count=40, seed=1)["names"]:
                self.assertNotRegex(n["name"].lower(), r"\b(kael|elara|vale|vance|voss)|vale$")

    def test_check_a_name(self):
        self.assertFalse(self.ok("world.name_check", path=self.p, name="Lin Feng")["clear"])
        r = self.ok("world.name_check", path=self.p, name="Lin Fen")
        self.assertEqual(r["problems"][0]["kind"], "near")
        self.assertTrue(self.ok("world.name_check", path=self.p, name="Zarathos Quill")["clear"])
        self.assertIn("error", self.x("world.name_check", path=self.p, name=" "))


class ScaleTests(unittest.TestCase):
    def test_big_book_each_view_is_fast(self):
        tmp = Path(tempfile.mkdtemp(prefix="feat-world-big-"))
        try:
            bk = tmp / "books" / "big"
            bk.mkdir(parents=True)
            subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(bk)], check=True, capture_output=True)
            old = store.configure(appdata=tmp / "ad", backups=tmp / "bk", books=tmp / "books")
            try:
                with mock.patch.object(app, "list_books", return_value=[bk]):
                    api = app.Api(dry_scrape=True)
                    p = str(bk)
                    api.x("world.depth", {"path": p})            # builds the memoised story once (not what we time)
                    for name, args in [("world.depth", {}), ("world.screen", {}), ("world.relations", {"a": "c0", "b": "c1"}),
                                       ("world.map_get", {}), ("world.power", {}), ("world.names", {"seed": 1}),
                                       ("world.portraits", {}), ("world.cardinfo", {})]:
                        t = time.time()
                        r = api.x(name, {"path": p, **args})
                        dt = time.time() - t
                        self.assertNotIn("error", r, name)
                        self.assertLess(dt, 1.0, f"{name} took {dt:.2f}s")
                    t = time.time()
                    r = api.x("world.voices", {"path": p})
                    self.assertNotIn("error", r)
                    self.assertLess(time.time() - t, 8.0)          # first read of 1,200 chapters of prose
                    t = time.time()
                    api.x("world.voices", {"path": p})
                    self.assertLess(time.time() - t, 1.0)          # cached
            finally:
                store.configure(**old)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(NODE, "node not installed")
class PageTests(unittest.TestCase):
    def test_node_check(self):
        r = subprocess.run([NODE, "--check", str(PAGE)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
