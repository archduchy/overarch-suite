"""The scan worker: python -m app.scan --settings S --data D. A process of its own at low priority, started by the
Scan button only. It says what it does as JSON lines, stops when its input says "stop" or closes (so it never outlives
the window), and saves in small steps: the next scan carries on. It only reads outside the data folder."""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import config, licenses, store
from .config import LOW, ONLINE, SKIP_IN_PROJECTS, inside, is_link, leads_away, norm, whole_name

NO_WINDOW = 0x08000000
HEAD = 65536
PROJECT_LIMIT = 150_000  # files per project looked through for copies
SLOW_TRIES = 3  # scans that try a sound whose reading takes too long, before it counts as one that can't be read
AGAIN = 24 * 3600  # seconds until such a sound gets one more try
MUSIC = re.compile(r"(?:^|[^a-z])(music|songs?|soundtracks?|bgm|nihilore)(?:[^a-z]|$)")
NO_MUSIC = re.compile(r"(?<![a-z])(sfx|fx|sound[ _-]?effects?|foley)(?![a-z])")  # such a folder in a library called "Music" holds sounds
IMAGE_KIND = (("icon", re.compile(r"(?:^|[^a-z])icons?(?:[^a-z]|$)")), ("texture", re.compile(r"(?:^|[^a-z])textures?(?:[^a-z]|$)")),
              ("effect", re.compile(r"(?:^|[^a-z])(flipbooks?|effects?|vfx|particles?)(?:[^a-z]|$)")))
FORMAT_FOLDER = re.compile(r"^(fbx|obj|glb|gltf|dae|collada|stl|blends?)(?:[^a-z].*)?$")
ORDER = {e: i for i, e in enumerate((".glb", ".gltf", ".fbx", ".obj", ".blend", ".dae", ".stl"))}
MEDIA = store.SOUND | store.IMAGE | store.MODEL | store.OTHER


class Stopped(Exception):
    pass


def guess(rel_dir: str, ext: str, top: str = "") -> str:
    """The type, from the file's ending and the folders it lies in (the nearest folder that says something counts). top: the
    library folder itself, which counts last, by its own name."""
    parts = [p for p in rel_dir.lower().split("\\") if p][::-1]
    own = [whole_name(top).lower()] if top else []
    if ext in store.SOUND:
        return "music" if any(MUSIC.search(p) for p in (parts if any(NO_MUSIC.search(p) for p in parts) else parts + own)) else "sound"
    parts += own
    if ext in store.MODEL:
        return "model"
    if ext in store.IMAGE:
        for p in parts:
            for kind, rx in IMAGE_KIND:
                if rx.search(p):
                    return kind
    return "other"


def writable(name: str) -> bool:
    """False for a name with half a sign in it: Windows allows that, a list of names in a file doesn't."""
    try:
        name.encode("utf-8")
        return True
    except UnicodeEncodeError:
        return False


def is_preview(rel_dir: str, name: str) -> bool:
    """Pictures of something else in the same pack: shown with that, not found on their own."""
    n = name.lower()
    return n == "preview.png" or n.endswith(".preview.png") or (n.endswith(".png") and rel_dir.lower().rsplit("\\", 1)[-1] == "previews")


def wav(path: str) -> tuple:
    """(seconds, "44.1 kHz, stereo, 24-bit") from the file's header, None when it is not a plain WAV."""
    with open(path, "rb") as f:
        head = f.read(12)
        big = head[:4] == b"RF64"
        if len(head) < 12 or not (head[:4] == b"RIFF" or big) or head[8:12] != b"WAVE":
            return None
        fmt, long, size = None, 0, os.fstat(f.fileno()).st_size
        for _ in range(200):
            h = f.read(8)
            if len(h) < 8:
                return None
            cid, n = h[:4], struct.unpack("<I", h[4:])[0]
            if cid == b"fmt ":
                fmt = struct.unpack("<HHIIHH", f.read(16))
                n -= 16
            elif cid == b"ds64":
                long = struct.unpack("<QQ", f.read(16))[1]
                n -= 16
            elif cid == b"data":
                if not fmt or not fmt[3]:
                    return None
                n = long if big and n == 0xFFFFFFFF else n
                n = min(n, size - f.tell())
                return round(n / fmt[3], 3), licenses.sound_format(fmt[2], fmt[1], fmt[5])
            f.seek(n + (n & 1), 1)
    return None


