// The pictures of the open 2D projects, decoded once each: asked for by fingerprint, checked before they are decoded, and let go when no open project uses them.
import { app } from "./app.js";
import { Refused } from "../../shared/glb.mjs";
import { lookAt, PICTURE, PICTURE_MIME } from "../../shared/pictures.mjs";
import { assetsIn } from "../../shared/curves2d.mjs";

/** fingerprint → { state: "loading" | "ready" | "lost" | "bad" | "full", bitmap, w, h, why, room } */
const held = new Map(), hearing = new Set();
let room = 0;
export const onPictures = (fn) => { hearing.add(fn); };
let told = 0, later = 0;
const speak = () => { clearTimeout(later); later = 0; told = performance.now(); for (const fn of hearing) fn(); app.precompChanged(); };
/** At most ten times a second: the pictures of a series come in one after the other. */
const tell = () => { if (performance.now() - told > 100) speak(); else later ||= setTimeout(speak, 100); };
/** The pictures a project uses, those in the frames of its drawings too. */
export const assetsOf = (doc) => doc.layers.flatMap(assetsIn);
/** Projects that are being exported or shown to Claude, as they were when that began. */
const working = new Set();
const isFlat = app.isFlat, usedNow = () => new Set([...app.tabs.list().map((t) => t.store.doc), ...working].flatMap((d) => isFlat(d) ? assetsOf(d) : []));

/** Lets go of what no open project shows; undoing back to one of them asks for it again. */
function sweep() {
	const used = usedNow();
	for (const [id, e] of [...held]) if (!used.has(id) && !e.wanted) { held.delete(id); room -= e.room; e.room = 0; e.bitmap?.close(); }
}
app.tabs.on("list", sweep);
/** The pictures of this project stay, whatever is changed or closed meanwhile, until what this gives is called. */
export function hold(doc) { const mine = { ...doc }; working.add(mine); return () => { if (working.delete(mine)) sweep(); }; }
const FULL = "The open projects hold too many large pictures at once. Close a project, or use smaller pictures.";
/** Room for w × h more, or Refused. The room is taken before anything is decoded. */
function take(e, w, h) {
	const all = w * h;
	if (room + all > PICTURE.all) sweep();
	if (room + all > PICTURE.all) throw Object.assign(new Refused(FULL), { full: true });
	e.room = all; room += all;
}
async function decode(e, bytes) {
	const look = lookAt(bytes); take(e, look.w, look.h);
	try {
		// the size counts as the picture is shown: a photo may be turned by what its camera wrote into it
		e.bitmap = await createImageBitmap(new Blob([bytes], { type: PICTURE_MIME[look.kind] }));
	} catch { throw new Refused("This picture is damaged and can't be read."); }
	e.w = e.bitmap.width; e.h = e.bitmap.height;
	if (e.w * e.h > e.room) throw new Refused("This picture is damaged and can't be read.");
	e.state = "ready"; e.why = "";
}
function fail(e, x) { room -= e.room; e.room = 0; e.bitmap?.close(); e.bitmap = null; e.state = x.message === FULL ? "full" : "bad"; e.why = x instanceof Refused ? x.message : "This picture can't be read."; }

/** Just imported: its bytes are here already. Throws Refused. */
export async function takeIn(id, bytes) {
	const old = held.get(id); if (old?.state === "loading") await old.done;
	const now = held.get(id); if (now?.state === "ready") return now;
	const e = { state: "loading", bitmap: null, w: 0, h: 0, why: "", room: 0, wanted: true }; held.set(id, e);
	try { await (e.done = decode(e, bytes)); return e; } catch (x) { fail(e, x); held.delete(id); throw x instanceof Refused ? x : new Refused(e.why); }
}
/** Imported pictures are in a project now, or are not wanted after all. */
export function settled(ids) { for (const id of ids) { const e = held.get(id); if (e) e.wanted = false; } sweep(); }

const pathOf = (id) => { for (const t of app.tabs.list()) if (t.path && isFlat(t.store.doc) && assetsOf(t.store.doc).includes(id)) return t.path; return null; };
function load(id) {
	const e = { state: "loading", bitmap: null, w: 0, h: 0, why: "", room: 0, wanted: false }; held.set(id, e);
	e.done = (async () => {
		try {
			// one whose file is damaged is looked for again like a missing one: the right file may be put back
			let why = "The picture file is missing."; const bytes = await window.drawings.read(pathOf(id), id).catch((x) => { why = x.message; return null; });
			if (!bytes) { e.state = "lost"; e.why = why; } else await decode(e, bytes);
		} catch (x) { fail(e, x); }
		if (held.get(id) !== e) { room -= e.room; e.room = 0; e.bitmap?.close(); return; } // let go meanwhile
		tell();
	})();
	return e;
}
/** What is known of a picture now; asked for the first time it is loaded, and `onPictures` tells when it is there. */
export const look = (id) => held.get(id) ?? load(id);
/** All pictures of a project are there, or are known not to be. */
export async function ready(doc) { for (const id of new Set(assetsOf(doc))) { const e = look(id); if (e.state === "loading") await e.done; } if (later) speak(); }
let fetching = false;
/** Pictures of a series are asked for ahead, one after the other, so that playing it the first time shows them. */
export async function fetchAll(doc) {
	if (fetching) return; const next = assetsOf(doc).find((id) => !held.has(id)); if (!next) return;
	fetching = true; try { for (const id of new Set(assetsOf(doc))) { if (held.has(id)) continue; if (!usedNow().has(id)) break; await look(id).done; } } finally { fetching = false; }
}
const wrong = (id) => { const e = held.get(id); return e && e.state !== "ready" && e.state !== "loading" ? e : null; };
export function why(l) {
	if (l.asset) { const e = wrong(l.asset); return e ? `${e.why} Its keys are kept.` : null; }
	const bad = [...new Set(assetsIn(l))].map(wrong).filter(Boolean); return bad.length ? bad.length === 1 ? `A frame's picture can't be shown: ${bad[0].why}` : `${bad.length} frames' pictures can't be shown: ${bad[0].why}` : null;
}
export const heldNow = () => ({ room, count: held.size });

// a missing picture may have been put back meanwhile, and room may be free again
const again = () => { let some = false; for (const [id, e] of [...held]) if (e.state === "lost" || e.state === "full") { held.delete(id); some = true; } if (some) tell(); };
addEventListener("focus", again);
export const retry = again;
