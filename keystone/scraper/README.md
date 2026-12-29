# Webnovel trend scraper

Daily snapshot of what is trending / rising on https://www.webnovel.com/, saved to
`data\<YYYY-MM-DD>\` with a `summary.md` that compares with the previous snapshot.

## Why it works through your own Chrome

Webnovel sits behind Cloudflare. Plain HTTP, headless browsers and Playwright-driven Chrome all
get the "Just a moment..." verification page (tested 2026-12-15), and this tool does **not** try to
solve or hide from that check. Instead a tiny extension (`extension\`) runs in your normal Chrome,
fetches the pages like a visitor (your own cookies, 1.8-3.2 s between requests, no login), and posts
the raw HTML to a receiver that `scraper.py` runs on `127.0.0.1` for the duration of the run.
If a challenge page ever appears the extension stops, reports it, and the run is marked `blocked`.
`robots.txt` is respected (`/ranking/fans`, `/rssbook`, `/invite`, ... are never requested).

## One-time setup (about 1 minute)

1. In Chrome open `chrome://extensions`, switch on **Developer mode** (top right), click
   **Load unpacked** and pick the `scraper\extension` folder inside your Keystone folder.
   The extension only acts on `https://<host>/#wnscrape=PORT.TOKEN` URLs (hosts: webnovel.com, and for
   `fetch` mode only royalroad.com and scribblehub.com) and only talks to `127.0.0.1`; it does nothing
   when you browse normally. **After a code change in `extension\`** click the reload icon on its card in
   `chrome://extensions` (not while a run is in progress). Pacing, challenge rules, timeouts and the host
   list live in `scraper.py` (handed to the extension at run time), so changing those never needs a reload.
   Version 1.2 added the two extra hosts: Chrome asks you to accept the new site access once (decline it and fetch mode stays webnovel-only). Royal Road: list and fiction-overview pages only, never `/chapter/` URLs.
   Chrome may later show a "disable developer mode extensions" nag; just dismiss it.
2. If the extension is not in your default Chrome profile, copy `config.example.json` to
   `config.json` and set `profile_directory` (e.g. `Profile 1`; see `chrome://version`).
3. `.\run.ps1 check` shows the Chrome path found and the robots.txt status (starts nothing).

## Run it

```powershell
.\run.ps1            # full run, ~5-6 minutes: opens a minimised Chrome window, closes its tab at the end
.\run.ps1 run --pages 1    # quick test: 1 page per board
.\run.ps1 run --resume   # continue today's run: pages already saved today are skipped
.\run.ps1 process 2026-12-16   # re-parse a day's saved raw HTML after a parser fix (no network)
```
A run covers: ranking boards (55 pages) + the same boards unfiltered/translated (36 pages, `@all` / `@translated`), discovery listings
(genre and tag browse pages, ~137 pages), then up to 300 book pages (tiered: daily for charting/new books, weekly for the rest).
~25-30 min in all; `dashboard.html`, `data\exports\*.csv` and `summary.md` are rebuilt at the end. If the extension tab freezes
(a background tab can be throttled) the run relaunches it automatically up to twice and re-queues what is missing.
(or `.venv\Scripts\python.exe scraper.py run`). Exit code 0 = complete, 2 = partial (blocked/stalled),
3 = nothing received (extension not loaded / Chrome not available). Progress is in `data\<date>\run.log`.

## What it collects

* **Boards** (20 rows/page via `?pageIndex=N`): novel `season|bi_annual|annual` x `power_rank`,
  novel `season|bi_annual|annual|all_time` x `best_sellers` (= "Trending"), novel all-time
  `collection|popular|update|engagement|fandom`, fanfic `season|bi_annual` power + all-time
  `collection|popular|update|engagement`, comics all-time (7 boards). 3 pages for novel boards,
  2 for fanfic, 1 for comics (edit `BOARDS` in `scraper.py`). `season` is the shortest window, so it is
  the main "rising" signal.
