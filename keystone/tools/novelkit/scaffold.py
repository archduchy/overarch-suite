"""Creating books and canon cards from templates."""
from __future__ import annotations

import re
from pathlib import Path

import yaml

from .book import BOOKS_DIR, TYPE_DIRS, Book, BookError
from .model import ENGINE_KEYS, READER

ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")

BOOK_YAML = """\
title: {title}
genre: {genre}
pov: third person limited      # whose eyes, how close
tense: past
words_per_chapter: 1350        # ordinary chapters 1,200-1,500; chapter 1 up to ~1,600; intense ones set words: in plan.yaml, max ~1,800 (docs/writing-guide.md section 7)

# Brief settings (how much context `novel.py brief` packs in)
recent_full_chapters: 2        # previous chapters included word for word
summary_window: 10             # newest chapter summaries always shown
max_chapter_summaries: 60      # cap when arc rollups are missing
history_in_brief: 6            # recent state changes per cast member
facts_in_brief: 20             # established facts per cast member
card_chars_in_brief: 14000

# Lint settings
stale_thread_after: 60         # chapters without a mention before a thread counts as stale
stale_character_after: 150     # chapters off-page before a `major` character is flagged
due_soon_window: 10
chunk_rollup_size: 25          # long or unplanned arcs get a rollup every this many chapters
lint_ignore: []                # issue codes, or code:chapter:ref keys, to silence

# Craft settings
hook_types: [reveal, decision, threat, question, cliffhanger, withheld, victory-cost, quiet]
payoff_types: [breakthrough, reversal, reveal, victory, reward, bond, comic, setup, none]
max_chapters_without_payoff: 3 # planned chapters in a row with payoff none/setup before lint warns
exemplar_chars_in_brief: 12000

# Story settings (suspense, earned losses, big turns)
bonds_before_loss: 3           # chapters with a shared moment before a planned loss or a major death is earned
turn_rejected_ideas: 5         # obvious ideas to throw out before a planned `turn`
turn_planted_details: 2        # earlier details (chapter + exact quote) a `turn` must rest on
reader_catch_up_chapters: 6    # most chapters of prose the cold reader gets at once
length_tolerance: 0.2          # audit flags chapters outside words_per_chapter ± 20%
"""

STYLE_MD = """\
# Style guide: {title}

This file goes at the top of every brief. It says what the prose should do; `novel.py audit` catches tics after
drafting, so lists of banned words don't belong here. Replace every "(fill in" line, then put 3-5 passages in the
target voice into style/exemplars/. The rules for every book are in docs/writing-guide.md: read that first; this file
adds what is special about this book.

## Genre promise
- (fill in: one sentence on what readers come back for, e.g. "Visible power growth that is earned and always costs
  something.")

## Voice
- Narration: (fill in: e.g. close third on the POV character, dry humour, plain modern English)
- The narrator sees what the POV character sees and notices what they would notice.
- Each speaker sounds like the Voice section of their card.

## Rhythm and layout
- Vary sentence length with the action: long sentences carry motion, short ones land beats.
- Most paragraphs are one to three sentences, for phone readers. Each speaker's line gets its own paragraph.
- Plain text only: no markdown headings, bold or HTML in the chapter.

## Figures of speech and emotion
- In narration, say what you mean. Keep a figure of speech only when it does work a literal phrase cannot, use at
  most one per beat, and give each idea one image.
- Emotion shows through what characters do, say and notice. Leave naming the feeling, and deciding that a moment
  matters, to the reader.
- What drives a character (their want, fear, wound, false belief) is never said outright. It shows in what they
  choose, avoid and get wrong.

## Chapter shape
- Open in scene on a live problem within the first 100 words. Backstory comes in small pieces, when it is needed.
- Every chapter delivers something (the plan's `payoff_type`): a gain, a reveal, a reversal, a win at a cost, a
  shift between characters.
- A reversal is set up by details planted earlier, lands in a sentence or a paragraph, is won by logic, cost or a
  rule, and is followed by other people's reactions while the protagonist stays calm.
- The chapter ends the way the plan's `hook_type` says. Hook types rotate; back-to-back cliffhangers tire readers, and so do
  two closed endings in a row (a quiet feeling, a problem solved, the next goal stated).
- First chapters: a personal opponent on the page by chapter 2, the title's promise delivered by chapter 2 or 3, chapter 1
  ends open (`docs/writing-guide.md` section 2).
- Length: about `words_per_chapter` words (book.yaml).
- No em dashes. Use a comma or a period, and a plain hyphen when someone is cut off ("before you-").

## System boxes (LitRPG; delete this section if the story has none)
- A status or system box appears only at a meaningful moment and shows only the stats that changed or matter now.
- One consistent format, e.g. [Skill gained: Iron Skin (Lv 1)]. Numbers match the canon in the brief.

## Names
- Use the names, places and objects the plan gives. Check any new name with `novel.py names` first.

## Content
- Violence, cruelty and moral greyness are fine when the story needs them. Intimate scenes cut away before anything
  explicit, and everyone in a romantic or sexual context is clearly an adult.

## Hard rules (never break)
- (fill in: e.g. Magic always costs something visible.)

## Words and spellings
- (fill in: terms of art, capitalisation, honorifics, rank and realm names)
"""

