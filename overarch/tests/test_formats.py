"""The examples of link/guides/formats.md, given to each app's own reader: every one is taken without a complaint, and what the page calls
needed is really asked for. The apps' code is only read; every file a reader wants stands in a throwaway folder."""
import copy
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
from link import shared  # noqa: E402
from link.small import _node  # noqa: E402
from link.tools import Tools  # noqa: E402

PAGE = (HERE.parent / "link" / "guides" / "formats.md").read_text(encoding="utf-8")
SHOWN = dict(re.findall(r"^### (\S[^\n]*)\n(?:(?!^#|^```)[^\n]*\n)*```\w+\n(.*?)^```$", PAGE, re.M | re.S))
T = Tools(HERE.parent)

KEYSTONE = """
import json, sys
sys.path.insert(0, sys.argv[1])
from novelkit.book import Book, BookError
from novelkit.lint import lint
out = []
for f in sys.argv[2:]:
    try:
        b = Book(f)
        out.append({"title": b.title, "words": b.chapter_info(1)["words"], "text": b.chapter_body(1), "ids": list(b.entities()), "facts": b.facts(),
                    "issues": [[i.level, i.code, i.msg] for i in lint(b)]})
    except BookError as e:
        out.append({"refused": str(e)})
print(json.dumps(out))
"""
CHECKPOINT = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from marquee.registry import Registry
out = []
for i, text in enumerate(json.load(sys.stdin)):
    f = Path(sys.argv[2]) / f"games{i}.json"
    f.write_text(text, encoding="utf-8")
    r = Registry(f)
    out.append([r.error, r.games])
