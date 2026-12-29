"""Command line: python novel.py <command> ...  (run `python novel.py -h`)."""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

from . import audit as audit_mod
from . import metrics as metrics_mod
from . import reader as reader_mod
from . import scaffold
from .book import BOOKS_DIR, TYPE_DIRS, Book, BookError, list_books, read_text, resolve_book
from .brief import (_bond_line, _history_line, _thread_line, build_brief, checkpack, entity_block, ingest_prep, rollup_list,
                    rollup_prep, tokens)
from .lint import lint, name_matches, prep_key
from .model import READER, Story, fmt_value


def _out(text=""):
    print(text)


def _err(text: str):
    print(text, file=sys.stderr)


def _chapter_range(spec: str | None):
    if not spec:
        return None
    m = re.fullmatch(r"(\d+)?-(\d+)?|(\d+)", spec.strip())
    if not m:
        raise BookError(f"bad chapter range {spec!r}; use 12, 10-40, -40 or 900-")
    if m.group(3):
        n = int(m.group(3))
        return n, n
    return int(m.group(1) or 0), int(m.group(2) or 10 ** 9)


def _entity(story: Story, query: str) -> dict:
    ids = story.find(query)
    if not ids:
        raise BookError(f"no entity matches {query!r} (try `novel.py who` or `novel.py search`)")
    if len(ids) > 1:
        raise BookError(f"{query!r} matches several: {', '.join(ids)}. Use the id.")
    return story.entities[ids[0]]


# ---- commands -----------------------------------------------------------------
def cmd_new_book(a):
    path = scaffold.new_book(a.slug, a.title, a.genre)
    _out(f"Created {path}. Next: fill in style.md and outline/arcs.yaml, then `novel.py new-entity` for the cast.")
    if len(list_books()) > 1:
        (BOOKS_DIR / ".current").write_text(a.slug, encoding="utf-8")
        _out(f"Set {a.slug} as the current book.")


def cmd_use(a):
    if not (BOOKS_DIR / a.slug / "book.yaml").is_file():
        raise BookError(f"no book {a.slug!r} in books/")
    (BOOKS_DIR / ".current").write_text(a.slug, encoding="utf-8")
    _out(f"Current book: {a.slug}")


def cmd_new_entity(a, book: Book):
    story = Story(book)
    for kind, eid, nm in name_matches(story, a.name):
        _out(f"note: '{a.name}' {kind} {nm} (`{eid}`)")
    path = scaffold.new_entity(book, a.type, a.id, a.name, a.aliases or [], a.tags or [])
    _out(f"Created {book.rel(path)}")


