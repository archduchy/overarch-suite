/* "Back to the board": a small button while nothing of the board is in view. It shows everything. Not on an empty board and not while something is dragged. */
import { B, S, boxOf, get, inView, on, viewBox } from './core.js';
import { fitAll, stage } from './view.js';
import { busy } from './tools.js';
import { whole, within } from './thing-places.js';

const b = S.btn('Back to the board', 'small lostbtn', () => { fitAll(); b.hidden = true; stage.focus({ preventScroll: true }); }); b.prepend(S.icon('fit')); b.title = 'Show everything (Alt+1)'; b.hidden = true; stage.append(b);
let here = false, timer = 0, twice = false;
const lost = () => { if (!here || busy() || B.dragging || B.follow || B.crop || !whole()) return false; const v = viewBox(); return !within(v.x, v.y, v.w, v.h).some((id) => { const o = get(id); return o && inView(boxOf(o)); }); };
function look() { timer = 0; const y = lost(); if (!y) { twice = false; b.hidden = true; return; } if (!b.hidden) return; if (twice) { b.hidden = false; return; } twice = true; timer = setTimeout(look, 250); } // a quick pass over an empty place shows nothing
const soon = () => { if (!timer) timer = setTimeout(look, 150); };
on('ready', () => { here = true; soon(); }); for (const n of ['cam', 'change', 'drag', 'live', 'follow']) on(n, soon);
on('drag', () => { if (B.dragging) { b.hidden = true; twice = false; } });
