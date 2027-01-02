// The drawing in the page: tiles, layers, frames, tags, colours, undo. Needs nothing else. Shapes: ../INTERFACE.md.
//
// A State is never changed. Every change makes a new State that shares everything that stayed the same, down to the
// tiles. So undo only swaps States, a copied frame costs nothing, and "is anything different?" is one comparison.

export const TILE = 64, AREA = TILE * TILE, TILE_BYTES = AREA * 2;
export const MAX_SIDE = 1024, MAX_FRAMES = 240, MAX_LAYERS = 32, MAX_COLOURS = 65535, MAX_MS = 10000, MAX_TEXT = 80, MAX_RAMPS = 64, MAX_RAMP = 64;
export const MAX_TILES = (256 << 20) / TILE_BYTES;
export const PATTERN = [80, 80, 90];
export const PLAYS = ['forward', 'backward', 'pingpong'], MIRRORS = ['off', 'x', 'y', 'both'];
const KNOWN = ['format', 'version', 'id', 'size', 'colours', 'palette', 'ramps', 'layers', 'frames', 'tags', 'cels', 'mirror', 'grid', 'copiedFrom', 'savedAt', 'easelVersion'];

export class Refused extends Error {
  constructor(code, message, more = {}) { super(message); this.code = code; this.more = more; }
}
const refuse = (code, message, more) => { throw new Refused(code, message, more); };
const whole = (v, lo, hi, what) => Number.isInteger(v) && v >= lo && v <= hi ? v : refuse('value', `${what} must be a whole number from ${lo} to ${hi}.`);

/** A name as it may be stored; the same rule as text() in doc.py, but it repairs instead of refusing. */
export function cleanText(s) {
  return [...String(s).replace(/[\p{Cc}\p{Cs}]/gu, ' ')].slice(0, MAX_TEXT).join('').trim();
}

const some = (a, f) => { for (let i = 0; i < a.length; i++) if (f(a[i], i)) return true; return false; };
const set = (list, i, v) => { const a = list.slice(); a[i] = v; return a; };
export const isEmpty = t => { for (let i = 0; i < AREA; i++) if (t[i]) return false; return true; };
const equalTiles = (a, b) => { for (let i = 0; i < AREA; i++) if (a[i] !== b[i]) return false; return true; };

// ---------------------------------------------------------------- State
/** A new, empty drawing. colours: [[r, g, b]] become the palette. */
export function newState(w, h, { colours = [], frames = 1 } = {}) {
  whole(w, 1, MAX_SIDE, 'The width'); whole(h, 1, MAX_SIDE, 'The height');
  const table = [[0, 0, 0, 0], ...colours.map(c => [c[0], c[1], c[2], c[3] ?? 255])];
  return { w, h, tw: Math.ceil(w / TILE), th: Math.ceil(h / TILE), colours: table, palette: table.map((_, i) => i), ramps: [],
    layers: [{ id: 'l1', name: 'Layer 1', show: true, lock: false, lockAlpha: false, extra: {}, cels: Array(frames).fill(null) }],
    frames: Array.from({ length: frames }, (_, i) => ({ id: `f${i + 1}`, ms: PATTERN[i % 3], extra: {} })), tags: [] };
}

const rest = (o, known) => Object.fromEntries(Object.entries(o).filter(([k]) => !known.includes(k)));

/** What the server sends for a drawing -> {state, settings, info}. tiles: Uint16Array of all tiles in the order of their numbers. */
export function fromDocument(doc, tiles) {
  const [w, h] = doc.size, known = [], tile = n => n ? known[n] ??= tiles.slice((n - 1) * AREA, n * AREA) : null;
  const cel = list => {
    if (!list || !some(list, n => n)) return null;
    if (some(list, n => n * AREA > tiles.length)) refuse('tiles', 'A part of this drawing did not arrive. Please open it again.');
    return list.map(tile);
  };
  const shared = new Map(), one = list => { const k = String(list); if (!shared.has(k)) shared.set(k, cel(list)); return shared.get(k); };
  const state = { w, h, tw: Math.ceil(w / TILE), th: Math.ceil(h / TILE), colours: doc.colours, palette: doc.palette, ramps: doc.ramps ?? [],
    layers: doc.layers.map(l => ({ id: l.id, name: l.name, show: l.show, lock: l.lock, lockAlpha: l.lockAlpha,
      extra: rest(l, ['id', 'name', 'show', 'lock', 'lockAlpha']), cels: doc.frames.map(f => { const c = doc.cels[l.id]?.[f.id]; return c ? one(c) : null; }) })),
    frames: doc.frames.map(f => ({ id: f.id, ms: f.ms, extra: rest(f, ['id', 'ms']) })),
    tags: (doc.tags ?? []).map(t => ({ name: t.name, colour: t.colour, from: t.from, to: t.to, play: t.play, extra: rest(t, ['name', 'colour', 'from', 'to', 'play']) })) };
  return { state, settings: { mirror: doc.mirror ?? { on: 'off', x: w - 1, y: h - 1 }, grid: doc.grid ?? { show: false, size: 16 } },
    info: { id: doc.id, copiedFrom: doc.copiedFrom ?? null, savedAt: doc.savedAt ?? '', easelVersion: doc.easelVersion ?? '', extra: rest(doc, KNOWN) } };
}

