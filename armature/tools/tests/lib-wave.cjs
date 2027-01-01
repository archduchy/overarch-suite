// For the tests of the wave editor: its modules, and sounds whose every sample is known.
const path = require("node:path"), { pathToFileURL } = require("node:url"), RATE = 48000;
module.exports = async (root) => {
	const get = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), [S, P, F, W, D, E, H] = await Promise.all(["sound.mjs", "sound-more/wave-parts.mjs", "sound-more/wave-find.mjs", "sound-more/wave.mjs", "sound-more/wave-edit.mjs", "sound-edit.mjs", "sound-hits.mjs"].map(get));
	const make = (n, ...fns) => ({ channels: fns.map((fn) => Float32Array.from({ length: n }, (_, i) => fn(i))), frames: n }), tone = (hz, g = .5, ph = 0) => (i) => g * Math.sin(2 * Math.PI * hz * i / RATE + ph);
	/** Noise from a seed, always the same. */
	const noise = (seed, g = .3) => (i) => { let x = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(seed, 0x85ebca6b); x ^= x >>> 15; x = Math.imul(x, 0x2c1b3c6d); x ^= x >>> 12; x = Math.imul(x, 0x297a2d39); x ^= x >>> 15; return g * ((x >>> 0) / 2147483648 - 1); };
	const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]) || v === b[i]), diff = (a, b, from = 0, to = Math.min(a.length, b.length)) => { let m = 0; for (let i = from; i < to; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
	/** The largest step from one sample to the next, and the largest bend: a click shows in both. */
	const jump = (x, from = 1, to = x.length) => { let m = 0; for (let i = Math.max(1, from); i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1])); return m; }, rms = (x, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / (to - from)); };
	/** How much of a tone is in a stretch. */
	const level = (x, hz, from = 0, to = x.length) => { let a = 0, b = 0, w = 0; for (let i = from; i < to; i++) { const h = .5 - .5 * Math.cos(2 * Math.PI * (i - from + .5) / (to - from)), p = 2 * Math.PI * hz * i / RATE; a += x[i] * h * Math.cos(p); b += x[i] * h * Math.sin(p); w += h; } return 2 * Math.hypot(a, b) / w; };
	const refused = (fn) => { try { fn(); return ""; } catch (e) { if (e instanceof W.Wrong) return e.message; throw e; } };
	return { S, P, F, W, D, E, H, RATE, make, tone, noise, same, diff, jump, rms, level, refused };
};
module.exports.alone = (run) => { let bad = 0, n = 0; const t = Date.now(); run((what, ok, got) => { n++; if (!ok) { bad++; console.log(`FAIL ${what}`, got === undefined ? "" : JSON.stringify(got)?.slice(0, 400)); } }, path.join(__dirname, "../../app/out"), (x) => console.log(x)).then(() => { console.log(`${n - bad} of ${n} in ${((Date.now() - t) / 1000).toFixed(1)} s`); process.exitCode = bad ? 1 : 0; }); };
