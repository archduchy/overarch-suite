"""The term list for a translation (F28): filling, changing, checking a translated chapter, export."""
from __future__ import annotations

import csv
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import _books_guard  # noqa: E402
import _log_guard  # noqa: E402,F401
from novelkit import app  # noqa: E402
from novelkit.book import Book  # noqa: E402
from novelkit.features import publishing, store, termlist  # noqa: E402

DEMO = Path(__file__).resolve().parent / "fixtures" / "demo"


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="nk-terms-"))
        self.book = self.tmp / "books/demo-copy"
        shutil.copytree(DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html", "app"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.tmp / "books")
        self.patch = mock.patch.object(app, "list_books", side_effect=lambda *a, **k: [self.book])
        self.patch.start()
        self.out = mock.patch.object(publishing, "_default_folder", return_value=self.tmp / "exports")
        self.out.start()
        self.p = str(self.book)
        self.api = app.Api(dry_scrape=True)

    def tearDown(self):
        self.patch.stop()
        self.out.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [])

    def x(self, action, **a):
        return self.api.x("terms." + action, {"book": self.p, **a})

    def ok(self, action, **a):
        r = self.x(action, **a)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, word, action, **a):
        before = self.saved()
        r = self.x(action, **a)
        self.assertIn("error", r)
        self.assertIn(word.lower(), r["error"].lower())
        self.assertEqual(self.saved(), before)

    def saved(self):
        f = self.book / "app/translation.json"
        return f.read_bytes() if f.exists() else None

    def lang(self, name="Spanish"):
        return self.ok("lang", do="add", name=name)["id"]

    def rows(self):
        return {r["name"]: r for r in self.ok("state")["rows"]}


class Listing(Base):
    def test_starts_empty_and_reading_writes_nothing(self):
        r = self.ok("state")
        self.assertEqual((r["languages"], r["open"], r["rows"], r["ready"]), ([], "", [], 0))
        self.assertEqual([c["n"] for c in r["chapters"]], [1, 2, 3, 4])
        self.assertIsNone(self.saved())

    def test_languages(self):
        a, b = self.lang(), self.lang("Português (Brasil)")
        self.assertEqual(self.ok("state")["open"], b)
        self.bad("already", "lang", do="add", name="  spanish ")
        self.bad("Type the language", "lang", do="add", name="  ")
        self.bad("signs at most", "lang", do="add", name="x" * 61)
        self.bad("not something", "lang", do="burn", id=a)
        self.bad("not in the list", "lang", do="open", id="l-00000000")
        self.ok("lang", do="open", id=a)
        self.assertEqual(self.ok("state")["open"], a)
        self.ok("lang", do="rename", id=a, name="Spanish (Spain)")
        self.ok("lang", do="remove", id=a)
        r = self.ok("state")
        self.assertEqual(([x["name"] for x in r["languages"]], r["open"]), (["Português (Brasil)"], b))

    def test_fill_gives_empty_cells_and_a_second_fill_keeps_the_words(self):
        a = self.lang()
        n = self.ok("fill", lang=a)["added"]
        rows = self.rows()
        self.assertEqual(len(rows), n)
        self.assertIn("Lin Feng", rows)
        self.assertTrue(all(r["to"] == "" and r["note"] == "" and not r["keep"] for r in rows.values()))
        lin = rows["Lin Feng"]
        self.ok("set", lang=a, id=lin["id"], to="  Lin   Feng de Azul ", note="el héroe")
        self.ok("drop", lang=a, id=rows["Mei Ling"]["id"])
        self.assertEqual(self.ok("fill", lang=a)["added"], 1)
        self.assertEqual((self.rows()["Lin Feng"]["to"], self.rows()["Lin Feng"]["note"]), ("Lin Feng de Azul", "el héroe"))
        self.assertEqual(self.ok("state")["ready"], 1)

    def test_fill_does_not_add_what_the_user_added(self):
        a = self.lang()
        self.ok("add", lang=a, name="lin feng")
        self.ok("fill", lang=a)
        self.assertEqual(sum(r["name"].lower() == "lin feng" for r in self.ok("state")["rows"]), 1)

    def test_only_names_up_to_the_slider(self):
        a = self.lang()
        early = self.ok("fill", lang=a, n=1)["added"]
        self.assertGreater(self.ok("fill", lang=a)["added"], 0)
        self.assertGreater(early, 0)

    def test_set_add_drop_undo(self):
        a = self.lang()
        self.ok("add", lang=a, name="Spirit stone")
        r = self.rows()["Spirit stone"]
        self.assertEqual((r["section"], r["label"]), ("own", "Your own terms"))
        self.ok("set", lang=a, id=r["id"], to="piedra", keep=True)
        self.bad("already", "add", lang=a, name="SPIRIT STONE")
        self.bad("Type the term", "add", lang=a, name="")
        self.bad("signs at most", "set", lang=a, id=r["id"], to="x" * 201)
        self.bad("must be text", "set", lang=a, id=r["id"], to=5)
        self.bad("on or off", "set", lang=a, id=r["id"], keep="yes")
        self.bad("not on the list", "set", lang=a, id="own:nope", to="x")
        self.bad("not in the list", "set", lang="l-12345678", id=r["id"], to="x")
        was = self.ok("drop", lang=a, id=r["id"])["was"]
        self.assertEqual(self.rows(), {})
        self.bad("not on the list", "drop", lang=a, id=r["id"])
        self.ok("drop", lang=a, id=r["id"], back=was)
        self.assertEqual(self.rows()["Spirit stone"], r | {"to": "piedra", "keep": True})
        self.ok("drop", lang=a, id="own:junk", back={"to": 4})
        self.assertEqual(len(self.rows()), 1)

    def test_novel_with_nothing_and_slider_at_zero(self):
        for sub in ("chapters", "facts", "canon"):
            shutil.rmtree(self.book / sub)
            (self.book / sub).mkdir()
        self.api = app.Api(dry_scrape=True)
        self.assertEqual(self.ok("state", n=0)["chapters"], [])
        a = self.lang()
        self.bad("no names yet", "fill", lang=a)
        self.bad("no names yet", "fill", lang=a, n=0)
        self.bad("written chapter", "check", lang=a, chapter=1, text="x")
        self.bad("empty", "export", lang=a, fmt="csv")

    def test_damaged_and_odd_files(self):
        f = self.book / "app/translation.json"
        f.parent.mkdir(exist_ok=True)
        f.write_bytes(b"{broken")
        self.bad("", "lang", do="add", name="Spanish")
        self.assertEqual(f.read_bytes(), b"{broken")
        f.write_text(json.dumps({"languages": [3, {"id": "../x", "name": "a"}, {"id": "l-00000001", "name": "Ok", "terms": {
            "a": 4, "b": {"name": "B", "to": 7, "keep": "yes"}}}], "open": 9}), encoding="utf-8")
        r = self.ok("state")
        self.assertEqual([x["name"] for x in r["languages"]], ["Ok"])
        self.assertEqual((r["rows"][0]["to"], r["rows"][0]["keep"]), ("7", False))


