// Files that are there and can't be read, or can't be written for a while: nothing is written over, nothing is called saved that isn't
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Host, HostProgram, Raw, folder, live, note, person, same, sleep, until } from './help.mjs';
import { told } from '../host/disk.mjs';

const listen = () => { const l = []; told.log = (s) => l.push(s); return l; }, at = (h, b, ...p) => path.join(h.data, 'boards', b.id, ...p), PEAR = 'pearnote1';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function worked(o) { const h = await new Host(o).start(), b = await h.board(), s = person(h, b, 'host'); await live(s); s.edit([['+', note(1, 1, { id: PEAR, tx: 'pear' })]]); await same(await h.room(b.id), s); s.stop(); await h.stop(); return { h, b }; }
const blocked = (f) => { fs.rmSync(f, { force: true, recursive: true }); fs.mkdirSync(path.join(f, 'x'), { recursive: true }); }; // a folder in its place: it can neither be read nor written
const away = (f) => { const c = path.join(folder(), 'kept'); fs.copyFileSync(f, c); blocked(f); return () => { fs.rmSync(f, { recursive: true }); fs.copyFileSync(c, f); }; }; // -> puts it back as it was
const damaged = (h, b) => fs.readdirSync(at(h, b)).filter((f) => f.startsWith('damaged-'));

