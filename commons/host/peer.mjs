// One connection of one person: reads its messages at a pace the host can stand, and lets go of whoever misbehaves.
import { PROTOCOL, allMay, cleanText, isId, newId } from '../app/page/shared/schema.js';
import { Bucket, HOST } from './limits.mjs';
import { HOST_ID, Refused, seat, secret } from './room.mjs';
import { tell } from './disk.mjs';

const CODES = { link: 4001, removed: 4002, busy: 4003, board: 4004, version: 4005, pass: 4006, wrongpass: 4006, unread: 4007 };

export class Peer {
  constructor(ws, desk) {
    this.ws = ws; this.desk = desk; this.id = newId(8); this.room = null; this.sub = false; this.at = 0; this.queue = []; this.alive = true; this.gone = false;
    this.late = setTimeout(() => this.leave(4001, 'late'), HOST.helloMs);
    ws.on('message', (data, binary) => {
      if (this.gone) return; this.alive = true;
      if (binary) return this.leave(1003, 'bad');
      if (this.queue.length > 2000) return this.leave(4008, 'flood');
      this.queue.push(data); if (!this.held) this.work();
    });
    ws.on('pong', () => { this.alive = true; });
    ws.on('close', () => this.over()); ws.on('error', () => {}); // 'close' follows
  }
  // Works off what came in. When the person's or everybody's share is used up, reading stops for a moment: the browser at the other end then waits too.
  work() { // whatever goes wrong with one person's messages ends that person's connection, never the host
    try { this.workOff(); } catch (e) { this.desk.log(`messages: ${e?.stack}`); this.leave(1011, 'error'); }
  }
  workOff() {
    clearTimeout(this.held); this.held = null;
    while (this.queue.length && !this.gone) {
      const data = this.queue[0];
      if (this.room) {
        const own = this.room.bucket(this.member), all = this.member === HOST_ID ? null : this.room.crowd;
        const ms = own.messages.take(1) || own.bytes.take(data.length) || (all ? all.messages.take(1) || all.bytes.take(data.length) : 0) || own.steps.take(0) || (all ? all.steps.take(0) : 0);
        if (ms) { this.ws.pause(); this.held = setTimeout(() => this.work(), Math.min(ms, 5000)); return; }
      }
      this.queue.shift();
      let m; try { m = JSON.parse(data.toString('utf8')); } catch { return this.leave(1003, 'bad'); }
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') return this.leave(1003, 'bad');
      try { if (this.room) this.read(m); else if (m.t === 'hello' && !this.greeted) { this.greeted = true; this.hello(m); return; } else return this.leave(4001, 'link'); }
      catch (e) { if (e instanceof Refused) this.send({ t: 'sorry', why: e.message, do: m.t.slice(0, 20) }); else { this.desk.log(`message ${m.t.slice(0, 20)}: ${e.stack}`); this.leave(1011, 'error'); } }
    }
    if (this.ws.isPaused) this.ws.resume();
  }
  async hello(m) {
    this.held = setTimeout(() => {}, 0); // nothing else is read until the door has answered
    clearTimeout(this.late); this.late = setTimeout(() => this.leave(CODES.busy, 'busy'), HOST.helloMs); // it has said who it is: a board that takes long to open is no wrong link, the page tries again
    let room = null;
    try {
      if (m.v !== PROTOCOL) return this.leave(CODES.version, 'version');
      const host = m.key !== undefined; if (host && !this.desk.isHost(m.key)) return this.leave(CODES.link, 'link');
      if (!host) { const door = isId(m.board) && await this.desk.boards.door(m.board), s = door && seat(door, m); if (s && !s.link && !s.known) return this.leave(CODES.link, 'link'); } // whoever has no business here opens no board
      room = await this.desk.open(m.board); if (!room) return this.leave(CODES.board, 'board');
      if (this.gone) return;
      if (!host && [...room.peers].filter((p) => p.member !== HOST_ID).length >= HOST.peersPerBoard) return this.leave(CODES.busy, 'busy');
      const { was = 0, ...who } = room.admit({ host, token: m.token, member: m.member, secret: m.secret, name: m.name, color: m.color, pass: m.pass });
      if (host) { room.door.opened = Date.now(); room.saveDoorSoon(); }
      if ([...room.peers].filter((p) => p.member === who.id).length >= 8) return this.leave(CODES.busy, 'busy');
      clearTimeout(this.late); this.room = room; this.member = who.id; this.role = who.role; this.session = secret(); this.at = { m: who.id };
      this.since = [...room.peers].some((p) => p.member === who.id) ? 0 : was; // the last visit ended then; with another page still open it hasn't
      room.peers.add(this); this.desk.sessions.set(this.session, this);
      if (who.secret) { await room.saveDoor().catch((e) => { tell(e); room.saveDoorSoon(); }); if (this.gone) return; }
      this.send({ t: 'welcome', you: this.id, me: { ...who, co: room.man(who.id)?.co ? 1 : 0, ...(room.man(who.id)?.ask === 1 && room.may('name') ? { ask: 1 } : {}) }, session: this.session, epoch: room.epoch, rev: room.rev, may: allMay(room.door.may), board: { id: room.id, name: room.door.name }, members: room.members(), seqs: Object.fromEntries(room.seqs.get(who.id) || []), trouble: room.trouble, limits: { objects: room.limits.objects, weight: room.limits.weight }, ...(room.erased.ids.size && who.role !== 'view' ? { wiped: [...room.erased.ids].slice(-5000) } : {}) });
    } catch (e) {
      if (e instanceof Refused) this.leave(CODES[e.message] || 4001, e.message); else { tell(e); if (e.unread) this.leave(CODES.unread, 'unread'); else this.leave(1011, 'error'); }
    } finally { if (room && !this.room) this.desk.left(room); if (!this.gone) this.work(); } // turned away: the board may close again
  }
  read(m) {
    const R = this.room;
    switch (m.t) {
      case 'tx': {
        const n = Array.isArray(m.ops) ? m.ops.length : 0; R.bucket(this.member).steps.take(n); if (this.member !== HOST_ID) R.crowd.steps.take(n);
        R.edit(this, m.c, m.n, m.ops); break;
      }
      case 'at': if (this.sub) R.at(this, m); break;
      case 'from': if (R.bucket(this.member, 'from').take(1)) return this.leave(4008, 'flood'); if (!R.follow(this, m.e, m.r)) this.send({ t: 'reload' }); break;
      case 'name': R.callMe(this.member, m); break;
      case 'timer': R.timer(this, m); break;
      case 'vote': R.vote(this, m); break;
      case 'priv': R.private(this, m); break;
      case 'show': R.show(this, m); break;
      case 'follow': if (R.bucket(this.member, 'people').take(1)) throw new Refused('busy'); R.followThread(this, m); break;
      case 'revive': R.revive(this, m.id); break;
      case 'fly': { const e = cleanText(m.e, 16, false); if (!e || !e.trim() || !this.sub) throw new Refused('bad'); if (!R.may('react')) throw new Refused('may'); this.flies ||= new Bucket(6, 20); if (this.flies.take(1)) break; R.tell({ t: 'fly', m: this.member, p: this.id, e }); break; }
      case 'hand': R.hand(this.member, !!m.on); break;
      case 'lower': if (this.role !== 'edit' && this.role !== 'host') throw new Refused('view'); if (m.id === 'all') { R.hands.clear(); R.who(); } else R.hand(m.id, false); break;
      case 'ask': if (this.role === 'edit' || this.role === 'host') break; this.asks ||= new Bucket(0.05, 3); if (this.asks.take(1)) break; for (const p of R.peers) if (p.sub && R.boss(p)) p.send({ t: 'ask', m: this.member }); break;
      case 'remove': case 'back': case 'role': case 'co': case 'may':
        if (!R.boss(this)) throw new Refused('view'); if (R.bucket(this.member, 'people').take(1)) throw new Refused('busy');
        R.people(this, m); break;
      case 'come':
        if (this.role !== 'edit' && this.role !== 'host') throw new Refused('view'); if (!R.leads(this)) throw new Refused('may');
        if ((this.calls ||= new Bucket(0.2, 5)).take(1)) break;
        if (Array.isArray(m.v) && m.v.length === 4 && m.v.every(Number.isFinite)) { const b = { t: 'come', v: m.v, m: this.member, p: this.id }; for (const p of R.peers) if (p !== this && p.sub && (!m.to || p.member === m.to)) p.send(b); }
        break;
      default: throw new Refused('bad');
    }
  }
  send(msg) { this.sendRaw(Buffer.from(JSON.stringify(msg))); }
  sendRaw(buf) {
    if (this.gone || this.ws.readyState !== 1) return;
    if (this.ws.bufferedAmount > HOST.behind) return this.leave(4008, 'behind');
    this.ws.send(buf, { binary: false });
  }
  leave(code, why) {
    if (this.gone) return;
    try { if (this.ws.readyState === 1 && this.ws.bufferedAmount < 1_000_000) { this.ws.send(JSON.stringify({ t: 'bye', why })); } this.ws.close(code, why); } catch (e) { this.desk.log(`leaving: ${e.stack}`); }
    const w = this.ws; setTimeout(() => { if (w.readyState !== 3) w.terminate(); }, 3000).unref();
    if (this.ws.isPaused) this.ws.resume(); // or the answer to "close" is never read
    this.over();
  }
  over() {
    if (this.gone) return; this.gone = true; clearTimeout(this.late); clearTimeout(this.held); this.queue = [];
    this.desk.peers.delete(this); if (this.session) this.desk.sessions.delete(this.session);
    const R = this.room; if (R) { R.peers.delete(this); if (![...R.peers].some((p) => p.member === this.member)) R.hands.delete(this.member); if (this.sub) { R.moved.add(this); R.who(); } const w = R.door.members[this.member]; if (w) { w.seen = Date.now(); R.saveDoorSoon(); } this.desk.left(R); }
    this.sub = false;
  }
}