def cmd_status(a, book: Book):
    story = Story(book)
    chapters = book.chapter_numbers()
    words = sum((book.chapter_info(n) or {"words": 0})["words"] for n in chapters)
    last = chapters[-1] if chapters else 0
    _out(f"{book.title}  [{book.slug}]")
    _out(f"Chapters written: {len(chapters)} (last ch {last}), {words:,} words. Ingested through ch {story.last_ingested}.")
    not_ing = [n for n in chapters if n not in book.facts()]
    if not_ing:
        _out(f"Not ingested yet: {', '.join(map(str, not_ing[:20]))}{' …' if len(not_ing) > 20 else ''}")
    by_type: dict[str, int] = {}
    for e in story.entities.values():
        by_type[e["type"]] = by_type.get(e["type"], 0) + 1
    _out("Entities: " + (", ".join(f"{v} {k}" for k, v in sorted(by_type.items())) or "none"))
    states: dict[str, int] = {}
    for t in story.open_threads():
        s = story.thread_state(t)
        states[s] = states.get(s, 0) + 1
    _out(f"Open threads: {len(story.open_threads())}" + (f" ({', '.join(f'{v} {k}' for k, v in states.items())})"
                                                         if states else ""))
    _out(f"Secrets: {len(story.secrets)}, timeline events: {len(story.timeline)}, quotes on record: {len(story.quotes)}")
    nxt = last + 1
    arc = book.arc_for(nxt)
    _out(f"Next chapter: {nxt}" + (f", arc '{arc['id']}'" if arc else ", no arc covers it")
         + (", has a plan" if nxt in book.plan() else ", no plan in outline/plan.yaml"))
    due = rollup_list(book)
    if due:
        _out("Rollups due: " + ", ".join(f"{k} {key}" for k, key, _ in due))
    style_p = book.path / "style.md"
    ex_dir = book.path / "style" / "exemplars"
    exemplars = [q for q in ex_dir.glob("*.md") if q.name.lower() != "readme.md"] if ex_dir.is_dir() else []
    style_note = "missing" if not style_p.is_file() else (
        "still has (fill in ...) placeholders" if "(fill in" in read_text(style_p) else "filled in")
    _out(f"Style: style.md {style_note}; {len(exemplars)} voice examples in style/exemplars/"
         + ("" if len(exemplars) >= 3 else " (add 3-5)")
         + ("; audit calibrated on human prose" if (book.path / "style" / "audit-baseline.yaml").is_file() else ""))
    read, bad_diaries = reader_mod.diaries(book)
    if chapters:
        _out("Cold reader: " + (f"read through ch {max(read)}" if read else "no reading diary yet")
             + ("" if read and max(read) >= last else f" (`novel.py readpack {last}`, then the cold-reader agent)")
             + (f"; {len(bad_diaries)} diaries unreadable (`novel.py lint`)" if bad_diaries else ""))
    try:
        mrows = metrics_mod.load(book)
    except BookError as exc:  # a damaged table must not hide the lint line below
        mrows = {}
        _out(f"Metrics: {exc}")
    if mrows:
        with_views = sum(1 for r in mrows.values() if str(r.get("views", "")).strip())
        _out(f"Metrics: {len(mrows)} chapters logged, {with_views} with reader numbers (`novel.py metrics`)")
    issues = lint(book, story)
    counts = {lv: sum(1 for i in issues if i.level == lv) for lv in ("error", "warn", "info")}
    _out(f"Lint: {counts['error']} errors, {counts['warn']} warnings, {counts['info']} notes"
         + ("  (run `novel.py lint`)" if issues else ""))


def cmd_brief(a, book: Book):
    n = a.chapter or (max(book.chapter_numbers(), default=0) + 1)
    path, text = build_brief(book, n)
    _out(f"Brief for ch {n}: {path} (~{tokens(text):,} tokens)")
    if a.print:
        _out(text)


def cmd_ingest_prep(a, book: Book):
    path, text = ingest_prep(book, a.chapter)
    _out(f"Ingest prep for ch {a.chapter}: {path} (~{tokens(text):,} tokens)")
    if a.print:
        _out(text)


def cmd_checkpack(a, book: Book):
    path, text = checkpack(book, a.chapter)
    _out(f"Continuity pack for ch {a.chapter}: {path} (~{tokens(text):,} tokens)")
    if a.print:
        _out(text)


def cmd_lint(a, book: Book):
    issues = lint(book)
    if a.chapter is not None:
        issues = [i for i in issues if i.ch == a.chapter or (i.ch is None and i.level == "error")]
    levels = {"error": ["error"], "warn": ["error", "warn"], "info": ["error", "warn", "info"]}[a.level]
    shown = [i for i in issues if i.level in levels]
    for i in shown:
        _out(i.line())
    errors = sum(1 for i in issues if i.level == "error")
    warns = sum(1 for i in issues if i.level == "warn")
    _out(f"\n{errors} errors, {warns} warnings, {len(issues) - errors - warns} notes"
         + ("" if a.level == "info" else " (notes hidden; --level info shows them)"))
    return 1 if errors else 0


