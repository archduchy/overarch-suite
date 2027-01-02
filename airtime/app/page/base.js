'use strict';
// Shared helpers. Everything shown is text put into nodes, never markup: the files read here are not trusted.
const $ = (id) => document.getElementById(id);
const api = () => window.pywebview && window.pywebview.api;
const call = async (name, ...a) => { // like Suite.call, which waits 15 s only: reading everything can take longer
  try { const f = api() && api()[name]; return f ? await Promise.race([f(...a), new Promise((r) => setTimeout(r, 90000, null))]) : null; } catch (e) { return null; }
};
const h = (tag, props, ...kids) => { // h('p.note', {title: 'x'}, 'text', node, ...)
  const [name, ...cls] = tag.split('.'), n = document.createElement(name);
  if (cls.length) n.className = cls.join(' ');
  if (name === 'button') n.type = 'button';
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'k') n.dataset.k = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(9).filter((x) => x != null && x !== false && x !== '').map((x) => (x instanceof Node ? x : String(x))));
  return n;
};
const kidsOf = (x) => x.flat(9).filter((k) => k != null && k !== false && k !== '');
const fill = (n, ...kids) => n.replaceChildren(...kidsOf(kids)); // never replaceChildren itself: that prints null and lists as text
const svg = (tag, props, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props || {})) if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  n.append(...kids.flat(9).filter((x) => x != null)); return n;
};
const icon = (name, solid) => { const s = Suite.icon(name); if (solid) s.classList.add('solid'); return s; }; // a name from icons.js

