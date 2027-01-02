// "Delete everywhere, older versions too" and "Erase this person's name": what is gone is gone from every file, also after a hard end, and nobody brings it back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import disk from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { Drawer, Host, HostProgram, Raw, ask, folder, live, note, person, root, same, sleep, until } from './help.mjs';
import { cellId, newId } from '../app/page/shared/schema.js';
import { Erased, decide, finish } from '../host/erase.mjs';
import { Store } from '../host/store.mjs';
import { Boards } from '../host/boards.mjs';
import { HOST } from '../host/limits.mjs';
import { Home } from '../host/home.mjs';

function png(w, h, seed = 1) { const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([n, b, c]); }, head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2; const rows = Buffer.alloc((w * 3 + 1) * h, seed); for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(rows)), part('IEND', Buffer.alloc(0))]); }
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
// Every file below dir that holds one of these (text or bytes), also inside the packed ones, or has it in its name
function where(dir, ...what) {
  const out = []; for (const f of fs.readdirSync(dir, { recursive: true })) { const p = path.join(dir, f); if (!fs.statSync(p).isFile()) continue; const raw = fs.readFileSync(p), all = [raw]; if (f.endsWith('.gz')) try { all.push(zlib.gunzipSync(raw)); } catch { /* a damaged one is looked at as it is */ } for (const w of what) if (f.includes(String(w)) || all.some((b) => b.includes(w))) out.push(`${f}: ${Buffer.isBuffer(w) ? 'bytes' : w}`); } return out;
}
const pic = (src, x = 0) => ({ id: newId(), t: 'img', x, y: 0, w: 50, h: 50, src }), saved = (...l) => until(() => l.every((s) => !s.unsaved), 'saved'), bin = async (H) => (await H.lately('gone')).map((g) => g.i);
const up = (h, p, body) => fetch(`${h.http}/api/host/${p}`, { method: 'POST', headers: { 'x-key': h.key || 'test-key-that-is-long-enough-000000' }, body });
const away = async (o, ...l) => until(() => l.every((s) => !s.view.has(o.id)), 'away');

/* A board on which the thing to go and its picture lie in every place there is: older states, the copy before, the log, the bin, the
   list of who changed what, votes, hidden words, small pictures, a copy of a damaged file, half a picture. One picture is used by another thing too. */
async function full(h) {
  const b = await h.board('Full'), H = person(h, b, 'host', { name: 'Owner' }), A = person(h, b, 'edit', { name: 'Marlow Finch' }), dir = path.join(h.data, 'boards', b.id); await live(H, A);
  const first = png(9, 9, 7), one = png(11, 11, 1), two = png(12, 12, 2), stay = note(0, 0, { tx: 'stays here' }), N = note(300, 0, { tx: 'zebra plum words' }), T = { id: newId(), t: 'tab', x: 0, y: 500, cl: [{ i: 'cola', w: 100 }], rw: [{ i: 'rowa', h: 40 }] };
  for (const p of [first, one, two]) await A.putPicture(p); const P = pic(hash(first)), S1 = pic(hash(two), 100), S2 = pic(hash(two), 200), cell = { id: cellId(T.id, 'rowa', 'cola'), t: 'cell', o: T.id, r: 'rowa', c: 'cola', tx: 'zebra in a cell' };
  assert.ok(A.edit([['+', stay], ['+', N], ['+', P], ['+', S1], ['+', S2], ['+', T], ['+', cell]])); await saved(A); A.edit([['=', P.id, { src: hash(one) }]]); assert.ok(A.edit([['+', { id: newId(), t: 'rea', o: N.id, e: '👍' }]])); await same(await h.room(b.id), A, H);
  await h.api(`boards/${b.id}/versions`, { keep: 'with it' }); H.send({ t: 'vote', do: 'start', max: 3, name: 'Which' }); await until(() => A.side.vote?.open, 'a voting'); A.send({ t: 'vote', do: 'cast', id: N.id, d: 1 }); await until(() => A.side.vote.mine[N.id], 'a vote'); H.send({ t: 'vote', do: 'end' }); await until(() => A.past.length, 'it is over');
  A.edit([['=', N.id, { tx: 'zebra plum words, more' }]]); await saved(A); await h.api(`boards/${b.id}/versions`, { keep: 'again' });
  const gone = [N, P, S1, T]; A.edit(gone.map((o) => ['-', o.id])); await away(N, H, A); await saved(A); await h.api(`boards/${b.id}/versions`, { keep: 'after' });
  assert.equal((await up(h, `boards/${b.id}/thumb/${A.epoch}`, png(20, 20, 3))).status, 200); assert.equal((await up(h, `boards/${b.id}/cover`, png(20, 20, 4))).status, 200);
  fs.writeFileSync(path.join(dir, 'damaged-1700000000000-board.json'), 'zebra plum words'); fs.writeFileSync(path.join(dir, 'pics', 'new-77.tmp'), one); fs.writeFileSync(path.join(dir, 'board.json.99.tmp'), 'zebra');
  return { b, H, A, dir, first, one, two, stay, N, P, S1, S2, T, cell, gone };
}
const GONE = (X) => ['zebra', X.first, X.one, hash(X.first), hash(X.one), X.N.id, X.P.id, X.S1.id, X.T.id];
// Ids stay in one file, so that they can't come back
const left = (X) => where(X.dir, ...GONE(X)).filter((s) => !new RegExp(`^erased\\.json: (${X.gone.map((o) => o.id).join('|')})$`).test(s));
async function right(h, X) { // the board after it: what stays is there, what went is nowhere, also in older states
  assert.deepEqual(left(X), []); assert.ok(!fs.existsSync(path.join(X.dir, 'erase.json')));
  const L = person(h, X.b, 'host', { name: 'Owner' }); await live(L); assert.deepEqual([...L.view.keys()].sort(), [X.stay.id, X.S2.id].sort()); assert.equal((await L.getPicture(hash(X.two))).size, X.two.length, 'the picture the other thing shows'); await assert.rejects(L.getPicture(hash(X.one)), /404/);
  const { versions } = await h.api(`boards/${X.b.id}/versions`), names = versions.map((v) => v.name); for (const n of ['with it', 'again', 'after']) assert.ok(names.includes(n), n); const st = new Store(X.dir); for (const v of versions) { const s = await st.readVersion(v.at); assert.ok(s.objs.some((o) => o.id === X.stay.id)); for (const o of X.gone) assert.ok(!s.objs.some((x) => x.id === o.id)); }
  const { id } = await h.api(`boards/${X.b.id}/versions`, { at: versions.find((v) => v.name === 'with it').at, as: 'new' }); assert.deepEqual([...(await h.room(id)).objs.values()].map((o) => o.t).sort(), ['img', 'note']); assert.ok(!(await L.lately('acts')).some((a) => X.gone.some((o) => o.id === a.id))); return L;
}

