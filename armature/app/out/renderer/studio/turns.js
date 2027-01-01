// When things are drawn, for panels that get another size. The browser clears a canvas the moment its size changes. Size watchers run after the turn for drawing (requestAnimationFrame) and before the picture is
// shown, so what hears of a new size there has to draw there as well: asking for the next turn would show one picture with nothing in it.

/** `soon` draws in the next turn, once however often it is asked for. `now` draws at once, and takes the turn that was still waiting away, so nothing is drawn twice. */
export function turnOf(draw) {
	let turn = 0; const now = () => { cancelAnimationFrame(turn); turn = 0; draw(); };
	return { now, soon: () => { turn ||= requestAnimationFrame(now); } };
}

/** How large a canvas is shown: w and h in css pixels, W and H in pixels of the screen, k the scale between them. Not by clientWidth, which is rounded to whole css pixels: at 125 % the canvas then gets a pixel more or fewer
than it covers, and is stretched by it. */
export function sizeOf(canvas) { const r = canvas.getBoundingClientRect(), k = window.devicePixelRatio || 1, W = Math.round(r.width * k), H = Math.round(r.height * k); return { w: W / k, h: H / k, W, H, k }; }

/** What waits for this turn and changes sizes: an edge that is being dragged (dock-drag.js). */
export const waiting = new Set();
let placed = false;
/** The dock has put panels somewhere. */
export const panelsPlaced = () => { placed = true; };
/** The 3D view draws in every turn, and its turn comes before the others. It asks here first: the sizes of this turn are set now, and true says that panels were placed since it asked last, so it draws once, at the right size. */
export function sizesSettled() { for (const f of waiting) f(); const was = placed; placed = false; return was; }
