"""Release and reader pages (batch E): the publishing run, kept published texts, author notes, calendar breaks and the
reserve what-if, "Story so far", the glossary and the e-book extras.

Actions
  release.state, release.open_site                                  (publishing run; opens a saved link only, on click)
  release.keep, release.diff                                        (the exact published text -> app/published/NNNN.json)
  release.notes, release.note_save, release.note_delete, release.note_fill   (appdata/authornotes.json)
  release.break_add, release.break_remove, release.whatif           (calendar breaks; the what-if writes nothing)
  release.story, release.glossary, release.tick, release.save_page, release.extras_info

Rules: nothing is ever posted or signed in anywhere. The reader pages and e-book extras use only what is known by the
chosen chapter: rollups that end at or before it, summaries of chapters up to it, names that appear in the text up to it
and fields a fact file dated by then. Card text, aliases, tags, starting values and the engine are never used.
"""
from __future__ import annotations

import datetime as dt
import difflib
import hashlib
import html
import io
import os
import re
import uuid
from pathlib import Path

from . import _log, log_unless_gone, action, publishing as P, store
from .settings import load as load_settings
from .. import window
from ..model import Story

KEEP_DIR = "published"
BEHIND_SHOWN = 50
NOTKEPT_SHOWN = 200
MAX_NOTES = 100
MAX_BREAKS = 20
ROLE_FIELDS = ("role", "rank", "realm", "title", "position", "occupation", "job", "class", "level")
RANK_FIELDS = ("rank", "realm")
SECTIONS = [("character", "People"), ("place", "Places"), ("faction", "Groups"), ("rank", "Ranks"),
            ("item", "Items"), ("system", "Systems"), ("concept", "Terms")]
TYPE_LABEL = {"character": "Character", "place": "Place", "faction": "Group", "item": "Item", "system": "System",
              "concept": "Term"}


# ------------------------------------------------------------------------------------------------- small helpers
def _upto(bk, upto, n) -> int:
    """The chapter a page stops at: never past the last written chapter or the as-of slider."""
    nums = P._chapters(bk, n)
    if not nums:
        return 0
    if upto in (None, ""):
        return nums[-1]
    u = int(upto)
    have = [c for c in nums if c <= u]
    return have[-1] if have else 0


def _norm(s: str) -> str:
    return " ".join(str(s).split())


def _keep_path(bk, n: int) -> Path:
    return store.check(Path(bk.path) / "app" / KEEP_DIR / f"{n:04d}.json")


def _sigs(folders) -> dict[str, str]:
    """{file path: mtime and size} for every file in the folders, one listing each (a stat per file is slow here)."""
    out = {}
    for folder in folders:
        try:
            with os.scandir(folder) as it:
                for e in it:
                    st = e.stat()
                    out[os.path.normcase(e.path)] = f"{st.st_mtime_ns}:{st.st_size}"
        except OSError as exc:
            log_unless_gone("_sigs", exc)
    return out


def _chapter_sigs(bk) -> dict[int, tuple[str, str]]:
    """{chapter: (path, mtime and size)}."""
    files = bk.chapter_files()
    sigs = _sigs({p.parent for p in files.values()})
    return {c: (str(p), sigs.get(os.path.normcase(str(p)), "")) for c, p in files.items()}


def _kept_sigs(bk) -> dict[int, str]:
    out = {}
    for path, sig in _sigs([Path(bk.path) / "app" / KEEP_DIR]).items():
        name = os.path.basename(path)
        if name.endswith(".json") and name[:-5].isdigit():
            out[int(name[:-5])] = sig
    return out


def _pubset(bk) -> dict[int, str]:
    """Every chapter that is out on any site."""
    return {int(k): v for k, v in P._cal_data(bk)["out"].items()}


# ------------------------------------------------------------------------------------------- kept published texts
def _exact(bk, c: int) -> tuple[str, str, str]:
    """(title, body, hash) of a chapter as it is on disk now."""
    title, body = P._title_of(bk, c, strict=True), bk.chapter_body(c)
    return title, body, hashlib.sha256((title + "\n" + body).encode("utf-8")).hexdigest()


