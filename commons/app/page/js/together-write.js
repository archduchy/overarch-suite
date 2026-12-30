/* Writing to each other, for comments and the board chat: a field that grows, naming people with @, one written thing with its small reactions. */
import { EVERYONE, newId } from '../shared/schema.js';
import { B, S, canTalk, clock, colorOf, edit, el, icon, isHost, me, nameOf, on, proofed } from './core.js';
import { may } from './together-rights.js';
import { face, iconBtn } from './ui.js';

const ALL = { id: EVERYONE, name: 'everyone' }, people = () => [...[...B.sync.members.values()].filter((m) => !m.ban), ALL], fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), word = /[\p{L}\p{N}_]/u;
// The text cut into pieces: [words, member or null]. The longest name that fits counts.
export function pieces(tx) {
  const l = people().filter((m) => m.name.length > 1).sort((a, b) => b.name.length - a.name.length), low = tx.toLowerCase(), out = []; let from = 0, i = 0;
  while ((i = low.indexOf('@', i)) >= 0) { const m = l.find((x) => low.startsWith(x.name.toLowerCase(), i + 1) && !word.test(tx[i + 1 + x.name.length] || ' ')); if (!m) { i++; continue; } if (i > from) out.push([tx.slice(from, i), null]); from = i + 1 + m.name.length; out.push([tx.slice(i, from), m.id]); i = from; }
  if (from < tx.length) out.push([tx.slice(from), null]); return out;
}
export const named = (tx) => [...new Set(pieces(tx).map((p) => p[1]).filter(Boolean))].slice(0, 20), toMe = (o) => (o.mn?.includes(me()) || o.mn?.includes(EVERYONE) || (!o.mn?.length && pieces(o.tx).some((p) => p[1] === me()))) && o.by !== me();
export const words = (tx, cls = 'copyable') => { const p = el('p', cls); for (const [t, m] of pieces(tx)) p.append(m ? el('b', 'at' + (m === me() || m === EVERYONE ? ' mine' : ''), t) : t); return p; };

// ---- the list of names that opens behind an @
function names(t) {
  let box = null, l = [], at = 0, from = -1; const shut = () => { box?.remove(); box = null; t.removeAttribute('aria-activedescendant'); t.setAttribute('aria-expanded', 'false'); };
  const pick = (m) => { t.setRangeText('@' + m.name + ' ', from, t.selectionStart, 'end'); shut(); t.focus(); t.oninput?.(); };
  const look = () => {
    const s = t.value.slice(0, t.selectionStart), i = s.lastIndexOf('@'), q = s.slice(i + 1); if (i < 0 || (i && !/[\s([{]/.test(s[i - 1])) || q.length > 30 || /\n/.test(q)) { shut(); return; } const f = fold(q); l = people().filter((m) => m.id !== me() && (fold(m.name).startsWith(f) || (f && fold(m.name).includes(' ' + f)))).slice(0, 7); if (!l.length) { shut(); return; }
    from = i; at = Math.min(at, l.length - 1); if (!box) { box = el('div', 'names float'); box.setAttribute('role', 'listbox'); box.id = 'names' + newId(4); document.body.append(box); t.setAttribute('aria-controls', box.id); t.setAttribute('aria-expanded', 'true'); at = 0; } box.replaceChildren(); l.forEach((m, k) => { const b = el('div', 'lrow' + (k === at ? ' on' : '')); b.id = box.id + k; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(k === at)); b.append(m === ALL ? icon('users') : face(m.name, colorOf(m.id)), el('span', 'lt', m === ALL ? 'everyone on this board' : m.name)); b.onpointerdown = (e) => { e.preventDefault(); pick(m); }; box.append(b); }); t.setAttribute('aria-activedescendant', box.id + at);
    const r = t.getBoundingClientRect(), h = box.offsetHeight; box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + 'px'; box.style.top = (r.top - h - 6 > 8 ? r.top - h - 6 : r.bottom + 6) + 'px';
  };
  t.addEventListener('input', look); t.addEventListener('click', look); t.addEventListener('blur', () => setTimeout(shut, 0)); t.setAttribute('role', 'combobox'); t.setAttribute('aria-autocomplete', 'list'); t.setAttribute('aria-expanded', 'false');
  return (e) => { if (!box) return false; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length; look(); } else if (e.key === 'Enter' || e.key === 'Tab') pick(l[at]); else if (e.key === 'Escape') shut(); else return false; e.preventDefault(); e.stopPropagation(); return true; };
}
export function writeField(hold, send, run, o = {}) { // Enter sends, Shift+Enter makes a new line
  const f = el('form', 'say'), t = proofed(el('textarea')), b = S.btn(send, 'primary small'); b.type = 'submit'; t.rows = 1; t.placeholder = hold; t.setAttribute('aria-label', hold); t.maxLength = o.max || 5000; const list = names(t);
  t.oninput = () => { t.style.height = '0'; t.style.height = Math.min(160, t.scrollHeight + 2) + 'px'; }; t.onkeydown = (e) => { if (e.isComposing || list(e)) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); o.leave?.(); } };
  f.onsubmit = (e) => { e.preventDefault(); const v = t.value.trim(); if (!v) return; t.value = ''; if (run(v) === false) t.value = v; t.oninput(); }; // emptied first: run may draw the place anew and carry over what is still in the field
  f.append(t, b); return f;
}

