/* Where the parts of a mind map lie. No page in here. A node is {id, p, no, sd, w, h, x, y, cd, fr}: p the node above, no its place among its
   brothers and sisters, sd -1 left, 1 right, 0 by itself, cd folded in, fr put there by hand (it and what hangs on it keep their place to its parent). */
import { LIMITS } from '../shared/schema.js';
export const GAP = { x: 60, y: 16 };
const byPlace = (a, b) => a.no - b.no || (a.id < b.id ? -1 : 1);

// -> {all, kids: Map id -> nodes in order, tops}. A missing parent makes a top of its own; in a ring the smallest id is its top; a chain
// longer than allowed is cut into maps of their own (a guest's own program could send one that no page can lay out).
export function family(nodes) {
  const all = new Map(nodes.map((n) => [n.id, n])), kids = new Map(nodes.map((n) => [n.id, []])), tops = [], deep = new Map(); // deep: how far below its top
  for (const n of nodes) {
    let way = [], on = new Set(), k = n; while (k && !deep.has(k.id) && !on.has(k.id)) { way.push(k); on.add(k.id); k = all.get(k.p); }
    if (k && on.has(k.id)) { const i = way.indexOf(k), ring = way.slice(i); let low = 0; ring.forEach((q, j) => { if (q.id < ring[low].id) low = j; }); deep.set(ring[low].id, 0); way = [...way.slice(0, i), ...ring.slice(low + 1), ...ring.slice(0, low)]; }
    // from the top down
    for (let i = way.length - 1; i >= 0; i--) { const q = way[i]; if (deep.has(q.id)) continue; const d = deep.get(q.p); deep.set(q.id, d === undefined || d + 1 >= LIMITS.mindDepth ? 0 : d + 1); }
  }
  for (const n of [...nodes].sort(byPlace)) if (deep.get(n.id)) kids.get(n.p).push(n); else tops.push(n);
  return { all, kids, tops };
}
export const below = (nodes, id) => { const { kids } = family(nodes), out = [], go = (i) => { for (const k of kids.get(i) || []) { out.push(k); go(k.id); } }; go(id); return out; };
export const hidden = (nodes) => { const { kids, tops } = family(nodes), out = new Set(), go = (n, h) => { if (h) out.add(n.id); for (const k of kids.get(n.id)) go(k, h || !!n.cd); }; for (const t of tops) go(t, false); return out; };

export function sides(top, kids) { // the first half to the right, the rest to the left, unless somebody chose
  const free = kids.filter((k) => !k.sd), right = kids.filter((k) => k.sd === 1).length, left = kids.filter((k) => k.sd === -1).length, out = new Map(); let r = right, l = left;
  const wantR = Math.ceil(kids.length / 2); for (const k of free) { if (r < Math.max(wantR, 1) || r <= l) { r++; out.set(k.id, 1); } else { l++; out.set(k.id, -1); } } for (const k of kids) if (k.sd) out.set(k.id, k.sd); return out;
}
// -> Map id -> {x, y, side}: the top left corner of every node. The tops stay where they are.
export function arrange(nodes, { gap = GAP, oneSide = 0 } = {}) {
  const { kids, tops } = family(nodes), at = new Map(), tall = new Map(), own = (n) => (n.cd ? [] : kids.get(n.id)).filter((k) => !k.fr);
  const height = (n) => { if (tall.has(n.id)) return tall.get(n.id); const l = own(n), h = Math.max(n.h, l.reduce((s, k) => s + height(k), 0) + Math.max(0, l.length - 1) * gap.y); tall.set(n.id, h); return h; };
  const put = (n, x, y, side) => { at.set(n.id, { x, y, side }); const l = own(n); column(n, l, x, y, side); rest(n, x, y, side); };
  const column = (n, l, x, y, side) => { let top = y + n.h / 2 - (l.reduce((s, k) => s + height(k), 0) + Math.max(0, l.length - 1) * gap.y) / 2; for (const k of l) { const h = height(k); put(k, side > 0 ? x + n.w + gap.x : x - gap.x - k.w, top + h / 2 - k.h / 2, side); top += h + gap.y; } };
  const rest = (n, x, y, side) => { for (const k of kids.get(n.id)) if (k.fr || n.cd) { const kx = x + (k.x - n.x), ky = y + (k.y - n.y); put(k, kx, ky, k.fr ? (kx + k.w / 2 >= x + n.w / 2 ? 1 : -1) : side); } };
  for (const t of tops) {
    at.set(t.id, { x: t.x, y: t.y, side: 0 }); const l = own(t), s = oneSide ? new Map(l.map((k) => [k.id, oneSide])) : sides(t, l);
    column(t, l.filter((k) => s.get(k.id) > 0), t.x, t.y, 1); column(t, l.filter((k) => s.get(k.id) < 0), t.x, t.y, -1); rest(t, t.x, t.y, 1);
  } return at;
}
export function between(kids, i) { const a = kids[i - 1]?.no, b = kids[i]?.no; return a === undefined ? (b === undefined ? 0 : b - 1) : b === undefined ? a + 1 : (a + b) / 2; } // a place before the i-th
// Where a node that is being dragged would hang: {p, i, side} or null. (x, y) is its middle.
export function target(nodes, id, x, y, reach = 160) {
  const no = new Set([id, ...below(nodes, id).map((n) => n.id), ...hidden(nodes)]), { kids } = family(nodes); let best = null, far = reach;
  for (const n of nodes) { if (no.has(n.id) || n.cd) continue; const dx = Math.max(n.x - x, 0, x - n.x - n.w), dy = Math.max(n.y - y, 0, y - n.y - n.h), d = Math.hypot(dx, dy * 1.5); if (d < far) { far = d; best = n; } }
  if (!best) return null; const side = x >= best.x + best.w / 2 ? 1 : -1, top = !best.p, l = kids.get(best.id).filter((k) => k.id !== id && (!top || (k.x + k.w / 2 >= best.x + best.w / 2 ? 1 : -1) === side)); let i = 0; while (i < l.length && l[i].y + l[i].h / 2 < y) i++; return { p: best.id, i, side: top ? side : 0, no: between(l, i) };
}
// The curve from a node to the one above it: [x1, y1, cx1, cy1, cx2, cy2, x2, y2]
export function branch(p, n) { const right = n.x + n.w / 2 >= p.x + p.w / 2, x1 = right ? p.x + p.w : p.x, x2 = right ? n.x : n.x + n.w, y1 = p.y + p.h / 2, y2 = n.y + n.h / 2, m = (x1 + x2) / 2; return [x1, y1, m, y1, m, y2, x2, y2]; }
