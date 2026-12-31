'The two databases.'
from __future__ import annotations

import os
import re
import sqlite3
import threading
import time
from pathlib import Path


SOUND = {".wav", ".mp3", ".ogg", ".oga", ".flac", ".aif", ".aiff", ".m4a", ".opus", ".wma"}
IMAGE = {".png", ".jpg", ".jpeg", ".webp", ".tga", ".bmp", ".gif", ".tif", ".tiff", ".dds", ".svg", ".psd"}
MODEL = {".glb", ".gltf", ".fbx", ".obj", ".blend", ".dae", ".stl", ".rbxm", ".rbxmx", ".rbxl", ".rbxlx"}
OTHER = {".hdr", ".exr", ".mp4", ".webm", ".mov", ".sf2", ".sfz", ".mid", ".ttf", ".otf", ".rar", ".zip"}
TYPES = ("sound", "music", "icon", "texture", "model", "effect", "other")
GROUPS = ("cc0", "free", "own", "credit", "other", "limited", "unknown")

SCHEMA = """
CREATE TABLE IF NOT EXISTS files(
 id INTEGER PRIMARY KEY, path TEXT UNIQUE COLLATE NOCASE, source TEXT, dir TEXT, name TEXT, ext TEXT, type TEXT,
 size INTEGER, mtime INTEGER, read INTEGER DEFAULT 0, seconds REAL, width INTEGER, height INTEGER, audio TEXT,
 title TEXT DEFAULT '', tags TEXT DEFAULT '', author TEXT DEFAULT '', url TEXT DEFAULT '',
 lic TEXT DEFAULT '', grp TEXT DEFAULT 'unknown', lic_from TEXT DEFAULT '', lic_note TEXT DEFAULT '', others TEXT DEFAULT '',
 gkey TEXT DEFAULT '', lead INTEGER DEFAULT 1, pic INTEGER, packpic INTEGER, sheet TEXT DEFAULT '', hidden INTEGER DEFAULT 0,
 seen INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS f_type ON files(hidden, lead, type);
DROP INDEX IF EXISTS f_dir;
CREATE INDEX IF NOT EXISTS f_place ON files(source, dir, hidden, gkey, lead, id);
CREATE INDEX IF NOT EXISTS f_gkey ON files(gkey);
CREATE INDEX IF NOT EXISTS f_read ON files(read);
CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(title, name, tags, folder, author, tokenize='unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS uses(file INTEGER, project TEXT, path TEXT, kind TEXT, PRIMARY KEY(file, project, path)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS hashes(path TEXT PRIMARY KEY COLLATE NOCASE, size INTEGER, mtime INTEGER, sha1 TEXT) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
"""
MINE = """
CREATE TABLE IF NOT EXISTS stars(path TEXT PRIMARY KEY COLLATE NOCASE, at INTEGER) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, at INTEGER);
CREATE TABLE IF NOT EXISTS members(coll INTEGER, path TEXT COLLATE NOCASE, at INTEGER, PRIMARY KEY(coll, path)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS heard(path TEXT PRIMARY KEY COLLATE NOCASE, at INTEGER) WITHOUT ROWID;
"""
HEARD = 500  # so many played sounds are remembered; "at" is in milliseconds


def connect(data: Path) -> sqlite3.Connection:
    """The index, with mine.db attached as "mine"."""
    data.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(data / "index.db", timeout=30, check_same_thread=False)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("PRAGMA cache_size=-48000")  # 48 MB
        db.executescript(SCHEMA)
        db.execute("ATTACH ? AS mine", (str(data / "mine.db"),))
        db.executescript(MINE.replace("EXISTS ", "EXISTS mine."))
        db.commit()
        db.execute("SELECT count(*) FROM files").fetchone()
    except BaseException:
        db.close()  # else a damaged file could not be put aside
        raise
    return db


class MineDamaged(RuntimeError):
    'Details left out.'


def broken(e: BaseException) -> bool:
    """The file itself is damaged (not only busy, locked or on a full drive)."""
    return isinstance(e, sqlite3.DatabaseError) and re.search("malformed|not a database|corrupt", str(e)) is not None


