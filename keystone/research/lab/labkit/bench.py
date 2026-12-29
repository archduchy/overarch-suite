"""Benchmark the writer's own book against ranked books of the same age since launch.

Reads books/<slug>/metrics/chapters.csv (novelkit's per-chapter reader numbers; read-only, parsed here so a change in
novelkit's Python doesn't break this). Columns used: chapter, published, views, follows, favorites, rating.

User totals at day D (days since the first chapter went up):
  views        sum of the per-chapter views logged for chapters published by day D (chapters logged ~7 days after
               release, so the newest chapters are usually missing: the number errs low)
  chapters     highest chapter number published by day D
  collections  largest follows/favorites count logged by day D
  rating       the newest rating logged
Peers are ranked books whose age is within +-35% of D (widened to +-100% until there are 15), so every comparison is
"you at day 30 vs ranked books that are 30 days old today". Ranked books are survivors, which makes this a high bar:
'behind' means below the bottom quarter of books that charted, not that the book is failing.
"""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

from . import textutil as tu
from .loader import parse_date, _num

MIN_PEERS = 15


@dataclass
class UserBook:
    slug: str
    title: str
    launch: date | None
    rows: list = field(default_factory=list)   # dicts with int chapter, date|None published, floats
    path: str = ""
    notes: list = field(default_factory=list)


def _title_from_yaml(p: Path) -> str:
    try:
        for line in p.read_text(encoding="utf-8-sig").splitlines():
            m = re.match(r"\s*title\s*:\s*(.+)", line)
            if m:
                return m.group(1).strip().strip("\"'")
    except OSError:
        pass
    return ""


def load_user_book(books_dir: Path, slug: str) -> UserBook:
    bdir = Path(books_dir) / slug
    ub = UserBook(slug=slug, title=_title_from_yaml(bdir / "book.yaml") or slug, launch=None)
    csv_path = bdir / "metrics" / "chapters.csv"
    if not bdir.is_dir():
        ub.notes.append(f"no book folder {bdir}")
        return ub
    if not csv_path.is_file():
        ub.notes.append(f"no reader numbers yet ({csv_path}); log them with `python novel.py metrics log N --views ...`")
        return ub
    ub.path = str(csv_path)
    text = csv_path.read_text(encoding="utf-8-sig", errors="replace")
    for r in csv.DictReader(io.StringIO(text)):
        try:
            ch = int(str(r.get("chapter", "")).strip())
        except ValueError:
            continue
        ub.rows.append({
            "chapter": ch, "published": parse_date((r.get("published") or "").strip()),
            "views": _num((r.get("views") or "").replace(",", "")),
            "follows": _num((r.get("follows") or "").replace(",", "")),
            "favorites": _num((r.get("favorites") or "").replace(",", "")),
            "rating": _num(r.get("rating")),
        })
    ub.rows.sort(key=lambda r: r["chapter"])
    dates = [r["published"] for r in ub.rows if r["published"]]
    ub.launch = min(dates) if dates else None
    if not dates:
        ub.notes.append("no `published` dates in the metrics file; pass --launch YYYY-MM-DD")
    return ub


def user_at_day(ub: UserBook, day: int) -> dict:
    """The user's numbers as they stood `day` days after launch."""
    rows = ub.rows
    if ub.launch:
        cutoff = ub.launch + timedelta(days=day)
        rows = [r for r in rows if r["published"] is None or r["published"] <= cutoff]
    views = [r["views"] for r in rows if r["views"] is not None]
    coll = [v for r in rows for v in (r["follows"], r["favorites"]) if v is not None]
    ratings = [r["rating"] for r in rows if r["rating"] is not None]
    return {
        "views": sum(views) if views else None,
        "logged_chapters": len(views),
        "chapters": max((r["chapter"] for r in rows), default=None),
        "collections": max(coll) if coll else None,
        "rating": ratings[-1] if ratings else None,
    }


def peers_for(books: list, day: int, book_type: str = "novel") -> tuple:
    """(peers, (lo, hi)) — ranked books near `day` days old."""
    pool = [b for b in books if b.type == book_type and b.age_days is not None]
    for w in (0.35, 0.6, 1.0):
        lo, hi = max(1, int(day * (1 - w))), int(day * (1 + w)) + (3 if day < 20 else 0)
        peers = [b for b in pool if lo <= b.age_days <= hi]
        if len(peers) >= MIN_PEERS or w == 1.0:
            return peers, (lo, hi)
    return [], (day, day)


@dataclass
class MetricResult:
    name: str
    user: float | None
    p25: float | None = None
    median: float | None = None
    p75: float | None = None
    pct: float | None = None       # share of peers below the user
    n_peers: int = 0
    verdict: str = "n/a"
    note: str = ""


def verdict(user, peer_values: list) -> tuple:
    vals = [v for v in peer_values if v is not None]
    if user is None or len(vals) < 5:
        return "n/a", None
    p25, med = tu.percentile(vals, 0.25), tu.median(vals)
    pct = tu.rank_of(vals, user)
    if user >= med:
        return "ahead", pct
    if user >= p25:
        return "on-track", pct
    return "behind", pct


def benchmark(books: list, user: dict, day: int, book_type: str = "novel") -> dict:
    """`user` = {views, chapters, collections, rating}. Returns {'day', 'peers_n', 'range', 'metrics': [MetricResult]}."""
    peers, rng = peers_for(books, day, book_type)
    spec = [
        ("views", [b.views for b in peers]),
        ("chapters", [float(b.chapters) if b.chapters is not None else None for b in peers]),
        ("rating", [b.rating for b in peers if (b.ratings or 0) >= 5]),
    ]
    res = []
    for name, vals in spec:
        vals = [v for v in vals if v is not None]
        v, pct = verdict(user.get(name), vals)
        r = MetricResult(name, user.get(name), tu.percentile(vals, 0.25), tu.median(vals),
                         tu.percentile(vals, 0.75), pct, len(vals), v)
        if name == "rating" and v != "n/a":
            r.note = (f"peer ratings come from {len(vals)} books with at least 5 raters and cluster near 5; a few "
                      "raters swing a new book's rating, so treat this one lightly.")
        res.append(r)
    views = user.get("views")
    coll_user = user.get("collections")
    cpv_user = coll_user / views * 1000 if coll_user is not None and views else None
    cpv_peers = [b.collections_per_view * 1000 for b in peers if b.collections_per_view]
    v, pct = verdict(cpv_user, cpv_peers)
    coll = MetricResult("collections", coll_user, tu.percentile(cpv_peers, 0.25), tu.median(cpv_peers),
                        tu.percentile(cpv_peers, 0.75), pct, len(cpv_peers), v)
    if cpv_user is not None:
        coll.note = f"yours: {cpv_user:.1f} collections per 1,000 views."
    if v == "n/a":
        coll.note += (" The ranked data has no per-book collection counts for most books (only those on a collection "
                      f"board), so {len(cpv_peers)} peers carry the ratio: too few to judge.")
    else:
        coll.note += (" Compared as collections per 1,000 views; peers are books on a collection board, so the bar "
                      "is high.")
    res.insert(2, coll)
    return {"day": day, "peers_n": len(peers), "range": rng, "metrics": res, "peers": peers}
