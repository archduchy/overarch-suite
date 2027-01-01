/* What a page says when something is missing or refused, colours on filled frames, and rows on a phone, in a real browser.
   Run: node tests/home-lock.mjs --wait 14 node tests/seen-page.mjs [--only words] */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Browser } from './board-drive.mjs';
import { Host, KEY, folder, sleep, until } from './help.mjs';

const at = process.argv.indexOf('--only'), only = at > 0 ? new RegExp(process.argv[at + 1]) : null, PHONE = { w: 390, h: 844, mobile: true, dpr: 2 };
const host = await new Host().start(), chrome = await new Browser().start(); let failed = 0, done = 0; const bad = [];
async function step(name, f) {
  if (only && !only.test(name)) return; try { await f(); done++; console.log('ok    ' + name); } catch (e) { failed++; console.log(`WRONG ${name}\n      ${String(e.stack || e).split('\n').slice(0, 9).join('\n      ')}`); }
  for (const q of [...chrome.pages.values()]) { bad.push(...q.errors.map((e) => name + ': ' + e)); await chrome.shut(q); }
}
const page = async (way, o = {}) => { const q = await chrome.page({ origin: host.http, ...o }); await q.open(host.http + '/p/icon.svg'); await q.js(`localStorage.setItem('hostkey',${JSON.stringify(KEY)});localStorage.setItem('name','"Hanna"');localStorage.setItem('set',JSON.stringify({picker:false}))`); await q.open(host.http + way); return q; };
const board = async (b, o) => { const q = await page('/b/' + b.id, o); await q.live(); await sleep(200); return q; }, home = async (o) => { const q = await page('/', o); await until(() => q.js('!!document.querySelector("#boards .row")'), 'the boards'); return q; };
const put = async (q, l) => { await q.js(`board.sync.edit(${JSON.stringify(l.map((o, i) => ['+', { z: i + 1, ...o }]))})`); await until(() => q.js('!board.sync.unsaved'), 'saved'); }, note = (id, x, y, tx) => ({ id, t: 'note', x, y, w: 200, h: 200, c: 'yellow', tx });
const aside = (q, what) => q.js(`(()=>{const n=document.querySelector(${JSON.stringify(what)}),r=n.getBoundingClientRect();return{wider:n.scrollWidth-n.clientWidth,out:[...n.querySelectorAll('button')].filter(b=>{const c=b.getBoundingClientRect();return c.width&&(c.left<r.left-1||c.right>r.right+1||c.right>innerWidth+1)}).length,n:n.querySelectorAll('button').length}})()`);

