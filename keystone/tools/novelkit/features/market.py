"""Market group of the Overarch app (package G): watchlist, gap finder, weekly brief and other sites.

Actions (read-only unless named add/remove):
  market.watch, market.watch_known, market.watch_add, market.watch_remove     (51: rival novels in appdata/watchlist.json)
  market.gaps                                                                  (52: the lab's `gaps` as rows)
  market.brief, market.sites                                                   (53: saved files only)

Nothing here starts a scrape, a collector or any other process. It reads files the collectors already wrote:
`appdata/watchlist.json`, the scraper's `own_*` exports (through `ownstats`), `research/lab/out/brief-*.md` and
`research/platforms/data/<date>/*.json`. The watchlist file has exactly the shape `scraper/wn_own.py` reads:
{"items": [{"platform", "book_id", "url", "title"}]}. Text that came from the web is returned as plain text; the
page escapes it.
"""
from __future__ import annotations

import copy
import datetime as dt
import json
import re
import sys
import threading
from pathlib import Path

from . import _log, action, store, user_message
from .. import fsig, ownstats

MARKET_ROOT: Path | None = None   # tests point the lab and the site data at a temp project; None = the real project
MAX_ITEMS = 60                    # rivals on the watchlist
_LAB_LOCK = threading.Lock()


def _root() -> Path:
    return Path(MARKET_ROOT) if MARKET_ROOT else ownstats.ROOT


def _date(s):
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


# ---------------------------------------------------------------- 51 watchlist
def _wn():
    return ownstats._own_mod(MARKET_ROOT)


def _history(platform: str, book_id: str) -> list[dict]:
    """Readings of one book, oldest first: the tracked exports first, the market history filling other days."""
    root = MARKET_ROOT
    by = {}
    try:
        for date, r in ownstats._market_readings(root).get(platform, {}).get(str(book_id), []):
            by[date] = {"date": date, "views": r.get("views"), "chapters": r.get("chapters"),
                        "followers": r.get("followers"), "rating": r.get("rating")}
    except Exception as exc:
        _log(f"_history: {exc}")
    for r in ownstats._csv(ownstats._exports(root) / "own_daily.csv"):
        if r.get("platform") == platform and str(r.get("book_id")) == str(book_id) and r.get("date"):
            by[r["date"]] = {"date": r["date"], "views": r.get("views"), "chapters": r.get("chapters"),
                             "followers": r.get("followers"), "rating": r.get("rating")}
    return [by[k] for k in sorted(by)]


def _pace(hist: list[dict], last_update=None, today=None) -> dict:
    """Growth and update pace from readings. Needs two readings on different days; otherwise the numbers are None."""
    out = {"readings": len(hist), "first": hist[0]["date"] if hist else None, "last": hist[-1]["date"] if hist else None,
           "days": None, "views_per_day": None, "followers_per_day": None, "chapters_per_week": None,
           "views": None, "chapters": None, "followers": None, "rating": None, "since_update": None}
    if hist:
        for k in ("views", "chapters", "followers", "rating"):
            vals = [h[k] for h in hist if h.get(k) is not None]
            out[k] = vals[-1] if vals else None
    if len(hist) >= 2:
        d0, d1 = _date(hist[0]["date"]), _date(hist[-1]["date"])
        if d0 and d1 and d1 > d0:
            days = (d1 - d0).days
            out["days"] = days

            def delta(k):
                pts = [(h["date"], h[k]) for h in hist if h.get(k) is not None]
                if len(pts) < 2:
                    return None
                a, b = _date(pts[0][0]), _date(pts[-1][0])
                if not a or not b or b <= a:
                    return None
                return (pts[-1][1] - pts[0][1]), (b - a).days
            v = delta("views")
            if v:
                out["views_per_day"] = round(v[0] / v[1], 1)
            f = delta("followers")
            if f:
                out["followers_per_day"] = round(f[0] / f[1], 2)
            c = delta("chapters")
            if c:
                out["chapters_per_week"] = round(c[0] / c[1] * 7, 2)
    lu = _date(last_update)
    if lu:
        out["since_update"] = max(((today or dt.date.today()) - lu).days, 0)
    return out


