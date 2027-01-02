"""An update under a running link: the files are replaced while a session has the old ones in its memory.

Sessions: opened with the base of 2.2.0 or 2.3.0 (old_link.py, and the real versions where this PC keeps them), then the files
of today come over it, then every group of tools and every app is asked and used. OVERARCH_NEW names another folder whose files
come over it instead.

Takes: today's link takes over a next version by itself, between two calls."""
import ast
import json
import math
import os
import re
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import time
import unittest
import wave
from pathlib import Path
from unittest import mock

from PIL import Image

import old_link
import test_armature
import test_emboss
import test_real
import test_server
from bench import CODE, SKIP, Client, World, put
from desk_base import png
from fx_base import effect

HERE = Path(__file__).resolve().parent
NEW = Path(os.environ.get("OVERARCH_NEW", HERE.parent))
KEPT = Path(r"D:\claude\overarch")  # its backups/ holds the versions before
OBJ = "o Box\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n"


def version_of(folder: Path) -> str:
    return json.loads((folder / "version.json").read_text(encoding="utf-8-sig"))["version"]


def real(version: str) -> Path | None:
    """The real files of that version: a backup, or the installed one."""
    some = [p.parent for p in (KEPT / "backups").glob("*-before-*/version.json") if (p.parent / "link/server.py").is_file()] + [KEPT]
    return next((d for d in some if (d / "version.json").is_file() and version_of(d) == version), None)


class AllApps(World):
    """One throwaway world with every app in it, made by the tests of the apps themselves."""

    def __init__(self):
        super().__init__()
        self.envs, self.holders = [], []
        for test, module in ((test_server.ServerTest, test_server), (test_real.RealTest, test_real), (test_emboss.EmbossTest, test_emboss),
                             (test_armature.ArmatureTest, test_armature)):
            holder = type(test.__name__, (test,), {})
            with mock.patch.object(module, "World", lambda: self):
                holder.setUpClass()
            self.holders.append(holder)
        self.board, self.armature = self.holders[1].board, self.holders[3]("test_list")
        self.work = self.over / "data/link/out/work"  # the only place in the temp folder that the link may use
        test_armature.put(self.armature.key, test_armature.KEY + "\n")
        db = sqlite3.connect(self.root / "foley/data/index.db")   # what Foley's own list has besides: its tools for sounds ask for it
        for c in ("dir", "ext", "size", "mtime"):
            db.execute(f"ALTER TABLE files ADD COLUMN {c}")
        db.execute("ALTER TABLE uses ADD COLUMN kind")
        db.execute("CREATE TABLE hashes(path TEXT PRIMARY KEY COLLATE NOCASE, size, mtime, sha1)")
        db.commit()
        db.close()
        (self.root / "relay/data").mkdir(exist_ok=True)
        db = sqlite3.connect(self.root / "relay/data/tokens.db")
        db.executescript("CREATE TABLE meta(k TEXT PRIMARY KEY, v) WITHOUT ROWID; CREATE TABLE totals(id INTEGER PRIMARY KEY, day TEXT, sid TEXT, folder TEXT, model TEXT, account TEXT, "
                         "input INTEGER, output INTEGER, cache_write INTEGER, cache_read INTEGER, replies INTEGER);")
        db.execute("INSERT INTO totals VALUES(NULL,?,?,'D--claude-my-game','opus','',1000,2000,3000,4000,5)", (time.strftime("%Y-%m-%d"), test_real.SESSION))
        db.execute("INSERT INTO meta VALUES('countedAt',?)", (int(time.time() * 1000),))
        db.commit()
        db.close()

    def app(self, id, name=None, **more):
        self.apps = [a for a in self.apps if a["id"] != id]
        return super().app(id, name, **more)

    def client(self, env=None):
        """What the other tests start here is not needed; what they set for it is."""
        self.envs.append(env or {})
        return mock.MagicMock(err=[])

    def fill(self) -> None:
        """The files the calls work on, as nobody has touched them."""
        shutil.rmtree(self.over / "data", ignore_errors=True)
        self.work.mkdir(parents=True)
        for n, colour in (("a.png", (200, 40, 40)), ("b.png", (40, 40, 200))):
            png(self.work / n, colour, (64, 64))
        im = Image.new("RGBA", (64, 16), (0, 0, 0, 0))
        for i in range(4):
            im.paste((230, 60, 60, 255), (i * 16 + 4 + i, 4, i * 16 + 10 + i, 12))
        im.save(self.work / "walk.png")
        put(self.work / "puff.json", effect())
        put(self.work / "box.obj", OBJ)
        put(self.work / "towers.csv", "name,cost\nArcher,100\nMage,250\n")
        with wave.open(str(self.work / "knock.wav"), "wb") as s:   # a quiet hum, then a hit
            s.setparams((1, 2, 48000, 0, "NONE", ""))
            s.writeframes(b"".join(struct.pack("<h", round(60 * math.sin(i / 60) + (18000 * math.exp(-(i - 14400) / 2400) * math.sin(i / 20) if i >= 14400 else 0))) for i in range(33600)))
        put(self.work / "words.json", {"title": "Helo wrld", "start": "Start"})

    def lay(self, of: Path, clear=False) -> None:
        """The files of a version over what is there, as a go-live copies them: version.json last."""
        for d in ("hub", "link"):
            if clear:
                shutil.rmtree(self.over / d)
            shutil.copytree(of / d, self.over / d, ignore=SKIP, dirs_exist_ok=True)
        shutil.copy2(of / "version.json", self.over / "version.json")

    def start(self, own=False) -> Client:
        """own: with the made-up home of Relay and Armature. The helpers for pictures need the real one, where Pillow lies."""
        self.write()
        c = Client(self.over / "link/server.py", {**self.envs[1], **self.envs[3]} if own else self.envs[2])
        c.hello()
        return c

    def clean(self):
        subprocess.run([test_emboss.NODE, str(self.root / "emboss/app/lib/open.mjs"), "--stop"], env={**os.environ, **self.envs[2]}, capture_output=True, timeout=60)
        super().clean()


