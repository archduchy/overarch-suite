/* What comes onto the board and leaves it: copy and paste, pictures, lists and tables, dropped files, saving as picture or file.
   Pasted things come from anywhere: every object goes through cleanObject, every picture is painted anew. */
import { LIMITS, picFits, cleanObject, cleanText, empty, newId } from '../shared/schema.js';
import { B, S, $, add, boxOf, canEdit, change, covered, download, edit, el, gesture, get, icon, inView, isHost, keep, layers, middle, nameOf, on, proofed, round, say, selected, toBoard, toScreen } from './core.js';
import { KINDS } from './kinds.js';
import { bounds, settle, union } from './geo.js';
import { findLinks, tidy } from './rich.js';
import { asLink } from './thing-link.js';
import { film } from './thing-gif.js';
import { send, why } from './thing-send.js';
import { byLayer, look, textSize } from './draw.js';
import { bitmapNow, blobOf, giveBlob, overlays, paint, showBox, stage } from './view.js';
import { copies, remove, withInside } from './acts.js';
import { noteSize } from './tools.js';
import { finish, richOf } from './text.js';
import { api } from './people.js';
import { plural, strip } from './ui.js';
import { ONLY_WORDS, RTB, fromMiro } from './miro-words.js';
import { newCard } from './kind-card.js';
import { seatsNow } from './kind-kanban.js';
import { cellsOf, copyCells, cutCells, pasteCells, picks, tableFrom, words1 } from './kind-table.js';
import { listOf, outline, plantList, topped } from './kind-mind.js';
import { read } from './grid.js';

const KIND = 'application/x-commons-board', NOTHING = { kind: 'warn' };
const here = () => (B.mouse ? toBoard(...B.mouse) : middle()); // where the mouse is, or the middle of the screen
const seeNew = (list) => { const b = union(list.map(boxOf)); if (!inView(b, -10 / B.cam.z) || b.w * B.cam.z > B.size.w || b.h * B.cam.z > B.size.h) showBox(b, 80, B.cam.z); };
const say1 = (o) => (o.tx || '').trim(), wordsOf = (l) => l.map((o) => (o.t === 'tab' ? KINDS.tab.texts(o) : o.t === 'node' ? (o.p && l.some((q) => q.id === o.p) ? '' : outline([o.id])) : say1(o))).filter(Boolean).join('\n');

// ---- copy
function packed() { // {board, from, objs, pics}: the same form as a saved board
  const ids = new Set(withInside([...B.sel])), objs = layers().filter((id) => ids.has(id)).map(get).map((o) => (o.t === 'node' && !ids.has(o.p) ? topped(o) : o)), pics = {}; let room = 4e6; // the clipboard also lands in the browser's small memory
  for (const o of objs) if (o.t === 'img' && !pics[o.src]) { const m = bitmapNow(o.src); if (!m) continue; const c = document.createElement('canvas'), f = Math.min(1, 1600 / Math.max(m.width, m.height)); c.width = Math.max(1, m.width * f); c.height = Math.max(1, m.height * f); c.getContext('2d').drawImage(m, 0, 0, c.width, c.height); const d = c.toDataURL('image/webp', 0.86); if (d.length > room) continue; room -= d.length; pics[o.src] = d.slice(d.indexOf(',') + 1); }
  const tg = new Set(objs.flatMap((o) => o.tg || [])); for (const id of tg) { const t = B.sync.view.get(id); if (t) objs.push(t); } objs.push(...cellsOf(objs)); return { board: 1, from: B.id, objs, pics };
}
function copy(e) {
  if (!B.sel.size || inField(e)) return false; if (!B.sync.may('save')) { e.preventDefault(); S.toast('The host has switched off copying on this board', { kind: 'warn' }); return false; } if (picks()) { e.preventDefault(); keep.set('clip', null); return copyCells(e.clipboardData); }
  const p = packed(), l = p.objs.filter((o) => KINDS[o.t]), one = l.length === 1 && l[0].t === 'tab' && l[0].cl.length && l[0].rw.length ? words1(l[0]) : null, text = one?.text.trim() ? one.text.replace(/\r\n/g, '\n') : wordsOf(l) || plural(l.length, 'thing') + ' from a board', json = JSON.stringify(p); e.preventDefault(); e.clipboardData.setData('text/plain', text); if (one) e.clipboardData.setData('text/html', one.html); e.clipboardData.setData(KIND, json); keep.set('clip', { text, p: json.length < 4.5e6 ? p : { ...p, pics: {} } }); return true;
}
const typing = (n) => /^(INPUT|TEXTAREA|SELECT)$/.test(n?.tagName || '') || !!n?.isContentEditable, inField = (e) => typing(e.target) || S.busy() || !B.sync?.me || !!getSelection()?.toString();
document.addEventListener('copy', copy); document.addEventListener('cut', (e) => { if (!canEdit()) return; const cells = !!picks(); if (cells && selected()[0].lk) return; if (copy(e)) { if (cells) cutCells(); else remove(); } });

