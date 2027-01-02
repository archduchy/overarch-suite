// A guest whose page was changed to do harm. The host must refuse, stay quick for the others, and never hold more than its limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { Host, KEY, Raw, live, note, person, same, sleep, until } from './help.mjs';
import { HOST } from '../host/limits.mjs';
import { cameFrom } from '../host/server.mjs';
import { LIMITS, PROTOCOL, TYPES, cleanObject, cleanText, newId } from '../app/page/shared/schema.js';

const two = async (o) => { const h = await new Host(o).start(), b = await h.board(), a = person(h, b, 'host'), r = new Raw(h); await live(a); await r.in(b); const room = await h.room(b.id); return { h, b, a, r, room, end: async () => { a.stop(); r.ws.terminate(); await h.stop(); } }; };
const get = (h, p, headers = {}) => new Promise((ok, bad) => { http.get({ host: '127.0.0.1', port: h.port, path: p, headers }, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => ok({ code: r.statusCode, body: s, headers: r.headers })); }).on('error', bad); });

test('the rules: each default value passes its own check, and strange values never get in', () => {
  for (const [t, T] of Object.entries(TYPES)) for (const [k, v] of Object.entries(T.plain)) if (T.fields[k]) assert.deepEqual(T.fields[k](v), v, `${t}.${k}`);
  for (const t of ['note', 'shape', 'text', 'frame']) { const o = cleanObject({ id: newId(), t, x: 1.23456, y: 2 }); assert.deepEqual(cleanObject(o), o); assert.equal(o.x, 1.23); }
  for (const bad of [null, 1, [], {}, { id: 'x', t: 'note' }, { ...note(), t: '__proto__' }, { ...note(), t: 'constructor' }, { ...note(), x: '5' }, { ...note(), x: NaN }, { ...note(), x: 1e300 }, { ...note(), w: 0 }, { ...note(), c: 'url(x)' }, { ...note(), tx: { a: 1 } }, { ...note(), f: '<b>' }]) assert.equal(cleanObject(bad), null, JSON.stringify(bad));
  const o = cleanObject(JSON.parse(`{"id":"abcdefgh","t":"note","x":1,"y":1,"__proto__":{"evil":1},"evil":2}`)); assert.equal(o.evil, undefined); assert.equal({}.evil, undefined);
  assert.equal(cleanText('a\u0000b\ud800c\u202e', 10, false), 'a b c '.slice(0, 6).replace('b c', 'bc')); assert.equal(cleanText('x'.repeat(6000), 5000).length, 5000);
});

test('bad edits are refused whole and change nothing', async () => {
  const { a, r, room, end } = await two(); a.edit([['+', note(0, 0, { id: 'the-note-1' })]]); await same(room, a); const ok = () => ['+', note()];
  const bad = [[], [1], [['?', 1]], [['+', null]], [ok(), ['+', { t: 'note' }]], [ok(), ['=', 'the-note-1', { __proto__x: 1 }]], [['=', 'the-note-1', JSON.parse('{"__proto__":{"x":1}}')]], [['=', 'the-note-1', { x: null }]], [['=', 'the-note-1', { id: 'other-note' }]], [['=', 'the-note-1', { by: 'the-host' }]], [['=', 'the-note-1', { t: 'img' }]], [['=', 'the-note-1', {}]], [['-', {}]], Array(LIMITS.opsPerEdit + 1).fill(['-', 'nothing-here']), [['+', { id: newId(), t: 'img', x: 1, y: 1, w: 5, h: 5, src: 'a'.repeat(64) }]], [['+', { id: newId(), t: 'pen', x: 1, y: 1, w: 5, h: 5, pw: 5, ph: 5, p: Array(9000).fill(1) }]], [['+', { id: newId(), t: 'line', a: 5, e: {} }]]];
  const rev = room.rev; for (const ops of bad) assert.equal((await r.tx(ops)).t, 'no', JSON.stringify(ops).slice(0, 80)); assert.equal(room.rev, rev); assert.equal(room.objs.size, 1);
  for (const ops of [undefined, 5, 'x', {}]) { r.send({ t: 'tx', c: 'cccccccc', n: 1e9 + Math.random() | 0, ops }); } r.send({ t: 'tx', c: {}, n: 1, ops: [ok()] }); r.send({ t: 'tx', c: 'cccccccc', n: -1, ops: [ok()] }); r.send({ t: 'nonsense' }); r.send({ t: 'at', x: 'a', v: [1], s: 5 }); r.send({ t: 'vote', do: 'cast', id: '__proto__', d: 1 }); r.send({ t: 'timer', do: 'start', ms: 1e99 });
  await sleep(150); assert.equal(room.rev, rev);
  const e = await r.tx([['+', { ...note(), by: 'the-host', at: 5, id: 'liars-note' }]]); assert.equal(e.ops[0][1].by, r.me.me.id); assert.ok(e.ops[0][1].at > 1e12); await same(room, a); await end();
});

