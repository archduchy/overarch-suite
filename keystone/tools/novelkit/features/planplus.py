"""Planning many chapters (batch C): payoff calendar, subplot grid, ending checklist, chapter plan form, seed
tracker and scene bank.

Actions (read-only unless the name says save, set, link, delete or undo):
  planplus.calendar, planplus.gap_set, planplus.subplots, planplus.ending, planplus.ending_set
  planplus.form, planplus.check, planplus.preview, planplus.save, planplus.undo
  planplus.seeds, planplus.seed_link, planplus.seed_unlink
  planplus.bank, planplus.bank_save, planplus.bank_used, planplus.bank_delete

App data: app/planplus.json (gap length), app/ending.json, app/seeds.json, app/scenebank.json.

The plan (outline/plan.yaml) changes only through planplus.save (and planplus.undo), with the stamp of the file the
page read, through store.safe_write. Only the edited fields of the edited chapter's block are rewritten; every other
byte (comments, order, line endings, other chapters) stays. A book with a plan generator is never written to: the
change is kept as a proposal in app/boards.json.
"""
from __future__ import annotations

import copy
import hashlib
import os
import re
import threading
import time

import yaml

from . import action, history, log_unless_gone, loose_chapter, planning, store
from .. import lint as lintmod
from ..book import NO_PAYOFF, BookError, as_list, parse_yaml
from ..brief import BINDING_QUOTES, plan_value

GAP_DEFAULT = 25
CROWD_SPAN, CROWD_MIN, CROWD_SHOWN = 20, 5, 5
BAR_CAP, NODUE_CAP = 300, 100
ROW_CAP, COL_CAP, PLAN_COL_CAP = 100, 80, 40
END_CAP = 400
SEED_CAP = 500
BANK_CAP = 2000
TEXT_MAX, ITEMS_MAX, ITEM_MAX = 4000, 60, 2000     # what one form field holds
KINDS = ("scene", "joke", "line", "image")
CHOICES = ("pay", "open", "drop")

TEXT_FIELDS = ("pov", "goal", "dread", "clash", "notes", "payoff_type", "hook_type")
LIST_FIELDS = ("cast", "beats", "threads", "seeded_details", "props")
ID_FIELDS = ("cast", "threads", "props")          # new lists written in [flow] style
FORM_FIELDS = ("pov", "cast", "beats", "threads", "goal", "dread", "clash", "payoff_type", "hook_type",
               "seeded_details", "props", "notes", "words")
_LOCK = threading.Lock()


def _int(v, what, lo=None, hi=None) -> int:
    n = planning._int(v, what)
    if (lo is not None and n < lo) or (hi is not None and n > hi):
        raise ValueError(f"{what} must be between {lo} and {hi}")
    return n


def _str(v, cap=4000) -> str:
    if isinstance(v, (dict, list)):
        raise ValueError("that field takes text")
    return str("" if v is None else v).replace("\r\n", "\n").replace("\r", "\n").strip()[:cap]


def _hash(text: str) -> str:
    return hashlib.sha1(" ".join(str(text).split()).lower().encode("utf-8")).hexdigest()[:10]


def _dict(path) -> dict:
    d = store.read(path, {})
    return d if isinstance(d, dict) else {}


def _names(story) -> dict:
    return {i: e["name"] for i, e in story.entities.items()}


def _open_threads(story, n: int) -> list[dict]:
    out = []
    for t in story.threads.values():
        at = planning.thread_at(t, n)
        if at and not at["closed"]:
            out.append(t)
    return out


def _planned_threads(plan: dict, n: int) -> dict[str, list[int]]:
    out: dict[str, list[int]] = {}
    for c in sorted(plan):
        if c > n:
            for tid in as_list(plan[c].get("threads")):
                out.setdefault(str(tid), []).append(c)
    return out


# ---- payoff calendar ---------------------------------------------------------------------------------------------
def _gap(book) -> int:
    v = _dict(store.book_file(book, "planplus")).get("gap")
    return v if isinstance(v, int) and not isinstance(v, bool) and 2 <= v <= 500 else GAP_DEFAULT


@action("planplus.gap_set")
def gap_set(ctx, path: str, gap) -> dict:
    book = ctx.book(path)
    gap = _int(gap, "gap length", 2, 500)
    store.update(store.book_file(book, "planplus"), lambda d: {**(d if isinstance(d, dict) else {}), "gap": gap}, {})
    return {"ok": True, "gap": gap}


def _crowds(dues: list[int]) -> list[dict]:
    """The busiest CROWD_SPAN-chapter stretches holding CROWD_MIN or more due ends, never overlapping."""
    dues = sorted(dues)
    wins = []
    j = 0
    for i, d in enumerate(dues):
        while j < len(dues) and dues[j] < d + CROWD_SPAN:
            j += 1
        if j - i >= CROWD_MIN:
            wins.append((j - i, d, dues[j - 1], i, j))
    taken, out = set(), []
    for count, a, b, i, j in sorted(wins, key=lambda w: (-w[0], w[1])):
        if taken.isdisjoint(range(i, j)):
            taken.update(range(i, j))
            out.append({"count": count, "from": a, "to": b})
            if len(out) == CROWD_SHOWN:
                break
    return sorted(out, key=lambda x: x["from"])


