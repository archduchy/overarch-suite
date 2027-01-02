"Checkpoint's tools for sessions, in a throwaway Overarch with made-up games."
import _winapi
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE)]
sys.dont_write_bytecode = True
from link import folders, safe  # noqa: E402
from link.apps import marquee, marquee_games as G, marquee_places as P, marquee_store as S, marquee_studio as T  # noqa: E402

GB = 1 << 30
TOOLS = {t.name: t for t in marquee.TOOLS}
GAMES = {"figures": "", "games": [
    {"id": "tower", "name": "Tower Game", "also": ["TG"], "folders": ["tower"], "universe": 5, "places": [
        {"id": 100001, "name": "Lobby", "start": True}, {"id": 100002, "name": "Map One"}, {"id": 100003, "name": "Backup of Map", "note": "Backup."}]},
    {"id": "my-game", "name": "My Game", "folders": ["rpg"], "universe": 6, "places": [
        {"id": 200001, "name": "My Game (main)", "start": True}, {"id": 200002, "name": "Arena Lab"}]},
    {"id": "second-game", "name": "Second", "folders": ["town"], "universe": 7, "places": [
        {"id": 300001, "name": "Battle", "start": True}, {"id": 300002, "name": "Lobby"}, {"id": 300003, "name": "Harbor"}]},
    {"id": "tiny", "name": "Tiny", "folders": ["tiny"], "universe": 8, "places": [{"id": 100009, "name": "Tiny", "start": True}]}]}

KNOWN = {"right": {"300001": ["Battle", "Lobby"], "300002": ["Lobby", "Map 1 (Battle)"]}, "also": {"300002": ["map 1", "battle"], "200001": ["town", "main"]},
         "own": {"my-game": {"main": 200001, "combat": 200002}, "tiny": {"play": 100009}}}


def put(p: Path, s) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(s if isinstance(s, str) else json.dumps(s), encoding="utf-8")


@contextmanager
def held(p: Path):
    """Open so that nobody else can read it, as a script does that writes it just now. Gives what lets it go."""
    h = [_winapi.CreateFile(str(p), 0x80000000, 0, 0, 3, 0, 0)]

    def let_go():
        while h:
            _winapi.CloseHandle(h.pop())
    try:
        yield let_go
    finally:
        let_go()


class Base(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp(prefix="marq-"))
        self.addCleanup(shutil.rmtree, self.t, True)
        self.over, self.root = self.t / "over", self.t / "claude"
        self.cp = self.root / "checkpoint"
        put(self.cp / "games.json", {**GAMES, "root": str(self.root), "figures": str(self.t / "a.db")})
        put(self.over / "data/link/places-known.json", KNOWN)
        for n in ("tower", "rpg", "town", "tiny", "work"):
            (self.root / n).mkdir()
        folders.begin(self.over, self.root / "work", guarded=([], []))
        self.app = SimpleNamespace(id="marquee", folder=self.cp)
        self.before = self.tree()

    def tree(self):
        return {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob("*") if p.is_file()}

    def run_(self, tool, /, cancel=None, **a):
        t = TOOLS[tool]
        safe.check(t.schema, a)
        r = t.fn(self.app, a, cancel or threading.Event())
        json.dumps(r)
        self.assertLess(len(r["text"]), 6000)
        return r

    def no(self, tool, /, *says, **a):
        with self.assertRaises(safe.Refused) as e:
            self.run_(tool, **a)
        for s in says:
            self.assertIn(s, str(e.exception))
        return str(e.exception)

    def lock(self, place="100001", who="ann", mode="write", **a):
        return self.run_("place_lock", place=place, who=who, mode=mode, **{"for": "a wall", **a})


