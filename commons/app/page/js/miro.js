/* The window "Bring in a Miro board": files are chosen, dropped or pasted, a preview says what will come, and a summary what came.
   Loaded only when somebody asks for it. What the files say is decided in miro-words.js and miro-map.js, placing happens in miro-place.js;
   in here are only the window, the pictures of the board and where it lands. Nothing from a file is ever asked for on the network. */
import { LIMITS, newId } from '../shared/schema.js';
import { B, S, canEdit, boxOf, edit, el, everything, gesture, get, icon, isHost, lowZ, middle, select, topZ } from './core.js';
import { bringPicture } from './clip.js';
import { inBox, loose as letGo, showBox, stage } from './view.js';
import { tallFor, textSize } from './thing-text.js';
import { why } from './thing-send.js';
import { api, here } from './people.js';
import { joined } from './joined.js';
import { union } from './geo.js';
import { MOST, ONLY_WORDS, RTB, csv, decode, fromMiro, looksBinary, planOf, stayed, words } from './miro-words.js';
import { changedWords, kindsOf, lackWords, many, mapPlan, settle, things } from './miro-map.js';
import { PRIVATE, noRoom, pictureRoom, place } from './miro-place.js';

const PAGES = 50, SHARP = 2600, FILE = 200e6, MANY = 2000, SEEN = 500, SLOW = 30_000, NAME = 'Miro board', BESIDE = 200;
const HERE = new URL('../pdf/', import.meta.url).href; let sheet = null;
const styles = () => sheet ||= new Promise((ok) => { const l = el('link'); l.rel = 'stylesheet'; l.href = new URL('../miro.css', import.meta.url).href; l.onload = ok; l.onerror = () => { console.error('miro.css did not load'); ok(); }; document.head.append(l); });
const pipe = new MessageChannel(), due = []; pipe.port1.onmessage = () => due.shift()?.(); const breathe = () => new Promise((f) => { due.push(f); pipe.port2.postMessage(0); }); // lets the page paint and hear keys, also when it is not in front
const p = (cls, ...n) => { const e = el('p', cls); e.append(...n); return e; }, strong = (t) => el('b', '', t);

// ---- pictures of the board
const called = (f) => (f.name || 'The file').slice(0, 60), BAD = { PasswordException: (n) => `${n} has a password. Save it without one, then try again.`, InvalidPDFException: (n) => `${n} is damaged or not a PDF.`, big: (n) => `${n} has a page that is too big to show here.`, none: (n) => `${n} has no pages.` };
async function sheets(file, tell, stopped) { // the pages of a PDF, painted here
  const m = await import('../pdf/pdf.js'); m.GlobalWorkerOptions.workerSrc = HERE + 'pdf.worker.js'; const out = [], task = m.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useWasm: false, wasmUrl: HERE, enableXfa: false, disableWorkerRendering: true, maxImageSize: 60e6, verbosity: 0 });
  try {
    const doc = await task.promise, n = Math.min(doc.numPages, PAGES); if (!n) throw new Error('none');
    for (let i = 1; i <= n; i++) {
      if (stopped()) return []; tell(n > 1 ? `Opening the PDF, page ${i} of ${n}` : 'Opening the PDF'); const page = await doc.getPage(i), one = page.getViewport({ scale: 1 }); if (!(one.width > 0 && one.height > 0)) throw new Error('none');
      const v = page.getViewport({ scale: Math.min(SHARP / Math.max(one.width, one.height), 8) }), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(v.width)); c.height = Math.max(1, Math.round(v.height)); await page.render({ canvas: c, viewport: v, background: '#ffffff' }).promise; page.cleanup();
      const blob = await new Promise((f) => c.toBlob(f, 'image/webp', 0.9)); c.width = 0; if (!blob) throw new Error('big'); out.push({ key: newId(8), file: blob, w: one.width, h: one.height, name: doc.numPages > 1 ? `${file.name}, page ${i}`.slice(0, LIMITS.title) : file.name });
    } out.all = doc.numPages; return out;
  } catch (e) { throw Object.assign(new Error(BAD[e?.name === 'Error' ? e.message : e?.name]?.(called(file)) || `${called(file)} could not be read.`), { cause: e }); } finally { task.destroy().catch(console.error); }
}
async function photo(file) { // how big a picture is; painted anew only when it goes up
  const url = URL.createObjectURL(file), i = new Image(); try { i.src = url; await i.decode(); } catch (e) { throw Object.assign(new Error(`${called(file)} could not be read as a picture.`), { cause: e }); } finally { URL.revokeObjectURL(url); } if (!(i.naturalWidth > 0 && i.naturalHeight > 0)) throw new Error(`${called(file)} does not say how big it is, so it can’t be shown.`); return [{ key: newId(8), file, w: i.naturalWidth, h: i.naturalHeight, name: file.name }];
}

