"""Publish group of the Overarch app (package F): platform links, release calendar, export, checklist, platform rules,
title and blurb lab, cover studio, contracts and contests.

Actions
  pub.links, pub.link_check, pub.link_add, pub.link_remove          (44 platform links -> app/publish.json)
  pub.cal_get, pub.cal_set, pub.cal_mark                            (44 release calendar -> app/calendar.json)
  pub.export_info, pub.export_text, pub.export_write, pub.pick_folder   (45 export: platform text, txt, epub, docx, pdf)
  pub.check_chapter, pub.check_all, pub.note_set, pub.check_set     (46 checklist; notes in app/publish-notes.json)
  pub.rules                                                         (47 platform rules, read from the research report)
  pub.title_score, pub.title_save, pub.title_list, pub.title_delete, pub.title_choose   (48 title and blurb lab)
  pub.cover_list, pub.cover_add, pub.cover_remove, pub.cover_choose, pub.rivals_set, pub.rivals_suggest   (49 covers)
  pub.deals, pub.deal_save, pub.deal_delete                         (50 contracts and contests)

Rules this module keeps: it never publishes, posts, signs in or opens a browser; it writes only into a book's `app/`
folder, `appdata/`, and the export folder the user picks (never inside `books/`); it never overwrites an export
without `overwrite=True`; it never touches chapter prose, cards, facts or the plan.
"""
from __future__ import annotations

import base64
import binascii
import datetime as dt
import errno
import html
import importlib.util
import io
import json
import os
import hashlib
import re
import shutil
import sys
import tempfile
import unicodedata
import uuid
import zipfile
from pathlib import Path

from . import NOT_UTF8, _log, action, bad_note, loose_chapter, store, user_message
from .. import filedialog
from ..book import BookError, count_words, read_text, split_frontmatter

REPORT_REL = "reports/Web novel platform economics and rules.md"
GUIDE_REL = "docs/writing-guide.md"
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MAX_IMAGE_BYTES = 15 * 1024 * 1024


# ---------------------------------------------------------------------------------------------------- small helpers
def _s(v, limit: int, what: str = "text") -> str:
    v = "" if v is None else str(v)
    v = v.replace("\x00", "").strip()
    if len(v) > limit:
        raise ValueError(f"{what} is longer than {limit} characters")
    return v


def _date(v, what: str = "date", allow_empty: bool = True) -> str:
    v = "" if v is None else str(v).strip()
    if not v:
        if allow_empty:
            return ""
        raise ValueError(f"{what[:1].upper()}{what[1:]} is missing. Pick one, for example 2026-12-31")
    if not _DATE.match(v):
        raise ValueError(f"{what} must look like 2026-12-31")
    try:
        dt.date.fromisoformat(v)
    except ValueError:
        raise ValueError(f"{what} {v} is not a real date") from None
    return v


def _now(now) -> dt.datetime:
    if now:
        try:
            return dt.datetime.fromisoformat(str(now))
        except ValueError:
            raise ValueError("now must look like 2026-12-31T18:00") from None
    return dt.datetime.now().replace(microsecond=0)


def _chapters(bk, n) -> list[int]:
    nums = bk.chapter_numbers()
    if n is None:
        return nums
    try:
        n = int(n)
    except (TypeError, ValueError):
        return nums
    return [c for c in nums if c <= n]


SLIDER_FIRST = "The chapter slider at the top stands before your first chapter. Move it to the right to see your chapters here."


def none_yet(bk, n, text: str) -> str:
    """What an empty chapter list says: `text`, unless there are chapters and only the slider hides them all."""
    return SLIDER_FIRST if bk.chapter_numbers() and not _chapters(bk, n) else text


def _title_of(bk, n: int, strict: bool = False) -> str:
    """A chapter's title. `strict` (exports) lets a read error through instead of leaving the title out."""
    try:
        info = bk.chapter_info(n) or {}
    except OSError as exc:  # locked for a moment: the lists still open
        if strict:
            raise
        _log(f"_title_of, chapter {n}: {exc}")
        info = {}
    t = (info.get("meta") or {}).get("title")
    return str(t).strip() if t is not None else ""


def _heading(n: int, title: str) -> str:
    if not title:
        return f"Chapter {n}"
    if re.match(r"(?i)^chapter\s+\d+", title):
        return title
    return f"Chapter {n}: {title}"


def _atomic_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".pub-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        except OSError as exc:
            _log(f"_atomic_bytes: {exc}")
        raise


def _write_all(folder: Path, files: dict[str, bytes]) -> None:
    """Write every file of `files` ({name: bytes}) into `folder`, or none: all are written under temp names first, then
    swapped in, and a file that can't be replaced puts the ones before it back. The old file is copied aside, not moved,
    so its name always holds a whole file, also when the PC stops halfway."""
    for name in files:
        p = folder / name
        if p.is_file() and not os.access(p, os.W_OK):  # Windows would let the swap below replace it all the same
            raise ValueError(f"The file {name} is read-only, so it was not replaced. Turn that off in the file's "
                             "properties or pick another folder, then export again. No file was changed.")
    tag = uuid.uuid4().hex[:8]
    tmps, done, olds, at = {}, [], [], ""
    try:
        try:
            folder.mkdir(parents=True, exist_ok=True)
            for i, (at, data) in enumerate(files.items()):
                tmp = tmps[at] = folder / f".pub-{tag}-{i}.tmp"
                tmp.write_bytes(data)
        except OSError as exc:
            _log()
            why = "The disk is full." if exc.errno == errno.ENOSPC else "Check that the folder exists and can be written to."
            raise ValueError(f"The export could not be saved in {folder}. {why} No file was changed.") from None
        try:
            for i, at in enumerate(files):
                p, old = folder / at, None
                if p.is_dir():
                    raise IsADirectoryError(str(p))
                if p.exists():
                    old = folder / f".pub-{tag}-{i}.old"
                    olds.append(old)
                    shutil.copy2(p, old)
                store._replace(tmps[at], p)
                done.append((p, old))
        except OSError:
            _log()
            kept = []
            for p, old in reversed(done):
                try:
                    if old is not None:
                        store._replace(old, p)
                    else:
                        p.unlink(missing_ok=True)
                except OSError:
                    _log()
                    if old is not None:
                        olds.remove(old)  # the only copy left: not deleted below
                        kept.append(f"{p.name} is kept as {old.name}")
            raise ValueError(f"The file {at} could not be replaced. It is probably open in another program. Close it "
                             "there and export again. " + ("The old " + ", ".join(kept) + "." if kept else
                                                           "No file was changed.")) from None
    finally:
        for f in [*tmps.values(), *olds]:
            try:
                f.unlink()
            except FileNotFoundError:
                pass
            except OSError as exc:
                _log(f"_write_all: {exc}")


def _bf(bk, name):
    return store.book_file(bk, name)


# ============================================================================================ platform links (44)
_OWN_MOD = {}


def _own(root):
    """The scraper's own link rules (scraper/wn_own.py), loaded as they are so the app and the scraper never disagree."""
    src = Path(root) / "scraper" / "wn_own.py"
    key = str(src)
    if key not in _OWN_MOD:
        if not src.is_file():
            raise RuntimeError("scraper/wn_own.py is missing, so links cannot be checked")
        spec = importlib.util.spec_from_file_location("_pub_wn_own", src)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _OWN_MOD[key] = mod
    return _OWN_MOD[key]


_OTHER_SITES = ("scribblehub", "wattpad", "tapas", "patreon", "ream", "amazon", "kindle", "inkitt", "galatea", "radish")


def explain_link(url: str, reason: str) -> str:
    """Plain words for a rejected link (the raw rule text stays in `reason`)."""
    u = (url or "").lower()
    if not u.strip():
        return "Paste the address of your novel's page on WebNovel or Royal Road."
    for s in _OTHER_SITES:
        if s in u:
            return ("Only WebNovel and Royal Road public pages can be tracked. Keep other sites in the Deals view "
                    "(with the link in its notes) instead.")
    if "/chapter/" in u:
        return ("That is a chapter page. Use the novel's main page: on Royal Road it looks like "
                "royalroad.com/fiction/12345, on WebNovel like webnovel.com/book/my-title_12345678901234567. "
                "The tracker never opens chapter pages.")
    if reason.startswith("URL must be https"):
        return "The address must start with https:// and use the site's own host (www.webnovel.com or www.royalroad.com), with no port or login part."
    if "webnovel URL" in reason:
        return ("A WebNovel book page ends in a long number (10 digits or more), like "
                "https://www.webnovel.com/book/my-title_12345678901234567. Open your novel's page and copy the address bar.")
    if "Royal Road URL" in reason:
        return "A Royal Road page looks like https://www.royalroad.com/fiction/12345 (the number is the fiction id)."
    if "does not match" in reason:
        return "The book id you typed is not the one in the address. Leave the id empty and it is read from the address."
    if "not tracked" in reason:
        return "Only WebNovel and Royal Road public pages can be tracked."
    return reason


def _clean_link(root, url: str, platform: str = "", published: str = ""):
    url = (url or "").strip()
    if url and "://" not in url:
        url = "https://" + url
    pub = _date(published, "published date")
    it, why = _own(root).check_link({"platform": platform, "url": url})
    if it is None:
        return None, why, explain_link(url, why)
    return {"platform": it["platform"], "url": it["url"], "book_id": it["book_id"], "published": pub}, None, None


def _links_data(bk) -> dict:
    d = store.read(_bf(bk, "publish"), {})
    return d if isinstance(d, dict) else {}


@action("pub.links")
def links(ctx, book: str) -> dict:
    bk = ctx.book(book)
    own = _own(ctx.root)
    out = []
    raw = _links_data(bk).get("links")
    for i, link in enumerate(raw if isinstance(raw, list) else []):
        it, why = own.check_link(link)
        d = link if isinstance(link, dict) else {}
        out.append({"index": i, "platform": str(d.get("platform") or ""), "url": str(d.get("url") or ""),
                    "book_id": str(d.get("book_id") or ""), "published": str(d.get("published") or ""),
                    "ok": it is not None, "why": why, "explain": explain_link(str(d.get("url") or ""), why) if why else ""})
    return {"links": out, "tracked": [x for x in out if x["ok"]],
            "empty": None if out else "No links yet. Paste your novel's WebNovel or Royal Road page address to start tracking its public numbers.",
            "file": "app/publish.json"}


@action("pub.link_check")
def link_check(ctx, url: str, platform: str = "", published: str = "") -> dict:
    """Check a link with the scraper's rules without saving anything."""
    try:
        it, why, ex = _clean_link(ctx.root, url, platform, published)
    except ValueError as exc:
        return {"ok": False, "reason": str(exc), "explain": str(exc)}
    if it is None:
        return {"ok": False, "reason": why, "explain": ex}
    return {"ok": True, "link": it}


@action("pub.link_add")
def link_add(ctx, book: str, url: str, platform: str = "", published: str = "") -> dict:
    bk = ctx.book(book)
    try:
        it, why, ex = _clean_link(ctx.root, url, platform, published)
    except ValueError as exc:
        return {"ok": False, "reason": str(exc), "explain": str(exc)}
    if it is None:
        return {"ok": False, "reason": why, "explain": ex}
    state = {"updated": False}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get("links") if isinstance(cur.get("links"), list) else []
        for old in lst:
            if isinstance(old, dict) and str(old.get("book_id") or "") == it["book_id"] and \
                    re.sub(r"[^a-z]", "", str(old.get("platform") or "").lower()) in (it["platform"], "wn" if it["platform"] == "webnovel" else "rr"):
                old.update(it)
                state["updated"] = True
                break
        else:
            lst.append(it)
        cur["links"] = lst
        return cur
    store.update(_bf(bk, "publish"), apply, {})
    out = links(ctx, book)
    out.update({"ok": True, "link": it, "already_listed": state["updated"]})
    return out


@action("pub.link_remove")
def link_remove(ctx, book: str, index: int, url: str = "") -> dict:
    bk = ctx.book(book)
    removed = {}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get("links") if isinstance(cur.get("links"), list) else []
        i = int(index)
        if not 0 <= i < len(lst):
            raise ValueError("that link is no longer in the list")
        if url and isinstance(lst[i], dict) and str(lst[i].get("url") or "") != url:
            raise ValueError("the list changed; reopen the view")
        removed.update(lst[i] if isinstance(lst[i], dict) else {})
        del lst[i]
        cur["links"] = lst
        return cur
    store.update(_bf(bk, "publish"), apply, {})
    out = links(ctx, book)
    out["removed"] = removed
    return out


# ======================================================================================== release calendar (44)
DEFAULT_PATTERN = {"days": [0, 1, 2, 3, 4], "per_day": 1, "time": "18:00"}


def _cal_clean(pattern: dict | None, warn_days) -> tuple[dict | None, int]:
    pat = None
    if pattern:
        if not isinstance(pattern, dict):
            raise ValueError("the schedule must be an object")
        days = sorted({int(d) for d in pattern.get("days") or []})
        if not days or any(not 0 <= d <= 6 for d in days):
            raise ValueError("pick at least one day (Monday to Sunday)")
        per = int(pattern.get("per_day", 1))
        if not 1 <= per <= 20:
            raise ValueError("chapters per day is 1 to 20")
        tm = str(pattern.get("time") or "18:00")
        if not _TIME.match(tm):
            raise ValueError("Pick a release time, for example 6:00 PM")
        pat = {"days": days, "per_day": per, "time": tm}
    w = 7 if warn_days is None else int(warn_days)
    if not 0 <= w <= 365:
        raise ValueError("the warning is 0 to 365 days")
    return pat, w


# One schedule per site (S26). `pattern`, `published` and `breaks` are the schedule every site follows. A site set apart
# has its own entry in `sites` {"royalroad:12345": {on, first, ahead, pattern, published}}. `published` keeps every chapter
# that is out anywhere, so all older readers stay right; `elsewhere` lists the ones that are out only on a site apart.
SITE_NAMES = {"webnovel": "WebNovel", "royalroad": "Royal Road"}


