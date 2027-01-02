// All boards of this host: the list, opening and closing, links, the bin, taking a board out as one file and putting one in.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanBoardName, isHash, isId, newId, picFits, LIMITS } from '../app/page/shared/schema.js';
import { HOST } from './limits.mjs';
import { Room, Refused, HOST_ID, same, secret } from './room.mjs';
import { look } from './pictures.mjs';
import { exists, folderBytes, miss, readJson, swap, tell, unread, writeWhole } from './disk.mjs';
import { Store } from './store.mjs';
import { Erased, NOBODY, decide, finish, look as lookAt, pending, ready } from './erase.mjs';

const BIN_DAYS = 90, BINNED = /^([A-Za-z0-9_-]{6,24})~(\d{1,15})$/;
export class Boards {
  constructor(data, { log = () => {}, room = {}, keepOpenMs = HOST.keepOpenMs } = {}) { this.data = data; this.dir = path.join(data, 'boards'); this.bin = path.join(data, 'bin'); this.log = log; this.opts = room; this.keepOpenMs = keepOpenMs; this.rooms = new Map(); this.timers = new Map(); this.closing = new Map(); this.lost = new Set(); this.lostNames = new Map(); this.unread = new Set(); this.making = new Set(); this.carry = new Map(); } // lost: boards of which something couldn't be saved while closing; unread: that couldn't be opened at the last try; making: new ones whose things are still being put on
  async start() {
    await fs.mkdir(this.dir, { recursive: true }); await fs.mkdir(this.bin, { recursive: true });
    await this.clean(); await this.finishAll(); this.cleaner = setInterval(() => this.clean().catch(tell), 12 * 3600_000); this.cleaner.unref();
  }
  async finishAll() { // what was to be erased when the host ended, also on boards that were put in the bin since. What can't be finished now is tried again when the board is opened
    for (const at of [this.dir, this.bin]) for (const f of await fs.readdir(at)) { const dir = path.join(at, f); if (await pending(dir)) await finish(dir, { log: this.log }).then(() => this.log(`board ${f}: what was to be erased is gone now`), tell); }
  }
  /* Out of the board for good, out of every file it has (erase.mjs): {ids: entries of its bin} with the things in them, or {who: somebody's id}
     with their name (name: the one that was asked about). look: nothing happens, only what would. Everybody is sent away for a moment and comes back by themselves to the board as it is then.
     -> {done: false} when it is decided, but not all files could be written yet */
  async erase(id, { ids, who, name, look = false }) {
    const r = await this.open(id); if (!r) return null; let job = null; const seen = (p) => p.catch((e) => { if (!e.unread) throw e; tell(e); throw new Refused('files'); }); r.used++;
    try {
      if (!look) { if (r.behind || r.lowDisk) throw new Refused('disk'); await ready(r.dir, who === undefined).catch((e) => { tell(e); throw new Refused('files'); }); if (this.closing.has(id) || r.closing || r.closed || r.sealed) throw new Refused('busy'); } // closed meanwhile: this is not the board any more. From the next line to the decision nothing else has a turn
      if (who !== undefined) { const m = r.man(who); if (!m || who === HOST_ID || m.name === NOBODY) throw new Refused('who'); if (name !== undefined && name !== m.name) throw new Refused('changed'); job = { who, name: m.name }; } // the host's own name: under "Change your name"
      else { if (r.binShut) throw new Refused('disk'); const l = r.bin.filter((b) => ids.includes(b.i)), all = l.flatMap((b) => b.objs); if (!all.length) throw new Refused('gone'); if (look) return await seen(lookAt(r, l)); job = { ids: [...new Set(all.map((o) => o.id))], spare: r.justSent() }; }
      if (look) return await seen(lookAt(r, []));
    } catch (e) { this.left(r); throw e; } finally { r.used--; if (look) this.left(r); }
    clearTimeout(this.timers.get(id)); this.timers.delete(id); let decided = false; // from here to the last line nobody can open it
    const work = (async () => {
      await decide(r.dir, r.erased, job); decided = true;
      const lost = () => { this.lost.add(id); this.lostNames.set(id, r.door.name); }; await r.close().then(() => { if (r.lost) lost(); }, (e) => { tell(e); lost(); });
      r.sealed = true; await Promise.allSettled([r.doorWrite, r.binWrite, r.erasedWrite, ...r.small]); // a request that still holds this room must not write the old words once more
      const ids = new Set(job.ids); this.carry.set(id, { trash: [...r.trash].filter(([k]) => !ids.has(k)), fresh: [...r.newPics] }); return finish(r.dir, { log: this.log }).then(() => true, (e) => { tell(e); return false; });
    })().finally(() => { if (decided) this.rooms.delete(id); this.closing.delete(id); if (!decided) this.left(r); });
    this.closing.set(id, work.catch(() => {})); return { done: await work };
  }
  /* The small picture of a board in the list, as `name`. epoch: of the board it was painted from. After something was erased one
     from before doesn't count any more: it may show it. hold: an erase that begins meanwhile waits for the writing, and takes it away */
  async picture(id, name, data, epoch) {
    const dir = path.join(this.dir, id), r = await this.rooms.get(id), old = name === 'thumb.png' && (await exists(path.join(dir, 'erased.json')) || await pending(dir)) && r?.epoch !== epoch;
    if (old) throw new Refused('gone'); if (r?.closing || this.closing.has(id)) throw new Refused('busy'); const p = writeWhole(path.join(dir, name), data); r?.small.add(p); try { await p; } finally { r?.small.delete(p); }
  }
  async clean() { // boards that have been in the bin for 90 days, and what was left of one while deleting it
    for (const f of await fs.readdir(this.bin)) { const m = BINNED.exec(f); if (f.startsWith('x~') || (m && Date.now() - m[2] > BIN_DAYS * 86400_000)) await fs.rm(path.join(this.bin, f), { recursive: true, force: true }).catch(tell); }
  }
  // Out of the bin for good: exactly the entries named, by the full name the list gave them. That name holds the moment it
  // was put there, so one that was taken back meanwhile, even if it is in the bin again, is another entry and stays.
  async drop(files) {
    if (!Array.isArray(files) || !files.length || files.length > 1000 || files.some((f) => typeof f !== 'string' || !BINNED.test(f))) throw new Refused('bad');
    const done = [], not = [];
    for (const f of new Set(files)) {
      const id = BINNED.exec(f)[1], from = path.join(this.bin, f), to = path.join(this.bin, 'x~' + f);
      if (this.rooms.has(id) || this.closing.has(id) || await this.has(id) || !(await exists(path.join(from)))) { not.push(f); continue; }
      try { await swap(from, to); } catch (e) { tell(e); not.push(f); continue; } // first out of sight as a whole, never half a board in the list
      done.push(f); await fs.rm(to, { recursive: true, force: true, maxRetries: 3 }).catch(tell); // what can't go now goes at the next start
    }
    return { done, not };
  }
  async list() {
    const out = [];
    for (const id of await fs.readdir(this.dir)) {
      if (!isId(id) || this.making.has(id)) continue; // a new board is in the list when everything is on it
      const open = this.rooms.get(id), room = open && await open.catch(() => null), door = await this.door(id);
      if (!door) { out.push({ id, name: 'Damaged board', broken: true, changed: 0 }); continue; }
      let changed = door.created; for (const f of await fs.readdir(path.join(this.dir, id))) if (/^(board\.json|log-)/.test(f)) changed = Math.max(changed, (await fs.stat(path.join(this.dir, id, f)).catch(miss({ mtimeMs: 0 }))).mtimeMs);
      if (!room && await this.shutFile(id)) { out.push({ id, name: door.name, created: door.created, changed: Math.round(changed), opened: door.opened || 0, star: door.star ? 1 : 0, pass: door.pass ? 1 : 0, ...(await this.cover(id)), people: 0, unread: 1 }); continue; }
      out.push({ id, name: door.name, created: door.created, changed: Math.round(changed), opened: door.opened || 0, star: door.star ? 1 : 0, pass: door.pass ? 1 : 0, ...(await this.cover(id)), people: room ? new Set([...room.peers].filter((p) => p.sub).map((p) => p.member)).size : 0, ...(room ? { objects: room.objs.size, guests: new Set([...room.peers].filter((p) => p.sub && p.member !== HOST_ID).map((p) => p.member)).size, trouble: room.behind } : {}) });
    }
    return out.sort((a, b) => b.changed - a.changed);
  }
  // A file of this board that is there and can't be read, or ''. Looks at board.json, and at all of them when the board couldn't be opened
  async shutFile(id) {
    const dir = path.join(this.dir, id), all = this.unread.has(id);
    for (const f of await fs.readdir(dir).catch(miss([]))) {
      if (f !== 'board.json' && !(all && /^(board\.(new|prev)\.json|log-\d+\.txt)$/.test(f))) continue;
      let h; try { h = await fs.open(path.join(dir, f)); await h.read(Buffer.alloc(1), 0, 1, 0); } catch (e) { if (e.code !== 'ENOENT') { tell(unread(path.join(dir, f), e)); return f; } } finally { await h?.close().catch(tell); }
    }
    this.unread.delete(id); return '';
  }
  async owner() {
    const out = { colors: {} }; let last = 0;
    for (const id of await fs.readdir(this.dir)) {
      const m = isId(id) && (await this.door(id))?.members?.[HOST_ID]; if (!m || !m.seen) continue; out.colors[id] = m.color || 0;
      if (m.seen > last) { last = m.seen; out.color = m.color || 0; } if (m.name && m.name !== 'Host' && m.seen > (out.at || 0)) { out.at = m.seen; out.name = m.name; }
    }
    return out;
  }
  // Its picture on the home page: the one the host chose, or else the one the page makes by itself
  async cover(id) { for (const f of ['cover.png', 'thumb.png']) { const s = await fs.stat(path.join(this.dir, id, f)).catch(miss()); if (s) return { thumb: Math.round(s.mtimeMs), ...(f[0] === 'c' ? { cover: 1 } : {}) }; } return { thumb: 0 }; }
  create(name, objs = null) { return this.make(name, objs && ((r) => r.replace(objs))); }
  // A new board; fill(room) puts on it what belongs there from the start
  async make(name, fill) {
    const id = newId(12), dir = path.join(this.dir, id); if (fill) this.making.add(id); try { await fs.mkdir(dir, { recursive: true });
    await writeWhole(path.join(dir, 'door.json'), JSON.stringify({ id, name: cleanBoardName(name) || 'New board', created: Date.now(), links: { edit: secret(), comment: secret(), view: secret() }, members: {} }));
    if (fill) { const r = await this.open(id); await this.during(r, () => fill(r)); }
    return id;
    } finally { this.making.delete(id); }
  }
  async door(id) { const p = this.rooms.get(id), r = p && await p.catch(() => null); return r ? r.door : await readJson(path.join(this.dir, id, 'door.json')) || await readJson(path.join(this.dir, id, 'door.prev.json')); }
  has(id) { return isId(id) && exists(path.join(this.dir, id)); }
  async open(id) {
    if (!isId(id)) return null;
    clearTimeout(this.timers.get(id)); this.timers.delete(id);
    while (this.closing.has(id)) await this.closing.get(id);
    if (this.rooms.has(id)) return this.rooms.get(id);
    if (!(await this.has(id))) return null;
    if (this.rooms.has(id)) return this.rooms.get(id);
    if (this.over || this.rooms.size >= HOST.openBoards) throw new Refused('busy');
    const p = new Room(id, path.join(this.dir, id), { log: this.log, ...this.opts }).load().then((r) => { const c = this.carry.get(id); for (const [k, t] of c?.trash || []) r.trash.set(k, t); for (const [k, t] of c?.fresh || []) if (r.pics.has(k)) r.newPics.set(k, t); this.carry.delete(id); return r; }); // pages were open all the time: what was deleted on them stays deleted
    this.rooms.set(id, p); p.then((r) => { this.unread.delete(id); this.left(r); }, (e) => { this.rooms.delete(id); if (e.code || e.unread) { e.unread = true; this.unread.add(id); } });
    return p;
  }
  left(room) { // nobody there any more: close it after a moment
    if (room.peers.size || room.closing) return;
    clearTimeout(this.timers.get(room.id));
    this.timers.set(room.id, setTimeout(() => { this.timers.delete(room.id); if (room.used) this.left(room); else if (!room.peers.size) this.shut(room.id).catch((e) => this.log(e.stack)); }, this.keepOpenMs));
  }
  // The host itself works on a board: however long that takes, it is not closed meanwhile for having nobody on it
  async during(room, work) { room.used++; try { return await work(); } finally { room.used--; this.left(room); } }
  async shut(id) {
    const p = this.rooms.get(id); if (!p) return; const r = await p.catch(() => null);
    if (!r || this.closing.has(id)) return this.closing.get(id);
    clearTimeout(this.timers.get(id)); this.timers.delete(id);
    const gone = () => { this.lost.add(id); this.lostNames.set(id, r.door.name); }, work = r.close().then(() => { if (r.lost) gone(); }, (e) => { gone(); throw e; }).finally(() => { this.rooms.delete(id); this.closing.delete(id); }); this.closing.set(id, work); return work;
  }
  async rename(id, name) { const r = await this.open(id), s = cleanBoardName(name); if (!r) return false; try { if (!s) return false; r.door.name = s; await r.saveDoor(); r.tell({ t: 'board', name: s }); return true; } finally { this.left(r); } }
  async toBin(id) { if (!(await this.has(id))) return false; const r = this.rooms.has(id) ? await this.open(id).catch(() => null) : null; if (r) for (const p of [...r.peers]) p.leave(4004, 'board'); await this.shut(id); await swap(path.join(this.dir, id), path.join(this.bin, `${id}~${Date.now()}`)); return true; }
  async binList() { const out = []; for (const f of await fs.readdir(this.bin)) { const [id, at] = f.split('~'), d = await readJson(path.join(this.bin, f, 'door.json')); if (isId(id) && +at) out.push({ file: f, id, at: +at, name: d ? d.name : 'Damaged board', until: +at + BIN_DAYS * 86400_000 }); } return out.sort((a, b) => b.at - a.at); }
  async fromBin(file) { const [id, at] = String(file).split('~'); if (!isId(id) || !/^\d+$/.test(at || '') || await this.has(id)) return false; await swap(path.join(this.bin, `${id}~${at}`), path.join(this.dir, id)); return true; }

