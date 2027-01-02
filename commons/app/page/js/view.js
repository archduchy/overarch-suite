/* The screen: two canvases (the board below; selection, cursors and handles above), the camera, pictures, and what lies
   under the mouse. Drawn only when something changed, and only what is on screen. */
import { FONT, drawObject, frameTitle, look, setLook } from './draw.js';
import { captionAt, grounds } from './thing-line.js';
import { budget } from './thing-text.js';
import { isFilm, reel } from './thing-gif.js';
import { KINDS } from './kinds.js';
import { pulled, whole, within } from './thing-places.js';
import { edgeOf, hit, holds, linePath, outline, over } from './geo.js';
import { $, B, boxOf, colorOf, get, nameOf, on, say, toScreen, viewBox } from './core.js';

export const stage = $('#stage'), under = $('#under'), above = $('#above');
const c = under.getContext('2d', { alpha: false }), a = above.getContext('2d');
export const overlays = []; // functions (context) that draw on the upper canvas, in screen pixels
let dpr = 1, raf = 0, dirty = false, went = false, last = 0, camAt = -1e9, calmDown = 0, drawn = null; // went: only the camera moved; drawn: the camera of what is on the canvas, if it can be pushed along
export const stats = { draws: 0, ms: 0, seen: 0, worst: 0 };
export const paint = (all = true) => { dirty ||= all; if (!raf) raf = requestAnimationFrame(frame); };
const still = () => window.Look.calm() || matchMedia('(prefers-reduced-motion: reduce)').matches;

function resize() {
  const r = stage.getBoundingClientRect(); dpr = window.devicePixelRatio || 1; if (!r.width || !r.height) return;
  B.size = { w: r.width, h: r.height, left: r.left, top: r.top };
  for (const n of [under, above]) { const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr); if (n.width !== w) n.width = w; if (n.height !== h) n.height = h; }
  say('cam'); if (raf) cancelAnimationFrame(raf); raf = 0; dirty = true; frame(performance.now());
}
new ResizeObserver(resize).observe(stage); addEventListener('resize', resize); // a changed zoom of the browser changes devicePixelRatio
const wear = () => { setLook(window.Look.light()); paint(); }; addEventListener('look', wear); setLook(window.Look.light());

