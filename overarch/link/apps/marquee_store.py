"""What Checkpoint's tools for sessions share: files several sessions write at once, and which games and places there are.
Everything here is written into Overarch's own data/link/, never into a game's folder or Checkpoint's."""
from __future__ import annotations

import json
import msvcrt
import os
import re
import time
from datetime import datetime
from pathlib import Path

from ..safe import Refused, clean, hide, inside, line, read_json, when

FILE_CAP = 20_000_000
SPARE = re.compile(r"\b(backup|old\b|closed|prototype|for effect drafts|don't edit)", re.I)  # places that don't go out with a publish


def store(*parts: str) -> Path:
    from .. import folders
    return folders.store().joinpath(*parts)


class Turn:
    """One process at a time in a folder. Windows lets go of it by itself when the process ends, however it ends."""

    def __init__(self, folder: Path, seconds=8.0):
        self.folder, self.seconds, self.f = folder, seconds, None

    def __enter__(self):
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            self.f = open(self.folder / "turn.lock", "a+b")
        except OSError as e:
            raise Refused(f"{self.folder.as_posix()} can't be written ({e.strerror or type(e).__name__}).") from None
        end = time.monotonic() + self.seconds
        while True:
            try:
                self.f.seek(0)
                msvcrt.locking(self.f.fileno(), msvcrt.LK_NBLCK, 1)
                return self
            except OSError:
                if time.monotonic() > end:
                    self.f.close()
                    raise Refused("Too many sessions are writing here at this moment, so nothing was changed. Try again.") from None
                time.sleep(0.02)

    def __exit__(self, *a):
        try:
            self.f.seek(0)
            msvcrt.locking(self.f.fileno(), msvcrt.LK_UNLCK, 1)
        finally:
            self.f.close()


def load(p: Path) -> dict:
    """{} when there is none. A damaged file is put aside, never written over. Only inside a Turn."""
    try:
        if p.stat().st_size > FILE_CAP:
            raise Refused(f"{p.as_posix()} is too large to read.")
        d = json.loads(p.read_bytes().decode("utf-8"))
        if isinstance(d, dict):
            return d
    except FileNotFoundError:
        return {}
    except (ValueError, RecursionError):
        pass
    except OSError as e:
        raise Refused(f"{p.as_posix()} can't be read right now ({e.strerror or type(e).__name__}). Try again.") from None
    aside = p.with_name(f"{p.stem}.damaged-{int(time.time())}")
    try:
        os.replace(p, aside)
    except OSError:
        raise Refused(f"{p.as_posix()} is damaged and can't be put aside.") from None
    return {"damaged": aside.name}


def save(p: Path, d: dict) -> None:
    """The whole file or nothing. Only inside a Turn."""
    part = p.with_name(p.name + ".part")
    try:
        with open(part, "wb") as f:
            f.write(json.dumps(d, ensure_ascii=False, indent=1).encode("utf-8", "replace"))
            f.flush()
            os.fsync(f.fileno())
        for n in range(40):
            try:
                return os.replace(part, p)
            except PermissionError:  # a virus scanner has it this very moment
                if n == 39:
                    raise
                time.sleep(0.05)
    except OSError as e:
        raise Refused(f"{p.as_posix()} could not be written ({e.strerror or type(e).__name__}), so nothing was changed.") from None


# ---- words -----------------------------------------------------------------------------------------------------------------
def clock(t: float) -> str:
    """12:40 AM, with the day when it isn't today."""
    s = when(t)
    return s[11:] if s[:10] == f"{datetime.now():%Y-%m-%d}" else s