// ---- paste
document.addEventListener('paste', (e) => {
  if (typing(e.target) || S.busy() || !B.sync?.me) return; const d = e.clipboardData; if (!d) return; e.preventDefault(); const same = sameAt > 0; sameAt = 0; if (!canEdit()) { S.toast('You can only look at this board', NOTHING); return; } take(d, here(), same);
});
// Ctrl+Shift+V: where it was copied from, also on another board. The browser hands over only the plain words for it; what they stand for is remembered here.
let sameAt = 0; addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || (e.code !== 'KeyV' && e.key.toLowerCase() !== 'v') || typing(e.target) || S.busy() || !B.sync?.me) return; if (e.repeat) { e.preventDefault(); return; }
  const now = sameAt = performance.now(); setTimeout(() => { if (sameAt === now) { sameAt = 0; if (canEdit()) say('pastesame'); } }, 300); // a browser that sends no paste for this key
}, true);
const inPlace = (text) => { const mem = keep.get('clip', null); if (!mem || (text !== null && mem.text !== text)) return false; insert(mem.p, null); return true; };
const readClip = async () => { if (!navigator.clipboard?.readText) return null; try { return (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'); } catch (e) { if (e.name !== 'NotAllowedError') console.error(e); return null; } }; // null: the page may not read it
on('pastesame', async () => { const t = await readClip(); if (inPlace(t)) return; if (t) putText(t, here()); else S.toast('There is nothing from a board to paste'); });
function take(d, at, same) {
  if (same && inPlace(d.getData('text/plain').replace(/\r\n/g, '\n'))) return;
  if (picks() && !d.getData(KIND) && pasteCells(d)) return;
  const own = d.getData(KIND), text = d.getData('text/plain'); if (own) { let p; try { p = JSON.parse(own); } catch { p = null; } if (p) { insert(p, at); return; } }
  const mem = keep.get('clip', null); if (mem && text && mem.text === text.replace(/\r\n/g, '\n')) { insert(mem.p, at); return; }
  if (text && fromMiro(d.getData('text/html'))) { putText(text, at); S.toast(ONLY_WORDS, { ms: 9000, button: { text: 'Bring in from Miro', run: () => say('miro') } }); return; }
  const files = [...(d.files || [])]; if (files.length && !(text && /\t/.test(text))) { putFiles(files, at); return; } // a copied table carries a picture of itself along
  if (text && (linkOn(text) || asMap(text, at))) return; const rich = !/\t/.test(text) && richOf(d); if (rich) { const l = oneText(rich.tx, at, rich.rt), n = lines(rich.tx); if (l.length && n.length > 1) S.toast('Text put on the board', { ms: 8000, button: { text: 'Notes instead', run: () => { remove(l.map((o) => o.id)); notes(inRows(first(n)), at); } } }); return; }
  if (text) putText(text, at);
}
function linkOn(text) { // an address pasted while one thing is selected becomes its link
  const o = B.sel.size === 1 && selected()[0]; if (!o || o.lk || /\s/.test(text.trim()) || !/^(https?:|mailto:)/i.test(text.trim()) || empty(o.t, 'url') === undefined) return false; const u = asLink(text); if (!u) return false; const was = o.url || ''; change([o.id], { url: u }, { gesture: gesture() }); S.toast('The link is on it now', { ms: 8000, button: { text: 'As a text instead', run: () => { change([o.id], { url: was }, { gesture: gesture() }); oneText(text, here()); } } }); return true;
}
on('paste', async (at) => { // from a menu: where the page may not read the clipboard, what was copied here last
  const mem = keep.get('clip', null), p = at || here(), t = await readClip(); if (t === null) { if (mem) insert(mem.p, p); else S.toast('Press Ctrl+V to paste'); return; } if (picks() && t && pasteCells({ getData: (k) => (k === 'text/plain' ? t : '') })) return; if (mem && mem.text === t) insert(mem.p, p); else if (t) putText(t, p); else S.toast('Press Ctrl+V to paste this');
});
const bytes = (b64) => { const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Blob([a]); };
function sameTags(objs, same, g) { // tags that came along: the ones with the same word here, or new ones -> old id: id here
  const have = [...B.sync.view.values()].filter((o) => o.t === 'tag'), out = new Map(), steps = []; for (const raw of objs) { let t = null; try { t = raw?.t === 'tag' && cleanObject(raw); } catch { /* not a tag */ } if (!t || out.size >= 200) continue; const h = have.find((x) => (same && x.id === t.id) || x.tx.toLowerCase() === t.tx.toLowerCase()); if (h) out.set(t.id, h.id); else { const id = newId(); steps.push(['+', { id, t: 'tag', tx: t.tx, c: t.c }]); have.push({ id, tx: t.tx }); out.set(t.id, id); } } if (steps.length) edit(steps, { gesture: g }); return out;
}
export async function insert(p, at) { // at: the middle of it; null: where it lay
  if (!p || !Array.isArray(p.objs)) { S.toast('There is nothing in it that fits on a board', NOTHING); return []; } const g = gesture(); const every = p.objs.slice(0, LIMITS.objects).map((o) => { try { return cleanObject(o); } catch { return null; } }).filter(Boolean), broken = p.objs.length - every.length; if (broken) S.toast(broken === 1 ? '1 thing in it is damaged or too much and was left out' : `${broken} things in it are damaged or too many and were left out`, NOTHING); const inner = every.filter((o) => o.t === 'cell'); let l = every.filter((o) => KINDS[o.t]).sort(byLayer), lost = 0; if (!l.length) { S.toast('There is nothing in it that fits on a board', NOTHING); return []; }
  const same = p.from === B.id && !p.other, tag = sameTags(p.objs, same, g); l = l.map((o) => (o.tg ? { ...o, tg: o.tg.map((t) => tag.get(t)).filter(Boolean) } : o)); const seen = new Set(); l = l.filter((o) => !seen.has(o.id) && seen.add(o.id)); const srcs = [...new Set(l.filter((o) => o.t === 'img').map((o) => o.src))], now = new Map();
  for (const s of srcs) { if (same) { now.set(s, s); continue; } const b = p.pics?.[s]; if (typeof b !== 'string') continue; try { now.set(s, (await bringPicture(bytes(b.slice(b.indexOf(',') + 1)))).src); } catch { /* counted below */ } }
  l = l.filter((o) => o.t !== 'img' || now.has(o.src) || (lost++, false)).map((o) => (o.t === 'img' ? { ...o, src: now.get(o.src) } : o)); if (lost) S.toast(plural(lost, 'picture') + ' could not come along', NOTHING); if (!l.length) return [];
  const by = new Map(l.map((o) => [o.id, o])), box = union(l.filter((o) => o.t !== 'line').map((o) => bounds(o)).concat(l.filter((o) => o.t === 'line').flatMap((o) => [o.a, o.e].filter((q) => !by.has(q.o)).map((q) => ({ x: q.x, y: q.y, w: 0, h: 0 })))));
  const seats = at && l.every((o) => o.t === 'card') && seatsNow(l.length); if (seats) { l.sort((p, q) => p.y - q.y || p.x - q.x); return add(copies(l).map((o, i) => ({ ...o, ...seats[i], g: '' })), { gesture: g }); } // cards go into the column that is in use
  const out = add(copies([...l, ...inner], at ? Math.round(at[0] - box.x - box.w / 2) : 0, at ? Math.round(at[1] - box.y - box.h / 2) : 0, (id) => by.get(id)), { gesture: g }); if (out.length) seeNew(out); return out;
}

// ---- lists and tables become notes, one line becomes a text
export function cells(text) { // tab-separated, with quoted cells as spreadsheets write them
  const rows = [[]]; let cur = '', q = false; const t = text.replace(/\r\n?/g, '\n').replace(/\n$/, ''); for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"' && !cur) q = true; else if (c === '\t') { rows[rows.length - 1].push(cur); cur = ''; } else if (c === '\n') { rows[rows.length - 1].push(cur); cur = ''; rows.push([]); } else cur += c; }
  rows[rows.length - 1].push(cur); return rows;
}
const first = (l, n = 1000) => { if (l.length > n) S.toast(`Only the first ${n} of ${l.length} lines came along`, NOTHING); return l.slice(0, n); };
export const lines = (text) => text.split(/\r?\n/).map((s) => s.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, '').trim()).filter(Boolean);
export function notes(rows, at, g = gesture()) { // rows of cells; empty ones stay free
  const [w, h] = noteSize(), gap = Math.round(h * 0.1), cols = Math.max(...rows.map((r) => r.length)), x0 = at[0] - (cols * (w + gap) - gap) / 2, y0 = at[1] - (rows.length * (h + gap) - gap) / 2, out = [];
  rows.forEach((r, j) => r.forEach((t, i) => { const tx = cleanText(t, LIMITS.text)?.trim(); if (tx) out.push({ t: 'note', x: round(x0 + i * (w + gap)), y: round(y0 + j * (h + gap)), w, h, c: B.style.note, tx }); })); const l = add(out, { gesture: g }); if (l.length) seeNew(l); return l;
}
export function cardsOf(l, at, g = gesture()) { // one card for each line, in columns of ten
  const x0 = at[0] - (Math.ceil(l.length / 10) * 300 - 20) / 2, n = Math.min(10, l.length), out = first(l).map((t, i) => newCard({ x: round(x0 + Math.floor(i / 10) * 300), y: round(at[1] - n * 40 + (i % 10) * 84), tx: (cleanText(t, 5000) || '').slice(0, 500).trim() })).filter((o) => o.tx), v = add(out, { gesture: g }); if (v.length) seeNew(v); return v;
}
let offered = 0; const offer = (text, buttons) => { clearTimeout(offered); const end = () => { clearTimeout(offered); strip('offer', ''); }; strip('offer', text, [...buttons.map(([t, run]) => [t, () => { end(); run(); }]), ['Keep', end]]); offered = setTimeout(end, 9000); }; // what else the pasted could become
export const inRows = (l) => { const n = l.length <= 5 ? l.length : Math.ceil(Math.sqrt(l.length * 1.4)), out = []; for (let i = 0; i < l.length; i += n) out.push(l.slice(i, i + n)); return out; };
const oneText = (text, at, rt) => { const tx = cleanText(rt ? text : text.replace(/\r\n?/g, '\n').trim(), LIMITS.text); if (!tx) return []; const long = tx.split('\n').some((s) => s.length > 60), o = { t: 'text', x: 0, y: 0, w: 420, h: 20, aw: long ? 0 : 1, tx, ...B.style.text, al: 'l', b: 0, i: 0, rt: tidy(rt || findLinks(tx).map(([a, e, u]) => [a, e, 0, u])) }, s = textSize({ ...o, id: 'measure' }); if (!long) o.w = s.w; o.h = s.h; o.x = round(at[0] - o.w / 2); o.y = round(at[1] - o.h / 2); const l = add([o]); if (l.length) seeNew(l); return l; };
export const most = (rows) => { const w = Math.min(100, Math.max(1, ...rows.map((r) => r.length))), n = Math.min(50, Math.floor(5000 / w)); if (rows.length > n || rows.some((r) => r.length > w)) S.toast(`Only the first ${n} rows and ${w} columns were taken`, NOTHING); return rows.slice(0, n).map((r) => r.slice(0, w)); };
function putTable(rows, at, ...more) { const l = tableFrom(rows, at); if (l.length) { seeNew(l); offer('Table made', [['Notes instead', () => { remove(l.map((o) => o.id)); notes(most(rows), at); }], ...more.map(([t, run]) => [t, () => { remove(l.map((o) => o.id)); run(); }])]); } return l; }
function asMap(text, at) { // lines that stand further in become a mind map; with a thought selected any lines go under it
  const o = B.sel.size === 1 && selected()[0], P = o && o.t === 'node' && !o.lk ? o : null, l = listOf(text, !!P); if (!l || (!P && seatsNow(1))) return null; const out = plantList(l, at, P); if (!out.length) return out; seeNew(out.filter((q) => !covered(q)));
  if (!P) offer('Mind map made', [['Notes instead', () => { remove(out.map((q) => q.id)); notes(inRows(first(lines(text))), at); }], ['One text instead', () => { remove(out.map((q) => q.id)); oneText(text, at); }]]); return out;
}
export function putText(text, at) {
  const map = asMap(text, at); if (map) return map;
  const instead = (l, t, ...more) => offer(t, [...more, ['One text instead', () => oneText(text, at)]].map(([words, run]) => [words, () => { remove(l.map((o) => o.id)); run(); }]));
  if (/\t/.test(text)) return putTable(read(text), at, ['One text instead', () => oneText(text, at)]);
  const l = lines(text), seats = l.length && seatsNow(Math.min(l.length, 500)); if (seats) first(l, 500); if (seats) return add(seats.map((s, i) => newCard({ x: at[0], y: at[1], tx: (cleanText(l[i], 5000) || '').slice(0, 500), ...s })), { gesture: gesture() });
  if (l.length < 2) return oneText(text, at); const n = notes(inRows(first(l)), at); if (n.length) instead(n, plural(n.length, 'note') + ' made, one for each line', ['Cards instead', () => cardsOf(l, at)]); return n;
}
on('many', () => { // Enter: the next note; Ctrl+Enter or the button: put them on the board
  const t = proofed(el('textarea', 'many')), row = el('div', 'btns'), count = el('p', 'tip'), go = S.btn('Make notes', 'primary', () => { const l = lines(t.value); d.close(); if (l.length) notes(inRows(first(l)), middle()); }); t.placeholder = 'Write a note, Enter begins the next one'; t.setAttribute('aria-label', 'Notes, one on each line'); t.oninput = () => { const n = lines(t.value).length; count.textContent = n ? plural(n, 'note') : 'Ctrl+Enter puts them on the board'; }; t.oninput(); row.append(S.btn('Make cards', '', () => { const l = lines(t.value); d.close(); if (l.length) cardsOf(l, middle()); }), go);
  const d = S.dialog({ title: 'Many notes at once', body: [t, count, row], quick: true }); t.focus(); t.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go.click(); } };
});
// The words of what is selected, for any other program
on('copytext', async () => {
  const text = wordsOf(selected().sort((a, b) => { const p = boxOf(a), q = boxOf(b); return Math.abs(p.y - q.y) > Math.min(p.h, q.h) * 0.5 ? p.y - q.y : p.x - q.x; }));
  if (!text) return; try { await navigator.clipboard.writeText(text); S.toast('Text copied', { kind: 'ok' }); } catch { S.toast('The browser did not let the page copy', NOTHING); }
});

