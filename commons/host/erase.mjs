/* Out of a board for good: things with their pictures, or a person's name. Both go through every file the board has.
     erase.json    a job that is decided and not finished. It is written whole before anything else changes; from then on the
                   board doesn't open before finish() is through, however often the host ends in between. It goes last.
     erased.json   what may never come back: the ids of things, and of each erased name a print of it made with a key, never
                   the name. An old page that still has the thing or the name can send it as often as it likes.
   finish() may run any number of times: each file is read, cleaned and swapped in whole, or left as it is. */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { LIMITS, apply, cleanName, cleanText, isHash, isId, isTalk, weight } from '../app/page/shared/schema.js';
import { LOG, Store, VERSION, line } from './store.mjs';
import { aside, exists, miss, readJson, swap, tell, unread, writeWhole } from './disk.mjs';
import { pack, seal, unpack, unseal } from './pack.mjs';

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
const JOB = 'erase.json', DONE = 'erased.json', WORD = /[\p{L}\p{N}_]/u, LEFT = /^damaged-\d+-|\.\d+\.tmp$|^new-.*\.tmp$/;
export const NOBODY = 'Guest'; // what somebody is called whose name was erased
const LONG = { say: 1000, cmt: LIMITS.comment, msg: LIMITS.comment };

export const pending = (dir) => exists(path.join(dir, JOB));
// A file of the board: null when there is none. One that can't be read stops everything: it may hold what has to go
async function read(f) { try { return await fs.readFile(f); } catch (e) { if (e.code === 'ENOENT') return null; throw unread(f, e); } }
async function names(dir) { try { return await fs.readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw unread(dir, e); } }
// Long work in pieces: others get their turn in between
class Pace { constructor() { this.t = performance.now(); } due() { return performance.now() - this.t > 8; } async rest() { await new Promise((r) => setImmediate(r)); this.t = performance.now(); } }
async function drop(f) { // Windows may hold on to it for a moment, as in swap()
  for (let n = 0; ; n++) try { await fs.rm(f, { force: true }); return; } catch (e) { if (n >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; await new Promise((r) => setTimeout(r, 40 + n * 40)); }
}

// ---- what may not come back
export class Erased {
  constructor(v = {}) { this.key = typeof v.key === 'string' ? v.key : crypto.randomBytes(32).toString('base64url'); this.ids = new Set((v.ids || []).filter(isId)); this.who = new Map(Object.entries(v.who || {}).filter(([id, l]) => isId(id) && Array.isArray(l))); }
  static async of(dir) { // damaged: a copy is kept, it holds no words
    const f = path.join(dir, DONE), data = await read(f); if (!data) return new Erased(); let v = null; try { v = JSON.parse(data.toString('utf8')); } catch { await aside(dir, DONE, data); tell(`${f} is damaged: an old page could bring back what was erased`); } return new Erased(v || {});
  }
  save(dir) { return writeWhole(path.join(dir, DONE), JSON.stringify({ v: 1, key: this.key, ids: [...this.ids], who: Object.fromEntries(this.who) })); }
  print(name) { const s = cleanName(name); return { f: crypto.createHmac('sha256', this.key).update(s.toLowerCase()).digest('base64url'), n: s.length }; } // n: small letters can be longer than capital ones, so it is the length as written
  is(id, name) { const l = this.who.get(id); if (!l) return false; const { f } = this.print(name); return l.some((p) => p.f === f); }
  again(id, name) { if (!this.is(id, name)) return false; const { f } = this.print(name); this.who.set(id, this.who.get(id).filter((p) => p.f !== f)); return true; } // they typed it once more themselves
  /* A thing, or changes to one (`was`: what they change), with the erased names taken out of where the app itself writes names:
     after an @ in comments, answers and chat, and "who" on a card. M: the people of the board; a name that somebody else has as well stays theirs.
     who: only these. most.n: how many prints may still be made, where somebody else decides how many @ there are. memo: the same for all texts of one piece of work */
  unname(o, M, was = o, { who = this.who, most = { n: Infinity }, memo = new Map() } = {}) {
    if (!who.size) return o; const t = was.t, talk = LONG[t] && typeof o.tx === 'string' && o.tx.includes('@'), card = t === 'card' && o.wh; if (!talk && !card) return o; const made = new Map();
    for (const [id, l] of who) for (const p of l) {
      if (!memo.has(id)) { const l = [...new Set(Object.entries(M).filter(([i]) => i !== id).map(([, m]) => String(m.name || '')))]; memo.set(id, { l, low: new Set(l.map((x) => x.toLowerCase())), longer: new Map() }); }
      const { l: others, low, longer } = memo.get(id), same = (s) => low.has(s.toLowerCase()), hit = (s) => { if (s.length !== p.n) return false; let f = made.get(s); if (f === undefined) { if (most.n-- <= 0) return false; made.set(s, f = this.print(s).f); } return f === p.f; };
      if (card) { const s = cleanName(o.wh); if (hit(s) && !same(s)) o = { ...o, wh: NOBODY }; continue; }
      const mn = o.mn || was.mn; if (mn?.length && !mn.includes(id)) continue; let out = '', from = 0;
      for (let i = o.tx.indexOf('@'); i >= 0; i = o.tx.indexOf('@', i + 1)) {
        const end = i + 1 + p.n, s = o.tx.slice(i + 1, end); if (WORD.test(o.tx[end] || ' ') || !hit(s) || (!mn?.length && same(s))) continue;
        if (!longer.has(s)) { if (longer.size > 200) longer.clear(); longer.set(s, others.filter((x) => x.length > p.n && x.slice(0, p.n).toLowerCase() === s.toLowerCase())); }
        if (longer.get(s).some((x) => o.tx.slice(i + 1, i + 1 + x.length).toLowerCase() === x.toLowerCase() && !WORD.test(o.tx[i + 1 + x.length] || ' '))) continue; // the longer name is meant
        out += o.tx.slice(from, i + 1) + NOBODY; from = end;
      }
      if (from) o = { ...o, tx: cleanText(out + o.tx.slice(from), LONG[t]) };
    }
    return o;
  }
}

// ---- cleaning. W: what is washed out; every change is counted in W.n
class Wash {
  constructor(job, old, M) {
    this.ids = new Set(job.ids || []); this.old = old; this.M = M; this.n = 0; this.pics = new Set(); this.pace = new Pace(); // pics: what the things that go have ever shown here
    this.how = { who: new Map(job.who ? [[job.who, [job.print]]] : []), memo: new Map() }; this.had = new Map(); this.size = 0; // only this job's name: each earlier one went through all files itself
  }
  name(o, was = o) { // older states hold the same texts over and over: each is looked at once
    if (!this.how.who.size || !(was.t === 'card' ? o.wh : typeof o.tx === 'string' && LONG[was.t] && o.tx.includes('@'))) return o;
    const s = was.t === 'card' ? o.wh : o.tx, k = `${was.t} ${(o.mn || was.mn || []).join()} ${s}`; let is = this.had.get(k);
    if (is === undefined) { const x = this.old.unname(o, this.M, was, this.how); is = x === o ? null : was.t === 'card' ? { wh: x.wh } : { tx: x.tx }; if ((this.size += k.length) > 20_000_000) { this.had.clear(); this.size = k.length; } this.had.set(k, is); }
    return is ? { ...o, ...is } : o;
  }
  out(o) { return this.ids.has(o.id) || ((o.t === 'cell' || o.t === 'rea') && this.ids.has(o.o)); } // a table's cells and the reactions on a thing go with it
  async things(l) { const out = []; for (const o of l) { if (this.pace.due()) await this.pace.rest(); if (this.out(o)) { this.n++; if (o.src) this.pics.add(o.src); continue; } const is = this.name(o); if (is !== o) this.n++; out.push(is); } return out; }
  counts(v) { if (!v || !Object.keys(v).some((k) => this.ids.has(k))) return v; this.n++; return Object.fromEntries(Object.entries(v).filter(([k]) => !this.ids.has(k))); }
  side(s) { // votes: who voted for it, and what a voting that is over says about it
    if (!s || !this.ids.size) return s; const is = { ...s };
    if (s.vote?.v) is.vote = { ...s.vote, v: Object.fromEntries(Object.entries(s.vote.v).map(([m, v]) => [m, this.counts(v)])) };
    if (s.past) is.past = s.past.map((p) => ({ ...p, all: this.counts(p.all), names: this.counts(p.names) })); return is;
  }
  hush(l) { const is = l.filter(([id]) => !this.ids.has(id)); this.n += l.length - is.length; return is; }
  async state(s) { return { ...s, objs: await this.things(s.objs), ...(s.side ? { side: this.side(s.side) } : {}), ...(s.hush ? { hush: this.hush(s.hush) } : {}) }; }
  async lines(l, objs) { // edits that came after the whole copy; objs: the board they were made on, as it was
    const map = new Map(objs.map((o) => [o.id, o])), out = [], seen = new Set();
    for (const e of l) {
      const k = e.sr ? 's' + e.sr : 'r' + e.r; if (seen.has(k)) continue; seen.add(k); // a line that lies in two files after a hard end
      if (e.hush) { if (this.ids.has(e.hush[0])) this.n++; else out.push(e); continue; } if (e.side) { out.push({ ...e, side: this.side(e.side) }); continue; }
      const ops = [];
      for (const s of e.ops) {
        if (this.pace.due()) await this.pace.rest(); const o = s[0] === '+' ? s[1] : map.get(s[1]); apply(map, s); if (!o) continue; // a change to something that isn't there says nothing any more
        if (this.out(o)) { this.n++; for (const x of [o.src, s[0] !== '-' && s.at(-1).src]) if (x) this.pics.add(x); continue; } if (s[0] === '-') { ops.push(s); continue; }
        const is = this.name(s.at(-1), o); if (is !== s.at(-1)) this.n++; ops.push([...s.slice(0, -1), is]);
      }
      out.push({ ...e, ops }); // also an empty one: the numbers go on
    }
    return out;
  }
}
const picsIn = (l, to) => { for (const o of l) if (o.t === 'img') to.add(o.src); return to; };

/* Finishes the job in this folder, if there is one. Throws when a file can't be read or written: the job stays, and is tried again.
   at(step): for the tests, called before each thing that changes on the disk. */
export async function finish(dir, { log = tell, at = finish.at } = {}) {
  const file = (...n) => path.join(dir, ...n), raw = await read(file(JOB)); if (!raw) return false;
  let job = null; try { job = JSON.parse(raw.toString('utf8')); } catch { /* said below */ } if (job?.v !== 1) { await aside(dir, JOB, raw); await drop(file(JOB)); log(`${file(JOB)} is damaged: what was to be erased there may still be on the board`); return false; }
  const put = async (f, data) => { await at?.(`write ${path.basename(f)}`); await writeWhole(f, data); }, rid = async (f) => { await at?.(`remove ${path.basename(f)}`); await drop(f); };
  const door = (await readJson(file('door.json'))) || (await readJson(file('door.prev.json'))); if (!door) throw unread(file('door.json'), { message: 'missing or damaged' });

  // What may not come back is known first
  const old = await Erased.of(dir); if (job.key) old.key = job.key; for (const id of job.ids || []) old.ids.add(id);
  if (job.who) { const l = old.who.get(job.who) || []; if (!l.some((p) => p.f === job.print.f)) old.who.set(job.who, [...l, job.print]); }
  await at?.('write ' + DONE); await old.save(dir);
  const W = new Wash(job, old, door.members || {});

  // The board and what was changed since, as the next opening would read them; older and newer copies become the same
  const store = new Store(dir), { state, lines } = await store.load(true), used = new Set(); for (const n of store.notes) log(`${dir}: ${n.split(';')[0]}; no copy is kept, it could hold what was erased`);
  const clean = state && await W.state(state), since = await W.lines(lines, state?.objs || []), rev = state?.rev || 0;
  if (clean) { picsIn(clean.objs, used); const b = await seal(clean); await put(file('board.json'), b); await put(file('board.prev.json'), b); }
  else for (const f of ['board.json', 'board.prev.json']) if (await exists(file(f))) { await rid(file(f)); log(`${file(f)} is damaged and is gone: nobody can look into it for what was erased`); }
  for (const e of since) for (const s of e.ops || []) if (s[0] !== '-' && isHash(s.at(-1).src)) used.add(s.at(-1).src);
  if (since.length) await put(file(`log-${rev}.txt`), since.map(line).join(''));
  for (const f of await names(dir)) if (f === 'board.new.json' || (LOG.test(f) && !(since.length && f === `log-${rev}.txt`))) await rid(file(f));

  // The bin and the list of who changed what
  const b0 = await read(file('bin.json')), bin = b0 && await unpack(b0.toString('utf8'));
  if (b0 && !(bin && typeof bin === 'object')) { await rid(file('bin.json')); log(`${file('bin.json')} is damaged and is gone: nobody can look into it for what was erased`); }
  else if (bin) {
    const was = W.n, batches = []; for (const b of bin.bin || []) { const n = W.n, objs = await W.things(b.objs); if (W.n === n) batches.push(b); else if (objs.some((o) => o.t !== 'cell')) batches.push({ ...b, objs, w: objs.reduce((k, o) => k + weight(o), 0) }); }
    const acts = (bin.acts || []).filter(([id]) => !W.ids.has(id)); for (const b of batches) picsIn(b.objs, used);
    if (W.n !== was || acts.length !== (bin.acts || []).length) await put(file('bin.json'), await pack({ ...bin, bin: batches, acts }));
  }

  // Older versions, one after the other
  const pics = {}; let some = false;
  for (const f of await names(file('versions'))) {
    const m = VERSION.exec(f); if (!m) continue; some = true; const data = await read(file('versions', f)); if (!data) continue;
    const s = await gunzip(data, { maxOutputLength: 200_000_000 }).then(unseal, () => null); if (!s) { await rid(file('versions', f)); log(`${file('versions', f)} is damaged and is gone: nobody can look into it for what was erased`); continue; }
    const was = W.n, is = await W.state(s); pics[m[1]] = [...picsIn(is.objs, new Set())]; for (const src of pics[m[1]]) used.add(src); if (W.n !== was) await put(file('versions', f), await gzip(await seal(is)));
  }
  if (some) await put(file('versions', 'pics.json'), JSON.stringify(pics)); else await rid(file('versions', 'pics.json'));

  /* Pictures that nothing in any of these files uses. Also one that no thing named any more before: it may be what the erased thing showed
     earlier, and nobody can tell. Only one that was sent a moment ago and that nothing has named yet (spare) stays: somebody is about to place it.
     Copies of damaged files and halves of files: nobody can wash those. The small pictures of the board are made anew */
  const spare = new Set((job.spare || []).filter((s) => isHash(s) && !W.pics.has(s)));
  for (const f of await names(file('pics'))) if (LEFT.test(f) || (job.ids && !used.has(f.slice(0, 64)) && !spare.has(f.slice(0, 64)))) await rid(file('pics', f));
  for (const d of ['.', 'versions']) for (const f of await names(file(d))) if (LEFT.test(f)) await rid(file(d, f));
  for (const f of ['thumb.png', 'cover.png']) if (await exists(file(f))) await rid(file(f));

  if (job.who) { const m = Object.hasOwn(door.members || {}, job.who) && door.members[job.who]; if (m) { m.name = NOBODY; m.ask = 1; } const s = JSON.stringify(door, null, 1); await put(file('door.json'), s); await put(file('door.prev.json'), s); }
  await rid(file(JOB)); return true;
}

// Decides it: from here on it will be done. ids: things, spare: pictures that stay although nothing names them. who, name: a person
export async function decide(dir, old, { ids, spare, who, name }) { await writeWhole(path.join(dir, JOB), JSON.stringify({ v: 1, key: old.key, ...(ids ? { ids, spare } : { who, print: old.print(name) }) })); }

// Before it is decided: can every file be read and changed that will have to be? One that can't would keep the board closed until it can. pics: the pictures too
export async function ready(dir, pics) {
  for (const [d, is] of [['.', /\.(json|txt|png|tmp)$/], ['versions', /./], ['pics', pics ? /./ : LEFT]]) for (const n of await names(path.join(dir, d))) {
    if (!is.test(n)) continue; const f = path.join(dir, d, n); for (let k = 0; ; k++) try { const h = await fs.open(f, 'r+'); try { if (d !== 'pics') await h.readFile(); } finally { await h.close(); } break; } catch (e) { if (e.code === 'ENOENT') break; if (k >= 5) throw unread(f, e); await new Promise((r) => setTimeout(r, 60)); }
  }
}

// What somebody made, without where it is and how it looks. Everything not named here counts, also what a later version adds
const LOOKS = new Set('id at x y w h z f g lk r rot c fl st sw da tc fs al b i u xs ff lh va aw bg oc ow tr sr bc bw cr hl pw ph jp tp ta sa sk pv hd no col sd cd fr cw ch ra gr sv tg ok'.split(' ')), PLACE = { line: ['a', 'e', 'pt'], node: ['p'], tab: ['cl', 'rw'] }; // the same letter is a place in one kind and content in another
const within = (o) => JSON.stringify(Object.keys(o).filter((k) => !LOOKS.has(k) && !PLACE[o.t]?.includes(k) && o[k] && o[k].length !== 0).sort().map((k) => [k, o[k]]));

/* What would go and what stays, for the question. R: the open board, l: entries of its bin. Words of private notes are not in the answer, only numbers.
   -> n: things, on: of these on the board again, versions: older versions that hold one, pics: pictures that stay because something else uses them,
      and where: board, bin (things), old (versions); hurt: damaged files that go, cover: a picture for the list was chosen
   was: of how many things an older state or another entry of the bin holds something else, or the same id made by somebody else. {n, tx, by: for example, whose; not: that one was not taken away by the person who made it} */
export async function look(R, l) {
  const ids = new Set(l.flatMap((b) => b.objs.map((o) => o.id))), now = new Map(l.flatMap((b) => b.objs.map((o) => [o.id, [o, b.m]]))), was = new Map(), mine = new Set(), other = new Map(), W = { ids, out: Wash.prototype.out };
  const see = (objs, k, at) => { let any = false; for (const o of objs) { if (W.out(o)) { any = true; if (o.t === 'img') mine.add(o.src); if (o.t !== 'rea') before(o); } else if (o.t === 'img') { const c = other.get(o.src) || { board: 0, bin: 0, old: new Set() }; if (k === 'old') c.old.add(at); else c[k]++; other.set(o.src, c); } } return any; };
  const before = (o) => { // somebody can change or replace what another person made and then take it away: the entry in the bin doesn't show whose it was
    const [n, m] = now.get(o.id) || [], top = o.t === 'cell' ? o.o : o.id; const say = ['tx', 'ds', 'nt', 'url', 'wh'].find((k) => o[k] && (!n || n[k] !== o[k])) || 'tx'; if (n ? within(n) === within(o) : !o.tx) return;
    const s = String(o[say] || '').replace(/\s+/g, ' ').trim().slice(0, 80), by = R.man(o.by)?.name || '', worth = (s ? 1 : 0) + (by && o.by !== m ? 2 : 0), c = was.get(top); if (!c || worth > c.worth) was.set(top, { worth, tx: s, by, not: o.by !== m });
  };
  see(R.objs.values(), 'board'); for (const b of R.bin) see(b.objs, 'bin'); let versions = 0, hurt = 0; const dir = R.dir;
  for (const v of await R.store.versions()) { R.store.missed = null; const s = await R.store.readVersion(v.at); if (R.store.missed) throw R.store.missed; if (!s) { if (await exists(R.store.versionFile(v))) hurt++; continue; } if (see(s.objs, 'old', v.at)) versions++; }
  for (const f of await names(dir)) if (/^damaged-\d+-/.test(f)) hurt++; const both = [...mine].filter((s) => other.has(s)), sum = (k) => both.reduce((n, s) => n + other.get(s)[k], 0);
  const top = [...was.values()].sort((a, b) => b.worth - a.worth)[0];
  return { ...(top ? { was: { n: was.size, tx: top.tx, by: top.by, ...(top.not ? { not: 1 } : {}) } } : {}), n: l.reduce((n, b) => n + b.objs.filter((o) => o.t !== 'cell').length, 0), on: [...ids].filter((i) => R.objs.has(i) && R.objs.get(i).t !== 'cell').length, versions, pics: both.length, board: sum('board'), bin: sum('bin'), old: new Set(both.flatMap((s) => [...other.get(s).old])).size, hurt, cover: await exists(path.join(dir, 'cover.png')) ? 1 : 0 };
}
