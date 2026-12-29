"""The market brief: what is trending, rising, under-served, and what to write next. Markdown out."""
from __future__ import annotations

from . import textutil as tu
from .gaps import find_gaps
from .loader import load_content, load_platforms, norm_tag
from .titles import PatternModel, blurb_features, display_name, title_features


def fmt_n(x) -> str:
    if x is None:
        return "-"
    x = float(x)
    if abs(x) >= 1e6:
        return f"{x / 1e6:.1f}M"
    if abs(x) >= 1e3:
        return f"{x / 1e3:.0f}K" if abs(x) >= 1e4 else f"{x / 1e3:.1f}K"
    return f"{x:.0f}"


def pct(x) -> str:
    return "-" if x is None else f"{x * 100:.0f}%" if x >= 0.095 else f"{x * 100:.1f}%"


def table(headers: list, rows: list) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def _filter_label(market) -> str:
    return ("all books (unfiltered @all boards)" if market.board_filter == "all"
            else "Original + Contracted only (the scraper's default boards; unfiltered @all variants not available yet)"
            if market.board_filter == "default" else market.board_filter)


def tag_model(books: list) -> PatternModel:
    return PatternModel(books, lambda s: {"w:" + t for t in s.split()}, lambda b: " ".join(b.tags), min_support=5)


def title_model(books: list) -> PatternModel:
    return PatternModel(books, title_features, lambda b: b.title, min_support=4)


def blurb_model(books: list) -> PatternModel:
    return PatternModel(books, blurb_features, lambda b: b.blurb, min_support=6)


def season_rank(b) -> int:
    r = b.season_ranks
    return min(r) if r else 10 ** 6


def trending(books: list, k: int = 10) -> list:
    return sorted([b for b in books if b.on_season], key=lambda b: (season_rank(b), -(b.vpd or 0)))[:k]


def breakouts(books: list, k: int = 8, max_age: int = 75) -> list:
    """On a season board and on no longer board: newest risers."""
    out = [b for b in books if b.on_season and not any("/season/" not in x and not x.startswith("home")
                                                       for x in b.boards) and (b.age_days or 999) <= max_age]
    return sorted(out, key=lambda b: -(b.vpd or 0))[:k]


def climbers(history: list, board: str = "novel/season/power_rank", k: int = 8) -> list:
    """[(book_id, old_rank, new_rank)] biggest rank gains between the two newest scraper days that have `board`."""
    days = [(d, ranks[board]) for d, ranks in history if board in ranks]
    if len(days) < 2:
        return []
    (_, old), (_, new) = days[-2], days[-1]
    moves = [(i, old.get(i), r) for i, r in new.items() if r]
    moves = [(i, o, r) for i, o, r in moves if o is not None and o - r > 0]
    moves.sort(key=lambda m: -(m[1] - m[2]))
    return moves[:k]


def new_entries(history: list, board: str = "novel/season/power_rank", k: int = 8) -> list:
    """[(book_id, rank)] on `board` in the newest scrape but not in the previous one."""
    days = [(d, ranks[board]) for d, ranks in history if board in ranks]
    if len(days) < 2:
        return []
    (_, old), (_, new) = days[-2], days[-1]
    return sorted(((i, r) for i, r in new.items() if i not in old), key=lambda x: x[1])[:k]


def pace_targets(books: list, days=(14, 30, 60, 90)) -> list:
    rows = []
    for d in days:
        peers = [b for b in books if b.on_season and b.age_days is not None and d * 0.7 <= b.age_days <= d * 1.3]
        if len(peers) >= 4:
            rows.append((d, len(peers), tu.median([b.chapters for b in peers]),
                         tu.median([b.views for b in peers if b.views])))
    return rows


def cross_platform(books: list, root=None) -> tuple:
    """(lines, notes). Tags big on another platform and thin on Webnovel are the cross-platform signal."""
    pdata = load_platforms(root)
    if not pdata.records:
        return [], ["No platform data yet (`research/platforms/data/` is empty or missing). When it appears it needs "
                    "per-book rows with `title` and `tags`/`genres` (JSON list or CSV); the brief then compares tag "
                    "shares there with Webnovel's."]
    here = [b for b in books if b.type == "novel" and b.tags]
    share_here = {}
    for b in here:
        for t in set(b.tags) | ({norm_tag(b.genre)} if b.genre else set()):
            share_here[t] = share_here.get(t, 0) + 1
    lines = []
    for plat in pdata.platforms():
        seen, recs = set(), []
        for r in pdata.records:      # a title can sit on many lists of one site: count it once
            if r["platform"] == plat and r["tags"] and r["title"].lower() not in seen:
                seen.add(r["title"].lower())
                recs.append(r)
        if len(recs) < 10:
            lines.append(f"- **{plat}**: {len(recs)} tagged rows, too few to compare.")
            continue
        cnt = {}
        for r in recs:
            for t in set(r["tags"]):
                cnt[t] = cnt.get(t, 0) + 1
        rows = []
        for t, c in cnt.items():
            there = c / len(recs)
            h = share_here.get(t, 0) / max(len(here), 1)
            if c >= 4 and there >= 0.04 and there > 1.8 * h:
                rows.append((t, there, h))
        rows.sort(key=lambda r: -(r[1] - r[2]))
        foreign = [r for r in rows if r[2] == 0][:6]      # words Webnovel never uses: a vocabulary gap, not a signal
        rows = [r for r in rows if r[2] > 0]
        if foreign:
            lines.append(f"- _{plat} labels with no Webnovel equivalent (vocabulary differs): "
                         + ", ".join(f"{t} ({pct(a)})" for t, a, _ in foreign) + "_")
        if rows:
            lines.append(f"- **{plat}** ({len(recs)} tagged books): bigger there than on Webnovel's boards: " +
                         ", ".join(f"{t} ({pct(a)} vs {pct(b)})" for t, a, b in rows[:8]))
        else:
            lines.append(f"- **{plat}** ({len(recs)} tagged books): no tag is much bigger there than on Webnovel.")
    return lines, list(pdata.warnings)


