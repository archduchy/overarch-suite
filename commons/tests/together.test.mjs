import test from 'node:test';
import assert from 'node:assert/strict';
import { Drawer, Host, HostProgram, dice, live, note, person, same, sleep, until } from './help.mjs';
import { fingerprint, newId, INKS, NOTE_COLORS, SHAPES } from '../app/page/shared/schema.js';

// One random thing a person does
function act(s, d) {
  const ids = [...s.view.keys()], id = d.of(ids.length ? ids : ['x']), o = s.view.get(id), k = d();
  if (k < 0.25 || !o) s.edit([['+', note(d.int(4000), d.int(4000), { c: d.of(NOTE_COLORS), tx: 'n' + d.int(99), z: d.int(1000) })]]);
  else if (k < 0.3) s.edit([['+', { id: newId(), t: 'shape', x: d.int(3000), y: 5, w: 90, h: 80, k: d.of(SHAPES) }], ['+', { id: newId(), t: 'line', a: { o: id, x: 0, y: 0, u: 0.5, v: 1 }, e: { o: '', x: 9.123, y: d.int(100), u: -1, v: -1 }, c: d.of(INKS) }]]);
  else if (k < 0.34) s.edit([['+', { id: newId(), t: 'pen', x: 1, y: 1, w: 50, h: 50, pw: 50, ph: 50, p: Array.from({ length: 40 }, () => d.int(5000)) }]]);
  else if (k < 0.6 && 'x' in o) { const g = newId(6); for (let i = 0; i < 6; i++) s.edit([['=', id, { x: d.int(5000), y: d.int(5000) }]], { gesture: g }); }
  else if (k < 0.75 && 'tx' in o) s.edit([['=', id, { tx: s.who.name + d.int(1e6) + ' ä🙂' }]]);
  else if (k < 0.82) s.edit([['-', id]]);
  else if (k < 0.92) s.undo(); else s.redo();
}

test('eight people work on one board at once and all end with the same board', async () => {
  const h = await new Host().start(), b = await h.board();
  const all = [person(h, b, 'host'), ...Array.from({ length: 7 }, (_, i) => person(h, b, 'edit', { name: 'P' + i }))]; await live(...all);
  await Promise.all(all.map(async (s, i) => { const d = dice(100 + i); for (let n = 0; n < 150; n++) { act(s, d); if (d() < 0.6) await sleep(d.int(20)); } }));
  const room = await h.room(b.id), p = await same(room, ...all); assert.ok(room.objs.size > 20 && p.length > 1000); assert.deepEqual(all.flatMap((s) => s.refusals.map((r) => r.why + JSON.stringify(r.ops).slice(0, 1500))), []);
  // late: gets exactly the same; and again after the host was started anew
  const late = person(h, b, 'view'); await live(late); assert.equal(await same(room, ...all, late), p);
  for (const s of [...all, late]) s.stop(); await h.stop(); const again = await new Host({ data: h.data }).start(), s = person(again, b, 'view'); await live(s);
  assert.equal(fingerprint(s.view), p); s.stop(); await again.stop();
});

test('somebody comes in while the others keep working', async () => {
  const h = await new Host().start(), b = await h.board(), a = person(h, b, 'host'), c = person(h, b); await live(a, c); const d = dice(7); let on = true;
  const work = (async () => { while (on) { act(a, d); act(c, d); await sleep(4); } })(); const l = [];
  for (let i = 0; i < 8; i++) { l.push(person(h, b, i % 2 ? 'view' : 'edit')); await sleep(120); } await live(...l); on = false; await work;
  await same(await h.room(b.id), a, c, ...l); for (const s of [a, c, ...l]) s.stop(); await h.stop();
});

test('connections break again and again: nothing is lost, nothing counts twice', async () => {
  const h = await new Host().start(), b = await h.board(), all = [0, 1, 2, 3].map((i) => person(h, b, i ? 'edit' : 'host', { name: 'B' + i })); await live(...all); const mine = [];
  await Promise.all(all.map(async (s, i) => { const d = dice(50 + i); for (let n = 0; n < 120; n++) { if (n % 4 === 0) { const o = note(n, i, { tx: `${i}-${n}` }); mine.push(o.id); s.edit([['+', o]]); } else if (n % 4 === 1) { const id = mine[d.int(mine.length)]; s.edit([['=', id, { x: d.int(900) }]]); } if (d() < 0.08) s.ws?.terminate?.(); await sleep(d.int(25)); } }));
  const room = await h.room(b.id); await same(room, ...all); assert.equal(room.objs.size, mine.length); for (const id of mine) assert.ok(room.objs.has(id));
  for (const s of all) s.stop(); await h.stop();
});