/** The document as the server wants it. numberOf(tile) gives the number under which the tile was sent. */
export function toDocument(state, settings, info, numberOf) {
  const cels = {}, known = new Map();
  for (const l of state.layers) {
    state.frames.forEach((f, i) => {
      const c = l.cels[i];
      if (!c) return;
      if (!known.has(c)) known.set(c, c.map(t => t ? numberOf(t) : 0));
      (cels[l.id] ??= {})[f.id] = known.get(c);
    });
  }
  return { ...info.extra, format: 'easel-drawing', version: 1, id: info.id, size: [state.w, state.h], colours: state.colours, palette: state.palette, ramps: state.ramps,
    layers: state.layers.map(({ cels: _, extra, ...l }) => ({ ...extra, ...l })), frames: state.frames.map(({ extra, ...f }) => ({ ...extra, ...f })),
    tags: state.tags.map(({ extra, ...t }) => ({ ...extra, ...t })), cels, mirror: settings.mirror, grid: settings.grid,
    copiedFrom: info.copiedFrom, savedAt: info.savedAt, easelVersion: info.easelVersion };
}

/** Every different tile of a State, in order of use. For sending. */
export function tilesOf(state) {
  const out = new Set(), cels = new Set();
  for (const l of state.layers) for (const c of l.cels) if (c && !cels.has(c)) { cels.add(c); for (const t of c) if (t) out.add(t); }
  return out;
}

// ---------------------------------------------------------------- pixels
/** The colour number at x, y of one cel; 0 outside the canvas. */
export function pixel(state, layer, frame, x, y) {
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return 0;
  const t = state.layers[layer].cels[frame]?.[(y >> 6) * state.tw + (x >> 6)];
  return t ? t[(y & 63) << 6 | x & 63] : 0;
}

/** An area of one cel as colour numbers, row by row; 0 outside the canvas. */
export function readArea(state, layer, frame, x, y, w, h) {
  const out = new Uint16Array(w * h), cel = state.layers[layer].cels[frame];
  if (!cel) return out;
  const x1 = Math.min(x + w, state.w), y1 = Math.min(y + h, state.h);
  for (let yy = Math.max(y, 0); yy < y1; yy++) {
    for (let xx = Math.max(x, 0); xx < x1;) {
      const end = Math.min((xx | 63) + 1, x1), t = cel[(yy >> 6) * state.tw + (xx >> 6)];
      if (t) { const at = (yy & 63) << 6 | xx & 63; out.set(t.subarray(at, at + end - xx), (yy - y) * w + xx - x); }
      xx = end;
    }
  }
  return out;
}

/** A cel for storing: tiles equal to those of `before` become the very same ones, empty ones null, and an unchanged cel is `before`. */
export function settleCel(before, after) {
  let same = true, full = false;
  const out = after.map((t, i) => {
    const b = before ? before[i] : null;
    if (t !== b && t) { if (b ? equalTiles(t, b) : false) t = b; else if (isEmpty(t)) t = null; }
    if (t !== b) same = false;
    if (t) full = true;
    return t;
  });
  return same ? before : full ? out : null;
}

/** The State with other cels: list of [layer, frame, cel]. The same State when nothing differs. */
export function withCels(state, list) {
  let layers = state.layers;
  for (const [l, f, c] of list) {
    if (layers[l].cels[f] === c) continue;
    if (layers === state.layers) layers = layers.slice();
    if (layers[l] === state.layers[l]) layers[l] = { ...layers[l], cels: layers[l].cels.slice() };
    layers[l].cels[f] = c;
  }
  return layers === state.layers ? state : { ...state, layers };
}

/** Change colour numbers by a table in the given frames and layers. Shared cels stay shared. */
export function mapColours(state, table, frames, layers) {
  const tiles = new Map(), cels = new Map(), list = [];
  const tile = t => {
    if (!t) return null;
    if (!tiles.has(t)) {
      let n = null;
      for (let i = 0; i < AREA; i++) if (table[t[i]] !== t[i]) { n ??= t.slice(); n[i] = table[t[i]]; }
      tiles.set(t, n ? isEmpty(n) ? null : n : t);
    }
    return tiles.get(t);
  };
  for (const l of layers) for (const f of frames) {
    const c = state.layers[l].cels[f];
    if (!c) continue;
    if (!cels.has(c)) { const n = c.map(tile); cels.set(c, some(n, (t, i) => t !== c[i]) ? some(n, t => t) ? n : null : c); }
    list.push([l, f, cels.get(c)]);
  }
  return withCels(state, list);
}

const uses = new WeakMap();
const usedIn = t => {
  let u = uses.get(t);
  if (!u) { u = new Set(t); u.delete(0); uses.set(t, u); }
  return u;
};
/** The colour numbers in use. frames: positions, or all. */
export function usedColours(state, frames = null) {
  const out = new Set(), tiles = new Set();
  for (const l of state.layers) l.cels.forEach((c, f) => { if (c && (!frames || frames.includes(f))) for (const t of c) if (t) tiles.add(t); });
  for (const t of tiles) for (const c of usedIn(t)) out.add(c);
  return out;
}
/** In how many frames a colour is used: for "changes every pixel in 12 frames". */
export function framesUsing(state, n) {
  return state.frames.filter((_, f) => some(state.layers, l => l.cels[f] && some(l.cels[f], t => t && usedIn(t).has(n)))).length;
}

// ---------------------------------------------------------------- what is seen
const tables = new WeakMap();
/** {c32: colours as 32 bit numbers as a picture wants them, half: true when one is half transparent} */
export function colourTable(colours) {
  let t = tables.get(colours);
  if (!t) {
    const c32 = new Uint32Array(colours.length);
    let half = false;
    colours.forEach(([r, g, b, a], i) => { c32[i] = (a << 24 | b << 16 | g << 8 | r) >>> 0; if (a && a < 255) half = true; });
    tables.set(colours, t = { c32, half });
  }
  return t;
}

