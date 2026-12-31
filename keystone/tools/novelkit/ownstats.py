"""Own-novel stats for the app: read-only loaders over the scraper's own_* exports. No network code.

Data comes from `scraper/data/exports/own_daily.csv`, `own_ranks.csv`, `own_reviews.csv` (written by the daily
webnovel run, `scraper.py track` and the Royal Road platform tracker), the market history in
`scraper/data/exports/book_daily.csv` and `research/platforms/data/<date>/royalroad.json` (for cohorts), and the
status files of the last runs. Which books are yours comes from `<book>/app/publish.json`; rivals from
`appdata/watchlist.json` (both read through the scraper's `wn_own`, standard library only).

Every function returns a plain dict. When there is nothing to show, `empty` holds a short plain-words reason
(otherwise `empty` is None). Numbers are exactly what the sites showed; nothing is estimated. Values the site did
not show are None.
"""
from __future__ import annotations

import csv
import datetime as dt
import importlib.util
import json
import statistics
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_lock = threading.Lock()
_cache: dict = {}


def _log(message: str) -> None:
    from .features import _log as log   # imported here: this module also loads where yaml is not installed
    log(message)


INT_COLS = {"chapters", "views", "rating_count", "review_count", "top_fans", "top_fans_votes", "gift_num",
            "power_rank_pos", "followers", "favorites", "pages", "avg_views", "rank", "best_rank", "likes", "replies",
            "spoiler"}
FLOAT_COLS = {"rating", "rating_writing", "rating_stability", "rating_story", "rating_characters", "rating_world",
              "score_style", "score_story", "score_grammar", "score_character"}
NOT_NUMBERS = {"date", "platform", "slug", "watch", "book_id", "title", "source", "read_at", "status", "published",
               "last_update", "update_frequency"}
COHORT_WINDOW = 30      # peers launched within this many days of your book
SAME_AGE_DAYS = 7       # a peer reading counts as "the same age" within this many days

NO_LINKS = "No platform links yet. Add your novel's webnovel or Royal Road page in Publish to start tracking."
NO_DATA = "No readings yet. Use Update my stats, or wait for the next daily run."


# ---------------------------------------------------------------- helpers
def _root(root):
    return Path(root) if root else ROOT


def _own_mod(root):
    src = _root(root) / "scraper" / "wn_own.py"
    if not src.is_file():
        src = ROOT / "scraper" / "wn_own.py"
    key = ("mod", str(src))
    with _lock:
        if key not in _cache:
            spec = importlib.util.spec_from_file_location(f"_ownstats_wn_own_{abs(hash(str(src)))}", src)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            _cache[key] = mod
        return _cache[key]


def _sig(path):
    try:
        st = Path(path).stat()
        return (st.st_mtime_ns, st.st_size)
    except FileNotFoundError:
        return None
    except OSError as exc:
        _log(f"{path}: {exc}")
        return None


def _num(col, v):
    if v is None or v == "":
        return None
    if col in INT_COLS:
        try:
            return int(float(v))
        except (TypeError, ValueError):
            return None
    if col in FLOAT_COLS:
        try:
            return float(v)
        except (TypeError, ValueError):
            return None
    return v


def _csv(path):
    """Rows of a UTF-8 (BOM) CSV with numbers converted, cached by mtime. Missing file -> []."""
    path = Path(path)
    sig = _sig(path)
    if sig is None:
        return []
    key = ("csv", str(path))
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] == sig:
            return hit[1]
    rows = []
    try:
        with open(path, newline="", encoding="utf-8-sig") as f:
            for r in csv.DictReader(f):
                rows.append({k: _num(k, v) for k, v in r.items() if k})
    except (OSError, csv.Error, UnicodeDecodeError) as exc:
        _log(f"{path}: {exc}")
        return []
    with _lock:
        _cache[key] = (sig, rows)
    return rows


def _json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as exc:
        _log(f"{path}: {exc}")
        return default


def _exports(root):
    return _root(root) / "scraper" / "data" / "exports"


def _book_dir(book, root):
    """slug, Path, path string or a Book (has .path) -> the book folder."""
    p = getattr(book, "path", None)
    if p is not None:
        return Path(p)
    if isinstance(book, Path):
        return book
    s = str(book or "")
    if "/" in s or "\\" in s:
        return Path(s)
    return _root(root) / "books" / s


def _links(book, root):
    d = _book_dir(book, root)
    items, problems = _own_mod(root).own_links(d)
    return d.name, items, problems


