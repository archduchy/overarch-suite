/* Frames: the list at the right (order, left out, notes), and showing them one after the other. Whoever shows leads; the others are taken along and may look around. */
import { $, B, S, canEdit, edit, el, frameOrder, frames, gesture, get, icon, isHost, me, nameOf, on, proofed, say, select } from './core.js';
import { loose, overlays, paint } from './view.js';
import { look } from './draw.js';
import { inside } from './acts.js';
import { render } from './clip.js';
import { finish } from './text.js';
import { setTool } from './tools.js';
import { act, beforeKeys } from './together-keys.js';
import { live, off, place, send, titleOf } from './together-bits.js';
import { follow, here, onFrame, shown, toFrame } from './people.js';
import { closePop, closeSide, iconBtn, plural, pop, popped, redraw, side, sideOpen, strip } from './ui.js';

const Q = () => B.sync?.side?.show, mine = () => !!Q() && Q().by === me(), root = document.documentElement;
// Their order: the place somebody gave them, then as they were made
export const ordered = frameOrder, slides = () => { const l = ordered().filter((f) => !f.hd), n = shown(); return n && !l.includes(n) ? ordered().filter((f) => !f.hd || f === n) : l; };

// ---- the list
const pics = new Map(); // frame -> {canvas, print}
async function picture(f, hold) {
  const ids = inside(f.id), print = JSON.stringify([f, ids.map(get), look.light, look.back]), had = pics.get(f.id); if (had) hold.replaceChildren(had.canvas); if (had?.print === print || had?.busy) return; const e = { ...had, print, busy: true, canvas: had?.canvas || el('canvas') }; pics.set(f.id, e);
  try { e.canvas = await render([f.id, ...ids], { scale: Math.min(1, 200 / Math.max(f.w, f.h * 1.6)) }); } catch (x) { console.error(x); e.canvas = el('span', 'tip', 'No picture'); } e.busy = false; hold.replaceChildren(e.canvas);
}
const setOrder = (l) => edit(l.map((f, i) => [f.id, i + 1]).filter(([id, n]) => get(id)?.no !== n).map(([id, no]) => ['=', id, { no }]), { gesture: gesture() });
function step(f, d) { const l = ordered(), i = l.findIndex((x) => x.id === f.id), j = i + d; if (j < 0 || j >= l.length) return; l.splice(j, 0, ...l.splice(i, 1)); setOrder(l); }
function grab(e, f, row, list) { // pulling a row: a line shows where it will go
  if (e.button) return; const y0 = e.clientY, ids = B.sel.has(f.id) ? ordered().filter((x) => B.sel.has(x.id)).map((x) => x.id) : [f.id], rows = () => [...list.querySelectorAll('.slide')], bar = el('i', 'dropline'); let to = -1, on = false;
  const move = (v) => { if (!on && Math.abs(v.clientY - y0) < 5) return; if (!on) { on = true; row.classList.add('pulled'); list.append(bar); } const l = rows(); to = l.findIndex((r) => { const b = r.getBoundingClientRect(); return v.clientY < b.top + b.height / 2; }); if (to < 0) to = l.length; const r = l[Math.min(to, l.length - 1)]; bar.style.top = (to < l.length ? r.offsetTop - 2 : r.offsetTop + r.offsetHeight) + 'px'; const s = list.closest('.sbody'), b = s?.getBoundingClientRect(); if (b) { if (v.clientY < b.top + 24) s.scrollTop -= 12; else if (v.clientY > b.bottom - 24) s.scrollTop += 12; } };
  const end = (v) => { removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); bar.remove(); row.classList.remove('pulled'); if (!on || v.type === 'pointercancel') return; pulled = performance.now(); const l = ordered(), before = l.slice(0, to).filter((x) => !ids.includes(x.id)), after = l.slice(to).filter((x) => !ids.includes(x.id)); setOrder([...before, ...l.filter((x) => ids.includes(x.id)), ...after]); };
  addEventListener('pointermove', move); addEventListener('pointerup', end); addEventListener('pointercancel', end);
} let pulled = 0;
export function frameList(at) {
  side('frames', 'Frames', (b) => {
    const l = ordered(); if (!l.length) { b.append(el('p', 'empty', 'Frames hold things together, and you can show them one after the other. Press F and drag to draw one; they are listed here.')); return; }
    if (canEdit()) { const t = el('div', 'btns'), g = off(S.btn(Q() ? (mine() ? 'Stop presenting' : 'Somebody is presenting') : 'Present', 'small primary', () => (mine() ? stop() : start())), !live() || (Q() && !mine() && !isHost())); g.dataset.k = 'go'; g.prepend(icon('present')); t.append(g); b.append(t); }
    const list = el('div', 'slides'); let n = 0; for (const f of l) {
      const r = el('div', 'lrow slide' + (B.sel.has(f.id) ? ' on' : '') + (f.hd ? ' out' : '')), go = el('button', 'slidego'), pic = el('span', 'slidepic'), t = el('span', 'lt'); go.type = 'button'; go.dataset.k = f.id; if (!f.hd) n++;
      t.append(el('b', '', titleOf(f)), el('small', '', (f.hd ? 'Left out' : `${n}`) + ' · ' + plural(inside(f.id).length, 'thing') + (f.nt ? ' · notes' : ''))); go.append(pic, t); r.append(go); picture(f, pic);
      go.onclick = (e) => { if (performance.now() - pulled < 300) return; if (e.ctrlKey || e.metaKey) { if (B.sel.has(f.id)) { B.sel.delete(f.id); say('sel'); } else select([f.id], true); return; } if (mine()) { goto(f.id); return; } loose(); select([f.id]); place(f, 30, 4); };
      if (canEdit()) {
        go.onpointerdown = (e) => { if (e.pointerType === 'mouse') grab(e, f, r, list); }; go.onkeydown = (e) => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); step(f, e.key === 'ArrowUp' ? -1 : 1); } }; go.title = 'Drag to change the order (or Alt + ↑ ↓)';
        const some = () => (B.sel.has(f.id) ? ordered().filter((x) => B.sel.has(x.id)) : [f]), hide = iconBtn(f.hd ? 'eyeoff' : 'eye', f.hd ? 'Show it again' : 'Hide it, also when presenting', () => edit(some().map((x) => ['=', x.id, { hd: f.hd ? 0 : 1 }]), { gesture: gesture() }), 'x'); hide.dataset.k = 'h' + f.id;
        const m = iconBtn('more', 'More', () => S.menu(m, [{ text: 'Notes for presenting', icon: 'notebook', run: () => notes(f.id, m.isConnected ? m : $(`#side [data-k="m${f.id}"]`) || $('#side')) }, { text: 'One place up', icon: 'up', disabled: l[0] === f, run: () => step(f, -1) }, { text: 'One place down', icon: 'down', disabled: l[l.length - 1] === f, run: () => step(f, 1) }, { text: 'Present from here', icon: 'present', disabled: !live() || (!!Q() && !mine()), run: () => start(f.id) }], { label: titleOf(f) }), 'x'); m.dataset.k = 'm' + f.id; r.append(hide, m);
      } list.append(r);
    } b.append(list); if (canEdit() && l.length > 1) b.append(el('p', 'tip', 'Drag a frame up or down to change the order. Ctrl+click selects several.'));
  }, at);
}
let soon = 0; on('change', () => { if (sideOpen() === 'frames' && !soon) soon = setTimeout(() => { soon = 0; redraw('frames'); }, 250); }); on('sel', () => redraw('frames')); addEventListener('look', () => redraw('frames'));
function notes(id, at) { // seen only while editing and by whoever presents
  const f = get(id); if (!f) return; const t = proofed(el('textarea', 'shownotes')); t.value = f.nt || ''; t.maxLength = 2000; t.placeholder = 'What do you want to say here?'; t.setAttribute('aria-label', 'Notes for presenting'); t.readOnly = !canEdit(); const g = gesture(); let was = 0; const put = () => { clearTimeout(was); was = 0; const o = get(id); if (o && canEdit() && (o.nt || '') !== t.value) edit([['=', id, { nt: t.value }]], { gesture: g }); }; t.oninput = () => { clearTimeout(was); was = setTimeout(put, 400); }; t.onblur = put;
  pop(at, [el('b', '', titleOf(f)), t, el('p', 'tip', 'While presenting, only the presenter sees them.')], { label: 'Notes for presenting', focus: true });
}

