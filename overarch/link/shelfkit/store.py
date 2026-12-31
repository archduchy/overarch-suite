"""A project's shelf on the disk: files with their versions and where they come from, and the project's colours. Standard library only.

    <project>/project-shelf/          or data/link/shelf/<project>/ when no project folder may be written
        README.txt                    what this is, for a person
        shelf.jsonl                   one line for each version of a thing, and for each fact noted later
        colours.jsonl                 one line for each value a colour or style was given
        pictures/ sheets/ ...         copies: <name>-v<version>.<ending>

Lines are only added. A file that lies in the project is not copied: its line holds its path in the project and its checksum."""
from __future__ import annotations

import hashlib
import json
import msvcrt
import os
import re
import secrets
import shutil
import threading
import time
import unicodedata
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from .. import folders
from ..safe import Refused, inside, line
from ..tastekit.store import _patient

NAME = "project-shelf"
LISTS = ("shelf.jsonl", "colours.jsonl", "references.jsonl", "project.json", "commands.json")
STILL = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tga", ".tif", ".tiff")
KINDS = {  # kind: (its folder, the endings it may have)
    "picture": ("pictures", (*STILL, ".svg")),
    "sheet": ("sheets", STILL),
    "sound": ("sounds", (".wav", ".ogg", ".mp3", ".flac", ".m4a", ".aif", ".aiff", ".opus")),
    "model": ("models", (".fbx", ".obj", ".glb", ".gltf", ".stl", ".blend", ".rbxm", ".rbxmx", ".model.json")),
    "effect": ("effects", (".model.json", ".rbxm", ".rbxmx", ".json", ".luau", ".lua")),
    "font": ("fonts", (".ttf", ".otf", ".ttc", ".woff", ".woff2")),
}
FACTS = {"source": 300, "licence": 200, "author": 200, "link": 500, "app": 40, "document": 400, "note": 400, "roblox_id": 20}
MOST_TAGS = 20
COPY_CAP = 100_000_000        # one copied file
COPIES_CAP = 2_000_000_000    # all copies of one shelf
READ_CAP = 2_000_000_000      # one file that stays where it lies: it is read once for its checksum
LIST_CAP = 20_000_000         # shelf.jsonl, colours.jsonl
SPARE = 1_000_000_000         # this much of the disk stays free
LOCK_WAIT = 15.0
COLOUR_NAME = r"[A-Za-z][A-Za-z0-9_]{0,39}(?:\.[A-Za-z0-9_]{1,40}){0,4}"
HEX = re.compile(r"#(?:[0-9a-f]{3}|[0-9a-f]{6})", re.I)
README = """The shared shelf of this project, for people and for Claude's sessions. Overarch's shelf tools write it.

shelf.jsonl    one line for each version of a picture, sound, model ...: name, source, licence, author, file, checksum
colours.jsonl  one line for each value of a colour or style. The last line of a name counts.
The folders    copies of files that came from outside the project. Files that lie in the project are not copied.
references.jsonl, references/  pictures and clips to look at. study_only: true means that nothing gives them to an app or a game.
project.json   what every session should know: named folders, languages, the game's own words, styles.
commands.json  the simulators table_whatif may run. Written by hand only; no tool changes it.

Lines are only added, never changed. Nothing here is uploaded.
"""
_here = threading.Lock()


def now() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def key(s: str) -> str:
    """Two names with the same key are the same name."""
    return " ".join(unicodedata.normalize("NFC", s).casefold().split())


def ending(p) -> str:
    low = str(p).lower()
    return ".model.json" if low.endswith(".model.json") else os.path.splitext(low)[1]


def kinds_of(p) -> list[str]:
    return [k for k, (_, ends) in KINDS.items() if ending(p) in ends]


def slug(name: str) -> str:
    """A name as a file name. Small letters: hide() takes a long mix of large and small letters and digits for a key."""
    s = re.sub(r"[^\w-]+", "-", unicodedata.normalize("NFC", name).lower()).strip("-_")[:60].strip("-_")
    return f"x-{s}" if not s or folders.DEVICE.fullmatch(s) else s


