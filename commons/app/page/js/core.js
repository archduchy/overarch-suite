/* What all parts of the board page share: the board, what is selected, the tool in the hand, and the way to change things. */
import { bounds, over, union } from './geo.js';
import { KINDS, rank } from './kinds.js';
import { follow } from './rich.js';
import { LIMITS, newId } from '../shared/schema.js';

export const $ = (s, n = document) => n.querySelector(s);
export const S = window.Suite;
export const { el, icon } = S;
export const proof = !!window.pywebview?.api?.win_words; // red lines under misspelled words: only in the app's own window, from its own list. A browser has none of it
export const proofed = (n) => { if (proof) n.spellcheck = true; return n; }; // a field for sentences, not for names, addresses and search words
export const keep = { // this browser's own memory; it may be switched off (private window)
  get(k, other = null) { try { const v = localStorage.getItem(k); return v === null ? other : JSON.parse(v); } catch (e) { console.error(e); return other; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { console.error(e); return false; } },
  raw(k) { try { return localStorage.getItem(k); } catch (e) { console.error(e); return null; } },
  drop(k) { try { localStorage.removeItem(k); } catch (e) { console.error(e); } },
};
// x, y: the place on the board in the top left corner of the screen; z: screen pixels for one unit
export const B = { sync: null, id: '', key: '', cam: { x: -400, y: -300, z: 1 }, size: { w: 1, h: 1 }, sel: new Set(), tool: 'select', editing: '', mouse: null, dragging: false, gone: new Set(), ends: new Map(), follow: '', voting: false,
  style: { note: 'yellow', card: 'white', kind: 'rect', fl: 'none', st: 'auto', sw: 2, pen: { c: 'auto', sw: 3 }, mark: { c: 'yellow', sw: 18 }, line: { k: 'c', ha: 0, he: 1, da: 0, sw: 1, c: 'auto' }, text: { fs: 14, c: 'auto' }, ...keep.get('style', {}) },
  hits: null, device: keep.raw('device') || 'mouse',
  set: { wheel: 'auto', grid: 'dots', gridsnap: false, snap: true, map: true, done: false, talk: true, cursors: true, letters: true, start: true, ...keep.get('set', {}) } };
// How the hand moves over the board: 'mouse' (the wheel zooms, dragging empty space moves the board, with Shift it selects) or 'touchpad' (two fingers move, dragging selects)
export const nav = () => (B.set.wheel === 'auto' ? B.device : B.set.wheel);
export const saveStyle = () => { keep.set('style', B.style); say('kept'); }, saveSet = () => { keep.set('set', B.set); say('set'); };

const ears = {};
export const on = (n, f) => { (ears[n] ||= []).push(f); };
export const say = (n, v) => { for (const f of ears[n] || []) f(v); };

export const role = () => B.sync?.me?.role || 'view';
export const isHost = () => role() === 'host', canEdit = () => role() === 'edit' || isHost(), canTalk = () => canEdit() || role() === 'comment';
export const me = () => B.sync?.me?.id;
export const nameOf = (id) => B.sync.members.get(id)?.name || 'Somebody';
export const PEOPLE = ['#e5484d', '#d9730d', '#a37b00', '#2f8f3a', '#0f8a7e', '#0b7fab', '#3f6dff', '#6e56cf', '#a144af', '#d6409f', '#8d6b4b', '#64707d']; // all of them carry white letters
export const colorOf = (id) => PEOPLE[(B.sync.members.get(id)?.color || 0) % 12];
export const clock = (ms) => { const d = new Date(ms), now = new Date(), s = S.when(d); return d.toDateString() === now.toDateString() ? s.slice(11) : s; };

// ---- objects as they are shown: while the hand moves them, their new values lie here and only go out now and then
const moved = new Map(); // id -> {patch, base, obj}
const said = new Map(); // private notes: id -> the note with the words this person may see
export function get(id) {
  let v = B.sync.view.get(id); if (!v) return undefined; if (v.t === 'note' && (v.pv || B.sync.hush.has(id))) { let s = said.get(id); if (!s || s.of !== v) { const w = B.sync.words(v); said.set(id, s = { of: v, o: { ...v, tx: w.tx, rt: w.rt, veil: w.hidden } }); } v = s.o; } const m = moved.get(id), real = KINDS[v.t]?.real; if (!m) return real ? real(v) : v;
  if (m.base !== v) { m.base = v; m.raw = { ...v, ...m.patch }; } if (!real) return m.raw; const r = real(m.raw); if (m.of !== r) { m.of = r; m.obj = 'x' in m.patch ? { ...r, x: m.patch.x, y: m.patch.y } : r; } return m.obj;
}
let turns = 0; export const turn = () => turns, movedIds = () => moved.keys(); // turn: another number whenever something may lie elsewhere
export const shift = (id, patch) => { turns++; moved.set(id, { patch, base: null, obj: null }); };
export const isMoved = (id) => moved.has(id);
export function unshift() { turns++; moved.clear(); }

const boxes = new Map(); // lines only: [line, one end's object, the other's, box]
export function boxOf(o) {
  if (o.t !== 'line') return bounds(o); // a turned thing: the upright box around it
  const a = o.a.o ? get(o.a.o) : null, e = o.e.o ? get(o.e.o) : null, had = boxes.get(o.id); if (had && had[0] === o && had[1] === a && had[2] === e) return had[3];
  const b = bounds(o, get); if (boxes.size > 20_000) boxes.clear(); boxes.set(o.id, [o, a, e, b]); return b;
}

// All things that are drawn, lowest first
let order = [], stale = true; const known = new Map(); // id -> [z, kind]
const sortKey = (a, b) => rank(a) - rank(b) || a.z - b.z || (a.id < b.id ? -1 : 1);
export function layers() {
  if (stale) { stale = false; order = [...B.sync.view.values()].filter((o) => KINDS[o.t]).sort(sortKey).map((o) => o.id); known.clear(); for (const id of order) known.set(id, B.sync.view.get(id).z); }
  return order;
}
export function covered(o) { let f = o.f && get(o.f); for (let n = 0; f && n < 8; n++) { if (f.hd) return true; f = f.f && get(f.f); } return !!KINDS[o.t]?.away?.(o); } // lies in a frame whose content is hidden, or in something folded up
const eyes = []; export const watch = (f) => { eyes.push(f); }; // hears of changes before anything is drawn or asked
export function changed(ids) {
  turns++; groups = null; for (const f of eyes) f(ids);
  if (!ids) said.clear(); else if (said.size) for (const id of ids) said.delete(id);
  if (!ids) { stale = true; boxes.clear(); } else if (!stale) {
    const out = []; for (const id of ids) { const o = B.sync.view.get(id), k = known.get(id); if (o && !KINDS[o.t]) continue; if (!o ? k !== undefined : k !== o.z) out.push(id); }
    if (out.length > 200) stale = true; else if (out.length) { // a few: put in their places, the others stay
      const go = new Set(out.filter((id) => known.has(id))), l = go.size ? order.filter((id) => !go.has(id)) : order.slice(); order = l;
      for (const id of out) { const o = B.sync.view.get(id); if (!o) { known.delete(id); continue; } known.set(id, o.z); let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1, x = B.sync.view.get(l[m]); if (x && sortKey(x, o) < 0) a = m + 1; else b = m; } l.splice(a, 0, id); }
    }
  }
  let gone = false; for (const id of B.sel) if (!B.sync.view.has(id)) { B.sel.delete(id); gone = true; }
  if (gone) say('sel');
}
export const comments = () => [...B.sync.view.values()].filter((o) => o.t === 'cmt');
export const everything = () => union(layers().map((id) => boxOf(get(id))));

