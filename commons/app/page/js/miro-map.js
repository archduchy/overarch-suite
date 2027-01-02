/* A board from somewhere else becomes things of Commons. No page in here.
   A reader (miro-words.js and later ones) knows the other program and makes a plan; this file knows Commons and turns the plan into
   things; miro-place.js puts them on the board. Everything in a plan came out of a file nobody trusts.

   plan: {
     source    'csv' | 'words' | 'picture' | 'pdf' | 'rest'. Only for 'pdf' the scale is worked out, the others say their real sizes
     relative  true: a thing's place is measured from the corner of its parent
     pages     [{w, h, name}]: more than one page, and each becomes a frame
     pictures  {key: a file or blob}
     tags      [{key, text, color}]
     notes     {what: how many}: what the reader had to change, in the words of TELL
     missing   ['comments', ...]: what the source doesn't hold
     things    [{
       key, kind   note text shape line pen frame picture card table emoji embed chart backdrop tag comment
       box         {x, y, w, h}: as it stands before it is turned, y goes down
       turn        degrees, clockwise, around the middle
       words       a text, or parts of one: [{text, bold, italic, under, strike, link, color, size, item: 'dot' | 'number', deep, wrap}]
                   item: a line of a list begins here; wrap: the line only ended because the box did
       looks       {shape, fill, see, border, width, seeBorder, dash, font, size, color, align, valign, line, ends: [start, end], marker, radius}
       from, to    a line's ends: {at: key, u, v} or {x, y}, and free: true when it is meant to end there
       labels      [{text, p: 0 to 1, off: true when it doesn't lie on the line}]
       points      a drawing, or the bends of a line: [x, y, x, y, ...]
       card        {title, about, who, start, due, done}
       table       {cols: [width], rows: [height], head, cells: [{r, c, words, fill}]}
       picture, link, name, tags: [key], group, parent, page, order
       sure        0 to 1: below 0.6 a thing that has a picture of itself comes in as that picture
     }] } */
import { CAPS, LIMITS, NOTE_COLORS, SHAPES, cellId, cleanObject, cleanText, link, newId, weight } from '../shared/schema.js';
import { thin } from './geo.js';
import { dark, paper } from './thing-look.js';

export const MOST = { pictures: 300, read: 20_000, deep: 64, size: 200_000, tagsOnNote: 8, labels: 10, runs: 200, bends: 20 };
const NO_PICTURE = '0'.repeat(64), SURE = 0.6, WIDER = 1.04, PAGE_GAP = 100, TABLE = { cols: 50, rows: 200 };
export const wants = (o) => (o.t === 'img' && o.src === NO_PICTURE ? o : null);

// ---- looks
const finite = (v) => typeof v === 'number' && Number.isFinite(v), within = (v, a, b) => Math.min(b, Math.max(a, v)), list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === 'string' ? v : finite(v) ? String(v) : ''), pick = (map, k, other) => (typeof k === 'string' && Object.hasOwn(map, k) ? map[k] : other); // pick: never what every object has by itself, like "constructor"
const plain = (s) => str(s).slice(0, 80).toLowerCase().replace(/[\s_-]+/g, ' ').trim();
export function hex(v) { // '#abc', '#AABBCC' or [r, g, b] -> '#rrggbb'; '' when it is no colour
  if (Array.isArray(v)) return v.length >= 3 && v.slice(0, 3).every(finite) ? '#' + v.slice(0, 3).map((n) => Math.round(within(n, 0, 255)).toString(16).padStart(2, '0')).join('') : '';
  if (typeof v !== 'string') return ''; const s = v.trim().toLowerCase(); if (/^#[0-9a-f]{6}$/.test(s)) return s; return /^#[0-9a-f]{3}$/.test(s) ? '#' + [...s.slice(1)].map((c) => c + c).join('') : '';
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const apart = (a, b) => { const p = rgb(a), q = rgb(b), r = (p[0] + q[0]) / 2, [x, y, z] = p.map((n, i) => n - q[i]); return Math.sqrt((2 + r / 256) * x * x + 4 * y * y + (2 + (255 - r) / 256) * z * z); }; // how different two colours look, 0 to about 765
const CLOSE = 60;
export function noteColor(v) { // one of Commons' names when it looks nearly the same, else the exact colour
  if (typeof v === 'string' && NOTE_COLORS.includes(plain(v).replace(/ /g, ''))) return plain(v).replace(/ /g, '');
  const h = hex(v); if (!h) return ''; let best = '', far = CLOSE; for (const n of NOTE_COLORS) { const d = apart(h, paper(n)); if (d < far) { far = d; best = n; } } return best || h;
}
const inky = (h) => rgb(h).every((n) => n < 0x40); // almost black: on a dark board nobody would see it, so it becomes Commons' own ink, black or white
const inkOf = (v) => { const h = hex(v); return !h || inky(h) ? 'auto' : h; };
const SHAPE = { rectangle: 'rect', square: 'rect', 'round rectangle': 'round', 'rounded rectangle': 'round', rounded: 'round', circle: 'ellipse', oval: 'ellipse', rhombus: 'diamond', can: 'cylinder', 'wedge round rectangle callout': 'bubble', 'speech bubble': 'bubble', 'flow chart predefined process': 'process', 'predefined process': 'process', 'right arrow': 'arrow', 'left arrow': 'arrowleft', 'left right arrow': 'arrowboth', 'left brace': 'braceleft', 'right brace': 'braceright' };
export const shapeOf = (v) => { const s = plain(v ?? 'rect'), k = pick(SHAPE, s, s.replace(/ /g, '')); return SHAPES.includes(k) && !k.startsWith('bp') ? k : ''; };
const CAP = { none: 0, '': 0, arrow: 1, stealth: 1, 'rounded stealth': 1, 'filled triangle': 1, 'filled oval': 2, dot: 2, 'open arrow': 3, 'open triangle': 4, triangle: 4, 'filled diamond': 5, diamond: 6, 'open diamond': 6, oval: 7, 'open dot': 7, 'erd one': 8, 'erd many': 9, 'erd one or many': 10, 'erd zero or many': 11, 'erd only one': 12, 'erd zero or one': 13 };
export const capOf = (v) => (v === undefined || v === null ? 0 : finite(v) && Number.isInteger(v) && v >= 0 && v < CAPS.length ? v : pick(CAP, plain(v), 1));
export const dashOf = (v) => { if (Array.isArray(v)) { const [a, b = a] = v; return !finite(a) || !finite(b) || !(a + b > 0) ? 0 : b > a ? 2 : 1; } return pick({ dashed: 1, dotted: 2 }, v, 0); };
export function fontOf(v) {
  const s = plain(v ?? ''); if (/mono|courier|consol|menlo|code/.test(s)) return 'mono'; if (/hand|script|caveat|marker|comic|brush|kalam|nixie|\bpen\b/.test(s)) return 'hand'; if (/condensed|narrow|bebas|oswald/.test(s)) return 'narrow';
  if (/round|nunito|quicksand|varela|fredoka/.test(s)) return 'round'; return (/serif|slab|times|georgia|garamond|bodoni|playfair|merriweather|lora|tinos|spectral|didot/.test(s) && !/sans/.test(s)) ? 'serif' : '';
}
const LINE = { straight: 's', s: 's', elbow: 'e', elbowed: 'e', e: 'e', curved: 'c', curve: 'c', c: 'c' };
const day = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)(?:$|[T ])/.exec(typeof v === 'string' ? v : ''); if (!m) return ''; const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); return d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3] ? m.slice(1, 4).join('-') : ''; };
const turned = (v) => (finite(v) ? ((v % 360) + 360) % 360 : 0), leans = (a) => a > 0.5 && a < 359.5;
const through = (v) => (finite(v) ? Math.round(within(v, 0, 1) * 1000) / 1000 : 0);

