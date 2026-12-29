/* Looks inside a text, as numbers only: which part is bold, a link and so on. No page in here.
   A run is [from, to, bits, link, colour, marker]; see docs/objects.md. Every function gives a new list, in order and as short as possible. */
import { LIMITS, link as okLink } from '../shared/schema.js';

export const BOLD = 1, ITALIC = 2, UNDER = 4, STRIKE = 8;
const look = (r) => [r[2] || 0, r[3] || '', r[4] || '', r[5] || ''], plain = (l) => !l[0] && !l[1] && !l[2] && !l[3], alike = (a, b) => a.every((v, i) => v === b[i]);
const pack = (from, to, l) => { const r = [from, to, ...l]; while (r.length > 3 && r[r.length - 1] === '') r.pop(); return r; };

export function tidy(list) { // drops empty and plain ones, joins equal neighbours
  const out = []; for (const r of list) { const l = look(r); if (r[1] <= r[0] || plain(l)) continue; const p = out[out.length - 1]; if (p && p[1] === r[0] && alike(look(p), l)) p[1] = r[1]; else out.push(pack(r[0], r[1], l)); } return out.slice(0, 200);
}
// The whole text in pieces, plain ones too: [{from, to, tx, bits, link, colour, marker}]
export function pieces(tx, rt = []) {
  const out = []; let at = 0; const add = (from, to, l) => { if (to > from) out.push({ from, to, tx: tx.slice(from, to), bits: l[0], link: l[1], colour: l[2], marker: l[3] }); };
  for (const r of rt) { const a = Math.min(r[0], tx.length), b = Math.min(r[1], tx.length); add(at, a, [0, '', '', '']); add(a, b, look(r)); at = Math.max(at, b); } add(at, tx.length, [0, '', '', '']); return out;
}
// Changes a part. what: {on: bits, off: bits, link, colour, marker}; what isn't named stays
export function paint(tx, rt, from, to, what) {
  const out = []; for (const p of pieces(tx, rt)) for (const [a, b] of [[p.from, Math.min(p.to, from)], [Math.max(p.from, from), Math.min(p.to, to)], [Math.max(p.from, to), p.to]]) {
    if (b <= a) continue; const l = [p.bits, p.link, p.colour, p.marker];
    if (a >= from && b <= to) { l[0] = (l[0] | (what.on || 0)) & ~(what.off || 0); if (what.link !== undefined) l[1] = what.link; if (what.colour !== undefined) l[2] = what.colour; if (what.marker !== undefined) l[3] = what.marker; }
    out.push([a, b, ...l]);
  } return tidy(out);
}
// What a part has in common: bits set everywhere; link, colour and marker or null when they differ
export function common(tx, rt, from, to) {
  if (to <= from) { const p = pieces(tx, rt).find((q) => q.from < from && q.to >= from) || pieces(tx, rt)[0]; return p ? { bits: p.bits, link: p.link, colour: p.colour, marker: p.marker } : { bits: 0, link: '', colour: '', marker: '' }; }
  let c = null; for (const p of pieces(tx, rt)) { if (p.to <= from || p.from >= to) continue; if (!c) c = { bits: p.bits, link: p.link, colour: p.colour, marker: p.marker }; else { c.bits &= p.bits; for (const k of ['link', 'colour', 'marker']) if (c[k] !== p[k]) c[k] = null; } } return c || { bits: 0, link: '', colour: '', marker: '' };
}
// The text changed at one place: `gone` letters taken out, `come` put in. New letters look like the one before them, but a link doesn't grow at its end.
export function shift(rt, at, gone, come) {
  const out = [], end = at + gone, by = come - gone, letter = (i) => { const r = rt.find((q) => q[0] <= i && q[1] > i); return r ? look(r) : [0, '', '', '']; };
  for (const r of rt) if (r[0] < at) out.push([r[0], Math.min(r[1], at), ...look(r)]);
  if (come) { const l = letter(at ? at - 1 : 0); if (l[1] && !(at && letter(end)[1] === l[1])) l[1] = ''; out.push([at, at + come, ...l]); }
  for (const r of rt) if (r[1] > end) out.push([Math.max(r[0], end) + by, r[1] + by, ...look(r)]);
  return tidy(out);
}
// The one place where two versions of a text differ
export function change(was, is, caret = is.length) {
  let a = 0; const max = Math.min(was.length, is.length, Math.max(0, caret - Math.max(0, is.length - was.length))); while (a < max && was[a] === is[a]) a++;
  let b = 0; while (b < Math.min(was.length, is.length) - a && was[was.length - 1 - b] === is[is.length - 1 - b]) b++; return { at: a, gone: was.length - a - b, come: is.length - a - b };
}
export const typed = (was, rt, is, caret) => { const c = change(was, is, caret); return c.gone || c.come ? shift(rt, c.at, c.gone, c.come) : rt; };

