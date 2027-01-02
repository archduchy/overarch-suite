// Reads Commons' boards with Commons' own code and prints one JSON answer. It never calls start(), open() or create(), the
// only ones that write; never prints a link, a member or a private note; and never opens host.json. What `search` finds goes out as
// whole texts: small.py hides the keys and passwords in them before it cuts a piece out.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { answer, asked, cut } from './cuts.mjs';

const root = path.resolve(process.argv[2]);
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const day = (ms) => (ms ? new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown');

let raw = ''; for await (const c of process.stdin) raw += c;
const ask = JSON.parse(raw); asked(ask);
try {
  const data = path.join(root, 'data');
  const { Boards } = await load('host/boards.mjs'), { Home } = await load('host/home.mjs');
  const boards = new Boards(data), home = new Home(boards, data);
  const list = await boards.list().catch((e) => { if (e.code === 'ENOENT') return []; throw e; });
  // Not everything on a board could be read: a damaged part was left out, a file is locked, or its beginning is missing (edits from
  // later on, but neither a whole copy nor the first edits).
  const hurtOn = async (id) => {
    const { Store } = await load('host/store.mjs'), dir = path.join(data, 'boards', id), store = new Store(dir);
    try { const { state } = await store.load(true); const names = state ? [] : await fs.readdir(dir); return store.notes.length > 0 || (!names.includes('log-0.txt') && names.some((f) => /^log-[1-9]/.test(f))); }
    catch (e) { if (e.code === 'ENOENT') return false; console.error(e.stack); return true; } // ENOENT: deleted meanwhile
  };
  const textsOf = async (id) => { const got = await home.textsOf(id); return got.l || got; }; // {l, hurt} since Commons 1.5.1, before that the list alone
  let text;
  if (ask.do === 'boards') {
    text = list.length ? list.map((b) => `- ${b.id}: ${cut(b.name, 120)}${b.broken ? '' : `, changed ${day(b.changed)}`}${b.unread ? ', can’t be read right now' : ''}`).join('\n') : 'There are no boards yet.';
  } else if (ask.do === 'search') {
    const { boards: found } = await home.search(ask.text), hits = [], unread = [];
    for (const b of list) if (b.broken || await hurtOn(b.id)) unread.push(`${cut(b.name, 120)} (${b.id})`);
    for (const b of found) {
      const all = new Map(b.hits.length ? (await textsOf(b.id)).map((t) => [t.id, t.text]) : []);
      hits.push({ head: `${cut(b.name, 120)} (${b.id}), ${b.n} found`, texts: b.hits.map((h) => all.get(h.id)).filter(Boolean) });
    }
    const most = hits.length >= 100; // Commons ends a search at 100 boards
    text = ask.whole ? { hits, unread, most } : [unread.length ? `Not everything could be read, so something may be missing from: ${unread.join(', ')}.` : '', ...hits.map((h) => [h.head, ...h.texts.map((t) => `  - ${cut(t, 160)}`)].join('\n'))].filter(Boolean).join('\n') || 'Nothing found.';
  } else if (ask.do === 'board') {
    const b = list.find((x) => x.id === ask.board);
    if (!b) await answer({ refused: 'There is no such board. `boards` lists them.' });
    else {
      const all = await textsOf(b.id), hurt = await hurtOn(b.id);
      text = `${cut(b.name, 120)}, ${all.length} texts\n${hurt ? 'Not everything on this board could be read, so texts may be missing.\n' : ''}${all.map((t) => `- (${t.t}) ${cut(t.text, 1500)}`).join('\n')}`;
    }
  }
  if (text !== undefined) await answer({ text });
} catch (e) {
  console.error(e?.stack || e);
  await answer({ refused: 'Commons’ boards can’t be read right now.' });
}
process.exit(0);
