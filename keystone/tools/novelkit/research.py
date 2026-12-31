"""Research tab: market trends from the webnovel.com scraper (`scraper/`), plus the project's research notes.

Read-only over the scraper's files (`scraper/data/<date>/entries.json`, `status.json`, `books.json`,
`metrics.json`). The comparisons reuse the scraper's own `wn_report` functions; nothing here touches the network.
`ScrapeRunner` starts `scraper/run.ps1` in the background (one run at a time) for the app's Run button; with
`dry_run=True` it runs a harmless stand-in command instead (tests and the app self-test never open Chrome).
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from collections import Counter
from pathlib import Path

from . import fsig
from .book import _FileCache, _log

ROOT = Path(__file__).resolve().parents[2]
SCRAPER = ROOT / "scraper"
NOTE_DIRS = ("research_notes", "reports")
TASK_NAME = "WebnovelTrendScraper-Daily"
SITE = "https://www.webnovel.com/"
EXIT_MEANING = {0: "complete: every page was collected",
                2: "partial: Cloudflare showed a check or the run stalled; what arrived was saved",
                3: "nothing received: the extension is not loaded in that Chrome profile, or Chrome was not found"}
TREND_DAYS = 30
# webnovel.com files Chinese-style fantasy under "Eastern"
GENRE_ALIASES = {"xianxia": "eastern", "wuxia": "eastern", "xuanhuan": "eastern", "cultivation": "eastern",
                 "litrpg": "games", "gamelit": "games", "science fiction": "sci-fi", "scifi": "sci-fi"}
_cache: dict = {}
_NORM_LOCK = threading.Lock()


def _report_module(scraper: Path):
    """The scraper's wn_report (pure functions, standard library only)."""
    key = ("mod", str(scraper))
    if key not in _cache:
        import importlib.util
        src = scraper / "wn_report.py" if (scraper / "wn_report.py").is_file() else SCRAPER / "wn_report.py"
        spec = importlib.util.spec_from_file_location(f"_wn_report_{abs(hash(str(src)))}", src)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _cache[key] = mod
    return _cache[key]


def norm_tag(t: str) -> str:
    """The scraper's wn_parse.norm_tag ('Action Stories' -> 'ACTION'). wn_parse needs bs4, which only the scraper's
    venv has, so this falls back to the same rule when it can't be imported."""
    if "norm" not in _cache:
        with _NORM_LOCK:  # sys.path is shared by every thread
            _load_norm()
    return _cache["norm"](t)


def _load_norm():
    if "norm" not in _cache:
        try:
            sys.path.insert(0, str(SCRAPER))
            from wn_parse import norm_tag as nt  # type: ignore
            _cache["norm"] = nt
        except Exception as exc:
            _log(f"_load_norm: {exc}")
            _cache["norm"] = lambda x: re.sub(r"\s+Stories$", "", (x or "").strip(), flags=re.I).upper()
        finally:
            if sys.path and sys.path[0] == str(SCRAPER):
                sys.path.pop(0)


def _json(path: Path, default):
    """Parsed JSON, cached by mtime and size (entries.json is a few MB)."""
    try:
        st = path.stat()
    except OSError:
        return default
    sig = (str(path), st.st_mtime_ns, st.st_size)
    hit = _cache.get(("json", str(path)))
    if hit and hit[0] == sig:
        return hit[1]
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        _log(f"{path}: {exc}")
        return default
    _cache[("json", str(path))] = (sig, value)
    return value


def _int_or_none(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, int):
        return v
    try:
        x = float(str(v).strip())
        return int(x) if x == x and abs(x) != float("inf") else None
    except (TypeError, ValueError):
        return None


