// Reads Commons' boards with Commons' own code and prints one JSON answer. It never calls start(), open() or create(), the
// only ones that write; never prints a link, a member or a private note; and never opens host.json.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const answer = (d) => new Promise((r) => process.stdout.write(JSON.stringify(d), r));
const day = (ms) => (ms ? new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown');
const one = (s, n = 400) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

let raw = ''; for await (const c of process.stdin) raw += c;
const ask = JSON.parse(raw);
try {
  const data = path.join(root, 'data');
  const { Boards } = await load('host/boards.mjs'), { Home } = await load('host/home.mjs');
  const boards = new Boards(data), home = new Home(boards, data);
  const list = await boards.list().catch((e) => { if (e.code === 'ENOENT') return []; throw e; });
  let text;
  if (ask.do === 'boards') {
    text = list.length ? list.map((b) => `- ${b.id}: ${one(b.name, 120)}${b.broken ? '' : `, changed ${day(b.changed)}`}`).join('\n') : 'There are no boards yet.';
  } else if (ask.do === 'search') {
    const { boards: hits } = await home.search(ask.text);
    text = hits.length ? hits.map((b) => `${one(b.name, 120)} (${b.id}), ${b.n} found\n${b.hits.map((h) => `  - ${one(h.tx)}`).join('\n')}`).join('\n') : 'Nothing found.';
  } else if (ask.do === 'board') {
    const b = list.find((x) => x.id === ask.board);
    if (!b) await answer({ refused: 'There is no such board. `boards` lists them.' });
    else {
      const all = await home.textsOf(b.id);
      text = `${one(b.name, 120)}, ${all.length} texts\n${all.map((t) => `- (${t.t}) ${one(t.text, 1500)}`).join('\n')}`;
    }
  }
  if (text !== undefined) await answer({ text });
} catch (e) {
  console.error(e?.stack || e);
  await answer({ refused: 'Commons’ boards can’t be read right now.' });
}
process.exit(0);
