// The same document gives the same sound however it is played: whole, in odd pieces, written out, begun in the middle, round a loop. Every effect in FX, every source in MODS, sends, lines and effects that listen.
// A check "… is heard" says that the engine really does it; without that the others would say nothing about it. Plain node, no sound, no window. Alone: `node tools/tests/sound-all-live.cjs [name …]`.
const path = require("node:path"), { pathToFileURL } = require("node:url");
async function run(check, root, only = []) {
	const at = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), S = await at("sound.mjs"), E = await at("sound-engine.mjs"), { FX, MODS, newFx, newMod, fromUnit } = await at("sound-fx.mjs"), RATE = 48000;
	const chance = (seed) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
	const rnd = chance(5), burst = Float32Array.from({ length: 24000 }, (_, i) => .5 * (2 * rnd() - 1) * Math.exp(-i / 5000)), tone = Float32Array.from({ length: 48000 }, (_, i) => .25 * Math.sin(i * .0301) + .1 * Math.sin(i * .171)), click = new Float32Array(4000); click[100] = .5;
	// `wide` is another sound on each side, for what works on the difference between them
	const other = Float32Array.from({ length: 48000 }, (_, i) => .2 * Math.sin(i * .0433)), sounds = { burst: [burst], tone: [tone], click: [click], wide: [tone, other] }, audio = (id) => sounds[id] ? { channels: sounds[id], frames: sounds[id][0].length } : null;
	const files = Object.entries(sounds).map(([id, [x]]) => ({ id, name: id, sha: id.padEnd(64, "0").replace(/[^0-9a-f]/g, "a"), ext: "wav", frames: x.length, hits: [[id === "click" ? 100 : 0, 1]] }));
	const usual = (kind) => ({ files, tracks: [{ id: "t1", name: "One", out: "b1" }, { id: "t2", name: "Two", volume: -6 }, { id: "b1", name: "Bus", kind: "bus" }, { id: "b2", name: "Other", kind: "bus" }], clips: [
		{ id: "c1", track: "t1", file: "burst", at: 3000, length: 24000 }, { id: "c2", track: "t1", file: kind === "width" ? "wide" : "tone", at: 30000, length: 30000, volume: -6, fadeIn: 500, fadeOut: 2000 }, { id: "c3", track: "t1", file: "click", at: 70000, length: 4000 }, { id: "c4", track: "t2", file: "tone", at: 8000, length: 48000, volume: -9 }], patterns: [], master: {} });
	const read = (raw) => { const s = S.parse(JSON.parse(JSON.stringify(raw)), { fail: (t) => { throw new Error(t); } }); return { ...S.soundOf({}), ...s }; };
	const LONG = 110000;
	const whole = (sound, n = LONG) => E.createMixer({ sound, fps: 30, audio }).render(n);
	const off = (a, b, from = 0, shift = 0, upTo = b.left.length) => { let m = 0; for (let i = from; i < upTo; i++) { const v = Math.max(Math.abs(a.left[i + shift] - b.left[i]), Math.abs(a.right[i + shift] - b.right[i])); if (!(v <= m)) m = v; } return m; };
	const db = (v) => v > 0 ? Math.round(200 * Math.log10(v)) / 10 : -999;

	/** All the ways of playing one document. */
	async function same(name, sound) {
		const ok = (what, good, got) => check(`${name}: ${what}`, good, got), A = whole(sound);
		let finite = true, top = 0; for (let i = 0; i < LONG; i++) { if (!Number.isFinite(A.left[i] + A.right[i])) finite = false; top = Math.max(top, Math.abs(A.left[i])); } ok("is heard, with no NaN", finite && top > .02, top);
		{ const m = E.createMixer({ sound, fps: 30, audio }), B = { left: new Float32Array(LONG), right: new Float32Array(LONG) }; for (let i = 0, k = 1; i < LONG; k = k * 7 % 1021 + 1) { const n = Math.min(k, LONG - i), r = m.render(n); B.left.set(r.left, i); B.right.set(r.right, i); i += n; } ok("the same in odd pieces of 1 to 1021 samples, bit for bit", off(A, B) === 0, db(off(A, B))); }
		{ const [L, R] = await E.mixdown({ sound, fps: 30, audio, from: 0, to: LONG }); const v = off(A, { left: L, right: R }); ok("written out it is what was played, bit for bit", L.length === LONG && v === 0, db(v)); }
		for (const from of [37011, 72000]) {
			const m = E.createMixer({ sound, fps: 30, audio }); m.seek(from); const n = LONG - from, B = m.render(n), v = off(A, B, 200, from);
			ok(`begun at sample ${from} it is what it would have been, to -40 dB`, v <= .01, { off_dB: db(v) });
			const first = Math.max(Math.abs(B.left[0]), Math.abs(B.right[0])), was = Math.max(Math.abs(A.left[from] - A.left[from - 1]), Math.abs(A.right[from] - A.right[from - 1])); ok(`… and begins at ${from} without a click`, first <= was + .005, { starts_at_dB: db(first) });
			const [L, R] = await E.mixdown({ sound, fps: 30, audio, from, to: LONG }), w = off(B, { left: L, right: R }); ok(`… and written out from ${from} it is the same, bit for bit`, w === 0, db(w));
		}
		// a loop long enough for everything to die away: each round is the first again
		{
			const LOOP = 288000, m = E.createMixer({ sound, fps: 30, audio }); m.loop(0, LOOP); m.seek(0); const r = m.render(3 * LOOP), one = (k) => ({ left: r.left.subarray(k * LOOP, (k + 1) * LOOP), right: r.right.subarray(k * LOOP, (k + 1) * LOOP) }), a = one(0);
			const straight = off(A, a, 0, 0, LONG); ok("the first round of a loop is what is played without one, to -80 dB", straight <= 1e-4, db(straight));
			const v = Math.max(off(a, one(1)), off(a, one(2))); ok("the second and third round are the first again, to -40 dB", v <= .01, { off_dB: db(v) });
		}
		return A;
	}
	const heard = (name, what, A, sound) => { const B = whole(sound), v = off(A, B); check(`${name}: ${what} is heard`, v > 1e-3, { difference_dB: db(v) }); };
	const wanted = (n) => !only.length || only.includes(n);
	const safely = async (name, f) => { if (!wanted(name)) return; try { await f(); } catch (e) { check(`${name}: runs without an error`, false, e.stack.slice(0, 600)); } };
	/** An effect as it is put in; the ducker with a track to listen to, for without one it does nothing. */
	const fresh = (kind) => ({ ...newFx("x1", kind), ...kind === "ducker" && { from: "t2" } });
	const numeric = (kind) => FX[kind].params.filter((p) => !Array.isArray(p[6]));
	/** The first parameter that changes what is heard at the first values of the others (an EQ's frequency does nothing at 0 dB). */
	const moving = (kind) => { const still = (p, u) => { const s = usual(kind); s.tracks[0].fx = [{ ...fresh(kind), [p[0]]: fromUnit(p, u) }]; return whole(read(s)); }; return numeric(kind).filter((p) => p[0] !== "mix").find((p) => off(still(p, .1), still(p, .9)) > 1e-3) ?? numeric(kind)[0]; };
	// values a little off the first ones, and with tails short enough for the loop
	const tamed = (kind, seed) => { const r = chance(seed), o = newFx("x1", kind); for (const p of FX[kind].params) { const u = .2 + .5 * r(); o[p[0]] = Array.isArray(p[6]) ? Math.floor(r() * (p[3] - p[2] + 1)) + p[2] : fromUnit(p, u); } if (kind === "delay") o.feedback = 40; if (kind === "reverb") o.decay = 1.6; return o; };

	await safely("plain", () => same("plain", read(usual())));
	for (const kind of Object.keys(FX)) await safely(kind, async () => {
		const name = `${FX[kind].name} (${kind})`;
		for (const [how, fx] of [["first values", newFx("x1", kind)], ["other values", tamed(kind, 11 + kind.length)]]) { const s = usual(kind); s.tracks[0].fx = [fx]; await same(`${name}, ${how}`, read(s)); }
		// a line moves a parameter while it plays
		const p = moving(kind); if (p) {
			const s = usual(kind), fx = fresh(kind); s.tracks[0].fx = [fx]; const A = whole(read(s)); s.tracks[0].lines = { [`x1.${p[0]}`]: [[0, fromUnit(p, .1), "line"], [40000, fromUnit(p, .9), "smooth"], [90000, fromUnit(p, .3), "line"]] };
			const L = read(s); heard(name, `a line for ${p[0]}`, A, L); await same(`${name}, with a line for ${p[0]}`, L);
		}
		if (FX[kind].listens) {
			const s = usual(), fx = newFx("x1", kind); s.tracks[0].fx = [fx]; const A = whole(read(s)); s.tracks[0].fx = [{ ...fx, from: "t2" }]; const B = read(s); heard(name, "listening to another track", A, B); await same(`${name}, listening to another track`, B);
		}
	});
	for (const kind of Object.keys(MODS)) await safely(kind, async () => {
		const name = `${MODS[kind].name} (${kind})`, m = { ...newMod("m1", kind), ...MODS[kind].listens && { from: "t2" }, ...kind === "knob" && { value: 60 }, ...kind === "env" && { decay: 900, sustain: 40 } };
		for (const [where, target, extra] of [["on an EQ's gain", "x1.g2", { fx: [newFx("x1", "eq")] }], ["on the volume", "volume", {}], ["on the pan", "pan", {}]]) {
			const s = usual(); Object.assign(s.tracks[0], extra); const A = whole(read(s)); s.tracks[0].mods = [{ ...m, to: [[target, .4]] }]; const B = read(s); heard(name, `it ${where}`, A, B); await same(`${name} ${where}`, B);
		}
		// how long a clip lasts would hang on a sound that is not made yet: that is refused
		if (MODS[kind].listens) { const s = usual(); s.clips[0].mods = [{ ...m, to: [["pitch", .3]] }]; let why = ""; try { read(s); } catch (e) { why = e.message; } check(`${name}: on a clip's pitch it is refused with a sentence`, why === "the clip c1 can't have its pitch moved by how loud a sound is", why); }
		else { const s = usual(), A = whole(read(s)); s.clips[0].mods = [{ ...m, to: [["pitch", .3]] }]; const B = read(s); heard(name, "it on a clip's pitch", A, B); await same(`${name} on a clip's pitch`, B); }
		{ const s = usual(), A = whole(read(s)); s.master.mods = [{ ...m, to: [["volume", -.3]] }]; const B = read(s); heard(name, "it on the master's volume", A, B); await same(`${name} on the master`, B); }
		{ const s = usual(); s.tracks[0].fx = [newFx("x1", "eq")]; s.tracks[0].mods = [{ ...m, to: [["x1.g2", .4]] }]; const A = whole(read(s)); s.tracks[0].lines = { "m1.rate": [[0, 1], [90000, 12]], "m1.value": [[0, 0], [90000, 100]] }; if (["rate", "value"].some((k) => MODS[kind].params.some((p) => p[0] === k))) { s.tracks[0].lines = Object.fromEntries(Object.entries(s.tracks[0].lines).filter(([k]) => MODS[kind].params.some((p) => `m1.${p[0]}` === k))); const B = read(s); heard(name, "a line for it", A, B); await same(`${name} with a line for it`, B); } }
	});
	for (const before of [false, true]) await safely("sends", async () => {
		const name = `a send ${before ? "before" : "after"} the volume`, s = usual(); s.tracks[3].fx = [{ ...newFx("x1", "reverb"), mix: 100 }]; s.tracks[0].volume = -9; const A = whole(read(s)); s.tracks[0].sends = [{ to: "b2", volume: -3, before }]; const B = read(s); heard(name, "it", A, B); await same(name, B);
		const t = usual(); t.tracks[3].fx = s.tracks[3].fx; t.tracks[0].volume = -9; t.tracks[2].sends = [{ to: "b2", before }]; heard(name, "one from a bus", A, read(t));
	});
	for (const [name, set] of [["a clip's pitch line", (s) => { s.clips[1].lines = { pitch: [[0, 0], [30000, 7]] }; }], ["a clip's volume and pan lines", (s) => { s.clips[1].lines = { volume: [[0, -18], [30000, 0]], pan: [[0, -80], [30000, 80]] }; }], ["a line of a clip's effect", (s) => { s.clips[1].fx = [newFx("x1", "lowcut")]; s.clips[1].lines = { "x1.freq": [[0, 100], [30000, 4000]] }; }], ["the master's volume line", (s) => { s.master.lines = { volume: [[0, -18], [90000, 0]] }; }], ["a line of the master's effect", (s) => { s.master.fx = [newFx("x1", "highcut")]; s.master.lines = { "x1.freq": [[0, 300], [90000, 12000]] }; }]]) await safely(name, async () => {
		const s = usual(), base = usual(); set(s); if (s.clips[1].fx) base.clips[1].fx = s.clips[1].fx; if (s.master.fx) base.master.fx = s.master.fx; const B = read(s); heard(name, "it", whole(read(base)), B); await same(name, B);
	});
	await safely("together", async () => {
		const s = usual(); s.tracks[0].fx = [newFx("x1", "eq"), newFx("x2", "comp"), newFx("x3", "delay")]; s.tracks[0].sends = [{ to: "b2", volume: -6 }]; s.tracks[0].mods = [{ ...newMod("m1", "lfo"), to: [["x1.g2", .3]] }, { ...newMod("m2", "random"), to: [["pan", .2]] }]; s.tracks[0].lines = { "x3.mix": [[0, 10], [90000, 50]], volume: [[0, -6], [20000, 0]] };
		s.tracks[3].fx = [{ ...newFx("x1", "reverb"), mix: 100 }]; s.tracks[2].fx = [newFx("x1", "dist")]; s.master.fx = [newFx("x1", "comp")]; await same("together", read(s));
	});
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let bad = 0, all = 0; run((n, ok, got) => { all++; if (!ok) { bad++; process.exitCode = 1; } console.log(ok ? "ok  " : "BAD ", n, ok ? "" : JSON.stringify(got)?.slice(0, 600) ?? ""); }, path.join(__dirname, "../../app/out"), process.argv.slice(2)).then(() => console.log(`${all - bad}/${all} pass`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); }
