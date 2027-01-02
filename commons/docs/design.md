# Commons: design

Written 2026-12-26 from `research.md`.

## The choice

**Our own small board: one Node program on the host's PC, a plain web page for everybody, one outside package (`ws`, MIT).**

| Question | Chosen | Not chosen, and why |
|---|---|---|
| Base | Own code | tldraw: needs a key per host. AFFiNE: seats cost money. Excalidraw: self-hosted it neither saves nor checks. WBO: no notes or attached lines. freero: 14 MB of code by one author, 53 packages, no size checks for editors, late saving |
| Syncing | The host decides the order; the last change to one property wins (as Figma does) | Yjs, Automerge, Loro: a refused edit leaves the guest with something the host never took; limits are hard to add (Emboss: 7 critical faults) |
| Drawing | Own drawing on one canvas | Konva, Fabric, Pixi: good, but another big part to keep current; we need about ten kinds of objects |
| Saving | Whole copy plus a list of later edits, in plain files | `node:sqlite`: still a release candidate |
| Running | Node; the owner gets a window (the family's shared Electron window) around the same page; others start it in their browser or with Docker | A single .exe: later |
| Outside guests | Cloudflare quick tunnel first, Tailscale Funnel for a lasting address | Router port: no https, shows the home address |

## How it works

- **Files:** `app/page/shared/schema.js` = rules of the board, used by host AND page. `host/room.mjs` = the only place that decides.
  `host/store.mjs` = disk. `host/peer.mjs` = one connection. `host/server.mjs` = web server. `app/page/js/sync.js` = the page's copy.
- **An edit** is a list of steps `['+', object]`, `['=', id, {fields}]`, `['-', id]`. The page shows it at once and sends `tx {c, n, ops}`
  (c = this page, n = its count). The host checks the whole edit (all or nothing), gives it the next number `r`, writes it to the disk and sends
  the same message to everybody, the sender too. So everybody replays one list in one order.
- **The page keeps two boards:** `base` (what the host said) and `view` (base plus own edits still on their way).
- **Unsent edits:** the page keeps an edit until the host says it is *on the disk* (`safe r`). After a lost connection or a host crash it sends the
  rest again; `c` and `n` stop doubles. Unsent work also lies in the browser's storage, and goes out when the board is opened in that browser again.
- **Late joiner:** fetch the whole board (packed, over http) at number r, then `from {e, r}`: the host sends everything after r, then live. `e` (epoch) changes when the
  host starts or restores: then a whole copy.
- **Undo** per person: the opposite of the own edit, worked out against the board of now. Something another person deleted stays deleted.
- **Text** is one value; while somebody types in a note, others see it and can't open it. Offline text that meets a newer text becomes a copy beside it.
- **Saving:** each edit is added to `log-<rev>.txt` with a check number and forced to the disk; whole copies are written beside the old one and swapped; the copy before stays;
  older versions every 10 minutes of work (24 newest, then one an hour and one each time everybody has left, for 90 days, up to 200 MB per board), to go back to.

## Out of a board for good (1.8.0, `host/erase.mjs`)

Two jobs: things with their pictures, or a person's name. Only with the host key.

- **All or nothing over many files:** `erase.json` is written first, whole. From that moment it is decided: the board closes, every file is read, cleaned and swapped in whole, and `erase.json` goes last. While it lies there the board doesn't open; the start of the host, and every try to open the board, go through all files again. Each step may be done twice without harm. So a hard end leaves the job unwritten (nothing happened) or unfinished (it is finished before anybody sees the board).
- **Before it is decided** (`ready()`) every file that will have to be read or changed is opened once. One that can't be would keep the board closed, so then nothing happens (`files`). With a name the page also sends the one it asked about; another one by now: `changed`.
- **What an older state says differently:** `look()` counts the chosen things that an older version or another entry of the bin shows with other content or another maker (everything but place and looks, `LOOKS`; `was: {n, tx, by}`). Somebody with the right to edit could otherwise get another person's work deleted for good by changing it into something bad. Hidden words of private notes are never in there.
- **It doesn't stop the others:** cleaning goes in pieces of about 8 ms, and a text that older versions hold again and again is looked at once. In an edit at most 200 words after an @ are compared with erased names (`PRINTS`), and each counts as 10 steps of the person's share, so whoever sends many is slowed down.
- **Pictures just sent:** one that nothing on the board has ever named since it came, for 10 minutes at most (`justSent()`), stays, because somebody is about to place it. The list is only in memory. One that a file still shows on the erased things goes all the same.
- **Files it cleans:** `board.json`, `board.prev.json` (the same after it), the logs, `bin.json`, every older version with `versions/pics.json`, `pics/` (every picture that none of these uses any more), for a name `door.json` and `door.prev.json`. Removed: `thumb.png`, `cover.png`, copies of damaged files, halves of files, and any damaged file, because nobody can look into those.
- **Nobody brings it back:** `erased.json` stays for ever. It holds the ids of the things, and for a name only a print of it made with a random key (HMAC-SHA256) and its length, never the name. The host leaves out every `+` with such an id, from undo, redo, unsent work or an old page, and takes the erased name out of the places where the app itself writes names (after `@` in comments, answers and chat, `wh` on cards). Pages get the ids in the welcome (`wiped`) and forget them in undo and redo.
- **Names:** `ask: 1` on the member: the name their page knows by itself doesn't count any more, only one typed in (`own: 1` in the message `name`). A name that somebody else on the board has too stays theirs.
- **Other boards are not touched,** also not copies and templates: they are boards of their own with other ids, maybe in use by other people. The question says so.
- **Limits:** whoever has the folder and guesses the name can check the guess against the print. Only the name somebody has now is looked for, not one they had before. Free text is not searched. A page that is open holds what it has shown until it loads again. A friend's Commons before 1.8.0 can't send `own`, so there they stay "Guest" until they update.

## Safety

- Link = `/b/<board>#<secret>`; three kinds: edit, comment, view. The secret stays in the browser and goes in the first message, never in an address the host logs.
- Host rights need the host key, never "it comes from this PC".
- Each guest gets an own secret at the first visit. Removing a guest bans it AND makes new links; the others stay in. "Everyone must come in again" clears all.
- Every value is checked against a list of allowed fields; objects are built new from checked values. Text is only ever drawn as text.
- Limits: 30,000 objects (measured, see `objects.md`), 100 guests, about 12 MB, 150 MB pictures per board; guests stop at 90 %, so the host can always work. Too fast = slowed down (reading stops), not lost.
  The waiting room has 60 places. When it is full, the address with the most waiting makes way, so one stranger pushes out nobody but himself (`cameFrom` in `host/server.mjs`; a header with an address counts only from this PC, where the tunnel ends).
  Message size, people, unread data, joining, whole copies and free disk space have limits too (`host/limits.mjs`).
- Pictures: PNG, JPEG, WebP only, at most 8192 × 4096 (moving ones 1600 on the longest side), judged by their bytes; the page shrinks and re-writes them first (also removes the place a photo was taken).
- Votes stay secret on the host until the voting ends.
- Listens on 127.0.0.1 only, until the host switches the home network or a tunnel on.

## Joining a friend's board inside the app (1.5.0)

The start page has "Join a board": paste the link somebody sent, and their board opens in the own window. The risk: the other PC is a stranger. Its code must never run with the rights of this window, and it must never reach the own boards, the host key or the home network.

**What was compared**

| Way | For | Against |
|---|---|---|
| (a1) the own page talks to the friend's host directly | no detour | the friend's host refuses pages from another address (`Origin`, no CORS, CORP), also every host running today; the page's CSP would have to allow any address, so a mistake anywhere in the page could send things out |
| **(a2) the own page talks to the own host, which talks to the friend's** (chosen) | not one line of code from there runs; the CSP stays as it is; works with friends on 1.4.1; everything passes one place that can check it; saving, full screen and the clipboard work as on own boards | all that arrives must be taken apart and checked; some work for the own host |
| (b) a second view without rights that shows the friend's page | the page fits its host always | the friend's code runs in our engine and can look like the app itself; needs a change in the window program all the apps share; saving, full screen and the clipboard would not work in it; an address that turns into something else shows that something in our window |

**How it works.** `/j/<own number>` is the normal board page. It opens `/join` at the own host with the host key. The own host (`host/joined.mjs`) looks up the link, and starts a small program of its own for this one board (`host/join-line.mjs`). That one connects to the friend's host (`host/outside.mjs`), reads and checks all that comes, and hands it over ready for the page.

**Why a program of its own.** How much work reading is, the other side decides: in the review one message of 14 MB kept the host busy for 35 seconds, and an answer of 76 KB took 3 GB of memory. So it is read where it can't hold up the own boards, with 512 MB of memory at most. It is ended when it gives no sign for about 12 seconds, when it runs out of memory, when the page goes and when the host ends. It is given the one link and nothing else: no host key, no folder, no list. Pictures don't go through it: they are only looked at, not taken apart. Costs: about 40 MB for each joined board that is open.

**What arrives is rebuilt, never passed through** (`host/sift.mjs`). Each message is made new from known fields with the same rules (`schema.js`) that guard an own board against guests. An object the rules refuse is left out and the page says once that something is missing. The own role is never "host", whatever the other side says. Rings and endless branches are taken apart. Pictures are judged by their bytes and have to fit their own number. Messages nobody can make sense of end the connection (`odd`). Bytes and working time have limits, so a flood slows only that board. Fetching the whole board, notices on the screen and writing a changed name have limits too.

**What leaves.** Only the kinds of message in `PASSED`, and the link's own secret. Never the host key, a session of the own host, cookies, `Origin` or the address of this PC's own page. Only the host key opens `/join`, `/api/j/` and `/api/host/joined`: a guest on an own board can't send this PC anywhere.

**Which addresses** (`host/outside.mjs`). Only `http` and `https`, no name or password in the link, no redirects, limits on size and time. The address is looked up once, checked, and that very one is used. Never link-local addresses (where cloud machines keep their secrets), multicast or "nowhere". A name from the internet may not lead to this PC or into the home network; over IPv6 that is this PC's own network (/64), because devices at home have addresses of the internet there. An address written out in numbers (home network, or this PC), a bare PC name, `.local` and Tailscale are allowed, because friends at home host like that. What is asked there is only ever the door of a board, and the page learns only one of the fixed words in `join-words.js`, never what was answered.

**Where the links are kept.** In `data/joined.json` (and the copy before, `joined.prev.json`), beside the own boards' secrets in `data/`: address, board, the link's secret, who this PC is over there, name, times. Not in the browser storage, not in `window-data/page.json`, not in the log, and not in the list the start page gets; only "Copy the link" asks for it. The board's password is not kept at all. A damaged file is put aside and the copy used; one that can't be read is never written over. A backup of `data/` holds these links too.

**Versions.** The handshake number (`PROTOCOL`) has to be the same on both sides, otherwise both are told to update. With the same number, things this side doesn't know are left out and said. The own page never changes them by accident: what it never got it can't send back.

**Not done on purpose:** nobody is asked whether they are there until a board is opened; no search in joined boards; no folders for them; no pictures of them in the list.

## What came first, what is left out

The first version (2026-12-26) had notes, text, shapes, lines, pens, pictures, frames and comments. Since then nearly everything on the Miro lists was added: see `parity/plan.md` and `parity/gaps.md`.
Left out, with the reasons: `parity/round-2.md`, "Not now".
