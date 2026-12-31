// Choosing several things (1.2.0): clicks with Ctrl and Shift in the 3D view, the range in the list, Escape while a handle is dragged, a choice whose layers are gone.
module.exports = async (h) => {
	const S = require("./lib-several.cjs")(h), M = require("./lib-models.cjs"), { attempt, boxes, choose, chosen, all, near, J } = S;
	const spot = (id) => h.js(`__animator.screenOf(${J(id)})`), sel = async () => (await h.st()).sel, is = async (ids) => J((await chosen()).sort()) === J([...ids].sort());
	const none = () => h.store("s.setSelection({keys:[],layer:null,props:[]})");
	await attempt("clicks in the view", async () => {
		await boxes("Clicks", 4); await h.key("r"); await none();
		await h.click(...await spot("o1")); h.check("a click takes one", await is(["o1"]), await chosen());
		await h.click(...await spot("o4"), { mods: "Ctrl" }); h.check("Ctrl+click takes another with it", await is(["o1", "o4"]), await chosen());
		await h.click(...await spot("o2"), { mods: "Shift" }); h.check("Shift+click too", await is(["o1", "o2", "o4"]), await chosen());
		await h.click(...await spot("o4"), { mods: "Ctrl" }); h.check("Ctrl+click on a chosen one leaves it out", await is(["o1", "o2"]), await chosen());
		await h.click(...await spot("o1"), { mods: "Ctrl" }); await h.click(...await spot("o2"), { mods: "Ctrl" }); h.check("the last one out leaves nothing", await is([]), await chosen());
	});
	await attempt("a chosen model", async () => {
		await boxes("Model", 1, { "o1.position.x": 4 }); await S.bring(S.file("Two.glb", M.chain({ n: 2 }))); await S.eye([2, 6, -16], [2, 2, 0]); await h.nap(100);
		const m = (await h.doc()).layers.find((l) => l.kind === "model").id, mid = await S.px([.3, 1, -.4]); await none();
		await h.click(...mid); h.check("a click takes the model", await is([m]), await chosen());
		await h.click(...mid, { mods: "Ctrl" }); h.check("Ctrl+click on the chosen model leaves it out, no bone comes in", await is([]), await chosen());
		await h.click(...mid); await h.click(...await spot("o1"), { mods: "Ctrl" }); h.check("model and box", await is([m, "o1"]), await chosen());
		await h.click(...mid, { mods: "Shift" }); h.check("Shift+click on the model takes the whole model out", await is(["o1"]), await chosen());
		await h.click(...mid, { mods: "Shift" }); h.check("and in again", await is([m, "o1"]), await chosen());
		await none(); await h.click(...mid); await h.click(...mid); const s = (await sel()).layer; h.check("without a key the second click still takes a bone", s?.startsWith(`${m}_b`), s);
		await h.click(...await S.px([.3, 3, -.4]), { mods: "Ctrl" }); const c = await chosen(); h.check("with a bone chosen, Ctrl+click adds another bone", c.length === 2 && c.every((x) => x.startsWith(`${m}_b`)), c);
	});
	await attempt("under a handle or a dot", async () => {
		await boxes("Handle", 2, { "o1.position.x": 0, "o2.position.x": 0, "o2.position.z": 0, "o1.position.z": 0, "o2.position.y": 0, "o1.scale.x": 8, "o1.scale.y": 8, "o1.scale.z": 1 });
		await h.key("p"); await S.eye([0, 4, -20], [0, 2, 0]); await choose(["o2"]); const g = await h.js(`__animator.gizmoHandle("Y")`), at = [g.x + g.dx * 2, g.y + g.dy * 2];
		await h.click(...at, { mods: "Shift" }); h.check("Shift+click on what is under an arrow takes it", await is(["o1", "o2"]), await chosen());
		await S.fresh(); await S.eye([6, 5, -9], [0, 3, 0]); await S.select("RightShoulder"); await h.nap(120); const d = (await S.dots()).find((x) => x.id); if (!d) throw new Error("no dot");
		const under = await h.js(`(async()=>{const {app}=await import("./studio/app.js");return app.viewport.pick(${d.x},${d.y})})()`); await S.select("Neck"); await h.nap(80); await S.select("RightShoulder"); await h.nap(80);
		await h.click(d.x, d.y, { mods: "Ctrl" }); const c = await chosen(); h.check("Ctrl+click on a part under a dot counts for the part", under !== null && c.includes("RightShoulder") === (under !== "RightShoulder"), [under, c]);
	});
	await attempt("a range in the list", async () => {
		await boxes("Range", 6); await none(); await h.click(...await spot("o2")); await h.click(...await S.name("o5"), { mods: "Shift" }); h.check("Shift+click in the list goes from the one clicked in the view", await is(["o2", "o3", "o4", "o5"]), await chosen());
		await h.click(...await S.name("o1")); await h.click(...await S.name("o3"), { mods: "Shift" }); h.check("from the one clicked in the list, as before", await is(["o1", "o2", "o3"]), await chosen());
	});
	await attempt("Escape while a handle is dragged", async () => {
		for (const key of ["p", "r", "s"]) {
			await boxes("Esc" + key, 2); await choose(["o1"]); await h.key(key); await h.nap(60); const was = J(await h.doc()), n = await S.steps(); let mid, after;
			await S.grab(key === "s" ? "X" : "Y", 60, async () => { mid = J(await h.doc()); await S.esc(); after = J(await h.doc()); const g = await h.js(`__animator.gizmo()&&1`); await h.nap(30); h.check(`${key}: the handles stay`, g === 1, g); });
			const s = await sel(); h.check(`${key}: Escape puts the drag back`, mid !== was && after === was && J(await h.doc()) === was, [mid !== was, after === was]); h.check(`${key}: the choice stays, no step to undo`, s.layer === "o1" && await S.steps() === n, [s, await S.steps(), n]);
			await S.grab(key === "s" ? "X" : "Y", 60); h.check(`${key}: the next drag works`, J(await h.doc()) !== was); await S.esc(); h.check(`${key}: Escape without a drag clears the choice, as before`, (await sel()).layer === null);
		}
	});
	await attempt("a choice whose layers are gone", async () => {
		await boxes("Gone", 1); await h.press('[data-action="new-box"]'); await h.nap(100); const made = (await sel()).layer; await choose(["o1", made]); await h.key("Ctrl+z"); await h.nap(100); const there = (await h.doc()).layers.map((l) => l.id), c = await chosen();
		h.check("undo takes the new box out of the choice too", c.every((id) => there.includes(id)), [there, c]);
	});
};