def keep_published(bk, chapters, date: str | None = None) -> dict:
    """Keep the exact text of each chapter as the one that is on the site. Returns {kept, failed}."""
    days = _pubset(bk)
    kept, failed = [], []
    for c in sorted(set(chapters)):
        try:
            if c not in bk.chapter_files():
                raise ValueError("no such chapter")
            title, body, digest = _exact(bk, c)
            store.write(_keep_path(bk, c), {
                "n": c, "title": title, "body": body, "date": date or days.get(c) or "",
                "hash": digest})
            kept.append(c)
        except Exception:
            _log()
            failed.append(c)
    return {"kept": kept, "failed": failed}


def _kept(bk, n: int) -> dict | None:
    d = store.read(_keep_path(bk, n), None)
    if isinstance(d, dict) and isinstance(d.get("body"), str):
        return d
    return None


def _words_changed(old: str, new: str) -> int:
    a, b = old.split(), new.split()
    m = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return sum(max(i2 - i1, j2 - j1) for op, i1, i2, j1, j2 in m.get_opcodes() if op != "equal")


_BEHIND: dict[tuple, dict | None] = {}  # (book, chapter, chapter stamp, kept stamp) -> row or None (same text)


def _behind_row(bk, c: int, chapter_sig: str, kept_sig: str) -> dict | None:
    key = (str(bk.path), c, chapter_sig, kept_sig)
    if key in _BEHIND:
        return _BEHIND[key]
    kept = _kept(bk, c)
    row = None
    if kept:
        try:
            title, body = P._title_of(bk, c, strict=True), bk.chapter_body(c)
        except Exception as exc:
            return {"n": c, "title": "", "words": 0, "title_changed": False, "error": str(exc)}
        old_title = str(kept.get("title") or "")
        if _norm(title) != _norm(old_title) or _norm(body) != _norm(kept["body"]):
            row = {"n": c, "title": title, "words": _words_changed(kept["body"], body),
                   "title_changed": _norm(title) != _norm(old_title), "old_title": old_title,
                   "kept_on": str(kept.get("date") or "")}
    if len(_BEHIND) > 20000:
        _BEHIND.clear()
    _BEHIND[key] = row
    return row


@action("release.keep")
def keep(ctx, book: str, chapters: list | None = None, n: int | None = None) -> dict:
    """Keep today's text as the published one. Without `chapters`: every published chapter that has no kept text."""
    bk = ctx.book(book)
    pub = _pubset(bk)
    if chapters is None:
        have = _kept_sigs(bk)
        want = [c for c in P._chapters(bk, n) if c in pub and c not in have]
    else:
        want = [int(c) for c in chapters]
        for c in want:
            if c not in pub:
                raise ValueError(f"chapter {c} is not marked published")
    if not want:
        raise ValueError("there is no published chapter without a kept text")
    out = keep_published(bk, want)
    if out["failed"] and not out["kept"]:
        raise ValueError(f"the text of chapter {out['failed'][0]} could not be read, so nothing was kept")
    return out


@action("release.diff")
def diff(ctx, book: str, chapter: int) -> dict:
    bk = ctx.book(book)
    chapter = int(chapter)
    kept = _kept(bk, chapter)
    if not kept:
        raise ValueError(f"no published text is kept for chapter {chapter}")
    old = (str(kept.get("title") or "") + "\n\n" + kept["body"]).splitlines()
    new = (P._title_of(bk, chapter, strict=True) + "\n\n" + bk.chapter_body(chapter)).splitlines()
    lines = list(difflib.unified_diff(old, new, "published", "now", lineterm="", n=1))
    return {"lines": lines[:2000], "cut": len(lines) > 2000,
            "added": sum(1 for x in lines if x.startswith("+") and not x.startswith("+++")),
            "removed": sum(1 for x in lines if x.startswith("-") and not x.startswith("---"))}


