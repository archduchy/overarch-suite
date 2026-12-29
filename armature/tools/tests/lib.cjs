// Fixtures for the before/after cases.
const K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o });
const B = { inInterp: "bezier", outInterp: "bezier" };
module.exports = (h) => {
	let n = 0, base = null;
	const only = (process.env.R6T_ONLY || "").split(",").filter(Boolean), t0 = Date.now();
	const log = (x) => h.fs.appendFileSync(h.path.join(process.env.R6T_OUT, "steps.log"), `${Date.now() - t0} ${x}\n`);
	const fresh = async (tracks = {}, comp = {}, extra = {}) => {
		const d = base ??= await h.doc(); const o = { ...d, schema: 2, meta: { ...d.meta, name: "T" + n }, comp: { fps: 60, length: 2, loop: false, workArea: [0, 2], ...comp }, weapon: null, tracks, statics: {}, handTrack: [], markers: [], ...extra };
		delete o.layers; const f = h.path.join(process.env.R6ANIM_DIR, "t" + n++ + ".r6anim"); h.fs.writeFileSync(f, JSON.stringify(o)); h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`!!document.querySelector(".modal")||__animator.file.path()===${JSON.stringify(f)}`, 8000); await h.nap(60);
		const m = await h.modal(); if (m.length) throw new Error("fixture refused: " + m); await h.store("s.setTime(0);s.setSelection({keys:[],layer:null,props:[]})"); return f;
	};
	const attempt = async (name, fn) => {
		if (only.length && !only.includes(name)) return;
		log("start " + name);
		try { await fn(); } catch (e) { h.check(name + " (test error)", false, String(e).slice(0, 200)); }
		for (let i = 0; i < 4 && !h.win.isDestroyed() && (await h.modal()).length; i++) { const p = await h.at(".modal button", "Cancel") ?? await h.at(".modal button"); await h.click(...p); }
		log("end " + name);
	};
	const track = (id) => h.js(`JSON.parse(JSON.stringify(__animator.store.doc.tracks[${JSON.stringify(id)}]??[]))`);
	const select = (layer, keys = []) => h.store(`s.setSelection({keys:${JSON.stringify(keys)},layer:${JSON.stringify(layer)},props:[]})`);
	const menu = async (re) => { await h.js(`[...document.querySelectorAll(".menu-item")].find(e=>${re}.test(e.textContent)).click()`); await h.nap(100); };
	return { K, B, fresh, attempt, track, select, menu, P: "RightShoulder.rotation.pitch", Y: "RightShoulder.rotation.yaw", R: "RightShoulder.rotation.roll" };
};
