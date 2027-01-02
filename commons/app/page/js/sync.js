/* This page's copy of the board, kept the same as the host's. No drawing and nothing of the page in here: the automatic
   tests run the very same file.
     base   what the host has said, edit by edit, in its order
     view   base plus the own edits that are still on their way: this is what is shown
   An own edit is kept until the host says it is on its disk. After a lost connection, a closed tab or a crash of the host it
   is sent again; its number keeps it from counting twice. */
import { LIMITS, PROTOCOL, allMay, apply, cleanObject, cleanProps, empty, follows, isSpot, newId, stepId, weight } from '../shared/schema.js';

const FINAL = { 4001: 'link', 4002: 'removed', 4004: 'board', 4005: 'version', 4006: 'pass', 4007: 'unread', 4010: 'other', 4011: 'odd', 4013: 'key', 4014: 'unjoined', 4015: 'address', 4016: 'big' };
const LATER = { 4003: 'busy', 4007: 'unread', 4020: 'offline', 4021: 'moved', 4022: 'tls', 4023: 'slow', 4024: 'notours', 4025: 'line' }; // it goes on trying. From 4010 on: only on somebody else's board, said by host/joined.mjs
const now = () => Date.now();

export class Sync {
  // o: {live: 'ws://…/live', http: 'http://…', at: where the board's own addresses begin ('/api/b/'), board, who: {key | token, member, secret, name, color}, store: {get, set, remove, keys}, WebSocket, fetch}
  constructor(o) {
    this.api = `${o.http}${o.at || '/api/b/'}${o.board}`; Object.assign(this, { o, board: o.board, who: { ...o.who }, store: o.store || null, base: new Map(), view: new Map(), epoch: '', rev: -1, queue: [], unsafe: [], c: newId(10), n: 0, state: 'off', tries: 0, me: null, members: new Map(), peers: new Map(), side: { timer: null, vote: null, priv: null, show: null }, past: [], sets: [], rights: allMay(), followed: { on: [], off: [] }, hush: new Map(), skew: 0, undos: [], redos: [], texts: new Map(), ears: {}, orphans: [] });
    this.fetch = o.fetch || ((...a) => fetch(...a)); this.WS = o.WebSocket || globalThis.WebSocket;
    this.pick();
  }
  on(name, f) { (this.ears[name] ||= []).push(f); return this; }
  say(name, v) { for (const f of this.ears[name] || []) f(v); }

