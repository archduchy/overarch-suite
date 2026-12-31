// Pictures of what several chosen things look like (1.2.0), in both themes: the shared handle, the box while it is drawn, "4 selected", Turn round, the box in 2D, a
// character, and the bar in a narrow window. Run it through tools/look/locked.sh, then have the pictures judged.
module.exports = async (h) => {
	const S = require("../tests/lib-several.cjs")(h), D = require("../tests/lib-draw.cjs")(h), J = JSON.stringify, was = h.win.getContentSize();
	for (const theme of ["dark", "light"]) await S.attempt(theme, async () => {
		await h.js(`Look.theme(${J(theme)})`); await h.nap(700); const shot = async (n) => { await h.nap(400); await h.shot(`${theme}-${n}`); }, ids = await S.boxes("Look " + theme, 9);
		await S.choose(ids.slice(0, 4), "o1"); await h.key("r"); await shot("1-turn"); await h.key("s"); await shot("2-size"); await h.key("p"); await h.press('[data-turn-round="own"]'); await shot("3-own"); await h.press('[data-turn-round="middle"]');
		const p = await h.js(`__animator.screenOf("o9")`), q = await h.js(`__animator.screenOf("o4")`); await h.drag([p[0] - 70, p[1] - 70], [q[0], q[1]], { mods: "Shift", steps: 8, during: () => shot("4-box") });
		h.win.setContentSize(1000, 620); await h.nap(500); await shot("5-narrow"); h.win.setContentSize(...was); await h.nap(500);
		await D.project("Flat " + theme, 400, 300); await D.bring(D.pic("a.png", D.plain(40, 40, D.R)), D.pic("b.png", D.plain(40, 40, D.G)), D.pic("c.png", D.plain(40, 40, D.U))); const l = (await h.doc()).layers.map((x) => x.id), o = {}; [[100, 100], [200, 100], [300, 200]].forEach(([x, y], i) => { o[`${l[i]}.position.x`] = x; o[`${l[i]}.position.y`] = y; });
		await D.statics(o); await D.zoom(100); await S.choose(l.slice(0, 2)); await shot("6-flat"); await S.fresh(); await S.choose(["RightShoulder", "LeftShoulder"]); await shot("7-arms");
	});
};
