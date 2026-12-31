"""Reader metrics: one row per chapter in `metrics/chapters.csv`, and a report that ties them to the craft data.

Readers are the ground truth: LLM judges match human preference only ~73% of the time (LitBench). So the loop is
(1) log each chapter's reader numbers about 7 days after it goes up, (2) let `audit` log its counts alongside, and
(3) read `novel.py metrics` for where readers left, which hook and payoff types kept them, and which chapters to
use when calibrating the `craft-judge` agent. Retention of chapter N = views of N / views of N-1.
"""
from __future__ import annotations

import csv
import io
import math
import os
import re
import statistics
import tempfile
import time
from datetime import date
from pathlib import Path

from .book import Book, BookError, _log

COLUMNS = ["chapter", "published", "logged", "views", "comments", "likes", "follows", "favorites", "rating",
           "judge", "words", "audit_flags", "phrase_per_1k", "word_per_1k", "contrast_per_1k", "fragment_per_1k",
           "sentence_cv", "notes"]
READER_FIELDS = ["published", "views", "comments", "likes", "follows", "favorites", "rating", "judge", "notes"]
# header spellings accepted by `metrics import` (lowercased, spaces and dashes removed)
ALIASES = {"ch": "chapter", "chapterno": "chapter", "chapternumber": "chapter", "chapter#": "chapter",
           "pageviews": "views", "viewcount": "views", "reads": "views", "date": "published",
           "releasedate": "published", "followers": "follows", "favourites": "favorites", "score": "judge",
           "judgescore": "judge", "votes": "likes"}


def path(book: Book) -> Path:
    return book.path / "metrics" / "chapters.csv"


def _key(name: str) -> str:
    k = name.strip().lower().replace(" ", "").replace("-", "").replace("_", "")
    for c in COLUMNS:
        if k == c.replace("_", ""):
            return c
    return ALIASES.get(k, name.strip())


def _read(p: Path) -> str:
    """UTF-8 (with or without BOM); falls back to Windows-1252 for a file Excel saved back."""
    try:
        return p.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        return p.read_text(encoding="cp1252")


def csv_rows(text: str, delimiter: str = ",") -> list[list[str]]:
    """Every row of a CSV text that is not blank. Raises csv.Error when a quote mark left open would swallow the rows
    after it (Python's reader does that without a word). A stray quote that swallows nothing, as in `"Gate" opens`,
    still reads."""
    try:
        return [r for r in csv.reader(io.StringIO(text), delimiter=delimiter, strict=True) if r]
    except csv.Error:
        end = "#end-of-table"  # a last row of our own: it goes missing when a quote is still open there
        rows = [r for r in csv.reader(io.StringIO(f"{text}\n{end}"), delimiter=delimiter) if r]
        if rows[-1] != [end] or any("\n" in c for r in rows for c in r):
            raise csv.Error("a quote mark is left open") from None
        return rows[:-1]


def _table(text: str, name: str) -> tuple[list[str], list[dict]]:
    """(headers, rows) of a CSV text; BookError in plain words when it is not a table."""
    try:
        rows = csv_rows(text)
    except csv.Error:
        raise BookError(f"{name} could not be read as a table. A quote mark (\") may be left open. Open the file, "
                        "correct it and save it as CSV.") from None
    if not rows:
        return [], []
    fields = rows[0]
    return fields, [dict(zip(fields, r + [None] * (len(fields) - len(r)))) for r in rows[1:]]


def _write_atomic(p: Path, text: str, name: str) -> None:
    """Write beside the file, then replace it, so a stop halfway never leaves half a table."""
    fd, tmp = tempfile.mkstemp(dir=p.parent, prefix=f".{p.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8-sig") as f:  # the BOM lets Excel on Windows read accents correctly
            f.write(text)
        for i in range(6):  # Windows: a virus scanner or sync client may hold the file for a moment
            try:
                os.replace(tmp, p)
                return
            except PermissionError:
                if i == 5:
                    raise BookError(f"{name} could not be saved. It may be open in another program, such as Excel. Close "
                                    "it there and try again. The file was not changed.") from None
                time.sleep(0.05 * (i + 1))
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        except OSError as exc:
            _log(f"{tmp}: {exc}")


def load(book: Book) -> dict[int, dict]:
    p = path(book)
    rows: dict[int, dict] = {}
    if not p.is_file():
        return rows
    fields, table = _table(_read(p), "metrics/chapters.csv")
    if table and "chapter" not in fields:  # saved with semicolons, or the first row is gone: a save would drop every row
        raise BookError("metrics/chapters.csv has no chapter column, so its rows can't be used. The first row must be the "
                        "column names, with commas between them. Correct it and save it as CSV.")
    for r in table:
        try:
            n = int(str(r.get("chapter", "")).strip())
        except ValueError:
            continue
        rows[n] = {k: v for k, v in r.items() if k}
    return rows


