// What Miro has beyond notes and lines: private notes, votings, tables, rich text, the bin, passwords, copies, presenting.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Host, HostProgram, Raw, dice, live, note, person, root, same, sleep, until } from './help.mjs';
import { NOTE_COLORS, SETTINGS, SHAPES, TYPES, cellId, cleanObject, fingerprint, newId } from '../app/page/shared/schema.js';

function png(w = 4, h = 4, seed = 1) {
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([n, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(Buffer.alloc((w + 1) * h, seed))), part('IEND', Buffer.alloc(0))]);
}
const start = async (o) => { const h = await new Host(o).start(), b = await h.board(); return { h, b }; };
const table = (rows = 2, cols = 2) => cleanObject({ id: newId(), t: 'tab', x: 0, y: 0, cl: Array.from({ length: cols }, () => ({ i: newId(4), w: 120 })), rw: Array.from({ length: rows }, () => ({ i: newId(4), h: 40 })) });
const cell = (T, r, c, more) => ({ id: cellId(T.id, T.rw[r].i, T.cl[c].i), t: 'cell', o: T.id, r: T.rw[r].i, c: T.cl[c].i, ...more });

test('private notes: nobody else ever gets the text, until it is revealed', async () => {
  const h = await new HostProgram().start(), b = await h.board(), SECRET = 'plum pudding 7331';
  const A = person(h, b, 'edit', { name: 'A' }), B = person(h, b, 'edit', { name: 'B' }), old = note(0, 0, { tx: 'open words' }); await live(A, B);
  const ear = new Raw(h); await ear.in(b); A.edit([['+', old]]); await until(() => B.view.has(old.id), 'the open note');
  A.send({ t: 'priv', do: 'start' }); await until(() => A.side.priv && B.side.priv, 'private on');
  const n = note(300, 0, { tx: SECRET, rt: [[0, 4, 1]] }); A.edit([['+', n]]);
  await until(() => B.view.get(n.id)?.pv && !A.unsaved, 'the hidden note'); assert.equal(B.view.get(n.id).tx, ''); assert.deepEqual(B.words(B.view.get(n.id)), { tx: '', rt: [], hidden: true });
  assert.equal(A.words(A.view.get(n.id)).tx, SECRET); assert.deepEqual(A.words(A.view.get(n.id)).rt, [[0, 4, 1]]);
  A.edit([['=', n.id, { tx: SECRET + ' more' }]]); await until(() => !A.unsaved, 'saved'); assert.equal(A.words(A.view.get(n.id)).tx, SECRET + ' more');
  B.edit([['=', n.id, { tx: 'mine now' }]]); await until(() => B.refusals.length, 'the refusal'); assert.equal(B.refusals[0].why, 'private');
  B.edit([['=', n.id, { x: 500 }]]); await until(() => A.view.get(n.id).x === 500, 'moved'); assert.equal(A.words(A.view.get(n.id)).tx, SECRET + ' more');
  const late = person(h, b, 'edit', { name: 'late' }), again = person(h, b, 'edit', { name: 'A', who: { member: A.who.member, secret: A.who.secret } }); await live(late, again);
  assert.equal(late.words(late.view.get(n.id)).hidden, true); await until(() => again.words(again.view.get(n.id)).tx === SECRET + ' more', 'the own words in a second tab');
  for (const w of ['gone', 'acts']) assert.ok(!JSON.stringify(await B.lately(w)).includes('pudding'));
  await h.kill(); await h.start(); await live(A, B, late, again); await until(() => again.words(again.view.get(n.id)).tx === SECRET + ' more', 'the own words after a crash'); assert.equal(B.view.get(n.id).tx, '');
  assert.ok(!JSON.stringify(ear.got).includes('pudding'), 'the text went to somebody else'); assert.ok(!JSON.stringify([...B.base.values()]).includes('pudding'));
  B.send({ t: 'priv', do: 'end' }); await until(() => B.sorries.length, 'only the starter may end it'); A.send({ t: 'priv', do: 'end' });
  await until(() => B.side.priv?.end, 'the countdown'); await until(() => !B.side.priv && B.view.get(n.id).tx === SECRET + ' more', 'revealed', 9000);
  const o = B.view.get(n.id); assert.equal(o.pv, 0); assert.equal(B.words(o).hidden, false); await until(() => !A.unsaved && A.rev === B.rev, 'all the same'); assert.equal(fingerprint(A.view), fingerprint(B.view));
  for (const s of [A, B, late, again]) s.stop(); await h.stop(); await h.start(); const s = person(h, b, 'view'); await live(s); assert.equal(s.view.get(n.id).tx, SECRET + ' more'); s.stop(); await h.stop();
});

