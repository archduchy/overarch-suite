/* The chat of the board: one list for everybody, it stays with the board. */
import { newId } from '../shared/schema.js';
import { B, S, canTalk, edit, el, isHost, keep, me, nameOf, on, say } from './core.js';
import { act } from './together-keys.js';
import { said, toMe, writeField, named } from './together-write.js';
import { closeSide, iconBtn, side, sideOpen } from './ui.js';

const all = () => [...B.sync.view.values()].filter((o) => o.t === 'say').sort((a, b) => (a.at || Infinity) - (b.at || Infinity) || (a.id < b.id ? -1 : 1)); let read = null, box = null, field = null, from = 0, had = new Set(), first = true;
export const chatRead = () => seen(); const seen = () => (read ??= keep.get('chat:' + B.id, 0)), fresh = () => all().filter((o) => o.by !== me() && (o.at || 0) > seen()).length;
export const chatBtn = iconBtn('chat', 'Chat', () => chat(chatBtn), 'iconbtn'), num = el('span', 'num'); num.hidden = true; chatBtn.append(num);
function count() { const n = fresh(); num.hidden = !n; num.textContent = n > 99 ? '99+' : n; chatBtn.title = 'Chat' + (n ? `: ${n} new` : ''); chatBtn.setAttribute('aria-label', chatBtn.title); }
function sawAll() { const l = all(), t = l.reduce((a, o) => Math.max(a, o.at || 0), 0); if (t > seen()) { read = t; keep.set('chat:' + B.id, t); say('read'); } count(); }
function draw(down) {
  if (!box?.isConnected) return; const low = down || box.scrollHeight - box.scrollTop - box.clientHeight < 40, l = all(), focus = box.contains(document.activeElement) ? document.activeElement.dataset.k : ''; if (box.querySelector('textarea')) return; box.replaceChildren(); let day = '', line = false;
  if (!l.length) box.append(el('p', 'empty', canTalk() ? 'Nothing written yet. Everybody on this board can read the chat, and it stays here.' : 'Nothing written yet.'));
  for (const o of l.slice(-500)) { const d = S.when(new Date(o.at || Date.now())).slice(0, 10); if (d !== day) { day = d; box.append(el('div', 'dayline', new Date(o.at || Date.now()).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))); } if (!line && from && (o.at || 0) > from && o.by !== me()) { line = true; box.append(el('div', 'dayline new', 'New')); }
    box.append(said(o, canTalk() && (o.by === me() || isHost()) ? [{ text: 'Delete', icon: 'trash', danger: true, run: () => edit([['-', o.id]], { undo: false }) }] : [], (v) => edit([['=', o.id, { tx: v.slice(0, 1000), mn: named(v) }]], { undo: false }))); }
  if (low) box.scrollTop = box.scrollHeight; if (focus) [...box.querySelectorAll('[data-k]')].find((n) => n.dataset.k === focus)?.focus({ preventScroll: true }); if (!document.hidden) sawAll();
}
export function chat(at) {
  from = seen() || 1; side('chat', 'Chat', (b) => {
    b.classList.add('chatbody'); box = el('div', 'chatlist'); box.setAttribute('role', 'log'); box.setAttribute('aria-label', 'Chat'); b.append(box); if (canTalk()) { field = writeField('Write to everybody', 'Send', (v) => { if (B.sync.state === 'out') return false; const ok = edit([['+', { id: newId(), t: 'say', tx: v, mn: named(v) }]], { undo: false }); from = 0; draw(true); return ok; }, { max: 1000, leave: closeSide }); field.firstChild.dataset.first = 1; b.append(field); } draw(true);
  }, at?.nodeType ? at : null); draw(true);
}
on('change', (ids) => {
  if (!B.sync.me) return; if (sideOpen() === 'chat') draw(); else count(); if (!ids) { had = new Set(all().map((o) => o.id)); first = false; return; } if (first) return;
  for (const id of ids) { const o = B.sync.view.get(id); if (o?.t !== 'say' || had.has(id)) continue; had.add(id); if (o.by !== me() && o.at && Date.now() + B.sync.skew - o.at < 20_000 && toMe(o) && sideOpen() !== 'chat') call = S.toast(`${nameOf(o.by)} wrote to you in the chat`, { ms: 9000, button: { text: 'Show', run: () => { if (sideOpen() !== 'chat') chat(chatBtn); } } }); }
}); on('live', () => { first = false; count(); if (sideOpen() === 'chat') draw(); }); on('members', () => { if (sideOpen() === 'chat') draw(); }); on('role', () => { if (sideOpen() === 'chat') { closeSide(); chat(chatBtn); } }); document.addEventListener('visibilitychange', () => { if (!document.hidden && sideOpen() === 'chat') sawAll(); });
act('chat', { text: 'Chat', icon: 'chat', run: () => chat(chatBtn) });
let call = null; on('side', () => { if (['chat', 'bell'].includes(sideOpen())) { call?.shut(); call = null; } });
