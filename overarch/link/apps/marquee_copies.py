"""Copies of all scripts and settings of a Roblox place, one per save: what changed, search, and the way back. A copy comes from a
saved place file or from pieces a session read out of Studio; no tool here talks to Studio or writes into a game.

Everything is one SQLite file, data/link/copies/copies.db. A text is kept once, packed, however many places and saves have it."""
from __future__ import annotations

import base64
import difflib
import fnmatch
import hashlib
import json
import re
import sqlite3
import time
import zlib
from contextlib import contextmanager
from pathlib import Path

from .. import folders
from ..placekit import luau
from ..placekit.finder import found_in
from ..rbxfile import zstd
from ..safe import FILE_MEMORY, Refused, TooLong, flag, line, many, number, obj, path, python_exe, run, text, when
from ..tool import Tool
from .marquee_places import GAME, PLACE
from .marquee_store import full, listed, place_of, store, words
from .marquee_studio import kept_versions

FILES = (".rbxl", ".rbxlx", ".rbxm", ".rbxmx")
ALL_COPIES = 2_000_000_000
PIECE_CAP, PIECES = 4_000_000, 400
DIFF_CAP = 8_000_000
TEXT_CAP = 4_000_000   # bytes of one script, as in placekit/reader.py
PATTERN_TIME = 40      # seconds
KIT = Path(__file__).resolve().parent.parent / "placekit"
TABLES = """
create table if not exists texts(n integer primary key, sha text unique not null, size integer not null, crc integer not null, adler integer not null, z blob not null);
create index if not exists by_sums on texts(crc, adler, size);
create table if not exists copies(n integer primary key, game text, place integer not null, version integer, label text, source text not null, kind text not null, who text not null,
    made real not null, scripts integer not null, body blob not null);
create index if not exists by_place on copies(place, n);
create table if not exists pending(place integer primary key, stamp text not null, made real not null, body blob not null);
"""


# ---- the store ---------------------------------------------------------------------------------------------------------------
@contextmanager
def db(write=False):
    p = store("copies", "copies.db")
    try:
        if write:
            p.parent.mkdir(parents=True, exist_ok=True)
            if p.is_file() and p.stat().st_size > ALL_COPIES:
                raise Refused(f"The copies take more than 2 GB ({p.as_posix()}). The owner decides which go.")
        elif not p.is_file():
            raise Refused("There is no copy of any place yet. copy_steps says how to make the first one.")
        c = sqlite3.connect(p, timeout=10, isolation_level=None)
    except (OSError, sqlite3.Error) as e:
        raise Refused(f"{p.as_posix()} can't be opened ({e}).") from None
    try:
        if write:
            c.executescript(TABLES)
            c.execute("begin immediate")
        yield c
        if write:
            c.execute("commit")
    except sqlite3.OperationalError as e:
        raise Refused(f"The copies can't be used right now ({e}). Nothing was changed; try again.") from None
    except sqlite3.DatabaseError as e:
        raise Refused(f"{p.as_posix()} is damaged ({e}). Nothing was changed. The owner decides whether it is put aside; the next copy then begins a new one.") from None
    finally:
        c.close()  # what was not committed is undone


def pack(d) -> bytes:
    return zlib.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "surrogatepass"), 9)


def unpack(z: bytes):
    return json.loads(zlib.decompress(z).decode("utf-8", "surrogatepass"))


def put_text(c, raw: bytes, sha=None, z=None) -> None:
    c.execute("insert or ignore into texts(sha, size, crc, adler, z) values(?, ?, ?, ?, ?)",
              (sha or hashlib.sha256(raw).hexdigest(), len(raw), zlib.crc32(raw), zlib.adler32(raw), z or zlib.compress(raw, 9)))


def unzip(z: bytes) -> bytes:
    d = zlib.decompressobj()
    raw = d.decompress(z, TEXT_CAP + 1)
    if len(raw) > TEXT_CAP:
        raise Refused(f"A script text has more than {TEXT_CAP // 1_000_000} MB.")
    return raw


def raw_text(c, sha: str) -> bytes:
    row = c.execute("select z from texts where sha = ?", (sha,)).fetchone()
    if not row:
        raise Refused("The text of a script is missing from the copies, so this can't be answered.")
    return unzip(row[0])


