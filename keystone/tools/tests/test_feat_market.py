"""Package G market views: watchlist (exact file shape, link checks, growth and pace from readings), gap finder,
weekly brief and other sites. Everything reads temp folders; no process is ever started."""
from __future__ import annotations

import csv
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import _log_guard  # noqa: E402,F401  (this run's app.log is a temp file)

from novelkit import app, ownstats  # noqa: E402
from novelkit.features import market, store  # noqa: E402

NODE = shutil.which("node")
PAGE = HERE.parent / "novelkit" / "page"
RR = "https://www.royalroad.com/fiction/204796"
WN = "https://www.webnovel.com/book/30000000000000001"
COLS = ["date", "platform", "slug", "watch", "book_id", "title", "chapters", "views", "followers", "rating", "last_update"]


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="feat-market-"))
        self.books = self.tmp / "books"
        self.books.mkdir()
        self.book = self.books / "demo-copy"
        shutil.copytree(app.DEMO, self.book, ignore=shutil.ignore_patterns(".cache", "briefs", "bible.html"))
        self.old = store.configure(appdata=self.tmp / "appdata", backups=self.tmp / "backups", books=self.books)
        self.patches = [mock.patch.object(app, "list_books", return_value=[self.book]),
                        mock.patch.object(app, "DEMO", self.tmp / "no-demo"),
                        mock.patch.object(market, "MARKET_ROOT", self.tmp)]
        for p in self.patches:
            p.start()
        self.api = app.Api(dry_scrape=True)
        self.B = str(self.book)

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()
        store.configure(**self.old)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def x(self, name, **args):
        return self.api.x(name, args)

    def ok(self, name, **args):
        r = self.api.x(name, args)
        self.assertNotIn("error", r, r)
        return r

    def daily(self, rows):
        d = self.tmp / "scraper" / "data" / "exports"
        d.mkdir(parents=True, exist_ok=True)
        with open(d / "own_daily.csv", "w", newline="", encoding="utf-8-sig") as f:
            w = csv.DictWriter(f, fieldnames=COLS)
            w.writeheader()
            for r in rows:
                w.writerow(r)