def open_or_rebuild(data: Path, log=lambda t: None, why="") -> sqlite3.Connection:
    """A damaged index is put aside and started new (a scan fills it again). mine.db is never thrown away.
    why: the damage a query met later on; then it is put aside in any case."""
    if not why:
        try:
            return connect(data)
        except sqlite3.DatabaseError as e:
            if not broken(e):
                raise
            why = str(e)
    check = sqlite3.connect(data / "mine.db")
    try:
        fine = check.execute("PRAGMA quick_check").fetchone()[0] == "ok"
    except sqlite3.DatabaseError:
        fine = False
    finally:
        check.close()
    if not fine:
        raise MineDamaged(f"The file with your stars and collections is damaged: {data / 'mine.db'}. Nothing was changed or deleted. "
                          "Put an older copy of it back, or rename it to start without stars and collections.")
    log(f"index.db is damaged ({why}); it was put aside and starts new")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for end in ("", "-wal", "-shm"):
        f = data / ("index.db" + end)
        if f.exists():
            os.replace(f, data / f"index.damaged-{stamp}.db{end}")
    return connect(data)


def warm(data: Path, log=lambda t: None) -> None:
    """Reads index.db once from front to back, so that Windows has it in memory for the first queries: they jump about in it,
    which takes over a second on a file that has not been read since the PC started."""
    f, part = data / "index.db", bytearray(4 << 20)
    try:
        if f.is_file():
            with open(f, "rb", buffering=0) as x:
                while x.readinto(part):
                    pass
    except OSError as e:
        log(f"index.db could not be read ahead: {e}")


def meta(db, k, default=""):
    r = db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    return r[0] if r else default


def set_meta(db, k, v) -> None:
    db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, str(v)))


def split(text: str) -> str:
    """The text and, where that differs, its words apart: "CarDoor02" also as "Car Door 02"."""
    apart = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])|(?<=[0-9])(?=[A-Za-z])|_", " ", text)
    return text if apart == text else text + " " + apart


def stems(w: str) -> list[str]:
    """The word and its plain form, so "doors" finds "door" and "creaking" finds "creak"."""
    out = [w]
    for end in ("ing", "ies", "es", "ed", "s", "y"):
        if w.endswith(end) and len(w) - len(end) >= (3 if end == "s" else 4) and not w.endswith("ss"):
            out.append(w[:-len(end)])
            break
    return out


def forms(w: str) -> list[str]:
    """The word as it is written in names, for leaving it out: "creak" also as "creaks" and "creaking", but "car" not as "carpet"."""
    s = stems(w)[-1]
    short = s[:-1] if s.endswith("e") else s
    return sorted({w, s, s + "s", s + "es", short + "e", short + "ed", short + "ing", short + "y", short + "ies", s + s[-1] + "ed", s + s[-1] + "ing"})


def match(text: str) -> tuple[str, str]:
    'Details left out.'
    find, leave = [], []
    for minus, tag, phrase, word in re.findall(r'(?:(?<!\S)(-))?(tag:)?(?:"([^"]*)"|(\S+))', text.lower())[:12]:
        toks = re.findall(r"\w+", (phrase or word).replace("_", " "))
        if not toks:
            continue
        col = "tags : " if tag else ""
        if phrase:
            parts = [f'{col}"{" ".join(toks)}"']
        elif minus:
            parts = [col + "(" + " OR ".join(f'"{s}"' for s in forms(t)) + ")" for t in toks]
        else:
            parts = [col + "(" + " OR ".join(f'"{s}"*' for s in stems(t)) + ")" for t in toks]
        if minus:
            leave.append("(" + " AND ".join(parts) + ")")
        else:
            find += parts
    return " AND ".join(find), " OR ".join(leave)


SORTS = {"name": "coalesce(nullif(f.title,''), f.name) COLLATE NOCASE, f.id", "new": "f.mtime DESC, f.id",
         "long": "f.seconds IS NULL, f.seconds DESC, f.id", "short": "f.seconds IS NULL, f.seconds, f.id",
         "big": "f.size DESC, f.id", "small": "f.size, f.id",
         "heard": "(SELECT h.at FROM mine.heard h WHERE h.path=f.path) DESC, f.id"}
LENGTHS = {"1": (0, 1), "5": (1, 5), "30": (5, 30), "120": (30, 120), "long": (120, None)}
SIZES = {"100k": (0, 100_000), "1m": (100_000, 1_000_000), "10m": (1_000_000, 10_000_000), "100m": (10_000_000, 100_000_000),
         "huge": (100_000_000, None)}
PAGE = 100


