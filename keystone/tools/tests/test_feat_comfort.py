"""Batch G (comfort and numbers): easier reading, tabs, table export, saved filters, dialogue mix, two-novel comparison,
reader polls. Runs on temp copies of the demo book; books/ is never touched."""
from __future__ import annotations

import base64
import csv
import io
import json
import re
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
import _log_guard  # noqa: E402,F401

from novelkit import app  # noqa: E402
from novelkit.features import history, settings, store  # noqa: E402
import _books_guard  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-comfort-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.listed = [self.book]
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups" / "auto", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", side_effect=lambda *a, **k: list(self.listed)),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo")]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [], "books/ was changed by a test")

    def x(self, action_, **a):
        return self.api.x(action_, a)

    def ok(self, action_, **a):
        r = self.api.x(action_, a)
        self.assertNotIn("error", r, r)
        return r


# ---------------------------------------------------------------------------------------------- easier reading
def _vars(css: str, selector: str) -> dict:
    m = re.search(r"(?m)^" + re.escape(selector) + r"\{([^}]*)\}", css)
    assert m, selector
    return {k.strip(): v.strip() for k, v in (p.split(":", 1) for p in m.group(1).split(";") if ":" in p)}


def _lum(hexcol: str) -> float:
    h = hexcol.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    def f(c):
        c = int(c, 16) / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(h[0:2]) + 0.7152 * f(h[2:4]) + 0.0722 * f(h[4:6])


def _ratio(a, b):
    x, y = sorted((_lum(a), _lum(b)), reverse=True)
    return (x + 0.05) / (y + 0.05)


class ReadingTests(Base):
    def test_line_and_letter_spacing_are_kept_and_bad_values_fall_back(self):
        p = self.ok("reading.prefs")["prefs"]
        self.assertEqual((p["leading"], p["spacing"]), ("normal", "normal"))
        p = self.ok("reading.prefs", values={"leading": "loose", "spacing": "wide"})["prefs"]
        self.assertEqual((p["leading"], p["spacing"]), ("loose", "wide"))
        p = self.ok("reading.prefs", values={"leading": "huge", "spacing": "<x>"})["prefs"]
        self.assertEqual((p["leading"], p["spacing"]), ("loose", "wide"))  # a bad value keeps the old one

    def test_strong_contrast_setting(self):
        self.assertFalse(settings.load()["contrast"])
        self.assertTrue(self.ok("settings.set", values={"contrast": True})["settings"]["contrast"])
        self.assertIn("error", self.x("settings.set", values={"contrast": "yes"}))
        self.assertTrue(settings.load()["contrast"])

    def test_strong_contrast_text_is_at_least_7_to_1_in_both_themes(self):
        bible = (PAGE.parent / "bible_page.html").read_text(encoding="utf-8")
        own = (PAGE / "92-comfort.css").read_text(encoding="utf-8")
        dark = _vars(bible.replace("\r", ""), ":root")
        # the :root block of the page spans several lines
        def block(start):
            i = bible.index(start)
            body = bible[i + len(start):bible.index("}", i)]
            return {k.strip(): v.strip() for k, v in (p.split(":", 1) for p in body.split(";") if ":" in p and "--" in p)}
        dark, light = block(":root{"), block(":root.light{")
        own = own.replace("\r", "")
        dark.update(_vars(own, ":root.hc"))
        light.update(_vars(own, ":root.light.hc"))
        for name, v in (("dark", dark), ("light", light)):
            grounds = [v["--card"], v["--canvas"]]
            for t in ("--ink", "--ink2", "--mute", "--blue", "--badfg", "--okfg", "--warnfg"):
                for g in grounds:
                    self.assertGreaterEqual(_ratio(v[t], g), 7, f"{name} {t} on {g}")
            for fg, bg in (("--badfg", "--badbg"), ("--okfg", "--okbg"), ("--warnfg", "--warnbg")):
                self.assertGreaterEqual(_ratio(v[fg], v[bg]), 7, f"{name} {fg} on {bg}")
            self.assertGreaterEqual(_ratio("#0b0b14" if name == "dark" else "#ffffff", v["--blue"]), 7, name + " primary button")
        for sel, bg in ((":root.hc #reader.rt-sepia #rbody", "#f4ecd8"), (":root.hc #reader.rt-light #rbody", "#fdfdfb"),
                        (":root.hc #reader.rt-dark #rbody", "#1a1a20")):
            for k, c in _vars(own, sel).items():
                if k in ("--ink", "--ink2", "--mute", "--blue"):
                    self.assertGreaterEqual(_ratio(c, bg), 7, f"{sel} {k}")


