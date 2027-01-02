// The drawing on the screen: three canvases, zoom, ghosts of other frames, grid, mirror axis, selection, cursor, playing. Needs model.js.
//
// picture: one frame, each pixel once, not on the screen. view: the picture enlarged, over the checkerboard and the ghosts. top: what lies
// over it. All sizes here are real screen pixels (client pixels x devicePixelRatio), so that every pixel of the drawing is equally large at
// 100, 125 and 150 %. Only changed parts of the picture are made again. Nothing is ever read back from a canvas.
import { changedAreas, compose, playOrder } from './model.js';

export const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
export const GRID_FROM = 8, OUTLINE_FROM = 4;              // pixel lines and the outline of the brush: from this zoom on
const CHECK = { dark: ['#4c4c4c', '#595959'], light: ['#c8c8c8', '#d8d8d8'] }, CHECK_SIZE = 8, GHOST = 0.35, FADE = 0.7, TINT = 0.6;
const MARGIN = 16, KEEP = 24, HANDLE = 6, REACH = 12, ANTS = 100, GHOSTS_KEPT = 12;       // client pixels, ms, pictures
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- what a pixel is made of
/** Makes pictures of a drawing. The only place here that knows how its pixels are stored: a drawing of another kind brings an object with
 *  these two functions.  paint: the area of a frame into a canvas of the drawing's size.  changed: the areas that look different. */
export function pixels() {
  let image = null, out = null;
  return {
    paint(ctx, state, frame, { x, y, w, h }, layers = null) {
      if (image?.width !== state.w || image.height !== state.h) { image = new ImageData(state.w, state.h); out = new Uint32Array(image.data.buffer); }
      compose(state, frame, x, y, w, h, out.subarray(y * state.w + x), state.w, layers);
      ctx.putImageData(image, 0, 0, x, y, w, h);
    },
    changed(a, b, frameA, frameB) {
      // A new colour at the end of the table changes no pixel that was there.
      if (a.colours !== b.colours) {
        for (let i = Math.min(a.colours.length, b.colours.length) - 1; i >= 0; i--) if (a.colours[i] !== b.colours[i]) return changedAreas(a, b, frameA, frameB);
        a = { ...a, colours: b.colours };
      }
      return changedAreas(a, b, frameA, frameB);
    },
  };
}

// ---------------------------------------------------------------- between drawing and screen
/** The one way from the drawing to the screen, and the one way back. view: {zoom, x, y}, x and y: where the drawing's corner lies. */
export const toScreen = (v, x, y) => [x * v.zoom + v.x, y * v.zoom + v.y];
export const toDrawing = (v, sx, sy) => [(sx - v.x) / v.zoom, (sy - v.y) / v.zoom];
/** The same way as a canvas wants it. */
const transformOf = v => { const o = toScreen(v, 0, 0), a = toScreen(v, 1, 0), b = toScreen(v, 0, 1); return [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], ...o]; };
/** The box on the screen that holds an area of the drawing, and the other way round, in whole pixels. */
const around = (to, v, { x, y, w, h }) => {
  const c = [to(v, x, y), to(v, x + w, y), to(v, x, y + h), to(v, x + w, y + h)], xs = c.map(p => p[0]), ys = c.map(p => p[1]), x0 = Math.floor(Math.min(...xs)), y0 = Math.floor(Math.min(...ys));
  return { x: x0, y: y0, w: Math.ceil(Math.max(...xs)) - x0, h: Math.ceil(Math.max(...ys)) - y0 };
};
const onScreen = (v, area) => around(toScreen, v, area), onDrawing = (v, area) => around(toDrawing, v, area);
const grow = ({ x, y, w, h }, n) => ({ x: x - n, y: y - n, w: w + 2 * n, h: h + 2 * n });
const cut = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y; return w > 0 && h > 0 ? { x, y, w, h } : null; };

/** Many areas that fill at least half of the box round them: the box. To hand one large part to the canvas is much faster than hundreds. */
export const joined = areas => {
  if (areas.length < 9) return areas;
  const x = Math.min(...areas.map(a => a.x)), y = Math.min(...areas.map(a => a.y)), w = Math.max(...areas.map(a => a.x + a.w)) - x, h = Math.max(...areas.map(a => a.y + a.h)) - y;
  return areas.reduce((n, a) => n + a.w * a.h, 0) * 2 >= w * h ? [{ x, y, w, h }] : areas;
};

