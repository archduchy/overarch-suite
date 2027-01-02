// What the host lets people do on a board, and co-hosts: above all what they must not be able to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ask, Host, HostProgram, KEY, live, note, person, Raw, sleep, until } from './help.mjs';
import { MAY, allMay, cleanMay, fingerprint, newId } from '../app/page/shared/schema.js';
import { Sync } from '../app/page/js/sync.js';

const door = (h) => h.R.door, open = async (h, b) => { h.R = await h.room(b.id); }; // h.R: the open board on the host

test('rights: the host sets them, everybody hears it, a restart keeps them, nonsense changes nothing', async () => {
  assert.deepEqual(allMay(), { save: 'all', lead: 'edit', lock: 1, back: 1, react: 1, priv: 0, name: 1 }); assert.equal(cleanMay({}), null); assert.equal(cleanMay({ lock: 2 }), null); assert.equal(cleanMay({ constructor: 1 }), null); assert.equal(cleanMay([]), null);
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b), W = person(h, b, 'view'), raw = new Raw(h), hr = new Raw(h); await live(H, A, W); await open(h, b); await raw.in(b); await hr.in(b, '', { key: KEY });
  assert.deepEqual(raw.me.may, allMay()); assert.ok(A.may('lead') && A.may('lock') && A.may('back') && A.may('save') && W.may('save') && !W.may('lead') && !A.may('priv') && H.may('priv'));
  for (const set of [{ lock: 0 }, { lead: 'edit' }]) assert.equal(await ask(raw, { t: 'may', set }), 'view'); assert.equal(await ask(hr, { t: 'may', set: { lock: 0, nonsense: 1 } }), 'bad'); assert.equal(await ask(hr, { t: 'may', set: { lead: 'all' } }), 'bad'); assert.equal(await ask(hr, { t: 'may', set: null }), 'bad'); assert.equal(await ask(hr, { t: 'may', set: { __proto__: null, lock: 'no' } }), 'bad');
  assert.equal(door(h).may, undefined, 'refused ones changed nothing');
  let told = 0; A.on('may', () => told++); H.setMay({ save: 'host', name: 0 }); await until(() => told && W.rights.save === 'host', 'news'); assert.ok(!A.may('save') && !W.may('save') && H.may('save')); H.setMay({ save: 'edit' }); await until(() => A.may('save'), 'editors again'); assert.ok(!W.may('save') && A.rights.name === 0);
  for (const x of [H, A, W]) x.stop(); await h.stop(); await h.start(); const C = person(h, b); await live(C); assert.equal(C.rights.save, 'edit'); assert.equal(C.rights.name, 0); assert.equal(C.rights.lock, 1); C.stop(); await h.stop();
});

test('rights: timer, voting, private notes and "bring everyone" only for the host and co-hosts', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), raw = new Raw(h), B = person(h, b); await live(H, B); await open(h, b); await raw.in(b); const n = note(); B.edit([['+', n]]); await until(() => H.view.has(n.id), 'note');
  H.setMay({ lead: 'host' }); await until(() => raw.last('may'), 'news'); const side = () => JSON.stringify(h.R.side), was = side();
  for (const m of [{ t: 'timer', do: 'start', ms: 60_000 }, { t: 'vote', do: 'start', name: 'x' }, { t: 'priv', do: 'start' }, { t: 'come', v: [0, 0, 9, 9] }]) assert.equal(await ask(raw, m), 'may', m.t);
  assert.equal(side(), was); assert.equal(H.may('lead'), true); assert.equal(B.may('lead'), false);
  H.send({ t: 'vote', do: 'start', name: 'By the host' }); H.send({ t: 'timer', do: 'start', ms: 60_000 }); await until(() => B.side.vote?.open && B.side.timer, 'vote'); B.send({ t: 'vote', do: 'cast', id: n.id, d: 1 }); B.send({ t: 'vote', do: 'done' }); await until(() => H.side.vote.cast === 1 && H.side.vote.done.length === 1, 'voting itself stays open to all');
  for (const m of [{ t: 'vote', do: 'end' }, { t: 'vote', do: 'more', ms: 60_000 }, { t: 'timer', do: 'stop' }, { t: 'timer', do: 'pause' }]) assert.equal(await ask(raw, m), 'may', m.t + m.do); H.send({ t: 'vote', do: 'end' }); await until(() => H.past.length, 'over'); for (const d of ['clear', 'forget', 'rename']) assert.equal(await ask(raw, { t: 'vote', do: d, id: H.past[0].id }), 'may', d);
  H.setMay({ lead: 'edit' }); await until(() => B.may('lead'), 'back'); assert.equal(await ask(raw, { t: 'timer', do: 'stop' }), ''); assert.equal(h.R.side.timer, null);
  for (const x of [H, B]) x.stop(); await h.stop();
});

