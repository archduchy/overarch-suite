"""Keystone's extra tools on a made-up book in a throwaway folder, read with a copy of Keystone's real code (tools/novelkit)."""
import hashlib
import importlib.util
import json
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from link import folders, safe  # noqa: E402
from link.apps import keystone  # noqa: E402

KIT = Path("D:/claude/keystone/tools/novelkit")
BOOK = "lantern-coast"

CHAPTERS = {
    1: ("The Harbour", """Mira Tolland tied the boat to the last post of the harbour. Her brown eyes watched the lighthouse.

"You are late," said Bram Osk. He was a big man of forty years with a scar on his chin.

Mira laughed. "The tide was late. I only followed it."

* * *

In the cellar of the inn, Bram Osk opened the iron box. The map of the drowned city lay inside, and nobody else knew it was there.

He closed the box again and swore an oath to keep it hidden until the old keeper was dead."""),
    2: ("The Map", """Rain fell on the harbour all morning.

Mira Tolland found the iron box behind the barrels. She unrolled the map of the drowned city, and her hands shook.

"So this is what you hid," she whispered.

* * *

At dusk Bram Osk fell from the lighthouse stairs. Mira held his hand until he died."""),
    3: ("The Crossing", """Mira Tolland buried Bram Osk above the bay and wept until the candles burned down.

Mira turned to the water, and her green eyes were dry again.

* * *

"We sail at dawn," said Bram Osk from the pier.

The ship left the harbour with Ilse Renn at the wheel."""),
}
FACTS = {
    1: """chapter: 1
title: The Harbour
pov: mira
date: Day 5
day: 5
location: harbour
summary: Mira comes back to the harbour. Bram Osk hides the map of the drowned city.
present: [mira, bram]
new: [mira, bram]
secrets:
  new:
    - {id: hidden-map, text: Bram Osk hides the map of the drowned city in an iron box, known_by: [bram], about: [bram], reader: knows}
threads:
  open:
    - {id: old-map, title: The map of the drowned city, kind: mystery, due: 3, about: [bram]}
quotes:
  - {who: bram, to: mira, text: "You are late", why: first words}
timeline:
  - {event: Mira ties the boat to the harbour, where: harbour, who: [mira], day: 5}
""",
    2: """chapter: 2
title: The Map
pov: mira
date: Day 6
day: 6
location: harbour
summary: Mira finds the map. Bram Osk falls from the lighthouse stairs and dies.
present: [mira, bram]
changes:
  - {id: bram, field: status, value: dead, note: fell from the stairs}
secrets:
  learn:
    - {id: hidden-map, who: mira, note: finds the iron box}
threads:
  close:
    - {id: old-map, outcome: Mira unrolled the map of the drowned city}
quotes:
  - {who: mira, to: bram, text: "I always trusted you, Bram", why: grief}
""",
    3: """chapter: 3
title: The Crossing
pov: mira
date: Day 4
day: 4
location: harbour
summary: Mira buries Bram Osk and the ship leaves the harbour.
present: [mira, bram, ilse]
new: [ilse]
threads:
  touch:
    - {id: old-map, note: the map again}
""",
}


