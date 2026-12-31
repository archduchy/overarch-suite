// dragging a hand or foot of an R6 character. The arm or leg turns at its joint to point there; one undo step, ordinary keys, the torso stays.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-pull.cjs")(h), { attempt, fresh, K, V, dots, dot, cf, steps, eye, drag, under, world, select, autoKey } = L, { sub, unit, between, turned } = V;
	const LIMBS = { RightShoulder: ["Right Arm", [-.5, .5, 0]], LeftShoulder: ["Left Arm", [.5, .5, 0]], RightHip: ["Right Leg", [.5, 1, 0]], LeftHip: ["Left Leg", [-.5, 1, 0]] }, ALL = ["Head", "Torso", "Right Arm", "Left Arm", "Right Leg", "Left Leg"];
	const joint = async (id) => world(await cf(LIMBS[id][0]), LIMBS[id][1]), hand = async (id) => world(await cf(LIMBS[id][0]), [0, -1, 0]), others = async (id) => J(await h.js(`${J(ALL.filter((p) => p !== LIMBS[id][0]))}.map(p=>__animator.partCF(p))`));
	const at = (t) => h.store(`s.setTime(${t})`), sel = () => h.store("return s.selection.layer"), rot = (l, a, t) => Object.fromEntries(["pitch", "yaw", "roll"].map((c, i) => [`${l}.rotation.${c}`, [K(t ?? 0, a[i])]]));
	/**
	 * Pull `id` by these pixels. `off`: degrees between where the limb points and where it should: the place under the pointer at the hand's depth. Farther out than the
	 * limb reaches that place slides along the line of sight, so there: degrees out of the plane of that line and the joint, and `miss`, by how much more than it must
	 * the hand lies beside the line, in lengths of the limb.
	 */
	const points = async (id, px, o) => { const j = await joint(id), h0 = await hand(id), was = await cf(LIMBS[id][0]), rest = await others(id), r = await drag(id, px, o), w = await under(...r.at, h0), now = await hand(id), is = await cf(LIMBS[id][0]), aim = L.aimed(j, h0, w, unit(sub(w, (await h.js("__animator.camera.values().position")))), now); return { ...aim, moved: V.len(sub(await joint(id), j)), still: await others(id) === rest, turn: turned(was.r, is.r), least: between(sub(h0, j), sub(now, j)) }; };
	const good = (r) => r.off < .01 && r.miss < .06 && r.moved < 1e-6 && r.still;

	await attempt("a hand and a foot", async () => {
		await fresh({}); const d = await dots(); h.check("four dots: hands and feet", J(d.map((x) => x.id).sort()) === J(Object.keys(LIMBS).sort()), d); await h.shot("four");
		for (const [id, px] of [["RightShoulder", [[70, -60]]], ["LeftShoulder", [[-60, -90]]], ["RightHip", [[40, -30]]], ["LeftHip", [[-50, -20]]]]) {
			const u = await steps(), r = await points(id, px), doc = await h.doc(); h.check(`${id}: points at the pointer, everything else stays`, good(r) && r.least > 5, r); h.check(`${id}: by the straightest turn: the end alone went round, no twist`, Math.abs(r.turn - r.least) < .02 || r.turn < r.least + 3, r);
			h.check(`${id}: one undo step, selected, only its turn has keys or values`, await steps() - u === 1 && await sel() === id && Object.keys(doc.tracks).every((k) => !doc.tracks[k].length || Object.keys(LIMBS).some((l) => k.startsWith(`${l}.rotation.`))), [await steps() - u, await sel(), Object.keys(doc.tracks)]);
		}
		const before = J((await h.doc()).tracks); await h.store("s.undo()"); await h.store("s.redo()"); h.check("undo and redo bring the same", J((await h.doc()).tracks) === before);
	});
	await attempt("the straightest turn", async () => {
		await fresh({}); const was = await cf("Right Arm"), j = await joint("RightShoulder"), a = await hand("RightShoulder"); await drag("RightShoulder", [[90, -20]]); const is = await cf("Right Arm"), b = await hand("RightShoulder");
		h.check("the arm turned exactly as far as its hand went round", Math.abs(turned(was.r, is.r) - between(sub(a, j), sub(b, j))) < .001, [turned(was.r, is.r), between(sub(a, j), sub(b, j))]);
		await fresh({}); await drag("RightShoulder", [[40, -150], [-60, -20], [90, -20]], { n: 25 }); const far = await cf("Right Arm"); h.check("a long way round ends in the same pose", turned(is.r, far.r) < .01, turned(is.r, far.r));
	});
	await attempt("a press, and small moves", async () => {
		await fresh({}); const doc = J(await h.doc()), u = await steps(); await drag("RightShoulder", []); h.check("a press alone selects the arm and changes nothing", await sel() === "RightShoulder" && await steps() === u && J(await h.doc()) === doc, [await sel(), await steps() - u]);
		const g = await dot("LeftHip"); await h.mouse("mouseMoved", g.x, g.y); await h.nap(60); h.check("the pointer over a dot: a hand, and a word", J(await h.js(`(()=>{const c=document.querySelector("#viewport canvas");return [c.style.cursor,c.title]})()`)) === '["grab","Drag: the left leg follows"]', await h.js(`document.querySelector("#viewport canvas").title`));
		await h.mouse("mouseMoved", g.x + 40, g.y + 30); await h.nap(60); h.check("beside it, neither", J(await h.js(`(()=>{const c=document.querySelector("#viewport canvas");return [c.style.cursor,c.title]})()`)) === '["",""]');
	});
	await attempt("the rings and arrows", async () => {
		for (const mode of ["r", "g"]) { await fresh({}); await select("RightShoulder"); await h.key(mode); await h.nap(100); const m = await h.js("__animator.gizmo().mode"); for (const a of ["X", "Y", "Z"]) { const u = await steps(), g = await h.js(`__animator.gizmoHandle("${a}")`); await L.pull(a, 30); h.check(`${m} ${a} still works beside the dots`, await steps() - u === 1 && /^(rotate|move)/.test(await h.store("return s.undoLabel?.()??'move'")), g); } }
	});
	await attempt("turned, moved, slid", async () => {
		const body = { ...rot("Root", [20, 130, 35]), "Body.Lift": [K(0, 1.5)], "Body.Forward": [K(0, -2)], "Body.Side": [K(0, 1)] };
		for (const [name, tracks] of [["a turned and moved body", body], ["an arm with a slide", { ...body, "RightShoulder.slide.forward": [K(0, .4)], "RightShoulder.slide.up": [K(0, .3)], "RightShoulder.slide.out": [K(0, .5)], ...rot("RightShoulder", [80, 20, -30]) }], ["a left leg with a slide", { "LeftHip.slide.forward": [K(0, .4)], "LeftHip.slide.out": [K(0, .5)], ...rot("LeftHip", [-50, 10, 15]) }]]) {
			const id = name.includes("leg") ? "LeftHip" : "RightShoulder"; await fresh(tracks); await select(id);
			for (const [side, p] of [["front", [0, 4, -12]], ["behind", [0, 4, 12]], ["the left", [-12, 3, 0]], ["the right", [12, 3, 1]], ["above", [1, 15, 1]], ["below", [2, -8, -4]]]) { await eye(p); await h.nap(40); const j = await joint(id), r = { ...await points(id, [[35, -25]]) }; h.check(`${name}, seen from ${side}`, r.off < .05 && r.miss < .06 && r.moved < 1e-6 && r.still && V.len(sub(await joint(id), j)) < 1e-6, r); }
			await eye([0, 4, -12]);
		}
	});
	await attempt("another time", async () => {
		await fresh({ ...Object.fromEntries(Object.entries(rot("RightShoulder", [0, 0, 0])).map(([k, v]) => [k, [...v, K(1, 60)]])) }); await autoKey(true); await at(.5); await h.nap(60); const r = await points("RightShoulder", [[60, -40]]), t = await L.track(L.P); h.check("between two keys: it points there, with a key at that time", good(r) && J(t.map((k) => k.t)) === "[0,0.5,1]", [r, t.map((k) => k.t)]);
		await h.key(" "); await h.nap(250); h.check("no dots while it plays", (await dots()).length === 0 && await h.js("__animator.commands.playing()")); await h.key(" "); await h.nap(80); h.check("back when it stops", (await dots()).length > 0);
	});
	await attempt("Auto Key off", async () => {
		const keyed = Object.fromEntries(Object.entries(rot("RightShoulder", [0, 0, 0])).map(([k, v]) => [k, [...v, K(1, 40)]])); await fresh(keyed); await autoKey(false); await at(.5); await h.nap(60); let doc = J(await h.doc()), u = await steps(); await drag("RightShoulder", [[60, -40]]);
		h.check("between keys nothing changes, and it is said", J(await h.doc()) === doc && await steps() === u && /^Not changed: .*Auto Key is off/.test(await h.notice() || ""), [await steps() - u, await h.notice()]);
		await at(1); await h.nap(60); u = await steps(); const r = await points("RightShoulder", [[60, -40]]), t = await L.track(L.P); h.check("on a key that key changes and no other is made", good(r) && t.length === 2 && await steps() - u === 1, [r, t.length]);
		u = await steps(); await drag("LeftHip", [[-40, -30]]); const d = await h.doc(); h.check("a leg without keys takes the pose, without a key", !(d.tracks["LeftHip.rotation.pitch"]?.length) && Object.keys(d.statics).some((k) => k.startsWith("LeftHip.rotation")) && await steps() - u === 1, d.statics); await autoKey(true);
	});
	await attempt("ends early", async () => {
		await fresh({}); const first = J(await h.doc()); let r = await drag("RightShoulder", [[60, -40]], { hold: true }); const mid = J((await h.doc()).statics) + J((await h.doc()).tracks); await h.key("Escape"); await h.mouse("mouseMoved", r.at[0] + 20, r.at[1], { down: true }); await h.nap(40); const on = J((await h.doc()).statics) + J((await h.doc()).tracks); await h.mouse("mouseReleased", r.at[0] + 20, r.at[1]); await h.nap(60);
		h.check("Escape puts the limb back and ends the drag, the choice stays (1.2.0; before, it deselected and the drag went on)", on !== mid && J(await h.doc()) === first && await sel() === "RightShoulder" && await steps() === 0, [on !== mid, J(await h.doc()) === first, await sel(), await steps()]);
		await fresh({}); r = await drag("RightShoulder", [[60, -40]], { hold: true }); const kept = J(await cf("Right Arm")); await h.js(`window.dispatchEvent(new PointerEvent("pointercancel"))`); await h.mouse("mouseMoved", r.at[0] + 50, r.at[1] + 50, { down: true }); await h.nap(40); h.check("a lost pointer ends it, and what was done stays", J(await cf("Right Arm")) === kept && await steps() === 1); await h.mouse("mouseReleased", r.at[0], r.at[1]); await h.nap(40);
		await fresh({}); const was = J(await cf("Right Arm")); r = await drag("RightShoulder", [[60, -40]], { hold: true }); await h.key("Ctrl+z"); await h.mouse("mouseMoved", r.at[0] + 50, r.at[1] + 50, { down: true }); await h.nap(40); h.check("undo in the middle ends it, and all of it is gone", J(await cf("Right Arm")) === was); await h.mouse("mouseReleased", r.at[0], r.at[1]); await h.nap(40); h.check("and a click afterwards works again", await (async () => { const p = await h.js(`__animator.screenOf("Head")`); await h.click(...p); return await sel(); })() === "Neck", await sel());
	});
	await attempt("through the shoulder, in small steps", async () => {
		await fresh({}); await select("RightShoulder"); await h.key("r"); const s = await h.js(`__animator.gizmo()&&1`), d = await dot("RightShoulder"), j = await joint("RightShoulder"), px = await h.js(`(()=>{const p=${J(j)};const a=__animator.studio.pulls.dots().find(x=>x.id==="RightShoulder");return a&&1})()`);
		// straight up through the joint and out of reach above it, and back beside it
		let last = null, most = 0, where = 0, k = 0; const path = [[0, -260], [3, 0], [120, -130], [-120, -128], [0, 0]]; const seen = [];
		await drag("RightShoulder", path, { n: 130, each: async () => { const c = await cf("Right Arm"); if (last) { const a = turned(last.r, c.r); seen.push(a); if (a > most) { most = a; where = k; } } last = c; k++; } });
		h.check("the arm never turns more than 15 degrees for 2 points of the screen", most < 15 && k === 650 && s === 1 && px === 1, { most, where, k }); const end = await cf("Right Arm"), h1 = await dot("RightShoulder"); h.check("back at the start it hangs as it did", Math.hypot(h1.x - d.x, h1.y - d.y) < 1, [h1, d, end.r]);
	});
	await attempt("what can't be seen", async () => {
		await fresh({}); await eye([12, 3, 0]); await h.nap(60); const ids = (await dots()).map((x) => x.id); h.check("from the side the far hand and foot have no dot", ids.length === 2, ids); const far = ["RightShoulder", "LeftShoulder"].find((x) => !ids.includes(x)); await select(far); await h.nap(60); h.check("until that arm is selected", !!await dot(far)); await eye([0, 4, -12]);
		await eye([0, 40, -300]); await h.nap(60); await select(null); await h.nap(40); h.check("nor has a figure that is tiny on the screen", (await dots()).length === 0, await dots()); await eye([0, 4, -12]);
	});
};
