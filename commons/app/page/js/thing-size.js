/* The size of strokes: one control (samples, a slider and a number that can be typed) for every tool that draws a line and for what is
   selected, and beside the tools two buttons: the size in the hand, and the outline (a second colour along both edges). A new tool with a size is one row in SIZED. */
import { INKS, LIMITS } from '../shared/schema.js';
import { color } from './draw.js';
import { $, B, S, canEdit, el, gesture, on, saveStyle } from './core.js';
import { field, pop, swatches, widths } from './ui.js';
import { stage } from './view.js';

const LEAST = 1, STEPS = 200, near = (v, s) => Math.round(v / s) * s, tidy = (v) => near(v, v < 10 ? 0.5 : v < 100 ? 1 : v < 300 ? 5 : 10);
export const nice = (v) => String(Math.round(v * 100) / 100);
// The slider is fine for thin strokes and coarse for thick ones; with zero its first place means "none"
const placeOf = (v, max) => (v <= 0 ? 0 : Math.max(1, Math.min(STEPS, Math.round((STEPS * Math.log(Math.max(LEAST, v) / LEAST)) / Math.log(max / LEAST))))), atPlace = (p, max, zero) => (p <= 0 && zero ? 0 : Math.max(LEAST, Math.min(max, tidy(LEAST * (max / LEAST) ** (p / STEPS)))));
// The next size up or down, in steps that fit it
export function next(v, d, max = LIMITS.stroke, zero = false) {
  const s = (d > 0 ? v < 10 : v <= 10) ? 0.5 : (d > 0 ? v < 30 : v <= 30) ? 1 : (d > 0 ? v < 100 : v <= 100) ? 5 : (d > 0 ? v < 300 : v <= 300) ? 10 : 50, n = d > 0 ? (Math.floor(v / s + 1e-6) + 1) * s : (Math.ceil(v / s - 1e-6) - 1) * s;
  return Math.max(zero ? 0 : LEAST, Math.min(max, n));
}
// value: undefined when the selected things differ. run(size, {gesture}): one pull at the slider or one typed number is one step back
export function sizer(value, run, o = {}) {
  const max = o.max || LIMITS.stroke, label = o.label || 'Size', box = el('div', 'sizer'), bar = el('input'), n = el('input', 'num'), row = field(label, bar); let v = value, g = null, chips = null;
  const samples = () => { if (!o.samples) return; const w = widths(o.samples, v, (x) => set(x)); chips ? chips.replaceWith(w) : box.append(w); chips = w; };
  const show = (typing) => { const p = v === undefined ? 0 : placeOf(v, max); bar.value = p; bar.style.setProperty('--p', (p / STEPS) * 100 + '%'); bar.setAttribute('aria-valuetext', v === undefined ? 'Different' : v ? nice(v) : 'None'); if (!typing) n.value = v === undefined ? '' : nice(v); if (chips) [...chips.children].forEach((b, i) => { b.classList.toggle('on', o.samples[i] === v); b.setAttribute('aria-pressed', String(o.samples[i] === v)); }); };
  const set = (x, typing) => { if (x === v) { show(typing); return; } v = x; show(typing); run(v, { gesture: g || gesture() }); };
  const read = () => { const t = n.value.trim().replace(',', '.'), x = Number(t); return !t || !Number.isFinite(x) || x < 0 ? undefined : Math.round(x * 100) / 100; };
  bar.type = 'range'; bar.min = 0; bar.max = STEPS; bar.step = 1; bar.setAttribute('aria-label', label); bar.oninput = () => { g ||= gesture(); set(atPlace(+bar.value, max, o.zero)); }; bar.onchange = () => { g = null; };
  n.type = 'text'; n.inputMode = 'decimal'; n.maxLength = 7; n.autocomplete = 'off'; n.placeholder = '–'; n.title = `Any size from ${o.zero ? 0 : LEAST} to ${max}`; n.setAttribute('aria-label', `${label}: a number`); n.onfocus = () => { g = gesture(); n.select(); }; n.onblur = () => { g = null; };
  n.oninput = () => { const x = read(); if (x !== undefined && x <= max && (x >= LEAST || (o.zero && x === 0 && n.value.trim() === '0'))) set(x, true); }; n.onchange = () => { const x = read(); if (x === undefined) show(); else set(o.zero && !x ? 0 : Math.max(LEAST, Math.min(max, x))); };
  n.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); n.onchange(); n.select(); } };
  for (const f of [bar, n]) f.addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowDown: -1, ...(f === bar ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }[e.key]; if (!d || e.ctrlKey || e.altKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); set(next(v ?? LEAST, d, max, o.zero)); });
  samples(); row.classList.add('sliding'); row.append(n); box.append(row); show(); return box;
}

