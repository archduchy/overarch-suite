import { MAX_SIDE, Refused, compose } from './model.js';
import { load, samePath } from './keep.js';
import { h, icon, iconButton, many, onMenu, put, textButton, write } from './panels.js';
import { ask, clock, dialog, field, fresh, listen, menu, open, say, typed } from './main.js';

const KINDS = '.easel,.png,.gif,.webp,.json', FEWER = 255;
const day = (ms, year) => new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...year ? { year: 'numeric' } : {} });
/** 3:42 PM today, Mon, Jan 4, 3:42 PM before that, with the year when it is another one. */
export function when(ms, now = Date.now()) {
  const a = new Date(ms), b = new Date(now);
  return a.toDateString() === b.toDateString() ? clock(ms) : `${day(ms, a.getFullYear() !== b.getFullYear())}, ${clock(ms)}`;
}

/** What the cards show, newest first: the drawings, and the work that is in no drawing yet. Times in ms. */
export function cards({ drawings, unsaved }) {
  const work = new Map(), out = [];
  for (const u of unsaved) {        // a file that was copied in Windows has the same id: the work belongs to the one it came from
    const d = drawings.find(x => x.id === u.id && samePath(x.path, u.target)) ?? (u.target ? null : drawings.find(x => x.id === u.id));
    if (d) work.set(d, u);
    else out.push({ key: u.id, name: u.name || 'Unsaved work', path: null, id: u.id, facts: u.target ? 'Its file is not among the drawings' : 'In no file yet', at: u.keptAt * 1000, late: u.keptAt * 1000, broken: u.broken });
  }
  for (const d of drawings) {
    const late = (work.get(d)?.keptAt ?? 0) * 1000;
    out.push({ key: d.path, name: d.name, path: d.path, id: d.id, facts: d.broken ? '' : `${d.w} × ${d.h}, ${many(d.frames, 'frame')}`, at: Math.max(d.mtime * 1000, late), mtime: d.mtime, late, broken: d.broken ?? '' });
  }
  return out.sort((a, b) => b.at - a.at);
}

export async function picked(files) {
  const json = files.find(f => /\.json$/i.test(f.name)), pictures = files.filter(f => f !== json), no = text => { throw new Refused('value', text); };
  if (pictures.length !== 1) no(pictures.length ? 'Please open one picture at a time. A sheet can come with its JSON.' : 'That is only the JSON of a sheet. Please choose its picture as well, with Ctrl.');
  const what = { import: await pictures[0].arrayBuffer(), name: pictures[0].name };
  if (!json) return what;
  let info;
  try { info = JSON.parse(await json.text()); } catch (e) { if (!(e instanceof SyntaxError)) throw e; no(`${json.name} can’t be read as JSON.`); }
  const size = [info?.frame_w, info?.frame_h];
  if (!size.every(v => Number.isInteger(v) && v > 0)) no(`${json.name} does not say how large a frame is.`);
  return { ...what, frame_w: size[0], frame_h: size[1] };
}

/** Two fields -> {frame_w, frame_h}, or null when they are no size of a frame. */
export function frameSize(w, tall) {
  const [a, b] = [w, tall].map(v => /^\s*\d{1,4}\s*$/.test(v) ? +v : 0);
  return Math.min(a, b) >= 1 && Math.max(a, b) <= MAX_SIDE ? { frame_w: a, frame_h: b } : null;
}
/** A picture that is called a sheet, as Easel's own are (walk_sheet.png), and came without its JSON. */
export const looksLikeSheet = what => /[ _-]sheet\.(png|webp)$/i.test(what.name) && !what.frame_w;

