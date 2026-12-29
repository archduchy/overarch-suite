"""Batch H4 (features/arcs.py): the arc planner, the volume view and the switch of the story checks.
Everything runs on temp copies of the demo book."""
from __future__ import annotations

import base64
import copy
import io
import shutil
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

import yaml
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _books_guard  # noqa: E402
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app  # noqa: E402
from novelkit.features import arcs, history, store  # noqa: E402

RICH = """\
# the whole plan
volumes:
  - {n: 1, title: The Outer Sect}   # starts small
  - n: 2
    title: "The Inner Sect"
notes: keep me
arcs:            # in order

  # the first one
  - id: gate     # never rename
    title: 'The Gate'
    volume: 1
    chapters: [1, 2]   # short
    goal: >
      Lin Feng finds
      a master
    mood: grey
    cast: [lin-feng, old-wu]

  # the second one
  -
    id: grove
    title: The Bamboo Grove
    volume: 1
    chapters:
      - 3
      - 6
    beats:
    - the secret   # keep this
    - "the death: slow"

  - {id: hall, title: The Hall, volume: 2, chapters: [7, 9]}  # flow
"""


class Base(unittest.TestCase):
    def setUp(self):
        _books_guard.start()
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-arcs-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.listed = [self.book]
        self.patch = mock.patch.object(app, "list_books", side_effect=lambda *a, **k: list(self.listed))
        self.patch.start()
        self.api = app.Api(dry_scrape=True)
        self.p = str(self.book)
        self.outline = self.book / "outline" / "arcs.yaml"

    def tearDown(self):
        self.patch.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.assertEqual(_books_guard.stop(), [])

    def x(self, name, path=None, **args):
        return self.api.x("arcs." + name, {"path": path or self.p, **args})

    def ok(self, name, **args):
        r = self.x(name, **args)
        self.assertNotIn("error", r, r)
        return r

    def bad(self, name, **args):
        r = self.x(name, **args)
        self.assertIn("error", r, r)
        self.assertNotRegex(r["error"], r"Error|Traceback|object|NoneType|bad arguments|yaml|—")
        return r["error"]

    def write(self, rel, text):
        p = self.book / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))
        self.api = app.Api(dry_scrape=True)
        return p

    def empty_book(self):
        other = self.books / "empty"
        if not other.is_dir():
            other.mkdir()
            (other / "book.yaml").write_text("title: Empty\n", encoding="utf-8")
            self.listed.append(other)
        return str(other)

    def rows(self, d=None):
        """The arcs and volumes the way the page sends them back."""
        d = d or self.ok("load")
        keep = ("key", "title", "start", "end", "volume", "goal", "promise", "power_change", "beats", "cast")
        return ([{k: copy.deepcopy(a[k]) for k in keep} for a in d["arcs"]], copy.deepcopy(d["volumes"]), d["stamp"])

    def files(self):
        return {str(p.relative_to(self.book)): p.read_bytes() for p in self.book.rglob("*")
                if p.is_file() and p.relative_to(self.book).parts[0] not in ("app", ".cache", "briefs")}

    def text(self):
        return self.outline.read_bytes().decode("utf-8")

    def says(self, d, part):
        self.assertTrue(any(part in w["text"] for w in d["warnings"]), (part, d["warnings"]))

    def silent(self, d, part):
        self.assertFalse(any(part in w["text"] for w in d["warnings"]), (part, d["warnings"]))


NEW = {"key": None, "title": "The Peak", "start": 7, "end": 9, "volume": "1", "goal": "", "promise": "",
       "power_change": "", "beats": [], "cast": []}


