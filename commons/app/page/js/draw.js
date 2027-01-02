/* Draws objects on a canvas: the board itself, the little map and exported pictures all use this. Text goes to fillText only. */
import { GATE, corners, edgeOf, linePath } from './geo.js';
import { color, dark, inked, look, paper, setLook, textColor } from './thing-look.js';
import { FONT, LINE, foot, fontOf, layout, room, textSize, words } from './thing-text.js';
import { flatEnds, outlined } from './thing-outline.js';
import { drawCaptions, trace } from './thing-line.js';
import { kind, rank } from './kinds.js';
export { FONT, LINE, color, fontOf, layout, look, paper, room, setLook, textColor, textSize };

export function shapePath(c, o) {
  const { x, y, w, h } = o; c.beginPath(); const p = corners(o.k);
  if (p) { for (let i = 0; i < p.length; i += 2) c[i ? 'lineTo' : 'moveTo'](x + p[i] * w, y + p[i + 1] * h); c.closePath(); }
  else if (o.cr && (o.k === 'rect' || o.k === 'round')) c.roundRect(x, y, w, h, Math.min(o.cr, w / 2, h / 2)); else if (o.k === 'round') c.roundRect(x, y, w, h, Math.min(32, Math.min(w, h) * 0.18)); else if (o.k === 'ellipse') c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 7);
  else if (o.k === 'cylinder') { const e = h * 0.1; c.ellipse(x + w / 2, y + e, w / 2, e, 0, Math.PI, 0); c.lineTo(x + w, y + h - e); c.ellipse(x + w / 2, y + h - e, w / 2, e, 0, 0, Math.PI); c.closePath(); c.moveTo(x + w, y + e); c.ellipse(x + w / 2, y + e, w / 2, e, 0, 0, Math.PI); }
  else if (o.k === 'bubble') { const b = h * 0.8, r = Math.min(w, b) * 0.16; c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + b, r); c.arcTo(x + w, y + b, x, y + b, r); c.lineTo(x + w * 0.42, y + b); c.lineTo(x + w * 0.2, y + h); c.lineTo(x + w * 0.24, y + b); c.arcTo(x, y + b, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  else if (o.k === 'process') { c.rect(x, y, w, h); for (const u of [0.1, 0.9]) { c.moveTo(x + u * w, y); c.lineTo(x + u * w, y + h); } }
  else if (o.k === 'document') wave(c, x, y, w, h); else if (o.k === 'documents') { const d = Math.min(w, h) * 0.08; for (const i of [2, 1, 0]) wave(c, x + i * d, y + (2 - i) * d, w - 2 * d, h - 2 * d); }
  else if (o.k === 'delay') { const r = Math.min(w / 2, h / 2); c.moveTo(x, y); c.lineTo(x + w - r, y); c.ellipse(x + w - r, y + h / 2, r, h / 2, 0, -Math.PI / 2, Math.PI / 2); c.lineTo(x, y + h); c.closePath(); }
  else if (o.k === 'display') { const r = w * 0.16; c.moveTo(x, y + h / 2); c.lineTo(x + r, y); c.lineTo(x + w - r, y); c.ellipse(x + w - r, y + h / 2, r, h / 2, 0, -Math.PI / 2, Math.PI / 2); c.lineTo(x + r, y + h); c.closePath(); }
  else if (o.k === 'cloud') { const p = (u, v) => [x + u * w, y + v * h]; c.moveTo(...p(0.22, 0.94)); c.bezierCurveTo(...p(-0.04, 0.96), ...p(-0.06, 0.56), ...p(0.13, 0.5)); c.bezierCurveTo(...p(0.07, 0.2), ...p(0.32, 0.08), ...p(0.42, 0.24)); c.bezierCurveTo(...p(0.52, -0.08), ...p(0.86, 0), ...p(0.82, 0.36)); c.bezierCurveTo(...p(1.05, 0.38), ...p(1.06, 0.92), ...p(0.8, 0.94)); c.closePath(); }
  else if (o.k === 'braceleft' || o.k === 'braceright') { const l = o.k === 'braceleft', b = Math.min(w * 0.34, h * 0.3), r = Math.min(b / 2, h / 4), d = l ? 1 : -1, tip = l ? x : x + w, m = tip + d * b / 2, e = tip + d * b; c.moveTo(e, y); c.quadraticCurveTo(m, y, m, y + r); c.lineTo(m, y + h / 2 - r); c.quadraticCurveTo(m, y + h / 2, tip, y + h / 2); c.quadraticCurveTo(m, y + h / 2, m, y + h / 2 + r); c.lineTo(m, y + h - r); c.quadraticCurveTo(m, y + h, e, y + h); }
  else if (o.k.startsWith('bp')) work(c, o.k, x, y, w, h, !!o.tx);
  else c.rect(x, y, w, h);
}
// Signs for how work runs (BPMN)
function work(c, k, x, y, w, h, words) { // words: the sign makes room for them
  const X = x + w / 2, Y = y + h / 2, s = Math.min(w, h), f0 = words ? 0.7 : 1, up = words ? s * 0.17 : 0, oval = (f, a = w * f, b = h * f, y0 = Y) => { c.moveTo(X + a, y0); c.ellipse(X, y0, a, b, 0, 0, 2 * Math.PI); c.closePath(); }, way = (...p) => { for (let i = 0; i < p.length; i += 2) c[i ? 'lineTo' : 'moveTo'](X + p[i] * s * f0, Y - up + p[i + 1] * s * f0); };
  if (GATE.has(k)) { c.moveTo(X, y); c.lineTo(x + w, Y); c.lineTo(X, y + h); c.lineTo(x, Y); c.closePath(); if (k === 'bpone') { way(-0.13, -0.13, 0.13, 0.13); way(0.13, -0.13, -0.13, 0.13); } else if (k === 'bpall') { way(-0.19, 0, 0.19, 0); way(0, -0.19, 0, 0.19); } else oval(0, s * 0.17 * f0, s * 0.17 * f0, Y - up); return; }
  if (k === 'bpsub') { const b = Math.min(24, s * (s < 40 ? 0.42 : 0.18)), r = Math.min(32, s * 0.18), t = y + h - b; c.roundRect(x, y, w, h, r); c.rect(X - b / 2, t, b, b); c.moveTo(X - b * 0.28, t + b / 2); c.lineTo(X + b * 0.28, t + b / 2); c.moveTo(X, t + b * 0.22); c.lineTo(X, t + b * 0.78); return; }
  if (k === 'bpdata') { const d = s * 0.25; c.moveTo(x, y); c.lineTo(x + w - d, y); c.lineTo(x + w, y + d); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.closePath(); c.moveTo(x + w - d, y); c.lineTo(x + w - d, y + d); c.lineTo(x + w, y + d); return; }
  if (k === 'bpnote') { const d = Math.min(w * 0.2, 20); c.moveTo(x + d, y); c.lineTo(x, y); c.lineTo(x, y + h); c.lineTo(x + d, y + h); return; }
  oval(0.5); if (k === 'bpmid' || (s >= 40 && (k === 'bptime' || k === 'bpmail'))) oval(0.5 - Math.max(0.07, Math.min(0.16, 3 / s)));
  if (k === 'bptime') { oval(0, s * (words ? 0.2 : 0.29), s * (words ? 0.2 : 0.29), Y - up); way(0, -0.2, 0, 0, 0.13, 0.05); } if (k === 'bpmail') { way(-0.25, -0.16, 0.25, -0.16, 0.25, 0.16, -0.25, 0.16, -0.25, -0.16, 0, 0.04, 0.25, -0.16); }
}
function wave(c, x, y, w, h) { const b = y + h * 0.88; c.moveTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, b); c.bezierCurveTo(x + w * 0.7, y + h * 0.7, x + w * 0.35, y + h * 1.14, x, b); c.closePath(); }
const dashes = (c, o) => c.setLineDash(o.da === 1 ? [o.sw * 3.5, o.sw * 2.5] : o.da === 2 ? [0.01, o.sw * 2.2] : []);
export const cut = (kind, sw) => (7 + sw * 2.6) * ([0, 0.6, 0, 0, 0.9, 0.6, 1.3, 0.84][kind] || 0); // how much shorter the line is under its end
// The ends of a line, by their number in CAPS
export function head(c, kind, x, y, [dx, dy], sw, more = 0) { // more: that much wider on each side, for an outline
  if (!kind) return; const s = 7 + sw * 2.6, full = () => { c.fill(); if (more) { const w = c.lineWidth; c.lineWidth = more * 2; c.lineJoin = 'round'; c.stroke(); c.lineWidth = w; } };
  if (kind > 2) { // p: a place so far back from the tip, and so far to the side
    const p = (a, b) => [x - dx * a * s - dy * b * s, y - dy * a * s + dx * b * s], way = (...l) => { c.beginPath(); l.forEach((q, i) => c[i ? 'lineTo' : 'moveTo'](...p(...q))); }, ring = (a) => { c.beginPath(); c.arc(...p(a, 0), s * 0.42, 0, 7); c.stroke(); }, bar = (a) => { way([a, -0.6], [a, 0.6]); c.stroke(); }, foot = () => { way([0, -0.6], [1, 0], [0, 0.6]); c.stroke(); };
    c.lineCap = 'round'; c.lineJoin = 'round'; if (kind === 3) { way([0.85, -0.55], [0, 0], [0.85, 0.55]); c.stroke(); } else if (kind === 4) { way([0, 0], [0.9, -0.5], [0.9, 0.5]); c.closePath(); c.stroke(); } else if (kind < 7) { way([0, 0], [0.65, -0.42], [1.3, 0], [0.65, 0.42]); c.closePath(); if (kind === 5) full(); else c.stroke(); } else if (kind === 7) ring(0.42);
    else { if (kind === 9 || kind === 10 || kind === 11) foot(); if (kind === 8 || kind === 13 || kind === 12) bar(0.5); if (kind === 10) bar(1.2); if (kind === 12) bar(0.95); if (kind === 11) ring(1.42); if (kind === 13) ring(1.15); } return;
  }
  if (kind === 2) { c.beginPath(); c.arc(x, y, s * 0.42, 0, 7); full(); return; }
  c.beginPath(); c.moveTo(x, y); c.lineTo(x - dx * s - dy * s * 0.52, y - dy * s + dx * s * 0.52); c.lineTo(x - dx * s * 0.72, y - dy * s * 0.72); c.lineTo(x - dx * s + dy * s * 0.52, y - dy * s - dx * s * 0.52); c.closePath(); full();
}
function scribble(c, o) { c.fillStyle = textColor(o); c.globalAlpha *= 0.25; for (const [i, n] of [0.6, 0.72, 0.4].entries()) c.fillRect(o.x + (o.w * (1 - n)) / 2, o.y + o.h * (0.34 + i * 0.13), o.w * n, o.h * 0.05); c.globalAlpha /= 0.25; } // a private note of somebody else
// The soft shadow under paper: painted once, then only stretched
let soft = null; function shade() { if (soft) return soft; soft = document.createElement('canvas'); soft.width = soft.height = 128; const k = soft.getContext('2d'); k.shadowColor = '#000'; k.shadowBlur = 13; k.shadowOffsetX = 200; k.fillRect(16 - 200, 16, 96, 96); return soft; }
function sheet(c, o, x, y, s, rough) { const m = Math.min(o.w, o.h); if (m * s > 20 && !rough) { const a = c.globalAlpha; c.globalAlpha = a * (look.light ? 0.3 : 0.55); c.drawImage(shade(), x - o.w / 6 * 0.96, y - o.h / 6 + m * 0.035, o.w * 4 / 3 * 0.99, o.h * 4 / 3); c.globalAlpha = a; } c.fillStyle = paper(o.c); c.fillRect(x, y, o.w, o.h); }
// Under the text of a note: its tags and who wrote it
function footer(c, o, env) {
  const m = Math.min(o.w, o.h), f = foot(o); if (!f || m * env.scale < 46) return; const row = m * 0.1, fs = row * 0.62, x0 = o.x + m * 0.07, right = o.x + o.w - m * 0.07; let y = o.y + o.h - m * 0.045; c.textAlign = 'left'; c.textBaseline = 'middle';
  if (o.sa && env.who) { y -= row; c.font = `400 ${fs}px ${FONT}`; c.fillStyle = textColor(o); const a = c.globalAlpha; c.globalAlpha = a * 0.62; c.fillText(short(c, o.by ? env.who(o.by) : '', right - x0), x0, y + row * 0.55); c.globalAlpha = a; }
  if (o.tg?.length && env.tag) { y -= row; let x = x0; c.font = `600 ${fs}px ${FONT}`; const l = o.tg.map(env.tag).filter(Boolean); for (const [i, t] of l.entries()) { const last = i < l.length - 1 ? fs * 2 : 0, room = right - x - last; if (room < fs * 2.2) { c.fillStyle = textColor(o); c.fillText('+' + (l.length - i), x, y + row * 0.5); break; } const text = short(c, t.tx, room - fs), w = c.measureText(text).width + fs; c.fillStyle = paper(t.c); c.beginPath(); c.roundRect(x, y + row * 0.06, w, row * 0.86, row * 0.25); c.fill(); c.strokeStyle = 'rgba(0,0,0,.16)'; c.lineWidth = m * 0.004; c.stroke(); c.fillStyle = dark(paper(t.c)) ? '#fff' : '#1d1d1f'; c.fillText(text, x + fs / 2, y + row * 0.51); x += w + fs * 0.4; } }
}
export const short = (c, t, w) => { if (c.measureText(t).width <= w) return t; let a = 0, b = t.length; while (a < b) { const m = (a + b + 1) >> 1; if (c.measureText(t.slice(0, m) + '…').width <= w) a = m; else b = m - 1; } return t.slice(0, a) + '…'; };
const paths = new WeakMap(); // drawn strokes, kept as long as the object is the same
// env: {get, picture(src, want) -> image or null, scale (screen pixels for one unit), editing (id whose text is in the text field), cap (which text of a line), rough: small text as bars, while a full board moves,
//       and if there: who(id) -> name, tag(id) -> {tx, c}, crossed(line) -> the ways of lines under it}
function flat(c, o, s) { // too small to see more than its colour
  let f, h = o.h, a = 1 - (o.tr || 0); switch (o.t) { case 'note': case 'card': f = paper(o.c); break; case 'shape': f = color(o.fl); if (!f) { f = color(o.st); a = 0.45 * (1 - (o.sr || 0)); } break; case 'text': f = textColor(o); a *= 0.4; h *= 0.6; break; case 'emo': f = '#e0ab3a'; a = 0.8; break; case 'img': f = '#8d909c'; break; case 'node': f = look.ink; a = 0.5; break; case 'pen': f = color(o.c); a *= 0.35; break; default: return false; }
  if (!f) return true; const A = c.globalAlpha, w = Math.max(o.w, 0.7 / s); h = Math.max(h, 0.7 / s); if (a < 1) c.globalAlpha = A * a; c.fillStyle = f; c.fillRect(o.x, o.y, w, h); if (a < 1) c.globalAlpha = A; return true;
}
function thread(c, o, env, s, most) { // a line that short: straight, without its ends and words
  const p = linePath(o, env.get).pts, n = p.length, d = Math.max(Math.abs(p[n - 2] - p[0]), Math.abs(p[n - 1] - p[1])); if (d * s >= most || (n > 4 && d * s >= 3)) return false;
  const A = c.globalAlpha; c.globalAlpha = A * (1 - (o.sr || o.tr || 0)); c.strokeStyle = color(o.c) || look.ink; c.lineWidth = Math.max(o.sw, 0.7 / s); c.lineCap = 'butt'; c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(p[n - 2], p[n - 1]); c.stroke(); c.globalAlpha = A; return true;
}
export const drawObject = (c, o, env) => inked(o, env.get, () => drawIt(c, o, env));
function drawIt(c, o, env) {
  const s = env.scale, most = env.rough ? 9 : 4; if (!c.vector && (o.t === 'line' ? thread(c, o, env, s, most) : Math.max(o.w, o.h) * s < most && flat(c, o, s))) return; if (!o.rot || !('w' in o)) { draw(c, o, env, s); return; }
  const x = o.x + o.w / 2, y = o.y + o.h / 2; c.save(); c.translate(x, y); c.rotate((o.rot * Math.PI) / 180); c.translate(-x, -y); draw(c, o, env, s); c.restore();
}
function draw(c, o, env, s) {
  const A = c.globalAlpha, through = (v) => { c.globalAlpha = A * (1 - (v || 0)); };
  switch (o.t) {
    case 'note': {
      if (o.sk) { const d = Math.min(o.w, o.h) * 0.035; for (const n of [2, 1]) { sheet(c, o, o.x + d * n, o.y + d * n, s, env.rough); c.strokeStyle = 'rgba(0,0,0,.14)'; c.lineWidth = 1 / s; c.strokeRect(o.x + d * n, o.y + d * n, o.w, o.h); } } // a pile to take from
      sheet(c, o, o.x, o.y, s, env.rough); if (o.veil) scribble(c, o); else if (o.id !== env.editing) words(c, o, s, env.rough); footer(c, o, env); break;
    }
    case 'text': if (o.bg && o.bg !== 'none') { const d = o.fs * 0.28; through(o.tr); c.fillStyle = color(o.bg); c.beginPath(); c.roundRect(o.x - d, o.y - d * 0.5, o.w + 2 * d, o.h + d, d * 0.7); c.fill(); c.globalAlpha = A; } else through(o.tr); if (o.id !== env.editing) words(c, o, s, env.rough); c.globalAlpha = A; break;
    case 'shape': {
      shapePath(c, o); const f = color(o.fl), l = color(o.st); if (f && !o.k.startsWith('brace') && o.k !== 'bpnote') { through(o.tr); c.fillStyle = f; c.fill(); c.globalAlpha = A; }
      if (l) { through(o.sr); const w = Math.max(o.k === 'bpend' ? o.sw * 2.5 : o.sw, 0.7 / s), m = w + edgeOf(o); outlined(c, o, l, 1, [o.x - m, o.y - m, o.x + o.w + m, o.y + o.h + m], (c, more) => { shapePath(c, o); c.lineWidth = w + more * 2; c.lineJoin = 'round'; c.lineCap = o.da === 2 ? 'round' : 'butt'; if (!more) dashes(c, o); c.stroke(); c.setLineDash([]); }); c.globalAlpha = A; } // around dashes the outline is one band
      if (o.id !== env.editing) words(c, o, s, env.rough); break;
    }
    case 'pen': {
      const way = (p, X, Y) => { const q = o.p; p.moveTo(X(q[0]), Y(q[1])); if (q.length <= 4) p.lineTo(X(q[q.length - 2] + 0.01), Y(q[q.length - 1])); else { let i = 2; for (; i < q.length - 2; i += 2) p.quadraticCurveTo(X(q[i]), Y(q[i + 1]), X((q[i] + q[i + 2]) / 2), Y((q[i + 1] + q[i + 3]) / 2)); p.lineTo(X(q[i]), Y(q[i + 1])); } }; let q;
      const X = (v) => o.x + (v * o.w) / o.pw, Y = (v) => o.y + (v * o.h) / o.ph; if (c.vector) { c.beginPath(); way(c, X, Y); } else { let p = paths.get(o.p); if (!p) { way(p = new Path2D(), (v) => v, (v) => v); paths.set(o.p, p); } q = new Path2D(); q.addPath(p, new DOMMatrix([o.w / o.pw, 0, 0, o.h / o.ph, o.x, o.y])); }
      through(o.tr); if (o.fl && o.fl !== 'none') { c.fillStyle = color(o.fl); c.fill(q); } const w = Math.max(o.sw, 0.7 / s), m = w + edgeOf(o); outlined(c, o, color(o.c), o.hl ? 0.4 : 1, [o.x - m, o.y - m, o.x + o.w + m, o.y + o.h + m], (c, more) => {
        c.lineWidth = w + more * 2; c.lineCap = o.hl ? 'butt' : 'round'; c.lineJoin = 'round'; if (c.vector) { c.beginPath(); way(c, X, Y); if (more && o.hl) flatEnds(c, o.p, X, Y, more); c.stroke(); } else if (more && o.hl) { const p = new Path2D(q); flatEnds(p, o.p, X, Y, more); c.stroke(p); } else c.stroke(q);
      }); c.globalAlpha = A; break;
    }
    case 'line': {
      const l = linePath(o, env.get), p = l.pts, k = color(o.c), n = p.length; through(o.tr); const flat = o.da !== 2 && (o.ha || o.he), all = l.bez || p, X = all.filter((_, i) => i % 2 === 0), Y = all.filter((_, i) => i % 2), m = 12 + o.sw * 3 + edgeOf(o);
      outlined(c, o, k, 1, o.oc ? [Math.min(...X) - m, Math.min(...Y) - m, Math.max(...X) + m, Math.max(...Y) + m] : null, (c, more) => {
        c.lineWidth = Math.max(o.sw, 0.7 / s) + more * 2; c.lineJoin = 'round'; c.lineCap = flat ? 'butt' : 'round'; if (!more) dashes(c, o); c.beginPath(); const back = (kind) => cut(kind, o.sw) || (flat ? -more : 0), ca = back(o.ha), ce = back(o.he); // an outline goes on past a flat end
        trace(c, o, l, p[0] - l.da[0] * ca, p[1] - l.da[1] * ca, p[n - 2] - l.de[0] * ce, p[n - 1] - l.de[1] * ce, env); c.stroke(); c.setLineDash([]); head(c, o.ha, p[0], p[1], l.da, o.sw, more); head(c, o.he, p[n - 2], p[n - 1], l.de, o.sw, more);
      }); c.globalAlpha = A; if (o.tx || o.cs) drawCaptions(c, o, env); break;
    }
    case 'emo': { const f = Math.min(o.w, o.h) * 0.78; if (f * s < 2) break; c.font = `${f}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",${FONT}`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = look.ink; const m = c.measureText(o.tx); c.fillText(o.tx, o.x + o.w / 2, o.y + o.h / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2); break; }
    case 'img': {
      const [u, v, w, h] = (o.cp?.length ? o.cp : null) || [0, 0, 1, 1], p = env.picture(o.src, (Math.max(o.w, o.h) * s) / Math.max(0.05, Math.min(w, h))), form = o.ms || o.cr || o.bw, path = () => { if (o.ms) shapePath(c, { ...o, k: o.ms }); else shapePath(c, { ...o, k: 'rect' }); }; through(o.tr); if (form) { path(); if (o.ms || o.cr) { c.save(); c.clip(); } }
      if (p && p !== 'bad') { c.imageSmoothingQuality = 'high'; if (o.cp?.length) c.drawImage(p, u * p.width, v * p.height, w * p.width, h * p.height, o.x, o.y, o.w, o.h); else c.drawImage(p, o.x, o.y, o.w, o.h); } else { c.fillStyle = look.light ? '#e4e4ea' : '#2a2a33'; c.fillRect(o.x, o.y, o.w, o.h); if (p === 'bad' && o.w * s > 70) { c.fillStyle = look.light ? '#1d1d1f' : '#f1f1f5'; c.font = `${13 / s}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Picture missing', o.x + o.w / 2, o.y + o.h / 2); } }
      if (o.ms || o.cr) c.restore(); if (o.bw) { path(); c.strokeStyle = color(o.bc || 'auto'); c.lineWidth = o.bw; c.lineJoin = o.ms ? 'round' : 'miter'; c.stroke(); } c.globalAlpha = A; break;
    }
    case 'frame': {
      c.fillStyle = color(o.fl) || (look.light ? '#ffffff' : '#18181d'); c.fillRect(o.x, o.y, o.w, o.h); c.strokeStyle = look.light ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.17)'; c.lineWidth = 1 / s; c.strokeRect(o.x, o.y, o.w, o.h);
      if (o.hd && o.w * s > 70) { const f = 13 / s; c.font = `400 ${f}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = look.light ? '#67676c' : '#90909d'; c.fillText('Hidden', o.x + o.w / 2, o.y + o.h / 2); } break;
    }
    default: c.save(); kind(o).draw?.(c, o, env, s); c.restore();
  }
}
export function frameTitle(c, o, s) { // always equally big on the screen
  if (o.w * s < 34 || !o.tx) return; const f = 13 / s; c.font = `600 ${f}px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillStyle = look.light ? '#67676c' : '#90909d'; c.fillText(short(c, o.tx, o.w), o.x, o.y - 7 / s);
}
export const byLayer = (a, b) => rank(a) - rank(b) || a.z - b.z || (a.id < b.id ? -1 : 1);