// ---- the camera
export const NEAR = 20, FAR = 0.01;
const clampZ = (z) => Math.max(FAR, Math.min(NEAR, z)), clampP = (v) => Math.max(-6e6, Math.min(6e6, v));
let goal = null;
function put(x, y, z) { B.cam = { x: clampP(x), y: clampP(y), z: clampZ(z) }; camAt = performance.now(); went = true; say('cam'); paint(false); }
export const loose = () => { if (B.follow) { B.follow = ''; say('follow'); } }; // the own hand on the board ends following
export function pan(dx, dy) { goal = null; loose(); put(B.cam.x - dx / B.cam.z, B.cam.y - dy / B.cam.z, B.cam.z); }
export function zoomAt(sx, sy, f, smooth = true) {
  loose(); const z = clampZ((goal?.at ? goal.z : B.cam.z) * f), wx = B.cam.x + sx / B.cam.z, wy = B.cam.y + sy / B.cam.z;
  if (!smooth || still()) { goal = null; put(wx - sx / z, wy - sy / z, z); return; }
  goal = { at: [sx, sy, wx, wy], z, t: 45 }; paint(false);
}
// The part of the screen where nothing floats: [left, top, right, bottom] kept free for the tools, the map with the zoom, the panel and the strips
function floats() {
  const { w, h, left, top } = B.size, r = [0, 0, 0, 0], at = (s) => { const n = $(s); if (!n || n.hidden) return null; const b = n.getBoundingClientRect(); return b.width && b.height ? { l: b.left - left, t: b.top - top, r: b.right - left, b: b.bottom - top } : null; };
  const t = at('#tools'), z = at('#corner'), s = at('#side'); if (t) { if (w > 640) r[0] = t.r; else r[3] = h - t.t; } if (s && w > 640) r[2] = w - s.l; if (z && z.t < h / 2) r[1] = z.b; return { r, corner: z && z.t >= h / 2 ? [Math.max(0, w - z.l), Math.max(0, h - z.t)] : null };
}
export function camFor(box, pad = 60, max = 1.5, below = 0) { // below: so much at the top is covered by a window
  if (pad < 30) { const z = clampZ(Math.min(max, (B.size.w - 2 * pad) / Math.max(1, box.w), (B.size.h - 2 * pad) / Math.max(1, box.h))); return { x: box.x + box.w / 2 - B.size.w / 2 / z, y: box.y + box.h / 2 - B.size.h / 2 / z, z }; }
  pad = Math.min(pad, B.size.w * 0.06); const { r, corner: c } = floats(); if (B.size.h - below - r[3] >= 160) r[1] = Math.max(r[1], below); const way = ([l, t, q, b]) => { const w = Math.max(60, B.size.w - l - q), h = Math.max(60, B.size.h - t - b), z = clampZ(Math.min(max, (w - 2 * pad) / Math.max(1, box.w), (h - 2 * pad) / Math.max(1, box.h))); return { x: box.x + box.w / 2 - (l + w / 2) / z, y: box.y + box.h / 2 - (t + h / 2) / z, z }; };
  if (!c) return way(r); const all = way(r), cx = (box.x + box.w - all.x) * all.z, cy = (box.y + box.h - all.y) * all.z; if (cx < B.size.w - c[0] - 8 || cy < B.size.h - c[1] - 8) return all; // it ends before the map
  const p = way([r[0], r[1], Math.max(r[2], c[0]), r[3]]), q = way([r[0], r[1], r[2], Math.max(r[3], c[1])]); return p.z > q.z ? p : q;
}
export function goTo(cam, t = 85) { if (still() || document.hidden) { goal = null; put(cam.x, cam.y, cam.z); return; } goal = { ...cam, z: clampZ(cam.z), t }; paint(false); }
export const jumpTo = (cam) => { goal = null; put(cam.x, cam.y, cam.z); };
export const showBox = (box, pad, max, below) => { if (box) goTo(camFor(box, pad, max, below)); };
export const fitAll = () => { loose(); const b = whole(); if (b) showBox(b, 70, 1); else goTo({ x: -B.size.w / 2, y: -B.size.h / 2, z: 1 }); };
export const stopGlide = () => { goal = null; };
function glide(dt) {
  if (!goal) return; const g = goal, k = 1 - Math.exp(-dt / g.t), z = B.cam.z * (g.z / B.cam.z) ** k, done = Math.abs(Math.log(g.z / z)) < 0.002;
  if (g.at) { const [sx, sy, wx, wy] = g.at, q = done ? g.z : z; if (done) goal = null; put(wx - sx / q, wy - sy / q, q); return; }
  const { w, h } = B.size, mx = B.cam.x + w / 2 / B.cam.z, my = B.cam.y + h / 2 / B.cam.z, gx = g.x + w / 2 / g.z, gy = g.y + h / 2 / g.z, x = mx + (gx - mx) * k, y = my + (gy - my) * k;
  if (done && Math.hypot(gx - x, gy - y) * g.z < 0.5) { goal = null; put(g.x, g.y, g.z); } else put(x - w / 2 / z, y - h / 2 / z, z);
}