/** The view with this zoom in which the point p of the drawing lies at the point s of the screen. Its corner is on a whole pixel, and the
 *  pixel of the drawing that p belongs to is the one at s. */
export function viewAt(zoom, p, s) {
  const at = k => {
    const near = Math.round(s[k] - p[k] * zoom);
    if (zoom < 1) return near;
    const last = Math.floor(s[k]) - Math.floor(p[k]) * zoom;
    return clamp(near, last - zoom + 1, last);
  };
  return { zoom, x: at(0), y: at(1) };
}
/** The largest step at which a drawing of w x h fits into W x H with a free edge; less than 1 when it is larger than that. */
export function fitZoom(w, h, W, H, margin = 0) {
  return ZOOMS.findLast(z => w * z <= W - 2 * margin && h * z <= H - 2 * margin) ?? Math.min(1, W / w, H / h);
}
/** One step larger (1) or smaller (-1). fit: the zoom that shows all of a large drawing; it is the only one below 1. */
export function nextZoom(zoom, way, fit) {
  if (way > 0) return ZOOMS.find(z => z > zoom) ?? zoom;
  return ZOOMS.findLast(z => z < zoom) ?? Math.min(zoom, fit);
}

// ---------------------------------------------------------------- other frames, and time
/** The ghosts of a frame: [{frame, side: 'before' or 'after', far: 1 to 5}], the nearest first, each frame once. Inside a tag they stay in
 *  it and go round its end; one that plays there and back has no jump from its end to its start, so there they stop. */
export function ghostsOf(state, frame, { before = 1, after = 1 } = {}) {
  const tag = state.tags.find(t => frame >= t.from && frame <= t.to), from = tag?.from ?? 0, to = tag?.to ?? state.frames.length - 1, n = to - from + 1;
  const round = tag && tag.play !== 'pingpong', seen = new Set([frame]), out = [];
  for (let far = 1; far <= Math.max(before, after) && far < n; far++) for (const [side, count, way] of [['before', before, -1], ['after', after, 1]]) {
    let f = frame + way * far;
    if (round) f = from + ((f - from) % n + n) % n;
    if (far > count || f < from || f > to || seen.has(f)) continue;
    seen.add(f);
    out.push({ frame: f, side, far });
  }
  return out;
}

/** Playing: which frame is due at which time. Every time is counted from the start, so nothing adds up. */
export class Track {
  constructor(state, tag = null, frame = 0) { this.tag = tag; this.start = null; this.frame = frame; this.read(state); }
  read(state) {
    this.frames = state.frames; this.tags = state.tags;
    this.order = playOrder(state, this.tag);
    let t = 0;
    this.ends = this.order.map(f => t += state.frames[f].ms);
    this.total = t;
  }
  /** The frame for the time `now`. It begins with the frame it was made for, when that one is played at all. */
  at(state, now) {
    const changed = state.frames !== this.frames || state.tags !== this.tags;
    if (changed) this.read(state);
    if (changed || this.start === null) { const i = Math.max(0, this.order.indexOf(this.frame)); this.start = now - (this.ends[i - 1] ?? 0); }
    const t = Math.max(0, now - this.start) % this.total;
    return this.frame = this.order[this.ends.findIndex(e => t < e)];
  }
}