test('the host is killed without warning, twice, in the middle of the work: all of it comes back', async () => {
  const h = await new HostProgram().start(), b = await h.board(), all = [person(h, b, 'host'), person(h, b, 'edit'), person(h, b, 'edit')]; await live(...all); const mine = []; let on = true;
  const work = Promise.all(all.map(async (s, i) => { let n = 0; while (on) { const o = note(n, i, { tx: `${i}-${n++}` }); mine.push(o.id); s.edit([['+', o]]); if (n % 3 === 0) s.edit([['=', mine[mine.length - 2], { x: n }]]); await sleep(5); } }));
  for (let i = 0; i < 2; i++) { await sleep(500); await h.kill(); await sleep(300); await h.start(); await sleep(700); } on = false; await work;
  await until(() => all.every((s) => s.state === 'live' && !s.unsaved && s.rev === all[0].rev), 'all saved'); const p = fingerprint(all[0].view);
  for (const s of all) { assert.equal(fingerprint(s.view), p); assert.deepEqual(s.refusals, []); } for (const id of mine) assert.ok(all[0].view.has(id)); assert.equal(all[0].view.size, mine.length);
  for (const s of all) s.stop(); await h.kill(); await h.start(); const s = person(h, b, 'view'); await live(s); assert.equal(fingerprint(s.view), p); s.stop(); await h.stop();
});

test('work of a page that was closed while the host was away arrives later, once', async () => {
  const h = await new Host().start(), b = await h.board(), store = new Drawer(), s = person(h, b, 'edit', { store }); await live(s); const who = { member: s.who.member, secret: s.who.secret };
  await h.stop(); await until(() => s.state !== 'live'); const o = note(1, 1, { tx: 'offline' }); s.edit([['+', o]]); s.edit([['=', o.id, { x: 77 }]]); s.stop();
  assert.equal(store.keys().length, 1); await h.start();
  const t = person(h, b, 'edit', { store, who }), u = person(h, b, 'edit', { store, who }); await live(t, u); const room = await h.room(b.id); await same(room, t, u); // two tabs take it over at once
  assert.equal(room.objs.get(o.id).x, 77); assert.equal(room.objs.size, 1); await until(() => store.keys().length === 0, 'the drawer empty'); t.stop(); u.stop(); await h.stop();
});

test('work goes on while a sent edit is unanswered at a break: later changes are not swallowed', async () => {
  const h = await new Host().start(), b = await h.board(), s = person(h, b); await live(s); const room = await h.room(b.id), o = note(); s.edit([['+', o]]); await same(room, s);
  for (let i = 0; i < 25; i++) { s.edit([['=', o.id, { x: i * 10 }]], { gesture: 'one' }); s.pump(); s.ws.terminate(); s.edit([['=', o.id, { x: i * 10 + 1, y: i }]], { gesture: 'one' }); await until(() => s.state !== 'live'); s.edit([['=', o.id, { x: i * 10 + 2 }]], { gesture: 'one' }); s.hurry(); await live(s); }
  await same(room, s); assert.equal(room.objs.get(o.id).x, 242); assert.equal(room.objs.get(o.id).y, 24); s.stop(); await h.stop();
});

test('a text written offline that meets a newer one becomes a note beside it', async () => {
  const h = await new Host().start(), b = await h.board(), s = person(h, b, 'host'), t = person(h, b); await live(s, t); const room = await h.room(b.id), o = note(0, 0, { tx: 'start' }); s.edit([['+', o]]); await same(room, s, t);
  t.stop(); t.edit([['=', o.id, { tx: 'mine' }]]); t.edit([['=', o.id, { tx: 'mine, longer' }]]); s.edit([['=', o.id, { tx: 'theirs' }]]); await same(room, s); t.start(); await live(t); await same(room, s, t);
  assert.deepEqual([...room.objs.values()].map((x) => x.tx).sort(), ['mine, longer', 'theirs']);
  s.edit([['=', o.id, { tx: 'a' }]]); s.edit([['=', o.id, { tx: 'ab' }]]); await same(room, s, t); assert.equal(room.objs.size, 2); s.stop(); t.stop(); await h.stop(); // ordinary typing makes no copies
});

