/* The picker for ready-made beginnings: kinds, search, starred ones (kept in this browser), large pictures. It needs no open board, only suite.js.
   openPicker({ onPick(id, name), own, start }) -> the dialog. own: [{id, name, about, src() -> a picture's address or '', menu(button)}], chosen as 'own:<id>';
   start: {on, set(yes)} puts the switch "Show this on every new board" under the list. */
import { drawObject, look, setLook } from './draw.js';
import { CATS, LIST, find } from './pick-list.js';
import { cleanObject } from '../shared/schema.js';
import { union } from './geo.js';
import { grounds } from './thing-line.js';

const S = window.Suite, { el, icon, btn } = S, W = 480, H = 300;
if (!document.querySelector('link[href="/p/pick.css"]')) { const l = el('link'); l.rel = 'stylesheet'; l.href = '/p/pick.css'; document.head.append(l); }
const read = () => { try { return new Set([].concat(JSON.parse(localStorage.getItem('loved')) || [])); } catch (e) { console.error(e); return new Set(); } }, write = (s) => { try { localStorage.setItem('loved', JSON.stringify([...s])); } catch (e) { console.error(e); } };
let loved = read(), last = 'All', shown = [];
export function picture(id, n = document.createElement('canvas'), w = W, h = H) { // small, with the board's own drawing
  setLook(window.Look.light()); const c = n.getContext('2d'); n.width = w; n.height = h; const back = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || look.back; c.fillStyle = back; c.fillRect(0, 0, w, h);
  const l = LIST.find((t) => t.id === id).make().map((o, z) => cleanObject({ z, ...o })).filter(Boolean), by = new Map(l.map((o) => [o.id, o])), F = l.filter((o) => o.t === 'frame'), u = union((F.length ? F : l).filter((o) => 'w' in o)), m = w / 24, s = Math.min((w - 2 * m) / u.w, (h - 2 * m) / u.h); c.setTransform(s, 0, 0, s, w / 2 - (u.x + u.w / 2) * s, h / 2 - (u.y + u.h / 2) * s);
  const ground = grounds(() => l); for (const o of l) drawObject(c, o, { get: (i) => by.get(i), picture: () => null, scale: s, editing: '', rough: false, ground }); return n;
}
addEventListener('look', () => requestAnimationFrame(() => { for (const [id, n, w, h] of shown) if (n.isConnected && n.done) picture(id, n, w, h); })); // it may be open when the look changes

