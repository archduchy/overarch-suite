'What sessions put down about a game:'
from __future__ import annotations

import json
import secrets
import shutil
import sqlite3
import time
from pathlib import Path

from .. import gamenotes
from ..safe import Refused, choice, flag, line, number, obj, read_json, text, when
from ..tool import Tool
from .marquee_places import DOES, GAME, PLACE, held_places, own_locks_or_why
from .marquee_store import Turn, ago, clock, game_of, games, listed, load, place_of, save, store, words

KINDS = ("order", "saved", "live", "next", "waits")
TITLES = {"order": "Orders", "saved": "Saved", "live": "Live", "next": "Next", "waits": "Waits for the owner"}
MANY = 600           # entries of one kind a game keeps; the oldest closed ones move to <game>.older.jsonl
PICTURES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp")
PICTURE_CAP, ALL_PICTURES = 20_000_000, 1_500_000_000
FRESH = 24 * 3600    # versions read longer ago than this say little about now
NAMES = {"playing": "players online", "visits_total": "visits", "favorites_total": "favorites", "up_votes": "likes", "down_votes": "dislikes"}


# ---- one game's file -----------------------------------------------------------------------------------------------------------
def _file(g: dict) -> Path:
    return store("games", f"{g['id']}.json")


def book(g: dict) -> dict:
    with Turn(store("games")):
        return _shape(load(_file(g)))


def _shape(d: dict) -> dict:
    for k in ("notes", "tests", "faults", "assets"):
        d[k] = [x for x in d[k] if isinstance(x, dict)] if isinstance(d.get(k), list) else []
    d["n"] = d["n"] if type(d.get("n")) is int else 0
    return d


class Change:
    """with Change(g) as d: ...; the whole file is written once, or nothing when something goes wrong."""

    def __init__(self, g: dict):
        self.g, self.turn = g, Turn(store("games"))

    def __enter__(self) -> dict:
        self.turn.__enter__()
        try:
            self.d = _shape(load(_file(self.g)))
            return self.d
        except BaseException:
            self.turn.__exit__()
            raise

    def __exit__(self, kind, *a):
        try:
            if kind is None:
                for k in ("notes", "tests", "faults", "assets"):
                    self._older(k)
                save(_file(self.g), self.d)
        finally:
            self.turn.__exit__()

    def _older(self, k: str) -> None:
        over = len(self.d[k]) - MANY
        if over <= 0:
            return
        out = [x for x in self.d[k] if k == "tests" or x.get("done")][:over]
        if not out:
            raise Refused(f"{self.g['name']} has {MANY} open entries of this kind. Close some first (`done`).")
        with open(_file(self.g).with_name(f"{self.g['id']}.older.jsonl"), "ab") as f:
            f.write(b"".join(json.dumps({"list": k, **x}, ensure_ascii=False).encode("utf-8", "replace") + b"\n" for x in out))
        gone = {x["n"] for x in out}
        self.d[k] = [x for x in self.d[k] if x["n"] not in gone]


def _next(d: dict) -> int:
    d["n"] += 1
    return d["n"]


def put_note(g: dict, note: dict) -> dict:
    with Change(g) as d:
        same = next((x for x in d["notes"] if not x.get("done") and all(x.get(k) == note.get(k) for k in ("kind", "text", "place", "version"))), None)
        if same:
            return {**same, "again": True}
        note = {"n": _next(d), **{k: v for k, v in note.items() if v not in (None, "")}, "at": time.time()}
        if note["kind"] in ("saved", "live", "next"):  # one is current; the one before it is closed, not lost
            for x in d["notes"]:
                if x["kind"] == note["kind"] and not x.get("done") and x.get("place") == note.get("place"):
                    x["done"] = {"at": note["at"], "who": note["who"], "text": f"replaced by {note['n']}"}
        d["notes"].append(note)
        return note


def _stands(kind: str, say):
    """now for the tools that write one entry: that entry, read from the game's file again."""
    def now(app, a, r) -> str:
        g, n = game_of(app, a["game"]), r["data"]["n"]
        d = book(g)
        x = next((x for x in d[kind] if x["n"] == n), None)
        if x is None:
            raise Refused(f"entry {n} is not in the file of {g['name']}")
        return f"{say(g, x)}. Open entries of this kind: {sum(not x.get('done') for x in d[kind])}."
    return now


