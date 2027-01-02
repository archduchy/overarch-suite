/* Small time-savers: a tool that stays in the hand (Q), everything of one kind, text a size larger or smaller, a colour taken from the board (I),
   and zooming to an area (Z). Their names and keys are rows in actions.js. */
import { B, S, covered, get, layers, movable, on, saveStyle, say, selected, toBoard } from './core.js';
import { INKS, FILLS, NOTE_COLORS } from '../shared/schema.js';
import { color, paper, textColor } from './thing-look.js';
import { hueOf, thoughtSize } from './kind-mind.js';
import { dress, picks, sizeIn } from './kind-table.js';
import { kind } from './kinds.js';
import { TEXT_SIZES, style } from './acts.js';
import { TOOLS, setTool } from './tools.js';
import { flush } from './text.js';
import { layout } from './thing-text.js';
import { colorAt, loose, showBox, thingAt, zoomAt } from './view.js';

// ---- a tool that stays: ten notes in a row
export function keepTool() {
  if (B.tool === 'select') { S.toast('Take a tool first, then Q keeps it in the hand'); return; } if (TOOLS[B.tool].stays) { S.toast('This tool stays in the hand anyway'); return; }
  B.stay = !B.stay; say('tool');
}

// ---- the colour a thing is known by, and everything that has it
const mainOf = (o) => (o.t === 'shape' ? ((!o.fl || o.fl === 'none') && o.st && o.st !== 'none' ? 'st' : 'fl') : o.t === 'frame' ? 'fl' : kind(o).style.includes('c') ? 'c' : ''); // '': it has none (pictures, tables)
const colourOf = (o) => { const k = mainOf(o); return !k ? '' : o.t === 'node' ? hueOf(o) : o[k] || (k === 'fl' ? 'none' : 'auto'); };
export function like(colour) { // -> ids of all things of the kind that is selected (and of its colour), without locked ones and those somebody has in the hand
  const l = selected(), a = l[0]; if (!a || l.some((o) => o.t !== a.t)) return []; const c = colour ? colourOf(a) : ''; if (colour && (!c || l.some((o) => colourOf(o) !== c))) return [];
  return layers().filter((id) => { const o = get(id); return o && o.t === a.t && !o.lk && !covered(o) && !B.holder(id) && (!colour || colourOf(o) === c); });
}

// ---- text one size larger or smaller, each thing from its own size
const shown = (o) => o.fs || (o.t === 'line' ? 14 : o.t === 'node' ? thoughtSize(o) : layout(o).fs), sized = (o) => kind(o).style.includes('fs') && movable(o);
const next = (v, d) => (d > 0 ? TEXT_SIZES.find((s) => s > v + 0.01) : TEXT_SIZES.findLast((s) => s < v - 0.01)) || v;
export const hasSize = () => !!picks() || selected().some(sized);
export function sizeText(d) {
  flush(); if (!hasSize()) return; if (picks()) { dress((p) => ({ fs: next(sizeIn(p), d) })); return; }
  style((o) => ({ fs: next(shown(o), d) })); const l = selected(), fs = l[0].fs; if (l.every((o) => o.t === 'text' && o.fs === fs)) { B.style.text.fs = fs; saveStyle(); }
}
on('textsize', sizeText); // while somebody writes

// ---- tools for one use: afterwards the one from before is back, and what was selected stays selected
let was = 'select', stayed = false;
export function takeTool(t) { if (B.tool !== t && !TOOLS[B.tool].pass) { was = B.tool; stayed = !!B.stay; } setTool(t, true); }
const back = () => { setTool(was, true); if (stayed && B.tool !== 'select') { B.stay = true; say('tool'); } };

const PAPER = 'paper', INK = 'ink'; // 'yellow' of a note is another yellow than that of a line
function seen(o, x, y) { // -> [family, name or #rrggbb], or null
  if (o.t === 'shape' && (!o.fl || o.fl === 'none') && (!o.st || o.st === 'none')) return [INK, textColor(o)]; const k = mainOf(o); if (!k) return [INK, colorAt(x, y)];
  const c = colourOf(o); return c === 'none' ? null : [kind(o).paper ? PAPER : INK, c];
}
function given(x, [family, c]) { const k = mainOf(x), mine = kind(x).paper ? PAPER : INK; return { [k]: c[0] === '#' || (mine === family && (mine === PAPER ? NOTE_COLORS : k === 'c' ? INKS : FILLS).includes(c)) ? c : family === PAPER ? paper(c) : color(c) }; }
export const giveColours = () => selected().some((o) => mainOf(o) && movable(o));
function takeFrom(x, y) { const o = thingAt(...toBoard(x, y)), c = o && seen(o, x, y); back(); if (c) style((q) => (mainOf(q) ? given(q, c) : null)); else if (o) S.toast('There is no colour to take here'); }
const onScreen = (e) => [e.clientX - B.size.left, e.clientY - B.size.top];
TOOLS.dropper = { icon: 'pipette', name: 'Take a colour', need: 'edit', hidden: true, stays: true, pass: true, marks: true, cursor: 'crosshair', start: (e) => { const f = (q) => takeFrom(...onScreen(q || e)); return { tap: f, up: f, move() {} }; } };

TOOLS.zoom = { icon: 'zoomin', name: 'Zoom to an area', hidden: true, stays: true, pass: true, cursor: 'zoom-in', start: (e, x0, y0, sx, sy) => {
  const closer = () => { back(); loose(); zoomAt(sx, sy, 2); };
  return { tap: closer, move(q, x, y) { this.box = { x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0) }; }, up() { const b = this.box; if (!b || Math.max(b.w, b.h) * B.cam.z < 8) { closer(); return; } back(); loose(); showBox(b, 10, 20); } };
} };
