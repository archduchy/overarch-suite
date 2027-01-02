// Drawing on the current layer: pencil, eraser, shade, line, rectangle, ellipse, fill. Needs model.js.
//
// A stroke or shape works on copies of the tiles it touches, and always from the pixels as they were before it. So a pixel that
// is passed twice changes once, and a shape can be drawn again for every move of the pointer.
import { AREA, Refused, region, settleCel, sortRamp, takeColour, tileArea, withCels } from './model.js';

const EMPTY = new Uint16Array(AREA);

// ---------------------------------------------------------------- geometry
/** The pixels of a line from a to b, both ends included: [[x, y]]. */
export function linePoints(x0, y0, x1, y1) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0), n = Math.max(dx, dy), out = [];
  for (let i = 0; i <= n; i++) out.push(n ? [x0 + sx * Math.floor((2 * i * dx + n) / (2 * n)), y0 + sy * Math.floor((2 * i * dy + n) / (2 * n))] : [x0, y0]);
  return out;
}

/** Shift with the line: the end that gives 0, 45 or 90 degrees or even steps of 1:2 or 2:1, whichever is nearest. */
export function snapLine(x0, y0, x1, y1) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), long = Math.max(dx, dy), slope = long ? Math.min(dx, dy) / long : 0;
  let a = long, b = 0;
  if (slope >= Math.tan((Math.PI / 4 + Math.atan(0.5)) / 2)) b = long;                      // nearer to 45 degrees than to 1:2
  else if (slope >= Math.tan(Math.atan(0.5) / 2)) { a = long % 2 ? long : long + 1; b = (a - 1) / 2; }           // pairs of two: 2 x rows
  const [w, h] = dx >= dy ? [a, b] : [b, a];
  return [x0 + (Math.sign(x1 - x0) || 1) * w, y0 + (Math.sign(y1 - y0) || 1) * h];
}

/** The box between two corners: {x, y, w, h}. square: equal sides. middle: the first point is its middle. */
export function boxOf(x0, y0, x1, y1, { square = false, middle = false } = {}) {
  let dx = x1 - x0, dy = y1 - y0;
  if (square) { const n = Math.max(Math.abs(dx), Math.abs(dy)); dx = (Math.sign(dx) || 1) * n; dy = (Math.sign(dy) || 1) * n; }
  const [ax, ay] = middle ? [x0 - dx, y0 - dy] : [x0, y0], bx = x0 + dx, by = y0 + dy;
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx) + 1, h: Math.abs(ay - by) + 1 };
}

/** For each row of an ellipse in a box of w x h: how many pixels are free on each side. It always touches all four sides. */
export function ellipseRows(w, h) {
  return Array.from({ length: h }, (_, j) => {
    const y = 2 * j - h + 1, fits = x => x * x * h * h + y * y * w * w <= w * w * h * h - 2 * w * h;
    if (Math.abs(y) <= 1) return 0;
    let x = w - 1;
    const root = Math.sqrt(Math.max(0, w * w - 2 * w / h - y * y * w * w / (h * h)));
    x = Math.min(x, Math.floor(root) + 2);
    if ((x ^ w - 1) & 1) x--;
    while (x > 1 && !fits(x)) x -= 2;
    return (w - 1 - Math.max(x, w - 1 & 1)) / 2;
  });
}

/** The rows of a brush: [dy, first dx, last dx]. Even sizes lie up and left of the pointer. */
export function brushRows(size, round = false) {
  const d = -(size >> 1), free = round && size > 1 ? roundRows(size) : Array(size).fill(0);
  return free.map((f, j) => [d + j, d + f, d + size - 1 - f]);
}
const roundRows = n => Array.from({ length: n }, (_, j) => { let i = 0; while ((2 * i - n + 1) ** 2 + (2 * j - n + 1) ** 2 > n * n - 2) i++; return i; });

// ---------------------------------------------------------------- what all tools share
class Work {
  /** colours: what will be put down. New ones belong to this step; their numbers are in this.numbers. */
  constructor(ed, label, colours, { mirror = true } = {}) {
    ed.settle();
    const why = ed.blocked();
    if (why) throw why;
    this.numbers = [];
    let s = ed.state;
    for (const c of colours) { const r = takeColour(s, c); s = r.state; this.numbers.push(r.number); }
    const l = s.layers[ed.layer];
    Object.assign(this, { ed, label, base: s, from: ed.view(), before: l.cels[ed.frame], w: s.w, h: s.h, tw: s.tw, mask: ed.selection, keepClear: l.lockAlpha });
    this.cel = this.before ? this.before.slice() : Array(s.tw * s.th).fill(null);
    this.own = new Uint8Array(this.cel.length);
    this.state = { ...s, layers: s.layers.with(ed.layer, { ...l, cels: l.cels.with(ed.frame, this.cel) }) };   // drawn into, as long as it is in the air
    const m = ed.settings.mirror;
    this.mx = mirror && (m.on === 'x' || m.on === 'both') ? m.x : null;
    this.my = mirror && (m.on === 'y' || m.on === 'both') ? m.y : null;
    this.boxes = new Map();           // for each tile what changed in it since the last look: [x0, y0, x1, y1]
    this.n = 0;                       // the colour number that is put down, or
    this.table = null;                // for shade: the new number for each old one
    ed.work = this;
  }

