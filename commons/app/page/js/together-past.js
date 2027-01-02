/* What was: things taken away and how they come back, who changed what, and older versions of the board. */
import { B, S, boxOf, canEdit, clock, colorOf, el, get, icon, isHost, nameOf, on, select } from './core.js';
import { loose } from './view.js';
import { union } from './geo.js';
import { KINDS } from './kinds.js';
import { AFTER, api, erase, hurtFiles } from './people.js';
import { act } from './together-keys.js';
import { may } from './together-rights.js';
import { days, hour, live, off, place, seek, send, titleOf } from './together-bits.js';
import { closeSide, face, iconBtn, plural, redraw, side, sideOpen } from './ui.js';

const ICON = { note: 'sticky', text: 'type', shape: 'shapes', line: 'connector', img: 'picture', frame: 'frame', pen: 'pen' }, kindName = (t) => KINDS[t]?.name || { cell: 'Cell', emo: 'Emoji', tag: 'Tag' }[t] || 'Thing';
let lists = { gone: null, acts: null }, bad = false; const name = { gone: 'bin', acts: 'acts' };
async function load(what) { if (!live()) return; try { lists[what] = await B.sync.lately(what); bad = false; } catch { bad = true; if (lists[what]) S.toast(STALE, { kind: 'warn' }); } redraw(name[what]); }
const STALE = 'The list could not be brought up to date', backs = async () => { if (!live() || !canEdit() || !may('back')) return; try { lists.gone = await B.sync.lately('gone'); redraw('acts'); } catch { S.toast(STALE, { kind: 'warn' }); } }; // what the activity list offers to bring back
const wait = (b, what) => { if (lists[what]) return false; b.append(el('p', 'empty', bad ? 'That could not be loaded.' : 'Loading')); if (bad) b.append(S.btn('Try again', 'small', () => load(what))); return true; };
const day = (ms) => ['Today', 'Yesterday'][days(ms)] || new Date(ms).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
// More of a list: the host gives 500 at a time
const further = (b, what) => { const l = lists[what]; if (!l?.more) return; const n = off(S.btn('Show older ones', 'small', async () => { n.disabled = true; try { const m = await B.sync.lately(what, l.length); const all = [...l, ...m]; all.more = m.more; lists[what] = all; } catch { S.toast('That could not be loaded', { kind: 'warn' }); } redraw(name[what]); })); n.dataset.k = 'older'; b.append(n); };