test('roles hold: viewers and commenters can\'t edit, locks and other people\'s comments stay', async () => {
  const { h, b, a, r, room, end } = await two(); const cmt = (o = {}) => ({ id: newId(), t: 'cmt', x: 0, y: 0, tx: 'hello', ...o });
  a.edit([['+', note(0, 0, { id: 'locked-by-host', lk: 2 })], ['+', note(0, 0, { id: 'locked-soft', lk: 1 })], ['+', note(0, 0, { id: 'free-note' })], ['+', cmt({ id: 'hosts-comment' })]]); await same(room, a);
  const no = async (who, ops, why) => { const x = await who.tx(ops); assert.equal(x.t, 'no', JSON.stringify(ops)); assert.equal(x.why, why); }; const yes = async (who, ops) => assert.ok((await who.tx(ops)).r, JSON.stringify(ops));
  for (const s of [['=', 'locked-by-host', { x: 1 }], ['=', 'locked-by-host', { lk: 0 }], ['-', 'locked-by-host'], ['-', 'locked-soft'], ['=', 'locked-soft', { x: 5 }], ['=', 'free-note', { lk: 2 }]]) await no(r, [s], 'locked');
  await yes(r, [['=', 'locked-soft', { lk: 0 }]]); await no(r, [['=', 'hosts-comment', { tx: 'changed' }]], 'author'); await no(r, [['-', 'hosts-comment']], 'author'); await yes(r, [['=', 'hosts-comment', { ok: 1 }]]);
  const v = new Raw(h), c = new Raw(h); await v.in(b, 'view'); await c.in(b, 'comment');
  await no(v, [['+', note()]], 'view'); await no(v, [['+', cmt()]], 'view'); await no(c, [['+', note()]], 'view'); await no(c, [['=', 'free-note', { x: 1 }]], 'view'); await no(c, [['-', 'free-note']], 'view'); await yes(c, [['+', cmt({ id: 'my-comment' })]]); await yes(c, [['=', 'my-comment', { tx: 'better' }]]); await no(c, [['+', { ...cmt(), tx: '   ' }]], 'bad');
  for (const w of [v, r]) for (const m of [{ t: 'role', id: w.me.me.id, role: 'host' }, { t: 'remove', id: 'the-host' }, { t: 'back', id: 'x' }]) w.send(m); v.send({ t: 'come', v: [0, 0, 1, 1] }); // people who may edit can call the others, viewers can't
  v.send({ t: 'timer', do: 'start', ms: 5000 }); v.send({ t: 'vote', do: 'start' });
  await until(() => r.got.filter((m) => m.t === 'sorry').length >= 3 && v.got.filter((m) => m.t === 'sorry').length >= 6); assert.equal(room.door.members[v.me.me.id].role, 'view'); assert.equal(room.side.timer, null);
  const up = await fetch(`${h.http}/api/b/${b.id}/pic`, { method: 'POST', headers: { 'x-session': v.me.session }, body: 'x' }); assert.equal(up.status, 403); v.ws.terminate(); c.ws.terminate(); await end();
});

test('a guest can fill neither the board nor the last part that belongs to the host', async () => {
  const { a, r, room, end } = await two({ room: { limits: { objects: 100, weight: 100_000 } } }); let full = 0;
  for (let i = 0; i < 100; i++) if ((await r.tx([['+', note()]])).why === 'full') full++; assert.equal(full, 10); assert.equal(room.objs.size, 90);
  a.edit([['+', note()]]); await same(room, a); assert.equal(room.objs.size, 91); const id = [...room.objs.keys()][0];
  assert.equal((await r.tx([['=', id, { tx: 'x'.repeat(5000) }]])).why, undefined); let w = 0; for (const i of [...room.objs.keys()].slice(1, 20)) if ((await r.tx([['=', i, { tx: 'x'.repeat(5000) }]])).why === 'full') w++; assert.ok(w > 5); assert.ok(room.weight <= 90_000);
  assert.ok((await r.tx([['-', id]])).r); await same(room, a); await end(); // taking away always works
});

