"""Extras group of the Overarch app (package G): new novel wizard, focus timer and goal, year in review.

Actions:
  extras.new_book_defaults, extras.new_book_check, extras.new_book      (56: wizard over scaffold.new_book)
  extras.focus_state, extras.focus_save                                 (60: sessions, daily goal progress)
  extras.year_review, extras.year_export                                (61: facts for a year, HTML or PNG file)

`extras.new_book` creates a book folder only when it is called (the page calls it on the final click). It never
overwrites a folder, checks the folder name strictly and removes what it made if it fails half way. The command palette
and the reminder live in the page (`page/80-extras.js`); nothing here runs in the background.
"""
from __future__ import annotations

import datetime as dt
import html as _html
import re
import threading
from pathlib import Path

import yaml

from . import ACTIONS, _log, action, log_unless_gone, rm_tree, settings, store
from .. import scaffold
from ..book import Book, BookError

DOCS_GUIDE = "docs/writing-guide.md"
DEFAULT_WORDS = 1350
POVS = ["third person limited", "first person", "third person omniscient", "second person"]
TENSES = ["past", "present"]
WINDOWS_RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}
_CREATE = threading.Lock()
MAX_SESSIONS = 3000
OUT_DIR = "year-in-review"        # under appdata/


def _iso(d):
    return d.isoformat()


def _today():
    return dt.date.today()


# ---------------------------------------------------------------- 56 new novel wizard
def _guide_words(root: Path) -> int:
    """Chapter length the writing guide aims at ("aiming at about 1,350")."""
    try:
        text = (root / DOCS_GUIDE).read_text(encoding="utf-8")
    except OSError as exc:
        log_unless_gone("_guide_words", exc)
        return DEFAULT_WORDS
    m = re.search(r"aiming at about ([\d,]{3,6})", text)
    if m:
        v = int(m.group(1).replace(",", ""))
        if 300 <= v <= 5000:
            return v
    return DEFAULT_WORDS


def _books_dir() -> Path:
    return Path(store.PATHS["books"])


def _slug_problem(slug: str) -> str | None:
    if not isinstance(slug, str) or not slug:
        return "Give the folder a name."
    if not scaffold.ID_RE.fullmatch(slug):
        return "Use lowercase letters and numbers with single dashes, like my-novel."
    if not 3 <= len(slug) <= 60:
        return "The folder name needs 3 to 60 characters."
    if slug.split("-")[0] in WINDOWS_RESERVED or slug in WINDOWS_RESERVED:
        return "Windows does not allow that folder name. Pick another."
    d = _books_dir()
    if d.is_dir() and any(p.name.lower() == slug.lower() for p in d.iterdir()):
        return "A book with that folder name already exists."
    return None


