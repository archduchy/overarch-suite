// Single cases that cross the parts: the host, its data, the pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { Host, HostProgram, Raw, ask, live, note, person, same, sleep, until } from './help.mjs';
import { cleanObject, newId, tooDeep, weight } from '../app/page/shared/schema.js';
import { Store } from '../host/store.mjs';
import { arrange, below, family, hidden } from '../app/page/js/mind.js';

const two = async (o) => { const h = await new Host(o).start(), b = await h.board(), a = person(h, b, 'host'), r = new Raw(h); await live(a); await r.in(b); const room = await h.room(b.id); return { h, b, a, r, room, end: async () => { a.stop(); r.ws.terminate(); await h.stop(); } }; };
const node = (p = '', more = {}) => ({ id: newId(), t: 'node', x: 0, y: 0, w: 100, h: 40, tx: 'n', p, ...more });

test('no message of a guest stops the host', async () => {
  const h = await new HostProgram().start(), b = await h.board(), a = person(h, b, 'edit'); await live(a);
  const deep = (n) => '['.repeat(n) + ']'.repeat(n), bad = ['{"t":{"toString":null}}', `{"t":${deep(100_000)}}`, '{"t":{"toString":1,"valueOf":1}}', '{"t":["tx"]}', '{"t":null}', '{"t":7}', '{}', '[]', '"x"', 'null', '{"t":"constructor"}', `{"t":"tx","c":"abcdefgh","n":1,"ops":${deep(100_000)}}`, `{"t":"tx","c":"abcdefgh","n":1,"ops":[["+",{"id":{"toString":null},"t":{"toString":null}}]]}`, '{"t":"at","s":{"length":1e9}}', '{"t":"vote","do":{"toString":null}}', '{"t":"name","name":{"toString":null}}', '{"t":"timer","do":{"toString":null},"ms":{"valueOf":null}}', '{"t":"follow","th":{"toString":null}}', '{"t":"revive","id":{"toString":null}}', '{"t":"fly","e":{"toString":null}}', '{"t":"show","do":{"toString":null}}', '{"t":"priv","do":{"toString":null}}', '{"t":"remove","id":{"toString":null}}', '{"t":"from","e":{"toString":null},"r":{"valueOf":null}}'];
  for (const how of ['view', 'edit']) await Promise.all(bad.map(async (m) => { const r = new Raw(h); await r.in(b, how); r.send(m); await Promise.race([r.closed, sleep(1500)]); r.ws.terminate(); }));
  await Promise.all(bad.map(async (m) => { const r = new Raw(h); await r.open; r.send(m); await Promise.race([r.closed, sleep(500)]); r.ws.terminate(); })); // also before the greeting
  assert.equal(h.child.exitCode, null, 'the host is still there'); a.edit([['+', note(0, 0, { tx: 'still here' })]]); await until(() => !a.unsaved && a.state === 'live'); a.stop(); await h.stop();
});

test('long links count toward the size of a board, also in hidden notes', async () => {
  const link = 'https://x.y/' + 'a'.repeat(1900), rt = Array.from({ length: 200 }, (_, i) => [i, i + 1, 0, link]), o = cleanObject(note(0, 0, { tx: 'x'.repeat(200), rt })); assert.ok(weight(o) > JSON.stringify(o).length * 0.9, `${weight(o)} for ${JSON.stringify(o).length}`);
  for (const more of [{ t: 'kan', w: 900, h: 500, cl: Array.from({ length: 20 }, (_, i) => ({ i: 'aa' + String(i).padStart(2, '0'), tx: 'y'.repeat(200), c: 'yellow' })) }, { t: 'cmt', tx: 'z', mn: Array.from({ length: 20 }, () => newId()) }]) { const v = cleanObject({ ...note(), ...more }); if (v) assert.ok(weight(v) > JSON.stringify(v).length * 0.5, v.t); }
  const { a, r, room, end } = await two(); a.send({ t: 'priv', do: 'start' }); await until(() => room.side.priv); const was = room.hushed; await r.tx([['+', note(0, 0, { tx: 'x'.repeat(200), rt })]]); assert.ok(room.hushed - was > 380_000, String(room.hushed)); a.send({ t: 'priv', do: 'end' }); await until(() => !room.side.priv); await until(() => room.hushed === 0); await end();
});