# ----------------------------------------------------------------------------------------------- publishing run
@action("release.state")
def state(ctx, book: str, n: int | None = None, now: str | None = None, site: str = "") -> dict:
    bk = ctx.book(book)
    cal = P.calendar_state(bk, n, None, now, P.open_site(bk, site))
    pub = _pubset(bk)
    nums = P._chapters(bk, n)
    nxt = None
    todo = cal["unpublished"]
    if todo:
        c = todo[0]
        slot = next((s for s in ((cal.get("plan") or {}).get("slots") or []) if c in s["chapters"]), None)
        notes = P._book_notes(bk)["chapters"].get(str(c)) or {}
        title = P._title_of(bk, c)
        try:
            text = P.platform_text(bk, c, "plain", False)
            err, shown = "", _exact(bk, c)[2]
        except Exception as exc:
            text, err, shown = "", str(exc), ""
        nxt = {"n": c, "title": title, "copy_title": title or f"Chapter {c}", "text": text, "error": err, "shown": shown,
               "note": str(notes.get("author_note") or ""), "date": slot["date"] if slot else "",
               "time": slot["time"] if slot else "", "words": len(text.split())}
    behind, notkept = [], []
    have, sigs = _kept_sigs(bk), _chapter_sigs(bk)
    for c in nums:
        if c not in pub:
            continue
        if c not in have:
            notkept.append(c)
            continue
        row = _behind_row(bk, c, sigs.get(c, ("", ""))[1], have[c])
        if row:
            behind.append(row)
    links = [{"platform": x["platform"], "url": x["url"]} for x in P.links(ctx, book)["links"] if x["ok"]]
    return {"n": n, "next": nxt, "left": cal["reserve"], "written": len(nums), "links": links,
            "site": cal["site"], "sites": [{"key": s["key"], "name": s["name"]} for s in cal["sites"]],
            "behind": behind[:BEHIND_SHOWN], "behind_total": len(behind),
            "not_kept": notkept[:NOTKEPT_SHOWN], "not_kept_total": len(notkept),
            "published": sum(1 for c in nums if c in pub), "notes": _notes(),
            "empty": cal.get("empty") if nums else P.none_yet(bk, n, "No chapters are written yet. Write a chapter and it appears here, ready to publish.")}


@action("release.open_site")
def open_site(ctx, book: str, url: str) -> dict:
    """Open one of the book's saved links in the default browser. Only a saved link that passes the link rules."""
    saved = next((x for x in P.links(ctx, book)["links"] if x["ok"] and x["url"] == url), None)
    if not saved:
        raise ValueError("only a link saved in Links can be opened")
    if ctx.dry:
        return {"ok": True, "dry": True, "url": saved["url"]}
    window.open_outside(saved["url"])
    return {"ok": True, "url": saved["url"]}


# ----------------------------------------------------------------------------------------------- author notes
def _notes() -> list[dict]:
    d = store.read(store.global_file("authornotes"), {})
    lst = d.get("notes") if isinstance(d, dict) else None
    return [{"id": str(x["id"]), "name": str(x.get("name") or ""), "text": str(x.get("text") or "")}
            for x in (lst if isinstance(lst, list) else []) if isinstance(x, dict) and x.get("id")]


@action("release.notes")
def notes(ctx) -> dict:
    return {"notes": _notes()}


@action("release.note_save")
def note_save(ctx, name: str, text: str, id: str = "") -> dict:
    name, text = P._s(name, 80, "name"), P._s(text, 3000, "note")
    if not name:
        raise ValueError("give the note a name")
    if not text:
        raise ValueError("write the note first")
    nid = str(id or "") or uuid.uuid4().hex[:8]

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get("notes") if isinstance(cur.get("notes"), list) else []
        old = next((x for x in lst if isinstance(x, dict) and x.get("id") == nid), None)
        if old:
            old.update(name=name, text=text)
        elif id:
            raise ValueError("that note is no longer in the list")
        elif len(lst) >= MAX_NOTES:
            raise ValueError(f"the library holds up to {MAX_NOTES} notes")
        else:
            lst.append({"id": nid, "name": name, "text": text})
        cur["notes"] = lst
        return cur
    store.update(store.global_file("authornotes"), apply, {})
    return {"notes": _notes(), "id": nid}


@action("release.note_delete")
def note_delete(ctx, id: str) -> dict:
    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get("notes") if isinstance(cur.get("notes"), list) else []
        cur["notes"] = [x for x in lst if not (isinstance(x, dict) and x.get("id") == id)]
        return cur
    store.update(store.global_file("authornotes"), apply, {})
    return {"notes": _notes()}


_BLANK = re.compile(r"\{(chapter|title|next_date|next_title|recap)\}")