def calls(w: AllApps) -> list[tuple]:
    """(app, tool, its inputs, a word of the answer[, changes something]): each group and each app at least once, those that start a helper of their own too."""
    at = lambda n: (w.work / n).as_posix()
    a, b, B = at("a.png"), at("b.png"), {"book": "red-tower"}
    return [
        ("overarch", "measure", {"pictures": [{"path": a}]}, "64"),
        ("overarch", "compare", {"pictures": [{"path": a}, {"path": b}]}, "side by side"),
        ("overarch", "icon_check", {"icons": [{"path": a}, {"path": b}]}, "2"),
        ("overarch", "sheet_make", {"source": {"path": at("walk.png"), "grid": "4x1"}, "to": at("sheet.png"), "overwrite": True}, "sheet", True),
        ("overarch", "taste_boards", {"project": "try"}, ""),
        ("overarch", "taste_ask", {"project": "try", "title": "Which", "question": "Which one?", "pictures": [{"path": a, "label": "one"}, {"path": b, "label": "two"}]}, "", True),
        ("overarch", "shelf_put", {"project": w.work.as_posix(), "path": a, "name": "Red", "source": "made here"}, "", True),
        ("overarch", "shelf_look", {"project": w.work.as_posix()}, "a"),
        ("overarch", "effect_read", {"file": at("puff.json")}, "Smoke puffs"),
        ("overarch", "effect_write", {"file": at("puff.json"), "as": "luau"}, ".luau", True),
        ("overarch", "effect_sheet", {"file": at("puff.json"), "sides": ["front"]}, ".png"),
        ("overarch", "model_measure", {"models": [at("box.obj")]}, "4"),
        ("overarch", "table_read", {"file": at("towers.csv")}, "Archer"),
        ("overarch", "table_change", {"file": at("towers.csv"), "changes": [{"at": "Archer.cost", "value": 120}]}, "120", True),
        ("overarch", "texts_check", {"files": [at("words.json")]}, "Helo"),
        ("overarch", "ref_find", {}, ""), ("overarch", "blind_look", {}, ""), ("overarch", "project_look", {}, ""),
        ("easel", "animations", {}, "walk"),
        ("easel", "onion", {"frames": at("walk.png"), "cols": 4, "rows": 1, "frame": 2}, ".png"),
        ("easel", "sim", {"kind": "smoke", "frames": 4, "size": 32}, ".png", True),
        ("keystone", "books", {}, "red-tower"), ("keystone", "who", B, "Mara Venn"), ("keystone", "notes", B, ""),
        ("marquee", "games", {}, "mygame"), ("marquee", "faults", {"game": "mygame"}, ""), ("marquee", "places_now", {}, ""), ("marquee", "same_rules", {"game": "mygame"}, ""),
        ("marquee", "game", {"game": "mygame"}, ""), ("marquee", "game_state", {"game": "mygame"}, ""),
        ("marquee", "fault_note", {"game": "mygame", "kind": "fault", "text": "The door sticks", "who": "session", "source": "a try"}, "of Mygame", True),
        ("foley", "search", {"text": "door"}, "1 found"), ("foley", "collections", {}, "Doors"),
        ("foley", "item", {"id": 1}, "licence"), ("foley", "sound_facts", {"sounds": [at("knock.wav")]}, "LUFS"),
        ("foley", "sound_edit", {"sound": at("knock.wav"), "trim": True, "to": at("cut.wav"), "overwrite": True}, "Written", True),
        ("foley", "match_loudness", {"sounds": [at("knock.wav")], "target": -20, "to": at("even"), "overwrite": True}, "LUFS", True),
        ("airtime", "drafts", {}, test_real.DRAFT), ("airtime", "ideas", {}, ""), ("airtime", "calendar", {}, ""),
        ("commons", "boards", {}, "Castle plans"), ("commons", "board_map", {"board": w.board}, "dragon gate"),
        ("commons", "board", {"board": w.board}, "dragon gate"), ("commons", "search", {"text": "dragon gate"}, "  - dragon gate"),
        ("relay", "usage", {}, "41 % used"), ("relay", "sizes", {}, ""), ("relay", "orders", {}, ""), ("relay", "tokens", {}, "10k"),
        ("tether", "status", {}, "Tether"),
        ("emboss", "list_documents", {}, "list_documents"), ("armature", "status", {}, "status")]


