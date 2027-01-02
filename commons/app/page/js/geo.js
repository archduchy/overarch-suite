/* Shapes and places: where things are, what lies under the mouse, how a line runs, what a move snaps to. Only numbers in here. */
export const edgeOf = (o) => (o.oc ? o.ow || 2 : 0); // how wide the outline of a stroke is on each side
export const isBox = (o) => 'w' in o;
export const canHold = (o) => !!o && isBox(o) && o.t !== 'pen'; // a line can hold on to it
export const over = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const holds = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
export const union = (l) => { let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity; for (const o of l) { x = Math.min(x, o.x); y = Math.min(y, o.y); r = Math.max(r, o.x + o.w); b = Math.max(b, o.y + o.h); } return x === Infinity ? null : { x, y, w: r - x, h: b - y }; };
export const mid = (o) => [o.x + o.w / 2, o.y + o.h / 2];
const SIDES = [[0.5, 0, 0, -1], [1, 0.5, 1, 0], [0.5, 1, 0, 1], [0, 0.5, -1, 0]];
// ---- turned things: x y w h is always the box before it was turned, rot the degrees clockwise around its middle
export const spin = (x, y, cx, cy, deg) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = x - cx, dy = y - cy; return [cx + dx * c - dy * s, cy + dx * s + dy * c]; };
export const local = (o, x, y) => (o.rot ? spin(x, y, o.x + o.w / 2, o.y + o.h / 2, -o.rot) : [x, y]); // a place of the board -> the same place in the unturned box
export const world = (o, x, y) => (o.rot ? spin(x, y, o.x + o.w / 2, o.y + o.h / 2, o.rot) : [x, y]);
export const outline = (o) => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => world(o, o.x + u * o.w, o.y + v * o.h));
const spun = new WeakMap();
export function around(o) { // the upright box around a thing
  if (!o.rot) return o; let b = spun.get(o); if (!b) { const p = outline(o), x = p.map((q) => q[0]), y = p.map((q) => q[1]), l = Math.min(...x), t = Math.min(...y); spun.set(o, b = { x: l, y: t, w: Math.max(...x) - l, h: Math.max(...y) - t }); } return b;
}
export function settle(o, p) { // p: a new place or size as if the thing were not turned -> the one that keeps its opposite side where it was
  if (!o.rot || !['x', 'y', 'w', 'h'].some((k) => k in p)) return p; const q = { ...o, ...p }, r = (v) => Math.round(v * 100) / 100, [cx, cy] = spin(q.x + q.w / 2, q.y + q.h / 2, o.x + o.w / 2, o.y + o.h / 2, o.rot); return { ...p, x: r(cx - q.w / 2), y: r(cy - q.h / 2) };
}
export const sides = (o) => SIDES.map(([u, v, dx, dy]) => { const [x, y] = world(o, o.x + u * o.w, o.y + v * o.h), [a, b] = o.rot ? spin(dx, dy, 0, 0, o.rot) : [dx, dy]; return { x, y, dx: a, dy: b, u, v }; });