def cmd_state(a, book: Book):
    story = Story(book, upto=a.at)
    e = _entity(story, a.entity)
    _out(entity_block(story, e, history=10_000, facts=10_000, card_chars=0 if a.short else None))
    if e["appearances"]:
        _out("Appearances: " + ", ".join(map(str, e["appearances"])))
    if e["mentions"]:
        _out("Mentioned in: " + ", ".join(map(str, e["mentions"])))
    rel_hist = [r for entries in e["relationships"].values() for r in entries]
    if len(rel_hist) > len(e["relationships"]):
        _out("Relationship history:")
        for r in sorted(rel_hist, key=lambda r: r["ch"]):
            _out(f"- ch {r['ch']} {r['a']} / {r['b']}: {r['value']}{' (' + r['note'] + ')' if r['note'] else ''}")
    bonds = [b for b in story.bonds if e["id"] in (b["a"], b["b"])]
    if bonds:
        _out("Shared moments:")
        for b in bonds:
            _out(_bond_line(story, b))
    threads = [t for t in story.threads.values() if e["id"] in t["about"]]
    if threads:
        _out("Threads about them:")
        for t in threads:
            _out(_thread_line(story, t, story.upto))


def cmd_who(a, book: Book):
    story = Story(book, upto=a.at)
    rows = []
    for e in story.entities.values():
        if a.type and e["type"] != a.type:
            continue
        status = str(e["fields"].get("status", "")).lower()
        if a.status and status != a.status.lower():
            continue
        if a.tag and a.tag not in e["tags"]:
            continue
        if a.at is not None and e["first"] is not None and e["first"] > a.at:
            continue
        rows.append(e)
    rows.sort(key=lambda e: (e["type"], -len(e["appearances"]), e["name"]))
    for e in rows:
        loc = e["fields"].get("location")
        _out(f"{e['id']:<24} {e['name']:<24} {e['type']:<10} {str(e['fields'].get('status', '-')):<9} "
             f"{('@' + str(loc)) if loc else '':<20} apps {len(e['appearances']):>4}  last ch {e['last'] or '-'}")
    _out(f"\n{len(rows)} entities as of ch {story.upto}")


def cmd_threads(a, book: Book):
    story = Story(book, upto=a.at)
    ts = list(story.threads.values()) if a.all else story.open_threads()
    if a.state:
        ts = [t for t in ts if story.thread_state(t) == a.state]
    ts.sort(key=lambda t: t["planted"])
    for t in ts:
        _out(_thread_line(story, t, story.upto))
        if a.verbose:
            for x in t["touches"]:
                _out(f"    ch {x['ch']}: {x['note']}")
            if t["closed"]:
                _out(f"    closed ch {t['closed']['ch']} ({t['closed']['outcome']}): {t['closed']['note']}")
    _out(f"\n{len(ts)} threads as of ch {story.upto}")


def cmd_secrets(a, book: Book):
    story = Story(book, upto=a.at)
    if a.who and a.who.strip().lower() == READER:
        for state in ("knows", "suspects", "hidden", None):
            hits = [s for s in story.secrets.values() if s["reader"] == state]
            if hits:
                _out({"knows": "The reader knows:", "suspects": "The reader suspects:",
                      "hidden": "Hidden from the reader:", None: "Not recorded for the reader:"}[state])
                for s in hits:
                    since = f" (ch {s['reader_log'][-1]['ch']})" if s["reader_log"] else ""
                    _out(f"- `{s['id']}`{since}: {s['text']}{story.reader_note(s)}")
        return
    if a.who:
        e = _entity(story, a.who)
        known = {s["id"] for s, _ in story.knows(e["id"])}
        _out(f"{e['name']} knows:")
        for s, when in story.knows(e["id"]):
            _out(f"- `{s['id']}` ({when if isinstance(when, str) else 'ch ' + str(when)}): {s['text']}")
        _out(f"{e['name']} does NOT know:")
        for s in story.secrets.values():
            if s["id"] not in known:
                _out(f"- `{s['id']}`: {s['text']}")
        return
    for s in story.secrets.values():
        pub = f" PUBLIC since ch {s['public']}" if s["public"] else ""
        _out(f"`{s['id']}` (ch {s['created']}){pub}: {s['text']}")
        _out("   known by: " + (", ".join(f"{w} (ch {c})" for w, c in s["known_by"].items()) or "-")
             + f"; reader: {s['reader'] or 'not recorded'}{story.reader_note(s)}")


