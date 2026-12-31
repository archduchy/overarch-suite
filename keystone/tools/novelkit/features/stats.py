"""Stats group (package A): reader numbers, what works, feedback and theories, goals and income, writing progress.

Sources, all labelled in the page:
- per-chapter reader numbers: `metrics/chapters.csv` (written only by the import click, through `metrics.import_csv`)
- book totals, board ranks, public reviews, same-age peers: `ownstats` (the scraper's own_* exports; read-only)
- words per day: `app/wordlog.json`, a daily snapshot of the book's word count that starts the first time the app
  records one (file dates are a labelled fallback only: a bulk revision moves them)
- audit numbers per chapter (quality trend, style drift): measured here with `audit.check_text`, cached by file stamp
  in `app/stats-cache.json`, a time budget per load
- user-typed data: `app/goals.json`, `app/experiments.json`, `app/income.json`, `app/comments.json`, `app/theories.json`

"Update my stats" runs `scraper/run.ps1 track` (opens the user's Chrome): only from a click, refused while
`scraper/.run.lock` is fresh or another run is going, never in dry mode, killed when the app closes.
"""
from __future__ import annotations

import atexit
import base64
import csv
import datetime as dt
import io
import math
import os
import re
import statistics
import subprocess
import tempfile
import threading
import time
import uuid
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from . import _log, log_unless_gone, action, bad_note, history, loose_chapter, reading, store, user_message
from .. import audit, metrics, ownstats
from ..book import BookError

OWN_ROOT = None            # tests point ownstats at a temp project; None = the real project folder
MIN_GROUP = 3              # chapters a hook/payoff/length group needs before it is ranked
MIN_TOTAL = 8              # chapters with next-chapter retention before anything is ranked at all
MIN_DRIFT = 10             # measured chapters before style drift is shown
MEASURE_BUDGET = 0.45      # seconds of audit measuring per view load
LOCK_FRESH = 90 * 60       # the scraper treats a lock younger than this as a running collector
MAX_IMPORT = 5 * 1024 * 1024
CATS = ["praise", "complaint", "theory", "typo", "other"]
CAT_ORDER = ["typo", "theory", "complaint", "praise"]  # first match wins
DEFAULT_RULES = {
    "typo": ["typo", "typos", "spelling", "misspelled", "grammar", "should be", "you mean", "missing word",
             "wrong name", "repeated word", "small mistake"],
    "theory": ["theory", "i think", "i bet", "i suspect", "what if", "prediction", "predict", "calling it",
               "could it be", "must be", "secretly", "plot twist", "maybe he", "maybe she", "maybe the", "i guess"],
    "complaint": ["boring", "slow", "confusing", "confused", "hate", "dislike", "annoying", "cringe", "dropped",
                  "stopped reading", "too short", "too long", "rushed", "disappointed", "makes no sense",
                  "plot hole", "worse", "bad"],
    "praise": ["love", "loved", "great", "amazing", "awesome", "best", "enjoy", "enjoyed", "fantastic", "thank you",
               "thanks", "favorite", "favourite", "hooked", "can't wait", "cant wait", "well written", "beautiful",
               "masterpiece", "nice", "good"],
}
DRIFT_KEYS = [("words", "words per chapter"), ("phrase_per_1k", "stock phrases per 1k"),
              ("contrast_per_1k", "'not X but Y' per 1k"), ("fragment_per_1k", "fragments per 1k"),
              ("sentence_cv", "sentence length variety"), ("audit_flags", "audit flags")]


# ---------------------------------------------------------------- helpers
def _root():
    return OWN_ROOT


def _num(v):
    """A finite float from a cell ("1,234", "1.2k" ok), else None."""
    if v is None:
        return None
    if isinstance(v, (int, float)):
        x = float(v)
    else:
        s = str(v).strip().replace(",", "").replace(" ", "").replace(" ", "")
        if not s:
            return None
        mult = 1.0
        if s[-1:].lower() in ("k", "m") and len(s) > 1:
            mult = 1000.0 if s[-1].lower() == "k" else 1e6
            s = s[:-1]
        try:
            x = float(s) * mult
        except ValueError:
            return None
    return x if math.isfinite(x) else None


def _today():
    return dt.date.today()


def _iso(d):
    return d.isoformat()


def _date(s):
    try:
        return dt.date.fromisoformat(str(s)[:10])
    except (TypeError, ValueError):
        return None


def _upto(n, last):
    try:
        n = int(n)
    except (TypeError, ValueError):
        return last
    return max(0, n)


def _bookfile(book, name):
    return store.book_file(book, name)


# ---------------------------------------------------------------- per-chapter reader numbers
def _chapter_rows(book) -> dict[int, dict]:
    try:
        return metrics.load(book)
    except (OSError, BookError, UnicodeError, ValueError) as exc:
        _log(f"_chapter_rows: {exc}")
        return {}


def reader_table(book) -> dict:
    """Per-chapter reader numbers with retention (views of N / views of N-1) and drop flags."""
    rows = _chapter_rows(book)
    out = []
    views = {n: _num(r.get("views")) for n, r in rows.items()}
    views = {n: v for n, v in views.items() if v}
    ret = {n: round(views[n] / views[n - 1], 4) for n in views if n - 1 in views}
    drops = [1 - ret[n] for n in ret if n >= 3]
    med = statistics.median(drops) if drops else None
    try:
        margin = float(book.config.get("retention_flag_margin", 0.05))
    except (TypeError, ValueError):
        margin = 0.05
    flag_at = None if med is None else med + margin
    for n in sorted(rows):
        r = rows[n]
        v = views.get(n)
        c = _num(r.get("comments"))
        out.append({"ch": n, "published": r.get("published") or "", "logged": r.get("logged") or "",
                    "views": v, "comments": c, "likes": _num(r.get("likes")), "follows": _num(r.get("follows")),
                    "favorites": _num(r.get("favorites")), "rating": _num(r.get("rating")),
                    "judge": _num(r.get("judge")), "words": _num(r.get("words")),
                    "retention": ret.get(n),
                    "per100": round(c * 100 / v, 2) if c is not None and v else None,
                    "drop": bool(n in ret and n >= 3 and flag_at is not None and 1 - ret[n] > flag_at)})
    return {"rows": out, "with_views": len(views), "median_drop": med, "flag_at": flag_at,
            "path": book.rel(metrics.path(book))}


# ---------------------------------------------------------------- import (paste or file), preview first
_CH = re.compile(r"(?i)\b(?:ch(?:apter)?|ep(?:isode)?|#)\.?\s*(\d+)")


def _chapter_of(s) -> int | None:
    s = str(s or "").strip()
    if not s:
        return None
    if re.fullmatch(r"\d+(?:\.0+)?", s):
        return int(float(s))
    m = _CH.search(s)
    if m:
        return int(m.group(1))
    m = re.fullmatch(r"\D*?(\d+)\D*", s)
    return int(m.group(1)) if m else None


