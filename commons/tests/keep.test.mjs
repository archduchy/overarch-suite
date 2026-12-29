// What stays and what goes: the bin, older states, who changed what; and files written by the host as it was on 2026-12-26.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Host, HostProgram, KEY, Raw, folder, live, note, person, root, same, until } from './help.mjs';
import { fingerprint, newId } from '../app/page/shared/schema.js';
import { Store } from '../host/store.mjs';
import { pack, seal, sealed, unpack, unseal } from '../host/pack.mjs';

const DAY = 86400_000;
test('old files: everything the host of 2026-12-26 wrote opens without loss', async () => {
  const data = folder(); fs.cpSync(path.join(root, 'tests', 'old-data'), data, { recursive: true }); const F = JSON.parse(fs.readFileSync(path.join(data, 'facts.json'), 'utf8')); fs.rmSync(path.join(data, 'facts.json'));
  const binned = fs.readdirSync(path.join(data, 'bin'))[0]; fs.renameSync(path.join(data, 'bin', binned), path.join(data, 'bin', `${F.bin.id}~${Date.now() - 80 * DAY}`)); // 30 days were too many before, 90 are not
  const h = await new Host({ data }).start(), b = { id: F.full.id, links: F.full.links };
  const st = await h.api('state'), of = (id) => st.boards.find((x) => x.id === id); assert.equal(st.boards.length, 3); assert.equal(of(F.full.id).star, 1); assert.ok(of(F.full.id).thumb); assert.equal(of(F.pass.id).pass, 1); assert.equal(st.bin.length, 1); assert.equal(st.bin[0].name, 'Old in the bin');
  const H = person(h, b, 'host'), A = person(h, b, 'edit', { who: F.full.ann }), B = person(h, b, 'edit', { who: F.full.bob }), G = new Raw(h); await live(H, A, B); assert.equal(fingerprint(H.view), F.full.print); assert.equal(H.view.size, F.full.things); assert.equal(A.me.id, F.full.ann.member); assert.equal(B.me.role, 'comment'); assert.equal((await G.in(b, 'edit', F.full.gone)).why, 'removed'); assert.ok(H.members.get(F.full.gone.member).ban);
  assert.equal(H.view.get(F.full.frame).nt, 'presenter words'); assert.equal(B.view.get(F.full.frame).nt, undefined); assert.equal((await A.getPicture(F.full.src)).size, 68); assert.equal(A.past[0].name, 'Old vote'); assert.equal(A.past[0].all[F.full.note], 1);
  assert.ok(A.side.priv); assert.equal(A.words(A.view.get(F.full.secret)).tx, 'secret plum words'); assert.ok(H.words(H.view.get(F.full.secret)).hidden); A.send({ t: 'priv', do: 'end' }); await until(() => H.view.get(F.full.secret).tx === 'secret plum words' && !H.side.priv, 'shown', 12_000);
  const gone = await H.lately('gone'); assert.deepEqual(gone.map((g) => g.l[0].tx), ['taken away']); H.revive(gone[0].i); await until(() => A.view.get(F.full.away)?.tx === 'taken away', 'back out of the old bin'); assert.ok((await H.lately('acts')).length >= 6);
  const { versions } = await h.api(`boards/${b.id}/versions`); for (const v of F.full.versions) assert.ok(versions.some((x) => x.at === v.at && x.name === v.name), 'an older state is missing'); const { id: older } = await h.api(`boards/${b.id}/versions`, { at: F.full.versions.at(-1).at, as: 'new' }); assert.ok((await h.room(older)).objs.has(F.full.away));
  assert.deepEqual((await h.api(`boards/${b.id}/links`)).links, F.full.links); assert.equal(st.address, ''); // (the test host brings its own settings)
  // closed by a crash: only its log holds what happened
  const c = { id: F.crash.id, links: F.crash.links }, C = person(h, c); await live(C); assert.equal(fingerprint(C.view), F.crash.print); assert.equal((await C.lately('gone'))[0].l[0].tx, 'crash 0', 'what was taken away before the crash is in the bin too');
  const P = { id: F.pass.id, links: F.pass.links }; assert.equal((await new Raw(h).in(P)).why, 'pass'); const D = person(h, P, 'edit', { who: { pass: 'open sesame' } }); await live(D); assert.equal([...D.view.values()][0].tx, 'behind a door'); assert.equal((await new Raw(h).in(P, 'view', { pass: 'open sesame' })).why, 'link');
  assert.deepEqual(await h.api('bin', { file: st.bin[0].file }), { ok: true }); const E = person(h, { id: F.bin.id, links: F.bin.links }); await live(E); assert.equal([...E.view.values()][0].tx, 'in the bin');
  for (const x of [H, A, B, C, D, E]) x.stop(); await h.stop(); assert.equal(h.logs.length, 0, h.logs.join());
  await h.start(); const Z = person(h, b, 'host'); await live(Z); assert.equal(Z.view.get(F.full.away).tx, 'taken away'); Z.stop(); await h.stop();
});
test('old files: the program itself takes over the old folder with its settings', async () => {
  const data = folder(); fs.cpSync(path.join(root, 'tests', 'old-data'), data, { recursive: true }); const h = await new HostProgram({ data }).start(), s = await h.api('state'); assert.equal(s.address, 'https://my.example.org'); assert.equal(s.boards.length, 3); await h.stop();
});

