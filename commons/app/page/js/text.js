/* Writing: a field that lies exactly over the drawn text and shows the same lines, because both come from layout(). The words and their
   looks are kept here as {tx, rt}; the field is built anew from them after every change (nodes and textContent only), and what is typed
   goes out while it is typed. Only while a word is being composed (IME, phone keyboards) the browser itself writes into the field. */
import { FONT, LINE, baseOf, familyOf, layout, placeOf, tallFor, textSize } from './thing-text.js';
import { color, inked, linkColor, look, markColor, textColor } from './thing-look.js';
import { BOLD, FLAGS, ITALIC, STRIKE, UNDER, address, common, findLinks, item, list as asList, onBlank, onReturn, onTab, paint as paintRun, pieces, renumber, shift, swap, tidy, typed } from './rich.js';
import { fromHtml, part as partOf, toHtml } from './thing-paste.js';
import { settle } from './geo.js';
import { captions } from './thing-line.js';
import { LIMITS, cleanText, link as okLink, newId } from '../shared/schema.js';
import { B, S, add, canEdit, edit, el, gesture, get, nameOf, on, proof, say, select, sizeKey, topZ } from './core.js';
import { camFor, goTo, paint, stage } from './view.js';
import { kind } from './kinds.js';
// A kind with a file of its own says there where its words stand while they are written (words), and how they are kept (save)

const field = el('div', 'write'); field.hidden = true; field.spellcheck = false; field.setAttribute('role', 'textbox'); field.setAttribute('aria-multiline', 'true'); field.setAttribute('aria-label', 'Text'); field.contentEditable = 'plaintext-only'; if (field.contentEditable !== 'plaintext-only') field.contentEditable = 'true'; stage.append(field);
const OWN = 'application/x-commons-text', NO = '\u200b'; // NO: a letter without width, so that the caret can stand in an empty line
let now = null, timer = 0, composing = false, spots = []; // now: {id, draft (not on the board yet), g: one undo step, tx, rt, a, f (the selection), mood (looks for the next letters), sent, past, next}
const one = (o) => !!kind(o).one; // a single line of text
const source = () => (now ? now.draft || (now.spot ? now.spot() : get(now.id)) : null), bare = (o = source()) => !!o && (one(o) || !!kind(o).plain); // bare: no looks, no lists; spot: gives a thing that may not be there yet (a cell)
const grown = (o) => settle(o, bigger(o)), bigger = (o) => { if (o.t !== 'text') { const h = tallFor(o); return h ? { h } : {}; } const s = textSize({ ...o, id: 'writing' }); return o.aw ? { w: s.w, h: s.h, ...(o.al !== 'l' ? { x: Math.round((o.x + (o.w - s.w) * (o.al === 'r' ? 1 : 0.5)) * 100) / 100 } : {}) } : { h: s.h }; };
const cur = () => { const o = source(); if (!o) return null; const v = { ...o, id: 'writing', tx: now.tx, rt: now.rt }, w = kind(o).words; return w ? w(v) : { ...v, ...grown(v) }; };
export const canWrite = (o) => !!o && !!kind(o).write && canEdit() && !o.lk && !o.veil && !B.holder(o.id);
const max = () => (one(source()) ? LIMITS.title : kind(source()).max || LIMITS.text);

export function write(id, o = {}) {
  const x = o.draft || (o.spot ? o.spot() : get(id)); if (!canWrite(x)) return false; if (now) finish();
  for (const p of B.sync.peers.values()) if (p.e === x.id) { S.toast(`${nameOf(p.m)} is writing here`, { kind: 'warn' }); return false; }
  const cap = x.t === 'line' ? o.cap ?? -1 : -1, tx = (cap < 0 ? x.tx : x.cs?.[cap]?.tx) || ''; now = { id: x.id, spot: o.spot, cap, p: o.p, // of a line: which of its texts, and where a new one stands
     draft: o.draft || null, g: o.gesture || gesture(), tx, rt: bare(x) ? [] : x.rt || [], a: tx.length, f: tx.length, mood: null, sent: tx + JSON.stringify(x.rt || []), past: [], next: [], at: 0 }; field.spellcheck = proof && x.t !== 'cell' && x.t !== 'tab'; B.editing = x.id; B.cap = cap; if (!o.draft) select([o.holder || x.id]); else select([]);
  if (one(x) && !o.add) now.a = 0; field.hidden = false; show(false); field.focus({ preventScroll: true }); if (o.at) { const p = under(...o.at); if (p !== null) now.a = now.f = p; } caret(); say('editing'); paint(); if (o.all) { now.a = 0; if (!o.add) caret(); } if (o.add) put(now.a, now.f, o.add);
  if (!one(x) && x.t !== 'text' && (o.spot ? cur() : x).w * B.cam.z < 90 && !o.spot) goTo(camFor(x, 80, 1)); return true;
}

