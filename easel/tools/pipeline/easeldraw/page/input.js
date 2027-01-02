// Mouse, pen, touch, wheel and keys of the editor. The only place that makes Strokes and Shapes. Needs render.js and the calculating modules.
//
// One thing at a time is in the hand (`hold`): a stroke, a shape, a selection, a move, the picture. It ends in one of two ways, end (it stays)
// or cancel (as if it had never begun), and every way out of a press leads to one of them.
import { Refused, addFrame, addLayer, inMask, pick, pixel } from './model.js';
import { Shape, Stroke, brushRows, fill } from './strokes.js';
import { clear, clipFromPicture, clipMask, clipToPicture, combine, copy, cut, flip, lift, nudge, paste, selectAll, selectNone, selectRect, selectSame } from './select.js';
import { nextZoom } from './render.js';

// ---------------------------------------------------------------- keys, as data
/** [keys, action, what it does, more]. halt: playing stops first. again: it repeats while the key is held. */
export const SHORTCUTS = [
  [['B'], 'pencil', 'Pencil'],
  [['E'], 'eraser', 'Eraser'],
  [['F', 'G'], 'fill', 'Fill'],
  [['L'], 'line', 'Line'],
  [['U'], 'rect', 'Rectangle'],
  [['Shift+U'], 'ellipse', 'Ellipse'],
  [['I'], 'pick', 'Colour picker, also while Alt is held'],
  [['M'], 'select', 'Rectangle select'],
  [['W'], 'wand', 'Same-colour select'],
  [['V'], 'move', 'Move'],
  [['H'], 'hand', 'Hand, also while Space is held'],
  [['S'], 'shade', 'Shade'],
  [['X'], 'swap', 'Swap the two colours'],
  [['['], 'smaller', 'Brush smaller', { again: true }],
  [[']'], 'larger', 'Brush larger', { again: true }],
  [['Shift+['], 'colourBefore', 'Colour before, in the palette', { again: true }],
  [['Shift+]'], 'colourAfter', 'Colour after, in the palette', { again: true }],
  [['+'], 'zoomIn', 'Zoom in, also with the wheel', { again: true }],
  [['-'], 'zoomOut', 'Zoom out', { again: true }],
  [['0'], 'fit', 'Show all of it'],
  [[',', 'Left'], 'frameBefore', 'Frame before', { halt: true, again: true }],
  [['.', 'Right'], 'frameAfter', 'Frame after', { halt: true, again: true }],
  [['Home'], 'frameFirst', 'First frame', { halt: true }],
  [['End'], 'frameLast', 'Last frame', { halt: true }],
  [['Space'], 'play', 'Play or stop'],
  [['PageUp'], 'layerUp', 'Layer above', { again: true }],
  [['PageDown'], 'layerDown', 'Layer below', { again: true }],
  [['Ctrl+S'], 'save', 'Save'],
  [['Ctrl+Shift+S'], 'saveAs', 'Save as'],
  [['Ctrl+E'], 'export', 'Export'],
  [['Ctrl+Shift+E'], 'exportAgain', 'Export again, the same way'],
  [['Ctrl+Enter'], 'send', 'Send to Review'],
  [['Ctrl+Z'], 'undo', 'Undo', { halt: true, again: true }],
  [['Ctrl+Y', 'Ctrl+Shift+Z'], 'redo', 'Redo', { halt: true, again: true }],
  [['Ctrl+C'], 'copy', 'Copy', { halt: true }],
  [['Ctrl+X'], 'cut', 'Cut', { halt: true }],
  [['Ctrl+V'], 'paste', 'Paste', { halt: true }],
  [['Ctrl+A'], 'selectAll', 'Select all', { halt: true }],
  [['Ctrl+D'], 'selectNone', 'Select nothing', { halt: true }],
  [['Delete', 'Backspace'], 'clear', 'Clear the selection', { halt: true }],
  [['Shift+H'], 'flipX', 'Flip sideways', { halt: true }],
  [['Shift+V'], 'flipY', 'Flip upside down', { halt: true }],
  [['Shift+R'], 'replaceColour', 'Replace a colour', { halt: true }],
  [['Shift+M'], 'mirror', 'Mirror on or off'],
  [['Shift+G'], 'grid', 'Grid on or off'],
  [['K'], 'onion', 'Onion skin on or off'],
  [['Shift+F'], 'frameRow', 'Frame row large or small'],
  [['\\'], 'panels', 'Panels away, or back'],
  [['Alt+N'], 'newFrame', 'New frame, a copy of this one', { halt: true }],
  [['Alt+Shift+N'], 'emptyFrame', 'New empty frame', { halt: true }],
  [['Shift+N'], 'newLayer', 'New layer', { halt: true }],
  [['Enter'], 'putDown', 'Put down what is lifted', { halt: true }],
  [['Esc'], 'back', 'Put back, then select nothing'],
  [['F5', 'Ctrl+R'], 'reload', 'Keep the work, then load the page again'],
];
/** With a selection or something lifted, the arrows move it. */
const ARROWS = { Left: [-1, 0], Right: [1, 0], Up: [0, -1], Down: [0, 1] };
/** What is done with a key or button held, for the list only. */
const HELD = [
  ['Left, right button', 'Draw with the first, the second colour'], ['Middle button', 'Move the picture'], ['Shift+wheel', 'Sideways'], ['Shift+click', 'A straight line from the last point, with the pencil'],
  ['Shift, while drawing', 'Even steps for a line, a square, a circle'], ['Ctrl, while drawing', 'A shape from its middle'], ['Shift, Ctrl+Shift, selecting', 'Add to the selection, take away'],
  ['Ctrl+drag', 'Move a copy of the selection'], ['Arrows, Shift+arrows', 'Move the selection by 1, by 8'],
];
/** The list for `?`: [[key as shown, what it does], ...]. */
export const KEYS = [...SHORTCUTS.map(([keys, , text]) => [keys.join(' or '), text]), ...HELD];
/** Keys that mean nothing here, but something in the page around the editor. Single characters are taken anyway. */
const TAKEN = new Set(['Up', 'Down', 'Shift+Up', 'Shift+Down', 'Shift+Left', 'Shift+Right', 'Shift+Space', 'Shift+F10', 'ContextMenu', 'Ctrl+F', 'Shift+Enter', 'Shift+Delete']);
/** These belong to the whole app. */
const PASS = new Set(['?', 'Tab', 'Shift+Tab']);

