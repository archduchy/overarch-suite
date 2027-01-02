/* Around the board: search, the menu "More", this person's settings, the list of keys, finding an action by its name. */
import { $, B, S, boxOf, canEdit, change, edit, el, gesture, get, icon, layers, on, saveSet, say } from './core.js';
import { paint, showBox } from './view.js';
import { paper } from './draw.js';
import { cleanText, LIMITS } from '../shared/schema.js';
import { KINDS, kind } from './kinds.js';
import { ACTIONS, can, menuOf } from './actions.js';
import { TOOLS, mayUse, setTool } from './tools.js';
import { NAMED, putDown, putable, shapes } from './together-put.js';
import { tags } from './thing-tags.js';
import { rename } from './people.js';
import { share } from './together-share.js';
import { list as talkList } from './talk.js';
import { saveBoard, savePicture } from './clip.js';
import { boardSettings, gridFixed } from './together-board.js';
import { act } from './together-keys.js';
import { may } from './together-rights.js';
import { seek } from './together-bits.js';
import { setSound, soundOn } from './together-timer.js';
import { bellCount } from './together-bell.js';
import { closeSide, plural, side, sideOpen } from './ui.js';

// ---- search: finds on the whole board, the rest steps back
let find = { q: '', kind: '', tag: '', at: 0, whole: false }; const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const word = /[\p{L}\p{N}]/u, place = (t, q) => { let i = -1; while ((i = t.indexOf(q, i + 1)) >= 0) if (!find.whole || (!word.test(t[i - 1] || ' ') && !word.test(t[i + q.length] || ' '))) return i; return -1; };
const textOf = (o) => (kind(o).texts?.(o) ?? (o.tx || '')) + (o.t === 'line' && !kind(o).texts ? (o.cs || []).map((c) => ' ' + (c.tx || '')).join('') : ''); // cs: the other captions of a line. All words of a thing: also a card's description, the cells of a table
const hit = (o, q) => !!o && !o.veil && (!find.kind || o.t === find.kind) && (!find.tag || (o.tg || []).includes(find.tag)) && (q ? place(fold(textOf(o)), q) >= 0 : !!(find.kind || find.tag));
const found = () => { const q = fold(find.q.trim()); return layers().map(get).filter((o) => hit(o, q)); };
// The open search learns what others change: only when a thing begins or ends to match, or a tag is new
let fresher = null, freshAt = 0; on('change', (ids) => {
  if (!fresher || freshAt || sideOpen() !== 'find') return; const q = fold(find.q.trim()), chips = new Set([...document.querySelectorAll('.bytag [data-k]')].map((n) => n.dataset.k));
  if (!ids || [...ids].some((id) => { const o = get(id); return !!B.hits?.has(id) !== hit(o, q) || B.sync.view.get(id)?.t === 'tag' || (o?.tg || []).some((g) => !chips.has(g)); })) freshAt = setTimeout(() => { freshAt = 0; if (sideOpen() === 'find') fresher(); }, 250);
});
on('search', (at) => {
  if (sideOpen() === 'find') { $('#side input')?.focus(); return; } const box = el('label', 'search'), t = el('input'), out = el('div', 'results'), rep = el('form', 'replace'), w = el('input'); t.type = 'search'; t.value = find.q; t.placeholder = 'Search this board'; t.setAttribute('aria-label', t.placeholder); t.dataset.first = 1; box.append(icon('search'), t); w.type = 'text'; w.placeholder = 'Replace with'; w.setAttribute('aria-label', w.placeholder); w.maxLength = 200; let seg = null; const byTag = el('div', 'chs wrapped bytag');
  const draw = () => {
    const used = new Set(layers().flatMap((id) => get(id)?.tg || [])), T = tags().filter((g) => used.has(g.id)); if (!T.some((g) => g.id === find.tag)) find.tag = ''; byTag.hidden = !T.length; byTag.setAttribute('role', 'group'); byTag.setAttribute('aria-label', 'Only with this tag');
    const had = byTag.contains(document.activeElement) && document.activeElement.dataset.k; byTag.replaceChildren(...T.map((g) => { const on = g.id === find.tag, b = el('button', 'tagchip' + (on ? ' on' : ''), g.tx); b.type = 'button'; b.dataset.k = g.id; b.style.setProperty('--c', paper(g.c)); b.setAttribute('aria-pressed', String(on)); b.onclick = () => { find.tag = on ? '' : g.id; find.at = 0; draw(); }; return b; })); if (had) byTag.querySelector(`[data-k="${had}"]`)?.focus();
    const l = found(), has = [...new Set(layers().map((id) => get(id)?.t))].filter((k) => k && k !== 'pen'); B.hits = find.q.trim() || find.kind || find.tag ? new Set(l.map((o) => o.id)) : null; paint(); out.replaceChildren(); rep.hidden = !canEdit() || !find.q.trim() || !l.length; find.at = Math.min(find.at, Math.max(0, l.length - 1));
    if (!seg && has.length > 1) { seg = el('div', 'chs wrapped kinds'); for (const k of ['', ...has]) { const b = S.btn(k ? KINDS[k].name + 's' : 'All', 'small', () => { find.kind = k; find.at = 0; for (const x of seg.children) x.classList.toggle('on', x === b); draw(); }); b.classList.toggle('on', k === find.kind); seg.append(b); } const w1 = S.btn('Whole words', 'small', () => { find.whole = !find.whole; find.at = 0; w1.classList.toggle('on', find.whole); w1.setAttribute('aria-pressed', String(find.whole)); draw(); }); w1.classList.toggle('on', find.whole); w1.setAttribute('aria-pressed', String(find.whole)); seg.append(w1); box.after(seg); }
    if (!find.q.trim() && !find.kind && !find.tag) { out.append(el('p', 'empty', 'Searches everything with words: notes, cards, tables, mind maps, shapes, lines and frames.')); return; } out.append(el('p', 'tip', l.length ? plural(l.length, 'match', 'matches') + '. Enter goes to the next one.' : 'Nothing found'));
    l.slice(0, 200).forEach((o, i) => { const b = el('button', 'lrow' + (i === find.at ? ' on' : '')), s = el('span', 'lt'), tx = textOf(o).replace(/\s+/g, ' '), p = Math.max(0, place(fold(tx), fold(find.q.trim())) - 24); b.type = 'button'; b.dataset.k = o.id; s.append(el('span', 'cut', (p ? '…' : '') + tx.slice(p, p + 140) || KINDS[o.t].name), el('small', '', KINDS[o.t].name)); b.append(icon({ note: 'sticky', text: 'type', shape: 'shapes', line: 'connector', img: 'picture', frame: 'frame', card: 'card', kan: 'kanban', tab: 'table', node: 'mindmap', emo: 'smileadd' }[o.t] || 'pen'), s); b.onclick = () => { find.at = i; seek(o); draw(); }; out.append(b); }); out.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  fresher = () => { const box = $('#side .sbody'), top = box.scrollTop, k = out.contains(document.activeElement) && document.activeElement.dataset.k, on = out.querySelector('.on')?.dataset.k, i = on ? found().findIndex((o) => o.id === on) : -1; if (i >= 0) find.at = i; draw(); box.scrollTop = top; if (k) out.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true }); };
  side('find', 'Search', (b, fresh) => { if (fresh) { b.append(box, byTag, rep, out); draw(); } else b.append(box, ...(seg ? [seg] : []), byTag, rep, out); }, at?.nodeType ? at : null);
  t.oninput = () => { find.q = t.value; find.at = 0; draw(); }; t.onkeydown = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeSide(); return; } if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); const l = found(); if (!l.length) return; const now = l[find.at]; if (B.sel.has(now.id) || e.key !== 'Enter') find.at = (find.at + (e.shiftKey || e.key === 'ArrowUp' ? -1 : 1) + l.length) % l.length; seek(l[find.at]); draw(); t.focus(); };
  const swap = (all) => { const l = (all ? found() : [found()[find.at]]).filter((o) => o && !o.lk && KINDS[o.t].write), q = find.q.trim(), re = new RegExp((find.whole ? '(?<![\\p{L}\\p{N}])' : '') + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (find.whole ? '(?![\\p{L}\\p{N}])' : ''), find.whole ? 'giu' : 'gi'); const g = gesture(), to = (tx, max, many = true) => { const v = cleanText(tx.replace(re, () => w.value), max, many); return v === undefined || v === tx ? null : v; }, own = l.filter((o) => kind(o).swap); change(l.filter((o) => !kind(o).swap).map((o) => o.id), (o) => { const tx = to(o.tx, kind(o).one ? LIMITS.title : kind(o).max || LIMITS.text, !kind(o).one); return tx === null ? null : { tx }; }, { gesture: g }); const more = own.flatMap((o) => kind(o).swap(o, to)); if (more.length) edit(more, { gesture: g }); S.toast(all ? plural(l.length, 'thing') + ' changed' : 'Changed'); draw(); }, one = S.btn('Replace', 'small', () => swap(false)), all = S.btn('Replace all', 'small', () => swap(true)); rep.onsubmit = (e) => { e.preventDefault(); swap(false); }; const two = el('div', 'btns'); two.append(one, all); one.type = 'submit'; one.onclick = null; rep.append(w, two); t.select();
}); 
on('escape', closeSide); on('seek', seek);
on('side', () => { if (sideOpen() !== 'find' && B.hits) { B.hits = null; paint(); } });

