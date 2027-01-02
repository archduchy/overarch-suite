'Details left out.'
from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
import unicodedata
from pathlib import Path

# Kept here, not in the scanner, so the window starts without loading it.
LOW = 0x4000  # "below normal". Not "idle": beside a render that gets almost no turns
SKIP_IN_PROJECTS = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".cache", "cache", ".webview", ".window", "site-packages", "$recycle.bin"}

ROOT = Path(__file__).resolve().parent.parent
ONLINE = 0x1000 | 0x40000 | 0x400000  # offline, recall on open, recall on data access: Windows would fetch it from the cloud first
STORED = (0x80000013, 0x80000017)     # how a drive keeps a file (deduplicated, compressed): a file like any other
writing = threading.Lock()


class ConfigError(Exception):
    pass


def norm(p) -> str:
    return os.path.normcase(os.path.abspath(str(p)))


def inside(path, folder) -> bool:
    """path is folder or lies in it (both as written, links not followed)."""
    p, f = norm(path), norm(folder).rstrip("\\/")
    return p == f or p.startswith(f + os.sep)


def _text(d: dict, key: str, where: str) -> str:
    v = d.get(key)
    if not isinstance(v, str) or not v.strip():
        raise ConfigError(f'"{key}" is missing {where}')
    return v


def load(path: Path) -> dict:
    try:
        d = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except OSError as e:
        raise ConfigError(f"{Path(path).name} cannot be opened: {e.strerror}") from None
    except ValueError as e:
        line = getattr(e, "lineno", None)
        raise ConfigError(f"{Path(path).name} cannot be read" + (f": line {line}, {e.msg}." if line else ".")) from None
    if not isinstance(d, dict) or not isinstance(d.get("sources"), list):
        raise ConfigError(f'{Path(path).name} needs a list of "sources".')
    sources, seen = [], set()
    for i, s in enumerate(d["sources"], 1):
        where = f"in source {i}"
        if not isinstance(s, dict):
            raise ConfigError(f"Source {i} is not a block.")
        sid = _text(s, "id", where)
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,30}", sid) or sid in seen:
            raise ConfigError(f'The id "{sid}" {where} must be new, in small letters, digits and dashes.')
        seen.add(sid)
        folder = _text(s, "folder", where)
        if not os.path.isabs(folder):
            raise ConfigError(f"The folder {where} must be a full path.")
        skip = s.get("skip", [])
        if not isinstance(skip, list) or not all(isinstance(x, str) for x in skip):
            raise ConfigError(f'"skip" {where} must be a list of folder names.')
        sources.append({"id": sid, "name": _text(s, "name", where), "folder": os.path.abspath(folder),
                        "skip": {x.lower() for x in skip}})
    cats = d.get("catalogues") if isinstance(d.get("catalogues"), dict) else {}
    pr = d.get("projects") if isinstance(d.get("projects"), dict) else {}
    skip = pr.get("skip") if isinstance(pr.get("skip"), list) else []
    mb = d.get("cache_mb", 400)
    return {"sources": sources, "catalogues": {k: v for k, v in cats.items() if isinstance(v, str)},
            "projects_in": pr.get("inside") if isinstance(pr.get("inside"), str) else "",
            "projects_skip": {str(x).lower() for x in skip},
            "cache_mb": min(max(mb, 20), 5000) if isinstance(mb, (int, float)) and not isinstance(mb, bool) else 400}


def projects(cfg: dict, bad: list | None = None, left: list | None = None) -> list[dict]:
    """Every folder right inside the projects folder that is not on the skip list. When the list itself cannot be read,
    the reason is added to bad. Single entries that cannot be looked at are added to left: (name, path and reason)."""
    out, entries = [], []
    if cfg["projects_in"]:
        try:
            entries = list(os.scandir(cfg["projects_in"]))
        except FileNotFoundError:
            pass  # no folder, no projects: the scan says it is not there
        except OSError as e:
            if bad is not None:
                bad.append(f"{cfg['projects_in']}: {e.strerror}")
    for e in entries:
        if e.name.lower() in cfg["projects_skip"] or e.name.startswith((".", "_")):
            continue
        why: list[str] = []
        try:
            if not is_link(e, why) and e.is_dir(follow_symlinks=False):
                out.append({"name": e.name, "folder": e.path})
        except OSError as x:
            why.append(f"{e.path}: {x.strerror}")
        if why and left is not None:
            left.append((e.name, why[0]))
    return sorted(out, key=lambda p: p["name"].lower())


def leads_away(st: os.stat_result) -> bool:
    """A link or junction. What a cloud folder keeps on this PC carries a mark too, but is really here."""
    if not st.st_file_attributes & 0x400:
        return False
    tag = st.st_reparse_tag
    return tag not in STORED and tag & 0xFFFF0FFF != 0x9000001A


