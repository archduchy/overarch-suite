// What to do first, as one quiet line among the rows of an empty file's timeline. It goes with the first key or the first layer, and comes back when everything is undone.
import { app } from "./app.js";
const { store } = app, line = document.createElement("div"); line.className = "tl-empty"; line.dataset.empty = ""; line.hidden = true;

/** undefined: there is something in the file. */
export function firstStep(doc, autoKey) {
	if (app.isScene(doc)) return doc.layers.length ? undefined : app.isFlat(doc) ? "Take the brush and draw, or drop pictures in." : "Add a box, a light or a camera on the right, or drop a 3D model in.";
	if (Object.values(doc.tracks).some((keys) => keys.length)) return undefined;
	return autoKey ? "Click a body part and drag a ring. Every change is kept as a key at the playhead." : "Click a body part and drag a ring. Auto Key is off, so press Key Whole Pose to keep it as a key.";
}
function refresh() { const says = firstStep(store.doc, app.editPrefs().autoKey); line.hidden = says === undefined; if (says && line.textContent !== says) line.textContent = says; }
/** Under the canvas of the bars, so that it goes with them when the graph is shown. */
export function createEmpty(canvas) { canvas.after(line); store.on("doc", refresh); app.tabs.on("switch", refresh); app.onEditPrefs(refresh); refresh(); }