def probe(path: str) -> tuple:
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
                        "stream=sample_rate,channels:format=duration", "-of", "json", "-i", "file:" + path],
                       capture_output=True, timeout=60, creationflags=NO_WINDOW | LOW, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise ValueError("ffprobe cannot read it: " + r.stderr.decode("utf-8", "replace").strip()[-300:])
    d = json.loads(r.stdout or b"{}")
    s = (d.get("streams") or [{}])[0]
    return licenses.number((d.get("format") or {}).get("duration")), licenses.sound_format(s.get("sample_rate"), s.get("channels"), None)


class Scan:
    def __init__(self, cfg: dict, data: Path, say=lambda d: None, log=lambda t: None):
        self.cfg, self.say_raw, self.log = cfg, say, log
        self.db = store.open_or_rebuild(Path(data), log)
        self.stop = threading.Event()
        self.last = 0.0
        self.changed = 0
        self.problems: list[str] = []
        self.away: list[str] = []  # folders that could not be looked into: what is known of their files stays as it is
        self.pool = ThreadPoolExecutor(8)  # reading is mostly waiting: for the disk, or behind a render for a free core
        self.run_no = int(store.meta(self.db, "run", 0) or 0) + 1

    def say(self, text: str, done=0, total=0, now=False) -> None:
        if self.stop.is_set():
            raise Stopped
        t = time.monotonic()
        if now or t - self.last > 0.25:
            self.last = t
            self.say_raw({"text": text, "done": done, "total": total})

    def run(self) -> dict:
        t0 = time.time()
        db = self.db
        try:
            with db:
                store.set_meta(db, "run", self.run_no)
                store.set_meta(db, "open", "1")
            papers = self.walk()
            self.read_details()
            self.catalogues(papers)
            self.projects()
            with db:
                store.set_meta(db, "open", "")
                store.set_meta(db, "scanned", time.time())
                store.set_meta(db, "problems", json.dumps(self.problems))
            for p in self.problems:
                self.log(p)
            db.execute("PRAGMA optimize")
            return {"end": "done", "changed": self.changed, "problems": self.problems, "seconds": round(time.time() - t0, 1)}
        except Stopped:
            db.rollback()
            return {"end": "stopped", "changed": self.changed, "problems": self.problems}
        finally:
            self.pool.shutdown(cancel_futures=True)
            db.close()

    # ---- 1: which files are there ------------------------------------------------------------------------------------
    def walk(self) -> list[str]:
        db, papers, taken = self.db, [], set()
        for s in self.cfg["sources"]:
            root = s["folder"]
            self.say(f"Looking through {s['name']}", now=True)
            if not os.path.isdir(root):
                self.problems.append(f"{s['name']}: the folder is not there ({root}). What was found before stays listed.")
                self.away.append(norm(root))
                continue
            old = {r["path"].lower(): (r["id"], r["size"], r["mtime"], r["source"]) for r in db.execute(
                "SELECT id, path, size, mtime, source FROM files WHERE source=?", (s["id"],))}
            seen, bad, new, stack, n = set(), [], [], [root], 0
            online = odd = 0
            while stack:
                folder = stack.pop()
                try:
                    entries = list(os.scandir(folder))
                except OSError as e:
                    bad.append(folder.lower())
                    self.away.append(norm(folder))
                    self.problems.append(f"{s['name']}: {folder} cannot be opened ({e.strerror}).")
                    continue
                for e in entries:
                    unread: list[str] = []
                    if is_link(e, unread):
                        if unread:
                            self.problems.append(f"{s['name']}: {unread[0]} cannot be looked at.")
                            bad.append(e.path.lower())
                            self.away.append(norm(e.path))
                            seen.add(e.path.lower())
                        continue
                    st = e.stat(follow_symlinks=False)
                    far = st.st_file_attributes & ONLINE  # only in the cloud: looking into it would fetch it
                    if e.is_dir(follow_symlinks=False):
                        if e.name.lower() in s["skip"]:
                            continue
                        if far:
                            online += 1
                            bad.append(e.path.lower())
                            self.away.append(norm(e.path))
                        else:
                            stack.append(e.path)
                        continue
                    ext = os.path.splitext(e.name)[1].lower()
                    if licenses.is_paper(e.name) and not far:
                        papers.append(e.path)
                    if ext not in MEDIA:
                        continue
                    key = e.path.lower()
                    if key in taken:
                        continue
                    taken.add(key)
                    was = old.get(key)
                    seen.add(key)
                    if far:  # one that is listed already stays as it is
                        online += 1
                        continue
                    if not e.path.isprintable() and not writable(e.path):
                        odd += 1
                        continue
                    n += 1
                    if not was or was[1] != st.st_size or was[2] != st.st_mtime_ns:
                        rel = os.path.dirname(e.path)[len(root):].strip("\\")
                        new.append((e.path, s["id"], rel, e.name, ext, guess(rel, ext, root), st.st_size, st.st_mtime_ns, int(is_preview(rel, e.name))))
                self.say(f"Looking through {s['name']}: {n:,} files", n)
            if online:
                self.problems.append(f"{s['name']}: {online:,} {'file or folder is' if online == 1 else 'files or folders are'} only online and not looked at.")
            if odd:
                self.problems.append(f"{s['name']}: {odd:,} {'file has a name' if odd == 1 else 'files have names'} that cannot be kept, so {'it is' if odd == 1 else 'they are'} not listed.")
            if new:
                with db:  # so a scan stopped before the licenses are matched does that next time
                    store.set_meta(db, "papers", "")
            for i in range(0, len(new), 500):
                self.say(f"Adding {s['name']}", i, len(new))
                with db:
                    for row in new[i:i + 500]:
                        self._add(row)
            gone = [v[0] for k, v in old.items() if k not in seen and not any(k.startswith(b + "\\") for b in bad)]
            self.changed += len(new) + len(gone)
            with db:
                if gone:  # another format of a model may have to stand for it now
                    store.set_meta(db, "papers", "")
                self._drop(gone)
        ids = [s["id"] for s in self.cfg["sources"]]
        with db:
            self._drop([r[0] for r in db.execute(f"SELECT id FROM files WHERE source NOT IN ({','.join('?' * len(ids))})", ids)])
        return papers

    def _add(self, row: tuple) -> None:
        db = self.db
        db.execute("INSERT INTO files(path, source, dir, name, ext, type, size, mtime, hidden) VALUES(?,?,?,?,?,?,?,?,?) "
                   "ON CONFLICT(path) DO UPDATE SET source=excluded.source, dir=excluded.dir, name=excluded.name, ext=excluded.ext, "
                   "type=excluded.type, size=excluded.size, mtime=excluded.mtime, hidden=excluded.hidden, read=0, "
                   "seconds=NULL, width=NULL, height=NULL, audio=NULL", row)
        fid = db.execute("SELECT id FROM files WHERE path=?", (row[0],)).fetchone()[0]
        if not db.execute("SELECT 1 FROM words WHERE rowid=?", (fid,)).fetchone():
            db.execute("INSERT INTO words(rowid, title, name, tags, folder, author) VALUES(?,'',?,'',?,'')",
                       (fid, store.split(row[3]), store.split(row[2])))

    def _drop(self, ids: list[int]) -> None:
        for i in ids:
            self.db.execute("DELETE FROM words WHERE rowid=?", (i,))
            self.db.execute("DELETE FROM uses WHERE file=?", (i,))
            self.db.execute("DELETE FROM files WHERE id=?", (i,))

    # ---- 2: lengths and sizes ----------------------------------------------------------------------------------------
    def read_details(self) -> None:
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = None  # only the header is read here
        db = self.db
        no_probe = []
        key = lambda r: f"{r['path']}|{r['mtime']}"  # with the time, so a changed file starts at none again
        given = json.loads(store.meta(db, "given", "{}"))  # when a sound was given up because reading it took too long
        due = {k for k, t in given.items() if not 0 <= time.time() - t < AGAIN}
        with db:
            for k in due:
                path, mtime = k.rsplit("|", 1)
                db.execute("UPDATE files SET read=0 WHERE path=? AND mtime=?", (path, int(mtime)))
        todo = db.execute("SELECT id, path, ext, mtime FROM files WHERE read=0 ORDER BY id").fetchall()
        unread = {key(r) for r in todo}
        slow = {k: n for k, n in json.loads(store.meta(db, "slow", "{}")).items() if k in unread}  # how often reading it took too long
        slow.update({k: SLOW_TRIES - 1 for k in due & unread})
        there = {key(r) for r in db.execute("SELECT path, mtime FROM files WHERE read=1")} if given else set()
        given = {k: t for k, t in given.items() if k in there or k in due & unread}

        def keep():
            store.set_meta(db, "slow", json.dumps(slow))
            store.set_meta(db, "given", json.dumps(given))
        with db:
            keep()

        def one(r):
            sec = fmt = w = h = None
            if self.stop.is_set():
                return None
            try:
                if r["ext"] == ".wav":
                    sec, fmt = wav(r["path"]) or (None, None)
                if r["ext"] in store.SOUND and sec is None and not no_probe:
                    sec, fmt = probe(r["path"])
                elif r["ext"] in store.IMAGE and r["ext"] != ".svg":
                    with Image.open(r["path"]) as im:
                        w, h = im.size
                slow.pop(key(r), None)
                given.pop(key(r), None)
            except FileNotFoundError:
                if r["ext"] in store.SOUND and os.path.exists(r["path"]):
                    no_probe.append(1)
            except subprocess.TimeoutExpired:
                times = slow[key(r)] = slow.get(key(r), 0) + 1
                self.log(f"{r['path']}: reading it took too long ({times} of {SLOW_TRIES})")
                if times < SLOW_TRIES:
                    return None
                del slow[key(r)]
                given[key(r)] = time.time()
            except Exception as e:  # damaged or of an unknown kind: it stays listed without its size
                self.log(f"{r['path']}: {type(e).__name__}: {e}")
            if no_probe and sec is None and r["ext"] in store.SOUND:
                return None  # read by the scan after ffmpeg is back
            return sec, fmt, w, h, r["id"]

        for i in range(0, len(todo), 160):
            self.say("Reading lengths and sizes", i, len(todo))
            out = [x for x in self.pool.map(one, todo[i:i + 160]) if x]
            with db:
                db.executemany("UPDATE files SET seconds=?, audio=?, width=?, height=?, read=1 WHERE id=?", out)
                keep()
        if no_probe:
            self.problems.append("ffmpeg was not found, so the length of some sounds is missing.")

    # ---- 3: licenses, titles, tags, model groups ---------------------------------------------------------------------
    def catalogues(self, papers: list[str]) -> None:
        db = self.db
        self.say("Reading catalogues and licenses", now=True)
        cats = [v for k, v in self.cfg["catalogues"].items() if not k.endswith("_root")]
        sign = hashlib.sha1(repr((licenses.VERSION, [(s["id"], s["folder"]) for s in self.cfg["sources"]],
                                  sorted((p, stamp(p)) for p in papers + cats))).encode()).hexdigest()
        if sign == store.meta(db, "papers"):
            self.problems += json.loads(store.meta(db, "paper_problems", "[]"))
            return
        with db:  # stopped from here on: the next scan reads them again
            store.set_meta(db, "papers", "")
        p = licenses.Papers(papers, self.cfg["catalogues"], self.log)
        roots = {s["id"]: s["folder"] for s in self.cfg["sources"]}
        cols = "title, tags, author, url, lic, grp, lic_from, lic_note, others, sheet, type"
        rows = db.execute(f"SELECT id, path, source, dir, name, ext, seconds, audio, {cols} FROM files").fetchall()
        todo = []
        for i, r in enumerate(rows):
            self.say("Matching licenses", i, len(rows))
            if self.away and any(inside(r["path"], x) for x in self.away):
                continue
            a = p.answer(r["path"], roots.get(r["source"], r["path"]))
            typ = guess(r["dir"], r["ext"], roots.get(r["source"], ""))
            if typ == "sound" and "music" in a["tags"] and (r["seconds"] or a["seconds"] or 0) >= 20:
                typ = "music"
            now = (a["title"], "|".join(a["tags"]), a["author"], a["url"], a["lic"], a["grp"], a["from"], a["note"], "\n".join(a["others"]),
                   a["sheet"], typ)
            if now != tuple(r)[8:] or (r["seconds"] is None and a["seconds"]):
                todo.append((r, a, now))
        games = self._games(p.games)
        for i in range(0, len(todo), 500):
            self.say("Saving titles, tags and licenses", i, len(todo))
            with db:
                for r, a, now in todo[i:i + 500]:
                    db.execute(f"UPDATE files SET ({cols}) = (?,?,?,?,?,?,?,?,?,?,?), seconds=coalesce(seconds, ?), audio=coalesce(nullif(audio,''), ?)"
                               " WHERE id=?", now + (a["seconds"], a["audio"], r["id"]))
                    db.execute("DELETE FROM words WHERE rowid=?", (r["id"],))
                    db.execute("INSERT INTO words(rowid, title, name, tags, folder, author) VALUES(?,?,?,?,?,?)",
                               (r["id"], store.split(a["title"]), store.split(r["name"]), " ".join(a["tags"]), store.split(r["dir"]), a["author"]))
        self.group(rows)
        with db:
            db.execute("DELETE FROM uses WHERE kind='registry'")
            by = {norm(r["path"]): r["id"] for r in rows}
            for path, names in games.items():
                if path in by:
                    for g in names:
                        db.execute("INSERT OR IGNORE INTO uses VALUES(?,?,'','registry')", (by[path], g))
            store.set_meta(db, "paper_problems", json.dumps(p.problems))
            store.set_meta(db, "papers", sign)
        self.problems += p.problems

    def _games(self, games: dict) -> dict:
        plain = lambda t: re.sub(r"[^a-z0-9]", "", t.lower())
        known = {plain(x["name"]): x["name"] for x in config.projects(self.cfg)}
        return {k: {known.get(plain(g), g) for g in v} for k, v in games.items()}

    def group(self, rows) -> None:
        """One result per model, whatever number of formats it comes in, and the picture its pack has of it."""
        self.say("Grouping models", now=True)
        groups, pictures = {}, {}
        for r in rows:
            where = (r["source"] + "\\" + r["dir"]).lower().rstrip("\\")
            if r["ext"] in store.MODEL:
                parts = [x for x in where.split("\\") if not FORMAT_FOLDER.match(x)]
                groups.setdefault("\\".join(parts) + "|" + os.path.splitext(r["name"])[0].lower(), []).append((r, parts))
            elif r["ext"] in (".png", ".jpg", ".webp"):
                pictures[where + "\\" + r["name"].lower()] = r["id"]
        out = []
        for key, items in groups.items():
            stem = key.rsplit("|", 1)[1]
            pic = pack = None
            for r, parts in items:
                up = (r["source"] + "\\" + r["dir"]).lower().rstrip("\\").split("\\")
                for n in range(len(up), max(1, len(up) - 5), -1):  # never the source folder's own neighbours
                    at = "\\".join(up[:n])
                    pic = pic or next((pictures[x] for x in (f"{at}\\previews\\{stem}.png", f"{at}\\isometric\\{stem}_ne.png",
                                                             f"{at}\\isometric\\{stem}_se.png", f"{at}\\side\\{stem}.png",
                                                             f"{at}\\{stem}.preview.png") if x in pictures), None)
                    if n > 1:
                        pack = pack or next((pictures[x] for x in (f"{at}\\preview.png", f"{at}\\preview.jpg", f"{at}\\sample.png",
                                                                   f"{at}\\contents.png") if x in pictures), None)
            items.sort(key=lambda x: (ORDER.get(x[0]["ext"], 9), len(x[0]["dir"]), x[0]["path"]))
            out += [(key, int(i == 0), pic, pack, r["id"]) for i, (r, _) in enumerate(items)]
        with self.db:
            self.db.execute("UPDATE files SET gkey='', lead=1, pic=NULL, packpic=NULL WHERE gkey<>'' AND type<>'model'")
            self.db.executemany("UPDATE files SET gkey=?, lead=?, pic=?, packpic=? WHERE id=?", out)

    # ---- 4: which projects have a copy -------------------------------------------------------------------------------
    def projects(self) -> None:
        db = self.db
        mine: dict[int, list] = {}
        for r in db.execute("SELECT id, path, size, mtime FROM files WHERE hidden=0 AND size>0"):
            mine.setdefault(r["size"], []).append(r)
        roots = [norm(s["folder"]) for s in self.cfg["sources"]]
        unread: list[str] = []
        left: list[tuple] = []
        names = config.projects(self.cfg, unread, left)
        if self.cfg["projects_in"] and not os.path.isdir(self.cfg["projects_in"]):
            self.problems.append(f"The projects folder is not there ({self.cfg['projects_in']}).")
            return
        if unread:  # without the whole list, what is known of copies stays
            self.problems.append(f"The projects folder cannot be read ({unread[0]}).")
            return
        for name, why in left:  # what is known of its copies stays
            self.problems.append(f"{name} in the projects folder cannot be looked at ({why}), so it was not checked for copies.")
        limits = json.loads(store.meta(db, "limits", "{}"))  # projects with too many files -> how many were checked
        for n, p in enumerate(names):
            self.say(f"Looking for copies in {p['name']}", n, len(names), now=True)
            found, todo, count, unread = [], [p["folder"]], 0, []
            while todo and count < PROJECT_LIMIT:  # nearest folders first, so a limit leaves out the deepest ones
                part, todo = todo[:64], todo[64:]
                for media, folders, seen in self.pool.map(lambda f: look(f, unread), part):
                    found += [x for x in media if x[1] in mine]
                    todo += [f for f in folders if norm(f) not in roots]
                    count += seen
                self.say(f"Looking for copies in {p['name']}: {count:,} files", n, len(names))
            uses = set()
            for x in unread:
                self.log(x)
            if unread:
                what = "1 folder or file" if len(unread) == 1 else f"{len(unread):,} folders or files"
                self.problems.append(f"{p['name']}: {what} cannot be opened, so \"Used in\" may miss some there.")
            for i in range(0, len(found), 200):
                self.say(f"Comparing files of {p['name']}: {i:,} of {len(found):,}", n, len(names))
                part = found[i:i + 200]
                known = self._hashes([(f, s, m) for f, s, m in part] + [(r["path"], s, r["mtime"]) for s in {x[1] for x in part} for r in mine[s]], False)
                pairs = [(f, r) for f in part for r in mine[f[1]] if known.get(f[0]) and known.get(r["path"]) == known[f[0]]]
                big = [(f, r) for f, r in pairs if f[1] > HEAD]
                if big:
                    whole = self._hashes([f for f, _ in big] + [(r["path"], r["size"], r["mtime"]) for _, r in big], True)
                    pairs = [(f, r) for f, r in pairs if f[1] <= HEAD or whole.get(f[0]) and whole[f[0]] == whole.get(r["path"])]
                uses |= {(r["id"], p["name"], f[0]) for f, r in pairs}
            self.say(f"Comparing files of {p['name']}", n, len(names))  # stopped by now: the list is not whole and is not saved
            with db:
                db.execute("DELETE FROM uses WHERE kind='copy' AND project=?", (p["name"],))
                db.executemany("INSERT OR IGNORE INTO uses VALUES(?,?,?,'copy')", uses)
                was = limits.pop(p["name"], 0)
                if todo:
                    limits[p["name"]] = count
                store.set_meta(db, "limits", json.dumps(limits))
            if todo and not was:
                self.log(f"{p['name']} holds too many files: only the first {count:,} were checked for copies.")
            elif was and not todo:
                self.log(f"{p['name']} no longer holds too many files: all were checked for copies.")
        with db:
            have = [p["name"] for p in names] + [name for name, _ in left]
            store.set_meta(db, "limits", json.dumps({k: v for k, v in limits.items() if k in have}))
            db.execute(f"DELETE FROM uses WHERE kind='copy' AND project NOT IN ({','.join('?' * len(have))})", have)

    def _hashes(self, files: list[tuple], full: bool) -> dict:
        """path -> SHA-1 of its first 64 KB, or of the whole file. Kept with size and time, so each is worked out once."""
        out, todo, end = {}, [], "*" if full else ""  # a name cannot hold a *
        for path, size, mtime in dict.fromkeys(files):
            r = self.db.execute("SELECT sha1 FROM hashes WHERE path=? AND size=? AND mtime=?", (path + end, size, mtime)).fetchone()
            if r:
                out[path] = r[0]
            else:
                todo.append((path, size, mtime))

        def one(x):
            h = hashlib.sha1()
            try:
                if os.stat(x[0]).st_file_attributes & ONLINE:
                    return x, ""
                with open(x[0], "rb") as f:
                    b = f.read(HEAD)
                    while b and not self.stop.is_set():
                        h.update(b)
                        b = f.read(1 << 20) if full else b""
            except OSError as e:
                self.log(f"{x[0]}: cannot be compared ({e.strerror})")
                return x, ""
            return x, "" if self.stop.is_set() else h.hexdigest()
        got = [(x, h) for x, h in self.pool.map(one, todo) if h]
        with self.db:
            self.db.executemany("INSERT OR REPLACE INTO hashes VALUES(?,?,?,?)", [(x[0] + end, x[1], x[2], h) for x, h in got])
        out.update({x[0]: h for x, h in got})
        return out