const S = { d: null, M: null, thumbs: {}, coverOf: {}, tab: 'today', brand: 'all', platform: 'all', q: '', notes: {}, kept: new Set(), watched: {}, done: {} };
const INFO = window.APP_INFO || { name: '', host: '' };
const PNAME = { tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram' };
const PLATS = ['tiktok', 'youtube', 'instagram'];

// ---- dates and numbers: local time, 12-hour clock with AM or PM
const EN = 'en-US';
const date = (x) => { const d = x == null || x === '' ? null : new Date(x); return d && !isNaN(d) ? d : null; };
const clock = (x) => { const d = date(x); return d ? d.toLocaleTimeString(EN, { hour: 'numeric', minute: '2-digit', hour12: true }) : 'time unknown'; };
// a full date is year-month-day everywhere, as the kit writes it; long puts the weekday before it
const shortDay = (x) => { const d = date(x); return d ? Suite.when(d).slice(0, 10) : '?'; };
const dayName = (x, long) => { const d = date(x); return d ? (long ? d.toLocaleDateString(EN, { weekday: 'long' }) + ', ' : '') + shortDay(d) : 'date unknown'; };
const when = (x) => { const d = date(x); return d ? Suite.when(d) : 'date unknown'; };
const slotName = (t) => { const [a, b] = String(t).split(':'); return clock(new Date(2026, 0, 1, +a, +b)); };
const num = (n) => (n == null || isNaN(n) ? '–' : Math.round(n).toLocaleString(EN));
const short = (n) => (n == null || isNaN(n) ? '–' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : num(n));
const pct = (n) => (n == null || isNaN(n) ? '–' : Math.round(n) + '%');
const words = (k) => String(k || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const plural = (n, one, many) => num(n) + ' ' + (n === 1 ? one : many || one + 's');

const STATUS = { ready: ['Waiting for your OK', 'info'], rereview: ['New file, needs your OK again', 'info'], approved: ['Approved', 'ok'], changes: ['Changes asked', 'warn'],
  rejected: ['Rejected', 'bad'], blocked: ['Can\u2019t be approved yet', 'warn'], production: ['Being made', ''], posted: ['Posted', 'ok'], picking: ['Sound being picked', ''], unpicked: ['No sound picked', ''] };
const badge = (s) => { const [t, k] = STATUS[s] || [words(s) || 'Unknown', '']; return h('span.badge', { k }, t); };
const POST = { posted: ['', 'ok'], scheduled: ['planned', 'info'], draft: ['draft in the app', 'warn'], phone: ['needs the phone', 'warn'], problem: ['problem', 'bad'] };

const video = (id) => S.d.videos.find((v) => v.id === id);
const titleOf = (id) => { const v = video(id); return v ? v.title : N.title({ vid: id }); };
const pic = (id) => { const b = S.thumbs[id]; return b ? h('img.pic', { src: 'data:image/jpeg;base64,' + b, alt: '', draggable: 'false', 'data-vid': id }) : h('span.pic.blank', { 'aria-hidden': 'true', 'data-vid': id }, icon('video')); };
const voiceName = (v) => (v ? words(String(v).split(':').pop().replace(/-/g, ' ')) : 'unknown');
const match = (...t) => S.q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.join(' ').toLowerCase().includes(w));
const inBrand = (b) => S.brand === 'all' || b === S.brand;
// opens a video in Drafts; a brand chosen for another screen must not hide it there
const toDraft = (id) => { const v = video(id), from = hereNow(); if (v && !inBrand(v.brand)) S.brand = 'all'; S.pick = id; go('drafts', from); };
const inPlat = (p) => S.platform === 'all' || p === S.platform;

// ---- the kit's parts as this app uses them (suite.js)
// a pill bar. Every draw makes a new one: it starts on the choice drawn before, so that its pill still glides
const chosen = {};
function pills(id, choices, now, run, label) {
  const old = chosen[id], g = Suite.seg(choices, old === undefined ? now : old, run, label); chosen[id] = now;
  if (old !== undefined && old !== now) queueMicrotask(() => Suite.pick(g, [...g.querySelectorAll('button')].find((b) => b.dataset.v === now)));
  return g;
}
const brandPills = (extra = []) => pills('brand', [['all', 'All brands'], ...N.BRANDS.map((b) => [b, b]), ...extra], S.brand, (b) => { S.brand = b; draw(); }, 'Brand');
const platPills = () => pills('plat', [['all', 'All platforms'], ...PLATS.map((p) => [p, PNAME[p]])], S.platform, (p) => { S.platform = p; draw(); }, 'Platform');
// the same choice as one button, where two rows of pills wouldn't fit beside each other (app.css shows one of the two)
const platMenu = () => h('button.btn.platmenu', { 'aria-haspopup': 'listbox', 'aria-label': 'Platform', onclick: (e) => Suite.menu(e.currentTarget, [['all', 'All platforms'], ...PLATS.map((p) => [p, PNAME[p]])].map(([v, text]) => ({ text, value: v, on: v === S.platform, run: () => { if (v !== S.platform) { S.platform = v; draw(); } } })), { label: 'Platform', list: true }) },
  h('span', null, PNAME[S.platform] || 'All platforms'), Suite.arrow());
// the first row of every screen: title, refresh, then what the screen adds
const title = (text, ...more) => h('div.titlerow', null, h('h1', null, text), h('button.iconbtn', { id: 'refresh', title: 'Refresh: reads the files again', 'aria-label': 'Refresh', onclick: loadAll }, icon('refresh')), ...more);
const more = (label, ...inside) => h('details', null, h('summary', null, icon('next'), label), ...inside);
// copies a text by the page's own way. box: where the page takes the focus just now (an open dialog keeps it to itself)
function copyPlain(text, box = document.body) {
  const t = h('textarea', { readonly: true, 'aria-hidden': 'true', tabindex: '-1', style: 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0' }), had = document.activeElement; let ok = false;
  t.value = text; box.append(t); t.focus({ preventScroll: true }); t.select();
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  t.remove(); if (had) had.focus({ preventScroll: true });
  if (ok) Suite.toast('Copied', { kind: 'ok' });
  return ok;
}
// copies what a node says; where that is refused the text is marked, so that Ctrl C does it
function copyText(n) {
  if (copyPlain(n.textContent, n.parentNode)) return;
  getSelection().selectAllChildren(n); Suite.toast('Copying did not work here. The text is marked: press Ctrl C.', { kind: 'warn' });
}
const copyButton = (n, text, label) => h('button.btn.small', { 'aria-label': label, title: label, onclick: () => copyText(n) }, text);
async function openPost(id, p) { const a = await call('open_post', id, p); if (!a || !a.ok) Suite.toast('No usable address is stored for this post.', { kind: 'error' }); }
const openButton = (id, p) => h('button.btn.small', { title: 'Opens the post in your browser', onclick: () => openPost(id, p) }, 'Open');
const noPlay = () => Suite.toast('This video could not be played.', { kind: 'error' });
const play = (v, failed = noPlay) => v.play().catch((e) => { if (e.name !== 'AbortError') failed(); }); // AbortError: paused again before it began
const stopIn = (n) => n.querySelectorAll('video').forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
// a dialog of the kit under a fixed id, there only while it is open; its videos stop with it
function panel(id, o) {
  const d = Suite.dialog(o); d.el.id = id;
  d.done.then(() => { d.el.removeAttribute('id'); stopIn(d.el); });
  return d;
}

const tipOn = (e, ...lines) => { const t = $('tip'); t.replaceChildren(...lines.map((l) => h('div', null, l))); t.hidden = false;
  const r = t.getBoundingClientRect(); t.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, e.clientX + 12)) + 'px'; t.style.top = Math.max(8, e.clientY - r.height - 12) + 'px'; };
const tipOff = () => { $('tip').hidden = true; };

// ---- the project's notes: headings, lists, tables and bold, built as nodes
function md(text) {
  const out = h('div.md.copyable'), bold = (s) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((x) => (/^\*\*.+\*\*$/.test(x) ? h('b', null, x.slice(2, -2).replace(/`/g, '')) : /^`.+`$/.test(x) ? h('code', null, x.slice(1, -1)) : x));
  let list = null, table = null, para = null;
  for (const line of String(text).split(/\r?\n/)) {
    const l = line.trim();
    if (/^\|/.test(l)) {
      if (/^\|[\s:|-]+\|$/.test(l)) continue;
      const cells = l.replace(/^\||\|$/g, '').split('|'), first = !table;
      if (!table) { table = h('table'); out.append(table); }
      table.append(h('tr', null, cells.map((c) => h(first ? 'th' : 'td', null, bold(c.trim()))))); list = para = null; continue;
    }
    table = null;
    if (!l) { list = para = null; continue; }
    if (/^#{1,6} /.test(l)) { out.append(h('h3', null, bold(l.replace(/^#+ /, '')))); list = para = null; continue; }
    if (/^([-*]|\d+\.) /.test(l)) { if (!list) { list = h('ul'); out.append(list); } list.append(h('li', null, bold(l.replace(/^([-*]|\d+\.) /, '')))); para = null; continue; }
    if (list && /^\s/.test(line)) { list.lastChild.append(' ', ...bold(l)); continue; }
    list = null;
    if (para) para.append(' ', ...bold(l)); else { para = h('p', null, bold(l)); out.append(para); }
  }
  return out;
}
