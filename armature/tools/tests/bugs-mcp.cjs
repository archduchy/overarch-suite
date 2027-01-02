module.exports = async (h) => {
	const root = process.env.R6ANIM_DIR, { path, fs } = h; const { attempt } = require("./lib.cjs")(h);
	let actor;
	const J = async (tool, a) => { const r = await h.mcp(tool, a); let v = null; try { v = JSON.parse(r.text); } catch { } return { err: r.isError ? r.text.slice(0, 220) : null, v }; };
	const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
	const make = async (name, more = {}) => { const r = await J("new_animation", { name, ...more }); if (r.err) throw new Error(r.err); return r.v.path; };
	if ((process.env.R6T_ONLY || "x").match(/x|scene parent|limits/)) actor = await make("Actor", { ops: [{ op: "static", prop: "Body.Forward", v: 7 }] });
	await attempt("scene parent", async () => {
		const s = (await J("new_scene", { name: "Sc", length: 2 })).v.path;
		const r = await J("edit_animation", { path: s, ops: [{ op: "addLayer", kind: "null" }, { op: "addLayer", kind: "precomp", src: "Actor/Actor.r6anim" }, { op: "parent", layer: "n1", to: { layer: "p1", part: "Head" } }] });
		const p = await J("sample_pose", { path: s, frames: [0], world: true }); const n = JSON.stringify(p.v).match(/"n1":\{[^}]*\}/)?.[0] ?? JSON.stringify(p).slice(0, 200); const nums = (n.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).slice(1, 4).map(Number);
		h.check("parenting to a precomp added in the same call keeps the layer in place", !r.err && nums.length === 3 && nums.every((x) => Math.abs(x) < 1e-6), [r.err, n]);
		const m = await J("edit_animation", { path: s, ops: [{ op: "addLayer", kind: "precomp", src: "Nope/Nope.r6anim" }] }); h.check("adding a missing precomp is reported", !!m.err || m.v.warnings.length > 0, m);
	});
	await attempt("off grid", async () => {
		const p = await make("Grid", { ops: [{ op: "key", prop: "Neck.rotation.pitch", t: 0, v: 1 }, { op: "key", prop: "Neck.rotation.pitch", t: 1 / 60, v: 10 }, { op: "marker", t: 1 / 60, name: "m" }] });
		await J("edit_animation", { path: p, ops: [{ op: "comp", fps: 24 }] }); const t = read(p).tracks["Neck.rotation.pitch"][1].t;
		await J("edit_animation", { path: p, ops: [{ op: "key", prop: "Neck.rotation.pitch", t, v: 99 }] }); const k = read(p).tracks["Neck.rotation.pitch"].map((x) => [x.t, x.v]); h.check("a key off the frame grid can be changed by its own time", k.length === 2 && k[1][1] === 99, k);
		const r = await J("edit_animation", { path: p, ops: [{ op: "removeKey", prop: "Neck.rotation.pitch", t }, { op: "removeMarker", t }] }); h.check("a key and marker off the grid can be removed", !r.err && read(p).markers.length === 0, r);
	});
	await attempt("hand", async () => {
		const p = await make("Hand", { weapon: "sword", ops: [{ op: "hand", t: 1.5, hand: "right" }, { op: "hand", t: 0, hand: "left" }] }); const t = read(p).handTrack; h.check("hand ops in any order are all kept", t.length === 2 && t[1]?.hand === "right", t);
	});
	await attempt("limits", async () => {
		const r = await J("new_animation", { name: "Slow", fps: 0.0001 }); h.check("a frame rate that makes a huge comp is refused", !!r.err, r);
		const b = path.join(root, "Huge.r6anim"), d = read(actor); d.comp.length = 1e9; d.comp.workArea = [0, 1e9]; fs.writeFileSync(b, JSON.stringify(d)); 
		if (process.env.R6T_APP?.includes("original")) h.check("a file with a huge length is refused, not opened (the window hangs)", false, "a huge length must not hang (files.cjs lenHuge)");
		else { h.queue.open.push(b); await h.key("Ctrl+o"); await h.nap(300); const m = await h.js(`(()=>{const d=document.querySelector(".modal");return d&&{text:d.textContent,tips:[d,...d.querySelectorAll("[title]")].map(x=>x.title)}})()`), open = (await h.doc())?.comp?.length; h.check("a file with a huge length is refused, not opened", !!m && /Huge is damaged and can't be read\./.test(m.text) && open !== 1e9, [m, open]); h.check("its tooltip gives the exact fault", !!m && m.tips.some((x) => /at most 3600/.test(x)), m); }
	});
	await attempt("import", async () => {
		const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
		const src = path.join(root, "one.json"); const part = (x, y, z) => ({ p: [x, y, z], r: I }); const frame = { HumanoidRootPart: part(0, 3, 0), Torso: part(0, 3, 0), Head: part(0, 4.5, 0), "Right Arm": part(1.5, 3, 0), "Left Arm": part(-1.5, 3, 0), "Right Leg": part(0.5, 1, 0), "Left Leg": part(-0.5, 1, 0) };
		const flat = Object.fromEntries(Object.entries(frame).map(([k, v]) => [k, [...v.p, ...v.r]]));
		fs.writeFileSync(src, JSON.stringify({ fps: 30, frames: [flat, flat, flat] })); const r = await J("import_frames", { source: src, name: "ImpL", weapon: "sword", hand: "left" }); if (r.err) throw new Error(r.err);
		h.check("an import with hand left is held in the left hand", read(r.v.path).statics["Weapon.hand"] === 1, read(r.v.path).statics["Weapon.hand"]);
		fs.writeFileSync(src, JSON.stringify({ fps: 30, frames: [flat] })); const o = await J("import_frames", { source: src, name: "ImpOne" }); h.check("a one-frame import has a length", !o.err && read(o.v.path).comp.length > 0, o.err ?? read(o.v.path).comp);
	});
	await attempt("two tabs", async () => {
		const p = await make("Aaa"); await J("open_in_app", { path: p }); await h.nap(300); const n = (await h.st()).tabs.length; await J("open_in_app", { path: p.replace(/\\/g, "/") }); await h.nap(300); const m = (await h.st()).tabs.length;
		h.check("the same file written with / opens no second tab", m === n, [n, m]);
	});
	await attempt("promote", async () => {
		const p = await make("Mas"); const t = (await J("new_take", { of: p })).v.path; await J("open_in_app", { path: t }); await h.nap(300); await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"owner unsaved"}}),"note")`); await h.nap(200);
		process.env.R6ANIM_TEST_PROMOTE = "allow"; const r = await J("promote_take", { path: t }); h.check("a take with unsaved changes is not promoted", !!r.err && /unsaved/.test(r.err), r);
	});
};