class Locks(Base):
    def test_take_refresh_release(self):
        r = self.lock(place="Map One", minutes=10)
        self.assertTrue(r["data"]["got"])
        self.assertIn(r["data"]["token"], r["text"])
        raw = (self.over / "data/link/places/100002.json").read_text()
        self.assertNotIn(r["data"]["token"], raw)  # the file gives nobody the lock
        tok = r["data"]["token"]
        self.assertIn("is yours until", self.run_("place_refresh", place="100002", token=tok, minutes=30)["text"])
        self.no("place_refresh", "don't hold", place="100002", token="0" * 16)
        x = self.run_("place_release", place="100002", token="0" * 16)
        self.assertFalse(x["data"]["released"])
        self.assertIn("“ann” writing", self.run_("places_now")["text"])
        x = self.run_("place_release", place="100002", token=tok, saved=308)
        self.assertTrue(x["data"]["released"])
        self.assertIn("308", self.run_("game_state", game="tower")["text"])
        self.assertIn("nobody", self.run_("places_now")["text"])
        self.assertEqual(self.tree(), self.before)  # nothing in Checkpoint's or a game's folder

    def test_queue_in_order(self):
        a = self.lock(who="a")
        b, c = self.lock(who="b"), self.lock(who="c")
        self.assertIs(b["ok"], False)
        self.assertEqual((b["data"]["queue"], c["data"]["queue"]), (1, 2))
        self.assertIn("“a” is writing there (a wall) until", b["text"])
        self.assertIn("2 waiting (first: “b”", self.run_("place_refresh", place="100001", token=a["data"]["token"])["text"])
        self.run_("place_release", place="100001", token=a["data"]["token"])
        c2 = self.lock(who="c", token=c["data"]["token"])
        self.assertFalse(c2["data"]["got"])
        self.assertIn("“b” was first", c2["text"])
        self.assertTrue(self.lock(who="b", token=b["data"]["token"])["data"]["got"])
        self.assertTrue(self.run_("place_release", place="100001", token=c["data"]["token"])["data"]["left"])

    def test_first_doesnt_come(self):
        a = self.lock(who="a")
        self.lock(who="b")
        c = self.lock(who="c")
        self.run_("place_release", place="100001", token=a["data"]["token"])
        now = time.time()
        with mock.patch.object(P.time, "time", lambda: now + P.GRACE + 1):
            self.assertTrue(self.lock(who="c", token=c["data"]["token"])["data"]["got"])

    def test_ends_by_itself(self):
        a = self.lock(who="a", minutes=5)
        now = time.time()
        with mock.patch.object(P.time, "time", lambda: now + 301):
            self.no("place_refresh", "time ran out", place="100001", token=a["data"]["token"])
            self.assertTrue(self.lock(who="b")["data"]["got"])
            self.no("place_refresh", "Stop writing", place="100001", token=a["data"]["token"])
        with mock.patch.object(P.time, "time", lambda: now - 86400 * 30):  # the PC's clock was wrong: no lock for a month
            self.assertTrue(self.lock(who="d")["data"]["got"])

    def test_waiters_leave(self):
        self.lock(who="a", minutes=60)
        b = self.lock(who="b")
        now = time.time()
        with mock.patch.object(P.time, "time", lambda: now + P.TICKET + 1):
            c = self.lock(who="c")
            self.assertEqual(c["data"]["queue"], 1)
            self.assertIn("got a new place", self.lock(who="b", token=b["data"]["token"])["text"])

    def test_kinds_side_by_side(self):
        r = self.lock(who="r", mode="read")
        self.assertTrue(self.lock(who="p", mode="play")["data"]["got"])
        self.assertTrue(self.lock(who="r2", mode="read")["data"]["got"])
        self.assertFalse(self.lock(who="p2", mode="play")["data"]["got"])
        self.assertFalse(self.lock(who="w", mode="write")["data"]["got"])
        self.assertFalse(self.lock(who="r3", mode="read")["data"]["got"])  # a waiting writer isn't kept out by ever new readers
        self.no("place_lock", "Release it first", place="100001", who="r", mode="write", token=r["data"]["token"], **{"for": "x"})

    def test_wait_and_cancel(self):
        a = self.lock(who="a")
        threading.Timer(0.6, lambda: self.run_("place_release", place="100001", token=a["data"]["token"])).start()
        t0 = time.monotonic()
        self.assertTrue(self.lock(who="b", wait=20)["data"]["got"])
        self.assertLess(time.monotonic() - t0, 6)
        stop = threading.Event()
        stop.set()
        with self.assertRaises(safe.Refused):
            self.lock(who="c", wait=20, cancel=stop)
        self.assertEqual(P.held_places()[0]["queue"], [])
        t0 = time.monotonic()
        self.assertFalse(self.lock(who="d", wait=1)["data"]["got"])
        self.assertLess(time.monotonic() - t0, 4)

    def test_names(self):
        self.no("place_lock", "2 places", "tower: 100001", place="Lobby", who="a", mode="write", **{"for": "x"})
        self.assertEqual(self.lock(place="lobby", game="tower")["data"]["place"], 100001)
        # a list with two names swapped: the lock goes to the right one, before and after the repair
        self.assertEqual(self.lock(place="Lobby", game="second-game")["data"]["place"], 300001)
        self.assertEqual(self.lock(place="map 1")["data"]["place"], 300002)
        d = json.loads((self.cp / "games.json").read_text())
        d["games"][2]["places"][0]["name"], d["games"][2]["places"][1]["name"] = "Lobby", "Map 1 (Battle)"
        put(self.cp / "games.json", d)
        self.assertEqual(S.place_of(self.app, "Lobby", "second-game")[1]["id"], 300001)
        self.assertEqual(S.place_of(self.app, "battle", "second-game")[1]["id"], 300002)
        self.assertIn("not in Checkpoint's list", self.lock(place="555555555")["text"])
        self.no("place_lock", "No place is called", place="nowhere", who="a", mode="read", **{"for": "x"})
        self.no("place_lock", "another game", place="100001", game="tiny", who="a", mode="read", **{"for": "x"})
        self.no("places_now", "There are: tower", game="nope")

    def test_damaged_file(self):
        put(self.over / "data/link/places/100001.json", "{half")
        r = self.lock()
        self.assertTrue(r["data"]["got"])
        self.assertIn("was damaged", r["text"])
        self.assertEqual(len(list((self.over / "data/link/places").glob("100001.damaged-*"))), 1)

    RACE = textwrap.dedent("""
        import sys, time, json
        sys.path.insert(0, sys.argv[1]); sys.dont_write_bytecode = True
        from pathlib import Path
        from types import SimpleNamespace
        from link import folders
        from link.apps import marquee_places as P
        over, cp, who, inside = Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4], Path(sys.argv[5])
        folders.begin(over)
        app = SimpleNamespace(id="marquee", folder=cp)
        print("ready", flush=True); sys.stdin.readline()
        n = 0
        for i in range(15):
            token = None
            while True:
                r = P.place_lock(app, {"place": "100001", "who": who, "for": "race", "mode": "write", **({"token": token} if token else {})}, None)
                token = r["data"]["token"]
                if r["data"]["got"]: break
                time.sleep(0.005)
            f = open(inside, "x"); f.close()      # fails when the other one is in there too
            time.sleep(0.002); inside.unlink(); n += 1
            P.place_release(app, {"place": "100001", "token": token}, None)
        print(n)
        """)

    def test_two_processes(self):
        put(self.t / "race.py", self.RACE)
        ps = [subprocess.Popen([sys.executable, str(self.t / "race.py"), str(HERE.parent), str(self.over), str(self.cp), w, str(self.t / "inside")],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, creationflags=0x08000000) for w in ("one", "two")]
        for p in ps:
            self.assertEqual(p.stdout.readline().strip(), "ready")
        for p in ps:
            p.stdin.write("\n")
            p.stdin.flush()
        for p in ps:
            out, err = p.communicate(timeout=50)
            self.assertEqual((out.strip(), p.returncode), ("15", 0), err)

    def test_crash_in_the_middle(self):
        put(self.t / "c.py", "import sys,time\nsys.path.insert(0,sys.argv[1]);sys.dont_write_bytecode=True\nfrom pathlib import Path\nfrom link.apps.marquee_store import Turn\n"
                             "with Turn(Path(sys.argv[2])):\n print('in',flush=True);time.sleep(60)\n")
        p = subprocess.Popen([sys.executable, str(self.t / "c.py"), str(HERE.parent), str(self.over / "data/link/places")], stdout=subprocess.PIPE, creationflags=0x08000000)
        self.assertEqual(p.stdout.readline().strip(), b"in")
        with self.assertRaises(safe.Refused):  # busy: a plain refusal after a moment, never for ever
            with S.Turn(self.over / "data/link/places", 0.2):
                pass
        p.kill()
        p.wait()
        p.stdout.close()
        put(self.over / "data/link/places/100001.json.part", "{half")  # what a crash while writing leaves
        self.assertTrue(self.lock()["data"]["got"])


