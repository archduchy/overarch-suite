// Looks at Claude's sessions with Relay's own code and prints one JSON answer; relay.py makes the text. Every text goes
// through Relay's redact() before it is cut. It asks no session anything, never writes under ~/.claude, never opens Relay's
// keys, devices or security log, nor a saved sign-in. It writes three small files in the link's own store (below).
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const load = (f) => import(pathToFileURL(path.join(root, f)).href);
const answer = (d) => new Promise((r) => process.stdout.write(JSON.stringify(d), r));
setInterval(() => {}, 1000); // Relay's own waits don't keep a program alive; the exit below ends it
let raw = ''; for await (const c of process.stdin) raw += c;
const ask = JSON.parse(raw), t0 = performance.now(), late = () => (performance.now() - t0) / 1000 > (ask.seconds ?? 40);
const S = await load('src/sessions/index.js'), T = await load('src/sessions/transcript.js'), { redact } = S;
/** What a failed read is worth: v. Said on stderr unless the file is just not there; never with a text out of the file. */
const tell = (what, e) => console.error(`${what}: ${e?.code || e?.name || 'failed'}`);
const gone = (v, what) => (e) => { if (e?.code !== 'ENOENT') tell(what, e); return v; };
const one = (s, n) => { s = redact(String(s ?? '')).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// ---- what is kept in the link's store, so 40 GB of histories are read once, and later only what was added: numbers, paths,
// names of places and the redacted step list. Never a message.
class Kept {
  constructor(name) { this.path = path.join(ask.store, name); this.files = {}; this.changed = false; }
  async open() { try { const d = JSON.parse(await fs.readFile(this.path, 'utf8')); if (d.v === 1 && d.files) this.files = d.files; } catch (e) { gone(null, this.path)(e); } return this; }
  async save() {
    if (!this.changed) return;
    const part = `${this.path}.${process.pid}.part`;
    try {
      await fs.mkdir(ask.store, { recursive: true });
      await fs.writeFile(part, JSON.stringify({ v: 1, files: this.files }));
      await fs.rename(part, this.path);
    } catch (e) { tell(`${this.path} was not kept`, e); await fs.rm(part, { force: true }).catch((x) => tell(part, x)); }
  }
}
const PIECE = 4 * 1024 * 1024, LINE = 16 * 1024 * 1024;
/** Calls onLine(buffer, its place) for each whole line from byte `e.n` on that holds one of `needles`; moves e.n along. True when it came to the end. */
async function walk(file, e, needles, onLine) {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat(), buf = Buffer.allocUnsafe(Math.min(PIECE, Math.max(1, size - e.n)));
    let pos = e.n, carry = null, skip = false;
    while (pos < size && !late()) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      if (!bytesRead) break;
      let from = pos, data = buf.subarray(0, bytesRead);
      pos += bytesRead;
      if (skip) { // inside a line too long to hold
        const nl = data.indexOf(10);
        if (nl < 0) continue;
        data = data.subarray(nl + 1); from += nl + 1; e.n = from; skip = false;
      }
      if (carry) { from -= carry.length; data = Buffer.concat([carry, data]); }
      const last = data.lastIndexOf(10);
      if (last < 0) { if (data.length > LINE) { skip = true; carry = null; } else carry = Buffer.from(data); continue; }
      const lines = new Map();
      for (const w of needles) for (let at = data.indexOf(w); at >= 0 && at < last; at = data.indexOf(w, at)) {
        const start = data.lastIndexOf(10, at) + 1; at = data.indexOf(10, at); lines.set(start, at);
      }
      for (const [start, end] of [...lines].sort((a, b) => a[0] - b[0])) onLine(data.subarray(start, end), from + start);
      carry = last + 1 < data.length ? Buffer.from(data.subarray(last + 1)) : null;
      e.n = from + last + 1;
    }
    return pos >= size;
  } finally { await fh.close(); }
}
const bytes = (...l) => l.map((s) => Buffer.from(s));

