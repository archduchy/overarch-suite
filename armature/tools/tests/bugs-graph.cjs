module.exports = async (h) => {
	const { K, B, fresh, attempt, track, select, P, Y, R } = require("./lib.cjs")(h);
	const tr = () => h.js("__animator.graph.transition()");
	const btn = (re) => h.js(`(()=>{const b=[...document.querySelectorAll("#bottom button")].find(b=>b.offsetParent&&${re}.test(b.title+"|"+b.textContent));if(!b)return [...document.querySelectorAll("#bottom button")].filter(b=>b.offsetParent).map(b=>b.title+"|"+b.textContent);b.click();return true})()`);
	const top = () => h.js(`[...document.querySelectorAll("#bottom canvas")].map(c=>c.getBoundingClientRect()).find(r=>r.width>200).top+10`);
	let on = false; const graph = async (mode) => { if (!on) { await h.key("Shift+F3"); on = true; } await h.nap(120); const m = await h.js("__animator.graph.mode()"); if (m !== mode) await btn(mode === "transition" ? "/Transition/" : "/Value/"); await h.nap(80); };

	await attempt("scrub", async () => {
		await fresh({ [P]: [K(0, 0), K(0.5, 40), K(3, 0), K(4, 40)] }, { length: 5, workArea: [0, 5] }); await select("RightShoulder"); await graph("transition");
		const y = await top(), a = (await h.js("__animator.graph.toScreen(0.1,0)"))[0], b = (await h.js("__animator.graph.toScreen(0.5,0)"))[0];
		await h.drag([a, y], [b + 14, y], { steps: 30 }); const t = (await h.st()).time;
		h.check("scrubbing across a key in the Transition graph follows the pointer", t > 0.45 && t < 0.6, t);
	});
	await attempt("staggered", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)], [Y]: [K(0.5, 0), K(1.5, 30)] }); await select("RightShoulder"); await graph("transition");
		await h.store("s.setTime(1.2)"); await h.nap(60); const mid = await tr(); h.check("a move under the playhead is shown when another axis ends earlier", mid?.ta === 0.5 && mid?.tb === 1.5, mid);
		await h.store("s.setTime(0)"); await h.nap(60); const seen = [];
		const next = "/The move after/", prev = "/The move before/";
		for (const b of [next, next, next, prev]) { const r = await btn(b); if (r !== true) throw new Error(JSON.stringify(r)); await h.nap(60); seen.push((await tr())?.ta ?? null); }
		h.check("next and previous move never get stuck", JSON.stringify(seen) === "[0.5,0.5,0.5,0]", seen);
	});
	await attempt("bump", async () => {
		const E = (s) => ({ speed: s, influence: 33.33 });
		await fresh({ [P]: [K(0, 0), K(1, 40)], [R]: [K(0, 0, { ...B, outEase: E(100), inEase: E(100) }), K(1, 0, { ...B, inEase: E(-100), outEase: E(-100) })], [Y]: [K(0, 0), K(1, 0)] });
		await select("RightShoulder"); await graph("transition"); const m = await tr(); h.check("axes eased apart by a swing are announced as different", m?.mixed === true, m);
		await fresh({ [R]: [K(0, 0, { ...B, outEase: E(100) }), K(1, 0, { ...B, inEase: E(-100) })] }); await select("RightShoulder"); await graph("transition");
		const text = await h.js(`(()=>{const m=__animator.graph.transition();return [m&&m.kind,__animator.graph.transitionXY("out")]})()`); h.check("a swing out and back is not called still", Array.isArray(text[1]), text);
	});
	await attempt("overshoot", async () => {
		await fresh({ [P]: [K(0, 0, { ...B, outEase: { speed: 600, influence: 33.33 } }), K(1, 40, B)] }); await select("RightShoulder"); await graph("transition");
		const p = await h.js(`__animator.graph.transitionXY("in")`); const c0 = (await tr()).curve; await h.drag(p, [p[0] - 14, p[1]], { steps: 6 }); const c1 = (await tr()).curve;
		h.check("dragging one yellow dot leaves the other alone", Math.abs(c1[1] - c0[1]) < 1e-6 && Math.abs(c1[2] - c0[2]) > 0.001, [c0, c1]);
	});
	await attempt("same shape", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await select("RightShoulder"); await graph("transition");
		const u0 = (await h.st()).undo; await btn("/Easy Ease/"); const u1 = (await h.st()).undo; await btn("/Easy Ease/"); const u2 = (await h.st()).undo;
		await h.key("Ctrl+z"); const k = await track(P); h.check("the same shape again adds no undo step", k[0].outInterp === "linear", [u0, u1, u2, k[0].outInterp]);
	});
	await attempt("close handle", async () => {
		await fresh({ [P]: [K(0, 0), K(5, 20, B), K(5.15, 25, B), K(5.3, 20, B), K(10, 0)] }, { length: 10, workArea: [0, 10] }); await select("RightShoulder", [{ id: P, t: 5.15 }]); await graph("value");
		await h.nap(80); const p = await h.js(`__animator.graph.keyXY("${P}",5.15)`); await h.drag(p, [p[0] + 60, p[1]], { steps: 8, mods: ["shift"] }); const ts = (await track(P)).map((k) => k.t);
		h.check("dragging a key by its centre moves the key", !ts.includes(5.15), ts);
	});
	await attempt("new last key", async () => {
		const E = { speed: 180, influence: 33.33 }; if (on) { await h.key("Shift+F3"); on = false; }
		await fresh({ [P]: [K(0, 0, B), K(0.5, 90, { ...B, inEase: E, outEase: E })], [Y]: [K(0, 0), K(0.5, 0)], [R]: [K(0, 0), K(0.5, 0)] });
		await h.store("s.setTime(1.5)"); await select("RightShoulder"); await h.key("Shift+k"); const t = await track(P);
		h.check("a key added after the last one with the same value stays still", t.length === 3 && (t[1].outInterp === "linear" || t[1].outEase.speed === 0), t.slice(1));
	});
	await attempt("held key", async () => {
		await fresh({ [P]: [K(0, 0, { outInterp: "hold" }), K(2 / 60, 50, { outInterp: "hold" })] }); await select("RightShoulder", [{ id: P, t: 2 / 60 }]);
		let bad = []; for (let f = 3; f <= 40; f++) { await h.key("Alt+ArrowRight"); const g = await h.js(`(()=>{const s=__animator.store;s.setTime(${f}/60);const d=s.doc.tracks["${P}"][1].t;return [s.time,d]})()`); if (g[1] > g[0]) bad.push(f); }
		h.note(["frames where the moved key is a hair late", bad]);
	});
};
