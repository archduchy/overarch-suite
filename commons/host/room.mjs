/* One board while it is open. This is the only place that decides: every edit is checked here, gets the next number, goes
   to the disk and to everybody, in that order. Nobody's browser is believed. */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { ANON, EVERYONE, LIMITS, TYPES, runWeight, allMay, apply, cleanMay, cleanName, cleanObject, cleanProps, cleanText, depth, depthOf, follows, isId, isSpot, isTalk, newId, tooDeep, tooMany, weight } from '../app/page/shared/schema.js';
import { Bucket, HOST, RATES, buckets } from './limits.mjs';
import { KEEP, Store } from './store.mjs';
import { pack, unpack } from './pack.mjs';
import { Erased, NOBODY, finish } from './erase.mjs';
import { aside, freeBytes, miss, readJson, swap, tell, unread, writeWhole } from './disk.mjs';

const gzip = promisify(zlib.gzip);
export const HOST_ID = 'the-host';
export const ROLES = ['view', 'comment', 'edit', 'host'];
export const secret = () => crypto.randomBytes(24).toString('base64url');
export const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const same = (a, b) => { const x = Buffer.from(hash(a)), y = Buffer.from(hash(b)); return crypto.timingSafeEqual(x, y); };
const RING_BYTES = 4_000_000, SEQS = 40, PAST = 20, PASS_MS = 72 * 3600_000;
// What was taken away and who changed what: up to `keep` stays however old it is, up to `most` for 90 days.
const hidden = (h) => h.tx.length + runWeight(h.rt); // what a hidden text takes up
const BIN = { keep: { batches: 400, weight: 5_000_000 }, most: { batches: 5000, weight: 20_000_000 } }, ACTS = { keep: 500, most: 20_000 }, PAGE = 500, PRINTS = 200, FRESH = 600_000; // PRINTS: how many words after an @ are compared with erased names in one edit, and each counts as 10 steps of whoever sends it; FRESH: how long a picture counts as just sent
const n2 = (v, max = LIMITS.coord) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? Math.round(v * 100) / 100 : null);

export class Refused extends Error {}
// Presenter's notes on frames are for those who may edit. Everybody else gets the same edits and the same board without them.
const mayNotes = (role) => role === 'edit' || role === 'host', noNotes = ({ nt, ...o }) => o;
const openOps = (ops) => (ops.some((s) => s[0] !== '-' && s[s.length - 1].nt !== undefined) ? ops.map((s) => (s[0] === '-' ? s : [...s.slice(0, -1), noNotes(s[s.length - 1])])).filter((s) => s[0] !== '=' || Object.keys(s[2]).length) : null);
const passHash = (text, salt) => crypto.scryptSync(text, salt, 32, { N: 16384 }).toString('hex');
const no = (why) => { throw new Refused(why); };

const tally = (V) => { const all = {}; for (const o of Object.values(V.v)) for (const [id, n] of Object.entries(o)) all[id] = (all[id] || 0) + n; return all; };

// What somebody shows at the door, held against door.json: {link: the role their link gives, known: the member they already are}
export function seat(door, { token, member, secret: own }) {
  const link = typeof token === 'string' && token.length > 20 && token.length < 100 ? ['edit', 'comment', 'view'].find((r) => door.links[r] && !door.shut?.includes(r) && same(door.links[r], token)) : null, M = door.members || {};
  const known = isId(member) && member !== HOST_ID && Object.hasOwn(M, member) && typeof own === 'string' && own.length < 100 && same(M[member].h, hash(own)) ? M[member] : null;
  return { link, known };
}

export class Room {
  constructor(id, dir, opts = {}) {
    this.id = id; this.dir = dir; this.opts = opts; this.limits = { ...LIMITS, ...opts.limits };
    this.objs = new Map(); this.rev = 0; this.epoch = newId(10); this.weight = 0; this.seqs = new Map(); this.trash = new Map();
    this.side = { timer: null, vote: null, priv: null, show: null, past: [], sets: [] }; this.sr = 0;
    this.hush = new Map(); this.hushed = 0; this.hands = new Map(); this.bin = []; this.binWeight = 0; this.acts = new Map(); this.passes = new Bucket(0.2, 10);
    this.ring = []; this.ringBytes = 0; this.out = []; this.peers = new Set(); this.moved = new Set(); this.crowd = buckets(RATES.guests); this.each = new Map();
    this.incoming = new Map(); this.trouble = ''; this.changed = false; this.safeRev = 0; this.pics = new Map(); this.picBytes = 0; this.joins = new Bucket(HOST.joinsPerMinute / 60, HOST.joinsPerMinute);
    this.binShut = false; this.binHurt = false; this.early = new Map(); this.uncovered = new Map(); this.doorBad = false; this.binBad = false; this.closed = false; this.sealed = false; this.small = new Set(); this.used = 0; this.newPics = new Map(); this.erased = new Erased(); // see readBin; Bad: the last try to save it failed; sealed: what this room still holds may never be written again
    this.store = new Store(dir, { onSafe: (r) => { this.safeRev = r; this.tell({ t: 'safe', r }); }, onTrouble: (why) => { this.trouble = why; this.tell({ t: 'trouble', why }); opts.log?.(`board ${id}: ${why ? 'saving failed (' + why + '), trying again' : 'saving works again'}`); }, ...opts.store });
  }