test('undo is each person\'s own and leaves the others\' work alone', async () => {
  const h = await new Host().start(), b = await h.board(), s = person(h, b, 'host'), t = person(h, b); await live(s, t); const room = await h.room(b.id), o = note(0, 0, { tx: 'one' }), q = note(500, 0); s.edit([['+', o], ['+', q]]); await same(room, s, t);
  for (let i = 1; i < 9; i++) { s.edit([['=', o.id, { x: i * 10 }]], { gesture: 'drag' }); await sleep(12); } t.edit([['=', o.id, { tx: 'two' }]]); await same(room, s, t);
  s.undo(); await same(room, s, t); assert.equal(room.objs.get(o.id).x, 0); assert.equal(room.objs.get(o.id).tx, 'two'); s.redo(); await same(room, s, t); assert.equal(room.objs.get(o.id).x, 80);
  t.edit([['-', q.id]]); await same(room, s, t); t.undo(); await same(room, s, t); assert.equal(room.objs.get(q.id).x, 500); assert.equal(room.objs.get(q.id).by, 'the-host');
  t.edit([['-', o.id]]); await same(room, s, t); s.undo(); s.undo(); await same(room, s, t); assert.equal(room.objs.size, 0); s.redo(); await same(room, s, t); assert.deepEqual([...room.objs.keys()], [q.id]); s.stop(); t.stop(); await h.stop();
});

test('presence, who is here, the timer and secret votes', async () => {
  const h = await new Host().start(), b = await h.board(), s = person(h, b, 'host'), t = person(h, b, 'edit', { name: 'Tom' }), v = person(h, b, 'view'); await live(s, t, v); const o = note(); s.edit([['+', o]]); await same(await h.room(b.id), s, t, v);
  t.at({ x: 5.555, y: 6, v: [0, 0, 100, 100], s: [o.id], e: o.id }); await until(() => [...s.peers.values()].some((p) => p.x === 5.56 && p.e === o.id && s.members.get(p.m).name === 'Tom'), 'the cursor'); assert.ok(![...t.peers.keys()].includes(t.me.peer));
  t.send({ t: 'timer', do: 'start', ms: 60_000 }); await until(() => v.side.timer?.end, 'the timer'); assert.ok(Math.abs(v.side.timer.end - Date.now() - v.skew - 60_000) < 3000);
  s.send({ t: 'vote', do: 'start', max: 2 }); await until(() => t.side.vote, 'a vote'); for (let i = 0; i < 3; i++) t.send({ t: 'vote', do: 'cast', id: o.id, d: 1 }); await until(() => t.sorries.length, 'the third is refused'); assert.equal(t.sorries[0].why, 'votes');
  await until(() => s.side.vote.cast === 2); assert.deepEqual(s.side.vote.mine, {}); assert.equal(s.side.vote.all, undefined); assert.equal(t.side.vote.mine[o.id], 2);
  t.send({ t: 'vote', do: 'end' }); await until(() => t.sorries.length > 1); s.send({ t: 'vote', do: 'end' }); await until(() => v.side.vote.all, 'the result'); assert.equal(v.side.vote.all[o.id], 2);
  t.stop(); await until(() => ![...s.peers.values()].some((p) => p.m === t.me.id), 'gone'); await until(() => !s.members.get(t.me.id)?.here, 'not here any more'); s.stop(); v.stop(); await h.stop();
});

test('a member who can\'t keep up is slowed, not cut: a big paste arrives whole', async () => {
  const h = await new Host().start(), b = await h.board(), s = person(h, b), t = person(h, b, 'view'); await live(s, t); const l = Array.from({ length: 6000 }, (_, i) => ['+', note(i, 0, { tx: 'x'.repeat(200) })]); s.edit(l);
  const room = await h.room(b.id); await same(room, s, t); assert.equal(room.objs.size, 6000); s.undo(); await same(room, s, t); assert.equal(room.objs.size, 0); assert.deepEqual(s.refusals, []); s.stop(); t.stop(); await h.stop();
});