test('rights: who ends private notes, who locks, who brings things back, reactions', async () => {
  const h = await new Host().start(), b = await h.board(), H = person(h, b, 'host'), A = person(h, b), raw = new Raw(h); await live(H, A); await open(h, b); await raw.in(b);
  A.send({ t: 'priv', do: 'start' }); await until(() => H.side.priv, 'priv'); assert.equal(await ask(raw, { t: 'priv', do: 'end' }), 'author'); H.setMay({ priv: 1 }); await until(() => raw.last('may'), 'news'); assert.equal(await ask(raw, { t: 'priv', do: 'end' }), ''); await until(() => !H.side.priv, 'over', 12_000);
  const n = note(), k = note(300, 0, { lk: 1 }), off = note(600, 0, { tx: 'away' }); A.edit([['+', n], ['+', k], ['+', off]]); await until(() => H.view.has(off.id), 'notes');
  H.setMay({ lock: 0, back: 0, react: 0 }); await until(() => raw.got.filter((m) => m.t === 'may').length === 2, 'news'); const print = () => fingerprint(h.R.objs), was = print();
  assert.equal((await raw.tx([['=', n.id, { lk: 1 }]])).why, 'may'); assert.equal((await raw.tx([['=', k.id, { lk: 0 }]])).why, 'may'); assert.equal((await raw.tx([['=', n.id, { x: 5 }], ['=', k.id, { lk: 0 }]])).why, 'may'); assert.equal((await raw.tx([['+', { id: newId(), t: 'rea', o: n.id, e: '👍' }]])).why, 'may'); assert.equal(await ask(raw, { t: 'fly', e: '👍' }), 'may'); assert.equal(print(), was, 'refused as a whole');
  const p = note(0, 300, { lk: 1 }); await raw.tx([['+', p]]); assert.equal(h.R.objs.get(p.id).lk, 0, 'a pasted thing arrives unlocked'); assert.ok(!(await raw.tx([['=', n.id, { lk: 0, x: 7 }]])).why, 'saying what is so anyway is no change');
  A.edit([['-', off.id]]); await until(() => !H.view.has(off.id), 'gone'); const list = await H.lately('gone'); assert.equal(await ask(raw, { t: 'revive', id: list[0].i }), 'may'); await assert.rejects(A.lately('gone'), /403/); assert.ok(!h.R.objs.has(off.id)); A.undo(); await until(() => H.view.has(off.id), 'the own undo still works');
  H.edit([['=', n.id, { lk: 1 }]]); H.edit([['-', off.id]]); await until(() => A.view.get(n.id).lk === 1 && !A.view.has(off.id), 'host'); H.send({ t: 'revive', id: (await H.lately('gone')).find((g) => g.l[0].tx === 'away').i }); await until(() => A.view.has(off.id), 'host brings back');
  H.setMay({ lock: 1, back: 1, react: 1 }); await until(() => A.may('lock'), 'back on'); assert.ok(!(await raw.tx([['=', k.id, { lk: 0 }]])).why); assert.equal(await ask(raw, { t: 'fly', e: '👍' }), '');
  for (const x of [H, A]) x.stop(); await h.stop();
});