def put_copy(c, g, p, body: dict, kind: str, source: str, a: dict) -> tuple[int, bool]:
    """(number, was it there already)"""
    z = pack(body)
    for r in rows_of(c, p["id"]):
        if r[3] == a.get("version") and unpack(r[10]) == json.loads(json.dumps(body)):
            return r[0], True
        if not a.get("version"):
            break
    n = c.execute("insert into copies(game, place, version, label, source, kind, who, made, scripts, body) values(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                  (g["id"] if g else None, p["id"], a.get("version"), words(a.get("label", ""), 80), source, kind, words(a["who"], 80), time.time(), len(body["scripts"]), z)).lastrowid
    return n, False


class Copy:
    """One copy, unpacked. scripts: {path: (class, enabled, context, sha)}; settings: {path: (class, {name: value})}"""

    def __init__(self, row):
        self.n, self.game, self.place, self.version, self.label, self.source, self.kind, self.who, self.made, _, z = row
        self.body = unpack(z)
        self.scripts = {s[0]: tuple(s[1:5]) for s in self.body["scripts"]}
        self.settings = {s[0]: (s[1], s[2]) for s in self.body["settings"]}
        self.under = self.body.get("under", [])

    @property
    def name(self) -> str:
        v = f"version {self.version}" if self.version else self.label or "no version"
        return f"copy {self.n} ({v}, {when(self.made)})"

    def has(self, way: str) -> bool:
        return not self.under or any(way == u or way.startswith(u + "/") for u in self.under)


def rows_of(c, place: int) -> list:
    """The copies of a place, newest save first: by version, and one without a version stands where it was kept. An old save that
    is kept later (the live one, to compare with) isn't the newest."""
    out, top = [], 0
    for r in c.execute("select * from copies where place = ? order by n", (place,)):
        top = r[3] or top
        out.append((top, r[0], r))
    return [r for _, _, r in sorted(out, key=lambda x: x[:2], reverse=True)]


def live_version(g, p) -> int | None:
    v = kept_versions(g).get(str(p["id"]), {}).get("live") if g else None
    return v if type(v) is int else None


def pick(c, g, p, which: str) -> Copy:
    """which: newest, live, a version number, or #12 for the copy with that number."""
    rows = rows_of(c, p["id"])
    if not rows:
        raise Refused(f"There is no copy of {full(g, p)} yet. copy_steps says how to make one.")
    have = "There are: " + ", ".join(f"#{r[0]}" + (f" (version {r[3]})" if r[3] else "") for r in rows[:15]) + "."
    which = which.strip().lower()
    if which == "newest":
        return Copy(rows[0])
    if which == "live":
        v = live_version(g, p)
        if not v:
            raise Refused(f"Which version of {full(g, p)} is live is not known here. place_versions asks for it, or name a version or copy. {have}")
        hit = next((r for r in rows if r[3] == v), None)
        if not hit:
            raise Refused(f"Version {v} is live, and there is no copy of it. Save that version as a file (Studio, File, Version history) and give it to copy_keep. {have}")
        return Copy(hit)
    m = re.fullmatch(r"(#|v|version )?\s*(\d{1,9})", which)
    if not m:
        raise Refused(f"“{line(which, 40)}” names no copy. Say newest, live, a version number, or #12 for the copy with that number. {have}")
    hit = next((r for r in rows if r[0 if m[1] == "#" else 3] == int(m[2])), None)
    if not hit:
        raise Refused(f"There is no such copy of {full(g, p)}. {have}")
    return Copy(hit)


def stop(cancel) -> None:
    if cancel is not None and cancel.is_set():
        raise Refused("Stopped.")


# ---- comparing ----------------------------------------------------------------------------------------------------------------
def looked(c: Copy, way: str, name: str, mixed: bool) -> bool:
    """Whether this copy can say something about this setting. A copy out of Studio only has what a script can read, a file only what
    is saved; mixed: copies of both kinds are compared."""
    cls, has = c.settings[way]
    if f"{way}.{name}" in c.body.get("unread", []):
        return False
    return name in has or name.startswith("@") or not mixed


def same_settings(a: Copy, b: Copy) -> tuple[list, int]:
    """([(path, class, name, value in a or None, value in b or None)], how many could not be compared)"""
    out, skipped = [], 0
    if not a.settings or not b.settings:
        return [], len(a.settings) + len(b.settings)
    mixed = a.kind != b.kind
    for way in sorted({*a.settings, *b.settings}):
        x, y = a.settings.get(way), b.settings.get(way)
        if not (x and y):
            if "/" in way:
                out.append((way, (x or y)[0], "", "there" if x else None, "there" if y else None))
            continue
        for name in sorted({*x[1], *y[1]}):
            v, w = x[1].get(name), y[1].get(name)
            if v == w:
                continue
            if not (looked(a, way, name, mixed) and looked(b, way, name, mixed)):
                skipped += 1
            else:
                out.append((way, x[0], name, v, w))
    return out, skipped


def compare(a: Copy, b: Copy) -> dict:
    """What b has that a has not, and so on."""
    A = {k: v for k, v in a.scripts.items() if b.has(k)}
    B = {k: v for k, v in b.scripts.items() if a.has(k)}
    gone, new = {k for k in A if k not in B}, {k for k in B if k not in A}
    moved = []
    by = {}
    for k in sorted(gone):
        by.setdefault((A[k][0], A[k][3]), []).append(k)
    for k in sorted(new):
        if from_ := by.get((B[k][0], B[k][3])):
            moved.append((from_.pop(0), k))
    gone -= {x for x, _ in moved}
    new -= {y for _, y in moved}
    both = sorted(k for k in A if k in B)
    sets, skipped = same_settings(a, b)
    return {"new": sorted(new), "gone": sorted(gone), "moved": moved, "changed": [k for k in both if A[k][3] != B[k][3]],
            "switched": [k for k in both if A[k][:3] != B[k][:3]], "settings": sets, "skipped": skipped, "same": sum(A[k] == B[k] for k in both)}


def lines_of(raw: bytes) -> list[str]:
    return raw.decode("utf-8", "replace").replace("\r\n", "\n").split("\n")


def diff(c, a: Copy, b: Copy, way: str) -> tuple[list[str], int, int]:
    """(unified diff, lines that came, lines that went)"""
    old, new = (lines_of(raw_text(c, x.scripts[way][3])) for x in (a, b))
    d = list(difflib.unified_diff(old, new, f"{way} ({a.name})", f"{way} ({b.name})", lineterm=""))
    return d, sum(x.startswith("+") for x in d[2:]), sum(x.startswith("-") for x in d[2:])


def value(v) -> str:
    return "not there" if v is None else "“" + line(v, 60) + "”"


# ---- making a copy ------------------------------------------------------------------------------------------------------------
STEPS = """One dump of {where}, read only. It goes into the store with copy_keep.
1. In the Edit view of that place run {file} with execute_luau. A project with tools/studio_call.py runs it from the file without retyping it:
   python -I -X utf8 tools/studio_call.py luau Edit "{file}" --studio <id> > dump/list-1.txt
2. The answer begins with PLACES1 list {place} 1/N. When N is more than 1, set PIECE at the top to 2, 3 ... and run it again.
3. Each answer goes into its own file in your project folder, as it is. When Claude Code saved an answer by itself because it was long, copy that file there.
4. copy_keep {{"place": "{place}", "who": "...", "pieces": ["dump/list-1.txt", ...], "version": the number of the save}}
   It finds which texts it has already and gives you a second Luau file for the others, or says that the copy is complete.
Scripts in other services than these are not looked at: {services}."""


def copy_steps(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    f = folders.write(a.get("to"), luau.dump(), name=f"dump-list-{p['id']}.luau", endings=(".luau", ".lua", ".txt"))
    return {"text": "A saved place file is the shorter way: copy_keep with `file`.\n" + STEPS.format(where=full(g, p), file=f["path"], place=p["id"], services=", ".join(luau.SERVICES)),
            "data": {"file": f["path"], "piece_size": luau.PIECE_SIZE}}


def _read_file(app, real: Path, cancel) -> tuple[dict, list]:
    """(what the reader said, [(sha, packed text)] of the texts the store has not)"""
    known: list[str] = []
    if store("copies", "copies.db").is_file():
        with db() as c:
            known = [r[0] for r in c.execute("select sha from texts")]
    first, texts = None, []
    while True:
        said = json.loads(run([python_exe(app), "-I", "-B", str(KIT / "reader.py")], KIT, 280, json.dumps({"file": str(real), "known": known}), cancel, memory=FILE_MEMORY))
        if said.get("refused"):
            raise Refused(said["refused"])
        for sha, (size, crc, z) in said["texts"].items():
            z = base64.b64decode(z)
            raw = unzip(z)
            if len(raw) != size or zlib.crc32(raw) != crc:
                raise Refused("A text did not arrive whole from the reader, so nothing was kept.")
            texts.append((sha, z))   # packed: all of them unpacked at once could be hundreds of megabytes
            known.append(sha)
        first = first or said
        if not said["more"]:
            return first, texts


def _answer(c, app, g, p, n: int, again: bool, notes: list[str]) -> dict:
    now = Copy(c.execute("select * from copies where n = ?", (n,)).fetchone())
    rows = rows_of(c, p["id"])
    before = next((r for r in rows[[r[0] for r in rows].index(n) + 1:]), None)
    head = f"{'Nothing changed since' if again else 'Kept:'} {now.name} of {full(g, p)}: {len(now.scripts)} scripts, {sum(len(s[1]) for s in now.settings.values())} settings."
    more = []
    if before and not again:
        b = Copy(before)
        d = compare(b, now)
        more.append(f"Since {b.name}: {len(d['changed'])} scripts changed, {len(d['new'])} new, {len(d['gone'])} gone, {len(d['moved'])} moved, {len(d['settings'])} settings differ. copy_changes shows them.")
    return {"text": "\n".join([head, *more, *notes]), "data": {"copy": n, "again": again, "version": now.version, "scripts": len(now.scripts), "unread": now.body.get("unread", [])}}


def _pieces(paths: list[str], place: int) -> tuple[str, bytes]:
    """(list or texts, the unpacked data). Every piece has to be there and belong to the same dump."""
    found: dict = {}
    for s in paths:
        real = folders.read_path(s, (".txt", ".json", ".log", ".md"))
        if real.stat().st_size > PIECE_CAP:
            raise Refused(f"{real.name} is too large for a piece.")
        t = real.read_bytes().decode("utf-8", "replace").replace("\\/", "/")
        hits = re.findall(r"PLACES1 (list|texts) (\d+) (\d+)/(\d+) ([0-9a-f]{8}) ([zb]) ([A-Za-z0-9+/]+={0,2})", t)
        if not hits:
            said = re.search(r"PLACES1 (?:changed|none): [^\"\\\n]{1,200}", t)
            raise Refused(f"{real.name} has no piece of a dump in it" + (f"; Studio said: {said[0][8:]}" if said else ". It should begin with PLACES1 list or PLACES1 texts."))
        for kind, pid, i, n, crc, how, data in hits:
            if int(pid) != place:
                raise Refused(f"{real.name} is from place {pid}, not from {place}. Nothing was kept.")
            found.setdefault((kind, int(n), crc, how), {})[int(i)] = data
    if len(found) > 1:
        raise Refused("These pieces are from " + str(len(found)) + " different dumps (" + "; ".join(f"{k[0]} {k[2]}: piece {', '.join(map(str, sorted(v)))} of {k[1]}" for k, v in found.items())
                      + "). Give the pieces of one dump. Nothing was kept.")
    (kind, n, crc, how), got = next(iter(found.items()))
    if miss := [i for i in range(1, n + 1) if i not in got]:
        raise Refused(f"Piece {', '.join(map(str, miss[:20]))} of {n} is missing. Run the same Luau with PIECE = {miss[0]}. Nothing was kept.")
    try:
        raw = base64.b64decode("".join(got[i] for i in range(1, n + 1)), validate=True)
        if zlib.crc32(raw) != int(crc, 16):
            raise ValueError("the checksum differs")
        return kind, zstd.decompress(raw, max_out=400_000_000) if how == "z" else raw
    except ValueError as e:
        raise Refused(f"The pieces don't fit together ({line(e, 100)}): an answer was cut or changed on the way. Nothing was kept.") from None


def _from_list(c, g, p, raw: bytes, a: dict) -> dict:
    d = json.loads(raw.decode("utf-8", "replace"))
    if d.get("running"):
        raise Refused("The list was read while a playtest ran. Stop it and read the Edit view. Nothing was kept.")
    # Studio's JSON writes an empty table as []
    sets = [[w, cls, got if isinstance(got, dict) else {}] for w, cls, got in d["settings"]]
    body = {"scripts": [], "settings": sets, "unread": [str(x) for x in d.get("unread", [])], "opened": d.get("version")}
    sums = []
    for way, cls, on, ctx, size, crc, adler in d["rows"]:
        body["scripts"].append([way, cls, on, ctx, "", ""])
        sums.append([int(size), int(crc), int(adler)])
    wait = {"body": body, "sums": sums, "a": {k: a.get(k) for k in ("version", "label", "who")}}
    c.execute("insert or replace into pending(place, stamp, made, body) values(?, ?, ?, ?)", (p["id"], d["stamp"], time.time(), pack(wait)))
    return wait


def _from_texts(c, raw: bytes, wait: dict) -> None:
    at = 0
    while at < len(raw):
        end = raw.index(b"\n", at)
        i, size = map(int, raw[at:end].split())
        one = raw[end + 1:end + 1 + size]
        at = end + 1 + size
        if [len(one), zlib.crc32(one), zlib.adler32(one)] != wait["sums"][i - 1]:
            raise Refused(f"The text of {wait['body']['scripts'][i - 1][0]} is not the one in the list. Make the list again. Nothing was kept.")
        put_text(c, one)


def _finish(c, app, g, p, stamp: str, wait: dict, a: dict) -> dict:
    missing = []
    for i, (row, (size, crc, adler)) in enumerate(zip(wait["body"]["scripts"], wait["sums"]), 1):
        hit = c.execute("select sha from texts where crc = ? and adler = ? and size = ?", (crc, adler, size)).fetchone()
        if hit:
            row[4] = hit[0]
        else:
            missing.append(i)
    if missing:
        first = {}
        for i in missing:
            first.setdefault(tuple(wait["sums"][i - 1]), i)
        size = sum(k[0] for k in first)
        f = folders.write(None, luau.dump(stamp, luau.ranges(list(first.values()))), name=f"dump-texts-{p['id']}.luau")
        return {"text": f"The list is in: {len(wait['sums'])} scripts, {len(wait['sums']) - len(missing)} known already. {len(first)} texts ({size / 1e6:.1f} MB before packing) are still to come.\n"
                        f"Run {f['path']} the same way (PIECE = 1, 2, ...) and give its answers to copy_keep as `pieces`, with the same place. The copy is made when all are there.",
                "data": {"file": f["path"], "missing": len(first), "complete": False}, "ok": True}
    c.execute("delete from pending where place = ?", (p["id"],))
    n, again = put_copy(c, g, p, wait["body"], "studio", "Studio", {**{k: v for k, v in wait["a"].items() if v}, **{k: v for k, v in a.items() if v}})
    notes = [f"Studio opened version {wait['body']['opened']}; no `version` was given, so nobody can tell later which save this was."] if not (a.get("version") or wait["a"].get("version")) else []
    unread = wait["body"]["unread"]
    if unread:
        notes.append(f"{len(unread)} settings could not be read there, such as {', '.join(unread[:4])}.")
    r = _answer(c, app, g, p, n, again, notes)
    r["data"]["complete"] = True
    return r


def copy_keep(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    words(a["who"], 80)
    if bool(a.get("file")) == bool(a.get("pieces")):
        raise Refused("Give either `file` (a saved .rbxl, .rbxlx, .rbxm or .rbxmx) or `pieces` (the answers of a dump out of Studio).")
    if a.get("pieces"):
        kind, raw = _pieces(a["pieces"], p["id"])
        with db(True) as c:
            if kind == "list":
                wait = _from_list(c, g, p, raw, a)
                stamp = json.loads(raw.decode("utf-8", "replace"))["stamp"]
            else:
                row = c.execute("select stamp, body from pending where place = ?", (p["id"],)).fetchone()
                if not row:
                    raise Refused("These are texts, and there is no list they belong to. Run the list first (copy_steps).")
                stamp, wait = row[0], unpack(row[1])
                _from_texts(c, raw, wait)
            return _finish(c, app, g, p, stamp, wait, a)
    real = folders.read_path(a["file"], FILES)
    notes = []
    m = re.search(r"_v(\d{1,7})$", real.stem)
    if m and not a.get("version"):
        a = {**a, "version": int(m[1])}
        notes.append(f"The file's name says version {m[1]}, so the copy has that number.")
    elif not a.get("version"):
        notes.append("No version given, so nobody can tell later which save this was.")
    said, texts = _read_file(app, real, cancel)
    if not said["scripts"] and not said["settings"]:
        raise Refused(f"{real.name} has no scripts and no services in it. Nothing was kept.")
    with db(True) as c:
        for sha, z in texts:
            put_text(c, unzip(z), sha, z)
        body = {"scripts": said["scripts"], "settings": said["settings"], "unread": said["unread"]}
        if not said["settings"]:  # a model: only a part of a place
            top = a.get("under", "").strip("/")
            for s in body["scripts"]:
                s[0] = f"{top}/{s[0]}" if top else s[0]
            body["under"] = sorted({"/".join(s[0].split("/")[:len(top.split("/")) + 1 if top else 1]) for s in body["scripts"]})
            notes.append(f"This file is a part of a place: only {', '.join(body['under'][:4])} is compared" + ("." if top else ". Give `under` when it sits somewhere, such as ReplicatedStorage."))
        n, again = put_copy(c, g, p, body, "file", real.name, a)
        r = _answer(c, app, g, p, n, again, [*notes, *body["unread"]])
        r["data"]["instances"] = said["instances"]
        return r


def _copy_row(app, r) -> str:
    n, _, pid, v, label, src, _, who, made, scripts, _ = r
    return f"#{n} {full(*place_of(app, str(pid)))}, {f'version {v}' if v else 'no version'}{f', {label}' if label else ''}: {scripts} scripts, from {src}, {when(made)} by {who}"


def _keep_now(app, a, r) -> str:
    g, p = place_of(app, a["place"], a.get("game"))
    with db() as c:
        some = rows_of(c, p["id"])
        wait = c.execute("select made from pending where place = ?", (p["id"],)).fetchone()
    mine = next((x for x in some if x[0] == r["data"].get("copy")), None)
    return ((f"{_copy_row(app, mine)}. " if mine else "") + f"{len(some)} cop{'y' if len(some) == 1 else 'ies'} of {full(g, p)} kept"
            + (f", and one list, read {when(wait[0])}, that waits for {r['data']['missing']} texts." if wait and "missing" in r["data"] else ", and an older list that waits for its texts." if wait else "."))


# ---- looking at copies ----------------------------------------------------------------------------------------------------------
def copies(app, a, cancel) -> dict:
    g = p = None
    if a.get("place"):
        g, p = place_of(app, a["place"], a.get("game"))
    elif a.get("game"):
        from .marquee_store import game_of
        g = game_of(app, a["game"])
    with db() as c:
        rows = c.execute("select n, game, place, version, label, source, kind, who, made, scripts, length(body) from copies order by n desc").fetchall()
        texts, size = c.execute("select count(*), coalesce(sum(length(z)), 0) from texts").fetchone()
    rows = [r for r in rows if (not p or r[2] == p["id"]) and (p or not g or r[1] == g["id"])]
    if not rows:
        return {"text": f"No copy of {full(g, p) if p else g['name'] if g else 'any place'} yet. copy_steps says how to make one.", "data": {"copies": []}}
    out = []
    for r in rows:
        out.append(_copy_row(app, r))
    return {"text": listed(out, a) + f"\nAll copies together: {texts} different texts, {size / 1e6:.1f} MB.",
            "data": {"copies": [{"copy": r[0], "place": r[2], "version": r[3], "scripts": r[9], "made": r[8]} for r in rows[:200]], "texts": texts, "bytes": size}}


def _ways(c: Copy, find: str | None) -> list[str]:
    if not find:
        return sorted(c.scripts)
    if any(x in find for x in "*?["):
        return sorted(k for k in c.scripts if fnmatch.fnmatchcase(k.lower(), find.lower()))
    return sorted(k for k in c.scripts if find.lower() in k.lower())


def one_script(c: Copy, name: str) -> str:
    if name in c.scripts:
        return name
    hits = [k for k in c.scripts if k.lower().endswith("/" + name.lower())] or _ways(c, name)
    if len(hits) == 1:
        return hits[0]
    raise Refused(f"{c.name} has " + (f"{len(hits)} scripts that fit “{line(name, 80)}”: {', '.join(line(h, 300) for h in sorted(hits)[:8])}. Give the whole path." if hits else f"no script “{line(name, 80)}”."))


def _find_apart(app, a, shas: list[str], cancel) -> dict:
    """{sha: found_in()} by a program of its own: a pattern can take for ever, and nothing can stop it inside this one."""
    ask = json.dumps({"db": str(store("copies", "copies.db")), "find": a["find"], "case": bool(a.get("case")), "shas": shas})
    try:
        return json.loads(run([python_exe(app), "-I", "-B", str(KIT / "finder.py")], KIT, PATTERN_TIME, ask, cancel, memory=FILE_MEMORY))
    except TooLong:
        if cancel is not None and cancel.is_set():
            raise
        raise Refused(f"That pattern was still searching after {PATTERN_TIME} seconds, so it was stopped. Write it without a repeat inside a repeat such as (a+)+, or name one `script`.") from None


def copy_search(app, a, cancel) -> dict:
    try:
        find = re.compile(a["find"] if a.get("regex") else re.escape(a["find"]), 0 if a.get("case") else re.I)
    except re.error as e:
        raise Refused(f"That pattern can't be read ({e}).") from None
    with db() as c:
        if a.get("place"):
            g, p = place_of(app, a["place"], a.get("game"))
            some = [Copy(r) for r in rows_of(c, p["id"])] if a.get("every") else [pick(c, g, p, a.get("copy", "newest"))]
        else:
            if a.get("every") or a.get("copy"):
                raise Refused("`every` and `copy` need a place.")
            gid = None
            if a.get("game"):
                from .marquee_store import game_of
                gid = game_of(app, a["game"])["id"]
            some = [Copy(rows_of(c, pid)[0]) for pid, of in c.execute("select place, max(game) from copies group by place order by place").fetchall() if gid is None or of == gid]
        if not some:
            raise Refused("There is no copy to look in yet. copy_steps says how to make one.")
        at: dict = {}   # sha -> [(copy, path)]
        for x in some:
            for way in _ways(x, a.get("script")):
                at.setdefault(x.scripts[way][3], []).append((x, way))
        rows, total, cut = [], 0, 0
        slow = _find_apart(app, a, [sha for sha in at if sha], cancel) if a.get("regex") else None
        for sha, where in at.items():
            stop(cancel)
            if not sha:
                continue
            n, hits = slow.get(sha, (0, [])) if slow is not None else found_in(raw_text(c, sha), find)
            if hits:
                total += n
                places = sorted({x.place for x, _ in where})
                if a.get("every"):
                    tail = f"   [{', '.join(f'#{n}' for n in sorted({x.n for x, _ in where})[:6])}{' ...' if len(where) > 6 else ''}]"
                else:
                    tail = f"   [the same in {len(places)} places]" if len(places) > 1 else ""
                first = f"{where[0][0].place} " if len(some) > 1 and not a.get("every") else ""
                rows += [f"{first}{where[0][1]}:{i}: {line(s, 120)}{tail}" for i, s in hits]
                cut += n - len(hits)
    head = f"{total} lines in {len(at)} different scripts of " + (some[0].name if len(some) == 1 else f"{len(some)} copies") + ":" if total else \
        f"“{line(a['find'], 80)}” is nowhere in {len(at)} different scripts of " + (some[0].name if len(some) == 1 else f"{len(some)} copies") + "."
    return {"text": "\n".join([head, *([listed(rows, a, 12)] if rows else []), *([f"{cut} more lines are in scripts that already show 20."] if cut else [])]),
            "data": {"lines": total, "copies": [x.n for x in some]}}


def copy_script(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    with db() as c:
        x = pick(c, g, p, a.get("copy", "newest"))
        way = one_script(x, a["script"])
        cls, on, ctx, sha = x.scripts[way]
        raw = raw_text(c, sha)
        ages = [Copy(r) for r in rows_of(c, p["id"])] if a.get("history") else []
    f = folders.write(a.get("to"), raw, name=re.sub(r"[^\w.-]+", "_", way.split("/")[-1])[:60] + ".luau", endings=(".luau", ".lua", ".txt"))
    said = [f"{line(way, 400)} of {x.name}: {cls}, {'on' if on else 'switched off'}{f', runs as {ctx}' if ctx != 'Legacy' else ''}, {len(lines_of(raw))} lines. Written to {f['path']}"]
    if ages:
        was, rows = object(), []
        for y in reversed(ages):
            sha = y.scripts.get(way, (0, 0, 0, None))[3]
            if sha != was and y.has(way):
                rows.append(f"- {y.name}: {'not there' if sha is None else 'text ' + sha[:8] if rows else 'first seen, text ' + sha[:8]}")
            was = sha
        said.append("When its text changed:\n" + listed(rows[::-1], a))
    return {"text": "\n".join(said), "data": {"file": f["path"], "script": way, "copy": x.n}}


def copy_changes(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    with db() as c:
        new = pick(c, g, p, a.get("copy", "newest"))
        old = pick(c, g, p, a.get("since", "live"))
        if old.n == new.n:
            return {"text": f"Both are {new.name}. Nothing to compare.", "data": {"changed": 0}}
        d = compare(old, new)
        want = set(_ways(old, a.get("script"))) | set(_ways(new, a.get("script")))
        rows, out, size, left = [], [], 0, 0
        for way in d["changed"]:
            if way not in want:
                continue
            stop(cancel)
            lines, plus, minus = diff(c, old, new, way)
            rows.append(f"changed  {way}  " + (f"+{plus} -{minus}" if lines else "only the line ends"))
            size += sum(len(x) + 1 for x in lines)
            if size < DIFF_CAP:
                out += [*lines, ""]
            else:
                left += 1
        rows += [f"new      {w}" for w in d["new"] if w in want] + [f"gone     {w}" for w in d["gone"] if w in want]
        rows += [f"moved    {x} -> {y}" for x, y in d["moved"] if x in want or y in want]
        rows += [f"switched {w}  {_state(old.scripts[w])} -> {_state(new.scripts[w])}" for w in d["switched"] if w in want]
        if not a.get("script"):
            rows += [f"setting  {w}{'.' + n if n else ''}  {value(x)} -> {value(y)}" for w, _, n, x, y in d["settings"]]
    notes = []
    data = {**{k: len(d[k]) for k in ("changed", "new", "gone", "moved", "switched", "settings")}, "same": d["same"], "from": old.n, "to": new.n}
    if out and a.get("lines", True):
        f = folders.write(a.get("to"), "\n".join(out) + "\n", name=f"changes-{p['id']}.diff", endings=(".diff", ".txt", ".patch"))
        data["file"] = f["path"]
        notes.append(f"Line by line: {f['path']}" + (f" ({left} more scripts didn't fit; name them with `script`)" if left else ""))
    if d["skipped"]:
        notes.append(f"{d['skipped']} settings were not compared, because one of the two copies doesn't have them.")
    head = f"{full(g, p)}, from {old.name} to {new.name}: " + ("nothing differs." if not rows else
                                                              f"{len(d['changed'])} scripts changed, {len(d['new'])} new, {len(d['gone'])} gone, {len(d['moved'])} moved, {len(d['settings'])} settings; {d['same']} scripts are the same.")
    return {"text": "\n".join([head, *([listed(rows, a, 20)] if rows else []), *notes]), "data": data}


def _state(s) -> str:
    return f"{s[0]}, {'on' if s[1] else 'off'}, {s[2]}"


# ---- the way back ---------------------------------------------------------------------------------------------------------------
def cuts(old: bytes, new: bytes) -> list[tuple[int, int, bytes]]:
    """[(first byte counted from 1, how many bytes go, what comes instead)], as small as whole lines allow."""
    a, b = old.splitlines(True), new.splitlines(True)
    at = [0]
    for x in a:
        at.append(at[-1] + len(x))
    return [(at[i] + 1, at[j] - at[i], b"".join(b[k:m])) for tag, i, j, k, m in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if tag != "equal"] \
        if len(a) * len(b) < 60_000_000 else [(1, len(old), new)]


def copy_back(app, a, cancel) -> dict:
    g, p = place_of(app, a["place"], a.get("game"))
    with db() as c:
        now, old = pick(c, g, p, a.get("now", "newest")), pick(c, g, p, a["copy"])
        if now.n == old.n:
            raise Refused(f"{old.name} is the newest one, so there is nothing to go back to. Make a copy of how the place is now first.")
        ways = [one_script(old, s) for s in a["scripts"]]
        changes, missing, rows, texts = [], [], [], {}
        for way in dict.fromkeys(ways):
            cls, on, ctx, sha = old.scripts[way]
            raw = raw_text(c, sha)
            texts[way] = raw
            if way not in now.scripts:
                missing.append((way, cls, on, ctx, raw))
                rows.append(f"{way}: gone now, would be made again")
            elif now.scripts[way][3] == sha:
                rows.append(f"{way}: its text is the same in both")
            elif now.scripts[way][0] != cls:
                raise Refused(f"{line(way, 400)} is a {now.scripts[way][0]} now and was a {cls}, so it can't be put back by its text.")
            else:
                is_ = raw_text(c, now.scripts[way][3])
                changes.append((way, cls, len(is_), zlib.crc32(is_), len(raw), zlib.crc32(raw), cuts(is_, raw)))
                rows.append(f"{way}: {len(changes[-1][6])} places in the text change")
    if a.get("dry_run"):
        return {"text": f"Back to {old.name} of {full(g, p)}. Nothing was written.\n" + listed(rows, a), "data": {"changes": len(changes), "missing": len(missing)}}
    top = folders.write_folder(a.get("to"), f"back-{p['id']}")
    files = []
    for k, (way, raw) in enumerate(texts.items(), 1):
        files.append(folders.write(str(top / f"{k:02d}-{re.sub(r'[^A-Za-z0-9_.-]+', '_', way.split('/')[-1])[:60]}.luau"), raw)["path"])
    said = [f"Back to {old.name} of {full(g, p)}:", listed(rows, a), f"The old texts: {top.as_posix()}"]
    data = {"folder": top.as_posix(), "files": files, "changes": len(changes), "missing": len(missing)}
    if changes or missing:
        code = luau.back(p["id"], line(full(g, p), 120), old.name, now.name, changes, missing)
        f = folders.write(str(top / "put-back.luau"), code)
        data["luau"] = f["path"]
        said.append(f"The Luau for the Edit view: {f['path']} ({len(code) // 1024 + 1} KB). Take the place's lock first. As it is, it only checks; WRITE = true at the top makes it write. "
                    "A script that isn't exactly what the newest copy says is left alone, and it says so. Ctrl+Z in Studio does not undo the texts; the way back is another copy_back. Make a new copy afterwards.")
    return {"text": "\n".join(said), "data": data}


COPY = text("which copy: newest, live, a version number such as 740, or #12", 30)
PAGE = number("which part of a long answer", 1, 10_000)
WHO = text("your session's name", 80)
SCRIPT = text("a script's path such as ReplicatedStorage/Shared/Config, its last part when that is enough, or a pattern with *", 300)
TOOLS = [
    Tool("copy_steps", "How to read all scripts and settings out of the open Studio in pieces: writes the ready Luau (it only reads) and gives the steps. With a saved place file you don't need it.",
         obj(("place",), place=PLACE, game=GAME, to=path("a new .luau for it")), copy_steps),
    Tool("copy_keep", "Keep a copy of all scripts and settings of a place, from a saved .rbxl, .rbxlx, .rbxm or .rbxmx, or from the pieces copy_steps told you to read. Says at once what changed since the copy before.",
         obj(("place", "who"), place=PLACE, game=GAME, who=WHO, file=path("the saved file"), pieces=many("files with the answers of the dump", path("a file"), PIECES),
             version=number("the version number of this save", 1, 10_000_000), label=text("a few words about it", 80), under=text("a model file: where it sits, such as ReplicatedStorage", 300)),
         copy_keep, changes=True, long=280, now=_keep_now),
    Tool("copies", "Which copies there are, newest first, and how much room they take.", obj(game=GAME, place=PLACE, page=PAGE), copies),
    Tool("copy_search", "Search the scripts of a place, of all places of a game, or of everything, in the newest copies. With `every`: in all copies of a place, so you see since when a line is there.",
         obj(("find",), find=text("what to look for", 300), regex=flag("true: `find` is a pattern"), case=flag("true: capital letters count"), place=PLACE, game=GAME, copy=COPY,
             every=flag("true: all copies of this place"), script=SCRIPT, page=PAGE), copy_search, long=100),
    Tool("copy_script", "One script out of a copy, written to a file. With `history`: in which copies its text changed.",
         obj(("place", "script"), place=PLACE, game=GAME, script=SCRIPT, copy=COPY, history=flag("true: also when it changed"), to=path("a new .luau"), page=PAGE), copy_script),
    Tool("copy_changes", "What changed between two copies of a place, scripts and settings: since the live version if you say nothing else. The lines go into a .diff file.",
         obj(("place",), place=PLACE, game=GAME, since=COPY, copy=COPY, script=SCRIPT, lines=flag("false: no .diff file"), to=path("a new .diff"), page=PAGE), copy_changes, long=100),
    Tool("copy_back", "The way back for some scripts: writes their old texts to files, and a guarded Luau you run yourself in Studio. It changes only a script that still is what the newest copy says. This tool never writes into Studio.",
         obj(("place", "scripts", "copy"), place=PLACE, game=GAME, scripts=many("the scripts", SCRIPT, 60), copy=COPY, now=COPY, to=path("a new folder"), dry_run=flag("true: only say what would change"), page=PAGE),
         copy_back),
]