test('a mind map can not be made endlessly deep, and a page lays out any map', async () => {
  const { r, room, end } = await two(), l = [node()]; for (let i = 1; i < 260; i++) l.push(node(l[i - 1].id));
  assert.equal((await r.tx(l.map((o) => ['+', o]))).why, 'deep'); assert.equal(room.objs.size, 0); assert.ok((await r.tx(l.slice(0, 150).map((o) => ['+', o]))).r); assert.equal((await r.tx(l.slice(150).map((o) => ['+', o]))).why, 'deep'); await end();
  const long = Array.from({ length: 30_000 }, (_, i) => ({ id: 'n' + i, p: i ? 'n' + (i - 1) : '', no: 0, sd: 0, x: 0, y: 0, w: 50, h: 20 })), at = performance.now(); assert.equal(arrange(long).size, 30_000); assert.equal(below(long, 'n29900').length, 99); hidden(long); assert.ok(performance.now() - at < 5000);
  // rings, also with something hanging on them: everybody has one place, and the top is the smallest id, whatever the order they come in
  const ring = [['b', 'c'], ['c', 'a'], ['a', 'b'], ['d', 'c'], ['e', 'd'], ['A', 'e'], ['s', 's']].map(([id, p]) => ({ id, p, no: 0, x: 0, y: 0, w: 9, h: 9 }));
  for (const l of [ring, [...ring].reverse(), [...ring.slice(3), ...ring.slice(0, 3)]]) { const f = family(l); assert.deepEqual(f.tops.map((t) => t.id).sort(), ['a', 's']); assert.equal(arrange(l).size, 7); assert.deepEqual(f.kids.get('c').map((k) => k.id), ['b', 'd']); }
});

test('going back to an older state while the disk fails: every page still shows what the host has', async () => {
  const { h, b, a, r, room, end } = await two(), g = person(h, b); await live(g); a.edit([['+', note()]]); await same(room, a, g);
  const compact = room.store.compact.bind(room.store); let n = 0; room.store.compact = (...x) => (++n === 2 ? Promise.resolve(false) : compact(...x)); await assert.rejects(room.replace([])); room.store.compact = compact;
  await until(() => g.state === 'live' && g.epoch === room.epoch && a.epoch === room.epoch); a.edit([['+', note(5, 5)]]); await same(room, a, g); g.stop(); await end();
});

test('bringing back leaves what this person may not have in the bin', async () => {
  const { a, r, room, end } = await two(), x = note(0, 0, { tx: 'open' }), y = note(9, 9, { tx: 'locked', lk: 2 }); a.edit([['+', x], ['+', y]]); await until(() => room.objs.size === 2 && !a.unsaved); a.edit([['-', x.id], ['-', y.id]]); await until(() => room.objs.size === 0 && room.bin.length === 1);
  r.send({ t: 'revive', id: room.bin[0].i }); await until(() => room.objs.has(x.id)); assert.equal(room.objs.has(y.id), false); assert.deepEqual(room.bin.map((q) => q.objs.map((o) => o.id)), [[y.id]]); assert.ok(Math.abs(room.binWeight - weight(room.bin[0].objs[0])) < 1);
  assert.equal(await ask(r, { t: 'revive', id: room.bin[0].i }), 'locked'); assert.equal(room.bin.length, 1); a.send({ t: 'revive', id: room.bin[0].i }); await until(() => room.objs.has(y.id)); assert.equal(room.bin.length, 0); assert.equal(room.binWeight, 0); await end();
});

test('a board nobody is on is not closed while the host still works on it, however long that takes', async () => {
  const h = await new Host({ keepOpenMs: 60 }).start(), B = h.server.boards, b = await h.board(), p = person(h, b); await live(p); p.edit([['+', note(0, 0, { tx: 'first' })]]); await until(() => !p.unsaved, 'saved'); p.stop(); const at = (await h.api(`boards/${b.id}/versions`, { keep: 'then' })).at, slow = Store.prototype.writeCopy; await until(() => !B.rooms.size, 'closed', 5000);
  Store.prototype.writeCopy = async function (...a) { await sleep(400); return slow.apply(this, a); };
  try {
    const c = await B.copy(b.id); const C = await B.open(c); assert.equal(C.objs.size, 1, 'a copy'); B.left(C); assert.equal((await h.api(`boards/${b.id}/versions`, { at })).objects, 1, 'going back'); assert.ok((await h.api(`boards/${b.id}/versions`, { keep: 'again' })).at > at, 'keeping it');
  } finally { Store.prototype.writeCopy = slow; } await until(() => !B.rooms.size, 'then it closes again', 5000); await h.stop();
});