GROUPS = {"overarch": ("compare", "taste_ask", "shelf_put", "effect_read", "model_look", "table_read"), "easel": ("review", "onion"), "keystone": ("books", "notes"),
          "marquee": ("games", "copies"), "foley": ("search", "sound_facts"), "airtime": ("drafts", "ideas"), "commons": ("boards", "board_map"), "relay": ("usage", "orders"),
          "tether": ("status",), "emboss": ("list_documents",), "armature": ("status",)}  # app: a tool of each module behind it


OWN = ("relay", "armature")  # they want a home of their own


def used(c: Client, w: AllApps, own=False) -> dict[str, str]:
    """{what: what is wrong with it} after every app was asked for its tools and used."""
    wrong = {}
    for app, names in GROUPS.items():
        if (app in OWN) != own:
            continue
        bad, t = c.tool("app_tools", app=app)
        if bad or "Not all of them are here" in t or (missing := [n for n in names if f"- {n}" not in t and f'"name": "{n}"' not in t]):
            wrong[f"{app}: its tools"] = t.partition("Not all of them are here:")[2] or (t if bad else f"without {missing}")
    for app, tool, args, word, *changes in calls(w):
        if (app in OWN) != own:
            continue
        bad, t = c.tool("change_app" if changes else "read_app", app=app, tool=tool, arguments=args)
        if bad or word not in t:
            wrong[f"{app}: {tool}"] = t
    return wrong


