// A board joined at a friend's: everything brought in also has to get through the sieve of host/sift.mjs, whole and unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sift } from '../host/sift.mjs';
import { LIMITS, cleanObject } from '../app/page/shared/schema.js';
import { bigPlan, box } from './miro-samples.mjs';
import { mapPlan, settle } from '../app/page/js/miro-map.js';
import { place } from '../app/page/js/miro-place.js';

const ready = async (plan) => { const d = await mapPlan(plan), r = await settle(d, { x: 0, y: 0, z: 3 }); return { ...r, d, plan }; };
// Places into a stand-in of the page's line and gives the edits just as they went out
const sent = async (r) => { const out = [], sync = { me: { role: 'edit' }, limits: LIMITS, side: {}, view: new Map(), queue: [], undos: [], redos: [], on() {} }; const res = await place({ sync, objs: r.objs, pics: r.pics, files: r.plan.pictures, order: r.d.pictures, gesture: 'g', edit: (steps) => { out.push(steps); for (const s of steps) sync.view.set(s[1].id, s[1]); return true; }, bring: async () => ({ src: 'a'.repeat(64) }) }); assert.ok(res.done, res.why); return out; };
const fresh = () => { const s = new Sift(); s.board({ e: 'e1', r: 0, objs: [] }); return s; };
const through = async (plan) => { const r = await ready(plan), edits = await sent(r), s = fresh(); edits.forEach((ops, i) => { const m = s.message({ t: 'tx', l: [{ r: i + 1, m: 'friend', c: 'c', n: i, ops: JSON.parse(JSON.stringify(ops)) }] }); assert.equal(m.l[0].ops.length, ops.length, 'steps left out or added'); }); assert.equal(s.left, 0); assert.equal(s.objs.size, r.objs.length); for (const ops of edits) for (const [, o] of ops) { const { by, at, ...is } = s.objs.get(o.id), { by: b, at: a, ...was } = cleanObject(o, true); assert.deepEqual(is, was); } const again = fresh(); const b = again.board({ e: 'e1', r: 1, objs: JSON.parse(JSON.stringify([...s.objs.values()])) }); assert.equal(b.objs.length, r.objs.length); assert.equal(again.left, 0); return { r, edits }; };

test('a mixed board of 1,500 things gets through whole, piece by piece and as a board', async () => { const { edits } = await through(bigPlan(1500, { pictures: 4 })); assert.ok(edits.length > 3); });
test('so do frames in frames, a long table, tags, cards, emoji, and the grey boxes', async () => {
  const things = Array.from({ length: 9 }, (_, i) => ({ key: 'f' + i, kind: 'frame', parent: i ? 'f' + (i - 1) : undefined, box: box(10, 20, 900 - i * 40, 900 - i * 40) })); things.push({ key: 'n', kind: 'note', parent: 'f8', box: box(1, 2), tags: ['g'] }, { key: 'c', kind: 'card', box: box(2000), card: { title: 'a', about: 'b', who: 'Kim', due: '2026-03-01' } }, { key: 'e', kind: 'emoji', words: '🎈', box: box(2400) }, { key: 'p', kind: 'picture', picture: 'none', box: box(2800) }, { key: 'b', kind: 'backdrop', picture: 'p', box: box(4000) });
  things.push({ key: 't', kind: 'table', box: box(6000), table: { head: true, cols: Array(4).fill(120), rows: Array(1001).fill(40), cells: Array.from({ length: 4004 }, (_, i) => ({ r: Math.floor(i / 4), c: i % 4, words: 'c' + i })) } }); const { r } = await through({ source: 'rest', relative: true, things, tags: [{ key: 'g', text: 'tag', color: '#f16c7f' }], pictures: { p: { size: 9 } } }); assert.ok(r.objs.length > 4020);
});
