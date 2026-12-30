/* What leaves the board as a picture or a PDF. A picture has pixels (small, medium, large) or is a drawing (SVG); a PDF has real words and links.
   render() paints on a canvas, vector() writes the same things down with thing-vector.js. */
import { B, S, boxOf, covered, download, el, frameOrder, get, keep, layers, on, say } from './core.js';
import { edgeOf, union } from './geo.js';
import { withInside } from './acts.js';
import { drawObject, frameTitle, look } from './draw.js';
import { blobOf, crossing, env } from './view.js';
import { grounds } from './thing-line.js';
import { finish } from './text.js';
import { plural } from './ui.js';
import { pageSize, pdfOf, pieces, wordKey } from './thing-pdf.js';
import { Recorder, measure, rgb, svgOf } from './thing-vector.js';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }, blobFrom = (c, kind = 'image/png', q) => new Promise((f, bad) => c.toBlob((b) => (b ? f(b) : bad(new Error('too big'))), kind, q)), rest = () => new Promise((f) => setTimeout(f, 0));
const frameOf = (ids) => { const o = ids?.length === 1 && get(ids[0]); return o?.t === 'frame' ? o : null; };
function scene(ids) { // what is on it and which part of the board that is; null: nothing
  const some = ids && new Set(withInside(ids)), list = (some ? layers().filter((x) => some.has(x)) : layers()).map(get).filter((q) => q && !covered(q)), only = frameOf(ids), pad = only ? 0 : 40; if (!list.length) return null;
  const b = only ? boxOf(only) : union(list.map((q) => { const v = boxOf(q), m = Math.max(0, (q.t === 'line' ? q.sw * 1.5 + 10 : (q.t === 'img' ? q.bw || 0 : q.sw || 0) / 2) + edgeOf(q) - 30); if (m) return { x: v.x - m, y: v.y - m, w: v.w + 2 * m, h: v.h + 2 * m }; /* a thick stroke reaches beyond its box */ return q.t === 'frame' ? { x: v.x, y: v.y - 26, w: v.w, h: v.h + 26 } : v; })); return { list, only, x: b.x - pad, y: b.y - pad, w: Math.max(1, b.w + 2 * pad), h: Math.max(1, b.h + 2 * pad) };
}
function draw(c, v, s, picture) {
  const crossed = crossing(() => v.list.filter((x) => x.t === 'line')), e = { ...env, picture, scale: s, live: false, editing: '', cap: -1, rough: false, back: null, crossed, ground: grounds(() => v.list) };
  for (const q of v.list) { if (c.vector) { const b = boxOf(q); c.begin(q.url, [b.x, b.y, b.w, b.h]); } drawObject(c, q, e); if (c.vector) c.end(); } if (!v.only) for (const q of v.list) if (q.t === 'frame') frameTitle(c, q, Math.min(s, 1));
}
const scaleFor = (v, s) => Math.min(s, 8192 / v.w, 8192 / v.h, Math.sqrt(50e6 / (v.w * v.h)));

export async function render(ids, o = {}) { // -> canvas, or null; o.missing: a Set for the pictures that could not be loaded
  const v = scene(ids); if (!v) return null; const s = scaleFor(v, o.scale || 2), c = canvas(v.w * s, v.h * s), pics = new Map();
  for (const src of new Set(v.list.filter((q) => q.t === 'img').map((q) => q.src))) try { const m = await createImageBitmap(await blobOf(src)), big = Math.max(...v.list.filter((q) => q.src === src).map((q) => q.w)) * s; if (m.width > big * 1.5) { pics.set(src, await createImageBitmap(m, { resizeWidth: Math.max(1, Math.round(big)), resizeHeight: Math.max(1, Math.round((m.height * big) / m.width)), resizeQuality: 'high' })); m.close(); } else pics.set(src, m); } catch (e) { console.error(e); o.missing?.add(src); }
  const k = c.getContext('2d'); if (!o.clear) { k.fillStyle = look.back; k.fillRect(0, 0, c.width, c.height); } k.setTransform(s, 0, 0, s, -v.x * s, -v.y * s); draw(k, v, s, (src) => pics.get(src) || null); for (const m of pics.values()) m.close(); return c;
}