def setUpModule():
    global w
    w = AllApps()
    unittest.addModuleCleanup(w.clean)
    w.armature.setUp()
    unittest.addModuleCleanup(w.armature.tearDown)


class Sessions(unittest.TestCase):
    """Those that were opened before the update came."""
    maxDiff = None

    def setUp(self):
        self.w = w

    def old(self, version: str, true=False) -> None:
        """That version in the folder, nothing of a newer one."""
        self.w.fill()
        self.w.lay(real(version) if true else HERE.parent, clear=True)
        if not true:
            old_link.lay(self.w.over, version)

    def through(self, first: str = "") -> dict[str, str]:
        both = [self.w.start(own) for own in (False, True)]
        for c in both:
            self.addCleanup(c.p.kill)
        if first:
            self.assertFalse(both[0].tool("app_tools", app=first)[0])
        self.w.lay(NEW)
        wrong = used(both[0], self.w) | used(both[1], self.w, True)
        self.assertEqual([c.end() for c in both], [0, 0])
        return wrong

    def good(self, version: str, true=False) -> None:
        for first in ("", "overarch", "easel", "foley"):  # nothing was used before the update came, or one group or app was
            with self.subTest(version=version, real=true, first=first):
                self.old(version, true)
                self.assertEqual(self.through(first), {})

    def test_opened_with_220(self):
        self.good("2.2.0")

    def test_opened_with_230(self):
        self.good("2.3.0")

    def kept(self, v: str) -> None:
        if real(v):
            self.good(v, True)
        else:
            print(f"NOTE  the real {v} is not kept on this PC; only its stand-in was tried", file=sys.stderr)

    def test_the_real_210(self):
        self.kept("2.1.0")

    def test_the_real_220(self):
        self.kept("2.2.0")

    def test_the_real_230(self):
        self.kept("2.3.0")

    def test_the_real_231(self):
        self.kept("2.3.1")

    def test_the_real_240(self):
        self.kept("2.4.0")

    def test_the_real_241(self):
        self.kept("2.4.1")

    def test_the_real_242(self):
        self.kept("2.4.2")

    def test_the_real_250(self):
        self.kept("2.5.0")

    def test_a_call_and_a_job_over_the_swap(self):
        """Opened with the real 2.3.1: a call runs and a job runs while today's files come. Both end with the code they began with, the job is
        found afterwards, and from the next call on the session has today's version by itself."""
        if not real("2.3.1"):
            print("NOTE  the real 2.3.1 is not kept on this PC; a call and a job over the swap were not tried with it", file=sys.stderr)
            return
        self.old("2.3.1", True)
        w = self.w
        w.app("planted")
        self.addCleanup(lambda: setattr(w, "apps", [a for a in w.apps if a["id"] != "planted"]))
        put(w.over / "link/apps/planted.py", OVER)
        self.addCleanup((w.over / "link/apps/planted.py").unlink)
        c = w.start()
        self.addCleanup(c.p.kill)
        which = lambda: c.tool("read_app", app="planted", tool="which")[1]  # noqa: E731
        icons = lambda: c.tool("read_app", app="overarch", tool="use_for", arguments={"find": "icon sheet"})[1]  # noqa: E731
        self.assertIn("runs 2.3.1", which())
        self.assertIn("No app fits", icons())
        job_go, go = w.work / "job-go", w.work / "go"
        bad, t = c.tool("read_app", app="planted", tool="slow", arguments={"go": job_go.as_posix(), "background": True})
        self.assertFalse(bad, t)
        job = re.search(r"j[0-9a-f]{8}", t)[0]
        c.n += 1
        slow = c.n
        c.raw(json.dumps({"jsonrpc": "2.0", "id": slow, "method": "tools/call", "params": {"name": "read_app", "arguments": {
            "app": "planted", "tool": "slow", "arguments": {"go": go.as_posix()}}}}).encode())
        end = time.monotonic() + 30
        while not (Path(f"{go}.begun").exists() and Path(f"{job_go}.begun").exists()) and time.monotonic() < end:
            time.sleep(0.05)
        self.assertTrue(Path(f"{go}.begun").exists() and Path(f"{job_go}.begun").exists())
        w.lay(NEW)
        self.assertIn("runs 2.3.1", which())  # one that begins meanwhile: the old code too
        go.touch()
        r = c.next()
        self.assertEqual(r["id"], slow)
        self.assertIn("ended with 2.3.1", "".join(x["text"] for x in r["result"]["content"]))
        self.assertIn("runs later", which())
        self.assertNotIn("No app fits", icons())
        self.assertNotIn("this session goes on with", c.tool("read_app", app="overarch", tool="health")[1])
        bad, t = c.tool("read_app", app="overarch", tool="job_result", arguments={"job": job})
        self.assertIn(f"{job}: slow (planted), running", t)   # it is found
        job_go.touch()
        bad, t = c.tool("read_app", app="overarch", tool="job_result", arguments={"job": job, "wait": 30})
        self.assertFalse(bad, t)
        self.assertIn("ended with 2.3.1", t)
        self.assertEqual(used(c, w), {})
        bad, t = c.tool("change_app", app="overarch", tool="sheet_make", arguments={"source": {"path": (w.work / "walk.png").as_posix(), "grid": "4x1"}, "animation": False})
        self.assertIn("single pictures", t)   # an input that 2.3.1 hadn't
        self.assertEqual(c.end(), 0)

    def test_what_had_failed_already(self):
        """2.2.0 in memory, 2.3.0 came over it, every app was asked and failed, then today's files come. What isn't kept in such a
        session's memory works again; Overarch's own groups are kept there as failed, and only a new session has them."""
        for true in (False, True):
            if true and not (real("2.2.0") and real("2.3.0")):
                print("NOTE  the real 2.2.0 and 2.3.0 are not both kept on this PC; only their stand-ins were tried", file=sys.stderr)
                continue
            with self.subTest(real=true):
                self.old("2.2.0", true)
                both = [self.w.start(own) for own in (False, True)]
                for c in both:
                    self.addCleanup(c.p.kill)
                self.w.lay(real("2.3.0") if true else NEW)
                if not true:
                    old_link.lay(self.w.over, "2.3.0")
                see = lambda: used(both[0], self.w) | used(both[1], self.w, True)  # noqa: E731
                before = see()
                self.assertIn("cannot import name 'WRITTEN'", before["overarch: its tools"])
                self.assertEqual({k.partition(":")[0] for k in before}, set(GROUPS) - {"tether", "armature"})
                self.w.lay(NEW)
                after = see()
                self.assertEqual({k.partition(":")[0] for k in after}, {"overarch"})
                self.assertIn("cannot import name 'WRITTEN'", after["overarch: its tools"])
                self.assertEqual([c.end() for c in both], [0, 0])