test('a host that is ending lets nobody in any more, however long the last saving takes', async () => {
  const h = await new Host().start(), B = h.server.boards, b = await h.board(), p = person(h, b); await live(p); p.edit([['+', note(0, 0, { tx: 'last words' })]]); await until(() => !p.unsaved, 'saved');
  let back = 0; p.on('welcome', () => back++); const slow = Store.prototype.close; Store.prototype.close = async function (...a) { await sleep(1500); return slow.apply(this, a); };
  try { await h.stop(); } finally { Store.prototype.close = slow; }
  assert.equal(back, 0, 'nobody came back in'); assert.equal(B.rooms.size, 0, 'no board is open'); await assert.rejects(B.open(b.id), /busy/); await h.start(); await live(p); assert.deepEqual([...p.view.values()].map((o) => o.tx), ['last words']); p.stop(); await h.stop();
});

test('a board closes again after a refused visitor, a new name, a saved copy or a missing version', async () => {
  const h = await new Host({ keepOpenMs: 150 }).start(), rooms = h.server.boards.rooms, closed = (what) => until(() => !rooms.size, what, 5000), b = await h.board(); await closed('new');
  const x = new Raw(h); assert.equal((await x.in({ ...b, links: { edit: 'wrong-wrong-wrong-wrong' } })).t, 'bye'); await closed('refused');
  await h.api(`boards/${b.id}/name`, { name: 'Other' }); await closed('name'); await h.api(`boards/${b.id}/name`, { name: '' }); await closed('empty name');
  await h.api(`boards/${b.id}/versions`, { at: 5 }); await closed('no such version'); await h.api(`boards/${b.id}/versions`, { at: 5, as: 'new' }); await closed('no such version'); await h.server.boards.takeOut(b.id); await closed('file'); await h.server.boards.copy(b.id); await closed('copy');
  const p = person(h, b); await live(p); await sleep(500); assert.equal(rooms.size, 1, 'with somebody on it, it stays'); p.stop(); await closed('left'); await h.stop();
});

test('asking for everything again and again is cut off', async () => {
  const { a, r, room, end } = await two(); for (let i = 0; i < 40; i++) a.edit([['+', note(i, 0, { tx: 'y'.repeat(3000) })]]); await until(() => !a.unsaved); const e = room.epoch; for (let i = 0; i < 200; i++) r.send({ t: 'from', e, r: 0 }); await r.closed; assert.equal(r.code, 4008); const n = r.got.filter((m) => m.t === 'live').length; assert.ok(n <= 17, String(n)); await same(room, a); await end();
});

test('strangers without a link can\'t keep others from the door', async () => {
  const { h, b, end } = await two(), ask1 = (token) => fetch(`${h.http}/api/b/${b.id}/door`, { method: 'POST', body: JSON.stringify({ token }) }).then((q) => q.status), l = await Promise.all(Array.from({ length: 120 }, () => ask1('wrong'))); assert.ok(l.includes(429)); assert.equal(await ask1(b.links.edit), 200); await end();
});

test('a cut without any size is refused', () => { const img = (cp) => cleanObject({ id: newId(), t: 'img', x: 0, y: 0, w: 5, h: 5, src: 'a'.repeat(64), cp }); assert.equal(img([0, 0, 0, 0]), null); assert.equal(img([0, 0, 1, 0]), null); assert.deepEqual(img([0, 0, 0.5, 1]).cp, [0, 0, 0.5, 1]); });

// ---- its second look
test('a table with the same column twice, or with too many places, is refused, also by a change', async () => {
  const l = (n, k, v) => Array.from({ length: n }, (_, i) => ({ i: 'a' + String(i).padStart(3, '0'), [k]: v })), tab = (c, r, more) => ({ id: newId(), t: 'tab', x: 0, y: 0, w: 100, h: 100, cl: l(c, 'w', 100), rw: l(r, 'h', 40), ...more });
  assert.ok(cleanObject(tab(50, 50))); assert.equal(cleanObject(tab(50, 51)), null); assert.equal(cleanObject(tab(2, 2, { rw: [{ i: 'aaaa', h: 40 }, { i: 'aaaa', h: 40 }] })), null); assert.equal(cleanObject(tab(2, 2, { cl: [{ i: 'aaaa', w: 40 }, { i: 'aaaa', w: 40 }] })), null); assert.equal(cleanObject({ id: newId(), t: 'kan', x: 0, y: 0, cl: [{ i: 'aaaa', tx: 'a', c: 'gray' }, { i: 'aaaa', tx: 'b', c: 'gray' }] }), null);
  assert.ok(weight(cleanObject(tab(50, 50))) > 40_000); const { r, room, end } = await two(), T = tab(10, 50); assert.ok((await r.tx([['+', T]])).r); assert.equal((await r.tx([['=', T.id, { cl: l(50, 'w', 100), rw: l(51, 'h', 40) }]])).why, 'full'); assert.equal((await r.tx([['=', T.id, { cl: l(51, 'w', 100) }]])).why, 'bad'); assert.equal((await r.tx([['=', T.id, { rw: [{ i: 'aaaa', h: 40 }, { i: 'aaaa', h: 40 }] }]])).why, 'bad');
  assert.ok((await r.tx([['=', T.id, { cl: l(50, 'w', 100) }]])).r); assert.equal((await r.tx([['=', T.id, { rw: l(60, 'h', 40) }]])).why, 'full'); assert.equal(room.objs.get(T.id).rw.length, 50); await end();
});

