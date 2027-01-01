// The camera's buttons in the view's bar (1.6.0, docs/190-camera.md): look through it and back, move it with the view, a keyframe for all of it, and making one where there is none.
// Looking through it changes nothing in the file: which view is shown is the camera tool's (createCameraTool in the bundle), kept for each tab and never saved.
import { app } from "./app.js";
import { added, ID, isCamera, taken } from "../../shared/camera.mjs";

const { store, camera } = app, say = (text) => app.timeline.notice(text), QUIET = 4000;
const usable = () => !app.isFlat(store.doc), has = () => app.camScene(store.doc) !== null, looking = () => camera.source() === "layer";
/** The row of the camera in the timeline: "cam" in an animation, its layer in a scene. */
const rowNow = () => app.camScene(store.doc)?.layers.find((l) => l.kind === "camera").id ?? null;

/** The free view as the camera has to stand to show the same: the frame is a part of the view, so its field of view is the smaller one. */
function fromView() {
	const c = camera.get(), el = document.getElementById("viewport"), h = Math.max(1, el.clientHeight), frame = Math.min(h, el.clientWidth * 9 / 16), half = Math.atan(Math.tan(c.zoom * Math.PI / 360) * frame / h);
	return { ...c, zoom: Math.min(120, Math.max(1, Number((half * 360 / Math.PI).toFixed(4)))) };
}
/** A camera that stands where the owner looks from, in one step to undo. It is selected, so its rows are there at once, and looked through. */
export function newCamera() {
	if (!usable()) return; if (has()) return say("There is a camera already: its row is in the timeline");
	const state = fromView(), { doc, time } = store, r = app.isScene(doc) ? app.addLayer(doc, { kind: "camera" }) : { ok: true, id: ID, doc: added(doc) }; if (!r.ok) return say(`New Camera: ${r.error}`);
	store.apply((d) => d === doc ? app.camEdit(r.doc, (x) => app.setCameraState(x, time, state)) : d, "new camera");
	store.setSelection({ keys: [], layer: r.id, props: [] }); app.timeline.showRow(r.id); camera.look(true);
}
/** Numpad 0. Without a camera it asks first: looking must not change a file by itself. */
export async function lookThroughCamera() {
	if (!usable()) return; if (has()) return camera.look(!looking());
	const made = "Make Camera", doc = store.doc, answer = await app.showMessage("No Camera Yet", `This ${app.isScene(doc) ? "scene" : "animation"} has no camera. Make one that stands where you look from now? It gets its own rows in the timeline.`, [made, "Cancel"]);
	if (answer === made && store.doc === doc) newCamera();
}
/** The camera with all its keys, in one step: an animation's, or the layer `id` of a scene. */
export function deleteCamera(id = ID) {
	const scene = app.isScene(store.doc); if (!scene && !isCamera(store.doc, id)) return; camera.look(false);
	store.apply((d) => scene ? app.removeLayer(d, id) : taken(d), "delete camera"); store.setSelection({ keys: [], layer: null, props: [] });
}
let said = -QUIET;
/** Dragging in the view while looking through the camera: it stays where it is, and the notice says how to move it. */
export function cameraStays() { const now = performance.now(); if (now - said < QUIET) return; said = now; say("You are looking through the camera, so dragging doesn't move it. Turn on Move with View to move it this way."); }
/** A keyframe on every number of the camera at the playhead, as it stands. */
function keyCamera() {
	const row = rowNow(); if (row === null) return; const two = app.camScene(store.doc).layers.find((l) => l.id === row).twoNode;
	store.apply((d) => app.keptCurves(d, app.keyIds(d, app.partIds(d, row).filter((id) => two || !id.startsWith(`${row}.poi.`)), store.time)), "key the camera");
}

// --- the bar ---
const box = document.createElement("div"); box.className = "camera-bar";
const button = (name, run) => { const b = document.createElement("button"), i = document.createElement("span"), t = document.createElement("span"); b.className = "btn"; b.type = "button"; b.dataset.camera = name; i.className = "ico"; b.append(i, t); b.addEventListener("click", () => { run(); b.blur(); }); box.append(b); return b; };
const put = (b, text, title) => { const t = b.lastChild; if (t.textContent !== text) t.textContent = text; if (b.title !== title) b.title = title; };
const look = button("look", () => has() ? camera.look(!looking()) : newCamera()), lock = button("lock", () => camera.lock(!camera.locked())), key = button("key", keyCamera);
put(key, "Key Camera", "A keyframe on the camera's position, rotation and field of view at the playhead");
document.querySelector(".vp-toolbar")?.append(box);
function signs() {
	const show = usable(), there = show && has(), on = there && looking(), chord = app.currentKeymap().map.lookThroughCamera?.[0], keys = chord ? app.layoutChord(chord) : "", held = on && camera.locked();
	if (box.hidden === show) box.hidden = !show; if (!show) return;
	if (!there) put(look, "Add Camera", "Makes a camera that stands where you look from now, with its own rows in the timeline");
	else if (on) put(look, "Leave Camera", `Back to your own view, as you left it (${[keys, camera.entered() ? "Escape" : ""].filter(Boolean).join(" or ") || "F10 to F12 too"})`);
	else put(look, "Camera", `Look through the camera${keys ? ` (${keys})` : ""}`);
	look.classList.toggle("on", on); look.setAttribute("aria-pressed", String(on)); lock.hidden = key.hidden = !on; lock.classList.toggle("on", held); lock.setAttribute("aria-pressed", String(held));
	put(lock, "Move with View", held ? "On: orbiting, panning and the wheel move the camera. Click to keep it still" : "Off: the camera stays still. Click, and orbiting, panning and the wheel move the camera itself");
	document.getElementById("frame-guide")?.classList.toggle("moves", held);
}
camera.onChange(signs); store.on("doc", signs); app.tabs.on("switch", signs); app.onKeymapChange(signs); signs();