// ---- a new board: what was chosen waits in this browser until its page opens, and is taken out at once
const store = (run) => new Promise((ok, bad) => { const q = indexedDB.open('commons-miro', 1); q.onupgradeneeded = () => q.result.createObjectStore('wait'); q.onerror = () => bad(q.error); q.onsuccess = () => { const db = q.result, t = db.transaction('wait', 'readwrite'), r = run(t.objectStore('wait')); t.oncomplete = () => { db.close(); ok(r?.result); }; t.onerror = t.onabort = () => { db.close(); bad(t.error); }; }; });
const waiting = async () => { let v; await store((s) => { const r = s.get(B.id); r.onsuccess = () => { v = r.result; s.clear(); }; return r; }); return v; };
async function elsewhere(s) {
  const { id } = await (await api('boards', { name: NAME })).json(); await store((t) => { t.clear(); return t.put({ rows: s.rows, notes: s.notes, as: s.as, backs: s.backs }, id); }); localStorage.setItem('start:' + id, JSON.stringify('miro')); location.href = '/b/' + id;
}

// ---- what it becomes
const look = { fits: (o) => !tallFor(o), sizeOf: textSize };
const draftOf = (s, stopped) => mapPlan(planOf(s), { ...look, tags: [...B.sync.view.values()].filter((o) => o.t === 'tag'), breathe, stopped });
function landing(box) { // the middle of the view when nothing lies there, else beside everything; an empty board gets it in its middle
  const w = box?.w || 0, h = box?.h || 0, all = everything(); if (!all) return { x: -w / 2, y: -h / 2 }; const [x, y] = middle(), at = { x: x - w / 2, y: y - h / 2 }; return inBox({ x: at.x - 20, y: at.y - 20, w: w + 40, h: h + 40 }).length ? { x: all.x + all.w + BESIDE, y: all.y } : at;
}
async function used() { // how many bytes of pictures this board has: only the head of each answer is read
  const l = [...new Set([...B.sync.view.values()].filter((o) => o.t === 'img').map((o) => o.src))]; let n = 0; const one = async () => { for (let s = l.pop(); s; s = l.pop()) { const a = new AbortController(), r = await fetch(`${B.sync.api}/pic/${s}`, { headers: { 'x-session': B.sync.session }, signal: a.signal }); if (r.ok) n += +r.headers.get('content-length') || 0; a.abort(); } }; await Promise.all([one(), one(), one(), one()]); return n;
}
async function bigOnes(draft, files) { // -> pictures to leave out, or null for Cancel
  const most = LIMITS.assetsPerBoard * (isHost() ? 1 : LIMITS.guestShare), list = draft.pictures.map((k) => [k, files[k]]), have = new Set([...B.sync.view.values()].filter((o) => o.t === 'img').map((o) => o.src)).size; if (joined || !list.length || list.reduce((n, f) => n + f[1].size, 0) + have * LIMITS.imageBytes <= most) return new Set(); // over there the host says it
  const r = pictureRoom(list, await used(), most); if (!r) return new Set(); return await S.confirm({ title: 'Not enough room', text: `The pictures need about ${r.need}, this board has ${r.left} left.`, ok: 'Bring in without the big ones' }) ? r.out : null;
}

// ---- while it works: nothing else can be done here, so that it stays one step for undo
function progress() {
  let stop = false, beat = performance.now(); const text = p('ask', 'Getting ready'), bar = el('div', 'mbar'), fill = el('i'), slow = p('tip mnote'), row = el('div', 'btns'), box = el('div', 'miro'); text.setAttribute('role', 'status'); bar.append(fill);
  const end = () => { if (stop) return; stop = true; text.textContent = 'Taking it back'; cancel.disabled = true; slow.textContent = ''; }, cancel = S.btn('Cancel', '', end), on = S.btn('Keep waiting', '', () => { beat = performance.now(); quiet(); }), quiet = () => { on.hidden = true; slow.textContent = ''; }; quiet(); row.append(on, cancel); box.append(text, bar, slow, row);
  const d = S.dialog({ title: 'Bringing in the board', body: box, quick: true, mayClose: () => { end(); return false; } }), t = setInterval(() => { if (!stop && on.hidden && performance.now() - beat > SLOW) { on.hidden = false; slow.textContent = 'This file takes too long.'; } }, 1000); cancel.focus({ preventScroll: true });
  return { stopped: () => stop, tell(s, part) { beat = performance.now(); if (!on.hidden) quiet(); if (stop) return; text.textContent = s; fill.style.transform = `scaleX(${part})`; }, end() { clearInterval(t); d.close(); } };
}
const words1 = (q, n) => (q.step === 'pictures' ? [`Sending picture ${Math.min(q.n + 1, q.of)} of ${q.of}`, q.n / q.of] : [`Bringing in ${Math.round((n * q.n) / q.of).toLocaleString('en-US')} of ${n.toLocaleString('en-US')}`, q.n / q.of]);
const nothing = (text) => S.toast(text ? text : 'Nothing was brought in.', { kind: text ? 'error' : 'warn', ms: text ? 9000 : undefined });

