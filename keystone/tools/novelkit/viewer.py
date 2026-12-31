"""A self-contained HTML story bible with an 'as of chapter' slider."""
from __future__ import annotations

import datetime as dt
import csv
import html
import json
import math
import re
from collections import Counter
from pathlib import Path

from . import metrics as reader_metrics
from .book import Book, BookError, _log
from .graph import graph_data
from .lint import lint
from .metrics import shape
from .model import Story, is_sheet

CLOSED = {"paid", "abandoned", "subverted"}
SPARK_POINTS = 48


PLAN_KEYS = ("pov", "cast", "goal", "beats", "clash", "dread", "turn", "rejected", "rests_on", "loss", "payoff_type",
             "hook_type", "seeded_details", "props", "threads", "words", "notes")


def _plan_clean(v):
    """A plan value that is safe to send to the page: text, numbers, lists and mappings only."""
    if isinstance(v, dict):
        return {str(k): _plan_clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_plan_clean(x) for x in v]
    return v if isinstance(v, (int, float, bool)) or v is None else str(v)


def written_dates(book: Book, n: int, meta: dict) -> dict:
    """When the chapter file was made ("written") and last changed ("edited"), as local ISO minutes. A `written:` date
    in the chapter's frontmatter wins, for chapters that were copied in later."""
    p = book.chapter_files().get(n)
    if p is None:
        return {}
    try:
        st = book.cache.stat(p)
    except OSError as exc:
        _log(f"written_dates, {p.name}: {exc}")
        return {}
    iso = lambda t: dt.datetime.fromtimestamp(t).isoformat(timespec="minutes")  # noqa: E731
    # st_ctime is the creation time on Windows; a copied file can have an older change time than its creation
    made = min(getattr(st, "st_birthtime", st.st_ctime), st.st_mtime)
    own = re.match(r"\d{4}-\d\d-\d\d", str(meta.get("written") or ""))
    return {"written": own.group(0) if own else iso(made), "edited": iso(st.st_mtime)}


def plan_data(book: Book, written: set[int]) -> dict:
    """Plan and outline info for the Chapters tab: `plans` (chapter number as text -> the plan's known fields),
    `planned` (chapters with a plan and no prose yet, with their arc and volume), `chapter_arc` (written chapters
    and planned ones -> {arc, volume}) and `volumes`. Text only; never prose."""
    plans = {}
    for n, p in book.plan().items():
        plans[str(n)] = {k: _plan_clean(p[k]) for k in PLAN_KEYS if p.get(k) not in (None, "", [], {})}
    where = {}
    for n in sorted(written | set(book.plan())):
        a, v = book.arc_for(n), book.volume_for(n)
        if a or v:
            where[str(n)] = {"arc": a["id"] if a else None, "volume": v["n"] if v else (a.get("volume") if a else None)}
    return {"plans": plans, "planned": sorted(n for n in book.plan() if n not in written),
            "chapter_arc": where, "volumes": [_plan_clean(v) for v in book.outline()["volumes"]]}


def bible_data(book: Book, story: Story | None = None, issues: list | None = None) -> dict:
    """Everything the story bible shows. `story`/`issues` may be passed in when already built for this `book`."""
    if story is None:
        story = Story(book)
    if issues is None:
        issues = lint(book, story)
    chapters = []
    for n in sorted(set(story.chapters) | set(book.chapter_numbers())):
        ch = story.chapters.get(n, {})
        info = book.chapter_info(n) or {"words": 0, "meta": {}}
        chapters.append({"n": n, "title": ch.get("title") or info["meta"].get("title", ""),
                         "summary": ch.get("summary", ""), "day": ch.get("day"), "date": ch.get("date"), "flashback": bool(ch.get("flashback")),
                         "location": ch.get("location"), "pov": ch.get("pov"), "words": info["words"],
                         "ingested": n in story.chapters, "present": ch.get("present", [])}
                        | written_dates(book, n, info["meta"])
                        | {k: v for k, v in zip(("hook", "payoff"), shape(book, n).values())})
    entities = []
    for e in story.entities.values():
        rels = []
        for other, entries in e["relationships"].items():
            for r in entries:
                rels.append({"other": other, "ch": r["ch"], "value": r["value"], "note": r["note"]})
        entities.append({k: e[k] for k in ("id", "name", "type", "aliases", "tags", "initial", "history", "facts",
                                            "appearances", "mentions", "pov", "first", "last", "body")}
                        | {"rels": rels, "sheet": is_sheet(e["body"])})
    return {
        "title": book.title, "upto": story.upto, "config": {k: book.config.get(k) for k in
                                                             ("genre", "pov", "tense", "stale_thread_after", "due_soon_window")},
        "chapters": chapters, "entities": entities, "threads": list(story.threads.values()),
        "secrets": list(story.secrets.values()), "timeline": story.timeline, "quotes": story.quotes,
        "arcs": book.outline()["arcs"], "outline": plan_data(book, {c["n"] for c in chapters}), "issues": [i.as_dict() for i in issues],
        "graph": graph_data(book, story, [c["n"] for c in chapters]),
    }