  // ---- own edits
  // steps: a list; o.gesture: steps of one movement of the hand count as one for undo; o.undo === false: not undoable. False when a step isn't allowed at all.
  edit(steps, o = {}) {
    if (!this.mayEdit()) return false;
    const list = [], hidden = []; let bad = false;
    const seen = new Map(), get = (id) => (seen.has(id) ? seen.get(id) : this.view.get(id));
    for (const s of steps) {
      if (s[0] === '+') { const x = cleanObject({ ...s[1], by: s[1].by || this.me?.id }); if (!x) { bad = true; continue; } const was = get(x.id); if (!was) { list.push(['+', x]); seen.set(x.id, x); }
        else if (isSpot(x.t)) { const p = Object.fromEntries(Object.entries(s[1]).filter(([k, v]) => !['id', 't', 'by', 'at', 'o', 'r', 'c'].includes(k) && JSON.stringify(v) !== JSON.stringify(was[k] ?? empty(x.t, k)))), q = cleanProps(x.t, p); if (q) { if ('tx' in q && !('rt' in q) && (was.rt?.length || s[1].rt?.length)) q.rt = x.rt || []; list.push(['=', x.id, q]); seen.set(x.id, { ...was, ...q }); } } }
      else if (s[0] === '=') {
        const was = get(s[1]); if (!was) continue; const p = cleanProps(was.t, s[2]); if (!p) { bad = true; continue; }
        if ('tx' in p && !('rt' in p) && was.rt?.length) p.rt = [];
        const same = (k) => JSON.stringify(p[k]) === JSON.stringify(was[k] ?? empty(was.t, k)), words = 'tx' in p && !same('tx'); // looks go along with new words even when they stay the same, or the host clears them
        for (const k in p) if (same(k) && !(was.pv && (k === 'tx' || k === 'rt')) && !(k === 'rt' && words && p.rt.length)) delete p[k];
        if (Object.keys(p).length) { list.push(['=', s[1], p]); seen.set(s[1], { ...was, ...p }); }
      } else if (get(s[1])) { list.push(['-', s[1]]); seen.set(s[1], null); }
    }
    if (this.side.priv) for (const s of list) { const n = s[0] === '=' ? this.view.get(s[1]) : s[1]; if (n?.t === 'note' && s[0] !== '-') { const p = s[0] === '=' ? s[2] : s[1], h = this.hush.get(n.id); if ('tx' in p || 'rt' in p) hidden.push([n.id, { tx: p.tx ?? h?.tx ?? n.tx, rt: p.rt ?? ('tx' in p ? [] : h?.rt || []) }]); } }
    if (list.length) { if (o.undo !== false) this.remember(o.into || this.undos, list, o.gesture); if (!o.into) this.redos = []; for (const [id, h] of hidden) this.hush.set(id, h); this.run(list, o.gesture); }
    return !bad;
  }
  // The text to show for a note while private notes are on: the own one, or `hidden` for somebody else's
  words(o) { if (!o.pv && !this.hush.has(o.id)) return { tx: o.tx || '', rt: o.rt || [], hidden: false }; const h = this.hush.get(o.id); return h ? { tx: h.tx, rt: h.rt || [], hidden: false, own: true } : { tx: '', rt: [], hidden: true }; }
  mayEdit() { return !this.me || this.me.role === 'edit' || this.me.role === 'host' || this.me.role === 'comment'; }
  run(list, gesture) {
    const ids = new Set();
    for (const s of list) {
      let e = this.queue[this.queue.length - 1];
      const heavy = s[0] === '+' ? weight(s[1]) * 1.6 + 200 : 80 + (s[2]?.tx ? s[2].tx.length * 3 : 0) + (s[2]?.p ? s[2].p.length * 7 : 0);
      if (!e || e.sealed || e.c !== this.c || e.gesture !== gesture || e.ops.length >= LIMITS.opsPerEdit || e.heavy + heavy > LIMITS.editBytes * 0.6 || (!gesture && now() - e.at > 40)) { e = { c: this.c, n: ++this.n, ops: [], by: new Map(), old: {}, heavy: 0, gesture, at: now(), sent: false, sealed: false }; this.queue.push(e); }
      e.heavy += heavy;
      const id = stepId(s), had = e.by.get(id), last = had && had[had.length - 1];
      if (s[0] === '=' && s[2].tx !== undefined && !(id in e.old)) e.old[id] = this.base.get(id)?.tx ?? null;
      if (s[0] === '=' && s[2].tx !== undefined) { let t = this.texts.get(id); if (!t) this.texts.set(id, t = new Set()); t.add(s[2].tx); if (t.size > 400) t.delete(t.values().next().value); }
      if (s[0] === '=' && last && last[0] === '=') Object.assign(last[2], s[2]);
      else if (s[0] === '=' && last && last[0] === '+') Object.assign(last[1], s[2]);
      else { const own = s[0] === '=' ? ['=', id, { ...s[2] }] : s[0] === '+' ? ['+', { ...s[1] }] : s; e.ops.push(own); if (had) had.push(own); else e.by.set(id, [own]); }
      apply(this.view, s); ids.add(id);
    }
    this.keepSoon(); this.pumpSoon(); this.say('change', ids);
  }

