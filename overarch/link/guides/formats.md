# File formats: what a script may write by itself

**First look for a tool.** The apps' tools check what they write and keep a version; a script does neither. Use this page only when no tool
does it, or for many files at once. The examples are the smallest ones the app's own reader takes without a complaint.

**Always:** UTF-8. Write a new file beside the old one, then put it in its place (`os.replace`), so nobody reads half a file. Keep a copy
of what you change. Read it back with the tool named below. Only files named here: never an app's own data
(`.cache/`, `app/`, `appdata/`, `data/`, `.pixelhub/feedback.json`, versions, backups).

| App | File | May the app be open? |
|---|---|---|
| Keystone | text and YAML in `books/<slug>/` | yes, it reads again by itself. Not a chapter the owner is typing in |
| Checkpoint | `games.json` | yes, it follows within seconds |
| Easel | JSON beside an export, `builds/<name>.json` | yes, it looks again after about 2 seconds |
| Commons | a board file, anywhere in your folder | yes. It comes in with "Open a file", as a new board |
| Armature | `.r6anim`, `.r6scene` | yes for a new name. **Closed** for a file that exists: an open tab keeps the old one and saves over yours |
| Emboss | `.fig` | never by hand: it is binary. Use its tools |
| Relay, Foley, Airtime, Tether | none | their files are theirs |

## Keystone
Folder `{folder:keystone}/books/<slug>/`. Checks: tools `lint` and `status`.
Every id is small letters, digits and dashes, and needs a card. A list you don't need may be left out. All fields: `docs/facts-schema.md` there.

### book.yaml
Must be there, or the folder is no book. Every field has a default; `title` is the one to give.
```yaml
title: The Jade Gate
genre: xianxia
pov: third person limited
tense: past
```
### chapters/0001.md
The number is the chapter. The head between the `---` lines may be left out; then the text begins at once.
```markdown
---
title: The Gate
---
Lin Feng stopped in front of the gate.
```
### canon/characters/lin-feng.md
One card for each id; folders: `characters` `places` `factions` `items` `systems` `concepts`. Needed: the head with `name`. `id` is the file's name if
it is left out. `initial` is the state before chapter 1 and never changes later. A character also gets the sections of a character sheet.
```markdown
---
id: lin-feng
name: Lin Feng
aliases: [Feng]
tags: [protagonist]
initial:
  status: alive
---
## In one line
A gate guard's son who counts every favour.
## Temper
Slow to anger, slower to forgive.
## Voice
"I'll pay it back."
```
### facts/0001.yaml
What the chapter changed, written after it. Needed: `summary`. `chapter`, if given, is the number of the file. Then what applies: `title` `pov` `date` `day`
`location` `present` `mentioned` `new` `changes` `facts` `relationships` `threads` `secrets` `timeline` `quotes`.
```yaml
chapter: 1
title: The Gate
pov: lin-feng
day: 1
summary: Lin Feng reaches the gate of the sect and decides to stay until it opens.
present: [lin-feng]
new: [lin-feng]
changes:
  - {id: lin-feng, field: mood, value: stubborn}
facts:
  - {id: lin-feng, text: He carries a wooden lunch box}
```

## Checkpoint
### games.json
`{folder:marquee}/games.json`, the owner's own list: change it only when they asked for it. With a mistake in it Checkpoint keeps the last good
list and names the mistake. Check: tool `games` of `marquee`.
Needed: `root` (the folder of all games, written in full with its drive), `games`, and in each game `id` (small letters, digits, dashes), `name`, `about`, `folders` (below `root`, `/`
between). May be left out: `universe` and `places` (`id` is a plain number, `name` needed, `start`, `note`), `also` (other names), `status` (`is`: live, in progress,
paused, retired or idea; `file` and `quote`, a sentence that stands in that file word for word), `next` `problems` `stands` (lists of `file` with either
`section` or `starts`), `files`, `folder_notes`, `places_note`. Beside `games`: `app`, `figures`, `ignored`. Keep what you don't know.
```json
{
  "root": "/Games",
  "games": [
    {
      "id": "tower-run", "name": "Tower Run", "about": "Climb a tower before the water does.", "folders": ["Tower Run"],
      "status": {"is": "in progress", "file": "CLAUDE.md", "quote": "Second playtest is next"},
      "places": [{"id": 1234567890, "name": "Lobby", "start": true}]
    }
  ]
}
```

