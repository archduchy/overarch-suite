# Story memory format

Everything the toolkit knows lives in plain files inside `books/<slug>/`. Nothing is hidden in a database:
`novel.py` reads these files and works out the story state at any chapter by replaying the fact files in order.

```
books/<slug>/
  book.yaml              title, genre, POV, tense, brief/lint settings
  style.md               style guide + hard rules (always in the brief)
  style/exemplars/*.md   3-5 passages in the target voice (in every brief after the style guide; README.md skipped)
  style/audit.yaml       audit settings: allow-list of genre words, extra phrases, limit overrides, dialogue_quotes (auto|double|single)
  style/audit-baseline.yaml  limits measured on human chapters (`novel.py audit --calibrate <folder>`)
  reader/NNNN.yaml       the cold reader's diary after each chapter (written by the cold-reader agent)
  metrics/chapters.csv   one row per chapter: reader numbers (`novel.py metrics log/import`) and audit counts
  outline/arcs.yaml      volumes and arcs: chapter ranges, goals, beats, cast
  outline/plan.yaml      per-chapter plans for upcoming chapters
  chapters/0001.md       the prose (optional frontmatter: title)
  facts/0001.yaml        what chapter 1 changed (written by the ingest step)
  canon/characters/*.md  entity cards (also places, factions, items, systems, concepts)
  summaries/arcs/<arc-id>.md      arc rollup summaries
  summaries/volumes/<n>.md        volume rollup summaries
  summaries/chunks/<s>-<e>.md     rollups of 25-chapter stretches inside long or unplanned arcs
  briefs/                generated context packs (safe to delete)
  .cache/                parse cache (safe to delete)
```

## Entity cards: `canon/<type>/<id>.md`

The card holds what does **not** change chapter to chapter (looks, personality, voice, backstory) plus the
starting values of anything that does. Changes over time go in fact files, never by editing `initial`.

```markdown
---
id: lin-feng                 # defaults to the file name; lowercase-with-dashes
name: Lin Feng
aliases: [Feng, Young Master Lin]
tags: [major, protagonist]   # `major` = flagged by lint if absent too long
initial:                     # state before chapter 1 (or before they first appear)
  status: alive              # alive | dead | missing | unknown ... (dead/deceased/destroyed/killed/executed count as dead)
  location: lin-village      # prefer place ids
  realm: Mortal              # any field you want to track
  spirit_stones: 0           # numbers can change by `delta`
engine:                      # characters only: what drives them. `major` ones need all five (lint: no-engine)
  want: to owe nobody        # what they chase
  fear: being a burden
  wound: his family sold their field to feed him
  false_belief: every kindness is a debt
  line: take what he can't pay back        # what they swear they'd never do
---
## Appearance
## Personality
## Voice
Two or three short lines of dialogue that sound exactly like them.
## Backstory
```

**Character sheets.** How to write a good one: `docs/character-sheets.md`. Every character card should have a sheet in its body before the character is written into a
story. A sheet is a card body with all three of the headings `## In one line`, `## Temper` and `## Voice`
(`novelkit.model.is_sheet`). `novel.py new-entity character` writes the full list, in this order: In one line;
Appearance; What they want, and what scares them; What they're hiding; Who they are; Where they don't add up; What they're good at; Temper; How they talk;
Body and habits; Small likes and hates; With other people; They would, and they would never; Backstory; How they
change; Voice. Lint code `no-character-sheet`: a warning when a character without a sheet is the `pov` or in the
`cast` of a planned chapter that has no file yet, a note when they only appear in written chapters. `novel.py brief N`
puts a warning at the top for any cast member without a sheet, and includes the whole sheet up to
`card_chars_in_brief`. The app shows the "In one line" text on the card and a Character sheet button that opens the
full sheet.

Folder decides the type: `characters`, `places`, `factions`, `items`, `systems` (power or magic systems,
currencies, ranks), `concepts`.

## Fact files: `facts/NNNN.yaml`

One per chapter, written right after the chapter. Every list is optional. Every id must have a card.

