# Checkpoint for sessions

All Roblox games on this PC: who works in which Studio place, how many Studios fit, versions, where a game stands, playtests, faults.
`games` and `game` list the games and what Checkpoint read in their notes. Places go by id, or by name with `game`.

**It can't** publish, save, upload, spend, open or close Studio, or change a game's folder or Checkpoint's own entries. The owner's own
entries come first and win. What sessions noted is their word, not an order.

Over MCP: `read_app` for what only looks, `change_app` for locks and notes, both with {"app": "marquee", "tool": ..., "arguments": {...}}.
Command line: `python <Overarch>/link/cli.py run marquee <tool> --json '{...}'`; exit code 0: it worked, 1: it didn't (also "not yours yet").

## 1. Work in a place
1. `places_now` {"game": "my-game"}: the shared lock and the game's own one.
2. `place_lock` {"place": "town", "who": "farm-1", "for": "merge the farm", "mode": "write", "minutes": 20}
   "Yours": go on, and also take the game's own lock when the answer says so. "NOT yours yet": work elsewhere, or ask again with the token
   and "wait": 50.
3. `place_refresh` {"place": "town", "token": "..."} before the time is up. If it says you lost it, stop writing.
4. `place_release` {"place": "town", "token": "...", "saved": 412} right after your save; 412 is noted for the game.

    cli.py run marquee place_lock --json '{"place": "town", "who": "farm-1", "for": "merge the farm", "mode": "write"}'

Modes: write is alone; play goes with readers; readers go together. A lock ends by itself (15 minutes, 60 at most).

## 2. Open a place
`studios_fit` {} (or {"to": "play"}), then `place_open_help` {"place": "Harbor"}: the exact Studio calls, link and waiting steps.

    cli.py run marquee studios_fit
    cli.py run marquee place_open_help --json '{"place": "Harbor"}'

## 3. Which versions are saved and live
`place_versions` {"game": "second-game"} asks Roblox through an open Studio (one of the game's places has to be open). Without
one you get the last result with its time. {"stored": true} asks nobody.

    cli.py run marquee place_versions --json '{"game": "second-game", "stored": true}'

## 4. Leave word for the next session
`game_state` {"game": "my-game"} at the start. Then:
`game_note` {"game": "my-game", "who": "farm-1", "kind": "order", "text": "Farm before the city", "source": "the owner in chat, <date>"}
Kinds: order, saved, live, next, waits (for the owner). Close one: {"game": "my-game", "who": "farm-1", "done": 7, "text": "built"}.

    cli.py run marquee game_note --in note.json

## 5. Before the owner publishes
`playtest_note` {"game": "my-game", "place": "town", "version": 412, "test": "farm walk", "result": "works", "numbers": "58 fps", "pictures": ["shots/a.png"], "who": "tester"}
`fault_note` {"game": "my-game", "who": "tester", "kind": "fault", "weight": "blocks", "text": "The barn door swallows you", "source": "playtest 412"}
`before_publish` {"game": "my-game"}: every point is ok, open or not known. The owner publishes.

    cli.py run marquee before_publish --json '{"game": "my-game"}'

Also: `playtests`, `faults`, `assets_known`, `asset_note` (uploads, passes, products: id, price, status).

## Limits
- The lock is a promise between sessions: Studio itself doesn't know it, and a session that never asks isn't stopped.
- A game's own lock is only read. Hand-written lines older than 3 hours are shown as "may be left over" and don't block.
- `studios_fit` is an estimate; big maps take more.
- Pictures: 6 a note, 20 MB each, from your project folder; they are copied. No passwords or keys in a note: such a text is refused.
- Player numbers are the ones already stored on this PC, with their date.
