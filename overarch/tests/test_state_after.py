'Every tool that changes something says what stands there afterwards, read again.'
import functools
import json
import os
import re
import sys
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]
sys.dont_write_bytecode = True
from link import folders  # noqa: E402
from link.safe import Refused, flag, obj, text  # noqa: E402
from link.tool import WRITTEN, Tool  # noqa: E402
from link.tools import Tools  # noqa: E402
import desk_base  # noqa: E402
import test_app_airtime as airtime_  # noqa: E402
import test_app_commons as commons_  # noqa: E402
import test_app_easel as easel_  # noqa: E402
import test_app_foley as foley_  # noqa: E402
import test_app_keystone as keystone_  # noqa: E402
import test_app_marquee as marquee_  # noqa: E402
import test_app_marquee_copies as copies_  # noqa: E402
import test_app_marquee_views as views_  # noqa: E402
import test_app_relay as relay_  # noqa: E402
import test_base_link as link_  # noqa: E402
import test_easel_draw as draw_  # noqa: E402
import test_taste as taste_  # noqa: E402

NOW = "\nAs it stands now: "
# What these change is the files they write, and the base lists those from the disk. A tool that also keeps a record of its own doesn't belong here.
FILES_ONLY = {"overarch": {"sheet_make", "sheet_split", "frames_to_video", "palette", "effect_write", "gui_effect_write", "table_whatif", "texts_list"},
              "easel": {"export", "shape_sheet", "shape_recolour", "inbetween", "loop_make", "sim", "paint"},
              "foley": {"sound_edit", "match_loudness", "variations", "lay_sounds"}, "airtime": {"cut_list"}}
COVERED = set()


def covers(*names):
    """These tools have to run in this test and to say how things stand."""
    COVERED.update(names)

    def dress(fn):
        @functools.wraps(fn)
        def run(self):
            fn(self)
            self.assertEqual(set(names) - self.seen, set())
        return run
    return dress


def changing(tools) -> dict:
    return {f"{app.id}.{t.name}": t for app in tools.every() for t in tools.own(app.id) if t.changes}


def gaps(every: dict, covered: set, files: dict) -> list:
    """What is wrong with these changing tools: {"app.tool": Tool}."""
    out = []
    for name, t in every.items():
        app, tool = name.split(".")
        if t.now is None:
            out.append(f"{name} doesn't say what stands there after it: give it now=, see tool.Tool")
        elif t.now is WRITTEN:
            if tool not in files.get(app, ()):
                out.append(f"{name} says that it changes nothing but its files: if so, add it to FILES_ONLY")
            if "to" not in t.schema["properties"]:
                out.append(f"{name} has no `to`, so its files can't be all it changes")
        elif name not in covered:
            out.append(f"{name} has no case in tests/test_state_after.py that runs it")
    known = {f"{a}.{t}" for a, some in files.items() for t in some} | covered
    return out + [f"{name} is no changing tool of the link any more" for name in sorted(known - set(every))]


class Registry(unittest.TestCase):
    def test_every_changing_tool_is_covered(self):
        tools = Tools(ROOT, project=str(ROOT), way="cli")
        every = changing(tools)
        self.assertEqual([b for a in tools.every() for b in tools.broken_of(a.id)], [])
        self.assertGreater(len(every), 50)
        self.assertEqual(gaps(every, COVERED, FILES_ONLY), [])

    def test_a_new_tool_can_not_slip_through(self):
        new = lambda now, *names: Tool("fresh", "New.", obj((), **{n: text("x", 9) for n in names}), lambda *a: "done", changes=True, now=now)
        some = lambda t: gaps({"easel.fresh": t}, set(), {})
        self.assertIn("doesn't say what stands there", some(new(None))[0])
        self.assertEqual(len(some(new(WRITTEN))), 2)
        self.assertIn("FILES_ONLY", some(new(WRITTEN, "to"))[0])
        self.assertIn("no case", some(new(lambda *a: "x"))[0])
        self.assertIn("no changing tool", gaps({}, {"easel.gone"}, {})[0])


