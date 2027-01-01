// The pictures of the result: the app's own stage drawn once more, out of sight, without anything that is only there for working (handles, ghosts, nulls,
// the camera's lines, a light's rays). Also the small picture in the Export window, so what it shows is what comes out.
import { eyeOf } from "../../shared/eyes.mjs";
import { THREE, app } from "./app.js";
import { hold, ready as picturesReady, why } from "./flat-pictures.js";
import { paint } from "./flat-paint.js";
import { isPixel, snapper } from "../../shared/pixel.mjs";
import { calm } from "./flat-ink.js";
import { calmLooks } from "./look-draw.js";

/** One renderer of its own, kept: Claude's picture strips have another, and neither gets in the other's way. */
let kept = null;
function stage() {
	if (kept && !kept.renderer.getContext().isContextLost()) return kept;
	if (kept) { kept.view.clear(); kept.renderer.dispose(); }
	const canvas = new OffscreenCanvas(16, 16), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
	renderer.setPixelRatio(1); renderer.shadowMap.enabled = true; renderer.shadowMap.type = 1;
	const rig = app.buildRigScene(app.weapons), floor = rig.scene.getObjectByName("grid"), ground = rig.scene.children.find((o) => o.isMesh);
	return kept = { canvas, renderer, rig, floor, ground, view: app.createSceneView(rig.scene, app.weapons), camera: new THREE.PerspectiveCamera(40, 1, .1, 1e3), colour: new THREE.Color() };
}
/** Free what the last pictures needed. The renderer stays, small. */
export function tidy() {
	paper = null; calm(); calmLooks();
	if (!kept) return;
	kept.view.clear(); kept.renderer.setSize(16, 16, false);
}

/** The sheet a 2D project is drawn on. */
let paper = null;
/** The stage of a 2D project in a picture of w × h: as large as fits, in the middle. One that differs by a pixel at most (a video needs even sides) is not resized. */
function paperOf(doc, look) {
	if (!paper || paper.canvas.width !== look.w || paper.canvas.height !== look.h) { const canvas = new OffscreenCanvas(look.w, look.h); paper = { canvas, ctx: canvas.getContext("2d") }; }
	const { canvas, ctx } = paper, { width, height } = doc.stage, over = [look.w - width, look.h - height], same = over.every((d) => d === 0 || d === 1), fit = Math.min(look.w / width, look.h / height), pixel = isPixel(doc), k = same ? 1 : pixel && fit > 1 ? Math.floor(fit) : fit, { colors } = doc.stage;
	/** Pixel mode: whole pixels only, and the project's own background in the colour it is shown in. */
	const whole = pixel ? Math.floor : (v) => v, ground = pixel && look.background !== null && look.background === doc.stage.background ? colors[snapper(colors).hex(look.background) - 1] : look.background;
	const base = [k, 0, 0, k, same ? 0 : whole((look.w - width * k) / 2), same ? 0 : whole((look.h - height * k) / 2)];
	return (t) => {
		ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, look.w, look.h);
		if (ground !== null) { ctx.fillStyle = ground; ctx.fillRect(0, 0, look.w, look.h); }
		paint(ctx, doc, t, base, { lost: look.lost }); return canvas;
	};
}

