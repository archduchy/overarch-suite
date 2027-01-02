// Selecting, lifting, moving, flipping, turning, copy and paste. Needs model.js.
//
// A selection (Mask) is {x, y, w, h, bits}: its box and a 1 for each selected pixel, or bits null when the whole box is selected.
// Selecting is not a step of its own: undo brings back the selection that belonged to the step.
import { AREA, MAX_COLOURS, MAX_SIDE, Refused, addColours, readArea, region, settleCel, withCels } from './model.js';

// ---------------------------------------------------------------- masks
/** A mask out of full-canvas bits, as small as it can be; null when nothing is in it. */
function tight(bits, W, H, ox = 0, oy = 0) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (bits[i]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  if (!n) return null;
  const w = x1 - x0 + 1, h = y1 - y0 + 1, out = n === w * h ? null : new Uint8Array(w * h);
  if (out) for (let y = 0; y < h; y++) out.set(bits.subarray((y + y0) * W + x0, (y + y0) * W + x0 + w), y * w);
  return { x: x0 + ox, y: y0 + oy, w, h, bits: out };
}
/** The part of a mask that lies on a canvas of W x H. */
export function clipMask(m, W, H) {
  const x0 = Math.max(0, m.x), y0 = Math.max(0, m.y), x1 = Math.min(W, m.x + m.w), y1 = Math.min(H, m.y + m.h), w = x1 - x0, h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  if (w === m.w && h === m.h) return m;
  if (!m.bits) return { x: x0, y: y0, w, h, bits: null };
  const bits = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) { const at = (y + y0 - m.y) * m.w + x0 - m.x; bits.set(m.bits.subarray(at, at + w), y * w); }
  return tight(bits, w, h, x0, y0);
}
/** mode: 'new', 'add' (Shift) or 'take' (Ctrl+Shift). */
export function combine(a, b, mode) {
  if (mode === 'new' || !a) return mode === 'take' ? null : b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.max(a.x + a.w, b.x + b.w) - x, h = Math.max(a.y + a.h, b.y + b.h) - y, bits = new Uint8Array(w * h);
  for (const [m, v] of [[a, 1], [b, mode === 'take' ? 0 : 1]]) for (let j = 0; j < m.h; j++) {
    const at = (m.y + j - y) * w + m.x - x;
    if (!m.bits) bits.fill(v, at, at + m.w);
    else for (let i = 0; i < m.w; i++) if (m.bits[j * m.w + i]) bits[at + i] = v;
  }
  return tight(bits, w, h, x, y);
}

const choose = (ed, mask) => { ed.selection = mask; ed.tell('view'); return mask; };
/** Drag from one corner to the other, both included. */
export function selectRect(ed, x0, y0, x1, y1, mode = 'new') {
  ed.settle();
  const m = clipMask({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0) + 1, h: Math.abs(y1 - y0) + 1, bits: null }, ed.state.w, ed.state.h);
  return choose(ed, combine(ed.selection, m, mode));
}
/** The same-colour select; options as for the fill. */
export function selectSame(ed, x, y, { tolerance = 0, connected = true, all = false, mode = 'new' } = {}) {
  ed.settle();
  const { w, h } = ed.state, bits = new Uint8Array(w * h);
  region(ed.state, ed.frame, all ? null : ed.layer, x, y, (row, a, b) => bits.fill(1, row * w + a, row * w + b + 1), { tolerance, connected });
  return choose(ed, combine(ed.selection, tight(bits, w, h), mode));
}
export function selectAll(ed) { ed.settle(); return choose(ed, { x: 0, y: 0, w: ed.state.w, h: ed.state.h, bits: null }); }
export function selectNone(ed) { ed.settle(); return choose(ed, null); }