# ---------------------------------------------------------------------------------------------- tabs
class TabTests(Base):
    def test_tabs_setting_is_checked_and_kept(self):
        self.assertEqual(settings.load()["tabs"], {"hidden": [], "order": {}})
        v = {"hidden": ["Graph", "Graph"], "order": {"Story": ["Secrets", "Graph"]}}
        got = self.ok("settings.set", values={"tabs": v})["settings"]["tabs"]
        self.assertEqual(got, {"hidden": ["Graph"], "order": {"Story": ["Secrets", "Graph"]}})
        for bad in ([1], {"hidden": "Graph"}, {"hidden": [3]}, {"order": []}, {"order": {"Story": [None]}}, {"hidden": ["x" * 99]}):
            self.assertIn("error", self.x("settings.set", values={"tabs": bad}), bad)
        self.assertEqual(settings.load()["tabs"]["hidden"], ["Graph"])

    @unittest.skipUnless(NODE, "node is not installed")
    def test_order_hidden_and_the_group_that_would_come_up_empty(self):
        core = (PAGE / "00-core.js").read_text(encoding="utf-8")
        i = core.index("const tabPref=")
        j = core.index("\nfunction groups()", i)
        js = ("const V=new Map();['A','B','C'].forEach((n,i)=>V.set(n,{name:n,group:'G',order:i}));"
              "const window={},OA={settings:null};\n" + core[i:j] + """
const out=[];const t=x=>out.push(x);
t(shown('G'));window.OA=OA;OA.settings={tabs:{hidden:['A'],order:{G:['C','A']}}};
t(leaves('G'));t(shown('G'));t(shown('G','A'));OA.settings={tabs:{hidden:['A','B','C']}};t(shown('G'));
console.log(JSON.stringify(out))""")
        out = json.loads(subprocess.run([NODE, "-e", js], capture_output=True, text=True, check=True).stdout)
        self.assertEqual(out, [["A", "B", "C"], ["C", "A", "B"], ["C", "B"], ["C", "A", "B"], ["A", "B", "C"]])


# ---------------------------------------------------------------------------------------------- table export
def _png(w=4, h=3):
    from PIL import Image
    b = io.BytesIO()
    Image.new("RGB", (w, h), (10, 20, 30)).save(b, "PNG")
    return b.getvalue()


