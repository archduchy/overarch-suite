/* Where everything is, in plain lists of numbers, lowest thing first: what lies in a part of the board is found without touching all the things.
   Kept up to date lazily: only what changed, what the hand moves, and what hangs on either (lines, mind maps, cards in a kanban) is looked at again. */
import { boxOf, covered, get, layers, movedIds, turn, watch } from './core.js';
import { edgeOf } from './geo.js';
import { kind } from './kinds.js';

const HANGS = new Set(['node', 'card', 'kan', 'tab']), OFF = 0, ON = 1, FRAME = 2; let list = null, n = 0, X, Y, R, D, M, F, at = new Map(), ties = new Map(), ends = new Map(), odd = new Set(), hides = new Map(), dirty = new Set(), all = true, was = [], seenTurn = -1;
const lists = (k) => [X, Y, R, D, M] = [0, 0, 0, 0, 0].map(() => new Float64Array(k)), reach = (o) => edgeOf(o) + (o.t === 'line' ? 12 + o.sw * 3 + (o.tx || o.cs ? 200 : 0) : o.t === 'pen' || o.t === 'shape' ? o.sw : o.t === 'img' ? o.bw || 0 : kind(o).wide?.(o) || 0); // how far it is painted beyond its box
watch((ids) => { if (!ids) all = true; else for (const id of ids) dirty.add(id); });
function tie(id, o) { // a line and the things it holds on to
  const had = ends.get(id); if (had) { if (o?.t === 'line' && had[0] === o.a.o && had[1] === o.e.o) return; for (const e of had) ties.get(e)?.delete(id); ends.delete(id); }
  if (o?.t === 'line' && (o.a.o || o.e.o)) { ends.set(id, [o.a.o, o.e.o]); for (const e of [o.a.o, o.e.o]) if (e) { if (!ties.has(e)) ties.set(e, new Set()); ties.get(e).add(id); } }
}
function look(i, id) {
  const o = get(id); if (!o) { F[i] = OFF; return; } const b = boxOf(o); X[i] = b.x; Y[i] = b.y; R[i] = b.x + b.w; D[i] = b.y + b.h; M[i] = reach(o); F[i] = covered(o) ? OFF : o.t === 'frame' ? FRAME : ON;
  tie(id, o); if (HANGS.has(o.t)) odd.add(id); else odd.delete(id); if (o.t === 'frame') hides.set(id, `${o.hd}${o.f}`);
}
function fresh() {
  const l = layers(); if (l === list && turn() === seenTurn && !all) return; seenTurn = turn(); const again = new Set(dirty); dirty.clear(); const now = movedIds(); for (const id of was) again.add(id); for (const id of now) again.add(id); was = [...now];
  if (!all) for (const id of again) if (hides.has(id)) { const o = get(id); if (!o || hides.get(id) !== `${o.hd}${o.f}`) { all = true; break; } } // what is in a frame comes or goes with it
  if (!all && again.size > 3000) all = true;
  if (all) { all = false; list = l; n = l.length; lists(n + 64); F = new Uint8Array(n + 64); at = new Map(); ties = new Map(); ends = new Map(); odd = new Set(); hides = new Map(); for (let i = 0; i < n; i++) { at.set(l[i], i); look(i, l[i]); } return; }
  if (l !== list) { // some came, went or changed their height: the rest is only moved along
    const old = [X, Y, R, D, M], f = F, had = at; list = l; n = l.length; lists(n + 64); F = new Uint8Array(n + 64); at = new Map(); const to = [X, Y, R, D, M]; for (let i = 0; i < n; i++) { const id = l[i], j = had.get(id); at.set(id, i); if (j === undefined) again.add(id); else { for (let k = 0; k < 5; k++) to[k][i] = old[k][j]; F[i] = f[j]; } }
    for (const id of had.keys()) if (!at.has(id)) { tie(id, null); odd.delete(id); hides.delete(id); again.add(id); }
  }
  if (again.size && odd.size) for (const id of odd) again.add(id); for (const id of [...again]) for (const x of ties.get(id) || []) again.add(x); for (const id of again) { const i = at.get(id); if (i !== undefined) look(i, id); }
}
export function within(x, y, w, h, o = {}) { // -> ids whose painted part touches this one, lowest first. o.title: how far the title of a frame reaches up; o.small: things smaller than this are left out
  fresh(); const out = [], r = x + w, d = y + h, t = o.title || 0, s = o.small || 0; for (let i = 0; i < n; i++) { const f = F[i]; if (!f) continue; const m = f === FRAME ? t : M[i]; if (X[i] - m < r && R[i] + m > x && Y[i] - m < d && D[i] + m > y && (!s || R[i] - X[i] > s || D[i] - Y[i] > s)) out.push(list[i]); } return out;
}
export function pulled(most) { // what the hand moves and what hangs on it, or null when it is nothing or too much
  const l = [...movedIds()]; if (!l.length || l.length > most) return null; fresh(); const out = new Set(l); if (l.some((id) => odd.has(id))) for (const id of odd) out.add(id); for (const id of [...out]) for (const x of ties.get(id) || []) out.add(x); return out.size > most ? null : out;
}
export function whole() { fresh(); let x = Infinity, y = Infinity, r = -Infinity, d = -Infinity; for (let i = 0; i < n; i++) if (F[i]) { if (X[i] < x) x = X[i]; if (Y[i] < y) y = Y[i]; if (R[i] > r) r = R[i]; if (D[i] > d) d = D[i]; } return n && r > -Infinity ? { x, y, w: r - x, h: d - y } : null; }
