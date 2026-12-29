"""Title and blurb scoring. Nothing is hard-coded: hook words, formulas and lengths are learned from the market data.

Population: the ranked books of one type (default novel). Each is "now" (on a season board, the site's shortest window)
or "before" (charting only on longer boards). For every feature f (a word, a two-word phrase, a first word, a shape such
as a colon formula or a length bin) the model keeps:

  heat(f) = ln share_now(f) - ln share_before(f)        (add-a smoothing)  -> is it rising or fading?
  perf(f) = shrunk mean of ln(views/day) of books with f minus the overall mean  -> do those books read well?
  weight(f) = heat + perf      (0 until f is seen in at least `min_support` books)

A title's raw score adds the weights of its features: word/phrase contributions with decay (best first, so a title
isn't rewarded for stacking synonyms), shape/length/first-word contributions plainly. The 0-100 score is the percentile
of that raw score among the ranked titles' own scores, each computed leave-one-out so a book never votes for itself.
"""
from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from . import textutil as tu

DECAY = 0.7
PERF_SHRINK = 8.0
SMOOTH = 0.5


# ---- featurizers -------------------------------------------------------------------------------------------------
def len_bin(n: int) -> str:
    for hi, name in ((2, "1-2"), (4, "3-4"), (6, "5-6"), (8, "7-8"), (11, "9-11")):
        if n <= hi:
            return name
    return "12+"


def title_features(title: str) -> set:
    t = tu.normalize(title)
    toks = tu.tokens(t)
    f = set()
    for w in set(toks):
        f.add("w:" + w)
    for bg in set(tu.ngrams(toks, 2)):
        a, b = bg.split(" ")
        if "NUM" in (a, b):
            continue            # 'hero 99' is a book number, not a pattern
        if not (a in tu.STOP and b in tu.STOP):
            f.add("b:" + bg)
    if toks:
        f.add("first:" + toks[0])
    f.add("len:" + len_bin(len(toks)))
    if ":" in t:
        f.add("shape:colon")
    if "?" in t:
        f.add("shape:question")
    if "!" in t:
        f.add("shape:exclaim")
    if t.strip().startswith("#"):
        f.add("shape:hash")
    if "," in t:
        f.add("shape:comma")
    if re.search(r"[\(\[（【]", t):
        f.add("shape:brackets")
    if "NUM" in toks or "NUMx" in toks:
        f.add("shape:number")
    return f


def blurb_features(text: str) -> set:
    """Blurbs in the data are cut at 500 characters, so a candidate blurb is cut the same way."""
    t = tu.normalize(text)[:500]
    toks = tu.tokens(t, keep_stop=False)
    f = {"w:" + w for w in set(toks)}
    paras = [p for p in re.split(r"\n\s*\n|\n", t) if p.strip()]
    f.add("para:" + ("1" if len(paras) <= 1 else "2-3" if len(paras) <= 3 else "4-6" if len(paras) <= 6 else "7+"))
    if paras:
        n = len(tu.tokens(paras[0]))
        f.add("first_line:" + ("short" if n <= 12 else "mid" if n <= 24 else "long"))
    if "[" in t:
        f.add("shape:system_box")
    if "?" in t:
        f.add("shape:question")
    if re.search(r"\d", t):
        f.add("shape:number")
    if '"' in t:
        f.add("shape:quote")
    return f


def display_name(feat: str) -> str:
    kind, _, val = feat.partition(":")
    names = {"w": "word", "b": "phrase", "first": "first word", "len": "title length (words)",
             "shape": "shape", "para": "paragraphs", "first_line": "opening line"}
    if kind in ("w", "b"):
        return val.replace("NUMx", "N-x number (10,000x)").replace("NUM", "number")
    if kind == "shape":
        return {"colon": 'colon formula "X: Y"', "question": "question mark", "exclaim": "exclamation mark",
                "hash": "starts with #", "comma": "comma", "brackets": "brackets", "number": "contains a number",
                "system_box": "[system box] in blurb", "quote": "quoted speech"}.get(val, val)
    return f"{names.get(kind, kind)} {val}"


