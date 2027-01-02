/* A colour of one's own on this board. Two people who are here never keep the same one: the newcomer takes a free one at once; when
   several come at the same moment, all of them work out the same answer from the list of people: whoever stands later in it gives way. */
import { B, PEOPLE, keep, me, nameOf, on } from './core.js';

const key = () => 'color:' + B.id, any = () => { let c = keep.get('color', null); if (!Number.isInteger(c)) keep.set('color', c = Math.floor(Math.random() * PEOPLE.length)); return c; };
export const boardColor = () => { const c = keep.get(key(), null); return Number.isInteger(c) ? c : any(); }; // what this board gave, else the liked one
export const takenBy = () => { const m = new Map(); for (const x of B.sync?.members.values() || []) if (x.here && !x.ban && x.id !== me()) m.set(x.color || 0, x.name); return m; }; // colour -> who here has it
// own: typed in just now, not what this page knows by itself. After the host erased a name only that counts
export function wear(color, name = nameOf(me()), own = false) { keep.set(key(), color); B.sync.who.color = color; B.sync.who.name = name; B.sync.send({ t: 'name', name, color, ...(own ? { own: 1 } : {}) }); }
let wish = -1, wishAt = 0, fresh = false; function settle(came) {
  if (B.sync?.state !== 'live') return; const all = [...B.sync.members.values()], mine = all.find((m) => m.id === me()); if (!mine) return; if (came) fresh = false; const c = mine.color || 0; if (c === wish) wish = -1; else if (wish >= 0 && Date.now() - wishAt < 3000) return; // my last change is still on its way
  const here = all.filter((m) => (m.here || m === mine) && !m.ban), at = here.indexOf(mine), same = (m) => (m.color || 0) === c, before = here.slice(0, at), gone = new Set(all.filter((m) => !here.includes(m)).map((m) => m.color || 0));
  const clash = came ? here.some((m) => m !== mine && same(m)) || (keep.get(key(), null) === null && !keep.get('ownColor', false) && gone.has(c)) : before.some(same); if (!clash) { if (came) keep.set(key(), c); return; }
  const used = new Set(here.filter((m) => m !== mine).map((m) => m.color || 0)), free = PEOPLE.map((_, i) => i).filter((i) => !used.has(i)); if (!free.length) return; // more people than colours
  const good = free.filter((i) => !gone.has(i)), nth = before.filter((m, i) => before.findIndex((x) => (x.color || 0) === (m.color || 0)) < i).length; // those before me who have to change as well take the ones before mine
  const l = good.length > nth ? good : free; wish = l[(came ? Math.floor(Math.random() * l.length) : nth) % l.length]; wishAt = Date.now(); wear(wish);
}
let soon = 0; on('live', () => { fresh = true; settle(true); }); on('members', () => { if (fresh) settle(true); /* the host lists a newcomer a moment after the board is there */ clearTimeout(soon); soon = setTimeout(() => settle(false), 1200); }); // those who have been here longer wait: the newcomer changes first