def _sheet_xml(raw: bytes):
    try:
        return ET.fromstring(raw)
    except (ET.ParseError, ValueError):  # ValueError: an encoding the parser can't read
        raise ValueError("this file is not a readable spreadsheet") from None


def _xlsx_rows(raw: bytes) -> list[list[str]]:
    """First sheet of an .xlsx as rows of strings (standard library only)."""
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as exc:
        raise ValueError("this file is not a readable spreadsheet") from exc
    with z:
        if sum(i.file_size for i in z.infolist()) > 60 * 1024 * 1024:
            raise ValueError("the spreadsheet is too big once unpacked")
        ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in _sheet_xml(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(t.text or "" for t in si.iter(f"{{{ns['m']}}}t")))
        sheets = sorted(n for n in z.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n))
        if not sheets:
            raise ValueError("the spreadsheet has no sheets")
        first = "xl/worksheets/sheet1.xml" if "xl/worksheets/sheet1.xml" in sheets else sheets[0]
        rows = []
        for row in _sheet_xml(z.read(first)).iter(f"{{{ns['m']}}}row"):
            cells = {}
            for c in row.findall("m:c", ns):
                ref = c.get("r") or ""
                letters = re.match(r"[A-Z]+", ref)
                col = 0
                for ch in (letters.group(0) if letters else ""):
                    col = col * 26 + ord(ch) - 64
                col = col - 1 if col else len(cells)
                t = c.get("t")
                if t == "s":
                    v = c.find("m:v", ns)
                    try:
                        val = shared[int(v.text)] if v is not None else ""
                    except (ValueError, IndexError):
                        val = ""
                elif t == "inlineStr":
                    val = "".join(x.text or "" for x in c.iter(f"{{{ns['m']}}}t"))
                else:
                    v = c.find("m:v", ns)
                    val = v.text if v is not None and v.text is not None else ""
                    if re.fullmatch(r"-?\d+\.0+", val):
                        val = val.split(".")[0]
                cells[col] = val
            if cells:
                rows.append([cells.get(i, "") for i in range(max(cells) + 1)])
        return rows


def _text_rows(text: str) -> list[list[str]]:
    text = str(text or "").lstrip("﻿").replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln for ln in text.split("\n") if ln.strip()]
    if not lines:
        return []
    head = lines[0]
    if "\t" in head:
        delim = "\t"
    elif head.count(";") > head.count(","):
        delim = ";"
    else:
        delim = ","
    return metrics.csv_rows("\n".join(lines), delim)


def _decode(raw: bytes) -> str:
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            return raw.decode("utf-16")
        except UnicodeDecodeError:
            return raw.decode("cp1252", errors="replace")


def _excel_date(x: float) -> str | None:
    if 20000 <= x <= 80000:
        return _iso(dt.date(1899, 12, 30) + dt.timedelta(days=int(x)))
    return None


def _clean_date(v: str) -> str | None:
    v = str(v or "").strip()
    if not v:
        return ""
    d = _date(v.replace("/", "-"))
    if d:
        return _iso(d)
    x = _num(v)
    if x is not None:
        return _excel_date(x)
    m = re.fullmatch(r"(\d{4})[./](\d{1,2})[./](\d{1,2})", v)
    if m:
        try:
            return _iso(dt.date(int(m[1]), int(m[2]), int(m[3])))
        except ValueError:
            return None
    return None


def parse_import(text=None, b64=None, filename="") -> dict:
    """Parse pasted text or a file (CSV, tab-separated, semicolons, .xlsx) into clean chapter rows.
    -> {columns: [{header, to}], rows: [{ch, values}], problems: [...], duplicates: [...], fatal: str|None}"""
    out = {"columns": [], "rows": [], "problems": [], "duplicates": [], "fatal": None}
    try:
        if b64:
            raw = base64.b64decode(str(b64), validate=False)
            if len(raw) > MAX_IMPORT:
                raise ValueError("the file is bigger than 5 MB")
            if raw[:2] == b"PK" or str(filename).lower().endswith((".xlsx", ".xlsm")):
                table = _xlsx_rows(raw)
            elif str(filename).lower().endswith(".xls"):
                raise ValueError("old .xls files can't be read: save it as .xlsx or CSV first")
            else:
                table = _text_rows(_decode(raw))
        else:
            if text is not None and len(str(text)) > MAX_IMPORT:
                raise ValueError("the pasted text is bigger than 5 MB")
            table = _text_rows(text or "")
    except csv.Error:
        out["fatal"] = ("The table could not be read. A quote mark (\") may be left open, or the file is not a table. "
                        "Check it, or save it as CSV again.")
        return out
    except Exception as exc:
        if type(exc) is ValueError and str(exc):  # raised here on purpose, in plain words
            out["fatal"] = str(exc)
        else:
            _log()
            out["fatal"] = "This file could not be read. It may be damaged. Save it as .xlsx or CSV again and try once more."
        return out
    table = [r for r in table if any(str(c).strip() for c in r)]
    if not table:
        out["fatal"] = "Nothing to import: paste a table with a header row and a chapter column."
        return out
    header = [str(h).strip().lstrip("﻿") for h in table[0]]
    mapped = []
    for h in header:
        k = metrics._key(h) if h else ""
        to = k if k == "chapter" or k in metrics.READER_FIELDS else None
        mapped.append(to)
        out["columns"].append({"header": h, "to": to})
    if "chapter" not in mapped:
        out["fatal"] = ("No chapter column found. The first row must be the headers, one of them 'chapter' "
                        f"(got: {', '.join(h for h in header if h) or 'nothing'}).")
        return out
    ci = mapped.index("chapter")
    seen: dict[int, int] = {}
    rows: dict[int, dict] = {}
    for i, r in enumerate(table[1:], start=2):
        cells = list(r) + [""] * (len(header) - len(r))
        ch = _chapter_of(cells[ci])
        if ch is None or ch <= 0 or ch > 100000:
            out["problems"].append(f"row {i}: no chapter number in '{str(cells[ci]).strip()[:40]}', row skipped")
            continue
        vals = {}
        for j, to in enumerate(mapped):
            if to in (None, "chapter") or j >= len(cells):
                continue
            v = str(cells[j]).strip()
            if v == "":
                continue
            if to == "notes":
                vals[to] = v[:500]
            elif to == "published":
                d = _clean_date(v)
                if d is None:
                    out["problems"].append(f"row {i}: date '{v[:20]}' not understood (write it like 2026-12-31), left out")
                else:
                    vals[to] = d
            else:
                x = _num(v)
                if x is None or x < 0 or (to == "rating" and x > 10) or (to == "judge" and x > 100):
                    out["problems"].append(f"row {i}: {to} '{v[:20]}' is not a usable number, left out")
                    continue
                vals[to] = str(int(x)) if x == int(x) and to != "rating" else str(round(x, 3))
        if ch in seen:
            seen[ch] += 1
        else:
            seen[ch] = 1
        rows[ch] = vals  # the last row for a chapter wins
    out["duplicates"] = [f"chapter {c} is in {k} rows; the last one is used" for c, k in sorted(seen.items()) if k > 1]
    unknown = [c["header"] for c in out["columns"] if not c["to"] and c["header"]]
    if unknown:
        out["problems"].insert(0, "columns not imported (not reader numbers): " + ", ".join(unknown[:12]))
    out["rows"] = [{"ch": c, "values": rows[c]} for c in sorted(rows)]
    if not out["rows"]:
        out["fatal"] = "No usable rows: every row was missing a chapter number."
    return out


