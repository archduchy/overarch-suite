/* Outlines of strokes: a second colour along both edges, like the white edge of a sticker (fields oc: colour, ow: width; see schema.js).
   The stroke is painted wider in the second colour, then on top of it as it is. A stroke that lets something through must not show the
   wide one below itself, so the middle is cut out first: here on a spare canvas, in thing-vector.js and thing-pdf.js with a mask. */
import { edgeOf } from './geo.js';
import { color, look } from './thing-look.js';

let spare = null;
// k: the stroke's colour; ink: how much it covers (1: all); box: [left, top, right, bottom] of everything painted, or null
// paint(canvas, more): paints the stroke `more` wider on each side, with the strokeStyle and fillStyle it finds
export function outlined(c, o, k, ink, box, paint) {
  const e = edgeOf(o), A = c.globalAlpha, set = (x, v, a) => { x.strokeStyle = x.fillStyle = v; x.globalAlpha = a; }, edge = e ? color(o.oc) || look.ink : '';
  if (!e) { set(c, k, A * ink); paint(c, 0); } else if (c.vector) c.group(A, () => { set(c, edge, 1); paint(c, e); }, () => { set(c, k, ink); paint(c, 0); });
  else if (A * ink > 0.999) { set(c, edge, 1); paint(c, e); set(c, k, 1); paint(c, 0); } else {
    const t = c.getTransform(); let l = 0, u = 0, r = c.canvas.width, b = c.canvas.height;
    if (box) { const q = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f]), X = q.map((v) => v[0]), Y = q.map((v) => v[1]); l = Math.max(l, Math.floor(Math.min(...X)) - 1); u = Math.max(u, Math.floor(Math.min(...Y)) - 1); r = Math.min(r, Math.ceil(Math.max(...X)) + 1); b = Math.min(b, Math.ceil(Math.max(...Y)) + 1); }
    const w = r - l, h = b - u; if (w < 1 || h < 1) return; spare ||= document.createElement('canvas'); if (spare.width < w) spare.width = w; if (spare.height < h) spare.height = h; const s = spare.getContext('2d');
    s.setTransform(1, 0, 0, 1, 0, 0); s.clearRect(0, 0, w, h); s.setTransform(t.a, t.b, t.c, t.d, t.e - l, t.f - u); set(s, edge, 1); paint(s, e);
    if (ink < 1) { s.globalCompositeOperation = 'destination-out'; set(s, '#000', 1); paint(s, 0); s.globalCompositeOperation = 'source-over'; } set(s, k, ink); paint(s, 0);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.setLineDash([]); c.globalAlpha = A; c.drawImage(spare, 0, 0, w, h, l, u, w, h); c.restore();
  }
  c.globalAlpha = A;
}
// A marker ends flat: its outline has to go on a little past both ends. q: the points; to(x, y): where they lie
export function flatEnds(way, q, X, Y, e) {
  const n = q.length, at = (i) => [X(q[i]), Y(q[i + 1])]; for (const [i, d] of [[0, 2], [n - 2, -2]]) { let j = i + d; while (j > 0 && j < n - 2 && q[j] === q[i] && q[j + 1] === q[i + 1]) j += d; if (j < 0 || j > n - 2) continue; const [x, y] = at(i), [a, b] = at(j), l = Math.hypot(x - a, y - b); if (l) { way.moveTo(x + ((x - a) / l) * e, y + ((y - b) / l) * e); way.lineTo(x, y); } }
}