@action("release.note_fill")
def note_fill(ctx, book: str, chapter: int, id: str, n: int | None = None, now: str | None = None, site: str = "") -> dict:
    """The library note with its blanks filled for this chapter. Saves nothing."""
    bk = ctx.book(book)
    chapter = int(chapter)
    nums = bk.chapter_numbers()
    if chapter not in nums:
        raise ValueError(f"chapter {chapter} does not exist")
    note = next((x for x in _notes() if x["id"] == id), None)
    if not note:
        raise ValueError("that note is no longer in the list")
    after = next((c for c in nums if c > chapter), None)
    before = next((c for c in reversed(nums) if c < chapter), None)
    values = {"chapter": str(chapter), "title": P._title_of(bk, chapter),
              "next_title": P._title_of(bk, after) if after else "", "next_date": "", "recap": ""}
    if after:
        cal = P.calendar_state(bk, None, None, now, site)
        slot = next((s for s in ((cal.get("plan") or {}).get("slots") or []) if after in s["chapters"]), None)
        values["next_date"] = slot["date"] if slot else ""
    if before and "{recap}" in note["text"]:  # the chapter before, never this one or later
        f = bk.facts().get(before) or {}
        values["recap"] = _first_sentences(str(f.get("summary") or ""), 2)
    missing = []

    def sub(m):
        v = values[m.group(1)]
        if not v:
            missing.append(m.group(1))
            return m.group(0)
        return v
    text = _BLANK.sub(sub, note["text"])
    return {"text": text[:3000], "missing": sorted(set(missing))}


# ------------------------------------------------------------------------------------ calendar breaks and what-if
@action("release.break_add")
def break_add(ctx, book: str, start: str, end: str, reason: str = "", n: int | None = None,
              now: str | None = None, site: str = "", only: bool = False) -> dict:
    """Add a break for every schedule, or with `only` for the `site` set apart that is on screen."""
    bk = ctx.book(book)
    if only and site not in P._cal_data(bk)["sites"]:
        raise ValueError("that site does not have its own schedule any more; reopen the view")
    start = P._date(start, "from date", allow_empty=False)
    end = P._date(end, "to date", allow_empty=False)
    days = (dt.date.fromisoformat(end) - dt.date.fromisoformat(start)).days
    if days < 0:
        raise ValueError("the break ends before it starts")
    if days > 731:
        raise ValueError("a break is at most two years")
    item = {"id": uuid.uuid4().hex[:8], "from": start, "to": end, "reason": P._s(reason, 120, "reason"),
            **({"site": site} if only else {})}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get("breaks") if isinstance(cur.get("breaks"), list) else []
        if len(lst) >= MAX_BREAKS:
            raise ValueError(f"up to {MAX_BREAKS} breaks; remove an old one first")
        cur["breaks"] = lst + [item]
        return cur
    store.update(P._bf(bk, "calendar"), apply, {})
    return P.calendar_state(bk, n, None, now, site)


@action("release.break_remove")
def break_remove(ctx, book: str, id: str, n: int | None = None, now: str | None = None, site: str = "") -> dict:
    bk = ctx.book(book)

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get("breaks") if isinstance(cur.get("breaks"), list) else []
        cur["breaks"] = [x for x in lst if not (isinstance(x, dict) and x.get("id") == id)]
        return cur
    store.update(P._bf(bk, "calendar"), apply, {})
    return P.calendar_state(bk, n, None, now, site)


_HORIZON = 3 * 366


def _runs_out(reserve: int, pattern: dict, breaks: list, today: dt.date, per_week: float, weeks_off: int,
              done_today: int) -> str | None:
    """The first release day with too few chapters, or None within three years. Pure."""
    supply = float(reserve)
    for i in range(_HORIZON):
        d = today + dt.timedelta(days=i)
        if i >= weeks_off * 7:
            supply += per_week / 7
        if d.weekday() not in pattern["days"] or P.in_break(breaks, d):
            continue
        need = max(0, pattern["per_day"] - done_today) if i == 0 else pattern["per_day"]
        if supply + 1e-9 < need:
            return d.isoformat()
        supply -= need
    return None


@action("release.whatif")
def whatif(ctx, book: str, per_week: float = 0, weeks_off: int = 0, until: str = "", n: int | None = None,
           now: str | None = None, site: str = "") -> dict:
    """What the reserve does if you write `per_week` chapters a week after `weeks_off` weeks off. Writes nothing."""
    bk = ctx.book(book)
    per_week, weeks_off = float(per_week), int(weeks_off)
    if not 0 <= per_week <= 100:
        raise ValueError("chapters a week is 0 to 100")
    if not 0 <= weeks_off <= 52:
        raise ValueError("weeks off is 0 to 52")
    until = P._date(until, "date")
    cal = P.calendar_state(bk, n, None, now, site)
    if not cal["pattern"]:
        return {"empty": "Set a schedule first. The what-if works from your release days."}
    if not cal["written"]:
        return {"empty": cal.get("empty") or "No chapters are written yet."}
    today = P._now(now).date()
    done = P.done_today(P.site_view(P._cal_data(bk), site), today)
    args = (cal["reserve"], cal["pattern"], cal["breaks"], today)
    out = {"reserve": cal["reserve"], "runs_out": _runs_out(*args, per_week, weeks_off, done), "until": until,
           "need": None}
    if until:
        if dt.date.fromisoformat(until) < today:
            raise ValueError("pick a date from today on")
        if (dt.date.fromisoformat(until) - today).days >= _HORIZON:
            raise ValueError("pick a date within three years")
        for w in range(0, 141):
            ro = _runs_out(*args, w, weeks_off, done)
            if ro is None or ro > until:
                out["need"] = w
                break
        else:
            out["first_gap"] = _runs_out(*args, 140, weeks_off, done)
    return out