def _own_summary(ctx, book) -> dict:
    """Your own novel, measured the same way, so the page can put the two side by side."""
    if not book:
        return {"empty": "Open a novel to compare it with the ones you follow."}
    try:
        b = ctx.book(book)
        s = ownstats.series(b, MARKET_ROOT)
    except Exception:
        _log()
        return {"empty": "Your numbers could not be read. Press Refresh to try again; the details are in app.log."}
    if s.get("empty"):
        return {"empty": s["empty"], "title": b.title}
    plats = {}
    for r in s.get("rows") or []:
        plats.setdefault(r["platform"], []).append(r)
    out = {"title": b.title, "platforms": {}}
    for plat, rows in plats.items():
        rows = sorted(rows, key=lambda r: r["date"])
        hist = [{"date": r["date"], "views": r.get("views"), "chapters": r.get("chapters"),
                 "followers": r.get("followers"), "rating": r.get("rating")} for r in rows]
        out["platforms"][plat] = _pace(hist, rows[-1].get("last_update"))
    if not out["platforms"]:
        out["empty"] = ownstats.NO_DATA
    return out


@action("market.watch")
def watch(ctx, book: str = "") -> dict:
    """The watchlist with growth, update pace and board positions, plus your own novel measured the same way."""
    w = ownstats.watchlist(MARKET_ROOT)
    items = []
    for it in w["items"]:
        hist = _history(it["platform"], it["book_id"])
        lt = it.get("latest") or {}
        p = _pace(hist, lt.get("last_update"))
        items.append({"platform": it["platform"], "book_id": it["book_id"], "url": it["url"],
                      "title": it["title"] or "(title not read yet)", "best_rank": it["best_rank"],
                      "best_board": it["best_board"], "on_boards": it["on_boards"], **p,
                      "history": [h["views"] for h in hist][-60:]})
    return {"items": items, "problems": w["problems"], "empty": w["empty"], "own": _own_summary(ctx, book),
            "max": MAX_ITEMS,
            "note": "Growth and update pace need two readings on different days. Update them with Update my stats "
                    "in Stats, or wait for the next daily run."}


@action("market.watch_known")
def watch_known(ctx, query: str = "", limit: int = 30) -> dict:
    """Books the scraper already knows (webnovel and Royal Road), to pick from instead of pasting a link."""
    q = str(query or "").strip().lower()
    limit = max(1, min(int(limit), 100))
    have = {(i["platform"], i["book_id"]) for i in ownstats.watchlist(MARKET_ROOT)["items"]}
    out = []
    try:
        data = ownstats._market_readings(MARKET_ROOT)
    except Exception as exc:
        return {"books": [], "error": user_message(exc)}
    for plat, books in data.items():
        for bid, rows in books.items():
            if not rows:
                continue
            date, r = rows[-1]
            title = str(r.get("title") or "")
            if not title or (q and q not in title.lower()):
                continue
            out.append({"platform": plat, "book_id": bid, "title": title[:200], "views": r.get("views"),
                        "chapters": r.get("chapters"), "date": date, "watching": (plat, bid) in have})
    out.sort(key=lambda b: (-(b["views"] or 0), b["title"]))
    return {"books": out[:limit], "total": len(out),
            "empty": None if out else "The scraper has no books saved yet, or none match."}


@action("market.watch_add")
def watch_add(ctx, url: str, title: str = "") -> dict:
    """Follow a rival novel: a https webnovel.com /book/ link or a royalroad.com /fiction/ link."""
    it, why = _wn().check_link({"url": str(url or "")})
    if it is None:
        if "not tracked" in str(why):
            why = "Only webnovel.com /book/ links and royalroad.com /fiction/ links can be followed."
        raise ValueError(why)
    title = re.sub(r"\s+", " ", str(title or "")).strip()[:200]
    res = {}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        items = [x for x in cur.get("items") or [] if isinstance(x, dict)]
        for x in items:
            if str(x.get("book_id")) == it["book_id"] and _wn().check_link(x)[0] and \
                    _wn().check_link(x)[0]["platform"] == it["platform"]:
                res["dup"] = True
                return cur
        if len(items) >= MAX_ITEMS:
            raise ValueError(f"the watchlist holds at most {MAX_ITEMS} novels; remove one first")
        items.append({"platform": it["platform"], "book_id": it["book_id"], "url": it["url"], "title": title})
        cur["items"] = items
        return cur
    store.update(store.global_file("watchlist"), upd, {})
    return {"ok": True, "added": not res.get("dup"), "item": it,
            "message": "Already on the watchlist." if res.get("dup") else
            "Followed. Its numbers appear after the next stats update."}


