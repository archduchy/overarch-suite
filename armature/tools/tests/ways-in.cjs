// 0.5.1: animated models made by Blender come in as .glb, .fbx and .blend, against what Blender itself says about every point: at rest and at moments of each animation.
module.exports = async (h) => {
	const W = require("./lib-ways.cjs")(h), { path } = h, { attempt } = W, GOOD = .004, versions = (process.env.R6T_BLENDER || "5.2,4.4").split(",");
	for (const v of versions) await attempt("Blender " + v, async () => {
		const dir = W.use(v), one = async (name, end, pick, moments, rest) => {
			await W.newScene(`${name} ${end} ${pick ?? ""}${v.replace(".", " ")}`.replace(/\s+/g, " ").trim()); const what = `Blender ${v}, ${name}.${end}${pick ? " " + pick : ""}`, no = await W.get(path.join(dir, `${name}.${end}`), pick);
			h.check(`${what}: comes in`, !no, no ?? await h.notice()); if (no) { await h.key("Enter"); await h.nap(100); return; }
			if (rest) { const r = W.compare(await W.drawn(0), rest); h.check(`${what}: at rest every point is where Blender has it`, r.worst < 1e-4, r); return; }
			const all = [], k = await W.keys(); for (const m of moments) all.push(W.compare(await W.drawn(m.t), m.points)); const moved = Math.max(...moments.map((m) => W.far(Object.values(m.points).flat(), Object.values(moments[0].points).flat())));
			h.check(`${what}: at ${moments.length} moments every point is where Blender has it`, k.keys > 3 && moved > .3 && all.every((r) => r.worst < GOOD), { k, moved: +moved.toFixed(2), worst: all.map((r) => r.worst), first: all.find((r) => r.worst >= GOOD) });
			h.check(`${what}: the animation starts at 0 and the scene is long enough`, k.first === 0 && k.length >= moments.at(-1).t - 1e-6 && k.last <= k.length + 1e-6, k);
		};
		const walker = W.said(dir, "walker"), crane = W.said(dir, "crane"), goal = W.said(dir, "goal"), takes = W.said(dir, "takes");
		for (const e of ["glb", "fbx", "blend"]) { for (const n of ["Bend", "Twist"]) await one("walker", e, n, walker.moves[n]); await one("walker", e, "None", null, walker.rest); }
		for (const e of ["glb", "fbx", "blend"]) await one("crane", e, null, crane.moves[""]);
		await one("goal", "blend", null, goal.moves[""]);
		for (const n of ["Open", "Close"]) await one("takes", "glb", n, takes.moves[n]);
	});
};
