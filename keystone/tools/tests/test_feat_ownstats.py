"""Package S: own-novel stats in the research scraper (scraper/wn_own.py, scraper.py track, research/platforms
owntrack) and the app loader (novelkit/ownstats.py). Never scrapes, never opens Chrome: made-up fixtures, saved raw
pages, fake fetch commands and --dry-run only. Every write goes to a temp folder.

The scraper-side checks need bs4, which only scraper/.venv has; under another Python they run once through that
venv in a subprocess (ScraperSideViaVenv)."""
from __future__ import annotations

import contextlib
import gzip
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
SCRAPER = PROJECT / "scraper"
PLATFORMS = PROJECT / "research" / "platforms"
BACKUP_SCRAPER = PROJECT / "backups" / "app-2026-12-17-before-features" / "scraper" / "scraper.py"
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import ownstats  # noqa: E402


def load(name, path, extra_path=None):
    if extra_path and str(extra_path) not in sys.path:
        sys.path.insert(0, str(extra_path))
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


O = load("_t_wn_own", SCRAPER / "wn_own.py")
WN1, WN2, WN3 = "11111111111111111", "22222222222222222", "33333333333333333"
WN_URL = "https://www.webnovel.com/book/my-novel_" + WN1


def wjson(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def make_project(tmp, own_links=None, watch=None):
    root = Path(tmp)
    (root / "books" / "mybook").mkdir(parents=True, exist_ok=True)
    if own_links is not None:
        wjson(root / "books" / "mybook" / "app" / "publish.json", {"links": own_links})
    if watch is not None:
        wjson(root / "appdata" / "watchlist.json", {"items": watch})
    return root


def entry(board, rank, bid, title="T", filt="default"):
    return {"board": board, "filter": filt, "rank": rank, "book_id": bid, "title": title, "score_text": ""}


def fill_market(root):
    """Two webnovel days, one Royal Road day, own + watch + market books."""
    sd = root / "scraper" / "data"
    m1 = {WN1: {"title": "My Novel", "views": 100, "chapters": 5, "rating": 4.5, "rating_count": 2, "published": "2026-12-01"},
          WN2: {"title": "Rival", "views": 900, "chapters": 50, "published": "2026-11-01"},
          WN3: {"title": "Peer", "views": 300, "chapters": 9, "published": "2026-11-25"}}
    wjson(sd / "2026-12-15" / "metrics.json", m1)
    wjson(sd / "2026-12-15" / "entries.json", [entry("novel/season/power_rank", 7, WN1, "My Novel"),
                                               entry("novel/season/best_sellers", 3, WN2, "Rival"),
                                               entry("novel/season/power_rank", 1, WN3)])
    wjson(sd / "2026-12-16" / "metrics.json", {WN1: {"title": "My Novel", "views": 150, "chapters": 6}})
    wjson(sd / "2026-12-16" / "own_metrics.json", {WN1: {"title": "My Novel", "views": 175, "chapters": 7,
                                                         "read_at": "2999-01-01T00:00:00"}})
    wjson(sd / "2026-12-16" / "own_reviews.json", {WN1: [{"id": "r1", "date": "2026-12-14", "rating": 5.0,
                                                          "text": "<b>great</b>", "author_name": "Fan"}],
                                                   WN2: [{"id": "x", "text": "rival review must not appear"}]})
    # day 2: WN1 climbs on power_rank, leaves nothing; WN2's board (best_sellers) is read and WN2 is gone -> left
    wjson(sd / "2026-12-16" / "entries.json", [entry("novel/season/power_rank", 4, WN1, "My Novel"),
                                               entry("novel/season/best_sellers", 1, WN3)])
    wjson(sd / "2026-12-17" / "entries.json", [entry("novel/season/power_rank", 9, WN3)])  # partial: no best_sellers read
    (sd / "exports").mkdir(parents=True, exist_ok=True)     # the market history the scraper exports
    (sd / "exports" / "book_daily.csv").write_text(
        "\ufeffdate,book_id,title,published,chapters,views,rating,rating_count\n"
        + "".join(f"2026-12-15,{b},{m['title']},{m['published']},{m['chapters']},{m['views']},,\n" for b, m in m1.items()),
        encoding="utf-8")
    pd = root / "research" / "platforms" / "data"
    wjson(pd / "2026-12-16" / "own_royalroad.json",
          {"555": {"title": "My RR", "followers": 40, "views": 1000, "chapters": 8, "first_chapter": "2026-12-01",
                   "scores": {"overall": 4.4, "style": 4.5}, "rating": 4.4, "ratings_count": 3, "read_at": "t",
                   "reviews": [{"id": "9", "date": "2026-12-15", "rating": 4.0, "title": "ok", "text": "fine",
                                "author_name": "Reader", "scores": {"style": 4.0}}]}})
    wjson(pd / "2026-12-16" / "royalroad.json",
          [{"site_id": "555", "list": "all-rising-stars", "rank": 12, "title": "My RR"},
           {"site_id": "777", "list": "all-rising-stars", "rank": 2, "title": "RR Peer", "launch_date": "2026-11-28",
            "followers": 500, "views": 9000, "chapters": 20}])


OWN = [{"platform": "webnovel", "url": WN_URL, "book_id": WN1, "published": "2026-12-01"},
       {"platform": "Royal Road", "url": "https://royalroad.com/fiction/555/my-rr", "published": "2026-12-01"}]
WATCH = [{"platform": "webnovel", "url": f"https://www.webnovel.com/book/{WN2}", "title": "Rival"},
         {"platform": "webnovel", "url": WN_URL, "title": "dup of own"}]


class Links(unittest.TestCase):
    def ok(self, link):
        it, why = O.check_link(link)
        self.assertIsNotNone(it, why)
        return it

    def bad(self, link):
        it, why = O.check_link(link)
        self.assertIsNone(it, f"should be refused: {link}")
        return why

    def test_valid_and_normalised(self):
        it = self.ok({"platform": "WebNovel", "url": WN_URL + "?x=1#y"})
        self.assertEqual((it["platform"], it["book_id"], it["url"]), ("webnovel", WN1, WN_URL))
        self.assertEqual(self.ok({"url": "https://webnovel.com/book/" + WN1})["url"], "https://www.webnovel.com/book/" + WN1)
        it = self.ok({"platform": "rr", "url": "https://www.royalroad.com/fiction/555/some-title"})
        self.assertEqual((it["platform"], it["book_id"], it["url"]), ("royalroad", "555", "https://www.royalroad.com/fiction/555"))

    def test_refused(self):
        for link in ({"platform": "webnovel", "url": "http://www.webnovel.com/book/" + WN1},
                     {"platform": "webnovel", "url": "https://evil.com/book/" + WN1},
                     {"platform": "webnovel", "url": "https://www.webnovel.com.evil.com/book/" + WN1},
                     {"platform": "webnovel", "url": "https://m.webnovel.com/book/" + WN1},
                     {"platform": "webnovel", "url": "https://user@www.webnovel.com/book/" + WN1},
                     {"platform": "webnovel", "url": "https://www.webnovel.com:8443/book/" + WN1},
                     {"platform": "webnovel", "url": "https://www.webnovel.com/ranking/novel/season/power_rank"},
                     {"platform": "webnovel", "url": WN_URL, "book_id": WN2},
                     {"platform": "royalroad", "url": "https://www.royalroad.com/fiction/555/x/chapter/1/y"},
                     {"platform": "royalroad", "url": "https://www.royalroad.com/profile/5"},
                     {"platform": "wattpad", "url": "https://www.wattpad.com/story/1"},
                     {"platform": "royalroad", "url": WN_URL},
                     "not a dict", {"platform": "webnovel"}):
            self.bad(link)
        self.assertIn("chapter", self.bad({"url": "https://www.royalroad.com/fiction/5/chapter/1"}))

    def test_load_tracked_missing_broken_and_dedupe(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(O.load_tracked(tmp), {"items": [], "problems": []})
            root = make_project(tmp)
            (root / "appdata").mkdir()
            (root / "appdata" / "watchlist.json").write_text("{broken", encoding="utf-8")
            (root / "books" / "mybook" / "app").mkdir()
            (root / "books" / "mybook" / "app" / "publish.json").write_text("[]", encoding="utf-8")
            self.assertEqual(O.load_tracked(root)["items"], [])
            make_project(tmp, OWN + [{"platform": "webnovel", "url": "https://x.com/book/1"}], WATCH)
            t = O.load_tracked(root)
            keys = [(i["platform"], i["book_id"], i["own"]) for i in t["items"]]
            self.assertEqual(keys, [("webnovel", WN1, True), ("royalroad", "555", True), ("webnovel", WN2, False)])
            self.assertEqual(t["items"][0]["slug"], "mybook")
            self.assertEqual(len(t["problems"]), 1)
            self.assertEqual(O.webnovel_jobs(t["items"])[0], {"key": "book_" + WN1, "url": WN_URL, "board": "book"})

    def test_wn_reviews_ignore_visitor_block(self):
        full = {"user": {"email": "me@example.com", "nickName": "me"},
                "bookReviewInfos": [{"reviewId": "77", "content": "Nice", "userName": "Bob", "totalScore": "4",
                                     "createTime": "1747589982000", "likeAmount": 3, "replyAmount": 1, "leakFlag": "1"},
                                    {"reviewId": "", "content": "no id"}, "junk"]}
        rv = O.wn_reviews(full)
        self.assertEqual(rv, [{"id": "77", "date": "2025-05-18", "rating": 4.0, "text": "Nice", "author_name": "Bob",
                               "likes": 3, "replies": 1, "spoiler": 1}])
        self.assertNotIn("example.com", json.dumps(rv))


class Exports(unittest.TestCase):
    def test_nothing_written_without_tracked_books(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_project(tmp)
            fill_market(root)
            self.assertEqual(O.export(root), {})
            self.assertEqual(sorted(p.name for p in (root / "scraper" / "data" / "exports").iterdir()), ["book_daily.csv"])

    def test_daily_ranks_reviews(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = make_project(tmp, OWN, WATCH)
            fill_market(root)
            counts = O.export(root)
            self.assertEqual(set(counts), {"own_daily.csv", "own_ranks.csv", "own_reviews.csv"})
            x = O.build_exports(root)
            d = {(r["date"], r["platform"], r["book_id"]): r for r in x["daily"]}
            self.assertEqual(d[("2026-12-15", "webnovel", WN1)]["views"], 100)
            self.assertEqual(d[("2026-12-16", "webnovel", WN1)]["views"], 175)       # the later track reading wins
            self.assertEqual(d[("2026-12-16", "webnovel", WN1)]["source"], "track")
            self.assertEqual(d[("2026-12-15", "webnovel", WN2)]["watch"], "1")
            self.assertNotIn(("2026-12-15", "webnovel", WN3), d)                      # market books are not "own"
            rr = d[("2026-12-16", "royalroad", "555")]
            self.assertEqual((rr["followers"], rr["score_style"], rr["published"], rr["slug"]), (40, 4.5, "2026-12-01", "mybook"))
            ev = [(r["date"], r["book_id"], r["board"], r["rank"], r["best_rank"], r["event"]) for r in x["ranks"]]
            self.assertIn(("2026-12-15", WN1, "novel/season/power_rank", 7, 7, "entered"), ev)
            self.assertIn(("2026-12-16", WN1, "novel/season/power_rank", 4, 4, ""), ev)
            self.assertIn(("2026-12-16", WN2, "novel/season/best_sellers", None, 3, "left"), ev)
            self.assertIn(("2026-12-17", WN1, "novel/season/power_rank", None, 4, "left"), ev)
            self.assertIn(("2026-12-16", "555", "all-rising-stars", 12, 12, "entered"), ev)
            self.assertEqual(len([e for e in ev if e[1] == WN2]), 2)                   # no false "left" on 12-17
            ids = {(r["platform"], r["review_id"]) for r in x["reviews"]}
            self.assertEqual(ids, {("webnovel", "r1"), ("royalroad", "9")})            # rival reviews never kept
            text = (root / "scraper" / "data" / "exports" / "own_reviews.csv").read_text(encoding="utf-8-sig")
            self.assertIn("<b>great</b>", text)                                         # stored as shown; app escapes


class OwnStats(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.root = make_project(self.tmp, OWN, WATCH)
        fill_market(self.root)
        O.export(self.root)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_series_accepts_slug_path_and_book(self):
        a = ownstats.series("mybook", root=self.root)
        b = ownstats.series(str(self.root / "books" / "mybook"), root=self.root)
        c = ownstats.series(type("B", (), {"path": self.root / "books" / "mybook"})(), root=self.root)
        self.assertEqual(a["rows"], b["rows"])
        self.assertEqual(a["rows"], c["rows"])
        self.assertIsNone(a["empty"])
        self.assertEqual([r["date"] for r in a["rows"] if r["platform"] == "webnovel"], ["2026-12-15", "2026-12-16"])
        self.assertEqual(a["latest"]["webnovel"]["views"], 175)
        self.assertIn("followers", a["fields"]["royalroad"])
        self.assertNotIn("followers", a["fields"]["webnovel"])          # webnovel book pages don't show it

    def test_empty_reasons(self):
        (self.root / "books" / "other").mkdir()
        for fn in (ownstats.series, ownstats.ranks, ownstats.reviews, ownstats.cohort):
            self.assertEqual(fn("other", root=self.root)["empty"], ownstats.NO_LINKS)
        bad = self.root / "books" / "badlinks"
        wjson(bad / "app" / "publish.json", {"links": [{"platform": "webnovel", "url": "https://evil.com/book/1"}]})
        self.assertIn("could not be used", ownstats.series("badlinks", root=self.root)["empty"])
        fresh = make_project(Path(self.tmp) / "fresh", OWN)
        self.assertEqual(ownstats.series("mybook", root=fresh)["empty"], ownstats.NO_DATA)
        self.assertEqual(ownstats.last_run(root=fresh)["empty"], "No collector has run yet.")
        self.assertIsNotNone(ownstats.watchlist(root=fresh)["empty"])

    def test_ranks_reviews(self):
        r = ownstats.ranks("mybook", root=self.root)
        pr = next(b for b in r["boards"] if b["board"] == "novel/season/power_rank")
        self.assertEqual((pr["best_rank"], pr["best_date"], pr["current_rank"], pr["left"], pr["days_on"]),
                         (4, "2026-12-16", None, ["2026-12-17"], 2))
        rv = ownstats.reviews("mybook", root=self.root)
        self.assertEqual(rv["count"], 2)
        self.assertEqual(rv["reviews"][0]["review_id"], "9")              # newest first
        self.assertEqual(rv["by_platform"], {"royalroad": 1, "webnovel": 1})

    def test_cohort_same_age_only(self):
        c = ownstats.cohort("mybook", root=self.root)
        wn = next(g for g in c["groups"] if g["platform"] == "webnovel")
        self.assertEqual((wn["launch"], wn["age_days"]), ("2026-12-01", 15))
        # WN3 launched 2026-11-25 (6 days earlier), read 2026-12-15 at age 20: within 7 days of 15 -> a peer.
        # WN2 launched 2026-11-01: 30 days earlier, but its only reading is at age 44 -> counted, not guessed.
        self.assertEqual([p["book_id"] for p in wn["peers"]], [WN3])
        self.assertEqual(wn["peers"][0]["age_days"], 20)
        self.assertEqual(wn["no_reading_at_age"], 1)
        self.assertEqual(wn["median"]["views"], 300)
        rr = next(g for g in c["groups"] if g["platform"] == "royalroad")
        self.assertEqual([p["book_id"] for p in rr["peers"]], ["777"])     # launched 11-28, read at age 18 vs 15
        self.assertLessEqual(abs(rr["peers"][0]["age_days"] - rr["age_days"]), ownstats.SAME_AGE_DAYS)

    def test_watchlist_and_last_run(self):
        w = ownstats.watchlist(root=self.root)
        self.assertEqual([(i["book_id"], i["best_rank"], i["on_boards"]) for i in w["items"]], [(WN2, 3, 0)])
        wjson(self.root / "scraper" / "data" / "2026-12-16" / "status.json", {"state": "complete", "books_read": 5})
        wjson(self.root / "scraper" / "data" / "2026-12-17" / "track" / "status.json", {"state": "complete", "pages": 1, "pages_saved": 1})
        lr = ownstats.last_run(root=self.root)
        self.assertEqual((lr["webnovel"]["date"], lr["webnovel_track"]["date"], lr["running"]), ("2026-12-16", "2026-12-17", False))

    def test_speed_one_year(self):
        root = make_project(Path(self.tmp) / "big", OWN, WATCH)
        sd = root / "scraper" / "data"
        import datetime as dt
        d0 = dt.date(2026, 1, 1)
        for i in range(365):
            day = (d0 + dt.timedelta(days=i)).isoformat()
            wjson(sd / day / "metrics.json", {WN1: {"title": "My", "views": 100 + i, "published": "2026-01-01"}})
            wjson(sd / day / "entries.json", [entry("novel/season/power_rank", 1 + i % 50, WN1)]
                  + [entry("novel/season/power_rank", 60 + k, str(10 ** 16 + k)) for k in range(40)])
        O.export(root)
        t = time.perf_counter()
        for fn in (ownstats.series, ownstats.ranks, ownstats.reviews, ownstats.cohort):
            fn("mybook", root=root)
        ownstats.watchlist(root=root)
        ownstats.last_run(root=root)
        self.assertLess(time.perf_counter() - t, 1.0)
        self.assertEqual(len(ownstats.series("mybook", root=root)["rows"]), 365)


# ---------------------------------------------------------------- Royal Road tracker (research/platforms)
RR_REVIEW = """<div class="portlet-body reviews-container">
<div class="review" id="review-42"><div class="review-side"><div class="scores">
<div class="overall-score-container"><div aria-label="Overall Score">Overall</div><div aria-label="4.5 stars">
<div class="star star-45"></div></div></div>
<div class="advanced-score"><div aria-label="Style Score">Style</div><div aria-label="4 stars"><div></div></div></div>
</div></div><div class="review-right-content"><div class="review-header caption margin-bottom-10">
<h4 class="bold font-blue-dark">Good &amp; fun</h4>
<h5><span class="uppercase">Reviewed at:</span> <a href="/fiction/chapter/1">Chapter 3</a></h5>
<div class="review-meta"><span class="bold"><span class="uppercase">by </span><a class="small" href="/profile/9">Some Reader</a></span>
<span class="date"><a><time unixtime="1797338243" datetime="2026-12-15T12:37:23.0000000">x</time></a></span></div></div>
<div class="review-content"><div class="review-inner"><p>Line one.</p><p>Line <i>two</i>.</p>
</div>
</div></div></div>
</div><!--END REVIEW PORTLET-->"""

FAKE_FETCH = r'''
import gzip, json, sys, re
from pathlib import Path
sys.path.insert(0, sys.argv[3] if len(sys.argv) > 3 else "")
urls = [u.strip() for u in Path(sys.argv[1]).read_text().splitlines() if u.strip()]
out = Path(sys.argv[2]); log = Path(__file__).with_suffix(".log")
log.write_text(log.read_text() + "\n".join(urls) + "\n" if log.exists() else "\n".join(urls) + "\n")
page = Path(__file__).with_name("page.html").read_text(encoding="utf-8")
man = {"pages": {}}
for i, u in enumerate(urls, 1):
    assert "/chapter/" not in u
    f = f"p{i:04d}.html.gz"
    (out / f).write_bytes(gzip.compress(page.encode("utf-8")))
    man["pages"][u] = {"ok": True, "file": f, "status": 200, "final": u, "fetched": "2026-12-17T10:00:00"}
man["state"] = "complete"
(out / "manifest.json").write_text(json.dumps(man))
'''


class RoyalRoadTracker(unittest.TestCase):
    def setUp(self):
        sys.path.insert(0, str(PLATFORMS))
        sys.path.insert(0, str(PLATFORMS / "tests"))
        try:
            from plat import owntrack, browsefetch, common, royalroad  # noqa: F401
            import synth
        except ImportError as e:     # research/platforms needs `requests`
            self.skipTest(f"research/platforms not importable: {e}")
        self.ot, self.bf, self.common, self.rr, self.synth = owntrack, browsefetch, common, royalroad, synth
        self.tmp = Path(tempfile.mkdtemp())
        self.data = self.tmp / "pdata"
        self.saved = (owntrack.DATA, browsefetch.DATA, common.DATA, owntrack.PROJECT)
        owntrack.DATA = browsefetch.DATA = common.DATA = self.data
        self.fake = self.tmp / "fake" / "fetch.py"
        self.fake.parent.mkdir()
        self.fake.write_text(FAKE_FETCH, encoding="utf-8")
        page = synth.rr_fiction("555").replace("</body>", RR_REVIEW + "</body>")
        if "</body>" not in synth.rr_fiction("555"):
            page = synth.rr_fiction("555") + RR_REVIEW
        (self.fake.parent / "page.html").write_text(page, encoding="utf-8")

    def tearDown(self):
        self.ot.DATA, self.bf.DATA, self.common.DATA, self.ot.PROJECT = self.saved
        os.environ.pop("PLAT_FETCH_CMD", None)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_no_tracked_books_does_nothing(self):
        proj = make_project(self.tmp / "p0")
        os.environ["PLAT_FETCH_CMD"] = str(self.fake)
        self.assertEqual(self.ot.collect("2026-12-17", lambda *_: None, project=proj)["state"], "none")
        self.assertFalse(self.fake.with_suffix(".log").exists())
        self.assertFalse(self.data.exists())

    def test_dry_run_opens_nothing(self):
        proj = make_project(self.tmp / "p1", OWN, [{"platform": "royalroad", "url": "https://www.royalroad.com/fiction/9"}])
        lines = []
        os.environ["PLAT_FETCH_CMD"] = str(self.fake)
        r = self.ot.collect("2026-12-17", lines.append, dry_run=True, project=proj)
        self.assertEqual((r["state"], r["pages"]), ("dry-run", 2))
        self.assertTrue(lines[0].startswith("royalroad  https://www.royalroad.com/fiction/555"))
        self.assertFalse(self.fake.with_suffix(".log").exists())
        self.assertFalse(self.data.exists())

    def test_fake_fetch_track_and_offline_reprocess(self):
        proj = make_project(self.tmp / "p2", OWN, [{"platform": "royalroad", "url": "https://www.royalroad.com/fiction/9"}])
        os.environ["PLAT_FETCH_CMD"] = str(self.fake)
        r = self.ot.collect("2026-12-17", lambda *_: None, project=proj)
        self.assertEqual((r["state"], r["read"]), ("ok", 2), r)
        fetched = self.fake.with_suffix(".log").read_text().split()
        self.assertEqual(sorted(fetched), ["https://www.royalroad.com/fiction/555", "https://www.royalroad.com/fiction/9"])
        got = json.loads((self.data / "2026-12-17" / "own_royalroad.json").read_text(encoding="utf8"))
        self.assertEqual(got["555"]["followers"], 2707)
        self.assertEqual(got["555"]["reviews"][0], {"id": "42", "date": "2026-12-15", "rating": 4.5, "scores": {"style": 4.0},
                                                    "title": "Good & fun", "chapter": "Chapter 3",
                                                    "author_name": "Some Reader", "text": "Line one.\nLine two."})
        self.assertNotIn("reviews", got["9"])                       # watchlist book: numbers only, no reviews
        cache = json.loads((self.data / "_cache" / "royalroad_details.json").read_text(encoding="utf8"))
        self.assertEqual(cache["555"]["fetched"], "2026-12-17")     # normal detail phase skips it today
        daily = (proj / "scraper" / "data" / "exports" / "own_daily.csv").read_text(encoding="utf-8-sig")
        self.assertIn("royalroad", daily)
        (self.data / "2026-12-17" / "own_royalroad.json").unlink()
        os.environ["PLAT_FETCH_CMD"] = str(self.tmp / "missing.py")
        r2 = self.ot.collect("2026-12-17", lambda *_: None, offline=True, project=proj)
        self.assertEqual(r2["read"], 2)

    def test_real_saved_page_reviews(self):
        pages = sorted((PLATFORMS / "data").glob("*/raw/royalroad/details/p*.html.gz"))
        if not pages:
            self.skipTest("no saved Royal Road pages")
        n = 0
        for p in pages[:20]:
            html = gzip.open(p).read().decode("utf-8")
            for r in self.rr.parse_reviews(html):
                n += 1
                self.assertTrue(r["id"].isdigit() and r["date"] and r["author_name"] and r["text"])
                self.assertIn(r["rating"], [x / 2 for x in range(0, 11)])
            self.assertRegex(self.rr.last_chapter_date(html) or "2000-01-01", r"^\d{4}-\d{2}-\d{2}$")
        self.assertGreater(n, 0)


# ---------------------------------------------------------------- scraper side (needs bs4 = scraper/.venv)
def has_bs4():
    return importlib.util.find_spec("bs4") is not None and importlib.util.find_spec("lxml") is not None


@unittest.skipUnless(has_bs4(), "bs4/lxml only in scraper/.venv (run by ScraperSideViaVenv)")
class ScraperSide(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.S = load("_t_scraper_new", SCRAPER / "scraper.py", SCRAPER)

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.data = self.tmp / "scraper" / "data"
        self.saved = (self.S.DATA, self.S.ROOT)
        self.S.DATA = self.data

    def tearDown(self):
        self.S.DATA, self.S.ROOT = self.saved
        shutil.rmtree(self.tmp, ignore_errors=True)

    def fixture_day(self, n_pages=12):
        """A temp history: yesterday's real entries/metrics + today's raw ranking/browse pages (copied, no network)."""
        days = sorted(d for d in (SCRAPER / "data").iterdir() if d.name[:4].isdigit() and (d / "entries.json").exists())
        src = next((d for d in reversed(days) if any((d / "raw").glob("*.html.gz"))), None)
        if src is None:
            self.skipTest("no saved scraper raw pages")
        import datetime as dt
        today = dt.date.fromisoformat(src.name)
        prev = [d for d in days if d.name < src.name]
        for d in prev[-1:]:
            dst = self.data / d.name
            dst.mkdir(parents=True)
            for f in ("entries.json", "metrics.json"):
                if (d / f).exists():
                    shutil.copy(d / f, dst / f)
        raw = self.data / src.name / "raw"
        raw.mkdir(parents=True)
        pages = [f for f in sorted((src / "raw").glob("*.html.gz")) if not f.name.startswith("book_")]
        pick = [f for f in pages if f.name.startswith("novel__")][:n_pages] + \
               [f for f in pages if f.name.startswith(("browse_", "home"))][:n_pages]
        for f in pick:
            shutil.copy(f, raw / f.name)
        return today, raw

    def test_candidate_books_unchanged_without_tracked(self):
        if not BACKUP_SCRAPER.exists():
            self.skipTest("backup of the old scraper.py is gone")
        old = load("_t_scraper_old", BACKUP_SCRAPER, SCRAPER)
        today, raw = self.fixture_day()
        old.DATA = self.data
        try:
            run_new = self.S.Run(raw.parent, [], set(), None, phases=[])
            run_old = old.Run(raw.parent, [], set(), None, phases=[])
            with contextlib.redirect_stdout(io.StringIO()):
                for cap in (300, 25):
                    a = old.candidate_books(run_old, today, cap)
                    b = self.S.candidate_books(run_new, today, cap)
                    c = self.S.candidate_books(run_new, today, cap, frozenset())
                    self.assertGreater(len(a), 10)
                    self.assertEqual(a, b)
                    self.assertEqual(a, c)
                # a tracked book is left out of the plan before the cap, so the cap still buys `cap` other books
                drop = frozenset({a[0]["key"][5:], a[3]["key"][5:]})
                d = self.S.candidate_books(run_new, today, 25, drop)
                self.assertEqual(len(d), 25)
                self.assertEqual(d, [j for j in old.candidate_books(run_old, today, 27) if j["key"][5:] not in drop])
        finally:
            old.DATA = self.data

    def run_phases(self, project):
        """_cmd_run with the network parts replaced: returns the phase names and the queued jobs."""
        self.S.ROOT = project
        seen = {}

        def fake_collect(cfg, run, fh, host=None, total_timeout=None):
            seen["names"] = [n for n, _ in run.phases]
            seen["first"] = run.phases[0][1]() if run.phases else []
            return "no-extension", "test"

        args = type("A", (), {"resume": False, "pages": 1, "max_books": 300})()
        with mock.patch.object(self.S, "collect", fake_collect), \
                mock.patch.object(self.S, "check_robots_live", lambda: "robots skipped in test"), \
                mock.patch.object(self.S, "launch_chrome", side_effect=AssertionError("no Chrome in tests")), \
                contextlib.redirect_stdout(io.StringIO()):
            code = self.S._cmd_run(args)
        self.assertEqual(code, 3)
        return seen

    def test_run_phases(self):
        seen = self.run_phases(make_project(self.tmp / "p0"))
        self.assertEqual(seen["names"], ["boards", "discovery", "books"])
        seen = self.run_phases(make_project(self.tmp / "p1", OWN, WATCH))
        self.assertEqual(seen["names"], ["tracked", "boards", "discovery", "books"])
        self.assertEqual([j["url"] for j in seen["first"]], [WN_URL, f"https://www.webnovel.com/book/{WN2}"])

    def test_track_dry_run_opens_nothing(self):
        self.S.ROOT = make_project(self.tmp / "p", OWN + [{"platform": "webnovel", "url": "https://bad.example/book/1"}], WATCH)
        out = io.StringIO()
        args = type("A", (), {"dry_run": True, "platform": "all"})()
        with mock.patch.object(self.S, "collect", side_effect=AssertionError("collect called")), \
                mock.patch.object(self.S, "launch_chrome", side_effect=AssertionError("Chrome opened")), \
                mock.patch.object(self.S.subprocess, "run", side_effect=AssertionError("subprocess")), \
                mock.patch.object(self.S.subprocess, "Popen", side_effect=AssertionError("subprocess")), \
                contextlib.redirect_stdout(out):
            self.assertEqual(self.S.cmd_track(args), 0)
        text = out.getvalue()
        self.assertIn(f"webnovel   {WN_URL}   (own: mybook)", text)
        self.assertIn(f"https://www.webnovel.com/book/{WN2}   (watchlist)", text)
        self.assertIn("royalroad  https://www.royalroad.com/fiction/555   (own: mybook)", text)
        self.assertIn("skipped mybook/app/publish.json link 3", text)
        self.assertIn("dry run: 3 page(s) would be read; nothing was opened", text)
        self.assertFalse(self.data.exists())

    def test_process_tracked_real_page(self):
        pages = sorted((SCRAPER / "data").glob("*/raw/book_*.html.gz"))
        src = None
        for p in pages:
            if b"bookReviewInfos" in gzip.open(p).read() and b'"bookInfo"' in gzip.open(p).read():
                src = p
                break
        if src is None:
            self.skipTest("no saved webnovel novel page with reviews")
        bid = src.name[5:-8]
        own = [{"platform": "webnovel", "url": f"https://www.webnovel.com/book/{bid}"}]
        self.S.ROOT = make_project(self.tmp / "p", own)
        import datetime as dt
        day = dt.date(2026, 12, 17)
        tr = self.data / day.isoformat() / "track" / "raw"
        tr.mkdir(parents=True)
        shutil.copy(src, tr / src.name)
        with contextlib.redirect_stdout(io.StringIO()):
            got = self.S.process_tracked(day)
        m = got[bid]
        self.assertTrue(m["title"])
        self.assertIsInstance(m["views"], int)
        revs = json.loads((self.data / day.isoformat() / "own_reviews.json").read_text(encoding="utf-8"))[bid]
        self.assertTrue(revs and all(set(r) == {"id", "date", "rating", "text", "author_name", "likes", "replies", "spoiler"}
                                     for r in revs))
        daily = (self.data / "exports" / "own_daily.csv").read_text(encoding="utf-8-sig")
        self.assertIn(bid, daily)
        self.assertFalse((self.data / day.isoformat() / "entries.json").exists())   # trend files untouched
        # no tracked books -> the same call writes no own files
        shutil.rmtree(self.data)
        self.S.ROOT = make_project(self.tmp / "q")
        tr.mkdir(parents=True)
        shutil.copy(src, tr / src.name)
        with contextlib.redirect_stdout(io.StringIO()):
            self.S.process_tracked(day)
        self.assertFalse((self.data / day.isoformat() / "own_reviews.json").exists())
        self.assertFalse((self.data / "exports").exists())


VENV_PY = SCRAPER / ".venv" / "Scripts" / "python.exe"


@unittest.skipIf(has_bs4(), "bs4 present: ScraperSide ran directly")
class ScraperSideViaVenv(unittest.TestCase):
    def test_scraper_side_in_venv(self):
        if not VENV_PY.exists():
            self.skipTest("scraper/.venv not set up")
        p = subprocess.run([str(VENV_PY), "-m", "unittest", "-q", "test_feat_ownstats.ScraperSide"], cwd=str(HERE),
                           capture_output=True, text=True, timeout=300)
        self.assertEqual(p.returncode, 0, p.stdout[-3000:] + p.stderr[-3000:])
        self.assertNotIn("skipped", p.stderr.splitlines()[-1] if p.stderr else "")


if __name__ == "__main__":
    unittest.main()