* **Homepage sections**: Weekly Book, Weekly Featured, Ranking, Readers' Picks, Rising Fictions,
  Cheering Reads, New Arrivals, Potential Starlet, Top Fanfic Books, Completed Novel.
* **Book pages** for up to 300 books per run (tiered, see above): chapters, views, rating, sub-ratings, dates, tags,
  gifts, top fans... (field list in `SCHEMA.md`). Per-book history is in `data\exports\book_daily.csv`.
* **Dashboard**: open `dashboard.html` (tabs Up & coming, Trending, Popular, Tags & gaps, Authors, Books, Boards).
* Per row: rank, board, title, book id/URL, author, genre, tags, blurb, score text (power/hot count).

## Output (`data\<date>\`)

| file | contents |
|---|---|
| `summary.md` | new on rising boards, homepage rising sections, climbers (since previous + week over week), new/dropouts on all boards, genre and tag frequency with change |
| `entries.json` / `entries.csv` | one row per book per board appearance |
| `books.json` | one record per book with all its appearances + details |
| `book_details.csv` | the detail pages fetched this run |
| `raw\*.html.gz` | the saved HTML (lets `process` re-parse after a markup change) |
| `status.json`, `run.log` | outcome, row counts, parse problems |

## Your own novels and rivals (track)
Put your novel's page links in `books/<slug>/app/publish.json` and rivals in `appdata/watchlist.json` (the app's Publish
and Watchlist screens write them). Then:
```powershell
.\run.ps1 track --dry-run    # print the pages it would read; opens nothing
.\run.ps1 track              # read only those pages now (webnovel here, Royal Road through research\platforms)
.\run.ps1 track --platform webnovel
```
The daily run also reads them first, outside the 300-book cap and the tiers, at the same pace and robots rules.
Results: `data\exports\own_daily.csv`, `own_ranks.csv`, `own_reviews.csv` (columns in `SCHEMA.md`). Only public
book pages are read: per-chapter numbers need the author dashboard, which is never opened (import them in the app).
With nothing tracked, nothing changes and no own files are written.

## Schedule it (once a day, nothing stays running)

```powershell
.\install-task.ps1              # registers "WebnovelTrendScraper-Daily" at 10:00 (use -At 07:30 to change)
Get-ScheduledTask WebnovelTrendScraper-Daily | Get-ScheduledTaskInfo   # last/next run, last result
Start-ScheduledTask WebnovelTrendScraper-Daily                         # run it now
```

Remove it:

```powershell
Unregister-ScheduledTask -TaskName WebnovelTrendScraper-Daily -Confirm:$false
```
(or `.\install-task.ps1 -Remove`). It runs only while you are logged on (it needs your Chrome), catches
up when the PC was off at 10:00 (`StartWhenAvailable`), and ends when the run ends. To stop for good, remove
the task and the extension in `chrome://extensions`.

## Troubleshooting

* `no-extension` / exit 3: the Chrome that opened has no extension. Load it (setup step 1) in that profile
  or set `profile_directory`. If Chrome was already running, the window opens in its last-used profile.
* `blocked`: Cloudflare showed a challenge. Open webnovel.com yourself in Chrome, pass any check, retry
  later. Nothing is bypassed or retried automatically.
* Parser gaps (empty author/tags, 0 rows): see `status.json` `errors`; fix `wn_parse.py`, then
  `.\run.ps1 process <date>` re-parses the saved raw HTML without touching the site.

## Generic fetch (for other tools)
`.\run.ps1 fetch urls.txt out\folder` fetches the listed URLs (webnovel.com, royalroad.com, scribblehub.com) through the same
Chrome extension and saves each page as gzip HTML (the exact bytes the site sent) plus `manifest.json` (url -> file, status, final
URL, content type). Max 200 URLs per call, polite pacing, robots.txt applied per host, stops at a challenge (never solved), retries
a stalled extension twice. Output files and columns of everything else are in
`SCHEMA.md`.
