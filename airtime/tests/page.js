// The app's whole page in Node with a stand-in document, for test_page.py. No window, no browser, nothing drawn.
// node page.js <script file>: the page's messages go out as lines on stdout, the answers and the steps to take come in on stdin.
'use strict';
const fs = require('fs'), vm = require('vm'), readline = require('readline');
const say = (x) => fs.writeSync(1, JSON.stringify(x) + '\n');

class Node {
  constructor() { this.childNodes = []; this.parentNode = null; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  append(...k) { for (const x of k) { const n = x instanceof Node ? x : new Text(x); n.remove(); n.parentNode = this; this.childNodes.push(n); } }
  prepend(...k) { const old = this.childNodes; this.childNodes = []; this.append(...k); this.childNodes.push(...old); }
  put(at, k) { const p = this.parentNode, l = k.map((x) => (x instanceof Node ? x : new Text(x))); l.forEach((n) => n.remove()); p.childNodes.splice(p.childNodes.indexOf(this) + at, 0, ...l); l.forEach((n) => { n.parentNode = p; }); }
  after(...k) { this.put(1, k); } before(...k) { this.put(0, k); } replaceWith(...k) { this.put(0, k); this.remove(); }
  get firstElementChild() { return this.children[0] || null; } get lastElementChild() { const c = this.children; return c[c.length - 1] || null; }
  get nextElementSibling() { const c = this.parentNode ? this.parentNode.children : []; return c[c.indexOf(this) + 1] || null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; } get offsetParent() { return this.isConnected ? this.parentNode : null; }
  appendChild(n) { this.append(n); return n; }
  replaceChildren(...k) { for (const n of this.childNodes) n.parentNode = null; this.childNodes = []; this.append(...k); }
  remove() { const p = this.parentNode; if (p) p.childNodes = p.childNodes.filter((n) => n !== this); this.parentNode = null; }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(t) { this.replaceChildren(String(t)); }
  get isConnected() { return document.body.contains(this); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
}
class Text extends Node { constructor(t) { super(); this.nodeType = 3; this.data = String(t); } get textContent() { return this.data; } }

// "a.b > c[d] e, f": enough of the selectors for this page
const PART = /([\w-]+|\*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="?([^\]"]*)"?)?\]|:active/g;
function fits(n, part) {
  for (const [all, tag, cls, id, attr, val] of part.matchAll(PART)) {
    if (all === ':active') return false;
    if (tag && tag !== '*' && n.tagName.toLowerCase() !== tag.toLowerCase()) return false;
    if (cls && !n.classList.contains(cls)) return false;
    if (id && n.a.id !== id) return false;
    if (attr && (attr === 'open' ? !n.open : !(attr in n.a) || (val != null && n.a[attr] !== val))) return false;
  }
  return true;
}
function matches(n, sel) {
  return sel.split(',').some((one) => {
    const steps = one.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
    const up = (m, i) => {
      if (!m || m.nodeType !== 1 || !fits(m, steps[i])) return false;
      if (!i) return true;
      if (steps[i - 1] === '>') return up(m.parentNode, i - 2);
      for (let p = m.parentNode; p; p = p.parentNode) if (up(p, i - 1)) return true;
      return false;
    };
    return up(n, steps.length - 1);
  });
}
const hear = (on, k, f, o) => { (on[k] = on[k] || []).push({ f, down: !!(o === true || (o && o.capture)) }); };
const drop = (on, k, f, o) => { const d = !!(o === true || (o && o.capture)); on[k] = (on[k] || []).filter((x) => x.f !== f || x.down !== d); };
class El extends Node {
  constructor(tag) {
    super(); this.nodeType = 1; this.tagName = tag.toUpperCase(); this.a = {}; this.on = {}; this.hidden = false; this.open = false; this.value = ''; this.scrollTop = 0; this.paused = true;
    Object.assign(this, { clientWidth: 1200, offsetWidth: 80, offsetHeight: 20, offsetLeft: 0, offsetTop: 0 });
    this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' };
    this.dataset = new Proxy({}, { get: (_, k) => this.a['data-' + String(k)], set: (_, k, v) => { this.a['data-' + k] = String(v); return true; }, deleteProperty: (_, k) => delete this.a['data-' + k] });
    const list = () => (this.a.class || '').split(/\s+/).filter(Boolean), put = (l) => { this.a.class = l.join(' '); };
    this.classList = { contains: (c) => list().includes(c), add: (...c) => put([...new Set([...list(), ...c])]), remove: (...c) => put(list().filter((x) => !c.includes(x))), toggle: (c, on = !list().includes(c)) => { put(list().filter((x) => x !== c).concat(on ? c : [])); } };
  }
  get type() { return this.a.type ?? (this.tagName === 'INPUT' ? 'text' : ''); } set type(v) { this.a.type = v; }
  get id() { return this.a.id || ''; } set id(v) { this.a.id = v; }
  get className() { return this.a.class || ''; } set className(v) { this.a.class = v; }
  get disabled() { return 'disabled' in this.a; } set disabled(v) { if (v) this.a.disabled = ''; else delete this.a.disabled; }
  setAttribute(k, v) { this.a[k] = String(v); if (k === 'hidden') this.hidden = true; } getAttribute(k) { return this.a[k] ?? null; } removeAttribute(k) { delete this.a[k]; } hasAttribute(k) { return k in this.a; }
  addEventListener(k, f, o) { hear(this.on, k, f, o); } removeEventListener(k, f, o) { drop(this.on, k, f, o); } animate() { return { finished: Promise.resolve(), cancel() {}, finish() {} }; }
  fire(type, more = {}) {
    const e = { type, target: this, detail: 0, isTrusted: true, button: 0, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { e.stop = true; }, stopImmediatePropagation() { e.stop = e.now = true; }, ...more };
    const way = []; for (let n = this; n; n = n.parentNode) way.push(n); way.push(document, g);
    const run = (n, down) => { e.currentTarget = n; if (!down && n['on' + type]) n['on' + type](e); for (const x of (n.on && n.on[type]) || []) if (x.down === down && !e.now) x.f(e); };
    for (const n of [...way].reverse()) if (!e.stop) run(n, true);
    for (const n of way) if (!e.stop) run(n, false);
    return e;
  }
  matches(s) { return matches(this, s); } closest(s) { for (let n = this; n; n = n.parentNode) if (n.nodeType === 1 && matches(n, s)) return n; return null; }
  querySelectorAll(s) { const out = []; const walk = (n) => { for (const c of n.children) { if (matches(c, s)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  focus() { document.activeElement = this; } blur() { document.activeElement = document.body; } select() {} setSelectionRange() {} scrollTo() {} scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }; }
  getClientRects() { return this.isConnected && !this.hidden ? [this.getBoundingClientRect()] : []; }
  play() { this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } load() {}
}
const html = new El('html'), body = new El('body');
const document = { hidden: false, head: new El('head'), documentElement: html, body, activeElement: body, on: {}, hasFocus: () => true, createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), createTextNode: (t) => new Text(t),
  addEventListener(k, f, o) { hear(this.on, k, f, o); }, removeEventListener(k, f, o) { drop(this.on, k, f, o); }, querySelector: (s) => html.querySelector(s), querySelectorAll: (s) => html.querySelectorAll(s),
  getElementById: (i) => html.querySelector('#' + i) };
html.append(body);
// the page's own frame, as in index.html
const part = (tag, cls, id, ...kids) => { const n = new El(tag); if (cls) n.a.class = cls; if (id) n.a.id = id; n.append(...kids); return n; };
body.append(part('header', 'chrome', '', part('div', 'tbar', '', part('span', 'wtitle')), part('div', 'top', '', part('nav', 'tabs', 'tabs'), part('div', 'tright', '', part('input', '', 'q'), part('button', 'btn', 'sources')))),
  part('p', 'paused', 'paused'), part('p', 'paused keptbar', 'kept'), part('main', 'scroller', 'scroller', part('div', 'shell', 'view')), part('div', 'tip', 'tip'));

// ---- the way to the app: what the page calls goes to test_page.py, which asks the real Bridge
const open = new Map(); let count = 0;
const send = (name, args) => new Promise((r) => { open.set(++count, r); say({ id: count, name, args }); });
const g = { document, Node, Element: El, Text, innerWidth: 1200, innerHeight: 800, console: { log: (...a) => say({ log: a.map(String).join(' ') }), warn: (...a) => say({ log: a.map(String).join(' ') }) }, setTimeout, clearTimeout, setInterval() {}, requestAnimationFrame: (f) => setTimeout(f, 0), cancelAnimationFrame() {}, queueMicrotask, performance,
  on: {}, addEventListener(k, f, o) { hear(g.on, k, f, o); }, removeEventListener(k, f, o) { drop(g.on, k, f, o); }, matchMedia: (q) => ({ get matches() { const w = /^\(max-width: ?(\d+)px\)$/.exec(q); return w ? g.innerWidth <= +w[1] : true; }, addEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => '' }), structuredClone, encodeURIComponent, MouseEvent: class {},
  ResizeObserver: class { observe() {} disconnect() {} }, IntersectionObserver: class { observe() {} disconnect() {} }, pywebview: { api: new Proxy({}, { get: (_, n) => (...a) => send(n, a) }) } };
g.window = g; g.globalThis = g; g.getSelection = () => ({ isCollapsed: true, rangeCount: 0, removeAllRanges() {}, toString: () => '' });
// ---- what a test can do on the page
g.wait = (ms) => new Promise((r) => setTimeout(r, ms));
g.until = async (f, what, ms = 40000) => { for (const t = Date.now(); Date.now() - t < ms; await g.wait(15)) if (f()) return; throw new Error('waited in vain: ' + (what || f) + ', messages: ' + (document.querySelector('.toasts') || {}).textContent + ', question: ' + (document.getElementById('ask') || { textContent: 'none' }).textContent.slice(0, 200)); };
g.press = (n, more) => { if (!n || n.disabled) return false; n.fire('click', { detail: 1, ...more }); return true; };
g.key = (key, target = document.activeElement || body, more) => (target || document.activeElement || body).fire('keydown', { key, repeat: false, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...more });
process.on('unhandledRejection', (e) => { say({ failed: 'unhandled: ' + (e && e.stack) }); process.exit(1); });
vm.createContext(g);
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.id) { const r = open.get(m.id); open.delete(m.id); r(m.answer); return; }
  try {
    g.APP_INFO = m.info;
    vm.runInContext(fs.readFileSync(process.argv[2], 'utf8'), g, { filename: 'page.js' });
    say({ result: await vm.runInContext(`(async () => { ${m.steps} })()`, g, { filename: 'steps.js' }) });
  } catch (e) { say({ failed: e.stack || String(e) }); }
  process.exit(0);
});
