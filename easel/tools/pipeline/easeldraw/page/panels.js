// The right side: colours, palette, ramps, layers. Also the small parts that the frame row shares with it. Needs model.js.
//
// Nothing here keeps a copy of the drawing: everything shown comes from ed.state and ui, and every change goes through ed.change().
// What is shown is compared with what should be shown, so an update that changes nothing costs next to nothing.
import { MAX_LAYERS, MAX_RAMP, Refused, addColours, addLayer, addRamp, between, changedAreas, compose, duplicateLayer, findColour, fitToPalette, mergeDown,
  moveLayer, removeLayer, removeRamp, replaceColour, setColour, setLayer, setPalette, usedColours } from './model.js';

// ---------------------------------------------------------------- small parts
/* Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather, MIT License,
   Copyright (c) Cole Bemis), unchanged shapes on a 24 x 24 field */
const ICONS = {
  down: 'm6 9l6 6l6-6',
  next: 'm9 18l6-6l-6-6',
  back: 'm15 18l-6-6l6-6',
  eye: 'M2.062 12.348a1 1 0 0 1 0-.696a10.75 10.75 0 0 1 19.876 0a1 1 0 0 1 0 .696a10.75 10.75 0 0 1-19.876 0M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  eyeoff: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575a1 1 0 0 1 0 .696a10.8 10.8 0 0 1-1.444 2.49m-6.41-.679a3 3 0 0 1-4.242-4.242M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151a1 1 0 0 1 0-.696a10.75 10.75 0 0 1 4.446-5.143M2 2l20 20',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-7a2 2 0 0 1 2 -2zM7 11V7a5 5 0 0 1 10 0v4',
  unlock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-7a2 2 0 0 1 2 -2zM7 11V7a5 5 0 0 1 9.9-1',
  clear: 'M13.77 3.043a34 34 0 0 0-3.54 0m3.541 17.913a33 33 0 0 1-3.541.001m9.95-3.217c-.51 1.15-1.29 1.93-2.439 2.44M20.18 6.259c-.51-1.148-1.291-1.929-2.44-2.438m3.217 6.409a33 33 0 0 1 0 3.54M3.043 10.23a34 34 0 0 0 .001 3.541m3.216 6.408c-1.15-.508-1.93-1.29-2.44-2.438M6.26 3.82c-1.149.51-1.93 1.291-2.44 2.44',
  more: 'M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M4 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  plus: 'M5 12h14m-7-7v14',
  play: 'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z',
  pause: 'M15 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1zM6 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z',
  stop: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z',
  trash: 'M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  copy: 'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2zM4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2',
  merge: 'M12 17V3m-6 8l6 6l6-6m1 10H5',
  ghost: 'M15 10v1m-7.472 9.472a1.6 1.6 0 0 1 2.277 0l1.057 1.056a1.6 1.6 0 0 0 2.276 0l1.057-1.056a1.6 1.6 0 0 1 2.277 0l1.114 1.114a1.4 1.4 0 0 0 2.414-1V10a8 8 0 0 0-16 0v10.586a1.4 1.4 0 0 0 2.414 1zM9 10v1',
  swap: 'M8 3L4 7l4 4M4 7h16m-4 14l4-4l-4-4m4 4H4',
  right: 'M5 12h14m-7-7l7 7l-7 7',
  left: 'm12 19l-7-7l7-7m7 7H5',
  check: 'M20 6L9 17l-5-5',
};
const SVG = 'http://www.w3.org/2000/svg';
export function icon(name) {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['class', 'dr-ic'], ['aria-hidden', 'true']]) s.setAttribute(k, v);
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  s.name = name;
  return s;
}
const swapIcon = (button, name) => { if (button.firstChild.name !== name) button.firstChild.replaceWith(icon(name)); };

/** An element. on: {event: function}; true is an attribute without a value, false and null are none. */
export function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'on') for (const [e, f] of Object.entries(v)) n.addEventListener(e, f); else put(n, k, v === true ? '' : v === false ? null : v);
  n.append(...kids.filter(k => k !== null));
  return n;
}
/** Set an attribute (null: none), a class or a text only when it differs, so that nothing is laid out again for nothing. */
export const put = (n, k, v) => { if (v === null || v === undefined) { if (n.hasAttribute(k)) n.removeAttribute(k); } else if (n.getAttribute(k) !== String(v)) n.setAttribute(k, v); };
export const mark = (n, c, on) => { if (n.classList.contains(c) !== !!on) n.classList.toggle(c, !!on); };
export const write = (n, t) => { if (n.textContent !== t) n.textContent = t; };
/** A button with an icon. Its name is its tooltip; a key goes in brackets behind it. */
export const iconButton = (name, label, on, { key = '', cls = '' } = {}) =>
  h('button', { type: 'button', class: `dr-ib ${cls}`, 'aria-label': label, title: key ? `${label} (${key})` : label, 'data-key': key || null, on: { click: on } }, icon(name));