class Case(unittest.TestCase):
    def setUp(self):
        self.tools, self.seen, self.app = Tools(ROOT, project=str(ROOT), way="cli"), set(), None

    def borrow(self, cls):
        """The made-up app of another test, set up as there."""
        if getattr(cls, "__unittest_skip__", False):
            self.skipTest(cls.__unittest_skip_why__)
        cls.setUpClass()
        self.addCleanup(cls.doClassCleanups)
        self.addCleanup(cls.tearDownClass)
        case = cls(next(n for n in dir(cls) if n.startswith("test")) if any(n.startswith("test") for n in dir(cls)) else "setUp")
        self.addCleanup(case.doCleanups)
        case.setUp()
        self.addCleanup(case.tearDown)
        self.app = getattr(case, "app", None)
        case.run_ = self.call
        return case

    def call(self, tool, /, **a) -> dict:
        app = self.app or self.tools.me
        with folders.listen():
            r = self.tools._do(app, tool, a, True, threading.Event())
        if NOW in r["text"]:
            self.seen.add(f"{app.id}.{tool}")
        return r

    def now(self, tool, /, **a) -> str:
        r = self.call(tool, **a)
        self.assertNotIn("can't be read back", r["text"])
        self.assertIn(NOW, r["text"], tool)
        return r["text"].split(NOW)[1]


class Base(Case):
    """What the base does with it."""
    def setUp(self):
        super().setUp()
        d = self.borrow(desk_base.Base)
        self.game = d.game
        self.app = SimpleNamespace(id="lab", name="Lab", folder=d.tmp, missing=lambda: "")
        self.tools.reg = SimpleNamespace(apps=[self.app], get=lambda id: self.app if id == "lab" else None)

    def add(self, fn, now):
        self.tools._own["lab"] = [Tool("t", "x", obj((), to=text("x", 90), dry_run=flag("x")), fn, changes=True, now=now)]
        return lambda **a: self.tools.do("lab", "t", a)

    def test_files(self):
        def write(app, a, cancel):
            if not a.get("dry_run"):
                folders.write(a["to"], b"12345", True)
            return "done"
        do = self.add(write, WRITTEN)
        r = do(to="a.txt")
        self.assertEqual([(Path(f["path"]), f["bytes"]) for f in r["files"]], [(self.game / "a.txt", 5)])
        self.assertNotIn("now", r)
        self.assertNotIn(NOW, r["text"])
        self.assertIn(NOW + "no file was written.", do(dry_run=True)["text"])

    def test_a_state_of_its_own(self):
        have = []
        do = self.add(lambda app, a, cancel: have.append(1) or {"text": "done", "data": {"n": len(have)}}, lambda app, a, r: "" if a.get("dry_run") else f"{len(have)} of {r['data']['n']}, {a['to']}")
        self.assertEqual(do(to="here")["text"], "done" + NOW + "1 of 1, here")
        self.assertEqual(do(dry_run=True)["text"], "done")

    def test_a_state_that_can_not_be_read(self):
        """The change is made, so the call went well, and the answer says what isn't known."""
        def refuse(app, a, r):
            raise Refused("the file is held")
        for now, why in ((refuse, "the file is held"), (lambda app, a, r: {}["gone"], "KeyError")):
            with mock.patch("link.tools.log"):
                r = self.add(lambda app, a, cancel: "done", now)()
            self.assertTrue(r["ok"])
            self.assertRegex(r["text"], rf"^done\nThe call did its work, but what stands there now can't be read back \(.*{why}.*\)\. Look before you do it again\.$")

    def test_the_inputs_are_those_of_the_call(self):
        """A tool that works on its inputs doesn't change what `now` gets."""
        self.assertIn(NOW + "here", self.add(lambda app, a, cancel: a.pop("to"), lambda app, a, r: a["to"])(to="here")["text"])


class Shared(Case):
    @covers("overarch.feedback")
    def test_feedback(self):
        self.borrow(desk_base.Base)
        self.now("feedback", app="easel", kind="wish", text="a second light")
        t = self.now("feedback", app="easel", kind="fault", text="the frame is cut", tool="export")
        self.assertRegex(t, r"^2 on the list, yours:\n- .*easel.*fault: the frame is cut\n  call: export")

    @covers("overarch.job_cancel")
    def test_jobs(self):
        c = self.borrow(link_.Base)
        job = c.serve("lab", "slow", background=True, steps=600)["data"]["job"]
        said = c.serve("overarch", "job_cancel", job=job)["text"].split(NOW)
        self.assertEqual(len(said), 2)
        self.assertTrue(said[1].startswith(f"{job}: slow (lab), "), said[1])
        self.assertIn("cancelled", c.serve("overarch", "job_status", job=job, wait=20)["text"])
        again = c.serve("overarch", "job_cancel", job=job)["text"]
        self.assertIn("had ended already", again)
        self.assertRegex(again.split(NOW)[1], "cancelled")
        self.seen.add("overarch.job_cancel")


