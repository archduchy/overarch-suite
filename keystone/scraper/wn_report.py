"""Snapshot comparison + summary.md writer. Pure functions over entry lists."""
import datetime as dt
import json
from collections import Counter, defaultdict
from pathlib import Path

# Boards that say most about "what is rising right now".
RISING_BOARDS = ("novel/season/power_rank", "novel/season/best_sellers", "fanfic/season/power_rank",
                 "comic/all_time/comic_new_rank")
RISING_HOME = ("Rising Fictions", "New Arrivals", "Potential Starlet")
MIN_CLIMB = 5


def load_snapshot(day_dir):
    f = Path(day_dir) / "entries.json"
    if not f.exists():
        return None
    return json.loads(f.read_text(encoding="utf-8"))


def find_previous(data_dir, today, days_back=None):
    """Latest earlier snapshot (days_back=None), or the one closest to today-days_back."""
    cands = []
    for d in Path(data_dir).iterdir():
        try:
            day = dt.date.fromisoformat(d.name)
        except ValueError:
            continue
        if day < today and (d / "entries.json").exists():
            cands.append(day)
    if not cands:
        return None
    if days_back is None:
        return max(cands)
    target = today - dt.timedelta(days=days_back)
    return min(cands, key=lambda c: abs((c - target).days))


def by_board(entries):
    out = defaultdict(dict)
    for e in entries:
        if e.get("book_id"):
            out[e["board"]].setdefault(e["book_id"], e)
    return out


def _title(e):
    return e["title"] or e["book_id"]


def diff_boards(cur, prev, boards=None):
    """-> (new, climbers, dropouts) lists of dicts. prev/cur are by_board() dicts."""
    new, climbers, drops = [], [], []
    for board, rows in cur.items():
        if boards and board not in boards:
            continue
        old = prev.get(board)
        if old is None:
            continue  # board not in previous snapshot: nothing to compare
        for bid, e in rows.items():
            if bid not in old:
                new.append(e)
            else:
                delta = (old[bid]["rank"] or 0) - (e["rank"] or 0)
                if delta >= MIN_CLIMB:
                    climbers.append({**e, "prev_rank": old[bid]["rank"], "delta": delta})
        max_rank_now = max((x["rank"] or 0) for x in rows.values()) if rows else 0
        for bid, e in old.items():
            if bid not in rows and (e["rank"] or 0) <= max_rank_now:
                drops.append(e)
    new.sort(key=lambda e: (e["board"], e["rank"] or 999))
    climbers.sort(key=lambda e: -e["delta"])
    drops.sort(key=lambda e: (e["board"], e["rank"] or 999))
    return new, climbers, drops


def _line(e, extra=""):
    bits = [f"#{e['rank']}" if e.get("rank") else "", f"**{_title(e)}**"]
    meta = " / ".join(x for x in (e.get("genre"), e.get("author")) if x)
    if meta:
        bits.append(f"({meta})")
    if extra:
        bits.append(extra)
    return "- " + " ".join(b for b in bits if b)


def freq(entries, boards_prefix=None, key="genre"):
    """Count unique books per genre/tag across boards (home sections excluded)."""
    seen, c = set(), Counter()
    for e in entries:
        if e["board"].startswith("home/") or not e.get("book_id"):
            continue
        if boards_prefix and not e["board"].startswith(boards_prefix):
            continue
        if e["book_id"] in seen:
            continue
        seen.add(e["book_id"])
        vals = e["tags"] if key == "tags" else [e.get(key)]
        for v in vals:
            if v:
                c[v] += 1
    return c


def _freq_table(cur, prev, n):
    rows = []
    for name, cnt in cur.most_common(n):
        p = prev.get(name) if prev is not None else None
        d = "" if p is None and prev is None else (f"{cnt - (p or 0):+d}" if p is not None else "new")
        rows.append(f"| {name} | {cnt} | {d} |")
    return ["| name | books | vs prev |", "|---|---|---|"] + rows