# ---- the model ---------------------------------------------------------------------------------------------------
@dataclass
class Row:
    feat: str
    n: int            # books with the feature
    n_now: int
    n_base: int
    share_now: float
    share_base: float
    heat: float
    perf: float
    weight: float
    median_vpd: float | None


class PatternModel:
    def __init__(self, books: list, featurizer, text_of, min_support: int = 4):
        self.featurizer = featurizer
        self.min_support = min_support
        self.books = [b for b in books if text_of(b)]
        self.feats = {b.id: featurizer(text_of(b)) for b in self.books}
        self.now = {b.id: b.on_season for b in self.books}
        self.lv = {b.id: (math.log(b.vpd) if b.vpd and b.vpd > 0 else None) for b in self.books}
        self.N_now = sum(1 for b in self.books if self.now[b.id])
        self.N_base = len(self.books) - self.N_now
        lvs = [v for v in self.lv.values() if v is not None]
        self.mu = sum(lvs) / len(lvs) if lvs else 0.0
        self.cnt = Counter()
        self.cnt_now = Counter()
        self.lv_sum = defaultdict(float)
        self.lv_n = Counter()
        self.vpds = defaultdict(list)
        for b in self.books:
            for f in self.feats[b.id]:
                self.cnt[f] += 1
                if self.now[b.id]:
                    self.cnt_now[f] += 1
                if self.lv[b.id] is not None:
                    self.lv_sum[f] += self.lv[b.id]
                    self.lv_n[f] += 1
                    self.vpds[f].append(b.vpd)

    # weight of one feature, optionally leaving one book out
    def _stats(self, f: str, loo=None):
        n, n_now = self.cnt[f], self.cnt_now[f]
        s, k = self.lv_sum[f], self.lv_n[f]
        N_now, N_base = self.N_now, self.N_base
        if loo is not None and f in self.feats[loo.id]:
            n -= 1
            if self.now[loo.id]:
                n_now -= 1
            if self.lv[loo.id] is not None:
                s -= self.lv[loo.id]
                k -= 1
        if loo is not None:
            if self.now[loo.id]:
                N_now -= 1
            else:
                N_base -= 1
        return n, n_now, s, k, N_now, N_base

    def weight(self, f: str, loo=None) -> float:
        n, n_now, s, k, N_now, N_base = self._stats(f, loo)
        if n < self.min_support or N_now <= 0 or N_base <= 0:
            return 0.0
        a = SMOOTH
        heat = math.log((n_now + a) / (N_now + 2 * a)) - math.log((n - n_now + a) / (N_base + 2 * a))
        perf = (s / k - self.mu) * k / (k + PERF_SHRINK) if k else 0.0
        return heat + perf

    def row(self, f: str) -> Row:
        n, n_now, s, k, N_now, N_base = self._stats(f)
        a = SMOOTH
        heat = math.log((n_now + a) / (N_now + 2 * a)) - math.log((n - n_now + a) / (N_base + 2 * a))
        perf = (s / k - self.mu) * k / (k + PERF_SHRINK) if k else 0.0
        return Row(f, n, n_now, n - n_now, n_now / max(N_now, 1), (n - n_now) / max(N_base, 1), heat, perf,
                   heat + perf if n >= self.min_support else 0.0, tu.median(self.vpds[f]))

    # scoring ------------------------------------------------------------------------------------------------------
    @staticmethod
    def combine(contribs: dict) -> float:
        """Words and phrases decay (best first); everything else adds up."""
        words = [(f, w) for f, w in contribs.items() if f.startswith(("w:", "b:", "first:"))]
        rest = [w for f, w in contribs.items() if not f.startswith(("w:", "b:", "first:"))]
        pos = sorted((w for _, w in words if w > 0), reverse=True)
        neg = sorted((w for _, w in words if w < 0))
        total = sum(w * DECAY ** i for i, w in enumerate(pos)) + sum(w * DECAY ** i for i, w in enumerate(neg))
        return total + sum(rest)

    def contributions(self, feats: set, loo=None) -> dict:
        out = {}
        for f in feats:
            if _stop_only(f):
                continue
            w = self.weight(f, loo)
            if w:
                out[f] = w
        return out

    def raw(self, text: str) -> tuple:
        feats = self.featurizer(text)
        c = self.contributions(feats)
        return self.combine(c), c

    def corpus_scores(self) -> list:
        if not hasattr(self, "_corpus"):
            self._corpus = [self.combine(self.contributions(self.feats[b.id], loo=b)) for b in self.books]
        return self._corpus

    def score(self, text: str) -> dict:
        raw, contribs = self.raw(text)
        corpus = self.corpus_scores()
        pct = tu.rank_of(corpus, raw)
        now_scores = [s for s, b in zip(corpus, self.books) if self.now[b.id]]
        return {"raw": raw, "score": round(pct * 100), "contribs": contribs,
                "median_raw": tu.median(corpus), "median_now": tu.median(now_scores)}

    # reports ------------------------------------------------------------------------------------------------------
    def rows(self, prefixes=("w:", "b:", "first:", "shape:", "len:", "para:", "first_line:")) -> list:
        return [self.row(f) for f in self.cnt if f.startswith(prefixes) and self.cnt[f] >= self.min_support]

    def _shadowed(self, r: Row) -> bool:
        """'the apocalypse' is just 'apocalypse' when the two cover (nearly) the same books."""
        if not r.feat.startswith("b:"):
            return False
        a, b = r.feat[2:].split(" ")
        if a in ("the", "a", "an"):
            return True
        for stop, word in ((a, b), (b, a)):
            if stop in tu.STOP and word not in tu.STOP and self.cnt["w:" + word] - r.n <= 1:
                return True
        return False

    def rising(self, k: int = 12, kinds=("w:", "b:"), min_now: int = 3) -> list:
        rs = [r for r in self.rows(kinds) if r.n_now >= min_now and r.weight > 0 and not _stop_only(r.feat) and not self._shadowed(r)]
        rs = _dedupe_family(sorted(rs, key=lambda r: -r.weight))
        return rs[:k]

    def fading(self, k: int = 12, kinds=("w:", "b:"), min_base: int = 4) -> list:
        rs = [r for r in self.rows(kinds) if r.n_base >= min_base and r.weight < -0.3 and not _stop_only(r.feat) and not self._shadowed(r)]
        rs = _dedupe_family(sorted(rs, key=lambda r: r.weight))
        return rs[:k]