test('somebody who just came in keeps their seat when the host is killed at that very moment', async () => {
  const h = await new HostProgram().start(), b = await h.board(), l = [];
  for (let i = 0; i < 4; i++) { const s = person(h, b, 'edit', { name: 'N' + i }); await until(() => s.me, 'the welcome'); const id = s.me.id; l.push([s, id]); await h.kill(); await h.start(); await live(...l.map((x) => x[0])); for (const [p, was] of l) assert.equal(p.me.id, was, 'a stranger to the host'); }
  for (const [s] of l) s.stop(); await h.stop();
});

test('private notes: showing only the own ones', async () => {
  const { h, b } = await start(), A = person(h, b), B = person(h, b), H = person(h, b, 'host'); await live(A, B, H);
  H.send({ t: 'priv', do: 'start', each: 1 }); await until(() => A.side.priv && B.side.priv, 'on'); const a = note(0, 0, { tx: 'from a' }), c = note(0, 0, { tx: 'from b' }); A.edit([['+', a]]); B.edit([['+', c]]);
  await until(() => H.view.get(a.id)?.pv && H.view.get(c.id)?.pv, 'both hidden'); A.send({ t: 'priv', do: 'mine' }); await until(() => B.view.get(a.id).tx === 'from a', 'the first is open'); assert.equal(H.view.get(c.id).tx, ''); assert.ok(H.side.priv);
  A.undo(); await until(() => !B.view.has(a.id), 'undone'); A.redo(); await until(() => B.view.has(a.id), 'back'); await same(await h.room(b.id), H); for (const s of [A, B, H]) s.stop(); await h.stop();
});

test('private notes: one that is taken away and brought back keeps its text', async () => {
  const { h, b } = await start(), A = person(h, b), B = person(h, b), H = person(h, b, 'host'); await live(A, B, H); const open = note(0, 0, { tx: 'was open' }); A.edit([['+', open]]); await until(() => B.view.has(open.id), 'the open one'); H.send({ t: 'priv', do: 'start' }); await until(() => A.side.priv && B.side.priv, 'on');
  const l = [1, 2, 3, 4].map((i) => note(i, 0, { tx: 'text ' + i })); A.edit(l.map((o) => ['+', o])); await until(() => l.every((o) => B.view.get(o.id)?.pv), 'hidden'); const [p, q, r, z] = l.map((o) => o.id), text = (s, id) => s.view.get(id)?.tx;
  B.edit([['-', p]]); await until(() => !A.view.has(p), 'gone'); B.undo(); await until(() => A.view.has(p) && B.view.get(p)?.pv, 'back, still hidden'); assert.equal(text(B, p), ''); assert.equal(A.words(A.view.get(p)).tx, 'text 1');
  B.edit([['-', q]]); await until(() => !A.view.has(q), 'gone'); const [g] = await B.lately('gone'); B.send({ t: 'revive', id: g.i }); await until(() => B.view.get(q)?.pv, 'revived, still hidden');
  B.edit([['-', open.id]]); await until(() => !H.view.has(open.id), 'gone'); const [k] = await B.lately('gone'); H.send({ t: 'revive', id: k.i }); await until(() => H.view.has(open.id) && A.view.has(open.id), 'the open one back');
  B.edit([['-', r]], { gesture: 'r' }); B.edit([['-', z]], { gesture: 'z' }); await until(() => !A.view.has(z) && !A.view.has(r), 'both gone'); H.send({ t: 'priv', do: 'end' }); await until(() => !B.side.priv, 'over', 9000);
  assert.equal(text(B, p), 'text 1'); assert.equal(text(B, q), 'text 2'); assert.equal(text(B, open.id), 'was open'); B.undo(); await until(() => A.view.has(z), 'undone afterwards'); assert.equal(text(A, z), 'text 4');
  const bin = await A.lately('gone'), e = bin.find((x) => x.l[0].tx === 'text 3'); assert.ok(e, 'the bin has the text now'); A.send({ t: 'revive', id: e.i }); await until(() => B.view.has(r), 'the last'); assert.equal(text(B, r), 'text 3');
  await same(await h.room(b.id), A, B, H); for (const o of A.view.values()) assert.ok(!o.pv); for (const s of [A, B, H]) s.stop(); await h.stop();
});

