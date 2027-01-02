/* What only the host's home page has: folders, own templates and the search in all boards. Nothing of it ever goes to a
   guest or a co-host.
     home.json, home.prev.json     folders, and which board lies in which
     templates/<id>/about.json     name, description, size
     templates/<id>/things.json    what is on it
     templates/<id>/pics, thumb.png */
import fs from 'node:fs/promises';
import path from 'node:path';
import { LIMITS, apply, cleanBoardName, cleanObject, cleanText, isId, isTalk, newId } from '../app/page/shared/schema.js';
import { exists, miss, readJson, swap, tell, writeWhole } from './disk.mjs';
import { HOST_ID, Refused } from './room.mjs';
import { pack, unpack } from './pack.mjs';
import { Store } from './store.mjs';
import { pending } from './erase.mjs';

const MOST = { folders: 200, templates: 300, about: 500, words: 200, boards: 100, hits: 5, cache: 40_000_000 };
const breath = () => new Promise((r) => setImmediate(r)), no = (why) => { throw new Refused(why); };
// Everything somebody can read on one object. The words of private notes are not among it: on the board such a note is empty.
const wordsOf = (o) => (o.pv ? '' : [o.tx, o.ds, o.wh, o.nt, o.url, ...(o.cl || []).map((c) => c.tx), ...(o.cs || []).map((c) => c.tx)].filter(Boolean).join('\n'));

export class Home {
  constructor(boards, data) { Object.assign(this, { boards, file: path.join(data, 'home.json'), dir: path.join(data, 'templates'), folders: [], of: {}, texts: new Map(), size: 0, turn: 0 }); }
  async start() {
    await fs.mkdir(this.dir, { recursive: true }); for (const f of await fs.readdir(this.dir)) if (f.startsWith('x~')) await fs.rm(path.join(this.dir, f), { recursive: true, force: true }).catch(tell);
    const h = (await readJson(this.file)) || (await readJson(this.file.replace(/json$/, 'prev.json'))); if (!h) { if (await exists(this.file)) { const to = `${this.file}.damaged-${Date.now()}`; tell(await fs.copyFile(this.file, to).then(() => `the folders on the home page are lost; the damaged file is kept as ${to}`, (e) => e)); } return; }
    this.folders = (Array.isArray(h.folders) ? h.folders : []).filter((f) => isId(f?.id) && cleanBoardName(f.name)); this.of = Object.fromEntries(Object.entries(h.of || {}).filter(([b, f]) => isId(b) && this.folder(f)));
  }
  save() { const s = JSON.stringify({ format: 1, folders: this.folders, of: this.of }, null, 1); return this.writing = (this.writing || Promise.resolve()).catch(() => {}).then(async () => { await writeWhole(this.file, s); await writeWhole(this.file.replace(/json$/, 'prev.json'), s); }); }

  // ---- folders. A board lies in one folder or in none; deleting a folder leaves its boards where they are, in no folder.
  folder(id) { return isId(id) ? this.folders.find((f) => f.id === id) : null; }
  async addFolder(name) { name = cleanBoardName(name); if (!name) no('name'); if (this.folders.length >= MOST.folders) no('full'); const f = { id: newId(8), name, made: Date.now() }; this.folders.push(f); await this.save(); return f.id; }
  async nameFolder(id, name) { const f = this.folder(id); name = cleanBoardName(name); if (!f) no('folder'); if (!name) no('name'); f.name = name; await this.save(); }
  async dropFolder(id) { if (!this.folder(id)) no('folder'); this.folders = this.folders.filter((f) => f.id !== id); for (const b in this.of) if (this.of[b] === id) delete this.of[b]; await this.save(); }
  async move(list, to) { // boards into a folder, or out of all with ''
    if (!Array.isArray(list) || !list.length || list.length > 1000 || !list.every(isId)) no('bad'); if (to !== '' && !this.folder(to)) no('folder');
    for (const b of list) if (!(await this.boards.has(b))) no('board'); for (const b of list) if (to) this.of[b] = to; else delete this.of[b]; await this.save();
  }
  async forget(ids) { let n = 0; for (const b of ids) if (this.of[b]) { delete this.of[b]; n++; } if (n) await this.save(); } // boards that are gone for good

