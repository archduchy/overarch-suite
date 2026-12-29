/* Little signs between people: words at the mouse, the pointer with its trace, flying reactions, hands. Nothing of this is kept. */
import { $, B, S, colorOf, el, me, nameOf, on, say, toBoard, toScreen } from './core.js';
import { overlays, paint, stage } from './view.js';
import { FONT } from './draw.js';
import { ON_BOARD } from './actions.js';
import { TOOLS, setTool } from './tools.js';
import { act } from './together-keys.js';
import { may } from './together-rights.js';
import { live, off, send } from './together-bits.js';
import { myHand, raise } from './people.js';
import { closePop, face, iconBtn, pop } from './ui.js';

// ---- words at the mouse
const field = el('input', 'words'); field.type = 'text'; field.maxLength = 200; field.placeholder = 'Say something'; field.setAttribute('aria-label', 'Words at your mouse'); field.autocomplete = 'off'; let end = 0, hush = 0;
const put = () => { const [x, y] = B.wordsAt; field.style.left = Math.max(4, Math.min(x + 14, B.size.w - 190)) + 'px'; field.style.top = Math.max(4, Math.min(y + 18, B.size.h - 44)) + 'px'; };
function wait() { clearTimeout(end); end = setTimeout(quit, 9000); } // it goes by itself
export function words() {
  if (!live()) { S.toast('Not connected right now', { kind: 'warn' }); return; } if (field.isConnected) { field.focus(); return; } B.wordsAt = B.mouse || B.wordsAt || [B.size.w / 2, B.size.h / 2]; B.words = ''; field.value = ''; field.style.setProperty('--c', colorOf(me())); stage.append(field); put(); field.focus({ preventScroll: true }); wait(); say('words');
}
function quit() { clearTimeout(end); clearTimeout(hush); if (!field.isConnected) return; const had = document.activeElement === field; B.words = undefined; field.remove(); if (had) stage.focus({ preventScroll: true }); say('words'); paint(false); }
field.oninput = () => { clearTimeout(hush); B.words = field.value; wait(); say('words'); }; field.onblur = () => { if (!field.value) quit(); };
field.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); quit(); } else if (e.key === 'Enter') { e.preventDefault(); field.value = ''; clearTimeout(hush); hush = setTimeout(() => { B.words = field.value; say('words'); }, 4000); wait(); } }; // the words stay for the others a moment
on('mouse', () => { if (B.mouse && B.words !== undefined) { B.wordsAt = B.mouse; put(); } });
const wrap = (k, t, most) => { const out = []; let l = ''; for (const w of t.split(' ')) { const n = l ? l + ' ' + w : w; if (l && k.measureText(n).width > most) { out.push(l); l = w; } else l = n; while (k.measureText(l).width > most && l.length > 1) { let i = l.length; while (i > 1 && k.measureText(l.slice(0, i)).width > most) i--; out.push(l.slice(0, i)); l = l.slice(i); } } out.push(l); return out.slice(0, 8); };
const glide = new Map(); // peer -> where its words are drawn now
overlays.push((k, dt) => {
  if (!B.set.cursors) return false; let more = false; for (const id of glide.keys()) if (!B.sync.peers.get(id)?.c) glide.delete(id);
  for (const [id, p] of B.sync.peers) { if (!p.c || p.x === undefined) continue; let s = glide.get(id); if (!s) glide.set(id, s = { x: p.x, y: p.y }); const q = 1 - Math.exp(-dt / 45); s.x += (p.x - s.x) * q; s.y += (p.y - s.y) * q; if (Math.hypot(p.x - s.x, p.y - s.y) * B.cam.z > 0.4) more = true;
    const [x, y] = toScreen(s.x, s.y); if (x < -260 || y < -200 || x > B.size.w || y > B.size.h) continue; k.font = `500 14px ${FONT}`; const l = wrap(k, p.c, 240), w = Math.max(...l.map((t) => k.measureText(t).width)) + 22, h = l.length * 19 + 12; k.fillStyle = colorOf(p.m); k.beginPath(); k.roundRect(x + 12, y + 38, w, h, 12); k.fill(); k.fillStyle = '#fff'; k.textAlign = 'left'; k.textBaseline = 'middle'; l.forEach((t, i) => k.fillText(t, x + 23, y + 38 + 16 + i * 19)); }
  return more;
});

