---
name: novel-chapter
description: The per-chapter loop for writing a long web novel with the novelkit story memory in this Keystone folder - plan the chapter contract, big turns and losses, brief, write, prose audit, line edit, continuity check, cold read, ingest, rollups, and the reader-metrics loop. Use when asked to write, continue, revise, audit or check a chapter, to log reader numbers, to import existing chapters, or to answer a question about the story's canon ("is X alive", "what did Y promise", "who knows Z").
---
# Writing a chapter with novelkit

Everything Claude knows about the story is in `books/<slug>/` and is read with `python novel.py`, run from the project root (this Keystone folder, where `novel.py` is). Never write from memory of earlier sessions: the files are the canon. Format spec: `docs/facts-schema.md`.

## Before anything
**Read `docs/writing-guide.md` in full before planning or writing.** It holds the rules for every book. When the user or a real reader rejects something, add the fix there the same day.

`python novel.py status`. If a brief or pack opens with "⚠ Canon problems", fix those first: the canon it shows is incomplete until then. Fix the things it reports first, in this order: chapters written but not ingested (ingest them), lint errors (`python novel.py lint`), rollups due (see below).

## Which model does what
| Job | Who | Model |
|---|---|---|
| Premise, arcs, turns, losses, chapter contracts | `story-planner` agent, or the main session if it already runs on Fable | Fable |
| Drafting a chapter, or rewriting one from the user's notes | a fresh drafter (see "Drafter" below) | Opus |
| Key chapters | the drafter twice, the second time with `model: "fable"`; the user picks blind (step 4) | Opus and Fable |
| Ingest | `ingester` agent | Sonnet |
| Line edits | a fresh line editor (see "Line editor" below) | Sonnet |
| Span review, cold read | `craft-judge`, `cold-reader` agents | the session's model |
| Continuity | a fresh continuity checker (see "Continuity checker" below) | the session's model |

- The main session runs the loop. It doesn't write chapter prose itself, whatever model it is on: the drafter starts fresh, without the planning talk and the rejected ideas.
- **A key chapter** is the first or last chapter of an arc, one with a `turn` or a `loss`, or a confrontation the arc has been building to. Everything else gets one Opus draft.
- The drafter, the line editor and the continuity checker have no agent file. Start a fresh `general-purpose` agent for each run, with `model` from the table and the matching instructions from "The jobs without an agent file" as its prompt.
- If one of the named agents isn't in the session's agent list, run `general-purpose` with that agent file's instructions (`.claude/agents/<name>.md`) as the prompt and `model` set to the one in the table.
- Keep the same drafting model for the whole book. Changing it changes the voice, so only the user decides that.
- If Fable is out of usage or fails, Opus does its job. If Opus is out, wait or ask the user; never let Sonnet or Haiku draft a chapter silently. Say in the report when a fallback ran.

## Before the first chapter of a book
- Fill in `style.md` (`status` says when it still has "(fill in" placeholders) and put 3-5 varied passages in the target voice into `style/exemplars/` (see its README: the user's own writing, edited chapters of this book, or passages they have rights to; never paste other authors' copyrighted work).
- Add genre staples to `allow:` in `style/audit.yaml` (realm, sigil, qi, mana ...) so the audit doesn't flag them.
- If the user has 10-20 human-written chapters of the genre (.txt/.md), run `python novel.py audit --calibrate <folder>` so the audit limits come from human prose instead of guesses.

- **Character sheets first.** Before anyone is written into a story, their card (`canon/characters/<id>.md`) gets a detailed, extensive character sheet under the headings in `docs/facts-schema.md` (In one line, what they want and fear, who they are, where they don't add up, Temper, how they talk and what they never say, habits, likes and hates, each relationship, would and would never, backstory, how they change, Voice samples). **Write it by `docs/character-sheets.md`**: what each heading has to answer, the lengths, and the tests a sheet passes before anyone uses it. Fable writes the main cast; give each person a different way of talking and a different way of breaking, and keep `outline/cast-contrast.md` (one row per character; make the file if it isn't there) so no two match. This holds for every new character added later. Lint warns (`no-character-sheet`) when a planned chapter's cast has someone without one. The user reads the sheets in the app's Characters tab.
- Give every major character an `engine:` on their card: want, fear, wound, false_belief, and the line they swear never to cross. Set it up so the main characters' wants collide and each of them has a point. The plot's job is to push people towards their line. Ask the user for real moments to draw on (an argument they still replay, something they never said, an odd detail from a bad day) and disguise them: that is material no model can invent.

