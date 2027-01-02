"""Where Foley's tools get and keep things. Foley's own database, its settings, the sounds and the upload list are only read.
What is measured, and the lists of moments per game, lie beside it in Overarch's store: data/link/foley/."""
from __future__ import annotations

import hashlib
import json
import msvcrt
import os
import re
import shutil
import sqlite3
import tempfile
import time
from pathlib import Path

from .. import folders
from ..safe import MEDIA_MEMORY, Refused, line, log, read_json, run
from ..small import _ask as ask

HERE = Path(__file__).resolve().parent
# Everything of Foley's that these tools rely on. shape() compares it with what is really there; the queries are all in this file.
SETTINGS = "settings.json"          # sources: [{"folder"}], catalogues: {"registry": path of registry.jsonl}
NEEDS = {"files": ("id", "path", "source", "name", "ext", "type", "size", "mtime", "seconds", "width", "height", "title", "author", "url", "lic", "grp", "lead", "pic", "packpic", "hidden"),
         "words": ("title", "name", "tags", "folder", "author"), "uses": ("file", "project", "path", "kind"), "hashes": ("path", "size", "sha1")}
UPLOADED = "registry"               # the catalogue in Foley's settings that is the toolkit's list
HEAD = 65536                        # of a larger file `hashes` has the sum of its first 64 KB under its path, and that of the whole file under the path and a *
MAY = {"cc0": "yes", "free": "yes", "own": "yes", "credit": "yes, with the credit line",
       "limited": "no, only in some cases", "other": "no, its licence doesn't fit", "unknown": "no, its licence is unknown"}
GOOD = ("cc0", "free", "own", "credit")
HEARD = ("sound", "music")
ENDINGS = (".wav", ".mp3", ".ogg", ".flac", ".m4a", ".aif", ".aiff", ".opus")
SOURCES = "sound-sources.json"


# ---- the child process -----------------------------------------------------------------------------------------------------
def work(app, op: str, args: dict, cancel, seconds: float, place=None, worker="foley_worker.py") -> dict:
    """Runs one task in the child and moves its files. place(key) -> the checked path for a file, or None to drop it.
    The answer has "to": {key: path}."""
    from ..pics import _exe, _move
    staging = Path(tempfile.mkdtemp(prefix="ovsound-"))
    try:
        exe, libs = _exe(app)
        said = run([exe, "-I", "-B", str(HERE / worker), libs], staging, seconds, json.dumps({"op": op, "args": args, "staging": str(staging)}), cancel,
                   {"OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"}, memory=MEDIA_MEMORY)
        r = json.loads(said)
        if r.get("refused"):
            raise Refused(r["refused"])
        r["to"] = {}
        for f in r.get("files", []):
            to = place(f) if place else None
            if to is not None:
                _move(f["staged"], to, True if args.get("overwrite") else False)
                r["to"][f["key"]] = to.as_posix()
        return r
    finally:
        shutil.rmtree(staging, onerror=lambda f, p, e: log(f"left behind: {p} ({e[0].__name__})"))


def picture_place(a: dict, name: str):
    """Where the one picture of a call goes: `picture_to` or `to`, else the results folder."""
    to, over = a.get("to"), a.get("overwrite", False)
    if to is not None:
        folders.write_path(to, over, endings=(".png",), dry=True)

    def place(f):
        return folders.write_path(to, over, endings=(".png",)) if to is not None else folders.write_path(None, name=name + Path(f["staged"]).suffix)
    return place


# ---- Foley's list ----------------------------------------------------------------------------------------------------------
def sources(app) -> list[str]:
    d = read_json(app.folder, SETTINGS)
    some = d.get("sources") if isinstance(d, dict) else None
    return [os.path.realpath(s["folder"]) for s in (some if isinstance(some, list) else []) if isinstance(s, dict) and isinstance(s.get("folder"), str)]


def catalogue(app, name: str) -> Path | None:
    d = read_json(app.folder, SETTINGS)
    some = d.get("catalogues") if isinstance(d, dict) else None
    p = some.get(name) if isinstance(some, dict) else None
    return Path(p) if isinstance(p, str) and p else None


def under(p: str, tops: list[str]) -> bool:
    p = os.path.normcase(os.path.realpath(p))
    return any(p.startswith(os.path.normcase(t).rstrip("\\") + "\\") for t in tops)