def _mine(rows, items):
    keys = {(it["platform"], it["book_id"]) for it in items}
    return [r for r in rows if (r.get("platform"), str(r.get("book_id") or "")) in keys]


def _date(s):
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------- book level
def series(book, root=None) -> dict:
    """Book-level time series of your novel on each linked platform.
    -> {"book", "links": [{platform, book_id, url, published}], "problems": [...], "rows": [own_daily rows, oldest
       first], "latest": {platform: row}, "fields": {platform: [columns that have a value]}, "empty": str|None}"""
    slug, items, problems = _links(book, root)
    out = {"book": slug, "links": items, "problems": problems, "rows": [], "latest": {}, "fields": {}, "empty": None}
    if not items:
        out["empty"] = NO_LINKS if not problems else "The platform links in Publish could not be used: " + \
            "; ".join(p["reason"] for p in problems)
        return out
    rows = sorted(_mine(_csv(_exports(root) / "own_daily.csv"), items), key=lambda r: (r["date"], r["platform"]))
    out["rows"] = rows
    for r in rows:
        out["latest"][r["platform"]] = r
        f = out["fields"].setdefault(r["platform"], set())
        f.update(k for k, v in r.items() if v not in (None, "") and k not in NOT_NUMBERS)
    out["fields"] = {k: sorted(v) for k, v in out["fields"].items()}
    if not rows:
        out["empty"] = NO_DATA
    return out


def ranks(book, root=None) -> dict:
    """Board positions per day. -> {"book", "rows": [own_ranks rows], "boards": [{platform, board, filter,
       current_rank (None when off the board now), best_rank, best_date, first_date, last_date, days_on,
       entered (dates), left (dates)}], "empty"}"""
    slug, items, problems = _links(book, root)
    out = {"book": slug, "rows": [], "boards": [], "empty": None}
    if not items:
        out["empty"] = NO_LINKS
        return out
    rows = sorted(_mine(_csv(_exports(root) / "own_ranks.csv"), items), key=lambda r: (r["date"], r["platform"], r["board"]))
    out["rows"] = rows
    boards = {}
    for r in rows:
        k = (r["platform"], r["board"])
        b = boards.setdefault(k, {"platform": r["platform"], "board": r["board"], "filter": r.get("filter") or "",
                                  "current_rank": None, "best_rank": None, "best_date": None, "first_date": r["date"],
                                  "last_date": None, "days_on": 0, "entered": [], "left": []})
        if r.get("event") == "left":
            b["left"].append(r["date"])
            b["current_rank"] = None
            continue
        if r.get("event") == "entered":
            b["entered"].append(r["date"])
        b["current_rank"] = r.get("rank")
        b["last_date"] = r["date"]
        b["days_on"] += 1
        if r.get("rank") is not None and (b["best_rank"] is None or r["rank"] < b["best_rank"]):
            b["best_rank"], b["best_date"] = r["rank"], r["date"]
    out["boards"] = sorted(boards.values(), key=lambda b: (b["current_rank"] is None, b["best_rank"] or 999, b["board"]))
    if not rows:
        out["empty"] = "Not on any board we read yet. Board positions appear here once your novel shows up on one."
    return out


def reviews(book, root=None) -> dict:
    """Public reviews of your novel that its page showed (webnovel: up to ~30 the page embeds; Royal Road: the
    first page of reviews). Text is untrusted web content: escape it before showing it.
    -> {"book", "reviews": [newest first], "count", "by_platform": {platform: n}, "empty"}"""
    slug, items, problems = _links(book, root)
    out = {"book": slug, "reviews": [], "count": 0, "by_platform": {}, "empty": None}
    if not items:
        out["empty"] = NO_LINKS
        return out
    revs = _mine(_csv(_exports(root) / "own_reviews.csv"), items)
    revs.sort(key=lambda r: (r.get("date") or "", str(r.get("review_id"))), reverse=True)
    out["reviews"] = revs
    out["count"] = len(revs)
    for r in revs:
        out["by_platform"][r["platform"]] = out["by_platform"].get(r["platform"], 0) + 1
    if not revs:
        out["empty"] = "No public reviews found on your novel's page yet."
    return out


