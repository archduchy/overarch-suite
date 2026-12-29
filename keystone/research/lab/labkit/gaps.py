"""Under-served niches: tags and tag pairs whose books earn a lot of readers each, while few books carry them.

Per niche (a tag, a genre, or a pair of tags that co-occur on at least `min_books` ranked books):
  books      ranked books carrying it (supply). If scraper/data/**/tag_supply.json exists it replaces this for
             single tags, because ranked books are only the visible part of supply.
  season     of those, how many are on a season board (the site's shortest window)
  rpb        readers per book: geometric mean of views/day of those books, relative to the whole sample,
             shrunk toward 1 with `SHRINK` pseudo-books so a niche of three lucky books doesn't win
  heat       share on season boards vs share on longer boards, in ln units (clamped)
  score      ln(rpb) + HEAT_W * heat - CROWD_W * ln(books / min_books)

A niche needs rpb > 1 (above-average readers per book) and at most `max_share` of the sample to count as a gap.
"""
from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from itertools import combinations

from . import textutil as tu

SHRINK = 4.0
HEAT_W = 0.5
CROWD_W = 0.35
SMOOTH = 0.5


@dataclass
class Niche:
    name: str
    kind: str                # tag | pair | genre
    books: int
    supply: int
    season: int
    rpb: float
    median_vpd: float | None
    heat: float
    score: float
    thin: bool
    examples: list
    parts: tuple = ()
    ids: frozenset = frozenset()


def _keys(b, with_pairs: bool) -> list:
    tags = sorted(set(b.tags))
    keys = [("tag", t) for t in tags]
    if b.genre:
        keys.append(("genre", b.genre))
    if with_pairs:
        keys += [("pair", f"{x} + {y}") for x, y in combinations(tags, 2)]
    return keys


def find_gaps(books: list, tag_supply: dict | None = None, min_books: int = 3, max_share: float = 0.15,
              pair_min_tag_books: int = 8, kinds=("tag", "pair", "genre")) -> list:
    pool = [b for b in books if b.vpd and b.vpd > 0 and b.tags]
    if len(pool) < 10:
        return []
    lv = {b.id: math.log(b.vpd) for b in pool}
    mu = sum(lv.values()) / len(lv)
    N_now = sum(1 for b in pool if b.on_season)
    N_base = len(pool) - N_now
    single_n = defaultdict(int)
    for b in pool:
        for t in set(b.tags):
            single_n[t] += 1
    groups = defaultdict(list)
    for b in pool:
        tags = sorted(set(b.tags))
        for t in tags:
            groups[("tag", t)].append(b)
        if b.genre:
            groups[("genre", b.genre)].append(b)
        ok = [t for t in tags if single_n[t] >= pair_min_tag_books]
        for x, y in combinations(ok, 2):
            groups[("pair", f"{x} + {y}")].append(b)
    out = []
    for (kind, name), bs in groups.items():
        floor = max(min_books, 4) if kind == "pair" else min_books
        if kind not in kinds or len(bs) < floor or len(bs) / len(pool) > max_share:
            continue
        n = len(bs)
        s = sum(lv[b.id] for b in bs)
        rpb = math.exp((s - n * mu) / (n + SHRINK))      # shrunk geometric-mean ratio
        n_now = sum(1 for b in bs if b.on_season)
        heat = math.log((n_now + SMOOTH) / (N_now + 2 * SMOOTH)) - math.log((n - n_now + SMOOTH) / (N_base + 2 * SMOOTH))
        heat = max(-1.0, min(2.0, heat))
        supply = n
        if kind == "tag" and tag_supply and tag_supply.get(name):
            supply = max(n, tag_supply[name])
        score = math.log(rpb) + HEAT_W * heat - CROWD_W * math.log(supply / min_books)
        ex = sorted(bs, key=lambda b: -b.vpd)[:3]
        out.append(Niche(name, kind, n, supply, n_now, rpb, tu.median([b.vpd for b in bs]), heat, score,
                         n < 5, [b.title for b in ex], tuple(name.split(" + ")) if kind == "pair" else (),
                         frozenset(b.id for b in bs)))
    out = [g for g in out if g.rpb > 1.0]
    # a pair is only interesting if it beats both of its tags on readers per book
    singles = {g.name: g for g in out if g.kind == "tag"}
    allsingles = {}
    for (kind, name), bs in groups.items():
        if kind == "tag":
            n = len(bs)
            allsingles[name] = math.exp((sum(lv[b.id] for b in bs) - n * mu) / (n + SHRINK))
    res = []
    for g in out:
        if g.kind == "pair" and not all(g.rpb >= allsingles.get(p, 1.0) * 0.9 for p in g.parts):
            continue
        res.append(g)
    res.sort(key=lambda g: -g.score)
    kept = []   # drop niches that are the same set of books under another name (ADVENTURE+REBIRTH vs ACTION+REBIRTH)
    for g in res:
        if any(len(g.ids & k.ids) / len(g.ids | k.ids) >= 0.75 for k in kept):
            continue
        kept.append(g)
    return kept
