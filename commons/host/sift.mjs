/* What a friend's host sends, built new from checked values before the page sees any of it. The same rules (schema.js) that keep a guest's
   edits in order keep their host in order here: a strange host can do no more to this page than a guest could. What does not fit is left
   out and counted, so that the page can say that something is missing. */
import { ANON, LIMITS, TYPES, allMay, apply, cleanBoardName, cleanName, cleanObject, cleanProps, cleanText, depth, depthOf, isId, isTalk, lettersOf, newId, tooDeep, tooMany, weight } from '../app/page/shared/schema.js';

const MOST = { objects: LIMITS.objects * 1.1, weight: LIMITS.weight * 1.1, people: 2000, peers: 400, entries: 20_000, ops: 60_000, steps: 200_000 };
const heavy = (o) => weight(o, lettersOf); // as their host may count it, also an older one. How many bytes may come at all is up to join-line.mjs
export class Odd extends Error {} // so far from a board that the connection ends
const whole = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(v) && v >= 0 && v <= max ? v : 0), flag = (v) => (v ? 1 : 0), list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []), ids = (v, max) => list(v, max).filter(isId), id = (v) => (isId(v) ? v : '');
const pairs = (v, max) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).slice(0, max) : []), text = (v, max) => (typeof v === 'string' ? cleanText(v.slice(0, max), max, false) : '');
const word = (v) => (typeof v === 'string' && /^[a-z]{1,20}$/.test(v) && !(v in Object.prototype) ? v : ''), n2 = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LIMITS.coord ? Math.round(v * 100) / 100 : null);
const view = (v) => { const l = Array.isArray(v) && v.length === 4 ? v.map(n2) : [null]; return l.includes(null) || !(l[2] > 0 && l[3] > 0) ? null : l; }, counts = (v) => Object.fromEntries(pairs(v, MOST.objects).filter(([k, n]) => isId(k) && whole(n, 1e6)));
export const isEpoch = (v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v), isSession = (v) => typeof v === 'string' && /^[\w-]{16,100}$/.test(v), isSecret = isSession;
const REFUSALS = ['big', 'disk', 'picture', 'full', 'view', 'may', 'session', 'wait', 'busy'];
const role = (v) => (['view', 'comment'].includes(v) ? v : v === 'edit' || v === 'host' ? 'edit' : 'view'); // never the host: nobody is that on somebody else's board

const person = (m, me) => (isId(m?.id) ? { id: m.id, name: cleanName(m.name) || 'Guest', color: whole(m.color, 11), role: m.role === 'host' && m.id !== me ? 'host' : role(m.role), here: !!m.here, ...(m.co ? { co: 1 } : {}), ...(m.hand ? { hand: whole(m.hand) } : {}), ...(m.ban ? { ban: m.ban === 2 ? 2 : 1 } : {}) } : null);
const people = (l, me) => list(l, MOST.people).map((m) => person(m, me)).filter(Boolean);
function place(a) { // where somebody is
  if (!a || typeof a !== 'object' || !isId(a.m)) return 0; const o = { m: a.m }, x = n2(a.x), y = n2(a.y), v = view(a.v), c = text(a.c, 200); if (x !== null && y !== null) { o.x = x; o.y = y; } if (v) o.v = v; if (Array.isArray(a.s)) o.s = ids(a.s, 30); if (isId(a.e)) o.e = a.e; if (isId(a.f)) o.f = a.f; if (c) o.c = c; if (a.l === 1) o.l = 1; return o;
}
const places = (p) => Object.fromEntries(pairs(p, MOST.peers).filter(([k]) => isId(k)).map(([k, a]) => [k, place(a)]));
const setup = (v) => ({ name: text(v.name, LIMITS.title), max: whole(v.max, LIMITS.votes) || 1, one: flag(v.one), area: view(v.area), frame: id(v.frame), kinds: list(v.kinds, 20).filter((t) => typeof t === 'string' && Object.hasOwn(TYPES, t)) });
function side(m) {
  const { timer: T, vote: V, priv: P, show: S } = m;
  return { t: 'side', now: whole(m.now), timer: T && typeof T === 'object' ? { ...(T.end ? { end: whole(T.end) } : { left: whole(T.left) }), total: whole(T.total) || 1, by: id(T.by) } : null,
    vote: V && typeof V === 'object' && isId(V.id) ? { id: V.id, ...setup(V), open: flag(V.open), by: id(V.by), end: whole(V.end), mine: counts(V.mine), cast: whole(V.cast, 1e9), done: ids(V.done, MOST.people), ...(V.open ? {} : { all: counts(V.all) }) } : null,
    priv: P && typeof P === 'object' ? { by: id(P.by), each: flag(P.each), end: whole(P.end), ...(P.anon ? { anon: 1 } : {}), ...(isId(P.who) ? { who: P.who } : {}) } : null, show: S && isId(S.by) && isId(S.id) ? { by: S.by, id: S.id } : null };
}
const past = (v) => (isId(v?.id) ? { id: v.id, name: text(v.name, LIMITS.title), at: whole(v.at, 8e15), max: whole(v.max, LIMITS.votes) || 1, people: whole(v.people, 1e6), all: counts(v.all), names: Object.fromEntries(pairs(v.names, MOST.objects).filter(([k]) => isId(k)).map(([k, s]) => [k, text(s, 60)])) } : null);
const named = (v) => (isId(v?.id) ? { id: v.id, ...setup(v), ms: whole(v.ms, 30 * 864e5), by: id(v.by), at: whole(v.at, 8e15) } : null);
const news = (v) => (isId(v?.id) && typeof v.t === 'string' && isTalk(v.t) && ['named', 'all', 'answer'].includes(v.k) ? { id: v.id, t: v.t, th: id(v.th), by: id(v.by), at: whole(v.at, 8e15), k: v.k, tx: text(v.tx, 140) } : null);