def make(root: Path) -> Path:
    app = root / "keystone"
    shutil.copytree(KIT, app / "tools" / "novelkit", ignore=shutil.ignore_patterns("__pycache__", "page", "fonts", "*.woff2", "*.js", "*.css", "*.png"))
    b = app / "books" / BOOK
    for d in ("chapters", "facts", "canon/characters", "canon/places", "outline", "briefs", "app"):
        (b / d).mkdir(parents=True)
    w = lambda p, t: (b / p).write_text(t, encoding="utf-8", newline="\n")
    w("book.yaml", 'title: "The Lantern Coast"\ngenre: sea adventure\npov: third person limited\ntense: past\n')
    w("style.md", "# Style guide\n- Short sentences by the sea.\n- Nobody explains the magic.\n")
    for i, name, kind in (("mira", "Mira Tolland", "character"), ("bram", "Bram Osk", "character"), ("ilse", "Ilse Renn", "character"), ("harbour", "the harbour", "place")):
        w(f"canon/{kind}s/{i}.md", f"---\nid: {i}\nname: {name}\ntype: {kind}\naliases: [{name.split()[0] if kind == 'character' else 'harbour'}]\n---\nMade up.\n")
    for n, (title, body) in CHAPTERS.items():
        w(f"chapters/{n:04d}.md", f"---\ntitle: {title}\n---\n{body}\n")
        w(f"facts/{n:04d}.yaml", FACTS[n])
    w("briefs/draft-0002.md", CHAPTERS[2][1].replace("Rain fell on the harbour all morning.", "Rain fell on the grey harbour the whole morning.").replace("\n\nAt dusk", "\n\nThe gulls were quiet.\n\nAt dusk"))
    body = CHAPTERS[2][1]
    q = "her hands shook"
    w("app/notes.json", json.dumps({"notes": [
        {"id": "aaaaaaaaaaaa", "ch": 2, "kind": "fix", "text": "too usual, find something else", "quote": q, "before": body[body.index(q) - 20:body.index(q)], "after": body[body.index(q) + len(q):][:20],
         "start": body.index(q), "hash": "x", "status": "open", "created": "2026-12-01", "updated": "2026-12-01"},
        {"id": "bbbbbbbbbbbb", "ch": 1, "kind": "love", "text": "", "quote": "The tide was late.", "before": "", "after": "", "start": 0, "hash": "x", "status": "done", "created": "2026-12-01", "updated": "2026-12-01"}]}))
    w("app/findings.json", json.dumps({"items": [{"id": "cccccccccccc", "ch": 1, "source": "judge", "auto": False, "state": "rejected", "reason": "on purpose", "added": "2026-12-01",
                                                  "quote": "The tide was late.", "text": "flat joke", "kind": "Low"}]}))
    return app


def prints(folder: Path) -> dict:
    return {p.relative_to(folder).as_posix(): hashlib.sha1(p.read_bytes()).hexdigest() for p in folder.rglob("*") if p.is_file()}