def _with_changes(book, parsed) -> dict:
    cur = _chapter_rows(book)
    new = upd = same = 0
    for r in parsed["rows"]:
        old = cur.get(r["ch"])
        if old is None:
            r["status"] = "new"
            new += 1
            continue
        ch = {k: [old.get(k) or "", v] for k, v in r["values"].items() if str(old.get(k) or "") != v}
        r["changes"] = ch
        r["status"] = "update" if ch else "same"
        upd += bool(ch)
        same += not ch
    parsed["counts"] = {"new": new, "update": upd, "same": same, "rows": len(parsed["rows"])}
    return parsed


@action("stats.import_preview")
def import_preview(ctx, book: str, text: str | None = None, b64: str | None = None, filename: str = "") -> dict:
    """Read a paste or file and show what would change. Writes nothing."""
    b = ctx.book(book)
    p = _with_changes(b, parse_import(text, b64, filename))
    p["rows"] = p["rows"][:3000]
    p["target"] = b.rel(metrics.path(b))
    return p


@action("stats.import_save")
def import_save(ctx, book: str, text: str | None = None, b64: str | None = None, filename: str = "") -> dict:
    """Write the previewed rows into metrics/chapters.csv through metrics.import_csv (the old file is kept as a
    version first). Only called from the Save button after a preview."""
    b = ctx.book(book)
    p = parse_import(text, b64, filename)
    if p["fatal"]:
        return {"error": p["fatal"]}
    fields = [f for f in metrics.READER_FIELDS if any(f in r["values"] for r in p["rows"])]
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=["chapter"] + fields, lineterminator="\n")
    w.writeheader()
    for r in p["rows"]:
        w.writerow({"chapter": r["ch"], **{f: r["values"].get(f, "") for f in fields}})
    target = metrics.path(b)
    store.allow_root(b.path)
    version = history.save(target, None, "before reader numbers import") if target.is_file() else None
    fd, tmp = tempfile.mkstemp(prefix="overarch-import-", suffix=".csv")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(buf.getvalue())
        rel, count, skipped = metrics.import_csv(b, Path(tmp))
    finally:
        try:
            os.unlink(tmp)
        except OSError as exc:
            log_unless_gone("stats import", exc)
    return {"ok": True, "path": rel, "count": count, "skipped": skipped, "version": version,
            "problems": p["problems"], "duplicates": p["duplicates"]}


# ---------------------------------------------------------------- Readers view
@action("stats.readers")
def readers(ctx, book: str) -> dict:
    b = ctx.book(book)
    root = _root()
    record_words(b)  # the daily word log starts the first day any Stats view opens
    out = {"table": reader_table(b)}
    for k, fn in (("series", ownstats.series), ("ranks", ownstats.ranks), ("cohort", ownstats.cohort)):
        try:
            out[k] = fn(b, root)
        except Exception as exc:  # a broken export must not hide the per-chapter numbers
            _log()
            out[k] = {"empty": "Could not read the collected data: " + user_message(exc)}
    try:
        out["last_run"] = ownstats.last_run(root)
    except Exception as exc:
        _log()
        out["last_run"] = {"empty": str(exc)}
    out["track"] = RUNNER.status()
    out["dry"] = ctx.dry
    out["lock"] = _lock_state(ctx)
    return out


# ---------------------------------------------------------------- What works
def _shape(book, n, facts, plan):
    f = facts.get(n) or {}
    p = plan.get(n) or {}
    return {k: str(f.get(k) or p.get(k) or "").strip().lower() for k in ("hook_type", "payoff_type")}


def _bucket(w):
    if w is None:
        return ""
    if w < 1200:
        return "under 1,200"
    if w <= 1500:
        return "1,200-1,500"
    if w <= 1800:
        return "1,500-1,800"
    return "over 1,800"


def _groups(pairs, min_group=MIN_GROUP, min_total=MIN_TOTAL):
    """pairs: [(label, value)] -> {groups: [{label, mean, n, ranked}], total, ranked: bool, why}"""
    g: dict[str, list[float]] = {}
    for label, v in pairs:
        if label and v is not None:
            g.setdefault(label, []).append(v)
    total = sum(len(v) for v in g.values())
    can = total >= min_total
    groups = [{"label": k, "mean": round(statistics.mean(v), 4), "n": len(v),
               "ranked": can and len(v) >= min_group} for k, v in g.items()]
    groups.sort(key=lambda x: (not x["ranked"], -x["mean"] if x["ranked"] else 0, -x["n"], x["label"]))
    why = None
    if not total:
        why = "no chapters have both this field and reader numbers yet"
    elif not can:
        why = f"only {total} chapter{'s' if total != 1 else ''} so far; nothing is ranked under {min_total}"
    elif not any(x["ranked"] for x in groups):
        why = f"no group has {min_group} chapters yet, so none is ranked"
    return {"groups": groups, "total": total, "ranked": any(x["ranked"] for x in groups), "why": why}


def what_works(book, upto=None) -> dict:
    tab = reader_table(book)
    rows = {r["ch"]: r for r in tab["rows"]}
    facts, plan = book.facts(), book.plan()
    last = max(rows) if rows else 0
    upto = last if upto is None else upto
    ret = {n: r["retention"] for n, r in rows.items() if r["retention"] is not None and n <= upto}
    hook, pay, length = [], [], []
    per = []
    for n in sorted(rows):
        if n > upto:
            continue
        r = rows[n]
        s = _shape(book, n, facts, plan)
        info = book.chapter_info(n)
        words = info["words"] if info and info.get("words") else r["words"]
        nxt = ret.get(n + 1)
        hook.append((s["hook_type"], nxt))
        length.append((_bucket(words), nxt))
        pay.append((s["payoff_type"], r["comments"] / r["views"] if r["comments"] is not None and r["views"] else None))
        per.append({"ch": n, "hook_type": s["hook_type"], "payoff_type": s["payoff_type"], "words": words,
                    "next_retention": nxt, "per_view": pay[-1][1]})
    corr = []
    pairs = [(n, ret[n + 1]) for n in sorted(rows) if n + 1 in ret and n >= 2]
    if len(pairs) >= 10:
        for key, label in (("judge", "craft-judge score"), ("words", "chapter length")):
            xs, ys = [], []
            for n, rr in pairs:
                x = rows[n].get(key)
                if key == "words":
                    info = book.chapter_info(n)
                    x = info["words"] if info else x
                if x is not None:
                    xs.append(float(x))
                    ys.append(rr)
            rho = metrics.spearman(xs, ys)
            if rho is not None:
                corr.append({"label": label, "rho": rho, "n": len(xs)})
    return {"hook": _groups(hook), "payoff": _groups(pay), "length": _groups(length), "chapters": per,
            "corr": corr, "pairs": len(pairs), "upto": upto, "min_group": MIN_GROUP, "min_total": MIN_TOTAL,
            "with_views": tab["with_views"]}