test('rights: before joining, only who holds a link hears whether a name is asked for', async () => {
  const h = await new Host().start(), b = await h.board('Very secret name'), at = { http: h.http, board: b.id }; assert.deepEqual(await Sync.door({ ...at, token: b.links.view }), { name: 1, pass: 0 }); assert.equal(await Sync.door({ ...at, token: 'x'.repeat(32) }), null); assert.equal(await Sync.door({ ...at, board: '__proto__', token: b.links.view }), null); assert.equal(await Sync.door({ ...at }), null);
  const H = person(h, b, 'host'); await live(H); H.setMay({ name: 0 }); await until(() => H.rights.name === 0, 'set'); await h.api(`boards/${b.id}/links`, { pass: 'geheim' }); await h.api(`boards/${b.id}/links`, { shut: ['view'] }); assert.deepEqual(await Sync.door({ ...at, token: b.links.edit }), { name: 0, pass: 1 }); assert.equal(await Sync.door({ ...at, token: b.links.view }), null, 'a link that is off');
  const post = (body) => fetch(`${h.http}/api/b/${b.id}/door`, { method: 'POST', body }); assert.equal((await post('{')).status, 400); assert.equal((await post('x'.repeat(5000))).status, 400); let slow = 0; for (let i = 0; i < 90; i++) if ((await post('{}')).status === 429) slow++; assert.ok(slow > 5); H.stop(); await h.stop();
});

// A board with the host, a co-host, another co-host and a guest, all of them saying what they like
async function table(h, b) {
  const H = person(h, b, 'host'), co = new Raw(h), co2 = new Raw(h), g = new Raw(h); await live(H); if (h.server) await open(h, b); await co.in(b, 'edit', { name: 'Cora' }); await co2.in(b, 'edit', { name: 'Cody' }); await g.in(b, 'edit', { name: 'Gus' });
  for (const x of [co, co2, g]) x.id = x.me.me.id; H.coHost(co.id, true); H.coHost(co2.id, true); await until(() => co.last('role')?.co && co2.last('role')?.co && H.members.get(co.id)?.co, 'co-hosts'); return { H, co, co2, g };
}
test('co-host: allows, changes, removes guests, sets the rights, ends timers and votings', async () => {
  const h = await new Host().start(), b = await h.board(), { H, co, g } = await table(h, b), v = new Raw(h); await v.in(b, 'view', { name: 'Vera' }); const id = v.me.me.id;
  v.send({ t: 'ask' }); await until(() => co.last('ask')?.m === id, 'the question reaches the co-host too'); assert.equal(g.last('ask'), undefined);
  assert.equal(await ask(co, { t: 'role', id, role: 'edit' }), ''); await until(() => v.last('role')?.role === 'edit', 'allowed'); assert.equal(await ask(co, { t: 'role', id, role: 'comment' }), ''); await until(() => v.last('role')?.role === 'comment', 'changed');
  assert.equal(await ask(co, { t: 'may', set: { lead: 'host', lock: 0 } }), ''); await until(() => H.rights.lead === 'host', 'rights'); assert.equal(await ask(g, { t: 'timer', do: 'start', ms: 60_000 }), 'may');
  H.send({ t: 'timer', do: 'start', ms: 60_000 }); H.send({ t: 'vote', do: 'start', name: 'x' }); await until(() => H.side.vote?.open, 'vote'); assert.equal(await ask(co, { t: 'timer', do: 'stop' }), ''); assert.equal(await ask(co, { t: 'vote', do: 'end' }), ''); await until(() => H.side.vote && !H.side.vote.open && !H.side.timer, 'ended by the co-host');
  const n = note(0, 0, { lk: 1 }); await co.tx([['+', n]]); assert.equal(h.R.objs.get(n.id).lk, 1, 'guests may not lock, a co-host may');
  assert.equal(await ask(co, { t: 'remove', id }), ''); await v.closed; assert.equal(v.code, 4002); assert.equal((await new Raw(h).in(b, 'view')).why, 'link', 'the old link went with it'); assert.equal(await ask(co, { t: 'remove', id }), 'who'); assert.equal(await ask(co, { t: 'back', id }), ''); assert.ok(!door(h).members[id].ban);
  assert.ok(door(h).members[co.id].co, 'removing a guest does not end the co-host'); H.stop(); await h.stop();
});