# ------------------------------------------------------------------------------------------------ story so far
_SENT = re.compile(r"(?<=[.!?])[\"'\u201d\u2019)]*\s+(?=\S)")


def _first_sentences(text: str, count: int) -> str:
    text = _norm(text)
    ends = [m.end() for m in _SENT.finditer(text)]
    return text if len(ends) < count else text[:ends[count - 1]].strip()


def _rollup_text(text: str) -> str:
    """A rollup file without its markdown headings."""
    return "\n".join(x for x in text.splitlines() if not x.lstrip().startswith("#")).strip()


def recap(bk, upto: int, short: bool) -> dict:
    """Volume, arc, chunk and chapter summaries up to `upto` (longest first). A rollup is used only when it ends at or
    before `upto`, so nothing later gets in."""
    blocks, covered = [], set()

    def rollup(kind, key, s, e, label):
        if e > upto or set(range(s, e + 1)) <= covered:
            return
        text = bk.summary(kind, key)
        text = _rollup_text(text) if text else ""
        if not text:
            return
        covered.update(range(s, e + 1))
        blocks.append({"from": s, "to": e, "label": label, "text": _first_sentences(text, 2) if short else text})

    for v in bk.outline()["volumes"]:
        r = v.get("chapters")
        if r and all(isinstance(x, int) for x in r):
            rollup("volume", v["n"], r[0], r[1], f"Volume {v['n']}" + (f": {v['title']}" if v.get("title") else ""))
    for a in bk.outline()["arcs"]:
        s, e = a["chapters"]
        rollup("arc", a["id"], s, e, str(a.get("title") or f"Chapters {s} to {e}"))
    for s, e in bk.chunks():
        rollup("chunk", f"{s:04d}-{e:04d}", s, e, f"Chapters {s} to {e}")
    facts, missing = bk.facts(), []
    for c in bk.chapter_numbers():
        if c > upto or c in covered:
            continue
        text = _norm(str((facts.get(c) or {}).get("summary") or ""))
        if not text:
            missing.append(c)
            continue
        title = P._title_of(bk, c)
        blocks.append({"from": c, "to": c, "label": P._heading(c, title),
                       "text": _first_sentences(text, 1) if short else text})
    blocks.sort(key=lambda b: (b["from"], b["to"]))
    return {"blocks": blocks, "missing": missing}


def _recap_text(bk, upto: int, blocks: list, md: bool = False) -> str:
    head = f"{bk.title}: the story so far, up to chapter {upto}"
    parts = [("# " if md else "") + head]
    for b in blocks:
        parts.append(("## " if md else "") + b["label"])
        parts.append(b["text"])
    return "\n\n".join(parts) + "\n"


@action("release.story")
def story(ctx, book: str, upto: int | None = None, length: str = "full", n: int | None = None) -> dict:
    bk = ctx.book(book)
    if length not in ("short", "full"):
        raise ValueError("length is short or full")
    top = _upto(bk, None, n)
    at = _upto(bk, upto, n)
    r = recap(bk, at, length == "short") if at else {"blocks": [], "missing": []}
    out = {"upto": at, "last": top, "length": length, "n": n, "blocks": r["blocks"], "missing": r["missing"][:50],
           "missing_total": len(r["missing"]), "text": _recap_text(bk, at, r["blocks"]) if r["blocks"] else "",
           "empty": None}
    if not r["blocks"]:
        out["empty"] = ("Nothing to recap yet. A recap is made from chapter summaries (written when a chapter is "
                        "ingested) and rollups.")
    return out


# ---------------------------------------------------------------------------------------------------- glossary
_TEXT: dict[str, tuple[str, str, frozenset]] = {}  # chapter path -> (stamp, lower-case title and text, its words)
_WORD = re.compile(r"\w+")


