// Placing what came from another program, against a real host: one step for undo, Cancel leaves everything as it was, limits, refusals, other people.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host, live, note, person, same, sleep, until } from './help.mjs';
import { bigPlan, box, png } from './miro-samples.mjs';
import { mapPlan, settle } from '../app/page/js/miro-map.js';
import { noRoom, pictureRoom, place } from '../app/page/js/miro-place.js';
import { LIMITS, fingerprint, newId } from '../app/page/shared/schema.js';

const ready = async (plan) => { const d = await mapPlan(plan); return { ...(await settle(d, { x: 50_000, y: 0, z: 10 })), d, plan }; };
const go = (s, r, o = {}) => place({ sync: s, objs: r.objs, pics: r.pics, files: r.plan.pictures, order: r.d.pictures, gesture: 'miro' + newId(6), edit: (steps, x) => s.edit(steps, x), bring: async () => { throw new Error('none'); }, ...o });
const start = async (how = 'host', o = {}) => { const h = await new Host(o).start(), b = await h.board(), s = person(h, b, how), q = person(h, b, 'edit', { name: 'Other' }); await live(s, q); s.edit([['+', note(0, 0, { tx: 'was here' })], ['+', note(300, 0)]]); s.edit([['+', note(600, 0)]]); s.undo(); const room = await h.room(b.id); await same(room, s, q); return { h, b, s, q, room, end: async () => { s.stop(); q.stop(); await h.stop(); } }; };
const took = (at) => ((performance.now() - at) / 1000).toFixed(1) + ' s';