def _stop_only(feat: str) -> bool:
    kind, _, val = feat.partition(":")
    if kind not in ("w", "b"):
        return False
    return all(t in tu.STOP for t in val.split(" "))


def _dedupe_family(rows: list) -> list:
    """Keep 'sss rank' but drop 'sss' and 'rank' when the phrase carries the same books (phrase supports within 1)."""
    keep = []
    phr = [r for r in rows if r.feat.startswith("b:")]
    for r in rows:
        if r.feat.startswith("w:"):
            w = r.feat[2:]
            if any(w in p.feat[2:].split(" ") and abs(p.n - r.n) <= 1 for p in phr):
                continue
        keep.append(r)
    return keep


# ---- surface forms and variants ----------------------------------------------------------------------------------
def surface_form(feat: str, titles: list) -> str:
    """The most common way a learned feature is actually written: 'sss' -> 'SSS', 'numx' -> '10,000x'."""
    val = feat.split(":", 1)[1]
    if val == "NUMx":
        found = Counter(m.group(0).replace(" ", "") for t in titles for m in _find(r"\d[\d,\.]*\s*[x×]\b", t))
        return (found.most_common(1)[0][0].replace("×", "x") if found else "10x")
    if val == "NUM":
        return "100"
    parts = [r"\d[\d,\.]*\s*x" if p == "NUMx" else re.escape(p) for p in val.split(" ")]
    pat = r"\b" + r"[\s\-]+".join(parts) + r"\b"
    found = Counter(m.group(0) for t in titles for m in _find(pat, tu.normalize(t), re.I))
    if not found:
        return val
    best = found.most_common(1)[0][0]
    return best


def _find(pat, text, flags=0):
    return list(re.finditer(pat, text, flags))


