/* Text of a thing: broken into lines, measured, drawn, and what lies at a place in it. The canvas and the writing field (text.js) both
   use layout(), so what is written stands exactly where it is drawn. Text goes to fillText only. */
import { textRoom, textStrip } from './geo.js';
import { BOLD, ITALIC, STRIKE, UNDER, item, pieces } from './rich.js';
import { color, linkColor, look, markColor, textColor } from './thing-look.js';

export const FONT = 'Arial,"Liberation Sans",Arimo,Helvetica,sans-serif'; // the default on the board; the others have the same widths, for a PC without Arial
export const FAMILY = { '': FONT, serif: 'Georgia,"Times New Roman",serif', mono: '"Cascadia Mono",Consolas,"SF Mono",Menlo,monospace', hand: '"Segoe Print","Bradley Hand","Comic Sans MS",cursive', round: '"Arial Rounded MT Bold","SF Pro Rounded","Varela Round","Trebuchet MS",sans-serif', narrow: '"Arial Narrow","Bahnschrift SemiCondensed","Roboto Condensed","Helvetica Neue Condensed",sans-serif' }; // only what computers already have
export const familyOf = (o) => FAMILY[o.ff] || FONT;
export const LINE = 1.32, lineOf = (o) => o.lh || LINE;
export const fontOf = (o, fs, bits = 0) => `${o.i || bits & ITALIC ? 'italic ' : ''}${o.b || bits & BOLD ? 700 : 400} ${fs}px ${familyOf(o)}`;
const pad = document.createElement('canvas').getContext('2d'), kept = new Map(), quick = new WeakMap(); // quick: the same object again (objects are never changed in place)
const tall = {}; // how far the letters of a family reach up and down from their line, as a browser's text field sees it
const reach = (o) => { const f = o.ff || ''; if (!tall[f]) { pad.font = `400 100px ${familyOf(o)}`; const m = pad.measureText('x'); tall[f] = m.fontBoundingBoxAscent ? { up: m.fontBoundingBoxAscent / 100, down: m.fontBoundingBoxDescent / 100 } : { up: 0.93, down: 0.21 }; } return tall[f]; };
export const baseOf = (o, fs, lh) => { const r = reach(o); return (lh + (r.up - r.down) * fs) / 2; }; // from the top of a line to the foot of its letters

const SIZES = [144, 120, 96, 80, 64, 54, 46, 40, 34, 29, 25, 22, 19, 17, 15, 13, 11.5, 10, 8.5, 7, 6, 5, 4];
export function room(o, strip) { // the part of the object its text may use
  if (o.t === 'note') { const p = Math.min(o.w, o.h) * 0.08, q = foot(o); return { x: o.x + p, y: o.y + p, w: o.w - 2 * p, h: Math.max(4, o.h - 2 * p - q) }; }
  if (o.t === 'shape') { const [a, b, c, d] = strip || textRoom(o.k), p = Math.min(10, o.w * 0.06, o.h * 0.1); return { x: o.x + a * o.w + p, y: o.y + b * o.h + p, w: Math.max(4, c * o.w - 2 * p), h: Math.max(4, d * o.h - 2 * p) }; }
  return { x: o.x, y: o.y, w: o.aw ? Infinity : o.w, h: o.h };
}
export const foot = (o) => (o.t === 'note' && (o.sa || o.tg?.length) ? Math.min(o.w, o.h) * (o.sa && o.tg?.length ? 0.2 : 0.1) : 0); // kept free under a note's text for tags and the writer's name
const markWidth = (it, o, fs) => { if (it.mark[0] === '[') return fs * 1.5; if (!it.number) return fs * 0.95; pad.font = fontOf(o, fs); return Math.max(fs * 1.25, pad.measureText(it.mark + ' ').width); };