// ---- small reactions under something written
const SIGNS = ['👍', '❤️', '😂', '🎉', '👀', '✅'];
let stamp = 0; on('change', () => { stamp++; });
export const signsOf = (() => { let of = '', all = new Map(); return (id) => { if (of !== B.sync.view.size + ':' + stamp) { of = B.sync.view.size + ':' + stamp; all = new Map(); for (const o of B.sync.view.values()) if (o.t === 'rea') { if (!all.has(o.o)) all.set(o.o, []); all.get(o.o).push(o); } } return all.get(id) || []; }; })();
const sign = (o, e) => { const had = signsOf(o.id).find((r) => r.e === e && r.by === me()); edit([had ? ['-', had.id] : ['+', { id: newId(), t: 'rea', o: o.id, e }]], { undo: false }); };
// One written thing. more: rows for its menu; changed(text): saves another text
export function said(o, more = [], changed) {
  const d = el('div', 'said'), h = el('div', 'who'), t = words(o.tx), mine = o.by === me(), rows = [...more]; h.append(face(nameOf(o.by), colorOf(o.by)), el('b', '', nameOf(o.by)), el('time', '', o.at ? clock(o.at) : 'now')); d.dataset.id = o.id;
  if (canTalk() && may('react')) { const s = iconBtn('smile', 'React', () => S.menu(s, SIGNS.map((e) => ({ text: e, on: signsOf(o.id).some((r) => r.e === e && r.by === me()), run: () => sign(o, e) })), { label: 'React' }), 'x'); s.dataset.k = 's' + o.id; h.append(s); }
  if (canTalk() && (mine || isHost()) && changed) rows.unshift({ text: 'Change', icon: 'edit', run: () => { const f = writeField('Your text', 'Save', (v) => { f.replaceWith(t); changed(v); }, { leave: () => f.replaceWith(t) }); f.firstChild.value = o.tx; t.replaceWith(f); f.firstChild.focus(); f.firstChild.oninput(); } });
  if (rows.length) { const m = iconBtn('more', 'More', () => S.menu(m, rows, { label: 'More' }), 'x'); m.dataset.k = 'm' + o.id; h.append(m); } d.append(h, t);
  const l = signsOf(o.id); if (l.length) { const r = el('div', 'signs'), by = new Map(); for (const x of l) { if (!by.has(x.e)) by.set(x.e, []); by.get(x.e).push(x.by); } for (const [e, who] of by) { const b = el('button', 'sign1' + (who.includes(me()) ? ' on' : ''), `${e} ${who.length}`); b.type = 'button'; b.title = who.map(nameOf).join(', '); b.setAttribute('aria-label', `${e}: ${b.title}`); b.setAttribute('aria-pressed', String(who.includes(me()))); b.disabled = !canTalk() || !may('react'); b.onclick = () => sign(o, e); r.append(b); } d.append(r); } return d;
}
