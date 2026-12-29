// Before/after cases: each h.check fails on 0.1.0 when the bug is real.
module.exports = async (h) => {
	const K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o });
	const B = { inInterp: "bezier", outInterp: "bezier" };
	let n = 0;
	const fresh = async (tracks = {}, comp = {}, extra = {}) => {
		const d = await h.doc(); const o = { ...d, schema: 2, meta: { ...d.meta, name: "T" + n }, comp: { fps: 60, length: 2, loop: false, workArea: [0, 2], ...comp }, weapon: null, tracks, statics: {}, handTrack: [], markers: [], ...extra };
		delete o.layers; const f = h.path.join(process.env.R6ANIM_DIR, "t" + n++ + ".r6anim"); h.fs.writeFileSync(f, JSON.stringify(o)); h.queue.open.push(f); await h.key("Ctrl+o"); await h.nap(250);
		const m = await h.modal(); if (m.length) throw new Error("fixture refused: " + m); await h.store("s.setTime(0);s.setSelection({keys:[],layer:null,props:[]})"); return f;
	};
	const tr = (id) => h.js(`JSON.parse(JSON.stringify(__animator.store.doc.tracks[${JSON.stringify(id)}]??[]))`);
	const attempt = async (name, fn) => { try { await fn(); } catch (e) { h.check(name + " (test error)", false, String(e).slice(0, 200)); } for (let i = 0; i < 4 && (await h.modal()).length; i++) { const p = await h.at(".modal button", "Cancel") ?? await h.at(".modal button"); await h.click(...p); } };
	const P = "RightShoulder.rotation.pitch", Y = "RightShoulder.rotation.yaw", R = "RightShoulder.rotation.roll";

	await attempt("marker", async () => {
		const f = await fresh({}, {}, { markers: [{ t: 0.5, length: 0.5, name: "m", note: "" }] });
		const a = await h.js("__animator.timeline.markerXY(0)"); const x = await h.js("__animator.timeline.timeX(1.95)");
		await h.drag(a, [x, a[1]]); const m = (await h.doc()).markers[0];
		await h.key("Ctrl+s"); await h.nap(200); const msg = await h.modal();
		h.check("marker with a length dragged to the end still saves", m.t > 0.6 && m.t + m.length <= 2 + 1e-9 && !msg.length, [m, msg]);
	});
	await attempt("number", async () => {
		const v = 12.3456789012; await fresh({ [P]: [K(0, 0, B), K(1, v * 3, B)], [Y]: [K(0, 0), K(1, 0)], [R]: [K(0, 0), K(1, 0)] });
		await h.store(`s.setTime(20/60);s.setSelection({keys:[],layer:"RightShoulder",props:[]})`);
		await h.key("u"); await h.nap(80); const before = JSON.stringify((await h.doc()).tracks);
		const nums = await h.js(`document.querySelectorAll("#bottom .num").length`); if (!nums) throw new Error("no number fields");
		for (let i = 0; i < nums; i++) { await h.press("#bottom .num", null, i); await h.key("Enter"); }
		h.check("clicking a number and pressing Enter changes nothing", JSON.stringify((await h.doc()).tracks) === before && !(await h.st()).dirty, [nums, (await tr(P)).length]);
	});
	await attempt("K stuck", async () => {
		await fresh({ [P]: [K(0, 0), K(31 / 60, 10), K(1, 20)] }, { fps: 24 });
		await h.store(`s.setSelection({keys:[],layer:"RightShoulder",props:[]})`); await h.key("u"); await h.nap(60);
		const ts = []; for (let i = 0; i < 4; i++) { await h.key("k"); ts.push((await h.st()).time); }
		h.check("K gets past a key that is off the frame grid", ts.some((t) => Math.abs(t - 1) < 0.02), ts);
		await h.store("s.setTime(2)"); const bs = []; for (let i = 0; i < 5; i++) { await h.key("j"); bs.push((await h.st()).time); }
		h.check("J gets back to the start past it", bs.includes(0), bs);
	});
	await attempt("paste bump", async () => {
		await fresh({ [P]: [K(0, 0, B), K(1, 90, B)] });
		await h.store(`s.setSelection({keys:[{id:"${P}",t:0}],layer:"RightShoulder",props:[]})`); await h.key("Ctrl+c"); await h.store("s.setTime(0.5)"); await h.key("Ctrl+v");
		h.note(["paste into eased", await tr(P)]);
	});
	await attempt("keys behind dialog", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 90)] }); await h.store(`s.setSelection({keys:[{id:"${P}",t:0}],layer:"RightShoulder",props:[]})`);
		await h.key("Ctrl+k"); let m = await h.modal(); if (!m.length) { await h.js(`[...document.querySelectorAll(".menu-item")].find(e=>/Composition Settings/.test(e.textContent)).click()`); await h.nap(80); m = await h.modal(); }
		await h.press(".modal h2"); await h.key("Delete");
		const left = (await tr(P)).length; await h.key("Escape"); const still = (await h.modal()).length;
		h.check("Delete behind an open dialog does nothing", left === 2, left);
		h.check("Escape still closes the dialog after a click inside it", still === 0, still);
	});
	await attempt("enter on cancel", async () => {
		await fresh({}); await h.js(`[...document.querySelectorAll(".menu-item")].find(e=>/Composition Settings/.test(e.textContent)).click()`); await h.nap(80);
		await h.js(`(()=>{const i=document.querySelector("[data-comp=length]");i.focus();i.select()})()`); await h.type("3");
		await h.js(`document.querySelector("[data-comp=cancel]").focus()`); await h.key("Enter"); await h.nap(60);
		h.check("Enter on Cancel cancels", (await h.doc()).comp.length === 2, (await h.doc()).comp.length);
	});
	await attempt("work area", async () => {
		await fresh({}, { workArea: [0.5, 1] }); const p = await h.js("[__animator.timeline.timeX(0.5),__animator.timeline.workAreaY(),__animator.timeline.timeX(1.4)]");
		await h.drag([p[0] + 1, p[1]], [p[2], p[1]]); const w = (await h.doc()).comp.workArea; h.check("dragging the work-area start leaves the end alone", Math.abs(w[1] - 1) < 1e-6 && w[0] > 0.5, w);
	});
	await attempt("paste to selected greyed", async () => {
		await fresh({ [P]: [K(0, 5)] }); await h.store(`s.setSelection({keys:[{id:"${P}",t:0}],layer:"RightShoulder",props:[]})`); await h.key("Ctrl+c");
		await h.press(".menu-title", "Edit"); const it = await h.js(`(()=>{const e=[...document.querySelectorAll(".menu-item")].find(e=>/Paste to Selected/.test(e.textContent));return [e.className,e.disabled??null,e.getAttribute("aria-disabled")]})()`); await h.key("Escape");
		h.check("Paste to Selected is not greyed out when it works", !/dis|off|grey/.test(it[0]) && !it[1] && it[2] !== "true", it);
	});
	await attempt("new last key", async () => {
		await fresh({ [P]: [K(0, 0, B), K(0.5, 90, { inInterp: "bezier", outInterp: "bezier", inEase: { speed: 180, influence: 33.33 }, outEase: { speed: 180, influence: 33.33 } })], [Y]: [K(0, 0), K(0.5, 0)], [R]: [K(0, 0), K(0.5, 0)] });
		await h.store(`s.setTime(1.5);s.setSelection({keys:[],layer:"RightShoulder",props:[]})`); await h.key("Shift+k");
		const t = await tr(P); h.note(["key after old last key", t]);
	});
	await attempt("graph scrub", async () => {
		await fresh({ [P]: [0, .25, .5, .75, 1, 1.25, 1.5].map((t, i) => K(t, i % 2 ? 40 : 0)) }); await h.store(`s.setSelection({keys:[],layer:"RightShoulder",props:[]})`);
		await h.key("Shift+F3"); await h.nap(150); const r = await h.js(`(()=>{const c=[...document.querySelectorAll("#bottom canvas")].map(c=>c.getBoundingClientRect()).find(r=>r.width>200);const x0=__animator.graph.toScreen(0.05,0)[0],x1=__animator.graph.toScreen(0.25,0)[0];return {x0,x1,y:c.top+10}})()`);
		await h.drag([r.x0, r.y], [r.x1 + 12, r.y], { steps: 14 }); const t = (await h.st()).time; await h.key("Shift+F3");
		h.check("scrubbing a little past the move in the graph does not run away", t < 0.45, [t, r]);
	});
};
