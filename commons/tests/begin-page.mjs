/* What somebody sees who comes to a board (everything on it, or the host's first view), and the tool bar in a low window, in a real browser.
   Run: node tests/home-lock.mjs --wait 14 node tests/begin-page.mjs [--only words] */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Browser } from './board-drive.mjs';
import { Host, KEY, folder, live, note, person, sleep, until } from './help.mjs';

const at = process.argv.indexOf('--only'), only = at > 0 ? new RegExp(process.argv[at + 1]) : null;
const fake = path.join(folder(), 'fake.mjs'); fs.writeFileSync(fake, "setTimeout(()=>console.error('INF |  https://some-words-here.trycloudflare.com  |'),600); setInterval(()=>{},1000);"); process.env.COMMONS_CLOUDFLARED = fake; // a stand-in: nothing goes online
const host = await new Host().start(), here = await new Host().start(), chrome = await new Browser().start(); let failed = 0, done = 0; const bad = [];
async function step(name, f) {
  if (only && !only.test(name)) return; try { await f(); done++; console.log('ok    ' + name); } catch (e) { failed++; console.log(`WRONG ${name}\n      ${String(e.stack || e).split('\n').slice(0, 9).join('\n      ')}`); }
  for (const q of [...chrome.pages.values()]) { bad.push(...q.errors.map((e) => name + ': ' + e)); await chrome.shut(q); }
}
const own = async (q, at) => { await q.open(at.http + '/p/icon.svg'); await q.js(`localStorage.setItem('hostkey',${JSON.stringify(KEY)});localStorage.setItem('name','"Hanna"');localStorage.setItem('set',JSON.stringify({picker:false}))`); };
const named = async (q, name) => { await until(() => q.js('!!document.querySelector("#screen input")'), 'the question for a name'); await q.js('document.querySelector("#screen input").select()'); await q.type(name); await q.press('Join'); await q.live(); await sleep(300); };
const PLACES = [[5000, 4000], [7400, 4000], [5000, 5600], [7400, 5600]], IDS = PLACES.map((_, i) => 'far-note-' + i);
// A board whose things lie far from its zero point
const far = async (name, more = []) => { const b = await host.board(name), mia = person(host, b, 'host', { name: 'Mia' }); await live(mia); mia.edit([...PLACES.map(([x, y], i) => ['+', note(x, y, { id: IDS[i], tx: 'Far ' + i })]), ...more]); await until(() => !mia.unsaved, 'saved'); mia.stop(); return b; };
const shown = (q) => q.js(`(()=>{const s=document.querySelector('#stage').getBoundingClientRect(),c=board.cam;return ${JSON.stringify(IDS)}.filter(id=>{const o=board.sync.view.get(id),l=(o.x-c.x)*c.z,t=(o.y-c.y)*c.z;return l>=0&&t>=0&&l+o.w*c.z<=s.width&&t+o.h*c.z<=s.height})})()`);
const link = (b, how = 'edit') => `${host.http}/b/${b.id}#${b.links[how]}`;