// ---- what the person is told: [when it is one, when it is more], n stands for the number
const TELL = {
  turned: ['1 turned note is straight now', 'n turned notes are straight now'], turnedCards: ['1 turned card is straight now', 'n turned cards are straight now'],
  frames: ['1 big box became a frame', 'n big boxes became frames'], special: ['1 special shape came in as a picture', 'n special shapes came in as pictures'], plainShapes: ['1 special shape came in as a box', 'n special shapes came in as boxes'],
  cards: ['1 card became a shape', 'n cards became shapes'], tables: ['A table came in as loose parts', 'n tables came in as loose parts'], split: ['A long table came in as several tables', 'n long tables came in as several tables'], minds: ['A mind map came in as shapes and lines', 'n mind maps came in as shapes and lines'],
  embeds: ["1 embedded thing came in as a picture. It doesn't play", "n embedded things came in as pictures. They don't play"], embedLinks: ['1 embedded thing came in as a link', 'n embedded things came in as links'], tagLabels: ['1 tag came in as a small label', 'n tags came in as small labels'], tagsCut: ['1 tag was left out: a note holds 8', 'n tags were left out: a note holds 8'],
  sizes: ['1 text has one size now', 'n texts have one size now'], cut: ['1 text was too long and was cut', 'n texts were too long and were cut'], looksCut: ['1 text lost some of its bold words, colours or links', 'n texts lost some of their bold words, colours or links'], links: ['1 link was left out: it is no web or mail address', 'n links were left out: they are no web or mail addresses'], deep: ['1 frame lay too deep and moved up', 'n frames lay too deep and moved up'],
  missing: ['1 picture is missing', 'n pictures are missing'], tooMany: ['1 picture came in as a gray box: 300 is the most at once', 'n pictures came in as gray boxes: 300 is the most at once'], tooBig: ['1 big picture was left out', 'n big pictures were left out'], noPicture: ['1 chart or sticker was left out', 'n charts or stickers were left out'], broken: ['1 thing could not be read', 'n things could not be read'], rows: ['1 line of the file was left out', 'n lines of the file were left out'], cells: ['1 column was left out', 'n columns were left out'],
};
const LACKS = { comments: 'comments', names: 'frame names', groups: 'groups', locks: 'locks', places: 'places', colors: 'colours', drawings: 'drawings', pictures: 'pictures', lines: 'lines', minds: 'mind maps' };
const KINDS = [['note', 'note'], ['shape', 'shape'], ['text', 'text'], ['line', 'line'], ['pen', 'drawing'], ['img', 'picture'], ['frame', 'frame'], ['card', 'card'], ['tab', 'table'], ['emo', 'emoji']];
export const many = (n, one, more = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
export const kindsOf = (objs) => { const n = {}; for (const o of objs) n[o.t] = (n[o.t] || 0) + 1; return KINDS.filter(([t]) => n[t]).map(([t, w]) => many(n[t], w, w === 'emoji' ? w : undefined)).join(', '); };
export const things = (objs) => { let n = 0; for (const o of objs) if (o.t !== 'cell' && o.t !== 'tag') n++; return n; }; // what a person would count
export const changedWords = (sums) => Object.keys(TELL).filter((k) => sums[k] > 0).map((k) => (sums[k] === 1 ? TELL[k][0] : TELL[k][1].replace(/^n\b/, sums[k].toLocaleString('en-US'))));
export const lackWords = (missing) => list(missing).filter((k) => Object.hasOwn(LACKS, k)).map((k) => LACKS[k]).join(', ').replace(/, ([^,]*)$/, ' and $1');

// ---- words
const BITS = [['bold', 1], ['italic', 2], ['under', 4], ['strike', 8]];
// -> {tx, rt, b, i, u, xs, size, color}: what goes for the whole text stands beside it, the rest in runs
export function wordsOf(raw, sums, most = LIMITS.text) {
  const parts = (typeof raw === 'string' ? [{ text: raw }] : list(raw)).filter((p) => p && typeof p.text === 'string'), sizes = new Map(), numbers = []; let tx = '', runs = [], cut = false, lost = false, soft = false;
  for (const p of parts) {
    let s = p.text; if (s.length > most * 2) { s = s.slice(0, most * 2); cut = true; } s = cleanText(s, most * 2) ?? '';
    if (soft) { tx = tx.replace(/[ \n]+$/, ''); s = s.replace(/^[ \n]+/, ''); if (tx && s) tx += ' '; } soft = p.wrap === true;
    if (p.item === 'dot' || p.item === 'number') { const deep = within(Math.round(p.deep || 0), 0, 6); numbers.length = deep + 1; numbers[deep] = p.item === 'number' ? (numbers[deep] || 0) + 1 : 0; if (tx && !tx.endsWith('\n')) tx += '\n'; tx += '  '.repeat(deep) + (p.item === 'number' ? numbers[deep] + '. ' : '• '); } else if (/\S/.test(s)) numbers.length = 0;
    if (!s) continue; const a = tx.length; tx += s; let bits = 0; for (const [k, n] of BITS) if (p[k] === true) bits |= n;
    let url = ''; if (p.link) { url = typeof p.link === 'string' && p.link[0] !== '#' && link(p.link) || ''; if (!url) sums.links = (sums.links || 0) + 1; } const c = p.color ? inkOf(p.color) : '';
    if (finite(p.size) && p.size > 0) sizes.set(p.size, (sizes.get(p.size) || 0) + s.trim().length); const last = runs[runs.length - 1];
    if (last && last[1] === a && last[2] === bits && last[3] === url && last[4] === c) last[1] = tx.length; else runs.push([a, tx.length, bits, url, c]);
  }
  if (tx.length > most) { cut = true; tx = tx.slice(0, most); if (/[\ud800-\udbff]$/.test(tx)) tx = tx.slice(0, -1); } const end = tx.replace(/\s+$/, '').length; tx = tx.slice(0, end);
  runs = runs.map((r) => [r[0], Math.min(r[1], end), r[2], r[3], r[4]]).filter((r) => r[1] > r[0]);
  const size = [...sizes].sort((p, q) => q[1] - p[1] || q[0] - p[0])[0]?.[0] || 0, out = { tx, size, color: '', rt: [] }; if ([...sizes.values()].filter(Boolean).length > 1) sums.sizes = (sums.sizes || 0) + 1;
  const said = runs.filter((r) => /\S/.test(tx.slice(r[0], r[1]))), all = said.length ? said.reduce((n, r) => n & r[2], 15) : 0, c = said.length && said.every((r) => r[4] === said[0][4]) ? said[0][4] : '';
  if (all & 1) out.b = 1; if (all & 2) out.i = 1; if (all & 4) out.u = 1; if (all & 8) out.xs = 1; out.color = c;
  let rt = runs.map((r) => [r[0], r[1], r[2] & ~all, r[3], r[4] === c || r[4] === 'auto' ? '' : r[4]]).filter((r) => r[2] || r[3] || r[4]); if (rt.length > MOST.runs) { rt = rt.slice(0, MOST.runs); lost = true; } out.rt = rt;
  if (cut) sums.cut = (sums.cut || 0) + 1; if (lost) sums.looksCut = (sums.looksCut || 0) + 1; return out;
}

// ---- drawings
export function strokeOf(points, most = LIMITS.points) { // numbers only, and no more points than a stroke may have; its shape stays
  const raw = list(points), n = raw.length >> 1, skip = Math.max(1, Math.ceil(n / MOST.read)); let p = [];
  for (let i = 0; i < n; i += skip) { const x = raw[i * 2], y = raw[i * 2 + 1]; if (finite(x) && finite(y)) p.push(x, y); }
  if (p.length > most * 2) { let a = Infinity, b = -Infinity; for (const v of p) { if (v < a) a = v; if (v > b) b = v; } const out = []; for (let i = 0; i < p.length; i += 1000) { const q = thin(p.slice(i, i + 1002), (b - a) / 20_000); if (i + 1002 < p.length) q.length -= 2; for (const v of q) out.push(v); } p = out; } // what nobody would see, in short parts
  if (p.length > most * 2) { // still too many: from each of so many equal parts the point that stands out most
    const m = p.length / 2, step = (m - 2) / (most - 2), out = [p[0], p[1]]; for (let i = 0; i < most - 2; i++) { const from = 1 + Math.floor(i * step), to = 1 + Math.floor((i + 1) * step), end = Math.min(m, 1 + Math.floor((i + 2) * step)); let X = 0, Y = 0, best = from, big = -1; for (let j = to; j < Math.max(end, to + 1); j++) { const k = Math.min(j, m - 1); X += p[k * 2]; Y += p[k * 2 + 1]; } const n = Math.max(1, end - to), ax = out[out.length - 2], ay = out[out.length - 1]; X /= n; Y /= n; for (let j = from; j < to; j++) { const s = Math.abs((ax - X) * (p[j * 2 + 1] - ay) - (ax - p[j * 2]) * (Y - ay)); if (s > big) { big = s; best = j; } } out.push(p[best * 2], p[best * 2 + 1]); } out.push(p[p.length - 2], p[p.length - 1]); p = out;
  }
  return p;
}

// ---- sizes
const commonest = (l, near) => { const n = new Map(); let best = 0, top = 0; for (const v of l) { const k = Math.round(Math.log(v) / near), c = (n.get(k) || 0) + 1; n.set(k, c); if (c > top) { top = c; best = k; } } const same = l.filter((v) => Math.round(Math.log(v) / near) === best).sort((p, q) => p - q); return same[same.length >> 1]; };
export function scaleOf(plan) { // one factor for everything, so nothing shifts
  if (plan.source !== 'pdf') return 1; const l = list(plan.things).filter((t) => t?.box && finite(t.box.w) && finite(t.box.h) && t.box.w > 0 && t.box.h > 0), notes = l.filter((t) => t.kind === 'note').map((t) => Math.min(t.box.w, t.box.h)); let k;
  const sizes = l.filter((t) => t.kind === 'text').map((t) => t.looks?.size || list(t.words)[0]?.size).filter((v) => finite(v) && v > 0);
  if (notes.length) k = 200 / commonest(notes, 0.05); else if (sizes.length) k = 16 / commonest(sizes, 0.05); else { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const { box: q } of l) { a = Math.min(a, q.x); b = Math.max(b, q.x + q.w); c = Math.min(c, q.y); d = Math.max(d, q.y + q.h); } k = 2000 / Math.max(b - a, d - c); }
  return finite(k) && k > 0 ? within(k, 0.05, 50) : 1;
}