// ---------------------------------------------------------------- the canvases
export class Render {
  /** box: an element with a size of its own. ed: an Editor. It draws by itself when the editor tells of a change; after a move of a stroke
   *  or shape, which tells nothing, call draw(). */
  constructor(box, ed, { maker = pixels() } = {}) {
    Object.assign(this, { box, ed, maker, win: box.ownerDocument.defaultView });
    const canvas = () => box.ownerDocument.createElement('canvas');
    this.picture = canvas().getContext('2d');
    this.view2d = canvas().getContext('2d');
    this.top2d = canvas().getContext('2d');
    this.near2d = canvas().getContext('2d');      // for outlines: two sheets of scrap paper
    this.far2d = canvas().getContext('2d');
    this.view = { zoom: 1, x: 0, y: 0 };
    this.size = { w: 0, h: 0 };
    this.fitted = true;               // as large as fits, until someone zooms or moves it
    this.drawn = null;                // what the picture shows: {state, frame}
    this.work = null;                 // the stroke whose areas were last asked for
    this.ghosts = new Map();
    this.ghostKey = '';
    this.at = null;                   // the cursor
    this.bandMask = null;
    this.stale = { view: true, top: true };
    this.asked = 0;
    this.antsAt = 0;
    this.antsTimer = 0;
    this.track = null;
    this.still = false;               // true: the selection's edge stands still, as with Windows' own setting for less motion
    this.listeners = new Set();
    this.onionSet = { on: false, before: 1, after: 1, all: true };
    this.back = null;
    if (this.win.getComputedStyle(box).position === 'static') box.style.position = 'relative';
    Object.assign(box.style, { overflow: 'hidden', touchAction: 'none', userSelect: 'none' });
    for (const c of [this.view2d.canvas, this.top2d.canvas]) { Object.assign(c.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' }); c.setAttribute('aria-hidden', 'true'); box.append(c); }
    this.tick = now => { this.asked = 0; this.now(now); };
    this.off = ed.on(what => { if (what !== 'saved') { this.stale.top = true; this.draw(); } });
    this.calm = this.win.matchMedia('(prefers-reduced-motion: reduce)');
    this.look = this.look.bind(this);
    this.calm.addEventListener('change', this.look);
    this.themes = new this.win.MutationObserver(this.look);      // light and dark are a class of the page
    this.themes.observe(box.ownerDocument.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    this.sizes = new this.win.ResizeObserver(list => {
      const d = list.at(-1).devicePixelContentBoxSize[0];
      if (this.resize(d.inlineSize, d.blockSize)) this.now(this.win.performance.now());       // at once: a canvas with a new size is empty
    });
    this.look();
    const r = box.getBoundingClientRect(), { dpr } = this;
    this.resize(Math.round(r.width * dpr), Math.round(r.height * dpr));
    this.sizes.observe(box, { box: 'device-pixel-content-box' });
    // Another scale with the same number of pixels (the window goes to another screen): nobody else tells that.
    this.rescaled = () => { this.watch(); if (this.resize(this.size.w, this.size.h)) this.draw(); };
    this.watch();
  }
  watch() {
    this.scale?.removeEventListener('change', this.rescaled);
    this.scale = this.win.matchMedia(`(resolution: ${this.dpr}dppx)`);
    this.scale.addEventListener('change', this.rescaled);
  }
  destroy() {
    this.off(); this.sizes.disconnect(); this.themes.disconnect(); this.calm.removeEventListener('change', this.look); this.scale.removeEventListener('change', this.rescaled);
    this.win.cancelAnimationFrame(this.asked); this.win.clearTimeout(this.antsTimer);
    this.asked = 0; this.track = null; this.listeners.clear(); this.ghosts.clear();
    this.view2d.canvas.remove(); this.top2d.canvas.remove();
    this.box.style.cursor = '';
    this.gone = true;
  }
  /** f(what): 'zoom' (also when it was moved), 'play' (begun or ended), 'frame' (another one while playing). Returns off(). */
  on(f) { this.listeners.add(f); return () => this.listeners.delete(f); }
  tell(what) { for (const f of this.listeners) f(what); }

  get dpr() { return this.win.devicePixelRatio; }
  get frame() { return this.track?.frame ?? this.ed.frame; }
  get playing() { return !!this.track; }
  get onion() { return this.onionSet; }
  set onion(o) { this.onionSet = { ...this.onionSet, ...o }; this.stale.view = true; this.draw(); }
  /** null: checkerboard. Else a colour as in CSS. */
  get background() { return this.back; }
  set background(c) { this.back = c; this.stale.view = true; this.draw(); }

  /** Read the colours of the page again. */
  look() {
    const css = this.win.getComputedStyle(this.box), own = (n, or) => css.getPropertyValue(n).trim() || or;
    this.tints = { before: own('--red', '#e5484d'), after: own('--blue', '#4b76ff') };
    this.accent = this.tints.after;
    this.greys = CHECK[css.colorScheme === 'light' ? 'light' : 'dark'];
    this.patterns = null;
    this.ghosts.clear();
    Object.assign(this.stale, { view: true, top: true });
    this.draw();
  }
  resize(w, h) {
    const { dpr, size } = this;
    if (w === size.w && h === size.h && dpr === this.dprWas) return false;
    const was = { ...size };
    this.size = { w, h };
    if (dpr !== this.dprWas) { this.dprWas = dpr; this.patterns = null; }
    for (const c of [this.view2d, this.top2d, this.near2d, this.far2d]) { c.canvas.width = w; c.canvas.height = h; }
    if (this.fitted || !was.w || !was.h) this.fit();
    else this.moveTo(this.view.x + Math.round((w - was.w) / 2), this.view.y + Math.round((h - was.h) / 2));
    Object.assign(this.stale, { view: true, top: true });
    return true;
  }

  // ---------------------------------------------------------------- where it lies
  /** A place of the window in real pixels of the canvas. The browser puts the canvas on whole pixels, so its corner is rounded as well. */
  fromClient(cx, cy) {
    const r = this.box.getBoundingClientRect(), { dpr } = this;
    return [cx * dpr - Math.round((r.left + this.box.clientLeft) * dpr), cy * dpr - Math.round((r.top + this.box.clientTop) * dpr)];
  }
  /** The point of the drawing at a place of the window, not rounded. */
  toPixel(cx, cy) { return toDrawing(this.view, ...this.fromClient(cx, cy)); }
  /** And back: the place in the window of a point of the drawing. */
  toClient(x, y) {
    const r = this.box.getBoundingClientRect(), { dpr } = this, [sx, sy] = toScreen(this.view, x, y);
    return [(sx + Math.round((r.left + this.box.clientLeft) * dpr)) / dpr, (sy + Math.round((r.top + this.box.clientTop) * dpr)) / dpr];
  }
  get fitting() { const { w, h } = this.ed.state; return fitZoom(w, h, this.size.w, this.size.h, Math.round(MARGIN * this.dpr)); }

  setView(v, fitted = false) {
    const o = this.view;
    this.fitted = fitted;
    if (v.zoom === o.zoom && v.x === o.x && v.y === o.y) return;
    this.view = v;
    Object.assign(this.stale, { view: true, top: true });
    this.draw();
    this.tell('zoom');
  }
  /** Some of the drawing always stays in sight. */
  kept(v) {
    const { w, h } = this.ed.state, far = Math.round(KEEP * this.dpr), one = (at, long, room) => { const k = Math.min(far, long); return clamp(at, k - long, room - k); };
    return { ...v, x: one(v.x, Math.ceil(w * v.zoom), this.size.w), y: one(v.y, Math.ceil(h * v.zoom), this.size.h) };
  }
  /** The drawing with its corner at x, y of the canvas, in real pixels. */
  moveTo(x, y) { this.setView(this.kept({ ...this.view, x: Math.round(x), y: Math.round(y) })); }
  fit() {
    const { w, h } = this.ed.state, zoom = this.fitting;
    this.setView({ zoom, x: Math.round((this.size.w - w * zoom) / 2), y: Math.round((this.size.h - h * zoom) / 2) }, true);
  }
  /** Zoom so that the pixel at this place of the window stays there; without a place, the middle does. */
  zoomTo(zoom, cx, cy) {
    const s = cx === undefined ? [this.size.w / 2, this.size.h / 2] : this.fromClient(cx, cy);
    this.hold(zoom, toDrawing(this.view, ...s), s);
  }
  /** One step larger (1) or smaller (-1). */
  zoomBy(way, cx, cy) { this.zoomTo(nextZoom(this.view.zoom, way, this.fitting), cx, cy); }
  /** Point p of the drawing at this place of the window: two fingers. */
  zoomAt(zoom, p, cx, cy) { this.hold(zoom, p, this.fromClient(cx, cy)); }
  hold(zoom, p, s) {
    const { w, h } = this.ed.state, { fitting } = this;
    zoom = zoom < 1 ? Math.min(1, fitting) : ZOOMS.reduce((a, b) => Math.abs(b - zoom) < Math.abs(a - zoom) ? b : a);
    const v = viewAt(zoom, p, s), inside = p[0] >= 0 && p[1] >= 0 && p[0] < w && p[1] < h && s[0] >= 0 && s[1] >= 0 && s[0] < this.size.w && s[1] < this.size.h;
    this.setView(inside ? v : this.kept(v));
  }

  // ---------------------------------------------------------------- what others show here
  /** x, y: the pixel under the pointer. rows: the pixels that will change, [[dy, first dx, last dx]] as from brushRows, or null. cross: true for
   *  the thin cross, or the name of another cursor. The cross is the pointer of Windows itself, so it is never behind the hand.
   *  mirror: also show what the mirror will change. null: the pointer is away. */
  cursor(c) {
    const a = this.at;
    this.box.style.cursor = !c ? '' : c.cross === true ? 'crosshair' : c.cross || 'default';
    if (a === c || a && c && a.x === c.x && a.y === c.y && a.rows === c.rows && a.mirror === c.mirror) return;
    this.at = c;
    this.stale.top = true;
    this.draw();
  }
  /** A selection that is still being drawn, a Mask: shown in place of the editor's. undefined: the editor's again. null: none. */
  band(mask) { this.bandMask = mask === undefined ? null : { mask }; this.stale.top = true; this.draw(); }
  /** Which mirror axis can be taken hold of at this place of the window: 'x', 'y' or null. */
  axisAt(cx, cy) {
    const [sx, sy] = this.fromClient(cx, cy), near = REACH * this.dpr;
    return this.handles().find(k => Math.abs(k.x - sx) <= near && Math.abs(k.y - sy) <= near)?.axis ?? null;
  }
  handles() {
    const { on, x, y } = this.ed.settings.mirror, { w, h } = this.ed.state, { size } = this, free = (REACH + 2) * this.dpr, out = [];
    if (on === 'x' || on === 'both') for (const [end, way] of [[0, -1], [h, 1]]) { const [sx, sy] = toScreen(this.view, (x + 1) / 2, end); out.push({ axis: 'x', x: sx, y: clamp(sy + way * free, free, size.h - free) }); }
    if (on === 'y' || on === 'both') for (const [end, way] of [[0, -1], [w, 1]]) { const [sx, sy] = toScreen(this.view, end, (y + 1) / 2); out.push({ axis: 'y', x: clamp(sx + way * free, free, size.w - free), y: sy }); }
    return out;
  }

  // ---------------------------------------------------------------- playing
  /** tag: a position in the drawing's tags, null for all frames. It goes on and on until stop(). */
  play(tag = null) {
    this.track = new Track(this.ed.state, tag, this.ed.frame);
    this.stale.view = this.stale.top = true;
    this.draw();
    this.tell('play');
  }
  /** Ends playing and stays on the frame that is seen. */
  stop() {
    if (!this.track) return;
    const { frame } = this.track;
    this.track = null;
    this.stale.view = this.stale.top = true;
    if (frame !== this.ed.frame) this.ed.goFrame(frame);
    this.draw();
    this.tell('play');
  }

  // ---------------------------------------------------------------- drawing
  /** Draw with the next picture of the screen, however often it is asked for. */
  draw() { if (!this.asked && !this.gone) this.asked = this.win.requestAnimationFrame(this.tick); }

  /** Draw at once what is not up to date. */
  now(time) {
    if (!this.size.w || !this.size.h || this.gone) return;
    const { ed, stale } = this;
    if (this.track) {
      const was = this.track.frame;
      if (this.track.tag !== null && !ed.state.tags[this.track.tag]) this.stop();
      else if (this.track.at(ed.shown, time) !== was) this.tell('frame');
    }
    const areas = this.renew();
    if (this.renewGhosts()) stale.view = true;
    if (stale.view || areas.length > 16) this.paint({ x: 0, y: 0, ...this.size });
    else for (const a of areas) { const part = cut(grow(onScreen(this.view, a), this.view.zoom < 1 ? 2 : 0), { x: 0, y: 0, ...this.size }); if (part) this.paint(part); }
    if (stale.top) this.paintTop();
    stale.view = stale.top = false;
    if (this.track) this.draw();
  }

  /** Bring the picture up to date; returns the areas that changed. */
  renew() {
    const { ed, picture, maker, frame } = this, state = ed.shown, whole = [{ x: 0, y: 0, w: state.w, h: state.h }];
    let areas = whole;
    if (this.drawn && picture.canvas.width === state.w && picture.canvas.height === state.h) {
      areas = maker.changed(this.drawn.state, state, this.drawn.frame, frame);
      // A stroke draws into tiles that are its own. What it did since the last time it says itself, also when it has ended meanwhile.
      for (const w of new Set([this.work, ed.work])) if (w) areas = areas.concat(w.takeAreas());
      if (areas.length > whole.length && areas.some(a => a.w === state.w && a.h === state.h)) areas = whole;
    } else {
      picture.canvas.width = state.w; picture.canvas.height = state.h;
      this.stale.view = true;
      ed.work?.takeAreas();
      if (this.fitted) this.fit();
    }
    this.work = ed.work;
    this.drawn = { state, frame };
    areas = joined(areas);
    for (const a of areas) maker.paint(picture, state, frame, a);
    return areas;
  }

  /** Each ghost is put together first, then tinted; it is faded when it is laid down. So layers that overlap don't shine through each other.
   *  Returns true when they look different from the last time. */
  renewGhosts() {
    const { ed, maker, onion } = this, state = ed.shown, layer = state.layers[ed.layer];
    this.seen = [];
    if (onion.on && !this.track) for (const g of ghostsOf(state, ed.frame, onion)) {
      const key = `${state.frames[g.frame].id} ${g.side} ${onion.all ? '' : layer.id}`, layers = onion.all ? null : layer.show ? [ed.layer] : [];
      let p = this.ghosts.get(key);
      if (p && (p.w !== state.w || p.h !== state.h)) p = null;
      const areas = p && (onion.all || p.show === layer.show) ? maker.changed(p.state, state, p.frame, g.frame) : [{ x: 0, y: 0, w: state.w, h: state.h }];
      if (!p) { const c = this.box.ownerDocument.createElement('canvas'); c.width = state.w; c.height = state.h; p = { ctx: c.getContext('2d'), made: 0 }; }
      for (const a of joined(areas)) {
        maker.paint(p.ctx, state, g.frame, a, layers);
        Object.assign(p.ctx, { globalCompositeOperation: 'source-atop', globalAlpha: TINT, fillStyle: this.tints[g.side] });
        p.ctx.fillRect(a.x, a.y, a.w, a.h);
      }
      Object.assign(p, { state, frame: g.frame, w: state.w, h: state.h, show: layer.show, made: p.made + (areas.length ? 1 : 0) });
      this.ghosts.delete(key); this.ghosts.set(key, p);                                       // the newest last
      this.seen.push({ canvas: p.ctx.canvas, strength: GHOST * FADE ** (g.far - 1), name: `${key} ${g.far} ${p.made}` });
    }
    for (const k of this.ghosts.keys()) { if (this.ghosts.size <= GHOSTS_KEPT) break; this.ghosts.delete(k); }
    const key = this.seen.map(g => g.name).join();
    if (key === this.ghostKey) return false;
    this.ghostKey = key;
    return true;
  }

  /** One part of the view again, in real pixels of the canvas. */
  paint(part) {
    const c = this.view2d, v = this.view, { w, h } = this.ed.state, on = cut(onScreen(v, { x: 0, y: 0, w, h }), part);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(part.x, part.y, part.w, part.h);
    if (!on) return;
    c.save();
    c.beginPath(); c.rect(on.x, on.y, on.w, on.h); c.clip();
    c.fillStyle = this.back ?? this.pattern('check', ...toScreen(v, 0, 0));
    c.fillRect(on.x, on.y, on.w, on.h);
    const from = cut(grow(onDrawing(v, on), 1), { x: 0, y: 0, w, h });
    c.setTransform(...transformOf(v));
    c.imageSmoothingEnabled = v.zoom < 1;
    c.imageSmoothingQuality = 'medium';
    for (const g of this.seen.toReversed()) { c.globalAlpha = g.strength; c.drawImage(g.canvas, from.x, from.y, from.w, from.h, from.x, from.y, from.w, from.h); }
    c.globalAlpha = 1;
    c.drawImage(this.picture.canvas, from.x, from.y, from.w, from.h, from.x, from.y, from.w, from.h);
    c.restore();
  }

  /** check: the checkerboard. ants, back: slanting black and white stripes, and the same with the two swapped. Shifted by dx, dy. */
  pattern(name, dx = 0, dy = 0) {
    if (!this.patterns) {
      const tile = (n, colour) => {
        const c = this.box.ownerDocument.createElement('canvas'), t = c.getContext('2d');
        c.width = c.height = n;
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { t.fillStyle = colour(x, y, n / 2); t.fillRect(x, y, 1, 1); }
        return this.view2d.createPattern(c, 'repeat');
      };
      const one = Math.round(CHECK_SIZE * this.dpr), dash = Math.round(4 * this.dpr), stripes = odd => (x, y, half) => ((x + y) % (2 * half) < half) !== odd ? '#000' : '#fff';
      this.patterns = { check: tile(2 * one, (x, y, half) => this.greys[(x < half) === (y < half) ? 0 : 1]), ants: tile(2 * dash, stripes(false)), back: tile(2 * dash, stripes(true)) };
    }
    const p = this.patterns[name];
    p.setTransform(new this.win.DOMMatrix([1, 0, 0, 1, dx, dy]));
    return p;
  }

  // ---------------------------------------------------------------- what lies on top
  paintTop() {
    const c = this.top2d, v = this.view, { ed, at } = this, { w, h } = ed.state, { grid, mirror } = ed.settings, full = { x: 0, y: 0, ...this.size }, on = cut(onScreen(v, { x: 0, y: 0, w, h }), full);
    c.clearRect(0, 0, full.w, full.h);
    if (!this.track && grid?.show && on) {
      c.fillStyle = this.pattern('ants');
      if (v.zoom >= GRID_FROM) { c.globalAlpha = 0.25; this.lines(c, 1, on); }
      if (grid.size > 1 && grid.size * v.zoom >= 4) { c.globalAlpha = 0.6; this.lines(c, grid.size, on); }
      c.globalAlpha = 1;
    }
    const mask = this.bandMask ? this.bandMask.mask : ed.float ? ed.float.mask : ed.selection, thin = v.zoom < 4 ? 1 : Math.max(1, Math.round(this.dpr));
    if (mask && !this.track) this.ring(c, this.shapeOf(mask), this.pattern('ants', this.antsAt), 'ants', thin);
    this.ants(!!mask && !this.track);
    if (this.track) return;
    if (mirror.on !== 'off') this.axes(c, full);
    if (at?.rows && v.zoom >= OUTLINE_FROM) {
      const mx = at.mirror && (mirror.on === 'x' || mirror.on === 'both') ? mirror.x : null, my = at.mirror && (mirror.on === 'y' || mirror.on === 'both') ? mirror.y : null, rects = [];
      for (const [dy, a, b] of at.rows) {
        const y = at.y + dy, x0 = at.x + a, x1 = at.x + b, line = (x, yy) => rects.push({ x, y: yy, w: b - a + 1, h: 1 });
        line(x0, y);
        if (mx !== null) line(mx - x1, y);
        if (my !== null) { line(x0, my - y); if (mx !== null) line(mx - x1, my - y); }
      }
      this.ring(c, { rects }, '#fff', '#000', thin);
    }
  }
  /** Lines between the pixels, every n pixels of the drawing. */
  lines(c, n, on) {
    const v = this.view, d = cut(onDrawing(v, on), { x: 0, y: 0, w: this.ed.state.w, h: this.ed.state.h }), thick = Math.max(1, Math.floor(this.dpr));
    if (!d) return;
    c.beginPath();
    for (let x = Math.max(1, Math.ceil(d.x / n)) * n; x < d.x + d.w; x += n) c.rect(toScreen(v, x, 0)[0], on.y, thick, on.h);
    for (let y = Math.max(1, Math.ceil(d.y / n)) * n; y < d.y + d.h; y += n) c.rect(on.x, toScreen(v, 0, y)[1], on.w, thick);
    c.fill();
  }
  axes(c, full) {
    const { on, x, y } = this.ed.settings.mirror, t = Math.max(1, Math.round(this.dpr)), mid = (a, b) => toScreen(this.view, (a + 1) / 2, (b + 1) / 2);
    const [sx, sy] = mid(x, y).map(s => Math.round(s - t / 2));
    for (const [col, colour] of [[-1, '#000'], [1, '#fff'], [0, this.accent]]) {
      c.fillStyle = colour;
      c.globalAlpha = col ? 0.5 : 1;
      if (on !== 'y') c.fillRect(sx + col * t, 0, t, full.h);
      if (on !== 'x') c.fillRect(0, sy + col * t, full.w, t);
    }
    const r = Math.round(HANDLE * this.dpr);
    for (const k of this.handles()) for (const [more, colour] of [[2 * t, '#000'], [t, '#fff'], [0, this.accent]]) {
      c.fillStyle = colour;
      c.beginPath(); c.arc(Math.round(k.x), Math.round(k.y), r + more, 0, 2 * Math.PI); c.fill();
    }
  }

  /** A mask as something that can be put on a canvas: a few boxes, or a picture of it. */
  shapeOf(mask) {
    if (!mask.bits) return { rects: [mask] };
    if (this.maskOf !== mask.bits) {
      const i = new ImageData(mask.w, mask.h), px = new Uint32Array(i.data.buffer);
      for (let k = 0; k < px.length; k++) px[k] = mask.bits[k] ? 0xff000000 : 0;
      this.maskCanvas ??= this.box.ownerDocument.createElement('canvas');
      this.maskCanvas.width = mask.w; this.maskCanvas.height = mask.h;
      this.maskCanvas.getContext('2d').putImageData(i, 0, 0);
      this.maskOf = mask.bits;
    }
    return { rects: [mask], image: this.maskCanvas };
  }
  /** Two lines side by side round a shape, just outside of it, so the pixels themselves stay free. near and far: colours or 'ants'. */
  ring(c, shape, near, far, t) {
    const v = this.view, boxes = shape.rects.map(r => onScreen(v, r)), all = boxes.reduce((a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; });
    const part = cut(grow(all, 2 * t), { x: 0, y: 0, ...this.size });
    if (!part) return;
    const stamp = (s, n) => {
      if (!shape.image) { for (const b of boxes) { const g = grow(b, n); s.fillRect(g.x, g.y, g.w, g.h); } return; }
      const [m] = shape.rects, from = cut(grow(onDrawing(v, part), 1), m);
      if (!from) return;
      s.imageSmoothingEnabled = false;
      for (let dy = -n; dy <= n; dy += n || 1) for (let dx = -n; dx <= n; dx += n || 1) {
        const [a, b, cc, d, e, f] = transformOf(v);
        s.setTransform(a, b, cc, d, e + dx, f + dy);
        s.drawImage(shape.image, from.x - m.x, from.y - m.y, from.w, from.h, from.x, from.y, from.w, from.h);
      }
      s.setTransform(1, 0, 0, 1, 0, 0);
    };
    const sheet = (s, n, colour) => {
      s.save();
      s.beginPath(); s.rect(part.x, part.y, part.w, part.h); s.clip();
      s.clearRect(part.x, part.y, part.w, part.h);
      s.fillStyle = '#000';
      stamp(s, n);
      s.globalCompositeOperation = 'source-in';
      s.fillStyle = colour === 'ants' ? this.pattern('back', this.antsAt) : colour;
      s.fillRect(part.x, part.y, part.w, part.h);
    };
    sheet(this.near2d, t, near);
    this.near2d.restore();
    const f = this.far2d;
    sheet(f, 2 * t, far);
    f.globalCompositeOperation = 'source-over';
    f.drawImage(this.near2d.canvas, part.x, part.y, part.w, part.h, part.x, part.y, part.w, part.h);
    f.globalCompositeOperation = 'destination-out';
    f.fillStyle = '#000';
    stamp(f, 0);
    f.restore();
    c.drawImage(f.canvas, part.x, part.y, part.w, part.h, part.x, part.y, part.w, part.h);
  }
  ants(there) {
    this.win.clearTimeout(this.antsTimer);
    if (!there || this.still || this.calm.matches) return;
    this.antsTimer = this.win.setTimeout(() => {
      this.antsAt = (this.antsAt + 1) % (2 * Math.round(4 * this.dpr));
      this.stale.top = true;
      this.draw();
    }, ANTS);
  }
}