// ---- the button "More"
act('savePic', { group: 'More', text: 'Save as picture or PDF', icon: 'picture', asks: true, also: 'export download image png', when: () => may('save'), run: () => savePicture(null) }); act('saveFile', { group: 'More', text: 'Save as a file', icon: 'download', also: 'export download backup', when: () => may('save'), run: () => saveBoard() });
// What has a button at the top is in the list only while that button has no room there
const atTop = (id) => !!$(`#right [data-act="${id}"]`)?.offsetWidth, TOP = ['search', 'people', 'talklist', 'chat', 'bell', 'reactions', 'present', 'settings'];
on('more', (at) => S.menu(at, menuOf(['savePic', 'saveFile', '-', 'timer', 'vote', 'private', '-', 'frames', 'activity', 'bin', 'versions', '-', ...TOP.filter((id) => !atTop(id)), '-', 'find', 'keys', 'help', 'boardset', 'rights'], at).map((r) => (r.icon === 'bell' && bellCount() ? { ...r, text: `${r.text}: ${bellCount()}` } : r)), { label: 'More' }));
act('people', { text: 'People', icon: 'users', run: () => say('people') }); act('talklist', { text: 'Comments', icon: 'comment', run: (a) => talkList(a) }); act('settings', { group: 'More', text: 'My settings', icon: 'gear', keys: ['Ctrl+,'], run: () => settings() }); act('share', { text: 'Share', icon: 'share', run: () => share() });

