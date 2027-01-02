import { MAX_SIDE, Refused, setLayer } from './model.js';
import { flip, selectNone, turn } from './select.js';
import { Render, ZOOMS } from './render.js';
import { MAX_BRUSH, SHORTCUTS, TOOLS, input, newOptions } from './input.js';
import { able, buttonsText, closePopover, h, keepFocus, many, mark, panels, paletteRow, pressed, put, write } from './panels.js';
import { frameRow, preview } from './frames.js';
import { Keep, copyOf, load } from './keep.js';

/* Lucide (https://lucide.dev, ISC License, Copyright (c) Lucide Icons and Contributors; some shapes from Feather, MIT License,
   Copyright (c) Cole Bemis), unchanged shapes on a 24 x 24 field, under Lucide's own names */
const ICONS = {
  pencil: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4',
  eraser: 'M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21m-7.752-9.91l8.828 8.828',
  'paint-bucket': 'M11 7L6 2m12.992 10H2.041m19.104 6.38A3.34 3.34 0 0 1 20 16.5a3.3 3.3 0 0 1-1.145 1.88c-.575.46-.855 1.02-.855 1.595A2 2 0 0 0 20 22a2 2 0 0 0 2-2.025c0-.58-.285-1.13-.855-1.595M8.5 4.5l2.148-2.148a1.205 1.205 0 0 1 1.704 0l7.296 7.296a1.205 1.205 0 0 1 0 1.704l-7.592 7.592a3.615 3.615 0 0 1-5.112 0l-3.888-3.888a3.615 3.615 0 0 1 0-5.112L5.67 7.33',
  slash: 'M22 2L2 22',
  square: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z',
  circle: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0',
  pipette: 'm12 9l-8.414 8.414A2 2 0 0 0 3 18.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 3.828 21h1.344a2 2 0 0 0 1.414-.586L15 12M0 0m18 9l.4.4a1 1 0 1 1-3 3l-3.8-3.8a1 1 0 1 1 3-3l.4.4l3.4-3.4a1 1 0 1 1 3 3zM2 22l.414-.414',
  'square-dashed': 'M5 3a2 2 0 0 0-2 2m16-2a2 2 0 0 1 2 2m0 14a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1M9 21h1m4-18h1m-1 18h1M3 9v1m18-1v1M3 14v1m18-1v1',
  'wand-sparkles': 'm21.64 3.64l-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72M14 7l3 3M5 6v4m14 4v4M10 2v2M7 8H3m18 8h-4M11 3H9',
  move: 'M12 2v20m3-3l-3 3l-3-3M19 9l3 3l-3 3M2 12h20M5 9l-3 3l3 3M9 5l3-3l3 3',
  hand: 'M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2m0 4V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2m0 4.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
  'sun-dim': 'M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 4h.01M20 12h.01M12 20h.01M4 12h.01m13.647-5.657h.01m-.01 11.314h.01m-11.324 0h.01m-.01-11.314h.01',
  'chevron-left': 'm15 18l-6-6l6-6',
  'chevron-down': 'm6 9l6 6l6-6',
  'undo-2': 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11',
  'redo-2': 'm15 14l5-5l-5-5M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13',
  minus: 'M5 12h14',
  plus: 'M5 12h14m-7-7v14',
  save: 'M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7M7 3v4a1 1 0 0 0 1 1h7',
  download: 'M12 15V3m9 12v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M0 0m7 10l5 5l5-5',
  send: 'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zm7.318-19.539l-10.94 10.939',
  palette: 'M12 22a1 1 0 0 1 0-20a10 9 0 0 1 10 9a5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8zM13 6.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0-1 0M17 10.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0-1 0M6 12.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0-1 0M8 7.5a0.5 0.5 0 1 0 1 0a0.5 0.5 0 1 0-1 0',
  layers: 'M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83zM2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17',
  'flip-horizontal-2': 'm3 7l5 5l-5 5zm18 0l-5 5l5 5zm-9 13v2m0-8v2m0-8v2m0-8v2',
  'flip-vertical-2': 'm17 3l-5 5l-5-5zm0 18l-5-5l-5 5zM4 12H2m8 0H8m8 0h-2m8 0h-2',
  'rotate-cw-square': 'M12 5H6a2 2 0 0 0-2 2v3M0 0m9 8l3-3l-3-3M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2',
  'circle-dashed': 'M10.1 2.182a10 10 0 0 1 3.8 0m0 19.636a10 10 0 0 1-3.8 0m7.509-18.097a10 10 0 0 1 2.69 2.7M2.182 13.9a10 10 0 0 1 0-3.8m18.097 7.509a10 10 0 0 1-2.7 2.69M21.818 10.1a10 10 0 0 1 0 3.8M3.721 6.391a10 10 0 0 1 2.7-2.69m-.03 16.578a10 10 0 0 1-2.69-2.7',
  x: 'M18 6L6 18M6 6l12 12',
  spline: 'M17 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0M3 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0M5 17A12 12 0 0 1 17 5',
  link: 'm11 6l1.5-1.5a5 5 0 0 1 8.415 3.51A5 5 0 0 1 19.5 11.5L18 13m-5 5l-1.5 1.5a5 5 0 0 1-8.415-3.51A5 5 0 0 1 4.5 12.5L6 11m3 4l6-6',
  'layers-2': 'M13 13.74a2 2 0 0 1-2 0L2.5 8.87a1 1 0 0 1 0-1.74L11 2.26a2 2 0 0 1 2 0l8.5 4.87a1 1 0 0 1 0 1.74zm7 .545l1.5.845a1 1 0 0 1 0 1.74L13 21.74a2 2 0 0 1-2 0l-8.5-4.87a1 1 0 0 1 0-1.74l1.5-.845',
  'square-square': 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2zM9 8h6a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1z',
  triangle: 'M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z',
  check: 'M20 6L9 17l-5-5',
};

/** The palette of a new drawing: greys, then each hue from dark to bright. */
const PALETTE = ['14141c', '33343f', '5b5d6b', '8b8e9b', 'c0c3cc', 'f4f4f6', '4a1620', '8f2434', 'd6454a', 'f59a86', '5a2a14', '9c4f1e', 'dd8a33', 'f7cd6b',
  '1c3a24', '2f6b3a', '5aa84a', 'b4dc74', '123a4a', '1d6b80', '39a8b4', '9be4dc', '1b2354', '2f44a0', '4f7be0', 'a3c8f8', '3a1b52', '6f3596', 'ae63cc', 'e6abe4',
  '3b2620', '6e4a3a', 'a87a5c', 'e0b892'].map(c => [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16)));
