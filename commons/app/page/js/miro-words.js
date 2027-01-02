/* A list of words (a CSV file, or words that were copied) and pictures of a board become a plan for miro-map.js. No page in here.
   What another program puts beside the visible words of a copy is never read: only whether it is there. */
import { LIMITS } from '../shared/schema.js';

export const MOST = { bytes: 2_000_000, rows: 5000, cols: 50 };
const NOTE = 200, GAP = 20, BESIDE = 100, LONG = 2000;

// The letters of a file. Programs save a CSV in several ways: UTF-8 with or without a mark, UTF-16, or the old Windows letters
export function decode(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), as = (name, from = 0, fatal = false) => new TextDecoder(name, { fatal }).decode(b.subarray(from)); if (b[0] === 0xff && b[1] === 0xfe) return as('utf-16le', 2); if (b[0] === 0xfe && b[1] === 0xff) return as('utf-16be', 2); if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return as('utf-8', 3);
  let even = 0, odd = 0; const n = Math.min(b.length, 2000) & ~1; for (let i = 0; i < n; i += 2) { if (!b[i]) even++; if (!b[i + 1]) odd++; } if (n && odd > n * 0.2 && even < n * 0.05) return as('utf-16le'); if (n && even > n * 0.2 && odd < n * 0.05) return as('utf-16be');
  try { return as('utf-8', 0, true); } catch (e) { if (!(e instanceof TypeError)) throw e; return as('windows-1252'); } // TypeError: these bytes are no UTF-8
}
export const looksBinary = (text) => { const s = text.slice(0, 4000); let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 9 || (c > 13 && c < 32) || c === 0xfffd) n++; } return n > s.length * 0.02; };

// Commas, semicolons or tabs between the cells: the one that stands most often in the first lines, outside of "..."
function between(s) { const n = { ',': 0, ';': 0, '\t': 0 }; let q = false, lines = 0; for (let i = 0; i < s.length && i < 20_000 && lines < 5; i++) { const c = s[i]; if (c === '"') q = !q; else if (q) continue; else if (c === '\n') lines++; else if (c in n) n[c]++; } return Object.keys(n).sort((a, b) => n[b] - n[a])[0]; }
function cut(s, by) {
  const rows = [[]]; let i = 0, quotes = true; for (;;) {
    let v; if (quotes && s[i] === '"') { let j = i + 1; for (;;) { j = s.indexOf('"', j); if (j < 0 || s[j + 1] !== '"') break; j += 2; } if (j < 0) { quotes = false; continue; } v = s.slice(i + 1, j).replaceAll('""', '"'); i = j + 1; } else v = ''; // no end: from here on a " is a letter like others
    let e = i; while (e < s.length && s[e] !== by && s[e] !== '\n') e++; rows[rows.length - 1].push(v + s.slice(i, e)); if (e >= s.length) return rows; if (s[e] === '\n') rows.push([]); i = e + 1;
  }
}
// -> {rows, notes, wide}: rows of cells without the empty ones, and what was too much. A cell that begins with = is words like any other
export function csv(text) {
  const notes = {}; let s = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n'); const by = /^"?sep=([,;\t])"?\n/i.exec(s); if (by) s = s.slice(by[0].length);
  const rows = cut(s, by ? by[1] : between(s)).filter((r) => r.some((c) => c.trim())); if (rows.length > MOST.rows) { notes.rows = rows.length - MOST.rows; rows.length = MOST.rows; }
  let wide = 0; for (const r of rows) { while (r.length && !r[r.length - 1].trim()) r.pop(); wide = Math.max(wide, r.length); } if (wide > MOST.cols) { notes.cells = wide - MOST.cols; for (const r of rows) if (r.length > MOST.cols) r.length = MOST.cols; } return { rows, notes, wide: Math.min(wide, MOST.cols) };
}
// Copied words: every line with something in it
export function words(text) {
  const notes = {}, l = []; let more = 0; for (const s of text.slice(0, MOST.bytes).split(/\r\n|[\r\n\u2028\u2029]/)) { const v = s.replace(/^\s*(?:[-*•–]|\d{1,3}[.)])\s+/, '').trim(); if (!v) continue; if (l.length < MOST.rows) l.push([v]); else more++; }
  if (more) notes.rows = more; return { rows: l, notes, wide: l.length ? 1 : 0 };
}
export const fromMiro = (html) => typeof html === 'string' && html.slice(0, 4000).includes('(miro-data-v1)'); // the plain word at its beginning; what follows is theirs and stays unread