class Desk(Case):
    def setUp(self):
        super().setUp()
        self.d = self.borrow(desk_base.Base)
        desk_base.png(self.d.more / "a.png")
        desk_base.png(self.d.more / "b.png", (20, 200, 40))

    @covers("overarch.shelf_put", "overarch.shelf_colour_set")
    def test_shelf(self):
        put = lambda f, **a: self.now("shelf_put", path=str(self.d.more / f), name="Coin", source="Kenney", licence="CC0", **a)
        self.assertRegex(put("a.png"), "has 1 version of .*, the newest is 1; the file of version 1 is there and unchanged")
        self.assertRegex(put("b.png"), "has 2 versions of .*, the newest is 2; the file of version 2 is there")
        desk_base.png(self.d.shelf / "pictures/coin-v1.png", (1, 2, 3))
        self.assertRegex(self.now("shelf_put", thing="coin", version=1, note="old"), "version 1 has a problem: .*was changed")
        self.now("shelf_colour_set", colours=[{"name": "rarity.rare", "value": "#112233"}])
        t = self.now("shelf_colour_set", colours=[{"name": "ui.back", "value": "#445566"}])
        self.assertIn("ui.back is #445566", t)
        self.assertIn("2 colours and styles on this shelf", t)

    @covers("overarch.ref_put", "overarch.ref_set")
    def test_references(self):
        r = self.call("ref_put", items=[{"path": str(self.d.more / "a.png"), "name": "Red tower"}, {"path": str(self.d.more / "b.png"), "name": "Sky"}])
        self.assertIn(NOW + "2 references in the library, 2 of them from this call.", r["text"])
        self.assertNotIn(NOW, self.call("ref_put", items=[{"path": str(self.d.more / "a.png")}], dry_run=True)["text"])
        id = r["data"]["references"][0]["id"]
        t = self.now("ref_set", id=id, name="Old tower", about="flat colours")
        self.assertTrue(id in t and "Old tower" in t and "flat colours" in t and "2 references in all" in t, t)
        self.assertRegex(self.now("ref_set", id=id, take_out=True), "is not in the library. 1 references in all")

    @covers("overarch.blind_make", "overarch.blind_answers")
    def test_blind(self):
        r = self.call("blind_make", pictures=[{"path": str(self.d.more / "a.png"), "meant": "red square"}, {"path": str(self.d.more / "b.png"), "meant": "green square"}])
        id = r["data"]["look"]
        self.assertIn(f"{NOW}{id} holds 2 pictures (2 of the copies are there) and the answers of 0 helpers.", r["text"])
        answer = json.dumps({"look": id, "answers": [{"picture": p, "what": "red square", "first": "red", "wrong": "nothing", "sure": 5} for p in "AB"]})
        t = self.now("blind_answers", answers=answer, helper="one")
        self.assertTrue(t.startswith(f"{id}, 1 helper\n") and "red square" in t, t)

    @covers("overarch.project_set")
    def test_settings(self):
        self.now("project_set", title="Tower", add_words=["Kunai"])
        t = self.now("project_set", about="A game about towers")
        self.assertTrue("Tower" in t and "A game about towers" in t and "Kunai" in t, t)

    @covers("overarch.table_change")
    def test_tables(self):
        f = desk_base.put(self.d.game / "a.json", {"units": [{"id": "a", "hp": 5}, {"id": "b", "hp": 6}]})
        t = self.now("table_change", file="a.json", changes=[{"at": "units.1.hp", "value": 9}], overwrite=True)
        self.assertEqual(json.loads(f.read_text("utf-8"))["units"][0]["hp"], 9)
        self.assertRegex(t, r"^in a\.json: .*hp = 9\.")
        t = self.now("table_change", file="a.json", changes=[{"at": "units.2", "remove": True}], overwrite=True)
        self.assertEqual(len(json.loads(f.read_text("utf-8"))["units"]), 1)
        self.assertIn("units = 1 entries", t)
        self.assertNotIn(NOW, self.call("table_change", file="a.json", changes=[{"at": "units.1.hp", "value": 1}], dry_run=True)["text"])

    def test_no_file(self):
        """A tool whose files are what it changes, called so that it writes none."""
        desk_base.put(self.d.game / "a.json", {"units": [{"id": "a", "hp": 5}]})
        r = self.tools.do("overarch", "texts_list", {"files": ["a.json"]})
        self.assertTrue(r["files"] or NOW + "no file was written." in r["text"], r)