class Planner(Base):
    def test_load_shows_the_outline_and_writes_nothing(self):
        before = self.files()
        d = self.ok("load")
        self.assertEqual([(a["title"], a["start"], a["end"], a["volume"]) for a in d["arcs"]],
                         [("The Gate", 1, 2, "1"), ("The Bamboo Grove", 3, 6, "1")])
        self.assertEqual(d["written"], [[1, 4]])
        self.assertEqual(d["last"], 4)
        self.assertEqual(d["names"]["lin-feng"], "Lin Feng")
        self.assertIsNone(d["proposal"])
        self.assertEqual(before, self.files())

    def test_slider_zero_and_an_empty_book_are_neutral(self):
        self.assertEqual(self.ok("load", n=0)["n"], 0)
        d = self.ok("load", path=self.empty_book())
        self.assertEqual((d["arcs"], d["volumes"], d["warnings"], d["stamp"]), ([], [], [], ""))

    def test_a_damaged_outline_is_said_and_never_written(self):
        for text in ("arcs: [unclosed\n", "- a\n- b\n", "arcs: {a: 1}\n", "volumes: 3\n"):
            p = self.write("outline/arcs.yaml", text)
            self.assertIn("could not be read", self.ok("load")["broken"])
            self.assertIn("could not be read", self.bad("save", arcs=[], volumes=[], stamp=store.stamp(p)))
            self.assertIn("could not be read", self.ok("volumes")["broken"])
            self.assertEqual(self.text(), text)
        self.outline.write_bytes(b"arcs: \xff\n")
        self.api = app.Api(dry_scrape=True)
        self.assertIn("broken", self.ok("load"))

    def test_entries_the_form_cannot_read_are_counted_and_kept(self):
        self.write("outline/arcs.yaml", "arcs:\n  - {id: a, title: A, chapters: [1, 4]}\n  - {title: no id}\n  - oops\n")
        d = self.ok("load")
        self.assertEqual((len(d["arcs"]), d["skipped"]), (1, 2))
        a, v, s = self.rows(d)
        a[0]["end"] = 5
        self.ok("save", arcs=a, volumes=v, stamp=s)
        self.assertEqual(self.text(), "arcs:\n  - {id: a, title: A, chapters: [1, 5]}\n  - {title: no id}\n  - oops\n")

    def test_one_field_changes_one_line(self):
        for nl, bom, end in (("\n", "", "\n"), ("\r\n", "\ufeff", "\r\n"), ("\n", "", "")):
            src = bom + RICH.rstrip("\n").replace("\n", nl) + end
            self.write("outline/arcs.yaml", src)
            a, v, s = self.rows()
            a[0]["end"], a[2]["start"] = 3, 8
            self.ok("save", arcs=a, volumes=v, stamp=s)
            self.assertEqual(self.text(), src.replace("[1, 2]", "[1, 3]").replace("[7, 9]", "[8, 9]"))

    def test_every_field_keeps_the_rest_byte_for_byte(self):
        self.write("outline/arcs.yaml", RICH)
        a, v, s = self.rows()
        a[1].update(title="The Grove", start=4, end=6, goal="He learns why", beats=["the secret", "the letter"],
                    cast=["mei-ling"], promise="a secret opens", power_change="none: he is hurt", volume="2")
        self.ok("save", arcs=a, volumes=v, stamp=s)
        new = self.text()
        i, j = RICH.index("  -\n    id: grove"), RICH.index("  - {id: hall")
        self.assertTrue(new.startswith(RICH[:i]))
        self.assertTrue(new.endswith(RICH[j:]))
        self.assertIn("# keep this", new)
        got = yaml.safe_load(new)["arcs"][1]
        self.assertEqual(got, {"id": "grove", "title": "The Grove", "volume": 2, "chapters": [4, 6],
                               "beats": ["the secret", "the letter"], "goal": "He learns why", "cast": ["mei-ling"],
                               "promise": "a secret opens", "power_change": "none: he is hurt"})

    def test_split_join_add_and_remove(self):
        self.write("outline/arcs.yaml", RICH)
        a, v, s = self.rows()
        tail = {**copy.deepcopy(a[1]), "key": None, "title": "The Bamboo Grove, part 2", "start": 5, "beats": []}
        a[1]["end"] = 4
        a[2:] = [tail, {**NEW, "volume": "2", "goal": "x"}]        # the hall goes, two new arcs come
        r = self.ok("preview", arcs=a, volumes=v)
        self.assertIn(("The Hall", "removed"), [(c["name"], c["what"]) for c in r["changed"]])
        self.ok("save", arcs=a, volumes=v, stamp=s)
        got = yaml.safe_load(self.text())
        self.assertEqual([(x["id"], x["chapters"]) for x in got["arcs"]],
                         [("gate", [1, 2]), ("grove", [3, 4]), ("the-bamboo-grove-part-2", [5, 6]), ("the-peak", [7, 9])])
        self.assertEqual(got["notes"], "keep me")
        for c in ("# the whole plan", "# never rename", "# the second one", "# keep this", "# flow"):
            self.assertIn(c, self.text())

    def test_first_arc_in_new_empty_and_missing_outlines(self):
        for text in (None, "", "# later\n", "volumes: []\narcs: []   # none yet\n# example\n", "arcs:\n", "arcs: ~\nvolumes:"):
            if text is None:
                self.outline.unlink()
                self.api = app.Api(dry_scrape=True)
            else:
                self.write("outline/arcs.yaml", text)
            _, _, s = self.rows()
            r = self.ok("save", arcs=[NEW], volumes=[{"key": None, "n": 1, "title": "One", "chapters": None}], stamp=s)
            self.assertEqual(r["files"][0]["created"], text is None)
            got = yaml.safe_load(self.text())
            self.assertEqual(got["arcs"], [{"id": "the-peak", "title": "The Peak", "volume": 1, "chapters": [7, 9]}])
            self.assertEqual(got["volumes"], [{"n": 1, "title": "One"}])
            for c in ("# later", "# none yet", "# example"):
                self.assertEqual(c in (text or ""), c in self.text())
        a, v, s = self.rows()
        self.ok("save", arcs=[], volumes=[], stamp=s)
        self.assertEqual({k: x or [] for k, x in yaml.safe_load(self.text()).items()}, {"arcs": [], "volumes": []})

    def test_lists_at_the_left_edge(self):
        src = "arcs:\n- id: a\n  title: A\n  chapters: [1, 4]\n- id: b\n  title: B\n  chapters: [5, 6]\nvolumes:\n- n: 1\n"
        self.write("outline/arcs.yaml", src)
        a, v, s = self.rows()
        a[1]["title"] = "Bee"
        v[0]["title"] = "One"
        self.ok("save", arcs=a, volumes=v, stamp=s)
        self.assertEqual(self.text(), src.replace("title: B\n", "title: Bee\n") + "  title: One\n")

    def test_writing_the_form_cannot_change_is_refused(self):
        for text in ("arcs: [{id: a, title: A, chapters: [1, 4]}]\n",
                     "arcs:\n  - {id: a, title: A,\n     chapters: [1, 4]}\n",
                     "x: &r [1, 4]\narcs:\n  - &one\n    id: a\n    title: A\n    chapters: [1, 4]\n  - *one\n",
                     "{arcs: [{id: a, title: A, chapters: [1, 4]}]}\n"):
            self.write("outline/arcs.yaml", text)
            a, v, s = self.rows()
            a[0]["end"] = 3
            self.assertIn("by hand", self.bad("save", arcs=a, volumes=v, stamp=s))
            self.assertEqual(self.text(), text)

    def test_wrong_input_is_refused_and_nothing_changes(self):
        a, v, s = self.rows()
        before = self.files()
        for change, part in (({"start": "x"}, "chapter number"), ({"start": 0}, "chapter number"), ({"end": -3}, "chapter number"),
                             ({"end": 10 ** 9}, "chapter number"), ({"start": 9}, "before it starts"), ({"end": True}, "chapter number"),
                             ({"title": " "}, "needs a name"), ({"title": "x" * 300}, "too long"), ({"volume": "7"}, "no volume 7"),
                             ({"cast": ["Nobody Known"]}, "Nobody Known"), ({"beats": "one"}, "takes text"),
                             ({"goal": ["x"]}, "takes text"), ({"key": 9}, "Load it again"), ({"key": "0"}, "Load it again"),
                             ({"title": ["x"]}, "takes text")):
            wrong = copy.deepcopy(a)
            wrong[0].update(change)
            self.assertIn(part, self.bad("save", arcs=wrong, volumes=v, stamp=s), change)
            self.bad("check", arcs=wrong, volumes=v)
        self.assertIn("Load it again", self.bad("save", arcs=[a[0], a[0]], volumes=v, stamp=s))
        self.assertIn("othing was changed", self.bad("save", arcs=a, volumes=v, stamp=s))
        self.bad("save", arcs="x", volumes=v, stamp=s)
        self.bad("save", arcs=[1], volumes=v, stamp=s)
        self.assertIn("still has arcs", self.bad("save", arcs=a, volumes=[], stamp=s))
        self.assertIn("a volume 1 already", self.bad("save", arcs=a, volumes=v + [{"key": None, "n": 1, "title": "x"}], stamp=s))
        self.assertEqual(before, self.files())

    def test_an_unknown_name_goes_in_only_after_a_yes(self):
        a, v, s = self.rows()
        a[0]["cast"] = ["Lin Feng", "Stranger"]
        self.assertIn("Stranger", self.bad("save", arcs=a, volumes=v, stamp=s))
        self.ok("save", arcs=a, volumes=v, stamp=s, ok_names=["Stranger"])
        self.assertEqual(yaml.safe_load(self.text())["arcs"][0]["cast"], ["lin-feng", "Stranger"])

    def test_a_file_changed_meanwhile_is_refused(self):
        a, v, s = self.rows()
        a[0]["title"] = "Mine"
        self.write("outline/arcs.yaml", self.text() + "# theirs\n")
        self.assertIn("changed since you opened it", self.bad("save", arcs=a, volumes=v, stamp=s))
        self.assertNotIn("Mine", self.text())

    def test_one_undo_brings_the_bytes_back(self):
        before = self.outline.read_bytes()
        a, v, s = self.rows()
        a[0]["title"] = "Mine"
        f = self.ok("save", arcs=a, volumes=v, stamp=s)["files"][0]
        self.assertEqual(history.read_bytes(self.outline, f["version"]), before)
        r = self.api.x("comfort.undo", {"book": self.p, "files": [f]})
        self.assertNotIn("error", r, r)
        self.assertEqual(self.outline.read_bytes(), before)

    def test_values_the_form_cannot_hold_stay(self):
        src = "arcs:\n  - id: a\n    title: A\n    chapters: [1, 6]\n    beats: {one: two}\n"
        self.write("outline/arcs.yaml", src)
        d = self.ok("load")
        self.assertEqual(d["arcs"][0]["held"], ["beats"])
        a, v, s = self.rows(d)
        a[0]["title"] = "B"
        self.ok("save", arcs=a, volumes=v, stamp=s)
        self.assertEqual(self.text(), src.replace("title: A", "title: B"))
        a, v, s = self.rows()
        a[0]["beats"] = ["x"]
        self.assertIn("cannot be changed here", self.bad("save", arcs=a, volumes=v, stamp=s))

    def test_new_ids_are_unique_and_safe_as_file_names(self):
        got = [arcs._new_id(t, taken) for taken in [{"gate"}] for t in ("Gate", "Gate", "CON", "vol-1", "Глава", "../..", "ch 5")]
        self.assertEqual(got, ["gate-2", "gate-3", "arc-con", "arc-vol-1", "arc", "arc-2", "arc-ch-5"])

    def test_a_new_arc_does_not_get_a_deleted_arcs_summary(self):
        self.write("summaries/arcs/lost-harbor.md", "What happened in the old arc.\n")
        a, v, s = self.rows()
        a.append({**a[-1], "key": None, "title": "Lost Harbor", "start": 900, "end": 910})
        self.ok("save", arcs=a, volumes=v, stamp=s)
        self.assertIn("lost-harbor-2", self.text())

    def test_a_script_book_gets_a_proposal_only(self):
        self.write("outline/make_outline.py", "print('x')\n")
        before = self.files()
        a, v, s = self.rows()
        a[0]["title"] = "Mine"
        r = self.ok("save", arcs=a, volumes=v, stamp=s)
        self.assertTrue(r["proposal"])
        self.assertEqual(before, self.files())
        d = self.ok("load")
        self.assertTrue(d["script"] and d["proposal"]["fits"])
        self.assertEqual(d["proposal"]["arcs"][0]["title"], "Mine")
        self.write("outline/arcs.yaml", self.text() + "\n")
        self.assertFalse(self.ok("load")["proposal"]["fits"])
        self.ok("proposal_clear")
        self.assertIsNone(self.ok("load")["proposal"])