class Checking(Base):
    def setUp(self):
        super().setUp()
        self.a = self.lang()
        f = self.book / "chapters/0004.md"
        f.write_bytes("# Four\n\nOrin met Marta at Grey Harbor. Orin's lamp, the Star Lamp, was cold. The guild sang. Zed laughed.\n".encode())
        self.api = app.Api(dry_scrape=True)

    def term(self, name, **kw):
        self.ok("add", lang=self.a, name=name)
        if kw:
            self.ok("set", lang=self.a, id=self.rows()[name]["id"], **kw)

    def states(self, text):
        r = self.ok("check", lang=self.a, chapter=4, text=text)
        self.assertEqual(r["right"] + len(r["rows"]), r["used"])
        return r, {x["name"]: (x["state"], x["as"]) for x in r["rows"]}

    def test_each_state(self):
        self.term("Orin", keep=True)
        self.term("Marta", to="Martina")
        self.term("Grey Harbor", to="Puerto Gris")
        self.term("Star Lamp", to="Lámpara Estelar")
        self.term("guild", to="gremio")
        self.term("Zed")
        self.term("Dragon", to="Dragón")
        r, s = self.states("Orin vio a Martyna en Grey Harbor. La Lámpara Estelar estaba fría. Cantaban.")
        self.assertEqual(r["used"], 6, "Dragon is not in the chapter")
        self.assertEqual(s, {"Marta": ("other", "Martyna"), "Grey Harbor": ("source", "Grey Harbor"), "guild": ("missing", ""),
                             "Zed": ("empty", "")})
        self.assertEqual((r["right"], r["empty"]), (2, 1))
        self.assertEqual({x["name"]: x["there"] for x in r["rows"]}["Marta"], 1)

    def test_endings_accents_and_apostrophes(self):
        self.term("Orin", to="Orín")
        self.term("guild", to="gremio")
        _, s = self.states("ORI\u0301N y los gremios")
        self.assertEqual(s, {})
        _, s = self.states("Florín y congremio")
        self.assertEqual(s["guild"][0], "missing", "inside another word does not count")

    def test_languages_without_spaces(self):
        self.term("Orin", to="奥林")
        self.term("Marta", to="玛塔")
        _, s = self.states("今天奥林来了。")
        self.assertEqual(s, {"Marta": ("missing", "")})

    def test_other_names_of_a_character_count(self):
        (self.book / "chapters/0004.md").write_text("# Four\n\nThey saw Young Master Lin there.\n", encoding="utf-8")
        self.api = app.Api(dry_scrape=True)
        self.ok("fill", lang=self.a)
        self.ok("set", lang=self.a, id="e:lin-feng", to="Lin Viento")
        _, s = self.states("Nada.")
        self.assertIn("Lin Feng", s)

    def test_wrong_input_and_nothing_is_saved(self):
        self.term("Orin", keep=True)
        self.bad("Paste", "check", lang=self.a, chapter=4, text=" \n")
        self.bad("written chapter", "check", lang=self.a, chapter=9, text="x")
        self.bad("written chapter", "check", lang=self.a, chapter="4", text="x")
        self.bad("written chapter", "check", lang=self.a, chapter=True, text="x")
        self.bad("too long", "check", lang=self.a, chapter=4, text="x" * (termlist.MAX_TEXT + 1))
        before = self.saved()
        self.states("secret words")
        self.assertEqual(self.saved(), before)
        self.assertNotIn(b"secret", before)