class ExportTests(Base):
    def setUp(self):
        super().setUp()
        from novelkit.features import publishing
        self.out = self.tmp / "exports"
        p = mock.patch.object(publishing, "_default_folder", return_value=self.out)
        p.start()
        self.patches.append(p)

    def test_csv_keeps_numbers_and_disarms_formulas(self):
        rows = [["Name", "Change", "Note"], ["=HYPERLINK(1)", -3, "+12%"], ["@x", "-1,200", "- a dash"], ["plain, comma", None, True]]
        r = self.ok("comfort.export_csv", name="Stats: a/b", rows=rows)
        raw = Path(r["path"]).read_bytes()
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
        got = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
        self.assertEqual(got, [["Name", "Change", "Note"], ["'=HYPERLINK(1)", "-3", "+12%"], ["'@x", "-1,200", "'- a dash"],
                               ["plain, comma", "", "yes"]])
        again = self.ok("comfort.export_csv", name="Stats: a/b", rows=rows)
        self.assertNotEqual(again["name"], r["name"])  # never overwrites
        self.assertEqual(Path(r["path"]).parent, self.out)

    def test_csv_refuses_nonsense(self):
        for bad in ([], "x", [1], [[{}]], [["a"] * 200]):
            self.assertIn("error", self.x("comfort.export_csv", name="t", rows=bad), bad)
        self.assertFalse(self.out.exists() and list(self.out.iterdir()))

    def test_png_is_checked(self):
        data = "data:image/png;base64," + base64.b64encode(_png()).decode()
        r = self.ok("comfort.export_png", name="chart", data=data)
        self.assertEqual(Path(r["path"]).read_bytes(), _png())
        bad = ["", "data:image/svg+xml;base64,PHN2Zz4=", "!!!", base64.b64encode(b"GIF89a....").decode(),
               base64.b64encode(b"\x89PNG\r\n\x1a\nrubbish").decode(), "A" * (15 * 1024 * 1024)]
        for d in bad:
            self.assertIn("error", self.x("comfort.export_png", name="c", data=d), d[:40])


# ---------------------------------------------------------------------------------------------- saved filters
class FilterTests(Base):
    def test_save_replace_and_delete(self):
        self.assertEqual(self.ok("comfort.filters", book=self.B)["items"], [])
        self.ok("comfort.filter_save", book=self.B, view="Threads", name="Old", q="oath", older="20")
        r = self.ok("comfort.filter_save", book=self.B, view="Threads", name="old", older=5)
        self.ok("comfort.filter_save", book=self.B, view="Problems", name="Old", pstate="later", older=9)
        items = self.ok("comfort.filters", book=self.B)["items"]
        self.assertEqual([(i["view"], i["name"], i["older"], i["pstate"]) for i in items],
                         [("Threads", "old", 5, ""), ("Problems", "Old", 0, "later")])
        self.ok("comfort.filter_delete", book=self.B, id=r["item"]["id"])
        self.assertEqual(len(self.ok("comfort.filters", book=self.B)["items"]), 1)
        self.assertTrue((self.book / "app" / "filters.json").is_file())

    def test_wrong_input(self):
        for bad in (dict(view="Graph", name="x"), dict(view="Threads", name=" "), dict(view="Threads", name=3),
                    dict(view="Threads", name="x", older=-1), dict(view="Threads", name="x", older="soon")):
            self.assertIn("error", self.x("comfort.filter_save", book=self.B, **bad), bad)
        self.assertEqual(self.ok("comfort.filters", book=self.B)["items"], [])


# ---------------------------------------------------------------------------------------------- dialogue mix
class MixTests(Base):
    def test_speech_is_counted_exactly(self):
        from novelkit.features.comfort import mix_of
        m = mix_of('# Title words here\n"Run now," she said. The hall was dark and cold.\n\u201cI will not\u201d\n'
                   'He was running to the door.')
        self.assertEqual(m, {"speech": 5, "action": 2 + 6, "description": 6})
        self.assertEqual(mix_of(""), {"speech": 0, "action": 0, "description": 0})

    def test_per_chapter_and_as_of(self):
        r = self.ok("comfort.mix", book=self.B)
        self.assertEqual([x["ch"] for x in r["rows"]], [1, 2, 3, 4])
        for row in r["rows"]:
            self.assertAlmostEqual(row["speech"] + row["action"] + row["description"], 100, delta=0.2)
        self.assertEqual(r["missing"], 0)
        self.assertEqual(len(self.ok("comfort.mix", book=self.B, n=2)["rows"]), 2)
        self.assertEqual(self.ok("comfort.mix", book=self.B, n=0)["rows"], [])


