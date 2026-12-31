"""Webnovel trend scraper - orchestrator, local receiver and snapshot writer.

Cloudflare blocks automated browsers (plain HTTP, headless and Playwright all got the
"Just a moment..." page), so the pages are fetched by YOUR OWN Chrome through the small
extension in .\\extension. This script:
  1. starts a receiver on 127.0.0.1 (random port, one-time token),
  2. opens https://www.webnovel.com/#wnscrape=PORT.TOKEN in Chrome,
  3. the extension fetches the homepage + every ranking board (slowly) and posts the raw HTML here,
  4. we parse the raw HTML, write data/<date>/{entries.json,entries.csv,books.json,summary.md},
  5. the receiver stops and the extension closes its tab. Nothing keeps running.

Usage:  python scraper.py run | track [--dry-run] | process [YYYY-MM-DD] | check
"""
import argparse
import base64
import csv
import datetime as dt
import gzip
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import urllib.request
import urllib.robotparser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import wn_parse as P
import wn_dash as D
import wn_report as R
import wn_store as S
import wn_own as O

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
ROOT = HERE.parent                 # project folder: books/<slug>/app/publish.json, appdata/watchlist.json
BASE = "https://www.webnovel.com"
USER_AGENT_NOTE = "own Chrome browser (extension), no custom UA"

# (type, window, metric, pages)  -> /ranking/<type>/<window>/<metric>?pageIndex=N, 20 rows per page.
BOARDS = (
    [("novel", w, "power_rank", 3) for w in ("season", "bi_annual", "annual")]
    + [("novel", w, "best_sellers", 3) for w in ("season", "bi_annual", "annual", "all_time")]  # "Trending"
    + [("novel", "all_time", m, 3) for m in ("collection_rank", "popular_rank", "update_rank",
                                              "engagement_rank", "fandom_rank")]
    + [("fanfic", w, "power_rank", 2) for w in ("season", "bi_annual")]
    + [("fanfic", "all_time", m, 2) for m in ("collection_rank", "popular_rank", "update_rank", "engagement_rank")]
    + [("comic", "all_time", m, 1) for m in ("comic_best_sellers", "comic_collection_rank", "comic_engagement_rank",
                                              "comic_fandom_rank", "comic_new_rank", "comic_popular_rank",
                                              "comic_power_rank")]
)
# Filtered variants of the default ranking view (the default shows Original + Contracted only, so translations and
# unsigned books are missing there). (type, window, metric, pages, suffix, query): board name gets "@<suffix>".
FILTERED = (
    [("novel", w, m, 3, "all", "sourceType=0&signStatus=0") for m in ("power_rank", "best_sellers")
     for w in ("season", "bi_annual", "annual")]
    + [("novel", w, m, 3, "translated", "sourceType=1&signStatus=0") for m in ("power_rank", "best_sellers")
       for w in ("season", "bi_annual")]
    + [("novel", "all_time", m, 3, "all", "sourceType=0&signStatus=0") for m in ("popular_rank", "collection_rank")]
)
WN_HOST = "www.webnovel.com"
# host -> text a real page of that site carries in its <title> (a challenge page never does)
HOSTS = {WN_HOST: "webnovel", "www.royalroad.com": "royal ?road", "www.scribblehub.com": "scribble ?hub"}
HOST_DELAY = {WN_HOST: (2000, 3200), "www.royalroad.com": (3000, 5000), "www.scribblehub.com": (3000, 5000)}
# Tunables handed to the extension at run time (GET /job): change here, no extension reload needed.
CHALLENGE = {"statuses": [403, 429, 503],
             "title_re": "just a moment|security verification|attention required|verify you are human|checking your browser",
             "body_re": "cf-chl|challenge-platform|cf-turnstile", "body_max": 90000}
FETCH_TIMEOUT_MS = 45000
HEARTBEAT_MS = 20000
MAX_ERRORS = 8                   # fetch errors in a row before the extension gives up
PROGRESS_EVERY = 25
NO_PROGRESS_TIMEOUT = 300        # seconds without a saved page (heartbeats do not count) = stalled
MAX_RESTARTS = 2                 # automatic relaunches after a stall
ROBOTS_DISALLOW = ("/invite", "/level", "/giftcard", "/rssbook", "/ranking/fans", "/alsolike/list", "/?af_ad")
DELAY_MS = (2000, 3200)          # polite pause between requests (random in this range)
MAX_BOOKS = 300                  # book pages per run (tier A daily first, then tier B weekly)
HELLO_TIMEOUT = 120              # seconds to wait for the extension to check in
IDLE_TIMEOUT = 180               # seconds without any message from the extension
TOTAL_TIMEOUT = 75 * 60


def board_name(t, w, m):
    return f"{t}/{w}/{m}"


def board_key(board, page):
    return board.replace("/", "__").replace("@", "--") + f"__p{page}"


def board_from_key(key):
    m = re.match(r"^(.*)__p(\d+)$", key)
    if not m:
        return None, None
    return re.sub(r"--(\w+)$", r"@\1", m.group(1).replace("__", "/")), int(m.group(2))


def log(fh, msg):
    line = f"{dt.datetime.now():%H:%M:%S} {msg}"
    print(line, flush=True)
    if fh:
        fh.write(line + "\n")
        fh.flush()


# ---------------------------------------------------------------- robots
def robots_ok(url):
    path = url[len(BASE):]
    if "/ask/" in path or path.startswith("/search"):      # robots: Disallow /*/ask/ and the search keyword rule
        return False
    return not any(path.startswith(p) for p in ROBOTS_DISALLOW)


class Gate:
    """robots.txt rules for one host (wildcards, Allow and Crawl-delay supported). webnovel also keeps the built-in
    list; every other host is refused until its robots.txt has been read through the extension."""

    def __init__(self, host):
        self.host, self.rules, self.delay, self.loaded = host, [], None, False

    def load(self, text):
        group, mine = None, []
        for line in text.splitlines():
            line = line.split("#")[0].strip()
            if ":" not in line:
                continue
            k, v = (x.strip() for x in line.split(":", 1))
            k = k.lower()
            if k == "user-agent":
                if group is None or group[1]:
                    group = ([], [])
                    mine.append(group)
                group[0].append(v.lower())
            elif group is not None:
                group[1].append((k, v))
        star = [g for g in mine if "*" in g[0]]
        for k, v in (star[0][1] if star else []):
            if k in ("allow", "disallow") and v:
                self.rules.append((k, v))
            elif k == "crawl-delay":
                try:
                    self.delay = float(v)
                except ValueError:
                    pass
        self.loaded = True

    @staticmethod
    def _match(pat, path):
        rx = re.escape(pat).replace(r"\*", ".*")
        if rx.endswith(r"\$"):
            rx = rx[:-2] + "$"
        return re.match(rx, path) is not None

    def ok(self, url):
        path = url.split(self.host, 1)[-1] or "/"
        if self.host == WN_HOST and not robots_ok(url):
            return False
        if self.host == "www.royalroad.com" and "/chapter/" in path:
            return False                    # Royal Road disallows chapter text for AI agents: list / overview pages only
        if not self.loaded:
            return self.host == WN_HOST
        best = max(((len(v), k == "allow") for k, v in self.rules if self._match(v, path)), default=None)
        return best is None or best[1]


