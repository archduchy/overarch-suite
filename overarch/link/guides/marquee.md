# Checkpoint for sessions

All Roblox games on this PC: who works in which Studio place, how many Studios fit, versions, where a game stands, playtests, faults.
`games` and `game` list the games, when each was last worked on, and what Checkpoint read in their notes. Places go by id, or by name with `game`.
Checkpoint reads the notes only while it is open. When a note is newer than that reading, or a `PAUSED.md` lies in the game's folder, the answer
says so: read that file before you start anything.

**It can't** publish, save, upload, spend, open or close Studio, or change a game's folder or Checkpoint's own entries. The owner's own
entries come first and win. What sessions noted is their word, not an order.

Over MCP: `read_app` for what only looks, `change_app` for locks and notes, both with {"app": "marquee", "tool": ..., "arguments": {...}}.
Command line: `python <Overarch>/link/cli.py run marquee <tool> --json '{...}'`; exit code 0: it worked, 1: it didn't (also "not yours yet").

## 1. Work in a place
1. `places_now` {"game": "my-game"}: the shared lock and the game's own one.
2. `place_lock` {"place": "Harbour", "who": "ann", "for": "merge the farm", "mode": "write", "minutes": 20}
   "Yours": go on, and also take the game's own lock when the answer says so. "NOT yours yet": work elsewhere, or ask again with the token
   and "wait": 50.
3. `place_refresh` {"place": "Harbour", "token": "..."} before the time is up. If it says you lost it, stop writing.
4. `place_release` {"place": "Harbour", "token": "...", "saved": 412} right after your save; 412 is noted for the game.

    cli.py run marquee place_lock --json '{"place": "Harbour", "who": "ann", "for": "merge the farm", "mode": "write"}'

Modes: write is alone; play goes with readers; readers go together. A lock ends by itself (15 minutes, 60 at most).

## 2. Open a place
`studios_fit` {} (or {"to": "play"}), then `place_open_help` {"place": "Harbour"}: the exact Studio calls, link and waiting steps.

    cli.py run marquee studios_fit
    cli.py run marquee place_open_help --json '{"place": "Harbour"}'

