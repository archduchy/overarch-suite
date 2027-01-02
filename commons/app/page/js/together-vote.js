/* Voting: secret until it ends. Every thing that can be voted for carries a small sign with − and + just under it. Afterwards: the counts, who won, older votes. */
import { B, S, add, boxOf, canEdit, colorOf, download, el, frames, gesture, get, isHost, keep, layers, me, middle, nameOf, on, round, selected, toScreen } from './core.js';
import { loose, overlays, paint } from './view.js';
import { look } from './draw.js';
import { union } from './geo.js';
import { KINDS } from './kinds.js';
import { pins } from './tools.js';
import { table } from './clip.js';
import { act } from './together-keys.js';
import { boss, leads } from './together-rights.js';
import { amount, live, nowThere, off, place, seek, send, span, spot, stamp, titleOf, uncover } from './together-bits.js';
import { closePop, closeSide, face, field, iconBtn, plural, pop, redraw, side, sideOpen, strip } from './ui.js';

const V = () => B.sync?.side?.vote, used = (v) => Object.values(v.mine).reduce((a, b) => a + b, 0), mayEnd = (v) => boss() || (leads() && v.by === me()); let was = '', tick = 0, old = null; // old: the id of an earlier vote whose counts are shown
const inIt = (v, o) => { // the same rule as the host's
  if (!KINDS[o.t] || o.t === 'line' && v.kinds.length === 0 || (v.kinds.length ? !v.kinds.includes(o.t) : o.t === 'frame')) return false; const a = v.frame ? get(v.frame) : v.area && { x: v.area[0], y: v.area[1], w: v.area[2], h: v.area[3] }; if (!a) return !v.frame; if (o.id === v.frame) return false;
  const b = boxOf(o), x = b.x + b.w / 2, y = b.y + b.h / 2; return x >= a.x && y >= a.y && x <= a.x + a.w && y <= a.y + a.h;
};
const small = () => innerWidth <= 640; // a finger needs more room
const counts = () => { const p = old && B.sync.past.find((x) => x.id === old); return p ? p.all : V() && !V().open ? V().all || {} : null; };
const signs = () => {
  const v = V(), all = counts(), open = !all && v?.open && canEdit(), out = []; if (!open && !all) return out;
  for (const id of open ? layers() : Object.keys(all)) { const o = get(id); if (!o || (open && !inIt(v, o))) continue; const n = open ? v.mine[id] || 0 : all[id], b = boxOf(o), [x, y] = toScreen(b.x + b.w / 2, b.y + b.h); if (x < -40 || y < -20 || x > B.size.w + 40 || y > B.size.h + 30 || Math.max(b.w, b.h) * B.cam.z < (open ? 40 : 14)) continue; out.push({ id, n, x, y: y + (open && small() ? 21 : 15), w: open && small() ? (n ? 118 : 48) : open && n ? 74 : 30, h: open && small() ? 36 : 24, open }); } return out; // outside, so that no word is covered
};
overlays.push((k) => {
  const l = signs(); if (!l.length) return; const v = V(), full = l[0].open && used(v) >= v.max, top = Math.max(...l.map((s) => s.n));
  if (l[0].open && (v.area || v.frame)) { const a = v.frame ? get(v.frame) : { x: v.area[0], y: v.area[1], w: v.area[2], h: v.area[3] }; if (a) { const [x, y] = toScreen(a.x, a.y); k.strokeStyle = look.blue; k.lineWidth = 1.5; k.setLineDash([6, 5]); k.strokeRect(x - 5, y - 5, a.w * B.cam.z + 10, a.h * B.cam.z + 10); k.setLineDash([]); } }
  for (const s of l) {
    const x = s.x - s.w / 2, on = s.n > 0; k.fillStyle = s.open ? (on ? look.blue : look.card) : s.n === top ? '#15803d' : '#4b5563'; k.strokeStyle = s.open && !on ? look.blue : '#fff'; k.lineWidth = 1.5; k.globalAlpha = full && !on ? 0.45 : 1; k.beginPath(); k.roundRect(x, s.y - s.h / 2, s.w, s.h, s.h / 2); k.fill(); k.stroke();
    k.fillStyle = s.open && !on ? look.blue : '#fff'; k.font = '600 14px "Segoe UI",system-ui,sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle'; if (!s.open) k.fillText(String(s.n), s.x, s.y + 0.5); else if (on) { k.fillText('−', x + s.h * 0.58, s.y); k.fillText(String(s.n), s.x, s.y + 0.5); k.globalAlpha = full || v.one ? 0.45 : 1; k.fillText('+', x + s.w - s.h * 0.58, s.y); } else k.fillText('+', s.x, s.y); k.globalAlpha = 1;
  }
});
pins.push((sx, sy) => { if (!V()?.open || counts() || !canEdit()) return null; const l = signs(); for (let i = l.length - 1; i >= 0; i--) { const s = l[i]; if (Math.abs(sx - s.x) <= s.w / 2 + 3 && Math.abs(sy - s.y) <= s.h / 2 + 3) return { tap: () => cast(s, s.n && sx < s.x - 6 ? -1 : 1) }; } return null; });
function cast(s, d) { const v = V(); if (d > 0 && v.one && s.n) { S.toast('One vote for each thing in this vote'); return; } if (d > 0 && used(v) >= v.max) { S.toast('You have used all your votes. Take one back with −.'); return; } send({ t: 'vote', do: 'cast', id: s.id, d }); }