def cmd_readpack(a, book: Book):
    for _, msg in reader_mod.diaries(book)[1]:
        _out(f"⚠ unreadable diary, left out of the pack: {msg}")
    had = a.chapter in reader_mod.diaries(book)[0]
    path, text = reader_mod.build_readpack(book, a.chapter)
    if had:
        _out(f"The old diary for ch {a.chapter} moved to briefs/reader-{a.chapter:04d}-old.yaml")
    _out(f"Reading pack for ch {a.chapter}: {path} (~{tokens(text):,} tokens)")


def cmd_reader(a, book: Book):
    _out(reader_mod.report(book, a.chapter))


def cmd_timeline(a, book: Book):
    story = Story(book)
    rng = _chapter_range(a.chapters)
    for ev in story.timeline:
        if rng and not (rng[0] <= ev["ch"] <= rng[1]):
            continue
        day = f"day {fmt_value(ev['day'])}" if ev["day"] is not None else "day ?"
        _out(f"ch {ev['ch']:>5}  {day:<10} {str(ev['where'] or ''):<18} {ev['event']}"
             + (f"  [{', '.join(ev['who'])}]" if ev["who"] else ""))
    if a.days:
        _out("\nChapter days:")
        for n, ch in story.chapters.items():
            if rng and not (rng[0] <= n <= rng[1]):
                continue
            _out(f"ch {n:>5}  day {fmt_value(ch['day']) if ch['day'] is not None else '?':<8} "
                 f"{ch['date'] or ''}{' (flashback)' if ch['flashback'] else ''}")


def cmd_search(a, book: Book):
    flags = re.I if not a.case else 0
    try:
        rx = re.compile(a.pattern if a.regex else re.escape(a.pattern), flags)
    except re.error as exc:
        raise BookError(f"bad regex: {exc}") from None
    rng = _chapter_range(a.chapters)
    hits = 0
    width = a.context

    def show(label, text):
        nonlocal hits
        for m in rx.finditer(text):
            if hits >= a.limit:
                return False
            s, e = max(0, m.start() - width), min(len(text), m.end() + width)
            snippet = text[s:e].replace("\n", " ")
            _out(f"{label}: …{snippet}…")
            hits += 1
        return True

    where = a.where
    if where in ("chapters", "all"):
        for n in book.chapter_numbers():
            if rng and not (rng[0] <= n <= rng[1]):
                continue
            if not show(f"ch {n}", book.chapter_body(n)):
                break
    if where in ("facts", "all") and hits < a.limit:
        for n, p in sorted((n, book.facts_path(n)) for n in book.facts()):
            if rng and not (rng[0] <= n <= rng[1]):
                continue
            if p.exists() and not show(f"facts {n}", read_text(p)):
                break
    if where in ("canon", "all") and hits < a.limit:
        for p in sorted(book.canon_dir.rglob("*.md")):
            if not show(book.rel(p), read_text(p)):
                break
    _out(f"\n{hits} hits" + (" (limit reached; use --limit)" if hits >= a.limit else ""))


def cmd_names(a, book: Book):
    story = Story(book)
    if a.candidate:
        hits = name_matches(story, a.candidate)
        if not hits:
            _out(f"'{a.candidate}' is free: nothing similar in canon.")
        for kind, eid, nm in hits:
            _out(f"{kind:<14} {nm}  (`{eid}`)")
        return 1 if any(k == "same" for k, _, _ in hits) else 0
    for e in sorted(story.entities.values(), key=lambda e: e["name"].lower()):
        alias = f"  aka {', '.join(e['aliases'])}" if e["aliases"] else ""
        _out(f"{e['name']}  (`{e['id']}`, {e['type']}){alias}")