  async load() {
    await finish(this.dir, { log: this.opts.log }); this.erased = await Erased.of(this.dir); // something that was to be erased when the host ended: before anything is read
    this.store.named = (at) => !!this.door?.named?.[at];
    this.door = (await readJson(path.join(this.dir, 'door.json'))) || (await readJson(path.join(this.dir, 'door.prev.json')));
    if (!this.door) throw unread(path.join(this.dir, 'door.json'), { message: 'missing or damaged' });
    this.door.members ||= {}; this.mays = null;
    const { state, lines } = await this.store.load();
    if (state) this.take(state);
    const old = await this.readBin(); if (old) { this.bin = old.bin || []; this.binWeight = this.bin.reduce((n, b) => n + b.w, 0); this.acts = new Map(old.acts || []); } else this.binShut = true;
    const binRev = old?.r ?? this.rev; // it knows everything up to here
    for (const e of lines) {
      if (e.hush) { this.sr = e.sr; this.keepHush(e.hush[0], e.hush[1]); continue; }
      if (e.side) { this.side = { ...this.side, ...e.side }; this.sr = e.sr; if ('priv' in e.side && !e.side.priv) { this.uncoverBin(); this.dropHush(); } continue; }
      if (e.r > binRev) { const last = this.bin.at(-1); this.remember(e.v ? ANON : e.m, Date.now(), e.ops); if (this.binShut) { if (this.bin.at(-1) !== last) this.early.set(this.bin.at(-1), e.r); for (const s of e.ops) { const a = this.acts.get(s[0] === '+' ? s[1].id : s[1]); if (a) this.early.set(a, e.r); } } } else for (const s of e.ops) apply(this.objs, s);
      this.rev = e.r; this.setSeq(e.m, e.c, e.n);
    }
    for (const o of [...this.objs.values()]) if ((o.t === 'rea' && !this.objs.has(o.o)) || (o.t === 'cell' && !this.objs.has(o.o))) this.objs.delete(o.id); // what they belonged to is gone, and nobody's undo can bring it back now
    this.straighten(); this.trash.clear(); this.weigh(); this.safeRev = this.rev; this.changed = lines.length > 0; this.wakeSoon();
    for (const f of await fs.readdir(path.join(this.dir, 'pics'))) { const m = /^([0-9a-f]{64})\.(png|jpg|webp)$/.exec(f); if (m) { const size = (await fs.stat(path.join(this.dir, 'pics', f))).size; this.pics.set(m[1], { ext: m[2], size }); this.picBytes += size; } else if (/^new-.*\.tmp$/.test(f)) await fs.rm(path.join(this.dir, 'pics', f), { force: true }).catch(tell); } // half a picture from before a crash
    for (const n of this.store.notes) this.opts.log?.(`board ${this.id}: ${n}`);
    await this.lookAtDisk();
    this.beat = setInterval(() => this.tick(), 25); this.slow = setInterval(() => this.now(), 15_000);
    return this;
  }
  take(state) {
    this.objs = new Map(state.objs.map((o) => [o.id, o])); this.rev = state.rev; this.sr = state.sr || 0; this.side = { ...this.side, ...state.side }; for (const [id, h] of state.hush || []) this.keepHush(id, h);
    this.seqs = new Map(Object.entries(state.seqs || {}).map(([m, c]) => [m, new Map(Object.entries(c))]));
  }
  state() { return { format: 1, rev: this.rev, sr: this.sr, at: Date.now(), objs: [...this.objs.values()], seqs: Object.fromEntries([...this.seqs].map(([m, c]) => [m, Object.fromEntries(c)])), side: this.side, ...(this.hush.size ? { hush: [...this.hush] } : {}) }; }
  weigh() { this.weight = 0; for (const o of this.objs.values()) this.weight += weight(o); }
  async lookAtDisk() { this.lowDisk = (await freeBytes(this.dir)) < (this.opts.freeDisk ?? HOST.freeDisk); }
  async now() { // every 15 seconds
    await this.lookAtDisk(); this.trim(); if (this.binShut) await this.binBack(); if (this.closing) return;
    if (this.store.logBytes > 2_000_000 || (this.changed && Date.now() - (this.copied || 0) > 5 * 60_000)) await this.copy();
    else if (this.binBad && this.binNew && !this.trouble) await this.saveBin().catch(tell); // it failed: tried again until it works, not only with the next whole copy
  }
  // bin.json as it is on the disk, {} without one. null: it is there and can't be read, or it is damaged and no copy of it could be kept: then it may not be written over
  async readBin() {
    const f = path.join(this.dir, 'bin.json'); let data; try { data = await fs.readFile(f); } catch (e) { if (e.code === 'ENOENT') return {}; tell(unread(f, e)); return null; }
    const old = await unpack(data.toString('utf8')); if (old && typeof old === 'object') return old;
    const kept = await aside(this.dir, 'bin.json', data); tell(`board ${this.id}: bin.json is damaged: what was taken away and who changed what is not in the bin any more; ${kept ? 'a copy is kept' : 'no copy could be made, so it stays as it is'}`); this.binHurt = true; return kept ? {} : null;
  }
  // The bin couldn't be read while opening. As soon as it can be, it comes before what was taken away since. -> whether it was read
  async binBack() {
    const old = await this.readBin(); if (!old) return false; if (!this.binShut) return true;
    const had = (x) => (this.early.get(x) ?? Infinity) <= (old.r ?? -1), acts = new Map(old.acts || []); // from the log, and in the old bin already
    for (const [id, a] of this.acts) if (!had(a)) { acts.delete(id); acts.set(id, a); }
    this.bin = [...(old.bin || []).map((b) => this.uncoverIn(b, this.uncovered)), ...this.bin.filter((b) => !had(b))]; this.binWeight = this.bin.reduce((n, b) => n + b.w, 0); this.acts = acts;
    this.binShut = false; this.early.clear(); this.uncovered.clear(); this.binNew = true; this.trim(); return true;
  }
  async copy(version = false) { this.copied = Date.now(); this.changed = false; const ok = await this.store.compact(() => this.state(), { version }); if (!ok) this.changed = true; else if (this.binNew) await this.saveBin().catch(tell); return ok; }
  async saveBin() { // one after the other, each with everything there is by then
    if (this.sealed) no('busy');
    return this.binWrite = (this.binWrite || Promise.resolve()).catch(() => {}).then(async () => {
      try { if (this.binShut && !(await this.binBack())) throw new Error(`board ${this.id}: the bin is not saved, bin.json can't be read`); this.binNew = false; await writeWhole(path.join(this.dir, 'bin.json'), await pack({ r: this.rev, bin: [...this.bin], acts: [...this.acts] })); this.binBad = false; } catch (e) { this.binNew = true; this.binBad = true; throw e; }
    });
  }
  async close() {
    clearInterval(this.beat); clearInterval(this.slow); clearTimeout(this.wake); clearTimeout(this.doorTimer); this.closing = true;
    this.tick(); for (const p of [...this.peers]) p.leave(1012, 'closing');
    for (const q of this.incoming.keys()) q.destroy(); await Promise.all(this.incoming.values()); // pictures on their way hold files open in here
    await (this.doorTimer ? this.saveDoor() : this.doorWrite)?.catch(tell);
    const end = this.rev !== this.store.versionRev; if (this.changed || end) await this.copy(end ? 'end' : false); // everybody left: this state is kept
    await (this.binNew ? this.saveBin() : this.binWrite)?.catch((e) => { tell(e); this.lost = true; });
    await this.store.close(this.changed ? () => this.state() : null); if (this.store.waiting.length) this.lost = true; // lost: not everything of this board reached the disk
    this.closed = true; await (this.doorTimer || this.doorBad ? this.saveDoor() : this.doorWrite)?.catch((e) => { tell(e); this.lost = true; }); // from here on nothing of this room writes any more: the next one may be open already
  }
  get behind() { return this.trouble || (this.doorBad || this.binBad ? 'disk' : ''); } // something isn't on the disk that should be