test('pack: the same JSON, long lists in slices, damage is noticed', async () => {
  const objs = Array.from({ length: 12_345 }, (_, i) => ({ id: 'n' + i, tx: `"]}\n],\n[ ${i} \u2028 ü 🙂` })); for (const v of [{ a: 1, objs, seqs: { a: { b: 2 } }, 'odd "key"': objs.slice(0, 300), x: undefined, last: [] }, { objs: [] }, {}, { a: objs.slice(0, 200), b: objs.slice(0, 201) }]) { const b = await pack(v); assert.deepEqual(JSON.parse(b.toString()), JSON.parse(JSON.stringify(v))); assert.deepEqual(await unpack(b.toString()), JSON.parse(JSON.stringify(v))); const s = await seal(v); assert.ok(sealed(s)); assert.deepEqual(await unseal(s), JSON.parse(JSON.stringify(v))); s[Math.floor(s.length / 2)] ^= 1; assert.equal(await unseal(s), null); assert.equal(await unseal(s.subarray(0, s.length - 5)), null); }
  assert.equal(await unpack('{"a":[\n{"b":1},\n'), null); assert.equal(await unseal(Buffer.alloc(0)), null);
});

test('bin of boards: 90 days, and out for good only what the host names, unchanged and not open', async () => {
  const data = folder(), h = await new Host({ data }).start(), l = []; for (const n of ['one', 'two', 'three', 'four']) l.push(await h.board(n)); for (const b of l) await h.api(`boards/${b.id}/remove`, {}); await h.stop();
  const file = async (id) => (await h.api('state')).bin.find((b) => b.id === id)?.file, move = (id, days) => { const f = fs.readdirSync(path.join(data, 'bin')).find((x) => x.startsWith(id)); fs.renameSync(path.join(data, 'bin', f), path.join(data, 'bin', `${id}~${Date.now() - days * DAY}`)); }; move(l[0].id, 91); move(l[1].id, 89); fs.mkdirSync(path.join(data, 'bin', 'x~half-gone')); fs.mkdirSync(path.join(data, 'bin', 'something of mine'));
  await h.start(); assert.deepEqual((await h.api('state')).bin.map((b) => b.name).sort(), ['four', 'three', 'two']); assert.ok(!fs.existsSync(path.join(data, 'bin', 'x~half-gone')) && fs.existsSync(path.join(data, 'bin', 'something of mine')));
  const [two, three, four] = [await file(l[1].id), await file(l[2].id), await file(l[3].id)], keep = await h.board('stays');
  for (const files of [undefined, [], 'all', [three, 5], ['../boards/' + keep.id], [`${keep.id}`], [`..~5`], [`${l[2].id}~5/../..`], ['something of mine'], Array(1001).fill(three)]) assert.equal((await h.api('bin/remove', { files }, { raw: true })).status, 400, JSON.stringify(files)?.slice(0, 50)); assert.equal((await h.api('state')).bin.length, 3, 'a wrong name in the list: nothing goes');
  assert.equal((await h.api('bin/remove', { files: [two] }, { raw: true, key: 'wrong' })).status, 403);
  // taken back and changed meanwhile, then in the bin again: the old name no longer fits. And one that is open now
  await h.api('bin', { file: three }); const A = person(h, l[2]); await live(A); A.edit([['+', note(0, 0, { tx: 'new' })]]); await until(() => !A.unsaved, 'saved'); await h.api('bin', { file: four }); assert.deepEqual(await h.api('bin/remove', { files: [three, four] }), { done: [], not: [three, four] }); fs.cpSync(path.join(data, 'boards', l[2].id), path.join(data, 'bin', three), { recursive: true }); assert.deepEqual(await h.api('bin/remove', { files: [three] }), { done: [], not: [three] }, 'the same board is open'); fs.rmSync(path.join(data, 'bin', three), { recursive: true });
  await h.api(`boards/${l[2].id}/remove`, {}); A.stop(); assert.deepEqual((await h.api('bin/remove', { files: [three, two] })), { done: [two], not: [three] }); const now = await file(l[2].id); assert.ok(now && now !== three); assert.deepEqual((await h.api('bin/remove', { files: [now] })).done, [now]);
  assert.deepEqual(fs.readdirSync(path.join(data, 'bin')), ['something of mine']); assert.deepEqual((await h.api('state')).boards.map((b) => b.name).sort(), ['four', 'stays']); await h.stop();
});

