// The frames of a drawing (0.6.1): new, copied, deleted, held, moved, by key, by button and in the timeline; what shows when; ghosts.
const J = JSON.stringify;
const rising = (cels) => cels.every((c, i) => c.t >= 0 && (!i || c.t > cels[i - 1].t + 1e-9));
module.exports = async (h) => {
	{ // 0.6.2: frames made at a higher rate lie closer together than one picture of the new one; whatever is done then, no two get the same time (such a project could not be saved)
		const C = await import("file:///" + h.path.join(process.env.R6T_APP, "out/shared/curves2d.mjs").replace(/\\/g, "/")), rates = [6, 10, 12, 15, 23.976, 24, 25, 29.97, 30, 48, 60], R = Math.random; let bad = null, n = 0;
		for (let k = 0; k < 1500 && !bad; k++) { let doc = { comp: { fps: rates[Math.floor(R() * 11)], length: 3, loop: false, workArea: [0, 3] }, stage: { width: 9, height: 9 }, layers: [{ id: "d1", kind: "drawing", cels: [] }] };
			for (let s = 0; s < 40; s++) { const { cels } = doc.layers[0], i = Math.floor(R() * cels.length), o = R(), by = (R() - .5) * (R() < .7 ? .2 : 3); let r = doc; if (o < .1) r = { ...doc, comp: { ...doc.comp, fps: rates[Math.floor(R() * 11)] } }; else if (o < .5 || !cels.length) r = C.withCel(doc, "d1", R() * 3, false).doc ?? doc; else if (o < .6) r = C.withoutCel(doc, "d1", R() * 3); else r = o < .75 ? C.heldCel(doc, "d1", i, by) : C.movedCel(doc, "d1", i, by, cels[i].t + by); n++; if (!rising(r.layers[0].cels)) { bad = [o, doc.comp.fps, cels.map((c) => c.t), r.layers[0].cels.map((c) => c.t)]; break; } doc = r; } }
		h.check("frames moved, held, added and removed at changing rates: always one after the other", !bad && n > 50000, bad ?? n);
	}
	const D = require("./lib-ink.cjs")(h), { check } = h, { seen, like, attempt, tool, set, line, cels, whole } = D;
	const W = [255, 255, 255], R = [255, 0, 0], B = [0, 0, 255], G = [0, 160, 0], F = (n) => +(n / 10).toFixed(4), go = async (n) => { await h.store(`s.setTime(${n}/10)`); await h.nap(60); }, now = async () => Math.round(await h.js("__animator.store.time") * 10);
	const starts = async () => (await cels()).map(([t]) => Math.round(t * 10)), art = async () => (await cels()).map(([, n]) => n), says = () => h.js(`document.querySelector('[data-flat="frame"]')?.textContent`), id = () => h.js("__animator.store.doc.layers[0].id");
	const fresh = async (name) => { await D.project(name, 200, 100, { background: "#ffffff" }); await D.zoom(200); await h.store(`s.apply(d=>({...d,comp:{...d.comp,fps:10,length:2,workArea:[0,2]}}),"len")`); await tool("brush"); await set("size", 10); };

	await attempt("keys", async () => {
		await fresh("Frames"); await set("ink", "#ff0000"); await line([20, 20], [60, 20]);
		await go(5); check("the first frame is held on", like((await seen([40, 20]))[0], R, 0)); await h.key("F7"); check("F7 begins an empty frame here", J(await starts()) === "[0,5]" && J(await art()) === "[1,0]" && like((await seen([40, 20]))[0], W, 0), J(await cels()));
		await set("ink", "#0000ff"); await line([20, 50], [60, 50]); check("drawing goes into it", J(await art()) === "[1,1]");
		await go(10); await h.key("F6"); check("F6 begins one with the same drawing", J(await starts()) === "[0,5,10]" && J(await art()) === "[1,1,1]" && like((await seen([40, 50]))[0], B, 0)); await set("ink", "#00a000"); await line([20, 80], [60, 80]);
		const look = async (n) => { await go(n); return (await seen([40, 20], [40, 50], [40, 80])).map((c) => like(c, W, 0) ? "-" : like(c, R, 0) ? "R" : like(c, B, 0) ? "B" : like(c, G, 0) ? "G" : "?").join(""); };
		check("each shows from its start until the next", J([await look(0), await look(4), await look(5), await look(9), await look(10), await look(20)]) === J(["R--", "R--", "-B-", "-B-", "-BG", "-BG"]), J([await look(4), await look(5), await look(10)]));
		check("the copy is its own: the one before it is unchanged", J(await art()) === "[1,1,2]");
		await go(6); await h.key("F5"); check("F5 holds the shown frame a picture longer, the later ones move along", J(await starts()) === "[0,5,11]", J(await starts())); await h.key("Shift+F5"); await h.key("Shift+F5"); check("Shift+F5 shorter", J(await starts()) === "[0,5,9]", J(await starts()));
		await go(0); await h.key("F7"); check("at the start of a frame the new one comes a picture later", J(await starts()) === "[0,1,5,9]" && await now() === 1, J([await starts(), await now()]));
		await h.key("Shift+F7"); check("Shift+F7 deletes the shown frame, the one before is held instead", J(await starts()) === "[0,5,9]" && J(await art()) === "[1,1,2]"); await go(2); await h.key("Shift+F7"); check("without the first one the second begins there", J(await starts()) === "[0,9]" && J(await art()) === "[1,2]", J(await cels()));
		for (let i = 0; i < 3; i++) await h.key("Ctrl+z"); check("each is one step back", J(await starts()) === "[0,5,9]" && J(await art()) === "[1,1,2]", J(await cels()));
		await go(0); await h.key("k"); const a = await now(); await h.key("k"); const b = await now(); await h.key("j"); check("J and K go from frame to frame", J([a, b, await now()]) === "[5,9,5]", J([a, b, await now()]));
		await go(20); await h.key("F7"); const s = await starts(), n = await h.notice(); check("a frame at the very end is one, not past it", s.at(-1) <= 20, J([s, n])); await h.key("Ctrl+z");
	});
	await attempt("panel", async () => {
		await go(6); await h.store(`s.setSelection({keys:[],layer:s.doc.layers[0].id,props:[]})`); await h.nap(80); check("the Layer panel says which frame it is", await says() === "2 of 3, held for 4", await says());
		const press = (a) => h.press(`[data-action=${a}]`); await press("frame-longer"); check("its buttons do the same", J(await starts()) === "[0,5,10]" && await says() === "2 of 3, held for 5", await says()); await press("frame-shorter"); await go(7); await press("frame-copy"); check("Duplicate", J(await starts()) === "[0,5,7,9]" && J(await art()) === "[1,1,1,2]"); await press("frame-delete"); await go(7); await press("frame-new"); check("New", J(await art()) === "[1,1,0,2]"); await press("frame-delete");
		await go(12); check("the last one is held to the end, so it has nothing to shorten", /held to the end/.test(await says()) && await h.js(`document.querySelector('[data-action=frame-longer]').disabled`) === true, await says()); await h.shot("frames-dark");
	});
	await attempt("timeline", async () => {
		const top = await h.js("__animator.timeline.rulerY()"), names = await h.js("__animator.timeline.rows()"), row = names.indexOf("d1"), xs = {}; for (let n = 0; n <= 20; n++) xs[n] = await h.js(`__animator.timeline.timeX(${n}/10)`);
		check("the timeline has a row for the drawing", row >= 0, J(names)); const at = (n) => [xs[n], top - 10 + 40 + row * 22 + 11];
		await h.click(...at(6)); await h.nap(80); check("a click on a frame goes to it", await now() === 5, await now());
		await h.drag(at(7), at(6), { steps: 5 }); check("dragged a little, it begins earlier", J(await starts()) === "[0,4,9]", J(await starts())); await h.key("Ctrl+z"); check("one step", J(await starts()) === "[0,5,9]");
		const e = at(9); await h.drag([e[0] - 2, e[1]], [at(12)[0] - 2, e[1]], { steps: 6 }); check("its right edge holds it longer", J(await starts()) === "[0,5,12]", J(await starts())); await h.key("Ctrl+z");
		await h.drag(at(2), at(15), { steps: 10 }); check("dragged past another it goes to its other side, each as long as before", J(await art()) === "[1,2,1]" && J(await starts()) === "[0,4,15]", J(await cels())); await h.key("Ctrl+z"); check("back in one step", J(await starts()) === "[0,5,9]" && J(await art()) === "[1,1,2]");
		await h.drag(at(7), at(3), { steps: 4, during: async () => { await h.key("Escape").catch(() => { }); } }).catch(() => { }); await h.nap(80); const k = await starts(); check("Escape or the end of a drag leaves frames in order", k.every((v, i) => !i || v > k[i - 1]), J(k)); while (J(await starts()) !== "[0,5,9]" && await h.js("__animator.store.canUndo()")) await h.key("Ctrl+z");
	});
	await attempt("ghosts", async () => {
		await go(6); await h.store("s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(80); const off = await seen([40, 20], [40, 50], [40, 80]); await h.press("[data-action=ghosts]"); const on = await seen([40, 20], [40, 50], [40, 80], [150, 50]);
		check("Ghosts shows the frame before and the one after, pale", like(off[0], W, 0) && like(off[2], W, 0) && !like(on[0], W, 20) && !like(on[2], W, 20) && like(on[3], W, 0), J([off, on])); check("in two different colours, the frame itself as it is", on[0][0] > on[0][2] && on[2][2] > on[2][0] && like(on[1], B, 0), J(on));
		check("the button says so", await h.js(`document.querySelector("[data-action=ghosts]").classList.contains("on")`) === true); const doc = J(await h.doc()); await h.shot("ghosts-dark");
		await h.press("[data-action=ghosts]"); check("off again they are gone, and nothing of it is in the file", like((await seen([40, 20]))[0], W, 0) && J(await h.doc()) === doc);
		await h.press("[data-action=ghosts]"); await h.key("Space"); await h.nap(250); await h.js("__animator.store.time"); await h.key("Space"); await h.nap(150); check("still there after playing", await h.js(`document.querySelector("[data-action=ghosts]").classList.contains("on")`) === true); await h.press("[data-action=ghosts]");
	});
	await attempt("two drawings", async () => {
		await go(0); await h.press("[data-action=new-drawing]"); const [a, b] = await h.js("__animator.store.doc.layers.map(l=>l.id)"); check("New Drawing puts one on top and picks it", await h.js("__animator.store.selection.layer") === a && J(await cels(0)) === "[[0,0]]", J(await cels(0)));
		await set("ink", "#000000"); await line([30, 20], [50, 20]); check("the stroke goes into the picked one", J([(await cels(0)).length, (await cels(0))[0][1], (await cels(1))[0][1]]) === "[1,1,1]" && like((await seen([40, 20]))[0], [0, 0, 0], 0));
		await go(3); await h.key("F7"); check("frames of one leave the other alone", (await cels(0)).length === 2 && (await cels(1)).length === 3); await h.store("s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(60); const was = J(await h.doc()); await h.key("F7"); check("with none picked of two it asks for one", J(await h.doc()) === was && /Pick a drawing/.test(await h.notice() ?? ""), await h.notice());
		await h.store(`s.setSelection({keys:[],layer:${J(b)},props:[]})`); await go(0); await h.press(`[data-eye="${a}"]`); check("hidden, the one under it shows", like((await seen([40, 20]))[0], R, 0));
	});
	await attempt("a scene beside it", async () => {
		await D.newScene("Room"); const was = J(await h.doc()); for (const k of ["F5", "F6", "F7", "Shift+F7", "Shift+F5", "b", "e", "g", "v", "[", "]"]) await h.key(k); const now2 = await h.doc(); check("the new keys do nothing in a scene", J(now2) === was && !(await h.modal()).length); check("and its tools are not shown", await h.js(`!document.querySelector(".flat-tools")?.offsetParent`) === true);
	});
};