def _clean_rows(raw) -> list | None:
    """The rows of one entries.json that wn_report can use: dicts with a text `board`. A row with an odd field (rank
    as text, tags or genre null, no rank) gets a fixed copy; good rows are kept as they are. None if not a list."""
    if not isinstance(raw, list):
        return None
    out = []
    for e in raw:
        if not isinstance(e, dict) or not isinstance(e.get("board"), str):
            continue
        fix = {}
        r = e.get("rank")
        if "rank" not in e or not (r is None or (isinstance(r, (int, float)) and not isinstance(r, bool) and r == r
                                                  and abs(r) != float("inf"))):
            fix["rank"] = _int_or_none(r)
        t = e.get("tags")
        if not isinstance(t, list) or not all(isinstance(x, str) for x in t):
            fix["tags"] = [str(x) for x in (t if isinstance(t, list) else [] if t is None else [t])
                           if isinstance(x, (str, int, float)) and not isinstance(x, bool)]
        if not isinstance(e.get("genre"), (str, type(None))):
            fix["genre"] = None
        if not isinstance(e.get("book_id"), (str, int, type(None))) or isinstance(e.get("book_id"), bool):
            fix["book_id"] = None
        out.append({**e, **fix} if fix else e)
    return out


_FREQ: dict[int, tuple[list, dict]] = {}  # id(rows) -> (rows, {(prefix, key): Counter}) for the cached snapshots


def _entries(path: Path) -> list | None:
    """Cleaned rows of one snapshot's entries.json, cached by mtime and size. None if missing or unreadable (a
    half-written or corrupt file counts as absent instead of darkening the whole Research tab)."""
    raw = _json(path, None)
    if raw is None:
        return None
    key = ("rows", str(path))
    hit = _cache.get(key)
    if hit and hit[0] is raw:
        return hit[1]
    if hit:
        _FREQ.pop(id(hit[1]), None)
    rows = _clean_rows(raw)
    _cache[key] = (raw, rows)
    if rows is not None:
        _FREQ[id(rows)] = (rows, {})
    return rows


def _freq(R, rows: list, prefix: str, key: str) -> Counter:
    """R.freq, remembered per cached snapshot (callers only read the Counter)."""
    hit = _FREQ.get(id(rows))
    if not hit or hit[0] is not rows:
        return R.freq(rows, prefix, key)
    memo = hit[1]
    if (prefix, key) not in memo:
        memo[(prefix, key)] = R.freq(rows, prefix, key)
    return memo[(prefix, key)]


def _trend_point(R, path: Path) -> list:
    """[rows, genre counts, tag counts] of an older snapshot."""
    rows = _clean_rows(json.loads(path.read_text(encoding="utf-8"))) or []
    return [len(rows), R.freq(rows, "novel/season/", "genre"), R.freq(rows, "novel/season/", "tags")]


def _trend_cache(R, scraper: Path, root: Path) -> _FileCache:
    """The trend points in `.cache/trend.json`, so a new session needn't read a month of snapshots again."""
    key = ("trend", str(scraper), str(root))
    if key not in _cache:
        c = _cache[key] = _FileCache(root / ".cache" / "trend.json", scraper)
        c.VERSION = str(fsig.files(R.__file__, __file__))  # points made by other code don't count
    return _cache[key]


def snapshot_days(data: Path) -> list[dt.date]:
    """Dates that have a snapshot (entries.json), oldest first."""
    out = []
    if not data.is_dir():
        return out
    for d in data.iterdir():
        try:
            day = dt.date.fromisoformat(d.name)
        except ValueError:
            continue
        if (d / "entries.json").is_file():
            out.append(day)
    return sorted(out)


def _row(e: dict) -> dict:
    return {k: e.get(k) for k in ("rank", "book_id", "title", "url", "author", "genre", "tags", "score_text", "board")}


def _freq_rows(cur: Counter, prev: Counter | None, n: int) -> list[dict]:
    rows = []
    for name, cnt in cur.most_common(n):
        rows.append({"name": name, "books": cnt,
                     "change": None if prev is None else (cnt - prev[name] if name in prev else "new")})
    return rows


def _climbers(R, boards: dict, other: list | None, day: dt.date | None, cap: int = 25) -> dict | None:
    if not other or not day:
        return None
    _, cl, _ = R.diff_boards(boards, R.by_board(other))
    # browse pages sorted by "time updated" (orderBy5) only show who posted a chapter last, not who is rising
    cl = [e for e in cl if "orderBy5" not in str(e.get("board") or "")]
    return {"day": day.isoformat(), "rows": [_row(e) | {"prev_rank": e["prev_rank"], "delta": e["delta"]} for e in cl[:cap]]}


