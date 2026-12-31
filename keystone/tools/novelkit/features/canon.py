"""Continuity and safe revision: who knows each secret, what changed between two chapters, the passage behind a fact,
problems that can be opened, put off or ignored, the list of chapters to rework and the retcon log.

Everything that shows the story takes the chapter slider `n` and reads a `Story` replayed to it (or lower), so nothing
recorded later can reach the screen. Problems and the two revision lists are about the whole book. Nothing here writes
canon or prose: the only files written are app/problems.json and app/revision.json."""
from __future__ import annotations

import hashlib
import re
import uuid
from datetime import date, datetime

from ..model import DEAD_STATES, READER, Story
from . import _log, action, loose_chapter, store, world
from .editing import flags
from .reading import _u16

STATUSES = ("todo", "working", "done", "checked")
STATES = ("open", "later", "ignored")
GONE_DAYS = 30
_QUOTES = str.maketrans({"‘": "'", "’": "'", "“": '"', "”": '"'})


# ---- shared ----------------------------------------------------------------------------------------------------------
def _int(v, what: str) -> int:
    if isinstance(v, bool):
        raise ValueError(f"{what} must be a number")
    try:
        return int(v)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{what} must be a number") from None


def _line(v, what: str, cap: int = 200, need: bool = True) -> str:
    """One line of typed text, trimmed."""
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise ValueError(f"{what} must be text")
    out = " ".join(v.split())
    if need and not out:
        raise ValueError(f"Write {what} first")
    if len(out) > cap:
        raise ValueError(f"{what} is too long (the limit is {cap} characters)")
    return out


def _text(v, what: str, cap: int = 4000) -> str:
    """Typed text that keeps its line breaks."""
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise ValueError(f"{what} must be text")
    out = v.replace("\r\n", "\n").strip()
    if len(out) > cap:
        raise ValueError(f"{what} is too long (the limit is {cap} characters)")
    return out


def _show(st: Story, v) -> str:
    """A field value in words: ids become names, empty becomes "none"."""
    if v is None or v == "" or v == []:
        return "none"
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, (list, tuple)):
        return ", ".join(_show(st, x) for x in v)
    if isinstance(v, dict):
        return ", ".join(f"{k}: {_show(st, x)}" for k, x in v.items())
    e = st.entities.get(v) if isinstance(v, str) else None
    return e["name"] if e else str(v)


def _name(st: Story, eid) -> str:
    e = st.entities.get(eid)
    return e["name"] if e else str(eid)


# ---- Who knows ---------------------------------------------------------------------------------------------------------
@action("canon.who")
def who(ctx, book: str, n=None) -> dict:
    """Secrets that exist by chapter n, who knows each one and how they learned it, as of chapter n."""
    st, n = world._story_at(ctx, book, n)
    secrets, counts = [], {}
    for s in sorted(st.secrets.values(), key=lambda x: (x["created"], x["id"])):
        if s["created"] > n:
            continue
        public = s["public"] if s["public"] is not None and s["public"] <= n else None
        notes = {}
        for x in s["log"]:
            if x["ch"] <= n:
                notes.setdefault(x["who"], x)
        cells = {}
        for w, ch in s["known_by"].items():
            if ch > n:
                continue
            log = notes.get(w)
            cells[w] = {"ch": ch, "note": log["note"] if log else "",
                        "how": "learns it" if log else "knows it from the moment the secret appears"}
            counts[w] = counts.get(w, 0) + 1
        seen = [x for x in s["reader_log"] if x["ch"] <= n]
        reader = {"state": "hidden", "ch": None, "note": "", "steps": []}
        if seen:
            reader = {"state": seen[-1]["state"], "ch": seen[-1]["ch"], "note": seen[-1]["note"],
                      "steps": [{"ch": x["ch"], "state": x["state"], "note": x["note"]} for x in seen]}
        if public is not None:
            said = next((x["note"] for x in s["log"] if x["who"] == "(public)" and x["ch"] == public), "")
            reader = {**reader, "state": "knows", "ch": reader["ch"] if reader["state"] == "knows" else public,
                      "note": reader["note"] or said.strip()}
        secrets.append({"id": s["id"], "text": s["text"], "created": s["created"], "public": public,
                        "about": list(s["about"]), "reader": reader, "cells": cells})
    chars = []
    for e in st.entities.values():
        if e["id"] == READER:
            continue
        known = counts.get(e["id"], 0)
        here = e["type"] == "character" and e["first"] is not None and e["first"] <= n
        if known or here:
            chars.append({"id": e["id"], "name": e["name"], "count": known})
    chars.sort(key=lambda c: (-c["count"], c["name"].lower(), c["id"]))
    return {"n": n, "secrets": secrets, "chars": chars}


