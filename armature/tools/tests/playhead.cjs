// The playhead can always be moved (0.9.1 could keep it stuck for a while after Apply or a change of the curve).
// Real presses and drags: on the ruler, with the graph open and closed, after Apply, a tile, and drags of the preset box' handles, also out of the box and over text.
module.exports = async (h) => {
	const steps = () => h.js(`(async()=>(await import("./assets/index-BarETlm1.js")).tabs.active().store.past.length)()`);
	const { K, B, fresh, attempt, select, P, Y } = require("./lib.cjs")(h);
	const keys = (a, b) => [P, Y].flatMap((id) => [a, b].map((t) => ({ id, t })));
	const doc = () => fresh({ [P]: [K(0, 0, B), K(0.15, 40, B), K(0.5, 10, B), K(1.5, 60, B)], [Y]: [K(0, 0, B), K(0.15, 20, B), K(0.5, 5, B), K(1.5, 30, B)] });
	let on = false; const graph = async (want) => { if (on !== want) { await h.key("Shift+F3"); on = want; await h.nap(150); } };
	const area = () => h.js(`(()=>{const r=[...document.querySelectorAll("#bottom canvas")].map(c=>c.getBoundingClientRect()).find(r=>r.width>200);return [r.left,r.top,r.right,r.bottom]})()`);
	const xOf = async (t) => on ? (await h.js(`__animator.graph.toScreen(${t},0)`))[0] : h.js(`__animator.timeline.timeX(${t})`);
	const box = (n) => h.js(`(()=>{const r=document.querySelector('[data-custom-handle="${n}"]').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
	await h.js(`(()=>{window.__ev=[];for(const n of ["dragstart","pointercancel","selectionchange","lostpointercapture"])addEventListener(n,(e)=>{if(n!=="selectionchange"||String(getSelection()))window.__ev.push(n)},true);document.addEventListener("selectionchange",()=>{if(String(getSelection()))window.__ev.push("selected "+String(getSelection()).slice(0,20))})})()`);
	if (!await h.js(`!document.querySelector('[data-panel="presets"]').hidden`)) await h.js(`document.querySelector('[data-panel="presets"]').hidden=false`);
	await h.js(`document.querySelector('[data-panel="presets"]').scrollIntoView({block:"end"})`); await h.nap(100);
	/** Takes the playhead along the ruler to frame `f`, as far as the canvas reaches; the frame it got to. */
	const takeTo = async (f, y = 10) => { const [l, t, r] = await area(), a = Math.min(r - 3, Math.max(l + 3, await xOf((await h.st()).time))), b = Math.min(r - 3, Math.max(l + 3, await xOf(f / 60))); await h.drag([a, t + y], [b, t + y], { steps: 12 }); await h.nap(60); return Math.round((await h.st()).time * 60); };
	const press = async (f, y = 10) => { const [l, t, r] = await area(), x = await xOf(f / 60); if (x < l || x > r) return "off the screen"; await h.click(x, t + y); return Math.round((await h.st()).time * 60); };
	const acts = {
		"nothing done": async () => {},
		"Apply": () => h.press('[data-custom="apply"]'),
		"a tile": () => h.press('[data-preset="Easy Ease"]').catch(() => h.press("[data-preset]")),
		"a handle": async () => { const p = await box(1); await h.drag(p, [p[0] + 30, p[1] - 20]); },
		"a handle far out of the box, over text": async () => { const p = await box(2), n = await h.at(".preset-name"); await h.drag(p, [n[0] + 40, n[1] + 60], { steps: 20 }); const q = await box(1), v = await h.at("[data-custom-values]"); await h.drag(q, [v[0] + 60, v[1] - 90], { steps: 20 }); await h.press('[data-custom="apply"]'); },
		"a handle let go over the timeline": async () => { const p = await box(1), [l, t, r, b] = await area(); await h.drag(p, [(l + r) / 2, (t + b) / 2], { steps: 20 }); await h.press('[data-custom="apply"]'); },
		"a handle let go outside the window": async () => { const p = await box(1); await h.drag(p, [p[0] + 40, -60], { steps: 20 }); await h.press('[data-custom="apply"]'); },
	};
	for (const open of [false, true]) for (const [name, act] of Object.entries(acts)) await attempt(`${open ? "graph" : "bars"}: ${name}`, async () => {
		await doc(); await select("RightShoulder", keys(0, 0.15)); await graph(open); await h.nap(100);
		const tag = `${open ? "graph open" : "graph closed"}, ${name}`;
		await act(); await h.js("window.__ev.length=0"); const t0 = Date.now(); const got = []; for (const f of [60, 30, 100, 4]) got.push(await takeTo(f)); const one = await press(80);
		h.check(`${tag}: the playhead goes where the ruler is dragged`, got.every((g, i) => Math.abs(g - [60, 30, 100, 4][i]) <= 1), got);
		h.check(`${tag}: a press on the ruler brings it there`, one === 80 || one === 79 || one === 81, one);
		const ev = await h.js("window.__ev"), left = await h.js(`[String(getSelection()),document.activeElement?.tagName+"."+document.activeElement?.className]`);
		h.check(`${tag}: no text selected, no drag of the browser's own, focus on nothing`, !ev.some((e) => /drag|cancel|selected/.test(e)) && !left[0] && /^BODY/.test(left[1]), [ev, left, Date.now() - t0]);
	});
	await attempt("lower half of the ruler", async () => {
		await doc(); await graph(false); const got = []; for (const y of [22, 26, 30, 33, 36, 39]) { await h.store("s.setTime(0.1)"); got.push([y, await press(60, y)]); }
		h.check("a press anywhere on the ruler moves the playhead when the work area can't move", got.every(([, f]) => f === 60), got);
		const u = (await steps()); await h.store("s.setTime(0.1)"); const f = await takeTo(90, 35); h.check("and so does a drag there, without an undo step", f === 90 && (await steps()) === u, [f, u]);
		await fresh({ [P]: [K(0, 0), K(1, 40)] }, { workArea: [0.5, 1] }); const y = (await area())[1] + 35, a = await xOf(0.75), b = await xOf(1.25); await h.drag([a, y], [b, y]); const w = (await h.doc()).comp.workArea; h.check("a work area that can move still moves", Math.abs(w[0] - 1) < 0.02 && Math.abs(w[1] - 1.5) < 0.02 && (await h.st()).time === 0, w);
		const e = await xOf(2 - 1.5 + 1); await h.drag([await xOf(w[1]) , y], [await xOf(1.8), y]); const w2 = (await h.doc()).comp.workArea; h.check("and its ends still move", Math.abs(w2[1] - 1.8) < 0.02, [w2, e]);
	});
	await attempt("zoomed in", async () => {
		await fresh({ [P]: [K(0, 0), K(9, 40)] }, { length: 10, workArea: [0, 10] }); await select("RightShoulder");
		for (const open of [false, true]) { await graph(open); await h.store("s.setTime(0)"); for (let i = 0; i < 6; i++) await h.key("="); await h.nap(100); const [l, t, r] = await area(), y = t + 10, end = r - 2;
			const reach = await h.js(open ? `__animator.graph.toData(${r},${y})[0]` : `(${r}-__animator.timeline.timeX(0))/(__animator.timeline.timeX(1)-__animator.timeline.timeX(0))`);
			await h.drag([l + 20, y], [end, y], { steps: 10, during: () => h.nap(1500) }); const at = (await h.st()).time; h.check(`${open ? "graph open" : "graph closed"}, zoomed in: held at the edge, the playhead goes on and the view with it`, at > reach + .1, [reach, at]);
			const x = await xOf(at); h.check("and it is in view afterwards", x >= l - 2 && x <= r + 20, [l, x, r]); await h.key("\\"); }
	});
	await attempt("gestures that end oddly", async () => {
		await doc(); await graph(false); const bad = [], [l, t, r] = await area(), y = t + 10, x = async (f) => xOf(f / 60);
		for (const [name, end] of [["the system takes the pointer", `dispatchEvent(new PointerEvent("pointercancel",{pointerId:1,bubbles:true}))`], ["the window loses the focus", `dispatchEvent(new Event("blur"))`]]) for (const from of ["the ruler", "a handle"]) {
			const p = from === "the ruler" ? [await x(10), y] : await box(1); await h.mouse("mouseMoved", ...p); await h.mouse("mousePressed", ...p); await h.mouse("mouseMoved", p[0] + 30, p[1] + 2, { down: true }); await h.js(end); await h.mouse("mouseReleased", p[0] + 30, p[1] + 2); await h.nap(50);
			const got = [await takeTo(60), await press(90)]; if (got.join() !== "60,90") bad.push([name, from, got]); }
		h.check("after a drag that was broken off the playhead moves as always", !bad.length, bad);
	});
	await attempt("quick after Apply", async () => {
		await doc(); await select("RightShoulder", keys(0, 0.15)); await graph(true); const ms = await h.js(`(async()=>{const o=[];for(let i=0;i<6;i++){const t=performance.now();document.querySelector('[data-custom="apply"]').click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));o.push(Math.round(performance.now()-t))}return o})()`);
		h.note(["ms from Apply to the second picture after it", ms]);
	});
};