try {
  await step('a guest who comes for the first time sees everything, and again after a reload', async () => {
    const b = await far('Far away'); for (const [how, w, h] of [['edit', 1440, 900], ['view', 900, 560], ['edit', 390, 844]]) {
      const q = await chrome.page({ w, h, mobile: w < 500 }); await q.open(link(b, how)); await named(q, 'Gus'); assert.deepEqual(await shown(q), IDS, `${how}, ${w} x ${h}`);
      await q.open(host.http + '/p/icon.svg'); await q.open(link(b, how)); await q.live(); await sleep(300); assert.deepEqual(await shown(q), IDS, `${how}, ${w} x ${h}, again`);
    }
  });
  await step('the host who opens a board for the first time sees everything', async () => { const b = await far('Of the host'), q = await chrome.page(); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); await sleep(300); assert.deepEqual(await shown(q), IDS); });
  await step('a joined board shows everything, and again after a reload', async () => {
    const b = await far('Of a friend'), q = await chrome.page(); await own(q, here); const { id } = await here.api('joined', { link: link(b) }); await q.open(`${here.http}/j/${id}`); await q.live(); await sleep(300); assert.deepEqual(await shown(q), IDS);
    await q.open(here.http + '/p/icon.svg'); await q.open(`${here.http}/j/${id}`); await q.live(); await sleep(300); assert.deepEqual(await shown(q), IDS, 'again');
  });
  await step('the first view of the host still wins, and so does the own place of the last visit', async () => {
    const b = await far('With a first view', [['+', { id: 'board-settings', t: 'set', bg: '', gr: 0, sv: [7300, 5500, 7700, 5900] }]]), q = await chrome.page(); await q.open(link(b)); await named(q, 'Gus'); assert.deepEqual(await shown(q), ['far-note-3']);
    await q.view(4900, 3900, 1); await sleep(900); await q.open(host.http + '/p/icon.svg'); await q.open(link(b)); await q.live(); await sleep(300); assert.deepEqual(await shown(q), ['far-note-0']);
  });
  await step('an empty board begins with its zero point in the middle', async () => { const b = await host.board('Empty'), q = await chrome.page(); await q.open(link(b)); await named(q, 'Gus'); const [x, y] = await q.place(0, 0), s = await q.js('(()=>{const r=document.querySelector("#stage").getBoundingClientRect();return[r.left+r.width/2,r.top+r.height/2]})()'); assert.ok(Math.abs(x - s[0]) < 2 && Math.abs(y - s[1]) < 2, `${x},${y} ${s}`); });
  await step('a low window: "...", Undo and Redo are always there, and an arrow leads to the tools below', async () => {
    const b = await host.board('Low'), q = await chrome.page(); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live();
    const hit = (what) => q.js(`(()=>{const n=document.querySelector(${JSON.stringify(what)}),r=n.getBoundingClientRect(),s=document.querySelector('#stage').getBoundingClientRect();let c=0;for(const a of [.1,.5,.9])for(const b of [.1,.5,.9]){const h=document.elementFromPoint(r.left+r.width*a,r.top+r.height*b);c+=h===n||n.contains(h)?1:0}return r.height>20&&r.bottom<=s.bottom?c:0})()`);
    const arrow = () => q.js('(()=>{const n=document.querySelector("#tools .tmore"),r=n.getBoundingClientRect();return r.height>0&&getComputedStyle(n).display!=="none"})()');
    for (const [w, h] of [[900, 560], [900, 480], [1280, 620], [700, 400]]) {
      await q.size(w, h); await sleep(400); for (const n of ['#tools [aria-label^="More:"]', '#undo', '#redo']) assert.equal(await hit(n), 9, `${n}, ${w} x ${h}`);
      const left = () => q.js('(()=>{const n=[...document.querySelectorAll("#tools [aria-label]")].find(b=>b.getAttribute("aria-label").startsWith("Templates")),r=n.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return h===n||n.contains(h)})()');
      if (await arrow()) { assert.equal(await left(), false, 'the arrow is there, so something is below'); for (let i = 0; i < 12 && await arrow(); i++) { await q.press('#tools .tmore'); await sleep(450); } } assert.equal(await left(), true, `the last tool can be reached, ${w} x ${h}`); assert.equal(await arrow(), false, 'nothing more below');
      for (const n of ['#undo', '#redo']) assert.equal(await hit(n), 9, `${n} at the end, ${w} x ${h}`); await q.js('for(const n of document.querySelectorAll("#tools,#tools *"))n.scrollTop=0');
    }
    await q.size(900, 560); await q.press('#tools [aria-label^="More:"]'); await q.sees('Voting'); await q.key('Escape'); await q.size(1440, 1000); await sleep(400); assert.equal(await arrow(), false, 'a high window needs no arrow');
  });
  await step('Share says first that the links only open here, leads to the ways in and back again', async () => {
    const b = await host.board('Give away'), q = await chrome.page(); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); const WORDS = 'These links only open on this PC.';
    const look = () => q.js(`(()=>{const s=document.querySelector('.share'),n=s.querySelector('.notice'),c=[...s.querySelectorAll('[data-k^=c]')].filter(x=>x.textContent==='Copy link');return{text:n?.firstChild.textContent||'',first:!!n&&n===s.firstElementChild,blue:c.map(x=>x.classList.contains('primary')),links:c.length}})()`);
    await q.press('Share'); await q.sees(WORDS); assert.deepEqual(await look(), { text: WORDS, first: true, blue: [false, false, false], links: 3 });
    await q.press('Let others in…'); await q.sees('Nobody gets into a board without its link'); assert.equal(await q.js('location.pathname+location.hash'), '/'); await q.sees('Back to “Give away”'); const blue = () => q.js('document.querySelector("#waysback .btn").classList.contains("primary")'); assert.equal(await blue(), false);
    await sleep(700); await q.press('#way-internet'); await q.sees('Open it to the internet?'); await q.sees('they can be passed on'); await q.press('.dialog .primary'); await until(blue, 'the way back turns blue', 15_000);
    await q.press('#waysback .btn'); await until(() => q.js('location.pathname.startsWith("/b/")'), 'the board'); await q.live(); await q.press('Share'); await q.sees('With this link'); const now = await look(); assert.deepEqual([now.text, now.blue], ['', [true, false, false]]); assert.ok(!(await q.text()).includes(WORDS));
    await host.api('reach', { internet: false }); await q.open(host.http + '/'); await until(() => q.js('!!document.querySelector("#boards .row")'), 'the start page shows the boards, not Sharing again'); assert.equal(await q.js('document.querySelector("#v-boards").hidden'), false);
  });
  await step('a new board asks once what it begins with', async () => {
    const q = await chrome.page(), big = () => q.js('!!document.querySelector(".pickbox")'); await own(q, host); await q.js('localStorage.removeItem("set")'); await q.open(host.http + '/'); await q.press('#new'); await q.sees('Empty board'); await q.sees('From a template…');
    await q.press('#begin [data-v=pick]'); await until(big, 'the templates'); await q.key('Escape'); await until(async () => !(await big()), 'the templates are shut'); assert.equal(await q.js('document.querySelector("#begin .on").textContent'), 'Empty board', 'nothing was taken');
    await q.js('document.querySelector(".dialog .field input").focus()'); await q.type('Asked once'); await q.press('Create'); await until(() => q.js('location.pathname.startsWith("/b/")'), 'the board'); await q.live(); await q.sees('An empty board'); await sleep(600); assert.equal(await big(), false, 'not asked a second time'); assert.ok(await q.js('[...document.querySelectorAll(".start .btn")].some(b=>b.textContent==="All templates")'), 'the offer on the empty board stays');
  });
  await step('several notes in a row: the tip for Tab until it is used, and Shift keeps the tool', async () => {
    const b = await host.board('Notes'), q = await chrome.page(); await q.open(link(b)); await named(q, 'Gus'); await q.view(0, 0, 1); const TIP = 'Tab: next note beside it', tip = () => q.js('(()=>{const n=document.querySelector(".tipcard");return n.hidden?"":n.innerText.trim()})()');
    assert.equal(await tip(), ''); await q.key('n'); await q.click(...(await q.place(300, 300))); await until(async () => (await tip()) === TIP, 'the tip while a note is written'); await q.key('Escape'); await until(async () => (await tip()) === '', 'gone afterwards'); assert.equal(await q.js('board.B.tool'), 'select');
    await q.key('Escape'); /* a letter would be written into the selected note */ await q.key('n'); await q.click(...(await q.place(300, 600))); await until(async () => (await tip()) === TIP, 'it comes again'); await q.key('Tab'); await until(async () => (await q.all()).filter((o) => o.t === 'note').length === 3, 'the next note'); assert.equal(await tip(), '', 'whoever used it needs it no more'); await q.key('Escape'); await q.key('Escape');
    await q.key('n'); const at = async (x, y, shift) => { const [X, Y] = await q.place(x, y); q.mods = shift ? 8 : 0; await q.click(X, Y); q.mods = 0; await sleep(150); }; await at(800, 200, true); assert.equal(await q.js('board.B.tool+!!board.B.stay'), 'notetrue'); await at(800, 500); await at(800, 760); assert.equal((await q.all()).filter((o) => o.t === 'note').length, 6); await q.key('Escape'); await q.key('Escape'); assert.equal(await q.js('board.B.tool'), 'select');
  });
  const rowsOf = (q) => q.js('[...document.querySelectorAll(".menu:not(.leaving) .item:not([hidden])")].map(n=>n.querySelector("span").textContent)');
  await step('"..." holds what has no button at the top, a narrow window gets the rest too', async () => {
    const b = await host.board('More'), q = await chrome.page({ w: 1600, h: 1000 }); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); const open = async () => { await q.press('#tools [aria-label^="More"]'); await q.sees('Save as a file'); const l = await rowsOf(q); await q.key('Escape'); await sleep(300); return l; };
    assert.deepEqual(await open(), ['Save as picture or PDF…', 'Save as a file', 'Timer', 'Voting', 'Private notes', 'Frames', 'Activity', 'Bin of this board', 'Older versions', 'Find an action', 'All keys', 'Help', 'Settings of this board', 'Who may do what']);
    await q.size(390, 844, { mobile: true }); await sleep(500); await q.js("document.querySelector('#tools').scrollLeft=9999"); const small = await open(), onTop = await q.js('[...document.querySelectorAll("#right [data-act]")].filter(n=>n.offsetWidth).map(n=>n.dataset.act)'); for (const [id, t] of [['search', 'Search'], ['talklist', 'Comments'], ['settings', 'My settings']]) assert.equal(small.includes(t), !onTop.includes(id), `${t} is at the top or in the list, never in both and never in none: ${onTop} / ${small}`); assert.ok(small.length > 14);
  });
  await step('an action is found by other words, and the list is only as high as what is found', async () => {
    const b = await host.board('Find'), q = await chrome.page({ w: 1600, h: 1000 }); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); await q.js('document.querySelector("#stage").focus()');
    for (const [word, name] of [['poll', 'Voting'], ['clock', 'Timer'], ['countdown', 'Timer'], ['secret', 'Private notes'], ['history', 'Older versions'], ['png', 'Save as picture or PDF…'], ['deleted', 'Bin of this board']]) { await q.key('Ctrl+k'); await q.type(word); await sleep(120); assert.deepEqual(await rowsOf(q), [name], word); const [h, r] = await q.js('(()=>{const m=document.querySelector(".menu:not(.leaving)");return[m.offsetHeight,m.querySelector(".item:not([hidden])").offsetHeight]})()'); assert.ok(h < r * 4, `${h} high for one row of ${r}`); await q.key('Escape'); await sleep(300); }
    await q.key('Ctrl+k'); await q.type('link'); await sleep(120); assert.equal(await q.js('[...document.querySelectorAll(".menu:not(.leaving) small")].filter(n=>n.textContent==="Ctrl+K").length'), 0, 'with nothing selected Ctrl+K is the finder, not "Link"'); await q.key('Escape');
  });
  await step('the small map shows only while something is out of sight, and never in a low window', async () => {
    const q = await chrome.page({ w: 1440, h: 900 }), b = await far('Map'), map = () => q.js('!document.querySelector("#map").hidden'); await q.open(link(b)); await named(q, 'Gus'); await sleep(900); assert.equal(await map(), false, 'all of it is on the screen');
    await q.view(4900, 3900, 1); await until(map, 'the rest is out of sight'); await q.size(1440, 680); await until(async () => !(await map()), 'a low window'); await q.size(1440, 900); await until(map, 'high again'); await q.js('document.querySelector("#stage").focus()'); await q.key('m'); await until(async () => !(await map()), 'switched off'); await q.key('m'); await until(map, 'switched on'); await q.key('Alt+1'); await until(async () => !(await map()), 'everything is seen');
  });
  await step('the window "The tool bar": the list scrolls, its buttons stand', async () => {
    const b = await host.board('Bar'), q = await chrome.page({ w: 1400, h: 860 }); await q.open(link(b)); await named(q, 'Gus'); for (const [w, h] of [[1400, 860], [900, 560]]) { await q.size(w, h); await q.js("import('/p/js/core.js').then(m=>m.say('toolset'))"); await q.sees('Standard order'); await sleep(400);
      assert.deepEqual(await q.js('(()=>{const d=document.querySelector(".dialog"),D=d.getBoundingClientRect(),l=d.querySelector(".toolset"),seen=()=>[...d.querySelectorAll(".btns .btn,.chead .btn")].map(b=>{const r=b.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.bottom<=D.bottom&&(h===b||b.contains(h))});const a=seen();l.scrollTop=9999;return[a,seen(),l.scrollHeight>l.clientHeight,l.querySelector(".toolrow:last-child").getBoundingClientRect().bottom<=l.getBoundingClientRect().bottom+1]})()'), [[true, true], [true, true], true, true], `${w} x ${h}`); assert.equal(await q.js('[...document.querySelectorAll(".dialog button")].filter(n=>/^(Done|Close)$/.test(n.textContent)).length'), 1, 'one way out'); await q.press('Close'); await sleep(400); }
  });
  await step('the page with all boards in a low window: six cards, two lines for a name, the menu beside its button, "..." of a folder', async () => {
    const h2 = await new Host().start(), q = await chrome.page({ w: 900, h: 560 }); try {
      for (let i = 0; i < 9; i++) await h2.board(i === 8 ? 'A name that is so long that it needs two lines and then some more of them to be read' : 'Board ' + i); await h2.api('folders', { name: 'Plans' }); await own(q, h2); await q.open(h2.http + '/'); await until(() => q.js('document.querySelectorAll("#boards.asgrid .row").length===9'), 'the cards'); await sleep(500);
      assert.ok(await q.js('[...document.querySelectorAll("#boards .row")].filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight}).length') >= 6, 'six cards: ' + await q.js('JSON.stringify([...document.querySelectorAll("#boards .row")].map(r=>{const b=r.getBoundingClientRect();return[Math.round(b.left),Math.round(b.top),Math.round(b.bottom)]}))'));
      const lines = await q.js('(()=>{const n=[...document.querySelectorAll("#boards .nm")].find(n=>n.textContent.startsWith("A name"));return n.clientHeight/parseFloat(getComputedStyle(n).lineHeight)})()'); assert.ok(lines > 1.8 && lines < 2.2, lines + ' lines');
      for (const n of [1, 5]) { const at = `#boards .row:nth-child(${n}) .iconbtn`; await q.press(at); await sleep(300); assert.equal(await q.js(`(()=>{const a=document.querySelector(${JSON.stringify(at)}).getBoundingClientRect(),m=document.querySelector('.menu:not(.leaving)'),b=m.getBoundingClientRect();return[a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,b.top>=0&&b.bottom<=innerHeight&&b.left>=0&&b.right<=innerWidth,m.scrollHeight<=m.clientHeight+1].join()})()`), 'true,true,true', 'card ' + n); await q.key('Escape'); await sleep(300); }
      const dots = '#folders [aria-label="More for the folder Plans"]', clear = () => q.js(`getComputedStyle(document.querySelector(${JSON.stringify(dots)})).opacity`); assert.equal(await clear(), '0'); await q.js(`document.querySelector(${JSON.stringify(dots)}).focus()`); assert.equal(await clear(), '1'); await q.js('document.activeElement.blur()'); const [x, y] = await q.js(`(()=>{const r=document.querySelector(${JSON.stringify(dots)}).parentNode.getBoundingClientRect();return[r.left+20,r.top+r.height/2]})()`); await q.click(x, y, { button: 'right' }); await q.sees('Rename'); await q.key('Escape');
    } finally { await h2.stop(); }
  });
  await step('somebody who comes or goes pushes no button away under the mouse', async () => {
    const b = await host.board('Coming and going'), q = await chrome.page({ w: 1440, h: 900 }); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); await sleep(400);
    const gear = () => q.js(`(()=>{const r=document.querySelector('#right [data-act=settings]').getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]})()`), row = () => q.js(`document.querySelectorAll('#right .faces .facebtn').length`), here = (n) => until(async () => (await q.js('board.sync.peers.size')) === n, n + ' on the board');
    const alone = await q.js('board.sync.peers.size'); await q.mouse('mouseMoved', 700, 500); const first = await gear(); assert.equal(await row(), 1); await q.mouse('mouseMoved', ...first);
    const mia = person(host, b, 'edit', { name: 'Mia' }); await live(mia); await here(alone + 1); await sleep(300); assert.deepEqual(await gear(), first, 'somebody came'); assert.equal(await row(), 1);
    await q.mouse('mouseMoved', 700, 500); await until(async () => (await row()) === 2, 'the new face, once the mouse is away'); const two = await gear(); assert.ok(two[0] < first[0], 'the row is longer now'); await q.mouse('mouseMoved', ...two);
    mia.stop(); await here(alone); await sleep(300); assert.deepEqual(await gear(), two, 'somebody left'); await q.press('#right .faces .facebtn:first-child'); await q.sees('Mia has left'); assert.deepEqual(await gear(), two); await q.click(...two); await q.sees('Show others\u2019 cursors'); await q.key('Escape'); await sleep(350);
    await q.mouse('mouseMoved', 700, 500); await until(async () => (await row()) === 1, 'her face is gone'); assert.deepEqual(await gear(), first);
  });
  await step('an open search learns what others change', async () => {
    const b = await host.board('Searched'), q = await chrome.page({ w: 1440, h: 900 }), mia = person(host, b, 'edit', { name: 'Mia' }); await live(mia); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); await sleep(400);
    await q.press('#right [data-act=search]'); await q.sees('Searches everything with words'); const chips = () => q.js("[...document.querySelectorAll('.bytag [aria-pressed]')].map(n=>n.textContent).join()"), rows = () => q.js("[...document.querySelectorAll('#side .lrow .cut')].map(n=>n.textContent).join()"); assert.equal(await chips(), '');
    mia.edit([['+', { id: 'tag-urgent', t: 'tag', tx: 'Urgent', c: 'red' }], ['+', note(0, 0, { id: 'note-rent', tx: 'Pay rent', tg: ['tag-urgent'] })]]); await until(async () => (await chips()) === 'Urgent', 'the new tag');
    await q.js("document.querySelector('#side input').focus()"); await q.type('rent'); await q.sees('1 match'); mia.edit([['+', note(300, 0, { id: 'note-more', tx: 'More rent' })], ['+', note(600, 0, { id: 'note-else', tx: 'Call home' })]]); await q.sees('2 matches'); assert.deepEqual((await rows()).split(',').sort(), ['More rent', 'Pay rent']); assert.equal(await q.js("document.querySelector('#side .lrow.on .cut').textContent"), 'Pay rent', 'the chosen one stays chosen'); assert.equal(await q.js("document.activeElement.value"), 'rent', 'writing goes on');
    mia.edit([['-', 'note-rent']]); await q.sees('1 match'); assert.equal(await rows(), 'More rent'); mia.edit([['=', 'note-more', { tx: 'More food' }]]); await q.sees('Nothing found'); mia.stop();
  });
  await step('both Share windows say the same', async () => {
    const b = await host.board('Two ways'), q = await chrome.page({ w: 1440, h: 1000 }); await own(q, host); await q.open(`${host.http}/b/${b.id}`); await q.live(); await q.press('Share'); await q.sees('With this link'); const here1 = await q.js('[...document.querySelectorAll(".share .says")].map(n=>n.innerText.trim())'), title = () => q.js('document.querySelector(".dialog h3").textContent'); assert.equal(await title(), 'Share “Two ways”'); await q.sees('None. Set one, and everybody is asked for it'); await q.js(`board.sync.edit([['+',${JSON.stringify(note(0, 0, { tx: 'Kept' }))}]])`); await q.press('save it as a picture or PDF'); await until(() => q.js('!document.querySelector(".share")'), 'Share makes room'); await q.sees('Save as picture or PDF');
    await q.open(host.http + '/'); await until(() => q.js('!!document.querySelector("#boards .row")'), 'the boards'); await q.press(`#boards .row[data-id="${b.id}"] .share`); await q.sees('With this link'); assert.deepEqual(await q.js('[...document.querySelectorAll(".dialog .linkrow .hd>div")].map(n=>n.innerText.trim())'), here1); assert.equal(here1.length, 3); assert.equal(await title(), 'Share “Two ways”'); await q.sees('None. Set one, and everybody is asked for it');
  });
} catch (e) { failed++; console.log(String(e.stack || e).slice(0, 900)); } finally { await chrome.stop(); await host.stop(); await here.stop(); }
console.log(`${done} steps right, ${failed} wrong, ${bad.length} errors in the console`); for (const e of [...new Set(bad)].slice(0, 20)) console.log('  ' + e.slice(0, 400)); process.exit(failed || bad.length ? 1 : 0);
