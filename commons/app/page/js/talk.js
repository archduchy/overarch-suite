/* Comments: pins on the board, a talk under each of them, a list at the right. Written by others, so everything goes in as text. */
import { EVERYONE, newId } from '../shared/schema.js';
import { $, B, S, boxOf, canEdit, canTalk, keep, toBoard, toClipboard, clock, colorOf, comments, edit, el, get, isHost, me, nameOf, on, say, saveSet, toScreen } from './core.js';
import { goTo, label, loose, overlays, paint, stage, thingAt } from './view.js';
import { pins } from './tools.js';
import { said, named, toMe, writeField, words } from './together-write.js';
import { boardAt } from './joined.js';
import { place, titleOf } from './together-bits.js';
import { kind } from './kinds.js';
import { face, iconBtn, plural, redraw, side, sideOpen, sideTools } from './ui.js';

const R = 13, told = new Set(); let open = null; // {id} or {x, y, o}: a comment that is being written
const box = el('div', 'thread float scrolls'); box.hidden = true; box.setAttribute('role', 'dialog'); box.tabIndex = -1; stage.append(box);
let talks = new Map(), fresh = false; // comment -> its answers, oldest first
function answers(id) { if (!fresh) { fresh = true; talks = new Map(); for (const o of B.sync.view.values()) if (o.t === 'msg') { if (!talks.has(o.th)) talks.set(o.th, []); talks.get(o.th).push(o); } for (const l of talks.values()) l.sort((a, b) => (a.at || Infinity) - (b.at || Infinity)); } return talks.get(id) || []; }
let drag = null; const shown = () => comments().filter((c) => (B.set.talk && (!c.ok || B.set.done)) || open?.id === c.id);
// What I have read: comment -> time of the newest word in it that I saw
let read = null; const reads = () => (read ||= keep.get('read:' + B.id, {})), newest = (c) => { const l = answers(c.id); return Math.max(c.by === me() ? 0 : c.at || 0, ...l.filter((m) => m.by !== me()).map((m) => m.at || 0)); };
export const readTill = (id) => reads()[id] || 0;
export const unread = (c) => newest(c) > (reads()[c.id] || 0), forMe = (c) => [c, ...answers(c.id)].some(toMe);
function seen(c) { const n = newest(c); if (n > (reads()[c.id] || 0)) { read[c.id] = n; keep.set('read:' + B.id, read); say('read'); } }
function unsee(c) { const n = newest(c) || c.at || 1; reads()[c.id] = n - 1; if (c.by === me() && !answers(c.id).some((m) => m.by !== me())) return; keep.set('read:' + B.id, read); say('read'); }
const pinAt = (c) => { const held = !!drag && drag.id === c.id, o = !held && c.o && get(c.o), p = o && kind(o).pin?.(o); if (held) c = drag; const [x, y] = p ? toScreen(...p) : toScreen(c.x, c.y); return p ? [x - R + 6 - 24 * shown().filter((q) => q.o === c.o && q.id < c.id).length, y - R + 8] : [x + R, y - R]; }; // on a thing that is placed by another one it hangs at the corner
overlays.push((k) => {
  for (const c of [...shown(), ...(open && !open.id ? [{ ...open, by: me() }] : [])]) {
    const [x, y] = pinAt(c); if (x < -30 || y < -30 || x > B.size.w + 30 || y > B.size.h + 30) continue; const fresh = c.id && !c.ok && unread(c), col = c.ok ? '#64707d' : fresh || !c.id ? colorOf(c.by) : '#ffffff', on = open && open.id === c.id;
    k.beginPath(); k.arc(x, y, R, Math.PI, Math.PI / 2); k.lineTo(x - R, y + R); k.closePath(); k.fillStyle = col; k.strokeStyle = on ? '#4b76ff' : col === '#ffffff' ? colorOf(c.by) : '#fff'; k.lineWidth = on ? 4 : 3; k.lineJoin = 'round'; k.stroke(); k.fill();
    k.fillStyle = col === '#ffffff' ? '#1d1d1f' : '#fff'; k.font = '600 12px "Segoe UI",system-ui,sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle'; k.fillText(c.ok ? '✓' : [...nameOf(c.by)][0]?.toUpperCase() || '?', x, y + 0.5); const n = answers(c.id).length; if (fresh && forMe(c)) label(k, '@', x + R - 6, y - R - 6, '#e5484d', '#fff', 10); else if (n) label(k, String(n), x + R - 6, y - R - 6, '#4b76ff', '#fff', 10);
  }
});
const mayMove = (c) => canTalk() && (canEdit() || c.by === me());
pins.push((sx, sy) => { // a press opens it, a pull moves it to another place or thing
  const l = shown(); for (let i = l.length - 1; i >= 0; i--) { const c = l[i], [x, y] = pinAt(c); if (Math.hypot(sx - x, sy - y) > R + 3) continue; const tap = () => show(c.id); if (!mayMove(c)) return { tap };
    const [bx, by] = toBoard(sx, sy); return { tap, edge: true, move(e, X, Y) { drag = { id: c.id, x: c.x + X - bx, y: c.y + Y - by }; paint(false); }, up() { if (!drag) return; const o = thingAt(drag.x, drag.y); edit([['=', c.id, { x: Math.round(drag.x * 100) / 100, y: Math.round(drag.y * 100) / 100, o: o?.id || '' }]]); drag = null; }, cancel() { drag = null; } }; } return null;
});