export class Stopped extends Error { constructor() { super('stopped'); this.name = 'Stopped'; } }
// Long work in small slices: `await beat()` lets the page breathe every 8 ms and ends the work when the person has pressed Cancel
export const pacer = ({ breathe = () => new Promise((f) => setTimeout(f)), stopped = () => false, clock = () => performance.now() } = {}) => { let since = clock(), n = 0; return async (every = 16) => { if (++n % every) return; if (clock() - since < 8) return; await breathe(); if (stopped()) throw new Stopped(); since = clock(); }; };

// ---- the plan becomes things
/* o: {id, fits(shape) -> are its words in it, sizeOf(text) -> {w, h}, tags: tags the board has already, breathe, stopped}
   -> {items: [{o, key, pic, back, band}], box, sums, missing, loose: Set of line ids, pictures}. Places are still the plan's own, in Commons' units: settle() moves them. */
export async function mapPlan(plan, o = {}) {
  const sums = { ...Object.fromEntries(Object.entries(plan.notes || {}).filter(([k, v]) => Object.hasOwn(TELL, k) && finite(v) && v > 0)) }, tell = (k, n = 1) => { sums[k] = (sums[k] || 0) + n; }, id = o.id || newId, beat = pacer(o), k = scaleOf(plan), all = list(plan.things), pics = plan.pictures || {};
  const byKey = new Map(), at = new Map(), items = [], made = new Map(), loose = new Set(); let n = 0;
  for (const t of all) { await beat(); if (t && typeof t === 'object' && typeof t.key === 'string' && !byKey.has(t.key)) byKey.set(t.key, t); }

  // pages become frames, in rows
  const pages = list(plan.pages).length > 1 ? list(plan.pages) : [], spots = [], cols = Math.ceil(Math.sqrt(pages.length)); let X = 0, Y = 0, tall = 0;
  for (const [i, p] of pages.entries()) { const w = within(finite(p?.w) ? p.w * k : 800, 1, MOST.size), h = within(finite(p?.h) ? p.h * k : 600, 1, MOST.size); if (i && i % cols === 0) { X = 0; Y += tall + PAGE_GAP; tall = 0; } spots.push({ x: X, y: Y, w, h, id: id() }); X += w + PAGE_GAP; tall = Math.max(tall, h); }
  const pageOf = (t) => (Number.isInteger(t.page) ? spots[t.page] : null) || null;

  // where a thing stands: through all its frames. A ring of frames, or more than 64, ends where it is noticed
  const parentOf = (t) => (typeof t.parent === 'string' && t.parent !== t.key ? byKey.get(t.parent) : null) || null;
  const corner = (t) => { // the corner of what it is measured from
    const up = []; let q = t; while (q && !at.has(q) && up.length <= MOST.deep && !up.includes(q)) { up.push(q); q = parentOf(q); }
    for (const u of up.reverse()) { const p = parentOf(u), base = p && at.get(p), page = pageOf(u) || pageOf(t), inner = base && plan.relative && finite(p.box?.x) && finite(p.box?.y); at.set(u, inner ? { x: base.x + p.box.x * k, y: base.y + p.box.y * k } : base || { x: page?.x || 0, y: page?.y || 0 }); } return at.get(t);
  };
  const place = (t) => { // the one place where sizes that can't be are sorted out
    const b = t.box; if (!b || ![b.x, b.y, b.w, b.h].every(finite) || !(b.w > 0) || !(b.h > 0)) return null; const p = corner(t), w = b.w * k, h = b.h * k; return w > MOST.size || h > MOST.size ? null : { x: p.x + b.x * k, y: p.y + b.y * k, w: Math.max(1, w), h: Math.max(1, h) };
  };

  // the frames first: what lies in them needs to know their ids
  const frameId = new Map(), rise = new Map(), frames = all.filter((t) => t && t.kind === 'frame' && byKey.get(t.key) === t && place(t)); for (const t of frames) frameId.set(t, id());
  const holder = (t) => { let q = parentOf(t); for (let i = 0; q && i < MOST.deep; i++, q = parentOf(q)) { if (q === t) return null; if (frameId.has(q)) return q; } return null; };
  const level = (t) => { let c = 0; for (let q = rise.has(t) ? rise.get(t) : holder(t); q && c < MOST.deep; q = rise.get(q) ?? null) c++; return c; };
  const ordered = frames.map((t) => { let c = 0; for (let q = holder(t); q && c < MOST.deep; q = holder(q)) c++; return [c, t]; }).sort((p, q) => p[0] - q[0]), pageDeep = pages.length ? 1 : 0;
  for (const [c, t] of ordered) { await beat(); let q = c >= MOST.deep ? null : holder(t), moved = false; while (q && level(q) + 1 + pageDeep > LIMITS.frameDepth - 1) { q = rise.get(q) || null; moved = true; } rise.set(t, q); if (moved || c >= MOST.deep) tell('deep'); }
  const homeOf = (t) => { const q = frameId.has(t) ? rise.get(t) : holder(t); return q ? frameId.get(q) : pageOf(t)?.id || ''; };

  const groups = new Map(); for (const t of all) { await beat(); if (t && typeof t.group === 'string' && t.kind !== 'frame') groups.set(t.group, [...(groups.get(t.group) || []), t].slice(0, 2)); } const groupId = new Map(), groupOf = (t) => { if (!(groups.get(t.group)?.length > 1)) return ''; if (!groupId.has(t.group)) groupId.set(t.group, id()); return groupId.get(t.group); };

  const byIndex = new Map(all.map((t, i) => [t, i])), tagId = new Map(), put = (v, t, more = {}) => { const ob = { ...v, id: v.id || id(), f: v.f ?? homeOf(t), g: v.t === 'frame' ? '' : groupOf(t) }; items.push({ o: ob, key: t.key, n: n++, order: finite(t.order) ? t.order : byIndex.get(t) ?? n, ...more }); if (typeof t.key === 'string' && !more.extra && !made.has(t.key)) made.set(t.key, ob); return ob; };
  const urlOf = (t) => { if (!t.link) return {}; const u = typeof t.link === 'string' && t.link[0] !== '#' ? link(t.link) : ''; if (!u) tell('links'); return u ? { url: u } : {}; };
  const tagsOf = (t) => { const out = []; for (const key of list(t.tags)) { const g = tagged.get(key); if (!g) continue; if (out.length >= MOST.tagsOnNote) { tell('tagsCut'); continue; } if (!tagId.has(key)) { const had = o.tags?.find((x) => x.tx === g.tx && x.c === g.c), i = had?.id || id(); tagId.set(key, i); if (!had) items.push({ o: { id: i, t: 'tag', ...g }, n: n++, order: -Infinity, flat: true }); } const i = tagId.get(key); if (!out.includes(i)) out.push(i); } return out.length ? { tg: out } : {}; };
  const tagged = new Map(); for (const g of list(plan.tags)) { const tx = cleanText(str(g?.text).slice(0, 30), 30, false)?.trim(); if (tx) tagged.set(g.key, { tx, c: noteColor(g.color) || 'gray' }); }
  const textLooks = (l, w) => ({ b: w.b || 0, i: w.i || 0, ...(w.u ? { u: 1 } : {}), ...(w.xs ? { xs: 1 } : {}), ...(w.rt.length ? { rt: w.rt } : {}), ...(fontOf(l.font) ? { ff: fontOf(l.font) } : {}), ...(l.valign === 'top' ? { va: 't' } : l.valign === 'bottom' ? { va: 'b' } : {}) });
  const align = (l, other) => pick({ left: 'l', center: 'c', middle: 'c', right: 'r', l: 'l', c: 'c', r: 'r' }, l.align, other), letters = (v) => (finite(v) && v > 0 ? within(Math.round(v * k * 100) / 100, 4, 2000) : 0), thick = (v, other) => within(finite(v) && v > 0 ? v * k : other, 1, LIMITS.stroke);

  const text = (t, box, l, more = {}) => {
    const w = wordsOf(t.words, sums); if (!w.tx) return null; const a = turned(t.turn), al = align(l, 'l'), fs = letters(l.size || w.size) || 14, wide = Math.min(MOST.size, box.w * WIDER), fill = hex(l.fill);
    const v = { t: 'text', x: box.x, y: box.y, w: wide, h: box.h, tx: w.tx, fs, al, aw: 0, c: inkOf(l.color || w.color), ...textLooks(l, w), ...(leans(a) ? { rot: a } : {}), ...(fill ? { bg: fill } : {}), ...(through(l.see) && fill ? { tr: through(l.see) } : {}), ...urlOf(t), ...more };
    const s = o.sizeOf?.({ ...v, id: 'measure', rt: v.rt || [] }); if (s && finite(s.h) && s.h > 0) v.h = s.h;
    const dx = al === 'l' ? (wide - box.w) / 2 : al === 'r' ? (box.w - wide) / 2 : 0, dy = (v.h - box.h) / 2, r = (a * Math.PI) / 180, X = box.x + box.w / 2 + dx * Math.cos(r) - dy * Math.sin(r), Y = box.y + box.h / 2 + dx * Math.sin(r) + dy * Math.cos(r); v.x = X - v.w / 2; v.y = Y - v.h / 2; return v; // wider, and the edge the words stand at stays where it was, also in a turned one
  };
  const shape = (t, box, l, kind) => {
    const w = wordsOf(t.words, sums), a = turned(t.turn), fill = hex(l.fill), see = through(l.see), fl = fill && see < 1 ? fill : 'none', edge = hex(l.border), sr = through(l.seeBorder), c = l.color || w.color, st = edge && sr < 1 && l.width !== 0 ? (inky(edge) ? 'auto' : edge) : 'none';
    const v = { t: 'shape', ...box, k: kind, fl, st, sw: thick(l.width, 2), da: dashOf(l.dash), tc: hex(c) ? (fl === 'none' || see >= 0.5 ? inkOf(c) : hex(c)) : 'auto', tx: w.tx, fs: letters(l.size || w.size), al: align(l, 'c'), ...textLooks(l, w), ...(fl !== 'none' && see ? { tr: see } : {}), ...(st !== 'none' && sr ? { sr } : {}), ...(leans(a) ? { rot: a } : {}), ...(kind === 'round' && finite(l.radius) && l.radius > 0 ? { cr: within(l.radius * k, 1, 500) } : {}), ...urlOf(t) };
    if (v.tx && v.fs && o.fits && !o.fits({ ...v, id: 'measure', rt: v.rt || [] })) v.fs = 0; return v;
  };
  const gray = (t, box, words) => ({ t: 'shape', ...box, k: 'rect', fl: '#d8d9df', st: 'none', tx: words, tc: '#1d1d1f', fs: 0, al: 'c', ...(leans(turned(t.turn)) ? { rot: turned(t.turn) } : {}) });
  const picture = (t, box, l, more = {}) => { // null: there is none
    if (typeof t.picture !== 'string' || !Object.hasOwn(pics, t.picture) || !pics[t.picture]) return null; const a = turned(t.turn); return put({ t: 'img', ...box, src: NO_PICTURE, tx: cleanText((str(t.name) || str(t.words)).slice(0, LIMITS.title), LIMITS.title, false) || '', ...(leans(a) ? { rot: a } : {}), ...(through(l.see) ? { tr: through(l.see) } : {}), ...urlOf(t), ...more }, t, { pic: t.picture, ...(more.back ? { back: true } : {}) });
  };
  const over = (t, box, l) => { const v = text(t, box, { align: 'center', ...l, fill: '' }); if (v) put(v, t, { extra: true }); };
  const table = (t, box) => {
    const T = t.table || {}, wide = list(T.cols), high = list(T.rows), cols = Math.min(wide.length, TABLE.cols), rows = high.length; if (!cols || !rows) { tell('broken'); return; } if (wide.length > cols) tell('cells', wide.length - cols); const head = T.head ? 1 : 0, per = Math.min(TABLE.rows, Math.floor(LIMITS.cells / cols)) - head, cell = new Map();
    for (const c of list(T.cells)) if (Number.isInteger(c?.r) && Number.isInteger(c?.c)) cell.set(c.r + ':' + c.c, c); const cl = wide.slice(0, cols).map((w) => ({ i: id(4), w: Math.round(within(finite(w) ? w * k : 160, 40, 5000)) })), full = cl.reduce((s, c) => s + c.w, 0); let y = box.y, made1 = 0;
    for (let from = head; from < rows || !made1; from += per) { // a long one goes on beside the first, with the heading again
      const which = [...(head ? [0] : []), ...Array.from({ length: Math.max(0, Math.min(per, rows - from)) }, (_, i) => from + i)], rw = which.map((r) => ({ i: id(4), h: Math.round(within(finite(high[r]) ? high[r] * k : 40, 28, 5000)) })), h = rw.reduce((s, r) => s + r.h, 0), ob = put({ t: 'tab', x: box.x + made1 * (full + 60), y, w: full, h, tx: '', cl, rw, ...(head ? { hd: 1 } : {}) }, t, { extra: made1 > 0 }), mine = items.length - 1; made1++;
      for (const [i, r] of which.entries()) for (let c = 0; c < cols; c++) { const q = cell.get(r + ':' + c); if (!q) continue; const w = wordsOf(q.words, sums), fill = hex(q.fill); if (!w.tx && !fill) continue; items.push({ o: { id: cellId(ob.id, rw[i].i, cl[c].i), t: 'cell', o: ob.id, r: rw[i].i, c: cl[c].i, tx: w.tx, ...(w.b ? { b: 1 } : {}), ...(w.i ? { i: 1 } : {}), ...(w.rt.length ? { rt: w.rt } : {}), ...(fill ? { fl: fill } : {}) }, n: n++, order: items[mine].order, flat: true }); }
    } if (made1 > 1) tell('split');
  };

  const lines = [];
  for (const t of all) {
    await beat(); if (!t || typeof t !== 'object') { tell('broken'); continue; } const l = t.looks && typeof t.looks === 'object' ? t.looks : {}, kind = t.kind; if (kind === 'comment') continue; if (kind === 'line') { lines.push(t); continue; } if (kind === 'pen') { const v = pen(t, l); if (v) put(v, t); else tell('broken'); continue; }
    const box = place(t); if (!box) { tell('broken'); continue; } if (finite(t.sure) && t.sure < SURE && picture(t, box, l)) { tell('special'); continue; }
    if (kind === 'note') { const w = wordsOf(t.words, sums); if (leans(turned(t.turn))) tell('turned'); put({ t: 'note', ...box, c: noteColor(l.fill) || 'yellow', tx: w.tx, fs: 0, al: align(l, 'c'), ...textLooks(l, w), ...urlOf(t), ...tagsOf(t) }, t); }
    else if (kind === 'text') { const v = text(t, box, l); if (v) put(v, t, { bare: v.c === 'auto' && !v.bg, was: hex(l.color) }); }
    else if (kind === 'shape') { const s = shapeOf(l.shape); if (s) put(shape(t, box, l, s), t); else if (picture(t, box, l, { tx: '' })) { tell('special'); over(t, box, l); } else { tell('plainShapes'); put(shape(t, box, { border: '#808080', ...l }, 'rect'), t); } }
    else if (kind === 'tag') { tell('tagLabels'); put(shape(t, box, l, 'round'), t); }
    else if (kind === 'frame') { if (byKey.get(t.key) !== t || !frameId.has(t)) { tell('broken'); continue; } const f = hex(l.fill); put({ id: frameId.get(t), t: 'frame', ...box, tx: cleanText(str(t.name).slice(0, LIMITS.title), LIMITS.title, false)?.trim() || '', fl: f && apart(f, '#ffffff') > 30 && through(l.see) < 1 ? f : 'none' }, t); } // a white one would hide the letters in the dark
    else if (kind === 'picture' || kind === 'backdrop') { const back = kind === 'backdrop'; if (!picture(t, box, l, back ? { tr: 0.5, back: true } : {}) && !back) { tell('missing'); put(gray(t, box, 'Picture missing'), t); } }
    else if (kind === 'card') { const c = t.card && typeof t.card === 'object' ? t.card : {}, title = wordsOf(str(c.title) || t.words, sums, 500), about = wordsOf(str(c.about), sums); if (leans(turned(t.turn))) tell('turnedCards'); put({ t: 'card', ...box, c: noteColor(l.fill) || 'white', tx: title.tx, ds: about.tx, wh: cleanText(str(c.who).slice(0, LIMITS.name), LIMITS.name, false) || '', d1: day(c.start), d2: day(c.due), dn: c.done === true ? 1 : 0, ...urlOf(t), ...tagsOf(t) }, t); }
    else if (kind === 'table') table(t, box);
    else if (kind === 'emoji') { const e = typeof t.words === 'string' ? cleanText(t.words.slice(0, 16), 16, false)?.trim() : ''; if (!picture(t, box, l)) { if (e && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(e)) put({ t: 'emo', ...box, tx: e, ...(leans(turned(t.turn)) ? { rot: turned(t.turn) } : {}) }, t); else tell('noPicture'); } }
    else if (kind === 'embed') { if (picture(t, box, l)) tell('embeds'); else { const u = urlOf(t).url, v = text({ ...t, words: cleanText(str(t.name).slice(0, 300), 300, false)?.trim() || (typeof t.words === 'string' && t.words) || u || '' }, box, l); if (v) put(v, t); tell(v ? 'embedLinks' : 'broken'); } }
    else if (kind === 'chart') { if (!picture(t, box, l)) { const v = text(t, box, l); if (v) put(v, t); tell('noPicture'); } }
    else tell('broken');
  }
  function pen(t, l) {
    const p = strokeOf(t.points), c = p.length ? corner(t) : null; if (!c) return null; if (p.length === 2) p.push(p[0], p[1]); for (let i = 0; i < p.length; i += 2) { p[i] = c.x + p[i] * k; p[i + 1] = c.y + p[i + 1] * k; }
    let a = Infinity, b = -Infinity, d = Infinity, e = -Infinity; for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i]); b = Math.max(b, p[i]); d = Math.min(d, p[i + 1]); e = Math.max(e, p[i + 1]); } const w = Math.max(1, b - a), h = Math.max(1, e - d); if (!finite(w) || !finite(h) || w > MOST.size || h > MOST.size) return null;
    const f = Math.min(4, (MOST.size - 1) / Math.max(w, h)), fill = hex(l.fill), turn = turned(t.turn); return { t: 'pen', x: a, y: d, w, h, pw: Math.max(1, Math.round(w * f)), ph: Math.max(1, Math.round(h * f)), p: p.map((v, i) => Math.max(0, Math.round((v - (i % 2 ? d : a)) * f))), c: inkOf(l.color || l.border), sw: thick(l.width, 3), hl: l.marker ? 1 : 0, ...(fill ? { fl: fill } : {}), ...(through(l.see) ? { tr: through(l.see) } : {}), ...(leans(turn) ? { rot: turn } : {}) };
  }

  // lines last: what they hold on to has to be there
  for (const t of lines) {
    await beat(); const l = t.looks && typeof t.looks === 'object' ? t.looks : {}, c = corner(t); let free = false;
    const end = (e) => { const m = typeof e?.at === 'string' ? made.get(e.at) : null, part = (v) => (finite(v) ? within(v, 0, 1) : -1); if (m && m.t !== 'line') { const u = part(e.u), v = part(e.v), both = u >= 0 && v >= 0; return { o: m.id, x: m.x + m.w * (both ? u : 0.5), y: m.y + m.h * (both ? v : 0.5), u: both ? u : -1, v: both ? v : -1 }; } if (!finite(e?.x) || !finite(e?.y)) return null; if (e.free !== true) free = true; return { o: '', x: c.x + e.x * k, y: c.y + e.y * k, u: -1, v: -1 }; };
    const a = end(t.from), e = end(t.to); if (!a || !e) { tell('broken'); continue; }
    let pt = strokeOf(t.points, MOST.bends); pt = pt.map((v, i) => (i % 2 ? c.y : c.x) + v * k); const words = [], off = []; for (const q of list(t.labels)) { const w = wordsOf(q?.text ?? q?.words, sums); if (!w.tx) continue; const s = w.tx.replace(/\s+/g, ' '), p = finite(q.p) ? within(q.p, 0, 1) : 0.5; if (q.off || words.length >= MOST.labels || s.length > LIMITS.title) off.push([w, p, q]); else words.push([s, p]); }
    const [first, ...rest] = words, ob = put({ t: 'line', a, e, k: pick(LINE, l.line, 's'), ha: capOf(l.ends?.[0]), he: capOf(l.ends?.[1]), c: inkOf(l.border || l.color), sw: thick(l.width, 2), da: dashOf(l.dash), tx: first?.[0] || '', fs: letters(l.size) || 14, ...(first && first[1] !== 0.5 ? { tp: first[1] - 0.5 } : {}), ...(rest.length ? { cs: rest.map(([tx, p]) => ({ p: p - 0.5, tx })) } : {}), ...(pt.length ? { pt } : {}), ...(through(l.see) ? { tr: through(l.see) } : {}), ...(l.textColor ? { tc: inkOf(l.textColor) } : {}) }, t, { bare: inkOf(l.border || l.color) === 'auto', was: hex(l.border || l.color) });
    if (free) loose.add(ob.id); for (const [w, p, q] of off) { const wide = Math.min(260, Math.max(60, w.tx.length * 8)), v = text({ key: t.key, words: q.text ?? q.words }, { x: a.x + (e.x - a.x) * p - wide / 2, y: a.y + (e.y - a.y) * p - 12, w: wide, h: 24 }, { align: 'center', size: l.size || 14 / k }); if (v) put(v, t, { extra: true }); }
  }

  // pages and frames without a name get a number, in the order in which one reads
  const named = items.filter((i) => i.o.t === 'frame' && !i.o.tx).sort((p, q) => p.o.y - q.o.y || p.o.x - q.o.x); named.forEach((i, j) => { i.o.tx = `Frame ${j + 1}`; });
  for (const [i, s] of spots.entries()) items.push({ o: { ...s, t: 'frame', tx: cleanText(str(pages[i]?.name).slice(0, LIMITS.title), LIMITS.title, false)?.trim() || `Page ${i + 1}`, fl: 'none', f: '', g: '' }, n: -1, order: -Infinity });

  // pictures: the same one goes up once; the largest first, and no more than 300
  const big = new Map(); for (const i of items) if (i.pic) { const size = i.back ? Infinity : i.o.w * i.o.h; big.set(i.pic, Math.max(big.get(i.pic) || 0, size)); } const pictures = [...big].sort((p, q) => q[1] - p[1]).map(([key]) => key);
  if (pictures.length > MOST.pictures) { const no = new Set(pictures.splice(MOST.pictures)); for (const i of items) if (i.pic && no.has(i.pic)) { i.o = asGray(i.o, ''); delete i.pic; tell('tooMany'); } }

  // the order from bottom to top; band: 0 frames, 1 things, 2 lines, which is how they are sent
  items.sort((p, q) => (p.order === q.order ? 0 : p.order - q.order) || p.n - q.n); let z = 0; for (const i of items) { i.band = i.o.t === 'frame' ? 0 : i.o.t === 'line' ? 2 : 1; if (!i.flat) i.o.z = i.back ? 0 : ++z; } await shade(items, beat);
  const order = new Map(ordered.map(([c, t]) => [frameId.get(t), c + 1])), rank = (i) => i.band * 1000 + (i.band ? 0 : order.get(i.o.id) || 0); items.sort((p, q) => rank(p) - rank(q)); // outer frames before inner ones; a table stays before its cells
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const i of items) { await beat(); const b = reach(i.o); if (!b) continue; x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  return { items, box: x0 <= x1 ? { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) } : null, sums, missing: list(plan.missing), loose, pictures, top: z, scale: k };
}
export const asGray = ({ id, x, y, w, h, f, g, z, rot }, words) => ({ id, t: 'shape', x, y, w, h, f, g, z, ...(rot ? { rot } : {}), k: 'rect', fl: '#d8d9df', st: 'none', sw: 1, tx: words, tc: '#1d1d1f', fs: 0, al: 'c' });
const reach = (o) => { // the upright box around a thing
  if (o.t === 'line') { const xs = [o.a.x, o.e.x], ys = [o.a.y, o.e.y]; for (let i = 0; i < (o.pt?.length || 0); i += 2) { xs.push(o.pt[i]); ys.push(o.pt[i + 1]); } const x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; }
  if (!finite(o.x)) return null; if (!o.rot) return o; const r = (o.rot * Math.PI) / 180, w = Math.abs(o.w * Math.cos(r)) + Math.abs(o.h * Math.sin(r)), h = Math.abs(o.w * Math.sin(r)) + Math.abs(o.h * Math.cos(r)); return { x: o.x + o.w / 2 - w / 2, y: o.y + o.h / 2 - h / 2, w, h };
};
// Free words and lines in "black or white" that lie on something coloured keep their real colour, or they could not be read there in the dark. Looked up in a grid of squares
async function shade(items, beat) {
  const SIDE = 400, grid = new Map(), cells = (b) => [Math.floor(b.x / SIDE), Math.floor(b.y / SIDE), Math.floor((b.x + b.w) / SIDE), Math.floor((b.y + b.h) / SIDE)], huge = [];
  for (const i of items) { await beat(); const o = i.o; if (!['frame', 'shape', 'note', 'card', 'img', 'tab'].includes(o.t) || (o.fl === 'none' && o.t !== 'tab') || o.t === 'tab' || (o.tr || 0) >= 0.5) continue; const q = cells(o); if ((q[2] - q[0] + 1) * (q[3] - q[1] + 1) > 400) { huge.push(i); continue; } for (let x = q[0]; x <= q[2]; x++) for (let y = q[1]; y <= q[3]; y++) { const key = x + ':' + y, l = grid.get(key); if (l) l.push(i); else grid.set(key, [i]); } }
  for (const i of items) { if (!i.bare) continue; await beat(); const b = reach(i.o), x = b.x + b.w / 2, y = b.y + b.h / 2; let top = null; for (const l of [huge, grid.get(Math.floor(x / SIDE) + ':' + Math.floor(y / SIDE)) || []]) for (const j of l) { const o = j.o; if (x < o.x || y < o.y || x > o.x + o.w || y > o.y + o.h) continue; if (o.t !== 'frame' && o.z > i.o.z) continue; if (!top || (top.t === 'frame' && o.t !== 'frame') || ((top.t === 'frame') === (o.t === 'frame') && o.z > top.z)) top = o; } if (top) { const under = top.t === 'note' || top.t === 'card' ? paper(top.c) : hex(top.fl) || '#ffffff'; i.o.c = i.was || (dark(under) ? '#ffffff' : '#1d1d1f'); } }
}

