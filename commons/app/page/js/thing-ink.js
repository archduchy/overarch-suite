/* Drawn lines: making one out of points, rubbing out a part of one, and guessing which shape a sketch means. Only calculates. */
import { spin, thin, toSegment } from './geo.js';
import { LIMITS } from '../shared/schema.js';

const r2 = (v) => Math.round(v * 100) / 100;
export function penOf(p, s, z = 1) { // points on the board -> a pen object; s: {c, sw, hl, oc, ow}
  let q = p.length === 2 ? [p[0], p[1], p[0], p[1]] : p, off = 0.45 / z, t = thin(q, off); while (t.length > LIMITS.points * 2) { off *= 1.5; t = thin(q, off); }
  let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity; for (let i = 0; i < t.length; i += 2) { x = Math.min(x, t[i]); r = Math.max(r, t[i]); y = Math.min(y, t[i + 1]); b = Math.max(b, t[i + 1]); }
  x = r2(x); y = r2(y); const w = Math.max(1, r2(r - x)), h = Math.max(1, r2(b - y)), k = Math.max(0.001, Math.min(Math.max(1, Math.min(100, z * 8)), 900_000 / Math.max(w, h)));
  return { t: 'pen', x, y, w, h, pw: Math.max(1, Math.round(w * k)), ph: Math.max(1, Math.round(h * k)), p: t.map((v, i) => Math.max(0, Math.round((v - (i % 2 ? y : x)) * k))), c: s.c, sw: s.sw, hl: s.hl ? 1 : 0, ...(s.tr ? { tr: s.tr } : {}), ...(s.oc ? { oc: s.oc, ow: s.ow || 0 } : {}) };
}
export function pointsOf(o) { // where the points of a drawing lie on the board
  const out = [], a = o.w / o.pw, b = o.h / o.ph, cx = o.x + o.w / 2, cy = o.y + o.h / 2; for (let i = 0; i < o.p.length; i += 2) { const x = o.x + o.p[i] * a, y = o.y + o.p[i + 1] * b; out.push(...(o.rot ? spin(x, y, cx, cy, o.rot) : [x, y])); } return out;
}
// What stays of a line of points after the rubber (radius r) went along `way`: null when it was not touched, else the pieces
export function rub(p, way, r) {
  const near = (x, y) => { if (way.length === 2) return Math.hypot(x - way[0], y - way[1]) < r; for (let i = 2; i < way.length; i += 2) if (toSegment(x, y, way[i - 2], way[i - 1], way[i], way[i + 1]) < r) return true; return false; };
  let x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity; for (let i = 0; i < way.length; i += 2) { x = Math.min(x, way[i]); X = Math.max(X, way[i]); y = Math.min(y, way[i + 1]); Y = Math.max(Y, way[i + 1]); } const far = (a, b, c, d) => Math.max(a, c) < x - r || Math.min(a, c) > X + r || Math.max(b, d) < y - r || Math.min(b, d) > Y + r;
  const out = []; let cur = [], hit = false; const put = (a, b, gone) => { if (gone) { hit = true; if (cur.length >= 4) out.push(cur); cur = []; } else cur.push(a, b); }; put(p[0], p[1], !far(p[0], p[1], p[0], p[1]) && near(p[0], p[1]));
  for (let i = 2; i < p.length; i += 2) { const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1]; if (far(ax, ay, bx, by)) { put(bx, by, false); continue; } const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (r / 3)))); for (let j = 1; j <= n; j++) { const qx = ax + ((bx - ax) * j) / n, qy = ay + ((by - ay) * j) / n; put(qx, qy, near(qx, qy)); } }
  if (cur.length >= 4) out.push(cur); return hit ? out : null;
}