// ---- the field, built from the words
const style = (n, s) => { for (const k in s) if (s[k] !== undefined && s[k] !== '') n.style[k] = s[k]; return n; };
// What is the same stays where it is, down to the letters: a node put in anew loses its red lines until the engine has looked at it again
function renew(box, list, got = new Map()) {
  const was = [...box.childNodes]; let a = 0, b = 0; const n = Math.min(was.length, list.length), same = (p, q) => { if (!p.isEqualNode(q)) return false; pair(p, q); return true; };
  const pair = (p, q) => { got.set(q, p); q.childNodes.forEach((c, i) => pair(p.childNodes[i], c)); };
  while (a < n && same(was[a], list[a])) a++; while (b < n - a && same(was[was.length - 1 - b], list[list.length - 1 - b])) b++;
  const old = was.slice(a, was.length - b), end = was[was.length - b] || null; list.slice(a, list.length - b).forEach((q, i) => {
    const p = old[i]; if (!p || p.nodeName !== q.nodeName) { if (p) p.replaceWith(q); else box.insertBefore(q, end); return; } got.set(q, p);
    if (q.nodeType === 3) { const s = p.data, t = q.data, m = Math.min(s.length, t.length); let x = 0, y = 0; while (x < m && s[x] === t[x]) x++; while (y < m - x && s[s.length - 1 - y] === t[t.length - 1 - y]) y++; if (s !== t) p.replaceData(x, s.length - x - y, t.slice(x, t.length - y)); return; }
    for (const { name } of [...p.attributes]) if (!q.hasAttribute(name)) p.removeAttribute(name); for (const { name, value } of q.attributes) if (p.getAttribute(name) !== value) p.setAttribute(name, value); renew(p, [...q.childNodes], got);
  }); for (const p of old.slice(list.length - a - b)) p.remove(); return got;
}
const built = (...list) => { const got = renew(field, list); for (const s of spots) s.node = got.get(s.node) || s.node; };
function show(place = true) {
  const o = cur(); if (!o) return; spots = []; const text = (box, s, from, to) => { const t = document.createTextNode(s || NO); box.append(t); spots.push({ node: t, from, to, no: !s }); };
  if (one(o)) { const f = document.createDocumentFragment(); text(f, now.tx, 0, now.tx.length); built(...f.childNodes); lay(); if (place) caret(); return; }
  const v = layout(o), runs = pieces(now.tx, now.rt), out = [], ink = inked(o, get, () => linkColor(o)); let box = null;
  const letters = (to, f, t) => { let any = false; for (const r of runs) { const a = Math.max(f, r.from), b = Math.min(t, r.to); if (b <= a) continue; any = true; const s = el('span'), deco = [r.link || r.bits & UNDER || o.u ? 'underline' : '', r.bits & STRIKE || o.xs ? 'line-through' : ''].filter(Boolean).join(' '); style(s, { fontWeight: r.bits & BOLD ? '700' : '', fontStyle: r.bits & ITALIC ? 'italic' : '', textDecorationLine: deco, color: r.colour ? inked(o, get, () => color(r.colour)) || '' : r.link ? ink : '', background: r.marker ? markColor(r.marker) : '' }); text(s, now.tx.slice(a, b), a, b); to.append(s); } return any; };
  for (const l of v.lines) {
    if (l.first) { box = el('div', 'wline'); style(box, l.ind ? { paddingLeft: l.ind + 'px', textIndent: -l.ind + 'px' } : {}); out.push(box); if (l.it) { const m = el('span', 'wmark' + (l.it.mark[0] === '[' ? ' wcheck' : '')), n = l.from - l.start, b = l.it.deep * 2; style(m, { width: l.ind - l.deep + 'px', marginLeft: l.deep + 'px' }); if (l.it.mark[0] === '[') { m.style.setProperty('--b', baseOf(o, v.fs, v.lh) - v.fs * 0.79 + 'px'); m.style.setProperty('--ck', inked(o, get, () => textColor(o))); } if (l.it.mark === '[x]') m.dataset.on = '1'; m.dataset.at = l.start + b; if (b) { const z = el('span', 'wblank'); text(z, now.tx.slice(l.start, l.start + b), l.start, l.start + b); m.append(z); } text(m, now.tx.slice(l.start + b, l.start + n), l.start + b, l.start + n); box.append(m); } } else box.append(el('br'));
    if (!letters(box, l.from, l.to)) text(box, '', l.from, l.from); if (l.next > l.to) { const z = el('span', 'wblank'); letters(z, l.to, l.next); box.append(z); }
  }
  built(...out); lay(o, v); if (place) caret();
}
function lay(o = cur(), v) {
  if (!o) return; const { z, x: cx, y: cy } = B.cam, s = field.style; s.transformOrigin = '0 0';
  if (one(o)) {
    const f = o.t === 'frame' ? 13 : o.fs * z; Object.assign(s, { font: `${o.t === 'frame' ? 600 : 400} ${f}px ${FONT}`, lineHeight: f * 1.5 + 'px', height: f * 1.5 + 'px', color: o.t === 'line' && o.tc && o.tc !== 'auto' ? color(o.tc) : look.ink, background: look.back, width: 'auto', minWidth: '60px', padding: '0 5px', textDecoration: 'none' });
    if (o.t === 'frame') { s.textAlign = 'left'; s.transform = `translate(${(o.x - cx) * z - 5}px,${(o.y - cy) * z - f * 1.5 - 3}px)`; } else { const { cs, tp, tx } = withCap(o, ' '), c = captions({ ...o, cs, tp, tx }, get, now.cap).find((q) => q.i === now.cap); s.textAlign = 'center'; if (c) s.transform = `translate(${(c.x - cx) * z}px,${(c.y - cy) * z}px) rotate(${c.a}rad) translate(-50%,-50%)`; } return;
  }
  v ||= layout(o); const p = placeOf(o, v), r = o.rot || 0, mx = o.x + o.w / 2, my = o.y + o.h / 2;
  Object.assign(s, { font: `${o.i ? 'italic ' : ''}${o.b ? 700 : 400} ${v.fs}px ${familyOf(o)}`, lineHeight: v.lh + 'px', color: inked(o, get, () => textColor(o)), background: 'none', padding: '0', textAlign: o.al === 'l' ? 'left' : o.al === 'r' ? 'right' : 'center', width: p.w + 'px', minWidth: '0', height: 'auto', textDecoration: 'none' });
  s.transform = `translate(${(mx - cx) * z}px,${(my - cy) * z}px) rotate(${r}deg) scale(${z}) translate(${p.x - mx}px,${p.y - my}px)`;
}
const withCap = (o, tx) => { if (now.cap < 0) return { cs: o.cs, tp: now.p ?? o.tp, tx }; const cs = [...(o.cs || [])]; cs[now.cap] = { p: cs[now.cap]?.p ?? now.p ?? 0, tx }; return { cs, tp: o.tp, tx: o.tx }; }; // a line with this text among the others
export const reLay = () => { if (now) lay(); };

