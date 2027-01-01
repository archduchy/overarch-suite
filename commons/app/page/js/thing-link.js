/* Links on things: the small mark at the corner, and opening them. A web address opens in a new tab, only after a press by the person. */
import { world } from './geo.js';
import { $, B, S, boxOf, change, covered, el, frameOrder, gesture, get, icon, on, select, selected, toScreen, viewBox } from './core.js';
import { address } from './rich.js';
import { part, setLink } from './text.js';
import { closePop, pop } from './ui.js';
import { kind } from './kinds.js';
import { goTo, overlays, showBox, stage } from './view.js';
import { isThis } from './joined.js';
import { look } from './thing-look.js';
import { within } from './thing-places.js';
import { clearOf } from './thing-place.js';
import { link as okLink } from '../shared/schema.js';

export function openLink(u) {
  u = okLink(u); if (!u) return; if (u[0] === '#') { const o = get(u.slice(1)); if (!o || covered(o)) { S.toast('This link leads to something that is no longer there', { kind: 'warn' }); return; } const was = { ...B.cam }; select([o.id]); showBox(boxOf(o), 100, 1); S.toast('You followed a link', { ms: 9000, button: { text: 'Go back', run: () => goTo(was) } }); return; }
  if (navigator.userActivation && !navigator.userActivation.isActive) return; window.open(u, '_blank', 'noopener,noreferrer');
}
// What was typed or pasted as a link: a web or mail address, or the link to a thing on this board
export function asLink(s) { s = s.trim(); const m = /\/b\/([\w-]+)[^#]*#~?([\w-]{6,24})$/.exec(s); if (m && isThis(m[1]) && get(m[2])) return '#' + m[2]; return address(s); }
on('linkto', linkPop); on('linkbox', () => linkPop($('#bar')));
export function linkPop(at) { // for the part somebody is writing, or for the thing that is selected
  const p = part(), o = p ? null : selected()[0]; if (!p && !o) return; const had = p ? p.link || '' : o.url || '', t = el('input'), err = el('p', 'tip'), row = el('div', 'btns'), put = (u) => { closePop(); if (p) setLink(u); else if (u !== had) change([o.id], { url: u }, { gesture: gesture() }); }, go = () => { const u = asLink(t.value); if (!t.value.trim()) put(''); else if (u) put(u); else { err.textContent = 'This is not an address. Web pages, mail addresses and links to things on this board work.'; err.classList.add('bad'); t.focus(); } };
  t.type = 'text'; t.maxLength = 2000; t.value = had[0] === '#' ? '' : had; t.placeholder = had[0] === '#' ? 'Leads to: ' + nameIt(had) : 'www.example.com'; t.setAttribute('aria-label', 'Address'); t.autocomplete = 'off'; t.spellcheck = false; t.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!t.value.trim() && had[0] === '#') closePop(); else go(); } }; if (had) row.append(S.btn('Remove link', 'small', () => put('')), S.btn('Open', 'small', () => { closePop(); openLink(had); })); row.append(S.btn('Save', 'primary small', () => { if (!t.value.trim() && had[0] === '#') closePop(); else go(); }));
  const places = frameOrder().filter((f) => f.id !== o?.id).slice(0, 40), list = el('div', 'taglist scrolls'); for (const f of places) { const b = S.btn(f.tx || 'Frame', 'small full' + (had === '#' + f.id ? ' on' : ''), () => put('#' + f.id)); b.prepend(icon('frame')); list.append(b); }
  clearOf(pop(at, [t, err, row, ...(places.length ? [el('h4', '', 'Or a frame on this board'), list] : [])], { label: 'Link', focus: true }), at);
}
const nameIt = (u) => { const o = get(u.slice(1)); return o ? (o.tx || '').split('\n')[0].slice(0, 60) || kind(o).name : 'something that is gone'; };
export const placeName = (u) => (u[0] === '#' ? 'To another place on this board' : u.length > 90 ? u.slice(0, 88) + '…' : u);
// Where the mark of a thing is on the screen: at its upper right corner, outside
function markOf(o) { const z = B.cam.z; if (Math.max(o.w, o.h) * z < 26) return null; const [x, y] = toScreen(...world(o, o.x + o.w, o.y)); return [x - 2, y - 2]; }
let shown = [];
overlays.unshift((k) => {
  shown = []; const v = viewBox(); if (!B.dragging) for (const id of within(v.x, v.y, v.w, v.h, { small: 26 / B.cam.z })) { const o = get(id); if (!o?.url || B.crop?.id === id) continue; const m = markOf(o); if (!m) continue; shown.push([m, o]); if (shown.length > 400) break; const [x, y] = m;
    k.fillStyle = look.light ? '#fff' : '#26262d'; k.strokeStyle = look.light ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.2)'; k.lineWidth = 1; k.beginPath(); k.arc(x, y, 10, 0, 7); k.fill(); k.stroke();
    k.strokeStyle = look.blue; k.lineWidth = 1.6; k.lineCap = k.lineJoin = 'round'; k.beginPath(); if (o.url[0] === '#') { k.moveTo(x - 4, y); k.lineTo(x + 4, y); k.moveTo(x + 1, y - 3); k.lineTo(x + 4, y); k.lineTo(x + 1, y + 3); } else { k.moveTo(x - 3.5, y + 3.5); k.lineTo(x + 3.5, y - 3.5); k.moveTo(x - 1.5, y - 3.5); k.lineTo(x + 3.5, y - 3.5); k.lineTo(x + 3.5, y + 1.5); } k.stroke(); k.lineCap = 'butt'; }
});
const at = (sx, sy) => { for (let i = shown.length - 1; i >= 0; i--) if (Math.hypot(shown[i][0][0] - sx, shown[i][0][1] - sy) < 12) return shown[i][1]; return null; };
export const linkPin = (sx, sy) => { const o = at(sx, sy); return o ? { tap: () => openLink(o.url), up() {} } : null; };

// The address in words while the mouse is over a mark or a link in a text
const tip = el('div', 'linktip float'); tip.hidden = true; stage.append(tip);
const say1 = () => {
  const m = B.mouse; let u = '', x = 0, y = 0; if (m && !B.dragging) { const o = at(...m); if (o) { u = o.url; [x, y] = m; } else if (stage.style.cursor === 'pointer' && B.linkAt) { u = B.linkAt(...m) || ''; [x, y] = m; } }
  tip.hidden = !u; if (u) { tip.textContent = placeName(u); tip.style.transform = `translate(${Math.round(Math.min(x + 12, Math.max(0, B.size.w - tip.offsetWidth - 10)))}px,${Math.round(Math.min(y + 18, B.size.h - 40))}px)`; }
};
on('mouse', say1); for (const n of ['change', 'sel', 'cam', 'drag']) on(n, () => { if (!tip.hidden) say1(); }); // not left behind when what it is about is gone
