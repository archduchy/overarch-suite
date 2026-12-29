/* Tables as numbers: where columns, rows and cells lie, and the steps for every change of their shape. No page in here.
   A cell exists only when it has something in it. cw and ch: it covers this many columns and rows (0 and 1 are the same). */
import { LIMITS, cellId, newId } from '../shared/schema.js';

export const LEAST = { w: 40, h: 28 }, MOST = { c: 50, r: 200, cells: LIMITS.cells };
const sum = (l, k) => l.reduce((a, b) => a + b[k], 0);
export const size = (T) => ({ w: sum(T.cl, 'w'), h: sum(T.rw, 'h') });
export const idOf = (T, r, c) => cellId(T.id, T.rw[r].i, T.cl[c].i);
export const step = (T, r, c, more) => ['+', { id: idOf(T, r, c), t: 'cell', o: T.id, r: T.rw[r].i, c: T.cl[c].i, ...more }]; // works for a new cell and for one that is there

export function make(id, x, y, rows, cols, more = {}) { return { id, t: 'tab', x, y, cl: Array.from({ length: cols }, () => ({ i: newId(4), w: 160 })), rw: Array.from({ length: rows }, () => ({ i: newId(4), h: 40 })), w: cols * 160, h: rows * 40, ...more }; }
// get: id -> object. -> {xs, ys, at: [[{r, c, id, x, y, w, h, cell, rs, cs}]]}; a covered place points to the cell that covers it
export function lay(T, get) {
  const xs = [T.x], ys = [T.y]; for (const c of T.cl) xs.push(xs[xs.length - 1] + c.w); for (const r of T.rw) ys.push(ys[ys.length - 1] + r.h);
  const at = T.rw.map(() => Array(T.cl.length).fill(null)), all = [];
  for (let r = 0; r < T.rw.length; r++) for (let c = 0; c < T.cl.length; c++) {
    if (at[r][c]) continue; const cell = get(idOf(T, r, c)); let cs = Math.min(cell?.cw || 1, T.cl.length - c), rs = Math.min(cell?.ch || 1, T.rw.length - r);
    for (let j = 0; j < rs; j++) for (let i = 0; i < cs; i++) if (at[r + j][c + i]) { if (j) rs = j; else cs = i; break; } // two that cover the same place: the first one wins
    const p = { r, c, rs, cs, id: idOf(T, r, c), cell, x: xs[c], y: ys[r], w: xs[c + cs] - xs[c], h: ys[r + rs] - ys[r] }; all.push(p); for (let j = 0; j < rs; j++) for (let i = 0; i < cs; i++) at[r + j][c + i] = p;
  } return { xs, ys, at, all };
}
const where = (l, v) => { if (v < l[0] || v > l[l.length - 1]) return -1; let i = 0; while (i < l.length - 2 && v >= l[i + 1]) i++; return i; };
export const hit = (L, x, y) => { const c = where(L.xs, x), r = where(L.ys, y); return c < 0 || r < 0 ? null : L.at[r][c]; };
export const edge = (L, x, y, reach) => { // a border that can be pulled
  if (y >= L.ys[0] && y <= L.ys.at(-1)) for (let i = 1; i < L.xs.length; i++) if (Math.abs(L.xs[i] - x) <= reach) return { k: 'c', i: i - 1 }; if (x >= L.xs[0] && x <= L.xs.at(-1)) for (let i = 1; i < L.ys.length; i++) if (Math.abs(L.ys[i] - y) <= reach) return { k: 'r', i: i - 1 }; return null;
};
export function box(L, a, b) { // all places between two cells, grown until no joined cell is cut
  let r1 = Math.min(a.r, b.r), r2 = Math.max(a.r + a.rs, b.r + b.rs) - 1, c1 = Math.min(a.c, b.c), c2 = Math.max(a.c + a.cs, b.c + b.cs) - 1;
  for (let more = true; more;) { more = false; for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { const p = L.at[r][c]; if (p.r < r1 || p.c < c1 || p.r + p.rs - 1 > r2 || p.c + p.cs - 1 > c2) { r1 = Math.min(r1, p.r); c1 = Math.min(c1, p.c); r2 = Math.max(r2, p.r + p.rs - 1); c2 = Math.max(c2, p.c + p.cs - 1); more = true; } } } return { r1, r2, c1, c2 };
}
export const inside = (L, B) => { const l = new Set(); for (let r = B.r1; r <= B.r2; r++) for (let c = B.c1; c <= B.c2; c++) l.add(L.at[r][c]); return [...l]; };