# ---------------------------------------------------------------------------------------------- two novels
class CompareTests(Base):
    def setUp(self):
        super().setUp()
        self.other = self.books / "second"
        shutil.copytree(self.book, self.other)
        self.listed.append(self.other)

    def numbers(self, book, text):
        (book / "metrics").mkdir(exist_ok=True)
        (book / "metrics" / "chapters.csv").write_text(text, encoding="utf-8")

    def test_nothing_picked_and_a_gone_book(self):
        r = self.ok("comfort.compare", book=self.B)
        self.assertEqual([Path(o["path"]).name for o in r["others"]], ["second"])
        self.assertIsNone(r["a"])
        self.assertIsNone(self.ok("comfort.compare", book=self.B, other=str(self.tmp / "gone"))["a"])

    def test_chapter_numbers_side_by_side_and_one_without(self):
        self.numbers(self.book, "chapter,views,comments\n1,100,2\n2,80,1\n")
        r = self.ok("comfort.compare", book=self.B, other=str(self.other))
        self.assertEqual((len(r["a"]["chapters"]), r["b"]["chapters"]), (2, []))
        self.numbers(self.other, "chapter,views\n1,50\n")
        r = self.ok("comfort.compare", book=self.B, other=str(self.other))
        self.assertEqual(r["b"]["chapters"][0]["views"], 50)

    def test_age_in_days(self):
        from novelkit.features.comfort import _by_age
        rows = [{"date": "2026-01-03", "published": "2026-01-01", "platform": "a", "views": 5},
                {"date": "2026-01-03", "published": "2026-01-01", "platform": "b", "views": "1,000", "followers": 2},
                {"date": "2026-01-02", "published": "", "platform": "a", "views": 9},
                {"date": "2025-12-01", "published": "2026-01-01", "platform": "a", "views": 9}]
        self.assertEqual(_by_age({"rows": rows}), [{"age": 2, "views": 1005.0, "followers": 2.0}])


# ---------------------------------------------------------------------------------------------- polls
class PollTests(Base):
    POLL = {"question": "Who wins?", "where": "Author note", "date": "2026-12-01",
            "options": [{"text": "Hero", "count": "7"}, {"text": "Demon", "count": ""}, {"text": " ", "count": 3}]}

    def test_save_edit_order_and_delete(self):
        self.assertEqual(self.ok("comfort.polls", book=self.B)["items"], [])
        a = self.ok("comfort.poll_save", book=self.B, poll=self.POLL)["item"]
        self.assertEqual(a["options"], [{"text": "Hero", "count": 7}, {"text": "Demon", "count": 0}])
        b = self.ok("comfort.poll_save", book=self.B, poll={**self.POLL, "date": "2026-12-09"})["item"]
        self.ok("comfort.poll_save", book=self.B, poll={**a, "open": False, "decided": "The hero"})
        items = self.ok("comfort.polls", book=self.B)["items"]
        self.assertEqual([(p["id"], p["open"]) for p in items], [(b["id"], True), (a["id"], False)])
        self.ok("comfort.poll_delete", book=self.B, id=a["id"])
        self.assertEqual(len(self.ok("comfort.polls", book=self.B)["items"]), 1)

    def test_wrong_input(self):
        P = self.POLL
        for bad in ([], {**P, "question": ""}, {**P, "options": "x"}, {**P, "options": [{"text": "one"}]},
                    {**P, "date": "tomorrow"}, {**P, "options": [{"text": "a", "count": -2}, {"text": "b"}]}):
            self.assertIn("error", self.x("comfort.poll_save", book=self.B, poll=bad), bad)
        self.assertEqual(self.ok("comfort.polls", book=self.B)["items"], [])