// Lists asked for one page at a time: what was taken away (gone), who changed what (acts)
export function lately(what, m) {
  const l = list(m?.l, 500).map(what === 'gone' ? (b) => (isId(b?.i) ? { i: b.i, m: id(b.m), at: whole(b.at, 8e15), n: whole(b.n, 1e6), l: list(b.l, 5).filter((o) => typeof o?.t === 'string' && Object.hasOwn(TYPES, o.t)).map((o) => ({ t: o.t, tx: text(o.tx, 80) })) } : null)
    : (a) => (isId(a?.id) && ['+', '=', '-'].includes(a.k) && typeof a.t === 'string' && Object.hasOwn(TYPES, a.t) ? { id: a.id, m: id(a.m), at: whole(a.at, 8e15), k: a.k, t: a.t, tx: text(a.tx, 80) } : null)).filter(Boolean); return { l, more: flag(m?.more) };
}

// Their no to something that was asked for over http, in words and numbers the page knows
export function refusal(r) {
  let m = null; if (r.body.length < 10_000) try { m = JSON.parse(r.body.toString('utf8')); } catch { /* not from a host of ours */ }
  const code = [400, 403, 404, 429, 503].includes(r.status) ? r.status : 502; return { code, why: REFUSALS.includes(m?.why) ? m.why : 'error', ...(code === 429 ? { ms: Math.min(10_000, Math.max(200, +m?.ms || 1500)) } : {}) };
}

/* One connection to their board. It keeps the board as this page has it, because a change can only be checked against what it changes:
   nothing may lie in itself, a table may only be so big, and the whole only so heavy. */
export class Sift {
  constructor() { this.objs = new Map(); this.rev = -1; this.epoch = ''; this.load = 0; this.left = 0; this.me = ''; this.cells = new Map(); this.known = new Set(); this.co = 0; }
  lose(n = 1) { this.left += n; }
  put(o) { const was = this.objs.get(o.id); this.load += heavy(o) - (was ? heavy(was) : 0); this.objs.set(o.id, o); if (was && was.t === 'cell' && was.o !== o.o) this.cells.get(was.o)?.delete(o.id); if (o.t === 'cell') { const l = this.cells.get(o.o); if (l) l.add(o.id); else this.cells.set(o.o, new Set([o.id])); } } // cells: table -> its cells
  drop(o) { this.load -= heavy(o); this.objs.delete(o.id); if (o.t === 'cell') this.cells.get(o.o)?.delete(o.id); else if (o.t === 'tab') this.cells.delete(o.id); }
  object(raw) { const o = cleanObject(raw, true); if (!o) { this.lose(); return null; } o.by ||= ANON; o.at = whole(o.at, 8e15); return o; }