test('erase: a thing and its picture are in no file of the board any more, what another thing uses stays', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), { b, H, A } = X, ids = await bin(H); assert.equal(ids.length, 1);
  const before = left(X).map((s) => s.split(':')[0]); for (const f of ['bin.json', 'board.json', 'damaged-1700000000000-board.json']) assert.ok(before.includes(f), f + ' held it'); assert.ok(before.filter((f) => /^versions.*gz$/.test(f)).length >= 2, 'older states held it');
  const was = fs.readFileSync(path.join(X.dir, 'bin.json')), look = await h.api(`boards/${b.id}/erase`, { ids, look: 1 }); assert.deepEqual({ n: look.n, on: look.on, pics: look.pics, board: look.board, bin: look.bin, hurt: look.hurt, cover: look.cover }, { n: 4, on: 0, pics: 1, board: 1, bin: 0, hurt: 1, cover: 1 }); assert.ok(look.versions >= 2 && look.old >= 3); assert.ok(was.equals(fs.readFileSync(path.join(X.dir, 'bin.json'))), 'looking changes nothing');
  const other = await h.api(`boards/${b.id}/copy`, { name: 'A copy' });
  assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids }), { done: true }); await live(H, A); assert.deepEqual(await bin(H), []); assert.equal(H.view.size, 2); const L = await right(h, X); assert.ok(await h.server.boards.has(other.id));
  assert.equal(JSON.stringify(A.past).includes(X.N.id), false); for (const f of ['thumb.png', 'cover.png']) assert.ok(!fs.existsSync(path.join(X.dir, f)), f);
  for (const s of [H, A, L]) s.stop(); await h.stop(); assert.deepEqual(left(X), []); await h.start(); (await right(h, X)).stop(); await h.stop();
});

test('erase: undo, redo, an old page that was offline and a small picture from before bring nothing back', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b), store = new Drawer(), O = person(h, b, 'edit', { name: 'Offline', store }); await live(H, A, O);
  const N = note(0, 0, { tx: 'walrus words' }), K = note(300, 0, { tx: 'stays' }); A.edit([['+', N], ['+', K]]); await saved(A); await until(() => O.view.has(N.id), 'there'); A.edit([['=', N.id, { tx: 'walrus words two' }]]); await saved(A); A.edit([['-', N.id]]); await away(N, H, A, O);
  // O took it away and back before, and lost the connection with that on its way
  const R0 = new Raw(h); await R0.in(b); O.wanted = false; O.drop(); O.set('waiting'); O.edit([['+', { ...N, tx: 'walrus from the old page' }]]); O.edit([['+', note(600, 0, { tx: 'new and good' })]]); O.keep(); const old = A.epoch;
  assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: await bin(H) }), { done: true }); await live(H, A); await until(() => A.base.has(K.id) && A.epoch !== old, 'the new board');
  for (let i = 0; i < 6; i++) { A.undo(); await sleep(50); } await until(() => !A.unsaved, 'undone'); assert.ok(!A.view.has(N.id) && !H.view.has(N.id)); for (let i = 0; i < 8; i++) { A.redo(); await sleep(50); } await until(() => !A.unsaved, 'redone');
  assert.equal([...A.texts.keys(), ...A.undos.flatMap((e) => [...e.was.keys()]), ...A.redos.flatMap((e) => [...e.was.keys()])].includes(N.id), false, 'the page forgets it too');
  O.start(); await live(O); await until(() => !O.unsaved, 'all sent'); assert.ok([...O.view.values()].some((o) => o.tx === 'new and good')); assert.ok(!O.view.has(N.id));
  const P = person(h, b, 'edit', { name: 'Later', store: new Drawer() }); await live(P); const raw = new Raw(h); await raw.in(b); assert.equal((await raw.tx([['+', { ...N, tx: 'walrus' }]])).why, 'gone'); const two = await raw.tx([['+', { ...N, tx: 'walrus' }], ['+', note(0, 900, { tx: 'beside it' })]]); assert.equal(two.ops.length, 1);
  assert.equal((await up(h, `boards/${b.id}/thumb/${old}`, png(9, 9))).status, 400); assert.equal((await up(h, `boards/${b.id}/thumb`, png(9, 9))).status, 400); assert.equal((await up(h, `boards/${b.id}/thumb/${A.epoch}`, png(9, 9))).status, 200);
  for (const s of [H, A, O, P]) s.stop(); R0.ws.close(); raw.ws.close(); await h.stop(); assert.deepEqual(where(path.join(h.data, 'boards', b.id), 'walrus'), []);
  await h.start(); const Z = person(h, b); await live(Z); assert.ok(!Z.view.has(N.id)); assert.ok(Z.view.has(K.id)); const again = new Raw(h); await again.in(b); assert.equal((await again.tx([['+', N]])).why, 'gone', 'also after a new start'); again.ws.close(); Z.stop(); await h.stop();
});

test('erase: a table with its cells, answers, hidden words of private notes and votes', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b); await live(H, A); const T = { id: newId(), t: 'tab', x: 0, y: 0, cl: [{ i: 'cola', w: 100 }], rw: [{ i: 'rowa', h: 40 }] }, N = note(0, 500), dir = path.join(h.data, 'boards', b.id);
  A.edit([['+', T]]); await saved(A); A.edit([['+', { id: cellId(T.id, 'rowa', 'cola'), t: 'cell', o: T.id, r: 'rowa', c: 'cola', tx: 'quokka cell' }]]); await saved(A); A.edit([['+', N]]); await saved(A); H.send({ t: 'priv', do: 'start' }); await until(() => A.side.priv, 'private'); A.edit([['=', N.id, { tx: 'quokka secret' }]]); await saved(A); assert.ok(where(dir, 'quokka secret').length);
  A.edit([['-', T.id], ['-', N.id]]); await away(N, H, A); await saved(A); const look = await h.api(`boards/${b.id}/erase`, { ids: await bin(H), look: 1 }); assert.equal(look.n, 2); assert.ok(!JSON.stringify(look).includes('quokka'), 'the question never shows hidden words');
  assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: await bin(H) }), { done: true }); await live(H, A); assert.deepEqual(where(dir, 'quokka'), []); assert.ok(A.side.priv, 'the private notes go on'); assert.ok(!A.hush.has(N.id)); H.stop(); A.stop(); await h.stop(); assert.deepEqual(where(dir, 'quokka'), []);
});