COLUMNS = "f.id, f.path, f.name, f.title, f.type, f.ext, f.source, f.dir, f.tags, f.author, f.url, f.lic, f.grp, f.lic_note, f.seconds, f.size, f.mtime"


def match(words: str) -> str:
    """FTS: every word, as the beginning of a word."""
    some = re.findall(r"\w+", words.lower().replace("_", " "))[:12]
    return " AND ".join(f'"{w}"*' for w in some)


def label(r) -> str:
    return line(r["title"] or r["name"], 90)


def credit(r) -> str:
    return line(f"\"{r['title'] or r['name']}\"{' by ' + r['author'] if r['author'] else ''}{', ' + r['url'] if r['url'] else ''} ({r['lic'] or 'licence unknown'})", 400)


def shape(app) -> list[str]:
    """What Foley's database lacks of what these tools read."""
    names = list(NEEDS)
    found = ask(app, *((f"PRAGMA table_info({t})", ()) for t in names))
    return [f"Foley's database has no {t}.{c}" for t, rows in zip(names, found) for c in NEEDS[t] if c not in {r["name"] for r in rows}]


def listed(app, kind="any", words=None, every=False) -> list:
    """Foley's sounds, of equal files only the leading one (every: all of them). With words: only those, the best match first."""
    cond, args = ("f.type IN ('sound','music')", []) if kind == "any" else ("f.type=?", [kind])
    if words is None:
        rows, = ask(app, (f"SELECT {COLUMNS}, 0 AS rank FROM files f WHERE f.hidden=0 AND {cond}{'' if every else ' AND f.lead=1'} ORDER BY f.id", args))
    else:
        rows, = ask(app, (f"SELECT {COLUMNS}, bm25(words,10,6,4,2,1) AS rank FROM words w JOIN files f ON f.id=w.rowid WHERE words MATCH ? AND f.hidden=0 AND f.lead=1 AND {cond} ORDER BY rank, f.id", [words, *args]))
    return rows


def with_words(app, words: str) -> set[int]:
    rows, = ask(app, ("SELECT rowid FROM words WHERE words MATCH ?", (words or '""',)))
    return {r[0] for r in rows}


def sums(app, paths: list[str]) -> dict:
    """{path: sha1 of the whole file} for the files Foley has looked into that far."""
    rows, = ask(app, (f"SELECT path, size, sha1 FROM hashes WHERE path IN ({','.join('?' * len(paths) * 2)})", [*paths, *(p + "*" for p in paths)]))
    return {os.path.normcase(r["path"].rstrip("*")): r["sha1"] for r in rows if r["path"].endswith("*") or r["size"] <= HEAD}


def pictured(app, words: str, kinds: list[str], good_only: bool, limit: int, skip: int) -> tuple[int, list, int]:
    """(how many fit, this part of them with their pictures, how many there are with every licence)"""
    kind = f"f.type IN ({','.join('?' * len(kinds))}) AND f.hidden=0 AND f.lead=1"
    grp, good = (f" AND f.grp IN ({','.join('?' * len(GOOD))})", GOOD) if good_only else ("", ())
    frm = f"FROM words w JOIN files f ON f.id=w.rowid LEFT JOIN files p ON p.id=f.pic LEFT JOIN files q ON q.id=f.packpic WHERE words MATCH ? AND {kind}"
    n, rows, every = ask(app, (f"SELECT count(*) {frm}{grp}", [words, *kinds, *good]),
                         (f"SELECT {COLUMNS}, f.width, f.height, p.path AS pic, q.path AS packpic {frm}{grp} ORDER BY (f.type='model' AND f.pic IS NULL), bm25(words,10,6,4,2,1), f.id LIMIT ? OFFSET ?", [words, *kinds, *good, limit, skip]),
                         (f"SELECT count(*) {frm}", [words, *kinds]))
    return n[0][0], rows, every[0][0]


def used(app, ids: list[int]) -> dict:
    out: dict = {}
    for i in range(0, len(ids), 400):
        part = ids[i:i + 400]
        rows, = ask(app, (f"SELECT file, project, path, kind FROM uses WHERE file IN ({','.join('?' * len(part))}) ORDER BY project", part))
        for r in rows:
            out.setdefault(r["file"], []).append({"project": r["project"], "path": r["path"], "kind": r["kind"]})
    return out