test('a flood is slowed down; the others hardly notice, and nothing is lost', async () => {
  const { h, b, a, r, room, end } = await two(); const ids = Array.from({ length: 20 }, () => newId()); await r.tx(ids.map((id) => ['+', note(0, 0, { id })]));
  let on = true, n = 1e6; const flood = (async () => { while (on && r.ws.readyState === 1) { for (let i = 0; i < 40; i++) r.send({ t: 'tx', c: 'flooding', n: n++, ops: ids.map((id) => ['=', id, { x: n % 1000 }]) }); await sleep(5); } })();
  const lates = []; for (let i = 0; i < 25; i++) { const at = Date.now(), o = note(); a.edit([['+', o]]); await until(() => !a.queue.length, 'own edit back'); lates.push(Date.now() - at); await sleep(60); } on = false; await flood; lates.sort((x, y) => x - y);
  assert.ok(lates[12] < 250, 'half of the edits within ' + lates[12] + ' ms'); const late = person(h, b, 'view'); await live(late); late.stop(); r.ws.terminate(); await sleep(100); await same(room, a); await end();
});

test('too big, not text, no greeting, second greeting, wrong secrets', async () => {
  const { h, b, room, end } = await two(); const say = async (f, code) => { const x = new Raw(h); await x.open; await f(x); await x.closed; if (code) assert.equal(x.code, code); };
  await say((x) => x.send('x'.repeat(600_000)), 1009); await say((x) => x.send('{'), 1003); await say((x) => x.send('5'), 1003); await say((x) => x.ws.send(Buffer.from([1, 2, 3])), 1003); await say((x) => x.send({ t: 'from' }), 4001);
  await say((x) => x.send({ t: 'hello', v: 99, board: b.id, token: b.links.edit }), 4005); await say((x) => x.send({ t: 'hello', v: PROTOCOL, board: 'nothing-there', token: b.links.edit }), 4004); await say((x) => x.send({ t: 'hello', v: PROTOCOL, board: '../../host', token: b.links.edit }), 4004);
  for (const o of [{}, { token: '' }, { token: b.links.edit.slice(1) }, { token: [b.links.edit] }, { key: 'wrong' }, { key: null }, { token: { length: 30 } }, { member: 'the-host', secret: 'x' }, { member: '__proto__', secret: 'x' }]) await say((x) => x.send({ t: 'hello', v: PROTOCOL, board: b.id, ...o }), 4001);
  const deep = '['.repeat(100_000) + ']'.repeat(100_000), z = new Raw(h); await z.in(b); z.send(`{"t":"tx","c":"cccccccc","n":1,"ops":${deep}}`); await until(() => z.got.find((m) => m.t === 'no') || z.code); z.send({ t: 'hello', v: PROTOCOL, board: b.id, token: b.links.edit }); await until(() => z.last('sorry') || z.code); z.ws.terminate(); assert.equal(room.rev, 0); await end();
});

test('strange web pages and names can\'t reach the host (Host and Origin)', async () => {
  const { h, b, end } = await two(); const bad = new Raw(h, { headers: { Origin: 'https://evil.example' } }); assert.equal(await bad.open, false); const name = new Raw(h, { headers: { Host: 'evil.example' } }); assert.equal(await name.open, false); const good = new Raw(h, { headers: { Origin: `http://127.0.0.1:${h.port}` } }); assert.equal(await good.open, true); good.ws.terminate();
  assert.equal((await get(h, '/', { Host: 'evil.example' })).code, 421); const page = await get(h, '/b/' + b.id); assert.equal(page.code === 200 || page.code === 404, true); assert.match(page.headers['content-security-policy'], /default-src 'none'; script-src 'self'/); assert.equal(page.headers['set-cookie'], undefined);
  for (const p of ['/p/../../host/main.mjs', '/p/..%2f..%2fname.json', '/p/%2e%2e/window.py', '/../data/host.json', '/p//etc', '/api/host/state', '/api/b/' + b.id + '/all', '/api/host/boards/..%2f..', '/%', '//', '/api/host/%E0%A4%A']) { const x = await get(h, p); assert.ok(x.code >= 400 && x.code < 500, `${p} ${x.code}`); assert.ok(!x.body.includes(KEY)); } await end();
});