  old(i) { return this.before?.[i] ?? EMPTY; }
  tile(i) { if (!this.own[i]) { this.cel[i] = this.cel[i] ? this.cel[i].slice() : new Uint16Array(AREA); this.own[i] = 1; } return this.cel[i]; }

  touch(i, x0, y0, x1, y1) {
    const b = this.boxes.get(i);
    if (!b) this.boxes.set(i, [x0, y0, x1, y1]);
    else { if (x0 < b[0]) b[0] = x0; if (y0 < b[1]) b[1] = y0; if (x1 > b[2]) b[2] = x1; if (y1 > b[3]) b[3] = y1; }
  }
  /** What changed since the last call, [{x, y, w, h}], at most one area for each tile: what the screen has to draw again. */
  takeAreas() {
    const out = Array.from(this.boxes.values(), ([x0, y0, x1, y1]) => ({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }));
    this.boxes.clear();
    return out;
  }

  /** The pixels x0 to x1 of row y. Everything that is drawn comes through here: canvas, selection and locked pixels are kept. */
  row(y, x0, x1) {
    const m = this.mask, { n, table, keepClear } = this;
    let lo = 0, hi = this.w - 1;
    if (m) { if (y < m.y || y >= m.y + m.h) return; lo = m.x; hi = m.x + m.w - 1; }
    if (x0 < lo) x0 = lo;
    if (x1 > hi) x1 = hi;
    if (x0 > x1 || y < 0 || y >= this.h) return;
    const bits = m?.bits, free = bits ? (y - m.y) * m.w - m.x : 0;
    for (let x = x0; x <= x1;) {
      const i = (y >> 6) * this.tw + (x >> 6), end = Math.min(x | 63, x1);
      if (!this.before?.[i] && (table || keepClear || !n && !this.own[i])) { x = end + 1; continue; }     // nothing there that could change
      const was = this.old(i), t = this.tile(i);
      this.touch(i, x, y, end, y);
      let at = (y & 63) << 6 | x & 63;
      if (!bits && !table && !keepClear) { t.fill(n, at, at + end - x + 1); x = end + 1; continue; }
      for (; x <= end; x++, at++) {
        if (bits && !bits[free + x]) continue;
        const v = table ? table[was[at]] : n;
        if (!keepClear || v && was[at]) t[at] = v;
      }
    }
  }
  /** A row and its mirror images. */
  rows(y, x0, x1) {
    const { mx, my } = this;
    this.row(y, x0, x1);
    if (mx !== null) this.row(y, mx - x1, mx - x0);
    if (my !== null) { this.row(my - y, x0, x1); if (mx !== null) this.row(my - y, mx - x1, mx - x0); }
  }
  /** Put one pixel back to what was there before. */
  back(x, y) {
    const i = (y >> 6) * this.tw + (x >> 6), at = (y & 63) << 6 | x & 63;
    if (!this.own[i]) return;
    this.cel[i][at] = this.old(i)[at];
    this.touch(i, x, y, x, y);
  }
  /** Put everything back; the next drawing starts from the pixels as they were. */
  clear() {
    for (let i = 0; i < this.cel.length; i++) if (this.own[i]) {
      this.cel[i].set(this.old(i));
      const { x, y, w, h } = tileArea(this, i);
      this.touch(i, x, y, x + w - 1, y + h - 1);
    }
  }

  cancel() { this.ed.work = null; this.ed.tell('view'); }
  /** Make one step of it. Returns false when no pixel is different. */
  end() {
    const { ed } = this, cel = settleCel(this.before, this.cel);
    ed.work = null;
    return ed.commit(this.label, cel === this.before ? ed.state : withCels(this.base, [[this.from.layer, this.from.frame, cel]]), {}, this.from);
  }
}

// ---------------------------------------------------------------- pencil, eraser, shade
/** Begin a stroke at x, y. It is drawn at once and shown by ed.shown; go on with .to(), finish with .end() or .cancel().
 *  tool: 'pencil', 'eraser' or 'shade'. colour: a number or [r, g, b]; 0 erases. size 1 to 32, round. perfect: for size 1 only.
 *  ramp: colour numbers, and lighter: true or false, for shade. join: Shift+click, a line from where the last stroke ended. */
export class Stroke extends Work {
  constructor(ed, x, y, { tool = 'pencil', colour = 0, size = 1, round = false, perfect = true, ramp = null, lighter = true, join = false } = {}) {
    if (tool === 'shade' && !(ramp?.length > 1)) throw new Refused('ramp', 'Choose a ramp first.');
    super(ed, { pencil: colour ? 'Pencil' : 'Erase', eraser: 'Erase', shade: 'Shade' }[tool], [tool === 'pencil' ? colour : 0]);
    [this.n] = this.numbers;
    if (tool === 'shade') {
      this.table = Uint16Array.from(this.base.colours, (_, i) => i);
      const r = sortRamp(this.base, ramp);
      r.forEach((c, i) => { this.table[c] = r[Math.max(0, Math.min(r.length - 1, i + (lighter ? 1 : -1)))]; });
    }
    this.brush = brushRows(size, round);
    this.single = size === 1;
    this.count = size === 1 && perfect ? new Map() : null;      // how often the stroke passed a pixel, for taking corners back
    this.a = null;                    // the point before the last one
    this.b = null;                    // the last one
    if (!join || !ed.last) { this.point(x, y); return; }
    if (this.table) this.b = [ed.last.x, ed.last.y]; else this.point(ed.last.x, ed.last.y);      // that pixel is shaded already
    this.to([[x, y]]);
  }