def checksum(p: Path, cap: int, to=None) -> tuple[str, int]:
    """(sha256, bytes) of a file; the same bytes go into the open file `to`."""
    h, n = hashlib.sha256(), 0
    with open(p, "rb") as f:
        while part := f.read(1 << 20):
            n += len(part)
            if n > cap:
                raise too_large(p, cap)
            h.update(part)
            if to is not None:
                to.write(part)
    return h.hexdigest(), n


def too_large(p: Path, cap: int) -> Refused:
    return Refused(f"{p.name} is larger than {cap // 1_000_000:,} MB" + (
        ", the most for a copy. Put it into the project folder yourself and register it there: then it is not copied." if cap == COPY_CAP else ", the most a shelf takes."))


def hex_of(v: str) -> str:
    """#rrggbb in small letters, or "" when it is no colour."""
    v = v.strip().lower()
    if not HEX.fullmatch(v):
        return ""
    return v if len(v) == 7 else "#" + "".join(c * 2 for c in v[1:])


# ---- lines read from the disk: anybody may have edited them ------------------------------------------------------------------
def _str(v, most: int) -> str:
    return line(v, most) if isinstance(v, str) else ""


def _facts(d: dict) -> dict:
    out = {k: s for k, most in FACTS.items() if (s := _str(d.get(k), most))}
    if isinstance(d.get("tags"), list):
        out["tags"] = [_str(t, 40) for t in d["tags"][:MOST_TAGS] if isinstance(t, str) and t.strip()]
    if not re.fullmatch(r"\d{5,20}", out.get("roblox_id", "0" * 5)):
        out.pop("roblox_id")
    return out


def _file(d: dict) -> dict:
    """The part of a line that names a file. ValueError: it can't be used."""
    f, at = d.get("file"), d.get("where")
    if at not in ("shelf", "project") or not isinstance(f, str) or not f or len(f) > 400 or re.search(r'[\\:*?"<>|\x00-\x1f]', f) \
            or f.startswith("/") or any(x in ("", ".", "..") for x in f.split("/")):
        raise ValueError("file")
    if not re.fullmatch(r"[0-9a-f]{64}", str(d.get("sha256"))) or type(d.get("bytes")) is not int or d["bytes"] < 0:
        raise ValueError("checksum")
    out = {"file": f, "where": at, "sha256": d["sha256"], "bytes": d["bytes"], "mtime": d["mtime"] if type(d.get("mtime")) is int else 0}
    if type(d.get("width")) is int and type(d.get("height")) is int:
        out["width"], out["height"] = d["width"], d["height"]
    return out


def _put_line(d) -> dict:
    if not isinstance(d, dict) or not re.fullmatch(r"[a-z][0-9a-f]{4}", str(d.get("thing"))) or type(d.get("version")) is not int or not 0 < d["version"] < 100_000:
        raise ValueError("thing")
    out = {"do": d.get("do"), "thing": d["thing"], "version": d["version"], "at": _str(d.get("at"), 40), "facts": _facts(d)}
    if d.get("do") == "put":
        if d.get("kind") not in KINDS or not _str(d.get("name"), 100):
            raise ValueError("kind or name")
        return {**out, "kind": d["kind"], "name": _str(d["name"], 100), **_file(d)}
    if d.get("do") != "facts":
        raise ValueError("do")
    return {**out, **(_file(d) if d.get("file") else {})}


def _colour_line(d) -> dict:
    v = d.get("value") if isinstance(d, dict) else None
    if not isinstance(d, dict) or not re.fullmatch(COLOUR_NAME, str(d.get("name"))) or type(v) not in (int, float, str) or v != v or isinstance(v, float) and abs(v) == float("inf"):
        raise ValueError("colour")
    if isinstance(v, str):
        v = hex_of(v) or line(v, 200)
        if not v or v.startswith("#") and not hex_of(v):
            raise ValueError("value")
    return {"name": d["name"], "value": v, "note": _str(d.get("note"), 200), "at": _str(d.get("at"), 40)}