  // ---- the whole board
  board(raw) {
    if (!raw || typeof raw !== 'object' || !isEpoch(raw.e) || !Number.isSafeInteger(raw.r) || raw.r < 0 || !Array.isArray(raw.objs) || raw.objs.length > MOST.objects) throw new Odd('board');
    this.objs = new Map(); this.cells = new Map(); this.load = 0; for (const x of raw.objs) { const o = this.object(x); if (o && !this.objs.has(o.id)) this.put(o); if (this.load > MOST.weight) throw new Odd('weight'); }
    for (const o of [...this.objs.values()]) if (o.t === 'cell' && this.objs.get(o.o)?.t !== 'tab') { this.drop(o); this.lose(); }
    this.loosen([...this.objs.keys()]); this.epoch = raw.e; this.rev = this.startRev = raw.r; this.start = new Map(this.objs); this.startLoad = this.load; return { e: this.epoch, r: this.rev, objs: [...this.objs.values()] };
  }
  // The page says from where on it listens: true when that is the board it got from here
  from(e, r) { if (!this.start || e !== this.epoch || r !== this.startRev) return false; this.objs = new Map(this.start); this.cells = new Map(); for (const o of this.objs.values()) if (o.t === 'cell') { const l = this.cells.get(o.o); if (l) l.add(o.id); else this.cells.set(o.o, new Set([o.id])); } this.load = this.startLoad; this.rev = r; return true; }
  // Steps that take things out of rings and out of branches that are too deep, among those that were just put somewhere
  loosen(which) {
    const out = [], get = (i) => this.objs.get(i), loose = (o, k) => { const s = ['=', o.id, { [k]: '' }]; out.push(s); apply(this.objs, s); }, nodes = new Set(), frames = new Set();
    for (const i of which) { const o = get(i); if (!o) continue; if (o.f && depth(get, o) > depthOf(o.t)) loose(o, 'f'); if (o.t === 'frame' && o.f) frames.add(i); if (o.t === 'node' && o.p) nodes.add(i); }
    if (frames.size) { // a frame that brought others along may have pushed those too deep
      for (const o of [...this.objs.values()]) if (o.t === 'frame' && o.f && depth(get, get(o.id)) > depthOf('frame')) loose(get(o.id), 'f');
      for (const o of [...this.objs.values()]) if (o.f && o.t !== 'frame' && depth(get, o) > depthOf(o.t)) loose(o, 'f');
    }
    const ends = new Set(); for (const i of nodes) { const way = new Set(); let o = get(i); while (o?.p && !ends.has(o.id) && !way.has(o.id)) { way.add(o.id); o = get(o.p); } if (o?.p && way.has(o.id)) loose(o, 'p'); for (const w of way) ends.add(w); } // branches that grow out of themselves; ends: from there on it is known to end
    if (nodes.size) for (const i of tooDeep(this.objs.values(), nodes)) loose(get(i), 'p'); return out;
  }
  // ---- one edit. placed: what was put into something, looked at when the whole message is in
  entry(e, placed) {
    if (!e || !Number.isSafeInteger(e.r) || e.r < 1 || !Array.isArray(e.ops) || e.ops.length > MOST.ops) throw new Odd('edit'); if (e.r <= this.rev) return null;
    const ops = [];
    for (const s of e.ops) {
      if (!Array.isArray(s)) { this.lose(); continue; }
      if (s[0] === '+') { const o = this.object(s[1]); if (!o || this.objs.has(o.id)) continue; if (o.t === 'cell' && this.objs.get(o.o)?.t !== 'tab') { this.lose(); continue; } this.put(o); ops.push(['+', o]); if (o.f || o.t === 'node') placed.add(o.id); }
      else if (s[0] === '=') {
        const was = isId(s[1]) ? this.objs.get(s[1]) : null; if (!was) continue; const p = this.props(was.t, s[2]); if (!p) continue; const is = { ...was, ...p }; if (tooMany(is)) { this.lose(); continue; }
        this.put(is); ops.push(['=', was.id, p]); if (p.f || p.p) placed.add(was.id);
      } else if (s[0] === '-') { const was = isId(s[1]) ? this.objs.get(s[1]) : null; if (!was) continue; const cells = was.t === 'tab' ? [...this.cells.get(was.id) || []] : []; this.drop(was); ops.push(['-', was.id]); for (const i of cells) { this.drop(this.objs.get(i)); ops.push(['-', i]); } }
      else this.lose();
      if (this.load > MOST.weight || this.objs.size > MOST.objects) throw new Odd('weight');
    }
    this.rev = e.r; return { r: e.r, m: id(e.m), c: id(e.c), n: whole(e.n), ops };
  }
  props(t, raw) { // all of it, or what of it is known here
    const p = cleanProps(t, raw); if (p || !raw || typeof raw !== 'object' || Array.isArray(raw)) return p; this.lose(); const out = {}; for (const [k, v] of Object.entries(raw).slice(0, 100)) Object.assign(out, cleanProps(t, { [k]: v })); return Object.keys(out).length ? out : null;
  }

