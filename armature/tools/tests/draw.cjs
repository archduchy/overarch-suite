// The 2D project (0.6.0): making one, pictures where the numbers say, dragging them, order, show and lock, see-through, parents, keys, undo.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), { check } = h, { R, G, Y, U, seen, like, val, attempt } = D;
	const checks = [[[58, 58, 68], [74, 74, 86]], [[255, 255, 255], [226, 226, 232]]], ground = (c) => checks.flat().some((g) => like(c, g, 3));
	const q = D.pic("quarters.png", D.quarters(40, 20)), red = D.pic("red.png", D.plain(30, 30, R)), ring = D.pic("ring.png", D.M.png(40, 40, (x, y) => x < 10 || x > 29 || y < 10 || y > 29 ? G : [0, 0, 0, 0]));

	await attempt("new", async () => {
		await D.menu("/^New 2D Project/"); await h.nap(300);
		check("the window for a new 2D project offers no name yet", await h.js(`document.querySelector('[data-dialog="draw"] [data-flat="ok"]').disabled`) === true);
		await D.fill("draw", { name: "Flat", size: "own", w: "0" }); check("a stage of 0 pixels is not taken", await h.js(`document.querySelector('[data-dialog="draw"] [data-flat="ok"]').disabled`) === true && /1 to 8192/.test((await h.modal()).join(" ")));
		await h.key("Escape"); await h.nap(200);
		await D.project("Flat");
		const d = await h.doc(); check("a new 2D project has its stage, no layers and its own file", J(d.stage) === J({ width: 200, height: 100, background: null, pixel: false }) && d.layers.length === 0 && d.comp.fps === 30 && h.fs.existsSync(h.path.join(D.dir, "Flat", "Flat.r6draw")), J([d.stage, d.comp]));
		const t = JSON.parse(h.fs.readFileSync(h.path.join(D.dir, "Flat", "Flat.r6draw"), "utf8")); check("the file is of its own kind and its first version", t.kind === "draw" && t.schema === 1, J([t.kind, t.schema]));
		check("the tab says 2D", await h.js(`document.querySelector(".tab.on .tab-kind")?.textContent`) === "2D");
		check("what is only for 3D steps aside", await h.js(`["[data-panel=camera]",".vp-toolbar>.seg","[data-handles=space]","[data-action=new-null]","[data-action=import-model]"].every(s=>!document.querySelector(s).offsetParent)&&!!document.querySelector("[data-action=import-picture]").offsetParent`) === true);
	});
	await attempt("place", async () => {
		check("a picture comes in", await D.bring(q) === null); await D.zoom(100);
		check("in the middle, at its own size, picked", J([await val("p1.position.x"), await val("p1.position.y"), await val("p1.scale.x"), await val("p1.opacity")]) === J([100, 50, 1, 100]) && (await h.st()).selection?.layer !== null, J([await val("p1.position.x"), await val("p1.position.y")]));
		await h.key("Escape");
		let c = await seen([80, 40], [99, 49], [100, 40], [119, 49], [80, 50], [99, 59], [100, 50], [119, 59]);
		check("every quarter lies on its own pixels", [R, R, G, G, U, U, Y, Y].every((w, i) => like(c[i], w, 0)), J(c));
		c = await seen([79, 50], [120, 50], [100, 39], [100, 60]); check("and nothing a pixel outside", c.every(ground), J(c));
		await D.statics({ "p1.rotation": 90, "p1.scale.x": 2, "p1.scale.y": 3, "p1.position.x": 60, "p1.position.y": 50 });
		// 80 × 60, turned a quarter to the right: 60 wide and 80 high round 60, 50; red goes to the top right
		c = await seen([31, 11], [55, 46], [64, 11], [88, 46], [31, 53], [55, 88], [64, 53], [88, 88]);
		check("turned and scaled, every quarter is where it should be", [U, U, R, R, Y, Y, G, G].every((w, i) => like(c[i], w)), J(c));
		c = await seen([28, 50], [92, 50], [60, 8], [60, 92]); check("and nothing beside it", c.every(ground), J(c));
		await D.statics({ "p1.rotation": 0, "p1.scale.x": -1, "p1.scale.y": 1, "p1.anchor.x": 20, "p1.anchor.y": -10, "p1.position.x": 100, "p1.position.y": 30 });
		// mirrored about its top right corner, which lies at 100, 30
		c = await seen([101, 31], [119, 39], [121, 31], [139, 39], [101, 41], [121, 49], [98, 35], [142, 35]);
		check("mirrored about its Anchor Point", [G, G, R, R, Y, U].every((w, i) => like(c[i], w)) && ground(c[6]) && ground(c[7]), J(c));
		await D.statics({ "p1.scale.x": 1, "p1.anchor.x": 0, "p1.anchor.y": 0, "p1.position.x": 0, "p1.position.y": 0 });
		c = await seen([5, 3], [-5, -3]); check("the stage cuts off what is outside it", like(c[0], Y, 0) && !like(c[1], R, 60), J(c));
	});
	await attempt("opacity", async () => {
		await h.press("[data-action=stage-settings]"); await h.nap(300); await D.fill("stage", { back: "own", colour: "#0000ff" }); await h.press('[data-dialog="stage"] [data-flat="ok"]'); await h.nap(200);
		await D.statics({ "p1.position.x": 100, "p1.position.y": 50, "p1.opacity": 50 });
		let c = await seen([82, 42], [10, 10]); check("half see-through over the background", like(c[0], [128, 0, 128], 3) && like(c[1], U, 0), J(c));
		await D.statics({ "p1.opacity": 0 }); c = await seen([82, 42]); check("0 % shows nothing", like(c[0], U, 0), J(c));
		await D.statics({ "p1.opacity": 100 });
		await h.key("Ctrl+z"); await h.key("Ctrl+z"); await h.key("Ctrl+z"); await h.key("Ctrl+z"); check("undo goes back over the background too", (await h.doc()).stage.background === null, J((await h.doc()).stage));
		for (let i = 0; i < 4; i++) await h.key("Ctrl+Shift+z"); check("and redo brings it all back", (await h.doc()).stage.background === "#0000ff" && await val("p1.opacity") === 100);
	});
	await attempt("order", async () => {
		await D.bring(red); await h.key("Escape"); let c = await seen([100, 50]); check("a new picture lies on top", like(c[0], R, 0), J(c));
		await h.click(...await D.at(100, 50)); check("a click picks the one on top", await h.js("__animator.store.selection.layer") === "p2");
		await h.press("[data-action=order-back]"); c = await seen([110, 55], [100, 38]); check("sent to the back it lies behind", like(c[0], Y, 0) && like(c[1], R, 0) && J(await D.layers()) === J(["quarters", "red"]), J([c, await D.layers()]));
		await h.key("Ctrl+]"); check("Ctrl+] brings it forward", J(await D.layers()) === J(["red", "quarters"]), J(await D.layers()));
		check("the buttons rest at the end of the way", await h.js(`["front","forward","backward","back"].map(k=>document.querySelector("[data-action=order-"+k+"]").disabled).join()`) === "true,true,false,false");
		await h.key("Ctrl+z"); check("undo puts the order back", J(await D.layers()) === J(["quarters", "red"]));
		const y = await h.js(`[...document.querySelectorAll(".tl-row.layer .name")].map(e=>{const b=e.getBoundingClientRect();return [b.left+10,b.top+b.height/2]})`);
		let line = null; await h.drag(y[1], [y[1][0], y[0][1] - 5], { steps: 6, during: async () => { line = await h.js(`!document.querySelector(".flat-drop").hidden`); } }); await h.nap(120);
		check("dragging its row upward does the same, with a line where it will go", line === true && J(await D.layers()) === J(["red", "quarters"]), J([line, await D.layers()]));
		check("the line is gone after", await h.js(`document.querySelector(".flat-drop").hidden`) === true);
	});
	await attempt("flags", async () => {
		await h.press('[data-eye="p2"]'); await h.key("Escape"); let c = await seen([100, 38], [110, 55]); check("a hidden picture is not drawn", like(c[0], U, 0) && like(c[1], Y, 0), J(c));
		await h.click(...await D.at(90, 45)); check("and can't be picked on the stage", await h.js("__animator.store.selection.layer") === "p1");
		await h.press('[data-eye="p2"]'); await h.press('[data-lock="p2"]'); await h.key("Escape"); await h.click(...await D.at(100, 38)); check("a locked one shows but can't be picked", like((await seen([100, 38]))[0], R, 0) && await h.js("__animator.store.selection.layer") === null);
		await D.select("p2"); await h.nap(80); const x = await val("p2.position.x"); await h.drag(await D.at(100, 38), await D.at(130, 38), { steps: 5 }); check("nor dragged, also when its row picked it", await val("p2.position.x") === x);
		await h.press('[data-lock="p2"]'); await D.statics({ "p2.position.x": 170 });
	});
	await attempt("holes", async () => {
		await D.bring(ring); await D.statics({ "p3.position.x": 100, "p3.position.y": 50 }); await h.key("Escape"); await h.click(...await D.at(100, 50)); check("a click goes through the see-through part", await h.js("__animator.store.selection.layer") === "p1", J(await h.js("__animator.store.selection")));
		await h.click(...await D.at(84, 34)); check("and takes what is drawn", await h.js("__animator.store.selection.layer") === "p3"); await h.key("Delete"); await h.nap(100);
		check("Delete takes the picture away", J(await D.layers()) === J(["red", "quarters"]), J(await D.layers()));
	});
	await attempt("drag", async () => {
		await D.autoKey(false); await D.select("p1"); await D.statics({ "p1.position.x": 60, "p1.position.y": 50 }); await h.nap(100);
		await h.drag(await D.at(60, 50), await D.at(85, 40), { steps: 8 }); check("a drag moves it by whole pixels", J([await val("p1.position.x"), await val("p1.position.y")]) === J([85, 40]), J([await val("p1.position.x"), await val("p1.position.y")]));
		await h.key("Ctrl+z"); check("as one undo step", J([await val("p1.position.x"), await val("p1.position.y")]) === J([60, 50]));
		await h.drag(await D.at(60, 50), await D.at(80, 53), { steps: 6, mods: ["Shift"] }); check("Shift keeps it straight", J([await val("p1.position.x"), await val("p1.position.y")]) === J([80, 50]), J([await val("p1.position.x"), await val("p1.position.y")])); await h.key("Ctrl+z");
		await h.drag(await D.hold(1, 1), await D.at(100, 70), { steps: 8 }); let s = [await val("p1.scale.x"), await val("p1.scale.y")]; check("a corner scales both sides alike, about the middle", D.near(s, [2, 2], .06) && Math.abs(s[0] - s[1]) < 1e-9 && await val("p1.position.x") === 60, J(s)); await h.key("Ctrl+z");
		await h.drag(await D.hold(1, 1), await D.at(100, 60), { steps: 8, mods: ["Shift"] }); s = [await val("p1.scale.x"), await val("p1.scale.y")]; check("Shift frees the corner", D.near(s, [2, 1], .06) && s[0] !== s[1], J(s)); await h.key("Ctrl+z");
		await D.zoom(200); await h.drag(await D.hold(1, 0), await D.at(90, 50), { steps: 8 }); s = [await val("p1.scale.x"), await val("p1.scale.y")]; check("a side scales only its own way", D.near(s, [1.5, 1], .04) && s[1] === 1, J(s)); await h.key("Ctrl+z"); await D.zoom(100);
		const k = (await D.holds()).knob, m = await D.at(60, 50), r = m[1] - k[1]; await h.drag(k, [m[0] + r, m[1]], { steps: 10 }); check("the knob turns it", Math.abs(await val("p1.rotation") - 90) < 1, J(await val("p1.rotation"))); await h.key("Ctrl+z");
		await h.drag(k, [m[0] + r * .72, m[1] - r * .68], { steps: 10, mods: ["Shift"] }); check("in steps of 15° with Shift", await val("p1.rotation") === 45, J(await val("p1.rotation")));
		await h.key("Escape"); const before = await seen([60, 45], [66, 52]); await D.select("p1"); await h.nap(80); await h.drag(m, await D.at(66, 56), { steps: 6, mods: ["Alt"] }); const a = [await val("p1.anchor.x"), await val("p1.anchor.y")]; await h.key("Escape"); const after = await seen([60, 45], [66, 52]);
		check("Alt-drag moves the point it turns about, and the picture stays", Math.hypot(...a) > 5 && J(before) === J(after) && await val("p1.position.x") !== 60, J([a, before, after])); await h.key("Ctrl+z"); await h.key("Ctrl+z");
		check("everything undone again", J([await val("p1.position.x"), await val("p1.rotation"), await val("p1.anchor.x"), await val("p1.scale.x")]) === J([60, 0, 0, 1]));
		await h.click(...await D.at(10, 90)); check("a click beside everything lets go", await h.js("__animator.store.selection.layer") === null);
	});
	await attempt("keys", async () => {
		await D.autoKey(true); await D.select("p1"); await h.store("s.setTime(0)"); await h.nap(80); await h.drag(await D.at(60, 50), await D.at(40, 50), { steps: 5 });
		await h.store("s.setTime(1)"); await h.nap(80); await h.drag(await D.at(40, 50), await D.at(140, 50), { steps: 5 }); await h.nap(80);
		check("Auto Key makes a key at each moment", J(await val("p1.position.x")) === J([[0, 40], [1, 140]]), J(await val("p1.position.x")));
		await h.store("s.setTime(.5)"); let c = await seen([78, 45], [102, 55], [45, 50]); check("between them it is on its way", like(c[0], R, 0) && like(c[1], Y, 0) && like(c[2], U, 0), J([c, await h.js("__animator.studio.flat.stageAt(0,0)")]));
		check("the Anchor Point got no key", !(await h.doc()).tracks["p1.anchor.x"]);
		await D.statics({}); await h.store("s.setTime(1)"); await h.nap(60); await h.drag((await D.holds()).knob, (await D.at(170, 50)), { steps: 6 }); check("turning keys the turn", (await val("p1.rotation")).length >= 1 && Array.isArray(await val("p1.rotation")), J(await val("p1.rotation")));
		await h.key("Ctrl+z"); await D.autoKey(false);
	});
	await attempt("parent", async () => {
		await h.store("s.setTime(0)"); await D.statics({ "p2.position.x": 170, "p2.position.y": 50 }); await h.nap(60); const b = await seen([170, 50], [157, 37], [183, 63]);
		await h.js(`(()=>{const n=document.querySelector('.tl-row [data-parent="p2"]');n.value=[...n.options].find(o=>o.textContent.includes("quarters")).value;n.dispatchEvent(new Event("change",{bubbles:true}))})()`); await h.nap(150);
		const a = await seen([170, 50], [157, 37], [183, 63]), p = (await h.doc()).layers.find((l) => l.id === "p2").parent; check("hung from another picture it stays where it is", p?.layer === "p1" && J(a) === J(b) && await val("p2.position.x") === 130, J([p, a, b, await val("p2.position.x")]));
		await D.statics({ "p1.rotation": 90, "p2.position.x": 60 }); let c = await seen([40, 110 - 1], [40, 95]); check("and goes, turns and grows along", like((await seen([40, 98]))[0], R, 0), J(c));
		await D.statics({ "p1.rotation": 0, "p1.scale.x": 2 }); c = await seen([160, 50], [132, 50], [188, 50], [195, 50]); check("its parent's size counts for it", c.slice(0, 3).every((x) => like(x, R, 2)) && !like(c[3], R, 60), J(c));
		await h.js(`(()=>{const n=document.querySelector('.tl-row [data-parent="p2"]');n.selectedIndex=0;n.dispatchEvent(new Event("change",{bubbles:true}))})()`); await h.nap(150);
		c = await seen([160, 50], [132, 50], [188, 50]); check("let go it keeps its place and size", (await h.doc()).layers.find((l) => l.id === "p2").parent === null && c.every((x) => like(x, R, 2)) && Math.abs(await val("p2.scale.x") - 2) < 1e-6, J([c, await val("p2.scale.x")]));
	});
	await attempt("view", async () => {
		await D.zoom("fit"); const a = await D.at(0, 0), b = await D.at(200, 100), v = await h.js(`(()=>{const r=document.querySelector("#viewport").getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]})()`); check("Fit shows the whole stage", a[0] >= v[0] && a[1] >= v[1] && b[0] <= v[2] && b[1] <= v[3] && b[0] - a[0] > (v[2] - v[0]) * .5, J([a, b, v]));
		const p = await D.at(50, 25); await h.js(`document.querySelector(".flat-stage canvas").dispatchEvent(new WheelEvent("wheel",{deltaY:-200,clientX:${p[0]},clientY:${p[1]},bubbles:true,cancelable:true}))`); await h.nap(80); const n = await D.at(50, 25), z = await D.at(200, 100); check("the wheel zooms about the pointer", Math.hypot(n[0] - p[0], n[1] - p[1]) < 1.5 && z[0] - n[0] > b[0] - p[0], J([p, n]));
		check("and the list says how large", /%/.test(await h.js(`document.querySelector(".flat-zoom").selectedOptions[0].textContent`)));
		await D.zoom("fit");
	});
};