/* rows: from csv() or words(). as: 'notes', each line a note, or 'table'. backs: pictures of the board, [{key, file, w, h, name}]; they lie under everything,
   half see-through, and the words stand beside them, so that both can be seen and the notes can be moved to their places */
export function planOf({ rows = [], notes = {}, as = 'notes', backs = [], source = rows.length ? 'csv' : 'picture' }) {
  const things = [], pictures = {}; let x = 0, y = 0, tall = 0, right = 0; const cols = Math.ceil(Math.sqrt(backs.length));
  for (const [i, b] of backs.entries()) {
    if (i && i % cols === 0) { x = 0; y += tall + BESIDE; tall = 0; } const f = LONG / Math.max(b.w, b.h), w = b.w * f, h = b.h * f; pictures[b.key] = b.file; const page = backs.length > 1 ? 'page' + i : undefined;
    if (page) things.push({ key: page, kind: 'frame', name: `Page ${i + 1}`, box: { x, y, w, h } }); things.push({ key: 'back' + i, kind: 'backdrop', picture: b.key, name: b.name, box: { x, y, w, h }, parent: page }); right = Math.max(right, x + w); x += w + BESIDE; tall = Math.max(tall, h);
  }
  const left = backs.length ? right + BESIDE : 0;
  if (rows.length && as === 'table') {
    const n = rows.reduce((m, r) => Math.max(m, r.length), 1), wide = Array.from({ length: n }, (_, c) => { let most = 6; for (const r of rows) for (const s of (r[c] || '').slice(0, 400).split('\n')) most = Math.max(most, s.length); return Math.min(320, 26 + most * 8); });
    const high = rows.map((r) => Math.max(40, ...r.map((s, c) => 20 + 19 * s.slice(0, LIMITS.text).split('\n').reduce((k, v) => k + Math.max(1, Math.ceil((v.length * 7.5) / (wide[c] - 20))), 0)))); const sum = (l) => l.reduce((a, b) => a + b, 0);
    things.push({ key: 'table', kind: 'table', box: { x: left, y: 0, w: sum(wide), h: sum(high) }, table: { cols: wide, rows: high, head: rows.length > 1, cells: rows.flatMap((r, i) => r.map((s, c) => ({ r: i, c, words: s }))) } });
  } else if (rows.length) {
    const n = rows.length <= 5 ? rows.length : Math.ceil(Math.sqrt(rows.length * 1.4)); for (const [i, r] of rows.entries()) things.push({ key: 'n' + i, kind: 'note', words: r.filter((c) => c.trim()).join('\n'), looks: { fill: 'yellow' }, box: { x: left + (i % n) * (NOTE + GAP), y: Math.floor(i / n) * (NOTE + GAP), w: NOTE, h: NOTE }, order: i });
  }
  return { source, relative: false, pages: [], pictures, tags: [], notes, missing: rows.length ? ['places', 'colors', 'lines', 'pictures', 'comments'] : [], things };
}
// What did not come along. rows: lines of words, seen: pictures of the board that are on it now, lack: lackWords() of the plan
export function stayed(rows, seen, lack) {
  const many = seen > 1; if (!rows) return seen ? `It came in as ${many ? 'pictures' : 'a picture'}: nothing in ${many ? 'them' : 'it'} can be edited.` : ''; if (!seen) return `Only the words came along. ${lack[0].toUpperCase() + lack.slice(1)} stayed in Miro.`;
  return `Only the words can be edited. The ${many ? 'pictures of the board show' : 'picture of the board shows'} the places, colours and lines. Comments stayed in Miro.`;
}
// What the person is told, also outside of the window
export const RTB = 'Miro locks its backup files, so no other app can read them. In Miro, choose Export, then Save as CSV: its words come in as notes. A PDF comes in as a picture of each page.', ONLY_WORDS = 'Only the words came along. A PDF or picture of the board can lie beside them, to show where things were.';
