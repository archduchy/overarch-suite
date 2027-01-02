/* One board on the disk. board.json holds the whole board as it was at one moment (rev); every edit after it is one line at
   the end of log-<rev>.txt. A line or a board that was cut off or damaged is noticed by its check number.
     board.json, board.prev.json   the newest whole copy and the one before
     log-<rev>.txt                 edits after that rev
     versions/<time>.json.gz       older states the host can go back to; <time>e: as it was when the last one left
     versions/pics.json            which pictures those need
     pics/<hash>.<ext>             pictures
   erase.json and erased.json: see erase.mjs, which cleans all of these */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { aside, miss, readJson, swap, tell, unread, writeWhole } from './disk.mjs';
import { seal, sealed, unseal } from './pack.mjs';
import { ANON } from '../app/page/shared/schema.js';

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);
const sum = (s) => zlib.crc32(s).toString(16).padStart(8, '0');
export const LOG = /^log-(\d+)\.txt$/, VERSION = /^(\d{13})(e?)\.json\.gz$/;
export const line = (entry) => { const s = JSON.stringify(entry); return `${sum(s)} ${s}\n`; }; // one edit in the log
export const KEEP = { days: 90, versionBytes: 200_000_000 };

export class Store {
  constructor(dir, { onSafe = () => {}, onTrouble = () => {}, versionEvery = 10 * 60_000, keepVersions = 24, versionBytes = KEEP.versionBytes } = {}) {
    Object.assign(this, { dir, onSafe, onTrouble, versionEvery, keepVersions, versionBytes });
    this.waiting = []; this.waitingBytes = 0; this.log = null; this.logBytes = 0; this.busy = null; this.trouble = ''; this.base = 0; this.closed = false; this.lastVersion = 0; this.versionRev = -1; // the rev the newest version holds, as far as known
    this.missed = null; // an older state that is there and couldn't be read
    this.notes = []; // what had to be repaired while loading
  }

  // -> {state, lines}: the newest whole copy, and the edits after it. look: only have a look, change nothing on the disk
  async load(look = false) {
    if (!look) { await fs.mkdir(path.join(this.dir, 'versions'), { recursive: true }); await fs.mkdir(path.join(this.dir, 'pics'), { recursive: true }); }
    let state = null, broken = 0; const hurt = [], shut = []; // damaged: [name, data], kept aside once everything is read; can't be read: [name, why]
    const file = (n) => path.join(this.dir, n);
    for (const name of ['board.json', 'board.new.json', 'board.prev.json']) {
      let data; try { data = await fs.readFile(file(name)); } catch (e) { if (e.code !== 'ENOENT') shut.push([name, e]); continue; }
      const s = await unseal(data);
      if (!s) { if (name === 'board.new.json') continue; broken++; hurt.push([name, data]); continue; }
      if (!state || s.rev > state.rev) state = s;
    }
    for (const [name, e] of shut) { const x = unread(file(name), e); if (state && name === 'board.prev.json') tell(x); else throw x; } // it may be the newest: never go on with an older one. The one before is needed only when there is no other
    if (!state && broken) for (const v of await this.versions()) {
      this.missed = null; state = await this.readVersion(v.at); if (this.missed) throw this.missed;
      if (state) { this.notes.push('the board itself was damaged: the newest older state is used'); break; }
    }
    const from = state ? state.rev : 0, side = state ? state.sr || 0 : 0, lines = [];
    const logs = (await fs.readdir(this.dir)).map((f) => LOG.exec(f)).filter(Boolean).map((m) => +m[1]).sort((a, b) => a - b);
    for (const at of logs) {
      const name = `log-${at}.txt`, data = await fs.readFile(file(name)).catch((e) => { if (look && e.code === 'ENOENT') return Buffer.alloc(0); throw unread(file(name), e); });
      let bad = 0;
      for (const line of data.toString('utf8').split('\n')) {
        if (!line) continue;
        let e = null; if (line[8] === ' ' && sum(line.slice(9)) === line.slice(0, 8)) { try { e = JSON.parse(line.slice(9)); } catch {} }
        if (!e) { bad++; continue; }
        if (e.sr ? e.sr > side : e.r > from) lines.push(e);
      }
      if (bad) { broken += bad; hurt.push([name, data]); }
    }
    let kept = true; if (!look) for (const [name, data] of hurt) if (!(await aside(this.dir, name, data))) kept = false;
    if (broken) this.notes.push(`${broken} damaged part${broken > 1 ? 's' : ''} left out while opening; ${kept ? 'a copy is kept' : 'no copy could be made'}`);
    const v = await this.versions(); this.lastVersion = v.length ? v[0].at : 0;
    lines.sort((a, b) => a.r - b.r); // stable: lines of one rev keep their order
    this.base = lines.reduce((m, e) => Math.max(m, e.r), from); if (!lines.length) this.versionRev = from; // closed properly: a board nobody changes gets no new versions
    return { state, lines };
  }