  // ---- who may come in
  saveDoorSoon() { this.doorIn(400); }
  doorIn(ms) { if (!this.doorTimer && !this.closed) this.doorTimer = setTimeout(() => this.saveDoor().catch((e) => { tell(e); if (!this.closing) this.doorIn(5000); }), ms); }
  man(id) { return isId(id) && Object.hasOwn(this.door.members, id) ? this.door.members[id] : null; }
  may(k) { return (this.mays ||= allMay(this.door.may))[k]; }
  boss(p) { return p.role === 'host' || (p.role === 'edit' && !!this.man(p.member)?.co); } // the host and the co-hosts
  leads(p) { return this.boss(p) || (p.role === 'edit' && this.may('lead') === 'edit'); }
  setMay(raw) { const m = cleanMay(raw); if (!m) no('bad'); this.door.may = { ...allMay(this.door.may), ...m }; this.mays = null; this.saveDoorNow(); this.tell({ t: 'may', may: allMay(this.door.may) }); }
  // Host and co-hosts change what others may do. `by` is who asks: a co-host only ever reaches ordinary guests.
  people(by, m) {
    const host = by.role === 'host', w = this.man(m.id); if (!this.boss(by)) no('view');
    if (m.t === 'may') return this.setMay(m.set);
    if (m.t === 'co' && !host) no('view');
    if (!w || m.id === HOST_ID) no('who');
    if (!host && (w.co || w.gone || m.id === by.member)) no('view');
    if (m.t === 'co') { if (!this.setCo(m.id, !!m.on)) no('who'); }
    else if (m.t === 'role') { if (!this.setRole(m.id, m.role)) no('bad'); }
    else if (m.t === 'remove') { if (w.ban) no('who'); this.remove(m.id, host ? 1 : 2); }
    else if (m.t === 'back') { if (!w.ban || (!host && w.ban !== 2)) no(w.ban ? 'view' : 'who'); this.letBack(m.id); } // whom the host sent away, only the host lets back
  }
  setCo(id, on) { // only an editor can be made co-host; taking it back leaves an editor
    const m = this.man(id); if (!m || id === HOST_ID || (on && (m.role !== 'edit' || m.ban || m.gone))) return false;
    if (on) m.co = 1; else delete m.co; m.set = 1; this.saveDoorNow(); this.sayRole(id); return true;
  }
  sayRole(id) { const m = this.door.members[id]; for (const p of this.peers) if (p.member === id) { p.role = m.role; p.send({ t: 'role', role: m.role, co: m.co ? 1 : 0 }); } this.who(); }
  noCoHosts() { for (const [id, m] of Object.entries(this.door.members)) if (m.co) { delete m.co; this.sayRole(id); } }
  saveDoorNow() { this.saveDoor().catch((e) => { tell(e); this.saveDoorSoon(); }); } // who may come in, and as what: not a moment later
  async saveDoor() {
    clearTimeout(this.doorTimer); this.doorTimer = null; if (this.sealed) no('busy');
    this.doorWrite = (this.doorWrite || Promise.resolve()).catch(() => {}).then(async () => { const s = JSON.stringify(this.door, null, 1); try { await writeWhole(path.join(this.dir, 'door.json'), s); await writeWhole(path.join(this.dir, 'door.prev.json'), s); this.doorBad = false; } catch (e) { this.doorBad = true; throw e; } });
    return this.doorWrite;
  }
  // -> {id, role, secret (only when new)}; throws Refused
  admit({ host, token, member, secret: own, name, color, pass }) {
    const M = this.door.members; name = cleanName(name); color = Number.isInteger(color) && color >= 0 && color < 12 ? color : 0;
    if (host) { const m = M[HOST_ID] ||= { role: 'host', name: 'Host', color: 0 }; if (name) m.name = name; if (Number.isInteger(color)) m.color = color; const was = m.seen || 0; m.seen = Date.now(); this.saveDoorSoon(); return { id: HOST_ID, role: 'host', was }; }
    const { link, known } = seat(this.door, { token, member, secret: own });
    if (known && known.ban) no('removed');
    const P = this.door.pass; let opened = 0;
    if (P && (known || link) && !(known && known.pw === P.id && Date.now() - known.pwAt < PASS_MS)) {
      if (typeof pass !== 'string' || !pass || pass.length > 200) no('pass');
      if (this.passes.take(1)) no('busy');
      if (!same(P.h, passHash(pass, P.s))) no('wrongpass');
      opened = Date.now();
    }
    if (known) {
      if (opened) { known.pw = P.id; known.pwAt = opened; }
      if (link && !known.set && ROLES.indexOf(link) > ROLES.indexOf(known.role)) known.role = link;
      if (name && this.nameOk(member, name)) known.name = name; const was = known.seen || 0; known.color = color; known.seen = Date.now(); this.saveDoorSoon();
      return { id: member, role: known.role, was };
    }
    if (!link) no('link');
    if (this.joins.take(1)) no('busy');
    this.makeRoomForMembers();
    const id = newId(10), s = secret();
    const again = isId(member) && this.erased.who.has(member); // their seat is gone, but the browser still shows whose it was
    M[id] = { h: hash(s), role: link, name: again ? NOBODY : name || 'Guest', ...(again ? { ask: 1, of: member } : {}), color, seen: Date.now(), ...(opened ? { pw: P.id, pwAt: opened } : {}) }; this.saveDoorSoon();
    return { id, role: link, secret: s };
  }
  // Somebody's name or colour. own: typed in by themselves just now. Pages also say the name they know by themselves: after it was erased that doesn't count until they have typed one (ask: 1 they are to be asked, 2 they have), and the erased one never does
  nameOk(id, s) { const w = this.man(id); return !w.ask || (w.ask === 2 && !this.erased.is(id, s) && !(w.of && this.erased.is(w.of, s))); } // of: the seat they had when it was erased
  callMe(id, m) {
    const w = this.man(id), s = cleanName(m.name); if (!w || !s) return; if (Number.isInteger(m.color) && m.color >= 0 && m.color < 12) w.color = m.color;
    if (m.own === 1 || this.nameOk(id, s)) { w.name = s; if (w.ask) w.ask = 2; if (m.own === 1 && !this.sealed && [id, w.of].filter((i) => i && this.erased.again(i, s)).length) this.saveErased(); } this.saveDoorSoon(); this.who();
  }
  saveErased() { this.erasedWrite = (this.erasedWrite || Promise.resolve()).then(() => this.erased.save(this.dir)).catch(tell); } // not written: only their own name stays taken out of their texts a little longer
  makeRoomForMembers() { // names that never did anything make way first; nobody who is here now does
    const M = this.door.members, ids = Object.keys(M); if (ids.length < HOST.members) return;
    const here = new Set([...this.peers].map((p) => p.member));
    const worth = (m) => (m.co ? 2 : m.did || m.ban ? 1 : 0), idle = ids.filter((i) => i !== HOST_ID && !here.has(i)).sort((a, b) => worth(M[a]) - worth(M[b]) || M[a].seen - M[b].seen);
    if (!idle.length) no('busy');
    for (const i of idle.slice(0, 20)) { delete M[i]; this.seqs.delete(i); }
  }
  // A password on top of the links. A new one, or none, sends all guests back to the door.
  setPass(text) {
    const v = typeof text === 'string' ? text.trim().slice(0, 200) : ''; if (v) { const s = secret(); this.door.pass = { id: newId(8), s, h: passHash(v, s) }; } else delete this.door.pass;
    this.saveDoorNow(); if (v) for (const p of [...this.peers]) if (p.member !== HOST_ID) p.leave(4006, 'pass');
  }
  shutLinks(list) { this.door.shut = ['edit', 'comment', 'view'].filter((r) => Array.isArray(list) && list.includes(r)); this.saveDoorNow(); }
  remove(id, by = 1) { // by: 1 the host, 2 a co-host. The links change with it, or he comes straight back as somebody else
    const m = this.man(id); if (!m || id === HOST_ID) return false;
    m.ban = by; delete m.co; this.fresh();
    for (const p of [...this.peers]) if (p.member === id) p.leave(4002, 'removed');
    this.who(); return true;
  }
  letBack(id) { const m = this.man(id); if (!m) return false; delete m.ban; this.saveDoorNow(); this.who(); return true; }
  fresh() { for (const r of ['edit', 'comment', 'view']) this.door.links[r] = secret(); this.saveDoorNow(); }
  newLinks() { this.noCoHosts(); this.fresh(); }
  everyoneAgain() { // all links new, and nobody known any more
    this.newLinks(); const M = this.door.members, h = M[HOST_ID]; this.door.members = {}; if (h) this.door.members[HOST_ID] = h;
    for (const [i, m] of Object.entries(M)) if (m.did && i !== HOST_ID) this.door.members[i] = { ...m, h: '-', gone: 1 }; // the names on their notes stay
    for (const p of [...this.peers]) if (p.member !== HOST_ID) p.leave(4001, 'link');
    this.who();
  }
  setRole(id, role) {
    const m = this.man(id); if (!m || id === HOST_ID || !['view', 'comment', 'edit'].includes(role)) return false;
    m.role = role; m.set = 1; if (role !== 'edit') delete m.co; this.saveDoorNow(); this.sayRole(id); return true;
  }
  members() { const here = new Set([...this.peers].filter((p) => p.sub).map((p) => p.member)); return Object.entries(this.door.members).map(([id, m]) => ({ id, name: m.name, color: m.color, role: m.role, here: here.has(id), ...(m.co ? { co: 1 } : {}), ...(this.hands.has(id) ? { hand: this.hands.get(id) } : {}), ...(m.ban ? { ban: m.ban === 2 ? 2 : 1 } : {}) })).filter((m) => m.here || m.ban || m.id === HOST_ID || this.door.members[m.id].did); }
  who() { this.whoSoon = true; }