// ---- pictures: kept packed; unpacked only as big as they are shown, and the longest unseen ones make way
const pics = new Map(); let pixels = 0, loads = 0; const MOST = 70e6;
export function picture(src, want) {
  let p = pics.get(src); if (!p) pics.set(src, p = { blob: null, bmp: null, side: 0, busy: false, bad: 0, seen: 0 });
  p.seen = performance.now(); const side = [160, 320, 640, 1280, 2560, 4096, 8192].find((s) => s >= want * dpr) || 8192;
  if (!p.busy && (!p.bmp || (side > p.side && !p.whole)) && (!p.bad || p.seen - p.bad > 15_000)) load(src, p, side);
  return p.reel ? moment(p) : p.bmp || (p.bad ? 'bad' : null);
}
let tick = 0; function moment(p) { // of a picture that moves: the frame for now, and a new drawing when the next one is due
  const r = p.reel; if (still()) return r.list[0]; const t = performance.now() % r.all; let i = 0; while (i < r.ends.length - 1 && r.ends[i] <= t) i++;
  if (!tick) tick = setTimeout(() => { tick = 0; paint(); }, Math.max(40, r.ends[i] - t)); return r.list[i];
}
const lay = (p) => { for (const b of p.reel ? p.reel.list : p.bmp ? [p.bmp] : []) { pixels -= b.width * b.height; b.close(); } p.bmp = p.reel = null; p.side = 0; }; // out of the memory
export function forgetBad() { for (const p of pics.values()) p.bad = 0; paint(); }
export async function blobOf(src) { let p = pics.get(src); if (!p) pics.set(src, p = { blob: null, bmp: null, side: 0, busy: false, bad: 0, seen: 0 }); if (!p.blob) p.blob = await B.sync.getPicture(src); return p.blob; }
export function onlyPics(used) { for (const [src, p] of pics) if (!used.has(src) && !p.busy) { lay(p); pics.delete(src); } } // all others out of this page's memory
export const giveBlob = (src, blob) => { if (!pics.has(src)) pics.set(src, { blob, bmp: null, side: 0, busy: false, bad: 0, seen: 0 }); };
export const bitmapNow = (src) => pics.get(src)?.bmp || null;
async function load(src, p, side) {
  if (loads >= 4 || !B.sync || (!p.blob && B.sync.state !== 'live')) return; loads++; p.busy = true;
  try {
    const blob = await blobOf(src), film = isFilm(new Uint8Array(await blob.slice(0, 40).arrayBuffer())) && (await reel(blob, side)), all = film ? film.list[0] : await createImageBitmap(blob); let bmp = all; const big = Math.max(all.width, all.height); // unpacked first: only then the size is known
    if (!film && big > side * 1.2) { const f = side / big; bmp = await createImageBitmap(all, { resizeWidth: Math.max(1, Math.round(all.width * f)), resizeHeight: Math.max(1, Math.round(all.height * f)), resizeQuality: 'high' }); all.close(); }
    lay(p); p.bmp = bmp; p.reel = film || null; p.side = side; p.whole = film ? film.whole : big <= side * 1.2; p.bad = 0; pixels += bmp.width * bmp.height * (film ? film.list.length : 1);
    if (pixels > MOST) for (const q of [...pics.values()].filter((q) => q.bmp && q !== p && performance.now() - q.seen > 2000).sort((x, y) => x.seen - y.seen)) { lay(q); if (pixels < MOST * 0.8) break; }
  } catch { p.bad = performance.now(); setTimeout(() => paint(), 15_500); }
  p.busy = false; loads--; paint();
}