def _spark(words: list[int], k: int = SPARK_POINTS) -> list[int]:
    """Words per chapter squeezed into at most k points (bucket averages)."""
    if len(words) <= k:
        return list(words)
    step = len(words) / k
    return [round(sum(b) / len(b)) for b in (words[int(i * step):int((i + 1) * step)] or [0] for i in range(k))]


def _num(v) -> float | None:
    try:
        x = float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None  # "nan"/"inf" cells count as empty


def _reader(book: Book) -> dict | None:
    """Totals from metrics/chapters.csv (novel.py metrics), if the book has it. An unreadable file counts as absent,
    so one bad CSV can't mark the whole novel broken in All novels."""
    try:
        rows = reader_metrics.load(book)
    except (OSError, BookError, csv.Error, UnicodeError, ValueError) as exc:
        _log(f"_reader: {exc}")
        return None
    if not rows:
        return None
    out: dict = {"chapters": len(rows)}
    for col in ("views", "comments", "likes", "follows", "favorites"):
        vals = [x for x in (_num(r.get(col)) for r in rows.values()) if x is not None]
        if vals:
            out[col] = int(sum(vals))
    ratings = [x for x in (_num(r.get("rating")) for r in rows.values()) if x is not None]
    if ratings:
        out["rating"] = round(sum(ratings) / len(ratings), 2)
    views = [(n, _num(r.get("views"))) for n, r in sorted(rows.items()) if _num(r.get("views"))]
    if len(views) >= 2 and views[0][1]:
        out["retention"] = round(views[-1][1] / views[0][1], 3)  # last logged chapter vs first
    return out


def book_stats(book: Book, story: Story | None = None, issues: list | None = None) -> dict:
    """One novel's totals for the All novels view."""
    if story is None:
        story = Story(book)
    if issues is None:
        issues = lint(book, story)
    nums = sorted(set(book.chapter_numbers()) | set(story.chapters))
    words = []
    for n in nums:
        info = book.chapter_info(n)
        words.append(info["words"] if info else 0)
    latest = nums[-1] if nums else None
    l_info = (book.chapter_info(latest) or {"meta": {}}) if latest else {"meta": {}}
    st = Counter()
    for t in story.threads.values():
        s = story.thread_state(t)
        st["closed" if s in CLOSED else s] += 1
    days = Counter()
    for n, p in book.chapter_files().items():
        try:
            days[dt.date.fromtimestamp(book.cache.stat(p).st_mtime).isoformat()] += 1
        except OSError as exc:
            _log(f"book_stats, {p.name}: {exc}")
    over_time, run = [], 0
    for d in sorted(days):
        run += days[d]
        over_time.append([d, run])
    today = dt.date.today()
    pace = {k: sum(c for d, c in days.items() if (today - dt.date.fromisoformat(d)).days < k) for k in (7, 30)}
    types = Counter(e["type"] for e in story.entities.values())
    out = {"path": str(book.path), "slug": book.slug, "title": book.title, "genre": book.config.get("genre") or "",
           "chapters": len(book.chapter_numbers()), "ingested": len(story.chapters), "words": sum(words),
           "latest": {"n": latest, "title": (story.chapters.get(latest, {}).get("title")
                                             or l_info["meta"].get("title", "")) if latest else ""},
           "entities": len(story.entities), "characters": types.get("character", 0),
           "threads": {k: st.get(k, 0) for k in ("open", "due", "stale", "overdue", "closed")},
           "secrets": len(story.secrets),
           "errors": sum(i.level == "error" for i in issues), "warnings": sum(i.level == "warn" for i in issues),
           "spark": _spark(words), "over_time": over_time, "pace": {"7": pace[7], "30": pace[30]},
           "reader": _reader(book)}
    book.save()
    return out