## 3. Which versions are saved and live
`place_versions` {"game": "my-game"} asks Roblox through an open Studio (one of the game's places has to be open). Without
one you get the last result with its time. {"stored": true} asks nobody.

    cli.py run marquee place_versions --json '{"game": "my-game", "stored": true}'

## 4. Leave word for the next session
`game_state` {"game": "my-game"} at the start. Then:
`game_note` {"game": "my-game", "who": "ann", "kind": "order", "text": "Farm before the city", "source": "the owner in chat, <date>"}
Kinds: order, saved, live, next, waits (for the owner). Close one: {"game": "my-game", "who": "ann", "done": 7, "text": "built"}.

    cli.py run marquee game_note --in note.json

## 5. Before the owner publishes
`playtest_note` {"game": "my-game", "place": "Harbour", "version": 412, "test": "farm walk", "result": "works", "numbers": "58 fps", "pictures": ["shots/a.png"], "who": "tester"}
`fault_note` {"game": "my-game", "who": "tester", "kind": "fault", "weight": "blocks", "text": "The barn door swallows you", "source": "playtest 412"}
`before_publish` {"game": "my-game"}: every point is ok, open or not known. The owner publishes.

    cli.py run marquee before_publish --json '{"game": "my-game"}'

Also, each for one `game`: `playtests`, `faults`, `assets_known`, `asset_note` (uploads, passes, products: id, price, status).

**Sections 6 to 9: copies, equal places, map pictures, scripted matches.** Where Studio is needed these write a Luau file and the exact
calls; you run them, under the place's lock. Files you give (saved places, answers, pictures) have to be in your project folder. Studio
answers and pictures that Claude Code saved by itself lie in its own folder: copy them out first. A project with `tools/studio_call.py` runs
a Luau file without retyping it.

## 6. A copy of all scripts per save
From a saved file (Studio: File, Download a copy; or a backup of the game):

    cli.py run marquee copy_keep --json '{"place": "Harbour", "who": "ann", "file": "backups/harbour_v558.rbxl"}'

`_v558` in the name is taken as the version. Without a file: `copy_steps` {"place": "..."} writes the Luau for the list; run it, write each
answer to a file, `copy_keep` with `pieces`. It says which texts are still missing and writes the Luau for only these.

- `copy_changes` {"place": "..."}: the newest copy against the live version (or `since`: a version, or "#3" for copy 3). Lines go into a .diff.
- `copy_search` {"find": "SaveData", "place": "...", "every": true}: in which saves a line stands. Without `place`: all newest copies.
- `copy_script` {"place": "...", "script": "Client/MainMenu", "history": true}: one script as a file, and when it changed.
- `copy_back` {"place": "...", "scripts": ["..."], "copy": "558"}: the old texts as files and `put-back.luau`. As written it only checks. With
  WRITE = true it changes only scripts that still are what the newest copy says. Scripts that were added since stay where they are.
  Ctrl+Z in Studio does not undo texts: to undo it, `copy_back` to the copy from before (`now` is then the newest).

"Live" needs `place_versions` once and a copy of that version.

## 7. Places that should be the same
    cli.py run marquee same_check --json '{"game": "my-game"}'

Scripts and settings (services, Lighting and its effects, StarterPlayer, SoundService and so on, attributes too) of all places that have a copy. No place has to be open.
What may differ is written down once, with the reason: `same_rule` {"game": "my-game", "who": "ann", "kind": "setting", "pattern": "Lighting*",
"why": "each map has its own light"}. `same_rules` shows the list. The answer counts what was allowed and names places without a copy.

## 8. Before and after pictures of a map
1. `view_camera` once per place: names, where each camera stands and what it looks at. `view_list` shows them, and a Luau line that reads the present camera.
2. `view_shoot` {"place": "...", "who": "ann", "version": 412}: the steps for this set. `codes-on.luau` puts a small black and white code in front of every
   camera; take one picture per message; `codes-off.luau` takes the codes away. The codes are never saved with the place.
3. `view_take`: reads the code in each picture. A picture that shows the camera before is filed under the camera it really shows, one that didn't
   change is refused, and what is missing is named; `view_shoot` with `again` gives the steps for these.
4. `view_compare` {"place": "..."}: every camera before, after and marked, most changed first.

In a playtest use `"in": "play"`: one Luau file per camera holds the view.

## 9. A scripted match
    cli.py run marquee match_start --json '{"place": "...", "who": "ann", "file": "plans/farm.json", "version": 412}'

A plan:

    {"name": "Farm walk", "measures": [{"name": "speed", "value": "human.WalkSpeed", "every": 0.5}],
     "steps": [{"do": "wait", "seconds": 3},
               {"do": "check", "about": "full health", "value": "human.Health", "is": ">=", "want": 100},
               {"do": "keys", "keys": ["W down", "wait 1500", "W up", "E"]},
               {"do": "until", "about": "the shop opens", "when": "player.PlayerGui.Shop.Enabled", "side": "client", "seconds": 5},
               {"do": "photo", "about": "in the shop"}]}

Known in every expression: player, character, human, root, game, workspace. `side` is server or client. steps.txt has every call in order. Then `match_result` with the
answers and photos: ok, failed, error or not reached for each check, numbers against the last run, errors, all photos in one picture, noted as a playtest
(`playtests`, `before_publish`). For the next save: `match_start` with `"name": "Farm walk"`. `matches` shows the runs side by side.
Fights with bots and game rules: the game's own tests.

## Only in the window
- **The owner's own entries:** the status, "What you want to do next" and the note of a game, pinning, "Use the notes". `game_note` stands beside them
  and never replaces them.
- One click for the owner: Open in Studio, Open in Creator Hub, Open folder, copying ids and paths. For you: `place_open_help`; `game` has the ids and paths.
- Editing `games.json` (which games there are), "Read the notes again", reading a game's CLAUDE.md or HANDOFF.md in the window (read the file itself).
- Settings.

## Limits
- The lock is a promise between sessions: Studio itself doesn't know it, and a session that never asks isn't stopped.
- A game's own lock is only read. Hand-written lines older than 3 hours are shown as "may be left over" and don't block.
- `studios_fit` is an estimate; big maps take more.
- Pictures: 6 a note, 20 MB each, from your project folder; they are copied. No passwords or keys in a note: such a text is refused.
- Player numbers are the ones already stored on this PC, with their date.
- Not in a copy: parts, meshes, terrain, values of a kind the reader doesn't know (the answer names them). A copy out of Studio has fewer settings than a file; only what both have is compared.
- Two people's changes inside one script are not merged; `copy_back` puts back a whole text.
- The code proves which camera took a picture and in which set, not that the map had finished loading. Moving things (water, trees, sky) count as changed.
- Errors and numbers of a match begin with its first call. What came earlier is only in get_console_output.
- All copies: 2 GB at most, all map pictures 2 GB. The owner decides what goes.
