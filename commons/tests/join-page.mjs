import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { Browser } from './board-drive.mjs';
import { Host, KEY, folder, live, note, person, root, sleep, until } from './help.mjs';

const arg = (n) => process.argv.includes(n), shots = arg('--shots'), dir = path.join(root, 'data', 'shots'), only = arg('--only') ? new RegExp(process.argv[process.argv.indexOf('--only') + 1]) : null;
const evil = '<img src=x onerror=window.hit=1> Trip', here = await new Host().start(), there = await new Host().start(), b = await there.board(evil), mia = person(there, b, 'host', { name: 'Mia' }), chrome = await new Browser().start(); await live(mia);
const bad = [], linkOf = (x = b, how = 'edit') => `${there.http}/b/${x.id}#${x.links[how]}`; let done = 0, failed = 0;
const p = await chrome.page({ w: 1280, h: 860 });
async function step(name, f) {
  if (only && !only.test(name)) return; const t = Date.now(); try { await f(); done++; console.log(`ok    ${name} (${Date.now() - t} ms)`); } catch (e) { failed++; console.log(`WRONG ${name}\n      ${String(e.stack || e).split('\n').slice(0, 5).join('\n      ')}\n      on the page: ${(await p.text()).slice(0, 400).replace(/\n+/g, ' | ')}`); await p.shot(path.join(dir, `wrong-join-${done + failed}.png`)); }
  if (p.errors.length) { bad.push(...p.errors.map((e) => name + ': ' + e)); p.errors = []; }
}
const looks = [['dark', 1280, 860], ['light', 1280, 860], ['light', 390, 844], ['dark', 620, 480]];
// On a message or in a dialog: no button touches another thing one can press, and none is narrower than its words
async function fits(what, p) {
  const l = await p.js(`(()=>{const top=[...document.querySelectorAll('.veil:not(.leaving) .dialog,#screen .card')].at(-1);if(!top)return [];const n=[...top.querySelectorAll('.btn,input')].filter(x=>x.getClientRects().length),out=[];for(const a of n){const r=a.getBoundingClientRect();if(a.scrollWidth>a.clientWidth+1&&a.matches('.btn'))out.push('squeezed: '+a.textContent);for(const b of n){if(a===b)continue;const q=b.getBoundingClientRect();if(r.left<q.right+5&&q.left<r.right+5&&r.top<q.bottom+5&&q.top<r.bottom+5)out.push('touching: '+(a.textContent||a.type)+' / '+(b.textContent||b.type))}}return out})()`);
  assert.deepEqual(l, [], what);
}
async function shoot(name, q = p) {
  for (const [look, w, h] of shots ? looks : []) { await q.size(w, h, { mobile: w < 500 }); await q.js(`Look.set('${look}')`); await sleep(550); await q.shot(path.join(dir, `join-${name}-${look}-${w}.png`)); assert.ok(await q.js('document.documentElement.scrollWidth<=innerWidth'), `${name} ${look} ${w}: too wide`); await fits(`${name} ${look} ${w}`, q); }
  if (shots) { await q.size(1280, 860); await q.js("Look.set('dark')"); await sleep(300); }
}
const start = async () => { await p.open(here.http + '/'); await until(() => p.js('!document.querySelector(".tabs").hidden&&!!document.querySelector(".joinbtn").onclick'), 'the start page'); };
const at = (what) => until(async () => (await p.js('location.pathname')).startsWith(what), 'the address ' + what, 9000), rows = () => p.js('[...document.querySelectorAll("#joined .nm")].map(n=>n.textContent)');
const put = async (link) => { await until(() => p.js('document.activeElement?.matches(".joinform input,.linkrow input")'), 'the field for the link'); await p.js('document.activeElement.select()'); await p.type(link); await p.key('Enter'); }, join = async (link) => { await p.press('.joinbtn'); await put(link); };
const shut = () => until(() => p.js('!document.querySelector(".veil,.menu")'), 'no dialog'), esc = async () => { await p.key('Escape'); await shut(); }, tried = async (why, link) => { await put(link); await until(() => p.js(`document.querySelector('.joinform [role=alert]:not([hidden])')?.textContent.includes(${JSON.stringify(why)})`), why); };
const more = async (words) => { await p.press('#joined .iconbtn'); await p.press(words); }, screenSays = (t) => until(() => p.js(`document.querySelector('#screen h1')?.textContent===${JSON.stringify(t)}`).catch(() => false), 'the message ' + t, 12_000);
const KEPT = "This board is on the host's own PC. It keeps the name you type, what you do here and when.", words = (q) => q.js('document.querySelector("#screen h1+p").textContent');
let id = '';

await p.open(here.http + '/p/icon.svg'); await p.js(`localStorage.setItem('hostkey',${JSON.stringify(KEY)})`); await here.board('My own board');