def _beside(p: Path) -> dict | None:
    """What sound_edit once wrote beside this file."""
    own, got = Path(SOURCES), []
    for q in sorted(p.parent.glob(f"{own.stem}*{own.suffix}"), key=lambda q: (len(q.name), q.name)):
        try:
            d = json.loads(_read(q))
        except (OSError, ValueError, RecursionError) as e:
            raise Refused(f"{q.as_posix()} can't be read ({type(e).__name__}), so the licence of {p.name} isn't known. Put that file right first.") from None
        files = d.get("files") if isinstance(d, dict) else None
        r = files.get(p.name) if isinstance(files, dict) else None
        if isinstance(r, dict) and isinstance(r.get("from"), list):
            got.append(r)
    # more than one list names it (older versions began a new one each time): the strictest counts, else the newest
    return next((r for r in got if any(isinstance(s, dict) and str(s.get("may_be_used", "")).startswith("no") for s in r["from"])), got[-1] if got else None)


def sound(app, v: str, any_licence=True) -> dict:
    """A sound a session names: Foley's number, or a path. {"path", "name", "id", "grp", "may", "from": [where it comes from]}"""
    v = v.strip()
    if re.fullmatch(r"\d{1,9}", v):
        rows, = ask(app, (f"SELECT {COLUMNS} FROM files f WHERE f.id=? AND f.hidden=0", (int(v),)))
        if not rows:
            raise Refused(f"Foley has nothing with the number {v}. Its numbers change when it scans again: search for it.")
    else:
        rows, = ask(app, (f"SELECT {COLUMNS} FROM files f WHERE f.path=? AND f.hidden=0", (str(Path(v)),)))
    if rows:
        r = rows[0]
        if r["type"] not in HEARD:
            raise Refused(f"{label(r)} is a {r['type']}, not a sound.")
        if not under(r["path"], sources(app)):
            raise Refused(f"{label(r)} lies outside Foley's sources.")
        if not os.path.isfile(r["path"]):
            raise Refused(f"{label(r)} is not there any more. Foley has to scan again.")
        if r["grp"] not in GOOD and not any_licence:
            raise Refused(f"{label(r)} may not be used: {MAY.get(r['grp'], MAY['unknown'])[4:]}. any_licence: true takes it all the same, for a draft; the result is marked.")
        return {"path": r["path"], "name": label(r), "id": r["id"], "grp": r["grp"], "may": MAY.get(r["grp"], MAY["unknown"]), "foley": True,
                "from": [{"name": label(r), "source": r["source"], "author": r["author"], "link": r["url"], "licence": r["lic"] or "unknown", "may_be_used": MAY.get(r["grp"], MAY["unknown"]), "file": r["path"]}]}
    p = folders.read_path(v, ENDINGS)
    old = _beside(p)
    if old:
        some = old["from"]
        bad = [s for s in some if isinstance(s, dict) and str(s.get("may_be_used", "")).startswith("no")]
    else:
        copy, = ask(app, (f"SELECT {COLUMNS} FROM uses u JOIN files f ON f.id=u.file WHERE u.path=? LIMIT 1", (str(p),)))
        some = [{"name": label(r), "source": r["source"], "author": r["author"], "link": r["url"], "licence": r["lic"] or "unknown", "may_be_used": MAY.get(r["grp"], MAY["unknown"]), "file": r["path"]} for r in copy]
        bad = [s for s in some if s["may_be_used"].startswith("no")]
        some = some or [{"name": p.name, "source": "not in Foley", "licence": "not known here", "may_be_used": "ask who made or added it", "file": p.as_posix()}]
    if bad and not any_licence:
        raise Refused(f"{p.name} was made from something that may not be used ({line(bad[0].get('name'), 80)}). any_licence: true takes it all the same, for a draft.")
    return {"path": str(p), "name": p.name, "id": None, "grp": "", "may": some[0]["may_be_used"] if len(some) == 1 else "see where it comes from", "foley": False, "from": some}