# ---------------------------------------------------------------------------------------------- the undo strip
class UndoTests(Base):
    def ch(self, n=1) -> Path:
        return self.book / "chapters" / f"{n:04d}.md"

    def save_chapter(self, n=1, add="\nOne more line.\n") -> dict:
        o = self.ok("edit.chapter_open", book=self.B, n=n)
        r = self.ok("edit.chapter_save", book=self.B, n=n, body=o["body"] + add, stamp=o["stamp"])
        return {"chapter": n, "version": r["version"], "stamp": r["stamp"]}

    def undo(self, files, **a) -> dict:
        return self.ok("comfort.undo", book=self.B, files=files, **a)

    def test_chapter_card_and_plan_go_back_byte_for_byte_and_the_undo_is_in_history(self):
        plan = self.book / "outline" / "plan.yaml"
        card = next((self.book / "canon").rglob("*.md"))
        was = {p: p.read_bytes() for p in (self.ch(), plan, card)}
        f = self.save_chapter()
        self.assertTrue(self.ok("edit.chapter_open", book=self.B, n=1)["changed_since_ingest"])
        self.assertTrue(self.undo([f])["undone"])
        self.assertFalse(self.ok("edit.chapter_open", book=self.B, n=1)["changed_since_ingest"])
        self.assertEqual(history.versions(self.ch())[0]["reason"], "undo")
        c = self.ok("edit.card_open", book=self.B, id=card.stem)
        r = self.ok("edit.card_save", book=self.B, id=card.stem, text=c["text"] + "\nmore\n", stamp=c["stamp"])
        self.assertTrue(self.undo([{"card": card.stem, "version": r["version"], "stamp": r["stamp"]}])["undone"])
        d = self.ok("planplus.form", path=self.B)
        r = self.ok("planplus.save", path=self.B, ch=d["ch"], values={"goal": "Reach the gate"}, stamp=d["stamp"])
        self.assertNotEqual(plan.read_bytes(), was[plan])
        self.assertTrue(self.undo([{"plan": True, "version": r["version"], "stamp": r["stamp"]}])["undone"])
        for p, data in was.items():
            self.assertEqual(p.read_bytes(), data, p.name)

    def test_one_changed_file_stops_the_whole_undo(self):
        a, b = self.save_chapter(1), self.save_chapter(2)
        self.ch(2).write_bytes(self.ch(2).read_bytes() + b"typed elsewhere")
        now = [self.ch(1).read_bytes(), self.ch(2).read_bytes()]
        r = self.undo([a, b])
        self.assertFalse(r["undone"])
        self.assertIn("chapter 2 changed after that", r["why"])
        self.assertEqual([self.ch(1).read_bytes(), self.ch(2).read_bytes()], now)
        self.ch(2).unlink()
        self.assertFalse(self.undo([a, b])["undone"])
        self.assertEqual(self.ch(1).read_bytes(), now[0])

    def test_a_write_that_fails_half_way_puts_the_first_file_right_again(self):
        a, b = self.save_chapter(1), self.save_chapter(2)
        now = [self.ch(1).read_bytes(), self.ch(2).read_bytes()]
        real = store.safe_write

        def broken(path, text, *x, **k):
            if Path(path).name == "0002.md":
                raise PermissionError("in use")
            return real(path, text, *x, **k)
        with mock.patch.object(store, "safe_write", side_effect=broken):
            r = self.undo([a, b])
        self.assertFalse(r["undone"])
        self.assertIn("Every file is as it was", r["why"])
        self.assertEqual([self.ch(1).read_bytes(), self.ch(2).read_bytes()], now)

    def test_tension_first_value_and_later_ones(self):
        f = self.book / "app" / "tension.json"
        first = self.ok("plan.tension_set", path=self.B, ch=1, value=6)
        self.assertTrue(first["created"])
        second = self.ok("plan.tension_set", path=self.B, ch=1, value=9)
        self.assertFalse(self.undo([first])["undone"])        # the newer value stands
        self.assertTrue(self.undo([second])["undone"])
        self.assertEqual(json.loads(f.read_text())["values"], {"1": 6.0})
        f.unlink()
        self.assertTrue(self.undo([self.ok("plan.tension_set", path=self.B, ch=2, value=3)])["undone"])
        self.assertFalse(f.exists())                          # there was no file before
        self.assertIn("new", history.versions(f)[0]["reason"])

    def test_history_restore_and_putting_a_novel_back(self):
        f = self.save_chapter()
        edited = self.ch().read_bytes()
        r = self.ok("history.restore", path=str(self.ch()), id=f["version"])
        self.assertTrue(self.ok("comfort.undo", files=[{"path": str(self.ch()), "version": r["version"], "stamp": r["stamp"]}])["undone"])
        self.assertEqual(self.ch().read_bytes(), edited)
        z = Path(history.backup(force=True)["made"]).name
        self.ch(1).write_bytes(b"later text")
        self.ch(2).unlink()
        r = self.ok("safety.put_back", kind="backup", id=z, slug="demo-copy")
        self.assertEqual({x["file"]: x["created"] for x in r["undo"]}, {"chapters/0001.md": False, "chapters/0002.md": True})
        self.assertTrue(self.undo(r["undo"])["undone"])
        self.assertEqual(self.ch(1).read_bytes(), b"later text")
        self.assertFalse(self.ch(2).exists())

    def test_replace_goes_back_whole_and_forgets_its_own_undo(self):
        was = {p.name: p.read_bytes() for p in (self.book / "chapters").glob("*.md")}
        pre = self.ok("finding.replace_preview", book=self.B, find="the", replace="THE")
        r = self.ok("finding.replace_apply", book=self.B, find="the", replace="zzz", chapters=pre["chapters"])
        self.assertGreater(len(r["files"]), 1)
        self.assertTrue(self.undo(r["files"])["undone"])
        self.assertEqual({p.name: p.read_bytes() for p in (self.book / "chapters").glob("*.md")}, was)
        self.assertIsNone(self.ok("finding.replace_state", book=self.B)["last"])

    def test_wrong_input_writes_nothing(self):
        f = self.save_chapter()
        now = self.ch().read_bytes()
        outside = self.tmp / "outside.txt"
        outside.write_text("mine")
        s = f"{outside.stat().st_mtime_ns}:{outside.stat().st_size}"
        for bad in ([], "x", [1], [{"chapter": 1}], [{**f, "stamp": ""}], [{**f, "version": "../x"}], [f, f],
                    [{**f, "version": None}], [{"file": "../../outside.txt", "created": True, "stamp": s}],
                    [{"file": str(outside), "created": True, "stamp": s}], [{"file": "", "created": True, "stamp": s}]):
            r = self.x("comfort.undo", book=self.B, files=bad)
            self.assertTrue(r.get("error") or r.get("undone") is False, bad)
        self.assertFalse(self.undo([{**f, "chapter": 99}])["undone"])
        self.assertFalse(self.undo([{**f, "version": "20200101-000000-000-000"}])["undone"])
        self.assertEqual((self.ch().read_bytes(), outside.read_text()), (now, "mine"))

    @unittest.skipUnless(NODE, "node is not installed")
    def test_strip_lasts_ten_seconds_and_a_new_one_replaces_it(self):
        src = (PAGE / "00-core.js").read_text(encoding="utf-8")
        code = src[src.index("function topY()"):src.index("function modal(html")]
        js = r"""
let now=0,timers=[],calls=[],answer={undone:true,text:"Undone."};const performance={now:()=>now};
const setTimeout=(f,ms)=>{timers.push({f,at:now+ms});return timers.length};const clearTimeout=i=>{if(i)timers[i-1].f=null};
const run=t=>{for(now=t;;){const x=timers.find(x=>x.f&&x.at<=now);if(!x)break;const f=x.f;x.f=null;f()}};
const requestAnimationFrame=f=>f();
class El{constructor(t){this.tag=t;this.kids=[];this.text="";this.style={};this.cls=new Set();this.className="";this.classList={add:c=>this.cls.add(c),remove:c=>this.cls.delete(c)}}
 get textContent(){return this.text+this.kids.map(k=>k.textContent).join("")}set textContent(v){this.text=v;this.kids=[]}
 get children(){return this.kids}setAttribute(){}appendChild(k){this.kids.push(k);k.up=this}remove(){this.up.kids=this.up.kids.filter(k=>k!==this)}
 querySelector(s){return this.kids.find(k=>k.tag===s)||null}}
const box=new El("div"),$=id=>id==="oatoasts"?box:null,document={createElement:t=>new El(t)};
const OA={call:async(n,a)=>{calls.push([n,a]);return answer},invalidate(){},reloadSoon(){}},report=()=>{};
const shown=()=>box.kids.filter(k=>k.cls.has("on")).map(k=>k.textContent),F=[{chapter:1,version:"v",stamp:"s"}];
"""  + code + r"""
(async()=>{const out={};
undoToast("Saved",{book:"b",files:F});run(9900);out.before=shown();run(10000);out.after=shown();
undoToast("One",{files:F});undoToast("Two",{files:F});out.two=shown();
await undoRun(UNDO);out.call=calls.slice();out.done=shown();undoToast("Plain",{files:[{version:null,stamp:"s"}]});out.plain=shown();
answer={undone:false,why:"Not undone: chapter 1 changed"};undoToast("Three",{files:F});await undoRun(UNDO);out.why=shown();
let own=0;undoToast("Four",{files:F,run:async()=>{own++}});await undoRun(UNDO);out.own=[own,calls.length];
console.log(JSON.stringify(out))})();"""
        r = subprocess.run([NODE, "-e", js], capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(r.returncode, 0, r.stderr)
        o = json.loads(r.stdout)
        self.assertEqual((o["before"], o["after"], o["two"]), (["SavedUndo"], [], ["TwoUndo"]))
        self.assertEqual(o["call"], [["comfort.undo", {"book": None, "files": [{"chapter": 1, "version": "v", "stamp": "s"}]}]])
        self.assertEqual((o["done"], o["plain"]), (["Undone."], ["Undone.", "Plain"]))
        self.assertIn("Not undone: chapter 1 changed", o["why"])
        self.assertEqual(o["own"], [1, 2])

    def test_every_named_action_uses_the_strip(self):
        for name, n in (("85-edit.js", 2), ("30-planning.js", 2), ("35-planplus.js", 1), ("25-finding.js", 1),
                        ("90-settings.js", 1), ("91-safety.js", 1)):
            self.assertGreaterEqual((PAGE / name).read_text(encoding="utf-8").count("files:"), n, name)
            self.assertIn("OA.undoToast(", (PAGE / name).read_text(encoding="utf-8"), name)

    def test_timeline_follows_the_apps_own_reduce_motion(self):
        self.assertRegex((PAGE / "55-timeline.js").read_text(encoding="utf-8"), r'const reduce=.*oa-reduced')
        self.assertIn("html.oa-reduced .oatl-pt.on", (PAGE / "55-timeline.css").read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------------------------- the long book
class BigBookTests(Base):
    def test_1200_chapter_book_under_a_second_per_view(self):
        big = self.books / "big"
        subprocess.run([sys.executable, str(HERE / "gen_big_book.py"), str(big)], check=True, capture_output=True)
        self.listed.append(big)
        self.api._entry(str(big))["book"].chapter_numbers()   # the app has the book open already
        t0 = time.perf_counter()
        self.ok("stats.writing", book=str(big))     # an existing view on the same book: the yardstick on a busy PC
        usual = time.perf_counter() - t0
        calls = [("comfort.mix", {}), ("comfort.mix", {}), ("comfort.filters", {}), ("comfort.polls", {}),
                 ("comfort.compare", {"other": str(self.book)})]
        for name, args in calls:
            t0 = time.perf_counter()
            r = self.api.x(name, {"book": str(big), **args})
            took = time.perf_counter() - t0
            self.assertNotIn("error", r, name)
            self.assertLess(took, max(1.0, usual), f"{name}: {took:.2f}s (stats.writing {usual:.2f}s)")
        left = r = self.ok("comfort.mix", book=str(big))
        r = self.ok("comfort.mix", book=str(big), seconds=120)
        self.assertEqual((r["missing"], len(r["rows"])), (0, 1200), left["missing"])


if __name__ == "__main__":
    unittest.main()