  // ---- edits
  add(entry) {
    const s = line(entry); this.waiting.push([entry.r, s]); this.waitingBytes += s.length;
    this.pump();
  }
  pump() { if (!this.busy && this.waiting.length && !this.closed) this.busy = this.flush().finally(() => { this.busy = null; if (this.waiting.length && !this.trouble) this.pump(); }); return this.busy; }
  async flush() {
    if (!this.log) await this.newLog(this.base).catch((e) => this.fail(e));
    if (!this.log) return;
    const take = this.waiting, bytes = this.waitingBytes; this.waiting = []; this.waitingBytes = 0;
    const data = Buffer.from(take.map((t) => t[1]).join(''));
    try {
      for (let at = 0; at < data.length;) at += (await this.log.write(data, at, data.length - at, this.logBytes + at)).bytesWritten; // from the known end: a failed try is written over
      await this.log.datasync();
      this.logBytes += data.length;
      if (this.trouble) { this.trouble = ''; this.onTrouble(''); }
      this.onSafe(take[take.length - 1][0]);
    } catch (e) {
      this.waiting = take.concat(this.waiting); this.waitingBytes += bytes;
      await this.log.truncate(this.logBytes).catch(tell);
      this.fail(e);
    }
  }
  fail(e) {
    tell(e); const why = e.code === 'ENOSPC' ? 'full' : 'disk';
    if (this.trouble !== why) { this.trouble = why; this.onTrouble(why); }
    const only = this.redo && !this.waiting.length; this.tries = only ? (this.tries || 0) + 1 : 0; // a whole board is a lot to write: the same wait at first, then longer ones, a minute at most
    clearTimeout(this.again); this.again = setTimeout(() => { if (!this.busy) this.pump(); if (this.redo && this.trouble && !this.waiting.length && !this.compacting && !this.closed) this.compact(this.redo.take, this.redo).catch(tell); }, only ? Math.min(60_000, 1000 * 2 ** this.tries) : 2000); this.again.unref();
  }
  async newLog(rev) {
    const file = path.join(this.dir, `log-${rev}.txt`), h = await fs.open(file, 'a').then(async (x) => { await x.close(); return fs.open(file, 'r+'); });
    let size = (await h.stat()).size;
    if (size) { // written before a crash: a cut-off last line would swallow the next one
      const last = Buffer.alloc(1); await h.read(last, 0, 1, size - 1);
      if (last[0] !== 10) { await h.write(Buffer.from('\n'), 0, 1, size); size++; }
    }
    this.log = h; this.logBytes = size;
  }
  // Resolves when everything handed over so far is on the disk (or can't be).
  async settle() { while (this.busy || (this.waiting.length && !this.trouble)) { this.pump(); await this.busy; } }

  // ---- a whole new copy. `take` gives the state; it is called at the moment the new log begins, so nothing falls between.
  // version: true = keep it as an older state too, 'end' = the same, as the state in which everybody left
  async compact(take, { version = false } = {}) {
    while (this.compacting) await this.compacting; if (this.closed) return false; // the files may belong to the next room already
    this.compacting = this.writeCopy(take, version).finally(() => { this.compacting = null; });
    return this.compacting;
  }
  async writeCopy(take, version) {
    await this.settle(); if (this.trouble && !(this.redo && !this.waiting.length)) return false; // nothing waits and only the last whole copy failed: then this one is the try that shows whether the disk works again
    while (this.busy) await this.busy;
    version ||= this.redo?.version || false; this.redo = { take, version };
    const state = take(), old = this.log; this.log = null; this.logBytes = 0; this.base = state.rev; // same tick: later edits open log-<rev>
    // edits that arrived during the awaits above are inside `state` and still in `waiting`; load() skips them by their rev
    this.busy = this.newLog(state.rev).catch((e) => this.fail(e)).finally(() => { this.busy = null; this.pump(); });
    await this.busy; if (old) await old.close().catch(tell);
    const file = (n) => path.join(this.dir, n);
    try {
      const whole = await seal(state); await writeWhole(file('board.new.json'), whole);
      const was = await fs.readFile(file('board.json')).catch(miss()), before = was && sealed(was) ? { rev: +(/"rev":(\d+)/.exec(was.toString('latin1', 9, 200))?.[1] ?? 0) } : null; // only a sound one takes the place of the one before
      if (before) await swap(file('board.json'), file('board.prev.json'));
      await swap(file('board.new.json'), file('board.json'));
      const keep = before ? before.rev : state.rev;
      for (const f of await fs.readdir(this.dir)) { const m = LOG.exec(f); if (m && +m[1] < keep) await fs.rm(file(f), { force: true }); }
      if (version || Date.now() - this.lastVersion > this.versionEvery) await this.keepVersion(state.side?.priv?.anon ? await seal({ ...state, seqs: {}, hush: state.hush?.map(([id, h]) => [id, { ...h, m: ANON }]) }) : whole, version === 'end', state); // an older state never tells who wrote a nameless note
      if (this.log) { this.redo = null; this.tries = 0; if (this.trouble && !this.waiting.length) { this.trouble = ''; this.onTrouble(''); } } return true;
    } catch (e) { this.fail(e); return false; }
  }