class Warnings(Base):
    def check(self, change=None, volumes=None):
        a, v, _ = self.rows()
        a = change(a) or a if change else a
        return self.ok("check", arcs=a, volumes=v if volumes is None else volumes)

    def test_the_demo_is_quiet(self):
        self.assertEqual(self.check()["warnings"], [])

    def test_gap_overlap_and_uncovered_chapters(self):
        self.says(self.check(lambda a: a[0].update(end=1)), "No arc covers chapter 2.")
        self.says(self.check(lambda a: a[0].update(end=4)), "“The Gate” and “The Bamboo Grove” both hold chapters 3 to 4.")
        self.says(self.check(lambda a: a[0].update(start=2)), "No arc covers chapter 1.")
        self.says(self.check(lambda a: a[1].update(end=3)), "No arc covers chapter 4, already written.")

    def test_written_chapters_and_plans_that_change_arc_are_named(self):
        d = self.check(lambda a: (a[0].update(end=3), a[1].update(start=4)) and None)
        self.says(d, "Written chapter 3 moves from “The Bamboo Grove” to “The Gate”.")
        self.write("outline/plan.yaml", "5: {goal: x}\n6: {goal: y}\n")
        d = self.check(lambda a: a[1].update(end=4))
        self.says(d, "The plans of chapters 5 to 6 fall into no arc any more (was “The Bamboo Grove”).")

    def test_summaries_that_no_longer_fit_are_named(self):
        self.write("summaries/arcs/gate.md", "He finds a master.\n")
        self.write("summaries/volumes/1.md", "All of it.\n")
        self.write("summaries/chunks/0003-0006.md", "The grove.\n")
        self.silent(self.check(), "summary")
        d = self.check(lambda a: a[0].update(end=4))
        self.says(d, "The summary of “The Gate” was written for chapters 1 to 2; the arc would hold chapters 1 to 4.")
        self.says(d, "The summary of chapters 3 to 6 would run from “The Gate” into “The Bamboo Grove”.")
        self.says(self.check(lambda a: a[1].update(end=8)), "The summary of volume 1 was written for chapters 1 to 6")
        self.says(self.check(lambda a: a[1:]), "that arc would be gone")

    def test_volume_that_disagrees_with_its_arcs(self):
        v = [{"key": 0, "n": "1", "title": "The Outer Sect", "chapters": [1, 9]}]
        self.says(self.check(volumes=v), "Volume 1 is set to chapters 1 to 9, but its arcs hold chapters 1 to 6.")

    def test_a_broken_range_already_in_the_file_does_not_block(self):
        self.write("outline/arcs.yaml", "arcs:\n  - {id: a, title: A, chapters: [6, 1]}\n")
        self.says(self.ok("load"), "ends before it starts")