@action("stats.works")
def works(ctx, book: str, n: int | None = None) -> dict:
    b = ctx.book(book)
    return what_works(b, None if n is None else _upto(n, None))


# ---------------------------------------------------------------- Feedback: comment inbox and reader theories
def _rules(data) -> dict:
    r = data.get("rules") if isinstance(data, dict) else None
    out = {k: list(v) for k, v in DEFAULT_RULES.items()}
    if isinstance(r, dict):
        for k in CAT_ORDER:
            if isinstance(r.get(k), list):
                out[k] = [str(x).strip().lower()[:60] for x in r[k] if str(x).strip()][:200]
    return out


def classify(text: str, rules: dict) -> tuple[str, str]:
    """(category, the keyword that decided it). Typo beats theory beats complaint beats praise; else other."""
    t = " " + re.sub(r"\s+", " ", str(text or "").lower().replace("’", "'")) + " "
    for cat in CAT_ORDER:
        for kw in rules.get(cat, []):
            if re.search(r"(?<![a-z0-9])" + re.escape(kw) + r"(?![a-z0-9])", t):
                return cat, kw
    return "other", ""


def _comments_data(book) -> dict:
    d = store.read(_bookfile(book, "comments"), {})
    return d if isinstance(d, dict) else {}


def review_items(book, root=None, info: dict | None = None) -> list[dict]:
    """The collected public reviews as inbox comments. `info["empty"]` gets the reason when there are none."""
    try:
        rv = ownstats.reviews(book, root)
    except Exception as exc:
        _log(f"review_items: {exc}")
        rv = {"reviews": [], "empty": "could not read collected reviews"}
    if info is not None:
        info["empty"] = rv.get("empty")
    out = []
    for r in rv.get("reviews") or []:
        txt = " ".join(x for x in (str(r.get("title") or ""), str(r.get("text") or "")) if x).strip()
        if txt:
            out.append({"id": f"r:{r.get('platform')}:{r.get('review_id')}", "text": txt,
                        "author": str(r.get("author_name") or ""), "chapter": None, "date": str(r.get("date") or ""),
                        "source": f"{r.get('platform')} review", "rating": r.get("rating")})
    return out


def _follow_up(book, data: dict, items: list[dict]) -> None:
    """Give every comment its follow-up: state, the kept answer and the note it was put on (outreach.py writes them)."""
    maps = {k: data[k] if isinstance(data.get(k), dict) else {} for k in ("state", "drafts", "noted")}
    alive = {x["id"] for x in reading._load_notes(book)} if maps["noted"] else set()
    for it in items:
        st = maps["state"].get(it["id"])
        it["state"] = st if st in ("answered", "fixed", "leave") else "todo"
        it["draft"] = str(maps["drafts"].get(it["id"]) or "")
        at = maps["noted"].get(it["id"])
        it["noted"] = at["ch"] if isinstance(at, dict) and at.get("note") in alive and isinstance(at.get("ch"), int) else None


def feedback(book, story, upto=None, root=None) -> dict:
    data = _comments_data(book)
    rules = _rules(data)
    over = data.get("overrides") if isinstance(data.get("overrides"), dict) else {}
    items = []
    for c in data.get("items") or []:
        if isinstance(c, dict) and c.get("id") and c.get("text"):
            items.append({"id": str(c["id"]), "text": str(c["text"]), "author": str(c.get("author") or ""),
                          "chapter": c.get("chapter"), "date": str(c.get("date") or ""), "source": "pasted"})
    rv: dict = {}
    items += review_items(book, root, rv)
    _follow_up(book, data, items)
    counts = {c: 0 for c in CATS}
    for it in items:
        auto, why = classify(it["text"], rules)
        it["auto"], it["why"] = auto, why
        it["cat"] = over.get(it["id"]) if over.get(it["id"]) in CATS else auto
        it["corrected"] = it["cat"] != auto
        counts[it["cat"]] += 1
    items.sort(key=lambda x: (x["date"] or ""), reverse=True)
    links = store.read(_bookfile(book, "theories"), {})
    links = links.get("links") if isinstance(links, dict) and isinstance(links.get("links"), dict) else {}
    secrets = []
    for s in story.secrets.values():
        if upto is not None and s["created"] > upto:
            continue
        state = None
        for e in s.get("reader_log") or []:
            if upto is None or e["ch"] <= upto:
                state = e["state"]
        secrets.append({"id": s["id"], "text": s["text"], "created": s["created"], "reader": state or "hidden",
                        "theories": [i for i, sid in links.items() if sid == s["id"]]})
    secrets.sort(key=lambda s: s["created"])
    theories = [it for it in items if it["cat"] == "theory"
                and not (upto is not None and isinstance(it.get("chapter"), int) and it["chapter"] > upto)]
    for t in theories:
        t["secret"] = links.get(t["id"])
    return {"items": items, "counts": counts, "rules": rules, "default_rules": DEFAULT_RULES, "order": CAT_ORDER,
            "secrets": secrets, "theories": theories, "reviews_note": rv.get("empty")}


@action("stats.feedback")
def feedback_action(ctx, book: str, n: int | None = None) -> dict:
    b = ctx.book(book)
    return feedback(b, ctx.story(book), None if n is None else _upto(n, None), _root())


@action("stats.comments_add")
def comments_add(ctx, book: str, text: str, chapter: int | None = None, author: str = "") -> dict:
    """Add pasted reader comments: one comment per block separated by a blank line."""
    b = ctx.book(book)
    blocks = [x.strip() for x in re.split(r"\n\s*\n", str(text or "").replace("\r\n", "\n")) if x.strip()]
    if not blocks:
        raise ValueError("paste at least one comment")
    if len(blocks) > 500:
        raise ValueError("at most 500 comments at a time")
    ch = None
    if chapter not in (None, ""):
        ch = int(chapter)
        if ch < 1:
            raise ValueError("chapter must be 1 or more")
    today = _iso(_today())
    new = [{"id": uuid.uuid4().hex[:12], "text": t[:4000], "author": str(author or "")[:80], "chapter": ch,
            "date": today} for t in blocks]

    def add(d):
        d = d if isinstance(d, dict) else {}
        d.setdefault("items", []).extend(new)
        return d
    store.update(_bookfile(b, "comments"), add, {})
    return {"ok": True, "added": len(new)}