/** One colour on another, whole numbers, exactly as compose() in doc.py. */
export function over(top, below) {
  const ta = top >>> 24, ba = below >>> 24, a = ta * 255 + ba * (255 - ta);
  if (!a) return 0;
  const mix = s => Math.floor((2 * ((top >>> s & 255) * ta * 255 + (below >>> s & 255) * ba * (255 - ta)) + a) / (2 * a));
  return (Math.floor((a + 127) / 255) << 24 | mix(16) << 16 | mix(8) << 8 | mix(0)) >>> 0;
}

const seen = new Uint16Array(AREA);
/** The numbers a to b of a tile over those in `seen`. Without a branch: made-up and real pixels take the same time. */
const lay = (t, a, b) => { for (let i = a; i < b; i++) { const v = t[i]; seen[i] = v | seen[i] & (v - 1 >> 31); } };
const paint = (c32, t, i, out, o, n) => { for (const end = i + n; i < end; i++, o++) out[o] = c32[t[i]]; };
const blend = (c32, t, i, out, o, n) => { for (const end = i + n; i < end; i++, o++) if (t[i]) { const c = c32[t[i]]; out[o] = c >>> 24 === 255 ? c : over(c, out[o]); } };

/** What is seen of a frame in the area x, y, w, h, as 32 bit colours. Writes into out (rows of `stride`, the area at its start) and
 *  returns it. layers: positions; without it all that are shown. The area must lie inside the canvas. */
export function compose(state, frame, x = 0, y = 0, w = state.w, h = state.h, out = new Uint32Array(w * h), stride = w, layers = null) {
  const { c32, half } = colourTable(state.colours), { tw } = state, x2 = x + w, y2 = y + h;
  const cels = state.layers.flatMap((l, k) => l.cels[frame] && (layers ? layers.includes(k) : l.show) ? [l.cels[frame]] : []), tiles = [];
  for (let ty = y >> 6; ty << 6 < y2; ty++) for (let tx = x >> 6; tx << 6 < x2; tx++) {
    const x0 = Math.max(x, tx << 6), n = Math.min(x2, tx + 1 << 6) - x0, y0 = Math.max(y, ty << 6), rows = Math.min(y2, ty + 1 << 6) - y0;
    const first = (y0 & 63) << 6 | x0 & 63, goal = (y0 - y) * stride + x0 - x;
    tiles.length = 0;
    for (const c of cels) if (c[ty * tw + tx]) tiles.push(c[ty * tw + tx]);
    if (half || !tiles.length) {
      for (let r = 0; r < rows; r++) out.fill(0, goal + r * stride, goal + r * stride + n);
      for (const t of tiles) for (let r = 0; r < rows; r++) blend(c32, t, first + r * 64, out, goal + r * stride, n);
      continue;
    }
    let t = tiles[0];
    if (tiles.length > 1) {
      seen.set(t);
      for (let k = 1; k < tiles.length; k++) if (n === 64) lay(tiles[k], first, first + rows * 64); else for (let r = 0; r < rows; r++) lay(tiles[k], first + r * 64, first + r * 64 + n);
      t = seen;
    }
    for (let r = 0; r < rows; r++) paint(c32, t, first + r * 64, out, goal + r * stride, n);
  }
  return out;
}

/** What changed for the eye in one frame between two States: areas [{x, y, w, h}], one for each tile that differs, or one with the
 *  whole canvas. For drawing only those parts again. */
export function changedAreas(a, b, frameA, frameB = frameA) {
  if (a === b && frameA === frameB) return [];
  if (a.w !== b.w || a.h !== b.h || a.colours !== b.colours || a.layers.length !== b.layers.length) return [{ x: 0, y: 0, w: b.w, h: b.h }];
  const differ = new Set();
  for (let k = 0; k < a.layers.length; k++) {
    const p = a.layers[k], q = b.layers[k], c = p.show ? p.cels[frameA] : null, d = q.show ? q.cels[frameB] : null;
    if (c !== d) for (let i = 0; i < b.tw * b.th; i++) if ((c ? c[i] : null) !== (d ? d[i] : null)) differ.add(i);
  }
  return [...differ].map(i => tileArea(b, i));
}
/** The part of the canvas that a tile covers. */
export const tileArea = ({ w, h, tw }, i) => { const x = i % tw * TILE, y = Math.floor(i / tw) * TILE; return { x, y, w: Math.min(TILE, w - x), h: Math.min(TILE, h - y) }; };

/** The colour picker: {index, rgba}. With layer, what that layer has; without, what is seen. index is null when the seen colour is a
 *  mix with a half transparent pixel and not in the table. */
export function pick(state, frame, x, y, layer = null) {
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return null;
  if (layer !== null) { const n = pixel(state, layer, frame, x, y); return { index: n, rgba: state.colours[n] }; }
  const c = compose(state, frame, x, y, 1, 1)[0], rgba = [c & 255, c >>> 8 & 255, c >>> 16 & 255, c >>> 24];
  for (let k = state.layers.length - 1; k >= 0; k--) {
    const n = state.layers[k].show ? pixel(state, k, frame, x, y) : 0;
    if (n && state.colours[n][3] === 255) return { index: n, rgba };
    if (n) { const i = findColour(state, rgba); return { index: i < 0 ? null : i, rgba }; }
  }
  return { index: 0, rgba };
}

/** The pixels that belong together with x, y: for the fill and the same-colour select. run(y, first x, last x) is called for each row of
 *  them without a gap, each pixel once. Returns false when x, y lies outside of the canvas or of the mask.
 *  layer: a position, or null for what is seen. tolerance: the largest difference of any channel from the pixel at x, y. connected: four
 *  neighbours, not across corners. mask: a selection, nothing outside of it is looked at. */