class Base(unittest.TestCase):
    def test_the_groups_ask_the_base_for_nothing_new(self):
        """safe.py, folders.py and jobs.py are in the memory of a session from its start, everything else is read from the disk later.
        So nothing that is read later may need a name there that 2.2.0 hadn't: put it into a module of its own, as tool.py is one."""
        link, wrong = HERE.parent / "link", []
        first = {"tools", "shared", "whole", "server", "cli", *old_link.BASE}  # all of these are read together, or in a program of their own
        for p in sorted(link.rglob("*.py")):
            if p.relative_to(link).with_suffix("").as_posix() in first:
                continue
            every = list(ast.walk(ast.parse(p.read_text(encoding="utf-8"))))
            taken = {x.asname or x.name: x.name for n in every if isinstance(n, ast.ImportFrom) and (n.module or "link") == "link" for x in n.names}
            for n in every:
                names = []
                if isinstance(n, ast.ImportFrom) and (n.module or "").removeprefix("link.") in old_link.BASE:
                    names = [((n.module or "").removeprefix("link."), x.name) for x in n.names]
                elif isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and taken.get(n.value.id) in old_link.BASE:
                    names = [(taken[n.value.id], n.attr)]
                wrong += [f"{p.relative_to(link).as_posix()}:{n.lineno} {m}.{x}" for m, x in names if x not in old_link.BASE[m]
                          or (m, x) == ("safe", "Tool") and p.name != "tool.py"]
        self.assertEqual(wrong, [])

    def test_everything_is_loaded_at_once(self):
        """What server.py loads at the first call is all that a call imports later: nothing old meets something new after an update."""
        code = ("import sys, json, pathlib; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]); from link.tools import Tools; "
                "wrong = Tools(pathlib.Path(sys.argv[1])).load(); print(json.dumps([wrong, sorted(sys.modules)]))")
        r = subprocess.run([sys.executable, "-c", code, str(HERE.parent)], capture_output=True, text=True, encoding="utf-8", timeout=60)
        wrong, there = json.loads(r.stdout)
        self.assertEqual(wrong, [])
        late = set()
        for name in [n for n in there if n.partition(".")[0] in ("hub", "link")]:
            p = HERE.parent / name.replace(".", "/")
            p = p / "__init__.py" if p.is_dir() else p.with_suffix(".py")
            package = name if p.name == "__init__.py" else name.rpartition(".")[0]
            for n in ast.walk(ast.parse(p.read_text(encoding="utf-8"))):
                if isinstance(n, ast.ImportFrom) and (n.level or (n.module or "").partition(".")[0] in ("hub", "link")):
                    up = ".".join(package.split(".")[:len(package.split(".")) - n.level + 1]) if n.level else ""
                    whole = ".".join(x for x in (up, n.module) if x)
                    late |= {whole} | {f"{whole}.{x.name}" for x in n.names if (HERE.parent / f"{whole}.{x.name}".replace(".", "/")).with_suffix(".py").is_file()}
        self.assertEqual(sorted(late - set(there) - {"link.server"}), [])  # link.server: only a job, a program of its own, takes it from there
        self.assertIn("link.study", late)


