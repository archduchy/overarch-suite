/* Cards: a title, a description, a check list, days, a person, tags. Small (one line) or large (everything). How high a card is comes from
   what is in it, on every screen anew (real); its own h only says whether it is small. The check list lies in the description as "[ ] " lines. */
import { B, S, canEdit, change, colorOf, edit, el, gesture, get, icon, layers, movable, on, proofed, saveStyle, select, selected, watch } from './core.js';
import { KINDS } from './kinds.js';
import { FONT, layout, words as letters } from './thing-text.js';
import { dark, look, paper } from './thing-look.js';
import { short } from './draw.js';
import { NOTE_COLORS } from '../shared/schema.js';
import { finish } from './text.js';
import { closePop, field, iconBtn, pop, redraw, side, sideOpen, swatches } from './ui.js';
import { tagPop } from './thing-tags.js';

export const SMALL = 44, LEAST = 72; const BAR = 5, PAD = 12, LEFT = BAR + PAD + 24, FS = 16, GREEN = '#16a34a';
export const isSmall = (o) => o.h < 60;
const pad = document.createElement('canvas').getContext('2d');

// ---- the description and its check list
const BOX = /^\s*\[( |x|X)\] ?(.*)$/;
export function parts(ds) { const text = [], list = []; for (const l of (ds || '').split('\n')) { const m = BOX.exec(l); if (m) list.push({ on: m[1] !== ' ', tx: m[2] }); else text.push(l); } return { text: text.join('\n').trimEnd(), list }; }
export const joined = ({ text, list }) => [text, ...list.map((i) => `[${i.on ? 'x' : ' '}] ${i.tx}`)].filter((x, i) => i || x).join('\n');
// ---- days: 'YYYY-MM-DD' without a time, so no time zone can move them
const day = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function dayText(s) { const d = day(s); return d ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) : ''; }
export const daysText = (o) => { const a = dayText(o.d1), b = dayText(o.d2); return a && b && a !== b ? `${a} – ${b}` : b || a; };
const late = (o) => !!o.d2 && !o.dn && o.d2 < today();
const faceOf = (name) => { for (const m of B.sync?.members.values() || []) if (m.name === name) return colorOf(m.id); let n = 0; for (const c of name) n = (n * 31 + c.codePointAt(0)) % 360; return `hsl(${n} 45% 45%)`; };