// ---- onto the board: moved to where it lands first, and only then checked
/* to: {x, y: where the top left corner goes, z: over this, low: under this}. -> {objs, sums, loose, pics: Map of id to picture}: every thing has gone through cleanObject; what fails is left out and counted */
export async function settle(draft, to, o = {}) {
  const beat = pacer(o), dx = to.x - (draft.box?.x || 0), dy = to.y - (draft.box?.y || 0), sums = { ...draft.sums }, objs = [], pics = new Map(), gone = new Set(), r = (v) => Math.round(v * 100) / 100, moved = (e) => ({ ...e, x: r(e.x + dx), y: r(e.y + dy) });
  for (const i of draft.items) {
    await beat(); let v = { ...i.o }; if (v.f && gone.has(v.f)) v.f = ''; if (v.t === 'cell' && gone.has(v.o)) continue;
    if (v.t === 'line') { v.a = moved(v.a); v.e = moved(v.e); if (gone.has(v.a.o)) v.a.o = ''; if (gone.has(v.e.o)) v.e.o = ''; if (v.pt) v.pt = v.pt.map((n, j) => r(n + (j % 2 ? dy : dx))); } else if (!i.flat) { v.x = r(v.x + dx); v.y = r(v.y + dy); v.w = r(v.w); v.h = r(v.h); }
    if (!i.flat) v.z = i.back ? (to.low || 0) - 1 : (to.z || 0) + v.z; const c = cleanObject(v); if (!c) { gone.add(v.id); sums.broken = (sums.broken || 0) + 1; continue; } objs.push(c); if (i.pic) pics.set(c.id, i.pic);
  }
  return { objs, sums, pics, loose: [...draft.loose].filter((id) => !gone.has(id)) };
}
export const weightOf = (objs) => { let n = 0; for (const o of objs) n += weight(o); return n; };