/** The tab, in box. Gives {update(), destroy()}; update() reads the list again and is called when the tab is shown. */
export function list(box, api) {
  const all = new Map(), pictures = new Map();          // key -> {json, node}; key -> {stamp, url}
  let reading = 0, gone = false, trashOpen = false, shownTrash = '';

  // ---------------------------------------------------------------- what stands there
  const file = h('input', { type: 'file', accept: KINDS, multiple: true, hidden: true, on: { change: () => { const f = [...file.files]; file.value = ''; if (f.length) openFiles(f); } } });
  const fill = h('button', { type: 'button', class: 'dr-btn dr-main', on: { click: () => did(() => fresh(api)) } }, icon('plus'), 'New');
  const pick = textButton('Open…', () => file.click());
  pick.title = 'A drawing, PNG, GIF, WebP or a sheet with its JSON. Pictures open as a copy.';
  const grid = h('div', { class: 'dr-cards' });
  const nothing = h('section', { class: 'dr-nothing', hidden: true }, h('h2', {}, 'No drawings yet'), h('p', {}, 'Press New for an empty one, or Open to draw on a copy of a picture.'));
  const wrong = h('section', { class: 'dr-nothing dr-trouble', role: 'alert', hidden: true }, h('p', {}), textButton('Try again', () => update()));
  const slow = h('p', { class: 'dr-slow', role: 'status' }), patience = setTimeout(() => write(slow, 'Reading the drawings…'), 400);
  const bin = h('button', { type: 'button', class: 'dr-binhead', 'aria-expanded': 'false', on: { click: () => { trashOpen = !trashOpen; fold(); } } }, icon('down'), h('span', {}));
  const rows = h('ul', { class: 'dr-binrows' }), full = h('div', { hidden: true }, h('p', { class: 'dr-facts dr-stays' }, 'Drawings stay here until you put them back.'), rows), trash = h('section', { class: 'dr-bin', hidden: true }, bin, full);
  const home = h('div', { class: 'dr-home', 'aria-busy': 'true' }, h('header', { class: 'dr-top' }, h('h1', {}, 'Draw'), fill, pick, file), slow, wrong, nothing, grid, trash);
  box.append(home);
  const fold = () => { put(bin, 'aria-expanded', trashOpen); full.hidden = !trashOpen; };

  // ---------------------------------------------------------------- doing
  /** Do it and read the list again. What is refused is said. */
  async function did(f) {
    try { await f(); } catch (e) { if (!(e instanceof Refused)) throw e; say(e.message); }
    await update();
  }
  const post = (route, json) => api(`/api/draw/${route}`, { json });
  const openIt = c => did(() => open(c.path ? { path: c.path } : { unsaved: c.id }, api));
  /** Open a picked file. Gives true, or the sentence why not. Too many colours are asked about. */
  async function enter(what) {
    try { await open(what, api); } catch (e) {
      if (!(e instanceof Refused) || e.code !== 'colours') throw e;
      if (!await ask({ title: 'Too many colours', text: `${e.message} The copy can be opened with ${FEWER} colours; the file itself stays as it is.`, buttons: [['Cancel', null], [`Open with ${FEWER} colours`, true]] })) return e.message;
      await open({ ...what, reduce: FEWER }, api);
    }
    return true;
  }
  /** A sheet without its JSON: how large is a frame? whole: it may also be opened as one picture. */
  function cut(what, text, whole) {
    const side = () => typed('', { inputmode: 'numeric', maxlength: 4 }), w = side(), tall = side();
    return dialog({ title: 'How large is a frame?', text: `${text} With its JSON picked together with it, Easel knows by itself.`,
      body: [h('div', { class: 'dr-row2 dr-sides' }, field('Width', w), field('Height', tall))], buttons: [['Cancel', null], ...whole ? [['As one picture', 'whole']] : [], ['Open', 'cut']],
      take: how => {
        const size = how === 'cut' ? frameSize(w.value, tall.value) : {};
        return size ? enter({ ...what, ...size }) : `Width and height are whole numbers from 1 to ${MAX_SIDE.toLocaleString('en-US')}.`;
      } });
  }
  const openFiles = files => did(async () => {
    const what = await picked(files);
    if (looksLikeSheet(what)) { await cut(what, `${what.name} came without its JSON.`, true); return; }
    try { await enter(what); } catch (e) {
      if (!(e instanceof Refused) || e.code !== 'size' || what.frame_w || /\.gif$/i.test(what.name)) throw e;
      await cut(what, `${e.message} If it is a sheet, it can be cut into its frames.`, false);
    }
  });
  const duplicate = c => did(async () => { const r = await post('duplicate', { path: c.path }); say(`“${r.name}” is made${c.late ? ', as it was last saved' : ''}.`); });
  const sendIt = c => did(async () => {
    if (!await ask({ title: `Send “${c.name}” to Review`, text: 'Puts it among the animations to judge. Nothing is approved.', buttons: [['Cancel', null], ['Send', true]] })) return;
    await post('send', { id: c.id, name: c.name, path: c.path });
    say('It is in Review now.');
  });
  const remove = c => did(async () => {
    const text = `It goes to the Bin, and you can put it back from there.${c.path ? ' What you sent to Review stays.' : ' It is kept there for 14 days.'}`;
    if (!await ask({ title: `Move “${c.name}” to the Bin?`, text, buttons: [['Cancel', null], ['Move to Bin', true, { danger: true }]], first: null })) return;
    await (c.path ? post('delete', { path: c.path }) : post('forget', { id: c.id }));
    say(`“${c.name}” is in the Bin.`);
  });
  const putBack = t => did(async () => { const { note } = await post('restore', { entry: t.entry }); say(`“${t.name}” is back.${note ? ` ${note}` : ''}`); });
  const versions = (c, at) => did(async () => {
    const { copies } = await api(`/api/draw/copies?id=${encodeURIComponent(c.id)}&path=${encodeURIComponent(c.path)}`);
    if (!copies.length) { say('There is no earlier version yet. Easel keeps one when you save.'); return; }
    menu(...at, copies.map(v => [when(v.at * 1000), () => did(() => open({ id: c.id, copy: v.name }, api))]));
  });
  /** Everything a card can do, the same for the right button and "...". */
  function actions(c, at) {
    const first = c.path ? '' : 'Save it once first', off = c.broken ? 'This file can’t be opened' : '';
    menu(...at, [['Open', () => openIt(c), { off }], ['Rename', () => rename(c), { key: 'F2', off: first }], ['Duplicate', () => duplicate(c), { off: first || off }], null,
      ['Earlier versions', () => versions(c, at), { off: first || off }], ['Send to Review', () => sendIt(c), { off }], null, ['Move to Bin', () => remove(c), { key: 'Del', danger: true }]]);
  }
  /** The name on the card becomes a field. Enter or leaving it keeps the name, Escape doesn't. */
  function rename(c) {
    const { node } = all.get(c.key), name = node.querySelector('.dr-called'), fault = node.querySelector('.dr-fault'), f = h('input', { class: 'dr-field dr-naming', type: 'text', 'aria-label': 'Name', maxlength: 60, spellcheck: false });
    let busy = false;
    const end = () => { const had = document.activeElement === f; busy = true; f.replaceWith(name); fault.hidden = true; if (had) node.querySelector('.dr-shot').focus({ preventScroll: true }); };
    const keep = async () => {
      const to = f.value.trim();
      if (busy) return;
      if (!to || to === c.name) { end(); return; }
      busy = true;
      let now;
      try { now = await post('rename', { path: c.path, name: to }); } catch (e) {
        if (!(e instanceof Refused)) throw e;
        busy = false;
        put(f, 'aria-invalid', 'true');
        write(fault, e.message);
        fault.hidden = false;
        return;
      }
      write(name, now.name);
      end();
      await update();
    };
    f.value = c.name;
    f.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') keep(); if (e.key === 'Escape') end(); });
    f.addEventListener('blur', keep);
    name.replaceWith(f);
    f.focus();
    f.select();
  }

  // ---------------------------------------------------------------- a card
  function card(c) {
    const stage = h('span', { class: 'dr-fit' }, h('span', { class: 'dr-facts' }, c.broken ? 'Can’t be opened' : ''));
    const more = iconButton('more', `More for ${c.name}`, () => { const r = more.getBoundingClientRect(); actions(c, [r.left, r.bottom + 6]); });
    const node = h('article', { class: `dr-card${c.broken ? ' dr-broken' : ''}`, 'aria-label': c.name },
      h('button', { type: 'button', class: 'dr-shot', 'aria-label': `Open ${c.name}`, on: { click: () => c.broken ? say(c.broken) : openIt(c) } }, stage),
      h('div', { class: 'dr-under' }, h('h3', { class: 'dr-called', title: c.name }, c.name), more),
      h('p', { class: 'dr-facts' }, c.broken || c.facts), h('p', { class: 'dr-fault', role: 'alert', hidden: true }),
      c.late ? h('p', { class: 'dr-late' }, `Not saved yet, ${when(c.late)}`) : h('p', { class: 'dr-facts' }, when(c.at)));
    onMenu(node, e => { if (!e.target.closest('input')) actions(c, [e.clientX, e.clientY]); });
    node.addEventListener('keydown', e => {
      if (e.target.closest('input')) return;
      const r = more.getBoundingClientRect();
      if (e.key === 'F2' && c.path) rename(c);
      else if (e.key === 'Delete') remove(c);
      else if (e.key === 'ContextMenu' || e.key === 'F10' && e.shiftKey) actions(c, [r.left, r.bottom + 6]);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    if (!c.broken) { stage.c = c; near.observe(stage); }
    return node;
  }
  /** The first frame of work that is in no file yet. Nothing is opened for drawing and nothing changes. */
  async function firstFrame(unsaved) {
    const { state } = await load(api, { unsaved }), { w, h: tall } = state, c = new OffscreenCanvas(w, tall);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(compose(state, 0).buffer), w, tall), 0, 0);
    return c.convertToBlob({ type: 'image/png' });
  }
  /** Pictures are asked for when their card comes near, and once for each state of the file or of the work. */
  const near = new IntersectionObserver(seen => { for (const s of seen) if (s.isIntersecting) { near.unobserve(s.target); show(s.target); } }, { scrollMargin: '400px' });
  async function show(stage) {
    const { key, path, id, mtime, late } = stage.c, stamp = path ? mtime : late;
    let p = pictures.get(key);
    if (p?.stamp !== stamp) {
      let png;
      try { png = path ? new Blob([await api(`/api/draw/preview?path=${encodeURIComponent(path)}`)], { type: 'image/png' }) : await firstFrame(id); } catch (e) {
        if (!(e instanceof Refused)) throw e;
        if (!path) write(stage.firstChild, 'Not saved yet');        // the card stays without a picture
        return;
      }
      if (gone) return;
      p = pictures.get(key);
      if (p) URL.revokeObjectURL(p.url);
      pictures.set(key, p = { stamp, url: URL.createObjectURL(png) });
    }
    const im = h('img', { src: p.url, alt: '', draggable: 'false' });
    im.onload = () => {             // as many whole times larger as fit; a picture that is larger than its place gets smaller
      const k = Math.min(stage.clientWidth / im.naturalWidth, stage.clientHeight / im.naturalHeight), s = k >= 1 ? Math.floor(k) : k;
      im.style.width = `${im.naturalWidth * s}px`;
      stage.replaceChildren(im);
    };
  }

  // ---------------------------------------------------------------- reading
  const read = () => { clearTimeout(patience); slow.hidden = true; put(home, 'aria-busy', null); };
  async function update() {
    const mine = ++reading;
    let got, thrown;
    try { [got, thrown] = await Promise.all([api('/api/draw/list'), api('/api/draw/trash')]); } catch (e) {
      if (!(e instanceof Refused)) throw e;
      if (gone || mine !== reading) return;
      write(wrong.firstChild, `The drawings can’t be shown. ${e.message}`);
      wrong.hidden = false;
      read();
      return;
    }
    if (gone || mine !== reading) return;           // asked again since, or taken away
    const now = cards(got), keys = new Set(now.map(c => c.key)), at = [...all].find(([, c]) => c.node.contains(document.activeElement))?.[0], place = at ? [...grid.children].indexOf(all.get(at).node) : 0;
    wrong.hidden = true;
    for (const [key, { node }] of all) if (!keys.has(key)) { node.remove(); all.delete(key); }
    for (const [key, p] of pictures) if (!keys.has(key)) { URL.revokeObjectURL(p.url); pictures.delete(key); }
    now.forEach((c, i) => {
      const json = JSON.stringify([c, when(c.at)]), was = all.get(c.key);
      if (was?.json !== json && !was?.node.querySelector('input')) {
        const node = card(c);
        was?.node.replaceWith(node);
        all.set(c.key, { json, node });
      }
      const { node } = all.get(c.key);
      if (grid.children[i] !== node) grid.insertBefore(node, grid.children[i] ?? null);
    });
    if (at && !home.contains(document.activeElement)) ((all.get(at)?.node ?? grid.children[Math.min(place, now.length - 1)])?.querySelector('.dr-shot') ?? fill).focus({ preventScroll: true });     // its card was made anew or is gone
    nothing.hidden = now.length > 0;
    const text = JSON.stringify(thrown.trash);
    if (text !== shownTrash) {
      shownTrash = text;
      rows.replaceChildren(...thrown.trash.map(t => h('li', {}, h('span', { class: 'dr-thrown' }, t.name),
        h('span', { class: 'dr-facts' }, t.kind === 'broken' ? `Easel can’t put this back. Its files are in .pixelhub/draw/trash/${t.entry}` : `${t.kind === 'unsaved' ? 'Unsaved work, ' : ''}${when(t.at * 1000)}`),
        t.kind === 'broken' ? null : h('button', { type: 'button', class: 'dr-btn', 'aria-label': `Put back ${t.name}`, on: { click: () => putBack(t) } }, 'Put back'))));
    }
    write(bin.lastChild, `Bin (${thrown.trash.length.toLocaleString('en-US')})`);
    trash.hidden = !thrown.trash.length;
    read();
  }

  const off = listen(what => { if (what !== 'open') update(); });
  const ready = update();
  return { update, ready, destroy() { gone = true; clearTimeout(patience); off(); near.disconnect(); for (const p of pictures.values()) URL.revokeObjectURL(p.url); home.remove(); } };
}
