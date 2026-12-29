/* Drawings without pixels: a stand-in for the canvas that writes down what draw.js draws, and makes an SVG of it (thing-pdf.js makes PDF pages).
   Words, names and links in it come from other people: every one goes out through x() or as numbers, and only links to the web or to mail leave. */
import { link as okLink } from '../shared/schema.js';

const pad = document.createElement('canvas').getContext('2d'), tint = new Map(), r2 = (v) => Math.round(v * 100) / 100 || 0, K = 0.5522847;
export const goesOut = (u) => typeof u === 'string' && /^(https?:\/\/|mailto:)/i.test(u) && okLink(u) === u;
export function rgb(v) { // any colour of a canvas -> [r, g, b, a], the first three 0 to 255
  let c = tint.get(v); if (!c) { pad.fillStyle = '#000'; pad.fillStyle = v; const s = pad.fillStyle, m = /^#(..)(..)(..)$/.exec(s), n = m ? m.slice(1).map((h) => parseInt(h, 16)) : (s.match(/[\d.]+/g) || [0, 0, 0]).map(Number); c = [n[0], n[1], n[2], n[3] ?? 1]; if (tint.size > 500) tint.clear(); tint.set(v, c); } return c;
}
export const measure = (font, t) => { if (pad.font !== font) pad.font = font; pad.textBaseline = 'alphabetic'; return pad.measureText(t); };
const NEW = { fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalAlpha: 1, font: '10px sans-serif', textAlign: 'left', textBaseline: 'alphabetic', dash: [] };

export class Recorder { // ops: {k: 'path'|'text'|'img'|'clip'|'push'|'pop'|'a'|'/a'|'group', ...}, all places already in the units of the page
  constructor(m = [1, 0, 0, 1, 0, 0]) { this.vector = true; this.ops = []; this.m = m; this.old = []; this.way = []; this.at = null; Object.assign(this, NEW); }
  save() { const s = { m: this.m }; for (const k in NEW) s[k] = this[k]; this.old.push(s); this.ops.push({ k: 'push' }); }
  restore() { const s = this.old.pop(); if (!s) return; Object.assign(this, s); this.ops.push({ k: 'pop' }); }
  transform(a, b, c, d, e, f) { const m = this.m; this.m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; }
  translate(x, y) { this.transform(1, 0, 0, 1, x, y); } scale(x, y) { this.transform(x, 0, 0, y, 0, 0); } rotate(a) { const c = Math.cos(a), s = Math.sin(a); this.transform(c, s, -s, c, 0, 0); }
  p(x, y) { const m = this.m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  get grow() { const m = this.m; return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); }
  // ---- the path
  beginPath() { this.way = []; this.at = this.first = null; }
  moveTo(x, y) { this.way.push(['M', ...this.p(x, y)]); this.at = this.first = [x, y]; }
  lineTo(x, y) { if (!this.at) { this.moveTo(x, y); return; } this.way.push(['L', ...this.p(x, y)]); this.at = [x, y]; }
  bezierCurveTo(a, b, c, d, x, y) { if (!this.at) this.moveTo(a, b); this.way.push(['C', ...this.p(a, b), ...this.p(c, d), ...this.p(x, y)]); this.at = [x, y]; }
  quadraticCurveTo(a, b, x, y) { if (!this.at) this.moveTo(a, b); const [u, v] = this.at; this.bezierCurveTo(u + ((a - u) * 2) / 3, v + ((b - v) * 2) / 3, x + ((a - x) * 2) / 3, y + ((b - y) * 2) / 3, x, y); }
  closePath() { if (this.at) { this.way.push(['Z']); this.at = this.first; } }
  rect(x, y, w, h) { this.moveTo(x, y); this.lineTo(x + w, y); this.lineTo(x + w, y + h); this.lineTo(x, y + h); this.closePath(); }
  ellipse(x, y, a, b, turn, from, to, back = false) {
    const full = 2 * Math.PI; let d = to - from; if (!back && d >= full) d = full; else if (back && d <= -full) d = -full; else { d %= full; if (!back && d < 0) d += full; if (back && d > 0) d -= full; } const C = Math.cos(turn), S = Math.sin(turn), n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) - 1e-9)), e = d / n, h = (4 / 3) * Math.tan(e / 4), q = (u, v) => [x + a * u * C - b * v * S, y + a * u * S + b * v * C];
    let t = from; this.lineTo(...q(Math.cos(t), Math.sin(t))); for (let i = 0; i < n; i++, t += e) { const c = Math.cos(t), s = Math.sin(t), c2 = Math.cos(t + e), s2 = Math.sin(t + e); this.bezierCurveTo(...q(c - h * s, s + h * c), ...q(c2 + h * s2, s2 - h * c2), ...q(c2, s2)); }
  }
  arc(x, y, r, from, to, back) { this.ellipse(x, y, r, r, 0, from, to, back); }
  arcTo(x1, y1, x2, y2, r) {
    if (!this.at) this.moveTo(x1, y1); const [x0, y0] = this.at, a = Math.hypot(x0 - x1, y0 - y1), b = Math.hypot(x2 - x1, y2 - y1), ux = (x0 - x1) / a, uy = (y0 - y1) / a, vx = (x2 - x1) / b, vy = (y2 - y1) / b, cross = ux * vy - uy * vx; if (!(a > 0 && b > 0 && r > 0) || Math.abs(cross) < 1e-6) { this.lineTo(x1, y1); return; }
    const half = Math.acos(Math.max(-1, Math.min(1, ux * vx + uy * vy))) / 2, d = r / Math.tan(half), sx = x1 + ux * d, sy = y1 + uy * d, ex = x1 + vx * d, ey = y1 + vy * d, l = r / Math.sin(half), mx = ux + vx, my = uy + vy, mm = Math.hypot(mx, my), cx = x1 + (mx / mm) * l, cy = y1 + (my / mm) * l; this.lineTo(sx, sy); this.arc(cx, cy, r, Math.atan2(sy - cy, sx - cx), Math.atan2(ey - cy, ex - cx), cross > 0);
  }
  roundRect(x, y, w, h, r = 0) {
    let [a, b, c, d] = Array.isArray(r) ? (r.length === 1 ? [r[0], r[0], r[0], r[0]] : r.length === 2 ? [r[0], r[1], r[0], r[1]] : r.length === 3 ? [r[0], r[1], r[2], r[1]] : r) : [r, r, r, r]; const f = Math.min(1, w / Math.max(a + b, c + d, 1e-9), h / Math.max(a + d, b + c, 1e-9)); a *= f; b *= f; c *= f; d *= f; const k = 1 - K; this.moveTo(x + a, y); this.lineTo(x + w - b, y); if (b) this.bezierCurveTo(x + w - b * k, y, x + w, y + b * k, x + w, y + b); this.lineTo(x + w, y + h - c); if (c) this.bezierCurveTo(x + w, y + h - c * k, x + w - c * k, y + h, x + w - c, y + h); this.lineTo(x + d, y + h); if (d) this.bezierCurveTo(x + d * k, y + h, x, y + h - d * k, x, y + h - d); this.lineTo(x, y + a); if (a) this.bezierCurveTo(x, y + a * k, x + a * k, y, x + a, y); this.closePath();
  }
  setLineDash(l) { this.dash = [...l]; } getLineDash() { return this.dash; }
  fill() { this.paint(this.way, true); } stroke() { this.paint(this.way, false); } clip() { this.ops.push({ k: 'clip', d: this.way }); }
  paint(d, inside) { const c = rgb(inside ? this.fillStyle : this.strokeStyle), a = c[3] * this.globalAlpha; if (!d.length || a <= 0.002) return; this.ops.push(inside ? { k: 'path', d, fill: c, a } : { k: 'path', d, line: c, a, lw: this.lineWidth * this.grow, cap: this.lineCap, join: this.lineJoin, dash: this.dash.map((v) => v * this.grow) }); }
  box(x, y, w, h) { return [['M', ...this.p(x, y)], ['L', ...this.p(x + w, y)], ['L', ...this.p(x + w, y + h)], ['L', ...this.p(x, y + h)], ['Z']]; }
  fillRect(x, y, w, h) { this.paint(this.box(x, y, w, h), true); } strokeRect(x, y, w, h) { this.paint(this.box(x, y, w, h), false); } clearRect() { /* nothing lies below */ }
  // ---- words and pictures
  measureText(t) { return measure(this.font, t); }
  fillText(t, x, y) {
    t = String(t); if (!t.trim()) return; const f = /^(?:(italic|normal|oblique) )?(?:(\d+|bold|normal) )?([\d.]+)px (.*)$/.exec(this.font), c = rgb(this.fillStyle), a = c[3] * this.globalAlpha; if (!f || a <= 0.002) return; const m = measure(this.font, t), w = m.width; if (this.textAlign === 'center') x -= w / 2; else if (this.textAlign === 'right' || this.textAlign === 'end') x -= w;
    if (this.textBaseline !== 'alphabetic') { const up = m.actualBoundingBoxAscent; pad.textBaseline = this.textBaseline; y += up - pad.measureText(t).actualBoundingBoxAscent; pad.textBaseline = 'alphabetic'; }
    const [e, g] = this.p(x, y); this.ops.push({ k: 'text', t, m: [this.m[0], this.m[1], this.m[2], this.m[3], e, g], font: this.font, size: +f[3], heavy: f[2] === 'bold' ? 700 : +f[2] || 400, slant: f[1] === 'italic', fam: f[4], w, fill: c, a, ...(this.href && !this.whole ? { url: this.href } : {}) });
  }
  drawImage(p, ...v) { if (!p?.id) return; /* the soft shadow of a note */ const [sx, sy, sw, sh, x, y, w, h] = v.length > 4 ? v : [0, 0, p.width, p.height, ...v]; this.ops.push({ k: 'img', pic: p, sx: sx / p.width, sy: sy / p.height, sw: sw / p.width, sh: sh / p.height, m: [this.m[0] * w, this.m[1] * w, this.m[2] * h, this.m[3] * h, ...this.p(x, y)], a: this.globalAlpha }); }
  // Two layers as one thing: `over` as it is, `under` only where `over` paints nothing; a: how much of both is seen
  group(a, under, over) { const all = this.ops, take = (f) => { this.ops = []; f(); const l = this.ops; this.ops = all; return l; }, u = take(under), o = take(over); if (a > 0.002) all.push({ k: 'group', a, under: u, over: o }); }
  link(u) { this.href = goesOut(u) ? u : ''; } // for the words that come now
  begin(u, box) { this.whole = goesOut(u) ? u : ''; if (this.whole) { const [x, y, w, h] = box, l = [this.p(x, y), this.p(x + w, y), this.p(x + w, y + h), this.p(x, y + h)]; this.ops.push({ k: 'a', url: u, box: [Math.min(...l.map((q) => q[0])), Math.min(...l.map((q) => q[1])), Math.max(...l.map((q) => q[0])), Math.max(...l.map((q) => q[1]))] }); } } // a thing that leads somewhere
  end() { if (this.whole) this.ops.push({ k: '/a' }); this.whole = ''; }
}

