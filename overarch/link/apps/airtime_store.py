"""Where Airtime's tools get and keep things. The content project and Airtime are only read. What sessions note about clips and
what cut_list made lie beside them in Overarch's store: data/link/airtime/."""
from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
import time
from pathlib import Path
from types import SimpleNamespace

from .. import folders
from ..safe import Refused, inside, line, log
from ..small import _air
from . import foley_store as fs

# Everything of Airtime's and the content project's that these tools rely on. shape() compares it with what is really there.
APP = {"settings": ("app", "settings.py"), "foley": ("data", "index.db")}                      # settings.py holds CONTENT
CONTENT = {"verdicts": "analytics/approvals.jsonl", "made_of": "saves/other", "now": "exports", "older": ("saves/_superseded", "saves/_scrapped")}
MADE = {"plan": "episode.json", "effects": "sfx.json"}                                         # in made_of/<video id>/
READS = {("videos",): ("id", "brand", "title", "status", "duration", "features", "voice", "world", "file", "posted_on", "never_post", "decision", "history", "export_stamp", "captions", "promise"),
         ("ideas", "ideas"): ("id", "brand", "title", "text", "score", "why"), ("sounds", "uses"): ("video_id", "platform", "title", "artist", "sound_id"),
         ("analytics", "readings"): ("video_id", "platform", "age_hours", "snapshot_at", "m")}   # lists in the answer of app/reader.py and their fields
VIDEO = (".mp4", ".mov", ".m4v", ".webm", ".mkv")
STILL = (".png", ".jpg", ".jpeg", ".webp")
SAY = {"approve": "OK", "changes": "wants changes", "reject": "NO"}


# ---- the content project, only read ---------------------------------------------------------------------------------------
def content(app) -> Path:
    """Its folder, from Airtime's own settings."""
    spec = importlib.util.spec_from_file_location("overarch_airtime_content", inside(app.folder, *APP["settings"]))
    m = importlib.util.module_from_spec(spec)
    keep, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    try:
        spec.loader.exec_module(m)
        p = Path(str(m.CONTENT))
    except Exception as e:   # settings.py is a program and can fail in any way
        log(f"Airtime's app/settings.py: {type(e).__name__}: {e}")
        raise Refused("Airtime's content folder isn't known: its app/settings.py can't be read.") from None
    finally:
        sys.dont_write_bytecode = keep
    if not p.is_dir():
        raise Refused("Airtime's content folder isn't there.")
    return p


def read(app, cancel) -> dict:
    """Everything Airtime's own reader knows. Takes some seconds."""
    return _air(app, cancel)


def videos(d: dict) -> list[dict]:
    return [v for v in d.get("videos") or [] if isinstance(v, dict) and isinstance(v.get("id"), str)]