export function region(state, frame, layer, x, y, run, { tolerance = 0, connected = true, mask = null } = {}) {
  const { w, h, tw, colours } = state;
  if (x < 0 || y < 0 || x >= w || y >= h || mask && !inMask(mask, x, y)) return false;
  const bits = new Uint8Array(w * h), box = mask ?? { x: 0, y: 0, w, h }, x1 = box.x + box.w, y1 = box.y + box.h;
  if (layer === null) {
    const all = compose(state, frame), goal = all[y * w + x], far = (c, k) => Math.abs((c >>> k & 255) - (goal >>> k & 255)) > tolerance;
    const known = new Uint32Array(4096), answer = new Uint8Array(4096).fill(2);      // colours looked at lately: 1 near, 0 not, 2 empty place
    for (let yy = box.y; yy < y1; yy++) for (let i = yy * w + box.x, end = yy * w + x1; i < end; i++) {
      const c = all[i], at = Math.imul(c, 0x9E3779B1) >>> 20;
      if (known[at] !== c || answer[at] === 2) { known[at] = c; answer[at] = +!(far(c, 0) || far(c, 8) || far(c, 16) || far(c, 24)); }
      bits[i] = answer[at];
    }
  } else {
    const goal = colours[pixel(state, layer, frame, x, y)], cel = state.layers[layer].cels[frame];
    const near = Uint8Array.from(colours, c => +(Math.max(Math.abs(c[0] - goal[0]), Math.abs(c[1] - goal[1]), Math.abs(c[2] - goal[2]), Math.abs(c[3] - goal[3])) <= tolerance));
    for (let yy = box.y; yy < y1; yy++) for (let xx = box.x; xx < x1;) {
      const end = Math.min((xx | 63) + 1, x1), t = cel?.[(yy >> 6) * tw + (xx >> 6)];
      if (!t) { if (near[0]) bits.fill(1, yy * w + xx, yy * w + end); xx = end; continue; }
      for (let i = (yy & 63) << 6 | xx & 63, o = yy * w + xx; xx < end; xx++, i++, o++) bits[o] = near[t[i]];
    }
  }
  if (mask?.bits) for (let yy = 0; yy < mask.h; yy++) for (let xx = 0; xx < mask.w; xx++) if (!mask.bits[yy * mask.w + xx]) bits[(yy + mask.y) * w + xx + mask.x] = 0;
  if (!connected) {
    for (let yy = box.y; yy < y1; yy++) for (let i = yy * w + box.x, end = yy * w + x1; i < end; i++) if (bits[i]) {
      const b = lastOf(bits, i, end);
      run(yy, i - yy * w, b - yy * w);
      i = b;
    }
    return true;
  }
  // Take a whole run, clear it, then look for the starts of runs above and below it.
  const todo = [y * w + x];
  while (todo.length) {
    const at = todo.pop();
    if (!bits[at]) continue;
    const row = at - at % w, a = firstOf(bits, at, row), b = lastOf(bits, at, row + w);
    bits.fill(0, a, b + 1);
    run(row / w, a - row, b - row);
    for (const d of [-w, w]) {
      if (row + d < 0 || row + d >= w * h) continue;
      for (let i = a + d; i <= b + d; i++) if (bits[i]) { todo.push(i); i = lastOf(bits, i, b + d + 1); }
    }
  }
  return true;
}
/** The last 1 of the run that i is in, before `end`. Short runs by hand, long ones by the engine. */
function lastOf(bits, i, end) {
  for (const near = Math.min(end, i + 16); i + 1 < near; i++) if (!bits[i + 1]) return i;
  if (i + 1 >= end) return i;
  const gap = bits.subarray(i + 1, end).indexOf(0);
  return gap < 0 ? end - 1 : i + gap;
}
function firstOf(bits, i, start) {
  for (const near = Math.max(start, i - 16); i > near; i--) if (!bits[i - 1]) return i;
  return i === start ? i : start + bits.subarray(start, i).lastIndexOf(0) + 1;
}
/** A selection is a Mask: {x, y, w, h, bits}, its box and a 1 for each selected pixel of the box; bits is null when all are. */
export const inMask = (m, x, y) => x >= m.x && y >= m.y && x < m.x + m.w && y < m.y + m.h && (!m.bits || m.bits[(y - m.y) * m.w + x - m.x] === 1);

// ---------------------------------------------------------------- colours
export const findColour = (state, [r, g, b, a = 255]) => a ? state.colours.findIndex(c => c[0] === r && c[1] === g && c[2] === b && c[3] === a) : 0;
const colour = c => { const [r, g, b, a = 255] = c; for (const v of [r, g, b, a]) whole(v, 0, 255, 'A colour'); return [r, g, b, a]; };

/** The State in which all of these colours are in the table, and their numbers: {state, numbers}. They do not join the palette. */
export function addColours(state, list) {
  const at = new Map();
  state.colours.forEach((c, i) => { const k = c.join(); if (!at.has(k)) at.set(k, i); });
  const fresh = [], numbers = list.map(c => {
    const v = colour(c), k = v[3] ? v.join() : '0,0,0,0';
    if (!at.has(k)) { at.set(k, state.colours.length + fresh.length); fresh.push(v); }
    return at.get(k);
  });
  if (state.colours.length + fresh.length > MAX_COLOURS) refuse('colours', `Easel holds ${MAX_COLOURS.toLocaleString('en-US')} colours in one drawing.`);
  return { state: fresh.length ? { ...state, colours: [...state.colours, ...fresh] } : state, numbers };
}
/** A colour as the tools take it: a number of the table, or [r, g, b], which joins the table when it is new. {state, number} */
export function takeColour(state, c) {
  if (!Array.isArray(c)) return { state, number: whole(c, 0, state.colours.length - 1, 'The colour') };
  const r = addColours(state, [c]);
  return { state: r.state, number: r.numbers[0] };
}
/** Edit an entry: every pixel with it changes, no pixel is touched. */
export function setColour(state, n, c) {
  const v = colour(c);
  whole(n, 1, state.colours.length - 1, 'The colour');
  if (!v[3]) refuse('colour', 'An entry can’t be fully transparent. Replace the colour by transparent instead.');
  return String(v) === String(state.colours[n]) ? state : { ...state, colours: set(state.colours, n, v) };
}
const numbers = (state, list, least) => {
  const out = [...new Set(list)];
  for (const n of out) whole(n, least, state.colours.length - 1, 'The colour');
  return out;
};
/** The visible list; transparent is put first if it isn't there. */
export const setPalette = (state, list) => ({ ...state, palette: numbers(state, [0, ...list], 0) });
/** Colours that are used but not in the palette: the group "Also used". */
export const alsoUsed = state => { const p = new Set(state.palette); return [...usedColours(state)].filter(n => !p.has(n)).sort((a, b) => a - b); };

