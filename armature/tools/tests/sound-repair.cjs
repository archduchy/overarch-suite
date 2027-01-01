// The spectral repair: whole again after the transform, nothing outside the area, and what each step does to sounds whose truth is known. Plain node, no sound, no window.
const path = require("node:path"), { pathToFileURL } = require("node:url");
async function run(check, root) {
	const get = (f) => import(pathToFileURL(path.join(root, "shared/sound-more", f)).href), R = await get("repair.mjs"), F = await get("repair-fft.mjs"), L = require("./lib-sound-repair.cjs")(3), { db, rms, tone, noise, mix, less, at, edges, box } = L, n = 96000;
	const go = (ch, ...steps) => { const notes = [], o = R.repair(ch, R.checkRecipe({ steps }), notes); o.notes = notes.map((x) => x[1]); return o; }, near = (a, b, by) => abs(a - b) <= by, { abs, max, min, round } = Math, r1 = (v) => round(v * 10) / 10;

	// there and back
	{
		let worst = -400; for (const len of [1, 700, 48000, 50001]) { const x = noise(len, 1); for (const kind of ["sharp", "plain"]) for (const size of [256, 2048, 16384]) { const y = F.rebuilt([x], kind, size)[0]; let m = 0; for (let i = 0; i < len; i++) m = max(m, abs(y[i] - x[i])); worst = max(worst, db(m)); } } check(`There and back, both windows, three sizes, four lengths: whole again (error ${r1(worst)} dB)`, worst < -250, worst);
	}
	// outside the area: every bit in time, under -120 dB in frequency
	{
		const two = [mix(noise(n, .4), tone(n, 300, .3)), mix(noise(n, .4), tone(n, 5000, .3))], t = [30000, 60000], f = [2000, 4000], loop = []; for (let i = 0; i < 40; i++) { const a = 2 * Math.PI * i / 40; loop.push([45000 + 15000 * Math.cos(a), 3000 + 1000 * Math.sin(a)]); }
		const shapes = { box: { kind: "box", t, f }, outline: { kind: "lasso", scale: "log", points: loop }, brush: { kind: "brush", scale: "straight", rt: 3000, rf: 300, points: [[33000, 2300], [45000, 3600], [57000, 2400]] }, harmonics: { kind: "lines", t, base: 2000, count: 2, width: 60 } }, all = [["erase", { kind: "gain" }], ["louder", { kind: "gain", volume: 12 }], ["calm", { kind: "heal" }], ["fill", { kind: "heal", how: 1 }], ["tonal", { kind: "parts", tonal: -96, noisy: 0 }], ["move down", { kind: "pitch", pitch: 0, volume: -6 }], ["room", { kind: "reverb" }], ["noise", { kind: "noise", profile: R.learnNoise(two, 0, 20000) }]];
		let loud = -400, wide = 0, none = []; for (const [name, s] of Object.entries(shapes)) for (const soft of [0, .3, 1]) for (const [what, o] of all) {
			if (soft !== .3 && what !== "erase") continue; const area = { shapes: [s], soft }, y = go(two, { ...o, area }), b = R.boundsOf(area), size = ["reverb", "noise"].includes(o.kind) ? 2048 : R.sizeFor(area), reach = R.reachOf(size);
			for (let c = 0; c < 2; c++) { const e = edges(two[c], y[c]); if (!e) { none.push(`${name} ${what}`); continue; } wide = max(wide, b.t[0] - reach.samples - e[0], e[1] - b.t[1] - reach.samples - 1); loud = max(loud, L.outside(F.fourier, less(two[c], y[c]).subarray(...e), b.f[0] - reach.hz, b.f[1] + reach.hz)); }
		}
		check("Before and after the area (and half a window) every bit is as it was: 4 shapes, 3 edges, 8 steps, both channels", wide <= 0 && !none.length, [wide, none]); check(`Above and below the area (and its margin) what changed stays below -120 dB (${r1(loud)} dB)`, loud < -120, loud);
		const o = go(two, { kind: "gain", volume: 0, area: box(...t, ...f) }, { kind: "parts", tonal: 0, noisy: 0 }); check("Steps that change nothing leave every bit", o.every((c, i) => c.every((v, j) => v === two[i][j])));
	}
	// erase, louder, cut out, ends
	{
		const x = mix(tone(n, 1000), tone(n, 5000, .3)), y = go([x], { kind: "gain", area: box(20000, 80000, 4000, 6000) })[0]; check("Erased: the tone inside is gone, the one beside it is as it was", at(y, 5000, 30000, 70000) < -130 && near(at(y, 1000, 30000, 70000), at(x, 1000, 30000, 70000), .0001), [at(y, 5000, 30000, 70000), at(y, 1000, 30000, 70000)]);
		const z = go([x], { kind: "gain", volume: 6, area: box(20000, 80000, 4000, 6000) })[0]; check("6 dB louder is 6 dB louder", near(at(z, 5000, 30000, 70000) - at(x, 5000, 30000, 70000), 6, .001));
		const w = go([x], { kind: "gain", area: { soft: 0, shapes: [{ kind: "box", t: [0, n], f: [0, 24000] }] } })[0]; check("The whole sound chosen and erased is silence, to both ends", rms(w) < 1e-7, db(rms(w)));
		const h = go([x], { kind: "gain", area: { soft: 0, shapes: [{ kind: "box", t: [0, n], f: [0, 24000] }, { kind: "box", cut: true, t: [0, n], f: [500, 1500] }] } })[0]; check("What is taken out of the area stays", near(at(h, 1000), at(x, 1000), .01) && at(h, 5000) < -120, [at(h, 1000), at(h, 5000)]);
		const small = go([x], { kind: "gain", area: box(40000, 40001, 5000, 5000.5) })[0]; check("An area smaller than a point still does something", edges(x, small) !== null);
	}
	// heal
	{
		const base = mix(tone(n, 600, .2), tone(n, 3000, .05, 1), noise(n, .02)), x = base.slice(); for (let i = 40000; i < 46000; i++) x[i] += .5 * L.rnd(); const area = box(39000, 47000, 0, 24000, .1), here = [41000, 45000], tones = (y) => [600, 3000].map((q) => at(y, q, 40500, 45500) - at(base, q, 40500, 45500));
		for (const [how, name, by, tb] of [[0, "Calm", 1.5, 3], [1, "Fill", .5, .5]]) { const y = go([x], { kind: "heal", how, area })[0], off = db(rms(y, ...here)) - db(rms(base, ...here)), t = tones(y); check(`${name}: a burst 7 dB over the sound is gone; level off by ${r1(off)} dB, the tones under it by ${t.map(r1)} dB`, abs(off) < by && t.every((v) => abs(v) < tb), [off, t]); }
		const y = go([x], { kind: "heal", how: 1, area })[0]; check("Fill: the tone goes on in step through the gap (what differs is 15 dB under it)", db(rms(less(y, base), ...here)) < at(base, 600) - 15, db(rms(less(y, base), ...here)));
		const gap = mix(tone(n, 440, .3), noise(n, .01)).map((v, i) => i > 50000 && i < 52400 ? 0 : v), g = go([gap], { kind: "heal", how: 1, area: box(49900, 52500, 0, 24000, 0) })[0]; check("Fill: 50 ms of silence are closed", near(db(rms(g, 50400, 52000)), db(rms(gap, 20000, 40000)), 1), db(rms(g, 50400, 52000)));
		const s = noise(n, .1), st = go([s, s.slice()], { kind: "heal", how: 1, area: box(40000, 46000, 0, 24000) }); check("Fill: two equal channels stay equal", st[0].every((v, i) => abs(v - st[1][i]) < 1e-6));
		const up = mix(noise(n, .05), tone(n, 7000, .3)), u = go([up], { kind: "heal", from: 1, area: box(20000, 70000, 6700, 7300, .2) })[0]; check("Calm, like above and below: a whistle sinks into the noise", at(u, 7000, 30000, 60000) < at(up, 7000) - 35, at(u, 7000, 30000, 60000));
	}
	// noise
	{
		const clean = mix(tone(n, 700, .2), tone(n, 2200, .1)).map((v, i) => i < 30000 ? 0 : v), x = mix(clean, noise(n, .1)), profile = R.learnNoise([x], 0, 16000), y = go([x], { kind: "noise", profile })[0], left = db(rms(y, 2000, 28000)) - db(rms(x, 2000, 28000));
		check(`Noise: 15 dB asked for, ${r1(-left)} dB quieter where only noise is`, near(left, -15, 1.5), left); check("Noise: the tones keep their level", near(at(y, 700, 40000, 90000), at(x, 700, 40000, 90000), .1) && near(at(y, 2200, 40000, 90000), at(x, 2200, 40000, 90000), .1)); const err = db(rms(less(y, clean), 40000, 90000)) - db(rms(x, 2000, 28000)); check(`Noise: also under the tones it is quieter (${r1(err)} dB)`, err < -12, err);
		// twittering shows as single cells that stand out: the 4th power of their levels against the square of the 2nd. 2 for noise as it is
		const odd = (z) => { const N = 1024, f = F.fourier(N), w = new Float64Array(N), re = new Float64Array(513), im = new Float64Array(513), a = new Float64Array(513), b = new Float64Array(513); let c = 0; for (let s = 3000; s + N < 26000; s += 256) { for (let i = 0; i < N; i++) w[i] = z[s + i] * (.5 - .5 * Math.cos(2 * Math.PI * i / N)); f.forward(w, re, im); for (let k = 3; k < 510; k++) { const q = re[k] ** 2 + im[k] ** 2; a[k] += q; b[k] += q * q; } c++; } let m = 0; for (let k = 3; k < 510; k++) m += b[k] / c / (a[k] / c) ** 2; return m / 507; };
		const o = [odd(x), odd(y), odd(go([x], { kind: "noise", profile, amount: 30 })[0])]; check(`Noise: what is left sounds like noise, no twitter (${o.map((v) => v.toFixed(2)).join(", ")}; 2 is noise)`, o[1] < 2.3 && o[2] < 3, o);
		const hit = new Float32Array(n); for (let i = 0; i < 9000; i++) hit[50000 + i] = .8 * Math.exp(-i / 1500) * Math.sin(i * .07) + .5 * Math.exp(-i / 200) * L.rnd(); const q = mix(hit, noise(n, .004)), z = go([q], { kind: "noise", profile: R.learnNoise([q], 0, 20000) })[0]; check("Noise: the first millisecond of a hit stays", db(rms(less(z, hit), 50000, 50048)) < db(rms(hit, 50000, 50048)) - 35);
		let why = ""; try { R.learnNoise([x], 0, 1000); } catch (e) { why = e.message; } let why2 = ""; try { R.learnNoise([new Float32Array(20000)]); } catch (e) { why2 = e.message; } check("Too short a place, or silence, is said in a sentence", /tenth of a second/.test(why) && /silent/.test(why2), [why, why2]);
	}
	// hum
	{
		const sig = mix(tone(n, 333, .2), noise(n, .05)), hum = mix(tone(n, 50.1, .1), tone(n, 100.2, .05, 1), tone(n, 150.3, .03, 2)), x = mix(sig, hum), f = R.findHum([x]), y = go([x], { kind: "hum", base: f?.base ?? 50, count: 3 })[0], left = db(rms(less(y, sig))) - db(rms(hum)); check("Hum: found at 50.1 Hz", near(f?.base, 50.1, .03), f); check(`Hum: ${r1(-left)} dB quieter, the rest untouched`, left < -35 && near(at(y, 333), at(sig, 333), .001), left);
		check("Hum: none found in noise or in a low note", R.findHum([noise(n, .3)]) === null && R.findHum([tone(n, 73, .4)]) === null); const s60 = R.findHum([mix(noise(n, .02), tone(n, 60, .05), tone(n, 120, .02), tone(n, 180, .02))]); check("Hum: 60 Hz is told from 50", near(s60?.base, 60, .05), s60);
	}
	// clicks and clipping
	{
		const sig = mix(tone(n, 333, .2), tone(n, 1234, .1), noise(n, .002)), x = sig.slice(), where = []; for (let i = 0; i < 40; i++) { const p = 1000 + i * 2300; where.push(p); for (let j = 0; j < 20; j++) x[p + j] += .6 * L.rnd(); } const y = go([x], { kind: "clicks" }), better = db(rms(less(y[0], sig))) - db(rms(less(x, sig))); check(`Clicks: 40 of 40 found and mended, ${r1(-better)} dB nearer to the truth`, y.notes[0] === "40 clicks mended" && better < -15, [y.notes, better]);
		let far = 0; for (let i = 0; i < n; i++) if (x[i] !== y[0][i] && !where.some((p) => i >= p - 12 && i < p + 40)) far++; check("Clicks: no other sample is touched", far === 0, far);
		const hit = new Float32Array(n); for (const p of [9000, 50000]) for (let i = 0; i < 9000; i++) hit[p + i] += .8 * Math.exp(-i / 1500) * Math.sin(i * .07) + .5 * Math.exp(-i / 200) * L.rnd(); const h = mix(hit, noise(n, .004)), k = [0, 50, 100].map((sense) => go([h], { kind: "clicks", sense }).notes[0]); check("Clicks: a sharp hit isn't one, at any sensitivity", k.every((t) => t === "No clicks found"), k);
		const full = mix(tone(n, 220), tone(n, 447, .4), tone(n, 900, .2)), c = full.map((v) => max(-.6, min(.6, v))), m = go([c], { kind: "clip" }), gain = db(rms(less(m[0], full))) - db(rms(less(c, full))); check(`Clipping: tops cut at 0.6 come back (${r1(-gain)} dB nearer to the truth, highest ${m[0].reduce((a, v) => max(a, v), 0).toFixed(2)} of ${full.reduce((a, v) => max(a, v), 0).toFixed(2)})`, gain < -20, gain); check("Clipping: what wasn't cut keeps every bit", m[0].every((v, i) => v === c[i] || abs(c[i]) > .598)); check("Clipping: a sound that isn't clipped is left alone", go([full], { kind: "clip" }).notes[0] === "No clipped tops found");
	}
	// tonal and noisy, pitch, room
	{
		const t = tone(n, 900, .3), s = noise(n, .1), x = mix(t, s), a = go([x], { kind: "parts", tonal: 0, noisy: -96 })[0], b = go([x], { kind: "parts", tonal: -96, noisy: 0 })[0]; check("Only the tonal part: the tone stays, the noise sinks by 15 dB", near(at(a, 900, 20000, 80000), at(t, 900), .2) && db(rms(less(a, t), 20000, 80000)) < db(rms(s)) - 15, [at(a, 900, 20000, 80000), db(rms(less(a, t), 20000, 80000)), db(rms(s))]); check("Only the noisy part: the tone is 60 dB down, the noise stays", at(b, 900, 20000, 80000) < at(t, 900) - 60 && near(db(rms(b, 20000, 80000)), db(rms(s)), 1.5), [at(b, 900, 20000, 80000), db(rms(b, 20000, 80000))]);
		const p = mix(tone(n, 600, .2), tone(n, 3000, .2)), area = box(15000, 85000, 2500, 3500), y = go([p], { kind: "pitch", pitch: 12, area })[0], in_ = [30000, 70000]; check("Moved an octave up: 3000 Hz is at 6000, 600 Hz stays", at(y, 3000, ...in_) < -100 && near(at(y, 6000, ...in_), at(p, 3000, ...in_), .1) && near(at(y, 600, ...in_), at(p, 600, ...in_), .01), [3000, 6000, 600].map((q) => at(y, q, ...in_))); const k = go([p], { kind: "pitch", pitch: -5, keep: 1, area })[0]; check("… or both stay", near(at(k, 3000, ...in_), at(p, 3000, ...in_), .1) && near(at(k, 3000 * 2 ** (-5 / 12), ...in_), at(p, 3000, ...in_), .2));
		const dry = new Float32Array(n); for (const q of [5000, 40000]) for (let i = 0; i < 3000; i++) dry[q + i] += Math.exp(-i / 400) * Math.sin(i * .3); const wet = dry.slice(), ir = Float32Array.from({ length: 24000 }, (_, i) => i < 400 ? 0 : .03 * L.rnd() * 10 ** (-3 * i / L.RATE / .5)); for (let i = 0; i < n; i++) if (dry[i]) for (let j = 0; j < 24000 && i + j < n; j++) wet[i + j] += dry[i] * ir[j]; const d = go([wet], { kind: "reverb", amount: 60, time: .5 })[0], tail = db(rms(d, 10000, 20000)) - db(rms(wet, 10000, 20000)); check(`Room: the tail is ${r1(-tail)} dB quieter, the hit keeps its level`, tail < -10 && near(db(rms(d, 5000, 6000)), db(rms(wet, 5000, 6000)), .1), tail);
	}
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) run((n, ok, got) => { if (!ok) process.exitCode = 1; console.log(ok ? "ok  " : "BAD ", n, ok ? "" : JSON.stringify(got)?.slice(0, 700) ?? ""); }, path.join(__dirname, "../../app/out")).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); });