def site_links(bk) -> list[dict]:
    """The book's site links as [{key, name}], in the order of the Links view."""
    out = []
    raw = _links_data(bk).get("links")
    for x in raw if isinstance(raw, list) else []:
        plat = re.sub(r"[^a-z]", "", str(x.get("platform") or "").lower()) if isinstance(x, dict) else ""
        plat = {"wn": "webnovel", "rr": "royalroad"}.get(plat, plat)
        if plat in SITE_NAMES and str(x.get("book_id") or "") and not any(o["key"] == f"{plat}:{x['book_id']}" for o in out):
            out.append({"key": f"{plat}:{x['book_id']}", "name": SITE_NAMES[plat], "id": str(x["book_id"])})
    for o in out:
        if sum(p["name"] == o["name"] for p in out) > 1:
            o["label"] = f"{o['name']} ({o['id']})"
    return [{"key": o["key"], "name": o.get("label") or o["name"]} for o in out]


def _marks(v) -> dict:
    return {str(k): str(x) for k, x in v.items() if str(k).isdigit()} if isinstance(v, dict) else {}


def _elsewhere(d: dict) -> set[str]:
    v = d.get("elsewhere")
    return {str(c) for c in v if str(c).isdigit()} if isinstance(v, list) else set()


def _site_clean(d: dict) -> dict:
    """One saved site entry; damaged values fall back to "nothing set"."""
    try:
        pat = _cal_clean(d["pattern"], 7)[0] if isinstance(d.get("pattern"), dict) else None
    except (ValueError, TypeError):
        pat = None

    def num(k, low):
        try:
            return max(low, min(100000, int(d.get(k))))
        except (ValueError, TypeError, OverflowError):
            return low
    return {"pattern": pat, "first": num("first", 1), "ahead": num("ahead", 0), "published": _marks(d.get("published"))}


def _cal_data(bk) -> dict:
    d = store.read(_bf(bk, "calendar"), {})
    d = d if isinstance(d, dict) else {}
    pub = d.get("published") if isinstance(d.get("published"), dict) else {}
    raw = d.get("sites") if isinstance(d.get("sites"), dict) else {}
    on = {k: _site_clean(v) for k, v in raw.items() if isinstance(v, dict) and v.get("on")}
    if on:
        have = {x["key"] for x in site_links(bk)}
        on = {k: v for k, v in on.items() if k in have}
    other = _elsewhere(d)
    pat = d.get("pattern") if isinstance(d.get("pattern"), dict) else None
    try:
        pat = _cal_clean(pat, 7)[0] if pat else None
    except (ValueError, TypeError):
        pat = None
    try:
        w = _cal_clean(None, d.get("warn_days"))[1]
    except (ValueError, TypeError):
        w = 7
    breaks = []
    for x in d.get("breaks") if isinstance(d.get("breaks"), list) else []:
        try:
            a, b = _date(x.get("from"), allow_empty=False), _date(x.get("to"), allow_empty=False)
        except (ValueError, AttributeError):
            continue
        if a <= b:
            breaks.append({"id": str(x.get("id") or ""), "from": a, "to": b, "reason": str(x.get("reason") or "")[:120]})
            if x.get("site"):
                breaks[-1]["site"] = str(x["site"])
    breaks.sort(key=lambda x: (x["from"], x["to"]))
    out = _marks(pub)
    return {"pattern": pat, "warn_days": w, "published": {k: v for k, v in out.items() if k not in other}, "out": out,
            "breaks": breaks, "sites": on}


def site_view(cal: dict, site: str = "") -> dict:
    """The part of the calendar one site follows: the shared schedule ("") or the one of a site set apart. An unknown
    site gives the shared one."""
    own = cal["sites"].get(site or "")
    if own is None:
        return {"site": "", "pattern": cal["pattern"], "published": cal["published"], "first": 1, "ahead": 0,
                "warn_days": cal["warn_days"], "breaks": [b for b in cal["breaks"] if not b.get("site")]}
    return {"site": site, **own, "warn_days": cal["warn_days"],
            "breaks": [b for b in cal["breaks"] if b.get("site") in (None, site)]}


def done_today(view: dict, today: dt.date) -> int:
    """Chapters released today. More than a day's worth is a backlog marked today, not today's release."""
    done = sum(1 for v in view["published"].values() if v[:10] == today.isoformat())
    return 0 if done > view["pattern"]["per_day"] else done


def in_break(breaks: list, d: dt.date) -> bool:
    day = d.isoformat()
    return any(x["from"] <= day <= x["to"] for x in breaks)


def break_warnings(breaks: list) -> dict:
    """{break id: warning} where the Rules data states a longest gap without an update (nothing is guessed)."""
    out = {}
    for p in PLATFORMS:
        for f in p["pace"] if breaks else ():
            m = re.search(r"after (\d+) days without an update", f["text"])
            if not m:
                continue
            limit = int(m.group(1))
            for x in breaks:
                if x.get("site") and x["site"].split(":")[0] != p["key"]:
                    continue
                gap = (dt.date.fromisoformat(x["to"]) - dt.date.fromisoformat(x["from"])).days + 1
                if gap >= limit:
                    out[x["id"]] = (f"This break is {gap} days. {p['name']} sets Hiatus after {limit} days without an "
                                    "update (from the Rules view).")
    return out


def plan_slots(unpublished: list[int], pattern: dict, today: dt.date, now_time: str | None = None, show: int = 14,
               done_today: int = 0, breaks: list | None = None) -> dict:
    """Hand the unpublished chapters, in order, to the scheduled days starting today. `done_today` chapters are already
    out today and use up today's places. Pure function."""
    days, per = set(pattern["days"]), pattern["per_day"]
    r = len(unpublished)
    full = r // per                       # scheduled days that can be filled completely
    slots, idx = [], 0
    runs_out = last_cover = None
    d = today
    breaks = breaks or []
    limit = (full + 2) * 7 + 14 + sum((dt.date.fromisoformat(x["to"]) - dt.date.fromisoformat(x["from"])).days + 1
                                     for x in breaks)
    for _ in range(limit):
        if d.weekday() in days and not in_break(breaks, d):
            room = max(0, per - done_today) if d == today else per
            if not room:  # today's chapters are all out
                last_cover = d
                d += dt.timedelta(days=1)
                continue
            chs = unpublished[idx:idx + room]
            idx += len(chs)
            if len(chs) == room:
                last_cover = d
            if len(slots) < show:
                due = bool(chs) and d == today and now_time is not None and pattern["time"] <= now_time
                slots.append({"date": d.isoformat(), "weekday": DAYS[d.weekday()], "time": pattern["time"],
                              "chapters": chs, "short": room - len(chs), "due": due})
            if len(chs) < room and runs_out is None:
                runs_out = d
            if runs_out is not None and len(slots) >= show:
                break
        d += dt.timedelta(days=1)
    return {"slots": slots, "runs_out": runs_out.isoformat() if runs_out else None,
            "last_covered": last_cover.isoformat() if last_cover else None}


def calendar_state(bk, n=None, today: str | None = None, now: str | None = None, site: str = "") -> dict:
    """The calendar of the shared schedule, or of one site set apart. `links` = every site link; `sites` (only when one
    is set apart) = a row per schedule: reserve, run-out date and the next releases."""
    nowdt = _now(now or (today + "T00:00" if today else None))
    cal = _cal_data(bk)
    view = site_view(cal, site)
    out = _view_state(bk, view, n, nowdt)
    names = site_links(bk)
    out["site"] = view["site"]
    out["links"] = [{**x, "apart": x["key"] in cal["sites"]} for x in names]
    out["sites"] = []
    if cal["sites"]:
        shared = [x["name"] for x in out["links"] if not x["apart"]]
        for key, name in ([("", ", ".join(shared))] if shared else []) + [(x["key"], x["name"]) for x in out["links"] if x["apart"]]:
            s = out if key == view["site"] else _view_state(bk, site_view(cal, key), n, nowdt)
            slots = (s.get("plan") or {}).get("slots") or []
            out["sites"].append({"key": key, "name": name, "reserve": s["reserve"], "days_left": s.get("days_left"),
                                 "runs_out": (s.get("plan") or {}).get("runs_out"), "warn": s.get("warn", False), "scheduled": bool(s["pattern"]),
                                 "slots": [{k: x[k] for k in ("date", "weekday", "time", "chapters", "titles", "due")} for x in slots if x["chapters"]]})
    return out


def _view_state(bk, cal: dict, n, nowdt) -> dict:
    nums = [c for c in _chapters(bk, n) if c >= cal["first"]]
    pubset = {int(k) for k in cal["published"]}
    unpub = [c for c in nums if c not in pubset]
    words = 0
    for c in unpub:
        info = bk.chapter_info(c)
        words += (info or {}).get("words") or 0
    out = {"pattern": cal["pattern"], "warn_days": cal["warn_days"], "written": len(nums),
           "published": sum(1 for c in nums if c in pubset), "reserve": len(unpub), "reserve_words": words,
           "next_chapters": [{"n": c, "title": _title_of(bk, c)} for c in unpub[:5]],
           "recent_marks": sorted(({"n": int(k), "date": v} for k, v in cal["published"].items()), key=lambda x: (x["date"], x["n"]))[-8:][::-1],
           "today": nowdt.date().isoformat(), "none_marked": not pubset, "n": n}
    if not nums:
        out["empty"] = none_yet(bk, n, "No chapters are written yet, so there is nothing to schedule. Write a chapter and it appears here.")
        out["hidden_by_slider"] = out["empty"] == SLIDER_FIRST
    out["unpublished"] = unpub[:400]
    out["breaks"] = cal["breaks"]
    out["break_warnings"] = break_warnings(cal["breaks"])
    if cal["site"]:
        out["first"], out["ahead"] = cal["first"], cal["ahead"]
        out["warn"] = len(unpub) < cal["ahead"]
        if not nums and _chapters(bk, n):
            out["empty"] = f"Chapter {cal['first']}, the first one for this site, is not written yet."
    if not cal["pattern"]:
        out["plan"] = None
        out["note"] = "Set a schedule (days, chapters per day and time) to see when the reserve runs out."
        return out
    done = done_today(cal, nowdt.date())
    plan = plan_slots(unpub, cal["pattern"], nowdt.date(), nowdt.strftime("%H:%M"), done_today=done, breaks=cal["breaks"])
    for s in plan["slots"]:
        s["titles"] = [_title_of(bk, c) for c in s["chapters"]]
    ro = plan["runs_out"]
    days_left = (dt.date.fromisoformat(ro) - nowdt.date()).days if ro else None
    out["plan"] = plan
    out["days_left"] = days_left
    if not cal["site"]:
        out["warn"] = bool(days_left is not None and days_left <= cal["warn_days"])
    return out


@action("pub.cal_get")
def cal_get(ctx, book: str, n: int | None = None, today: str | None = None, now: str | None = None, site: str = "") -> dict:
    bk = ctx.book(book)
    return calendar_state(bk, n, today, now, open_site(bk, site))


def open_site(bk, site: str = "") -> str:
    """The schedule a screen opens on: the one asked for, else the shared one, or the first site when no site is left
    on the shared one."""
    on = _cal_data(bk)["sites"]
    if site in on or not on:
        return site if site in on else ""
    keys = [x["key"] for x in site_links(bk)]
    return "" if any(k not in on for k in keys) else keys[0]


def _site_entry(cur: dict, site: str) -> dict:
    """The saved entry of a site set apart, for writing."""
    d = (cur.get("sites") if isinstance(cur.get("sites"), dict) else {}).get(site)
    if not isinstance(d, dict) or not d.get("on"):
        raise ValueError("that site does not have its own schedule any more; reopen the view")
    d["published"] = _marks(d.get("published"))
    return d


@action("pub.cal_site")
def cal_site(ctx, book: str, site: str, apart: bool, n: int | None = None, now: str | None = None) -> dict:
    """Give a site its own schedule, or let it follow the shared one again. A site set apart starts with the shared
    schedule and what is marked published; back on the shared one, its own entry is kept in the file but not used."""
    bk = ctx.book(book)
    keys = [x["key"] for x in site_links(bk)]
    if site not in keys:
        raise ValueError("that site is no longer in Links")

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        sites = cur["sites"] = cur["sites"] if isinstance(cur.get("sites"), dict) else {}
        pub, other = _marks(cur.get("published")), _elsewhere(cur)
        d = sites[site] if isinstance(sites.get(site), dict) else {}
        if apart and not d.get("on"):
            shared = {k: v for k, v in pub.items() if k not in other}
            d = {"pattern": cur.get("pattern"), "first": 1, "ahead": 0, **d, "on": True, "published": {**shared, **_marks(d.get("published"))}}
            sites[site] = d
        elif not apart and d.get("on"):
            d["on"] = False
            if all(isinstance(sites.get(k), dict) and sites[k].get("on") for k in keys if k != site):
                cur["elsewhere"] = sorted(other - set(_marks(d.get("published"))), key=int)  # the shared one is this site's again
        return cur
    store.update(_bf(bk, "calendar"), apply, {})
    return calendar_state(bk, n, None, now, site)


@action("pub.cal_set")
def cal_set(ctx, book: str, pattern: dict | None = None, warn_days: int | None = None, n: int | None = None,
            now: str | None = None, site: str = "", first: int | None = None, ahead: int | None = None) -> dict:
    """Save the shared schedule, or with `site` the one of a site set apart (its first chapter and how many chapters to
    keep ahead too)."""
    bk = ctx.book(book)
    pat, w = _cal_clean(pattern, warn_days)
    if first is not None and not 1 <= int(first) <= 100000:
        raise ValueError("the first chapter is 1 or higher")
    if ahead is not None and not 0 <= int(ahead) <= 1000:
        raise ValueError("chapters to keep ahead is 0 to 1000")

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        if site:
            d = _site_entry(cur, site)
            d.update({k: v for k, v in (("pattern", pat), ("first", first), ("ahead", ahead)) if v is not None})
            return cur
        if pattern is not None:
            cur["pattern"] = pat
        if warn_days is not None:
            cur["warn_days"] = w
        return cur
    store.update(_bf(bk, "calendar"), apply, {})
    return calendar_state(bk, n, None, now, site)