const SIZES = [16, 32, 64, 128];
const NAMED = { pencil: 'Pencil', eraser: 'Eraser', fill: 'Fill', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse', pick: 'Colour picker', select: 'Rectangle select', wand: 'Same-colour select', move: 'Move', hand: 'Hand', shade: 'Shade' };
const LOOKS = { pencil: 'pencil', eraser: 'eraser', fill: 'paint-bucket', line: 'slash', rect: 'square', ellipse: 'circle', pick: 'pipette', select: 'square-dashed', wand: 'wand-sparkles', move: 'move', hand: 'hand', shade: 'sun-dim' };
const CHANGES = new Set(['pencil', 'eraser', 'fill', 'line', 'rect', 'ellipse', 'move', 'shade']);          // these change the layer
const HAS = {       // the options of each tool, in this order
  pencil: ['size', 'round', 'perfect', 'mirror'], eraser: ['size', 'round', 'perfect', 'mirror'], shade: ['size', 'round', 'perfect', 'mirror'], line: ['size', 'round', 'mirror'],
  rect: ['size', 'round', 'filled', 'mirror'], ellipse: ['size', 'round', 'filled', 'mirror'], fill: ['tolerance', 'connected', 'all'], wand: ['tolerance', 'connected', 'all'],
  select: ['turning'], move: ['turning'], pick: [], hand: [],
};
const keyOf = action => SHORTCUTS.find(s => s[1] === action)?.[0][0] ?? '';
const NARROW = matchMedia('(max-width: 859.98px)');

/** 3:42 PM, in this computer's time. */
export const clock = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const day = ms => new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

// ---------------------------------------------------------------- small parts
const SVG = 'http://www.w3.org/2000/svg';
function icon(name) {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  for (const [k, v] of [['viewBox', '0 0 24 24'], ['class', 'dr-ic'], ['aria-hidden', 'true']]) s.setAttribute(k, v);
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}
/** A button with an icon and, when there is room, its text. key: shown in the tooltip. */
function button(name, label, on, { text = null, key = '', cls = '', tip = label } = {}) {
  const b = h('button', { type: 'button', class: `dr-b ${cls}`, 'aria-label': label, title: key ? `${tip} (${key})` : tip, 'data-key': key || null, on: { click: on } }, name ? icon(name) : null, text === null ? null : h('span', { class: 'dr-t' }, text));
  b.tip = tip;
  return b;
}
/** A button that can't be used now stays where it is, dimmed, and says why. */
const can = (b, reason, also = '') => able(b, reason, also ? `${b.tip}: ${also}` : b.tip);
const under = e => { const r = e.currentTarget.getBoundingClientRect(); return [r.left, r.bottom + 6]; };
const kept = { get: k => localStorage.getItem(`dr-${k}`), set: (k, v) => localStorage.setItem(`dr-${k}`, v) };

let said = null, sayTimer = 0;
/** One short sentence at the top of the canvas; it goes by itself and is never in the way of the pointer. act: [label, what it does], a
 *  button under it; the sentence waits while the pointer or the focus is on that. */
export function say(text, act = null) {
  hush();
  const stay = () => clearTimeout(sayTimer), wait = () => { stay(); if (said === node) sayTimer = setTimeout(hush, (act ? 5000 : 2500) + 45 * text.length); };
  const go = act && h('button', { type: 'button', class: 'dr-btn', on: { pointerdown: e => e.preventDefault(), pointerenter: stay, pointerleave: wait, focus: stay, blur: wait, click: () => { hush(); act[1](); } } }, act[0]);
  if (go) Object.assign(go.style, { display: 'flex', margin: '7px auto 1px', pointerEvents: 'auto' });
  const node = said = h('div', { class: 'dr-say', role: 'status' }, text, go);
  said.style.overflowWrap = 'anywhere';           // a long name or folder without a space goes on in the next line
  document.body.append(said);
  wait();
}
function hush() { clearTimeout(sayTimer); said?.remove(); said = null; }

/** A text of at most `most` whole characters; what is left out is taken from its middle. */
const short = (text, most) => { const a = [...text], end = most >> 2; return a.length > most ? `${a.slice(0, most - end - 1).join('')}…${a.slice(-end).join('')}` : text; };
/** The folder of a file, for a sentence. One that is long keeps its drive and its last folders. */
export function folderOf(path, most = 90) {
  const at = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')), whole = path.slice(0, at), sign = path[at], parts = whole.split(/[/\\]/), first = parts.findIndex(p => p);
  if ([...whole].length <= most) return first === parts.length - 1 ? whole + sign : whole;
  const head = parts.slice(0, first + 1).join(sign) + sign, last = parts.slice(first + 1).map(p => short(p, most >> 1)), tail = [last.pop()];
  while (last.length && [...head, ...last.at(-1), ...tail.join(sign)].length + 3 <= most) tail.unshift(last.pop());
  return `${head}${last.length ? `…${sign}` : ''}${tail.join(sign)}`;
}
/** What is said after an export: the file, or how many, and where they are. */
export const exportedText = paths => `Exported ${paths.length > 2 ? many(paths.length, 'file') : short(paths[0].split(/[/\\]/).pop(), 80)}. ${paths.length > 1 ? 'They are' : 'It is'} in the folder ${folderOf(paths[0])}.`;

let dialogs = 0;
/** A dialog. body: nodes between text and buttons. buttons: [[text, value, {danger, off}], ...]; the last one is the main one, Enter in a
 *  field presses it. first: the value of the button that has the focus; without it, the first field has. take(value): what the button
 *  does; gives true when it is done, or a sentence that is shown while the dialog stays. Gives the value, or null for Esc. */
export function dialog({ title, text = '', body = [], buttons, first, take = null }) {
  return new Promise(done => {
    const back = document.activeElement, wrong = h('p', { class: 'dr-wrong', role: 'alert', hidden: true });
    const all = buttons.map(([label, value, { danger = false } = {}], i) => h('button', { type: i === buttons.length - 1 ? 'submit' : 'button', class: `dr-btn ${danger ? 'dr-danger' : i === buttons.length - 1 && buttons.length > 1 || buttons.length === 1 ? 'dr-main' : ''}`, on: { click: e => { e.preventDefault(); press(value); } } }, label));
    const form = h('form', { class: 'dr-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: -1, novalidate: true, autocomplete: 'off' }, h('h2', {}, title), text ? h('p', {}, text) : null, ...body, wrong, h('div', { class: 'dr-buttons' }, ...all));
    const shade = h('div', { class: 'dr-modal', on: { mousedown: e => { if (e.target === shade) e.preventDefault(); } } }, form);      // the keys stay with the dialog
    let busy = false;
    const end = value => {
      dialogs--;
      shade.remove();
      (back?.isConnected && back !== document.body ? back : desk?.canvas)?.focus({ preventScroll: true });
      done(value);
    };
    async function press(value) {
      if (busy) return;
      if (value === null || !take) { end(value); return; }
      busy = true;
      put(form, 'aria-busy', 'true');
      let r;
      try { r = await take(value); } catch (e) { if (!(e instanceof Refused)) throw e; r = e.message; } finally { busy = false; put(form, 'aria-busy', null); }
      if (r === true) { end(value); return; }
      wrong.hidden = false;
      write(wrong, r);
    }
    form.addEventListener('submit', e => { e.preventDefault(); press(buttons.at(-1)[1]); });
    shade.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); press(null); }
      if (e.key === 'Enter' && e.target.matches('form,[role=radio],[type=checkbox],select')) { e.preventDefault(); press(buttons.at(-1)[1]); }       // there it would choose or do nothing
      if (e.key !== 'Tab') return;
      const stops = [...form.querySelectorAll('input,select,button')].filter(n => !n.disabled && n.tabIndex >= 0 && n.offsetParent), i = stops.indexOf(document.activeElement);
      e.preventDefault();
      stops[e.shiftKey ? (i < 1 ? stops.length : i) - 1 : (i + 1) % stops.length]?.focus();
    });
    dialogs++;
    hush();                              // it would lie over the dialog's title
    document.body.append(shade);
    const field = first === undefined ? form.querySelector('input:not([type=radio],[type=checkbox])') : null;
    (field ?? all[Math.max(0, buttons.findIndex(b => b[1] === first))]).focus({ preventScroll: true });
    field?.select();
  });
}
/** A question. buttons: [[text, value, {danger}], ...], first: the value that Enter takes. A question that deletes begins on Cancel. */
export const ask = ({ title, text, buttons, first = buttons.at(-1)[1] }) => dialog({ title, text, buttons, first });
const tell = (title, text) => ask({ title, text, buttons: [['OK', null]] });