  // A second board with the same things on it (or an older state of them). People, links and history don't come along.
  async copy(id, name, objs = null) {
    const r = await this.open(id); if (!r) return null; return this.during(r, async () => {
    const list = objs || [...r.objs.values()].filter((o) => !['cmt', 'msg', 'say', 'rea'].includes(o.t));
    return await this.make(name || `${r.door.name.slice(0, 70)} (copy)`, async (n) => {
    n.door.members[HOST_ID] ||= { role: 'host', name: r.door.members[HOST_ID]?.name || 'Host', color: r.door.members[HOST_ID]?.color || 0 };
    await this.bring(n, list, (src) => { const p = r.pics.get(src); return p && { ...p, file: path.join(r.dir, 'pics', `${src}.${p.ext}`) }; });
    await n.replace(list.map((o) => ({ ...o, by: HOST_ID }))); });
    });
  }
  // An older state of a board that can't be opened, as a board of its own. Only reads there. -> {id, hidden: private notes that came without their words}
  async copyUnread(id, at, name) {
    const dir = path.join(this.dir, id); if (await pending(dir)) throw new Refused('disk'); const v = await new Store(dir).readVersion(at); if (!v) throw new Refused('version'); const door = await this.door(id);
    const to = await this.make(name || `${(door?.name || 'Board').slice(0, 60)} (older)`, async (n) => {
    const host = door?.members?.[HOST_ID]; n.door.members[HOST_ID] ||= { role: 'host', name: host?.name || 'Host', color: host?.color || 0 };
    await this.bring(n, v.objs, async (src) => { for (const ext of ['png', 'jpg', 'webp']) { const file = path.join(dir, 'pics', `${src}.${ext}`), s = await fs.stat(file).catch(miss()); if (s) return { file, ext, size: s.size }; } return null; });
    await n.replace(v.objs.map((o) => ({ ...o, by: HOST_ID }))); });
    return { id: to, hidden: v.objs.filter((o) => o.pv).length };
  }
  // The pictures of these things, from another board or a template, onto board n. find(src) -> {file, ext, size} or nothing
  async bring(n, list, find) {
    const need = []; for (const src of new Set(list.filter((o) => o.t === 'img').map((o) => o.src))) if (!n.pics.has(src)) { const p = await find(src); if (p) need.push([src, p]); }
    if (n.picBytes + need.reduce((s, [, p]) => s + p.size, 0) > n.limits.assetsPerBoard) throw new Refused('full');
    for (const [src, p] of need) { await fs.copyFile(p.file, path.join(n.dir, 'pics', `${src}.${p.ext}`)); if (!n.pics.has(src)) { n.pics.set(src, { ext: p.ext, size: p.size }); n.picBytes += p.size; } }
  }
  // Something in the board's door.json that only concerns the host's list
  async mark(id, change) { const r = await this.open(id); if (!r) return false; try { change(r.door, r); await r.saveDoor(); return true; } finally { this.left(r); } }