PLANTED = """
import time
from .. import safe
from ..safe import obj, path
from ..tool import Tool
def slow(app, a, cancel):
    open(a["go"] + ".begun", "w").close()
    while not __import__("os").path.exists(a["go"]): time.sleep(0.05)
    from .. import small, study
    return f"{which(app, a, cancel)}; {hasattr(small, 'NEXT')} {hasattr(study, 'NEXT')}"
def which(app, a, cancel): return "the next one" if hasattr(safe, "NEXT") else "the first one"
def boom(app, a, cancel): return {}["gone"]
TOOLS = [Tool("slow", "Waits for a file.", obj(("go",), go=path("the file")), slow), Tool("which", "Which version runs.", obj(), which), Tool("boom", "Breaks.", obj(), boom)]
"""


OVER = """
import os, time
from .. import tools
from ..safe import obj, path
from ..tool import Tool
code = lambda: "later" if hasattr(tools, "by_name") else "2.3.1"
def slow(app, a, cancel):
    open(a["go"] + ".begun", "w").close()
    while not os.path.exists(a["go"]): time.sleep(0.05)
    return "ended with " + code()
TOOLS = [Tool("slow", "Waits for a file.", obj(("go",), go=path("the file")), slow, long=60), Tool("which", "Which version runs.", obj(), lambda app, a, cancel: "runs " + code())]
"""

# The link's own server, with files of the next version coming in at each look of a waiting call, however fast this PC copies just then.
PACED = """
import runpy, shutil, sys, time
looks, real = %(looks)r, time.sleep
def sleep(seconds):
    if looks and sys._getframe(1).f_code.co_name == "renew":
        for p in looks.pop(0): shutil.copy2(%(of)r + "/" + p, %(to)r + "/" + p)
    real(seconds)
time.sleep = sleep
runpy.run_path(%(server)r, run_name="__main__")
"""


