// How much fits: long texts, big pictures, a board with as many things as it may have, a full room.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Host, HostProgram, Raw, live, note, person, same, sleep, until } from './help.mjs';
import { LIMITS, newId, picFits, weight } from '../app/page/shared/schema.js';
import { HOST } from '../host/limits.mjs';

const head = (w, h, size = 80) => { const p = Buffer.alloc(size, 7); p.writeUInt32BE(0x89504e47, 0); p.writeUInt32BE(0x0d0a1a0a, 4); p.write('IHDR', 12, 'latin1'); p.writeUInt32BE(w, 16); p.writeUInt32BE(h, 20); return p; };
const up = async (h, b, session, body) => { const x = await fetch(`${h.http}/api/b/${b.id}/pic`, { method: 'POST', headers: { 'x-session': session }, body }); return { code: x.status, ...await x.json() }; };
// An upload that says it is `size` long and stops after `part`
const slow = (h, b, session, size, part) => { const q = http.request(`${h.http}/api/b/${b.id}/pic`, { method: 'POST', headers: { 'x-session': session, 'content-length': size } }); q.over = new Promise((r) => { q.on('error', () => r('cut')); q.on('response', (a) => { a.resume(); r(a.statusCode); }); }); q.write(part); return q; };

test('texts: 6,000 letters, not one more', async () => {
  const h = await new Host().start(), b = await h.board(), A = person(h, b), B = person(h, b), raw = new Raw(h); await live(A, B); await raw.in(b); const n = note(0, 0, { tx: 'ü'.repeat(6000) }); assert.equal(LIMITS.text, 6000); A.edit([['+', n]]); await until(() => B.view.has(n.id), 'there'); assert.equal(B.view.get(n.id).tx.length, 6000);
  const r = await raw.tx([['=', n.id, { tx: 'x'.repeat(6001) }]]); assert.ok(r.t === 'no' || B.view.get(n.id).tx.length <= 6000); assert.ok(B.view.get(n.id).tx.length <= 6000); A.stop(); B.stop(); await h.stop();
});

test('the size of a board counts what its letters take on the disk, in every script', () => {
  for (const [what, tx] of [['plain', 'word '.repeat(1000)], ['Japanese', '\u6f22\u5b57'.repeat(2500)], ['Greek', '\u03b1\u03b2 '.repeat(1600)], ['emoji', '\ud83d\ude42'.repeat(2500)]]) for (const o of [note(0, 0, { tx }), { ...note(), t: 'card', tx: 'a', ds: tx }]) { const real = Buffer.byteLength(JSON.stringify(o)), n = weight(o); assert.ok(n >= real * 0.95 && n < real * 2.2, `${what}: ${n} for ${real}`); }
});
test('pictures: 8192 x 4096 and 30 MB, straight to the disk; what breaks off leaves nothing', async () => {
  const h = await new Host().start(), b = await h.board(), A = person(h, b); await live(A); const R = await h.room(b.id), dir = path.join(R.dir, 'pics'), send = (body) => up(h, b, A.session, body); for (const [w, t, ok] of [[8192, 4096, 1], [4096, 8192, 1], [8192, 4097, 0], [8193, 5, 0], [5000, 5000, 0], [4096, 4096, 1], [0, 5, 0]]) { assert.equal(picFits(w, t), !!ok); const r = await send(head(w, t)); assert.equal(r.src ? 1 : 0, ok, `${w} x ${t}`); if (!ok) assert.equal(r.why, 'picture'); }
  assert.equal(fs.readdirSync(dir).length, 3); const big = head(8192, 4096, LIMITS.imageBytes), p = await send(big); assert.equal(p.src, crypto.createHash('sha256').update(big).digest('hex')); assert.ok(fs.readFileSync(path.join(dir, p.src + '.png')).equals(big)); assert.equal((await send(big)).src, p.src, 'the same again'); assert.equal(R.pics.size, 4); assert.equal(R.picBytes, 240 + big.length);
  assert.equal((await send(Buffer.alloc(LIMITS.imageBytes + 1))).why, 'big'); assert.equal((await up(h, b, 'nobody', head(5, 5))).code, 403);
  // no length given in advance: counted as it comes
  R.bucket(A.me.id, 'upload').left = 60_000_000;
  const more = http.request(`${h.http}/api/b/${b.id}/pic`, { method: 'POST', headers: { 'x-session': A.session } }), end = new Promise((r) => { more.on('error', () => r('cut')); more.on('response', (a) => { a.resume(); r(a.statusCode); }); }); (async () => { for (let i = 0; i < 40 && !more.destroyed; i++) { more.write(Buffer.alloc(1_000_000)); await sleep(2); } if (!more.destroyed) more.end(); })(); const how = await end; assert.ok(how === 'cut' || how === 400, String(how)); more.destroy(); R.bucket(A.me.id, 'upload').left = 60_000_000;
  await until(() => fs.readdirSync(dir).length === 4, 'nothing half'); const s = slow(h, b, A.session, 5000, head(9, 9)); await until(() => fs.readdirSync(dir).some((f) => f.endsWith('.tmp')), 'begun'); s.destroy(); await until(() => fs.readdirSync(dir).length === 4, 'broken off: nothing left'); assert.equal(R.pics.size, 4); assert.equal(R.incoming.size, 0); A.stop(); await h.stop();
});
test('pictures: one person has two on their way at most, a board can close meanwhile, a crash leaves no half ones', async () => {
  const h = await new HostProgram().start(), b = await h.board(), A = person(h, b), B = person(h, b); await live(A, B); const dir = path.join(h.data, 'boards', b.id, 'pics'), tmp = () => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')).length; const l = [slow(h, b, A.session, 5000, head(9, 9)), slow(h, b, A.session, 5000, head(9, 9))]; await until(() => tmp() === 2, 'two'); const r = await up(h, b, A.session, head(3, 3)); assert.equal(r.code, 429); assert.equal((await up(h, b, B.session, head(3, 3))).code, 200, 'others can');
  await h.kill(); await Promise.all(l.map((q) => q.over)); assert.equal(tmp(), 2); await h.start(); await live(A, B); assert.equal(tmp(), 0); assert.equal(fs.readdirSync(dir).length, 1); const q = slow(h, b, A.session, 5000, head(9, 9)); await until(() => tmp() === 1, 'one more'); const t = Date.now(); await h.api(`boards/${b.id}/remove`, {}); assert.ok(Date.now() - t < 8000); assert.equal((await h.api('state')).bin.length, 1); assert.notEqual(await q.over, 200); A.stop(); B.stop(); await h.stop();
});