// ---------------------------------------------------------------- changing cels
/** For each of these frames: let write(tile for an index, cel) change a copy of its cel. Frames that share a cel go on sharing it. */
function eachCel(state, layer, frames, write) {
  const done = new Map();
  return withCels(state, frames.map(f => {
    const before = state.layers[layer].cels[f];
    if (!done.has(before)) {
      const cel = before ? before.slice() : Array(state.tw * state.th).fill(null), own = new Set();
      write(i => { if (!own.has(i)) { cel[i] = cel[i] ? cel[i].slice() : new Uint16Array(AREA); own.add(i); } return cel[i]; }, cel, f);
      done.set(before, settleCel(before, cel));
    }
    return [layer, f, done.get(before)];
  }));
}
/** The selected pixels become transparent. */
function clearArea(state, layer, frames, mask) {
  return eachCel(state, layer, frames, (tile, cel) => {
    for (let y = mask.y; y < mask.y + mask.h; y++) for (let x = mask.x; x < mask.x + mask.w;) {
      const i = (y >> 6) * state.tw + (x >> 6), end = Math.min((x | 63) + 1, mask.x + mask.w);
      if (!cel[i]) { x = end; continue; }
      const t = tile(i);
      let at = (y & 63) << 6 | x & 63;
      if (!mask.bits) { t.fill(0, at, at + end - x); x = end; } else for (; x < end; x++, at++) if (mask.bits[(y - mask.y) * mask.w + x - mask.x]) t[at] = 0;
    }
  });
}
const wholeCanvas = s => ({ x: 0, y: 0, w: s.w, h: s.h, bits: null });

// ---------------------------------------------------------------- floating pixels
/** Lifted or pasted pixels. They belong to the drawing only after putDown(); ed.shown has them in it all the time. */
class Float {
  constructor(ed, { label, mask, parts, hole, whole = false, changes }) {
    Object.assign(this, { ed, label, x: mask.x, y: mask.y, w: mask.w, h: mask.h, bits: mask.bits, parts, hole, whole, changes, base: ed.state, from: ed.view(), cache: null });
    ed.float = this;
    ed.tell('view');
  }
  /** The selection as it lies now; it may reach beyond the canvas. null when the whole layer is moved. */
  get mask() { return this.whole ? null : { x: this.x, y: this.y, w: this.w, h: this.h, bits: this.bits }; }

  /** The State with the pixels put down where they are. Transparent ones cover nothing. */
  get shown() {
    if (this.cache) return this.cache;
    const s = this.hole, { layer } = this.from, keepClear = s.layers[layer].lockAlpha, list = [], done = new Map();
    for (const { frame, px } of this.parts) {
      const under = s.layers[layer].cels[frame], key = done.get(px) ?? done.set(px, new Map()).get(px);
      if (!key.has(under)) {
        const one = eachCel(s, layer, [frame], (tile, cel) => {
          for (let y = Math.max(0, this.y); y < Math.min(s.h, this.y + this.h); y++) for (let x = Math.max(0, this.x); x < Math.min(s.w, this.x + this.w);) {
            const i = (y >> 6) * s.tw + (x >> 6), end = Math.min((x | 63) + 1, s.w, this.x + this.w);
            let t = null;
            for (let p = (y - this.y) * this.w + x - this.x, at = (y & 63) << 6 | x & 63; x < end; x++, p++, at++) {
              const v = px[p];
              if (v && (!keepClear || cel[i]?.[at])) (t ??= tile(i))[at] = v;
            }
          }
        });
        const cel = one.layers[layer].cels[frame];
        key.set(under, cel ? settleCel(this.base.layers[layer].cels[frame], cel) : null);
      }
      list.push([layer, frame, key.get(under)]);
    }
    const next = withCels(s, list);
    // All pixels back in their old place: that is the State from before, so there is no step.
    return this.cache = list.every(([l, f, c]) => this.base.layers[l].cels[f] === c) ? this.base : next;
  }

  moved() { this.cache = null; this.changes = true; this.ed.tell('float'); return this; }
  moveTo(x, y) { if (x === this.x && y === this.y) return this; this.x = x; this.y = y; return this.moved(); }
  moveBy(dx, dy) { return this.moveTo(this.x + dx, this.y + dy); }

