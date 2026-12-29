// 0.6.2, after the review: what a .blend holds that can't come in is said, smoke from a linked file writes nothing, and skeletons that share one animation.
module.exports = async (h) => {
	const W = require("./lib-ways.cjs")(h), { path, fs } = h, { attempt } = W, dir = W.use(process.env.R6T_ODD || "5.2");
	const all = (d) => JSON.stringify(fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = path.join(e.parentPath, e.name), s = fs.statSync(p); return [p, s.size, s.mtimeMs]; }).sort());
	await attempt("what can't come in is said", async () => { // 0.6.2, after the review
		const C = require(path.join(process.env.R6T_APP, "out/main/blender.cjs")).converter({ home: () => path.join(W.src, "straight") });
		/** What moves in a .glb: "node.property" → the furthest it gets from where it starts. */
		const moving = (b) => { const n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(28 + n), out = {}; for (const a of j.animations ?? []) for (const c of a.channels) { const x = j.accessors[a.samplers[c.sampler].output], v = j.bufferViews[x.bufferView], w = { VEC3: 3, VEC4: 4 }[x.type], o = (v.byteOffset ?? 0) + (x.byteOffset ?? 0); let m = 0; for (let i = w; i < x.count * w; i++) m = Math.max(m, Math.abs(bin.readFloatLE(o + 4 * i) - bin.readFloatLE(o + 4 * (i % w)))); if (m > 1e-3) out[`${j.nodes[c.target.node].name}.${c.target.path}`] = +m.toFixed(2); } return out; };
		const SURFACE = /movement of its surfaces/, SMOKE = /smoke or liquid was left out/;
		for (const [n, want] of [["wave", SURFACE], ["hook", SURFACE], ["swells", SURFACE], ["cloth", SURFACE], ["smoke", SMOKE], ["smooth", null], ["walker", null], ["both", /other animations/]]) { const r = await C.convert(path.join(dir, n + ".blend")).catch((e) => e), said = r.notes?.join("; "); h.check(`${n}.blend: ${want ? "what is left out is said" : "nothing is left out, and nothing is said"}`, !!r.bytes && (want ? want.test(said) : said === ""), [r.message, said]); }
		const away = dir + "-elsewhere", was = all(away), r = await C.convert(path.join(dir, "smoke-linked.blend")).catch((e) => e); h.check("smoke taken from another file: said too, and no file is made elsewhere", !!r.bytes && SMOKE.test(r.notes.join()) && all(away) === was && moving(r.bytes)["Turns.rotation"] > .1, [r.message, r.notes]);
		if (fs.existsSync(path.join(dir, "slots.blend"))) {
			const a = await C.convert(path.join(dir, "slots.blend")).catch((e) => e), m = a.bytes && moving(a.bytes); h.check("two skeletons that share one kept action: both move, each as its own part says", m?.["ArmLeft.translation"] === 1 && m?.["ArmRight.translation"] === 4 && a.notes.length === 0, [a.message, m, a.notes]);
			const b = await C.convert(path.join(dir, "slots-one.blend")).catch((e) => e), k = b.bytes && moving(b.bytes); h.check("only one of them plays it: that the other's is left out is said", k?.["ArmLeft.translation"] === 1 && !k?.["ArmRight.translation"] && /other animations were left out/.test(b.notes?.join()), [b.message, k, b.notes]);
		}
	});
};
