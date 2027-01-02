import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { Drawer, Host, KEY, live, note, person, same, sleep, until } from './help.mjs';
import { Sync } from '../app/page/js/sync.js';
import { allowed, kindOf, near, readLink } from '../host/outside.mjs';
import { PROTOCOL } from '../app/page/shared/schema.js';

const linkOf = (h, b, how = 'edit') => `${h.http}/b/${b.id}#${b.links[how]}`;
const pair = async (o = {}) => { const here = await new Host(o.here).start(), there = await new Host(o.there).start(), b = await there.board('Their board'), a = person(there, b, 'host'); await live(a); return { here, there, b, a, room: await there.room(b.id), end: async (...l) => { for (const s of [a, ...l]) s.stop(); await here.stop(); await there.stop(); } }; };
function visit(here, id, o = {}) {
  const s = new Sync({ live: `ws://127.0.0.1:${here.port}/join`, http: here.http, at: '/api/j/', board: id, who: { key: KEY, name: 'Owner', color: 2, ...o.who }, store: o.store || new Drawer(), WebSocket: o.WebSocket || WebSocket });
  s.secrets = 0; s.on('secret', () => { s.secrets++; }); s.start(); return s;
}
const ended = (s) => until(() => s.state === 'out' && s.why, () => 'the end, not ' + s.state + ' ' + s.why), waits = (s, why) => until(() => s.state === 'waiting' && s.why === why, () => `waiting with ${why}, not ${s.state} ${s.why}`);
const join = async (here, link, more) => { const r = await here.api('joined', { link, ...more }); assert.ok(r.id, JSON.stringify(r)); return r.id; };
const PNG = (() => { const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; }, part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), e = Buffer.alloc(4); n.writeUInt32BE(d.length); e.writeUInt32BE(crc(b)); return Buffer.concat([n, b, e]); }; return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', Buffer.from('00000001000000010802000000', 'hex')), part('IDAT', Buffer.from('789c6360000000020001', 'hex')), part('IEND', Buffer.alloc(0))]); })();