@action("pub.cal_mark")
def cal_mark(ctx, book: str, chapters: list | None = None, upto: int | None = None, date: str | None = None,
             undo: bool = False, n: int | None = None, now: str | None = None, shown: str = "", site: str = "") -> dict:
    """Record chapters as published (or take the mark off), on the shared schedule or on a `site` set apart. Writes
    app/calendar.json and keeps the published text (the one that went out first, when sites differ).
    `shown` is the hash of the text the Release screen offered to copy: a chapter changed since then is not marked."""
    bk = ctx.book(book)
    have = set(bk.chapter_numbers())
    want = set()
    if upto is not None:
        want |= {c for c in have if c <= int(upto)}
    for c in chapters or []:
        c = int(c)
        if c not in have:
            raise ValueError(f"chapter {c} does not exist")
        want.add(c)
    if not want:
        raise ValueError("pick at least one chapter")
    day = _date(date, "published date") or _now(now).date().isoformat()
    if shown and len(want) == 1:
        from . import release
        if release._exact(bk, next(iter(want)))[2] != shown:
            raise ValueError("The chapter was changed after this screen showed it, so it was not marked. The screen now "
                             "has the new text: copy it again, or press Mark as published if the site has it already.")
    newly = []

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        pub = cur.get("published") if isinstance(cur.get("published"), dict) else {}
        other = _elsewhere(cur)
        on = {k: _site_entry(cur, k) for k, v in (cur["sites"] if isinstance(cur.get("sites"), dict) else {}).items()
              if isinstance(v, dict) and v.get("on")}
        if site and site not in on:
            _site_entry(cur, site)  # says why
        before = set(pub)
        for c in map(str, want):
            if site and not undo:
                if upto is not None and int(c) < _site_clean(on[site])["first"] and int(c) not in map(int, chapters or []):
                    continue  # "1 to N" means the chapters this site gets
                on[site]["published"].setdefault(c, day)
                if c not in pub:
                    pub[c] = day
                    other.add(c)
            elif not undo:
                if c in other:  # out on a site apart until now
                    other.discard(c)
                    pub[c] = day
                pub.setdefault(c, day)
            else:
                if site:
                    on[site]["published"].pop(c, None)
                    gone = c in other
                else:
                    gone = True
                if gone and not any(c in x["published"] for x in on.values()):
                    pub.pop(c, None)
                    other.discard(c)
                elif gone and c in pub:
                    other.add(c)
        newly[:] = [c for c in want if str(c) in pub and str(c) not in before]
        cur["published"] = pub
        if other or "elsewhere" in cur:
            cur["elsewhere"] = sorted(other, key=int)
        return cur
    store.update(_bf(bk, "calendar"), apply, {})
    out = calendar_state(bk, n, None, now, site)
    if newly:  # keep the exact text that went out (release.py)
        from . import release
        out["not_kept"] = release.keep_published(bk, newly, day)["failed"]
    return out


# ====================================================================================== chapter text and blocks
_SCENE = re.compile(r"^\s*(?:[*\-_]\s*){3,}$")
_INL = re.compile(
    r"(?P<esc>\\[\\*_])"
    r"|(?P<bi>\*\*\*(?=\S)(?P<bi_t>.+?)(?<=\S)\*\*\*)"
    r"|(?P<b>\*\*(?=\S)(?P<b_t>.+?)(?<=\S)\*\*)"
    r"|(?P<i>\*(?=[^\s*])(?P<i_t>.+?)(?<=[^\s*])\*)"
    r"|(?<![A-Za-z0-9])(?P<u>_(?=[^\s_])(?P<u_t>.+?)(?<=[^\s_])_)(?![A-Za-z0-9])", re.S)
_BAD_XML = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")


def inline_runs(text: str, bold: bool = False, ital: bool = False) -> list[tuple[str, bool, bool]]:
    """Markdown-style emphasis -> [(text, bold, italic)]. An unpaired * or _ stays as text."""
    runs, pos = [], 0
    for m in _INL.finditer(text):
        if m.start() > pos:
            runs.append((text[pos:m.start()], bold, ital))
        if m.group("esc"):
            runs.append((m.group("esc")[1], bold, ital))
        elif m.group("bi"):
            runs += inline_runs(m.group("bi_t"), True, True)
        elif m.group("b"):
            runs += inline_runs(m.group("b_t"), True, ital)
        elif m.group("i"):
            runs += inline_runs(m.group("i_t"), bold, True)
        else:
            runs += inline_runs(m.group("u_t"), bold, True)
        pos = m.end()
    if pos < len(text):
        runs.append((text[pos:], bold, ital))
    merged = []
    for t, b, i in runs:
        if merged and merged[-1][1:] == (b, i):
            merged[-1] = (merged[-1][0] + t, b, i)
        else:
            merged.append((t, b, i))
    return merged


def parse_blocks(body: str) -> list[tuple]:
    """Chapter text -> [("p", runs) | ("br",)]. Blank lines split paragraphs, a line of * * * (or ---) is a scene break."""
    blocks, para = [], []

    def flush():
        if para:
            text = " ".join(x.strip() for x in para).strip()
            if text:
                blocks.append(("p", inline_runs(text)))
            para.clear()
    for line in body.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if not line.strip():
            flush()
        elif _SCENE.match(line):
            flush()
            blocks.append(("br",))
        else:
            para.append(line)
    flush()
    return blocks


def _marked(runs) -> str:
    out = []
    for t, b, i in runs:
        t = t.replace("*", "\\*").replace("_", "\\_") if (b or i) else t
        out.append(f"***{t}***" if b and i else f"**{t}**" if b else f"*{t}*" if i else t)
    return "".join(out)


def block_text(blocks, style: str = "plain") -> str:
    """Blocks -> platform text: paragraphs separated by a blank line, scene breaks as * * *."""
    parts = []
    for b in blocks:
        if b[0] == "br":
            parts.append("* * *")
        else:
            parts.append(_marked(b[1]) if style == "marked" else "".join(t for t, _, _ in b[1]))
    return "\n\n".join(parts)


def source_paragraphs(blocks) -> list[str]:
    """Plain paragraph strings (scene break = '* * *'): what every export must reproduce."""
    return ["* * *" if b[0] == "br" else "".join(t for t, _, _ in b[1]) for b in blocks]


def _chapter_blocks(bk, n: int):
    return _title_of(bk, n, strict=True), parse_blocks(bk.chapter_body(n))


def platform_text(bk, n: int, style: str = "plain", include_title: bool = True) -> str:
    title, blocks = _chapter_blocks(bk, n)
    body = block_text(blocks, style)
    return (_heading(n, title) + "\n\n" + body).strip() + "\n" if include_title else body + "\n"


# ------------------------------------------------------------------------------------------------ EPUB
def _x(s: str) -> str:
    return html.escape(_BAD_XML.sub("", s), quote=False)


def _xa(s: str) -> str:
    return html.escape(_BAD_XML.sub("", s), quote=True)


def _runs_html(runs) -> str:
    out = []
    for t, b, i in runs:
        t = _x(t)
        if i:
            t = f"<i>{t}</i>"
        if b:
            t = f"<b>{t}</b>"
        out.append(t)
    return "".join(out)


EPUB_CSS = ("body{font-family:serif;line-height:1.5;margin:0 5%}h2{text-align:center;margin:2em 0 1.5em}"
            "p{margin:0;text-indent:1.4em;text-align:left}p.first,p.sb{text-indent:0}p.sb{text-align:center;margin:1em 0}\n")


def _back_matter(extras: dict) -> list[tuple[str, list[str]]]:
    """(heading, lines) for the pages added after the last chapter."""
    out = []
    if extras.get("cast"):
        out.append(("Cast", [f"{n}: {line}" for n, line in extras["cast"]]))
    if extras.get("also_by"):
        out.append(("Also by", list(extras["also_by"])))
    return out


def build_epub(title: str, author: str, lang: str, chapters: list[tuple[str, list]], when: dt.datetime | None = None,
               extras: dict | None = None) -> bytes:
    extras = extras or {}
    tp, cover = extras.get("title_page"), extras.get("cover")
    author = tp["author"] if tp else author
    uid = "urn:uuid:" + str(uuid.uuid4())
    stamp = (when or dt.datetime.now(dt.timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
    items, spine, nav, ncx = [], [], [], []
    files = {}
    for i, (head, blocks) in enumerate(chapters, 1):
        fn = f"ch{i:04d}.xhtml"
        paras, first = [], True
        for b in blocks:
            if b[0] == "br":
                paras.append('<p class="sb">* * *</p>')
                first = True
            else:
                paras.append(f'<p{" class=" + chr(34) + "first" + chr(34) if first else ""}>{_runs_html(b[1])}</p>')
                first = False
        files[fn] = ('<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
                     f'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="{_xa(lang)}" lang="{_xa(lang)}"><head><meta charset="utf-8"/>'
                     f'<title>{_x(head)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>'
                     f'<h2>{_x(head)}</h2>\n' + "\n".join(paras) + "\n</body></html>\n")
        items.append(f'<item id="c{i}" href="{fn}" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="c{i}"/>')
        nav.append(f'<li><a href="{fn}">{_x(head)}</a></li>')
        ncx.append(f'<navPoint id="n{i}" playOrder="{i}"><navLabel><text>{_x(head)}</text></navLabel><content src="{fn}"/></navPoint>')
    def page(head, inner):
        return ('<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n'
                f'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="{_xa(lang)}" lang="{_xa(lang)}"><head><meta charset="utf-8"/>'
                f'<title>{_x(head)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>{inner}</body></html>\n')
    front, pictures, meta = [], {}, ""
    if cover:
        pictures["cover.jpg"] = cover["jpeg"]
        files["cover.xhtml"] = page("Cover", '<p class="sb"><img src="cover.jpg" alt="Cover" style="max-width:100%;max-height:100%"/></p>')
        items += ['<item id="cover-img" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
                  '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>']
        front.append('<itemref idref="cover"/>')
        meta = '<meta name="cover" content="cover-img"/>'
    if tp:
        files["title.xhtml"] = page(title, f"<h1>{_x(title)}</h1>" + "".join(
            f'<p class="sb">{_x(t)}</p>' for t in (tp["author"], tp["volume"]) if t))
        items.append('<item id="titlepage" href="title.xhtml" media-type="application/xhtml+xml"/>')
        front.append('<itemref idref="titlepage"/>')
    for i, (head, lines) in enumerate(_back_matter(extras), 1):
        fn = f"back{i}.xhtml"
        files[fn] = page(head, f"<h2>{_x(head)}</h2>" + "".join(f'<p class="first">{_x(t)}</p>' for t in lines))
        items.append(f'<item id="b{i}" href="{fn}" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="b{i}"/>')
        nav.append(f'<li><a href="{fn}">{_x(head)}</a></li>')
        ncx.append(f'<navPoint id="b{i}" playOrder="{len(chapters) + i}"><navLabel><text>{_x(head)}</text></navLabel><content src="{fn}"/></navPoint>')
    spine = front + spine
    opf = ('<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
           f'<dc:identifier id="bid">{uid}</dc:identifier><dc:title>{_x(title)}</dc:title><dc:language>{_x(lang)}</dc:language>'
           + (f"<dc:creator>{_x(author)}</dc:creator>" if author else "") + meta
           + f'<meta property="dcterms:modified">{stamp}</meta></metadata><manifest>'
           '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
           '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
           '<item id="css" href="style.css" media-type="text/css"/>' + "".join(items)
           + '</manifest><spine toc="ncx"><itemref idref="nav" linear="no"/>' + "".join(spine) + "</spine></package>")
    navx = ('<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" '
            'xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"/><title>Contents</title></head><body>'
            '<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>' + "".join(nav) + "</ol></nav></body></html>\n")
    ncxx = ('<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
            f'<head><meta name="dtb:uid" content="{uid}"/></head><docTitle><text>{_x(title)}</text></docTitle><navMap>'
            + "".join(ncx) + "</navMap></ncx>\n")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml",
                   '<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
                   compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/nav.xhtml", navx, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/toc.ncx", ncxx, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/style.css", EPUB_CSS, compress_type=zipfile.ZIP_DEFLATED)
        for fn, data in pictures.items():
            z.writestr("OEBPS/" + fn, data, compress_type=zipfile.ZIP_STORED)
        for fn, text in files.items():
            z.writestr("OEBPS/" + fn, text, compress_type=zipfile.ZIP_DEFLATED)
    return buf.getvalue()


# ------------------------------------------------------------------------------------------------ DOCX
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _docx_picture(cover: dict) -> str:
    """One centred inline picture (relationship rIdCover), fitted into 5 x 7.5 inches."""
    scale = min(5 * 914400 / cover["w"], 7.5 * 914400 / cover["h"])
    cx, cy = int(cover["w"] * scale), int(cover["h"] * scale)
    return ('<w:p><w:pPr><w:pStyle w:val="SceneBreak"/></w:pPr><w:r><w:drawing>'
            '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
            f'<wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="1" name="Cover"/>'
            '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
            '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
            '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
            '<pic:nvPicPr><pic:cNvPr id="1" name="cover.jpg"/><pic:cNvPicPr/></pic:nvPicPr>'
            '<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdCover"/>'
            '<a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
            '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>')


def build_docx(title: str, author: str, chapters: list[tuple[str, list]], extras: dict | None = None) -> bytes:
    extras = extras or {}
    tp, cover = extras.get("title_page"), extras.get("cover")
    author = tp["author"] if tp else author
    def run(t, b, i):
        pr = ("<w:b/>" if b else "") + ("<w:i/>" if i else "")
        return f'<w:r>{"<w:rPr>" + pr + "</w:rPr>" if pr else ""}<w:t xml:space="preserve">{_x(t)}</w:t></w:r>'
    body = [f'<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">{_x(title)}</w:t></w:r></w:p>']
    if cover:
        body = [_docx_picture(cover), body[0].replace('<w:pStyle w:val="Title"/>', '<w:pStyle w:val="Title"/><w:pageBreakBefore/>')]
    for t in ((tp["author"], tp["volume"]) if tp else ()):
        if t:
            body.append(f'<w:p><w:pPr><w:pStyle w:val="SceneBreak"/></w:pPr><w:r><w:t xml:space="preserve">{_x(t)}</w:t></w:r></w:p>')
    for head, blocks in chapters:
        body.append(f'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">{_x(head)}</w:t></w:r></w:p>')
        for b in blocks:
            if b[0] == "br":
                body.append('<w:p><w:pPr><w:pStyle w:val="SceneBreak"/></w:pPr><w:r><w:t>* * *</w:t></w:r></w:p>')
            else:
                body.append("<w:p>" + "".join(run(*r) for r in b[1]) + "</w:p>")
    for head, lines in _back_matter(extras):
        body.append(f'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">{_x(head)}</w:t></w:r></w:p>')
        body += ["<w:p>" + run(t, False, False) + "</w:p>" for t in lines]
    doc = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="{W_NS}"><w:body>' + "".join(body)
           + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" '
             'w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>')
    styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="{W_NS}">'
              '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman" '
              'w:eastAsia="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>'
              '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>'
              '<w:pPr><w:ind w:firstLine="360"/></w:pPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/>'
              '<w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:spacing w:before="2400" w:after="480"/></w:pPr>'
              '<w:rPr><w:b/><w:sz w:val="48"/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
              '<w:pPr><w:keepNext/><w:pageBreakBefore/><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:spacing w:before="480" w:after="360"/>'
              '<w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:customStyle="1" w:styleId="SceneBreak"><w:name w:val="Scene Break"/><w:basedOn w:val="Normal"/>'
              '<w:pPr><w:ind w:firstLine="0"/><w:jc w:val="center"/><w:spacing w:before="240" w:after="240"/></w:pPr></w:style></w:styles>')
    core = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
            'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + _x(title) + "</dc:title>"
            + (f"<dc:creator>{_x(author)}</dc:creator>" if author else "") + "</cp:coreProperties>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   + ('<Default Extension="jpg" ContentType="image/jpeg"/>' if cover else "") +
                   '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
                   '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
                   '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>')
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
                   '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')
        z.writestr("word/_rels/document.xml.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                   + ('<Relationship Id="rIdCover" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/cover.jpg"/>' if cover else "")
                   + '</Relationships>')
        if cover:
            z.writestr("word/media/cover.jpg", cover["jpeg"])
        z.writestr("word/document.xml", doc)
        z.writestr("word/styles.xml", styles)
        z.writestr("docProps/core.xml", core)
    return buf.getvalue()