// Pens and markers are kept in threes: the one in the hand gets the size
const kept = (key) => (s, v) => { const now = s[key], l = s[key + '3']; now.sw = v; if (Array.isArray(l) && l[now.i || 0]) l[now.i || 0] = [now.c, v]; };
export const SIZED = { // tool: what it is called, its samples, its size now, where a new one goes, its colour; screen: measured on the screen, not on the board
  pen: { name: 'Size of the pen', samples: [1, 3, 6, 12], get: (s) => s.pen.sw, set: kept('pen'), c: (s) => s.pen.c, ring: true },
  marker: { name: 'Size of the marker', samples: [10, 18, 30, 60], get: (s) => s.mark.sw, set: kept('mark'), c: (s) => s.mark.c, ring: true },
  eraser: { name: 'Size of the eraser', samples: [10, 18, 40, 80], get: (s) => s.rubber || 18, set: (s, v) => { s.rubber = v; }, screen: true, ring: true },
  line: { name: 'Size of the line', samples: [1, 2, 4, 8], get: (s) => s.line.sw, set: (s, v) => { s.line.sw = v; }, c: (s) => s.line.c },
  shape: { name: 'Size of the border', samples: [1, 2, 4, 8], get: (s) => s.sw || 2, set: (s, v) => { s.sw = v; }, c: (s) => (s.st === 'none' ? 'auto' : s.st) },
};
export const sizeOf = (t) => SIZED[t].get(B.style);
export function setSize(t, v) { SIZED[t].set(B.style, v); saveStyle(); chip(); }
export const toolSizer = (t) => sizer(sizeOf(t), (v) => setSize(t, v), { samples: SIZED[t].samples, max: SIZED[t].max });
// The ring at the mouse: how wide it will draw, in points on the screen, or 0
export const ringOf = () => { const T = SIZED[B.tool]; return T?.ring ? sizeOf(B.tool) * (T.screen ? 1 : B.cam.z) : 0; };

// ---- the outline of a stroke: on or off, its colour and its width. In the hand it is kept with the tool (oc, ow go into everything it draws),
// what it was before it went off in style.outs
const HOLDS = { pen: (s) => s.pen, marker: (s) => s.mark, line: (s) => s.line, shape: (s) => (s.edge ||= {}) }, WIDE = [1, 2, 4, 8];
export const other = (c) => (!c || c === 'auto' || c === 'none' ? 'blue' : 'auto'); // a colour that shows beside this one
export const edgeOfTool = (t) => { const h = HOLDS[t](B.style); return h.oc ? { oc: h.oc, ow: h.ow || 2 } : null; };
export function setEdge(t, v) { // v: {oc, ow}, or null: off
  const s = B.style, h = HOLDS[t](s); s.outs ||= {}; if (v) { h.oc = v.oc; h.ow = v.ow; s.outs[t] = { ...v }; if (t === 'shape' && s.st === 'none') s.st = 'auto'; } else { if (h.oc) s.outs[t] = { oc: h.oc, ow: h.ow || 2 }; delete h.oc; delete h.ow; } saveStyle();
}
export const lastEdge = (t) => B.style.outs?.[t] || { oc: other(t && SIZED[t].c(B.style)), ow: 2 };
// now: {oc, ow} (undefined: they differ), or null when there is none; first: what "On" begins with; run({oc, ow} or null, {gesture})
export function edgePanel(now, first, run) {
  const box = el('div', 'edges'); let v = now; const go = (n, o, again) => { v = n; run(n, o); if (again) draw(true); };
  const draw = (back) => {
    const on = S.seg([[0, 'Off'], [1, 'On']], v ? 1 : 0, (x) => { if (!!x !== !!v) go(x ? { ...first() } : null, { gesture: gesture() }, true); }, 'Outline'), w = v || first();
    box.replaceChildren(field('Outline', on), swatches(INKS, v ? v.oc : undefined, (oc) => go({ ow: w.ow || 2, ...v, oc }, { gesture: gesture() }, !v), { cols: 6, label: 'Colour of the outline' }), sizer(v ? v.ow : w.ow, (ow, o) => go({ oc: w.oc || 'auto', ...v, ow }, o, !v), { samples: WIDE, label: 'Width' })); if (back) box.querySelector('button.on, button[aria-pressed="true"], button')?.focus({ preventScroll: true });
  };
  draw(); return box;
}

