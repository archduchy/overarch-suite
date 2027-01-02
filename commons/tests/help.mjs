// A host in a folder of its own, and people made of the very same sync.js the page uses.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { Server } from '../host/server.mjs';
import { Sync } from '../app/page/js/sync.js';
import { PROTOCOL, fingerprint, newId } from '../app/page/shared/schema.js';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const KEY = 'test-key-that-is-long-enough-000000';
const made = [];
export const folder = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'commons-test-')); made.push(d); return d; };
process.on('exit', () => { for (const d of made) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch (e) { console.error(`left in the temp folder: ${d} (${e.code})`); } });

// A port for a host that is ended and started again at the same place. Not one of those Windows hands out by itself (49152 and up): another program could get it in between.
export async function port() {
  for (let n = 0; n < 50; n++) { const p = 20_000 + Math.floor(Math.random() * 25_000), s = net.createServer(); if (await new Promise((r) => { s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))); })) return p; }
  throw new Error('no free port');
}
export async function until(f, what = 'something', ms = 20_000) {
  const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for: ' + (typeof what === 'function' ? what() : what)); await sleep(15); }
}
export class Host {
  constructor(o = {}) { this.o = o; this.data = o.data || folder(); this.logs = []; }
  async start(at = this.port) {
    this.server = new Server({ root, data: this.data, key: KEY, brand: { name: 'Test' }, version: '0.0.0', settings: {}, port: at || await port(), log: (s) => this.logs.push(s), keepOpenMs: this.o.keepOpenMs ?? 60_000, room: { freeDisk: 0, ...this.o.room }, licence: this.o.licence || path.join(this.data, 'no-licence.txt') });
    this.port = await this.server.start(); return this;
  }
  async stop() { await this.server.stop(); }
  get http() { return `http://127.0.0.1:${this.port}`; }
  async api(p, body, o = {}) {
    const r = await fetch(`${this.http}/api/host/${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-key': o.key ?? KEY }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    if (o.raw) return r; return r.json();
  }
  async board(name = 'A board') { const { id } = await this.api('boards', { name }); const { links } = await this.api(`boards/${id}/links`); return { id, links }; }
  room(id) { return this.server.boards.rooms.get(id); }
}
// The same thing as a program of its own, so that it can be killed without warning.
export class HostProgram extends Host {
  async start(at = this.port) {
    const c = this.child = spawn(process.execPath, [path.join(root, 'host', 'main.mjs'), '--data', this.data, '--port', String(at || await port()), '--child'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true, env: { ...process.env, ...this.o.env } });
    this.ended = new Promise((r) => c.on('exit', r));
    const first = await new Promise((ok, bad) => { let s = ''; c.stdout.on('data', (d) => { s += d; if (s.includes('\n')) ok(JSON.parse(s.split('\n')[0])); }); c.on('exit', (n) => bad(new Error('the host ended: ' + n))); });
    this.first = first; if (first.error) throw new Error(first.error);
    this.port = first.port; this.key = first.url.split('#host=')[1]; return this;
  }
  api(p, body, o = {}) { return super.api(p, body, { key: this.key, ...o }); }
  kill() { this.child.kill('SIGKILL'); return this.ended; }
  async stop() { this.child.stdin.end(); await this.ended; }
}
export class Drawer { constructor() { this.m = new Map(); } get(k) { return this.m.get(k) ?? null; } set(k, v) { this.m.set(k, v); return true; } remove(k) { this.m.delete(k); } keys() { return [...this.m.keys()]; } }

export function person(host, board, how = 'edit', o = {}) {
  const who = how === 'host' ? { key: host.key || KEY } : { token: board.links[how] };
  const s = new Sync({ live: `ws://127.0.0.1:${host.port}/live`, http: host.http, board: board.id, who: { ...who, name: o.name || how, color: 1, ...o.who }, store: o.store || new Drawer(), WebSocket: o.WebSocket || WebSocket });
  s.refusals = []; s.on('refused', (r) => s.refusals.push(r)); s.sorries = []; s.on('sorry', (r) => s.sorries.push(r)); s.start(); return s;
}
export const live = (...l) => until(() => l.every((s) => s.state === 'live'), () => 'everybody live: ' + l.map((s) => s.state + s.why).join(' '));
export const note = (x = 0, y = 0, more = {}) => ({ id: newId(), t: 'note', x, y, w: 200, h: 200, tx: '', ...more });
// Everybody has the same board as the host, nothing is on its way and everything is on the disk.
export async function same(room, ...l) {
  const print = () => fingerprint(room.objs);
  await until(() => l.every((s) => s.state === 'live' && !s.unsaved && s.rev === room.rev), () => 'the same board: host ' + room.rev + ', ' + l.map((s) => `${s.state} rev ${s.rev} unsent ${s.queue.length} unsafe ${s.unsafe.length}`).join(' | '), 25_000);
  const p = print(); for (const s of l) { if (fingerprint(s.view) !== p) throw new Error('a board differs'); if (fingerprint(s.base) !== p) throw new Error('a base differs'); }
  return p;
}
// A connection that says whatever it likes
export class Raw {
  constructor(host, o = {}) { this.got = []; this.ws = new WebSocket(`ws://127.0.0.1:${host.port}/live`, o); this.closed = new Promise((r) => { this.ws.on('close', (c) => { this.code = c; r(c); }); }); this.ws.on('error', (e) => { this.error = e; }); this.ws.on('message', (d) => { this.got.push(JSON.parse(d)); }); this.open = new Promise((ok) => { this.ws.on('open', () => ok(true)); this.ws.on('error', () => ok(false)); }); }
  send(m) { if (this.ws.readyState === 1) this.ws.send(typeof m === 'string' ? m : JSON.stringify(m)); }
  last(t) { return this.got.filter((m) => m.t === t).pop(); }
  async in(board, how = 'edit', o = {}) { await this.open; this.send({ t: 'hello', v: PROTOCOL, board: board.id, token: board.links[how], name: 'Raw', color: 0, ...o }); const w = await until(() => this.last('welcome') || this.last('bye'), 'welcome'); if (w.t === 'bye') return w; this.me = w; this.send({ t: 'from', e: w.epoch, r: w.rev }); await until(() => this.last('live') || this.last('reload'), 'live'); return w; }
  async tx(ops, n = (this.n = (this.n || 0) + 1), c = (this.c ||= newId(10))) { this.send({ t: 'tx', c, n, ops }); return until(() => this.got.find((m) => (m.t === 'no' || m.t === 'had') && m.c === c && m.n === n) || this.got.filter((m) => m.t === 'tx').flatMap((m) => m.l).find((e) => e.c === c && e.n === n) || (this.code && { closed: this.code }), 'an answer to an edit'); }
}
// Says something and gives the refusal, or '' when there was none
export async function ask(raw, m) { const n = raw.got.length; raw.send(m); raw.send({ t: 'zz' + raw.got.length }); await until(() => raw.got.slice(n).some((g) => g.t === 'sorry' && g.do.startsWith('zz')) || raw.code, 'an answer'); return raw.got.slice(n).find((g) => g.t === 'sorry' && !g.do.startsWith('zz'))?.why || ''; }
// Chance that can be repeated
export function dice(seed) { let a = seed >>> 0; const f = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.int = (n) => Math.floor(f() * n); f.of = (l) => l[f.int(l.length)]; return f; }