def library_data(paths: list, stats=None) -> dict:
    """Totals per novel and across all of them. A book that fails to load becomes an error entry.
    `stats(path)` replaces `book_stats(Book(path))` (the app passes its memoised version)."""
    books = []
    for p in paths:
        try:
            books.append(stats(p) if stats else book_stats(Book(p)))
        except Exception as exc:  # a broken book must not take the whole view down
            from .features import user_message
            books.append({"path": str(p), "slug": Path(p).name, "title": Path(p).name, "error": user_message(exc)})
    ok = [b for b in books if "error" not in b]
    tot = {"books": len(books), "broken": len(books) - len(ok)}
    for k in ("chapters", "ingested", "words", "entities", "characters", "secrets", "errors", "warnings"):
        tot[k] = sum(b[k] for b in ok)
    tot["threads"] = {k: sum(b["threads"][k] for b in ok) for k in ("open", "due", "stale", "overdue", "closed")}
    tot["pace"] = {k: sum(b["pace"][k] for b in ok) for k in ("7", "30")}
    views = [b["reader"]["views"] for b in ok if b.get("reader") and "views" in b["reader"]]
    tot["views"] = sum(views) if views else None
    return {"books": books, "totals": tot}


PAGE_DIR = Path(__file__).with_name("page")


def page_modules(extra: list[dict] | None = None) -> tuple[list[dict], str]:
    """The app's feature modules: page/*.js as [{name, src}] and page/*.css joined, both sorted by file name.
    `extra` adds modules (the self-test uses it to check that a broken module is skipped)."""
    js, css = [], []
    if PAGE_DIR.is_dir():
        for f in sorted(PAGE_DIR.iterdir(), key=lambda f: f.name):
            if f.suffix == ".js" and f.is_file():
                js.append({"name": f.name, "src": f.read_text(encoding="utf-8")})
            elif f.suffix == ".css" and f.is_file():
                css.append(f"/* {f.name} */\n" + f.read_text(encoding="utf-8").replace("</", "<\\/"))
    return js + list(extra or []), "\n".join(css)


def render_page(title: str, data: dict | None, app: bool = False, extra_modules: list[dict] | None = None) -> str:
    """The viewer page. `data` is embedded (static bible.html); with app=True it is None and the page asks the
    desktop app (`pywebview.api`) for books and data instead, and the feature modules in page/ are inlined
    (JS as strings the page runs one by one, so a broken module is skipped; CSS in a second style block).
    The static page gets no modules."""
    # every "<" as \u003c: no "</script>" or "<!--" in the book's text can end or change the page's script
    blob = json.dumps(data, ensure_ascii=False, default=str).replace("<", "\\u003c")
    mods, css = page_modules(extra_modules) if app else ([], "")
    mods_blob = json.dumps(mods, ensure_ascii=False).replace("<", "\\u003c")
    subs = {"__TITLE__": html.escape(title), "__APP__": "true" if app else "false", "__DATA__": blob,
            "__MODCSS__": f'<style id="oa-mods">\n{css}\n</style>' if app else "", "__MODS__": mods_blob}
    # one pass, so a placeholder-like string inside the data or a module is never substituted
    return re.sub("__(TITLE|APP|DATA|MODCSS|MODS)__", lambda m: subs[m.group(0)], TEMPLATE)


def build_view(book: Book) -> str:
    page = render_page(book.title, bible_data(book))
    path = book.path / "bible.html"
    path.write_text(page, encoding="utf-8")
    return book.rel(path)


# The page (CSS + JS, no external files, works offline). Placeholders: __TITLE__, __APP__, __DATA__, __MODCSS__, __MODS__.
TEMPLATE = Path(__file__).with_name("bible_page.html").read_text(encoding="utf-8")
