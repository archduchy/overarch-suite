// The box beside the mouse while a sound is dragged out of the library: its name and its length. The browser's own picture of the row would lie on the preview of the clip and can't be changed while a drag runs, so the browser gets an empty one.
// Files from Explorer bring Windows' picture and none of this.
import { clamp } from "./sound-draw.js";
import { el } from "./sound-fx-panel.js";

/** Gives { take(event, name, long): at the start of a drag, drop(): at its end, previews: [() => is the clip shown where it will lie], box }. The box is there whenever none of the previews is, and never with one. */
export function createHeld() {
	const box = el("div", "sp-held"), name = el("span", "sp-title"), long = el("span", "sp-long"), nothing = new Image(1, 1), previews = []; nothing.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
	box.append(name, long); let at = null, size = null, outside = false, turn = 0;
	/** Once for each picture: the previews are drawn in the same one, so neither is ever there without the other going. */
	const follow = () => {
		turn = requestAnimationFrame(follow); box.hidden = outside || previews.some((shown) => shown()); if (box.hidden) return;
		size ??= { w: box.offsetWidth, h: box.offsetHeight }; box.style.transform = `translate(${Math.round(clamp(at.x + 16, 4, Math.max(4, innerWidth - size.w - 4)))}px,${Math.round(clamp(at.y - 7, 4, Math.max(4, innerHeight - size.h - 4)))}px)`;
	};
	const moved = (e) => { outside = false; at = { x: e.clientX, y: e.clientY }; }, left = (e) => { if (e.relatedTarget === null) outside = true; };
	const drop = () => { if (!turn) return; cancelAnimationFrame(turn); turn = 0; box.remove(); for (const t of ["dragenter", "dragover"]) window.removeEventListener(t, moved, true); window.removeEventListener("dragleave", left, true); window.removeEventListener("drop", drop, true); };
	return {
		take(e, called, seconds) {
			drop(); e.dataTransfer.setDragImage(nothing, 0, 0); name.textContent = called; long.textContent = seconds; size = null; moved(e); box.hidden = true; document.body.append(box);
			for (const t of ["dragenter", "dragover"]) window.addEventListener(t, moved, true); window.addEventListener("dragleave", left, true); window.addEventListener("drop", drop, true); turn = requestAnimationFrame(follow);
		},
		drop, previews, box
	};
}
/** Whether what is coming (sound-coming.js) can be seen as a clip, or as the mark of one that has no length yet. */
export const isSeen = (coming) => Boolean(coming && (coming.open || coming.clips.length > 0));