  // ---- every other message. null: nothing the page should hear
  message(m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') throw new Odd('message');
    switch (m.t) {
      case 'welcome': {
        const w = m.me; if (!isId(w?.id) || !isSession(m.session) || !isEpoch(m.epoch)) throw new Odd('welcome'); this.me = w.id; this.session = m.session; this.secret = isSecret(w.secret) ? w.secret : ''; this.co = flag(w.co); const members = people(m.members, this.me); this.known = new Set(members.map((p) => p.id));
        return { t: 'welcome', you: id(m.you) || newId(8), me: { id: w.id, role: role(w.role), co: flag(w.co), ...(w.ask === 1 ? { ask: 1 } : {}) }, epoch: m.epoch, rev: whole(m.rev), may: allMay(m.may), board: { name: cleanBoardName(m.board?.name) || 'Board' }, members, seqs: Object.fromEntries(pairs(m.seqs, 200).filter(([k, n]) => isId(k) && whole(n))), trouble: word(m.trouble), limits: { objects: whole(m.limits?.objects, LIMITS.objects) || LIMITS.objects, weight: whole(m.limits?.weight, LIMITS.weight) || LIMITS.weight }, ...(Array.isArray(m.wiped) ? { wiped: m.wiped.slice(0, 5000).filter(isId) } : {}) };
      }
      case 'tx': { const l = [], placed = new Set(); let steps = 0; for (const e of list(m.l, MOST.entries)) { steps += e?.ops?.length || 0; if (steps > MOST.steps) throw new Odd('steps'); const x = this.entry(e, placed); if (x) l.push(x); } if (placed.size && l.length) l.at(-1).ops.push(...this.loosen(placed)); return l.length ? { t: 'tx', l } : null; }
      case 'live': return { t: 'live', r: whole(m.r), safe: whole(m.safe), p: places(m.p) };
      case 'safe': return { t: 'safe', r: whole(m.r) };
      case 'reload': case 'beat': return { t: m.t };
      case 'had': case 'no': return isId(m.c) ? { t: m.t, c: m.c, n: whole(m.n), ...(m.t === 'no' ? { why: word(m.why) || 'bad' } : {}) } : null;
      case 'at': return { t: 'at', p: places(m.p) };
      case 'who': { const l = people(m.l, this.me); this.known = new Set(l.map((p) => p.id)); return { t: 'who', l }; }
      case 'side': return side(m);
      case 'past': return { t: 'past', l: list(m.l, 30).map(past).filter(Boolean), ...(m.sets ? { sets: list(m.sets, 50).map(named).filter(Boolean) } : {}) };
      case 'follow': return { t: 'follow', on: ids(m.on, 500), off: ids(m.off, 500) };
      case 'missed': return { t: 'missed', since: whole(m.since, 8e15), l: list(m.l, 100).map(news).filter(Boolean), n: whole(m.n, 1e6), say: whole(m.say, 1e6), things: whole(m.things, 1e6), people: ids(m.people, 20) };
      case 'hush': { const l = {}; for (const [k, h] of pairs(m.l, MOST.objects)) { const p = isId(k) ? cleanProps('note', { tx: h?.tx, rt: Array.isArray(h?.rt) ? h.rt : [] }) : null; if (p) l[k] = { tx: p.tx, rt: p.rt }; else this.lose(); } return { t: 'hush', l }; }
      case 'fly': { const e = text(m.e, 16); return isId(m.m) && e.trim() ? { t: 'fly', m: m.m, p: id(m.p), e } : null; }
      case 'ask': return isId(m.m) && this.co && this.known.has(m.m) ? { t: 'ask', m: m.m } : null;
      case 'revived': return { t: 'revived', ids: ids(m.ids, MOST.objects) };
      case 'role': this.co = flag(m.co); return { t: 'role', role: role(m.role), co: this.co };
      case 'may': return { t: 'may', may: allMay(m.may) };
      case 'board': return { t: 'board', name: cleanBoardName(m.name) || 'Board' };
      case 'trouble': return { t: 'trouble', why: word(m.why) };
      case 'come': { const v = Array.isArray(m.v) && m.v.length === 4 ? m.v.map(n2) : [null]; return v.includes(null) || !isId(m.m) ? null : { t: 'come', v, m: m.m, p: id(m.p) }; }
      case 'sorry': return { t: 'sorry', why: word(m.why) || 'bad', do: word(m.do) };
      case 'bye': return { t: 'bye', why: word(m.why) };
      default: this.lose(); return null; // a newer host says something this page doesn't know
    }
  }
}