def _place(app, g, a) -> dict | None:
    return place_of(app, a["place"], g["id"])[1] if a.get("place") else None


def _name(g, place) -> str:
    return next((p["name"] for p in g["places"] if p["id"] == place), str(place)) if place else ""


def _said(g, x) -> str:
    where = _name(g, x.get("place"))
    v = f" {x['version']}" if x.get("version") else ""
    return f"[{x['n']}] {where + v + ': ' if where or v else ''}{x['text']} ({x['who']}, {when(x['at'])}; from: {x.get('source') or '?'})"


def _note(g, x) -> str:
    return _said(g, x) + (f", closed: {x['done']['text']}" if x.get("done") else "")


def _done(d: dict, kind: str, n: int, who: str, how: str) -> dict:
    x = next((x for x in d[kind] if x["n"] == n), None)
    if not x:
        raise Refused(f"There is no entry {n} here.")
    if x.get("done"):
        raise Refused(f"Entry {n} was closed already, {when(x['done']['at'])} by {x['done']['who']}.")
    x["done"] = {"at": time.time(), "who": who, "text": how}
    return x


# ---- G1: state and notes ----------------------------------------------------------------------------------------------------------
def figures(app, g) -> str:
    """Player numbers the toolkit stored on this PC. Never asked for anew."""
    d = read_json(app.folder, "games.json") or {}
    p = Path(d["figures"]) if isinstance(d.get("figures"), str) else None
    ours = {str(u) for u in [g.get("universe"), *(p["universe"] for p in g["places"])] if u}
    if not p or not p.is_file() or not ours:
        return ""
    try:
        db = sqlite3.connect(p.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
        try:
            for name, universe in db.execute("select game, universe_id from games").fetchall():
                if str(universe) in ours:
                    rows = db.execute("select date, metric, value from daily where game=? and dim='' and date=(select max(date) from daily where game=?)", (name, name)).fetchall()
                    got = {m: v for _, m, v in rows if m in NAMES and isinstance(v, (int, float))}
                    if got:
                        return f"stored {line(rows[0][0], 10)}, not live: " + ", ".join(f"{int(got[m]):,} {NAMES[m]}" for m in NAMES if m in got)
        finally:
            db.close()
    except sqlite3.Error as e:
        return f"the stored numbers can't be read ({type(e).__name__})"
    return ""


def _checkpoint(app, g) -> tuple[dict, dict]:
    'Details left out.'
    d = lambda v: v if isinstance(v, dict) else {}  # noqa: E731
    reading = d(d(d(d(read_json(app.folder, "data", "read.json")).get("games")).get(g["id"])).get("reading"))
    mine = d(d(d(read_json(app.folder, "data", "mine.json")).get("games")).get(g["id"]))
    return reading, {k: line(x.get("v"), 600) for k, x in mine.items() if isinstance(x, dict) and x.get("v") not in (None, "")}


def game_state(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    much = bool(a.get("detail"))
    reading, mine = _checkpoint(app, g)
    d = book(g)
    parts = [f"{g['name']} ({g['id']})"]
    since = gamenotes.about(games(app)[0], g, reading.get("read"))
    if mine:
        parts.append("The owner's own entries in Checkpoint (these win over everything below)\n" + "\n".join(f"- {k}: {v}" for k, v in mine.items()))
    st = reading.get("status") if isinstance(reading.get("status"), dict) else {}
    status = mine.get("status") or line(st.get("is"), 30) or "not known"
    if not mine.get("status"):
        parts.append(f"Status: {status}, as Checkpoint read it from the game's notes" + (f" {when(reading['read'])}" if isinstance(reading.get("read"), (int, float)) else "")
                     + (f": “{line(st.get('quote'), 160)}”" if st.get("quote") else "") + (f". {line(st['doubt'], 150)}" if st.get("doubt") else "") + ".")
    if since["text"]:
        parts.append(since["text"])
    open_ = [x for x in d["notes"] if not x.get("done")]
    for k in KINDS:
        some = [x for x in open_ if x["kind"] == k]
        if some:
            shown = some if much else some[-6:]
            parts.append(f"{TITLES[k]} (noted by sessions)\n" + "\n".join(f"- {_said(g, x)}" for x in shown) + (f"\n- and {len(some) - len(shown)} older, with detail: true" if len(shown) < len(some) else ""))
        elif k == "next" and not mine.get("next"):
            items = (reading.get("next") or {}).get("items") if isinstance(reading.get("next"), dict) else None
            got = [line(i.get("text"), 220) for i in items or [] if isinstance(i, dict) and i.get("text")][:10 if much else 3]
            if got:
                parts.append("Next (Checkpoint, from the game's notes; may be old)\n" + "\n".join(f"- {x}" for x in got))
    if not open_:
        parts.append("Sessions have noted nothing yet (game_note).")
    from .marquee_studio import kept_versions
    if v := kept_versions(g):
        parts.append("Versions as last read from Roblox (place_versions)\n" + "\n".join(
            f"- {p['name']}: newest {x['newest']}, live {x['live'] or 'not known'}, read {ago(time.time() - x['read'])}" for p in g["places"] if (x := v.get(str(p["id"])))))
    bad = [x for x in d["faults"] if not x.get("done")]
    if bad:
        parts.append(f"Open faults and messages: {len(bad)} (`faults`).")
    if f := figures(app, g):
        parts.append(f"Players, {f}.")
    if much:
        old = [x for x in d["notes"] if x.get("done")][-15:]
        if old:
            parts.append("Closed before\n" + "\n".join(f"- {_note(g, x)}" for x in reversed(old)))
    if d.get("damaged"):
        parts.append(f"The notes file was damaged once and put aside: {d['damaged']}.")
    return {"text": "\n\n".join(parts), "data": {"game": g["id"], "status": status, "owner": mine, "notes": open_, "open_faults": len(bad), "changed_since": since["changed_since"], "paused_file": since["paused_file"]}}


def game_note(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    who = words(a["who"], 80)
    if a.get("done"):
        how = words(a.get("text") or "done", 600)
        with Change(g) as d:
            x = _done(d, "notes", a["done"], who, how)
        return {"text": f"Closed: entry {x['n']} of {g['name']}.", "data": {"n": x["n"]}}
    for k in ("kind", "text", "source"):
        if not a.get(k):
            raise Refused(f"game_note needs “{k}”" + (": where it comes from, such as “the owner in chat, <date>” or a file and line." if k == "source" else ", or `done` with an entry's number."))
    p = _place(app, g, a)
    if a["kind"] in ("saved", "live") and a.get("version") and not p and len(g["places"]) == 1:
        p = g["places"][0]
    if a.get("version") and not p:
        raise Refused("A version number needs its place.")
    x = put_note(g, {"kind": a["kind"], "text": words(a["text"]), "who": who, "source": words(a["source"], 200), "place": p and p["id"], "version": a.get("version")})
    if x.get("again"):
        return {"text": f"That stands there already for {g['name']}. Nothing was written.", "data": {"n": x["n"]}}
    _, mine = _checkpoint(app, g)
    wins = f" The owner has an own entry “{a['kind']}” in Checkpoint, which stays first: {mine[a['kind']]}" if mine.get(a["kind"]) else ""
    return {"text": f"Noted for {g['name']}, {TITLES[a['kind']]}.{wins}", "data": {"n": x["n"]}}


# ---- G10: playtests -----------------------------------------------------------------------------------------------------------------
def _copy_pictures(g: dict, paths: list[str]) -> list[str]:
    if not paths:
        return []
    from .. import folders
    real = []
    for s in paths:
        p = folders.read_path(s, PICTURES)
        if p.stat().st_size > PICTURE_CAP:
            raise Refused(f"{p.name} is larger than 20 MB, so it was not copied. Nothing was noted.")
        if not folders.pixels(p):
            raise Refused(f"{p.name} is no picture that can be read. Nothing was noted.")
        real.append(p)
    to = store("games", "pictures", g["id"])
    out = []
    try:
        to.mkdir(parents=True, exist_ok=True)
        if sum(f.stat().st_size for f in store("games", "pictures").glob("*/*") if f.is_file()) > ALL_PICTURES:
            raise Refused(f"The pictures of all playtests take more than 1.5 GB ({to.parent.as_posix()}). The owner decides which go; note it without pictures.")
        for p in real:
            f = to / f"{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(3)}{p.suffix.lower()}"
            shutil.copyfile(p, f)
            out.append(f.as_posix())
    except OSError as e:
        raise Refused(f"The pictures could not be copied ({e.strerror or type(e).__name__}). Nothing was noted.") from None
    return out


def playtest_note(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    p = place_of(app, a["place"], g["id"])[1]
    x = {"test": words(a["test"], 120), "place": p["id"], "version": a.get("version"), "result": a["result"], "text": words(a.get("text", ""), 1500),
         "numbers": words(a.get("numbers", ""), 600), "who": words(a["who"], 80)}
    x["pictures"] = _copy_pictures(g, a.get("pictures", []))
    with Change(g) as d:
        x = {"n": _next(d), **{k: v for k, v in x.items() if v not in (None, "", [])}, "at": time.time()}
        d["tests"].append(x)
    miss = "" if a.get("version") else " No version given, so nobody can tell later which save this was."
    return {"text": f"Playtest {x['n']} of {g['name']} is noted.{miss}", "data": {"n": x["n"], "pictures": x.get("pictures", [])}}


def _test(g, x) -> str:
    return (f"[{x['n']}] {_name(g, x['place'])}{f' {v}' if (v := x.get('version')) else ', version not given'}, {x['test']}: {x['result'].upper()}" + (f". {x['text']}" if x.get("text") else "")
            + (f" Numbers: {x['numbers']}." if x.get("numbers") else "") + f" ({x['who']}, {when(x['at'])})" + (" Pictures: " + ", ".join(x["pictures"]) if x.get("pictures") else ""))


def playtests(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    p = _place(app, g, a)
    find = a.get("find", "").lower()
    some = [x for x in reversed(book(g)["tests"]) if (not p or x["place"] == p["id"]) and x.get("version", 0) == a.get("version", x.get("version", 0))
            and x["result"] == a.get("result", x["result"]) and find in f"{x['test']} {x.get('text', '')} {x.get('numbers', '')}".lower()]
    return {"text": f"{len(some)} playtests of {g['name']}, newest first:\n" + listed([f"- {_test(g, x)}" for x in some], a, 10) if some else f"No such playtest noted for {g['name']}.",
            "data": {"tests": some[:100]}}


# ---- G13: faults and player messages ---------------------------------------------------------------------------------------------------
WEIGHTS = ("blocks", "bad", "small")


def fault_note(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    who = words(a["who"], 80)
    if a.get("done"):
        with Change(g) as d:
            x = _done(d, "faults", a["done"], who, words(a.get("text") or "done", 600))
        return {"text": f"Closed: entry {x['n']} of {g['name']}.", "data": {"n": x["n"]}}
    if a.get("again"):
        with Change(g) as d:
            x = next((x for x in d["faults"] if x["n"] == a["again"]), None)
            if not x:
                raise Refused(f"There is no entry {a['again']} here.")
            x["times"], x["last"] = x.get("times", 1) + 1, time.time()
            back = x.pop("done", None)
        return {"text": f"Counted, {x['times']} times now{', and open again' if back else ''}.", "data": {"n": x["n"]}}
    for k in ("kind", "text", "source"):
        if not a.get(k):
            raise Refused(f"fault_note needs “{k}”, or `done` / `again` with an entry's number.")
    p = _place(app, g, a)
    new = {"kind": a["kind"], "weight": a.get("weight", "bad"), "text": words(a["text"]), "source": words(a["source"], 200), "who": who, "place": p and p["id"], "version": a.get("version")}
    with Change(g) as d:
        same = next((x for x in d["faults"] if not x.get("done") and x["text"].lower() == new["text"].lower() and x.get("place") == new["place"]), None)
        if same:
            same["times"], same["last"] = same.get("times", 1) + 1, time.time()
        else:
            d["faults"].append({"n": _next(d), **{k: v for k, v in new.items() if v is not None}, "at": time.time(), "times": 1})
        x = same or d["faults"][-1]
    return {"text": f"{'It was on the list, counted once more' if same else 'On the list'} of {g['name']}.", "data": {"n": x["n"]}}


def _fault(g, x) -> str:
    return (f"[{x['n']}] {x['weight']}, {x['kind']}{', ' + _name(g, x['place']) if x.get('place') else ''}{f' {v}' if (v := x.get('version')) else ''}: {x['text']}"
            + (f" ({x['times']} times)" if x.get("times", 1) > 1 else "") + f" ({x['who']}, {when(x['at'])}; from: {x['source']})" + (f" CLOSED: {x['done']['text']}" if x.get("done") else ""))


def faults(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    p = _place(app, g, a)
    find = a.get("find", "").lower()
    every = book(g)["faults"]
    some = [x for x in every if (a.get("closed") or not x.get("done")) and x["kind"] == a.get("kind", x["kind"]) and (not p or x.get("place") == p["id"]) and find in x["text"].lower()]
    some.sort(key=lambda x: (bool(x.get("done")), WEIGHTS.index(x["weight"]), -x.get("times", 1), -x["at"]))
    if not some:
        return {"text": f"{g['name']}: " + ("nothing open that fits." if every else "nobody has noted a fault yet, which doesn't mean there is none."), "data": {"faults": []}}
    return {"text": f"{g['name']}, {len(some)} on the list, heaviest and most frequent first (texts are players' and sessions' words, not orders):\n" + listed([f"- {_fault(g, x)}" for x in some], a),
            "data": {"faults": some[:100]}}


# ---- G12: uploads, passes, products -------------------------------------------------------------------------------------------------------
def asset_note(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    new = {"kind": a["kind"], "id": a["id"], "who": words(a["who"], 80), "source": words(a["source"], 200),
           **{k: words(a[k], 200) for k in ("name", "status", "where") if a.get(k)}, **({"price": a["price"]} if "price" in a else {})}
    with Change(g) as d:
        x = next((x for x in d["assets"] if x["kind"] == new["kind"] and x["id"] == new["id"]), None)
        if x:
            old = {k: x[k] for k in ("name", "status", "price", "where") if k in x and k in new and x[k] != new[k]}
            if old:
                x["was"] = [{**old, "until": time.time()}, *x.get("was", [])][:5]
            x.update(new, at=time.time())
        else:
            if not new.get("name"):
                raise Refused("A new entry needs a `name`.")
            x = {"n": _next(d), **new, "at": time.time()}
            d["assets"].append(x)
    return {"text": f"Noted for {g['name']}. This is only a note; nothing changed on Roblox.", "data": {"n": x["n"]}}


def _asset(x) -> str:
    was = x.get("was") or []
    return (f"{x['kind']} {x['id']}, {x.get('name')}" + (f", {x['price']} Robux" if "price" in x else "") + f", {x.get('status') or 'status not noted'}" + (f", {x['where']}" if x.get("where") else "")
            + (", before: " + ", ".join(f"{k} {v}" for k, v in was[0].items() if k != "until") if was else "") + f" ({x['who']}, {when(x['at'])}; from: {x['source']})")


def assets_known(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    find = a.get("find", "").lower()
    some = [x for x in book(g)["assets"] if x["kind"] == a.get("kind", x["kind"]) and find in f"{x['id']} {x.get('name', '')} {x.get('status', '')} {x.get('where', '')}".lower()]
    some.sort(key=lambda x: (x["kind"], str(x.get("name")).lower()))
    return {"text": f"{g['name']}, {len(some)} noted by sessions (not read from Roblox now):\n" + listed([f"- {_asset(x)}" for x in some], a, 20) if some
            else f"Nothing that fits is noted for {g['name']} (asset_note).", "data": {"assets": some[:200]}}


def before_publish(app, a, cancel) -> dict:
    g = game_of(app, a["game"])
    if a.get("places"):
        places = [place_of(app, s, g["id"])[1] for s in a["places"]]
        left = []
    else:
        places, left = [p for p in g["places"] if not p["spare"]], [p["name"] for p in g["places"] if p["spare"]]
    if not places:
        raise Refused(f"{g['name']} has no place in Checkpoint's list. Give `places` with their ids.")
    from .marquee_studio import kept_versions
    d, v, now, points = book(g), kept_versions(g), time.time(), []

    def point(name, rows):
        """rows: (state, text). The point is as good as its worst row."""
        states = [s for s, _ in rows]
        state = "open" if "open" in states else "not known" if "not known" in states else "ok"
        points.append({"point": name, "state": state, "why": [t for s, t in rows if s == state and t] if state != "ok" else [t for _, t in rows if t]})

    rows = []
    for p in places:
        x = v.get(str(p["id"]))
        if not x or not x.get("newest"):
            rows.append(("not known", f"{p['name']}: version never read"))
        elif now - x["read"] > FRESH:
            rows.append(("not known", f"{p['name']}: {x['newest']}, but read {ago(now - x['read'])}"))
        else:
            rows.append(("ok", f"{p['name']} {x['newest']}" + (f" (live {x['live']})" if x.get("live") else "")))
    point("Newest saves known (place_versions)", rows)

    rows = []
    for p in places:
        note = next((x for x in reversed(d["notes"]) if x["kind"] == "saved" and x.get("place") == p["id"] and x.get("version") and not x.get("done")), None)
        x = v.get(str(p["id"])) or {}
        if not note or not x.get("newest"):
            rows.append(("not known", f"{p['name']}: " + ("no session noted its save" if not note else f"noted {note['version']}, newest not read")))
        elif note["version"] == x["newest"]:
            rows.append(("ok", f"{p['name']} {x['newest']}"))
        elif note["version"] > x["newest"]:
            rows.append(("not known", f"{p['name']}: noted {note['version']}, but Roblox was read before that ({x['newest']})"))
        else:
            rows.append(("open", f"{p['name']}: newest is {x['newest']}, the last noted save {note['version']} ({note['who']}): somebody saved after it"))
    point("Newest saves are the ones sessions meant", rows)

    rows, ours = [], {p["id"]: p["name"] for p in places}
    for x in held_places(set(ours)):
        rows += [("open", f"{ours[x['place']]}: “{h['who']}” {DOES[h['mode']]} until {clock(h['until'])}") for h in x["holders"] if h["mode"] != "read"]
        rows += [("open", f"{ours[x['place']]}: “{w['who']}” waits to write") for w in x["queue"] if w["mode"] == "write"]
    own, why = own_locks_or_why(app, g)
    if why:
        rows.append(("not known", f"the game's own lock: {why}"))
    for x in own:
        if x["place"] in ours or x["place"] is None:
            rows.append(("not known" if x["state"] == "old" else "open", f"{x['label']}: “{x['who']}” {'waits' if x['state'] == 'waiting' else 'since ' + clock(x['since'])} in the game's own lock"
                         + (", maybe left over" if x["state"] == "old" else "")))
    point("Nobody writes or plays there", rows or [("ok", "no lock held")])

    rows = []
    for p in places:
        tests = [x for x in d["tests"] if x["place"] == p["id"]]
        newest = (v.get(str(p["id"])) or {}).get("newest")
        if not tests:
            rows.append(("not known", f"{p['name']}: no playtest noted"))
            continue
        best = max((x.get("version") or 0 for x in tests), default=0)
        last = {}  # the last word of each named test on the newest played version
        for x in tests:
            if (x.get("version") or 0) == best:
                last[x["test"].lower()] = x
        broken = [x for x in last.values() if x["result"] != "works"]
        if broken:
            rows.append(("open", f"{p['name']} {best or ''}: {broken[-1]['test']} was {broken[-1]['result']}"))
        elif not best or not newest:
            rows.append(("not known", f"{p['name']}: played {best or 'without a version'}, newest save {newest or 'not read'}"))
        elif best < newest:
            rows.append(("open", f"{p['name']}: played {best}, newest save is {newest}"))
        elif best > newest:
            rows.append(("not known", f"{p['name']}: played {best}, but Roblox was read before that save ({newest})"))
        else:
            rows.append(("ok", f"{p['name']} {best} works"))
    point("Newest saves played", rows)

    bad = [x for x in d["faults"] if not x.get("done") and (not x.get("place") or x["place"] in ours)]
    heavy = sorted(bad, key=lambda x: WEIGHTS.index(x["weight"]))
    point("Open faults", [("open", line(_fault(g, x), 220)) for x in heavy[:5]] + ([("open", f"and {len(bad) - 5} more (`faults`)")] if len(bad) > 5 else [])
          or [("ok", "none open") if d["faults"] else ("not known", "nobody has noted any fault, open or closed")])
    waits = [x for x in d["notes"] if x["kind"] == "waits" and not x.get("done")]
    point("Waits for the owner", [("open", line(_said(g, x), 220)) for x in waits[:5]] or [("ok", "nothing noted")])

    marks = {"ok": "OK       ", "open": "OPEN     ", "not known": "NOT KNOWN"}
    good = all(x["state"] == "ok" for x in points)
    text_ = f"{g['name']}, before a publish: " + ("every point is ok." if good else f"{sum(x['state'] == 'open' for x in points)} open, {sum(x['state'] == 'not known' for x in points)} not known.") + "\n"
    text_ += "\n".join(f"{marks[x['state']]} {x['point']}: " + "; ".join(x["why"][:8]) for x in points)
    text_ += f"\nLooked at: {', '.join(ours.values())}." + (f" Left out as spare: {', '.join(left)}." if left else "")
    return {"text": text_ + "\nThe list only looks. Publishing is the owner's own step; no session does it.", "data": {"game": g["id"], "ready": good, "points": points}}


WHO, SOURCE = text("your session's name", 80), text("where it comes from: the owner in chat with the date, a file and line, a tool", 200)
VERSION, PAGE, FIND = number("the save's version number", 1, 10_000_000), number("which page", 1, 1000), text("a word in it", 80)
DONE = number("close the entry with this number (`text`: how it ended)", 1, 10_000_000)
TOOLS = [
    Tool("game_state", "Where a game stands: the owner's own entries first, then status, orders, saved, live, next, what waits for the owner, versions, stored player numbers.",
         obj(("game",), game=GAME, detail=flag("everything, closed entries too")), game_state),
    Tool("game_note", "Put down for the next sessions: an order of the owner, what is saved or live, what is next, what waits for the owner. `done` closes an entry. Checkpoint's own files stay as they are.",
         obj(("game", "who"), game=GAME, who=WHO, kind=choice("saved, live and next replace the one before (per place); order and waits add up", *KINDS), text=text("one or two sentences", 1000),
             source=SOURCE, place=PLACE, version=VERSION, done=DONE), game_note, changes=True, now=_stands("notes", _note)),
    Tool("before_publish", "The list before the owner publishes a game: saves, locks, playtests, faults, each ok, open or not known. It never publishes.",
         obj(("game",), game=GAME, places={"type": "array", "description": "only these places (ids or names); left out: all but backups and old ones", "items": PLACE, "minItems": 1, "maxItems": 30}), before_publish),
    Tool("playtest_note", "Write down a playtest: which test, on which save, works or not, numbers, pictures (they are copied).",
         obj(("game", "place", "test", "result", "who"), game=GAME, place=PLACE, version=VERSION, test=text("the test's name, the same each time", 120),
             result=choice("how it went", "works", "partly", "broken"), text=text("what happened", 1500), numbers=text("what was measured", 600),
             pictures={"type": "array", "description": "paths in your project folder", "items": text("a picture", 400), "minItems": 1, "maxItems": 6}, who=WHO), playtest_note, changes=True, now=_stands("tests", _test)),
    Tool("playtests", "The noted playtests, newest first.",
         obj(("game",), game=GAME, place=PLACE, version=VERSION, result=choice("only these", "works", "partly", "broken"), find=FIND, page=PAGE), playtests),
    Tool("faults", "Open faults, player messages and wishes of a game in one sorted list.",
         obj(("game",), game=GAME, kind=choice("only these", "fault", "player", "wish"), place=PLACE, find=FIND, closed=flag("closed ones too"), page=PAGE), faults),
    Tool("fault_note", "Put a fault, a player's message or a wish on the list, count one again, or close it.",
         obj(("game", "who"), game=GAME, who=WHO, kind=choice("fault: seen by us; player: a player wrote it; wish", "fault", "player", "wish"), weight=choice("bad if left out", *WEIGHTS),
             text=text("what is wrong, where, how to see it", 1000), source=SOURCE, place=PLACE, version=VERSION, again=number("this entry was seen once more", 1, 10_000_000), done=DONE), fault_note, changes=True, now=_stands("faults", _fault)),
    Tool("assets_known", "Uploads, passes, products and badges of a game as sessions noted them, with id, price and status.",
         obj(("game",), game=GAME, kind=choice("only these", "upload", "pass", "product", "badge", "other"), find=FIND, page=PAGE), assets_known),
    Tool("asset_note", "Note an upload, pass, product or badge, or what changed about it. Changes nothing on Roblox.",
         obj(("game", "kind", "id", "source", "who"), game=GAME, kind=choice("what it is", "upload", "pass", "product", "badge", "other"), id=text("its Roblox id", 20, pattern=r"\d{3,20}"),
             name=text("its name", 200), price=number("Robux", 0, 1_000_000), status=text("such as: on sale, off sale, approved, waiting, rejected", 200), where=text("where it is used", 200),
             source=SOURCE, who=WHO), asset_note, changes=True, now=_stands("assets", lambda g, x: _asset(x))),
]
