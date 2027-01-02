// Keeping the drawing: loading it, sending unsaved work to the disk while it is drawn, saving. Needs model.js. Shapes: ../INTERFACE.md.
//
// Four rules, and everything here follows from them:
//  1. One request at a time. Sending, saving, renaming stand in one line, so the disk sees them in the order in which they were asked for,
//     and no request is given up while it may still be worked on.
//  2. What went wrong is never guessed. A refusal is an answer: nothing was done. No answer at all means it may have been done: tiles then
//     go into a new round, and a save is asked for again before anything else is sent.
//  3. The disk has what it said it has, never more. Only an answer makes something "kept" or "saved".
//  4. What is kept belongs to one window. Each Keep has a random key, `page`; when the disk has unsaved work of another window, also of
//     another Easel, it refuses with "other". That work stays as it is, and what is here goes on as a drawing of its own: see apart().
import { AREA, Editor, Refused, TILE_BYTES, fromDocument, settleCel, tilesOf, toDocument, withCels } from './model.js';

export const QUIET = 2000, EVERY = 10000, TICK = 250;           // ms: after the last change, at least this often, how often it looks
export const SLOW = 15000, WAITS = [1000, 2000, 4000, 8000, 15000, 30000];          // ms: no answer for so long is said; before each new try
export const PART = (16 << 20) / TILE_BYTES;                    // tiles in one request
const LEAST = 2048;                                             // a round with fewer tiles than this is never cleared up
const ASK_AGAIN = [500, 1000, 2000];
export const STAND = 2000;                                      // ms: how often it is asked whether Claude's tools have changed the file

const wait = ms => new Promise(r => setTimeout(r, ms));
const same = (a, b) => { for (let i = 0; i < AREA; i++) if (a[i] !== b[i]) return false; return true; };
/** True when Windows takes both for one file. A letter that only looks like another one, such as the Kelvin sign, stays apart. */
export const samePath = (a, b) => !!a && !!b && plain(a) === plain(b);
const plain = p => p.replaceAll('/', '\\').replace(/[^a-z]/g, c => { const l = c.toLowerCase(); return l.toUpperCase() === c ? l : c; });
/** The name of a copy, short enough for a number behind it. Cut by whole characters: half an emoji is no text. */
export const copyOf = name => `${[...name].slice(0, 50).join('')} copy`;
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
/** True when nobody knows whether the request was carried out. */
const noAnswer = e => !(e instanceof Refused) || e.code === 'gone' || e.code === 'fault';

/** The way to the server: api(path) gets, api(path, {json} or {bytes}) sends. Gives JSON, or an ArrayBuffer for raw bytes. Throws Refused
 *  with the server's code and sentence; code "gone": no answer came. */