// ---- selection
export const selected = () => [...B.sel].map(get).filter(Boolean);
export function select(ids, add = false) { if (!add) B.sel.clear(); for (const id of ids) if (get(id)) B.sel.add(id); say('sel'); }
let groups = null; export const mates = (o) => { if (!o.g) return [o.id]; if (!groups) { groups = new Map(); for (const id of layers()) { const g = B.sync.view.get(id)?.g; if (g) { if (!groups.has(g)) groups.set(g, []); groups.get(g).push(id); } } } return groups.get(o.g) || [o.id]; };
B.holder = () => null; // thing-hold.js: who has a thing in the hand just now or writes in it, if it's somebody else
export const movable = (o) => canEdit() && !o.lk && !B.holder(o.id);

// ---- changes. Everything goes through here.
export const gesture = () => newId(8);
export function edit(steps, o) { if (!steps.length || !canTalk()) return false; const all = steps.length; steps = steps.filter((s) => s[0] === '+' || !B.holder(s[1])); if (!steps.length && all) return false; const ok = B.sync.edit(steps, o); if (!ok) S.toast('That did not fit on the board', { kind: 'warn' }); return ok; }
// The frames in the order in which they are shown: the place somebody gave them, then as one reads
const asMade = (p, q) => (p.at || Infinity) - (q.at || Infinity) || (p.z || 0) - (q.z || 0) || (p.id < q.id ? -1 : 1); export const frameOrder = () => frames().sort((p, q) => (p.no || 1e9) - (q.no || 1e9) || asMade(p, q)); // the set order, and without one the order they were made in
export const topZ = () => { let z = 0; for (const id of layers()) z = Math.max(z, B.sync.view.get(id)?.z || 0); return z; };
export const lowZ = () => { let z = 0; for (const id of layers()) z = Math.min(z, B.sync.view.get(id)?.z || 0); return z; };
export const frames = () => { const out = []; for (const id of layers()) { const o = get(id); if (!o) continue; if (o.t !== 'frame') break; out.push(o); } return out; };
const up1 = (f) => (f.f ? get(f.f) : null), lies = (f, id) => { for (let n = 0; f && n < 8; n++, f = up1(f)) if (f.id === id) return true; return false; }, steps1 = (f) => { let n = 0; for (let q = up1(f); q && n < 8; q = up1(q)) n++; return n; };
const wholly = (f, g) => f.x >= g.x && f.y >= g.y && f.x + f.w <= g.x + g.w && f.y + f.h <= g.y + g.h;
export function frameAt(o, list = frames()) { // the frame an object lies in: judged by its middle, and it may not be bigger than the frame. Of frames in one another the innermost.
  const b = boxOf(o), x = b.x + b.w / 2, y = b.y + b.h / 2, own = o.t === 'frame', tall = own ? Math.max(0, ...list.filter((f) => f.id !== o.id && lies(f, o.id)).map((f) => steps1(f) - steps1(o))) : 0; let best = null;
  for (let i = list.length - 1; i >= 0; i--) { const f = list[i]; if (x < f.x || y < f.y || x > f.x + f.w || y > f.y + f.h || b.w * b.h > f.w * f.h) continue; if (own && (f.w * f.h <= b.w * b.h || lies(f, o.id) || steps1(f) + 1 + tall >= LIMITS.frameDepth)) continue; if (!best || (wholly(f, best) && f.w * f.h < best.w * best.h)) best = f; } return best?.id || '';
}
// Puts new objects on the board, on top of everything
export function add(list, o = {}) {
  if (!canEdit() || !list.length) return []; let z = topZ(); const fr = frames(), by = new Map(list.map((x) => [x.id, x])), top = (v) => { for (let n = 0; v.t === 'node' && by.get(v.p) && n < 500; n++) v = by.get(v.p); return v; }, out = list.map((x) => { const v = { ...x, id: x.id || newId() }; if (v.t !== 'frame' && KINDS[v.t]) { v.z = ++z; if (v.f === undefined) v.f = v.t === 'line' ? '' : frameAt(top(v), fr); } else if (v.t === 'frame') { v.z = ++z; if (v.f === undefined) v.f = frameAt(v, fr); } return v; });
  if (B.sync.view.size + out.length > LIMITS.objects) { S.toast(`The board is full: ${LIMITS.objects.toLocaleString('en-US')} things at most`, { kind: 'warn' }); return []; }
  if (!edit(out.map((x) => ['+', x]), { gesture: o.gesture })) return []; const l = out.filter((x) => KINDS[x.t]); if (o.select !== false) select(l.map((x) => x.id)); return l;
}
// New words without looks of their own keep the looks of the words that stay
export function change(ids, patch, o) { const steps = []; for (const id of ids) { const x = get(id); if (!x || !movable(x)) continue; let p = typeof patch === 'function' ? patch(x) : patch; if (!p) continue; if ('tx' in p && !('rt' in p) && x.rt?.length) p = { ...p, rt: follow(x.tx, x.rt, p.tx) }; steps.push(['=', id, p]); } edit(steps, o); }