// ---- without pixels
const flat = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
async function sizes(lists, missing) { // the pictures of these drawings: src -> {id, width, height}
  const l = new Map(); for (const src of new Set(lists.flatMap((v) => v.list).filter((q) => q.t === 'img').map((q) => q.src))) try { const m = await createImageBitmap(await blobOf(src)); l.set(src, { id: src, width: m.width, height: m.height }); m.close(); } catch (e) { console.error(e); missing?.add(src); } return l;
}
function vector(v, m, pics) { const c = new Recorder(m); draw(c, v, 4, (src) => pics.get(src) || null); return c.ops; }
async function painted(lists, pics, form, missing) { // every picture once, painted anew: no larger than it is needed. form(canvas, has holes) -> what is kept
  const out = new Map(), need = new Map(); for (const v of lists) for (const q of v.list) if (q.t === 'img' && pics.has(q.src)) { const cut = q.cp?.length ? q.cp[2] : 1; need.set(q.src, Math.max(need.get(q.src) || 0, (q.w * 2) / Math.max(0.05, cut))); }
  let all = 0; const want = [...need].map(([src, w]) => { const p = pics.get(src), k = Math.min(1, w / p.width, 4000 / Math.max(p.width, p.height)); all += p.width * p.height * k * k; return [src, p, k]; }), less = Math.min(1, Math.sqrt(80e6 / (all || 1)));
  for (const [src, p, k] of want) try { const c = canvas(p.width * k * less, p.height * k * less), g = c.getContext('2d', { willReadFrequently: true }), b = await createImageBitmap(await blobOf(src)); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height); b.close(); out.set(src, await form(c, holes(g, c))); c.width = 0; await rest(); } catch (e) { console.error(e); missing?.add(src); } return out;
}
const holes = (g, c) => { for (let y = 0; y < c.height; y += 256) { const d = g.getImageData(0, y, c.width, Math.min(256, c.height - y)).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true; } return false; };
async function split(c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = d.length / 4, a = new Uint8Array(n), b = new Uint8Array(n * 3); for (let i = 0, j = 0; i < n; i++) { b[j++] = d[i * 4]; b[j++] = d[i * 4 + 1]; b[j++] = d[i * 4 + 2]; a[i] = d[i * 4 + 3]; } return { w: c.width, h: c.height, rgb: await flat(b), alpha: await flat(a) }; }
const url = (blob) => new Promise((f, bad) => { const r = new FileReader(); r.onload = () => f(r.result); r.onerror = bad; r.readAsDataURL(blob); });

export async function svg(ids, o = {}) { // -> text, or null
  const v = scene(ids); if (!v) return null; const pics = await sizes([v], o.missing), ops = vector(v, [1, 0, 0, 1, -v.x, -v.y], pics); return svgOf(ops, v.w, v.h, { back: o.clear ? '' : look.back, title: v.only?.tx || B.sync.name || '', pics: await painted([v], pics, async (c, open) => ({ url: await url(await blobFrom(c, open ? 'image/png' : 'image/jpeg', 0.92)) }), o.missing) });
}
async function letters(pages, pics) { // letters a PDF has no plain font for (other alphabets, emoji): painted small, their text stays
  let n = 0; for (const p of pages) for (const o of p.ops) if (o.k === 'text') for (const [t, plain] of pieces(o.t)) {
    const key = wordKey(o, t); if (plain || !t.trim() || pics.has(key) || n > 4000) continue; const m = measure(o.font, t), q = o.size * 0.1, x = -Math.max(0, m.actualBoundingBoxLeft) - q, y = -m.actualBoundingBoxAscent - q, w = Math.max(m.width, m.actualBoundingBoxRight) - x + q, h = m.actualBoundingBoxDescent - y + q; if (!(w > 0 && h > 0)) continue;
    const s = Math.min(4, 320 / o.size, 4000 / w, 4000 / h), c = canvas(Math.ceil(w * s), Math.ceil(h * s)), g = c.getContext('2d', { willReadFrequently: true }); g.scale(s, s); g.font = o.font; g.fillStyle = `rgb(${o.fill.slice(0, 3)})`; g.fillText(t, -x, -y); pics.set(key, { ...(await split(c)), box: { x, y, w: c.width / s, h: c.height / s } }); c.width = 0; if (!(++n % 50)) await rest();
  }
}
export async function pdf(jobs, title, missing) { // jobs: lists of ids, undefined for the whole board -> {bytes, pages}
  const lists = jobs.map(scene).filter(Boolean); if (!lists.length) return null; const pics = await sizes(lists, missing), pages = [];
  for (const v of lists) { const [pw, ph] = pageSize(v.w, v.h), k = Math.min(pw / v.w, ph / v.h); pages.push({ pw, ph, back: rgb(look.back), ops: vector(v, [k, 0, 0, k, (pw - v.w * k) / 2 - v.x * k, (ph - v.h * k) / 2 - v.y * k], pics) }); await rest(); }
  const kept = await painted(lists, pics, async (c, open) => (open ? split(c) : { w: c.width, h: c.height, jpg: new Uint8Array(await (await blobFrom(c, 'image/jpeg', 0.92)).arrayBuffer()) }), missing); await letters(pages, kept); return { bytes: await pdfOf(pages, title, { pics: kept, measure, pack: flat }), pages: pages.length };
}