// ---- changes: each gives steps for one edit
const KEY = { c: ['cl', 'w', 'cw', 'c', 'cs'], r: ['rw', 'h', 'ch', 'r', 'rs'] };
const sized = (T, list, k) => ['=', T.id, { [KEY[k][0]]: list, [k === 'c' ? 'w' : 'h']: sum(list, KEY[k][1]) }];
export function insert(T, get, k, i, n = 1) { // before the i-th column or row
  const [f, s, cover, pos, span] = KEY[k], list = T[f]; if (list.length + n > MOST[k] || (list.length + n) * T[k === 'c' ? 'rw' : 'cl'].length > MOST.cells) return null;
  const like = list[Math.min(list.length - 1, Math.max(0, i - 1))][s], out = [sized(T, [...list.slice(0, i), ...Array.from({ length: n }, () => ({ i: newId(4), [s]: like })), ...list.slice(i)], k)];
  for (const p of lay(T, get).all) if (p[pos] < i && p[pos] + p[span] > i) out.push(['=', p.id, { [cover]: p[span] + n }]); return out;
}
export function remove(T, get, k, i, n = 1) { // the last one can't go
  const [f, , cover, pos, span] = KEY[k], list = T[f]; if (list.length <= n) return null; const out = [sized(T, [...list.slice(0, i), ...list.slice(i + n)], k)];
  for (const p of lay(T, get).all) { if (!p.cell) continue; const a = p[pos], b = a + p[span], cut = Math.max(0, Math.min(b, i + n) - Math.max(a, i)); if (!cut) continue; if (a >= i && a < i + n) out.push(['-', p.id]); else out.push(['=', p.id, { [cover]: p[span] - cut }]); } return out;
}
export function move(T, get, k, i, to) { // the i-th goes before the place `to`; not when a joined cell would be torn
  const [f, , , pos, span] = KEY[k], list = [...T[f]]; if (to === i || to === i + 1) return []; if (lay(T, get).all.some((p) => p[span] > 1 && ((p[pos] <= i && p[pos] + p[span] > i) || (p[pos] < to && p[pos] + p[span] > to)))) return null; const [x] = list.splice(i, 1); list.splice(to > i ? to - 1 : to, 0, x); return [sized(T, list, k)];
}
export function resize(T, k, i, v) { const [f, s] = KEY[k], list = T[f].map((x, n) => (n === i ? { ...x, [s]: Math.max(LEAST[s], Math.round(v)) } : x)); return [sized(T, list, k)]; }
export function scale(T, w, h) { const fit = (l, s, was, is) => l.map((x) => ({ ...x, [s]: Math.max(LEAST[s], Math.round(x[s] * is / was)) })), n = size(T), cl = fit(T.cl, 'w', n.w, w), rw = fit(T.rw, 'h', n.h, h); return ['=', T.id, { cl, rw, w: sum(cl, 'w'), h: sum(rw, 'h') }]; }
export function join(T, get, B) { // the texts come together in the first cell
  const L = lay(T, get), l = inside(L, B), first = L.at[B.r1][B.c1]; if (l.length < 2) return null; const tx = l.map((p) => p.cell?.tx || '').filter((s) => s.trim()).join('\n').slice(0, 5000);
  return [step(T, first.r, first.c, { tx, ...(l.filter((p) => p.cell?.tx?.trim()).length > 1 ? { rt: [] } : {}), cw: B.c2 - B.c1 + 1, ch: B.r2 - B.r1 + 1 }), ...l.filter((p) => p !== first && p.cell).map((p) => ['-', p.id])];
}
export const split = (p) => (p.cell && (p.cs > 1 || p.rs > 1) ? [['=', p.id, { cw: 0, ch: 0 }]] : null);

// ---- text from and for other programs
export function read(s) { // tabs between the cells, or commas, or semicolons; "..." with line breaks in it
  s = String(s).replace(/\r\n?/g, '\n').replace(/\n$/, ''); const head = s.split('\n', 1)[0], by = head.includes('\t') || s.includes('\t') ? '\t' : (head.match(/;/g) || []).length > (head.match(/,/g) || []).length ? ';' : ','; const rows = [[]]; let v = '', q = false;
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += ch; } else if (ch === '"' && !v) q = true; else if (ch === by) { rows.at(-1).push(v); v = ''; } else if (ch === '\n') { rows.at(-1).push(v); v = ''; rows.push([]); } else v += ch; } rows.at(-1).push(v); return rows;
}
export const write = (rows, by = ',') => rows.map((r) => r.map((v) => { let s = String(v ?? ''); if (by === ',' && /^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+([.,]\d+)?$/.test(s)) s = "'" + s; return new RegExp(`["\\n\\r${by}]`).test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(by)).join('\r\n'); // a cell that begins like a formula is made harmless
export const texts = (T, get, B = null) => { const L = lay(T, get), b = B || { r1: 0, c1: 0, r2: T.rw.length - 1, c2: T.cl.length - 1 }, out = []; for (let r = b.r1; r <= b.r2; r++) out.push(Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => { const p = L.at[r][b.c1 + i]; return p.r === r && p.c === b.c1 + i ? p.cell?.tx || '' : ''; })); return out; };
export function fill(T, get, r, c, rows) { // paste from this cell on; the table grows when it has to
  const need = { r: Math.min(MOST.r, r + rows.length), c: Math.min(MOST.c, c + Math.max(...rows.map((x) => x.length))) }; while (need.r * need.c > MOST.cells) need.r--; const rw = [...T.rw], cl = [...T.cl]; while (rw.length < need.r) rw.push({ i: newId(4), h: 40 }); while (cl.length < need.c) cl.push({ i: newId(4), w: 160 });
  const N = { ...T, rw, cl }, out = rw.length > T.rw.length || cl.length > T.cl.length ? [['=', T.id, { rw, cl, w: sum(cl, 'w'), h: sum(rw, 'h') }]] : []; for (let j = 0; j < rows.length && r + j < rw.length; j++) for (let i = 0; i < rows[j].length && c + i < cl.length; i++) { const tx = rows[j][i].slice(0, 5000); if (tx || get(idOf(N, r + j, c + i))) out.push(step(N, r + j, c + i, { tx })); } return out;
}
