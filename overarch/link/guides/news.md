## Overarch 2.6.0, 2027-01-02
- Easel 1.6.0's drawings: `draw_new`, `draw_open`, `draw_pixels`, `draw_palette`, `draw_frames` and `draw_export` make a drawing, draw on it, change its colours, frames and layers, and export it. Deleting a drawing stays with the owner. Guide: `easel`.
- Mended: Foley sounds over 64 KB get their Roblox id by content too, and `roblox_sounds` finds copies that were uploaded and no longer calls a sound uploaded that wasn't.
- Mended: odd values in Foley's settings give a plain sentence instead of an error.

## Overarch 2.5.0, 2027-01-01
- Mended: Commons' boards can be read again. `board`, and `board_file` with `place`, failed with Commons 1.5.1 and later.
- Commons: when something on a board can't be read, `board`, `board_map` and `board_picture` say so, and `search` names those boards first. Then "nothing found" doesn't mean that it isn't there.
- Mended: a call right after Armature was closed no longer says that another program uses its address.
- No tool writes into `Setup files`, the installer's folder beside Overarch.

## Overarch 2.4.0, 2026-12-31
- Mended: normal long file names came back as `[hidden]`. Only what looks like a key is hidden now.
- Foley: `sound_facts` says when each hit starts, and `trim` cuts a quiet hum before the sound away too. `item` says whether a credit is needed. `match_loudness` says sample rate and mono or stereo, and can make mono. How to cut one knock, and how loud: guide `foley`.
- Icons on one sheet: `sheet_make` with `"animation": false` says where each icon lies and no longer looks for a loop. `icon_check` says what "hard to see on dark" measures and what helps. How to make a set of game icons: guide `emboss`.
- Checkpoint: `games` says when each game was last worked on; `game_state` names notes that are newer than its reading, and a `PAUSED.md`.
- Answers that show only a part say how much there is (`search`, `calendar`), and `tokens` says when the last count finished.
- `cli.py tools <app>` gives the names first when the list is long, and `tools <app> <name>` the inputs of one. A tool whose name fits comes first.
- `export_set` no longer offers `overwrite` over the link, which was always refused. `video_check` names the tools that take a GIF.

## Overarch 2.3.1, 2026-12-31
- Mended: a session that was open while Overarch was updated said that Overarch's own tools (pictures, effects, models, shelf ...) can't be loaded. Such a session works again. If it said so already, those tools come back only in a new session or on the command line (`link/cli.py`).
- An open session now takes over an update by itself, between two calls. If that isn't possible it goes on with the old version, and `health` says why.
- Mended: in `gui_effect_sheet` a colour with the ease Back or Elastic flashed in a wrong colour; the written script was right.
- Mended: a SpecialMesh with a mesh of its own keeps its type in the script of `effect_write`.

## Overarch 2.3.0, 2026-12-31
- A call that changes something says at the end how it stands now, read back ("As it stands now: ...").
- An answer of Emboss or Armature that is too long is no longer lost: the whole of it lies in a file, named at the end.
- What a script may write by itself, with examples: `guide` {"app": "formats"}.
- Emboss 1.9.0's new tool `layer_mask` (masks, cutting out, clipping to the layer below) is passed on. Guide: `emboss`.
- Tether has `status`: does it run, is its server on, how many devices are connected.
- Every app's guide lists what only the owner can do in its window.

## Overarch 2.2.0, 2026-12-31
- Emboss 1.8.0's new tools: ink lines and shading, warping, patterns, painting on picture layers, `export_set` (many layers, each to its own file), Roblox screens in and out with a preview on phones. Guide: `emboss`, "Which tool for what".
- Armature needn't be open any more: the first call starts it without a window. New there: `add_model`, `describe_rig`, `check_movement`, `render_frames`, sounds, `export_file`, and the way into and out of Roblox Studio (`send_to_studio`, `read_from_studio`).
- `apps` answers faster when it is asked again.

## Overarch 2.1.0, 2026-12-30
- Roblox effects from files, without Studio: read, change, see from several sides, cost, checks, timing (`effect_read` and its neighbours), and 2D effects for guis (`gui_effect_sheet`).
- 3D models without Blender or Studio: `model_look` draws them, `model_measure` counts, `model_check` holds them against Roblox's limits.
- Checkpoint keeps a copy of all scripts per save, says what changed, compares places that should be the same, takes before and after pictures of a map, and runs a scripted match (`copy_keep`, `same_check`, `view_shoot`, `match_start`).
- A game's numbers as a table, changed copies, and what-ifs with the game's own simulator: `table_read`, `table_change`, `table_whatif`.
- All texts of a game in one table, and what is wrong with them: `texts_list`, `texts_check`.
- A library of references (`ref_find`). What is only for study can't end up in a game by accident.
- A look by a helper who has never seen the work: `blind_make`. Settings all sessions share: `project_look`.
- Emboss's own helper ends after 30 minutes without a call, so it no longer holds memory all day. The next call starts it again by itself.
- Mended: `particles` draws particles as large as Roblox does (they were half as large), and a colour or screenshot as `background` works again.
- The taste board takes sounds too: the owner hears the versions one after the other and answers as with pictures (`taste_ask`).
- `app_tools` gives a short list in groups; a name or a word shows the inputs.

## Overarch 2.0.0, 2026-12-30
- Link your Claude from Overarch: the button restarts Claude for you after your click, then says whether Claude really answered. Further accounts are linked too, and there is a setup prompt to copy if it fails.
- One command line for all apps: `link/cli.py`, with `batch` and `serve` for many calls.
- Tools read and write files in your project folder. An old file is kept when a new one replaces it.
- New under the app `overarch`: guides, one search over all apps, health, feedback, history, news and jobs in the background.
- `apps` says what each app is for and how much memory it holds.
- `open_app` no longer covers Roblox Studio.
- Pictures: `compare`, `icon_check`, `difference`, `measure`, sheets (`sheet_make`, `sheet_split`, `sheet_check`), film strips, videos, `palette`, and `particles`, an effect preview without Studio.
- Textures: `texture_search` shows what it finds, `texture_similar`, `texture_used`.
- A shared shelf for each project: `shelf_put`, `shelf_look`, `shelf_take`, `shelf_used`, and its colours by name with `shelf_colours`.
- A taste board: `taste_ask`, and the owner's verdicts can be searched before drawing.
- Many new tools for Checkpoint, Easel, Keystone, Relay, Commons, Foley and Airtime: `app_tools` with a word finds them.