  // ---- undo: for each object of an edit, how it was before. Undo and redo are ordinary edits, worked out against the board of now.
  remember(stack, list, gesture) {
    let e = stack[stack.length - 1];
    if (!e || !gesture || e.gesture !== gesture) { e = { gesture, was: new Map() }; stack.push(e); if (stack.length > 300) stack.shift(); }
    const seen = new Map();
    for (const s of list) {
      const id = stepId(s); let cur = seen.has(id) ? seen.get(id) : this.view.get(id) || null; if (cur && this.hush.has(id) && !seen.has(id)) cur = { ...cur, ...this.hush.get(id) }; let w = e.was.get(id);
      if (!w) e.was.set(id, w = { obj: cur, keys: new Set(), gone: false });
      if (s[0] === '=') { for (const k in s[2]) if (!w.keys.has(k)) { w.keys.add(k); if (w.obj && w.obj !== cur && cur) w.obj = { ...w.obj, [k]: cur[k] }; } seen.set(id, { ...cur, ...s[2] }); }
      else if (s[0] === '-') { w.gone = true; seen.set(id, null); } else { w.gone = false; seen.set(id, s[1]); }
    }
  }
  turn(from, into) {
    const e = from.pop(); if (!e) return null;
    const list = [];
    for (const [id, w] of e.was) {
      const cur = this.view.get(id);
      if (!w.obj) { if (cur) list.push(['-', id]); }
      else if (w.gone) { if (!cur) list.push(['+', w.obj]); }
      else if (cur && w.keys.size) list.push(['=', id, Object.fromEntries([...w.keys].map((k) => [k, w.obj[k] ?? empty(w.obj.t, k)]))]);
    }
    this.edit(list, { into, gesture: 'turn' + newId(6) });
    return [...e.was.keys()].filter((id) => this.view.has(id));
  }
  undo() { return this.turn(this.undos, this.redos); }
  redo() { return this.turn(this.redos, this.undos); }