def save(book: Book, rows: dict[int, dict]) -> str:
    p = path(book)
    p.parent.mkdir(parents=True, exist_ok=True)
    extra = sorted({k for r in rows.values() for k in r} - set(COLUMNS))
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=COLUMNS + extra, lineterminator="\n")
    w.writeheader()
    for n in sorted(rows):
        w.writerow({**{c: "" for c in COLUMNS + extra}, **rows[n], "chapter": n})
    _write_atomic(p, buf.getvalue(), book.rel(p))
    return book.rel(p)


def update(book: Book, n: int, values: dict, rows: dict[int, dict] | None = None, write: bool = True) -> str:
    rows = load(book) if rows is None else rows
    row = rows.setdefault(n, {"chapter": n})
    for k, v in values.items():
        if v is not None and v != "":
            row[k] = v
    return save(book, rows) if write else book.rel(path(book))


def import_csv(book: Book, file: Path) -> tuple[str, int, list[str]]:
    if not file.is_file():
        raise BookError(f"no file {file}")
    fields, table = _table(_read(file), file.name)
    if not fields:
        raise BookError(f"{file} has no header row")
    keys = {f: _key(f) for f in fields}
    if "chapter" not in keys.values():
        raise BookError(f"{file} needs a chapter column (got: {', '.join(fields)})")
    rows = load(book)
    count = 0
    skipped: list[str] = []
    for r in table:
        vals = {keys[k]: (v or "").strip() for k, v in r.items() if k in keys}
        raw_ch = vals.pop("chapter", "")
        digits = re.fullmatch(r"\D*?(\d+)\D*", raw_ch)  # "12", "Chapter 12", "Ch. 12: The Gate"
        if not digits:
            if raw_ch or any(vals.values()):
                skipped.append(raw_ch or "(blank)")
            continue
        n = int(digits.group(1))
        vals.setdefault("logged", date.today().isoformat())
        row = rows.setdefault(n, {"chapter": n})
        row.update({k: v for k, v in vals.items() if v != ""})
        count += 1
    return save(book, rows), count, skipped


# ---- the report ---------------------------------------------------------------------------------------------------
def _f(row: dict, key: str) -> float | None:
    try:
        v = float(str(row.get(key, "")).replace(",", "").strip())
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def _rank(xs: list[float]) -> list[float]:
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    ranks = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        for k in range(i, j + 1):
            ranks[order[k]] = (i + j) / 2 + 1
        i = j + 1
    return ranks