class Takes(unittest.TestCase):
    """A running link and the next version."""
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.now, cls.next = w.root / "now", w.root / "next"
        for d, version in ((cls.now, "9.1.0"), (cls.next, "9.2.0")):
            for part in ("hub", "link"):
                shutil.copytree(HERE.parent / part, d / part, ignore=SKIP)
            put(d / "version.json", {"version": version})
            put(d / "link/apps/planted.py", PLANTED)
        for p in (cls.next / "link").rglob("*.py"):  # one name of the base is gone, one is new, and every module says that it is the next one
            s = p.read_text(encoding="utf-8")
            put(p, re.sub(r"\bTooLong\b", "TookTooLong", s) + "\nNEXT = True\n")
        w.app("planted")

    def setUp(self):
        w.fill()
        w.lay(self.now, clear=True)
        self.c = w.start()
        self.addCleanup(self.c.p.kill)

    def which(self) -> str:
        bad, t = self.c.tool("read_app", app="planted", tool="which")
        self.assertFalse(bad, t)
        return re.search(r"the (next|first) one", t)[1]

    def behind(self) -> bool:
        return "this session goes on with" in self.c.tool("read_app", app="overarch", tool="health")[1]

    def test_takes_over_and_back(self):
        c, named = self.c, Path(tempfile.mkdtemp(prefix="named-", dir=HERE))  # in the temp folder the link would refuse it
        self.addCleanup(shutil.rmtree, named)
        shutil.copy(w.work / "a.png", named / "beside.png")
        c.ask("initialize", {"protocolVersion": "2025-11-25", "capabilities": {"roots": {}}, "clientInfo": {"name": "t", "version": "1"}})
        c.raw(b'{"jsonrpc":"2.0","method":"notifications/initialized"}')
        c.raw(json.dumps({"jsonrpc": "2.0", "id": c.next()["id"], "result": {"roots": [{"uri": named.as_uri()}]}}).encode())
        self.assertEqual(self.which(), "first")
        self.assertIn("broke", c.tool("read_app", app="planted", tool="boom")[1])
        bad, t = c.tool("change_app", app="easel", tool="sim", arguments={"kind": "smoke", "frames": 4, "size": 32, "background": True})
        job = re.search(r"j[0-9a-f]{8}", t)[0]
        for to, word in ((self.next, "next"), (self.now, "first")):
            shutil.rmtree(w.over / "data/taste", ignore_errors=True)  # or the same question would be up already
            w.lay(to)
            t0 = time.monotonic()
            self.assertEqual(self.which(), word)
            self.assertLess(time.monotonic() - t0, 10)
            self.assertEqual(used(c, w), {})
            self.assertFalse(self.behind())
            self.assertIn(f"Folder: {named.as_posix()}\n", c.tool("read_app", app="overarch", tool="project_look")[1])
            bad, t = c.tool("read_app", app="overarch", tool="measure", arguments={"pictures": [{"path": "beside.png"}]})  # only the folder Claude named has it
            self.assertFalse(bad, t)
            bad, t = c.tool("read_app", app="overarch", tool="job_result", arguments={"job": job, "wait": 50})
            self.assertFalse(bad, t)
            self.assertIn(".png", t)
            bad, t = c.tool("change_app", app="overarch", tool="feedback", arguments={"app": "planted", "kind": "fault", "text": f"It breaks, {word}"})
            self.assertIn("The failed call of “boom” is attached", t)
        self.assertEqual(c.end(), 0)

    def test_a_running_call_ends_with_its_own_code(self):
        c, go = self.c, w.work / "go"
        self.assertEqual(self.which(), "first")
        c.n += 1
        slow = c.n
        c.raw(json.dumps({"jsonrpc": "2.0", "id": slow, "method": "tools/call", "params": {"name": "read_app", "arguments": {
            "app": "planted", "tool": "slow", "arguments": {"go": go.as_posix()}}}}).encode())
        end = time.monotonic() + 20
        while not Path(f"{go}.begun").exists() and time.monotonic() < end:
            time.sleep(0.05)
        w.lay(self.next)
        self.assertEqual(self.which(), "first")  # one that begins meanwhile: the old code too, whole
        self.assertEqual(used(c, w), {})
        go.touch()
        r = c.next()
        self.assertEqual(r["id"], slow)
        self.assertIn("the first one; False False", "".join(x["text"] for x in r["result"]["content"]))
        self.assertEqual(self.which(), "next")
        self.assertEqual(c.end(), 0)

    def test_a_half_copied_version(self):
        c = self.c
        self.assertEqual(self.which(), "first")
        shutil.copy2(self.next / "version.json", w.over / "version.json")  # first, which our own copies never do
        files = sorted(p.relative_to(self.next) for p in (self.next / "link").rglob("*.py"))
        safe = Path("link/safe.py")
        for f in files:
            if f != safe:
                shutil.copy2(self.next / f, w.over / f)
        (w.over / safe).unlink()
        self.assertEqual(self.which(), "first")
        self.assertTrue(self.behind())
        # the old one still does everything, but for a helper program, which reads its own file from the disk and misses safe.py there
        self.assertEqual(set(used(c, w)), {"overarch: texts_check"})
        put(w.over / safe, (self.next / safe).read_text(encoding="utf-8")[:3000])  # half of a file
        self.assertEqual(self.which(), "first")
        self.assertTrue(self.behind())
        shutil.copy2(self.next / safe, w.over / safe)
        self.assertEqual(self.which(), "next")
        self.assertFalse(self.behind())
        self.assertIn("link.safe", b"".join(c.err).decode("utf-8", "replace"))
        self.assertEqual(c.end(), 0)

    def test_a_copy_that_goes_on(self):
        """The rest comes while a call waits for it, and a part that came after a pause is taken too."""
        parts = [p.relative_to(self.next).as_posix() for p in sorted((self.next / "link").rglob("*.py")) if p.name != "planted.py" and p.name != "safe.py"]
        put(w.root / "paced.py", PACED % {"server": str(w.over / "link/server.py"), "of": str(self.next), "to": str(w.over), "looks": [parts[i::3] for i in range(3)]})
        self.c.p.kill()
        c = self.c = Client(w.root / "paced.py", w.envs[2])
        self.addCleanup(c.p.kill)
        c.hello()
        self.assertEqual(self.which(), "first")
        for part in ("version.json", "link/safe.py"):
            shutil.copy2(self.next / part, w.over / part)
        new = lambda: [p for p in parts if (w.over / p).read_bytes() == (self.next / p).read_bytes()]  # noqa: E731
        self.assertEqual(new(), [])
        self.assertEqual(self.which(), "next")  # one call, and all of it came during that one
        self.assertEqual(new(), parts)
        put(w.over / "link/apps/planted.py", PLANTED.replace('"the next one"', '"now the first one"'))
        self.assertEqual(self.which(), "first")
        self.assertEqual(c.end(), 0)

    def test_an_update_before_the_first_call(self):
        w.lay(self.next)
        self.assertEqual(used(self.c, w), {})
        self.assertEqual(self.which(), "next")
        self.assertEqual(self.c.end(), 0)

    def test_back_before_it_could_be_loaded(self):
        self.assertEqual(self.which(), "first")
        put(w.over / "version.json", {"version": "9.2.0"})
        put(w.over / "link/small.py", "import not_there\n")
        self.assertEqual(self.which(), "first")
        self.assertTrue(self.behind())
        t0 = time.monotonic()
        self.which()
        self.assertLess(time.monotonic() - t0, 1)  # a version that can't be loaded is tried once, not at every call
        for f in ("version.json", "link/small.py"):
            shutil.copy2(self.now / f, w.over / f)
        self.assertFalse(self.behind())
        self.assertEqual(used(self.c, w), {})
        self.assertEqual(self.c.end(), 0)


if __name__ == "__main__":
    unittest.main()