def ago(seconds: float) -> str:
    m = max(0, int(seconds // 60))
    return "just now" if m < 1 else f"{m} min ago" if m < 90 else f"{m // 60} h ago" if m < 2880 else f"{m // 1440} days ago"


def words(v, most=1000) -> str:
    """What a session wants to put down: one line, and nothing that opens something."""
    s = line(v, most)
    if hide(s) != s:
        raise Refused("That text looks as if it has a password or key in it, so it was not written down. Leave that part out.")
    return s


def listed(rows: list[str], a: dict, size=12) -> str:
    n, last = a.get("page", 1), max(1, -(-len(rows) // size))
    return "\n".join(clean(r).replace("\r", " ").replace("\n", " ") for r in rows[(n - 1) * size:n * size]) + (f"\nPage {n} of {last}, {len(rows)} in all." if last > 1 else "")


# ---- games and places --------------------------------------------------------------------------------------------------------
def known() -> dict:
    """What this PC knows about its own places, in data/link/places-known.json (none is fine):
    right {place id: [the wrong name in Checkpoint's list, the right one]}, also {place id: [other names]},
    own {game id: {the word its own lock script uses: place id}}."""
    d = read_json(store(), "places-known.json")
    d = d if isinstance(d, dict) else {}
    part = lambda k: d[k] if isinstance(d.get(k), dict) else {}  # noqa: E731
    texts = lambda v: isinstance(v, list) and all(isinstance(x, str) for x in v)  # noqa: E731
    return {"right": {k: v for k, v in part("right").items() if texts(v) and len(v) == 2}, "also": {k: v for k, v in part("also").items() if texts(v)},
            "own": {g: {k: n for k, n in v.items() if type(n) is int} for g, v in part("own").items() if isinstance(v, dict)}}


def games(app) -> tuple[Path, list[dict]]:
    d = read_json(app.folder, "games.json")
    d = d if isinstance(d, dict) else {}
    out, mine = [], known()
    for g in d.get("games") if isinstance(d.get("games"), list) else []:
        if not (isinstance(g, dict) and isinstance(g.get("id"), str) and re.fullmatch(r"[a-z][a-z0-9-]{0,40}", g["id"])):
            continue
        places = []
        for p in g.get("places") if isinstance(g.get("places"), list) else []:
            if isinstance(p, dict) and type(p.get("id")) is int:
                wrong, right = mine["right"].get(str(p["id"]), (None, None))
                name = right if p.get("name") == wrong and wrong else line(p.get("name"), 80)
                note = line(p.get("note"), 120)
                places.append({"id": p["id"], "name": name, "note": note, "universe": p.get("universe") or g.get("universe"),
                               "start": bool(p.get("start")), "spare": bool(SPARE.search(f"{name} {note}")), "names": mine["also"].get(str(p["id"]), [])})
        out.append({**g, "name": line(g.get("name"), 80), "places": places,
                    "folders": [f for f in g.get("folders") or [] if isinstance(f, str)]})
    return Path(d["root"]) if isinstance(d.get("root"), str) else Path("?"), out


def _same(s) -> str:
    return " ".join(re.sub(r"[^\w+]+", " ", str(s).lower()).split())


def game_of(app, name: str) -> dict:
    every = games(app)[1]
    want = _same(name)
    hits = [g for g in every if g["id"] == name] or [g for g in every if want in {_same(g["id"]), _same(g["name"]), *map(_same, g.get("also") or [])}]
    if len(hits) == 1:
        return hits[0]
    raise Refused(f"There is no game “{line(name, 60)}”. There are: {', '.join(g['id'] for g in every)}.")


def names_of(p: dict) -> set[str]:
    return {_same(p["name"]), _same(re.sub(r"\(.*?\)", "", p["name"])), *map(_same, p.get("names", ()))} - {""}


def place_of(app, place: str, game: str | None = None) -> tuple[dict | None, dict]:
    """(the game or None, the place). A number nobody knows yet is fine: a new place may not be in Checkpoint's list."""
    every = [game_of(app, game)] if game else games(app)[1]
    place = place.strip()
    if re.fullmatch(r"\d{6,20}", place):
        for g in every:
            for p in g["places"]:
                if p["id"] == int(place):
                    return g, p
        if game and any(p["id"] == int(place) for g in games(app)[1] for p in g["places"]):
            raise Refused(f"Place {place} belongs to another game than {every[0]['name']}.")
        return (every[0] if game else None), {"id": int(place), "name": "", "note": "", "universe": None, "start": False, "spare": False}
    hits = [(g, p) for g in every for p in g["places"] if _same(place) in names_of(p)]
    if len(hits) == 1:
        return hits[0]
    if hits:
        raise Refused(f"“{line(place, 60)}” is the name of {len(hits)} places. Give `game` too, or the id: "
                      + "; ".join(f"{g['id']}: {p['id']}" for g, p in hits[:12]) + ".")
    if game:
        raise Refused(f"{every[0]['name']} has no place “{line(place, 60)}”. It has: " + ("; ".join(f"{p['name']} ({p['id']})" for p in every[0]["places"]) or "none") + ".")
    raise Refused(f"No place is called “{line(place, 60)}”. `game` in Checkpoint's tools lists a game's places; a place id always works.")


def full(g: dict | None, p: dict) -> str:
    return f"{g['name']}, {p['name'] or 'a place not in the list'} ({p['id']})" if g else f"place {p['id']} (not in Checkpoint's list)"


def folder_of(root: Path, name: str) -> Path | None:
    """A game's folder, for looking only."""
    try:
        d = inside(root, *name.split("/"))
        return d if d.is_dir() else None
    except (Refused, OSError, ValueError):
        return None
