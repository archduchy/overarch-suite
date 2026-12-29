/* The end of being here: taken off the board, the board deleted, the link switched off, a password set. Nothing of the board stays in
   this page then. It is emptied at once and loaded again, so that drawn pictures and lists are gone for certain. What this person
   wrote and could not send any more stays theirs: it can be saved as a file. */
import { stepId } from '../shared/schema.js';
import { $, B, S, changed, download, el, me, on, say } from './core.js';
import { paint } from './view.js';
import { closeDialogs, closePop, closeSide, plural, strip } from './ui.js';
import { close as closeTalk } from './talk.js';

// Who I am here is also kept beside the unsent work: after the page was loaded again nobody tells it any more
const mine = () => me() || B.sync?.store?.get('me:' + B.id) || ''; on('welcome', () => { if (me()) B.sync.store?.set('me:' + B.id, me()); });
const others = (s) => s[0] === '+' && s[1].by && s[1].by !== mine(); // bringing back what somebody else made
// The own things and words that never got to the host
export function ownWork() {
  const made = new Map(), from = B.sync?.view; if (!B.sync) return [];
  for (const e of B.sync.queue) for (const s of e.ops) {
    const id = stepId(s); if (s[0] === '-') made.delete(id); else if (s[0] === '+') { if (!others(s) && !['set', 'rea'].includes(s[1].t)) made.set(id, { ...s[1] }); }
    else if (made.has(id)) Object.assign(made.get(id), s[2]); else if (s[2].tx?.trim()) { const o = from.get(id) || {}; made.set(id, { id, t: 'note', x: o.x || 0, y: o.y || 0, w: 200, h: 200, c: 'yellow', tx: s[2].tx, rt: s[2].rt || [] }); }
  }
  const out = []; let row = 0; for (const o of made.values()) {
    if (['cmt', 'msg', 'say'].includes(o.t)) { out.push({ id: o.id, t: 'note', x: 260 * row++, y: -260, w: 200, h: 200, c: 'lightblue', tx: o.tx }); continue; }
    const p = { ...o }; for (const k of ['by', 'at', 'g', 'lk']) delete p[k]; for (const k of ['f', 'o', 'p', 'th']) if (typeof p[k] === 'string' && p[k] && !made.has(p[k])) { if (p.t === 'cell' || p.t === 'node') p.lost = 1; delete p[k]; } for (const k of ['a', 'e']) if (p.t === 'line' && p[k]?.o && !made.has(p[k].o)) p[k] = { ...p[k], o: '' };
    if (p.lost) { if (p.tx?.trim()) out.push({ id: p.id, t: 'note', x: 260 * row++, y: -520, w: 200, h: 200, c: 'yellow', tx: p.tx }); } else out.push(p);
  } return out;
}
export const saveOwn = async () => { const objs = ownWork(); if (await download('My unsent work.json', new Blob([JSON.stringify({ board: 1, name: 'My unsent work', saved: Date.now(), objs, pics: {} })], { type: 'application/json' }))) S.toast(`${plural(objs.length, 'thing')} saved as a file. Open it from the list of boards of any Commons.`, { kind: 'ok', still: true }); };

// Empties the page and its copy of the board
export function wipe() {
  const s = B.sync, bye = document.documentElement.classList; bye.add('gone');
  for (const e of s.queue) { e.ops = e.ops.filter((x) => !others(x)); for (const k in e.old) e.old[k] = ''; e.by = new Map(); for (const x of e.ops) { const id = stepId(x); if (e.by.has(id)) e.by.get(id).push(x); else e.by.set(id, [x]); } } s.queue = s.queue.filter((e) => e.ops.length); s.unsafe = [];
  s.keep(); for (const k of ['base', 'view', 'members', 'peers', 'hush', 'texts']) s[k] = new Map(); s.side = { timer: null, vote: null, priv: null, show: null }; s.past = []; s.sets = []; s.undos = []; s.redos = []; s.name = ''; s.epoch = ''; s.rev = -1; s.followed = { on: [], off: [] };
  B.follow = ''; B.sel.clear(); B.hits = null; changed(null); closeTalk(); closePop(); closeSide(); closeDialogs(); $('#side').hidden = true;
  for (const n of ['private', 'vote', 'show', 'hint', 'line', 'role']) strip(n, ''); for (const n of document.querySelectorAll('.menu,.pop,.toast,.start')) n.remove(); for (const n of document.querySelectorAll('#side,.thread,#strips,.faces,#sky')) n.replaceChildren(); $('.showbar') && ($('.showbar').hidden = true); bye.remove('showing', 'showfull', 'sideon'); $('#title').textContent = '';
  document.title = $('.wtitle .name').textContent; paint(); say('change', null); say('peers');
}
