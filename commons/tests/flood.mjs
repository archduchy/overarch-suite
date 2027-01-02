// A program of its own for join-hostile.test.mjs: a host that lets people in and then sends as much as the line takes. Says its port; ends with its stdin.
import http from 'node:http';
import zlib from 'node:zlib';
import { WebSocketServer } from 'ws';

const kind = process.argv[2], note = (i) => ({ id: 'note-' + String(i).padStart(6, '0'), t: 'note', x: 0, y: 0, w: 100, h: 100, tx: '' });
// the whole board, by kind: many things on it for 'tables', nothing but empty pieces for 'reload' (small on the line, huge when read)
const all = kind === 'tables' ? Buffer.from(JSON.stringify({ e: 'epoch-1', r: 0, objs: Array.from({ length: 30_000 }, (_, i) => note(i)) })) : kind === 'reload' ? zlib.gzipSync(`{"e":"epoch-1","r":0,"objs":[],"x":[${'{},'.repeat(13_000_000)}{}]}`) : Buffer.from('{"e":"epoch-1","r":0,"objs":[]}');
const table = (i) => ({ id: 'table-' + String(i).padStart(6, '0'), t: 'tab', x: 0, y: 0, cl: [{ i: 'aaaa', w: 100 }], rw: [{ i: 'bbbb', h: 40 }] }), once = { tables: () => JSON.stringify({ t: 'tx', l: [0, 1, 2].map((k) => ({ r: k + 1, m: 'someone-1', c: 'edit-' + k + '-abc', n: k + 1, ops: Array.from({ length: 50_000 }, (_, i) => (i % 2 ? ['-', table(i - 1).id] : ['+', table(i)])) })) }), reload: () => '{"t":"reload"}' }[kind];
const small = { names: (i) => ({ t: 'board', name: 'n' + (i % 2) }), asks: (i) => (i % 2 ? { t: 'come', m: 'someone-1', v: [i, 0, 100, 100] } : { t: 'ask', m: 'person-' + i }) }[kind]; let sent = 0;
const srv = http.createServer((q, a) => { q.resume(); if (q.url.endsWith('/door')) { a.end('{"name":1,"pass":0}'); return; } a.writeHead(200, kind === 'reload' ? { 'content-encoding': 'gzip' } : {}); a.end(all); }), wss = new WebSocketServer({ server: srv, path: '/live' });
const big = JSON.stringify({ t: kind, l: Array.from({ length: 2000 }, (_, i) => ({ id: 'person-' + i, name: 'x'.repeat(40), role: 'view', here: 1 })) });
wss.on('connection', (w) => {
  w.on('error', () => {}); w.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'hello') w.send(JSON.stringify({ t: 'welcome', you: 'peer-one', me: { id: 'me-there-1', role: 'edit', co: 1 }, session: 's'.repeat(32), epoch: 'epoch-1', rev: 0, board: { name: 'Flood' }, members: [] })); if (m.t === 'from') { w.send('{"t":"live","r":0,"safe":0,"p":{}}'); if (once) { w.send(once()); return; } setInterval(() => { if (small) { for (let i = 0; i < 2000 && w.bufferedAmount < 5_000_000; i++) w.send(JSON.stringify(small(sent++))); return; } for (let i = 0; i < 40 && w.bufferedAmount < 20_000_000; i++) w.send(big); }, 1); } });
});
srv.listen(0, '127.0.0.1', () => console.log(srv.address().port)); process.stdin.on('end', () => process.exit()).resume();