test('voting: limits, one for each thing, only some kinds, an area, a time, results that stay', async () => {
  const { h, b } = await start(), A = person(h, b), B = person(h, b), V = person(h, b, 'view'); await live(A, B, V);
  const n1 = note(0, 0, { tx: 'first' }), n2 = note(300, 0, { tx: 'second' }), far = note(9000, 0), t = { id: newId(), t: 'text', x: 0, y: 0, tx: 'words' }; A.edit([n1, n2, far, t].map((o) => ['+', o])); await until(() => B.view.has(t.id), 'things');
  A.send({ t: 'vote', do: 'start', name: 'Best one', max: 2, one: 1, kinds: ['note'], area: [-10, -10, 1000, 1000], ms: 60_000 }); await until(() => B.side.vote?.open, 'open'); assert.equal(B.side.vote.name, 'Best one'); assert.ok(B.side.vote.end > Date.now());
  const cast = async (s, id, d = 1) => { const k = s.sorries.length, was = JSON.stringify(s.side.vote.mine); s.send({ t: 'vote', do: 'cast', id, d }); await until(() => s.sorries.length > k || JSON.stringify(s.side.vote.mine) !== was, 'a vote'); return s.sorries.length > k ? s.sorries.at(-1).why : 'ok'; };
  assert.equal(await cast(A, n1.id), 'ok'); assert.equal(await cast(A, n1.id), 'votes'); assert.equal(await cast(A, t.id), 'area'); assert.equal(await cast(A, far.id), 'area'); assert.equal(await cast(A, n2.id), 'ok'); assert.equal(await cast(A, n2.id, -1), 'ok'); assert.equal(await cast(B, n1.id), 'ok');
  assert.equal(B.side.vote.all, undefined); assert.equal(B.side.vote.cast, 2); B.send({ t: 'vote', do: 'done' }); await until(() => A.side.vote.done.length === 1, 'done'); V.send({ t: 'vote', do: 'cast', id: n1.id, d: 1 }); await sleep(100); assert.equal(A.side.vote.cast, 2);
  const R = await h.room(b.id); R.setSide({ vote: { ...R.side.vote, end: Date.now() + 200 } }); await until(() => V.side.vote && !V.side.vote.open && V.past.length, 'ended by itself'); assert.deepEqual(V.side.vote.all, { [n1.id]: 2 }); assert.equal(V.past[0].names[n1.id], 'first');
  A.send({ t: 'vote', do: 'clear' }); await until(() => !B.side.vote, 'cleared'); A.send({ t: 'vote', do: 'rename', id: V.past[0].id, name: 'Round 1' }); await until(() => V.past[0].name === 'Round 1', 'renamed');
  for (const s of [A, B, V]) s.stop(); await h.stop(); await h.start(); const s = person(h, b, 'view'); await live(s); await until(() => s.past.length, 'the old results'); assert.equal(s.past[0].name, 'Round 1'); assert.deepEqual(s.past[0].all, { [n1.id]: 2 }); s.stop(); await h.stop();
});

test('tables: two people begin the same cell, a table goes and comes back with all cells', async () => {
  const { h, b } = await start(), A = person(h, b), B = person(h, b), H = person(h, b, 'host'); await live(A, B, H); const T = table(3, 3); A.edit([['+', T]]); await until(() => B.view.has(T.id), 'the table');
  A.edit([['+', cell(T, 0, 0, { tx: 'a' })]]); B.edit([['+', cell(T, 0, 0, { tx: 'b', fl: 'blue' })]]); A.edit([['+', cell(T, 1, 2, { tx: 'x' })]]); const p = await same(await h.room(b.id), A, B, H); assert.ok(p); assert.deepEqual([...A.refusals, ...B.refusals], []); const c = A.view.get(cell(T, 0, 0).id); assert.ok(['a', 'b'].includes(c.tx)); assert.equal(c.fl, 'blue');
  A.edit([['-', T.id]]); await same(await h.room(b.id), A, B, H); assert.equal(B.view.size, 0); const [g] = await B.lately('gone'); assert.equal(g.n, 3); B.send({ t: 'revive', id: g.i }); await until(() => A.view.size === 3, 'all back'); assert.equal(A.view.get(c.id).tx, c.tx);
  A.edit([['=', T.id, { lk: 1 }]]); await until(() => B.view.get(T.id).lk, 'locked'); B.edit([['+', cell(T, 2, 2, { tx: 'no' })]]); await until(() => B.refusals.length, 'refused'); assert.equal(B.refusals[0].why, 'locked');
  assert.equal(cleanObject({ ...cell(T, 0, 0), id: newId() }), null); await same(await h.room(b.id), A, B, H); for (const s of [A, B, H]) s.stop(); await h.stop();
});