const linkTo = async (id) => { const ok = await toClipboard(`${boardAt()}#~${id}`); S.toast(ok ? 'Link copied. It works for people who were on this board before.' : 'Copying did not work', { kind: ok ? 'ok' : 'warn' }); };
function line(o, first) {
  const own = canTalk() && (o.by === me() || isHost()), l = [{ text: 'Copy link', icon: 'link', run: () => linkTo(o.id) }]; if (first && newest(o)) l.push({ text: 'Mark as unread', icon: 'comment', run: () => { close(); unsee(B.sync.view.get(o.id)); } });
  if (own) l.push({ text: first ? 'Delete with all answers' : 'Delete', icon: 'trash', danger: true, run: () => { edit([...(first ? answers(o.id).filter((m) => isHost() || m.by === me()).map((m) => ['-', m.id]) : []), ['-', o.id]], { undo: false }); if (first) close(); } }); return said(o, l, (v) => { edit([['=', o.id, { tx: v, mn: named(v) }]], { undo: false }); fill(true); });
}
let print = ''; const signs = (c, l) => (c ? [...B.sync.view.values()].filter((o) => o.t === 'rea' && (o.o === c.id || l.some((m) => m.id === o.o))).map((o) => o.id) : []);
function fill(force) {
  if (!open) return; const c = open.id ? B.sync.view.get(open.id) : null; if (open.id && !c) { close(); return; } const l = c ? answers(c.id) : [], p = JSON.stringify([c, l, signs(c, l), [...B.sync.members.values()].map((m) => m.name), canTalk(), c && B.sync.follows(c.id, l)]); if (!force && p === print) { where(); return; } print = p;
  const old = $(':scope > .say textarea', box), typed = old?.value || '', had = document.activeElement === old && !!old; if (!force && $('.said .say', box)) return; // an own text is being changed
  box.replaceChildren(); const h = el('div', 'shead'); h.append(el('h2', '', c ? (c.ok ? 'Done' : 'Comment') : 'New comment')); if (c && canTalk()) { const b = iconBtn('check', c.ok ? 'Open again' : 'Mark as done', () => { edit([['=', c.id, { ok: c.ok ? 0 : 1 }]], { undo: false }); if (!c.ok && !B.set.done) close(); }, 'x'); b.classList.toggle('on', !!c.ok); h.append(b); } if (c) { const f = B.sync.follows(c.id, l), n = iconBtn(f ? 'bell' : 'belloff', f ? 'You are told about answers. Press to stop that' : 'Tell me about answers', () => { if (B.sync.follow(c.id, !f)) S.toast(f ? 'You are no longer told about answers here' : 'You are told about answers here', { kind: 'ok' }); }, 'x follows'); n.classList.toggle('on', f); n.setAttribute('aria-pressed', String(f)); h.append(n); } h.append(iconBtn('x', 'Close', close, 'x')); box.append(h);
  if (c?.o && get(c.o)) { const g = el('button', 'onthing', 'On: ' + titleOf(get(c.o)).slice(0, 60)); g.type = 'button'; g.onclick = () => say('seek', get(c.o)); box.append(g); } if (c) { const q = el('div', 'talk'); q.append(line(c, true), ...l.map((m) => line(m))); box.append(q); q.scrollTop = q.scrollHeight; }
  if (canTalk()) { const f = writeField(c ? 'Answer' : 'What do you want to say?', 'Send', (tx) => { if (c) edit([['+', { id: newId(), t: 'msg', th: c.id, tx, mn: named(tx) }]], { undo: false }); else { const id = newId(), { x, y, o } = open; if (edit([['+', { id, t: 'cmt', x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, o: o || '', tx, mn: named(tx) }]], { undo: false })) open = { id }; } fill(true); $(':scope > .say textarea', box)?.focus(); }, { leave: () => { close(); stage.focus({ preventScroll: true }); } }); box.append(f); const t = f.firstChild; t.value = typed; if (typed) t.oninput(); if (had) t.focus({ preventScroll: true }); }
  if (c) seen(c); box.setAttribute('aria-label', c ? 'Comment' : 'New comment'); where();
}
function where() {
  if (!open || box.hidden || innerWidth <= 640) { box.style.left = box.style.top = ''; return; } const c = open.id ? B.sync.view.get(open.id) : open; if (!c) return; const [x, y] = pinAt(c), w = box.offsetWidth, h = box.offsetHeight, o = c.o && get(c.o), t = o && !['line', 'frame'].includes(o.t) && boxOf(o); let r = x + R, q = x - R; if (t) { const [a] = toScreen(t.x, t.y), [d] = toScreen(t.x + t.w, t.y); if (d - a < B.size.w * 0.6) { r = Math.max(r, d); q = Math.min(q, a); } } let l = r + 12; if (l + w > B.size.w - 8) l = q - 12 - w; if (l < 8) l = x + R + 12 + w > B.size.w - 8 ? x - R - 12 - w : x + R + 12; // beside its thing, not over it
  box.style.left = Math.max(8, Math.min(l, B.size.w - w - 8)) + 'px'; box.style.top = Math.max(8, Math.min(y - R, B.size.h - h - 8)) + 'px';
}
const bare = (c, always) => { if (innerWidth > 640) return; const [x, y] = pinAt(c); if (always || x < R || x > B.size.w - R || y < 50 + R || y > B.size.h - box.offsetHeight - R) place({ x: c.x, y: c.y, w: 0, h: 0 }, 0, B.cam.z); }; // on a phone the talk covers the lower part: the pin moves out from under it
export function show(id) { const c = B.sync.view.get(id); if (!c) return; open = { id }; print = ''; box.hidden = false; hush(id); fill(true); bare(c); const [x, y] = pinAt(c); S.outline(box, new DOMRect(B.size.left + x - R, B.size.top + y - R, 2 * R, 2 * R)); paint(false); ($(':scope > .say textarea', box) || box).focus({ preventScroll: true }); }
export function close() { if (!open) return; const had = box.contains(document.activeElement); open = null; box.hidden = true; if (had) stage.focus({ preventScroll: true }); paint(false); }
on('comment', (o) => { if (!canTalk()) return; open = { x: o.x, y: o.y, o: o.o }; print = ''; box.hidden = false; fill(true); S.outline(box, box.getBoundingClientRect()); paint(false); setTimeout(() => $(':scope > .say textarea', box)?.focus({ preventScroll: true }), 0); });
on('press', () => { if (open && !$(':scope > .say textarea', box)?.value.trim()) close(); }); on('escape', close);
// A word to me by name
on('change', (ids) => { if (!ids || !B.sync.me) return; for (const id of ids) { const o = B.sync.view.get(id); if (!o || (o.t !== 'cmt' && o.t !== 'msg') || o.by === me() || !o.at || Date.now() + B.sync.skew - o.at > 20_000 || told.has(id)) continue; const c = o.t === 'cmt' ? id : o.th, me1 = toMe(o); if (!me1 && !(o.t === 'msg' && B.sync.follows(c, answers(c)))) continue; told.add(id); if (open?.id === c && !document.hidden) continue; calls.push([c, S.toast(me1 ? `${nameOf(o.by)} wrote to ${o.mn?.includes(EVERYONE) ? 'everybody' : 'you'} in a comment` : `${nameOf(o.by)} answered in a comment you follow`, { ms: 9000, button: { text: 'Show', run: () => jump(c) } })]); } });
const calls = [], hush = (id) => { for (let i = calls.length - 1; i >= 0; i--) if (!id || calls[i][0] === id) { calls[i][1]?.shut(); calls.splice(i, 1); } }; // a message about a talk goes when that talk or the list is open
on('threads', () => { if (open) fill(); redraw('talk'); }); on('side', () => { if (['talk', 'bell'].includes(sideOpen())) hush(); });
on('change', () => { fresh = false; if (open) fill(); redraw('talk'); }); on('members', () => { if (open) fill(); redraw('talk'); }); on('role', () => { if (open) fill(true); }); on('cam', where); on('set', () => paint(false)); on('read', () => redraw('talk'));
const jump = (id) => { const c = B.sync.view.get(id); if (!c) return; loose(); const z = Math.max(B.cam.z, 0.6); goTo({ x: c.x - B.size.w / 2 / z, y: c.y - B.size.h / 2 / z, z }); show(id); if (innerWidth <= 640) place({ x: c.x, y: c.y, w: 0, h: 0 }, 0, z); };
on('opencomment', jump);
export const freshCount = () => comments().filter((c) => !c.ok && unread(c)).length;
export const openCount = () => comments().filter((c) => !c.ok).length;
let pickOf = 'all', find = '';
export function list(at) {
  side('talk', 'Comments', (b) => {
    const l = comments().sort((p, q) => newestOf(q) - newestOf(p)), done = l.filter((c) => c.ok).length, q = find.trim().toLowerCase(); let now = l.filter((c) => !c.ok || B.set.done || q); const picks = { new: unread, me: forMe, sel: (c) => B.sel.has(c.o), fol: (c) => B.sync.follows(c.id, answers(c.id)) };
    if (l.length > 1) { const row = el('div', 'chs wrapped'); for (const [k, t] of [['all', 'All'], ['new', 'Unread'], ['me', 'To me'], ['fol', 'Followed'], ...(B.sel.size || pickOf === 'sel' ? [['sel', 'Selected']] : [])]) { const n = S.btn(t, 'small', () => { pickOf = k; redraw('talk'); }); n.dataset.k = 'p' + k; n.classList.toggle('on', k === pickOf); n.setAttribute('aria-pressed', String(k === pickOf)); row.append(n); } b.append(row); }
    if (l.length > 5) { const s = el('input'); s.type = 'search'; s.placeholder = 'Search the comments'; s.setAttribute('aria-label', s.placeholder); s.value = find; s.oninput = () => { find = s.value; const p = s.selectionStart; s.blur(); redraw('talk'); const n = $('#side input[type=search]'); n?.focus(); n?.setSelectionRange(p, p); }; b.append(s); }
    if (picks[pickOf]) now = now.filter(picks[pickOf]); if (q) now = now.filter((c) => [c, ...answers(c.id)].some((m) => m.tx.toLowerCase().includes(q) || nameOf(m.by).toLowerCase().includes(q)));
    if (done) b.append(S.row('Show finished ones', S.toggle(B.set.done, (v) => { B.set.done = v; saveSet(); redraw('talk'); paint(false); }, 'Show finished comments'))); if (now.some((c) => !c.ok && unread(c))) { const m = iconBtn('checkall', 'Mark all as read', () => { for (const c of comments()) reads()[c.id] = Math.max(reads()[c.id] || 0, newest(c)); keep.set('read:' + B.id, read); say('read'); }, 'x'); m.dataset.k = 'allread'; sideTools(m); } else sideTools();
    if (!now.length) { b.append(el('p', 'empty', q || pickOf !== 'all' ? 'No comment fits.' : canTalk() ? 'No open comments. Press C and then a place on the board.' : 'No open comments.')); return; }
    for (const c of now) { const r = el('button', 'lrow'); r.type = 'button'; r.dataset.k = c.id; const t = el('span', 'lt'), n = answers(c.id).length, o = c.o && get(c.o); t.append(el('b', '', nameOf(c.by) + (c.ok ? ' (done)' : '')), words(c.tx, 'cut'), el('small', '', [c.at ? clock(c.at) : 'now', n ? plural(n, 'answer') : '', o ? 'on ' + titleOf(o).slice(0, 30) : ''].filter(Boolean).join(' · '))); r.append(face(nameOf(c.by), colorOf(c.by)), t); r.onclick = () => jump(c.id); if (!c.ok && unread(c)) r.classList.add('fresh'); if (!c.ok && unread(c) && forMe(c)) r.append(el('span', 'num at1', '@')); b.append(r); }
  }, at?.nodeType ? at : null);
}
const newestOf = (c) => Math.max(c.at || Infinity, ...answers(c.id).map((m) => m.at || Infinity)); on('sel', () => { if (pickOf === 'sel' || $('#side [data-k^="p"]')) redraw('talk'); });