def _chapter_low(bk, c: int, path: str, sig: str) -> tuple[str, frozenset]:
    hit = _TEXT.get(path)
    if hit and hit[0] == sig:
        return hit[1], hit[2]
    try:
        text = (P._title_of(bk, c) + "\n" + bk.chapter_body(c)).lower().replace("\u2019", "'")
    except Exception:  # unreadable: its names are not proven, so they stay unticked
        _log()
        return "", frozenset()
    words = frozenset(_WORD.findall(text))
    if len(_TEXT) > 5000:
        _TEXT.clear()
    _TEXT[path] = (sig, text, words)
    return text, words


def _in_text(needle: str, text: str) -> bool:
    i = text.find(needle)
    while i >= 0:
        j = i + len(needle)
        if (i == 0 or not text[i - 1].isalnum()) and (j >= len(text) or not text[j].isalnum()):
            return True
        i = text.find(needle, i + 1)
    return False


def names_in_text(bk, names, upto: int) -> set[str]:
    """Which of `names` appear, as whole words, in the chapters up to `upto`."""
    left: dict[str, list] = {}
    for x in names:
        low = _norm(x).lower().replace("\u2019", "'")
        low = low[4:] if low.startswith("the ") else low
        if low:
            left.setdefault(low, []).append(x)
    index: dict[str, set] = {}  # last word of a name -> names; only a chapter with all of a name's words can hold it
    need = {low: frozenset(_WORD.findall(low)) for low in left}
    for low in left:
        w = _WORD.findall(low)
        index.setdefault(w[-1] if w else "", set()).add(low)
    found = set()
    sigs = _chapter_sigs(bk)
    for c in bk.chapter_numbers():
        if c > upto or not left:
            break
        text, words = _chapter_low(bk, c, *sigs[c])
        for word in (index.keys() & words) | (index.keys() & {""}):
            for low in [k for k in index[word] if need[k] <= words and _in_text(k, text)]:
                index[word].discard(low)
                found.update(left.pop(low, ()))
    return found


def _ticks(bk) -> dict:
    d = store.read(P._bf(bk, "release"), {})
    g = d.get("glossary") if isinstance(d, dict) else None
    return {str(k): bool(v) for k, v in g.items()} if isinstance(g, dict) else {}


def glossary_rows(bk, upto: int) -> list[dict]:
    """Every name known by chapter `upto`, each with a line built only from dated data. `in` is the tick: on when the
    name is in the text up to then, unless you changed it."""
    if not upto:
        return []
    s = Story(bk, upto=upto)
    ents = [e for e in s.entities.values() if e["type"] != "unknown" and e["first"] is not None and e["first"] <= upto
            and e["id"] != "reader"]
    ranks = {}
    # anything tied to a secret the reader does not have yet gets no details
    guarded = {a for sec in s.secrets.values() if sec.get("reader") != "knows" for a in sec["about"]}
    seen = names_in_text(bk, [e["name"] for e in ents], upto)
    by_id = {e["id"]: e for e in ents}
    ticks, rows = _ticks(bk), []

    def value(v):
        if isinstance(v, bool) or not isinstance(v, (str, int, float)):
            return ""
        if isinstance(v, str) and v in s.entities:
            other = by_id.get(v)
            return other["name"] if other and other["name"] in seen else ""
        text = str(v).strip()
        return "" if len(text) > 60 or "\n" in text else text

    for e in ents:
        latest = {}
        for h in e["history"]:
            if h["field"] in ROLE_FIELDS:
                latest[h["field"]] = (value(h["new"]), h["ch"])
                if h["field"] in RANK_FIELDS and e["id"] not in guarded and e["name"] in seen:
                    r = value(h["new"])
                    if r and not r.isdigit():
                        ranks.setdefault(r, h["ch"])
        line = f"{TYPE_LABEL.get(e['type'], 'Term')}, first seen in chapter {e['first']}."
        if e["id"] not in guarded:
            line += "".join(f" {k.capitalize()}: {v}." for k, (v, _) in latest.items() if v)
        rid = "e:" + e["id"]
        found = e["name"] in seen
        rows.append({"id": rid, "section": e["type"] if e["type"] in TYPE_LABEL else "concept", "name": e["name"],
                     "line": line, "first": e["first"], "found": found, "in": ticks.get(rid, found)})
    found_ranks = names_in_text(bk, list(ranks), upto)
    for r, ch in ranks.items():
        rid = "r:" + r
        rows.append({"id": rid, "section": "rank", "name": r, "line": f"A rank, first reached in chapter {ch}.",
                     "first": ch, "found": r in found_ranks, "in": ticks.get(rid, r in found_ranks)})
    order = [k for k, _ in SECTIONS]
    rows.sort(key=lambda x: (order.index(x["section"]), x["name"].lower()))
    return rows