  /** The next points of the pointer, [[x, y]], in pixels of the drawing; fast jumps are joined by lines. */
  to(points) {
    for (const [x, y] of points) {
      const line = linePoints(this.b[0], this.b[1], x, y);
      for (let i = 1; i < line.length; i++) this.point(line[i][0], line[i][1]);
    }
    return this;
  }

  point(x, y) {
    const { a, b } = this;
    if (this.count) {
      if (a && Math.abs(a[0] - x) === 1 && Math.abs(a[1] - y) === 1 && (b[0] === a[0] && b[1] === y || b[0] === x && b[1] === a[1])) this.images(b[0], b[1], -1);
      else this.a = b;
      this.images(x, y, 1);
    } else {
      this.a = b;
      if (this.single) this.rows(y, x, x);
      else for (const [dy, x0, x1] of this.brush) this.rows(y + dy, x + x0, x + x1);
    }
    this.b = [x, y];
  }
  images(x, y, by) {
    const { mx, my } = this;
    this.one(x, y, by);
    if (mx !== null) this.one(mx - x, y, by);
    if (my !== null) { this.one(x, my - y, by); if (mx !== null) this.one(mx - x, my - y, by); }
  }
  one(x, y, by) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const k = y * this.w + x, n = (this.count.get(k) ?? 0) + by;
    this.count.set(k, n);
    if (by > 0 && n === 1) this.row(y, x, x);
    else if (!n) this.back(x, y);
  }

  end() { const [x, y] = this.b, done = super.end(); this.ed.last = { x, y }; return done; }
}

// ---------------------------------------------------------------- line, rectangle, ellipse
/** Begin a shape at x, y and draw it anew with every .to(x, y, {shift, ctrl}).
 *  kind: 'line', 'rect' or 'ellipse'. colour: the outline. fill: the colour inside, or null for the outline alone. */
export class Shape extends Work {
  constructor(ed, x, y, { kind, colour = 0, fill = null, size = 1, round = false } = {}) {
    super(ed, { line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse' }[kind], fill === null ? [colour] : [colour, fill]);
    Object.assign(this, { kind, colour: this.numbers[0], fill: this.numbers[1] ?? null, x, y, brush: brushRows(size, round) });
    this.to(x, y);
  }

  to(x, y, { shift = false, ctrl = false } = {}) {
    this.clear();
    if (this.kind === 'line') {
      const [ex, ey] = shift ? snapLine(this.x, this.y, x, y) : [x, y];
      this.n = this.colour;
      for (const [px, py] of linePoints(this.x, this.y, ex, ey)) this.stamp(py, px, px);
      this.size = { w: Math.abs(ex - this.x) + 1, h: Math.abs(ey - this.y) + 1 };
      return this;
    }
    const b = boxOf(this.x, this.y, x, y, { square: shift, middle: ctrl }), free = this.kind === 'rect' ? Array(b.h).fill(0) : ellipseRows(b.w, b.h);
    const right = b.x + b.w - 1;
    if (this.fill !== null) { this.n = this.fill; free.forEach((f, j) => this.rows(b.y + j, b.x + f, right - f)); }
    this.n = this.colour;
    free.forEach((f, j) => {
      const outer = j < b.h / 2 ? j - 1 : j + 1;                   // the row further out: where it is narrower, the edge shows
      if (outer < 0 || outer >= b.h) { this.stamp(b.y + j, b.x + f, right - f); return; }
      const e = Math.max(f, free[outer] - 1);
      this.stamp(b.y + j, b.x + f, b.x + e);
      this.stamp(b.y + j, right - e, right - f);
    });
    this.size = { w: b.w, h: b.h };     // for the top bar
    return this;
  }
  /** The brush put on every pixel from x0 to x1 of a row. */
  stamp(y, x0, x1) { for (const [dy, a, b] of this.brush) this.rows(y + dy, x0 + a, x1 + b); }
}

// ---------------------------------------------------------------- fill
/** Fill from x, y. all: look at what is seen, still write on this layer. Returns false when nothing changed. */
export function fill(ed, x, y, { colour = 0, tolerance = 0, connected = true, all = false } = {}) {
  const f = new Work(ed, colour ? 'Fill' : 'Erase', [colour], { mirror: false });
  const { mask } = f;
  [f.n] = f.numbers;
  f.mask = null;                      // region() keeps to it already
  region(f.base, ed.frame, all ? null : ed.layer, x, y, (row, a, b) => f.row(row, a, b), { tolerance, connected, mask });
  return f.end();
}