  // ---- older states
  async keepVersion(whole, end = false, state = null) {
    const at = Math.max(Date.now(), this.lastVersion + 1);
    await writeWhole(this.versionFile({ at, end }), await gzip(whole)); this.lastVersion = at; if (state) { this.versionRev = state.rev; await this.picsOf({ at }, state); }
    // The newest stay, then one for each day of two weeks, and what has a name: always. Beyond that, for 90 days, one for
    // each hour and every state in which people left, as long as all of them together fit on the space meant for them.
    const all = await this.versions(), days = new Set(), hours = new Set(), since = Date.now() - KEEP.days * 86400_000, more = []; let bytes = 0;
    for (const [n, v] of all.entries()) {
      v.size = (await fs.stat(this.versionFile(v)).catch(miss({ size: 0 }))).size; bytes += v.size;
      const day = new Date(v.at).toDateString(), hour = Math.floor(v.at / 3600_000), first = !hours.has(hour); hours.add(hour);
      if (this.named?.(v.at)) continue; // the host gave it a name
      if (n < this.keepVersions || (!days.has(day) && days.size < 14)) { if (n >= this.keepVersions) days.add(day); continue; }
      if (v.at >= since && (first || v.end)) more.push(v); else { await fs.rm(this.versionFile(v), { force: true }); bytes -= v.size; }
    }
    while (more.length && bytes > this.versionBytes) { const v = more.pop(); await fs.rm(this.versionFile(v), { force: true }); bytes -= v.size; } // the oldest first
  }
  versionFile(v) { return path.join(this.dir, 'versions', `${v.at}${v.end ? 'e' : ''}.json.gz`); }
  miss(other = null) { const m = miss(other); return (e) => { if (e.code !== 'ENOENT') this.missed = unread(e.path || this.dir, e); return m(e); }; } // like miss, and `missed` keeps that something was there
  async versions() {
    const out = [];
    for (const f of await fs.readdir(path.join(this.dir, 'versions')).catch(this.miss([]))) { const m = VERSION.exec(f); if (m) out.push({ at: +m[1], ...(m[2] ? { end: 1 } : {}) }); }
    return out.sort((a, b) => b.at - a.at);
  }
  async readVersion(at) {
    if (!Number.isSafeInteger(at)) return null;
    for (const end of [0, 1]) { const data = await fs.readFile(this.versionFile({ at, end })).catch((e) => { if (e.code !== 'ENOENT') tell(this.missed = unread(this.versionFile({ at, end }), e)); return null; }); if (data) { const s = await gunzip(data, { maxOutputLength: 200_000_000 }).then(unseal).catch(tell); if (!s) tell(`${this.versionFile({ at, end })} is damaged`); return s || null; } }
    return null;
  }
  // The pictures an older state needs, noted down once: with hundreds of states nobody wants to read them all for that
  async picsOf(v, state = null) {
    const file = path.join(this.dir, 'versions', 'pics.json'), K = this.pix ||= (await readJson(file)) || {}; if (Array.isArray(K[v.at])) return K[v.at];
    const s = state || await this.readVersion(v.at); if (!s) return [];
    K[v.at] = [...new Set(s.objs.filter((o) => o.t === 'img').map((o) => o.src))]; const have = new Set((await this.versions()).map((x) => String(x.at))); for (const k in K) if (!have.has(k)) delete K[k];
    await writeWhole(file, JSON.stringify(K)).catch(tell); return K[v.at];
  }

  async close(take) {
    if (take) await this.compact(take).catch(tell);
    await this.settle(); while (this.compacting) await this.compacting; /* a copy under way writes the whole board once more */ this.closed = true; clearTimeout(this.again);
    if (this.log) await this.log.close().catch(tell); this.log = null;
  }
}