def build_brief(market, root=None, book_type: str = "novel", n_gaps: int = 8) -> str:
    books = [b for b in market.books if b.type == book_type]
    with_views = [b for b in books if b.views]
    now = [b for b in books if b.on_season]
    out = []
    A = out.append
    A(f"# What to write next: {book_type} market brief, {market.date}")
    A("")
    A(f"Board filter: **{_filter_label(market)}**.")
    A("")
    A(f"{len(books)} ranked {book_type}s ({len(now)} on a season board, the site's shortest window; "
      f"{len(with_views)} with view counts). Sources: " + "; ".join(market.sources) + ".")
    for w in market.warnings:
        A(f"> warning: {w}")
    A("")

    tm, ttm = tag_model(books), title_model(books)
    gaps = find_gaps(books, market.tag_supply)
    r_tags = [r for r in tm.rising(k=8) if r.n_now >= 3]
    f_tags = tm.fading(k=6, min_base=5)
    r_hooks = ttm.rising(k=8)
    f_hooks = ttm.fading(k=6)

    A("## The short version")
    best_pair = next((g for g in gaps if g.kind == "pair" and not g.thin), None) or next((g for g in gaps if g.kind == "pair"), None)
    best_tag = next((g for g in gaps if g.kind == "tag" and not g.thin), None) or next((g for g in gaps if g.kind == "tag"), None)
    lines = []
    if r_tags:
        lines.append("Rising tags: " + ", ".join(f"**{r.feat[2:]}** ({pct(r.share_base)} -> {pct(r.share_now)})" for r in r_tags[:4]) + ".")
    if r_hooks:
        lines.append("Rising title hooks: " + ", ".join(f"**{display_name(r.feat)}**" for r in r_hooks[:5]) + ".")
    if best_pair:
        lines.append(f"Biggest under-served pair: **{best_pair.name}** ({best_pair.books} ranked books"
                     f"{', thin' if best_pair.thin else ''}, {best_pair.rpb:.1f}x the average readers per book).")
    if f_tags or f_hooks:
        lines.append("Fading: " + ", ".join([r.feat[2:] for r in f_tags[:3]] + [display_name(r.feat) for r in f_hooks[:3]]) + ".")
    for ln in lines:
        A(f"- {ln}")
    A("")

    A("## Trending now (season boards)")
    A(table(["season #", "title", "genre", "age", "ch", "views", "views/day", "tags"],
            [(season_rank(b), b.title[:58], b.genre, (f"{b.age_days}d" if b.age_days is not None else "-"), fmt_n(b.chapters), fmt_n(b.views), fmt_n(b.vpd),
              " ".join(b.tags[:4])) for b in trending(books)]))
    mv = climbers(market.history)
    if mv:
        byid = market.by_id()
        A("")
        A("Biggest climbers on the season power board since the previous scrape: " + ", ".join(
            f"{byid[i].title[:40]} ({o} -> {r})" for i, o, r in mv if i in byid) + ".")
        ne = new_entries(market.history)
        if ne:
            A("")
            A("New on the season power board: " + ", ".join(f"{byid[i].title[:40]} (#{r})" for i, r in ne if i in byid) + ".")
    else:
        A("")
        A("_Momentum (day-over-day rank changes) needs a second scraper day; only one exists so far._")
    A("")

    A("## Rising: breakouts and fast starters")
    bo = breakouts(books)
    A("On a season board and on no longer board, so brand-new risers:")
    A("")
    A(table(["season #", "title", "age", "ch", "views", "views/day", "views/ch", "rating"],
            [(season_rank(b), b.title[:58], (f"{b.age_days}d" if b.age_days is not None else "-"), fmt_n(b.chapters), fmt_n(b.views), fmt_n(b.vpd),
              fmt_n(b.views / b.chapters) if b.views and b.chapters else "-",
              f"{b.rating:.2f}" if b.rating else "-") for b in bo]))
    homes = [b for b in market.books if any(h in b.home_sections for h in ("Rising Fictions", "Potential Starlet", "New Arrivals")) and b.type == book_type]
    if homes:
        A("")
        A("Homepage rising / new sections (editors' picks, earlier than the boards): " +
          ", ".join(f"{b.title[:45]}" for b in homes[:10]) + ".")
    A("")

    A("## Rising and fading themes")
    A("Share of season-board books with the tag vs share of books charting only on longer boards.")
    A("")
    A(table(["rising tag", "now", "before", "", "fading tag", "now", "before"],
            [((r.feat[2:], pct(r.share_now), pct(r.share_base)) if r else ("", "", "")) +
             ("",) + ((f.feat[2:], pct(f.share_now), pct(f.share_base)) if f else ("", "", ""))
             for r, f in zip(r_tags + [None] * 8, f_tags + [None] * 8) if r or f][:7]))
    A("")
    A("Title patterns (words, phrases, shapes), now vs before:")
    A("")
    shape_rows = [ttm.row(f) for f in ("shape:colon", "shape:exclaim", "shape:question", "shape:number") if ttm.cnt[f]]
    A(table(["pattern", "now", "before", "views/day of books with it"],
            [(display_name(r.feat), pct(r.share_now), pct(r.share_base), fmt_n(r.median_vpd))
             for r in (r_hooks[:6] + f_hooks[:4] + shape_rows)]))
    lens = sorted((ttm.row(f) for f in ttm.cnt if f.startswith("len:")), key=lambda r: -r.weight)
    if lens:
        A("")
        A("Title length that does best (words): " + ", ".join(
            f"{r.feat[4:]} ({pct(r.share_now)} of season titles, {fmt_n(r.median_vpd)} views/day)" for r in lens[:3]) + ".")
    A("")

    A("## Under-served niches")
    A("High readers per book, few ranked books. `rpb` = readers per book vs the sample average (1.0 = average).")
    A("")
    A(table(["niche", "books", "on season", "rpb", "views/day", "heat", "examples"],
            [(g.name + (" (thin)" if g.thin else ""), g.books, g.season, f"{g.rpb:.1f}x", fmt_n(g.median_vpd),
              f"{g.heat:+.1f}", "; ".join(t[:28] for t in g.examples[:2])) for g in gaps[:n_gaps]]))
    if not market.tag_supply:
        A("")
        A("_Supply here means ranked books only. Real supply (every book carrying the tag) would sharpen this: the "
          "scraper can drop `scraper/data/<date>/tag_supply.json` ({\"TAG\": count}) and `gaps` will use it._")
    A("")

    A("## Cross-platform signals")
    lines, notes = cross_platform(market.books, root)
    for ln in lines + [f"_{n}_" for n in notes]:
        A(ln)
    A("")
    cd = load_content(root)
    A("## Reader-feedback signals")
    if cd.signals:
        for k, v in list(cd.signals.items())[:10]:
            A(f"- {k}: " + "; ".join(v[:5]))
    else:
        A("_No `research/content/data/` yet (files found: " + (", ".join(cd.files) or "none") + ")._")
    A("")

    A("## What to write next")
    steps = []
    core = [r.feat[2:] for r in r_tags[:3]]
    if best_pair:
        steps.append(f"**Premise:** build on the pair **{best_pair.name}** (under-served; top reads: "
                     f"{'; '.join(t[:30] for t in best_pair.examples[:2])})" +
                     (f", stacked with a rising tag such as {', '.join(core)}." if core else "."))
    elif best_tag:
        steps.append(f"**Premise:** lean on **{best_tag.name}** (under-served) with rising tags {', '.join(core)}.")
    elif core:
        steps.append(f"**Premise:** rising tags {', '.join(core)}.")
    if r_hooks:
        steps.append("**Title:** use the colon formula only if it still pays (see the table) and put one rising hook up "
                     "front: " + ", ".join(display_name(r.feat) for r in r_hooks[:4]) + ". Avoid " +
                     (", ".join(display_name(r.feat) for r in f_hooks[:3]) or "nothing in particular") + ".")
    pt = pace_targets(books)
    if pt:
        steps.append("**Pace to match the season boards** (median of books that charted at that age): " + "; ".join(
            f"day {d}: {int(c)} chapters, {fmt_n(v)} views (n={n})" for d, n, c, v in pt) + ".")
    steps.append("**Check a candidate:** `python -I lab.py title \"<title>\" --blurb blurb.txt`, then `comps` on the premise.")
    for i, s in enumerate(steps, 1):
        A(f"{i}. {s}")
    A("")
    A("_Generated by research/lab (`python -I lab.py brief`). Ranked books are survivors; treat counts as direction, "
      "not as forecasts._")
    return "\n".join(out) + "\n"
