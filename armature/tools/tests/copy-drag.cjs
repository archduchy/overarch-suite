// Ctrl+drag in the timeline moves copies of the selected keys (item 2 of docs/qol/armature.md), and the middle button moves the timeline (item 7).
module.exports = async (h) => {
	const { K, B, fresh, attempt, track, P } = require("./lib.cjs")(h), J = JSON.stringify, F = (n) => n / 60, L = "LeftShoulder.rotation.pitch";
	const frames = async (id) => (await track(id)).map((k) => +(k.t * 60).toFixed(3)), steps = () => h.js(`(async()=>(await import("./assets/index-BarETlm1.js")).tabs.active().store.past.length)()`), pick = (o) => h.store(`s.setSelection({keys:${J(Object.entries(o).flatMap(([id, fs]) => fs.map((f) => ({ id, t: F(f) }))))},layer:"RightShoulder",props:${J(Object.keys(o))}})`);
	const at = (f, row = "RightShoulder") => h.js(`__animator.timeline.diamondXY(${J(row)},${F(f)})`), px = async () => (await h.js("__animator.timeline.timeX(1)-__animator.timeline.timeX(0)")) / 60, sel = async () => (await h.st()).sel.keys.map((k) => Math.round(k.t * 60)).sort((a, b) => a - b);
	/** A drag in steps: each [frames from the start, modifiers held]. */
	const go = async (p, path, { first = path[0][1], end = path.at(-1)[1], during } = {}) => { const w = await px(); await h.mouse("mouseMoved", ...p); await h.mouse("mousePressed", ...p, { mods: first }); await h.nap(20); for (const [f, mods] of path) { await h.mouse("mouseMoved", p[0] + f * w, p[1], { mods, down: true }); await h.nap(30); } if (during) await during(); await h.mouse("mouseReleased", p[0] + path.at(-1)[0] * w, p[1], { mods: end }); await h.nap(80); };
	const ease = { ...B, inEase: { speed: 30, influence: 60 }, outEase: { speed: 30, influence: 20 } }, two = () => fresh({ [P]: [K(0, 0), K(F(20), 40, ease), K(F(50), 5)], [L]: [K(F(20), 9)] });

	await attempt("copy", async () => {
		await two(); const was = J(await track(P)), u = await steps(); let cursor = ""; await go(await at(20), [[2, "Ctrl"], [6, "Ctrl"], [10, "Ctrl"]], { during: async () => { cursor = await h.js(`[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).style.cursor`); } });
		const t = await track(P); h.check("the key stays, its copy is where it was let go", J(await frames(P)) === "[0,20,30,50]" && t[2].v === 40, await frames(P)); h.check("the ease it leaves with comes along", t[2].outEase.influence === 20 && t[2].outEase.speed === 30 && t[2].outInterp === "bezier", t[2]);
		h.check("the copy is selected", J(await sel()) === "[30]", await sel()); h.check("the pointer shows a copy meanwhile", cursor === "copy", cursor); h.check("one undo step", await steps() === u + 1); await h.key("Ctrl+z"); h.check("undo gives exactly what was there", J(await track(P)) === was);
		const d = await h.doc(); await h.store(`s.setTime(${F(30)})`); await pick({ [P]: [20] }); await h.key("Ctrl+c"); await h.key("Ctrl+v"); h.check("it makes the same keys as Copy and Paste there", J(await track(P)) === J(t), [await track(P), t]); await h.key("Ctrl+z"); h.check("(back at the start)", J((await h.doc()).tracks) === J(d.tracks));
		await fresh({ [P]: [K(0, 0, { ...B, outEase: { speed: 10, influence: 70 } }), K(F(20), 40, ease)] }); await pick({ [P]: [0, 20] }); await go(await at(0), [[20, "Ctrl"], [50, "Ctrl"]]); const c = await track(P); h.check("between copied keys the eases are the same, in and out", J(await frames(P)) === "[0,20,50,70]" && J([c[2].outEase, c[3].inEase]) === J([c[0].outEase, c[1].inEase]) && c[3].inEase.influence === 60, c);
	});
	await attempt("replace", async () => {
		await two(); await go(await at(20), [[10, "Ctrl"], [30, "Ctrl"]]); const t = await track(P); h.check("on another key it takes its place, as Paste does", J(await frames(P)) === "[0,20,50]" && t[2].v === 40, t.map((k) => [k.t * 60, k.v])); await h.key("Ctrl+z");
		await go(await at(20), [[10, "Ctrl"], [30, "Ctrl"], [15, "Ctrl"]]); h.check("a key that was only passed over is still there", J((await track(P)).map((k) => k.v)) === "[0,40,40,5]" && J(await frames(P)) === "[0,20,35,50]", await frames(P));
	});
	await attempt("let go", async () => {
		await two(); const u = await steps(); await go(await at(20), [[5, "Ctrl"], [10, "Ctrl"], [11, ""], [12, ""]]); h.check("letting go of Ctrl makes it a move again", J(await frames(P)) === "[0,32,50]", await frames(P)); h.check("still one undo step", await steps() === u + 1); await h.key("Ctrl+z");
		await go(await at(20), [[5, ""], [10, ""], [12, "Ctrl"]]); h.check("Ctrl pressed on the way makes it a copy", J(await frames(P)) === "[0,20,32,50]", await frames(P)); await h.key("Ctrl+z");
		await go(await at(20), [[5, ""], [10, ""]], { during: async () => { await h.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, modifiers: 2 }); await h.nap(60); h.check("also while the pointer stands still", J(await frames(P)) === "[0,20,30,50]", await frames(P)); await h.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, modifiers: 0 }); await h.nap(60); h.check("and back", J(await frames(P)) === "[0,30,50]", await frames(P)); } }); await h.key("Ctrl+z");
		const w = await steps(); await go(await at(20), [[8, "Ctrl"], [0, "Ctrl"]]); h.check("back at the start nothing was done", J(await frames(P)) === "[0,20,50]" && await steps() === w, [await frames(P), await steps(), w]);
	});
	await attempt("several", async () => {
		await two(); await pick({ [P]: [0, 20], [L]: [20] }); await go(await at(0), [[4, "Ctrl"], [7, "Ctrl"]]); h.check("all selected keys are copied, their spacing kept", J([await frames(P), await frames(L)]) === "[[0,7,20,27,50],[20,27]]", [await frames(P), await frames(L)]); await h.key("Ctrl+z");
		await go(await at(20, "All"), [[4, "Ctrl"], [10, "Ctrl"]]); h.check("a whole pose from the row All", J([await frames(P), await frames(L)]) === "[[0,20,30,50],[20,30]]", [await frames(P), await frames(L)]);
	});
	await attempt("the end", async () => {
		await fresh({ [P]: [K(F(90), 1), K(F(110), 2)] }); await pick({ [P]: [90, 110] }); await go(await at(90), [[10, "Ctrl"], [20, "Ctrl"]]); h.check("what goes past the end is said, as Paste says it", J(await frames(P)) === "[90,110]" && /^1 key past the comp end was not copied/.test(await h.notice()), [await frames(P), await h.notice()]);
		h.check("the part that fits is there", (await track(P))[1].v === 1, await track(P)); await h.key("Ctrl+z"); await pick({ [P]: [90, 110] }); await go(await at(90), [[-40, "Ctrl"], [-200, "Ctrl"]]); h.check("the beginning is a wall", J(await frames(P)) === "[0,20,90,110]", await frames(P));
	});
	await attempt("snapping", async () => {
		await two(); await h.store("s.setTime(1.9)"); await go(await at(20), [[10, "Ctrl+Shift"], [29.4, "Ctrl+Shift"]]); h.check("Ctrl+Shift snaps the copy to another key", J(await frames(P)) === "[0,20,50]" && (await track(P))[2].v === 40, await frames(P)); await h.key("Ctrl+z");
		await pick({ [P]: [0, 20] }); await go(await at(0), [[10, "Ctrl+Shift"], [20.6, "Ctrl+Shift"]]); h.check("also to one of the keys that stay", J(await frames(P)) === "[0,20,40,50]" && (await track(P))[1].v === 0, await frames(P)); await h.key("Ctrl+z");
	});
	await attempt("kept apart", async () => {
		await fresh({ [P]: [K(0, 0), K(F(20), 1), K(F(40), 2)] }); await pick({ [P]: [0, 20, 40] }); await go(await at(40), [[10, "Alt"], [40, "Alt"]]); h.check("Alt still stretches", J(await frames(P)) === "[0,40,80]", await frames(P)); await h.key("Ctrl+z");
		await pick({ [P]: [0, 20, 40] }); await go(await at(40), [[10, "Ctrl+Alt"], [40, "Ctrl+Alt"]]); h.check("with both, stretching wins", J(await frames(P)) === "[0,40,80]", await frames(P)); await h.key("Ctrl+z");
		await pick({ [P]: [0] }); await h.click(...await at(20), { mods: "Shift" }); h.check("Shift+click adds as before", J(await sel()) === "[0,20]", await sel()); await h.click(...await at(20), { mods: "Ctrl" }); h.check("Ctrl+click without moving changes no key", J(await frames(P)) === "[0,20,40]", await frames(P));
		await h.store(`s.apply(d=>({...d,markers:[{t:.5,name:"m",note:"",length:0}]}),"m")`); await h.click(...await h.js("__animator.timeline.markerXY(0)"), { mods: "Ctrl" }); h.check("Ctrl+click on a marker still deletes it", !(await h.doc()).markers.length);
	});
	await attempt("middle", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 1)] }); await h.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 560, deviceScaleFactor: 1, mobile: false }); await h.nap(150); await h.press('[data-twirl="RightShoulder"]'); await h.press('[data-twirl="LeftShoulder"]'); for (let i = 0; i < 4; i++) await h.key("=");
		await h.store("s.setTime(1)"); await h.nap(80); const c = await h.js(`(()=>{const c=document.querySelector(".tl-right").getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`), v = () => h.js(`[__animator.timeline.timeX(1),document.querySelector(".tl-outline").scrollTop]`), p = [c[0] + c[2] / 2, c[1] + 80], a = await v(), d0 = J((await h.doc()).tracks), k0 = J((await h.st()).sel);
		await h.drag(p, [p[0] + 50, p[1] - 30], { button: "middle" }); const b = await v(); h.check("middle-drag moves the time with the pointer, and the rows", Math.abs(b[0] - a[0] - 50) < 1 && Math.abs(b[1] - a[1] - 30) < 1, [a, b]); await h.drag(p, [p[0] - 50, p[1] + 30], { button: "middle" }); const e = await v(); h.check("and back", Math.abs(e[0] - a[0]) < 1 && Math.abs(e[1] - a[1]) < 1, [a, e]);
		await h.drag(p, [p[0] + 9000, p[1] + 900], { button: "middle" }); const z = await v(); await h.drag(p, [p[0] + 50, p[1]], { button: "middle" }); h.check("it stops at the start of the time and of the rows", z[1] === 0 && J(await v()) === J(z), [z, await v()]);
		h.check("nothing else changed", J((await h.doc()).tracks) === d0 && J((await h.st()).sel) === k0 && (await h.st()).time === 1, [k0, await h.st()]); const o = await h.js(`(()=>{const r=document.querySelector(".tl-outline").getBoundingClientRect();return [r.left+60,r.top+50]})()`); await h.drag(o, [o[0], o[1] - 30], { button: "middle" }); h.check("over the names it moves the rows", (await v())[1] === 30, await v());
		await h.press('[data-twirl="RightShoulder"]'); await h.press('[data-twirl="LeftShoulder"]'); await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.nap(150);
	});
};