// ---- places in the words <-> places in the field
function toNode(at) { let s = null; for (const p of spots) { if (p.from > at) break; if (p.to >= at) s = p; } s ||= spots[spots.length - 1]; return s ? [s.node, s.no ? 1 : Math.min(at - s.from, s.node.length)] : [field, 0]; }
function fromNode(node, off) {
  if (node.nodeType === 3) { const s = spots.find((p) => p.node === node); return s ? (s.no ? s.from : Math.min(s.from + off, s.to)) : null; }
  if (!field.contains(node)) return null; const next = node.childNodes[off]; if (next) { const s = spots.find((p) => next === p.node || next.contains(p.node)) || spots.find((p) => next.compareDocumentPosition(p.node) & 4); if (s) return s.from; } const l = spots.filter((p) => node.contains(p.node)); return l.length ? l[l.length - 1].to : now.tx.length;
}
function caret() { // stands it there already, it is left alone: after a caret set by the page Chromium looks for no misspelled words
  if (!now) return; const sel = getSelection(), [an, ao] = toNode(now.a), [fn, fo] = toNode(now.f); if (sel.anchorNode === an && sel.anchorOffset === ao && sel.focusNode === fn && sel.focusOffset === fo) return; try { sel.setBaseAndExtent(an, ao, fn, fo); } catch (e) { if (e.name !== 'IndexSizeError') throw e; } } // IndexSizeError: the words in the field are not drawn yet
