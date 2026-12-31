"""Package D (running the work): Today, the chapter pipeline, Claude jobs, Ask the book, live job progress and
alerts, and Claude usage per chapter. Everything here is read from files; the only files this module writes are its
own job records in `appdata/` (jobs.json and appdata/jobs/<id>.jsonl).

Actions:
- workflow.today                          -> every novel: last chapter, step, what needs you, next release, words vs goal
- workflow.pipeline {path}                -> every chapter across the 8 steps, with the rule each step is read by
- workflow.cli                            -> where the claude CLI is (PATH, settings `claude_cli`, the desktop app's folders)
- workflow.prompt {path, kind, n, text, mode} -> the exact prompt and command a job would run (shown before any start)
- workflow.job_start {..., token}          -> starts it; token must match the shown prompt; one job at a time
- workflow.job_status {since}             -> live lines of the running (or last) job
- workflow.job_stop                       -> kills the job and everything it started
- workflow.jobs {path}                    -> past jobs and Claude usage per chapter (only jobs run in this app)
- workflow.ask {path, question, n}        -> answers from the story data as of chapter n, with chapter links

Hard rules kept here: a job starts only from a click on a prompt the page showed first (token check); never a bypass
permission mode (`acceptEdits` at most); one job at a time; argument lists, never a shell string; the prompt goes on
stdin; the child and its children sit in a Windows job object that kills them when the app closes (atexit as well);
`ctx.dry` (self-tests) runs a harmless stand-in process instead of claude.
"""
from __future__ import annotations

import atexit
import datetime as dt
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import _log, action, history, log_unless_gone, store, user_message

STEPS = ["planned", "briefed", "drafted", "audited", "checked", "ingested", "exported", "published"]
RULES = {
    "planned": "Has an entry in outline/plan.yaml.",
    "briefed": "briefs/brief-NNNN.md exists (written by `novel.py brief N`).",
    "drafted": "chapters/NNNN.md exists. Draft pairs (briefs/draft-NNNN-a/b.md) without a chapter show as waiting for a pick.",
    "audited": "briefs/audit-NNNN.md exists (`novel.py audit N`). Older than the chapter file = audited before the last edit.",
    "checked": "briefs/check-NNNN.md exists (the continuity pack). The continuity verdict is not saved to a file, so this "
               "shows the pack was built, not that it passed. A reader/NNNN.yaml diary means the cold read ran.",
    "ingested": "facts/NNNN.yaml exists (the ingest step).",
    "exported": "It was exported from Publish, Export (kept in app/exports.json, or a file named after the book is in the "
                "exports folder), a chapter-N.txt (or NNNN.txt) is in the book folder or its exports folder, or a "
                "'Chapters A-B.txt' file covers it.",
    "published": "metrics/chapters.csv has a `published` date, or app/calendar.json marks it published. Nothing else "
                 "shows publishing, so anything else is unknown.",
}
MAX_LINES = 600          # live lines kept per job
_STOP_WORDS = set("a an the of to in on at for and or is are was were be been do does did what who whom whose when "
                  "where which how why about with from that this it its he she they them his her their has have had "
                  "know knows known happen happened still ever by as into than then there here".split())


# ---- small readers --------------------------------------------------------------------------------------------------
def _json(path: Path):
    """A JSON file's data, or None when missing or unreadable (other packages own these files: odd shapes = nothing)."""
    try:  # through the store, so a damaged file is reported (with a kept copy), not quietly read as nothing
        return store.read(path, None)
    except ValueError:  # outside the project folder
        try:
            return json.loads(path.read_text(encoding="utf-8-sig"))
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as exc:
            _log(f"_json, {path.name}: {exc}")
            return None


def _items(data, *keys) -> list:
    """A list of dicts from `data` that is a list itself or holds one under one of `keys`."""
    if isinstance(data, dict):
        for k in keys:
            if isinstance(data.get(k), list):
                data = data[k]
                break
        else:
            return []
    return [x for x in data if isinstance(x, dict)] if isinstance(data, list) else []


def _int(v):
    try:
        if isinstance(v, bool):
            return None
        return int(str(v).strip())
    except (TypeError, ValueError):
        return None


def _num(v):
    try:
        if isinstance(v, bool):
            return None
        x = float(v)
        return x if x == x and abs(x) != float("inf") else None
    except (TypeError, ValueError):
        return None


def _scan(folder: Path) -> dict[str, float]:
    """name -> mtime for the files in one folder (never raises)."""
    out = {}
    try:
        with os.scandir(folder) as it:
            for e in it:
                try:
                    if e.is_file():
                        out[e.name] = e.stat().st_mtime
                except OSError as exc:
                    log_unless_gone("_scan", exc)
    except OSError as exc:
        log_unless_gone("_scan", exc)
    return out


def _today() -> str:
    return dt.date.today().isoformat()


# ---- pipeline -------------------------------------------------------------------------------------------------------
_DRAFT = re.compile(r"draft-(\d{4})-([A-Za-z0-9]+)\.md")
_EXPORT_ONE = re.compile(r"(?:chapter[-_ ]?)?0*(\d{1,5})\.txt", re.I)
_EXPORT_RANGE = re.compile(r".*chapters?\s+(\d+)\s*-\s*(\d+)\.txt", re.I)


EXPORT_ROOT = None       # tests point this at a temp folder; None = exports/ in the project


def _exports(book_path: Path) -> set[int]:
    done: set[int] = set()
    for folder in (book_path, book_path / "exports", book_path / "app" / "exports"):
        for name in _scan(folder):
            m = _EXPORT_RANGE.fullmatch(name)
            if m:
                a, b = int(m.group(1)), int(m.group(2))
                if 0 < a <= b and b - a < 5000:
                    done.update(range(a, b + 1))
                continue
            m = _EXPORT_ONE.fullmatch(name)
            if m and (name.lower().startswith("chapter") or folder != book_path):
                done.add(int(m.group(1)))
    # the app's own exports: the record Publish keeps, and files with this book's name in the default folder
    from . import publishing
    log = _json(book_path / "app" / "exports.json")
    log = log if isinstance(log, dict) else {}
    kept = log.get("chapters") if isinstance(log.get("chapters"), dict) else {}
    done.update(_int(k) for k in kept if _int(k) is not None)
    known = set(log["files"]) if isinstance(log.get("files"), dict) else set()  # their exact chapters are in the record
    root = Path(EXPORT_ROOT or store.ROOT / "exports")
    rx = re.compile(rf"{re.escape(publishing._safe_name(book_path.name))}-(?:chapter-(\d+)\.txt|"
                    r"ch(\d+)(?:-(\d+))?\.(?:txt|epub|docx|pdf))", re.I)
    for name in _scan(root):
        m = rx.fullmatch(name)
        if not m or os.path.normcase(str(root / name)) in known:
            continue
        a = int(m.group(1) or m.group(2))
        b = int(m.group(3) or a)
        if 0 < a <= b and b - a < 5000:
            done.update(range(a, b + 1))
    return done


def _published(book, book_path: Path) -> dict[int, str]:
    out: dict[int, str] = {}
    try:
        from .. import metrics as metrics_mod
        for n, row in metrics_mod.load(book).items():
            v = str(row.get("published") or "").strip()
            if v:
                out[n] = v
    except Exception as exc:
        _log(f"_published: {exc}")
    for e in _calendar(book_path):
        if e["published"] and e["ch"] is not None:
            out.setdefault(e["ch"], e["date"] or "yes")
    for ch, day in _cal_published(book_path).items():
        out.setdefault(ch, day)
    return out


def _cal_published(book_path: Path) -> dict[int, str]:
    """Chapters marked published in app/calendar.json as Publish saves it: {"published": {"<ch>": "<date>"}}."""
    d = _json(book_path / "app" / "calendar.json")
    pub = d.get("published") if isinstance(d, dict) and isinstance(d.get("published"), dict) else {}
    out = {}
    for k, v in pub.items():
        if _int(k) is not None:
            out[_int(k)] = str(v or "yes")[:10]
    return out