  // ---- edits
  seq(member, c) { return this.seqs.get(member)?.get(c) || 0; }
  setSeq(member, c, n) {
    let s = this.seqs.get(member); if (!s) this.seqs.set(member, s = new Map());
    s.delete(c); s.set(c, n); if (s.size > SEQS) s.delete(s.keys().next().value);
  }
  // Checks a whole edit against the board as it is now, without changing anything. Gives the steps as they will count.
  // back: things out of the bin, just as they were.
  judge(member, role, raw, back = false, most = { n: PRINTS }) {
    if (!Array.isArray(raw) || !raw.length || raw.length > LIMITS.opsPerEdit) no('bad');
    if (role === 'view') no('view');
    const host = role === 'host', talkOnly = role === 'comment', work = new Map(), steps = [], L = this.limits, hide = [], priv = this.side.priv;
    const get = (id) => (work.has(id) ? work.get(id) : this.objs.get(id));
    const lockOk = this.may('lock') || this.boss({ member, role }); let count = this.objs.size, load = this.weight, threads = null, binned = null, erased = false; const names = { most }, placed = new Set(), hung = new Set();
    const mine = (o) => host || o.by === member;
    const put = (id, was, o) => { load += (o ? weight(o) : 0) - (was ? weight(was) : 0); count += (o ? 1 : 0) - (was ? 1 : 0); work.set(id, o); };
    for (const s of raw) {
      if (!Array.isArray(s)) no('bad');
      if (s[0] === '+') {
        let o = cleanObject(s[1]); if (!o) no('bad'); if (this.erased.ids.has(o.id)) { erased = true; continue; } // gone for good: no undo and no old page brings it back
        o = this.erased.unname(o, this.door.members, o, names);
        if (talkOnly && !isTalk(o.t)) no('view');
        const covered = o.pv; delete o.pv; if (o.t === 'cell') { const T = get(o.o); if (!T || T.t !== 'tab') continue; if (T.lk && !(host && T.lk === 2)) no('locked'); }
        const there = get(o.id);
        if (there) { // for a table's cell or the settings: a change; for anything else: it is there already
          if (!isSpot(o.t) || there.t !== o.t) continue;
          const p = cleanProps(o.t, Object.fromEntries(Object.entries(s[1]).filter(([k]) => !['id', 't', 'by', 'at', 'o', 'r', 'c'].includes(k)))); if (!p) continue;
          put(o.id, there, { ...there, ...p }); steps.push(['=', o.id, p]); continue;
        }
        const old = this.trash.get(o.id);
        if (isTalk(o.t) && old) no('gone');
        if (o.t === 'rea' && !this.may('react')) no('may');
        if (o.t === 'msg' && get(o.th)?.t !== 'cmt') continue; // its comment is gone
        if (o.t === 'img' && !this.pics.has(o.src)) no('picture');
        if (o.lk === 2 && !host) no('locked');
        if (o.lk && !lockOk && !back) o.lk = 0;
        if (!back || !o.by || !o.at) { const nameless = (this.veil && !isTalk(o.t)) || (o.by === ANON && !old && (binned ||= new Set(this.bin.flatMap((b) => b.objs.filter((x) => x.by === ANON).map((x) => x.id)))).has(o.id)); o.by = old ? old.by : nameless ? ANON : member; o.at = old ? old.at : Date.now(); }
        // A hidden note that was taken away comes back: whoever brings it back doesn't have its text, but the host does
        const held = o.t === 'note' ? hide.findLast((h) => h[0] === o.id)?.[1] || this.hush.get(o.id) : null;
        if (held && held.m !== member) { o.tx = ''; delete o.rt; o.pv = 1; }
        else if (covered && !o.tx && old?.tx) { o.tx = old.tx; if (old.rt?.length) o.rt = old.rt; }
        if (priv && o.t === 'note' && o.tx) { hide.push([o.id, { m: member, tx: o.tx, ...(o.rt ? { rt: o.rt } : {}) }]); o.tx = ''; delete o.rt; o.pv = 1; }
        put(o.id, null, o); steps.push(['+', o]); if (o.f || o.t === 'frame' || o.t === 'kan') placed.add(o.id); if (o.t === 'node' && o.p) hung.add(o.id);
      } else if (s[0] === '=') {
        if (!isId(s[1])) no('bad');
        const was = get(s[1]); if (!was) continue; // somebody took it away: gone stays gone
        let p = cleanProps(was.t, s[2]); if (!p) no('bad'); p = this.erased.unname(p, this.door.members, was, names);
        delete p.pv; if (!Object.keys(p).length) continue;
        if (isTalk(was.t)) {
          if (was.t === 'rea') no('author');
          if (!mine(was) && ('tx' in p || 'th' in p || (talkOnly && ('x' in p || 'y' in p || 'o' in p)))) no('author');
          if (was.t === 'msg') delete p.th;
          if (!Object.keys(p).length) continue;
        } else {
          if (talkOnly) no('view');
          if (!host && (was.lk === 2 || p.lk === 2)) no('locked');
          if (!host && was.lk === 1 && p.lk !== 0) no('locked');
          if (!lockOk && 'lk' in p && p.lk !== was.lk) no('may');
          if (was.t === 'img' && p.src && !this.pics.has(p.src)) no('picture');
          if (was.t === 'cell') { const T = get(was.o); if (T && T.lk && !(host && T.lk === 2)) no('locked'); }
          if (was.t === 'note' && ('tx' in p || 'rt' in p)) {
            const held = hide.findLast((h) => h[0] === was.id)?.[1] || this.hush.get(was.id);
            if (was.pv && held && held.m !== member) no('private');
            if (priv) { const tx = p.tx ?? held?.tx ?? was.tx, rt = p.rt ?? ('tx' in p ? [] : held?.rt); hide.push([was.id, { m: member, tx, ...(rt?.length ? { rt } : {}) }]); p.tx = ''; p.rt = []; p.pv = 1; }
            else if (was.pv) p.pv = 0;
          }
          if ('tx' in p && !('rt' in p) && was.rt?.length) p.rt = []; // parts of a text belong to that text
        }
        const is = { ...was, ...p }; if (is.t === 'tab' && ('cl' in p || 'rw' in p) && tooMany(is)) no('full');
        put(was.id, was, is); steps.push(['=', was.id, p]); if (p.f && p.f !== was.f) placed.add(was.id); if (was.t === 'node' && p.p) hung.add(was.id);
      } else if (s[0] === '-') {
        if (!isId(s[1])) no('bad');
        const was = get(s[1]); if (!was) continue;
        if (isTalk(was.t)) {
          if (!mine(was)) no('author');
        } else {
          if (talkOnly) no('view');
          if (!host && was.lk) no('locked');
        }
        put(was.id, was, null); steps.push(['-', was.id]);
        if (was.t === 'cmt') { // its answers go with it
          if (!threads) { threads = new Map(); for (const o of this.objs.values()) if (o.t === 'msg') { if (!threads.has(o.th)) threads.set(o.th, []); threads.get(o.th).push(o.id); } }
          for (const id of threads.get(was.id) || []) { const m = get(id); if (m) { put(id, m, null); steps.push(['-', id]); } }
        }
        if (was.t === 'tab') for (const o of this.objs.values()) if (o.t === 'cell' && o.o === was.id && get(o.id)) { put(o.id, o, null); steps.push(['-', o.id]); }
      } else no('bad');
    }
    if (erased && !steps.length) no('gone');
    if (placed.size) this.checkPlaces(placed, work, get);
    if (hung.size) { const now = []; for (const o of this.objs.values()) if (o.t === 'node' && !work.has(o.id)) now.push(o); for (const o of work.values()) if (o) now.push(o); if (tooDeep(now, hung).length) no('deep'); } // the page cuts longer chains too, see mind.js
    const share = host ? 1 : L.guestShare;
    if ((count > this.objs.size && count > L.objects * share) || (load > this.weight && load > L.weight * share)) no('full');
    if (hide.length && this.hushed + hide.reduce((n, h) => n + hidden(h[1]), 0) > 2_000_000) no('full');
    return { steps, load, hide };
  }
  // Nothing may lie in itself, not even around corners, and frames only so deep in one another
  checkPlaces(placed, work, get) {
    let below = null; const down = (id) => 1 + Math.max(0, ...(below.get(id) || []).map(down));
    for (const id of placed) { const o = get(id); if (!o) continue; const n = depth(get, o); if (n === Infinity) no('ring'); if (n > depthOf(o.t)) no('deep'); }
    for (const id of placed) {
      const o = get(id); if (o?.t !== 'frame') continue;
      if (!below) { below = new Map(); const see = (x) => { if (x?.t === 'frame' && x.f) { if (!below.has(x.f)) below.set(x.f, []); below.get(x.f).push(x.id); } }; for (const x of this.objs.values()) if (!work.has(x.id)) see(x); for (const x of work.values()) see(x); for (const l of below.values()) if (l.some((x) => depth(get, get(x)) === Infinity)) no('ring'); }
      if (depth(get, o) + down(id) > LIMITS.frameDepth) no('deep');
    }
  }
  straighten() { for (const o of [...this.objs.values()]) if (o.f && depth((id) => this.objs.get(id), o) > depthOf(o.t)) this.objs.set(o.id, { ...o, f: '' }); for (const id of tooDeep(this.objs.values())) this.objs.set(id, { ...this.objs.get(id), p: '' }); } // out of files: rings and too deep ones come loose
  edit(peer, c, n, raw) {
    if (!isId(c) || !Number.isSafeInteger(n) || n < 1) no('bad');
    if (n <= this.seq(peer.member, c)) { peer.send({ t: 'had', c, n }); return; } // sent again after a lost connection
    let j;
    try {
      if (peer.role !== 'host' && Array.isArray(raw)) for (const s of raw) if (Array.isArray(s) && [s[1], s[2]].some((o) => Array.isArray(o?.mn) && o.mn.includes(EVERYONE)) && this.bucket(peer.member, 'all').take(1)) no('busy'); // calling everybody: not all the time
      if (this.lowDisk && peer.role !== 'host') no('disk');
      if (this.store.waitingBytes > 40_000_000) no('disk');
      const n = { n: PRINTS }; try { j = this.judge(peer.member, peer.role, raw, false, n); } finally { if (n.n < PRINTS) this.bucket(peer.member).steps.owe((PRINTS - Math.max(0, n.n)) * 10); } // also when it is refused
    } catch (e) { if (!(e instanceof Refused)) throw e; this.setSeq(peer.member, c, n); peer.send({ t: 'no', c, n, why: e.message }); return; }
    this.accept(peer, j, c, n);
  }
  accept(peer, j, c, n) {
    if (j.hide.length) { // the text goes to the disk and to its writer, everybody else gets an empty note
      for (const [id, h] of j.hide) { this.keepHush(id, h); this.store.add({ r: this.rev, sr: ++this.sr, hush: [id, h] }); }
      const l = Object.fromEntries(j.hide.map(([id, h]) => [id, { tx: h.tx, rt: h.rt || [] }])); this.tick(); for (const p of this.peers) if (p.sub && p.member === peer.member) p.send({ t: 'hush', l });
    }
    this.commit(peer.member, c, n, j.steps, j.load);
  }
  keepHush(id, h) { const was = this.hush.get(id); if (was) this.hushed -= hidden(was); this.hush.set(id, h); this.hushed += hidden(h); }
  dropHush() { this.hush.clear(); this.hushed = 0; }
  hostEdit(m, steps) { // an edit the host program makes itself, in somebody's name
    for (let i = 0; i < steps.length; i += LIMITS.opsPerEdit) { const l = steps.slice(i, i + LIMITS.opsPerEdit), work = new Map(this.objs); let load = this.weight; for (const s of l) { const id = s[0] === '+' ? s[1].id : s[1], was = work.get(id); apply(work, s); const is = work.get(id); load += (is ? weight(is) : 0) - (was ? weight(was) : 0); } this.commit(m, 'host-program', this.seq(m, 'host-program') + 1, l, load); }
  }
  commit(m, c, n, ops, load) {
    const veil = this.veil; this.remember(veil ? ANON : m, Date.now(), ops);
    this.weight = load; this.rev++; this.changed = true; this.setSeq(m, c, n); if (this.newPics.size) for (const s of ops) if (s[0] !== '-' && s.at(-1).src) this.newPics.delete(s.at(-1).src);
    const M = this.door.members[m]; if (M && !M.did) { M.did = 1; this.saveDoorSoon(); }
    const real = { r: this.rev, m, c, n, ops }, entry = veil ? { ...real, m: ANON, c: '', n: 0 } : real, text = JSON.stringify(entry);
    this.store.add(veil ? { ...real, v: 1 } : real);
    const less = openOps(ops), open = less ? JSON.stringify({ ...entry, ops: less }) : text;
    this.ring.push([this.rev, text, open]); this.ringBytes += text.length; while (this.ringBytes > RING_BYTES && this.ring.length > 1) this.ringBytes -= this.ring.shift()[1].length;
    this.out.push([text, open, veil ? m : '', veil ? JSON.stringify(real) : '']);
    if (this.store.logBytes + this.store.waitingBytes > 6_000_000 && !this.store.compacting && !this.store.trouble) this.copy();
  }
  // Carries out the steps and notes down who changed what and what was taken away
  remember(m, at, ops) {
    const lost = [];
    for (const s of ops) {
      const id = s[0] === '+' ? s[1].id : s[1], had = this.objs.get(id), kind = (s[0] === '+' ? s[1] : had)?.t;
      if (kind && !isTalk(kind) && kind !== 'cell' && kind !== 'set' && kind !== 'tag') { this.acts.delete(id); this.acts.set(id, { m, at, k: s[0], t: kind }); this.binNew = true; }
      if (s[0] === '-' && had && !isTalk(kind)) lost.push(had);
      if (s[0] === '-') { const o = this.objs.get(s[1]); if (o) { this.trash.set(o.id, { by: o.by, at: o.at }); if (this.trash.size > 20_000) this.trash.delete(this.trash.keys().next().value); } }
      apply(this.objs, s);
    }
    if (lost.length) { const w = lost.reduce((k, o) => k + weight(o), 0); this.bin.push({ i: newId(8), m, at, w, objs: lost }); this.binWeight += w; this.binNew = true; }
    this.trim();
  }
  trim() {
    const since = Date.now() - KEEP.days * 86400_000, fits = (n, L) => n <= L.batches && this.binWeight <= L.weight; let k = 0;
    for (let n = this.bin.length; n > 1 && !fits(n, BIN.keep) && (this.bin[k].at < since || !fits(n, BIN.most)); n--) this.binWeight -= this.bin[k++].w;
    if (k) { this.bin.splice(0, k); this.binNew = true; }
    if (this.acts.size > ACTS.keep) for (const [id, a] of this.acts) { if (this.acts.size <= ACTS.keep || (a.at >= since && this.acts.size <= ACTS.most)) break; this.acts.delete(id); this.binNew = true; }
  }
  // Out of the bin for good, on the host's word: exactly these entries, with what is still known of their text. -> how many
  async forget(ids) {
    const out = new Set(ids), done = this.bin.filter((b) => out.has(b.i)); if (!done.length) return 0;
    this.bin = this.bin.filter((b) => !out.has(b.i)); this.binWeight = this.bin.reduce((n, b) => n + b.w, 0); this.binNew = true;
    for (const b of done) for (const o of b.objs) { if (this.objs.has(o.id)) continue; const t = this.trash.get(o.id), h = this.hush.get(o.id); if (t) { delete t.tx; delete t.rt; } if (h) { this.hush.delete(o.id); this.hushed -= hidden(h); this.changed = true; } }
    await this.saveBin(); return done.length;
  }