test('pictures: only real ones, only small enough, only with a session', async () => {
  const { h, b, r, a, room, end } = await two({ room: { picGrace: 0 } }); const up = async (body, s = r.me.session) => { const x = await fetch(`${h.http}/api/b/${b.id}/pic`, { method: 'POST', headers: { 'x-session': s }, body }); return [x.status, await x.json()]; };
  const png = (w, hh, fill = 0) => { const p = Buffer.alloc(80, fill); p.writeUInt32BE(0x89504e47, 0); p.writeUInt32BE(0x0d0a1a0a, 4); p.write('IHDR', 12); p.writeUInt32BE(w, 16); p.writeUInt32BE(hh, 20); return p; };
  assert.equal((await up(Buffer.from('<svg onload=alert(1)>'.padEnd(80))))[1].why, 'picture'); assert.equal((await up(png(50_000, 10)))[1].why, 'picture'); assert.equal((await up(png(5, 0)))[1].why, 'picture'); assert.equal((await up(png(5, 5), 'x'))[0], 403); assert.equal((await up(Buffer.alloc(LIMITS.imageBytes + 10)))[1].why, 'big');
  const film = (w, moves) => { const p = Buffer.alloc(80); p.write('RIFF', 0); p.write('WEBPVP8X', 8); p[20] = moves ? 2 : 0; p.writeUIntLE(w - 1, 24, 3); p.writeUIntLE(9, 27, 3); return p; }; // a moving picture may not be as large as a still one
  assert.equal((await up(film(1601, true)))[1].why, 'picture'); assert.equal((await up(film(1600, true)))[0], 200); assert.equal((await up(film(4000, false)))[0], 200); await room.dropUnused();
  const [code, p] = await up(png(5, 5)); assert.equal(code, 200); assert.equal((await up(png(5, 5)))[1].src, p.src); assert.ok((await r.tx([['+', { id: newId(), t: 'img', x: 0, y: 0, w: 5, h: 5, src: p.src }]])).r); await same(room, a);
  const got = await fetch(`${h.http}/api/b/${b.id}/pic/${p.src}`, { headers: { 'x-session': r.me.session } }); assert.equal(got.headers.get('content-type'), 'image/png'); assert.match(got.headers.get('content-security-policy'), /sandbox/); assert.equal((await got.arrayBuffer()).byteLength, 80); assert.equal((await fetch(`${h.http}/api/b/${b.id}/pic/${p.src}`)).status, 403);
  await up(png(6, 6, 1)); assert.equal(room.pics.size, 2); await room.dropUnused(); assert.deepEqual([...room.pics.keys()], [p.src]); await end();
});

test('a removed guest is out, with the old links too; the others stay', async () => {
  const { h, b, a, r, room, end } = await two(); const other = person(h, b); await live(other); const s = { member: r.me.me.id, secret: r.me.me.secret }, session = r.me.session; a.send({ t: 'remove', id: r.me.me.id }); await r.closed; assert.equal(r.code, 4002);
  for (const o of [s, {}, { ...s, name: 'New' }]) { const x = new Raw(h); assert.equal((await x.in(b, 'edit', o)).t, 'bye'); } assert.equal((await fetch(`${h.http}/api/b/${b.id}/all`, { headers: { 'x-session': session } })).status, 403);
  other.ws.terminate(); await until(() => other.state !== 'live'); await live(other); // known by its own secret, not by the link
  a.send({ t: 'role', id: other.me.id, role: 'view' }); await until(() => other.me.role === 'view'); other.ws.terminate(); await until(() => other.state !== 'live'); await live(other); assert.equal(other.me.role, 'view');
  a.send({ t: 'back', id: s.member }); await until(() => !room.door.members[s.member].ban); const x = new Raw(h); assert.equal((await x.in(b, 'edit', s)).t, 'welcome'); x.ws.terminate(); await h.api(`boards/${b.id}/links`, { all: true }); await until(() => other.state === 'out'); assert.equal(other.why, 'link'); await end();
});