// ---- where everything stands, counted from the corner of the card: {small, h, title, about, tags, foot}
let stamp = 0; const lays = new WeakMap(); watch((ids) => { if (!ids || [...ids].some((i) => { const t = B.sync.view.get(i)?.t; return !t || t === 'tag'; })) stamp++; }); on('members', () => { stamp++; });
const titleBox = (o, w, small) => ({ t: 'text', id: o.id + '~t', tx: o.tx || '', x: 0, y: 0, w: w - LEFT - PAD, h: FS * 1.32, aw: 0, fs: FS, b: 1, i: 0, al: 'l', c: 'auto', xs: o.dn ? 1 : 0, small });
function lay(o, tag = tagOf, w = o.w) {
  const had = lays.get(o); if (had && had.w === w && had.stamp === stamp && had.tag === tag) return had; const v = { w, stamp, tag, small: isSmall(o), chips: [], foot: [] }, t = titleBox(o, w, v.small), { text, list } = parts(o.ds); let y = PAD;
  pad.font = `600 11.5px ${FONT}`; const sign = (k, words, extra) => ({ k, words, w: pad.measureText(words).width + (k === 'days' ? 30 : k === 'list' ? 24 : 0), ...extra });
  const foot = []; if (o.d1 || o.d2) foot.push(sign('days', daysText(o), { late: late(o) })); if (list.length) foot.push(sign('list', `${list.filter((i) => i.on).length}/${list.length}`, { part: list.filter((i) => i.on).length / list.length })); if (text && v.small) foot.push({ k: 'about', w: 16, words: '' });
  if (v.small) {
    v.h = SMALL; let x = w - PAD; if (o.wh) { x -= 22; v.foot.push({ k: 'who', x, y: 11, w: 22, name: o.wh }); x -= 8; } for (const f of foot.reverse()) if (x - f.w > LEFT + 60) { x -= f.w; v.foot.push({ ...f, x, y: 11 }); x -= 8; }
    t.w = Math.max(30, x - LEFT); v.title = { ...t, x: LEFT, y: (SMALL - FS * 1.32) / 2 }; lays.set(o, v); return v;
  }
  const n = Math.max(1, layout(t).lines.length); v.title = { ...t, x: LEFT, y, h: n * FS * 1.32 }; y += v.title.h + 6;
  if (text) { const a = { t: 'text', id: o.id + '~d', tx: text, x: LEFT, y, w: w - LEFT - PAD, h: 0, aw: 0, fs: 13, b: 0, i: 0, al: 'l', c: 'auto' }, l = layout(a).lines; if (l.length > 3) a.tx = text.slice(0, l[2].to) + ' …'; a.h = Math.min(4, layout(a).lines.length) * 13 * 1.32; v.about = a; y += a.h + 8; }
  const tags = (o.tg || []).map(tag).filter(Boolean); if (tags.length) { let x = LEFT; pad.font = `600 11.5px ${FONT}`; for (const g of tags) { const most = w - LEFT - PAD, tx = short(pad, g.tx, most - 14), W = pad.measureText(tx).width + 14; if (x > LEFT && x + W > w - PAD) { x = LEFT; y += 23; } v.chips.push({ x, y, w: W, tx, c: g.c }); x += W + 5; } y += 27; }
  if (foot.length || o.wh) { let x = LEFT; const end = w - PAD - (o.wh ? 28 : 0); for (const f of foot) { if (x > LEFT && x + f.w > end) { x = LEFT; y += 24; } v.foot.push({ ...f, x, y }); x += f.w + 10; } if (o.wh) v.foot.push({ k: 'who', x: w - PAD - 22, y, w: 22, name: o.wh }); y += 26; }
  v.h = Math.max(LEAST, Math.ceil(y + PAD - 6)); lays.set(o, v); return v;
}
const tagOf = (id) => { const t = B.sync?.view.get(id); return t?.t === 'tag' ? t : null; };
export const heightOf = (o, w) => lay(o, tagOf, w).h;
const reals = new WeakMap(); // the card as the board has it -> as it is shown
export let place = null; export const setPlace = (f) => { place = f; }; // kind-kanban.js: where a card in a column stands -> {x, y, w, lk} or null
function real(o) {
  const p = place?.(o), w = p ? p.w : Math.max(120, o.w), h = lay(o, tagOf, w).h, x = p ? p.x : o.x, y = p ? p.y : o.y, lk = Math.max(o.lk || 0, p?.lk || 0), had = reals.get(o);
  if (had && had.x === x && had.y === y && had.w === w && had.h === h && had.lk === lk) return had; const v = { ...o, x, y, w, h, lk }; reals.set(o, v); return v;
}

