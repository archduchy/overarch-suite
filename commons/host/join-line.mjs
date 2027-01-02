import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { Away, ask, awayOf, dial, notThem } from './outside.mjs';
import { Bucket } from './limits.mjs';
import { Odd, Sift, lately, refusal } from './sift.mjs';

const gunzip = promisify(zlib.gunzip), MOST = { whole: 20_000_000, open: 40_000_000, list: 2_000_000, silent: 80_000, ahead: 2_000_000 }; // ahead: bytes sent to the page that were not taken yet
const PASSED = new Set(['tx', 'at', 'from', 'name', 'timer', 'vote', 'priv', 'show', 'follow', 'revive', 'fly', 'hand', 'lower', 'ask', 'remove', 'back', 'role', 'co', 'may', 'come']); // what the page says to a host
const NOTICES = new Set(['ask', 'come', 'revived', 'missed', 'sorry']); // each of these puts something on the screen or moves it
const THEIRS = { 4001: 'link', 4002: 'removed', 4003: 'busy', 4004: 'board', 4006: 'pass', 4007: 'unread' };
const tell = (m) => process.send(m, () => {}); // a line that is gone ends this program, see below

const S = { sift: new Sift(), queue: [], held: null, gone: false, heard: Date.now(), ahead: 0, told: false, turn: Promise.resolve(),
  time: new Bucket(300, 1000), flow: new Bucket(5_000_000, 20_000_000), notices: new Bucket(2, 10), wholes: new Bucket(0.2, 4), lists: new Bucket(2, 20) }; // time: milliseconds of work their messages may cause

function start({ at, board, hello }) {
  S.at = at; S.board = board; const them = S.them = dial(at); S.agent = new (at.startsWith('https:') ? https : http).Agent({ keepAlive: true, maxSockets: 2 }); let wrong = null;
  them.on('open', () => { S.heard = Date.now(); S.open = true; them.send(JSON.stringify(hello)); });
  them.on('message', (d, binary) => { if (S.gone) return; S.heard = Date.now(); if (binary) { odd(new Odd('binary')); return; } S.queue.push(d); if (!S.held) work(); });
  them.on('ping', () => { S.heard = Date.now(); }); them.on('unexpected-response', (q, r) => { wrong = notThem(at, r.statusCode); r.resume(); q.destroy(); end(wrong.why); });
  them.on('error', (x) => { wrong ||= S.open ? new Away(/^WS_ERR/.test(x.code || '') ? 'odd' : 'offline') : /^Invalid|Unexpected server/.test(x.message) ? new Away('notours') : awayOf(at, x); });
  them.on('close', (code) => { if (!S.gone) S.ending = { code, why: wrong?.why }; if (!S.held) finish(); });
  setInterval(() => { if (S.open && Date.now() - S.heard > MOST.silent) end('offline'); }, 10_000);
}
function finish() { if (!S.ending || S.gone || S.queue.length) return; const { code, why } = S.ending; if (THEIRS[code]) end(THEIRS[code], code); else end(code === 4005 ? 'other' : why || 'offline'); }

// Their messages, one after the other, and not more of them than this PC can take
function work() {
  clearTimeout(S.held); S.held = null; const begun = performance.now(), later = (ms) => { S.them.pause(); S.held = setTimeout(work, ms); };
  while (S.queue.length && !S.gone) {
    if (S.ahead > MOST.ahead) { later(50); return; } if (performance.now() - begun > 50) { later(5); return; } // in between it hears what it is told
    const ms = Math.max(S.time.take(0), S.flow.take(0)); if (ms) { later(Math.min(ms, 2000)); return; }
    const at = performance.now(), d = S.queue.shift(); S.flow.left -= d.length; try { read(parse(d)); } catch (e) { if (!(e instanceof Odd)) throw e; odd(e); } S.time.left -= performance.now() - at;
  }
  if (S.them.isPaused) S.them.resume(); finish();
}
const parse = (b) => { try { return JSON.parse(b.toString('utf8')); } catch { throw new Odd('json'); } };
function read(raw) {
  const { sift } = S, m = sift.message(raw); if (raw.t !== 'welcome' && raw.t !== 'bye' && !S.session) throw new Odd('before the welcome'); if (!m) { missing(); return; }
  if (m.t === 'welcome') { if (S.session) throw new Odd('a second welcome'); S.session = sift.session; tell({ t: 'in', me: sift.me, secret: sift.secret, session: sift.session, name: m.board.name, m }); missing(); return; }
  if (NOTICES.has(m.t) && S.notices.take(1)) return; if (m.t === 'board') tell({ t: 'name', name: m.name }); say(m); missing();
}
function say(m) { const s = JSON.stringify(m); S.ahead += s.length; tell({ t: 'say', s }); }
function missing() { if (S.sift.left && !S.told && S.session) { S.told = true; say({ t: 'left' }); } } // something of theirs could not be shown: said once
function out(m) { if (!PASSED.has(m.t) || !S.session || S.them.readyState !== 1) return; if (m.t === 'from' && !S.sift.from(m.e, m.r)) { say({ t: 'reload' }); return; } delete m.key; S.them.send(JSON.stringify(m)); }

// ---- what goes over http, one after the other: {body} for the page, {code, why, ms} when it must wait or may not, {why} when the way is closed
async function get(what) {
  if (S.gone) return { why: 'offline' }; const all = what === 'all', ms = (all ? S.wholes : S.lists).take(1); if (ms) return { code: 429, why: 'wait', ms: Math.min(10_000, ms) };
  try {
    const r = await ask(S.at, `/api/b/${S.board}/${what}`, { session: S.sift.session, agent: S.agent, max: all ? MOST.whole : MOST.list, ms: all ? 30_000 : 15_000 });
    if (r.status !== 200) { if (all && r.status !== 429) throw new Away('offline'); return refusal(r); }
    let b = r.body; if (r.packed) try { b = await gunzip(b, { maxOutputLength: all ? MOST.open : MOST.list * 4 }); } catch { throw new Odd('packed'); }
    const v = all ? S.sift.board(parse(b)) : lately(what.split('/')[0], parse(b)); missing(); return { body: Buffer.from(JSON.stringify(v)) };
  } catch (e) { if (e instanceof Odd) odd(e); else if (!(e instanceof Away)) throw e; else if (all) end(e.why); return { why: e.why || 'odd' }; }
}

// ---- the end
function odd(e) { end('odd', undefined, e.message); }
function end(why, code, odd) { if (S.gone) return; S.gone = true; clearTimeout(S.held); S.queue = []; tell({ t: 'end', why, code, odd }); close(); }
function close() { // what is still on its way to them goes out first
  S.gone = true; S.agent?.destroy(); const t = S.them; if (!t || t.readyState === 3) { process.disconnect(); return; } t.on('close', () => { if (process.connected) process.disconnect(); });
  if (t.isPaused) t.resume(); if (t.readyState === 1) t.close(1000); else if (t.readyState === 0) t.terminate(); setTimeout(() => t.terminate(), 1500);
}
process.on('disconnect', () => process.exit(0)); tell({ t: 'beat' }); // it is there
process.on('message', (m) => {
  if (m.t === 'beat') tell({ t: 'beat' }); else if (m.t === 'took') S.ahead -= m.n; else if (m.t === 'start') start(m); else if (S.gone) { if (m.t === 'get') tell({ t: 'got', n: m.n, why: 'offline' }); }
  else if (m.t === 'out') out(m.m); else if (m.t === 'end') close(); else if (m.t === 'get') S.turn = S.turn.then(async () => tell({ t: 'got', n: m.n, ...await get(m.what) }));
});