# ---- Changes -----------------------------------------------------------------------------------------------------------
def _day_at(st: Story, n: int):
    for k in sorted((k for k in st.chapters if k <= n), reverse=True):
        d = st.chapters[k].get("day")
        if isinstance(d, (int, float)) and not isinstance(d, bool):
            return d
    return None


def _entity_lines(st: Story, e: dict, a: int, b: int) -> list[dict]:
    """What is different about `e` at chapter b compared with chapter a, from its own history."""
    lines, first_old, last = [], {}, {}
    for h in e["history"]:
        if a < h["ch"] <= b:
            first_old.setdefault(h["field"], h["old"])
            last[h["field"]] = h
    for field, h in last.items():
        old, new = first_old[field], h["new"]
        if old == new:
            continue
        label = field.replace("engine.", "").replace("_", " ")
        lines.append({"kind": "field", "field": field, "ch": h["ch"],
                      "text": f"{label}: {_show(st, old)} → {_show(st, new)}"})
        if field == "status":
            was = str(old or "").lower() in DEAD_STATES
            now = str(new or "").lower() in DEAD_STATES
            if now and not was:
                lines.append({"kind": "death", "ch": h["ch"], "text": "Dies"})
            elif was and not now:
                lines.append({"kind": "death", "ch": h["ch"], "text": "Comes back"})
    for other, entries in e["relationships"].items():
        inside = [r for r in entries if a < r["ch"] <= b]
        if not inside or inside[-1]["a"] != e["id"]:  # listed once, under the first name of the pair
            continue
        before = [r for r in entries if r["ch"] <= a]
        old, new = before[-1]["value"] if before else None, inside[-1]["value"]
        if old != new:
            lines.append({"kind": "relationship", "ch": inside[-1]["ch"],
                          "text": f"with {_name(st, other)}: {_show(st, old)} → {_show(st, new)}"})
    return lines


def _changes(st: Story, a: int, b: int) -> dict:
    groups = []
    for e in st.entities.values():
        if e["id"] == READER:
            continue
        new = e["first"] is not None and a < e["first"] <= b
        lines = _entity_lines(st, e, a, b)
        if new:
            lines.insert(0, {"kind": "new", "ch": e["first"], "text": "Appears for the first time"})
        if lines:
            groups.append({"id": e["id"], "name": e["name"], "type": e["type"], "new": new, "lines": lines})
    rank = {"character": 0, "place": 1}
    groups.sort(key=lambda g: (rank.get(g["type"], 2), g["type"], g["name"].lower()))
    threads = []
    for t in st.threads.values():
        row = {"id": t["id"], "title": t["title"]}
        if a < t["planted"] <= b:
            threads.append({**row, "kind": "opened", "ch": t["planted"], "note": t["note"]})
        for c in t["closures"]:
            if a < c["ch"] <= b and not (c["reopened"] is not None and c["reopened"] <= b):
                threads.append({**row, "kind": "closed", "ch": c["ch"], "note": f"{c['outcome']}: {c['note']}".strip(": ")})
            elif c["reopened"] is not None and a < c["reopened"] <= b and c["ch"] <= a:
                threads.append({**row, "kind": "reopened", "ch": c["reopened"], "note": ""})
    threads.sort(key=lambda x: (x["ch"], x["id"]))
    secrets = []
    for s in st.secrets.values():
        lines = []
        if a < s["created"] <= b:
            lines.append({"ch": s["created"], "text": "New secret"})
        for w, ch in s["known_by"].items():
            if a < ch <= b:
                lines.append({"ch": ch, "text": f"{_name(st, w)} knows it"})
        was = [x for x in s["reader_log"] if x["ch"] <= a]
        now = [x for x in s["reader_log"] if a < x["ch"] <= b]
        if now and now[-1]["state"] != (was[-1]["state"] if was else "hidden"):
            say = {"knows": "The reader knows it", "suspects": "The reader suspects it",
                   "hidden": "Hidden from the reader again"}[now[-1]["state"]]
            lines.append({"ch": now[-1]["ch"], "text": say})
        if s["public"] is not None and a < s["public"] <= b:
            lines.append({"ch": s["public"], "text": "Out in the open"})
        if lines and s["created"] <= b:
            secrets.append({"id": s["id"], "text": s["text"], "lines": sorted(lines, key=lambda x: x["ch"])})
    secrets.sort(key=lambda x: (x["lines"][0]["ch"], x["id"]))
    da, db = _day_at(st, a), _day_at(st, b)
    days = db - da if da is not None and db is not None else None
    return {"groups": groups, "threads": threads, "secrets": secrets, "days": days}