  async takeOut(id) {
    const r = await this.open(id); if (!r) return null; return this.during(r, async () => {
    const pics = {}; for (const o of r.objs.values()) if (o.t === 'img' && !pics[o.src]) { const p = r.pics.get(o.src); if (p) pics[o.src] = (await fs.readFile(path.join(r.dir, 'pics', `${o.src}.${p.ext}`))).toString('base64'); }
    return JSON.stringify({ board: 1, name: r.door.name, saved: Date.now(), objs: [...r.objs.values()], pics });
    });
  }
  // -> {id, missing: how many of its pictures the file didn't hold whole}
  async putIn(text) {
    let b; try { b = JSON.parse(text); } catch { throw new Refused('bad'); }
    if (!b || b.board !== 1 || !Array.isArray(b.objs) || b.objs.length > LIMITS.objects) throw new Refused('bad');
    let not = 0, missing = 0; const id = await this.make(b.name, async (r) => {
    for (const [h, s] of Object.entries(b.pics || {})) {
      if (!isHash(h) || typeof s !== 'string') { not++; continue; }
      const data = Buffer.from(s, 'base64'), info = look(data); if (!info || !picFits(info.w, info.h) || data.length > LIMITS.imageBytes || crypto.createHash('sha256').update(data).digest('hex') !== h) { not++; continue; }
      await r.addPicture({ role: 'host' }, data, info);
    }
    if (not) this.log(`board ${r.id}: ${not} picture${not > 1 ? 's' : ''} in the opened file ${not > 1 ? 'are' : 'is'} damaged or too big and left out`);
    for (const o of b.objs) if (o && typeof o === 'object') { r.door.members[HOST_ID] ||= { role: 'host', name: 'Host', color: 0 }; o.by = HOST_ID; }
    missing = new Set(b.objs.filter((o) => o?.t === 'img' && !r.pics.has(o.src)).map((o) => o.src)).size; await r.replace(b.objs); }); // a picture without its file is left out by replace()
    return { id, missing };
  }
  async size() { return folderBytes(this.data); }
  async stop() { this.over = true; clearInterval(this.cleaner); // from here on no board is opened any more: it would be open when the host is gone
    for (const t of this.timers.values()) clearTimeout(t); await Promise.all([...this.rooms.keys()].map((id) => this.shut(id).catch((e) => this.log(e.stack)))); }
}
export { same };