// ---- settings: they stay in this browser
function gridRow(s, shut) { const g = S.seg([['', 'None'], ['dots', 'Dots'], ['lines', 'Lines']], s.grid || '', (v) => { s.grid = v || false; if (v) s.lines = v === 'lines'; saveSet(); paint(); }, 'Grid'); if (!gridFixed()) return S.row('Grid', g); for (const n of [g, ...g.querySelectorAll('button')]) n.disabled = true; g.classList.add('fixed'); const r = S.row('Grid', g, 'Set for the whole board.'); if (canEdit()) { const l = el('button', 'linkbtn', 'Settings of this board'); l.type = 'button'; l.onclick = () => { shut(); boardSettings(); }; (r.querySelector('small') || r).append(' ', l); } return r; }
export function settings() {
  const b = el('div', 'setbody'), s = B.set, put = (k) => (v) => { s[k] = v; saveSet(); paint(); };
  b.append(S.row('Look', S.seg(window.Look.ways(), window.Look.now(), (v) => window.Look.set(v), 'Look')), S.row('Less motion', S.toggle(window.Look.calm(), (v) => window.Look.setCalm(v), 'Less motion')),
    S.row('Mouse or touchpad', S.seg([['auto', 'Automatic'], ['mouse', 'Mouse'], ['touchpad', 'Touchpad']], s.wheel, put('wheel'), 'Mouse or touchpad'), 'Mouse: the wheel zooms, dragging moves the board, Shift and dragging selects. Touchpad: two fingers move the board, dragging selects.'),
    gridRow(s, () => d.close()), S.row('Snap to other things', S.toggle(s.snap, put('snap'), 'Snap to other things'), 'Hold Ctrl to move freely.'), S.row('Snap to the grid', S.toggle(s.gridsnap, put('gridsnap'), 'Snap to the grid')),
    S.row('Small map', S.toggle(s.map, put('map'), 'Small map')), S.row('Zoom buttons', S.toggle(s.zoom !== false, put('zoom'), 'Zoom buttons')), S.row('Undo buttons', S.toggle(s.undo !== false, put('undo'), 'Undo buttons'), 'Ctrl+Z and Ctrl+Y always work.'), S.row('Show others\u2019 cursors', S.toggle(s.cursors, put('cursors'), 'Show others\u2019 cursors')), S.row('Show flying reactions', S.toggle(s.fly !== false, put('fly'), 'Show flying reactions')), S.row('Show comments', S.toggle(s.talk, put('talk'), 'Show comments')), S.row('Single letters as keys', S.toggle(s.letters, put('letters'), 'Single letters as keys'), 'N for a note, T for text and so on.'), ...(window.wordsRow?.() || []), S.row('Sound when the time is up', S.toggle(soundOn(), setSound, 'Sound when the time is up')), S.row('Your name and colour', S.btn('Change', 'small', () => { d.close(); rename(); })), ...(canEdit() ? [S.row('For everybody', S.btn('Settings of this board', 'small', () => { d.close(); boardSettings(); }))] : []), S.row('All keys', S.btn('Show', 'small', () => { d.close(); say('keys'); })), S.row('Help', S.btn('Open', 'small', () => { d.close(); ACTIONS.help.run(); })));
  const d = S.dialog({ title: 'My settings', body: b, quick: true });
}
on('set', () => paint());