// ---- lists: a line that begins with "• ", "1. " or "[ ] ", with two blanks in front for each step inwards
const ITEM = /^(\s*)(•|[-*](?= )|\d{1,3}[.)]|\[[ x]\]) /;
export const item = (line) => { const m = ITEM.exec(line); return m ? { deep: Math.floor(m[1].length / 2), mark: m[2], n: m[0].length, number: parseInt(m[2], 10) || 0 } : null; };
const lineAt = (tx, at) => { const a = tx.lastIndexOf('\n', at - 1) + 1, e = tx.indexOf('\n', at); return [a, e < 0 ? tx.length : e]; };
// Return pressed at `at`: {from, to, put}: what to replace, or null for an ordinary new line. In an empty item the list ends.
export function onReturn(tx, at) {
  const [a, e] = lineAt(tx, at), line = tx.slice(a, e), it = item(line); if (!it || at < a + it.n) return null; if (!line.slice(it.n).trim()) return it.deep ? { from: a, to: a + 2, put: '' } : { from: a, to: e, put: '' };
  return { from: at, to: at, put: `\n${'  '.repeat(it.deep)}${it.number ? it.number + 1 + it.mark.slice(-1) : it.mark[0] === '[' ? '[ ]' : it.mark} ` };
}
// A blank typed after "-", "*" or "1." at the start of a line begins a list
export function onBlank(tx, at) { const [a] = lineAt(tx, at), s = tx.slice(a, at); return s === '-' || s === '*' ? { from: a, to: at, put: '• ' } : null; }
export function onTab(tx, at, back) { const [a, e] = lineAt(tx, at), it = item(tx.slice(a, e)); if (!it) return null; return back ? (it.deep ? { from: a, to: a + 2, put: '' } : { from: a, to: a, put: '' }) : it.deep < 6 ? { from: a, to: a, put: '  ' } : { from: a, to: a, put: '' }; }
export function count(tx) { // numbers in order again after a change
  const at = []; return tx.split('\n').map((line) => { const it = item(line); if (!it) { at.length = 0; return line; } at.length = it.deep + 1; if (!it.number) { at[it.deep] = 0; return line; } at[it.deep] = at[it.deep] ? at[it.deep] + 1 : it.number; return line.replace(/\d{1,3}/, at[it.deep]); }).join('\n');
}
// Every line of a part becomes an item of this kind ('•', '1.', '[ ]'), or an ordinary line when all of them are already
export function list(tx, from, to, mark) {
  const [a] = lineAt(tx, from), [, e] = lineAt(tx, to), kindOf = (m) => (/\d/.test(m) ? '1.' : m[0] === '[' ? '[ ]' : '•'), lines = tx.slice(a, e).split('\n'), all = lines.every((l) => { const it = item(l); return it && kindOf(it.mark) === mark; }); let n = 0;
  const put = lines.map((l) => { const it = item(l), body = it ? l.slice(it.n) : l, deep = it ? '  '.repeat(it.deep) : ''; return all ? body : `${deep}${mark === '1.' ? ++n + '.' : mark} ${body}`; }).join('\n'); return { from: a, to: e, put };
}
// ---- web addresses in a text
export function address(s) { // what somebody typed as an address -> one that is allowed, or ''
  s = String(s).trim(); if (!s) return ''; if (/^[^\s@:/]+@[^\s@/]+\.[a-z]{2,}$/i.test(s)) s = 'mailto:' + s; else if (!/^(https?:\/\/|mailto:|#)/i.test(s)) { if (!/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(s)) return ''; s = 'https://' + s; } return okLink(s) || '';
}
export function findLinks(tx) { const out = []; for (const m of tx.slice(0, LIMITS.text).matchAll(/https?:\/\/[^\s<>"'`\\]+/gi)) { const s = m[0].replace(/[.,;:!?)\]]+$/, ''); if (okLink(s)) out.push([m.index, m.index + s.length, s]); } return out; }

// ---- changes that keep the looks
export const swap = (tx, rt, from, to, put) => ({ tx: tx.slice(0, from) + put + tx.slice(to), rt: shift(rt, from, to - from, put.length) });
export function swapAll(tx, rt, re, put) { // like tx.replace(re, put), re with the letter g
  const l = [...tx.matchAll(re)].reverse(); for (const m of l) { if (!m[0]) continue; const s = typeof put === 'function' ? put(m[0]) : put; ({ tx, rt } = swap(tx, rt, m.index, m.index + m[0].length, s)); } return { tx, rt };
}
// Two versions of a text that differ in several places, as after a search with "replace": the looks go along word by word
export function follow(was, rt, is) {
  if (!rt?.length || was === is) return rt || []; const cut = (s) => s.split(/(\s+|[^\p{L}\p{N}\s]+)/u).filter(Boolean), a = cut(was), b = cut(is); if (a.length * b.length > 400_000) return typed(was, rt, is);
  const W = b.length + 1, t = new Uint16Array((a.length + 1) * W); for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * W + j] = a[i] === b[j] ? t[(i + 1) * W + j + 1] + 1 : Math.max(t[(i + 1) * W + j], t[i * W + j + 1]);
  const steps = []; let i = 0, j = 0, at = 0; while (i < a.length || j < b.length) { if (i < a.length && j < b.length && a[i] === b[j]) { at += a[i].length; i++; j++; continue; } let gone = 0, come = 0; while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) { if (j >= b.length || (i < a.length && t[(i + 1) * W + j] >= t[i * W + j + 1])) gone += a[i++].length; else come += b[j++].length; } steps.push([at, gone, come]); at += gone; }
  for (const [p, g, c] of steps.reverse()) rt = shift(rt, p, g, c); return rt;
}
export function renumber(tx, rt, at) { // numbers of lists in order again -> {tx, rt, at}
  const is = count(tx); if (is === tx) return { tx, rt, at }; const a = tx.split('\n'), b = is.split('\n'); let p = 0, q = at; a.forEach((l, i) => { if (l !== b[i]) { const c = change(l, b[i]); rt = shift(rt, p + c.at, c.gone, c.come); if (q > p + c.at) q += c.come - c.gone; } p += b[i].length + 1; }); return { tx: is, rt, at: q };
}
// The whole-text flags of a thing (b i u xs) as bits, so that a part can differ from them
export const FLAGS = [['b', BOLD], ['i', ITALIC], ['u', UNDER], ['xs', STRIKE]];