```yaml
chapter: 12
title: The Sword Oath
pov: lin-feng
date: "Year 1, Spring, Day 12"   # in-story date label, free text
day: 102                         # in-story day number; must not go backward unless flashback
location: azure-peak
payoff_type: reversal            # what the chapter delivered (book.yaml `payoff_types`); none/setup = nothing
hook_type: decision              # how it actually ends (book.yaml `hook_types`); lint warns on back-to-back repeats
flashback: false                 # true = skip time-order and dead-character checks
summary: >                       # 80-200 words: what happened and what changed. This is what later
  Lin Feng ...                   # sessions read instead of the chapter, so put the important things in it.

present: [lin-feng, old-wu]      # on the page this chapter
mentioned: [sect-master-qin]     # talked about, not on the page
new: [old-wu]                    # first appearance of these entities

changes:                         # state changes, applied in order
  - {id: lin-feng, field: realm, value: Qi Condensation 3, note: broke through after the pill}
  - {id: lin-feng, field: spirit_stones, delta: -30, note: paid for the pill}
  - {id: old-wu, field: status, value: dead, note: killed by the masked man}
  - {id: lin-feng, field: location, value: azure-peak}
  - {id: lin-feng, field: engine.false_belief, value: some gifts are free}   # what drives them changed

facts:                           # durable details a later chapter could contradict
  - {id: lin-feng, text: Scar across his left palm from the sword oath, pin: true}  # pin = never drops out of briefs
  - {id: azure-peak, text: The main hall has 99 steps}
  - {id: jade-pendant, text: He hides it under his shirt, meaning: the family he lost}   # items: what it stands for now

relationships:                   # the current state of a relationship; a later entry replaces it
  - {a: lin-feng, b: old-wu, value: master and disciple, note: formal bow in front of the hall}

bonds:                           # small shared moments; they make a later loss hurt, and their details get reused
  - {a: lin-feng, b: old-wu, kind: habit, text: Old Wu always pours the first cup for an empty seat}

threads:                         # promises to the reader: mysteries, foreshadowing, Chekhov's guns, vows
  open:
    - {id: jade-pendant, title: What is the jade pendant?, kind: mystery, due: [80, 150], about: [lin-feng]}
  touch:                         # the thread came up again (keeps it from going stale)
    - {id: jade-pendant, note: glowed near the ruins}
  close:
    - {id: jade-pendant, outcome: paid, note: it is a sect key}   # outcome: paid | abandoned | subverted

secrets:                         # who knows what (used to stop characters acting on things they can't know)
  new:
    - {id: wu-identity, text: Old Wu is the former sect master, known_by: [old-wu], about: [old-wu], reader: hidden}
    # reader = what someone who read only the prose knows: hidden | suspects | knows
  learn:
    - {id: wu-identity, who: lin-feng, note: overheard in the bamboo grove}
  reveal:
    - {id: some-secret, note: announced in front of the whole sect}   # now public knowledge
  reader:                        # the reader's state changes without a character learning anything
    - {id: wu-identity, state: suspects, note: he knew the hall's hidden door}

timeline:                        # dated events worth placing (optional; chapter day is used if no day given)
  - {event: Masked man attacks the hall, where: azure-peak, who: [old-wu], day: 102}

quotes:                          # exact lines that must be remembered word for word: oaths, prophecies, promises
  - {who: lin-feng, to: old-wu, text: "I will return your sword within three years.", why: oath}
  # why = oath, vow, promise, prophecy, curse, contract, bet, threat or "last words" keeps the line in every
  # brief forever; anything else (e.g. why: banter) shows only among the 12 newest.
```

The reader counts as knowing a secret once the POV character learns it or it is revealed, unless the same file says
otherwise under `secrets.reader`. `reader` is a reserved id and also works in `known_by` and `learn`. Briefs turn
this into advice: reader knows and someone in the scene doesn't = suspense; someone knows and the reader doesn't =
mystery.

### Rules the ingest step follows

- Reuse ids. Run `novel.py ingest-prep N` first: it lists every known id and spots names it doesn't know.
- A new named entity gets a card (`novel.py new-entity`) in the same step as its fact file.
- Put state in `changes`, durable details in `facts`, and long-range promises in `threads`. Permanent physical
  details (scars, eye colour, missing limbs, birthmarks) get `pin: true`, or go on the card if known from the start. If a later chapter
  could contradict it, it belongs in the fact file.
- `due` is the chapter window in which a thread should pay off. Lint warns once a thread is overdue, and says
  when one has gone quiet for `stale_thread_after` chapters.

## Outline: `outline/arcs.yaml`

```yaml
volumes:
  - {n: 1, title: The Outer Sect}          # chapter range comes from its arcs if not given
arcs:
  - id: entrance-exam
    title: The Entrance Exam
    volume: 1
    chapters: [1, 20]
    goal: Lin Feng gets into the sect against the odds
    beats: [humiliation at the gate, finds the pendant, top of the exam]
    cast: [lin-feng, old-wu]
    promise: The underdog beats the people who mocked him   # optional; shown in briefs
    power_change: Mortal to Qi Condensation 1               # optional; shown in briefs
```

## Chapter plans: `outline/plan.yaml`

```yaml
13:
  pov: lin-feng
  cast: [lin-feng, old-wu]
  beats: [Lin Feng buries Old Wu, finds the letter, swears revenge]
  threads: [jade-pendant]
  notes: Keep it quiet and short; grief, not action.
  goal: Lin Feng wants to give his master a proper burial   # the chapter's contract (all optional)
  payoff_type: reveal          # from book.yaml `payoff_types`
  hook_type: decision          # from book.yaml `hook_types`; rotate them
  seeded_details: [the letter has a second seal]   # plant now, pay off later
  props: [Willow Hill, a cracked inkstone]         # names, places and objects to use instead of invented defaults
  dread: the masked man knows where Mei Ling sleeps   # what the reader should fear by the end
  clash: Mei Ling wants to run, Lin Feng wants to stay; both are right
  turn: Elder Qin hired the masked man             # big turns only
  rejected: [five, predictable, versions, thrown, out]   # kept out of the drafting brief
  rests_on: [{ch: 3, quote: exact words planted there}, {ch: 7, quote: more exact words}]
  loss: {who: lin-feng, lost: mei-ling, kind: betrayal}  # `who` defaults to the pov
  words: 2200                  # overrides words_per_chapter for this chapter in the brief
  side: revenge                # which side of the book's `theme` this chapter argues for (see Quiet story checks)
```

