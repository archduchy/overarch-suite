// Helpers for the tests of grains (docs/180-grains.md): the two modules, test sounds and measuring.
const path = require("node:path"), { pathToFileURL } = require("node:url"), RATE = 48000, { PI, sin, cos, sqrt, abs, log2, log10, round } = Math;
exports.open = async (root) => {
	const get = (n) => import(pathToFileURL(path.join(root, "shared", n)).href), [G, R, E, S, D, W] = await Promise.all(["sound-more/grains.mjs", "sound-more/grains-recipe.mjs", "sound-more/grains-edit.mjs", "sound.mjs", "sound-edit.mjs", "sound-wav.mjs"].map(get)), sha = (n) => String(n).repeat(64).slice(0, 64);
	const sound = (seconds, fn) => ({ channels: [Float32Array.from({ length: round(seconds * RATE) }, (_, i) => fn(i / RATE, i))], frames: round(seconds * RATE) }), tone = (f, seconds = 1, a = .5) => sound(seconds, (t) => a * sin(2 * PI * f * t)); let h = 7; const noise = () => { h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((h ^ h >>> 13) >>> 0) / 2147483648 - 1; };
	/** A recipe over these sounds without any chance, so what comes out can be foretold. */
	const recipe = (fields, sounds = 1) => R.checkRecipe({ ...R.newRecipe(Array.from({ length: sounds }, (_, i) => R.newSource({ sha: sha(i + 1), name: `Sound ${i + 1}` }))), place: 0, timing: 0, fadeOut: 0, ...fields }), make = (r, ...sounds) => G.makeGrains(r, (s) => sounds[Number(s[0]) - 1] ?? null);
	const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return sqrt(s / (b - a)); }, db = (v) => 20 * log10(v), peak = (x) => x.reduce((m, v) => Math.max(m, abs(v)), 0);
	/** How much of the frequency f is in a stretch, as amplitude. */
	const part = (x, f, a = 0, b = x.length) => { let c = 0, s = 0, n = 0; for (let i = a; i < b; i++) { const w = .5 - .5 * cos(2 * PI * (i - a) / (b - a)), p = 2 * PI * f * i / RATE; c += w * x[i] * cos(p); s += w * x[i] * sin(p); n += w; } return 2 * sqrt(c * c + s * s) / n; };
	/** The frequency of a tone near f, from how its phase turns between two halves of a stretch. */
	const pitch = (x, f, a, b) => { const n = (b - a) >> 1, at = (o) => { let c = 0, s = 0; for (let i = 0; i < n; i++) { const w = .5 - .5 * cos(2 * PI * i / n), p = 2 * PI * f * i / RATE; c += w * x[o + i] * cos(p); s += w * x[o + i] * sin(p); } return Math.atan2(-s, c); }; let d = at(a + n) - at(a) - 2 * PI * f * n / RATE; d -= 2 * PI * round(d / (2 * PI)); return f + d * RATE / (2 * PI * n); };
	return { G, R, E, S, D, W, sha, sound, tone, noise, recipe, make, rms, db, peak, part, pitch, cents: (a, b) => 1200 * log2(a / b), RATE };
};
/** A file of tests: for the harness, and alone with node. */
exports.both = (mod, run) => { mod.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); }; if (require.main === mod) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, JSON.stringify(got)?.slice(0, 400) ?? ""); }, path.join(__dirname, "../../app/out")).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); };