class OwnLocks(Base):
    def rpg(self, **who):
        L = self.root / "rpg/.locks"
        put(self.root / "rpg/tools/studio-lock.ps1", "")
        for k, w in who.items():
            put(L / f"studio-{k}/owner.txt", f"\ufeff{w} {time.strftime('%Y-%m-%dT%H:%M:%S')}\r\n")
        put(L / "studio/owner.txt", "\ufeffstudio-lock-v2 main=x 2026-12-30T00:18:51\r\n")
        return L

    def test_rpg(self):
        L = self.rpg(main="farm-1", combat="daynight")
        ticks = int((time.time() - (time.timezone if not time.localtime().tm_isdst else time.altzone) + 62135596800) * 1e7)
        put(L / f"studio-queue/{ticks:019d}_1_main_storm.t", "")
        os.utime(L / "studio-combat", (time.time() - 3000,) * 2)  # stale: the script gives it to the next one
        t = self.run_("places_now", game="my-game")
        self.assertIn("“farm-1” writing", t["text"])
        self.assertNotIn("daynight", t["text"])
        self.assertIn("OWN lock. It still counts", t["text"])
        w = [x for x in t["data"]["now"] if x["state"] == "waiting"]
        self.assertEqual((w[0]["who"], abs(w[0]["since"] - time.time()) < 5), ("storm", True))
        r = self.lock(place="town", who="me")
        self.assertFalse(r["data"]["got"])
        self.assertIn("“farm-1” holds it in the game's own lock", r["text"])
        r = self.lock(place="Arena Lab", who="me")
        self.assertIn("-Place combat", r["text"])
        self.assertTrue(r["data"]["got"])

    def test_play_lock(self):
        put(self.root / "tiny/tools/playtest-lock.sh", "")
        put(self.root / "tiny/.locks/playtest/owner.txt", "kim now")
        t = self.run_("places_now", game="tiny")["text"]
        self.assertIn("Tiny (100009): “kim” playtesting", t)
        self.assertIn("playtest-lock.sh", self.lock(place="Tiny", who="me")["text"])
        os.utime(self.root / "tiny/.locks/playtest", (time.time() - 200,) * 2)
        self.assertNotIn("kim", self.run_("places_now", game="tiny")["text"])

    def test_nothing_known(self):
        f = self.over / "data/link/places-known.json"
        f.unlink()
        self.assertEqual(S.place_of(self.app, "Lobby", "second-game")[1]["id"], 300002)  # as Checkpoint's list says
        self.rpg(main="farm-1")
        self.assertIn("“main” (place not known here): “farm-1” writing", self.run_("places_now", game="my-game")["text"])
        put(f, {"right": [], "also": {"300002": "x"}, "own": {"my-game": {"main": "200001"}}})
        self.assertEqual(S.known(), {"right": {}, "also": {}, "own": {"my-game": {}}})
        put(f, "{")
        self.no("places_now", "places-known.json is damaged", game="my-game")

    def test_rpg_mine(self):
        self.rpg(main="farm-1")
        self.assertTrue(self.lock(place="town", who="farm-1")["data"]["got"])
        self.assertFalse(self.lock(place="town", who="x")["data"]["got"])
        self.rpg(combat="other")
        self.assertFalse(self.lock(place="Arena Lab", who="other (part 2)")["data"]["got"])  # the same first word is not the same holder
        self.assertTrue(self.lock(place="Arena Lab", who="me", own_lock_is_mine=True)["data"]["got"])

    def test_a_games_own_lines(self):
        now = lambda ago=0: time.strftime("%Y-%m-%d %H:%M", time.localtime(time.time() - ago))  # noqa: E731
        put(self.root / "town/tools/.gameplace.lock/owner", "\n".join([
            f"ann, Lobby only, WRITING; {now(900)}", f"ann, Lobby only, FREE (saved 11); {now(600)}",
            f"maps (local_ session, light), map 1 only, WRITING (part 2; part 1 saved 7); {now(300)}",
            f"look, map 1 only, FREE (read only); {now(60)}",  # somebody else's FREE doesn't free it
            f"edge (local, 'both' walls), Harbor only, WRITING; {now(9 * 3600)}", ""]))
        t = self.run_("places_now")["text"]
        self.assertIn("Map 1 (Battle) (300002): “maps (local_ session, light)” writing", t)
        self.assertNotIn("“ann", t)
        self.assertIn("may be left over", t)
        self.assertFalse(self.lock(place="map 1", who="me")["data"]["got"])
        self.assertFalse(self.lock(place="map 1", who="maps", mode="read")["data"]["got"])  # not letter for letter the name in that line
        self.assertTrue(self.lock(place="map 1", who="maps", mode="read", own_lock_is_mine=True)["data"]["got"])
        r = self.lock(place="Harbor", who="me")
        self.assertTrue(r["data"]["got"])
        self.assertIn("Careful", r["text"])
        self.assertIn("also write your line into", r["text"])
        self.assertEqual(sorted(k for k in self.tree() if k not in self.before), [str(Path("town/tools/.gameplace.lock/owner"))])

    def test_a_lock_that_cannot_be_read_is_not_free(self):
        self.rpg(main="farm-1")
        f = self.root / "rpg/.locks/studio-main/owner.txt"
        with held(f):
            self.no("place_lock", "owner.txt can't be read right now", place="town", who="me", mode="write", **{"for": "x"})
            t = self.run_("places_now")
            self.assertIn("- not known: ", t["text"])
            self.assertIn("owner.txt can't be read right now", t["text"])
            with mock.patch.object(T, "measure", lambda: mem(40, 60)):
                self.assertIn("not known, the game's own lock", self.run_("place_open_help", place="town")["text"])
            r = self.run_("before_publish", game="my-game")
            self.assertFalse(r["data"]["ready"])
            self.assertIn("the game's own lock: ", r["text"])

    def test_one_unreadable_lock_hides_no_other(self):
        self.rpg(main="farm-1", combat="daynight")
        with held(self.root / "rpg/.locks/studio-main/owner.txt"):
            t = self.run_("places_now", game="my-game")
            self.assertIn("owner.txt can't be read right now", t["text"])
            self.assertIn("“daynight” writing", t["text"])
            self.no("place_lock", "owner.txt can't be read right now", place="town", who="me", mode="write", **{"for": "x"})

    def test_a_lock_held_for_a_moment_is_read_again(self):
        self.rpg(main="farm-1")
        with held(self.root / "rpg/.locks/studio-main/owner.txt") as let_go:
            t = threading.Timer(0.15, let_go)
            t.start()
            self.assertIn("“farm-1” writing", self.run_("places_now", game="my-game")["text"])
            t.join()

    def test_no_own_lock(self):
        self.assertIn("no lock of its own", self.run_("places_now", game="tiny")["text"])