async function bring(s) {
  if (B.sync.side.priv) { nothing(PRIVATE); return false; } const w = progress(); let r = null, done = null, n = 0; const g = gesture();
  try {
    const draft = await draftOf(s, w.stopped), plan = planOf(s), skip = await bigOnes(draft, plan.pictures); if (!skip) { nothing(); return false; }
    r = await settle(draft, { ...landing(draft.box), z: topZ(), low: lowZ() }, { breathe, stopped: w.stopped }); r.draft = draft; n = things(r.objs); if (!n) { nothing('There is nothing in it to bring in.'); return false; }
    letGo(); done = await place({ sync: B.sync, objs: r.objs, pics: r.pics, files: plan.pictures, order: draft.pictures, skip, gesture: g, edit, bring: bringPicture, tell: (q) => w.tell(...words1(q, n)), stopped: w.stopped, breathe }); if (!done.done) { nothing(done.why); return false; }
  } catch (e) { if (e.name !== 'Stopped') throw e; nothing(); return false; } finally { w.end(); }
  const box = union(done.ids.map(get).filter((o) => o && o.t !== 'cell' && o.t !== 'tag').map(boxOf)); summary(r, done, n, g, s, box); return true;
}

// ---- what came, what changed, what to look at
// The board is seen around this window, so it stands below the bar, and below the buttons a phone has at the top of the board
function below(veil) {
  const c = document.querySelector('#corner').getBoundingClientRect(), from = c.height && c.top < innerHeight / 2 ? c.bottom : stage.getBoundingClientRect().top;
  veil.style.paddingTop = Math.max(parseFloat(getComputedStyle(veil).paddingTop), from + 8) + 'px';
}
function summary(r, done, n, g, s, where) { // where: the box of what came in
  const box = el('div', 'miro'), row = el('div', 'btns'), own = [g], sums = { ...r.sums, missing: (r.sums.missing || 0) + done.missing, tooBig: (r.sums.tooBig || 0) + done.left }, changed = changedWords(sums), line = (head, text) => { const e = p('msum', strong(head + ' '), text); box.append(e); return e; };
  if (changed.length) line('Changed:', changed.join(' · ')); if (done.halt) line('Pictures:', why(new Error(done.halt)) + '.');
  const ends = r.loose.filter(get); if (ends.length) line('Please check:', many(ends.length, 'line has', 'lines have') + ' a loose end').append(S.btn('Show them', 'small', () => { d.close('shown'); select(ends); showBox(union(ends.map((id) => boxOf(get(id)))), 80, 1); }));
  const backs = r.draft.items.filter((i) => i.back).map((i) => i.o.id).filter((id) => get(id)?.t === 'img'), lock = S.btn(backs.length > 1 ? 'Lock the pictures' : 'Lock the picture', '', () => { const l = gesture(); if (!edit(backs.map((id) => ['=', id, { lk: 1 }]), { gesture: l })) return; own.push(l); lock.disabled = true; lock.textContent = 'Locked'; d.el.focus(); });
  const back = S.btn('Undo', '', () => { while (own.includes(B.sync.undos.at(-1)?.gesture)) B.sync.undo(); d.close('undone'); }); if (backs.length) row.append(lock); row.append(back); box.append(row);
  const stays = stayed(s.rows.length, backs.length, lackWords(r.draft.missing)); if (stays) box.insertBefore(p('msum', stays), row);
  const d = S.dialog({ title: `Your Miro board is here: ${many(n, 'thing')}`, body: box, quick: true }); d.veil.classList.add('mseen'); below(d.veil); showBox(where, 40, 1, d.el.getBoundingClientRect().bottom - stage.getBoundingClientRect().top + 12); // below the window, and the whole view once it is closed
  d.done.then((v) => { if (!v) showBox(where, 60, 1); });
}

