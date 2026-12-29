"""The five commands: each takes a Market and options, returns text."""
from __future__ import annotations

from datetime import date
from pathlib import Path

from . import bench as bn
from . import textutil as tu
from .brief import (_filter_label, blurb_model, build_brief, fmt_n, pct, table, title_model)
from .comps import CompIndex, summarize
from .gaps import find_gaps
from .titles import display_name, llm_prompt, make_variants, title_features


def _books(market, book_type):
    return [b for b in market.books if book_type in (None, "all") or b.type == book_type]


def _comp_line(c) -> str:
    b = c.book
    return f"{b.title[:46]} ({c.sim:.2f}, {_age(b)}, {fmt_n(b.vpd)}/day)"


def _age(b) -> str:
    return "-" if b.age_days is None else f"{b.age_days}d"


def _vs_season(r) -> str:
    return f"{pct(r.share_now)} of season titles vs {pct(r.share_base)} before"


def cmd_title(market, title: str, blurb: str = "", tags: list | None = None, book_type: str = "novel",
              llm: bool = False) -> str:
    books = _books(market, book_type)
    tm = title_model(books)
    res = tm.score(title)
    out = [f"# Title check: {title}", ""]
    out.append(f"Learned from {len(tm.books)} ranked {book_type}s ({tm.N_now} on season boards, {tm.N_base} on longer "
               f"boards only), data of {market.date}.")
    out.append("")
    out.append(f"**Title score {res['score']}/100**: higher than {res['score']}% of the ranked titles' own scores "
               f"(the typical season-board title scores {_pct_of_median(tm, res)}).")

    # what matched
    rows = []
    shown = []
    for f, w in sorted(res["contribs"].items(), key=lambda kv: -abs(kv[1])):
        r = tm.row(f)
        key = (r.n, r.n_now)
        if f.startswith(("w:", "b:")) and key in shown:
            continue   # 'sss', 'rank' and 'sss rank' carry the same books: show the first
        shown.append(key)
        trend = "rising" if r.heat > 0.15 else "fading" if r.heat < -0.15 else "steady"
        rows.append((display_name(f), trend, _vs_season(r), fmt_n(r.median_vpd), f"{w:+.2f}"))
    if rows:
        out += ["", "What the model recognises in it:", "", table(["feature", "trend", "share now vs before", "books' views/day", "weight"], rows[:12])]
    else:
        out += ["", "Nothing in this title matches a pattern the data supports (every feature is seen in fewer than "
                    f"{tm.min_support} ranked books)."]
    have = set(tu.tokens(title))
    missing = [r for r in tm.rising(k=14) if not (set(r.feat.split(":", 1)[1].split(" ")) & have)][:5]
    if missing:
        out += ["", "Rising patterns it doesn't use: " + ", ".join(f"{display_name(r.feat)} ({_vs_season(r)})" for r in missing) + "."]

    # blurb
    comp_text = title
    if blurb.strip():
        bm = blurb_model(books)
        br = bm.score(blurb)
        out += ["", f"**Blurb score {br['score']}/100** (first 500 characters, the length the data keeps). "
                    f"Combined (60% title, 40% blurb): **{round(0.6 * res['score'] + 0.4 * br['score'])}/100**."]
        notes = []
        for f, w in sorted(br["contribs"].items(), key=lambda kv: -kv[1])[:5]:
            notes.append(f"{display_name(f)} ({w:+.2f})")
        if notes:
            out.append("Helping: " + ", ".join(notes) + ".")
        neg = [f"{display_name(f)} ({w:+.2f})" for f, w in sorted(br["contribs"].items(), key=lambda kv: kv[1])[:4] if w < -0.2]
        if neg:
            out.append("Hurting: " + ", ".join(neg) + ".")
        comp_text += " " + blurb

    # resemblance
    idx = CompIndex([b for b in books])
    comps = idx.find(comp_text, tags=tags, k=6)
    out += ["", "Resembles these ranked books:", ""]
    out.append(table(["sim", "title", "age", "ch", "views/day", "best rank", "on season"],
                     [(f"{c.sim:.2f}", c.book.title[:56], _age(c.book), fmt_n(c.book.chapters), fmt_n(c.book.vpd),
                       _best(c.book), "yes" if c.book.on_season else "no") for c in comps]))
    if comps and comps[0].sim >= 0.6:
        out.append(f"\nVery close to **{comps[0].book.title}**: pick a different angle or you will be filed beside it.")

    variants = make_variants(tm, title, [b.title for b in books], k=3)
    out += ["", "Suggested variants (template, no LLM; each re-scored by the same model):", ""]
    if variants:
        out.append(table(["variant", "how", "score", "change"], [(v.title, v.how, v.score, f"{v.delta:+d}") for v in variants]))
    else:
        out.append("(no rising hook is missing from the title)")
    if llm:
        out += ["", "----- LLM prompt (paste into Claude) -----", "",
                llm_prompt(tm, title, blurb, [_comp_line(c) for c in comps], variants)]
    return "\n".join(out) + "\n"