// What a folder looks like when the host ends right before step k, and what the next start makes of it
async function ends(data, dir, check) {
  const real = fs.mkdtempSync(path.join(folder(), 'x')), steps = []; let n = 0;
  for (let k = 0; ; k++) {
    const d = path.join(real, String(k)); fs.cpSync(dir, d, { recursive: true }); let i = 0, hit = '';
    await finish(d, { log: () => {}, at: (step) => { if (i++ === k) { hit = step; throw new Error('the power went'); } } }).catch((e) => { if (e.message !== 'the power went') throw e; });
    if (!hit) break; steps.push(hit); assert.ok(fs.existsSync(path.join(d, 'erase.json')), `${hit}: the job is still there`); const { state } = await new Store(d).load(true); assert.ok(state, `${hit}: a whole board`);
    assert.equal(await finish(d, { log: () => {} }), true); assert.equal(await finish(d), false); await check(d, hit); n++; fs.rmSync(d, { recursive: true });
  }
  return { n, steps };
}
test('erase: a hard end before every single step of the writing, and the next start finishes it', async () => {
  const h = await new Host().start(), X = await full(h); const objs = (await h.room(X.b.id)).bin.flatMap((b) => b.objs); for (const s of [X.H, X.A]) s.stop(); await h.stop();
  // as after a hard end: edits in the log that no whole copy holds, two of them on the thing that goes
  const st = new Store(X.dir), { state } = await st.load(); st.add({ r: state.rev + 1, m: 'host', c: 'c', n: 1, ops: [['+', { ...X.N, tx: 'zebra once more' }], ['=', X.stay.id, { x: 5 }]] }); st.add({ r: state.rev + 2, m: 'host', c: 'c', n: 2, ops: [['=', X.N.id, { tx: 'zebra again' }]] }); st.add({ r: state.rev + 3, m: 'host', c: 'c', n: 3, ops: [['-', X.N.id], ['=', X.stay.id, { y: 6 }]] }); await st.close();
  await decide(X.dir, await Erased.of(X.dir), { ids: objs.map((o) => o.id) });
  const { n, steps } = await ends(h.data, X.dir, async (d, hit) => {
    assert.deepEqual(left({ ...X, dir: d }), [], hit); assert.ok(fs.existsSync(path.join(d, 'pics', hash(X.two) + '.png'))); const s = new Store(d), { state: is, lines } = await s.load(true); assert.deepEqual(s.notes, [], hit); assert.equal(is.rev, state.rev); assert.equal(lines.length, 3, hit); assert.deepEqual(lines.map((l) => l.ops.length), [1, 0, 1]); assert.equal((await s.versions()).length, (await new Store(X.dir).versions()).length);
  });
  assert.ok(n >= 15, `${n} steps`); for (const s of ['write erased.json', 'write board.json', 'write board.prev.json', 'write bin.json', 'write pics.json', 'remove thumb.png', 'remove erase.json', `remove ${hash(X.one)}.png`]) assert.ok(steps.includes(s), `${s} in ${steps.join(', ')}`);
  await h.start(); assert.ok(!fs.existsSync(path.join(X.dir, 'erase.json')), 'the start of the host does it, before anybody opens the board'); const L = await right(h, X); assert.equal(L.view.get(X.stay.id).x, 5); assert.equal(L.view.get(X.stay.id).y, 6); L.stop(); await h.stop();
});

test('erase: the host is killed at any moment: all of it or nothing, for good', async () => {
  let whole = 0, none = 0; for (const ms of [0, 2, 5, 9, 14, 20, 30, 45]) {
    const h = await new HostProgram({ data: folder() }).start(), b = await h.board(), H = person(h, b, 'host'); await live(H); const dir = path.join(h.data, 'boards', b.id), p = png(30, 30, 9), { src } = await H.putPicture(p), N = note(0, 0, { tx: 'ocelot words' }), K = note(300, 0, { tx: 'stays' }); H.edit([['+', N], ['+', pic(src)], ['+', K]]); await saved(H);
    for (let i = 0; i < 4; i++) { H.edit([['=', N.id, { tx: 'ocelot words ' + i }]]); await saved(H); await h.api(`boards/${b.id}/versions`, { keep: 'v' + i }); } H.edit([...H.view.values()].filter((o) => o.id !== K.id).map((o) => ['-', o.id])); await saved(H); const ids = await bin(H); H.stop();
    h.api(`boards/${b.id}/erase`, { ids }).catch(() => {}); await sleep(ms); await h.kill(); await h.start(); const held = where(dir, 'ocelot', p, src); if (held.length) none++; else whole++;
    const Z = person(h, b, 'host'); await live(Z); assert.deepEqual([...Z.view.values()].map((o) => o.tx), ['stays']); assert.equal((await bin(Z)).length, held.length ? 1 : 0, held.join()); if (held.length) { assert.equal((await h.api(`boards/${b.id}/versions`)).versions.filter((v) => /^v\d/.test(v.name)).length, 4); assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: await bin(Z) }), { done: true }); } Z.stop(); await h.stop(); assert.deepEqual(where(dir, 'ocelot', p, src), []);
  }
  assert.equal(whole + none, 8);
});

test('erase: a file that can not be written: decided, tried again, and closed until it is done', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), ids = await bin(X.H); finish.at = (s) => { if (s === 'write bin.json') throw Object.assign(new Error('no'), { code: 'EIO' }); };
  try {
    assert.deepEqual(await h.api(`boards/${X.b.id}/erase`, { ids }), { done: false }); assert.ok(left(X).length); const G = new Raw(h); assert.equal((await G.in(X.b)).t, 'bye', 'nobody gets in, not even for a moment');
    const s = await h.api('search', { q: 'zebra' }); assert.ok(!JSON.stringify(s).includes('plum')); const V = await h.api(`boards/${X.b.id}/versions`); assert.ok(V.unread); assert.equal((await h.api(`boards/${X.b.id}/versions`, { at: V.versions.at(-1).at, as: 'new' }, { raw: true })).status, 400);
  } finally { delete finish.at; }
  X.H.hurry(); X.A.hurry(); X.H.start(); X.A.start(); await live(X.H, X.A); const L = await right(h, X); for (const s of [X.H, X.A, L]) s.stop(); await h.stop();
  // and the job itself can't be written: nothing has happened
  const g = await new Host({ data: folder() }).start(), Y = await full(g), list = await bin(Y.H), e = Y.H.epoch; fs.mkdirSync(path.join(Y.dir, 'erase.json')); fs.writeFileSync(path.join(Y.dir, 'erase.json', 'x'), ''); assert.ok((await g.api(`boards/${Y.b.id}/erase`, { ids: list }, { raw: true })).status >= 400); fs.rmSync(path.join(Y.dir, 'erase.json'), { recursive: true }); assert.equal(Y.H.epoch, e); assert.deepEqual(await bin(Y.H), list); Y.A.edit([['+', note(0, 0, { tx: 'goes on' })]]); await saved(Y.A); Y.H.stop(); Y.A.stop(); await g.stop();
});