def _my_books(books: list) -> list[dict]:
    """Genre and tags of the user's novels: book.yaml `genre`/`tags`, and a `tags:` or `genre:` line in style.md."""
    out = []
    for b in books:
        cfg, path = b.config, b.path
        tags = cfg.get("tags") or []
        tags = [str(t) for t in (tags if isinstance(tags, list) else re.split(r"[,;]", str(tags))) if str(t).strip()]
        genre = str(cfg.get("genre") or "").strip()
        style = path / "style.md"
        if style.is_file():
            for line in style.read_text(encoding="utf-8", errors="replace").splitlines():
                m = re.match(r"\s*[-*]?\s*\**(tags|genre)\**\s*:\s*(.+)", line, re.I)
                if m and m.group(1).lower() == "tags":
                    tags += [t.strip() for t in re.split(r"[,;]", m.group(2)) if t.strip()]
                elif m and not genre:
                    genre = m.group(2).strip()
        seen, uniq = set(), []
        for t in tags:
            if norm_tag(t) not in seen:
                seen.add(norm_tag(t))
                uniq.append(t)
        out.append({"title": b.title, "slug": b.slug, "genre": genre, "tags": uniq})
    return out


def _compare(mine: list[dict], genres: Counter, tags: Counter) -> list[dict]:
    """Each novel's genre and tags next to how often they appear on the hot boards."""
    g_info = {g.lower(): (i + 1, c) for i, (g, c) in enumerate(genres.most_common())}
    t_rank = {t: i + 1 for i, (t, _) in enumerate(tags.most_common())}
    out = []
    for b in mine:
        gl = b["genre"].lower().strip()
        gl = GENRE_ALIASES.get(gl, gl)
        gm = next((k for k in g_info if gl and (k == gl or k in gl or gl in k)), None)
        my_tags, used = [], set()
        for t in b["tags"]:
            n = norm_tag(t)
            used.add(n)
            my_tags.append({"tag": t, "books": tags.get(n, 0), "rank": t_rank.get(n)})
        missing = [{"tag": t, "books": c} for t, c in tags.most_common(30) if t not in used][:12]
        out.append(b | {"genre_rank": g_info[gm][0] if gm else None, "genre_books": g_info[gm][1] if gm else 0,
                        "tag_rows": my_tags, "missing": missing})
    return out


