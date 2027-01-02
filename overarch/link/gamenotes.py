"""How old the notes of a game are: which of them changed since Checkpoint read them, and whether a PAUSED.md lies beside them.
Only looked at from outside, name and time; of a PAUSED.md the first line. A file of its own because small.py and the tools in
apps/marquee_games.py both need it (tool.py says why that matters while an update comes)."""
from __future__ import annotations

import os
import re
from pathlib import Path

from .safe import Refused, inside, line, log, when

NOTE = re.compile(r"(CLAUDE|HANDOFF[^/\\]*|PAUSED)\.md", re.I)   # the first two are what Checkpoint reads


def notes(root, game: dict) -> list[tuple[float, str]]:
    """[(changed, "folder/name.md")], the newest first. A game that shares its folder has only the files that are its own."""
    out, own = [], [str(f).lower() for f in game.get("files") or []]
    for f in game.get("folders") or []:
        try:
            for e in os.scandir(inside(Path(root), *str(f).split("/"))):
                if NOTE.fullmatch(e.name) and e.is_file(follow_symlinks=False) and (not own or e.name.lower() in own):
                    out.append((e.stat().st_mtime, f"{f}/{e.name}"))
        except (Refused, OSError) as e:
            log(f"the notes in {f} can't be looked at: {type(e).__name__}")
    return sorted(out, reverse=True)


def about(root, game: dict, read) -> dict:
    """{"text": what to know before believing the reading, "last_note", "changed", "changed_since": [...], "paused_file"}"""
    every = notes(root, game)
    since = [(t, n) for t, n in every if isinstance(read, (int, float)) and t > read]
    paused = next((n for _, n in every if n.lower().endswith("/paused.md")), "")
    said = []
    if since:
        said.append(f"{len(since)} note{'s' * (len(since) != 1)} changed after that: " + ", ".join(f"{line(n, 120)} ({when(t)})" for t, n in since[:5])
                    + (f" and {len(since) - 5} more" if len(since) > 5 else "") + ". Read the newest before you go by this status.")
    elif every and isinstance(read, (int, float)):
        said.append("None of its notes changed after that.")
    if paused:
        said.append(f"There is a {line(paused, 120)}{_first(root, paused)}: read it before you start anything.")
    return {"text": " ".join(said), "last_note": every[0][1] if every else "", "changed": when(every[0][0]) if every else "",
            "changed_since": [n for _, n in since], "paused_file": paused}


def _first(root, name: str) -> str:
    """The first line of it, as a quote."""
    try:
        with open(inside(Path(root), *name.split("/")), encoding="utf-8-sig", errors="replace") as f:
            s = next((x.strip("# \t\r\n") for x in f if x.strip("# \t\r\n")), "")
        return f", “{line(s, 160)}”" if s else ""
    except OSError as e:
        log(f"{name} can't be read: {type(e).__name__}")
        return " (it can't be read right now)"
