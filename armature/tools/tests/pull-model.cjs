// 0.9.0: dragging the end of a chain of a model's bones: it comes to the pointer, bones keep their lengths, the bend can be steered and the number of bones changed.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-pull.cjs")(h), M = require("./lib-models.cjs"), { attempt, V, dots, dot, steps, eye, drag, under, select, autoKey, newScene, bring, file, at, statics } = L, { sub, len } = V;
	/** An arm: upper arm, lower arm, a short hand; the elbow a little to the front. */
	const arm = (edit = (j) => j) => M.chain({ n: 3, len: 1.5, side: .2, edit: (j) => { j.nodes[1].translation = [0, 1.6, .25]; j.nodes[2].translation = [0, 1.5, -.25]; j.nodes[2].children = [4]; return edit(j) ?? j; } });
	const places = async (n) => { const p = []; for (let i = 0; i < n; i++) p.push(await at(`m1_b${i}`)); return p; }, lengths = (p) => p.slice(1).map((x, i) => len(sub(x, p[i]))), same = (a, b, e = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < e);
	const sel = () => h.store("return s.selection.layer"), tracked = async () => { const d = await h.doc(); return Object.keys(d.tracks).filter((k) => d.tracks[k].length).sort(); }, turnsOf = (m, ...b) => b.flatMap((i) => ["x", "y", "z"].map((c) => `${m}_b${i}.rotation.${c}`)).sort(), turns = (...b) => turnsOf("m1", ...b);
	const scene = async (name, glb) => { await newScene(name); await bring(file(`${name}.glb`, glb)); await eye([1, 3, -12], [0, 2, 0]); await autoKey(true); await select("m1"); await h.nap(80); };
	/** Drag the dot of bone i; how far the end is from the point under the pointer. */
	const go = async (i, px, o) => { const id = `end:m1_b${i}`, h0 = (await dot(id)).end, r = await drag(id, px, o), w = await under(...r.at, h0), now = (await dot(id)).end; return { miss: len(sub(now, w)), w, now }; };

	await attempt("an arm of two long bones", async () => {
		await scene("Arm", arm()); const d = await dots(); h.check("one dot, where the hand begins, and no diamond", J(d.map((x) => x.id)) === '["end:m1_b1"]' && len(sub(d[0].end, await at("m1_b2"))) < 1e-6, d);
		const was = await places(3), u = await steps(), r = await go(1, [[60, 50]]), is = await places(3); await h.shot("arm");
		h.check("the hand comes under the pointer", r.miss < .03, r); h.check("the shoulder stays and the bones keep their lengths", len(sub(is[0], was[0])) < 1e-9 && same(lengths(is), lengths(was)), [lengths(was), lengths(is)]);
		h.check("one undo step, the bone selected, keys on the two bones' turns only", await steps() - u === 1 && await sel() === "m1_b1" && J(await tracked()) === J(turns(0, 1)), [await steps() - u, await sel(), await tracked()]);
		const doc = J((await h.doc()).tracks); await h.store("s.undo()"); h.check("undo brings the old pose", same((await places(3)).flat(), was.flat())); await h.store("s.redo()"); h.check("redo the new one", J((await h.doc()).tracks) === doc && same((await places(3)).flat(), is.flat()));
		const a = await go(1, [[-90, 10], [40, 60], [0, 0]], { n: 20 }), back = await places(3); h.check("a long way round and back ends in the same pose", len(sub(back[2], is[2])) < 1e-3 && len(sub(back[1], is[1])) < .02, [a.miss, back, is]);
	});
	await attempt("out of reach and through the shoulder", async () => {
		await scene("Reach", arm()); const was = await places(3), whole = lengths(was).reduce((a, b) => a + b, 0); let r = await go(1, [[400, -40]], { n: 60 }), is = await places(3), v = sub(is[2], is[0]), w = sub(r.w, is[0]);
		h.check("far away the arm is straight and points there", len(v) > whole * .995 && same(lengths(is), lengths(was)) && V.between(v, w) < 1 + 1e-9 * len(w) || len(v) > whole * .995 && Math.abs(90 - V.between(v, V.unit(V.cross(w, V.sub(r.w, await h.js("__animator.camera.values().position")))))) < .05, [len(v), whole, V.between(v, w)]);
		await scene("Through", arm()); const d = await dot("end:m1_b1"), p = await h.js(`__animator.screenOf("m1_b0")`), x = p[0] - d.x, y = p[1] - d.y; let last = null, most = 0, where = 0, k = 0, bad = 0, stretch = 0; const l0 = lengths(await places(3));
		await drag("end:m1_b1", [[x, y], [x * 2, y * 2 + 60], [x + 80, y], [x, y - 200], [0, 0]], { n: 100, each: async () => { const q = await places(3); if (!q.flat().every(Number.isFinite)) bad++; stretch = Math.max(stretch, ...lengths(q).map((a, i) => Math.abs(a - l0[i]))); if (last) for (const [i, j] of [[0, 1], [1, 2]]) { const a = V.between(sub(q[j], q[i]), sub(last[j], last[i])); if (a > most) { most = a; where = k; } } last = q; k++; } });
		h.check("no bone turns more than 25 degrees between two small steps, none stretches", k === 500 && bad === 0 && most < 25 && stretch < 1e-6, { most, where, k, bad, stretch });
	});
	await attempt("steering the bend", async () => {
		await scene("Steer", arm()); await go(1, [[50, 60]]); await h.nap(60); const ids = (await dots()).map((x) => x.id); h.check("with the bone selected there is a diamond", ids.includes("bend:m1_b1"), ids);
		const was = await places(3), u = await steps(); await drag("bend:m1_b1", [[-70, 30]], { n: 20 }); const is = await places(3); await h.shot("steer");
		h.check("the elbow goes round, shoulder and hand stay", len(sub(is[1], was[1])) > .05 && len(sub(is[0], was[0])) < 1e-9 && len(sub(is[2], was[2])) < 1e-5 && same(lengths(is), lengths(was)), [was, is]); h.check("one undo step", await steps() - u === 1, await steps() - u);
	});
	await attempt("how many bones bend", async () => {
		await scene("Chain", M.chain({ n: 5, len: .8, side: .15 })); await select("m1_b4"); await h.nap(80); let was = await places(5); await go(4, [[40, 50]]); h.check("a tail bends all of its bones", J(await tracked()) === J(turns(0, 1, 2, 3, 4)) && same(lengths(await places(5)), lengths(was)), await tracked());
		const field = () => h.js(`document.querySelector('[data-scene="pull"]')?.textContent??null`); h.check("the panel says how many", (await field())?.trim() === "5", await field()); await h.store("s.undo()");
		await h.js(`__animator.studio.pulls.setCount(__animator.store.doc.layers.find(l=>l.id==="m1"),4,2)`); await h.nap(80); h.check("set to 2", (await field())?.trim() === "2" || (await select("m1"), await select("m1_b4"), await h.nap(60), (await field())?.trim() === "2"), await field());
		was = await places(5); const r = await go(4, [[25, 25]]), is = await places(5); h.check("then only the last two bend", J(await tracked()) === J(turns(3, 4)) && same(is.slice(0, 4).flat(), was.slice(0, 4).flat()) && r.miss < .05, [await tracked(), r]);
		h.check("the number is no part of the file", !/pull/.test(J(await h.doc())) && /2/.test(await h.js(`localStorage.getItem("r6anim.pull")`)), await h.js(`localStorage.getItem("r6anim.pull")`));
	});
	await attempt("a turned, stretched and hung model", async () => {
		await scene("Placed", arm()); await eye([1, 4, -22], [0, 3, 0]); for (const [name, o] of [["turned and moved", { "m1.rotation.x": 25, "m1.rotation.y": 130, "m1.rotation.z": -40, "m1.position.x": 1, "m1.position.y": 1.5 }], ["at twice its size", { "m1.scale.x": 2, "m1.scale.y": 2, "m1.scale.z": 2 }], ["stretched", { "m1.scale.x": 1.5, "m1.scale.y": .8, "m1.scale.z": 1 }]]) {
			await statics(o); await select("m1"); await h.nap(80); const j = await at("m1_b0"), r = await go(1, [[35, 40]]); h.check(`${name}: the hand comes under the pointer`, r.miss < .06 && len(sub(await at("m1_b0"), j)) < 1e-6, r); await h.store("s.undo()");
		}
	});
	await attempt("hung on a bone of another model, at another time", async () => {
		await scene("Hung", M.chain({ n: 3, len: 1.2, side: .3 })); await bring(file("Hand.glb", arm())); await statics({ "m1_b1.rotation.z": 35, "m1_b1.rotation.x": -20, "m1.rotation.y": 60, "m1.position.x": .5 });
		await h.store(`s.apply(d=>({...d,layers:d.layers.map(l=>l.id==="m2"?{...l,parent:{layer:"m1",part:"b2"}}:l),statics:{...d.statics,"m2.position.x":.4,"m2.position.y":.3,"m2.rotation.z":-50,"m2.scale.x":1.4,"m2.scale.y":1.4,"m2.scale.z":1.4}}),"k")`); await eye([2, 5, -18], [0, 3, 0]); await select("m2"); await h.nap(120);
		const own = async () => [await at("m2_b0"), await at("m2_b1"), await at("m2_b2")], pull2 = async (px, o) => { const id = "end:m2_b1", h0 = (await dot(id)).end, r = await drag(id, px, o), w = await under(...r.at, h0), now = (await dot(id)).end; return len(sub(now, w)); }, first = J((await h.doc()).statics), was = await own(), other = await places(3);
		await h.store("s.setTime(0)"); let miss = await pull2([[-30, 45]]), is = await own(); h.check("the hand comes under the pointer, the shoulder and the other model stay", miss < .05 && len(sub(is[0], was[0])) < 1e-6 && same(lengths(is), lengths(was)) && same((await places(3)).flat(), other.flat()), [miss, was, is]);
		await h.store("s.setTime(1)"); await h.nap(80); await pull2([[50, -20]]); await h.store("s.setTime(.5)"); await h.nap(80); const mid = await own(); miss = await pull2([[-20, -30]]); is = await own(); const t = (await h.doc()).tracks; h.check("between two poses: it follows from the pose there, with keys at that time only", miss < .05 && len(sub(is[0], mid[0])) < 1e-6 && turnsOf("m2", 0, 1).every((k) => J(t[k].map((x) => x.t)) === "[0,0.5,1]") && !Object.keys(t).some((k) => k.startsWith("m1") && t[k].length), [miss, Object.keys(t)]); h.check("nothing else of the scene changed", J((await h.doc()).statics) === first, [first, (await h.doc()).statics]);
		await h.key(" "); await h.nap(250); h.check("no dots while it plays", (await dots()).length === 0); await h.key(" "); await h.nap(80);
	});
	await attempt("a click on a dot", async () => {
		await scene("Click", arm()); let d = await dot("end:m1_b1"); const doc = J((await h.doc()).statics); await h.click(d.x, d.y); await h.nap(80); h.check("takes the bone whose joint is there, as it did without the dot", await sel() === "m1_b2", await sel()); await select("m1_b0"); await h.nap(60);
		d = await dot("end:m1_b0"); await h.click(d.x, d.y); await h.nap(80); h.check("the next joint of a selected bone", await sel() === "m1_b1", await sel()); h.check("nothing moved", J((await h.doc()).statics) === doc && (await tracked()).length === 0);
		const face = () => h.js(`(()=>{const c=document.querySelector("#viewport canvas");return[c.style.cursor,c.title]})()`); await select("m1_b1"); await h.nap(80); d = await dot("end:m1_b1"); await h.mouse("mouseMoved", d.x, d.y); await h.nap(80); const on = await face();
		await h.store("s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(120); h.check("a dot that goes away takes its cursor and its words with it", on[0] === "grab" && on[1] !== "" && J(await face()) === J(["", ""]), [on, await face()]);
		await select("m1_b1"); await h.nap(60); await go(1, [[40, 30]]); h.check("a drag keeps its own bone selected", await sel() === "m1_b1", await sel());
	});
	await attempt("from any side", async () => {
		await scene("Sides", arm()); await go(1, [[30, 30]]); for (const [side, p] of [["behind", [0, 3, 12]], ["the left", [-12, 2, 0]], ["above", [1, 15, 1]], ["below", [2, -10, -3]]]) { await eye(p, [0, 1.5, 0]); await h.nap(80); const j = await at("m1_b0"), l = lengths(await places(3)), d = await dot("end:m1_b1"), c = await h.js(`__animator.screenOf("m1_b0")`), k = [(c[0] - d.x) * .3 + 8, (c[1] - d.y) * .3 + 8], r = await go(1, [k]); h.check(`seen from ${side}`, r.miss < .05 && len(sub(await at("m1_b0"), j)) < 1e-6 && same(lengths(await places(3)), l), r); }
	});
	await attempt("Auto Key off", async () => {
		await scene("Off", arm()); await autoKey(false); let u = await steps(); await go(1, [[40, 50]]); let d = await h.doc(); h.check("without keys the pose is taken, without a key", (await tracked()).length === 0 && turns(0, 1).some((k) => d.statics[k]) && await steps() - u === 1, d.statics);
		await autoKey(true); await go(1, [[10, 10]]); await autoKey(false); await h.store("s.setTime(.5)"); await h.nap(80); const doc = J(await h.doc()); u = await steps(); await go(1, [[-40, 30]]); h.check("with keys but none here nothing changes, and it is said", J(await h.doc()) === doc && await steps() === u && /^Not changed: .*Auto Key is off/.test(await h.notice() || ""), [await steps() - u, await h.notice()]);
		// one bone of the chain has keys, the other none: all or nothing
		await h.store(`s.apply(d=>({...d,tracks:Object.fromEntries(Object.entries(d.tracks).filter(([k])=>!k.startsWith("m1_b0")))}),"k")`); await h.nap(60); const half = J(await h.doc()); await go(1, [[-40, 30]]); h.check("never half a chain", J(await h.doc()) === half); await autoKey(true);
	});
	await attempt("another model or none", async () => {
		await scene("Two", arm()); await select(null); await h.nap(80); h.check("nothing selected, no dots", (await dots()).length === 0); await h.store(`s.apply(d=>({...d,layers:d.layers.map(l=>l.id==="m1"?{...l,visible:false}:l)}),"k")`); await select("m1"); await h.nap(80); h.check("a hidden model has none", (await dots()).length === 0, await dots());
	});
};