class Shelf:
    """top: the project folder, or None when the shelf lies in Overarch's own data."""

    def __init__(self, root: Path, top: Path | None, name: str, note: str = ""):
        self.root, self.top, self.name, self.note = Path(root), top, name, note
        self.bad: list[str] = []   # damaged lines, found while reading

    # ---- paths ---------------------------------------------------------------------------------------------------------------
    def own(self, rel: str) -> Path:
        """A place in the shelf's folder that may be written, links followed first."""
        if self.top is None:
            return inside(folders.store() / "shelf", self.root.name, *rel.split("/"))
        return Path(folders._find(str(self.root / rel), True))

    def there(self) -> bool:
        return any((self.root / f).is_file() for f in LISTS)

    def place(self, v: dict) -> Path:
        """Where a version's file should be. Refused when it may not be read."""
        if v["where"] == "project":
            if self.top is None:
                raise Refused("It lies in a project folder that this shelf doesn't know.")
            return Path(folders._find(str(self.top / v["file"]), False))
        return self.own(v["file"])

    def look(self, v: dict) -> tuple[Path | None, str]:
        """(its file, "" | "missing" | "changed" | why it can't be read)"""
        try:
            p = self.place(v)
            st = os.stat(p)
        except (FileNotFoundError, NotADirectoryError):
            return None, "missing"
        except (Refused, OSError) as e:
            return None, line(e.strerror if isinstance(e, OSError) else e, 160)
        if st.st_size != v["bytes"]:
            return p, "changed"
        if st.st_mtime_ns != v["mtime"]:
            try:
                return p, "" if checksum(p, READ_CAP)[0] == v["sha256"] else "changed"
            except OSError as e:
                return None, line(e.strerror, 160)
        return p, ""

    # ---- reading -------------------------------------------------------------------------------------------------------------
    def _rows(self, name: str, shape, held=False) -> list[dict]:
        """The good lines. A damaged one is named in self.bad; without the lock, a last line without its end is still being written."""
        try:
            raw = _patient(self.own(name).read_bytes)
        except FileNotFoundError:
            return []
        except OSError as e:
            raise Refused(f"{(self.root / name).as_posix()} can't be read right now ({e.strerror or type(e).__name__}).") from None
        out, every = [], raw.split(b"\n")
        for n, r in enumerate(every, 1):
            if not r.strip():
                continue
            try:
                out.append(shape(json.loads(r.decode("utf-8-sig"))))
            except (ValueError, RecursionError):
                if (held or n < len(every)) and (said := f"{name}, line {n}, is damaged and was left out") not in self.bad:
                    self.bad.append(said)
        return out

    def things(self, held=False) -> list[dict]:
        """[{"id", "kind", "name", "versions": [{"version", "at", "file" ..., "source" ...}, oldest first]}], in the order they came."""
        out: dict = {}
        for d in self._rows("shelf.jsonl", _put_line, held):
            t = out.get(d["thing"])
            if d["do"] == "put":
                t = out.setdefault(d["thing"], {"id": d["thing"], "kind": d["kind"], "name": d["name"], "versions": []})
                if any(v["version"] == d["version"] for v in t["versions"]):
                    self.bad.append(f"shelf.jsonl holds version {d['version']} of {d['thing']} twice; the first one counts")
                    continue
                t["versions"].append({k: v for k, v in d.items() if k not in ("do", "thing", "kind", "name", "facts")} | d["facts"])
                t["versions"].sort(key=lambda v: v["version"])
                continue
            v = next((v for v in t["versions"] if v["version"] == d["version"]), None) if t else None
            if v is None:
                self.bad.append(f"shelf.jsonl has a fact about {d['thing']}, version {d['version']}, whose own line is missing")
                continue
            v.update(d["facts"], **{k: d[k] for k in ("file", "where", "mtime") if d.get("file") and d["sha256"] == v["sha256"]})
        return list(out.values())

    def find(self, asked: str, every: list[dict]) -> dict:
        """One thing by its id or its name; `kind:name` when two kinds share a name."""
        asked = asked.strip()
        kind, _, rest = asked.partition(":")
        got = [t for t in every if t["id"] == asked.lower()] or [t for t in every if key(t["name"]) == key(asked)] or \
              [t for t in every if t["kind"] == kind.lower() and key(t["name"]) == key(rest)]
        if len(got) == 1:
            return got[0]
        if got:
            raise Refused(f"{len(got)} things are called “{line(asked, 60)}”: " + ", ".join(f"{t['id']} ({t['kind']})" for t in got) + ". Name one by its id.")
        near = [f"{t['id']} “{line(t['name'], 40)}”" for t in every if any(w in key(t["name"]) for w in key(asked).split())][:5]
        raise Refused(f"There is no “{line(asked, 60)}” on the shelf of {self.name}." + (f" Close to it: {', '.join(near)}." if near else " shelf_look shows what is there."))

    def colours(self, held=False) -> dict:
        """{key: {"name", "values": [oldest ... the one that counts]}}"""
        out: dict = {}
        for d in self._rows("colours.jsonl", _colour_line, held):
            c = out.setdefault(d["name"].casefold(), {"name": d["name"], "values": []})
            c["values"].append(d)
        return out

    # ---- writing -------------------------------------------------------------------------------------------------------------
    @contextmanager
    def locked(self):
        """One writer at a time, over all programs. The first one makes the folder."""
        busy = Refused(f"Another session is writing on the shelf of {self.name} for {LOCK_WAIT:.0f} seconds now. Nothing was written; try again.")
        if not _here.acquire(timeout=LOCK_WAIT):
            raise busy
        try:
            lock = self.own(".lock")
            try:
                lock.parent.mkdir(parents=True, exist_ok=True)
                f = open(lock, "a+b")
            except OSError as e:
                raise Refused(f"{self.root.as_posix()} can't be written ({e.strerror or type(e).__name__}).") from None
            with f:
                end = time.monotonic() + LOCK_WAIT
                while True:
                    try:
                        f.seek(0)
                        msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                        break
                    except OSError:
                        if time.monotonic() > end:
                            raise busy from None
                        time.sleep(0.02)
                try:
                    try:
                        with open(self.own("README.txt"), "x", encoding="utf-8") as r:
                            r.write(README)
                    except FileExistsError:
                        pass
                    yield
                finally:
                    f.seek(0)
                    msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        finally:
            _here.release()

    def add(self, name: str, row: dict) -> None:
        """One line at the end, on the disk when this returns. Only under the lock."""
        p, raw = self.own(name), json.dumps(row, ensure_ascii=False).encode("utf-8") + b"\n"

        def go():
            with open(p, "a+b") as f:
                n = f.seek(0, os.SEEK_END)
                if n + len(raw) > LIST_CAP:
                    raise Refused(f"{p.as_posix()} has reached {LIST_CAP // 1_000_000} MB, the most for one list. The owner can move the folder away and start a new shelf.")
                if n:
                    f.seek(n - 1)
                    whole = f.read(1) == b"\n"   # a line somebody left without its end must not swallow this one
                    f.write(raw if whole else b"\n" + raw)
                else:
                    f.write(raw)
                f.flush()
                os.fsync(f.fileno())
        try:
            _patient(go)
        except OSError as e:
            raise Refused(f"{p.as_posix()} could not be written ({e.strerror or type(e).__name__}).") from None

    def bring(self, src: Path) -> tuple[Path, str, int]:
        """A copy under a throwaway name: (it, checksum, bytes). keep() gives it its real name."""
        size = src.stat().st_size
        if size > COPY_CAP:
            raise too_large(src, COPY_CAP)
        part = self.own(f".{secrets.token_hex(6)}.part")
        try:
            part.parent.mkdir(parents=True, exist_ok=True)
            if shutil.disk_usage(part.parent).free < SPARE + size:
                raise Refused(f"There is less than {SPARE // 10 ** 9} GB free on that disk, so {src.name} was not copied.")
            with open(part, "xb") as f:
                sha, n = checksum(src, COPY_CAP, f)
        except OSError as e:
            part.unlink(missing_ok=True)
            raise Refused(f"{src.name} could not be copied ({e.strerror or type(e).__name__}).") from None
        except Refused:
            part.unlink(missing_ok=True)
            raise
        return part, sha, n

    def keep(self, part: Path, id: str, kind: str, name: str, version: int, end: str, every: list[dict]) -> tuple[str, int]:
        """(the copy's place in the shelf, its version). A number whose file is there already, though its line is damaged, is passed by."""
        base = f"{KINDS[kind][0]}/{slug(name)}"
        if any(v["file"].startswith(f"{base}-v") for t in every if t["id"] != id for v in t["versions"]):
            base += f"-{id}"   # another thing's name looks the same as a file name
        held = sum(v["bytes"] for t in every for v in t["versions"] if v["where"] == "shelf")
        if held + part.stat().st_size > COPIES_CAP:
            raise Refused(f"The copies on this shelf would be larger than {COPIES_CAP // 10 ** 9} GB together. Put the file into the project folder yourself: then it is not copied.")
        while True:
            rel = f"{base}-v{version}{end}"
            to = self.own(rel)
            to.parent.mkdir(parents=True, exist_ok=True)
            if os.path.lexists(to):
                version += 1
                continue
            if self.top is not None:
                folders.write_path(str(to))   # so the answer lists it
            try:
                os.rename(part, to)
            except OSError as e:
                raise Refused(f"{to.as_posix()} could not be written ({e.strerror or type(e).__name__}).") from None
            return rel, version