let menuOpen = null;
/** A menu at a place of the window. items: [text, action, {key, off: why not, danger, on: ticked}], null for a line. */
export function menu(x, y, items) {
  menuOpen?.();
  const back = document.activeElement, node = h('div', { class: 'dr-menu', role: 'menu', tabindex: -1 });
  const shut = () => {
    if (menuOpen !== shut) return;
    menuOpen = null;
    removeEventListener('pointerdown', outside, true);
    removeEventListener('resize', shut);
    const had = node.contains(document.activeElement);
    node.remove();
    if (had && back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
  };
  const outside = e => { if (!node.contains(e.target)) shut(); };
  for (const item of items) {
    if (!item) { node.append(h('hr', { role: 'separator' })); continue; }
    const [text, action, { key = '', off = '', danger = false, on: ticked } = {}] = item;
    node.append(h('button', { type: 'button', role: ticked === undefined ? 'menuitem' : 'menuitemradio', tabindex: -1, 'aria-checked': ticked === undefined ? null : String(ticked), 'aria-disabled': off ? 'true' : null, title: off || null, class: danger ? 'dr-danger' : null,
      on: { click: () => { shut(); if (off) say(`${off}.`); else action(); }, pointermove: e => e.currentTarget.focus({ preventScroll: true }) } }, icon('check'), h('span', {}, text), key ? h('kbd', {}, key) : null));
  }
  node.addEventListener('keydown', e => {
    const all = [...node.querySelectorAll('button')], i = all.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i < 0 ? -1 : i - 1, Home: 0, End: -1 }[e.key];
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); shut(); } else if (to !== undefined) { e.preventDefault(); all.at(to % all.length).focus(); }
  });
  node.addEventListener('contextmenu', e => e.preventDefault());
  menuOpen = shut;
  document.body.append(node);
  node.style.left = `${Math.max(8, Math.min(innerWidth - node.offsetWidth - 8, x))}px`;
  node.style.top = `${Math.max(8, Math.min(innerHeight - node.offsetHeight - 8, y))}px`;
  node.focus({ preventScroll: true });
  addEventListener('pointerdown', outside, true);
  addEventListener('resize', shut);
}

/** A field with its name. */
export const field = (label, node) => h('label', { class: 'dr-row2' }, h('span', {}, label), node);
export const typed = (value, props = {}) => { const n = h('input', { class: 'dr-field', type: 'text', spellcheck: false, maxlength: 60, ...props }); n.value = value; return n; };
/** One of a few. list: [[text, value], ...]. Gives {node, value}. */
function pickOne(label, list, value, told = () => {}) {
  const me = { value, node: h('div', { class: 'dr-seg', role: 'radiogroup', 'aria-label': label }) };
  const set = v => { me.value = v; [...me.node.children].forEach((b, i) => { put(b, 'aria-checked', list[i][1] === v); b.tabIndex = list[i][1] === v || !list.some(l => l[1] === v) && !i ? 0 : -1; }); };
  me.node.append(...list.map(([text, v]) => h('button', { type: 'button', role: 'radio', on: { click: () => { set(v); told(v); } } }, text)));
  me.node.addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const i = (Math.max(0, list.findIndex(l => l[1] === me.value)) + d + list.length) % list.length;
    set(list[i][1]); told(list[i][1]);
    me.node.children[i].focus();
  });
  me.set = set;
  set(value);
  return me;
}
const wholeNumber = (n, lo, hi) => /^\s*\d{1,6}\s*$/.test(n.value) && +n.value >= lo && +n.value <= hi ? +n.value : null;
/** Why this can't be the name of a drawing, or ''. The server looks again. */
export const nameFault = s => !/[\p{L}\p{N}]/u.test(s) ? 'A name needs at least one letter or digit.' : /[<>:"/\\|?*]/.test(s) ? 'A name can’t have one of these in it: < > : " / \\ | ? *' : '';

// ---------------------------------------------------------------- from outside
export let on = false;
let desk = null, opening = false;
/** The editor that is open, or null: {ed, keep, ui, render, ...}. */
export const current = () => desk;
const listeners = new Set();
/** f(what, data): open, close, saved {path, name}, sent {folder}, claude {path, name, did}: a change by Claude's tools was taken in. Returns off(). */
export function listen(f) { listeners.add(f); return () => listeners.delete(f); }
const told = (what, data) => { for (const f of listeners) f(what, data); };
const KEEP = 3000;
export const keepNow = async () => {
  if (!desk) return;
  desk.ed.settle();
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Refused('gone', 'Easel has not answered yet.')), KEEP); });
  try { await Promise.race([desk.keep.left(), late]); } finally { clearTimeout(timer); }
};

/** Open a drawing in the editor. what: as load() in keep.js takes it, and `at`: the frame to begin on. Fails with Refused when it can't. */
export async function open({ at = 0, ...what }, api) {
  if (opening) return false;
  opening = true;
  try {
    if (!await close()) return false;
    const ed = await load(api, what);
    if (at) ed.goFrame(at);
    desk = new Desk(ed, api);
    on = true;
  } finally { opening = false; }
  told('open', { name: desk.keep.name, path: desk.keep.path });
  return true;
}
const apart = ({ was, name, theirs }) => `“${was}” ${theirs ? 'has unsaved work' : 'was changed'} in another window too. What you drew here is a copy of its own now, “${name}”. Nothing is lost in either one.`;
export async function close() {
  const d = desk;
  if (!d) return true;
  if (d.leaving) return d.leaving;
  d.leaving = (async () => {
    d.ed.settle();
    const off = d.keep.on(what => { if (what === 'apart') say(apart(d.keep)); });        // the line in the editor goes with it
    try { await d.keep.close(); } catch (e) {
      const go = await ask({ title: 'The last changes are not kept', text: `${e instanceof Refused ? e.message : 'Something in Easel went wrong.'} If you leave now, what you drew last is lost.`, buttons: [['Leave and lose it', true, { danger: true }], ['Stay', null]], first: null });
      if (!go) { off(); d.leaving = null; return false; }
    }
    d.destroy();
    desk = null;
    on = false;
    told('close', { name: d.keep.name, path: d.keep.path });
    return true;
  })();
  return d.leaving;
}