@unittest.skipUnless(KIT.is_dir(), "Keystone's code is not on this PC")
class Keystone(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="ovkeystone-", ignore_cleanup_errors=True)
        cls.root = Path(cls.tmp.name)
        (cls.root / "project").mkdir()
        folders.begin(cls.root / "ov", project=cls.root / "project", guarded=([], []))
        f = make(cls.root)
        cls.app = SimpleNamespace(id="keystone", name="Keystone", folder=f, exe=Path(sys.executable), python=True)
        cls.book = f / "books" / BOOK
        cls.tools = {t.name: t for t in keystone.TOOLS}
        cls.before = prints(f)
        cls.real = staticmethod(keystone.run)                                                      # a child needs 3 s to start; one test uses it
        sys.path.insert(0, str(f / "tools"))
        spec = importlib.util.spec_from_file_location("keystone_child", HERE.parent / "link" / "apps" / "keystone_child.py")
        child = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(child)
        keystone.run = lambda cmd, cwd, seconds, feed, cancel: json.dumps(child.answer(json.loads(feed)), default=str)

    @classmethod
    def tearDownClass(cls):
        keystone.run = cls.real
        sys.path.remove(str(cls.app.folder / "tools"))
        now = prints(cls.app.folder)
        cls.tmp.cleanup()
        changed = {k for k in now.keys() | cls.before.keys() if now.get(k) != cls.before.get(k)}
        extra = changed - {f"books/{BOOK}/app/findings.json", f"books/{BOOK}/app/findings.lock"}  # the second is Keystone's own lock for the first
        if extra:
            raise AssertionError(f"files changed that must not: {sorted(extra)}")

    def use(self, tool, **a):
        a = {"book": BOOK, **a}
        t = self.tools[tool]
        safe.check(t.schema, a)
        return t.fn(self.app, a, threading.Event())

    def no(self, tool, **a):
        with self.assertRaises(safe.Refused) as e:
            self.use(tool, **a)
        return str(e.exception)

    def test_chapter_one_part_at_a_time(self):
        r = self.use("chapter", chapter=2)
        self.assertEqual([(x["from"], x["to"]) for x in r["data"]["scenes"]], [(1, 3), (5, 5)])
        self.assertIn("Mira Tolland learns", r["text"])
        self.assertIn("Bram Osk: status", r["text"])
        self.assertNotIn("She unrolled", r["text"])                                  # the map gives no more text than first lines
        t = self.use("chapter", chapter=2, scene=2)["text"]
        self.assertIn("¶5 At dusk", t)
        self.assertNotIn("Rain fell", t)
        self.assertIn("¶2 Mira Tolland found", self.use("chapter", chapter=2, paragraphs="2-3")["text"])
        self.assertIn("Written: 1-3", self.no("chapter", chapter=9))
        self.assertIn("2 scenes", self.no("chapter", chapter=2, scene=7))

    def test_contradictions_quote_both_places(self):
        r = self.use("check_contradictions")
        by = {}
        for x in r["data"]["found"]:
            by.setdefault(x["kind"], []).append(x)
        dead = by["dead but there"][0]
        self.assertEqual([p["ch"] for p in dead["places"]], [2, 3])
        self.assertIn("until he died", dead["places"][0]["quote"])
        self.assertTrue(all(p["quote"] for p in dead["places"]), dead)
        eyes = by["described differently"][0]
        self.assertEqual(eyes["says"], "eyes: brown, then green")
        self.assertIn("brown eyes", eyes["places"][0]["quote"])
        self.assertIn("green eyes", eyes["places"][1]["quote"])
        self.assertEqual(by["time runs backwards"][0]["places"][0]["ch"], 2)
        self.assertEqual(by["goes on after its end"][0]["places"][0]["ch"], 2)
        self.assertIn("I always trusted you", by["noted line is not in the chapter"][0]["says"])
        only = self.use("check_contradictions", who="Bram")["data"]["found"]
        self.assertNotIn("described differently", [x["kind"] for x in only])

    def test_who_knows_what_when(self):
        a = self.use("knows", who="Mira", at=1)
        self.assertFalse(a["data"]["secrets"][0]["knows"])
        self.assertIn("does NOT know hidden-map", a["text"])
        b = self.use("knows", who="Mira")["data"]["secrets"][0]
        self.assertEqual((b["knows"], b["since"]), (True, 2))
        self.assertIn("iron box", b["place"]["quote"])
        self.assertIn("Bram Osk (ch 1), Mira Tolland (ch 2)", self.use("knows", secret="drowned city")["text"])
        self.assertIn("Nobody and nothing", self.no("knows", who="Nemo"))

    def test_style(self):
        self.assertIn("Nobody explains the magic", self.use("style")["text"])
        bad = "A shiver ran down her spine. She let out a breath she didn't know she was holding. " * 12
        r = self.use("style", text=bad)
        self.assertGreater(len(r["data"]["over"]), 0)
        self.assertTrue(any(x["quotes"] for x in r["data"]["over"]))
        f = self.root / "project" / "new.md"
        f.write_text(bad, encoding="utf-8")
        self.assertEqual(self.use("style", file=str(f))["data"]["words"], r["data"]["words"])
        self.assertIn("Chapter 1:", self.use("style", chapter=1)["text"])
        self.no("style", chapter=1, text="x")
        self.assertIn("under 20 words", self.no("style", text="Too short."))

    def test_versions_of_both_keystones(self):
        """Up to 1.3.1 Keystone gives a list, since 1.3.2 a list and a sentence about what it could not read."""
        from link.apps import keystone_child
        from novelkit.features import reading
        rows = [{"id": "cur", "label": "Current chapter file", "kind": "current", "at": "2026-12-30 10:00"}]
        s = mock.Mock(numbers=[2])
        for answer, more in ((rows, ""), ((rows, ""), ""), ((rows, "Not read: the backup folders."), "Not read: the backup folders.")):
            with mock.patch.object(reading, "_versions", lambda *_: answer):
                r = keystone_child.versions(s, {"chapter": 2})
                self.assertEqual(r["data"]["versions"], rows)
                self.assertEqual("Not read" in r["text"], bool(more), r["text"])
        with mock.patch.object(reading, "_versions", lambda *_: ([], "Not read: the backup folders.")):
            with self.assertRaisesRegex(keystone_child.Bad, "no version of chapter 2.*Not read"):
                keystone_child.versions(s, {"chapter": 2})

    def test_versions(self):
        self.assertEqual([v["id"] for v in self.use("versions", chapter=2)["data"]["versions"]], ["cur", "d:draft-0002.md"])
        r = self.use("compare_versions", chapter=2)
        self.assertEqual(r["data"]["changed"], 2)
        self.assertIn("[-grey-]", r["text"])
        self.assertIn("{+", r["text"])
        self.assertIn("only in A ¶5: The gulls were quiet.", r["text"])
        self.assertIn("There is no version", self.no("compare_versions", chapter=2, a="../../x"))

    def test_notes(self):
        r = self.use("notes")
        self.assertEqual([(n["chapter"], n["paragraph"]) for n in r["data"]["notes"]], [(2, 2)])
        self.assertEqual(len(self.use("notes", which="all")["data"]["notes"]), 2)

    def test_find_scene(self):
        r = self.use("find_scene", about="Mira grieves at the funeral")
        self.assertEqual((r["data"]["scenes"][0]["chapter"], r["data"]["scenes"][0]["scene"]), (3, 1))
        self.assertIn("does not understand", r["text"])
        self.assertEqual(self.use("find_scene", about="a promise to keep something secret", who=["Bram"])["data"]["scenes"][0]["chapter"], 1)
        self.assertEqual(self.use("find_scene", about="a dragon wedding")["data"]["scenes"], [])

    def test_suggestions_only_add(self):
        f = self.book / "app" / "findings.json"
        one = {"quote": "her hands shook", "instead": "the map rattled in her hands", "why": "answers the owner's note"}
        self.use("suggest", chapter=2, by="editor", items=[one], dry_run=True)
        self.assertEqual(len(json.loads(f.read_text(encoding="utf-8"))["items"]), 1)
        r = self.use("suggest", chapter=2, by="editor", items=[one, {"paragraph": 5, "why": "a fall off the page?", "kind": "question"}])
        self.assertEqual(len(r["data"]["ids"]), 2)
        items = json.loads(f.read_text(encoding="utf-8"))["items"]
        self.assertEqual((items[0]["id"], items[0]["state"], items[0]["reason"]), ("cccccccccccc", "rejected", "on purpose"))
        self.assertEqual({(x["source"], x["state"]) for x in items[1:]}, {("session", "open")})
        self.assertIn("There is an open suggestion", self.no("suggest", chapter=2, by="other", items=[{**one, "instead": "her hands were cold"}]))
        self.use("suggest", chapter=2, by="other", items=[{**one, "instead": "her hands were cold"}], replace=True)
        self.assertEqual(len(json.loads(f.read_text(encoding="utf-8"))["items"]), 3)
        self.assertIn("not in chapter 2", self.no("suggest", chapter=2, by="x", items=[{"quote": "never written", "why": "w"}]))
        self.assertIn("either", self.no("suggest", chapter=2, by="x", items=[{"why": "w"}]))
        d = json.loads(f.read_text(encoding="utf-8"))
        d["items"][1].update(state="rejected", reason="I like it")
        f.write_text(json.dumps(d), encoding="utf-8")
        self.assertIn("I like it", self.no("suggest", chapter=2, by="x", items=[one], replace=True))
        self.assertIn("rejected: I like it", self.use("suggestions")["text"])
        self.assertEqual(len(self.use("suggestions", all_sources=True)["data"]["suggestions"]), 3)
        self.assertEqual((self.book / "chapters" / "0002.md").read_text(encoding="utf-8").count("her hands shook"), 1)

    def test_the_real_child(self):
        mine, keystone.run = keystone.run, self.real
        try:
            self.assertIn("¶5 At dusk Bram Osk fell", self.use("chapter", chapter=2, scene=2)["text"])
        finally:
            keystone.run = mine

    def test_unknown_book(self):
        self.assertIn(BOOK, self.no("chapter", book="nothing", chapter=1))


if __name__ == "__main__":
    unittest.main()