def _suggest(title: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", str(title or "").lower()).strip("-")[:40].rstrip("-")
    return s if len(s) >= 3 else ""


def _clean_form(f: dict, root: Path) -> tuple[dict, list[str]]:
    probs: list[str] = []
    title = re.sub(r"\s+", " ", str(f.get("title") or "")).strip()
    if not title:
        probs.append("Give the novel a title.")
    elif len(title) > 120:
        probs.append("The title can be at most 120 characters.")
    genre = re.sub(r"\s+", " ", str(f.get("genre") or "")).strip()
    if len(genre) > 60:
        probs.append("The genre can be at most 60 characters.")
    pov = str(f.get("pov") or POVS[0])
    if pov not in POVS:
        probs.append("Point of view is one of: " + ", ".join(POVS) + ".")
    tense = str(f.get("tense") or TENSES[0])
    if tense not in TENSES:
        probs.append("Tense is past or present.")
    try:
        words = int(f.get("words_per_chapter") or _guide_words(root))
        if not 300 <= words <= 5000:
            probs.append("Chapter length is 300 to 5,000 words.")
    except (TypeError, ValueError):
        probs.append("Chapter length must be a number.")
        words = DEFAULT_WORDS
    slug = str(f.get("slug") or "")
    p = _slug_problem(slug)
    if p:
        probs.append(p)
    return {"title": title, "genre": genre, "pov": pov, "tense": tense, "words": words, "slug": slug}, probs


def _clean_idea(idea) -> dict | None:
    if not isinstance(idea, dict):
        return None
    tags = idea.get("tags") or []
    if isinstance(tags, str):
        tags = tags.split(",")
    clean = []
    for t in tags if isinstance(tags, list) else []:
        t = re.sub(r"\s+", " ", str(t)).strip()[:30]
        if t and t.lower() not in [c.lower() for c in clean]:
            clean.append(t)
    return {"title": re.sub(r"\s+", " ", str(idea.get("title") or "")).strip()[:120],
            "file": str(idea.get("file") or "")[:200], "text": str(idea.get("text") or "")[:6000], "tags": clean[:12]}


@action("extras.new_book_defaults")
def new_book_defaults(ctx, idea: dict | None = None) -> dict:
    """What the wizard form starts with. An idea ({title, file, text, tags}) prefills the title, folder name and tags."""
    idea = _clean_idea(idea)
    title = idea["title"] if idea else ""
    return {"title": title, "slug": _suggest(title), "genre": "", "pov": POVS[0], "tense": TENSES[0],
            "words_per_chapter": _guide_words(Path(ctx.root)), "povs": POVS, "tenses": TENSES,
            "tags": idea["tags"] if idea else [], "idea": idea,
            "guide": "Ordinary chapters run 1,200 to 1,500 words (docs/writing-guide.md)."}


@action("extras.new_book_check")
def new_book_check(ctx, slug: str = "", title: str = "", genre: str = "", pov: str = "", tense: str = "",
                   words_per_chapter=None) -> dict:
    """Validate the form without creating anything."""
    form, probs = _clean_form({"slug": slug, "title": title, "genre": genre, "pov": pov, "tense": tense,
                               "words_per_chapter": words_per_chapter}, Path(ctx.root))
    return {"ok": not probs, "problems": probs, "slug": form["slug"]}


def _set_line(text: str, key: str, value: str) -> str:
    """Replace `key: ...` keeping the trailing comment of the template line."""
    def rep(m):
        return f"{key}: {value}{m.group(2) or ''}"
    return re.sub(rf"^{key}:[ \t]*([^#\n]*?)([ \t]+#.*)?$", rep, text, count=1, flags=re.M)


def _tag_list(tags) -> list[str]:
    out = []
    for t in (tags if isinstance(tags, list) else str(tags).split(",") if tags else []):
        t = re.sub(r"\s+", " ", str(t)).strip()[:30]
        if t and t.lower() not in [c.lower() for c in out]:
            out.append(t)
    return out


def _fill(books: Path, form: dict, tag_list: list[str], idea: dict | None) -> Path:
    """The template files of a new book in `books`, filled in from the form (also used by bringin.py). Hold _CREATE."""
    path = scaffold.new_book(form["slug"], form["title"], form["genre"], books)
    by = path / "book.yaml"
    text = by.read_text(encoding="utf-8")
    text = _set_line(text, "pov", form["pov"])
    text = _set_line(text, "tense", form["tense"])
    text = _set_line(text, "words_per_chapter", str(form["words"]))
    if tag_list:
        text = text.replace("\npov:", "\ntags: " + yaml.safe_dump(tag_list, allow_unicode=True,
                                                                  default_flow_style=True).strip() + "\npov:", 1)
    by.write_text(text, encoding="utf-8")
    if idea and (idea["text"] or idea["title"]):
        note = [f"# Idea: {idea['title'] or form['title']}", ""]
        if idea["file"]:
            note += [f"From the idea file `{idea['file']}`.", ""]
        if idea["tags"]:
            note += ["Tags: " + ", ".join(idea["tags"]), ""]
        note += [idea["text"], ""]
        (path / "outline" / "idea.md").write_text("\n".join(note), encoding="utf-8")
    Book(path)                                # must load cleanly
    return path


@action("extras.new_book")
def new_book(ctx, slug: str, title: str, genre: str = "", pov: str = "", tense: str = "", words_per_chapter=None,
             tags=None, idea: dict | None = None) -> dict:
    """Create a new book folder from the templates (the final click of the wizard). Never touches an existing book."""
    idea = _clean_idea(idea)
    form, probs = _clean_form({"slug": slug, "title": title, "genre": genre, "pov": pov, "tense": tense,
                               "words_per_chapter": words_per_chapter}, Path(ctx.root))
    if probs:
        return {"error": " ".join(probs), "problems": probs}
    tag_list = _tag_list(tags if isinstance(tags, list) or tags else (idea or {}).get("tags"))
    books = _books_dir()
    books.mkdir(parents=True, exist_ok=True)
    with _CREATE:
        p = _slug_problem(form["slug"])           # again, now that nobody else can create it in between
        if p:
            return {"error": p, "problems": [p]}
        target = books / form["slug"]
        existed = target.exists()
        try:
            path = _fill(books, form, tag_list, idea)
        except Exception as exc:
            if not existed and target.is_dir():
                rm_tree(target)
            if isinstance(exc, BookError):
                return {"error": str(exc)}
            raise
    return {"ok": True, "path": str(path), "slug": form["slug"],
            "next": "Fill in style.md and outline/arcs.yaml, then add the cast.", "tags": tag_list}


# ---------------------------------------------------------------- 60 focus
def _age_days(at) -> int:
    try:
        return (_today() - dt.date.fromisoformat(str(at)[:10])).days
    except ValueError:
        return 9999


def _focus_file(book):
    return store.book_file(book, "focus")


def _stats_words(ctx, book: str) -> dict:
    fn = ACTIONS.get("stats.words")
    if fn is None:
        return {}
    try:
        r = fn(ctx, book=book)
        return r if isinstance(r, dict) else {}
    except Exception as exc:
        _log(f"_stats_words: {exc}")
        return {}


@action("extras.focus_state")
def focus_state(ctx, book: str) -> dict:
    """Daily word goal progress, streak and today's timer sessions for the open novel."""
    b = ctx.book(book)
    goal = int(settings.load().get("daily_goal") or 0)
    w = _stats_words(ctx, book)
    days = w.get("days") or []
    today = _iso(_today())
    row = next((d for d in days if d.get("date") == today), None)
    words_today = row["delta"] if row and row.get("delta") is not None and row["delta"] > 0 else 0
    note = None
    if not days:
        note = "Words today appear once the app has recorded the book on two different days."
    sessions = [s for s in (store.read(_focus_file(b), {}) or {}).get("sessions", []) if isinstance(s, dict)]
    tod = [s for s in sessions if str(s.get("at", ""))[:10] == today]
    wk = [s for s in sessions if _age_days(s.get("at")) < 7]
    return {"goal": goal, "words_today": int(words_today), "streak": (w.get("streak") or {}), "note": note,
            "pct": None if not goal else min(100, round(words_today / goal * 100)),
            "sessions_today": len(tod), "minutes_today": round(sum(int(s.get("seconds") or 0) for s in tod) / 60),
            "minutes_week": round(sum(int(s.get("seconds") or 0) for s in wk) / 60),
            "recent": sessions[-8:][::-1], "today": today}


@action("extras.focus_save")
def focus_save(ctx, book: str, seconds: int, note: str = "") -> dict:
    """Record a finished timer session (called by the page when the timer ends or is stopped)."""
    b = ctx.book(book)
    seconds = int(seconds)
    if not 30 <= seconds <= 12 * 3600:
        raise ValueError("a session is 30 seconds to 12 hours")
    rec = {"at": dt.datetime.now().replace(microsecond=0).isoformat(), "seconds": seconds, "note": str(note or "")[:120]}

    def upd(cur):
        cur = cur if isinstance(cur, dict) else {}
        s = [x for x in cur.get("sessions") or [] if isinstance(x, dict)]
        s.append(rec)
        cur["sessions"] = s[-MAX_SESSIONS:]
        return cur
    store.update(_focus_file(b), upd, {})
    return {"ok": True, "session": rec}


# ---------------------------------------------------------------- 61 year in review
def _chapter_dates(b) -> dict[int, dt.date]:
    out = {}
    for n, p in b.chapter_files().items():
        try:
            out[n] = dt.date.fromtimestamp(p.stat().st_mtime)
        except OSError as exc:
            log_unless_gone("_chapter_dates", exc)
    return out


def _wordlog_rows(ctx, book: str) -> list[dict]:
    return _stats_words(ctx, book).get("days") or []


def build_review(ctx, book: str, year: int) -> dict:
    b = ctx.book(book)
    story = ctx.story(book)
    dates = _chapter_dates(b)
    in_year = sorted(n for n, d in dates.items() if d.year == year)
    rows = [r for r in _wordlog_rows(ctx, book) if str(r["date"])[:4] == str(year)]
    years = sorted({d.year for d in dates.values()} | {int(str(r["date"])[:4]) for r in _wordlog_rows(ctx, book)})
    out = {"book": b.title, "year": year, "years": years, "facts": [], "empty": None,
           "estimate": "Chapter counts use the date each chapter file was last saved, so they are estimates."}
    infos = {n: (b.chapter_info(n) or {}).get("words", 0) for n in in_year}
    words_by_day: dict[str, int] = {}
    for n in in_year:
        words_by_day[_iso(dates[n])] = words_by_day.get(_iso(dates[n]), 0) + infos[n]
    rec_days = [r for r in rows if r.get("delta") is not None and r["delta"] > 0 and r.get("span") == 1]
    f = out["facts"]
    if not in_year and not rows:
        out["empty"] = f"Nothing in {year} for this novel yet. Chapters and recorded writing days from that year appear here."
        return out
    if in_year:
        tw = sum(infos.values())
        f.append({"key": "chapters", "label": "Chapters saved", "value": len(in_year), "text": f"{len(in_year):,}", "estimate": True})
        f.append({"key": "words", "label": "Words in those chapters", "value": tw, "text": f"{tw:,}", "estimate": True})
        f.append({"key": "avg", "label": "Average chapter", "value": round(tw / len(in_year)),
                  "text": f"{round(tw / len(in_year)):,} words", "estimate": True})
        n_long = max(in_year, key=lambda n: infos[n])
        f.append({"key": "longest_chapter", "label": "Longest chapter", "value": infos[n_long],
                  "text": f"Chapter {n_long}, {infos[n_long]:,} words", "ch": n_long, "estimate": True})
    if rec_days:
        best = max(rec_days, key=lambda r: r["delta"])
        f.append({"key": "best_day", "label": "Best writing day", "value": best["delta"],
                  "text": f"{best['date']}, {best['delta']:,} words"})
        f.append({"key": "active_days", "label": "Days the app saw you write", "value": len(rec_days), "text": str(len(rec_days))})
        f.append({"key": "recorded_words", "label": "Words recorded day by day", "value": sum(r["delta"] for r in rec_days),
                  "text": f"{sum(r['delta'] for r in rec_days):,}"})
        ds = sorted(_iso_date(r["date"]) for r in rec_days)
        run = best_run = 1
        for a, c in zip(ds, ds[1:]):
            run = run + 1 if (c - a).days == 1 else 1
            best_run = max(best_run, run)
        f.append({"key": "streak", "label": "Longest streak", "value": best_run, "text": f"{best_run} day" + ("s" if best_run != 1 else "")})
    elif words_by_day:
        d, w = max(words_by_day.items(), key=lambda kv: kv[1])
        f.append({"key": "best_day", "label": "Busiest day by file date", "value": w, "text": f"{d}, {w:,} words", "estimate": True})
    # characters and threads, limited to chapters of that year
    ys = set(in_year)
    if ys and story.entities:
        count = {}
        for e in story.entities.values():
            if e.get("type") != "character":
                continue
            c = sum(1 for n in e.get("appearances", []) if n in ys)
            if c:
                count[e["id"]] = c
        if count:
            top = max(count, key=lambda k: (count[k], k))
            f.append({"key": "character", "label": "Most seen character", "value": count[top],
                      "text": f"{story.entities[top]['name']}, in {count[top]} of {len(ys)} chapters", "estimate": True})
    if story.threads:
        end = story.upto
        best_t, span = None, -1
        for t in story.threads.values():
            last = t["closed"]["ch"] if t.get("closed") else end
            s = last - t["planted"]
            if s > span:
                best_t, span = t, s
        if best_t is not None and span >= 0:
            state = "still open" if not best_t.get("closed") else f"closed in chapter {best_t['closed']['ch']}"
            f.append({"key": "thread", "label": "Longest-open thread", "value": span,
                      "text": f"{best_t['title']}: opened in chapter {best_t['planted']}, {state} ({span} chapters)",
                      "ch": best_t["planted"]})
        opened = sum(1 for t in story.threads.values() if t["planted"] in ys)
        closed = sum(1 for t in story.threads.values() if t.get("closed") and t["closed"]["ch"] in ys)
        if ys:
            f.append({"key": "threads", "label": "Threads opened and closed", "value": opened,
                      "text": f"{opened} opened, {closed} closed", "estimate": True})
    return out


def _iso_date(s):
    return dt.date.fromisoformat(str(s)[:10])


@action("extras.year_review")
def year_review(ctx, book: str, year: int | None = None) -> dict:
    year = int(year) if year else _today().year
    if not 1990 <= year <= 2200:
        raise ValueError("pick a year between 1990 and 2200")
    return build_review(ctx, book, year)


def _page_html(rev: dict) -> str:
    e = _html.escape
    rows = "".join(f'<div class="f"><span>{e(x["label"])}</span><b>{e(x["text"])}</b></div>' for x in rev["facts"])
    note = f'<p class="n">{e(rev["estimate"])}</p>' if any(x.get("estimate") for x in rev["facts"]) else ""
    return ("<!doctype html><html><head><meta charset=\"utf-8\"><title>" + e(rev["book"]) + " in " + str(rev["year"]) +
            "</title><style>body{margin:0;background:#101014;color:#f2f2f5;font:16px/1.5 system-ui,Segoe UI,sans-serif;"
            "display:flex;justify-content:center;padding:48px 16px}main{width:min(640px,100%)}h1{font-size:34px;margin:0 0 4px}"
            "h2{font-weight:400;color:#9a9aa8;margin:0 0 28px}.f{display:flex;justify-content:space-between;gap:20px;"
            "padding:14px 0;border-top:1px solid #2a2a33}.f span{color:#9a9aa8}.f b{font-weight:600;text-align:right}"
            ".n{color:#7c7c8a;font-size:13px;margin-top:24px}</style></head><body><main><h1>" + e(rev["book"]) +
            "</h1><h2>" + str(rev["year"]) + " in review</h2>" + rows + note + "</main></body></html>")


def _png(rev: dict) -> bytes:
    import io
    from PIL import Image, ImageDraw, ImageFont

    def font(size, bold=False):
        for name in (("segoeuib.ttf" if bold else "segoeui.ttf"), ("arialbd.ttf" if bold else "arial.ttf"), "DejaVuSans.ttf"):
            try:
                return ImageFont.truetype(name, size)
            except OSError:
                continue
        try:
            return ImageFont.load_default(size)
        except TypeError:
            return ImageFont.load_default()
    facts = rev["facts"][:10]
    W, H = 1080, 260 + 96 * len(facts) + 80
    im = Image.new("RGB", (W, H), (16, 16, 20))
    d = ImageDraw.Draw(im)
    d.text((64, 56), rev["book"][:40], font=font(52, True), fill=(242, 242, 245))
    d.text((64, 124), f"{rev['year']} in review", font=font(32), fill=(154, 154, 168))
    y = 220
    for x in facts:
        d.line((64, y, W - 64, y), fill=(42, 42, 51), width=2)
        d.text((64, y + 24), x["label"][:30], font=font(26), fill=(154, 154, 168))
        t = x["text"][:46]
        d.text((W - 64, y + 24), t, font=font(28, True), fill=(242, 242, 245), anchor="ra")
        y += 96
    if any(x.get("estimate") for x in facts):
        d.text((64, y + 24), "Chapter counts use file dates, so they are estimates.", font=font(20), fill=(124, 124, 138))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


@action("extras.year_export")
def year_export(ctx, book: str, year: int, format: str = "html") -> dict:
    """Save the review as a local file in appdata/year-in-review/ (html or png)."""
    if format not in ("html", "png"):
        raise ValueError("format is html or png")
    rev = year_review(ctx, book, year)
    if rev.get("empty"):
        return {"error": rev["empty"]}
    b = ctx.book(book)
    name = f"{Path(b.path).name}-{int(year)}.{format}"
    p = store.check(Path(store.PATHS["appdata"]) / OUT_DIR / name)
    p.parent.mkdir(parents=True, exist_ok=True)
    data = _page_html(rev).encode("utf-8") if format == "html" else _png(rev)
    store._atomic(p, data)
    return {"ok": True, "path": str(p), "name": name, "bytes": len(data)}