async function whole(n) {
  const t = await start(), before = fingerprint(t.room.objs), undos = t.s.undos.length, a0 = performance.now(), r = await ready(bigPlan(n)), a1 = performance.now(), told = []; const out = await go(t.s, r, { tell: (p) => told.push(p) }); const a2 = performance.now(); assert.deepEqual([out.done, out.missing, out.ids.length], [true, 0, n]); assert.equal(t.s.queue.length, 0); assert.equal(t.s.undos.length, undos + 1); const print = await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, n + 2);
  assert.ok(told.length >= n / 250); assert.deepEqual(told.at(-1), { step: 'things', n, of: n }); const a3 = performance.now(); t.s.undo(); const a4 = performance.now(); assert.equal(await same(t.room, t.s, t.q), before); const a5 = performance.now(); t.s.redo(); assert.equal(await same(t.room, t.s, t.q), print);
  console.log(`${n} things: plan ${((a1 - a0) / 1000).toFixed(1)} s, placed and confirmed ${((a2 - a1) / 1000).toFixed(1)} s, undo ${((a4 - a3) / 1000).toFixed(2)} s here and ${((a5 - a3) / 1000).toFixed(1)} s for everybody`); await t.end();
}
test('5,000 things: all there for everybody, one undo takes them away, one redo brings them back', () => whole(5000));
test('10,000 things: all there for everybody, one undo takes them away, one redo brings them back', () => whole(10_000));
test('Cancel at 10, 50 and 90 per cent: the board, undo and redo are exactly as before', async () => {
  const t = await start(), r = await ready(bigPlan(5000)), before = fingerprint(t.room.objs); for (const part of [0.1, 0.5, 0.9]) {
    const undos = [...t.s.undos], redos = t.s.redos; assert.equal(redos.length, 1); let n = 0; const out = await go(t.s, r, { tell: (p) => { n = p.n; }, stopped: () => n >= 5000 * part }); assert.deepEqual(out, { done: false, why: '' }); assert.ok(n >= 5000 * part && n < 5000, String(n)); assert.equal(await same(t.room, t.s, t.q), before); assert.deepEqual(t.s.undos, undos); assert.equal(t.s.redos, redos); assert.equal(redos.length, 1);
  } t.s.redo(); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 3); t.s.undo(); t.s.undo(); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 0); await t.end();
});
test('Cancel also takes it all back when something else was changed on this page in between, and leaves that', async () => {
  const t = await start(), r = await ready(bigPlan(2000)), extra = note(-900, 0, { tx: 'mine' }); let n = 0; await go(t.s, r, { tell: (p) => { n = p.n; if (n === 500) t.s.edit([['+', extra]]); }, stopped: () => n >= 1500 }); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 3); assert.ok(t.room.objs.has(extra.id)); t.s.undo(); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 2); await t.end();
});
test('the other person goes on dragging a note while 5,000 things come in', async () => {
  const t = await start(), r = await ready(bigPlan(5000)), id = [...t.q.view.keys()][0], waits = []; let on = true; const drag = (async () => { for (let x = 1; on; x++) { const at = performance.now(); t.q.edit([['=', id, { x }]], { gesture: 'drag' + x }); await until(() => !t.q.queue.length, 'the drag'); waits.push(performance.now() - at); await sleep(20); } })();
  let most = 0; const at = performance.now(), out = await go(t.s, r, { tell: () => { most = Math.max(most, t.s.queue.length); } }); on = false; await drag; assert.ok(out.done); assert.ok(most <= 5, `${most} pieces were on their way at once`); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 5002); waits.sort((a, b) => a - b); console.log(`5,000 things in ${took(at)}; a drag of the other person was confirmed after ${Math.round(waits[waits.length >> 1])} ms, at worst ${Math.round(waits.at(-1))} ms, ${waits.length} times`); const quiet = []; for (let i = 0; i < 20; i++) { const a = performance.now(); t.q.edit([['=', id, { y: i }]], { gesture: 'q' + i }); await until(() => !t.q.queue.length, 'a quiet drag'); quiet.push(performance.now() - a); } quiet.sort((a, b) => a - b); console.log(`without it: ${Math.round(quiet[10])} ms, at worst ${Math.round(quiet.at(-1))} ms`); await t.end();
});
test('a guest brings in 5,000 things, no faster than guests may, and none is lost', async () => {
  const t = await start('edit'), r = await ready(bigPlan(5000)), at = performance.now(), out = await go(t.s, r); assert.ok(out.done); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 5002); assert.equal(t.s.refusals.length, 0); console.log(`a guest: 5,000 things in ${took(at)}`); await t.end();
});
test('no room is said before anything is placed, with the numbers', async () => {
  const t = await start('edit', { room: { limits: { ...LIMITS, objects: 1000 } } }), before = fingerprint(t.room.objs), edits = t.s.n; let out = await go(t.s, await ready(bigPlan(950))); assert.deepEqual(out, { done: false, why: 'This board has 950 things. A Commons board holds 900. Export it in parts.' }); out = await go(t.s, await ready(bigPlan(899))); assert.match(out.why, /room for 899 things.*room for 898 more/); assert.equal(t.s.n, edits); assert.equal(await same(t.room, t.s, t.q), before); out = await go(t.s, await ready(bigPlan(898))); assert.ok(out.done); await same(t.room, t.s, t.q);
  const heavy = { sync: { me: { role: 'edit' }, limits: LIMITS, view: new Map() } }, objs = Array.from({ length: 1300 }, () => note(0, 0, { tx: 'x'.repeat(6000) })); assert.match(noRoom(heavy.sync, objs), /^This board holds more words/); assert.equal(noRoom({ ...heavy.sync, me: { role: 'host' } }, objs), ''); await t.end();
});
test('when the board turns out to be full in the middle, everything goes again and it is said', async () => {
  const t = await start('host', { room: { limits: { ...LIMITS, objects: 1500 } } }), r = await ready(bigPlan(1400)), before = fingerprint(t.room.objs); let once = false; const out = await go(t.s, r, { tell: () => { if (!once) { once = true; t.q.edit(Array.from({ length: 300 }, (_, i) => ['+', { ...note(-i * 210 - 500, 0), id: 'others-' + i }])); } }, breathe: () => sleep(30) }); assert.deepEqual(out, { done: false, why: 'This board is full. Nothing was brought in.' }); await same(t.room, t.s, t.q); assert.ok([...t.room.objs.keys()].every((id) => !r.objs.some((o) => o.id === id))); assert.equal([...t.room.objs.keys()].filter((id) => id.startsWith('others-')).length, 300); assert.equal(fingerprint(new Map([...t.room.objs].filter(([id]) => !id.startsWith('others-')))), before, 'the board as it was, beside what the other person added'); await t.end();
});
test('who may only look gets nothing onto the board; a right that is taken away ends it', async () => {
  const t = await start(), v = person(t.h, t.b, 'view'); await live(v); const out = await go(v, await ready(bigPlan(300))); assert.equal(out.done, false); assert.match(out.why, /no longer change/); await same(t.room, t.s, v); assert.equal(t.room.objs.size, 2); v.stop(); await t.end();
});
test('private notes that begin in the middle end it, and nothing stays', async () => {
  const t = await start(), r = await ready(bigPlan(1000)), before = fingerprint(t.room.objs); let once = false; const out = await go(t.s, r, { tell: (p) => { if (p.n >= 500 && !once) { once = true; t.s.side = { ...t.s.side, priv: { by: 'x' } }; } } }); assert.deepEqual(out, { done: false, why: 'Private notes are on. Bring the board in when they are over.' }); t.s.side.priv = null; assert.equal(await same(t.room, t.s, t.q), before); await t.end();
});
test('a lost connection in the middle: it waits, goes on and is complete', async () => {
  const t = await start(), r = await ready(bigPlan(3000)); let once = false; const out = await go(t.s, r, { tell: (p) => { if (p.n >= 1500 && !once) { once = true; t.s.ws.close(); } } }); assert.ok(out.done); await same(t.room, t.s, t.q); assert.equal(t.room.objs.size, 3002); await t.end();
});
test('pictures go first, each once; one that fails is a gray box; no room for pictures stops them, not the rest', async () => {
  const t = await start(), P = { source: 'rest', things: ['a', 'b', 'a', 'c'].map((p, i) => ({ key: 'k' + i, kind: 'picture', picture: p, box: box(i * 400, 0, 100 + i, 90) })), pictures: { a: { size: 5 }, b: { size: 6 }, c: { size: 7 } } }, sent = []; let size = -1; const up = async (f) => { const r = await fetch(`${t.s.api}/pic`, { method: 'POST', headers: { 'x-session': t.s.session }, body: png(f.size) }); assert.equal(r.status, 200); return r.json(); }, src = Object.fromEntries(await Promise.all([5, 7].map(async (size) => [size, (await up({ size })).src])));
  const bring = async (f) => { size = t.s.view.size; sent.push(f.size); if (f.size === 6) throw new Error('picture'); return up(f); }, out = await go(t.s, await ready(P), { bring }); assert.deepEqual([out.done, out.missing, size], [true, 1, 2]); assert.deepEqual(sent, [7, 5, 6]); const mine = out.ids.map((id) => t.s.view.get(id)); assert.deepEqual(mine.map((o) => o.src || o.tx), [src[5], 'Picture missing', src[5], src[7]]); assert.equal(mine[1].w, 101);
  sent.length = 0; const full = await go(t.s, await ready(P), { bring: async (f) => { sent.push(f.size); throw new Error('full'); } }); assert.deepEqual([full.done, full.missing, full.halt, sent.length], [true, 4, 'full', 1]); const less = await go(t.s, await ready(P), { bring, skip: new Set(['c']) }); assert.deepEqual([less.left, less.missing], [1, 1]);
  const before = fingerprint(t.s.view), n = t.s.n; let k = 0; const no = await go(t.s, await ready(P), { bring: async () => { k++; return { src: src[5] }; }, stopped: () => k > 0 }); assert.deepEqual(no, { done: false, why: '' }); assert.equal(t.s.n, n); assert.equal(fingerprint(t.s.view), before); await same(t.room, t.s, t.q); await t.end();
});
test('room for pictures: what is needed, what is left, and which go so that the rest fits', () => { const f = [['a', { size: 90e6 }], ['b', { size: 50e6 }], ['c', { size: 40e6 }]]; assert.equal(pictureRoom(f, 0, 200e6), null); const r = pictureRoom(f, 90e6, 150e6); assert.deepEqual([r.need, r.left, [...r.out]], ['180 MB', '60 MB', ['a', 'b']]); assert.deepEqual([...pictureRoom(f, 200e6, 150e6).out], ['a', 'b', 'c']); });