/** Shift+R: one colour for another. Both stay entries of their own. Locked layers are left alone. */
export function replaceColour(state, from, to, frames) {
  whole(from, 1, state.colours.length - 1, 'The colour'); whole(to, 0, state.colours.length - 1, 'The colour');
  const table = Uint16Array.from(state.colours, (_, i) => i === from ? to : i);
  return mapColours(state, table, frames, state.layers.flatMap((l, k) => l.lock || !to && l.lockAlpha ? [] : [k]));
}
/** "Fit to the palette": each colour outside the palette becomes the nearest one in it, no dither. */
export function fitToPalette(state) {
  const own = new Set(state.palette), goal = state.palette.filter(n => n);
  if (!goal.length) refuse('palette', 'The palette has no colours yet.');
  const table = Uint16Array.from(state.colours, (c, i) => {
    if (own.has(i)) return i;
    let best = 0, least = Infinity;
    for (const n of goal) { const p = state.colours[n], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2 + (p[3] - c[3]) ** 2; if (d < least) { least = d; best = n; } }
    return best;
  });
  return mapColours(state, table, state.frames.map((_, i) => i), state.layers.map((_, i) => i));
}
/** How many pixels are half transparent, over all layers and frames. */
export function halfTransparent(state) {
  const half = Uint8Array.from(state.colours, c => c[3] > 0 && c[3] < 255 ? 1 : 0);
  if (!some(half, v => v)) return 0;
  const each = new Map();
  let n = 0;
  for (const l of state.layers) for (const c of l.cels) if (c) for (const t of c) if (t) {
    if (!each.has(t)) { let k = 0; for (let i = 0; i < AREA; i++) k += half[t[i]]; each.set(t, k); }
    n += each.get(t);
  }
  return n;
}
/** The button beside that count: alpha from 128 on becomes full, below it clear. */
export function harden(state) {
  const gone = state.colours.map(c => c[3] > 0 && c[3] < 128), all = a => a.map((_, i) => i);
  let s = state;
  if (some(gone, v => v)) s = mapColours(s, Uint16Array.from(gone, (g, i) => g ? 0 : i), all(s.frames), all(s.layers));
  return some(state.colours, c => c[3] > 0 && c[3] < 255) ? { ...s, colours: state.colours.map(c => c[3] && c[3] < 255 ? [c[0], c[1], c[2], 255] : c) } : s;
}

export const brightness = ([r, g, b]) => r * 299 + g * 587 + b * 114;
/** "Make a ramp" from palette colours: stored from dark to bright. */
export function addRamp(state, list) {
  const r = numbers(state, list, 1);
  if (r.length < 2 || r.length > MAX_RAMP) refuse('ramp', `A ramp needs 2 to ${MAX_RAMP} colours.`);
  if (state.ramps.length >= MAX_RAMPS) refuse('ramp', `A drawing holds ${MAX_RAMPS} ramps.`);
  return { ...state, ramps: [...state.ramps, sortRamp(state, r)] };
}
export const removeRamp = (state, i) => ({ ...state, ramps: state.ramps.toSpliced(i, 1) });
export const sortRamp = (state, r) => r.slice().sort((a, b) => brightness(state.colours[a]) - brightness(state.colours[b]));
export function between(a, b, n) {
  return Array.from({ length: n }, (_, i) => [0, 1, 2].map(k => Math.round(a[k] + (b[k] - a[k]) * (i + 1) / (n + 1))).concat(255));
}

// ---------------------------------------------------------------- layers
const nextId = (list, letter) => letter + (1 + list.reduce((m, x) => Math.max(m, +(x.id.match(/^[a-z](\d{1,9})$/)?.[1] ?? 0)), 0));
const room = state => { if (state.layers.length >= MAX_LAYERS) refuse('layers', `A drawing holds up to ${MAX_LAYERS} layers.`); };

/** A new empty layer above layer `at`. Its position is at + 1. */
export function addLayer(state, at, name = null) {
  room(state);
  const id = nextId(state.layers, 'l'), l = { id, name: cleanText(name ?? `Layer ${id.slice(1)}`), show: true, lock: false, lockAlpha: false, extra: {}, cels: state.frames.map(() => null) };
  return { ...state, layers: state.layers.toSpliced(at + 1, 0, l) };
}
export function duplicateLayer(state, at) {
  room(state);
  const l = state.layers[at];
  return { ...state, layers: state.layers.toSpliced(at + 1, 0, { ...l, id: nextId(state.layers, 'l'), name: cleanText(`${l.name.slice(0, 70)} copy`) }) };
}
export function removeLayer(state, at) {
  if (state.layers.length < 2) refuse('layers', 'A drawing needs at least one layer.');
  if (state.layers[at].lock) refuse('locked', 'This layer is locked.');
  return { ...state, layers: state.layers.toSpliced(at, 1) };
}
export function moveLayer(state, from, to) {
  if (from === to) return state;
  return { ...state, layers: state.layers.toSpliced(from, 1).toSpliced(to, 0, state.layers[from]) };
}
/** new: any of name, show, lock, lockAlpha. */
export function setLayer(state, at, change) {
  const l = { ...state.layers[at], ...change };
  l.name = cleanText(l.name);
  return some(['name', 'show', 'lock', 'lockAlpha'], k => l[k] !== state.layers[at][k]) ? { ...state, layers: set(state.layers, at, l) } : state;
}
/** Put a layer on the one below it, in all frames. What is seen stays the same (half transparent pixels over others that are half
 *  transparent can differ by one step of 255, because they are rounded in another order). */
