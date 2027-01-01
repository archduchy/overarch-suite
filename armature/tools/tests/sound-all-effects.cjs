// Every effect there is in FX, whatever area brought it: no NaN, silence stays silence, never runs away, its lateness, its tail, same twice, no jumps while it is changed or switched, what a block costs.
// Plain node, no sound, no window. Alone: `node tools/tests/sound-all-effects.cjs [kind …]`.
const path = require("node:path"), { pathToFileURL } = require("node:url");
async function run(check, root, only = []) {
	const at = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), { FX, newFx, fromUnit } = await at("sound-fx.mjs"); await at("sound-kinds.mjs"); const D = await at("sound-dsp.mjs");
	const SOUNDS = {}; for (const a of ["dynamics", "motion", "space"]) Object.assign(SOUNDS, (await at(`sound-more/${a}.mjs`)).SOUNDS);
	const { Chain, tailOf, lateOf, BLOCK } = D, RATE = 48000;
	const chance = (seed) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
	const noise = (n, seed, a = 1, upTo = n) => { const r = chance(seed), x = new Float64Array(n); for (let i = 0; i < upTo; i++) x[i] = a * (2 * r() - 1); return x; };
	const sine = (n, hz, a) => Float64Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * hz * i / RATE));
	const peak = (x, a = 0, b = x.length) => { let m = 0; for (let i = Math.max(0, a); i < Math.min(b, x.length); i++) { const v = Math.abs(x[i]); if (v > m) m = v; } return m; };
	const finite = (x) => { for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) return false; return true; };
	const db = (v) => v > 0 ? Math.round(200 * Math.log10(v)) / 10 : -999;
	/** Through one chain, block by block; `each(chain, block number)` before each. */
	function through(chain, inL, inR, each = null) {
		const n = Math.ceil(inL.length / BLOCK) * BLOCK, L = new Float64Array(n), R = new Float64Array(n), l = new Float64Array(BLOCK), r = new Float64Array(BLOCK);
		for (let b = 0; b * BLOCK < n; b++) { each?.(chain, b); l.fill(0); r.fill(0); l.set(inL.subarray(b * BLOCK, (b + 1) * BLOCK)); r.set(inR.subarray(b * BLOCK, (b + 1) * BLOCK)); chain.run(l, r); L.set(l, b * BLOCK); R.set(r, b * BLOCK); }
		return [L, R];
	}
	const differ = (a, b) => { let m = 0; for (let c = 0; c < 2; c++) for (let i = 0; i < a[c].length; i++) { const v = Math.abs(a[c][i] - b[c][i]); if (!(v <= m)) m = v; } return m; };
	/** The largest second difference between two places: a jump or a click stands out in it, a sine does not. */
	const rough = (o, a = 2, b = o[0].length) => { let m = 0; for (const x of o) for (let i = Math.max(2, a); i < Math.min(b, x.length); i++) { const v = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]); if (v > m) m = v; } return m; };
	/** Two effects move the click by design. How many samples more than lateOf, for one put in at sample `n`, worked out from what they stand for and not from their code. */
	const MOVED = {
		// the place that is read swings by so much that the pitch moves by `depth` cents: a * 2 pi f / RATE = 2^(depth / 1200) - 1. It is heard at w, where w - late - a sin(2 pi f w / RATE) = n
		vibrato: (p, n, late) => { const a = (2 ** (p.depth / 1200) - 1) * RATE / (2 * Math.PI * p.rate); let w = n + late; for (let i = 0; i < 60; i++) w = n + late + a * Math.sin(2 * Math.PI * p.rate * w / RATE); return w - n - late; },
		// it leaves (n + late) / RATE - time seconds from the nearest point, and the way is so much longer than from there, at 343 m/s
		doppler: (p, n, late) => (Math.hypot(p.near, p.speed * ((n + late) / RATE - p.time / 1000)) - p.near) / 343 * RATE
	};
	const kinds = Object.keys(FX).filter((k) => !only.length || only.includes(k));
	check("there are effects to check", kinds.length > 0, Object.keys(FX));

	for (const kind of kinds) {
		const t0 = performance.now(), { name, params } = FX[kind], say = `${name} (${kind}):`, ok = (what, good, got) => check(`${say} ${what}`, good, got);
		try {
			const first = newFx("x1", kind), whole = (p) => Array.isArray(p[6]), hasMix = params.some((p) => p[0] === "mix"), late = lateOf([first]);
			const setting = (f) => ({ ...first, ...Object.fromEntries(params.map((p, i) => [p[0], f(p, i)])) }), least = setting((p) => p[2]), most = setting((p) => p[3]);
			const rnd = chance(1000 + [...kind].reduce((s, c) => s * 31 + c.charCodeAt(0) | 0, 7)), random = () => setting((p) => whole(p) ? p[2] + Math.floor(rnd() * (p[3] - p[2] + 1)) : p[5] === "" && p[0] === "seed" ? Math.floor(rnd() * (p[3] + 1)) : fromUnit(p, rnd()));
			const n = params.length, corners = n <= 8 ? Array.from({ length: 2 ** n }, (_, m) => setting((p, i) => p[m >> i & 1 ? 3 : 2])) : [...Array.from({ length: n }, (_, k) => setting((p, i) => p[i === k ? 3 : 2])), ...Array.from({ length: n }, (_, k) => setting((p, i) => p[i === k ? 2 : 3])), ...Array.from({ length: 128 }, () => setting((p) => p[rnd() < .5 ? 2 : 3]))];
			const randoms = Array.from({ length: 200 }, random), all = [first, least, most, ...corners, ...randoms], shown = (p) => Object.fromEntries(params.map((x) => [x[0], typeof p[x[0]] === "number" ? +p[x[0]].toPrecision(4) : p[x[0]]]));

			// loud noise, a click and a square, then nothing
			{
				const inL = noise(40 * BLOCK, 1, 1, 12 * BLOCK), inR = noise(40 * BLOCK, 2, 1, 12 * BLOCK); inL[700] = 1; for (let i = 900; i < 1300; i++) inR[i] = i & 64 ? 1 : -1;
				const nan = [], away = [], loud = [];
				for (const p of all) { const o = through(new Chain([p]), inL, inR), good = finite(o[0]) && finite(o[1]); if (!good) { nan.push(shown(p)); continue; } const during = Math.max(peak(o[0], 0, 12 * BLOCK), peak(o[1], 0, 12 * BLOCK)), after = Math.max(peak(o[0], 12 * BLOCK), peak(o[1], 12 * BLOCK)); if (during > 1e4 || after > 1e4) loud.push([Math.max(during, after), shown(p)]); if (after > 4 * Math.max(1, during)) away.push([during, after, shown(p)]); }
				ok(`no NaN or Infinity at ${all.length} settings (first, corners, 200 random)`, nan.length === 0, { bad: nan.length, such: nan[0] });
				ok("nowhere above +80 dB", loud.length === 0, { bad: loud.length, dB: loud[0] && db(loud[0][0]), such: loud[0]?.[1] });
				ok("does not grow after the input stops", away.length === 0, { bad: away.length, such: away[0] });
			}
			// eight seconds of steady noise: the level settles
			{
				const inL = noise(8 * RATE, 3, .5), inR = noise(8 * RATE, 4, .5), bad = [];
				for (const [what, p] of [["first", first], ["all most", most], ["all least", least]]) { const o = through(new Chain([p]), inL, inR), rms = (a) => { let s = 0; for (const x of o) for (let i = a * RATE; i < (a + 1) * RATE; i++) s += x[i] * x[i]; return Math.sqrt(s / 2 / RATE); }, early = rms(6), lastOne = rms(7); if (!(lastOne < 1e4) || lastOne > Math.max(1e-4, early) * 1.41) bad.push([what, db(early), db(lastOne)]); }
				ok("8 s of noise: no runaway (last second within 3 dB of the one before, under +80 dB)", bad.length === 0, bad);
			}
			// silence in, silence out
			{
				const shortZ = new Float64Array(40 * BLOCK), longZ = new Float64Array(3 * RATE), bad = []; let worst = 0;
				for (let i = 0; i < all.length; i++) { const z = i < 3 ? longZ : shortZ, o = through(new Chain([all[i]]), z, z), v = Math.max(peak(o[0]), peak(o[1])); if (!(v <= 1e-5)) { bad.push([db(v), shown(all[i])]); worst = Math.max(worst, v); } }
				ok("silence in gives silence out (under -100 dB)", bad.length === 0, { bad: bad.length, loudest_dB: db(worst), such: bad[0] });
			}
			// lateness
			{
				const wrong = all.filter((p) => lateOf([p]) !== late || lateOf([{ ...p, on: false }]) !== late); ok(`late by the same ${late} samples at every setting, on or off`, wrong.length === 0, wrong.length && shown(wrong[0]));
				const inL = noise(40 * BLOCK, 5, .5, 30 * BLOCK), inR = noise(40 * BLOCK, 6, .4, 30 * BLOCK), click = new Float64Array(40 * BLOCK); click[300] = .5;
				if (late) {
					const off = (o) => { let m = 0; for (let c = 0; c < 2; c++) { const x = c ? inR : inL; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(o[c][i] - (i < late ? 0 : x[i - late]))); } return m; }; let worst = 0, where = null;
					for (const p of all) for (const q of [{ ...p, mix: 0 }, { ...p, on: false }]) { const v = off(through(new Chain([q]), inL, inR)); if (!(v <= worst)) { worst = v; where = shown(q); } }
					ok(`mix 0 and switched off are a pure delay of ${late} samples`, worst <= 1e-7, { off_by: worst, such: where });
					const o = through(new Chain([first]), click, click); let w = 0; for (let i = 1; i < o[0].length; i++) if (Math.abs(o[0][i]) > Math.abs(o[0][w])) w = i; const more = MOVED[kind]?.(first, 300, late) ?? 0; ok(`a click at first values comes out ${late}${more ? ` + ${more.toFixed(1)}, as its own maths say,` : ""} samples later`, Math.abs(w - 300 - late - more) <= 1, { measured: w - 300, lateOf: late, more });
				} else {
					const o = through(new Chain([hasMix ? { ...first, mix: 0 } : first]), click, click), top = peak(o[0]); let i = 0; while (i < o[0].length && Math.abs(o[0][i]) <= .1 * top) i++; ok(`a click comes out at once (lateOf 0; ${hasMix ? "mix 0" : "first values"})`, top > 0 && i >= 300 && i <= 308, { starts_after: i - 300, peak: top });
					const q = through(new Chain([{ ...first, on: false }]), inL, inR); ok("switched off it leaves every bit as it was", differ(q, [inL, inR]) === 0, differ(q, [inL, inR]));
				}
			}
			// the tail
			{
				const list = [["first", first], ["all least", least], ["all most", most], ...randoms.slice(0, 24).map((p, i) => [`random ${i}`, p])]; let budget = 32e6, done = 0, skipped = [], bad = [];
				for (const [what, p] of list) {
					const tail = tailOf([p]), len = 4800 + tail + 96000; if (!Number.isFinite(tail) || tail < 0) { bad.push([what, "tailOf is " + tail]); continue; } if (len > budget) { skipped.push(what); continue; } budget -= len; done++;
					const inL = noise(len, 7, .5, 4800), inR = noise(len, 8, .5, 4800); inL[100] = .9; const o = through(new Chain([p]), inL, inR), top = Math.max(.9, peak(o[0]), peak(o[1])), limit = 1e-5 * top, from = 4800 + tail, left = Math.max(peak(o[0], from), peak(o[1], from));
					if (!(left <= limit)) { let z = o[0].length - 1; while (z > 0 && Math.abs(o[0][z]) <= limit && Math.abs(o[1][z]) <= limit) z--; bad.push({ what, tail, still_dB: db(left / top), falls_under_after: z - 4800, at_the_end: z > o[0].length - 2 * BLOCK, settings: shown(p) }); }
				}
				ok(`100 dB down after tailOf (${done} settings${skipped.length ? `, ${skipped.length} too long to run: ${skipped.slice(0, 3).join(", ")}` : ""})`, bad.length === 0 && done > 0, { bad: bad.length, such: bad.slice(0, 2) });
			}
			// the same twice, and after a reset
			{
				const inL = noise(RATE, 9, .5), inR = noise(RATE, 10, .5); let twice = 0, again = 0, where = null;
				for (const p of [first, most, ...randoms.slice(0, 8)]) { const c = new Chain([p]), a = through(c, inL, inR), b = through(new Chain([p]), inL, inR); c.reset(); const r = through(c, inL, inR); twice = Math.max(twice, differ(a, b)); const v = differ(a, r); if (v > again) { again = v; where = shown(p); } }
				ok("same input, same samples, bit for bit", twice === 0, twice); ok("after reset() it is as new", again <= 1e-9, { off_by: again, such: where });
			}
			const sl = sine(3 * RATE, 200, .3), sr = sine(3 * RATE, 317, .25), FLOOR = .005;
			const still = (p, n = RATE) => { const o = through(new Chain([p]), sl.subarray(0, n), sr.subarray(0, n)); return rough(o, 4800); };
			const moving = (start, at, n = RATE) => { const c = new Chain([start]); return rough(through(c, sl.subarray(0, n), sr.subarray(0, n), (ch, b) => { if (b) ch.set([at(b * BLOCK)]); }), 4800); };
			// changed while it runs
			{
				const choices = params.filter(whole), nums = params.filter((p) => !whole(p)), bad = [];
				const bases = [first, ...choices.flatMap((c) => Array.from({ length: c[3] - c[2] + 1 }, (_, i) => c[2] + i).filter((v) => v !== c[4]).map((v) => ({ ...first, [c[0]]: v })))];
				for (const base of bases) for (const group of [...nums.map((p) => [p]), ...nums.length > 1 ? [nums] : []]) {
					const where = (u) => ({ ...base, ...Object.fromEntries(group.map((p) => [p[0], fromUnit(p, u)])) }); let ref = 0; for (let k = 0; k <= 8; k++) ref = Math.max(ref, still(where(k / 8), RATE / 2));
					const got = moving(where(0), (t) => where(Math.min(1, t / (RATE - 4800)))), limit = Math.max(3 * ref, FLOOR); if (!(got <= limit)) bad.push({ moved: group.length > 1 ? "all" : group[0][0], ...Object.fromEntries(choices.map((c) => [c[0], base[c[0]]])), jump: +got.toPrecision(3), allowed: +limit.toPrecision(3) });
				}
				ok("set() every block with moving values: no jumps", bad.length === 0, { bad: bad.length, such: bad.slice(0, 5) });
				const jumps = [];
				for (const c of choices) for (let a = c[2]; a <= c[3]; a++) for (let b = c[2]; b <= c[3]; b++) if (a !== b) { const A = { ...first, [c[0]]: a }, B = { ...first, [c[0]]: b }, ref = Math.max(still(A, RATE / 2), still(B, RATE / 2)), got = moving(A, (t) => t < RATE ? A : B, 2 * RATE), limit = Math.max(3 * ref, FLOOR); if (!(got <= limit)) jumps.push({ choice: c[0], from: a, to: b, jump: +got.toPrecision(3), allowed: +limit.toPrecision(3) }); }
				if (choices.length) ok("changing a choice while it runs: no click", jumps.length === 0, { bad: jumps.length, such: jumps.slice(0, 4) });
			}
			// switched on and off, put in and taken out
			for (const [what, here, gone] of [["switching off and on", (p) => [p], (p) => [{ ...p, on: false }]], ...late ? [] : [["taking it out and putting it back", (p) => [p], () => []]]]) {
				const at = [], later = [];
				for (const [how, p] of [["first", first], ["wet", hasMix ? { ...first, mix: 100 } : first]]) {
					const HALF = 188, c = new Chain(here(p)), o = through(c, sl, sr, (ch, b) => { if (b && b % HALF === 0) ch.set(b / HALF % 2 ? gone(p) : here(p)); }), limit = Math.max(3 * Math.max(still(p, 2 * RATE), rough([sl, sr])), FLOOR);
					for (let k = 1; k * HALF * BLOCK < o[0].length; k++) { const s = k * HALF * BLOCK, near = rough(o, s - 2, s + 1024), far = rough(o, s + 1024, s + HALF * BLOCK); if (!(near <= limit)) at.push({ how, switch: k % 2 ? "off" : "on", jump: +near.toPrecision(3), allowed: +limit.toPrecision(3) }); if (!(far <= limit)) later.push({ how, after: k % 2 ? "off" : "on", jump: +far.toPrecision(3), allowed: +limit.toPrecision(3) }); }
				}
				ok(`${what}: no click at the switch`, at.length === 0, at.slice(0, 4)); ok(`${what}: no click in the half second after it`, later.length === 0, later.slice(0, 4));
			}
			// one that listens to another
			if (FX[kind].listens && SOUNDS[kind]) {
				const side = (seed, loud) => { const o = []; const fx = new SOUNDS[kind].make({ ...first, from: "t9" }); fx.set({ ...first, from: "t9" }, true); for (let b = 0; b < 200; b++) { const L = noise(BLOCK, seed + b, .5), R = noise(BLOCK, seed + 500 + b, .5), a = noise(BLOCK, seed + 900 + b, loud), z = noise(BLOCK, seed + 1300 + b, loud); fx.run(L, R, a, z); o.push(...L, ...R); } return Float64Array.from(o); };
				const quiet = side(20, 0), loud = side(20, 1), again = side(20, 1); ok("with a side signal, silent or loud: no NaN, same twice", finite(quiet) && finite(loud) && loud.every((v, i) => v === again[i]), null);
			}
			// what a block costs. Windows counts a thread's own time in steps of 16 ms, so a single block can't be measured with that: each block is run five times with the same input
			// and its shortest time is what it costs by itself; what other programs take of the processor falls on another block each time
			{
				const N = 1500, L = noise(BLOCK, 30, .5), R = noise(BLOCK, 31, .5), l = new Float64Array(BLOCK), r = new Float64Array(BLOCK), cost = [];
				for (const [what, p] of [["first", first], ["all most", most]]) {
					let avg = Infinity; const own = new Float64Array(N).fill(Infinity); for (let round = 0; round < 5; round++) { const c = new Chain([p]); let sum = 0; for (let b = -100; b < N; b++) { l.set(L); r.set(R); const t = performance.now(); c.run(l, r); const d = performance.now() - t; if (b >= 0) { sum += d; if (d < own[b]) own[b] = d; } } avg = Math.min(avg, sum / N * 1000); } cost.push([what, +avg.toFixed(1), Math.round(peak(own) * 1000)]);
				}
				const line = cost.map(([w, a, b]) => `${w} ${a} µs average, ${b} µs worst`).join("; "); ok(`a block costs under 267 µs on average and under 2667 µs at worst (${line})`, cost.every(([, a, b]) => a < 267 && b < 2667), cost);
			}
		} catch (e) { ok("runs without an error", false, e.stack.slice(0, 600)); }
		check.note?.(`${say} ${((performance.now() - t0) / 1000).toFixed(1)} s to check`);
	}
}
/** In the test round the effects are shared among four tests, which run side by side: every fourth one each, so a new effect always has its place. */
const share = (part) => async (h) => { const root = path.join(process.env.R6T_APP, "out"), { FX } = await import(pathToFileURL(path.join(root, "shared/sound-fx.mjs")).href); await run(Object.assign((n, ok, got) => h.check(n, !!ok, got), { note: (x) => h.note(x) }), root, Object.keys(FX).filter((_, i) => i % 4 === part - 1)); };
module.exports = share(1); module.exports.share = share;
if (require.main === module) { let bad = 0, all = 0; run(Object.assign((n, ok, got) => { all++; if (!ok) { bad++; process.exitCode = 1; } console.log(ok ? "ok  " : "BAD ", n, ok ? "" : JSON.stringify(got)?.slice(0, 900) ?? ""); }, { note: (x) => console.log("    ", x) }), path.join(__dirname, "../../app/out"), process.argv.slice(2)).then(() => console.log(`${all - bad}/${all} pass`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); }