class WatchTests(Base):
    def test_add_shape_and_scraper_reads_it(self):
        r = self.ok("market.watch_add", url=RR + "/some-title", title="  Rival  One ")
        self.assertTrue(r["added"])
        data = json.loads((self.tmp / "appdata" / "watchlist.json").read_text(encoding="utf-8"))
        self.assertEqual(data, {"items": [{"platform": "royalroad", "book_id": "204796", "url": RR, "title": "Rival One"}]})
        self.ok("market.watch_add", url=WN)
        mod = ownstats._own_mod(self.tmp)
        got = mod.load_tracked(self.tmp)
        self.assertEqual({(i["platform"], i["book_id"]) for i in got["items"]},
                         {("royalroad", "204796"), ("webnovel", "30000000000000001")})
        self.assertEqual(got["problems"], [])
        w = self.ok("market.watch", book=self.B)
        self.assertEqual(len(w["items"]), 2)
        self.assertEqual(w["items"][0]["title"], "Rival One")

    def test_duplicates_and_bad_links(self):
        self.ok("market.watch_add", url=RR)
        again = self.ok("market.watch_add", url=RR + "/other-slug")
        self.assertFalse(again["added"])
        self.assertEqual(len(self.ok("market.watch")["items"]), 1)
        for bad in ("http://www.royalroad.com/fiction/1", "https://evil.com/fiction/1", "", "javascript:alert(1)",
                    "https://www.royalroad.com/fiction/1/x/chapter/5/y", "https://www.webnovel.com/book/12",
                    "https://user@www.royalroad.com/fiction/5", "https://www.royalroad.com:8080/fiction/5"):
            r = self.x("market.watch_add", url=bad)
            self.assertIn("error", r, bad)
        self.assertEqual(len(self.ok("market.watch")["items"]), 1)

    def test_cap_and_remove(self):
        for i in range(market.MAX_ITEMS):
            self.ok("market.watch_add", url=f"https://www.royalroad.com/fiction/{1000 + i}")
        self.assertIn("at most", self.x("market.watch_add", url="https://www.royalroad.com/fiction/9")["error"])
        r = self.ok("market.watch_remove", platform="royalroad", book_id="1000")
        self.assertEqual(r["removed"], 1)
        self.assertEqual(len(self.ok("market.watch")["items"]), market.MAX_ITEMS - 1)

    def test_empty_watchlist_says_so(self):
        w = self.ok("market.watch", book=self.B)
        self.assertEqual(w["items"], [])
        self.assertIn("empty", w["empty"])
        self.assertIn("empty", w["own"])  # the demo book has no platform links

    def test_growth_pace_and_comparison(self):
        self.ok("market.watch_add", url=RR, title="Rival")
        (self.book / "app").mkdir(exist_ok=True)
        (self.book / "app" / "publish.json").write_text(
            json.dumps({"links": [{"platform": "royalroad", "url": "https://www.royalroad.com/fiction/777"}]}), encoding="utf-8")
        rows = []
        for i, (v, c) in enumerate([(1000, 10), (2000, 12), (4000, 16)]):
            d = f"2026-12-{10 + i * 2:02d}"
            rows.append({"date": d, "platform": "royalroad", "slug": "", "watch": "1", "book_id": "204796", "title": "Rival Real",
                         "chapters": c, "views": v, "followers": 100 + i * 20, "rating": 4.5, "last_update": "2026-12-14"})
            rows.append({"date": d, "platform": "royalroad", "slug": "demo-copy", "watch": "0", "book_id": "777", "title": "Mine",
                         "chapters": 3, "views": 50 * (i + 1), "followers": 5, "rating": 4.0, "last_update": "2026-12-14"})
        self.daily(rows)
        w = self.ok("market.watch", book=self.B)
        it = w["items"][0]
        self.assertEqual(it["title"], "Rival Real")
        self.assertEqual(it["days"], 4)
        self.assertEqual(it["views_per_day"], 750.0)          # (4000-1000)/4
        self.assertEqual(it["chapters_per_week"], 10.5)       # 6 chapters / 4 days * 7
        self.assertEqual(it["followers_per_day"], 10.0)
        self.assertEqual(it["readings"], 3)
        self.assertEqual(it["history"], [1000, 2000, 4000])
        mine = w["own"]["platforms"]["royalroad"]
        self.assertEqual(mine["views_per_day"], 25.0)         # (150-50)/4
        self.assertEqual(w["own"]["title"], "Demo: The Jade Pendant")

    def test_one_reading_gives_no_invented_growth(self):
        self.ok("market.watch_add", url=RR)
        self.daily([{"date": "2026-12-10", "platform": "royalroad", "book_id": "204796", "title": "R", "chapters": 5, "views": 99}])
        it = self.ok("market.watch")["items"][0]
        self.assertIsNone(it["views_per_day"])
        self.assertIsNone(it["chapters_per_week"])
        self.assertEqual(it["views"], 99)

    def test_known_books_search(self):
        pd = self.tmp / "research" / "platforms" / "data" / "2026-12-16"
        pd.mkdir(parents=True)
        (pd / "royalroad.json").write_text(json.dumps([
            {"site": "royalroad", "list": "all-trending", "rank": 1, "site_id": "55", "title": "Dragon Wake", "views": 900, "chapters": 4},
            {"site": "royalroad", "list": "all-trending", "rank": 2, "site_id": "56", "title": "Quiet Farm", "views": 100, "chapters": 4}]),
            encoding="utf-8")
        r = self.ok("market.watch_known", query="dragon")
        self.assertEqual([b["title"] for b in r["books"]], ["Dragon Wake"])
        self.ok("market.watch_add", url="https://www.royalroad.com/fiction/55")
        self.assertTrue(self.ok("market.watch_known", query="dragon")["books"][0]["watching"])
        self.assertEqual(self.ok("market.watch_known", query="zzz")["books"], [])