/** render_frames for a 2D project: its stage at these frames in one row, each `size` high with its number under it. */
export async function flatStrip(doc, frames, size) {
	const letGo = hold(doc); try { await picturesReady(doc); } catch (e) { letGo(); throw e; } const { width, height, background } = doc.stage, w = Math.min(4 * size, Math.max(24, Math.round(size * width / height))), band = Math.max(12, Math.round(size * .08));
	const shoot = paperOf(doc, { w, h: size, background: background ?? "#d6d6dc", lost: { fill: "#3a3a3e", ink: "#ffffff", font: "\"Segoe UI\", system-ui, sans-serif" } }), strip = new OffscreenCanvas(w * frames.length, size + band), g = strip.getContext("2d");
	g.fillStyle = "#1c1c1e"; g.fillRect(0, 0, strip.width, strip.height); g.font = `600 ${Math.round(band * .75)}px "Segoe UI", system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#ffffff";
	frames.forEach((f, i) => { g.drawImage(shoot(f / doc.comp.fps), i * w, 0); g.fillText(size >= 96 ? `frame ${f}` : String(f), (i + .5) * w, size + band / 2, w - 4); if (i) g.fillRect(i * w, 0, 1, size); });
	letGo(); calm(); calmLooks(); const bytes = await strip.convertToBlob({ type: "image/png" });
	return new Promise((done, no) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = () => no(new Error("the app could not draw the strip")); r.readAsDataURL(bytes); });
}

/** The first and last moment of what is exported, and how often a second a picture is taken: how many there are, and when each one is. */
export function timesOf(comp, part, fps) {
	const [a, b] = part === "all" ? [0, comp.length] : comp.workArea, span = Math.max(0, b - a);
	// as the app plays it: the end is a picture too, unless it loops, where the end is the start again
	const count = comp.loop ? Math.max(1, Math.round(span * fps)) : Math.floor(span * fps + 1e-6) + 1;
	return { count, at: (i) => { const t = Math.min(b, a + i / fps), f = Math.round(t * comp.fps) / comp.fps; return Math.abs(f - t) < 1e-9 ? f : t; } };
}

/** The pictures on the weapons are loaded, also of one that is only drawn later on. */
async function weaponsOf(docs) {
	const { rig } = stage();
	for (const d of docs) if (d.weapon !== null) { rig.setPose(app.poseAt(d, 0), d.weapon); const w = rig.world(); rig.body.place({ ...w, Weapon: w.Weapon ?? w.Torso }, d.weapon); }
	await rig.texturesReady();
}
/** Everything the pictures of `doc` need is there. Gives sentences for what is missing. */
export async function ready(doc) {
	if (!app.isScene(doc)) { await weaponsOf([doc]); return []; }
	if (app.isFlat(doc)) { await picturesReady(doc); return doc.layers.filter((l) => l.visible).map((l) => [l, why(l)]).filter(([, x]) => x).map(([l, x]) => `${l.name}: it is not in the pictures. ${x.replace(" Its keys are kept.", "")}`); }
	const animations = [...new Set(doc.layers.filter((l) => l.kind === "precomp").map((l) => l.src))];
	for (const src of animations) { app.sceneDeps.anims(src); for (let i = 0; i < 200 && app.sceneDeps.state(src) === "loading"; i++) await new Promise((r) => setTimeout(r, 50)); }
	await weaponsOf(animations.map((src) => app.sceneDeps.anims(src)).filter(Boolean));
	for (const k of app.layerKinds.values()) await k.ready?.(doc);
	const lost = doc.layers.filter((l) => l.kind === "precomp" && !app.sceneDeps.anims(l.src)).map((l) => `${l.name}: its animation is missing, so it is not in the pictures`);
	return [...lost, ...doc.layers.map((l) => app.layerKinds.get(l.kind)?.warning?.(l)).filter(Boolean)];
}

/** The scene as it is now: what changes later, also by Claude, does not get into the pictures. */
export function subject(doc) {
	if (!app.isScene(doc)) return { doc, scene: false, anims: null };
	return { doc, scene: true, anims: new Map(doc.layers.filter((l) => l.kind === "precomp").map((l) => [l.src, app.sceneDeps.anims(l.src)])) };
}
const EXTRAS = (o) => !o.isLight;

/**
 * Gives `shoot(t)`, which draws the moment t and gives the canvas it is on (the same one every time).
 * look: { w, h, view, background: null (see-through) or "#rrggbb", grid, shadow }
 */
export function camera(sub, look) {
	if (sub.doc.stage) return paperOf(sub.doc, look);
	const s = stage(), { renderer, rig, view, camera: cam } = s, { doc } = sub, holds = app.sceneDeps.holds;
	view.clear(); renderer.setSize(look.w, look.h, false);
	rig.body.root.visible = !sub.scene; s.ground.visible = look.shadow; s.floor.visible = look.grid;
	if (look.grid) { const g = app.viewport.stage().getObjectByName("grid").geometry; s.floor.geometry.dispose(); s.floor.geometry = g.clone(); }
	if (look.background === null) { rig.scene.background = null; renderer.setClearColor(0, 0); } else rig.scene.background = s.colour.set(look.background);
	const own = look.view === "game" || typeof look.view === "object" ? eyeOf(look.view, doc, sub.scene ? (t) => app.sceneAt(doc, (src) => sub.anims.get(src) ?? null, t, holds) : (t) => app.poseToWorld(app.poseAt(doc, t))) : null;
	const free = look.view === "now" ? app.viewport.eye() : null, fixed = !own && look.view !== "now" && look.view !== "camera" ? app.cameraFor(look.view) : null;
	const put = (matrix, fov) => { cam.matrix.copy(matrix); cam.matrix.decompose(cam.position, cam.quaternion, cam.scale); cam.fov = fov; cam.aspect = look.w / look.h; cam.updateProjectionMatrix(); cam.updateMatrixWorld(true); };
	const through = new THREE.Matrix4(), kinds = new Map(doc.layers?.map((l) => [l.id, l]));
	return (t) => {
		if (!sub.scene) { rig.setPose(app.poseAt(doc, t), doc.weapon); const at = look.view === "camera" ? app.animCamAt(doc, t) : null; if (at?.camera) put(app.cfMatrix(at.camera.cf, through), at.camera.fov); }
		else {
			const at = app.sceneAt(doc, (src) => sub.anims.get(src) ?? null, t, holds);
			view.setFrame(doc, at, true);
			for (const o of view.root.children) { const l = kinds.get(o.userData["layer"]); if (l?.kind === "null") o.visible = false; else if (l?.shape === "light") for (const c of o.children) if (EXTRAS(c)) c.visible = false; }
			if (look.view === "camera" && at.camera) put(app.cfMatrix(at.camera.cf, through), at.camera.fov);
			rig.scene.updateMatrixWorld(true);
		}
		if (free) put(free.matrix, free.fov); else if (fixed) put(fixed.matrixWorld, fixed.fov);
		else if (own) { const e = own(t), straight = Math.hypot(e.from[0] - e.at[0], e.from[2] - e.at[2]) < 1e-3; through.lookAt(new THREE.Vector3(...e.from), new THREE.Vector3(...e.at), straight ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0)).setPosition(...e.from); put(through, e.fov); }
		renderer.render(rig.scene, cam);
		if (renderer.getContext().isContextLost()) throw new Error("The graphics card stopped drawing. Close other programs that use it, then try again.");
		return s.canvas;
	};
}