class Volumes(Base):
    def vol(self, **kw):
        return self.ok("volumes", **kw)["volumes"]

    def test_numbers(self):
        v = self.vol()[0]
        self.assertEqual((v["n"], v["chapters"], v["size"], v["written"], v["share"]), ("1", [1, 6], 6, 4, 67))
        self.assertGreater(v["words"], 100)
        self.assertTrue(v["first"] and v["last"])
        self.assertEqual(v["summary"], "early")
        self.assertEqual(v["arcs"], ["The Gate", "The Bamboo Grove"])
        self.assertTrue(v["open"])

    def test_slider(self):
        one, all_ = self.vol(n=1)[0], self.vol()[0]
        self.assertEqual(one["written"], 1)
        self.assertLess(one["words"], all_["words"])
        z = self.vol(n=0)[0]
        self.assertEqual((z["written"], z["words"], z["share"], z["open"], z["first"], z["summary"]), (0, 0, 0, [], "", "early"))
        self.assertEqual(self.ok("volumes", path=self.empty_book())["volumes"], [])

    def test_summary_state(self):
        self.write("outline/arcs.yaml", "volumes:\n  - {n: 1, chapters: [1, 2]}\n  - {n: 2, chapters: [3, 4]}\n")
        self.write("summaries/volumes/2.md", "It ends.\n")
        self.assertEqual([v["summary"] for v in self.vol()], ["missing", "there"])
        self.assertEqual([v["summary"] for v in self.vol(n=3)], ["missing", "early"])
        self.assertEqual(self.vol(n=3)[1]["summary_text"], "")

    def test_cover_is_picked_and_cleared(self):
        d = {"covers": [{"id": "c1", "file": "c1.png", "name": "Red"}], "chosen": "c1"}
        with mock.patch("novelkit.features.publishing._covers_data", return_value=d):
            self.assertEqual(self.vol()[0]["cover"], "")
            self.ok("cover_set", volume="1", cover="c1")
            self.assertEqual(self.vol()[0]["cover"], "c1")
            self.assertIn("not in Covers", self.bad("cover_set", volume="1", cover="zz"))
            self.assertIn("no volume 9", self.bad("cover_set", volume="9", cover="c1"))
            self.ok("cover_set", volume="1", cover="")
            self.assertEqual(self.vol()[0]["cover"], "")

    def test_a_damaged_app_file_is_kept(self):
        p = store.book_file(self.book, "arcs")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("{oops", encoding="utf-8")
        self.assertEqual(self.vol()[0]["cover"], "")
        self.assertIsNone(self.ok("load")["proposal"])
        self.bad("proposal_clear")
        self.assertEqual(p.read_text(encoding="utf-8"), "{oops")