// ---- drawing
// crossed: the ways of the lines that lie under a line, for its jumps
let shown = [], under1 = []; export const crossing = (lines) => (o) => { const all = lines(), out = []; if (all.length > 800) return out; const b = boxOf(o); for (const l of all) { if (l.id === o.id) break; if (out.length < 60 && over({ ...b, w: b.w + 1, h: b.h + 1 }, { ...boxOf(l), w: boxOf(l).w + 1, h: boxOf(l).h + 1 })) out.push(linePath(l, get).pts); } return out; }, crossed = crossing(() => shown);
const tagOf = (id) => { const t = B.sync?.view.get(id); return t?.t === 'tag' ? t : null; };
export const env = { get, picture, scale: 1, editing: '', cap: -1, rough: false, who: nameOf, tag: tagOf, crossed, ground: grounds(() => under1), live: true }; // live: with the buttons that lie in things
function grid(v) {
  if (!B.set.grid) return; const { z } = B.cam; let step = 24; while (step * z < 18) step *= 4; while (step * z > 90) step /= 2; const s = step * z, r = z * step > 50 ? 1.4 : 1.1; c.fillStyle = look.dot;
  if (B.set.grid === 'lines') { c.globalAlpha = 0.75; for (let x = Math.ceil(v.x / step) * step; x < v.x + v.w; x += step) c.fillRect((x - v.x) * z, 0, 1, B.size.h); for (let y = Math.ceil(v.y / step) * step; y < v.y + v.h; y += step) c.fillRect(0, (y - v.y) * z, B.size.w, 1); c.globalAlpha = 1; return; }
  for (let x = Math.ceil(v.x / step) * step; x < v.x + v.w; x += step) { const X = (x - v.x) * z; for (let y = (Math.ceil(v.y / step) * step - v.y) * z; y < B.size.h; y += s) c.fillRect(X - r / 2, y - r / 2, r, r); }
}
// Moving about a full board pushes the picture along and draws only the strips that come into sight
function push() {
  const { z } = B.cam, W = under.width, H = under.height, k = z * dpr; if (!drawn || drawn.z !== z || drawn.W !== W || drawn.H !== H || drawn.n < 400 || B.lift) return null;
  const dx = Math.round((drawn.x - B.cam.x) * k), dy = Math.round((drawn.y - B.cam.y) * k); if (Math.abs(dx) > W * 0.7 || Math.abs(dy) > H * 0.7) return null;
  const strips = []; if (dx) strips.push([dx > 0 ? 0 : W + dx, 0, Math.abs(dx), H]); if (dy) strips.push([Math.max(0, dx), dy > 0 ? 0 : H + dy, W - Math.abs(dx), Math.abs(dy)]); return { x: drawn.x - dx / k, y: drawn.y - dy / k, dx, dy, strips };
}
const calmSoon = () => { clearTimeout(calmDown); calmDown = setTimeout(() => (performance.now() - camAt < 150 || B.dragging ? calmSoon() : paint()), 170); }; // drawn finely again when all is still
const root = document.documentElement, shows = () => root.classList.contains('showing') || root.classList.contains('shownto'); { let was = false; new MutationObserver(() => { if (was !== shows()) { was = !was; paint(); } }).observe(root, { attributes: true, attributeFilter: ['class'] }); } // no names of frames while somebody presents
function board(some) { // some: what push() found
  const t0 = performance.now(), { z } = B.cam, { x, y } = some || B.cam, k = dpr * z, v = { ...viewBox(), x, y }; dirty = went = false; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1;
  if (some) { const n = drawn.n; if (some.strips.length) { c.drawImage(under, some.dx, some.dy); for (const [a, b, w, h] of some.strips) { c.save(); c.beginPath(); c.rect(a, b, w, h); c.clip(); piece(v, { x: x + a / k, y: y + b / k, w: w / k, h: h / k }, z); c.restore(); } } drawn = { ...drawn, x, y, n }; }
  else { const p = drawn?.n > 1500 && drawn.z === z ? pulled(300) : null; let n; if (p) n = overBed(p, v, z); else { bed = null; n = piece(v, v, z); } drawn = { x, y, z, W: under.width, H: under.height, n }; }
  stats.draws++; stats.ms = performance.now() - t0; stats.worst = Math.max(stats.worst, stats.ms);
}
// A few things dragged over a full board: the rest is painted once and kept a second; the few come on top until they are let go
let bed = null; const sheet = document.createElement('canvas'); on('change', () => { bed = null; }); on('cam', () => { bed = null; });
function overBed(p, v, z) {
  const key = [v.x, v.y, z, under.width, under.height, p.size, p.values().next().value, look.back].join(); if (!bed || bed.key !== key || performance.now() - bed.at > 1000) { const n = piece(v, v, z, (id) => !p.has(id)); if (sheet.width !== under.width || sheet.height !== under.height) { sheet.width = under.width; sheet.height = under.height; } sheet.getContext('2d', { alpha: false }).drawImage(under, 0, 0); bed = { key, n, at: performance.now() }; }
  else { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(sheet, 0, 0); } piece(v, v, z, (id) => p.has(id), true); stats.seen = bed.n; return bed.n;
}
function piece(all, v, z, want, over) { // all: what the screen shows, v: the part of it to draw; want(id): only these; over: on top of what is there
  c.setTransform(1, 0, 0, 1, 0, 0); if (!over) { c.fillStyle = look.back; c.fillRect(0, 0, under.width, under.height); c.setTransform(dpr, 0, 0, dpr, 0, 0); grid(all); } if (!B.sync) return 0; c.setTransform(dpr * z, 0, 0, dpr * z, -all.x * z * dpr, -all.y * z * dpr);
  const moves = performance.now() - camAt < 150 || !!B.dragging, part = v !== all && drawn.n > 600 && moves, m = part ? 2 / z : 14 + 10 / z, titles = [], ids = within(v.x - m, v.y - m, v.w + 2 * m, v.h + 2 * m, { title: 26 / z, small: 0.5 / z }), show = (want ? ids.filter(want) : ids).map(get);
  if (B.lift) show.sort((p, q) => B.lift.has(p.id) - B.lift.has(q.id)); // cards in the hand lie over the others
  shown = show.filter((o) => o.t === 'line'); under1 = show; env.scale = z; env.editing = B.editing; env.cap = B.cap ?? -1; env.rough = part || (show.length > 600 && moves); if (env.rough) calmSoon(); budget.end = performance.now() + (env.rough ? 6 : 30);
  for (const o of show) { if (B.gone.has(o.id) || (B.hits && o.t !== 'frame' && !B.hits.has(o.id))) c.globalAlpha = 0.22; drawObject(c, o, env); c.globalAlpha = 1; if (o.t === 'frame') titles.push(o); }
  budget.end = Infinity; if (budget.short) { budget.short = false; if (v === all && !env.rough) setTimeout(paint, 0); else calmSoon(); }
  if (!shows()) for (const o of titles) if (o.id !== B.editing) frameTitle(c, o, z);
  if (v === all) stats.seen = show.length; return show.length;
}
function frame(t) {
  raf = 0; const dt = Math.min(60, Math.max(1, t - last)); last = t; glide(dt); if (raf) { cancelAnimationFrame(raf); raf = 0; }
  if (dirty) board(); else if (went) board(push());
  a.setTransform(1, 0, 0, 1, 0, 0); a.clearRect(0, 0, above.width, above.height); a.setTransform(dpr, 0, 0, dpr, 0, 0); let more = !!goal;
  if (B.sync) for (const f of overlays) { a.save(); if (f(a, dt)) more = true; a.restore(); }
  if (more) paint(false);
}

