/* A PDF onto the board: its pages are painted here, on this person's page, and go up as ordinary pictures. Loaded only when somebody brings one.
   pdf.js (page/pdf/, Apache-2.0) reads the file in a worker of its own. The part of it that would run scripts is not even there. */
import { LIMITS, cleanText } from '../shared/schema.js';
import { B, S, add, boxOf, el, gesture, round } from './core.js';
import { bringPicture, wait } from './clip.js';
import { why } from './thing-send.js';
import { showBox } from './view.js';
import { union } from './geo.js';
import { plural, strip } from './ui.js';

const MOST = 50, SHARP = 2600, WIDE = 600; // pages at once; the long side of a page in pixels; how wide an A4 page stands on the board
const HERE = new URL('../pdf/', import.meta.url).href; let lib = null;
const load = () => lib ||= import('../pdf/pdf.js').then((m) => { m.GlobalWorkerOptions.workerSrc = HERE + 'pdf.worker.js'; return m; }).catch((e) => { lib = null; throw e; });
const bad = (e) => ({ PasswordException: 'It has a password. Save it without one, then try again', InvalidPDFException: 'It is damaged or not a PDF', big: 'It is too big', none: 'It has no pages' }[e?.name === 'Error' ? e.message : e?.name] || 'It could not be read');

async function paintPage(doc, n, long, k = 0) { // -> canvas; k: at most this many pixels for one point
  const page = await doc.getPage(n); try { const one = page.getViewport({ scale: 1 }), f = Math.min(long / Math.max(one.width, one.height), k || Infinity), v = page.getViewport({ scale: f }), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(v.width)); c.height = Math.max(1, Math.round(v.height)); if (!(one.width > 0 && one.height > 0)) throw new Error('none'); await page.render({ canvas: c, viewport: v, background: '#ffffff' }).promise; return { c, w: one.width, h: one.height }; } finally { page.cleanup(); }
}
export function pagesOf(text, n) { // "1-3, 7" -> [1, 2, 3, 7], or null when it is not a list of pages
  const out = new Set(); for (const s of text.replace(/\s*[-–]\s*/g, '-').split(/[,;\s]+/).filter(Boolean)) { const m = /^(\d{1,5})(?:-(\d{1,5})?)?$/.exec(s); if (!m) return null; const a = +m[1], b = s.includes('-') ? (m[2] ? +m[2] : n) : a; if (!a || a > n || b < a) return null; for (let i = a; i <= Math.min(b, n); i++) out.add(i); } return [...out].sort((a, b) => a - b);
}
const written = (l) => { const out = []; for (let i = 0; i < l.length; i++) { const a = l[i]; while (l[i + 1] === l[i] + 1) i++; out.push(a === l[i] ? a : `${a}-${l[i]}`); } return out.join(', '); };

function choose(doc, name) { // -> the pages that were chosen, or null
  const n = doc.numPages; let on = new Set(Array.from({ length: Math.min(MOST, n) }, (_, i) => i + 1)), last = 1, open = true, run = Promise.resolve(), done = null;
  const t = el('input'), row = el('div', 'pdfrow'), grid = el('div', 'pdfgrid'), note = el('p', 'tip'), go = S.btn('Put on the board', 'primary', () => { done = [...on].sort((a, b) => a - b); d.close(); }); t.type = 'text'; t.autocomplete = 'off'; t.spellcheck = false; t.setAttribute('aria-label', 'Pages'); note.setAttribute('role', 'status');
  const show = (typed) => { const l = [...on].sort((a, b) => a - b); if (!typed) t.value = written(l); for (const b of grid.children) { const y = on.has(+b.dataset.n); b.classList.toggle('on', y); b.setAttribute('aria-pressed', String(y)); } note.classList.toggle('bad', l.length > MOST); note.textContent = l.length > MOST ? `${MOST} pages at most, ${l.length} are chosen` : `${l.length} of ${plural(n, 'page')} chosen`; go.disabled = !l.length || l.length > MOST; };
  const seen = new IntersectionObserver((l) => { for (const e of l) if (e.isIntersecting) { seen.unobserve(e.target); const b = e.target; run = run.then(async () => { if (!open) return; try { const { c } = await paintPage(doc, +b.dataset.n, 300); b.querySelector('.pdfpic').replaceChildren(c); } catch { b.querySelector('.pdfpic').textContent = 'Not readable'; } }); } }, { rootMargin: '150px' });
  for (let i = 1; i <= Math.min(n, 2000); i++) { const b = el('button', 'pdfpage'), pic = el('span', 'pdfpic'); b.type = 'button'; b.dataset.n = i; b.setAttribute('aria-label', 'Page ' + i); b.append(pic, el('span', '', String(i))); b.onclick = (e) => { const y = !on.has(i); for (let k = e.shiftKey ? Math.min(last, i) : i; k <= (e.shiftKey ? Math.max(last, i) : i); k++) if (y) on.add(k); else on.delete(k); last = i; show(); }; grid.append(b); }
  t.oninput = () => { const l = pagesOf(t.value.trim(), n); t.classList.toggle('wrong', !l); if (l) { on = new Set(l); show(true); } else { note.textContent = 'Write pages like 1-3, 7'; note.classList.add('bad'); go.disabled = true; } }; t.onkeydown = (e) => { if (e.key === 'Enter' && !go.disabled) { e.preventDefault(); go.click(); } };
  row.append(el('span', 'fl', 'Pages'), t, S.btn('All', 'small', () => { on = new Set(Array.from({ length: n }, (_, i) => i + 1)); show(); }), S.btn('None', 'small', () => { on.clear(); show(); })); const foot = el('div', 'btns'); foot.append(note, S.btn('Cancel', '', () => d.close()), go);
  const d = S.dialog({ title: name, body: [row, grid, foot], wide: true, quick: true }); d.el.classList.add('pdfbox'); show(); for (const b of grid.children) seen.observe(b); go.focus({ preventScroll: true }); return d.done.then(async () => { open = false; seen.disconnect(); await run; return done; });
}