EXEMPLARS_README = """\
# Voice examples

Put 3-5 passages here (one per .md file, 300-1,000 words each) written in the voice this book should have. Every
brief includes them after the style guide (capped by `exemplar_chars_in_brief` in book.yaml), so they are the
strongest steer on prose Claude gets. Examples beat descriptions, and varied examples beat similar ones: pick a
fight, a quiet conversation, a reveal, a funny moment.

Best sources, in order: your own writing; chapters of this book you have edited until they sound right; passages
you have the rights to use. Don't paste other authors' copyrighted work here. Instead, describe what an admired
author does (sentence length, how they handle action, what they leave out) in a file named `notes.md`.

This README is not included in briefs.
"""

AUDIT_YAML = """\
# Settings for `novel.py audit`. Everything is optional; see tools/novelkit/audit.py for the checks.
# Genre words the audit should never flag (e.g. realm, sigil, qi, mana, obsidian):
allow: []
# Extra regexes to flag as filler phrases, and extra words to count:
extra_phrases: []
extra_words: []
# Extra default-sounding names to flag (canon names are never flagged):
names: []
# How dialogue is quoted: auto (decide per chapter), double ("..."), or single ('...', British style):
dialogue_quotes: auto
# Per-1,000-word limits that override the built-ins and the human baseline, e.g.
# limits: {fragments: 12, phrase-body: 1.0, word:nod: 2.0}
limits: {}
# To set limits from real human prose: put 10-20 human-written chapters of your genre (.txt or .md) in a folder
# and run `novel.py audit --calibrate <folder>`. It writes style/audit-baseline.yaml.
"""

ARCS_YAML = """\
# Volumes and arcs. An arc's `chapters` is [first, last]. See docs/facts-schema.md.
volumes: []
#  - {n: 1, title: The Outer Sect}
arcs: []
#  - id: entrance-exam
#    title: The Entrance Exam
#    volume: 1
#    chapters: [1, 20]
#    goal: The hero gets into the sect against the odds
#    beats: [humiliation at the gate, finds the pendant, top of the exam]
#    cast: [hero-id]
"""

PLAN_YAML = """\
# Per-chapter plans (the chapter's contract). `novel.py brief N` puts the plan and its cast into the brief.
# hook_type and payoff_type come from the lists in book.yaml; lint warns when hooks repeat back to back or when
# too many chapters in a row deliver nothing.
# 1:
#   pov: hero-id
#   cast: [hero-id, mentor-id]
#   goal: what the POV character wants in this chapter
#   beats: [opening image on a live problem, the turn, the payoff, the hook]
#   dread: what the reader should be afraid of by the end
#   clash: who wants what against whom, and why each of them has a point
#   payoff_type: reversal
#   hook_type: decision
#   seeded_details: [a detail to plant now that pays off later]
#   props: [names, places and objects to use, so the draft never invents generic ones]
#   threads: []
#   notes: ""
# Only for a big turn (lint checks all three; `rejected` never reaches the drafting brief):
#   turn: what actually happens
#   rejected: [the five most predictable versions, thrown out]
#   rests_on: [{ch: 3, quote: exact words planted there}, {ch: 7, quote: exact words planted there}]
# Only for a loss (death, betrayal, parting, a home or an object): earlier chapters need shared `bonds` first
#   loss: {who: hero-id, lost: mentor-id, kind: death}
"""

