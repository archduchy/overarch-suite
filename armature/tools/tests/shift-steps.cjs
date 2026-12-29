// Item 14: a ring turned with Shift goes in steps of 15° from where it was grabbed; Shift counts at the moment it goes down or up, and is over with the drag.
module.exports = async (h) => {
	const L = require("./lib-view.cjs")(h), { attempt, fresh, K, V, cf, steps, select, shift, dot, eye, J } = L, A = "Right Arm";
	const off15 = (d) => Math.abs(d - Math.round(d / 15) * 15), turn = async (was) => V.turned(was.r, (await cf(A)).r);
	const grab = async (a) => { const g = await h.js(`__animator.gizmoHandle(${J(a)})`); await h.mouse("mouseMoved", g.x, g.y); await h.nap(40); await h.mouse("mousePressed", g.x, g.y); await h.nap(20); let at = [g.x, g.y]; return { to: async (px, mods) => { at = [g.x + g.dx * px, g.y + g.dy * px]; await h.mouse("mouseMoved", ...at, { down: true, mods }); await h.nap(30); }, up: async (mods) => { await h.mouse("mouseReleased", ...at, { mods }); await h.nap(80); } }; };
	const mode = async (m) => { await h.press(`[data-handles="${m}"]`); await h.nap(80); }, local = async (want) => { const now = () => h.js(`document.querySelector('[data-handles="space"]').textContent`).then((x) => /world/i.test(x) ? "world" : "local"); if (await now() !== want) await mode("space"); return now(); };
	const start = async (tracks = {}) => { await fresh(tracks); await eye([7, 5, -9]); await select("RightShoulder"); await mode("rotate"); };
	const from = { "RightShoulder.rotation.pitch": [K(0, 23)], "RightShoulder.rotation.yaw": [K(0, 31)], "Root.rotation.yaw": [K(0, 40)] };

	for (const space of ["local", "world"]) await attempt(`steps, ${space} handles`, async () => {
		await start(from); const is = await local(space); h.check(`${space} handles`, is === space, is);
		for (const a of ["X", "Y", "Z"]) {
			const was = await cf(A), u = await steps(), g = await grab(a), seen = []; for (const p of [15, 40, 70, 100]) { await g.to(p, "Shift"); seen.push(await turn(was)); }
			h.check(`${space} ${a}: every place is a whole number of steps`, seen.every((d) => off15(d) < .02) && seen.at(-1) > 14, seen); await g.up("Shift"); h.check(`${space} ${a}: one undo step`, await steps() - u === 1); await h.store("s.undo()"); await h.nap(60);
		}
	});
	await attempt("Shift in the middle", async () => {
		await start(from); const was = await cf(A), g = await grab("X"); await g.to(33); await g.to(52); const free = await turn(was); h.check("without Shift it turns freely", free > 2, free);
		await shift(true); await h.nap(60); const held = await turn(was); h.check("pressed with the pointer still: at the nearest step at once", off15(held) < .02 && Math.abs(held - free) < 7.6, [free, held]);
		await shift(false); await h.nap(60); const again = await turn(was); h.check("let go with the pointer still: where the pointer is", Math.abs(again - free) < .02, [free, again]);
		await shift(true); await g.to(90, "Shift"); const last = await turn(was); h.check("and in steps again", off15(last) < .02, last); await g.up("Shift"); h.check("the end is the step", off15(await turn(was)) < .02); await shift(false);
		const w2 = await cf(A), g2 = await grab("X"); await g2.to(37); const d = await turn(w2); await g2.up(); h.check("the next drag is free", off15(d) > .05, d);
	});
	await attempt("it stops there", async () => {
		await start(from); const was = await cf(A), g = await grab("Y"); await shift(true); await h.nap(60); h.check("Shift before the pointer moved changes nothing", await turn(was) < .001, await turn(was)); await g.to(60, "Shift"); await h.key("Escape"); await g.up(); await shift(false); await select("RightShoulder"); await h.nap(80);
		const g2 = await grab("Y"), w = await cf(A); await g2.to(41); const d = await turn(w); await g2.up(); h.check("after a drag given up with Escape the next one is free", d > 1 && off15(d) > .02, d);
	});
	await attempt("others stay as they are", async () => {
		await start({}); await mode("move"); h.check("move handles", (await h.js("__animator.gizmo()")).mode === "translate"); const way = async (mods) => { const p = (await cf(A)).p; await h.js("1"); const g = await grab("Y"); await g.to(33, mods); const q = (await cf(A)).p; await g.up(mods); await h.store("s.undo()"); await h.nap(60); return V.len(V.sub(q, p)); }, a = await way(), b = await way("Shift"); h.check("an arrow moves the same with Shift", a > .01 && Math.abs(a - b) < 1e-6, [a, b]); await h.nap(60);
		await start({}); const d = await dot("LeftHip"), pull = async (mods) => { await h.drag([d.x, d.y], [d.x + 40, d.y - 25], { mods }); const r = (await cf("Left Leg")).r; await h.store("s.undo()"); await h.nap(60); return r; }, x = await pull(), y = await pull("Shift"); h.check("a dot follows the pointer the same with Shift", V.turned(x, y) < .05 && off15(V.turned(x, [1, 0, 0, 0, 1, 0, 0, 0, 1])) > .01, V.turned(x, y));
		await fresh({ "RightShoulder.rotation.pitch": [K(0, 0), K(1, 20)] }); await select("RightShoulder"); h.check("the list of mouse moves has it", await h.js(`(async()=>{const t=await (await fetch(document.querySelector("script[src*=index]").src)).text();return t.includes("Drag a ring with Shift")})()`));
	});
};