def note_sources(folder: Path, made: dict) -> str:
    """Writes beside the results what they were made from. made: {file name: {"how", "from"}}"""
    try:
        with Turn(place() / "notes" / hashlib.sha1(os.path.normcase(os.path.realpath(folder)).encode("utf-8")).hexdigest()):
            return _note(folder, made)
    except (Refused, OSError) as e:
        why = str(e) if isinstance(e, Refused) else e.strerror or type(e).__name__
        left = folders.take_back(folder / n for n in made)  # a sound without its papers would later pass as one nobody knows
        raise Refused(f"Where the sounds come from could not be written into {(folder / SOURCES).as_posix()}: {why} "
                      + (f"These are there without it, don't use them: {', '.join(left[:5])}." if left else "So nothing new was left there. Call the tool again.")) from None


def _note(folder: Path, made: dict) -> str:
    p, old = folder / SOURCES, {}
    while os.path.lexists(p):  # a file of another kind keeps its name and content; the next name is used, always the same one
        try:
            d = json.loads(_read(p)) if p.is_file() else None
        except (ValueError, RecursionError):
            d = None
        if isinstance(d, dict) and isinstance(d.get("files"), dict):
            old = d["files"]
            break
        p = _next(p)
    d = {"about": "Where the sounds in this folder come from, and their licences. Written by Overarch's sound tools.",
         "files": {**old, **{k: {**v, "made": time.strftime("%Y-%m-%d")} for k, v in made.items()}}}
    return folders.write(p, json.dumps(d, ensure_ascii=False, indent=1) + "\n", overwrite=p.is_file())["path"]


def _next(p: Path) -> Path:
    n = int(p.stem.rsplit("-", 1)[1]) + 1 if p.name != SOURCES else 2
    return p.with_name(f"{Path(SOURCES).stem}-{n}{p.suffix}")


def _read(p: Path) -> str:
    for left in range(20, -1, -1):
        try:
            return p.read_text("utf-8")
        except PermissionError:  # Windows refuses it while another program has the file for itself
            if not left:
                raise
            time.sleep(0.05)


# ---- what was measured -----------------------------------------------------------------------------------------------------
def place() -> Path:
    p = folders.store() / "foley"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _db() -> sqlite3.Connection:
    try:
        db = sqlite3.connect(place() / "sounds.db", timeout=15)
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("CREATE TABLE IF NOT EXISTS sounds(key TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, at REAL, v INTEGER, m TEXT, error TEXT) WITHOUT ROWID")
        return db
    except (sqlite3.Error, OSError) as e:
        raise Refused(f"The list of measured sounds can't be opened ({type(e).__name__}).") from None


VERSION = 1  # raise it when foley_measure.py measures differently: everything is measured again then


def key(p: str) -> str:
    return os.path.normcase(os.path.abspath(p))


def keep(rows: list[dict]) -> None:
    """Rows of the child: path, size, mtime and m, or error."""
    db = _db()
    try:
        with db:
            for r in rows:
                if "error" in r:
                    try:
                        st = os.stat(r["path"])
                    except FileNotFoundError:   # a file that is gone needs no entry
                        continue
                    r = {**r, "size": st.st_size, "mtime": st.st_mtime_ns}
                db.execute("INSERT OR REPLACE INTO sounds VALUES(?,?,?,?,?,?,?)", (key(r["path"]), r["size"], r["mtime"], time.time(), VERSION,
                                                                               json.dumps(r["m"]) if "m" in r else None, r.get("error")))
    except sqlite3.Error as e:
        raise Refused(f"The measured values could not be kept ({type(e).__name__}).") from None
    finally:
        db.close()


def known() -> dict:
    """{key: (size, mtime, values or None, error)}"""
    if not (folders.store() / "foley" / "sounds.db").is_file():
        return {}
    db = _db()
    try:
        return {k: (size, mtime, json.loads(m) if m else None, e) for k, size, mtime, m, e in db.execute("SELECT key, size, mtime, m, error FROM sounds WHERE v=?", (VERSION,))}
    except (sqlite3.Error, ValueError):
        raise Refused("The list of measured sounds can't be read right now.") from None
    finally:
        db.close()


def fresh(r, have: dict):
    """The row of `known` for a file of Foley's list if the file is still the one that was measured."""
    k = have.get(key(r["path"]))
    return k if k and k[0] == r["size"] and k[1] == r["mtime"] else None