def _pct_of_median(tm, res) -> int:
    corpus = tm.corpus_scores()
    return round(tu.rank_of(corpus, res["median_now"]) * 100) if res["median_now"] is not None else 0


def _best(b) -> str:
    br = b.best_rank
    return f"#{br[1]} {br[0].replace('novel/', '').replace('fanfic/', 'ff/')}" if br else "-"


def cmd_comps(market, query: str, tags: list | None = None, book_type: str = "novel", k: int = 10) -> str:
    books = _books(market, book_type)
    idx = CompIndex(books)
    comps = idx.find(query, tags=tags, k=k)
    _, qtags = idx.query_tokens(query, tags)
    out = [f"# Comparable books for: {query}", ""]
    out.append(f"Board filter: {_filter_label(market)}. {len(books)} ranked {book_type}s searched (title, blurb, tags and genre; TF-IDF). "
               f"Tags recognised in the query: {', '.join(qtags) or 'none'}.")
    if not comps:
        out.append("\nNo ranked book shares a word or tag with that. Try the genre or more tag words.")
        return "\n".join(out) + "\n"
    out += ["", table(["sim", "title", "genre", "age", "ch", "views", "views/day", "rating", "best rank", "shared tags"],
                      [(f"{c.sim:.2f}", c.book.title[:54], c.book.genre, _age(c.book), fmt_n(c.book.chapters),
                        fmt_n(c.book.views), fmt_n(c.book.vpd), f"{c.book.rating:.2f}" if c.book.rating else "-",
                        _best(c.book), " ".join(c.shared_tags[:4])) for c in comps])]
    s = summarize(comps)
    allv = tu.median([b.vpd for b in books])
    out += ["", f"The {s['n']} comps: median {fmt_n(s['median_vpd'])} views/day (all ranked {book_type}s: {fmt_n(allv)}), "
                f"median age {fmt_n(s['median_age'])} days, median {fmt_n(s['median_chapters'])} chapters"
                + (f", median rating {s['median_rating']:.2f}" if s["median_rating"] else "")
                + f"; {pct(s['season_share'])} are on a season board."]
    return "\n".join(out) + "\n"


def cmd_gaps(market, book_type: str = "novel", top: int = 15, min_books: int = 3, kind: str = "all") -> str:
    books = _books(market, book_type)
    kinds = ("tag", "pair", "genre") if kind == "all" else (kind,)
    gaps = find_gaps(books, market.tag_supply, min_books=min_books, kinds=kinds)
    pool = [b for b in books if b.vpd and b.tags]
    out = [f"# Under-served niches ({book_type}s)", ""]
    out.append(f"Board filter: {_filter_label(market)}.")
    out.append("")
    out.append(f"{len(pool)} ranked books with tags and view counts; supply = ranked books carrying the niche"
               + (" (single tags use the platform-wide supply file)" if market.tag_supply else " (ranked books only)")
               + ". `rpb` = readers per book (geometric-mean views/day) relative to the sample average, shrunk "
                 "toward 1 for small niches. `heat` = ln(season share / longer-board share).")
    out.append("")
    if not gaps:
        out.append("No niche clears the bar (needs >= 10 books with tags and views).")
        return "\n".join(out) + "\n"
    out.append(table(["niche", "kind", "books", "on season", "rpb", "median views/day", "heat", "score", "top books"],
                     [(g.name + (" (thin)" if g.thin else ""), g.kind, g.supply if g.supply != g.books else g.books,
                       g.season, f"{g.rpb:.2f}x", fmt_n(g.median_vpd), f"{g.heat:+.1f}", f"{g.score:.2f}",
                       "; ".join(t[:26] for t in g.examples[:2])) for g in gaps[:top]]))
    out.append("\n_(thin) = fewer than 5 books: a hint, not a finding._")
    return "\n".join(out) + "\n"