Lint checks the contract: `hook-repeat` (same hook type as the chapter before), `hook-overused` (one type ends 3
of the last 5 chapters), `payoff-drought` (more than `max_chapters_without_payoff` chapters in a row with payoff
`none` or `setup`), unknown types, and `plan-no-contract` (an upcoming plan without goal, payoff_type, hook_type or dread).
A fact file's `payoff_type`/`hook_type` (what was written) wins over the plan's (what was intended).

Story checks: `reader-unrecorded` (a secret with no reader state), `no-engine` (a major character with an incomplete
engine; a warning once they are in an upcoming plan), `loss-unearned` (a planned `loss`, or the death of a `major`
character not tagged `villain`/`antagonist`, with shared moments in fewer than `bonds_before_loss` earlier chapters),
`turn-obvious`, `turn-unplanted`, `turn-quote-missing` and `turn-bad-detail` (a `turn` needs `turn_rejected_ideas`
rejected ideas and `turn_planted_details` exact quotes from earlier chapters), and `reader-no-fear` (the newest
reading diary has no fears). For chapters behind the newest one, turns aren't checked and the rest are only notes.

### Quiet story checks

Four checks that only ever give notes, never warnings or errors. A book that uses none of the fields below gets none.

```yaml
# book.yaml
story_checks: true             # turns on `story-cost` and `story-aftermath` (the button is on Story, Problems)
theme:                         # turns on `story-theme`
  question: Is revenge worth what it costs?
  sides: [revenge, mercy]
```

- `story-cost`: a chapter with payoff `win`, `victory`, `reversal` or `breakthrough`, and no price recorded in it or in
  the 2 chapters after it. A price is a negative `delta`, a planned `loss`, the hook `victory-cost`, or words for a
  loss, an injury, a debt or a lost thing anywhere in the fact file. It waits until those 2 chapters are recorded.
- `story-aftermath`: a death, a loss or an injury (from `changes`, or a planned `loss`) that none of the next 5 chapters
  comes back to. For a death or a loss any later change, fact, bond or mention counts; someone injured is still on
  the page, so for them only words about the wound or a change of the same field count. It waits for those 5 chapters.
- `story-meaning`: an item whose fact entries have a `meaning:`, that comes up in 3 or more chapters and always means
  the same.
- `story-theme`: 10 chapter plans in a row with the same `side:`, or a `side:` that is not one of the theme's sides.

## The cold reader

`novel.py readpack N` writes `briefs/read-NNNN.md`: the last reading diary before N, then only prose (up to
`reader_catch_up_chapters` chapters; of anything older it skipped, only the last words of the newest eight). An old
diary for N moves to `briefs/`. The `cold-reader` agent reads that and nothing else, and writes `reader/NNNN.yaml`: `felt`, `hopes`, `fears`, `expects` (guesses with a confidence),
`questions`, `attached`, `drifted` (exact quotes) and `memory` (its own retelling, carried to the next chapter).
`novel.py reader [N]` shows the diary next to the plan's `dread`, the turns and the hidden secrets.

## Prose audit and reader metrics

`novel.py audit [N | 10-20]` runs the deterministic checks from the research report's checklist (default names,
stock phrases, over-used words, "not X but Y" and fragment patterns, rhythm and density, repeated phrases and
openings across the last 10 chapters, length, markup and assistant leftovers, system boxes per scene). It writes
`briefs/audit-NNNN.md` with quoted sentences and logs its counts to `metrics/chapters.csv` (`--no-log` skips that;
`--file <path>` audits any draft). Flags are a diagnosis for the `line-editor` agent, not quotas.

`metrics/chapters.csv` columns: chapter, published, logged, views, comments, likes, follows, favorites, rating,
judge, words, audit_flags, phrase_per_1k, word_per_1k, contrast_per_1k, fragment_per_1k, sentence_cv, notes. Other
columns are kept. `novel.py metrics` reports retention (views of N / views of N-1), unusual drops, follow
conversion, retention by hook type, comments by payoff type, correlations, and a judge calibration set at 30+.

## Rollup summaries

When an arc's last chapter is written, `novel.py rollup` lists it as due. Write `summaries/arcs/<arc-id>.md`
(300-600 words) from `novel.py rollup --prep <arc-id>`. Do the same for volumes (`summaries/volumes/<n>.md`,
600-1200 words). Arcs longer than about 35 chapters (or chapters with no arc in the outline) also get **chunk rollups**:
once 25 chapters (`chunk_rollup_size`) are older than `summary_window` and no rollup covers them, `rollup` lists
`ch-<start>-<end>`. Write `summaries/chunks/<start>-<end>.md` (200-400 words) from `novel.py rollup --prep ch-0001-0025`.
When the arc ends, its arc rollup is written from its chunk rollups.

Briefs then use the rollups for older parts of the story, so a brief stays about the same size
at chapter 1000 as at chapter 50.