@action("market.watch_remove")
def watch_remove(ctx, platform: str, book_id: str) -> dict:
    n = {"removed": 0}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        keep = []
        for x in cur.get("items") or []:
            c = _wn().check_link(x)[0] if isinstance(x, dict) else None
            if c and c["platform"] == str(platform) and c["book_id"] == str(book_id):
                n["removed"] += 1
            else:
                keep.append(x)
        cur["items"] = keep
        return cur
    store.update(store.global_file("watchlist"), upd, {})
    return {"ok": True, "removed": n["removed"]}


# ---------------------------------------------------------------- 52 gap finder
def _lab():
    """The lab's modules, imported from research/lab (read-only code; its own folder goes on sys.path once)."""
    lab = _root() / "research" / "lab"
    if not (lab / "labkit" / "gaps.py").is_file():
        lab = ownstats.ROOT / "research" / "lab"
    with _LAB_LOCK:
        if str(lab) not in sys.path:
            sys.path.insert(0, str(lab))
        from labkit import loader  # type: ignore
        from labkit.gaps import find_gaps  # type: ignore
        from labkit import brief as lbrief  # type: ignore
    return loader, find_gaps, lbrief


EXPLAIN = {
    "tag": "A tag readers pick that few ranked books carry.",
    "pair": "Two tags that appear together on few ranked books, while those books get many readers each.",
    "genre": "A genre with fewer ranked books than its readers per book suggest.",
}


@action("market.gaps")
def gaps(ctx, kind: str = "all", min_books: int = 3, limit: int = 60) -> dict:
    """Under-served niches from the market lab (`lab.py gaps`) as table rows with the sample size."""
    if kind not in ("all", "tag", "pair", "genre"):
        raise ValueError("kind is all, tag, pair or genre")
    min_books = max(1, min(int(min_books), 50))
    limit = max(1, min(int(limit), 300))
    root = _root()
    lab = root / "research" / "lab"
    if not (lab / "labkit" / "gaps.py").is_file():
        lab = ownstats.ROOT / "research" / "lab"
    # the answer only changes when the market files the lab reads, or the lab's own code, change
    sig = fsig.tree(root / "snapshots", root / "scraper" / "data", lab / "labkit")
    return copy.deepcopy(_GAPS.get((str(root), kind, min_books, limit), sig, lambda: _gaps(kind, min_books, limit),
                                   keep=lambda r: not r.get("problems")))  # a failed load is retried next time


_GAPS = fsig.Memo()
_SITES = fsig.Memo(4)


def _gaps(kind: str, min_books: int, limit: int) -> dict:
    base = {"rows": [], "sample": 0, "date": None, "filter": None, "kind": kind}
    try:
        loader, find_gaps, lbrief = _lab()
    except Exception as exc:
        _log()
        return {**base, "empty": f"The market lab could not be loaded ({user_message(exc)})", "problems": [str(exc)]}
    try:
        market = loader.load_market(_root())
    except Exception as exc:
        _log(f"_gaps, market data: {exc}")
        return {**base, "empty": "No market data yet. Run the scraper once so the lab has books to read.",
                "problems": [user_message(exc)]}
    books = [b for b in market.books if b.type == "novel"]
    pool = [b for b in books if b.vpd and b.tags]
    kinds = ("tag", "pair", "genre") if kind == "all" else (kind,)
    found = find_gaps(books, market.tag_supply, min_books=min_books, kinds=kinds)
    try:
        flt = lbrief._filter_label(market)
    except Exception as exc:
        _log(f"_gaps, filter label: {exc}")
        flt = None
    rows = [{"name": g.name, "kind": g.kind, "books": g.supply if g.supply != g.books else g.books, "season": g.season,
             "rpb": round(g.rpb, 2), "median_vpd": None if g.median_vpd is None else round(g.median_vpd),
             "heat": round(g.heat, 1), "score": round(g.score, 2), "thin": bool(g.thin),
             "examples": [str(t)[:80] for t in g.examples[:3]], "why": EXPLAIN.get(g.kind, "")}
            for g in found[:limit]]
    out = {**base, "rows": rows, "sample": len(pool), "date": str(market.date), "filter": flt, "total": len(found),
           "explain": "rpb is readers per book: how many views a day each book with this niche gets, compared with the "
                      "average ranked book (1.0x). heat compares the share of rising books with the share of older "
                      "ones. A higher score means more readers per book and fewer books. A thin niche has fewer than "
                      "5 books, so treat it as a hint, not a finding.",
           "limits": "Only books on a ranking board are counted, which are the survivors, not every book on the site.",
           "empty": None}
    if not rows:
        out["empty"] = (f"No niche clears the bar. The lab needs at least 10 ranked books with tags and view counts "
                        f"(it has {len(pool)}).")
    return out


