// Helpers for the tests of several things chosen at once (1.2.0): scenes with many objects, choosing them, the handle they share, where everything is.
module.exports = (h) => {
	const V = require("./lib-view.cjs")(h), J = JSON.stringify;
	const eye = (position, poi) => h.js(`(()=>{const c=__animator.camera;c.set({...c.values(),orientation:[0,0,0],rotation:[0,0,0],poi:${J(poi)},position:${J(position)}})})()`);
	const object = (id, shape = "box", o = {}) => ({ id, kind: "object", name: o.name ?? `${shape} ${id}`, parent: o.parent ?? null, shape, color: o.color ?? "#8899aa" });
	/** Puts these layers and values into the scene shown, in one step. */
	const put = async (layers, statics = {}, tracks = {}) => { await h.js(`__animator.store.apply(d=>({...d,layers:${J(layers)},statics:{...d.statics,...${J(statics)}},tracks:{...d.tracks,...${J(tracks)}}}),"put")`); await h.nap(120); };
	/** The empty animation the program starts with, kept before the first scene: `fresh` of the other helpers takes whatever is open, which may be a scene by now. */
	const prime = async () => { if (!h.emptyAnimation && await h.js("!__animator.store.doc.layers")) h.emptyAnimation = await h.doc(); return h.emptyAnimation; };
	const fresh = async () => {
		const d = await prime(); if (!d) throw new Error("no animation to begin with"); const f = h.path.join(process.env.R6ANIM_DIR, `several${Date.now()}.r6anim`);
		h.fs.writeFileSync(f, J({ ...d, meta: { ...d.meta, name: "Several" }, comp: { fps: 60, length: 2, loop: false, workArea: [0, 2] }, weapon: null, tracks: {}, statics: {}, handTrack: [], markers: [] })); h.queue.open.push(f); await h.key("Ctrl+o");
		if (!await h.until(`__animator.file.path()===${J(f)}`, 8000)) throw new Error("not opened: " + await h.modal()); await h.store("s.setTime(0);s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(80); return f;
	};
	/** A new scene of n boxes in rows on the floor, o1 to on. */
	const boxes = async (name, n, more = {}) => {
		await prime(); await V.newScene(name); const wide = Math.ceil(Math.sqrt(n)), layers = [], st = {};
		for (let i = 0; i < n; i++) { const id = `o${i + 1}`; layers.push(object(id)); st[`${id}.position.x`] = (i % wide - (wide - 1) / 2) * 2; st[`${id}.position.y`] = 0; st[`${id}.position.z`] = (Math.floor(i / wide) - (wide - 1) / 2) * 2; for (const c of "xyz") { st[`${id}.rotation.${c}`] = 0; st[`${id}.scale.${c}`] = 1; } }
		await put(layers, { ...st, ...more }); await eye([0, 7 + wide, -9 - 2 * wide], [0, 0, 0]); await h.nap(80); return layers.map((l) => l.id);
	};
	/** Chooses these as clicks in the list do: the last one is the main one. */
	const choose = async (ids, main = ids.at(-1)) => { await h.js(`(async()=>{const {app}=await import("./studio/app.js"),s=__animator.store,ids=${J(ids)};if(app.severalParts)return app.severalParts.chooseRows(s,ids,${J(main)});s.setSelection({keys:[],layer:ids[0],props:[]});for(const id of ids.slice(1))app.toggleRow(s,id);if(s.selection.layer!==${J(main)})s.setSelection({...s.selection,layer:${J(main)}})})()`); await h.nap(60); };
	/** All that is chosen, in the order of the layers. */
	const chosen = () => h.js(`(async()=>{const {app}=await import("./studio/app.js"),s=__animator.store;return [...app.chosenRows(s.doc,s.selection)]})()`);
	/** The places and turns of these in the world. */
	const all = (ids) => h.js(`Object.fromEntries(${J(ids)}.map(id=>[id,__animator.partCF(id)]))`);
	const esc = () => h.key("Escape"), steps = V.steps;
	/** Presses on a handle, moves by px along it and calls `during` before letting go. */
	const grab = async (axis, px, during, o = {}) => { const g = await h.js(`__animator.gizmoHandle(${J(axis)})`); if (!g) throw new Error("no handle " + axis); await h.drag([g.x, g.y], [g.x + g.dx * px, g.y + g.dy * px], { steps: 10, during, ...o }); await h.nap(60); };
	/** Pulls a size handle away from the middle: grab takes a handle near the middle, on either side of it. */
	const grow = async (axis, px) => { const g = await h.js(`__animator.gizmoHandle(${J(axis)})`), c = await V.px(await h.js("__animator.studio.several.point()")); if (!g) throw new Error("no handle " + axis); const n = Math.hypot(g.x - c[0], g.y - c[1]), u = [(g.x - c[0]) / n, (g.y - c[1]) / n], a = [g.x + u[0] * 25, g.y + u[1] * 25]; await h.drag(a, [a[0] + u[0] * px, a[1] + u[1] * px], { steps: 10 }); await h.nap(60); };
	const name = (id) => h.at(`[data-name="${id}"]`);
	return { ...V, fresh, eye, object, put, boxes, choose, chosen, all, esc, steps, grab, grow, name };
};