def check_robots_live():
    """Confirm the built-in disallow list against the live robots.txt."""
    try:
        req = urllib.request.Request(BASE + "/robots.txt", headers={"User-Agent": "Mozilla/5.0"})
        text = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", "replace")
    except Exception as e:
        return f"robots.txt not fetched ({e}); using built-in list"
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(text.splitlines())
    bad = [f"/ranking/{t}/{w}/{m}" for t, w, m, _ in BOARDS
           if not rp.can_fetch("*", f"{BASE}/ranking/{t}/{w}/{m}")]
    return "robots.txt OK" if not bad else f"robots.txt disallows: {bad}"


# ---------------------------------------------------------------- receiver
class Run:
    def __init__(self, outdir, jobs, prev_ids, fh, phases=None, rawdir=None):
        self.phases = list(phases) if phases is not None else [("pages", lambda: jobs)]
        self.fetch_errors = []
        self.outdir = outdir
        self.raw = rawdir or outdir / "raw"
        self.raw.mkdir(parents=True, exist_ok=True)
        self.meta = {}                 # key -> {status, final}  (final = URL after redirects, if any)
        self.token = secrets.token_hex(8)
        self.jobs = jobs
        self.prev_ids = prev_ids
        self.fh = fh
        self.hello = False
        self.done = False
        self.blocked = None
        self.error = None
        self.last = time.time()
        self.last_page = time.time()
        self.saved = {}
        self.current = []              # pages of the phase being served (re-queued after a stall)
        self.skipped = set()           # keys the extension reported as failed
        self.host = WN_HOST
        self.save_home = True
        self.delay = HOST_DELAY[WN_HOST]
        self.lock = threading.Lock()

    def save(self, key, status, body, final="", ctype=""):
        if not re.fullmatch(r"[A-Za-z0-9_.\-]+", key):
            raise ValueError("bad key")
        with gzip.open(self.raw / f"{key}.html.gz", "wb") as f:
            f.write(body)
        with self.lock:
            self.saved[key] = status
            self.meta[key] = {"status": status, "final": final, "content_type": ctype}
            self.last = self.last_page = time.time()


def make_handler(run):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _ok(self, obj, code=200):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _auth(self):
            q = parse_qs(urlparse(self.path).query)
            if q.get("t", [""])[0] != run.token:
                self._ok({"error": "forbidden"}, 403)
                return None
            return q

        def do_GET(self):
            q = self._auth()
            if q is None:
                return
            p = urlparse(self.path).path
            run.last = time.time()
            if p == "/job":
                self._ok({"pages": [], "delay_min_ms": run.delay[0], "delay_max_ms": run.delay[1],
                          "home_wait_ms": 6000, "save_home": run.save_home, "hosts": list(HOSTS),
                          "challenge": {**CHALLENGE, "real_title_re": HOSTS.get(run.host, "webnovel")},
                          "fetch_timeout_ms": FETCH_TIMEOUT_MS, "heartbeat_ms": HEARTBEAT_MS,
                          "max_errors": MAX_ERRORS, "progress_every": PROGRESS_EVERY})
            elif p == "/next":
                if not run.phases:
                    self._ok({"end": True})
                else:
                    name, fn = run.phases.pop(0)
                    try:
                        pages = fn()
                    except Exception as e:  # a planner bug must not stall the run
                        log(run.fh, f"phase {name} failed: {e!r}")
                        pages = []
                    run.current = pages
                    run.last_page = time.time()
                    log(run.fh, f"phase {name}: {len(pages)} pages queued")
                    self._ok({"phase": name, "pages": pages,
                              **({"delay_min_ms": run.delay[0], "delay_max_ms": run.delay[1]} if name != "robots" else {})})
            else:
                self._ok({"error": "unknown"}, 404)

        def do_POST(self):
            q = self._auth()
            if q is None:
                return
            p = urlparse(self.path).path
            n = int(self.headers.get("Content-Length", 0))
            if n > 30_000_000:
                self._ok({"error": "too big"}, 413)
                return
            body = self.rfile.read(n)
            if p == "/page":
                try:
                    if q.get("enc", [""])[0] == "b64":
                        body = base64.b64decode(body)          # raw bytes exactly as the site sent them
                    run.save(q["key"][0], q.get("status", ["200"])[0], body, q.get("final", [""])[0],
                             q.get("ct", [""])[0])
                    self._ok({"ok": True})
                except Exception as e:
                    self._ok({"error": str(e)}, 400)
            elif p == "/event":
                ev = json.loads(body or b"{}")
                t, msg = ev.get("type"), ev.get("msg", "")
                run.last = time.time()
                if t != "heartbeat":
                    log(run.fh, f"[extension] {t}: {msg}")
                if t == "hello":
                    run.hello = True
                elif t == "done":
                    run.done = True
                elif t == "challenge":
                    run.blocked = msg
                elif t == "fetcherror":
                    run.fetch_errors.append(msg)
                    if ev.get("key"):
                        run.skipped.add(ev["key"])
                elif t == "error":
                    run.error = msg
                self._ok({"ok": True})
            else:
                self._ok({"error": "unknown"}, 404)

    return H