@action("stats.comment_set")
def comment_set(ctx, book: str, id: str, cat: str | None = None, secret: str | None = None,
                delete: bool = False) -> dict:
    """Correct a comment's category ("auto" clears the correction), link a theory to a secret, or delete a pasted one."""
    b = ctx.book(book)
    id = str(id)
    if cat is not None and cat not in CATS + ["auto"]:
        raise ValueError(f"category is one of {', '.join(CATS)}")
    if secret is not None and secret != "" and secret not in ctx.story(book).secrets:
        raise ValueError("unknown secret")

    def upd(d):
        d = d if isinstance(d, dict) else {}
        if cat is not None:
            ov = d.setdefault("overrides", {})
            if cat == "auto":
                ov.pop(id, None)
            else:
                ov[id] = cat
        if delete:
            d["items"] = [c for c in d.get("items") or [] if c.get("id") != id]
            for k in ("overrides", "state", "drafts", "noted"):
                (d.get(k) or {}).pop(id, None)
        return d
    if cat is not None or delete:
        store.update(_bookfile(b, "comments"), upd, {})
    if secret is not None or delete:
        def link(d):
            d = d if isinstance(d, dict) else {}
            ls = d.setdefault("links", {})
            if secret and not delete:
                ls[id] = secret
            else:
                ls.pop(id, None)
            return d
        store.update(_bookfile(b, "theories"), link, {})
    return {"ok": True}


@action("stats.rules_set")
def rules_set(ctx, book: str, rules: dict | None = None) -> dict:
    """Replace the keyword lists ({cat: [words]}); None puts the defaults back."""
    b = ctx.book(book)
    clean = None
    if rules is not None:
        if not isinstance(rules, dict):
            raise ValueError("rules must be an object")
        clean = {}
        for k in CAT_ORDER:
            v = rules.get(k, DEFAULT_RULES[k])
            if isinstance(v, str):
                v = v.split(",")
            if not isinstance(v, list):
                raise ValueError(f"{k} must be a list of words")
            clean[k] = [str(x).strip().lower()[:60] for x in v if str(x).strip()][:200]

    def upd(d):
        d = d if isinstance(d, dict) else {}
        if clean is None:
            d.pop("rules", None)
        else:
            d["rules"] = clean
        return d
    store.update(_bookfile(b, "comments"), upd, {})
    return {"ok": True, "rules": _rules({"rules": clean}) if clean else DEFAULT_RULES}


# ---------------------------------------------------------------- words log (real daily records)
def book_totals(book) -> dict:
    words = chapters = 0
    for n in book.chapter_numbers():
        info = book.chapter_info(n)
        if info:
            words += int(info.get("words") or 0)
            chapters += 1
    return {"words": words, "chapters": chapters}


def record_words(book, today=None) -> dict:
    """Write today's word count into app/wordlog.json (one entry per day, the latest count of the day)."""
    today = today or _today()
    tot = book_totals(book)
    path = _bookfile(book, "wordlog")
    cur = store.read(path, {})
    if isinstance(cur, dict) and isinstance(cur.get("days"), dict) and \
            cur["days"].get(_iso(today)) == {"words": tot["words"], "chapters": tot["chapters"]}:
        return cur  # nothing changed today: no write

    if isinstance(cur, dict) and not isinstance(cur.get("days", {}), dict):
        return {}  # not a log this app wrote: left alone

    def upd(d):
        d = d if isinstance(d, dict) else {}
        days = d.setdefault("days", {})
        d.setdefault("started", _iso(today))
        days[_iso(today)] = {"words": tot["words"], "chapters": tot["chapters"]}
        return d
    try:
        return store.update(path, upd, {})
    except (store.Damaged, OSError) as exc:  # the Stats screens still open; the page tells about a damaged file
        _log(f"record_words: {exc}")
        return cur if isinstance(cur, dict) else {}


def word_days(log) -> list[dict]:
    """[{date, words, chapters, delta, span}] oldest first. delta = words since the previous record; span = days it
    covers (more than 1 when the app was not opened in between). The first record has no delta."""
    days = log.get("days") if isinstance(log, dict) else None
    out, prev = [], None
    for k in sorted(days or {}):
        d, v = _date(k), days[k]
        if not d or not isinstance(v, dict):
            continue
        w, c = int(_num(v.get("words")) or 0), int(_num(v.get("chapters")) or 0)
        row = {"date": k, "words": w, "chapters": c, "delta": None, "span": None, "dch": None}
        if prev:
            row["delta"] = w - prev["words"]
            row["dch"] = c - prev["chapters"]
            row["span"] = (d - _date(prev["date"])).days
        out.append(row)
        prev = row
    return out


def streak(days, today=None) -> dict:
    """Days in a row (ending today or yesterday) whose record grew by at least one word. Only days the app recorded
    count, and a gap in the records ends a streak (nobody knows what happened that day)."""
    today = today or _today()
    grew = {r["date"] for r in days if r["delta"] is not None and r["delta"] > 0 and r["span"] == 1}
    cur, d = 0, today
    if _iso(d) not in grew:
        d -= dt.timedelta(days=1)
    while _iso(d) in grew:
        cur += 1
        d -= dt.timedelta(days=1)
    best = run = 0
    prev = None
    for k in sorted(grew):
        dd = _date(k)
        run = run + 1 if prev and (dd - prev).days == 1 else 1
        best = max(best, run)
        prev = dd
    return {"current": cur, "best": best}


def _file_days(book) -> list[dict]:
    """Fallback only: chapters by the date their file last changed (a bulk revision moves these)."""
    c = {}
    for n, p in book.chapter_files().items():
        try:
            k = _iso(dt.date.fromtimestamp(book.cache.stat(p).st_mtime))
        except OSError as exc:
            log_unless_gone("_file_days", exc)
            continue
        info = book.chapter_info(n) or {}
        e = c.setdefault(k, {"date": k, "chapters": 0, "words": 0})
        e["chapters"] += 1
        e["words"] += int(info.get("words") or 0)
    return [c[k] for k in sorted(c)]


def _pace(days, files, today):
    """Chapters and words per day over the last 30 days, from the log when it covers at least 3 days, else file dates."""
    recent = [r for r in days if r["delta"] is not None and (today - _date(r["date"])).days < 30]
    if recent:
        first = min(_date(r["date"]) - dt.timedelta(days=r["span"] or 1) for r in recent)
        span = max(1, (today - first).days)
        if span >= 3:
            return {"source": "log", "days": span, "words": sum(max(0, r["delta"]) for r in recent) / span,
                    "chapters": sum(max(0, r["dch"] or 0) for r in recent) / span,
                    "basis": f"your daily log over the last {span} days"}
    fr = [r for r in files if (today - _date(r["date"])).days < 30]
    if len(fr) >= 3:
        span = max(1, (today - _date(fr[0]["date"])).days + 1)
        return {"source": "files", "days": span, "words": sum(r["words"] for r in fr) / span,
                "chapters": sum(r["chapters"] for r in fr) / span,
                "basis": f"chapter file dates over {span} days (rough: an edit to an old chapter moves its date)"}
    return None