// ---- drawing
const round = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
export const back = () => (look.light ? '#ffffff' : '#26262e'); const line = () => (look.light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.15)'), mute = () => (look.light ? '#67676c' : '#a5a5b2');
const check = (c, x, y, s) => { c.beginPath(); c.moveTo(x + s * 0.27, y + s * 0.52); c.lineTo(x + s * 0.44, y + s * 0.69); c.lineTo(x + s * 0.74, y + s * 0.33); c.stroke(); };
function draw(c, o, env, s) {
  const { x, y, w, h } = o, r = 8, bare = paper(o.c), tiny = h * s < 16; if (!tiny && !env.rough) { c.save(); c.shadowColor = look.light ? 'rgba(0,0,0,.16)' : 'rgba(0,0,0,.5)'; c.shadowBlur = 7 * s * (window.devicePixelRatio || 1); c.shadowOffsetY = 2 * s; round(c, x, y, w, h, r); c.fillStyle = back(); c.fill(); c.restore(); }
  round(c, x, y, w, h, tiny ? 0 : r); c.fillStyle = back(); c.fill(); if (o.c && o.c !== 'white') { c.fillStyle = bare; if (tiny) c.fillRect(x, y, BAR, h); else { c.beginPath(); c.roundRect(x, y, BAR + 1, h, [r, 0, 0, r]); c.fill(); } } round(c, x, y, w, h, tiny ? 0 : r); c.strokeStyle = line(); c.lineWidth = Math.max(1, 0.7 / s); c.stroke();
  if (h * s < 9) return; const v = lay(o, env.tag || tagOf, w), t = { ...v.title, x: x + v.title.x, y: y + v.title.y }, A = c.globalAlpha;
  if (o.id !== env.editing) { if (o.dn) c.globalAlpha = A * 0.6; if (v.small) { if (FS * s < 5) letters(c, t, s, env.rough); else { c.font = `700 ${FS}px ${FONT}`; c.fillStyle = look.ink; c.textAlign = 'left'; c.textBaseline = 'middle'; const tx = short(c, o.tx.replace(/\s+/g, ' '), t.w), W = c.measureText(tx).width; c.fillText(tx, t.x, y + SMALL / 2 + 1); if (o.dn) c.fillRect(t.x, y + SMALL / 2, W, 1.2); } } else letters(c, t, s, env.rough); c.globalAlpha = A; if (!o.tx && FS * s > 5) { c.globalAlpha = A * 0.5; c.font = `400 ${FS}px ${FONT}`; c.fillStyle = look.ink; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText('Title', t.x, t.y + FS * 0.66); c.globalAlpha = A; } }
  if (s < 0.3 || (env.rough && s < 0.6)) return; const d = tickBox(v); c.lineWidth = 1.6; c.beginPath(); c.arc(x + d.x + 8, y + d.y + 8, 7.2, 0, 7); if (o.dn) { c.fillStyle = GREEN; c.fill(); c.strokeStyle = '#fff'; c.lineCap = c.lineJoin = 'round'; check(c, x + d.x, y + d.y, 16); c.lineCap = 'butt'; } else { c.strokeStyle = mute(); c.stroke(); }
  if (v.about) { c.globalAlpha = A * 0.72; letters(c, { ...v.about, x: x + v.about.x, y: y + v.about.y }, s, env.rough); c.globalAlpha = A; }
  c.textBaseline = 'middle'; c.textAlign = 'left'; c.font = `600 11.5px ${FONT}`; for (const g of v.chips) { const p = paper(g.c); round(c, x + g.x, y + g.y, g.w, 19, 5); c.fillStyle = p; c.fill(); c.fillStyle = dark(p) ? '#fff' : '#1d1d1f'; c.fillText(g.tx, x + g.x + 7, y + g.y + 10); }
  for (const f of v.foot) sign(c, f, x + f.x, y + f.y, env);
}
const tickBox = (v) => ({ x: BAR + 10, y: v.small ? 14 : PAD + 2.5 });
function sign(c, f, x, y) { // one of the small things at the foot
  c.font = `600 11.5px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle'; c.lineWidth = 1.4; c.lineCap = c.lineJoin = 'round'; const k = mute();
  if (f.k === 'days') { if (!f.late) x -= 5; if (f.late) { round(c, x, y + 1, f.w, 20, 5); c.fillStyle = look.light ? '#ffe3e3' : '#54262a'; c.fill(); } const ink = f.late ? (look.light ? '#b4232a' : '#ffb3b3') : k; c.strokeStyle = c.fillStyle = ink; round(c, x + 6, y + 6, 11, 10, 2); c.moveTo(x + 6, y + 9.5); c.lineTo(x + 17, y + 9.5); c.moveTo(x + 9, y + 4.5); c.lineTo(x + 9, y + 7); c.moveTo(x + 14, y + 4.5); c.lineTo(x + 14, y + 7); c.stroke(); c.fillText(f.words, x + 22, y + 11.5); }
  else if (f.k === 'list') { c.strokeStyle = c.fillStyle = f.part === 1 ? (look.light ? '#15803d' : '#6ee7a0') : k; round(c, x + 2, y + 5, 12, 12, 3); c.stroke(); check(c, x + 2, y + 5, 12); c.fillText(f.words, x + 19, y + 11.5); }
  else if (f.k === 'about') { c.strokeStyle = k; c.beginPath(); for (const [i, n] of [11, 11, 7].entries()) { c.moveTo(x + 2, y + 7 + i * 4); c.lineTo(x + 2 + n, y + 7 + i * 4); } c.stroke(); }
  else if (f.k === 'who') { c.beginPath(); c.arc(x + 11, y + 11, 11, 0, 7); c.fillStyle = faceOf(f.name); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `700 11px ${FONT}`; c.fillText(([...f.name.trim()][0] || '?').toUpperCase(), x + 11, y + 11.5); c.textAlign = 'left'; }
  c.lineCap = 'butt';
}

// ---- what a press meets, and the words while they are written
const setDone = (ids, dn) => change(ids, { dn }, { gesture: gesture() });
function at(o, x, y) { const v = lay(o, tagOf, o.w), d = tickBox(v), X = x - o.x, Y = y - o.y; return Math.hypot(X - d.x - 8, Y - d.y - 8) < 11 ? { run: () => { const q = get(o.id); if (!canEdit() || q.lk) return false; setDone([o.id], q.dn ? 0 : 1); return true; } } : null; }
function twice(o, x, y, e) { const v = lay(o, tagOf, o.w); if (!canEdit() || o.lk || v.small || y - o.y < v.title.y + v.title.h + 8) return false; e?.preventDefault?.(); openCard(o.id); return true; }
const wordBox = (o) => { const v = lay({ ...o, id: 'writing' }, tagOf, o.w), t = v.title; return { ...o, ...t, id: o.id, tx: o.tx, small: 0, x: o.x + t.x, y: o.y + t.y, w: t.w, h: t.h, xs: 0 }; };
const writeKey = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) { finish(); return true; } return false; };
Object.assign(KINDS.card, { real, draw, at, twice, words: wordBox, max: 500, key: writeKey, save: (o, v) => [['=', o.id, { tx: v.tx }]], texts: (o) => (o.ds ? `${o.tx}\n${o.ds}` : o.tx), swap: (o, to) => { const tx = to(o.tx, 500), ds = o.ds ? to(o.ds, 5000) : null; return tx === null && ds === null ? [] : [['=', o.id, { ...(tx === null ? {} : { tx }), ...(ds === null ? {} : { ds }) }]]; }, bar: (o) => [o.dn, o.d1, o.d2, o.wh, isSmall(o)] });

// ---- making them
export const newCard = (more = {}) => ({ t: 'card', w: 280, h: 120, c: B.style.card || 'white', tx: '', ...more });
export const setView = (ids, small) => change(ids, { h: small ? SMALL : 120 }, { gesture: gesture() });
export const cards = () => selected().filter((o) => o.t === 'card');

// ---- the panel with everything about one card
let held = false, late1 = false; const fresh = () => { if (held) late1 = true; else redraw('card'); }; // never while a button is being pressed: it would be gone before the press ends
addEventListener('pointerdown', () => { held = true; }, true); for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => { held = false; if (late1) { late1 = false; redraw('card'); } }, 0), true);
let open = ''; const alive = () => { const o = open && get(open); return o?.t === 'card' ? o : null; };
export function openCard(id) { if (B.editing) finish(); if (sideOpen() === 'card') { open = id; redraw('card'); return; } open = id; side('card', 'Card', fill); }
on('sel', () => { if (sideOpen() !== 'card') return; const l = selected(); if (l.length === 1 && l[0].t === 'card' && l[0].id !== open) { open = l[0].id; redraw('card'); } });
on('change', (ids) => { if (sideOpen() === 'card' && (!ids || ids.has?.(open) || [...ids].some((i) => { const t = B.sync.view.get(i)?.t; return i === open || !t || t === 'tag'; }))) fresh(); }); on('role', fresh);
// A field that sends while somebody types; one visit in it is one step back
function typed(node, key, value, save) {
  let g = null, t = 0, sent = value; node.value = value; node.dataset.k = key; const send = () => { clearTimeout(t); t = 0; if (node.value === sent) return; sent = node.value; g ||= gesture(); save(node.value, g); };
  node.oninput = () => { if (!t) t = setTimeout(send, 300); }; node.onblur = () => setTimeout(() => { send(); g = null; fresh(); }, 0); return node;
}
const put = (p, g) => { const o = alive(); if (o && movable(o)) edit([['=', o.id, p]], { gesture: g || gesture() }); };
const tall = (n) => { n.style.height = 'auto'; n.style.height = Math.min(360, n.scrollHeight + 2) + 'px'; };
function fill(b) {
  const o = alive(); if (!o) { b.append(el('p', 'tip', 'Select a card to see it here.')); return; } const free = canEdit() && !o.lk, id = o.id, { text, list } = parts(o.ds), now = () => parts(get(id)?.ds), k = (n, s) => { n.dataset.k = s; return n; };
  const title = typed(proofed(el('textarea', 'ctitle')), 'title', o.tx, (v, g) => put({ tx: v.trim() ? v : '' }, g)); title.rows = 1; title.maxLength = 500; title.placeholder = 'Title'; title.setAttribute('aria-label', 'Title'); title.addEventListener('input', () => tall(title)); title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); title.blur(); } });
  const done = S.btn(o.dn ? 'Done' : 'Mark as done', 'small', () => put({ dn: get(id).dn ? 0 : 1 })); k(done, 'done'); done.prepend(icon('check')); done.classList.toggle('on', !!o.dn); done.setAttribute('aria-pressed', String(!!o.dn)); const col = KINDS.card.column?.(o), state = el('div', 'btns left'); state.append(done); if (col) state.append(col);
  const about = typed(proofed(el('textarea', 'cabout')), 'about', text, (v, g) => put({ ds: joined({ text: v, list: now().list }).slice(0, 5000) }, g)); about.rows = 3; about.maxLength = 4500; about.placeholder = 'What is it about?'; about.addEventListener('input', () => tall(about));
  const who = typed(el('input'), 'who', o.wh || '', (v, g) => put({ wh: v.trim() }, g)); who.type = 'text'; who.maxLength = 40; who.placeholder = 'Name'; who.setAttribute('list', 'cardpeople'); const dl = el('datalist'); dl.id = 'cardpeople'; for (const n of people()) { const q = el('option'); q.value = n; dl.append(q); } const whoRow = el('div', 'crow'); whoRow.append(who, dl, iconBtn('author', 'Me', () => put({ wh: B.sync.me.name }), 'x'));
  const days = el('div', 'crow'); for (const [f, l] of [['d1', 'From'], ['d2', 'Until']]) { const i = el('input'); i.type = 'date'; i.value = o[f] || ''; i.setAttribute('aria-label', l); i.min = '1900-01-01'; i.max = '2999-12-31'; k(i, f); i.onchange = () => { if (i.value && !day(i.value)) return; const p = { [f]: i.value }, q = { ...get(id), ...p }; if (q.d1 && q.d2 && q.d1 > q.d2) p[f === 'd1' ? 'd2' : 'd1'] = i.value; put(p); }; days.append(i); } if (o.d1 || o.d2) days.append(iconBtn('x', 'No days', () => put({ d1: '', d2: '' }), 'x'));
  const tags = el('div', 'ctags'); for (const t of (o.tg || []).map(tagOf).filter(Boolean)) { const c = el('span', 'tagchip', t.tx); c.style.setProperty('--c', paper(t.c)); tags.append(c); } if (free) tags.append(k(iconBtn('plus', 'Tags', (e, n) => { select([id]); tagPop(n); }, 'x'), 'tags'));
  const box = el('div', 'clist'), save = (f, g) => { const p = now(); f(p.list); const ds = joined(p); if (ds.length > 5000) S.toast('The description is full', { kind: 'warn' }); else put({ ds }, g); };
  list.forEach((it, i) => { const row = el('div', 'citem'), c = el('input'), t = typed(el('input'), 'i' + i, it.tx, (v, g) => save((l) => { if (l[i]) l[i].tx = v; }, g)); c.type = 'checkbox'; c.checked = it.on; k(c, 'c' + i); c.setAttribute('aria-label', it.tx || 'Step'); c.onchange = () => save((l) => { if (l[i]) l[i].on = c.checked; }); t.type = 'text'; t.maxLength = 300; t.setAttribute('aria-label', 'Step ' + (i + 1)); t.classList.toggle('off', it.on); t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); more.focus(); } else if (e.key === 'Backspace' && !t.value) { e.preventDefault(); t.onblur = null; t.blur(); save((l) => l.splice(i, 1)); } }; row.append(c, t, iconBtn('x', 'Remove this step', () => { t.onblur = null; save((l) => l.splice(i, 1)); }, 'x')); box.append(row); });
  const more = el('input'); more.type = 'text'; more.placeholder = 'Add a step'; more.maxLength = 300; more.setAttribute('aria-label', 'Add a step'); k(more, 'more'); const addStep = () => { const l = more.value.split('\n').map((s) => s.trim()).filter(Boolean); if (!l.length) return; more.value = ''; const had = document.activeElement === more; more.blur(); save((q) => q.push(...l.map((tx) => ({ on: false, tx })))); if (had) document.querySelector('#side [data-k=more]')?.focus(); }; more.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addStep(); } }; more.onblur = () => { if (more.value.trim() && more.isConnected) addStep(); }; if (free && list.length < 100) box.append(more);
  const n = list.filter((i) => i.on).length, meter = el('div', 'cmeter'), full = el('i'); full.style.width = list.length ? (n / list.length) * 100 + '%' : '0'; meter.append(full); if (list.length) box.prepend(meter);
  b.append(title, state, field('Person', whoRow), field('Days', days), field('Tags', tags), field('Colour', swatches(NOTE_COLORS, o.c, (c) => { put({ c }); B.style.card = c; saveStyle(); }, { note: true, cols: 9, label: 'Colour of the card' })), field('Description', about), field(list.length ? `Steps (${n} of ${list.length} done)` : 'Steps', box), field('On the board', S.seg([[0, 'Large'], [1, 'Small']], isSmall(o) ? 1 : 0, (v) => setView([id], v), 'Size of the card')));
  if (o.by) b.append(el('p', 'tip', `Made by ${B.sync.members.get(o.by)?.name || 'somebody'}`)); if (!free) for (const i of b.querySelectorAll('input,textarea,button')) i.disabled = true; queueMicrotask(() => { tall(title); tall(about); });
}
export const people = () => { const out = new Set([...B.sync.members.values()].map((m) => m.name)); for (const id of layers()) { const o = B.sync.view.get(id); if (o.t === 'card' && o.wh) out.add(o.wh); } return [...out].filter(Boolean).sort((a, b) => a.localeCompare(b)); };

// ---- in the bar over the selection: who, when, done
export function whoPop(at) {
  const box = el('div', 'taglist scrolls'), i = el('input'), set = (wh) => { closePop(); change(cards().map((o) => o.id), { wh }, { gesture: gesture() }); }; i.type = 'text'; i.maxLength = 40; i.placeholder = 'Name'; i.setAttribute('aria-label', 'Name of the person');
  const draw = () => { const q = i.value.trim().toLowerCase(), l = people().filter((n) => n.toLowerCase().includes(q)).slice(0, 40); box.replaceChildren(...l.map((n) => { const b = el('button', 'tagpick'), f = el('span', 'face', ([...n][0] || '?').toUpperCase()); b.type = 'button'; f.style.setProperty('--c', faceOf(n)); b.append(f, el('span', '', n)); b.onclick = () => set(n); return b; })); if (cards().some((o) => o.wh)) box.append(S.btn('Nobody', 'small full', () => set(''))); };
  i.oninput = draw; i.onkeydown = (e) => { if (e.key === 'Enter' && i.value.trim()) { e.preventDefault(); set(i.value.trim()); } }; draw(); pop(at, [i, box], { label: 'Person', focus: true });
}
export function daysPop(at) {
  const l = cards(), a = el('input'), b = el('input'), send = (f, i) => { if (i.value && !day(i.value)) return; change(cards().map((o) => o.id), (o) => { const p = { [f]: i.value }, q = { ...o, ...p }; if (q.d1 && q.d2 && q.d1 > q.d2) p[f === 'd1' ? 'd2' : 'd1'] = i.value; return p; }, { gesture: gesture() }); const o = cards()[0]; if (o) { a.value = o.d1 || ''; b.value = o.d2 || ''; } };
  for (const [i, f] of [[a, 'd1'], [b, 'd2']]) { i.type = 'date'; i.min = '1900-01-01'; i.max = '2999-12-31'; i.value = l.every((o) => (o[f] || '') === (l[0][f] || '')) ? l[0][f] || '' : ''; i.onchange = () => send(f, i); }
  const in1 = (n) => { const d = new Date(); d.setDate(d.getDate() + n); b.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; send('d2', b); }, row = el('div', 'chs wrapped'); for (const [t, n] of [['Today', 0], ['Tomorrow', 1], ['In a week', 7]]) row.append(S.btn(t, 'small', () => in1(n)));
  row.append(S.btn('No days', 'small', () => { closePop(); change(cards().map((o) => o.id), { d1: '', d2: '' }, { gesture: gesture() }); })); pop(at, [field('From', a), field('Until', b), row], { label: 'Days', focus: true });
}
export const allDone = () => { const l = cards(); setDone(l.map((o) => o.id), l.every((o) => o.dn) ? 0 : 1); };
// ---- a note becomes a card and back (acts.js, turnInto)
export function cardFrom(o) { const tx = o.tx.trim(), n = tx.indexOf('\n\n'), a = n > 0 && n <= 500 ? n : tx.length > 500 ? tx.slice(0, 500).lastIndexOf(' ') + 1 || 500 : tx.length; return { w: Math.max(240, Math.min(400, Math.round(o.w))), h: 120, c: o.t === 'note' ? o.c : 'white', tx: tx.slice(0, a).trim(), ...(tx.length > a ? { ds: tx.slice(a).trim().slice(0, 5000) } : {}), ...(o.tg ? { tg: o.tg } : {}), ...(o.url ? { url: o.url } : {}) }; }
export const wordsOf = (o) => (o.ds ? `${o.tx}\n\n${o.ds}` : o.tx).slice(0, 5000);