def cmd_rollup(a, book: Book):
    if a.prep:
        path, text = rollup_prep(book, a.prep)
        _out(f"Rollup prep: {path} (~{tokens(text):,} tokens)")
        return
    due = rollup_list(book)
    if not due:
        _out("No rollups due.")
    for kind, key, rng in due:
        _out(f"{kind} {key} (ch {rng[0]}-{rng[1]}): `novel.py rollup --prep {prep_key(kind, key)}`")


def cmd_history(a, book: Book):
    story = Story(book)
    rng = _chapter_range(a.chapters)
    for e in story.entities.values():
        if a.field:
            hs = [h for h in e["history"] if h["field"] == a.field]
        else:
            hs = e["history"]
        hs = [h for h in hs if not rng or rng[0] <= h["ch"] <= rng[1]]
        if hs:
            _out(f"{e['name']} (`{e['id']}`)")
            for h in hs:
                _out("  " + _history_line(h))


def cmd_app(a):
    from .app import main as app_main
    if a.check:
        return app_main(["--selftest", "smoke"])
    return app_main((["--selftest"] + (["--show"] if a.show else [])) if a.selftest else None)


def cmd_view(a, book: Book):
    from .viewer import build_view
    path = build_view(book)
    _out(f"Story bible: {book.path / 'bible.html'}")
    return path


def cmd_audit(a, book: Book):
    if a.calibrate:
        path, data = audit_mod.calibrate(book, Path(a.calibrate))
        _out(f"Baseline from {data['files']} files ({data['words']:,} words): {path}")
        for code, v in data["limits"].items():
            _out(f"  {code}: {v}")
        return 0
    if a.file:
        t, findings = audit_mod.audit_file(Path(a.file), book)
        if a.json:
            _out(audit_mod.as_json(t, findings))
            return 0
        name = "audit-" + re.sub(r"[^A-Za-z0-9_-]+", "-", Path(a.file).stem) + ".md"
        path = audit_mod.write_report(book, name, audit_mod.render(Path(a.file).name, t, findings))
        _out(f"{Path(a.file).name}: {t.words} words, {sum(f.flagged for f in findings)} flags. Report: {path}")
        return 0
    written = book.chapter_numbers()
    if not written:
        raise BookError("no chapters to audit")
    rng = _chapter_range(a.chapter) if a.chapter else (written[-1], written[-1])
    targets = [n for n in written if rng[0] <= n <= rng[1]]
    if not targets:
        raise BookError(f"no written chapters in {a.chapter}")
    cfg = audit_mod.load_settings(book)
    rows = metrics_mod.load(book)
    docs, failed = [], []
    for n in targets:
        try:
            t, findings = audit_mod.audit_chapter(book, n, cfg)
        except BookError as exc:
            if len(targets) == 1:
                raise
            failed.append(str(exc))
            continue
        if not a.no_log:
            metrics_mod.update(book, n, audit_mod.summary_numbers(t, findings), rows, write=False)
        if a.json:
            docs.append(json.loads(audit_mod.as_json(t, findings)) | {"chapter": n})
            continue
        title = (book.chapter_info(n) or {"meta": {}})["meta"].get("title") or ""
        path = audit_mod.write_report(book, f"audit-{n:04d}.md",
                                      audit_mod.render(f"chapter {n}{': ' + str(title) if title else ''}", t, findings))
        flagged = [f for f in findings if f.flagged]
        _out(f"ch {n}: {t.words} words, {len(flagged)} flags"
             + (f" ({', '.join(f.code for f in flagged)})" if flagged else "") + f". Report: {path}")
        if a.print or len(targets) == 1:
            for f in findings:
                if f.flagged or a.print:
                    _out("  " + f.line())
    if not a.no_log and len(failed) < len(targets):
        metrics_mod.save(book, rows)
    if a.json:
        _out(json.dumps(docs[0] if len(docs) == 1 else docs, ensure_ascii=False, indent=1))
    for msg in failed:
        _err(f"skipped: {msg}")
    return 1 if failed else 0