test('bin of a board: things stay 90 days within a limit, never less than before; for good only by the host', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b), raw = new Raw(h); await live(H, A); await raw.in(b); const R = await h.room(b.id);
  const l = Array.from({ length: 3 }, (_, i) => note(i * 300, 0, { tx: 'thing ' + i })); for (const n of l) { A.edit([['+', n]]); await until(() => H.view.has(n.id), 'there'); A.edit([['-', n.id]]); await until(() => !H.view.has(n.id), 'away'); } const g = await H.lately('gone'); assert.equal(g.length, 3); assert.equal(g.more, false);
  for (const key of [raw.me.session, '']) assert.equal((await h.api(`boards/${b.id}/gone`, { ids: [g[0].i] }, { raw: true, key })).status, 403); for (const ids of [undefined, [], 'all', [5], ['x'.repeat(50)]]) assert.equal((await h.api(`boards/${b.id}/gone`, { ids }, { raw: true })).status, 400);
  raw.send({ t: 'gone', ids: [g[0].i] }); await until(() => raw.last('sorry'), 'no such message'); assert.equal(R.bin.length, 3);
  assert.deepEqual(await h.api(`boards/${b.id}/gone`, { ids: [g[1].i, newId()] }), { gone: 1 }); assert.deepEqual((await H.lately('gone')).map((x) => x.l[0].tx), ['thing 2', 'thing 0']); const onDisk = () => fs.readFileSync(path.join(h.data, 'boards', b.id, 'bin.json'), 'utf8'); assert.ok(!onDisk().includes('thing 1') && onDisk().includes('thing 0')); H.revive(g[1].i); await until(() => H.sorries.some((s) => s.why === 'gone'), 'it is gone');
  // age and size
  const put = (n, days, w = 200) => { for (let i = 0; i < n; i++) { const o = note(0, 0, { by: A.me.id, at: 1 }); R.bin.unshift({ i: newId(8), m: A.me.id, at: Date.now() - days * DAY, w, objs: [o] }); R.binWeight += w; } }; R.trim(); assert.equal(R.bin.length, 2);
  put(300, 200); R.trim(); assert.equal(R.bin.length, 302, 'the newest 400 stay as before, however old'); put(300, 80); R.trim(); assert.equal(R.bin.length, 602, 'within 90 days'); R.bin.sort((p, q) => p.at - q.at); R.trim(); assert.equal(R.bin.length, 400, 'over 400 only what is younger than 90 days'); assert.equal(R.bin.at(-1).i, g[0].i);
  put(6000, 10); R.bin.sort((p, q) => p.at - q.at); R.trim(); assert.equal(R.bin.length, 5000); put(5, 5, 9_000_000); R.bin.sort((p, q) => p.at - q.at); R.trim(); assert.ok(R.binWeight <= 20_000_000 + 9_000_000 && R.bin.length >= 2); assert.equal(Math.round(R.binWeight), Math.round(R.bin.reduce((n, x) => n + x.w, 0)));
  for (const x of [H, A]) x.stop(); await h.stop(); await h.start(); const C = person(h, b); await live(C); const back = await C.lately('gone'); assert.equal(back[0].i, g[0].i, 'the bin is there after a restart'); C.stop(); await h.stop();
});
test('bin of a board: what was taken away just before a crash can come back, once', async () => {
  const h = await new HostProgram().start(), b = await h.board(), A = person(h, b), B = person(h, b); await live(A, B); const n = note(0, 0, { tx: 'before the crash' }), p = note(300, 0, { tx: 'other' }); A.edit([['+', n], ['+', p]]); await until(() => B.view.has(p.id), 'there'); A.edit([['-', n.id]]); B.edit([['=', p.id, { x: 5 }]]); await until(() => !B.view.has(n.id) && !A.unsaved && !B.unsaved, 'saved'); await h.kill(); await h.start(); await live(A, B);
  const g = await B.lately('gone'); assert.equal(g.length, 1); assert.equal(g[0].l[0].tx, 'before the crash'); assert.equal(g[0].m, A.me.id); assert.equal((await B.lately('acts')).find((a) => a.id === p.id).m, B.me.id); B.revive(g[0].i); await until(() => A.view.get(n.id)?.tx === 'before the crash', 'back'); assert.equal(A.view.get(n.id).by, A.me.id, 'still by its writer'); await h.stop(); await h.start(); await live(A, B); assert.equal((await B.lately('gone')).length, 0); A.stop(); B.stop(); await h.stop();
});

