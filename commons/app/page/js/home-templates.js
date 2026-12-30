/* The host's own templates, the picture of a board that the host chose, and a new board with a beginning. */
const S = window.Suite, { el, icon, btn } = S, $ = (s) => document.querySelector(s);
let H = null, list = null, pics = new Map();
const address = async (t) => { if (!t.thumb) return ''; const k = t.id + t.thumb; if (!pics.has(k)) pics.set(k, URL.createObjectURL(await (await H.ask(`templates/${t.id}/thumb`, undefined, true)).blob())); return pics.get(k); };
const pic = async (t, box) => { try { const a = await address(t); if (!a) return; const i = el('img'); i.alt = ''; i.src = a; box.classList.add('has'); box.replaceChildren(i); } catch (e) { console.error(e); } };
export async function load() { try { const l = (await H.ask('templates')).templates; if (JSON.stringify(l) !== JSON.stringify(list)) { list = l; draw(); } } catch (e) { if (!list) H.toast(H.say(e), { kind: 'error' }); } return list || []; }
function draw() {
  const box = $('#tpls'); box.hidden = !list.length; $('#notpl').hidden = !!list.length;
  box.replaceChildren(...list.map((t) => {
    const r = el('div', 'row'), p = el('div', 'pic'), x = el('div', 'txt'), n = el('button', 'nm'), use = btn('New board', '', () => make(t)), m = el('button', 'iconbtn'); p.append(icon('template')); pic(t, p); n.type = 'button'; n.textContent = t.name; n.title = t.name; n.onclick = () => make(t); x.append(n, el('div', 'meta', t.about || `${t.things === 1 ? '1 thing' : t.things + ' things'}, made ${H.time(t.made)}`)); if (t.about) x.lastChild.title = t.about; m.type = 'button'; m.title = 'More'; m.setAttribute('aria-label', `More for ${t.name}`); m.append(icon('more')); const open = (at) => menu(t, at); m.onclick = () => open(m); r.addEventListener('contextmenu', (e) => { e.preventDefault(); open({ x: e.clientX, y: e.clientY }); }); r.append(p, x, use, m); return r;
  }));
}
export async function browse() { // the ready-made ones and the own ones, on the home page
  const own = await load(), m = await picker(own, async (id, title) => { const mine = id.startsWith('own:') && own.find((t) => t.id === id.slice(4)); if (mine) { make(mine); return; } const name = await H.line(`New board from “${title}”`, 'Name', title, 'Create'); if (name) await H.busy(null, () => begin(name, { id })); }); return m;
}
async function make(t) { const name = await H.line(`New board from “${t.name}”`, 'Name', t.name, 'Create'); if (name) await H.busy(null, async () => { const { id } = await H.ask(`templates/${t.id}/board`, { name }); await H.settle(id); location.href = '/b/' + id; }); }
// name, description and, for a new one, whether the words on the notes come along
function form(title, ok, v, words) {
  const n = el('input'), a = el('textarea'), row = el('div', 'btns'), f = (label, x) => { const l = el('label', 'field'); l.append(el('span', '', label), x); return l; }; n.type = 'text'; n.maxLength = 80; n.value = n.defaultValue = v.name; n.autocomplete = 'off'; n.setAttribute('autofocus', ''); a.maxLength = 500; a.rows = 3; a.value = a.defaultValue = v.about || '';
  let keep = false; const done = () => { const name = n.value.trim(); if (name) d.close({ name, about: a.value.trim(), ...(keep ? { words: 1 } : {}) }); else n.focus(); }; n.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(); } }); row.append(btn('Cancel', '', () => d.close()), btn(ok, 'primary', done));
  const d = S.dialog({ title, quick: true, body: [f('Name', n), f('What it is for', a), ...(words ? [S.row('Keep the words on notes', S.toggle(false, (x) => { keep = x; }, 'Keep the words on notes'), 'Off: the notes come empty. Comments and chat never come along.')] : []), row] }); d.el.classList.add('asks'); n.select(); return d.done;
}
export async function from(b) { const v = await form('Make a template from this board', 'Make the template', { name: b.name }, true); if (v) await H.busy(null, async () => { const { id } = await H.ask('templates', { board: b.id, ...v }); let bare = false; if (b.thumb && v.words) { try { await H.ask(`templates/${id}/thumb`, await (await H.ask(`boards/${b.id}/thumb`, undefined, true)).blob()); } catch (e) { console.error(e); bare = true; } } H.toast(bare ? 'The template is ready, but its picture could not be made' : 'The template is ready', { kind: bare ? 'warn' : 'ok', ms: 6000, button: { text: 'Show', run: () => H.go('templates') } }); await load(); }); }
async function menu(t, at) {
  const v = await S.menu(at, [{ text: 'New board from it', value: 'use', icon: 'plus' }, { text: 'Name and description', value: 'edit', icon: 'edit' }, '-', { text: 'Delete for good', value: 'drop', icon: 'trash', danger: true }], { label: t.name });
  if (v === 'use') make(t); if (v === 'edit') { const x = await form('Name and description', 'Save', t); if (x) await H.busy(null, async () => { await H.ask(`templates/${t.id}/name`, x); await load(); }); }
  if (v === 'drop' && await S.confirm({ title: `Delete the template “${t.name}” for good?`, text: 'This can’t be undone. Boards made from it stay.', ok: 'Delete for good', danger: true })) await H.busy(null, async () => { await H.ask(`templates/${t.id}/remove`, {}); await load(); H.toast('Template deleted', { kind: 'ok' }); });
}