def hold():
    """The open lock file while this process is the one that fills the list, else None. Windows frees it with the process."""
    f = open(place() / "filling.lock", "a+b")
    try:
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        return f
    except PermissionError:
        f.close()
        return None


# ---- the audio that is in Roblox already -----------------------------------------------------------------------------------
_seen: dict = {}


def uploads(app) -> tuple[list[dict], str]:
    """(every uploaded sound in the toolkit's list, each id once; what could not be read of it)"""
    p = catalogue(app, UPLOADED)
    if p is None or not p.is_file():
        raise Refused("The list of uploads (rbx-toolkit's registry.jsonl) is not where Foley's settings say.")
    st = p.stat()
    stamp = (str(p), st.st_size, st.st_mtime_ns)
    if _seen.get("stamp") != stamp:
        out: dict = {}
        bad = 0
        with open(p, encoding="utf-8", errors="replace") as f:
            for x in f:
                if '"audio"' not in x:
                    continue
                try:
                    d = json.loads(x)
                except ValueError:
                    bad += 1
                    continue
                if not isinstance(d, dict) or d.get("kind") != "audio" or not re.fullmatch(r"\d{3,20}", str(d.get("asset_id") or "")):
                    continue
                up = (d.get("meta") or {}).get("upload") or {} if isinstance(d.get("meta"), dict) else {}
                where = str(d.get("path") or "")
                out[str(d["asset_id"])] = {"id": str(d["asset_id"]), "name": line(up.get("name") or d.get("title") or Path(where).stem, 100), "path": where, "sha1": str(d.get("sha1") or ""),
                                           "at": str(up.get("at") or d.get("at") or ""), "state": line(up.get("moderation") or "unknown", 30), "group": str(up.get("group") or ""),
                                           "games": [str(g) for g in d.get("games") or []][:10]}
        _seen.update(stamp=stamp, rows=list(out.values()), note=f"{bad} line{'s' if bad > 1 else ''} about a sound in the list of uploads can't be read, so an upload may be missing here." if bad else "")
    return _seen["rows"], _seen["note"]


def sha1(p: str) -> str:
    h = hashlib.sha1()
    with open(p, "rb") as f:
        while b := f.read(1 << 20):
            h.update(b)
    return h.hexdigest()


# ---- the moments of a game ---------------------------------------------------------------------------------------------------
def gaps_file(game: str) -> Path:
    name = re.sub(r"[^a-z0-9]+", "-", game.lower()).strip("-")
    if not name:
        raise Refused("The game's name needs a letter or a number in it.")
    return place() / "gaps" / f"{name[:60]}.json"


def gaps(game: str) -> dict:
    p = gaps_file(game)
    if not p.is_file():
        return {"game": game, "moments": {}}
    try:
        d = json.loads(p.read_text("utf-8"))
        d["moments"].items()
        return d
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise Refused(f"{p.as_posix()} is damaged, so nothing was changed. Look at it and put it right, or move it away.") from None


def write_own(p: Path, d) -> None:
    """A file of the tools' own store, in one go."""
    p.parent.mkdir(parents=True, exist_ok=True)
    part = p.with_name(f"{p.name}.{os.urandom(3).hex()}.part")
    part.write_text(json.dumps(d, ensure_ascii=False, indent=1) + "\n", "utf-8")
    for i in range(20):
        try:
            os.replace(part, p)
            return
        except PermissionError:   # Windows refuses it while another process has the file open
            time.sleep(0.05)
    part.unlink(missing_ok=True)
    raise Refused(f"{p.as_posix()} could not be written: another program holds it.")


class Turn:
    """One writer at a time for a file of the own store."""

    def __init__(self, p: Path):
        self.p = p.with_suffix(".lock")

    def __enter__(self):
        self.p.parent.mkdir(parents=True, exist_ok=True)
        self.f = open(self.p, "a+b")
        for _ in range(100):
            try:
                self.f.seek(0)
                msvcrt.locking(self.f.fileno(), msvcrt.LK_NBLCK, 1)
                return self
            except PermissionError:
                time.sleep(0.05)
        self.f.close()
        raise Refused("Another session is writing that list right now. Try again.")

    def __exit__(self, *_):
        self.f.close()