export function talk(base = '', ask = (...a) => fetch(...a)) {
  return async (path, { json, bytes } = {}) => {
    let answer, body;
    try {
      answer = await ask(base + path, { method: json || bytes ? 'POST' : 'GET', headers: { 'X-Hub': '1', 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' }, body: json ? JSON.stringify(json) : bytes });
      body = answer.ok && !/json/.test(answer.headers.get('Content-Type') ?? '') ? await answer.arrayBuffer() : await answer.json();
    } catch (e) {
      throw new Refused('gone', 'Easel does not answer.', { why: String(e) });
    }
    if (answer.ok) return body;
    const { error = '', code = 'fault', ...more } = typeof body?.error === 'string' ? body : body?.error ?? {};
    throw new Refused(code, error || `Easel answered with the error ${answer.status}.`, more);
  };
}

// ---------------------------------------------------------------- loading
/** Open a drawing. what: {new: {w, h, name, palette}}, {path}, {unsaved: id}, {copy: {folder, round, tag}}, {id, copy: name} or
 *  {import: bytes, name, frame_w, frame_h, reduce}. The Editor has what came with it in .opened: {name, path, stamp, copy, notes}. */
export async function load(api, what) {
  for (let again = false; ; again = true) {
    try { return await loadOnce(api, what); } catch (e) { if (again || e.code !== 'missing' && e.code !== 'short') throw e; }
  }
}
async function loadOnce(api, what) {
  let o = await ask(api, what), waits = !!what.unsaved && !o.copy, id = null, lost = false;
  if (what.path && o.path) {
    // Unsaved work of this drawing is newer than its file: that is what he wants to see, and drawing on from the file would push it out.
    const u = (await api('/api/draw/list')).unsaved.find(x => x.id === o.document.id);
    if (u && u.target && !samePath(u.target, o.path)) id = newId();          // a file copied in Windows: the work belongs to the other one
    else if (u && u.broken) { await api('/api/draw/forget', { json: { id: u.id } }); lost = true; }
    else if (u) { o = await ask(api, { unsaved: u.id }); waits = !o.copy; }
  }
  const ed = new Editor(fromDocument(o.document, await tilesFrom(api, o)));
  if (id) ed.info = { ...ed.info, id };
  if (waits) ed.saved = null;                 // it has never been in a file as it is now
  const { name, path = null, stamp = null, copy = '', notes = [], inside = false, after = null, by = null } = o;
  ed.opened = { name, path, stamp, copy, notes: lost ? [...notes, LOST] : notes, waits, inside, after, by };
  return ed;
}
const LOST = 'There was unsaved work of this drawing too, but it can’t be read. It is in the Bin in Draw, and this is the drawing as it was last saved.';
function ask(api, { new: fresh, import: bytes, ...rest }) {
  if (fresh) return api('/api/draw/new', { json: fresh });
  if (!bytes) return api('/api/draw/open', { json: rest });
  const q = new URLSearchParams(Object.entries(rest).filter(([, v]) => v !== null && v !== undefined));
  return api(`/api/draw/import?${q}`, { bytes });
}
async function tilesFrom(api, { tiles: count, key }) {
  const all = new Uint16Array(count * AREA);
  for (let have = 0; have < count;) {
    const part = new Uint8Array(await tileBytes(api, `/api/draw/tiles?key=${encodeURIComponent(key)}&first=${have + 1}`)), n = part.length / TILE_BYTES;
    if (!n || n % 1 || have + n > count) throw new Refused('short', 'A part of this drawing did not arrive. Please open it again.');
    new Uint8Array(all.buffer).set(part, have * TILE_BYTES);
    have += n;
  }
  return all;
}
async function tileBytes(api, path) {
  for (const ms of ASK_AGAIN) try { return await api(path); } catch (e) { if (e.code !== 'gone') throw e; await wait(ms); }
  return api(path);
}

/** `next`, a State that was loaded anew, with the very cels and tiles of `old` wherever they are equal: an undo step then holds only what
 *  differs, and only that is sent. */
function sharing(old, next) {
  if (old.w !== next.w || old.h !== next.h) return next;
  const done = new Map(), list = [];
  next.layers.forEach((l, i) => {
    const was = old.layers.find(x => x.id === l.id);
    if (was) next.frames.forEach((f, k) => {
      const a = was.cels[old.frames.findIndex(x => x.id === f.id)], b = l.cels[k];
      if (!a || !b) return;
      if (!done.has(b)) done.set(b, new Map());
      if (!done.get(b).has(a)) done.get(b).set(a, settleCel(a, b));          // a cel that several frames share stays shared
      list.push([i, k, done.get(b).get(a)]);
    });
  });
  return withCels(next, list);
}

/** True when both States are the same picture, with the same layers, frames and tags. */
function alike(a, b) {
  const next = sharing(a, b), number = new Map([...tilesOf(a), ...tilesOf(next)].map((t, i) => [t, i])), text = s => JSON.stringify(toDocument(s, {}, {}, t => number.get(t)));
  return text(a) === text(next);
}

// ---------------------------------------------------------------- keeping
/** Keeps one open drawing. on(f): f(what), what: kept, saved, trouble (it began, changed or went), busy (saving began or ended), apart (it
 *  goes on as a copy, .was is the name it had), claude (a change by Claude's tools was taken in, .did says which).   free() is given by main.js: false while the page is out of sight or something
 *  is open, playing or in the hand; then such a change is left alone. */
export class Keep {
  constructor(ed, { name, path = null, stamp = null, waits = false, inside = false, after = null, by = null }, api) {
    Object.assign(this, { ed, name, path, stamp, inside });       // inside: the file is in Easel's own drawings/, the server says so
    this.page = newId();
    this.after = after;               // what this was opened from, when that was unsaved work: the only state of another window it may replace
    this.by = by;                     // and the window that had kept it
    this.mark = after;                // the keptAt of the last state on the disk that is known here
    this.was = ''; this.theirs = false;          // after apart(): the name it had, and whether the other window had unsaved work
    this.api = async (...a) => { this.askedAt = Date.now(); try { return await api(...a); } finally { this.askedAt = null; } };
    this.reads = api;                 // for the question after Claude's changes: no answer to it means no trouble
    this.free = () => true;
    this.asking = null;               // such a question: {at: since when}; let go as soon as anything else is asked for
    this.askNext = 0; this.misses = 0;
    this.stale = false;               // the disk still has kept work that the file has overtaken
    this.did = '';
    this.askedAt = null;              // since when a request waits for its answer
    this.keptAt = null;               // when the disk last got everything, as Date.now()
    this.unsavedSince = null;         // since when something is not in the file
    this.trouble = null;              // {message, since}: the work is not being kept, and why
    this.saving = false;
    this.round = null;                // {gen, sent: how many tiles, number: tile -> its number}
    this.kept = waits ? { state: ed.state, settings: ed.settings, name, saved: false } : null;       // what the disk has
    this.astray = waits;              // the state on the disk was not sent by this window: before a save it has to be
    this.doubt = false;               // a state got no answer: the disk has it, or what is in .kept
    this.unsure = null;               // a save or rename that got no answer
    this.litter = [];                 // [{id, how, after}] kept work nobody needs any more, still to be cleared away
    this.copies = null;               // the tiles of a stroke that isn't finished, as they were sent
    this.line = Promise.resolve();    // the requests, one after the other
    this.waiting = null;              // a send that has not begun yet
    this.working = false;             // a job of the line is being done
    this.seen = null;                 // the State at the last look
    this.changed = this.since = 0;    // the last change; the first one that is not kept (0: none)
    this.fails = 0;
    this.pause = 0;                   // no try before this time
    this.timer = null;
    this.listeners = new Set();
  }
  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  tell(what) { for (const f of this.listeners) f(what, this); }

  start() {
    this.off ??= this.ed.on(() => this.look());
    this.timer ??= setInterval(() => this.tick(), TICK);
    this.look();
    return this;
  }
  destroy() { this.asking = null; clearInterval(this.timer); this.timer = null; this.off?.(); this.off = null; this.listeners.clear(); }

  // ---------------------------------------------------------------- when
  /** True when the disk does not have what is on the screen. */
  get needed() {
    const { ed, kept: k } = this;
    if (ed.work || this.unsure || this.doubt) return true;
    if (!k) return ed.dirty;
    return k.state !== ed.shown || k.saved === ed.dirty || ed.dirty && k.settings !== ed.settings || k.name !== this.name;
  }
  look() {
    const t = Date.now(), { ed } = this;
    if (!ed.dirty) this.unsavedSince = null; else this.unsavedSince ??= t;
    if (!this.needed) { this.since = 0; this.seen = ed.shown; return; }
    if (ed.work || ed.shown !== this.seen || !this.since) { this.seen = ed.shown; this.changed = t; }      // a stroke tells nobody that it goes on
    this.since ||= t;
  }
  tick() {
    this.look();
    const t = Date.now();
    if (this.askedAt !== null && t - this.askedAt >= SLOW) this.worry('Easel has not answered for a while.');
    if (this.working) return;
    if (this.asking && t - this.asking.at >= SLOW) this.missed();
    if (!this.asking && t >= this.askNext && this.quiet) this.askClaude();
    if (!this.since) this.well();
    else if (t >= this.pause && (t - this.changed >= QUIET || t - this.since >= EVERY - TICK)) this.now().catch(() => {});        // fail() has noted it
  }

  // ---------------------------------------------------------------- the line
  add(job) {
    this.asking = null;
    const p = this.line.then(async () => {
      this.working = true;
      try { await this.sure(); return await job(); } finally { this.working = false; }
    });
    this.line = p.catch(() => {});      // whoever asked hears of it; the next one goes on
    return p;
  }
  /** The disk has it: whatever was wrong is over. */
  well() {
    this.fails = this.pause = 0;
    if (this.trouble) { this.trouble = null; this.tell('trouble'); }
  }
  fail(e) {
    this.pause = Date.now() + WAITS[Math.min(this.fails++, WAITS.length - 1)];
    if (this.fails > 1) this.worry(e instanceof Refused ? e.message : `Something in Easel went wrong: ${e.message}`);
  }
  worry(message) {
    if (this.trouble?.message === message) return;
    this.trouble = { message, since: this.trouble?.since ?? Date.now() };
    this.tell('trouble');
  }

  /** Send at once. Resolves when the disk has everything that was there at this moment. whole: also when nothing is waiting, so that the
   *  server can export it. */
  now(whole = false) {
    if (this.waiting && !whole) return this.waiting;
    const p = this.add(async () => {
      if (this.waiting === p) this.waiting = null;
      this.look();
      if (!this.needed && !(whole && this.kept === null)) { this.well(); return this.keptAt; }
      await this.put(this.all());
      return this.keptAt;
    });
    p.catch(e => { if (this.waiting === p) this.waiting = null; this.fail(e); });
    if (!whole) this.waiting = p;
    return p;
  }

  /** What is on the screen, as put() takes it. */
  all() { const { ed } = this; return { state: this.snapshot(), settings: ed.settings, name: this.name, saved: !ed.dirty }; }
  /** What is on the screen as a State that no longer changes. The tiles of a stroke that is being drawn are copied: they go on changing. */
  snapshot() {
    const { work: w, shown } = this.ed;
    if (!w) { this.copies = null; return shown; }
    if (this.copies?.work !== w) this.copies = { work: w, tiles: [] };
    const { tiles } = this.copies, cel = w.cel.map((t, i) => !w.own[i] ? t : tiles[i] = tiles[i] && same(tiles[i], t) ? tiles[i] : t.slice());
    return withCels(w.base, [[w.from.layer, w.from.frame, settleCel(w.before, cel)]]);
  }

  // ---------------------------------------------------------------- sending
  /** Bring the disk to this: {state, settings, name, saved}. It may be kept as a copy, under another name. */
  async put(what) {
    const t = Date.now();
    for (let again = false, apart = false; ; again = true) {
      try {
        await this.putTiles(what.state);
        const { ed, round } = this, document = toDocument(what.state, what.settings, ed.info, t => round.number.get(t));
        const r = await this.api('/api/draw/state', { json: { id: ed.info.id, page: this.page, after: this.after, gen: round.gen, document, name: what.name, target: this.path, stamp: this.stamp, saved: what.saved } });
        this.kept = what;
        this.after = null;
        this.doubt = this.astray = false;
        this.mark = r.keptAt;
        this.keptAt = r.keptAt * 1000;
        this.well();
        this.look();
        if (this.since) this.since = t;       // what was drawn while this was on its way
        this.tell('kept');
        return;
      } catch (e) {
        if (noAnswer(e)) this.doubt = true;
        if (e.code !== 'disk' && e.code !== 'busy') this.round = null;       // after these two the round on the disk is as it was
        if (e.code === 'other' && !apart) {
          if (what.saved) { this.kept = null; this.doubt = this.stale = false; this.well(); return; }        // it is in the file, so nothing has to be kept
          await this.apart(e);
          what.name = this.name;
          apart = true;
          continue;
        }
        if (again || noAnswer(e) || e.code !== 'send' && e.code !== 'damaged') throw e;
      }
    }
  }
  async putTiles(state) {
    const all = tilesOf(state), { page, after, ed: { info: { id } } } = this;
    let r = this.round, fresh = r ? [...all].filter(t => !r.number.has(t)) : [...all];
    if (!r || r.sent + fresh.length >= LEAST && r.sent + fresh.length > 2 * all.size) {
      const { gen } = await this.api('/api/draw/begin', { json: { id, page, after } });
      r = this.round = { gen, sent: 0, number: new WeakMap() };
      fresh = [...all];
    }
    for (let i = 0; i < fresh.length; i += PART) {
      const part = fresh.slice(i, i + PART), bytes = new Uint8Array(part.length * TILE_BYTES);
      part.forEach((t, k) => bytes.set(new Uint8Array(t.buffer, t.byteOffset, TILE_BYTES), k * TILE_BYTES));
      const { next } = await this.api(`/api/draw/tiles?id=${id}&page=${page}&gen=${r.gen}&first=${r.sent + 1}`, { bytes });
      if (next !== r.sent + part.length + 1) throw new Refused('send', 'A part of the unsaved work did not arrive.');
      for (const t of part) r.number.set(t, ++r.sent);
    }
  }

  /** The disk has unsaved work of another window (e: that refusal). Here everything goes on with a new id, and as a copy that is in no file
   *  yet. When that work belongs to another file, only the id was the same, because one was copied in Windows: then this keeps its file. */
  async apart({ code, more }) {
    const { ed, path, name: was } = this, stays = !!path && !!more.target && !samePath(more.target, path), now = { kept: null, round: null, after: null, doubt: false, astray: false, stale: false };
    if (!stays) {
      const { drawings, unsaved } = await this.api('/api/draw/list'), taken = new Set([...drawings, ...unsaved].map(d => d.name.toLowerCase())), base = copyOf(was);
      let name = base;
      for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base} ${k}`;
      Object.assign(now, { name, was, theirs: code === 'other', path: null, stamp: null, inside: false });
      ed.saved = null;
    }
    ed.info = { ...ed.info, id: newId() };
    Object.assign(this, now);
    if (!stays) this.tell('apart');
  }
  /** Have the server do something with the drawing as it is on the screen: export, send. more(): the other fields. */
  async out(route, more) {
    await this.now(true);
    return this.add(async () => {
      for (let again = false; ; again = true) {
        try { return await this.api(`/api/draw/${route}`, { json: { id: this.ed.info.id, page: this.page, ...more() } }); } catch (e) {
          if (again || e.code !== 'other' && e.code !== 'missing') throw e;
          if (e.code === 'other') await this.apart(e); else this.round = this.kept = null;
          await this.put(this.all());
        }
      }
    });
  }

  // ---------------------------------------------------------------- changes by Claude's tools
  /** True when the screen shows just what is in the file, and nothing is going on. */
  get quiet() {
    const { ed } = this;
    return !!this.path && !!this.stamp && !ed.dirty && !ed.float && !this.needed && !this.working && !this.waiting && !this.saving && this.free();
  }
  /** Ask how the file stands. What Claude's tools have written since is put in as one step that counts as saved. It only reads, and only
   *  while the line is empty: whatever is asked for meanwhile goes first, and the answer is then not looked at any more. */
  async askClaude() {
    const me = this.asking = { at: Date.now() }, mine = () => this.asking === me && this.quiet, { path, stamp } = this;
    const theirs = d => !!d.claude && d.claude.at === d.savedAt;
    this.askNext = me.at + STAND;
    try {
      const now = await this.reads(`/api/draw/stand?path=${encodeURIComponent(path)}`);
      if (mine() && now.stamp.sha256 !== stamp.sha256 && theirs(now)) {
        const o = await ask(this.reads, { path });
        if (!mine()) return;
        const tiles = await tilesFrom(this.reads, o);
        // he may have begun to draw while it was loading, and the file may have changed once more: then the next question sees that
        if (mine() && o.document.id === this.ed.info.id && o.stamp.sha256 === now.stamp.sha256) this.takeIn(o, now.claude.did, fromDocument(o.document, tiles));
      }
      this.misses = 0;
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      if (this.asking === me) this.missed();           // nothing is lost by it: a save asks about a changed file as always
    } finally { if (this.asking === me) this.asking = null; }
  }
  /** No answer, or a refusal: ask again later and later. */
  missed() { this.asking = null; this.askNext = Date.now() + WAITS[Math.min(1 + this.misses++, WAITS.length - 1)]; }
  takeIn({ stamp, name }, did, { state, info }) {
    const { ed } = this, old = ed.state, next = sharing(old, state), at = (list, x) => list.findIndex(y => y.id === x.id), size = old.w === next.w && old.h === next.h;
    const layer = at(next.layers, old.layers[ed.layer]), frame = at(next.frames, old.frames[ed.frame]), chosen = ed.chosen.map(f => at(next.frames, old.frames[f])).filter(f => f >= 0).sort((a, b) => a - b);
    ed.commit(`Claude: ${did}`, next, { layer: layer < 0 ? ed.layer : layer, frame: frame < 0 ? ed.frame : frame, chosen, selection: size ? ed.selection : null });
    ed.info = info;
    Object.assign(this, { stamp, name, did, stale: this.stale || !!this.kept, kept: null });
    ed.markSaved();
    this.look();
    this.tell('claude');
  }

  // ---------------------------------------------------------------- saving
  /** Save, to its file or to another one (to: a path). What floats is put down first. Resolves with {path, name, savedAt}; refused: "exists"
   *  and "changed" can be answered with replace, all others say why. What is drawn meanwhile stays unsaved.
   *  A drawing that has a file and goes to another one becomes a drawing of its own; the old file stays as it was last saved. */
  save({ to = null, replace = false } = {}) {
    const { ed } = this;
    ed.settle();
    const what = { state: ed.state, settings: ed.settings, name: this.name, saved: false };
    this.saving = true;
    this.tell('busy');
    const p = this.add(async () => {
      const before = to && this.path && !samePath(to, this.path) ? this.leave() : null, had = this.path;
      try {
        const k = this.kept;
        if (!k || this.doubt || this.astray || k.state !== what.state || k.settings !== what.settings || k.name !== what.name) await this.put(what);
        const copy = !this.path && samePath(to, had);             // it became one just now: the file is the other window's
        return await this.saved(what, copy ? { to: null, replace: false, before } : { to, replace, before });
      } catch (e) {
        if (before && !this.unsure) await this.back(before);
        throw e;
      }
    });
    const end = () => { this.saving = false; this.tell('busy'); };
    p.then(end, e => { end(); if (noAnswer(e)) this.fail(e); });
    return p;
  }
  async saved(what, { to, replace, before }) {
    let r;
    for (let k = 0, fresh = false; ;) {
      try { r = await this.api('/api/draw/save', { json: { id: this.ed.info.id, page: this.page, to, replace } }); break; } catch (e) {
        if (noAnswer(e)) {
          this.unsure = { what, to, replace, before };
          if (k >= ASK_AGAIN.length) throw e;
          await wait(ASK_AGAIN[k++]);
        } else if (k && k < ASK_AGAIN.length && (e.code === 'disk' || e.code === 'busy')) await wait(ASK_AGAIN[k++]);      // says nothing of the one without an answer
        else {
          this.unsure = null;
          if (fresh || !['missing', 'damaged', 'other'].includes(e.code)) throw e;       // what was kept is gone or broken on the disk; here it is whole
          fresh = true;
          this.round = this.kept = null;
          this.doubt = false;
          const { path } = this;
          if (e.code === 'other') { await this.apart(e); what.name = this.name; }
          await this.put(what);
          if (path && !this.path && samePath(to, path)) { to = null; replace = false; }      // as in save()
        }
      }
    }
    this.unsure = null;
    Object.assign(this, { path: r.path, stamp: r.stamp, name: r.name, inside: r.inside });
    this.ed.info = { ...this.ed.info, savedAt: r.savedAt };
    this.kept = { ...what, name: r.name, saved: true };
    this.ed.markSaved(what.state);
    this.unsavedSince = this.ed.dirty ? Date.now() : null;
    this.well();
    this.tell('saved');
    if (before?.kept || before?.doubt) { this.litter.push({ id: before.id, how: before.kept?.saved && !before.doubt ? 'finish' : 'forget', after: before.after }); await this.tidy(); }
    return { path: r.path, name: r.name, savedAt: r.savedAt };
  }
  /** Take on a new id, and give back what has to be known to return to the old one. */
  leave() {
    const { ed, path, stamp, kept, round, doubt, inside, after, mark, astray } = this, before = { id: ed.info.id, path, stamp, kept, round, doubt, inside, after, mark, astray };
    ed.info = { ...ed.info, id: newId() };
    Object.assign(this, { path: null, stamp: null, kept: null, round: null, doubt: false, inside: false, after: null, mark: null, astray: false });
    return before;
  }
  async back({ id, ...rest }) {
    if (this.round) this.litter.push({ id: this.ed.info.id, how: 'forget' });
    this.ed.info = { ...this.ed.info, id };
    Object.assign(this, rest);
    await this.tidy();
  }
  /** What can't be cleared away now is tried again before the next request. */
  async tidy() {
    while (this.litter.length) {
      const { id, how, after = null } = this.litter[0];
      try { await this.api(`/api/draw/${how}`, { json: { id, page: this.page, after } }); } catch (e) { if (!['missing', 'unsaved', 'other'].includes(e.code)) return; }
      this.litter.shift();
    }
  }

  /** Before anything else is sent: find out what became of a save or a rename that got no answer. */
  async sure() {
    const u = this.unsure;
    if (this.litter.length) await this.tidy();
    if (!u) return;
    if (u.rename) {
      // a file that was copied in Windows has the same id: the other one is never taken for this one
      const all = (await this.api('/api/draw/list')).drawings.filter(d => d.id === this.ed.info.id);
      const now = all.find(d => samePath(d.path, this.path)) ?? all.find(d => d.name === u.rename) ?? (all.length === 1 ? all[0] : null);
      this.unsure = null;
      if (now) this.called(now);
      return;
    }
    try { await this.saved(u.what, u); } catch (e) {
      if (noAnswer(e)) throw e;
      if (u.before) await this.back(u.before);      // it was refused: not saved, and that is what he was told
    }
  }

  /** Another name: for the file and its folder too, when it has one. */
  rename(name) {
    return this.add(async () => {
      const { ed, name: old } = this;
      if (!this.path) {                       // only what is kept has a name yet; the server says whether it can be one
        this.name = name;
        try { await this.put({ state: this.snapshot(), settings: ed.settings, name, saved: !ed.dirty }); } catch (e) { this.name = old; throw e; }
        this.tell('saved');
        return;
      }
      try { this.called(await this.api('/api/draw/rename', { json: { path: this.path, name } })); } catch (e) {
        if (noAnswer(e)) this.unsure = { rename: name };
        throw e;
      }
    });
  }
  called({ path, name }) {
    Object.assign(this, { path, name });
    if (this.kept) this.kept = { ...this.kept, name };
    this.tell('saved');
  }

  async left() {
    await this.now();
    if (this.ed.dirty) await this.add(async () => {
      if (await this.there()) return;
      if (this.astray) await this.apart({ more: {} });         // only looked at: nothing of the other window is touched
      await this.put(this.all());
    }).catch(e => { this.fail(e); throw e; });
  }
  async there() {
    const { ed: { info: { id } }, path } = this, now = await this.api(`/api/draw/kept?id=${id}`);
    if (now.page === this.page || now.keptAt === this.mark || this.astray && now.page === this.by || now.binned?.includes(this.mark)) return true;
    const files = async () => new Set([path, ...(await this.api('/api/draw/list')).drawings.filter(d => d.id === id).map(d => d.path)].filter(Boolean));
    for (const what of now.saved === false ? [{ unsaved: id }] : [...await files()].map(f => ({ path: f }))) try {
      const o = await ask(this.api, what);
      if (alike(this.snapshot(), fromDocument(o.document, await tilesFrom(this.api, o)).state)) return true;
    } catch (e) { if (noAnswer(e)) throw e; }          // refused: it can't be opened, so this picture is not to be had there
    return false;
  }

  /** The editor is left. Kept work of a drawing that is saved is cleared away; unsaved work stays and waits for him. When the rest can't be
   *  sent this fails, and everything goes on as before. */
  async close() {
    await this.left();
    if ((this.kept || this.stale) && !this.ed.dirty) {
      this.litter.push({ id: this.ed.info.id, how: 'finish' });      // without an answer it stays there, marked as saved: nobody is asked about it
      await this.add(() => {});
    }
    this.destroy();
  }
}
