module.exports = async (h) => {
	const { K, B, fresh, attempt, track, select, P } = require("./lib.cjs")(h);
	const redo1 = async () => { await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"x"}}),"note")`); await h.key("Ctrl+z"); return (await h.st()).redo; };
	const kept = async (what, fn) => { const r = await redo1(); await fn(); await h.nap(60); const s = await h.st(); h.check(what + " adds no undo step and keeps redo", r === 1 && s.redo === 1 && !s.undo, [r, s.redo, s.undo]); };
	await attempt("store", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)] });
		await kept("dragging the work area past its limit", async () => { const y = await h.js("__animator.timeline.workAreaY()"), x = await h.js("__animator.timeline.timeX(2)"); await h.drag([x - 2, y], [x + 40, y], { steps: 5 }); });
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await select("RightShoulder", [{ id: P, t: 1 }]);
		await kept("dragging a key out and back", async () => { const [x, y] = await h.js(`__animator.timeline.diamondXY("RightShoulder",1)`); await h.drag([x, y], [x, y], { steps: 2, during: async () => { await h.mouse("mouseMoved", x + 50, y, { button: "left", buttons: 1 }); await h.nap(40); await h.mouse("mouseMoved", x + 20, y, { button: "left", buttons: 1 }); await h.mouse("mouseMoved", x, y, { button: "left", buttons: 1 }); } }); });
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await select("RightShoulder", [{ id: P, t: 0 }, { id: P, t: 1 }]); await h.key("F9"); await h.nap(60);
		await h.store(`const d=s.doc; s.load(d)`); await select("RightShoulder", [{ id: P, t: 0 }, { id: P, t: 1 }]); await kept("F9 on eased keys", () => h.key("F9"));
		await h.store(`s.setSelection({keys:[],layer:null,props:[]});s.setTime(0)`); await h.key("Shift+k"); await h.store(`const d=s.doc; s.load(d)`); await kept("Shift+K on a fully keyed pose", () => h.key("Shift+k"));
	});
	await attempt("real edits", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await h.store(`s.setTime(1)`); await select("RightShoulder", [{ id: P, t: 1 }]); await h.key("Delete"); const a = (await track(P)).length; await h.key("Ctrl+z"); const b = (await track(P)).length; await h.key("Ctrl+Shift+z"); const c = (await track(P)).length;
		h.check("a real edit still undoes and redoes", a === 1 && b === 2 && c === 1, [a, b, c]);
	});
	await attempt("steep", async () => {
		const E = { speed: 60, influence: 33.33 }; const S = { ...B, inEase: E, outEase: E };
		await fresh({ [P]: [K(0, 10, S), K(0.5, 10.5, S), K(1, 90, S)] }); await select("RightShoulder", [{ id: P, t: 0.5 }]); await h.key("Delete"); const t = await track(P); const v = Math.max(...t.flatMap((k) => [Math.abs(k.inEase.speed), Math.abs(k.outEase.speed)]));
		h.check("deleting a key between near-equal ones makes no wild swing", t.length === 2 && v < 400, [t.length, v]);
		await fresh({ [P]: [K(0, 0, { ...B, outEase: { speed: 0, influence: 80 } }), K(1, 40, { ...B, inEase: { speed: 0, influence: 80 } })] }); await h.store("s.setTime(1)"); await select("RightShoulder", [{ id: P, t: 1 }]); await h.key("Alt+ArrowRight", 10); const u = await track(P); h.check("an ordinary eased move keeps its shape when a key moves", u[0].outEase.influence === 80 && u[1].inEase.influence === 80 && u[1].t > 1.1, u.map((k) => [k.t, k.outEase, k.inEase]));
	});
	await attempt("nav", async () => {
		await fresh({ [P]: [K(0, 0), K(0.35, 10), K(1, 40)] }, { fps: 24 }); await h.store(`s.setSelection({keys:[],layer:null,props:[]})`); const seen = []; for (let i = 0; i < 4; i++) { await h.key("k"); seen.push(+(await h.st()).time.toFixed(3)); } h.check("K passes a key between frames", seen.includes(1) && seen.includes(2), seen);
	});
	await attempt("nudge hold", async () => {
		await fresh({ [P]: [K(0, 0, { outInterp: "hold" }), K(31 / 60, 90, { outInterp: "hold" })] }); await select("RightShoulder", [{ id: P, t: 31 / 60 }]); await h.key("Alt+ArrowRight"); await h.store("s.setTime(32/60)"); await h.nap(80);
		const field = await h.js(`(()=>{const a=__animator;return a.partCF?JSON.stringify(a.partCF("Right Arm")):null})()`); await h.store("s.setTime(40/60)"); await h.nap(80); const later = await h.js(`(()=>{const a=__animator;return a.partCF?JSON.stringify(a.partCF("Right Arm")):null})()`);
		h.check("a held key moved one frame shows on its own frame", field !== null && field === later, [field?.slice(0, 80), later?.slice(0, 80)]);
	});
	await attempt("torso", async () => {
		await fresh({ [P]: [K(0, 0)] }); await select("Root"); await h.store("s.setTime(0)"); await h.key("Shift+k"); const [x, y] = await h.js(`__animator.timeline.diamondXY("Root",0)`); await h.click(x, y); await h.key("Ctrl+c"); await h.store("s.setTime(1)"); await h.key("Ctrl+Shift+v"); const n = Object.entries((await h.doc()).tracks).filter(([k, v]) => /^(Root|Body)\./.test(k) && v.some((q) => Math.abs(q.t - 1) < 1e-6)).length; h.check("Paste to Selected works for the Torso", n === 7, n);
	});
	await attempt("comp fps", async () => {
		await fresh({}); await h.key("Ctrl+k"); await h.nap(200); await h.js(`document.querySelector('[data-comp="fps"]').select()`); await h.type("0.0001"); await h.press('[data-comp="ok"]'); await h.nap(100); const l = (await h.doc()).comp.length; h.check("a tiny frame rate cannot make a huge comp", l === 2, l);
	});
	await attempt("camera panel", async () => {
		await h.unfold("camera.numbers"); await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type("CamScene"); await h.key("Enter"); await h.until("__animator.store.doc.layers", 4000); await h.key("Ctrl+Alt+Shift+c"); await h.nap(300); const ids = await h.js(`JSON.stringify([__animator.store.doc.layers.map(l=>l.id),__animator.camera.view?.()])`);
		if (!ids.includes("cam")) throw new Error("no camera layer: " + ids);
		await h.store(`s.setTime(0)`); await h.js(`(()=>{const e=document.querySelector('[data-panel="camera"] .view-select');e.value="active";e.dispatchEvent(new Event("change"))})()`); await h.nap(150);
		const field = '[data-panel="camera"] [data-field="position.x"]'; const key = (await h.js(`JSON.stringify(Object.keys({...__animator.store.doc.statics,...__animator.store.doc.tracks}).filter(k=>k.startsWith("cam.position.x")))`));
		await h.store(`s.apply(d=>({...d,tracks:{...d.tracks,"cam.position.x":${JSON.stringify([K(0, 0), K(2, 10)])}},statics:Object.fromEntries(Object.entries(d.statics).filter(([k])=>k!=="cam.position.x"))}),"k")`); await h.nap(100);
		await h.press(field); await h.nap(80); await h.js(`document.activeElement.select?.()`); await h.type("7"); const y = await h.js("__animator.timeline.rulerY()"), x = await h.js("__animator.timeline.timeX(1)"); await h.click(x, y); await h.nap(120); const t = (await track("cam.position.x")).map((k) => [k.t, +k.v.toFixed(3)]); h.check("a typed camera value is keyed where it was typed", t.length === 2 && t[0][1] === 7, [t, key]);
		await h.press('[data-panel="camera"] [data-field="zoom"]'); await h.nap(60); await h.js(`document.activeElement.select?.()`); await h.type("150"); await h.key("Enter"); await h.nap(60); await h.press('[data-panel="camera"] [data-field="zoom"]'); await h.nap(60); await h.js(`document.activeElement.select?.()`); await h.type("170"); await h.key("Enter"); await h.nap(60); const z = await h.js(`document.querySelector('[data-panel="camera"] [data-field="zoom"]').textContent`); h.check("the zoom field shows what the camera has", /^120/.test(z), z);
	});
};
