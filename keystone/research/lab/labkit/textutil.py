"""Tokenising, TF-IDF cosine similarity and small stats helpers (standard library only)."""
from __future__ import annotations

import math
import re
from collections import Counter

# Function words: kept in the model (a first word like "I" can be a pattern) but never shown as a "hook word".
STOP = frozenset("""a an and are as at be but by for from has have he her his i if in into is it its me my no not of on or
our she so than that the their them they this to up us was we were what when who why will with you your""".split())

_MULT = re.compile(r"\d[\d,\.]*\s*[x×]\b", re.I)


def normalize(text: str) -> str:
    text = str(text or "").replace("×", "x").replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    text = text.replace("�", "")
    return text


def tokens(text: str, keep_stop: bool = True) -> list:
    """Lowercase word tokens. '10,000x' -> 'NUMx', other numbers -> 'NUM', 'SSS-Rank' -> 'sss','rank'."""
    text = normalize(text)
    text = _MULT.sub(" NUMx ", text)
    text = re.sub(r"\b\d[\d,\.]*\b", " NUM ", text)
    out = []
    for w in re.findall(r"[A-Za-z][A-Za-z']*|NUMx|NUM", text):
        w = w.lower() if w not in ("NUMx", "NUM") else w
        w = re.sub(r"'s$", "", w).strip("'")
        if not w:
            continue
        if not keep_stop and w in STOP:
            continue
        out.append(w)
    return out


def ngrams(toks: list, n: int) -> list:
    return [" ".join(toks[i:i + n]) for i in range(len(toks) - n + 1)]


def median(xs: list) -> float | None:
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    k = len(xs)
    return xs[k // 2] if k % 2 else (xs[k // 2 - 1] + xs[k // 2]) / 2


def percentile(xs: list, q: float) -> float | None:
    """Linear-interpolated q-quantile (q in 0..1)."""
    xs = sorted(x for x in xs if x is not None)
    if not xs:
        return None
    if len(xs) == 1:
        return xs[0]
    pos = q * (len(xs) - 1)
    lo, hi = int(math.floor(pos)), int(math.ceil(pos))
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)


def rank_of(xs: list, v: float) -> float:
    """Share of xs that are below v (0..1), ties counted half."""
    xs = [x for x in xs if x is not None]
    if not xs:
        return 0.0
    below = sum(1 for x in xs if x < v)
    equal = sum(1 for x in xs if x == v)
    return (below + equal / 2) / len(xs)


class TfIdf:
    """Sparse TF-IDF over token lists. `fit` on documents, then `vector(tokens)` / `cosine(a, b)`."""

    def __init__(self, docs: list):
        n = len(docs)
        df = Counter()
        for d in docs:
            df.update(set(d))
        self.n = n
        self.idf = {t: math.log((1 + n) / (1 + c)) + 1.0 for t, c in df.items()}
        self.vecs = [self.vector(d) for d in docs]

    def vector(self, toks: list) -> dict:
        tf = Counter(t for t in toks if t in self.idf)
        v = {t: (1 + math.log(c)) * self.idf[t] for t, c in tf.items()}
        norm = math.sqrt(sum(x * x for x in v.values()))
        return {t: x / norm for t, x in v.items()} if norm else {}

    @staticmethod
    def cosine(a: dict, b: dict) -> float:
        if len(a) > len(b):
            a, b = b, a
        return sum(x * b.get(t, 0.0) for t, x in a.items())

    def top(self, query_tokens: list, k: int = 10, exclude: set | None = None) -> list:
        q = self.vector(query_tokens)
        scored = [(self.cosine(q, v), i) for i, v in enumerate(self.vecs) if not exclude or i not in exclude]
        scored = [(s, i) for s, i in scored if s > 0]
        scored.sort(reverse=True)
        return scored[:k]