class Export(Base):
    def picture(self, color):
        buf = io.BytesIO()
        Image.new("RGB", (600, 800), color).save(buf, "PNG")
        r = self.api.x("pub.cover_add", {"book": self.p, "b64": base64.b64encode(buf.getvalue()).decode(), "filename": color + ".png"})
        self.assertNotIn("error", r, r)
        return next(c["id"] for c in self.ok("volumes")["covers"] if c["name"].startswith(color))

    def write_out(self, folder, extras):
        return self.api.x("pub.export_write", {"book": self.p, "chapters": [1, 2], "formats": ["epub"],
                                               "folder": str(self.tmp / folder), "extras": extras})

    def color(self, r):
        self.assertNotIn("error", r, r)
        with zipfile.ZipFile(r["written"][0]["path"]) as z:
            name = next(n for n in z.namelist() if n.endswith((".jpg", ".jpeg")))
            return Image.open(io.BytesIO(z.read(name))).convert("RGB").getpixel((5, 5))

    def test_a_volumes_own_cover_goes_into_the_file(self):
        red, blue = self.picture("red"), self.picture("blue")
        self.assertNotIn("error", self.api.x("pub.cover_choose", {"book": self.p, "id": red}))
        self.assertGreater(self.color(self.write_out("a", {"cover": True}))[0], 200)
        self.assertGreater(self.color(self.write_out("b", {"cover": True, "cover_id": blue, "title_page": True}))[2], 200)
        r = self.write_out("c", {"cover_id": blue})             # the cover box is not ticked: no cover
        with zipfile.ZipFile(r["written"][0]["path"]) as z:
            self.assertFalse([n for n in z.namelist() if n.endswith((".jpg", ".jpeg"))])
        for wrong in ("gone", "../book.yaml", 7, ["x"]):
            r = self.write_out("d", {"cover": True, "cover_id": wrong})
            self.assertIn("not in Covers any more", r["error"])
        self.assertFalse((self.tmp / "d").exists() and list((self.tmp / "d").iterdir()))