// ---- pictures
const LONG = LIMITS.imageLong, SHORT = LIMITS.imageSide; // the most a picture may have on its long and its short side
async function open(blob) { // also for files createImageBitmap does not know (SVG)
  try { return await createImageBitmap(blob); } catch { const u = URL.createObjectURL(blob), i = new Image(); try { i.src = u; await i.decode(); if (!i.naturalWidth) i.width = 1024; return i; } finally { setTimeout(() => URL.revokeObjectURL(u), 10_000); } }
}
export async function shrink(blob) { // painted anew: as big as a board takes, no hidden facts from the camera
  const m = await open(blob), W = m.naturalWidth || m.width, H = m.naturalHeight || m.height || W; if (!W || !H) throw new Error('empty'); let f = Math.min(1, LONG / Math.max(W, H), SHORT / Math.min(W, H)); const c = document.createElement('canvas'), make = (type, q) => new Promise((k) => c.toBlob(k, type, q));
  for (let n = 0; n < 6; n++) { c.width = Math.max(1, Math.round(W * f)); c.height = Math.max(1, Math.round(H * f)); const k = c.getContext('2d'); k.imageSmoothingQuality = 'high'; k.drawImage(m, 0, 0, c.width, c.height); let b = await make('image/webp', n ? 0.75 : 0.9); if (b && b.type !== 'image/webp' && b.size > 1_500_000) { k.globalCompositeOperation = 'destination-over'; k.fillStyle = '#fff'; k.fillRect(0, 0, c.width, c.height); b = await make('image/jpeg', 0.86); } if (b && b.size <= LIMITS.imageBytes * 0.98 && picFits(c.width, c.height)) { m.close?.(); return { blob: b, w: c.width, h: c.height, W, H }; } f *= 0.75; }
  throw new Error('big');
}
const stands = (why) => S.toast(why === 'host' ? 'It does not move here: the host takes only still pictures' : 'It does not move here: it could not be made ready as a moving picture', NOTHING);
// A file from this person -> {src, w, h, W, H, blob} on the host. A picture that moves goes as it moves; where the host does not take such ones, its first moment goes.
export async function bringPicture(file, tell = () => {}) {
  if (file.size > 60e6) throw new Error('size'); let halt = ''; const m = await film(file, (p) => tell('Getting ready', p)).catch((e) => { console.error(e); halt = 'film'; return null; }); if (m?.cut) S.toast(`Only the first ${m.cut[0]} of ${m.cut[1]} pictures of the moving one came along`, NOTHING); // halt: why it stands still
  if (m) try { const r = await send(m.blob, (p) => tell('Sending', p)); giveBlob(r.src, m.blob); return { ...m, src: r.src, moves: true }; } catch (e) { if (e.message !== 'picture') throw e; halt = 'host'; }
  const s = await shrink(file), r = await send(s.blob, (p) => tell('Sending', p)); giveBlob(r.src, s.blob); return { ...s, src: r.src, stopped: halt };
}
export const wait = (x, y, w, h) => { const box = { x, y, w, h, tx: 'Getting ready', p: 0 }; waiting.add(box); paint(false); return { box, tell: (tx, p) => { box.tx = tx; box.p = p; paint(false); }, end: () => { waiting.delete(box); paint(false); } }; }; // the place for something that is on its way
const waiting = new Set(); // pictures on their way: a box with a word, until they are there
overlays.push((k) => { for (const w of waiting) { const [x, y] = toScreen(w.x, w.y); k.fillStyle = look.light ? 'rgba(120,120,140,.25)' : 'rgba(160,160,180,.22)'; k.strokeStyle = look.blue; k.setLineDash([6, 5]); k.fillRect(x, y, w.w * B.cam.z, w.h * B.cam.z); k.strokeRect(x, y, w.w * B.cam.z, w.h * B.cam.z); k.setLineDash([]); k.fillStyle = look.ink; k.font = '13px "Segoe UI",system-ui,sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle'; const X = x + w.w * B.cam.z / 2, Y = y + w.h * B.cam.z / 2, W = Math.min(160, w.w * B.cam.z - 24); if (W < 30) continue; k.fillText(`${w.tx} ${Math.round(w.p * 100)} %`, X, Y - 8, w.w * B.cam.z - 8); k.fillStyle = 'rgba(128,128,140,.4)'; k.beginPath(); k.roundRect(X - W / 2, Y + 8, W, 5, 2.5); k.fill(); k.fillStyle = look.blue; k.beginPath(); k.roundRect(X - W / 2, Y + 8, Math.max(5, W * w.p), 5, 2.5); k.fill(); } });
export async function putFiles(files, at) {
  if (files.some((f) => /\.rtb$/i.test(f.name))) { S.toast(RTB, { kind: 'error', ms: 12000 }); files = files.filter((f) => !/\.rtb$/i.test(f.name)); if (!files.length) return []; }
  const papers = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)); if (papers.length) { const P = await import('./thing-pdfin.js').catch((e) => { console.error(e); return null; }); if (!P) S.toast('PDFs cannot be opened here', NOTHING); else for (const f of papers) await P.putPdf(f, at); if (papers.length === files.length) return []; }
  const boards = files.filter((f) => /\.(commons|json)$/i.test(f.name)), pics = files.filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i.test(f.name)).slice(0, 30), texts = files.filter((f) => /^text\/(plain|csv|tab)/.test(f.type) && f.size < 2e6);
  for (const f of boards) try { const p = JSON.parse(await f.text()); await insert({ ...p, other: true }, at); } catch { S.toast(`"${f.name}" is not a board file`, NOTHING); }
  for (const f of texts) { const t = (await f.text()).replace(/^\ufeff/, ''); if (/csv/.test(f.type) || /\.csv$/i.test(f.name)) putTable(read(t), at); else putText(t, at); }
  if (!boards.length && !pics.length && !texts.length) { S.toast('Only pictures, PDFs, texts and board files can be put on a board', NOTHING); return []; } if (!pics.length) return [];
  const g = gesture(), out = []; let x = at[0]; const most = [Math.min(900, (B.size.w * 0.55) / B.cam.z), (B.size.h * 0.6) / B.cam.z]; const bad = []; let stopped = '';
  for (const [i, f] of pics.entries()) {
    const place = wait(x - 120, at[1] - 80, 240, 160);
    try { const m = await bringPicture(f, place.tell), s = Math.min(1, most[0] / m.W, most[1] / m.H), w = Math.max(24, round(m.W * s)), h = Math.max(8, round(w * m.h / m.w)); stopped ||= m.stopped; out.push(...add([{ t: 'img', src: m.src, x: round(i ? x : x - w / 2), y: round(at[1] - h / 2), w, h, tx: cleanText(f.name || '', LIMITS.title, false) || '' }], { gesture: g })); x = (i ? x : x - w / 2) + w + 20; } catch (e) { bad.push([f, e]); if (['full', 'disk', 'view', 'session'].includes(e.message)) { for (const g of pics.slice(i + 1)) bad.push([g, e]); place.end(); break; } }
    place.end();
  }
  if (bad.length) { const [f, e] = bad[0], n = (f.name || 'The picture').slice(0, 40); S.toast(bad.length === 1 ? `${n}: ${why(e)}` : `${plural(bad.length, 'picture')} did not get onto the board. ${n}: ${why(e)}`, { kind: 'error', button: { text: 'Try again', run: () => putFiles(bad.map((b) => b[0]), at) } }); }
  if (stopped) stands(stopped); if (out.length) seeNew(out); return out;
}
const instead = (id, src, w, h, g) => { const o = get(id); if (o) change([id], settle(o, { src, h: round(o.w * h / w), cp: [] }), { gesture: g || gesture() }); };
on('swap', (id) => { // another picture in the same place: from this PC, or one that is on the board already
  const was = get(id), l = was ? [...new Map([...B.sync.view.values()].filter((o) => o.t === 'img' && o.src !== was.src).map((o) => [o.src, o])).values()].slice(0, 60) : []; if (!l.length) { if (was) say('pick', id); return; }
  const grid = el('div', 'swaps'), links = [], file = S.btn('From this PC', 'primary', () => { d.close(); say('pick', id); }); file.prepend(icon('picture')); let d = null;
  for (const o of l) { const b = el('button', 'swap'), n = el('img'); b.type = 'button'; b.setAttribute('aria-label', o.tx || 'A picture of this board'); n.alt = ''; b.append(n); blobOf(o.src).then((x) => { links.push(n.src = URL.createObjectURL(x)); }).catch(() => { b.disabled = true; n.replaceWith(el('span', 'tip', 'Not loaded')); }); b.onclick = () => { if (n.naturalWidth) instead(id, o.src, n.naturalWidth, n.naturalHeight); d.close(); }; grid.append(b); }
  d = S.dialog({ title: 'Another picture', body: [file, el('p', 'tip', 'Or one that is on this board'), grid] }); Promise.resolve(d.done).finally(() => links.forEach((u) => URL.revokeObjectURL(u)));
});
on('pick', (id) => { // choose files; with an id: another picture in the same place
  const i = el('input'); i.type = 'file'; i.accept = 'image/*' + (id ? '' : ',.pdf,.json,.csv,.txt,.rtb'); i.multiple = !id; i.hidden = true; document.body.append(i); i.oncancel = () => i.remove();
  i.onchange = async () => { const l = [...i.files]; i.remove(); if (!l.length) return; if (!id) { putFiles(l, middle()); return; } const was = get(id), b = was && boxOf(was), place = wait(b?.x || 0, b?.y || 0, b?.w || 200, b?.h || 200); try { const m = await bringPicture(l[0], place.tell), o = get(id); if (o) instead(id, m.src, m.w, m.h); if (m.stopped) stands(m.stopped); } catch (e) { S.toast(`${(l[0].name || 'The picture').slice(0, 40)}: ${why(e)}`, { kind: 'error' }); } place.end(); }; i.click();
});
on('saveimg', async (o) => { try { const b = await blobOf(o.src); download((o.tx || 'picture').replace(/\.\w{3,4}$/, '') + ({ 'image/png': '.png', 'image/jpeg': '.jpg' }[b.type] || '.webp'), b); } catch { S.toast('The picture could not be loaded', NOTHING); } });
on('miro', (o) => import('./miro.js').then((m) => m.open(o)).catch((e) => { console.error(e); S.toast('That could not be opened', { kind: 'error' }); }));
// Dropped from outside
let over = 0; const shade = (y) => stage.classList.toggle('dropping', y);
stage.addEventListener('dragenter', (e) => { e.preventDefault(); over++; shade(true); }); stage.addEventListener('dragleave', () => { if (--over <= 0) { over = 0; shade(false); } }); stage.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = canEdit() ? 'copy' : 'none'; });
stage.addEventListener('drop', (e) => { e.preventDefault(); over = 0; shade(false); if (!canEdit()) return; const at = toBoard(e.clientX - B.size.left, e.clientY - B.size.top), files = [...e.dataTransfer.files], text = e.dataTransfer.getData('text/plain'); if (files.length) putFiles(files, at); else if (text) putText(text, at); });
addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => e.preventDefault()); // never leave the board for a file that missed it