def cmd_metrics(a, book: Book):
    if a.action == "log":
        if not a.target or not a.target.isdigit():
            raise BookError("usage: novel.py metrics log N --views ... [--comments ... --follows ...]")
        vals = {k: getattr(a, k) for k in metrics_mod.READER_FIELDS}
        if all(v is None for v in vals.values()):
            raise BookError("give at least one of --views --comments --likes --follows --favorites --rating "
                            "--judge --published --notes")
        vals["logged"] = date.today().isoformat()
        path = metrics_mod.update(book, int(a.target), vals)
        _out(f"Logged ch {a.target} in {path}")
        return 0
    if a.action == "import":
        if not a.target:
            raise BookError("usage: novel.py metrics import <file.csv>")
        path, count, skipped = metrics_mod.import_csv(book, Path(a.target))
        _out(f"Imported {count} rows into {path}")
        if skipped:
            _out(f"Skipped {len(skipped)} rows with no chapter number: {', '.join(skipped[:10])}")
        return 0
    book.briefs_dir.mkdir(parents=True, exist_ok=True)
    (book.briefs_dir / "metrics.md").write_text(metrics_mod.report(book), encoding="utf-8")
    _out(metrics_mod.report(book, table_rows=None if a.all else 30))
    return 0


# ---- parser -------------------------------------------------------------------
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="novel.py", description="Story memory for long web novels.")
    p.add_argument("--book", help="book slug or folder (default: the only book, or `novel.py use`)")
    sub = p.add_subparsers(dest="cmd", required=True, metavar="command")

    def add(name, fn, help_, needs_book=True):
        sp = sub.add_parser(name, help=help_, description=help_)
        sp.set_defaults(fn=fn, needs_book=needs_book)
        if needs_book:  # also accept --book after the command name
            sp.add_argument("--book", default=argparse.SUPPRESS, help=argparse.SUPPRESS)
        return sp

    sp = add("new-book", cmd_new_book, "create a new book folder", False)
    sp.add_argument("slug")
    sp.add_argument("--title", required=True)
    sp.add_argument("--genre", default="")
    sp = add("use", cmd_use, "set the current book", False)
    sp.add_argument("slug")
    sp = add("new-entity", cmd_new_entity, "create a canon card")
    sp.add_argument("type", choices=sorted(TYPE_DIRS))
    sp.add_argument("id", help="lowercase-with-dashes id")
    sp.add_argument("name")
    sp.add_argument("--aliases", nargs="*")
    sp.add_argument("--tags", nargs="*")
    add("status", cmd_status, "where the book stands")
    sp = add("brief", cmd_brief, "build the context pack for writing a chapter")
    sp.add_argument("chapter", type=int, nargs="?", help="default: the next chapter")
    sp.add_argument("--print", action="store_true")
    sp = add("ingest-prep", cmd_ingest_prep, "build the context pack for writing a chapter's fact file")
    sp.add_argument("chapter", type=int)
    sp.add_argument("--print", action="store_true")
    sp = add("checkpack", cmd_checkpack, "build the continuity reviewer's pack for a chapter")
    sp.add_argument("chapter", type=int)
    sp.add_argument("--print", action="store_true")
    sp = add("readpack", cmd_readpack, "build the cold reader's pack: only the prose a reader has seen")
    sp.add_argument("chapter", type=int)
    sp = add("reader", cmd_reader, "what the cold reader hoped, feared and expected, next to the plan")
    sp.add_argument("chapter", type=int, nargs="?", help="default: the newest diary")
    sp = add("lint", cmd_lint, "check the whole book for contradictions and loose ends")
    sp.add_argument("--level", choices=["error", "warn", "info"], default="warn")
    sp.add_argument("--chapter", type=int)
    sp = add("state", cmd_state, "everything known about one entity")
    sp.add_argument("entity", help="id, name or alias")
    sp.add_argument("--at", type=int, help="as of this chapter")
    sp.add_argument("--short", action="store_true", help="leave out the card prose")
    sp = add("who", cmd_who, "list entities and their status")
    sp.add_argument("--at", type=int)
    sp.add_argument("--type", choices=sorted(TYPE_DIRS) + ["unknown"])
    sp.add_argument("--status")
    sp.add_argument("--tag")
    sp = add("threads", cmd_threads, "list plot threads")
    sp.add_argument("--at", type=int)
    sp.add_argument("--all", action="store_true", help="include closed threads")
    sp.add_argument("--state", help="overdue, due, stale, open, paid, ...")
    sp.add_argument("-v", "--verbose", action="store_true")
    sp = add("secrets", cmd_secrets, "who knows what")
    sp.add_argument("--at", type=int)
    sp.add_argument("--who", help="what one entity (or `reader`) knows and doesn't know")
    sp = add("timeline", cmd_timeline, "dated events")
    sp.add_argument("--chapters", help="range like 10-40")
    sp.add_argument("--days", action="store_true", help="also list each chapter's day")
    sp = add("history", cmd_history, "state changes across the book")
    sp.add_argument("--field", help="only this field, e.g. realm or status")
    sp.add_argument("--chapters", help="range like 10-40")
    sp = add("search", cmd_search, "find text in chapters, fact files and cards")
    sp.add_argument("pattern")
    sp.add_argument("--regex", action="store_true")
    sp.add_argument("--case", action="store_true", help="case-sensitive")
    sp.add_argument("--in", dest="where", choices=["chapters", "facts", "canon", "all"], default="all")
    sp.add_argument("--chapters", help="range like 10-40")
    sp.add_argument("--limit", type=int, default=40)
    sp.add_argument("--context", type=int, default=90)
    sp = add("names", cmd_names, "list every name, or check a new name for clashes")
    sp.add_argument("candidate", nargs="?")
    sp = add("rollup", cmd_rollup, "list arc/volume summaries due, or prep one")
    sp.add_argument("--prep", help="arc id, vol-<n> or ch-<start>-<end>")
    sp = add("audit", cmd_audit, "check a chapter's prose for AI tells, rhythm and serial hygiene")
    sp.add_argument("chapter", nargs="?", help="chapter or range like 10-20 (default: the last written chapter)")
    sp.add_argument("--file", help="audit any text file instead (drafts, experiments); nothing is logged")
    sp.add_argument("--calibrate", metavar="FOLDER", help="set limits from human-written chapters in FOLDER")
    sp.add_argument("--print", action="store_true", help="show every check, not only the flagged ones")
    sp.add_argument("--json", action="store_true")
    sp.add_argument("--no-log", action="store_true", help="don't record the counts in metrics/chapters.csv")
    sp = add("metrics", cmd_metrics, "reader numbers per chapter: report, log or import")
    sp.add_argument("action", nargs="?", choices=["report", "log", "import"], default="report")
    sp.add_argument("target", nargs="?", help="chapter number (log) or CSV file (import)")
    for k in ("views", "comments", "likes", "follows", "favorites"):
        sp.add_argument(f"--{k}", type=int)
    for k in ("rating", "judge"):
        sp.add_argument(f"--{k}", type=float)
    sp.add_argument("--published", help="date the chapter went up, e.g. 2026-12-20")
    sp.add_argument("--notes")
    sp.add_argument("--all", action="store_true", help="print every chapter's row (default: the newest 30)")
    add("view", cmd_view, "build the HTML story bible (bible.html)")
    sp = add("app", cmd_app, "open the desktop story bible (window with book picker, slider, search)", False)
    sp.add_argument("--selftest", action="store_true", help="drive the real window out of sight, print a report, close it")
    sp.add_argument("--show", action="store_true", help="with --selftest: show the test window instead of hiding it")
    sp.add_argument("--check", action="store_true",
                    help="setup check: open every screen on a copy of the demo book, out of sight, and print a report")
    return p


def main(argv=None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    args = build_parser().parse_args(argv)
    try:
        if args.needs_book:
            book = resolve_book(args.book)
            try:
                rc = args.fn(args, book)
            finally:
                book.save()
        else:
            rc = args.fn(args)
    except (BookError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    return rc if isinstance(rc, int) else 0