function under(x, y) { const p = document.caretPositionFromPoint?.(x, y), r = p ? [p.offsetNode, p.offset] : (() => { const q = document.caretRangeFromPoint?.(x, y); return q ? [q.startContainer, q.startOffset] : null; })(); return r && field.contains(r[0]) ? fromNode(...r) : null; }
const ends = () => [Math.min(now.a, now.f), Math.max(now.a, now.f)];
const itemAt = (at) => { const a = now.tx.lastIndexOf('\n', at - 1) + 1, e = now.tx.indexOf('\n', at), it = item(now.tx.slice(a, e < 0 ? now.tx.length : e)); return it && { ...it, a, at: a + it.n }; };
document.addEventListener('selectionchange', () => {
  if (!now || composing || document.activeElement !== field) return; const s = getSelection(); if (!s.rangeCount || !field.contains(s.focusNode)) return; let a = fromNode(s.anchorNode, s.anchorOffset), f = fromNode(s.focusNode, s.focusOffset); if (a === null || f === null) return;
  const it = !bare() && a === f && itemAt(f); if (it && f < it.at) { a = f = it.at; if (now.a !== a || now.f !== f) { now.a = a; now.f = f; } caret(); } // the caret never stands in the mark of a list
  if (a !== now.a || f !== now.f) { now.a = a; now.f = f; now.mood = null; } say('caret');
});