def collect(cfg, run, fh, host=WN_HOST, total_timeout=TOTAL_TIMEOUT):
    """Serve `run` to the extension through one Chrome tab on `host`. After a stall the tab is relaunched (new token,
    the unfinished pages of the current phase re-queued) up to MAX_RESTARTS times. -> (state, note)."""
    run.host = host
    run.delay = HOST_DELAY.get(host, (3000, 5000))
    server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(run))
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    log(fh, f"receiver on 127.0.0.1:{port} for {host}")
    start, restarts, state, note = time.time(), 0, "complete", ""

    def launch():
        run.hello = False
        run.last = run.last_page = time.time()
        launch_chrome(cfg, f"https://{host}/#wnscrape={port}.{run.token}")
        return time.time()

    t0 = launch()
    try:
        while True:
            time.sleep(1)
            now = time.time()
            if run.done:
                break
            if run.blocked:
                state, note = "blocked", f"Cloudflare challenge: {run.blocked}. Stopped; nothing was bypassed."
                break
            if run.error:
                state, note = "error", f"extension error: {run.error}"
                break
            if not run.hello and now - t0 > HELLO_TIMEOUT:
                state, note = "no-extension", ("The extension never checked in. Is it loaded (version 1.2 or newer) in "
                                               "the Chrome profile that opened? See README step 1.")
                break
            why = (now - run.last > IDLE_TIMEOUT and "no message from the extension for 3 minutes") or \
                  (run.hello and now - run.last_page > NO_PROGRESS_TIMEOUT and "no page saved for 5 minutes")
            if why:
                if restarts < MAX_RESTARTS:
                    restarts += 1
                    rest = [p for p in run.current if p["key"] not in run.saved and p["key"] not in run.skipped]
                    log(fh, f"stalled ({why}); restart {restarts}/{MAX_RESTARTS}, {len(rest)} pages re-queued")
                    run.phases.insert(0, ("retry", lambda r=rest: r))
                    run.token = secrets.token_hex(8)       # the old tab, if it wakes up, is refused and closes itself
                    t0 = launch()
                    continue
                state, note = "stalled", f"{why}; gave up after {restarts} restart(s)."
                break
            if now - start > total_timeout:
                state, note = "timeout", f"Run exceeded {total_timeout // 60} minutes."
                break
    finally:
        time.sleep(1)
        server.shutdown()
        server.server_close()
    if restarts:
        note = (note + f" ({restarts} automatic restart(s) after stalls)").strip()
    return state, note