// One end of a line on the board: x, y and the direction in which the line leaves (0, 0 when it holds on to nothing)
export function lineEnds(l, get) {
  const A = l.a.o ? get(l.a.o) : null, E = l.e.o ? get(l.e.o) : null, a = canHold(A) ? A : null, e = canHold(E) ? E : null;
  const free = (p) => ({ x: p.x, y: p.y, dx: 0, dy: 0 });
  const fixed = (o, p) => { const [x, y] = world(o, o.x + p.u * o.w, o.y + p.v * o.h), d = [p.v, 1 - p.u, 1 - p.v, p.u], i = d.indexOf(Math.min(...d)), [dx, dy] = o.rot ? spin(SIDES[i][2], SIDES[i][3], 0, 0, o.rot) : SIDES[i].slice(2); return { x, y, dx, dy }; };
  const auto = (p) => p.u < 0 || p.v < 0;
  let pa = a ? (auto(l.a) ? null : fixed(a, l.a)) : free(l.a), pe = e ? (auto(l.e) ? null : fixed(e, l.e)) : free(l.e);
  const near = (o, x, y) => { // the side that looks towards x, y
    const [cx, cy] = mid(o), [X, Y] = local(o, x, y), dx = (X - cx) / o.w, dy = (Y - cy) / o.h; return sides(o)[Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0];
  };
  const ca = pa || { x: mid(a)[0], y: mid(a)[1] }, ce = pe || { x: mid(e)[0], y: mid(e)[1] };
  const b = l.pt?.length ? l.pt : null; if (!pa) pa = near(a, ...(b ? [b[0], b[1]] : [ce.x, ce.y])); if (!pe) pe = near(e, ...(b ? [b[b.length - 2], b[b.length - 1]] : [ca.x, ca.y])); // with bends it looks towards the nearest one
  return [pa, pe];
}
// -> {pts: flat points for hitting and measuring, bez: a curve as [x, y, (two control points and a place) ...] or null, a, e: the ends, da, de: direction at each end for the arrow heads}
const ways = new WeakMap(); // kept as long as the line and what it holds on to are the same
export function linePath(l, get) {
  const A = l.a.o ? get(l.a.o) : null, E = l.e.o ? get(l.e.o) : null, had = ways.get(l); if (had && had[0] === A && had[1] === E) return had[2]; const r = wayOf(l, get); ways.set(l, [A, E, r]); return r;
}
function wayOf(l, get) {
  const [a, e] = lineEnds(l, get), b = l.pt || [], dist = Math.hypot(e.x - a.x, e.y - a.y); let pts, bez = null;
  if (l.k === 's' || (dist < 1 && !b.length)) pts = [a.x, a.y, ...b, e.x, e.y];
  else if (l.k === 'c') { bez = curve(a, e, b, dist); pts = [bez[0], bez[1]]; const n = b.length ? 12 : 24; for (let j = 2; j < bez.length; j += 6) for (let i = 1; i <= n; i++) { const t = i / n, q = 1 - t, c = [q * q * q, 3 * q * q * t, 3 * q * t * t, t * t * t]; pts.push(c[0] * bez[j - 2] + c[1] * bez[j] + c[2] * bez[j + 2] + c[3] * bez[j + 4], c[0] * bez[j - 1] + c[1] * bez[j + 1] + c[2] * bez[j + 3] + c[3] * bez[j + 5]); } }
  else pts = b.length ? bent(a, e, b) : elbow(a, e);
  const n = pts.length; let i = 2, j = n - 4; while (i < n - 2 && pts[i] === pts[0] && pts[i + 1] === pts[1]) i += 2; while (j > 0 && pts[j] === pts[n - 2] && pts[j + 1] === pts[n - 1]) j -= 2;
  return { pts, bez, a, e, da: unit(pts[0] - pts[i], pts[1] - pts[i + 1]), de: unit(pts[n - 2] - pts[j], pts[n - 1] - pts[j + 1]) };
}
function curve(a, e, b, dist) {
  const p = [[a.x, a.y]]; for (let i = 0; i < b.length; i += 2) p.push([b[i], b[i + 1]]); p.push([e.x, e.y]); const n = p.length, along = Math.abs(e.x - a.x) > Math.abs(e.y - a.y), sx = Math.sign(e.x - a.x) || 1, sy = Math.sign(e.y - a.y) || 1, out = [a.x, a.y];
  if (n === 2) { const s = Math.max(24, Math.min(220, dist * 0.45)), da = a.dx || a.dy ? [a.dx, a.dy] : along ? [sx, 0] : [0, sy], de = e.dx || e.dy ? [e.dx, e.dy] : along ? [-sx, 0] : [0, -sy]; return [a.x, a.y, a.x + da[0] * s, a.y + da[1] * s, e.x + de[0] * s, e.y + de[1] * s, e.x, e.y]; }
  const way = p.map((q, i) => { if (i === 0) return a.dx || a.dy ? [a.dx, a.dy] : unit(p[1][0] - q[0], p[1][1] - q[1]); if (i === n - 1) return e.dx || e.dy ? [-e.dx, -e.dy] : unit(q[0] - p[i - 1][0], q[1] - p[i - 1][1]); return unit(p[i + 1][0] - p[i - 1][0], p[i + 1][1] - p[i - 1][1]); }); // smooth through every bend
  for (let i = 1; i < n; i++) { const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) * 0.36; out.push(p[i - 1][0] + way[i - 1][0] * d, p[i - 1][1] + way[i - 1][1] * d, p[i][0] - way[i][0] * d, p[i][1] - way[i][1] * d, ...p[i]); } return out;
}
const slim = (raw) => { // without points in the middle of a straight run
  const out = [raw[0], raw[1]]; for (let i = 2; i < raw.length; i += 2) { const n = out.length, x = raw[i], y = raw[i + 1]; if (x === out[n - 2] && y === out[n - 1]) continue; if (n >= 4 && ((out[n - 4] === out[n - 2] && out[n - 2] === x && (y - out[n - 1]) * (out[n - 1] - out[n - 3]) >= 0) || (out[n - 3] === out[n - 1] && out[n - 1] === y && (x - out[n - 2]) * (out[n - 2] - out[n - 4]) >= 0))) { out[n - 2] = x; out[n - 1] = y; } else out.push(x, y); } return out;
};
const level = (p) => (p.dx || p.dy ? Math.abs(p.dx) >= Math.abs(p.dy) : null); // does it leave to the side?
function bent(a, e, b) { // corners that were set by hand; the first and the last one go along with the ends
  const q = [...b], n = q.length; let ha = level(a), he = level(e); if (ha === null) ha = n > 2 ? q[1] !== q[3] : Math.abs(q[0] - a.x) > Math.abs(q[1] - a.y); if (he === null) he = n > 2 ? q[n - 1] !== q[n - 3] : !ha;
  if (ha) q[1] = a.y; else q[0] = a.x; if (n > 2 || ha !== he) { if (he) q[n - 1] = e.y; else q[n - 2] = e.x; }
  const raw = [a.x, a.y]; let flat = ha; for (let i = 0; i <= n; i += 2) { const x = i < n ? q[i] : e.x, y = i < n ? q[i + 1] : e.y, px = raw[raw.length - 2], py = raw[raw.length - 1]; if (x !== px && y !== py) { raw.push(...(flat ? [x, py] : [px, y])); } raw.push(x, y); const m = raw.length; flat = raw[m - 1] !== raw[m - 3]; } return slim(raw);
}
const unit = (x, y) => { const d = Math.hypot(x, y) || 1; return [x / d, y / d]; };
function elbow(a, e) {
  const along = Math.abs(e.x - a.x) >= Math.abs(e.y - a.y), g = 22;
  const axis = (p) => (Math.abs(p.dx) >= Math.abs(p.dy) ? [Math.sign(p.dx), 0] : [0, Math.sign(p.dy)]), da = a.dx || a.dy ? axis(a) : along ? [Math.sign(e.x - a.x) || 1, 0] : [0, Math.sign(e.y - a.y) || 1], de = e.dx || e.dy ? axis(e) : along ? [Math.sign(a.x - e.x) || 1, 0] : [0, Math.sign(a.y - e.y) || 1];
  const p = [a.x + da[0] * g, a.y + da[1] * g], q = [e.x + de[0] * g, e.y + de[1] * g], ha = da[0] !== 0, he = de[0] !== 0; let m;
  if (ha && he) m = (q[0] - p[0]) * da[0] >= 0 && (p[0] - q[0]) * de[0] >= 0 ? [(p[0] + q[0]) / 2, p[1], (p[0] + q[0]) / 2, q[1]] : da[0] === de[0] ? (() => { const x = da[0] > 0 ? Math.max(p[0], q[0]) : Math.min(p[0], q[0]); return [x, p[1], x, q[1]]; })() : [p[0], (p[1] + q[1]) / 2, q[0], (p[1] + q[1]) / 2];
  else if (!ha && !he) m = (q[1] - p[1]) * da[1] >= 0 && (p[1] - q[1]) * de[1] >= 0 ? [p[0], (p[1] + q[1]) / 2, q[0], (p[1] + q[1]) / 2] : da[1] === de[1] ? (() => { const y = da[1] > 0 ? Math.max(p[1], q[1]) : Math.min(p[1], q[1]); return [p[0], y, q[0], y]; })() : [(p[0] + q[0]) / 2, p[1], (p[0] + q[0]) / 2, q[1]];
  else m = ha ? ((q[0] - p[0]) * da[0] >= 0 && (p[1] - q[1]) * de[1] >= 0 ? [q[0], p[1]] : [p[0], q[1]]) : (q[1] - p[1]) * da[1] >= 0 && (p[0] - q[0]) * de[0] >= 0 ? [p[0], q[1]] : [q[0], p[1]];
  const out = slim([a.x, a.y, ...p, ...m, ...q, e.x, e.y]); return out.length >= 4 ? out : [a.x, a.y, e.x, e.y];
}
export const lengthOf = (pts) => { let n = 0; for (let i = 2; i < pts.length; i += 2) n += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]); return n; };
export function along(pts, t) { // t: 0 at the beginning, 1 at the end -> [x, y, angle there]
  let at = lengthOf(pts) * Math.max(0, Math.min(1, t)); for (let i = 2; i < pts.length; i += 2) { const dx = pts[i] - pts[i - 2], dy = pts[i + 1] - pts[i - 1], d = Math.hypot(dx, dy); if (at <= d || i === pts.length - 2) { const k = d ? Math.min(1, at / d) : 0; return [pts[i - 2] + dx * k, pts[i - 1] + dy * k, Math.atan2(dy, dx)]; } at -= d; } return [pts[0], pts[1], 0];
}
export function nearest(pts, x, y) { // the share of the way at which the line comes closest to a place
  let best = Infinity, at = 0, run = 0; for (let i = 2; i < pts.length; i += 2) { const ax = pts[i - 2], ay = pts[i - 1], dx = pts[i] - ax, dy = pts[i + 1] - ay, d = dx * dx + dy * dy, t = d ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / d)) : 0, far = Math.hypot(x - ax - t * dx, y - ay - t * dy); if (far < best) { best = far; at = run + t * Math.sqrt(d); } run += Math.sqrt(d); } return run ? at / run : 0;
}
export const halfway = (pts) => along(pts, 0.5).slice(0, 2);
// Where a line crosses others: for each of its pieces the places on it, 0 to 1
export function crossings(p, others) {
  const out = []; for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1], l = []; for (const q of others) for (let j = 2; j < q.length; j += 2) { const cx = q[j - 2], cy = q[j - 1], dx = q[j], dy = q[j + 1], n = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx); if (Math.abs(n) < 1e-9) continue; const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / n, u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / n; if (t > 0 && t < 1 && u > 0.001 && u < 0.999) l.push(t); } out.push(l.sort((m, n) => m - n));
  } return out;
}