## Easel
In the folder of the pixel project. Beside an export, `output/<name>/`. Frames count from 1, boxes are `[x, y, w, h]` in art pixels.
Notes to the owner go through `answer_note`, drawing requests are Markdown (`prompts/`, rules in the project's `docs/art-hub.md`). Check: tool `review`.
### output/wave/wave_sheet.json
What the export is. `pixelcheck.py` writes it with every export; needed only when you export by yourself. All sizes are whole numbers above 0;
`duration_ms` is one number or one for each frame.
```json
{"frames": 3, "frame_w": 64, "frame_h": 64, "scale": 1, "duration_ms": [83, 83, 84]}
```
### output/wave/round.json
What is new in this round. Nothing is needed. `answers`: the notes it answers. `inputs`: files it was made of, so Easel can say when one is newer.
```json
{"changed": ["the hand turns further"], "answers": ["n12"], "inputs": ["source/wave-1.png"], "beats": [{"frame": 2, "name": "hand up"}]}
```
### output/wave/checks.json
The build's own checks. Needed in each: `name` and `ok`.
```json
{"checks": [{"name": "feet stay", "ok": false, "text": "one pixel off", "frame": 3, "box": [20, 58, 12, 4]}]}
```
### .pixelhub/builds/wave.json
A build that wants to be seen while it runs. Needed: `state`, one of building, done, failed.
```json
{"state": "building", "anim": "wave", "since": "2026-01-05 14:20", "text": "round 3"}
```

## Commons
### board.json
`board_file` makes one with places and pictures worked out; write it by hand only for a thing that tool has no word for. Needed: `board` (always 1) and `objs`;
`name`, and `pics` (`{"<sha256 of the file>": "<base64>"}`) when a thing shows a picture.
Each thing needs `id` (6 to 24 letters, digits, `-` or `_`, only once) and `t`, its kind. Others have defaults: `x` `y` `w` `h`, `tx` (text), `c`
(colour name or `#rrggbb`), `z` (what lies on top), `f` (the id of the frame it lies in; places stay those of the board).
Kinds: `note` `text` `shape` (`k` form, `fl` filling, `st` border) `frame` `img` (`src`: the sha256) `line` (needs both ends, `a` and `e`: `o` the id it
holds on to or `""`, `x` `y`, `u` `v` where on it, -1 for the nearest side). The rest: `app/page/shared/schema.js` in `{folder:commons}`.
**A thing with a mistake is left out without a word**, so count them with `board_map` after "Open a file". Only missing pictures are told, by Commons itself (since 1.5.1).
```json
{
  "board": 1,
  "name": "Roof ideas",
  "objs": [
    {"id": "frame-1", "t": "frame", "x": 0, "y": 0, "w": 800, "h": 400, "tx": "Roof"},
    {"id": "note-1", "t": "note", "x": 40, "y": 100, "w": 200, "h": 200, "tx": "Red tiles", "c": "red", "f": "frame-1"},
    {"id": "note-2", "t": "note", "x": 500, "y": 100, "w": 200, "h": 200, "tx": "Straw", "f": "frame-1"},
    {"id": "line-1", "t": "line", "a": {"o": "note-1", "x": 0, "y": 0, "u": -1, "v": -1}, "e": {"o": "note-2", "x": 0, "y": 0, "u": -1, "v": -1}}
  ],
  "pics": {}
}
```

## Armature
JSON, in the animations folder (`list_animations` shows it): `<Name>/<Name>.r6anim`, takes `<Name>/<Name> take 1.r6anim`, scenes `<Name>/<Name>.r6scene`. Never write
over the owner's file. **Every field shown is needed (only `takeOf` and `take` may be left out), and one Armature doesn't know makes the whole file unreadable.** Times are seconds within `comp.length`,
angles degrees. Effects, links, models and 2D projects (`.r6draw`) have more fields: use `edit_animation`, `add_model`, `new_2d_project`.
Check: `read_animation`, then `check_movement`.
### Wave/Wave.r6anim
`author` is owner or claude. `weapon`: null, sword, katana, greatsword, wand, staff or grimoire. `tracks` holds what moves, `statics` what stands still at a value
other than 0. Rows: `Root` (no slide) `Neck` `RightShoulder` `LeftShoulder` `RightHip` `LeftHip` with `.rotation.pitch|yaw|roll` and `.slide.forward|up|out`; `Body.Lift|Forward|Side|Air`;
`Weapon.rotation.…`, `Weapon.offset.x|y|z`. A key: `inInterp` and `outInterp` are linear, bezier or hold; `influence` 0.1 to 100. Keys of a row in order, no time twice.
A marker is `{"t": 0.5, "name": "hit"}` here; with `note` and `length` in all of them `schema` is 2.
```json
{
  "schema": 1,
  "meta": {"name": "Wave", "author": "claude", "ownerEdited": false, "takeOf": null, "take": null, "note": "", "created": "2026-01-05T12:00:00.000Z", "modified": "2026-01-05T12:00:00.000Z"},
  "comp": {"fps": 60, "length": 1, "loop": false, "workArea": [0, 1]},
  "weapon": null,
  "tracks": {
    "RightShoulder.rotation.pitch": [
      {"t": 0, "v": 0, "inInterp": "bezier", "outInterp": "bezier", "inEase": {"speed": 0, "influence": 33.33}, "outEase": {"speed": 0, "influence": 33.33}, "continuous": false},
      {"t": 0.5, "v": 90, "inInterp": "bezier", "outInterp": "bezier", "inEase": {"speed": 0, "influence": 33.33}, "outEase": {"speed": 0, "influence": 33.33}, "continuous": false}
    ]
  },
  "statics": {},
  "handTrack": [],
  "markers": []
}
```
### Wave Scene/Wave Scene.r6scene
Layers, the top one first: `precomp` (an animation, `src` below the animations folder with `/`; `look` player or victim; at most 8), `null`, `camera` (one; give its `zoom`,
or it is 0). `parent` is null or `{"layer": "p1", "part": "Head"}`. Rows start with the layer's id. Markers here always have `t` `name` `note` `length`.
```json
{
  "schema": 1,
  "kind": "scene",
  "meta": {"name": "Wave Scene", "author": "claude", "ownerEdited": false, "note": "", "created": "2026-01-05T12:00:00.000Z", "modified": "2026-01-05T12:00:00.000Z"},
  "comp": {"fps": 60, "length": 1, "loop": false, "workArea": [0, 1]},
  "layers": [
    {"id": "cam", "kind": "camera", "name": "Camera 1", "parent": null, "twoNode": true},
    {"id": "p1", "kind": "precomp", "name": "Wave", "src": "Wave/Wave.r6anim", "start": 0, "look": "player", "parent": null}
  ],
  "tracks": {},
  "statics": {"cam.poi.y": 3, "cam.position.y": 4, "cam.position.z": -12, "cam.zoom": 40},
  "markers": []
}
```
