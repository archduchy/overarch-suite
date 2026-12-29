/* Tags on notes (and cards): small coloured words, shared by the whole board. */
import { NOTE_COLORS, newId } from '../shared/schema.js';
import { B, S, canEdit, edit, el, gesture, icon, selected } from './core.js';
import { paper } from './thing-look.js';
import { closePop, iconBtn, pop, swatches } from './ui.js';
import { clearOf } from './thing-place.js';

const MOST = 8, COLORS = ['blue', 'green', 'yellow', 'orange', 'red', 'pink', 'violet', 'teal', 'gray'];
export const tags = () => [...B.sync.view.values()].filter((o) => o.t === 'tag' && o.tx.trim()).sort((a, b) => a.tx.localeCompare(b.tx));
const taggable = () => selected().filter((o) => (o.t === 'note' || o.t === 'card') && !o.lk);
const set = (l, id, y, g = gesture()) => { let full = false; const steps = []; for (const o of l) { const had = (o.tg || []).filter((t) => B.sync.view.has(t)), has = had.includes(id); if (y === has) continue; if (y && had.length >= MOST) { full = true; continue; } steps.push(['=', o.id, { tg: y ? [...had, id] : had.filter((t) => t !== id) }]); } if (full) S.toast(`A note can have ${MOST} tags`, { kind: 'warn' }); if (steps.length) edit(steps, { gesture: g }); };
export function tagPop(at) {
  const box = el('div', 'taglist scrolls'), t = el('input'); t.type = 'text'; t.maxLength = 30; t.placeholder = 'Search or make a tag'; t.setAttribute('aria-label', 'Search or make a tag'); t.autocomplete = 'off';
  const make = () => { const tx = t.value.trim(); if (!tx) return; const l = taggable(), had = tags().find((x) => x.tx.toLowerCase() === tx.toLowerCase()), g = gesture(); let id = had?.id; if (!had) { id = newId(); if (!edit([['+', { id, t: 'tag', tx, c: COLORS[tags().length % COLORS.length] }]], { gesture: g })) return; } set(l, id, true, g); t.value = ''; draw(); };
  const change = (g, b) => { const name = el('input'), done = S.btn('Done', 'primary small', () => { const tx = name.value.trim(); if (tx && tx !== g.tx) edit([['=', g.id, { tx }]], { gesture: gesture() }); pops(); }), pops = () => { closePop(); tagPop(at); }, del = S.btn('Delete tag', 'small', () => { const gg = gesture(), steps = []; for (const o of B.sync.view.values()) if (o.tg?.includes(g.id)) steps.push(['=', o.id, { tg: o.tg.filter((x) => x !== g.id) }]); edit([...steps, ['-', g.id]], { gesture: gg }); pops(); });
    name.type = 'text'; name.maxLength = 30; name.value = g.tx; name.setAttribute('aria-label', 'Name of the tag'); name.onkeydown = (e) => { if (e.key === 'Enter') done.click(); }; const row = el('div', 'btns'); row.append(del, done); closePop(); pop(at, [name, swatches(NOTE_COLORS, g.c, (c) => edit([['=', g.id, { c }]], { gesture: gesture() }), { note: true, cols: 7, label: 'Colour of the tag' }), row], { label: 'Change tag', focus: true }); };
  const draw = () => {
    const q = t.value.trim().toLowerCase(), l = taggable(), all = tags(), show = all.filter((x) => x.tx.toLowerCase().includes(q)); box.replaceChildren();
    for (const g of show) { const n = l.filter((o) => o.tg?.includes(g.id)).length, row = el('div', 'tagrow'), b = el('button', 'tagpick'), c = el('i', 'tick' + (n ? ' on' : '')), chip = el('span', 'tagchip', g.tx); chip.style.setProperty('--c', paper(g.c)); b.type = 'button'; b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', n === l.length ? 'true' : n ? 'mixed' : 'false'); if (n) c.append(icon(n === l.length ? 'check' : 'mini')); b.append(c, chip); b.onclick = () => { set(taggable(), g.id, n < l.length); draw(); }; row.append(b, iconBtn('edit', `Change "${g.tx}"`, (e, k) => change(g, k), 'x')); box.append(row); }
    if (q && !all.some((x) => x.tx.toLowerCase() === q)) { const b = S.btn(`Make "${t.value.trim()}"`, 'small full', make); b.prepend(icon('plus')); box.append(b); } else if (!all.length) box.append(el('p', 'tip', 'Type a word and press Enter.'));
  };
  t.oninput = draw; t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); make(); } }; draw(); if (canEdit()) clearOf(pop(at, [t, box], { label: 'Tags', focus: true }), at);
}
