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
- **Nothing is lost:** the page keeps an edit until the host says it is *on the disk* (`safe r`). After a lost connection or a host crash it sends the
  rest again; `c` and `n` stop doubles. Unsent work also lies in the browser's storage, so a closed tab doesn't lose it.
- **Late joiner:** fetch the whole board (packed, over http) at number r, then `from {e, r}`: the host sends everything after r, then live. `e` (epoch) changes when the
  host starts or restores: then a whole copy.
- **Undo** per person: the opposite of the own edit, worked out against the board of now. Something another person deleted stays deleted.
- **Text** is one value; while somebody types in a note, others see it and can't open it. Offline text that meets a newer text becomes a copy beside it.
- **Saving:** each edit is added to `log-<rev>.txt` with a check number and forced to the disk; whole copies are written beside the old one and swapped; the copy before stays;
  older versions every 10 minutes of work (24 newest, then one an hour and one each time everybody has left, for 90 days, up to 200 MB per board), to go back to.

## Safety

- Link = `/b/<board>#<secret>`; three kinds: edit, comment, view. The secret stays in the browser and goes in the first message, never in an address the host logs.
- Host rights need the host key, never "it comes from this PC".
- Each guest gets an own secret at the first visit. Removing a guest bans it AND makes new links; the others stay in. "Everyone must come in again" clears all.
- Every value is checked against a list of allowed fields; objects are built new from checked values. Text is only ever drawn as text.
- Limits: 30,000 objects (measured, see `objects.md`), 100 guests, about 12 MB, 150 MB pictures per board; guests stop at 90 %, so the host can always work. Too fast = slowed down (reading stops), not lost.
  Message size, people, unread data, joining, whole copies and free disk space have limits too (`host/limits.mjs`).
- Pictures: PNG, JPEG, WebP only, at most 8192 × 4096 (moving ones 1600 on the longest side), judged by their bytes; the page shrinks and re-writes them first (also removes the place a photo was taken).
- Votes stay secret on the host until the voting ends.
- Listens on 127.0.0.1 only, until the host switches the home network or a tunnel on.

## What came first, what is left out

The first version (2026-12-26) had notes, text, shapes, lines, pens, pictures, frames and comments. Since then nearly everything on the Miro lists was added: see `parity/plan.md` and `parity/gaps.md`.
Left out, with the reasons: `parity/round-2.md`, "Not now".