def _as_text(a: int, b: int, d: dict) -> str:
    out = [f"Changes from chapter {a} to chapter {b}"]
    if d["days"] is not None:
        out.append(f"Days passed: {d['days']}")
    for g in d["groups"]:
        out += ["", f"{g['name']} ({g['type']})"]
        out += [f"- {x['text']} (ch {x['ch']})" for x in g["lines"]]
    if d["threads"]:
        out += ["", "Threads"]
        out += [f"- {t['title']}: {t['kind']} (ch {t['ch']})" for t in d["threads"]]
    if d["secrets"]:
        out += ["", "Secrets"]
        out += [f"- {s['text']}: {x['text']} (ch {x['ch']})" for s in d["secrets"] for x in s["lines"]]
    if len(out) <= (2 if d["days"] is not None else 1):
        out += ["", "Nothing changed."]
    return "\n".join(out)


@action("canon.changes")
def changes(ctx, book: str, a=None, b=None, n=None) -> dict:
    """What differs between chapter a and chapter b. Both are held at or below the slider n."""
    top = world._n(n, ctx.story(book).upto)
    b = top if b is None else max(0, min(_int(b, "The second chapter"), top))
    a = max(0, b - 10) if a is None else max(0, min(_int(a, "The first chapter"), top))
    if a > b:
        a, b = b, a
    st, _ = world._story_at(ctx, book, b)
    d = _changes(st, a, b)
    return {"a": a, "b": b, "n": top, "text": _as_text(a, b, d), **d}


# ---- the passage behind a fact ---------------------------------------------------------------------------------------
def _norm(s: str) -> str:
    return " ".join(str(s).translate(_QUOTES).lower().split())


def _stem(w: str) -> str:
    w = w.strip("'")
    if w.endswith("'s"):
        w = w[:-2]
    for suf in ("ing", "ed", "es", "s"):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            return w[:-len(suf)]
    return w


def _words(s: str) -> list[str]:
    return [_stem(w) for w in re.findall(r"[^\W_]+(?:'[^\W_]+)*", _norm(s))
            if len(w) >= 3 and w not in world.STOP]


def find_passage(body: str, text: str, names: list[list[str]]) -> dict:
    """{kind: "exact"|"best"|"none", at: code-point offset of the paragraph, para}. `names` holds, for each person or
    thing the fact is about, the names it goes by. "best" is a guess and is always called one."""
    paras, at = [], 0
    for line in body.split("\n"):
        if line.strip() and not line.lstrip().startswith("#"):
            paras.append((at, line, _norm(line)))
        at += len(line) + 1
    quoted = [q for q in re.findall(r'"([^"]{8,})"', _norm(text))]
    whole = _norm(text).rstrip(".!?")
    for needle in quoted + ([whole] if len(whole) >= 20 else []):
        needle = needle.rstrip(".,!?")
        for start, line, low in paras:
            if needle and needle in low:
                return {"kind": "exact", "at": start, "para": line.strip()}
    pats = [[re.compile(r"(?<!\w)" + re.escape(_norm(x)) + r"(?!\w)") for x in group if _norm(x)] for group in names]
    pats = [g for g in pats if g]
    name_words = {w for group in names for x in group for w in _words(x)}
    words = set(_words(text)) - name_words
    total = len(words) + len(pats)
    best = None
    for start, line, low in paras:
        hit = len(words & set(_words(line)))
        if not hit:
            continue
        score = hit + sum(1 for g in pats if any(p.search(low) for p in g))
        if score >= 2 and score >= 0.4 * total and (best is None or score > best[0]):
            best = (score, start, line)
    if best:
        return {"kind": "best", "at": best[1], "para": best[2].strip()}
    return {"kind": "none", "at": None, "para": ""}