// The lines at one size: {from, to (without the blanks at the end), next, w, ind, it, deep, first}. ind: how far the text stands in, behind the mark of a list
function lines(o, tx, runs, fs, W) {
  const out = [], plain = !runs; let font = ''; const use = (bits) => { const f = fontOf(o, fs, bits); if (f !== font) pad.font = font = f; }; if (plain) use(0);
  const width = (a, b) => { if (b <= a) return 0; if (plain) return pad.measureText(tx.slice(a, b)).width; let w = 0; for (const p of runs) { if (p.to <= a || p.from >= b) continue; use(p.bits); w += pad.measureText(tx.slice(Math.max(a, p.from), Math.min(b, p.to))).width; } return w; };
  let at = 0; for (const line of tx.split('\n')) {
    const a = at, end = a + line.length, it = item(line); at = end + 1; let ind = 0, deep = 0, s = a; if (it) { deep = it.deep * 1.3 * fs; ind = deep + markWidth(it, o, fs); s = a + it.n; font = ''; if (plain) use(0); }
    const max = Math.max(fs * 0.6, W - ind), put = (f, t, next) => { out.push({ from: f, to: t, next, w: width(f, t), ind, deep, it: f === s ? it : null, start: a, first: f === s }); };
    if (W === Infinity || width(s, end) <= max) { put(s, end, end); continue; }
    let cur = s, last = s; const cutAt = (t) => { let e = t; while (e > cur && /\s/.test(tx[e - 1])) e--; return e; };
    for (const word of tx.slice(s, end).split(/(?<=[\s\-\u200b])/)) {
      const to = last + word.length; if (width(cur, cutAt(to)) <= max) { last = to; continue; }
      if (last > cur) { put(cur, cutAt(last), last); cur = last; }
      while (width(cur, cutAt(to)) > max && to - cur > 1) { let p = 1, q = to - cur; while (p < q) { const m = (p + q + 1) >> 1; if (width(cur, cur + m) <= max) p = m; else q = m - 1; } if (/[\ud800-\udbff]/.test(tx[cur + p - 1])) p = Math.max(p - 1, 2); put(cur, cur + p, cur + p); cur += p; } // a word longer than the line
      last = to;
    }
    put(cur, end, end);
  } return out;
}
// -> {lines, fs, lh, w, runs}: fs 0 (automatic) becomes the biggest size that fits; in notes and shapes a chosen size gets smaller when the text has no room
export function layout(o) { let v = quick.get(o); if (!v) quick.set(o, v = lay(o)); return v; }
function lay(o, strip = null) {
  const r = room(o, strip), box = o.t !== 'text' && o.t !== 'line', tx = o.tx || '', key = `${o.k || ''}${o.fs}|${o.b}${o.i}${o.ff || ''}${o.lh || 0}|${r.w}|${box ? r.h : 0}|${o.rt?.length ? JSON.stringify(o.rt) : ''}|${tx}`, had = kept.get(o.id); if (had && had.key === key) return had;
  const runs = o.rt?.length ? pieces(tx, o.rt) : null, k = lineOf(o); let fs = o.fs || 16, l;
  if (!box) l = lines(o, tx, runs, fs, r.w);
  else { // whole words first, then a smaller size; a word is broken only when it can't fit at the smallest one
    const sizes = o.fs ? [o.fs, ...SIZES.filter((s) => s < o.fs)] : SIZES.filter((s) => s <= Math.max(16, r.h * 0.36)), words = tx.split(/[\s\-\u200b]+/).sort((p, q) => q.length - p.length).slice(0, 4), list = /^\s*([•\-*]|\d{1,3}[.)]|\[[ x]\]) /m.test(tx) ? 1.6 : 0, bold = runs?.some((p) => p.bits & BOLD) ? BOLD : 0;
    const fits = (f, whole) => { pad.font = fontOf(o, f, bold); if (whole && words.some((x) => pad.measureText(x).width > r.w - list * f)) return false; l = lines(o, tx, runs, f, r.w); return l.length * f * k <= r.h + 0.5; };
    const best = (whole) => { let a = 0, b = sizes.length - 1; if (fits(sizes[0], whole)) return 0; while (a < b) { const m = (a + b) >> 1; if (fits(sizes[m], whole)) b = m; else a = m + 1; } return fits(sizes[a], whole) ? a : -1; };
    let i = best(true); if (i < 0 || sizes[i] < 6) { const j = best(false); if (j >= 0 && (i < 0 || sizes[j] > sizes[i] * 1.5)) i = j; } if (i < 0) i = sizes.length - 1; fs = sizes[i]; l = lines(o, tx, runs, fs, r.w);
  }
  let w = 0; for (const x of l) w = Math.max(w, x.ind + x.w); const v = { key, lines: l, fs, lh: fs * k, w, runs, strip }; if (!strip && tx && o.t === 'shape' && (!o.fs || fs < o.fs) && textStrip(o.k)) { const q = lay(o, textStrip(o.k)); if (q.fs > fs && q.lines.length * q.lh <= room(o, q.strip).h + 0.5) { q.key = key; kept.set(o.id, q); return q; } } if (kept.size > 40_000) kept.clear(); kept.set(o.id, v); return v;
}
export function textSize(o) { const v = layout(o); return { w: Math.max(12, Math.ceil(v.w) + 2), h: Math.ceil(v.lines.length * v.lh) }; }
export function tallFor(o) { // how tall a shape or note with a chosen text size has to be for its words: 0 when they fit
  if (o.t !== 'shape' || !o.fs || !o.tx) return 0; const v = layout(o); if (v.fs >= o.fs && v.lines.length * v.lh <= room(o, v.strip).h + 0.5) return 0; const d = textRoom(o.k)[3], runs = o.rt?.length ? pieces(o.tx, o.rt) : null; let h = o.h; for (let i = 0, was = 0; i < 5; i++) { const n = lines(o, o.tx, runs, o.fs, room({ ...o, h }).w).length; if (n === was) break; was = n; for (let j = 0; j < 5; j++) h = Math.max(o.h, (n * o.fs * lineOf(o) + 2 * Math.min(10, o.w * 0.06, h * 0.1)) / d); } /* a taller one has a wider edge, so its lines are shorter */ return Math.ceil(h) > o.h ? Math.min(10_000, Math.ceil(h) + 1) : 0;
}
// Where the text begins: {x, y, w}. va: top or bottom instead of the middle
export function placeOf(o, v = layout(o)) { const r = room(o, v.strip), w = r.w === Infinity ? Math.max(o.w, v.w) : r.w, free = o.t === 'text' ? 0 : Math.max(0, r.h - v.lines.length * v.lh); return { x: r.x, y: r.y + (o.va === 't' ? 0 : o.va === 'b' ? free : free / 2), w, h: r.h }; }
const startOf = (o, l, p) => p.x + l.ind + (o.al === 'l' ? 0 : (p.w - l.ind - l.w) * (o.al === 'r' ? 1 : 0.5)); // of the text of a line, behind its mark

