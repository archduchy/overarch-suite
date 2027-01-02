# Keystone: the owner's novels

Over MCP: `read_app` for everything that only looks, `change_app` for `suggest`, both with {"app": "keystone", "tool": ..., "arguments": {...}}.
Command line: `python <Overarch>/link/cli.py run keystone <tool> --json '{...}'`, or `--in job.json` for long text.
Every tool takes `book`; `books` lists them. Long answers come in pages: `page`.

## Can't
- **No tool changes a chapter.** Your wording goes to the owner as a suggestion; the owner accepts or rejects it in Keystone. Writing a chapter is the owner's order in a session of its own, by the rules in Keystone's CLAUDE.md, not a tool here.
- Notes are the owner's: read them, never tick them off.
- `find_scene` and `check_contradictions` compare words and noted facts. They don't understand the story. Read the places they name before you say something is wrong.
- What nobody noted in a chapter's fact file is missing in `knows`, `threads`, `secrets` and `timeline`. The answers say which chapters have none.
- No posting, no publishing, and nothing that hides the use of AI from a platform.

## Reading little
1. `status`, then `chapter {"book": "b", "chapter": 12}`: the map of a chapter: scenes with paragraph numbers, who is there, what changes, threads, events, secrets.
2. `chapter {"book": "b", "chapter": 12, "scene": 2}` or `"paragraphs": "14-30"`: only that text. ¶ numbers count every block, scene breaks and boxes too, as in Keystone's audit.
3. One person or thing: `entity`. Everybody at a point in time: `who`. Also `threads`, `secrets`, `timeline`, `search` (exact words), each with `at` or `chapters`.

## Finding a scene
`find_scene {"book": "b", "about": "the argument about the map in the rain", "who": ["Mira"], "chapters": "1-20"}`
Plain words for what happens work best. You get up to 8 candidates with their best line and why they fit. None right: other words, or fewer.

## Before you write
- `knows {"book": "b", "who": "Mira", "at": 11}`: what Mira knows, since when, with the line, and what Mira does NOT know. `{"secret": "hidden-map"}`: who knows this one.
- `style {"book": "b"}`: the style rules. `style {"book": "b", "file": "draft.md"}`, or `text` or `chapter`: worn phrases, repeated openings, rhythm, banned names, each with its lines. It measures habits of wording; it is no judge of whether the text is good, and point of view and tense you have to read for.

## Checking
- `check_contradictions {"book": "b", "chapters": "10-"}`: both places quoted; `who` for one person. `text: false` leaves the chapters' text out and is quicker.
- `lint`: the whole fact check of Keystone, also about files and plans.
- `versions {"book": "b", "chapter": 3}`, then `compare_versions {"book": "b", "chapter": 3, "a": "d:draft-0003.md", "b": "cur"}`: only the paragraphs that differ.

## Notes and suggestions
1. `notes {"book": "b"}`: what the owner marked and wants changed, with chapter and ¶. `which`: open, done, all.
2. Put your answer on the list (Keystone › Findings), one entry per line:
   `suggest {"book": "b", "chapter": 2, "by": "editor", "items": [{"quote": "her hands shook", "instead": "the map rattled in her hands", "why": "your note: too usual"}]}`
   `quote` word for word from the chapter, or `paragraph` with its number. `kind`: wording, continuity, cut, add, question, note. `dry_run: true` only shows it. If one line isn't in the chapter, nothing is put on the list.
3. `suggestions {"book": "b", "which": "rejected"}`: what became of them, with the owner's reason. A rejected one is not suggested again: `suggest` refuses it.
Few and good: the owner reads every one.

## Only in the window
- **Text and cards:** editing a chapter or story card, split and join, versions: go back to one, Replace, spelling fixes, bringing in a book or a new novel.
- **The owner's say:** notes on lines, Accept and Reject, ignoring a problem, the rework list, rules for the style file.
- **Planning:** the plan board, chapter plans, arcs and volumes, ideas and scene bank, promises and payoffs, subplots, tension by hand.
- **World:** portraits, map, families and factions, items and debts, travel, story calendar, names and power. What the chapters' fact files hold of
  it, `entity`, `who`, `threads`, `secrets` and `timeline` read too.
- **Publish and readers:** schedule, release and author notes, platform-ready files (DOCX, TXT), covers, comments, test readers, launch plan, reader
  numbers, market and rivals. No tool reads these.
- **Claude jobs** started from Keystone (Ask the book, Audit, Write the next chapter), saved prompts.
- Listening, bookmarks, writing timer and goals, phone access, backups, moving to a new PC, Settings.
