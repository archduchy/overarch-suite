# Market lab

Turns the collected web-novel market data into decisions for a writer. Pure Python 3.10 standard library (no venv, no
installs). Read-only on every data folder; the only thing it writes is `out/` when you ask (`brief -o`).

```powershell
cd research\lab
python -I lab.py title "<title>" [--blurb file] [--tags "SYSTEM,HAREM"] [--llm]
python -I lab.py comps "<premise or tags>" [-n 10]
python -I lab.py gaps [-n 15] [--kind tag|pair|genre] [--min-books 3]
python -I lab.py benchmark --book <slug> [--day 30] [--books-dir DIR] [--launch YYYY-MM-DD] [--views N --chapters N --collections N --rating X]
python -I lab.py brief [-o out/brief.md]
```
Global options go before the command: `--type novel|fanfic|all` (default novel), `--snapshot YYYY-MM-DD` (market "as of"
that date), `--root` (another project root). Tests: `python -I -m unittest discover -s tests` (32 tests, under a second).

## Where the data comes from (all optional, newest wins)
| source | used for |
|---|---|
| `snapshots/<date>/books.json` | the base: 602 enriched books (views, chapters, rating, launch date, tags, board ranks) |
| `scraper/data/<date>/books.json` | newer board ranks, new books, book-page details (layered over the snapshot) |
| `scraper/data/book_details.json` | cached book pages, fills gaps |
| `scraper/data/exports/books_latest.csv` | measured `growth_vpd` (replaces lifetime views/day once two readings exist), `collections_per_view` |
| `scraper/data/exports/board_ranks_daily.csv` | multi-day rank history: climbers and new entries in `brief` |
| `scraper/data/exports/tags_novel.csv` or `scraper/data/**/tag_supply.json` | real supply per tag for `gaps`, used only when it counts more books than are charting (today it doesn't, so supply = ranked books) |
| `research/platforms/data/<date>/<site>.json` | cross-platform tag comparison in `brief` (newest day only; rows need `title` and `tags`) |
| `research/content/data/<date>/*.csv`, `*.json` | reader-feedback section in `brief`: file inventory, plus the top values of columns named `theme`, `topic`, `category`, `keyword`, `complaint`, `praise`, `hook_type`, `opening_type`, `sentiment`, or JSON lists under `themes`, `praise`, `complaints`, `hooks`, `insights`, `patterns` (the real `openings.csv`/`feedback.csv` columns are not known yet) |

A missing or unreadable source never stops a command; it shows up as a warning or a "no data yet" line.

## Board filter
The scraper's boards so far are the default view (Original + Contracted books only). When it adds unfiltered
`<board>@all` rows (or a `filter` field per row), the loader uses those and drops the suffix; `gaps`, `comps` and
`brief` print a `Board filter:` line saying which view they used. `browse/...` pages never count as ranks.

## Weekly brief (scheduled task)
`weekly-brief.ps1` writes `out/brief-<date>.md` and exits (log: `out/weekly.log`). `register-weekly-task.ps1` registers
it as **WebnovelLab-WeeklyBrief**, Sundays 12:30 (after the content analyzer's 11:00 run), current user, 10-minute limit.
Register: `powershell -ExecutionPolicy Bypass -File research\lab\register-weekly-task.ps1`
Remove: `Unregister-ScheduledTask -TaskName WebnovelLab-WeeklyBrief -Confirm:$false`

## How it learns (nothing is hard-coded)
`title`: for every word, two-word phrase, first word, title length and shape (colon formula, `!`, `?`, number) it
computes **heat** (share of season-board titles vs share of titles charting only on longer boards, in ln units)
and **perf** (shrunk mean of ln views/day of the books that carry it). weight = heat + perf, zero until at least 4
books carry the feature. A title's score is the percentile of its summed weights among the ranked books' own
scores (each scored leave-one-out, so a book never votes for itself). Blurbs use the same machinery on blurb words
and shape (the data keeps only the first 500 characters). Variants are templates (a rising hook as prefix, as the
second half of a colon formula, or a fading word dropped), each re-scored by the same model; `--llm` adds a prompt
with the learned patterns for Claude to write better ones.
`comps`: TF-IDF cosine over title, blurb, tags (double weight) and genre; tag names in your text ("weak to strong")
are recognised. `gaps`: see the formula in `labkit/gaps.py`. `benchmark`: peers are ranked novels whose age is within
about 35% of your day count (widened if fewer than 15).

**Honest limits.** Everything is based on books that are on a ranking board, which are survivors; the 78 season-board
novels make word-level lift noisy, and the model says so by leaving rare features at zero. Ranked books are the
visible supply, not all supply (see `tag_supply.json`). The title score says "looks like what is winning now", not "will
win"; the reader metrics in `novel.py metrics` are the real test. Collections have no per-book counts in the ranked
data; `benchmark` compares collections per 1,000 views only when 5+ peers carry that ratio.

## Example: `title`
```
$ python -I lab.py title "Dragon Brides: Summoning the Dead" --blurb tests/fixtures/blurb.txt --tags SYSTEM,HAREM
# Title check: Dragon Brides: Summoning the Dead

Learned from 381 ranked novels (78 on season boards, 303 on longer boards only), data of 2026-12-15.

**Title score 38/100**: higher than 38% of the ranked titles' own scores (the typical season-board title scores 63).

What the model recognises in it:

| feature | trend | share now vs before | books' views/day | weight |
|---|---|---|---|---|
| title length (words) 5-6 | fading | 17% of season titles vs 21% before | 5.0K | -0.20 |
| dragon | rising | 1.3% of season titles vs 1.3% before | 3.3K | +0.11 |
| colon formula "X: Y" | rising | 49% of season titles vs 38% before | 4.5K | +0.10 |

Rising patterns it doesn't use: N-x number (10,000x) rewards (3.8% of season titles vs 0.7% before), strongest (5.1% of season titles vs 0.7% before), my system (5.1% of season titles vs 0.7% before), reborn as (3.8% of season titles vs 0.7% before), awakened (3.8% of season titles vs 0.7% before).

**Blurb score 81/100** (first 500 characters, the length the data keeps). Combined (60% title, 40% blurb): **55/100**.
Helping: dragon (+1.32), clan (+0.96), golden (+0.95), time (+0.59), dying (+0.56).
Hurting: around (-0.62), opening line mid (-0.43), until (-0.22), died (-0.20).

Resembles these ranked books:

| sim | title | age | ch | views/day | best rank | on season |
|---|---|---|---|---|---|---|
| 0.26 | Summoning Otherworldly Women Who Wish to Escape Their Li | 71d | 233 | 25K | #1 season/best_sellers | yes |
| 0.15 | My Vampire System: A Dragon's Revenge | - | - | - | - | no |
| 0.13 | Chief Almighty: Raising the Greatest Clan. | 37d | 36 | 1.5K | - | no |
| 0.13 | The Ink Dragon's Ascension | 47d | 66 | 1.8K | - | no |
| 0.13 | Loop #99: The Heroines Remember Every Time I Died | 71d | 68 | 14K | #4 season/power_rank | yes |
| 0.12 | The Beast Tamer's Path: Rise of the Dragon Tamer | 84d | 212 | 3.5K | #31 season/best_sellers | yes |

Suggested variants (template, no LLM; each re-scored by the same model):

| variant | how | score | change |
|---|---|---|---|
| SSS Awakening Dragon Brides: Summoning the Dead | hook as a prefix: 'SSS Awakening' | 88 | +50 |
| Reborn Dragon Brides: Summoning the Dead | hook as a prefix: 'Reborn' | 81 | +43 |
| Apocalypse Dragon Brides: Summoning the Dead | hook as a prefix: 'Apocalypse' | 74 | +36 |
```

## Example: `comps`
```
$ python -I lab.py comps "weak to strong system harem with a dragon companion" -n 5
# Comparable books for: weak to strong system harem with a dragon companion

381 ranked novels searched (title, blurb, tags and genre; TF-IDF). Tags recognised in the query: DRAGON, HAREM, SYSTEM, WEAKTOSTRONG.

| sim | title | genre | age | ch | views | views/day | rating | best rank | shared tags |
|---|---|---|---|---|---|---|---|---|---|
| 0.23 | Summoning Otherworldly Women Who Wish to Escape Their  | Fantasy | 71d | 233 | 1.8M | 25K | 4.73 | #1 season/best_sellers | SYSTEM WEAKTOSTRONG HAREM DRAGON |
| 0.21 | The Beast Tamer's Path: Rise of the Dragon Tamer | Fantasy | 84d | 212 | 298K | 3.5K | - | #31 season/best_sellers | SYSTEM WEAKTOSTRONG HAREM DRAGON |
| 0.21 | The Ink Dragon's Ascension | Eastern | 47d | 66 | 85K | 1.8K | 4.85 | - | SYSTEM WEAKTOSTRONG HAREM |
| 0.19 | My Taboo Harem! | Urban | 376d | 1.7K | 5.3M | 14K | 4.16 | #31 all_time/best_sellers | SYSTEM HAREM DRAGON |
| 0.18 | Weakest Beast Tamer Gets All SSS Dragons | Fantasy | 745d | 1.5K | 14.1M | 19K | 4.63 | #7 all_time/best_sellers | WEAKTOSTRONG DRAGON |

The 5 comps: median 14K views/day (all ranked novels: 5.2K), median age 84 days, median 233 chapters, median rating 4.68; 40% are on a season board.
```

## Example: `gaps`
```
$ python -I lab.py gaps -n 6
# Under-served niches (novels)

343 ranked books with tags and view counts; supply = ranked books carrying the niche (ranked books only). `rpb` = readers per book (geometric-mean views/day) relative to the sample average, shrunk toward 1 for small niches. `heat` = ln(season share / longer-board share).

| niche | kind | books | on season | rpb | median views/day | heat | score | top books |
|---|---|---|---|---|---|---|---|---|
| ADVENTURE + REBIRTH (thin) | pair | 4 | 4 | 1.31x | 11K | +2.0 | 1.17 | Global Lord: I Topped Up $; Reborn in 2006: From YouTu |
| REBIRTH + ROMANCE | pair | 5 | 5 | 1.34x | 8.4K | +2.0 | 1.12 | Global Lord: I Topped Up $; Reborn in 2006: From YouTu |
| HIGHIQ + ROMANCE (thin) | pair | 4 | 2 | 1.55x | 10K | +1.2 | 0.95 | Reborn in 2006: From YouTu; My Step-Daughters Are The  |
| DRAGON | tag | 7 | 3 | 1.84x | 14K | +1.0 | 0.79 | Summoning Otherworldly Wom; Weakest Beast Tamer Gets A |
| REBIRTH | tag | 9 | 7 | 1.11x | 5.9K | +2.0 | 0.72 | Global Lord: I Topped Up $; Reborn in 2006: From YouTu |
| ACTION + REBIRTH (thin) | pair | 4 | 2 | 1.20x | 7.9K | +1.2 | 0.69 | Global Lord: I Topped Up $; Ascension Online: My Beast |
```
(`thin` = fewer than 5 books: a hint, not a finding. When the scraper tracks books that are on no board, drop its
supply in and the same command ranks by real supply.)

## Example: `benchmark`
The fixture book is `tests/fixtures/books/demo-book/metrics/chapters.csv` (novelkit's per-chapter metrics format).
For your own book run `python -I lab.py benchmark --book <slug>` from anywhere; it reads `books/<slug>/metrics/chapters.csv`.
```
$ python -I lab.py benchmark --book demo-book --books-dir tests/fixtures/books --launch 2026-11-15 --day 30
# Benchmark: Demo Book: The Fixture (demo-book)

Day 30 since launch (2026-11-15). Peers: 47 ranked novels aged 19-40 days (data of 2026-12-15).
Your views are the sum over 22 of 30 chapters with logged numbers; chapters are logged about a week after release, so the newest are missing and the total runs low.

| metric | you | peers p25 | peers median | peers p75 | you beat | verdict |
|---|---|---|---|---|---|---|
| views | 23K | 29K | 56K | 129K | 19% | BEHIND |
| chapters | 30 | 42 | 64 | 105 | 11% | BEHIND |
| collections | 238 | 2.3/1k views | 4.1/1k views | 5.7/1k views | 100% | AHEAD |
| rating | 4.60 | 4.92 | 4.94 | 5.00 | 0% | BEHIND |

- collections: yours: 10.3 collections per 1,000 views. Compared as collections per 1,000 views; peers are books on a collection board, so the bar is high.
- rating: peer ratings come from 5 books with at least 5 raters and cluster near 5; a few raters swing a new book's rating, so treat this one lightly.
- Day 30: you 23K views, ranked launches median 56K (42% of it).

ahead = at or above the peer median; on-track = between the bottom quarter and the median; behind = below the bottom quarter. Ranked books are survivors, so 'on-track' is a good place to be.
```

## Example: `brief` (first 20 lines; the full sample is `out/brief-2026-12-15.md`)
```
$ python -I lab.py brief -o out/brief-2026-12-15.md
# What to write next: novel market brief, 2026-12-15

381 ranked novels (78 on a season board, the site's shortest window; 344 with view counts). Sources: snapshots/2026-12-15/books.json (602 books); scraper/data/2026-12-15/books.json (624 books); scraper/data/exports/books_latest.csv (713 rows, 0 with measured growth); scraper/data/exports/board_ranks_daily.csv (1 days).

## The short version
- Rising tags: **REBIRTH** (0.7% -> 9.0%), **ECCHI** (0.7% -> 5.1%), **DRAGON** (1.5% -> 3.8%), **MAFIA** (0.7% -> 3.8%).
- Rising title hooks: **N-x number (10,000x) rewards**, **strongest**, **my system**, **reborn as**, **awakened**.
- Biggest under-served pair: **REBIRTH + ROMANCE** (5 ranked books, 1.3x the average readers per book).
- Fading: BETRAYAL, MYTH, RAREBLOODLINE, starting with, ascension, second.

## Trending now (season boards)
| season # | title | genre | age | ch | views | views/day | tags |
|---|---|---|---|---|---|---|---|
| 1 | Summoning Otherworldly Women Who Wish to Escape Their Live | Fantasy | 71d | 233 | 1.8M | 25K | ACTION ROMANCE SYSTEM MAGIC |
| 2 | Ultimate Choice System | Urban | 51d | 220 | 1.1M | 22K | ACTION ROMANCE SYSTEM MAGIC |
| 2 | I'm Not a Supernatural Entity! | Fantasy | 75d | 108 | 1.2M | 16K | ACTION ADVENTURE WEAKTOSTRONG HORROR |
| 3 | Deep Space Survival: I Get SSS-Rank Gacha Rewards In Space | Fantasy | 65d | 282 | 1.0M | 15K | ACTION ROMANCE ADVENTURE SYSTEM |
| 4 | Investing in Fallen Superheroines Gives 10,000× Rewards! | Urban | 43d | 248 | 650K | 15K | ACTION ROMANCE SYSTEM R18 |
| 4 | Loop #99: The Heroines Remember Every Time I Died | Fantasy | 71d | 68 | 1.0M | 14K | ACTION ROMANCE SYSTEM R18 |
| 5 | Am I the Villain of this World? | Fantasy | 42d | 54 | 390K | 9.3K | ACTION ROMANCE ADVENTURE SYSTEM |
```
