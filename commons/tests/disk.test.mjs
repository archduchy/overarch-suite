import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Drawer, Host, HostProgram, folder, live, note, person, root, same, sleep, until } from './help.mjs';
import { Store } from '../host/store.mjs';
import { fingerprint } from '../app/page/shared/schema.js';

const files = (h, b) => path.join(h.data, 'boards', b.id), find = (d, re) => fs.readdirSync(d).filter((f) => re.test(f)).map((f) => path.join(d, f));
async function worked(n = 30) { const h = await new Host().start(), b = await h.board(), s = person(h, b, 'host'); await live(s); for (let i = 0; i < n; i++) { s.edit([['+', note(i, 0, { tx: 'n' + i })]]); await sleep(i % 5 ? 0 : 45); } const p = await same(await h.room(b.id), s); return { h, b, s, p }; }
const reopen = async (data, b) => { const h = await new Host({ data }).start(), s = person(h, b, 'view'); await live(s); const p = fingerprint(s.view); s.stop(); return { h, p, n: s.view.size }; };

test('a cut-off last line, and rubbish after it, cost nothing that was saved before', async () => {
  const { h, b, s, p } = await worked(); s.stop(); const copy = folder(); fs.cpSync(h.data, copy, { recursive: true }); await h.stop(); // the state of a crash: no closing copy
  const [log] = find(path.join(copy, 'boards', b.id), /^log-/); fs.appendFileSync(log, '1234abcd {"r":31,"m":"x","op'); const r = await reopen(copy, b); assert.equal(r.p, p); const t = person(r.h, b, 'host'); await live(t); t.edit([['+', note(99, 99)]]); await same(await r.h.room(b.id), t); t.stop(); await sleep(50); const again = folder(); fs.cpSync(copy, again, { recursive: true }); await r.h.stop(); const q = await reopen(again, b); assert.equal(q.n, 31); await q.h.stop();
});
test('a damaged board file: the copy before it and the edits after it give the same board', async () => {
  const { h, b, s } = await worked(); const room = await h.room(b.id); await room.copy(); s.edit([['+', note(500, 0)]]); await same(room, s); await room.copy(); s.edit([['+', note(600, 0)]]); const p = await same(room, s); s.stop(); const copy = folder(); fs.cpSync(h.data, copy, { recursive: true }); await h.stop();
  const f = path.join(copy, 'boards', b.id, 'board.json'), text = fs.readFileSync(f); text[text.length >> 1] ^= 1; fs.writeFileSync(f, text); const r = await reopen(copy, b); assert.equal(r.p, p); assert.equal(find(path.join(copy, 'boards', b.id), /^damaged-/).length, 1); await r.h.stop();
  for (const n of ['board.json', 'board.prev.json']) fs.writeFileSync(path.join(copy, 'boards', b.id, n), 'xx'); const last = await reopen(copy, b); assert.ok(last.n >= 30, String(last.n)); await last.h.stop(); // both gone: the newest older state
});
test('the disk fails for a while: people are told, nothing is lost, saving goes on by itself', async () => {
  const { h, b, s } = await worked(5); const room = await h.room(b.id), log = room.store.log; let broken = true; const real = log.write.bind(log); log.write = (...a) => (broken ? Promise.reject(Object.assign(new Error('no room'), { code: 'ENOSPC' })) : real(...a));
  s.edit([['+', note(1, 1, { id: 'during-trouble' })]]); await until(() => s.trouble === 'full', 'the warning'); assert.equal(s.unsaved, 1); broken = false; await until(() => s.trouble === '' && !s.unsaved, 'saved again'); const p = await same(room, s); s.stop(); await h.stop(); const r = await reopen(h.data, b); assert.equal(r.p, p); await r.h.stop();
});
test('older states: going back, and going back from going back', async () => {
  const { h, b, s, p } = await worked(6); const room = await h.room(b.id); await room.copy(true); const t = person(h, b); await live(t); s.edit([...s.view.keys()].map((id) => ['-', id])); await same(room, s, t); assert.equal(t.view.size, 0);
  const { versions } = await h.api(`boards/${b.id}/versions`), v = versions[0]; await h.api(`boards/${b.id}/versions`, { at: v.at }); await until(() => t.view.size === 6); assert.equal(await same(room, s, t), p); t.edit([['+', note(9, 9)]]); await same(room, s, t);
  assert.ok((await h.api(`boards/${b.id}/versions`)).versions.length >= versions.length + 2); assert.equal((await h.api(`boards/${b.id}/versions`, { at: 5 })).why, 'version'); s.stop(); t.stop(); await h.stop();
});
test('taking a board out as one file and putting it in again, the bin, names and links', async () => {
  const { h, b, s } = await worked(8); const text = await (await h.api(`boards/${b.id}/file`, undefined, { raw: true })).text(); const { id } = await h.api('put-in', text), l = (await h.api(`boards/${id}/links`)).links, t = person(h, { id, links: l }, 'edit'); await live(t); assert.equal(t.view.size, 8); assert.equal(t.name, 'A board');
  await h.api(`boards/${b.id}/name`, { name: '  Better   name ' }); await until(() => s.name === 'Better name'); assert.equal((await h.api('put-in', '{"board":1,"objs":5}')).why, 'bad'); assert.equal((await h.api('state', undefined, { key: 'x' })).why, 'key');
  await h.api(`boards/${b.id}/remove`, {}); await until(() => s.state === 'out'); let st = await h.api('state'); assert.equal(st.boards.length, 1); assert.equal(st.bin[0].name, 'Better name'); await h.api('bin', { file: st.bin[0].file }); st = await h.api('state'); assert.equal(st.boards.length, 2); assert.equal((await h.api('bin', { file: '../../x~5' })).ok, false); t.stop(); await h.stop(); assert.deepEqual(h.logs, []);
});
test('one folder, one host; a killed host leaves no lock behind; ending saves everything', async () => {
  const h = await new HostProgram().start(), second = new HostProgram({ data: h.data }); await assert.rejects(second.start(), /running/); const b = await h.board(), s = person(h, b, 'host'); await live(s); s.edit([['+', note()]]); await until(() => !s.unsaved); await h.kill(); await h.start(); await live(s); await h.stop(); assert.ok(!fs.existsSync(path.join(h.data, 'host.lock'))); await h.start(); await live(s); assert.equal(s.view.size, 1); s.stop(); await h.stop();
});
test('the store keeps the number of files small over many copies', async () => {
  const d = folder(), st = new Store(d, { versionEvery: 0, keepVersions: 5 }); await st.load(); for (let r = 1; r <= 40; r++) { st.add({ r, ops: [] }); await st.compact(() => ({ rev: r, objs: [] })); } assert.ok((await st.versions()).length <= 6); assert.ok(find(d, /^log-/).length <= 3, String(find(d, /^log-/))); await st.close();
});
test('the way in from the internet: only on the button, with a stand-in program', async () => {
  const fake = path.join(folder(), 'fake.mjs'); fs.writeFileSync(fake, "console.error('INF |  https://some-words-here.trycloudflare.com  |', process.argv.slice(2).join(' ')); setInterval(()=>{},1000);"); process.env.COMMONS_CLOUDFLARED = fake;
  const h = await new Host().start(); let st = await h.api('reach'); assert.equal(st.tunnel.state, 'off'); await h.api('reach', { internet: true }); await until(async () => (st = await h.api('reach')).tunnel.state === 'on', 'the address'); assert.ok(st.at.some((a) => a.url === 'https://some-words-here.trycloudflare.com')); const child = h.server.tunnel.child; await h.api('reach', { internet: false }); await until(() => child.killed || child.exitCode !== null); assert.equal((await h.api('reach')).tunnel.state, 'off');
  assert.equal((await h.api('reach', { address: 'my.example.org/' })).address, 'https://my.example.org'); await h.stop();
});

test('a new board is in the list when everything is on it, not before', async () => {
  const h = await new Host().start(), B = h.server.boards, listed = async () => (await h.api('state')).boards.map((x) => `${x.name} ${x.objects}`); let go, there; const wait = new Promise((r) => { go = r; }), open = new Promise((r) => { there = r; });
  const made = B.make('Slow', async (r) => { there(); await wait; await r.replace([{ ...note(0, 0), by: 'host' }]); }); await open; assert.deepEqual(await listed(), []); go(); await made; assert.deepEqual(await listed(), ['Slow 1']);
  await assert.rejects(B.make('Broken off', async () => { throw new Error('no room'); }), /no room/); assert.equal((await listed()).length, 2, 'one that broke off can be seen and deleted'); await h.stop();
});