// ---- sketches. -> {t: 'shape', k, x, y, w, h} or {t: 'line', x1, y1, x2, y2, arrow} or null
export function guess(p, z = 1) {
  const n = p.length / 2; if (n < 5) return null; let len = 0, x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity; for (let i = 0; i < p.length; i += 2) { x = Math.min(x, p[i]); X = Math.max(X, p[i]); y = Math.min(y, p[i + 1]); Y = Math.max(Y, p[i + 1]); if (i) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); }
  const w = X - x, h = Y - y, big = Math.hypot(w, h), L = p.length, open = Math.hypot(p[0] - p[L - 2], p[1] - p[L - 1]); if (big * z < 24) return null;
  if (open > big * 0.6 && len < open * 1.06) return { t: 'line', x1: p[0], y1: p[1], x2: p[L - 2], y2: p[L - 1] };
  if (open > big * 0.6) { const a = arrow(p, big); if (a) return a; }
  if (open > len * 0.16 || Math.min(w, h) < big * 0.12) return null; const box = { t: 'shape', x, y, w, h };
  let c = thin([...p, p[0], p[1]], big * 0.075); c = c.slice(0, -2); const k = []; for (let i = 0; i < c.length; i += 2) k.push([c[i], c[i + 1]]); const turn = (i) => { const a = k[(i + k.length - 1) % k.length], b = k[i], d = k[(i + 1) % k.length], u = Math.atan2(b[1] - a[1], b[0] - a[0]), v = Math.atan2(d[1] - b[1], d[0] - b[0]); return Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u))); }; for (let i = k.length - 1; i >= 0 && k.length > 3; i--) if (turn(i) < 0.42) k.splice(i, 1);
  const round = (() => { let e = 0; for (let i = 0; i < L; i += 2) { const u = (p[i] - x - w / 2) / (w / 2), v = (p[i + 1] - y - h / 2) / (h / 2); e += Math.abs(Math.hypot(u, v) - 1); } return e / n; })(), edge = (() => { let e = 0; for (let i = 0; i < L; i += 2) e += Math.min(p[i] - x, X - p[i], p[i + 1] - y, Y - p[i + 1]) / Math.min(w, h); return e / n; })(), tilt = (() => { let e = 0; for (let i = 0; i < L; i += 2) e += Math.abs(Math.abs(p[i] - x - w / 2) / (w / 2) + Math.abs(p[i + 1] - y - h / 2) / (h / 2) - 1); return e / n; })();
  if (k.length === 3) { const up = [...k].sort((a, b) => a[1] - b[1]); if (Math.abs(up[1][1] - up[2][1]) < h * 0.25 && Math.abs(up[0][0] - x - w / 2) < w * 0.3) return { ...box, k: 'triangle' }; }
  const best = Math.min(round, edge * 1.6, tilt); if (best > 0.13) return null; return { ...box, k: best === round ? 'ellipse' : best === tilt ? 'diamond' : 'rect' };
}
// A scribble to and fro. -> the outline around it, to find out what it covers, or null
export function scribble(p, z = 1) {
  if (p.length < 16) return null; let len = 0, x = Infinity, y = Infinity, X = -Infinity, Y = -Infinity; for (let i = 0; i < p.length; i += 2) { x = Math.min(x, p[i]); X = Math.max(X, p[i]); y = Math.min(y, p[i + 1]); Y = Math.max(Y, p[i + 1]); if (i) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); }
  const big = Math.hypot(X - x, Y - y); if (big * z < 20 || len < big * 3) return null; const c = thin(p, big * 0.06); let back = 0; for (let i = 2; i < c.length - 2; i += 2) { const u = Math.atan2(c[i + 1] - c[i - 1], c[i] - c[i - 2]), v = Math.atan2(c[i + 3] - c[i + 1], c[i + 2] - c[i]); if (Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u))) > 1.9) back++; }
  if (back < 4) return null; const l = []; for (let i = 0; i < p.length; i += 2) l.push([p[i], p[i + 1]]); l.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = (q) => { const h = []; for (const a of q) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (a[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (a[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(a); } h.pop(); return h; };
  return [...half(l), ...half(l.reverse())].flat();
}
export function share(loop, b) { let n = 0; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (inLoop(loop, b.x + (b.w * (i + 0.5)) / 8, b.y + (b.h * (j + 0.5)) / 8)) n++; return n / 64; } // how much of a box lies in it
function arrow(p, big) { // a straight way with a hook at its end
  let far = 0, at = 0; for (let i = 0; i < p.length; i += 2) { const d = Math.hypot(p[i] - p[0], p[i + 1] - p[1]); if (d > far) { far = d; at = i; } } if (at > p.length - 4) return null; let run = 0; for (let i = 2; i <= at; i += 2) run += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); if (run > far * 1.08) return null;
  for (let i = at; i < p.length; i += 2) if (Math.hypot(p[i] - p[at], p[i + 1] - p[at + 1]) > big * 0.45) return null; return { t: 'line', x1: p[0], y1: p[1], x2: p[at], y2: p[at + 1], arrow: 1 };
}
export function inLoop(p, x, y) { let on = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) on = !on; return on; }
