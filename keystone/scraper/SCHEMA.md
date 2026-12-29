# Scraper output schema

Last updated: 2026-12-15. Everything is under the `scraper\` folder. Read the **CSV exports** in
`data\exports\` for analysis; they are rewritten from scratch on every run (and by `.\run.ps1 dashboard`, no network).
All CSVs are UTF-8 with BOM (`encoding="utf-8-sig"` in pandas). Lists (tags) are joined with `|`.
Dates are ISO `YYYY-MM-DD`. Numbers are plain (views are integers, "543.2K" is already expanded).

Nothing is estimated silently: an empty cell means the site did not show that value for that book.

## Folder layout

```
data/
  <YYYY-MM-DD>/
    raw/*.html.gz          every page fetched that day (re-parse any time with `run.ps1 process <date>`)
    entries.json / .csv    board rows (below)
    metrics.json           {book_id: per-book metrics}  one entry per book page READ that day
    baseline_metrics.json  day-0 import of the manual snapshot (2026-12-15 only), fallback rows
    status.json  run.log  summary.md
  exports/                 CSVs for analysis (below)
dashboard.html             self-contained dashboard (open in a browser)
```

## Per-book daily time series: `data/exports/book_daily.csv`
One row per book per day on which the book page was read (tiered: ranked/new books daily, others weekly; the 2026-12-15
rows with `baseline=True` come from the manual snapshot and only carry the columns that snapshot had).

| column | meaning |
|---|---|
| date, book_id | key (`book_id` is webnovel's id; comics use the comic id) |
| kind | `novel`, `fanfic` or `comic` |
| title, author, author_id, category | category = genre name (e.g. "Fantasy"); `channel` (male/female) is in metrics.json |
| source | `Original` or `Translated` |
| r18 | true when the book is flagged mature |
| tags | `\|`-joined, upper-case, tag names as on the site |
| published, last_update | dates (ms timestamps converted); comics may be blank |
| chapters, views, rating, rating_count, review_count | counts at read time; `views` is total page views |
| rating_writing, rating_stability, rating_story, rating_characters, rating_world | the 5 sub-ratings (0-5) |
| top_fans, top_fans_votes, gift_num | top supporters and their votes, gifts |
| power_rank_pos | the book's overall power-ranking position shown on its page (a rank, not a stone count) |
| update_frequency, action_status, age_group | site-provided cadence text, status code (30 = ongoing so far), age rating |

`metrics.json` additionally has: `channel`, `category_slug`, `sub_title`, `author_user_id`, `translate_mode`,
`check_level`, `has_privilege`, `latest_chapter`, `first_chapter`, `blurb`, `cover` (URL), `tag_likes`.

**Not available on book pages** (verified): word count, collections count, weekly/season power-stone counts,
comment count, contract/signed flag. Collections and power stones exist only as the row score on the matching
ranking boards (`..._collection_rank`, `..._power_rank` -> `score_value` in the boards file).

## Board rows: `data/exports/board_ranks_daily.csv` (and `data/<date>/entries.csv|json`, which has more columns)
One row per book per board per day. `board` is `type/window/metric`, e.g. `novel/season/power_rank`,
`fanfic/all_time/collection_rank`, `comic/all_time/comic_new_rank`; also `home/<Homepage section>` (rank = 1, only
membership matters) and `browse/genre/<novel|fanfic|comic>-<genre>/orderBy<N>` and `browse/tag/<slug>/orderBy5` (discovery listings, 20 books per page; `rank` is the position in the listing, `score_text` is the chapter count shown, `score_value` the number). orderBy 1 = Popular, 5 = Time updated (the site has no "newest" sort; new books show up because their ids are the highest). Discovery reads: every novel genre x (updated p1-2, popular p1), every fanfic genre likewise, every comic genre updated p1, plus updated-p1 of the top 30 novel and 12 fanfic tags.

**Filter artifact (important).** The ranking pages open with *Original + Contracted* pre-selected (URL default
`sourceType=2&signStatus=1`), so the plain boards list only signed Original books and no translations. The scraper therefore
also reads unfiltered variants as separate boards named `<board>@all` (`sourceType=0&signStatus=0`: every source, signed or not)
and `<board>@translated` (`sourceType=1&signStatus=0`: translated books, signed or not). Every board row carries a
**`filter`** column: `default` (plain board = the site's default view), `all`, `translated`; browse rows hold `orderBy<N>`; home rows are blank.
Filtered boards run: novel `season|bi_annual|annual` x `power_rank|best_sellers` `@all` (3 pages each), novel `season|bi_annual` x
`power_rank|best_sellers` `@translated` (3 pages each), novel all_time `popular_rank|collection_rank` `@all` (3 pages each) = 36 pages.
The time window is not part of the filter URL (`timeType` is left out; the board path already carries the window).
Filtered boards are tracked and ranked like others but do **not** make a book `charting` (that stays "on a default-view chart",
comparable with day 0); `charting_any` also counts the filtered boards.

`board_ranks_daily.csv`: date, board, filter, rank, book_id, title, score_text.
`entries.csv` adds: board_type, window, metric, page, url, author, genre, tags, blurb, score_value (number parsed from
`score_text`: power stones, collections, views... depends on the board metric; `best_sellers` boards have no score).
Boards run: novel season/bi_annual/annual power_rank + best_sellers (60 rows), novel all_time collection/popular/update/
engagement/fandom (60), fanfic season/bi_annual power_rank, all_time collection/popular/update/engagement (40),
comic all_time seven boards (20).

## Current state + derived metrics: `data/exports/books_latest.csv`
One row per known book (everything seen on any board or page, plus the baseline), derived from all days:

| column | meaning |
|---|---|
| views_latest, chapters, rating, rating_count, review_count, published, age_days | latest known values, age as of the newest day |
| growth_vpd, growth_basis | views/day. `growth_basis` is `lifetime` (views / age) until the book has two readings, then `<n>d` (measured between the last two readings) |
| views_per_day_lifetime, views_per_chapter | views/age, views/chapters |
| rating_growth_per_day, chapters_per_week, accel | rating-count growth/day, chapters added per week, change in views/day between the last two intervals (needs 3 readings) |
| collect_score, collections_per_view | row score on the collection board (if the book is on it), and that / views |
| charting, charting_any, best_rank_now | `charting` = on a default-view ranking board today, `charting_any` = also on an `@all` / `@translated` board; best position among default boards |
| best_climb_1d, best_climb_7d | rank places gained over 1 / 7 days (positive = climbed), best across boards |
| first_seen, first_chart_date, days_launch_to_chart | first day we saw it, first day on a ranking board, days from `published` to that |
| breakout | 0-100 score for books launched <= 180 days ago: 40% growth, 25% views/chapter, 20% youth, 15% 7-day rank momentum (percentile-ranked among those books) |

## Aggregates (latest day)
- `tags_<kind>.csv` (kind = novel, fanfic, comic; tags with >= 3 books): tag, books, supply_share (% of tracked books),
  views, views_share, charting (books on a board), chart_share (% of charting books), median_growth_vpd, growth_lift
  (median growth / overall median), gap (= chart_share / supply_share; > 1 means readers reward it more than writers supply it).
- `tag_pairs_<kind>.csv` (pairs in >= 3 books, lift > 1): pair, books, charting, chart_rate, lift (chart rate / overall chart rate),
  median_growth_vpd.
- `authors.csv`: author, books, charting, views, chapters_per_week, titles (top 300).
- Tag/genre share per board and fanfic fandom (tag) counts are in `dashboard.html` (Boards, Tags & gaps tabs).

Caveat: "tracked books" are the books we have seen (about 700 on day 0), not all of webnovel.com, so shares describe
the charting / surfaced part of the site. Growth numbers are lifetime averages until the second daily run.

## Generic fetch: `.\run.ps1 fetch <urls.txt> <outdir> [--max N] [--refetch]`
Fetches the URLs (one per line, full `https://...` or a webnovel `/path`; `#` comments allowed) through the Chrome
extension (needs extension **v1.2+**), stops at a Cloudflare challenge (never solved, never bypassed). Cap 200 URLs per
call; re-run the same command to continue (URLs already `ok` in the manifest are skipped). One collector at a time (`.run.lock`).

Allowed hosts: `www.webnovel.com` (2.0-3.2 s pacing), `www.royalroad.com`, `www.scribblehub.com` (3-5 s pacing; https only).
URLs of any other host are refused in the manifest. Hosts are fetched one after the other, each in its own Chrome tab opened
on that host. For royalroad/scribblehub the scraper first fetches `https://<host>/robots.txt` through the extension and
applies it (`User-agent: *` rules with `*`, `$` and `Allow`, and `Crawl-delay` raises the pacing); a URL the rules disallow
is refused (`error: "refused: disallowed by robots.txt"`; on royalroad.com every `/chapter/` URL is refused too, only list and fiction-overview pages are fetched), and if robots.txt cannot be read everything on that host is refused.
Webnovel keeps its built-in list (`/ask/`, `/ranking/fans`, `/rssbook`, `/search`, ...). After a challenge, a broken extension
or an extension error, the remaining hosts are not attempted. Stalls (no page saved for 5 min / silent extension) trigger up
to 2 automatic relaunches that re-queue only the unfetched pages (`note` says how many).

Output in `<outdir>`: `p0001.html.gz ...` (gzip; the **exact bytes** the site sent: the extension posts the response body as
base64, never decoded or re-encoded; `content_type` in the manifest gives the charset, normally UTF-8), `robots_<host>.html.gz`
(the robots.txt that was applied), `manifest.json`, `fetch.log`. Read the files as UTF-8, e.g. `gzip.open(f, "rt", encoding="utf-8")`
or `gzip.open(f).read().decode("utf-8")`; a U+FFFD in text usually means a different codec or `errors="replace"` somewhere downstream.
```
manifest.json = { "pages": { "<url>": {"ok": true, "file": "p0001.html.gz", "status": 200,
                                       "final": "<URL after redirects>", "content_type": "text/html; charset=utf-8", "fetched": "<time>"
                                       | "ok": false, "error": "refused: ..." | "not fetched ..." } },
                  "robots": { "<host>": {"file": "robots_<host>.html.gz", "crawl_delay": null|seconds, "rules": N} },
                  "state": "complete" | "blocked" | "error" | "no-extension" | "stalled" | "timeout", "note": "...", "fetch_errors": [..] }
```
Exit code 0 = complete, 2 = blocked/error (partial results are still saved and listed), 4 = another collector is running.

## Your own novels and watchlist: `data/exports/own_daily.csv`, `own_ranks.csv`, `own_reviews.csv`
Written only while something is tracked (added 2026-12-17; code in `wn_own.py`). Tracked = your novels' links in
`books/<slug>/app/publish.json` (`{"links": [{"platform", "url", "book_id", "published"}]}`) + rivals in
`appdata/watchlist.json` (`{"items": [{"platform", "url", "book_id", "title"}]}`). Accepted links: https
`www.webnovel.com/book/...<id>` (or `/comic/`) and `www.royalroad.com/fiction/<id>` (bare domain is rewritten to `www.`);
anything else, a `/chapter/` URL or a `book_id` that disagrees with the URL is skipped and reported. Royal Road rows
come from `research/platforms/data/<date>/own_royalroad.json` and `royalroad.json`.

Per-day files: `data/<date>/own_metrics.json` (`{book_id: book-page metrics + read_at}`, from `track`; the full run's
readings stay in `metrics.json`), `data/<date>/own_reviews.json` (`{book_id: [review]}`, your own books only),
`data/<date>/track/{raw/,status.json,track.log}`.

`own_daily.csv`, one row per tracked book per day it was read:

| column | meaning |
|---|---|
| date, platform, slug, watch, book_id, title | `slug` = your book folder (blank for watchlist), `watch` = 1 for a watchlist book |
| source, read_at | `run` (daily run), `track` (`scraper.py track` / Royal Road tracker), `baseline`; when both a run and a track read the book that day, the later page (`read_at` = page saved time) wins |
| webnovel: chapters, views, rating, rating_count, review_count, rating_writing/stability/story/characters/world, top_fans, top_fans_votes, gift_num, power_rank_pos, update_frequency, published, last_update, status | the book page's numbers, same meaning as `book_daily.csv` (`status` = Completed/Hiatus text, blank while ongoing) |
| royalroad: chapters, views (total), avg_views, followers, favorites, rating (overall), rating_count, pages, score_style/story/grammar/character, status, published (first chapter date), last_update (newest chapter date) | the fiction overview page; sub-scores are shown rounded to half stars, and Royal Road shows `0` when they have no advanced ratings yet |

Not shown on either page (so never in these files): per-chapter views or reads, word count, webnovel collections and
power-stone counts (those exist only as the row score on the matching boards, see `own_ranks.score_text`), Royal Road
review count. Per-chapter numbers live behind the author's login and are never fetched.

`own_ranks.csv`: date, platform, slug, watch, book_id, title, board, filter, rank, best_rank, event, score_text.
One row per tracked book per board per day it was on it (webnovel: every board in `entries.json`, incl. `home/...`
sections and `browse/...` listings; Royal Road: every list in `royalroad.json`, e.g. `all-rising-stars:fantasy`).
`best_rank` = best position on that board so far. `event` = `entered` (not on that board in the previous collected day)
or `left` (a row with blank rank on the first day the board was read and the book was not on it). A board that was not
read that day (partial or quick run) produces no `left`.

`own_reviews.csv` (your own books only; text is untrusted web content, escape it before display): platform, slug,
book_id, review_id, date, rating, title, text, author_name, likes, replies, spoiler, chapter,
score_style/story/grammar/character, first_seen, last_seen. webnovel: the reviews the book page embeds (up to ~30;
rating = the reviewer's stars, blank when 0; likes, replies, spoiler flag; no title or chapter). Royal Road: the first
page of reviews on the overview page (about 10; title, "reviewed at" chapter name, overall + any advanced scores; no
likes). Older reviews beyond those pages are not fetched.