# ---------------------------------------------------------------- chrome
def find_chrome(cfg):
    cands = [cfg.get("chrome_path"),
             r"C:\Program Files\Google\Chrome\Application\chrome.exe",
             r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
             os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe")]
    for c in cands:
        if c and Path(c).exists():
            return c
    return None


def launch_chrome(cfg, url):
    chrome = find_chrome(cfg)
    if not chrome:
        raise SystemExit("Chrome not found: set chrome_path in config.json")
    args = [chrome]
    if cfg.get("profile_directory"):
        args.append(f"--profile-directory={cfg['profile_directory']}")
    args += ["--new-window", url]
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 7  # SW_SHOWMINNOACTIVE: start minimized without stealing focus
    subprocess.Popen(args, startupinfo=si, close_fds=True)


# ---------------------------------------------------------------- data helpers
def load_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (OSError, ValueError) as e:
        print(f"warning: {path} could not be read: {e}", file=sys.stderr)
        return default


def previous_ids(today):
    prev = R.find_previous(DATA, today) if DATA.exists() else None
    if not prev:
        return set()
    ents = R.load_snapshot(DATA / prev.isoformat()) or []
    return {e["book_id"] for e in ents if e.get("book_id")}


# ---------------------------------------------------------------- processing
ENTRY_COLS = ["date", "board", "board_type", "window", "metric", "filter", "page", "rank", "book_id", "title", "url", "author",
              "genre", "tags", "score_text", "score_value", "blurb"]


def _entry_row(board, page, e, day, **extra):
    return {"date": day.isoformat(), "board": board, "page": page, **{k: e.get(k, "") for k in (
        "rank", "book_id", "title", "url", "author", "genre", "tags", "blurb", "score_text", "score_value")}, **extra}


def process(day, status, fh=None):
    """Parse data/<day>/raw/* -> entries.json, metrics.json (+csv), then rebuild history outputs."""
    outdir = DATA / day.isoformat()
    raw = outdir / "raw"
    entries, metrics, errors = [], {}, []
    for f in sorted(raw.glob("*.html.gz")):
        key = f.name[:-8]
        html = gzip.open(f, "rt", encoding="utf-8", errors="replace").read()
        try:
            if key == "home":
                for e in P.parse_home(html):
                    entries.append(_entry_row("home/" + e["section"], 1, {**e, "tags": [], "author": "", "blurb": "",
                                                                          "score_text": "", "score_value": None}, day,
                                              board_type="home", window="", metric=e["section"], filter=""))
            elif key.startswith("book_"):
                m = P.parse_book(html)
                m["book_id"] = m.get("book_id") or key[5:]
                m["date"] = day.isoformat()
                m["cover"] = f"https://book-pic.webnovel.com/bookcover/{m['book_id']}"
                if not m.get("title"):
                    errors.append(f"{key}: no title parsed")
                    continue
                metrics[m["book_id"]] = m
            elif key.startswith("browse_"):
                pg = int(re.search(r"__p(\d+)$", key).group(1)) if re.search(r"__p(\d+)$", key) else 1
                for e in P.parse_browse(html):
                    e["rank"] += (pg - 1) * 20
                    entries.append(_entry_row(key_to_browse_board(key), pg, e, day, board_type="browse", window="", metric=key,
                                              filter=("orderBy" + key.split("orderBy")[-1].split("__")[0]) if "orderBy" in key else ""))
            else:
                board, page = board_from_key(key)
                if not board:
                    continue
                t, w, m_ = board.split("/")
                m_, _, filt = m_.partition("@")
                rows = P.parse_ranking(html)
                if not rows:
                    errors.append(f"{key}: parsed 0 rows")
                for e in rows:
                    entries.append(_entry_row(board, page, e, day, board_type=t, window=w, metric=m_,
                                              filter=filt or "default"))
        except Exception as ex:
            errors.append(f"{key}: {ex!r}")
    entries.sort(key=lambda e: (e["board"], e["page"], e["rank"] or 999))
    # a metrics row also carries the kind seen on the boards (novel/fanfic/comic) for books it was missing on
    kind_by_id = {e["book_id"]: e["board_type"] for e in entries if e.get("book_id") and e["board_type"] in ("novel", "fanfic", "comic")}
    for bid, m in metrics.items():
        m["kind"] = m.get("kind") or kind_by_id.get(bid, "novel")
    (outdir / "entries.json").write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")
    (outdir / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False), encoding="utf-8")
    with open(outdir / "entries.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=ENTRY_COLS, extrasaction="ignore")
        w.writeheader()
        for e in entries:
            w.writerow({**e, "tags": "|".join(e["tags"] or [])})
    counts = {}
    for e in entries:
        counts[e["board"]] = counts.get(e["board"], 0) + 1
    if errors:
        status = {**status, "note": (status.get("note", "") + " Parse problems: " + "; ".join(errors[:8])).strip()}
    status = {**status, "rows": len(entries), "books_read": len(metrics), "errors": errors, "boards": counts}
    (outdir / "status.json").write_text(json.dumps(status, indent=1), encoding="utf-8")
    log(fh, f"wrote {len(entries)} rows / {len(metrics)} book pages to {outdir}")
    own_day_reviews(day, fh)
    rebuild(day, status, fh)
    return entries


def key_to_browse_board(key):
    return "browse/" + key[len("browse_"):].rsplit("__p", 1)[0].replace("__", "/")


def rebuild(day, status, fh=None):
    """History-wide outputs: derived metrics, summary.md, dashboard.html, CSV exports."""
    days = [d for d in S.load_days(DATA) if d["date"] <= day]
    books, today = S.build_books(days)
    aggs = S.aggregates(books, days)
    outdir = DATA / day.isoformat()
    prev_day = R.find_previous(DATA, day)
    week_day = R.find_previous(DATA, day, days_back=7)
    prev = R.load_snapshot(DATA / prev_day.isoformat()) if prev_day else None
    week = R.load_snapshot(DATA / week_day.isoformat()) if week_day else None
    entries = days[-1]["entries"] if days else []
    md = R.summarize(day, entries, prev, prev_day, week, week_day, status, [])
    md += R.derived_sections(books, aggs, len(days))
    (outdir / "summary.md").write_text(md, encoding="utf-8")
    size = D.build(books, aggs, days, today, DATA.parent / "dashboard.html")
    export_csvs(books, aggs, days, DATA / "exports")
    own_exports(fh)
    log(fh, f"dashboard.html {size // 1024} KB, {len(books)} books, {len(days)} day(s) of history")


def export_csvs(books, aggs, days, outdir):
    outdir.mkdir(parents=True, exist_ok=True)

    def write(name, rows, cols):
        with open(outdir / name, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
            w.writeheader()
            for r in rows:
                w.writerow(r)

    hist_cols = ["date", "book_id", "kind", "title", "author", "author_id", "category", "channel", "source", "r18", "tags", "published",
                 "last_update", "chapters", "views", "rating", "rating_count", "review_count", "rating_writing", "rating_stability",
                 "rating_story", "rating_characters", "rating_world", "top_fans", "top_fans_votes", "gift_num", "power_rank_pos",
                 "update_frequency", "action_status", "age_group", "baseline"]
    rows = []
    for d in days:
        for bid, m in d["metrics"].items():
            rows.append({**m, "date": d["date"].isoformat(), "book_id": bid, "tags": "|".join(m.get("tags") or [])})
    write("book_daily.csv", rows, hist_cols)
    cols = ["book_id", "kind", "title", "author", "category", "tags", "published", "age_days", "chapters", "views_latest",
            "growth_vpd", "growth_basis", "views_per_day_lifetime", "views_per_chapter", "rating", "rating_count", "review_count",
            "rating_growth_per_day", "chapters_per_week", "accel", "collect_score", "collections_per_view", "charting", "charting_any", "best_rank_now",
            "best_climb_1d", "best_climb_7d", "first_seen", "first_chart_date", "days_launch_to_chart", "breakout"]
    write("books_latest.csv", [{**b, "tags": "|".join(b.get("tags") or [])} for b in books.values()], cols)
    rrows = []
    for d in days:
        for e in d["entries"]:
            if e.get("book_id"):
                rrows.append({"date": d["date"].isoformat(), "board": e["board"], "filter": e.get("filter", ""),
                              "rank": e["rank"], "book_id": e["book_id"],
                              "title": e["title"], "score_text": e.get("score_text", "")})
    write("board_ranks_daily.csv", rrows, ["date", "board", "filter", "rank", "book_id", "title", "score_text"])
    for kind, rows_ in aggs["tags"].items():
        write(f"tags_{kind}.csv", rows_, ["tag", "books", "supply_share", "views", "views_share", "charting", "chart_share",
                                          "median_growth_vpd", "growth_lift", "gap"])
        write(f"tag_pairs_{kind}.csv", aggs["pairs"].get(kind, []), ["pair", "books", "charting", "chart_rate", "lift", "median_growth_vpd"])
    write("authors.csv", [{**a, "titles": " | ".join(a["titles"])} for a in aggs["authors"]],
          ["author", "books", "charting", "views", "chapters_per_week", "titles"])


def own_last_read():
    """book_id -> date of our last real read (baseline rows do not count)."""
    out = {}
    for day, d in S.day_dirs(DATA):
        m = load_json(d / "metrics.json", {})
        for bid in m:
            out[bid] = day
    return out


def candidate_books(run, today, max_books, exclude=frozenset()):
    """Tiered plan for the book-page phase. A = ranked-rising/new (daily), B = everything else (weekly).
    `exclude` = tracked books already read in their own phase: they are left out before the cap is applied."""
    last = own_last_read()
    prev_first = {}
    try:
        days = S.load_days(DATA)
        books, _ = S.build_books([d for d in days if d["date"] <= today])
        young = {bid for bid, b in books.items() if (b.get("age_days") or 999) <= 45 and b.get("charting")}
        fresh = {bid for bid, b in books.items() if b.get("first_seen") and (today - b["first_seen"]).days <= 14}
    except Exception as e:
        log(run.fh, f"history unavailable for tiering: {e!r}")
        young, fresh = set(), set()
    a_boards = set(R.RISING_BOARDS) | {"novel/season/power_rank", "novel/season/best_sellers",
                                      "fanfic/season/power_rank", "comic/all_time/comic_new_rank"}
    tierA, tierB, url_of, rank_of = set(), set(), {}, {}
    for f in run.raw.glob("*.html.gz"):
        key = f.name[:-8]
        if key.startswith("book_"):
            continue
        html = gzip.open(f, "rt", encoding="utf-8", errors="replace").read()
        if key == "home":
            rows = [(e["section"], e) for e in P.parse_home(html)]
            for sec, e in rows:
                (tierA if sec in R.RISING_HOME or sec == "Weekly Book" else tierB).add(e["book_id"])
                url_of.setdefault(e["book_id"], e["url"])
            continue
        if key.startswith("browse_"):
            board = key_to_browse_board(key)
        else:
            board, _ = board_from_key(key)
        is_browse = board.startswith("browse/")
        for e in (P.parse_browse(html) if is_browse else P.parse_ranking(html)):
            bid = e["book_id"]
            if not bid:
                continue
            url_of.setdefault(bid, e["url"])
            if not is_browse:
                rank_of[bid] = min(rank_of.get(bid, 999), e["rank"] or 999)
            (tierA if (board in a_boards or (is_browse and "orderBy5" in board)) else tierB).add(bid)
    tierA |= {b for b in (young | fresh) if b in url_of}
    tierB -= tierA
    due_a = [b for b in tierA if last.get(b) != today]
    due_b = [b for b in tierB if last.get(b) is None or (today - last[b]).days >= 7]

    def prio(b):   # unread first; charted by rank, then newest id (ids grow with launch date)
        return (0 if b not in last else 1, rank_of.get(b, 999), -int(b))

    plan = sorted(due_a, key=prio) + sorted(due_b, key=prio)
    if exclude:
        plan = [b for b in plan if b not in exclude]
    log(run.fh, f"book tiers: A(daily)={len(tierA)} due {len(due_a)}, B(weekly)={len(tierB)} due {len(due_b)}; cap {max_books}")
    return [{"key": f"book_{b}", "url": url_of.get(b) or f"{BASE}/book/{b}", "board": "book"} for b in plan[:max_books]]


NOVEL_GENRES = ("acg-male action-male eastern-male fantasy-female fantasy-male games-male general-female history-female "
                "history-male horror-male lgbt-female realistic-male scifi-female scifi-male sports-male teen-female "
                "urban-female urban-male war-male").split()
FANFIC_GENRES = "anime-comics book-literature celebrities movies music-bands others theater tv video-games".split()
COMIC_GENRES = ("action adventure comedy cooking diabolical drama eastern fantasy harem history horror inspiring lgbt magic "
                "mystery romance school scifi slice-of-life sports transmigration urban wuxia").split()
TAGS_NOVEL, TAGS_FANFIC = 30, 12   # top tags (by frequency on today's boards) whose newest pages are read


def _page(board, path, page, **q):
    qs = "&".join(f"{k}={v}" for k, v in (list(q.items()) + ([("pageIndex", page)] if page > 1 else [])))
    return {"key": f"browse_{board.replace('/', '__')}__p{page}", "url": f"{BASE}{path}" + ("?" + qs if qs else ""), "board": board}


def discovery_pages(args, run=None):
    """Browse / tag listing pages that surface books before they chart (20 books per page).
    orderBy: 1 Popular, 2 Recommended, 3 Most collections, 4 Rating, 5 Time updated (no 'newest' sort exists)."""
    jobs = []
    for g in NOVEL_GENRES:
        for pg in (1, 2):
            jobs.append(_page(f"genre/novel-{g}/orderBy5", f"/stories/novel-{g}", pg, orderBy=5))
        jobs.append(_page(f"genre/novel-{g}/orderBy1", f"/stories/novel-{g}", 1, orderBy=1))
    for g in FANFIC_GENRES:
        for pg in (1, 2):
            jobs.append(_page(f"genre/fanfic-{g}/orderBy5", f"/stories/fanfic-{g}", pg, orderBy=5))
        jobs.append(_page(f"genre/fanfic-{g}/orderBy1", f"/stories/fanfic-{g}", 1, orderBy=1))
    for g in COMIC_GENRES:
        jobs.append(_page(f"genre/comic-{g}/orderBy5", f"/stories/comic-{g}", 1, orderBy=5))
    # newest-updated pages of the most used tags (slugs read from the tag links on today's ranking pages)
    cnt = {}
    if run is not None:
        for f in run.raw.glob("*.html.gz"):
            if f.name.startswith(("book_", "browse_", "home")):
                continue
            html = gzip.open(f, "rt", encoding="utf-8", errors="replace").read()
            for slug in set(re.findall(r'href="/tags/([a-z0-9\-]+-(?:novel|fanfic))"', html)):
                cnt[slug] = cnt.get(slug, 0) + 1
    for suffix, n in (("novel", TAGS_NOVEL), ("fanfic", TAGS_FANFIC)):
        top = sorted((s for s in cnt if s.endswith("-" + suffix)), key=lambda s: -cnt[s])[:n]
        for slug in top:
            jobs.append(_page(f"tag/{slug}/orderBy5", f"/tags/{slug}", 1, orderBy=5))
    return jobs


def import_baseline(path):
    """Day-0 numbers from the manual snapshot (books.json) -> data/<date>/baseline_metrics.json."""
    path = Path(path)
    day = dt.date.fromisoformat(path.name)
    books = json.loads((path / "books.json").read_text(encoding="utf-8"))
    out = {}
    for bid, b in books.items():
        out[bid] = {"book_id": bid, "kind": b.get("type") or "novel", "title": b.get("title"), "author": b.get("author"),
                    "category": b.get("genre"), "tags": b.get("tags") or [], "views": b.get("views_n"),
                    "chapters": b.get("chapters"), "rating": b.get("rating"), "rating_count": b.get("ratings"),
                    "published": b.get("published"), "last_update": b.get("updated"), "completed": b.get("completed"),
                    "source": b.get("source"), "blurb": b.get("blurb"), "url": b.get("url")}
    dest = DATA / day.isoformat()
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "baseline_metrics.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"imported {len(out)} books as day-0 baseline for {day}")
    return day


# ---------------------------------------------------------------- run
def cmd_run(args):
    if not take_lock("run"):
        return 4
    try:
        return _cmd_run(args)
    finally:
        drop_lock()


def _cmd_run(args):
    cfg = load_json(HERE / "config.json", {})
    today = dt.date.today()
    outdir = DATA / today.isoformat()
    outdir.mkdir(parents=True, exist_ok=True)
    raw = outdir / "raw"
    if raw.exists() and not args.resume:
        for f in raw.glob("*.html.gz"):
            f.unlink()
    fh = open(outdir / "run.log", "a", encoding="utf-8")
    log(fh, f"=== run {dt.datetime.now():%Y-%m-%d %H:%M} ({USER_AGENT_NOTE}) ===")
    log(fh, check_robots_live())

    board_jobs = []
    for t, w, m, pages, *flt in [(*b, None, None) for b in BOARDS] + [tuple(f) for f in FILTERED]:
        suffix, query = (flt + [None, None])[:2]
        pages = args.pages or pages
        for pg in range(1, pages + 1):
            board = board_name(t, w, m) + (f"@{suffix}" if suffix else "")
            q = "&".join(x for x in (query, f"pageIndex={pg}" if pg > 1 else "") if x)
            url = f"{BASE}/ranking/{t}/{w}/{m}" + (f"?{q}" if q else "")
            if robots_ok(url):
                board_jobs.append({"key": board_key(board, pg), "url": url, "board": board})
    max_books = args.max_books
    run = Run(outdir, board_jobs, previous_ids(today), fh, phases=[])
    def todo(jobs):     # --resume: skip pages already saved today
        return [j for j in jobs if not (args.resume and (raw / (j["key"] + ".html.gz")).exists())]

    tracked_jobs = [j for j in O.webnovel_jobs(O.load_tracked(ROOT)["items"]) if robots_ok(j["url"])]
    tracked_ids = frozenset(j["key"][5:] for j in tracked_jobs)
    run.phases = [("boards", lambda: todo(board_jobs)),
                  ("discovery", lambda: todo([j for j in discovery_pages(args, run) if robots_ok(j["url"])])),
                  ("books", lambda: todo([j for j in candidate_books(run, today, max_books, tracked_ids)
                                          if robots_ok(j["url"])]))]
    if tracked_jobs:   # your own novels + watchlist first, outside the book cap and the tiers
        run.phases.insert(0, ("tracked", lambda: todo(tracked_jobs)))
        log(fh, f"{len(tracked_jobs)} tracked book page(s) first (own novels + watchlist, not counted in the cap)")
    log(fh, f"{len(board_jobs)} ranking pages + discovery + up to {max_books} book pages (tiered)")
    start = time.time()
    state, note = collect(cfg, run, fh, WN_HOST)
    secs = int(time.time() - start)
    if run.fetch_errors:
        note = (note + f" {len(run.fetch_errors)} page(s) failed to fetch: " + "; ".join(run.fetch_errors[:3])).strip()
    log(fh, f"receiver closed; state={state} pages saved={len(run.saved)} fetch errors={len(run.fetch_errors)} elapsed={secs}s")
    for e in run.fetch_errors[:10]:
        log(fh, f"  fetch error: {e}")
    if state == "no-extension" or not run.saved:
        log(fh, note or "nothing was received")
        (outdir / "status.json").write_text(json.dumps({"state": state, "note": note, "pages": 0}), encoding="utf-8")
        fh.close()
        return 3
    process(today, {"state": state, "note": note, "pages_saved": len(run.saved), "run_seconds": secs}, fh)
    fh.close()
    return 0 if state == "complete" else 2


LOCK = HERE / ".run.lock"
FETCH_MAX = 200


def take_lock(what):
    """One collector at a time (politeness): refuse while another run/fetch holds a fresh lock."""
    try:
        if LOCK.exists() and time.time() - LOCK.stat().st_mtime < 90 * 60:
            print(f"another collector is running ({LOCK.read_text().strip()}); wait for it to finish, or delete {LOCK.name} if it crashed")
            return False
        LOCK.write_text(f"{what} pid {os.getpid()} {dt.datetime.now():%H:%M}")
    except OSError as e:
        print(f"{LOCK.name} could not be read or written, so another collector may be running; nothing was started: {e}")
        return False
    return True


def drop_lock():
    try:
        LOCK.unlink()
    except FileNotFoundError:
        pass
    except OSError as e:
        print(f"warning: {LOCK.name} could not be removed; the next run waits until it is 90 minutes old: {e}", file=sys.stderr)


def cmd_fetch(args):
    """Generic fetch through the extension: urls.txt -> <outdir>/pNNNN.html.gz + manifest.json.
    Hosts: webnovel.com, royalroad.com, scribblehub.com (one Chrome tab per host, robots.txt read first)."""
    cfg = load_json(HERE / "config.json", {})
    outdir = Path(args.outdir).resolve()
    if outdir == DATA or DATA in outdir.parents and outdir.name in ("raw",):
        print("refusing: pick an output folder outside data/<date>/raw")
        return 1
    outdir.mkdir(parents=True, exist_ok=True)
    wanted, seen = [], set()
    for line in Path(args.urls).read_text(encoding="utf-8").splitlines():
        u = line.strip()
        if not u or u.startswith("#"):
            continue
        if u.startswith("/"):
            u = BASE + u
        if u in seen:
            continue
        seen.add(u)
        wanted.append(u)
    manifest_path = outdir / "manifest.json"
    manifest = load_json(manifest_path, {"pages": {}})
    refused, todo = [], []
    for u in wanted:
        host = urlparse(u).netloc
        if not u.startswith("https://") or host not in HOSTS:
            refused.append((u, "host not allowed (only " + ", ".join(HOSTS) + ")"))
        elif host == WN_HOST and not robots_ok(u):
            refused.append((u, "disallowed by robots.txt"))
        elif manifest["pages"].get(u, {}).get("ok") and not args.refetch:
            continue                                   # already fetched into this folder
        else:
            todo.append(u)
    cap = min(args.max, FETCH_MAX)
    if len(todo) > cap:
        print(f"{len(todo)} URLs to fetch; fetching the first {cap} (per-call cap). Re-run the same command for the rest.")
        todo = todo[:cap]
    for u, why in refused:
        manifest["pages"][u] = {"ok": False, "file": None, "status": None, "final": None, "error": "refused: " + why}
    if not todo:
        manifest_path.write_text(json.dumps(manifest, indent=1), encoding="utf-8")
        print(f"nothing to fetch ({len(refused)} refused, rest already in manifest)")
        return 0
    if not take_lock("fetch"):
        return 4
    fh = open(outdir / "fetch.log", "a", encoding="utf-8")
    t0 = time.time()
    start_n = len(list(outdir.glob("p[0-9]*.html.gz")))
    jobs = [{"key": f"p{start_n + i + 1:04d}", "url": u, "board": "fetch"} for i, u in enumerate(todo)]
    by_host = {}
    for j in jobs:
        by_host.setdefault(urlparse(j["url"]).netloc, []).append(j)
    states, notes, restarts_total = [], [], 0
    manifest.setdefault("robots", {})
    saved, metas, errors = {}, {}, []
    try:
        for host, hjobs in by_host.items():
            gate = Gate(host)
            run = Run(outdir, hjobs, set(), fh, rawdir=outdir)
            run.save_home = False
            rkey = "robots_" + host
            blocked_by_robots = []

            def robots_phase(host=host):
                return [{"key": rkey, "url": f"https://{host}/robots.txt", "board": "robots"}]

            def pages_phase(hjobs=hjobs, gate=gate, run=run):
                f = outdir / f"{rkey}.html.gz"
                if f.exists():
                    try:
                        gate.load(gzip.open(f, "rt", encoding="utf-8", errors="replace").read())
                    except Exception as e:
                        log(fh, f"robots parse failed: {e!r}")
                if gate.delay:
                    run.delay = (max(run.delay[0], int(gate.delay * 1000)), max(run.delay[1], int(gate.delay * 1000) + 1000))
                    log(fh, f"{host}: Crawl-delay {gate.delay}s honoured")
                allowed = []
                for j in hjobs:
                    (allowed if gate.ok(j["url"]) else blocked_by_robots).append(j)
                log(fh, f"{host}: {len(allowed)} allowed, {len(blocked_by_robots)} refused by robots.txt"
                        + ("" if gate.loaded or host == WN_HOST else " (robots.txt could not be read: all refused)"))
                return allowed

            run.phases = ([("robots", robots_phase)] if host != WN_HOST else []) + [("pages", pages_phase)]
            limit = max(600, len(hjobs) * 8)
            log(fh, f"fetch {host}: {len(hjobs)} URLs")
            state, note = collect(cfg, run, fh, host, total_timeout=limit)
            states.append(state)
            if note:
                notes.append(f"{host}: {note}")
            saved.update(run.saved)
            metas.update(run.meta)
            errors += run.fetch_errors
            for j in blocked_by_robots:
                manifest["pages"][j["url"]] = {"ok": False, "file": None, "status": None, "final": None,
                                               "error": "refused: disallowed by robots.txt"}
            if (outdir / f"{rkey}.html.gz").exists():
                manifest["robots"][host] = {"file": f"{rkey}.html.gz", "crawl_delay": gate.delay, "rules": len(gate.rules)}
            if state in ("blocked", "no-extension", "error"):
                break                                    # never push on after a challenge or a broken extension
    finally:
        drop_lock()
    for j in jobs:
        k = j["key"]
        if k in saved:
            m = metas.get(k, {})
            manifest["pages"][j["url"]] = {"ok": True, "file": f"{k}.html.gz", "status": int(saved[k] or 0),
                                           "final": m.get("final") or j["url"], "content_type": m.get("content_type") or None,
                                           "fetched": dt.datetime.now().isoformat(timespec="seconds")}
        elif manifest["pages"].get(j["url"], {}).get("error", "").startswith("refused"):
            pass
        else:
            manifest["pages"][j["url"]] = {"ok": False, "file": None, "status": None, "final": None, "error": "not fetched"}
    bad = [x for x in states if x != "complete"]
    manifest["state"] = bad[0] if bad else "complete"
    manifest["note"] = "; ".join(notes)
    if errors:
        manifest["fetch_errors"] = errors[:20]
    manifest_path.write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    ok = sum(1 for j in jobs if j["key"] in saved)
    print(f"fetch {manifest['state']}: {ok}/{len(jobs)} saved to {outdir} in {int(time.time() - t0)}s; manifest.json written"
          + (f"; {manifest['note']}" if manifest["note"] else ""))
    log(fh, f"done state={manifest['state']} ok={ok}/{len(jobs)}")
    fh.close()
    return 0 if manifest["state"] == "complete" else 2


def cmd_probe(args):
    """Fetch arbitrary pages through the extension and save the raw HTML to data/_probe/ (for exploring)."""
    cfg = load_json(HERE / "config.json", {})
    outdir = DATA / "_probe"
    outdir.mkdir(parents=True, exist_ok=True)
    fh = open(outdir / "probe.log", "a", encoding="utf-8")
    jobs = [{"key": f"probe_{i}", "url": u if u.startswith("http") else BASE + u, "board": "probe"}
            for i, u in enumerate(args.urls)]
    jobs = [j for j in jobs if robots_ok(j["url"])]
    run = Run(outdir, jobs, set(), fh)
    run.save_home = False
    state, note = collect(cfg, run, fh, WN_HOST, total_timeout=600)
    log(fh, f"probe finished: state={state} saved={sorted(run.saved)} {note}")
    return 0 if state == "complete" else 2


def cmd_process(args):
    day = dt.date.fromisoformat(args.date) if args.date else dt.date.today()
    if (DATA / day.isoformat() / "track" / "raw").is_dir():
        process_tracked(day)
    st = load_json(DATA / day.isoformat() / "status.json", {"state": "reprocessed"})
    if (DATA / day.isoformat() / "raw").is_dir() or not (DATA / day.isoformat() / "track").is_dir():
        process(day, {"state": st.get("state", "reprocessed"), "note": "(reprocessed from raw)"})
    return 0


# ---------------------------------------------------------------- own novels + watchlist (track)
def own_exports(fh=None):
    """own_daily / own_ranks / own_reviews CSVs (nothing is written while no book is tracked)."""
    try:
        counts = O.export(ROOT, scraper_data=DATA)
        if counts:
            log(fh, "own exports: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    except Exception as e:          # own stats must never break the trend run
        log(fh, f"own exports failed: {e!r}")


def _book_pages(day, bid):
    """Saved pages of one book that day (run and track), oldest first."""
    d = DATA / day.isoformat()
    fs = [f for f in (d / "raw" / f"book_{bid}.html.gz", d / "track" / "raw" / f"book_{bid}.html.gz") if f.exists()]
    return sorted(fs, key=lambda f: f.stat().st_mtime)


def own_day_reviews(day, fh=None):
    """Reviews shown on the pages of your OWN webnovel books (never watchlist books) -> own_reviews.json."""
    own = [it["book_id"] for it in O.load_tracked(ROOT)["items"] if it["own"] and it["platform"] == "webnovel"]
    if not own:
        return 0
    out = {}
    for bid in own:
        revs = {}
        for f in _book_pages(day, bid):          # a newer page wins for a review seen on both
            try:
                html = gzip.open(f, "rt", encoding="utf-8", errors="replace").read()
                for r in O.wn_reviews(P._embedded_full(html)):
                    revs[r["id"]] = r
            except Exception as e:
                log(fh, f"reviews of {bid}: {e!r}")
        if revs:
            out[bid] = list(revs.values())
    if out:
        (DATA / day.isoformat() / "own_reviews.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    return sum(len(v) for v in out.values())


def process_tracked(day, fh=None):
    """data/<day>/track/raw/book_*.html.gz -> own_metrics.json (+ own reviews, own exports). The day's trend files
    (entries, metrics, summary, dashboard) are not touched."""
    tdir = DATA / day.isoformat() / "track"
    out = {}
    for f in sorted((tdir / "raw").glob("book_*.html.gz")):
        bid = f.name[5:-8]
        try:
            m = P.parse_book(gzip.open(f, "rt", encoding="utf-8", errors="replace").read())
        except Exception as e:
            log(fh, f"{f.name}: {e!r}")
            continue
        if not m.get("title"):
            log(fh, f"{f.name}: no title parsed")
            continue
        m["book_id"] = m.get("book_id") or bid
        m["date"] = day.isoformat()
        m["read_at"] = O.mtime_iso(f)
        out[m["book_id"]] = m
    if out:
        (DATA / day.isoformat() / "own_metrics.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    n = own_day_reviews(day, fh)
    own_exports(fh)
    log(fh, f"tracked: {len(out)} book page(s) parsed, {n} own review(s)")
    return out


def _platforms_python():
    """research/platforms runs on the global Python (it needs `requests`, which this venv may not have)."""
    import shutil
    return shutil.which("python") or shutil.which("py")


def cmd_track(args):
    """Read only the tracked books (own novels + watchlist). webnovel.com through the extension here, Royal Road
    fiction pages through research/platforms (`collect.py track`). --dry-run prints the URLs and opens nothing."""
    tracked = O.load_tracked(ROOT)
    for p in tracked["problems"]:
        print(f"skipped {p['source']} link {p['index'] + 1}: {p['reason']}")
    items = tracked["items"]
    wn_jobs, refused = [], []
    for j in O.webnovel_jobs(items):
        (wn_jobs if robots_ok(j["url"]) else refused).append(j)
    rr = O.royalroad_items(items)
    want_wn = args.platform in ("all", "webnovel")
    want_rr = args.platform in ("all", "royalroad")
    label = {(it["platform"], it["book_id"]): (f"own: {it['slug']}" if it["own"] else "watchlist") for it in items}
    if args.dry_run:
        for j in refused:
            print(f"refused (robots.txt) {j['url']}")
        if want_wn:
            for j in wn_jobs:
                print(f"webnovel   {j['url']}   ({label[('webnovel', j['key'][5:])]})")
        if want_rr:
            for it in rr:
                print(f"royalroad  {O.royalroad_url(it['book_id'])}   ({label[('royalroad', it['book_id'])]})")
        n = (len(wn_jobs) if want_wn else 0) + (len(rr) if want_rr else 0)
        print(f"dry run: {n} page(s) would be read; nothing was opened")
        return 0
    if not (want_wn and wn_jobs) and not (want_rr and rr):
        print("no tracked books (add links in books/<slug>/app/publish.json or appdata/watchlist.json)")
        return 0
    code = 0
    today = dt.date.today()
    if want_wn and wn_jobs:
        if not take_lock("track"):
            return 4
        tdir = DATA / today.isoformat() / "track"
        tdir.mkdir(parents=True, exist_ok=True)
        fh = open(tdir / "track.log", "a", encoding="utf-8")
        try:
            log(fh, f"=== track {dt.datetime.now():%Y-%m-%d %H:%M}: {len(wn_jobs)} webnovel page(s) ===")
            cfg = load_json(HERE / "config.json", {})
            run = Run(tdir, wn_jobs, set(), fh, phases=[("tracked", lambda: wn_jobs)], rawdir=tdir / "raw")
            run.save_home = False
            state, note = collect(cfg, run, fh, WN_HOST, total_timeout=max(600, len(wn_jobs) * 30))
        finally:
            drop_lock()
        if run.fetch_errors:
            note = (note + f" {len(run.fetch_errors)} page(s) failed: " + "; ".join(run.fetch_errors[:3])).strip()
        st = {"state": state, "note": note, "pages_saved": len(run.saved), "pages": len(wn_jobs),
              "finished": dt.datetime.now().isoformat(timespec="seconds")}
        (tdir / "status.json").write_text(json.dumps(st, indent=1), encoding="utf-8")
        log(fh, f"track webnovel: state={state} saved={len(run.saved)}/{len(wn_jobs)} {note}")
        if run.saved:
            process_tracked(today, fh)
        fh.close()
        code = 3 if state == "no-extension" or not run.saved else (0 if state == "complete" else 2)
        if state in ("blocked", "no-extension", "error"):
            print("webnovel stopped; Royal Road not attempted this time")
            return code
    if want_rr and rr:
        py = _platforms_python()
        coll = ROOT / "research" / "platforms" / "collect.py"
        if not py or not coll.exists():
            print("Royal Road: research/platforms/collect.py or a global python was not found")
            return code or 2
        p = subprocess.run([py, "-I", str(coll), "track"], cwd=str(coll.parent))
        code = code or (0 if p.returncode == 0 else 2)
    return code


def cmd_check(args):
    cfg = load_json(HERE / "config.json", {})
    print("chrome:", find_chrome(cfg) or "NOT FOUND (set chrome_path in config.json)")
    print(check_robots_live())
    n = sum(a[3] if not args.pages else args.pages for a in BOARDS)
    print(f"{len(BOARDS)} boards, {n} ranking pages per run, delay {DELAY_MS[0]}-{DELAY_MS[1]} ms, "
          f"up to {MAX_BOOKS} book pages (tiered)")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="open Chrome, collect everything, write today's snapshot")
    r.add_argument("--pages", type=int, default=0, help="override pages per board (default 3 novel / 2 fanfic / 1 comic)")
    r.add_argument("--resume", action="store_true", help="keep today's saved pages and fetch only what is missing")
    r.add_argument("--max-books", type=int, default=MAX_BOOKS, help="cap on book pages read this run")
    ib = sub.add_parser("import-baseline", help="import the manual snapshot folder as day-0 numbers")
    ib.add_argument("path", nargs="?", default=str(HERE.parent / "snapshots" / "2026-12-15"))
    sub.add_parser("dashboard", help="rebuild dashboard.html / exports / summary from saved data (no network)")
    fe = sub.add_parser("fetch", help="fetch the URLs in a text file through the extension; save HTML + manifest.json")
    fe.add_argument("urls", help="text file, one URL (or /path) per line")
    fe.add_argument("outdir")
    fe.add_argument("--max", type=int, default=FETCH_MAX, help=f"URLs per call (hard cap {FETCH_MAX})")
    fe.add_argument("--refetch", action="store_true", help="fetch URLs again even if the manifest already has them")
    pr = sub.add_parser("probe", help="fetch given URLs via the extension and save raw HTML to data/_probe")
    pr.add_argument("urls", nargs="+")
    p = sub.add_parser("process", help="re-parse a day's saved raw HTML (after a parser fix)")
    p.add_argument("date", nargs="?")
    c = sub.add_parser("check", help="show config and robots status, start nothing")
    c.add_argument("--pages", type=int, default=0)
    tk = sub.add_parser("track", help="read only your tracked books (own novels + watchlist) and update the own_* exports")
    tk.add_argument("--dry-run", action="store_true", help="print the URLs that would be read; open nothing")
    tk.add_argument("--platform", choices=("all", "webnovel", "royalroad"), default="all")
    args = ap.parse_args()
    sys.exit({"run": cmd_run, "process": cmd_process, "check": cmd_check, "probe": cmd_probe, "fetch": cmd_fetch,
              "track": cmd_track,
                 "import-baseline": lambda a: (import_baseline(a.path), 0)[1],
                 "dashboard": lambda a: (rebuild(S.day_dirs(DATA)[-1][0], load_json(S.day_dirs(DATA)[-1][1] / "status.json", {"state": "rebuilt"}), None), 0)[1]}[args.cmd](args))


if __name__ == "__main__":
    main()