export { render, savePicture } from './thing-export.js'; // as a picture or a PDF

// ---- as a file, and notes as a table
const base64 = (blob) => new Promise((f, bad) => { const r = new FileReader(); r.onload = () => f(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = bad; r.readAsDataURL(blob); });
export async function saveBoard(alone) { // alone: without the host's help, from what this page has
  finish(); let less = ''; const name = `${B.sync.name || 'Board'}.json`; if (isHost() && !alone) try { if (await download(name, await (await api(`boards/${B.id}/file`)).blob())) S.toast('Board saved as a file', { kind: 'ok' }); return; } catch (e) { console.error(e); less = 'The host did not make the file, so it holds what this page has'; }
  const objs = [...B.sync.view.values()], pics = {}; let gone = 0; for (const src of new Set(objs.filter((o) => o.t === 'img').map((o) => o.src))) try { pics[src] = await base64(await blobOf(src)); } catch { gone++; }
  if (await download(name, new Blob([JSON.stringify({ board: 1, name: B.sync.name, saved: Date.now(), objs, pics })], { type: 'application/json' }))) S.toast([gone ? `Saved, but ${plural(gone, 'picture')} could not be loaded` : 'Board saved as a file', less].filter(Boolean).join('. '), { kind: gone || less ? 'warn' : 'ok' });
}
export const table = (rows) => '\ufeff' + rows.map((r) => r.map((v) => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n'); // a cell never starts a formula
on('csv', (l) => { const n = l.filter((o) => o.t === 'note' || o.t === 'card'), more = n.some((o) => o.t === 'card'); n.sort((a, b) => (Math.abs(a.y - b.y) > a.h * 0.5 ? a.y - b.y : a.x - b.x)); download((B.sync.name || 'notes') + '.csv', new Blob([table([['Text', 'Colour', 'Written by', 'Tags', ...(more ? ['Description', 'Person', 'From', 'To', 'Done'] : [])], ...n.map((o) => [o.tx, o.c, o.by ? nameOf(o.by) : '', (o.tg || []).map((t) => get(t)?.tx || '').filter(Boolean).join(', '), ...(more ? [o.ds || '', o.wh || '', o.d1 || '', o.d2 || '', o.dn ? 'Yes' : ''] : [])])])], { type: 'text/csv' })); });