test('only the copy before the newest cannot be read: the board opens and it is written down', async () => {
  const l = listen(), { h, b } = await worked(); blocked(at(h, b, 'board.prev.json')); await h.start(); const R = await h.server.boards.open(b.id);
  assert.equal(R.objs.get(PEAR).tx, 'pear'); assert.ok(l.some((s) => /board\.prev\.json can't be read/.test(s)), l.join('\n')); await h.stop();
});
test('a board that cannot be read: the page is told so, the list marks it, an older state opens as a new board, and its files stay as they are', async () => {
  const l = listen(), { h, b } = await worked(); await h.start(); let s = person(h, b, 'host'); await live(s); const { src } = await s.putPicture(PNG); s.edit([['+', { id: 'picture01', t: 'img', x: 0, y: 0, w: 1, h: 1, src }]]); await until(() => !s.unsaved, 'saved'); s.stop(); await h.stop();
  const f = at(h, b, 'board.json'), back = away(f); await h.start(); const files = () => JSON.stringify(fs.readdirSync(at(h, b), { recursive: true }).sort()), was = files();
  s = person(h, b, 'host'); const g = person(h, b, 'edit'); await until(() => s.state === 'out' && g.state === 'out', 'both told'); assert.deepEqual([s.why, g.why], ['unread', 'unread']);
  const raw = new Raw(h); assert.deepEqual(await raw.in(b), { t: 'bye', why: 'unread' }, 'no path for a guest'); assert.equal(await raw.closed, 4007);
  assert.equal((await h.api('state')).boards[0].unread, 1); assert.equal(l.filter((x) => /board\.json can't be read/.test(x)).length, 1, 'one line however often: ' + l.join('\n'));
  const V = `boards/${b.id}/versions`, v = await h.api(V); assert.equal(v.unread, 1); assert.ok(v.versions.length);
  for (const [p, m] of [['file'], ['copy', {}], ['name', { name: 'x' }], ['versions', { at: v.versions[0].at }], ['versions', { keep: 'x' }]]) { const r = await h.api(`boards/${b.id}/${p}`, m, { raw: true }); assert.equal(r.status, 503, p); assert.deepEqual(await r.json(), { why: 'unread' }); }
  const { id } = await h.api(V, { at: v.versions[0].at, as: 'new', name: 'Older' }), N = await h.room(id); assert.equal(N.objs.get(PEAR).tx, 'pear'); assert.ok(N.pics.has(src), 'with its picture'); assert.equal(files(), was, 'nothing added, nothing gone');
  s.stop(); g.stop(); back(); assert.equal((await h.api('state')).boards.find((x) => x.id === b.id).unread, undefined); s = person(h, b, 'host'); await live(s); assert.equal(s.view.get(PEAR).tx, 'pear'); s.stop(); await h.stop();
});
test('a page that has the board already keeps it and goes on trying while the host cannot read the file', async () => {
  listen(); const { h, b } = await worked(); await h.start(); const s = person(h, b, 'host'); await live(s); await h.stop(); const back = away(at(h, b, 'board.json')); await h.start(); s.hurry(); await until(() => s.why === 'unread', 'told');
  assert.ok(s.wanted); assert.equal(s.view.get(PEAR).tx, 'pear'); s.edit([['=', PEAR, { tx: 'pear tree' }]]); back(); await live(s); await until(() => !s.unsaved, 'sent'); assert.equal((await h.room(b.id)).objs.get(PEAR).tx, 'pear tree'); s.stop(); await h.stop();
});
test('a stranger without a link opens no board and fills no log', async () => {
  const l = listen(), { h, b } = await worked(); const back = away(at(h, b, 'board.json')); await h.start(); for (let i = 0; i < 5; i++) { const r = new Raw(h); assert.equal((await r.in(b, 'edit', { token: 'x'.repeat(32) })).why, 'link'); }
  assert.equal(h.server.boards.rooms.size, 0); assert.deepEqual(l, []); back(); await h.stop();
});
test('what was taken away cannot be saved: tried again by itself, and the list says so until then', async () => {
  listen(); const { h, b } = await worked(); await h.start(); const s = person(h, b, 'host'); await live(s); const R = await h.room(b.id), f = at(h, b, 'bin.json'); s.edit([['-', PEAR]]); await until(() => !R.objs.has(PEAR) && !s.unsaved, 'gone');
  blocked(f); await R.copy(); assert.equal((await h.api('state')).boards[0].trouble, 'disk'); fs.rmSync(f, { recursive: true }); await R.now(); assert.match(fs.readFileSync(f, 'utf8'), /pear/); assert.equal((await h.api('state')).boards[0].trouble, ''); s.stop(); await h.stop();
});
test('the bin cannot be read while opening: never written over, its pictures stay, and what is taken away meanwhile is added once', async () => {
  listen(); const { h, b } = await worked({ room: { picGrace: 0 } }); await h.start(); let s = person(h, b, 'host'); await live(s); const { src } = await s.putPicture(PNG); s.edit([['+', { id: 'picture01', t: 'img', x: 0, y: 0, w: 1, h: 1, src }]]); await until(() => !s.unsaved, 'saved'); s.edit([['-', 'picture01'], ['-', PEAR]]); await until(() => !s.unsaved, 'gone'); s.stop(); await h.stop();
  for (const v of fs.readdirSync(at(h, b, 'versions'))) fs.rmSync(at(h, b, 'versions', v)); // only the bin needs the picture now
  const f = at(h, b, 'bin.json'), back = away(f); await h.start(); s = person(h, b, 'host'); await live(s); const R = await h.room(b.id); await R.dropUnused(); assert.ok(R.pics.has(src), 'the picture stays');
  s.edit([['+', note(5, 5, { id: 'plumnote1', tx: 'plum' })]]); await until(() => !s.unsaved, 'there'); s.edit([['-', 'plumnote1']]); await until(() => !s.unsaved, 'gone too'); await R.copy(); assert.ok(fs.statSync(f).isDirectory());
  back(); await R.now(); const texts = () => R.bin.flatMap((x) => x.objs.map((o) => o.tx || o.t)); assert.deepEqual(texts(), ['img', 'pear', 'plum']); s.stop(); await h.stop(); await h.start(); const N = await h.server.boards.open(b.id); assert.deepEqual(N.bin.flatMap((x) => x.objs.map((o) => o.id)), ['picture01', PEAR, 'plumnote1']); await h.stop();
});
test('the bin cannot be read after a crash: what the log and the bin both know comes back once', async () => {
  listen(); const { h, b } = await worked(); await h.start(); const s = person(h, b, 'host'); await live(s); const R = await h.room(b.id); s.edit([['-', PEAR]]); await until(() => !s.unsaved, 'gone'); await R.saveBin(); // the bin is newer than the whole copy, as after a crash
  const copy = path.join(folder(), 'data'); fs.cpSync(h.data, copy, { recursive: true }); s.stop(); await h.stop(); const k = new Host({ data: copy }), back = away(at(k, b, 'bin.json')); await k.start(); const N = await k.server.boards.open(b.id); assert.equal(N.bin.length, 1, 'from the log'); back(); await N.now(); assert.equal(N.bin.length, 1); assert.equal(N.acts.size, 1); await k.stop();
});
test('a damaged bin is kept aside once and takes no picture with it', async () => {
  const l = listen(), { h, b } = await worked({ room: { picGrace: 0 } }); await h.start(); const s = person(h, b, 'host'); await live(s); const { src } = await s.putPicture(PNG); s.stop(); await h.stop(); fs.writeFileSync(at(h, b, 'bin.json'), 'half a bin');
  for (let i = 0; i < 2; i++) { await h.start(); const R = await h.server.boards.open(b.id); await R.dropUnused(); assert.ok(R.pics.has(src)); await h.stop(); }
  assert.equal(damaged(h, b).length, 1); assert.equal(fs.readFileSync(at(h, b, damaged(h, b)[0]), 'utf8'), 'half a bin'); assert.ok(l.some((x) => /bin\.json is damaged.*a copy is kept/.test(x)));
});
test('a closed board writes nothing over what the next opening saved', async () => {
  listen(); const { h, b } = await worked(); await h.start(); const R = await h.server.boards.open(b.id), f = at(h, b, 'door.json'); await sleep(600); blocked(f); R.door.name = 'Old room'; R.saveDoorNow(); await h.server.boards.shut(b.id); assert.equal(R.lost, true); fs.rmSync(f, { recursive: true });
  const N = await h.server.boards.open(b.id); N.door.name = 'Newer'; await N.saveDoor(); R.saveDoorSoon(); await sleep(900); assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).name, 'Newer'); await h.stop();
});
test('the door can be saved again while closing: then nothing is called lost', async () => {
  listen(); const { h, b } = await worked(); await h.start(); const R = await h.server.boards.open(b.id), f = at(h, b, 'door.json'), copy = R.copy.bind(R); await sleep(600); blocked(f); R.door.name = 'In time'; R.changed = true; R.copy = (...x) => { fs.rmSync(f, { recursive: true, force: true }); return copy(...x); };
  R.saveDoorNow(); await h.stop(); assert.deepEqual([...h.server.boards.lost], []); assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).name, 'In time');
});
test('a damaged board that cannot be opened is copied aside once, not at every try', async () => {
  listen(); const { h, b } = await worked(), f = at(h, b, 'board.json'); fs.writeFileSync(f, 'damaged'); const prev = at(h, b, 'board.prev.json'); blocked(prev); await h.start(); const e = []; for (let i = 0; i < 4; i++) { await h.server.boards.open(b.id).catch((x) => e.push(x.unread)); await sleep(5); } assert.ok(damaged(h, b).length <= 1, String(damaged(h, b))); assert.deepEqual(e, [true, true, true, true]);
  fs.rmSync(prev, { recursive: true }); for (let i = 0; i < 2; i++) { const R = await h.server.boards.open(b.id); assert.equal(R.objs.get(PEAR).tx, 'pear', 'from the newest older state'); fs.copyFileSync(f, f + '.x'); await h.server.boards.shut(b.id); fs.rmSync(f, { force: true }); fs.renameSync(f + '.x', f); } assert.equal(damaged(h, b).length, 1); await h.stop();
});
test('the program: settings that cannot be read are left alone, no new key is made', async () => {
  const h = await new HostProgram().start(), f = path.join(h.data, 'host.json'), log = () => fs.readFileSync(path.join(h.data, 'host.log'), 'utf8'), key = h.key; await h.stop(); const a = away(f), c = away(f + '.prev');
  await assert.rejects(h.start(), /settings/); await h.ended; assert.equal(h.child.exitCode, 4); assert.ok(fs.statSync(f).isDirectory() && fs.statSync(f + '.prev').isDirectory()); assert.match(log(), /host\.json can't be read/); assert.ok(!/new host key/.test(log())); assert.ok(!fs.existsSync(path.join(h.data, 'host.lock')));
  a(); c(); await h.start(); assert.equal(h.key, key); await h.stop(); fs.rmSync(f); const d = away(f + '.prev'); await assert.rejects(h.start(), /settings/); await h.ended; assert.ok(!fs.existsSync(f), 'nor with only the second one there'); d(); await h.start(); assert.equal(h.key, key); await h.stop();
});
test('the program: damaged settings are kept aside before new ones are made', async () => {
  const h = await new HostProgram().start(); await h.stop(); for (const f of ['host.json', 'host.json.prev']) fs.writeFileSync(path.join(h.data, f), 'half ' + f); await h.start(); await h.stop();
  const l = fs.readdirSync(h.data).filter((f) => f.startsWith('damaged-')); assert.deepEqual(l.map((f) => fs.readFileSync(path.join(h.data, f), 'utf8')).sort(), ['half host.json', 'half host.json.prev']);
});
test('the program: its last line says whether everything is saved, and which board is not', async () => {
  const h = await new HostProgram().start(), b = await h.board('Pears'); let out = ''; const hear = () => { out = ''; h.child.stdout.on('data', (d) => { out += d; }); }, last = () => JSON.parse(out.trim().split('\n').pop()); hear(); await h.stop(); assert.deepEqual(last(), { ended: true, saved: true, lost: [] });
  await h.start(); hear(); const s = person(h, b, 'host'); await live(s); blocked(at(h, b, 'door.json')); s.stop(); await h.stop(); assert.deepEqual(last(), { ended: true, saved: false, lost: ['Pears'] });
});
