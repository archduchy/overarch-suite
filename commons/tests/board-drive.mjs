// A headless Chrome with an empty profile of its own, and real mouse and key events, for tests/board-page.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { folder, sleep, until } from './help.mjs';

const CHROME = [process.env.COMMONS_BROWSER, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((p) => p && fs.existsSync(p));
const CODES = { Enter: 13, Escape: 27, Tab: 9, Delete: 46, Backspace: 8, ' ': 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, F1: 112, F2: 113, F10: 121, '?': 191 };
export const CLIPBOARD = fs.readFileSync(new URL('./clipboard.js', import.meta.url), 'utf8');
export const READS = /^Canvas2D: Multiple readback operations using getImageData are faster with the willReadFrequently attribute set to true\. See: https:\/\/html\.spec\.whatwg\.org\/multipage\/canvas\.html#concept-canvas-will-read-frequently $/; // Chrome's hint when a check reads colours from the board
export const cutOff = (why) => new RegExp(`^WebSocket connection to 'wss?://[^/' ]+/live' failed: Error in connection establishment: net::${why} https?://[^/ ]+/p/js/sync\\.js$`); // what the browser writes when a page has no line to its host

export class Browser {
  async start() {
    this.dir = folder(); this.child = spawn(CHROME, ['--headless=new', `--user-data-dir=${this.dir}`, '--remote-debugging-port=0', '--no-first-run', '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-gpu', '--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1' + (process.env.COMMONS_ONLINE ? ' , EXCLUDE *.trycloudflare.com' : ''), 'about:blank'], { stdio: 'ignore', windowsHide: true });
    const f = path.join(this.dir, 'DevToolsActivePort'); await until(() => fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('\n'), 'the browser'); const [port, way] = fs.readFileSync(f, 'utf8').split('\n').map((s) => s.trim());
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${way}`, { maxPayload: 2 ** 28 }); await new Promise((ok, bad) => { this.ws.on('open', ok); this.ws.on('error', bad); }); this.n = 0; this.waiting = new Map(); this.pages = new Map();
    this.ws.on('message', (d) => { const m = JSON.parse(d); if (m.id) { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (m.error) w.bad(new Error(w.method + ': ' + m.error.message)); else w.ok(m.result); } else this.pages.get(m.sessionId)?.heard(m); }); return this;
  }
  cdp(method, params = {}, sessionId) { return new Promise((ok, bad) => { this.waiting.set(++this.n, { ok, bad, method }); this.ws.send(JSON.stringify({ id: this.n, method, params, sessionId })); }); }
  async page(o = {}) { // each one with a memory of its own, like another person's browser
    const { browserContextId } = await this.cdp('Target.createBrowserContext'), { targetId } = await this.cdp('Target.createTarget', { url: 'about:blank', browserContextId }), { sessionId } = await this.cdp('Target.attachToTarget', { targetId, flatten: true });
    const p = new Page(this, sessionId, targetId); this.pages.set(sessionId, p); await this.cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: p.files = folder(), browserContextId });
    for (const d of ['Page', 'Runtime', 'Log', 'DOM']) await p.cdp(d + '.enable'); await p.cdp('Page.addScriptToEvaluateOnNewDocument', { source: CLIPBOARD }); await p.size(o.w || 1440, o.h || 900, o); return p;
  }
  async shut(p) { this.pages.delete(p.s); await this.cdp('Target.closeTarget', { targetId: p.target }); }
  async stop() { const gone = new Promise((r) => this.child.on('exit', r)); try { await Promise.race([this.cdp('Browser.close'), sleep(2000)]); } catch (e) { if (this.ws?.readyState === WebSocket.OPEN) throw e; } await Promise.race([gone, sleep(4000)]); if (this.child.exitCode === null) this.child.kill('SIGKILL'); this.ws?.close(); }
}
class Page {
  constructor(b, s, target) { this.b = b; this.s = s; this.target = target; this.errors = []; this.mods = 0; this.at = [0, 0]; }
  heard(m) {
    if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(m.params.type)) this.errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) this.errors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
    if (m.method === 'Page.javascriptDialogOpening') { this.asked = m.params.type; this.cdp('Page.handleJavaScriptDialog', { accept: true }).catch((e) => this.errors.push(e.message)); }
  }
  cdp(method, params) { return this.b.cdp(method, params, this.s); }
  async expected(...list) { for (const re of list) { await until(() => this.errors.some((e) => re.test(e)), 'the expected message ' + re); this.errors = this.errors.filter((e) => !re.test(e)); } } // takes away only what a check causes on purpose: it has to have come
  size(width, height, o = {}) { return this.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: o.dpr || 1, mobile: !!o.mobile }).then(() => this.cdp('Emulation.setTouchEmulationEnabled', { enabled: !!o.mobile, maxTouchPoints: 5 })); }
  async js(s) { const r = await this.cdp('Runtime.evaluate', { expression: s, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(s.slice(0, 200) + ' -> ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; }
  async open(url) { await this.cdp('Page.navigate', { url }); await until(() => this.js('document.readyState==="complete"').catch(() => false), 'the page'); }
  live() { return until(() => this.js('window.board?.sync?.state==="live"&&!document.querySelector("#corner").hidden').catch(() => false), 'the board', 15_000); }
  text() { return this.js('document.body?.innerText||""'); }
  sees(t, ms = 6000) { return until(async () => (await this.text()).includes(t), 'to see: ' + t, ms); }
  gone(t, ms = 6000) { return until(async () => !(await this.text()).includes(t), 'to be gone: ' + t, ms); }
  // ---- the mouse, in places of the screen
  mouse(type, x, y, o = {}) { this.at = [x, y]; return this.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'none', modifiers: this.mods, ...o }); }
  async click(x, y, o = {}) { const n = o.count || 1, b = { button: o.button || 'left' }; await this.mouse('mouseMoved', x, y); for (let i = 1; i <= n; i++) { await this.mouse('mousePressed', x, y, { ...b, buttons: { right: 2, middle: 4 }[b.button] || 1, clickCount: i }); await this.mouse('mouseReleased', x, y, { ...b, clickCount: i }); } await sleep(o.wait ?? 60); }
  async drag(x, y, x2, y2, o = {}) { const n = o.steps || 8, b = { button: o.button || 'left', buttons: o.button === 'middle' ? 4 : 1 }; await this.mouse('mouseMoved', x, y); await this.mouse('mousePressed', x, y, { ...b, clickCount: 1 }); for (let i = 1; i <= n; i++) { await this.mouse('mouseMoved', x + ((x2 - x) * i) / n, y + ((y2 - y) * i) / n, b); await sleep(o.pace ?? 12); } if (o.hold) await o.hold(); await this.mouse('mouseReleased', x2, y2, { ...b, buttons: 0, clickCount: 1 }); await sleep(60); }
  wheel(x, y, dy, o = {}) { return this.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: o.dx || 0, deltaY: dy, modifiers: o.mods || 0 }); }
  touch(type, l) { return this.cdp('Input.dispatchTouchEvent', { type, touchPoints: l.map(([x, y], id) => ({ x, y, id })) }); }
  // ---- keys: 'n', 'Ctrl+Shift+g', 'Enter'
  async key(k, times = 1, held = false) { // held: one long press, the key repeats itself
    const parts = k === '+' ? ['+'] : k.split('+'), key = parts.pop() || '+', mods = parts.reduce((a, m) => a | { Alt: 1, Ctrl: 2, Shift: 8 }[m], 0), ch = key.length === 1, sign = { '.': ['Period', '>', 190], ',': ['Comma', '<', 188] }[key], up = sign?.[1] || key.toUpperCase(), code = sign ? sign[0] : /^[a-z]$/i.test(key) ? 'Key' + up : /^\d$/.test(key) ? 'Digit' + key : key === ' ' ? 'Space' : key, vk = sign?.[2] ?? CODES[key] ?? up.charCodeAt(0), text = mods & 3 ? undefined : key === 'Enter' ? '\r' : ch ? (mods & 8 ? up : key) : undefined;
    const cmd = mods === 2 && key === 'a' ? 'selectAll' : undefined; // copying and pasting is up to tests/clipboard.js
    for (let i = 0; i < times; i++) { await this.cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: ch && mods & 8 ? up : key, code, windowsVirtualKeyCode: vk, modifiers: mods, autoRepeat: held && i > 0, text, unmodifiedText: text, ...(cmd ? { commands: [cmd] } : {}) }); if (!held || i === times - 1) await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ch && mods & 8 ? up : key, code, windowsVirtualKeyCode: vk, modifiers: mods }); } await sleep(40);
  }
  type(text) { return this.cdp('Input.insertText', { text }); }
  // ---- buttons by a selector or by their words. The place is taken twice, two pictures apart: a bar that is still moving would put another button there. Then the mouse goes there, as a hand does, and presses only if the button is still under it
  async press(what, button = 'left') {
    const find = `(()=>{const tops=[...document.querySelectorAll('.menu,.pop,.veil:not(.leaving)')].filter(n=>!n.hidden),w=${JSON.stringify(what)};const look=(top)=>{let l=[];try{l=[...top.querySelectorAll(w)]}catch{}if(!l.length)l=[...top.querySelectorAll('button,.item,a,[role=menuitem]')].filter(n=>n.textContent.trim()===w||n.getAttribute('aria-label')===w||n.title===w||(n.querySelector('.cut,.lt,span')?.textContent||'').trim()===w);return l.find(n=>n.getClientRects().length)};for(const t of tops.reverse()){const n=look(t);if(n)return n}return look(document)})()`;
    const at = `(()=>{const n=${find};if(!n)return null;n.scrollIntoView({block:'nearest'});const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return h&&(n===h||n.contains(h)||(h.contains(n)&&!h.matches('body,.veil')))?{x,y}:null})()`;
    let p = null; for (let i = 0; !p; i++) {
    const a = await until(() => this.js(`new Promise((f)=>{const a=${at},on=()=>{const b=${at};f(a&&b&&Math.hypot(a.x-b.x,a.y-b.y)<1?b:null)};document.hidden?setTimeout(on,40):requestAnimationFrame(()=>requestAnimationFrame(on))})`), 'something to press that stands still: ' + what, 5000);
    await this.mouse('mouseMoved', a.x, a.y); const b = await this.js(at); if (b && Math.hypot(a.x - b.x, a.y - b.y) < 2) p = b; else if (i === 9) throw new Error('moves away from the mouse each time: ' + what); }
    await this.click(p.x, p.y, { button, wait: 90 });
  }
  // ---- the board
  obj(id) { return this.js(`board.sync.view.get(${JSON.stringify(id)})??null`); }
  all() { return this.js('board.objects'); }
  place(x, y) { return this.js(`(()=>{const c=board.cam,r=document.querySelector('#stage').getBoundingClientRect();return [r.left+(${x}-c.x)*c.z,r.top+(${y}-c.y)*c.z]})()`); } // from the board to the screen
  async view(x, y, z = 1) { await this.js(`board.jumpTo({x:${x},y:${y},z:${z}})`); await sleep(40); }
  async shot(file) { const r = await this.cdp('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); }
}
