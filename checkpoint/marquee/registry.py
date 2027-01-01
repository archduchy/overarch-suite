'games.json:'
from __future__ import annotations

import json
import re
from pathlib import Path

STATUSES = ("live", "in progress", "paused", "retired", "idea")
ID = re.compile(r"[a-z][a-z0-9-]{0,40}")


class Bad(ValueError):
    """What is wrong with games.json, in plain words."""


def number(v, what: str) -> int:
    if type(v) is not int or not 10 ** 5 <= v < 10 ** 18:
        raise Bad(f"{what} has to be a plain number")
    return v


def text(v, what: str, most=300) -> str:
    if type(v) is not str or not v.strip() or len(v) > most:
        raise Bad(f"{what} has to be a text of 1 to {most} characters")
    return v.strip()


def inside(v, what: str) -> str:
    """A path below the root: no drive, no way out except one '../' to a shared folder's own notes."""
    v = text(v, what).replace("\\", "/").strip("/")
    parts = v.split("/")
    if ":" in v or ".." in parts[1:] or "" in parts or "." in parts:
        raise Bad(f"{what}: “{v}” is not a folder or file inside the games folder")
    return v


def listed(v, what: str) -> list:
    if v is None:
        return []
    if type(v) is not list:
        raise Bad(f"{what} has to be a list")
    return v


def pointers(v, what: str) -> list | None:
    if v is None:
        return None
    v = listed(v, what)
    out = []
    for p in v:
        if type(p) is not dict or ("section" in p) == ("starts" in p):
            raise Bad(f"{what}: each entry needs “file” and either “section” or “starts”")
        out.append({"file": inside(p.get("file"), f"{what} file"), "last": bool(p.get("last")), "whole": bool(p.get("whole")),
                    "sentence": bool(p.get("sentence")),
                    **{k: text(p[k], f"{what} {k}") for k in ("section", "starts") if k in p}})
    return out


def one_game(g) -> dict:
    if type(g) is not dict or not ID.fullmatch(str(g.get("id"))):
        raise Bad("a game has no usable “id” (small letters, digits and dashes)")
    who = f"“{g['id']}”"
    folders = g.get("folders")
    if type(folders) is not list or not folders:
        raise Bad(f"{who} needs at least one folder")
    folders = [inside(f, f"{who} folder") for f in folders]
    if any(".." in f.split("/") for f in folders):
        raise Bad(f"{who}: a folder can't start with “..”")
    st = g.get("status")
    if st is not None:
        if type(st) is not dict or st.get("is") not in STATUSES:
            raise Bad(f"{who}: “status” needs “is” (one of: {', '.join(STATUSES)}), “file” and “quote”")
        st = {"is": st["is"], "file": inside(st.get("file"), f"{who} status file"), "quote": text(st.get("quote"), f"{who} status quote")}
    uni = number(g["universe"], f"{who} universe") if g.get("universe") is not None else 0
    places, seen = [], set()
    for p in listed(g.get("places"), f"{who} “places”"):
        if type(p) is not dict:
            raise Bad(f"{who}: a place has to look like {{\"id\": …, \"name\": …}}")
        pid = number(p.get("id"), f"{who} place id")
        if pid in seen:
            raise Bad(f"{who} lists place {pid} twice")
        seen.add(pid)
        places.append({"id": pid, "name": text(p.get("name"), f"{who} place name", 120), "note": str(p.get("note") or "")[:200],
                       "universe": number(p["universe"], f"{who} universe") if p.get("universe") is not None else uni,
                       "start": bool(p.get("start"))})
    notes = g.get("folder_notes") or {}
    if type(notes) is not dict:
        raise Bad(f"{who}: “folder_notes” has to look like {{\"folder\": \"note\"}}")
    return {"id": g["id"], "name": text(g.get("name"), f"{who} name", 80), "also": [text(a, f"{who} other name", 80) for a in listed(g.get("also"), f"{who} “also”")],
            "about": text(g.get("about"), f"{who} about"), "folders": folders, "status": st, "universe": uni, "places": places,
            "places_note": str(g.get("places_note") or "")[:300],
            "folder_notes": {str(k): str(v)[:200] for k, v in notes.items()},
            "files": [inside(f, f"{who} file") for f in listed(g["files"], f"{who} “files”")] if g.get("files") is not None else None,
            **{k: pointers(g.get(k), f"{who} {k}") for k in ("next", "problems", "stands")}}


class Registry:
    def __init__(self, path: Path):
        self.path, self.error, self.sig = Path(path), "", None
        self.app = {"name": "Checkpoint", "icon": "icon/checkpoint-1.ico", "app_id": "Marquee.Desktop.2"}  # used only while games.json has none
        self.root, self.figures, self.games, self.ignored = Path("D:/claude"), None, [], {}
        self.load()

    def load(self) -> bool:
        """Reads the file again when it changed. True when there is something new to show."""
        try:
            s = self.path.stat()
            sig = (s.st_size, s.st_mtime_ns)
        except OSError:
            sig = (-1, 0)
        if sig == self.sig:
            return False
        self.sig, before = sig, self.error
        try:
            self.take(json.loads(self.path.read_text(encoding="utf-8-sig")))
            self.error = ""
            return True
        except json.JSONDecodeError as e:
            self.error = f"games.json has a typing mistake at or just before line {e.lineno} ({e.msg})."
        except (OSError, UnicodeError) as e:
            self.error = f"games.json can't be read: {type(e).__name__}."
        except Bad as e:
            self.error = f"games.json has a mistake: {e}."
        return self.error != before

    def take(self, d) -> None:
        if type(d) is not dict or type(d.get("games")) is not list:
            raise Bad("it needs a list called “games”")
        games = [one_game(g) for g in d["games"]]
        ids = [g["id"] for g in games]
        twice = {i for i in ids if ids.count(i) > 1}
        if twice:
            raise Bad(f"two games are called “{sorted(twice)[0]}”")
        ignored = d.get("ignored") or {}
        if type(ignored) is not dict:
            raise Bad("“ignored” has to look like {\"folder\": \"why\"}")
        app = d.get("app") if type(d.get("app")) is dict else {}
        self.app = {**self.app, **{k: v for k, v in app.items() if type(v) is str and v}}
        self.root = Path(text(d.get("root"), "“root”"))
        self.figures = Path(d["figures"]) if type(d.get("figures")) is str and d["figures"] else None
        self.games, self.ignored = games, {str(k): str(v) for k, v in ignored.items()}