  // ---- sending
  pumpSoon() { if (!this.pumping) this.pumping = setTimeout(() => { this.pumping = null; this.pump(); }, 30); }
  pump() {
    if (this.state !== 'live') return;
    let away = 0; for (const e of this.queue) if (e.sent) away++;
    for (const e of this.queue) { if (e.sent) continue; if (away >= 8) return; e.sent = e.sealed = true; away++; this.send({ t: 'tx', c: e.c, n: e.n, ops: e.ops }); }
  }
  send(m) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(m)); return true; } return false; }
  at(a) { this.here = a; if (!this.atTimer) { const f = () => { this.atTimer = null; if (this.here && this.state === 'live') this.send({ t: 'at', ...this.here }); this.here = null; }; this.atTimer = setTimeout(f, 50); } }
  get unsaved() { return this.queue.length + this.unsafe.length; }

  // ---- the connection
  start() { this.wanted = true; this.connect(); }
  stop() { this.wanted = false; this.keep(); clearTimeout(this.again); clearTimeout(this.pumping); this.pumping = null; clearTimeout(this.atTimer); this.atTimer = null; clearInterval(this.watch); clearTimeout(this.keepTimer); this.drop(); this.set('off'); }
  set(s, why = '') { if (this.state !== s || this.why !== why) { this.state = s; this.why = why; this.say('state', s); } }
  drop() { const w = this.ws; this.ws = null; if (w) { w.onopen = w.onmessage = w.onclose = null; w.onerror = () => {}; w.close(); } } // onerror: in Node, closing before it was open raises an error event
  connect() {
    clearTimeout(this.again); this.drop(); if (!this.wanted) return;
    this.set('connecting', this.why);
    let w; try { w = this.ws = new this.WS(this.o.live); } catch { return this.lost(); }
    this.heard = now(); clearInterval(this.watch); this.watch = setInterval(() => { if (now() - this.heard > (this.state === 'live' ? 80_000 : 30_000)) this.lost(); }, 5000); this.watch.unref?.();
    const turn = this.round = (this.round || 0) + 1;
    w.onopen = () => { const { key, token, member, secret, name, color, pass } = this.who; w.send(JSON.stringify({ t: 'hello', v: PROTOCOL, board: this.board, ...(key ? { key, pass } : { token, member, secret, pass }), name, color })); };
    w.onmessage = (e) => { this.heard = now(); if (turn === this.round) this.read(JSON.parse(e.data)); };
    w.onclose = (e) => { if (turn === this.round) this.lost(e.code); }; w.onerror = () => {};
  }
  lost(code) {
    this.drop(); clearInterval(this.watch); this.round++; this.safeRev = -1; for (const e of this.queue) e.sent = false; this.peers.clear(); this.say('peers'); this.keepSoon();
    if (FINAL[code] && !(code === 4007 && this.rev >= 0)) { this.wanted = false; return this.set('out', FINAL[code]); }
    if (!this.wanted) return;
    this.set('waiting', LATER[code] || ''); // unread, and the board is here: this copy stays and goes on trying
    const ms = Math.min(10_000, 400 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6); this.again = setTimeout(() => this.connect(), code === 4003 ? Math.max(4000, ms) : ms);
  }
  hurry() { if (this.state === 'waiting') { this.tries = 0; this.connect(); } }

  read(m) {
    switch (m.t) {
      case 'welcome':
        if (this.me && this.blind(this.me.role) && !this.blind(m.me.role)) this.epoch = ''; // now there is more to see: a whole copy
        this.me = { ...m.me, peer: m.you }; this.session = m.session; this.name = m.board.name; this.limits = m.limits; this.rights = allMay(m.may); this.trouble = m.trouble; this.had = m.seqs; this.setMembers(m.members);
        if (m.me.secret) { this.who.member = m.me.id; this.who.secret = m.me.secret; this.say('secret', { member: m.me.id, secret: m.me.secret }); }
        if (m.wiped) this.forget(m.wiped); this.say('welcome', m);
        if (this.rev >= 0 && this.epoch === m.epoch) this.send({ t: 'from', e: this.epoch, r: this.rev }); else this.whole();
        break;
      case 'reload': this.epoch = ''; if (this.state === 'live') { this.set('loading'); for (const e of this.queue) e.sent = false; } this.whole(); break;
      case 'tx': { const ids = new Set(); for (const e of m.l) this.take(e, ids); if (ids.size) { for (const id of ids) this.again1(id); if (this.state === 'live') this.say('change', ids); } this.pumpSoon(); break; }
      case 'live': this.live(m); break;
      case 'safe': { this.safeRev = m.r; const before = this.unsafe.length; this.unsafe = this.unsafe.filter((e) => e.r > m.r); if (before !== this.unsafe.length) { this.keepSoon(); this.say('saved'); } break; }
      case 'had': case 'no': {
        const i = this.queue.findIndex((e) => e.c === m.c && e.n === m.n); if (i < 0) break;
        const [e] = this.queue.splice(i, 1), ids = new Set(e.by.keys()); for (const id of ids) this.again1(id); this.say('change', ids); this.keepSoon(); this.pumpSoon();
        if (m.t === 'no' && m.why === 'private') for (const id of ids) this.hush.delete(id); // somebody else's words, not mine
        if (m.t === 'no') this.say('refused', { why: m.why, ops: e.ops });
        break;
      }
      case 'at': for (const [id, a] of Object.entries(m.p)) { if (id === this.me.peer) continue; if (a) this.peers.set(id, a); else this.peers.delete(id); } this.say('peers'); break;
      case 'who': this.setMembers(m.l); break;
      case 'side': this.skew = m.now - now(); this.side = { timer: m.timer, vote: m.vote, priv: m.priv || null, show: m.show || null }; if (!m.priv && this.hush.size) { const ids = new Set(this.hush.keys()); this.hush.clear(); this.say('change', ids); } this.say('side'); break;
      case 'past': this.past = m.l; this.sets = m.sets || []; this.say('past'); break;
      case 'follow': this.followed = { on: m.on, off: m.off }; this.say('follow'); break;
      case 'missed': this.say('missed', { ...m, again: !!this.wasLive }); break;
      case 'hush': for (const [id, h] of Object.entries(m.l)) this.hush.set(id, h); this.say('change', new Set(Object.keys(m.l))); break;
      case 'fly': this.say('fly', m); break;
      case 'ask': this.say('ask', m); break;
      case 'revived': this.say('revived', m.ids); break;
      case 'role': { const more = this.blind(this.me.role) && !this.blind(m.role); this.me = { ...this.me, role: m.role, co: m.co ? 1 : 0 }; this.say('role'); if (more) this.read({ t: 'reload' }); break; }
      case 'may': this.rights = allMay(m.may); this.say('may'); break;
      case 'board': this.name = m.name; this.say('name'); break;
      case 'trouble': this.trouble = m.why; this.say('trouble', m.why); break;
      case 'come': this.say('come', m); break;
      case 'sorry': this.say('sorry', m); break;
      case 'left': this.say('left'); break; // somebody else's board: something on it is unknown here
      case 'bye': this.why = m.why; break;
    }
  }
  // Things the host has deleted everywhere, older versions too: no undo and nothing kept here holds them any longer. What is still to be sent stays as it is, the host leaves them out
  forget(ids) {
    const out = new Set(ids); for (const id of ids) { this.texts.delete(id); this.hush.delete(id); }
    for (const l of [this.undos, this.redos]) { for (const e of l) for (const id of e.was.keys()) if (out.has(id)) e.was.delete(id); l.splice(0, l.length, ...l.filter((e) => e.was.size)); }
  }
  blind(role) { return role !== 'edit' && role !== 'host'; } // gets no presenter's notes
  setMembers(l) { this.members = new Map(l.map((x) => [x.id, x])); this.say('members'); }
  async whole() {
    const turn = this.round, session = this.session; if (this.fetching === turn) return; this.fetching = turn;
    try {
      const r = await this.fetch(`${this.api}/all`, { headers: { 'x-session': session }, cache: 'no-store' });
      if (turn !== this.round) return;
      if (r.status === 429) { const { ms } = await r.json(); this.fetching = 0; setTimeout(() => { if (turn === this.round) this.whole(); }, Math.min(10_000, ms || 1000)); return; }
      if (!r.ok) throw new Error('whole ' + r.status);
      const b = await r.json(); if (turn !== this.round) return;
      this.base = new Map(b.objs.map((x) => [x.id, x])); this.epoch = b.e; this.rev = b.r; this.fresh = true; this.fetching = 0; this.heard = now();
      this.send({ t: 'from', e: b.e, r: b.r });
    } catch { this.fetching = 0; if (turn === this.round) this.lost(); }
  }
  // One edit in the host's order
  take(e, ids) {
    if (e.r <= this.rev) return;
    for (const s of e.ops) { apply(this.base, s); ids.add(stepId(s)); }
    this.rev = e.r;
    const i = this.queue.findIndex((q) => q.c === e.c && q.n === e.n);
    if (i >= 0) { const [q] = this.queue.splice(i, 1); for (const id of q.by.keys()) ids.add(id); q.r = e.r; if (!(e.r <= this.safeRev)) this.unsafe.push(q); this.keepSoon(); }
  }
  again1(id) { // the shown state of one object: the host's, then the own steps on their way
    let o = this.base.get(id); const m = new Map(o ? [[id, o]] : []);
    for (const e of this.queue) { const l = e.by.get(id); if (l) for (const s of l) apply(m, s); }
    o = m.get(id); if (o) this.view.set(id, o); else this.view.delete(id);
  }
  live(m) {
    this.safeRev = m.safe;
    // What the host already has is done. What it had before a crash but not on its disk goes first in line again.
    const done = (e) => e.n <= (this.had[e.c] || 0), again = this.unsafe.filter((e) => !done(e)); for (const e of again) { e.sent = false; delete e.r; }
    this.unsafe = this.unsafe.filter((e) => done(e) && e.r > m.safe);
    if (m.r > m.safe) for (const e of this.queue) if (done(e)) { e.r = m.r; this.unsafe.push(e); } // taken, but not on the disk yet
    this.queue = [...again, ...this.queue.filter((e) => !done(e))];
    this.twoTexts();
    if (this.fresh || again.length || this.state !== 'live') { this.fresh = false; this.view = new Map(this.base); const touched = new Set(); for (const e of this.queue) for (const id of e.by.keys()) touched.add(id); for (const id of touched) this.again1(id); }
    this.peers = new Map(Object.entries(m.p).filter(([, a]) => a)); this.tries = 0; this.keepSoon();
    this.set('live'); setTimeout(() => { this.wasLive = true; }, 1000); this.say('change', null); this.say('peers'); this.pump();
  }
  // Text written while the connection was gone, and somebody else wrote in the same note meanwhile: theirs stays, the own text becomes a note beside it.
  twoTexts() {
    for (const e of [...this.queue]) for (const s of [...e.ops]) {
      if (s[0] !== '=' || s[2].tx === undefined || !(s[1] in e.old)) continue;
      const o = this.base.get(s[1]), mine = s[2].tx, was = e.old[s[1]];
      if (!o || o.pv || was === null || o.tx === was || o.tx === mine || this.texts.get(s[1])?.has(o.tx) || !mine.trim()) continue;
      const last = [...this.queue].reverse().find((q) => q.by.get(s[1])?.some((x) => x[0] === '=' && x[2].tx !== undefined)); // only the last of several
      const rt = s[2].rt || []; delete s[2].tx; delete s[2].rt; if (last !== e) continue;
      if (!['note', 'text', 'shape', 'card', 'node'].includes(o.t)) continue;
      const copy = cleanObject({ ...o, rt, id: newId(), y: Math.min(o.y + o.h + 20, LIMITS.coord), tx: mine, lk: 0, by: this.me.id }); if (!copy) continue;
      e.ops.push(['+', copy]); e.by.set(copy.id, [e.ops[e.ops.length - 1]]); this.say('twotexts', copy.id);
    }
    for (const e of this.queue) { e.ops = e.ops.filter((s) => s[0] !== '=' || Object.keys(s[2]).length); if (!e.ops.length) e.ops.push(['-', 'nothing']); }
  }

  // ---- unsent work also lies in the browser's storage, one entry for each open page
  keepSoon() { if (this.store && !this.keepTimer) this.keepTimer = setTimeout(() => { this.keepTimer = null; this.keep(); }, 250); }
  keep() {
    if (!this.store) return; const key = `q:${this.board}:${this.c}`, own = [...this.unsafe, ...this.queue].filter((e) => e.c === this.c);
    for (const e of own) e.sealed = true; // stored or sent once: this number never gets other contents any more
    if (own.length) { if (!this.store.set(key, JSON.stringify(own.map((e) => ({ n: e.n, ops: e.ops, old: e.old }))))) this.say('storefull'); this.kept = true; } else if (this.kept) { this.store.remove(key); this.kept = false; }
    for (const o of [...this.orphans]) if (![...this.unsafe, ...this.queue].some((e) => e.c === o.c)) { if (this.store.get(o.key) === o.text) this.store.remove(o.key); this.orphans.splice(this.orphans.indexOf(o), 1); }
  }
  pick() { // left over from a page that was closed before everything was sent
    if (!this.store) return; const start = `q:${this.board}:`;
    for (const key of this.store.keys()) {
      if (!key.startsWith(start)) continue; const text = this.store.get(key), c = key.slice(start.length); let l; try { l = JSON.parse(text); } catch { this.store.remove(key); this.damaged = true; continue; }
      this.orphans.push({ key, text, c });
      for (const e of l) { const by = new Map(); for (const s of e.ops) { const id = stepId(s); if (by.has(id)) by.get(id).push(s); else by.set(id, [s]); } this.queue.push({ c, n: e.n, ops: e.ops, by, old: e.old || {}, heavy: 0, at: 0, sent: false, sealed: true, orphan: true }); }
    }
  }

  // ---- rights. `rights` holds what the host has set (MAY in schema.js); event 'may' when it changes, 'role' when the own role or `me.co` does.
  get boss() { return this.me?.role === 'host' || (this.me?.role === 'edit' && !!this.me.co); } // host or co-host
  // May I? save (the buttons), lead (timer, voting, private notes, bring everyone), lock, back, react, priv (end private notes others began)
  may(k) { const v = this.rights[k], edits = !this.blind(this.me?.role); if (k === 'react' || k === 'name') return !!v; if (k === 'save' && v === 'all') return true; return this.boss || (edits && v !== 'host' && !!v); }
  setMay(set) { return this.send({ t: 'may', set }); }              // host, co-host: {lock: 0, …}
  setRole(id, role) { return this.send({ t: 'role', id, role }); }  // host, co-host: 'view' | 'comment' | 'edit'
  coHost(id, on) { return this.send({ t: 'co', id, on: !!on }); }   // host only; the person has to be an editor
  sendAway(id) { return this.send({ t: 'remove', id }); }           // host, co-host. All links of the board change with it
  letBack(id) { return this.send({ t: 'back', id }); }              // host; a co-host only whom a co-host sent away
  // ---- comments. Whoever began a comment or is named in it follows it by themselves; follow(id, false) leaves it, true follows any.
  // Event 'follow' when that changes. Name everybody with the id EVERYONE (schema.js) in `mn`.
  // Event 'missed' once after coming in, when something happened since the last visit: {since, l: [{id, t, th, by, at, k: 'named' | 'all' | 'answer', tx}], n: how many (l holds the newest 100),
  // say: lines of chat, things: how many things others changed, people: [ids], again: true when this page was only without connection for a while}
  follow(th, on = true) { return this.send({ t: 'follow', th, on: !!on }); }
  follows(th, answers = [...this.view.values()].filter((o) => o.t === 'msg' && o.th === th)) { const c = this.view.get(th); return !!c && follows(this.me?.id, c, answers, this.followed.on, this.followed.off); }

  // ---- votings prepared for later: `sets` [{id, name, max, one, ms, area, frame, kinds, by, at}], event 'past'. Only for whom `may('lead')`
  keepVote(set) { return this.send({ ...set, t: 'vote', do: 'keep' }); } // with `id`: changes that one
  startVote(id) { return this.send({ t: 'vote', do: 'start', set: id }); } // it stays on the list
  dropVote(id) { return this.send({ t: 'vote', do: 'drop', id }); }
  // Private notes. anon: nobody is ever told who wrote what: notes and other things made meanwhile are by ANON (schema.js), no mouse pointers, side.priv.anon is 1; each doesn't go with it
  startPrivate({ each = false, anon = false } = {}) { return this.send({ t: 'priv', do: 'start', each: each ? 1 : 0, anon: anon ? 1 : 0 }); }

  // Before joining: does the board ask for a name ({name: 0|1}), has it a password ({pass: 0|1})? Null when the link is not good.
  static async door({ http, board, token, fetch: f = fetch }) { const r = await f(`${http}/api/b/${board}/door`, { method: 'POST', body: JSON.stringify({ token }) }); return r.ok ? r.json() : null; }

  // ---- pictures
  async putPicture(blob) {
    for (let n = 0; ; n++) {
      const r = await this.fetch(`${this.api}/pic`, { method: 'POST', headers: { 'x-session': this.session, 'content-type': 'application/octet-stream' }, body: blob });
      if (r.ok) return r.json();
      const m = await r.json().catch(() => ({})); if (r.status === 429 && n < 5) { await new Promise((k) => setTimeout(k, Math.min(8000, m.ms || 1500))); continue; }
      throw new Error(m.why || 'error');
    }
  }
  // What was taken away ('gone') or who changed what ('acts'), newest first, 500 at a time; the list's `more` says that there are
  // older ones: ask again with from = how many you have. revive(entry.i) brings one back.
  async lately(what, from = 0) { const r = await this.fetch(`${this.api}/${what}${from ? '/' + from : ''}`, { headers: { 'x-session': this.session } }); if (!r.ok) throw new Error(what + ' ' + r.status); const { l, more } = await r.json(); l.more = !!more; return l; }
  revive(id) { return this.send({ t: 'revive', id }); }
  async getPicture(src) { const r = await this.fetch(`${this.api}/pic/${src}`, { headers: { 'x-session': this.session } }); if (!r.ok) throw new Error('picture ' + r.status); return r.blob(); }
}