class Taste(Case):
    @covers("overarch.taste_ask", "overarch.taste_import")
    def test_boards(self):
        c = self.borrow(taste_.Base)
        t = self.now("taste_ask", project="Test", title="Frames", question="Which?", pictures=[{"path": str(c.file(f"{n}.png", shift=20 * n)), "label": f"v{n}"} for n in (1, 2)])
        b = c.st.boards()[0]
        self.assertTrue(b["id"] in t and "Frames" in t and "holds 2" in t, t)
        easel = c.dir / "easel"
        desk_base.put(easel / ".pixelhub/feedback.json", {"marks": {}, "notes": [{"id": 4, "anim": "fox/run", "text": "tail pops", "date": "2026-12-24 15:00"}]})
        with mock.patch.object(taste_.taste, "_easel", lambda: easel):
            self.assertNotIn(NOW, self.call("taste_import")["text"])
            self.assertIn("holds 1", self.now("taste_import", write=True))


class Easel(Case):
    @covers("easel.answer_note")
    def test_note(self):
        c = self.borrow(easel_.Case)
        f = c.app.folder / ".pixelhub/feedback.json"
        f.write_text(json.dumps({"notes": [{"id": "n1", "anim": "hop/hop", "a": 1, "b": 1, "status": "open", "text": "slides", "t": "2026-12-20 18:05"}], "marks": {}}), "utf-8")
        self.now("answer_note", note="n1", state="question", text="Which foot?")
        t = self.now("answer_note", note="n1", state="fixed", version="prev3", text="The foot stays")
        self.assertTrue("The foot stays" in t and "last of 2 answers" in t and t.endswith("the note is open."), t)

    @covers("easel.draw_new", "easel.draw_pixels", "easel.draw_palette", "easel.draw_frames", "easel.draw_export")
    def test_drawing(self):
        c = self.borrow(draw_.Case)
        is_ = lambda t, layers, frames, colours, older: self.assertRegex(
            t, rf"^“Fox”, 20 x 16, {layers}, {frames}, {colours}, saved .* [AP]M, id [0-9a-f]{{32}}, {older}\.$")
        is_(self.now("draw_new", name="Fox", width=20, height=16, colours=["#aa0000"]), "1 layer", "1 frame", "1 colour", "0 earlier versions")
        is_(self.now("draw_pixels", drawing="Fox", layer=1, frame=1, do=[{"op": "pixels", "at": [[3, 4]], "colour": "#00bb00"}]),
            "1 layer", "1 frame", "2 colours", "1 earlier version")
        is_(self.now("draw_palette", drawing="Fox", do=[{"op": "add", "colours": ["#0000cc"]}]), "1 layer", "1 frame", "3 colours", "2 earlier versions")
        is_(self.now("draw_frames", drawing="Fox", do=[{"op": "add", "after": 1}, {"op": "layer_add"}]), "2 layers", "2 frames", "3 colours", "3 earlier versions")
        to = c.p / "fox.gif"
        self.assertEqual(self.now("draw_export", drawing="Fox", kind="gif", to=str(to)), f"{to.as_posix()}, {to.stat().st_size:,} bytes")
        review = lambda: self.now("draw_export", drawing="Fox", kind="review")
        self.assertRegex(review(), r"^output/draw-fox belongs to this drawing and holds [1-9]\d* files in the current round, with 0 earlier rounds\.$")
        self.assertRegex(review(), r"with 1 earlier round\.$")


class Keystone(Case):
    @covers("keystone.suggest")
    def test_suggestion(self):
        self.borrow(keystone_.Keystone)
        one = {"book": keystone_.BOOK, "chapter": 2, "by": "editor", "items": [{"quote": "her hands shook", "instead": "the map rattled", "why": "answers the note"}]}
        self.assertNotIn(NOW, self.call("suggest", **one, dry_run=True)["text"])
        t = self.now("suggest", **one)
        self.assertTrue("the map rattled" in t and "flat joke" not in t, t)  # its own, not the others