export function openPicker({ onPick, own = [], start = null, title = 'Templates' } = {}) {
  loved = read(); shown = []; const cats = ['All', 'Starred', ...(own.length ? ['My own'] : []), ...CATS]; let cat = cats.includes(last) ? last : 'All', mine = own;
  const q = el('input', 'pfind'), nav = el('div', 'pcats'), grid = el('div', 'pgrid'), none = el('p', 'pnone'), foot = el('div', 'pfoot'), wrap = el('div', 'picker'), main = el('div', 'pmain'); q.type = 'search'; q.placeholder = 'Search templates'; q.setAttribute('aria-label', 'Search templates'); q.autocomplete = 'off'; q.spellcheck = false; none.setAttribute('role', 'status');
  const seen = new IntersectionObserver((l) => { for (const e of l) if (e.isIntersecting) { seen.unobserve(e.target); e.target.done = true; picture(e.target.dataset.id, e.target); } }, { root: null, rootMargin: '200px' }), done = (id, name) => { d.close(id); onPick?.(id, name); };
  const card = (t, o) => {
    const c = el('div', 'pcard'), b = el('button', 'temp'), name = el('span', '', t.name); b.type = 'button'; b.title = t.about || t.name; let n;
    if (o) { n = el('div', 'pown'); n.append(icon('template')); Promise.resolve(t.src?.()).then((s) => { if (s) { const i = el('img'); i.alt = ''; i.src = s; n.replaceChildren(i); } }).catch(console.error); } else { n = el('canvas'); n.width = W; n.height = H; n.dataset.id = t.id; shown.push([t.id, n, W, H]); seen.observe(n); }
    b.append(n, name); b.onclick = () => (!o && innerWidth <= 640 ? large(t) : done(o ? 'own:' + t.id : t.id, t.name)); /* on a phone it is looked at first */ c.append(b); const side = el('div', 'pmore');
    if (o) side.append(small('more', `More for ${t.name}`, (e) => t.menu?.(e.currentTarget))); else side.append(small('full', `Look at ${t.name}`, () => large(t)), star(t)); c.append(side); if (o) c.addEventListener('contextmenu', (e) => { e.preventDefault(); t.menu?.({ x: e.clientX, y: e.clientY }); }); return c;
  };
  const small = (i, label, run) => { const b = el('button', 'iconbtn'); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label); b.append(icon(i)); b.onclick = (e) => { e.stopPropagation(); run(e); }; return b; };
  const star = (t) => { const b = small('star', '', () => { if (!loved.delete(t.id)) loved.add(t.id); write(loved); say(); if (cat === 'Starred') { draw(); (grid.querySelector('.temp') || q).focus({ preventScroll: true }); } }), say = () => { const y = loved.has(t.id); b.classList.toggle('on', y); b.setAttribute('aria-pressed', String(y)); b.title = y ? 'Take the star away' : 'Star'; b.setAttribute('aria-label', 'Star for ' + t.name); }; say(); return b; };
  function large(t) { const v = el('div', 'plarge'), n = el('canvas'), row = el('div', 'btns'), i = LIST.indexOf(t), at = grid.scrollTop; n.done = true; n.setAttribute('role', 'img'); n.setAttribute('aria-label', t.name); shown.push([t.id, n, 1600, 1000]); picture(t.id, n, 1600, 1000); const back = btn('Back', '', () => { v.remove(); wrap.hidden = false; grid.scrollTop = at; grid.querySelector(`[data-id="${t.id}"]`)?.closest('button').focus({ preventScroll: true }); }), go = (k) => { v.remove(); large(LIST[(i + k + LIST.length) % LIST.length]); }; row.append(back, small('left', 'The one before', () => go(-1)), small('right', 'The next one', () => go(1)), el('span', 'grow'), btn('Use it', 'primary', () => done(t.id, t.name))); v.append(el('b', '', t.name), n, row); wrap.hidden = true; d.body.append(v); v.querySelector('.primary').focus({ preventScroll: true }); v.onkeydown = (e) => { if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); else if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); back.click(); } }; }
  function draw() {
    seen.disconnect(); shown = []; const w = q.value.trim().toLowerCase(), o = cat === 'All' || cat === 'My own' ? mine.filter((t) => `${t.name} ${t.about || ''}`.toLowerCase().includes(w)) : [], l = cat === 'My own' ? [] : find(cat, q.value, loved); grid.replaceChildren(...o.map((t) => card(t, true)), ...l.map((t) => card(t))); grid.scrollTop = 0;
    none.hidden = !!(o.length + l.length); none.textContent = w ? 'Nothing found. Try another word or “All”.' : cat === 'Starred' ? 'No starred ones yet. Press the star on a template.' : 'Nothing here yet.'; for (const b of nav.children) { b.classList.toggle('on', b.textContent === cat); b.setAttribute('aria-pressed', String(b.textContent === cat)); }
  }
  for (const c of cats) { const b = el('button', '', c); b.type = 'button'; b.onclick = () => { cat = last = c; draw(); }; nav.append(b); } if (matchMedia('(pointer:coarse)').matches) nav.firstChild.setAttribute('autofocus', ''); // no keyboard over the list
  q.oninput = draw; q.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (q.value.trim()) grid.querySelector('.temp')?.click(); } else if (e.key === 'ArrowDown') { e.preventDefault(); grid.querySelector('.temp')?.focus(); } };
  grid.onkeydown = (e) => { const l = [...grid.querySelectorAll('.temp')], i = l.indexOf(e.target); if (i < 0) return; const per = l.filter((b) => b.parentNode.offsetTop === l[0].parentNode.offsetTop).length, to = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - per, ArrowDown: i + per, Home: 0, End: l.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); if (to < 0 && e.key === 'ArrowUp') q.focus(); else l[to]?.focus(); };
  if (start) { const l = el('label', 'pstart'), i = el('input'); i.type = 'checkbox'; i.checked = start.on; i.onchange = () => start.set(i.checked); l.append(i, el('span', '', 'Show this on every new board')); foot.append(l); }
  main.append(q, grid, none); wrap.append(nav, main); const d = S.dialog({ title, body: start ? [wrap, foot] : [wrap], wide: true, quick: true }); d.el.classList.add('pickbox'); draw(); d.fresh = (l) => { mine = l; draw(); }; d.done.then(() => { seen.disconnect(); shown = []; }); return d;
}
