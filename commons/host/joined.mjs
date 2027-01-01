import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LIMITS, PROTOCOL, cleanBoardName, cleanName, isHash, isId, newId, picFits } from '../app/page/shared/schema.js';
import { Away, ask, door, readLink } from './outside.mjs';
import { Bucket, HOST } from './limits.mjs';
import { isSecret, refusal } from './sift.mjs';
import { Refused, secret } from './room.mjs';
import { TYPE, look } from './pictures.mjs';
import { aside, tell, writeWhole } from './disk.mjs';

const MOST = { joined: 300, links: 20, waiting: 10, pics: 12, sends: 3 }, LINE = fileURLToPath(new URL('./join-line.mjs', import.meta.url)), ENV = Object.fromEntries(['SystemRoot', 'windir', 'TEMP', 'TMP', 'TMPDIR'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
// How the page hears why the way is closed. 4001 to 4008 mean the same as on an own board; the others are only said here.
const CODE = { version: 4005, other: 4010, odd: 4011, key: 4013, unjoined: 4014, address: 4015, big: 4016, offline: 4020, moved: 4021, tls: 4022, slow: 4023, notours: 4024, line: 4025 };
const same = (e, L) => e.board === L.board && e.at === L.at, time = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
const entry = (e) => { // one line of the list, read from the disk
  if (!e || typeof e !== 'object') return null; try { const L = readLink(`${e.at}/b/${e.board}#${e.token}`); return isId(e.id) && L.at === e.at ? { id: e.id, ...L, name: cleanBoardName(e.name), added: time(e.added), opened: time(e.opened), ...(isId(e.member) && isSecret(e.secret) ? { member: e.member, secret: e.secret } : {}) } : null; } catch (x) { if (x instanceof Away) return null; throw x; }
};

export class Joined {
  constructor({ data, log = () => {}, isHost, own, licence = () => false }) { Object.assign(this, { data, log, isHost, own, licence, file: path.join(data, 'joined.json'), list: [], links: new Set(), sessions: new Map(), flows: new WeakMap(), ending: new Set() }); }
  // What one board may cost, kept over a new connection: bytes their messages bring, and how often its program is started (a host that hangs up each time)
  costs(e) { let b = this.flows.get(e); if (!b) this.flows.set(e, b = { flow: new Bucket(5_000_000, 20_000_000), starts: new Bucket(0.1, 10) }); return b; }
  // A file that is there and can't be read is never written over: until the next start nothing can be joined then. A damaged one is kept beside it.
  async start() { try { await this.load(); } catch (e) { tell(e); this.shut = true; this.list = []; } } // the own boards open all the same
  async load() {
    let hurt = false;
    for (const f of [this.file, this.file.replace(/json$/, 'prev.json')]) {
      let b; try { b = await fs.readFile(f); } catch (e) { if (e.code === 'ENOENT') continue; tell(e); this.shut = true; return; }
      let v = null; try { v = JSON.parse(b.toString('utf8')); } catch { /* said below, without its words: there are secrets in it */ }
      if (Array.isArray(v?.joined)) { this.list = v.joined.map(entry).filter(Boolean); if (this.list.length < v.joined.length) { this.log(`${path.basename(f)}: ${v.joined.length - this.list.length} joined boards in it make no sense and are left out`); if (!(await aside(this.data, path.basename(f), b))) this.shut = true; } return; }
      this.log(`${path.basename(f)} is damaged`); hurt = true; if (!(await aside(this.data, path.basename(f), b))) { this.shut = true; return; }
    }
    if (hurt) this.log('the list of joined boards is lost; the damaged file is kept beside it');
  }
  // One is written and one waits; the one that waits takes the list as it is when its turn comes
  save() {
    if (this.shut) return Promise.reject(new Refused('unread')); clearTimeout(this.later); this.later = 0;
    return this.next ||= (async () => { await this.writing?.catch(() => {}); this.next = null; await (this.writing = this.write()); })(); // who waits for the one before has its error
  }
  async write() { const s = JSON.stringify({ format: 1, joined: this.list }, null, 1); await writeWhole(this.file, s); await writeWhole(this.file.replace(/json$/, 'prev.json'), s); }
  soon() { if (!this.later && !this.shut) this.later = setTimeout(() => this.save().catch(unsaved), 3000); } // for what they can change as often as they like
  get(id) { return this.list.find((e) => e.id === id) || null; }
  shown() { return this.list.map(({ id, name, at, added, opened }) => ({ id, name, at: new URL(at).host, added, opened: opened || 0 })); }

  // A pasted link. into: the joined board it is the new link of; anew: a board of its own, even if one with the same number is there.
  async add({ link, into, anew }) {
    if (this.shut) throw new Refused('unread'); const L = readLink(link), mine = await this.own(L); if (mine) return { own: mine === true ? '' : mine };
    const old = into === undefined ? null : this.get(into); if (into !== undefined && !old) throw new Refused('unjoined'); if (old && old.board !== L.board) throw new Away('another');
    await door(L.at, L.board, L.token); let e = old || this.list.find((x) => same(x, L)); const twin = e || anew ? null : this.list.find((x) => x.board === L.board);
    if (twin) return { twin: twin.id, name: twin.name, was: new URL(twin.at).host, at: new URL(L.at).host };
    if (!e) { if (this.list.length >= MOST.joined) throw new Refused('full'); e = { id: newId(), name: '', added: Date.now(), opened: 0 }; this.list.push(e); }
    if (old && !same(e, L)) for (const l of [...this.links]) if (l.e === e) l.end('offline'); Object.assign(e, L); await this.save(); return { id: e.id };
  }
  async remove(id) { const e = this.get(id); if (!e) throw new Refused('unjoined'); if (this.shut) throw new Refused('unread'); this.list = this.list.filter((x) => x !== e); for (const l of [...this.links]) if (l.e === e) l.end('unjoined'); await this.save(); }
  link(id) { const e = this.get(id); if (!e) throw new Refused('unjoined'); return { link: `${e.at}/b/${e.board}#${e.token}`, at: e.at, board: e.board }; }
  async door(id) { const e = this.get(id); if (!e) throw new Refused('unjoined'); return door(e.at, e.board, e.token); }

  // ---- /api/host/joined/..., asked for with the host key (server.mjs has looked at it)
  async hosts(q, a, [id, act], { json, small }) {
    const post = q.method === 'POST'; if (!id) return json(a, 200, post ? await this.add(await small()) : { joined: this.shown() });
    if (act === 'remove' && post) { await this.remove(id); return json(a, 200, { ok: true }); } if (act === 'link' && !post) return json(a, 200, this.link(id)); if (act === 'door' && post) return json(a, 200, { ...(await this.door(id)), ...(await this.licence() ? { licence: 1 } : {}) });
    return json(a, 404, { why: 'none' });
  }
  // ---- /api/j/<id>/..., asked for with the session of a live connection, as on an own board
  async guest(q, a, [id, what, arg], json) {
    const l = this.sessions.get(q.headers['x-session']); if (!l || l.gone || l.e.id !== id) return json(a, 403, { why: 'session' }); const get = q.method === 'GET';
    try {
      if (get && ['all', 'gone', 'acts'].includes(what)) {
        const r = await l.get(what !== 'all' && /^\d{1,6}$/.test(arg || '') ? `${what}/${arg}` : what); if (r.code) return no(a, r, json);
        if (r.why) { if (what === 'all' || l.gone) await wait(300); return json(a, 502, { why: r.why }); } // the live connection says why it ends; this answer comes after it, so the page doesn't take it for a lost line
        const b = Buffer.from(r.body); a.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': b.length }); return a.end(b);
      }
      if (get && what === 'pic' && isHash(arg)) return await l.picture(a, arg, json); if (!get && q.method === 'POST' && what === 'pic') return await l.send(q, a, json);
    } catch (e) { if (!(e instanceof Away)) throw e; if (l.gone) await wait(300); if (!a.headersSent) json(a, 502, { why: e.why }); return undefined; }
    return json(a, 404, { why: 'none' });
  }

  // ---- live connections
  enter(ws) {
    const waiting = [...this.links].filter((l) => !l.e); if (waiting.length >= MOST.waiting) waiting[0].end('busy'); this.links.add(new Link(ws, this));
  }
  pulse() { for (const l of this.links) l.pulse(); }
  async stop() { for (const l of [...this.links]) l.end('offline'); await Promise.all(this.ending); if (this.later) this.save().catch(() => {}); while (this.next || this.writing) { const w = this.next || this.writing; await w.catch(tell); if (w === this.writing) this.writing = null; } }
}

// The page on one side, join-line.mjs on the other. What comes from there is already built new; here it is only passed on, not faster than this PC can take.
class Link {
  constructor(page, desk) {
    Object.assign(this, { page, desk, gone: false, alive: true, quiet: 0, n: 0, asked: new Map(), runs: new Set(), pics: 0, sends: 0 }); this.ended = new Promise((r) => { this.done = r; });
    this.late = setTimeout(() => this.end('key'), HOST.helloMs);
    page.on('message', (d, binary) => { this.alive = true; if (this.gone) return; let m = null; try { m = binary ? null : JSON.parse(d.toString('utf8')); } catch { /* said in the next line */ } if (!m || typeof m !== 'object' || typeof m.t !== 'string') return this.end('bad'); if (this.child) this.tell({ t: 'out', m }); else if (m.t === 'hello') this.hello(m); else this.end('key'); });
    page.on('pong', () => { this.alive = true; }); page.on('close', () => this.over()); page.on('error', () => {}); // 'close' follows
  }
  hello(m) {
    if (!this.desk.isHost(m.key)) return this.end('key'); clearTimeout(this.late); if (m.v !== PROTOCOL) return this.end('version');
    if ([...this.desk.links].filter((l) => l.e).length >= MOST.links) return this.end('busy'); const e = this.e = this.desk.get(m.board); if (!e) return this.end('unjoined');
    const { flow, starts } = this.desk.costs(e); if (starts.take(1)) return this.end('offline'); this.to = { at: e.at, board: e.board }; this.flow = flow; this.agent = new (e.at.startsWith('https:') ? https : http).Agent({ keepAlive: true, maxSockets: 6 }); // to: a new address in the list is for the next connection
    const c = this.child = fork(LINE, [], { execArgv: ['--max-old-space-size=512'], env: ENV, serialization: 'advanced', windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }); let said = '';
    c.stderr.on('data', (d) => { said = (said + d).slice(-20_000); }); c.on('message', (x) => this.hear(x)); c.on('error', (x) => { this.desk.log(`a joined board: ${x.code || x.message}`); if (!c.pid) { this.end('line'); this.done(); } });
    c.on('exit', (code, sign) => { this.done(); if (this.gone) return; this.desk.log(`a joined board: its program ended (${sign || code}) ${/^.*(?:Error|FATAL).*$/m.exec(said)?.[0].slice(0, 300) || ''}`); this.end('odd'); }); // what they sent was too much for it
    this.quiet = -10; this.beat = setInterval(() => { if (this.quiet++ < 4) this.tell({ t: 'beat' }); else { this.desk.log(`a joined board: ${this.up ? 'reading it took too long' : 'its program did not start in time'}`); this.end(this.up ? 'odd' : 'line'); c.kill(); } }, 3000); // from -10: a slow PC has more time to start it
    this.tell({ t: 'start', ...this.to, hello: { t: 'hello', v: PROTOCOL, board: e.board, token: e.token, member: e.member, secret: e.secret, pass: typeof m.pass === 'string' ? m.pass.slice(0, 200) : undefined, name: cleanName(m.name) || 'Guest', color: Number.isInteger(m.color) ? m.color : 0 } }); return undefined;
  }
  tell(m) { if (this.child.connected) this.child.send(m, () => {}); } // that it is gone is said by 'exit'
  hear(m) {
    this.quiet = 0; this.up = true; if (this.gone) return; const { e, desk } = this;
    if (m.t === 'say') { this.say(m.s); const n = m.s.length; this.flow.left -= n + 2000; const ms = this.flow.take(0); if (ms) setTimeout(() => this.tell({ t: 'took', n }), Math.min(ms, 4000)); else this.tell({ t: 'took', n }); } // 2000: a message costs something, however short
    else if (m.t === 'in') {
      this.session = secret(); this.theirs = m.session; desk.sessions.set(this.session, this); e.name = m.name; e.opened = Date.now(); if (m.secret) { e.member = m.me; e.secret = m.secret; desk.save().catch(unsaved); } else desk.soon();
      this.say(JSON.stringify({ ...m.m, session: this.session, board: { ...m.m.board, id: e.id } }));
    } else if (m.t === 'name') { if (m.name !== e.name) { e.name = m.name; desk.soon(); } } else if (m.t === 'got') { this.asked.get(m.n)?.(m); this.asked.delete(m.n); }
    else if (m.t === 'end') { if (m.odd) desk.log(`a joined board sent something that is not a board (${m.odd})`); this.end(m.why, m.code); }
  }
  say(s) { if (this.gone || this.page.readyState !== 1) return; if (this.page.bufferedAmount > HOST.behind * 2) { this.end('slow'); return; } this.page.send(s); }

  // ---- what goes over http. The lists are read over there, pictures pass through here: they are only looked at, never taken apart
  get(what) { if (this.gone) return Promise.resolve({ why: 'offline' }); const n = ++this.n; return new Promise((r) => { this.asked.set(n, r); this.tell({ t: 'get', n, what }); }); }
  ask(what, o) { return ask(this.to.at, `/api/b/${this.to.board}/${what}`, { session: this.theirs, agent: this.agent, runs: this.runs, ...o }); }
  async picture(a, hash, json) {
    if (this.pics >= MOST.pics) return json(a, 429, { why: 'wait', ms: 800 }); this.pics++;
    try {
      const r = await this.ask('pic/' + hash, { max: LIMITS.imageBytes, ms: 30_000 }); if (r.status !== 200) return no(a, refusal(r), json); const info = look(r.body);
      if (!info || !picFits(info.w, info.h) || crypto.createHash('sha256').update(r.body).digest('hex') !== hash) return json(a, 404, { why: 'picture' });
      a.writeHead(200, { 'Content-Type': TYPE[info.ext], 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Length': r.body.length, 'Content-Security-Policy': "default-src 'none'; sandbox" }); return a.end(r.body);
    } finally { this.pics--; }
  }
  async send(q, a, json) {
    const size = +q.headers['content-length']; if (!(size > 0) || size > LIMITS.imageBytes) throw new Refused('big'); if (this.sends >= MOST.sends) return json(a, 429, { why: 'wait', ms: 1500 }); this.sends++; const sum = crypto.createHash('sha256'), head = []; let n = 0;
    q.on('data', (c) => { sum.update(c); if (n < 2_000_000) head.push(c); n += c.length; });
    try {
      let r; try { r = await this.ask('pic', { method: 'POST', size, ms: 60_000, feed: q }); } catch (e) { if (!(e instanceof Away) || this.gone || q.destroyed && !q.complete) throw e; r = null; } // the line broke while the board is still here: their no can get lost like that, so the page tries again
      await rest(q); if (!r) return json(a, 429, { why: 'wait', ms: 2000 }); if (r.status !== 200) return no(a, refusal(r), json);
      let m = null; try { m = JSON.parse(r.body.toString('utf8')); } catch { /* said in the next line */ } const info = look(Buffer.concat(head)); if (!info || n !== size || m?.src !== sum.digest('hex')) { this.desk.log('a joined board sent something that is not a board (picture)'); this.end('odd'); return json(a, 502, { why: 'odd' }); }
      return json(a, 200, { src: m.src, w: info.w, h: info.h });
    } finally { this.sends--; }
  }

  // ---- the end
  pulse() { if (!this.alive) { this.page.terminate(); return; } this.alive = false; if (this.page.readyState === 1) this.page.ping(); }
  end(why, code = CODE[why] || { busy: 4003, bad: 1003 }[why] || CODE.offline) {
    if (this.gone) return; if (this.page.readyState === 1) { this.page.send(JSON.stringify({ t: 'bye', why })); this.page.close(code, why); } const w = this.page; setTimeout(() => { if (w.readyState !== 3) w.terminate(); }, 3000).unref(); this.over();
  }
  over() {
    if (this.gone) return; this.gone = true; clearTimeout(this.late); clearInterval(this.beat); this.desk.links.delete(this); if (this.session) this.desk.sessions.delete(this.session);
    for (const r of this.asked.values()) r({ why: 'offline' }); this.asked.clear(); for (const end of [...this.runs]) end(new Away('offline')); this.agent?.destroy(); const c = this.child; if (!c) { this.done(); return; }
    this.desk.ending.add(this.ended); this.ended.then(() => this.desk.ending.delete(this.ended)); this.tell({ t: 'end' }); const k = setTimeout(() => c.kill(), 2500); c.on('exit', () => clearTimeout(k));
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), no = (a, { code, ...r }, json) => json(a, code, r), unsaved = (x) => { if (!(x instanceof Refused)) tell(x); };
// Reads what is left of an upload, so that the answer reaches the page and not a broken line
const rest = (q) => new Promise((r) => { if (q.complete || q.destroyed) { r(); return; } const t = setTimeout(r, 20_000), f = () => { clearTimeout(t); r(); }; q.once('end', f); q.once('close', f); q.resume(); });