# ---------------------------------------------------------------- 53 weekly brief and other sites
@action("market.brief")
def brief(ctx) -> dict:
    """The newest saved brief from research/lab/out. Nothing is generated here."""
    d = _root() / "research" / "lab" / "out"
    files = sorted(d.glob("brief-*.md")) if d.is_dir() else []
    files = [f for f in files if re.fullmatch(r"brief-\d{4}-\d{2}-\d{2}\.md", f.name)]
    if not files:
        return {"empty": "No weekly brief saved yet. The market lab writes one every Sunday into research/lab/out.",
                "files": []}
    f = files[-1]
    try:
        text = f.read_text(encoding="utf-8", errors="replace")
    except OSError:
        _log()
        return {"empty": f"{f.name} could not be opened. Close other programs that use it, then press Refresh.", "files": [x.name for x in files]}
    date = f.stem[len("brief-"):]
    age = None
    dd = _date(date)
    if dd:
        age = (dt.date.today() - dd).days
    return {"name": f.name, "date": date, "age_days": age, "text": text[:200_000], "files": [x.name for x in files[-12:]],
            "empty": None}


SITES = [("royalroad", "Royal Road"), ("novelupdates", "NovelUpdates"), ("tapas", "Tapas")]


def _site_rows(path: Path) -> list:
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as exc:
        _log(f"_site_rows, {path.name}: {exc}")
        return []
    if not isinstance(d, list):
        return []
    out = []
    for r in d:
        if not isinstance(r, dict):
            continue
        r = dict(r)
        for k in ("rank", "followers", "views", "chapters", "rating", "rating_count", "ratings_count"):
            if k in r:
                r[k] = _webnum(r[k])
        out.append(r)
    return out


def _webnum(v):
    """A number from scraped data, or None (strings never pass as numbers)."""
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return v if v == v and abs(v) != float("inf") else None
    try:
        x = float(str(v).replace(",", "").strip())
    except ValueError:
        return None
    return int(x) if x.is_integer() else x


@action("market.sites")
def sites(ctx) -> dict:
    """The newest saved numbers for Royal Road, NovelUpdates and Tapas, each with its date. Kept while no file under
    research/platforms/data changes and the day is the same (age_days counts from today)."""
    base = _root() / "research" / "platforms" / "data"
    sig = (dt.date.today().isoformat(), fsig.tree(base))
    return copy.deepcopy(_SITES.get(str(base), sig, lambda: _sites(base)))


def _sites(base: Path) -> dict:
    days = sorted([p for p in base.iterdir() if p.is_dir() and _date(p.name)], key=lambda p: p.name) if base.is_dir() else []
    out = []
    for key, label in SITES:
        entry = {"site": key, "label": label, "date": None, "rows": 0, "lists": [], "top": [], "tags": [], "age_days": None,
                 "empty": f"No {label} numbers saved yet. They appear after the daily platform run."}
        for d in reversed(days):
            f = d / f"{key}.json"
            if not f.is_file():
                continue
            rows = _site_rows(f)
            if not rows:
                continue
            tags: dict = {}
            lists: dict = {}
            for r in rows:
                for t in r.get("tags") or []:
                    if isinstance(t, str) and t:
                        tags[t] = tags.get(t, 0) + 1
                ln = str(r.get("list") or "")
                if ln:
                    lists[ln] = lists.get(ln, 0) + 1
            first = sorted(lists, key=lambda k: (-lists[k], k))[0] if lists else ""
            top = [r for r in rows if str(r.get("list") or "") == first]
            top.sort(key=lambda r: (r.get("rank") is None, r.get("rank") or 0))
            entry.update(date=d.name, rows=len(rows), age_days=(dt.date.today() - _date(d.name)).days, empty=None,
                         lists=[{"name": k, "count": v} for k, v in sorted(lists.items(), key=lambda kv: -kv[1])][:12],
                         list=first,
                         top=[{"rank": r.get("rank"), "title": str(r.get("title") or "")[:160],
                               "followers": r.get("followers"), "views": r.get("views"), "chapters": r.get("chapters"),
                               "rating": r.get("rating")} for r in top[:10]],
                         tags=[[t, c] for t, c in sorted(tags.items(), key=lambda kv: (-kv[1], kv[0]))[:15]])
            break
        out.append(entry)
    return {"sites": out, "none": all(e["empty"] for e in out)}
