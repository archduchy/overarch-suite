// The licence text for guests, and what the door says about it and about the internet tunnel. The text is made up and lies in a folder of the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { doorSays } from '../host/outside.mjs';
import { Host, folder, root, until } from './help.mjs';

const TEXT = 'A made-up licence, only for this test.\nÄ second line.\n', SECRET = 'nobody may read this';
const made = (text = TEXT) => { const d = folder(), f = path.join(d, 'LICENSE.txt'); fs.writeFileSync(f, text); fs.writeFileSync(path.join(d, 'secret.txt'), SECRET); return f; };
// Exactly this address, with nothing tidied up on the way
const raw = (h, p, o = {}) => new Promise((ok, bad) => { const q = http.request({ host: '127.0.0.1', port: h.port, path: p, method: o.method || 'GET', headers: o.headers || {} }, (a) => { const l = []; a.on('data', (d) => l.push(d)); a.on('end', () => ok({ status: a.statusCode, heads: a.headers, text: Buffer.concat(l).toString('utf8') })); }); q.on('error', bad); q.end(o.body); });
const door = async (h, b, host) => { const r = await raw(h, `/api/b/${b.id}/door`, { method: 'POST', body: JSON.stringify({ token: b.links.edit }), headers: host ? { host } : {} }); return r.status === 200 ? JSON.parse(r.text) : r.status; };

test('without the file nothing is served and nobody hears of it', async () => {
  const h = await new Host().start(), b = await h.board(); assert.equal((await raw(h, '/licence')).status, 404); assert.equal((await raw(h, '/licence', { method: 'HEAD' })).status, 404); assert.deepEqual(await door(h, b), { name: 1, pass: 0 }); await h.stop();
});

test('with the file anybody can read it as plain text, without a key or a link', async () => {
  const h = await new Host({ licence: made() }).start(), b = await h.board(), r = await raw(h, '/licence'); assert.equal(r.status, 200); assert.equal(r.text, TEXT); assert.equal(r.heads['content-type'], 'text/plain; charset=utf-8'); assert.equal(r.heads['x-content-type-options'], 'nosniff'); assert.match(r.heads['content-security-policy'], /^default-src 'none'/);
  const k = await raw(h, '/licence', { method: 'HEAD' }); assert.equal(k.status, 200); assert.equal(k.text, ''); assert.equal(+k.heads['content-length'], Buffer.byteLength(TEXT)); assert.equal((await raw(h, '/licence', { method: 'POST', body: 'x' })).status, 404); assert.equal((await raw(h, '/licence', { headers: { host: 'evil.example' } })).status, 421);
  const d = await door(h, b); assert.deepEqual(d, { name: 1, pass: 0, licence: 1 }); fs.rmSync(h.o.licence); assert.equal((await raw(h, '/licence')).status, 404); assert.deepEqual(await door(h, b), { name: 1, pass: 0 }, 'taken away while the host runs'); await h.stop();
});

test('no other file can be reached through that address', async () => {
  const h = await new Host({ licence: made() }).start();
  for (const p of ['/licence/', '/licence/../secret.txt', '/licence/../../secret.txt', '/licence/..%2fsecret.txt', '/licence/..%2F..%2Fdata%2Fhost.json', '/licence/%2e%2e/secret.txt', '/licence/%2e%2e%2fsecret.txt', '/licence%2f..%2fsecret.txt', '/licence..%5csecret.txt', '/licence\\..\\secret.txt', '/licence%00', '/licence%00.txt', '/licence.txt', '/LICENSE.txt', '/LICENCE', '/Licence', '/license', '/%6cicence', '/licence::$DATA', '/licence/secret.txt', '/licence;secret.txt', '/p/../LICENSE.txt', '/p/LICENSE.txt', '/p/..%2f..%2fLICENSE.txt', '/secret.txt']) {
    const r = await raw(h, p); assert.equal(r.status, 404, p); assert.ok(!r.text.includes(SECRET) && !r.text.includes('made-up'), p);
  }
  for (const p of ['/licence?file=secret.txt', '/licence?/../secret.txt', '/licence?f=../../data/host.json']) assert.equal((await raw(h, p)).text, TEXT, p); await h.stop();
});

test('an empty file, one that is too big and a folder of that name count as none', async () => {
  const big = made('x'.repeat(100_001)), none = made(''), dir = path.join(folder(), 'LICENSE.txt'); fs.mkdirSync(dir);
  for (const licence of [big, none, dir]) { const h = await new Host({ licence }).start(), b = await h.board(); assert.equal((await raw(h, '/licence')).status, 404); assert.deepEqual(await door(h, b), { name: 1, pass: 0 }); await h.stop(); }
  const h = await new Host({ licence: made('x'.repeat(100_000)) }).start(); assert.equal((await raw(h, '/licence')).text.length, 100_000); await h.stop();
});

test('the door says cloud only to who comes through the tunnel, and only while it is on', async () => {
  const fake = path.join(folder(), 'fake.mjs'), name = 'some-words-here.trycloudflare.com'; fs.writeFileSync(fake, `console.error('INF |  https://${name}  |'); setInterval(()=>{},1000);`); process.env.COMMONS_CLOUDFLARED = fake; // a stand-in: nothing goes online
  const h = await new Host().start(), b = await h.board(); assert.equal(await door(h, b, name), 421); assert.deepEqual(await door(h, b), { name: 1, pass: 0 }); await h.api('reach', { internet: true }); await until(() => h.server.tunnel.state === 'on', 'the address');
  assert.deepEqual(await door(h, b, name), { name: 1, pass: 0, cloud: 1 }); assert.deepEqual(await door(h, b, name.toUpperCase()), { name: 1, pass: 0, cloud: 1 }); assert.deepEqual(await door(h, b), { name: 1, pass: 0 }, 'on this PC'); assert.equal((await raw(h, '/licence', { headers: { host: name } })).status, 404);
  await h.api('reach', { internet: false }); assert.equal(await door(h, b, name), 421); assert.deepEqual(await door(h, b), { name: 1, pass: 0 }); await h.stop(); delete process.env.COMMONS_CLOUDFLARED;
});

test('a board of somebody else: cloud comes from its address, the licence from the own host', async () => {
  const r = { status: 200, body: Buffer.from('{"name":1,"pass":0,"cloud":1,"licence":1,"evil":1}') }; assert.deepEqual(doorSays('https://some-words.trycloudflare.com', r), { name: 1, pass: 0, cloud: 1 }); assert.deepEqual(doorSays('http://192.168.1.5:4390', r), { name: 1, pass: 0 }); assert.deepEqual(doorSays('https://trycloudflare.com.example.org', r), { name: 1, pass: 0 });
  const here = await new Host({ licence: made() }).start(), there = await new Host().start(), b = await there.board(), { id } = await here.api('joined', { link: `${there.http}/b/${b.id}#${b.links.edit}` }); assert.deepEqual(await here.api(`joined/${id}/door`, {}), { name: 1, pass: 0, licence: 1 });
  fs.rmSync(here.o.licence); assert.deepEqual(await here.api(`joined/${id}/door`, {}), { name: 1, pass: 0 }); await here.stop(); await there.stop();
});

test('the app reads the licence from one fixed place', async () => { const { Server } = await import('../host/server.mjs'), s = new Server({ root, data: folder(), key: 'x'.repeat(30), brand: { name: 'Test' }, version: '0', settings: {} }); assert.equal(s.licenceFile, path.join(root, 'LICENSE.txt')); });