def look(folder: str, bad: list | None = None) -> tuple[list, list, int]:
    """One project folder: its media files (path, size, time), its folders, how many entries it has. What
    cannot be opened is added to bad."""
    media, folders = [], []
    try:
        entries = list(os.scandir(folder))
    except OSError as e:
        if bad is not None:
            bad.append(f"{folder}: cannot be opened ({e.strerror})")
        return media, folders, 0
    for e in entries:
        try:
            if os.path.splitext(e.name)[1].lower() in MEDIA:
                st = e.stat(follow_symlinks=False)
                if not leads_away(st):
                    media.append((e.path, st.st_size, st.st_mtime_ns))
            elif e.name.lower() not in SKIP_IN_PROJECTS and e.is_dir(follow_symlinks=False) and not is_link(e, bad):
                folders.append(e.path)
        except OSError as x:
            if bad is not None:
                bad.append(f"{e.path}: cannot be opened ({x.strerror})")
    return media, folders, len(entries)


def stamp(p: str) -> tuple:
    try:
        st = os.stat(p)
        return st.st_size, st.st_mtime_ns
    except OSError:
        return (0, 0)


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--settings", required=True)
    a.add_argument("--data", required=True)
    a.add_argument("--alone", action="store_true", help="do not listen for stop on the input (for running it by hand)")
    a = a.parse_args()
    out = open(sys.stdout.fileno(), "w", encoding="utf-8", buffering=1, closefd=False)

    def say(d):
        try:
            out.write(json.dumps(d) + "\n")
        except (OSError, ValueError):
            os._exit(0)  # nobody listens any more: the window is gone
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateMutexW.restype, k.CreateMutexW.argtypes = ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_int, ctypes.c_wchar_p]
    lock = k.CreateMutexW(None, 0, "Local\\Foley.Scan." + hashlib.sha1(norm(a.data).encode()).hexdigest()[:16])
    if not lock or ctypes.get_last_error() == 183:
        say({"end": "busy"})
        return 1
    k.GetCurrentProcess.restype = ctypes.c_void_p
    k.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint]
    k.SetPriorityClass(k.GetCurrentProcess(), LOW)
    logf = Path(a.data) / "scan.log"

    def log(text):
        try:
            if logf.is_file() and logf.stat().st_size > 1_000_000:
                logf.write_text(logf.read_text(encoding="utf-8", errors="replace")[-300_000:], encoding="utf-8")
            with open(logf, "a", encoding="utf-8") as f:
                f.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {text}\n")
        except OSError as e:  # the window keeps what comes here in its own log
            print(f"scan.log cannot be written ({e}): {text}", file=sys.stderr)
    try:
        s = Scan(config.load(Path(a.settings)), Path(a.data), say, log)
    except config.ConfigError as e:
        say({"end": "failed", "say": str(e)})
        return 1
    except Exception as e:
        log(f"{type(e).__name__}: {e}")
        say({"end": "failed", "say": f"The scan could not start: {e}", "damaged": store.broken(e)})
        return 1

    def listen():
        for line in sys.stdin:
            if line.strip() == "stop":
                break
        s.stop.set()
    if not a.alone:
        threading.Thread(target=listen, daemon=True).start()
    try:
        say(s.run())
        return 0
    except Exception as e:
        import traceback
        log(traceback.format_exc())
        say({"end": "failed", "say": f"The scan stopped with an error: {type(e).__name__}: {e}", "damaged": store.broken(e)})
        return 1


if __name__ == "__main__":
    sys.exit(main())
