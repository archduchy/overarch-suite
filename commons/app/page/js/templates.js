/* Templates on the board: the picker (pick.js), what it puts down, the host's own ones, and the help on an empty board. */
import { B, S, add, select, boxOf, canEdit, el, gesture, keep, middle, on, proofed, round, saveSet, say } from './core.js';
import { union } from './geo.js';
import { showBox, stage } from './view.js';
import { treeOf } from './kind-mind.js';
import { newCard } from './kind-card.js';
import { newKan } from './kind-kanban.js';
import { newId } from '../shared/schema.js';
import { LIST, byId, parts } from './pick-list.js';
import { openPicker } from './pick.js';
import { insert, render } from './clip.js';
import { api } from './people.js';
import { plural } from './ui.js';

parts.tree = (rows) => treeOf(rows, 0, 0);
parts.kanban = (C) => { const k = { ...newKan({ tx: 'Kanban', x: 0, y: 0, w: 1240, h: 560 }), id: newId() }; k.cl = C.map(([i, tx, c]) => ({ i, tx, c })); return [k, ...C.flatMap(([col, , , l], n) => l.map((tx, no) => newCard({ id: newId(), f: k.id, col, no, tx, x: 24 + n * 304, y: 108 + no * 84, w: 270 })))]; };
export const TEMPLATES = LIST.map((t) => [t.name, t.make]);
export function put(i) { // a number in the list, or a name out of it
  const t = typeof i === 'number' ? LIST[i] : byId(i); if (!t || !canEdit()) return []; const l = t.make(), solid = l.filter((o) => 'w' in o), u = union(solid), [mx, my] = middle(), dx = round(mx - u.x - u.w / 2), dy = round(my - u.y - u.h / 2), move = (p) => ({ ...p, x: p.x + dx, y: p.y + dy });
  const out = add(l.map((o) => (o.t === 'line' ? { ...o, a: move(o.a), e: move(o.e) } : move(o))), { gesture: gesture(), select: false }); if (out.length) { select([]); showBox(union(out.map(boxOf)), 60, 1); } return out;
}

