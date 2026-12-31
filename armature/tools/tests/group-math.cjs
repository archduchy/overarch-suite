// Several things at once (1.2.0): the numbers behind it (shared/group.mjs), and that the fast way of writing (studio/group.js, writer) gives to the letter what the
// slow way gives: one thing after the other in the whole document.
module.exports = async (h) => {
	const S = require("./lib-several.cjs")(h), M = require("./lib-models.cjs"), G = require(h.path.resolve(__dirname, "../../app/out/shared/group.mjs")), { attempt, boxes, near, J } = S;
	const up = { b: "a", c: "b", d: "c", e: null, a: null, x: "y", y: "x" }, close = (a, b, e = 1e-9) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < e);
	h.check("a child of a chosen one is not moved itself", J(G.rootsOf(["b", "a", "e"], (id) => up[id])) === J(["a", "e"])); h.check("nor a grandchild, with the one between not chosen", J(G.rootsOf(["d", "b"], (id) => up[id])) === J(["b"])); h.check("a loop ends", G.rootsOf(["x"], (id) => up[id]).length === 1);
	h.check("the middle of the box, not of the points", close(G.middleOf([[0, 0, 0], [1, 0, 0], [10, 2, -4]]), [5, 1, -2]));
	const turn = G.turnOf([Math.SQRT1_2, 0, Math.SQRT1_2, 0]), at = G.turnedAbout({ p: [2, 0, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, [1, 0, 0], turn); h.check("a quarter turn about a point", close(at.p, [1, 0, -1]), at.p);
	h.check("undone gives the way back", close(G.product(G.undone([2, 1, 0, 0, 3, 0, 1, 0, 1]), [2, 1, 0, 0, 3, 0, 1, 0, 1]), [1, 0, 0, 0, 1, 0, 0, 0, 1])); h.check("squeezed flat has none", G.undone([0, 0, 0, 0, 1, 0, 0, 0, 1]) === null);
	const places = new Map([["a", { p: [0, 0, 0] }], ["b", { p: [4, 0, 0] }]]), mid = G.turningPoint(places, "middle"), own = G.turningPoint(places, "own"); h.check("Middle: all about one point; Each Own: each about its own", close(mid.of("b"), [2, 0, 0]) && close(own.of("b"), [4, 0, 0]) && close(own.at, [2, 0, 0]));
	h.check("an own point comes in at one place", close(G.turningPoint(places, "own", (id, c) => [c.p[0], -1, 0]).of("b"), [4, -1, 0]));
	h.check("one factor of a size handle", G.evenFactor([2, 1, 1], [1, 1, 1], "X") === 2 && Math.abs(G.evenFactor([2, 2, 2], [1, 1, 1], "XYZ") - 2) < 1e-9 && G.evenFactor([-5, 1, 1], [1, 1, 1], "X") === .01, [G.evenFactor([2, 1, 1], [1, 1, 1], "X"), G.evenFactor([-5, 1, 1], [1, 1, 1], "X")]);
	const sq = [[10, 10], [20, 10], [20, 20], [10, 20]]; h.check("a box takes what it touches", G.takes([15, 15, 30, 30], sq) && G.takes([0, 0, 40, 40], sq)); h.check("not what it only comes near", !G.takes([21, 0, 30, 30], sq) && !G.takes([16, 0, 30, 7], [[10, 5], [20, 15], [10, 15]])); h.check("nor what it lies wholly inside", !G.takes([12, 12, 18, 18], sq)); h.check("a point and nothing", G.takes([0, 0, 5, 5], [[2, 2]]) && !G.takes([0, 0, 5, 5], []));
	const doc = { layers: [{ id: "o1", parent: null }, { id: "o2", parent: { layer: "o1", part: "b1" } }, { id: "o3", parent: null }, { id: "o4", parent: { layer: "o1", part: "b1" } }] }, hung = G.hungAlike(doc, new Map([["o1", "o3"], ["o2", "o4"]])); h.check("copies hang from copies", hung.layers[3].parent.layer === "o3" && hung.layers[3].parent.part === "b1" && hung.layers[1].parent.layer === "o1"); h.check("nothing to change: the same document", G.hungAlike(doc, new Map([["o2", "o4"]])) === doc);
	await attempt("the fast way writes what the slow way writes", async () => {
		const ids = await boxes("Same", 5), K = (t, v) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
		await S.bring(S.file("Arm.glb", M.chain({ n: 3 }))); const m = (await h.doc()).layers.find((l) => l.kind === "model").id;
		await h.js(`__animator.store.apply(d=>{const s={...d.statics};delete s["o2.position.x"];return {...d,statics:s,tracks:{...d.tracks,"o2.position.x":${J([K(0, 0), K(.5, 2), K(1, -1)])}}}},"k")`); await h.js("__animator.store.setTime(.5)"); await h.nap(80);
		for (const auto of [false, true]) {
			await S.autoKey(auto);
			const r = await h.js(`(async()=>{const {app}=await import("./studio/app.js"),{writer}=await import("./studio/group.js"),P=app.severalParts,doc=app.store.doc,t=app.store.time,ids=${J([...ids, m])};
				const change=(d,id)=>{const i=ids.indexOf(id);d=P.setSceneTranslation(d,id,t,[i+.5,i*.25,-i]);return app.layerDefs(doc).find(l=>l.id===id).props.some(p=>p.id==="rotation")?app.setValue(d,id+".rotation.y",t,i*7+1):d};
				const fast=writer(doc,ids,t)(change); let slow=doc; for(const id of ids) slow=change(slow,id); slow=app.recorded(doc,slow,t);
				const sort=(o)=>Object.fromEntries(Object.entries(o).sort(([a],[b])=>a<b?-1:1)), text=(d)=>JSON.stringify({...d,tracks:sort(d.tracks),statics:sort(d.statics)});
				return {same:text(fast)===text(slow),file:app.serializeScene(fast)===app.serializeScene(slow),changed:fast!==doc,none:writer(doc,ids,t)((d)=>d)===doc,keys:Object.keys(fast.tracks).length}})()`);
			h.check(`Auto Key ${auto ? "on" : "off"}: the same document and the same file`, r.same && r.file && r.changed, r); h.check(`Auto Key ${auto ? "on" : "off"}: nothing changed gives the same document back`, r.none);
		}
		await S.autoKey(false);
	});
};