await step('the start page has the button, and no list yet', async () => { await start(); await p.sees('My own board'); assert.equal(await p.js('document.querySelector(".joinbtn").textContent.trim()'), 'Join a board'); assert.equal(await p.js('document.querySelector("#joinedpart").hidden'), true); });
await step('wrong links: each with its own words, and nothing is added', async () => {
  await p.press('.joinbtn'); await shoot('dialog'); const T = 'y'.repeat(32); await tried('This is not a link to a board', 'hello'); await tried('This is not a link to a board', `file:///b/${b.id}#${T}`); await tried('does not work any more', `${there.http}/b/${b.id}#${T}`); await tried('from this kind of address', `http://169.254.169.254/b/${b.id}#${T}`);
  const free = http.createServer((q, a) => a.end('hello')); await new Promise((r) => free.listen(0, '127.0.0.1', r)); const port = free.address().port; await tried('it is not Commons', `http://127.0.0.1:${port}/b/${b.id}#${T}`); await new Promise((r) => { free.close(r); free.closeAllConnections(); }); await tried('Nobody answers there', `http://127.0.0.1:${port}/b/${b.id}#${T}`); await shoot('wrong'); await esc(); assert.deepEqual(await rows(), []);
  await p.expected(/^Failed to load resource: the server responded with a status of 400 \(Bad Request\) http:\/\/127\.0\.0\.1:\d+\/api\/host\/joined$/);
});
await step('a link to an own board opens that one', async () => { const own = (await here.api('state')).boards[0], { links } = await here.api(`boards/${own.id}/links`); await join(`${here.http}/b/${own.id}#${links.edit}`); await p.sees('This is your own board'); await p.press('Cancel'); await shut(); assert.deepEqual(await rows(), []); });
await step('joining: the name is asked, then the board is there', async () => {
  mia.edit([['+', note(0, 0, { id: 'their-note', tx: '<script>window.hit=1</script> Hello' })]]); await join(linkOf()); await at('/j/'); id = (await p.js('location.pathname')).slice(3); await screenSays('Join the board'); assert.equal(await words(p), KEPT); assert.equal(await p.js('document.querySelector("#screen .fine")'), null); await shoot('name'); await p.js('document.querySelector("#screen input").select()'); await p.type('Jo'); await p.press('Join'); await p.live();
  assert.equal(await p.js('document.querySelector("#title").textContent'), evil); assert.ok(await p.obj('their-note')); await until(() => [...mia.members.values()].some((m) => m.name === 'Jo' && m.role === 'edit'), 'Jo over there');
});
await step('work goes both ways and is saved over there', async () => { await p.js("board.sync.edit([['+',{id:'my-note-1',t:'note',x:300,y:0,w:200,h:200,c:'yellow',tx:'From here'}]])"); await until(() => mia.view.has('my-note-1'), 'the note over there'); await p.sees('Saved'); mia.edit([['=', 'their-note', { tx: 'Changed there' }]]); await until(async () => (await p.obj('their-note')).tx === 'Changed there', 'the change'); await shoot('board'); });
await step('no script ran, the page spoke to nobody but the own host, and the secret is not in it', async () => {
  assert.equal(await p.js('window.hit===undefined'), true); const l = await p.js('performance.getEntriesByType("resource").map(e=>e.name).filter(n=>!n.startsWith("blob:")&&!n.startsWith("data:"))'); assert.ok(l.length > 5 && l.every((n) => n.startsWith(here.http + '/')), l.find((n) => !n.startsWith(here.http + '/')));
  const store = await p.js('JSON.stringify(localStorage)+JSON.stringify(sessionStorage)+document.documentElement.outerHTML+location.href'); for (const s of Object.values(b.links)) assert.ok(!store.includes(s)); const file = JSON.parse(fs.readFileSync(path.join(here.data, 'joined.json'), 'utf8')).joined[0]; assert.ok(file.secret && !store.includes(file.secret));
  await assert.rejects(p.js(`fetch(${JSON.stringify(there.http + '/')})`)); await p.expected(/violates the following Content Security Policy directive/, ...(p.errors.some((e) => /Fetch API cannot load/.test(e)) ? [/Fetch API cannot load/] : []));
});
await step('back to the own start page: the board is in its own list', async () => { await p.press('#home'); await at('/'); await until(async () => (await rows()).length === 1, 'the list'); assert.deepEqual(await rows(), [evil]); assert.equal(await p.js('document.querySelectorAll("#joined img[src=x]").length'), 0); assert.ok(!(await p.js('[...document.querySelectorAll("#boards .nm")].map(n=>n.textContent)')).includes(evil)); await p.sees(`127.0.0.1:${there.port}`); await shoot('list'); });
await step('opened again from the list: nobody is asked anything', async () => { await p.press('#joined .nm'); await at('/j/' + id); await p.live(); assert.equal([...mia.members.values()].filter((m) => m.name === 'Jo').length, 1); });
await step('their link can be copied, for somebody else', async () => { await start(); await more('Copy the link'); await p.sees('Link copied'); assert.equal(await p.js('navigator.clipboard?navigator.clipboard.readText():""'), linkOf()); });
await step('the friend is away: said plainly, and the board opens by itself when they are back', async () => {
  await there.stop(); await p.press('#joined .nm'); await screenSays('This board does not answer'); await p.sees('Nobody answers there'); await shoot('away'); await there.start(); await p.press('Try now'); await p.live(); await live(mia); await until(() => p.js('!document.querySelector("#screen")'), 'the message gone');
});
await step('a password: asked, a wrong one said, the right one opens', async () => {
  await there.api(`boards/${b.id}/links`, { pass: 'open sesame' }); await live(mia); await screenSays('This board has a password'); const pass = async (t) => { await p.js('document.querySelector("#screen input").focus()'); await p.type(t); await p.key('Enter'); }; await pass('wrong'); await p.sees('That was not the right one'); await shoot('password'); await pass('open sesame'); await p.live();
  assert.ok(!(await p.js('JSON.stringify(localStorage)')).includes('sesame')); await there.api(`boards/${b.id}/links`, { pass: '' }); await live(mia); await start();
});
await step('the link was changed over there: a new one is put in on the spot', async () => { await p.press('#joined .nm'); await p.live(); await there.api(`boards/${b.id}/links`, { all: 1 }); await screenSays('This link no longer works'); await shoot('newlink'); b.links = (await there.api(`boards/${b.id}/links`)).links; await put(linkOf()); await p.live(); assert.equal(await p.js('location.pathname'), '/j/' + id); await start(); assert.equal((await rows()).length, 1); });
await step('the same board at another address: the owner says whether it has moved', async () => { await join(linkOf().replace('127.0.0.1', 'localhost')); await p.sees('You joined it at'); await shoot('moved'); await p.press('Use the new address'); await at('/j/' + id); await p.live(); await start(); assert.equal((await rows()).length, 1); await p.sees(`localhost:${there.port}`); });
await step('another version, and a host that sends nonsense: said, and the own boards go on', async () => {
  let how = 'other'; const srv = http.createServer((q, a) => { q.resume(); a.writeHead(200, { 'content-type': 'application/json' }); a.end('{"name":0,"pass":0}'); }), wss = new WebSocketServer({ server: srv }); wss.on('connection', (w) => w.on('message', () => (how === 'other' ? w.close(4005, 'version') : w.send('<script>')))); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  await join(`http://127.0.0.1:${srv.address().port}/b/abcdefgh#${'z'.repeat(32)}`); await at('/j/'); await screenSays('The two versions do not fit'); await shoot('version'); how = 'odd'; await p.press('Try again'); await screenSays('This board cannot be shown'); await p.press('Back to my boards'); await at('/'); await p.sees('My own board'); for (const c of wss.clients) c.terminate(); wss.close(); srv.close(); srv.closeAllConnections();
  await start(); const odd = (await here.api('state')).joined.find((j) => j.at !== `localhost:${there.port}`); await here.api(`joined/${odd.id}/remove`, {}); await start();
});
await step('taken off the list: asked first, and the board over there stays', async () => { await until(async () => (await rows()).length === 1, 'one joined board'); await more('Take off the list'); await p.sees('The board itself stays as it is'); await shoot('remove'); await p.press('Take it off'); await until(async () => !(await rows()).length, 'an empty list'); assert.equal(await p.js('document.querySelector("#joinedpart").hidden'), true); assert.deepEqual(await p.js(`Object.keys(localStorage).filter(k=>k.includes(${JSON.stringify(id)}))`), []); assert.ok(mia.view.has('my-note-1')); await p.open(`${here.http}/j/${id}`); await screenSays('This board is not in your list'); await p.expected(/^Failed to load resource: the server responded with a status of 400 \(Bad Request\) http:\/\/127\.0\.0\.1:\d+\/api\/host\/joined\/[\w-]+\/link$/); });