def _next_release(book) -> dict | None:
    """The next scheduled release from Publish's calendar (its `pattern`), worked out by Publish itself."""
    try:
        from . import publishing
        st = publishing.calendar_state(book)
    except Exception as exc:
        _log(f"_next_release: {exc}")
        return None
    if st.get("sites"):  # some sites have their own schedule: the earliest release of all of them, with its site
        rows = [(s, x["name"]) for x in st["sites"] for s in x["slots"][:1]]
        if not rows:
            return None
        s, name = min(rows, key=lambda r: (r[0]["date"], r[0]["time"]))
        return {"date": s["date"], "time": s["time"], "ch": s["chapters"][0], "chapters": s["chapters"],
                "title": (s["titles"][0] if s["titles"] else "")[:120], "platform": name}
    for slot in ((st.get("plan") or {}).get("slots") or []):
        chs = slot.get("chapters") or []
        if chs:
            titles = slot.get("titles") or []
            return {"date": slot.get("date", ""), "time": slot.get("time", ""), "ch": chs[0], "chapters": chs,
                    "title": (titles[0] if titles else "")[:120], "platform": ""}
    return None


def _calendar(book_path: Path) -> list[dict]:
    """Release entries in a list shape ([{date, chapter|ch, status|published}]), kept for older files. Publish saves
    {pattern, published}: see _cal_published and _next_release."""
    rows = []
    for x in _items(_json(book_path / "app" / "calendar.json"), "releases", "items", "events", "entries", "calendar"):
        date = str(x.get("date") or x.get("when") or x.get("day") or "")[:10]
        if date and not re.fullmatch(r"\d{4}-\d\d-\d\d", date):
            date = ""
        ch = _int(x.get("chapter", x.get("ch")))
        status = str(x.get("status") or "").lower()
        pub = bool(x.get("published") is True or status in ("published", "posted", "live", "done"))
        rows.append({"date": date, "ch": ch, "published": pub, "title": str(x.get("title") or x.get("label") or "")[:120],
                     "platform": str(x.get("platform") or "")[:40]})
    return rows


def pipeline_data(book, story=None) -> dict:
    """Every chapter with the state of each step: done / old / waiting / missing / unknown."""
    root = Path(book.path)
    chapters = set(book.chapter_numbers())
    facts = set(book.facts())
    plan = book.plan()
    briefs = _scan(root / "briefs")
    reader = _scan(root / "reader")
    exported = _exports(root)
    published = _published(book, root)
    drafts: dict[int, list[str]] = {}
    for name in briefs:
        m = _DRAFT.fullmatch(name)
        if m:
            drafts.setdefault(int(m.group(1)), []).append(m.group(2))
    last = max(chapters, default=0)
    top = max([last, max(plan, default=0), max(facts, default=0), max(drafts, default=0)])
    top = max(top, last + 1)
    rows = []
    for n in range(1, top + 1):
        tag = f"{n:04d}"
        cp = book.chapter_path(n) if n in chapters else None
        try:
            cm = book.cache.stat(cp).st_mtime if cp else None  # the scan of the loaded book: one stat per file costs ~0.1 ms
        except OSError:
            cm = None

        def file_step(name):
            t = briefs.get(name)
            if t is None:
                return "missing"
            return "old" if cm is not None and t + 1 < cm else "done"
        st = {"planned": "done" if n in plan else "missing"}
        st["briefed"] = "done" if f"brief-{tag}.md" in briefs else "missing"
        if n in chapters:
            st["drafted"] = "done"
        elif n in drafts:
            st["drafted"] = "waiting"
        else:
            st["drafted"] = "missing"
        st["audited"] = file_step(f"audit-{tag}.md") if n in chapters else "missing"
        st["checked"] = file_step(f"check-{tag}.md") if n in chapters else "missing"
        st["ingested"] = "done" if n in facts else "missing"
        st["exported"] = "done" if n in exported else "missing"
        st["published"] = "done" if n in published else "unknown"
        info = (book.chapter_info(n) or {}) if n in chapters else {}
        title = ""
        if story is not None and n in getattr(story, "chapters", {}):
            title = story.chapters[n].get("title") or ""
        if not title:
            title = str((plan.get(n) or {}).get("title") or info.get("title") or "")
        rows.append({"n": n, "title": title[:120], "words": int(info.get("words") or 0), "steps": st,
                     "drafts": sorted(drafts.get(n, [])), "cold_read": f"{tag}.yaml" in reader,
                     "published_on": published.get(n, ""), "written": n in chapters})
    return {"steps": STEPS, "rules": RULES, "rows": rows, "last": last,
            "not_ingested": sorted(chapters - facts), "drafts_waiting": sorted(n for n in drafts if n not in chapters),
            "at": _at(rows, last)}


def _at(rows: list[dict], last: int) -> dict:
    """The step the book is at: the next thing the chapter loop needs, as {n, step, text}."""
    by = {r["n"]: r for r in rows}
    # an earlier chapter not ingested blocks everything after it (chapters are ingested strictly in order)
    for r in rows:
        if r["written"] and r["steps"]["ingested"] != "done":
            s = r["steps"]
            if s["audited"] == "missing":
                return {"n": r["n"], "step": "audit", "text": f"Chapter {r['n']} is drafted: audit, check and ingest it"}
            if s["checked"] == "missing":
                return {"n": r["n"], "step": "check", "text": f"Chapter {r['n']} is audited: check continuity, then ingest"}
            return {"n": r["n"], "step": "ingest", "text": f"Chapter {r['n']} is checked: ingest it"}
    nxt = by.get(last + 1)
    if nxt is None:
        return {"n": last + 1, "step": "plan", "text": f"Plan chapter {last + 1}"}
    s = nxt["steps"]
    if s["drafted"] == "waiting":
        return {"n": nxt["n"], "step": "pick", "text": f"Pick a draft for chapter {nxt['n']}"}
    if s["briefed"] == "done":
        return {"n": nxt["n"], "step": "write", "text": f"Chapter {nxt['n']} is briefed: write it"}
    if s["planned"] == "done":
        return {"n": nxt["n"], "step": "brief", "text": f"Chapter {nxt['n']} is planned: brief and write it"}
    return {"n": nxt["n"], "step": "plan", "text": f"Plan chapter {nxt['n']}"}


@action("workflow.pipeline")
def pipeline(ctx, path: str) -> dict:
    m = ctx._entry(path)
    out = pipeline_data(m["book"], m["story"])
    out["book"] = str(path)
    return out


# ---- Today ----------------------------------------------------------------------------------------------------------
def _open_notes(book_path: Path) -> list[dict]:
    out = []
    for x in _items(_json(book_path / "app" / "notes.json"), "notes", "items"):
        status = str(x.get("status") or x.get("state") or "open").lower()
        if x.get("done") is True or x.get("resolved") is True or status in ("done", "fixed", "closed", "resolved"):
            continue
        out.append({"ch": _int(x.get("ch", x.get("chapter"))), "text": str(x.get("text") or x.get("note") or "")[:200]})
    return out


def _last_read(book_path: Path):
    """The last chapter marked read in app/reading.json (package B), if its shape says so."""
    d = _json(book_path / "app" / "reading.json")
    if not isinstance(d, dict):
        return None
    for k in ("last_read", "lastRead", "last", "position"):
        v = d.get(k)
        if isinstance(v, dict):
            v = v.get("ch", v.get("chapter"))
        if _int(v) is not None:
            return _int(v)
    read = d.get("read")
    if isinstance(read, list):
        nums = [_int(x) for x in read if _int(x) is not None]
        return max(nums) if nums else 0
    if isinstance(read, dict):
        nums = [_int(k) for k in read if _int(k) is not None]
        return max(nums) if nums else 0
    return None