export const budget = { end: Infinity, short: false }; // finding the size of many new texts takes long: after this moment bars stand in for small ones, and the board paints again soon
function smudge(c, o) { c.fillStyle = textColor(o); c.globalAlpha *= 0.3; c.fillRect(o.x + o.w * 0.2, o.y + o.h * 0.42, o.w * 0.6, Math.min(o.h, o.w) * 0.12); c.globalAlpha /= 0.3; } // words nobody can read anyway
export function words(c, o, scale, rough) {
  if (!o.tx) return; const wide = o.w * scale; if (!c.vector) { if (o.fs && o.fs * scale < 1.6) return; if (wide < 12) { if (wide > 6) smudge(c, o); return; } if (wide < 90 && budget.end !== Infinity && !quick.has(o) && performance.now() > budget.end) { budget.short = true; smudge(c, o); return; } }
  const v = layout(o), { fs, lh } = v; if (fs * scale < 1.6) return; const p = placeOf(o, v), ink = textColor(o); c.fillStyle = ink; let y = p.y;
  if (fs * scale < (rough ? 10 : 4)) { c.globalAlpha *= 0.45; for (const l of v.lines) { const n = Math.min(p.w, l.w); if (n) c.fillRect(startOf(o, l, p), y + lh * 0.3, n, fs * 0.5); y += lh; } c.globalAlpha /= 0.45; return; }
  c.textAlign = 'left'; c.textBaseline = 'alphabetic'; const most = o.t === 'text' ? v.lines.length : Math.max(1, Math.floor(p.h / lh + 0.05)), base = baseOf(o, fs, lh), R = reach(o); let font = ''; const use = (bits) => { const f = fontOf(o, fs, bits); if (f !== font) c.font = font = f; };
  const under = (x, at, w, k) => c.fillRect(x, at + fs * k, w, Math.max(fs * 0.065, 0.6 / scale));
  for (let i = 0; i < Math.min(most, v.lines.length); i++, y += lh) {
    const l = v.lines[i], b = y + base; let x = startOf(o, l, p); if (l.it) mark(c, o, l, x - l.ind + l.deep, b, fs, use, ink);
    if (!v.runs) { use(0); const t = o.tx.slice(l.from, l.to); c.fillText(i === most - 1 && v.lines.length > most ? t + ' …' : t, x, b); if (o.u) under(x, b, l.w, 0.1); if (o.xs) under(x, b, l.w, -0.3); continue; }
    for (const r of v.runs) { if (r.to <= l.from || r.from >= l.to) continue; use(r.bits); const t = o.tx.slice(Math.max(l.from, r.from), Math.min(l.to, r.to)), w = c.measureText(t).width; if (r.marker) { c.fillStyle = markColor(r.marker); c.fillRect(x, b - R.up * fs, w, (R.up + R.down) * fs); }
      c.fillStyle = r.colour ? color(r.colour) || ink : r.link ? linkColor(o) : ink; if (c.vector) c.link(r.link); c.fillText(t, x, b); if (c.vector) c.link(''); if (o.u || r.link || r.bits & UNDER) under(x, b, w, 0.1); if (o.xs || r.bits & STRIKE) under(x, b, w, -0.3); x += w; }
    c.fillStyle = ink;
  }
}
function mark(c, o, l, x, b, fs, use, ink) { // the dot, number or box in front of an item
  if (l.it.mark[0] !== '[') { use(0); c.fillText(l.it.mark === '-' || l.it.mark === '*' ? '•' : l.it.mark, x, b); return; }
  const s = fs * 0.86, y = b - fs * 0.79, on = l.it.mark === '[x]'; c.beginPath(); c.roundRect(x + fs * 0.05, y, s, s, fs * 0.2); c.lineWidth = fs * 0.09; c.strokeStyle = on ? look.blue : ink; if (on) { c.fillStyle = look.blue; c.fill(); c.stroke(); c.strokeStyle = '#fff'; c.lineWidth = fs * 0.12; c.lineCap = c.lineJoin = 'round'; c.beginPath(); c.moveTo(x + fs * 0.26, y + s * 0.53); c.lineTo(x + fs * 0.42, y + s * 0.72); c.lineTo(x + fs * 0.71, y + s * 0.3); c.stroke(); c.fillStyle = ink; } else { c.globalAlpha *= 0.75; c.stroke(); c.globalAlpha /= 0.75; }
}
// What lies at a place of the unturned thing: {check: [from, to] of its "[ ]"} or {link} or null
export function textAt(o, x, y) {
  if (!o.tx || o.veil || !(o.rt?.length || /\[[ x]\] /.test(o.tx))) return null; const v = layout(o), p = placeOf(o, v), l = v.lines[Math.floor((y - p.y) / v.lh)]; if (!l) return null; let at = startOf(o, l, p);
  if (l.it?.mark[0] === '[' && x >= at - l.ind + l.deep - 3 && x <= at - v.fs * 0.2) { const f = l.start + o.tx.slice(l.start).indexOf('['); return { check: [f, f + 3] }; }
  if (v.runs) for (const r of v.runs) { if (r.to <= l.from || r.from >= l.to) continue; pad.font = fontOf(o, v.fs, r.bits); const w = pad.measureText(o.tx.slice(Math.max(l.from, r.from), Math.min(l.to, r.to))).width; if (r.link && x >= at && x <= at + w) return { link: r.link }; at += w; } return null;
}