def summarize(today, entries, prev_entries, prev_day, week_entries, week_day, status, details, cap=20):
    L = [f"# Webnovel trends - {today.isoformat()}", ""]
    boards = by_board(entries)
    L.append(f"Run status: **{status['state']}**. {status.get('note', '')}".rstrip())
    L.append(f"Boards captured: {len([b for b in boards if not b.startswith('home/')])} "
             f"| rows: {sum(len(v) for k, v in boards.items() if not k.startswith('home/'))} "
             f"| homepage sections: {len([b for b in boards if b.startswith('home/')])}")
    L.append(f"Compared with: {prev_day.isoformat() if prev_day else 'nothing (first snapshot)'}"
             + (f"; week reference: {week_day.isoformat()}" if week_day and week_day != prev_day else ""))
    L.append("")

    pb = by_board(prev_entries) if prev_entries else {}
    new, climbers, drops = diff_boards(boards, pb) if prev_entries else ([], [], [])

    # --- up and coming ---
    L.append("## Up and coming")
    rise_new = [e for e in new if e["board"] in RISING_BOARDS]
    if prev_entries:
        L.append(f"### New on the rising boards ({', '.join(RISING_BOARDS)})")
        L += [_line(e, f"- `{e['board']}`") for e in rise_new[:cap]] or ["- (none)"]
    else:
        L.append("First snapshot - nothing to compare yet. Current top of the rising boards:")
        for b in RISING_BOARDS:
            for e in sorted(boards.get(b, {}).values(), key=lambda x: x["rank"] or 999)[:10]:
                L.append(_line(e, f"- `{b}`"))
    L.append("")
    L.append("### Homepage rising sections")
    prev_home = {e["book_id"] for e in prev_entries or [] if e["board"].startswith("home/")}
    for sec in RISING_HOME:
        rows = sorted(boards.get("home/" + sec, {}).values(), key=lambda x: x["rank"] or 999)
        if not rows:
            continue
        L.append(f"**{sec}**")
        for e in rows[:cap]:
            tag = " *(new)*" if prev_entries and e["book_id"] not in prev_home else ""
            L.append(_line(e, tag))
    L.append("")
    for label, ents, day in (("since previous snapshot", prev_entries, prev_day),
                             ("week over week", week_entries, week_day)):
        if not ents or (label == "week over week" and week_day == prev_day):
            continue
        _, cl, _ = diff_boards(boards, by_board(ents))
        L.append(f"### Biggest climbers {label} ({day.isoformat()} -> {today.isoformat()}, rank gain >= {MIN_CLIMB})")
        L += [_line(e, f"- `{e['board']}` {e['prev_rank']} -> {e['rank']} (+{e['delta']})") for e in cl[:cap]] or ["- (none)"]
        L.append("")

    # --- changes on every board ---
    L.append("## Changes on all boards (vs previous snapshot)")
    if not prev_entries:
        L.append("(first snapshot)")
    else:
        L.append(f"New entries: {len(new)} | climbers: {len(climbers)} | dropouts: {len(drops)}")
        L.append("")
        L.append("### New entries")
        L += [_line(e, f"- `{e['board']}`") for e in new[:cap * 2]] or ["- (none)"]
        L.append("")
        L.append("### Dropouts")
        L += [_line(e, f"- `{e['board']}` (was)") for e in drops[:cap * 2]] or ["- (none)"]
    L.append("")

    # --- frequency ---
    L.append("## Genre and tag frequency")
    for label, prefix in (("Novel season boards (what is hot now)", "novel/season/"),
                          ("All novel boards", "novel/")):
        L.append(f"### {label}")
        L.append("Genres:")
        L += _freq_table(freq(entries, prefix, "genre"),
                         freq(prev_entries, prefix, "genre") if prev_entries else None, 12)
        L.append("")
        L.append("Tags:")
        L += _freq_table(freq(entries, prefix, "tags"),
                         freq(prev_entries, prefix, "tags") if prev_entries else None, 25)
        L.append("")

    if details:
        L.append("## Book details gathered this run")
        for d in details[:cap]:
            bits = [f"{k}: {d[k]}" for k in ("status", "chapters", "views", "rating", "rating_count") if d.get(k) is not None]
            L.append(f"- **{d.get('title', d.get('book_id'))}** - " + ", ".join(bits))
        L.append("")
    return "\n".join(L) + "\n"


def derived_sections(books, aggs, n_days):
    """Extra summary.md sections from the history store (breakout, new arrivals, gaps, authors)."""
    L = ["", "## Breakout candidates (history-based)",
         f"{n_days} day(s) of history. Score = 40% growth + 25% views/chapter + 20% youth + 15% 7-day rank momentum (books launched <= 180 days ago).", ""]
    young = sorted((b for b in books.values() if b.get("breakout") is not None), key=lambda b: -b["breakout"])[:25]
    for b in young:
        L.append(f"- **{b.get('title')}** ({b.get('category') or b.get('kind')} / {b.get('author')}) score {b['breakout']}, "
                 f"age {b.get('age_days')}d, {b.get('chapters')} ch, {b.get('views_latest'):,} views, "
                 f"{b.get('growth_vpd'):,} views/day ({b.get('growth_basis')}), {'charting #' + str(b['best_rank_now']) if b.get('charting') else 'not charting'}")
    fresh = sorted((b for b in books.values() if b.get("age_days") is not None and b["age_days"] <= 30 and b.get("views_latest")),
                   key=lambda b: -(b.get("growth_vpd") or 0))[:15]
    L += ["", "## New arrivals (launched <= 30 days ago) by growth", ""]
    for b in fresh:
        L.append(f"- **{b.get('title')}** ({b.get('kind')}) {b['age_days']}d old, {b.get('views_latest'):,} views, "
                 f"{b.get('growth_vpd'):,}/day, rating {b.get('rating') or '-'} ({b.get('rating_count') or 0})")
    L += ["", "## Tag gaps (chart share / supply share, novels, >= 3 books)", ""]
    for r_ in (aggs["tags"].get("novel") or [])[:15]:
        L.append(f"- {r_['tag']}: gap {r_['gap']}, {r_['books']} books, {r_['charting']} charting, median {r_['median_growth_vpd']:,} views/day")
    L += ["", "## Tag pairs that outperform (novels)", ""]
    for r_ in (aggs["pairs"].get("novel") or [])[:12]:
        L.append(f"- {r_['pair']}: lift {r_['lift']}, {r_['books']} books, {r_['charting']} charting")
    L += ["", "## Authors with most charting books", ""]
    for a in aggs["authors"][:10]:
        L.append(f"- {a['author']}: {a['books']} books, {a['charting']} charting, {a['views']:,} views")
    return "\n".join(L) + "\n"