// ---- the two buttons beside the tools
const both = el('div'), b = el('button', 'float'), spot = el('i'), num = el('span'), e = el('button', 'float'), rim = el('i'); both.id = 'strokes'; both.hidden = true; b.id = 'size'; e.id = 'edge'; b.type = e.type = 'button'; b.append(spot, num); e.append(rim, el('span', '', 'Outline')); both.append(b, e); stage.append(both); for (const n of [b, e]) n.setAttribute('aria-haspopup', 'dialog');
b.onclick = () => { const t = B.tool; if (SIZED[t]) pop(b, toolSizer(t), { side: 'right', label: SIZED[t].name }); };
e.onclick = () => { const t = B.tool; if (!HOLDS[t]) return; const p = pop(e, edgePanel(edgeOfTool(t), () => lastEdge(t), (v) => setEdge(t, v)), { side: 'right', label: 'Outline of ' + SIZED[t].name.replace(/^Size of /, '') }); if (p !== null && !edgeOfTool(t)) document.querySelector('.pop .edges .seg button:last-child')?.click(); }; // one press and it is on
function chip() {
  const t = B.tool, T = SIZED[t], tools = $('#tools'), at = tools.querySelector(`[data-t="${t}"]`); both.hidden = !T || !at || !canEdit() || tools.hidden; if (both.hidden) return;
  const v = sizeOf(t), round = !T.c, d = round ? Math.max(5, Math.min(22, v / 3)) : Math.max(2, Math.min(18, v)), c = T.c ? color(T.c(B.style)) : ''; num.textContent = nice(v); b.title = `${T.name} ([ and ])`; b.setAttribute('aria-label', `${T.name}: ${nice(v)}`); b.classList.toggle('hollow', round); spot.style.width = (round ? d : 26) + 'px'; spot.style.height = d + 'px'; spot.style.setProperty('--c', c || 'transparent');
  e.hidden = !HOLDS[t]; if (!e.hidden) { const o = edgeOfTool(t), name = 'Outline of ' + T.name.replace(/^Size of /, ''); e.title = name; e.setAttribute('aria-label', `${name}: ${o ? 'on' : 'off'}`); e.classList.toggle('on', !!o); rim.style.setProperty('--c', c); rim.style.setProperty('--o', o ? color(o.oc) : 'transparent'); }
  const S0 = stage.getBoundingClientRect(), A = tools.getBoundingClientRect(), a = at.getBoundingClientRect(), flat = A.width > A.height; both.classList.toggle('flat', flat); const w = both.offsetWidth, h = both.offsetHeight, x = flat ? a.left + a.width / 2 - w / 2 : A.right + 8, y = flat ? A.top - h - 8 : a.top + a.height / 2 - b.offsetHeight / 2;
  both.style.left = Math.round(Math.max(8, Math.min(x - S0.left, S0.width - w - 8))) + 'px'; both.style.top = Math.round(Math.max(8, Math.min(y - S0.top, S0.height - h - 8))) + 'px';
}
for (const n of ['tool', 'kept', 'change', 'role', 'welcome']) on(n, () => { if (n !== 'change' || both.hidden === !!SIZED[B.tool]) chip(); });
addEventListener('resize', () => requestAnimationFrame(chip)); addEventListener('look', () => requestAnimationFrame(chip)); $('#tools').addEventListener('scroll', chip, { passive: true });