  /** Give every pixel of the box a new place: to(x, y) is where it goes in a box of w x h. */
  turnTo(w, h, to) {
    const { w: W, h: H } = this, place = a => {
      const out = new a.constructor(a.length);
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (a[i]) out[to(x, y)] = a[i];
      return out;
    }, done = new Map();
    this.parts = this.parts.map(p => { if (!done.has(p.px)) done.set(p.px, place(p.px)); return { ...p, px: done.get(p.px) }; });
    if (this.bits) this.bits = place(this.bits);
    // Half pixels are cut towards zero, so four turns end exactly where they began.
    this.x += Math.trunc((W - w) / 2); this.y += Math.trunc((H - h) / 2);
    this.w = w; this.h = h;
    return this.moved();
  }
  /** axis 'x': sideways, 'y': upside down. */
  flip(axis) { const { w, h } = this; return this.turnTo(w, h, axis === 'x' ? (x, y) => y * w + w - 1 - x : (x, y) => (h - 1 - y) * w + x); }
  /** quarters clockwise: 1, 2 or 3. */
  turn(quarters) {
    const { w, h } = this, q = (quarters % 4 + 4) % 4;
    return q === 1 ? this.turnTo(h, w, (x, y) => x * h + h - 1 - y) : q === 2 ? this.turnTo(w, h, (x, y) => (h - 1 - y) * w + w - 1 - x)
      : q === 3 ? this.turnTo(h, w, (x, y) => (w - 1 - x) * h + y) : this;
  }

  /** Enter, a click outside, another tool, saving: the pixels join the layer, as one step. */
  putDown() {
    const { ed, shown } = this, m = this.mask;
    ed.float = null;
    return ed.commit(this.label, shown, { selection: m && clipMask(m, ed.state.w, ed.state.h) }, this.from);
  }
  /** Esc: everything as it was before the lifting. */
  cancel() { this.ed.float = null; this.ed.tell('view'); }
  /** Delete: the lifted pixels are gone. */
  remove() { const { ed } = this; ed.float = null; return ed.commit('Clear', this.changesHole() ? this.hole : this.base, { selection: null }, this.from); }
  changesHole() { return this.label !== 'Paste' && this.hole !== this.base; }
}

/** Lift the selected pixels (without a selection: the whole layer) in all chosen frames. copy: what is there stays. Returns the Float. */
export function lift(ed, { copy = false, label = copy ? 'Move a copy' : 'Move' } = {}) {
  ed.settle();
  const why = ed.blocked(!copy);
  if (why) throw why;
  const s = ed.state, mask = ed.selection ?? wholeCanvas(s), read = new Map();
  const parts = ed.chosen.map(frame => {
    const cel = s.layers[ed.layer].cels[frame];
    if (!read.has(cel)) {
      const px = readArea(s, ed.layer, frame, mask.x, mask.y, mask.w, mask.h);
      if (mask.bits) for (let i = 0; i < px.length; i++) if (!mask.bits[i]) px[i] = 0;
      read.set(cel, px);
    }
    return { frame, px: read.get(cel) };
  });
  return new Float(ed, { label, mask, parts, hole: copy ? s : clearArea(s, ed.layer, ed.chosen, mask), whole: !ed.selection, changes: false });
}
/** Arrow keys: 1 pixel, with Shift 8. Lifts first when nothing floats yet. */
export const nudge = (ed, dx, dy) => (ed.float ?? lift(ed)).moveBy(dx, dy);