test('looks inside a text, links, the board settings and reactions', async () => {
  const { h, b } = await start(), A = person(h, b), B = person(h, b), C = person(h, b, 'comment'); await live(A, B, C); const n = note(0, 0, { tx: 'hello world', rt: [[0, 5, 1], [6, 11, 0, 'https://example.org/']] }); A.edit([['+', n]]); await until(() => B.view.get(n.id)?.rt, 'the looks');
  B.edit([['=', n.id, { tx: 'other' }]]); await until(() => A.view.get(n.id).tx === 'other' && !A.view.get(n.id).rt?.length, 'looks go with their text'); B.undo(); await until(() => A.view.get(n.id).tx === 'hello world', 'undone'); assert.equal(A.view.get(n.id).rt.length, 2);
  for (const url of ['javascript:alert(1)', 'data:text/html,x', ' https://a.b', 'https://a.b/"x', 'file:///c:/', '//a.b']) { assert.equal(cleanObject({ ...n, url }), null, url); assert.equal(cleanObject({ ...n, rt: [[0, 2, 0, url]] }), null, url); }
  for (const rt of [[[2, 1, 1]], [[0, 5, 1], [3, 8, 1]], [[0, 5, 16]], [[0, 5]], 'x', [[0, 5, 1, '', 'url(x)']]]) assert.equal(cleanObject({ ...n, rt }), null, JSON.stringify(rt));
  A.edit([['=', n.id, { url: '#' + n.id, rot: 725 }]]); await until(() => B.view.get(n.id).url, "x", 300).catch(() => {}); assert.equal(B.view.get(n.id).url, undefined, 'notes do not turn: the whole edit is refused'); A.edit([['=', n.id, { url: '#' + n.id }]]); await until(() => B.view.get(n.id).url, 'a link');
  A.edit([['+', { id: SETTINGS, t: 'set', gr: 1 }]]); B.edit([['+', { id: SETTINGS, t: 'set', bg: '#102030' }]]); await same(await h.room(b.id), A, B, C); assert.equal(C.view.get(SETTINGS).gr, 1); assert.equal(C.view.get(SETTINGS).bg, '#102030');
  const r = { id: newId(), t: 'rea', o: n.id, e: '👍' }; C.edit([['+', r]]); await until(() => A.view.has(r.id), 'a reaction'); A.edit([['-', r.id]]); await until(() => A.refusals.length, 'not mine'); C.edit([['-', r.id]]); await same(await h.room(b.id), A, B, C); assert.ok(!A.view.has(r.id)); C.edit([['+', note()]]); await until(() => C.refusals.length, 'commenters add no notes'); for (const s of [A, B, C]) s.stop(); await h.stop();
});

test('the bin: what somebody took away comes back, also after a restart', async () => {
  const { h, b } = await start(), A = person(h, b), V = person(h, b, 'view'); await live(A, V); const l = [note(0, 0, { tx: 'one' }), note(5, 5, { tx: 'two' })]; A.edit(l.map((o) => ['+', o])); await until(() => !A.unsaved, 'saved'); await sleep(60); A.edit(l.map((o) => ['-', o.id])); await same(await h.room(b.id), A); assert.equal(A.view.size, 0);
  await assert.rejects(V.lately('gone')); A.stop(); V.stop(); await h.stop(); await h.start(); const B = person(h, b); await live(B); const [g] = await B.lately('gone'); assert.deepEqual(g.l.map((x) => x.tx).sort(), ['one', 'two']); const ids = new Promise((r) => B.on('revived', r)); B.send({ t: 'revive', id: g.i }); assert.deepEqual((await ids).sort(), l.map((o) => o.id).sort()); await until(() => B.view.size === 2, 'back');
  assert.equal((await B.lately('gone')).length, 0); assert.equal((await B.lately('acts')).length, 2); B.stop(); await h.stop();
});