export function bounds(o, get) {
  if (isBox(o)) return around(o); if (o.t === 'cmt') return { x: o.x, y: o.y, w: 0, h: 0 }; if (o.t !== 'line') return { x: 0, y: 0, w: 0, h: 0 };
  const { pts } = linePath(o, get); let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity; for (let i = 0; i < pts.length; i += 2) { x = Math.min(x, pts[i]); r = Math.max(r, pts[i]); y = Math.min(y, pts[i + 1]); b = Math.max(b, pts[i + 1]); } return { x, y, w: r - x, h: b - y };
}
export const toSegment = (px, py, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, d = dx * dx + dy * dy, t = d ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / d)) : 0; return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
const toLine = (x, y, p, sx = 1, sy = 1, ox = 0, oy = 0) => { let m = Infinity; for (let i = 2; i < p.length; i += 2) m = Math.min(m, toSegment(x, y, ox + p[i - 2] * sx, oy + p[i - 1] * sy, ox + p[i] * sx, oy + p[i + 1] * sy)); return m; };

// Is the place x, y on this object? near: how far off still counts. A frame is only its edge and its title, so that one can work inside it.
export function hit(o, x, y, near, get, title = 24) {
  if (o.t === 'line') { const b = linePath(o, get).pts; return toLine(x, y, b) <= near + o.sw / 2 + edgeOf(o); }
  if (!isBox(o)) return false; if (o.rot) [x, y] = local(o, x, y);
  if (o.t === 'frame') { const out = x >= o.x - near && x <= o.x + o.w + near && y >= o.y - near && y <= o.y + o.h + near, inn = x > o.x + near && x < o.x + o.w - near && y > o.y + near && y < o.y + o.h - near; return (out && !inn) || (x >= o.x && x <= o.x + Math.min(o.w, Math.max(60, title * 0.6 * o.tx.length + title)) && y >= o.y - title * 1.3 && y <= o.y); }
  if (o.t === 'pen') { const m = near + o.sw + edgeOf(o); if (x < o.x - m || y < o.y - m || x > o.x + o.w + m || y > o.y + o.h + m) return false; return toLine(x, y, o.p, o.w / o.pw, o.h / o.ph, o.x, o.y) <= near + o.sw / 2 + edgeOf(o); }
  if (x < o.x || y < o.y || x > o.x + o.w || y > o.y + o.h) return false;
  if (o.t === 'shape') { const u = Math.abs((x - o.x) / o.w - 0.5) * 2, v = Math.abs((y - o.y) / o.h - 0.5) * 2; if (ROUND.has(o.k)) return u * u + v * v <= 1.05; if (GATE.has(o.k)) return u + v <= 1.05; if (o.k === 'triangle') return u <= (y - o.y) / o.h + 0.05; }
  return true;
}
export const ROUND = new Set(['ellipse', 'bpstart', 'bpmid', 'bpend', 'bptime', 'bpmail']), GATE = new Set(['diamond', 'bpgate', 'bpone', 'bpall', 'bpany']);
// The corner points of a shape, 0 to 1; null: drawn in another way (rect, round, ellipse, cylinder, bubble)
export function corners(k) {
  switch (k) {
    case 'diamond': case 'bpgate': return [0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5]; case 'triangle': return [0.5, 0, 1, 1, 0, 1]; case 'hexagon': return [0.22, 0, 0.78, 0, 1, 0.5, 0.78, 1, 0.22, 1, 0, 0.5];
    case 'parallelogram': return [0.2, 0, 1, 0, 0.8, 1, 0, 1]; case 'arrow': return [0, 0.25, 0.6, 0.25, 0.6, 0, 1, 0.5, 0.6, 1, 0.6, 0.75, 0, 0.75];
    case 'arrowleft': return [1, 0.25, 0.4, 0.25, 0.4, 0, 0, 0.5, 0.4, 1, 0.4, 0.75, 1, 0.75]; case 'arrowboth': return [0, 0.5, 0.28, 0, 0.28, 0.25, 0.72, 0.25, 0.72, 0, 1, 0.5, 0.72, 1, 0.72, 0.75, 0.28, 0.75, 0.28, 1];
    case 'trapezoid': return [0.2, 0, 0.8, 0, 1, 1, 0, 1]; case 'manual': return [0, 0, 1, 0, 0.8, 1, 0.2, 1]; case 'pentagon': return [0.5, 0, 1, 0.38, 0.81, 1, 0.19, 1, 0, 0.38]; case 'octagon': return [0.29, 0, 0.71, 0, 1, 0.29, 1, 0.71, 0.71, 1, 0.29, 1, 0, 0.71, 0, 0.29];
    case 'cross': return [0.33, 0, 0.67, 0, 0.67, 0.33, 1, 0.33, 1, 0.67, 0.67, 0.67, 0.67, 1, 0.33, 1, 0.33, 0.67, 0, 0.67, 0, 0.33, 0.33, 0.33]; case 'offpage': return [0, 0, 1, 0, 1, 0.68, 0.5, 1, 0, 0.68];
    case 'star': { const p = []; for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.21 : 0.5, a = (i * Math.PI) / 5 - Math.PI / 2; p.push(0.5 + r * Math.cos(a), 0.52 + r * Math.sin(a) * 1.04); } return p; } default: return null;
  }
}
// Where text has room inside a shape: [left, top, width, height], 0 to 1
const ROOM = [0.146, 0.146, 0.708, 0.708], UNDER = [0.18, 0.48, 0.64, 0.3]; // UNDER: below the sign, which moves up when there are words
export function textRoom(k) { return { ellipse: [0.146, 0.146, 0.708, 0.708], diamond: [0.25, 0.25, 0.5, 0.5], triangle: [0.25, 0.48, 0.5, 0.5], hexagon: [0.13, 0.04, 0.74, 0.92], parallelogram: [0.14, 0.2, 0.72, 0.6], cylinder: [0, 0.2, 1, 0.76], star: [0.3, 0.34, 0.4, 0.36], bubble: [0, 0, 1, 0.8], arrow: [0.02, 0.27, 0.8, 0.46], arrowleft: [0.18, 0.27, 0.8, 0.46], arrowboth: [0.16, 0.27, 0.68, 0.46], trapezoid: [0.16, 0.04, 0.68, 0.94], manual: [0.16, 0.02, 0.68, 0.94], pentagon: [0.16, 0.3, 0.68, 0.62], octagon: [0.1, 0.1, 0.8, 0.8], cross: [0.04, 0.34, 0.92, 0.32], cloud: [0.14, 0.26, 0.72, 0.58], braceleft: [0.36, 0.02, 0.64, 0.96], braceright: [0, 0.02, 0.64, 0.96], process: [0.11, 0, 0.78, 1], document: [0, 0, 1, 0.82], documents: [0.12, 0.2, 0.7, 0.6], delay: [0, 0, 0.84, 1], display: [0.12, 0, 0.74, 1], offpage: [0, 0, 1, 0.7], bpstart: ROOM, bpmid: ROOM, bpend: ROOM, bptime: UNDER, bpmail: UNDER, bpgate: [0.25, 0.25, 0.5, 0.5], bpone: UNDER, bpall: UNDER, bpany: UNDER, bpsub: [0, 0, 1, 0.78], bpdata: [0.02, 0.26, 0.96, 0.72], bpnote: [0.06, 0, 0.94, 1] }[k] || [0, 0, 1, 1]; }

