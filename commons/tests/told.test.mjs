// What goes wrong with the files is written down, and never passed over
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Host, HostProgram, folder, live, note, person, same, until } from './help.mjs';
import { told } from '../host/disk.mjs';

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
