/* Puts things from another program on the board: first the pictures, then frames, things and lines in small pieces. All of it is one
   step for undo, and Cancel leaves the board, and this person's own undo and redo, as they were. The page is handed in, so the
   automatic tests run the very same file against a real host. */
import { LIMITS, weight } from '../shared/schema.js';
import { many, asGray, weightOf } from './miro-map.js';

const PIECE = 250, HEAVY = 120_000, AHEAD = 4; // things in one piece, and how heavy it may be; edits the host hasn't answered yet
const FATAL = ['full', 'disk', 'view', 'session', 'line']; // after these no other picture would get there either

// ---- is there room? Asked before anything is placed
const share = (sync) => (sync.me?.role === 'host' ? 1 : LIMITS.guestShare);
export function noRoom(sync, objs) { // '' or what to tell the person
  const most = Math.floor((sync.limits?.objects || LIMITS.objects) * share(sync)), heavy = (sync.limits?.weight || LIMITS.weight) * share(sync), n = objs.length, has = sync.view.size, way = sync.me?.role === 'host' ? 'Choose a new board, or export it in parts.' : 'Export it in parts.'; // only the host can make one
  if (n > most) return `This board has ${many(n, 'thing')}. A Commons board holds ${most.toLocaleString('en-US')}. Export it in parts.`;
  if (has + n > most) return `This needs room for ${many(n, 'thing')}, and this board has room for ${Math.max(0, most - has).toLocaleString('en-US')} more. ${way}`;
  const w = weightOf(objs); if (w > heavy) return 'This board holds more words and drawings than a Commons board can. Export it in parts.'; return weightOf(sync.view.values()) + w > heavy ? `This board has no room for so many words and drawings. ${way}` : '';
}
// Pictures: how much room they need, and which ones to leave out so that the rest fits. The biggest files go first
export function pictureRoom(files, used, most) {
  const l = [...files].map(([key, f]) => [key, f.size || 0]), need = l.reduce((n, p) => n + p[1], 0), left = Math.max(0, most - used); if (need <= left) return null; const out = new Set(); let now = need; for (const [key, size] of l.sort((p, q) => q[1] - p[1])) { if (now <= left) break; out.add(key); now -= size; } const mb = (n) => Math.max(0, Math.round(n / 1e6)) + ' MB'; return { need: mb(need), left: mb(left), out };
}

// ---- hears what the host says. A board object has no way to stop listening, so there is one ear for each board
const ears = new WeakMap();
function listen(sync) { let e = ears.get(sync); if (!e) { ears.set(sync, e = { refused: '', wake: null }); sync.on('refused', (r) => { e.refused ||= r.why || 'bad'; e.wake?.(); }); for (const n of ['change', 'state', 'saved']) sync.on(n, () => e.wake?.()); } e.refused = ''; return e; }
const next = (e) => new Promise((f) => { const t = setTimeout(done, 100); function done() { clearTimeout(t); e.wake = null; f(); } e.wake = done; }); // the host has said something, or a moment has passed

/* o: {sync, objs, pics: Map of a thing's id to its picture, files: {picture: file}, order: pictures, largest first, skip: Set of pictures to leave out, gesture,
       edit(steps, {gesture}), bring(file) -> {src}, tell({step: 'pictures' | 'things', n, of}), stopped(), breathe()}
   -> {done, ids, missing, left} or {done: false, why}: '' the person pressed Cancel, else what went wrong. Then nothing of it is on the board. */
export async function place(o) {
  const { sync, gesture, edit, tell = () => {}, stopped = () => false, breathe = () => new Promise((f) => setTimeout(f)) } = o, ear = listen(sync), out = o.skip || new Set(); let objs = o.objs, missing = 0;
  const full = noRoom(sync, objs); if (full) return { done: false, why: full };

  const src = new Map(), keys = (o.order || []).filter((k) => !out.has(k)); let halt = '';
  for (const [i, key] of keys.entries()) { if (stopped()) return { done: false, why: '' }; tell({ step: 'pictures', n: i, of: keys.length }); if (halt) break; try { const p = await o.bring(o.files[key]); src.set(key, p.src); } catch (e) { console.warn('a picture did not get there:', e.message); if (FATAL.includes(e.message)) halt = e.message; } }
  if (stopped()) return { done: false, why: '' };
  if (o.pics?.size) objs = objs.map((v) => { const key = o.pics.get(v.id); if (!key) return v; if (src.has(key)) return { ...v, src: src.get(key) }; if (!out.has(key)) missing++; return asGray(v, out.has(key) ? '' : 'Picture missing'); });

  const undos = sync.undos.slice(), redos = sync.redos, back = () => { // everything of this gesture goes, wherever it is in the list, and the two lists are as before
    for (const e of sync.undos.filter((u) => u.gesture === gesture).reverse()) sync.turn([e], []);
    const others = sync.undos.filter((u) => u.gesture !== gesture && !undos.includes(u)); sync.undos = [...undos, ...others]; if (!others.length) sync.redos = redos;
  };
  const wrong = () => (ear.refused ? 'refused' : sync.state === 'out' ? 'out' : !['edit', 'host'].includes(sync.me?.role) ? 'view' : sync.side?.priv ? 'private' : '');
  const end = (why) => { back(); return { done: false, why: { '': '', refused: { full: 'This board is full. Nothing was brought in.', private: PRIVATE }[ear.refused] || 'The board did not take all of it, so nothing was brought in.', out: 'The connection to this board has ended.', view: 'You may no longer change this board. What had arrived stays on it.', private: PRIVATE }[why] }; };
  let n = 0; while (n < objs.length) {
    if (stopped()) return end(''); const bad = wrong(); if (bad) return end(bad);
    if (sync.queue.length > AHEAD) { await next(ear); continue; }
    const steps = []; let heavy = 0; while (n < objs.length && steps.length < PIECE && (heavy < HEAVY || !steps.length)) { const v = objs[n++]; heavy += weight(v); steps.push(['+', v]); }
    if (!edit(steps, { gesture })) return end(wrong() || 'refused'); tell({ step: 'things', n, of: objs.length }); await breathe();
  }
  while (sync.queue.length) { if (stopped()) return end(''); const bad = wrong(); if (bad) return end(bad); await next(ear); } // not finished before the host has all of it
  if (ear.refused) return end('refused'); return { done: true, ids: objs.map((v) => v.id), missing, left: objs.filter((v) => out.has(o.pics?.get(v.id))).length, halt };
}
export const PRIVATE = 'Private notes are on. Bring the board in when they are over.';