def mem(free, commit, *studios):
    return {"ram_free": int(free * GB), "ram": 64 * GB, "commit_free": int(commit * GB), "commit_limit": 120 * GB,
            "studios": [{"pid": 1, "title": t, "ram": GB, "commit": int(c * GB)} for t, c in studios]}


FAKE = textwrap.dedent("""
    import json, sys
    mode = sys.argv[1]
    for l in sys.stdin:
        m = json.loads(l)
        open(sys.argv[2], "a").write(l)
        if "id" not in m: continue
        if m["method"] == "initialize": r = {}
        elif mode == "dumb": continue
        elif m["params"]["name"] == "list_roblox_studios":
            r = {"content": [{"type": "text", "text": json.dumps({"studios": [{"id": "s9", "placeId": 9}, {"id": "s1", "placeId": 100002 if mode != "other" else 3}]})}]}
        else:
            p = m["params"]["arguments"]["endpoint"].split("/")[4]
            if p == "100003": r = {"isError": True, "content": [{"type": "text", "text": "403 not allowed"}]}
            else:
                v = [{"path": f"assets/{p}/versions/{n}", "createTime": "2026-12-29T10:00:00Z", **({"published": True} if n == 7 and mode != "old" else {})} for n in range(12, 5, -1)]
                r = {"content": [{"type": "text", "text": "Status 200\\n" + json.dumps({"status": 200, "body": json.dumps({"assetVersions": v})})}]}
        print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
    """)