  // ---- comments: following one, and what somebody missed since the last visit
  followThread(peer, m) {
    if (!peer.role || peer.role === 'view') no('view'); if (!isId(m.th) || typeof m.on !== 'boolean') no('bad'); if (this.objs.get(m.th)?.t !== 'cmt') no('gone');
    const w = this.door.members[peer.member], without = (l) => (l || []).filter((id) => id !== m.th && this.objs.has(id)).slice(-149); w.fo = without(w.fo); w.un = without(w.un); (m.on ? w.fo : w.un).push(m.th);
    this.saveDoorSoon(); for (const p of this.peers) if (p.sub && p.member === peer.member) this.sendFollows(p);
  }
  sendFollows(p) { const w = this.door.members[p.member]; if (w?.fo || w?.un) p.send({ t: 'follow', on: w.fo || [], off: w.un || [] }); }
  sendMissed(p) {
    const { since, member: me } = p; p.since = 0; if (!since) return; const l = [], threads = new Map(), w = this.door.members[me]; let say = 0, things = 0; const people = new Set();
    for (const o of this.objs.values()) if (o.t === 'msg') { if (!threads.has(o.th)) threads.set(o.th, []); threads.get(o.th).push(o); }
    for (const o of this.objs.values()) {
      if (!isTalk(o.t) || o.t === 'rea' || !(o.at > since) || o.by === me) continue; const c = o.t === 'msg' && this.objs.get(o.th);
      const k = o.mn?.includes(me) ? 'named' : o.mn?.includes(EVERYONE) ? 'all' : c && follows(me, c, threads.get(o.th), w?.fo, w?.un) ? 'answer' : ''; if (k) l.push({ id: o.id, t: o.t, th: o.t === 'msg' ? o.th : '', by: o.by, at: o.at, k, tx: o.tx.slice(0, 140) }); else if (o.t === 'say') say++;
    }
    for (const a of this.acts.values()) if (a.at > since && a.m !== me) { things++; if (a.m !== ANON && people.size < 20) people.add(a.m); }
    if (l.length || say || things) p.send({ t: 'missed', since, l: l.sort((a, b) => b.at - a.at).slice(0, 100), n: l.length, say, things, people: [...people] });
  }