// ---- the screen and the board
export const toBoard = (sx, sy) => [B.cam.x + sx / B.cam.z, B.cam.y + sy / B.cam.z];
export const toScreen = (x, y) => [(x - B.cam.x) * B.cam.z, (y - B.cam.y) * B.cam.z];
export const viewBox = () => ({ x: B.cam.x, y: B.cam.y, w: B.size.w / B.cam.z, h: B.size.h / B.cam.z });
export const middle = () => { const v = viewBox(); return [v.x + v.w / 2, v.y + v.h / 2]; };
export const inView = (b, m = 0) => over({ x: b.x - m, y: b.y - m, w: Math.max(b.w, 0.01) + 2 * m, h: Math.max(b.h, 0.01) + 2 * m }, viewBox());
// Ctrl+Shift+. and Ctrl+Shift+, : 1 or -1, on any keyboard; the plain Ctrl+. (also where the dot itself needs Shift) is another key
export const sizeKey = (e) => { if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key === '.' || e.key === ',') return 0; return e.key === '>' || (e.key !== '<' && e.code === 'Period') ? 1 : e.key === '<' || e.code === 'Comma' ? -1 : 0; };
export const round = (v) => Math.round(v * 100) / 100;
export async function toClipboard(text) { // plain http has no clipboard object
  try { await navigator.clipboard.writeText(text); return true; } catch { const t = el('textarea', 'offscreen', text); document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; }
}
export async function download(name, blob) { if (window.saveFile) return window.saveFile(name, blob); const a = el('a'); a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim() || 'board'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); return true; } // true: it is saved, or the browser has taken it over
