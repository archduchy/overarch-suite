// Where Claude looks from: its own camera and "game", the way a player sees a character in Roblox at the start. For render_frames and the video of export_file; main checks with `wrongEye`, the page draws with `eyeOf`.
// Nothing of it is written to a file.

export const NAMED = ["front", "left", "top", "three-quarter", "camera", "game"], MOST_VIEWS = 4;
/** Roblox's own camera at the start: 12.5 studs behind a point 1.5 above the middle of the root, looking down a little. It goes with the root, not with what an animation does to the body. */
const GAME = { away: 12.5, over: 1.5, down: 15 * Math.PI / 180, fov: 70, root: 3 };
const PARTS = ["Head", "Torso", "Right Arm", "Left Arm", "Right Leg", "Left Leg"], isPoint = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e4), times = (c, v) => c.p.map((p, i) => p + c.r[3 * i] * v[0] + c.r[3 * i + 1] * v[1] + c.r[3 * i + 2] * v[2]);
/** What is wrong with a camera, as a sentence, or null. */
export function wrongEye(v, doc) {
	const characters = doc.layers?.filter((l) => l.kind === "precomp") ?? null;
	if (v === "game") return characters && !characters.length ? "the view game needs a character, and this scene has none" : null;
	if (!v || typeof v !== "object" || Array.isArray(v)) return "the camera is {from, at, fov?, follow?}";
	const odd = Object.keys(v).find((k) => !["from", "at", "fov", "follow"].includes(k)); if (odd) return `the camera has no ${odd.slice(0, 40)}`;
	if (!isPoint(v.from) || !isPoint(v.at)) return "the camera's from and at are points [x, y, z] in studs"; if (Math.hypot(...v.from.map((n, i) => n - v.at[i])) < .01) return "the camera's from and at are the same place";
	if (v.fov !== undefined && !(Number.isFinite(v.fov) && v.fov >= 1 && v.fov <= 120)) return "the camera's fov is 1 to 120 degrees";
	if (v.follow !== undefined && !(characters ? thing(doc, v.follow) : PARTS.includes(v.follow))) return characters ? "follow is the id of a layer, or of a character with a part, like p1.Head" : `follow is a part of the body: ${PARTS.join(", ")}`;
	return null;
}
function thing(doc, follow) {
	if (typeof follow !== "string") return null; const dot = follow.indexOf("."), id = dot < 0 ? follow : follow.slice(0, dot), part = dot < 0 ? null : follow.slice(dot + 1), l = doc.layers.find((x) => x.id === id);
	return l && (part === null || l.kind === "precomp" && PARTS.includes(part)) ? { l, part } : null;
}
/** at(t): a scene's frame (sceneAt), or an animation's parts (poseToWorld). Gives (t) -> { from, at, fov }. */
export function eyeOf(v, doc, at) {
	const scene = !!doc.layers;
	if (v === "game") {
		const l = scene ? doc.layers.find((x) => x.kind === "precomp") : null, place = (t) => l ? at(t).precomps[l.id].place : { p: [0, 0, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, { r } = place(0), flat = Math.hypot(r[2], r[8]), back = flat > 1e-6 ? [r[2] / flat, r[8] / flat] : [0, 1];
		return (t) => { const c = times(place(t), [0, GAME.root, 0]), look = [c[0], c[1] + GAME.over, c[2]], far = GAME.away * Math.cos(GAME.down); return { at: look, from: [look[0] + back[0] * far, look[1] + GAME.away * Math.sin(GAME.down), look[2] + back[1] * far], fov: GAME.fov }; };
	}
	const fov = v.fov ?? 40; if (v.follow === undefined) return () => ({ from: v.from, at: v.at, fov });
	const it = scene ? thing(doc, v.follow) : null, middle = (t) => { const f = at(t); if (!scene) return f[v.follow].p; const c = f.precomps[it.l.id]; return c ? c.parts?.[it.part ?? "Torso"]?.p ?? c.place.p : f.nulls[it.l.id]?.p ?? [0, 0, 0]; };
	return (t) => { const m = middle(t); return { from: v.from.map((n, i) => n + m[i]), at: v.at.map((n, i) => n + m[i]), fov }; };
}
