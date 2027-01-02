// What goes wrong with the files is written down, and never passed over
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Host, HostProgram, folder, live, note, person, same, until } from './help.mjs';
import { told } from '../host/disk.mjs';
import { newId } from '../app/page/shared/schema.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const listen = () => { const l = []; told.log = (s) => l.push(s); return l; }, at = (h, b, ...p) => path.join(h.data, 'boards', b.id, ...p);
async function worked() { const h = await new Host().start(), b = await h.board(), s = person(h, b, 'host'); await live(s); s.edit([['+', note(1, 1, { tx: 'pear' })]]); await same(await h.room(b.id), s); s.stop(); await h.stop(); return { h, b }; }
const blocked = (f) => { fs.rmSync(f, { force: true }); fs.mkdirSync(path.join(f, 'x'), { recursive: true }); }; // a folder in its place: it can neither be read nor written

test('a damaged door is written down once, without its words', async () => {
  const l = listen(), { h, b } = await worked(); fs.writeFileSync(at(h, b, 'door.json'), '{"links":{"edit":"a-secret-link'); await h.start(); await h.api('state'); await h.api('state');
  assert.equal(l.filter((s) => /door\.json is damaged/.test(s)).length, 1); assert.ok(!l.join().includes('a-secret')); assert.equal((await h.api('state')).boards[0].name, 'A board', 'from the second copy'); await h.stop();
});
test('a board file that cannot be read: the board stays shut and the search leaves it out, both written down; readable again it is all there', async () => {
  const l = listen(), { h, b } = await worked(), f = at(h, b, 'board.json'), aside = path.join(folder(), 'b'); fs.copyFileSync(f, aside); blocked(f); await h.start();
  await assert.rejects(h.server.boards.open(b.id), /EISDIR|EPERM|EACCES/); assert.equal((await h.api('search', { q: 'pear' })).boards.length, 0); assert.ok(l.some((s) => /EISDIR|EPERM|EACCES/.test(s)), l.join('\n'));
  const e = l.length; fs.rmSync(f, { recursive: true }); fs.copyFileSync(aside, f); assert.equal((await h.api('search', { q: 'pear' })).boards.length, 1); assert.equal(l.length, e); await h.stop();
});
test('a bin and a picture that are damaged are written down', async () => {
  const l = listen(), { h, b } = await worked(); fs.writeFileSync(at(h, b, 'bin.json'), 'xx'); await h.start(); const s = person(h, b, 'host'); await live(s); assert.ok(l.some((x) => /bin\.json is damaged/.test(x)), l.join('\n')); s.stop();
  await h.api('put-in', JSON.stringify({ board: 1, name: 'x', objs: [], pics: { ['a'.repeat(64)]: 'AAAA' } })); assert.ok(h.logs.some((x) => /1 picture in the opened file is damaged or too big/.test(x)), h.logs.join('\n')); await h.stop();
});
test('an opened file with a damaged picture: the answer says how many pictures are missing on the board', async () => {
  const h = await new Host().start(), sha = crypto.createHash('sha256').update(PNG).digest('hex'), img = (src) => ({ id: newId(), t: 'img', x: 0, y: 0, w: 1, h: 1, src }), put = (objs, pics) => h.api('put-in', JSON.stringify({ board: 1, name: 'x', objs, pics }));
  const gone = 'b'.repeat(64), bad = 'a'.repeat(64); assert.equal((await put([img(sha), img(sha), img(bad), img(bad), img(gone)], { [sha]: PNG.toString('base64'), [bad]: 'AAAA' })).missing, 2);
  assert.equal((await put([img(sha)], { [sha]: PNG.toString('base64'), [bad]: 'AAAA' })).missing, 0, 'a damaged one that no thing shows is not missed'); await h.stop();
});
test('the search names the boards it could not read, and the ones it could not read whole', async () => {
  listen(); const { h, b } = await worked(), f = at(h, b, 'board.json'), aside = path.join(folder(), 'b'), look = async (q = 'pear') => { const r = await h.api('search', { q }); return [r.boards.length, r.unread]; }; fs.copyFileSync(f, aside); blocked(f); await h.start(); assert.deepEqual(await look(), [0, ['A board']]);
  fs.rmSync(f, { recursive: true }); fs.copyFileSync(aside, f); assert.deepEqual(await look(), [1, []]);
  const text = fs.readFileSync(f); text[text.length >> 1] ^= 1; fs.writeFileSync(f, text); for (let i = 0; i < 2; i++) assert.deepEqual((await look())[1], ['A board'], 'damaged, also the second time'); await h.stop();
});
test('a whole copy of the board cannot be written: tried again by itself, and then nothing more is said', async () => {
  listen(); const { h, b } = await worked(); await h.start(); const s = person(h, b, 'host'); await live(s); const R = await h.room(b.id), f = at(h, b, 'board.new.json'); blocked(f); assert.equal(await R.copy(), false); await until(() => s.trouble === 'disk', 'the warning');
  fs.rmSync(f, { recursive: true }); await until(() => s.trouble === '', 'saved again, without anybody changing anything'); s.stop(); await h.stop();
});
test('a damaged bin: the pictures of what lay in it stay as long as its copy, also after a new bin was written', async () => {
  listen(); const { h, b } = await worked(); h.o.room = { picGrace: 0 }; await h.start(); let s = person(h, b, 'host'); await live(s); const { src } = await s.putPicture(PNG); s.stop(); await h.stop(); fs.writeFileSync(at(h, b, 'bin.json'), 'half a bin');
  await h.start(); s = person(h, b, 'host'); await live(s); s.edit([['+', note(5, 5, { id: 'plumnote1', tx: 'plum' })]]); await until(() => !s.unsaved, 'there'); s.edit([['-', 'plumnote1']]); await until(() => !s.unsaved, 'gone'); let R = await h.room(b.id); await R.saveBin(); await R.copy(); s.stop(); await h.stop();
  await h.start(); R = await h.server.boards.open(b.id); await R.dropUnused(); assert.ok(R.pics.has(src), 'the picture stays'); const c = fs.readdirSync(at(h, b)).find((n) => /^damaged-\d+-bin/.test(n)); fs.renameSync(at(h, b, c), at(h, b, `damaged-${Date.now() - 91 * 86400_000}-bin.json`)); await R.dropUnused(); assert.ok(!R.pics.has(src), 'after 90 days it goes'); await h.stop();
});
test('who may come in cannot be saved: written down, tried again, and closing does not call it saved', async () => {
  const l = listen(), { h, b } = await worked(); await h.start(); const s = person(h, b, 'host'); await live(s); const R = await h.room(b.id), f = at(h, b, 'door.json'); await R.doorWrite; blocked(f);
  R.door.name = 'Later'; R.saveDoorNow(); await until(() => l.length, 'the note'); fs.rmSync(f, { recursive: true }); await until(() => fs.existsSync(f) && /Later/.test(fs.readFileSync(f, 'utf8')), 'saved by itself');
  blocked(f); R.door.name = 'Never'; R.saveDoorNow(); s.stop(); await h.stop(); assert.deepEqual([...h.server.boards.lost], [b.id]);
});
test('the program: damaged settings are named in its log, and so is a board it could not save', async () => {
  const h = await new HostProgram().start(), b = await h.board(), log = () => fs.readFileSync(path.join(h.data, 'host.log'), 'utf8'); await h.stop(); assert.match(log(), /stopped, everything saved/);
  for (const f of ['host.json', 'host.json.prev']) fs.writeFileSync(path.join(h.data, f), '{"key":"secret-key'); await h.start(); assert.match(log(), /host\.json is damaged/); assert.match(log(), /a new host key is made/); assert.ok(!log().includes('secret-key'));
  const s = person(h, b, 'host'); await live(s); blocked(at(h, b, 'door.json')); s.stop(); await h.stop(); assert.match(log().trim().split('\n').pop(), new RegExp(`not everything of these boards could be saved: ${b.id}`));
});
