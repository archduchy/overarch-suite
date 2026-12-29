"""Loader layer: finds the newest market data, merges the sources that exist, tolerates the ones that don't.

Read-only. Sources (all optional, newest wins):
  snapshots/<date>/books.json            602 enriched books (views, chapters, rating, publish date, tags, board ranks)
  scraper/data/<date>/books.json         the webnovel scraper's daily record per book (appearances + details when fetched)
  scraper/data/book_details.json         the scraper's cache of book pages (views, chapters, rating, dates)
  scraper/data/**/tag_supply.json        optional {TAG: books on the platform}; makes `gaps` use real supply
  research/platforms/data/**             other platforms (Royal Road, ScribbleHub...), format still settling
  research/content/data/**               opening-chapter / reader-feedback analysis, format still settling

Every function returns something usable when its folder is missing; problems go into `Market.warnings`.
"""
from __future__ import annotations

import csv
import json
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path

DATE_DIR = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def norm_tag(t: str) -> str:
    """'Overpowered Stories' / 'NO-HAREM' / 'Beast Taming' -> 'OVERPOWERED' / 'NOHAREM' / 'BEASTTAMING'."""
    t = str(t or "").strip().upper()
    t = re.sub(r"\s+STORIES$", "", t)
    return re.sub(r"[^A-Z0-9]", "", t)


def parse_date(s) -> date | None:
    if not s:
        return None
    if isinstance(s, date):
        return s
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).date()
    except ValueError:
        try:
            return date.fromisoformat(str(s)[:10])
        except ValueError:
            return None


def parse_count(x) -> float | None:
    """1234, '1.8M', '390.5K', '12,000' -> float."""
    if x is None or x == "":
        return None
    if isinstance(x, (int, float)):
        return float(x)
    m = re.fullmatch(r"\s*([\d,]*\.?\d+)\s*([KkMmBb]?)\s*", str(x))
    if not m:
        return None
    mult = {"": 1, "k": 1e3, "m": 1e6, "b": 1e9}[m.group(2).lower()]
    return float(m.group(1).replace(",", "")) * mult


def _num(x) -> float | None:
    try:
        return None if x in (None, "") else float(x)
    except (TypeError, ValueError):
        return None


def _read_csv(p: Path, warnings: list) -> list:
    if not p.is_file():
        return []
    try:
        with p.open(encoding="utf-8-sig", newline="") as f:
            return list(csv.DictReader(f))
    except (OSError, csv.Error) as e:
        warnings.append(f"could not read {p}: {e}")
        return []