// ---- the pointer: a dot with a trace that fades
const LAST = 900, traces = new Map(); // peer or 'me' -> [[x, y, when]]
const mark = (id, x, y) => { let l = traces.get(id); if (!l) traces.set(id, l = []); const e = l[l.length - 1]; if (!e || e[0] !== x || e[1] !== y) l.push([x, y, performance.now()]); if (l.length > 200) l.shift(); paint(false); };
on('mouse', () => { if (B.tool === 'pointer' && B.mouse) mark('me', ...toBoard(...B.mouse)); }); on('peers', () => { for (const [id, p] of B.sync.peers) if (p.l && p.x !== undefined) mark(id, p.x, p.y); });
overlays.push((k) => {
  const now = performance.now(); let more = false; for (const [id, l] of traces) {
    while (l.length > 1 && now - l[0][2] > LAST) l.shift(); const p = B.sync.peers.get(id), on = id === 'me' ? B.tool === 'pointer' && B.mouse : p?.l; if (!on) { traces.delete(id); continue; } if (!B.set.cursors && id !== 'me') continue; const col = id === 'me' ? '#ff3b30' : colorOf(p.m); k.strokeStyle = k.fillStyle = col; k.lineCap = 'round';
    for (let i = 1; i < l.length; i++) { const f = Math.max(0, 1 - (now - l[i][2]) / LAST), [x1, y1] = toScreen(l[i - 1][0], l[i - 1][1]), [x2, y2] = toScreen(l[i][0], l[i][1]); k.globalAlpha = f * 0.8; k.lineWidth = 2 + 5 * f; k.beginPath(); k.moveTo(x1, y1); k.lineTo(x2, y2); k.stroke(); } const e = l[l.length - 1], [x, y] = toScreen(e[0], e[1]); k.globalAlpha = 0.28; k.beginPath(); k.arc(x, y, 12, 0, 7); k.fill(); k.globalAlpha = 1; k.beginPath(); k.arc(x, y, 5, 0, 7); k.fill(); if (l.length > 1) more = true;
  } return more;
});
TOOLS.pointer = { key: 'K', icon: 'ray', name: 'Pointer', hidden: true, cursor: 'none', start: () => ({ move() {}, up() {}, tap() {}, cancel() {} }) }; on('tool', () => paint(false));

// ---- reactions fly up over the board, with the face of who sent them
// The help in the middle of an empty board steps back while somebody's mouse, words or pointer are there
const clearHelp = () => { const n = $('.start:not([hidden])'); if (!n) return; const r = n.getBoundingClientRect(), hit = ([x, y]) => x > r.left - B.size.left - 150 && x < r.right - B.size.left + 20 && y > r.top - B.size.top - 80 && y < r.bottom - B.size.top + 20; n.classList.toggle('faint', B.words !== undefined || B.tool === 'pointer' || (B.set.cursors && [...B.sync.peers.values()].some((p) => p.x !== undefined && hit(toScreen(p.x, p.y))))); }; for (const n of ['peers', 'words', 'tool', 'cam', 'change']) on(n, () => { if (B.sync?.me) clearHelp(); });
export const SIX = ['👍', '❤️', '😂', '🎉', '👏', '🤔']; const sky = el('div'); sky.id = 'sky'; sky.setAttribute('aria-hidden', 'true'); stage.append(sky);
export const fly = (e) => send({ t: 'fly', e });
on('fly', ({ m, e }) => { if (B.set.fly === false || document.hidden || sky.childElementCount > 40) return; const n = el('div', 'flying'), f = face(nameOf(m), colorOf(m)); n.append(el('span', 'emo', e), f); n.style.left = 50 + (Math.random() * 24 - 12) + '%'; n.style.setProperty('--dx', Math.round(Math.random() * 80 - 40) + 'px'); sky.append(n); setTimeout(() => n.remove(), window.Look.calm() ? 2200 : 3800); });
export function reactions(at) {
  const g = el('div', 'six'); for (const e of SIX) { const b = off(el('button', 'tool emo', e)); b.type = 'button'; b.setAttribute('aria-label', 'Send ' + e); b.onclick = () => fly(e); g.append(b); }
  const h = off(S.btn(myHand() ? 'Lower my hand' : 'Raise hand', 'small', () => { closePop(); raise(); })); h.prepend(S.icon('hand')); pop(at?.nodeType ? at : smile.isConnected && smile.offsetWidth ? smile : $('#title'), may('react') ? [g, h] : [h], { label: 'Reactions' });
}
export const smile = iconBtn('smile', 'Reactions and raising a hand', () => reactions(smile), 'iconbtn');
act('words', { text: 'Words at your mouse', icon: 'type', keys: ['/', ','], when: () => matchMedia('(any-pointer: fine)').matches, run: () => setTimeout(words, 0) });
act('react', { text: 'Reactions', icon: 'smile', run: reactions }); act('hand', { text: 'Raise or lower your hand', icon: 'hand', run: () => raise() });
ON_BOARD.splice(ON_BOARD.indexOf('search'), 0, 'words', '-');