// ---- the bin
// Out of the bin for good: only the host can, and it says exactly what goes
async function forGood(l, more) {
  const n = l.reduce((k, g) => k + g.n, 0), one = l.length === 1 ? l[0].l.map((o) => o.tx.replace(/\s+/g, ' ').trim() || kindName(o.t)).join(', ').slice(0, 120) : ''; if (!(await S.confirm({ title: `Delete ${plural(n, 'thing')} for good?`, text: `${one ? `“${one}”${l[0].n > l[0].l.length ? ' and more' : ''}. ` : more ? 'These are the ones in the list so far. ' : 'Everything in this list. '}This can’t be undone. Older versions of the board may still hold ${n === 1 ? 'it' : 'them'}.`, ok: n === 1 ? 'Delete' : `Delete ${n} things`, danger: true }))) return;
  try { await api(`boards/${B.id}/gone`, { ids: l.map((g) => g.i) }); S.toast(`${plural(n, 'thing')} deleted`, { kind: 'ok' }); } catch { S.toast('That did not work. Try again later.', { kind: 'error' }); } load('gone');
}
// The same, and out of everything else the host keeps of this board
async function everywhere(g) {
  const r = await erase({ ids: [g.i] }, true); if (!r) return; const one = g.l.map((o) => o.tx.replace(/\s+/g, ' ').trim() || kindName(o.t)).join(', ').slice(0, 120), it = r.n === 1 ? 'it' : 'them', at = [r.board && `${r.board} on the board`, r.bin && `${r.bin} in the bin`, r.old && plural(r.old, 'older version')].filter(Boolean);
  const was = r.was ? `\n\n${r.was.not ? 'Careful: ' : 'Also: '}${r.was.n === 1 ? 'an older state shows something else in its place' : `for ${r.was.n} of these, an older state shows something else`}${r.was.tx || r.was.by ? `, ${r.was.n === 1 ? '' : 'for example '}${[r.was.tx && `“${r.was.tx}”`, r.was.by && `by ${r.was.by}`].filter(Boolean).join(' ')}` : ''}. That goes as well.${r.was.not ? ' Somebody may have changed or replaced what another person made.' : ''} To keep it, press Cancel and look at the older versions first: one can be opened as a board of its own.` : '';
  const stays = r.pics ? `\n\n${r.pics === 1 ? 'One picture is' : `${r.pics} pictures are`} also used by something else (${at.join(', ')}). The picture stays for that.` : '', on = !r.on ? '' : ` ${r.n === 1 ? 'It is' : r.on === r.n ? 'They are' : `${r.on} of them ${r.on === 1 ? 'is' : 'are'}`} on the board again, and ${r.on === 1 ? 'goes' : 'go'} from there too.`;
  if (!(await S.confirm({ title: `Delete ${plural(r.n, 'thing')} everywhere?`, text: `“${one}”${g.n > g.l.length ? ' and more' : ''}. Gone from this board, its bin, ${r.versions ? plural(r.versions, 'older version') : 'its older versions'}, the activity list and everybody’s undo, with the picture files.${on}${was}${stays}\n\nComments about ${it} stay. Other boards, copies of this one and templates are not touched. Whoever has saved a picture or a copy still has it, and a browser may keep pictures it has shown for a while. The small picture of the board is made anew${r.cover ? ', and the one you chose is taken off' : ''}.${hurtFiles(r.hurt)}\n\n${AFTER}`, ok: 'Delete everywhere', danger: true }))) return;
  if ((await erase({ ids: [g.i] }))?.done) S.toast(`${plural(r.n, 'thing')} deleted everywhere`, { kind: 'ok' }); load('gone');
}
export function bin(at) {
  lists.gone = null; bad = false; side('bin', 'Bin of this board', (b) => {
    if (wait(b, 'gone')) return; const l = lists.gone; if (!l.length) { b.append(el('p', 'empty', 'Nothing was deleted lately.')); return; } b.append(el('p', 'tip', 'The newest are at the top. Things stay here for 90 days at most.')); let d = '';
    for (const g of l) { if (day(g.at) !== d) { d = day(g.at); b.append(el('h3', 'sect', d)); } const r = el('div', 'prow bin'), t = el('span', 'lt'), first = g.l[0]; t.append(el('span', 'cut', g.l.map((o) => o.tx.replace(/\s+/g, ' ').trim() || kindName(o.t)).join(', ') || 'Things'), el('small', '', `${plural(g.n, 'thing')} · ${nameOf(g.m)} · ${hour(g.at)}`)); r.append(icon(ICON[first?.t] || 'trash'), t);
      if (canEdit() && may('back')) { const k = off(S.btn('Put back', 'small', () => { if (send({ t: 'revive', id: g.i })) k.disabled = true; })); k.dataset.k = g.i; r.append(k); } if (isHost() && B.key) { const x = off(iconBtn('trash', 'Delete', () => S.menu(x, [{ text: 'Delete from the bin…', icon: 'trash', run: () => forGood([g]) }, { text: 'Delete everywhere, older versions too…', icon: 'eraser', danger: true, run: () => everywhere(g) }], { label: 'Delete' }), 'x')); x.dataset.k = 'x' + g.i; r.append(x); } b.append(r); }
    if (isHost() && B.key && l.length > 1) { const x = off(S.btn(`Delete ${plural(l.reduce((k, g) => k + g.n, 0), 'thing')}`, 'small', () => forGood([...l], l.more))); x.dataset.k = 'xall'; b.append(x); } further(b, 'gone');
  }, at?.nodeType ? at : null); if (sideOpen() === 'bin') load('gone');
}
on('revived', async (ids) => { for (let i = 0; i < 20 && !ids.every((x) => get(x)); i++) await new Promise((r) => setTimeout(r, 100)); const l = ids.filter((i) => get(i) && KINDS[get(i).t]); if (l.length) { loose(); select(l); place(union(l.map((i) => boxOf(get(i)))), 120, 1); } S.toast(l.length ? plural(l.length, 'thing') + ' put back' : 'It is here already', { kind: 'ok' }); });

