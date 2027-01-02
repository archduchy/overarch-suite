// The web server: pages, the host's own controls (only with the host key), pictures, and the live connections.
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';
import { LIMITS, allMay, cleanBoardName, isHash, isId, newId, picFits } from '../app/page/shared/schema.js';
import { Boards } from './boards.mjs';
import { Home } from './home.mjs';
import { Joined } from './joined.mjs';
import { Away } from './outside.mjs';
import { Bucket, HOST } from './limits.mjs';
import { Peer } from './peer.mjs';
import { Refused, same } from './room.mjs';
import { TYPE, look } from './pictures.mjs';
import { miss, tell, writeWhole } from './disk.mjs';
import { Store } from './store.mjs';
import { Tunnel } from './tunnel.mjs';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const nameOf = (u) => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname; } catch { return ''; } }; // '': not an address
// The address somebody comes from, for sharing the waiting room fairly and nothing else. Through a tunnel or a server in front on this PC it stands in a header; from anywhere else a header is only what the stranger writes
export function cameFrom(q) {
  let a = q.socket.remoteAddress || ''; if (/^(::ffff:)?127\.|^::1$/.test(a)) { const h = q.headers['cf-connecting-ip'] || String(q.headers['x-forwarded-for'] || '').split(',').pop().trim(); if (net.isIP(h)) a = h; }
  a = a.replace(/^::ffff:/, ''); return net.isIPv6(a) ? new URL(`http://[${a}]`).hostname.slice(1, -1).replace(/^((?:[^:]*:){4}).*/, '$1') : a; // one line at home has many IPv6 addresses with the same beginning
}
export const homeAddresses = () => Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map((a) => a.address);