MAX_ETA_DAYS = 36500       # an estimate further away than 100 years is not shown as a date


def _eta(today, left, per_day) -> str | None:
    """The date `left` more is reached at `per_day`, or None when that is over 100 years away."""
    days = left / per_day
    return _iso(today + dt.timedelta(days=math.ceil(days))) if days <= MAX_ETA_DAYS else None


def _target(book):
    """Planned chapter count: book.yaml target_chapters, else the last planned or outlined chapter."""
    for k in ("target_chapters", "planned_chapters"):
        x = _num(book.config.get(k))
        if x and x > 0:
            return int(x), f"book.yaml {k}"
    best = 0
    try:
        best = max(book.plan() or {0: None})
    except Exception as exc:
        _log(f"_target, plan: {exc}")
    try:
        for a in (book.outline() or {}).get("arcs") or []:
            ch = a.get("chapters") if isinstance(a, dict) else None
            if isinstance(ch, list) and len(ch) == 2 and _num(ch[1]):
                best = max(best, int(_num(ch[1])))
    except Exception as exc:
        _log(f"_target, outline: {exc}")
    return (best, "the outline and plan") if best else (None, None)


# ---------------------------------------------------------------- audit numbers per chapter (cached)
def measure(book, budget=MEASURE_BUDGET) -> dict:
    """Audit numbers per chapter, cached in app/stats-cache.json by file stamp. Measures new or changed chapters
    until `budget` seconds are used. -> {nums: {n: {...}}, missing: int, bad: {n: why it was hard to read}}"""
    cpath = _bookfile(book, "stats-cache")
    cache = store.read(cpath, {})
    cache = cache if isinstance(cache, dict) and cache.get("v") == 1 else {"v": 1, "ch": {}}
    ch = cache.setdefault("ch", {})
    files = book.chapter_files()
    out, todo, bad = {}, [], {}
    for n, p in files.items():
        try:
            st = book.cache.stat(p)
            sig = f"{st.st_mtime_ns}:{st.st_size}"
        except OSError as exc:
            log_unless_gone("measure", exc)
            continue
        e = ch.get(str(n))
        if isinstance(e, dict) and e.get("sig") == sig and isinstance(e.get("nums"), dict):
            out[n] = e["nums"]
            if e.get("bad"):
                bad[n] = e["bad"]
        else:
            todo.append((n, sig))
    changed = False
    if todo:
        t0 = time.perf_counter()
        cfg = audit.load_settings(book)
        names = audit._canon_name_tokens(book)
        for i, (n, sig) in enumerate(todo):
            if i and time.perf_counter() - t0 > budget:  # always at least one, so every press makes progress
                break
            body, _, why = loose_chapter(book, n)
            if why:
                bad[n] = why
            if not body:
                continue
            t = audit.Text(body, cfg["quotes"])
            nums = audit.summary_numbers(t, audit.check_text(t, cfg, names=names, previous=[]))
            out[n] = nums
            ch[str(n)] = {"sig": sig, "nums": nums, **({"bad": why} if why else {})}
            changed = True
    for k in [k for k in ch if not k.isdigit() or int(k) not in files]:
        del ch[k]
        changed = True
    if changed:
        store.write(cpath, cache)
    return {"nums": out, "missing": len(files) - len(out), "bad": bad}


def _baseline(book) -> dict:
    p = book.path / "style" / "audit-baseline.yaml"
    if not p.is_file():
        return {}
    try:
        import yaml
        d = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
        return d.get("limits") or {}
    except Exception as exc:
        _log(f"_baseline: {exc}")
        return {}


def drift(nums: dict, upto=None, baseline=None) -> dict:
    ns = sorted(n for n in nums if upto is None or n <= upto)
    if len(ns) < MIN_DRIFT:
        return {"enough": False, "measured": len(ns), "need": MIN_DRIFT, "rows": []}
    k = 5
    first, recent = ns[:k], ns[-k:]
    rows = []
    for key, label in DRIFT_KEYS:
        a = [float(nums[n].get(key) or 0) for n in first]
        b = [float(nums[n].get(key) or 0) for n in recent]
        ma, mb = statistics.mean(a), statistics.mean(b)
        change = None if ma == 0 else (mb - ma) / abs(ma)
        moved = (change is not None and abs(change) >= 0.3) or (ma == 0 and mb > 0.5)
        lim = (baseline or {}).get({"phrase_per_1k": "phrase-voice", "contrast_per_1k": "contrast",
                                    "fragment_per_1k": "fragments", "sentence_cv": "sentence-cv"}.get(key, ""))
        rows.append({"key": key, "label": label, "first": round(ma, 2), "recent": round(mb, 2),
                     "change": None if change is None else round(change, 3), "moved": moved,
                     "baseline": lim})
    return {"enough": True, "measured": len(ns), "first": [first[0], first[-1]], "recent": [recent[0], recent[-1]],
            "rows": rows}


# ---------------------------------------------------------------- Writing view
def writing(book, upto=None, today=None, record=True, budget=MEASURE_BUDGET) -> dict:
    today = today or _today()
    log = record_words(book, today) if record else store.read(_bookfile(book, "wordlog"), {})
    days = word_days(log)
    files = _file_days(book)
    tot = book_totals(book)
    pace = _pace(days, files, today)
    target, tsrc = _target(book)
    forecast = None
    if target and target > tot["chapters"]:
        left = target - tot["chapters"]
        if pace and pace["chapters"] > 0:
            eta = _eta(today, left, pace["chapters"])
            forecast = {"target": target, "target_source": tsrc, "left": left, "date": eta,
                        "per_day": round(pace["chapters"], 2),
                        "basis": pace["basis"] if eta else f"more than 100 years away at your pace, from {pace['basis']}"}
        else:
            forecast = {"target": target, "target_source": tsrc, "left": left, "date": None,
                        "basis": "no pace yet: the daily log needs a few days with new chapters"}
    elif target:
        forecast = {"target": target, "target_source": tsrc, "left": 0, "date": None, "basis": "the planned chapters are written"}
    m = measure(book, budget)
    nums = m["nums"]
    rows = _chapter_rows(book)
    quality = []
    for n in sorted(set(nums) | {k for k, r in rows.items() if _num(r.get("judge")) is not None}):
        if upto is not None and n > upto:
            continue
        x = nums.get(n) or {}
        quality.append({"ch": n, "judge": _num((rows.get(n) or {}).get("judge")), "flags": x.get("audit_flags"),
                        "phrase": x.get("phrase_per_1k"), "words": x.get("words")})
    try:
        from . import settings as _settings
        goal = int(_settings.load().get("daily_goal") or 0)
    except Exception as exc:
        _log(f"writing, daily goal: {exc}")
        goal = 0
    return {"totals": tot, "days": days, "started": (log or {}).get("started"), "streak": streak(days, today),
            "files": files, "pace": pace, "forecast": forecast, "quality": quality,
            "drift": drift(nums, upto, _baseline(book)), "missing": m["missing"], "goal": goal,
            "today": _iso(today), "note": bad_note(m["bad"])}