export const textButton = (text, on, cls = '') => h('button', { type: 'button', class: `dr-btn ${cls}`, on: { click: on } }, text);
/** Off, and why. The button stays in reach: pressing it says the reason (see pressed). */
export function able(button, reason, label = button.getAttribute('aria-label') ?? button.textContent) {
  put(button, 'aria-disabled', reason ? 'true' : null);
  put(button, 'title', reason || (button.dataset.key ? `${label} (${button.dataset.key})` : label));
}
/** Do it; what the drawing refuses is said. */
export function attempt(ui, f) {
  try { return f(); } catch (e) { if (!(e instanceof Refused)) throw e; ui.say(e.message); return false; }
}
export const many = (n, one, more = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;

/** A right-click, or a long press of a finger. The menu key of the keyboard brings this event too, but each part hears that key itself. */
export const onMenu = (node, f) => node.addEventListener('contextmenu', e => { e.preventDefault(); if (e.button >= 0) f(e); });

/** The mouse leaves the focus where it was, so that the keys go on belonging to the canvas. A field that is being written in is done. */
export function keepFocus(box) {
  box.addEventListener('mousedown', e => {
    if (e.target.closest('input')) return;
    if (document.activeElement?.matches('input') && !e.defaultPrevented) document.activeElement.blur();
    e.preventDefault();
  });
  // a focused control has its own keys; the editor's shortcuts must not get them too
  box.addEventListener('keydown', e => { if (e.target.matches('input') || e.target.matches('button') && (e.key === ' ' || e.key === 'Enter')) e.stopPropagation(); });
}

/** Dragging with mouse or pen. begin(e) gives {move(e), drop(), stop()} or null once the pointer has gone 4 pixels; Escape calls it off.
 *  A finger scrolls instead. The click that ends a drag is not one. */
export function dragging(node, begin) {
  node.addEventListener('pointerdown', e => {
    if (e.button || e.pointerType === 'touch') return;
    let d = null, over = false;                // over: called off, the button is still down
    const move = m => {
      if (m.pointerId !== e.pointerId || over) return;
      if (!d) {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return;
        d = begin(e);
        if (!d) { end(); return; }
      }
      d.move(m);
    };
    const end = () => {
      for (const [k, f] of all) removeEventListener(k, f, true);
      d?.stop();
      d = null;
    };
    const up = m => {
      if (m.pointerId !== e.pointerId) return;
      const was = d;
      end();
      if (!was && !over) return;
      const no = c => { c.stopPropagation(); c.preventDefault(); };
      addEventListener('click', no, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', no, true));
      was?.drop();
    };
    const key = k => { if (k.key === 'Escape' && d) { k.preventDefault(); k.stopPropagation(); d.stop(); d = null; over = true; } };
    const all = [['pointermove', move], ['pointerup', up], ['pointercancel', end], ['keydown', key]];
    for (const [k, f] of all) addEventListener(k, f, true);
  });
}

let open = null;
/** A small box with fields beside `at` (an element or a place {x, y}). Escape or a press outside closes it. body: a form; its submit is
 *  the main button. Only one is open at a time. */
export function popover(at, title, body, { cls = '', onClose = null } = {}) {
  open?.close();
  const back = document.activeElement, node = h('div', { class: `dr-pop ${cls}`, role: 'dialog', 'aria-label': title }, h('h4', {}, title), body);
  const close = () => {
    if (open !== me) return;
    open = null;
    removeEventListener('pointerdown', outside, true);
    const had = node.contains(document.activeElement);
    node.remove();
    if (had && back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
    onClose?.();
  };
  const outside = e => { if (!node.contains(e.target)) close(); };
  const me = open = { node, close };
  node.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      const all = [...node.querySelectorAll('input,button,[tabindex="0"]')].filter(n => n.tabIndex >= 0 && n.offsetParent), i = all.indexOf(document.activeElement);
      e.preventDefault();
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
    }
    e.stopPropagation();
  });
  document.body.append(node);
  const r = at.getBoundingClientRect?.() ?? { left: at.x, right: at.x, top: at.y, bottom: at.y }, w = node.offsetWidth, tall = node.offsetHeight;
  node.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left))}px`;
  node.style.top = `${r.bottom + 6 + tall <= innerHeight - 8 ? r.bottom + 6 : Math.max(8, Math.min(r.top - 6 - tall, innerHeight - tall - 8))}px`;
  addEventListener('pointerdown', outside, true);
  const first = node.querySelector('input,[tabindex="0"]');
  first?.focus({ preventScroll: true });
  first?.select?.();
  return me;
}
export const closePopover = () => open?.close();

/** A few choices side by side, one of them on. list: [[text, value], ...] */
export function choices(label, list, value, on) {
  const buttons = list.map(([text, v]) => h('button', { type: 'button', role: 'radio', on: { click: () => { set(v); on(v); } } }, text));
  const set = v => { value = v; list.forEach(([, x], i) => { put(buttons[i], 'aria-checked', x === v); buttons[i].tabIndex = x === v ? 0 : -1; }); };
  set(value);
  const node = h('div', { class: 'dr-seg', role: 'radiogroup', 'aria-label': label, on: { keydown: e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    const i = (buttons.findIndex(b => b.tabIndex === 0) + d + list.length) % list.length;
    e.preventDefault(); e.stopPropagation();
    buttons[i].focus(); buttons[i].click();
  } } }, ...buttons);
  return { node, set, get value() { return value; } };
}

/** What was chosen about the panels. ui.kept {get(name) -> text or null, set(name, text)} keeps it from one start to the next. */
const kept = new WeakMap();
export function choice(ui, name, first) {
  if (!kept.has(ui)) kept.set(ui, JSON.parse(ui.kept?.get('draw') ?? '{}'));
  return kept.get(ui)[name] ?? first;
}
export function setChoice(ui, name, value) {
  choice(ui, name);
  kept.get(ui)[name] = value;
  ui.kept?.set('draw', JSON.stringify(kept.get(ui)));
}

/** A panel that folds. extra: what stands at the right of its head. */
export function panel(ui, name, title, extra, ...kids) {
  const id = `dr-panel-${name}`, body = h('div', { class: 'dr-body', id }, ...kids);
  const fold = h('button', { type: 'button', class: 'dr-fold', 'aria-controls': id, on: { click: () => set(!is(), true) } }, icon('down'), title);
  const node = h('section', { class: `dr-panel dr-${name}`, 'aria-label': title }, h('div', { class: 'dr-head' }, h('h3', {}, fold), ...extra), body);
  const is = () => fold.getAttribute('aria-expanded') === 'true', told = new Set();
  const set = (on, keep = false) => {
    put(fold, 'aria-expanded', on);
    body.hidden = !on;
    mark(node, 'dr-folded', !on);
    if (keep) setChoice(ui, me.key(), on);
    for (const f of told) f(on);
  };
  const me = { node, body, set, key: () => `open-${name}`, get open() { return is(); }, onFold: f => told.add(f) };
  set(choice(ui, me.key(), true));
  return me;
}

/** Work in small bites, a few milliseconds in each picture of the screen, and none while a stroke is drawn.
 *  step(until) works until that time and says whether something is left. */
export class Bites {
  constructor(ed, step, ms = 3) { Object.assign(this, { ed, step, ms, at: 0 }); this.run = this.run.bind(this); }
  wake() { this.at ||= requestAnimationFrame(this.run); }
  run() { this.at = 0; if (this.ed.work || this.step(performance.now() + this.ms)) this.wake(); }
  stop() { cancelAnimationFrame(this.at); this.at = 0; }
}

// ---------------------------------------------------------------- small pictures
/** One frame of a State (or one layer of it) as a State of its own. Cheap, and it keeps nothing else alive. */
export const slice = (s, frame, layer = null) => ({ w: s.w, h: s.h, tw: s.tw, th: s.th, colours: s.colours,
  layers: (layer === null ? s.layers : [s.layers[layer]]).map(l => ({ show: layer !== null || l.show, cels: [l.cels[frame]] })) });

let scratch = new Uint32Array(0), sums = new Float64Array(0);
/** An area of a picture, made smaller: each point is the mean of the pixels it stands for. Writes into out (bw wide, bh high, for the whole
 *  picture) and returns the part it wrote, {x, y, w, h}. */
export function shrink(s, frame, area, out, bw, bh) {
  const from = (v, n, all) => Math.ceil((v + 1) * n / all) - 1, start = (i, n, all) => Math.floor(i * all / n);
  const x0 = from(area.x, bw, s.w), x1 = from(area.x + area.w - 1, bw, s.w) + 1, y0 = from(area.y, bh, s.h), y1 = from(area.y + area.h - 1, bh, s.h) + 1;
  const sx = start(x0, bw, s.w), sy = start(y0, bh, s.h), w = start(x1, bw, s.w) - sx, high = start(y1, bh, s.h) - sy, part = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (bw === s.w && bh === s.h) { compose(s, frame, sx, sy, w, high, out.subarray(y0 * bw + x0), bw); return part; }
  if (scratch.length < w * high) scratch = new Uint32Array(w * high);
  if (sums.length < part.w * 4) sums = new Float64Array(part.w * 4);
  compose(s, frame, sx, sy, w, high, scratch, w);
  const ends = Int32Array.from({ length: part.w }, (_, i) => start(x0 + i + 1, bw, s.w) - sx);
  for (let j = y0, row = 0; j < y1; j++) {
    const end = start(j + 1, bh, s.h) - sy, rows = end - row;
    sums.fill(0);
    for (; row < end; row++) for (let i = 0, x = 0, at = row * w, k = 0; i < part.w; i++, k += 4) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const stop = ends[i]; x < stop; x++, at++) {
        const c = scratch[at], v = c >>> 24;
        if (v) { a += v; r += (c & 255) * v; g += (c >>> 8 & 255) * v; b += (c >>> 16 & 255) * v; }
      }
      sums[k] += r; sums[k + 1] += g; sums[k + 2] += b; sums[k + 3] += a;
    }
    for (let i = 0, o = j * bw + x0, k = 0, x = 0; i < part.w; i++, o++, k += 4) {
      const a = sums[k + 3];
      out[o] = a ? (Math.round(a / (rows * (ends[i] - x))) << 24 | Math.round(sums[k + 2] / a) << 16 | Math.round(sums[k + 1] / a) << 8 | Math.round(sums[k] / a)) >>> 0 : 0;
      x = ends[i];
    }
  }
  return part;
}

/** A canvas with a small picture that is drawn again only where something changed, strip by strip. */
/** How many times as large a picture is shown that has to fit: as often as it goes in, in whole points of the screen, so that its edges stay
 *  hard; one that is larger than its room is shrunk to fit. In CSS pixels for one pixel. */
export function wholeScale(w, h, boxW, boxH, dpr = devicePixelRatio) {
  const k = Math.min(boxW * dpr / w, boxH * dpr / h);
  return (k >= 1 ? Math.floor(k + 1e-6) : k) / dpr;
}
export class Picture {
  /** boxW, boxH: the room for it on the screen. */
  constructor(boxW, boxH) { Object.assign(this, { boxW, boxH, seen: null, todo: [], image: null, drawn: 0 }); this.canvas = h('canvas', { class: 'dr-pic', 'aria-hidden': 'true' }); }

  /** What it has to show: a slice. Nothing is drawn yet. again: everything, whatever was there. Returns true when there is something to draw. */
  show(s, again = false) {
    const k = Math.min(1, wholeScale(s.w, s.h, this.boxW, this.boxH) * devicePixelRatio), bw = Math.max(1, Math.round(s.w * k)), bh = Math.max(1, Math.round(s.h * k));
    const fresh = !this.image || this.image.width !== bw || this.image.height !== bh || !this.seen;
    if (fresh) {
      Object.assign(this.canvas, { width: bw, height: bh });
      this.image = new ImageData(bw, bh);
      this.out = new Uint32Array(this.image.data.buffer);
    }
    const big = wholeScale(s.w, s.h, this.boxW, this.boxH), size = `${Math.max(1, s.w * big)}px ${Math.max(1, s.h * big)}px`;
    if (this.size !== size) { this.size = size; [this.canvas.style.width, this.canvas.style.height] = size.split(' '); }
    const areas = fresh || again ? [{ x: 0, y: 0, w: s.w, h: s.h }] : changedAreas(this.seen, s, 0);
    this.seen = s;
    if (areas.length === 1 && areas[0].w * areas[0].h === s.w * s.h) {
      this.todo = [];
      for (let y = 0; y < s.h; y += 64) this.todo.push({ x: 0, y, w: s.w, h: Math.min(64, s.h - y) });
    } else for (const a of areas) if (!this.todo.some(t => t.x <= a.x && t.y === a.y && t.w >= a.w)) this.todo.push(a);
    return this.todo.length > 0;
  }
  /** The colour table got longer or shorter, but nothing that is shown changed its colour. */
  grew(from, to) { if (this.seen?.colours === from) this.seen = { ...this.seen, colours: to }; }
  get ready() { return !!this.seen && !this.todo.length; }

  /** Draw until that time, at least one strip. Returns true when it is done. */
  draw(until) {
    if (!this.todo.length) return true;
    this.pen ??= this.canvas.getContext('2d');
    do {
      const p = shrink(this.seen, 0, this.todo.pop(), this.out, this.image.width, this.image.height);
      this.pen.putImageData(this.image, 0, 0, p.x, p.y, p.w, p.h);
    } while (this.todo.length && performance.now() < until);
    if (!this.todo.length) this.drawn++;
    return !this.todo.length;
  }
}
/** True when one table of colours is the other one with more at its end (added, or taken away by undo): then no colour that is still in use
 *  looks different. */
export const grownFrom = (a, b) => { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return a !== b; };

// ---------------------------------------------------------------- colours
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const hex = ([r, g, b]) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
/** What somebody wrote in the field: #rrggbb, rrggbb or #rgb -> [r, g, b], or null. */
export function fromHex(s) {
  const m = s.trim().replace(/^#/, '').match(/^(?:([0-9a-f]{6})|([0-9a-f]{3}))$/i);
  if (!m) return null;
  const t = m[1] ?? [...m[2]].map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(t.slice(i, i + 2), 16));
}
/** hue 0 to 360, strength and brightness 0 to 1 */
export function toHsv([r, g, b]) {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const hue = !d ? 0 : max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue % 6 * 60, max ? d / max : 0, max / 255];
}
export function fromHsv([hue, s, v]) {
  return [5, 3, 1].map(n => { const k = (n + hue / 60) % 6; return Math.round(255 * (v - v * s * clamp(Math.min(k, 4 - k), 0, 1))); });
}
/** A plain word for a colour, for those who hear it or can't tell it apart. */
export function colourName(c) {
  const [hue, s, v] = toHsv(c);
  if (v < 0.12) return 'black';
  if (s < 0.1) return v > 0.94 ? 'white' : v > 0.66 ? 'light grey' : v > 0.35 ? 'grey' : 'dark grey';
  const warm = hue >= 15 && hue < 45, name = warm && v < 0.62 ? 'brown' : ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'red'][[15, 45, 70, 165, 195, 255, 290, 345, 361].findIndex(e => hue < e)];
  return (v < 0.4 ? 'dark ' : s < 0.45 && v > 0.7 ? 'light ' : '') + name;
}
const css = c => c ? `rgb(${c[0]} ${c[1]} ${c[2]} / ${(c[3] ?? 255) / 255})` : 'transparent';
/** Black or white, whichever is easier to read on it (always at least 4.5 : 1). */
export function inkOn([r, g, b]) {
  const l = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  return 0.2126 * l(r) + 0.7152 * l(g) + 0.0722 * l(b) > 0.179 ? '#000' : '#fff';
}
const shade = (n, c) => { const v = css(c); if (n.shade !== v) { n.shade = v; n.style.setProperty('--c', v); n.style.color = c ? inkOn(c) : ''; } };
const same = (a, b) => String(a || 0) === String(b || 0);
/** An entry as the tools take it: [r, g, b] (with alpha when it is half transparent), or 0 for transparent. */
const asColour = (s, n) => n ? s.colours[n][3] === 255 ? s.colours[n].slice(0, 3) : s.colours[n] : 0;
const entryText = (s, n) => n ? `Colour ${n}, ${colourName(s.colours[n])}, ${hex(s.colours[n])}${s.colours[n][3] < 255 ? ', half transparent' : ''}` : 'Transparent: erases';

/** Square for strength and brightness, bar for hue, field for #rrggbb. on(rgb) at every move. */
function picker(ui, on) {
  let hsv = [0, 0, 0], rgb = [0, 0, 0], typed = false;         // typed: the field says something that was not taken yet
  const dot = h('i'), notch = h('i');
  const square = h('div', { class: 'dr-sv', role: 'slider', tabindex: '0', 'aria-label': 'Strength and brightness', 'aria-valuemin': 0, 'aria-valuemax': 100 }, dot);
  const bar = h('div', { class: 'dr-hue', role: 'slider', tabindex: '0', 'aria-label': 'Hue', 'aria-valuemin': 0, 'aria-valuemax': 359 }, notch);
  const field = h('input', { class: 'dr-field dr-hex', 'aria-label': 'Colour as #rrggbb', maxlength: 7, spellcheck: 'false', autocomplete: 'off' });
  const show = () => {
    const [u, s, v] = hsv;
    square.style.setProperty('--hue', css(fromHsv([u, 1, 1])));
    dot.style.left = `${s * 100}%`; dot.style.top = `${(1 - v) * 100}%`; dot.style.background = css(rgb);
    notch.style.left = `${u / 3.6}%`;
    put(square, 'aria-valuenow', Math.round(s * 100)); put(square, 'aria-valuetext', `Strength ${Math.round(s * 100)} %, brightness ${Math.round(v * 100)} %`);
    put(bar, 'aria-valuenow', Math.round(u) % 360); put(bar, 'aria-valuetext', `${Math.round(u) % 360} degrees, ${colourName(fromHsv([u, 1, 1]))}`);
    if (!typed) { field.value = hex(rgb); put(field, 'aria-invalid', null); }
  };
  const go = next => { hsv = [clamp(next[0], 0, 360), clamp(next[1], 0, 1), clamp(next[2], 0, 1)]; rgb = fromHsv(hsv); typed = false; show(); on(rgb); };
  const slide = (node, at) => node.addEventListener('pointerdown', e => {
    if (e.button) return;
    const r = node.getBoundingClientRect(), move = m => at((m.clientX - r.left) / r.width, (m.clientY - r.top) / r.height), end = () => node.removeEventListener('pointermove', move);
    node.setPointerCapture(e.pointerId);
    node.addEventListener('pointermove', move);
    for (const k of ['pointerup', 'pointercancel']) node.addEventListener(k, end, { once: true });
    move(e);
  });
  slide(square, (x, y) => go([hsv[0], x, 1 - y]));
  slide(bar, x => go([clamp(x, 0, 1) * 360, hsv[1], hsv[2]]));
  const keys = (node, f) => node.addEventListener('keydown', e => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (d) { e.preventDefault(); e.stopPropagation(); f(d[0] * (e.shiftKey ? 10 : 1), d[1] * (e.shiftKey ? 10 : 1)); }
  });
  keys(square, (x, y) => go([hsv[0], hsv[1] + x / 100, hsv[2] + y / 100]));
  keys(bar, (x, y) => go([(hsv[0] + x + y + 360) % 360, hsv[1], hsv[2]]));
  const take = () => {
    if (!typed) return true;
    const c = fromHex(field.value);
    put(field, 'aria-invalid', c ? null : 'true');
    if (c) typed = false;
    if (c && !same(c, rgb)) { set(c); on(c); }
    return !!c;
  };
  field.addEventListener('input', () => { typed = true; if (fromHex(field.value)) put(field, 'aria-invalid', null); });
  field.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !take()) { e.preventDefault(); ui.say('Write a colour as #rrggbb, for example #3c50dc.'); }
    if (e.key === 'Escape' && typed) { e.preventDefault(); e.stopPropagation(); typed = false; show(); field.select(); }
  });
  field.addEventListener('blur', () => { take(); typed = false; show(); });
  /** From outside. Hue and strength stay where they are when the new colour does not say them (grey, black). */
  const set = c => {
    if (same(c, rgb)) { show(); return; }
    const [u, s, v] = toHsv(c);
    rgb = c.slice(0, 3);
    hsv = [s ? u : hsv[0], v ? s : hsv[1], v];
    show();
  };
  show();
  return { nodes: [square, h('div', { class: 'dr-pickrow' }, bar, field)], set, get rgb() { return rgb; } };
}

const PITCH = 28;
let count = 0;
/** Numbered squares of colours, as many as there are: only those in sight are in the page. row: all in one line.
 *  tell: {pick(number, how: one range add), menu(number, x, y), edit(number), move(numbers, place) or null, picked() -> Set, state()} */
class Squares {
  constructor(label, tell, { row = false } = {}) {
    Object.assign(this, { tell, row, list: [], cells: new Map(), at: 0, cols: 1, rows: 1, id: `dr-sq${++count}-` });
    this.room = h('div', { class: 'dr-room' });
    this.line = h('div', { class: 'dr-drop', hidden: true });
    this.node = h('div', { class: `dr-squares${row ? ' dr-onerow' : ''}`, role: 'listbox', tabindex: '0', 'aria-label': label, 'aria-multiselectable': 'true' }, this.room);
    this.room.append(this.line);
    // Squares that need another height get it in the next picture of the screen: an observer that changes what it observes runs in a loop.
    this.watch = new ResizeObserver(([e]) => { this.size = [e.contentRect.width, e.contentRect.height]; if (this.fits()) this.draw(); else this.asked ||= requestAnimationFrame(() => this.draw()); });
    this.watch.observe(this.node);
    this.size = [0, 0];
    this.node.addEventListener('scroll', () => this.draw(), { passive: true });
    this.node.addEventListener('wheel', e => { if (row && !e.shiftKey && e.deltaY) { this.node.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.node.addEventListener('click', e => { const i = this.hit(e); if (i >= 0) { this.at = i; tell.pick(this.list[i], e.shiftKey ? 'range' : e.ctrlKey ? 'add' : 'one'); } });
    this.node.addEventListener('dblclick', e => { const i = this.hit(e); if (i >= 0 && this.list[i]) tell.edit(this.list[i], this.cells.get(i)); });
    onMenu(this.node, e => { const i = this.hit(e); if (i >= 0) { this.at = i; tell.menu(this.list[i], e.clientX, e.clientY); } });
    this.node.addEventListener('keydown', e => this.key(e));
    if (tell.move) dragging(this.node, e => this.drag(e));
  }
  destroy() { this.watch.disconnect(); cancelAnimationFrame(this.asked); this.node.remove(); }
  /** Measure and draw at once, so that they have their height in the first picture of the screen. A second time when a scroll bar took room. */
  look() {
    for (let i = 0; i < 2; i++) {
      const was = this.size, now = [this.node.clientWidth, this.node.clientHeight];
      if (i && now[0] === was[0] && now[1] === was[1]) return;
      this.size = now;
      this.draw();
    }
  }
  /** How many squares lie beside each other in this width, and how high and wide all of them are. */
  plan() {
    const n = this.list.length, cols = this.row ? Math.max(1, n) : Math.max(1, Math.floor((this.size[0] + 2) / PITCH)), rows = Math.ceil(n / cols);
    return { cols, rows, tall: `${Math.max(0, rows * PITCH - 2)}px`, wide: this.row ? `${n * PITCH - 2}px` : '' };
  }
  fits() { const { tall, wide } = this.plan(), { style } = this.room; return !this.size[0] || style.height === tall && style.width === wide; }
  place(i) { return this.row ? [i * PITCH, 0] : [i % this.cols * PITCH, Math.floor(i / this.cols) * PITCH]; }
  /** The square under the pointer, or -1. gap: the gap between two squares nearest to it. */
  hit(e, gap = false) {
    const r = this.node.getBoundingClientRect(), x = e.clientX - r.left + this.node.scrollLeft, y = e.clientY - r.top + this.node.scrollTop;
    const c = clamp(Math.floor((x + (gap ? PITCH / 2 : 0)) / PITCH), 0, this.row ? Infinity : this.cols - (gap ? 0 : 1)), i = (this.row ? 0 : Math.floor(y / PITCH)) * this.cols + c;
    return gap ? clamp(i, 0, this.list.length) : i < this.list.length && x - c * PITCH < PITCH && x >= 0 && y >= 0 ? i : -1;
  }
  show(list, colours, force) {
    if (list === this.list && colours === this.colours && !force) return;
    Object.assign(this, { list, colours });
    this.at = clamp(this.at, 0, Math.max(0, list.length - 1));
    if (!this.size[0] && list.length) this.look(); else this.draw();
  }
  draw() {
    cancelAnimationFrame(this.asked); this.asked = 0;
    const [w, high] = this.size, n = this.list.length;
    if (!w) return;
    const { cols, rows, tall, wide } = this.plan();
    Object.assign(this, { cols, rows });
    if (this.room.style.height !== tall) this.room.style.height = tall;
    if (this.room.style.width !== wide) this.room.style.width = wide;
    const [a, b] = this.row ? [Math.floor(this.node.scrollLeft / PITCH), Math.ceil((this.node.scrollLeft + w) / PITCH)]
      : [Math.floor(this.node.scrollTop / PITCH) * this.cols, Math.ceil((this.node.scrollTop + high) / PITCH) * this.cols];
    for (const [i, c] of this.cells) if (i < a || i >= Math.min(b, n)) { c.remove(); this.cells.delete(i); }
    const s = this.tell.state(), picked = this.tell.picked(), [one, two] = this.tell.current?.() ?? [];
    for (let i = a; i < Math.min(b, n); i++) {
      let c = this.cells.get(i);
      if (!c) { this.cells.set(i, c = h('div', { class: 'dr-sq', role: 'option', id: this.id + i }, h('span'))); this.room.append(c); }
      const k = this.list[i], [x, y] = this.place(i);
      if (c.x !== x || c.y !== y) { c.x = x; c.y = y; c.style.transform = `translate(${x}px,${y}px)`; }
      shade(c, k ? s.colours[k] : 0);
      write(c.firstChild, k < 1000 ? String(k) : '');
      const text = entryText(s, k) + (k === one ? '. L: the left mouse button draws with it' : '') + (k === two ? '. R: the right mouse button draws with it' : '');
      put(c, 'aria-label', text); put(c, 'title', text); put(c, 'aria-selected', picked.has(k));
      mark(c, 'dr-first', k === one); mark(c, 'dr-half', !k || s.colours[k][3] < 255); mark(c, 'dr-second', k === two); mark(c, 'dr-at', i === this.at);
    }
    put(this.node, 'aria-activedescendant', this.cells.has(this.at) ? this.id + this.at : null);
  }
  /** Bring a square into sight. */
  reveal(i) {
    const [x, y] = this.place(i), n = this.node, [w, high] = this.size;
    if (this.row) { if (x < n.scrollLeft) n.scrollLeft = x; else if (x + PITCH > n.scrollLeft + w) n.scrollLeft = x + PITCH - w; }
    else if (y < n.scrollTop) n.scrollTop = y; else if (y + PITCH - 2 > n.scrollTop + high) n.scrollTop = y + PITCH - 2 - high;
  }
  key(e) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -this.cols, ArrowDown: this.cols, Home: -Infinity, End: Infinity }[e.key], n = this.list[this.at], { tell } = this;
    if (!this.list.length || e.ctrlKey && e.key !== ' ') return;
    if (step && e.altKey) { if (tell.move && n && Math.abs(step) < Infinity) { const to = clamp(this.at + step, 1, this.list.length - 1); tell.move([n], to > this.at ? to + 1 : to); this.at = to; } }
    else if (step) this.at = clamp(Math.abs(step) < Infinity && !this.list[this.at + step] && this.at + step !== 0 ? this.at : this.at + step, 0, this.list.length - 1);
    else if (e.key === ' ' || e.key === 'Enter') tell.pick(n, e.shiftKey ? 'range' : e.ctrlKey ? 'add' : 'one');
    else if (e.key === 'F2' && n) tell.edit(n, this.cells.get(this.at));
    else if (e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey) { const r = (this.cells.get(this.at) ?? this.node).getBoundingClientRect(); tell.menu(n, r.left, r.bottom); }
    else return;
    e.preventDefault(); e.stopPropagation();
    this.reveal(this.at);
    this.draw();
  }
  drag(e) {
    const i = this.hit(e), n = this.list[i];
    if (!n) return null;
    const picked = this.tell.picked(), all = picked.has(n) ? this.list.filter(k => k && picked.has(k)) : [n];
    let to = null;
    return {
      move: m => {
        to = Math.max(1, this.hit(m, true));
        const end = !this.row && to && to % this.cols === 0 && m.clientX - this.node.getBoundingClientRect().left > PITCH, [x, y] = end ? this.place(to - 1) : this.place(to);
        this.line.style.transform = `translate(${x + (end ? PITCH : 0) - 2}px,${y}px)`;
        this.line.hidden = false;
      },
      drop: () => { if (to !== null) this.tell.move(all, to); },
      stop: () => { this.line.hidden = true; },
    };
  }
}

/** Which colours are used where. Large drawings are looked through in small bites, and each cel only once. */
class Used {
  constructor() { this.cels = new WeakMap(); this.timer = 0; this.waiting = []; }
  /** f() when everything of this State is known. Only the last State asked for counts. */
  ask(state, f) {
    if (this.state !== state) { this.state = state; this.list = [...new Set(state.layers.flatMap(l => l.cels))].filter(c => c && !this.cels.has(c)); }
    this.waiting.push([state, f]);
    this.timer ||= requestIdleCallback(t => this.go(t), { timeout: 400 });
  }
  go(t) {
    this.timer = 0;
    const until = performance.now() + clamp(t.timeRemaining(), 2, 6);
    while (this.list.length && performance.now() < until) { const c = this.list.pop(); this.cels.set(c, usedColours({ layers: [{ cels: [c] }] })); }
    if (this.list.length) { this.timer = requestIdleCallback(x => this.go(x), { timeout: 400 }); return; }
    const all = this.waiting;
    this.waiting = [];
    for (const [s, f] of all) if (s === this.state) f();
  }
  stop() { cancelIdleCallback(this.timer); this.waiting = []; }
  /** After ask(): in how many frames colour n is, and the used ones outside of the palette. */
  frames(s, n) { return s.frames.filter((_, f) => s.layers.some(l => l.cels[f] && this.cels.get(l.cels[f]).has(n))).length; }
  also(s) {
    const own = new Set(s.palette), out = new Set();
    for (const c of new Set(s.layers.flatMap(l => l.cels))) if (c) for (const n of this.cels.get(c)) if (!own.has(n)) out.add(n);
    return [...out].sort((a, b) => a - b);
  }
}

const shared = new WeakMap();
/** What the panel and the one-line palette have in common: the chosen squares, which of the two colours is set, all actions. */
function colourTools(ed, ui) {
  if (shared.get(ui)?.ed === ed) return shared.get(ui);
  const me = { ed, slot: 0, picked: new Set(), from: 0, also: [], used: new Used(), parts: new Set(), entry: [null, null] };
  shared.set(ui, me);
  const s = () => ed.state, tell = () => { for (const f of me.parts) f(); };
  me.tell = () => { tell(); ui.changed(); };
  me.set = (slot, c, n = null) => { ui.colour[slot] = c; me.entry[slot] = n; me.tell(); };
  /** The entries that are the first and the second colour now. */
  me.current = () => [0, 1].map(k => {
    const c = ui.colour[k], n = me.entry[k];
    if (!c) return 0;
    if (n && s().colours[n] && same(asColour(s(), n), c)) return n;
    return s().palette.find(i => i && same(asColour(s(), i), c)) ?? findColour(s(), c);
  });
  me.pick = (n, how) => {
    const all = [...s().palette, ...me.also];
    if (how === 'range') { const a = all.indexOf(me.from), b = all.indexOf(n); me.picked = new Set(all.slice(Math.min(a, b), Math.max(a, b) + 1).filter(k => k)); }
    else if (how === 'add') { if (n && !me.picked.delete(n)) me.picked.add(n); me.from = n; }
    else { me.picked = new Set(n ? [n] : []); me.from = n; me.set(me.slot, asColour(s(), n), n); return; }
    me.tell();
  };
  me.order = () => [...s().palette, ...me.also].filter(n => me.picked.has(n));
  me.move = (list, to) => attempt(ui, () => ed.change('Move colours', t => { const p = t.palette, own = new Set(list); return setPalette(t, [...p.slice(0, to).filter(n => !own.has(n)), ...list, ...p.slice(to).filter(n => !own.has(n))]); }));
  me.add = (c, label = 'Add a colour') => attempt(ui, () => ed.change(label, t => { const r = addColours(t, [c]); return r.state.palette.includes(r.numbers[0]) ? t : setPalette(r.state, [...r.state.palette, r.numbers[0]]); }));
  me.ramp = () => attempt(ui, () => { if (ed.change('Make a ramp', t => addRamp(t, me.order()))) { ui.ramp = s().ramps.at(-1); ui.say(`A ramp of ${many(ui.ramp.length, 'colour')}. Shade moves along it.`); me.tell(); } });
  const rampOff = () => me.picked.size < 2 ? 'Choose two or more squares first, with Shift or Ctrl' : me.picked.size > MAX_RAMP ? `A ramp has up to ${MAX_RAMP} colours` : '';
  const stepsOff = () => me.picked.size !== 2 ? 'Choose exactly two squares first, with Ctrl' : '';
  me.menu = (n, x, y) => {
    if (!me.picked.has(n)) { me.picked = new Set(n ? [n] : []); me.from = n; me.tell(); }
    const all = me.order(), inside = all.filter(k => s().palette.includes(k)), outside = all.filter(k => !s().palette.includes(k)), at = { x, y }, none = n ? '' : 'Transparent is always there';
    ui.menu(x, y, [
      [n ? `Colour ${n}, ${colourName(s().colours[n])}` : 'Transparent', () => {}, { off: 'This menu is for this colour' }],
      null,
      ['Draw with it: left button', () => me.set(0, asColour(s(), n), n), {}],
      ['Draw with it: right button', () => me.set(1, asColour(s(), n), n), {}],
      null,
      ['Edit this colour…', () => me.edit(n, at), { key: 'F2', off: none }],
      ['Replace it by another…', () => me.replace(at, n), { key: 'Shift+R', off: none }],
      null,
      ['Make a ramp', me.ramp, { off: rampOff() }],
      ['Steps between…', () => me.steps(at), { off: stepsOff() }],
      null,
      ...(outside.length ? [[outside.length > 1 ? `Put ${outside.length} colours in the palette` : 'Put it in the palette', () => attempt(ui, () => ed.change('Add to the palette', t => setPalette(t, [...t.palette, ...outside]))), {}]] : []),
      [inside.length > 1 ? `Take ${inside.length} colours out of the palette` : 'Take it out of the palette', () => attempt(ui, () => ed.change('Take out of the palette', t => setPalette(t, t.palette.filter(k => !inside.includes(k))))), { off: none || (inside.length ? '' : 'It isn’t in the palette') }],
    ]);
  };

  /** Edit an entry: all pixels with it change. */
  me.edit = (n, at) => {
    const was = s().colours[n], now = h('i', { class: 'dr-sq' }), old = h('i', { class: 'dr-sq' }), where = h('p', { role: 'status' }, 'Counting…'), p = picker(ui, c => shade(now, c));
    shade(old, was); shade(now, was);
    p.set(was);
    const form = h('form', { on: { submit: e => {
      e.preventDefault();
      box.close();
      if (same([...p.rgb, was[3]], was)) return;
      const first = me.current();
      attempt(ui, () => ed.change('Edit a colour', t => setColour(t, n, [...p.rgb, was[3]])));
      first.forEach((k, slot) => { if (k === n) { ui.colour[slot] = asColour(s(), n); me.entry[slot] = n; } });
      me.tell();
    } } }, ...p.nodes, h('div', { class: 'dr-beside' }, old, icon('right'), now), where, h('div', { class: 'dr-foot' }, textButton('Cancel', () => box.close()), h('button', { class: 'dr-btn dr-main', type: 'submit' }, 'Change')));
    const box = popover(at, `Edit colour ${n}`, form), state = s();
    me.used.ask(state, () => { const f = me.used.frames(state, n); write(where, f ? `Changes every pixel with this colour, in ${many(f, 'frame')}.` : 'No pixel has this colour yet.'); });
  };

  /** One colour for another, in this frame, the chosen ones or all. */
  me.replace = (at, n = me.current()[0]) => {
    // The new colour is null until one is chosen: nobody erases a colour without having said so.
    const pair = [n > 0 ? n : me.current().find(k => k > 0) ?? s().palette[1] ?? 0, null], all = [...new Set([...s().palette, ...me.also, pair[0]])];
    if (!pair[0]) { ui.say('There is no colour to replace yet.'); return; }
    let end = 1;
    const ends = ['from', 'to'].map((w, k) => h('button', { type: 'button', class: 'dr-sq dr-end', on: { click: () => { end = k; show(); } } }, h('span')));
    const list = new Squares('Colours', { state: s, picked: () => new Set(pair[end] === null ? [] : [pair[end]]), edit: () => {}, menu: () => {}, move: null, pick: k => { if (end || k) { pair[end] = k; show(); } } });
    const show = () => { ends.forEach((b, k) => { shade(b, pair[k] ? s().colours[pair[k]] : 0); write(b.firstChild, String(pair[k] ?? '')); mark(b, 'dr-none', pair[k] === null); put(b, 'aria-pressed', k === end); put(b, 'aria-label', `${k ? 'To' : 'From'}: ${pair[k] === null ? 'not chosen yet' : entryText(s(), pair[k])}`); put(b, 'title', `Choose the ${k ? 'new' : 'old'} colour below`); }); able(go, pair[1] === null ? 'Choose the new colour first' : ''); list.show(all, s().colours, true); };
    const where = choices('Where', [['This frame', 'one'], ...(ed.chosen.length > 1 ? [[many(ed.chosen.length, 'chosen', 'chosen'), 'chosen']] : []), ['All frames', 'all']], ed.chosen.length > 1 ? 'chosen' : 'all', () => {});
    const go = h('button', { class: 'dr-btn dr-main', type: 'submit' }, 'Replace'), form = h('form', { on: { submit: e => {
      e.preventDefault();
      const [a, b] = pair, frames = where.value === 'one' ? [ed.frame] : where.value === 'chosen' ? ed.chosen : s().frames.map((_, i) => i);
      box.close();
      attempt(ui, () => {
        const old = s(), done = ed.change('Replace a colour', t => replaceColour(t, a, b, frames));
        const hit = done ? s().frames.filter((_, f) => s().layers.some((l, k) => l.cels[f] !== old.layers[k].cels[f])).length : 0;
        ui.say(done ? `Replaced in ${many(hit, 'frame')}.` : 'That colour isn’t there, so nothing changed.');
      });
    } } }, h('div', { class: 'dr-beside' }, 'From', ends[0], icon('right'), 'to', ends[1]), list.node, where.node,
      s().layers.some(l => l.lock) ? h('p', {}, 'Locked layers stay as they are.') : null,
      h('div', { class: 'dr-foot' }, textButton('Cancel', () => box.close()), go));
    pressed(form, ui);
    const box = popover(at, 'Replace a colour', form, { onClose: () => list.destroy() });
    show();
  };

  /** The colours between two, looked at before they are added. */
  me.steps = at => {
    const [a, b] = me.order(), strip = h('div', { class: 'dr-strip', role: 'img' }), field = h('input', { class: 'dr-field', type: 'number', min: 1, max: 16, value: 3, 'aria-label': 'How many steps' });
    const ramp = h('input', { type: 'checkbox', checked: true }), go = h('button', { class: 'dr-btn dr-main', type: 'submit' });
    let list = [];
    const show = () => {
      list = between(s().colours[a], s().colours[b], clamp(Math.round(+field.value) || 1, 1, 16));
      strip.replaceChildren(...[s().colours[a], ...list, s().colours[b]].map((c, i, all) => { const n = h('i', { class: i && i < all.length - 1 ? '' : 'dr-own', title: hex(c) }); shade(n, c); return n; }));
      put(strip, 'aria-label', list.map(hex).join(', '));
      write(go, `Add ${many(list.length, 'colour')}`);
    };
    field.addEventListener('input', show);
    const form = h('form', { on: { submit: e => {
      e.preventDefault();
      box.close();
      attempt(ui, () => {
        ed.change('Steps between', t => {
          const r = addColours(t, list), p = r.state.palette, fresh = [...new Set(r.numbers)].filter(n => !p.includes(n)), i = p.indexOf(a) + 1 || p.length;
          const next = fresh.length ? setPalette(r.state, p.toSpliced(i, 0, ...fresh)) : r.state;
          return ramp.checked ? addRamp(next, [a, ...r.numbers, b]) : next;
        });
        if (ramp.checked) ui.ramp = s().ramps.at(-1);
        me.tell();
      });
    } } }, h('label', { class: 'dr-beside' }, 'Steps', field), strip, h('label', { class: 'dr-beside' }, ramp, 'Make a ramp of them'), h('div', { class: 'dr-foot' }, textButton('Cancel', () => box.close()), go));
    const box = popover(at, `Steps between ${a} and ${b}`, form);
    show();
  };

  /** After a change of the drawing: forget what is no longer there, and look for used colours outside of the palette when it is quiet. */
  let seen = null, timer = 0;
  me.changed = () => {
    const t = s();
    if (seen && seen.colours === t.colours && seen.palette === t.palette && seen.ramps === t.ramps && seen.layers === t.layers) return;
    if (ui.ramp && !t.ramps.includes(ui.ramp)) ui.ramp = t.ramps.find(r => same(r, ui.ramp)) ?? null;
    for (const n of me.picked) if (n >= t.colours.length) me.picked.delete(n);
    seen = t;
    clearTimeout(timer);
    if (t.colours.length === t.palette.length) { if (me.also.length) me.also = []; return; }
    timer = setTimeout(() => me.used.ask(s(), () => { const now = me.used.also(s()); if (!same(now, me.also)) { me.also = now; tell(); } }), me.also.length || seen ? 200 : 0);
  };
  me.stop = () => { clearTimeout(timer); me.used.stop(); shared.delete(ui); };
  me.squares = { state: s, pick: me.pick, menu: me.menu, edit: me.edit, picked: () => me.picked, current: me.current };
  me.rampOff = rampOff; me.stepsOff = stepsOff;
  return me;
}

/** What the two mouse buttons do, in words. */
export const buttonsText = ([a, b]) => !a && !b ? 'Both buttons erase' : `${a ? '' : 'Left button erases. '}${b ? 'Right button paints the second colour' : 'Right button erases'}`;

/** What one mouse button does with its colour: 0 left, 1 right. */
export const buttonText = (c, k) => `${k ? 'Right' : 'Left'} button ${c ? 'draws' : 'erases'}`;

/** The two colours, each with the words what its mouse button does, and the button that swaps them. */
function twoColours(ui, tools) {
  const sides = ['L', 'R'].map((letter, k) => h('button', { type: 'button', class: `dr-slot dr-c${k + 1}`, on: { click: () => { tools.slot = k; tools.tell(); } } }, h('i', { class: 'dr-sq' }, h('span', {}, letter)), h('span', { class: 'dr-says' })));
  const swap = iconButton('swap', 'Swap the two colours', () => { ui.colour = [ui.colour[1], ui.colour[0]]; tools.entry.reverse(); tools.tell(); }, { key: 'X' });
  return { node: h('div', { class: 'dr-two' }, h('div', { class: 'dr-slots', role: 'group', 'aria-label': 'Colours of the two mouse buttons' }, ...sides), swap), update: () => {
    sides.forEach((b, k) => {
      const c = ui.colour[k], words = buttonText(c, k), text = c ? `${words} with ${colourName(c)}, ${hex(c)}` : words;
      shade(b.firstChild, c); mark(b.firstChild, 'dr-half', !c); write(b.lastChild, words);
      put(b, 'aria-pressed', tools.slot === k); put(b, 'aria-label', text); put(b, 'title', `${text}. ${tools.slot === k ? 'The picker and the palette change this colour.' : 'Press to change this colour with the picker and the palette.'}`);
    });
  } };
}

/** The palette as one line, for narrow windows where the right side is away: palette row above the frame row. */
export function paletteRow(box, ed, ui) {
  const tools = colourTools(ed, ui), two = twoColours(ui, tools), squares = new Squares('Palette', { ...tools.squares, move: tools.move }, { row: true });
  const more = iconButton('more', 'Everything for the chosen colour', e => { const r = e.currentTarget.getBoundingClientRect(); tools.menu(tools.order()[0] ?? Math.max(0, tools.current()[tools.slot]), r.left, r.top); });
  const node = h('div', { class: 'dr-palrow' }, two.node, squares.node, more);
  const update = () => { tools.changed(); two.update(); squares.show(tools.also.length ? row() : ed.state.palette, ed.state.colours, true); };
  let list = null, of = [];
  const row = () => { if (of[0] !== ed.state.palette || of[1] !== tools.also) { of = [ed.state.palette, tools.also]; list = [...of[0], ...of[1]]; } return list; };
  keepFocus(node);
  tools.parts.add(update);
  const off = ed.on(what => { if (what === 'change') update(); });
  box.append(node);
  update();
  return { update, destroy() { off(); tools.parts.delete(update); if (!tools.parts.size) tools.stop(); squares.destroy(); node.remove(); } };
}

function coloursPanel(ed, ui, tools) {
  const two = twoColours(ui, tools), pick = picker(ui, c => tools.set(tools.slot, c)), s = () => ed.state;
  const place = e => { const r = e.currentTarget.getBoundingClientRect(); return [r.left, r.bottom + 4]; };
  const palette = new Squares('Palette', { ...tools.squares, move: tools.move }), also = new Squares('Also used', { ...tools.squares, move: null });
  const add = iconButton('plus', 'Put this colour in the palette', () => { const c = ui.colour[tools.slot]; if (c) tools.add(c); });
  const more = iconButton('more', 'Everything for the chosen colour', e => tools.menu(tools.order()[0] ?? Math.max(0, tools.current()[tools.slot]), ...place(e)));
  const ramp = textButton('Make a ramp', () => tools.ramp()), steps = textButton('Steps between', e => tools.steps(e.currentTarget)), chosen = h('div', { class: 'dr-chosen' }, ramp, steps);
  const fit = textButton('Fit to the palette', () => attempt(ui, () => { const n = tools.also.length; if (ed.change('Fit to the palette', fitToPalette)) ui.say(`${many(n, 'colour')} became the nearest ones of the palette.`); }));
  fit.title = 'Each of these becomes the nearest colour of the palette, in all frames';
  const alsoHead = h('div', { class: 'dr-sub' }, h('h4', {}, 'Also used'), h('span', { class: 'dr-n' }), fit), ramps = h('div', { class: 'dr-ramps', role: 'group', 'aria-label': 'Ramps' }), rampHead = h('div', { class: 'dr-sub' }, h('h4', {}, 'Ramps'), h('span', { class: 'dr-n' }));
  const part = panel(ui, 'colours', 'Colours', [], two.node, ...pick.nodes, h('div', { class: 'dr-sub' }, h('h4', {}, 'Palette'), h('span', { class: 'dr-n' }), add, more), palette.node, chosen, alsoHead, also.node, rampHead, ramps);
  const number = part.body.querySelector('.dr-n');
  part.onFold(on => { if (on) for (const s of [palette, also]) s.look(); });

  const rampMenu = (i, x, y) => ui.menu(x, y, [
    ['Use it for Shade', () => { ui.ramp = s().ramps[i]; tools.tell(); }, {}],
    ['Choose its colours', () => { tools.picked = new Set(s().ramps[i]); tools.tell(); }, {}],
    null,
    ['Delete this ramp', () => attempt(ui, () => ed.change('Delete a ramp', t => removeRamp(t, i))), { danger: true }],
  ]);
  let shown = null;
  const drawRamps = () => {
    const t = s();
    rampHead.hidden = ramps.hidden = !t.ramps.length; write(rampHead.lastChild, `${many(t.ramps.length, 'row')} of shades`);
    if (shown?.ramps !== t.ramps || shown.colours !== t.colours) {
      ramps.replaceChildren(...t.ramps.map((r, i) => {
        const strip = h('button', { type: 'button', class: 'dr-ramp', 'aria-label': `Ramp ${i + 1}, ${many(r.length, 'colour')}, from ${colourName(t.colours[r[0]])} to ${colourName(t.colours[r.at(-1)])}`, title: 'Shade moves along the ramp that is ticked', on: { click: () => { ui.ramp = s().ramps[i]; tools.tell(); } } },
          icon('check'), h('span', { class: 'dr-strip' }, ...r.map(n => { const c = h('i'); shade(c, t.colours[n]); return c; })));
        return h('div', { class: 'dr-ramprow', on: { contextmenu: e => { e.preventDefault(); rampMenu(i, e.clientX, e.clientY); } } }, strip, iconButton('more', `Everything for ramp ${i + 1}`, e => rampMenu(i, ...place(e))));
      }));
      shown = t;
    }
    [...ramps.children].forEach((n, i) => put(n.firstChild, 'aria-pressed', t.ramps[i] === ui.ramp));
  };
  const update = () => {
    tools.changed();
    two.update();
    if (ui.colour[tools.slot]) pick.set(ui.colour[tools.slot]);
    palette.show(s().palette, s().colours, true);
    write(number, many(s().palette.length - 1, 'colour'));
    const c = ui.colour[tools.slot];
    able(add, !c ? 'Transparent is always there' : s().palette.some(n => n && same(asColour(s(), n), c)) ? 'This colour is in the palette' : '');
    chosen.hidden = tools.picked.size < 2;
    able(ramp, tools.rampOff(), 'A ramp of the chosen colours, from dark to bright, for the Shade tool'); able(steps, tools.stepsOff(), 'New colours between these two');
    alsoHead.hidden = also.node.hidden = !tools.also.length;
    write(alsoHead.children[1], String(tools.also.length));
    able(fit, s().palette.length > 1 ? '' : 'The palette has no colours yet', fit.title);
    also.show(tools.also, s().colours, true);
    drawRamps();
  };
  return { node: part.node, part, update, more, destroy() { palette.destroy(); also.destroy(); } };
}

// ---------------------------------------------------------------- layers
const ROW = 36;
function layersPanel(ed, ui) {
  const rows = new Map(), s = () => ed.state, list = h('ul', { class: 'dr-list', role: 'list', 'aria-label': 'Layers, the top one first' }), line = h('div', { class: 'dr-drop', hidden: true });
  const change = (label, f, view, grows) => attempt(ui, () => ed.change(label, f, view, grows));
  const act = {
    add: () => change('New layer', t => addLayer(t, ed.layer), { layer: ed.layer + 1 }, true),
    copy: k => change('Copy a layer', t => duplicateLayer(t, k), { layer: k + 1 }, true),
    merge: k => change('Merge down', t => mergeDown(t, k), { layer: ed.layer >= k ? ed.layer - 1 : ed.layer }),
    remove: k => { const { name } = s().layers[k]; if (change('Delete a layer', t => removeLayer(t, k), { layer: Math.max(0, ed.layer >= k ? ed.layer - 1 : ed.layer) })) ui.say(`“${name}” deleted. Ctrl+Z brings it back.`); },
    move: (k, to) => { if (to < 0 || to >= s().layers.length) return; const { id } = s().layers[ed.layer]; change('Move a layer', t => moveLayer(t, k, to), { layer: s().layers.toSpliced(k, 1).toSpliced(to, 0, s().layers[k]).findIndex(l => l.id === id) }); },
    set: (k, label, what) => change(label, t => setLayer(t, k, what)),
  };
  const off = {
    add: () => s().layers.length >= MAX_LAYERS ? `A drawing holds up to ${MAX_LAYERS} layers` : '',
    merge: k => k < 1 ? 'There is no layer below this one' : s().layers[k].lock || s().layers[k - 1].lock ? 'One of the two layers is locked' : !s().layers[k].show || !s().layers[k - 1].show ? 'One of the two layers is hidden' : '',
    remove: k => s().layers.length < 2 ? 'A drawing needs at least one layer' : s().layers[k].lock ? 'This layer is locked' : '',
  };
  const menu = (k, x, y) => {
    const l = s().layers[k], n = s().layers.length;
    ui.menu(x, y, [
      [l.show ? 'Hide' : 'Show', () => act.set(k, l.show ? 'Hide a layer' : 'Show a layer', { show: !l.show }), {}],
      [l.lock ? 'Unlock' : 'Lock', () => act.set(k, l.lock ? 'Unlock a layer' : 'Lock a layer', { lock: !l.lock }), {}],
      [l.lockAlpha ? 'Unlock transparent pixels' : 'Lock transparent pixels', () => act.set(k, 'Lock transparent pixels', { lockAlpha: !l.lockAlpha }), {}],
      null,
      ['Rename', () => rename(k), { key: 'F2' }],
      ['Copy', () => act.copy(k), { off: off.add() }],
      ['Move up', () => act.move(k, k + 1), { key: 'Alt+Up', off: k === n - 1 ? 'It is the top one' : '' }],
      ['Move down', () => act.move(k, k - 1), { key: 'Alt+Down', off: k ? '' : 'It is the lowest one' }],
      ['Merge down', () => act.merge(k), { off: off.merge(k) }],
      null,
      ['Delete', () => act.remove(k), { danger: true, off: off.remove(k) }],
    ]);
  };
  const under = e => { const r = e.currentTarget.getBoundingClientRect(); return [r.left, r.bottom + 4]; };
  const foot = {
    add: iconButton('plus', 'New layer', () => act.add(), { key: 'Shift+N' }), copy: iconButton('copy', 'Copy this layer', () => act.copy(ed.layer)),
    merge: iconButton('merge', 'Merge down: put it on the layer below', () => act.merge(ed.layer)), remove: iconButton('trash', 'Delete this layer', () => act.remove(ed.layer)),
  };
  const why = h('span'), repair = textButton('', () => { const l = s().layers[ed.layer]; act.set(ed.layer, l.show ? 'Unlock a layer' : 'Show a layer', l.show ? { lock: false } : { show: true }); }), warn = h('div', { class: 'dr-warn', role: 'status', hidden: true }, icon('lock'), why, repair);
  const more = iconButton('more', 'Everything for this layer', e => menu(ed.layer, ...under(e)));
  const part = panel(ui, 'layers', 'Layers', [], list, warn, h('div', { class: 'dr-acts' }, foot.add, foot.copy, foot.merge, foot.remove, more));
  list.append(line);

  function rename(k) {
    const { id, name } = s().layers[k], r = rows.get(id), field = h('input', { class: 'dr-field', value: name, maxlength: 80, 'aria-label': 'Name of the layer' });
    let done = false;
    const end = (keep, back) => {
      if (done) return;
      done = true;
      const at = s().layers.findIndex(l => l.id === id), text = field.value.trim();
      field.replaceWith(r.name);
      if (keep && text && at >= 0) act.set(at, 'Rename a layer', { name: text });
      if (back) r.name.focus({ preventScroll: true });
    };
    field.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); end(e.key === 'Enter', r.keys); } e.stopPropagation(); });
    field.addEventListener('blur', () => end(true, false));
    r.keys = document.activeElement === r.name;
    r.name.replaceWith(field);
    field.focus({ preventScroll: true });
    field.select();
  }
  function makeRow(id) {
    const at = () => s().layers.findIndex(l => l.id === id), pic = new Picture(32, 32);
    const flip = (k, on, no) => () => { const l = s().layers[at()]; act.set(at(), l[k] ? on : no, { [k]: !l[k] }); };
    const r = { id, at, pic,
      eye: iconButton('eye', 'Shown', flip('show', 'Hide a layer', 'Show a layer')), lock: iconButton('unlock', 'Lock', flip('lock', 'Unlock a layer', 'Lock a layer')),
      alpha: iconButton('clear', 'Lock transparent pixels', flip('lockAlpha', 'Unlock transparent pixels', 'Lock transparent pixels'), { cls: 'dr-alpha' }),
      name: h('button', { type: 'button', class: 'dr-name' }), more: iconButton('more', 'More', e => menu(at(), ...under(e))) };
    r.node = h('li', { class: 'dr-layer', on: {
      click: e => { if (!e.target.closest('.dr-ib,input') && at() !== ed.layer) ed.goLayer(at()); },
      dblclick: e => { if (e.target.closest('.dr-name,.dr-thumb')) rename(at()); },
    } }, r.eye, h('span', { class: 'dr-thumb' }, pic.canvas), r.name, r.alpha, r.lock, r.more);
    onMenu(r.node, e => menu(at(), e.clientX, e.clientY));
    return r;
  }
  list.addEventListener('keydown', e => {
    const d = { ArrowUp: 1, ArrowDown: -1 }[e.key], k = ed.layer;
    if (e.target.matches('input') || !(d || e.key === 'F2' || e.key === 'ContextMenu')) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'F2') { rename(k); return; }
    if (e.key === 'ContextMenu') { const r = e.target.getBoundingClientRect(); menu(k, r.left, r.bottom); return; }
    const what = [...e.target.parentNode.children].indexOf(e.target);
    if (e.altKey) act.move(k, k + d); else if (s().layers[k + d]) ed.goLayer(k + d);
    rows.get(s().layers[ed.layer].id).node.children[what]?.focus({ preventScroll: true });
  });
  dragging(list, e => {
    const row = e.target.closest('.dr-layer'), n = s().layers.length;
    if (!row || e.target.closest('input')) return null;
    const k = [...rows.values()].find(r => r.node === row).at();
    let gap = null;
    row.classList.add('dr-moving');
    return {
      move: m => {
        const box = list.getBoundingClientRect();
        if (m.clientY < box.top + 14) list.scrollTop -= 12; else if (m.clientY > box.bottom - 14) list.scrollTop += 12;
        gap = clamp(Math.round((m.clientY - box.top + list.scrollTop) / ROW), 0, n);
        line.style.transform = `translateY(${gap * ROW - 1}px)`;
        line.hidden = false;
      },
      drop: () => { const v = n - 1 - k; act.move(k, n - 1 - (gap > v ? gap - 1 : gap)); },
      stop: () => { line.hidden = true; row.classList.remove('dr-moving'); },
    };
  });

  let seen = null, size = 0;
  const bites = new Bites(ed, until => {
    const t = s(), n = t.layers.length, a = Math.floor(list.scrollTop / ROW), b = Math.ceil((list.scrollTop + size) / ROW);
    for (let v = a; v < Math.min(b, n); v++) {
      const k = n - 1 - v, r = rows.get(t.layers[k].id);
      if (r.fresh) continue;
      r.pic.show(slice(t, ed.frame, k));
      r.fresh = r.pic.draw(until);
      if (performance.now() >= until) return true;
    }
    return false;
  });
  const watch = new ResizeObserver(([e]) => { size = e.contentRect.height; bites.wake(); reveal(); });
  watch.observe(list);
  list.addEventListener('scroll', () => bites.wake(), { passive: true });
  const reveal = () => { const y = (s().layers.length - 1 - ed.layer) * ROW; if (size && y < list.scrollTop) list.scrollTop = y; else if (size && y + ROW > list.scrollTop + size) list.scrollTop = y + ROW - size; };

  const update = () => {
    const t = s(), here = t.layers[ed.layer], whole = !seen || seen.state.layers.length !== t.layers.length || t.layers.some((l, k) => l.id !== seen.state.layers[k].id);
    if (seen && seen.state === t && seen.layer === ed.layer && seen.frame === ed.frame) return;
    if (whole) {
      const ids = new Set(t.layers.map(l => l.id));
      for (const [id, r] of rows) if (!ids.has(id)) { r.node.remove(); rows.delete(id); }
      t.layers.forEach((l, k) => {
        if (!rows.has(l.id)) { rows.set(l.id, makeRow(l.id)); list.append(rows.get(l.id).node); }
        rows.get(l.id).node.style.transform = `translateY(${(t.layers.length - 1 - k) * ROW}px)`;
      });
      for (let k = t.layers.length - 1; k >= 0; k--) { const { node } = rows.get(t.layers[k].id), v = t.layers.length - 1 - k; if (list.children[v] !== node) list.insertBefore(node, list.children[v]); }
      list.style.setProperty('--rows', t.layers.length);
    }
    const table = seen && seen.state.colours !== t.colours, grown = table && grownFrom(seen.state.colours, t.colours);
    t.layers.forEach((l, k) => {
      const r = rows.get(l.id), cur = k === ed.layer;
      if (r.cel !== l.cels[ed.frame] || table && !grown) { r.cel = l.cels[ed.frame]; r.fresh = false; }
      if (grown) r.pic.grew(seen.state.colours, t.colours);
      if (r.was === l && r.cur === cur) return;
      r.was = l; r.cur = cur;
      write(r.name, l.name);
      put(r.name, 'title', `${l.name} (double-click to rename)`); put(r.name, 'aria-current', cur ? 'true' : null);
      put(r.name, 'aria-label', [l.name, l.show ? '' : 'hidden', l.lock ? 'locked' : '', l.lockAlpha ? 'transparent pixels locked' : ''].filter(x => x).join(', '));
      swapIcon(r.eye, l.show ? 'eye' : 'eyeoff'); put(r.eye, 'aria-label', `${l.show ? 'Hide' : 'Show'} ${l.name}`); put(r.eye, 'title', l.show ? 'Hide this layer' : 'Hidden. Press to show it');
      swapIcon(r.lock, l.lock ? 'lock' : 'unlock'); put(r.lock, 'aria-label', `${l.lock ? 'Unlock' : 'Lock'} ${l.name}`); put(r.lock, 'title', l.lock ? 'Locked. Press to unlock it' : 'Lock this layer');
      put(r.alpha, 'aria-label', `${l.lockAlpha ? 'Unlock' : 'Lock'} the transparent pixels of ${l.name}`); put(r.alpha, 'title', l.lockAlpha ? 'Transparent pixels are locked: only what is there changes its colour' : 'Lock transparent pixels');
      put(r.more, 'aria-label', `Everything for ${l.name}`); put(r.more, 'title', 'Everything for this layer');
      r.alpha.hidden = !l.lockAlpha;
      mark(r.node, 'dr-on', cur); mark(r.node, 'dr-hidden', !l.show); mark(r.lock, 'dr-held', l.lock); mark(r.alpha, 'dr-held', l.lockAlpha);
      for (const b of [r.eye, r.name, r.alpha, r.lock, r.more]) b.tabIndex = cur ? 0 : -1;
    });
    warn.hidden = here.show && !here.lock;
    if (!warn.hidden) { swapIcon(warn, here.show ? 'lock' : 'eyeoff'); write(why, `“${here.name}” is ${here.show ? 'locked' : here.lock ? 'hidden and locked' : 'hidden'}`); put(why, 'title', why.textContent); write(repair, here.show ? 'Unlock' : 'Show'); }
    able(foot.add, off.add()); able(foot.copy, off.add()); able(foot.merge, off.merge(ed.layer)); able(foot.remove, off.remove(ed.layer));
    if (!seen || seen.layer !== ed.layer || whole) reveal();
    seen = { state: t, layer: ed.layer, frame: ed.frame };
    bites.wake();
  };
  return { node: part.node, part, update, rename: () => { part.set(true); rename(ed.layer); }, destroy() { bites.stop(); watch.disconnect(); } };
}

/** Pressing what is off says why, instead of nothing. */
export const pressed = (box, ui) => box.addEventListener('click', e => { const b = e.target.closest('[aria-disabled=true]'); if (b) { e.stopPropagation(); e.preventDefault(); ui.say(`${b.title}.`); } }, true);

/** Colours and layers. Beside update() and destroy(): show('colours' or 'layers') shows only that one, for the two buttons of a narrow
 *  window, show(null) both; replace() is Shift+R, rename() names the current layer. */
export function panels(box, ed, ui) {
  const tools = colourTools(ed, ui), colours = coloursPanel(ed, ui, tools), layers = layersPanel(ed, ui), node = h('div', { class: 'dr-panels' }, colours.node, layers.node);
  keepFocus(node);
  pressed(node, ui);
  box.prepend(node);
  tools.parts.add(colours.update);
  const update = () => { colours.update(); layers.update(); };
  const off = ed.on(what => { if (what === 'change') update(); else if (what === 'view') layers.update(); });
  update();
  return { update, destroy() { off(); closePopover(); tools.parts.delete(colours.update); if (!tools.parts.size) tools.stop(); colours.destroy(); layers.destroy(); node.remove(); },
    show(which) { put(node, 'data-only', which); if (which) ({ colours, layers })[which].part.set(true); },
    replace: () => tools.replace(colours.more.offsetParent ? colours.more : { x: innerWidth / 2 - 130, y: 120 }), rename: layers.rename };
}