// ---- a new board: its name, and with what it begins
export async function fresh(ctl) {
  let from1 = null; const own = await load(), b = btn('', '', async () => { const v = await S.menu(b, [{ text: 'An empty board', value: '', on: !from1 }, { text: 'Browse templates…', value: 'pick', icon: 'template' }, ...(own.length ? ['-', ...own.map((t) => ({ text: t.name, value: 'own:' + t.id, icon: 'folder', on: from1?.id === 'own:' + t.id }))] : [])], { label: 'Begin with' }); if (v === undefined || v === null) return; if (v === 'pick') { picker(own, (id, title) => { from1 = { id, name: title }; word(); }); return; } from1 = v ? { id: v, name: own.find((t) => t.id === v.slice(4)).name } : null; word(); }), word = () => { b.replaceChildren(el('span', 'cut', from1 ? from1.name : 'An empty board'), S.arrow()); }; word(); b.id = 'begin';
  const name = await H.line('New board', 'Name', '', 'Create', [S.row('Begin with', b)]); if (!name) return;
  await H.busy(ctl, () => begin(name, from1));
}
// The board page puts a ready-made one on the new board when it opens it
async function begin(name, t) { const own = t?.id.startsWith('own:'), { id } = await H.ask(own ? `templates/${t.id.slice(4)}/board` : 'boards', { name }); if (t && !own) try { localStorage.setItem('start:' + id, JSON.stringify(t.id)); } catch (e) { console.error(e); } await H.settle(id); location.href = '/b/' + id; }
const picker = (own, onPick) => H.busy(null, async () => { const { openPicker } = await import('./pick.js'); let d = null; const list = (l) => l.map((t) => ({ id: t.id, name: t.name, about: t.about, src: () => address(t), menu: async (at) => { await menu(t, at); d.fresh(list(await load())); } })); d = openPicker({ own: list(own), onPick }); });

// ---- the picture of a board
export async function cover(b) {
  const i = el('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/webp'; i.id = 'coverfile'; i.hidden = true; document.body.append(i); i.onchange = () => { const f = i.files[0]; i.remove(); if (f) H.busy(null, async () => { await H.ask(`boards/${b.id}/cover`, await shrink(f)); await H.load(); H.toast('The picture is changed', { kind: 'ok' }); }); }; i.oncancel = () => i.remove(); i.click();
}
export const uncover = (b) => H.busy(null, async () => { await H.ask(`boards/${b.id}/cover/remove`, {}); await H.load(); H.toast('The board’s own picture is back', { kind: 'ok' }); });
async function shrink(f) { // 16:10, as the list shows it; smaller until the host takes it
  let p; try { p = await createImageBitmap(f); } catch { throw new H.Trouble('picture'); } const c = document.createElement('canvas'), k = c.getContext('2d');
  for (const w of [1000, 800, 640, 480, 320]) { const h = Math.round(w / 1.6), s = Math.max(w / p.width, h / p.height); c.width = w; c.height = h; k.fillStyle = '#fff'; k.fillRect(0, 0, w, h); k.imageSmoothingQuality = 'high'; k.drawImage(p, (w - p.width * s) / 2, (h - p.height * s) / 2, p.width * s, p.height * s); const b = await new Promise((r) => c.toBlob(r, 'image/png')); if (b && b.size <= 400_000) return b; }
  throw new H.Trouble('picture');
}

// ---- the bin: names exactly what goes, and asks again
export async function drop(list2, ctl) {
  const n = list2.length, names = el('ul', 'names2'); for (const x of list2.slice(0, 12)) names.append(el('li', '', x.name)); if (n > 12) names.append(el('li', '', `and ${n - 12} more`));
  const row = el('div', 'btns'), d = S.dialog({ title: n === 1 ? `Delete “${list2[0].name}” for good?` : `Delete ${n} boards for good?`, quick: true, body: [el('p', 'ask', n === 1 ? 'Everything on it goes: things, pictures, comments, chat and all older versions.' : 'Everything on them goes: things, pictures, comments, chat and all older versions.'), ...(n > 1 ? [names] : []), el('p', 'ask', 'This can’t be undone.'), row] }); row.append(btn('Cancel', '', () => d.close()), btn('Delete for good', 'danger', () => d.close(true))); if (!(await d.done)) return;
  if (!(await S.confirm({ title: 'Really for good?', text: n === 1 ? `“${list2[0].name}” can’t be brought back after this.` : `These ${n} boards can’t be brought back after this.`, ok: 'Yes, delete for good', danger: true }))) return;
  await H.busy(ctl, async () => { const r = await H.ask('bin/remove', { files: list2.map((x) => x.file) }); await H.load(); if (r.not?.length) H.toast(`${r.not.length === 1 ? 'One board' : r.not.length + ' boards'} could not be deleted. Try again later.`, { kind: 'error' }); else H.toast(n === 1 ? 'Deleted for good' : `${n} boards deleted for good`, { kind: 'ok' }); });
}
export const start = (home) => { H = home; };