CARD = """\
---
{front}---
## In one line
(who they are in a sentence a stranger would get)

## Appearance
(what you see first; one detail that is theirs alone)

## What they want, and what scares them
(the want they'd admit, the want they wouldn't, what they want from the others in their first scene, and the fear under it all)

## What they're hiding
(a fact, who could find it out, and what happens to them if it comes out)

## Who they are
(how they carry themselves; what they'd be like to sit across from)

## Where they don't add up
(the contradictions that make them a person, not a type)

## What they're good at
(the skill they can win a scene with, and how they get it wrong)

## Temper
(normal: how they are on an ordinary day; what sets them off; what it looks like when it does; after: how they come down)

## How they talk
(sentence length, words they use, what they never say, how they say no)

## Body and habits
(what their hands do, how they sit, what they do when nervous)

## Small likes and hates
(food, weather, objects, pet peeves)

## With other people
(one entry for each other main character: their history, what they want from them, what they won't say to them)

## They would, and they would never
(three things they would do under pressure; three they never would)

## Backstory
(only what still shapes them today)

## How they change
(what could move them, and the first sign)

## Voice
(sample lines to learn the sound from, not to be copied into chapters)
"""

PLACE_CARD = """\
---
{front}---
## Description

## Who is here

## Rules and details

## Notes
"""


def new_book(slug: str, title: str, genre: str = "", books: Path | None = None) -> Path:
    if not ID_RE.match(slug):
        raise BookError("book slug must be lowercase-with-dashes, e.g. my-novel")
    path = (books or BOOKS_DIR) / slug
    if path.exists():
        raise BookError(f"{path} already exists")
    for d in ["chapters", "facts", "outline", "summaries/arcs", "summaries/volumes", "summaries/chunks", "briefs",
              *[f"canon/{x}" for x in TYPE_DIRS.values()]]:
        (path / d).mkdir(parents=True, exist_ok=True)
    q = lambda s: yaml.safe_dump(s, allow_unicode=True, default_style='"').strip()  # noqa: E731
    (path / "book.yaml").write_text(BOOK_YAML.format(title=q(title), genre=q(genre)), encoding="utf-8")
    (path / "style.md").write_text(STYLE_MD.format(title=title), encoding="utf-8")
    (path / "style" / "exemplars").mkdir(parents=True, exist_ok=True)
    (path / "style" / "exemplars" / "README.md").write_text(EXEMPLARS_README, encoding="utf-8")
    (path / "style" / "audit.yaml").write_text(AUDIT_YAML, encoding="utf-8")
    (path / "outline" / "arcs.yaml").write_text(ARCS_YAML, encoding="utf-8")
    (path / "outline" / "plan.yaml").write_text(PLAN_YAML, encoding="utf-8")
    return path


def new_entity(book: Book, etype: str, eid: str, name: str, aliases: list[str], tags: list[str]) -> Path:
    if not ID_RE.match(eid):
        raise BookError("id must be lowercase-with-dashes, e.g. lin-feng")
    if eid in book.entities():
        raise BookError(f"id '{eid}' already exists: {book.entities()[eid]['path']}")
    if eid == READER:
        raise BookError("the id 'reader' is reserved for the audience; pick another id")
    folder = book.canon_dir / TYPE_DIRS[etype]
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{eid}.md"
    front: dict = {"id": eid, "name": name, "aliases": aliases, "tags": tags}
    front["initial"] = {"status": "alive"} if etype == "character" else {}
    if etype == "character":
        front["engine"] = {k: "" for k in ENGINE_KEYS}
    text = yaml.safe_dump(front, allow_unicode=True, sort_keys=False, default_flow_style=None)
    tpl = CARD if etype == "character" else PLACE_CARD
    path.write_text(tpl.format(front=text), encoding="utf-8")
    return path