@action("canon.source")
def source(ctx, book: str, ch: int, text: str = "", ids=None) -> dict:
    """Where chapter `ch` says `text` (a fact, change or event about `ids`)."""
    b = ctx.book(book)
    ch = _int(ch, "The chapter")
    if ch < 1:
        raise ValueError("The chapter must be 1 or more")
    text = _text(text, "The note")
    if ids is None:
        ids = []
    if not isinstance(ids, list):
        raise ValueError("The list of names must be a list")
    body, _title, why = loose_chapter(b, ch)
    out = {"ch": ch, "kind": "none", "s": None, "para": "", "written": bool(body)}
    if not body:
        out["why"] = f"Chapter {ch} could not be opened" if why else f"Chapter {ch} has no text yet"
        return out
    st = ctx.story(book)
    names = []
    for eid in ids[:12]:
        e = st.entities.get(str(eid))
        if e:
            names.append([e["name"], *e["aliases"]])
    got = find_passage(body, text, names)
    out.update(kind=got["kind"], para=got["para"][:200])
    if got["at"] is not None:
        out["s"] = _u16(body, got["at"])
    return out


# ---- problems that act -----------------------------------------------------------------------------------------------
def problem_key(code, ch, ref, msg) -> str:
    """The same problem keeps its key from one lint run to the next: counts in the message do not matter."""
    raw = "\x00".join((str(code), str(ch or ""), str(ref or ""), re.sub(r"\d+", "#", " ".join(str(msg).split()))))
    return hashlib.sha1(raw.encode("utf-8", "replace")).hexdigest()[:16]


_PLAN_CODES = ("plan-", "hook-", "payoff-", "turn-", "loss-", "bad-plan", "unknown-hook", "unknown-payoff")


def _target(st: Story, chapters: dict, i) -> dict:
    """Where "Open" goes. Every problem gets somewhere to go."""
    ch = i.ch if isinstance(i.ch, int) and not isinstance(i.ch, bool) and i.ch > 0 else None
    ref = str(i.ref) if i.ref else ""
    code = str(i.code)
    written = ch in chapters if ch else False
    if code.startswith(_PLAN_CODES):  # the Chapter plan screen is for unwritten chapters; a written one shows its plan
        return ({"kind": "chapter" if written else "plan", "ch": ch} if ch else
                {"kind": "view", "view": "Chapters"})
    if code == "load-error":
        return {"kind": "file", "id": ref}
    if ref in st.threads:
        return {"kind": "thread", "id": ref}
    if ref in st.secrets:
        return {"kind": "secret", "id": ref}
    if ref in st.entities:
        if written and code in ("dead-present", "banned-name", "unknown-entity", "time-backward"):
            return {"kind": "chapter", "ch": ch}
        return {"kind": "card", "id": ref}
    if written:
        return {"kind": "chapter", "ch": ch}
    if ch:
        return {"kind": "plan", "ch": ch}
    view = ("Threads" if code.startswith("thread-") else "Secrets" if code.startswith("secret-") else
            "Characters" if code.startswith(("no-", "engine-", "unused-", "absent-", "reserved-", "name-", "banned-"))
            else "Chapters")
    return {"kind": "view", "view": view}


def _problem_file(book):
    return store.book_file(book, "problems")


def _days_since(day: str) -> int:
    try:
        return (date.today() - date.fromisoformat(str(day))).days
    except ValueError:
        return 0


def _tidy(saved: dict, live: set) -> dict:
    """Forget a put-off problem that lint has not reported for GONE_DAYS days."""
    out = {}
    for k, v in saved.items():
        if not isinstance(v, dict) or v.get("state") not in ("later", "ignored"):
            continue
        if k in live:
            v = {x: y for x, y in v.items() if x != "gone"}
        elif not v.get("gone"):
            v = {**v, "gone": date.today().isoformat()}
        elif _days_since(v["gone"]) > GONE_DAYS:
            continue
        out[k] = v
    return out


@action("canon.problems")
def problems(ctx, book: str) -> dict:
    b = ctx.book(book)
    st = ctx.story(book)
    chapters = b.chapter_files()
    path = _problem_file(b)
    issues = [(problem_key(i.code, i.ch, i.ref, i.msg), i) for i in ctx.issues(book)]
    live = {k for k, _ in issues}
    saved = store.read(path, {})
    saved = saved if isinstance(saved, dict) else {}
    tidy = _tidy(saved, live)
    if tidy != saved:
        saved = store.update(path, lambda cur: _tidy(cur if isinstance(cur, dict) else {}, live), {})
    rows, counts = [], dict.fromkeys(STATES, 0)
    for key, i in issues:
        kept = saved.get(key) or {}
        state = kept.get("state", "open")
        counts[state] += 1
        ch = i.ch if isinstance(i.ch, int) else None
        rows.append({"key": key, "level": i.level, "code": i.code, "msg": i.msg, "ch": ch, "ref": i.ref,
                     "state": state, "reason": kept.get("reason", ""), "target": _target(st, chapters, i),
                     "rework": ch if ch in chapters else None})
    return {"rows": rows, "counts": counts}


