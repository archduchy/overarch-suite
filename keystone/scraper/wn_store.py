"""History store + derived metrics + aggregates. Everything is computed from the per-day files:
  data/<date>/entries.json   board rows (rank, score, tags ...) incl. browse/home discovery rows
  data/<date>/metrics.json   {book_id: metrics}  - one row per book READ that day (time series)
  data/<date>/baseline_metrics.json   imported day-0 numbers from the manual snapshot (fallback only)
Derived numbers are never stored, so a formula change is applied to all history on the next run.
"""
import datetime as dt
import json
import math
import sys
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

CHART_PREFIXES = ("novel/", "fanfic/", "comic/")          # real ranking boards (not home/ or browse/)
NUMERIC = ("views", "chapters", "rating", "rating_count", "review_count", "top_fans_votes", "power_rank_pos")


def _j(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as e:
        print(f"warning: {path} could not be read: {e}", file=sys.stderr)
        return default


def day_dirs(data_dir):
    out = []
    for d in Path(data_dir).iterdir():
        try:
            out.append((dt.date.fromisoformat(d.name), d))
        except ValueError:
            pass
    return sorted(out)


def load_days(data_dir):
    """-> list of {date, entries, metrics} oldest first. Baseline metrics only fill books not read that day."""
    days = []
    for day, d in day_dirs(data_dir):
        entries = _j(d / "entries.json", [])
        metrics = _j(d / "metrics.json", {})
        base = _j(d / "baseline_metrics.json", {})
        for bid, m in base.items():
            metrics.setdefault(bid, {**m, "baseline": True})
        if entries or metrics:
            days.append({"date": day, "entries": entries, "metrics": metrics})
    return days


def is_chart(board):
    return board.startswith(CHART_PREFIXES)


def is_default_chart(board):
    """Charts in the site's default view (Original + Contracted). Filtered variants ('...@all', '...@translated') are
    tracked as boards of their own but do not count as 'charting' (keeps history comparable)."""
    return is_chart(board) and "@" not in board


def pct_ranks(values):
    """value list -> percentile (0..1) per element; None stays None."""
    idx = sorted((v, i) for i, v in enumerate(values) if v is not None)
    out = [None] * len(values)
    n = max(len(idx) - 1, 1)
    for r, (_, i) in enumerate(idx):
        out[i] = r / n
    return out


def _on_or_before(series, day):
    """last (date, value) in a date-sorted list with date <= day."""
    best = None
    for d, v in series:
        if d <= day:
            best = (d, v)
        else:
            break
    return best


def build_books(days):
    """-> {book_id: book} with history, latest fields, ranks and derived metrics (as of the newest day)."""
    if not days:
        return {}, None
    today = days[-1]["date"]
    books = {}

    def get(bid):
        return books.setdefault(bid, {"book_id": bid, "history": [], "ranks": defaultdict(list), "scores": {},
                                      "first_seen": None, "kind": "", "title": "", "tags": [], "author": ""})

    for dd in days:
        day = dd["date"]
        for bid, m in dd["metrics"].items():
            b = get(bid)
            b["first_seen"] = b["first_seen"] or day
            row = {"date": day.isoformat(), **{k: m.get(k) for k in NUMERIC}, "last_update": m.get("last_update") or m.get("updated")}
            b["history"].append(row)
            for k, v in m.items():
                if v not in (None, "", [], {}) and k not in ("baseline", "date"):
                    b[k] = v
        for e in dd["entries"]:
            bid = e.get("book_id")
            if not bid:
                continue
            b = get(bid)
            b["first_seen"] = b["first_seen"] or day
            if e["board"].startswith("home/") or e["board"].startswith("browse/") or is_chart(e["board"]):
                b["ranks"][e["board"]].append((day, e.get("rank"), e.get("score_value")))
            for k in ("title", "author", "genre"):
                if e.get(k) and not b.get(k):
                    b[k] = e[k]
            if e.get("tags") and not b["tags"]:
                b["tags"] = e["tags"]
            if not b.get("kind"):
                b["kind"] = e.get("board_type", "") if e.get("board_type") in ("novel", "fanfic", "comic") else ""
            if dd is days[-1] and is_chart(e["board"]):
                b["scores"][e["board"]] = e.get("score_value")

    for b in books.values():
        _derive(b, today)
    # breakout score: percentile of growth, views/chapter and youth among young books (<=180 days)
    young = [b for b in books.values() if b.get("age_days") is not None and b["age_days"] <= 180 and b.get("views")]
    g = pct_ranks([b.get("growth_vpd") for b in young])
    v = pct_ranks([b.get("views_per_chapter") for b in young])
    for b, gp, vp in zip(young, g, v):
        youth = 1 - min(b["age_days"], 180) / 180
        mom = min(max(b.get("best_climb_7d") or 0, 0), 40) / 40
        parts = [(0.40, gp), (0.25, vp), (0.20, youth), (0.15, mom)]
        b["breakout"] = round(100 * sum(w * (x or 0) for w, x in parts) / sum(w for w, _ in parts), 1)
    return books, today


def _derive(b, today):
    hist = [h for h in b["history"] if h.get("views") is not None]
    pub = b.get("published")
    try:
        b["age_days"] = max((today - dt.date.fromisoformat(pub[:10])).days, 1) if pub else None
    except ValueError:
        b["age_days"] = None
    b["views_latest"] = hist[-1]["views"] if hist else None
    ch = b.get("chapters")
    b["views_per_chapter"] = round(b["views_latest"] / ch) if b["views_latest"] and ch else None
    b["views_per_day_lifetime"] = round(b["views_latest"] / b["age_days"]) if b["views_latest"] and b.get("age_days") else None
    b["growth_vpd"] = b["views_per_day_lifetime"]          # proxy until a second reading exists
    b["growth_basis"] = "lifetime"
    b["rating_growth_per_day"] = b["views_growth_pct_7d"] = b["accel"] = b["chapters_per_week"] = None
    if len(hist) >= 2:
        d1, d0 = dt.date.fromisoformat(hist[-1]["date"]), dt.date.fromisoformat(hist[-2]["date"])
        span = (d1 - d0).days
        if span > 0:
            b["growth_vpd"] = round((hist[-1]["views"] - hist[-2]["views"]) / span)
            b["growth_basis"] = f"{span}d"
            if hist[-1].get("rating_count") is not None and hist[-2].get("rating_count") is not None:
                b["rating_growth_per_day"] = round((hist[-1]["rating_count"] - hist[-2]["rating_count"]) / span, 2)
            if hist[-1].get("chapters") is not None and hist[-2].get("chapters") is not None:
                b["chapters_per_week"] = round((hist[-1]["chapters"] - hist[-2]["chapters"]) * 7 / span, 2)
            if hist[-2]["views"]:
                b["views_growth_pct_7d"] = round(100 * (hist[-1]["views"] - hist[-2]["views"]) / hist[-2]["views"] * 7 / span, 2)
    if len(hist) >= 3:
        d2, d1, d0 = (dt.date.fromisoformat(h["date"]) for h in (hist[-1], hist[-2], hist[-3]))
        if (d2 - d1).days > 0 and (d1 - d0).days > 0:
            now = (hist[-1]["views"] - hist[-2]["views"]) / (d2 - d1).days
            before = (hist[-2]["views"] - hist[-3]["views"]) / (d1 - d0).days
            b["accel"] = round(now - before, 1)               # change in views/day between the last two intervals
    if b.get("collect_score") is None:
        b["collect_score"] = next((sc for bd, sc in b["scores"].items() if bd.endswith("collection_rank") and sc), None)
    b["collections_per_view"] = round(b["collect_score"] / b["views_latest"], 6) if b.get("collect_score") and b["views_latest"] else None
    # ranks: latest, change over 1/7/30 days, days on board
    b["board_now"], b["rank_change"], b["days_on_board"], b["first_on_board"] = {}, {}, {}, {}
    firsts = []
    for board, series in b["ranks"].items():
        series = [(d, r) for d, r, _ in series if r is not None]
        if not series:
            continue
        b["days_on_board"][board] = len({d for d, _ in series})
        b["first_on_board"][board] = series[0][0].isoformat()
        if is_default_chart(board):
            firsts.append(series[0][0])
        if series[-1][0] == today:
            b["board_now"][board] = series[-1][1]
            for n in (1, 7, 30):
                prev = _on_or_before(series, today - dt.timedelta(days=n))
                if prev and prev[0] < today:
                    b["rank_change"].setdefault(board, {})[n] = prev[1] - series[-1][1]   # + = climbed
    chart_now = [r for bd, r in b["board_now"].items() if is_default_chart(bd)]
    b["best_rank_now"] = min(chart_now) if chart_now else None
    b["charting"] = bool(chart_now)
    b["charting_any"] = bool(chart_now) or any(is_chart(bd) for bd in b["board_now"])   # incl. @all / @translated boards
    b["best_climb_7d"] = max((c.get(7) for bd, c in b["rank_change"].items() if is_default_chart(bd) and c.get(7) is not None), default=None)
    b["best_climb_1d"] = max((c.get(1) for bd, c in b["rank_change"].items() if is_default_chart(bd) and c.get(1) is not None), default=None)
    b["first_chart_date"] = min(firsts).isoformat() if firsts else None
    try:
        b["days_launch_to_chart"] = (min(firsts) - dt.date.fromisoformat(pub[:10])).days if firsts and pub else None
    except ValueError:
        b["days_launch_to_chart"] = None
    b["ranks"] = {bd: [(d.isoformat(), r) for d, r, _ in s] for bd, s in b["ranks"].items()}


# ------------------------------------------------------------------ aggregates
def aggregates(books, days):
    today_entries = days[-1]["entries"] if days else []
    out = {"tag_share": {}, "tags": {}, "pairs": {}, "authors": [], "genres": {}, "fandoms": {}}
    # tag/genre share on each board (latest day)
    rows_by_board = defaultdict(list)
    for e in today_entries:
        if e.get("book_id") and (is_chart(e["board"]) or e["board"].startswith("home/")):
            rows_by_board[e["board"]].append(e)
    for board, rows in rows_by_board.items():
        n = len(rows)
        tc, gc = Counter(), Counter()
        for e in rows:
            tc.update(set(e.get("tags") or []))
            if e.get("genre"):
                gc[e["genre"]] += 1
        out["tag_share"][board] = {"rows": n,
                                   "tags": [(t, c, round(100 * c / n, 1)) for t, c in tc.most_common(15)],
                                   "genres": [(g, c, round(100 * c / n, 1)) for g, c in gc.most_common(10)]}
    # supply vs demand per kind
    for kind in ("novel", "fanfic", "comic"):
        pool = [b for b in books.values() if (b.get("kind") or "novel") == kind and b.get("views_latest")]
        if not pool:
            continue
        total_books = len(pool)
        total_views = sum(b["views_latest"] for b in pool)
        chart_total = sum(1 for b in pool if b["charting"]) or 1
        growth_all = sorted(b["growth_vpd"] or 0 for b in pool)
        med = growth_all[len(growth_all) // 2] or 1
        by_tag = defaultdict(list)
        for b in pool:
            for t in set(b.get("tags") or []):
                by_tag[t].append(b)
        rows = []
        for t, bs in by_tag.items():
            if len(bs) < 3:
                continue
            ch = sum(1 for b in bs if b["charting"])
            vpd = sorted(b["growth_vpd"] or 0 for b in bs)
            supply_share = len(bs) / total_books
            chart_share = ch / chart_total
            rows.append({"tag": t, "books": len(bs), "supply_share": round(100 * supply_share, 2),
                         "views": sum(b["views_latest"] for b in bs),
                         "views_share": round(100 * sum(b["views_latest"] for b in bs) / total_views, 2),
                         "charting": ch, "chart_share": round(100 * chart_share, 2),
                         "median_growth_vpd": vpd[len(vpd) // 2],
                         "gap": round(chart_share / supply_share, 2) if supply_share else None,
                         "growth_lift": round(vpd[len(vpd) // 2] / med, 2)})
        rows.sort(key=lambda r: -(r["gap"] or 0) * math.log(1 + r["books"]))
        out["tags"][kind] = rows
        # tag pairs
        pc = defaultdict(list)
        for b in pool:
            ts = sorted(set(b.get("tags") or []))[:10]
            for a, c in combinations(ts, 2):
                pc[(a, c)].append(b)
        base_rate = chart_total / total_books
        prow = []
        for (a, c), bs in pc.items():
            if len(bs) < 3:
                continue
            ch = sum(1 for b in bs if b["charting"])
            vpd = sorted(b["growth_vpd"] or 0 for b in bs)
            prow.append({"pair": f"{a} + {c}", "books": len(bs), "charting": ch,
                         "chart_rate": round(100 * ch / len(bs), 1), "lift": round((ch / len(bs)) / base_rate, 2) if base_rate else None,
                         "median_growth_vpd": vpd[len(vpd) // 2]})
        prow.sort(key=lambda r: (-(r["lift"] or 0), r["books"]))
        out["pairs"][kind] = [r for r in prow if (r["lift"] or 0) > 1][:60]
        gc = defaultdict(list)
        for b in pool:
            gc[b.get("category") or b.get("genre") or "?"].append(b)
        out["genres"][kind] = sorted(({"genre": g, "books": len(bs), "views": sum(b["views_latest"] for b in bs),
                                       "charting": sum(1 for b in bs if b["charting"])} for g, bs in gc.items()),
                                     key=lambda r: -r["views"])
    # fanfic fandoms (category = fandom family; tags carry the specific fandom names)
    fan = [b for b in books.values() if b.get("kind") == "fanfic"]
    fc = Counter()
    for b in fan:
        fc.update(set(b.get("tags") or []))
    out["fandoms"] = {"books": len(fan), "top_tags": fc.most_common(40)}
    # authors
    ab = defaultdict(list)
    for b in books.values():
        if b.get("author"):
            ab[b["author"]].append(b)
    arows = []
    for a, bs in ab.items():
        cad = [b["chapters_per_week"] for b in bs if b.get("chapters_per_week") is not None]
        arows.append({"author": a, "books": len(bs), "views": sum(b.get("views_latest") or 0 for b in bs),
                      "charting": sum(1 for b in bs if b["charting"]),
                      "chapters_per_week": round(sum(cad) / len(cad), 1) if cad else None,
                      "titles": [b.get("title") for b in bs][:5]})
    arows.sort(key=lambda r: (-r["charting"], -r["views"]))
    out["authors"] = arows[:300]
    return out
