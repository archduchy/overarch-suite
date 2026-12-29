// 0.11.0: the calculation of a shake alone, without the window (docs/shake.md).
const J = JSON.stringify;
module.exports = async (h) => {
	const S = await import(require("node:url").pathToFileURL(h.path.join(process.env.R6T_APP, "out/shared/shake.mjs")).href);
	await run(h.check, S);
};
async function run(check, S) {
	const lin = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o });
	// a small copy of the app's valueAt for straight and held keys; soft ones are tried in the app (shake.cjs)
	const evaluate = (tr, t) => { if (t <= tr[0].t) return tr[0].v; if (t >= tr.at(-1).t - 1e-6) return tr.at(-1).v; const i = tr.findIndex((k, n) => t < tr[n + 1].t), a = tr[i], b = tr[i + 1]; return a.outInterp === "hold" ? a.v : a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t); };
	const valueAt = (d, id, t) => d.tracks[id]?.length ? evaluate(d.tracks[id], t) : d.statics[id] ?? 0, rows = ["Neck", "Root", "Body", "RightShoulder", "LeftShoulder", "Weapon"].map((id) => ({ id, label: id, props: [] })), kinds = new Map();
	S.register(kinds, { valueAt, setValue: (d, id, t, v) => ({ ...d, statics: { ...d.statics, [id]: v } }), layerDefs: () => rows });
	const doc = (o = {}) => ({ kind: "animation", comp: { fps: 60, length: 4, loop: false, workArea: [0, 4], ...o.comp }, tracks: o.tracks ?? {}, statics: o.statics ?? {} }), many = (d, id, n = 960, end = 4) => Array.from({ length: n + 1 }, (_, i) => S.shownAt(d, id, i * end / n));
	const P = "RightShoulder.rotation.pitch", far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i]))), set = (d, r, o) => S.edit(d, [r], (s) => ({ ...s, ...o }));
	const one = S.add(doc(), ["RightShoulder"], { seed: 5 }), a = many(one, P);
	check("it moves, within its amplitude", Math.max(...a) > 2 && Math.min(...a) < -2 && a.every((v) => Math.abs(v) <= 5), [Math.min(...a), Math.max(...a)]);
	check("the same seed, the same movement; any order of the times", J(a) === J(many(S.add(doc(), ["RightShoulder"], { seed: 5 }), P)) && J(a) === J(Array.from({ length: 961 }, (_, i) => 960 - i).map((i) => S.shownAt(one, P, i / 240)).reverse()));
	const seeds = [1, 2, 3, 4, 6, 999999].map((seed) => many(S.add(doc(), ["RightShoulder"], { seed }), P)); check("other seeds, another movement", seeds.every((b, i) => far(a, b) > 2 && seeds.every((c, k) => k === i || far(b, c) > 2)));
	// how alike two movements are: 1 the same, 0 nothing in common, -1 the opposite
	const alike = (x, y) => { let s = 0, p = 0, q = 0; x.forEach((v, i) => { s += v * y[i]; p += v * v; q += y[i] * y[i]; }); return s / Math.sqrt(p * q); };
	const long = doc({ comp: { length: 60, workArea: [0, 60] } }), both = S.add(long, ["RightShoulder", "LeftShoulder", "Neck", "Root", "Weapon"], { seed: 5 }), ids = ["RightShoulder", "LeftShoulder", "Neck", "Root", "Weapon"].flatMap((r) => S.partOf(both, r).all), lines = ids.map((id) => many(both, id, 7200, 60)); let most = 0;
	lines.forEach((x, i) => lines.forEach((y, k) => { if (k > i) most = Math.max(most, Math.abs(alike(x, y))); })); check("30 numbers of 5 parts with one seed: none goes with another", most < .35, most);
	check("another part changes nothing for the first", J(many(S.add(one, ["LeftShoulder", "Neck"], { seed: 9 }), P)) === J(a));
	const mean = lines.map((x, i) => x.reduce((s, v) => s + v, 0) / x.length / Math.max(...x.map(Math.abs))); check("no wandering off: the middle over a minute is the pose", mean.every((m) => Math.abs(m) < .05), Math.max(...mean.map(Math.abs)));
	const turns = (x) => { let n = 0; for (let i = 1; i + 1 < x.length; i++) if ((x[i] - x[i - 1]) * (x[i + 1] - x[i]) < 0) n++; return n; }, tl = turns(many(both, P, 60 * 480, 60)); check("6 shakes a second are 6 a second", Math.abs(tl / 2 / 60 - 6) < .1, tl / 2 / 60);
	// steps: between moments ten thousandths of a second apart, at every frequency up to the most
	for (const f of [.2, 6, 20, 60]) { const d = { ...one, statics: { ...one.statics, "RightShoulder.shakeFrequency": f } }, x = Array.from({ length: 20001 }, (_, i) => S.shownAt(d, P, i / 10000)), s = Math.max(...x.slice(1).map((v, i) => Math.abs(v - x[i]))), real = Math.min(f, 20); check(`no step at ${f} a second`, s < 10 * 1.5 / .6 * 1.45 * 2 * real / 10000 * 1.01, s); }
	const cap = (f) => many({ ...one, statics: { ...one.statics, "RightShoulder.shakeFrequency": f } }, P); check("more than a third of the frames a second counts as that", J(cap(20)) === J(cap(60)) && J(cap(20)) !== J(cap(19)));
	check("nothing at amplitude 0, frequency 0, or switched off", [{ "RightShoulder.shakeAmplitude": 0 }, { "RightShoulder.shakeFrequency": 0 }].every((s) => many({ ...one, statics: { ...one.statics, ...s } }, P).every((v) => v === 0)) && many(set(one, "RightShoulder", { on: false }), P).every((v) => v === 0));
	const dbl = many({ ...one, statics: { ...one.statics, "RightShoulder.shakeAmplitude": 200 } }, P); check("200 % is twice as far, the same way", far(dbl, a.map((v) => v * 2)) < 1e-12);
	const axis = S.setAxis(one, ["RightShoulder"], "rotation", 0, 1, 2), still = many(axis, "RightShoulder.rotation.yaw"); check("one axis twice as fast: that one alone", Math.abs(turns(many(axis, P)) / turns(a) - 2) < .15 && J(still) === J(many(one, "RightShoulder.rotation.yaw")), [turns(many(axis, P)), turns(a)]);

	const F = "RightShoulder.shakeFrequency", keyed = (tr, o = {}) => { const { [F]: _, ...statics } = one.statics; return { ...one, statics, tracks: { [F]: tr }, ...o }; };
	const ramp = keyed([lin(1, 2), lin(3, 10)]), g = (t) => S.gone(ramp.tracks[F], 0, 20, t), want = (t) => t <= 1 ? 2 * t : t <= 3 ? 2 + 2 * (t - 1) + 2 * (t - 1) ** 2 : 14 + 10 * (t - 3);
	check("a frequency that changes is summed up", [0, .3, 1, 1.4, 2, 2.9999, 3, 3.7, 9].every((t) => Math.abs(g(t) - want(t)) < 1e-9), [2, 9].map(g));
	const hold = keyed([lin(1, 2, { outInterp: "hold" }), lin(3, 10)]); check("also a held one", Math.abs(S.gone(hold.tracks[F], 0, 20, 4) - 16) < 1e-9);
	const over = [lin(0, 0), lin(4, 40)], exact = (t) => t <= 2 ? 5 * t * t : 20 + 20 * (t - 2); check("also where it passes the most there is", [1, 1.99, 2.01, 3, 4].every((t) => Math.abs(S.gone(over, 0, 20, t) - exact(t)) < .02), [1, 2, 4].map((t) => S.gone(over, 0, 20, t) - exact(t)));
	const slow = Array.from({ length: 40001 }, (_, i) => S.shownAt(ramp, P, i / 10000)), jump = Math.max(...slow.slice(1).map((v, i) => Math.abs(v - slow[i]))); check("it doesn't race or jump while the frequency changes", jump < 10 * 1.5 / .6 * 1.45 * 2 * 10 / 10000 * 1.01, jump);

	for (const [name, d0] of [["a loop", one], ["a loop with a changing frequency", keyed([lin(0, 3), lin(2, 9), lin(4, 3)])], ["a loop of a part of it", { ...one, comp: { ...one.comp, workArea: [.5, 2.2] } }], ["a loop shorter than a shake", { ...one, comp: { ...one.comp, workArea: [0, .1] } }]]) {
		const d = set(d0, "RightShoulder", { loop: true }), [x, y] = d.comp.workArea, e = 1e-5, v = (t) => S.shownAt(d, P, t), sp = (t) => (v(t + e / 2) - v(t - e / 2)) / e, x1 = many({ ...d }, P);
		check(`${name}: the end is the start, and goes on at the same speed`, Math.abs(v(x) - v(y)) < 1e-9 && Math.abs(sp(y + e) - sp(x + e)) < .5 && Math.abs(v(y - e) - v(y)) < .01 && x1.some((q) => Math.abs(q) > .3), [v(x), v(y), sp(x + e), sp(y + e)]);
	}
	const lp = set(one, "RightShoulder", { loop: true }); check("a loop is near the frequency asked for", Math.abs(turns(many(lp, P)) / 2 / 4 - 6) < .6, turns(many(lp, P)) / 8);

	const based = { ...one, statics: { ...one.statics, [P]: 12.5 } }; let ok = true; for (let i = 0; i < 200; i++) { const t = i / 50; ok &&= S.under(based, P, t, S.shownAt(based, P, t)) === 12.5 && Math.abs(S.shownAt(S.setShown(based, P, t, 33), P, t) - 33) < 1e-9; } check("the value under it: unchanged to the last digit, or exactly what gives the new one", ok);
	check("never shaken", ["Body.Air", "RightShoulder.scale.x", "cam.zoom", "cam.poi.x", "Weapon.hand", "cam.orientation.y", "RightShoulder.shakeAmplitude"].every((id) => S.offsetAt(one, id, .3) === 0));
	const gone = S.remove(one, ["RightShoulder"]); check("removed: as it was before", J(gone) === J(doc()), gone);

	const src = { ...one, tracks: { [P]: [lin(0, 0), lin(1, 50, { outInterp: "hold" }), lin(2, -20), lin(3.005, 10)] } }, k = S.toKeys(src, ["RightShoulder"]), ks = k.tracks[P]; let off = 0; for (let f = 0; f <= 240; f++) for (const id of S.partOf(src, "RightShoulder").all) off = Math.max(off, Math.abs(valueAt(k, id, f / 60) - S.shownAt(src, id, f / 60)) / (id.includes("slide") ? .001 : .05));
	check("as keyframes: the same at every frame, with fewer keys than frames", off <= 1.001 && k.shakes === undefined && !Object.keys(k.statics).some(S.isShakeId) && ks.length < 241 && ks.every((x, i) => !i || x.t > ks[i - 1].t), [off, ks.length]);
	check("switched off: nothing to turn into keyframes", S.toKeys(set(one, "RightShoulder", { on: false }), ["RightShoulder"]).shakes !== undefined);
	check("too many: a sentence", typeof S.toKeys({ ...both, comp: { ...both.comp, length: 600 } }, ["RightShoulder", "LeftShoulder", "Neck", "Root", "Weapon"]) === "string");

	const strong = { ...one, tracks: { "RightShoulder.shakeAmplitude": [lin(0, 100), lin(1, 0)] } }, twin = S.duplicated(strong, { RightShoulder: "LeftShoulder", Neck: "Weapon" });
	check("duplicated: its shake, strength and keys go along, not in step; the first stays", J(twin.shakes.LeftShoulder) === J(one.shakes.RightShoulder) && twin.tracks["LeftShoulder.shakeAmplitude"].length === 2 && twin.statics["LeftShoulder.shakeFrequency"] === one.statics["RightShoulder.shakeFrequency"] && !twin.shakes.Weapon && J(many(twin, P)) === J(many(strong, P)) && S.duplicated(doc(), { Neck: "Root" }).shakes === undefined, twin.shakes);
	const no = (x) => { try { S.parse(x, rows, false, false, (m) => { throw new Error(m); }); return ""; } catch (e) { return e.message; } }, good = S.out(one.shakes), R = good.RightShoulder, w = (o) => ({ RightShoulder: { ...R, ...o } });
	check("a good one is read back as it was", J(S.parse(JSON.parse(J(good)), rows, false, false, (m) => { throw new Error(m); })) === J(one.shakes));
	const bad = { none: {}, list: [], text: "x", nothing: null, body: { Body: R }, unknown: { Tail: R }, proto: JSON.parse(`{"__proto__":${J(R)}}`), con: { constructor: R }, extra: w({ evil: 1 }), on: w({ on: 1 }), seed: w({ seed: 1.5 }), below: w({ seed: -1 }), above: w({ seed: 1e6 }), two: w({ position: [[0, 1], [0, 1]] }), one: w({ position: [[0], [0, 1], [0, 1]] }), far: w({ position: [[101, 1], [0, 1], [0, 1]] }), less: w({ rotation: [[-1, 1], [0, 1], [0, 1]] }), turn: w({ rotation: [[361, 1], [0, 1], [0, 1]] }), fast: w({ rotation: [[1, 11], [0, 1], [0, 1]] }), nan: w({ rotation: [[NaN, 1], [0, 1], [0, 1]] }), inf: w({ rotation: [[1, Infinity], [0, 1], [0, 1]] }), string: w({ rotation: [["1", 1], [0, 1], [0, 1]] }) };
	const let_ = Object.entries(bad).filter(([, x]) => !no(x)).map(([n]) => n); check(`${Object.keys(bad).length} bad ones are refused, each with a sentence`, !let_.length, let_);
	const big = { kind: "scene", stage: { width: 100, height: 100, pixel: false }, comp: one.comp, tracks: {}, statics: {}, layers: [] }; check("a frequency's many keys take no time", (() => { const tr = Array.from({ length: 20000 }, (_, i) => lin(i / 100, 5 + i % 7)), t0 = performance.now(); S.gone(tr, 0, 20, 150); return performance.now() - t0 < 400; })() && !!big);
}
if (require.main === module) import(require("node:url").pathToFileURL(require("node:path").join(__dirname, "../../app/out/shared/shake.mjs")).href).then((S) => run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)); }, S));