// ---- while it runs
const goThere = (v) => { loose(); const f = v.frame && get(v.frame), b = f || (v.area ? { x: v.area[0], y: v.area[1], w: v.area[2], h: v.area[3] } : union(layers().map(get).filter((o) => o && inIt(v, o)).map(boxOf))); place(b, 60, 1); };
function draw() {
  clearTimeout(tick); const v = V(); if (v?.id !== was.slice(1) && old) old = null;
  if (!v) { strip('vote', ''); if (was) { was = ''; redraw('votes'); } paint(false); return; } const name = v.name || (innerWidth > 640 ? 'Voting' : 'Vote');
  if (v.open) {
    if (was !== 'o' + v.id) { was = 'o' + v.id; old = null; if (v.by !== me()) S.toast(`${nameOf(v.by)} started a vote${v.name ? ': ' + v.name : ''}`, { ms: 8000, button: { text: 'Go there', run: () => goThere(v) } }); }
    const l = v.end ? v.end - nowThere() : 0, done = v.done.includes(me()), b = []; if (canEdit()) b.push([done ? 'Not done yet' : "I'm done", () => send({ t: 'vote', do: 'done', on: !done })]); b.push(['Who voted', () => { if (sideOpen() !== 'voting') state(); else closeSide(); }]); if (mayEnd(v)) b.push(['End', () => send({ t: 'vote', do: 'end' })]);
    strip('vote', [name + ':', canEdit() ? `${v.max - used(v)} of ${plural(v.max, 'vote')} left` : `${plural(v.cast, 'vote')} given`, v.end ? '· ' + span(l) : ''].filter(Boolean).join(' '), b, { icon: 'vote' }); if (v.end && l > 0) tick = setTimeout(draw, (l % 1000) + 20); if (sideOpen() === 'voting') redraw('voting');
  } else {
    if (was === 'o' + v.id) { S.toast('The vote is over'); if (sideOpen() === 'voting') closeSide(); setTimeout(() => { if (V()?.id === v.id && sideOpen() !== 'votes' && innerWidth > 640) { results(); uncover(union(Object.keys(V().all || {}).map(get).filter(Boolean).map(boxOf))); } }, 60); } was = 'c' + v.id;
    strip('vote', `Result of the vote${v.name ? ': ' + v.name : ''}`, [['List', () => results()], ...(leads() ? [['Hide', () => { if (sideOpen() === 'votes') closeSide(); send({ t: 'vote', do: 'clear' }); }]] : [])], { icon: 'vote' }); redraw('votes');
  }
  paint(false);
}
on('clock', draw); on('live', draw); on('role', draw); on('members', () => { if (V()?.open && sideOpen() === 'voting') redraw('voting'); }); on('past', () => { redraw('votes'); paint(false); }); on('change', () => { if (sideOpen() === 'votes') redraw('votes'); });
function state() { // who is done; what they voted for stays secret
  side('voting', V()?.name || 'Voting', (b) => {
    const v = V(); if (!v?.open) { b.append(el('p', 'empty', 'No vote is running.')); return; } const here = new Set([...B.sync.peers.values()].map((p) => p.m).concat(me())), l = [...B.sync.members.values()].filter((m) => ['edit', 'host'].includes(m.role) && !m.ban && (here.has(m.id) || v.done.includes(m.id)));
    b.append(el('p', 'tip', `${plural(v.cast, 'vote')} given in all. ${v.done.length} of ${plural(l.length, 'person', 'people')} done. ${v.one ? 'One vote for each thing.' : 'Several votes may go to the same thing.'} The counts are shown at the end.`)); const t = el('div', 'btns'); t.append(S.btn('Go there', 'small', () => goThere(v))); b.append(t);
    if (mayEnd(v)) { const m = el('div', 'btns three'); for (const n of [1, 5, 10]) m.append(off(S.btn(`+ ${n} min`, 'small', () => send({ t: 'vote', do: 'more', ms: n * 60_000 })))); b.append(m); }
    for (const m of l) { const r = el('div', 'prow'), s = el('span', 'lt'); s.append(el('b', '', m.name + (m.id === me() ? ' (you)' : '')), el('small', '', v.done.includes(m.id) ? 'Done' : 'Still voting')); r.append(face(m.name, colorOf(m.id)), s); if (v.done.includes(m.id)) r.append(el('span', 'badge', '✓')); b.append(r); }
  });
}