// ---- all keys, made from the tables
on('keys', () => {
  const g = {}, put = (n, t, k) => (g[n] ||= []).push([t, k]), nice = (k) => k.replace('PageUp', 'PgUp').replace('PageDown', 'PgDn').replace('Delete', 'Del').replace('ContextMenu', 'Menu'); for (const t in TOOLS) if (TOOLS[t].key) put('Tools', TOOLS[t].name, [TOOLS[t].key, TOOLS[t].also].filter(Boolean)); put('Tools', 'Rectangle, ellipse', ['R', 'O']); for (const a of Object.values(ACTIONS)) if (a.keys) put(a.group, a.text, a.keys.slice(0, 2));
  for (const [t, ...k] of [['Move the board', 'Space + drag'], ['Zoom', 'Ctrl + wheel'], ['Move the selection a little, more', '← ↑ → ↓', 'Shift + ←'], ['Copy next to it', 'Alt + ←'], ['Select the next one', 'Tab'], ['In the tool bar: from tool to tool', '↑', '↓'], ['Select what lies beside it', 'Ctrl + ←'], ['Copy while dragging', 'Alt'], ['Straight, or in proportion', 'Shift'], ['No snapping', 'Ctrl'], ['Next note while writing', 'Tab'], ['In a table: next cell, cell below', 'Tab', 'Enter'], ['In a table: go to another cell, select more', '←', 'Shift + ←'], ['In a table: write, new line in a cell', 'Enter', 'Shift + Enter'], ['In a table: empty the cells', 'Del'], ['In a mind map: a thought below it, beside it', 'Tab', 'Enter'], ['In a mind map: one level up, new line', 'Shift + Tab', 'Shift + Enter'], ['In a mind map: go to another thought', '←', '↑'], ['In a mind map: only move it, hang it nowhere else', 'Ctrl + drag'], ['Stop writing, let go', 'Esc'], ['While presenting: next, back, leave', '→', '←', 'Esc'], ['Move a frame in the list', 'Alt + ↑'], ['Name somebody in a comment', '@']]) put('With the mouse and arrows', t, k);
  const b = el('div', 'keys'); for (const [n, l] of Object.entries(g)) { const s = el('section'); s.append(el('h3', '', n)); for (const [t, k] of l) { const r = el('div'), q = el('span'); q.append(...k.map((x) => el('kbd', '', nice(x)))); r.append(el('span', '', t), q); s.append(r); } b.append(s); } S.dialog({ title: 'All keys', body: b, wide: true, quick: true });
});
// ---- an action by its name
on('palette', () => { const l = [], seen = new Set(); const put = (r) => { if (!seen.has(r.text)) { seen.add(r.text); l.push(r); } }; for (const id in ACTIONS) if (id !== 'find' && !ACTIONS[id].native && can(id)) menuOf([id]).forEach(put); for (const t in TOOLS) if (TOOLS[t].key && mayUse(t)) put({ text: NAMED[t] || TOOLS[t].name, icon: TOOLS[t].icon, count: TOOLS[t].key, run: () => (putable(t) ? putDown(t) : setTool(t)) }); if (canEdit()) [{ text: 'Many notes at once', icon: 'list', run: () => say('many') }, { text: 'Templates', icon: 'template', run: () => say('templates') }, { text: 'Add a picture', icon: 'picture', run: () => say('pick') }].forEach(put); const by = (p, q) => p.text.localeCompare(q.text), n = l.sort(by).length; shapes().sort(by).forEach(put); S.menu({ x: innerWidth / 2 - 130, y: 90 }, l, { filter: 'Find an action or a thing', label: 'Find an action' });
  for (const r of l) if (r.also) r.text += ' ' + r.also; // the rows are drawn by now: typing finds these words too, nobody reads them
  const m = $('.menu:not(.leaving)'); m?.querySelector('.find').addEventListener('input', () => { m.style.height = ''; }); // as high as what is found

  [...document.querySelectorAll('.menu .item')].forEach((r, i) => { if (i >= n) r.hidden = true; }); }); // the many shapes only come with the first letter
