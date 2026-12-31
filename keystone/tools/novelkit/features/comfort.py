"""Batch G, comfort and numbers: table and chart export, saved filters, the dialogue mix, two own novels side by side and
reader polls. Nothing here writes into a book except its app/ folder.

Actions: comfort.export_csv, comfort.export_png, comfort.filters, comfort.filter_save, comfort.filter_delete,
comfort.mix, comfort.compare, comfort.polls, comfort.poll_save, comfort.poll_delete, comfort.undo.

comfort.undo is the one exception to "nothing here writes into a book": it puts back the files of the user's last action,
through store.safe_write, on the Undo click.
"""
from __future__ import annotations

import base64
import binascii
import csv
import io
import datetime as dt
import os
import re
import threading
import time
import uuid
from pathlib import Path

from .. import ownstats
from . import _log, log_unless_gone, action, editing, finding, history, planning, publishing, settings, stats, store

MAX_ROWS = 20000
MAX_COLS = 80
MAX_CSV = 8 * 1024 * 1024
MAX_PNG = 10 * 1024 * 1024
PNG_HEAD = b"\x89PNG\r\n\x1a\n"
_NUMBER = re.compile(r"[+-]?(\d[\d,. ]*)?\d%?")


def _safe_cell(v) -> str:
    """A cell for a spreadsheet: text that would run as a formula gets a quote in front; plain numbers stay numbers."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, (int, float)):
        return str(v)
    s = str(v)
    if s[:1] in ("=", "+", "-", "@", "\t", "\r") and s not in ("-", "+") and not _NUMBER.fullmatch(s):
        return "'" + s
    return s


def _free_name(folder: Path, stem: str, ext: str) -> str:
    """stem.ext, or stem-2.ext ...: an earlier export is never overwritten."""
    name, i = f"{stem}.{ext}", 1
    while (folder / name).exists():
        i += 1
        name = f"{stem}-{i}.{ext}"
    return name


def _save(ctx, stem: str, ext: str, data: bytes) -> dict:
    folder = publishing._export_dir_ok(ctx, publishing._default_folder(ctx))
    name = _free_name(folder, publishing._safe_name(stem, "table")[:60], ext)
    publishing._write_all(folder, {name: data})
    return {"ok": True, "name": name, "folder": str(folder), "path": str(folder / name), "bytes": len(data)}


@action("comfort.export_csv")
def export_csv(ctx, name: str, rows: list) -> dict:
    if not isinstance(rows, list) or not rows:
        raise ValueError("there is nothing to save")
    if len(rows) > MAX_ROWS:
        raise ValueError(f"that is more than {MAX_ROWS} rows")
    out = io.StringIO()
    w = csv.writer(out)
    for r in rows:
        if not isinstance(r, list) or len(r) > MAX_COLS or any(isinstance(c, (list, dict)) for c in r):
            raise ValueError("a row is a list of plain values")
        w.writerow([_safe_cell(c) for c in r])
        if out.tell() > MAX_CSV:
            raise ValueError("that table is too big to save")
    return _save(ctx, str(name), "csv", out.getvalue().encode("utf-8-sig", errors="replace"))


@action("comfort.export_png")
def export_png(ctx, name: str, data: str) -> dict:
    """`data`: the picture as a data URL or plain base64."""
    text = str(data or "")
    if text.startswith("data:"):
        head, _, text = text.partition(",")
        if head != "data:image/png;base64":
            raise ValueError("only PNG pictures can be saved")
    if len(text) > MAX_PNG * 4 // 3 + 8:
        raise ValueError("that picture is too big to save")
    try:
        raw = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("that is not a picture") from None
    if not raw.startswith(PNG_HEAD) or len(raw) > MAX_PNG:
        raise ValueError("that is not a PNG picture, or it is too big")
    from PIL import Image
    try:
        with Image.open(io.BytesIO(raw)) as im:
            if im.format != "PNG" or max(im.size) > 8000:
                raise ValueError("that picture is too big")
            im.verify()
    except ValueError:
        raise
    except Exception:
        raise ValueError("that picture is damaged") from None
    return _save(ctx, str(name), "png", raw)


# ---------------------------------------------------------------- shared list helpers (saved filters, polls)
def _items(path) -> list:
    d = store.read(path, {})
    its = d.get("items") if isinstance(d, dict) else None
    return [x for x in its or [] if isinstance(x, dict) and x.get("id")]


def _change(path, fn) -> list:
    """Read, change and write the `items` list of one app/*.json file under its lock."""
    def upd(d):
        d = d if isinstance(d, dict) else {}
        d["items"] = fn([x for x in d.get("items") or [] if isinstance(x, dict) and x.get("id")])
        return d
    return store.update(path, upd, {})["items"]


def _text(v, cap, what, need=False) -> str:
    if v is None:
        v = ""
    if not isinstance(v, str):
        raise ValueError(f"{what} is text")
    v = v.strip()[:cap]
    if need and not v:
        raise ValueError(f"{what} is empty")
    return v


def _count(v, what) -> int:
    if v in (None, ""):
        return 0
    if isinstance(v, bool):
        raise ValueError(f"{what} is a number")
    try:
        x = int(float(v))
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{what} is a number") from None
    if not 0 <= x <= 10 ** 9:
        raise ValueError(f"{what} is a number from 0 up")
    return x


# ---------------------------------------------------------------- saved filters
FILTER_VIEWS = ("Threads", "Characters", "Chapters", "Problems")
PSTATES = ("open", "later", "ignored")


@action("comfort.filters")
def filters(ctx, book: str) -> dict:
    return {"items": _items(store.book_file(ctx.book(book), "filters"))}


@action("comfort.filter_save")
def filter_save(ctx, book: str, view: str, name: str, q: str = "", older: int = 0, pstate: str = "") -> dict:
    b = ctx.book(book)
    if view not in FILTER_VIEWS:
        raise ValueError("filters are for Threads, Characters, Chapters and Problems")
    rec = {"id": uuid.uuid4().hex[:12], "view": view, "name": _text(name, 60, "the name", need=True),
           "q": _text(q, 200, "the search"), "older": _count(older, "older than") if view == "Threads" else 0,
           "pstate": (pstate if pstate in PSTATES else "open") if view == "Problems" else ""}

    def put(its):
        rest = [x for x in its if not (x.get("view") == view and str(x.get("name", "")).lower() == rec["name"].lower())]
        if len(rest) >= 200:
            raise ValueError("there are already 200 saved filters")
        return rest + [rec]
    return {"ok": True, "items": _change(store.book_file(b, "filters"), put), "item": rec}


@action("comfort.filter_delete")
def filter_delete(ctx, book: str, id: str) -> dict:
    path = store.book_file(ctx.book(book), "filters")
    return {"ok": True, "items": _change(path, lambda its: [x for x in its if x["id"] != str(id)])}


# ---------------------------------------------------------------- dialogue, action and description
SPEECH = re.compile(r'"[^"\n]*(?:"|$)|\u201c[^\u201d\n]*(?:\u201d|$)', re.M)
WORD = re.compile(r"[^\W_]+(?:['\u2019-][^\W_]+)*")
SENTENCE = re.compile(r"(?<=[.!?\u2026])\s+|\n+")
STILL = re.compile(r"(?i)\b(?:is|are|am|was|were|seem(?:s|ed)?|look(?:s|ed)|smell(?:s|ed)?|sound(?:s|ed)|taste[sd]?|"
                   r"stood|stands|sat|sits|lay|lies|hung|hangs|there's)\b(?!\s+(?:\w+ly\s+)?\w+ing\b)")
MIX_BUDGET = 0.4


def mix_of(text: str) -> dict:
    """Words in speech (inside double quotes, exact) and, of the rest, in action and description sentences (an
    estimate: a sentence with a verb of being, seeming or staying still counts as description, the others as action)."""
    lines = [ln for ln in str(text or "").split("\n") if not ln.lstrip().startswith("#")]
    text = "\n".join(lines)
    speech = sum(len(WORD.findall(m.group(0))) for m in SPEECH.finditer(text))
    act = desc = 0
    for s in SENTENCE.split(SPEECH.sub(" ", text)):
        n = len(WORD.findall(s))
        if n:
            if STILL.search(s):
                desc += n
            else:
                act += n
    return {"speech": speech, "action": act, "description": desc}


def mix_rows(book, upto=None, budget=MIX_BUDGET) -> dict:
    """Per chapter, cached in app/comfort-mix.json by file stamp. New or changed chapters are counted until `budget`
    seconds are used; `missing` says how many are left."""
    path = store.book_file(book, "comfort-mix")
    cache = store.read(path, {})
    ch = cache.get("ch") if isinstance(cache, dict) and cache.get("v") == 1 else None
    ch = ch if isinstance(ch, dict) else {}
    files = book.chapter_files()
    rows, missing, done, changed, t0 = [], 0, 0, False, time.perf_counter()
    for n in sorted(files):
        try:
            st = book.cache.stat(files[n])
        except OSError as exc:
            log_unless_gone("mix_rows", exc)
            continue
        sig = f"{st.st_mtime_ns}:{st.st_size}"
        e = ch.get(str(n))
        if not (isinstance(e, dict) and e.get("sig") == sig and isinstance(e.get("mix"), dict)):
            if done and time.perf_counter() - t0 > budget:  # always at least one, so every press gets further
                missing += upto is None or n <= upto
                continue
            body = stats.loose_chapter(book, n)[0]
            e = ch[str(n)] = {"sig": sig, "mix": mix_of(body)}
            done += 1
            changed = True
        m = e["mix"]
        total = m["speech"] + m["action"] + m["description"]
        if total and (upto is None or n <= upto):
            rows.append({"ch": n, **{k: round(100 * m[k] / total, 1) for k in ("speech", "action", "description")}})
    for k in [k for k in ch if not k.isdigit() or int(k) not in files]:
        del ch[k]
        changed = True
    if changed:
        store.write(path, {"v": 1, "ch": ch})
    return {"rows": rows, "missing": missing}


@action("comfort.mix")
def mix(ctx, book: str, n: int | None = None, seconds: float = MIX_BUDGET) -> dict:
    b = ctx.book(book)
    try:
        budget = max(0.05, min(120.0, float(seconds)))
    except (TypeError, ValueError):
        budget = MIX_BUDGET
    return mix_rows(b, None if n is None else _count(n, "the chapter"), budget)


# ---------------------------------------------------------------- two own novels side by side
def _by_age(series: dict) -> list:
    """Views and followers per day since publishing, the platforms added up (the day's last reading of each)."""
    seen: dict = {}
    for r in series.get("rows") or []:
        day, born = stats._date(r.get("date")), stats._date(r.get("published"))
        if day is None or born is None or day < born:
            continue
        seen[((day - born).days, r.get("platform"))] = r
    out: dict = {}
    for (age, _), r in seen.items():
        row = out.setdefault(age, {"age": age, "views": None, "followers": None})
        for k in ("views", "followers"):
            v = stats._num(r.get(k))
            if v is not None:
                row[k] = (row[k] or 0) + v
    return [out[a] for a in sorted(out) if out[a]["views"] is not None or out[a]["followers"] is not None]


def _numbers(ctx, path: str) -> dict:
    b = ctx.book(path)
    rows = [r for r in stats.reader_table(b)["rows"]
            if any(r.get(k) is not None for k in ("views", "comments", "likes", "follows", "rating"))]
    try:
        age = _by_age(ownstats.series(b, stats._root()))
    except Exception as exc:  # a damaged export or link file must not take the whole view down
        _log(f"_numbers: {exc}")
        age = []
    return {"title": b.title, "chapters": rows, "age": age}


@action("comfort.compare")
def compare(ctx, book: str, other: str = "") -> dict:
    from ..app import find_books
    mine = ctx.book(book)
    others = [x for x in find_books() if Path(x["path"]).resolve() != Path(mine.path).resolve()]
    out = {"others": others, "other": "", "a": None, "b": None}
    if other:
        if not any(x["path"] == other for x in others):
            return out  # the remembered novel is gone
        out.update(other=other, a=_numbers(ctx, book), b=_numbers(ctx, other))
    return out


# ---------------------------------------------------------------- reader polls
@action("comfort.polls")
def polls(ctx, book: str) -> dict:
    its = _items(store.book_file(ctx.book(book), "polls"))
    return {"items": sorted(sorted(its, key=lambda p: str(p.get("date") or ""), reverse=True), key=lambda p: not p.get("open"))}


@action("comfort.poll_save")
def poll_save(ctx, book: str, poll: dict) -> dict:
    b = ctx.book(book)
    if not isinstance(poll, dict):
        raise ValueError("a poll is an object")
    date = _text(poll.get("date"), 20, "the date")
    if date:
        try:
            date = dt.date.fromisoformat(date).isoformat()
        except ValueError:
            raise ValueError("the date is written like 2026-12-31") from None
    opts = poll.get("options")
    if not isinstance(opts, list) or len(opts) > 20 or not all(isinstance(o, dict) for o in opts):
        raise ValueError("a poll has up to 20 options")
    options = [{"text": _text(o.get("text"), 200, "an option"), "count": _count(o.get("count"), "a count")} for o in opts]
    options = [o for o in options if o["text"]]
    if len(options) < 2:
        raise ValueError("a poll needs at least two options")
    rec = {"id": _text(poll.get("id"), 40, "the id") or uuid.uuid4().hex[:12],
           "question": _text(poll.get("question"), 500, "the question", need=True),
           "where": _text(poll.get("where"), 120, "where you asked"), "date": date, "options": options,
           "decided": _text(poll.get("decided"), 1000, "what you decided"), "open": bool(poll.get("open", True))}

    def put(its):
        if any(x["id"] == rec["id"] for x in its):
            return [rec if x["id"] == rec["id"] else x for x in its]
        if len(its) >= 1000:
            raise ValueError("there are already 1000 polls")
        return its + [rec]
    _change(store.book_file(b, "polls"), put)
    return {"ok": True, "item": rec}


@action("comfort.poll_delete")
def poll_delete(ctx, book: str, id: str) -> dict:
    path = store.book_file(ctx.book(book), "polls")
    _change(path, lambda its: [x for x in its if x["id"] != str(id)])
    return {"ok": True}


# ---- the undo strip ----------------------------------------------------------------------------------------------
# The page hands back what an action answered: which files it wrote, the history version of the old text and the stamp it
# left. All of them go back or none does; a file that changed since then stops the undo before anything is written.
_UNDO = threading.Lock()
MAX_UNDO = 50000


def _undo_target(ctx, book, f: dict) -> tuple[Path, str, int | None]:
    """(file, its name for messages, chapter number or None)."""
    if "path" in f:
        p = settings._path(ctx, f["path"])
        return p, p.name, None
    b = ctx.book(book)
    if "chapter" in f:
        n = editing._int(f["chapter"], "chapter")
        return editing._chapter_path(b, n), f"chapter {n}", n
    if "card" in f:
        p = editing._card_path(ctx, book, f["card"])
        return p, f"the card {p.stem}", None
    if "plan" in f:
        return store.check(planning._plan_path(b)), "the plan", None
    root = Path(b.path).resolve()
    p = store.check(root / str(f.get("file") or ""))
    if not f.get("file") or root not in p.parents:
        raise ValueError("that file is not in this novel")
    return p, str(f["file"]), None


def _names(xs: list[str]) -> str:
    return ", ".join(xs[:5]) + (f" and {len(xs) - 5} more" if len(xs) > 5 else "")


def _undo_one(j: dict) -> None:
    """Write one file back. The text it replaces (or the new file it takes away) becomes a version first."""
    p = j["path"]
    if j["old"] is not None:
        j["left"] = store.safe_write(p, j["old"], j["stamp"], reason="undo")["stamp"]
        return
    with store._lock(p):
        if not store._fresh(p, j["stamp"]):
            raise store.Stale(f"{p.name} changed just now")
        history.save(p, j["now"], "undo: this file was new")
        p.unlink()
    j["left"] = ""


@action("comfort.undo")
def undo(ctx, files: list, book: str | None = None) -> dict:
    """Undo one action: files = [{chapter | card | plan | file | path, version, stamp, created}]. `created` marks a file
    the action made, which is taken away again. {undone: False, why} when something changed since: nothing is written."""
    if not isinstance(files, list) or not 0 < len(files) <= MAX_UNDO or not all(isinstance(f, dict) for f in files):
        raise ValueError("there is nothing to undo")
    with _UNDO:
        jobs, changed, gone, seen = [], [], [], set()
        for f in files:
            stamp = f.get("stamp")
            if not isinstance(stamp, str) or not stamp or not (f.get("version") or f.get("created") is True):
                raise ValueError("there is nothing to undo")
            try:
                p, name, n = _undo_target(ctx, book, f)
            except ValueError as exc:  # the chapter or card has no file any more
                return {"undone": False, "why": f"Not undone: {exc}. Nothing was changed."}
            key = os.path.normcase(str(p))
            if key in seen:
                raise ValueError("the same file is named twice")
            seen.add(key)
            if store.stamp(p) != stamp:
                changed.append(name)
                continue
            old = None
            if f.get("version"):
                try:
                    old = history.read_bytes(p, str(f["version"]))
                except FileNotFoundError:
                    gone.append(name)
                    continue
            jobs.append({"path": p, "name": name, "n": n, "stamp": stamp, "now": p.read_bytes(), "old": old})
        if changed:
            return {"undone": False, "why": f"Not undone: {_names(changed)} changed after that, and undo would lose the "
                                            "newer text. Nothing was put back. Settings, Version history has every version."}
        if gone:
            return {"undone": False, "why": f"Not undone: the old version of {_names(gone)} is no longer in the version "
                                            "history. Nothing was put back."}
        done = []
        for j in jobs:
            try:
                _undo_one(j)
            except Exception as exc:
                _log()
                stuck = _take_back(done)
                why = f"Not undone: {j['name']} could not be written ({exc}). "
                return {"undone": False, "why": why + (
                    f"These could not be set right again and hold the older text: {_names(stuck)}. Settings, Version "
                    "history has the newer one." if stuck else "Every file is as it was before you pressed Undo.")}
            done.append(j)
        out = {"undone": True, "files": len(done), "text": "Undone. What you undid is kept in version history."}
        lost = [j["n"] for j in done if j["n"] is not None and editing._note_edit(ctx.book(book), j["n"], j["now"])[1]]
        if lost:
            out["note"] = (f"The app could not record whether chapter {_names([str(n) for n in lost])} still matches its "
                           "facts. If the text differs from what you ingested, ingest it again.")
        if any(j["n"] is not None for j in done):
            _forget_replace(ctx.book(book), {str(f.get("version")) for f in files})
        return out


def _take_back(done: list[dict]) -> list[str]:
    """An undo that failed half way: give the files written so far their newer text again. -> names that did not work."""
    stuck = []
    for j in reversed(done):
        try:
            store.safe_write(j["path"], j["now"], j["left"], reason="undo taken back")
        except Exception:
            _log()
            stuck.append(j["name"])
    return stuck


def _forget_replace(b, versions: set) -> None:
    """When the undone files were a whole Find and replace, its own "Undo the whole replacement" has nothing left."""
    try:
        r = finding._record(b)
        if r.get("files") and {str(f.get("version")) for f in r["files"]} <= versions:
            store.write(store.book_file(b, "replace"), {"files": []})
    except Exception:
        _log()