@action("planplus.calendar")
def calendar(ctx, path: str, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    plan, gap, names = book.plan(), _gap(book), _names(story)
    planned = _planned_threads(plan, n)
    bars, nodue, overdue, dues = [], [], [], []
    for t in _open_threads(story, n):
        row = {"id": t["id"], "title": t["title"], "kind": t["kind"], "planted": t["planted"],
               "about": [names.get(a, a) for a in t.get("about") or []],
               "touches": [x["ch"] for x in t.get("touches") or [] if x["ch"] <= n][-12:],
               "planned": planned.get(t["id"], [])[:12]}
        if not t.get("due"):
            nodue.append(row)
            continue
        lo, hi = t["due"]
        row.update(lo=max(t["planted"], lo) if lo is not None else t["planted"], hi=hi)
        if hi <= n:
            overdue.append(row)
        else:
            bars.append(row)
            dues.append(hi)
    bars.sort(key=lambda b: (b["hi"], b["lo"], b["id"]))
    arcs = [{"title": str(a.get("title") or a["id"]), "from": a["chapters"][0], "to": a["chapters"][1]}
            for a in book.outline()["arcs"] if a["chapters"][1] > n and a["chapters"][0] <= max([n, *dues])]
    end = max([n + 10, *dues, *[a["to"] for a in arcs]])
    start = n
    # payoffs planned: due-window ends, planned chapters that pay something, and Ending choices with a chapter
    ending = _dict(store.book_file(book, "ending")).get("items")
    marks = set(dues)
    marks |= {c for c, p in plan.items() if c > n and str(p.get("payoff_type") or "").lower() not in ("", *NO_PAYOFF)}
    for v in (ending.values() if isinstance(ending, dict) else []):
        if isinstance(v, dict) and v.get("choice") == "pay" and isinstance(v.get("ch"), int) and v["ch"] > n:
            marks.add(v["ch"])
    gaps = []
    if dues or marks:
        prev = start
        for m in sorted(x for x in marks if x <= end) + [end + 1]:
            if m - prev - 1 >= gap:
                gaps.append({"from": prev + 1, "to": m - 1})
            prev = max(prev, m)
    # smooth line: payoffs due within the 10 chapters around each point
    step = max(1, (end - start) // 200 + 1)
    xs = list(range(start + 1, end + 1, step))
    ds = sorted(dues)
    ys, a, b = [], 0, 0
    for c in xs:
        while a < len(ds) and ds[a] < c - 4:
            a += 1
        while b < len(ds) and ds[b] <= c + 5:
            b += 1
        ys.append(b - a)
    lanes: list[int] = []
    for bar in bars[:BAR_CAP]:
        lo = max(bar["lo"], start)
        for i, last in enumerate(lanes):
            if lo > last:
                bar["lane"], lanes[i] = i, bar["hi"]
                break
        else:
            bar["lane"] = len(lanes)
            lanes.append(bar["hi"])
    return {"n": n, "start": start, "end": end, "gap": gap, "bars": bars[:BAR_CAP], "total": len(bars),
            "lanes": len(lanes), "arcs": arcs, "density": {"xs": xs, "ys": ys}, "crowds": _crowds(dues),
            "gaps": gaps[:12], "gap_total": len(gaps), "overdue": overdue[:NODUE_CAP], "overdue_total": len(overdue),
            "nodue": nodue[:NODUE_CAP], "nodue_total": len(nodue)}


# ---- subplot grid ------------------------------------------------------------------------------------------------
@action("planplus.subplots")
def subplots(ctx, path: str, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    plan = book.plan()
    stale = int(book.config["stale_thread_after"])
    planned = _planned_threads(plan, n)
    rows = []
    for t in story.threads.values():
        at = planning.thread_at(t, n)
        if at is None:
            continue
        rows.append((at, t))
    # open first (the quietest first), then closed (the latest closed first)
    rows.sort(key=lambda r: (1, -r[0]["closed"]["ch"], r[1]["id"]) if r[0]["closed"] else (0, r[0]["last"], r[1]["id"]))
    size = max(1, -(-n // COL_CAP))
    cols = [{"from": a, "to": min(n, a + size - 1)} for a in range(1, n + 1, size)]
    plan_chs = sorted(c for c in plan if c > n)
    pcols = plan_chs[:PLAN_COL_CAP]
    pix = {c: len(cols) + i for i, c in enumerate(pcols)}
    out = []
    for at, t in rows[:ROW_CAP]:
        cells: dict[int, dict[str, int]] = {}

        def mark(ch, kind):
            if 1 <= ch <= n:
                cell = cells.setdefault((ch - 1) // size, {})
                cell[kind] = cell.get(kind, 0) + 1
        mark(t["planted"], "open")
        for x in t.get("touches") or []:
            mark(x["ch"], "touch")
        for c in t.get("closures") or []:
            mark(c["ch"], "paid" if c["outcome"] == "paid" else "drop")
        for c in planned.get(t["id"], []):
            if c in pix:
                cells[pix[c]] = {"plan": 1}
        closed = at["closed"]
        last = closed["ch"] if closed else at["last"]
        out.append({"id": t["id"], "title": t["title"], "closed": closed["ch"] if closed else None,
                    "outcome": closed["outcome"] if closed else None, "planted": t["planted"],
                    "quiet": last if not closed and n - last > stale else None,
                    "cells": [[i, cells[i]] for i in sorted(cells)]})
    return {"n": n, "rows": out, "total": len(rows), "cols": cols, "size": size, "planned": pcols,
            "planned_total": len(plan_chs), "stale_after": stale}


# ---- ending checklist --------------------------------------------------------------------------------------------
def _reader_state(sec: dict, n: int):
    state = None
    for x in sec.get("reader_log") or []:
        if x["ch"] <= n:
            state = x["state"]
    return state


def ending_items(book, story, n: int) -> dict[str, dict]:
    """Everything the ending has to deal with, as of chapter n, plus what the facts closed since it was decided."""
    names = _names(story)
    items: dict[str, dict] = {}
    for t in story.threads.values():
        at = planning.thread_at(t, n)
        if at:
            items["t:" + t["id"]] = {"type": "thread", "title": t["title"], "since": t["planted"],
                                     "done": at["closed"]["ch"] if at["closed"] else None}
    for s in story.secrets.values():
        if s["created"] > n:
            continue
        known = [x["ch"] for x in s.get("reader_log") or [] if x["state"] == "knows" and x["ch"] <= n]
        state = _reader_state(s, n)
        items["s:" + s["id"]] = {"type": "secret", "title": s["text"], "since": s["created"],
                                 "reader": state or "not recorded", "done": known[-1] if state == "knows" else None}
    for q in story.quotes:
        why = str(q.get("why") or "").lower()
        if q["ch"] <= n and why in BINDING_QUOTES:
            items[f"q:{q['ch']}:{_hash(q['text'])}"] = {"type": why, "title": q["text"], "since": q["ch"],
                                                        "who": names.get(q.get("who"), q.get("who")), "done": None}
    for a in book.outline()["arcs"]:
        if a.get("promise") and a["chapters"][0] <= n:
            items["a:" + a["id"]] = {"type": "arc promise", "title": str(a["promise"]), "since": a["chapters"][0],
                                     "arc": str(a.get("title") or a["id"]), "done": None}
    return items


def _decisions(book) -> dict:
    d = _dict(store.book_file(book, "ending")).get("items")
    return {k: v for k, v in d.items() if isinstance(v, dict)} if isinstance(d, dict) else {}


@action("planplus.ending")
def ending(ctx, path: str, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    dec = _decisions(book)
    out = []
    for key, it in ending_items(book, story, n).items():
        d = dec.get(key) or {}
        choice = d.get("choice") if d.get("choice") in CHOICES else ""
        ch = d.get("ch") if isinstance(d.get("ch"), int) else None
        note = str(d.get("note") or "")
        if it["done"] is not None and not (choice or ch or note):
            continue                     # closed before anyone had to decide about it
        out.append({"key": key, **it, "choice": choice, "ch": ch, "note": note,
                    "past": bool(ch is not None and ch <= n and it["done"] is None)})
    out.sort(key=lambda x: (x["done"] is not None, bool(x["choice"]), x["since"], x["key"]))
    live = [x for x in out if x["done"] is None]
    totals = {"undecided": sum(1 for x in live if not x["choice"]), "pay": sum(1 for x in live if x["choice"] == "pay"),
              "open": sum(1 for x in live if x["choice"] == "open"), "drop": sum(1 for x in live if x["choice"] == "drop"),
              "done": len(out) - len(live)}
    return {"n": n, "items": out[:END_CAP], "total": len(out), "totals": totals}


@action("planplus.ending_set")
def ending_set(ctx, path: str, key: str, choice: str = "", ch=None, note: str = "", n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    key = str(key)
    if key not in ending_items(book, story, n) and key not in _decisions(book):
        raise ValueError("that item is not on the ending list")
    choice = _str(choice, 10)
    if choice not in ("", *CHOICES):
        raise ValueError("choose Pay, Leave open or Drop")
    if ch not in (None, ""):
        ch = _int(ch, "planned chapter")
        old = (_decisions(book).get(key) or {}).get("ch")
        if not n < ch <= 100000 and ch != old:  # a chapter saved earlier may be behind the slider by now
            raise ValueError(f"the planned chapter must be after chapter {n}")
    else:
        ch = None
    note = _str(note, 500)

    def upd(d):
        d = d if isinstance(d, dict) else {}
        items = d.get("items") if isinstance(d.get("items"), dict) else {}
        if choice or ch is not None or note:
            items[key] = {"choice": choice, "ch": ch, "note": note}
        else:
            items.pop(key, None)
        d["items"] = items
        return d
    store.update(store.book_file(book, "ending"), upd, {})
    return {"ok": True}


# ---- plan.yaml text: change fields of one chapter block, nothing else -------------------------------------------
_TOP = re.compile(r"^[^ \t\r\n#]")
_FIELD = re.compile(r"""^(['"]?)([^'"#:\r\n][^'":\r\n]*?)\1[ \t]*:(?=\s|$)""")
HAND_EDIT = ("This chapter's block in outline/plan.yaml is written in a way the form cannot change without losing "
             "something. Nothing was changed: edit that block by hand.")


class _Dumper(yaml.SafeDumper):
    pass


class _Flow(list):
    pass


_Dumper.add_representer(_Flow, lambda d, v: d.represent_sequence("tag:yaml.org,2002:seq", list(v), flow_style=True))
_Dumper.add_representer(str, lambda d, v: d.represent_scalar("tag:yaml.org,2002:str", v, style="|" if "\n" in v else None))


def _dump(obj) -> str:
    return yaml.dump(obj, Dumper=_Dumper, sort_keys=False, allow_unicode=True, width=110, default_flow_style=False)


def _lines(text: str) -> list[str]:
    return re.findall(r"[^\n]*\n|[^\n]+$", text)


def _find_block(lines: list[str], ch: int) -> tuple[int, int] | None:
    """(first line, line after the last) of chapter `ch`'s block: its key line and the indented lines under it.
    Comments at column 0 and blank lines before the next chapter stay outside. The last block wins, as in YAML."""
    hit = None
    for i, line in enumerate(lines):
        m = planning._KEY.match(line)
        if m and int(m.group(2)) == ch:
            end = i + 1
            for j in range(i + 1, len(lines)):
                if _TOP.match(lines[j]):
                    break
                if lines[j].strip() and lines[j][0] in " \t":
                    end = j + 1
            hit = (i, end)
    return hit


def _comments(span: list[str], indent: str) -> list[tuple[str, int, str]]:
    """Every comment in a field's lines: (comment, line in the span, the blanks before it)."""
    text = "".join(l[len(indent):] if l.startswith(indent) else l.lstrip(" \t") for l in span).replace("\r", "")
    out, pos = [], 0

    def take(a, b):
        for m in re.finditer(r"([ \t]*)(#[^\n]*)", text[a:b]):
            out.append((m.group(2), text.count("\n", 0, a + m.start(2)), m.group(1)))
    try:
        for tok in yaml.scan(text, Loader=yaml.SafeLoader):
            a, b = tok.start_mark.index, tok.end_mark.index
            if a > pos:
                take(pos, a)
            if isinstance(tok, yaml.ScalarToken) and tok.style in ("|", ">"):
                head = text[a:b].split("\n", 1)[0]
                m = re.match(r"[|>][+\-0-9]*([ \t]+)(#.*)", head)
                if m:
                    out.append((m.group(2), text.count("\n", 0, a), m.group(1)))
            pos = max(pos, b)
        take(pos, len(text))
    except yaml.YAMLError:
        raise ValueError(HAND_EDIT) from None
    return out


def _new_field(key: str, value, old: list[str], indent: str, nl: str) -> list[str]:
    """The lines of one field with its new value (None = take it out), keeping every comment the old lines had."""
    comments = _comments(old, indent) if old else []
    body = []
    if value is not None:
        if isinstance(value, list):
            flow = re.search(r":[ \t]*\[", old[0]) is not None if old else key in ID_FIELDS
            value = _Flow(value) if flow else value
        body = [indent + l if l.strip() else l for l in _dump({key: value}).splitlines()]
    above = comments
    if body and len(body) == 1 and comments and comments[0][1] == 0:
        body[0] += (comments[0][2] or "  ") + comments[0][0]
        above = comments[1:]
    return [indent + c[0] + nl for c in above] + [l + nl for l in body]


def _edit_block(block: list[str], changes: dict, nl: str) -> list[str]:
    head, body = block[0], block[1:]
    indent = next((l[:len(l) - len(l.lstrip(" \t"))] for l in body if l.strip() and not l.lstrip().startswith("#")),
                  "  ")
    starts = []
    for i, line in enumerate(body):
        if line.startswith(indent):
            rest = line[len(indent):]
            m = None if rest[:1] in (" ", "\t", "#", "-", "") else _FIELD.match(rest)
            if m:
                starts.append((i, m.group(2)))
    spans = {}
    for k, (i, name) in enumerate(starts):
        end = starts[k + 1][0] if k + 1 < len(starts) else len(body)
        while end > i + 1:
            s = body[end - 1].strip()
            lead = len(body[end - 1]) - len(body[end - 1].lstrip(" \t"))
            if s and not (s.startswith("#") and lead <= len(indent)):
                break
            end -= 1
        spans[name] = (i, end)
    edits = []       # (from, to, new lines) in body
    tail = max((e for _, e in spans.values()), default=len(body))
    added = []
    for key, value in changes.items():
        if key in spans:
            a, b = spans[key]
            edits.append((a, b, _new_field(key, value, body[a:b], indent, nl)))
        elif value is not None:
            added += _new_field(key, value, [], indent, nl)
    if added:
        edits.append((tail, tail, added))
    for a, b, new in sorted(edits, key=lambda e: (e[0], e[1]), reverse=True):
        body[a:b] = new
    return [head] + body


def change_text(text: str, ch: int, entry: dict, changes: dict) -> str:
    """plan.yaml text with chapter `ch` changed to `entry`; `changes` are the fields that differ (None = removed).
    Raises ValueError rather than change anything outside that block or lose a comment."""
    bom = "\ufeff" if text.startswith("\ufeff") else ""
    text = text[len(bom):]
    nl = "\r\n" if "\r\n" in text else "\n"

    def parsed(t):
        try:
            return planning._norm_plan(parse_yaml(t, "plan.yaml"))
        except BookError:
            return None
    before = parsed(text)
    if before is None:
        raise ValueError("outline/plan.yaml could not be read. Nothing was changed: fix the file, then try again.")
    lines = _lines(text)
    unended = bool(lines) and not lines[-1].endswith("\n")
    if unended:
        lines[-1] += nl
    hit = _find_block(lines, ch)
    whole = [l + nl for l in (_dump({ch: entry}).rstrip("\n").split("\n") if entry else [f"{ch}: {{}}"])]
    if hit:
        a, b = hit
        block = lines[a:b]
        rest = block[0][planning._KEY.match(block[0]).end():].strip()
        if (not rest or rest.startswith("#")) and entry:
            new = _edit_block(block, changes, nl)
        elif _comments(block, ""):
            raise ValueError(HAND_EDIT)
        else:                                            # a one-line or {flow} block is written fresh
            new = whole
        lines[a:b] = new
    elif ch in before:
        raise ValueError(HAND_EDIT)
    else:
        keys = [(int(m.group(2)), i) for i, l in enumerate(lines) for m in [planning._KEY.match(l)] if m]
        smaller = [k for k, _ in keys if k < ch]
        if smaller:
            at = _find_block(lines, max(smaller))[1]
        elif keys:
            at = keys[0][1]
            while at and lines[at - 1].startswith("#"):
                at -= 1
            if not at:                                   # comments from the top of the file stay the header
                at = keys[0][1]
        else:
            at = len(lines)
        lines[at:at] = whole
    out = "".join(lines)
    if unended and out.endswith(nl):                     # the file had no final newline: keep it that way
        out = out[:-len(nl)]
    want = dict(before)
    want[ch] = entry
    if parsed(out) != want:
        raise ValueError(HAND_EDIT)
    return bom + out


# ---- chapter plan form -------------------------------------------------------------------------------------------
def _plan_text(book) -> str:
    pp = planning._plan_path(book)
    if not pp.is_file():
        return ""
    try:
        return pp.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("outline/plan.yaml is not saved as UTF-8 text. Re-save it as UTF-8, then try again.") from None


def _unwritten(book, ch) -> int:
    ch = _int(ch, "chapter", 1, 100000)
    if ch in planning._written(book):
        raise ValueError(f"chapter {ch} is already written")
    return ch


def _locked(key: str, v) -> str:
    """Why the form must not rewrite this stored value ("" = it may): the form could not hold all of it."""
    if v is None:
        return ""
    if key not in LIST_FIELDS:
        if isinstance(v, (dict, list, bool)):
            return "this is not plain text in plan.yaml"
        return f"longer than {TEXT_MAX:,} characters" if key != "words" and len(str(v).strip()) > TEXT_MAX else ""
    if isinstance(v, dict):
        return "this is not a plain list in plan.yaml"
    items = as_list(v)
    if any(isinstance(x, (dict, list, bool)) for x in items):
        return "a line is not plain text in plan.yaml (a line holding \": \" needs quotes there)"
    if isinstance(v, str):
        items = v.split("\n")
    elif any("\n" in str(x).strip() for x in items):
        return "a line runs over several lines in plan.yaml"
    items = [str(x).strip() for x in items if x is not None and str(x).strip()]
    if len(items) > ITEMS_MAX:
        return f"more than {ITEMS_MAX} lines"
    return f"a line is longer than {ITEM_MAX:,} characters" if any(len(x) > ITEM_MAX for x in items) else ""


def _norm(key: str, v):
    """A field value as the form shows it (None = not set)."""
    if key in LIST_FIELDS:
        if isinstance(v, str) and key in ("beats", "seeded_details", "props"):
            v = v.split("\n")
        out = [str(x).replace("\r", "").strip() for x in as_list(v) if x is not None]
        return [x[:ITEM_MAX] for x in out if x][:ITEMS_MAX] or None
    if key == "words":
        if v in (None, ""):
            return None
        try:
            return int(v)
        except (TypeError, ValueError):
            return str(v)
    return str("" if v is None else v).replace("\r\n", "\n").strip()[:TEXT_MAX] or None


def _resolve(value: str, known: dict[str, str]) -> str:
    """A typed name or id as the id (unknown text is kept: the checks report it)."""
    if value in known:
        return value
    return known.get("\0" + value.lower(), value)


def _known(items) -> dict[str, str]:
    out, seen = {}, {}
    for i, names in items:
        out[i] = i
        for n in [i, *names]:
            seen.setdefault("\0" + str(n).lower(), set()).add(i)
    out.update({k: next(iter(v)) for k, v in seen.items() if len(v) == 1})
    return out


def _changes(book, story, ch: int, values) -> tuple[dict, dict, dict]:
    """(old entry, new entry, changed fields) for the form's edited `values`."""
    if not isinstance(values, dict):
        raise ValueError("values must be an object")
    old = planning._plan_copy(book).get(ch) or {}
    ents = _known((e["id"], [e["name"], *e["aliases"]]) for e in story.entities.values())
    threads = _known((t["id"], [t["title"]]) for t in story.threads.values())
    new, changes = copy.deepcopy(old), {}
    for key, v in values.items():
        if key not in FORM_FIELDS:
            raise ValueError(f"the form does not change `{key}`")
        if isinstance(v, dict) or (isinstance(v, list) and (key not in LIST_FIELDS or
                                                            any(isinstance(x, (dict, list)) for x in v))):
            raise ValueError(f"`{key}` takes text")
        too_long = _locked(key, v)
        v = _norm(key, v)
        if key == "words" and v is not None:
            v = _int(v, "words", 100, 20000)
        if v is not None and key == "pov":
            v = _resolve(v, ents)
        elif v is not None and key in ("cast", "threads"):
            v = list(dict.fromkeys(_resolve(x, ents if key == "cast" else threads) for x in v))
        if v == _norm(key, old.get(key)) and not too_long:
            continue
        held = _locked(key, old.get(key))
        if held:
            raise ValueError(f"`{key}` can't be changed here: {held}. Edit it in outline/plan.yaml.")
        if too_long:
            raise ValueError(f"`{key}` is too long to save: {too_long}")
        changes[key] = v
        if v is None:
            new.pop(key, None)
        else:
            new[key] = v
    return old, new, changes


def _issues(book, story, ch: int, new: dict) -> list[dict]:
    """The real lint checks on the plan as it would be: this chapter's, and hook or payoff problems it causes."""
    plan = dict(book.plan())
    plan[ch] = new
    nb = copy.copy(book)
    nb._plan = plan
    nb.load_errors = list(book.load_errors)
    craft = ("hook-repeat", "hook-overused", "payoff-drought")
    before = {(i.code, i.ch, i.msg) for i in lintmod._craft_issues(book)}
    out = []
    for i in lintmod.lint(nb, story):
        here = i.ch == ch
        if i.code == "payoff-drought":
            m = re.match(r"ch (\d+)-(\d+)", i.msg)
            here = bool(m and int(m.group(1)) <= ch <= int(m.group(2)))
        caused = i.code in craft and (i.code, i.ch, i.msg) not in before
        if here or caused:
            out.append({"level": "info" if i.level == "info" else "warn", "code": i.code,
                        "text": i.msg if i.ch in (ch, None) or i.code == "payoff-drought" else f"Ch {i.ch}: {i.msg}"})
    if not new.get("goal"):
        out.insert(0, {"level": "warn", "code": "no-goal", "text": "No goal yet: what does the point of view character want?"})
        out = [x for x in out if x["code"] != "plan-no-contract" or "payoff" in x["text"] or "hook" in x["text"]]
    return out[:30]


def _default_chapter(book) -> int:
    return planning._last_written(book) + 1


@action("planplus.form")
def form(ctx, path: str, ch=None, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    written = planning._written(book)
    ch = _default_chapter(book) if ch in (None, "") else _int(ch, "chapter", 1, 100000)
    if ch in written:
        ch = _default_chapter(book)
    plan = planning._plan_copy(book)
    entry = plan.get(ch) or {}
    fields = {}
    for k in FORM_FIELDS:
        v = _norm(k, entry.get(k))
        fields[k] = v if v is not None else ([] if k in LIST_FIELDS else "")
    extra = [{"key": str(k), "value": plan_value(v)} for k, v in entry.items() if k not in FORM_FIELDS]
    entities = [{"id": e["id"], "name": e["name"], "aliases": e["aliases"], "type": e["type"]}
                for e in story.entities.values()
                if e["type"] != "unknown" and (e["first"] is None or e["first"] <= n)]
    entities.sort(key=lambda e: e["name"].lower())
    arc = book.arc_for(ch)
    unwritten = sorted({c for c in plan if c not in written} | {_default_chapter(book), ch})
    return {"ch": ch, "n": n, "next": _default_chapter(book), "planned": ch in plan, "chapters": unwritten[:600],
            "chapters_total": len(unwritten), "fields": fields, "extra": extra,
            "locked": {k: why for k in FORM_FIELDS if (why := _locked(k, entry.get(k)))}, "entities": entities,
            "threads": [{"id": t["id"], "title": t["title"]} for t in _open_threads(story, n)],
            "hook_types": [str(x) for x in as_list(book.config.get("hook_types"))],
            "payoff_types": [str(x) for x in as_list(book.config.get("payoff_types"))],
            "words_default": book.config.get("words_per_chapter"),
            "arc": {"id": arc["id"], "title": str(arc.get("title") or arc["id"])} if arc else None,
            "bank": [x for x in _bank(book) if not x.get("used")][-BANK_CAP:],
            "generator": planning.find_generator(book), "stamp": store.stamp(planning._plan_path(book)),
            "warnings": _issues(book, story, ch, entry) if ch in plan else []}


@action("planplus.check")
def check(ctx, path: str, ch, values: dict) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    ch = _unwritten(book, ch)
    _, new, changes = _changes(book, story, ch, values)
    return {"ch": ch, "warnings": _issues(book, story, ch, new), "changed": sorted(changes)}


def _build(ctx, path, ch, values) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    ch = _unwritten(book, ch)
    pp = planning._plan_path(book)
    stamp = store.stamp(pp)
    _, new, changes = _changes(book, story, ch, values)
    if not changes:
        raise ValueError("nothing was changed in the form")
    text = _plan_text(book)
    gen = planning.find_generator(book)
    out_text = change_text(text, ch, new, changes)
    return {"ch": ch, "entry": new, "changed": sorted(changes), "generator": gen, "will": "proposal" if gen else "write",
            "stamp": stamp, "mapping": [], "warnings": _issues(book, story, ch, new),
            "diff": planning._diff(text, out_text), "_text": out_text.encode("utf-8"),
            "advice": f"make chapter {ch}'s change there"}


@action("planplus.preview")
def preview(ctx, path: str, ch, values: dict) -> dict:
    out = _build(ctx, path, ch, values)
    del out["_text"], out["entry"], out["advice"]
    return out


@action("planplus.save")
def save(ctx, path: str, ch, values: dict, stamp: str | None = None) -> dict:
    with _LOCK:
        out = _build(ctx, path, ch, values)
        res = planning._commit(ctx, path, out, stamp,
                               {"kind": "chapter", "chapters": [out["ch"]], "entry": out["entry"],
                                "reason": f"chapter plan: ch {out['ch']}"})
        res["ch"] = out["ch"]
        return res


@action("planplus.undo")
def undo(ctx, path: str, version: str, stamp: str) -> dict:
    """Put back the plan as it was before a save, unless the file changed since that save."""
    book = ctx.book(path)
    if planning.find_generator(book):
        raise ValueError("this plan is made by a generator, so the app does not write it")
    pp = planning._plan_path(book)
    data = history.read_bytes(pp, str(version))
    try:
        r = store.safe_write(pp, data, expect_mtime=str(stamp), reason="undo chapter plan")
    except store.Stale:
        raise ValueError("the plan changed since that save, so it was left alone. Version history has the older ones."
                         ) from None
    return {"ok": True, "stamp": r.get("stamp")}


# ---- seed tracker ------------------------------------------------------------------------------------------------
_WORD = re.compile(r"[a-z0-9\u00c0-\u024f']+")
_SMALL = set("""a an and are as at be been but by for from had has have he her his i if in into is it its of off on or
our she so that the their them then there they this to too up was we were what when which who will with would you your
not no one two him me my do does did done can could should""".split())
_TEXTS: dict[str, tuple[tuple, str, list[str]]] = {}


def _words(text: str) -> str:
    t = text.lower().replace("\u2019", "'").replace("\u2018", "'")
    return " " + " ".join(w.strip("'") for w in _WORD.findall(t)) + " "


def _chapter_text(book, p, sig) -> tuple[str, list[str]]:
    """(normalised words of the whole chapter, the chapter's paragraphs), cached by file time and size."""
    hit = _TEXTS.get(str(p))
    if hit and hit[0] == sig:
        return hit[1], hit[2]
    body = loose_chapter(book, int(p.stem))[0] or ""
    paras = re.split(r"\n[ \t]*\n", body.replace("\r", ""))
    whole = _words(body)
    if len(_TEXTS) > 3000:
        _TEXTS.clear()
    _TEXTS[str(p)] = (sig, whole, paras)
    return whole, paras


def find_seed(book, seed: str, start: int, upto: int, sigs: dict) -> tuple[str, int | None]:
    """("found" | "probably" | "no", chapter) for a planted detail, looking in chapters start..upto."""
    phrase = _words(seed)
    if not phrase.strip():
        return "no", None
    content = [f" {w} " for w in dict.fromkeys(phrase.split()) if w not in _SMALL]
    probably = None
    for c, p in book.chapter_files().items():
        if c < start or c > upto:
            continue
        whole, paras = _chapter_text(book, p, sigs.get(os.path.normcase(str(p))))
        if phrase in whole:
            return "found", c
        if probably is None and content and all(w in whole for w in content):
            if any(all(w in para for w in content) for para in map(_words, paras)):
                probably = c
    return ("probably", probably) if probably else ("no", None)


def _chapter_sigs(book) -> dict:
    out = {}
    try:
        with os.scandir(book.chapters_dir) as it:
            for e in it:
                st = e.stat()
                out[os.path.normcase(e.path)] = (st.st_mtime_ns, st.st_size)
    except OSError as exc:
        log_unless_gone("_chapter_sigs", exc)
    return out


def _seed_list(book) -> list[tuple[int, str]]:
    out = []
    for c, p in sorted(book.plan().items()):
        for s in as_list(p.get("seeded_details")):
            if s not in (None, "") and str(s).strip():
                out.append((c, str(s).strip()))
    return list(dict.fromkeys(out))


def _links(book) -> dict:
    d = _dict(store.book_file(book, "seeds")).get("links")
    return {k: v for k, v in d.items() if isinstance(v, dict)} if isinstance(d, dict) else {}


@action("planplus.seeds")
def seeds(ctx, path: str, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    links, sigs = _links(book), _chapter_sigs(book)
    every = _seed_list(book)
    keys = {f"{c}:{_hash(s)}" for c, s in every}
    rows = [(c, s, f"{c}:{_hash(s)}", False) for c, s in every]
    rows += [(v.get("ch"), str(v.get("text") or ""), k, True) for k, v in links.items()
             if k not in keys and isinstance(v.get("ch"), int)]
    rows.sort(key=lambda r: (r[0], r[1]))
    threads = story.threads
    out = []
    for c, text, key, changed in rows[:SEED_CAP]:
        where, found = find_seed(book, text, c, n, sigs)
        link = links.get(key) or {}
        pay_ch = link.get("pay_ch") if isinstance(link.get("pay_ch"), int) else None
        tid = str(link.get("thread") or "")
        t = threads.get(tid)
        at = planning.thread_at(t, n) if t else None
        paid = bool(pay_ch and pay_ch <= n) or bool(at and at["closed"] and at["closed"]["outcome"] == "paid")
        out.append({"key": key, "ch": c, "text": text, "changed": changed, "where": where, "found": found,
                    "later": c > n, "pay_ch": pay_ch, "thread": tid, "thread_title": t["title"] if t else "",
                    "linked": bool(pay_ch or tid), "paid": paid})
    return {"n": n, "rows": out, "total": len(rows),
            "threads": [{"id": t["id"], "title": t["title"]} for t in threads.values() if t["planted"] <= n][-500:]}


@action("planplus.seed_link")
def seed_link(ctx, path: str, key: str, pay_ch=None, thread: str = "") -> dict:
    book, story = ctx.book(path), ctx.story(path)
    key = str(key)
    now = {f"{c}:{_hash(s)}": (c, s) for c, s in _seed_list(book)}
    old = _links(book).get(key)
    if key in now:
        ch, text = now[key]
    elif old and isinstance(old.get("ch"), int):
        ch, text = old["ch"], str(old.get("text") or "")
    else:
        raise ValueError("that planted detail is not in the plan")
    pay = None if pay_ch in (None, "") else _int(pay_ch, "payoff chapter", ch, 100000)
    thread = _str(thread, 200)
    if thread and thread not in story.threads:
        raise ValueError("there is no thread with that id")
    if pay is None and not thread:
        raise ValueError("give a payoff chapter or a thread")

    def upd(d):
        d = d if isinstance(d, dict) else {}
        links = d.get("links") if isinstance(d.get("links"), dict) else {}
        links[key] = {"ch": ch, "text": text, "pay_ch": pay, "thread": thread}
        d["links"] = links
        return d
    store.update(store.book_file(book, "seeds"), upd, {})
    return {"ok": True}


@action("planplus.seed_unlink")
def seed_unlink(ctx, path: str, key: str) -> dict:
    book = ctx.book(path)
    gone = []

    def upd(d):
        d = d if isinstance(d, dict) else {}
        links = d.get("links") if isinstance(d.get("links"), dict) else {}
        gone.append(links.pop(str(key), None))
        d["links"] = links
        return d
    store.update(store.book_file(book, "seeds"), upd, {})
    if not gone[0]:
        raise ValueError("there is no link to remove")
    return {"ok": True}


# ---- scene bank --------------------------------------------------------------------------------------------------
def _bank(book) -> list[dict]:
    d = _dict(store.book_file(book, "scenebank")).get("items")
    out = []
    for x in d if isinstance(d, list) else []:
        if isinstance(x, dict) and x.get("id") and x.get("text"):
            out.append({"id": str(x["id"]), "text": str(x["text"]),
                        "kind": x.get("kind") if x.get("kind") in KINDS else "scene",
                        "tags": [str(t) for t in as_list(x.get("tags"))], "people": [str(t) for t in as_list(x.get("people"))],
                        "arc": str(x.get("arc") or ""), "used": x.get("used") if isinstance(x.get("used"), int) else None,
                        "created": str(x.get("created") or "")})
    return out


def _bank_change(book, fn):
    def upd(d):
        d = d if isinstance(d, dict) else {}
        items = [x for x in (d.get("items") if isinstance(d.get("items"), list) else []) if isinstance(x, dict)]
        d["items"] = fn(items)
        return d
    store.update(store.book_file(book, "scenebank"), upd, {})


@action("planplus.bank")
def bank(ctx, path: str, n: int | None = None) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    n = planning._n(n, book)
    items = _bank(book)[::-1]
    for x in items:
        x["later"] = x["used"] is not None and x["used"] > n       # not shown as of this chapter
        if x["later"]:
            x["used"] = None
    people = [{"id": e["id"], "name": e["name"]} for e in story.entities.values()
              if e["type"] == "character" and (e["first"] is None or e["first"] <= n)]
    people.sort(key=lambda e: e["name"].lower())
    return {"n": n, "items": items, "people": people, "names": _names(story), "kinds": list(KINDS),
            "arcs": [{"id": a["id"], "title": str(a.get("title") or a["id"])} for a in book.outline()["arcs"]
                     if a["chapters"][0] <= max(n, 1) + 100]}


@action("planplus.bank_save")
def bank_save(ctx, path: str, item: dict) -> dict:
    book, story = ctx.book(path), ctx.story(path)
    if not isinstance(item, dict):
        raise ValueError("an entry is an object")
    text = _str(item.get("text"))
    if not text:
        raise ValueError("write something first")
    kind = _str(item.get("kind"), 20) or "scene"
    if kind not in KINDS:
        raise ValueError("the kind is scene, joke, line or image")
    tags = item.get("tags") or []
    tags = tags.split(",") if isinstance(tags, str) else tags
    if not isinstance(tags, list):
        raise ValueError("tags are a list")
    tags = list(dict.fromkeys(t for t in (_str(x, 30) for x in tags) if t))[:12]
    people = item.get("people") or []
    if not isinstance(people, list):
        raise ValueError("people are a list")
    known = _known((e["id"], [e["name"], *e["aliases"]]) for e in story.entities.values())
    people = list(dict.fromkeys(_resolve(_str(x, 100), known) for x in people if _str(x, 100)))[:20]
    arc = _str(item.get("arc"), 100)
    bid = _str(item.get("id"), 40)
    if arc and arc not in {a["id"] for a in book.outline()["arcs"]} and not bid:
        raise ValueError("there is no arc with that id")
    new = {"text": text, "kind": kind, "tags": tags, "people": people, "arc": arc}
    done = []

    def change(items):
        if bid:
            for x in items:
                if x.get("id") == bid:
                    x.update(new)
                    done.append(bid)
        else:
            if len(items) >= BANK_CAP:
                raise ValueError(f"the scene bank holds at most {BANK_CAP} entries")
            done.append(f"s{time.time_ns():x}")
            items.append({"id": done[0], **new, "used": None, "created": time.strftime("%Y-%m-%d %H:%M")})
        return items
    _bank_change(book, change)
    if not done:
        raise ValueError("that entry is gone")
    return {"ok": True, "id": done[0]}


@action("planplus.bank_used")
def bank_used(ctx, path: str, id: str, ch=None) -> dict:
    book = ctx.book(path)
    ch = None if ch in (None, "") else _int(ch, "chapter", 1, 100000)
    done = []

    def change(items):
        for x in items:
            if x.get("id") == id:
                x["used"] = ch
                done.append(1)
        return items
    _bank_change(book, change)
    if not done:
        raise ValueError("that entry is gone")
    return {"ok": True}


@action("planplus.bank_delete")
def bank_delete(ctx, path: str, id: str) -> dict:
    book = ctx.book(path)
    done = []

    def change(items):
        keep = [x for x in items if x.get("id") != id]
        done.append(len(items) - len(keep))
        return keep
    _bank_change(book, change)
    if not done[0]:
        raise ValueError("that entry is gone")
    return {"ok": True}