# ---------------------------------------------------------------- cohort
def _market_readings(root):
    """platform -> book_id -> [(date, reading dict)] from the market history (cached by file signatures)."""
    r = _root(root)
    bd = _exports(root) / "book_daily.csv"
    pdata = r / "research" / "platforms" / "data"
    rr_files = []
    if pdata.is_dir():
        for d in sorted(pdata.iterdir()):
            if _date(d.name) and (d / "royalroad.json").is_file():
                rr_files.append(d / "royalroad.json")
    sig = (_sig(bd), tuple((str(f), _sig(f)) for f in rr_files))
    key = ("market", str(r))
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] == sig:
            return hit[1]
    out = {"webnovel": {}, "royalroad": {}}
    for row in _csv(bd):
        if not row.get("book_id"):
            continue
        out["webnovel"].setdefault(str(row["book_id"]), []).append(
            (row["date"], {"title": row.get("title"), "published": row.get("published"), "views": row.get("views"),
                           "chapters": row.get("chapters"), "rating": row.get("rating"),
                           "rating_count": row.get("rating_count"), "followers": None}))
    for f in rr_files:
        day = f.parent.name
        seen = set()
        for row in _json(f, []):
            fid = str(row.get("site_id") or "")
            if not fid or fid in seen or not isinstance(row, dict):
                continue
            seen.add(fid)
            out["royalroad"].setdefault(fid, []).append(
                (day, {"title": row.get("title"), "published": row.get("launch_date") or "",
                       # web data: numbers are coerced like the CSV columns (a string never reaches a page as a number)
                       "views": _num("views", row.get("views")), "chapters": _num("chapters", row.get("chapters")),
                       "rating": _num("rating", row.get("rating")),
                       "rating_count": _num("rating_count", row.get("ratings_count")),
                       "followers": _num("followers", row.get("followers"))}))
    with _lock:
        _cache[key] = (sig, out)
    return out


def _median(vals):
    vals = [v for v in vals if isinstance(v, (int, float))]
    return statistics.median(vals) if vals else None


def cohort(book, root=None) -> dict:
    """Books launched within 30 days of yours, compared at the same age (their reading closest to your book's
    current age, within 7 days), from data already collected. Peers without a reading at that age are counted in
    `no_reading_at_age`, never guessed.
    -> {"book", "groups": [{platform, launch, age_days, own: reading, peers: [{book_id, title, published, date,
       age_days, views, chapters, rating, rating_count, followers, views_per_day, tracked}], median: {...},
       no_reading_at_age, window_days, same_age_days}], "empty"}"""
    slug, items, problems = _links(book, root)
    out = {"book": slug, "groups": [], "empty": None}
    if not items:
        out["empty"] = NO_LINKS
        return out
    s = series(book, root)
    market = _market_readings(root)
    tracked = {(it["platform"], it["book_id"]) for it in _own_mod(root).load_tracked(_root(root))["items"]}
    for it in items:
        plat, bid = it["platform"], it["book_id"]
        mine = [r for r in s["rows"] if r["platform"] == plat and str(r["book_id"]) == bid]
        if not mine:
            continue
        own = mine[-1]
        launch = _date(own.get("published")) or _date(it.get("published"))
        day = _date(own["date"])
        if not launch or not day:
            out["groups"].append({"platform": plat, "launch": None, "age_days": None, "own": own, "peers": [],
                                  "median": {}, "no_reading_at_age": 0, "window_days": COHORT_WINDOW,
                                  "same_age_days": SAME_AGE_DAYS, "empty": "Launch date unknown, so no age to compare."})
            continue
        age = (day - launch).days
        peers, missing = [], 0
        for pid, readings in market.get(plat, {}).items():
            if pid == bid:
                continue
            pub = next((_date(r["published"]) for _, r in reversed(readings) if _date(r.get("published"))), None)
            if not pub or abs((pub - launch).days) > COHORT_WINDOW:
                continue
            best = None
            for d, r in readings:
                dd = _date(d)
                if not dd:
                    continue
                a = (dd - pub).days
                if abs(a - age) <= SAME_AGE_DAYS and (best is None or abs(a - age) < abs(best[1] - age)):
                    best = (d, a, r)
            if best is None:
                missing += 1
                continue
            d, a, r = best
            peers.append({"book_id": pid, "title": r.get("title") or "", "published": pub.isoformat(), "date": d,
                          "age_days": a, "views": r.get("views"), "chapters": r.get("chapters"),
                          "rating": r.get("rating"), "rating_count": r.get("rating_count"),
                          "followers": r.get("followers"),
                          "views_per_day": round(r["views"] / a, 1) if r.get("views") is not None and a > 0 else None,
                          "tracked": (plat, pid) in tracked})
        peers.sort(key=lambda p: -(p["views"] or 0))
        med = {k: _median([p[k] for p in peers]) for k in ("views", "chapters", "rating", "followers", "views_per_day")}
        own_view = {**own, "age_days": age,
                    "views_per_day": round(own["views"] / age, 1) if own.get("views") is not None and age > 0 else None}
        out["groups"].append({"platform": plat, "launch": launch.isoformat(), "age_days": age, "own": own_view,
                              "peers": peers, "median": med, "no_reading_at_age": missing,
                              "window_days": COHORT_WINDOW, "same_age_days": SAME_AGE_DAYS,
                              "empty": None if peers else "No books launched near yours have a reading at the same age yet."})
    if not out["groups"]:
        out["empty"] = NO_DATA
    return out