test('erase: another program that only reads the boards gets nothing of a job that is not finished, in the form it knows', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), ids = await bin(X.H), reads = async () => { const B = new Boards(h.data), H = new Home(B, h.data); return { list: await B.list(), texts: await H.textsOf(X.b.id), found: await H.search('zebra') }; }; // a new one each time: it starts, asks and ends
  X.A.edit([['+', note(900, 0, { tx: 'zebra that stays' })]]); await saved(X.A); const was = await reads(); assert.deepEqual(was.texts.l.map((t) => t.text).sort(), ['stays here', 'zebra that stays']);
  finish.at = (s) => { if (s === 'write bin.json') throw Object.assign(new Error('no'), { code: 'EIO' }); }; try { assert.deepEqual(await h.api(`boards/${X.b.id}/erase`, { ids }), { done: false }); } finally { delete finish.at; }
  const now = await reads(); assert.deepEqual(now.texts, { l: [], hurt: true }); assert.deepEqual(now.found, { boards: [], unread: ['Full'] }); assert.equal(now.list[0].name, 'Full'); assert.equal(now.list[0].id, X.b.id); assert.ok(!JSON.stringify(now).includes('zebra')); assert.ok(fs.existsSync(path.join(X.dir, 'erase.json')), 'who only reads finishes nothing');
  X.A.hurry(); X.A.start(); await live(X.A); const then = await reads(); assert.deepEqual(then.texts.l, was.texts.l); assert.equal(then.texts.hurt, false); assert.deepEqual(Object.keys(then.texts).sort(), ['hurt', 'l']); for (const s of [X.H, X.A]) s.stop(); await h.stop();
});

test('erase: only the host; guests, editors and co-hosts change nothing', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b, 'edit', { name: 'Ada Quill' }); await live(H, A); const N = note(0, 0, { tx: 'mine' }); A.edit([['+', N]]); await saved(A); A.edit([['-', N.id]]); await away(N, H, A); await saved(A); H.coHost(A.me.id, true); await until(() => A.me.co, 'co-host');
  const ids = await bin(H), dir = path.join(h.data, 'boards', b.id), R = await h.room(b.id), co = new Raw(h); await co.in(b, 'edit', { member: A.me.id, secret: A.who.secret, name: 'Ada Quill' }); assert.equal(co.me.me.co, 1); const people = [co]; for (const how of ['edit', 'comment', 'view']) { const r = new Raw(h); await r.in(b, how); people.push(r); } await R.copy(); await sleep(600); const all = () => JSON.stringify(fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map((f) => [f, hash(fs.readFileSync(path.join(dir, f)))]).sort()), was = all();
  for (const r of people) {
    for (const m of [{ ids }, { who: A.me.id }, { ids, look: 1 }]) for (const key of [r.me.session, '', A.who.secret, b.links.edit]) assert.ok([403, 429].includes((await h.api(`boards/${b.id}/erase`, m, { raw: true, key })).status)); // the first wrong keys get 403, more of them 429: both before anything is looked at, and the host's own goes on working
    for (const m of [{ t: 'erase', ids }, { t: 'erase', who: A.me.id }, { t: 'gone', ids }]) assert.equal(await ask(r, m), 'bad');
  }
  assert.equal(all(), was); assert.deepEqual(await bin(H), ids); assert.equal(H.members.get(A.me.id).name, 'Ada Quill');
  for (const m of [{}, { ids: [] }, { ids: 'all' }, { ids: ['../x'] }, { who: 5 }, { who: '../x' }, { ids, who: A.me.id }]) assert.equal((await h.api(`boards/${b.id}/erase`, m, { raw: true })).status, 400, JSON.stringify(m)); const why = async (m) => (await h.api(`boards/${b.id}/erase`, m)).why; assert.equal(await why({ ids: [newId(8)] }), 'gone'); assert.equal(await why({ who: newId() }), 'who'); assert.equal(await why({ who: H.me.id }), 'who'); assert.equal(all(), was);
  for (const s of [H, A]) s.stop(); for (const r of people) r.ws.close(); await h.stop();
});

const NAME = 'Marlow Finch';
test('erase a name: in no file any more, the words stay, and who has the same or a longer name keeps it', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), { b, H, A, dir } = X, me = A.me.id, J = person(h, b, 'edit', { name: 'Marlow Finch Junior' }); await live(J); const c = { id: newId(), t: 'cmt', x: 0, y: 0, tx: `@Marlow Finch, look. @marlow finch: yes @Marlow Finch Junior and @Marlow Finches`, mn: [me, J.me.id] }, free = note(900, 0, { tx: 'Marlow wrote Finch here' });
  H.edit([['+', c], ['+', { id: newId(), t: 'msg', th: c.id, tx: `@${NAME} again`, mn: [me] }], ['+', { id: newId(), t: 'say', tx: `hello @${NAME}!`, mn: [me] }], ['+', { id: newId(), t: 'card', x: 0, y: 900, w: 300, h: 100, tx: 'Task', wh: NAME }], ['+', free]]); await saved(H); await h.api(`boards/${b.id}/versions`, { keep: 'names' }); H.edit([['=', c.id, { x: 3 }]]); await saved(H); assert.ok(where(dir, NAME).length > 4);
  assert.deepEqual(await h.api(`boards/${b.id}/erase`, { who: me }), { done: true }); await live(H, A, J); await until(() => H.view.get(c.id), 'loaded'); const is = H.view.get(c.id); assert.equal(is.tx, `@Guest, look. @Guest: yes @Marlow Finch Junior and @Marlow Finches`); assert.deepEqual(is.mn, [me, J.me.id]); assert.equal(H.view.get(free.id).tx, free.tx); assert.equal([...H.view.values()].find((o) => o.t === 'card').wh, 'Guest'); assert.equal(H.members.get(me).name, 'Guest'); assert.equal(H.view.get(X.stay.id).by, me); assert.equal(A.me.ask, 1); assert.equal(J.me.ask, undefined);
  const left2 = () => where(dir, NAME, NAME.toLowerCase()).filter((f) => { const t = f.split(':')[0], raw = fs.readFileSync(path.join(dir, t)), s = (t.endsWith('.gz') ? zlib.gunzipSync(raw) : raw).toString('utf8'); return /marlow finch(?! Junior|es)/i.test(s); }); assert.deepEqual(left2(), []);
  // the page that is still open says the old name by itself, with a colour and after a lost connection
  A.send({ t: 'name', name: NAME, color: 5 }); await until(() => H.members.get(me).color === 5, 'the colour counts'); assert.equal(H.members.get(me).name, 'Guest'); A.lost(); A.hurry(); await live(A); assert.equal(H.members.get(me).name, 'Guest'); assert.equal(A.me.ask, 1);
  A.edit([['+', { id: newId(), t: 'say', tx: `I am @${NAME}`, mn: [me] }]]); await saved(A); assert.ok([...H.view.values()].some((o) => o.tx === 'I am @Guest')); assert.ok(![...H.view.values()].some((o) => /@marlow finch(?! Junior|es)/i.test(o.tx || '')));
  for (const s of [H, A, J]) s.stop(); await h.stop(); assert.deepEqual(left2(), []);
  // after a new start, with everything the browser kept; then they type a name themselves
  await h.start(); const B = person(h, b, 'edit', { name: NAME, who: { member: me, secret: A.who.secret } }); await live(B); assert.equal(B.me.id, me); assert.equal(B.members.get(me).name, 'Guest'); assert.equal(B.me.ask, 1); B.send({ t: 'name', name: 'Rowan', color: 1, own: 1 }); await until(() => B.members.get(me).name === 'Rowan', 'the new name'); B.lost(); B.hurry(); await live(B); assert.equal(B.me.ask, undefined); assert.equal(B.members.get(me).name, 'Rowan', 'the old name said by the page is not taken'); B.send({ t: 'name', name: NAME, color: 2 }); await until(() => B.members.get(me).color === 2, 'colour'); assert.equal(B.members.get(me).name, 'Rowan');
  B.send({ t: 'name', name: NAME, color: 2, own: 1 }); await until(() => B.members.get(me).name === NAME, 'typed in by themselves it is their name again'); B.stop(); await h.stop();
});