export async function putPdf(file, at) {
  const name = (file.name || 'PDF').slice(0, 60), fail = (e) => S.toast(`${name}: ${bad(e)}`, { kind: 'error' }); let task = null; if (file.size > 200e6) return fail(new Error('big'));
  try {
    strip('pdf', 'Opening the PDF'); const m = await load(); task = m.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useWasm: false, wasmUrl: HERE, enableXfa: false, disableWorkerRendering: true, maxImageSize: 60e6, verbosity: 0 }); const doc = await task.promise; strip('pdf', ''); if (!doc.numPages) throw new Error('none');
    const pages = doc.numPages === 1 ? [1] : await choose(doc, name); if (pages?.length) await place(doc, pages, name, at, cleanText(file.name.replace(/\.pdf$/i, ''), LIMITS.title - 12, false) || 'PDF');
  } catch (e) { fail(e); } finally { strip('pdf', ''); task?.destroy().catch(console.error); }
}
async function place(doc, pages, name, at, title) { // side by side in reading order, all undone at once
  const g = gesture(), gap = 40, cols = pages.length < 4 ? pages.length : Math.min(10, Math.ceil(Math.sqrt(pages.length * 1.6))), made = [], lost = []; let stop = false, X = 0, Y = 0, tall = 0, sum = 0, x0 = 0, y0 = 0; const sizes = new Map(); // the first page says how big a page stands on the board
  for (const [i, n] of pages.entries()) {
    if (stop) break; strip('pdf', pages.length > 1 ? `Page ${i + 1} of ${pages.length}` : 'Page on its way', [['Stop', () => { stop = true; }]]);
    let spot = null; try {
      const { c, w: pw, h: ph } = await paintPage(doc, n, SHARP, 8), s = sum || (sum = WIDE / Math.max(pw, 1)), w = round(Math.min(5000, pw * s)), h = round((w * c.height) / c.width); if (!i) { const r = Math.ceil(pages.length / cols); x0 = at[0] - (cols * w + (cols - 1) * gap) / 2; y0 = at[1] - (r * h + (r - 1) * gap) / 2; } if (i && i % cols === 0) { X = 0; Y += tall + gap; tall = 0; }
      spot = wait(x0 + X, y0 + Y, w, h); if (!i) showBox({ x: x0, y: y0, w: cols * w + (cols - 1) * gap, h: Math.min(2, Math.ceil(pages.length / cols)) * (h + gap) - gap }, 60, 1);
      const b = await new Promise((f) => c.toBlob(f, 'image/webp', 0.9)); c.width = 0; if (!b) throw new Error('empty'); const p = await bringPicture(b, spot.tell); if (stop) break;
      made.push(...add([{ t: 'img', src: p.src, x: round(x0 + X), y: round(y0 + Y), w, h, tx: `${title}, page ${n}` }], { gesture: g })); X += w + gap; tall = Math.max(tall, h);
    } catch (e) { lost.push([n, e]); if (['full', 'disk', 'view', 'session', 'line'].includes(e.message)) break; } finally { spot?.end(); }
  }
  const here = made.filter((o) => B.sync.view.has(o.id)); if (here.length) showBox(union(here.map(boxOf)), 60, 1); const left = pages.length - made.length; if (left) S.toast(stop ? `Stopped after ${plural(made.length, 'page')}` : `${plural(left, 'page')} did not get onto the board. Page ${lost[0][0]}: ${why(lost[0][1])}`, { kind: stop ? 'warn' : 'error' }); else S.toast(`${name}: ${plural(made.length, 'page')} on the board`, { kind: 'ok' });
}