// ---- changing the words
function remember(how) { const t = performance.now(), p = now.past[now.past.length - 1]; if (!(p && how && p.how === how && t - now.at < 900)) { now.past.push({ tx: now.tx, rt: now.rt, a: now.a, f: now.f, how }); if (now.past.length > 200) now.past.shift(); } now.at = t; now.next = []; }
function back(from, to) { const p = from.pop(); if (!p) return; to.push({ tx: now.tx, rt: now.rt, a: now.a, f: now.f }); Object.assign(now, { tx: p.tx, rt: p.rt, a: p.a, f: p.f, mood: null }); show(); soon(); say('caret'); }
function set(tx, rt, a, f = a) { if (!bare()) { const r = renumber(tx, rt, a), q = a === f ? r.at : renumber(tx, rt, f).at; tx = r.tx; rt = r.rt; a = r.at; f = q; } Object.assign(now, { tx, rt: tx && !bare() ? rt : [], a, f }); show(); soon(); say('caret'); }
function put(from, to, s, o = {}) { // instead of a part of the text; o.rt: looks of what comes
  const line = one(source()); s = cleanText(s, LIMITS.text, !line) ?? ''; s = s.slice(0, Math.max(0, max() - now.tx.length + to - from)); if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1); if (!s && to <= from) return; remember(o.how); let { tx, rt } = swap(now.tx, now.rt, from, to, s); if (line || bare()) { set(tx, [], from + s.length); return; }
  if (o.rt) rt = tidy([...paintRun(tx, rt, from, from + s.length, { off: 15, link: '', colour: '', marker: '' }).flatMap((r) => (r[1] <= from || r[0] >= from + s.length ? [r] : [])), ...o.rt.map((r) => [r[0] + from, Math.min(r[1], s.length) + from, ...r.slice(2)])].sort((p, q) => p[0] - q[0]));
  else if (now.mood && s) rt = paintRun(tx, rt, from, from + s.length, { on: now.mood.bits, off: 15 & ~now.mood.bits, ...(now.mood.colour !== undefined ? { colour: now.mood.colour } : {}), ...(now.mood.marker !== undefined ? { marker: now.mood.marker } : {}) });
  const mood = now.mood; set(tx, rt, o.caret ?? from + s.length); if (o.how === 'type') now.mood = null; else now.mood = mood;
}
const letter = (at, way) => { const s = way < 0 ? now.tx.slice(Math.max(0, at - 40), at) : now.tx.slice(at, at + 40); if (!s) return at; const l = window.Intl?.Segmenter ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s]; return at + way * l[way < 0 ? l.length - 1 : 0].length; };
const linked = (at) => { const s = now.tx.slice(0, at), a = Math.max(s.lastIndexOf(' '), s.lastIndexOf('\n')) + 1; for (const [f, t, u] of findLinks(s.slice(a))) if (common(now.tx, now.rt, a + f, a + t).link === '') now.rt = paintRun(now.tx, now.rt, a + f, a + t, { link: u }); }; // an address that was just finished
function typeIn(s, from, to) {
  if (bare()) { put(from, to, s, { how: 'type' }); return; } if (/^\s$/.test(s)) linked(from);
  if (s === ' ' && from === to) { const a = now.tx.lastIndexOf('\n', from - 1) + 1, r = onBlank(now.tx, from) || (/^\[\s?x?\]$/i.test(now.tx.slice(a, from)) ? { from: a, to: from, put: /x/i.test(now.tx.slice(a, from)) ? '[x] ' : '[ ] ' } : null); if (r) { put(r.from, r.to, r.put); return; } }
  put(from, to, s, { how: /\s/.test(s) || (to > from && s.length > 1) ? '' : 'type' }); // a whole word for another, as from the menu: a step of its own
}
function enter() { const [a, b] = ends(); if (one(source())) { finish(); return; } if (bare()) { put(a, b, '\n'); return; } linked(a); const r = a === b && onReturn(now.tx, a); if (r) put(r.from, r.to, r.put); else put(a, b, '\n'); }
function erase(how, e) {
  let [a, b] = ends(); if (a === b) {
    const it = !bare() && itemAt(a), backward = /Backward/.test(how); if (backward && it && a === it.at) { if (it.deep) put(it.a, it.a + 2, '', { caret: a - 2 }); else put(it.a, it.at, ''); return; }
    const r = /Word|Line/.test(how) ? e.getTargetRanges?.()[0] : null; if (r) { const p = fromNode(r.startContainer, r.startOffset), q = fromNode(r.endContainer, r.endOffset); if (p !== null && q !== null && p !== q) { a = Math.min(p, q); b = Math.max(p, q); } } if (a === b) { if (backward) a = letter(a, -1); else b = letter(b, 1); }
  } const mood = now.mood, was = b - a === 1 ? null : mood; put(a, b, '', { how: 'back' }); now.mood = was;
}
let typing = null; // with red lines on, the browser puts typed letters in itself, for its checker looks only at what it wrote; then the words here decide as ever, and show() puts right what differs
field.addEventListener('beforeinput', (e) => {
  typing = null; if (!now || composing || e.isComposing || !e.cancelable) return; const t = e.inputType, [a, b] = ends(); if (t === 'insertText' && field.spellcheck) { const s = e.data || ''; typing = () => typeIn(s, a, b); return; } e.preventDefault();
  if (t === 'insertText') typeIn(e.data || '', a, b); else if (t === 'insertParagraph' || t === 'insertLineBreak') enter(); else if (t.startsWith('delete')) erase(t, e); else if (t === 'historyUndo') back(now.past, now.next); else if (t === 'historyRedo') back(now.next, now.past);
  else if (t === 'insertReplacementText' || t === 'insertFromDrop') { const r = e.getTargetRanges?.()[0], p = r ? fromNode(r.startContainer, r.startOffset) : a, q = r ? fromNode(r.endContainer, r.endOffset) : b, s = e.data ?? e.dataTransfer?.getData('text/plain') ?? ''; if (p !== null && q !== null) put(p, q, s); }
});
const read = () => (one(source()) ? field.textContent : [...field.querySelectorAll('.wline')].map((n) => n.textContent).join('\n')).replaceAll(NO, '');
function fromField() { // the browser wrote by itself: take over what stands there now
  if (!now) return; const is = cleanText(read(), max(), !one(source())) ?? now.tx; if (is === now.tx) { show(); return; } const by = is.length - now.tx.length, to = Math.max(0, ends()[1] + by); remember('type'); set(is, typed(now.tx, now.rt, is, to), Math.min(is.length, to));
}
field.addEventListener('compositionstart', () => { composing = true; const [a, b] = ends(); if (now && a !== b) { composing = false; put(a, b, ''); composing = true; } }); field.addEventListener('compositionend', () => { composing = false; fromField(); });
field.addEventListener('input', () => { const f = typing; typing = null; if (composing) return; if (f && now) f(); else fromField(); });