test('erase a name: a hard end before every step; whose seat is gone; a viewer and somebody who was sent away', async () => {
  const h = await new Host().start(), X = await full(h), { b, H, A, dir } = X, me = A.me.id; H.edit([['+', { id: newId(), t: 'cmt', x: 0, y: 0, tx: `@${NAME} look`, mn: [me] }]]); await saved(H); await h.api(`boards/${b.id}/versions`, { keep: 'n' }); const secret = A.who.secret; A.stop(); H.stop(); await h.stop(); await decide(dir, await Erased.of(dir), { who: me, name: NAME }); assert.ok(!fs.readFileSync(path.join(dir, 'erase.json'), 'utf8').includes('Marlow'), 'the job does not hold the name either');
  const { n } = await ends(h.data, dir, async (d, hit) => { assert.deepEqual(where(d, NAME), [], hit); const door = JSON.parse(fs.readFileSync(path.join(d, 'door.json'), 'utf8')); assert.equal(door.members[me].name, 'Guest'); assert.equal(door.links.edit, b.links.edit); assert.ok(fs.existsSync(path.join(d, 'pics', hash(X.one) + '.png')), 'pictures stay'); }); assert.ok(n >= 8, `${n} steps`);
  await h.start(); assert.deepEqual(where(dir, NAME), []); await h.api(`boards/${b.id}/links`, { all: 1 }); const { links } = await h.api(`boards/${b.id}/links`); const B = person(h, { id: b.id, links }, 'edit', { name: NAME, who: { member: me, secret } }); await live(B); assert.notEqual(B.me.id, me); await until(() => B.members.get(B.me.id), 'the list of people'); assert.equal(B.members.get(B.me.id).name, 'Guest', 'a new seat, but the browser still says whose it was'); assert.equal(B.me.ask, 1); B.send({ t: 'name', name: 'Rowan', color: 1, own: 1 }); await until(() => B.members.get(B.me.id).name === 'Rowan', 'typed in'); B.send({ t: 'name', name: NAME, color: 2 }); await until(() => B.members.get(B.me.id).color === 2, 'heard'); assert.equal(B.members.get(B.me.id).name, 'Rowan', 'another page of this browser that still knows the old name'); B.stop(); await h.stop(); assert.deepEqual(where(dir, NAME), []); 
  await h.start(); const H2 = person(h, { id: b.id, links }, 'host'), V = person(h, { id: b.id, links }, 'view', { name: 'Vera Plume' }); await live(H2, V); const v = V.me.id; H2.sendAway(v); await until(() => H2.members.get(v)?.ban, 'sent away'); assert.deepEqual(await h.api(`boards/${b.id}/erase`, { who: v }), { done: true }); await live(H2); assert.equal(H2.members.get(v).name, 'Guest'); assert.ok(H2.members.get(v).ban, 'still sent away'); assert.deepEqual(where(dir, 'Vera Plume'), []); H2.stop(); V.stop(); await h.stop();
});

test('erase: a damaged job or list stops nothing, and boards of the old host stay as they were', async () => {
  const data = folder(); fs.cpSync(path.join(root, 'tests', 'old-data'), data, { recursive: true }); const F = JSON.parse(fs.readFileSync(path.join(data, 'facts.json'), 'utf8')); fs.rmSync(path.join(data, 'facts.json')); const h = await new Host({ data }).start(), b = { id: F.full.id, links: F.full.links }, dir = path.join(data, 'boards', b.id), H = person(h, b, 'host'); await live(H); assert.ok(!fs.existsSync(path.join(dir, 'erased.json')), 'nothing new in there before it is needed');
  const g = await bin(H), id = H.view.get(F.full.away) ? null : F.full.away; assert.ok(id); assert.ok(where(dir, 'taken away').length); assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: g }), { done: true }); await live(H); assert.deepEqual(where(dir, 'taken away'), []); assert.equal(H.view.size, F.full.things); const { versions } = await h.api(`boards/${b.id}/versions`); for (const v of F.full.versions) assert.ok(versions.some((x) => x.at === v.at && x.name === v.name)); H.stop(); await h.stop();
  fs.writeFileSync(path.join(dir, 'erase.json'), '{half'); fs.writeFileSync(path.join(dir, 'erased.json'), '{half'); await h.start(); const Z = person(h, b, 'host'); await live(Z); assert.equal(Z.view.size, F.full.things); assert.ok(h.logs.some((l) => /erase\.json is damaged/.test(l))); Z.stop(); await h.stop();
});

