// What a file may bring: every new field (effects of every area, mods, sends, from, lines by key, made) and hostile values for them. Each is refused with one plain sentence, or read and written back the same;
// no hang, nothing reaches Object.prototype, the limits hold, and an old document is written as it was. Plain node, no window. Alone: `node tools/tests/sound-all-files.cjs`.
const { spent } = require("./lib-clock.cjs");
const J = JSON.stringify, path = require("node:path"), { pathToFileURL } = require("node:url");
/** An animation, a scene and a 2D project with sound as the released 1.5.1 wrote them (commit 0b84202, both its bundles alike), and their sound by itself. Don't record them again. */
const WRITTEN = require("./sound-151.json"), OLD = JSON.stringify(JSON.parse(WRITTEN.animation).sound);
async function run(check, root) {
	const at = (f) => import(pathToFileURL(path.join(root, "shared", f)).href), S = await at("sound.mjs"), { FX, MODS, MODS_MOST, FX_MOST, TARGETS_MOST, newFx, newMod, fromUnit } = await at("sound-fx.mjs");
	const chance = (seed) => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
	const rnd = chance(77), below = (n) => Math.floor(rnd() * n), pick = (l) => l[below(l.length)], copy = (x) => JSON.parse(J(x)), protos = [Object.prototype, Array.prototype, Function.prototype, String.prototype, Number.prototype], before = protos.map((p) => Reflect.ownKeys(p).map(String).join());
	/** { sound } or { why } (the sentence it was refused with) or { crash }; `ms` how long it took. */
	const read = (raw) => {
		class No extends Error {} const t = spent(), c = performance.now(); let out;
		try { out = { sound: S.parse(raw, { fail: (x) => { throw new No(x); } }) ?? S.soundOf({}) }; } catch (e) { out = e instanceof No ? { why: e.message } : { crash: String(e.stack ?? e).slice(0, 400) }; }
		out.ms = spent() - t; out.clock = performance.now() - c; return out;
	};
	const plainSentence = (t) => typeof t === "string" && t.length > 8 && t.length <= 300 && !/[\n\r\0]|TypeError|undefined is|Cannot read|\[object/.test(t);
	/** Read, written and read again: the same; else what is wrong. */
	const round = (s) => {
		const a = J(S.out(s)), again = read(JSON.parse(a)); if (!again.sound) return again.why ?? again.crash; if (J(S.out(again.sound)) !== a) return "written a second time it is different"; if (J(again.sound) !== J(s)) return "read again it is different"; return S.wrongIn(s);
	};

	// --- documents with everything in them ------------------------------------------------------------------------------------------------------------
	const value = (p) => Array.isArray(p[6]) ? p[2] + below(p[3] - p[2] + 1) : p[5] === "" && p[0] === "seed" ? below(p[3] + 1) : +fromUnit(p, pick([0, 1, rnd(), rnd()])).toFixed(3);
	const effect = (id, kind) => ({ ...newFx(id, kind), on: rnd() < .8, ...FX[kind].listens && { from: pick([null, "t9"]) }, ...Object.fromEntries(FX[kind].params.map((p) => [p[0], value(p)])) });
	const source = (id, kind, targets) => ({ ...newMod(id, kind), on: rnd() < .8, ...MODS[kind].listens && { from: pick([null, "t9"]) }, ...Object.fromEntries(MODS[kind].params.map((p) => [p[0], value(p)])), to: [...new Set(targets)].slice(0, TARGETS_MOST).map((k) => [k, +(2 * rnd() - 1).toFixed(3)]) });
	const line = (a, b, n = 3) => Array.from({ length: n }, (_, i) => [i * 1000 + below(999), +(a + rnd() * (b - a)).toFixed(3), ...pick([[], ["smooth"], ["hold"]])]);
	const kinds = Object.keys(FX), mods = Object.keys(MODS), file = { id: "f1", sha: "a".repeat(64), name: "Punch", ext: "wav", frames: 48000 };
	/** A row of effects and sources with lines for some of their parameters. */
	const rig = (fx, what = {}) => {
		const keys = [], lines = {}; for (const f of fx) for (const p of FX[f.kind].params) keys.push([`${f.id}.${p[0]}`, p]); const ms = Array.from({ length: Math.min(mods.length, MODS_MOST) }, (_, i) => source(`m${i + 1}`, mods[i], [pick(["volume", "pan", ...what.pitch && !MODS[mods[i]].listens ? ["pitch"] : []]), ...keys.length ? [pick(keys)[0], pick(keys)[0]] : []]));
		for (const [k, p] of keys) if (rnd() < .25) lines[k] = line(p[2], p[3]); const value = MODS.knob?.params[0]; const knob = ms.find((m) => m.kind === "knob"); if (knob && value) lines[`${knob.id}.value`] = line(value[2], value[3]);
		for (const k of ["volume", "pan", ...what.pitch ? ["pitch"] : []]) if (rnd() < .5) lines[k] = line(...S.LIMITS[k]); return { fx, mods: ms, lines };
	};
	const document = () => {
		const order = [...kinds].sort(() => rnd() - .5), rows = []; for (let i = 0; i < order.length; i += FX_MOST) rows.push(order.slice(i, i + FX_MOST));
		const tracks = [{ id: "t9", name: "Source" }, { id: "b1", name: "Bus", kind: "bus", ...rig([effect("x1", pick(kinds))]) }, { id: "b2", name: "Last", kind: "bus" }, ...rows.map((r, i) => ({ id: `t${10 + i}`, name: `With ${i}`, out: "b1", ...rig(r.map((k, j) => effect(`x${j + 1}`, k))), sends: [{ to: "b1", volume: +(-20 * rnd()).toFixed(2), before: rnd() < .5 }, { to: "b2" }] }))];
		// t9 must not be listened to by itself, and buses behind the tracks listen to nothing that comes after them
		const clip = rig([effect("x1", pick(kinds))], { pitch: true }), master = rig([effect("x1", pick(kinds))]); for (const x of [...tracks[1].fx, ...tracks[1].mods]) if (x.from) x.from = "t9";
		return { files: [file, ...S.MAKERS.map((by, i) => ({ id: `f${i + 2}`, sha: String(i % 10).repeat(64), name: by, ext: "wav", frames: 100, made: { by, version: 1 + below(1000), data: { seed: below(1e6), list: [1.5, true, null, "text", { deep: [[[]]] }], name: "é ☃ \" \\" } } }))],
			tracks, clips: [{ id: "c1", track: "t9", file: "f1", at: 100, length: 1000 }, { id: "c2", track: "t10", file: "f2", at: 5000, length: 50, ...clip }], master };
	};
	{
		const bad = []; let refused = 0, n = 0;
		for (let i = 0; i < 300; i++) { const raw = copy(document()), r = read(raw); n++; if (!r.sound) { refused++; bad.push(r.why ?? r.crash); continue; } const w = round(r.sound); if (w) bad.push(w); }
		check(`${n} documents with all ${kinds.length} effects, ${mods.length} sources, sends, listening, lines by key and ${S.MAKERS.length} makers: read, written and read again the same`, bad.length === 0, { refused, such: bad.slice(0, 4) });
		const missing = []; for (const by of S.MAKERS) { const r = read({ files: [{ ...file, made: { by, version: 3, data: { a: [1, { b: "c" }] } } }] }); if (!r.sound || J(r.sound.files[0].made) !== J({ by, version: 3, data: { a: [1, { b: "c" }] } }) || J(S.out(r.sound).files[0].made) !== J(r.sound.files[0].made)) missing.push([by, r.why ?? r.crash]); } check(`every maker (${S.MAKERS.join(", ")}): its recipe comes back word for word`, missing.length === 0, missing);
	}

	// --- refused, each with one plain sentence ------------------------------------------------------------------------------------------------------
	const base = () => ({ files: [file], tracks: [{ id: "t1", name: "One" }, { id: "t2", name: "Two" }, { id: "b1", name: "Bus", kind: "bus" }], clips: [{ id: "c1", track: "t1", file: "f1", at: 0, length: 100 }] });
	const onTrack = (o) => { const s = base(); Object.assign(s.tracks[0], o); return s; }, onClip = (o) => { const s = base(); Object.assign(s.clips[0], o); return s; }, onMaster = (o) => ({ ...base(), master: o }), withMade = (made) => ({ files: [{ ...file, made }] }), good = { by: "synth", version: 1, data: {} };
	const deep = (n) => { let x = 1; for (let i = 0; i < n; i++) x = [x]; return x; };
	const refused = (what, cases) => {
		const bad = []; for (const [how, raw] of cases) { const r = read(raw); if (r.sound) bad.push([how, "read"]); else if (r.crash) bad.push([how, r.crash.slice(0, 200)]); else if (!plainSentence(r.why)) bad.push([how, "no plain sentence", r.why.slice(0, 200)]); else if (r.ms > 1000) bad.push([how, "took ms", Math.round(r.ms)]); }
		check(`refused with one plain sentence: ${what} (${cases.length})`, bad.length === 0, bad.slice(0, 6));
	};
	const junk = [null, true, -1e308, 1e308, "x", "", [], {}, [1], { a: 1 }];
	for (const kind of kinds) {
		const fx = newFx("x1", kind), cases = [["an unknown field", onTrack({ fx: [{ ...fx, nope: 1 }] })], ["on as a word", onTrack({ fx: [{ ...fx, on: "yes" }] })], ["two with one id", onTrack({ fx: [fx, fx] })], ["a kind as a list", onTrack({ fx: [{ ...fx, kind: [kind] }] })]];
		for (const p of FX[kind].params) { const [k, , a, b] = p; for (const [how, v] of [["under", a - (b - a) * 1e-6 - 1e-9], ["over", b + (b - a) * 1e-6 + 1e-9], ["a word", "1"], ["nothing", null], ["a list", [a]], ...Array.isArray(p[6]) ? [["between two choices", a + .5]] : []]) cases.push([`${k} ${how}`, onTrack({ fx: [{ ...fx, [k]: v }] })]); cases.push([`a line of ${k} out of range`, onTrack({ fx: [fx], lines: { [`x1.${k}`]: [[0, b + Math.abs(b) + 1]] } })]); }
		if (FX[kind].listens) cases.push(["listening to nothing", onTrack({ fx: [{ ...fx, from: "t7" }] })], ["listening to itself", onTrack({ fx: [{ ...fx, from: "t1" }] })], ["from as a list", onTrack({ fx: [{ ...fx, from: ["t2"] }] })], ["a circle on a clip", onClip({ fx: [{ ...fx, from: "t1" }] })]); else cases.push(["from on one that does not listen", onTrack({ fx: [{ ...fx, from: "t2" }] })]);
		refused(`${FX[kind].name} (${kind})`, cases);
	}
	for (const kind of mods) {
		const m = newMod("m1", kind), on = (o) => onTrack({ mods: [{ ...m, ...o }] }), cases = [["an unknown field", on({ nope: 1 })], ["on as a number", on({ on: 1 })], ["two with one id", onTrack({ mods: [m, m] })], ["a kind as a list", on({ kind: [kind] })], ["to itself", on({ to: [[`m1.${MODS[kind].params[0][0]}`, .5]] })], ["to nothing", on({ to: [["x9.freq", .5]] })], ["to a field there is not", on({ to: [["x1.constructor", .5]] })], ["to __proto__", on({ to: [["__proto__", .5]] })], ["pitch on a track", on({ to: [["pitch", .5]] })], ["too much", on({ to: [["volume", 1.01]] })], ["no amount", on({ to: [["volume"]] })], ["a target twice", on({ to: [["volume", .1], ["volume", .2]] })], ["targets as an object", on({ to: {} })], ["too many targets", on({ to: Array.from({ length: TARGETS_MOST + 1 }, () => ["volume", 0]) })]];
		for (const [k, , a, b] of MODS[kind].params) cases.push([`${k} over`, on({ [k]: b + 1 })], [`${k} under`, on({ [k]: a - 1 })], [`${k} a word`, on({ [k]: "1" })]);
		if (MODS[kind].listens) cases.push(["listening to nothing", on({ from: "t7" })], ["listening to itself", on({ from: "t1" })], ["a clip's pitch by how loud a sound is", onClip({ mods: [{ ...m, to: [["pitch", .5]] }] })]); else cases.push(["from on one that does not listen", on({ from: "t2" })]);
		refused(`${MODS[kind].name} (${kind})`, cases);
	}
	refused("lists of effects and sources", [["too many effects", onTrack({ fx: Array.from({ length: FX_MOST + 1 }, (_, i) => newFx(`x${i + 1}`, "width")) })], ["a million effects", onTrack({ fx: Array(1e6).fill(newFx("x1", "width")) })], ["too many sources", onTrack({ mods: Array.from({ length: MODS_MOST + 1 }, (_, i) => newMod(`m${i + 1}`, "knob")) })], ["effects as an object", onTrack({ fx: {} })], ["a source as a number", onTrack({ mods: [1] })], ["an effect as null", onTrack({ fx: [null] })], ["an effect called __proto__", onTrack({ fx: [{ id: "x1", kind: "__proto__" }] })], ["a source called constructor", onTrack({ mods: [{ id: "m1", kind: "constructor" }] })], ["sources on the master that are a word", onMaster({ mods: "all" })]]);
	refused("sends", [["to no bus", onTrack({ sends: [{ to: "t2" }] })], ["to nothing", onTrack({ sends: [{ to: "b9" }] })], ["to itself", (() => { const s = base(); s.tracks[2].sends = [{ to: "b1" }]; return s; })()], ["twice", onTrack({ sends: [{ to: "b1" }, { to: "b1" }] })], ["seventeen", onTrack({ sends: Array.from({ length: 17 }, (_, i) => ({ to: `b${i}` })) })], ["an unknown field", onTrack({ sends: [{ to: "b1", x: 1 }] })], ["before as a word", onTrack({ sends: [{ to: "b1", before: "no" }] })], ["too loud", onTrack({ sends: [{ to: "b1", volume: 25 }] })], ["on a clip", onClip({ sends: [{ to: "b1" }] })], ["on the master", onMaster({ sends: [{ to: "b1" }] })], ["as an object", onTrack({ sends: { to: "b1" } })], ["a number", onTrack({ sends: [1] })]]);
	refused("lines by key", [["unknown name", onTrack({ lines: { loud: [[0, 0]] } })], ["__proto__", onTrack({ lines: JSON.parse('{"__proto__":[[0,0]]}') })], ["a key with two dots", onTrack({ lines: { "x1.a.b": [[0, 0]] } })], ["for nothing", onTrack({ lines: { "x1.freq": [[0, 100]] } })], ["pitch on a track", onTrack({ lines: { pitch: [[0, 0]] } })], ["pitch on the master", onMaster({ lines: { pitch: [[0, 0]] } })], ["a number too large for a file", JSON.parse('{"tracks":[{"id":"t1","name":"a","lines":{"volume":[[0,1e999]]}}]}')], ["20001 points", onTrack({ lines: { volume: Array.from({ length: 20001 }, (_, i) => [i, 0]) } })], ["a million points", onTrack({ lines: { volume: Array(1e6).fill([0, 0]) } })], ["twenty thousand names", onTrack({ lines: Object.fromEntries(Array.from({ length: 20000 }, (_, i) => [`x${i}.a`, [[0, 0]]])) })], ["a shape", onTrack({ lines: { volume: [[0, 0, "jump"]] } })], ["a word as a point", onTrack({ lines: { volume: ["0"] } })], ["as a list", onTrack({ lines: [1] })]]);
	refused("made", [["by someone else", withMade({ ...good, by: "me" })], ["by __proto__", withMade({ ...good, by: "__proto__" })], ["an unknown field", withMade({ ...good, x: 1 })], ["version 0", withMade({ ...good, version: 0 })], ["version 1001", withMade({ ...good, version: 1001 })], ["version 1.5", withMade({ ...good, version: 1.5 })], ["no data", withMade({ by: "synth", version: 1 })], ["data as a list", withMade({ ...good, data: [] })], ["data as a word", withMade({ ...good, data: "x" })], ["thirteen deep", withMade({ ...good, data: { a: deep(12) } })], ["a hundred thousand deep", withMade({ ...good, data: { a: deep(1e5) } })], ["too long", withMade({ ...good, data: { a: "x".repeat(65536) } })], ["ten million characters", withMade({ ...good, data: { a: "x".repeat(1e7) } })], ["a million numbers", withMade({ ...good, data: { a: Array(1e6).fill(0) } })], ["infinity", JSON.parse(`{"files":[{"id":"f1","sha":"${"a".repeat(64)}","name":"a","ext":"wav","frames":9,"made":{"by":"synth","version":1,"data":{"a":1e999}}}]}`)], ["__proto__ in data", JSON.parse(`{"files":[{"id":"f1","sha":"${"a".repeat(64)}","name":"a","ext":"wav","frames":9,"made":{"by":"synth","version":1,"data":{"a":{"__proto__":{"bad":1}}}}}]}`)], ["a list", withMade([])], ["a word", withMade("synth")]]);
	{
		// at the limits it is read
		const points = Array.from({ length: 20000 }, (_, i) => [i, 0]), sends = Array.from({ length: 16 }, (_, i) => ({ id: `b${i + 1}`, name: "b", kind: "bus" })), r = [["20000 points", onTrack({ lines: { volume: points } })], ["16 sends", { tracks: [{ id: "t1", name: "a", sends: sends.map((b) => ({ to: b.id })) }, ...sends] }], [`${FX_MOST} effects and ${MODS_MOST} sources`, onTrack({ fx: Array.from({ length: FX_MOST }, (_, i) => newFx(`x${i + 1}`, "width")), mods: Array.from({ length: MODS_MOST }, (_, i) => newMod(`m${i + 1}`, "knob")) })], ["data 12 deep", withMade({ ...good, data: { a: deep(11) } })], ["data of 65536 characters", withMade({ ...good, data: { a: "x".repeat(65536 - 8) } })]].map(([how, raw]) => { const x = read(raw); return [how, x.sound ? round(x.sound) : x.why ?? x.crash]; }).filter((x) => x[1]);
		check("at the limits it is read and comes back the same", r.length === 0, r);
	}

	// --- circles, through out, sends and listening ------------------------------------------------------------------------------------------------
	{
		const listener = kinds.find((k) => FX[k].listens), mod = mods.find((k) => MODS[k].listens), bad = []; let circles = 0;
		for (let i = 0; i < 3000; i++) {
			const ids = ["t1", "t2", "t3", "b1", "b2", "b3"], buses = ids.slice(3), edges = [], tracks = ids.map((id) => ({ id, name: id, ...id[0] === "b" && { kind: "bus" } }));
			for (const t of tracks) {
				if (rnd() < .4) { t.out = pick(buses); edges.push([t.id, t.out]); } if (rnd() < .3) { const to = pick(buses); t.sends = [{ to }]; edges.push([t.id, to]); }
				if (listener && rnd() < .15) { const from = pick(ids); t.fx = [{ ...newFx("x1", listener), from }]; edges.push([from, t.id]); } if (mod && rnd() < .15) { const from = pick(ids); t.mods = [{ ...newMod("m1", mod), from }]; edges.push([from, t.id]); }
			}
			const clips = []; if (listener && rnd() < .3) { const on = pick(ids.slice(0, 3)), from = pick(ids); clips.push({ id: "c1", track: on, file: "f1", at: 0, length: 9, fx: [{ ...newFx("x1", listener), from }] }); edges.push([from, on]); }
			const reach = (a, b, seen = new Set()) => edges.some(([x, y]) => x === a && (y === b || !seen.has(y) && (seen.add(y), reach(y, b, seen)))), circle = ids.some((id) => reach(id, id)), r = read({ files: [file], tracks, clips }); circles += circle;
			if (circle === !!r.sound || r.crash || r.why && !plainSentence(r.why)) bad.push({ circle, why: r.why ?? r.crash, edges });
		}
		check(`3000 webs of out, sends and listening: refused just when sound would go round in a circle (${circles} did)`, bad.length === 0, bad.slice(0, 3));
	}

	// --- random damage --------------------------------------------------------------------------------------------------------------------------------
	{
		const places = (x, list = [], holder = null, key = null) => { if (holder) list.push([holder, key]); if (x && typeof x === "object") for (const k of Object.keys(x)) places(x[k], list, x, k); return list; };
		const odd = () => pick([...junk, 0, -0, -1, 1.5, 2 ** 53, "__proto__", "constructor", "toString", "x1", "t9", "b1", "volume", "x1.mix", "a".repeat(5000), ["eq"], ["knob"], [null], [[0, 0]], { to: "b1" }, { __proto__: null }, JSON.parse('{"__proto__":{"polluted":1}}'), JSON.parse('{"constructor":{"prototype":{"polluted":1}}}'), deep(40), Array(20).fill(1)]);
		const bad = []; let accepted = 0, refusals = 0, slowest = 0; const docs = Array.from({ length: 20 }, () => J(document()));
		for (let i = 0; i < 20000; i++) {
			const raw = JSON.parse(pick(docs)), all = places(raw);
			for (let n = 1 + below(3); n; n--) { const [holder, key] = pick(all), how = below(6); if (how === 0) delete holder[key]; else if (how === 1 && typeof holder[key] === "number") holder[key] *= pick([-1, 1000, 1e-9]); else if (how === 2 && Array.isArray(holder)) holder.push(holder[key]); else if (how === 3 && !Array.isArray(holder)) holder[pick(["__proto__x", "extra", "constructor", "to", "from", "made", "sends", "mods", "x1.mix"])] = odd(); else holder[key] = odd(); }
			const r = read(JSON.parse(J(raw))); slowest = Math.max(slowest, r.ms); // through text, as a file is: a hole in a list cannot come from one
			if (r.crash) bad.push(["crash", r.crash]); else if (r.why !== undefined) { refusals++; if (!plainSentence(r.why)) bad.push(["no plain sentence", r.why.slice(0, 200)]); }
			else { accepted++; let w; try { w = round(r.sound); } catch (e) { w = String(e.stack).slice(0, 300); } if (w) bad.push(["read, then not the same", w]);
				for (const t of [...r.sound.tracks, ...r.sound.clips, r.sound.master]) for (const x of [...t.fx.map((f) => [f, FX]), ...t.mods.map((m) => [m, MODS])]) { const [f, T] = x; if (typeof f.kind !== "string" || f.from !== undefined && f.from !== null && typeof f.from !== "string") bad.push(["a kind or a from that is no word", J(f).slice(0, 200)]); else for (const [k, , a, b] of T[f.kind].params) if (!(f[k] >= a && f[k] <= b)) bad.push(["a value out of range", f.kind, k, f[k]]); } }
		}
		check(`20,000 damaged documents (${accepted} read, ${refusals} refused): never a crash, always a plain sentence or the same back`, bad.length === 0 && accepted > 100 && refusals > 1000, { bad: bad.length, such: bad.slice(0, 5) });
		check(`… none took longer than 500 ms (slowest ${slowest.toFixed(0)} ms)`, slowest < 500, slowest);
	}
	// the largest a document may be
	{
		const s = { files: [file], tracks: Array.from({ length: 500 }, (_, i) => i < 16 ? { id: `b${i + 1}`, name: "b", kind: "bus" } : { id: `t${i}`, name: "t", out: "b1", sends: Array.from({ length: 16 }, (_, j) => ({ to: `b${j + 1}` })) }), clips: Array.from({ length: 50000 }, (_, i) => ({ id: `c${i + 1}`, track: "t20", file: "f1", at: i * 10, length: 10 })) }, r = read(s);
		check(`500 tracks with 16 sends and 50,000 clips are read in under 5 s (${r.ms.toFixed(0)} ms)`, !!r.sound && r.ms < 5000, r.why ?? r.crash ?? r.ms);
	}
	const after = protos.map((p) => Reflect.ownKeys(p).map(String).join()); check("nothing reached Object, Array, Function, String or Number", J(after) === J(before) && ({}).polluted === undefined && ({}).bad === undefined, after.filter((x, i) => x !== before[i]));

	// --- old documents, and the new fields through the files of both bundles ------------------------------------------------------------------------
	{
		const r = read(JSON.parse(OLD)); check("the sound of an old document is written as it was, byte for byte", !!r.sound && J(S.out(r.sound)) === OLD, r.why ?? r.crash ?? J(S.out(r.sound)));
		const L = await require("./lib-bundles.cjs").open(root), meta = { name: "Dummy", author: "owner", ownerEdited: true, takeOf: null, take: null, note: "", created: "2026-01-02T03:04:05.000Z", modified: "2026-01-02T03:04:05.000Z" }, { takeOf, take, ...sceneMeta } = meta, comp = { fps: 30, length: 4, loop: false, workArea: [0, 4] };
		const bodies = [["animation", 5, { meta, comp, weapon: null, tracks: {}, statics: {}, handTrack: [], markers: [] }], ["scene", 5, { kind: "scene", meta: sceneMeta, comp, layers: [], tracks: {}, statics: {}, markers: [] }], ["2D project", 6, { kind: "draw", meta: sceneMeta, comp, stage: { width: 64, height: 64, background: null, pixel: false }, layers: [], tracks: {}, statics: {}, markers: [] }]], rich = copy(document());
		for (const [name, B] of [["window", L.W], ["main", L.M]]) {
			L.side(B); const open = (t) => JSON.parse(t).kind ? B.parseScene(t) : B.parse(t), write = (d) => d.kind ? B.serializeScene(d) : B.serialize(d), old = [], neu = [];
			for (const [what, n, body] of bodies) {
				const o = open(WRITTEN[what]); if (!o.ok) { old.push([what, o.error]); continue; } const t = write(o.doc); if (t !== WRITTEN[what] || JSON.parse(t).schema !== n) old.push([what, JSON.parse(t).schema, t.slice(0, 300)]);
				// a new document may need the newest number; ask with the highest this code takes
				let x = null; for (let k = n + 6; k >= n; k--) { x = open(J({ schema: k, ...body, sound: rich })); if (x.ok) break; } if (!x.ok) { neu.push([what, x.error]); continue; } const t2 = write(x.doc), y = open(t2); if (!y.ok || write(y.doc) !== t2 || J(x.doc.sound) !== J(read(rich).sound)) neu.push([what, y.error ?? "not the same"]);
			}
			check(`${name}: old files with sound keep their number and are written word for word`, old.length === 0, old); check(`${name}: a file with everything new in it opens, is written and opens the same`, neu.length === 0, neu);
		}
	}
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) { let bad = 0, all = 0; run((n, ok, got) => { all++; if (!ok) { bad++; process.exitCode = 1; } console.log(ok ? "ok  " : "BAD ", n, ok ? "" : J(got)?.slice(0, 900) ?? ""); }, path.join(__dirname, "../../app/out")).then(() => console.log(`${all - bad}/${all} pass`)).catch((e) => { process.exitCode = 1; console.log(e.stack.slice(0, 1500)); }); }