// The widest strip of a pointed shape, for a line or two: taken when letters can be bigger there
const STRIP = { ellipse: [0.06, 0.33, 0.88, 0.34], diamond: [0.15, 0.35, 0.7, 0.3], parallelogram: [0.11, 0.3, 0.78, 0.4], pentagon: [0.07, 0.36, 0.86, 0.32], triangle: [0.18, 0.64, 0.64, 0.34], star: [0.2, 0.37, 0.6, 0.24], trapezoid: [0.12, 0.3, 0.76, 0.4], manual: [0.12, 0.3, 0.76, 0.4] };
export const textStrip = (k) => STRIP[k] || null;

// Pulls a moving box to the edges and middles of others, and to equal gaps. -> {dx, dy, lines: [[x1, y1, x2, y2]], gaps: the same}
export function snap(box, others, near) {
  const best = { x: [near, 0, null], y: [near, 0, null] }, m = { x: [box.x, box.x + box.w / 2, box.x + box.w], y: [box.y, box.y + box.h / 2, box.y + box.h] };
  for (const o of others) { const t = { x: [o.x, o.x + o.w / 2, o.x + o.w], y: [o.y, o.y + o.h / 2, o.y + o.h] }; for (const k of ['x', 'y']) for (const a of m[k]) for (const b of t[k]) { const d = Math.abs(b - a); if (d < best[k][0]) best[k] = [d, b - a, [b, o]]; } }
  const even = { x: null, y: null };
  if (box.w && box.h) for (const [k, s, k2, s2] of [['x', 'w', 'y', 'h'], ['y', 'h', 'x', 'w']]) { // neighbours in the same row or column
    const row = others.filter((o) => o[k2] < box[k2] + box[s2] && o[k2] + o[s2] > box[k2] && o[s] < 4 * box[s] + 400).sort((p, q) => p[k] - q[k]);
    const at = (v, pairs) => { const d = Math.abs(v - box[k]); if (d < best[k][0]) { best[k] = [d, v - box[k], null]; even[k] = pairs; } };
    for (let i = 1; i < row.length; i++) { const p = row[i - 1], q = row[i], pe = p[k] + p[s], qe = q[k] + q[s], gap = q[k] - pe; if (gap <= 0) continue; at(qe + gap, [[pe, q[k]], [qe, qe + gap]]); at(p[k] - gap - box[s], [[p[k] - gap, p[k]], [pe, q[k]]]); if (gap > box[s]) { const g = (gap - box[s]) / 2; at(pe + g, [[pe, pe + g], [q[k] - g, q[k]]]); } }
  }
  const dx = best.x[1], dy = best.y[1], lines = [], gaps = [], q = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  if (best.x[2]) { const [v, o] = best.x[2]; lines.push([v, Math.min(q.y, o.y), v, Math.max(q.y + q.h, o.y + o.h)]); } if (best.y[2]) { const [v, o] = best.y[2]; lines.push([Math.min(q.x, o.x), v, Math.max(q.x + q.w, o.x + o.w), v]); }
  if (even.x && !best.x[2]) for (const [a, b] of even.x) gaps.push([a, q.y + q.h / 2, b, q.y + q.h / 2]); if (even.y && !best.y[2]) for (const [a, b] of even.y) gaps.push([q.x + q.w / 2, a, q.x + q.w / 2, b]);
  return { dx, dy, lines, gaps };
}
// A drawn stroke with fewer points that looks the same (Douglas and Peucker, without recursion)
export function thin(p, off) {
  const n = p.length / 2; if (n < 3) return p; const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1; const todo = [[0, n - 1]];
  while (todo.length) { const [a, b] = todo.pop(); let far = off, at = -1; for (let i = a + 1; i < b; i++) { const d = toSegment(p[i * 2], p[i * 2 + 1], p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1]); if (d > far) { far = d; at = i; } } if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); } }
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]); return out;
}