await step('a guest reads what the host keeps; the licence shows only with the file, Cloudflare only to who comes through the tunnel', async () => {
  const d = folder(), fake = path.join(d, 'fake.mjs'), licence = path.join(d, 'LICENSE.txt'), name = 'some-words-here.trycloudflare.com'; fs.writeFileSync(fake, `console.error('INF |  https://${name}  |'); setInterval(()=>{},1000);`); process.env.COMMONS_CLOUDFLARED = fake; // a stand-in: nothing goes online
  const host = await new Host({ licence }).start(), b = await host.board('For guests'), way = `/b/${b.id}#${b.links.view}`, asks = (q) => until(() => q.js('!!document.querySelector("#screen input")').catch(() => false), 'the question for a name'), fine = (q) => q.js('document.querySelector("#screen .fine")?.textContent??null');
  const guest = async (at, o = {}) => { const q = await chrome.page({ w: 1280, h: 860, ...o }); if (at !== host.http) await through(q); await q.open(at + way); await asks(q); return q; };
  // Plays the tunnel: what the browser asks of that address goes to the host on this PC, with the name of the address
  const through = async (q) => { const heard = q.heard.bind(q); q.heard = (m) => { if (m.method === 'Fetch.requestPaused') pass(q, m.params).catch((e) => q.errors.push(String(e))); else heard(m); }; await q.cdp('Fetch.enable', { patterns: [{ urlPattern: `https://${name}/*` }] }); };
  const pass = async (q, { requestId, request: r }) => { const a = await new Promise((ok, no) => { const u = new URL(r.url), c = http.request({ host: '127.0.0.1', port: host.port, path: u.pathname + u.search, method: r.method, headers: { host: name } }, (x) => { const l = []; x.on('data', (y) => l.push(y)); x.on('end', () => ok({ x, body: Buffer.concat(l) })); }); c.on('error', no); c.end(r.postData); }); await q.cdp('Fetch.fulfillRequest', { requestId, responseCode: a.x.statusCode, responseHeaders: Object.entries(a.x.headers).filter(([k]) => !['connection', 'keep-alive', 'transfer-encoding'].includes(k)).map(([k, v]) => ({ name: k, value: String(v) })), body: a.body.toString('base64') }); };
  const list = []; try {
    let q = await guest(host.http); list.push(q); assert.equal(await words(q), KEPT); assert.equal(await fine(q), null); await shoot('guest', q);
    fs.writeFileSync(licence, 'A made-up licence, only for this test.'); await host.api('reach', { internet: true }); await until(() => host.server.tunnel.state === 'on', 'the address');
    q = await guest(host.http); list.push(q); assert.equal(await words(q), KEPT, 'on this PC nothing runs through Cloudflare'); assert.equal(await fine(q), 'Free app, no warranty. Licence');
    await q.press('#screen .fine a'); const tab = await until(async () => (await chrome.cdp('Target.getTargets')).targetInfos.find((t) => t.url === host.http + '/licence'), 'the licence in a tab of its own'); await chrome.cdp('Target.closeTarget', { targetId: tab.targetId });
    q = await guest('https://' + name); list.push(q); assert.equal(await words(q), KEPT + ' The connection runs through Cloudflare.'); assert.equal(await fine(q), 'Free app, no warranty. Licence'); await shoot('guest-tunnel', q);
    fs.rmSync(licence); q = await guest('https://' + name, { w: 390, h: 844, mobile: true }); list.push(q); assert.equal(await words(q), KEPT + ' The connection runs through Cloudflare.'); assert.equal(await fine(q), null);
    fs.writeFileSync(licence, 'x'); await host.api('reach', { internet: false }); q = await guest(host.http, { w: 390, h: 844, mobile: true }); list.push(q); assert.equal(await words(q), KEPT); const box = await q.js(`(()=>{const a=document.querySelector('#screen .fine a'),r=a.getBoundingClientRect(),c=document.querySelector('#screen .card').getBoundingClientRect(),j=document.querySelector('#screen .primary').getBoundingClientRect(),m=document.elementFromPoint(r.left+r.width/2,r.top+2);return {h:r.height,w:r.width,inside:r.bottom<=c.bottom+1&&r.right<=c.right,apart:r.top>=j.bottom,top:m===a,colours:document.querySelector('#screen .swatches').getBoundingClientRect().right<=document.querySelector('#screen input').getBoundingClientRect().right,wide:document.documentElement.scrollWidth<=innerWidth}})()`); assert.ok(box.h >= 38 && box.w >= 38 && box.inside && box.apart && box.top && box.colours && box.wide, JSON.stringify(box));
    await q.press('Join'); await q.live(); assert.equal(await q.js('document.querySelector("#screen")'), null);
  } finally { for (const q of list) { bad.push(...q.errors); await chrome.shut(q); } await host.stop(); delete process.env.COMMONS_CLOUDFLARED; }
});

mia.stop(); await chrome.stop(); await here.stop(); await there.stop();
for (const e of bad) console.log('ERROR ON THE PAGE  ' + e.slice(0, 400)); console.log(`\n${done} of ${done + failed} steps right, ${bad.length} errors on the page`); process.exit(failed || bad.length || !done ? 1 : 0);