test('erase: names with letters that change their length, short ones, and many @ do no harm', async () => {
  const E = new Erased(), M = { a: { name: 'Guest' }, b: { name: 'Bo' } }, put = (id, name) => E.who.set(id, [E.print(name)]), tx = (s, mn = ['a'], t = 'say') => E.unname({ t, tx: s, mn }, M).tx; put('a', 'İnci Öz'); assert.equal(tx('@İnci Öz, hi @İnci Özer'), '@Guest, hi @İnci Özer'); put('a', 'Jo'); assert.equal(tx('@Jo @jo @Joe a@Jo'), '@Guest @Guest @Joe a@Guest'); assert.equal(tx('@Jo', ['b']), '@Jo', 'somebody else is meant'); assert.equal(tx('@Jo', undefined), '@Guest'); assert.equal(tx('plain Jo', ['a']), 'plain Jo');
  const o = { t: 'note', tx: '@Jo' }; assert.equal(E.unname(o, M), o, 'notes are free text'); assert.equal(E.unname({ wh: 'jo' }, M, { t: 'card' }).wh, 'Guest'); put('a', 'Bo'); assert.equal(E.unname({ t: 'card', wh: 'Bo' }, M).wh, 'Bo', 'there is another Bo'); const long = '@Bo '.repeat(500); assert.ok(tx(long, ['a'], 'cmt').length <= 2000); const t0 = Date.now(); E.unname({ t: 'cmt', tx: '@'.repeat(2000), mn: ['a'] }, M, undefined, 200); assert.ok(Date.now() - t0 < 1000);
});

// ---- what the review of 1.8.0 found
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };

test('erase: the question says when an older state shows something else, and whose that was', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host', { name: 'Owner' }), A = person(h, b, 'edit', { name: 'Alice Reed' }), M = person(h, b, 'edit', { name: 'Mallory' }); await live(H, A, M); const look = async () => h.api(`boards/${b.id}/erase`, { ids: [(await bin(H))[0]], look: 1 });
  const N = note(0, 0, { tx: 'the work of Alice' }), R = note(300, 0, { tx: 'a second one of Alice' }), own = note(600, 0, { tx: 'first words' }), same1 = note(900, 0, { tx: 'never changed' }); A.edit([['+', N], ['+', R], ['+', own], ['+', same1]]); await saved(A); await until(() => M.view.has(same1.id), 'there'); await h.api(`boards/${b.id}/versions`, { keep: 'before' });
  M.edit([['=', N.id, { tx: 'SPAM' }]]); await saved(M); M.edit([['-', N.id]]); await away(N, H, A, M); await saved(M); assert.deepEqual((await look()).was, { n: 1, tx: 'the work of Alice', by: 'Alice Reed', not: 1 });
  // or she takes it away and puts something of her own under the same number
  M.edit([['-', R.id]]); await away(R, H, A, M); await saved(M); const raw = new Raw(h); await raw.in(b, 'edit', { name: 'Mallory' }); await raw.tx([['+', { ...R, tx: 'SPAM too' }]]); await until(() => A.view.get(R.id)?.tx === 'SPAM too', 'back'); await raw.tx([['-', R.id]]); await away(R, H, A); const w = (await look()).was; assert.equal(w.n, 1); assert.equal(w.tx, 'a second one of Alice'); assert.equal(w.by, 'Alice Reed'); assert.equal(w.not, 1);
  A.edit([['=', own.id, { tx: 'second words' }]]); await saved(A); A.edit([['-', own.id]]); await away(own, H, A, M); await saved(A); assert.deepEqual((await look()).was, { n: 1, tx: 'first words', by: 'Alice Reed' }, 'her own change is said without an alarm');
  A.edit([['-', same1.id]]); await away(same1, H, A, M); await saved(A); assert.equal((await look()).was, undefined);
  for (const s of [H, A, M]) s.stop(); raw.ws.close(); await h.stop();
});

test('erase: the question also says it when something else than the title was changed, and not when it was only moved or coloured', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host', { name: 'Owner' }), A = person(h, b, 'edit', { name: 'Alice Reed' }), M = person(h, b, 'edit', { name: 'Mallory' }); await live(H, A, M);
  const end = (x, y) => ({ o: '', x, y, u: 0, v: 0 }), box = { y: 0, w: 200, h: 100 }, K = { id: newId(), t: 'card', x: 0, ...box, tx: 'Plan', ds: 'three weeks of notes' }, F = { id: newId(), t: 'frame', x: 300, ...box, tx: 'Talk', nt: 'what I want to say' }, B = { id: newId(), t: 'kan', x: 600, ...box, tx: 'Work', cl: [{ i: 'aaaa', tx: 'First steps', c: 'white' }] }, P = { id: newId(), t: 'pen', x: 900, ...box, p: [0, 0, 50, 50, 90, 10], pw: 90, ph: 50 }, Y = { id: newId(), t: 'card', x: 1200, ...box, tx: 'Only moved', ds: 'stays' }, L = { id: newId(), t: 'line', a: end(0, 500), e: end(90, 500), tx: 'a way' };
  A.edit([K, F, B, P, Y, L].map((o) => ['+', o])); await saved(A); assert.deepEqual(A.refusals, []); await until(() => M.view.has(L.id), 'there'); await h.api(`boards/${b.id}/versions`, { keep: 'before' });
  const was = async (o, f) => { M.edit([['=', o.id, f]]); await saved(M); M.edit([['-', o.id]]); await away(o, H, A, M); await saved(M); assert.deepEqual(M.refusals, []); return (await h.api(`boards/${b.id}/erase`, { ids: [(await bin(H))[0]], look: 1 })).was; }, alice = { n: 1, by: 'Alice Reed', not: 1 };
  assert.deepEqual(await was(K, { ds: 'gone' }), { ...alice, tx: 'three weeks of notes' }); assert.deepEqual(await was(F, { nt: '' }), { ...alice, tx: 'what I want to say' }); assert.deepEqual(await was(B, { cl: [] }), { ...alice, tx: 'Work' }); { const w = await was(P, { p: [0, 0, 1, 1] }); assert.equal(w?.n, 1); assert.equal(w.by, 'Alice Reed'); assert.equal(w.not, 1); }
  assert.equal(await was(Y, { x: 1500, y: 40, c: 'blue' }), undefined, 'moved and coloured'); assert.equal(await was(L, { e: end(300, 700) }), undefined, 'a line with another end'); for (const s of [H, A, M]) s.stop(); await h.stop();
});