## Plan the turns and losses (per arc, and again when one comes close)
- **A big turn** (a betrayal, an unmasking, a reversal the arc hangs on) gets `turn`, `rejected` and `rests_on` in its plan entry. First write the five most predictable versions into `rejected`. Then find one that isn't any of them, follows from someone's engine, and rests on at least two lines already on the page: `rests_on: [{ch, quote}]` with the exact words. Lint checks the quotes. If nothing suitable is planted, plant it in the chapters before (`seeded_details`) or choose another turn. Never bend the past to fit.
- **A loss** (a death, betrayal or parting, or a home or object lost) gets `loss: {who, lost, kind}` as early as it is known. Until three earlier chapters show the two sharing a moment (`bonds`), lint warns and each brief asks for one, without saying why.

## Write chapter N
1. **Plan the contract** (Fable: the `story-planner` agent, or the main session if it is on Fable). Everyone in `cast` needs a character sheet on their card first; a new character gets theirs before this entry is written. First answer section 1 of `docs/writing-guide.md` (want, obstacle, loss, choice, three different scenes). For chapters 1-3, check its "first chapters" rules (a personal opponent by chapter 2, a loss before the win, the title's promise on the page by chapter 2 or 3, chapter 1 ends open). For every chapter, look at the last few: never two closed endings in a row (a quiet feeling, a problem solved, the next goal stated), and don't repeat their kind of win, joke or reaction. If `outline/plan.yaml` has no entry for N, write one: pov, cast, `goal` (what the POV character wants this chapter), beats, `dread` (what the reader should be afraid of by the end, for someone they care about), `clash` if two people want opposite things (give both a point), `payoff_type` and `hook_type` (from the lists in book.yaml; rotate hooks, and never go more than `max_chapters_without_payoff` chapters without a payoff), `seeded_details` to plant for later, `props` (the names, places and objects to use, so the draft never invents generic ones; check new names with `novel.py names`), threads to touch, notes. At key turns, draft 3-5 plot options with a rough likelihood each and pick with the user. Agree the plan with the user if they want a say in the plot.
   **What helps a draft most:** plan every scene beat by beat, each beat caused by the last with its reason next to it, and check that a real person would react that way. Give the drafter that plan, the character sheets and, for a rewrite, the reader's own words. Read the result yourself, then give it to one fresh reader who has to say why each person does each thing.
2. **Brief.** `python novel.py brief N`, then read `books/<slug>/briefs/brief-NNNN.md` in full. That file, not memory, is what the chapter must match: style guide, voice examples, the chapter contract and recent chapter shapes, the arc, the story so far, the last chapters word for word, each cast member's state, facts and voice, open threads (overdue and due ones first), secrets (who must NOT know what), what the reader knows (reader knows and a character doesn't: let them watch it coming; the reader doesn't: leave a fair clue and never state it), what drives each character, the moments they have shared, exact quotes, and where we are in time.
3. **Look up anything else** before writing it: `novel.py state <name>`, `novel.py search "<phrase>"`, `novel.py secrets --who <name>`, `novel.py threads -v`, `novel.py names "<new name>"` before inventing any name.
4. **Write.** Once the user has approved the plan, start the drafter (Opus) with the slug, N, the brief's path and the output path `books/<slug>/chapters/NNNN.md`. It writes the chapter in one pass, about `words_per_chapter` words, plus three versions of the opening and the ending, and keeps the best.
   **Key chapter (see the table above): two drafts, and the user picks blind.**
   - Run the drafter twice in parallel on the same brief, once on Opus and once with `model: "fable"`. Don't tell either about the other. Output paths `briefs/draft-NNNN-a.md` and `briefs/draft-NNNN-b.md`; let a coin flip (not habit) decide which model gets which letter, and write the answer to `briefs/draft-key-NNNN.txt`.
   - Run `audit --file` on both, and the understanding test from step 9 on both. A draft that fails is rewritten by its own model before the user sees it.
   - Send both as `.txt` files named only A and B. Don't say which model wrote which, or which one you prefer, until they have picked. Then tell them, and log it in the book's `feedback/draft-picks.md` (chapter, model, their reason). What they liked about the voice goes into `style.md`, without model names.
   - Copy the winner to `chapters/NNNN.md` and go on with step 5. If they like parts of both, the winner's model does the merge. If they reject both, follow section 8 of the writing guide.
5. **Audit.** `python novel.py audit N --no-log`. It writes `briefs/audit-NNNN.md` with quoted sentences (the counts get logged later, from the final text).
6. **Span review.** Run the `craft-judge` agent (job 1) on chapter N. It quotes what the script can't catch, checks the contract and gives a reader-pull score.
   The judge also goes through sections 2 to 6 of `docs/writing-guide.md`, rule by rule. Save its answers in `briefs/checklist-NNNN.md`. Every FAIL is fixed, or answered with a reason, before chapter N+1 is planned.
7. **Line edit.** Start the line editor with the audit report and the span review. It rewrites only the quoted sentences. At most three audit-and-edit rounds per chapter; flags are a diagnosis, not quotas.
8. **Check continuity.** `python novel.py checkpack N`, then start the continuity checker on chapter N (give it the pack path). Its instructions are under "Continuity checker" below. Fix every high and medium finding in the prose.
9. **Cold read.** `python novel.py readpack N`, then run the `cold-reader` agent with only the book folder, the number and the pack path. Never tell it the plot or what you hope for. Then `python novel.py reader N` sets its diary next to the plan:
   - No fears, or none that match the plan's `dread`: the danger isn't on the page, or nobody they care about is in its way. Fix the scene; don't add ominous narration.
   - A coming `turn` is already in "Expects next": change the turn, or mislead them fairly in the chapters before it.
   - Nobody in `attached` for a character about to be lost: they need more `bonds` first.
   - If the user rejects the chapter, follow section 8 of the writing guide: a new scene from a blank page, not a patch. A fresh drafter gets the premise and their complaints word for word, never the rejected draft.
   - After a substantial fix, rebuild the pack and run a fresh cold reader once. The diary is a model's guess at a reader, so real comments outrank it.
   - **Understanding test (must pass before the user sees the chapter).** Give the bare chapter text, and nothing else, to two fresh `general-purpose` agents (one `haiku`, one `sonnet`). Never ask whether they liked it. Ask: what happened in order; who wants what; who is against them and why; what goes wrong if they fail; why they don't do the obvious thing; what the main character chose and what changed; which world rules they learned and whether they saw, were told or had to work out each one; every line they read twice, quoted; what they want to know next. Tell them to write "not clear" instead of guessing.
   - Grade the answers yourself against the plan. It fails if either reader gets the events, the goal, the danger or the choice wrong or "not clear", or had to work out a rule the scene depends on from hints. A mystery the plan leaves open on purpose is fine. Fix the scene and test with new readers.
10. **Human pass.** Send the chapter as a plain `.txt` file (with `SendUserFile` if the session has it, otherwise give its path), not pasted into chat. Tell the user which spans matter most for their own edit: the opening, the ending, any reversal or emotional peak. Their edits beat any model's. Then, on the final text, run `python novel.py audit N` (without `--no-log`: this logs the counts readers will actually see) and `python novel.py metrics log N --judge <the craft-judge score>`.
11. **Ingest.** Run the `ingester` agent on chapter N. Then `python novel.py lint --chapter N` yourself: it must show no errors. Skim `facts/NNNN.yaml`: if the summary misses something important, add it, and check `payoff_type`/`hook_type` say what the chapter actually did, every new secret has a `reader` state (if the cold reader guessed it, that is `suspects` or `knows`), and the `bonds` are real moments. This file is the chapter's memory from now on.
12. **Rollups.** If `status` or `lint` says a rollup is due: `python novel.py rollup --prep <key>` (an arc id, `vol-<n>` or `ch-<start>-<end>`), read the prep file, and write the file it names: chunk 200-400 words, arc 300-600, volume 600-1200. Order: chunks, then arcs, then volumes.
13. Tell the user where things stand: last chapter done, what's next, open decisions. A later session finds the first two with `python novel.py status`; put a decision that is still open in the `notes` of the chapter it affects, in `outline/plan.yaml`.

Several chapters in one session: repeat 2-12 for each. Never brief chapter N+1 before chapter N is ingested.

## The jobs without an agent file
Give the text below as the prompt, with the slug, the chapter number and the paths filled in. Each run is a fresh agent.

### Drafter
- You write one chapter of a long web serial, in the voice of the book. The plan is made and approved; your job is the prose.
- First read in full: the brief (it is the canon, match it exactly), the character sheet of everyone in the scene (`canon/characters/<id>.md`) and `docs/writing-guide.md`. If someone in the cast has no sheet, stop and say so. Don't open `outline/`, `briefs/rejected/`, `feedback/`, `reader/` or another draft of this chapter: old ideas leak into new prose.
- If a fact is missing, look it up (`state <name>`, `search "<phrase>"`, `secrets --who <name>`). If it isn't there, stop and say what is missing. Never invent canon. Check any new name with `names "<name>"`.
- Before a conversation, settle for each person what they feel and won't say, the ordinary thing they talk about instead, and what they know that the other doesn't. Every spoken line comes from its speaker's sheet. For each beat, ask what a real person of that age would do in the first second.
- Deliver the whole contract: the goal, the choice and its cost, the payoff, the dread as a danger to someone, the hook, the seeded details. Use the plan's props and names. Keep to the length in the contract.
- Write the chapter in one pass, then two more versions of the opening and the closing (about 300 words each). Keep the best of each three and save the rest in `briefs/alternates-<output file's name>`.
- Go through sections 2 to 6 of the guide against your own text and fix what fails. Then read it once as a tired reader on a phone and fix every line that has to be read twice.
- Rewriting from notes: if they are about character, dialogue, meaning or the hook, start the scene from a blank page. If they are about certain lines, change those and leave the rest. Keep what the user said they liked.
- Output: plain text with only `title:` in the frontmatter, at the path given. Write nothing else except the alternates. Don't audit, edit the plan or ingest. Report the path, the word count, what in the contract you couldn't deliver, which rules you had to fix or couldn't meet, and any new name, place or fact.

### Line editor
- An audit script and a span reviewer quoted the sentences that read like stock AI prose. Fix those sentences and nothing else, plus a neighbouring one when a fix needs it.
- First read `style.md`, the files in `style/exemplars/` (not the README), section 5 of `docs/writing-guide.md`, the audit report, the span review and the whole chapter. Note the first report's counts: a new audit overwrites it.
- Replace a stock phrase with the specific thing this scene has, or cut it. Cut an emotion that is named after it was shown, and any line where the narrator says that a moment matters. No em dashes at all: a comma, a period or a new sentence, and a plain hyphen for cut-off speech.
- Join, don't chop: never more than two short sentences in a row in narration, no chains of "and", no detail hung on the end, no comma splices, no noticeable word twice close by. Don't add similes, or new stock phrases.
- Keep every fact, name, number, event and the meaning of every line of dialogue. If a fix seems to need a plot change, list it instead. Keep the length within about 5%.
- Then run `python novel.py --book <slug> audit N --no-log` and compare. One more round if something you touched is still flagged, then stop. Report how many sentences you changed, which flags went down, what you left alone and why, and any plot or canon problem you saw.

### Continuity checker
- You are a strict, read-only continuity editor. You find contradictions and report them; you never edit.
- Read the pack `books/<slug>/briefs/check-NNNN.md` (canon as it stood at the end of chapter N-1), `style.md` and chapter N in full. If you need more, search `facts/` and `chapters/`, but use only hits from chapters before N. If the pack starts with "Canon problems", say that the check is incomplete until those are fixed.
- Check: dead or absent people who act; rank, injuries, possessions, money, titles and allegiances that don't match or change without a cause; places, travel times and the day count; people who act on secrets they haven't learned, and narration that gives away a secret the reader shouldn't have yet; looks, ages, family, abilities and their limits, world rules, numbers, names; relationships and voices that don't fit the cards; oaths and promises quoted wrong; payoffs that don't match how the thread was set up; the hard rules in `style.md`; an opening that doesn't follow on from the last lines of chapter N-1.
- Staging: follow each person through the chapter (where they stand, what they hold, who is touching whom) and report anyone or anything that jumps, vanishes or is in two places.
- Report **PASS** or **NEEDS FIXES** first. Then each problem: severity (high = a reader will notice, medium = likely to cause a contradiction later, low = nitpick), the quote from chapter N, the canon it contradicts with its chapter, and a one-line fix. Only real problems, no style opinions, no praise.

## After publishing: the reader loop
- About 7 days after a chapter goes up, log it: `python novel.py metrics log N --views ... --comments ... --follows ...`, or import a CSV with a chapter column (`novel.py metrics import stats.csv`). Log every chapter at the same age.
- `python novel.py metrics` (newest 30 rows on screen, full table in `briefs/metrics.md`) shows retention per chapter, marks unusual drops (read the chapter *before* a drop: its ending lost them), groups retention by hook type and comments by payoff type, and correlates audit counts and judge scores with retention.
- Every 15-30 chapters, run `craft-judge` (job 2) blind and pairwise, both orders, comparing this arc's chapters against the best-performing earlier ones.
- After 30+ chapters with reader numbers, `metrics` lists a judge calibration set. Check the judge ranks those the way readers did; where it doesn't, rewrite the score anchors in `.claude/agents/craft-judge.md`, and move what readers rewarded into `style.md` and the plan template. That is the only "training on feedback" available.
- Royal Road and most platforms require an AI-Assisted or AI-Generated tag; the audit exists to make chapters better for readers, never to hide AI use.

## Experiments
`python novel.py audit --file <draft>` audits any text without logging it: use it for model bake-offs (same brief, different drafting models) and style-prompt comparisons, scored per 1,000 words alongside a blind `craft-judge` comparison.

## Importing chapters that already exist
Put them in `chapters/` as `0001.md`, `0002.md`, ... Make cards for the main cast first, so ids are settled, and write `outline/arcs.yaml` if the arcs are known. Then run the `ingester` agent on batches of about 10 chapters **one batch at a time, in order** (each chapter depends on the canon before it). After each batch: `novel.py lint`, fix the errors, and write any rollups that are due before the next batch.

## Revising an old chapter
Look canon up as it stood before that chapter: `state <name> --at K-1`, `secrets --who <name> --at K-1`, `threads --at K-1` (plain `state` shows later chapters too, which chapter K can't know). `checkpack K` already does this. Edit the prose (a few lines here; a whole scene goes to a fresh drafter with the checkpack as its brief), then re-run the ingester on that chapter only (it updates the existing fact file), then `python novel.py lint` for the whole book: a change early on can break later chapters (a character who now dies earlier, a secret learned later). Fix or re-ingest the chapters it flags.

## Answering canon questions
Use the CLI, never memory: `state <name> [--at N]`, `who [--status dead] [--at N]`, `threads [--state overdue]`, `secrets --who <name>` (or `--who reader`), `timeline --days`, `history --field <field>`, `search "<words>"`. Quote the chapter numbers in the answer.

## For the user
`python novel.py view` writes `books/<slug>/bible.html`, a story bible with an "as of chapter" slider. Offer it when they want to browse the canon.