test('co-host: everything a co-host must not be able to do', async () => {
  const h = await new Host().start(), b = await h.board('This one'), other = await h.board('Other board'), { H, co, co2, g } = await table(h, b); const banned = new Raw(h); await banned.in(b, 'edit', { name: 'Bad' }); const bad = banned.me.me.id, idn = note(300, 0, { lk: 2 }), cm = { id: newId(), t: 'cmt', x: 0, y: 0, tx: 'by the host' };
  H.edit([['+', idn], ['+', cm]]); await until(() => co.got.some((m) => m.t === 'tx' && m.l.some((e) => e.ops.some((s) => s[1].id === cm.id))), 'things'); H.sendAway(bad); await banned.closed; await until(() => door(h).members[bad].ban === 1, 'banned by the host');
  const M = () => JSON.stringify([door(h).members, door(h).may, door(h).pass, door(h).links, door(h).shut, door(h).name], (k, v) => (k === 'seen' || k === 'did' ? undefined : v)), was = M();
  const never = [ // [what, message, refusal]
    ['make a co-host', { t: 'co', id: g.id, on: true }, 'view'], ['end another co-host', { t: 'co', id: co2.id, on: false }, 'view'], ['end or keep the own right', { t: 'co', id: co.id, on: true }, 'view'],
    ['change the host', { t: 'role', id: 'the-host', role: 'view' }, 'who'], ['remove the host', { t: 'remove', id: 'the-host' }, 'who'], ['change another co-host', { t: 'role', id: co2.id, role: 'view' }, 'view'], ['remove another co-host', { t: 'remove', id: co2.id }, 'view'], ['change oneself', { t: 'role', id: co.id, role: 'edit' }, 'view'], ['remove oneself', { t: 'remove', id: co.id }, 'view'],
    ['make somebody host', { t: 'role', id: g.id, role: 'host' }, 'bad'], ['make somebody nothing', { t: 'role', id: g.id }, 'bad'], ['let back whom the host sent away', { t: 'back', id: bad }, 'view'], ['touch what every object has', { t: 'remove', id: '__proto__' }, 'who'], ['the same with constructor', { t: 'role', id: 'constructor', role: 'edit' }, 'who'], ['somebody unknown', { t: 'remove', id: newId(10) }, 'who'],
    ['set a right that is none', { t: 'may', set: { pass: '' } }, 'bad'], ['change the links', { t: 'links' }, 'bad'], ['change the password', { t: 'pass', pass: 'x' }, 'bad'], ['delete the board', { t: 'delete' }, 'bad'], ['rename it', { t: 'board', name: 'Mine' }, 'bad'],
  ];
  for (const [what, m, why] of never) { assert.equal(await ask(co, m), why, what); assert.equal(M(), was, what + ': nothing changed'); }
  assert.equal({}.ban, undefined); assert.equal({}.role, undefined);
  // the host's own locks, other people's comments, the last tenth of the room
  assert.equal((await co.tx([['=', idn.id, { x: 1 }]])).why, 'locked'); assert.equal((await co.tx([['=', idn.id, { lk: 0 }]])).why, 'locked'); assert.equal((await co.tx([['-', cm.id]])).why, 'author'); assert.equal((await co.tx([['=', cm.id, { tx: 'other words' }]])).why, 'author'); assert.equal((await co.tx([['+', note(0, 0, { lk: 2 })]])).why, 'locked');
  // the host's addresses, with everything a co-host has in hand
  const s = co.me.session, own = [`boards/${b.id}/links`, `boards/${b.id}/versions`, `boards/${b.id}/file`, `boards/${b.id}/thumb`, `boards/${b.id}/remove`, `boards/${b.id}/name`, `boards/${b.id}/copy`, `boards/${b.id}/gone`, `boards/${b.id}/cover`, `boards/${b.id}/folder`, 'state', 'reach', 'boards', 'bin', 'bin/remove', 'put-in', 'search', 'folders', 'templates'];
  for (const p of own) for (const body of [undefined, '{}']) for (const key of [s, b.links.edit, co.me.me.secret, '']) { const r = await h.api(p, body, { raw: true, key }); assert.ok([403, 429].includes(r.status), p); }
  for (const what of ['all', 'gone', 'acts']) assert.equal((await fetch(`${h.http}/api/b/${other.id}/${what}`, { headers: { 'x-session': s } })).status, 403, 'another board'); assert.equal((await new Raw(h).in(other, '', { token: b.links.edit, member: co.id, secret: co.me.me.secret })).why, 'link');
  // nothing a co-host ever got holds a link, a password, somebody's secret or another board
  await h.api(`boards/${b.id}/links`, { pass: 'swordfish-7' }); await co.closed; const all = JSON.stringify([co.got, co2.got, g.got]), D = door(h); for (const x of [...Object.values(b.links), ...Object.values(D.links), ...Object.values(D.members).map((m) => m.h).filter(Boolean), D.pass.h, D.pass.s, D.pass.id, 'swordfish', other.id, 'Other board']) assert.ok(!all.includes(x), 'leaked');
  assert.equal(h.logs.length, 0, h.logs.join()); H.stop(); await h.stop();
});