// ---- the host's own ones
const host = () => B.sync?.me?.role === 'host' && !!B.key, pics = new Map(), wrong = (e) => S.toast(e?.message === 'full' ? 'There are too many templates. Delete some first.' : e?.message === 'empty' ? 'There is nothing in it that a template can hold' : 'That did not work. Try again.', { kind: 'error' });
const src = async (t) => { if (!t.thumb) return ''; const k = t.id + t.thumb; if (!pics.has(k)) pics.set(k, URL.createObjectURL(await (await api(`templates/${t.id}/thumb`)).blob())); return pics.get(k); };
const list = async () => { if (!host()) return []; try { return (await (await api('templates')).json()).templates.map((t) => ({ ...t, about: t.about || `${plural(t.things, 'thing')}`, was: t.about, src: () => src(t) })); } catch { S.toast('Your own templates could not be loaded', { kind: 'error' }); return []; } };
async function use(id) { try { const { objs } = await (await api(`templates/${id}/use`, { board: B.id })).json(), out = await insert({ objs, from: B.id }, middle()); if (out.length) { select([]); showBox(union(out.map(boxOf)), 60, 1); } } catch (e) { wrong(e); } }
function form(title, ok, v, words) { // name, description, and whether the words on notes come along
  const n = el('input'), a = proofed(el('textarea')), row = el('div', 'btns'); n.type = 'text'; n.maxLength = 80; n.value = n.defaultValue = v.name; n.autocomplete = 'off'; a.maxLength = 500; a.rows = 3; a.value = a.defaultValue = v.about || ''; let keepWords = false;
  const done = () => { const name = n.value.trim(); if (name) d.close({ name, about: a.value.trim(), ...(keepWords ? { words: 1 } : {}) }); else n.focus(); }; n.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(); } }; row.append(S.btn('Cancel', '', () => d.close()), S.btn(ok, 'primary', done));
  const l = (t, x) => { const w = el('label', 'field'); w.append(el('span', '', t), x); return w; }, d = S.dialog({ title, quick: true, body: [l('Name', n), l('What it is for', a), ...(words ? [S.row('Keep the words on notes', S.toggle(false, (x) => { keepWords = x; }, 'Keep the words on notes'), 'Off: the notes come empty. Comments and chat never come along.')] : []), row] }); n.select(); return d.done;
}
async function shot(c) { // a picture of at most 1000 px and 400 KB, as the host takes it
  for (const most of [1000, 700, 480, 320]) { const k = Math.min(1, most / Math.max(c.width, c.height)), n = el('canvas'); n.width = Math.max(1, Math.round(c.width * k)); n.height = Math.max(1, Math.round(c.height * k)); const x = n.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, n.width, n.height); const b = await new Promise((f) => n.toBlob(f, 'image/png')); if (b && b.size <= 400_000) return b; } throw new Error('This picture could not be made small enough');
}
export async function saveOwn(ids) { // the selected things, or the whole board
  if (!host()) return; const some = ids?.length ? ids : null, v = await form(some ? 'Make a template from this' : 'Make a template from this board', 'Make the template', { name: some ? '' : B.sync.name }, true); if (!v) return;
  try { const { id } = await (await api('templates', { board: B.id, ...v, ...(some ? { ids: some } : {}) })).json(); let bare = false; if (v.words) try { await api(`templates/${id}/thumb`, await shot(await render(some, { scale: 1 }))); } catch (e) { console.error(e); bare = true; } S.toast(bare ? 'The template is ready, but its picture could not be made' : 'The template is ready', { kind: bare ? 'warn' : 'ok', ms: 6000, button: { text: 'Show', run: () => say('templates', null, 'My own') } }); } catch (e) { wrong(e); }
}
on('template', saveOwn);
const pickFile = () => new Promise((f) => { const i = el('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/webp'; i.onchange = () => f(i.files[0]); i.oncancel = () => f(null); i.click(); });
async function menu(t, at, d) {
  const v = await S.menu(at, [{ text: 'Name and description…', value: 'edit', icon: 'edit' }, { text: 'Another picture…', value: 'pic', icon: 'picture' }, '-', { text: 'Delete', value: 'drop', icon: 'trash', danger: true }], { label: t.name }); if (!v) return;
  try {
    if (v === 'edit') { const x = await form('Name and description', 'Save', { name: t.name, about: t.was }); if (!x) return; await api(`templates/${t.id}/name`, x); }
    if (v === 'pic') { const f = await pickFile(); if (!f) return; const m = await createImageBitmap(f), c = el('canvas'), k = Math.min(1, 1000 / Math.max(m.width, m.height)); c.width = Math.max(1, m.width * k); c.height = Math.max(1, m.height * k); c.getContext('2d').drawImage(m, 0, 0, c.width, c.height); await api(`templates/${t.id}/thumb`, await shot(c)); }
    if (v === 'drop') { if (!(await S.confirm({ title: `Delete the template “${t.name}” for good?`, text: 'This can’t be undone. What was made from it stays.', ok: 'Delete', danger: true }))) return; await api(`templates/${t.id}/remove`, {}); }
    d.fresh(await mine(() => d));
  } catch (e) { wrong(e); }
}
const mine = async (d) => (await list()).map((t) => ({ ...t, menu: (at) => menu(t, at, d()) }));
async function open(auto) { let d = null; const own = await mine(() => d); if (document.querySelector('.pickbox') || !canEdit()) return; d = openPicker({ own, start: host() ? { on: B.set.picker !== false, set: (y) => { B.set.picker = y; saveSet(); } } : null, title: auto ? 'What do you begin with?' : 'Templates', onPick: (id) => { if (id.startsWith('own:')) use(id.slice(4)); else put(id); } }); }
on('templates', () => open(false));

// ---- the first look at an empty board
const start = el('div', 'start'); start.hidden = true; stage.append(start); let first = true;
const bare = () => !!B.sync?.me && B.sync.state === 'live' && !B.sync.view.size && canEdit();
function begin() { // once for each visit: what the home page chose, or the picker on a board that has never had anything on it
  if (!first || B.sync?.state !== 'live' || !B.sync.me) return; first = false; const k = 'start:' + B.id, id = keep.get(k, null); if (id) { keep.drop(k); if (id === 'none') return; if (bare() && typeof id === 'string') { if (id === 'miro') say('miro', { fresh: true }); else put(id); return; } }
  if (bare() && host() && B.set.picker !== false && !B.sync.rev && !document.querySelector('.veil')) open(true);
}
function empty() {
  const y = bare() && B.set.start && B.tool === 'select' && !B.editing; if (y === !start.hidden) return; start.hidden = !y; if (!y) { start.replaceChildren(); return; }
  const p = el('p', '', innerWidth > 640 ? (matchMedia('(pointer:coarse)').matches ? 'Pick a tool, or double-tap anywhere to write.' : 'Press N for a note, or double-click anywhere to write.') : 'Pick a tool below, or double-tap anywhere to write.'), row = el('div', 'btns'); for (const id of ['brainstorm', 'kanban', 'mindmap', 'flow']) row.append(S.btn(byId(id).name, '', () => put(id))); row.append(S.btn('All templates', '', () => say('templates')), S.btn('Hide this', '', () => { B.set.start = false; saveSet(); empty(); })); start.append(el('b', '', 'An empty board'), p, row);
}
for (const n of ['ready', 'change', 'tool', 'editing', 'role', 'live']) on(n, () => { if (B.ready || n === 'ready') { B.ready = true; empty(); begin(); } });