try {
  const PIC = crypto.createHash('sha256').update('x').digest('hex');
  await step('opening a file with a damaged picture says so', async () => {
    await host.board('First'); const q = await home(), f = path.join(folder(), 'Old plan.json'), img = (id, src) => ({ id, t: 'img', x: 0, y: 0, w: 10, h: 10, src });
    for (const [name, srcs, says] of [['One', [PIC, PIC], 'One picture is missing'], ['Two', [PIC, 'c'.repeat(64)], '2 pictures are missing']]) { fs.writeFileSync(f, JSON.stringify({ board: 1, name, objs: srcs.map((s, i) => img('picture-' + i, s)), pics: { [PIC]: 'AAAA' } })); const { root: r } = await q.cdp('DOM.getDocument'), { nodeId } = await q.cdp('DOM.querySelector', { nodeId: r.nodeId, selector: '#file' }); await q.cdp('DOM.setFileInputFiles', { nodeId, files: [f] }); await q.sees(says); }
  });
  await step('the search says which boards it could not read, with and without a hit', async () => {
    for (const n of ['Torn board', 'Sound board']) { const b = await host.board(n), q = await board(b); await put(q, [note('note-in-it-1', 0, 0, 'A quince')]); await chrome.shut(q); await until(async () => !host.room(b.id) || (await host.room(b.id)).peers.size === 0, 'left'); if (n === 'Torn board') { const R = await host.room(b.id); await R.copy(); host.server.boards.rooms.delete(b.id); fs.rmSync(path.join(host.data, 'boards', b.id, 'board.json')); fs.mkdirSync(path.join(host.data, 'boards', b.id, 'board.json', 'x'), { recursive: true }); } }
    const q = await home(); await q.js('document.querySelector("#find").focus()'); await q.type('quince'); await q.sees('Not everything on this board could be searched'); assert.match(await q.text(), /damaged or can’t be read: Torn board\./); await q.js('document.querySelector("#find").select()'); await q.type('zucchini'); await until(async () => /No board has this/.test(await q.text()) && /could be searched.*Torn board/.test(await q.text()), 'without a hit too');
  });
  await step('phone: folders and groups of templates stand in rows, nothing to push aside', async () => {
    for (const n of ['Garden and balcony', 'Work', 'School projects', 'Travel plans', 'Recipes']) await host.api('folders', { name: n }); await host.board('In no folder'); const q = await home(PHONE); await until(() => q.js('document.querySelectorAll("#folders .fchip").length>=5'), 'the folders'); const a = await aside(q, '#folders'); assert.ok(a.n > 5); assert.deepEqual([a.wider, a.out], [0, 0]);
    await q.press('#new'); await q.press('#begin'); await q.press('Browse templates…'); await until(() => q.js('!!document.querySelector(".pcats button")'), 'the groups'); await sleep(400); const b = await aside(q, '.pcats'); assert.ok(b.n > 3); assert.deepEqual([b.wider, b.out], [0, 0]);
  });
  await step('phone: undo can be pressed while a vote is set up, runs and has its result', async () => {
    for (const [w, h] of [[390, 844], [390, 664], [360, 640]]) {
      const q = await board(await host.board('Votes ' + h), { ...PHONE, w, h }), tools = async (x, ms) => { await q.js(`document.querySelector('#tools').scrollLeft=${x}`); await sleep(ms); }; await put(q, [note('note-to-vote', 0, 0, 'Pears')]);
      const free = async (when) => { await tools(0, 600); assert.equal(await q.js(`(()=>{const n=document.querySelector('#undo'),r=n.getBoundingClientRect();let c='';for(const a of [.1,.5,.9])for(const b of [.1,.5,.9]){const h=document.elementFromPoint(r.left+r.width*a,r.top+r.height*b);c+=h===n||n.contains(h)?1:0}return c})()`), '111111111', `${when}, ${w} x ${h}`); };
      await tools(9999, 200); await q.press('#tools [aria-label^="More"]'); await q.press('Voting'); await sleep(500); await free('set up'); await q.press('Start voting'); await q.sees('votes left'); await free('runs'); await q.press('End'); await q.sees('Result of the vote'); await sleep(600); await free('result');
    }
  });
  await step('a refused picture for the list is not sent again and again', async () => {
    const q = await board(await host.board('Refused')); await q.js(`import('/p/js/together-board.js').then(m=>{m.thumbs.rest=50;m.thumbs.gap=300;const f=window.fetch;window.sent=[];window.fetch=(u,o)=>{if(!/\\/thumb$/.test(u))return f(u,o);sent.push(Math.round(performance.now()));return Promise.resolve(new Response('{"why":"big"}',{status:400}))}})`);
    await put(q, [note('note-first1', 0, 0, 'a')]); await until(() => q.js('sent.length>=1'), 'sent once'); for (let i = 0; i < 40; i++) { await q.js(`board.sync.edit([['=','note-first1',{tx:'a${i}'}]])`); await sleep(100); } const l = await q.js('sent'); q.errors = q.errors.filter((e) => !/^Error: big/.test(e)); assert.ok(l.length >= 2 && l.length <= 4, 'not every 300 ms: ' + l.join(' ')); for (let i = 2; i < l.length; i++) assert.ok(l[i] - l[i - 1] > 1.5 * (l[i - 1] - l[i - 2]), 'longer each time: ' + l.join(' '));
  });
  await step('automatic colours can be read on a filled frame, in the theme that would hide them', async () => {
    const q = await board(await host.board('Colours')); await q.js("Look.set('dark')"); await put(q, [{ id: 'white-frame', t: 'frame', x: 0, y: 0, w: 600, h: 400, tx: 'White', fl: 'white' }, { id: 'words-on-it', t: 'text', x: 40, y: 120, w: 500, h: 120, fs: 80, tx: 'HHHHHH', f: 'white-frame' }]);
    const dark = await q.js(`import('/p/js/together-board.js').then(m=>{const c=m.drawThumb('white-frame',600),k=c.getContext('2d'),d=k.getImageData(40,Math.round(c.height*.34),c.width-80,Math.round(c.height*.2)).data;let light=0,ink=0;for(let i=0;i<d.length;i+=4){const v=d[i]+d[i+1]+d[i+2];if(v<150)ink++;else if(v>600)light++}return{light,ink}})`); assert.ok(dark.light > 20_000 && dark.ink > 2000, JSON.stringify(dark));
  });
} catch (e) { failed++; console.log(String(e.stack || e).slice(0, 900)); } finally { await chrome.stop(); await host.stop(); }
console.log(`${done} steps right, ${failed} wrong, ${bad.length} errors in the console`); for (const e of [...new Set(bad)].slice(0, 20)) console.log('  ' + e.slice(0, 400)); process.exit(failed || bad.length ? 1 : 0);