test('older states: one an hour and each end for 90 days, inside a limit; nothing goes that stayed before', async () => {
  const dir = folder(), V = path.join(dir, 'versions'), now = Date.now(), st = new Store(dir, { versionEvery: 0 }); await st.load(); const gz = zlib.gzipSync(await seal({ rev: 1, objs: [] })), put = (at, end = '') => fs.writeFileSync(path.join(V, `${at}${end}.json.gz`), gz), list = async () => (await st.versions()).map((v) => v.at);
  const H = 3600_000, base = Math.floor(now / H) * H; let named = base - 200 * DAY; st.named = (at) => at === named; put(named);
  for (let i = 1; i <= 100 * 24; i += 6) { put(base - i * H + 1000); if (i < 300) put(base - i * H + 2000); } put(base - 50 * H + 500, 'e'); put(base - 95 * DAY + 500, 'e');
  const before = new Set(), days = new Set(); for (const [n, at] of (await list()).entries()) { if (at === named) continue; const d = new Date(at).toDateString(); if (n < 23) before.add(at); else if (!days.has(d) && days.size < 13) { days.add(d); before.add(at); } }
  st.add({ r: 1, ops: [] }); await st.compact(() => ({ rev: 1, objs: [] })); const left = await list(); for (const at of before) assert.ok(left.includes(at), 'one that would have stayed before is gone'); assert.ok(left.includes(named)); assert.ok(left.includes(base - 50 * H + 500), 'the end of a session'); assert.ok(!left.includes(base - 95 * DAY + 500)); const hourly = left.filter((at) => at !== named && at < base - 30 * H); assert.ok(hourly.length > 85 * 4 && hourly.length <= 90 * 4 + 20, String(hourly.length)); assert.ok(left.filter((at) => at !== named).every((at) => at > now - 90 * DAY - H));
  st.versionBytes = gz.length * 100; st.add({ r: 2, ops: [] }); await st.compact(() => ({ rev: 2, objs: [] })); const few = await list(); assert.ok(few.length <= 101, String(few.length)); for (const at of [...before].slice(0, 22)) assert.ok(few.includes(at)); assert.ok(few.includes(named)); st.versionBytes = 0; st.add({ r: 3, ops: [] }); await st.compact(() => ({ rev: 3, objs: [] })); assert.ok((await list()).length >= 24 + 13, 'the limit never touches what always stayed'); await st.close();
});
test('older states: everybody left is one, opening and looking is none; restoring one works, its pictures stay', async () => {
  const h = await new Host({ room: { picGrace: 0 } }).start(), b = await h.board(), list = async () => (await h.api(`boards/${b.id}/versions`)).versions; let A = person(h, b); await live(A); const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), { src } = await A.putPicture(png), pic = { id: newId(), t: 'img', x: 0, y: 0, w: 1, h: 1, src }, n = note(0, 0, { tx: 'first evening' }); A.edit([['+', n], ['+', pic]]); await until(() => !A.unsaved, 'saved'); A.stop(); await h.stop(); await h.start();
  const one = await list(); assert.equal(one.filter((v) => v.end).length, 1); A = person(h, b); await live(A); A.stop(); await h.stop(); await h.start(); assert.deepEqual(await list(), one, 'only looked');
  A = person(h, b); await live(A); A.edit([['=', n.id, { tx: 'second evening' }], ['-', pic.id]]); await until(() => !A.unsaved, 'saved'); const R = await h.room(b.id); R.bin = []; await R.dropUnused(); assert.ok(R.pics.has(src), 'an older state still shows it'); A.stop(); await h.stop(); await h.start(); const two = await list(); assert.equal(two.filter((v) => v.end).length, 2); const { id } = await h.api(`boards/${b.id}/versions`, { at: one.find((v) => v.end).at, as: 'new' }), N = await h.room(id); assert.equal(N.objs.get(n.id).tx, 'first evening'); assert.ok(N.pics.has(src)); await h.stop();
});