// ---- the looks of a part. The bar and the keys use these while somebody is writing.
export function part() { if (!now || bare()) return null; const o = cur(), [from, to] = ends(), c = { ...common(now.tx, now.rt, from, to) }; if (from === to && now.mood) Object.assign(c, now.mood); for (const [k, bit] of FLAGS) if (o[k]) c.bits |= bit; return { o, from, to, ...c }; }
function apart() { const o = source(), p = {}; let bits = 0; for (const [k, bit] of FLAGS) if (o[k]) { bits |= bit; p[k] = 0; } if (!bits) return; now.rt = paintRun(now.tx, now.rt, 0, now.tx.length, { on: bits }); if (now.draft) Object.assign(now.draft, p); else edit([['=', now.id, { ...p, tx: now.tx, rt: now.rt }]], { gesture: now.g }); } // whole-text looks become looks of all letters
export function look1(what) { // {on, off, link, colour, marker} for the selection, or for the next letters
  if (!now || bare()) return; const [a, b] = ends(), o = source(); if (what.off && FLAGS.some(([k, bit]) => o[k] && bit & what.off)) apart();
  if (a === b) { const c = part(); now.mood = { bits: (c.bits | (what.on || 0)) & ~(what.off || 0), ...(what.colour !== undefined ? { colour: what.colour } : now.mood?.colour !== undefined ? { colour: now.mood.colour } : {}), ...(what.marker !== undefined ? { marker: what.marker } : now.mood?.marker !== undefined ? { marker: now.mood.marker } : {}) }; show(); say('caret'); }
  else { remember(); now.rt = paintRun(now.tx, now.rt, a, b, what); show(); soon(); say('caret'); } hold();
}
export function insertText(s) { if (!now) return; const [a, b] = ends(); put(a, b, s); hold(); } // an emoji out of the picker
export const flip = (bit) => { const c = part(); if (c) look1(c.bits & bit ? { off: bit } : { on: bit }); };
export function makeList(mark) { if (!now || bare()) return; const [a, b] = ends(), r = asList(now.tx, a, b, mark), end = now.tx.length - r.to; remember(); const { tx, rt } = listed(now.tx, now.rt, r); set(tx, rt, a === b ? tx.length - end : r.from, tx.length - end); hold(); }
export function listed(tx, rt, r) { // line by line, so that the looks stay on their words
  const was = tx.slice(r.from, r.to).split('\n'), is = r.put.split('\n'); let p = r.from; is.forEach((l, i) => { const a = item(was[i])?.n || 0, b = item(l)?.n || 0; rt = shift(rt, p, a, b); p += l.length + 1; }); return { tx: tx.slice(0, r.from) + r.put + tx.slice(r.to), rt };
}
export function setLink(u, words) { // for the selection, the link the caret stands in, or new words
  if (!now || bare()) return; let [a, b] = ends(); if (a === b) { const r = now.rt.find((q) => q[3] && q[0] <= a && q[1] >= a); if (r) [a, b] = r; else if (u) { const s = words || u.replace(/^(https?:\/\/|mailto:)/, ''); put(a, a, s, { rt: [[0, s.length, 0, u]] }); hold(); return; } else return; }
  remember(); now.rt = paintRun(now.tx, now.rt, a, b, { link: u }); now.a = now.f = b; show(); soon(); say('caret'); hold();
}
const hold = () => { if (now && document.activeElement !== field) { field.focus({ preventScroll: true }); caret(); } };
export const writtenNow = () => now && { id: now.id, tx: now.tx, rt: now.rt }; // what stands in the field now, before it is sent
export const holdOn = hold, flush = () => { if (now) send(); };

// ---- sending
function soon() { if (!timer) timer = setTimeout(send, 220); }
function send() {
  clearTimeout(timer); timer = 0; if (!now) return; const o = cur(); if (!o) return; const { tx, rt } = now, key = tx + JSON.stringify(rt); if (key === now.sent) return;
  if (now.draft) { if (!tx.trim()) return; const d = { ...o, id: now.id }; now.draft = null; now.sent = key; add([d], { gesture: now.g, select: false }); B.sel.add(now.id); say('sel'); return; }
  now.sent = key; const own = kind(source()).save; if (own) { edit(own(source(), { tx, rt }, now), { gesture: now.g }); return; } edit([['=', now.id, one(o) ? sent(tx) : { tx, rt, ...(o.t === 'text' ? grown(o) : o.t === 'shape' ? grown({ ...source(), id: 'writing', tx, rt }) : {}) }]], { gesture: now.g });
}
const sent = (tx) => { const o = source(); if (o.t !== 'line') return { tx }; const v = withCap(o, tx); return now.cap < 0 ? { tx, ...(now.p !== undefined && v.tp !== (o.tp || 0) ? { tp: v.tp } : {}) } : { cs: v.cs }; };
export function finish() {
  if (!now) return; if (composing) { composing = false; fromField(); } if (!bare(source() || {})) linked(now.tx.length); send(); close(); }
