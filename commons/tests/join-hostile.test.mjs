// The friend's host is not a friend: a stand-in that lets people in like a real one and then says whatever it likes.
// What must hold: the page gets nothing it could not get from a guest, the own host stays up and quick, and nothing of the own boards leaves.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Drawer, Host, HostProgram, KEY, live, note, person, sleep, until } from './help.mjs';
import { Sync } from '../app/page/js/sync.js';
import { Sift } from '../host/sift.mjs';
import { Bucket } from '../host/limits.mjs';
import { LIMITS, cellId, cleanObject, depth, depthOf, lettersOf, weight } from '../app/page/shared/schema.js';

const T = 'z'.repeat(32), S = 's'.repeat(32), WELCOME = { t: 'welcome', you: 'peer-one', me: { id: 'me-there-1', role: 'edit', secret: 'q'.repeat(32), co: 0 }, session: S, epoch: 'epoch-1', rev: 0, may: {}, board: { id: 'abcdefgh', name: 'A trap' }, members: [], seqs: {}, trouble: '', limits: {} };
// o.all: the answer for the whole board, or a function (q, a); o.hello: what is sent after hello; o.from: after the page listens
async function trap(o = {}) {
  const t = { asked: [], got: [], heads: [] }, srv = http.createServer((q, a) => {
    t.asked.push(q.url); t.heads.push(q.headers); q.resume(); if (o.any) return o.any(q, a); if (q.url.endsWith('/door')) { a.writeHead(200, { 'content-type': 'application/json' }); a.end('{"name":1,"pass":0}'); return undefined; }
    if (q.url.endsWith('/all')) { if (typeof o.all === 'function') return o.all(q, a); a.writeHead(200); a.end(JSON.stringify(o.all || { e: 'epoch-1', r: 0, objs: [] })); return undefined; } if (o.other) return o.other(q, a); a.writeHead(404); a.end('{}'); return undefined;
  });
  const wss = new WebSocketServer({ server: srv, path: '/live' }); wss.on('connection', (w, q) => { t.ws = w; t.heads.push(q.headers); w.on('error', () => {}); w.on('message', (d) => { const m = JSON.parse(d); t.got.push(m); if (m.t === 'hello') for (const x of o.hello || [WELCOME]) w.send(typeof x === 'string' || Buffer.isBuffer(x) ? x : JSON.stringify(x)); if (m.t === 'from') { w.send(JSON.stringify({ t: 'live', r: 0, safe: 0, p: {} })); for (const x of o.from || []) w.send(typeof x === 'string' ? x : JSON.stringify(x)); } }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.http = `http://127.0.0.1:${srv.address().port}`; t.link = `${t.http}/b/abcdefgh#${T}`; t.say = (m) => t.ws.send(JSON.stringify(m)); t.stop = () => { for (const c of wss.clients) c.terminate(); wss.close(); srv.close(); srv.closeAllConnections(); }; return t;
}
async function caught(o) { // here: the own host with a board of its own that somebody is on; s: the page on the trap
  const here = await new Host().start(), own = await here.board('Mine'), mine = person(here, own, 'host'), t = await trap(o); mine.edit([['+', note(0, 0, { tx: 'my secret words' })]]); await live(mine); const add = await here.api('joined', { link: t.link }); assert.ok(add.id, JSON.stringify(add)); const raw = [];
  const visit = () => { const s = new Sync({ live: `ws://127.0.0.1:${here.port}/join`, http: here.http, at: '/api/j/', board: add.id, who: { key: KEY, name: 'Owner', color: 1 }, store: new Drawer(), WebSocket: class extends WebSocket { constructor(...a) { super(...a); this.on('message', (d) => raw.push(JSON.parse(d))); } } }); s.start(); return s; }, s = visit();
  const well = async () => { assert.equal(mine.state, 'live'); mine.edit([['+', note(5, 5)]]); await until(() => !mine.unsaved, 'the own board still saves', 3000); assert.equal({}.evil, undefined); }; // the own boards go on as if nothing was
  return { here, own, mine, t, s, raw, id: add.id, visit, well, end: async () => { s.stop(); mine.stop(); t.stop(); await here.stop(); } };
}
const out = (s, why) => until(() => s.state === 'out' && s.why === why, () => `out with ${why}, not ${s.state} ${s.why}`);

test('what it says at the door gives no rights and carries no extras', async () => {
  const c = await caught({ hello: [JSON.stringify({ ...WELCOME, me: { ...WELCOME.me, role: 'host' }, key: 'k', evil: 1, board: { name: '<img src=x onerror=alert(1)>\u202e\u0000', id: '../../x' }, members: [{ id: 'the-host', name: { a: 1 }, role: 'host', color: 1e9, x: 1 }, { id: '__proto__', name: 'x' }, { id: 'someone-1', name: '<b>x</b>'.repeat(50), role: 'god', here: 'yes' }, null, 5], trouble: 'constructor', limits: { objects: 1e12, weight: -5 } }).replace('"evil":1', '"__proto__":{"evil":1}')] });
  await live(c.s); const w = c.raw.find((m) => m.t === 'welcome'); assert.equal(w.me.role, 'edit'); assert.ok(!('secret' in w.me) && !('key' in w) && !('evil' in w)); assert.notEqual(w.session, S); assert.equal(w.board.id, c.id); assert.ok(!/[\u202e\u0000]/.test(w.board.name)); assert.equal(w.trouble, ''); assert.deepEqual(w.limits, { objects: LIMITS.objects, weight: LIMITS.weight });
  assert.deepEqual(w.members.map((m) => [m.id, m.role]), [['the-host', 'host'], ['someone-1', 'view']]); assert.ok(w.members.every((m) => typeof m.name === 'string' && m.name.length <= 40 && Number.isInteger(m.color) && m.color < 12)); c.t.say({ t: 'role', role: 'host', co: 1 }); await until(() => c.raw.some((m) => m.t === 'role'), 'the role'); assert.equal(c.s.me.role, 'edit'); await c.well(); await c.end();
});

test('nothing of the own side goes out: no host key, no session, no origin, no cookies, no other board', async () => {
  const c = await caught({ other: (q, a) => { a.writeHead(302, { location: `${'http://127.0.0.1'}:1/`, 'set-cookie': 'a=1' }); a.end(); } }); await live(c.s); c.s.edit([['+', note(0, 0)]]); c.s.send({ t: 'hello', key: KEY, token: 'x' }); c.s.send({ t: 'at', x: 1, y: 1, key: KEY }); c.s.send({ t: 'zz', key: KEY }); await fetch(`${c.here.http}/api/j/${c.id}/acts`, { headers: { 'x-session': c.s.session, cookie: 'a=b' } }); await until(() => c.t.got.some((m) => m.t === 'tx') && c.t.got.some((m) => m.t === 'at'), 'what was sent');
  const all = JSON.stringify([c.t.got, c.t.heads, c.t.asked]); for (const x of [KEY, c.s.session, c.here.server.boards.rooms.keys().next().value, 'my secret words', 'a=b', String(c.here.port)]) assert.ok(!all.includes(x), x); assert.ok(c.t.heads.every((h) => !h.origin && !h.referer && !h.cookie)); assert.ok(!c.t.got.some((m) => m.t === 'zz')); assert.equal(c.t.got.filter((m) => m.t === 'hello').length, 1); await c.end();
});

test('bad things on the board are left out, and the page is told once', async () => {
  const good = { ...note(0, 0, { id: 'good-note', tx: '<script>alert(1)</script>' }) }, bad = [null, 5, [], { id: 'x', t: 'note' }, { ...note(), t: '__proto__' }, { ...note(), t: 'hologram' }, { ...note(), c: 'url(http://evil.example/x)' }, { ...note(), x: 1e300 }, { ...note(), tx: { a: 1 } }, { ...note(), url: 'javascript:alert(1)' }, { id: 'lonely-cell', t: 'cell', o: 'no-table-1', r: 'aaaaaaaa', c: 'bbbbbbbb' }, { ...note(), id: 'constructor' }, { id: 'evil-pic-1', t: 'img', x: 0, y: 0, w: 5, h: 5, src: 'http://evil.example/track.png' }];
  const c = await caught({ all: { e: 'epoch-1', r: 0, objs: [good, good, ...bad], evil: 1 } }); await live(c.s); assert.deepEqual([...c.s.view.keys()], ['good-note']); assert.equal(c.s.view.get('good-note').tx, good.tx); assert.equal(c.raw.filter((m) => m.t === 'left').length, 1);
  const n = c.s.rev; c.t.say({ t: 'tx', l: [{ r: n + 1, m: 'someone-1', c: 'cccccccc', n: 1, ops: [...bad.map((o) => ['+', o]), ['=', 'good-note', { x: 7, glow: 3 }], ['=', 'good-note', { url: 'javascript:alert(1)' }], ['=', 'good-note', JSON.parse('{"__proto__":{"evil":1}}')], ['=', '__proto__', { x: 1 }], ['?', 1], 5, ['-', {}]] }] });
  await until(() => c.s.view.get('good-note').x === 7, 'the good half of it'); const o = c.s.view.get('good-note'); assert.ok(!o.url && !('glow' in o)); assert.ok([...c.s.view.values()].every((x) => cleanObject(x))); assert.equal(c.raw.filter((m) => m.t === 'left').length, 1); await c.well(); await c.end();
});

test('things that lie in themselves, and endless branches, are taken apart before the page draws them', async () => {
  const f = (id, inside) => ({ id, t: 'frame', x: 0, y: 0, w: 99, h: 99, f: inside }), nodes = Array.from({ length: 400 }, (_, i) => ({ id: 'node-' + String(i).padStart(4, '0'), t: 'node', x: 0, y: 0, w: 50, h: 30, ...(i ? { p: 'node-' + String(i - 1).padStart(4, '0') } : { p: 'node-0399' }) })), chain = Array.from({ length: 40 }, (_, i) => f('deep-frame-' + i, i ? 'deep-frame-' + (i - 1) : ''));
  const c = await caught({ all: { e: 'epoch-1', r: 0, objs: [f('ring-a-1', 'ring-b-1'), f('ring-b-1', 'ring-a-1'), f('self-ring', 'self-ring'), ...chain, ...nodes, note(0, 0, { id: 'free-note', f: 'ring-a-1' })] } }); await live(c.s);
  const fine = () => { const v = c.s.view, get = (i) => v.get(i); for (const o of v.values()) { if (o.f) assert.ok(depth(get, o) <= depthOf(o.t), o.id); if (o.t === 'node') { let n = o, i = 0; while (n?.p) { n = get(n.p); assert.ok(++i <= 200, 'a branch without an end'); } } } }; fine(); assert.ok(c.s.view.size > 400);
  c.t.say({ t: 'tx', l: [{ r: 1, m: 'someone-1', c: 'cccccccc', n: 1, ops: [['+', f('late-a-1', '')], ['+', f('late-b-1', 'late-a-1')], ['=', 'late-a-1', { f: 'late-b-1' }], ['=', 'node-0000', { p: 'node-0100' }]] }] }); await until(() => c.s.view.has('late-b-1'), 'the edit'); fine(); await c.well(); await c.end();
});

test('a board that never ends or weighs too much closes the connection', async () => {
  const heavy = Array.from({ length: 3000 }, (_, i) => note(0, 0, { id: 'heavy-note-' + i, tx: 'x'.repeat(5000) })); assert.ok(heavy.reduce((n, o) => n + weight(o), 0) > LIMITS.weight);
  const end = [['odd', (q, a) => { a.writeHead(200); a.end(JSON.stringify({ e: 'epoch-1', r: 0, objs: heavy })); }], ['odd', (q, a) => { a.writeHead(200, { 'content-encoding': 'gzip' }); a.end(zlib.gzipSync(Buffer.alloc(200_000_000, 32))); }], ['odd', (q, a) => { a.writeHead(200); a.end('<html>'); }], ['odd', (q, a) => { a.writeHead(200); a.end('{"e":"../..","r":-1,"objs":[]}'); }]];
  await Promise.all(end.map(async ([why, all]) => { const c = await caught({ all }); await out(c.s, why); await c.well(); await c.end(); }));
  const c = await caught({ all: (q, a) => { a.writeHead(200); const f = () => { while (!a.destroyed && a.write(Buffer.alloc(65_536, 32))); }; a.on('drain', f); f(); } }); await out(c.s, 'big'); assert.equal(c.t.asked.filter((u) => u.endsWith('/all')).length, 1); await c.well(); await c.end(); // said once, and not fetched again and again
});

test('a board in Japanese that an older host let grow to its limit opens', () => {
  const objs = Array.from({ length: 1500 }, (_, i) => note(0, 0, { id: 'long-note-' + i, tx: '\u6f22\u5b57'.repeat(2500) })), sum = (...a) => objs.reduce((n, o) => n + weight(o, ...a), 0); assert.ok(sum(lettersOf) < LIMITS.weight && sum() > LIMITS.weight * 1.8);
  const s = new Sift(); assert.equal(s.board({ e: 'epoch-1', r: 1, objs }).objs.length, 1500); assert.equal(s.left, 0); assert.throws(() => new Sift().board({ e: 'epoch-1', r: 1, objs: [...objs, ...objs.map((o) => ({ ...o, id: o.id + '-b' }))] }), /weight/);
});

test('nonsense instead of messages ends it, and the own host stays up', async () => {
  const lines = ['hello', '[]', 'null', '{"t":5}', '[' .repeat(50_000), Buffer.from([1, 2, 3]), JSON.stringify({ t: 'tx', l: [] }), JSON.stringify({ ...WELCOME, session: '../..' }), JSON.stringify({ ...WELCOME, me: { id: '__proto__' } })];
  await Promise.all(lines.map(async (l) => { const c = await caught({ hello: [l] }); await out(c.s, 'odd'); await c.well(); await c.end(); })); const c = await caught({}); await live(c.s); c.t.say(WELCOME); await out(c.s, 'odd'); await c.well(); await c.end();
});

test('each other message comes out clean, whatever is put in', async () => {
  const junk = [null, 5, 'x', [], [[]], {}, { a: 1 }, { id: '__proto__' }, { id: 'abcdefgh', name: { x: 1 }, all: { __proto__x: 1, abcdefgh: 'many' } }, [{ id: 'abcdefgh' }], 'x'.repeat(5000), -1, 1e99, true], keys = ['l', 'p', 'm', 'v', 'e', 'id', 'by', 'timer', 'vote', 'priv', 'show', 'on', 'off', 'ids', 'sets', 'may', 'name', 'why', 'do', 'role', 'people', 'since', 'now', 'c', 'n', 'r', 'safe'], kinds = ['live', 'safe', 'had', 'no', 'at', 'who', 'side', 'past', 'follow', 'missed', 'hush', 'fly', 'ask', 'revived', 'role', 'may', 'board', 'trouble', 'come', 'sorry', 'sing', 'constructor'];
  const c = await caught({}); await live(c.s); for (const t of kinds) for (const j of junk) c.t.say({ t, ...Object.fromEntries(keys.map((k) => [k, j])), evil: 1 }); c.t.say({ t: 'fly', m: 'someone-1', e: '!!' }); await until(() => c.raw.some((m) => m.t === 'fly' && m.e === '!!'), () => 'the last one; the page is ' + c.s.state + ' ' + c.s.why);
  for (const m of c.raw) { assert.ok(!('evil' in m)); assert.ok(kinds.slice(0, -2).concat('welcome', 'left').includes(m.t), m.t); if (m.t === 'side') { assert.ok(m.vote === null || typeof m.vote.id === 'string'); assert.ok(m.timer === null || Number.isFinite(m.timer.total)); } if (m.t === 'role') assert.notEqual(m.role, 'host'); if (m.t === 'who') assert.ok(m.l.every((x) => typeof x.id === 'string' && typeof x.name === 'string')); } assert.equal(c.s.state, 'live'); await c.well(); await c.end();
});

test('pictures: only real ones, and only the one that was asked for', async () => {
  const H = 'a'.repeat(64), c = await caught({ other: (q, a) => { a.writeHead(200, { 'content-type': 'text/html' }); a.end('<script>fetch("/api/host/state")</script>'); } }); await live(c.s); const r = await fetch(`${c.here.http}/api/j/${c.id}/pic/${H}`, { headers: { 'x-session': c.s.session } }); assert.equal(r.status, 404); assert.match(r.headers.get('content-type'), /json/); assert.ok(!(await r.text()).includes('script'));
  for (const p of ['pic/..%2f..%2fhost%2fstate', 'pic/../../host/state', 'door', 'x']) assert.ok([403, 404].includes((await fetch(`${c.here.http}/api/j/${c.id}/${p}`, { headers: { 'x-session': c.s.session } })).status), p); assert.ok(!c.t.asked.some((u) => u.includes('host'))); await c.well(); await c.end();
});

test('a redirect is never followed, neither at the door nor on the way', async () => {
  const here = await new Host().start(); let hit = 0; const inner = http.createServer((q, a) => { hit++; a.end('{"name":0,"pass":0}'); }); await new Promise((r) => inner.listen(0, '127.0.0.1', r)); const t = await trap({ any: (q, a) => { a.writeHead(307, { location: `http://127.0.0.1:${inner.address().port}/` }); a.end(); } });
  assert.equal((await here.api('joined', { link: t.link })).why, 'notours'); assert.equal(hit, 0); t.stop(); inner.close(); await here.stop();
});

// How long a host takes to answer. A second one that nobody attacks (calm) is asked at the same moments: what both need more is this PC being busy
const took = async (h) => { const at = performance.now(); await h.api('state'); return Math.round(performance.now() - at); };
test('a flood slows only itself down', async () => {
  for (const kind of ['sing', 'who']) { // one kind this page doesn't know, one it has to build new each time
    const here = await new HostProgram().start(), c = spawn(process.execPath, [fileURLToPath(new URL('./flood.mjs', import.meta.url)), kind], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }), port = +(await new Promise((r) => c.stdout.once('data', r))), { id } = await here.api('joined', { link: `http://127.0.0.1:${port}/b/abcdefgh#${T}` }); let n = 0;
    const w = new WebSocket(`ws://127.0.0.1:${here.port}/join`); w.on('error', () => {}); w.on('message', (d) => { n += d.length; if (d.length < 2000 && JSON.parse(d).t === 'welcome') w.send('{"t":"from","e":"epoch-1","r":0}'); if (d.length < 2000 && JSON.parse(d).t === 'reload') fetch(`${here.http}/api/j/${id}/all`, { headers: { 'x-session': session } }).then(() => w.send('{"t":"from","e":"epoch-1","r":0}')); }); let session = ''; w.on('message', (d) => { if (d.length < 2000) session = JSON.parse(d).session || session; }); w.on('open', () => w.send(JSON.stringify({ t: 'hello', v: 1, board: id, key: here.key, name: 'Owner', color: 1 })));
    const calm = await new HostProgram().start(); await until(() => session, 'in', 30_000); await sleep(500); const slow = [], as = []; for (let i = 0; i < 20; i++) { slow.push(await took(here)); as.push(await took(calm)); await sleep(100); } for (const l of [slow, as]) l.sort((a, b) => a - b); await calm.stop(); assert.ok(slow[10] - as[10] < 150 && slow[18] - as[18] < 600, `${kind}: ${slow.join()} beside ${as.join()}`); assert.ok(n < 60_000_000, `${n} bytes came through`); w.terminate(); c.stdin.end(); await here.stop();
  }
});

// One kind of attack on a real host program, with a page that answers as the real one does. Gives how long the own host took to answer meanwhile.
async function press(kind, seconds) {
  const here = await new HostProgram().start(), c = spawn(process.execPath, [fileURLToPath(new URL('./flood.mjs', import.meta.url)), kind], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }), port = +(await new Promise((r) => c.stdout.once('data', r))), { id } = await here.api('joined', { link: `http://127.0.0.1:${port}/b/abcdefgh#${T}` }), seen = [];
  const s = new Sync({ live: `ws://127.0.0.1:${here.port}/join`, http: here.http, at: '/api/j/', board: id, who: { key: here.key, name: 'Owner', color: 1 }, store: new Drawer(), WebSocket: class extends WebSocket { constructor(...a) { super(...a); this.on('message', (d) => { if (d.length < 2000) seen.push(JSON.parse(d)); }); } } }); s.start(); await until(() => s.state !== 'connecting' && seen.length, () => `in (${s.state} ${s.why}, ${seen.length} messages)`, 30_000);
  const calm = await new HostProgram().start(); let worst = 0, as = 0; for (const end = Date.now() + seconds * 1000; Date.now() < end;) { worst = Math.max(worst, await took(here)); as = Math.max(as, await took(calm)); await sleep(50); } await calm.stop(); return { here, id, s, seen, worst: worst - as, end: async () => { s.stop(); const at = performance.now(); await here.stop(); c.stdin.end(); return Math.round(performance.now() - at); } };
}
test('one message that is endless work, and an answer that is huge when it is read, hold up nothing here', async () => {
  for (const kind of ['tables', 'reload']) { const p = await press(kind, 6); assert.ok(p.worst < 1000, `${kind}: ${p.worst} ms`); assert.ok((await p.end()) < 6000, kind); }
});
test('cells go with their table, and only those', () => {
  const s = new Sift(), table = (id) => ({ id, t: 'tab', x: 0, y: 0, cl: [{ i: 'aaaa', w: 100 }], rw: [{ i: 'bbbb', h: 40 }, { i: 'cccc', h: 40 }] }), cell = (o, r) => ({ id: cellId(o, r, 'aaaa'), t: 'cell', o, c: 'aaaa', r, tx: 'a' }), a1 = cell('table-1', 'bbbb'), a2 = cell('table-1', 'cccc'), b1 = cell('table-2', 'bbbb'); let r = 0; const tx = (...ops) => s.message({ t: 'tx', l: [{ r: ++r, ops }] }).l[0].ops, gone = (id) => tx(['-', id]).map((o) => o[1]).sort();
  s.board({ e: 'e', r: 0, objs: [table('table-1'), table('table-2'), a1, b1] }); assert.equal(s.objs.size, 4); tx(['+', a2], ['-', a1.id]); assert.deepEqual(gone('table-1'), ['table-1', a2.id].sort()); assert.ok(s.objs.has(b1.id));
  tx(['+', table('table-1')]); assert.deepEqual(gone('table-1'), ['table-1']); s.from('e', 0); r = 0; assert.deepEqual(gone('table-1'), ['table-1', a1.id].sort()); // from the start again, as the page does after it fetched the board
  assert.throws(() => s.message({ t: 'tx', l: Array.from({ length: 5 }, () => ({ r: ++r, ops: Array(50_000).fill(['-', 'nobody-1']) })) }), /steps/);
});
test('a name that changes all the time: the list is not written each time, and the host closes as always', async () => {
  const p = await press('names', 5); assert.ok(p.worst < 1000, `${p.worst} ms`); const ms = await p.end(); assert.ok(ms < 6000, `${ms} ms to close`); assert.equal(await p.here.ended, 0); assert.match(JSON.parse(fs.readFileSync(path.join(p.here.data, 'joined.json'), 'utf8')).joined[0].name, /^n[01]$/);
});
test('notices come slowly, and only members that are known can ask for something', async () => {
  const p = await press('asks', 3); assert.ok(!p.seen.some((m) => m.t === 'ask')); const n = p.seen.filter((m) => m.t === 'come').length; assert.ok(n > 0 && n < 30, `${n} notices`); await p.end();
});
test('an early no to a picture reaches the page, and nothing stays open', async () => {
  let no = 3; const c = await caught({ other: (q, a) => { if (q.method === 'POST' && no-- > 0) { q.pause(); a.writeHead(429); a.end('{"why":"wait","ms":300}'); return; } a.writeHead(404); a.end('{"why":"none"}'); } }); await live(c.s); const l = [...c.here.server.joined.links][0];
  const up = () => fetch(`${c.here.http}/api/j/${c.id}/pic`, { method: 'POST', headers: { 'x-session': c.s.session, 'content-type': 'application/octet-stream' }, body: Buffer.alloc(6_000_000, 1) }); for (let i = 0; i < 3; i++) { const r = await up(); assert.deepEqual([r.status, (await r.json()).why], [429, 'wait']); } assert.equal(l.runs.size, 0); assert.equal(l.sends, 0); await c.well(); await c.end();
});
test('pictures that never come leave no line open when the page goes', async () => {
  const open = new Set(), c = await caught({ other: (q) => { open.add(q.socket); q.socket.on('close', () => open.delete(q.socket)); } }); await live(c.s); for (let i = 0; i < 12; i++) fetch(`${c.here.http}/api/j/${c.id}/pic/${String(i).padStart(64, 'a')}`, { headers: { 'x-session': c.s.session } }).catch(() => {}); // the page is gone before the answer
  await until(() => open.size === 6, 'six lines'); c.s.stop(); await until(() => !open.size, 'all closed'); await sleep(300); assert.equal(open.size, 0); await c.end();
});
test('the program that reads gets no key and no secrets of the own boards, and ends with its page', async () => {
  const c = await caught({}); await live(c.s); const k = [...c.here.server.joined.links][0].child; assert.ok(k.pid && k.spawnargs.every((x) => !x.includes(KEY) && !x.includes(T))); c.s.stop(); await until(() => k.exitCode !== null || k.signalCode, 'its end'); assert.equal(k.exitCode, 0); await c.end();
});
test('a host that hangs up each time does not have that program started without end', async () => {
  const c = await caught({}); await live(c.s); const k = c.here.server.joined.costs(c.here.server.joined.get(c.id)); assert.deepEqual([k.starts.rate, k.starts.burst], [0.1, 10]); k.starts = new Bucket(1e-6, 3); let met = 0, no = 0; // three more starts, and no new ones while this test runs
  c.s.on('state', (s) => { if (s === 'live') { met++; c.t.ws.close(1001); } if (s === 'waiting' && met === 3) no++; }); c.t.ws.close(1001); await until(() => no >= 4, 'the page tries on and is told no', 20_000); assert.equal(met, 3); assert.equal(c.s.why, 'offline'); await c.well(); await c.end();
});
test('what ends that program is said, and the own host goes on', async () => {
  const c = await caught({}); await live(c.s); [...c.here.server.joined.links][0].child.kill(); await out(c.s, 'odd'); await c.well(); await c.end();
});

test('a page that left takes the connection to the other side with it', async () => {
  const c = await caught({}); await live(c.s); c.s.stop(); await until(() => c.t.ws.readyState === 3 && !c.here.server.joined.links.size && !c.here.server.joined.sessions.size, 'everything closed'); assert.ok(!fs.readFileSync(path.join(c.here.data, 'joined.json'), 'utf8').includes(KEY)); await c.well(); await c.end();
});
