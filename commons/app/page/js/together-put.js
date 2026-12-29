/* A thing put on the board by its name (Ctrl+K): near the middle of what is seen, where nothing lies yet. The tools make it, as if one had pressed there. */
import { B, canEdit, viewBox } from './core.js';
import { within } from './thing-places.js';
import { SHAPE } from './bars.js';
import { TOOLS, noteSize, setTool } from './tools.js';

const SIZE = { note: noteSize, text: () => [200, 40], shape: () => [100, 100], card: () => [280, 90], kan: () => [960, 420], tab: () => [480, 160], node: () => [200, 60], frame: () => B.style.frame || [800, 600] };
export const NAMED = { note: 'Sticky note' }, putable = (t) => canEdit() && !!SIZE[t] && t !== 'shape'; // which shape? each has a row of its own
export function spot(w, h) { // in rings around the middle; the middle itself when all of it is full
  const v = viewBox(), X = v.x + v.w / 2, Y = v.y + v.h / 2, gap = 20, sx = Math.max(60, w / 2), sy = Math.max(60, h / 2);
  for (let r = 0; r < 8; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
    if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue; const x = X + i * sx, y = Y + j * sy;
    if (r && (Math.abs(x - X) > (v.w - w) / 2 || Math.abs(y - Y) > (v.h - h) / 2)) continue;
    if (!within(x - w / 2 - gap, y - h / 2 - gap, w + 2 * gap, h + 2 * gap).length) return [x, y];
  }
  return [X, Y];
}
export function putDown(t) {
  if (!canEdit() || !SIZE[t]) return; const [x, y] = spot(...SIZE[t]()); setTool(t); const e = { button: 0, pointerType: 'mouse', shiftKey: false }, a = TOOLS[t].start(e, x, y, 0, 0); if (a.tap) a.tap(); else a.up(e, x, y);
}
export const shapes = () => (canEdit() ? Object.entries(SHAPE).map(([k, text]) => ({ text, icon: 'shapes', run: () => { B.style.kind = k; putDown('shape'); } })) : []);