export class Server {
  constructor({ root, data, key, brand, version, settings, saveSettings = async () => {}, listen = '127.0.0.1', port = 0, names = [], log = () => {}, room, keepOpenMs, licence = path.join(root, 'LICENSE.txt') }) {
    Object.assign(this, { licenceFile: licence, root, key, brand, version, settings, saveSettings, listen, port, names, log });
    this.boards = new Boards(data, { log, room, keepOpenMs }); this.my = new Home(this.boards, data); this.searches = new Bucket(5, 20); this.sessions = new Map(); this.peers = new Set(); this.uploads = 0; this.homeServers = [];
    this.tunnel = new Tunnel(root, () => this.port); this.joined = new Joined({ data, log, isHost: (k) => this.isHost(k), own: (L) => this.ownBoard(L), licence: () => this.licence() }); this.wrong = new Bucket(2, 20); this.doors = new Bucket(5, 60);
    for (const u of names) if (!nameOf(u)) log(`--name ${u} is not an address: left out`);
    this.page = path.join(root, 'app', 'page'); this.files = new Map();
    const take = (d, at) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) take(p, at + e.name + '/'); else if (MIME[path.extname(e.name)]) this.files.set(at + e.name, p); } };
    take(this.page, '/p/'); this.cache = new Map();
    // noServer: the same reader for every way in. No compression: it costs memory per guest and can be abused.
    this.wss = new WebSocketServer({ noServer: true, maxPayload: HOST.message, perMessageDeflate: false, clientTracking: false });
  }
  // ---- what peer.mjs needs
  isHost(k) { if (typeof k === 'string' && k.length < 100 && same(k, this.key)) return true; return false; }
  open(id) { return this.boards.open(id); }
  left(room) { this.boards.left(room); }

  make() {
    const s = http.createServer({ maxHeaderSize: 16_384, requestTimeout: 300_000, headersTimeout: 15_000, keepAliveTimeout: 20_000 }, (q, a) => this.answer(q, a).catch((e) => this.fail(a, e)));
    s.maxConnections = HOST.peers + 300; s.on('upgrade', (q, sock, head) => this.upgrade(q, sock, head)); s.on('clientError', (e, sock) => { if (sock.writable) sock.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });
    return s;
  }
  async start() {
    await this.boards.start(); await this.my.start(); await this.joined.start(); this.http = this.make();
    await new Promise((ok, bad) => { this.http.once('error', bad); this.http.listen(this.port, this.listen, ok); });
    this.port = this.http.address().port;
    this.pulse = setInterval(() => { for (const p of this.peers) { if (!p.alive) { p.ws.terminate(); continue; } p.alive = false; if (p.ws.readyState === 1) { p.ws.ping(); if (p.sub) p.send({ t: 'beat' }); } } this.joined.pulse(); }, 30_000);
    if (this.settings.home) await this.home(true);
    return this.port;
  }
  // The home network: only on this PC's private addresses, and only while the host has it switched on.
  async home(on) {
    for (const s of this.homeServers) { s.close(); s.closeAllConnections?.(); } this.homeServers = []; this.homeWhy = '';
    if (!on || net.isIP(this.listen) && this.listen !== '127.0.0.1') return;
    for (const ip of homeAddresses()) await new Promise((r) => { const s = this.make(); s.once('error', (e) => { this.homeWhy = e.code; r(); }); s.listen(this.port, ip, () => { this.homeServers.push(s); r(); }); });
  }
  async stop() {
    clearInterval(this.pulse); this.tunnel.stop(); for (const s of [this.http, ...this.homeServers]) s?.close(); // first: whoever is sent away now would be back before the last board is saved
    for (const d of await Promise.allSettled([this.joined.stop(), this.boards.stop()])) if (d.status === 'rejected') throw d.reason;
    await new Promise((r) => setTimeout(r, 60)); for (const p of this.peers) p.ws.terminate(); for (const s of [this.http, ...this.homeServers]) s?.closeAllConnections?.();
  }

  // Only names that belong to this host. A strange name means somebody else's page points at this PC.
  known(host) {
    if (typeof host !== 'string' || !host || host.length > 260) return false;
    const h = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
    if (net.isIP(h) || h === 'localhost') return true;
    return !!h && [this.settings.address, this.tunnel.url, ...this.names].some((u) => u && nameOf(u) === h);
  }
  upgrade(q, sock, head) {
    const stop = (n, t) => { sock.end(`HTTP/1.1 ${n} ${t}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    sock.on('error', () => {}); // 'close' follows
    const join = q.url === '/join'; if (q.url !== '/live' && !join) return stop(404, 'Not Found'); // join: the host's own page, on its way to somebody else's board
    if (!this.known(q.headers.host)) return stop(421, 'Misdirected Request');
    if (q.headers.origin !== undefined) { let o = ''; try { o = new URL(q.headers.origin).host; } catch {} if (o !== q.headers.host) return stop(403, 'Forbidden'); }
    if (join) { this.wss.handleUpgrade(q, sock, head, (ws) => { sock.setNoDelay?.(true); this.joined.enter(ws); }); return undefined; }
    const from = cameFrom(q), atDoor = [...this.peers].filter((p) => !p.room); let mute = null;
    if (atDoor.length >= HOST.waitingAtDoor) { // full: the address with the most waiting makes way, there the one that has said nothing the longest. So one stranger pushes out nobody but himself
      const many = new Map([[from, 1]]); for (const p of atDoor) many.set(p.from, (many.get(p.from) || 0) + 1); let most = many.get(from) - 1;
      for (const p of atDoor) if (!p.greeted && many.get(p.from) > most) { most = many.get(p.from); mute = p; }
      if (mute) mute.leave(4003, 'busy');
    }
    if (this.peers.size >= HOST.peers || (atDoor.length >= HOST.waitingAtDoor && !mute)) return stop(503, 'Busy');
    this.wss.handleUpgrade(q, sock, head, (ws) => { sock.setNoDelay?.(true); const p = new Peer(ws, this); p.from = from; this.peers.add(p); });
  }

  heads(a, host) {
    const h = /^[a-zA-Z0-9.:[\]-]+$/.test(host || '') ? host : '';
    a.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'${h ? ` ws://${h} wss://${h}` : ''}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    a.setHeader('X-Content-Type-Options', 'nosniff'); a.setHeader('Referrer-Policy', 'no-referrer'); a.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); a.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    a.setHeader('X-Robots-Tag', 'noindex, nofollow'); a.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  }
  json(a, code, v) { const b = Buffer.from(JSON.stringify(v)); a.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Length': b.length }); a.end(b); }
  fail(a, e) {
    if (e instanceof Away) { if (!a.headersSent) this.json(a, 400, { why: e.why }); return; }
    if (e instanceof Refused) { if (!a.headersSent) this.json(a, e.message === 'busy' ? 503 : 400, { why: e.message }); return; }
    if (e.unread) { tell(e); if (a.headersSent) a.destroy(); else this.json(a, 503, { why: 'unread' }); return; }
    this.log(e.stack || String(e)); if (!a.headersSent) this.json(a, 500, { why: 'error' }); else a.destroy();
  }
  async body(q, max) {
    if (+q.headers['content-length'] > max) throw new Refused('big');
    const parts = []; let n = 0; for await (const c of q) { n += c.length; if (n > max) { q.destroy(); throw new Refused('big'); } parts.push(c); } return Buffer.concat(parts);
  }
  // A big body straight to a file, so that it never lies in memory whole: {file, size, sum, head: its first two megabytes}
  async toDisk(q, file, max) {
    if (+q.headers['content-length'] > max) throw new Refused('big'); const h = await fs.promises.open(file, 'wx'), sum = crypto.createHash('sha256'), head = []; let size = 0, small = 0;
    const at = Date.now(), look1 = setInterval(() => { if (size < HOST.slowest * (Date.now() - at) / 1000) q.destroy(); }, HOST.slowMs); // a place among the uploads isn't held by sending almost nothing
    try {
      for await (const c of q) { size += c.length; if (size > max) { q.destroy(); throw new Refused('big'); } sum.update(c); if (small < 2_000_000) { head.push(c); small += c.length; } await h.writeFile(c); }
      await h.sync(); await h.close(); return { file, size, sum: sum.digest('hex'), head: Buffer.concat(head) };
    } catch (e) { await h.close().catch(tell); await fs.promises.rm(file, { force: true }).catch(tell); throw e; } finally { clearInterval(look1); }
  }
  async few(q) { let v; try { v = JSON.parse((await this.body(q, 2_000_000)).toString('utf8') || '{}'); } catch (e) { throw e instanceof Refused ? e : new Refused('bad'); } return v && typeof v === 'object' ? v : {}; } // a list of many ids
  async png(q, a, f, post, save = (data) => writeWhole(f, data)) { // a small picture of a board or a template
    if (post) { const data = await this.body(q, 400_000), info = look(data); if (!info || info.ext !== 'png' || info.w > 1000 || info.h > 1000) throw new Refused('picture'); await save(data); return this.json(a, 200, { ok: true }); }
    const data = await fs.promises.readFile(f).catch(miss()); if (!data) return this.json(a, 404, { why: 'none' }); a.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', 'Content-Length': data.length }); return a.end(data);
  }
  file(q, a, name, code = 200) {
    const f = this.files.get(name); if (!f) return this.json(a, 404, { why: 'none' });
    const st = fs.statSync(f); let c = this.cache.get(name);
    if (!c || c.at !== st.mtimeMs) {
      let raw = fs.readFileSync(f); const ext = path.extname(f);
      if (ext === '.html') raw = Buffer.from(raw.toString('utf8').replaceAll('{{NAME}}', this.brand.name).replaceAll('{{VERSION}}', this.version));
      c = { at: st.mtimeMs, raw, gz: raw.length > 800 && ext !== '.png' ? zlib.gzipSync(raw) : null, type: MIME[ext], tag: `"${zlib.crc32(raw).toString(16)}-${raw.length}"` }; this.cache.set(name, c);
    }
    if (q.headers['if-none-match'] === c.tag) { a.writeHead(304, { ETag: c.tag, 'Cache-Control': 'no-cache' }); return a.end(); }
    const gz = c.gz && /\bgzip\b/.test(q.headers['accept-encoding'] || ''), b = gz ? c.gz : c.raw;
    a.writeHead(code, { 'Content-Type': c.type, 'Cache-Control': 'no-cache', ETag: c.tag, 'Content-Length': b.length, Vary: 'Accept-Encoding', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) }); a.end(q.method === 'HEAD' ? undefined : b);
  }

  // The text of the licence: null when the file is missing, empty, too big or no plain file
  async licence(read = false) {
    const s = await fs.promises.lstat(this.licenceFile).catch(miss()); if (!s?.isFile() || !s.size || s.size > HOST.licence) return null;
    if (!read) return true; const b = await fs.promises.readFile(this.licenceFile).catch(miss()); return b && b.length <= HOST.licence ? b : null;
  }

  async answer(q, a) {
    this.heads(a, q.headers.host);
    if (!this.known(q.headers.host)) { a.writeHead(421, { 'Content-Type': 'text/plain; charset=utf-8' }); return a.end('This address is not known here yet. The host can add it under Sharing, "Your own address".'); }
    let p, parts; try { p = new URL(q.url, 'http://x').pathname; parts = p.split('/').map(decodeURIComponent); } catch { return this.json(a, 404, { why: 'none' }); }
    const get = q.method === 'GET' || q.method === 'HEAD';
    if (get && p === '/') return this.file(q, a, '/p/home.html');
    if (get && /^\/[bj]\/[A-Za-z0-9_-]{6,24}$/.test(p)) return this.file(q, a, '/p/board.html');
    if (get && p === '/favicon.ico') return this.file(q, a, '/p/icon.svg');
    if (get && p === '/robots.txt') { a.writeHead(200, { 'Content-Type': 'text/plain' }); return a.end('User-agent: *\nDisallow: /\n'); }
    if (get && p === '/licence') { // for everybody, without a link or a key: always this one file, whatever the address says
      const b = await this.licence(true); if (!b) return this.json(a, 404, { why: 'none' });
      a.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Length': b.length }); return a.end(q.method === 'HEAD' ? undefined : b);
    }
    if (get && p.startsWith('/p/')) return this.file(q, a, p);
    if (p.startsWith('/api/b/')) return this.guest(q, a, p.slice(7).split('/'));
    if (p.startsWith('/api/j/')) return this.joined.guest(q, a, p.slice(7).split('/'), (...x) => this.json(...x));
    if (p.startsWith('/api/host/')) return this.hosts(q, a, parts.slice(3));
    return this.json(a, 404, { why: 'none' });
  }

  // ---- for people on a board: the secret of their live connection opens it, as long as that connection stands
  async guest(q, a, [id, what, hash]) {
    if (q.method === 'POST' && what === 'door') return this.door(q, a, id);
    const peer = this.sessions.get(q.headers['x-session']); if (!peer || peer.gone || peer.room.id !== id) return this.json(a, 403, { why: 'session' });
    const R = peer.room;
    if (q.method === 'GET' && what === 'all') {
      const ms = R.bucket(peer.member, 'whole').take(1); if (ms) return this.json(a, 429, { why: 'wait', ms });
      const b = await R.whole(peer.role); a.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store', 'Content-Length': b.length }); return a.end(b);
    }
    if (q.method === 'GET' && (what === 'gone' || what === 'acts')) { if (!['edit', 'host'].includes(peer.role)) return this.json(a, 403, { why: 'view' }); if (what === 'gone' && !R.mayBack(peer)) return this.json(a, 403, { why: 'may' }); const ms = R.bucket(peer.member, 'whole').take(1); if (ms) return this.json(a, 429, { why: 'wait', ms }); const from = /^\d{1,6}$/.test(hash || '') ? +hash : 0, l = what === 'gone' ? R.gone(from) : R.activity(from); return this.json(a, 200, { l, more: from + l.length < (what === 'gone' ? R.bin.length : R.acts.size) ? 1 : 0 }); }
    if (q.method === 'GET' && what === 'pic' && isHash(hash)) {
      const pic = R.pics.get(hash); if (!pic) return this.json(a, 404, { why: 'none' });
      a.writeHead(200, { 'Content-Type': TYPE[pic.ext], 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Length': pic.size, 'Content-Security-Policy': "default-src 'none'; sandbox" });
      const s = fs.createReadStream(path.join(R.dir, 'pics', `${hash}.${pic.ext}`)); s.on('error', () => a.destroy()); a.on('close', () => s.destroy()); return s.pipe(a);
    }
    if (q.method === 'POST' && what === 'pic') {
      if (!['edit', 'host'].includes(peer.role)) return this.json(a, 403, { why: 'view' });
      const each = R.bucket(peer.member); if (this.uploads >= HOST.uploads || (each.sending || 0) >= HOST.uploadsEach) return this.json(a, 429, { why: 'wait', ms: 1500 });
      this.uploads++; each.sending = (each.sending || 0) + 1; let f = null, over; R.incoming.set(q, new Promise((r) => { over = r; }));
      try {
        if (+q.headers['content-length'] > LIMITS.imageBytes) throw new Refused('big');
        const ms = R.bucket(peer.member, 'upload').take(+q.headers['content-length'] || LIMITS.imageBytes); if (ms) return this.json(a, 429, { why: 'wait', ms });
        if (R.lowDisk && peer.role !== 'host') throw new Refused('disk');
        f = await this.toDisk(q, path.join(R.dir, 'pics', `new-${newId()}.tmp`), LIMITS.imageBytes); const info = look(f.head);
        if (!info || !picFits(info.w, info.h)) throw new Refused('picture');
        if (peer.gone || R.closing) throw new Refused('session');
        return this.json(a, 200, { src: await R.addPicture(peer, f, info), w: info.w, h: info.h });
      } finally { this.uploads--; each.sending--; if (f) await fs.promises.rm(f.file, { force: true }).catch(tell); R.incoming.delete(q); over(); }
    }
    return this.json(a, 404, { why: 'none' });
  }

  // Before anybody comes in: does this board want a name, does it have a password? Only for who holds one of its links.
  // cloud: this guest came through the internet tunnel; licence: there is a text at /licence
  async door(q, a, id) {
    let m; try { m = JSON.parse((await this.body(q, 1000)).toString('utf8')); } catch (e) { throw e instanceof Refused ? e : new Refused('bad'); }
    const d = isId(id) ? await this.boards.door(id) : null, t = m?.token;
    if (!d || typeof t !== 'string' || t.length > 100 || !Object.entries(d.links).some(([r, l]) => !d.shut?.includes(r) && same(l, t))) return this.doors.take(1) ? this.json(a, 429, { why: 'wait', ms: 1000 }) : this.json(a, 403, { why: 'link' }); // only wrong ones are counted: strangers can't keep the others out
    return this.json(a, 200, { name: allMay(d.may).name, pass: d.pass ? 1 : 0, ...(this.tunnel.state === 'on' && nameOf('http://' + q.headers.host) === nameOf(this.tunnel.url) ? { cloud: 1 } : {}), ...(await this.licence() ? { licence: 1 } : {}) });
  }

  // Does this link lead to one of the boards here? Its id, true when it leads here but to no board, false when it leads away.
  async ownBoard({ at, board, token }) {
    const u = new URL(at), here = new Set([...this.reach().at.map((a) => new URL(a.url).origin), `http://localhost:${this.port}`]); if (here.has(at) || (+u.port === this.port && /^(127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname)) || this.names.some((n) => nameOf(n) === u.hostname)) return (await this.boards.has(board)) ? board : true;
    const d = (await this.boards.has(board)) ? await this.boards.door(board) : null; return d && Object.values(d.links || {}).some((l) => same(l, token)) ? board : false; // the same board at an address this host doesn't know of
  }

  // ---- for the host only
  async hosts(q, a, [what, id, act, arg]) {
    if (!this.isHost(q.headers['x-key'])) { if (this.wrong.take(1)) return this.json(a, 429, { why: 'wait' }); return this.json(a, 403, { why: 'key' }); }
    const B = this.boards, post = q.method === 'POST', small = async () => { const s = await this.body(q, 100_000); try { const v = JSON.parse(s.toString('utf8') || '{}'); return v && typeof v === 'object' ? v : {}; } catch { throw new Refused('bad'); } };
    if (what === 'state' && !post) return this.json(a, 200, { name: this.brand.name, version: this.version, boards: (await B.list()).map((b) => ({ ...b, folder: this.my.of[b.id] || '' })), folders: this.my.folders, joined: this.joined.shown(), bin: await B.binList(), ...this.reach(), size: await B.size(), data: B.data });
    if (what === 'me' && !post) return this.json(a, 200, await B.owner()); // for the app's window, when its browser storage is new
    if (what === 'reach') {
      if (post) {
        const m = await small();
        if (typeof m.home === 'boolean') { this.settings.home = m.home; await this.home(m.home); }
        if (typeof m.address === 'string') { let s = m.address.trim().replace(/\/+$/, ''); if (s) { try { const u = new URL(/^https?:\/\//.test(s) ? s : 'https://' + s); s = u.origin; } catch { throw new Refused('address'); } } this.settings.address = s; }
        if (m.internet === true) this.tunnel.start(); if (m.internet === false) this.tunnel.stop();
        await this.saveSettings(this.settings);
      }
      return this.json(a, 200, this.reach());
    }
    if (what === 'joined') return this.joined.hosts(q, a, [id, act], { json: (...x) => this.json(...x), small });
    if (what === 'boards' && post && !id) return this.json(a, 200, { id: await B.create((await small()).name) });
    if (what === 'put-in' && post) return this.json(a, 200, await B.putIn((await this.body(q, 260_000_000)).toString('utf8')));
    if (what === 'bin' && post && id === 'remove') { const r = await B.drop((await small()).files); await this.my.forget(r.done.map((f) => f.split('~')[0])); return this.json(a, 200, r); } // {files: [...]} as the list names them
    if (what === 'search' && post) { const ms = this.searches.take(1); if (ms) return this.json(a, 429, { why: 'wait', ms }); return this.json(a, 200, await this.my.search((await small()).q)); }
    if (what === 'folders' && post) {
      const m = await small(), H = this.my; if (!id) return this.json(a, 200, { id: await H.addFolder(m.name) });
      if (id === 'move') await H.move(m.boards, m.folder); else if (act === 'name') await H.nameFolder(id, m.name); else if (act === 'remove') await H.dropFolder(id); else return this.json(a, 404, { why: 'none' }); return this.json(a, 200, { ok: true });
    }
    if (what === 'templates') {
      const H = this.my; if (!id) return this.json(a, 200, post ? { id: await H.keep(await this.few(q)) } : { templates: await H.templates() });
      if (act === 'thumb') { await H.about(id); return this.png(q, a, H.at(id, 'thumb.png'), post); }
      if (!post) return this.json(a, 404, { why: 'none' }); const m = await small();
      if (act === 'name') { await H.describe(id, m); return this.json(a, 200, { ok: true }); } if (act === 'remove') { await H.drop(id); return this.json(a, 200, { ok: true }); }
      if (act === 'use') return this.json(a, 200, await H.use(id, m.board)); if (act === 'board') return this.json(a, 200, { id: await H.board(id, m.name) });
    }
    if (what === 'bin' && post && !id) return this.json(a, 200, { ok: await B.fromBin((await small()).file) });
    if (what === 'boards' && isId(id)) {
      if (!(await B.has(id))) return this.json(a, 404, { why: 'board' });
      if (post && act === 'name') return this.json(a, 200, { ok: await B.rename(id, (await small()).name) });
      if (post && act === 'remove') return this.json(a, 200, { ok: await B.toBin(id) });
      if (act === 'file' && !post) { const s = Buffer.from(await B.takeOut(id)); a.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': s.length, 'Cache-Control': 'no-store' }); return a.end(s); }
      if (post && act === 'copy') return this.json(a, 200, { id: await B.copy(id, cleanBoardName((await small()).name)) });
      if (post && act === 'star') { const on = !!(await small()).on; return this.json(a, 200, { ok: await B.mark(id, (d) => { if (on) d.star = 1; else delete d.star; }) }); }
      if (post && act === 'erase') { // {ids: [entry of its bin, ...]} or {who: somebody's id}: gone everywhere on this board. look: only says what would go
        const m = await small(), things = m.who === undefined; if (things ? !Array.isArray(m.ids) || !m.ids.length || m.ids.length > 5000 || !m.ids.every(isId) : !isId(m.who) || m.ids !== undefined || (m.name !== undefined && typeof m.name !== 'string')) throw new Refused('bad');
        const r = await B.erase(id, { ids: m.ids, who: m.who, name: m.name, look: m.look === 1 }); this.my.unlearn(id); return this.json(a, 200, r);
      }
      const pic = (n) => path.join(B.dir, id, n + '.png'); // thumb: made by the page as it goes; cover: chosen by the host, goes before it until it is taken off again
      if (act === 'cover' && post && arg === 'remove') { await fs.promises.rm(pic('cover'), { force: true }); return this.json(a, 200, { ok: true }); }
      if ((act === 'cover' && post) || act === 'thumb') return this.png(q, a, pic(act === 'cover' || (!post && fs.existsSync(pic('cover'))) ? 'cover' : 'thumb'), post, (data) => B.picture(id, act + '.png', data, arg));
      let R; try { R = await B.open(id); } catch (e) {
        if (!e.unread || act !== 'versions') throw e; tell(e); // its older states are files of their own: they are there without the board
        if (!post) return this.json(a, 200, { unread: 1, versions: await this.older(id) }); const m = await small(); if (m.as !== 'new') throw e;
        return this.json(a, 200, await B.copyUnread(id, m.at, cleanBoardName(m.name)));
      }
      if (R) R.used++; try {
      if (act === 'links') { if (post) { const m = await small(); if (m.shut) R.shutLinks(m.shut); else if (typeof m.pass === 'string') R.setPass(m.pass); else if (m.all) R.everyoneAgain(); else R.newLinks(); await R.saveDoor(); } B.left(R); return this.json(a, 200, { links: R.door.links, shut: R.door.shut || [], pass: !!R.door.pass, ...this.reach() }); }
      if (post && act === 'gone') { const l = (await small()).ids; if (!Array.isArray(l) || !l.length || l.length > 5000 || !l.every(isId)) throw new Refused('bad'); const n = await R.forget(l); B.left(R); return this.json(a, 200, { gone: n }); } // things out of this board's bin for good
      if (act === 'versions' && !post) { B.left(R); return this.json(a, 200, { versions: await this.older(id, R.store) }); }
      if (act === 'versions' && post) { // {keep: name}: keep the board as it is now; {at, name}: name one; {at, as: 'new'}: open it as a board of its own; {at}: go back to it
        const m = await small(), named = (at) => { R.door.named = { ...R.door.named }; const s = cleanBoardName(m.keep ?? m.name); if (s) R.door.named[at] = s; else delete R.door.named[at]; const l = Object.keys(R.door.named).sort(); while (l.length > 50) delete R.door.named[l.shift()]; return R.saveDoor(); };
        if (m.keep !== undefined) { if (!(await R.copy(true))) throw new Refused('disk'); const at = R.store.lastVersion; await named(at); B.left(R); return this.json(a, 200, { at }); }
        const v = await R.store.readVersion(m.at); if (!v) throw new Refused('version');
        if (typeof m.name === 'string' && !m.as) { await named(m.at); B.left(R); return this.json(a, 200, { ok: true }); }
        const held = new Map(m.as === 'new' && R.side.priv ? [] : v.hush || []), objs = v.objs.map((o) => (o.pv && held.has(o.id) ? { ...o, tx: held.get(o.id).tx, rt: held.get(o.id).rt || [] } : o));
        if (m.as === 'new') { const id2 = await B.copy(id, cleanBoardName(m.name) || `${R.door.name.slice(0, 60)} (older)`, objs); return this.json(a, 200, { id: id2 }); }
        const n = await R.replace(objs); B.left(R); return this.json(a, 200, { objects: n });
      }
      } finally { if (R) { R.used--; B.left(R); } } // whatever happened: a board nobody uses closes again
    }
    return this.json(a, 404, { why: 'none' });
  }
  async older(id, store = new Store(path.join(this.boards.dir, id))) { const named = (await this.boards.door(id))?.named; return (await store.versions()).map((v) => ({ ...v, name: named?.[v.at] || '' })); }
  reach() {
    const at = [{ kind: 'pc', url: `http://127.0.0.1:${this.port}` }];
    for (const s of this.homeServers) { const x = s.address(); if (x) at.push({ kind: 'home', url: `http://${x.address}:${this.port}` }); }
    if (this.settings.address) at.push({ kind: 'own', url: this.settings.address });
    if (this.tunnel.state === 'on') at.push({ kind: 'internet', url: this.tunnel.url });
    return { at, home: !!this.settings.home, homeWhy: this.homeWhy || '', address: this.settings.address || '', tunnel: this.tunnel.look(), listen: this.listen };
  }
}