@action("stats.writing")
def writing_action(ctx, book: str, n: int | None = None) -> dict:
    b = ctx.book(book)
    return writing(b, None if n is None else _upto(n, None))


@action("stats.measure")
def measure_action(ctx, book: str, seconds: float = 20) -> dict:
    """Measure the chapters the view's time budget left out (from the button)."""
    b = ctx.book(book)
    m = measure(b, max(0.1, min(120.0, float(seconds))))
    return {"ok": True, "measured": len(m["nums"]), "missing": m["missing"]}


@action("stats.words")
def words_action(ctx, book: str) -> dict:
    """Today's word count and the words-per-day records (other views may use this)."""
    b = ctx.book(book)
    days = word_days(record_words(b))
    return {"days": days, "streak": streak(days), "totals": book_totals(b)}


# ---------------------------------------------------------------- Goals: milestones, experiments, income
KINDS = {"goals", "experiments", "income"}
GOAL_METRICS = {"words": "words written", "chapters": "chapters written", "views": "total views",
                "follows": "followers"}


def _items(book, kind):
    d = store.read(_bookfile(book, kind), {})
    items = d.get("items") if isinstance(d, dict) else None
    return [x for x in items or [] if isinstance(x, dict) and x.get("id")]


def _clean_item(kind, it: dict) -> dict:
    if not isinstance(it, dict):
        raise ValueError("item must be an object")
    out = {"id": str(it.get("id") or uuid.uuid4().hex[:12])[:40]}
    if not re.fullmatch(r"[A-Za-z0-9_-]+", out["id"]):
        raise ValueError("bad id")
    if kind == "goals":
        m = it.get("metric")
        if m not in GOAL_METRICS:
            raise ValueError(f"goal is one of: {', '.join(GOAL_METRICS)}")
        t = _num(it.get("target"))
        if t is None or t <= 0 or t > 1e10:
            raise ValueError("target must be a number above 0")
        by = str(it.get("by") or "").strip()
        if by and not _date(by):
            raise ValueError("Write the date like 2026-12-31")
        out.update(metric=m, target=int(t), by=by, label=str(it.get("label") or "")[:80])
    elif kind == "experiments":
        title = str(it.get("title") or "").strip()
        if not title:
            raise ValueError("give the experiment a name")
        try:
            start = int(it.get("start"))
        except (TypeError, ValueError):
            raise ValueError("start chapter must be a number") from None
        end = it.get("end")
        end = None if end in (None, "") else int(end)
        if start < 1 or (end is not None and end < start):
            raise ValueError("chapters: start 1 or more, end not before start")
        out.update(title=title[:120], start=start, end=end, change=str(it.get("change") or "")[:1000],
                   expect=str(it.get("expect") or "")[:500], note=str(it.get("note") or "")[:1000])
    elif kind == "income":
        month = str(it.get("month") or "").strip()
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
            raise ValueError("month must be YYYY-MM")
        amt = _num(it.get("amount"))
        if amt is None or abs(amt) > 1e9:
            raise ValueError("amount must be a number")
        plat = str(it.get("platform") or "").strip()[:60]
        if not plat:
            raise ValueError("which platform paid it?")
        cur = str(it.get("currency") or "USD").strip().upper()
        if not re.fullmatch(r"[A-Z]{3}", cur):
            raise ValueError("currency is a 3-letter code like USD")
        out.update(month=month, platform=plat, amount=round(amt, 2), currency=cur, note=str(it.get("note") or "")[:300])
    else:
        raise ValueError("unknown list")
    return out


@action("stats.item_save")
def item_save(ctx, book: str, kind: str, item: dict) -> dict:
    b = ctx.book(book)
    if kind not in KINDS:
        raise ValueError("unknown list")
    clean = _clean_item(kind, item)

    def upd(d):
        d = d if isinstance(d, dict) else {}
        its = [x for x in d.get("items") or [] if isinstance(x, dict) and x.get("id") != clean["id"]]
        its.append(clean)
        d["items"] = its
        return d
    store.update(_bookfile(b, kind), upd, {})
    return {"ok": True, "item": clean}


@action("stats.item_delete")
def item_delete(ctx, book: str, kind: str, id: str) -> dict:
    b = ctx.book(book)
    if kind not in KINDS:
        raise ValueError("unknown list")

    def upd(d):
        d = d if isinstance(d, dict) else {}
        d["items"] = [x for x in d.get("items") or [] if isinstance(x, dict) and x.get("id") != str(id)]
        return d
    store.update(_bookfile(b, kind), upd, {})
    return {"ok": True}


def _current(book, metric, tot, latest):
    if metric in ("words", "chapters"):
        return tot[metric], "your chapter files"
    key = "views" if metric == "views" else "followers"
    vals = [(p, r.get(key)) for p, r in (latest or {}).items() if r.get(key) is not None]
    if vals:
        return sum(v for _, v in vals), "latest collected reading (" + ", ".join(p for p, _ in vals) + ")"
    return None, "no collected reading yet"


def _round_next(x, steps):
    for s in steps:
        if s > x:
            return s
    return None


