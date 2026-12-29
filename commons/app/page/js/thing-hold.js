/* Things that somebody else has in the hand or writes in: nobody else can take them meanwhile. Read from what every page tells about itself
   (sync.at) without a message of its own. e: the thing a person writes in. Moving, resizing or turning: e is the first of the things and stands
   twice at the head of s, which then holds all of them (30 at most, those that lie in a frame go with it). The host settles real collisions. */
import { B, nameOf, on, S, say, unshift } from './core.js';
import { tell } from './people.js';
import { paint } from './view.js';
import { finish } from './text.js';
import { busy, stop } from './tools.js';

const LIFE = 3000, alive = new Map(); let held = new Map(), timer = 0, beat = 0; // alive: page -> [what it told last, when]
export const carries = (p) => !!p?.e && p.s?.[0] === p.e && p.s[1] === p.e;
B.holder = (id) => { if (!held.size) return null; for (let n = 0; id && n < 8; n++) { const p = held.get(id); if (p && (!n || carries(p))) return p; id = B.sync.view.get(id)?.f; } return null; };

const mine = () => new Set(B.hand || (B.editing ? [B.editing] : []));
function look() {
  clearTimeout(timer); const s = B.sync, now = performance.now(), next = new Map(), own = mine(); let soon = Infinity, lost = null; if (!s?.me) return;
  for (const id of alive.keys()) if (!s.peers.has(id)) alive.delete(id);
  for (const [id, p] of s.peers) {
    if (alive.get(id)?.[0] !== p) alive.set(id, [p, now]); if (!p.e) continue; const left = LIFE - (now - alive.get(id)[1]); if (left <= 0) continue; soon = Math.min(soon, left);
    const l = carries(p) ? new Set(p.s) : [p.e]; for (const x of l) if (own.has(x)) { if (s.me.peer < id) continue; lost = p; next.set(x, p); } else next.set(x, p); // both took it at the same moment: every page comes to the same answer
  }
  if (lost) { if (B.editing) finish(); else if (busy()) { unshift(); stop(); } S.toast(`${nameOf(lost.m)} was faster`, { kind: 'warn' }); } // what was sent so far the host puts in order
  const was = held; held = next; if (soon < LIFE + 1) timer = setTimeout(look, soon + 20);
  let gone = false; for (const id of B.sel) if (B.holder(id)) { B.sel.delete(id); gone = true; } if (gone) say('sel'); if (was.size || held.size) paint(false);
}
on('peers', look);

// What the others hear of me: the things in the hand, and a sign of life every second as long as I have them
const wrap = () => { const s = B.sync, at = s.at.bind(s); if (s.holds) return; s.holds = true; s.at = (a) => at(B.hand ? { ...a, e: B.hand[0], s: [B.hand[0], ...B.hand].slice(0, 30) } : a); };
const pulse = () => { const any = !!(B.hand || B.editing); if (any && !beat) beat = setInterval(tell, 1000); else if (!any && beat) { clearInterval(beat); beat = 0; } };
on('live', () => { wrap(); look(); }); on('hand', () => { tell(); pulse(); }); on('editing', pulse);