  // What was taken away lately, and who changed what. Pictures of it need no text of hidden notes: those are empty here too.
  gone(from = 0) { const L = this.bin; return L.slice(Math.max(0, L.length - from - PAGE), Math.max(0, L.length - from)).map((b) => ({ i: b.i, m: b.m, at: b.at, n: b.objs.length, l: b.objs.filter((o) => o.t !== 'cell').slice(0, 5).map((o) => ({ t: o.t, tx: String(o.tx || '').slice(0, 80) })) })).reverse(); }
  activity(from = 0) { const L = [...this.acts]; return L.slice(Math.max(0, L.length - from - PAGE), Math.max(0, L.length - from)).map(([id, a]) => ({ id, ...a, tx: String(this.objs.get(id)?.tx || '').slice(0, 80) })).reverse(); }
  mayBack(p) { return this.boss(p) || (p.role === 'edit' && !!this.may('back')); }
  revive(peer, i) {
    if (!mayNotes(peer.role)) no('view'); if (!this.mayBack(peer)) no('may');
    const b = this.bin.find((x) => x.i === i); if (!b) no('gone');
    if (peer.role !== 'host' && b.objs.every((o) => o.lk === 2)) no('locked');
    const steps = b.objs.filter((o) => !this.objs.has(o.id) && (o.t !== 'img' || this.pics.has(o.src)) && (peer.role === 'host' || o.lk !== 2)).map((o) => ['+', o]).sort((p, q) => (p[1].t === 'cell') - (q[1].t === 'cell'));
    if (steps.some((s) => s[1].t === 'node')) { const cut = new Set(tooDeep([...this.objs.values(), ...steps.map((s) => s[1])])); for (const s of steps) if (cut.has(s[1].id)) s[1] = { ...s[1], p: '' }; } // hung on something longer meanwhile
    for (let k = 0; k < steps.length; k += LIMITS.opsPerEdit) { const j = this.judge(peer.member, peer.role, steps.slice(k, k + LIMITS.opsPerEdit), true); if (j.steps.length) this.accept(peer, j, 'host-program', this.seq(peer.member, 'host-program') + 1); }
    const rest = b.objs.filter((o) => !this.objs.has(o.id) && (o.t !== 'img' || this.pics.has(o.src))); this.binWeight -= b.w; this.binNew = true; // what this person may not bring back stays in the bin
    if (rest.some((o) => o.t !== 'cell')) { b.objs = rest; b.w = rest.reduce((n, o) => n + weight(o), 0); this.binWeight += b.w; } else this.bin = this.bin.filter((x) => x !== b);
    this.tick(); // the things first, then the news
    peer.send({ t: 'revived', ids: steps.map((s) => s[1].id) });
  }

  // ---- sending
  tick() {
    if (this.out.length) { const l = this.out, pack = (k) => Buffer.from(`{"t":"tx","l":[${l.map((e) => e[k]).join(',')}]}`), all = pack(0), open = l.some((e) => e[0] !== e[1]) ? pack(1) : all, own = new Set(l.map((e) => e[2]).filter(Boolean)); this.out = []; for (const p of this.peers) if (p.sub) p.sendRaw(own.has(p.member) ? Buffer.from(`{"t":"tx","l":[${l.map((e) => (e[2] === p.member ? e[3] : e[mayNotes(p.role) ? 0 : 1])).join(',')}]}`) : mayNotes(p.role) ? all : open); }
    if (this.moved.size && Date.now() - (this.movedAt || 0) >= 45) {
      this.movedAt = Date.now(); const all = {}; for (const p of this.moved) all[p.id] = this.peers.has(p) && p.sub && !this.veil ? p.at : 0; this.moved.clear();
      const b = Buffer.from(JSON.stringify({ t: 'at', p: all })); for (const p of this.peers) if (p.sub) p.sendRaw(b);
    }
    if (this.whoSoon) { this.whoSoon = false; this.tell({ t: 'who', l: this.members() }); }
  }
  tell(msg) { const b = Buffer.from(JSON.stringify(msg)); for (const p of this.peers) if (p.sub) p.sendRaw(b); }
  // The guest holds the board as of `rev`: send what came after it, then everything new. False: it needs a whole copy.
  follow(peer, epoch, rev) {
    if (epoch !== this.epoch || !Number.isSafeInteger(rev) || rev > this.rev || rev < 0) return false;
    if (rev < this.rev && (!this.ring.length || this.ring[0][0] > rev + 1)) return false;
    this.tick();
    const miss = this.ring.filter((e) => e[0] > rev).map((e) => e[mayNotes(peer.role) ? 1 : 2]);
    if (miss.length) peer.sendRaw(Buffer.from(`{"t":"tx","l":[${miss.join(',')}]}`));
    peer.sub = true;
    peer.send({ t: 'live', r: this.rev, safe: this.safeRev, p: this.veil ? {} : Object.fromEntries([...this.peers].filter((p) => p !== peer && p.sub).map((p) => [p.id, p.at])) });
    this.sendSide(peer); this.sendPast(peer); this.sendFollows(peer); this.sendMissed(peer); this.moved.add(peer); this.who();
    const own = [...this.hush].filter(([, h]) => h.m === peer.member); if (own.length) peer.send({ t: 'hush', l: Object.fromEntries(own.map(([id, h]) => [id, { tx: h.tx, rt: h.rt || [] }])) });
    return true;
  }
  // The whole board, packed. Reused for two seconds: the difference comes from `follow`.
  whole(role) {
    const fresh = (w) => w && w.epoch === this.epoch && (w.rev === this.rev || (Date.now() - w.at < 2000 && this.ring.length && this.ring[0][0] <= w.rev + 1)), all = mayNotes(role);
    for (const w of [this.packed, this.packedOpen]) if (fresh(w) && (all ? w.all : w.open)) return w.data;
    const rev = this.rev, objs = [...this.objs.values()], notes = objs.some((o) => o.nt), text = pack({ e: this.epoch, r: rev, objs: notes && !all ? objs.map((o) => (o.nt ? noNotes(o) : o)) : objs });
    return (this[all ? 'packed' : 'packedOpen'] = { epoch: this.epoch, rev, at: Date.now(), all: all || !notes, open: !all || !notes, data: text.then((b) => gzip(b, { level: 5 })) }).data;
  }

  // ---- where people are
  at(peer, m) {
    const x = n2(m.x), y = n2(m.y), a = { m: peer.member };
    if (x !== null && y !== null) { a.x = x; a.y = y; }
    if (Array.isArray(m.v) && m.v.length === 4) { const v = m.v.map((q) => n2(q)); if (!v.includes(null) && v[2] > 0 && v[3] > 0) a.v = v; } // the part of the board on screen: x, y, w, h
    if (Array.isArray(m.s)) a.s = m.s.slice(0, 30).filter(isId);
    if (isId(m.e)) a.e = m.e;
    if (typeof m.f === 'string' && isId(m.f)) a.f = m.f; // whose view this person follows
    if (m.c && ['edit', 'host'].includes(peer.role)) { const s = cleanText(m.c, 200, false); if (s) a.c = s; } // words at the mouse, never stored
    if (m.l === 1 && ['edit', 'host'].includes(peer.role)) a.l = 1; // a pointer that leaves a trace
    peer.at = a; this.moved.add(peer);
  }

