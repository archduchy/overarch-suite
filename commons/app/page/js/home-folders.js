/* Folders on the home page: a row above the boards. A board lies in one folder or in none; a deleted folder leaves its boards. */
const S = window.Suite, { el, icon, btn } = S;
let H = null, at = '', print = '', dragged = null; try { at = sessionStorage.getItem('folder') || ''; } catch (e) { console.error(e); }
export const folder = { get id() { return H.state()?.folders.some((f) => f.id === at) ? at : ''; }, has: (b) => !folder.id || b.folder === folder.id, name: (id) => H.state().folders.find((f) => f.id === id)?.name || '' };
const go = (id) => { at = id; try { sessionStorage.setItem('folder', id); } catch (e) { console.error(e); } H.draw(); };
const send = (what, body, ctl, text, more) => H.busy(ctl, async () => { const r = await H.ask(what, body); await H.load(); if (text) H.toast(text, { kind: 'ok', ...more }); return r; });

async function add(ctl) { const name = await H.line('New folder', 'Name', '', 'Create'); if (!name) return ''; const r = await send('folders', { name }, ctl); return r?.id || ''; }
export async function put(ids, id, ctl) { // boards into a folder, '' out of all
  const name = id && folder.name(id), was = ids.map((b) => [b, H.state().boards.find((x) => x.id === b)?.folder || '']);
  await send('folders/move', { boards: ids, folder: id }, ctl, name ? `Moved to “${name}”` : 'Taken out of the folder', { ms: 6000, button: { text: 'Undo', run: async () => { for (const [b, f] of was) await send('folders/move', { boards: [b], folder: f }); } } });
}
export async function choose(b, anchor) {
  const l = H.state().folders, v = await S.menu(anchor, [...l.map((f) => ({ text: f.name, value: f.id, icon: 'folder', on: f.id === b.folder })), ...(l.length ? ['-'] : []), ...(b.folder ? [{ text: 'In no folder', value: 'none', icon: 'x' }] : []), { text: 'New folder…', value: 'new', icon: 'plus' }], { label: 'Move to a folder' });
  if (!v || v === b.folder) return; const id = v === 'new' ? await add() : v === 'none' ? '' : v; if (v !== 'new' || id) await put([b.id], id);
}
async function menu(f, anchor) {
  const v = await S.menu(anchor, [{ text: 'Rename…', value: 'name', icon: 'edit' }, '-', { text: 'Delete the folder', value: 'drop', icon: 'trash', danger: true }], { label: f.name });
  if (v === 'name') { const name = await H.line('Rename the folder', 'Name', f.name, 'Save'); if (name && name !== f.name) await send(`folders/${f.id}/name`, { name }); }
  if (v === 'drop') { const n = H.state().boards.filter((b) => b.folder === f.id).length; if (await S.confirm({ title: `Delete the folder “${f.name}”?`, text: n ? `Its ${n === 1 ? 'board stays' : n + ' boards stay'}: you find ${n === 1 ? 'it' : 'them'} under “All boards”.` : 'It is empty.', ok: 'Delete the folder', danger: true })) await send(`folders/${f.id}/remove`, {}, null, 'Folder deleted'); }
}
export function draw() {
  const s = H.state(), box = document.querySelector('#folders'), now = folder.id, count = (id) => s.boards.filter((b) => b.folder === id).length, p = JSON.stringify([s.folders, now, s.boards.map((b) => b.folder)]);
  if (p === print) return; print = p; const had = box.contains(document.activeElement) ? document.activeElement.dataset.k : ''; box.hidden = !s.boards.length && !s.folders.length;
  const chip = (id, name, ic, n) => {
    const w = el('span', 'fchip'), b = btn('', 'small', () => go(id)); b.dataset.k = 'f' + id; b.append(icon(ic), el('span', 'cut', name), el('small', '', String(n))); b.title = name; b.classList.toggle('on', id === now); b.setAttribute('aria-pressed', String(id === now)); w.append(b);
    w.addEventListener('dragover', (e) => { if (!dragged) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; w.classList.add('drop'); }); w.addEventListener('dragleave', () => w.classList.remove('drop'));
    w.addEventListener('drop', (e) => { e.preventDefault(); w.classList.remove('drop'); const b2 = dragged; dragged = null; if (b2 && (b2.folder || '') !== id) put([b2.id], id); }); return w;
  };
  box.replaceChildren(chip('', 'All boards', 'grid', s.boards.length), ...s.folders.map((f) => { const c = chip(f.id, f.name, 'folder', count(f.id)); c.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(f, { x: e.clientX, y: e.clientY }); }); const m = el('button', 'iconbtn'); m.type = 'button'; m.dataset.k = f.id === now ? 'fm' : 'fm' + f.id; m.title = 'More'; m.setAttribute('aria-label', `More for the folder ${f.name}`); m.append(icon('more')); m.onclick = () => menu(f, m); c.append(m); return c; }), (() => { const b = btn('', 'small ghost', async () => { const id = await add(b); if (id) go(id); }); b.dataset.k = 'fnew'; b.append(icon('plus'), el('span', '', 'New folder…')); return b; })());
  if (had) [...box.querySelectorAll('button')].find((b) => b.dataset.k === had)?.focus({ preventScroll: true });
}
export const drags = (row, board) => { row.draggable = true; row.addEventListener('dragstart', (e) => { if (e.target.closest?.('input')) { e.preventDefault(); return; } dragged = board(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragged.name); row.classList.add('held'); }); row.addEventListener('dragend', () => { dragged = null; row.classList.remove('held'); for (const n of document.querySelectorAll('.fchip.drop')) n.classList.remove('drop'); }); };
export const start = (home) => { H = home; };
