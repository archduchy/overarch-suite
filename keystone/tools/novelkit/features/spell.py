"""The spelling marks of the two editors (page/85-edit.js): which words are not English words. The window has no spelling
check of its own, so this answers from the word list in words/, on this PC only. Nothing is written."""
from __future__ import annotations

import threading
from pathlib import Path

from . import action
from ..spelling import Spelling

MOST, LONGEST = 5000, 60  # words of one question; the page splits longer ones
_LOCK = threading.Lock()
_LIST: list[Spelling] = []


def _words() -> Spelling:
    with _LOCK:  # read once, when an editor first asks (a third of a second)
        if not _LIST:
            _LIST.append(Spelling(Path(__file__).resolve().parents[1] / "words"))
        return _LIST[0]


@action("spell.wrong")
def wrong(ctx, words: list) -> dict:
    if not isinstance(words, list) or len(words) > MOST:
        raise ValueError(f"words is a list of at most {MOST}")
    s = _words()
    return {"wrong": [w for w in words if isinstance(w, str) and len(w) <= LONGEST and not s.right(w)]}