/** Delete. Floating pixels go; else the selected ones (without a selection: the whole layer) in all chosen frames. */
export function clear(ed) {
  if (ed.float) return ed.float.remove();
  const why = ed.blocked(true);
  if (why) throw why;
  return ed.change('Clear', s => clearArea(s, ed.layer, ed.chosen, ed.selection ?? wholeCanvas(s)));
}
/** Flip what floats, else the selection, else the whole layer, in all chosen frames. */
export function flip(ed, axis) { if (ed.float) return !!ed.float.flip(axis); return lift(ed, { label: axis === 'x' ? 'Flip sideways' : 'Flip upside down' }).flip(axis).putDown(); }
/** Turn by 90 degrees: quarters 1 is clockwise, 3 the other way. What ends outside of the canvas is cut off when it is put down. */
export function turn(ed, quarters = 1) { if (ed.float) return !!ed.float.turn(quarters); return lift(ed, { label: 'Turn' }).turn(quarters).putDown(); }

// ---------------------------------------------------------------- copy and paste
/** A Clip: {x, y, w, h, px: colour numbers, bits, colours: the table they belong to}. Of the current frame only. */
export function copy(ed) {
  const f = ed.float, s = ed.state;
  if (f) { const px = f.parts.find(p => p.frame === ed.frame).px; return { x: f.x, y: f.y, w: f.w, h: f.h, px: px.slice(), bits: f.bits, colours: f.hole.colours }; }
  const m = ed.selection ?? wholeCanvas(s), px = readArea(s, ed.layer, ed.frame, m.x, m.y, m.w, m.h);
  if (m.bits) for (let i = 0; i < px.length; i++) if (!m.bits[i]) px[i] = 0;
  return { x: m.x, y: m.y, w: m.w, h: m.h, px, bits: m.bits, colours: s.colours };
}
export function cut(ed) { const c = copy(ed); clear(ed); return c; }
/** A Clip as a picture for the clipboard of Windows: {w, h, data: RGBA}. */
export function clipToPicture({ w, h, px, colours }) {
  const data = new Uint8ClampedArray(w * h * 4);
  px.forEach((n, i) => { if (n) data.set(colours[n], i * 4); });
  return { w, h, data };
}
/** A picture from elsewhere as a Clip; its colours come along. */
export function clipFromPicture({ w, h, data }) {
  if (w > MAX_SIDE || h > MAX_SIDE) throw new Refused('size', `Easel draws up to ${MAX_SIDE} x ${MAX_SIDE}.`, { size: [w, h] });
  const colours = [[0, 0, 0, 0]], at = new Map(), px = new Uint16Array(w * h);
  for (let i = 0; i < px.length; i++) {
    const [r, g, b, a] = data.subarray(i * 4, i * 4 + 4);
    if (!a) continue;
    const k = ((a << 24 | b << 16 | g << 8 | r) >>> 0);
    if (!at.has(k)) { if (colours.length >= MAX_COLOURS) throw new Refused('colours', 'This picture has too many colours to be pasted.'); at.set(k, colours.length); colours.push([r, g, b, a]); }
    px[i] = at.get(k);
  }
  return { x: null, y: null, w, h, px, bits: null, colours };
}
/** Paste as floating pixels: where they came from, or in the middle when that is not on this canvas. New colours join the table when
 *  it is put down. */
export function paste(ed, clip) {
  ed.settle();
  const why = ed.blocked();
  if (why) throw why;
  const s = ed.state, used = [...new Set(clip.px)].filter(n => n);
  let state = s, px = clip.px;
  if (clip.colours !== s.colours) {
    const fits = n => s.colours[n] && String(s.colours[n]) === String(clip.colours[n]), strange = used.filter(n => !fits(n));
    const r = addColours(s, strange.map(n => clip.colours[n])), table = new Map(strange.map((n, i) => [n, r.numbers[i]]));
    state = r.state;
    px = clip.px.map(n => table.get(n) ?? n);
  }
  const there = clip.x !== null && clip.x < s.w && clip.y < s.h && clip.x + clip.w > 0 && clip.y + clip.h > 0;
  const mask = { x: there ? clip.x : s.w - clip.w >> 1, y: there ? clip.y : s.h - clip.h >> 1, w: clip.w, h: clip.h, bits: clip.bits };
  return new Float(ed, { label: 'Paste', mask, parts: [{ frame: ed.frame, px }], hole: state, changes: true });
}