class Studio(Base):
    def test_fits(self):
        with mock.patch.object(T, "measure", lambda: mem(2.1, 30, ("Town", 22), ("Harbor", 7))):
            r = self.run_("studios_fit")
            self.assertEqual(r["data"]["fit"], 0)
            self.assertIn("short is free memory", r["text"])
            self.assertIn("Town: 22.0 GB", r["text"])
            self.assertIn("STOP", self.run_("place_open_help", place="100001")["text"])
        with mock.patch.object(T, "measure", lambda: mem(40, 21, ("A", 7))):
            self.assertEqual(self.run_("studios_fit")["data"]["fit"], 2)
            self.assertEqual(self.run_("studios_fit", to="play")["data"]["fit"], 1)
        with mock.patch.object(T, "measure", lambda: mem(40, 60)):
            self.assertIn("No Studio is open", self.run_("studios_fit")["text"])

    def test_measure_for_real(self):
        m = T.measure()  # asks Windows, touches nothing
        self.assertTrue(0 < m["ram_free"] < m["ram"] and m["commit_free"] < m["commit_limit"])

    def fake(self, mode):
        put(self.t / "fake.py", FAKE)
        return mock.patch.multiple(T, command=lambda: [sys.executable, str(self.t / "fake.py"), mode, str(self.t / "asked")], running=lambda: True)

    def test_versions(self):
        with mock.patch.object(T, "running", lambda: False):
            self.no("place_versions", "No versions known", "Studio isn't open", game="tower")
        with self.fake("ok"):
            r = self.run_("place_versions", game="tower")
        self.assertTrue(r["data"]["fresh"])
        self.assertIn("Lobby (100001): newest save 12", r["text"])
        self.assertIn("live 7", r["text"])
        self.assertIn("5 newer than live", r["text"])
        self.assertIn("Backup of Map (100003): not known (Studio said: 403", r["text"])
        asked = [json.loads(x) for x in (self.t / "asked").read_text().splitlines()]
        calls = [x["params"] for x in asked if x["method"] == "tools/call"]
        self.assertEqual({c["name"] for c in calls}, {"list_roblox_studios", "open_cloud_invoke"})  # and these only read
        self.assertTrue(all(c["arguments"]["method"] == "GET" and c["arguments"]["studio_id"] == "s1" for c in calls[1:]))
        with self.fake("old"):
            self.assertIn("live 7", self.run_("place_versions", game="tower")["text"])  # published further back than the list goes
        with self.fake("other"):
            r = self.run_("place_versions", game="tower")
            self.assertFalse(r["data"]["fresh"])
            self.assertIn("no place of Tower Game is open", r["text"])
        self.assertIn("as last read", self.run_("place_versions", game="tower", stored=True)["text"])

    def test_versions_never_hang(self):
        real = T.Mcp
        with self.fake("dumb"), mock.patch.object(T, "Mcp", lambda s, c: real(1, c)):
            t0 = time.monotonic()
            self.no("place_versions", "didn't answer in time", game="tower")
            self.assertLess(time.monotonic() - t0, 8)

    def test_open_help(self):
        self.lock(who="bob")
        with mock.patch.object(T, "measure", lambda: mem(40, 60)):
            r = self.run_("place_open_help", place="100001")
        self.assertIn('`open_place` {"studio_id": "<id>", "place_id": 100001, "universe_id": 5}', r["text"])
        self.assertIn("“bob” holds it", r["text"])
        self.assertIn("placeId:100001+universeId:5", r["data"]["link"])