class AuditTests(Base):
    def test_p16_plain_words_when_numbers_or_the_brief_cannot_be_read(self):
        with mock.patch.object(market.ownstats, "series", side_effect=KeyError("rows[3]")):
            own = market._own_summary(market_ctx(self.api), self.B)
        self.assertIn("could not be read", own["empty"])
        self.assertNotIn("rows[3]", own["empty"])
        d = self.tmp / "research" / "lab" / "out"
        (d / "brief-2026-12-20.md").mkdir(parents=True)
        f = d / "brief-2026-12-21.md"
        f.write_text("x", encoding="utf-8")
        with mock.patch.object(Path, "read_text", side_effect=PermissionError(13, "Permission denied", str(f))):
            r = market.brief(None)
        self.assertIn("brief-2026-12-21.md could not be opened", r["empty"])
        self.assertNotIn("Errno", r["empty"])


def market_ctx(api):
    from novelkit import features
    return features.Ctx(api)


class ResearchFileTests(Base):
    def test_gaps_empty_root(self):
        r = self.ok("market.gaps")
        self.assertEqual(r["rows"], [])
        self.assertTrue(r["empty"])

    def test_gaps_real_data_sorted_with_sample(self):
        real = ownstats.ROOT
        if not list((real / "scraper" / "data").glob("20*/books.json")) and not list((real / "snapshots").glob("*/books.json")):
            self.skipTest("no market data on this machine")
        with mock.patch.object(market, "MARKET_ROOT", None):
            r = self.ok("market.gaps", limit=20)
            self.assertGreater(r["sample"], 10)
            self.assertTrue(r["rows"])
            self.assertEqual([x["score"] for x in r["rows"]], sorted([x["score"] for x in r["rows"]], reverse=True))
            self.assertTrue(r["date"] and r["explain"])
            only = self.ok("market.gaps", kind="tag")
            self.assertTrue(all(x["kind"] == "tag" for x in only["rows"]))
        self.assertIn("error", self.x("market.gaps", kind="nope"))

    def test_brief_newest_and_none(self):
        self.assertTrue(self.ok("market.brief")["empty"])
        out = self.tmp / "research" / "lab" / "out"
        out.mkdir(parents=True)
        (out / "brief-2026-12-08.md").write_text("old", encoding="utf-8")
        (out / "brief-2026-12-15.md").write_text("# New brief\n\nbody", encoding="utf-8")
        (out / "brief-evil.md").write_text("bad", encoding="utf-8")
        (out / "weekly.log").write_text("log", encoding="utf-8")
        r = self.ok("market.brief")
        self.assertEqual(r["date"], "2026-12-15")
        self.assertTrue(r["text"].startswith("# New brief"))
        self.assertEqual(r["files"], ["brief-2026-12-08.md", "brief-2026-12-15.md"])

    def test_other_sites_newest_day_with_the_file(self):
        base = self.tmp / "research" / "platforms" / "data"
        for day, rows in (("2026-12-14", [{"list": "a", "rank": 1, "title": "Old", "tags": ["X"]}]),
                          ("2026-12-16", [{"list": "a", "rank": 2, "title": "B <b>", "tags": ["Y", "X"], "followers": 5},
                                          {"list": "a", "rank": 1, "title": "A", "tags": ["X"], "views": 9}])):
            (base / day).mkdir(parents=True)
            (base / day / "royalroad.json").write_text(json.dumps(rows), encoding="utf-8")
        (base / "2026-12-16" / "tapas.json").write_text("not json", encoding="utf-8")
        r = self.ok("market.sites")
        by = {s["site"]: s for s in r["sites"]}
        self.assertEqual(by["royalroad"]["date"], "2026-12-16")
        self.assertEqual([t["title"] for t in by["royalroad"]["top"]], ["A", "B <b>"])
        self.assertEqual(by["royalroad"]["tags"][0], ["X", 2])
        self.assertTrue(by["tapas"]["empty"] and by["novelupdates"]["empty"])
        self.assertFalse(r["none"])
        shutil.rmtree(base)
        self.assertTrue(self.ok("market.sites")["none"])

    def test_gaps_and_sites_are_kept_until_their_files_change(self):
        """market.gaps and market.sites are cached on the fingerprint of the files they read (and sites on the day):
        the same answer while nothing changes, a fresh one after any edit, new file or deletion."""
        calls = []
        real = market._gaps
        with mock.patch.object(market, "_gaps", side_effect=lambda *a: calls.append(a) or real(*a)):
            a = self.ok("market.gaps")
            b = self.ok("market.gaps")
            self.assertEqual(a, b)
            self.assertEqual(len(calls), 1)
            b["rows"].append("mutated")                       # a caller's change never reaches the cache
            self.assertEqual(self.ok("market.gaps")["rows"], a["rows"])
            self.ok("market.gaps", kind="tag")                # other arguments: their own answer
            self.assertEqual(len(calls), 2)
            day = self.tmp / "scraper" / "data" / "2026-12-20"
            day.mkdir(parents=True)
            (day / "books.json").write_text("{}", encoding="utf-8")
            self.ok("market.gaps")                             # a new scraper file: computed again
            self.assertEqual(len(calls), 3)
            (day / "books.json").write_text('{"x": 1}', encoding="utf-8")
            self.ok("market.gaps")                             # an edited one too
            self.assertEqual(len(calls), 4)
        def rr(r):
            return next(s for s in r["sites"] if s["site"] == "royalroad")
        base = self.tmp / "research" / "platforms" / "data" / "2026-12-16"
        base.mkdir(parents=True)
        f = base / "royalroad.json"
        f.write_text(json.dumps([{"list": "a", "rank": 1, "title": "One"}]), encoding="utf-8")
        self.assertEqual(rr(self.ok("market.sites"))["top"][0]["title"], "One")
        f.write_text(json.dumps([{"list": "a", "rank": 1, "title": "Two!"}]), encoding="utf-8")
        self.assertEqual(rr(self.ok("market.sites"))["top"][0]["title"], "Two!")
        age = rr(self.ok("market.sites"))["age_days"]
        tomorrow = market.dt.date.today() + market.dt.timedelta(days=1)
        with mock.patch.object(market, "dt", mock.Mock(date=mock.Mock(today=lambda: tomorrow,
                                                                    fromisoformat=market.dt.date.fromisoformat))):
            self.assertEqual(rr(self.ok("market.sites"))["age_days"], age + 1)  # a new day: counted again

    def test_a_failed_gaps_load_is_retried(self):
        with mock.patch.object(market, "_lab", side_effect=OSError("locked")):
            self.assertTrue(self.ok("market.gaps")["problems"])
        self.assertFalse(self.ok("market.gaps").get("problems"))  # same files, but the failure was not kept

    def test_nothing_starts_a_process(self):
        boom = mock.Mock(side_effect=AssertionError("a process was started"))
        with mock.patch.object(subprocess, "Popen", boom), mock.patch.object(subprocess, "run", boom):
            for name, args in (("market.watch", {}), ("market.gaps", {}), ("market.brief", {}), ("market.sites", {}),
                               ("market.watch_known", {})):
                self.assertNotIn("error", self.x(name, **args), name)
        boom.assert_not_called()


@unittest.skipUnless(NODE, "node is not installed")
class PageTests(unittest.TestCase):
    def test_js_syntax(self):
        r = subprocess.run([NODE, "--check", str(PAGE / "70-market.js")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_page_text_is_escaped(self):
        src = (PAGE / "70-market.js").read_text(encoding="utf-8")
        for field in ("it.title", "t.title", "r.name", "b.title"):   # OA.confirm and OA.toast escape their own text
            for tag in ("<b>", "<td>", "<span>"):
                self.assertNotIn(tag + "${" + field + "}", src, f"{field} must go through esc()")
        self.assertNotIn("—", src)


if __name__ == "__main__":
    unittest.main()