def _milestones(book, book_path: Path) -> list[dict]:
    """Word and chapter goals from Stats (app/goals.json as Stats saves it: {"items": [{metric, target, by, label}]})."""
    out = []
    items = _items(_json(book_path / "app" / "goals.json"), "items")
    if not items:
        return out
    nums = book.chapter_numbers()
    have = {"words": sum(int((book.chapter_info(n) or {}).get("words") or 0) for n in nums), "chapters": len(nums)}
    for x in items:
        m, want = x.get("metric"), _num(x.get("target"))
        if m not in have or not want or want <= 0:
            continue
        by = str(x.get("by") or "")[:10]
        label = str(x.get("label") or "") or (f"{int(want):,} {m}" + (f" by {by}" if by else ""))
        row = {"label": label[:80], "metric": m, "have": have[m], "want": int(want), "by": by}
        try:
            left = (dt.date.fromisoformat(by) - dt.date.today()).days if by else None
        except ValueError:
            left = None
        if left is not None and left > 0 and have[m] < want:
            row["per_day"] = int(-(-(want - have[m]) // left))  # what is left, spread over the days left
            row["days_left"] = left
        out.append(row)
    return out[:6]


def _goal(book_path: Path) -> dict:
    """Daily and weekly word goals: app/goals.json first (old daily/weekly keys), then the daily goal in Settings."""
    out = {"daily": None, "weekly": None, "source": None}
    d = _json(book_path / "app" / "goals.json")
    if isinstance(d, dict):
        for k in ("daily", "daily_words", "words_per_day", "day"):
            v = _num(d.get(k)) if not isinstance(d.get(k), dict) else _num(d[k].get("words"))
            if v and v > 0:
                out["daily"], out["source"] = int(v), "goals"
                break
        for k in ("weekly", "weekly_words", "words_per_week", "week"):
            v = _num(d.get(k)) if not isinstance(d.get(k), dict) else _num(d[k].get("words"))
            if v and v > 0:
                out["weekly"], out["source"] = int(v), "goals"
                break
    if not out["daily"]:
        try:
            from . import settings
            g = int(settings.load().get("daily_goal") or 0)
            if g > 0:
                out["daily"], out["source"] = g, out["source"] or "settings"
        except Exception as exc:
            _log(f"_goal: {exc}")
    return out


def _words_by_day(book) -> dict[str, int]:
    """Words per day, counted from each chapter file's last save. An estimate: a chapter edited later counts on that day."""
    out: dict[str, int] = {}
    for n in book.chapter_numbers():
        try:
            day = dt.date.fromtimestamp(book.cache.stat(book.chapter_path(n)).st_mtime).isoformat()
        except OSError:
            continue
        out[day] = out.get(day, 0) + int((book.chapter_info(n) or {}).get("words") or 0)
    return out


def book_today(book, story, issues) -> dict:
    root = Path(book.path)
    pl = pipeline_data(book, story)
    last = pl["last"]
    last_row = next((r for r in pl["rows"] if r["n"] == last), None)
    needs = []

    def need(kind, count, text, view, ch=None):
        if count:
            needs.append({"kind": kind, "count": count, "text": text, "view": view, "ch": ch})
    ni = pl["not_ingested"]
    need("ingest", len(ni), f"Chapter{'s' if len(ni) > 1 else ''} {', '.join(map(str, ni[:8]))}{' …' if len(ni) > 8 else ''} "
         "not ingested", "Pipeline", ni[0] if ni else None)
    dw = pl["drafts_waiting"]
    need("drafts", len(dw), f"Draft{'s' if len(dw) > 1 else ''} to pick for chapter {', '.join(map(str, dw[:6]))}", "Drafts",
         dw[0] if dw else None)
    lr = _last_read(root)
    if lr is not None and last > lr:
        need("read", last - lr, f"{last - lr} chapter{'s' if last - lr > 1 else ''} to read (after chapter {lr})", "Chapters",
             lr + 1)
    notes = _open_notes(root)
    need("notes", len(notes), f"{len(notes)} open note{'s' if len(notes) > 1 else ''} to fix", "Notes")
    errs = [i for i in issues if i.level == "error"]
    need("errors", len(errs), f"{len(errs)} lint error{'s' if len(errs) > 1 else ''}", "Problems")
    overdue = [i for i in issues if i.code == "thread-overdue"]
    need("overdue", len(overdue), f"{len(overdue)} overdue thread{'s' if len(overdue) > 1 else ''}", "Threads")
    summ = [i for i in issues if i.code in ("rollup-due", "no-summary")]
    need("summaries", len(summ), f"{len(summ)} missing summar{'ies' if len(summ) > 1 else 'y'} or rollup{'s' if len(summ) > 1 else ''}",
         "Problems")
    today = _today()
    from . import outreach
    late = outreach.launch_late(book, today)
    need("launch", len(late), f"{len(late)} late launch step{'s' if len(late) > 1 else ''}", "Calendar")
    future = sorted((e for e in _calendar(root) if e["date"] and e["date"] >= today and not e["published"]),
                    key=lambda e: e["date"])
    nxt = _next_release(book)
    if nxt and (not future or nxt["date"] <= future[0]["date"]):
        future.insert(0, nxt)
    words = _words_by_day(book)
    week_start = (dt.date.today() - dt.timedelta(days=6)).isoformat()
    goal = _goal(root)
    goal["items"] = _milestones(book, root)
    return {
        "path": str(book.path), "slug": book.slug, "title": book.title,
        "last": {"n": last, "title": last_row["title"] if last_row else "", "words": last_row["words"] if last_row else 0}
        if last else None,
        "chapters": len(book.chapter_numbers()), "at": pl["at"], "needs": needs,
        "release": future[0] if future else None, "has_calendar": (root / "app" / "calendar.json").is_file(),
        "words": {"today": words.get(today, 0), "week": sum(v for k, v in words.items() if k >= week_start),
                  "estimate": True},
        "goal": goal,
    }


@action("workflow.today")
def today(ctx) -> dict:
    from ..app import find_books
    out, problems = [], []
    for b in find_books():
        try:
            m = ctx._entry(b["path"])
            out.append(book_today(m["book"], m["story"], m["issues"]))
        except Exception as exc:
            problems.append({"path": b["path"], "label": b.get("label", ""), "error": user_message(exc)})
    return {"books": out, "problems": problems, "today": _today(), "job": RUNNER.brief()}


# ---- the claude CLI -------------------------------------------------------------------------------------------------
def _version_key(p: str):
    parts = Path(p).parts
    for x in reversed(parts):
        if re.fullmatch(r"\d+(\.\d+)+", x):
            return tuple(int(v) for v in x.split("."))
    return (0,)


CLI_GLOB_TTL = 300.0  # seconds the desktop-app folder search (about 2 s on a full LOCALAPPDATA) is reused
CLI_MISS_TTL = 15.0  # a search that found nothing is redone sooner (the user may have just installed it)
_CLI_GLOB: dict = {}


def _app_clis(la: str) -> list[str]:
    """claude.exe copies in the Claude desktop app's folders, newest first. The search is reused for CLI_GLOB_TTL
    seconds per LOCALAPPDATA; every hit is still checked with is_file by the caller, so a removed copy is never used."""
    if not la:
        return []
    now = time.monotonic()
    hit = _CLI_GLOB.get(la)
    if hit and now - hit[0] < (CLI_GLOB_TTL if hit[1] else CLI_MISS_TTL) and _dir_sig(hit[2]) == hit[3]:
        return list(hit[1])
    found = []
    for pat in (r"Claude*\claude-code\*\*\claude.exe", r"Claude*\*\claude-code\*\*\claude.exe",
                r"AnthropicClaude\*\claude.exe", r"Programs\claude*\claude.exe"):
        found += glob.glob(os.path.join(la, pat))
    found.sort(key=lambda p: (_version_key(p), "account" not in p.lower()), reverse=True)
    # the folders that hold the version folders: a newly installed version changes their mtime, so it is found at once
    dirs = sorted({str(Path(p).parents[2]) for p in found if "claude-code" in p} | {str(Path(p).parent.parent) for p in found})
    _CLI_GLOB[la] = (now, found, dirs, _dir_sig(dirs))
    return list(found)


def _dir_sig(dirs) -> tuple:
    out = []
    for d in dirs:
        try:
            out.append(os.stat(d).st_mtime_ns)
        except OSError:
            out.append(None)
    return tuple(out)


def _which_claude() -> str | None:
    """shutil.which("claude"), reused for CLI_GLOB_TTL seconds while PATH and PATHEXT are the same (it tries every
    PATH folder with every extension)."""
    key = ("which", os.environ.get("PATH", ""), os.environ.get("PATHEXT", ""))
    now = time.monotonic()
    hit = _CLI_GLOB.get(key)
    if hit and now - hit[0] < (CLI_GLOB_TTL if hit[1] else CLI_MISS_TTL) and (hit[1] is None or Path(hit[1]).is_file()):
        return hit[1]
    w = shutil.which("claude")
    _CLI_GLOB[key] = (now, w)
    return w


def find_cli() -> dict:
    """Where claude is: the `claude_cli` setting, then PATH, then the Claude desktop app's folders (newest version,
    the main data folder before the extra accounts). Never runs it."""
    cands: list[tuple[str, str]] = []
    try:
        from . import settings
        own = str(settings.load().get("claude_cli") or "").strip()
        if own:
            cands.append((own, "your setting"))
    except Exception as exc:
        _log(f"find_cli, your setting: {exc}")
    w = _which_claude()
    if w:
        cands.append((w, "PATH"))
    cands += [(p, "Claude desktop app") for p in _app_clis(os.environ.get("LOCALAPPDATA", ""))]
    for p, src in cands:
        if Path(p).is_file():
            return {"found": True, "path": p, "source": src, "others": [c for c, _ in cands if c != p][:6]}
    return {"found": False, "path": None, "source": None, "others": [],
            "fix": "Claude Code was not found. Install it (or the Claude desktop app, which ships it), or put the full "
                   "path to claude.exe in Settings as `claude_cli`. Then open a terminal, run `claude` once and sign in."}


_VERSION: dict[str, str] = {}


@action("workflow.cli")
def cli(ctx, check: bool = False) -> dict:
    info = find_cli()
    if info["found"] and check and not ctx.dry:
        p = info["path"]
        if p not in _VERSION:
            try:
                r = subprocess.run([p, "--version"], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL,
                                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                _VERSION[p] = (r.stdout or r.stderr).strip().splitlines()[0][:80] if (r.stdout or r.stderr) else ""
            except (OSError, subprocess.SubprocessError) as exc:
                _VERSION[p] = f"could not run: {exc}"[:120]
        info["version"] = _VERSION[p]
    info["signin"] = "If a job says you are not logged in: open a terminal, run the claude command once and sign in."
    return info


# ---- prompts --------------------------------------------------------------------------------------------------------
KINDS = {
    "write": {"title": "Write the next chapter", "mode": "edit"},
    "notes": {"title": "Fix my open notes", "mode": "edit"},
    "check": {"title": "Check this chapter", "mode": "read"},
    "ask": {"title": "Ask Claude about the book", "mode": "read"},
    "free": {"title": "Your own prompt", "mode": None},
    # the rest of the chapter loop: prompts and what blocks them are in claudeplus.py
    "plan": {"title": "Plan a chapter", "mode": "edit"},
    "craft": {"title": "Craft check", "mode": "read"},
    "coldread": {"title": "Cold read", "mode": "edit"},
    "ingest": {"title": "Ingest a chapter", "mode": "edit"},
    "rollup": {"title": "Write a rollup", "mode": "edit"},
}
READ_TOOLS = "Read,Grep,Glob"
NOVEL_CMD = ["Bash(python novel.py *)", "Bash(python novel.py:*)"]


def build_job(ctx, path: str, kind: str, n=None, text: str = "", mode: str | None = None) -> dict:
    """The exact prompt, argv and warnings for a job. Pure: starts nothing."""
    from . import claudeplus
    if kind not in KINDS:
        raise ValueError(f"unknown job kind: {kind}")
    m = ctx._entry(path)
    book = m["book"]
    slug, rel = book.slug, Path(book.path)
    try:
        rel = rel.resolve().relative_to(Path(ctx.root).resolve()).as_posix()
    except ValueError:
        rel = rel.as_posix()
    pl = pipeline_data(book, m["story"])
    last = pl["last"]
    warnings, blocked = [], None
    text = str(text or "").strip()[:8000]
    n = _int(n)
    if kind == "write":
        n = last + 1
        if pl["not_ingested"]:
            blocked = (f"Chapter {pl['not_ingested'][0]} is not ingested yet. Chapters are written in order: ingest it "
                       f"before chapter {n} is briefed (the Ingest button does that).")
        if n in pl["drafts_waiting"]:
            warnings.append(f"Chapter {n} already has drafts waiting for a pick.")
        if n not in book.plan():
            warnings.append(f"Chapter {n} has no plan in outline/plan.yaml yet; the loop starts by planning it with you.")
        prompt = (f"Write chapter {n} of the novel in {rel} (book slug `{slug}`), following the novel-chapter skill in "
                  f".claude/skills/novel-chapter/SKILL.md and docs/writing-guide.md. Chapters 1-{last} exist and are "
                  f"ingested. Run steps 1 to 9 of the loop for chapter {n} only: if there is no approved plan entry for "
                  f"chapter {n}, stop after writing the plan proposal and say so. Do not ingest it, do not start chapter "
                  f"{n + 1}, and do not publish anything. End with a short report: what you wrote, the file paths, and "
                  "what needs my decision.")
        edit = True
    elif kind == "notes":
        # export the open notes now, so Claude gets the notes as they are, never an older export
        from . import reading
        try:
            exp = reading.notes_export(ctx, path)
            count = int(exp.get("count") or 0)
        except store.Damaged as exc:
            exp, count, blocked = None, 0, str(exc)
        if exp is not None and not count:
            blocked = "There are no open notes to fix. Add notes while reading (Read > Chapters), then come back."
        prompt = (f"Fix the {count} open note{'s' if count != 1 else ''} in {rel}/app/notes-open.md (written just now "
                  f"from Read > Notes) for the novel in {rel} (book slug `{slug}`). They are "
                  "my notes on chapter prose. Follow docs/writing-guide.md and the novel-chapter skill's rules for "
                  "revising a chapter: change only what each note asks for, keep the voice, never invent canon, and "
                  "for an ingested chapter re-run the ingest for that chapter only, then `python novel.py lint`. "
                  "Do not touch other chapters' prose. End with a list: each note, what you changed, or why not.")
        edit = True
    elif kind == "check":
        if not n or n < 1 or n > last or n not in set(book.chapter_numbers()):
            raise ValueError("pick a written chapter to check")
        # the app builds the pack itself when the job starts, so Claude needs read-only tools only
        prompt = (f"Check chapter {n} of the novel in {rel} (book slug `{slug}`) for continuity, as in step 8 of the "
                  f"novel-chapter skill: read the pack {rel}/briefs/check-{n:04d}.md (canon as it stood before chapter "
                  f"{n}, built by the app just now), then check the chapter's prose against it. You can only read "
                  "files. Report PASS or NEEDS FIXES with quotes, high findings first.")
        edit = False
    elif kind == "ask":
        if not text:
            raise ValueError("type a question first")
        upto = n if n is not None else last
        prompt = (f"Answer a question about the novel in {rel} (book slug `{slug}`) from its files only "
                  f"(canon/, facts/, summaries/, chapters/). Use only what is known as of chapter {upto}: never "
                  f"reveal anything from a later chapter. Quote chapter numbers for every claim, and say plainly when "
                  f"the files do not answer it. Do not edit any file.\n\nQuestion: {text}")
        edit = False
    elif kind in claudeplus.LOOP:
        step = claudeplus.loop_job(book, pl, kind, n, rel)
        n, prompt, edit, blocked = step["n"], step["prompt"], step["edit"], step["blocked"]
        warnings += step["warnings"]
    else:
        if not text:
            raise ValueError("type a prompt first")
        prompt = text
        edit = mode == "edit"
    if kind == "free":
        warnings.append("This runs exactly what you typed.")
    argv = ["-p", "--output-format", "stream-json", "--verbose"]
    if edit:
        argv += ["--permission-mode", "acceptEdits", "--allowedTools", *NOVEL_CMD]
        access = (f"Claude may edit files in the project (accept-edits mode, no bypass) and run python novel.py "
                  f"commands; other commands are refused. {slug} is backed up before it starts; afterwards you can "
                  "put back any file of the book it changed.")
        if kind == "coldread" and n:
            access += f" The app writes the reading pack (briefs/read-{n:04d}.md) itself when you press Start."
    else:
        argv += ["--tools", READ_TOOLS]
        access = "Claude can only read files (Read, Grep, Glob): it cannot edit files or run commands."
        if kind == "check":
            access += f" The app writes the check pack (briefs/check-{n:04d}.md) itself when you press Start."
    token = hashlib.sha256(json.dumps([kind, str(path), prompt, argv]).encode("utf-8")).hexdigest()[:32]
    return {"kind": kind, "title": KINDS[kind]["title"], "book": str(path), "slug": slug, "n": n if kind != "free" else None,
            "chapter": n if kind in ("write", "check", *claudeplus.LOOP) else None, "prompt": prompt, "args": argv, "edit": edit,
            "cwd": str(ctx.root), "warnings": warnings, "blocked": blocked, "token": token, "access": access}


@action("workflow.prompt")
def prompt(ctx, path: str, kind: str, n=None, text: str = "", mode: str | None = None) -> dict:
    job = build_job(ctx, path, kind, n, text, mode)
    job["cli"] = find_cli()
    job["running"] = RUNNER.running()
    job["dry"] = ctx.dry
    from .claudeplus import job_cost
    job["cost"] = job_cost(kind, path, job["chapter"])
    return job


# ---- the job runner -------------------------------------------------------------------------------------------------
class _WinJob:
    """A Windows job object with KILL_ON_JOB_CLOSE: everything in it dies when we close it or when this process ends."""

    def __init__(self):
        self.h = None
        if os.name != "nt":
            return
        try:
            import ctypes
            from ctypes import wintypes
            k = ctypes.WinDLL("kernel32", use_last_error=True)
            k.CreateJobObjectW.restype = wintypes.HANDLE
            h = k.CreateJobObjectW(None, None)
            if not h:
                raise ctypes.WinError(ctypes.get_last_error())

            class BASIC(ctypes.Structure):
                _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", wintypes.DWORD),
                            ("MinWS", ctypes.c_size_t), ("MaxWS", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                            ("Affinity", ctypes.c_size_t), ("Prio", wintypes.DWORD), ("Sched", wintypes.DWORD)]

            class IO(ctypes.Structure):
                _fields_ = [(x, ctypes.c_uint64) for x in ("r", "w", "o", "rt", "wt", "ot")]

            class EXT(ctypes.Structure):
                _fields_ = [("Basic", BASIC), ("Io", IO), ("PML", ctypes.c_size_t), ("JML", ctypes.c_size_t),
                            ("PPMU", ctypes.c_size_t), ("PJMU", ctypes.c_size_t)]
            info = EXT()
            info.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if not k.SetInformationJobObject(wintypes.HANDLE(h), 9, ctypes.byref(info), ctypes.sizeof(info)):
                error = ctypes.get_last_error()
                k.CloseHandle(wintypes.HANDLE(h))
                raise ctypes.WinError(error)
            self.k, self.h, self.wt = k, h, wintypes
        except Exception as exc:
            _log(f"_WinJob: {exc}")
            self.h = None

    def add(self, proc) -> bool:
        if not self.h:
            return False
        try:
            if self.k.AssignProcessToJobObject(self.wt.HANDLE(self.h), self.wt.HANDLE(int(proc._handle))):
                return True
            import ctypes
            raise ctypes.WinError(ctypes.get_last_error())
        except Exception as exc:
            _log(f"_WinJob.add: {exc}")
            return False

    def kill(self):
        if self.h:
            try:
                self.k.TerminateJobObject(self.wt.HANDLE(self.h), 1)
                self.k.CloseHandle(self.wt.HANDLE(self.h))
            except Exception as exc:
                _log(f"_WinJob.kill: {exc}")
            self.h = None


STANDIN_SECONDS = 0.4    # how long the self-test / test stand-in job runs


def standin_argv(seconds: float) -> list[str]:
    """A harmless process that talks like `claude -p --output-format stream-json` (used when ctx.dry or in tests)."""
    code = (
        "import json,sys,time\n"
        "p=sys.stdin.read()\n"
        "def o(x):print(json.dumps(x));sys.stdout.flush()\n"
        "o({'type':'system','subtype':'init','model':'stand-in'})\n"
        "o({'type':'assistant','message':{'content':[{'type':'text','text':'Stand-in job got a prompt of %d characters. <b>not bold</b>'%len(p)}]}})\n"
        "o({'type':'assistant','message':{'content':[{'type':'tool_use','name':'Read','input':{'file_path':'book.yaml'}}]}})\n"
        f"time.sleep({float(seconds)!r})\n"
        "o({'type':'result','subtype':'success','is_error':False,'result':'Stand-in finished; nothing was changed.',"
        "'num_turns':2,'duration_ms':400,'total_cost_usd':0.0123,'usage':{'input_tokens':1200,'output_tokens':340,"
        "'cache_read_input_tokens':5000,'cache_creation_input_tokens':800}})\n"
    )
    return [sys.executable, "-c", code]


def _clean_env() -> dict:
    env = dict(os.environ)
    for k in ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"):
        env.pop(k, None)
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def _short(v, n=140) -> str:
    s = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False)
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[:n - 1] + "…"


def readable(ev: dict) -> list[str]:
    """Plain lines for one stream-json event. The text is untrusted: the page escapes it."""
    t = ev.get("type")
    out = []
    if t == "assistant":
        for c in (ev.get("message") or {}).get("content") or []:
            if not isinstance(c, dict):
                continue
            if c.get("type") == "text" and c.get("text"):
                out += [x for x in str(c["text"]).splitlines() if x.strip()] or []
            elif c.get("type") == "tool_use":
                inp = c.get("input") or {}
                arg = inp.get("command") or inp.get("file_path") or inp.get("pattern") or inp.get("description") or inp
                out.append(f"> {c.get('name', 'tool')}: {_short(arg)}")
    elif t == "result":
        out.append(("Failed: " if ev.get("is_error") else "Done: ") + _short(ev.get("result") or ev.get("subtype") or "", 400))
    elif t == "system" and ev.get("subtype") == "init":
        out.append(f"Started ({ev.get('model') or 'claude'})")
    return out


def _usage(ev: dict) -> dict:
    u = ev.get("usage") if isinstance(ev.get("usage"), dict) else {}
    keys = ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
    out = {k: int(_num(u.get(k)) or 0) for k in keys}
    out["cost_usd"] = _num(ev.get("total_cost_usd"))
    out["turns"] = _int(ev.get("num_turns"))
    out["duration_ms"] = _int(ev.get("duration_ms"))
    return out


class Runner:
    """One Claude job at a time. Output goes to appdata/jobs/<id>.jsonl; the record to appdata/jobs.json."""

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.wjob = None
        self.job: dict | None = None
        self.lines: list[str] = []
        self.base = 0            # number of lines dropped from the front
        self.notify = None       # callable(job) for the Windows notification (set by the action layer)

    def running(self) -> bool:
        with self.lock:
            return bool(self.proc and self.proc.poll() is None)

    def brief(self) -> dict | None:
        with self.lock:
            if not self.job:
                return None
            return {k: self.job.get(k) for k in ("id", "kind", "title", "slug", "chapter", "state", "started", "ended")}

    def start(self, job: dict, exe: list[str], dry: bool, jid: str | None = None, snapshot: dict | None = None) -> dict:
        with self.lock:
            if self.proc and self.proc.poll() is None:
                return {"error": "a Claude job is already running: stop it or wait for it to finish"}
            jid = jid or new_job_id(job["kind"])
            # where this job's record goes is fixed now: a later store.configure (tests) must not move it
            jobs_file = store.global_file("jobs")
            folder = store.PATHS["appdata"] / "jobs"
            folder.mkdir(parents=True, exist_ok=True)
            out_path = folder / f"{jid}.jsonl"
            argv = standin_argv(STANDIN_SECONDS) if dry else [*exe, *job["args"]]
            fh = None
            try:
                fh = open(out_path, "w", encoding="utf-8")
                proc = subprocess.Popen(argv, cwd=job["cwd"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, env=_clean_env(),
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except OSError as exc:
                if fh is not None:
                    fh.close()
                return {"error": f"could not start: {exc}"}
            wj = _WinJob()
            wj.add(proc)
            self.proc, self.wjob = proc, wj
            self.lines, self.base = [], 0
            self.job = {"id": jid, "kind": job["kind"], "title": job["title"], "book": job["book"], "slug": job["slug"],
                        "chapter": job.get("chapter"), "edit": job["edit"], "dry": bool(dry), "state": "running",
                        "started": time.time(), "ended": None, "exit": None, "usage": None, "result": "",
                        "log": out_path.name, "prompt": job["prompt"],
                        "snapshot": (snapshot or {}).get("id"), "changed": None}
            snap = dict(self.job)
        _record(snap, jobs_file)
        threading.Thread(target=self._feed, args=(proc, job["prompt"]), daemon=True).start()
        self.reader = threading.Thread(target=self._read, args=(proc, fh, snap["id"], jobs_file), daemon=True)
        self.reader.start()
        return {"ok": True, "job": snap}

    def wait(self, timeout: float = 30) -> bool:
        """Wait until the current job's output is read and its record saved (tests). True when it finished."""
        t = getattr(self, "reader", None)
        if t is not None:
            t.join(timeout)
            return not t.is_alive()
        return True

    @staticmethod
    def _feed(proc, text: str):
        try:
            proc.stdin.write(text.encode("utf-8"))
            proc.stdin.close()
        except (OSError, ValueError) as exc:  # it ended before it read the whole prompt
            _log(f"_feed: {exc}")

    def _read(self, proc, fh, jid, jobs_file=None):
        usage, result, is_err = None, "", False
        try:
            for raw in iter(proc.stdout.readline, b""):
                line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                if not line:
                    continue
                fh.write(line + "\n")
                fh.flush()
                try:
                    ev = json.loads(line)
                    shown = readable(ev) if isinstance(ev, dict) else [line]
                    if isinstance(ev, dict) and ev.get("type") == "result":
                        usage, result, is_err = _usage(ev), str(ev.get("result") or "")[:4000], bool(ev.get("is_error"))
                except ValueError:
                    shown = [line]
                with self.lock:
                    if self.job and self.job["id"] == jid:
                        self.lines += shown
                        if len(self.lines) > MAX_LINES:
                            drop = len(self.lines) - MAX_LINES
                            del self.lines[:drop]
                            self.base += drop
        except (OSError, ValueError) as exc:
            _log(f"_read: {exc}")
        finally:
            for f in (fh, proc.stdout):
                try:
                    f.close()
                except OSError as exc:
                    _log(f"_read, closing the output: {exc}")
        code = proc.wait()
        with self.lock:
            if not self.job or self.job["id"] != jid:
                return
            if self.job["state"] == "running":
                self.job["state"] = "failed" if (code or is_err) else "done"
            self.job.update({"ended": time.time(), "exit": code, "usage": usage, "result": result})
            if self.wjob:
                self.wjob.kill()
                self.wjob = None
            if self.job["state"] == "failed" and re.search(r"log ?in|logged in|/login|authenticat|api key", result, re.I):
                self.job["fix"] = "Claude says you are not signed in: open a terminal, run the claude command once and sign in."
            if self.job.get("snapshot"):
                try:
                    self.job["changed"] = history.changes(self.job["snapshot"])["files"][:500]
                except Exception as exc:
                    self.job["changed"] = None
                    self.job["changed_error"] = f"could not compare with the backup: {exc}"[:200]
            snap = dict(self.job)
            _record(snap, jobs_file)  # under the lock, so a status that says "not running" always has the record saved
        if self.notify:
            try:
                self.notify(snap)
            except Exception:
                _log()

    def stop(self) -> dict:
        with self.lock:
            p, wj = self.proc, self.wjob
            if not p or p.poll() is not None:
                return {"ok": False, "error": "no job is running"}
            if self.job:
                self.job["state"] = "stopped"
        if wj:
            wj.kill()
        p.kill()
        try:
            p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            _log(f"stop: process {p.pid} did not stop")
            return {"ok": False, "error": "Claude could not be stopped. It is still running."}
        return {"ok": True}

    def status(self, since: int = 0) -> dict:
        with self.lock:
            if not self.job:
                return {"job": None, "running": False, "lines": [], "next": 0}
            since = max(int(since or 0), self.base)
            lines = self.lines[since - self.base:]
            running = self.job["state"] == "running"  # set to done/failed only after the output is read and saved
            job = {k: v for k, v in self.job.items() if k != "prompt"}
            return {"job": job, "running": running, "lines": lines, "next": self.base + len(self.lines),
                    "seconds": int((self.job["ended"] or time.time()) - self.job["started"])}

    def shutdown(self):
        """App closing: kill the job and everything it started."""
        try:
            if self.running():
                self.stop()
        except Exception:
            _log()


RUNNER = Runner()
atexit.register(RUNNER.shutdown)


def new_job_id(kind: str) -> str:
    return f"{time.strftime('%Y%m%d-%H%M%S')}-{int(time.time() * 1000) % 1000:03d}-{kind}"


def _record(job: dict, jobs_file=None):
    """Keep the newest 500 job records in appdata/jobs.json (no prompts of other jobs are lost: prompt kept short).
    `jobs_file` is the file chosen when the job started."""
    rec = {k: job.get(k) for k in ("id", "kind", "title", "book", "slug", "chapter", "edit", "dry", "state", "started",
                                    "ended", "exit", "usage", "log", "snapshot", "changed")}
    rec["prompt"] = str(job.get("prompt") or "")[:2000]

    def apply(cur):
        items = [x for x in _items(cur, "jobs") if x.get("id") != rec["id"]]
        items.append(rec)
        return {"jobs": items[-500:]}
    try:
        store.update(jobs_file or store.global_file("jobs"), apply, {"jobs": []})
    except Exception:
        _log()


def _saved_jobs() -> list[dict]:
    """The saved job records. One left "running" belongs to an app that was closed (closing kills its job), so it is
    given as stopped, ended when its log was last written."""
    saved = _items(store.read(store.global_file("jobs"), {}), "jobs")
    with RUNNER.lock:  # after the file: a job recorded in between would look like one of a closed app
        mine = RUNNER.job["id"] if RUNNER.job else None
    out = []
    for x in saved:
        if x.get("state") == "running" and x.get("id") != mine:
            end = x.get("ended")
            if not end:
                try:
                    end = (store.PATHS["appdata"] / "jobs" / f"{x.get('id')}.jsonl").stat().st_mtime
                except OSError as exc:
                    log_unless_gone("_saved_jobs", exc)
                    end = x.get("started")
            x = {**x, "state": "stopped", "ended": end}
        out.append(x)
    return out


def _notify_windows(job: dict):
    """A Windows toast through the built-in PowerShell WinRT API (no new package). Text goes in environment variables,
    never into the script. Short-lived and waited for on a daemon thread."""
    if os.name != "nt" or job.get("dry"):
        return
    try:
        from . import settings
        if settings.load().get("job_notify_windows") is False:
            return
    except Exception as exc:
        _log(f"_notify_windows: {exc}")
    script = (
        "$ErrorActionPreference='Stop';"
        "[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];"
        "$t=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);"
        "$n=$t.GetElementsByTagName('text');"
        "[void]$n.Item(0).AppendChild($t.CreateTextNode($env:OA_TITLE));"
        "[void]$n.Item(1).AppendChild($t.CreateTextNode($env:OA_BODY));"
        "$id='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';"
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($t))"
    )
    env = dict(os.environ)
    word = {"done": "finished", "failed": "failed", "stopped": "was stopped"}.get(job.get("state"), "ended")
    env["OA_TITLE"] = f"Keystone: {job.get('title', 'Claude job')} {word}"[:120]
    env["OA_BODY"] = (f"{job.get('slug', '')}" + (f", chapter {job['chapter']}" if job.get("chapter") else ""))[:200]

    def run():
        try:
            subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], env=env, timeout=20,
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.SubprocessError) as exc:
            _log(f"the Windows notice about a finished job: {exc}")
    threading.Thread(target=run, daemon=True).start()


RUNNER.notify = _notify_windows


@action("workflow.job_start")
def job_start(ctx, path: str, kind: str, token: str, n=None, text: str = "", mode: str | None = None) -> dict:
    job = build_job(ctx, path, kind, n, text, mode)
    if str(token) != job["token"]:
        return {"error": "the prompt changed since it was shown; look at it again before starting"}
    if job["blocked"]:
        return {"error": job["blocked"]}
    exe = []
    if not ctx.dry:
        cli_info = find_cli()
        if not cli_info["found"]:
            return {"error": cli_info["fix"]}
        exe = [cli_info["path"]]
    if RUNNER.running():
        return {"error": "a Claude job is already running: stop it or wait for it to finish"}
    jid = new_job_id(job["kind"])
    snap = None
    if job["kind"] == "check":
        from ..brief import checkpack
        try:
            checkpack(ctx.book(path), job["chapter"])
        except Exception as exc:
            return {"error": f"Could not build the check pack, so the job was not started: {exc}"}
    if job["edit"]:  # Claude may change files: back up the whole book first, or don't start
        try:  # the job's record is what offers the restore later, so its file has to be readable first
            store.read(store.global_file("jobs"), {}, strict=True)
        except store.Damaged as exc:
            return {"error": f"The job was not started, because its restore point could not be recorded. {exc}"}
        try:
            snap = history.snapshot(Path(job["book"]), jid)
        except Exception as exc:
            return {"error": f"Could not back up {job['slug']} before the job, so it was not started: {exc}"}
    if job["kind"] == "coldread":  # after the backup: the pack moves an older diary of this chapter out of reader/
        from ..reader import build_readpack
        try:
            build_readpack(ctx.book(path), job["chapter"])
        except Exception as exc:
            return {"error": f"Could not build the reading pack, so the job was not started: {exc}"}
    return RUNNER.start(job, exe, ctx.dry, jid, snap)


def _job_rec(id: str) -> dict:
    if not re.fullmatch(r"\d{8}-\d{6}-\d{3}-[a-z]+", str(id)):
        raise ValueError("bad job id")
    with RUNNER.lock:
        if RUNNER.job and RUNNER.job.get("id") == id:
            return dict(RUNNER.job)
    rec = next((x for x in _saved_jobs() if x.get("id") == id), None)
    if not rec:
        raise ValueError("no such job")
    return rec


@action("workflow.job_changes")
def job_changes(ctx, id: str) -> dict:
    """Files of the book that differ from the backup taken before job `id` (now, not only when it ended)."""
    rec = _job_rec(id)
    if not rec.get("snapshot"):
        return {"files": [], "note": "This job could only read files, so no backup was taken."}
    ctx.book(rec["book"])
    out = history.changes(rec["snapshot"])
    return {"files": out["files"], "book": rec["book"], "slug": rec.get("slug"),
            "note": "Only files of this book are tracked. Restoring keeps the job's version in Settings, Version history."}


@action("workflow.job_restore")
def job_restore(ctx, id: str, rel: str) -> dict:
    """Put one file back as it was before job `id`."""
    rec = _job_rec(id)
    if not rec.get("snapshot"):
        raise ValueError("this job has no backup")
    if RUNNER.running():
        raise ValueError("wait until the job has finished (or stop it) before restoring")
    ctx.book(rec["book"])
    return history.restore_file(rec["snapshot"], rel)


@action("workflow.job_status")
def job_status(ctx, since: int = 0) -> dict:
    return RUNNER.status(_int(since) or 0)


@action("workflow.job_stop")
def job_stop(ctx) -> dict:
    return RUNNER.stop()


@action("workflow.jobs")
def jobs(ctx, path: str | None = None) -> dict:
    """Past jobs (newest first) and usage per chapter, from jobs run in this app only."""
    items = _saved_jobs()
    if path:
        ctx.book(path)
        key = os.path.normcase(str(Path(path).resolve()))
        items = [x for x in items if os.path.normcase(str(Path(str(x.get("book") or "")).resolve())) == key]
    per: dict[int, dict] = {}
    total = {"jobs": 0, "input_tokens": 0, "output_tokens": 0, "cache_read_input_tokens": 0,
             "cache_creation_input_tokens": 0, "cost_usd": 0.0, "with_usage": 0}
    for x in items:
        total["jobs"] += 1
        u = x.get("usage") if isinstance(x.get("usage"), dict) else None
        if not u or x.get("dry"):
            continue
        total["with_usage"] += 1
        for k in ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"):
            total[k] += int(_num(u.get(k)) or 0)
        total["cost_usd"] += _num(u.get("cost_usd")) or 0.0
        ch = _int(x.get("chapter"))
        if ch is None:
            continue
        row = per.setdefault(ch, {"ch": ch, "jobs": 0, "tokens": 0, "output_tokens": 0, "cost_usd": 0.0})
        row["jobs"] += 1
        row["tokens"] += sum(int(_num(u.get(k)) or 0) for k in ("input_tokens", "output_tokens",
                                                                 "cache_read_input_tokens", "cache_creation_input_tokens"))
        row["output_tokens"] += int(_num(u.get("output_tokens")) or 0)
        row["cost_usd"] += _num(u.get("cost_usd")) or 0.0
    safe = [{k: x.get(k) for k in ("id", "kind", "title", "slug", "chapter", "state", "started", "ended", "exit",
                                   "usage", "dry", "edit", "snapshot")} for x in reversed(items)][:200]
    return {"jobs": safe, "per_chapter": [per[k] for k in sorted(per)], "total": total,
            "note": "Covers only Claude jobs started from this app, not your chats or other sessions."}


@action("workflow.job_log")
def job_log(ctx, id: str) -> dict:
    if not re.fullmatch(r"\d{8}-\d{6}-\d{3}-[a-z]+", str(id)):
        raise ValueError("bad job id")
    p = store.check(store.PATHS["appdata"] / "jobs" / f"{id}.jsonl")
    lines = []
    try:
        for raw in p.read_text(encoding="utf-8", errors="replace").splitlines()[-4000:]:
            try:
                ev = json.loads(raw)
                lines += readable(ev) if isinstance(ev, dict) else [raw]
            except ValueError:
                lines.append(raw)
    except OSError:
        return {"error": "that job's log is gone"}
    rec = next((x for x in _saved_jobs() if x.get("id") == id), {})
    return {"lines": lines[-MAX_LINES:], "prompt": rec.get("prompt", "")}


# ---- Ask the book ---------------------------------------------------------------------------------------------------
_STORY_CACHE: dict[tuple, object] = {}


def _story_at(ctx, path, n):
    m = ctx._entry(path)
    story = m["story"]
    if n is None or n >= story.last_ingested:
        return m["book"], story
    from ..model import Story
    key = (os.path.normcase(str(Path(path).resolve())), id(m["story"]), int(n))
    if key not in _STORY_CACHE:
        if len(_STORY_CACHE) > 8:
            _STORY_CACHE.clear()
        _STORY_CACHE[key] = Story(m["book"], upto=max(0, int(n)))
    return m["book"], _STORY_CACHE[key]


def _words(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9']+", s.lower()) if len(w) > 2 and w not in _STOP_WORDS}


def _mentioned(story, q: str) -> list[str]:
    """Entity ids named in the question, longest name first, no overlaps."""
    low = q.lower()
    names = []
    for e in story.entities.values():
        for nm in {e["name"], e["id"], e["id"].replace("-", " "), *e["aliases"]}:
            nm = str(nm).strip().lower()
            if len(nm) >= 2:
                names.append((nm, e["id"]))
    names.sort(key=lambda x: -len(x[0]))
    taken, out = [], []
    for nm, eid in names:
        for m in re.finditer(r"(?<![a-z0-9])" + re.escape(nm) + r"(?![a-z0-9])", low):
            if any(a < m.end() and m.start() < b for a, b in taken):
                continue
            taken.append((m.start(), m.end()))
            if eid not in out:
                out.append(eid)
    return out


def _name(story, eid) -> str:
    e = story.entities.get(eid)
    return e["name"] if e else str(eid)


def _topic(q: str, after: str) -> str:
    m = re.search(after, q, re.I)
    t = q[m.end():] if m else q
    return re.sub(r"^\s*(about|of|that|the)\s+", "", t.strip(" ?.!")).strip()


def answer(book, story, question: str, n) -> dict:
    q = " ".join(str(question or "").split())[:400]
    low = q.lower()
    upto = story.upto
    ents = _mentioned(story, q)
    res = {"question": q, "as_of": upto, "understood": True, "items": [], "answer": "", "kind": ""}
    chars = [e for e in ents if story.entities[e]["type"] == "character"] or ents

    def item(text, ch=None, detail=""):
        res["items"].append({"text": text, "ch": ch, "detail": detail})

    def seen(e):  # spoiler guard: an entity not on the page yet by chapter `upto` is unknown
        return story.entities[e]["first"] is not None

    if re.search(r"\bwho\b.*\b(knows?|has learned|learned|found out|aware)\b", low):
        res["kind"] = "knows"
        topic = _topic(q, r"\b(knows?|learned|found out|aware)\b")
        tw = _words(topic)
        scored = []
        for s in story.secrets.values():
            hay = _words(s["text"] + " " + s["id"].replace("-", " ") + " " + " ".join(_name(story, a) for a in s["about"]))
            score = len(tw & hay) + 2 * len(set(ents) & set(s["about"]))
            if score:
                scored.append((score, s))
        scored.sort(key=lambda x: (-x[0], x[1]["created"]))
        if not scored:
            res["answer"] = (f"No secret on record matches \"{topic}\" as of chapter {upto}."
                             + (f" Secrets on record: {', '.join(s['id'] for s in list(story.secrets.values())[:12])}."
                                if story.secrets else " No secrets are recorded yet."))
            return res
        for _, s in scored[:3]:
            who = ", ".join(f"{_name(story, w)} (ch {c})" for w, c in s["known_by"].items()) or "nobody yet"
            pub = f" Public since chapter {s['public']}." if s["public"] else ""
            item(f"{s['text']}", s["created"], f"Known by: {who}.{pub} Reader: {s['reader'] or 'not recorded'}.")
        res["answer"] = f"Who knows, as of chapter {upto}:"
        return res

    if re.search(r"\bwhat (does|do|did)\b.*\bknow\b", low) and chars:
        res["kind"] = "knowledge"
        e = story.entities[chars[0]]
        k = story.knows(e["id"])
        res["answer"] = (f"{e['name']} knows {len(k)} recorded secret{'s' if len(k) != 1 else ''} as of chapter {upto}."
                         if k else f"{e['name']} knows no recorded secrets as of chapter {upto}.")
        for s, when in k:
            item(s["text"], when if isinstance(when, int) else s["public"], "" if isinstance(when, int) else str(when))
        return res

    if re.search(r"\b(alive|dead|die|died|living|killed|survive|survived)\b", low) and chars:
        res["kind"] = "alive"
        for eid in chars[:3]:
            e = story.entities[eid]
            if not seen(eid):
                item(f"{e['name']} has not appeared by chapter {upto}.")
                continue
            status = str(e["fields"].get("status") or "").strip()
            if story.is_dead(e):
                item(f"{e['name']} is {status}" + (f" (since chapter {e['died']})." if e["died"] else "."), e["died"])
            else:
                hist = [h for h in e["history"] if h["field"] == "status"]
                item(f"{e['name']} is {status or 'alive (no status change on record)'}.",
                     hist[-1]["ch"] if hist else e["last"],
                     f"Last on the page in chapter {e['last']}." if e["last"] else "")
        res["answer"] = f"As of chapter {upto}:"
        return res

    if re.search(r"\bwhere\b", low) and ents:
        res["kind"] = "where"
        for eid in ents[:3]:
            e = story.entities[eid]
            loc = e["fields"].get("location")
            hist = [h for h in e["history"] if h["field"] == "location"]
            if loc:
                where = _name(story, loc) if isinstance(loc, str) else str(loc)
                item(f"{e['name']} is at {where}.", hist[-1]["ch"] if hist else None,
                     "From the card's starting state." if not hist else (hist[-1]["note"] or ""))
            else:
                last_ch = e["last"]
                place = story.chapters.get(last_ch, {}).get("location") if last_ch else None
                item(f"No location is recorded for {e['name']}."
                     + (f" Last seen in chapter {last_ch}" + (f", at {_name(story, place)}." if place else ".")
                        if last_ch else ""), last_ch)
        res["answer"] = f"As of chapter {upto}:"
        return res

    if re.search(r"\b(promise|promised|swore|swear|sworn|vow|vowed|oath|pledge|pledged)\b", low):
        res["kind"] = "promise"
        pw = re.compile(r"\b(promis|swear|swore|sworn|vow|oath|pledg|never|always|will)\w*", re.I)
        quotes = [x for x in story.quotes if (not chars or x["who"] in chars)]
        hits = [x for x in quotes if pw.search(x["text"]) or pw.search(str(x["why"] or ""))] or quotes
        facts = []
        for eid in chars[:2]:
            facts += [(eid, f) for f in story.entities[eid]["facts"] if re.search(r"promis|swore|swear|vow|oath|pledg",
                                                                                   f["text"], re.I)]
        for x in hits[:8]:
            to = f" to {_name(story, x['to'])}" if x["to"] else ""
            item(f"“{x['text']}”", x["ch"], f"{_name(story, x['who']) if x['who'] else 'Someone'}{to}"
                 + (f". {x['why']}" if x["why"] else ""))
        for eid, f in facts[:5]:
            item(f["text"], f["ch"], _name(story, eid))
        for t in story.threads.values():
            if re.search(r"promis|oath|swore|swear|vow|pledg", t["title"] + " " + t["kind"], re.I) and \
                    (not chars or set(chars) & set(t["about"])):
                item(t["title"], t["planted"], f"Thread: {story.thread_state(t)}")
        res["answer"] = (f"Promises and binding lines on record as of chapter {upto}:" if res["items"]
                         else f"No promise is on record{' for ' + _name(story, chars[0]) if chars else ''} as of chapter {upto}.")
        return res

    if re.search(r"\b(threads?|unresolved|loose ends|open questions|mysteries)\b", low):
        res["kind"] = "threads"
        ts = [t for t in story.open_threads() if not ents or set(ents) & set(t["about"])]
        for t in sorted(ts, key=lambda t: t["planted"])[:12]:
            item(t["title"], t["planted"], f"{story.thread_state(t)}; last touched in chapter {story.last_touch(t)}")
        res["answer"] = f"{len(ts)} open thread{'s' if len(ts) != 1 else ''} as of chapter {upto}" + (":" if ts else ".")
        return res

    if low.startswith("when") or re.search(r"\bwhat chapter\b|\bwhich chapter\b", low):
        res["kind"] = "when"
        if chars and re.search(r"\b(die|died|killed|death)\b", low):
            e = story.entities[chars[0]]
            res["answer"] = (f"{e['name']} died in chapter {e['died']}." if e["died"]
                             else f"{e['name']} has not died as of chapter {upto}.")
            if e["died"]:
                item(f"{e['name']}: {e['fields'].get('status')}", e["died"])
            return res
        if ents and re.search(r"\b(first|appear|appeared|arrive|arrived|meet|met|introduced)\b", low):
            for eid in ents[:2]:
                e = story.entities[eid]
                item(f"{e['name']} first appears in chapter {e['first']}." if e["first"]
                     else f"{e['name']} has not appeared by chapter {upto}.", e["first"])
            res["answer"] = "First appearances:"
            return res
        topic = _topic(q, r"\b(when|what chapter|which chapter)\b\s*(did|does|was|were|is|do)?")
        tw = _words(re.sub(r"\b(happen|happened|occur|occurred|take place)\b", "", topic, flags=re.I))
        scored = []
        for ev in story.timeline:
            s = len(tw & _words(ev["event"])) + 2 * len(set(ents) & set(ev["who"]))
            if s:
                scored.append((s, ev["ch"], ev["event"], f"day {ev['day']}" if ev["day"] is not None else ""))
        for n_, c in story.chapters.items():
            s = len(tw & _words(c["summary"] + " " + c["title"]))
            if s >= 2 or (s and not scored):
                scored.append((s - 0.5, n_, c["title"] or f"Chapter {n_}", c["summary"][:200]))
        scored.sort(key=lambda x: (-x[0], x[1]))
        for _, ch, text, detail in scored[:5]:
            item(text, ch, detail)
        res["answer"] = (f"Best matches in the timeline and chapter summaries, as of chapter {upto}:" if scored
                         else f"Nothing in the timeline or chapter summaries matches \"{topic}\" as of chapter {upto}.")
        return res

    if ents:
        res["kind"] = "who"
        for eid in ents[:2]:
            e = story.entities[eid]
            if not seen(eid):
                item(f"{e['name']} has not appeared by chapter {upto}.")
                continue
            bits = [f"{k}: {v}" for k, v in list(e["fields"].items())[:6]]
            item(f"{e['name']} ({e['type']})", e["first"], "; ".join(bits))
            for f in e["facts"][-4:]:
                item(f["text"], f["ch"])
        res["answer"] = f"What the story data says as of chapter {upto}:"
        return res

    res["understood"] = False
    res["kind"] = "unknown"
    res["answer"] = ("I didn't understand that question. I can answer: who knows about X, what does X know, is X alive, "
                     "where is X, what did X promise, when did X happen, which threads are open, or who is X. "
                     "Use a name the story knows, or ask Claude instead.")
    return res


@action("workflow.ask")
def ask(ctx, path: str, question: str, n=None) -> dict:
    if not str(question or "").strip():
        raise ValueError("type a question first")
    book, story = _story_at(ctx, path, _int(n))
    return answer(book, story, question, n)