test('a password on the links, and links that are shut', async () => {
  const { h, b } = await start(), A = person(h, b); await live(A); await h.api(`boards/${b.id}/links`, { pass: 'open sesame' }); await until(() => A.state === 'out', 'sent out'); assert.equal(A.why, 'pass');
  const wrong = person(h, b, 'edit', { who: { pass: 'nope' } }), none = person(h, b, 'edit'); await until(() => wrong.state === 'out' && none.state === 'out', 'both refused'); assert.equal(wrong.why, 'pass');
  A.who.pass = 'open sesame'; A.start(); await live(A); const seat = { member: A.who.member, secret: A.who.secret }; A.stop(); const again = person(h, b, 'edit', { who: seat }); await live(again); again.stop(); // no second question for three days
  const l = await h.api(`boards/${b.id}/links`); assert.equal(l.pass, true); assert.ok(!JSON.stringify(await h.api('state')).includes('sesame')); const H = person(h, b, 'host'); await live(H); H.stop();
  await h.api(`boards/${b.id}/links`, { pass: '' }); await h.api(`boards/${b.id}/links`, { shut: ['edit'] }); const e = person(h, b, 'edit'), v = person(h, b, 'view'); await live(v); await until(() => e.state === 'out', 'shut'); assert.equal(e.why, 'link'); v.stop(); await h.stop();
  let tries = 0; await h.start(); await h.api(`boards/${b.id}/links`, { pass: 'x' }); for (let i = 0; i < 14; i++) { const r = new Raw(h), w = await r.in(b, 'view', { pass: 'guess' + i }); if (w.why === 'busy') tries++; } assert.ok(tries >= 2, 'guessing is slowed'); await h.stop();
});

test('boards: copy with pictures, star, small picture, older states with a name or as a board of their own', async () => {
  const { h, b } = await start(), A = person(h, b), pic = png(); await live(A); const { src } = await A.putPicture(pic); A.edit([['+', { id: newId(), t: 'img', x: 0, y: 0, w: 4, h: 4, src }], ['+', note(0, 0, { tx: 'v1' })]]); await until(() => !A.unsaved, 'saved');
  const { at } = await h.api(`boards/${b.id}/versions`, { keep: 'Before lunch' }); assert.ok(at); const n = [...A.view.values()].find((o) => o.t === 'note'); A.edit([['=', n.id, { tx: 'v2' }]]); await until(() => !A.unsaved, 'saved'); let { versions } = await h.api(`boards/${b.id}/versions`); assert.equal(versions.find((v) => v.at === at).name, 'Before lunch');
  const o = await h.api(`boards/${b.id}/versions`, { at, as: 'new' }), c = await h.api(`boards/${b.id}/copy`, {}); for (const [id, tx] of [[o.id, 'v1'], [c.id, 'v2']]) { const { links } = await h.api(`boards/${id}/links`), s = person(h, { id, links }, 'view'); await live(s); assert.equal([...s.view.values()].find((x) => x.t === 'note').tx, tx); assert.equal((await s.getPicture(src)).size, pic.length); s.stop(); } assert.equal(A.view.get(n.id).tx, 'v2');
  await h.api(`boards/${b.id}/star`, { on: true }); const put = (d) => fetch(`${h.http}/api/host/boards/${b.id}/thumb`, { method: 'POST', headers: { 'x-key': 'test-key-that-is-long-enough-000000' }, body: d }); assert.equal((await put(pic)).status, 200); assert.equal((await put(Buffer.from('<svg onload=alert(1)>'.repeat(5)))).status, 400); assert.equal((await h.api(`boards/${b.id}/thumb`, undefined, { raw: true })).headers.get('content-type'), 'image/png');
  const { boards } = await h.api('state'), me = boards.find((x) => x.id === b.id); assert.equal(me.star, 1); assert.ok(me.thumb); assert.equal(boards.length, 3); A.stop(); await h.stop();
});