  // ---- timer and voting. Votes stay secret until the voting is over: each person only ever gets their own.
  setSide(change) { this.side = { ...this.side, ...change }; this.sr++; this.store.add({ r: this.rev, sr: this.sr, side: change }); this.changed = true; for (const p of this.peers) if (p.sub) this.sendSide(p); this.wakeSoon(); }
  sendSide(p) {
    const { timer, vote, priv, show } = this.side; let v = null;
    if (vote) {
      const { id, name, open, max, one, by, end, area, kinds, frame } = vote;
      v = { id, name, open, max, one, by, end, area, kinds, frame, mine: vote.v[p.member] || {}, cast: Object.values(vote.v).reduce((n, o) => n + Object.values(o).reduce((a, b) => a + b, 0), 0), done: Object.keys(vote.done || {}) };
      if (!vote.open) v.all = tally(vote);
    }
    p.send({ t: 'side', now: Date.now(), timer, vote: v, priv, show });
  }
  sendPast(p) { p.send({ t: 'past', l: this.side.past, ...(mayNotes(p.role) ? { sets: this.side.sets } : {}) }); } // sets: votings prepared for later
  // What has to happen by itself at a certain time: the end of a voting, the reveal of hidden notes
  wakeSoon() {
    clearTimeout(this.wake); const { vote, priv } = this.side, t = Math.min(vote?.open && vote.end ? vote.end : Infinity, priv?.end || Infinity); if (t === Infinity || this.closing) return;
    this.wake = setTimeout(() => { const now = Date.now(), V = this.side.vote; if (this.side.priv?.end <= now) this.reveal(); if (V?.open && V.end && V.end <= now) this.endVote(); else this.wakeSoon(); }, Math.max(0, Math.min(t - Date.now(), 2 ** 31 - 1)));
  }
  timer(peer, m) {
    if (!mayNotes(peer.role)) no('view'); if (!this.leads(peer)) no('may');
    const T = this.side.timer, now = Date.now(), ms = Number.isInteger(m.ms) && m.ms >= 1000 && m.ms <= 24 * 3600_000 ? m.ms : 0;
    if (m.do === 'start' && ms) this.setSide({ timer: { end: now + ms, total: ms, by: peer.member } });
    else if (m.do === 'pause' && T && T.end) this.setSide({ timer: { left: Math.max(0, T.end - now), total: T.total, by: T.by } });
    else if (m.do === 'go' && T && !T.end) this.setSide({ timer: { end: now + T.left, total: T.total, by: T.by } });
    else if (m.do === 'more' && T && ms) this.setSide({ timer: T.end ? { ...T, end: Math.max(T.end, now) + ms, total: T.total + ms } : { ...T, left: T.left + ms, total: T.total + ms } });
    else if (m.do === 'stop' && T) this.setSide({ timer: null });
    else no('bad');
  }
  vote(peer, m) {
    if (!mayNotes(peer.role)) no('view'); if (!['cast', 'done'].includes(m.do) && !this.leads(peer)) no('may');
    const V = this.side.vote, own = V && (V.by === peer.member || this.boss(peer));
    const howLong = (v) => (Number.isInteger(v) && v >= 10_000 && v <= 30 * 86400_000 ? v : 0), ms = howLong(m.ms), sets = this.side.sets;
    const setup = (q) => { const area = Array.isArray(q.area) && q.area.length === 4 ? q.area.map((x) => n2(x)) : null; return { name: cleanText(q.name ?? '', LIMITS.title, false) || '', max: Number.isInteger(q.max) && q.max >= 1 && q.max <= LIMITS.votes ? q.max : 3, one: q.one ? 1 : 0, area: area && !area.includes(null) && area[2] > 0 && area[3] > 0 ? area : null, frame: isId(q.frame) ? q.frame : '', kinds: Array.isArray(q.kinds) ? q.kinds.filter((t) => typeof t === 'string' && Object.hasOwn(TYPES, t)).slice(0, 20) : [] }; };
    const news = (l) => { this.setSide({ sets: l }); for (const p of this.peers) if (p.sub) this.sendPast(p); };
    if (m.do === 'start') {
      if (V && V.open) no('running'); const S = m.set === undefined ? null : sets.find((s) => s.id === m.set); if (m.set !== undefined && !S) no('gone');
      const long = S ? S.ms : ms; this.setSide({ vote: { id: newId(8), ...setup(S || m), open: 1, by: peer.member, at: Date.now(), end: long ? Date.now() + long : 0, v: {}, done: {} } });
    }
    else if (m.do === 'keep') { // prepared, to be started later; with the id of one that is there: changed
      const had = m.id === undefined ? null : sets.find((s) => s.id === m.id); if (m.id !== undefined && !had) no('gone'); if (!had && sets.length >= 30) no('full');
      const s = { id: had?.id || newId(8), ...setup(m), ms, by: had?.by || peer.member, at: Date.now() }; news(had ? sets.map((x) => (x === had ? s : x)) : [...sets, s]);
    }
    else if (m.do === 'drop') { if (!sets.some((s) => s.id === m.id)) no('gone'); news(sets.filter((s) => s.id !== m.id)); }
    else if (m.do === 'end' && V && V.open) { if (!own) no('author'); this.endVote(); }
    else if (m.do === 'more' && V && V.open && ms) { if (!own) no('author'); this.setSide({ vote: { ...V, end: Math.max(V.end || 0, Date.now()) + ms } }); }
    else if (m.do === 'done' && V && V.open) { if (!!V.done[peer.member] === (m.on !== false)) return; if (this.bucket(peer.member, 'people').take(1)) no('busy'); const done = { ...V.done }; if (m.on === false) delete done[peer.member]; else done[peer.member] = 1; this.setSide({ vote: { ...V, done } }); }
    else if (m.do === 'clear' && V && !V.open) this.setSide({ vote: null });
    else if ((m.do === 'rename' || m.do === 'forget') && this.side.past.some((p) => p.id === m.id)) {
      const name = cleanText(m.name ?? '', LIMITS.title, false) || ''; this.setSide({ past: m.do === 'forget' ? this.side.past.filter((p) => p.id !== m.id) : this.side.past.map((p) => (p.id === m.id ? { ...p, name } : p)) }); for (const p of this.peers) if (p.sub) this.sendPast(p);
    }
    else if (m.do === 'cast' && V && V.open && isId(m.id) && (m.d === 1 || m.d === -1)) {
      const o = this.objs.get(m.id); if (!o || isTalk(o.t) || o.t === 'line' || o.t === 'cell' || o.t === 'tag' || o.t === 'set') no('gone');
      const mine = { ...(V.v[peer.member] || {}) }, used = Object.values(mine).reduce((a, b) => a + b, 0);
      if (m.d === 1) { const A = V.frame && this.objs.get(V.frame) || (V.area && { x: V.area[0], y: V.area[1], w: V.area[2], h: V.area[3] }); if ((V.kinds.length && !V.kinds.includes(o.t)) || (A && !(o.x + o.w / 2 >= A.x && o.x + o.w / 2 <= A.x + A.w && o.y + o.h / 2 >= A.y && o.y + o.h / 2 <= A.y + A.h))) no('area'); }
      if (m.d === 1 ? used >= V.max || (V.one && mine[m.id]) : !mine[m.id]) no('votes');
      mine[m.id] = (mine[m.id] || 0) + m.d; if (!mine[m.id]) delete mine[m.id];
      this.setSide({ vote: { ...V, v: { ...V.v, [peer.member]: mine } } });
    } else no('bad');
  }
  endVote() {
    const V = this.side.vote, one = { id: V.id, name: V.name, at: V.at || Date.now(), max: V.max, people: Object.values(V.v).filter((o) => Object.keys(o).length).length, all: tally(V), names: {} };
    for (const id of Object.keys(one.all)) { const o = this.objs.get(id); one.names[id] = String(o?.tx || '').slice(0, 60); }
    this.setSide({ vote: { ...V, open: 0, end: 0 }, past: [one, ...this.side.past].slice(0, PAST) }); for (const p of this.peers) if (p.sub) this.sendPast(p);
  }