// ---- the others: what they have selected, and their cursors
const seen = new Map(); // peer -> where its cursor is drawn now, on its way to where it is
export const colorAt = (sx, sy) => { const [r, g, b] = c.getImageData(Math.round(sx * dpr), Math.round(sy * dpr), 1, 1).data; return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''); }; // what is painted there
export const label = (k, text, x, y, back, ink = '#fff', size = 12) => { k.font = `600 ${size}px ${FONT}`; const w = k.measureText(text).width + 12; k.fillStyle = back; k.beginPath(); k.roundRect(x, y, w, size + 8, 6); k.fill(); k.fillStyle = ink; k.textAlign = 'left'; k.textBaseline = 'middle'; k.fillText(text, x + 6, y + size / 2 + 4.5); return w; };
export const ring = (k, o, off = 0) => { // the outline of a thing on the screen, turned as it is
  if (!o.rot) { const b = boxOf(o), [x, y] = toScreen(b.x, b.y); k.strokeRect(x - off, y - off, b.w * B.cam.z + 2 * off, b.h * B.cam.z + 2 * off); return; } const g = off / B.cam.z, p = outline({ ...o, x: o.x - g, y: o.y - g, w: o.w + 2 * g, h: o.h + 2 * g }); k.beginPath(); p.forEach(([x, y], i) => k[i ? 'lineTo' : 'moveTo'](...toScreen(x, y))); k.closePath(); k.stroke();
};
// Name tags don't cover each other or the own mouse: a new one goes a step further down
let tags = []; const free = (x, y, w, h) => { const m = B.mouse; for (let i = 0; i < 12; i++) { const hitTag = tags.some((t) => x < t[0] + t[2] && x + w > t[0] && y < t[1] + t[3] && y + h > t[1]), hitMouse = m && m[0] > x - 6 && m[0] < x + w + 6 && m[1] > y - 12 && m[1] < y + h + 4; if (!hitTag && !hitMouse) break; y += h + 3; } tags.push([x, y, w, h]); return y; };
const nameTag = (k, text, x, y, back, size) => { k.font = `600 ${size}px ${FONT}`; label(k, text, x, free(x, y, k.measureText(text).width + 12, size + 8), back, '#fff', size); };
overlays.push((k) => {
  tags = []; for (const [, p] of B.sync.peers) { if (!p.s?.length && !p.e) continue; const col = colorOf(p.m); k.strokeStyle = col; k.lineWidth = 1.5; let first = true;
    for (const id of new Set([...(p.e ? [p.e] : []), ...(p.s || [])])) { let o = get(id); if (!o || o.t === 'cell') o = KINDS.tab.place?.(id); if (!o) continue; const b = boxOf(o), [x, y] = toScreen(b.x, b.y); ring(k, o, 2); if (first && (B.set.cursors || p.e === id)) { nameTag(k, nameOf(p.m) + (p.e !== id ? '' : p.s?.[0] === id && p.s[1] === id ? ' is moving this' : ' is writing'), x - 2, y + b.h * B.cam.z + 5, col, 11); first = false; } } }
});
export function cursors(k, dt) {
  if (!B.set.cursors) return false;
  let more = false; const now = performance.now(); for (const id of seen.keys()) if (!B.sync.peers.has(id)) seen.delete(id);
  for (const [id, p] of B.sync.peers) {
    if (p.x === undefined) { seen.delete(id); continue; } let s = seen.get(id); if (!s) seen.set(id, s = { x: p.x, y: p.y, at: now }); if (s.p !== p) { if (!s.p || s.p.x !== p.x || s.p.y !== p.y) s.at = now; s.p = p; }
    const q = still() ? 1 : 1 - Math.exp(-dt / 45); s.x += (p.x - s.x) * q; s.y += (p.y - s.y) * q; if (Math.hypot(p.x - s.x, p.y - s.y) * B.cam.z > 0.4) more = true; else { s.x = p.x; s.y = p.y; }
    const [x, y] = toScreen(s.x, s.y); if (x < -120 || y < -40 || x > B.size.w + 20 || y > B.size.h + 20) continue; const col = colorOf(p.m);
    k.beginPath(); k.moveTo(x, y); k.lineTo(x + 5, y + 15); k.lineTo(x + 8.4, y + 8.6); k.lineTo(x + 15, y + 6); k.closePath(); k.fillStyle = col; k.strokeStyle = '#fff'; k.lineWidth = 1.5; k.lineJoin = 'round'; k.stroke(); k.fill(); { const q = Math.max(0, Math.min(1, (now - s.at - 4000) / 600)); if (q < 1) { k.globalAlpha = 1 - q; nameTag(k, nameOf(p.m), x + 12, y + 15, col, 11.5); k.globalAlpha = 1; if (q > 0) more = true; else if (!s.t) s.t = setTimeout(() => { s.t = 0; paint(false); }, 4050 - Math.min(4000, now - s.at)); } } // the name goes in calm times
  }
  return more;
}

