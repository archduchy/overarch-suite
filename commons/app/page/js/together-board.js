/* The board's own settings, the same for everybody: background, grid, where newcomers begin. And the small picture of the board for the list of boards. */
import { SETTINGS, fingerprint } from '../shared/schema.js';
import { $, B, S, boxOf, canEdit, edit, el, get, isHost, keep, layers, on, say, viewBox } from './core.js';
import { NEAR, bitmapNow, camFor, fitAll, goTo, loose, paint } from './view.js';
import { color, drawObject, look, setLook } from './draw.js';
import { union } from './geo.js';
import { api } from './people.js';
import { act } from './together-keys.js';
import { boss, rights } from './together-rights.js';
import { live, off, titleOf } from './together-bits.js';
import { swatches } from './ui.js';

const own = () => B.sync?.view.get(SETTINGS) || {}; let mineGrid = B.set.grid;
// The board may say which grid everybody sees; what this person likes stays kept under it
Object.defineProperty(B.set, 'grid', { enumerable: true, configurable: true, get: () => [mineGrid, 'dots', 'lines'][own().gr || 0], set: (v) => { if (own().gr) S.toast('The grid is set for the whole board'); else mineGrid = v; } });
Object.defineProperty(B.set, 'toJSON', { enumerable: false, value() { return { ...this, grid: mineGrid }; } });
export const gridFixed = () => !!own().gr;
const rgb = (c) => { const k = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); k.fillStyle = c; k.fillRect(0, 0, 1, 1); return k.getImageData(0, 0, 1, 1).data; };
let was = ''; function wear() { const bg = own().bg || '', now = bg + look.light; setLook(window.Look.light()); if (bg && bg !== 'none') { look.back = color(bg); const [r, g, b] = rgb(look.back), bright = (r * 299 + g * 587 + b * 114) / 1000; look.dot = bright > 128 ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.14)'; } $('#stage').style.background = bg && bg !== 'none' ? look.back : ''; was = bg + look.light; if (now !== was || bg) paint(); }
addEventListener('look', wear); let last = null; on('change', () => { const o = B.sync.view.get(SETTINGS); if (o !== last) { last = o; wear(); paint(); say('boardset'); } }); on('welcome', wear);
export const firstView = () => { const v = own().sv; return Array.isArray(v) && v.length === 4 ? camFor({ x: Math.min(v[0], v[2]), y: Math.min(v[1], v[3]), w: Math.abs(v[2] - v[0]), h: Math.abs(v[3] - v[1]) }, 0, NEAR) : null; };
const put = (p) => edit([['+', { id: SETTINGS, t: 'set', bg: own().bg || '', gr: own().gr || 0, sv: own().sv || [], ...p }]]);
export function boardSettings() { // only colours that change with light and dark: any other could hide the writing in one of them
  const b = el('div', 'setbody'), v = viewBox(), can = canEdit() && live(); const draw = () => {
    b.replaceChildren(); const bg = swatches(['none', 'softgray', 'softred', 'softorange', 'softyellow', 'softgreen', 'softteal', 'softblue', 'softviolet', 'softpink'], own().bg || 'none', (c) => put({ bg: c === 'none' ? '' : c }), { cols: 5, own: false, label: 'Background' }), sv = el('div', 'btns wrap'), has = !!firstView();
    sv.append(off(S.btn('Use this view', 'small', () => { put({ sv: [v.x, v.y, v.x + v.w, v.y + v.h].map((n) => Math.round(n)) }); draw(); S.toast('Newcomers begin here', { kind: 'ok' }); }), !can)); if (has) sv.append(S.btn('Go there', 'small', () => { d.close(); home(); }), off(S.btn('Clear', 'small', () => { put({ sv: [] }); draw(); }), !can));
    b.append(S.row('Background', bg), S.row('Grid', S.seg([['0', 'Everyone\u2019s own'], ['1', 'Dots'], ['2', 'Lines']], String(own().gr || 0), (x) => put({ gr: +x }), 'Grid for everybody')), S.row('First view', sv, has ? 'Whoever comes for the first time begins at the chosen place.' : 'Whoever comes for the first time sees everything.')); if (isHost() && B.key) b.append(coverRow()); if (boss()) b.append(S.row('Rights', S.btn('Who may do what', 'small', () => { d.close(); rights(); }))); if (!can) for (const n of b.querySelectorAll('button,input')) if (n.textContent !== 'Go there') n.disabled = true;
  }; draw(); const d = S.dialog({ title: 'Settings of this board', body: b, quick: true });
}
export const home = () => { const c = firstView(); loose(); if (c) goTo(c); else fitAll(); };
act('rights', { text: 'Who may do what', icon: 'shield', when: boss, run: rights }); act('boardset', { text: 'Settings of this board', icon: 'gear', when: () => canEdit(), run: boardSettings }); act('home', { text: 'Go to the first view', group: 'View', icon: 'home', keys: ['Alt+Home'], run: home });

// ---- the small picture: only the host's page makes it, seldom, and never with words that are private
let due = 0, sentAt = 0, sent = null, busy = false, no = 0; const GAP = 60_000, REST = 8_000;
export const thumbs = { made: 0, gap: GAP, rest: REST }; // for tests
export function drawThumb(frame = '', w = 640) { // the whole board, or what one frame shows
  const all = layers().map((id) => B.sync.view.get(id)).filter(Boolean), F = frame && get(frame), l = all.map((o) => (o.pv || B.sync.hush.has(o.id) || (B.sync.side.priv && o.t === 'note' && B.sync.words(o).own) ? { ...o, tx: '', rt: [], veil: true } : o)), b = F ? boxOf(F) : union(l.map(boxOf)), c = document.createElement('canvas'), h = Math.round(w / 1.6); c.width = w; c.height = h; const k = c.getContext('2d'); k.fillStyle = look.back; k.fillRect(0, 0, w, h); if (!b) return c;
  const s = F ? Math.min(w / b.w, h / b.h) : Math.min(1.2, 600 / Math.max(1, b.w), 360 / Math.max(1, b.h)), by = new Map(l.map((o) => [o.id, o])); k.setTransform(s, 0, 0, s, w / 2 - (b.x + b.w / 2) * s, h / 2 - (b.y + b.h / 2) * s); for (const o of l) { try { drawObject(k, o, { get: (id) => by.get(id) || get(id), picture: (src) => bitmapNow(src), scale: s, editing: '', rough: l.length > 800 }); } catch (e) { console.error(e); } } return c;
}
// A frame as the picture of the board in the host's list; it stays until the board's own picture is asked for again
async function cover(id) {
  try { if (!id) await api(`boards/${B.id}/cover/remove`, {}); else { let blob = null; for (const w of [1000, 640, 400]) { blob = await new Promise((f) => drawThumb(id, w).toBlob(f, 'image/png')); if (blob?.size <= 400_000) break; } await api(`boards/${B.id}/cover`, blob); } S.toast(id ? 'This frame is the picture of the board now' : 'The picture follows the board again', { kind: 'ok' }); } catch { S.toast('The picture could not be changed', { kind: 'error' }); }
}
const coverRow = () => { const fr = [...B.sync.view.values()].filter((o) => o.t === 'frame'), b = S.btn('Choose', 'small', async () => { const v = await S.menu(b, [{ text: 'The whole board', value: 'all', icon: 'map' }, ...(fr.length ? ['-', ...fr.slice(0, 60).map((f) => ({ text: titleOf(f), value: f.id, icon: 'frame' }))] : [])], { label: 'Picture in the list of boards' }); if (v) cover(v === 'all' ? '' : v); }); return S.row('Picture in the list of boards', b, 'The whole board or one frame. A picture of your own: in the list, in the menu of the board.'); };
const next = () => sentAt + thumbs.gap * Math.min(60, 2 ** no); // the gap is over
async function make() {
  due = 0; if (!isHost() || !B.key || !live() || busy) return; if (document.hidden || B.dragging || B.editing || Date.now() < next() - 20) { plan(); return; } /* planned while the last one was on its way: that one counts */ sent ??= keep.get('thumb:' + B.id, ''); const print = fingerprint(B.sync.view) + '|' + look.back; if (print === sent) return; busy = true; const epoch = B.sync.epoch; // the host takes none from before something was erased
  try { let blob = null; for (const w of [640, 440, 300]) { blob = await new Promise((f) => drawThumb('', w).toBlob(f, 'image/png')); if (blob?.size <= 400_000) break; } await api(`boards/${B.id}/thumb/${epoch}`, blob); thumbs.made++; no = 0; sent = print; keep.set('thumb:' + B.id, sent); } catch (e) { if (epoch !== B.sync.epoch) plan(); else console.error(e); if (!(e instanceof TypeError) && e.message !== 'busy' && epoch === B.sync.epoch) { sent = print; no++; } /* a TypeError: no host there to refuse it; busy: it is just closing */ } sentAt = Date.now(); busy = false;
}
// The host refused the picture: the same one is not sent again, and the next one waits twice as long each time, an hour at most
const plan = () => { if (!B.key || !isHost()) return; if (!due) due = setTimeout(make, Math.max(thumbs.rest, next() - Date.now())); };
on('change', plan); on('live', plan); on('erased', () => { sent = ''; keep.set('thumb:' + B.id, ''); no = 0; sentAt = 0; plan(); }); // the host has thrown the old one away
