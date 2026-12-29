"""Comparable books: TF-IDF cosine over title + blurb + tags + genre."""
from __future__ import annotations

from dataclasses import dataclass

from . import textutil as tu
from .loader import norm_tag


def stem(w: str) -> str:
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def words(text: str) -> list:
    return [stem(w) for w in tu.tokens(text, keep_stop=False) if w not in ("NUM",)]


def doc_tokens(b) -> list:
    out = words(b.title) * 2 + words(b.blurb)
    out += ["tag:" + t for t in b.tags] * 2
    if b.genre:
        out.append("genre:" + norm_tag(b.genre))
    return out


@dataclass
class Comp:
    book: object
    sim: float
    shared_tags: list


class CompIndex:
    def __init__(self, books: list):
        self.books = books
        self.tfidf = tu.TfIdf([doc_tokens(b) for b in books])
        self.tagset = {t for b in books for t in b.tags}

    def query_tokens(self, text: str, tags: list | None = None) -> tuple:
        """Free text plus any phrase that is a known tag ('weak to strong' -> WEAKTOSTRONG). Returns (tokens, tags)."""
        raw = [w for w in tu.tokens(text, keep_stop=True)]
        found = set(norm_tag(t) for t in (tags or []))
        for n in (1, 2, 3):
            for g in tu.ngrams(raw, n):
                nt = norm_tag(g)
                if nt in self.tagset:
                    found.add(nt)
        toks = words(text) + ["tag:" + t for t in sorted(found)] * 2
        return toks, sorted(found)

    def find(self, text: str, tags: list | None = None, k: int = 10, only_tags: bool = False) -> list:
        toks, qtags = self.query_tokens(text, tags)
        res = []
        for s, i in self.tfidf.top(toks, k=k):
            b = self.books[i]
            res.append(Comp(b, s, [t for t in b.tags if t in qtags]))
        return res


def summarize(comps: list) -> dict:
    bs = [c.book for c in comps]
    return {
        "n": len(bs),
        "median_vpd": tu.median([b.vpd for b in bs]),
        "median_age": tu.median([b.age_days for b in bs]),
        "median_chapters": tu.median([b.chapters for b in bs]),
        "median_rating": tu.median([b.rating for b in bs if b.rating and (b.ratings or 0) >= 10]),
        "season_share": sum(1 for b in bs if b.on_season) / len(bs) if bs else 0.0,
    }