# ------------------------------------------------------------------------------------------------ PDF
_FONT_DIRS = [Path(p) for p in (os.environ.get("WINDIR", r"C:\Windows") + r"\Fonts",
                                os.path.expanduser(r"~\AppData\Local\Microsoft\Windows\Fonts"),
                                "/usr/share/fonts/truetype/dejavu", "/usr/share/fonts/dejavu", "/Library/Fonts",
                                "/System/Library/Fonts/Supplemental")]
_PRIMARY = [("DejaVu Serif", ("DejaVuSerif.ttf", "DejaVuSerif-Bold.ttf", "DejaVuSerif-Italic.ttf", "DejaVuSerif-BoldItalic.ttf")),
            ("DejaVu Sans", ("DejaVuSans.ttf", "DejaVuSans-Bold.ttf", "DejaVuSans-Oblique.ttf", "DejaVuSans-BoldOblique.ttf")),
            ("Times New Roman", ("times.ttf", "timesbd.ttf", "timesi.ttf", "timesbi.ttf"))]
_FALLBACKS = [("Segoe UI", "segoeui.ttf"), ("Segoe UI Symbol", "seguisym.ttf"), ("Microsoft YaHei", "msyh.ttc"),
              ("Yu Gothic", "YuGothR.ttc"), ("MS Gothic", "msgothic.ttc"), ("Malgun Gothic", "malgun.ttf"),
              ("SimSun", "simsun.ttc"), ("Arial Unicode", "arialuni.ttf"), ("Noto Sans", "NotoSans-Regular.ttf"),
              ("DejaVu Sans", "DejaVuSans.ttf")]
_FONTS: dict = {}


def _find_font(fn: str) -> Path | None:
    for d in _FONT_DIRS:
        p = d / fn
        if p.is_file():
            return p
    return None


def _vera_dir() -> Path:
    import reportlab
    return Path(reportlab.__file__).parent / "fonts"


def _load_ttf(name: str, path: Path):
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    if name not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(name, str(path), subfontIndex=0) if path.suffix.lower() == ".ttc" else TTFont(name, str(path)))
    return pdfmetrics.getFont(name)


def pdf_fonts() -> dict:
    """The font family the PDF uses: DejaVu Serif if found, else DejaVu Sans, Times New Roman, or the Bitstream Vera that
    ships with reportlab. Returns {family, names (4), covers(set of code points), files}."""
    if "main" in _FONTS:
        return _FONTS["main"]
    from reportlab.lib.fonts import addMapping
    choice = None
    for fam, files in _PRIMARY:
        paths = [_find_font(f) for f in files]
        if all(paths):
            choice = (fam, paths)
            break
    if choice is None:
        vd = _vera_dir()
        choice = ("Bitstream Vera", [vd / f for f in ("Vera.ttf", "VeraBd.ttf", "VeraIt.ttf", "VeraBI.ttf")])
    fam, paths = choice
    names = [f"OA-{fam.replace(' ', '')}-{k}" for k in ("R", "B", "I", "BI")]
    fonts = [_load_ttf(nm, p) for nm, p in zip(names, paths)]
    addMapping(names[0], 0, 0, names[0])
    addMapping(names[0], 1, 0, names[1])
    addMapping(names[0], 0, 1, names[2])
    addMapping(names[0], 1, 1, names[3])
    from reportlab.pdfbase import pdfmetrics
    pdfmetrics.registerFontFamily(names[0], normal=names[0], bold=names[1], italic=names[2], boldItalic=names[3])
    covers = [set(f.face.charToGlyph) for f in fonts]
    _FONTS["main"] = {"family": fam, "names": names, "covers": covers[0], "files": [p.name for p in paths]}
    return _FONTS["main"]


def _fallback_fonts(missing: set[int]) -> list[tuple[str, set]]:
    """Registered fallback fonts, tried in order, loaded only when the text needs a character the main font lacks."""
    out = []
    left = set(missing)
    for fam, fn in _FALLBACKS:
        if not left:
            break
        key = "fb:" + fn
        if key not in _FONTS:
            p = _find_font(fn)
            try:
                f = _load_ttf("OAFB-" + fn.split(".")[0], p) if p else None
                _FONTS[key] = (f.fontName, set(f.face.charToGlyph)) if f else None
            except Exception as exc:
                _log(f"_fallback_fonts, {fn}: {exc}")
                _FONTS[key] = None
        ent = _FONTS[key]
        if ent and left & ent[1]:
            out.append(ent)
            left -= ent[1]
    return out


def _cname(cp: int) -> str:
    try:
        return unicodedata.name(chr(cp))
    except ValueError:
        return "unnamed"


def pdf_coverage(texts: list[str]) -> dict:
    """Which characters of `texts` the PDF fonts cannot show: {missing: [{char, code, name}], fallback: [...]}."""
    main = pdf_fonts()
    used = {ord(c) for t in texts for c in t if c not in "\n\r\t"}
    need = used - main["covers"]
    fbs = _fallback_fonts(need) if need else []
    have = set()
    for _, cov in fbs:
        have |= cov
    gone = sorted(need - have)
    return {"family": main["family"], "fallback_fonts": [n for n, _ in fbs],
            "missing": [{"char": chr(c), "code": f"U+{c:04X}", "name": _cname(c)} for c in gone]}


def build_pdf(title: str, author: str, chapters: list[tuple[str, list]], extras: dict | None = None) -> tuple[bytes, dict]:
    from reportlab.lib.enums import TA_CENTER, TA_LEFT
    from reportlab.lib.pagesizes import inch
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer

    main = pdf_fonts()
    extras = extras or {}
    tp, cover = extras.get("title_page"), extras.get("cover")
    author = tp["author"] if tp else author
    back = _back_matter(extras)
    texts = [title, author] + [h for h, _ in chapters] + [t for _, bl in chapters for b in bl if b[0] == "p" for t, _, _ in b[1]]
    texts += ([tp["volume"]] if tp else []) + [t for h, lines in back for t in [h, *lines]]
    cov = pdf_coverage(texts)
    fbs = _fallback_fonts({ord(c) for t in texts for c in t} - main["covers"])
    gone = {m["char"] for m in cov["missing"]}
    repl = "\ufffd" if 0xFFFD in main["covers"] else "?"

    def mark(t: str) -> str:
        out, cur = [], None
        for c in t:
            cp = ord(c)
            if c in "\r\n\t":
                c = " "
                cp = 32
            if cp in main["covers"]:
                f = None
            elif c in gone:
                c, f = repl, None
            else:
                f = next((nm for nm, cv in fbs if cp in cv), None)
            if f != cur:
                if cur:
                    out.append("</font>")
                if f:
                    out.append(f'<font name="{f}">')
                cur = f
            out.append("&amp;" if c == "&" else "&lt;" if c == "<" else "&gt;" if c == ">" else c)
        if cur:
            out.append("</font>")
        return "".join(out)

    def runs(rs):
        s = []
        for t, b, i in rs:
            m = mark(t)
            if i:
                m = f"<i>{m}</i>"
            if b:
                m = f"<b>{m}</b>"
            s.append(m)
        return "".join(s)
    f0 = main["names"][0]
    body = ParagraphStyle("oab", fontName=f0, fontSize=11, leading=16, alignment=TA_LEFT, firstLineIndent=18, spaceAfter=0)
    body1 = ParagraphStyle("oab1", parent=body, firstLineIndent=0)
    head = ParagraphStyle("oah", fontName=main["names"][1], fontSize=16, leading=22, alignment=TA_CENTER, spaceBefore=24, spaceAfter=20)
    big = ParagraphStyle("oat", parent=head, fontSize=26, leading=32, spaceBefore=140)
    sb = ParagraphStyle("oasb", parent=body1, alignment=TA_CENTER, spaceBefore=10, spaceAfter=10)
    story = []
    if cover:
        scale = min(4.2 * inch / cover["w"], 7.0 * inch / cover["h"])
        story += [Image(io.BytesIO(cover["jpeg"]), width=cover["w"] * scale, height=cover["h"] * scale), PageBreak()]
    story.append(Paragraph(mark(title), big))
    if author:
        story.append(Paragraph(mark(author), ParagraphStyle("oaa", parent=sb, fontSize=13)))
    if tp and tp["volume"]:
        story.append(Paragraph(mark(tp["volume"]), ParagraphStyle("oav", parent=sb, fontSize=13)))
    buf = io.BytesIO()
    for head_text, blocks in chapters:
        story += [PageBreak(), Paragraph(mark(head_text), head)]
        first = True
        for b in blocks:
            if b[0] == "br":
                story.append(Paragraph("* * *", sb))
                first = True
            else:
                story.append(Paragraph(runs(b[1]), body1 if first else body))
                first = False
    for head_text, lines in back:
        story += [PageBreak(), Paragraph(mark(head_text), head)]
        story += [Paragraph(mark(t), body1) for t in lines]
    doc = SimpleDocTemplate(buf, pagesize=(6 * inch, 9 * inch), leftMargin=0.8 * inch, rightMargin=0.8 * inch,
                            topMargin=0.8 * inch, bottomMargin=0.8 * inch, title=title or "Untitled", author=author or "", invariant=1)
    doc.build(story)
    return buf.getvalue(), cov


# ------------------------------------------------------------------------------------------------ export actions
def _safe_name(s: str, default: str = "export") -> str:
    s = re.sub(r"[^A-Za-z0-9._-]+", "-", str(s or "")).strip("-.")[:80]
    return s or default


def _export_dir_ok(ctx, folder: Path) -> Path:
    folder = Path(folder).expanduser().resolve()
    books = Path(store.PATHS["books"]).resolve()
    try:
        from ..app import find_books
        inside = [books, *(Path(b["path"]).resolve() for b in find_books())]
    except Exception as exc:
        _log()
        raise ValueError("The list of your books could not be read, so the app cannot tell whether that folder belongs "
                         f"to a book. Nothing was written. ({user_message(exc)})") from None
    for bad in inside:
        if folder == bad or bad in folder.parents:
            raise ValueError("Exports cannot go inside a book's folder or the books folder. Pick another folder (the default is exports/).")
    if folder.exists() and not folder.is_dir():
        raise ValueError("That path is a file, not a folder.")
    return folder


def _default_folder(ctx) -> Path:
    return Path(ctx.root) / "exports"


def _book_meta(bk) -> tuple[str, str, str]:
    return bk.title, str(bk.config.get("author") or "").strip(), str(bk.config.get("language") or "en").strip() or "en"


def _pick(bk, chapters, n):
    have = set(_chapters(bk, n))
    out = []
    for c in chapters or []:
        c = int(c)
        if c not in have:
            raise ValueError(f"chapter {c} does not exist" + (" (or is past the as-of chapter)" if n is not None else ""))
        if c not in out:
            out.append(c)
    return sorted(out)


@action("pub.export_info")
def export_info(ctx, book: str, n: int | None = None) -> dict:
    bk = ctx.book(book)
    cal = _cal_data(bk)
    pubset = {int(k) for k in cal["out"]}
    rows = []
    for c in _chapters(bk, n):
        info = bk.chapter_info(c) or {}
        rows.append({"n": c, "title": _title_of(bk, c), "words": info.get("words") or 0, "published": c in pubset})
    fam = None
    try:
        fam = pdf_fonts()["family"]
    except Exception:
        _log()
        fam = "not available on this PC; the details are in app.log"
    return {"chapters": rows, "n": n, "folder": str(_default_folder(ctx)), "slug": bk.slug, "pdf_font": fam,
            "formats": ["txt", "epub", "docx", "pdf", "split"],
            "empty": None if rows else none_yet(bk, n, "No chapters yet. Written chapters appear here, ready to export.")}