def spearman(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 3 or len(set(xs)) < 2 or len(set(ys)) < 2:
        return None
    rx, ry = _rank(xs), _rank(ys)
    mx, my = statistics.mean(rx), statistics.mean(ry)
    num = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    den = math.sqrt(sum((a - mx) ** 2 for a in rx) * sum((b - my) ** 2 for b in ry))
    return round(num / den, 2) if den else None


def shape(book: Book, n: int) -> dict:
    """Hook and payoff types of chapter n: what the fact file recorded, else what the plan asked for."""
    facts = book.facts().get(n) or {}
    plan = book.plan().get(n) or {}
    return {k: str(facts.get(k) or plan.get(k) or "").strip().lower() for k in ("hook_type", "payoff_type")}


def report(book: Book, table_rows: int | None = None) -> str:
    """The full report; `table_rows` keeps only the newest rows of the table (flagged drops always stay)."""
    rows = load(book)
    out = [f"# Reader metrics: {book.title}", ""]
    with_views = {n: _f(r, "views") for n, r in rows.items() if _f(r, "views")}
    if not with_views:
        out += ["No reader numbers yet. About 7 days after a chapter goes up, log it:",
                "`novel.py metrics log N --views 1200 --comments 14 --follows 310`, or import a CSV with a chapter "
                "column: `novel.py metrics import stats.csv`.", ""]
        if rows:
            out.append(f"{len(rows)} chapters have audit numbers logged.")
        return "\n".join(out) + "\n"

    ns = sorted(with_views)
    ret: dict[int, float] = {}
    for n in ns:
        if n - 1 in with_views:
            ret[n] = round(with_views[n] / with_views[n - 1], 3)
    drops = [1 - ret[n] for n in ret if n >= 3]
    med = statistics.median(drops) if drops else None
    flag_at = None if med is None else med + float(book.config.get("retention_flag_margin", 0.05))

    out.append("| ch | views | kept from prev | comments/100 views | hook | payoff | phrase/1k | judge | |")
    out.append("|---|---|---|---|---|---|---|---|---|")
    flagged = []
    for n in ns:
        r = rows[n]
        v = with_views[n]
        c = _f(r, "comments")
        s = shape(book, n)
        mark = ""
        if n in ret and n >= 3 and flag_at is not None and 1 - ret[n] > flag_at:
            mark = "⚠ drop"
            flagged.append(n)
        if table_rows is not None and n not in ns[-table_rows:] and not mark:
            continue
        out.append(f"| {n} | {int(v)} | {f'{ret[n]:.0%}' if n in ret else '-'} | "
                   f"{f'{c * 100 / v:.1f}' if c is not None and v else '-'} | {s['hook_type'] or '-'} | "
                   f"{s['payoff_type'] or '-'} | {r.get('phrase_per_1k') or '-'} | {r.get('judge') or '-'} | {mark} |")
    if table_rows is not None and len(ns) > table_rows:
        out.append(f"(Table shows the newest {table_rows} chapters and every ⚠ drop; the full table is in "
                   "briefs/metrics.md.)")
    out.append("")

    if 2 in ret:
        out.append(f"Chapter 1 → 2 kept {ret[2]:.0%}. A steep first drop is normal; judge the opening by it only "
                   "against your other stories or a rewrite of chapter 1.")
    if med is not None:
        out.append(f"Median drop per chapter from ch 3 on: {med:.1%}. Chapters losing more than "
                   f"{flag_at:.1%} are marked ⚠: read the chapter *before* each one, since its ending lost them.")
    follows = [(n, _f(rows[n], "follows")) for n in sorted(rows) if _f(rows[n], "follows")]
    if follows and 1 in with_views:
        last_n, last_f = follows[-1]
        out.append(f"Follow conversion: {int(last_f)} follows (logged with ch {last_n}) / {int(with_views[1])} "
                   f"chapter-1 views = {last_f / with_views[1]:.1%}.")
    out.append("")

    # what the hook of chapter n did to retention into n+1, and what payoffs did to comments
    def group(key: str, metric) -> list[str]:
        g: dict[str, list[float]] = {}
        for n in ns:
            kind = shape(book, n)[key]
            val = metric(n)
            if kind and val is not None:
                g.setdefault(kind, []).append(val)
        return [f"- {k}: {statistics.mean(v):.1%} over {len(v)} chapters" for k, v in
                sorted(g.items(), key=lambda kv: -statistics.mean(kv[1]))]

    hooks = group("hook_type", lambda n: ret.get(n + 1))
    if hooks:
        out += ["## Hook type of a chapter → readers kept into the next", *hooks, ""]
    pays = group("payoff_type", lambda n: (_f(rows[n], "comments") or 0) / with_views[n] if _f(rows[n], "comments")
                 is not None else None)
    if pays:
        out += ["## Payoff type → comments per view", *pays, ""]

    pairs = [(n, ret[n + 1]) for n in ns if n + 1 in ret and n >= 2]
    if len(pairs) >= 10:
        out.append("## Does anything we measure track retention into the next chapter? (Spearman, -1 to 1)")
        for key, label in (("phrase_per_1k", "stock phrases per 1k"), ("fragment_per_1k", "fragments per 1k"),
                           ("sentence_cv", "sentence variety"), ("words", "chapter length"),
                           ("judge", "craft-judge score")):
            xs, ys = [], []
            for n, rr in pairs:
                x = _f(rows[n], key)
                if x is not None:
                    xs.append(x)
                    ys.append(rr)
            rho = spearman(xs, ys)
            if rho is not None:
                out.append(f"- {label}: {rho:+.2f} over {len(xs)} chapters")
        out += ["Small samples swing these a lot; treat anything under ±0.3 as noise.", ""]

    if len(pairs) >= 30:
        ranked = sorted(pairs, key=lambda p: p[1])
        out += ["## Judge calibration set",
                "Give the `craft-judge` agent these chapters (blind, in pairs, both orders). Where its ranking "
                "disagrees with the readers', rewrite its rubric anchors, then update style.md with what readers "
                "rewarded.",
                "- lost the most readers after them: " + ", ".join(f"ch {n} ({r:.0%})" for n, r in ranked[:5]),
                "- kept the most: " + ", ".join(f"ch {n} ({r:.0%})" for n, r in ranked[-5:]), ""]
    elif pairs:
        out.append(f"({len(pairs)} chapters with next-chapter retention; correlations start at 10 and the judge "
                   "calibration set at 30.)")
    out.append("Views keep growing after release: log every chapter at the same age (about 7 days) so they compare.")
    return "\n".join(out).rstrip() + "\n"