export function mergeDown(state, at) {
  if (at < 1) refuse('layers', 'There is no layer below this one.');
  const top = state.layers[at], low = state.layers[at - 1];
  if (top.lock || low.lock) refuse('locked', 'One of the two layers is locked.');
  if (!top.show || !low.show) refuse('hidden', 'One of the two layers is hidden.');
  let s = state;
  const pairs = new Map(), mixes = new Map(), tiles = new Map();
  const mix = (t, b) => {
    const k = t * 65536 + b;
    if (!mixes.has(k)) {
      const { c32 } = colourTable(s.colours), v = over(c32[t], c32[b]), r = addColours(s, [[v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24]]);
      s = r.state;
      mixes.set(k, r.numbers[0]);
    }
    return mixes.get(k);
  };
  const solid = state.colours.map(c => c[3] === 255);
  const tile = (t, b) => {
    if (!t || !b) return t || b;
    const m = tiles.get(t) ?? tiles.set(t, new Map()).get(t);
    if (!m.has(b)) {
      const n = b.slice();
      for (let i = 0; i < AREA; i++) if (t[i]) n[i] = !b[i] || solid[t[i]] ? t[i] : mix(t[i], b[i]);
      m.set(b, n);
    }
    return m.get(b);
  };
  const cels = top.cels.map((t, f) => {
    const b = low.cels[f];
    if (!t || !b) return t || b;
    const m = pairs.get(t) ?? pairs.set(t, new Map()).get(t);
    if (!m.has(b)) m.set(b, settleCel(b, t.map((x, i) => tile(x, b[i]))));
    return m.get(b);
  });
  return { ...s, layers: state.layers.toSpliced(at - 1, 2, { ...low, cels }) };
}

// ---------------------------------------------------------------- frames
const standard = ms => ms === 80 || ms === 90;
const spread = (state, map) => state.layers.map(l => ({ ...l, cels: map.map(i => i === null ? null : l.cels[i]) }));

/** A new frame after frame `at` (position at + 1): a copy of it that shares its pixels, or an empty one. */
export function addFrame(state, at, copy = true) { return insertFrames(state, at + 1, [copy ? at : null]); }
/** Copies of the chosen frames, together behind the last of them. */
export function duplicateFrames(state, chosen) { const c = [...chosen].sort((a, b) => a - b); return insertFrames(state, c.at(-1) + 1, c); }

function insertFrames(state, to, from) {
  const n = from.length;
  if (state.frames.length + n > MAX_FRAMES) refuse('frames', `A drawing holds up to ${MAX_FRAMES} frames.`);
  const pattern = state.frames.every(f => standard(f.ms)), frames = state.frames.slice(), map = state.frames.map((_, i) => i);
  from.forEach((src, k) => {
    const like = state.frames[src ?? Math.max(0, to - 1)];
    frames.splice(to + k, 0, { id: nextId(frames, 'f'), ms: pattern ? PATTERN[(to + k) % 3] : like.ms, extra: src === null ? {} : like.extra });
    map.splice(to + k, 0, src);
  });
  const tags = state.tags.map(t => to > t.from && to <= t.to ? { ...t, to: t.to + n } : to <= t.from ? { ...t, from: t.from + n, to: t.to + n } : t);
  return { ...state, frames, layers: spread(state, map), tags };
}

/** Remove frames. A tag gets shorter; without any frame left it goes too. */
export function removeFrames(state, chosen) {
  const out = new Set(chosen), map = state.frames.map((_, i) => i).filter(i => !out.has(i));
  if (!map.length) refuse('frames', 'A drawing needs at least one frame.');
  const tags = state.tags.flatMap(t => { const left = map.flatMap((i, n) => i >= t.from && i <= t.to ? [n] : []); return left.length ? [{ ...t, from: left[0], to: left.at(-1) }] : []; });
  return { ...state, frames: map.map(i => state.frames[i]), layers: spread(state, map), tags };
}

/** Move the chosen frames, in their order, in front of the frame that is at position `to` now (to = number of frames: to the end).
 *  A tag stays with its frames: frames dropped inside it join, frames that leave it are outside. */
export function moveFrames(state, chosen, to) {
  const mine = [...new Set(chosen)].sort((a, b) => a - b), out = new Set(mine), before = [], after = [];
  state.frames.forEach((_, i) => { if (!out.has(i)) (i < to ? before : after).push(i); });
  const map = [...before, ...mine, ...after];
  if (map.every((v, i) => v === i)) return state;
  const at = map.reduce((m, v, i) => { m[v] = i; return m; }, []);
  const tags = state.tags.map(t => {
    const all = state.frames.flatMap((_, i) => i >= t.from && i <= t.to ? [i] : []), stayed = all.filter(i => !out.has(i)), places = (stayed.length ? stayed : all).map(i => at[i]);
    let from = Math.min(...places), end = Math.max(...places);
    while (all.includes(map[from - 1])) from--;
    while (all.includes(map[end + 1])) end++;
    return { ...t, from, to: end };
  }).sort((a, b) => a.from - b.from);
  if (some(tags, (t, i) => i && t.from <= tags[i - 1].to)) refuse('tags', 'Tags can’t lie inside each other. Please drop the frames outside of the other tag.');
  return { ...state, frames: map.map(i => state.frames[i]), layers: spread(state, map), tags };
}