test('a link is read strictly: http and https only, no login in it, no strange places', () => {
  const T = 'x'.repeat(32), good = (s) => readLink(s);
  assert.deepEqual(good(`  Look: https://boards.example.org/b/abcdefgh#${T} `), { at: 'https://boards.example.org', board: 'abcdefgh', token: T }); assert.equal(good(`http://192.168.1.5:4180/b/abcdefgh#${T}~someobject`).at, 'http://192.168.1.5:4180'); assert.equal(good(`http://[::1]:80/b/abcdefgh#${T}`).at, 'http://[::1]');
  for (const s of [undefined, 5, {}, '', 'hello', `ftp://a.org/b/abcdefgh#${T}`, `file:///b/abcdefgh#${T}`, `javascript:alert(1)//b/abcdefgh#${T}`, `https://a.org/b/abcdefgh`, `https://a.org/b/abcdefgh#short`, `https://a.org/c/abcdefgh#${T}`, `https://a.org/x/b/abcdefgh#${T}`, `https://a.org/b/../api/host/state#${T}`, Object.assign(new URL(`https://a.org/b/abcdefgh#${T}`), { username: 'me', password: 'made-up' }).href, `https://a.org/b/constructor#${T}`, 'https://a.org/b/abcdefgh#' + 'x'.repeat(100), `https://a.org/b/abcdefgh#${T}`.padStart(6000)]) assert.throws(() => good(s), (e) => e.why === 'link', String(s).slice(0, 80));
  for (const ip of ['169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '[fe80::1]', '[::]', '[::ffff:169.254.169.254]', '[64:ff9b::a9fe:a9fe]', '2852039166', '0xa9.0xfe.0xa9.0xfe']) assert.throws(() => good(`http://${ip}/b/abcdefgh#${T}`), (e) => e.why === 'address', ip);
});

test('a name from the internet never leads to this PC or into the home network', () => {
  assert.deepEqual(['127.0.0.1', '::1', '::ffff:127.0.0.1', '10.1.2.3', '172.31.0.1', '::ffff:c0a8:101', '100.100.1.1', 'fd00::1', '8.8.8.8', '2606:4700::1', 'fe80::1%eth0', 'nonsense'].map(kindOf), ['self', 'self', 'self', 'home', 'home', 'home', 'home', 'home', 'world', 'world', 'never', 'never']);
  assert.ok(allowed('boards.example.org', '8.8.8.8')); for (const ip of ['127.0.0.1', '192.168.0.1', '10.0.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:192.168.0.1']) assert.ok(!allowed('boards.example.org', ip), ip);
  assert.ok(allowed('localhost', '127.0.0.1') && allowed('mia-pc', '192.168.0.9') && allowed('mia.local', '192.168.0.9') && allowed('mia.tail1234.ts.net', '100.90.1.2')); assert.ok(!allowed('mia-pc', '127.0.0.1') && !allowed('evil.local.example.org', '192.168.0.9') && !allowed('localhost', '192.168.0.9'));
  const cards = { a: [{ address: '2a02:810:1:2::10' }, { address: 'fe80::1%3' }, { address: '192.168.0.2' }, { address: '84.1.2.3' }] }; // over IPv6 this PC and what stands beside it have addresses of the internet
  assert.deepEqual(['2a02:810:1:2::10', '2a02:810:1:2:ffff::1', '2a02:810:1:3::1', '84.1.2.3', '84.1.2.4'].map((ip) => near(ip, cards)), ['self', 'home', '', 'self', '']); assert.ok(!allowed('boards.example.org', '2a02:810:1:2::77', cards) && allowed('mia-pc', '2a02:810:1:2::77', cards) && allowed('boards.example.org', '2a02:810:1:3::77', cards)); for (const ip of ['::7f00:1', '::ffff:0:7f00:1']) assert.ok(!allowed('boards.example.org', ip, cards), ip);
});

test('join with a link: both see the same, edits go both ways, and the list remembers it', async () => {
  const { here, there, b, a, room, end } = await pair(); a.edit([['+', note(0, 0, { tx: 'from them', id: 'their-note' })], ['+', { id: 'their-frame', t: 'frame', x: 500, y: 0, w: 400, h: 400 }]]);
  const id = await join(here, linkOf(there, b)); assert.notEqual(id, b.id); const s = visit(here, id); await live(s); await same(room, a, s);
  s.edit([['+', note(300, 0, { tx: 'from me', id: 'my-note' })], ['=', 'their-note', { f: 'their-frame' }]]); await same(room, a, s); assert.equal(a.view.get('my-note').tx, 'from me'); a.edit([['-', 'their-note']]); await same(room, a, s); assert.ok(!s.view.has('their-note'));
  const me = [...a.members.values()].find((m) => m.name === 'Owner'); assert.equal(me.role, 'edit'); assert.equal(s.me.role, 'edit'); assert.equal(s.name, 'Their board'); assert.equal(a.view.get('my-note').by, me.id);
  const l = (await here.api('state')).joined; assert.equal(l.length, 1); assert.deepEqual([l[0].id, l[0].name, l[0].at], [id, 'Their board', `127.0.0.1:${there.port}`]); assert.ok(l[0].opened > 0); assert.equal((await here.api('state')).boards.length, 0);
  assert.equal(await join(here, linkOf(there, b)), id); // the same link twice is one line in the list
  await there.api(`boards/${b.id}/name`, { name: 'New name' }); await until(async () => (await here.api('state')).joined[0].name === 'New name' && s.name === 'New name', 'the new name'); await end(s);
});

test('coming back: the same person over there, also after this PC was started again', async () => {
  const { here, there, b, a, room, end } = await pair(), id = await join(here, linkOf(there, b)), store = new Drawer(), s = visit(here, id, { store }); await live(s); const me = s.me.id; s.edit([['+', note(0, 0, { id: 'my-note' })]]); await same(room, a, s); s.stop();
  await here.stop(); await here.start(); const again = visit(here, id, { store }); await live(again); await same(room, a, again); assert.equal(again.me.id, me); assert.equal(Object.keys(room.door.members).filter((i) => i !== 'the-host').length, 1);
  await here.api(`joined/${id}/remove`, {}); assert.equal(await ended(again), 'unjoined'); assert.deepEqual((await here.api('state')).joined, []); const gone = visit(here, id); assert.equal(await ended(gone), 'unjoined'); await end();
});

test('their host goes away and comes back: what was done meanwhile arrives', async () => {
  const { here, there, b, a, end } = await pair(), id = await join(here, linkOf(there, b)), s = visit(here, id); await live(s); await there.stop(); await waits(s, 'offline'); s.edit([['+', note(0, 0, { id: 'made-offline' })]]); await there.start(); await live(s, a); await same(await there.room(b.id), a, s); assert.ok(a.view.has('made-offline')); await end(s);
});

test('a password is asked for, a wrong one is refused, and it is not kept', async () => {
  const { here, there, b, a, end } = await pair(); await there.api(`boards/${b.id}/links`, { pass: 'open sesame' }); await live(a); const id = await join(here, linkOf(there, b)); assert.deepEqual(await here.api(`joined/${id}/door`, {}), { name: 1, pass: 1 });
  const s = visit(here, id); assert.equal(await ended(s), 'pass'); s.who.pass = 'wrong'; s.start(); await sleep(50); assert.equal(await ended(s), 'pass'); s.who.pass = 'open sesame'; s.start(); await live(s); assert.ok(!fs.readFileSync(path.join(here.data, 'joined.json'), 'utf8').includes('sesame')); await end(s);
});

test('view links and comment links stay what they are, and removed means removed', async () => {
  const { here, there, b, a, room, end } = await pair(), id = await join(here, linkOf(there, b, 'view')), s = visit(here, id); await live(s); assert.equal(s.me.role, 'view'); assert.equal(s.edit([['+', note()]]), false); s.send({ t: 'tx', c: 'cccccccc', n: 1, ops: [['+', note()]] }); await sleep(200); assert.equal(room.objs.size, 0);
  a.send({ t: 'remove', id: s.me.id }); assert.equal(await ended(s), 'removed'); await end(s);
});

test('every wrong link has its own word', async () => {
  const { here, there, b, a, end } = await pair(), add = (link, more) => here.api('joined', { link, ...more }), T = 'y'.repeat(32);
  assert.equal((await add('hello')).why, 'link'); assert.equal((await add(5)).why, 'link'); assert.equal((await add(`${there.http}/b/${b.id}#${T}`)).why, 'refused'); assert.equal((await add(`http://169.254.169.254/b/${b.id}#${T}`)).why, 'address');
  const web = http.createServer((q, r) => { if (q.url.startsWith('/b/')) throw new Error('asked for a page'); r.writeHead(200, { 'content-type': 'text/html' }); r.end('<h1>A shop</h1>'); }); await new Promise((r) => web.listen(0, '127.0.0.1', r)); const shop = `http://127.0.0.1:${web.address().port}`; assert.equal((await add(`${shop}/b/${b.id}#${T}`)).why, 'notours'); web.close(); web.closeAllConnections(); assert.equal((await add(`${shop}/b/${b.id}#${T}`)).why, 'offline');
  assert.equal((await add(linkOf(there, b).replace('http:', 'https:'))).why, 'tls'); assert.deepEqual((await here.api('state')).joined, []); const own = await here.board('Mine'); assert.deepEqual(await add(linkOf(here, own)), { own: own.id }); assert.deepEqual(await add(linkOf(here, own).replace('127.0.0.1', 'localhost')), { own: own.id }); assert.deepEqual(await add(`${here.http}/b/${b.id}#${T}`), { own: '' });
  const id = await join(here, linkOf(there, b)), other = await there.board('Another'); assert.equal((await add(linkOf(there, other), { into: id })).why, 'another'); const s = visit(here, id); await live(s); await there.api(`boards/${b.id}/links`, { all: 1 }); assert.equal(await ended(s), 'link');
  const { links } = await there.api(`boards/${b.id}/links`); assert.equal(await join(here, linkOf(there, { id: b.id, links }), { into: id }), id); s.start(); await live(s); await end(s);
});

test('the board is deleted over there', async () => { const { here, there, b, end } = await pair(), id = await join(here, linkOf(there, b)), s = visit(here, id); await live(s); await there.api(`boards/${b.id}/remove`, {}); assert.equal(await ended(s), 'board'); await end(s); });

test('a new address for the same board: asked first, and then the same person', async () => {
  const { here, there, b, a, end } = await pair(), id = await join(here, linkOf(there, b)), s = visit(here, id); await live(s); const me = s.me.id; s.stop(); const moved = linkOf(there, b).replace('127.0.0.1', 'localhost'), r = await here.api('joined', { link: moved });
  assert.deepEqual([r.twin, r.was, r.at], [id, `127.0.0.1:${there.port}`, `localhost:${there.port}`]); assert.equal((await here.api('state')).joined.length, 1); assert.equal(await join(here, moved, { into: id }), id); const t = visit(here, id); await live(t); assert.equal(t.me.id, me); const two = await join(here, linkOf(there, b), { anew: true }); assert.notEqual(two, id); assert.equal((await here.api('state')).joined.length, 2); await end(t);
});

test('a new link while the board is open: the open line ends, and nothing of it goes to the new address', async () => {
  const { here, there, b, end } = await pair(), id = await join(here, linkOf(there, b)), s = visit(here, id); await live(s); const first = [...here.server.joined.links][0], was = first.to.at; await join(here, `http://localhost:${there.port}/b/${b.id}#${b.links.edit}`, { into: id }); assert.ok(first.gone); assert.equal(first.to.at, was); await until(() => s.state === 'live' && [...here.server.joined.links].some((l) => l !== first && l.to.at === `http://localhost:${there.port}`), 'live over the new address'); await end(s);
});
test('their board cannot be read over there: said as it is', async () => {
  const srv = http.createServer((q, a) => { q.resume(); a.writeHead(503); a.end('{"why":"unread"}'); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const here = await new Host().start(); assert.equal((await here.api('joined', { link: `http://127.0.0.1:${srv.address().port}/b/abcdefgh#${'z'.repeat(32)}` })).why, 'hurt'); await here.stop(); srv.close(); srv.closeAllConnections();
});

test('another version over there: said, and nothing more', async () => {
  const wss = new (await import('ws')).WebSocketServer({ host: '127.0.0.1', port: 0 }); await new Promise((r) => wss.on('listening', r)); wss.on('connection', (w) => w.on('message', () => w.close(4005, 'version'))); const here = await new Host().start(), { port } = wss.address();
  fs.writeFileSync(path.join(here.data, 'joined.json'), JSON.stringify({ format: 1, joined: [{ id: 'joined-one', at: `http://127.0.0.1:${port}`, board: 'abcdefgh', token: 'z'.repeat(32), name: 'X', added: 1 }] })); await here.stop(); await here.start(); const s = visit(here, 'joined-one'); assert.equal(await ended(s), 'other');
  const old = new WebSocket(`ws://127.0.0.1:${here.port}/join`), code = new Promise((r) => old.on('close', r)); old.on('open', () => old.send(JSON.stringify({ t: 'hello', v: PROTOCOL + 1, board: 'joined-one', key: KEY }))); assert.equal(await code, 4005); await here.stop(); wss.close(); for (const c of wss.clients) c.terminate();
});

test('pictures go both ways and are checked on the way', async () => {
  const { here, there, b, a, room, end } = await pair(), id = await join(here, linkOf(there, b)), s = visit(here, id); await live(s); const up = await s.putPicture(new Blob([PNG])); assert.deepEqual(up, { src: crypto.createHash('sha256').update(PNG).digest('hex'), w: 1, h: 1 });
  s.edit([['+', { id: 'a-picture', t: 'img', x: 0, y: 0, w: 50, h: 50, src: up.src }]]); await same(room, a, s); const r = await fetch(`${here.http}/api/j/${id}/pic/${up.src}`, { headers: { 'x-session': s.session } }); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/png'); assert.match(r.headers.get('content-security-policy'), /sandbox/); assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
  await assert.rejects(s.putPicture(new Blob(['<svg onload=alert(1)>'])), /picture/); assert.equal((await fetch(`${here.http}/api/j/${id}/pic/${'0'.repeat(64)}`, { headers: { 'x-session': s.session } })).status, 404); const l = await s.lately('acts'); assert.ok(l.some((x) => x.id === 'a-picture' && x.k === '+')); await end(s);
});

test('only the host key joins: guests of an own board can neither look nor send this PC anywhere', async () => {
  const { here, there, b, end } = await pair(), id = await join(here, linkOf(there, b)), own = await here.board(), g = person(here, own, 'edit'); await live(g);
  for (const p of ['joined', `joined/${id}/link`]) assert.equal((await here.api(p, undefined, { key: 'x'.repeat(30), raw: true })).status, 403); assert.equal((await here.api('joined', { link: linkOf(there, b) }, { key: own.links.edit, raw: true })).status, 403); assert.equal((await fetch(`${here.http}/api/j/${id}/all`, { headers: { 'x-session': g.session } })).status, 403);
  for (const key of [undefined, '', own.links.edit, { a: 1 }]) { const s = visit(here, id, { who: { key } }); assert.equal(await ended(s), 'key'); } const s = visit(here, id); await live(s); assert.equal((await fetch(`${here.http}/api/b/${own.id}/all`, { headers: { 'x-session': s.session } })).status, 403); const two = visit(here, await join(here, linkOf(there, await there.board()))); await live(two); assert.equal((await fetch(`${here.http}/api/j/${id}/all`, { headers: { 'x-session': two.session } })).status, 403);
  const foreign = new WebSocket(`ws://127.0.0.1:${here.port}/join`, { headers: { Origin: there.http } }); foreign.on('error', () => {}); assert.equal(await new Promise((r) => { foreign.on('unexpected-response', (q, a) => r(a.statusCode)); foreign.on('open', () => r('open')); }), 403); foreign.terminate(); await end(s, two, g);
});

test('link, secrets and the host key stay where they belong', async () => {
  const { here, there, b, end } = await pair(), id = await join(here, linkOf(there, b)), all = [], s = visit(here, id, { WebSocket: class extends WebSocket { constructor(...a) { super(...a); this.on('message', (d) => all.push(d.toString())); } } }); await live(s); const list = JSON.stringify((await here.api('state')).joined), file = JSON.parse(fs.readFileSync(path.join(here.data, 'joined.json'), 'utf8')).joined[0]; assert.ok(file.secret && file.member && file.token === b.links.edit);
  for (const x of [file.secret, file.token]) { assert.ok(!list.includes(x)); assert.ok(all.length > 2 && !all.join().includes(x)); assert.ok(!JSON.stringify([s.me, s.who, s.session]).includes(x)); assert.ok(!here.logs.join().includes(x)); } assert.equal(s.secrets, 0); assert.notEqual(s.session, there.server.sessions.keys().next().value); assert.ok(!here.logs.join().includes(KEY)); assert.equal((await here.api(`joined/${id}/link`)).link, linkOf(there, b)); await end(s);
});

test('the list survives damage: kept aside, the copy used, an unreadable one never written over', async () => {
  const { here, there, b, end } = await pair(), id = await join(here, linkOf(there, b)); await here.stop(); const f = path.join(here.data, 'joined.json'), prev = f.replace('.json', '.prev.json'); fs.writeFileSync(f, '{"joined":[{'); await here.start(); assert.equal((await here.api('state')).joined[0].id, id); assert.ok(fs.readdirSync(here.data).some((n) => n.includes('joined') && !['joined.json', 'joined.prev.json'].includes(n))); await here.stop();
  const whole = JSON.parse(fs.readFileSync(prev, 'utf8')); fs.writeFileSync(f, JSON.stringify({ joined: [null, 5, 'x', {}, ...whole.joined] })); await here.start(); assert.deepEqual((await here.api('state')).joined.map((e) => e.id), [id]); await here.stop(); // lines that are no boards never keep the app from starting
  fs.rmSync(f); fs.rmSync(prev); fs.mkdirSync(f); await here.start(); assert.equal((await here.api('joined', { link: linkOf(there, b) })).why, 'unread'); assert.ok(fs.statSync(f).isDirectory()); await end();
});
