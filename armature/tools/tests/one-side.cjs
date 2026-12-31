// 1.2.0: every way the window has to ease one side of a movement moves as in After Effects (36.29 % of the way after half the time, 63.71 % coming in); keys that exist keep their curve; the graph, undo, saving. The sums alone: one-side-math.cjs.
const J = JSON.stringify, SIXTH = 100 / 6;
module.exports = async (h) => {
	const { K, B, fresh, attempt, track, select, P } = require("./lib.cjs")(h), near = (a, b, e = .01) => Math.abs(a - b) <= e, Q = "LeftShoulder.rotation.pitch";
	const at = (t, id = P) => h.js(`(async()=>{const {app}=await import("./studio/app.js");return app.valueAt(__animator.store.doc,${J(id)},${t})})()`), pick = (...ts) => select("RightShoulder", ts.map((t) => ({ id: P, t }))), undo = async () => { await h.key("Ctrl+z"); await h.nap(60); };
	const cmd = async (id) => { const q = `document.querySelector('[data-command="${id}"]')`; await h.press(`[data-menu="${await h.js(`${q}.closest(".menu-list").dataset.menuList`)}"]`); await h.nap(60); await h.press(`[data-command="${id}"]`); await h.nap(120); };
	let on = false; const graph = async (mode) => { if (!on) { await h.key("Shift+F3"); on = true; } if (await h.js("__animator.graph.mode()") !== mode) await h.press(`[data-graph=${mode}]`); await h.nap(120); };
	const OUT = { outInterp: "bezier" }, IN = { inInterp: "bezier" }, line = [K(0, 0), K(1, 90)], both = [K(0, 0, B), K(1, 90, B)], old = [K(0, 0, OUT), K(1, 90)], half = .3629 * 90, rest = .6371 * 90;
	const across = async () => (await track(P)).flatMap((k, i) => [["in", k.inEase], ["out", k.outEase]].filter(([, e]) => e.across !== undefined).map(([s, e]) => `${i}${s}${e.across.toFixed(3)}`)).join(" ");

	await attempt("every way", async () => {
		const press = (b) => async () => { await h.press(`[data-graph=${b}]`); await h.nap(80); }, key = (k) => async () => { await h.key(k); await h.nap(80); };
		const kinds = async (name) => { await h.key("Ctrl+Alt+k"); await h.nap(100); await h.press('[data-dialog="interpolation"] label', name); await h.nap(40); await h.key("Enter"); await h.nap(100); };
		for (const [n, from, t, mode, go, want] of [
			["Easy Ease", line, 0, null, key("F9"), half], ["Easy Ease on the last key", line, 1, null, key("F9"), rest], ["Easy Ease In", line, 1, null, key("Shift+F9"), rest], ["Easy Ease Out", line, 0, null, key("Ctrl+Shift+F9"), half],
			["Easy Ease on an old key", old, 0, null, key("F9"), half], ["Linear beside an eased key", both, 1, null, () => cmd("linearKeys"), half], ["Linear in the window of kinds", both, 0, null, () => kinds("Linear"), rest],
			["the graph's button for a slow start", line, 0, "transition", press("ease-out"), half], ["for a slow end", line, 0, "transition", press("ease-in"), rest], ["Easy Ease Out in the value graph", line, 0, "value", press("ease-out"), half], ["Easy Ease In in the speed graph", line, 1, "speed", press("ease-in"), rest], ["Linear in the value graph", both, 1, "value", press("linear"), half]]) {
			await fresh({ [P]: from }); await pick(t); if (mode) await graph(mode); const was = J(await track(P)); await go(); const v = await at(.5); h.check(`${n}: as in After Effects`, near(v, want) && /^\d(in|out)16\.667$/.test(await across()), [v, want, await across()]);
			await undo(); h.check(`${n}: one undo takes it back`, J(await track(P)) === was, await track(P));
		}
	});
	await attempt("the other side afterwards", async () => {
		await fresh({ [P]: line }); await pick(0); await h.key("Ctrl+Shift+F9"); await h.nap(60); await pick(1); await h.key("Shift+F9"); await h.nap(80); h.check("eased on both sides then: 15.625 % after a quarter", near(await at(.25), .15625 * 90), await at(.25)); await cmd("linearKeys"); h.check("and Linear again: one side", near(await at(.5), half), await at(.5));
	});
	await attempt("the graph", async () => {
		await fresh({ [P]: line }); await pick(0); await h.key("Ctrl+Shift+F9"); await graph("transition"); const c = (await h.js("__animator.graph.transition()")).curve; h.check("the straight side's handle reaches 16.67 %", near(c[2], 1 - 1 / 6, 1e-6) && near(c[3], 1 - 1 / 6, 1e-6), c);
		await fresh({ [P]: old }); await pick(0); await graph("transition"); const o = (await h.js("__animator.graph.transition()")).curve; h.check("an old one's 33.33 %", near(o[2], 2 / 3, 1e-6), o);
		await fresh({ [P]: line }); await pick(0); await graph("transition"); const a = await h.js(`__animator.graph.transitionXY("out")`); await h.drag(a, [a[0] + 30, a[1] + 12], { steps: 6 }); await h.nap(80); let t = await track(P); const d = (await h.js("__animator.graph.transition()")).curve; h.check("a dot pulled out of a straight line: the other side stays straight, a sixth long", t[1].inInterp === "linear" && t[0].outInterp === "bezier" && near(d[2], 5 / 6, 1e-6) && /^0out16\.667$/.test(await across()), [d, t]); await undo();
		for (const mode of ["value", "speed"]) { await fresh({ [P]: old }); await pick(0); await graph(mode); const p = await h.js(`__animator.graph.handleXY(${J(P)},0,"out")`); await h.drag(p, [p[0] + 30, p[1] - 14], { steps: 6 }); await h.nap(80); t = await track(P); h.check(`a handle pulled in the ${mode} graph is a new ease`, /^0out16\.667$/.test(await across()) && t[1].inInterp === "linear", [await across(), t]); }
	});
	await attempt("Keyframe Velocity", async () => {
		await fresh({ [P]: line }); await pick(0); await h.key("Ctrl+Shift+k"); await h.nap(400); const fields = await h.js(`[...document.querySelectorAll('[data-dialog="velocity"] [data-velocity]')].map(e=>e.dataset.velocity)`); await h.js(`(()=>{const n=document.querySelector('[data-velocity="outSpeed"]');n.value="0";n.dispatchEvent(new Event("input"))})()`); await h.press('[data-velocity="ok"]'); await h.nap(120); const v = await at(.5); h.check("a speed typed in: as in After Effects", near(v, half), [v, fields, await track(P)]);
	});
	await attempt("old keys", async () => {
		await fresh({ [P]: old }, { length: 3, workArea: [0, 3] }); const was = await at(.5); h.check("open as they were", near(was, .37501562 * 90, 1e-4) && await across() === "", was); await pick(1); await cmd("linearKeys"); h.check("Linear on the key that is straight already changes nothing", near(await at(.5), was, 1e-9) && await across() === "", [await at(.5), await across()]);
		await pick(0, 1); await h.key("Ctrl+c"); await h.store("s.setTime(1.2)"); await h.key("Ctrl+v"); await h.nap(120); let t = await track(P); h.check("pasted whole keys keep the curve", t.length === 4 && near(await at(1.7), was, 1e-6), [await at(1.7), was, t]);
	});
	await attempt("Paste Ease Only", async () => {
		for (const [n, make, want] of [["a new ease", async () => { await fresh({ [P]: line, [Q]: [K(0, 0), K(1, 90)] }); await pick(0); await h.key("Ctrl+Shift+F9"); }, half], ["an old one", () => fresh({ [P]: old, [Q]: [K(0, 0), K(1, 90)] }), .37501562 * 90]]) {
			await make(); await h.nap(60); await pick(0, 1); await h.key("Ctrl+c"); await select("LeftShoulder", [{ id: Q, t: 0 }, { id: Q, t: 1 }]); await h.key("Ctrl+Alt+e"); await h.nap(120); const v = await at(.5, Q); h.check(`${n} keeps its curve where it is pasted`, near(v, want), [v, want]);
		}
	});
	await attempt("save and open", async () => {
		const f = await fresh({ [P]: line }); await pick(0); await h.key("Ctrl+Shift+F9"); await h.nap(60); const was = J(await track(P)), v = await at(.5); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(200); const j = JSON.parse(h.fs.readFileSync(f, "utf8")); h.check("the file has the number and is schema 4", j.schema === 4 && near(j.tracks[P][0].outEase.across, SIXTH, 1e-9), [j.schema, j.tracks[P][0]]);
		await fresh({ [Q]: line }); h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${J(f)}`, 8000); await h.nap(150); h.check("opened again: the same keys and movement", J(await track(P)) === was && near(await at(.5), v, 1e-12), await track(P));
		await pick(1); await h.key("Shift+F9"); await h.nap(60); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(200); const k = JSON.parse(h.fs.readFileSync(f, "utf8")); h.check("eased on both sides: the number is gone, and so is the new schema", k.schema < 4 && !J(k).includes("across"), k.schema);
	});
};