class Library:
    """Reading side for the window, plus stars, collections and what was played. One connection behind a lock."""

    def __init__(self, data: Path, log=lambda t: None):
        self.lock = threading.RLock()
        self.data, self.log, self.made = data, log, 1
        self.db = open_or_rebuild(data, log)

    def close(self):
        with self.lock:
            self.db.close()

    def rebuild(self, why: str, made: int) -> None:
        """Damage met while reading. made: which index it was met in, so two calls do not throw away the new one."""
        with self.lock:
            if made == self.made:
                self.db.close()
                self.db = open_or_rebuild(self.data, self.log, why)
                self.made += 1

    # ---- search ------------------------------------------------------------------------------------------------------
    def _where(self, q: dict) -> tuple[str, str, list]:
        frm, cond, args = "files f", ["f.hidden=0"], []
        m, leave = match(q.get("text", ""))
        if m:
            frm = "words w JOIN files f ON f.id=w.rowid"
            cond.append("words MATCH ?")
            args.append(f"({m}) NOT ({leave})" if leave else m)
        elif leave:  # full text cannot ask for "all but these" by itself
            cond.append("f.id NOT IN (SELECT rowid FROM words WHERE words MATCH ?)")
            args.append(leave)
        elif q.get("text", "").strip():
            cond.append("0")  # only signs were typed: nothing, not everything
        if q.get("coll") == "stars":
            cond.append("f.path IN (SELECT path FROM mine.stars)")
        elif q.get("coll"):
            cond.append("f.path IN (SELECT path FROM mine.members WHERE coll=?)")
            args.append(int(q["coll"]))
        elif not q.get("folder"):
            cond.append("f.lead=1")  # a model in several formats is one result
        if q.get("source"):
            cond.append("f.source=?")
            args.append(q["source"])
        if q.get("folder"):
            cond.append("(f.dir=? OR (f.dir>=? AND f.dir<?))")
            span = [q["folder"], q["folder"] + "\\", q["folder"] + "]"]  # ] comes right after \ in the alphabet
            args += span
            if not q.get("coll"):  # one result here too: the best format that is in this folder
                cond.append("(f.lead=1 OR NOT EXISTS (SELECT 1 FROM files b INDEXED BY f_gkey WHERE b.gkey=f.gkey AND b.source=f.source AND (b.lead=1 OR b.id<f.id)"
                            " AND (b.dir=? OR (b.dir>=? AND b.dir<?))))")
                args += span
        if q.get("lic"):
            cond.append("f.grp=?")
            args.append(q["lic"])
        for key, col, table in (("length", "f.seconds", LENGTHS), ("size", "f.size", SIZES)):
            if q.get(key):
                lo, hi = table[q[key]]
                cond.append(f"{col}>=?" + (f" AND {col}<?" if hi else ""))
                args += [lo] + ([hi] if hi else [])
        if q.get("used"):
            cond.append("f.id IN (SELECT file FROM uses)" if q["used"] == "any"
                        else "f.id IN (SELECT file FROM uses WHERE project=?)")
            args += [] if q["used"] == "any" else [q["used"]]
        if q.get("heard"):
            cond.append("f.path IN (SELECT path FROM mine.heard)")
        return frm, " AND ".join(cond), args

    def find(self, q: dict) -> dict:
        frm, cond, args = self._where(q)
        ty, targs = ("", []) if not q.get("type") else (" AND f.type=?", [q["type"]])
        sort = SORTS.get(q.get("sort", ""))
        if not sort and q.get("heard"):
            sort = SORTS["heard"]
        if not sort:
            sort = "bm25(words, 10, 6, 4, 2, 1), f.id" if frm != "files f" else SORTS["name"]
        today = int(time.mktime((*time.localtime()[:3], 0, 0, 0, 0, 0, -1)) * 1000)  # since midnight
        t0 = time.perf_counter()
        with self.lock:
            counts = {}
            if not q.get("offset"):
                counts = dict(self.db.execute(f"SELECT f.type, count(*) FROM {frm} WHERE {cond} GROUP BY f.type", args).fetchall())
            rows = self.db.execute(
                f"SELECT f.id, f.path, f.name, f.title, f.type, f.ext, f.seconds, f.width, f.height, f.size, f.source, f.dir, f.grp, f.lic,"
                f" f.pic, f.sheet<>'' AS sheet, EXISTS(SELECT 1 FROM mine.stars s WHERE s.path=f.path) AS star,"
                f" EXISTS(SELECT 1 FROM mine.heard h WHERE h.path=f.path AND h.at>=?) AS heard,"
                f" EXISTS(SELECT 1 FROM uses u WHERE u.file=f.id) AS used"
                f" FROM {frm} WHERE {cond}{ty} ORDER BY {sort} LIMIT ? OFFSET ?",
                [today] + args + targs + [PAGE, int(q.get("offset", 0))]).fetchall()
        return {"rows": [self._row(r) for r in rows], "counts": counts, "ms": round((time.perf_counter() - t0) * 1000, 1),
                "more": len(rows) == PAGE}

    @staticmethod
    def _row(r) -> dict:
        d = dict(r)
        d.pop("path")
        d["thumb"] = r["ext"] in IMAGE and r["ext"] != ".psd" or r["pic"] is not None
        return d

    def folders(self, source: str, folder: str) -> list[dict]:
        """The folders right inside one, with how many results each holds (a model in several formats is one)."""
        start = folder + "\\" if folder else ""
        with self.lock:
            rows = self.db.execute("SELECT dir, CASE gkey WHEN '' THEN 0 ELSE gkey END, CASE gkey WHEN '' THEN id ELSE 0 END FROM files "
                                   "WHERE hidden=0 AND source=? AND dir>=? AND (?='' OR dir<?)", (source, start, start, folder + "]")).fetchall()
        found: dict[str, set] = {}
        for d, g, i in rows:
            rest = d[len(start):]
            if rest:
                found.setdefault(rest.split("\\", 1)[0], set()).add((g, i))
        out = {k: len(v) for k, v in found.items()}
        return [{"name": k, "path": start + k, "n": n} for k, n in sorted(out.items(), key=lambda x: x[0].lower())][:1500]

    def get(self, fid: int):
        with self.lock:
            return self.db.execute("SELECT * FROM files WHERE id=?", (fid,)).fetchone()

    def details(self, fid: int) -> dict | None:
        with self.lock:
            r = self.get(fid)
            if not r:
                return None
            d = {k: r[k] for k in ("id", "path", "name", "title", "type", "ext", "seconds", "width", "height", "size", "mtime", "source",
                                   "dir", "audio", "author", "url", "lic", "grp", "lic_from", "lic_note", "sheet", "pic", "packpic")}
            d["mtime"] = r["mtime"] / 1e9
            d["tags"] = r["tags"].split("|") if r["tags"] else []
            d["others"] = r["others"].split("\n") if r["others"] else []
            d["credit"] = credit_line(r)
            d["star"] = bool(self.db.execute("SELECT 1 FROM mine.stars WHERE path=?", (r["path"],)).fetchone())
            d["colls"] = [c[0] for c in self.db.execute("SELECT coll FROM mine.members WHERE path=?", (r["path"],))]
            d["uses"] = [dict(u) for u in self.db.execute(
                "SELECT project, path, kind FROM uses WHERE file=? ORDER BY project, path LIMIT 40", (fid,))]
            d["formats"] = [dict(f) for f in self.db.execute(
                "SELECT id, ext, size, dir FROM files WHERE gkey=? AND gkey<>'' ORDER BY lead DESC, ext, dir LIMIT 40", (r["gkey"],))]
        d["thumb"] = r["ext"] in IMAGE and r["ext"] != ".psd" or r["pic"] is not None
        d["here"] = os.path.isfile(r["path"])
        return d

    def summary(self) -> dict:
        with self.lock:
            q = lambda s: self.db.execute(s).fetchall()
            return {"sources": {r[0]: r[1] for r in q("SELECT source, count(*) FROM files WHERE hidden=0 AND lead=1 GROUP BY source")},
                    "groups": {r[0]: r[1] for r in q("SELECT grp, count(*) FROM files WHERE hidden=0 AND lead=1 GROUP BY grp")},
                    "used": [r[0] for r in q("SELECT DISTINCT project FROM uses ORDER BY project COLLATE NOCASE")],
                    "total": q("SELECT count(*) FROM files WHERE hidden=0 AND lead=1")[0][0],
                    "scanned": float(meta(self.db, "scanned", 0) or 0), "stopped": meta(self.db, "open", "") != "",
                    "colls": self.collections()}

    # ---- stars and collections ---------------------------------------------------------------------------------------
    def collections(self) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT c.id, c.name, count(m.path) AS n, count(f.id) AS here FROM mine.collections c "
                                   "LEFT JOIN mine.members m ON m.coll=c.id LEFT JOIN files f ON f.path=m.path "
                                   "GROUP BY c.id ORDER BY c.name COLLATE NOCASE").fetchall()
            stars = self.db.execute("SELECT count(*), count(f.id) FROM mine.stars s LEFT JOIN files f ON f.path=s.path").fetchone()
        return [{"id": "stars", "name": "Starred", "n": stars[0], "here": stars[1]}] + [dict(r) for r in rows]

    def _paths(self, ids: list[int]) -> list[str]:
        return [r["path"] for r in (self.get(i) for i in ids) if r]

    def star(self, ids: list[int], on: bool) -> None:
        with self.lock, self.db:
            for p in self._paths(ids):
                self.db.execute("INSERT OR IGNORE INTO mine.stars VALUES(?,?)" if on else "DELETE FROM mine.stars WHERE path=?",
                                (p, int(time.time())) if on else (p,))

    def coll_new(self, name: str, ids: list[int]) -> dict:
        """The collection and its first files are saved together, or neither."""
        name = " ".join(name.split())[:60]
        if not name:
            return {"ok": False, "say": "Give the collection a name."}
        with self.lock, self.db:
            if self.db.execute("SELECT 1 FROM mine.collections WHERE name=?", (name,)).fetchone() or name.lower() == "starred":
                return {"ok": False, "say": f"There is already a collection called {name}."}
            cur = self.db.execute("INSERT INTO mine.collections(name, at) VALUES(?,?)", (name, int(time.time())))
            self._put(cur.lastrowid, ids)
        return {"ok": True, "id": cur.lastrowid, "name": name}

    def _put(self, cid: int, ids: list[int]) -> None:
        self.db.executemany("INSERT OR IGNORE INTO mine.members VALUES(?,?,?)", [(cid, p, int(time.time())) for p in self._paths(ids)])

    def coll_rename(self, cid: int, name: str) -> dict:
        name = " ".join(name.split())[:60]
        with self.lock, self.db:
            if not name or name.lower() == "starred" or self.db.execute(
                    "SELECT 1 FROM mine.collections WHERE name=? AND id<>?", (name, cid)).fetchone():
                return {"ok": False, "say": "That name is taken." if name else "Give the collection a name."}
            self.db.execute("UPDATE mine.collections SET name=? WHERE id=?", (name, cid))
        return {"ok": True}

    def coll_delete(self, cid: int) -> None:
        with self.lock, self.db:
            self.db.execute("DELETE FROM mine.members WHERE coll=?", (cid,))
            self.db.execute("DELETE FROM mine.collections WHERE id=?", (cid,))

    def coll_put(self, cid: int, ids: list[int], on: bool) -> dict:
        with self.lock, self.db:
            if not self.db.execute("SELECT 1 FROM mine.collections WHERE id=?", (cid,)).fetchone():
                return {"ok": False, "say": "That collection is gone."}
            if on:
                self._put(cid, ids)
            else:
                self.db.executemany("DELETE FROM mine.members WHERE coll=? AND path=?", [(cid, p) for p in self._paths(ids)])
        return {"ok": True}

    # ---- what was played ---------------------------------------------------------------------------------------------
    def played(self, fid: int) -> None:
        with self.lock, self.db:
            for p in self._paths([fid]):
                self.db.execute("INSERT OR REPLACE INTO mine.heard VALUES(?,?)", (p, int(time.time() * 1000)))
                self.db.execute("DELETE FROM mine.heard WHERE path NOT IN (SELECT path FROM mine.heard ORDER BY at DESC LIMIT ?)", (HEARD,))

    def played_clear(self) -> None:
        with self.lock, self.db:
            self.db.execute("DELETE FROM mine.heard")

    def paths(self, ids: list[int]) -> dict:
        with self.lock:
            return {"ok": True, "paths": self._paths(ids)}

    def lost(self, coll: str) -> list[str]:
        """Files of a collection the index no longer has (moved, deleted or not scanned)."""
        sql, args = ("SELECT s.path FROM mine.stars s", []) if coll == "stars" else (
            "SELECT s.path FROM mine.members s", [int(coll)])
        with self.lock:
            return [r[0] for r in self.db.execute(
                sql + " LEFT JOIN files f ON f.path=s.path WHERE f.id IS NULL" + (" AND s.coll=?" if args else "") + " LIMIT 50", args)]


def credit_line(r) -> str:
    """Title, author, link and license as the sources state them. "" when none of them says anything to credit."""
    if not (r["author"] or r["url"]) or not r["lic"]:
        return ""
    by = f" by {r['author']}" if r["author"] else ""
    link = f", {r['url']}" if r["url"] else ""
    title = r["title"] or r["name"]
    title = title if '"' in title else f'"{title}"'
    return f"{title}{by}{link} ({r['lic']})"
