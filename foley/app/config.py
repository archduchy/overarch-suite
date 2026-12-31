"""Reads settings.json. A mistake in it gives a plain sentence and the last good settings stay."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

# Kept here, not in the scanner, so the window starts without loading it.
LOW = 0x4000  # "below normal". Not "idle": beside a render that gets almost no turns
SKIP_IN_PROJECTS = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".cache", "cache", ".webview", ".window", "site-packages", "$recycle.bin"}

ROOT = Path(__file__).resolve().parent.parent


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


def is_link(e: os.DirEntry, bad: list | None = None) -> bool:
    """A link or junction, or something that cannot be looked at (then also added to bad)."""
    try:
        return e.is_symlink() or bool(e.stat(follow_symlinks=False).st_file_attributes & 0x400)  # also junctions
    except OSError as x:
        if bad is not None:
            bad.append(f"{e.path}: {x.strerror}")
        return True