class Relay(Case):
    @covers("relay.order_add", "relay.order_set", "relay.queue_take", "relay.queue_done", "relay.ask_owner", "relay.ask_withdraw")
    def test_lists(self):
        self.borrow(relay_.Store)
        r = self.call("order_add", words="Make the roof red", project="my game")
        id = r["data"]["order"]
        self.assertRegex(r["text"].split(NOW)[1], rf"^order {id}, ASKED: “Make the roof red”.*my game has 1 open orders\.$")
        t = self.now("order_set", project="my game", id=id, state="finished", note="built, 12 tests")
        self.assertRegex(t, rf"^order {id}, FINISHED: .*built, 12 tests.*has 0 open orders\.$")
        self.assertIn("render", self.now("queue_take", thing="blender", why="render", minutes=20))
        ticket = relay_.store.tickets()[0]["id"]
        self.assertNotIn("render", self.now("queue_done", ticket=ticket))
        r = self.call("ask_owner", question="Which roof?", choices=["Red", "Blue"])
        self.assertRegex(r["text"].split(NOW)[1], r"OPEN.*Which roof\?.* Choices: 2\..* Open questions of this session: 1\.")
        self.assertRegex(self.now("ask_withdraw", id=r["data"]["id"]), r"WITHDRAWN.*Which roof\?.* Open questions of this session: 0\.")


class Marquee(Case):
    @covers("marquee.place_lock", "marquee.place_refresh", "marquee.place_release")
    def test_locks(self):
        self.borrow(marquee_.Base)
        r = self.call("place_lock", place="100001", who="ann", mode="write", **{"for": "a wall"})
        self.assertRegex(r["text"].split(NOW)[1], r"Lobby.*“ann”.*\(a wall\), until")
        token = r["data"]["token"]
        self.assertRegex(self.now("place_refresh", place="100001", token=token, minutes=30), r"“ann”.*until (\d{4}-\d\d-\d\d )?\d{1,2}:\d\d [AP]M")  # with the day when it ends after midnight
        self.assertRegex(self.now("place_release", place="100001", token=token), r"Lobby.*: free\. Last: “ann”")

    @covers("marquee.game_note", "marquee.playtest_note", "marquee.fault_note", "marquee.asset_note")
    def test_notes(self):
        self.borrow(marquee_.Base)
        r = self.call("game_note", game="tower", who="ann", kind="next", text="build the gate", source="chat")
        self.assertRegex(r["text"].split(NOW)[1], r"build the gate.*Open entries of this kind: 1\.$")
        self.assertRegex(self.now("game_note", game="tower", who="ann", done=r["data"]["n"], text="stands since 9"), r"closed: stands since 9.*: 0\.$")
        self.assertRegex(self.now("playtest_note", game="tower", place="Map One", test="walk", result="works", who="ann", version=5), r"(?i)walk: works")
        self.now("fault_note", game="tower", who="ann", kind="player", text="stuck", source="Discord", weight="small")
        self.assertRegex(self.now("fault_note", game="tower", who="ann", kind="player", text="stuck", source="Discord", weight="small"), r"stuck.*2 times")
        a = dict(game="tower", kind="product", id="1234567890", source="Creator page", who="ann")
        self.now("asset_note", name="Gem Pack", price=9, status="on sale", **a)
        self.assertIn("Gem Pack, 19 Robux, on sale, before: price 9", self.now("asset_note", price=19, **a))

    @covers("marquee.copy_keep", "marquee.same_rule")
    def test_copies(self):
        c = self.borrow(copies_.Copies)
        keep = lambda name, what, **a: self.now("copy_keep", place=copies_.MAP, file=c.file(name, copies_.place(what)), who="ann", **a)
        self.assertRegex(keep("a_v7.rbxlx", copies_.ONE), r"^#1 .*version 7.*: \d scripts.*1 copy of .* kept\.$")
        self.assertRegex(keep("b.rbxlx", copies_.TWO, version=9), r"^#2 .*version 9.*2 copies of .* kept\.$")
        r = self.call("same_rule", game="tower", who="a", kind="setting", pattern="Lighting.*", why="each map has its own light")
        self.assertRegex(r["text"].split(NOW)[1], r"Lighting\.\*.*each map has its own light.*\. 1 lines count")
        self.assertRegex(self.now("same_rule", game="tower", who="a", done=r["data"]["n"]), r"is not among those that count\. 0 lines count")

    @covers("marquee.view_camera", "marquee.view_shoot", "marquee.view_take")
    def test_views(self):
        c = self.borrow(views_.Views)
        t = self.now("view_camera", place=views_.MAP, who="ann", remove=["tower"])
        self.assertTrue(t.startswith("2 cameras in ") and "gate: at" in t and "tower" not in t.split("\n", 1)[1], t)
        which, code, r = c.begin(1)
        self.assertRegex(r["text"].split(NOW)[1], rf"^set {which}.*: 0 of 2 pictures\.$")
        n = min(code)
        f = c.draw([{"world": n, "code": code[n], "to": "a.jpg", "dim": 0.5}])
        self.assertNotIn(NOW, c.take(which, [(n, f[0])], dry_run=True)["text"])
        self.assertRegex(c.take(which, [(n, f[0])])["text"].split(NOW)[1], rf"^set {which}.*: 1 of 2 pictures\.$")

    @covers("marquee.match_start", "marquee.match_result")
    def test_match(self):
        c = self.borrow(views_.Match)
        started = []
        c.run_ = lambda tool, **a: started.append(self.call(tool, **a)) or started[-1]
        run, answers = c.play(views_.PLAN, version=3)
        self.assertRegex(started[0]["text"].split(NOW)[1], rf"^match {run} “Walk”, begun .*: no result yet\. 1 matches of this place wait")
        a = dict(place=views_.MAP, run=run, who="ann", answers=answers)
        self.assertNotIn(NOW, self.call("match_result", dry_run=True, **a)["text"])
        self.assertRegex(self.now("match_result", **a), rf"^match {run} “Walk”, version 3, .*: \w+, \d of 4 checks.* 0 matches of this place wait")