@action("pub.export_text")
def export_text(ctx, book: str, chapter: int, style: str = "plain", include_title: bool = True) -> dict:
    bk = ctx.book(book)
    chapter = int(chapter)
    if chapter not in bk.chapter_numbers():
        raise ValueError(f"chapter {chapter} does not exist")
    if style not in ("plain", "marked"):
        raise ValueError("style is plain or marked")
    text = platform_text(bk, chapter, style, bool(include_title))
    return {"n": chapter, "text": text, "words": count_words(text), "chars": len(text)}


@action("pub.pick_folder")
def pick_folder(ctx, start: str = "") -> dict:
    """Open the system folder dialog (never in tests). Returns {folder} (empty when cancelled)."""
    if ctx.dry:
        return {"error": "The folder dialog is off in self-tests. Type the folder path instead."}
    win = getattr(ctx.api, "_win", None)
    if not (win and win.hwnd):
        return {"error": "No window to attach the dialog to. Type the folder path instead."}
    return {"folder": filedialog.pick(win.hwnd, start or str(_default_folder(ctx)))}


def _build_all(bk, chapters: list[int], formats: list[str], style: str, include_title: bool, extras: dict | None = None):
    title, author, lang = _book_meta(bk)
    chs = []
    for c in chapters:
        t, blocks = _chapter_blocks(bk, c)
        chs.append((c, _heading(c, t), blocks))
    first, last = chapters[0], chapters[-1]
    span = f"ch{first}" if first == last else f"ch{first}-{last}"
    base = f"{_safe_name(bk.slug)}-{span}"
    files, extra = {}, {}
    for f in formats:
        if f == "txt":
            parts = [(h + "\n\n" if include_title else "") + block_text(bl, style) for _, h, bl in chs]
            files[f"{base}.txt"] = ("\n\n\n".join(parts).strip() + "\n").encode("utf-8")
        elif f == "split":
            for c, h, bl in chs:
                files[f"{_safe_name(bk.slug)}-chapter-{c}.txt"] = ((h + "\n\n" if include_title else "") + block_text(bl, style) + "\n").encode("utf-8")
        elif f == "epub":
            files[f"{base}.epub"] = build_epub(title, author, lang, [(h, bl) for _, h, bl in chs], extras=extras)
        elif f == "docx":
            files[f"{base}.docx"] = build_docx(title, author, [(h, bl) for _, h, bl in chs], extras)
        elif f == "pdf":
            data, cov = build_pdf(title, author, [(h, bl) for _, h, bl in chs], extras)
            files[f"{base}.pdf"] = data
            extra["pdf"] = cov
    return files, extra


def _note_export(bk, chapters: list[int], paths: list[Path]) -> None:
    """Remember in app/exports.json which chapters were exported (the pipeline's "exported" step reads it). `files` holds
    the range files, whose name says "ch1-9" even when only some of 1 to 9 are inside."""
    day = dt.date.today().isoformat()

    def add(cur):
        chs = cur.get("chapters") if isinstance(cur.get("chapters"), dict) else {}
        fs = cur.get("files") if isinstance(cur.get("files"), dict) else {}
        chs.update({str(c): day for c in chapters})
        for p in paths:
            if "-chapter-" not in p.name:
                fs[os.path.normcase(str(p))] = day
        return {**cur, "chapters": chs, "files": dict(list(fs.items())[-500:])}
    try:
        store.update(_bf(bk, "exports"), add, {})
    except (ValueError, OSError):  # the export itself is saved: a damaged record must not make it look failed
        _log()


def _cover_jpeg(bk, cover_id: str) -> dict:
    """One picture from Covers, as the export builders take it."""
    from PIL import Image
    c = next((c for c in _covers_data(bk).get("covers") or [] if isinstance(c, dict) and str(c.get("id")) == str(cover_id)), None)
    media = (Path(bk.path) / "app" / "media").resolve()
    p = (media / str((c or {}).get("file") or "")).resolve()
    if c is None or media not in p.parents or not p.is_file():
        raise ValueError("this volume's cover is not in Covers any more. Pick another one in Plan, Arcs, Volumes")
    try:
        with Image.open(p) as im:
            im = im.convert("RGB")
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=92)
            return {"jpeg": buf.getvalue(), "w": im.width, "h": im.height}
    except OSError:
        raise ValueError("this volume's cover could not be read. Pick another one in Plan, Arcs, Volumes") from None


@action("pub.export_write")
def export_write(ctx, book: str, chapters: list, formats: list, folder: str = "", style: str = "plain",
                 include_title: bool = True, overwrite: bool = False, n: int | None = None,
                 extras: dict | None = None) -> dict:
    """Build the chosen formats and save them in `folder` (default exports/). Writes nothing and says which files exist when
    one is already there and `overwrite` is false."""
    bk = ctx.book(book)
    chs = _pick(bk, chapters, n)
    if not chs:
        raise ValueError("pick at least one chapter")
    fmts = [f for f in dict.fromkeys(formats or []) if f in ("txt", "epub", "docx", "pdf", "split")]
    if not fmts or len(fmts) != len(set(formats or [])):
        raise ValueError("pick at least one format: txt, epub, docx, pdf or split")
    if style not in ("plain", "marked"):
        raise ValueError("style is plain or marked")
    dest = _export_dir_ok(ctx, Path(folder) if str(folder or "").strip() else _default_folder(ctx))
    added = None
    if extras and set(fmts) & {"epub", "docx", "pdf"}:
        from . import release
        extras = dict(extras) if isinstance(extras, dict) else {}
        own = extras.pop("cover_id", None) if extras.get("cover") else None      # a volume's cover, not the novel's
        if own:
            extras["cover"] = False
        added = release.export_extras(bk, chs, extras)
        if own:
            added = {**(added or {}), "cover": _cover_jpeg(bk, own)}
    files, extra = _build_all(bk, chs, fmts, style, bool(include_title), added)
    exists = sorted(nm for nm in files if (dest / nm).exists())
    if exists and not overwrite:
        return {"written": [], "needs_confirm": True, "exists": exists, "folder": str(dest),
                "note": "These files are already in the folder. Nothing was written."}
    _write_all(dest, files)
    out = [{"name": nm, "path": str(dest / nm), "bytes": len(data)} for nm, data in files.items()]
    _note_export(bk, chs, [dest / nm for nm in files] if "split" not in fmts or len(fmts) > 1 else [])
    return {"written": out, "folder": str(dest), "replaced": exists, "pdf": extra.get("pdf"), "chapters": chs}


# ============================================================================================== checklist (46)
_DEFAULT_LIMITS = {"ordinary": [1200, 1500], "first": 1600, "intense": 1800}


def guide_limits(root) -> dict:
    out = dict(_DEFAULT_LIMITS, source="built-in defaults (the guide could not be read)", file=GUIDE_REL)
    try:
        text = (Path(root) / GUIDE_REL).read_text(encoding="utf-8")
    except OSError as exc:
        _log(f"guide_limits: {exc}")
        return out
    num = lambda s: int(s.replace(",", ""))
    found = 0
    m = re.search(r"Ordinary chapters run ([\d,]+) to ([\d,]+) words", text)
    if m:
        out["ordinary"] = [num(m.group(1)), num(m.group(2))]
        found += 1
    m = re.search(r"Chapter 1 may run to about ([\d,]+)", text)
    if m:
        out["first"] = num(m.group(1))
        found += 1
    m = re.search(r"intense chapters[^\n]*?up to about ([\d,]+)", text)
    if m:
        out["intense"] = num(m.group(1))
        found += 1
    if found:
        out["source"] = f"{GUIDE_REL} section 7" + ("" if found == 3 else " (partly; the rest are defaults)")
    return out


_NOTE_PATTERNS = [(re.compile(r"\b(?:TODO|FIXME|TBD|XXX|WIP)\b"), "TODO/TBD marker"),
                  (re.compile(r"\bTK\b"), "TK placeholder"),
                  (re.compile(r"<!--|-->"), "HTML comment"),
                  (re.compile(r"\{\{|\}\}"), "template braces"),
                  (re.compile(r"\[[^\]\n]{0,80}\b(?:note|todo|insert|fix|check|tk|expand|rewrite|placeholder)\b[^\]\n]{0,80}\]", re.I), "[bracketed note]"),
                  (re.compile(r"\((?:note|todo|author'?s? note)\s*:[^)\n]{0,100}\)", re.I), "(note: ...)"),
                  (re.compile(r"\blorem ipsum\b", re.I), "lorem ipsum"),
                  (re.compile(r"\?\?\?+"), "???")]
_NOTE_NEED = [("TODO", "FIXME", "TBD", "XXX", "WIP"), ("TK",), ("<!--", "-->"), ("{{", "}}"), ("[",), ("(",), ("orem", "OREM"), ("???",)]
_DOUBLE = re.compile(r"\b([A-Za-z][A-Za-z']*)\s+\1\b", re.I)
_DOUBLE_OK = {"had", "that", "ha", "no", "so", "very", "bye", "knock", "tick", "go", "yes", "now"}


def _snip(text: str, a: int, b: int, pad: int = 28) -> str:
    s = text[max(0, a - pad):b + pad].replace("\n", " ")
    return ("..." if a > pad else "") + s + ("..." if b + pad < len(text) else "")


_CHECK_CACHE: dict = {}


_FILE_CHECKS: dict = {}   # (chapter file, its size and time, every other input) -> (items, words, title, why)


def _read_chapters(bk) -> dict:
    """{n: ((mtime, size), body, words)} for chapters the book has not parsed yet: one read gives the title, the word count
    and the text, where chapter_info and chapter_body would each open the file. Chapters already parsed are left out."""
    out = {}
    for n, p in bk.chapter_files().items():
        def load(q, n=n):  # what Book._load_chapter_info gives, keeping the text
            st = q.stat()
            meta, body = split_frontmatter(read_text(q), bk.rel(q))
            words = count_words(body)
            out[n] = ((st.st_mtime_ns, st.st_size), body.strip(), words)
            return {"meta": meta, "words": words}
        try:
            bk.cache.get(p, load)
        except (BookError, OSError):
            pass  # chapter_info reports it
    return out


def _check_file(bk, n: int, title: str, limits: dict, plan_words, dup: bool, read: dict | None) -> tuple:
    """(items, words, title, why) for chapter n, kept until its file or another input changes."""
    p = bk.chapter_files()[n]
    try:
        st = p.stat()
        sig = (st.st_mtime_ns, st.st_size)
    except OSError:
        sig = None
    key = (str(p), sig, title, n, json.dumps(limits, sort_keys=True, default=str), str(plan_words), dup)
    got = (read or {}).pop(n, None)
    hit = _FILE_CHECKS.get(key)
    if hit is None:
        why = ""
        if got and got[0] == sig:
            body, words = got[1], got[2]
        else:
            body, own, why = loose_chapter(bk, n)
            words = None
            if why == NOT_UTF8:
                title = title or own
        if body is None:
            items = [{"id": "readable", "label": "Chapter file", "status": "fail", "examples": [], "by": "app",
                      "detail": bad_note({n: why})}]
            return items, 0, title, why
        words = count_words(body) if words is None else words
        items = _check_text(title, body, n, limits, plan_words, (), dup, words)
        if why:
            items.insert(0, {"id": "readable", "label": "Saved as UTF-8 text", "status": "fail", "examples": [], "by": "app",
                             "detail": bad_note({n: why})})
        if len(_FILE_CHECKS) > 6000:
            _FILE_CHECKS.clear()
        hit = _FILE_CHECKS[key] = (items, words, title, why)
    return ([dict(i, examples=list(i["examples"])) for i in hit[0]], *hit[1:])


def check_text(title: str, body: str, n: int, limits: dict, plan_words=None, other_titles=(), duplicate=None) -> list[dict]:
    """Cached by the exact text and inputs, so reloading the Checklist on a long book only redoes chapters that changed."""
    if duplicate is None:
        other_titles = tuple(other_titles)
    key = (hashlib.md5((body or "").encode("utf-8", "replace")).hexdigest(), title, n, json.dumps(limits, sort_keys=True, default=str),
           plan_words, other_titles if duplicate is None else None, duplicate)
    hit = _CHECK_CACHE.get(key)
    if hit is None:
        if len(_CHECK_CACHE) > 4000:
            _CHECK_CACHE.clear()
        hit = _CHECK_CACHE[key] = _check_text(title, body, n, limits, plan_words, other_titles, duplicate)
    return [dict(i, examples=list(i["examples"])) for i in hit]


