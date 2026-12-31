"""The desk: numbers and texts of a game, the reference library, the blind look and the project's settings. One file per group;
this one gathers their tools for link/tools.py."""
from __future__ import annotations

from .. import folders
from ..shelfkit import store as st
from . import balance, blind, refs, settings, texts

PARTS = (balance, texts, refs, blind, settings)
TOOLS = [t for p in PARTS for t in p.TOOLS]


def health(app) -> list[str]:
    """What is wrong with the lists of the project; [] when there is none or nothing is wrong."""
    if folders.project() is None:
        return []
    s = st.which()
    bad = settings.read(s).get("bad", [])
    gone = sum(refs.place(s, r)[0] is None for r in refs.every(s))
    return [*(f"{(s.root / settings.FILE).as_posix()}: {k} is in the wrong form" for k in bad), *([f"{gone} references of {s.name}: their file is gone or can't be read (ref_find names them)"] if gone else [])]


def search(app, words: str, cancel) -> list[str]:
    if folders.project() is None:
        return []
    s, asked = st.which(), words.casefold().split()
    out = [f"reference: {r['id']} “{r['name']}” · {refs._facts(r)}" for r in refs.every(s) if refs._score(r, asked)]
    return out + [f"project folder: {n}, {p}" for n, p in settings.read(s).get("folders", {}).items() if all(w in n.casefold() for w in asked)]