const NEED = bytes('"type":"user"', '"queued_command"', '"compact_boundary"');
const [RESULT, BOX, SIDE, META] = bytes('"tool_result"', '"answers":{', '"isSidechain":true', '"isMeta":true');
async function placesOf(places, h) {
  let e = places.files[h.id];
  const { size } = await fs.stat(h.file);
  if (!e || !Number.isSafeInteger(e.n) || e.n > size) e = { n: 0, h: [], b: [], c: [] }; // new, or shorter than it was
  const n = e.n;
  const whole = await walk(h.file, e, NEED, (l, at) => {
    if (l.includes(SIDE) || l.includes(META)) return;
    if (l.includes(NEED[2])) { const o = parse(l); if (o?.type === 'system' && o.subtype === 'compact_boundary') e.c.push(Date.parse(o.timestamp) || 0); }
    if (!l.includes(RESULT)) e.h.push(at, l.length); else if (l.includes(BOX)) e.b.push(at, l.length);
  });
  if (e.n !== n || !places.files[h.id]) { places.files[h.id] = e; places.changed = true; }
  return { e, whole };
}

// What a history shows of the work: files edited, Studio and Blender used, the step list. The first look starts near its end.
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CALLS = bytes('"name":"Edit"', '"name":"Write"', '"name":"MultiEdit"', '"name":"NotebookEdit"', '"name":"mcp__Roblox_Studio__', '"name":"mcp__roblox', '"name":"mcp__blender__',
  'update_plan"', 'wrap_up"', '"name":"TodoWrite"', '"name":"TaskCreate"', '"name":"TaskUpdate"');
const FOR = Buffer.from('"tool_use_id":"'), RESULTS = Buffer.from('"tool_use_id"');
async function workOf(kept, reducers, key, file, first) {
  let k = kept.files[key];
  const { size } = await fs.stat(file);
  if (!k || !(k.n <= size)) k = { n: Math.max(0, size - first), f: {}, q: [], tools: { uses: [], names: [], calls: [] }, plan: { items: [], calls: [] } };
  const n = k.n, wait = new Map(k.q), tools = { uses: new Map(k.tools.uses), names: new Map(k.tools.names), calls: new Map(k.tools.calls) }, plan = { items: k.plan.items, calls: new Map(k.plan.calls) };
  const whole = await walk(file, k, [...CALLS, RESULTS], (l) => {
    const at = l.indexOf(FOR);
    if (at >= 0 && !CALLS.some((c) => l.includes(c)) && !wait.has(l.toString('latin1', at + FOR.length, l.indexOf(34, at + FOR.length)))) return; // the result of a call that doesn't matter here
    const o = parse(l), time = Date.parse(o?.timestamp || '') || 0;
    for (const b of Array.isArray(o?.message?.content) ? o.message.content : []) {
      if (o.type === 'assistant' && b?.type === 'tool_use' && b.id) {
        const p = EDITS.has(b.name) ? b.input?.file_path ?? b.input?.notebook_path : '';
        wait.set(b.id, typeof p === 'string' && p.length < 1000 ? p : '');
        if (wait.size > 100) wait.delete(wait.keys().next().value);
      } else if (o.type === 'user' && b?.type === 'tool_result' && wait.has(b.tool_use_id)) {
        const p = wait.get(b.tool_use_id).replace(/\\/g, '/');
        wait.delete(b.tool_use_id);
        if (p && !b.is_error) { const f = k.f[p] || [0, 0]; k.f[p] = [f[0] + 1, Math.max(f[1], time)]; }
      }
    }
    if (o) { reducers.tools.line(tools, o); reducers.plan.line(plan, o); }
  });
  const newest = Object.entries(k.f).sort((a, b) => b[1][1] - a[1][1]).slice(0, 200);
  if (k.n !== n || !kept.files[key]) {
    Object.assign(k, { f: Object.fromEntries(newest), q: [...wait], tools: { uses: [...tools.uses], names: [...tools.names], calls: [...tools.calls] }, plan: { items: plan.items, calls: [] }, t: Date.now() });
    kept.files[key] = k; kept.changed = true;
  }
  return { files: newest, tools, plan, whole };
}
const parse = (buf) => { try { const o = JSON.parse(buf.toString('utf8')); return o && typeof o === 'object' ? o : null; } catch { return null; } };