// ---- SVG
const x = (s) => String(s).toWellFormed().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const way = (d) => d.map(([k, ...v]) => k + v.map(r2).join(' ')).join(''), hue = (c) => `rgb(${c[0]},${c[1]},${c[2]})`, clear = (a, n) => (a < 0.999 ? ` ${n}="${Math.round(a * 1000) / 1000}"` : '');
export function svgOf(ops, w, h, o = {}) { // o: {back: colour, title, pics: Map id -> {url, w, h}}
  const out = [], defs = [], used = new Set(), open = []; let n = 0; if (o.back) { const c = rgb(o.back); out.push(`<rect width="${r2(w)}" height="${r2(h)}" fill="${hue(c)}"/>`); }
  const line = (p, as) => (p.fill ? `<path d="${way(p.d)}" fill="${as || hue(p.fill)}"${clear(as ? 1 : p.a, 'fill-opacity')}/>` : `<path d="${way(p.d)}" fill="none" stroke="${as || hue(p.line)}"${clear(as ? 1 : p.a, 'stroke-opacity')} stroke-width="${r2(p.lw)}"${p.cap !== 'butt' ? ` stroke-linecap="${p.cap}"` : ''}${p.join !== 'miter' ? ` stroke-linejoin="${p.join}"` : ''}${p.dash.length ? ` stroke-dasharray="${p.dash.map(r2).join(' ')}"` : ''}/>`);
  for (const p of ops) {
    if (p.k === 'push') open.push(0); else if (p.k === 'pop') { for (let i = open.pop() || 0; i > 0; i--) out.push('</g>'); } else if (p.k === 'clip') { defs.push(`<clipPath id="c${++n}"><path d="${way(p.d)}"/></clipPath>`); out.push(`<g clip-path="url(#c${n})">`); if (open.length) open[open.length - 1]++; else open.push(1); } else if (p.k === 'a') out.push(`<a href="${x(p.url)}" target="_blank" rel="noopener noreferrer">`); else if (p.k === '/a') out.push('</a>');
    else if (p.k === 'path') out.push(line(p));
    else if (p.k === 'group') { const see = p.over.some((q) => q.a < 0.999), full = `x="0" y="0" width="${r2(w)}" height="${r2(h)}"`; if (see) defs.push(`<mask id="m${++n}" maskUnits="userSpaceOnUse" ${full}><rect ${full} fill="#fff"/>${p.over.map((q) => line(q, '#000')).join('')}</mask>`); out.push(`<g${clear(p.a, 'opacity')}>${see ? `<g mask="url(#m${n})">` : ''}${p.under.map((q) => line(q)).join('')}${see ? '</g>' : ''}${p.over.map((q) => line(q)).join('')}</g>`); }
    else if (p.k === 'text') { const [a, b, c, d, e, f] = p.m, flat = !b && !c && Math.abs(a - d) < 1e-9, s = `<text ${flat ? `x="${r2(e)}" y="${r2(f)}"` : `transform="matrix(${[a, b, c, d].map((v) => Math.round(v * 1e5) / 1e5).join(' ')} ${r2(e)} ${r2(f)})"`} font-family="${x(p.fam)}" font-size="${r2(p.size * (flat ? a : 1))}"${p.heavy !== 400 ? ` font-weight="${p.heavy}"` : ''}${p.slant ? ' font-style="italic"' : ''} fill="${hue(p.fill)}"${clear(p.a, 'fill-opacity')} textLength="${r2(p.w * (flat ? a : 1))}" lengthAdjust="spacingAndGlyphs" xml:space="preserve">${x(p.t)}</text>`; out.push(p.url ? `<a href="${x(p.url)}" target="_blank" rel="noopener noreferrer">${s}</a>` : s); }
    else if (p.k === 'img') { const q = o.pics?.get(p.pic.id); if (!q) continue; if (!used.has(p.pic.id)) { used.add(p.pic.id); defs.push(`<image id="p${used.size}" width="1" height="1" preserveAspectRatio="none" href="${x(q.url)}"/>`); } const id = [...used].indexOf(p.pic.id) + 1; out.push(`<g transform="matrix(${p.m.map((v) => Math.round(v * 1000) / 1000).join(' ')})"${clear(p.a, 'opacity')}><svg width="1" height="1" viewBox="${[p.sx, p.sy, p.sw, p.sh].map((v) => Math.round(v * 1e5) / 1e5).join(' ')}" preserveAspectRatio="none"><use href="#p${id}"/></svg></g>`); }
  }
  while (open.length) for (let i = open.pop(); i > 0; i--) out.push('</g>');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${r2(w)}" height="${r2(h)}" viewBox="0 0 ${r2(w)} ${r2(h)}">${o.title ? `<title>${x(o.title)}</title>` : ''}${defs.length ? `<defs>${defs.join('')}</defs>` : ''}\n${out.join('\n')}\n</svg>\n`;
}