def _check_text(title: str, body: str, n: int, limits: dict, plan_words=None, other_titles=(), duplicate=None,
                words: int | None = None) -> list[dict]:
    """Every check the app can do on one chapter's text. Each item: id, label, status (ok/warn/fail/info), detail, examples."""
    items = []

    def add(id_, label, status, detail, examples=None):
        items.append({"id": id_, "label": label, "status": status, "detail": detail, "examples": (examples or [])[:6], "by": "app"})
    # title
    t = (title or "").strip()
    if not t:
        add("title", "Chapter title", "fail", "This chapter has no title in its front matter. Sites show it in the chapter list.")
    elif re.fullmatch(r"(?i)(untitled|chapter\s*\d*|title|tbd|todo)", t):
        add("title", "Chapter title", "warn", f"The title '{t}' looks like a placeholder.")
    elif duplicate if duplicate is not None else t in set(other_titles):
        add("title", "Chapter title", "warn", f"Another chapter has the same title ('{t}').")
    else:
        add("title", "Chapter title", "ok", f"'{t}'")
    # length
    words = count_words(body) if words is None else words
    lo, hi = limits["ordinary"]
    cap = limits["first"] if n == 1 else hi
    note = ""
    try:
        if plan_words and int(plan_words) > hi:
            cap = max(cap, limits["intense"])
            note = f" The plan marks this chapter as longer (words: {int(plan_words)}), so up to {cap} is allowed."
    except (TypeError, ValueError):
        pass
    rng = f"{lo:,} to {cap:,}"
    if words < lo:
        add("length", "Length", "warn", f"{words:,} words, under the guide's {rng}.{note}")
    elif words > cap:
        add("length", "Length", "warn", f"{words:,} words, over the guide's {rng}. The guide says a chapter that needs more room becomes two chapters.")
    else:
        add("length", "Length", "ok", f"{words:,} words (guide: {rng}).{note}")
    # dashes
    dashes = [m for m in re.finditer("[\u2014\u2013]", body + "\n" + (title or ""))]
    if dashes:
        full = body + "\n" + (title or "")
        add("dashes", "No em or en dashes", "fail", f"{len(dashes)} found. The guide bans them (cut-off speech ends in a plain hyphen).",
            [_snip(full, m.start(), m.end()) for m in dashes])
    else:
        add("dashes", "No em or en dashes", "ok", "None found.")
    # leftover notes
    hits = []
    both = body + "\n" + (title or "")
    for (rx, name), need in zip(_NOTE_PATTERNS, _NOTE_NEED):
        if need and not any(x in both for x in need):
            continue                       # cheap test first: most chapters contain none of these
        for m in rx.finditer(both):
            hits.append((name, _snip(both, m.start(), m.end())))
    if hits:
        add("leftovers", "No leftover notes or TODO text", "fail", f"{len(hits)} found: " + ", ".join(sorted({h[0] for h in hits})) + ".",
            [f"{a}: {b}" for a, b in hits])
    else:
        add("leftovers", "No leftover notes or TODO text", "ok", "No TODO, TBD, bracketed notes or comments found.")
    # doubled words
    dbl, ndbl = [], 0
    for para in re.split(r"\n\s*\n", body):
        for m in _DOUBLE.finditer(para):
            if m.group(1).lower() in _DOUBLE_OK:
                continue
            ndbl += 1
            if len(dbl) < 6:          # only the first few are shown; counting is cheap, snippets are not
                dbl.append(_snip(para, m.start(), m.end()))
    if ndbl:
        add("doubled", "No doubled words", "warn", f"{ndbl} possible repeat(s). Some may be intended.", dbl)
    else:
        add("doubled", "No doubled words", "ok", "None found.")
    # quotes
    paras = [p.strip() for p in re.split(r"\n\s*\n", body) if p.strip() and not _SCENE.match(p)]
    bad, curly, straight = [], 0, 0
    for i, p in enumerate(paras):
        nxt = paras[i + 1] if i + 1 < len(paras) else ""
        o, c = p.count("\u201c"), p.count("\u201d")
        s = p.count('"')
        curly += o + c
        straight += s
        if o > c and not nxt.startswith("\u201c"):
            bad.append(("opened but not closed", p))
        elif c > o:
            bad.append(("closed but never opened", p))
        if s % 2 == 1 and not nxt.startswith('"'):
            bad.append(("straight quote left open", p))
    if bad:
        add("quotes", "Quotes are closed", "warn", f"{len(bad)} paragraph(s) where a quote looks unclosed. Speech that runs over several paragraphs is allowed.",
            [f"{why}: {p[:90]}" for why, p in bad])
    else:
        add("quotes", "Quotes are closed", "ok", "Every opened quote is closed.")
    if curly and straight:
        add("quote_style", "One quote style", "info", f"Both curly ({curly}) and straight ({straight}) quotes appear. Mixed styles can look uneven on a site.")
    return items


def _book_notes(bk) -> dict:
    d = store.read(_bf(bk, "publish-notes"), {})
    d = d if isinstance(d, dict) else {}
    d.setdefault("book", {})
    d.setdefault("chapters", {})
    return d


MANUAL_CHAPTER = [("spelling", "Read it once for spelling. Typos are the fourth most common reader complaint (writing guide section 6); the app only checks the listed patterns."),
                  ("paste", "Paste it into the site's editor (or its preview) and check that italics, scene breaks and quotes survive."),
                  ("spoilers", "Check that the author note and the title do not spoil a later chapter."),
                  ("voice", "Read the opening aloud once: the app cannot judge whether it hooks a reader.")]
MANUAL_BOOK = [("ai_tag", "Royal Road: the AI-Assisted tag is set on the fiction page if you use it (KB 114 in the report). Tag it honestly."),
               ("wn_editor", "WebNovel: you told the editor how the book is written and asked what human rewriting they expect, before signing."),
               ("history", "You keep each chapter's edit history. The app keeps versions of every file it changes (Settings, Version history)."),
               ("cover", "A cover is chosen (Covers view) and checked against the site's own cover rules."),
               ("blurb", "The blurb and tags are set on each site and read well cut off in a listing (Title lab view)."),
               ("warnings", "Content warnings are set on the site if it has a place for them.")]


def _issues_by_chapter(ctx, bk) -> tuple[dict, str]:
    """(lint problems grouped by chapter, ""), or ({}, why) when lint itself failed. Read once: lint of a long book is
    the slow part."""
    out: dict = {}
    try:
        for i in ctx.issues(str(bk.path)):
            if i.ch is not None and i.level in ("error", "warn"):
                out.setdefault(i.ch, []).append(i)
    except Exception as exc:
        _log()
        return {}, user_message(exc)
    return out, ""


def check_chapter_data(ctx, bk, n: int, limits=None, titles=None, notes=None, issues_by_ch=None, title_counts=None,
                       read=None) -> dict:
    limits = limits or guide_limits(ctx.root)
    notes = notes if notes is not None else _book_notes(bk)
    titles = titles if titles is not None else {c: _title_of(bk, c) for c in bk.chapter_numbers()}
    mine = titles.get(n, "")
    dup = bool(mine) and (title_counts.get(mine, 0) > 1 if title_counts is not None else
                          any(t == mine for c, t in titles.items() if c != n))
    plan_words = None
    try:
        plan_words = (bk.plan().get(n) or {}).get("words")
    except Exception as exc:
        _log(f"check_chapter_data, planned words of chapter {n}: {exc}")
    items, words, title, _ = _check_file(bk, n, mine, limits, plan_words, dup, read)
    # continuity from lint
    if issues_by_ch is None:
        issues_by_ch = _issues_by_chapter(ctx, bk)
    by_ch, lint_failed = issues_by_ch
    issues = by_ch.get(n, [])
    if lint_failed:
        items.append({"id": "continuity", "label": "Continuity could not be checked", "status": "fail", "by": "app",
                      "detail": f"The continuity check failed, so this chapter was not checked for continuity. {lint_failed}",
                      "examples": []})
    elif issues:
        worst = "fail" if any(i.level == "error" for i in issues) else "warn"
        items.append({"id": "continuity", "label": "Continuity (lint)", "status": worst, "by": "app",
                      "detail": f"{len(issues)} lint problem(s) for this chapter. Open Problems to read them.",
                      "examples": [f"{i.code}: {i.msg}" for i in issues]})
    else:
        ingested = n in bk.facts()
        items.append({"id": "continuity", "label": "Continuity (lint)", "status": "ok" if ingested else "info", "by": "app",
                      "detail": "No lint problems for this chapter." if ingested else
                      "No lint problems, but this chapter is not ingested yet, so lint has not checked it against canon.", "examples": []})
    ch = notes["chapters"].get(str(n)) or {}
    an = str(ch.get("author_note") or "").strip()
    items.append({"id": "author_note", "label": "Author note", "status": "ok" if an else "info", "by": "app",
                  "detail": "Set: " + an[:140] if an else "None set. Optional; add one below if the site should show it.", "examples": []})
    cw = list(ch.get("warnings") or []) + list(notes["book"].get("warnings") or [])
    items.append({"id": "warnings", "label": "Content warnings", "status": "ok" if cw else "info", "by": "app",
                  "detail": ("Recorded: " + ", ".join(dict.fromkeys(cw))) if cw else
                  "None recorded for this chapter or the book. The app cannot judge content: decide what readers should be told.", "examples": []})
    checked = set(ch.get("checked") or [])
    manual = [{"id": k, "label": v, "done": k in checked} for k, v in MANUAL_CHAPTER]
    return {"n": n, "title": title, "items": items, "words": words,
            "fail": sum(1 for i in items if i["status"] == "fail"), "warn": sum(1 for i in items if i["status"] == "warn"),
            "manual": manual, "author_note": an, "warnings": list(ch.get("warnings") or []),
            "ready": not any(i["status"] == "fail" for i in items) and all(m["done"] for m in manual)}


@action("pub.check_chapter")
def check_chapter(ctx, book: str, chapter: int) -> dict:
    bk = ctx.book(book)
    chapter = int(chapter)
    if chapter not in bk.chapter_numbers():
        raise ValueError(f"chapter {chapter} does not exist")
    notes = _book_notes(bk)
    out = check_chapter_data(ctx, bk, chapter, notes=notes)
    out["limits"] = guide_limits(ctx.root)
    out["book_warnings"] = list(notes["book"].get("warnings") or [])
    out["by_you_book"] = [{"id": k, "label": v, "done": k in set(notes["book"].get("checked") or [])} for k, v in MANUAL_BOOK]
    out["scope"] = {"app": "title, length against the writing guide, em/en dashes, leftover notes, doubled words, unclosed quotes, "
                           "author note, content warnings you recorded, lint (continuity) problems",
                    "you": "spelling, how it looks after pasting into the site, spoilers in the title or note, whether it hooks, "
                           "and everything under the book-level list"}
    return out


@action("pub.check_all")
def check_all(ctx, book: str, n: int | None = None) -> dict:
    """One row per chapter with its counts of failed and warned checks (the same checks as pub.check_chapter)."""
    bk = ctx.book(book)
    limits = guide_limits(ctx.root)
    notes = _book_notes(bk)
    read = _read_chapters(bk)
    titles = {c: _title_of(bk, c) for c in bk.chapter_numbers()}
    by_ch = _issues_by_chapter(ctx, bk)
    counts: dict = {}
    for t in titles.values():
        counts[t] = counts.get(t, 0) + 1
    rows = []
    for c in _chapters(bk, n):
        r = check_chapter_data(ctx, bk, c, limits, titles, notes, by_ch, counts, read)
        rows.append({"n": c, "title": r["title"], "fail": r["fail"], "warn": r["warn"],
                     "words": r["words"],
                     "manual_done": sum(1 for m in r["manual"] if m["done"]), "manual_total": len(r["manual"]),
                     "ready": r["ready"], "problems": [i["label"] for i in r["items"] if i["status"] in ("fail", "warn")]})
    return {"rows": rows, "n": n, "limits": limits, "book_warnings": list(notes["book"].get("warnings") or []),
            "by_you_book": [{"id": k, "label": v, "done": k in set(notes["book"].get("checked") or [])} for k, v in MANUAL_BOOK],
            "empty": None if rows else none_yet(bk, n, "No chapters yet, so there is nothing to check.")}


@action("pub.note_set")
def note_set(ctx, book: str, chapter: int | None = None, author_note: str | None = None, warnings: list | None = None) -> dict:
    bk = ctx.book(book)
    if chapter is not None and int(chapter) not in bk.chapter_numbers():
        raise ValueError(f"chapter {chapter} does not exist")
    note = None if author_note is None else _s(author_note, 3000, "author note")
    warns = None
    if warnings is not None:
        if not isinstance(warnings, list) or len(warnings) > 20:
            raise ValueError("up to 20 content warnings")
        warns = list(dict.fromkeys(_s(w, 60, "content warning") for w in warnings if str(w).strip()))

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.setdefault("book", {})
        cur.setdefault("chapters", {})
        tgt = cur["book"] if chapter is None else cur["chapters"].setdefault(str(int(chapter)), {})
        if note is not None and chapter is not None:
            tgt["author_note"] = note
        if warns is not None:
            tgt["warnings"] = warns
        return cur
    store.update(_bf(bk, "publish-notes"), apply, {})
    return {"ok": True}


@action("pub.check_set")
def check_set(ctx, book: str, item: str, done: bool, chapter: int | None = None) -> dict:
    """Tick or untick one of the things you have to check yourself (per chapter, or book-level when chapter is empty)."""
    bk = ctx.book(book)
    allowed = {k for k, _ in (MANUAL_BOOK if chapter is None else MANUAL_CHAPTER)}
    if item not in allowed:
        raise ValueError("unknown checklist item")
    if chapter is not None and int(chapter) not in bk.chapter_numbers():
        raise ValueError(f"chapter {chapter} does not exist")

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur.setdefault("book", {})
        cur.setdefault("chapters", {})
        tgt = cur["book"] if chapter is None else cur["chapters"].setdefault(str(int(chapter)), {})
        s = set(tgt.get("checked") or [])
        (s.add if done else s.discard)(item)
        tgt["checked"] = sorted(s)
        return cur
    store.update(_bf(bk, "publish-notes"), apply, {})
    return {"ok": True}


# ================================================================================================ rules (47)
GRADES = {"O": "read on the platform's own page", "S": "secondhand (news, blog, community)", "V": "from a vendor or competitor",
          "A": "author self-report", "U": "unconfirmed or sources conflict", "D": "the report's own arithmetic"}


def _f(text, grade, where, needle=""):
    return {"text": text, "grade": grade, "where": where, "needle": needle or ""}