print(json.dumps(out))
"""
EASEL = """
import json, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import pixelhub, pixelmore
root, said = Path(sys.argv[2]), []
pixelmore.LOG = lambda r, text: said.append(text)
pixelhub.fault = lambda text, *a, **k: said.append(text)
d = root / "output" / "wave"
print(json.dumps({"sheet": pixelhub._sheet(d, "wave"), "beside": pixelmore.beside(root, d / "wave_1x.gif"), "builds": pixelmore.builds(root), "said": said}))
"""
COMMONS = """
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = process.argv[2], load = (f) => import(pathToFileURL(path.join(root, f)).href), out = [];
const { Boards } = await load('host/boards.mjs'), { cleanObject } = await load('app/page/shared/schema.js');
const b = new Boards(path.join(root, 'data')); fs.mkdirSync(path.join(root, 'data', 'boards'), { recursive: true });
for (const text of JSON.parse(fs.readFileSync(path.join(root, 'ask.json'), 'utf8'))) {
  try { const got = await b.putIn(text), r = await b.open(got.id || got); // {id, missing} since Commons 1.5.1
    out.push({ name: r.door.name, objs: [...r.objs.values()], clean: JSON.parse(text).objs.map((o) => cleanObject(o) !== null) }); }
  catch (e) { out.push({ refused: String(e.message) }); }
}
await b.stop(); console.log(JSON.stringify(out)); process.exit(0);
"""
ARMATURE = """
const path = require('node:path'), root = process.argv[2];
let text = ''; process.stdin.on('data', (d) => { text += d; }).on('end', async () => {
  const { M } = await require(path.join(root, 'tools/tests/lib-bundles.cjs')).open(path.join(root, 'app/out'));
  const pick = (r) => r.ok ? { ok: true, layers: r.doc.layers?.length ?? 0, at: ['RightShoulder.rotation.pitch', 'cam.zoom'].map((id) => M.valueAt(r.doc, id, 0.5)), again: r.doc.kind === 'scene' ? M.serializeScene(r.doc) : M.serialize(r.doc) } : { ok: false, error: r.error };
  console.log(JSON.stringify(JSON.parse(text).map(([kind, t]) => pick(kind === 'scene' ? M.parseScene(t) : M.parse(t)))));
});
"""


def folder(id: str, *inside: str) -> Path:
    """An app's folder; the test is left out where the app, or the part of its code that reads the file, isn't there."""
    f = Path(T.app(id).folder)
    if not f.joinpath(*inside).exists():
        raise unittest.SkipTest(f"the code of {id} is not on this PC")
    return f


def run(cmd: list, feed: str = ""):
    r = subprocess.run([str(c) for c in cmd], input=feed, capture_output=True, text=True, encoding="utf-8", timeout=120, creationflags=0x08000000)
    if r.returncode:
        raise AssertionError(r.stderr[-3000:])
    return json.loads(r.stdout.strip().splitlines()[-1])


def without(text: str, *way) -> str:
    """The JSON without the field at the end of this way."""
    d = json.loads(text)
    at = d
    for k in way[:-1]:
        at = at[k]
    del at[way[-1]]
    return json.dumps(d)


class Formats(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp(prefix="formats-"))
        self.addCleanup(shutil.rmtree, self.t, True)

    def test_page(self):
        self.assertEqual(sorted(SHOWN), sorted(re.findall(r"^### (.+)$", PAGE, re.M)))  # every file named has its example
        self.assertEqual(len(SHOWN), 12)
        for name, text in SHOWN.items():
            if name.endswith((".json", ".r6anim", ".r6scene")):
                with self.subTest(name):
                    self.assertIsInstance(json.loads(text), dict)
        said = next(t for t in shared.make(T) if t.name == "guide").fn(T.app("overarch"), {"app": "formats"}, None)
        self.assertIn("what a script may write", said)
        self.assertNotIn("{folder:", said)
        for app in T.every():
            if app.id != "overarch":
                self.assertRegex(PAGE, rf"(?m)^\|[^|]*{app.name}", app.id)  # each app has its row, also "none" and "never by hand"

    def test_keystone(self):
        kit = folder("keystone", "tools", "novelkit", "book.py") / "tools"
        names = [n for n in SHOWN if n.endswith((".yaml", ".md"))]
        self.assertEqual(len(names), 4)

        def book(name: str, **other) -> Path:
            """A book of the four examples; `other`: a text in place of one of them, None leaves it out."""
            for n in names:
                text = other.get(n.split("/")[0].split(".")[0], SHOWN[n])
                if text is not None:
                    f = self.t / name / n
                    f.parent.mkdir(parents=True, exist_ok=True)
                    f.write_text(text, encoding="utf-8")
            return self.t / name
        fact = SHOWN["facts/0001.yaml"]
        good, bare, headless, no_summary, wrong, no_card = run([sys.executable, "-B", "-c", KEYSTONE, kit, book("good"), book("bare", book=None),
            book("headless", chapters=SHOWN["chapters/0001.md"].split("---\n")[2]), book("no-summary", facts=re.sub(r"(?m)^summary:.*\n", "", fact)),
            book("wrong", facts=fact.replace("chapter: 1", "chapter: 2")), book("no-card", canon=None)])
        self.assertEqual((good["title"], good["words"], good["ids"]), ("The Jade Gate", 8, ["lin-feng"]))
        self.assertEqual([i for i in good["issues"] if i[0] in ("error", "warn")], [])
        self.assertEqual(good["facts"]["1"]["present"], ["lin-feng"])
        self.assertIn("no book.yaml", bare["refused"])
        self.assertEqual((headless["words"], [i for i in headless["issues"] if i[0] == "error"]), (8, []))
        self.assertIn("no-summary", [i[1] for i in no_summary["issues"]])
        self.assertGreater(len(wrong["issues"]), len(good["issues"]))
        self.assertGreater(len(no_card["issues"]), len(good["issues"]))

    def test_checkpoint(self):
        app = folder("marquee", "marquee", "registry.py")
        text = SHOWN["games.json"]
        needed = [("root",), ("games",), *(("games", 0, k) for k in ("id", "name", "about", "folders")), ("games", 0, "places", 0, "id"), ("games", 0, "places", 0, "name"),
                  *(("games", 0, "status", k) for k in ("is", "file", "quote"))]
        free = [("games", 0, "status"), ("games", 0, "places"), ("games", 0, "places", 0, "start")]
        good, *rest = run([sys.executable, "-B", "-c", CHECKPOINT, app, self.t], json.dumps([text, *(without(text, *w) for w in needed + free)]))
        self.assertEqual((good[0], [g["name"] for g in good[1]], good[1][0]["status"]["is"]), ("", ["Tower Run"], "in progress"))
        for way, (error, _) in zip(needed + free, rest, strict=True):
            with self.subTest(way):
                (self.assertEqual if way in free else self.assertNotEqual)(error, "")

    def test_easel(self):
        app = folder("easel", "tools", "pipeline", "pixelmore.py")
        for n in ("output/wave/wave_sheet.json", "output/wave/round.json", "output/wave/checks.json", ".pixelhub/builds/wave.json"):
            f = self.t / n
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(SHOWN[n], encoding="utf-8")
        (self.t / "output/wave/wave_1x.gif").write_bytes(b"GIF89a")
        (self.t / ".pixelhub/builds/other.json").write_text('{"anim": "wave"}', encoding="utf-8")  # without a state it isn't shown
        d = run([sys.executable, "-B", "-c", EASEL, app / "tools" / "pipeline", self.t])
        self.assertEqual(d["said"], [])
        self.assertEqual(d["sheet"], json.loads(SHOWN["output/wave/wave_sheet.json"]))
        self.assertEqual(d["beside"]["checks"], json.loads(SHOWN["output/wave/checks.json"])["checks"])
        self.assertEqual({k: d["beside"][k] for k in ("changed", "answers", "beats")}, {k: v for k, v in json.loads(SHOWN["output/wave/round.json"]).items() if k != "inputs"})
        self.assertEqual([(b["name"], b["state"], b["text"], b["since"]) for b in d["builds"]], [("wave", "building", "round 3", "2026-01-05 14:20")])

    def test_commons(self):
        app = folder("commons", "host", "boards.mjs")
        for d in ("app/page/js", "app/page/shared", "host"):
            shutil.copytree(app / d, self.t / d)
        (self.t / "package.json").write_text('{"type":"module"}', encoding="utf-8")
        (self.t / "read.mjs").write_text(COMMONS, encoding="utf-8")
        text = SHOWN["board.json"]
        gone = [("objs", 1, "id"), ("objs", 1, "t"), ("objs", 3, "a"), ("objs", 3, "e")]  # such a thing is left out
        free = [("name",), ("pics",), ("objs", 1, "c"), ("objs", 1, "w")]
        (self.t / "ask.json").write_text(json.dumps([text, without(text, "board"), without(text, "objs"), *(without(text, *w) for w in gone + free)]), encoding="utf-8")
        good, no_board, no_objs, *rest = run([_node(T.app("commons")), self.t / "read.mjs", self.t])
        asked = json.loads(text)["objs"]
        self.assertEqual((good["name"], good["clean"], len(good["objs"])), ("Roof ideas", [True] * 4, 4))
        for a in asked:
            b = next(o for o in good["objs"] if o["id"] == a["id"])
            self.assertEqual({k: b[k] for k in a}, a)
        self.assertTrue(no_board.get("refused") and no_objs.get("refused"))
        for way, r in zip(gone + free, rest, strict=True):
            with self.subTest(way):
                self.assertEqual(len(r["objs"]), 3 if way in gone else 4)

    def test_armature(self):
        app = folder("armature", "tools", "tests", "lib-bundles.cjs")
        (self.t / "read.cjs").write_text(ARMATURE, encoding="utf-8")
        anim, scene = SHOWN["Wave/Wave.r6anim"], SHOWN["Wave Scene/Wave Scene.r6scene"]

        def every(d, way=()):
            """The way to each field of the file, but not to the rows of tracks and statics: which rows there are is free."""
            for k, v in d.items() if isinstance(d, dict) else enumerate(d) if isinstance(d, list) else ():
                if isinstance(d, dict) and way not in (("tracks",), ("statics",)):
                    yield (*way, k)
                yield from every(v, (*way, k))
        cases = [(kind, way) for kind, t in (("animation", anim), ("scene", scene)) for way in every(json.loads(t))]
        texts = {"animation": anim, "scene": scene}
        extra = json.dumps({**json.loads(anim), "mine": 1})
        noted = json.loads(anim) | {"schema": 2, "markers": [{"t": 0.5, "name": "hit", "note": "", "length": 0}]}
        plain = json.loads(anim) | {"markers": [{"t": 0.5, "name": "hit"}]}
        ask = [("animation", anim), ("scene", scene), ("animation", extra), ("animation", json.dumps(noted)), ("animation", json.dumps(plain)), *((k, without(texts[k], *w)) for k, w in cases)]
        a, s, more, with_note, marker, *rest = run([_node(T.app("commons")), self.t / "read.cjs", app], json.dumps(ask))
        self.assertTrue(a["ok"] and s["ok"], (a, s))
        self.assertEqual((a["at"][0], s["at"][1], s["layers"]), (90, 40, 2))
        self.assertEqual((json.loads(a["again"]), json.loads(s["again"])), (json.loads(anim), json.loads(scene)))  # Armature would save them just so
        self.assertIn("unknown field mine", more["error"])
        self.assertTrue(with_note["ok"] and marker["ok"], (with_note, marker))
        self.assertGreater(len(cases), 50)
        self.assertEqual([c for c, r in zip(cases, rest, strict=True) if r["ok"]], [("animation", ("meta", "takeOf")), ("animation", ("meta", "take"))])  # every other field shown is needed


if __name__ == "__main__":
    unittest.main()