def notes_library(root: Path = ROOT) -> list[dict]:
    """Markdown/text files under research_notes/ and reports/ (the Research tab's reading list)."""
    out = []
    for d in NOTE_DIRS:
        base = root / d
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            if p.is_file() and p.suffix.lower() in (".md", ".txt"):
                st = p.stat()
                out.append({"path": p.relative_to(root).as_posix(), "folder": d, "title": p.stem.replace("_", " "),
                            "group": p.parent.relative_to(base).as_posix() if p.parent != base else "",
                            "kb": round(st.st_size / 1024, 1),
                            "modified": dt.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d")})
    return out


def read_note(rel: str, root: Path = ROOT) -> dict:
    """Text of one listed note, or of the scraper README. Anything else is refused."""
    allowed = {n["path"] for n in notes_library(root)} | {"scraper/README.md"}
    if rel not in allowed:
        return {"error": "not a listed note"}
    p = root / rel
    try:
        return {"path": rel, "title": p.stem.replace("_", " "), "body": p.read_text(encoding="utf-8", errors="replace")}
    except OSError as exc:
        return {"error": str(exc)}


def research_data(scraper: Path = SCRAPER, books: list | None = None, root: Path = ROOT) -> dict:
    """Everything the Research tab shows, from the saved snapshots. Never raises for missing or odd data."""
    data = scraper / "data"
    days = snapshot_days(data)
    mine = _my_books(books or [])
    out: dict = {"has_data": bool(days), "snapshots": [], "notes": notes_library(root),
                 "readme": (scraper / "README.md").is_file(), "scraper": scraper.is_dir(), "mine": mine,
                 "dashboard": (scraper / "dashboard.html").is_file()}
    for day in days:
        st = _json(data / day.isoformat() / "status.json", {})
        st = st if isinstance(st, dict) else {}
        out["snapshots"].append({"date": day.isoformat(), "state": st.get("state", "?"), "rows": st.get("rows"),
                                 "note": st.get("note", ""), "raw": (data / day.isoformat() / "raw").is_dir()})
    if not days:
        out["compare"] = _compare(mine, Counter(), Counter())
        return out
    R = _report_module(scraper)
    today = days[-1]
    entries = _entries(data / today.isoformat() / "entries.json") or []
    status = _json(data / today.isoformat() / "status.json", {})
    status = status if isinstance(status, dict) else {}
    errors = status.get("errors", [])
    prev_day = R.find_previous(data, today)
    week_day = R.find_previous(data, today, days_back=7)
    prev = _entries(data / prev_day.isoformat() / "entries.json") if prev_day else None
    week = _entries(data / week_day.isoformat() / "entries.json") if week_day and week_day != prev_day else None
    boards = R.by_board(entries)

    board_list = []
    for b, rows in sorted(boards.items()):
        board_list.append({"board": b, "rows": len(rows), "home": b.startswith("home/")})
    out["latest"] = {"date": today.isoformat(), "state": status.get("state", "?"), "note": status.get("note", ""),
                     "rows": len(entries), "books": len({e["book_id"] for e in entries if e.get("book_id")}),
                     "boards": board_list, "prev": prev_day.isoformat() if prev_day else None,
                     "week": week_day.isoformat() if week_day and week_day != prev_day else None,
                     "errors": errors[:10] if isinstance(errors, list) else []}

    # rising now
    if prev:
        new, _, _ = R.diff_boards(boards, R.by_board(prev), boards=R.RISING_BOARDS)
        rising = {"mode": "new", "rows": [_row(e) for e in new[:40]]}
    else:
        rows = []
        for b in R.RISING_BOARDS:
            rows += [_row(e) for e in sorted(boards.get(b, {}).values(), key=lambda x: x["rank"] or 999)[:10]]
        rising = {"mode": "top", "rows": rows}
    prev_home = {e["book_id"] for e in prev or [] if e["board"].startswith("home/")}
    rising["home"] = [{"section": s, "rows": [_row(e) | {"new": bool(prev) and e["book_id"] not in prev_home}
                                              for e in sorted(boards.get("home/" + s, {}).values(),
                                                              key=lambda x: x["rank"] or 999)[:20]]}
                      for s in R.RISING_HOME if boards.get("home/" + s)]
    rising["boards"] = list(R.RISING_BOARDS)
    out["rising"] = rising
    out["climbers"] = {"prev": _climbers(R, boards, prev, prev_day), "week": _climbers(R, boards, week, week_day)}

    # genre and tag frequency
    freq = {}
    for key, prefix in (("season", "novel/season/"), ("novel", "novel/")):
        freq[key] = {k: _freq_rows(_freq(R, entries, prefix, k), _freq(R, prev, prefix, k) if prev else None, n)
                     for k, n in (("genre", 12), ("tags", 30))}
    out["freq"] = freq
    out["compare"] = _compare(mine, _freq(R, entries, "novel/season/", "genre"), _freq(R, entries, "novel/season/", "tags"))

    # board browser (no blurbs: details come from book_detail())
    out["board_rows"] = {b: [_row(e) for e in sorted(rows.values(), key=lambda x: x["rank"] or 999)]
                         for b, rows in boards.items()}

    # trend over time (several snapshots)
    trend_days = days[-TREND_DAYS:]
    if len(trend_days) >= 2:
        g_now = [g for g, _ in _freq(R, entries, "novel/season/", "genre").most_common(6)]
        t_now = [t for t, _ in _freq(R, entries, "novel/season/", "tags").most_common(6)]
        series, points = [], _trend_cache(R, scraper, root)
        for d in trend_days:
            if d == today:
                rows, g, t = len(entries), _freq(R, entries, "novel/season/", "genre"), \
                    _freq(R, entries, "novel/season/", "tags")
            else:
                p = data / d.isoformat() / "entries.json"
                try:
                    rows, g, t = points.get(p, lambda p: _trend_point(R, p))
                except (OSError, ValueError) as exc:
                    _log(f"{p}: {exc}")
                    rows, g, t = 0, {}, {}
            series.append({"date": d.isoformat(), "rows": rows, "genre": {k: g.get(k, 0) for k in g_now},
                           "tags": {k: t.get(k, 0) for k in t_now}})
        points.data = {k: points.data[k] for k in sorted(points.data)[-TREND_DAYS:]}
        points.save()
        out["trend"] = {"genres": g_now, "tags": t_now, "days": series}
    return out


def _from_rows(rows: list, book_id: str) -> dict:
    """What a day's board rows say about one book ({} when it is on no board)."""
    mine = [e for e in rows if str(e.get("book_id")) == book_id]
    if not mine:
        return {}
    out = {k: next((e[k] for e in mine if e.get(k)), None) for k in ("title", "url", "author", "genre", "tags", "blurb")}
    out["title"] = out["title"] or book_id
    out["appearances"] = [{"board": e["board"], "rank": e.get("rank")} for e in mine]
    return out


def book_detail(book_id: str, scraper: Path = SCRAPER) -> dict:
    """One book from the latest snapshots: board appearances, blurb and its detail-page numbers if read."""
    data = scraper / "data"
    book_id = str(book_id)
    out: dict = {}
    for day in reversed(snapshot_days(data)):
        d = data / day.isoformat()
        b = _json(d / "books.json", {}).get(book_id)
        m = _json(d / "metrics.json", {}).get(book_id)
        if not b and not out.get("title"):  # the daily run writes the board rows, not books.json
            b = _from_rows(_entries(d / "entries.json") or [], book_id)
        if b and not out.get("title"):
            out.update({k: v for k, v in b.items() if k != "details"})
            out["snapshot"] = day.isoformat()
            if isinstance(b.get("details"), dict):
                out.setdefault("details", b["details"])
        if m and "details" not in out:
            out["details"] = {k: v for k, v in m.items() if not isinstance(v, (list, dict)) or k == "tags"}
            out["details_date"] = day.isoformat()
        if out.get("title") and "details" in out:
            break
    cache = _json(data / "book_details.json", {})
    if "details" not in out and isinstance(cache, dict) and isinstance(cache.get(book_id), dict):
        out["details"] = cache[book_id]
    if not out:
        return {"error": "book not found in the snapshots"}
    out["book_id"] = book_id
    if not str(out.get("url", "")).startswith(SITE):
        out["url"] = ""
    return out


def scheduled_task(name: str = TASK_NAME, runner=subprocess.run) -> dict:
    """Next/last run of the daily scraper task, if install-task.ps1 registered it. Read-only; never installs it."""
    ps = (f"$t=Get-ScheduledTask -TaskName '{name}' -ErrorAction SilentlyContinue; if(-not $t){{'none';exit}}; "
          f"$i=$t|Get-ScheduledTaskInfo; $n=if($i.NextRunTime){{$i.NextRunTime.ToString('s')}}else{{''}}; "
          f"$l=if($i.LastRunTime -and $i.LastRunTime.Year -gt 2000){{$i.LastRunTime.ToString('s')}}else{{''}}; "
          f"\"$($t.State)|$n|$l|$($i.LastTaskResult)\"")
    try:
        res = runner(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True, text=True,
                     timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError) as exc:
        return {"installed": None, "error": str(exc)}
    line = (res.stdout or "").strip().splitlines()[-1:] or [""]
    if line[0] == "none" or not line[0]:
        return {"installed": False}
    parts = (line[0].split("|") + ["", "", "", ""])[:4]
    return {"installed": True, "state": parts[0], "next": parts[1] or None, "last": parts[2] or None,
            "last_result": parts[3]}


class ScrapeRunner:
    """Runs scraper/run.ps1 in the background, one run at a time, and reports its progress."""

    def __init__(self, scraper: Path = SCRAPER, dry_run: bool = False):
        self.scraper = scraper
        self.dry_run = dry_run
        self.proc: subprocess.Popen | None = None
        self.lock = threading.Lock()
        self.job: dict = {}
        self.console = Path(tempfile.gettempdir()) / f"novelkit-scrape-{os.getpid()}.log"

    def command(self, mode: str, day: str | None) -> list[str]:
        if self.dry_run:
            code = ("import sys,time;print('dry run: would start run.ps1 " + mode + "');sys.stdout.flush();"
                    "time.sleep(0.6);print('dry run finished');sys.exit(0)")
            return [sys.executable, "-c", code]
        args = {"full": ["run"], "quick": ["run", "--pages", "1"], "process": ["process", day or ""]}[mode]
        return ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(self.scraper / "run.ps1"), *args]

    def start(self, mode: str, day: str | None = None) -> dict:
        if mode not in ("full", "quick", "process"):
            return {"error": "unknown mode"}
        if mode == "process":
            if not day or day not in [d.isoformat() for d in snapshot_days(self.scraper / "data")] \
                    or not (self.scraper / "data" / day / "raw").is_dir():
                return {"error": "no saved raw pages for that date"}
        with self.lock:
            if self.proc and self.proc.poll() is None:
                return {"error": "a research run is already running"}
            if not self.dry_run and not (self.scraper / "run.ps1").is_file():
                return {"error": "scraper/run.ps1 not found"}
            _clean_old_consoles(keep=self.console)
            try:
                with open(self.console, "w", encoding="utf-8") as out:
                    proc = subprocess.Popen(self.command(mode, day), cwd=str(self.scraper), stdout=out,
                                            stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            except OSError as exc:
                return {"error": str(exc)}
            self.proc, self.job = proc, {"mode": mode, "day": day or dt.date.today().isoformat(),
                                         "started": time.time(), "dry_run": self.dry_run}
        return self.status()

    def status(self) -> dict:
        with self.lock:
            p, job = self.proc, dict(self.job)
        if not job:
            return {"running": False, "job": None}
        code = p.poll() if p else None
        out = {"running": code is None, "job": job, "exit": code,
               "seconds": int(time.time() - job["started"]),
               "meaning": None if code is None else EXIT_MEANING.get(code, f"failed (exit {code}); see the log")}
        if job.get("dry_run") and out["meaning"]:
            out["meaning"] = "dry run, nothing was researched (the real run would mean: " + out["meaning"] + ")"
        out["console"] = _tail(self.console, 40)
        log = self.scraper / "data" / job["day"] / "run.log"
        out["log"] = _tail(log, 60, since=job["started"] - 2) if job["mode"] != "process" else []
        return out


CONSOLE_GLOB = re.compile(r"novelkit-scrape-\d+\.log")


def _clean_old_consoles(keep: Path, max_age: float = 86400):
    """Delete earlier runs' console logs (novelkit-scrape-<pid>.log in %TEMP%) older than a day. Only that name."""
    try:
        with os.scandir(keep.parent) as it:
            for e in it:
                if CONSOLE_GLOB.fullmatch(e.name) and e.path != str(keep) and e.is_file():
                    try:
                        if time.time() - e.stat().st_mtime > max_age:
                            os.remove(e.path)
                    except FileNotFoundError:
                        pass
                    except OSError as exc:
                        _log(f"old scraper output {e.path}: {exc}")
    except OSError as exc:
        _log(f"_clean_old_consoles: {exc}")


def _tail(path: Path, n: int, since: float | None = None) -> list[str]:
    try:
        if since is not None and path.stat().st_mtime < since:
            return []
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except FileNotFoundError:
        return []
    except OSError as exc:
        return [f"{path.name} could not be read: {exc}"]
    if since is not None:  # only this run's part of the day's run.log
        start = max((i for i, l in enumerate(lines) if "=== run " in l), default=0)
        lines = lines[start:]
    return lines[-n:]