class Export(Base):
    def test_csv_and_text(self):
        a = self.lang("Spanish/../x")
        for name, kw in (("Orin", {"keep": True}), ("=cmd()", {"to": "+1", "note": "@x"}), ("Marta", {"to": 'Mar, "ta"'}), ("Zed", {})):
            self.ok("add", lang=a, name=name)
            if kw:
                self.ok("set", lang=a, id=self.rows()[name]["id"], **kw)
        r = self.ok("export", lang=a, fmt="csv")
        self.assertEqual(r["terms"], 4)
        found = [f for f in self.tmp.rglob("*.csv")]
        self.assertEqual([f.name for f in found], [r["name"]])
        self.assertTrue(found[0].resolve().is_relative_to(self.tmp.resolve()))
        raw = found[0].read_bytes()
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
        t = {x[0]: x for x in csv.reader(io.StringIO(raw.decode("utf-8-sig")))}
        self.assertEqual(t["Orin"][1:3], ["Orin", "yes"])
        self.assertEqual(t["'=cmd()"][1:4], ["'+1", "", "'@x"])
        self.assertEqual(t["Marta"][1], 'Mar, "ta"')
        text = self.ok("export", lang=a, fmt="text")["text"]
        for line in ("Orin = keep", "=cmd() = +1  (@x)", "Zed = (open)", "Your own terms"):
            self.assertIn(line, text.split("\n"))
        self.bad("CSV or text", "export", lang=a, fmt="exe")


class Page(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_the_count_follows_a_save(self):
        src = (Path(termlist.__file__).resolve().parents[1] / "page/87-bookops.js").read_text(encoding="utf-8")
        i = src.index("d.ready=d.rows.filter(")
        line = src[i:src.index(";for", i)]
        ready = src[src.index("const readyText="):]
        self.assertIn('id="boReady"', src)
        js = ('const num=String,say=(n,w)=>n+" "+w+"s",el={},q=s=>s==="#boReady"?el:null;' + ready[:ready.index("\n")] +
              'const d={ready:0,rows:[{to:"Uno"},{keep:true},{}]};' + line + ";process.stdout.write(el.textContent)")
        r = subprocess.run([shutil.which("node"), "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual((r.returncode, r.stdout), (0, "2 of 3 terms filled in"), r.stderr)


class Big(Base):
    def test_1200_chapters(self):
        big = self.tmp / "books/big"
        subprocess.run([sys.executable, str(DEMO.parents[1] / "gen_big_book.py"), str(big)], check=True, capture_output=True, timeout=300)
        self.book, self.p = big, str(big)
        self.api = app.Api(dry_scrape=True)
        t = time.perf_counter()
        self.api.load(self.p)
        base = time.perf_counter() - t
        limit = max(1.0, base)
        a = self.lang()
        self.ok("fill", lang=a)
        body = Book(big).chapter_body(1200)
        took = {}
        for name, kw in (("state", {}), ("fill", {"lang": a}), ("add", {"lang": a, "name": "Zz"}),
                         ("check", {"lang": a, "chapter": 1200, "text": body}), ("export", {"lang": a, "fmt": "csv"})):
            t = time.perf_counter()
            self.ok(name, **kw)
            took[name] = round(time.perf_counter() - t, 2)
        print("terms, 1,200 chapters:", took, "load", round(base, 2))
        self.assertLess(max(took.values()), limit)


if __name__ == "__main__":
    unittest.main()