# ---------------------------------------------------------------- global
def watchlist(root=None) -> dict:
    """Rival novels from appdata/watchlist.json with their latest reading and best board position.
    -> {"items": [{platform, book_id, url, title, latest: row|None, best_rank, best_board, on_boards}],
       "problems": [...], "empty"}"""
    t = _own_mod(root).load_tracked(_root(root))
    items = [it for it in t["items"] if not it["own"]]
    problems = [p for p in t["problems"] if p["source"] == "appdata/watchlist.json"]
    daily = _csv(_exports(root) / "own_daily.csv")
    rk = _csv(_exports(root) / "own_ranks.csv")
    latest, best, cur = {}, {}, {}
    for r in daily:
        latest[(r["platform"], str(r["book_id"]))] = r
    last_day = {}
    for r in rk:
        last_day[r["platform"]] = max(last_day.get(r["platform"], ""), r["date"])
    for r in rk:
        k = (r["platform"], str(r["book_id"]))
        if r.get("rank") is not None and (k not in best or r["rank"] < best[k][0]):
            best[k] = (r["rank"], r["board"])
        if r["date"] == last_day.get(r["platform"]) and r.get("event") != "left":
            cur[k] = cur.get(k, 0) + 1
    out = []
    for it in items:
        k = (it["platform"], it["book_id"])
        lt = latest.get(k)
        out.append({"platform": it["platform"], "book_id": it["book_id"], "url": it["url"],
                    "title": (lt or {}).get("title") or it["title"], "latest": lt,
                    "best_rank": best.get(k, (None, None))[0], "best_board": best.get(k, (None, None))[1],
                    "on_boards": cur.get(k, 0)})
    return {"items": out, "problems": problems,
            "empty": None if out else "Your watchlist is empty. Add a rival novel's page to follow its numbers."}


def last_run(root=None) -> dict:
    """When each collector last ran and how it ended.
    -> {"webnovel": {date, state, note, books_read}|None, "webnovel_track": {date, state, note, pages_saved, pages,
       finished}|None, "royalroad": {date, status, error, tracked}|None, "royalroad_track": {...}|None,
       "running": bool, "empty"}"""
    r = _root(root)
    sdata, pdata = r / "scraper" / "data", r / "research" / "platforms" / "data"

    def days(base):
        if not base.is_dir():
            return []
        return sorted((d for d in base.iterdir() if _date(d.name)), key=lambda d: d.name, reverse=True)

    out = {"webnovel": None, "webnovel_track": None, "royalroad": None, "royalroad_track": None,
           "running": False, "empty": None}
    for d in days(sdata):
        if out["webnovel"] is None and (d / "status.json").is_file():
            st = _json(d / "status.json", {})
            out["webnovel"] = {"date": d.name, "state": st.get("state"), "note": st.get("note", ""),
                               "books_read": st.get("books_read")}
        if out["webnovel_track"] is None and (d / "track" / "status.json").is_file():
            out["webnovel_track"] = {"date": d.name, **{k: v for k, v in _json(d / "track" / "status.json", {}).items()
                                                         if k in ("state", "note", "pages_saved", "pages", "finished")}}
    for d in days(pdata):
        if out["royalroad"] is None and (d / "status.json").is_file():
            site = (_json(d / "status.json", {}).get("sites") or {}).get("royalroad")
            if site:
                out["royalroad"] = {"date": d.name, "status": site.get("status"), "error": site.get("error"),
                                    "tracked": site.get("tracked")}
        if out["royalroad_track"] is None and (d / "track_status.json").is_file():
            out["royalroad_track"] = {"date": d.name, **_json(d / "track_status.json", {})}
    lock = r / "scraper" / ".run.lock"
    try:
        out["running"] = (dt.datetime.now().timestamp() - lock.stat().st_mtime) < 90 * 60
    except FileNotFoundError:
        pass
    if not any(out[k] for k in ("webnovel", "webnovel_track", "royalroad", "royalroad_track")):
        out["empty"] = "No collector has run yet."
    return out
