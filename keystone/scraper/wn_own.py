'Own-novel and watchlist tracking:'
from __future__ import annotations

import csv
import datetime as dt
import json
import sys
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent

# platform -> the one host the collectors fetch from (bare domain is accepted and rewritten to it)
HOSTS = {"webnovel": "www.webnovel.com", "royalroad": "www.royalroad.com"}
ALIASES = {"webnovel": "webnovel", "wn": "webnovel", "webnovelcom": "webnovel",
           "royalroad": "royalroad", "rr": "royalroad", "royalroadcom": "royalroad"}
WN_ID = re.compile(r"^/(?:book|comic)/(?:[^/?#]*_)?(\d{10,})/?$")
RR_ID = re.compile(r"^/fiction/(\d+)(?:/[A-Za-z0-9\-_%]*)?/?$")
SLUG_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_\-]*$")


def _j(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as e:
        print(f"warning: {path} could not be read: {e}", file=sys.stderr)
        return default


def royalroad_url(fid):
    return f"https://www.royalroad.com/fiction/{fid}"


def check_link(link):
    """One link dict -> (clean item, None) or (None, reason). Clean item: platform, book_id, url."""
    if not isinstance(link, dict):
        return None, "not an object"
    url = str(link.get("url") or "").strip()
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    plat = re.sub(r"[^a-z]", "", str(link.get("platform") or "").lower())
    plat = ALIASES.get(plat, plat)
    if not plat:
        plat = next((p for p, h in HOSTS.items() if host in (h, h[4:])), "")
    if plat not in HOSTS:
        return None, f"platform '{link.get('platform')}' is not tracked (only webnovel and royalroad)"
    want = HOSTS[plat]
    if parts.scheme != "https" or host not in (want, want[4:]) or parts.port or parts.username:
        return None, f"URL must be https://{want}/..."
    path = parts.path or "/"
    if "/chapter/" in path:
        return None, "chapter pages are never read"
    bid = str(link.get("book_id") or "").strip()
    if plat == "webnovel":
        m = WN_ID.match(path)
        if not m:
            return None, "webnovel URL must be a /book/ page with the book id"
        if bid and bid != m.group(1):
            return None, f"book_id {bid} does not match the URL ({m.group(1)})"
        bid = m.group(1)
        clean = f"https://{want}{path.rstrip('/')}"
    else:
        m = RR_ID.match(path)
        if not m:
            return None, "Royal Road URL must be a /fiction/<id> page"
        if bid and bid != m.group(1):
            return None, f"book_id {bid} does not match the URL ({m.group(1)})"
        bid = m.group(1)
        clean = royalroad_url(bid)
    return {"platform": plat, "book_id": bid, "url": clean}, None


def own_links(book_dir):
    """Links of one book folder: (items, problems). Items carry slug, published and own=True."""
    book_dir = Path(book_dir)
    data = _j(book_dir / "app" / "publish.json", {})
    items, problems = [], []
    links = data.get("links") if isinstance(data, dict) else None
    for i, link in enumerate(links if isinstance(links, list) else []):
        it, why = check_link(link)
        if it is None:
            problems.append({"source": f"{book_dir.name}/app/publish.json", "index": i, "reason": why})
            continue
        pub = str(link.get("published") or "")[:10]
        items.append({**it, "own": True, "slug": book_dir.name, "title": str(link.get("title") or ""),
                      "published": pub if re.fullmatch(r"\d{4}-\d{2}-\d{2}", pub) else ""})
    return items, problems


def load_tracked(root=None):
    """-> {"items": [...], "problems": [...]}. Own links first; a watchlist entry for an own book is dropped."""
    root = Path(root or ROOT)
    items, problems, seen = [], [], set()
    books = root / "books"
    if books.is_dir():
        for d in sorted(books.iterdir()):
            if not d.is_dir() or not SLUG_OK.match(d.name):
                continue
            its, probs = own_links(d)
            problems += probs
            for it in its:
                k = (it["platform"], it["book_id"])
                if k not in seen:
                    seen.add(k)
                    items.append(it)
    wl = _j(root / "appdata" / "watchlist.json", {})
    wl_items = wl.get("items") if isinstance(wl, dict) else None
    for i, link in enumerate(wl_items if isinstance(wl_items, list) else []):
        it, why = check_link(link)
        if it is None:
            problems.append({"source": "appdata/watchlist.json", "index": i, "reason": why})
            continue
        k = (it["platform"], it["book_id"])
        if k in seen:
            continue
        seen.add(k)
        items.append({**it, "own": False, "slug": "", "title": str(link.get("title") or "")[:200], "published": ""})
    return {"items": items, "problems": problems}


def webnovel_jobs(items):
    """Extension jobs for the tracked webnovel books (same key as the normal book phase: book_<id>)."""
    return [{"key": f"book_{it['book_id']}", "url": it["url"], "board": "book"}
            for it in items if it["platform"] == "webnovel"]


def royalroad_items(items):
    return [it for it in items if it["platform"] == "royalroad"]


# ---------------------------------------------------------------- per-day files
def mtime_iso(path):
    try:
        return dt.datetime.fromtimestamp(Path(path).stat().st_mtime).isoformat(timespec="seconds")
    except OSError:
        return ""


def _day_dirs(data):
    out = []
    if Path(data).is_dir():
        for d in Path(data).iterdir():
            try:
                out.append((dt.date.fromisoformat(d.name), d))
            except ValueError:
                pass
    return sorted(out)


# ---------------------------------------------------------------- exports
DAILY_COLS = ["date", "platform", "slug", "watch", "book_id", "title", "source", "read_at",
              "chapters", "views", "rating", "rating_count", "review_count",
              "rating_writing", "rating_stability", "rating_story", "rating_characters", "rating_world",
              "top_fans", "top_fans_votes", "gift_num", "power_rank_pos", "update_frequency",
              "followers", "favorites", "pages", "avg_views", "score_style", "score_story", "score_grammar",
              "score_character", "status", "published", "last_update"]
RANK_COLS = ["date", "platform", "slug", "watch", "book_id", "title", "board", "filter", "rank", "best_rank", "event",
             "score_text"]
REVIEW_COLS = ["platform", "slug", "book_id", "review_id", "date", "rating", "title", "text", "author_name", "likes",
               "replies", "spoiler", "chapter", "score_style", "score_story", "score_grammar", "score_character",
               "first_seen", "last_seen"]
WN_FIELDS = ["title", "chapters", "views", "rating", "rating_count", "review_count", "rating_writing", "rating_stability",
             "rating_story", "rating_characters", "rating_world", "top_fans", "top_fans_votes", "gift_num",
             "power_rank_pos", "update_frequency", "published", "last_update"]


def _wn_row(day, it, m, source, read_at):
    row = {k: m.get(k) for k in WN_FIELDS}
    st = m.get("status_text") or ""
    return {**row, "date": day, "platform": "webnovel", "slug": it["slug"], "watch": "" if it["own"] else "1",
            "book_id": it["book_id"], "title": m.get("title") or it.get("title") or "", "source": source,
            "read_at": read_at, "status": st}


def _rr_row(day, it, d):
    sc = d.get("scores") or {}
    return {"date": day, "platform": "royalroad", "slug": it["slug"], "watch": "" if it["own"] else "1",
            "book_id": it["book_id"], "title": d.get("title") or it.get("title") or "", "source": "track",
            "read_at": d.get("read_at", ""), "chapters": d.get("chapters"), "views": d.get("views"),
            "rating": d.get("rating"), "rating_count": d.get("ratings_count"), "followers": d.get("followers"),
            "favorites": d.get("favorites"), "pages": d.get("pages"), "avg_views": d.get("avg_views"),
            "score_style": sc.get("style"), "score_story": sc.get("story"), "score_grammar": sc.get("grammar"),
            "score_character": sc.get("character"), "status": d.get("status", ""),
            "published": d.get("first_chapter", ""), "last_update": d.get("last_update", "")}


def _rank_rows(platform, days, tracked):
    """days: [(date_str, [(book_id, board, filter, rank, score_text, title) ...])] for collected days only."""
    out, best, prev = [], {}, {}
    for day, rows in days:
        boards_read = {r[1] for r in rows}
        now = {}
        for bid, board, filt, rank, score, title in rows:
            if bid not in tracked:
                continue
            k = (bid, board)
            if k in now and (now[k][0] or 999) <= (rank or 999):
                continue
            now[k] = (rank, filt, score)
            if title and not tracked[bid].get("_title"):
                tracked[bid]["_title"] = title
        for (bid, board), (rank, filt, score) in sorted(now.items()):
            it = tracked[bid]
            if rank is not None:
                best[(bid, board)] = min(best.get((bid, board), rank), rank)
            out.append({"date": day, "platform": platform, "slug": it["slug"], "watch": "" if it["own"] else "1",
                        "book_id": bid, "title": it.get("_title", ""), "board": board, "filter": filt or "", "rank": rank,
                        "best_rank": best.get((bid, board)), "event": "" if (bid, board) in prev else "entered",
                        "score_text": score or ""})
        for (bid, board), (rank, filt, score) in sorted(prev.items()):
            if (bid, board) not in now and board in boards_read:
                it = tracked[bid]
                out.append({"date": day, "platform": platform, "slug": it["slug"], "watch": "" if it["own"] else "1",
                            "book_id": bid, "title": it.get("_title", ""), "board": board, "filter": filt or "",
                            "rank": None, "best_rank": best.get((bid, board)), "event": "left", "score_text": ""})
        # a board not read today keeps its last known membership (no false "left" after a partial run)
        prev = {**{k: v for k, v in prev.items() if k[1] not in boards_read}, **now}
    return out


def _review_rows(platform, it, day, reviews, acc):
    for r in reviews or []:
        rid = str(r.get("id") or "")
        if not rid:
            continue
        k = (platform, it["book_id"], rid)
        old = acc.get(k)
        acc[k] = {**{c: r.get(c) for c in ("date", "rating", "title", "text", "author_name", "likes", "replies",
                                            "spoiler", "chapter")},
                  **{f"score_{s}": (r.get("scores") or {}).get(s) for s in ("style", "story", "grammar", "character")},
                  "platform": platform, "slug": it["slug"], "book_id": it["book_id"], "review_id": rid,
                  "first_seen": old["first_seen"] if old else day, "last_seen": day}


def build_exports(root=None, tracked=None, scraper_data=None, platforms_data=None):
    """All own rows from the per-day files -> {"daily": [...], "ranks": [...], "reviews": [...]} (no writing)."""
    root = Path(root or ROOT)
    tracked = tracked if tracked is not None else load_tracked(root)["items"]
    sdata = Path(scraper_data or root / "scraper" / "data")
    pdata = Path(platforms_data or root / "research" / "platforms" / "data")
    wn = {it["book_id"]: dict(it) for it in tracked if it["platform"] == "webnovel"}
    rr = {it["book_id"]: dict(it) for it in tracked if it["platform"] == "royalroad"}
    daily, reviews, wn_days, rr_days = [], {}, [], []
    if wn:
        for day, d in _day_dirs(sdata):
            ds = day.isoformat()
            metrics = _j(d / "metrics.json", {}) if (d / "metrics.json").exists() else {}
            base = _j(d / "baseline_metrics.json", {}) if (d / "baseline_metrics.json").exists() else {}
            own = _j(d / "own_metrics.json", {}) if (d / "own_metrics.json").exists() else {}
            for bid, it in wn.items():
                cands = []
                if bid in metrics:
                    cands.append((mtime_iso(d / "raw" / f"book_{bid}.html.gz"), "run", metrics[bid]))
                if bid in own:
                    cands.append((own[bid].get("read_at", ""), "track", own[bid]))
                if not cands and bid in base:
                    cands.append(("", "baseline", base[bid]))
                if cands:
                    read_at, src, m = max(cands, key=lambda c: c[0])
                    it["_title"] = m.get("title") or it.get("_title") or it.get("title", "")
                    daily.append(_wn_row(ds, it, m, src, read_at))
            if (d / "own_reviews.json").exists():
                for bid, revs in _j(d / "own_reviews.json", {}).items():
                    if bid in wn and wn[bid]["own"]:
                        _review_rows("webnovel", wn[bid], ds, revs, reviews)
            if (d / "entries.json").exists():
                ents = _j(d / "entries.json", [])
                if ents:
                    wn_days.append((ds, [(str(e.get("book_id") or ""), e.get("board", ""), e.get("filter", ""),
                                          e.get("rank"), e.get("score_text", ""), e.get("title", "")) for e in ents if e.get("board")]))
    if rr:
        for day, d in _day_dirs(pdata):
            ds = day.isoformat()
            if (d / "own_royalroad.json").exists():
                for fid, det in _j(d / "own_royalroad.json", {}).items():
                    if fid in rr and isinstance(det, dict):
                        rr[fid]["_title"] = det.get("title") or rr[fid].get("_title", "")
                        daily.append(_rr_row(ds, rr[fid], det))
                        if rr[fid]["own"]:
                            _review_rows("royalroad", rr[fid], ds, det.get("reviews"), reviews)
            if (d / "royalroad.json").exists():
                rows = _j(d / "royalroad.json", [])
                if rows:
                    rr_days.append((ds, [(str(r.get("site_id") or ""), r.get("list", ""), "", r.get("rank"), "",
                                          r.get("title", ""))
                                         for r in rows if r.get("list")]))
    for it in list(wn.values()) + list(rr.values()):
        it.setdefault("_title", it.get("title", ""))
    ranks = _rank_rows("webnovel", wn_days, wn) + _rank_rows("royalroad", rr_days, rr)
    return {"daily": daily, "ranks": ranks,
            "reviews": sorted(reviews.values(), key=lambda r: (r["platform"], r["book_id"], r.get("date") or "", r["review_id"]))}


def export(root=None, tracked=None, scraper_data=None, platforms_data=None, outdir=None):
    """Write the three own_*.csv files. Writes nothing when no book is tracked (behaviour without a tracked list is
    unchanged). -> {name: row count} or {} when skipped."""
    root = Path(root or ROOT)
    tracked = tracked if tracked is not None else load_tracked(root)["items"]
    if not tracked:
        return {}
    rows = build_exports(root, tracked, scraper_data, platforms_data)
    outdir = Path(outdir or Path(scraper_data or root / "scraper" / "data") / "exports")
    outdir.mkdir(parents=True, exist_ok=True)
    counts = {}
    for name, key, cols in (("own_daily.csv", "daily", DAILY_COLS), ("own_ranks.csv", "ranks", RANK_COLS),
                            ("own_reviews.csv", "reviews", REVIEW_COLS)):
        tmp = outdir / (name + ".tmp")
        with open(tmp, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
            w.writeheader()
            for r in rows[key]:
                w.writerow({c: ("" if r.get(c) is None else r.get(c)) for c in cols})
        os.replace(tmp, outdir / name)
        counts[name] = len(rows[key])
    return counts


# ---------------------------------------------------------------- webnovel reviews (from the embedded page data)
def wn_reviews(full):
    """The `bookReviewInfos` a webnovel book page embeds (the reviews it shows, up to ~30) -> review dicts.
    Only review fields are read; the page's `user` block (the signed-in visitor) is never touched."""
    out = []
    for r in (full or {}).get("bookReviewInfos") or []:
        if not isinstance(r, dict) or not r.get("reviewId"):
            continue
        try:
            ms = int(r.get("createTime") or 0)
            date = dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).strftime("%Y-%m-%d") if ms else ""
        except (ValueError, OverflowError, OSError):
            date = ""
        try:
            score = float(r.get("totalScore"))
        except (TypeError, ValueError):
            score = None
        out.append({"id": str(r["reviewId"]), "date": date, "rating": score if score else None,
                    "text": str(r.get("content") or "")[:20000], "author_name": str(r.get("userName") or "")[:200],
                    "likes": r.get("likeAmount"), "replies": r.get("replyAmount"),
                    "spoiler": 1 if str(r.get("leakFlag")) == "1" else 0})
    return out