/** The dialog "New drawing". Gives true when one was opened. */
export async function fresh(api) {
  if (dialogs) return false;
  let list;
  try { list = await api('/api/draw/list'); } catch (e) { if (!(e instanceof Refused)) throw e; await tell('New drawing', e.message); return false; }
  if (dialogs) return false;                // pressed twice
  const { drawings, unsaved } = list, taken = new Set([...drawings, ...unsaved].map(d => d.name.toLowerCase()));
  let n = 1;
  while (taken.has(`drawing ${n}`)) n++;
  const [w, tall] = (/^(\d+)x(\d+)$/.exec(kept.get('size')) ?? [0, 64, 64]).slice(1).map(v => Math.max(1, Math.min(MAX_SIDE, +v)));
  const name = typed(`Drawing ${n}`, { 'aria-label': 'Name' }), side = v => typed(String(v), { inputmode: 'numeric', maxlength: 4 }), fw = side(w), fh = side(tall);
  const quick = pickOne('Size', SIZES.map(s => [`${s} × ${s}`, s]), w === tall ? w : 0, s => { fw.value = fh.value = s; });
  for (const f of [fw, fh]) f.addEventListener('input', () => quick.set(fw.value === fh.value ? +fw.value : 0));
  const go = await dialog({ title: 'New drawing', body: [field('Name', name), h('div', { class: 'dr-row2' }, h('span', {}, 'Size in pixels'), quick.node), h('div', { class: 'dr-row2 dr-sides' }, field('Width', fw), field('Height', fh))],
    buttons: [['Cancel', null], ['Create', 1]], take: async () => {
      const a = wholeNumber(fw, 1, MAX_SIDE), b = wholeNumber(fh, 1, MAX_SIDE);
      if (!a || !b) return `Width and height are whole numbers from 1 to ${MAX_SIDE.toLocaleString('en-US')}.`;
      const no = nameFault(name.value);
      if (no) return no;
      if (!await open({ new: { w: a, h: b, name: name.value.trim(), palette: PALETTE } }, api)) return 'The other drawing is still open.';
      kept.set('size', `${a}x${b}`);
      return true;
    } });
  return !!go;
}

// ---------------------------------------------------------------- the editor
class Desk {
  constructor(ed, api) {
    const { opened } = ed, first = ed.state.palette.find(n => n);
    Object.assign(this, { ed, api, off: [], sideOpen: null, bare: false, lastExport: null, asked: 0 });
    this.keep = new Keep(ed, opened, api);
    this.ui = {
      colour: [first ? ed.state.colours[first].slice(0, 3) : PALETTE[0], 0], tool: 'pencil', options: newOptions(), ramp: ed.state.ramps[0] ?? null,
      say, ask, menu, why: (...a) => this.why(...a), changed: () => this.soon(), kept, clip: api.clip, get busy() { return dialogs > 0 || menuOpen !== null; },
      actions: { save: () => this.save(), saveAs: () => this.saveAs(), export: () => this.export(), exportAgain: () => this.exportAgain(), send: () => this.send(), replaceColour: () => this.replaceColour(),
        frameRow: () => { this.row.small(!this.row.small()); }, panels: () => this.hide(!this.bare), leave: () => { if (this.sideOpen) this.openSide(null); }, reload: () => this.reload() },
    };
    this.run = name => this.hands.run(name);
    this.build();
    document.body.append(this.node);
    this.render = new Render(this.canvas, ed);
    this.panels = panels(this.side, ed, this.ui);
    this.row = frameRow(this.frames, ed, this.render, this.ui);
    this.preview = preview(this.side, ed, this.render, this.ui);
    this.hands = input(this.canvas, ed, this.render, this.ui);
    const wide = () => this.soon(), narrow = () => { this.palette?.destroy(); this.palette = NARROW.matches ? paletteRow(this.lower, ed, this.ui) : null; this.openSide(null); };
    NARROW.addEventListener('change', narrow);
    addEventListener('resize', wide);
    const away = () => { if (document.visibilityState === 'hidden') this.keep.left().catch(() => {}); };         // keep.trouble says it
    document.addEventListener('visibilitychange', away);
    const held = new Set(), down = e => held.add(e.pointerId), up = e => held.delete(e.pointerId);          // a selection or a layer may be on its way
    for (const [k, f] of [['pointerdown', down], ['pointerup', up], ['pointercancel', up]]) { addEventListener(k, f, true); this.off.push(() => removeEventListener(k, f, true)); }
    this.keep.free = () => document.visibilityState === 'visible' && !this.ui.busy && !this.leaving && !this.render.playing && !held.size && !document.querySelector('.dr-pop,.dr .dr-field:focus');
    this.off.push(ed.on(() => this.soon()), this.render.on(what => { if (what !== 'frame') this.soon(); }), this.keep.on(what => {
      const { path, name, did } = this.keep;
      if (what === 'saved') told('saved', { path, name });
      if (what === 'apart') this.note([this.noted, apart(this.keep)].filter(Boolean).join(' '));
      if (what === 'claude') { say(`Claude: ${did}`); told('claude', { path, name, did }); }
      this.soon();
    }),
      () => NARROW.removeEventListener('change', narrow), () => removeEventListener('resize', wide), () => document.removeEventListener('visibilitychange', away));
    narrow();
    this.keep.start();
    this.update();
    this.canvas.focus({ preventScroll: true });
    const notes = [opened.copy, ...opened.notes].filter(Boolean);
    if (notes.length) this.note(notes.join(' '));
  }
  destroy() {
    cancelAnimationFrame(this.asked);
    this.noWhy();
    closePopover();
    menuOpen?.();
    for (const f of this.off) f();
    for (const part of [this.hands, this.palette, this.row, this.preview, this.panels, this.render, this.keep]) part?.destroy();
    this.node.remove();
  }