// ---- the window
/* o: {files, text: put in at once, fresh: this board was made for it}. Answers when it is closed */
export async function open(o = {}) {
  if (!canEdit() || document.querySelector('.veil:not(.leaving)')) return; if (B.sync.side.priv) { S.toast(PRIVATE, { kind: 'warn' }); return; } await styles();
  if (o.fresh) { const s = await waiting(); if (s) { await bring(s); return; } }
  const s = { rows: [], notes: {}, wide: 0, as: 'notes', backs: [], from: '' }, box = el('div', 'miro'), list = el('ol'), drop = el('div', 'mdrop'), files = el('ul', 'mfiles'), ready = p('mready'), note = p('tip mnote'), choices = el('div', 'mpick'), foot = el('div', 'btns'), becomes = el('span'); const fingers = matchMedia('(pointer:coarse)').matches || innerWidth <= 640; let run = 0, busy = false, count = 0, stop = '', target = 'here', touched = false, open1 = true, beat = 0, queue = Promise.resolve();
  note.setAttribute('role', 'status'); const li = (...n) => { const e = el('li'); e.append(...n); list.append(e); }, rule = () => { becomes.textContent = s.as === 'table' ? 'Every line becomes a row of a table.' : 'Every line becomes a note.'; }; rule();
  li('In Miro, choose ', strong('Export'), ', then ', strong('Save as CSV'), fingers ? '. Then choose that file here. ' : ', and drop that file here. ', becomes); li(`To see where things were, also export the board as a PDF or a picture and ${fingers ? 'choose' : 'drop'} it here.`);
  const pick = el('input'); pick.type = 'file'; pick.multiple = true; pick.accept = '.csv,.txt,.pdf,.rtb,image/*'; pick.hidden = true; pick.onchange = () => { const l = [...pick.files]; pick.value = ''; take(l); }; const choose = S.btn('Choose the file', '', () => pick.click()); choose.setAttribute('autofocus', ''); drop.append(choose, p('tip', fingers ? 'It has to be on this device.' : 'Or drop it here. Copied words go in with Ctrl+V.'), pick);
  const go = S.btn('Bring in', 'primary', start), say1 = (t, bad) => { note.textContent = t; note.classList.toggle('bad', !!bad); };
  foot.append(go); box.append(list, drop, files, ready, choices, note, p('tip', 'A PDF or picture comes in as a picture: nothing in it can be edited. Only bring in boards you are allowed to export.'), foot); go.disabled = true; ready.hidden = true;
  const d = S.dialog({ title: 'Bring in a Miro board', body: box, quick: true });

  const mark = () => { files.replaceChildren(...[...(s.rows.length ? [[s.from, many(s.rows.length, 'line'), () => { s.rows = []; s.notes = {}; s.wide = 0; s.as = 'notes'; }]] : []), ...(s.backs.length ? [[s.backs[0].from, s.backs.length > 1 ? many(s.backs.length, 'page') : 'picture of the board', () => { s.backs = []; s.more = ''; }]] : [])].map(([name, what, off]) => { const e = el('li'), x = S.btn('Take out', 'small', () => { off(); say1(''); count1(); }); x.setAttribute('aria-label', `Take out ${name}`); e.append(icon(what.includes('line') ? 'list' : 'picture'), el('span', 'mname', name), el('span', 'tip', what), x); return e; })); };
  async function count1() { // what would come, and whether there is room
    const k = ++run; mark(); rule(); go.disabled = true; choices.replaceChildren(); ready.hidden = true; stop = ''; if (!s.rows.length && !s.backs.length) return; let r; try { r = await settle(await draftOf(s, () => k !== run), { x: 0, y: 0 }, { breathe, stopped: () => k !== run }); } catch (e) { if (e.name === 'Stopped') return; throw e; } if (k !== run) return;
    count = things(r.objs); ready.replaceChildren(strong(`Ready to bring in: ${many(count, 'thing')}`), ` · ${kindsOf(r.objs)}`); ready.hidden = false; const may = isHost() && !joined && !o.fresh, full = noRoom(B.sync, r.objs), there = may ? noRoom({ me: B.sync.me, limits: B.sync.limits, view: new Map() }, r.objs) : ''; if (!touched) target = may && (count > MANY || full) && !there ? 'new' : 'here'; if (!may) target = 'here';
    if (s.wide > 1) choices.append(S.row('Each line becomes', S.seg([['notes', 'A note'], ['table', 'A table row']], s.as, (v) => { s.as = v; count1(); }, 'Each line becomes'))); if (may) choices.append(S.row('Bring it in', S.seg([['new', `On a new board “${NAME}”`], ['here', 'On this board']], target, (v) => { target = v; touched = true; told(); }, 'Bring it in')));
    const told = () => { stop = target === 'new' ? there : full; const n = here().size; if (stop) say1(stop, true); else say1(target === 'here' && count >= SEEN && n ? `${many(n, 'other person is', 'other people are')} on this board and will see it appear.` : s.more || ''); go.disabled = !!stop || !count || busy; }; told();
  }
  function start() { if (go.disabled) return; if (target === 'new') { busy = true; go.disabled = true; say1('Making the board'); elsewhere(s).catch((e) => { console.error(e); busy = false; go.disabled = false; say1('The new board could not be made. Try it on this board.', true); }); return; } d.close('go'); }
  const stopped = () => !open1, tell = (t) => { beat = performance.now(); if (open1) say1(t); };
  async function one(f) { // one file -> '' or why not
    const name = called(f), image = /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i.test(name); if (/\.rtb$/i.test(name)) return RTB; if (f.size > FILE) return `${name} is too big. A file can have up to ${FILE / 1e6} MB.`;
    if (image || f.type === 'application/pdf' || /\.pdf$/i.test(name)) { try { tell(image ? 'Opening the picture' : 'Opening the PDF'); const l = await (image ? photo(f) : sheets(f, tell, stopped)); if (!l.length) return ''; l[0].from = name; s.backs = l; s.more = l.all > PAGES ? `Only the first ${PAGES} of ${l.all} pages come along.` : ''; return ''; } catch (e) { console.warn(e.cause || e); return e.message; } }
    if (f.size > MOST.bytes) return `${name} is too big. ${/\.csv$/i.test(name) ? 'A CSV file' : 'A text file'} can have up to ${MOST.bytes / 1e6} MB.`; const text = decode(await f.arrayBuffer()); if (looksBinary(text)) return `${name} can’t be read here. Choose a CSV, a PDF or a picture.`; const v = /\.txt$/i.test(name) ? words(text) : csv(text); if (!v.rows.length) return `${name} has no words in it.`; Object.assign(s, v, { from: name, as: v.wide > 1 ? s.as : 'notes' }); return '';
  }
  function take(l) { queue = queue.then(async () => { if (!open1 || !l.length) return; busy = true; go.disabled = true; const bad = []; beat = performance.now(); const t = setInterval(() => { if (performance.now() - beat > SLOW) say1('This file takes too long. Close this window, or wait for it.', true); }, 1000); try { for (const f of l) { const w = await one(f); if (w) bad.push(w); } } finally { clearInterval(t); busy = false; } if (!open1) return; say1(''); await count1(); if (bad.length) say1(bad.join(' '), true); }).catch((e) => { console.error(e); busy = false; say1('That could not be read.', true); }); return queue; }
  function wordsIn(text, hidden) { const v = text.includes('\t') ? csv(text) : words(text); if (!v.rows.length) { say1('There are no words in what you copied.', true); return; } Object.assign(s, v, { from: 'Copied words', as: v.wide > 1 ? s.as : 'notes' }); count1().then(() => { if (hidden && !note.textContent) say1(ONLY_WORDS); }); }

  const paste = (e) => { if (!d.el.contains(e.target) && e.target !== document.body) return; const c = e.clipboardData, text = c?.getData('text/plain') || '', l = [...(c?.files || [])]; if (!text && !l.length) return; e.preventDefault(); if (text) wordsIn(text, fromMiro(c.getData('text/html'))); else take(l); }; document.addEventListener('paste', paste);
  let over = 0; const shade = (n) => { over = n; drop.classList.toggle('over', n > 0); }; for (const [n, f] of [['dragenter', () => shade(over + 1)], ['dragleave', () => shade(Math.max(0, over - 1))], ['dragover', (e) => { e.dataTransfer.dropEffect = 'copy'; }], ['drop', (e) => { shade(0); const l = [...e.dataTransfer.files], text = e.dataTransfer.getData('text/plain'); if (l.length) take(l); else if (text) wordsIn(text); }]]) d.veil.addEventListener(n, (e) => { e.preventDefault(); f(e); });
  if (o.files?.length) take([...o.files]); if (o.text) wordsIn(o.text, o.hidden);
  const v = await d.done; open1 = false; run++; document.removeEventListener('paste', paste); if (v === 'go') await bring(s);
}