@action("release.glossary")
def glossary(ctx, book: str, upto: int | None = None, n: int | None = None) -> dict:
    bk = ctx.book(book)
    at = _upto(bk, upto, n)
    rows = glossary_rows(bk, at)
    gaps = [c for c in bk.chapter_numbers() if c <= at and c not in bk.facts()]
    return {"upto": at, "last": _upto(bk, None, n), "n": n, "rows": rows, "sections": SECTIONS,
            "not_ingested": gaps[:50], "not_ingested_total": len(gaps),
            "empty": None if rows else "No names yet. They come from the facts saved when a chapter is ingested."}


@action("release.tick")
def tick(ctx, book: str, id: str, on: bool) -> dict:
    bk = ctx.book(book)
    key = P._s(id, 200, "entry")
    if not re.match(r"^[er]:.+", key):
        raise ValueError("unknown glossary entry")

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        g = cur.get("glossary") if isinstance(cur.get("glossary"), dict) else {}
        g[key] = bool(on)
        cur["glossary"] = g
        return cur
    store.update(P._bf(bk, "release"), apply, {})
    return {"ok": True}


def _glossary_doc(bk, upto: int, rows: list, fmt: str) -> str:
    head = f"{bk.title}: glossary up to chapter {upto}"
    groups = [(label, [r for r in rows if r["section"] == key]) for key, label in SECTIONS]
    groups = [g for g in groups if g[1]]
    if fmt == "html":
        e = html.escape
        body = "".join(f"<h2>{e(label)}</h2>\n<dl>\n" +
                       "".join(f"<dt>{e(r['name'])}</dt><dd>{e(r['line'])}</dd>\n" for r in rs) + "</dl>\n"
                       for label, rs in groups)
        return ('<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">\n'
                f"<title>{e(head)}</title>\n<style>body{{font-family:serif;max-width:40em;margin:2em auto;padding:0 1em;"
                "line-height:1.5}dt{font-weight:bold;margin-top:.6em}dd{margin:0}</style></head><body>\n"
                f"<h1>{e(head)}</h1>\n{body}</body></html>\n")
    if fmt == "md":
        return f"# {head}\n\n" + "\n".join(f"## {label}\n\n" + "".join(f"- **{r['name']}**: {r['line']}\n" for r in rs)
                                          for label, rs in groups)
    return head + "\n\n" + "\n".join(f"{label}\n" + "".join(f"{r['name']}: {r['line']}\n" for r in rs)
                                     for label, rs in groups)


def _record(bk, path: Path) -> None:
    """Remember a saved page in app/exports.json (only the file: no chapter counts as exported)."""
    day = dt.date.today().isoformat()

    def add(cur):
        cur = cur if isinstance(cur, dict) else {}
        fs = cur.get("files") if isinstance(cur.get("files"), dict) else {}
        fs[os.path.normcase(str(path))] = day
        return {**cur, "files": dict(list(fs.items())[-500:])}
    try:
        store.update(P._bf(bk, "exports"), add, {})
    except (ValueError, OSError):
        _log()


@action("release.save_page")
def save_page(ctx, book: str, page: str, fmt: str, upto: int | None = None, length: str = "full",
              ids: list | None = None, folder: str = "", overwrite: bool = False, n: int | None = None) -> dict:
    """Build "story" or "glossary". fmt "text" only returns it; "md" and "html" also save a file in the export folder."""
    bk = ctx.book(book)
    at = _upto(bk, upto, n)
    if not at:
        raise ValueError("there is no chapter to stop at")
    if page == "story":
        if fmt not in ("text", "md"):
            raise ValueError("the recap is saved as text or Markdown")
        blocks = recap(bk, at, length == "short")["blocks"]
        if not blocks:
            raise ValueError("there is nothing to recap yet")
        text, name = _recap_text(bk, at, blocks, fmt == "md"), "story-so-far"
    elif page == "glossary":
        if fmt not in ("text", "md", "html"):
            raise ValueError("the glossary is saved as text, Markdown or HTML")
        want = {str(x) for x in ids or []}
        rows = [r for r in glossary_rows(bk, at) if r["id"] in want]
        if not rows:
            raise ValueError("tick at least one line")
        text, name = _glossary_doc(bk, at, rows, fmt), "glossary"
    else:
        raise ValueError("unknown page")
    if fmt == "text":
        return {"text": text}
    dest = P._export_dir_ok(ctx, Path(folder) if str(folder or "").strip() else P._default_folder(ctx))
    fname = f"{P._safe_name(bk.slug)}-{name}-ch{at}.{fmt}"
    if (dest / fname).exists() and not overwrite:
        return {"needs_confirm": True, "exists": [fname], "folder": str(dest)}
    P._write_all(dest, {fname: text.encode("utf-8")})
    _record(bk, dest / fname)
    return {"written": [fname], "folder": str(dest)}