PLATFORMS = [
    {"key": "webnovel", "name": "WebNovel (Inkstone)",
     "ai": [_f("A story \"generated almost entirely by AI with little or no human editing\" will not be considered for a contract. AI may help with grammar, brainstorming and plot.",
               "O", "report section 6; Inkstone podcast recap 20 Sep 2026", "generated almost entirely by AI with little or no human editing"),
            _f("\"AI can be a tool, but it cannot be the author.\" Editors say they can tell AI text.", "O", "report section 6", "AI can be a tool, but it cannot be the author."),
            _f("No page the report found says how much human rewriting is enough. A human-directed book with real rewriting is a grey zone to clear with an editor before signing.",
               "U", "report section 5.1 and 6", "which should be clarified with an editor before signing")],
     "disclosure": [_f("The report found no disclosure form or tag on WebNovel. The rule is about what the story is, so tell the editor plainly how the book is written when you apply, and ask what their review looks for.",
                       "O", "report section 6 (suggested step)", "ask a WebNovel editor in the contract application what their review looks for")],
     "contract": [_f("Signed works cannot be published or contracted on other platforms. Free chapters elsewhere are allowed \"for promotional purposes only\".", "O",
                     "Author Benefits page, Dec 2026", "Works signed with WebNovel cannot be published or contracted on other platforms"),
                  _f("Apply at 12,000 published words. The newest official reply time is 14 days (an older article said 7 business days).", "O", "report 1.1", "At 12,000 published words"),
                  _f("About one in ten applicants is contracted. Up to 3 applications and 3 rounds of editor feedback per book; a rejected book cannot reapply.", "O", "report 1.1",
                     "Up to 3 applications and 3 rounds of editor feedback per book"),
                  _f("Contract terms are confidential. The only detail is Writer Beware's 2023 review (exclusive, perpetual licence, 50% of net revenue); it is three years old.", "S",
                     "report 1.1", "Rights terms are not public"),
                  _f("A non-exclusive contract was reported in 2023. No 2026 page mentions one, so assume it is gone.", "U", "report 1.1", "so assume it is gone"),
                  _f("WebNovel's revenue percentage, coin value, contract term and reversion terms are not confirmed from an official source.", "U", "report section 7",
                     "WebNovel's revenue percentage, coin value, contract term and reversion terms from an official source")],
     "money": [_f("Only contracted books can go premium. Premium chapters cannot be deleted.", "O", "report 1.2", "Only contracted books can go premium"),
               _f("The exact word or chapter trigger for going premium is not published.", "U", "report 1.2", "no official page I could read gives the word or chapter trigger")],
     "pace": [_f("Official bonuses need 1,500 words a day; editors suggest one to two chapters a day. During review, post at least every two days.", "O", "report 1.6 and 1.1",
                 "Official bonuses need 1,500 words a day")]},
    {"key": "royalroad", "name": "Royal Road",
     "ai": [_f("Royal Road runs its own AI text classifier (since 16 Nov 2026). Text it judges human gets a boost in the lists, including Rising Stars.", "O", "Royal Road blog 85, report 2.3",
               "Novels that are detected as human-written will receive a boost in the lists"),
            _f("The accuracy figures (99.9962% on known-human text, about 99.5% on AI text) are Royal Road's own, with no outside check.", "O", "report 2.3",
               "These are Royal Road's own figures with no outside check"),
            _f("\"Anything that rewrites your sentences or paragraphs\" raises the chance of a flag; basic Grammarly does not.", "O", "report 2.3", "anything that rewrites your sentences or paragraphs"),
            _f("A Writathon entry is disqualified when more than 30% of chapters are flagged AI, and the Writathon bars AI-generated stories.", "O", "report 2.2 and 2.3",
               "More than 30% of chapters flagged AI disqualifies a Writathon entry"),
            _f("Whether Claude text that a human line-edits heavily still gets flagged is unknown.", "U", "report 2.3", "Whether Claude text that a human line-edits heavily still gets flagged is unknown")],
     "disclosure": [_f("Authors are asked to tag stories \"AI-Assisted\" or \"AI-Generated\" (Knowledge Base 114). Tag this novel honestly. The report says tagging alone does not lower visibility.", "O",
                       "report 2.3 and section 6", "tagging alone does not lower visibility")],
     "contract": [_f("No contract and no exclusivity: you keep all rights. Royal Road does not require removal for a Kindle deal; it uses the Stub status for exclusivity contracts.", "O",
                     "report 2.2, 5.1", "Royal Road does not require removal for a Kindle deal"),
                  _f("Patreon links are barred from the fiction description (KB 84); donation links go in the bar under chapters.", "O", "report 2.2", "Patreon links are barred from the fiction description")],
     "money": [_f("Royal Road pays authors nothing from ads or Premium that any official page shows. Money comes from Patreon, Ream or Kindle.", "O", "report 2.2",
                  "Royal Road pays authors nothing from ads or Premium that any official page shows"),
               _f("2026 terms mention on-site reader support with author payouts (a beta). No fee split, minimum or eligibility rule was found.", "U", "report 2.2",
                  "I found no fee split, minimum, eligibility rule or locking mechanism")],
     "pace": [_f("The Rising Stars formula is secret. Hiatus is set automatically after 35 days without an update.", "O", "report 2.1", "The formula is secret")]},
    {"key": "scribblehub", "name": "ScribbleHub",
     "ai": [_f("\"Primarily\" AI-generated stories are prohibited, from an undated forum thread.", "S", "report section 6", "\"Primarily\" AI-generated stories prohibited")],
     "disclosure": [_f("Nothing official about ScribbleHub was confirmed, including any disclosure rule. Read its current rules yourself before posting.", "U", "report section 7",
                       "Anything official about ScribbleHub.")],
     "contract": [], "money": [_f("No payment path was found and the site could not be read; the report suggests using it only as a free mirror.", "U", "report 5.1",
                                  "ScribbleHub has no payment path and I could not read it")], "pace": []},
    {"key": "kindle", "name": "Kindle Direct Publishing and Kindle+",
     "ai": [_f("KDP's AI rules were not researched.", "U", "report section 6", "Not researched this session")],
     "disclosure": [_f("KDP's AI-content disclosure rules were not searched. Read KDP's own help pages before uploading a book.", "U", "report section 7", "KDP's AI-content disclosure rules (not searched)")],
     "contract": [_f("Kindle+ means a 90-day exclusivity window: chapters leave Royal Road during it.", "S", "report 5.1", "Chapters leave Royal Road during the 90-day exclusivity window")],
     "money": [], "pace": []},
    {"key": "closed", "name": "Sites that are closing",
     "ai": [], "disclosure": [], "contract": [],
     "money": [_f("Radish closed on 31 Dec 2025 and Kindle Vella closed in Feb 2025. Tapas ends service on 31 Mar 2027. Wattpad stopped selling Coins on 14 Dec 2026 and takes its paywalls down on 1 Mar 2027.", "O",
                  "report summary", "Radish closed on 31 Dec 2025")], "pace": []},
]

DISCLOSURE_LINE = ("This novel is written with AI assistance (Claude) and edited by the author. "
                   "Change this wording so it says exactly how you work, and use each site's own tag where it has one.")


def _report(ctx) -> dict:
    p = Path(ctx.root) / REPORT_REL
    out = {"path": REPORT_REL, "found": False, "date": "", "age_days": None, "text": ""}
    try:
        text = p.read_text(encoding="utf-8")
    except FileNotFoundError:
        return out
    except OSError as exc:
        _log(f"_report: {exc}")
        return out
    out["found"] = True
    out["text"] = re.sub(r"\s+", " ", text)
    m = re.search(r"Research report, (\d{1,2}) (\w{3}) (\d{4})", text)
    if m:
        try:
            d = dt.datetime.strptime(f"{m.group(1)} {m.group(2)} {m.group(3)}", "%d %b %Y").date()
            out["date"] = d.isoformat()
        except ValueError:
            pass
    sec = re.search(r"## 7\. What I could not confirm\n(.*?)\n## ", text, re.S)
    out["unconfirmed"] = [re.sub(r"\s+", " ", b).strip(" -") for b in (sec.group(1).split("\n- ") if sec else []) if b.strip(" -\n")]
    return out


@action("pub.rules")
def rules(ctx, today: str | None = None) -> dict:
    rep = _report(ctx)
    text = rep.pop("text", "")
    t = dt.date.fromisoformat(today) if today else dt.date.today()
    if rep["date"]:
        rep["age_days"] = (t - dt.date.fromisoformat(rep["date"])).days
    rep["stale"] = bool(rep["age_days"] is not None and rep["age_days"] > 60)
    plats = []
    for p in PLATFORMS:
        q = {"key": p["key"], "name": p["name"]}
        for sec in ("ai", "disclosure", "contract", "money", "pace"):
            q[sec] = []
            for f in p[sec]:
                v = bool(rep["found"] and re.sub(r"\s+", " ", f["needle"]) in text)
                q[sec].append({"text": f["text"], "grade": f["grade"], "where": f["where"], "verified": v,
                               "unconfirmed": f["grade"] == "U"})
        plats.append(q)
    return {"report": rep, "platforms": plats, "grades": GRADES, "disclosure_line": DISCLOSURE_LINE,
            "about_this_novel": ("This novel is drafted with Claude and edited by you. Royal Road and WebNovel both have rules about AI text. "
                                 "This page states what each site says. Nothing here is a way around a rule: where a site asks for a tag or a "
                                 "disclosure, use it."),
            "unconfirmed": rep.get("unconfirmed", []),
            "note": None if rep["found"] else f"The research report ({REPORT_REL}) was not found, so nothing here could be checked against it."}


# ============================================================================================ title lab (48)
_LAB = {}


def _lab(root):
    """The market lab's own code (research/lab/labkit), imported as it is. Read-only."""
    if "mod" in _LAB and _LAB["root"] == str(root):
        return _LAB["mod"]
    labdir = Path(root) / "research" / "lab"
    if not (labdir / "labkit").is_dir():
        raise RuntimeError("research/lab is missing, so titles cannot be scored")
    sys.path.insert(0, str(labdir))
    try:
        from labkit import commands, loader  # noqa: E402
    finally:
        try:
            sys.path.remove(str(labdir))
        except ValueError:
            pass
    _LAB.update(root=str(root), mod=(commands, loader))
    return _LAB["mod"]


def _num(rx, text):
    m = re.search(rx, text)
    return int(m.group(1)) if m else None


def run_lab(root, title: str, blurb: str = "", tags: list | None = None) -> dict:
    commands, loader = _lab(root)
    market = loader.load_market(Path(root), None)
    if not market.books:
        return {"error": "No market data yet, so the title cannot be scored. Run Research first (Research tab, Start research).",
                "warnings": list(market.warnings)[:5]}
    md = commands.cmd_title(market, title, blurb, tags or None, "novel", False)
    variants = []
    sec = md.split("Suggested variants", 1)
    if len(sec) == 2:
        for line in sec[1].splitlines():
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) == 4 and cells[2].isdigit():
                variants.append({"title": cells[0], "how": cells[1], "score": int(cells[2]), "change": cells[3]})
    m = re.search(r"data of (\d{4}-\d{2}-\d{2})", md)
    return {"title_score": _num(r"\*\*Title score (\d+)/100", md), "blurb_score": _num(r"\*\*Blurb score (\d+)/100", md),
            "combined": _num(r"Combined \(60% title, 40% blurb\): \*\*(\d+)/100", md), "variants": variants,
            "data_date": m.group(1) if m else "", "markdown": md}


def blurb_stats(blurb: str) -> dict:
    words = re.findall(r"\S+", blurb)
    return {"chars": len(blurb), "words": len(words), "paragraphs": len([p for p in re.split(r"\n\s*\n", blurb) if p.strip()]),
            "lab_reads_first": 500, "beyond_lab": max(0, len(blurb) - 500)}


def _tags(tags) -> list[str]:
    if isinstance(tags, str):
        tags = re.split(r"[,\n]", tags)
    return list(dict.fromkeys(_s(t, 40, "tag").upper().replace(" ", "") for t in (tags or []) if str(t).strip()))[:12]


@action("pub.title_score")
def title_score(ctx, book: str, title: str, blurb: str = "", tags: list | str | None = None) -> dict:
    ctx.book(book)
    title = _s(title, 200, "title")
    if not title:
        raise ValueError("type a title first")
    blurb = _s(blurb, 5000, "blurb")
    out = run_lab(ctx.root, title, blurb, _tags(tags))
    out["blurb_stats"] = blurb_stats(blurb)
    return out


@action("pub.title_list")
def title_list(ctx, book: str) -> dict:
    bk = ctx.book(book)
    d = store.read(_bf(bk, "titlelab"), {})
    d = d if isinstance(d, dict) else {}
    vs = d.get("versions") if isinstance(d.get("versions"), list) else []
    return {"versions": vs, "chosen": d.get("chosen") or "", "book_title": bk.title,
            "empty": None if vs else "No saved versions. Score a title and blurb, then save it to compare versions side by side."}


@action("pub.title_save")
def title_save(ctx, book: str, title: str, blurb: str = "", tags: list | str | None = None, note: str = "") -> dict:
    bk = ctx.book(book)
    title = _s(title, 200, "title")
    if not title:
        raise ValueError("type a title first")
    blurb = _s(blurb, 5000, "blurb")
    note = _s(note, 400, "note")
    tg = _tags(tags)
    scores = None
    try:
        r = run_lab(ctx.root, title, blurb, tg)
        if "error" not in r:
            scores = {"title": r["title_score"], "blurb": r["blurb_score"], "combined": r["combined"], "data_date": r["data_date"]}
    except Exception:
        _log()
    v = {"id": uuid.uuid4().hex[:8], "at": dt.datetime.now().strftime("%Y-%m-%d %H:%M"), "title": title, "blurb": blurb, "tags": tg,
         "note": note, "scores": scores, "blurb_stats": blurb_stats(blurb)}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        vs = cur.get("versions") if isinstance(cur.get("versions"), list) else []
        vs.append(v)
        cur["versions"] = vs[-60:]
        return cur
    store.update(_bf(bk, "titlelab"), apply, {})
    return title_list(ctx, book) | {"saved": v}


@action("pub.title_delete")
def title_delete(ctx, book: str, id: str) -> dict:
    bk = ctx.book(book)

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["versions"] = [v for v in cur.get("versions") or [] if v.get("id") != id]
        if cur.get("chosen") == id:
            cur["chosen"] = ""
        return cur
    store.update(_bf(bk, "titlelab"), apply, {})
    return title_list(ctx, book)


@action("pub.title_choose")
def title_choose(ctx, book: str, id: str = "") -> dict:
    bk = ctx.book(book)

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        if id and not any(v.get("id") == id for v in cur.get("versions") or []):
            raise ValueError("that version no longer exists")
        cur["chosen"] = id
        return cur
    store.update(_bf(bk, "titlelab"), apply, {})
    return title_list(ctx, book)


