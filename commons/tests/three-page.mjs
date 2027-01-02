/* The real thing: the host as a program of its own and FOUR separate browsers at once (host, two guests, a phone that comes late), with real mouse and keys.
   Everybody works at the same time, one loses the connection, the host is killed without warning, somebody only looks, somebody is removed. After each part all boards are compared.
   Run: node tests/home-lock.mjs --wait 14 node tests/three-page.mjs */
import assert from 'node:assert/strict';
import { Browser, cutOff } from './board-drive.mjs';
import { HostProgram, sleep, until } from './help.mjs';

const host = await new HostProgram().start(), browsers = [], bad = [], pages = {}; let failed = 0, done = 0, b;
async function step(name, f) { const t = Date.now(); try { await f(); done++; console.log(`ok    ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`WRONG ${name}\n      ${String(e.stack || e).split('\n').slice(0, 5).join('\n      ')}`); } }
async function guest(name, how, o = {}) {
  const w = await new Browser().start(); browsers.push(w); const p = pages[name] = await w.page({ origin: host.http, ...o });
  if (how === 'host') { await p.open(host.http + '/p/icon.svg'); await p.js(`localStorage.setItem('hostkey',${JSON.stringify(host.key)});localStorage.setItem('name',${JSON.stringify(JSON.stringify(name))});localStorage.setItem('set',JSON.stringify({picker:false}))`); await p.open(`${host.http}/b/${b.id}`); }
  else { await p.open(`${host.http}/b/${b.id}#${b.links[how]}`); await until(() => p.js('!!document.querySelector("#screen input")'), 'the question for a name'); await p.js('document.querySelector("#screen input").select()'); await p.type(name); await p.press('Join'); }
  await p.live(); await sleep(200); return p;
}
const print = (p) => p.js("import('/p/shared/schema.js').then(m=>JSON.stringify([m.fingerprint(board.sync.view),m.fingerprint(board.sync.base),board.sync.view.size,board.sync.unsaved]))").then(JSON.parse);
const same = async (...l) => { let all; await until(async () => { all = await Promise.all(l.map(print)); return all.every((a) => a[0] === all[0][0] && a[1] === all[0][0] && !a[3]); }, () => 'the same board: ' + JSON.stringify(all?.map((a) => [a[0] === all[0][0], a[1] === all[0][0], a[2], a[3]])), 30_000); return all[0][2]; };
const write = async (p, x, y, words) => { await p.key('Escape'); await p.key('n'); await p.click(x, y); await p.type(words); await p.key('Escape'); await p.key('Escape'); }, has = (p, words) => until(() => p.js(`board.objects.some(o=>o.tx===${JSON.stringify(words)})`), 'to have: ' + words);

// What the host's page writes when the host ends while the small picture for the list is on its way: only this request, from this place
const lostPicture = [/^Failed to load resource: net::ERR_CONNECTION_REFUSED https?:\/\/[^/ ]+\/api\/host\/boards\/[^/ ]+\/thumb\/[^/ ]+$/, /^TypeError: Failed to fetch\n(?:\s+at window\.fetch \(<anonymous>:\d+:\d+\)\n)?\s+at (?:async )?api \(\S+\/p\/js\/people\.js:\d+:\d+\)\n\s+at (?:async )?make \(\S+\/p\/js\/together-board\.js:\d+:\d+\)$/];

try {
  b = await host.board('Four browsers'); let H, A, C, P;
  await step('three browsers come in: everybody sees everybody', async () => {
    [H, A, C] = await Promise.all([guest('Hanna', 'host'), guest('Ada', 'edit'), guest('Cem', 'edit')]);
    for (const p of [H, A, C]) await until(() => p.js('board.sync.peers.size>=2||board.sync.members.size>=3'), 'the others');
    for (const p of [H, A, C]) await p.view(-700, -400, 1);
  });
  await step('all write at the same moment, with the mouse and the keys', async () => {
    for (let r = 0; r < 4; r++) await Promise.all([H, A, C].map((p, i) => write(p, 260 + i * 330, 170 + r * 130, `${'HAC'[i]} wrote ${r}`)));
    for (const p of [H, A, C]) for (let r = 0; r < 4; r++) for (const c of 'HAC') await has(p, `${c} wrote ${r}`);
    assert.ok(await same(H, A, C) >= 12);
  });
  await step('all move the same things and change their colour at once', async () => {
    const ids = await H.js("board.objects.filter(o=>o.t==='note').map(o=>o.id)");
    await Promise.all([H, A, C].map((p, i) => p.js(`(async()=>{const ids=${JSON.stringify(ids)};for(let k=0;k<60;k++){const id=ids[(k*7+${i})%ids.length];board.sync.edit([['=',id,{x:(k*37*${i + 1})%900-600,y:(k*53*${i + 2})%600-300}]]);if(k%5===0)board.sync.edit([['=',id,{c:['yellow','blue','pink'][${i}]}]]);await new Promise(r=>setTimeout(r,15))}})()`)));
    assert.equal(await same(H, A, C), ids.length);
  });
  await step('undo takes back only the own work', async () => {
    await write(A, 300, 700, 'Ada undoes this'); await write(C, 700, 700, 'Cem keeps this'); await has(A, 'Cem keeps this'); await has(C, 'Ada undoes this');
    for (let i = 0; i < 4 && await A.js("board.objects.some(o=>o.tx==='Ada undoes this')"); i++) await A.key('Ctrl+z'); await until(() => C.js("!board.objects.some(o=>o.tx==='Ada undoes this')"), 'gone for Cem too'); await has(H, 'Cem keeps this'); await same(H, A, C);
  });
  await step('a phone comes in late and gets exactly this board', async () => { P = await guest('Pia', 'edit', { w: 390, h: 844, mobile: true }); assert.ok(await same(H, A, C, P) > 5); });
  await step('one loses the line, both sides go on, then all is the same again', async () => {
    await C.cdp('Network.enable'); await C.cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 }); await C.js('board.sync.ws?.close?.()'); await until(() => C.js("board.sync.state!=='live'"), 'no line');
    await write(C, 500, 500, 'Written without a line'); await write(A, 400, 300, 'Meanwhile'); await has(H, 'Meanwhile'); assert.ok(!(await H.js("board.objects.some(o=>o.tx==='Written without a line')")));
    await C.cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await C.live(); await C.expected(cutOff('ERR_INTERNET_DISCONNECTED')); for (const p of [H, A, P]) await has(p, 'Written without a line'); await has(C, 'Meanwhile'); await same(H, A, C, P);
  });
  await step('the host is killed without warning while all work, and starts again', async () => {
    const work = Promise.all([A, C].map((p, i) => p.js(`(async()=>{for(let k=0;k<40;k++){board.sync.edit([['+',{id:'crash-${i}-'+String(k).padStart(3,'0'),t:'note',x:k*30,y:${i * 220},w:200,h:200,c:'green',tx:'crash ${i} '+k,z:k+100}]]);await new Promise(r=>setTimeout(r,25))}})()`)));
    await sleep(450); await host.kill(); await work; await sleep(500); await host.start(); for (const p of [H, A, C, P]) await until(() => p.js("board.sync.state==='live'"), 'the line again', 40_000);
    await same(H, A, C, P); assert.equal(await H.js("board.objects.filter(o=>o.id.startsWith('crash-')).length"), 80, 'all 80, none twice');
  });
  await step('the host ends while the small picture for the list is on its way: it is sent again once the host is back', async () => {
    const M = "import('/p/js/together-board.js')", made = await H.js(`${M}.then(m=>{const f=window.fetch;window.fetch=async(u,o)=>{if(String(u).includes('/thumb/')){window.fetch=f;await new Promise(go=>{window.letGo=go});}return f(u,o)};m.thumbs.rest=200;m.thumbs.gap=500;return m.thumbs.made})`);
    await write(A, 350, 250, 'For the small picture'); await has(H, 'For the small picture'); await until(() => H.js('!!window.letGo'), 'the picture on its way', 80_000);
    await host.kill(); await until(() => H.js("board.sync.state!=='live'"), 'no line'); await H.js('window.letGo()'); await H.expected(...lostPicture); assert.equal(await H.js(`${M}.then(m=>m.thumbs.made)`), made, 'it did not arrive');
    await host.start(); for (const p of [H, A, C, P]) await until(() => p.js("board.sync.state==='live'"), 'the line again', 40_000); await until(() => H.js(`${M}.then(m=>m.thumbs.made>${made})`), 'the picture was sent again', 30_000);
    assert.ok((await host.api(`boards/${b.id}/thumb`, undefined, { raw: true })).ok, 'the host has it'); await H.js(`${M}.then(m=>{m.thumbs.rest=8000;m.thumbs.gap=60000})`); await same(H, A, C, P);
  });
  await step('who may only look sees all and changes nothing', async () => {
    const V = await guest('Vic', 'view'); await same(H, V); const n = await H.js('board.sync.view.size'); await V.key('n'); await V.click(500, 400); await V.type('Not allowed'); await V.js("board.sync.edit([['+',{id:'forged-note1',t:'note',x:0,y:0,w:200,h:200,c:'red',tx:'Forged',z:1}]])"); await sleep(900);
    assert.equal(await H.js('board.sync.view.size'), n); assert.ok(!(await A.js("board.objects.some(o=>/Forged|Not allowed/.test(o.tx||''))")));
  });
  await step('a removed guest is out, sees nothing any more and cannot come back with the old link; the others stay', async () => {
    const id = await H.js("[...board.sync.members.values()].find(m=>m.name==='Cem')?.id"); assert.ok(id, 'found'); await H.js(`board.sync.sendAway(${JSON.stringify(id)})`);
    await until(async () => (await C.js("!window.board||board.sync.state!=='live'").catch(() => false)), 'out'); await sleep(1500); assert.ok(!/Cem keeps this/.test(await C.js("(()=>{try{return JSON.stringify(board.objects)+document.body.innerText}catch{return document.body.innerText}})()")), 'nothing left to read');
    const x = await fetch(`${host.http}/b/${b.id}`); assert.equal(x.status, 200); await C.open(`${host.http}/b/${b.id}#${b.links.edit}`); await sleep(2500); assert.ok(!(await C.js("window.board?.sync?.state==='live'")), 'not in again');
    await write(A, 600, 200, 'Still here'); await has(P, 'Still here'); await same(H, A, P);
  });
  await step('the program is closed properly and opened again: the same board', async () => {
    const before = await print(H); await host.stop(); await host.start(); for (const p of [H, A, P]) await until(() => p.js("board.sync.state==='live'"), 'the line again', 40_000); await same(H, A, P); assert.equal((await print(H))[0], before[0]);
  });
} catch (e) { failed++; console.log(String(e.stack || e).slice(0, 900)); } finally {
  for (const [n, p] of Object.entries(pages)) bad.push(...p.errors.filter((e) => !cutOff('ERR_CONNECTION_REFUSED').test(e) && !(n === 'Hanna' && lostPicture.some((re) => re.test(e)))).map((e) => n + ': ' + e)); // the host is ended three times on purpose
  await Promise.all(browsers.map((w) => w.stop())); await host.stop();
}
console.log(`${done} steps right, ${failed} wrong, ${browsers.length} browsers, ${bad.length} errors in the console`); for (const e of [...new Set(bad)].slice(0, 20)) console.log('  ' + e.slice(0, 400)); process.exit(failed || bad.length ? 1 : 0);