  // ---- search: all words have to be in one text, or in the board's name. Newest boards first.
  async search(q) {
    const list = (cleanText(q, MOST.words, false) || '').toLowerCase().split(/\s+/).filter(Boolean); if (!list.length) return { boards: [], unread: [] };
    const turn = ++this.turn, out = [], unread = [], has = (s) => list.every((w) => s.includes(w)); let at = performance.now();
    for (const b of await this.boards.list()) {
      if (b.broken) { unread.push(b.name || b.id); continue; } const hits = [], { l, hurt } = await this.textsOf(b.id); let n = 0; if (hurt) unread.push(b.name);
      for (const t of l) {
        if (performance.now() - at > 6) { await breath(); at = performance.now(); } if (turn !== this.turn) no('newer'); // somebody typed on
        if (has(t.low)) { n++; if (hits.length < MOST.hits) { const p = Math.max(0, t.low.indexOf(list[0]) - 40); hits.push({ id: t.id, t: t.t, ...(t.in ? { in: t.in } : {}), tx: (p ? '…' : '') + t.text.slice(p, p + 160).replace(/\s+/g, ' ') + (t.text.length > p + 160 ? '…' : '') }); } }
      }
      const named = has(b.name.toLowerCase()); if (named || n) out.push({ id: b.id, name: b.name, folder: this.of[b.id] || '', named: named ? 1 : 0, n, hits }); if (out.length >= MOST.boards) break;
    }
    return { boards: out.sort((x, y) => y.named - x.named), unread };
  }
  unlearn(id) { const had = this.texts.get(id); if (had) { this.texts.delete(id); this.size -= had.size; } } // nothing of this board's words stays in memory
  async textsOf(id) { // -> {l, hurt: not everything on it could be read}. Read once, then kept until the board changes
    const open = this.boards.rooms.get(id), R = open && await open.catch(() => null), dir = path.join(this.boards.dir, id); let stamp = ''; if (!R && await pending(dir)) { this.unlearn(id); return { l: [], hurt: true }; } // something in there is to be erased first
    if (R) stamp = `${R.epoch}:${R.rev}`; else for (const f of await fs.readdir(dir).catch(miss([]))) if (/^(board\.json|log-\d+\.txt)$/.test(f)) { const s = await fs.stat(path.join(dir, f)).catch(miss()); if (s) stamp += `${f}:${s.size}:${s.mtimeMs};`; }
    const had = this.texts.get(id); if (had?.stamp === stamp) { this.texts.delete(id); this.texts.set(id, had); return had; }
    let objs, hurt = false; if (R) objs = R.objs; else { const store = new Store(dir), read = await store.load(true).catch((e) => miss()(e) || { gone: e.code === 'ENOENT' }); if (read.gone !== undefined) return { l: [], hurt: !read.gone }; hurt = store.notes.length > 0; const { state, lines } = read; objs = new Map((state?.objs || []).map((o) => [o.id, o])); for (const e of lines) if (e.ops) for (const s of e.ops) apply(objs, s); }
    const l = []; let size = 0, from = performance.now(); for (const o of [...objs.values()]) { if (performance.now() - from > 6) { await breath(); from = performance.now(); } const text = wordsOf(o); if (text) { l.push({ id: o.id, t: o.t, text, low: text.toLowerCase(), in: o.t === 'cell' ? o.o : o.t === 'msg' ? o.th : '' }); size += text.length * 2 + 80; } }
    if (had) this.size -= had.size; this.texts.delete(id); this.texts.set(id, { stamp, l, size, hurt }); this.size += size; for (const [k, v] of this.texts) { if (this.size <= MOST.cache || k === id) break; this.texts.delete(k); this.size -= v.size; } return { l, hurt };
  }