test('a board as full as it may be: coming in, changing, saving; guests stop at 90 %', async () => {
  const h = await new Host().start(), objs = Array.from({ length: LIMITS.objects }, (_, i) => note((i % 200) * 220, Math.floor(i / 200) * 220, { tx: 'Idea ' + i })), { id } = await h.api('put-in', { board: 1, name: 'Full', objs, pics: {} }); assert.ok(id); const { links } = await h.api(`boards/${id}/links`), b = { id, links }, A = person(h, b), H = person(h, b, 'host'); await live(A, H); assert.equal(A.view.size, LIMITS.objects); assert.equal((await h.api('put-in', { board: 1, name: 'x', objs: [...objs, note()], pics: {} })).why, 'bad');
  A.edit([['+', note()]]); await until(() => A.refusals.length, 'full'); assert.equal(A.refusals[0].why, 'full'); H.edit([['+', note()]]); await until(() => H.refusals.length, 'full for the host too'); const out = objs.slice(0, 2500).map((o) => ['-', o.id]); for (let i = 0; i < out.length; i += 1000) H.edit(out.slice(i, i + 1000)); H.edit([['+', note(1, 1)]]); await until(() => !H.unsaved, 'room again'); A.edit([['+', note()]]); await until(() => A.refusals.length === 2, 'still over 90 %');
  A.edit([['=', objs[9000].id, { x: -5 }]]); const R = await h.room(id); await Promise.all([R.copy(true), same(R, A, H)]); A.stop(); H.stop(); await h.stop(); await h.start(); const C = person(h, b); await live(C); assert.equal(C.view.size, LIMITS.objects - 2499); assert.equal(C.view.get(objs[9000].id).x, -5); C.stop(); await h.stop();
});

test('people: a hundred guests on one board, the next one waits outside, the host always gets in', async () => {
  const h = await new Host().start(), b = await h.board(), R = (await (async () => { const f = new Raw(h); await f.in(b); f.ws.terminate(); return h.room(b.id); })()); R.joins.take = () => 0; assert.equal(HOST.peersPerBoard, 100); const l = []; for (let i = 0; i < 100; i += 10) await Promise.all(Array.from({ length: 10 }, async () => { const r = new Raw(h); l.push(r); await r.in(b); })); await until(() => R.peers.size === 100, '100'); const w = await new Raw(h).in(b); assert.equal(w.why, 'busy'); const H = person(h, b, 'host'); await live(H); const n = note(); assert.ok((await l[0].tx([['+', n]])).r); await until(() => l.every((r) => r.got.some((m) => m.t === 'tx')), 'everybody hears it'); H.stop(); for (const r of l) r.ws.terminate(); await h.stop();
});