class Records(Base):
    # every tool here is called through its own schema, as the server does it
    def note(self, **a):
        return self.run_("game_note", **{"game": "tower", "who": "ann", "kind": "order", "text": "Make it blue", "source": "the owner in chat", **a})

    def test_state(self):
        put(self.cp / "data/read.json", {"games": {"tower": {"reading": {"status": {"is": "in progress", "quote": "not published"}, "read": time.time(),
                                                                         "next": {"items": [{"text": "Old step"}]}}}}})
        t = self.run_("game_state", game="TG")["text"]
        self.assertIn("Status: in progress", t)
        self.assertIn("Old step", t)
        n = self.note()["data"]["n"]
        self.assertIn("stands there already", self.note()["text"])
        self.note(kind="saved", text="walls", place="Map One", version=5)
        self.note(kind="saved", text="roofs", place="Map One", version=6)
        self.note(kind="waits", text="Publish it?")
        self.no("game_note", "needs its place", game="tower", who="a", kind="saved", text="x", source="y", version=3)
        self.no("game_note", "source", game="tower", who="a", kind="saved", text="x")
        self.no("game_note", "password or key", game="tower", who="a", kind="order", source="y", text="the password is hunter22")
        put(self.cp / "data/mine.json", {"games": {"tower": {"status": {"v": "paused", "at": 1}, "next": {"v": "Rest first", "at": 1}}}})
        r = self.run_("game_state", game="tower", detail=True)
        t = r["text"]
        self.assertEqual(r["data"]["status"], "paused")
        self.assertLess(t.index("Rest first"), t.index("Make it blue"))
        self.assertNotIn("Old step", t)
        self.assertIn("Map One 6: roofs", t)
        self.assertLess(t.index("Closed before"), t.index("Map One 5: walls"))
        self.assertIn("which stays first: Rest first", self.note(kind="next", text="Go on")["text"])
        self.assertIn("Closed", self.run_("game_note", game="tower", who="bob", done=n, text="it is blue")["text"])
        self.no("game_note", "closed already", game="tower", who="bob", done=n)
        self.assertNotIn("Make it blue", self.run_("game_state", game="tower")["text"])
        self.assertEqual({k for k in self.tree() if k not in self.before}, {str(Path("checkpoint/data/read.json")), str(Path("checkpoint/data/mine.json"))})

    def test_a_reading_older_than_the_notes(self):
        """Which notes changed after Checkpoint read them, and that a PAUSED.md is there; the list says when a game's notes last changed."""
        from link import small
        t0 = time.time()
        for name, words_, at in (("CLAUDE.md", "# Tower", t0 - 9 * 86400), ("HANDOFF-walls.md", "# Walls", t0 - 3600), ("PAUSED.md", "# TOWER IS PAUSED (the owner)\n\nStart nothing.", t0 - 60)):
            put(self.root / "tower" / name, words_)
            os.utime(self.root / "tower" / name, (at, at))
        put(self.cp / "data/read.json", {"games": {"tower": {"reading": {"status": {"is": "in progress"}, "read": t0 - 6 * 86400}}}})
        r = self.run_("game_state", game="tower")
        self.assertRegex(r["text"], r"2 notes changed after that: tower/PAUSED\.md \(20.*\), tower/HANDOFF-walls\.md \(")
        self.assertIn("There is a tower/PAUSED.md", r["text"])
        self.assertIn("“TOWER IS PAUSED (the owner)”", r["text"])
        self.assertEqual(r["data"]["paused_file"], "tower/PAUSED.md")
        self.assertEqual(r["data"]["changed_since"], ["tower/PAUSED.md", "tower/HANDOFF-walls.md"])
        small_ = {t.name: t for t in small.CHECKPOINT}
        t = small_["game"].fn(self.app, {"game": "tower"}, threading.Event())
        self.assertIn("2 notes changed after that", t)
        self.assertIn("There is a tower/PAUSED.md", t)
        r = small_["games"].fn(self.app, {}, threading.Event())
        self.assertRegex(r["text"], r"- tower: Tower Game, in progress.*Notes last changed 20\S+ \S+ [AP]M \(tower/PAUSED\.md\).*PAUSED\.md")
        row = {x["id"]: x for x in r["data"]["games"]}
        self.assertEqual((row["tower"]["status"], row["tower"]["paused_file"], row["tower"]["last_note"]), ("in progress", "tower/PAUSED.md", "tower/PAUSED.md"))
        self.assertEqual((row["tiny"]["last_note"], row["tiny"]["notes_changed"]), ("", ""))
        os.utime(self.root / "tower/HANDOFF-walls.md", (t0 - 8 * 86400,) * 2)
        (self.root / "tower/PAUSED.md").unlink()
        r = self.run_("game_state", game="tower")
        self.assertIn("None of its notes changed after that", r["text"])
        self.assertNotIn("PAUSED", r["text"])

    def test_figures(self):
        db = sqlite3.connect(self.t / "a.db")
        db.executescript("create table games(game, universe_id); create table daily(game, date, metric, dim, value); insert into games values('t','5');"
                         "insert into daily values('t','2026-11-27','playing','',12); insert into daily values('t','2026-11-26','playing','',99);")
        db.commit()
        db.close()
        self.assertIn("stored 2026-11-27, not live: 12 players online", self.run_("game_state", game="tower")["text"])
        (self.t / "a.db").write_bytes(b"no database" * 200)
        self.assertIn("the stored numbers can't be read", self.run_("game_state", game="tower")["text"])

    def test_playtests(self):
        pic = self.root / "work/a.png"
        pic.write_bytes(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR" + (10).to_bytes(4, "big") * 2 + b"\0" * 9)
        a = dict(game="tower", place="Map One", test="walk", result="works", who="ann")
        r = self.run_("playtest_note", version=5, numbers="60 fps", pictures=[str(pic)], **a)
        kept = Path(r["data"]["pictures"][0])
        self.assertEqual(kept.read_bytes(), pic.read_bytes())
        self.assertIn(self.over / "data/link/games/pictures/tower", kept.parents)
        self.no("playtest_note", "outside", pictures=[str(self.t / "a.png")], **a)
        put(self.root / "work/b.png", "text")
        self.no("playtest_note", "no picture", pictures=["b.png"], **a)
        self.assertIn("No version given", self.run_("playtest_note", **a)["text"])
        self.assertEqual(len(self.run_("playtests", game="tower")["data"]["tests"]), 2)
        self.assertEqual(len(self.run_("playtests", game="tower", version=5, find="FPS")["data"]["tests"]), 1)

    def test_faults(self):
        f = lambda **a: self.run_("fault_note", **{"game": "tower", "who": "ann", "kind": "player", "text": "stuck", "source": "Discord", **a})  # noqa: E731
        self.assertIn("nobody has noted", self.run_("faults", game="tower")["text"])
        f(weight="small")
        n = f(kind="fault", text="door gone", weight="blocks", place="Lobby")["data"]["n"]
        self.assertIn("counted once more", f(weight="small")["text"])
        r = self.run_("faults", game="tower")
        self.assertEqual([x["text"] for x in r["data"]["faults"]], ["door gone", "stuck"])
        self.assertIn("(2 times)", r["text"])
        self.run_("fault_note", game="tower", who="ann", done=n, text="fixed in 9")
        self.assertEqual(len(self.run_("faults", game="tower")["data"]["faults"]), 1)
        self.assertIn("open again", self.run_("fault_note", game="tower", who="ann", again=n)["text"])

    def test_assets(self):
        a = dict(game="tower", kind="product", id="1234567890", source="Creator page", who="ann")
        self.no("asset_note", "name", **a)
        self.run_("asset_note", name="Gem Pack", price=9, status="on sale", **a)
        self.run_("asset_note", price=19, **a)
        t = self.run_("assets_known", game="tower", find="gem")["text"]
        self.assertIn("Gem Pack, 19 Robux, on sale, before: price 9", t)

    def test_before_publish(self):
        states = lambda r: {x["point"].split(" (")[0]: x["state"] for x in r["data"]["points"]}  # noqa: E731
        r = self.run_("before_publish", game="tower")
        self.assertFalse(r["data"]["ready"])
        self.assertEqual(states(r), {"Newest saves known": "not known", "Newest saves are the ones sessions meant": "not known", "Nobody writes or plays there": "ok",
                                     "Newest saves played": "not known", "Open faults": "not known", "Waits for the owner": "ok"})
        self.assertIn("Left out as spare: Backup of Map", r["text"])
        put(self.over / "data/link/versions/tower.json", {"places": {k: {"newest": 12, "newest_at": "", "live": 7, "live_at": "", "read": time.time()} for k in ("100001", "100002")}})
        for p in ("Lobby", "Map One"):
            self.note(kind="saved", text="x", place=p, version=12)
            self.run_("playtest_note", game="tower", place=p, version=12, test="walk", result="works", who="a")
        n = self.run_("fault_note", game="tower", who="ann", kind="fault", text="stuck", source="me")["data"]["n"]
        self.run_("fault_note", game="tower", who="ann", done=n)
        r = self.run_("before_publish", game="tower")
        self.assertTrue(r["data"]["ready"], r["text"])
        self.lock()
        self.run_("playtest_note", game="tower", place="Lobby", version=12, test="shop", result="broken", who="a")
        self.note(kind="saved", text="y", place="Map One", version=11)
        r = self.run_("before_publish", game="tower")
        s = states(r)
        self.assertEqual([s["Nobody writes or plays there"], s["Newest saves played"], s["Newest saves are the ones sessions meant"]], ["open"] * 3)
        self.assertIn("somebody saved after it", r["text"])
        self.assertIn("owner's own step", r["text"])

    def test_full_list(self):
        g = S.game_of(self.app, "tower")
        with mock.patch.object(G, "MANY", 5):
            for n in range(5):
                self.note(text=f"order {n}")
            self.no("game_note", "Close some first", game="tower", who="a", kind="order", text="one more", source="x")
            self.run_("game_note", game="tower", who="a", done=1)
            self.note(text="one more")
        self.assertEqual(len(G.book(g)["notes"]), 5)
        self.assertIn("order 0", (self.over / "data/link/games/tower.older.jsonl").read_text())

    def test_marks(self):
        for t in marquee.TOOLS:  # what writes says so
            self.assertEqual(t.changes, t.name.endswith("_note") or t.name in ("place_lock", "place_refresh", "place_release", "copy_keep", "same_rule", "view_camera", "view_shoot", "view_take", "match_start", "match_result"), t.name)


class Through(unittest.TestCase):
    """The same tools as a session and a script reach them: the server and the command line of a throwaway Overarch."""

    def test_both_ways(self):
        import bench
        w = bench.World()
        self.addCleanup(w.clean)
        d = w.app("marquee", "Checkpoint")
        put(d / "games.json", {**GAMES, "root": str(w.root), "figures": ""})
        c = w.client()
        try:
            c.hello()
            bad, said = c.tool("change_app", app="marquee", tool="place_lock", arguments={"place": "100001", "who": "ann", "mode": "write", "for": "walls"})
            self.assertFalse(bad, said)
            self.assertRegex(said, r"Token [0-9a-f]{16}:")  # not taken for a secret on the way out
            bad, said = c.tool("change_app", app="marquee", tool="place_lock", arguments={"place": "100001", "who": "cy", "mode": "play", "for": "walls"})
            self.assertTrue(bad and "“ann” is writing" in said and "Ask again with token" in said, said)
            bad, said = c.tool("read_app", app="marquee", tool="before_publish", arguments={"game": "tower"})
            self.assertTrue(not bad and "OPEN" in said, said)
            cli = lambda *a: subprocess.run([sys.executable, str(w.over / "link/cli.py"), *a], capture_output=True, timeout=60, creationflags=0x08000000)  # noqa: E731
            r = cli("run", "marquee", "place_lock", "--json", json.dumps({"place": "100001", "who": "bob", "mode": "write", "for": "x"}))
            out = json.loads(r.stdout)
            self.assertEqual((r.returncode, out["ok"], out["data"]["queue"]), (1, False, 2), r.stderr)
            self.assertRegex(out["data"]["token"], r"^[0-9a-f]{16}$")
            r = cli("run", "marquee", "places_now", "--json", "{}")
            self.assertEqual(r.returncode, 0)
            self.assertIn("ann", json.loads(r.stdout)["text"])
            r = cli("guide", "marquee")
            self.assertIn("place_refresh", json.loads(r.stdout)["text"])
        finally:
            c.end()
            for f in (c.p.stdout, c.p.stderr):
                f.close()


if __name__ == "__main__":
    unittest.main()