function close() {
  const n = now, o = get(n.id), had = document.activeElement === field || document.activeElement === document.body; clearTimeout(timer); timer = 0; now = null; composing = false; B.editing = ''; B.cap = -1; getSelection()?.removeAllRanges(); field.hidden = true; field.replaceChildren(); spots = [];
  if (o && o.t === 'text' && !o.tx.trim()) edit([['-', n.id]], { gesture: n.g }); if (o?.cs?.some((c) => !c.tx.trim())) edit([['=', n.id, { cs: o.cs.filter((c) => c.tx.trim()) }]], { gesture: n.g }); if (o) kind(o).left?.(o, n.g); say('editing'); paint(); if (had) stage.focus({ preventScroll: true });
}
export function drop() { if (now) { now.id = ''; close(); } }
const aside = (n) => !!n?.closest?.('.pop,#bar,.menu,.veil'); // a button for the looks of the words: writing goes on
field.addEventListener('blur', () => { if (document.hasFocus()) setTimeout(() => { if (now && document.activeElement !== field && !aside(document.activeElement) && document.activeElement !== document.body) finish(); }, 0); });
field.addEventListener('keydown', (e) => {
  e.stopPropagation(); if (e.isComposing || !now) return; const o = source(), ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), single = o && one(o), [a, b] = ends(); if (o && kind(o).key?.(e, o, now)) { e.preventDefault(); return; }
  if (e.key === 'Escape' || (e.key === 'Enter' && (ctrl || single))) { e.preventDefault(); finish(); return; }
  if (e.key === 'Tab') { e.preventDefault(); const r = !bare() && onTab(now.tx, now.f, e.shiftKey); if (r) { if (r.to > r.from || r.put) put(r.from, r.to, r.put, { caret: now.f + r.put.length - (r.to - r.from) }); } else if (o && kind(o).next) { beside(now.id, e.shiftKey ? -1 : 1, 0); say('tabbed'); } else finish(); return; }
  if (e.key === 'ArrowLeft' && a === b && !ctrl && !e.shiftKey && !e.altKey && !bare()) { const it = itemAt(a); if (it && a <= it.at) { e.preventDefault(); now.a = now.f = Math.max(it.a ? it.a - 1 : it.at, 0); now.mood = null; caret(); say('caret'); } return; }
  if (!ctrl || e.altKey) return; const d = sizeKey(e); if (d) { e.preventDefault(); if (!e.repeat) say('textsize', d); return; } const bit = { b: BOLD, i: ITALIC, u: UNDER }[k] || ((k === 'x' || k === 's') && e.shiftKey ? STRIKE : 0);
  if (bit) { e.preventDefault(); if (!single) flip(bit); } else if (k === 'k') { e.preventDefault(); if (!single) say('linkbox'); } else if (k === 'z') { e.preventDefault(); if (e.shiftKey) back(now.next, now.past); else back(now.past, now.next); } else if (k === 'y') { e.preventDefault(); back(now.next, now.past); }
  else if (e.shiftKey && !single && /^(Digit[789])$/.test(e.code)) { e.preventDefault(); makeList({ Digit7: '1.', Digit8: '•', Digit9: '[ ]' }[e.code]); } else if (k === 'a') { e.preventDefault(); now.a = 0; now.f = now.tx.length; caret(); say('caret'); }
});
field.addEventListener('pointerdown', (e) => { e.stopPropagation(); const m = e.target.closest?.('.wcheck'); if (m && now) { e.preventDefault(); const at = +m.dataset.at + 1; remember(); now.tx = now.tx.slice(0, at) + (now.tx[at] === 'x' ? ' ' : 'x') + now.tx.slice(at + 1); show(); soon(); } });
field.addEventListener('wheel', (e) => { if (!e.ctrlKey) e.stopPropagation(); }); for (const t of ['keyup', 'dragstart']) field.addEventListener(t, (e) => { e.stopPropagation(); if (t === 'dragstart') e.preventDefault(); });
function copied(e) { e.stopPropagation(); if (!now) return false; const [a, b] = ends(); if (a === b) return false; e.preventDefault(); const p = partOf(now.tx, now.rt, a, b); e.clipboardData.setData('text/plain', p.tx); e.clipboardData.setData('text/html', toHtml(p.tx, p.rt)); e.clipboardData.setData(OWN, JSON.stringify(p)); return true; }
field.addEventListener('copy', copied); field.addEventListener('cut', (e) => { if (copied(e)) put(...ends(), ''); });
export function richOf(d) { // {tx, rt} of what lies in a clipboard, or null when it is plain
  const own = d.getData(OWN); if (own) try { const p = JSON.parse(own), tx = cleanText(p.tx, LIMITS.text); if (tx && tx === p.tx) return { tx, rt: tidy(p.rt.filter((r) => Array.isArray(r) && r[0] >= 0 && r[1] <= tx.length && okLink(r[3] || '') !== undefined)) }; } catch { /* not ours after all */ }
  const html = d.getData('text/html'); if (!html) return null; const p = fromHtml(html); return p && (p.rt.length || /^\s*(•|\d+\.|\[[ x]\]) /m.test(p.tx)) ? p : null;
}
field.addEventListener('paste', (e) => {
  e.stopPropagation(); e.preventDefault(); if (!now) return; const d = e.clipboardData, text = (d.getData('text/plain') || '').replace(/\r\n?/g, '\n'), [a, b] = ends(); if (one(source())) { put(a, b, text.replace(/\s+/g, ' ').trim()); return; }
  const u = /^\S+$/.test(text.trim()) && /^(https?:|mailto:|#)/i.test(text.trim()) ? address(text) : ''; if (u && a !== b) { setLink(u); return; } const r = richOf(d); if (r && !bare()) { put(a, b, r.tx, { rt: r.rt }); return; } if (text) put(a, b, text, findLinks(text).length ? { rt: findLinks(text).map(([f, t, l]) => [f, t, 0, l]) } : {});
});

// The next note beside this one, ready to be written on; past notes that stand there already
export function nextTo(o, dx, dy, gap) { let x = o.x, y = o.y; const near = [...B.sync.view.values()].filter((q) => q.t === o.t); do { x += dx * (o.w + gap); y += dy * (o.h + gap); } while (near.some((q) => Math.abs(q.x - x) < o.w * 0.5 && Math.abs(q.y - y) < o.h * 0.5)); return [x, y]; }
export function beside(id, dx, dy, link = false) {
  const o = get(id); if (!o || !canEdit()) return; finish(); if (kind(o).beside?.(o, dx, dy)) return; const g = gesture(), [x, y] = nextTo(o, dx, dy, link ? 80 : 20); const { by, at, f, rt, tg, url, veil, pv, ds, wh, d1, d2, dn, col, no, ...v } = o, n = { ...v, id: newId(), x, y, tx: '', g: '', lk: 0 }; if (n.t === 'text') Object.assign(n, { tx: 'Text', ...textSize({ ...n, tx: 'Text', id: 'writing' }) });
  if (add([n, ...(link ? [{ t: 'line', ...B.style.line, a: { o: id, x, y, u: -1, v: -1 }, e: { o: n.id, x, y, u: -1, v: -1 } }] : [])], { gesture: g }).length) write(n.id, { gesture: g });
}
export function newText(x, y, w) { // on the board only once something is written
  const s = B.style.text, o = { id: newId(), t: 'text', x, y, w: w || 20, h: s.fs * LINE, aw: w ? 0 : 1, tx: '', fs: s.fs, c: s.c, al: 'l', b: 0, i: 0, ...(s.ff ? { ff: s.ff } : {}), z: topZ() + 1, lk: 0, g: '' }; write(o.id, { draft: o });
}
on('cam', reLay); on('change', () => { if (!now || now.draft) return; if (!source()) { drop(); S.toast('Somebody deleted this', { kind: 'warn' }); } else if (!composing) { if (one(source())) lay(); else show(document.activeElement === field); } }); on('role', () => { if (now && !canEdit()) drop(); }); addEventListener('look', () => { if (now) show(false); });
if (window.visualViewport) visualViewport.addEventListener('resize', () => { if (!now || visualViewport.height > innerHeight - 80) return; const r = field.getBoundingClientRect(), over = r.bottom + 60 - visualViewport.height - visualViewport.offsetTop; if (over > 0) goTo({ ...B.cam, y: B.cam.y + over / B.cam.z }); });