// ---- what lies at a place: the topmost thing. Frames count only by their edge and title.
export function thingAt(x, y, o = {}) {
  const near = (o.near ?? 5) / B.cam.z, t = 20 / B.cam.z, l = within(x - near, y - near, 2 * near, 2 * near, { title: t * 1.4 });
  for (let i = l.length - 1; i >= 0; i--) { const q = get(l[i]); if (!q || (o.only && !o.only(q))) continue; const b = boxOf(q), text = q.t === 'line' && (q.tx || q.cs), m = near + (q.sw || 0) + edgeOf(q) + (q.t === 'frame' ? t * 1.4 : text ? 150 : 0); if (x < b.x - m || y < b.y - m || x > b.x + b.w + m || y > b.y + b.h + m) continue; if (hit(q, x, y, near, get, t) || (text && captionAt(q, x, y, get))) return q; }
  return null;
}
export const inBox = (box, whole = false) => within(box.x, box.y, box.w, box.h).filter((id) => { const o = get(id); return o && (whole ? holds(box, boxOf(o)) : o.t === 'frame' ? o.x >= box.x && o.y >= box.y && o.x + o.w <= box.x + box.w && o.y + o.h <= box.y + box.h : over(box, { ...boxOf(o), w: Math.max(0.01, boxOf(o).w), h: Math.max(0.01, boxOf(o).h) })); });
on('peers', () => paint(false)); on('sel', () => paint(false)); on('members', () => paint(false));