@dataclass
class Variant:
    title: str
    how: str
    score: int
    delta: int = 0
    raw: float = 0.0


def make_variants(model: PatternModel, title: str, titles_corpus: list, k: int = 3) -> list:
    """Template variants: a learned rising hook added in front, behind (colon formula) or in place of a fading word."""
    toks_have = set(tu.tokens(title))
    hooks = []
    used = set()
    for r in model.rising(k=14, min_now=4):
        val = r.feat.split(":", 1)[1]
        parts = set(val.split(" ")) - tu.STOP
        if any(p in tu.STOP for p in val.split(" ")):
            continue
        if parts & toks_have or parts & used or val in ("NUM",):
            continue
        used |= parts
        hooks.append((r, surface_form(r.feat, titles_corpus)))
        if len(hooks) >= 6:
            break
    core = title.strip().rstrip(".!?")
    head, tail = (core.split(":", 1) + [""])[:2] if ":" in core else (core, "")
    head, tail = head.strip(), tail.strip()
    pool = {}

    def add(t, how):
        t = re.sub(r"\s+", " ", t).strip()
        if t and t.lower() != title.strip().lower() and t not in pool:
            pool[t] = how

    for r, h in hooks:
        H = h if h.isupper() or any(ch.isdigit() for ch in h) else h[:1].upper() + h[1:]
        if tail:
            add(f"{H} {head}: {tail}", f"hook as a prefix: '{H}'")
            add(f"{H}: {head}", f"hook up front, tail dropped: '{H}'")
            add(f"{head}: {H}", f"hook replaces the tail: '{H}'")
        else:
            add(f"{H}: {core}", f"hook up front: '{H}'")
            add(f"{core}: {H}", f"hook as the second half: '{H}'")
            add(f"{H} {core}", f"hook as a prefix: '{H}'")
    for r in model.fading(k=6):
        val = r.feat.split(":", 1)[1]
        if " " not in val and val in toks_have:
            new = re.sub(r"\b" + re.escape(val) + r"\b[\s\-]*", "", core, flags=re.I).strip(" :,-")
            if len(tu.tokens(new)) >= 2:
                add(new, f"drop fading word '{val}'")
    base = model.score(title)["score"]
    scored = []
    for t, how in pool.items():
        sc = model.score(t)
        scored.append(Variant(t, how, sc["score"], sc["score"] - base, sc["raw"]))
    scored.sort(key=lambda v: -v.raw)
    out, used_how = [], set()
    for v in scored:   # one variant per distinct idea
        key = v.how.split("'")[1] if "'" in v.how else v.how
        if key in used_how:
            continue
        used_how.add(key)
        out.append(v)
        if len(out) >= k:
            break
    return out


def llm_prompt(model: PatternModel, title: str, blurb: str, comps: list, variants: list) -> str:
    rise = ", ".join(f"{display_name(r.feat)} ({r.share_now:.0%} of season titles vs {r.share_base:.0%} before)"
                     for r in model.rising(k=8))
    fade = ", ".join(f"{display_name(r.feat)} ({r.share_now:.0%} vs {r.share_base:.0%})" for r in model.fading(k=6))
    lines = [
        "You are naming a web novel for Webnovel.com. Use the market data below; do not copy existing titles.",
        "",
        f"Candidate title: {title}",
        f"Candidate blurb: {blurb.strip() or '(none yet)'}",
        "",
        f"Rising in titles on the season boards (now vs before): {rise or 'n/a'}",
        f"Fading: {fade or 'n/a'}",
        "Closest charting books: " + "; ".join(f"{c}" for c in comps[:5]),
        "Template variants already considered: " + "; ".join(v.title for v in variants),
        "",
        "Write 10 title variants. Keep the premise of the candidate. Mix: 3 that stack a rising hook, 3 that use the "
        "colon formula 'Hook: Premise', 2 short punchy ones (under 6 words), 2 that avoid the fading patterns. "
        "For each, give one line on what it promises the reader in the first five words. Then rewrite the blurb's "
        "first two lines so the hook lands in the opening sentence.",
    ]
    return "\n".join(lines)
