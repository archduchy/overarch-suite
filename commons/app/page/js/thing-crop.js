/* Cropping a picture: the whole picture is shown dimmed, the part that stays is bright and has grips. Nothing is cut away for good. */
import { local, settle, world } from './geo.js';
import { B, S, canEdit, edit, el, gesture, get, movable, on, round, say, select, toBoard, toScreen } from './core.js';
import { overlays, paint, picture, stage } from './view.js';
import { pins } from './tools.js';
import { look } from './thing-look.js';

const bar = el('div', 'cropbar float'); bar.hidden = true; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Crop'); stage.append(bar);
const RATIOS = [['Free', 0], ['1:1', 1], ['4:3', 4 / 3], ['16:9', 16 / 9], ['3:4', 3 / 4]];
let now = null; // {o: the picture as it was, full: the box of the whole picture in the unturned place, c: [x, y, w, h] shares, ratio, ms}
const source = () => get(now.o.id), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export function startCrop(ids) { // several: the first one is shown, the others get the same part and form
  const [id, ...more] = [].concat(ids), o = get(id); if (!o || o.t !== 'img' || !movable(o) || !canEdit()) return; const c = o.cp?.length ? o.cp : [0, 0, 1, 1], w = o.w / c[2], h = o.h / c[3]; select([id, ...more]); now = { o, more, full: { x: o.x - c[0] * w, y: o.y - c[1] * h, w, h }, c: [...c], ratio: 0, ms: o.ms || '' }; B.crop = now; draw(); say('sel'); paint();
}
export function endCrop(keep) {
  if (!now) return; const n = now, o = source(); now = B.crop = null; bar.hidden = true; if (keep && o) { const [a, b, c, d] = n.c.map((v) => Math.round(v * 1000) / 1000), all = a <= 0.001 && b <= 0.001 && c >= 0.998 && d >= 0.998, f = n.full, part = (f) => ({ x: round(f.x + n.c[0] * f.w), y: round(f.y + n.c[1] * f.h), w: Math.max(1, round(n.c[2] * f.w)), h: Math.max(1, round(n.c[3] * f.h)), cp: all ? [] : [a, b, Math.min(c, 1 - a), Math.min(d, 1 - b)], ms: n.ms });
    const others = n.more.map(get).filter((q) => q?.t === 'img' && movable(q)).map((q) => { const s = q.cp?.length ? q.cp : [0, 0, 1, 1], w = q.w / s[2], h = q.h / s[3]; return ['=', q.id, settle(q, part({ x: q.x - s[0] * w, y: q.y - s[1] * h, w, h }))]; }); edit([['=', o.id, settle(n.o, part(f))], ...others], { gesture: gesture() }); } say('sel'); paint(); stage.focus({ preventScroll: true });
}
const shapes = [['', 'Rectangle'], ['round', 'Round corners'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['diamond', 'Diamond'], ['hexagon', 'Hexagon'], ['star', 'Star']];
function fitRatio() { if (!now.ratio) return; const f = now.full, [x, y, w, h] = now.c, cx = x + w / 2, cy = y + h / 2, want = (now.ratio * f.h) / f.w; let W = Math.max(w, h * want), H = W / want; const s = Math.min(1, 1 / W, 1 / H); W *= s; H *= s; now.c = [clamp(cx - W / 2, 0, 1 - W), clamp(cy - H / 2, 0, 1 - H), W, H]; }
function draw() {
  bar.replaceChildren(); const r = el('select'), m = el('select'); r.setAttribute('aria-label', 'Ratio'); m.setAttribute('aria-label', 'Cut out as'); for (const [n, v] of RATIOS) r.append(new Option(n, v)); for (const [v, n] of shapes) m.append(new Option(n, v)); m.value = now.ms; r.onchange = () => { now.ratio = +r.value; fitRatio(); paint(); }; m.onchange = () => { now.ms = m.value; paint(); };
  bar.append(r, m, S.btn('Whole picture', 'small', () => { now.c = [0, 0, 1, 1]; now.ratio = 0; now.ms = ''; endCrop(true); }), S.btn('Cancel', 'small', () => endCrop(false)), S.btn('Done', 'primary small', () => endCrop(true))); bar.hidden = false;
}
bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); endCrop(false); } }); for (const t of ['pointerdown', 'wheel', 'contextmenu']) bar.addEventListener(t, (e) => e.stopPropagation());
addEventListener('keydown', (e) => { if (!now || S.busy()) return; if (e.key === 'Escape' || e.key === 'Enter') { if (e.target.closest?.('button,select')) return; e.preventDefault(); e.stopImmediatePropagation(); endCrop(e.key === 'Enter'); } }, true);
const GRIPS = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
const onScreen = (u, v) => { const f = now.full, o = now.o; return toScreen(...world(o, f.x + u * f.w, f.y + v * f.h)); };
pins.unshift((sx, sy) => { // everything a press can do while a picture is cropped
  if (!now) return null; const o = now.o, f = now.full, share = (x, y) => { const [a, b] = local(o, x, y); return [(a - f.x) / f.w, (b - f.y) / f.h]; }, c = now.c; let grip = null; for (const g of GRIPS) { const [X, Y] = onScreen(c[0] + g[0] * c[2], c[1] + g[1] * c[3]); if (Math.hypot(X - sx, Y - sy) < 14) grip = g; } const [u0, v0] = share(...toBoard(sx, sy)), was = [...c], least = 16 / Math.max(f.w, 1) / B.cam.z, leastV = 16 / Math.max(f.h, 1) / B.cam.z;
  if (!grip && (u0 < c[0] || v0 < c[1] || u0 > c[0] + c[2] || v0 > c[1] + c[3])) return { tap: () => { if (u0 < 0 || v0 < 0 || u0 > 1 || v0 > 1) endCrop(true); }, move() {}, up() {} };
  return { tap() {}, move(e, x, y) {
    const [u, v] = share(x, y); if (!grip) { now.c = [clamp(was[0] + u - u0, 0, 1 - was[2]), clamp(was[1] + v - v0, 0, 1 - was[3]), was[2], was[3]]; paint(); return; }
    let [x0, y0, x1, y1] = [was[0], was[1], was[0] + was[2], was[1] + was[3]]; if (grip[0] === 0) x0 = clamp(u, 0, x1 - least); if (grip[0] === 1) x1 = clamp(u, x0 + least, 1); if (grip[1] === 0) y0 = clamp(v, 0, y1 - leastV); if (grip[1] === 1) y1 = clamp(v, y0 + leastV, 1);
    const k = now.ratio || (e.shiftKey ? (was[2] * f.w) / (was[3] * f.h) : 0); if (k) { const want = (k * f.h) / f.w; let W = x1 - x0, H = y1 - y0; if (grip[0] === 0.5) W = H * want; else H = W / want; const ax = grip[0] === 0 ? x1 : grip[0] === 1 ? x0 : (x0 + x1) / 2, ay = grip[1] === 0 ? y1 : grip[1] === 1 ? y0 : (y0 + y1) / 2, mw = grip[0] === 0 ? ax : grip[0] === 1 ? 1 - ax : 2 * Math.min(ax, 1 - ax), mh = grip[1] === 0 ? ay : grip[1] === 1 ? 1 - ay : 2 * Math.min(ay, 1 - ay), s = Math.min(1, mw / W, mh / H); W *= s; H *= s; x0 = grip[0] === 0 ? ax - W : grip[0] === 1 ? ax : ax - W / 2; y0 = grip[1] === 0 ? ay - H : grip[1] === 1 ? ay : ay - H / 2; x1 = x0 + W; y1 = y0 + H; }
    now.c = [x0, y0, x1 - x0, y1 - y0]; paint();
  }, up() {}, cancel() { now.c = was; paint(); } };
});
overlays.push((k) => {
  if (!now) return; const o = source(); if (!o) { now = B.crop = null; bar.hidden = true; return; } const z = B.cam.z, f = now.full, c = now.c, m = picture(o.src, 1e4), b = now.o, [mx, my] = toScreen(b.x + b.w / 2, b.y + b.h / 2), X = (f.x - b.x - b.w / 2) * z, Y = (f.y - b.y - b.h / 2) * z, W = f.w * z, H = f.h * z, cx = X + c[0] * W, cy = Y + c[1] * H, cw = c[2] * W, ch = c[3] * H;
  k.save(); k.fillStyle = look.light ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.5)'; k.fillRect(0, 0, B.size.w, B.size.h); k.translate(mx, my); if (b.rot) k.rotate((b.rot * Math.PI) / 180); if (m) { k.globalAlpha = 0.35; k.drawImage(m, X, Y, W, H); k.globalAlpha = 1; k.save(); k.beginPath(); k.rect(cx, cy, cw, ch); k.clip(); k.drawImage(m, X, Y, W, H); k.restore(); }
  k.strokeStyle = look.blue; k.lineWidth = 1.5; k.strokeRect(cx, cy, cw, ch); k.globalAlpha = 0.5; k.lineWidth = 1; k.strokeStyle = '#fff'; k.beginPath(); for (const t of [1 / 3, 2 / 3]) { k.moveTo(cx + cw * t, cy); k.lineTo(cx + cw * t, cy + ch); k.moveTo(cx, cy + ch * t); k.lineTo(cx + cw, cy + ch * t); } k.stroke(); k.globalAlpha = 1;
  k.fillStyle = '#fff'; k.strokeStyle = look.blue; k.lineWidth = 1.5; for (const [u, v] of GRIPS) { k.beginPath(); k.roundRect(cx + u * cw - 5, cy + v * ch - 5, 10, 10, 3); k.fill(); k.stroke(); } k.restore();
  const pts = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => onScreen(u, v)), low = Math.max(...pts.map((p) => p[1])), mid = (Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2; bar.style.left = Math.round(clamp(mid - bar.offsetWidth / 2, 8, B.size.w - bar.offsetWidth - 8)) + 'px'; bar.style.top = Math.round(clamp(low + 14, 60, B.size.h - bar.offsetHeight - 12)) + 'px';
});
on('crop', startCrop); on('tool', () => { if (now && B.tool !== 'select') endCrop(true); }); on('role', () => { if (now && !canEdit()) endCrop(false); });
