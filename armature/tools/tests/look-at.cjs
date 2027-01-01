// Item 15: F brings the selected part into the middle and the view goes round it from then on. Never a key, never the scene's own camera.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-view.cjs")(h), M = require("./lib-models.cjs"), { attempt, fresh, newScene, bring, file, V, cam, cf, select, statics, steps, px, near } = L, { len, sub, unit, between } = V;
	const box = () => h.js(`(()=>{const r=document.querySelector("#viewport canvas").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height}})()`), dir = (c) => unit(sub(c.position, c.poi)), view = async (n) => { await h.js(`__animator.camera.goView(${J(n)})`); await h.nap(120); };
	/** Presses F: what is looked at, how near its middle is to the window's, whether anything else changed. */
	const f = async () => { const doc = J(await h.doc()), u = await steps(), was = await cam(); await h.key("f"); await h.nap(120); const c = await cam(), b = await box(), at = await px(c.poi); return { c, same: J(await h.doc()) === doc && await steps() === u, mid: Math.hypot(at[0] - b.x, at[1] - b.y), dir: between(dir(was), dir(c)), zoom: c.zoom === was.zoom }; };
	const ok = (r) => r.same && r.mid < 1.5 && r.zoom;

	await attempt("a part, in every view", async () => {
		await fresh({ "Body.Side": [L.K(0, 3)] }); for (const n of ["front", "left", "top", "back", "right", "bottom", "custom1", "custom2", "custom3"]) { await view(n); await select("RightShoulder"); const r = await f(), p = (await cf("Right Arm")).p; h.check(`${n}: the arm is in the middle, seen from the same side`, ok(r) && near(r.c.poi, p, .02) && r.dir < .05, r); }
	});
	await attempt("round it from then on", async () => {
		await fresh({}); await select("LeftHip"); await f(); const c = await cam(), b = await box(), to = [b.x + 100, b.y + 30]; await h.mouse("mouseMoved", b.x - 250, b.y + 200); for (const o of [{ button: "left", mods: "Alt" }, { button: "left" }]) { await h.drag([b.x - 250, b.y + 200], to, o); if (len(sub((await cam()).position, c.position)) > .1) break; }
		const d = await cam(), at = await px((await cf("Left Leg")).p); h.check("the view orbits round the leg", len(sub(d.position, c.position)) > .1 && near(d.poi, c.poi, 1e-6) && Math.abs(len(sub(d.position, d.poi)) - len(sub(c.position, c.poi))) < 1e-3 && Math.hypot(at[0] - b.x, at[1] - b.y) < 3, [c, d, at]);
	});
	await attempt("nothing selected", async () => {
		await fresh({}); await view("front"); await select(null); const r = await f(), b = await box(), top = await px([0, 5, 0]), foot = await px([0, 0, 0]); h.check("the whole character, all of it in the window", ok(r) && near(r.c.poi, [0, 2.5, 0], .1) && top[1] > b.y - b.h / 2 && foot[1] < b.y + b.h / 2 && foot[1] - top[1] > b.h * .5, [r, top, foot, b]);
	});
	await attempt("a scene", async () => {
		await newScene("Far"); await h.press('[data-action="new-box"]'); await h.nap(100); const o = await L.sel(); await statics({ [`${o}.position.x`]: 400, [`${o}.position.y`]: 30, [`${o}.position.z`]: -250 }); const r = await f(); h.check("a box far away", ok(r) && near(r.c.poi, await L.at(o), .02) && len(sub(r.c.position, r.c.poi)) < 12, r);
		await statics({ [`${o}.scale.x`]: 40, [`${o}.scale.y`]: 40, [`${o}.scale.z`]: 40 }); const g = await f(); h.check("a large one from farther off", ok(g) && len(sub(g.c.position, g.c.poi)) > 80, len(sub(g.c.position, g.c.poi)));
		await bring(file("Three.glb", M.chain({ n: 3, len: 1.5 }))); const m = (await h.doc()).layers.find((l) => l.kind === "model").id; await statics({ [`${m}.position.x`]: -60 }); await select(`${m}_b1`); const b = await f(), at = await L.at(`${m}_b1`); h.check("a bone of a model", ok(b) && len(sub(b.c.poi, at)) < 1.6 && len(sub(b.c.position, b.c.poi)) < 12, [b, at]);
		await select(null); const all = await f(); h.check("nothing selected: the model, not the far box", ok(all) && Math.abs(all.c.poi[0] + 60) < 3, all.c.poi);
	});
	await attempt("the scene's camera stays", async () => {
		await h.key("Ctrl+Alt+Shift+c"); await h.nap(300); if ((await h.modal()).length) { await h.key("Enter"); await h.nap(200); } const id = (await h.doc()).layers.find((l) => l.kind === "camera")?.id; h.check("a camera layer", !!id); await view("active"); const src = await h.js("__animator.camera.source?.()??null");
		const o = (await h.doc()).layers.find((l) => l.kind === "object").id; await select(o); const doc = J(await h.doc()), u = await steps(), c = J(await cam()); await h.key("f"); await h.nap(120); h.check("through the camera layer: no key, no move, and a word why", J(await h.doc()) === doc && await steps() === u && J(await cam()) === c && /through the camera/.test(await h.notice()), [src, await h.notice()]);
		await view("front"); const r = await f(); h.check("in Front it works again, with the camera layer as it was", ok(r) && J(await h.doc()) === doc, r); await select(id); const k = await f(); h.check("the camera layer itself can be looked at", ok(k) && near(k.c.poi, await L.at(id) ?? k.c.poi, .02), k);
	});
};