@action("canon.problem_set")
def problem_set(ctx, book: str, key: str, state: str, reason: str = "") -> dict:
    """Put a problem off ("later"), ignore it with a reason, or bring it back ("open")."""
    b = ctx.book(book)
    if state not in STATES:
        raise ValueError("Choose Open, Later or Ignored")
    reason = _line(reason, "a reason", need=state == "ignored")
    live = {problem_key(i.code, i.ch, i.ref, i.msg) for i in ctx.issues(book)}
    key = str(key)
    if key not in live:
        raise ValueError("That problem is no longer in the list. Press Refresh")

    def change(cur):
        cur = dict(cur) if isinstance(cur, dict) else {}
        if state == "open":
            cur.pop(key, None)
        else:
            cur[key] = {"state": state, "reason": reason if state == "ignored" else "",
                        "at": date.today().isoformat()}
        return cur

    store.update(_problem_file(b), change, {})
    return {"ok": True}


# ---- chapters to rework and the retcon log ---------------------------------------------------------------------------
def _rev_file(book):
    return store.book_file(book, "revision")


def _clean(data) -> dict:
    data = data if isinstance(data, dict) else {}
    items = [x for x in data.get("items") or [] if isinstance(x, dict) and x.get("id")
             and isinstance(x.get("ch"), int) and x.get("status") in STATUSES]
    retcons = [x for x in data.get("retcons") or [] if isinstance(x, dict) and x.get("id")]
    return {"items": items, "retcons": retcons}


def _edit(book, fn) -> None:
    def change(cur):
        data = _clean(cur)
        fn(data)
        return data

    store.update(_rev_file(book), change, {})


def _find(rows: list, rid) -> dict:
    for x in rows:
        if x["id"] == str(rid):
            return x
    raise ValueError("That entry is gone. Press Refresh")


def _published_edits(book) -> list[dict]:
    """Chapters with a publish date whose file (or in-app edit) is newer than that date."""
    cal = store.read(store.book_file(book, "calendar"), {})
    pub = cal.get("published") if isinstance(cal, dict) else None
    if not isinstance(pub, dict):
        return []
    files, marks, out = book.chapter_files(), {f["n"]: f.get("at", "") for f in flags(book)}, []
    for k, day in pub.items():
        try:
            n, day = int(k), date.fromisoformat(str(day)[:10]).isoformat()
            changed = datetime.fromtimestamp(files[n].stat().st_mtime).date().isoformat()
        except (ValueError, KeyError, OverflowError):   # no date, or a chapter that is not there any more
            continue
        except OSError as exc:
            _log(f"_published_edits, chapter {k}: {exc}")
            continue
        changed = max(changed, str(marks.get(n, ""))[:10])
        if changed > day:
            out.append({"n": n, "published": day, "edited": changed})
    return sorted(out, key=lambda x: x["n"])


@action("canon.revision")
def revision(ctx, book: str) -> dict:
    b = ctx.book(book)
    data = _clean(store.read(_rev_file(b), {}))
    files = b.chapter_files()
    changed = {f["n"] for f in flags(b)}
    st = ctx.story(book)
    items = [{**x, "title": str((st.chapters.get(x["ch"]) or {}).get("title") or ""),
              "changed": x["ch"] in changed, "written": x["ch"] in files} for x in data["items"]]
    done = sum(x["status"] in ("done", "checked") for x in items)
    logged = {c.get("n") for r in data["retcons"] for c in r.get("chapters") or []}
    return {"items": items, "done": done, "total": len(items), "chapters": sorted(files),
            "retcons": data["retcons"], "suggest": [s for s in _published_edits(b) if s["n"] not in logged],
            "today": date.today().isoformat()}