test('erase: a file that can not be read stops it before it is decided, for things and for names', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), ids = await bin(X.H), me = X.A.me.id, V = path.join(X.dir, 'versions'), f = path.join(V, fs.readdirSync(V).find((n) => n.endsWith('.gz'))), keep = fs.readFileSync(f), why = async (m) => (await h.api(`boards/${X.b.id}/erase`, m)).why;
  fs.rmSync(f); fs.mkdirSync(f); for (const m of [{ ids }, { who: me }, { who: me, look: 1 }, { ids, look: 1 }]) assert.equal(await why(m), 'files', JSON.stringify(m)); assert.ok(!fs.existsSync(path.join(X.dir, 'erase.json'))); X.A.edit([['+', note(0, 900, { tx: 'goes on' })]]); await saved(X.A); assert.deepEqual(await bin(X.H), ids); assert.equal(X.H.members.get(me).name, NAME);
  fs.rmdirSync(f); const list = path.join(X.dir, 'bin.json'), held = fs.readFileSync(list); fs.rmSync(list); fs.mkdirSync(list); assert.equal(await why({ who: me }), 'files', 'the bin'); fs.rmdirSync(list); fs.writeFileSync(list, held);
  fs.writeFileSync(f, 'damaged'); assert.equal((await h.api(`boards/${X.b.id}/erase`, { who: me, look: 1 })).hurt, 2, 'a damaged older version goes too, and the question says so'); fs.writeFileSync(f, keep); assert.deepEqual(await h.api(`boards/${X.b.id}/erase`, { who: me }), { done: true }); await live(X.H, X.A); assert.deepEqual(where(X.dir, NAME), []); for (const s of [X.H, X.A]) s.stop(); await h.stop();
});

test('erase a name: one that was changed since the question stays', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b, 'edit', { name: 'Old Name' }); await live(H, A); const id = A.me.id; A.send({ t: 'name', name: 'New Name', color: 1, own: 1 }); await until(() => H.members.get(id)?.name === 'New Name', 'the new name');
  assert.equal((await h.api(`boards/${b.id}/erase`, { who: id, name: 'Old Name' })).why, 'changed'); assert.equal(H.members.get(id).name, 'New Name'); assert.equal((await h.api(`boards/${b.id}/erase`, { who: id, name: 5 }, { raw: true })).status, 400); assert.deepEqual(await h.api(`boards/${b.id}/erase`, { who: id, name: 'New Name' }), { done: true }); for (const s of [H, A]) s.stop(); await h.stop();
});

test('erase: whoever comes while it lasts is told to wait, not that the link is wrong; a small picture too', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), ids = await bin(X.H), g = gate(), was = HOST.helloMs, epoch = X.H.epoch; HOST.helloMs = 400; finish.at = () => g.p;
  try {
    const done = h.api(`boards/${X.b.id}/erase`, { ids }); await until(() => fs.existsSync(path.join(X.dir, 'erase.json')), 'decided'); const raw = new Raw(h), w = await raw.in(X.b); assert.equal(w.t, 'bye'); assert.equal(await raw.closed, 4003); assert.equal((await up(h, `boards/${X.b.id}/thumb/${epoch}`, png(9, 9))).status, 503); assert.equal((await up(h, `boards/${X.b.id}/cover`, png(9, 9))).status, 503);
    const again = h.api(`boards/${X.b.id}/erase`, { ids }); await sleep(1500); for (const s of [X.H, X.A]) assert.notEqual(s.state, 'out', 'nobody is thrown out'); g.open(); assert.deepEqual(await done, { done: true }); assert.equal((await again).why, 'gone', 'a second one waits and finds nothing');
  } finally { HOST.helloMs = was; delete finish.at; g.open(); }
  for (const s of [X.H, X.A]) s.hurry(); await live(X.H, X.A); assert.deepEqual(left(X), []); for (const s of [X.H, X.A]) s.stop(); await h.stop();
});

test('erase: what the host keeps in its memory for the next opening has no words of it', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b); await live(H, A); const N = note(0, 0, { tx: 'shown' }), K = note(300, 0, { tx: 'other' }); A.edit([['+', N], ['+', K]]); await saved(A); A.edit([['-', N.id]]); await away(N, H); const [g] = await bin(H); A.edit([['-', K.id]]); await away(K, H); await saved(A); const B = h.server.boards, R = await h.room(b.id); assert.ok(R.trash.has(N.id));
  let seen = null; const set = B.carry.set; B.carry.set = function (k, v) { seen = v; return set.call(this, k, v); }; assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: [g] }), { done: true }); assert.ok(!seen.trash.some(([i]) => i === N.id)); assert.ok(seen.trash.some(([i]) => i === K.id)); await live(H, A); for (const s of [H, A]) s.stop(); await h.stop();
});

test('erase: a picture just sent and not placed yet stays, one that was ever placed goes, and an old one too', async () => {
  const h = await new Host({ room: { picFresh: 60_000 } }).start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b), dir = path.join(h.data, 'boards', b.id); await live(H, A); const one = png(11, 11, 1), two = png(12, 12, 2), three = png(13, 13, 3), on = (p) => fs.existsSync(path.join(dir, 'pics', hash(p) + '.png')), N = note(0, 0, { tx: 'goes' });
  for (const p of [one, two]) await A.putPicture(p); const P = pic(hash(two)); A.edit([['+', N], ['+', P]]); await saved(A); A.edit([['-', P.id]]); await away(P, H); A.edit([['-', N.id]]); await away(N, H); await saved(A); const l = await bin(H); await h.api(`boards/${b.id}/gone`, { ids: [l[1]] }); assert.ok(on(one) && on(two));
  assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: [l[0]] }), { done: true }); await live(H, A); assert.ok(on(one), 'just sent'); assert.ok(!on(two), 'it was on the board once'); const Q = pic(hash(one)); A.edit([['+', Q]]); await saved(A); await until(() => H.view.has(Q.id), 'placed after it'); assert.deepEqual(A.refusals, []);
  // in the list before its file is there: whoever names it in between takes it off again
  const four = png(14, 14, 4), room = await h.room(b.id), coming = room.addPicture({ role: 'host', member: 'host' }, four, { ext: 'png', w: 14, h: 14 }); assert.ok(room.newPics.has(hash(four)), 'at once'); await coming; room.newPics.delete(hash(four));
  // still just sent after the board was closed for it; but one the erased thing showed goes
  await A.putPicture(three); const Z = note(0, 0, { tx: 'z' }); A.edit([['+', Z]]); await saved(A); A.edit([['-', Z.id]]); await away(Z, H); await saved(A); const R = await h.room(b.id); assert.deepEqual(R.justSent(), [hash(three)]); R.opts.picFresh = -1; assert.deepEqual(R.justSent(), []); assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids: [(await bin(H))[0]] }), { done: true }); await live(H, A); assert.ok(!on(three), 'sent long ago and never placed'); for (const s of [H, A]) s.stop(); await h.stop();
  const k = await new Host({ data: folder() }).start(), X = await full(k); for (const s of [X.H, X.A]) s.stop(); await k.stop(); await decide(X.dir, await Erased.of(X.dir), { ids: X.gone.map((o) => o.id), spare: [hash(X.one)] }); await k.start(); (await right(k, X)).stop(); await k.stop();
});

