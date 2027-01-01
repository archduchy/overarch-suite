/* The way out to a friend's host: reads the link that was pasted, and makes the few requests joining needs. The address comes from
   somebody else, so: only http and https, only fixed paths, no redirects, an end to every wait and every size, and a name that leads
   to a place nobody hosts a board at is refused when the connection is made, not before (a name can change what it means). */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import WebSocket from 'ws';
import { isId } from '../app/page/shared/schema.js';

export class Away extends Error { constructor(why) { super(why); this.why = why; } } // why: link, refused, address, offline, moved, tls, notours, slow, wait, big, hurt: join-words.js says it in words

const range = (...l) => { const b = new net.BlockList(); for (const [a, n] of l) b.addSubnet(a, n, a.includes(':') ? 'ipv6' : 'ipv4'); return b; };
const NEVER = range(['0.0.0.0', 8], ['169.254.0.0', 16], ['192.0.0.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4], ['::', 128], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['2001::', 32], ['::', 96], ['::ffff:0:0:0', 96]); // no board there; the last ones carry another address inside
const SELF = range(['127.0.0.0', 8], ['::1', 128]), HOME = range(['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10], ['fc00::', 7]);
const plain = (ip) => { // an IPv4 address written as an IPv6 one is that IPv4 address
  if (net.isIP(ip) !== 6) return ip; const s = new URL(`http://[${ip.replace(/%.*$/, '')}]`).hostname.slice(1, -1), m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s); if (!m) return s;
  const [a, b] = [parseInt(m[1], 16), parseInt(m[2], 16)]; return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
};
export function kindOf(ip) { const s = plain(ip), t = net.isIP(s) === 6 ? 'ipv6' : net.isIP(s) ? 'ipv4' : ''; if (!t) return 'never'; if (SELF.check(s, t)) return 'self'; if (NEVER.check(s, t)) return 'never'; return HOME.check(s, t) ? 'home' : 'world'; }
// A name from the internet must not lead to this PC or into the home network. Names that are only known at home may lead into it.
const homely = (name) => (name !== 'localhost' && !name.includes('.')) || /\.(local|lan|home|internal|home\.arpa|ts\.net|fritz\.box)$/.test(name);
// Over IPv6 the devices at home have addresses of the internet: what shares this PC's own network is at home too
export function near(ip, cards = os.networkInterfaces()) {
  const s = plain(ip), six = net.isIP(s) === 6; for (const a of Object.values(cards).flat()) { const own = plain(a.address); if (own === s) return 'self'; if (six && net.isIP(own) === 6 && kindOf(own) === 'world') { const b = new net.BlockList(); b.addSubnet(own, 64, 'ipv6'); if (b.check(s, 'ipv6')) return 'home'; } } return '';
}
export function allowed(name, ip, cards) { let k = kindOf(ip); if (k === 'world') k = near(ip, cards) || k; return k === 'world' || (k === 'self' && name === 'localhost') || (k === 'home' && homely(name)); }
export function lookup(name, o, done) { // what node asks for the addresses of a name, so the one that was checked is the one that is used
  dns.lookup(name, { ...o, all: true }, (e, l) => {
    if (e) return done(e); const ok = l.filter((a) => allowed(name.toLowerCase().replace(/\.$/, ''), a.address));
    if (!ok.length) return done(Object.assign(new Error('this name leads to a place where no board is'), { code: 'ENOTALLOWED' })); return o.all ? done(null, ok) : done(null, ok[0].address, ok[0].family);
  });
}

// http(s)://<address>/b/<board>#<secret>, with anything around it that came along when it was copied  ->  {at, board, token}
export function readLink(text) {
  if (typeof text !== 'string' || text.length > 5000) throw new Away('link'); const m = /https?:\/\/[^\s<>"']+/i.exec(text); if (!m) throw new Away('link');
  let u; try { u = new URL(m[0]); } catch { throw new Away('link'); }
  const p = /^\/b\/([A-Za-z0-9_-]{6,24})\/?$/.exec(u.pathname), t = /^#([A-Za-z0-9_-]{21,99})(?:~[\w-]*)?$/.exec(u.hash); if (!p || !isId(p[1]) || !t || u.username || u.password) throw new Away('link');
  const h = u.hostname.replace(/^\[|\]$/g, ''); if (net.isIP(h) && kindOf(h) === 'never') throw new Away('address');
  return { at: u.origin, board: p[1], token: t[1] };
}

const tunnel = (at) => /\.trycloudflare\.com$/i.test(new URL(at).hostname);
// Nobody there, in the words the page knows. An address of a tunnel is a new one each time, so there it means: ask for a new link.
export function awayOf(at, e) {
  if (e instanceof Away) return e; const c = String(e?.code || '');
  if (c === 'ENOTALLOWED') return new Away('address'); if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO|EPROTO/.test(c)) return new Away('tls'); return new Away(tunnel(at) ? 'moved' : 'offline');
}
export const notThem = (at, status) => new Away(tunnel(at) && (status >= 500 || status === 404 || status === 421) ? 'moved' : status >= 502 && status <= 599 ? 'offline' : status === 421 ? 'moved' : 'notours');

// One request. Gives {status, type, body}, the body never longer than `max`; everything else is an Away.
export function ask(at, path, { method = 'GET', session, body, size, feed, max = 10_000, ms = 15_000, agent = false, runs } = {}) {
  return new Promise((ok, no) => {
    const u = new URL(at), secure = u.protocol === 'https:', parts = []; let n = 0, over = false, still = 0, said = false;
    const done = () => { over = true; clearTimeout(still); clearTimeout(all); runs?.delete(end); if (feed) { feed.off('data', give); feed.off('end', last); feed.off('close', gone); } };
    const end = (e) => { if (over) return; done(); q.destroy(); no(awayOf(at, e)); };
    const wait = () => { clearTimeout(still); still = setTimeout(() => end(new Away('slow')), ms); }, all = setTimeout(() => end(new Away('slow')), 300_000);
    const q = (secure ? https : http).request({ protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || (secure ? 443 : 80), path, method, lookup, agent, maxHeaderSize: 16_384,
      headers: { ...(session ? { 'x-session': session } : {}), ...(body ? { 'content-type': 'application/json', 'content-length': body.length } : feed ? { 'content-type': 'application/octet-stream', 'content-length': size } : {}), 'accept-encoding': 'identity' } }, (a) => {
      said = true; wait(); if (+a.headers['content-length'] > max) return end(new Away('big'));
      a.on('data', (c) => { wait(); n += c.length; if (n > max) end(new Away('big')); else parts.push(c); }); a.on('error', end); a.on('aborted', () => end(new Away('offline')));
      a.on('end', () => { if (over) return; done(); if (!q.writableEnded) q.destroy(); ok({ status: a.statusCode, packed: a.headers['content-encoding'] === 'gzip', body: Buffer.concat(parts) }); });
    });
    // feed: what is passed on while it comes in. Once they have answered, the rest of it is not for them: who gave it reads it to its end
    const give = (c) => { wait(); if (!said && !q.write(c)) feed.pause(); }, last = () => { if (!said) q.end(); }, gone = () => { if (!feed.complete) end(new Away('offline')); };
    q.on('error', (e) => { if (!said) end(e); }); runs?.add(end); wait(); // after an answer has begun, the answer itself says how it went
    if (!feed) { q.end(body); return; } q.on('drain', () => feed.resume()); feed.on('data', give); feed.on('end', last); feed.on('close', gone);
  });
}
// What a host says before anybody comes in: does the link fit, does it want a name or a password
export async function door(at, board, token) {
  return doorSays(at, await ask(at, `/api/b/${board}/door`, { method: 'POST', body: Buffer.from(JSON.stringify({ token })) }).catch((e) => { throw e.why === 'big' ? new Away('notours') : e; }));
}
// Only what the page needs comes through. cloud is read from the address, not from what the host says
export function doorSays(at, r) {
  let m; try { m = JSON.parse(r.body.toString('utf8')); } catch { throw notThem(at, r.status); }
  if (r.status === 200 && [0, 1].includes(m?.name) && [0, 1].includes(m?.pass)) return { name: m.name, pass: m.pass, ...(tunnel(at) ? { cloud: 1 } : {}) };
  if (r.status === 403 && m?.why === 'link') throw new Away('refused'); if (r.status === 429) throw new Away('wait'); if (m?.why === 'unread') throw new Away('hurt'); throw notThem(at, r.status);
}
// The live connection. Without an Origin: this is a program, not a page of somebody's.
export const dial = (at) => new WebSocket(at.replace(/^http/i, 'ws') + '/live', { lookup, followRedirects: false, maxPayload: 16_000_000, handshakeTimeout: 15_000, perMessageDeflate: false });