// ---- the app's own number of a session (local_...), which makes a link. Of each record only the first letters are read.
async function linksOf(ids) {
  const want = [...new Set(ids)], out = {}, kept = await new Kept('relay-links.json').open(), known = kept.files, now = Date.now(); // {id: [link, when it was looked for]}
  if (want.some((id) => !(known[id]?.[0] || now - known[id]?.[1] < 10 * 60_000))) {
    const { appFolders } = await load('src/usage.js'), had = new Set(Object.values(known).map((k) => k[0]));
    const app = process.env.HUB_USAGE_ROOT || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const names = (d) => fs.readdir(d).catch(gone([], d)), found = [];
    for (const { dirs } of appFolders(app)) for (const dir of dirs) {
      const top = path.join(dir, 'claude-code-sessions'), first = await names(top);
      if (!first.length) continue;
      for (const a of first) for (const b of await names(path.join(top, a))) for (const f of await names(path.join(top, a, b))) if (/^local_[\w-]+\.json$/.test(f) && !had.has(f.slice(0, -5))) found.push(path.join(top, a, b, f));
      break; // the packaged app's folder shows the same records again
    }
    let i = 0;
    for (; i < found.length && !late(); i += 16) await Promise.all(found.slice(i, i + 16).map(async (f) => {
      const fh = await fs.open(f, 'r').catch(gone(null, f));
      if (!fh) return;
      const head = Buffer.alloc(700);
      try {
        const { bytesRead } = await fh.read(head, 0, 700, 0), id = /"cliSessionId"\s*:\s*"([0-9a-f-]{36})"/.exec(head.toString('latin1', 0, bytesRead))?.[1];
        if (id) known[id] = [path.basename(f, '.json'), now];
      } catch (e) { tell(f, e); } finally { await fh.close(); }
    }));
    if (i >= found.length) for (const id of want) if (!known[id]?.[0]) known[id] = [null, now]; // out of time: goes on at the next call
    kept.changed = true;
    await kept.save();
  }
  for (const id of want) if (known[id]?.[0]) out[id] = known[id][0];
  return out;
}

