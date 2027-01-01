// Documents with sound for the tests of versions, distance and sets for Roblox (docs/180-contract.md, area versions), and what 1.6.0 made of the old ones for Roblox, as fingerprints.
const { createHash } = require("node:crypto"), path = require("node:path"), { pathToFileURL } = require("node:url");
module.exports = async (root) => {
	const load = (n) => import(pathToFileURL(path.join(root, "shared", n)).href), S = await load("sound.mjs"); await load("sound-kinds.mjs"); const { make } = S;
	const file = (id, name, more = {}) => make("file", { id, sha: id.at(-1).repeat(64), name, ext: "wav", frames: 48000, channels: 1, hits: [[4800, 1]], ...more }), files = () => [file("f1", "Whoosh", { roblox: 111 }), file("f2", "Punch", { frames: 24000, hits: [[1000, 1], [9000, .5]] }), file("f3", "Step", { frames: 9600, hits: [[480, 1]], roblox: 333 })];
	const track = (id, more = {}) => make("track", { id, name: `Track ${id}`, ...more }), fx = (kind, more) => ({ ...S.newFx("x1", kind), ...more });
	/** A document with these clips. o: tracks, patterns, master, files, comp, name. */
	const doc = (clips, o = {}) => ({ kind: "animation", meta: { name: o.name ?? "Slash", created: "2026-01-02T03:04:05.000Z" }, comp: { fps: 30, length: 4, loop: false, workArea: [0, 4], ...o.comp }, tracks: {}, markers: [], sound: { version: 1, files: o.files ?? files(), tracks: o.tracks ?? [track("t1")], patterns: o.patterns ?? [], master: make("master", { limiter: false, ...o.master }), clips: clips.map((c, i) => make("clip", { id: `c${i + 1}`, track: "t1", file: "f1", at: 0, length: 24000, ...c })) } });
	/** Documents as they could be made before 1.6.0. */
	const old = () => ({
		plain: doc([{ at: 1000 }, { at: 5000, file: "f2", volume: 5 }, { at: 9000, from: 7000, length: 30000, volume: -12 }]),
		lined: doc([{ at: 3000, length: 48000, fadeIn: 5000, fadeOut: 8000, lines: { volume: [[0, -9, "line"], [30000, 2, "line"]] } }], { tracks: [track("t1", { volume: -3, out: "b1", lines: { volume: [[0, 0, "line"], [20000, -24, "smooth"]] } }), track("b1", { kind: "bus", volume: 1 })] }),
		lost: doc([{ reverse: true }, { at: 48000, reverse: true, name: "Again" }, { at: 96000, fx: [fx("eq", { g1: 6 })] }, { at: 100000, side: "left" }, { at: 120000, pan: 40, lines: { pan: [[0, -50, "line"], [9000, 50, "line"]] } }, { at: 130000, track: "t2", speed: 1.5, keepPitch: true }], { tracks: [track("t1"), track("t2", { fx: [fx("comp"), { ...fx("reverb"), id: "x2" }], out: "b1" }), track("b1", { kind: "bus", fx: [fx("delay")] })], master: { limiter: true, fx: [fx("dist")] } }),
		loop: doc([{ at: 24000, length: 48000 }, { at: 140000, length: 24000 }], { comp: { workArea: [1, 3], loop: true } }),
		steps: doc([{ file: null, pattern: "p1", at: 4000, from: 0, length: 100000, fx: [fx("width", { width: 50 })] }], { patterns: [make("pattern", { id: "p1", name: "Run", steps: 8, every: 4, swing: 30, rows: [make("row", { id: "r1", file: "f3", volume: -4, choke: true, steps: [0, 1, 3, 4, 6].map((i) => ({ i, volume: -i, pan: 0, pitch: 0, shift: i * 3 })) }), make("row", { id: "r2", file: "f2", length: 20000, steps: [{ i: 2, volume: 0, pan: 0, pitch: 0, shift: 0 }] })] })] })
	});
	/** Everything that goes to Roblox out of one, each as a fingerprint. */
	const goes = (B, F, d) => { const sha = (t) => createHash("sha256").update(t).digest("hex").slice(0, 16), l = B.layoutOf(d), m = B.layoutOf(d, { mixed: true }); return { file: sha([...F.write(l)].join("")), luau: sha(F.buildText(l)), layout: sha(JSON.stringify(l)), mixed: sha([...F.write(m)].join("")), print: m.print, bakes: sha(JSON.stringify(B.bakesOf(d).map((b) => [b.print, b.clips, b.why, b.from, b.to, b.tail]))) }; };
	return { S, load, make, file, track, fx, doc, old, goes };
};