/** The same duration for the chosen frames: 10 to 10,000 ms in steps of 10. */
export function setDuration(state, chosen, ms) {
  const v = Math.min(MAX_MS, Math.max(10, Math.round(ms / 10) * 10));
  return times(state, chosen, () => v);
}
/** "Frames a second": steps of 10 ms that stay exact over time; 12 gives 80, 80, 90. */
export function setRate(state, chosen, fps) {
  if (!(fps >= 0.1 && fps <= 100)) refuse('value', 'Frames a second must be from 0.1 to 100.');
  const at = k => Math.floor(k * 100 / fps + 1e-9);
  return times(state, chosen, k => Math.max(10, (at(k + 1) - at(k)) * 10));
}
function times(state, chosen, of) {
  const order = [...new Set(chosen)].sort((a, b) => a - b), ms = new Map(order.map((f, k) => [f, of(k)]));
  return some(state.frames, (f, i) => ms.has(i) && ms.get(i) !== f.ms) ? { ...state, frames: state.frames.map((f, i) => ms.has(i) ? { ...f, ms: ms.get(i) } : f) } : state;
}

// ---------------------------------------------------------------- tags
const tagged = (state, tags) => {
  for (const t of tags) { whole(t.from, 0, state.frames.length - 1, 'The first frame'); whole(t.to, t.from, state.frames.length - 1, 'The last frame'); whole(t.colour, 0, 7, 'The colour of a tag'); if (!PLAYS.includes(t.play)) refuse('value', 'A tag plays forward, backward or there and back.'); }
  tags.sort((a, b) => a.from - b.from);
  if (some(tags, (t, i) => i && t.from <= tags[i - 1].to)) refuse('tags', 'Tags can’t overlap.');
  return { ...state, tags };
};
export const addTag = (state, { name, colour = 0, from, to, play = 'forward' }) => tagged(state, [...state.tags, { name: cleanText(name), colour, from, to, play, extra: {} }]);
export const setTag = (state, i, change) => tagged(state, state.tags.map((t, k) => k === i ? { ...t, ...change, name: cleanText(change.name ?? t.name) } : t));
export const removeTag = (state, i) => ({ ...state, tags: state.tags.toSpliced(i, 1) });
/** The frames in the order they play, once through. tag: a position in state.tags, or null for all frames forward. */
export function playOrder(state, tag = null) {
  const { from, to, play } = tag === null ? { from: 0, to: state.frames.length - 1, play: 'forward' } : state.tags[tag];
  const up = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return play === 'backward' ? up.reverse() : play === 'pingpong' ? [...up, ...up.slice(1, -1).reverse()] : up;
}

// ---------------------------------------------------------------- memory
/** Counts things that are shared: each counts once, however often it is used. */
class Shared {
  constructor() { this.n = new Map(); this.bytes = 0; }
  add(x) { const k = this.n.get(x); this.n.set(x, (k ?? 0) + 1); if (!k) this.bytes += x.byteLength; }
  drop(x) { const k = this.n.get(x) - 1; if (k) this.n.set(x, k); else { this.n.delete(x); this.bytes -= x.byteLength; } }
}
/** How often each cel is used more (or less) in State b than in a: {n: Map, a, b: the cels of the layers that differ}. Layers that are
 *  the same in both are not looked into. */
function celChanges(a, b) {
  const la = a ? a.layers.map(l => l.cels) : [], lb = b.layers.map(l => l.cels), inA = new Set(la), inB = new Set(lb);
  const n = new Map(), out = { n, a: new Set(), b: new Set() };
  const count = (lists, other, by, seen) => { for (const list of lists) if (!other.has(list)) for (const c of list) if (c) { seen.add(c); n.set(c, (n.get(c) ?? 0) + by); } };
  count(la, inB, -1, out.a); count(lb, inA, 1, out.b);
  for (const list of inA) if (inB.has(list)) {                 // a duplicated layer: the same list, used once more
    const d = lb.filter(x => x === list).length - la.filter(x => x === list).length;
    if (d) for (const c of list) if (c) n.set(c, (n.get(c) ?? 0) + d);
  }
  return out;
}

// ---------------------------------------------------------------- the editor
export const UNDO_BYTES = 128 << 20, UNDO_STEPS = 1000;

export class Editor {
  constructor({ state, settings, info }, { undoBytes = UNDO_BYTES, undoSteps = UNDO_STEPS, maxTiles = MAX_TILES } = {}) {
    Object.assign(this, { state, settings, info, undoBytes, undoSteps, maxTiles });
    this.layer = state.layers.length - 1;
    this.frame = 0;
    this.chosen = [0];                // the chosen frames, always with the current one, sorted
    this.selection = null;            // a Mask, see select.js
    this.float = null;                // lifted pixels (select.js)
    this.work = null;                 // a stroke or shape that is being drawn (strokes.js)
    this.last = null;                 // where the last pencil stroke ended, for Shift+click
    this.saved = state;
    this.steps = [];
    this.at = 0;                      // steps before this one are done, those from it on are undone
    this.listeners = new Set();
    this.held = new Shared();         // tiles and masks that the steps keep
    this.tiles = new Shared();        // tiles of the State
    this.count(null, state);
  }

  /** What is to be seen: the State with the stroke or the floating pixels in it. */
  get shown() { return this.work?.state ?? this.float?.shown ?? this.state; }
  get dirty() { return this.state !== this.saved || !!this.work || !!this.float?.changes; }
  markSaved(state = this.state) { this.saved = state; this.tell('saved'); }
  get tileCount() { return this.tiles.n.size; }
  get nearlyFull() { return this.tileCount >= Math.floor(this.maxTiles * 0.8); }

  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  tell(what) { for (const f of this.listeners) f(what, this); }

