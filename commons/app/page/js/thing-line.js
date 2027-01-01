/* Lines on the canvas: their way with jumps over others, their texts, and the handles for bends. */
import { along, crossings, hit, lengthOf, linePath, spin, toSegment } from './geo.js';
import { FONT } from './thing-text.js';
import { color, dark, groundOf, look, paper } from './thing-look.js';

const pad = document.createElement('canvas').getContext('2d'), wide = new Map();
const width = (tx, fs) => { const k = fs + '|' + tx; let w = wide.get(k); if (w === undefined) { pad.font = `400 ${fs}px ${FONT}`; w = pad.measureText(tx).width; if (wide.size > 5000) wide.clear(); wide.set(k, w); } return w; };
// The texts of a line: [{i: -1 for its own one or the place in cs, tx, p, x, y (middle), w, h, a: angle}]
export function captions(o, get, also) { // also: this one too when it is empty
  if (!o.tx && !o.cs && also === undefined) return []; const { pts } = linePath(o, get), out = [], fs = o.fs || 14;
  const put = (i, tx, p) => { if (!tx && i !== also) return; let [x, y, a] = along(pts, 0.5 + p); if (!o.ta) a = 0; else { if (a > Math.PI / 2) a -= Math.PI; else if (a <= -Math.PI / 2) a += Math.PI; const up = fs * 0.85 + o.sw / 2; x += Math.sin(a) * up; y -= Math.cos(a) * up; } out.push({ i, tx, p, x, y, w: width(tx, fs) + 10, h: fs * 1.5, a }); };
  put(-1, o.tx, o.tp || 0); (o.cs || []).forEach((c, i) => put(i, c.tx, c.p)); return out;
}
export function captionAt(o, x, y, get, near = 0) { for (const c of captions(o, get)) { const [X, Y] = c.a ? spin(x, y, c.x, c.y, (-c.a * 180) / Math.PI) : [x, y]; if (Math.abs(X - c.x) <= c.w / 2 + near && Math.abs(Y - c.y) <= c.h / 2 + near) return c; } return null; }
export const grounds = (list) => (o, x, y) => { let g = null; const l = list(); if (l.length > 800) return ''; for (const q of l) { if (q.id === o.id) break; if (q.t === 'frame' || q.t === 'note' ? x > q.x && y > q.y && x < q.x + q.w && y < q.y + q.h : q.t === 'shape' && q.fl !== 'none' && !(q.tr > 0.5) && hit(q, x, y, 0)) g = q; } return g ? (g.t === 'note' ? paper(g.c) : color(g.fl) || (g.t === 'frame' ? (look.light ? '#ffffff' : '#18181d') : '')) : ''; }; // the colour on which a word of a line lies
export function drawCaptions(c, o, env) {
  const fs = o.fs || 14; if (fs * env.scale <= 3) return; for (const t of captions(o, env.get)) { if (o.id === env.editing && t.i === (env.cap ?? -1)) continue; c.save(); c.translate(t.x, t.y); if (t.a) c.rotate(t.a); const g = (!o.ta && (env.ground?.(o, t.x, t.y) || groundOf(o, env.get))) || ''; if (!o.ta) { c.fillStyle = g || env.back || look.back; c.fillRect(-t.w / 2, -t.h / 2, t.w, t.h); } c.font = `400 ${fs}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = o.tc && o.tc !== 'auto' ? color(o.tc) || look.ink : g ? (dark(g) ? '#ffffff' : '#1d1d1f') : look.ink; c.fillText(t.tx, 0, 0); c.restore(); }
}
// The way of a line, from (ax, ay) to (ex, ey) (its ends are a little shorter than the line when there are arrow heads)
export function trace(c, o, l, ax, ay, ex, ey, env) {
  const p = l.pts, n = p.length; c.moveTo(ax, ay);
  if (l.bez) { const b = l.bez; for (let i = 2; i < b.length; i += 6) { const end = i + 6 >= b.length; c.bezierCurveTo(b[i], b[i + 1], b[i + 2], b[i + 3], end ? ex : b[i + 4], end ? ey : b[i + 5]); } return; }
  const jumps = o.jp && env.crossed && !env.rough ? crossings(p, env.crossed(o)) : null, r = 5 + o.sw * 1.5;
  for (let i = 2; i < n; i += 2) {
    const x0 = p[i - 2], y0 = p[i - 1], end = i === n - 2, x = end ? ex : p[i], y = end ? ey : p[i + 1], d = Math.hypot(p[i] - x0, p[i + 1] - y0) || 1, ux = (p[i] - x0) / d, uy = (p[i + 1] - y0) / d;
    if (jumps) { let last = -Infinity; const a = Math.atan2(uy, ux), flip = ux < -0.01 || (Math.abs(ux) <= 0.01 && uy > 0); for (const t of jumps[i / 2 - 1]) { const at = t * d; if (at - r < 2 || at + r > d - 2 || at - last < r * 2) continue; last = at; c.lineTo(x0 + ux * (at - r), y0 + uy * (at - r)); c.arc(x0 + ux * at, y0 + uy * at, r, a + Math.PI, a, flip); } } // over lines that lie under it
    if (end) c.lineTo(x, y); else if (o.k === 'e') c.arcTo(x, y, p[i + 2], p[i + 3], Math.min(10, d / 2, Math.hypot(p[i + 2] - x, p[i + 3] - y) / 2)); else c.lineTo(x, y);
  }
}

// ---- bends. -> [{x, y, at: which number of pt it is, or null: a new one, seg: the piece it moves, flat}]
export function bends(o, get, z) {
  const { pts } = linePath(o, get), b = o.pt || [], out = [];
  if (o.k === 'e') { for (let i = 2; i < pts.length; i += 2) { const d = Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]); if (d * z > 34) out.push({ x: (pts[i] + pts[i - 2]) / 2, y: (pts[i + 1] + pts[i - 1]) / 2, at: b.length ? 0 : null, seg: i / 2 - 1, flat: Math.abs(pts[i + 1] - pts[i - 1]) < Math.abs(pts[i] - pts[i - 2]) }); } return out; }
  for (let i = 0; i < b.length; i += 2) out.push({ x: b[i], y: b[i + 1], at: i }); if (b.length >= 40) return out; const n = b.length / 2 + 1;
  if (o.k === 's' || !b.length) { const q = o.k === 's' ? pts : null; if (!q) { const [x, y] = along(pts, 0.5); if (lengthOf(pts) * z > 60) out.push({ x, y, at: null, seg: 0 }); return out; } for (let i = 2; i < q.length; i += 2) if (Math.hypot(q[i] - q[i - 2], q[i + 1] - q[i - 1]) * z > 60) out.push({ x: (q[i] + q[i - 2]) / 2, y: (q[i + 1] + q[i - 1]) / 2, at: null, seg: i / 2 - 1 }); return out; }
  for (let i = 0; i < n; i++) { const j = 12 * i + 6; if (Math.hypot(pts[24 * i] - pts[24 * i + 24], pts[24 * i + 1] - pts[24 * i + 25]) * z > 60) out.push({ x: pts[2 * j], y: pts[2 * j + 1], at: null, seg: i }); } return out;
}
// The bends of a line after the handle h was moved to x, y
export function bend(o, h, x, y, get, near = 6) {
  const b = o.pt || [], r = (v) => Math.round(v * 100) / 100;
  if (o.k !== 'e') { const l = h.at === null ? [...b.slice(0, h.seg * 2), r(x), r(y), ...b.slice(h.seg * 2)] : b.map((v, i) => (i === h.at ? r(x) : i === h.at + 1 ? r(y) : v)), i = h.at === null ? h.seg * 2 : h.at, { a, e } = linePath(o, get), p = i ? [l[i - 2], l[i - 1]] : [a.x, a.y], q = i + 2 < l.length ? [l[i + 2], l[i + 3]] : [e.x, e.y]; return toSegment(x, y, ...p, ...q) < near && o.k === 's' ? [...l.slice(0, i), ...l.slice(i + 2)] : l; } // pulled straight again: the bend is gone
  const { pts } = linePath(o, get), n = pts.length / 2, c = []; for (let i = 0; i < n; i++) c.push([pts[2 * i], pts[2 * i + 1]]); const s = h.seg, first = s === 0, last = s === n - 2, off = h.flat ? y : x, g = 22, k = h.flat ? 0 : 1;
  const way = Math.sign(c[s + 1][k] - c[s][k]) || 1, len = Math.abs(c[s + 1][k] - c[s][k]), step = Math.min(g, len / 4) * way, at = (v) => (h.flat ? [v, off] : [off, v]), on = (v, p) => (h.flat ? [v, p[1]] : [p[0], v]);
  const out = []; for (let i = 1; i < s; i++) out.push(c[i]); if (first) out.push(on(c[0][k] + step, c[0]), at(c[0][k] + step)); else out.push(at(c[s][k])); if (last) out.push(at(c[s + 1][k] - step), on(c[s + 1][k] - step, c[s + 1])); else out.push(at(c[s + 1][k])); for (let i = s + 2; i < n - 1; i++) out.push(c[i]); return out.flat().map(r).slice(0, 40);
}
