// 0.9.1: Claude's op "pull" on bones that all lie on one spot, and how much work one call may ask for.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-pull.cjs")(h), M = require("./lib-models.cjs"), { attempt, newScene } = L, { fs, path } = h, { pathToFileURL } = require("node:url");
	const call = async (tool, a) => { const r = await h.mcp(tool, a); let v = null; try { v = JSON.parse(r.text); } catch { } return { err: r.isError ? r.text.slice(0, 400) : null, v }; }, read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
	/** A scene of Claude's with a chain of bones in it, at these places from each other. */
	const chain = async (name, places) => {
		await newScene(`Own ${name}`); await L.bring(L.file(`${name}.glb`, M.chain({ n: places.length, len: 1.5, side: .2, edit: (j) => { places.forEach((p, i) => { j.nodes[i].translation = p; }); j.nodes[places.length].translation = places.at(-1); return j; } }))); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(200);
		const asset = read(path.join(L.dir, `Own ${name}`, `Own ${name}.r6scene`)).layers[0].asset, p = (await call("new_scene", { name, length: 10 })).v.path, a = await call("edit_animation", { path: p, ops: [{ op: "addLayer", kind: "model", asset, name: "Chain" }] }); if (a.err) throw new Error(a.err); return p;
	};
	await attempt("bones without length", async () => {
		const p = await chain("Flat", [[0, 1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]), was = fs.readFileSync(p, "utf8");
		for (const bones of [2, 3]) { const r = await call("edit_animation", { path: p, ops: [{ op: "pull", layer: "m1_b2", t: 0, to: [3, 3, 0], bones }] }); h.check(`${bones} of them: refused with a sentence, nothing written`, /no length, so there is no end to pull/.test(r.err) && fs.readFileSync(p, "utf8") === was, r.err ?? r.v?.warnings); }
		const P = await import(pathToFileURL(path.join(process.env.R6T_APP, "out/shared/pull.mjs")).href); for (const n of [2, 3, 6]) { let e = null, r = null; try { const q = P.pulling(Array.from({ length: n + 1 }, () => [1, 2, 3]), [0, 0, 1]); r = [q.to([5, 5, 5]), q.once([0, 9, 0])]; } catch (x) { e = x.message; } h.check(`${n} in the window: nothing turns, no error`, !e && r.every((x) => x.turns.length === n && x.turns.every((t) => Math.abs(t[0]) === 1)), e ?? J(r)); }
	});
	await attempt("the work of one call", async () => {
		const P = await import(pathToFileURL(path.join(process.env.R6T_APP, "out/shared/pull.mjs")).href), pts = Array.from({ length: 301 }, (_, i) => [Math.sin(i) * .3, i * .1, Math.cos(i * 1.3) * .3]), ms = Array.from({ length: 5 }, () => { const t = performance.now(); P.pulling(pts, [0, 0, 1]).once([4, 12, 3]); return performance.now() - t; }).sort((a, b) => a - b); h.check("one pull of 300 bones is set up quickly", ms[2] < 90, J(ms.map(Math.round)));
		const a = (await call("new_animation", { name: "Many", length: 60 })).v.path; let t = performance.now(), r = await call("edit_animation", { path: a, ops: Array.from({ length: 3500 }, (_, i) => ({ op: "pull", layer: "RightShoulder", t: i / 60, to: [4, 5 + Math.sin(i), -3] })) }); const took = performance.now() - t; h.check("3,500 pulls of an arm in one call", !r.err && read(a).tracks["RightShoulder.rotation.pitch"].length === 3500 && took < 9000, r.err ?? Math.round(took));
		const p = await chain("Long", Array.from({ length: 100 }, (_, i) => [Math.sin(i) * .3, .1, Math.cos(i * 1.3) * .3])), pulls = (n) => Array.from({ length: n }, (_, i) => ({ op: "pull", layer: "m1_b99", t: i % 600 / 60, to: [i % 2 ? 2 : -2, 4 + i % 5, 1], bones: 100 })), was = fs.readFileSync(p, "utf8");
		t = performance.now(); r = await call("edit_animation", { path: p, ops: pulls(1200) }); h.check("1,200 pulls of 100 bones: refused in words, nothing written", /too much work at once: send fewer of them in one call/.test(r.err) && /ops\[\d+\]|op \d+|#\d+/.test(r.err) && fs.readFileSync(p, "utf8") === was, J([r.err, Math.round(performance.now() - t)]));
		r = await call("edit_animation", { path: p, ops: pulls(20) }); h.check("20 of them go through", !r.err && read(p).tracks["m1_b0.rotation.x"].length === 20, r.err);
	});
};