def cmd_benchmark(market, books_dir: Path, slug: str, book_type: str = "novel", day: int | None = None,
                  today: date | None = None, launch: date | None = None, overrides: dict | None = None) -> str:
    ub = bn.load_user_book(books_dir, slug)
    if launch:
        ub.launch = launch
    overrides = {k: v for k, v in (overrides or {}).items() if v is not None}
    out = [f"# Benchmark: {ub.title} ({slug})", ""]
    for n in ub.notes:
        out.append(f"> {n}")
    today = today or date.today()
    if day is None:
        if ub.launch is None:
            out.append("\nCannot tell the book's age: pass --launch YYYY-MM-DD or --day N.")
            return "\n".join(out) + "\n"
        day = max((today - ub.launch).days, 1)
    user = bn.user_at_day(ub, day)
    user.update({k: v for k, v in overrides.items() if k in ("views", "chapters", "collections", "rating")})
    if not ub.rows and not overrides:
        out.append("\nNothing to benchmark yet. Log reader numbers or pass --views/--chapters/--rating/--collections "
                   "with --day.")
        return "\n".join(out) + "\n"
    res = bn.benchmark(market.books, user, day, book_type)
    lo, hi = res["range"]
    out.append(f"Day {day} since launch" + (f" ({ub.launch})" if ub.launch else "") +
               f". Peers: {res['peers_n']} ranked {book_type}s aged {lo}-{hi} days (data of {market.date}).")
    if user.get("views") is not None and ub.rows:
        out.append(f"Your views are the sum over {user['logged_chapters']} of {user['chapters']} chapters with logged "
                   "numbers; chapters are logged about a week after release, so the newest are missing and the "
                   "total runs low.")
    out.append("")
    rows = []
    for m in res["metrics"]:
        fmt = (lambda v: "-" if v is None else f"{v:.2f}") if m.name == "rating" else fmt_n
        if m.name == "collections":
            f1 = lambda v: "-" if v is None else f"{v:.1f}/1k views"
            rows.append((m.name, fmt(m.user), f1(m.p25), f1(m.median), f1(m.p75),
                         "-" if m.pct is None else f"{m.pct * 100:.0f}%", m.verdict.upper() if m.verdict != "n/a" else "n/a"))
            continue
        rows.append((m.name, fmt(m.user), fmt(m.p25), fmt(m.median), fmt(m.p75),
                     "-" if m.pct is None else f"{m.pct * 100:.0f}%", m.verdict.upper() if m.verdict != "n/a" else "n/a"))
    out.append(table(["metric", "you", "peers p25", "peers median", "peers p75", "you beat", "verdict"], rows))
    out.append("")
    for m in res["metrics"]:
        if m.note:
            out.append(f"- {m.name}: {m.note}")
        elif m.verdict == "n/a" and m.user is None:
            out.append(f"- {m.name}: no number logged.")
        elif m.verdict == "n/a":
            out.append(f"- {m.name}: only {m.n_peers} peers with data; too few to judge.")
    v = next((m for m in res["metrics"] if m.name == "views"), None)
    if v and v.user is not None and v.median:
        out.append(f"- Day {day}: you {fmt_n(v.user)} views, ranked launches median {fmt_n(v.median)}"
                   f" ({v.user / v.median:.0%} of it).")
    out.append("\nahead = at or above the peer median; on-track = between the bottom quarter and the median; "
               "behind = below the bottom quarter. Ranked books are survivors, so 'on-track' is a good place to be.")
    return "\n".join(out) + "\n"


def cmd_brief(market, root: Path | None = None, book_type: str = "novel") -> str:
    return build_brief(market, root, book_type)