// ---- afterwards
const ranked = (all, names = {}) => Object.entries(all).map(([id, n]) => { const o = get(id); return { id, n, o, tx: o ? titleOf(o) : (names[id] || 'Something') + ' (deleted)' }; }).sort((a, b) => b.n - a.n || a.tx.localeCompare(b.tx));
const rows = (b, l) => { const most = l[0]?.n || 1; for (const r of l) { const n = el('button', 'lrow voted'), t = el('span', 'lt'), bar = el('i', 'share1'); n.type = 'button'; n.dataset.k = r.id; bar.style.width = (r.n / most) * 100 + '%'; t.append(el('span', 'cut', r.tx), bar); n.append(el('b', 'count', String(r.n)), t); n.setAttribute('aria-label', `${r.tx}, ${plural(r.n, 'vote')}`); if (r.o) n.onclick = () => seek(r.o); else n.disabled = true; b.append(n); } };
const csv = (name, l) => download((name || 'votes') + '.csv', new Blob([table([['Votes', 'Text'], ...l.map((r) => [r.n, r.tx])])], { type: 'text/csv' }));
const onBoard = (name, l) => { const [x, y] = middle(), n = Math.min(40, l.length), top = name ? 1 : 0, o = add([...(top ? [{ t: 'text', x: round(x - 170), y: round(y - 40 - (n * 46) / 2), w: 340, h: 34, tx: name, fs: 20, b: 1 }] : []), ...l.slice(0, 40).map((r, i) => ({ t: 'shape', k: 'rect', x: round(x - 170), y: round(y + i * 46 - (n * 46) / 2), w: 340, h: 40, fl: r.n === l[0].n ? 'softgreen' : 'softgray', st: 'none', al: 'l', fs: 14, tx: `${r.n}   ${r.tx.slice(0, 60)}` }))], { gesture: gesture() }); if (o.length) S.toast('The result is on the board', { kind: 'ok' }); };
export function results(at) {
  side('votes', 'Votes', (b) => {
    const v = V(), over = v && !v.open ? v : null, past = B.sync.past.filter((p) => p.id !== over?.id); if (over) { const l = ranked(over.all || {}, B.sync.past.find((p) => p.id === v.id)?.names); b.append(el('h3', 'sect', v.name || 'Result of the vote')); if (l.length) { rows(b, l); tools(b, over, l); } else b.append(el('p', 'empty', 'Nobody has voted.')); }
    if (past.length) b.append(el('h3', 'sect', 'Earlier votes')); else if (!over) b.append(el('p', 'empty', 'No votes yet.'));
    for (const p of past) { const d = el('details', 'oldvote'), s = el('summary'), t = el('span', 'lt'), l = ranked(p.all, p.names); t.append(el('b', '', p.name || 'Vote'), el('small', '', `${stamp(p.at)} · ${plural(p.people, 'person', 'people')}, ${plural(l.reduce((a, r) => a + r.n, 0), 'vote')}`)); s.append(t); s.dataset.k = p.id; d.append(s); d.open = opened.has(p.id) || old === p.id; d.ontoggle = () => { if (d.open) opened.add(p.id); else opened.delete(p.id); }; rows(d, l); tools(d, p, l); b.append(d); }
  }, at);
}
const opened = new Set();
function tools(b, p, l) {
  const r = el('div', 'btns wrap'), cur = V()?.id === p.id; if (!cur) { const t = S.btn(old === p.id ? 'Hide the counts' : 'Show on the board', 'small', () => { old = old === p.id ? null : p.id; redraw('votes'); paint(false); }); t.dataset.k = 'sh' + p.id; r.append(t); }
  if (l.length) { if (canEdit()) r.append(S.btn('Put it on the board', 'small', () => onBoard(p.name, l))); r.append(S.btn('Save as a table', 'small', () => csv(p.name, l))); }
  if (leads() && B.sync.past.some((x) => x.id === p.id)) { const m = iconBtn('more', 'More', () => S.menu(m, [{ text: 'Change the name…', icon: 'edit', run: () => rename(p) }, '-', { text: 'Delete this result', icon: 'trash', danger: true, run: async () => { if (await S.confirm({ title: 'Delete this result?', text: 'It is gone for everybody. The things on the board stay.', ok: 'Delete', danger: true })) send({ t: 'vote', do: 'forget', id: p.id }); } }], { label: 'This vote' }), 'x'); r.append(m); } b.append(r);
}
function rename(p) { const f = el('form', 'askname'), t = el('input'), go = S.btn('Save', 'primary'), r = el('div', 'btns'); t.type = 'text'; t.maxLength = 80; t.value = p.name; t.setAttribute('aria-label', 'Name of the vote'); go.type = 'submit'; r.append(go); f.append(t, r); const d = S.dialog({ title: 'Name of the vote', body: f, quick: true }); t.select(); f.onsubmit = (e) => { e.preventDefault(); d.close(true); send({ t: 'vote', do: 'rename', id: p.id, name: t.value }); }; }