test('co-host: taken back, removed, or after new links it is over at once, also after a restart', async () => {
  const h = await new HostProgram().start(), b = await h.board(), { H, co, co2, g } = await table(h, b);
  await until(() => (fs.readFileSync(path.join(h.data, 'boards', b.id, 'door.json'), 'utf8').match(/"co": 1/g) || []).length === 2, 'on the disk'); await h.kill(); await h.start(); H.stop(); const again = (x, o = {}) => { const r = new Raw(h); r.id = x.id; return r.in(b, 'edit', { member: x.id, secret: x.me.me.secret, ...o }).then(() => r); };
  const H2 = person(h, b, 'host'); await live(H2); let c = await again(co), c2 = await again(co2); assert.equal(c.me.me.co, 1, 'still co-host after a crash');
  const tries = [{ t: 'may', set: { lock: 0 } }, { t: 'role', id: g.id, role: 'view' }, { t: 'remove', id: g.id }, { t: 'back', id: g.id }, { t: 'co', id: co.id, on: true }];
  const over = async (r, what) => { for (const m of tries) assert.equal(await ask(r, m), 'view', `${what}: ${m.t}`); };
  // the taking back and the next message are only a moment apart
  H2.coHost(co.id, false); await until(() => c.last('role') && !c.last('role').co, 'taken back'); await over(c, 'taken back'); assert.equal(c.last('role').role, 'edit');
  H2.coHost(co.id, true); await until(() => c.last('role').co, 'again'); H2.setRole(co.id, 'comment'); await until(() => c.last('role').role === 'comment', 'down'); await over(c, 'only comments'); H2.coHost(co.id, true); await until(() => H2.sorries.some((s) => s.do === 'co'), 'a commenter can not be co-host'); H2.setRole(co.id, 'edit'); await until(() => c.last('role').role === 'edit', 'up'); assert.equal(c.last('role').co, 0); await over(c, 'editor again');
  H2.coHost(co.id, true); await until(() => c.last('role').co, 'again'); await h.api(`boards/${b.id}/links`, {}); await until(() => c.last('role').co === 0 && c2.last('role')?.co === 0, 'new links end all co-hosts'); await over(c, 'new links'); await over(c2, 'new links');
  H2.coHost(co.id, true); H2.coHost(co2.id, true); await until(() => c.last('role').co && c2.last('role')?.co, 'again'); H2.sendAway(co2.id); await c2.closed; assert.equal((await new Raw(h).in(b, 'edit', { member: co2.id, secret: co2.me.me.secret })).why, 'removed'); assert.equal(await ask(c, { t: 'back', id: co2.id }), 'view', 'a co-host does not bring the other one back'); H2.letBack(co2.id); await until(() => !H2.members.get(co2.id)?.ban, 'back'); c2 = await again(co2); assert.equal(c2.me.me.co, 0); await over(c2, 'removed and back');
  await h.api(`boards/${b.id}/links`, { all: true }); await c.closed; assert.equal((await new Raw(h).in(b, 'edit', { member: co.id, secret: co.me.me.secret })).why, 'link'); const { links } = await h.api(`boards/${b.id}/links`), n = new Raw(h); await n.in({ id: b.id, links }); await over(n, 'a new person'); await over(await (async () => { const r = new Raw(h); await r.in({ id: b.id, links }, 'edit', { member: 'the-host', secret: 'x' }); return r; })(), 'says to be the host');
  H2.stop(); await h.stop(); const d = JSON.parse(fs.readFileSync(path.join(h.data, 'boards', b.id, 'door.json'), 'utf8')); assert.ok(!Object.values(d.members).some((m) => m.co));
});

test('co-host: changing people too fast is slowed down', async () => {
  const h = await new Host().start(), b = await h.board(), { H, co, g } = await table(h, b); for (let i = 0; i < 80; i++) co.send({ t: 'role', id: g.id, role: i % 2 ? 'view' : 'edit' }); await until(() => co.got.some((m) => m.t === 'sorry' && m.why === 'busy'), 'slowed down'); await sleep(50); assert.equal(co.code, undefined); H.stop(); await h.stop();
});