def video_id(v: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{2,119}", v) or ".." in v:
        raise Refused(f"“{line(v, 60)}” is no id of a video.")
    return v


def shape(app, cancel) -> list[str]:
    """What is missing of what these tools read."""
    top, d = content(app), read(app, cancel)
    out = [f"the content folder has no {p}" for p in (CONTENT["verdicts"], CONTENT["made_of"], CONTENT["now"], *CONTENT["older"]) if not (top / p).exists()]
    for where, fields in READS.items():
        rows = d
        for k in where:
            rows = rows.get(k) if isinstance(rows, dict) else None
        if not isinstance(rows, list):
            out.append(f"Airtime's reader gives no {'.'.join(where)}")
        elif rows:
            out += [f"Airtime's reader gives no {'.'.join(where)}.{f}" for f in fields if not any(isinstance(r, dict) and f in r for r in rows)]
    return out


def _json(p: Path) -> tuple:
    """(what is in the file or None, what is wrong with it)"""
    try:
        return json.loads(p.read_text("utf-8-sig")), ""
    except FileNotFoundError:
        return None, ""
    except (OSError, ValueError) as e:
        return None, f"{p.as_posix()} can't be read ({type(e).__name__})."


def verdicts(app) -> tuple[dict, str]:
    '({video id:'
    out: dict = {}
    p, bad = content(app) / CONTENT["verdicts"], 0
    try:
        rows = p.read_text("utf-8-sig", "replace").split("\n")  # only this ends a line: a note may hold U+2028 and the like
    except OSError as e:
        raise Refused(f"The owner's verdicts can't be read: {p.as_posix()} ({type(e).__name__}).") from None
    for x in rows:
        try:
            d = json.loads(x)
            out.setdefault(d["video_id"], []).append({"at": str(d["at"]), "decision": str(d["decision"]), "note": str(d.get("note") or ""), "stamp": str(d.get("artifact_stamp") or "")})
        except (ValueError, KeyError, TypeError):
            bad += bool(x.strip())
    return out, f"{bad} line{'s' if bad > 1 else ''} of {p.name} can't be read, so a verdict may be missing here." if bad else ""


def when(at: str) -> str:
    """2026-11-02T23:31:31-05:00 -> 2026-11-02, 11:31 PM"""
    m = re.match(r"(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)", at or "")
    if not m:
        return line(at, 30)
    h = int(m[2])
    return f"{m[1]}, {h % 12 or 12}:{m[3]} {'AM' if h < 12 else 'PM'}"


def said(v: dict, stamp: str | None = None) -> str:
    'Details left out.'
    old = stamp and v.get("stamp", v.get("artifact_stamp")) and v.get("stamp", v.get("artifact_stamp")) != stamp
    return f"{SAY.get(v.get('decision'), line(v.get('decision'), 20))} ({when(v.get('at', ''))}{'; about an earlier version of the file' if old else ''})" + (f": “{line(v['note'], 600)}”" if v.get("note") else "")


def _spoken(x) -> str:
    """A beat's words: a text, {"t": text}, or a list of these."""
    return " ".join(_spoken(y) for y in x) if isinstance(x, list) else str(x.get("t") or "") if isinstance(x, dict) else str(x or "")


def made_of(app) -> tuple[list[dict], list[str]]:
    """(what every video was made of: its sound effects, hook and first words; what could not be read)"""
    out, wrong = [], []
    top = content(app) / CONTENT["made_of"]
    if not top.is_dir():
        return out, [f"{top.as_posix()} is not there."]
    for d in sorted(p for p in top.glob("*") if p.is_dir()):
        (e, bad), (s, worse) = _json(d / MADE["plan"]), _json(d / MADE["effects"])
        wrong += [x for x in (bad, worse) if x]
        if not isinstance(e, dict) and not isinstance(s, dict):
            continue
        e, s = e if isinstance(e, dict) else {}, s if isinstance(s, dict) else {}
        hook = e.get("hook") if isinstance(e.get("hook"), dict) else {}
        beats = [b for b in e.get("beats") or [] if isinstance(b, dict) and b.get("say")] if isinstance(e.get("beats"), list) else []
        out.append({"id": d.name, "effects": [{"name": str(x["source"]).replace("\\", "/"), "cue": str(x.get("cue") or ""), "frame": x.get("frame")} for x in s.get("sounds") or [] if isinstance(x, dict) and x.get("source")],
                    "hook": " / ".join(_spoken(x) for x in (hook.get("question"), hook.get("first_image")) if x), "first": _spoken(beats[0]["say"]) if beats else ""})
    return out, wrong


def exports(app, id: str) -> list[dict]:
    """Every stored version of one video, the oldest first: {"path", "size", "mtime", "stamp", "where"}"""
    top, found = content(app), []
    for p in (top / CONTENT["now"] / f"{id}.mp4", *(q for old in CONTENT["older"] for q in sorted((top / old).glob(f"**/{id}*.mp4")))):
        if p.is_file():
            st = p.stat()
            found.append({"path": str(p), "size": st.st_size, "mtime": st.st_mtime, "stamp": f"{st.st_size}:{int(st.st_mtime)}", "where": p.parent.relative_to(top).as_posix()})
    return sorted(found, key=lambda x: x["mtime"])


# ---- the tools' own lists -------------------------------------------------------------------------------------------------
def place() -> Path:
    p = folders.store() / "airtime"
    p.mkdir(parents=True, exist_ok=True)
    return p


def own(name: str, empty: dict) -> dict:
    p = place() / f"{name}.json"
    if not p.is_file():
        return empty
    d, _ = _json(p)
    if not isinstance(d, dict) or any(not isinstance(d.get(k), type(v)) for k, v in empty.items()):
        raise Refused(f"{p.as_posix()} is damaged, so nothing was changed. Look at it and put it right, or move it away.")
    return d


def change(name: str, empty: dict, how):
    """how(d) changes the list; what it returns comes back."""
    p = place() / f"{name}.json"
    with fs.Turn(p):
        d = own(name, empty)
        r = how(d)
        fs.write_own(p, d)
    return r


def clips() -> list[dict]:
    return own("clips", {"clips": []})["clips"]


def cuts() -> list[dict]:
    """What cut_list made, the oldest first."""
    return own("cuts", {"cuts": []})["cuts"]


def note_cut(row: dict) -> None:
    def how(d):
        d["cuts"] = [c for c in d["cuts"] if c.get("to") != row["to"]][-499:] + [{**row, "at": time.strftime("%Y-%m-%d %I:%M %p")}]
    change("cuts", {"cuts": []}, how)


def same(a: str, b: str) -> bool:
    return os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))


# ---- sounds, by Foley's number or by path ---------------------------------------------------------------------------------
def foley(app):
    """Foley, which lies beside Airtime, or None."""
    p = Path(app.folder).parent / "foley"
    return SimpleNamespace(id="foley", name="Foley", folder=p, python=app.python, exe=app.exe, missing=lambda: "") if p.joinpath(*APP["foley"]).is_file() else None


def sound(app, v: str, any_licence=False) -> dict:
    f = foley(app)
    if f is not None:
        return fs.sound(f, v, any_licence)
    if re.fullmatch(r"\d{1,9}", v.strip()):
        raise Refused("Foley isn't beside Airtime here, so a sound can't be named by its number. Give a path.")
    p = folders.read_path(v, fs.ENDINGS)
    return {"path": str(p), "name": p.name, "id": None, "from": [{"name": p.name, "source": "not in Foley", "licence": "not known here", "may_be_used": "ask who made or added it", "file": p.as_posix()}]}
