// Strokes: the host takes 1 to 100 wide and nothing else; what version 1.0.0 saved thinner or thicker stays as it is. Their outlines are checked as well.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host, Raw, live, person, until } from './help.mjs';
import { LIMITS, cleanObject, newId } from '../app/page/shared/schema.js';
import { edgeOf, hit } from '../app/page/js/geo.js';
import { penOf } from '../app/page/js/thing-ink.js';
import { pdfOf } from '../app/page/js/thing-pdf.js';

const pen = (sw, o = {}) => ({ id: newId(), t: 'pen', x: 0, y: 0, w: 100, h: 100, pw: 100, ph: 100, p: [0, 0, 100, 100], c: 'red', sw, hl: 0, ...o });

test('the host takes strokes from 1 to 100 wide; everything else is refused', async () => {
  const h = await new Host().start(), b = await h.board(), a = person(h, b, 'edit'), r = new Raw(h); await live(a); await r.in(b); const room = await h.room(b.id), good = [1, 1.5, 37.25, LIMITS.stroke].map((v) => pen(v)); assert.equal(LIMITS.stroke, 100);
  a.edit(good.map((o) => ['+', o])); await until(() => !a.unsaved); assert.deepEqual(good.map((o) => room.objs.get(o.id).sw), [1, 1.5, 37.25, 100]);
  for (const sw of [0, 0.4, -5, 201, 1e9, '12', null, [5], { a: 1 }]) { const o = pen(3); o.sw = sw; await r.tx([['+', o]]); assert.ok(!room.objs.has(o.id), `new: ${JSON.stringify(sw)}`); await r.tx([['=', good[0].id, { sw }]]); assert.equal(room.objs.get(good[0].id).sw, 1, `changed: ${JSON.stringify(sw)}`); }
  for (const [sw, is] of [[0.5, 1], [150, 100]]) { await r.tx([['=', good[1].id, { sw }]]); assert.equal(room.objs.get(good[1].id).sw, is, 'a size of version 1.0.0 becomes the nearest one'); }
  a.stop(); await h.stop();
});

test('a board of version 1.0.0 with thinner and thicker strokes opens and keeps them, also when it is moved about and as a file', async () => {
  const h = await new Host().start(), b = await h.board(), a = person(h, b, 'edit'); await live(a); const thin = pen(3), thick = pen(3); a.edit([['+', thin], ['+', thick]]); await until(() => !a.unsaved);
  const room = await h.room(b.id); room.objs.set(thin.id, { ...room.objs.get(thin.id), sw: 0.5 }); room.objs.set(thick.id, { ...room.objs.get(thick.id), sw: 150 }); a.edit([['=', thick.id, { x: 5 }]]); await until(() => !a.unsaved); assert.equal(room.objs.get(thick.id).x, 5); a.stop();
  await room.save?.(); await h.stop(); await h.start(); const k = person(h, b, 'edit'); await live(k); assert.equal(k.view.get(thin.id).sw, 0.5); assert.equal(k.view.get(thick.id).sw, 150);
  k.edit([['=', thin.id, { y: 7 }], ['=', thick.id, { c: 'blue' }]]); await until(() => !k.unsaved); const now = await h.room(b.id); assert.equal(now.objs.get(thin.id).sw, 0.5); assert.equal(now.objs.get(thick.id).sw, 150); assert.equal(now.objs.get(thick.id).c, 'blue');
  assert.equal(cleanObject(pen(150), true).sw, 150); assert.equal(cleanObject(pen(150)).sw, 100); assert.equal(cleanObject(pen(201), true), null); k.stop(); await h.stop();
});

test('outlines: the host takes a colour and 1 to 100, for pens, lines and shapes', async () => {
  const h = await new Host().start(), b = await h.board(), r = new Raw(h); await r.in(b); const room = await h.room(b.id), o = pen(6, { oc: 'blue', ow: 4 }); await r.tx([['+', o]]); assert.equal(room.objs.get(o.id).oc, 'blue'); assert.equal(room.objs.get(o.id).ow, 4);
  for (const f of [{ oc: 'url(#x)' }, { oc: 'softred"' }, { oc: 5 }, { ow: 0.5 }, { ow: 101 }, { ow: -1 }, { ow: '3' }]) { await r.tx([['=', o.id, f]]); const v = room.objs.get(o.id); assert.deepEqual([v.oc, v.ow], ['blue', 4], JSON.stringify(f)); const n = pen(6, { oc: 'blue', ow: 4, ...f }); await r.tx([['+', n]]); assert.ok(!room.objs.has(n.id), 'new ' + JSON.stringify(f)); }
  await r.tx([['=', o.id, { oc: '#12ab9f', ow: 100 }]]); assert.equal(edgeOf(room.objs.get(o.id)), 100); await r.tx([['=', o.id, { oc: '', ow: 0 }]]); assert.equal(edgeOf(room.objs.get(o.id)), 0); assert.ok(!room.objs.get(o.id).oc);
  const note = { id: newId(), t: 'note', x: 0, y: 0, w: 200, h: 200, c: 'yellow', tx: '', oc: 'red', ow: 3 }; assert.ok(!('oc' in (cleanObject(note) || {})), 'nothing else has one'); await h.stop();
});

test('an outline is part of the stroke: it can be hit, and parts of a stroke keep it', () => {
  const o = pen(4, { oc: 'red', ow: 20, p: [0, 50, 100, 50], h: 100 }); assert.ok(hit(o, 50, 70, 0)); assert.ok(!hit({ ...o, oc: '' }, 50, 70, 0)); assert.equal(edgeOf({ oc: 'red' }), 2); assert.equal(edgeOf({ ow: 9 }), 0);
  const part = penOf([0, 0, 50, 50], o); assert.equal(part.oc, 'red'); assert.equal(part.ow, 20); assert.ok(!('oc' in penOf([0, 0, 50, 50], pen(3))));
});

test('a PDF: a see-through stroke is cut out of its outline with a mask, a full one is just painted over it', async () => {
  const line = (hue, a, lw) => ({ k: 'path', d: [['M', 10, 50], ['L', 190, 50]], line: hue, a, lw, cap: 'round', join: 'round', dash: [] }), draw = (a) => [{ k: 'group', a: 1, under: [line([17, 34, 51, 1], 1, 30)], over: [line([255, 204, 0, 1], a, 18)] }], full = draw(1), clear = draw(0.4);
  const pdf = async (ops) => Buffer.from(await pdfOf([{ pw: 200, ph: 100, ops }], 'x')).toString('latin1'); assert.ok(!(await pdf(full)).includes('/SMask <<')); const p = await pdf(clear); assert.ok(p.includes('/S /Luminosity') && p.includes('/Subtype /Form')); const n = Number(/\/Size (\d+)/.exec(p)[1]); for (let i = 1; i < n; i++) assert.ok(p.includes(`\n${i} 0 obj`) || p.startsWith(`${i} 0 obj`), 'object ' + i);
});