test('who changed what: the latest change of each thing, 90 days, in parts', async () => {
  const h = await new Host().start(), b = await h.board(), A = person(h, b), B = person(h, b); await live(A, B); const R = await h.room(b.id), n = note(0, 0, { tx: 'words' }); A.edit([['+', n]]); await until(() => B.view.has(n.id), 'there'); B.edit([['=', n.id, { x: 9 }]]); await until(() => A.view.get(n.id).x === 9, 'moved'); let l = await A.lately('acts'); assert.deepEqual(l.map((a) => [a.id, a.m, a.k]), [[n.id, B.me.id, '=']]);
  const fill = (k, days) => { const m = new Map(); for (let i = 0; i < k; i++) m.set(newId(), { m: A.me.id, at: Date.now() - days * DAY, k: '+', t: 'note' }); for (const [id, a] of R.acts) m.set(id, a); R.acts = m; }; fill(700, 100); R.trim(); assert.equal(R.acts.size, 500, 'the newest 500 stay however old'); fill(1200, 80); R.acts = new Map([...R.acts].sort((p, q) => p[1].at - q[1].at)); R.trim(); assert.equal(R.acts.size, 1201); fill(30_000, 1); R.acts = new Map([...R.acts].sort((p, q) => p[1].at - q[1].at)); R.trim(); assert.equal(R.acts.size, 20_000);
  l = await A.lately('acts'); assert.equal(l.length, 500); assert.equal(l.more, true); assert.equal(l[0].id, n.id); const next = await A.lately('acts', 500); assert.equal(next.length, 500); assert.ok(!l.some((a) => next.some((c) => c.id === a.id))); const end = await A.lately('acts', 19_800); assert.equal(end.length, 200); assert.equal(end.more, false);
  R.binNew = true; await R.copy(); await h.stop(); await h.start(); await live(A, B); assert.equal((await A.lately('acts'))[0].id, n.id); assert.equal((await h.room(b.id)).acts.size, 20_000); A.stop(); B.stop(); await h.stop();
});