# ============================================================================================== covers (49)
def _covers_data(bk) -> dict:
    d = store.read(_bf(bk, "covers"), {})
    d = d if isinstance(d, dict) else {}
    d["covers"] = d.get("covers") if isinstance(d.get("covers"), list) else []
    d["rivals"] = [str(x) for x in d.get("rivals") or []][:12]
    d["chosen"] = d.get("chosen") or ""
    return d


def _data_url(path: Path, width: int = 360) -> str:
    from PIL import Image
    with Image.open(path) as im:
        im = im.convert("RGB")
        if im.width > width:
            im = im.resize((width, max(1, round(im.height * width / im.width))), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


@action("pub.cover_list")
def cover_list(ctx, book: str) -> dict:
    bk = ctx.book(book)
    d = _covers_data(bk)
    media = Path(bk.path) / "app" / "media"
    out = []
    for c in d["covers"]:
        p = media / str(c.get("file") or "")
        item = dict(c)
        try:
            item["src"] = _data_url(store.check(p))
        except FileNotFoundError:
            item.update(src="", missing=True)
        except Exception as exc:
            _log(f"cover_list, {p.name}: {exc}")
            item.update(src="", unreadable=True)
        out.append(item)
    return {"covers": out, "rivals": d["rivals"], "chosen": d["chosen"], "book_title": bk.title,
            "empty": None if out else "No covers yet. Add an image file (JPEG, PNG or WebP) to see it at thumbnail size beside other titles."}


@action("pub.cover_add")
def cover_add(ctx, book: str, filename: str, b64: str, note: str = "") -> dict:
    """Check an image the user picked and save a clean copy into app/media/. The original file is never changed."""
    from PIL import Image, UnidentifiedImageError
    bk = ctx.book(book)
    try:
        raw = base64.b64decode(b64 or "", validate=False)
    except (binascii.Error, ValueError):
        raise ValueError("The file could not be read") from None
    if not raw:
        raise ValueError("The file is empty")
    if len(raw) > MAX_IMAGE_BYTES:
        raise ValueError(f"The file is {len(raw) // 1048576} MB; the limit is {MAX_IMAGE_BYTES // 1048576} MB")
    Image.MAX_IMAGE_PIXELS = 60_000_000
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            fmt = probe.format
            probe.verify()
        if fmt not in ("JPEG", "PNG", "WEBP"):
            raise ValueError(f"{fmt or 'This'} is not a supported type. Use JPEG, PNG or WebP.")
        im = Image.open(io.BytesIO(raw))
        im.load()
    except Image.DecompressionBombError:
        raise ValueError("The image has too many pixels") from None
    except (UnidentifiedImageError, OSError, SyntaxError):
        raise ValueError("That is not a readable JPEG, PNG or WebP image") from None
    ow, oh = im.size
    if min(ow, oh) < 200:
        raise ValueError(f"The image is {ow} x {oh}; the short side must be at least 200 pixels")
    if max(ow, oh) > 12000:
        raise ValueError(f"The image is {ow} x {oh}; the long side must be at most 12,000 pixels")
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255))
        bg.paste(im, mask=im.getchannel("A"))
        im = bg
    else:
        im = im.convert("RGB")
    if max(im.size) > 3000:
        s = 3000 / max(im.size)
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=92, optimize=True)
    cid = uuid.uuid4().hex[:8]
    fname = f"cover-{cid}.jpg"
    _atomic_bytes(store.check(Path(bk.path) / "app" / "media" / fname), buf.getvalue())
    item = {"id": cid, "file": fname, "name": _safe_name(Path(str(filename or "cover")).stem, "cover"), "w": im.width, "h": im.height,
            "orig_w": ow, "orig_h": oh, "bytes": len(buf.getvalue()), "orig_bytes": len(raw), "added": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
            "note": _s(note, 300, "note")}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["covers"] = (cur.get("covers") if isinstance(cur.get("covers"), list) else []) + [item]
        if not cur.get("chosen"):
            cur["chosen"] = cid
        return cur
    store.update(_bf(bk, "covers"), apply, {})
    return cover_list(ctx, book) | {"added": item}


@action("pub.cover_remove")
def cover_remove(ctx, book: str, id: str) -> dict:
    bk = ctx.book(book)
    gone = {}

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        keep = []
        for c in cur.get("covers") or []:
            (gone.update(c) if c.get("id") == id else keep.append(c))
        cur["covers"] = keep
        if cur.get("chosen") == id:
            cur["chosen"] = keep[0]["id"] if keep else ""
        return cur
    store.update(_bf(bk, "covers"), apply, {})
    if gone.get("file"):
        try:
            store.check(Path(bk.path) / "app" / "media" / gone["file"]).unlink()
        except FileNotFoundError:
            pass
        except OSError as exc:
            _log(f"cover_remove: {exc}")
    return cover_list(ctx, book)


@action("pub.cover_choose")
def cover_choose(ctx, book: str, id: str) -> dict:
    bk = ctx.book(book)

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        if not any(c.get("id") == id for c in cur.get("covers") or []):
            raise ValueError("that cover no longer exists")
        cur["chosen"] = id
        return cur
    store.update(_bf(bk, "covers"), apply, {})
    return cover_list(ctx, book)


@action("pub.rivals_set")
def rivals_set(ctx, book: str, titles: list) -> dict:
    bk = ctx.book(book)
    if not isinstance(titles, list):
        raise ValueError("titles must be a list")
    clean = list(dict.fromkeys(_s(t, 120, "title") for t in titles if str(t).strip()))[:12]

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        cur["rivals"] = clean
        return cur
    store.update(_bf(bk, "covers"), apply, {})
    return cover_list(ctx, book)


@action("pub.rivals_suggest")
def rivals_suggest(ctx, book: str, count: int = 6) -> dict:
    """Titles of the books on the newest season boards (titles only: other people's covers are never downloaded)."""
    ctx.book(book)
    try:
        _, loader = _lab(ctx.root)
        market = loader.load_market(Path(ctx.root), None)
    except Exception:
        _log()
        return {"titles": [], "empty": "No market data to take titles from. The market lab in research/lab collects it."}
    books = [b for b in market.books if getattr(b, "on_season", False)]
    books.sort(key=lambda b: -(b.vpd or 0))
    titles = [b.title for b in books][:max(1, min(12, int(count)))]
    return {"titles": titles, "empty": None if titles else "No season-board books in the market data yet."}


# ====================================================================================== contracts and contests (50)
STATUSES = ["idea", "planned", "applied", "entered", "waiting", "signed", "won", "rejected", "declined", "withdrawn", "done"]


def next_writathon(today: dt.date) -> dict:
    """Royal Road's Writathon runs from 1 April and from 31 October, five weeks each (KB 93, per the report)."""
    cands = []
    for y in (today.year, today.year + 1):
        for m, d in ((4, 1), (10, 31)):
            s = dt.date(y, m, d)
            cands.append((s, s + dt.timedelta(weeks=5)))
    for s, e in cands:
        if e >= today:
            return {"start": s.isoformat(), "end": e.isoformat()}
    return {"start": "", "end": ""}


def suggestions(today: dt.date) -> list[dict]:
    w = next_writathon(today)
    return [
        {"key": "wn-wpc-nov-2026", "kind": "contest", "platform": "WebNovel", "name": "WPC Nov 2026 (male-oriented, theme Clan Building)",
         "start": "2026-10-31", "deadline": "2027-01-09", "status": "idea",
         "terms": "Original work created after the contest starts. 80,000 words minimum for judging. The winning book must be signed exclusively to WebNovel. Winners declared 31 Jan 2027 (GMT+8).",
         "notes": "Prize: Weekly Feature and Splash Banner badges; cash amounts not in the page text (unconfirmed). Needs a WebNovel contract and the book exclusive to WebNovel. WebNovel will not consider a story generated almost entirely by AI.",
         "source": "report 1.5, read 15 Dec 2026", "grade": "O"},
        {"key": "wn-cq-nov-2026", "kind": "contest", "platform": "WebNovel", "name": "CQ Nov 2026 (female-oriented, theme Unapologetically Her)",
         "start": "2026-10-31", "deadline": "2027-01-09", "status": "idea",
         "terms": "Original work created after the contest starts, 50,000 words minimum for judging, contracted and exclusive to WebNovel. Winners declared 31 Jan 2027 (GMT+8).",
         "notes": "Prize: gold, silver, bronze, up to $400 plus banners. The report could not confirm what CQ stands for. The same AI rule as WPC applies.",
         "source": "report 1.5, read 15 Dec 2026", "grade": "O"},
        {"key": "wn-spirity-2027", "kind": "contest", "platform": "WebNovel", "name": "Spirity Awards 2027",
         "start": "", "deadline": "", "status": "idea",
         "terms": "No 2027 rules exist yet. The 2025 rules needed an exclusive contract. 2026 prizes were $20,000 gold, $8,000 silver, $3,000 bronze.",
         "notes": "Unconfirmed: the 2026 schedule on the site is an image the report could not read. For planning, a contract by mid-year may fit the 2027 Newbie track; check the rules when they appear.",
         "source": "report 1.5", "grade": "U"},
        {"key": "rr-writathon-next", "kind": "contest", "platform": "Royal Road", "name": "Royal Road Writathon (next run: dates computed from the rule)",
         "start": w["start"], "deadline": w["end"], "status": "idea",
         "terms": "Runs from 1 April and from 31 October, five weeks each. A win is 55,555 words on one original story. Bars sexual content, fan fiction and AI-generated work. Reward: a month of Author Premium.",
         "notes": "This novel is drafted with AI, and the Writathon bars AI-generated work (more than 30% of chapters flagged AI disqualifies an entry). Do not enter unless the current rules allow how this book is written. Check the dates on the site.",
         "source": "Royal Road KB 93 via report 2.2 and 2.3", "grade": "O"},
        {"key": "wn-contract-application", "kind": "contract", "platform": "WebNovel", "name": "WebNovel contract application",
         "start": "", "deadline": "", "status": "idea",
         "terms": "Apply at 12,000 published words; a reply is expected within 14 days. Up to 3 applications and 3 rounds of feedback per book. Exclusive: the book cannot be published or contracted elsewhere.",
         "notes": "Ask the editor how the book's AI-assisted writing is judged before signing (report section 6). Contract terms are confidential and unconfirmed from an official source.",
         "source": "report 1.1", "grade": "O"},
    ]


def _deal_clean(item: dict, kind: str) -> dict:
    if not isinstance(item, dict):
        raise ValueError("a deal is an object")
    if kind not in ("contract", "contest", "other"):
        raise ValueError("kind is contract, contest or other")
    name = _s(item.get("name"), 160, "name")
    if not name:
        raise ValueError("give it a name")
    st = str(item.get("status") or "idea")
    if st not in STATUSES:
        raise ValueError("status is one of " + ", ".join(STATUSES))
    start, dead = _date(item.get("start"), "start date"), _date(item.get("deadline"), "deadline")
    if start and dead and dead < start:
        raise ValueError("the deadline is before the start date")
    return {"id": str(item.get("id") or "") or uuid.uuid4().hex[:8], "kind": kind, "platform": _s(item.get("platform"), 80, "platform"),
            "name": name, "status": st, "start": start, "deadline": dead, "terms": _s(item.get("terms"), 2000, "terms"),
            "notes": _s(item.get("notes"), 2000, "notes"), "url": _s(item.get("url"), 300, "link"), "key": _s(item.get("key"), 80, "key")}


@action("pub.deals")
def deals(ctx, book: str, today: str | None = None) -> dict:
    bk = ctx.book(book)
    t = dt.date.fromisoformat(today) if today else dt.date.today()
    mine = store.read(_bf(bk, "contracts"), {})
    mine = (mine.get("items") if isinstance(mine, dict) else None) or []
    allc = store.read(store.global_file("contests"), {})
    contests = [c for c in ((allc.get("items") if isinstance(allc, dict) else None) or []) if c.get("book") in ("", None, bk.slug)]
    items = [dict(x) for x in mine + contests]
    for x in items:
        x["days_left"] = (dt.date.fromisoformat(x["deadline"]) - t).days if _DATE.match(str(x.get("deadline") or "")) else None
    have = {x.get("key") for x in items if x.get("key")}
    sug = [s for s in suggestions(t) if s["key"] not in have]
    items.sort(key=lambda x: (x["days_left"] is None, x["days_left"] if x["days_left"] is not None else 0, x.get("name", "")))
    return {"items": items, "suggestions": sug, "statuses": STATUSES, "today": t.isoformat(),
            "empty": None if items else "Nothing tracked yet. Add a contract or contest below, or add one of the suggestions from the research report."}


@action("pub.deal_save")
def deal_save(ctx, book: str, kind: str, item: dict, today: str | None = None) -> dict:
    bk = ctx.book(book)
    clean = _deal_clean(item, kind)
    if kind == "contest":
        clean["book"] = bk.slug
        path, wrap = store.global_file("contests"), "items"
    else:
        path, wrap = _bf(bk, "contracts"), "items"

    def apply(cur):
        cur = cur if isinstance(cur, dict) else {}
        lst = cur.get(wrap) if isinstance(cur.get(wrap), list) else []
        for i, old in enumerate(lst):
            if old.get("id") == clean["id"]:
                lst[i] = clean
                break
        else:
            lst.append(clean)
        cur[wrap] = lst[-300:]
        return cur
    store.update(path, apply, {})
    return deals(ctx, book, today)


@action("pub.deal_delete")
def deal_delete(ctx, book: str, id: str, today: str | None = None) -> dict:
    bk = ctx.book(book)
    for path in (_bf(bk, "contracts"), store.global_file("contests")):
        def apply(cur):
            cur = cur if isinstance(cur, dict) else {}
            cur["items"] = [x for x in cur.get("items") or [] if x.get("id") != id]
            return cur
        store.update(path, apply, {})
    return deals(ctx, book, today)