test('a guest who never reads is let go', async () => {
  const { h, b, a, room, end } = await two(); const here = new Set(room.peers), lazy = new Raw(h); await lazy.in(b, 'view'); lazy.ws.pause(); const his = [...room.peers].find((p) => !here.has(p)).ws, id = newId(); let most = 0; a.edit([['+', note(0, 0, { id })]]);
  // Windows itself keeps some MB for a line nobody reads, how many differs: so it goes on until the host holds too much, at most 40 MB
  for (let i = 0; i < 8000 && !lazy.code && [...room.peers].length > 2; i++) { most = Math.max(most, his.bufferedAmount); a.edit([['+', note(i, 0, { tx: 'y'.repeat(5000) })]]); if (i % 20 === 0) { await until(() => !a.queue.length); if (i % 1000 === 900) { a.edit([...a.view.keys()].filter((k) => k !== id).map((k) => ['-', k])); } } }
  await until(() => room.peers.size === 2, 'the lazy one is gone'); assert.ok(most > HOST.behind / 2 && most < HOST.behind + 1_000_000, `${most} bytes held for it`); const mem = process.memoryUsage().rss / 1e6; assert.ok(mem < 900, `${mem} MB`); lazy.ws.terminate(); await end();
});

test('empty connections don\'t pile up', async () => {
  const { h, b, end } = await two(); const l = Array.from({ length: 90 }, () => net.connect(h.port, '127.0.0.1')); l.forEach((s) => s.on('error', () => {})); const w = Array.from({ length: 90 }, () => new Raw(h)); const open = (await Promise.all(w.map((x) => x.open))).filter(Boolean).length; assert.ok(open > 30, String(open)); assert.ok([...h.server.peers].filter((p) => !p.room).length <= 61, String(h.server.peers.size)); const ok = person(h, b, 'view');
  for (const s of l) s.destroy(); await sleep(8500); await live(ok); assert.ok(h.server.peers.size < 10, String(h.server.peers.size)); ok.stop(); for (const x of w) x.ws.terminate(); await end();
});

test('a full waiting room: whoever fills it makes way, not a guest from elsewhere who has waited longer', async () => {
  const h = await new Host().start(), from = (a) => new Raw(h, { headers: { 'x-forwarded-for': '203.0.113.9, ' + a } }), friend = from('198.51.100.7'); await friend.open; const crowd = Array.from({ length: HOST.waitingAtDoor + 20 }, () => from('192.0.2.1')); await Promise.all(crowd.map((r) => r.open)); await until(() => crowd.filter((r) => r.code).length >= 20, 'the crowd makes way');
  assert.equal(friend.code, undefined, 'the friend still waits'); assert.ok(h.server.peers.size <= HOST.waitingAtDoor + 1); const b = await h.board(); assert.equal((await friend.in(b)).t, 'welcome'); friend.ws.terminate(); for (const r of crowd) r.ws.terminate(); await h.stop();
});
test('where somebody comes from: a header counts only from this PC itself', () => {
  const q = (remoteAddress, headers = {}) => cameFrom({ socket: { remoteAddress }, headers });
  assert.equal(q('127.0.0.1', { 'cf-connecting-ip': '192.0.2.5' }), '192.0.2.5'); assert.equal(q('::1', { 'x-forwarded-for': '1.1.1.1, 192.0.2.6' }), '192.0.2.6'); assert.equal(q('192.168.0.4', { 'cf-connecting-ip': '192.0.2.5' }), '192.168.0.4'); assert.equal(q('::ffff:127.0.0.1', { 'x-forwarded-for': 'rubbish' }), '127.0.0.1');
  assert.equal(q('2001:db8:1:2:3:4:5:6'), q('2001:db8:1:2::9')); assert.notEqual(q('2001:db8:1:2::9'), q('2001:db8:1:3::9')); assert.equal(q('::ffff:192.0.2.7'), '192.0.2.7');
});
test('many joins make no endless member list; a guest\'s own seat isn\'t thrown away', async () => {
  const { h, b, r, room, end } = await two(); await r.tx([['+', note()]]); assert.equal(room.joins.rate, 1); room.joins.rate = 1e-9; /* no new places while the loop runs */ let busy = 0; for (let i = 0; i < 90; i++) { const x = new Raw(h); const m = await x.in(b, 'view'); if (m.t === 'bye') busy++; x.ws.terminate(); } assert.ok(busy >= 20, String(busy)); assert.ok(Object.keys(room.door.members).length < 100);
  room.joins.rate = 1; room.joins.left = 1e9; room.joins.burst = 1e9; for (let i = 0; i < 1200; i++) { const m = room.admit({ token: b.links.view, name: 'x' }); assert.ok(m.id); } assert.ok(Object.keys(room.door.members).length <= 400); assert.ok(room.door.members[r.me.me.id]); await end();
});