test('showing frames, following, hands, flying reactions, words at the mouse', async () => {
  const { h, b } = await start(), A = person(h, b, 'edit', { name: 'A' }), B = person(h, b, 'edit', { name: 'B' }), V = person(h, b, 'view', { name: 'V' }), H = person(h, b, 'host'); await live(A, B, V, H); const f = { id: newId(), t: 'frame', x: 0, y: 0, w: 100, h: 100 }, g = { ...f, id: newId() }; A.edit([['+', f], ['+', g]]);
  A.send({ t: 'show', do: 'start', id: f.id }); await until(() => V.side.show?.id === f.id, 'the show'); B.send({ t: 'show', do: 'go', id: g.id }); await until(() => B.sorries.length, 'not yours'); A.send({ t: 'show', do: 'give', to: B.me.id }); await until(() => V.side.show.by === B.me.id, 'handed on'); B.send({ t: 'show', do: 'go', id: g.id }); await until(() => V.side.show.id === g.id, 'next'); A.send({ t: 'show', do: 'give', to: V.me.id }); await until(() => A.sorries.length, 'no longer yours'); B.send({ t: 'show', do: 'stop' }); await until(() => !V.side.show, 'over');
  const soon = (s, n) => Promise.race([new Promise((r) => s.on(n, r)), sleep(5000).then(() => { throw new Error('no ' + n); })]); const fly = soon(A, 'fly'); V.send({ t: 'fly', e: '🎉' }); assert.equal((await fly).e, '🎉'); V.send({ t: 'hand', on: 1 }); await until(() => A.members.get(V.me.id).hand, 'a hand'); A.send({ t: 'lower', id: V.me.id }); await until(() => !B.members.get(V.me.id).hand, 'lowered');
  const ask = soon(H, 'ask'); V.send({ t: 'ask' }); assert.equal((await ask).m, V.me.id); A.at({ x: 1, y: 2, c: 'hi there', f: B.me.peer }); await until(() => B.peers.get(A.me.peer)?.c === 'hi there', 'words at the mouse'); assert.equal(B.peers.get(A.me.peer).f, B.me.peer); V.at({ x: 1, y: 2, c: 'let me' }); await until(() => B.peers.has(V.me.peer), 'the viewer'); assert.equal(B.peers.get(V.me.peer).c, undefined);
  let other = 0; B.on('come', () => other++); const come = soon(V, 'come'); A.send({ t: 'come', v: [0, 0, 100, 100], to: V.me.id }); await come; await sleep(80); assert.equal(other, 0); for (const s of [A, B, V, H]) s.stop(); await h.stop();
});