  count(a, b) {
    for (const [c, n] of celChanges(a, b).n) if (n) for (const t of c) if (t) for (let i = Math.abs(n); i; i--) n > 0 ? this.tiles.add(t) : this.tiles.drop(t);
  }
  view() { return { layer: this.layer, frame: this.frame, chosen: this.chosen, selection: this.selection }; }
  look(v) {
    this.layer = Math.min(v.layer, this.state.layers.length - 1);
    this.frame = Math.min(v.frame, this.state.frames.length - 1);
    this.chosen = v.chosen.includes(this.frame) && v.chosen.every(f => f < this.state.frames.length) ? v.chosen : [this.frame];
    this.selection = v.selection;
  }

  /** Finish what is in the air: a stroke ends, floating pixels are put down. Everything that changes the drawing does this first. */
  settle() { this.work?.end(); this.float?.putDown(); }

  change(label, make, view = {}, grows = false) {
    this.settle();
    if (grows && this.nearlyFull) refuse('memory', 'This drawing is nearly as large as Easel can hold. New frames and layers are off; drawing and saving go on.');
    return this.commit(label, make(this.state), view);
  }

  /** As change(), for a State that is ready; nothing may be in the air. `from`: the view before the action, when it is not the present one. */
  commit(label, next, view = {}, from = this.view()) {
    const before = this.state;
    if (next === before) { this.look({ ...this.view(), ...view }); this.tell('view'); return false; }
    this.count(before, next);
    if (this.tileCount > this.maxTiles) {
      this.count(next, before);
      refuse('memory', 'This drawing is as large as Easel can hold, so this was not done. Saving works as always.');
    }
    this.state = next;
    const moved = next.frames.length !== before.frames.length || some(next.frames, (f, i) => f.id !== before.frames[i].id);
    const now = { ...this.view(), ...view };
    this.look(moved && !view.chosen ? { ...now, chosen: [now.frame] } : now);
    const step = { label, before, after: next, from, to: this.view(), keeps: null };
    step.keeps = this.keeps(step);
    for (const s of this.steps.splice(this.at)) for (const x of s.keeps) this.held.drop(x);
    this.steps.push(step);
    for (const x of step.keeps) this.held.add(x);
    while (this.steps.length > 1 && (this.steps.length > this.undoSteps || this.held.bytes > this.undoBytes)) for (const x of this.steps.shift().keeps) this.held.drop(x);
    this.at = this.steps.length;
    this.tell('change');
    return true;
  }

  /** What a step keeps alive: the tiles on one side only, and the selections before and after. */
  keeps({ before, after, from, to }) {
    const cels = celChanges(before, after), a = new Set(), b = new Set();
    for (const c of cels.a) if (!cels.b.has(c)) for (const t of c) if (t) a.add(t);
    for (const c of cels.b) if (!cels.a.has(c)) for (const t of c) if (t) b.add(t);
    const out = [...a].filter(t => !b.has(t)).concat([...b].filter(t => !a.has(t)));
    for (const s of new Set([from.selection, to.selection])) if (s?.bits) out.push(s.bits);
    return out;
  }

  get canUndo() { return this.at > 0 || !!this.work || !!this.float; }
  get canRedo() { return this.at < this.steps.length && !this.work && !this.float; }
  /** Back one step, to the layer and frame where it happened. A stroke that is being drawn is put back first. Floating pixels are taken
   *  back as the step they would be when put down, so redo brings them again, put down. Returns the step's label. */
  undo() {
    if (this.work) { this.work.cancel(); return 'Stroke'; }
    if (this.float) return this.undoFloat();
    if (!this.at) return null;
    const s = this.steps[--this.at];
    this.go(s.before, s.from);
    return s.label;
  }
  undoFloat() {
    const f = this.float;
    if (f.shown === f.base) { f.cancel(); return f.label; }
    try { f.putDown(); } catch (e) {
      if (!(e instanceof Refused)) throw e;
      this.tell('view');
      refuse(e.code, `“${f.label}” was taken back. It can’t be brought again: this drawing is as large as Easel can hold.`);
    }
    return this.undo();
  }
  redo() {
    if (!this.canRedo) return null;
    const s = this.steps[this.at++];
    this.go(s.after, s.to);
    return s.label;
  }
  go(state, view) {
    this.count(this.state, state);
    this.state = state;
    this.look(view);
    this.last = null;
    this.tell('change');
  }

  goFrame(f) { this.settle(); this.frame = Math.max(0, Math.min(this.state.frames.length - 1, f)); this.chosen = [this.frame]; this.tell('view'); }
  goLayer(l) { this.settle(); this.layer = Math.max(0, Math.min(this.state.layers.length - 1, l)); this.tell('view'); }
  choose(frames) { this.settle(); this.chosen = [...new Set([...frames, this.frame])].filter(f => f >= 0 && f < this.state.frames.length).sort((a, b) => a - b); this.tell('view'); }
  /** mirror: {on, x, y}, grid: {show, size}. Kept in the drawing with the next save, but no step and no "not saved" dot. */
  set(change) { this.settings = { ...this.settings, ...change }; this.tell('view'); }

  /** Why nothing can be drawn on the current layer: null, or Refused. */
  blocked(moves = false) {
    const l = this.state.layers[this.layer];
    return l.lock ? new Refused('locked', `The layer “${l.name}” is locked.`) : !l.show ? new Refused('hidden', `The layer “${l.name}” is hidden.`)
      : moves && l.lockAlpha ? new Refused('lockAlpha', `The transparent pixels of “${l.name}” are locked, so its pixels can’t be moved or cleared.`) : null;
  }
}
