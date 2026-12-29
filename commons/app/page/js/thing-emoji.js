/* Emojis: the searchable picker, and emojis as things on the board. The pictures come from the font of the system. */
import { EMOJI } from './thing-emoji-list.js';
import { B, add, canEdit, el, gesture, keep, middle, on, round, say } from './core.js';
import { closePop, pop } from './ui.js';
import { insertText } from './text.js';
import { setTool } from './tools.js';

const used = () => keep.get('emojis', []).filter((e) => typeof e === 'string' && e.length <= 16).slice(0, 18);
const use = (e) => keep.set('emojis', [e, ...used().filter((x) => x !== e)].slice(0, 18));
const rows = EMOJI.map(([name, l]) => [name, l.split('|').map((s) => { const i = s.indexOf(' '); return [s.slice(0, i), s.slice(i + 1)]; })]);
export function emojiPicker(run) { // -> nodes for a pop
  const find = el('input'), box = el('div', 'emobox scrolls'), nav = el('div', 'emonav'), cell = ([e, name]) => { const b = el('button', 'emo', e); b.type = 'button'; b.title = name; b.setAttribute('aria-label', name || 'Emoji ' + e); b.onclick = () => { use(e); run(e); }; return b; };
  find.type = 'search'; find.placeholder = 'Search emojis'; find.setAttribute('aria-label', 'Search emojis'); find.autocomplete = 'off'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Emojis');
  const part = (name, l) => { const h = el('h4', '', name), g = el('div', 'emogrid'); g.append(...l.map(cell)); return [h, g]; };
  const draw = () => {
    const q = find.value.trim().toLowerCase().split(/\s+/).filter(Boolean); box.replaceChildren(); nav.hidden = q.length > 0; box.classList.toggle('few', q.length > 0); if (q.length) { const l = rows.flatMap((r) => r[1]).filter(([e, n]) => q.every((w) => n.includes(w) || e === w)).sort((a, b) => b[1].split(' ').includes(q[0]) - a[1].split(' ').includes(q[0])); box.append(...(l.length ? part('Found', l.slice(0, 120)) : [el('p', 'tip', 'Nothing found')])); return; }
    const u = used(); if (u.length) box.append(...part('Used lately', u.map((e) => [e, '']))); for (const [name, l] of rows) box.append(...part(name, l));
  };
  for (const [name, l] of rows) { const b = el('button', 'emo', l[0][0]); b.type = 'button'; b.title = name; b.setAttribute('aria-label', name); b.onclick = () => { const h = [...box.querySelectorAll('h4')].find((x) => x.textContent === name); if (h) box.scrollTop = h.offsetTop - box.offsetTop; }; nav.append(b); }
  find.oninput = draw; find.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); box.querySelector('.emogrid button')?.click(); } }; draw(); return [find, nav, box];
}
export function pickEmoji(at, run, label = 'Emojis', side) { const w = el('div', 'emowrap'); w.append(...emojiPicker((e) => { closePop(); run(e); })); return pop(at, w, { label, side, focus: true }); }
// On the board, in the middle of the screen, or into the text somebody is writing
export function putEmoji(e, at) {
  if (B.editing) { insertText(e); return; } if (!canEdit()) return; if (B.tool !== 'select') setTool('select'); const s = round(90 / Math.min(1, Math.max(0.05, B.cam.z)) / Math.max(1, B.cam.z)), [x, y] = at || middle(), n = add([{ t: 'emo', x: round(x - s / 2), y: round(y - s / 2), w: s, h: s, tx: e }], { gesture: gesture() }); if (n.length) say('put');
}
on('emoji', (at) => pickEmoji(at, (e) => putEmoji(e), 'Emojis', 'right'));
