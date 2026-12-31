// The graphs show every key of every chosen part, each part apart from the others; one click makes a move the one being shaped; several parts are chosen with Ctrl and Shift.
module.exports = async (h) => {
	const steps = () => h.js(`(async()=>(await import("./assets/index-BarETlm1.js")).tabs.active().store.past.length)()`);
	const { K, B, fresh, attempt, track, select, P, Y } = require("./lib.cjs")(h), J = JSON.stringify;
	const LAYERS = ["Neck", "Root", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"], pitch = (l) => `${l}.rotation.pitch`;
	let on = false; const graph = async (mode) => { if (!on) { await h.key("Shift+F3"); on = true; } if (mode && await h.js("__animator.graph.mode()") !== mode) await h.press(`[data-graph=${mode}]`); await h.nap(120); };
	const parts = () => h.js("__animator.graph.parts()"), tr = () => h.js("__animator.graph.transition()"), sel = async () => (await h.st()).sel;
	const name = (l) => h.at(`[data-name="${l}"]`), pressName = async (l, mods = "") => { await h.click(...await name(l), { mods }); await h.nap(60); };
	const left = () => h.js(`(()=>{const c=[...document.querySelectorAll(".graph-plot canvas")][0].getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`);
	/** The middle of a lane at a time. */
	const inLane = async (layer, t, low = 0.45) => { const [, y] = await left(), p = (await parts()).find((x) => x.layer === layer); return [(await h.js(`__animator.graph.toScreen(${t},0)`))[0], y + p.lane[0] + (p.lane[1] - p.lane[0]) * low]; };
	// the owner's own example: 20 keyframes, 15 on the arm and 5 on the torso
	const arm = Array.from({ length: 15 }, (_, i) => K(i / 10, i % 2 ? 40 : 5, B)), torso = Array.from({ length: 5 }, (_, i) => K(i * 0.35, i * 10, B));
	const twenty = () => fresh({ [P]: arm, [pitch("Root")]: torso });

	await attempt("twenty keys", async () => {
		await twenty(); await pressName("RightShoulder"); await pressName("Root", "Ctrl"); const seen = {};
		for (const m of ["transition", "value", "speed"]) { await graph(m); const p = await parts(); seen[m] = p.map((x) => [x.layer, x.colour, x.shape, x.keys.length, x.moves.length]); }
		h.check("15 keys on the arm and 5 on the torso are all shown, in all three graphs", Object.values(seen).every((s) => s.length === 2 && s.find((x) => x[0] === "RightShoulder")[3] === 15 && s.find((x) => x[0] === "Root")[3] === 5), seen);
		h.check("the two parts have different colours, the same in every graph", J(seen.transition) === J(seen.value) && J(seen.value) === J(seen.speed) && seen.value[0][1] !== seen.value[1][1], seen);
		const [x0, , w] = await left(), all = []; for (const m of ["transition", "value"]) { await graph(m); for (const [id, ks] of [[P, arm], [pitch("Root"), torso]]) for (const k of ks) { const p = await h.js(`__animator.graph.keyXY(${J(id)},${k.t})`); all.push(p && p[0] >= x0 && p[0] <= x0 + w); } }
		h.check("and every one of them is in view", all.length === 40 && all.every(Boolean), all);
		const text = await h.js(`document.querySelector(".graph-head").textContent`); h.check("the names of the parts stand by their colours", /Right Arm/.test(text) && /Torso/.test(text), text);
		const rows = await h.js(`["RightShoulder","Root"].map(l=>{const r=document.querySelector('[data-row="'+l+'"]');return [r.classList.contains("sel"),r.style.getPropertyValue("--part")]})`); h.check("both rows are marked, with their colour", rows.every((r) => r[0] && /--gr-part/.test(r[1])) && rows[0][1] !== rows[1][1], rows);
	});
	await attempt("one part", async () => {
		await twenty(); await select("RightShoulder"); await graph("transition"); const p = await parts(); h.check("one part: all its 15 keys and 14 moves, not only two keys", p.length === 1 && p[0].keys.length === 15 && p[0].moves.length === 14, p);
		await select("RightShoulder", [{ id: P, t: 0.3 }, { id: P, t: 0.4 }]); await h.nap(80); const q = await parts(), m = await tr(); h.check("with two keys selected the others stay in view, and that move is the one shaped", q[0].keys.length === 15 && m.ta === 0.3 && m.tb === 0.4, [q[0].keys.length, m]);
	});
	await attempt("click a move", async () => {
		await twenty(); await pressName("RightShoulder"); await pressName("Root", "Ctrl"); await graph("transition");
		const u = (await steps()), got = []; for (const [l, t, ta, tb] of [["RightShoulder", 0.75, 0.7, 0.8], ["Root", 0.9, 0.7, 1.05], ["Root", 0.1, 0, 0.35], ["RightShoulder", 1.35, 1.3, 1.4]]) { await h.click(...await inLane(l, t)); await h.nap(60); const m = await tr(); got.push(Math.abs(m.ta - ta) < 1e-6 && Math.abs(m.tb - tb) < 1e-6 && (await parts()).filter((p) => p.picked.length).map((p) => p.layer).join() === l && (await parts()).length === 2 ? 1 : [l, t, m, await parts()]); }
		h.check("one click on any move makes it the one shaped, and all parts stay shown", got.every((x) => x === 1), got); h.check("without an undo step", (await steps()) === u);
		const before = await track(P), torsoBefore = await track(pitch("Root"));
		for (const [b, kind, test] of [["hold", "hold", (c) => true], ["linear", "linear", () => true], ["easy-ease", "curve", (c) => c[1] === 0 && c[3] === 1], ["ease-out", "curve", (c) => c[1] === 0 && Math.abs(c[3] - 5 / 6) < .02], ["ease-in", "curve", (c) => Math.abs(c[1] - 1 / 6) < .02 && c[3] === 1]]) { await h.press(`[data-graph=${b}]`); await h.nap(50); const m = await tr(); h.check(`${b} works on the move that is chosen`, m.kind === kind && test(m.curve) && Math.abs(m.ta - 1.3) < 1e-6, m); }
		const after = await track(P); h.check("and on nothing else", J(await track(pitch("Root"))) === J(torsoBefore) && after.every((k, i) => i === 13 || i === 14 || J(k) === J(before[i])), after.map((k, i) => J(k) === J(before[i])));
		await h.press("[data-graph=prev-move]"); await h.nap(60); const p1 = await tr(); await h.press("[data-graph=next-move]"); await h.nap(60); const n1 = await tr(); h.check("back and next go from the chosen move, in its part", Math.abs(p1.ta - 1.2) < 1e-6 && Math.abs(n1.ta - 1.3) < 1e-6 && (await parts()).length === 2, [p1, n1]);
		await h.click(...await inLane("RightShoulder", 0.25)); await h.click(...await inLane("Root", 0.2), { mods: "Shift" }); await h.nap(60); const both = await tr(), had = (await parts()).map((p) => p.picked.length); h.check("Shift+click shapes a second move with it", both.moves === 2 && had.join() === "1,1", [both, had]);
		await h.press("[data-graph=hold]"); await h.nap(50); h.check("one button then does both", (await track(P))[2].outInterp === "hold" && (await track(pitch("Root")))[0].outInterp === "hold", 0); await h.key("Ctrl+z"); h.check("in one undo step", (await track(P))[2].outInterp !== "hold" && (await track(pitch("Root")))[0].outInterp !== "hold");
	});
	await attempt("click a key", async () => {
		await twenty(); await pressName("RightShoulder"); await pressName("Root", "Ctrl"); await graph("transition"); const p = await h.js(`__animator.graph.keyXY(${J(P)},0.5)`); await h.click(...p); await h.nap(60); const m = await tr(), s = await sel(); h.check("a click on a key takes it, and the move after it is the one shaped", s.keys.length === 1 && s.keys[0].t === 0.5 && Math.abs(m.ta - 0.5) < 1e-6 && (await parts()).length === 2, [s, m]);
		const u = (await steps()), px = (await h.js("__animator.graph.view()")).pxPerSec; await h.drag(p, [p[0] + px * 0.05, p[1]], { steps: 6 }); const t = await track(P); h.check("dragging it moves it, one undo step", t.some((k) => Math.abs(k.t - 0.55) < 1e-3) && (await steps()) === u + 1, t.map((k) => k.t)); await h.key("Ctrl+z"); h.check("undo puts it back", J(await track(P)) === J(arm.map((k) => k)) || (await track(P)).every((k, i) => Math.abs(k.t - arm[i].t) < 1e-6));
	});
	await attempt("the dots", async () => {
		await twenty(); await pressName("RightShoulder"); await pressName("Root", "Ctrl"); await graph("transition"); await h.click(...await inLane("Root", 0.5)); await h.nap(60);
		const u = (await steps()), armBefore = J(await track(P)), a = await h.js(`__animator.graph.transitionXY("out")`), c0 = (await tr()).curve; await h.drag(a, [a[0] + 10, a[1] - 12], { steps: 8 }); const c1 = (await tr()).curve;
		h.check("a dot in a lane shapes its move, one undo step, the other part untouched", c1[0] > c0[0] && c1[1] > c0[1] && Math.abs(c1[2] - c0[2]) < 1e-6 && (await steps()) === u + 1 && J(await track(P)) === armBefore, [c0, c1, u, (await steps()), J(await track(P)) === armBefore]);
		await h.key("Ctrl+z"); h.check("undo", J((await tr()).curve) === J(c0));
	});
	await attempt("choosing parts", async () => {
		await fresh(Object.fromEntries(LAYERS.map((l, i) => [pitch(l), [K(0, 0), K(0.5 + i / 10, 30)]]))); await graph("transition"); await pressName("Neck"); await pressName("LeftHip", "Shift"); let p = await parts();
		h.check("Shift+click takes all parts from the last one clicked", p.length === 6 && new Set(p.map((x) => x.colour)).size === 6, p.map((x) => [x.layer, x.colour]));
		await pressName("Root", "Ctrl"); p = await parts(); h.check("Ctrl+click takes one out", p.length === 5 && !p.some((x) => x.layer === "Root"), p.map((x) => x.layer)); await pressName("RightHip"); p = await parts(); h.check("a plain click takes that one alone", p.map((x) => x.layer).join() === "RightHip" && !(await sel()).props.length);
		// in the 3D view
		await h.store("s.setSelection({keys:[],layer:null,props:[]})"); const at = async (n) => h.js(`__animator.screenOf(${J(n)})`); await h.click(...await at("Head")); await h.nap(80); await h.click(...await at("Left Leg"), { mods: "Ctrl" }); await h.nap(80); p = await parts(); h.check("Ctrl+click in the 3D view adds a part", p.map((x) => x.layer).sort().join() === "LeftHip,Neck", p.map((x) => x.layer));
		await h.click(...await at("Head"), { mods: "Shift" }); await h.nap(80); p = await parts(); h.check("Shift+click on one that is chosen takes it out", p.map((x) => x.layer).join() === "LeftHip", p.map((x) => x.layer));
	});
	await attempt("Delete", async () => {
		await fresh({ [pitch("Neck")]: [K(0, 0), K(0.5, 30)], [pitch("Root")]: [K(0, 0), K(0.5, 30)], [P]: [K(0, 0), K(0.5, 30)] }); await pressName("Neck"); await pressName("Root", "Ctrl"); await h.store("s.setTime(0.5)"); await h.key("Delete"); await h.nap(60); const n = await Promise.all([pitch("Neck"), pitch("Root"), P].map(async (id) => (await track(id)).length)); h.check("Delete with two parts chosen takes the keys of both at the playhead, and no other's", n.join() === "1,1,2", n);
	});
	await attempt("value graph", async () => {
		await twenty(); await pressName("RightShoulder"); await pressName("Root", "Ctrl"); await graph("value"); const v0 = await h.js("__animator.graph.view()"), p = await h.js(`__animator.graph.keyXY(${J(pitch("Root"))},0.7)`), was = J(await track(P)); await h.drag(p, [p[0], p[1] - 30], { steps: 6 }); const t = await track(pitch("Root")), v1 = await h.js("__animator.graph.view()");
		h.check("a key of one of several parts is dragged alone", t.find((k) => Math.abs(k.t - 0.7) < 1e-6).v > 22 && J(await track(P)) === was, t.map((k) => k.v)); h.check("and the view stays where it was", J(v0) === J(v1), [v0, v1]); h.check("both parts are still shown", (await parts()).length === 2);
	});
	await attempt("only a property", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)], "RightShoulder.slide.up": [K(0, 0), K(0.5, 1)] }); await graph("transition"); await h.js(`document.querySelector('[data-twirl="RightShoulder"]').click()`); await h.nap(80); const row = `[data-props^="RightShoulder.slide"]`; await h.click(...await h.at(row)); await h.nap(80); let p = await parts(); h.check("a click on a property's row shows that property", p[0].keys.join() === "0,0.5", p);
		await pressName("RightShoulder"); p = await parts(); h.check("a click on the part shows all of it again", p[0].keys.length === 3, p); await h.js(`document.querySelector('[data-twirl="RightShoulder"]').click()`);
	});
	await attempt("nothing cut off", async () => {
		await fresh(Object.fromEntries(LAYERS.map((l) => [pitch(l), [K(0, 0), K(0.2, 0), K(1, 30)]]))); const was = h.win.getContentSize(), bad = [];
		for (const [w, ht] of [[1440, 900], [1000, 640], [940, 600]]) { h.win.setContentSize(w, ht); await h.nap(350); for (const n of [1, 6]) for (const m of ["transition", "value", "speed"]) {
			await pressName("Neck"); if (n === 6) await pressName("LeftHip", "Shift"); await graph(m); await h.nap(80); const r = await h.js(`(()=>{const o=document.querySelector(".graph").getBoundingClientRect(),d=document.querySelector(".graph-head"),q=(e)=>{const b=e.getBoundingClientRect();return b.left>=o.left-1&&b.right<=o.right+1&&b.bottom<=o.bottom+1&&e.scrollWidth<=e.clientWidth+1};return {head:q(d)&&[...d.children].every(q)&&d.scrollHeight<=d.clientHeight+1,zoom:[...document.querySelectorAll(".graph-zoom .btn")].every(b=>{const c=b.getBoundingClientRect();return c.width>10&&c.right<=o.right+1&&document.elementFromPoint((c.left+c.right)/2,(c.top+c.bottom)/2)?.closest(".btn")===b}),plot:document.querySelector(".graph-plot").clientHeight,text:d.textContent}})()`);
			if (!r.head || !r.zoom || r.plot < 70 || !r.text) bad.push([w, n, m, r]); } }
		h.win.setContentSize(...was); await h.nap(300); h.check("title, note, names and zoom buttons are whole at every size of the window", !bad.length, bad);
	});
	await attempt("scene", async () => {
		const S = require("./lib-studio.cjs")(h); if (on) { await h.key("Shift+F3"); on = false; } await S.newScene("Two things"); await S.autoKey(false); await h.press('[data-action="new-box"]'); await h.nap(80); const a = (await sel()).layer; await h.press('[data-action="new-ball"]'); await h.nap(80); const b = (await sel()).layer;
		const cam = (await h.doc()).layers.find((l) => l.kind === "camera")?.id; await h.store(`s.apply(d=>({...d,tracks:{...d.tracks,${J(a + ".position.x")}:${J([K(0, 0), K(0.5, 1), K(1, 0)])},${J(b + ".position.y")}:${J([K(0.2, 0), K(0.8, 1)])}${cam ? `,${J(cam + ".position.z")}:${J([K(0, 10), K(1.5, 12)])}` : ""}}}),"k")`);
		await pressName(a); await pressName(b, "Ctrl"); if (cam) await pressName(cam, "Ctrl"); await graph("transition"); const p = await parts(); h.check("in a scene, objects and the camera together", p.length === (cam ? 3 : 2) && p.find((x) => x.layer === a).keys.length === 3 && p.find((x) => x.layer === b).keys.length === 2 && new Set(p.map((x) => x.colour)).size === p.length, p);
		const all = await h.doc(), n = all.layers.length; await h.key("Delete"); await h.nap(80); const left = (await h.doc()).layers.map((l) => l.id); h.check("Delete with several layers chosen takes them all, and only them (1.2.0; before, it refused)", left.length === n - p.length && !p.some((x) => left.includes(x.layer)), left); await h.key("Ctrl+z"); await h.nap(80); h.check("one undo brings them back", J(await h.doc()) === J(all));
		await pressName(b); await h.key("Delete"); await h.nap(80); h.check("with one chosen it takes that layer, as before", (await h.doc()).layers.length === n - 1);
	});
	await attempt("2D project", async () => {
		const D = require("./lib-draw.cjs")(h); if (on) { await h.key("Shift+F3"); on = false; } await D.project("Flat"); await D.bring(D.pic("a.png", D.plain(40, 40, D.R ?? [255, 0, 0, 255])), D.pic("b.png", D.plain(30, 60, [0, 0, 255, 255]))); const ids = (await h.doc()).layers.map((l) => l.id); await h.store(`s.apply(d=>({...d,tracks:{${J(ids[0] + ".position.x")}:${J([K(0, 10), K(0.5, 50)])},${J(ids[1] + ".position.x")}:${J([K(0, 100), K(0.5, 60), K(1, 100)])}}}),"k")`);
		await pressName(ids[0]); await pressName(ids[1], "Ctrl"); await graph("transition"); const p = await parts(); h.check("two pictures of a 2D project together", p.length === 2 && p.map((x) => x.keys.length).sort().join() === "2,3", p);
		await h.store("s.setSelection({keys:[],layer:null,props:[]})"); await h.store("s.setTime(0)"); await h.nap(80); const xy = (id) => h.js(`(()=>{const d=__animator.store.doc,x=d.tracks[${J("")}+${J(id)}+".position.x"][0].v,y=d.statics[${J(id)}+".position.y"]??0;return __animator.studio.flat.stageAt(x,y)})()`); await h.click(...await xy(ids[0])); await h.nap(60); await h.click(...await xy(ids[1]), { mods: "Ctrl" }); await h.nap(60); const q = await parts(); h.check("Ctrl+click on the stage adds a picture", q.length === 2, [q.map((x) => x.layer), await sel(), await xy(ids[0]), await xy(ids[1])]);
	});
};