test('erase a name: in a change to a comment or a card too, also among many @, and an edit compares only so many', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b, 'edit', { name: NAME }); await live(H, A); const me = A.me.id, c = { id: newId(), t: 'cmt', x: 0, y: 0, tx: 'hello' }, k = { id: newId(), t: 'card', x: 300, y: 0, w: 200, h: 100, tx: 'a card' }; H.edit([['+', c], ['+', k]]); await saved(H); assert.deepEqual(await h.api(`boards/${b.id}/erase`, { who: me }), { done: true }); await live(H, A);
  const raw = new Raw(h); await raw.in(b, 'edit', { name: 'Zed' }); const mine = { id: newId(), t: 'cmt', x: 0, y: 50, tx: 'x' }; await raw.tx([['+', mine]]); await raw.tx([['=', mine.id, { tx: `@${NAME} again` }], ['=', k.id, { wh: NAME }]]); await until(() => H.view.get(mine.id)?.tx !== 'x', 'changed'); assert.equal(H.view.get(mine.id).tx, '@Guest again'); assert.equal(H.view.get(k.id).wh, 'Guest');
  let n = 0; const real = Erased.prototype.print; Erased.prototype.print = function (s) { n++; return real.call(this, s); }; const words = (j) => Array.from({ length: 140 }, (_, i) => `@${String(j * 1000 + i).padStart(NAME.length, 'a')}`).join(' ').slice(0, 2000);
  try { await raw.tx(Array.from({ length: 40 }, (_, j) => ['+', { id: newId(), t: 'cmt', x: j, y: 99, tx: words(j) }])); } finally { Erased.prototype.print = real; } assert.ok(n > 100 && n <= 200, `${n} compared`); const S = (await h.room(b.id)).bucket(raw.me?.id ?? [...H.members.values()].find((m) => m.name === 'Zed').id).steps; assert.ok(S.left < S.burst - 1000, `whoever sends many has less left: ${S.left}`);
  S.fill(); S.left = 50; await raw.tx([['=', mine.id, { tx: words(77) }]]); assert.ok(S.left < 0, `also with little left: ${S.left}`); assert.ok(S.take(1) > 0, 'then they wait'); for (const s of [H, A]) s.stop(); raw.ws.close(); await h.stop();
});

test('erase a name: the same texts in many older versions are looked at once, and the others get their turn in between', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b, 'edit', { name: NAME }), dir = path.join(h.data, 'boards', b.id); await live(H, A); const me = A.me.id, l = Array.from({ length: 120 }, (_, i) => ({ id: newId(), t: 'cmt', x: i, y: 0, tx: `${i} ` + `@${NAME} @${'b'.repeat(NAME.length)} `.repeat(4) })); H.edit(l.map((o) => ['+', o])); await saved(H); for (let i = 0; i < 4; i++) { H.edit([['=', l[0].id, { x: i }]]); await saved(H); await h.api(`boards/${b.id}/versions`, { keep: 'v' + i }); } for (const s of [H, A]) s.stop(); await h.stop();
  await decide(dir, await Erased.of(dir), { who: me, name: NAME }); let n = 0, rests = 0, t = 0; const real = Erased.prototype.print, now = performance.now, soon = globalThis.setImmediate; Erased.prototype.print = function (s) { n++; return real.call(this, s); }; performance.now = () => (t += 1); globalThis.setImmediate = (f, ...a) => { rests++; return soon(f, ...a); };
  try { assert.equal(await finish(dir), true); } finally { Erased.prototype.print = real; performance.now = now; globalThis.setImmediate = soon; } assert.ok(n > 0 && n <= 2 * 120, `${n} compared, for five states of 120 comments`); assert.ok(rests >= 40, `${rests} pauses`); assert.deepEqual(where(dir, NAME), []);
});

test('closing a board waits for a whole copy that is being written', async () => {
  const dir = folder(), st = new Store(dir); await st.load(); const g = gate(); let shut = false; st.compacting = g.p.then(() => { st.compacting = null; }); const end = st.close().then(() => { shut = true; }); await sleep(150); assert.equal(shut, false); assert.ok(!st.closed); g.open(); await end; assert.ok(st.closed);
});

test('erase: two at once, and the first is through while the second still looks at the files: the second changes nothing', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b, 'edit', { name: NAME }); await live(H, A); const N = note(0, 0, { tx: 'goes' }); A.edit([['+', N]]); await saved(A); A.edit([['-', N.id]]); await away(N, H); await saved(A); const ids = await bin(H), g = gate(), real = disk.open; let held = false;
  disk.open = async function (f, flags, ...a) { if (flags === 'r+' && !held) { held = true; await g.p; } return real.call(this, f, flags, ...a); }; const second = h.api(`boards/${b.id}/erase`, { who: A.me.id }); try { await until(() => held, 'it looks'); } finally { disk.open = real; }
  assert.deepEqual(await h.api(`boards/${b.id}/erase`, { ids }), { done: true }); await live(H, A); g.open(); assert.equal((await second).why, 'busy'); A.edit([['+', note(0, 0, { tx: 'goes on' })]]); await saved(A); assert.equal(H.members.get(A.me.id).name, NAME); for (const s of [H, A]) s.stop(); await h.stop();
});

test('erase: a request that still holds the board from before writes neither its people nor its bin once more', async () => {
  const h = await new Host({ data: folder() }).start(), X = await full(h), old = await h.room(X.b.id), me = X.A.me.id, door = path.join(X.dir, 'door.json'), list = path.join(X.dir, 'bin.json');
  assert.deepEqual(await h.api(`boards/${X.b.id}/erase`, { who: me }), { done: true }); const a = fs.readFileSync(door, 'utf8'), b = fs.readFileSync(list); assert.ok(!a.includes(NAME)); assert.ok(JSON.stringify(old.door).includes(NAME), 'the old one still knows it');
  await assert.rejects(old.saveDoor()); await assert.rejects(old.saveBin()); await sleep(200); assert.equal(fs.readFileSync(door, 'utf8'), a); assert.deepEqual(fs.readFileSync(list), b); for (const s of [X.H, X.A]) s.stop(); await h.stop();
});