  // ---- private notes: while this is on, the text of new and changed notes stays on the host and with its writer
  private(peer, m) {
    const P = this.side.priv, starter = P && (this.boss(peer) || (P.by === peer.member && this.leads(peer)) || !!this.may('priv'));
    if (!mayNotes(peer.role)) no('view'); if (m.do === 'start' && !this.leads(peer)) no('may');
    if (m.do === 'start') { if (P) no('running'); this.setSide({ priv: { by: peer.member, each: m.each && !m.anon ? 1 : 0, end: 0, ...(m.anon ? { anon: 1 } : {}) } }); for (const p of this.peers) this.moved.add(p); }
    else if (m.do === 'end' && P && !P.end) { if (!starter) no('author'); this.setSide({ priv: { ...P, end: Date.now() + 5000, who: peer.member } }); }
    else if (m.do === 'wait' && P && P.end) { if (!starter) no('author'); this.setSide({ priv: { ...P, end: 0 } }); }
    else if (m.do === 'mine' && P) { if (!P.each) no('author'); this.uncover(peer.member); }
    else no('bad');
  }
  uncover(member = null) {
    const by = new Map();
    for (const [id, h] of this.hush) { if (member && h.m !== member) continue; const o = this.objs.get(id); if (o && o.pv) { if (!by.has(h.m)) by.set(h.m, []); by.get(h.m).push(['=', id, { tx: h.tx, rt: h.rt || [], pv: 0 }]); } }
    if (this.veil) { const all = [...by.values()].flat(); if (all.length) this.hostEdit(ANON, all); } else for (const [m, steps] of by) this.hostEdit(m, steps); // not one edit per writer: that would tell whose notes belong together
    this.uncoverBin(member);
    this.tick(); // the texts arrive before the news that it is over
    if (member) for (const [id, h] of [...this.hush]) if (h.m === member) { this.hush.delete(id); this.hushed -= hidden(h); }
  }
  uncoverBin(member = null) { // taken away meanwhile: their text waits for the notes to come back
    const back = new Map(); for (const [id, h] of this.hush) if (!(member && h.m !== member) && !this.objs.has(id)) { back.set(id, { tx: h.tx, rt: h.rt || [] }); const t = this.trash.get(id); if (t) Object.assign(t, back.get(id)); }
    if (this.binShut) for (const [id, t] of back) this.uncovered.set(id, t); // the old bin may hold them too
    for (const b of this.bin) this.uncoverIn(b, back);
  }
  uncoverIn(b, back) { if (back.size && b.objs.some((o) => o.pv && back.has(o.id))) { this.binNew = true; b.objs = b.objs.map((o) => { if (!o.pv || !back.has(o.id)) return o; const { pv, ...rest } = o; return { ...rest, ...back.get(o.id) }; }); } return b; }
  get veil() { return !!this.side.priv?.anon; }
  reveal() { const veil = this.veil; this.uncover(); this.dropHush(); this.setSide({ priv: null }); if (veil) { for (const p of this.peers) this.moved.add(p); this.copy().then(() => this.copy()).catch(tell); } } // twice: then no file but the log of these minutes, which goes with it, knows who wrote what

  // ---- showing the frames one after the other; everybody can follow the one who shows them
  show(peer, m) {
    if (!['edit', 'host'].includes(peer.role)) no('view'); const S = this.side.show, mine = S && (S.by === peer.member || peer.role === 'host');
    if (m.do === 'start' && isId(m.id)) { if (S && !mine && [...this.peers].some((p) => p.member === S.by)) no('running'); this.setSide({ show: { by: peer.member, id: m.id } }); }
    else if (m.do === 'go' && S && isId(m.id)) { if (!mine) no('author'); this.setSide({ show: { ...S, id: m.id } }); }
    else if (m.do === 'give' && S && isId(m.to)) { if (!mine) no('author'); if (!['edit', 'host'].includes(this.door.members[m.to]?.role)) no('view'); this.setSide({ show: { ...S, by: m.to } }); }
    else if (m.do === 'stop' && S) { if (!mine) no('author'); this.setSide({ show: null }); }
    else no('bad');
  }
  hand(member, on) { if (on ? this.hands.has(member) : !this.hands.has(member)) return; if (on) this.hands.set(member, Date.now()); else this.hands.delete(member); this.who(); }

  // ---- going back to an older state, or putting a saved board in. The state of now is kept as a version first.
  async replace(objs) {
    await this.copy(true);
    const clean = []; const seen = new Set();
    for (const raw of objs) { const o = cleanObject(raw, true); if (!o || seen.has(o.id) || (o.t === 'img' && !this.pics.has(o.src))) continue; seen.add(o.id); delete o.pv; o.by ||= HOST_ID; o.at ||= Date.now(); clean.push(o); }
    this.tick();
    this.objs = new Map(clean.slice(0, this.limits.objects).map((o) => [o.id, o])); this.straighten(); this.weigh(); this.rev++; this.epoch = newId(10); this.ring = []; this.ringBytes = 0; this.packed = null; this.trash.clear(); for (const o of this.objs.values()) if (o.src) this.newPics.delete(o.src); this.dropHush(); if (this.side.priv) this.side = { ...this.side, priv: null };
    let ok = false; try { ok = await this.copy(true); } finally { for (const p of this.peers) { p.sub = false; p.send({ t: 'reload' }); } } // also when the disk fails: nobody may stay on the old one
    if (!ok) throw new Error('disk');
    return clean.length;
  }

  // ---- pictures
  async addPicture(peer, data, info) { // data: a Buffer, or a file in this board's folder that takes its place
    const file = Buffer.isBuffer(data) ? null : data.file, size = file ? data.size : data.length, src = file ? data.sum : crypto.createHash('sha256').update(data).digest('hex'), host = peer.role === 'host';
    if (this.pics.has(src)) return src;
    if (this.lowDisk) no('disk');
    const max = this.limits.assetsPerBoard * (host ? 1 : LIMITS.guestShare);
    if (this.picBytes + size > max) { await this.dropUnused(); if (this.picBytes + size > max) no('full'); if (this.pics.has(src)) return src; }
    this.pics.set(src, { ext: info.ext, size }); this.picBytes += size; this.newPics.set(src, Date.now()); if (this.newPics.size > 1000) this.newPics.delete(this.newPics.keys().next().value); const to = path.join(this.dir, 'pics', `${src}.${info.ext}`); // in the list before anybody can name it
    try { await (file ? swap(file, to) : writeWhole(to, data)); } catch (e) { this.pics.delete(src); this.newPics.delete(src); this.picBytes -= size; throw e; }
    return src;
  }
  // Pictures that were sent a moment ago and that nothing on the board has ever named: somebody is about to place them
  justSent() { return [...this.newPics].filter(([, t]) => Date.now() - t < (this.opts.picFresh ?? FRESH)).map(([s]) => s); }
  async dropUnused() { // pictures that neither the board nor a kept version shows. None goes while the bin or an older state couldn't be read: it may need them. The copy of a damaged bin counts for as long as a bin keeps things
    if (this.binShut || this.binHurt) return; for (const f of await fs.readdir(this.dir)) { const m = /^damaged-(\d+)-bin\.json$/.exec(f); if (m && Date.now() - m[1] < KEEP.days * 86400_000) return; } this.store.missed = null;
    const used = new Set(), see = (l) => { for (const o of l) if (o.t === 'img') used.add(o.src); };
    see(this.objs.values()); for (const b of this.bin) see(b.objs); for (const v of await this.store.versions()) for (const src of await this.store.picsOf(v)) used.add(src); see(this.objs.values()); if (this.store.missed) return;
    for (const [src, p] of this.pics) if (!used.has(src)) { const f = path.join(this.dir, 'pics', `${src}.${p.ext}`); const st = await fs.stat(f).catch(miss()); if (st && Date.now() - st.mtimeMs < (this.opts.picGrace ?? 24 * 3600_000)) continue; try { await fs.rm(f, { force: true }); } catch (e) { tell(e); continue; } this.pics.delete(src); this.picBytes -= p.size; }
  }
  bucket(member, kind) { let b = this.each.get(member); if (!b) this.each.set(member, b = { ...buckets(member === HOST_ID ? RATES.host : RATES.guest), whole: new Bucket(...RATES.whole), from: new Bucket(...RATES.from), upload: new Bucket(...RATES.upload), people: new Bucket(...RATES.people), all: new Bucket(...RATES.all) }); return kind ? b[kind] : b; }
}
export { TYPES };