def _read_json(p: Path, warnings: list[str]):
    try:
        return json.loads(p.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        warnings.append(f"could not read {p}: {e}")
        return None


@dataclass
class Book:
    id: str
    title: str
    type: str = "novel"            # novel | fanfic | comic
    genre: str = ""
    author: str = ""
    tags: list = field(default_factory=list)
    blurb: str = ""
    boards: dict = field(default_factory=dict)   # board -> rank
    scores: dict = field(default_factory=dict)   # board -> score text
    published: date | None = None
    age_days: int | None = None
    chapters: int | None = None
    views: float | None = None
    rating: float | None = None
    ratings: int | None = None
    completed: bool = False
    url: str = ""
    platform: str = "webnovel"
    growth_vpd: float | None = None          # measured views/day between two scraper readings, when there are two
    collections_per_view: float | None = None   # only for books on a collection board

    @property
    def vpd(self) -> float | None:
        """Views per day: the scraper's measured growth once it has two readings, else lifetime views / age (age
        floored at 14 days so day-3 books don't look like rockets)."""
        if self.growth_vpd:
            return self.growth_vpd
        if self.views is None or self.age_days is None:
            return None
        return self.views / max(self.age_days, 14)

    @property
    def season_ranks(self) -> list:
        return [r for b, r in self.boards.items() if "/season/" in b]

    @property
    def on_season(self) -> bool:
        return bool(self.season_ranks)

    @property
    def best_rank(self) -> tuple | None:
        ranked = {b: r for b, r in self.boards.items() if not b.startswith(("home", "browse")) and r}
        season = {b: r for b, r in ranked.items() if "/season/" in b}
        ranked = season or ranked
        if not ranked:
            return None
        b = min(ranked, key=lambda k: ranked[k])
        return b, ranked[b]

    @property
    def home_sections(self) -> list:
        return [b.split("/", 1)[1] for b in self.boards if b.startswith("home/")]


@dataclass
class Market:
    date: date | None = None
    books: list = field(default_factory=list)
    boards: dict = field(default_factory=dict)       # board -> [book ids in rank order]
    sources: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    tag_supply: dict = field(default_factory=dict)   # optional: {TAG: platform-wide book count}
    board_filter: str = "default"                 # 'default' (Original + Contracted) or 'all' (unfiltered @all boards)
    history: list = field(default_factory=list)      # [(date, {board: {book_id: rank}})] oldest first, scraper days only

    def by_id(self) -> dict:
        return {b.id: b for b in self.books}

    def of_type(self, t: str | None) -> list:
        return [b for b in self.books if t in (None, "all") or b.type == t]


def _from_snapshot_record(r: dict, today: date | None) -> Book:
    pub = parse_date(r.get("published"))
    age = r.get("age_days")
    if pub and today:
        age = (today - pub).days
    views = r.get("views_n")
    if views is None:
        views = parse_count(r.get("views"))
    return Book(
        id=str(r.get("id") or r.get("book_id") or ""), title=r.get("title", ""), type=r.get("type") or "novel",
        genre=r.get("genre") or "", author=r.get("author") or "",
        tags=[norm_tag(t) for t in (r.get("tags") or []) if norm_tag(t)], blurb=r.get("blurb") or "",
        boards=dict(r.get("boards") or {}), scores=dict(r.get("scores") or {}), published=pub,
        age_days=int(age) if age is not None else None,
        chapters=int(r["chapters"]) if _num(r.get("chapters")) is not None else None,
        views=_num(views), rating=_num(r.get("rating")),
        ratings=int(r["ratings"]) if _num(r.get("ratings")) is not None else None,
        completed=bool(r.get("completed")), url=r.get("url") or "")


def _apply_details(b: Book, d: dict, today: date | None) -> None:
    """Fill gaps in a Book from a scraper `details` dict (never overwrite a value we already have)."""
    pub = parse_date(d.get("date_published") or d.get("published"))
    if b.published is None and pub:
        b.published = pub
    if b.published and today:
        b.age_days = (today - b.published).days
    if b.views is None:
        b.views = _num(d.get("views"))
    if b.chapters is None and _num(d.get("chapters")) is not None:
        b.chapters = int(d["chapters"])
    if b.rating is None:
        b.rating = _num(d.get("rating"))
    if b.ratings is None and _num(d.get("rating_count")) is not None:
        b.ratings = int(float(d["rating_count"]))
    if not b.genre:
        b.genre = d.get("genre_ld") or d.get("category") or ""
    if not b.tags and d.get("tags"):
        b.tags = [norm_tag(t) for t in d["tags"] if norm_tag(t)]
    if not b.blurb:
        b.blurb = d.get("description") or ""


def _dated_dirs(p: Path) -> list:
    if not p.is_dir():
        return []
    return sorted([d for d in p.iterdir() if d.is_dir() and DATE_DIR.match(d.name)], key=lambda d: d.name)


def _board_type(board: str) -> str:
    head = board.split("/", 1)[0]
    if head == "browse":    # browse/genre/comic-action/... : the type is in the page name
        return "comic" if "comic" in board else "fanfic" if "fanfic" in board else "novel"
    return head


ALL_SUFFIX = "@all"


def _filter_name(apps: list) -> tuple:
    """(appearances to use, filter label). The scraper's default boards are filtered to Original + Contracted books;
    when unfiltered `<board>@all` variants (or a per-row `filter` field) exist they are used, with the suffix removed."""
    allv = [a for a in apps if str(a["board"]).endswith(ALL_SUFFIX)]
    if allv:
        return [dict(a, board=a["board"][:-len(ALL_SUFFIX)]) for a in allv] + \
               [a for a in apps if not str(a["board"]).endswith(ALL_SUFFIX) and a["board"].startswith(("home", "browse"))], "all"
    flt = {str(a.get("filter")) for a in apps if a.get("filter")}
    return apps, (flt.pop() if len(flt) == 1 else "default")


def load_market(root: Path | None = None, snapshot: str | None = None) -> Market:
    """Newest snapshot as the base, newer scraper days layered on top. `snapshot` pins a snapshot date."""
    root = Path(root) if root else repo_root()
    m = Market()
    base: dict[str, Book] = {}

    # 1. enriched snapshots (newest, or the pinned one)
    snaps = [d for d in _dated_dirs(root / "snapshots") if (d / "books.json").is_file()]
    if snapshot:
        snaps = [d for d in snaps if d.name == snapshot]
        if not snaps:
            m.warnings.append(f"no snapshot {snapshot}; falling back to the newest data")
    if snaps:
        d = snaps[-1]
        data = _read_json(d / "books.json", m.warnings)
        m.date = parse_date(d.name)
        if isinstance(data, dict):
            recs = list(data.values())
        elif isinstance(data, list):
            recs = data
        else:
            recs = []
        for r in recs:
            if isinstance(r, dict) and (r.get("id") or r.get("book_id")):
                b = _from_snapshot_record(r, m.date)
                base[b.id] = b
        m.sources.append(f"snapshots/{d.name}/books.json ({len(base)} books)")
        bo = _read_json(d / "boards.json", m.warnings)
        if isinstance(bo, dict):
            for board, rows in bo.items():
                m.boards[board] = [str(x.get("id")) for x in sorted(rows, key=lambda x: x.get("rank", 0)) if x.get("id")]

    # 2. scraper days: newer boards win, details fill gaps
    sdir = root / "scraper" / "data"
    days = [d for d in _dated_dirs(sdir) if (d / "books.json").is_file() or (d / "entries.json").is_file()]
    inline_details: dict[str, dict] = {}
    cache = _read_json(sdir / "book_details.json", m.warnings) or {}
    if not isinstance(cache, dict):
        cache = {}
    if snapshot:   # "as of that date": ignore anything newer
        cap = parse_date(snapshot)
        days = [d for d in days if cap is None or (parse_date(d.name) or cap) <= cap]
    for d in days:
        dd = parse_date(d.name)
        recs = _read_json(d / "books.json", m.warnings)
        if not isinstance(recs, dict):
            recs = {}
        board_ranks: dict[str, dict] = {}
        for bid, r in recs.items():
            if not isinstance(r, dict):
                continue
            bid = str(r.get("book_id") or bid)
            apps = [a for a in (r.get("appearances") or []) if isinstance(a, dict) and a.get("board")]
            for a in apps:
                board_ranks.setdefault(a["board"], {})[bid] = a.get("rank")
        m.history.append((dd, board_ranks))
        if m.date is not None and dd is not None and dd < m.date and snaps:
            continue  # the snapshot is newer; keep scraper days only for history
        # newest scraper day (>= snapshot date) refreshes boards and fills in books
        for bid, r in recs.items():
            if not isinstance(r, dict):
                continue
            bid = str(r.get("book_id") or bid)
            apps = [a for a in (r.get("appearances") or []) if isinstance(a, dict) and a.get("board")]
            apps, filt = _filter_name(apps)
            if filt != "default":
                m.board_filter = filt
            real = [a for a in apps if not a["board"].startswith(("home", "browse"))]
            b = base.get(bid)
            if b is None:
                btype = _board_type(real[0]["board"]) if real else "novel"
                b = Book(id=bid, title=r.get("title", ""), type=btype, genre=r.get("genre") or "",
                         author=r.get("author") or "",
                         tags=[norm_tag(t) for t in (r.get("tags") or []) if norm_tag(t)],
                         blurb=r.get("blurb") or "", url=r.get("url") or "")
                base[bid] = b
            if apps:
                b.boards = {a["board"]: a.get("rank") for a in apps}
                b.scores = {a["board"]: a.get("score") for a in apps if a.get("score") is not None}
            if isinstance(r.get("details"), dict):
                inline_details[bid] = r["details"]
        if dd and (m.date is None or dd > m.date):
            m.date = dd
        m.sources.append(f"scraper/data/{d.name}/books.json ({len(recs)} books)")
        for board, ranks in board_ranks.items():
            m.boards[board] = [i for i, _ in sorted(ranks.items(), key=lambda kv: kv[1] or 1e9)]
    for bid, b in base.items():
        det = inline_details.get(bid) or cache.get(bid)
        if isinstance(det, dict):
            _apply_details(b, det, m.date)
    if cache:
        m.sources.append(f"scraper/data/book_details.json ({len(cache)} cached pages)")
    if m.date:
        for b in base.values():
            if b.published and b.age_days is None:
                b.age_days = (m.date - b.published).days

    m.books = list(base.values())
    if not m.books:
        m.warnings.append("no market data found (expected snapshots/<date>/books.json or scraper/data/<date>/books.json)")

    # 3. the scraper's CSV exports (SCHEMA.md): measured growth, collections per view, multi-day rank history, supply
    ex = sdir / "exports"
    rows = _read_csv(ex / "books_latest.csv", m.warnings)
    if rows:
        byid = {b.id: b for b in m.books}
        used = 0
        for r in rows:
            b = byid.get(str(r.get("book_id")))
            if b is None:
                continue
            basis = (r.get("growth_basis") or "")
            g = _num(r.get("growth_vpd"))
            if g and basis and basis != "lifetime":
                b.growth_vpd = g
                used += 1
            cpv = _num(r.get("collections_per_view"))
            if cpv:
                b.collections_per_view = cpv
        m.sources.append(f"scraper/data/exports/books_latest.csv ({len(rows)} rows, {used} with measured growth)")
    rk = _read_csv(ex / "board_ranks_daily.csv", m.warnings)
    if rk:
        per_day: dict = {}
        for r in rk:
            d, bd, rank, bid = parse_date(r.get("date")), r.get("board"), _num(r.get("rank")), r.get("book_id")
            if d and bd and rank and bid:
                per_day.setdefault(d, {}).setdefault(bd, {})[str(bid)] = int(rank)
        if len(per_day) >= len(m.history):
            m.history = sorted(per_day.items())
            m.sources.append(f"scraper/data/exports/board_ranks_daily.csv ({len(per_day)} days)")
    for kind in ("novel", "fanfic"):
        trs = _read_csv(ex / f"tags_{kind}.csv", m.warnings)
        if trs and kind == "novel":
            tot = sum(_num(r.get("books")) or 0 for r in trs)
            charting = sum(_num(r.get("charting")) or 0 for r in trs)
            if tot > charting * 1.05:   # supply includes books that are on no board: real supply information
                m.tag_supply = {norm_tag(r["tag"]): int(float(r["books"])) for r in trs if r.get("tag") and _num(r.get("books"))}
                m.sources.append(f"scraper/data/exports/tags_novel.csv ({len(m.tag_supply)} tags, tracked supply)")
            else:
                m.sources.append("scraper/data/exports/tags_novel.csv (read, not used: tracked books are all charting books, "
                                 "so it adds no supply information yet)")

    # 4. optional supply file
    for p in sorted(sdir.glob("**/tag_supply.json")) if sdir.is_dir() else []:
        s = _read_json(p, m.warnings)
        if isinstance(s, dict):
            m.tag_supply = {norm_tag(k): int(v) for k, v in s.items() if _num(v) is not None}
            m.sources.append(f"{p.relative_to(root).as_posix()} ({len(m.tag_supply)} tags of platform-wide supply)")
    return m


# ---- other platforms and reader-feedback analysis (formats still settling: read what looks usable) -----------------
def _records_from_file(p: Path, warnings: list) -> list:
    out = []
    try:
        if p.suffix.lower() == ".json":
            data = json.loads(p.read_text(encoding="utf-8-sig"))
            if isinstance(data, dict):
                for k in ("books", "entries", "items", "records", "rows", "novels"):
                    if isinstance(data.get(k), (list, dict)):
                        data = data[k]
                        break
            if isinstance(data, dict):
                data = list(data.values())
            out = [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []
        elif p.suffix.lower() == ".csv":
            with p.open(encoding="utf-8-sig", newline="") as f:
                out = list(csv.DictReader(f))
    except (OSError, ValueError, csv.Error) as e:
        warnings.append(f"could not read {p.name}: {e}")
    return out


def _split_tags(v) -> list:
    if isinstance(v, list):
        return [norm_tag(x) for x in v if norm_tag(x)]
    if isinstance(v, str):
        return [norm_tag(x) for x in re.split(r"[|;,]", v) if norm_tag(x)]
    return []


@dataclass
class PlatformData:
    records: list = field(default_factory=list)   # dicts: platform, title, tags, genre, rank, followers, views, url
    files: list = field(default_factory=list)
    warnings: list = field(default_factory=list)

    def platforms(self) -> list:
        return sorted({r["platform"] for r in self.records})


def load_platforms(root: Path | None = None) -> PlatformData:
    """Reads research/platforms/data/**.json|csv. Platform = the 'platform'/'site' field, else the first folder name."""
    root = Path(root) if root else repo_root()
    base = root / "research" / "platforms" / "data"
    pd = PlatformData()
    if not base.is_dir():
        return pd
    dated = _dated_dirs(base)
    scan = dated[-1:] if dated else [base]       # newest day only: older days repeat the same books
    files = sorted(f for d in scan for f in d.rglob("*"))
    for p in files:
        if not p.is_file() or p.suffix.lower() not in (".json", ".csv") or p.stem in ("status", "summary"):
            continue
        if p.suffix.lower() == ".csv" and p.with_suffix(".json").exists():
            continue                              # the collector writes both; read the JSON
        recs = _records_from_file(p, pd.warnings)
        rel = p.relative_to(base)
        used = 0
        for r in recs:
            title = r.get("title") or r.get("name")
            if not title:
                continue
            plat = str(r.get("platform") or r.get("site") or p.stem).lower()
            pd.records.append({
                "platform": plat, "title": str(title),
                "tags": _split_tags(r.get("tags") or r.get("genres") or r.get("genre")),
                "date": scan[0].name if dated else "",
                "genre": str(r.get("genre") or ""),
                "rank": _num(r.get("rank")), "board": r.get("board") or r.get("list") or "",
                "followers": _num(parse_count(r.get("followers") or r.get("follows") or r.get("favorites"))),
                "views": _num(parse_count(r.get("views") or r.get("total_views"))),
                "url": r.get("url") or ""})
            used += 1
        if used:
            pd.files.append(f"{rel.as_posix()} ({used} rows)")
    return pd


@dataclass
class ContentData:
    files: list = field(default_factory=list)
    signals: dict = field(default_factory=dict)   # name -> list of strings (themes, complaints, praise...)
    warnings: list = field(default_factory=list)


SIGNAL_KEYS = ("themes", "praise", "complaints", "hooks", "insights", "takeaways", "patterns", "top_themes")


def load_content(root: Path | None = None) -> ContentData:
    root = Path(root) if root else repo_root()
    base = root / "research" / "content" / "data"
    cd = ContentData()
    if not base.is_dir():
        return cd
    dated = _dated_dirs(base)
    scan = dated[-1:] if dated else [base]
    for p in sorted(f for d in scan for f in d.rglob("*.csv")):
        rows = _read_csv(p, cd.warnings)
        cd.files.append(f"{p.relative_to(base).as_posix()} ({len(rows)} rows)")
        for col in ("theme", "topic", "category", "keyword", "complaint", "praise", "hook_type", "opening_type", "sentiment"):
            vals = [str(r.get(col)).strip() for r in rows if r.get(col) and str(r.get(col)).strip()]
            if len(vals) >= 5:
                top = Counter(vals).most_common(5)
                cd.signals[f"{p.stem}:{col}"] = [f"{v} ({n})" for v, n in top]
    for p in sorted(f for d in scan for f in d.rglob("*.json")):
        cd.files.append(p.relative_to(base).as_posix())
        data = _read_json(p, cd.warnings)
        if not isinstance(data, dict):
            continue
        for k in SIGNAL_KEYS:
            v = data.get(k)
            if isinstance(v, list):
                items = []
                for x in v[:8]:
                    if isinstance(x, str):
                        items.append(x)
                    elif isinstance(x, (list, tuple)) and x:
                        items.append(" ".join(str(y) for y in x))
                    elif isinstance(x, dict):
                        items.append(str(x.get("name") or x.get("theme") or x.get("text") or next(iter(x.values()), "")))
                if items:
                    cd.signals.setdefault(f"{p.stem}:{k}", items)
    return cd