test('everything at once: all kinds of things, private notes on and off, breaks, a crash: the same board for all', async () => {
  const h = await new HostProgram().start(), b = await h.board(), d = dice(20261226), all = Array.from({ length: 6 }, (_, i) => person(h, b, i ? 'edit' : 'host', { name: 'P' + i })); await live(...all); const T = table(4, 4); all[0].edit([['+', T]]);
  const make = [() => note(d.int(900), d.int(900), { tx: 'w' + d.int(99), c: d.of(NOTE_COLORS), sa: 1 }), () => ({ id: newId(), t: 'shape', x: d.int(900), y: 0, k: d.of(SHAPES), rot: d.int(360) }), () => ({ id: newId(), t: 'card', x: 0, y: 0, tx: 'card', d1: '2026-12-26', ds: 'more' }), () => ({ id: newId(), t: 'node', x: 0, y: 0, tx: 'idea' }), () => ({ id: newId(), t: 'emo', x: 0, y: 0, tx: '🙂' }), () => ({ id: newId(), t: 'kan', x: 0, y: 0, cl: [{ i: newId(4), tx: 'To do', c: 'gray' }] }), () => cell(T, d.int(4), d.int(4), { tx: 'c' + d.int(99), b: d.int(2) }), () => ({ id: newId(), t: 'say', tx: 'hello' })];
  for (let i = 0; i < 700; i++) {
    const s = d.of(all), l = [...s.view.values()], o = l.length ? d.of(l) : null, k = d.int(20);
    if (k < 9) s.edit([['+', d.of(make)()]]); else if (k < 14 && o && TYPES[o.t].fields.x) s.edit([['=', o.id, { x: d.int(900) }]]); else if (k < 16 && o && o.t === 'note') s.edit([['=', o.id, { tx: 'new' + i }]]); else if (k === 16 && o && o.t !== 'tab') s.edit([['-', o.id]]); else if (k === 17) (d.int(2) ? s.undo() : s.redo()); else if (k === 18 && d.int(4) === 0) s.ws?.close();
    if (i === 200) all[0].send({ t: 'priv', do: 'start' }); if (i === 450) all[0].send({ t: 'priv', do: 'end' }); if (i === 330) { await h.kill(); await h.start(); } if (i % 8 === 0) await sleep(12);
  }
  const over = setInterval(() => { const P = all[0].side.priv; if (P && !P.end) all[0].send({ t: 'priv', do: 'end' }); }, 200); // the first call may have met a broken connection
  await until(() => all.every((s) => s.state === 'live' && !s.unsaved && s.rev === all[0].rev && !s.side.priv), () => 'all quiet: ' + all.map((s) => `${s.state} ${s.rev} ${s.unsaved} ${!!s.side.priv}`).join(' | '), 40_000); clearInterval(over); const p = fingerprint(all[0].view); for (const s of all) assert.equal(fingerprint(s.view), p); const stuck = [...all[0].view.values()].filter((o) => o.pv); if (stuck.length) { const dir = path.join(h.data, 'boards', b.id), log = fs.readdirSync(dir).filter((f) => f.startsWith('log-')).flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').map((l) => f + ' ' + l)); for (const o of stuck.slice(0, 2)) console.log('STUCK ' + JSON.stringify(o) + '\n' + log.filter((l) => l.includes(o.id) || l.includes('priv')).map((l) => l.slice(0, 700)).join('\n')); }
  assert.deepEqual(stuck, [], 'something stayed hidden');
  for (const s of all) s.stop(); await h.kill(); await h.start(); const s = person(h, b, 'view'); await live(s); assert.equal(fingerprint(s.view), p); s.stop(); await h.stop();
});

test("presenter's notes: only for those who may edit, and at once for somebody who is allowed to later", async () => {
  const { h, b } = await start(), WORDS = 'tell the walrus story', A = person(h, b, 'edit', { name: 'A' }), C = person(h, b, 'comment', { name: 'C' }), V = person(h, b, 'view', { name: 'V' }), H = person(h, b, 'host'); await live(A, C, V, H);
  const ears = [new Raw(h), new Raw(h)]; await ears[0].in(b, 'comment'); await ears[1].in(b, 'view');
  const f = cleanObject({ id: newId(), t: 'frame', x: 0, y: 0, nt: WORDS }); A.edit([['+', f]]); await until(() => V.view.has(f.id) && C.view.has(f.id) && H.view.get(f.id)?.nt === WORDS, 'the frame');
  A.edit([['=', f.id, { nt: WORDS + ' twice' }]]); A.edit([['=', f.id, { nt: WORDS + ' again', x: 40 }]]); await until(() => V.view.get(f.id).x === 40 && C.view.get(f.id).x === 40 && V.rev === A.rev, 'the move'); assert.equal(H.view.get(f.id).nt, WORDS + ' again');
  const late = person(h, b, 'view', { name: 'late' }); await live(late); for (const s of [C, V, late]) assert.equal(s.view.get(f.id).nt, undefined);
  const r = cleanObject({ id: newId(), t: 'cmt', x: 5, y: 5, tx: 'hello' }); if (r) C.edit([['+', r]]);
  H.send({ t: 'role', id: C.me.id, role: 'edit' }); await until(() => C.state === 'live' && C.view.get(f.id).nt === WORDS + ' again', 'the notes for the new editor'); await until(() => !C.unsaved, 'nothing of C lost'); if (r) assert.ok(H.view.has(r.id));
  C.edit([['=', f.id, { nt: 'C was here' }]]); await until(() => A.view.get(f.id).nt === 'C was here', 'the way back'); assert.equal(fingerprint(C.view), fingerprint(A.view));
  assert.ok(!JSON.stringify([V.base.get(f.id), late.base.get(f.id), ears.map((e) => e.got)]).includes('walrus'));
  A.edit([['=', f.id, { nt: '' }]]); const quick = person(h, b, 'view', { name: 'quick' }); await live(quick); assert.ok(!JSON.stringify([...quick.base.values()]).includes('here'), 'a copy made a moment ago'); quick.stop();
  A.edit([['-', f.id]]); await until(() => !V.view.has(f.id), 'gone'); const g = (await A.lately('gone')).l?.[0] || (await A.lately('gone'))[0]; let there = null; A.on('revived', (ids) => { there = ids.every((i) => A.view.has(i)); }); A.send({ t: 'revive', id: g.i }); await until(() => there !== null, 'back'); assert.equal(there, true, 'the news came before the things'); await until(() => V.view.has(f.id), 'back for V'); assert.equal(V.view.get(f.id).nt, undefined);
  for (const s of [A, C, V, H, late]) s.stop(); await h.stop();
});

test('new words with the same looks keep them, for everybody and after undo; in tables too', async () => {
  const { h, b } = await start(), A = person(h, b, 'edit', { name: 'A' }), B = person(h, b, 'edit', { name: 'B' }); await live(A, B); const n = note(0, 0, { tx: 'bold here', rt: [[0, 4, 1]] }), T = table(1, 1), x = cell(T, 0, 0, { tx: 'bold cell', rt: [[0, 4, 1]] });
  A.edit([['+', n], ['+', T], ['+', x]]); await until(() => B.view.has(x.id), 'the things');
  A.edit([['=', n.id, { tx: 'bold there', rt: [[0, 4, 1]] }], ['+', { ...x, tx: 'bold row', rt: [[0, 4, 1]] }]]); await until(() => !A.unsaved && B.rev === A.rev && B.view.get(n.id).tx === 'bold there', 'the new words');
  for (const s of [A, B]) { assert.deepEqual(s.view.get(n.id).rt, [[0, 4, 1]]); assert.deepEqual(s.view.get(x.id).rt, [[0, 4, 1]]); assert.equal(s.view.get(x.id).tx, 'bold row'); }
  A.undo(); await until(() => !A.unsaved && B.view.get(n.id).tx === 'bold here', 'undone'); for (const s of [A, B]) { assert.deepEqual(s.view.get(n.id).rt, [[0, 4, 1]]); assert.deepEqual(s.view.get(x.id).rt, [[0, 4, 1]]); assert.equal(s.view.get(x.id).tx, 'bold cell'); }
  A.edit([['+', { ...cell(T, 0, 0), tx: 'plain' }]]); await until(() => !A.unsaved && B.view.get(x.id).tx === 'plain', 'plain words'); for (const s of [A, B]) assert.equal((s.view.get(x.id).rt || []).length, 0); assert.equal(fingerprint(A.view), fingerprint(B.view)); A.stop(); B.stop(); await h.stop();
});

test('a kanban column keeps its limit and that it is folded; nonsense in them is refused; a cell can be struck through', async () => {
  const { h, b } = await start(), A = person(h, b, 'edit', { name: 'A' }); await live(A); const col = (o) => ({ i: 'aaaa', tx: 'Doing /9', c: 'blue', ...o }), K = { id: newId(), t: 'kan', x: 0, y: 0, tx: 'K', cl: [col({ mx: 3, fd: 1 }), col({ i: 'bbbb', mx: 0, fd: 0, zz: 1 })] }, T = table(1, 1), x = cell(T, 0, 0, { tx: 'gone', xs: 1 });
  assert.ok(A.edit([['+', K], ['+', T], ['+', x]])); await until(() => !A.unsaved, 'saved'); const room = await h.room(b.id), seen = room.objs.get(K.id);
  assert.deepEqual(seen.cl, [col({ mx: 3, fd: 1 }), col({ i: 'bbbb' })]); assert.equal(room.objs.get(x.id).xs, 1);
  for (const bad of [{ mx: 'x' }, { mx: {} }, { fd: 'yes' }]) assert.equal(A.edit([['=', K.id, { cl: [col(bad)] }]]), false); assert.deepEqual(room.objs.get(K.id).cl, seen.cl); A.stop(); await h.stop();
});

test('the logo: every picture the two pages name is there, the tab and phones have theirs, Windows has the one of the entry for Overarch', async () => {
  const h = await new Host().start(), b = await h.board();
  for (const at of ['/', `/b/${b.id}`]) {
    const s = await (await fetch(h.http + at)).text(), l = [...new Set([...s.matchAll(/(?:href|src)="(\/p\/[^"]+\.(?:svg|png))"/g)].map((m) => m[1]))]; assert.ok(l.includes('/p/icon.svg') && l.includes('/p/logo/apple-touch-180.png') && l.includes('/p/logo/icon-192.png'), String(l));
    for (const f of l) { const r = await fetch(h.http + f); assert.equal(r.status, 200, f); assert.match(r.headers.get('content-type'), /^image\//, f); }
  }
  const entry = JSON.parse(fs.readFileSync(path.join(root, 'overarch-entry.json'), 'utf8')), brand = fs.readFileSync(path.join(root, 'app', 'brand.py'), 'utf8'), n = /app-(\d+)\.ico/.exec(brand)[1]; assert.equal(entry.icon, `icon/app-${n}.ico`); assert.ok(brand.includes(`.Desktop.${n}"`)); assert.ok(fs.existsSync(path.join(root, entry.icon)));
  await h.stop();
});
