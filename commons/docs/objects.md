# Objects, fields and messages

Checked by `app/page/shared/schema.js` (page and host use the same file). This page says what they mean and how the page should treat them.

## Fields

`TYPES[t].fields` are always there. `TYPES[t].more` are **optional: missing means "empty"**, so read them as `o.rot || 0`, `o.rt || []`. To clear one, set it to its empty value (`empty(t, k)` gives it).

| Field | On | Meaning |
|---|---|---|
| `rot` | text shape pen img emo | degrees clockwise around the middle; `x y w h` stay the unturned box |
| `tr` | text shape line pen img | how much shines through, 0 to 1 |
| `rt` | note text shape node cell | looks inside the text: `[from, to, bits, link, colour, marker]`, bits 1 bold 2 italic 4 underlined 8 struck through; in order, not overlapping. **Always send `tx` and `rt` together**; `tx` alone clears `rt` |
| `u` `xs` `ff` `lh` `va` | texts | underlined, struck through, font (`FONTS`), line height (0 normal), `''` middle / `t` / `b` |
| `url` | most | http(s), mailto or `#objectId`; open web links with `rel="noopener noreferrer"` after showing the address |
| `tg` | note card | up to 8 ids of `tag` objects (`tag` isn't drawn; it holds text and colour) |
| `sa` `sk` `pv` | note | show the writer's name; a stack to take notes from; text hidden for now (host only) |
| `bg` | text | background colour |
| `sr` `cr` `bc` `bw` | shape, img | border see-through, corner radius, border colour and width (0 to 100). `sw`, the width of every other stroke (pen, line, shape), goes from 1 to 100 (`LIMITS.stroke`); a size that version 1.0.0 could make (0.5 to 200) becomes the nearest one when it is sent again, and stays as it is on an old board and in its file |
| `oc` `ow` | pen, line, shape | outline of the stroke: colour ('' none) and width on each side (1 to 100; 0 means 2). `edgeOf(o)` in `geo.js` gives the width that counts |
| `ha` `he` | line | number in `CAPS` |
| `pt` `jp` `tp` `ta` `tc` `cs` | line | bends moved by hand (x, y, x, y ...), jumps over lines, place of the text (0 = half way, -0.5 to 0.5), along the line, text colour, more texts |
| `cp` `ms` | img | seen part `[x, y, w, h]` as shares 0 to 1, cut out as a shape |
| `hd` `no` `nt` `ra` | frame | hidden, place in the presentation, presenter's notes (`nt` only ever reaches editors and the host), fixed width to height |

Colours are names from the lists or `#rrggbb`.

## New kinds

- `emo` an emoji as an object. `card` with `ds` description, `wh` who, `d1` `d2` dates (`2026-12-26`), `dn` done.
- `kan` kanban, columns `cl: [{i, tx, c, mx?, fd?}]` (`mx` most cards it should hold, `fd` folded). A card lies in it by `f` = kanban id, `col` = column `i`, `no` = order.
- `tab` table, columns `cl: [{i, w}]`, rows `rw: [{i, h}]`. `cell` has the id `cellId(table, row, column)` and is made at its first content. "Add" a cell always, whether it exists or not: `edit([['+', {id: cellId(..), t: 'cell', o, r, c, tx}]])` changes it when it is there. Removing the table removes its cells.
- `node` mind map: `p` = node above (`''` = the middle one), `sd` side, `no` order, `cd` folded in, `fr` placed by hand. Each page works out the places itself (`mind.js`); the saved `x`, `y` count only for the top node and those placed by hand (`fr`). Map settings sit on the top node: `va`, `sd`, `fr`.
- `set` one object with the id `SETTINGS` for the board: `bg`, `gr` (1 dots, 2 lines), `sv` first view. Also "add" it always.
- `rea` a reaction `{o, e}` and `say` a line of the board chat: only their writer or the host removes them; people who may only comment can make them. Neither is drawn as an object. `mn` in comments, answers and chat: ids of people named with @.

Not drawn, not selectable, not in "select all": `cell tag set rea say msg`.

## Private notes

While `sync.side.priv` is set, the text of new and changed notes stays on the host and with its writer. **Always read a note's text with `sync.words(o)`** → `{tx, rt, hidden}`; draw scribble lines when `hidden`. `side.priv.end` > 0: a countdown of 5 s runs.

## Messages: `sync.send({t, ...})`

These are not kept when there is no connection (`send` gives false): switch the buttons off unless `sync.state === 'live'`. A refusal comes back as the event `sorry`.

| Message | Who | |
|---|---|---|
| `priv` `do: start (each: 1 = each may show their own) / end / wait (stop the countdown) / mine` | edit; end: starter or host | |
| `vote` `do: keep / drop / start with set` | whoever `may('lead')` | votings prepared for later, see "Votings for later" |
| `vote` `do: start, name, max 1..99, one, kinds: [types], area: [x,y,w,h] or frame: id, ms` · `cast, id, d: 1 or -1` · `done, on` · `more, ms` · `end` · `clear` · `rename / forget, id` | edit | `side.vote`: `mine`, `cast`, `done`, `end`, and `all` once it is over; earlier results: `sync.past`, event `past` |
| `timer` `do: start / pause / go / more, ms / stop` | edit | |
| `show` `do: start, id / go, id / give, to / stop` | edit | presentation: `side.show {by, id: frame}` |
| `fly` `e: emoji` | all | event `fly {m, p, e}` |
| `hand` `on`, `lower` `id or 'all'` | all; edit | `members.get(id).hand` = time |
| `ask` | view, comment | the host's page gets event `ask {m}` and can answer with `role` |
| `come` `v: [x0,y0,x1,y1], to: member (optional)` | edit | event `come` |
| `name` `name, color, own` | all | the own name and colour. `own: 1` (1.8.0): typed in just now, not said by the page by itself. After the host erased the name only such a one counts; `sync.me.ask` is 1 until then |
| `revive` `id` | edit | brings back one entry of `await sync.lately('gone')`; event `revived` with ids. `lately('acts')`: who changed what |

Who may use `timer`, `vote` (all but `cast` and `done`), `priv start` and `come` depends on the rights of the board, `fly` and `revive` too: ask `sync.may(k)` before showing a button.

Words in a refusal (`sorry` and `refused`, field `why`): `view` this role may not, `may` the host has switched this off, `who` no such person or not one you may change, `bad` nonsense, `busy` too often or somebody else's turn, `locked`, `author` only its writer, `private` a hidden note of somebody else, `gone`, `running`, `full`, `picture`, `disk`, `ring` it would lie in itself, `deep` too many frames in one another.

The `welcome` holds `wiped` (1.8.0): the ids of things that were deleted everywhere, the newest 5000. The page forgets them in undo and redo by itself. The host leaves out each `+` of such an id; an edit that is nothing else is refused with `gone`.

Mouse position: `sync.at({x, y, v, s, e, c, l, f})`; new are `c` words at the mouse, `l: 1` a pointer that leaves a trace, `f` the peer whose view is followed.

State `out` with `why: 'pass'`: ask for the board's password, set `sync.who.pass`, call `sync.start()`.

## Rights of a board

`MAY` in `schema.js`; the first value counts until the host chooses something. `sync.rights` holds them all, `sync.may(k)` says whether **this person** may, event `may` when they change. `sync.setMay({k: value})` for the host and co-hosts.

| Key | Values | |
|---|---|---|
| `save` | `all` `edit` `host` | who gets the buttons to save, copy and take things out. **It only hides buttons**: who sees a board can copy it. Say it like that |
| `lead` | `edit` `host` | timer, votings, private notes, "bring everyone"; `host` = host and co-hosts |
| `lock` | 1 0 | guests may lock and unlock |
| `back` | 1 0 | guests may bring back things (`revive`; without it `lately('gone')` is refused too) |
| `react` | 1 0 | reactions, stuck on (`rea`) and flying (`fly`) |
| `priv` | 0 1 | others than their starter may end private notes |
| `name` | 1 0 | visitors are asked for a name. Before joining: `await Sync.door({http, board, token})` gives `{name, pass}` or null when the link is not good; also `cloud: 1` for who came through the internet tunnel, and `licence: 1` while the host has a `LICENSE.txt`, which is then at `/licence` for everybody |

## Co-hosts and people

A co-host has the role `edit` and `co: 1` (`sync.me.co`, `members.get(id).co`). `sync.boss`: this person is the host or a co-host.

| Method | Host | Co-host |
|---|---|---|
| `setRole(id, 'edit' / 'comment' / 'view')` | everybody | guests, not the host, not co-hosts, not themselves |
| `sendAway(id)` | everybody | guests |
| `letBack(id)` | everybody | only whom a co-host sent away (`ban` 1: by the host, 2: by a co-host) |
| `coHost(id, on)` | yes | no |
| `setMay(set)` | yes | yes |

Co-hosts also get `ask`, end anybody's timer, voting and private notes, and always may what `lead` and `back` say. They never get passwords, links, other boards or anything under `/api/host/`. It ends at once with `coHost(id, false)`, when the host gives them another role, sends them away or makes new links. **Sending somebody away makes new links** (also when a co-host does it): a share window that is open has to fetch them again.

## Comments

- `sync.follows(th)`: does this person follow the comment? Who began it or is named in it does by themselves. `sync.follow(th, true / false)`: follow or leave; from the role `comment` up. Event `follow`. What others follow is told to nobody.
- Everybody: put `EVERYONE` (`schema.js`) into `mn`. A guest may do that 5 times, then once a minute (`busy`).
- Event `missed`, once after coming in, when something happened since the last visit: `{since, l: [{id, t, th, by, at, k, tx}], n, say, things, people, again}`. `k`: `named`, `all` (@everyone) or `answer` (in a comment they follow). `l` holds the newest 100 of `n`, `tx` 140 letters. `say`: lines of chat, `things`: how many things others changed, `people`: by whom. `again: true`: this page was only without connection for a while. Never holds words of notes.

## Votings for later, nameless private notes

- `sync.sets`: `[{id, name, max, one, ms, area, frame, kinds, by, at}]`, at most 30, event `past`. `keepVote(set)` (with `id`: changes it), `startVote(id)` (it stays on the list), `dropVote(id)`.
- `sync.startPrivate({each, anon})`. With `anon`: nobody is ever told who wrote what. Things made meanwhile are by `ANON` (`schema.js`) for good, `members` doesn't know this id: show "Nobody known" or nothing. Changes, the bin and "who changed what" are by `ANON` too, no mouse pointers go out (`side.priv.anon`). Comments, chat, hands and flying reactions keep their names. While it runs the host's own files have to know the writer (to show them their words); when it ends that goes, and older states never hold it.

## Frames in frames

`f` of a frame may be another frame, `LIMITS.frameDepth` (5) in one another; the host refuses rings (`ring`) and more (`deep`), the whole edit. `depth(get, o)` in `schema.js` gives how deep something lies. Rings and too deep ones in saved boards and older states come loose (`f: ''`).

## Bin, older states, who changed what

- `await sync.lately('gone' / 'acts', from = 0)`: newest first, 500 at a time; `list.more`: ask again with `from` = how many you have. `sync.revive(entry.i)`.
- Bin of a board: at least the newest 400 entries up to 5 MB (as before); what is younger than 90 days stays up to 5,000 entries and 20 MB.
- Who changed what: the latest change of each thing; at least the newest 500, for 90 days up to 20,000.
- Older states: always the newest 24, one for each of 14 days and all with a name (as before); for 90 days one for each hour and every state in which everybody left (`end: 1` in the list), up to 200 MB for one board.
- Bin of boards: 90 days (`until` in the list).

## Limits, and what was measured

| | |
|---|---|
| Things on a board | 30,000 (guests stop at 90 %), about 12 MB |
| Text of a note, text or shape | 6,000 letters |
| Pictures | 8192 x 4096, either way round, 30 MB; 150 MB on a board. A guest may send 60 MB at once, then 400 KB a second, two at a time; slower than 8 KB a second is ended after 20 seconds; `putPicture` waits by itself |
| People | 100 guests on a board, 300 connections in all |
| Mind map | 200 topics deep (`LIMITS.mindDepth`); deeper is refused (`deep`). Out of files, older states and the bin, what lies too deep comes loose (`tooDeep`); a page cuts there too |
| Table | 50 columns, 200 rows, 2,500 places (`LIMITS.cells`), no short id twice |
| Lines that jump over others | no jumps while more than 800 lines are in sight |
| Asking for the whole board (`from`) | 15 at once, then one every 5 seconds for each member; more ends the connection (4008) |

The size of a board is counted by `weight()` in `schema.js`: words, links, titles, tags and people named in them. A new field that can be long has to be added there, or a guest gets past the limit. It counts what the letters take on the disk, in every script (`bytesOf`, since 1.5.1). Only a friend's board (`host/sift.mjs`) is counted by letters (`lettersOf`), as hosts up to 1.5.0 did: a board they let grow has to open.

Measured on 2026-12-26 on the owner's PC while it was busy with other work (Node 24, page side in Node too, host and guests on the same PC; a mix of notes, shapes, texts and pen lines). "Pause": the longest time in which the host did nothing for others; without any saving it was 14 to 55 ms on this PC at that time. Pauses in saving: middle and longest of 8.

| Things | JSON / packed | First to come in, from the disk | Next ones | Saving takes | Pause in saving | Host's memory |
|---|---|---|---|---|---|---|
| 10,000 | 1.9 MB | 0.3 to 0.5 s | 0.1 s | 0.2 to 0.5 s | 20 / 25 ms | 123 MB |
| 20,000 | 3.7 MB | 0.4 to 0.6 s | 0.1 to 0.2 s | 0.3 to 1.2 s | 17 to 37 / 30 to 72 ms | 200 MB |
| 30,000 | 7.5 / 1.0 MB | 1.0 s | 0.3 s | 0.8 to 1.3 s | 25 / 45 ms | 200 MB |
| 30,000, long texts (20 MB) | 13.2 / 1.1 MB | 1.0 to 1.3 s | 0.3 to 0.7 s | 0.8 to 1.5 s | 41 to 53 / 73 to 106 ms | 220 MB |
| 50,000 | 9.4 MB | 1.1 to 1.6 s | 0.4 to 0.6 s | 0.6 to 1.7 s | 19 to 29 / 35 to 82 ms | 130 to 240 MB |
| 50,000, long texts (29 MB) | 18.9 MB | 1.7 s | 1.6 s | 1.4 to 2.8 s | 61 / 158 ms | 145 MB |

So 30,000 things and still 12 MB: 50,000 and 20 MB both went over 50 ms. Not measured: how a browser draws 30,000 things, and joining over the internet (the packed size is what goes over the line). If the page can't keep up, lower `LIMITS.objects`; nothing else depends on it.

| People, all moving the mouse, five dragging | Host's processor | Longest pause | An edit reaches others in (half / 99 %) | Each gets | Host sends |
|---|---|---|---|---|---|
| 30 | 11 % of one core | 16 ms | 22 / 35 ms | 33 KB/s | 8 Mbit/s |
| 60 | 20 % | 17 ms | 24 / 34 ms | 59 KB/s | 28 Mbit/s |
| 100 | 26 % | 23 ms | 23 / 36 ms | 92 KB/s | 74 Mbit/s |
| 150 | 40 % | 99 ms | 27 / 116 ms | 133 KB/s | 159 Mbit/s |

The host's PC manages 100; over the internet its upload line is the limit, long before that when everybody moves at once.

Four pictures of 30 MB at the same time: 1.1 s, the host's memory went from 71 to 87 MB (they go straight to the disk), longest pause 33 ms.
## Host addresses (`/api/host/...`, only with the host key)

`boards/<id>/copy {name}` · `star {on}` · `thumb` (GET a PNG, POST one, at most 400 KB and 1000 px) · `links {pass: 'text' or ''}`, `{shut: ['edit', ...]}` · `versions {keep: name}` keep the board as it is now, `{at, name}` give a name, `{at, as: 'new', name}` open as a board of its own, `{at}` go back. The list in `state` has `opened`, `star`, `pass`, `thumb` (time of the picture, 0 = none).

Boards of others (1.5.0): `joined` (GET the list `{joined: [{id, name, at, added, opened}]}`, also in `state`; POST `{link, into?, anew?}` → `{id}`, or `{own: id or ''}` for a board of this PC, or `{twin, name, was, at}` when the same board is in the list with another address: ask, then send again with `into: twin` or `anew: true`) · `joined/<id>/remove` · `joined/<id>/link` (GET `{link, at, board}`) · `joined/<id>/door` → `{name, pass}`. `why` is one of the words in `join-words.js`. Opening one: WebSocket `/join` with `hello {key, board: id, ...}` in place of `/live`, and `/api/j/<id>/...` in place of `/api/b/<id>/...`; `new Sync({at: '/api/j/', ...})` does both. A new message or field has to be added to `host/sift.mjs` too, otherwise it doesn't arrive from a joined board.

New in round 2 (all but GET are POST; `why` says what was wrong):

| Address | Body → answer |
|---|---|
| `bin/remove` | `{files: [...]}` as `state.bin` names them → `{done, not}`. For good. A wrong name refuses all; a board that is open or was changed meanwhile comes back in `not` |
| `boards/<id>/gone` | `{ids: [entry.i, ...]}` → `{gone: n}`: out of this board's bin, for good |
| `boards/<id>/erase` | `{ids: [entry.i, ...]}` the things of these entries of the bin, `{who: member, name}` the name of a person (`name`: the one that was asked about; they have another one now: `changed`): out of every file of this board, for good (1.8.0, `host/erase.mjs`) → `{done}`; `done: false`: decided, but a file couldn't be written yet, and the board stays closed until it is. With `look: 1` nothing happens: `{n, on, versions, pics, board, bin, old, hurt, cover, was: {n, tx, by, not}}` (`was`: of `n` of them an older state shows something else, for example `tx` by `by`; `not`: it was not that person who took it away). `files`: a file of the board can't be read or changed, nothing was done = things, of these on the board again, older versions that hold one, pictures that stay because something else uses them and where, damaged copies that go, a chosen picture in the list. Refused: `gone`, `who`, `disk`, `busy`, `bad`. Everybody is sent away with 1012 and comes back to a new `epoch` |
| `boards/<id>/thumb/<epoch>` | the small picture, with the `epoch` of the board it was painted from. After something was erased one from before is refused (`gone`) |
| `boards/<id>/cover` | a PNG like `thumb`: the picture the host chose. It goes before the one made by itself (`thumb` gives it, `cover: 1` in the list); `boards/<id>/cover/remove` |
| `folders` | `{name}` → `{id}`; `folders/<id>/name {name}`, `folders/<id>/remove` (its boards stay, in no folder), `folders/move {boards: [...], folder: id or ''}`. `state.folders` `[{id, name, made}]`, each board's `folder`. At most 200 |
| `search` | `{q}` → `{boards: [{id, name, folder, named, n, hits: [{id, t, in, tx}]}]}`: all words in one text; 5 hits for each board, `n` = how many, `in` = the table or comment around it. Text from guests: put in as text. Never the words of private notes. 429 when asked too fast, `newer` when another search began meanwhile: ignore both |
| `templates` (GET) | `{templates: [{id, name, about, made, things, w, h, thumb}]}` |
| `templates` | `{board, name, about, ids, words}` → `{id}`. `ids`: only these things (without: the whole board); `words: 1` keeps the words on notes, otherwise they are empty. Comments, chat, reactions and names never come along. At most 300 |
| `templates/<id>/name` `/thumb` `/remove` | `{name, about}` · PNG, GET or POST · for good |
| `templates/<id>/use` | `{board}` → `{objs}`: its pictures are on that board now; give the things to the same code that pastes (new ids!) |
| `templates/<id>/board` | `{name}` → `{id}`: a new board from it |