def goals(book, today=None, root=None) -> dict:
    today = today or _today()
    days = word_days(record_words(book, today))
    pace = _pace(days, _file_days(book), today)
    tot = book_totals(book)
    try:
        latest = ownstats.series(book, root).get("latest") or {}
    except Exception as exc:
        _log(f"goals, latest reading: {exc}")
        latest = {}
    user = _items(book, "goals")
    auto = []
    nw = _round_next(tot["words"], [10000, 25000, 50000, 100000, 150000, 250000, 500000, 750000, 1000000, 1500000,
                                    2000000, 3000000])
    if nw:
        auto.append({"id": "auto-words", "metric": "words", "target": nw, "by": "", "label": "", "auto": True})
    nc = _round_next(tot["chapters"], [10, 25, 50, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000])
    if nc:
        auto.append({"id": "auto-chapters", "metric": "chapters", "target": nc, "by": "", "label": "", "auto": True})
    out = []
    for g in user + auto:
        cur, src = _current(book, g["metric"], tot, latest)
        e = {**g, "current": cur, "source": src, "eta": None, "basis": None, "on_track": None}
        if cur is not None and cur >= g["target"]:
            e["done"] = True
        elif cur is not None and g["metric"] in ("words", "chapters") and pace and pace[g["metric"]] > 0:
            need = (g["target"] - cur) / pace[g["metric"]]
            e["eta"] = _eta(today, need, 1)
            e["basis"] = f"{pace[g['metric']]:.1f} {g['metric']} a day, from {pace['basis']}"
            if e["eta"] is None:
                e["basis"] = "More than 100 years away at " + e["basis"]
            if g.get("by"):
                e["on_track"] = e["eta"] is not None and e["eta"] <= g["by"]
        elif cur is not None and g["metric"] in ("words", "chapters"):
            e["basis"] = "no pace yet: the daily log needs a few days"
        else:
            e["basis"] = "views and followers have no forecast: they depend on readers, not on you"
        out.append(e)
    # experiments: retention in the test chapters against the same number before
    tab = {r["ch"]: r for r in reader_table(book)["rows"]}
    exps = []
    for x in _items(book, "experiments"):
        end = x.get("end") or (max(tab) if tab else x["start"])
        during = [tab[n]["retention"] for n in range(x["start"], end + 1) if n in tab and tab[n]["retention"] is not None]
        k = max(1, end - x["start"] + 1)
        before = [tab[n]["retention"] for n in range(max(2, x["start"] - k), x["start"])
                  if n in tab and tab[n]["retention"] is not None]
        res = {"before_n": len(before), "during_n": len(during),
               "before": round(statistics.mean(before), 4) if before else None,
               "during": round(statistics.mean(during), 4) if during else None, "enough": False}
        if len(before) >= MIN_GROUP and len(during) >= MIN_GROUP:
            res["enough"] = True
            res["diff"] = round(res["during"] - res["before"], 4)
        exps.append({**x, "result": res})
    exps.sort(key=lambda e: -e["start"])
    inc = sorted(_items(book, "income"), key=lambda i: (i["month"], i["platform"]), reverse=True)
    by_cur: dict[str, dict] = {}
    for i in inc:
        c = by_cur.setdefault(i["currency"], {"total": 0.0, "platforms": {}, "months": {}})
        c["total"] = round(c["total"] + i["amount"], 2)
        c["platforms"][i["platform"]] = round(c["platforms"].get(i["platform"], 0) + i["amount"], 2)
        c["months"][i["month"]] = round(c["months"].get(i["month"], 0) + i["amount"], 2)
    return {"goals": out, "pace": pace, "totals": tot, "experiments": exps, "income": inc, "income_totals": by_cur,
            "metrics": GOAL_METRICS, "min_group": MIN_GROUP, "today": _iso(today)}


@action("stats.goals")
def goals_action(ctx, book: str) -> dict:
    return goals(ctx.book(book), root=_root())


# ---------------------------------------------------------------- "Update my stats": scraper/run.ps1 track
def _lock_state(ctx) -> dict:
    lock = Path(OWN_ROOT or ctx.root) / "scraper" / ".run.lock"
    try:
        age = time.time() - lock.stat().st_mtime
    except FileNotFoundError:
        return {"fresh": False}
    except OSError as exc:
        _log()
        return {"fresh": False, "error": user_message(exc)}
    return {"fresh": age < LOCK_FRESH, "minutes": int(age // 60)}


class TrackRunner:
    """One `run.ps1 track` at a time; killed (with its children) when the app exits."""

    def __init__(self):
        self.proc = None
        self.job = {}
        self.lock = threading.Lock()
        self.console = Path(tempfile.gettempdir()) / f"overarch-track-{os.getpid()}.log"

    def command(self, root: Path) -> list[str]:
        return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                str(Path(root) / "scraper" / "run.ps1"), "track"]

    def start(self, root: Path) -> dict:
        with self.lock:
            if self.proc and self.proc.poll() is None:
                return {"error": "Update my stats is already running"}
            if not (Path(root) / "scraper" / "run.ps1").is_file():
                return {"error": "scraper/run.ps1 not found"}
            try:
                with open(self.console, "w", encoding="utf-8") as out:
                    self.proc = subprocess.Popen(self.command(root), cwd=str(Path(root) / "scraper"), stdout=out,
                                                 stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except OSError as exc:
                return {"error": str(exc)}
            self.job = {"started": time.time()}
        return self.status()

    def status(self) -> dict:
        with self.lock:
            p, job = self.proc, dict(self.job)
        if not job or p is None:
            return {"running": False, "job": None}
        code = p.poll()
        try:
            lines = self.console.read_text(encoding="utf-8", errors="replace").splitlines()[-30:]
        except OSError as exc:
            lines = [f"The output could not be read: {exc}"]
        return {"running": code is None, "job": job, "exit": code, "seconds": int(time.time() - job["started"]),
                "console": lines}

    def stop(self) -> dict:
        with self.lock:
            p = self.proc
        if not p or p.poll() is not None:
            return {"ok": True, "stopped": False}
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True, timeout=15,
                               creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            else:
                p.kill()
        except (OSError, subprocess.SubprocessError):
            _log()
        try:
            p.wait(1)
        except subprocess.TimeoutExpired:  # taskkill did not end it
            p.kill()
            try:
                p.wait(5)
            except subprocess.TimeoutExpired:
                _log(f"track_stop: process {p.pid} did not stop")
                return {"error": "The update could not be stopped. It is still running."}
        return {"ok": True, "stopped": True}


RUNNER = TrackRunner()
atexit.register(lambda: RUNNER.stop())


@action("stats.track_start")
def track_start(ctx, confirmed: bool = False) -> dict:
    """Start `scraper/run.ps1 track` (opens the user's Chrome). Needs confirmed=True (the page asks first)."""
    if not confirmed:
        return {"error": "confirm first: this opens your Chrome"}
    root = Path(OWN_ROOT or ctx.root)
    cmd = RUNNER.command(root)
    if ctx.dry:
        return {"started": False, "dry": True, "command": cmd, "note": "Test mode: nothing was started."}
    lk = _lock_state(ctx)
    if lk.get("error"):
        return {"error": f"Could not check whether another collector is running: {lk['error']}"}
    if lk.get("fresh"):
        return {"error": f"Another collector is running (its lock is {lk['minutes']} minutes old). Try again when it "
                         "finishes."}
    scrape = getattr(ctx.api, "_scrape", None)
    try:
        if scrape is not None and scrape.status().get("running"):
            return {"error": "A research run is going. Try again when it finishes."}
    except Exception as exc:
        _log()
        return {"error": f"Could not check for a running research run: {user_message(exc)}"}
    return RUNNER.start(root)


@action("stats.track_status")
def track_status(ctx) -> dict:
    return {**RUNNER.status(), "lock": _lock_state(ctx)}


@action("stats.track_stop")
def track_stop(ctx) -> dict:
    return RUNNER.stop()
