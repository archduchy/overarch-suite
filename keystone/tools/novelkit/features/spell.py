"""The spelling marks of the two editors (page/85-edit.js) and what their text menu offers (page/94-textmenu.js): which
words are neither English words nor this novel's own. The window has no spelling check of its own, so this answers from the
word list in words/, on this PC only. The novel's own words are its spelling list (features/revise.py, "Spelling") and the
names on its cards. Nothing is written here; revise.spelling_set keeps a word."""
from __future__ import annotations

import threading
from pathlib import Path

from . import _log, action, revise
from ..spelling import Spelling, plain

MOST, LONGEST = 5000, 60  # words of one question; the page splits longer ones
_LOCK = threading.Lock()
_LIST: list[Spelling] = []
_TOLD: set = set()  # what the log already says


def _words() -> Spelling:
    with _LOCK:  # read once, when an editor first asks (a third of a second)
        if not _LIST:
            _LIST.append(Spelling(Path(__file__).resolve().parents[1] / "words"))
        return _LIST[0]


class Own:
    """The words of one novel. "Lin Feng" on a card makes both names right; "dantian" on the list also "Dantian"."""

    def __init__(self, ctx, book):
        self.listed: list[str] = []
        names: list[str] = []
        if book is not None:
            # a list or a card that can't be read just now takes its words away, never the marks
            for what in (lambda: self.listed.extend(revise._spell_words(ctx.book(book))),
                         lambda: names.extend(str(x) for e in ctx.story(book).entities.values()
                                              for x in (e.get("name"), *(e.get("aliases") or [])) if x)):
                try:
                    what()
                except Exception as e:  # noqa: BLE001
                    say = f"spelling marks without the novel's own words: {type(e).__name__}: {e}"
                    if say not in _TOLD:
                        _TOLD.add(say)
                        _log(say)
        self.words = {p for w in (*self.listed, *names) for t in w.split() if len(p := revise._bare(plain(t))) > 1}
        self.words |= {q for p in self.words if "-" in p for q in p.split("-") if len(q) > 1}

    def has(self, word: str) -> bool:
        w = plain(word)
        for x in dict.fromkeys((w, revise._bare(w), w[:-1] if w.endswith("s'") else w)):
            if x in self.words or x[:1].isupper() and x[1:] == x[1:].lower() and x.lower() in self.words:
                return True
            if x.isupper() and (x.lower() in self.words or x.capitalize() in self.words):
                return True
        return False

    def near(self, word: str, most: int = 2) -> list[str]:
        """Its words that this one could be a slip of, the closest first."""
        w = revise._bare(plain(word)).lower()
        k = revise._slips(w)
        got = sorted((d, x) for x in self.words if k and (d := revise._distance(w, x.lower(), k)) <= k) if k else []
        return [x for _d, x in got[:most]]


def _right(s: Spelling, own: Own, w: str) -> bool:
    return s.right(w) or own.has(w) or "-" in w and all(_right(s, own, p) for p in w.split("-") if p)


@action("spell.wrong")
def wrong(ctx, words: list, book: str | None = None) -> dict:
    if not isinstance(words, list) or len(words) > MOST:
        raise ValueError(f"words is a list of at most {MOST}")
    s, own = _words(), Own(ctx, book)
    return {"wrong": [w for w in words if isinstance(w, str) and len(w) <= LONGEST and not _right(s, own, w)]}


@action("spell.near")
def near(ctx, word: str, book: str | None = None) -> dict:
    """One word for the text menu: is it wrong, what could have been meant (the novel's own names first), and which entry of
    the novel's list makes it right (so that it can be taken off again)."""
    if not isinstance(word, str) or not 0 < len(word) <= LONGEST:
        raise ValueError(f"word is a word of at most {LONGEST} letters")
    s, own = _words(), Own(ctx, book)
    bad = not _right(s, own, word)
    same = {plain(word).lower(), revise._bare(plain(word)).lower()}
    out = {"wrong": bad, "near": [], "mine": next((w for w in own.listed if plain(w).lower() in same), None)}
    if bad:
        out["near"] = list(dict.fromkeys((*own.near(word), *s.near(word))))[:5]
    return out