// ---- starting one
const FOR = [['note', 'Notes'], ['text', 'Texts'], ['shape', 'Shapes'], ['img', 'Pictures'], ['frame', 'Frames']], TIMES = [[0, 'No end'], [1, '1 minute'], [2, '2 minutes'], [3, '3 minutes'], [5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours'], [1440, '1 day'], [10080, '7 days']];
export function startVote(at) {
  if (V()?.open) { state(); return; } const o = { name: '', max: 3, one: false, min: 0, kinds: ['note', 'text', 'shape', 'img'], where: '', ...keep.get('votes', {}) }; o.name = ''; o.where = B.sel.size > 1 ? 'sel' : ''; const picked = selected(), fr = frames(); if (picked.length === 1 && picked[0].t === 'frame') o.where = picked[0].id;
  const name = el('input'); name.type = 'text'; name.maxLength = 80; name.placeholder = 'What is it about? (optional)'; name.setAttribute('aria-label', 'Name of the vote');
  const kinds = el('div', 'chs wrapped'); for (const [k, label] of [...FOR, ...Object.keys(KINDS).filter((k) => !FOR.some((f) => f[0] === k) && !['line', 'pen'].includes(k)).map((k) => [k, KINDS[k].name + 's'])]) { const b = S.btn(label, 'small', () => { o.kinds = o.kinds.includes(k) ? o.kinds.filter((x) => x !== k) : [...o.kinds, k]; b.classList.toggle('on', o.kinds.includes(k)); b.setAttribute('aria-pressed', String(o.kinds.includes(k))); go.disabled = !o.kinds.length || !live(); }); b.classList.toggle('on', o.kinds.includes(k)); b.setAttribute('aria-pressed', String(o.kinds.includes(k))); kinds.append(b); }
  const pick = (list, v, run, label) => { const s = el('select'); s.setAttribute('aria-label', label); for (const [val, t] of list) { const x = el('option', '', t); x.value = val; x.selected = String(val) === String(v); s.append(x); } s.onchange = () => run(s.value); return s; };
  const where = pick([['', 'The whole board'], ['view', 'What I see now'], ...(picked.length ? [['sel', 'Around the selection']] : []), ...fr.slice(0, 200).map((f) => [f.id, 'Frame: ' + titleOf(f).slice(0, 40)])], o.where, (v) => { o.where = v; }, 'Where'), time = pick(TIMES, o.min, (v) => { o.min = +v; }, 'Time');
  const what = () => {
    keep.set('votes', { max: o.max, one: o.one, min: o.min, kinds: o.kinds }); const m = { max: o.max, one: o.one ? 1 : 0, kinds: o.kinds, name: name.value.trim() }, r = (b) => [b.x, b.y, b.w, b.h].map(round); if (o.min) m.ms = o.min * 60_000;
    if (o.where === 'sel') { const b = union(picked.map(boxOf)); m.area = r({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 }); } else if (o.where === 'view') m.area = r({ x: B.cam.x, y: B.cam.y, w: B.size.w / B.cam.z, h: B.size.h / B.cam.z }); else if (o.where) m.frame = o.where; return m;
  }, begin = (f) => { closePop(); if (V()) send({ t: 'vote', do: 'clear' }); f(); };
  const go = off(S.btn('Start voting', 'primary', () => { const m = what(); begin(() => send({ t: 'vote', do: 'start', ...m })); }), !o.kinds.length || !live());
  const later = off(S.btn('Keep for later', 'small', () => { if (!name.value.trim()) { S.toast('Give it a name first, so that you find it again'); name.focus(); return; } const m = what(); if (live()) { B.sync.keepVote(m); closePop(); S.toast('Kept. You find it here, under Voting.', { kind: 'ok' }); } })), sets = el('div', 'votesets');
  for (const s of B.sync.sets) { const r = el('div', 'prow'), t = el('span', 'lt'); t.append(el('b', 'cut', s.name || 'Vote'), el('small', '', [plural(s.max, 'vote'), s.ms ? TIMES.find((x) => x[0] * 60_000 === s.ms)?.[1] || span(s.ms) : '', s.frame ? titleOf(get(s.frame) || { t: 'frame', tx: 'a deleted frame' }) : ''].filter(Boolean).join(' · '))); const x = iconBtn('trash', 'Delete this set-up', async () => { closePop(); if (await S.confirm({ title: `Delete the set-up "${s.name || 'Vote'}"?`, text: 'Results of votes stay.', ok: 'Delete', danger: true })) B.sync.dropVote(s.id); }, 'x'); r.append(t, off(S.btn('Start', 'small', () => begin(() => B.sync.startVote(s.id)))), x); sets.append(r); }
  pop(spot(at), [name, field('Votes each', amount(o.max, 1, 99, (v) => { o.max = v; }, 'Votes for each person')), S.row('One for each thing', S.toggle(o.one, (v) => { o.one = v; }, 'One for each thing')), field('For', kinds), field('Where', where), field('Time', time), el('p', 'tip', 'Who voted for what stays secret; the counts are shown at the end.'), go, ((r) => { r.append(later, S.btn('Earlier votes', 'small', () => { closePop(); if (sideOpen() !== 'votes') results(); })); return r; })(el('div', 'btns')), ...(B.sync.sets.length ? [el('h3', 'sect', 'Kept for later'), sets] : [])], { label: 'Voting', side: 'right', focus: innerWidth > 640 });
}
act('vote', { text: 'Voting', icon: 'vote', also: 'vote poll', when: leads, run: startVote }); act('votes', { text: 'Results of votes', icon: 'trend', run: () => results() });