# ------------------------------------------------------------------------------------------------ e-book extras
def author_name() -> str:
    v = load_settings().get("author_name")
    return v.strip()[:120] if isinstance(v, str) else ""


_COPY = re.compile(r"-from-\d{4}-\d\d-\d\d(-\d+)?$")       # the folder name safety.copy_open gives a copy


def _also_by(bk) -> list[str]:
    """Titles of your other novels that readers can already find: a chapter marked as published or a saved link.
    Copies opened from a backup never count."""
    from .. import app
    from ..book import Book
    out = []
    for path in app.list_books():
        try:
            other = Book(path)
            if other.path == bk.path or _COPY.search(Path(other.path).name) or not other.chapter_numbers():
                continue
            links = P._links_data(other).get("links")
            linked = any(isinstance(x, dict) and x.get("url") for x in (links if isinstance(links, list) else []))
            if linked or _pubset(other):
                out.append(other.title)
        except Exception:
            _log()
    return list(dict.fromkeys(out))


def _chosen_cover(bk) -> dict | None:
    d = P._covers_data(bk)
    cur = next((c for c in d.get("covers") or [] if isinstance(c, dict) and c.get("id") == d.get("chosen")), None)
    if not cur:
        return None
    media = (Path(bk.path) / "app" / "media").resolve()
    p = (media / str(cur.get("file") or "")).resolve()
    return {"path": p, "name": str(cur.get("name") or p.name)} if media in p.parents and p.is_file() else None


@action("release.extras_info")
def extras_info(ctx, book: str) -> dict:
    bk = ctx.book(book)
    cover = _chosen_cover(bk)
    return {"author_name": author_name(), "cover": cover["name"] if cover else "", "also_by": _also_by(bk)}


def export_extras(bk, chapters: list[int], wanted: dict) -> dict | None:
    """What the export builders add for the ticked boxes, or None when nothing is ticked."""
    wanted = wanted if isinstance(wanted, dict) else {}
    if not any(wanted.get(k) for k in ("title_page", "cover", "cast", "also_by")):
        return None
    out = {}
    if wanted.get("title_page"):
        vols = []
        for c in chapters:
            v = bk.volume_for(c)
            if v is not None and v["n"] not in vols:
                vols.append(v["n"])
        vol = "" if not vols else f"Volume {vols[0]}" if len(vols) == 1 else f"Volumes {vols[0]} to {vols[-1]}"
        out["title_page"] = {"author": author_name() or str(bk.config.get("author") or "").strip(), "volume": vol}
    if wanted.get("cover"):
        cover = _chosen_cover(bk)
        if not cover:
            raise ValueError("there is no chosen cover. Choose one in Covers, or untick the cover box")
        from PIL import Image
        try:
            with Image.open(cover["path"]) as im:
                im = im.convert("RGB")
                buf = io.BytesIO()
                im.save(buf, "JPEG", quality=92)
                out["cover"] = {"jpeg": buf.getvalue(), "w": im.width, "h": im.height}
        except OSError:
            raise ValueError("the chosen cover could not be read. Choose another one in Covers") from None
    if wanted.get("cast"):
        cast = [(r["name"], r["line"]) for r in glossary_rows(bk, max(chapters))
                if r["section"] == "character" and r["in"]]
        if cast:
            out["cast"] = cast
    if wanted.get("also_by"):
        ticked = wanted["also_by"] if isinstance(wanted["also_by"], list) else []
        books = [t for t in _also_by(bk) if t in ticked]
        if books:
            out["also_by"] = books
    return out or None