def slot(every: list[dict], kind: str) -> str:
    """A new id."""
    have = {t["id"] for t in every}
    while (new := kind[0] + secrets.token_hex(2)) in have:
        pass
    return new


# ---- which shelf ---------------------------------------------------------------------------------------------------------------
def _in_overarch(name: str, note="") -> Shelf:
    name = line(name, 60)
    if not name:
        raise Refused("The project's name is empty.")
    s = slug(name)
    if s != key(name):   # two names that only look alike as folders stay apart
        s += "-" + hashlib.sha1(key(name).encode("utf-8")).hexdigest()[:6]
    return Shelf(folders.store() / "shelf" / s, None, name, note)


def which(project: str | None = None) -> Shelf:
    """The shelf of the folder the session works in, of a folder it names, or, for a bare name, the one kept with Overarch."""
    if project is not None:
        p = project.strip()
        if p.lower().startswith("overarch:"):
            return _in_overarch(p[9:])
        if p == "." or re.search(r"[\\/]", p):
            top = folders.read_folder(p)
        else:
            top = next((t for t in _tops() if key(t.name) == key(p)), None)
            if top is None:
                return _in_overarch(p)
    else:
        top = folders.project()
        if top is None:
            raise Refused(f"No project folder is known here. {folders.no_project()} Give `project`: a folder I may use, or just a name; the shelf is kept with Overarch then.")
    note = ""
    if m := re.match(r"(.+?)[\\/]\.claude[\\/]worktrees[\\/]", str(top) + os.sep, re.I):   # a throwaway copy of the project
        main = Path(m[1])
        if not any(folders._under(str(main), str(t)) for t in _tops()):
            return _in_overarch(main.name, f"You work in a throwaway copy of {main.name}, whose own folder I may not use. So this shelf is kept with Overarch: project “overarch:{main.name}”.")
        top = main
    for p in (top, *top.parents):   # a session that works in a part of the project uses the project's shelf
        if not any(folders._under(str(p), str(t)) for t in _tops()):
            break
        if any((p / NAME / f).is_file() for f in LISTS):
            top = p
            break
    root = top / NAME
    try:
        folders._find(str(root / "shelf.jsonl"), True)
    except folders.NotHere as e:
        if os.path.lexists(root):
            raise
        return _in_overarch(top.name, f"Nothing may be written in {top.as_posix()} ({line(e, 160)}), so this shelf is kept with Overarch: project “overarch:{top.name}”.")
    if _in_overarch(top.name).there():
        note = f"There is a second shelf for {top.name}, kept with Overarch: project “overarch:{top.name}”."
    return Shelf(root, top, top.name, note)


def _tops() -> list[Path]:
    """The folders of projects among those that may be used."""
    out = folders._norm(folders._real(folders.out()))
    return [t for t in folders.allowed() if folders._norm(t) != out]