// ---- the sessions that run now
const HALF_DAY = 12 * 3600_000, RUNS = 10 * 60_000;
async function live() {
  const now = Date.now(), F = await load('src/sessions/flags.js'), W = await load('src/sessions/work.js'), U = await load('src/sessions/tools.js'), P = await load('src/sessions/plan.js'), X = await load('src/sessions/processes.js');
  let procs = ask.processes && X.normalizeProcs(ask.processes), trouble = null;
  if (!procs?.length) { procs = await S.listClaudeProcesses(); trouble = S.listClaudeProcesses.trouble(); }
  const byId = new Map(); // one process per session, the newest
  for (const p of procs) if (T.UUID_RE.test(p.sessionId || '') && !(byId.get(p.sessionId)?.startedAt > p.startedAt)) byId.set(p.sessionId, p);
  const byPid = new Map(procs.map((p) => [p.pid, p])), ofPid = new Map([...byId.values()].map((p) => [p.pid, p.sessionId]));
  const parentOf = (p) => { let c = byPid.get(p.parentPid); for (let i = 0; c && i < 32; i++, c = byPid.get(c.parentPid)) if (ofPid.has(c.pid)) return ofPid.get(c.pid); return null; };
  const kept = await new Kept('relay-work.json').open(), places = ask.full && await new Kept('relay-places.json').open(), reducers = { tools: U.toolsReducer, plan: P.planReducer };
  const list = [], unread = []; // the sessions whose history is there and can't be read now
  const lost = (id) => (e) => { if (e?.code !== 'ENOENT') { tell(id, e); unread.push(id); } return null; };
  for (const p of byId.values()) {
    const h = await S.findHistory(p.sessionId).catch(lost(p.sessionId));
    if (!h) continue; // nothing said in it yet, or not readable
    let entries = [], st = null;
    for (const step of T.TAIL_STEPS) {
      const tail = await T.readTail(h.file, step).catch(lost(h.id));
      if (!tail) break;
      entries = T.parseLines(tail.text); st = T.deriveState(entries);
      if (((st.title || st.agentName) && st.lastMain) || tail.whole) break;
    }
    if (!st) { // a readTail that gives null for every failure doesn't say why
      if (!unread.includes(h.id)) await fs.open(h.file, 'r').then((f) => f.close()).catch(lost(h.id));
      continue;
    }
    const stop = W.stopReducer.init(), context = W.contextReducer.init();
    for (const o of entries) { W.stopReducer.line(stop, o); W.contextReducer.line(context, o); }
    const dir = path.join(path.dirname(h.file), h.id, 'subagents'), agents = [];
    for (const f of await fs.readdir(dir).catch(gone([], dir))) if (f.endsWith('.jsonl')) { const t = (await fs.stat(path.join(dir, f)).catch(gone(null, f)))?.mtimeMs; if (now - t < HALF_DAY) agents.push({ f, t }); }
    agents.sort((a, b) => b.t - a.t);
    const cwd = T.homeDir(st.cwd || '', h.dir), work = [await workOf(kept, reducers, h.id, h.file, 16 * 1024 * 1024).catch(gone(null, h.id))], running = [];
    for (const a of agents.slice(0, 40)) {
      work.push(await workOf(kept, reducers, `${h.id}/${a.f}`, path.join(dir, a.f), 2 * 1024 * 1024).catch(gone(null, a.f)));
      if (now - a.t > RUNS) continue;
      const m = await fs.readFile(path.join(dir, `${a.f.slice(0, -6)}.meta.json`), 'utf8').then(JSON.parse).catch(gone({}, a.f));
      if (m?.finished !== true) running.push(one(m?.description || m?.agentType || 'a helper', 100));
    }
    const { flag, flagReason, need, question } = F.computeFlag(st, { now, mtimeMs: h.mtimeMs, subagents: running.length });
    const files = new Map();
    for (const w of work) for (const [f, [n, at]] of w?.files || []) { const key = f.toLowerCase(), had = files.get(key) || { path: f, edits: 0, lastAt: 0 }; files.set(key, { path: had.path, edits: had.edits + n, lastAt: Math.max(had.lastAt, at) }); }
    let compacts = null;
    if (places) { const w = await placesOf(places, h).catch(gone(null, h.id)); if (w?.whole) compacts = w.e.c; }
    list.push({ p, st, h, cwd, files, work, running, flag, flagReason, need, question, stop: stop.stop, compacts, turn: W.contextDetail(context, 300_000)?.perTurn ?? null, seen: context.compactions,
      name: redact(st.title || st.agentName || ''), last: Math.round(Math.max(h.mtimeMs, st.lastTs || 0)) });
  }
  const as = list.map((s) => ({ id: s.h.id, cwd: s.cwd, name: s.name, files: s.files })), clash = W.clashes(as, now), double = W.doubles(as);
  const tools = U.toolUses(list.map((s) => ({ id: s.h.id, states: s.work.map((w) => w?.tools) })), now), links = await linksOf(byId.keys());
  const shown = (f) => W.shownPath(f, ''), abs = (s, f) => (/^([a-z]:)?\//i.test(f) ? f : `${s.cwd.replace(/\\/g, '/')}/${f}`);
  for (const key of Object.keys(kept.files)) if (now - (kept.files[key].t || 0) > 3 * 86400_000) { delete kept.files[key]; kept.changed = true; }
  await kept.save(); if (places) await places.save();
  const label = (a) => (a === 'main' ? 'Main account' : a.replace(/^account/, 'Account '));
  return {
    trouble: trouble ? 'the list of running programs could not be read again, so it may be old' : '', unread,
    sessions: list.sort((a, b) => b.last - a.last).map((s) => {
      const id = s.h.id, plan = P.planSummary(s.work[0]?.plan);
      return {
        id, link: links[id] || null, title: one(s.name || s.st.lastPrompt, 120), account: label(s.p.account), project: one(T.projectName(s.cwd, s.h.dir), 60), cwd: shown(s.cwd), model: s.st.model || s.p.model, parent: parentOf(s.p),
        flag: s.flag, need: s.need, reason: one(s.flagReason, 200), question: s.question ? one(s.question, 300) : '', answered: s.st.answeredAt, last: s.last, tokens: s.st.contextTokens, turn: s.turn,
        compacts: s.compacts ?? s.seen, sure: !!s.compacts, doing: plan?.current ? one(plan.current, 200) : '', plan: plan ? [plan.done, plan.total] : null, stopped: s.stop ? { kind: s.stop.kind, at: s.stop.at, text: one(s.stop.text, 200) } : null,
        agents: s.running, open: s.st.openTools.map((t) => ({ name: one(t.name, 80), at: t.at })), tools: (tools.get(id) || []).map((t) => ({ kind: t.kind, name: one(t.name || t.id, 80), last: t.lastAt })),
        files: [...s.files.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, 100).map((f) => ({ path: shown(f.path), edits: f.edits, last: f.lastAt })), clash: (clash.get(id) || []).map((c) => ({ path: abs(s, c.file), with: c.with })),
        double: double.get(id) || [], part: s.work.some((w) => !w?.whole),
      };
    }),
  };
}

const plain = (s) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
function withoutPasted(s) {
  const open = /<(pasted_content|ide_\w+|uploaded_files|system-reminder)\b([^>]*)>/g;
  let out = '', from = 0, m;
  while ((m = open.exec(s))) {
    const id = /\bid\s*=\s*["']?([\w-]+)/.exec(m[2])?.[1], ends = [...s.slice(open.lastIndex).matchAll(new RegExp(`</${m[1]}\\b([^>]*)>`, 'g'))];
    const end = (id ? ends.filter((e) => /\bid\s*=\s*["']?([\w-]+)/.exec(e[1])?.[1] === id) : ends).at(-1);
    out += `${s.slice(from, m.index)} [pasted text left out] `;
    from = open.lastIndex = end ? open.lastIndex + end.index + end[0].length : s.length;
  }
  return out + s.slice(from);
}
function saidIn(o, box) {
  if (box) {
    const { answers: a, questions } = o.toolUseResult || {};
    if (!a || typeof a !== 'object' || !Array.isArray(questions)) return null;
    return { text: Object.entries(a).map(([q, v]) => `${q} → ${Array.isArray(v) ? v.join(', ') : v}`).join('\n'), via: 'box' };
  }
  const m = T.incoming(o);
  if (!m) return null;
  const origin = o.type === 'attachment' ? o.attachment.origin : o.origin;
  let text = m.text, via = origin?.kind === 'human' ? '' : 'open';
  if (m.kind === 'peer') { text = T.relayedText(m.text); via = 'passed'; } else if (m.kind !== 'human') return null;
  text = withoutPasted(text || '').trim();
  if (!text.replace(/\[pasted text left out\]/g, '').trim() || text.startsWith('[Request interrupted')) return null;
  return { text, via, by: m.name };
}
async function said() {
  const words = plain(ask.words || '').split(/\s+/).filter(Boolean), easy = words.filter((w) => /^[\w-]+$/.test(w));
  const from = ask.since || 0, to = ask.until || Infinity, key = T.folderKey(ask.project || ''), want = ask.from + ask.size + 1;
  const every = await S.listHistories({ since: from }), mine = every.filter((h) => T.folderKey(h.dir).includes(key) && (!ask.session || h.id === ask.session));
  const hits = [], seen = new Set();
  let looked = 0, half = 0, back = null, enough = false;
  const places = await new Kept('relay-places.json').open();
  for (const h of mine) {
    if (hits.length >= want && hits.sort((a, b) => b.at - a.at)[want - 1].at >= h.mtimeMs) { enough = true; break; } // older histories hold nothing newer
    if (late()) break;
    let p; try { p = await placesOf(places, h); } catch (e) { gone(null, h.id)(e); if (e.code === 'ENOENT') looked++; else half++; continue; }
    let fh; try { fh = await fs.open(h.file, 'r'); } catch (e) { gone(null, h.id)(e); if (e.code === 'ENOENT') looked++; else half++; continue; }
    if (p.whole) looked++; else half++;
    back = h.mtimeMs;
    try {
      for (const [list, box] of ask.boxes ? [[p.e.h, false], [p.e.b, true]] : [[p.e.h, false]]) for (let i = 0; i < list.length; i += 2) {
        const buf = Buffer.allocUnsafe(list[i + 1]), { bytesRead } = await fh.read(buf, 0, buf.length, list[i]);
        const s = buf.toString('utf8', 0, bytesRead), low = easy.length ? s.toLowerCase() : '';
        if (!easy.every((w) => low.includes(w))) continue;
        const o = parse(buf.subarray(0, bytesRead));
        if (!o) { delete places.files[h.id]; places.changed = true; break; } // not the file it was: read again next time
        const at = Date.parse(o.timestamp || o.attachment?.timestamp || '') || 0;
        if (at < from || at >= to) continue;
        const m = saidIn(o, box), id = `${at}\n${m?.text}`;
        if (!m || seen.has(id) || !words.every((w) => plain(m.text).includes(w))) continue; // a history that was carried on holds the old messages again
        seen.add(id);
        hits.push({ at, h, via: m.via, by: m.by, text: m.text });
      }
    } finally { await fh.close(); }
  }
  await places.save();
  hits.sort((a, b) => b.at - a.at);
  const some = hits.slice(ask.from, ask.from + ask.size), links = await linksOf(new Set(some.map((x) => x.h.id))), about = new Map();
  const rows = [];
  for (const x of some) {
    if (!about.has(x.h.id)) about.set(x.h.id, await S.lookAtSession(x.h).catch(gone(null, x.h.id)));
    const a = about.get(x.h.id), t = redact(x.text).replace(/\s+/g, ' ').trim(), at = words.length ? Math.max(0, plain(t).indexOf(words[0]) - ask.chars / 3) : 0;
    const start = at ? t.indexOf(' ', at) + 1 : 0, cut = t.slice(start, start + ask.chars);
    rows.push({ at: x.at, id: x.h.id, link: links[x.h.id] || null, title: a ? one(a.title, 100) : '', project: a ? one(a.project, 60) : x.h.dir, via: x.via, by: one(x.by, 60), text: (start ? '…' : '') + cut + (start + ask.chars < t.length ? '…' : '') });
  }
  return { rows, found: hits.length, looked, half, all: mine.length, back, enough, late: late() };
}

// ---- how many tokens each session used, as Relay counted them. Only read.
async function tokens() {
  const { loadConfig, dataPath } = await load('src/config.js'), { DatabaseSync } = await import('node:sqlite');
  const file = dataPath(loadConfig(), 'tokens');
  if (!await fs.stat(file).catch(gone(null, file))) return { refused: 'Relay has counted no tokens yet. It counts while it is running.' };
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    const sum = 'sum(input) i, sum(output) o, sum(cache_write) w, sum(cache_read) r, sum(replies) n, min(day) a, max(day) z', key = T.folderKey(ask.project || '');
    const all = db.prepare(`SELECT sid, max(folder) folder, ${sum} FROM totals WHERE day >= ? AND (? = '' OR sid = ?) GROUP BY sid ORDER BY sum(input + output + cache_write + cache_read) DESC`)
      .all(ask.day || '', ask.session || '', ask.session || '').filter((x) => T.folderKey(x.folder).includes(key));
    const rows = all.slice(ask.from, ask.from + ask.size), links = await linksOf(rows.map((x) => x.sid)), out = [];
    for (const x of rows) {
      const h = await S.findHistory(x.sid).catch(gone(null, x.sid)), a = h && await S.lookAtSession(h).catch(gone(null, x.sid));
      const models = db.prepare('SELECT model, sum(input + output + cache_write + cache_read) n FROM totals WHERE sid = ? AND day >= ? GROUP BY model ORDER BY n DESC').all(x.sid, ask.day || '');
      out.push({ ...x, link: links[x.sid] || null, title: a ? one(a.title, 100) : '', project: a ? one(a.project, 60) : x.folder, models: models.map((m) => [m.model, m.n]) });
    }
    const t = all.reduce((s, x) => ({ i: s.i + x.i, o: s.o + x.o, w: s.w + x.w, r: s.r + x.r }), { i: 0, o: 0, w: 0, r: 0 });
    return { rows: out, all: all.length, total: t, counted: Number(db.prepare("SELECT v FROM meta WHERE k = 'countedAt'").get()?.v) || null,
      newest: db.prepare('SELECT max(day) d FROM totals').get()?.d || '' };
  } finally { db.close(); }
}

try {
  const d = await { live, said, tokens }[ask.do]();
  S.stopReading?.();
  await answer({ ...d, took: Math.round(performance.now() - t0), memory: Math.round(process.memoryUsage().rss / 1e6) });
} catch (e) {
  console.error(e?.stack || e);
  await answer({ refused: 'Relay’s files can’t be read right now.' });
}
process.exit(0);
