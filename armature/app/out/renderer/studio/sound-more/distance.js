// The page "Distance" (docs/180-versions.md): the mix as it is heard from some studs away in Roblox. Only the listening changes: the player gets another document (heardFrom), while the one that is edited, saved and exported never knows.
import { app } from "../app.js";
import { MODES, WALLS, FIRST, RANGE, hearAt, heardFrom, realAir, tidy } from "../../../shared/sound-more/versions-distance.mjs";
import { el, makeSwitch, showSwitch, choice, select, fill, withFoot, toPos, fromPos, rounded } from "../sound-fx-panel.js";

const REAL = Math.round(realAir() * 1000) / 10, AIRS = [["0", "No Air", 0], ["real", "Real Air", REAL], ["thick", "Thick Air", 12]], FLOOR = -48, POINTS = 600;
const INK = { line: "", grid: "", zero: "", here: "", bg: "", text: "" }; let coloured = false;
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), whole = (v) => v >= 100 ? String(Math.round(v)) : String(rounded(v, 1));

function create(host, hub) {
	if (!coloured) { coloured = true; window.Look.colours(INK, { line: "--sp-curve", grid: "--sp-grid", zero: "--sp-zero", here: "--sp-point", bg: "--sp-plot", text: "--ink2" }); }
	let o = { ...FIRST }, on = false, by = "slider", source = "", shown = false, undo = null, memo = null, watch = null, stood = null;

	// ---- where the camera is
	const eye = () => { const e = app.viewport.eye().matrix.elements; return [e[12], e[13], e[14]]; };
	const sources = (doc) => app.isScene(doc) ? doc.layers.filter((l) => l.kind === "precomp") : [];
	/** Studs between the camera and what makes the sound, at this time. Without a camera layer the view is the camera. */
	function studsAt(doc, t) {
		if (!app.isScene(doc)) return far(eye(), app.poseToWorld(app.poseAt(doc, t)).Torso.p); const f = app.sceneAt(doc, app.sceneDeps.anims, t, app.sceneDeps.holds), x = f.precomps[source]; return far(f.camera?.cf.p ?? eye(), x ? x.parts?.Torso?.p ?? x.place.p : [0, 0, 0]);
	}
	/** The way over the whole animation, or one distance when nothing moves. */
	function wayOf(doc) {
		if (by === "slider") return o.studs; const n = Math.max(1, Math.min(POINTS, Math.round(doc.comp.length * doc.comp.fps))), l = Array.from({ length: n + 1 }, (_, i) => { const t = doc.comp.length * i / n; return [t, studsAt(doc, t)]; }); return l.every((p) => Math.abs(p[1] - l[0][1]) < .05) ? l[0][1] : l;
	}
	const here = () => by === "slider" ? o.studs : studsAt(hub.doc(), app.store.time);

	// ---- what is heard
	/** The document for the player; the same object again while nothing changed, as the player asks often. */
	function listened(doc) { if (!on || !shown || !doc.sound) return doc; if (memo?.doc !== doc || memo.o !== o) memo = { doc, o, out: heardFrom(doc, o, wayOf(doc)) }; return memo.out; }
	function joined(yes) {
		if (yes === (undo !== null)) return; if (!yes) { undo(); undo = null; return; }
		const p = hub.player, { start, update, scrub } = p; p.start = (x) => start({ ...x, doc: listened(x.doc) }); p.update = (doc) => update(listened(doc)); p.scrub = (doc, sample) => scrub(listened(doc), sample); undo = () => Object.assign(p, { start, update, scrub });
	}
	/** Something changed: what plays goes on with it. */
	function renew() { memo = null; const live = on && shown, was = undo !== null; joined(live); if ((live || was) && hub.player.playing) hub.player.update(hub.doc()); clearInterval(watch); watch = live && by === "camera" ? setInterval(follow, 250) : null; draw(); }
	/** The view was turned by hand, without the document knowing. */
	function follow() { const d = studsAt(hub.doc(), 0); if (stood !== null && Math.abs(d - stood) > .2) { stood = d; renew(); } else stood = d; }
	const set = (x) => { o = tidy({ ...o, ...x }); renew(); };

	// ---- what is seen
	const turn = makeSwitch("Listen From There", "On: you hear the mix as from that distance, as long as this page is open. Exports never change", () => { on = !on; renew(); }), says = el("span", "sp-title vd-says"), head = el("div", "sp-head"); head.append(turn, says);
	const plot = el("canvas", "vd-plot"); plot.setAttribute("role", "img"); plot.title = "How loud it is at each distance. Click or drag to go there";
	const number = (label, k, suffix, step, decimals, tip) => { const n = app.numberField({ value: o[k], step, decimals, suffix, min: RANGE[k][0], max: RANGE[k][1], rest: () => FIRST[k], onChange: (v) => set({ [k]: v }) }); n.el.title = tip; n.el.setAttribute("aria-label", label); return n; }, field = (label, tip, ...kids) => { const b = el("div", "sp-field"); b.title = tip; b.append(el("span", "sp-label", label), ...kids); return b; };
	const from = choice("Where you hear it from", [["slider", "Slider", "Set the distance yourself"], ["camera", "Camera", "From the camera, all along the animation: the scene's camera, or the view when there is none"]], (v) => { by = v; stood = null; renew(); });
	const range = el("input"), studs = number("Distance", "studs", "", .5, 1, "Studs from the sound"); range.type = "range"; range.min = "0"; range.max = "1000"; range.setAttribute("aria-label", "Distance in studs"); range.title = "Studs from the sound"; const most = () => Math.max(20, o.far * 1.2); range.addEventListener("input", () => set({ studs: rounded(fromPos(range.value / 1000, 0, most()), 1) })); range.addEventListener("pointerup", () => range.blur());
	const slide = el("div", "sp-slider"); slide.append(range, studs.el); const distance = field("Distance", "Studs from the sound", slide), who = select("What makes the sound", [], (v) => { source = v; renew(); }), whoBox = field("Sound From", "Which character makes the sound", who);
	const mode = select("How it gets quieter with the distance, as Roblox has it", MODES.map(([k, name]) => [k, name]), (v) => set({ mode: v })), about = el("p", "sp-hint"), near = number("Nearest", "near", " studs", .2, 1, "Up to here it is as loud as it is"), end = number("Farthest", "far", " studs", 1, 0, "From here on it is silent. \"Natural\" doesn't use it"), bounds = el("div", "sp-values"); bounds.append(near.el, el("span", "sp-hint", "to"), end.el);
	const air = choice("What the air takes from the highs", AIRS.map(([k, name, v]) => [v, name, v === 0 ? "The air takes nothing. Roblox does this unless a game switches its acoustic simulation on" : v === REAL ? `As real air does: ${REAL} dB at 10 kHz over 100 studs` : "More than real air, as many games do it: 12 dB at 10 kHz over 100 studs"]), (v) => set({ air: v })), wall = choice("What stands between", WALLS.map(([k, name, db]) => [k, name, db ? `${-db} dB quieter and dull. Roblox's own walls may take another amount` : "Nothing between you and the sound"]), (v) => set({ wall: v }));
	const note = el("p", "sp-hint", "Air and walls are close to what an ear expects, not Roblox's own sums. In the game the sound also comes from a side; here it is in the middle."), body = el("div", "sp-body"); body.append(from.el, whoBox, distance, plot, field("Curve", "How it gets quieter with the distance", mode), about, field("Range", "From how near and up to how far the curve goes", bounds), air.el, wall.el, note); withFoot(host, [body], [head]);
	const go = (e) => { const r = plot.getBoundingClientRect(); if (r.width) { if (by !== "slider") by = "slider"; set({ studs: rounded(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * most(), 1) }); } };
	plot.addEventListener("pointerdown", (e) => { if (e.button === 0) { plot.setPointerCapture(e.pointerId); go(e); } }); plot.addEventListener("pointermove", (e) => { if (plot.hasPointerCapture(e.pointerId)) go(e); });

	function paint(d) {
		const w = plot.clientWidth, h = plot.clientHeight, k = devicePixelRatio; if (!w || !h) return; if (plot.width !== Math.round(w * k) || plot.height !== Math.round(h * k)) { plot.width = Math.round(w * k); plot.height = Math.round(h * k); }
		const c = plot.getContext("2d"), x = (s) => s / most() * w, y = (db) => 4 + (h - 8) * Math.min(1, db / FLOOR); c.setTransform(k, 0, 0, k, 0, 0); c.fillStyle = INK.bg; c.fillRect(0, 0, w, h); c.font = "10px sans-serif"; c.textBaseline = "bottom"; c.lineWidth = 1;
		for (let db = -12; db > FLOOR; db -= 12) { c.strokeStyle = INK.grid; c.beginPath(); c.moveTo(0, Math.round(y(db)) + .5); c.lineTo(w, Math.round(y(db)) + .5); c.stroke(); c.fillStyle = INK.text; c.fillText(`${db} dB`, 4, y(db) - 1); }
		c.strokeStyle = INK.zero; for (const s of o.mode === "Inverse" || o.mode === "Custom" ? [o.near] : [o.near, o.far]) { c.beginPath(); c.moveTo(Math.round(x(s)) + .5, 0); c.lineTo(Math.round(x(s)) + .5, h); c.stroke(); }
		c.strokeStyle = INK.line; c.lineWidth = 2; c.beginPath(); for (let i = 0; i <= w; i++) c.lineTo(i, y(Math.max(FLOOR, hearAt(o, i / w * most()).db))); c.stroke(); const at = Math.min(w - 5, Math.max(5, x(d))); c.fillStyle = INK.here; c.beginPath(); c.arc(at, y(Math.max(FLOOR, hearAt(o, d).db)), 5, 0, 2 * Math.PI); c.fill();
	}
	function draw() {
		if (!shown) return; const doc = hub.doc(), all = sources(doc); if (all.length && !all.some((l) => l.id === source)) source = all[0].id; fill(who, all.map((l) => [l.id, l.name])); who.value = source; whoBox.hidden = by === "slider" || all.length < 2; distance.hidden = by !== "slider"; showSwitch(turn, on); from.set(by); air.set(o.air); wall.set(o.wall); mode.value = o.mode;
		const d = here(), h = hearAt(o, d), [, , text] = MODES.find((m) => m[0] === o.mode); about.textContent = `${text}.`; studs.set(o.studs); near.set(o.near); end.set(o.far); range.value = String(Math.round(toPos(Math.min(o.studs, most()), 0, most()) * 1000)); window.Look.range(range); says.textContent = `${whole(d)} studs: ${h.db <= -96 ? "silent" : `${rounded(h.db, 1)} dB`}${h.cut < 19999 ? ", duller" : ""}`; plot.setAttribute("aria-label", `Volume over distance. ${says.textContent}`); paint(d);
	}
	hub.on("time", () => { if (shown && by === "camera") draw(); }); for (const ev of ["doc", "tab"]) hub.on(ev, () => { memo = null; stood = null; draw(); }); new ResizeObserver(() => draw()).observe(plot); window.Look.onTheme(() => draw(), false);
	return { show(yes) { if (yes === shown) { if (yes) draw(); return; } shown = yes; renew(); }, open(what) { if (what?.studs !== undefined) { by = "slider"; on = true; set({ studs: what.studs }); } }, get listening() { return undo !== null; }, listened };
}
export const distance = { id: "distance", text: "Distance", tip: "Hear the mix as from some studs away in Roblox", create };