// ---- showing
const bar = el('div', 'float showbar'); bar.id = 'showbar'; bar.hidden = true; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Presenting'); $('#stage').append(bar); let on1 = false, last = '', print = '', known;
export function start(id) {
  if (Q() && !mine() && !isHost()) { S.toast(`${nameOf(Q().by)} is presenting right now`); return; } const l = slides(); if (!l.length) { S.toast(frames().length ? 'All frames are left out' : 'Make a frame first: press F and drag'); return; } const picked = id || [...B.sel].find((x) => l.some((f) => f.id === x)) || l[0].id; send({ t: 'show', do: 'start', id: picked });
}
export function stop() { send({ t: 'show', do: 'stop' }); }
function goto(id) { if (id === Q()?.id) { const f = shown(); if (f) toFrame(f); } else send({ t: 'show', do: 'go', id }); }
const at = () => slides().findIndex((f) => f.id === Q()?.id), by = (d) => { const l = slides(), i = at(); if (i < 0) { if (l[0]) goto(l[0].id); return; } const f = l[i + d]; if (f) goto(f.id); else { goto(l[i].id); if (d > 0) S.toast('That was the last frame'); } };
const full = () => (document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen()).catch(() => S.toast('Full screen did not work here', { kind: 'warn' }));
document.addEventListener('fullscreenchange', () => { root.classList.toggle('showfull', !!document.fullscreenElement && on1); print = ''; buttons(); });
function buttons() {
  if (!on1) return; const l = slides(), i = at(), f = shown(), v = B.cam && f ? [B.cam.x, B.cam.y, B.size.w / B.cam.z, B.size.h / B.cam.z] : null, free = !!f && !onFrame(v, f), people = [...here().keys()].filter((m) => ['edit', 'host'].includes(B.sync.members.get(m)?.role)), p = JSON.stringify([i, l.length, free, f?.nt, people, !!document.fullscreenElement, B.tool, innerWidth > 640, live()]); if (p === print) return; print = p; const had = bar.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : '';
  const n = S.btn(`${i + 1} / ${l.length}`, 'small', () => grid(n)); n.setAttribute('aria-label', 'All frames'); n.title = 'All frames'; const note = iconBtn('notebook', 'Notes', () => notes(Q().id, note)), give = iconBtn('send', 'Hand on to somebody', () => S.menu(give, people.length ? people.map((m) => ({ text: nameOf(m), run: () => send({ t: 'show', do: 'give', to: m }) })) : [{ text: 'Nobody else here can edit', disabled: true, run() {} }], { label: 'Hand on to' }));
  const ptr = iconBtn('ray', 'Pointer (K)', () => setTool(B.tool === 'pointer' ? 'select' : 'pointer')); ptr.classList.toggle('on', B.tool === 'pointer'); note.classList.toggle('hasnote', !!f?.nt); const big = innerWidth > 640;
  bar.replaceChildren(off(iconBtn('left', 'Back (←)', () => by(-1)), i <= 0), n, off(iconBtn('right', 'Next (→)', () => by(1)), i >= l.length - 1), ...(free ? [S.btn(big ? 'Back to the frame' : 'Frame', 'small primary', () => toFrame(f))] : []), el('i', 'sep'), note, ...(big || !free ? [ptr] : []), ...(big ? [iconBtn('more', 'Timer, voting and more', (e, b) => say('more', b))] : []), give, ...(big ? [iconBtn(document.fullscreenElement ? 'unfull' : 'full', document.fullscreenElement ? 'Leave full screen' : 'Full screen', full)] : []), S.btn('Stop', 'small', stop)); if (had) [...bar.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === had && !b.disabled)?.focus({ preventScroll: true });
}
function grid(b) { const g = el('div', 'slidegrid'); slides().forEach((f, i) => { const n = el('button', 'slidebig' + (f.id === Q()?.id ? ' on' : '')), pic = el('span', 'slidepic'); n.type = 'button'; n.append(pic, el('span', 'cut', `${i + 1}  ${titleOf(f)}`)); n.onclick = () => { closePop(); goto(f.id); }; picture(f, pic); g.append(n); }); pop(b, g, { label: 'All frames' }); }
function draw() {
  const q = Q(), m = mine(), f = shown(); if (m && !on1) { on1 = true; finish(); setTool('select'); if (B.follow) loose(); closeSide(); if (known && known.by !== me()) S.toast('You are presenting now'); print = last = ''; } if (!m && on1) { on1 = false; root.classList.remove('showfull'); if (document.fullscreenElement) document.exitFullscreen().catch(console.error); if (B.tool === 'pointer') setTool('select'); if (popped()) closePop(); $('#stage').focus({ preventScroll: true }); }
  root.classList.toggle('showing', m); root.classList.toggle('shownto', !m && !!q && !!B.follow && B.sync.peers.get(B.follow)?.m === q.by); bar.hidden = !m; if (m && f && last !== f.id) { last = f.id; select([]); toFrame(f); } buttons();
  if (q && !m) { // the others: taken along when it begins, unless they are writing just now
    const p = here().get(q.by), begun = known !== undefined && (known?.by !== q.by); if (begun) joinTill = performance.now() + 4000; if (B.follow === p) joinTill = 0; if (p && performance.now() < joinTill && !B.editing && !B.dragging && (B.sync.peers.get(p)?.f || '') !== B.sync.me?.peer) { joinTill = 0; if (B.follow !== p) follow(p); }
    strip('show', p && B.follow !== p ? `${nameOf(q.by)} is presenting` : '', [['Follow', () => { const now = here().get(Q()?.by); if (now) follow(now); }], ...(isHost() ? [['Stop it', stop]] : [])], { icon: 'present' });
  } else { strip('show', ''); if (!q && known && known.by !== me() && live()) S.toast('The presentation is over'); }
  if (live()) known = q || null; if (JSON.stringify(q) !== shownList) { shownList = JSON.stringify(q); redraw('frames'); } paint(false);
} let shownList = '', joinTill = 0; // who was just handed the frames may still be following the one who gave them away
for (const n of ['clock', 'live', 'follow', 'members', 'role']) on(n, draw); on('peers', () => { if (Q()) draw(); }); on('change', () => { if (Q()) { if (mine() && !shown()) { const l = slides(); if (l.length) goto(l[0].id); else stop(); } buttons(); } }); on('cam', () => { if (on1) buttons(); }); on('tool', () => { print = ''; buttons(); }); addEventListener('resize', () => { if (on1) { const f = shown(); buttons(); if (f) toFrame(f); } });
beforeKeys((k, e) => {
  if (!on1 || popped()) return false; const t = e.target, btn = t.closest?.('button'); if (btn && (k === ' ' || k === 'Enter') && !root.classList.contains('bym')) return false; if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) by(1); else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) by(-1); else if (k === 'Home') goto(slides()[0]?.id); else if (k === 'End') goto(slides().at(-1)?.id); else if (k === 'Escape') { if (B.tool !== 'select') setTool('select'); else stop(); } else return false; return true;
});
// Around the shown frame it is dark, for the one who shows and those who are taken along
overlays.push((k) => { const f = shown(); if (!f || !onFrame([B.cam.x, B.cam.y, B.size.w / B.cam.z, B.size.h / B.cam.z], f) || !(on1 || B.sync.peers.get(B.follow)?.m === Q().by)) return; const z = B.cam.z, x = (f.x - B.cam.x) * z, y = (f.y - B.cam.y) * z; k.fillStyle = look.light ? 'rgba(20,20,26,.96)' : 'rgba(0,0,0,.94)'; k.beginPath(); k.rect(0, 0, B.size.w, B.size.h); k.rect(x, y, f.w * z, f.h * z); k.fill('evenodd'); });
act('present', { text: 'Present the frames', icon: 'present', keys: ['Ctrl+Shift+Enter'], when: () => canEdit() && !mine() && frames().length > 0, run: () => start() }); act('frames', { text: 'Frames', icon: 'frame', run: (a) => frameList(a?.nodeType ? a : null) });
