// Item 18: Ctrl+Shift+M goes from an arm or leg to the one on the other side, its keys to those there at the same times.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-view.cjs")(h), { attempt, fresh, K, select, sel, steps, newScene } = L, now = () => h.store("return s.selection"), go = async () => { await h.key("Ctrl+Shift+m"); await h.nap(60); return now(); };
	const R = "RightShoulder.rotation.", l = "LeftShoulder.rotation.";
	await attempt("parts", async () => {
		await fresh({}); const doc = J(await h.doc()), u = await steps(); for (const [a, b] of [["RightShoulder", "LeftShoulder"], ["RightHip", "LeftHip"]]) { await select(a); const x = await go(), y = await go(); h.check(`${a} and back`, x.layer === b && y.layer === a, [x, y]); }
		for (const m of ["Neck", "Root", "Body"]) { await select(m); const x = await go(); h.check(`${m}: stays`, x.layer === m, x); } await select(null); h.check("nothing selected: nothing", (await go()).layer === null); h.check("only the selection changed", J(await h.doc()) === doc && await steps() === u);
	});
	await attempt("keys", async () => {
		await fresh({ [R + "pitch"]: [K(0, 1), K(.5, 2), K(1, 3)], [R + "yaw"]: [K(.5, 4)], [l + "pitch"]: [K(0, 5), K(.5, 6)], "Neck.rotation.yaw": [K(0, 0)] });
		await select("RightShoulder", [{ id: R + "pitch", t: 0 }, { id: R + "pitch", t: .5 }, { id: R + "pitch", t: 1 }, { id: R + "yaw", t: .5 }]); const x = await go(); h.check("the keys there at the same times, no others", x.layer === "LeftShoulder" && J(x.keys.map((k) => [k.id, k.t]).sort()) === J([[l + "pitch", 0], [l + "pitch", .5]]), x); const y = await go(); h.check("back: the ones that have a twin", y.layer === "RightShoulder" && y.keys.length === 2 && y.keys.every((k) => k.id === R + "pitch"), y);
		await select("RightShoulder", [{ id: R + "yaw", t: .5 }]); const z = await go(); h.check("no key there: the part alone", z.layer === "LeftShoulder" && z.keys.length === 0, z); await select("Neck", [{ id: "Neck.rotation.yaw", t: 0 }]); const n = await go(); h.check("a middle part's keys stay", n.layer === "Neck" && n.keys.length === 1, n);
	});
	await attempt("a scene", async () => { await newScene("Sides"); await h.press('[data-action="new-box"]'); await h.nap(80); const a = await sel(); h.check("nothing happens", (await go()).layer === a); });
};