// ---- who changed what: by day, and in a day by person
let whose = '', unfold = new Set(); const DID = { '+': 'made', '-': 'deleted' }, back1 = (a) => (a.k === '-' && canEdit() && may('back') ? lists.gone?.find((g) => g.at === a.at && g.m === a.m) : null); // a deletion and its entry in the bin carry the same time
export function activity(at) {
  lists.acts = null; bad = false; whose = ''; unfold = new Set(); side('acts', 'Activity', (b) => {
    if (wait(b, 'acts')) return; const all = lists.acts; if (!all.length) { b.append(el('p', 'empty', 'Nothing has changed yet.')); return; } const who = [...new Set(all.map((a) => a.m))]; if (who.length > 1) { const s = el('select'); s.setAttribute('aria-label', 'Whose changes'); for (const m of ['', ...who]) { const o = el('option', '', m ? nameOf(m) : 'Everybody'); o.value = m; o.selected = m === whose; s.append(o); } s.onchange = () => { whose = s.value; s.blur(); redraw('acts'); }; b.append(s); }
    const by = new Map(); for (const a of all) if (!whose || a.m === whose) { const d = day(a.at); if (!by.has(d)) by.set(d, new Map()); const g = by.get(d); if (!g.has(a.m)) g.set(a.m, []); g.get(a.m).push(a); }
    for (const [d, g] of by) { b.append(el('h3', 'sect', d)); for (const [m, l] of g) {
      const h = el('div', 'prow whohead'), t = el('span', 'lt'), n = (k) => l.filter((a) => (k ? a.k === k : !DID[a.k])).length, bits = [[n('+'), 'made'], [n(''), 'changed'], [n('-'), 'deleted']].filter((x) => x[0]).map((x) => `${x[1]} ${x[0]}`); t.append(el('b', '', nameOf(m)), el('small', '', bits.join(', '))); h.append(face(nameOf(m), colorOf(m)), t); b.append(h); const k = d + m, open = unfold.has(k) || l.length <= 7;
      for (const a of open ? l : l.slice(0, 5)) { const o = get(a.id), r = el('div', 'actrow'), go = el('button', 'lrow'), s = el('span', 'lt'), c = el('span', 'cut'), g1 = o ? null : back1(a); go.type = 'button'; go.dataset.k = a.id; const same = g1?.l.filter((x) => x.t === a.t), lost = same?.length === 1 && g1.n <= 5 ? same[0].tx.replace(/\s+/g, ' ').trim() : ''; c.append(DID[a.k] || 'changed', ' ', o ? (titleOf(o) === kindName(o.t) ? 'a ' + kindName(o.t).toLowerCase() : `“${titleOf(o).slice(0, 60)}”`) : lost ? `“${lost.slice(0, 60)}”` : 'a ' + kindName(a.t).toLowerCase()); s.append(c, el('small', '', hour(a.at))); go.append(s); go.onclick = () => { const x = get(a.id); if (x) seek(x); else { closeSide(); bin(at); } }; if (!o) go.title = 'It is in the bin of this board'; r.append(go);
        if (g1) { const q = off(S.btn('Put back', 'small', () => { if (send({ t: 'revive', id: g1.i })) q.disabled = true; })); q.dataset.k = 'b' + a.id; if (g1.n > 1) q.title = `Puts back ${plural(g1.n, 'thing')} that were deleted together`; r.append(q); } b.append(r); }
      if (!open) { const o = S.btn(`${l.length - 5} more by ${nameOf(m)}`, 'small', () => { unfold.add(k); redraw('acts'); }); o.dataset.k = 'u' + k; b.append(o); } } }
    further(b, 'acts');
  }, at?.nodeType ? at : null); if (sideOpen() === 'acts') { load('acts'); backs(); }
}
let soon = 0; on('change', () => { const w = { bin: 'gone', acts: 'acts' }[sideOpen()]; if (w && !soon) soon = setTimeout(() => { soon = 0; if (sideOpen() !== name[w]) return; load(w); if (w === 'acts') backs(); }, 1500); });