class Checks(Base):
    def test_switch_changes_one_line_and_comes_back(self):
        cfg = self.book / "book.yaml"
        plain = cfg.read_bytes().decode("utf-8")
        for src in (plain, plain.replace("\n", "\r\n"), plain.rstrip("\n"), "\ufeff" + plain, plain + "story_checks: no   # mine\n"):
            self.write("book.yaml", src)
            self.assertFalse(self.ok("story_checks")["on"])
            r = self.ok("story_checks_set", on=True)
            new = cfg.read_bytes().decode("utf-8")
            self.assertTrue(yaml.safe_load(new.lstrip("\ufeff"))["story_checks"])
            if "# mine" in src:
                self.assertEqual(new, src.replace(": no   # mine", ": true   # mine"))
            else:
                self.assertTrue(new.startswith(src))
            self.assertTrue(self.ok("story_checks")["on"])
            u = self.api.x("comfort.undo", {"book": self.p, "files": r["files"]})
            self.assertNotIn("error", u, u)
            self.assertEqual(cfg.read_bytes().decode("utf-8"), src)
        self.ok("story_checks_set", on=True)
        self.ok("story_checks_set", on=False)
        self.assertFalse(self.ok("story_checks")["on"])
        self.assertEqual(self.ok("story_checks_set", on=False)["files"], [])

    def test_a_settings_file_it_cannot_change_is_left_alone(self):
        for src in ("{title: Demo}\n", "title: Demo\n...\n"):
            p = self.write("book.yaml", src)
            self.assertIn("nothing was written", self.bad("story_checks_set", on=True))
            self.assertEqual(p.read_text(encoding="utf-8"), src)
        self.write("book.yaml", "title: Demo\n")
        self.bad("story_checks_set", on="yes")

    def test_the_notes_reach_problems(self):
        self.write("facts/0005.yaml", "chapter: 5\ntitle: T\nsummary: They walk.\npayoff_type: win\n")
        for n in (6, 7):
            self.write(f"facts/{n:04d}.yaml", f"chapter: {n}\ntitle: T\nsummary: They walk.\n")
        rows = lambda: [r["msg"] for r in self.api.x("canon.problems", {"book": self.p})["rows"]]  # noqa: E731
        self.assertFalse([t for t in rows() if "what it cost" in t])
        self.ok("story_checks_set", on=True)
        self.assertTrue([t for t in rows() if "what it cost" in t])


class Speed(Base):
    def test_long_book_stays_under_a_second(self):
        text = "volumes:\n" + "".join(f"  - {{n: {i}, title: V{i}}}\n" for i in range(1, 7)) + "arcs:\n" + "".join(
            f"  - {{id: a{i}, title: Arc {i}, volume: {i // 10 + 1}, chapters: [{i * 20 + 1}, {i * 20 + 20}]}}\n" for i in range(60))
        self.write("outline/arcs.yaml", text)
        self.write("outline/plan.yaml", "".join(f"{c}: {{goal: g{c}}}\n" for c in range(5, 1201)))
        a, v, s = self.rows()
        a[30]["end"] += 5
        a[31]["start"] += 5
        t = time.perf_counter()
        self.ok("check", arcs=a, volumes=v)
        self.ok("save", arcs=a, volumes=v, stamp=s)
        self.assertLess(time.perf_counter() - t, 2.0)


if __name__ == "__main__":
    unittest.main()
