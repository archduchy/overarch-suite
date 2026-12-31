"""Which files are only for looking at. A tool that hands a file to an app asks here first (through folders.read_path and
tools._do), so a reference picture of somebody else never lands in a game by mistake.

A file counts as one when it lies in a library's own folder or in a reference board of the toolkit, or when it is, byte for byte, a
file a library knows, whatever it is called now. A cut or newly saved copy is not recognised. Standard library only."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from urllib.parse import unquote

from . import folders
from .safe import Refused, line, log
from .shelfkit import store as st

LIST, HOME, BOARDS = "references.jsonl", "references", "_boards"
MAY = frozenset(("taste_ask", "taste_import", "ask_owner", "ref_put", "ref_set", "blind_make", "feedback", "texts_list", "table_whatif", "table_change", "project_set"))   # they show, keep or ask, and hand nothing on
LIST_CAP = 20_000_000   # as every list of a shelf
_held: dict = {}


def rows(p: Path) -> list[dict]:
    """The lines of one references.jsonl that are whole; the others are named in the log."""
    try:
        s = os.stat(p)
    except (FileNotFoundError, NotADirectoryError):
        return []
    if s.st_size > LIST_CAP:
        raise Refused(f"{p.as_posix()} is larger than {LIST_CAP // 1_000_000} MB, so what is only for study can't be told from it.")
    mark = (s.st_mtime_ns, s.st_size)
    if _held.get(str(p), (None,))[0] != mark:
        out = []
        for n, r in enumerate(p.read_bytes().split(b"\n"), 1):
            if not r.strip():
                continue
            try:
                d = json.loads(r.decode("utf-8-sig"))
                if not isinstance(d, dict) or not isinstance(d.get("id"), str):
                    raise ValueError("no id")
                out.append(d)
            except (ValueError, RecursionError) as e:
                log(f"{p}, line {n}: {e!r}")
        _held[str(p)] = (mark, out)
    return _held[str(p)][1]


def _lists() -> list[Path]:
    """Every library the call can know: of the folders that may be used, their projects, and those kept with Overarch."""
    call = folders._call.get()
    if call is not None and call.libraries is not None:
        return call.libraries
    out = []
    for t in st._tops():
        for p in (t, *t.parents):
            if any(folders._under(str(p), str(x)) for x in st._tops()):
                out.append(p / st.NAME / LIST)
        try:
            out += [Path(d.path) / st.NAME / LIST for d in os.scandir(t) if d.is_dir(follow_symlinks=False)]
        except OSError as e:
            log(f"{t}: {e!r}")
    own = folders.store() / "shelf"
    if own.is_dir():
        out += [Path(d.path) / LIST for d in os.scandir(own) if d.is_dir()]
    out = list(dict.fromkeys(p for p in out if p.is_file()))
    if call is not None:
        call.libraries = out
    return out


def only(p) -> dict | None:
    """The reference this file is, when it is only for study. {"name", "id", "why"}"""
    p = Path(folders._real(p))
    parts = [x.casefold() for x in p.parts]
    if BOARDS in parts:
        return {"name": p.name, "id": "", "why": "it lies in a reference board"}
    for n in range(len(parts) - 2):
        if parts[n] == st.NAME and parts[n + 1] == HOME:
            home = Path(*p.parts[:n + 1])
            rel = "/".join(p.parts[n + 1:])
            got = [r for r in rows(home / LIST) if str(r.get("file", "")).casefold() == rel.casefold()]
            last = next((r for r in reversed(rows(home / LIST)) if got and r["id"] == got[-1]["id"] and "study_only" in r), None)
            if last is None or last["study_only"] is not False:
                return {"name": (got[-1].get("name") if got else "") or p.name, "id": got[-1]["id"] if got else "", "why": "it lies in the reference library"}
            return None
    try:
        size = os.path.getsize(p)
    except FileNotFoundError:
        return None
    except OSError as e:
        raise Refused(f"“{p.as_posix()}” can't be read ({e.strerror or type(e).__name__}), so it isn't known whether it is only for study.") from None
    sha = None
    for at in _lists():
        free = {}
        for r in rows(at):
            if "study_only" in r:
                free[r["id"]] = r["study_only"]
        for r in rows(at):
            if r.get("bytes") == size and r.get("sha256") and free.get(r["id"]) is not False:
                sha = sha or st.checksum(p, st.READ_CAP)[0]
                if r["sha256"] == sha:
                    return {"name": r.get("name") or p.name, "id": r["id"], "why": "it is the same file as this reference"}
    return None


def refuse(p) -> None:
    if x := only(p):
        raise Refused(f"“{line(x['name'], 80)}”{' (' + x['id'] + ')' if x['id'] else ''} is a reference only for study: {x['why']}. It may be looked at (ref_find, compare, measure), "
                      "but no tool gives it to an app, a shelf or a game. Make an own one after it. Only the owner can say that it may be used.")


def refuse_folder(p) -> None:
    parts = [x.casefold() for x in Path(p).parts]
    if BOARDS in parts or any(parts[n] == st.NAME and parts[n + 1:n + 2] == [HOME] for n in range(len(parts))):
        raise Refused(f"“{Path(p).as_posix()}” holds references that are only for study. No tool gives them to an app, a shelf or a game.")


def refuse_in(args, deep=0) -> None:
    """For an app that brings its own tools: every text in the inputs that is the path of a file."""
    if deep > 12:
        return
    if isinstance(args, dict):
        args = list(args.values())
    if isinstance(args, list):
        for x in args:
            refuse_in(x, deep + 1)
    elif isinstance(args, str) and 4 < len(args) < 1000 and "\n" not in args:
        s = unquote(re.sub(r"^file:/{2,3}", "", args, flags=re.I)) if args[:5].lower() == "file:" else args
        if os.path.isabs(s) or re.search(r"[\\/]", s) and folders.project():
            p = s if os.path.isabs(s) else str(folders.project() / s)
            if os.path.isfile(p):
                refuse(p)
            elif os.path.isdir(p):
                refuse_folder(folders._real(p))