// ---- versions: only on the host's own page
let olds = null; const path = () => `boards/${B.id}/versions`;
async function loadOlds() { try { olds = (await (await api(path())).json()).versions.sort((a, b) => b.at - a.at); } catch { olds = null; bad = true; } redraw('versions'); }
const ask = (title, text, value, ok) => new Promise((done) => { const f = el('form', 'askname'), t = el('input'), go = S.btn(ok, 'primary'), r = el('div', 'btns'); t.type = 'text'; t.maxLength = 80; t.value = value; t.setAttribute('aria-label', 'Name'); t.placeholder = 'Name (optional)'; go.type = 'submit'; r.append(go); if (text) f.append(el('p', 'ask', text)); f.append(t, r); const d = S.dialog({ title, body: f, quick: true }); t.focus(); t.select(); f.onsubmit = (e) => { e.preventDefault(); d.close(true); done(t.value.trim()); }; d.done?.then?.(() => done(null)); });
const post = async (m, good) => { try { const r = await (await api(path(), m)).json(); if (good) S.toast(good, { kind: 'ok' }); return r; } catch { S.toast('That did not work. Is the host program still running?', { kind: 'error' }); return null; } finally { loadOlds(); } };
async function look(v) { const tab = window.open('', '_blank'), stamp = `${new Date(v.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${hour(v.at)}`, r = await post({ at: v.at, as: 'new', name: `${B.sync.name.slice(0, 50)} (${stamp})` }); if (!r?.id) { tab?.close(); return; } if (tab) tab.location.href = `/b/${r.id}`; S.toast('The version is a board of its own now. This one stays as it is.', { kind: 'ok', ms: 9000, ...(tab ? {} : { button: { text: 'Open', run: () => { location.href = `/b/${r.id}`; } } }) }); }
async function back(v) { if (await S.confirm({ title: 'Go back to this version?', text: `Everybody sees the board as it was at ${clock(v.at)}. The board as it is now is kept as a version, so you can return to it.`, ok: 'Go back' })) { const r = await post({ at: v.at }); if (r) S.toast(`The board is back at ${clock(v.at)}`, { kind: 'ok' }); } }
export function versions(at) {
  if (!isHost() || !B.key) { S.toast('Only the host can see older versions'); return; } olds = null; bad = false; side('versions', 'Older versions', (b) => {
    const t = el('div', 'btns'), k = S.btn('Keep the board as it is now…', 'small primary', async () => { const n = await ask('Keep this version', 'Give it a name to find it again.', '', 'Keep'); if (n !== null) post({ keep: n || 'Kept by hand' }, 'Version kept'); }); k.dataset.k = 'keep'; t.append(k); b.append(t, el('p', 'tip', 'Versions are also kept by themselves from time to time. Named ones stay longest.')); if (!olds) { b.append(el('p', 'empty', bad ? 'That could not be loaded.' : 'Loading')); return; } if (!olds.length) b.append(el('p', 'empty', 'No versions yet.')); let d = '';
    for (const v of olds) { if (day(v.at) !== d) { d = day(v.at); b.append(el('h3', 'sect', d)); } const r = el('div', 'prow'), s = el('span', 'lt'), m = iconBtn('more', 'What to do with it', () => S.menu(m, [{ text: 'Open as a new board', icon: 'copy', run: () => look(v) }, { text: 'Go back to it', icon: 'undo', run: () => back(v) }, { text: v.name ? 'Change the name…' : 'Give it a name…', icon: 'edit', run: async () => { const n = await ask('Name of this version', '', v.name || '', 'Save'); if (n !== null) post({ at: v.at, name: n }); } }], { label: 'This version' }), 'x'); m.dataset.k = String(v.at); s.append(el('b', '', v.name || hour(v.at)), el('small', '', [v.name ? hour(v.at) : '', Number.isFinite(v.objects) ? plural(v.objects, 'thing') : ''].filter(Boolean).join(' · '))); r.append(icon(v.name ? 'star' : 'clock'), s, S.btn('Preview', 'small', () => look(v)), m); b.append(r); }
  }, at?.nodeType ? at : null); if (sideOpen() === 'versions') loadOlds();
}
act('bin', { text: 'Bin of this board', icon: 'trash', also: 'deleted things', when: () => canEdit(), run: bin }); act('activity', { text: 'Activity', icon: 'list', when: () => canEdit(), run: activity }) /* the host tells both only to editors */; act('versions', { text: 'Older versions', icon: 'clock', also: 'history backup', when: () => isHost() && !!B.key, run: versions });