const NAMES = { ' ': 'Space', ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc', '=': '+', _: '-', '{': 'Shift+[', '}': 'Shift+]', '|': 'Shift+\\' };
/** The name of a pressed key as in SHORTCUTS. A character counts as what it is, whatever keys it took; a letter counts by its place when
 *  the keyboard writes another script. */
export function keyName(e) {
  const graph = e.getModifierState?.('AltGraph');
  let k = NAMES[e.key] ?? e.key;
  const place = /^Key([A-Z])$/.exec(e.code)?.[1];
  if (place && !graph && !/^[\x20-\x7e]$/.test(k) && [...k].length === 1) k = place;
  const letter = /^[a-z]$/i.test(k), character = [...k].length === 1 || k.startsWith('Shift+');
  if (letter) k = k.toUpperCase();
  return (e.ctrlKey && !graph ? 'Ctrl+' : '') + (e.metaKey ? 'Win+' : '') + (e.altKey && !graph ? 'Alt+' : '') + (e.shiftKey && (letter || !character) ? 'Shift+' : '') + k;
}

// ---------------------------------------------------------------- tools, as data
const DRAWS = new Set(['pencil', 'eraser', 'shade']), SHAPES = new Set(['line', 'rect', 'ellipse']), LIFTS = new Set(['select', 'wand', 'move', 'hand']);
export const TOOLS = ['pencil', 'eraser', 'fill', 'line', 'rect', 'ellipse', 'pick', 'select', 'wand', 'move', 'hand', 'shade'];
export const MAX_BRUSH = 32;
/** What each tool begins with: for ui.options. */
export const newOptions = () => ({
  pencil: { size: 1, round: false, perfect: true }, eraser: { size: 1, round: false, perfect: true }, shade: { size: 1, round: false, perfect: true },
  line: { size: 1, round: false }, rect: { size: 1, round: false, filled: false }, ellipse: { size: 1, round: false, filled: false },
  fill: { tolerance: 0, connected: true, all: false }, wand: { tolerance: 0, connected: true, all: false }, pick: {}, select: {}, move: {}, hand: {},
});

const TAP = 250, TWO = 150, PALM = 500, CLICK = 4, NOTCH = 80;            // ms, ms, ms, client pixels, real pixels of the wheel
const BIT = { 0: 1, 1: 4, 2: 2, 5: 32 };                                  // for a button that went down: its bit in `buttons`
/** What main.js has to bring in ui.actions. */
const OTHERS = ['save', 'saveAs', 'export', 'exportAgain', 'send', 'replaceColour', 'frameRow', 'panels', 'leave', 'reload'];
const TYPED = 'textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type=range], [type=checkbox], [type=radio], [type=button], [type=color])';
const ASKS = 'dialog, [role=dialog], [role=alertdialog], [role=menu]', OWN = '[role=slider], [role=listbox], [role=option], [role=grid], [role=gridcell], [role=radiogroup], [role=tablist], [role=tree]';
const WALK = ['Left', 'Right', 'Up', 'Down', 'Home', 'End', 'PageUp', 'PageDown'];

export function input(box, ed, render, ui) {
  const win = box.ownerDocument.defaultView, doc = box.ownerDocument, table = new Map(SHORTCUTS.flatMap(([keys, action, , more]) => keys.map(k => [k, { action, ...more }])));
  const halts = new Set(SHORTCUTS.filter(s => s[3]?.halt).map(s => s[1]));
  const missing = OTHERS.filter(n => typeof ui.actions?.[n] !== 'function');
  if (missing.length) throw new Error(`ui.actions lacks ${missing.join(', ')}`);

  let hold = null;                    // what is in the hand: {id, bit, touch, at, move(points, e), end(), cancel(), keys(e)}
  let space = null;                   // while Space is down: {at, used}
  let over = null;                    // where the pointer is: {cx, cy, alt, ctrl, shift}, client pixels
  let clip = null, mirrorWas = 'x', byKey = false, wheel = { sum: 0, at: 0 };
  const touches = new Map();          // fingers on the canvas: id -> {cx, cy, at}
  let pinch = null;                   // two fingers: {p, far, zoom, step, rest}; rest: one went up, the other does nothing any more
  let later = null;                   // why a finger's press changes nothing: said when it is lifted, as a second finger may come
  let pen = { seen: false, at: -Infinity };

  // ---------------------------------------------------------------- helpers
  const floor = ([x, y]) => [Math.floor(x), Math.floor(y)], at = e => floor(render.toPixel(e.clientX, e.clientY));
  const inside = ([x, y]) => x >= 0 && y >= 0 && x < ed.state.w && y < ed.state.h;
  const colourOf = ([r, g, b, a = 255]) => !a ? 0 : a === 255 ? [r, g, b] : [r, g, b, a];
  /** Do it. A refusal is said in words; nothing else may leave something in the hand either. */
  const act = f => {
    try { return f(); } catch (e) {
      drop();
      render.draw();
      if (!(e instanceof Refused)) throw e;
      ui.say(e.message);
      return undefined;
    }
  };
  /** Nothing in the hand any more, and nothing half done in the editor. */
  const drop = () => { const h = hold; hold = null; if (h?.id !== undefined && box.hasPointerCapture(h.id)) box.releasePointerCapture(h.id); if (ed.work) ed.work.cancel(); render.band(undefined); };
  const close = way => {
    const h = hold;
    if (!h) return;
    hold = null;
    act(() => h[way]?.());
    if (box.hasPointerCapture(h.id)) box.releasePointerCapture(h.id);
    if (way === 'end' && later) ui.why(...later);
    later = null;
    render.draw();
    hover();
  };
  const finish = () => close('end'), cancel = () => close('cancel');
  const why = (reason, e) => { const say = [reason, e.clientX, e.clientY]; if (e.pointerType === 'touch') later = say; else ui.why(...say); };
  const blocked = moves => { const b = ed.blocked(moves); return b && (b.code === 'lockAlpha' ? 'alpha' : b.code); };

  const shapes = new Map();
  /** The pixels of a brush. The same ones each time, so that render.js sees when nothing changed. */
  const brushOf = ({ size = 1, round = false }) => { const k = `${size} ${round}`; return shapes.get(k) ?? shapes.set(k, brushRows(size, round)).get(k); };
  /** Why this brush changes nothing when it is put down here: null, or the reason. */
  function idle(rows, x, y) {
    const { state: s, selection } = ed, { on, x: mx, y: my } = ed.settings.mirror, l = s.layers[ed.layer];
    let best = 'outside';
    for (const sx of on === 'x' || on === 'both' ? [false, true] : [false]) for (const sy of on === 'y' || on === 'both' ? [false, true] : [false]) for (const [dy, a, b] of rows) for (let dx = a; dx <= b; dx++) {
      const px = sx ? mx - x - dx : x + dx, py = sy ? my - y - dy : y + dy;
      if (!inside([px, py])) continue;
      if (selection && !inMask(selection, px, py)) { if (best === 'outside') best = 'selection'; continue; }
      if (!l.lockAlpha || pixel(s, ed.layer, ed.frame, px, py)) return null;
      best = 'alpha';
    }
    return best;
  }

  // ---------------------------------------------------------------- the pointer's look
  const inHand = e => space ? 'hand' : e.altKey && !e.ctrlKey ? 'pick' : ui.tool;
  const floats = (x, y) => { const m = ed.float ? ed.float.mask : ed.selection; return ed.float && !m || !!m && inMask(m, x, y); };
  function hover() {
    if (!over || hold?.hand || pinch) return;
    const [x, y] = floor(render.toPixel(over.clientX, over.clientY)), tool = inHand(over), axis = tool !== 'hand' && render.axisAt(over.clientX, over.clientY);
    const as = (cross, rows = null, mirror = false) => render.cursor({ x, y, rows, cross, mirror });
    if (hold) return as(hold.cross ?? true, hold.rows ?? null, !!hold.rows && !hold.alone);
    if (axis) return as(axis === 'x' ? 'ew-resize' : 'ns-resize');
    if (tool === 'hand') return as('grab');
    if (tool === 'pick') return as(true, brushOf({}));
    if (tool === 'move' || LIFTS.has(tool) && !over.shiftKey && floats(x, y)) return as(over.ctrlKey ? 'copy' : 'move');
    if (LIFTS.has(tool)) return as(true);
    if (ed.blocked()) return as('not-allowed');
    return as(true, brushOf(tool === 'fill' ? {} : ui.options[tool]), tool !== 'fill');
  }
  const remember = e => { over = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey }; };

  // ---------------------------------------------------------------- what a press begins
  /** Returns what is now in the hand, or null when the press is already done. */
  function begin(e) {
    const second = e.button === 2, tool = e.button === 1 ? 'hand' : e.button === 5 || e.buttons & 32 ? 'eraser' : inHand(e), p = at(e), o = ui.options[tool];
    if (tool === 'hand') return hand(e);
    if (render.playing) { render.stop(); why('playing', e); return null; }
    const axis = render.axisAt(e.clientX, e.clientY);
    if (axis) return axisHold(axis);
    if (tool === 'pick') return pickHold(p, e, second);
    if (tool === 'move') return moveHold(p, e, null);
    if (tool === 'select') return selectHold(p, e);
    if (tool === 'wand') return wandHold(p, e, o);
    const no = blocked();
    if (no) { why(no, e); return null; }
    const colour = ui.colour[second ? 1 : 0];
    if (tool === 'fill') return once(e, () => {
      if (!inside(p)) return why('outside', e);
      if (ed.selection && !inMask(ed.selection, ...p)) return why('selection', e);
      if (!fill(ed, ...p, { ...o, colour }) && ed.state.layers[ed.layer].lockAlpha && !pixel(ed.state, ed.layer, ed.frame, ...p)) why('alpha', e);
    });
    const rows = brushOf(o);
    if (SHAPES.has(tool)) {
      // Two colours only when both can be seen: a transparent one would leave a hollow shape, or an eraser that leaves colour behind.
      const other = ui.colour[second ? 0 : 1], s = new Shape(ed, ...p, { ...o, kind: tool, colour, fill: o.filled ? colour && other || colour : null });
      let last = p;
      const go = m => { s.to(...last, { shift: m.shiftKey, ctrl: m.ctrlKey }); ui.changed(); };
      return work(s, { rows, move(points, m) { last = points.at(-1); go(m); }, keys: go });
    }
    const join = e.shiftKey && !!ed.last, nothing = join ? null : idle(rows, ...p);
    const s = new Stroke(ed, ...p, { ...o, tool, colour, ramp: ui.ramp, lighter: !second, join });
    if (nothing) why(nothing, e);
    return work(s, { rows, move: points => s.to(points) });
  }
  /** A Stroke or Shape in the hand. Somebody else may have ended it meanwhile, with a save for example; then there is nothing to do. */
  const work = (s, h) => ({ ...h, alive: () => ed.work === s, end() { if (ed.work === s) s.end(); }, cancel() { if (ed.work === s) s.cancel(); } });
  /** For a tool that is done with one press. A finger does it when it is lifted: until then a second one may come. */
  const once = (e, f) => { if (e.pointerType === 'touch') return { alone: true, end: f }; f(); return null; };

  function hand(e) {
    const from = render.fromClient(e.clientX, e.clientY), { x, y } = render.view;
    render.cursor({ x: 0, y: 0, rows: null, cross: 'grabbing' });
    return { hand: true, place(m) { const [a, b] = render.fromClient(m.clientX, m.clientY); render.moveTo(x + a - from[0], y + b - from[1]); } };
  }
  function axisHold(axis) {
    const was = ed.settings.mirror, k = axis === 'x' ? 0 : 1, most = 2 * (k ? ed.state.h : ed.state.w) - 2;
    return {
      cross: k ? 'ns-resize' : 'ew-resize',
      place(m) { const v = Math.max(0, Math.min(most, Math.round(2 * render.toPixel(m.clientX, m.clientY)[k] - 1))); if (v !== ed.settings.mirror[axis]) ed.set({ mirror: { ...ed.settings.mirror, [axis]: v } }); },
      cancel: () => ed.set({ mirror: was }),
    };
  }
  function pickHold(p, e, second) {
    const was = ui.colour.slice(), layer = e.shiftKey ? ed.layer : null, take = ([x, y]) => {
      const c = pick(ed.shown, ed.frame, x, y, layer);
      if (!c) return false;
      const now = colourOf(c.rgba);
      if (String(now) !== String(ui.colour[+second])) { ui.colour[+second] = now; ui.changed(); }
      return true;
    };
    if (!take(p)) why('outside', e);
    return { rows: brushOf({}), alone: true, move: points => take(points.at(-1)), cancel() { ui.colour.splice(0, 2, ...was); ui.changed(); } };
  }

  /** Moving what is selected or lifted, else the whole layer. Lifted with the first pixel of the way. click: what a press without a way does. */
  function moveHold(p, e, click) {
    const copies = e.ctrlKey, no = ed.float && !copies ? null : blocked(!copies);
    let f = copies ? null : ed.float, home = f && [f.x, f.y], lifted = false;
    if (no) why(no, e);
    return {
      cross: copies ? 'copy' : 'move',
      move(points) {
        const [x, y] = points.at(-1), dx = x - p[0], dy = y - p[1];
        if (no || !f && !dx && !dy || lifted && ed.float !== f) return;
        if (!f) { f = lift(ed, { copy: copies }); home = [f.x, f.y]; lifted = true; }
        if (ed.float === f) f.moveTo(home[0] + dx, home[1] + dy);
      },
      end() { if (click && !lifted && (!f || f.x === home[0] && f.y === home[1])) click(); },
      cancel() { if (f && ed.float === f) { if (lifted) f.cancel(); else f.moveTo(...home); } },
    };
  }
  const modeOf = e => e.shiftKey ? e.ctrlKey ? 'take' : 'add' : 'new';
  function selectHold(p, e) {
    const mode = modeOf(e);
    if (mode === 'new' && floats(...p)) return moveHold(p, e, () => { if (!ed.float) selectNone(ed); });
    let last = p, far = false;
    return {
      place(m) { far ||= Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) >= CLICK; },
      move(points) {
        last = points.at(-1);
        if (!far && mode === 'new') return;
        far = true;
        if (ed.float) ed.settle();
        const box2 = { x: Math.min(p[0], last[0]), y: Math.min(p[1], last[1]), w: Math.abs(last[0] - p[0]) + 1, h: Math.abs(last[1] - p[1]) + 1, bits: null };
        render.band(combine(ed.selection, clipMask(box2, ed.state.w, ed.state.h), mode));
      },
      end() { render.band(undefined); if (far || mode !== 'new') selectRect(ed, ...p, ...last, mode); else selectNone(ed); },
      cancel: () => render.band(undefined),
    };
  }
  function wandHold(p, e, o) {
    const mode = modeOf(e), take = () => { if (inside(p)) selectSame(ed, ...p, { ...o, mode }); else if (mode === 'new') selectNone(ed); };
    return mode === 'new' && floats(...p) ? moveHold(p, e, take) : once(e, take);
  }

  // ---------------------------------------------------------------- pointers
  const take = (e, h) => {
    if (!h) return;
    hold = Object.assign(h, { id: e.pointerId, bit: BIT[e.button] ?? 1, touch: e.pointerType === 'touch', at: e.timeStamp });
    box.setPointerCapture(e.pointerId);
  };
  function press(e) {
    later = null;
    take(e, act(() => begin(e)));
    // Without anything in the hand nobody lifts it: then the reason is given at once, also to a finger.
    if (!hold && later) { ui.why(...later); later = null; }
    render.draw();
    hover();
  }
  function down(e) {
    if (ui.busy) return;
    if (space) space.used = true;
    const field = doc.activeElement;
    if (field && field !== doc.body) field.blur();                        // what was typed there counts before the stroke
    byKey = false;
    if (e.pointerType === 'pen') { pen = { seen: true, at: e.timeStamp }; if (hold?.touch || pinch) { cancel(); pinch = null; } }
    if (e.pointerType === 'touch') return touchDown(e);
    if (hold || !(e.button in BIT)) return;
    remember(e);
    press(e);
  }
  function moved(e) {
    if (e.pointerType === 'pen') pen = { seen: true, at: e.timeStamp };
    if (e.pointerType === 'touch') { const t = touches.get(e.pointerId); if (t) Object.assign(t, { cx: e.clientX, cy: e.clientY }); if (pinch) return spread(); if (!t) return; } else remember(e);
    if (hold && e.pointerId === hold.id) {
      // The button came up somewhere where nobody saw it.
      if (!(e.buttons & hold.bit)) finish(); else if (hold.alive && !hold.alive()) cancel(); else follow(e);
    }
    if (e.pointerType !== 'touch') hover();
  }
  function follow(e) {
    const h = hold, points = [];
    act(() => {
      h.place?.(e);
      if (!h.move) return;
      const all = e.getCoalescedEvents();
      for (const c of all.length ? all : [e]) { const p = at(c), l = points.at(-1) ?? h.point; if (!l || l[0] !== p[0] || l[1] !== p[1]) points.push(p); }
      if (!points.length) return;
      h.point = points.at(-1);
      h.move(points, e);
      render.draw();
    });
  }
  function up(e) {
    if (e.pointerType === 'pen') pen.at = e.timeStamp;
    touches.delete(e.pointerId);
    if (pinch) { pinch.rest = true; if (!touches.size) pinch = null; return; }
    if (hold && e.pointerId === hold.id && !(e.buttons & hold.bit)) { follow(e); finish(); }
  }
  /** The system took the pointer away. What was drawn stays. */
  function lost(e) {
    touches.delete(e.pointerId);
    if (pinch) { pinch.rest = true; if (!touches.size) pinch = null; }
    if (hold?.id === e.pointerId) finish();
  }
  const left = e => { if (e.pointerType === 'touch') return; over = null; if (!hold) render.cursor(null); };
  /** Another window is in front, or this one is hidden. No key comes up here any more. */
  const away = () => { finish(); space = null; pinch = null; touches.clear(); render.draw(); };

  function touchDown(e) {
    if (hold && !hold.touch || e.timeStamp - pen.at < PALM) return;       // a resting hand
    touches.set(e.pointerId, { cx: e.clientX, cy: e.clientY, at: e.timeStamp });
    if (touches.size === 1) {
      if (pen.seen) take(e, hand(e)); else press(e);
    } else if (touches.size === 2 && !pinch) {
      const [a] = touches.values();
      if (e.timeStamp - a.at < TWO) cancel(); else finish();
      const { mid, far } = between();
      pinch = { p: render.toPixel(...mid), far, zoom: render.view.zoom, step: render.view.zoom };
    }
  }
  const between = () => { const [a, b] = touches.values(); return { mid: [(a.cx + b.cx) / 2, (a.cy + b.cy) / 2], far: Math.max(1, Math.hypot(a.cx - b.cx, a.cy - b.cy)) }; };
  /** Two fingers: whole steps. The next one comes a little beyond half the way, so it doesn't flicker. */
  function spread() {
    if (pinch.rest) return;
    const { mid, far } = between(), want = pinch.zoom * far / pinch.far;
    for (const way of [1, -1]) for (;;) {
      const next = nextZoom(pinch.step, way, render.fitting), half = Math.sqrt(next * pinch.step);
      if (next === pinch.step || (way > 0 ? want < half * 1.05 : want > half / 1.05)) break;
      pinch.step = next;
    }
    render.zoomAt(pinch.step, pinch.p, ...mid);
  }

  function rolled(e) {
    e.preventDefault();
    if (hold || pinch) return;
    const real = { 0: 1, 1: 40, 2: 400 }[e.deltaMode] * win.devicePixelRatio, side = e.shiftKey && !e.ctrlKey;
    remember(e);
    if (side || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { render.moveTo(render.view.x - (e.deltaX || e.deltaY) * real, render.view.y); return hover(); }
    const d = e.deltaY * real;
    if (e.timeStamp - wheel.at > 300 || d * wheel.sum < 0) wheel.sum = 0;
    wheel.at = e.timeStamp;
    wheel.sum += d;
    // One notch of a wheel is one step; the small pieces of a touchpad add up to one.
    const steps = Math.min(3, Math.floor(Math.abs(wheel.sum) / NOTCH));
    if (!steps) return;
    wheel.sum = Math.abs(d) >= NOTCH ? 0 : wheel.sum % NOTCH;
    for (let i = 0; i < steps; i++) render.zoomBy(d < 0 ? 1 : -1, e.clientX, e.clientY);
    hover();
  }

  // ---------------------------------------------------------------- actions
  const setTool = name => { if (!LIFTS.has(name)) ed.float?.putDown(); ui.tool = name; ui.changed(); };
  const size = by => { const o = ui.options[ui.tool]; if (o.size === undefined) return; o.size = Math.max(1, Math.min(MAX_BRUSH, o.size + by)); ui.changed(); };
  const colour = by => {
    const { palette, colours } = ed.state, list = palette.map(n => n ? colourOf(colours[n]) : 0), i = list.findIndex(c => String(c) === String(ui.colour[0]));
    if (!list.length) return;
    ui.colour[0] = list[i < 0 ? by > 0 ? 0 : list.length - 1 : (i + by + list.length) % list.length];
    ui.changed();
  };
  const frame = f => { if (f !== ed.frame) ed.goFrame(f); };
  const put = c => { clip = c; return ui.clip?.put(clipToPicture(c)); };
  const same = (a, b) => a.w === b.w && a.h === b.h && a.data.every((v, i) => v === b.data[i]);
  const actions = {
    ...ui.actions,
    ...Object.fromEntries(TOOLS.map(t => [t, () => setTool(t)])),
    swap() { ui.colour.reverse(); ui.changed(); },
    smaller: () => size(-1), larger: () => size(1),
    colourBefore: () => colour(-1), colourAfter: () => colour(1),
    zoomIn: () => render.zoomBy(1, over?.clientX, over?.clientY), zoomOut: () => render.zoomBy(-1, over?.clientX, over?.clientY), fit: () => render.fit(),
    frameBefore: () => frame(Math.max(0, ed.frame - 1)), frameAfter: () => frame(Math.min(ed.state.frames.length - 1, ed.frame + 1)),
    frameFirst: () => frame(0), frameLast: () => frame(ed.state.frames.length - 1),
    play() {
      if (render.playing) return render.stop();
      if (ed.state.frames.length < 2) return;
      ed.settle();
      const tag = ed.state.tags.findIndex(t => ed.frame >= t.from && ed.frame <= t.to);
      render.play(tag < 0 ? null : tag);
    },
    layerUp: () => ed.goLayer(ed.layer + 1), layerDown: () => ed.goLayer(ed.layer - 1),
    undo: () => ed.undo(), redo: () => ed.redo(),
    copy: () => put(copy(ed)), cut: () => put(cut(ed)),
    async paste() {
      const other = await ui.clip?.get(), c = other && !(clip && same(other, clipToPicture(clip))) ? act(() => clipFromPicture(other)) : clip;
      if (!c || dead) return;
      finish();
      act(() => { paste(ed, c); if (!LIFTS.has(ui.tool) || ui.tool === 'hand') { ui.tool = 'move'; ui.changed(); } });
      render.draw();
      hover();
    },
    selectAll: () => selectAll(ed), selectNone: () => selectNone(ed), clear: () => clear(ed), flipX: () => flip(ed, 'x'), flipY: () => flip(ed, 'y'),
    mirror() { const m = ed.settings.mirror; if (m.on !== 'off') mirrorWas = m.on; ed.set({ mirror: { ...m, on: m.on === 'off' ? mirrorWas : 'off' } }); ui.changed(); },
    grid() { ed.set({ grid: { ...ed.settings.grid, show: !ed.settings.grid.show } }); ui.changed(); },
    onion() { render.onion = { on: !render.onion.on }; ui.changed(); },
    newFrame: () => ed.change('New frame', s => addFrame(s, ed.frame, true), { frame: ed.frame + 1 }, true),
    emptyFrame: () => ed.change('New frame', s => addFrame(s, ed.frame, false), { frame: ed.frame + 1 }, true),
    newLayer: () => ed.change('New layer', s => addLayer(s, ed.layer), { layer: ed.layer + 1 }, true),
    putDown: () => ed.settle(),
    back() {
      if (render.playing) return render.stop();
      if (ed.float) return ed.float.cancel();
      if (ed.selection) return selectNone(ed);
      return ui.actions.leave();
    },
  };
  /** One action by its name, from a key or a button. What is in the hand is finished first; Undo and Esc take it back instead. */
  function run(name) {
    if (hold && (name === 'undo' || name === 'back')) return void cancel();
    finish();
    if (halts.has(name)) render.stop();
    const r = act(actions[name]);
    render.draw();
    hover();
    return r;
  }

  // ---------------------------------------------------------------- the keyboard
  /** Who a key belongs to: 'page' (a field, a dialog: everything as always), 'control' (it works, but nobody else hears of it), or 'us'. */
  function ownerOf(e, name) {
    const t = e.target?.closest ? e.target : null;
    if (ui.busy || e.isComposing || t?.closest(ASKS) || t?.closest(TYPED) || PASS.has(name)) return 'page';
    if (!t) return 'us';
    const plain = name.replace('Shift+', '');
    if (t.closest('input[type=range]')) return WALK.includes(plain) ? 'control' : 'us';
    if (t.closest('input[type=radio]')) return WALK.slice(0, 4).includes(plain) || name === 'Space' ? 'control' : 'us';
    if (!byKey) return 'us';                                              // a click left the focus there
    if (t.closest(OWN) && (WALK.includes(plain) || name === 'Space' || name === 'Enter')) return 'page';
    return t.closest('button, summary, a[href], input') && (name === 'Space' || name === 'Enter') ? 'control' : 'us';
  }
  const known = name => table.has(name) || TAKEN.has(name) || name.replace('Shift+', '') in ARROWS || [...name].length === 1 || /^Shift\+.$/u.test(name);
  function keyDown(e) {
    const name = keyName(e);
    if (e.key === 'Tab') byKey = true;
    if (over) Object.assign(over, { altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey });
    if (e.key === 'Shift' || e.key === 'Control') { turned(e); return; }
    const owner = ownerOf(e, name);
    if (owner === 'page') return;
    if (e.key === 'Alt') { e.preventDefault(); hover(); return; }         // else Windows goes to the menu
    if (!known(name)) return;
    e.stopImmediatePropagation();
    if (owner === 'control') return;
    e.preventDefault();
    if (name === 'Space') { if (!space) { space = { at: e.timeStamp, used: !!hold || e.repeat }; hover(); } return; }
    if (space) space.used = true;
    const arrow = ARROWS[name.replace('Shift+', '')], k = table.get(name);
    if (arrow && (ed.selection || ed.float)) {
      finish();
      render.stop();
      act(() => nudge(ed, ...arrow.map(d => d * (e.shiftKey ? 8 : 1))));
      render.draw(); hover();
    } else if (k && (!e.repeat || k.again)) run(k.action);
  }
  function keyUp(e) {
    if (over) Object.assign(over, { altKey: e.altKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey });
    if (e.key === 'Shift' || e.key === 'Control') { turned(e); return; }
    if (e.key === ' ' && space) {
      const s = space;
      space = null;
      e.preventDefault(); e.stopImmediatePropagation();
      hover();
      if (!s.used && e.timeStamp - s.at < TAP) run('play');
      return;
    }
    const name = keyName(e), owner = ownerOf(e, name);
    if (e.key === 'Alt' && owner !== 'page') { e.preventDefault(); hover(); return; }
    if (owner !== 'page' && known(name)) e.stopImmediatePropagation();
  }
  /** Shift or Ctrl changed: a shape in the hand looks different at once. */
  function turned(e) { if (hold?.keys) { act(() => hold.keys(e)); render.draw(); } hover(); }

  // ---------------------------------------------------------------- listening
  let dead = false;
  const offs = [], on = (who, what, f, how) => { who.addEventListener(what, f, how); offs.push(() => who.removeEventListener(what, f, how)); };
  on(box, 'pointerdown', down); on(box, 'pointermove', moved); on(box, 'pointerup', up); on(box, 'pointercancel', lost); on(box, 'lostpointercapture', lost); on(box, 'pointerleave', left);
  on(box, 'wheel', rolled, { passive: false });
  on(box, 'contextmenu', e => e.preventDefault());
  on(box, 'mousedown', e => { if (e.button === 1) e.preventDefault(); });  // no rolling with the middle button
  on(win, 'keydown', keyDown, true); on(win, 'keyup', keyUp, true); on(win, 'blur', away); on(win, 'pointerdown', () => { byKey = false; }, true);
  on(doc, 'visibilitychange', () => { if (doc.visibilityState === 'hidden') away(); });
  offs.push(ed.on(hover), render.on(what => { if (what === 'zoom' || what === 'play') hover(); }));
  return { run, destroy() { finish(); dead = true; offs.forEach(f => f()); render.cursor(null); } };
}
