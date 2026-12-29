module.exports = async (h) => {
	const { attempt } = require("./lib.cjs")(h); const { K } = require("./lib.cjs")(h);
	await attempt("rings", async () => {
		await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type("RingScene"); await h.key("Enter"); await h.until("__animator.store.doc.layers", 4000); await h.nap(200); await h.key("Ctrl+Alt+Shift+y"); await h.nap(200);
		const g = await h.js(`__animator.gizmoHandle("Y")`); if (!g) throw new Error("no ring"); await h.drag([g.x, g.y], [g.x + g.dx * 170, g.y + g.dy * 170], { steps: 14 });
		const v = await h.js(`(()=>{const d=__animator.store.doc,s=__animator.store.selection.layer+".rotation.y";return d.statics[s]??d.tracks[s]?.map(k=>k.v)})()`); h.check("a scene ring dragged past half a turn keeps counting", Math.abs(v) > 181, v);
	});
	await attempt("delete layer", async () => {
		const id = await h.js("__animator.store.selection.layer"); const p = id + ".position.x"; await h.store(`s.apply(d=>({...d,statics:Object.fromEntries(Object.entries(d.statics).filter(([k])=>k!=="${p}")),tracks:{...d.tracks,"${p}":${JSON.stringify([K(0, 0), K(1, 5)])}}}),"k")`); await h.nap(150);
		const [x, y] = await h.js(`__animator.timeline.diamondXY("${id}",1)`); await h.click(x, y); const sel = (await h.st()).sel; await h.click(x + 45, y); await h.key("Delete"); const n = await h.js("__animator.store.doc.layers.length"); h.check("Delete after letting go of a key keeps the layer", sel.keys.length > 0 && n === 1, [sel.keys.length, n]);
		await h.click(x, y); await h.click(x, y, { mods: "Shift" }); await h.key("Delete"); const u = await h.js("__animator.store.doc.layers.length"); h.check("and after a Shift+click that lets go of it", u === 1, u);
		await h.press(`[data-name="${id}"]`); await h.key("Delete"); const m = await h.js("__animator.store.doc.layers.length"); h.check("Delete on a selected layer row still removes it", m === 0, m);
	});
};