class Foley(Case):
    @covers("foley.sound_index", "foley.sound_gaps_note")
    def test_lists(self):
        self.borrow(foley_.Base)
        some, every = (int(re.search(r"\d+", self.now("sound_index", **a)).group()) for a in ({"text": "bell"}, {}))
        self.assertLess(some, every)
        self.now("sound_gaps_note", game="My Game", moments=[{"moment": "Door opens"}, {"moment": "rain"}])
        t = self.now("sound_gaps_note", game="my game", moments=[{"moment": "door opens", "sound": "door.ogg"}])
        self.assertTrue(t.startswith("2 moments, 1 without a sound") and "door.ogg" in t and "rain" not in t, t)


class Airtime(Case):
    @covers("airtime.clip_note")
    def test_clips(self):
        self.borrow(airtime_.Tools)
        r = self.call("clip_note", clips=[{"file": "raw/wide.mp4", "words": "night, boss"}, {"file": "raw/tall.mp4", "words": "sunset"}])
        n, t = r["data"]["numbers"], r["text"].split(NOW)[1]
        self.assertTrue(t.startswith("2 clips on the list") and "night, boss" in t and "sunset" in t, t)
        t = self.now("clip_note", clips=[{"number": n[0], "remove": True}])
        self.assertEqual(t.split("\n"), ["1 clips on the list", f"- {n[0]}: not on the list"])


class Commons(Case):
    @covers("commons.board_file")
    def test_board(self):
        c = self.borrow(commons_.Commons)
        items = [dict(i) for i in c.ITEMS]
        r = self.call("board_file", name="Roof ideas", items=items)
        self.assertEqual(r["text"].split(NOW)[1], f"{Path(r['data']['path']).name} holds the board Roof ideas with 6 things and 1 pictures.")
        r = self.call("board_file", name="Placed", items=items, place=True)
        self.assertIn(f"In Commons, board {r['data']['board']}, Placed, holds 6 things.", r["text"].split(NOW)[1])
        (c.c / "data/host.lock").write_text(json.dumps({"pid": os.getpid(), "port": 1, "at": 0}))
        self.assertIn("No board was added to Commons.", self.now("board_file", name="Late", items=items, place=True))


if __name__ == "__main__":
    unittest.main()