// ---- saving
const nameFor = (ids) => frameOf(ids)?.tx || B.sync.name || 'Board', NONE = 'There is nothing on the board yet';
export async function save(o) { // {ids, as: 'png' | 'svg' | 'pdf', scale, clear, whole: everything on one page}
  finish(); const ids = o.ids?.length ? o.ids : undefined, missing = new Set(), done = (text) => S.toast(missing.size ? `${text}, but ${plural(missing.size, 'picture')} could not be loaded` : text, { kind: missing.size ? 'warn' : 'ok' }); o = { ...o, missing };
  try {
    if (o.as === 'pdf') {
      const fr = frameOrder().filter((f) => (ids ? ids.includes(f.id) : !f.hd)), jobs = o.whole || !fr.length ? [ids] : fr.slice(0, 200).map((f) => [f.id]); if (jobs.length > 3) S.toast(`Making ${plural(jobs.length, 'page')}`); const p = await pdf(jobs, B.sync.name || '', missing); if (!p) { S.toast(NONE); return; }
      if (await download(nameFor(ids) + '.pdf', new Blob([p.bytes], { type: 'application/pdf' }))) done(`PDF with ${plural(p.pages, 'page')} saved`); return;
    }
    if (o.as === 'svg') { const t = await svg(ids, o); if (!t) { S.toast(NONE); return; } if (!await download(nameFor(ids) + '.svg', new Blob([t], { type: 'image/svg+xml' }))) return; }
    else { const c = await render(ids, o); if (!c) { S.toast(NONE); return; } const b = await blobFrom(c); c.width = 0; if (!await download(nameFor(ids) + '.png', b)) return; } done('Picture saved');
  } catch (e) { console.error(e); S.toast(o.as === 'pdf' ? 'The PDF could not be made' : 'The picture could not be made', { kind: 'error' }); }
}
export function choose(ids) { // the dialog
  const sel = (ids || []).filter(get), had = keep.get('export', {}), o = { as: ['png', 'svg', 'pdf'].includes(had.as) ? had.as : 'png', scale: [1, 2, 4].includes(had.scale) ? had.scale : 2, clear: !!had.clear, whole: !!had.whole, ids: sel }; if (!B.sync.view.size) { S.toast(NONE); return; }
  const body = el('div', 'export'), row = el('div', 'btns'), go = S.btn('Save', 'primary', async () => { keep.set('export', { as: o.as, scale: o.scale, clear: o.clear, whole: o.whole }); go.disabled = true; go.textContent = 'Working'; await save(o); d.close(); });
  const paint = () => {
    const v = scene(o.ids.length ? o.ids : undefined), fr = frameOrder().filter((f) => (o.ids.length ? o.ids.includes(f.id) : !f.hd)).length, l = [], n = (s) => { const k = v ? scaleFor(v, s) : 0; return v ? `${Math.max(1, Math.round(v.w * k)).toLocaleString('en-US')} x ${Math.max(1, Math.round(v.h * k)).toLocaleString('en-US')} pixels` : ''; };
    if (sel.length) l.push(S.row('What', S.seg([['sel', 'Selection'], ['all', 'Whole board']], o.ids.length ? 'sel' : 'all', (x) => { o.ids = x === 'sel' ? sel : []; paint(); }, 'What')));
    l.push(S.row('As', S.seg([['png', 'Picture'], ['svg', 'SVG'], ['pdf', 'PDF']], o.as, (x) => { o.as = x; paint(); }, 'As'), { png: 'PNG, opens everywhere.', svg: 'A drawing that stays sharp at any size.', pdf: 'With words you can search and links that work.' }[o.as]));
    if (o.as === 'png') l.push(S.row('Size', S.seg([[1, 'Small'], [2, 'Medium'], [4, 'Large']], o.scale, (x) => { o.scale = x; paint(); }, 'Size'), n(o.scale)));
    if (o.as !== 'pdf') l.push(S.row('Background', S.toggle(!o.clear, (x) => { o.clear = !x; }, 'Background'), 'Off: see-through.')); else if (fr) l.push(S.row('Pages', S.seg([['', plural(fr, 'frame')], ['1', 'One page']], o.whole ? '1' : '', (x) => { o.whole = !!x; }, 'Pages'), 'A page for each frame, or everything on one.')); body.replaceChildren(...l);
  }; paint(); row.append(go); const d = S.dialog({ title: 'Save as picture or PDF', body: [body, row], quick: true });
}
on('export', choose); on('png', (ids) => save({ ids, as: 'png', scale: 2 })); on('pdf', (ids) => save({ ids, as: 'pdf' }));
on('copypng', async (ids) => { finish(); const missing = new Set(); try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': render(ids, { missing }).then((c) => blobFrom(c)) })]); S.toast(missing.size ? `Copied as a picture, but ${plural(missing.size, 'picture')} could not be loaded` : 'Copied as a picture', { kind: missing.size ? 'warn' : 'ok' }); } catch { await save({ ids, as: 'png', scale: 2 }); S.toast('This browser does not let the page copy pictures here, so it was saved as a file'); } });
export const savePicture = (ids) => say('export', ids || []);