  // ---------------------------------------------------------------- what stands there
  build() {
    const { ui } = this, run = name => () => this.run(name);
    const act = (name, label, action, o = {}) => button(name, label, run(action), { key: keyOf(action), ...o });
    // tools
    this.tools = Object.fromEntries(TOOLS.map(t => [t, button(LOOKS[t], NAMED[t], run(t), { key: keyOf(t), cls: 'dr-tool' })]));
    this.squares = [0, 1].map(k => h('i', { class: `dr-two${k + 1}` }));
    this.pair = h('button', { type: 'button', class: 'dr-pair2', on: { click: run('swap') } }, this.squares[1], this.squares[0]);
    this.words = h('p', { class: 'dr-words', style: 'white-space:pre' });
    this.toolbar = h('div', { class: 'dr-tools', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical' }, h('div', { class: 'dr-toolset' }, ...Object.values(this.tools)), h('div', { class: 'dr-colours2' }, this.pair, this.words));
    // options
    const size = h('b', { class: 'dr-count' }), slider = h('input', { type: 'range', min: 0, max: 255, step: 1, 'aria-label': 'Tolerance', on: { input: () => { ui.options[ui.tool].tolerance = +slider.value; ui.changed(); }, change: () => this.canvas.focus({ preventScroll: true }) } }), amount = h('b', { class: 'dr-count' });
    const toggle = (name, text, key, tip) => button(name, text, () => { const o = ui.options[ui.tool]; o[key] = !o[key]; ui.changed(); }, { text, cls: 'dr-tog', tip });
    const turned = (name, label, f) => button(name, label, () => { try { f(); } catch (e) { if (!(e instanceof Refused)) throw e; say(e.message); } });
    this.size = size; this.slider = slider; this.amount = amount;
    this.options = {
      size: h('div', { class: 'dr-group', role: 'group', 'aria-label': 'Size of the brush' }, act('minus', 'Brush smaller', 'smaller'), size, act('plus', 'Brush larger', 'larger')),
      round: toggle('circle', 'Round', 'round', 'A round brush instead of a square one'),
      perfect: toggle('spline', 'Pixel-perfect', 'perfect', 'Thin lines without corners of two pixels'),
      filled: toggle('square-square', 'Filled', 'filled', 'Fills the inside with the other colour. If one of the two is transparent, the inside is like the outline'),
      tolerance: h('div', { class: 'dr-group dr-slide', title: 'How different a colour may be and still count as the same' }, h('span', { class: 'dr-t' }, 'Tolerance'), slider, amount),
      connected: toggle('link', 'Connected', 'connected', 'Only pixels that touch each other. Off: everywhere in the frame'),
      all: toggle('layers-2', 'All layers', 'all', 'Look at the whole picture, not only at this layer'),
      turning: h('div', { class: 'dr-group', role: 'group', 'aria-label': 'Turn and flip' }, act('flip-horizontal-2', 'Flip sideways', 'flipX'), act('flip-vertical-2', 'Flip upside down', 'flipY'), turned('rotate-cw-square', 'Turn to the right', () => turn(this.ed))),
      mirror: button('flip-horizontal-2', 'Mirror', e => this.mirrorMenu(...under(e)), { text: 'Mirror', cls: 'dr-tog', key: keyOf('mirror'), tip: 'Draw on both sides at once' }),
    };
    this.opts = h('div', { class: 'dr-opts' }, ...Object.values(this.options));
    // chips: what is switched on and changes what drawing does
    const chip = (name, text, what, go) => h('button', { type: 'button', class: 'dr-chip', 'aria-label': `${what}. Press to switch it off`, title: `${what}. Press to switch it off`, on: { click: go } }, icon(name), h('span', { class: 'dr-t' }, text), icon('x'));
    this.chips = {
      selection: chip('square-dashed', 'Selection', 'Only inside the selection', run('selectNone')),
      mirror: chip('flip-horizontal-2', 'Mirror', 'The mirror is on', run('mirror')),
      alpha: chip('circle-dashed', 'Clear pixels locked', 'The clear pixels of this layer are locked', () => this.layer('Unlock transparent pixels', { lockAlpha: false })),
    };
    // the bar
    this.name = h('button', { type: 'button', class: 'dr-title', 'aria-haspopup': 'menu', on: { click: e => this.nameMenu(...under(e)) } }, h('span', {}), icon('chevron-down'));
    this.dot = h('span', { class: 'dr-dot', role: 'img' });
    this.undo = act('undo-2', 'Undo', 'undo'); this.redo = act('redo-2', 'Redo', 'redo');
    this.zoom = h('button', { type: 'button', class: 'dr-b dr-zoom', 'aria-haspopup': 'menu', on: { click: e => this.zoomMenu(...under(e)) } });
    this.sides = { colours: button('palette', 'Colours', () => this.openSide('colours'), { cls: 'dr-only-narrow' }), layers: button('layers', 'Layers', () => this.openSide('layers'), { cls: 'dr-only-narrow' }) };
    this.saveButton = act('save', 'Save', 'save', { text: 'Save', cls: 'dr-pill' });
    const bar = this.bar = h('div', { class: 'dr-bar', role: 'toolbar', 'aria-label': 'Drawing' },
      button('chevron-left', 'Back', () => close(), { text: 'Back', cls: 'dr-back', tip: 'Leave. What is not saved is kept' }), h('div', { class: 'dr-who' }, this.name, this.dot), this.undo, this.redo, this.opts, h('div', { class: 'dr-chips' }, ...Object.values(this.chips)),
      h('div', { class: 'dr-group dr-zooms' }, act('minus', 'Zoom out', 'zoomOut'), this.zoom, act('plus', 'Zoom in', 'zoomIn')), ...Object.values(this.sides),
      this.saveButton, act('download', 'Export', 'export', { text: 'Export', cls: 'dr-pill' }), act('send', 'Send to Review', 'send', { text: 'Send to Review', cls: 'dr-pill dr-main2' }));
    pressed(bar, ui); pressed(this.toolbar, ui);
    this.line = h('div', { class: 'dr-line', hidden: true });
    this.canvas = h('div', { class: 'dr-canvas', role: 'application', tabindex: -1, 'aria-label': 'The drawing' });
    this.side = h('div', { class: 'dr-side' });
    this.frames = h('div', { class: 'dr-frames' });
    this.lower = h('div', { class: 'dr-lower' });
    this.node = h('div', { class: 'dr', role: 'region', 'aria-label': 'Draw' }, bar, this.line, this.toolbar, this.canvas, this.side, this.lower, this.frames);
    for (const b of [bar, this.toolbar, this.line]) keepFocus(b);
  }

  /** Show what has changed, with the next picture of the screen. */
  soon() { this.asked ||= requestAnimationFrame(() => { this.asked = 0; this.panels.update(); this.palette?.update(); this.row.update(); this.update(); }); }

  update() {
    const { ed, ui, keep, render } = this, o = ui.options[ui.tool], has = new Set(HAS[ui.tool]), layer = ed.state.layers[ed.layer], stop = ed.blocked(), fixed = ed.blocked(true);
    ui.ramp ??= ed.state.ramps[0] ?? null;
    for (const [t, b] of Object.entries(this.tools)) {
      put(b, 'aria-pressed', ui.tool === t);
      const no = CHANGES.has(t) ? t === 'move' ? fixed : stop : null;      // it can still be chosen: the layer may be changed next
      can(b, t === 'shade' && !ui.ramp ? 'Shade needs a ramp: choose two or more colours of the palette, then “Make a ramp”' : '', no?.message);
      mark(b, 'dr-dim', !!no);
    }
    ui.colour.forEach((c, k) => { const v = c ? `rgb(${c.slice(0, 3)})` : ''; if (this.squares[k].style.getPropertyValue('--c') !== v) this.squares[k].style.setProperty('--c', v); });
    const [left, right] = ui.colour.map(c => c ? 'draws' : 'erases');
    write(this.words, `L ${left}\nR ${right}`); put(this.words, 'title', buttonsText(ui.colour));
    const swap = `First and second colour. ${buttonsText(ui.colour)}. Press to swap them`;
    put(this.pair, 'aria-label', swap); put(this.pair, 'title', `${swap} (${keyOf('swap')})`);

    const mirror = ed.settings.mirror.on !== 'off';
    for (const [k, n] of Object.entries(this.options)) { const away = !has.has(k) || k === 'mirror' && mirror; if (n.hidden !== away) n.hidden = away; }
    for (const k of ['round', 'perfect', 'filled', 'connected', 'all']) if (has.has(k)) put(this.options[k], 'aria-pressed', !!o[k]);
    if (has.has('size')) {
      write(this.size, String(o.size)); put(this.size, 'aria-label', many(o.size, 'pixel'));
      can(this.options.size.firstChild, o.size <= 1 ? 'The brush is as small as it gets' : ''); can(this.options.size.lastChild, o.size >= MAX_BRUSH ? 'The brush is as large as it gets' : '');
      can(this.options.round, o.size < 3 ? 'A brush of 1 or 2 pixels is never round' : '');
      if (has.has('perfect')) can(this.options.perfect, o.size > 1 ? 'Only a brush of 1 pixel can be pixel-perfect' : '');
    }
    if (has.has('tolerance')) { if (+this.slider.value !== o.tolerance) this.slider.value = o.tolerance; write(this.amount, String(o.tolerance)); }
    for (const [k, is] of [['selection', !!ed.selection || !!ed.float], ['mirror', mirror], ['alpha', layer.lockAlpha]]) if (this.chips[k].hidden === is) this.chips[k].hidden = !is;
    for (const [k, is] of [['colours', this.sideOpen === 'colours'], ['layers', this.sideOpen === 'layers']]) put(this.sides[k], 'aria-pressed', is);

    write(this.name.firstChild, keep.name); put(this.name, 'title', `${keep.name}: rename, save as, earlier versions`);
    const since = ed.dirty && keep.unsavedSince ? `Not saved since ${clock(keep.unsavedSince)}` : '';
    mark(this.dot, 'dr-is', !!since); put(this.dot, 'aria-label', since || 'Saved'); put(this.dot, 'title', since || null);
    put(this.saveButton, 'aria-busy', keep.saving ? 'true' : null);
    can(this.undo, ed.canUndo || ed.work || ed.float ? '' : 'There is nothing to undo'); can(this.redo, ed.canRedo ? '' : 'There is nothing to redo');
    write(this.zoom, `${render.view.zoom < 1 ? render.view.zoom.toFixed(2) : render.view.zoom}×`); put(this.zoom, 'aria-label', `Zoom: ${render.view.zoom} times`); put(this.zoom, 'title', 'How large a pixel is shown');
    this.showTrouble();
    this.fitBar(`${ui.tool} ${keep.name} ${innerWidth}`, ['selection', 'mirror', 'alpha'].map(k => this.chips[k].hidden).join());
  }

  /** Words in the bar as far as there is room. What the words of the buttons need is measured with all chips and options of the tool there,
   *  so that a selection or the mirror moves nothing else; the chips have words when there is room now. */
  fitBar(tool, chips) {
    const { bar } = this, full = () => bar.scrollWidth > bar.clientWidth;
    if (this.barFor === tool && this.chipsFor === chips) return;
    if (this.barFor !== tool) {
      const mirror = HAS[this.ui.tool].includes('mirror'), were = [...Object.values(this.chips), ...(mirror ? [this.options.mirror] : [])].map(n => [n, n.hidden]);
      for (const [n] of were) n.hidden = false;
      bar.dataset.less = 1;
      if (full()) bar.dataset.less = 2;
      if (full()) bar.dataset.less = 3;
      for (const [n, was] of were) n.hidden = was;
      this.less = bar.dataset.less;
    }
    bar.dataset.less = this.less;
    if (this.less === '1') { bar.dataset.less = 0; if (full()) bar.dataset.less = 1; }
    this.barFor = tool; this.chipsFor = chips;
  }

  /** The line under the bar: the work is not being kept. It stays until that is over. A note of an opened file stays until it is pressed away. */
  showTrouble() {
    const { trouble } = this.keep, what = trouble ? `t${trouble.message}` : this.noted ? 'n' : '';
    if (this.lineShows === what) return;
    this.lineShows = what;
    this.line.hidden = !what;
    mark(this.line, 'dr-bad', !!trouble);
    put(this.line, 'role', trouble ? 'alert' : 'status');
    const b = (text, go) => h('button', { type: 'button', class: 'dr-btn', on: { click: go } }, text);
    this.line.replaceChildren(...!what ? [] : trouble ? [icon('triangle'), h('span', {}, `Your work has not been kept since ${clock(this.keep.keptAt ?? trouble.since)}. ${trouble.message} Easel goes on trying.`), b('Try now', () => this.keep.now().catch(() => {})), b('Save as…', () => this.saveAs())]
      : [h('span', {}, this.noted), b('OK', () => this.note(''))]);
  }
  note(text) { this.noted = text; this.showTrouble(); }

  // ---------------------------------------------------------------- why nothing happens
  /** One sentence at the pointer with the button that fixes it. Only the button can be pressed: the rest lets the pointer through. */
  why(reason, x, y) {
    this.noWhy();
    const { ed } = this, [text, fix, go] = {
      locked: ['This layer is locked.', 'Unlock', () => this.layer('Unlock a layer', { lock: false })],
      hidden: ['This layer is hidden.', 'Show it', () => this.layer('Show a layer', { show: true })],
      selection: ['That is outside the selection.', 'Select nothing', () => selectNone(ed)],
      alpha: ['Clear pixels are locked on this layer.', 'Unlock them', () => this.layer('Unlock transparent pixels', { lockAlpha: false })],
      outside: ['That is outside the picture.', 'Fit', () => this.render.fit()],
      playing: ['It is playing.', 'Stop', () => this.render.stop()],
    }[reason];
    const fixer = h('button', { type: 'button', tabindex: -1, class: 'dr-btn', on: { mousedown: e => e.preventDefault(), click: () => { this.noWhy(); go(); } } }, fix), node = h('div', { class: 'dr-why', role: 'status' }, h('span', {}, text), fixer);
    this.node.append(node);
    const w = node.offsetWidth, tall = node.offsetHeight, away = 18, r = this.canvas.getBoundingClientRect();
    node.style.left = `${Math.max(r.left + 4, Math.min(r.right - w - 4, x + away))}px`;
    node.style.top = `${y + away + tall <= r.bottom - 4 ? y + away : y - away - tall}px`;
    const press = e => { if (!fixer.contains(e.target)) this.noWhy(); }, timer = setTimeout(() => this.noWhy(), 4000);
    addEventListener('pointerdown', press, true);
    this.whyOff = () => { clearTimeout(timer); removeEventListener('pointerdown', press, true); node.remove(); };
  }
  noWhy() { this.whyOff?.(); this.whyOff = null; }
  layer(label, change) { this.ed.change(label, s => setLayer(s, this.ed.layer, change)); }

  // ---------------------------------------------------------------- menus and panels
  mirrorMenu(x, y) {
    const m = this.ed.settings.mirror, set = v => () => { this.ed.set({ mirror: { ...m, on: v } }); this.ui.changed(); };
    menu(x, y, [['Left and right', set('x'), { on: m.on === 'x' }], ['Above and below', set('y'), { on: m.on === 'y' }], ['Both', set('both'), { on: m.on === 'both' }], ['Off', set('off'), { on: m.on === 'off' }]]);
  }
  zoomMenu(x, y) {
    const { render } = this;
    menu(x, y, [['Show all of it', () => render.fit(), { key: keyOf('fit'), on: render.fitted }], null, ...ZOOMS.map(z => [`${z}×`, () => render.zoomTo(z), { on: render.view.zoom === z }])]);
  }
  nameMenu(x, y) {
    const { keep } = this;
    menu(x, y, [['Rename…', () => this.rename(), {}], ['Save as…', () => this.saveAs(), { key: keyOf('saveAs') }], ['Earlier versions…', () => this.versions(), { off: keep.path ? '' : 'It has not been saved yet' }], null,
      ['Export…', () => this.export(), { key: keyOf('export') }], ['Export again', () => this.exportAgain(), { key: keyOf('exportAgain'), off: this.lastExport ? '' : 'It has not been exported yet' }], ['Send to Review…', () => this.send(), { key: keyOf('send') }], null,
      ['New drawing…', () => fresh(this.api), { key: 'Ctrl+N' }]]);
  }
  /** Narrow windows: colours or layers over the canvas. */
  openSide(which) {
    this.sideOpen = NARROW.matches && which !== this.sideOpen ? which : null;
    this.panels.show(NARROW.matches ? this.sideOpen ?? 'colours' : null);
    mark(this.node, 'dr-sided', !!this.sideOpen);
    this.soon();
  }
  hide(bare) { this.bare = bare; this.openSide(null); mark(this.node, 'dr-bare', bare); if (bare) say(`The panels are away. ${keyOf('panels')} brings them back.`); }
  replaceColour() { if (this.bare) this.hide(false); if (NARROW.matches && this.sideOpen !== 'colours') this.openSide('colours'); this.panels.replace(); }

  // ---------------------------------------------------------------- saving, and what leaves the editor
  /** Gives true when it is saved. */
  async save(how = {}) {
    const { keep } = this, first = !keep.path, was = keep.name;
    try {
      const { name } = await keep.save(how);
      say(first || name !== was ? `Saved as “${name}”.` : 'Saved.');
      return true;
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      if (e.code === 'protected') {
        const { pick } = this.api, a = await ask({ title: 'It is not saved', text: e.message, buttons: [['Back', null], pick ? ['Choose a place…', 'pick'] : ['Save as…', 'as']] });
        if (a === 'as') return this.saveAs(keep.name);
        const to = a && await pick({ kind: 'easel', name: `${keep.name}.easel` });
        return to ? this.save({ to, replace: true }) : false;
      }
      if (e.code !== 'changed' && e.code !== 'exists') { await tell('It is not saved', `${e.message} ${e.code === 'gone' ? 'Easel goes on trying.' : 'Your work is still here.'}`); return false; }
      const a = await ask({ title: e.code === 'changed' ? 'The file was changed from outside' : 'There is a file with this name already', text: e.code === 'changed' ? 'Something else has written into this drawing since it was opened. Replacing it keeps an earlier version of that.' : e.message,
        buttons: [['Back', null], ['Replace', 'replace', { danger: true }], ['Save as a copy', 'copy']], first: 'copy' });
      return a === 'copy' ? this.saveAs(copyOf(keep.name)) : a === 'replace' ? this.save({ ...how, replace: true }) : false;
    }
  }
  async saveAs(name = this.keep.path ? copyOf(this.keep.name) : this.keep.name) {
    const { api, keep } = this, text = typed(name, { 'aria-label': 'Name' }), picks = api.pick ? [['Choose a place…', 'pick']] : [];
    let there = null;
    const a = await dialog({ title: 'Save as', text: keep.path ? 'The drawing you have now stays as it was last saved. You go on with the new one.' : '', body: [field('Name', text)], buttons: [['Cancel', null], ...picks, ['Save', 'save']], take: async v => {
      let to, replace = false;
      if (v === 'pick') {
        to = await api.pick({ kind: 'easel', name: `${text.value.trim() || keep.name}.easel` });
        if (!to) return 'No place was chosen.';
        replace = true;                       // Windows' dialog has asked already
      } else {
        const n = text.value.trim(), no = nameFault(n);
        if (no) return no;
        to = `drawings/${n}/${n}.easel`;
        replace = there === n;
      }
      try { await keep.save({ to, replace }); } catch (e) {
        if (e.code !== 'exists' && e.code !== 'changed') throw e;
        there = text.value.trim();
        return `There is a drawing “${there}” already. Take another name, or press Save again to replace it; its earlier version is kept.`;
      }
      return true;
    } });
    if (!a) return false;
    say(`Saved as “${keep.name}”.`);
    return true;
  }
  async rename() {
    const { keep } = this, name = typed(keep.name, { 'aria-label': 'Name' });
    await dialog({ title: 'Rename', body: [field('Name', name)], buttons: [['Cancel', null], ['Rename', 1]], take: async () => {
      const no = nameFault(name.value);
      if (no) return no;
      if (name.value.trim() !== keep.name) await keep.rename(name.value.trim());
      return true;
    } });
  }
  async versions() {
    const { ed, api, keep } = this;
    let list;
    try { ({ copies: list } = await api(`/api/draw/copies?id=${ed.info.id}${keep.path ? `&path=${encodeURIComponent(keep.path)}` : ''}`)); } catch (e) { if (!(e instanceof Refused)) throw e; await tell('Earlier versions', e.message); return; }
    if (!list.length) { await tell('Earlier versions', 'There are none yet. Easel keeps some by itself while you save.'); return; }
    const pick = h('select', { class: 'dr-field', 'aria-label': 'Version' }, ...list.map(c => h('option', { value: c.name }, `${day(c.at * 1000)}, ${clock(c.at * 1000)}`)));
    await dialog({ title: 'Earlier versions', text: 'It opens as a copy. This drawing stays as it is.', body: [field('Version', pick)], buttons: [['Cancel', null], ['Open as a copy', 1]], first: 1, take: async () => await open({ id: ed.info.id, copy: pick.value }, api) || 'This drawing is still open.' });
  }

  async export() {
    const { ed, keep, api } = this, { state: s } = ed, was = this.lastExport ?? JSON.parse(kept.get('export') ?? '{}'), one = s.frames.length < 2;
    const outside = !!keep.path && !keep.inside, picks = api.pick ? [['Choose a place…', 'pick']] : [], goes = outside && api.pick ? [] : [['Export', 'go']];
    const ending = { gif: 'gif', webp: 'webp' }, kinds = one ? [['PNG', 'png']] : [['PNG', 'png'], ['Every frame', 'frames'], ['Sheet', 'sheet'], ['GIF', 'gif'], ['WebP', 'webp']];
    const kind = pickOne('Kind', kinds, kinds.some(k => k[1] === was.kind) ? was.kind : 'png', () => show()), scale = pickOne('Size', [1, 2, 4, 8, 16].map(k => [`${k}×`, k]), was.scale ?? 1, () => show());
    const tag = h('select', { class: 'dr-field', on: { change: () => show() } }, h('option', { value: '' }, 'All frames'), ...s.tags.map((t, i) => h('option', { value: i }, `Tag “${t.name}”`)));
    const only = h('input', { type: 'checkbox' }), name = typed(keep.name, { 'aria-label': 'File name' }), says = h('p', { class: 'dr-says2' }), frames = field('Frames', tag);
    const show = () => {
      const t = s.tags[tag.value], k = scale.value, what = { png: `Frame ${ed.frame + 1} as one picture`, frames: 'One picture for each frame, numbered', sheet: 'All frames in one picture, and a JSON file with their places and times', gif: 'Plays everywhere; no half transparent pixels', webp: 'Plays in browsers, with every colour' }[kind.value];
      frames.hidden = kind.value === 'png' || !s.tags.length;
      write(says, `${what}. ${s.w * k} × ${s.h * k} pixels${kind.value === 'png' ? '' : `, ${many(t ? t.to - t.from + 1 : s.frames.length, 'frame')}`}.${keep.path ? '' : ` The drawing is saved first, as “${keep.name}”.`}${outside && !api.pick ? ` It goes into drawings/${keep.name}.` : ''}`);
    };
    show();
    let there = null;
    await dialog({ title: 'Export', body: [h('div', { class: 'dr-row2' }, h('span', {}, 'Kind'), kind.node), h('div', { class: 'dr-row2' }, h('span', {}, 'Size'), scale.node), frames, s.layers.length > 1 ? h('label', { class: 'dr-check' }, only, `Only the layer “${s.layers[ed.layer].name}”`) : null, field('File name', name), says].filter(Boolean),
      buttons: [['Cancel', null], ...picks, ...goes], first: goes.length ? 'go' : 'pick', take: async v => {
        const n = name.value.trim(), no = nameFault(n), end = ending[kind.value] ?? 'png';
        if (no) return no;
        if (!keep.path && !await this.save()) return 'It has to be saved first.';
        let to = `${keep.inside ? keep.path.replace(/[^/\\]+$/, '') : `drawings/${keep.name}/`}${n}.${end}`, replace = there === `${n}.${end}`;
        if (v === 'pick') { to = await api.pick({ kind: end, name: `${n}.${end}` }); if (!to) return 'No place was chosen.'; replace = true; }
        const how = { kind: kind.value, to, scale: scale.value, replace, layer: only.checked ? s.layers[ed.layer].id : null, frame: kind.value === 'png' ? s.frames[ed.frame].id : null, tag: kind.value === 'png' || tag.value === '' ? null : s.tags[tag.value].name, place: +tag.value };
        try { await this.exported(how); } catch (e) {
          if (e.code !== 'exists') throw e;
          there = `${n}.${end}`;
          return `${e.message} Take another name, or press Export again to replace it.`;
        }
        this.lastExport = { ...how, replace: true };      // he made these files here, so the same again may replace them
        kept.set('export', JSON.stringify({ kind: how.kind, scale: how.scale }));
        return true;
      } });
  }
  /** how: as the server takes it, but layer and frame by id and the tag by name: their places may have changed since. */
  async exported({ layer, frame, tag, place, ...how }) {
    const { ed } = this, { state: s } = ed, json = { ...how }, at = (list, id, what) => { const i = list.findIndex(x => x.id === id); if (i < 0) throw new Refused('missing', `The ${what} that was exported last is no longer there.`); return i; };
    if (layer !== null) json.layer = at(s.layers, layer, 'layer');
    if (frame !== null) json.frame = at(s.frames, frame, 'frame');
    if (tag !== null) {
      json.tag = s.tags[place]?.name === tag ? place : s.tags.findIndex(t => t.name === tag);
      if (json.tag < 0) throw new Refused('missing', `There is no tag “${tag}” any more.`);
    }
    ed.settle();
    const { paths } = await this.keep.out('export', () => json);
    say(exportedText(paths), this.api.show ? ['Show in folder', () => this.api.show(paths[0])] : null);
  }
  /** The same once more, without a question. */
  async exportAgain() {
    if (!this.lastExport) { await this.export(); return; }
    const { pick } = this.api, last = this.lastExport;
    try {
      try { await this.exported(last); } catch (e) {
        if (e.code !== 'protected') throw e;
        if (!pick) { await this.export(); return; }          // chosen in an earlier run: the place has to be chosen once more
        const to = await pick({ kind: last.to.split('.').pop(), name: last.to.split(/[/\\]/).pop() });
        if (!to) return;
        await this.exported({ ...last, to });
        this.lastExport = { ...last, to };
      }
    } catch (e) { if (!(e instanceof Refused)) throw e; await tell('It is not exported', e.message); }
  }
  async send() {
    const { ed, keep } = this;
    await dialog({ title: 'Send to Review', text: 'Puts it among the animations to judge. Nothing is approved.', buttons: [['Cancel', null], ['Send', 1]], first: 1, take: async () => {
      ed.settle();
      const r = await keep.out('send', () => ({ name: keep.name }));
      say('It is in Review now.');
      told('sent', r);
      return true;
    } });
  }
  /** F5: keep the work, then load the page again. */
  async reload() {
    try { await keepNow(); } catch (e) {
      if (!await ask({ title: 'The last changes are not kept', text: `${e.message} If the page is loaded again now, what you drew last is lost.`, buttons: [['Load again and lose it', true, { danger: true }], ['Stay', null]], first: null })) return;
    }
    location.reload();
  }
}