test('mind maps: two long ones don\'t hang on one another; what lay too deep comes back in pieces', async () => {
  const chain = (n) => { const l = [node()]; while (l.length < n) l.push(node(l.at(-1).id)); return l; }, put = (l) => l.map((o) => ['+', o]);
  assert.equal(tooDeep(chain(200)).length, 0); assert.equal(tooDeep(chain(201)).length, 1); assert.equal(tooDeep(chain(30_000)).length, 149); const ring = chain(150); ring[0].p = ring.at(-1).id; assert.equal(tooDeep(ring).length, 0); assert.ok(tooDeep([...ring, ...chain(195).map((o, i) => (i ? o : { ...o, p: ring[7].id }))]).length > 0);
  const { a, r, room, end } = await two(), A = chain(150), B = chain(150); assert.ok((await r.tx([...put(A), ...put(B)])).r); assert.equal((await r.tx([['=', B[0].id, { p: A.at(-1).id }]])).why, 'deep'); assert.ok((await r.tx([['=', B[0].id, { p: A[40].id }]])).r); assert.equal((await r.tx([['=', B[0].id, { p: A[60].id }]])).why, 'deep');
  // taken away, and what it hung on grew meanwhile
  await r.tx(B.map((o) => ['-', o.id])); const more = chain(100); more[0].p = A.at(-1).id; await r.tx([['-', A[149].id]]); await until(() => room.bin.length === 2); const up = chain(60); assert.ok((await r.tx(put(up))).r); assert.ok((await r.tx([['=', A[0].id, { p: up.at(-1).id }]])).r === undefined); assert.ok((await r.tx([['=', A[0].id, { p: up[30].id }]])).r);
  r.send({ t: 'revive', id: room.bin[0].i }); await until(() => B.every((o) => room.objs.has(o.id)), 'all are back'); assert.equal(tooDeep(room.objs.values()).length, 0); assert.equal(room.bin.length, 1); await same(room, a); await end();
});

test('voting: "I am done" again and again changes nothing', async () => {
  const { a, r, room, end } = await two(); a.send({ t: 'vote', do: 'start', name: 'x', n: 3, tx: '' }); await until(() => room.side.vote?.open, 'a vote'); r.send({ t: 'vote', do: 'done' }); await until(() => Object.keys(room.side.vote.done).length === 1); const was = room.side.vote; r.send({ t: 'vote', do: 'done' }); assert.equal(await ask(r, { t: 'vote', do: 'done' }), ''); assert.equal(room.side.vote, was);
  for (let i = 0; i < 60; i++) r.send({ t: 'vote', do: 'done', on: i % 2 === 1 }); await until(() => r.got.some((m) => m.t === 'sorry' && m.why === 'busy'), 'slowed down'); await end();
});

test('a picture that hardly arrives gives its place back', async () => {
  const { HOST } = await import('../host/limits.mjs'), was = HOST.slowMs; HOST.slowMs = 300; const { h, b, r, end } = await two();
  try {
    const s = net.connect(h.port, '127.0.0.1'); let closed = false; s.on('error', () => {}); s.on('close', () => { closed = true; }); s.write(`POST /api/b/${b.id}/pic HTTP/1.1\r\nHost: 127.0.0.1:${h.port}\r\nX-Session: ${r.me.session}\r\nContent-Type: application/octet-stream\r\nContent-Length: 1000000\r\n\r\nabc`);
    await until(() => h.server.uploads === 1, 'it has begun'); await until(() => h.server.uploads === 0 && closed, 'it is ended', 5000);
  } finally { HOST.slowMs = was; await end(); }
});