def is_link(e: os.DirEntry, bad: list | None = None) -> bool:
    """A link or junction, or something that cannot be looked at (then also added to bad)."""
    try:
        return e.is_symlink() or leads_away(e.stat(follow_symlinks=False))
    except OSError as x:
        if bad is not None:
            bad.append(f"{e.path}: {x.strerror}")
        return True


# ---- the list of folders, changed in the app. Only "sources" changes; everything else in the file stays as it is.
def change(path: Path, edit) -> dict:
    """edit(list of sources as they stand in the file) changes that list. The new file is checked before it takes the place of
    the old one, which stays as data/settings-before.json. Returns the new settings."""
    path = Path(path)
    with writing:
        load(path)  # says what is wrong with it, and then nothing is written
        try:
            was = path.read_bytes()
            text = was.decode("utf-8-sig")
            d = json.loads(text)
            edit(d["sources"])
            step = re.search(r"\n([ \t]+)\S", text)
            new = path.with_name(path.name + ".new")
            new.write_bytes((json.dumps(d, ensure_ascii=False, indent=step.group(1) if step else 2) + "\n").encode("utf-8"))
            try:
                cfg = load(new)
                (path.parent / "data").mkdir(exist_ok=True)
                shutil.copyfile(path, path.parent / "data" / "settings-before.json")
                if path.read_bytes() != was:
                    raise ConfigError(f"{path.name} was changed by another program just now. Try again.")
                for left in range(20, -1, -1):
                    try:
                        os.replace(new, path)
                        break
                    except PermissionError:  # open in another program just now
                        if not left:
                            raise
                        time.sleep(0.05)
            finally:
                new.unlink(missing_ok=True)
        except OSError as e:
            raise ConfigError(f"{path.name} cannot be saved: {e.strerror}.") from None
        except UnicodeError:
            raise ConfigError("That folder's name holds signs that cannot be saved.") from None
    return cfg


def whole_name(folder: str) -> str:
    folder = folder.rstrip("\\/")
    return os.path.basename(folder) or "Drive " + folder.strip(":\\/?. ")


def _name(folder: str, taken: set) -> str:
    """The folder's own name; with the one above it, or a number, when the list has that name already."""
    name = first = " ".join(whole_name(folder).split())[:60]
    if name.lower() in taken:
        up = os.path.basename(os.path.dirname(folder.rstrip("\\/")))
        name = first = f"{first} ({up})"[:90] if up else first
    n = 1
    while name.lower() in taken:
        n += 1
        name = f"{first} {n}"
    return name


def _id(name: str, taken: set) -> str:
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    sid = first = re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:24].strip("-") or "folder"
    n = 1
    while sid in taken:
        n += 1
        sid = f"{first}-{n}"
    return sid


def refusal(folder: str, sources: list[dict]) -> str:
    """Why this folder can't come into the list, or "". sources: {"name", "folder"}."""
    if not os.path.isabs(folder) or not os.path.isdir(folder):
        return "That folder is not there."
    real = os.path.realpath(folder)
    windows = os.environ.get("SystemRoot", "")
    if windows and inside(windows, real):
        return "Windows itself lies in there. Pick a smaller folder."
    for s in sources:
        have = os.path.realpath(s["folder"])
        if norm(have) == norm(real):
            return f"{s['name']} is this folder. It is in your list already."
        if inside(real, have):
            return f"It lies in {s['name']}, which is in your list already."
        if inside(have, real):
            return f"{s['name']} lies in it and is in your list already. Take that one off first, or pick a smaller folder."
    return ""


def add(path: Path, folders: list[str]) -> tuple[list[dict], list[tuple[str, str]]]:
    """Returns (the new sources, [(folder, why it was left out)]). Nothing is written when none can be added."""
    new: list[dict] = []
    out: list[tuple[str, str]] = []

    def edit(sources):
        for f in sorted({os.path.abspath(x) for x in folders}, key=lambda x: (len(x), x)):  # the outer one before what lies in it
            why = refusal(f, sources)
            if why:
                out.append((f, why))
                continue
            name = _name(f, {s["name"].lower() for s in sources})
            s = {"id": _id(name, {s["id"] for s in sources}), "name": name, "folder": f}
            sources.append(s)
            new.append(s)
        if not new:
            raise Nothing
    try:
        change(path, edit)
    except Nothing:
        pass
    return new, out


class Nothing(Exception):
    """Nothing to write."""


def _one(sources: list, sid: str) -> dict:
    for s in sources:
        if s["id"] == sid:
            return s
    raise ConfigError("That folder is not in the list any more.")


def rename(path: Path, sid: str, name: str) -> dict:
    name = " ".join(name.split())[:60]
    if not name:
        raise ConfigError("Give the folder a name.")

    def edit(sources):
        one = _one(sources, sid)
        if any(s is not one and s["name"].lower() == name.lower() for s in sources):
            raise ConfigError(f"There is already a folder called {name}.")
        one["name"] = name
    return change(path, edit)


def remove(path: Path, sid: str) -> dict:
    return change(path, lambda sources: sources.remove(_one(sources, sid)))
