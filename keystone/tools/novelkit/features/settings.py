"""Settings (appdata/settings.json), module load errors, version history and backups for the Settings view.

Actions: settings.get, settings.set, settings.errors, history.files, history.versions, history.diff, history.read,
history.restore, backup.now, backup.list. (Restoring, checkpoints and the second drive: safety.py.)
"""
from __future__ import annotations

import os
import re
from pathlib import Path

from . import IMPORT_ERRORS, _log, action, history, load_all, store

DEFAULTS = {
    "theme": "dark",          # "dark" (default) or "light"; OVERARCH_THEME=light still forces light
    "text_size": 100,         # percent, 80-140
    "default_book": "",       # book folder name (slug); "" = books/.current, then the first book
    "daily_goal": 0,          # words per day, 0 = none
    "contrast": False,        # strong contrast colours (both themes)
    "tabs": {"hidden": [], "order": {}},  # views hidden from the second tab row and their order per group
    "shortcuts": {},
    "reminder": {"on": False, "time": "20:00", "text": "Time to write", "days": [0, 1, 2, 3, 4, 5, 6]},
}
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_TOLD: set = set()


def load() -> dict:
    """Settings with defaults filled in (never raises)."""
    raw = store.read(store.global_file("settings"), {})
    out = {k: (dict(v) if isinstance(v, dict) else v) for k, v in DEFAULTS.items()}
    if isinstance(raw, dict):
        for k, v in raw.items():
            try:
                out[k] = _clean(k, v)
            except (ValueError, TypeError) as exc:
                if (k, str(exc)) not in _TOLD:  # once per program, load() runs often
                    _TOLD.add((k, str(exc)))
                    _log(f"settings.json: the value of {k!r} is not used ({exc})")
    return out


def _clean(key: str, v):
    if key == "theme":
        if v not in ("dark", "light"):
            raise ValueError("theme is dark or light")
        return v
    if key == "tabs":
        def names(x, cap):
            if not isinstance(x, list) or len(x) > cap or not all(isinstance(n, str) and 0 < len(n) <= 60 for n in x):
                raise ValueError("tabs are lists of view names")
            return list(dict.fromkeys(x))
        if not isinstance(v, dict):
            raise ValueError("tabs is an object")
        order = v.get("order", {})
        if not isinstance(order, dict) or len(order) > 30:
            raise ValueError("tabs are lists of view names")
        return {"hidden": names(v.get("hidden", []), 200),
                "order": {str(g)[:60]: names(x, 60) for g, x in order.items()}}
    if key in ("contrast", "reduce_motion"):
        if not isinstance(v, bool):
            raise ValueError(("strong contrast" if key == "contrast" else "less motion") + " is on or off")
        return v
    if key == "author_name":
        if not isinstance(v, str) or len(v) > 200:
            raise ValueError("the author name is a short text")
        return v
    if key == "text_size":
        v = int(v)
        if not 80 <= v <= 140:
            raise ValueError("text size is 80 to 140")
        return v
    if key == "default_book":
        v = str(v or "").strip()
        if v and (not re.match(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$", v) or ".." in v):
            raise ValueError("default book is a book folder name")
        return v
    if key == "daily_goal":
        v = int(v)
        if not 0 <= v <= 100000:
            raise ValueError("daily goal is 0 to 100000 words")
        return v
    if key == "shortcuts":
        if not isinstance(v, dict) or len(v) > 300:
            raise ValueError("shortcuts are a list of command keys")
        if not all(isinstance(k, str) and isinstance(x, str) and len(k) <= 120 and len(x) <= 40 for k, x in v.items()):
            raise ValueError("shortcuts are a list of command keys")
        return dict(v)
    if key == "reminder":
        if not isinstance(v, dict):
            raise ValueError("reminder is an object")
        r = dict(DEFAULTS["reminder"])
        if "on" in v:
            r["on"] = bool(v["on"])
        if "time" in v:
            if not _TIME.match(str(v["time"])):
                raise ValueError("reminder time is HH:MM")
            r["time"] = str(v["time"])
        if "text" in v:
            r["text"] = str(v["text"])[:200]
        if "days" in v:
            days = sorted({int(d) for d in v["days"]})
            if any(not 0 <= d <= 6 for d in days):
                raise ValueError("reminder days are 0 (Monday) to 6")
            r["days"] = days
        return r
    if key == "backup_copy":
        from .safety import clean_folder
        return clean_folder(v)
    # keys another package adds: plain JSON values only, kept as they are
    if not re.match(r"^[a-z][a-z0-9_]{0,40}$", key):
        raise ValueError(f"bad setting name: {key}")
    if not isinstance(v, (str, int, float, bool, list, dict, type(None))):
        raise ValueError("setting values are plain JSON")
    return v


def env_theme() -> str | None:
    """The theme forced by OVERARCH_THEME, if any."""
    v = os.environ.get("OVERARCH_THEME", "").strip().lower()
    return v if v in ("light", "dark") else None


@action("settings.get")
def get(ctx) -> dict:
    s = load()
    books = []
    try:
        from ..app import find_books
        books = [{"slug": Path(b["path"]).name, "label": b["label"]} for b in find_books()]
    except Exception as exc:
        _log(f"settings.get, list of novels: {exc}")
    return {"settings": s, "env_theme": env_theme(), "books": books, "dry": ctx.dry}


@action("settings.set")
def set_(ctx, values: dict) -> dict:
    """Change some settings: {"theme": "light", ...}. Invalid values are refused, nothing is half-saved."""
    if not isinstance(values, dict):
        raise ValueError("values must be an object")
    clean = {str(k): _clean(str(k), v) for k, v in values.items()}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.update(clean)
        return cur
    store.update(store.global_file("settings"), apply, {})
    if "theme" in clean:
        hook = getattr(ctx.api, "_apply_theme", None)
        if hook:
            try:
                hook(clean["theme"] != "light" if not env_theme() else env_theme() != "light")
            except Exception:
                _log()
    return {"ok": True, "settings": load()}


@action("settings.errors")
def errors(ctx) -> dict:
    load_all()
    return {"errors": [{"module": e["module"], "error": e["error"]} for e in load_all()]}


# ---- version history --------------------------------------------------------------------------------------------
def _path(ctx, path) -> Path:
    """A file path from the page: must be inside the project or a book the app lists."""
    p = Path(str(path))
    for d in p.parents:  # a file in a listed book: validate the book (also allows temp books in the self-test)
        if (d / "book.yaml").is_file():
            try:
                ctx.book(str(d))
            except Exception as exc:  # store.check below refuses the file when it is outside the project
                _log(f"_path: {exc}")
            break
    return store.check(p)


@action("history.files")
def h_files(ctx, slug: str | None = None) -> dict:
    return {"files": history.files(slug)}


@action("history.versions")
def h_versions(ctx, path: str) -> dict:
    return {"versions": history.versions(_path(ctx, path))}


@action("history.read")
def h_read(ctx, path: str, id: str) -> dict:
    return {"text": history.read(_path(ctx, path), id)}


@action("history.diff")
def h_diff(ctx, path: str, id: str, against: str | None = None) -> dict:
    return history.diff(_path(ctx, path), id, against)


@action("history.restore")
def h_restore(ctx, path: str, id: str) -> dict:
    return history.restore(_path(ctx, path), id)


@action("backup.now")
def b_now(ctx) -> dict:
    return history.backup(force=True)


@action("backup.list")
def b_list(ctx) -> dict:
    return {"backups": history.list_backups(), "folder": str(store.PATHS["backups"]), "keep": history.KEEP_BACKUPS,
            "keep_manual": history.KEEP_MANUAL}