  // ---- own templates
  at(id, ...more) { return path.join(this.dir, id, ...more); }
  async about(id) { const a = isId(id) ? await readJson(this.at(id, 'about.json')) : null; if (!a) no('template'); return a; }
  async templates() { const out = []; for (const id of await fs.readdir(this.dir)) if (isId(id)) { const a = await readJson(this.at(id, 'about.json')); if (a) out.push({ ...a, id, thumb: Math.round((await fs.stat(this.at(id, 'thumb.png')).catch(miss({ mtimeMs: 0 }))).mtimeMs) }); } return out.sort((a, b) => b.made - a.made); }
  // From a whole board, or from the things named. Comments, chat, reactions and names never come along, and notes come
  // without their words unless `words` is set; the words of private notes are not even here.
  async keep({ board, ids, name, about, words }) {
    name = cleanBoardName(name); if (!name) no('name'); if (ids !== undefined && (!Array.isArray(ids) || !ids.length || ids.length > LIMITS.objects || !ids.every(isId))) no('bad');
    if ((await fs.readdir(this.dir)).length >= MOST.templates) no('full'); const R = isId(board) ? await this.boards.open(board) : null; if (!R) no('board');
    return this.boards.during(R, async () => {
      const pick = ids && new Set(ids), all = [...R.objs.values()], tags = new Set(); if (pick) for (const o of all) if (pick.has(o.id)) for (const t of o.tg || []) tags.add(t);
      const list = all.filter((o) => !isTalk(o.t) && (!pick || (o.t !== 'set' && (pick.has(o.id) || tags.has(o.id) || (o.t === 'cell' && pick.has(o.o)))))), here = new Set(list.map((o) => o.id)); if (!list.some((o) => o.t !== 'set' && o.t !== 'tag')) no('empty');
      const objs = list.map(({ by, at, pv, sa, ...o }) => { for (const k of ['f', 'g', 'p']) if (typeof o[k] === 'string' && o[k] && k !== 'g' && !here.has(o[k])) o[k] = ''; if (o.url?.startsWith('#') && !here.has(o.url.slice(1))) delete o.url; if (o.t === 'note' && !words) { o.tx = ''; delete o.rt; } return o; });
      const id = newId(12), tmp = this.at('x~' + id), box = objs.filter((o) => o.w && o.h).reduce((b, o) => [Math.min(b[0], o.x), Math.min(b[1], o.y), Math.max(b[2], o.x + o.w), Math.max(b[3], o.y + o.h)], [Infinity, Infinity, -Infinity, -Infinity]);
      try {
        await fs.mkdir(path.join(tmp, 'pics'), { recursive: true }); for (const src of new Set(objs.filter((o) => o.t === 'img').map((o) => o.src))) { const p = R.pics.get(src); if (p) await fs.copyFile(path.join(R.dir, 'pics', `${src}.${p.ext}`), path.join(tmp, 'pics', `${src}.${p.ext}`)); }
        await writeWhole(path.join(tmp, 'things.json'), await pack({ format: 1, objs })); await writeWhole(path.join(tmp, 'about.json'), JSON.stringify({ name, about: cleanText(about ?? '', MOST.about) || '', made: Date.now(), things: objs.length, w: box[2] > box[0] ? Math.round(box[2] - box[0]) : 0, h: box[3] > box[1] ? Math.round(box[3] - box[1]) : 0 }));
        await swap(tmp, this.at(id));
      } catch (e) { await fs.rm(tmp, { recursive: true, force: true }).catch(tell); throw e; }
      return id;
    });
  }
  async describe(id, m) { const a = await this.about(id); if (m.name !== undefined) { const s = cleanBoardName(m.name); if (!s) no('name'); a.name = s; } if (m.about !== undefined) { const s = cleanText(m.about, MOST.about); if (s === undefined) no('bad'); a.about = s; } await writeWhole(this.at(id, 'about.json'), JSON.stringify(a)); }
  async drop(id) { await this.about(id); await swap(this.at(id), this.at('x~' + id)); await fs.rm(this.at('x~' + id), { recursive: true, force: true, maxRetries: 3 }).catch(tell); } // this one, for good
  async things(id) { await this.about(id); const v = await fs.readFile(this.at(id, 'things.json'), 'utf8').then(unpack, miss()); if (!v) no('template'); return v.objs.map((o) => cleanObject(o, true)).filter(Boolean); }
  pic(id) { return async (src) => { for (const ext of ['png', 'jpg', 'webp']) { const file = this.at(id, 'pics', `${src}.${ext}`), s = await fs.stat(file).catch(miss()); if (s) return { file, ext, size: s.size }; } return null; }; }
  // Its things for a page to put on a board, like something pasted; its pictures are on that board already then
  async use(id, board) { const objs = await this.things(id), R = isId(board) ? await this.boards.open(board) : null; if (!R) no('board'); await this.boards.during(R, () => this.boards.bring(R, objs, this.pic(id))); return { objs }; }
  async board(id, name) { const a = await this.about(id), objs = await this.things(id); return this.boards.make(cleanBoardName(name) || a.name, async (R) => { await this.boards.bring(R, objs, this.pic(id)); await R.replace(objs.map((o) => ({ ...o, by: HOST_ID }))); }); }
}
