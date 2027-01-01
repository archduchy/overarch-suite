// The parts of the board page that only calculate: shapes, lines, snapping, thinning, the tables of kinds.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../app/page/js/geo.js';
import { inkOf, inked, look, textColor } from '../app/page/js/thing-look.js';
import { KINDS, fieldOf } from '../app/page/js/kinds.js';
import { SHAPES, TYPES, cleanObject } from '../app/page/shared/schema.js';

const box = (id, x, y, more = {}) => ({ id, t: 'shape', k: 'rect', x, y, w: 100, h: 100, ...more }), at = (o, x = 0, y = 0) => ({ o, x, y, u: -1, v: -1 });
test('every shape has room for text inside it, and its middle can be pressed', () => {
  for (const k of SHAPES) {
    const c = G.corners(k); if (c) { assert.equal(c.length % 2, 0, k); assert.ok(c.length >= 6 && c.every((n) => n >= 0 && n <= 1), k); }
    const r = G.textRoom(k); if (r) { assert.equal(r.length, 4, k); assert.ok(r.every((n) => n >= 0) && r[2] > 0.3 && r[3] > 0.2 && r[0] + r[2] <= 1.001 && r[1] + r[3] <= 1.001, `${k} ${r}`); }
    assert.ok(G.hit(box('a', 0, 0, { k, fl: 'blue' }), 50, 50, 4, () => null), k); assert.ok(!G.hit(box('a', 0, 0, { k, fl: 'blue' }), 150, 50, 4, () => null), k);
  }
});
test('a line holds on to the sides that face each other, and follows', () => {
  const m = new Map([['a', box('a', 0, 0)], ['b', box('b', 300, 0)]]), get = (i) => m.get(i), l = { t: 'line', k: 's', a: at('a'), e: at('b'), ha: 0, he: 1, sw: 2 }; let [a, e] = G.lineEnds(l, get);
  assert.deepEqual([a.x, a.y, e.x, e.y], [100, 50, 300, 50]); m.set('b', box('b', 0, 400)); [a, e] = G.lineEnds(l, get); assert.deepEqual([a.x, a.y, e.x, e.y], [50, 100, 50, 400]);
  for (const k of ['s', 'e', 'c']) { const p = G.linePath({ ...l, k }, get), b = G.bounds({ ...l, k }, get); assert.ok(p, k); assert.ok([b.x, b.y, b.w, b.h].every(Number.isFinite), k); }
  m.delete('b'); assert.ok(G.lineEnds({ ...l, e: at('b', 700, 20) }, get).every((p) => Number.isFinite(p.x)));
});
test('a pen line gets fewer points and keeps its ends', () => {
  const p = []; for (let i = 0; i <= 200; i++) p.push(i, Math.sin(i / 20) * 40); const q = G.thin(p, 0.5); assert.ok(q.length < p.length / 3, `${q.length}`); assert.deepEqual(q.slice(0, 2), p.slice(0, 2)); assert.deepEqual(q.slice(-2), p.slice(-2));
});
test('the table of kinds only names real kinds and fields', () => {
  for (const t in KINDS) { assert.ok(Object.hasOwn(TYPES, t), t); assert.ok(KINDS[t].name); for (const s of KINDS[t].style) assert.ok(fieldOf(s), s); }
});
test('turned things: the press, the box round them and the resize fit what is seen', () => {
  const o = box('a', 0, 0, { w: 200, h: 40, rot: 90, fl: 'blue' }), b = G.bounds(o); assert.deepEqual([b.x, b.y, b.w, b.h].map(Math.round), [80, -80, 40, 200]); assert.ok(G.hit(o, 100, 100, 2, () => null)); assert.ok(!G.hit(o, 20, 20, 2, () => null));
  const p = G.settle(o, { w: 300 }), a = G.world(o, o.x, o.y), c = G.world({ ...o, ...p }, p.x, p.y ?? o.y); assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1]) < 0.1, 'the corner that was not dragged stays'); // x and y move so that it does
});
test('automatic colours on a filled frame: the ink that can be read there, and the theme keeps its own', () => {
  const was = { ...look }; try {
    const F = (fl) => (id) => (id === 'f' ? { id: 'f', t: 'frame', fl } : null), T = { t: 'text', f: 'f', tx: 'a' };
    for (const [light, ink, white, black] of [[0, '#f1f1f5', '#1d1d1f', '#f1f1f5'], [1, '#1d1d1f', '#1d1d1f', '#f1f1f5']]) { Object.assign(look, { light, ink }); assert.equal(inkOf(T, F('#ffffff')), white); assert.equal(inkOf(T, F('#101014')), black); for (const q of [F('none'), F(undefined), () => null]) assert.equal(inkOf(T, q), ink); assert.equal(inkOf({ ...T, t: 'card' }, F(light ? '#101014' : '#ffffff')), ink, 'a card has paper of its own'); let seen; inked(T, F(light ? '#101014' : '#ffffff'), () => { seen = textColor(T); }); assert.equal(seen, light ? '#f1f1f5' : '#1d1d1f'); assert.equal(look.ink, ink); assert.throws(() => inked(T, F('#ffffff'), () => { throw new Error('x'); })); assert.equal(look.ink, ink); }
  } finally { Object.assign(look, was); }
});
test('a rubber takes only the part it touched', async () => {
  const { rub } = await import('../app/page/js/thing-ink.js'), line = Array.from({ length: 202 }, (_, i) => (i % 2 ? 0 : i / 2)); assert.equal(rub(line, [50, 40], 5), null); const l = rub(line, [50, -10, 50, 10], 5); assert.equal(l.length, 2); assert.ok(l[0].at(-2) <= 45.5 && l[1][0] >= 54.5); assert.deepEqual(rub([0, 0, 1, 0], [0, 0], 9), []);
});
test('sketches: a circle, a box, a diamond, a triangle, a line and an arrow are known, a scribble is not', async () => {
  const { guess } = await import('../app/page/js/thing-ink.js'), way = (c, n = 12) => { const p = []; for (let i = 1; i < c.length; i++) for (let j = 0; j < n; j++) p.push(c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * j) / n + Math.sin(j * 3 + i) * 1.5, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * j) / n + Math.cos(j * 2 + i) * 1.5); p.push(...c.at(-1)); return p; };
  const ring = []; for (let i = 0; i <= 40; i++) ring.push(100 + 80 * Math.cos(i / 6.4) + (i % 3), 100 + 60 * Math.sin(i / 6.4)); assert.equal(guess(ring)?.k, 'ellipse');
  assert.equal(guess(way([[0, 0], [160, 3], [158, 100], [2, 98], [0, 2]]))?.k, 'rect'); assert.equal(guess(way([[80, 0], [160, 60], [80, 120], [0, 60], [79, 2]]))?.k, 'diamond'); assert.equal(guess(way([[80, 0], [160, 120], [0, 120], [79, 2]]))?.k, 'triangle');
  assert.equal(guess(way([[0, 0], [200, 60]]))?.t, 'line'); const a = guess(way([[0, 0], [200, 0], [175, -18], [200, 0], [175, 18]])); assert.equal(a?.arrow, 1); assert.equal(guess(way([[0, 0], [100, 60], [10, 80], [90, 10], [30, 100], [60, 0]])), null);
});
test('a PDF has its pages, places and lengths right', async () => {
  const { pageSize, pdfOf } = await import('../app/page/js/thing-pdf.js'), jpg = new Uint8Array([255, 216, 255, 217]), b = Buffer.from(await pdfOf([{ jpg, w: 10, h: 5, pw: 100, ph: 50 }, { jpg, w: 7, h: 9, pw: 70, ph: 90 }], 'Plän 🙂')), s = b.toString('latin1'); assert.ok(s.startsWith('%PDF-1.4')); assert.match(s, /\/Count 2/); const at = +/startxref\n(\d+)/.exec(s)[1]; assert.equal(s.slice(at, at + 4), 'xref');
  const rows = s.slice(at).split('\n').slice(3, 12); rows.forEach((r, i) => { if (/ n /.test(r)) assert.equal(s.slice(+r.slice(0, 10)).startsWith(`${i + 1} 0 obj`), true, r); }); assert.equal(pageSize(400, 200)[0], 300); assert.ok(pageSize(40000, 20000)[0] <= 1051);
});
test('the emoji list is whole: names, no doubles, short enough for the board', async () => {
  const { EMOJI } = await import('../app/page/js/thing-emoji-list.js'), l = EMOJI.flatMap(([, s]) => s.split('|').map((x) => x.split(' '))); assert.ok(l.length > 1000); assert.equal(new Set(l.map((x) => x[0])).size, l.length); assert.ok(l.every((x) => x[0].length <= 16 && x.length > 1 && x[1])); for (const w of ['rocket', 'tada', 'heart', 'thumbs']) assert.ok(l.some((x) => x.includes(w)), w);
});