@action("canon.revision_add")
def revision_add(ctx, book: str, ch: int, reason: str) -> dict:
    b = ctx.book(book)
    ch = _int(ch, "The chapter")
    reason = _line(reason, "why it needs work", cap=400)
    if ch not in b.chapter_files():
        raise ValueError(f"Chapter {ch} has no text to rework")
    had = []

    def add(data):
        for x in data["items"]:
            if x["ch"] == ch and x["status"] in ("todo", "working"):
                had.append(True)
                if reason not in x["reason"]:
                    x["reason"] = (x["reason"] + "; " + reason)[:1000]
                return
        data["items"].append({"id": uuid.uuid4().hex[:10], "ch": ch, "reason": reason, "status": "todo", "note": "",
                              "added": date.today().isoformat()})

    _edit(b, add)
    return {"ok": True, "already": bool(had)}


@action("canon.revision_set")
def revision_set(ctx, book: str, id: str, status: str | None = None, note: str | None = None) -> dict:
    b = ctx.book(book)
    if status is not None and status not in STATUSES:
        raise ValueError("Unknown status")
    if note is not None:
        note = _text(note, "The note")

    def change(data):
        x = _find(data["items"], id)
        if status is not None:
            x["status"] = status
        if note is not None:
            x["note"] = note

    _edit(b, change)
    return {"ok": True}


@action("canon.revision_move")
def revision_move(ctx, book: str, id: str, to: int) -> dict:
    b = ctx.book(book)
    to = _int(to, "The place in the list")

    def move(data):
        x = _find(data["items"], id)
        data["items"].remove(x)
        data["items"].insert(max(0, min(to, len(data["items"]))), x)

    _edit(b, move)
    return {"ok": True}


@action("canon.revision_remove")
def revision_remove(ctx, book: str, id: str) -> dict:
    b = ctx.book(book)
    _edit(b, lambda data: data["items"].remove(_find(data["items"], id)))
    return {"ok": True}


def _chapter_list(v) -> list[int]:
    """"3, 7-9" -> [3, 7, 8, 9]."""
    v = _line(v, "the chapters", cap=400, need=False)
    out = set()
    for part in filter(None, (p.strip() for p in v.split(","))):
        m = re.fullmatch(r"(\d{1,6})(?:\s*-\s*(\d{1,6}))?", part)
        lo, hi = (int(m[1]), int(m[2] or m[1])) if m else (0, 0)
        if not 1 <= lo <= hi or hi - lo > 500:
            raise ValueError(f"\"{part}\" is not a chapter number or a range like 3-7")
        out.update(range(lo, hi + 1))
    if len(out) > 1000:
        raise ValueError("That is too many chapters for one entry")
    return sorted(out)


@action("canon.retcon_save")
def retcon_save(ctx, book: str, what: str, why: str = "", day: str = "", chapters: str = "", note: str = "",
                id: str | None = None) -> dict:
    """Log (or change) a fix made after readers saw it. Ticks on chapters that stay in the list are kept."""
    b = ctx.book(book)
    what = _line(what, "what changed", cap=400)
    why = _text(why, "The reason")
    note = _text(note, "The note to readers")
    day = _line(day, "the date", need=False) or date.today().isoformat()
    try:
        day = date.fromisoformat(day).isoformat()
    except ValueError:
        raise ValueError("Write the date like 2026-12-22") from None
    nums = _chapter_list(chapters)
    new_id = str(id) if id else uuid.uuid4().hex[:10]

    def save(data):
        old = _find(data["retcons"], id) if id else None
        ticks = {c.get("n"): bool(c.get("done")) for c in (old or {}).get("chapters") or []}
        row = {"id": new_id, "what": what, "why": why, "date": day, "note": note,
               "chapters": [{"n": x, "done": ticks.get(x, False)} for x in nums]}
        if old:
            data["retcons"][data["retcons"].index(old)] = row
        else:
            data["retcons"].insert(0, row)

    _edit(b, save)
    return {"ok": True, "id": new_id}


@action("canon.retcon_tick")
def retcon_tick(ctx, book: str, id: str, ch: int, done: bool) -> dict:
    b = ctx.book(book)
    ch = _int(ch, "The chapter")

    def tick(data):
        for c in _find(data["retcons"], id).get("chapters") or []:
            if c.get("n") == ch:
                c["done"] = bool(done)
                return
        raise ValueError(f"Chapter {ch} is not in that entry")

    _edit(b, tick)
    return {"ok": True}


@action("canon.retcon_remove")
def retcon_remove(ctx, book: str, id: str) -> dict:
    b = ctx.book(book)
    _edit(b, lambda data: data["retcons"].remove(_find(data["retcons"], id)))
    return {"ok": True}
