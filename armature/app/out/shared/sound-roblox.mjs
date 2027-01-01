// The sound of an animation for Roblox Studio (docs/roblox-sound.md): the whole design as plain data (`layoutOf`), what is missing or can't be done there, ids, suggestions, and what is to be baked.
// The file and the Luau that hold it: sound-roblox-file.mjs. For both sides, pure. Names, authors and links come from files and libraries, so they are untrusted wherever they are written.
import { BAKED, FX, MODS, RATE, SILENT, soundOf, voicesOf, heard, hitOf, endOf, gainOf, fadeAt, lineAt, paramOf } from "./sound.mjs";
import "./sound-kinds.mjs";
import { LIST as DYNAMICS } from "./sound-more/dynamics-list.mjs";
import { tailOf } from "./sound-dsp.mjs";

export { BAKED };
/** What Roblox takes when a sound is uploaded (create.roblox.com/docs/audio/assets, page of 2026-12-18, read 2026-12-30). */
export const UPLOAD = { kinds: ["mp3", "ogg", "wav", "flac"], bytes: 20e6, seconds: 420, rate: 48000, month: 100, monthVerified: 2000, read: "2026-12-30" };
/** AudioPlayer: Volume up to 10, PlaybackSpeed up to 20; AudioPitchShifter: Pitch from 0.5 to 2. A script in Studio holds 200,000 characters. */
export const ROBLOX = { volume: 10, speed: 20, shift: [.5, 2], script: 190000, voices: 20000 };

/** A name on one line, without what no file can hold. */
export const clean = (s, most = 200) => String(s ?? "").replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|[\ufffe\uffff]/g, "").replace(/[\s\0-\x1f\x7f\u2028\u2029]+/g, " ").trim().slice(0, most).replace(/[\ud800-\udbff]$/, "").trimEnd();
export const round = (v, n) => { const t = Number(v.toFixed(n)); return t === 0 ? 0 : t; };
const sec = (samples) => round(samples / RATE, 6), names = (l) => [...new Set(l)].join(", "), say = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

// --- fingerprints: whether something was baked from what is there now. No secret and no safety hangs on them ---
function print(value) {
	const s = JSON.stringify(value), half = (seed) => {
		let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
		a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, "0");
	};
	return half(0) + half(7919);
}
/** A record without what nobody hears. What came with 1.6.0 (modulators, sends, who is listened to) is only in it where it holds something, so what was baked or mixed before still fits. */
const heardIn = ({ id, at, track, group, link, name, mute, lock, height, tint, solo, out, roblox, robloxOf, mods, sends, ...rest }) => ({ ...rest, ...rest.fx?.some((f) => f.from === null) && { fx: rest.fx.map(({ from, ...f }) => from ? { ...f, from } : f) }, ...mods?.length && { mods }, ...sends?.length && { sends } });
const masterIn = ({ lines, ...m }) => ({ ...heardIn(m), ...Object.keys(lines).length && { lines } });
/** A track and the buses it goes through. */
const chainOf = (s, track) => { const l = []; for (let t = s.tracks.find((x) => x.id === track); t; t = t.out && s.tracks.find((x) => x.id === t.out)) l.push(t); return l; };
/** The modulators of a clip, a track or the master that move something. */
const movesOf = (r) => r.mods.filter((m) => m.on && m.to.some(([, n]) => n !== 0) && !(m.kind === "knob" && m.value === 0 && !r.lines[`${m.id}.value`]));
/** Effects of it that change something: switched on, and not standing where nothing happens, unless a line or a modulator moves them from there. */
const onOf = (r) => { const moved = new Set([...Object.keys(r.lines), ...movesOf(r).flatMap((m) => m.to.map(([k]) => k))].map((k) => k.split(".")[0])); return r.fx.filter((f) => f.on && (moved.has(f.id) || f.mix !== 0 && !(f.kind === "eq" && !f.g1 && !f.g2 && !f.g3 && !f.g4) && !(f.kind === "width" && f.width === 100 && !f.swap))); };
/** The sends of these tracks that let something through: [the bus, …], and all those go through in turn. */
const sentTo = (s, chain) => { const l = new Set(), go = (t) => { for (const x of t.sends) if (x.volume > SILENT) for (const b of chainOf(s, x.to)) if (!l.has(b) && !chain.includes(b)) { l.add(b); go(b); } }; for (const t of chain) go(t); return [...l]; };
/** The tracks and buses that effects and modulators on the way of a clip listen to. */
const listened = (s, records) => [...new Set(records.flatMap((r) => [...onOf(r), ...movesOf(r)]).map((x) => x.from).filter(Boolean))].map((id) => s.tracks.find((t) => t.id === id)).filter(Boolean);
/** What a clip is, wherever it stands: its sounds, its settings and all it goes through. Where a line or a modulator of a track is on its way, or something listens to another track, the place counts too. */
function clipPrint(s, c, fps) {
	const sha = (id) => s.files.find((f) => f.id === id)?.sha, chain = chainOf(s, c.track), sent = sentTo(s, chain), way = [...chain, ...sent, s.master], whom = listened(s, [c, ...way]);
	const own = (c) => { const p = c.pattern === null ? null : s.patterns.find((x) => x.id === c.pattern); return { ...heardIn(c), file: sha(c.file), pattern: p && { ...heardIn(p), rows: p.rows.map((r) => ({ ...r, id: 0, name: "", file: sha(r.file) })), fps: p.unit === "frames" ? fps : 0 } }; };
	const more = []; if (sent.length) more.push(sent.map((t) => [t.id, t.out, heardIn(t)]));
	if (whom.length) { const into = new Set(whom.map((t) => t.id)), feeds = (t) => chainOf(s, t.id).concat(sentTo(s, chainOf(s, t.id))).some((x) => into.has(x.id)), from = s.tracks.filter(feeds), on = new Set(from.map((t) => t.id)); more.push(from.map((t) => [t.id, t.out, t.mute, t.solo, heardIn(t)]), s.clips.filter((x) => on.has(x.track) && !x.mute).map((x) => [x.track, x.at, own(x)])); }
	return print([own(c), chain.map((t) => heardIn(t)), masterIn(s.master), whom.length || movesOf(c).some((m) => m.kind !== "env" && m.kind !== "knob") || way.some((t) => Object.keys(t.lines).length || movesOf(t).length) ? c.at : 0, ...more]);
}
/** The whole mix between two times (seconds): what master.robloxOf holds when master.roblox is the id of exactly this mix. */
export function mixPrint(doc, { from, to }) {
	const s = soundOf(doc); return print([s.files.filter((f) => f.source?.place !== BAKED).map((f) => [f.id, f.sha]), s.tracks.map((t) => [t.id, t.out, t.mute, t.solo, heardIn(t)]), s.clips.map((c) => [c.track, c.at, c.mute, heardIn(c)]), s.patterns, masterIn(s.master), doc.comp.fps, round(from, 6), round(to, 6)]);
}

/** The mark of an animation in Roblox Studio: from the moment it was made, so it stays through every save, and no other animation has it by its name alone. */
export const markOf = (doc) => print(["Armature", doc.meta?.created ?? doc.meta?.name ?? null]);

/** The part that goes to Roblox, in seconds: the animation there begins with it. The same choice as for the keys (to-roblox.js). */
export const rangeOf = (doc, part = "work") => part === "all" ? { from: 0, to: doc.comp.length } : { from: doc.comp.workArea[0], to: doc.comp.workArea[1] };

// --- volume ---
/** How loud a voice is `n` samples after its start: everything taken in that Roblox hasn't got, but not the effects. */
function loudness(s, c, chain, v) {
	const all = [s.master, ...chain], still = all.reduce((g, t) => t.lines.volume?.length ? g : g * gainOf(t.volume), gainOf(v.volume)), moving = all.filter((t) => t.lines.volume?.length), end = endOf(c);
	return (n) => {
		const x = v.start + n, at = x - c.at; let g = still, db = lineAt(c.lines.volume, at); if (db !== null) g *= gainOf(db);
		for (const t of moving) { db = lineAt(t.lines.volume, x); g *= db <= SILENT || t.volume <= SILENT ? 0 : gainOf(t.volume + db); }
		if (c.fadeIn > 0 && at < c.fadeIn) g *= fadeAt(c.fadeInCurve, at / c.fadeIn); if (c.fadeOut > 0 && x > end - c.fadeOut) g *= fadeAt(c.fadeOutCurve, (end - x) / c.fadeOut); return g;
	};
}
/** Points with straight lines between them that stay within 1 % of the loudest place: [[samples after the start, volume], …], or null when it never changes. `at`: where a curve may have a corner or a jump. */
function pointsOf(gain, length, at) {
	const own = [0, length, ...at.flatMap((x) => [x - 1, x])].filter((x) => x >= 0 && x <= length).sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > .5), out = []; let most = 1e-9;
	for (let i = 0; i < own.length; i++) for (let k = 0; k < 8; k++) most = Math.max(most, gain(own[i] + ((own[i + 1] ?? own[i]) - own[i]) * k / 8));
	const near = most * .01, least = RATE / 500;
	const between = (a, ga, b, gb, deep) => {
		let far = 0; for (const u of [.1, .25, .5, .75, .9]) far = Math.max(far, Math.abs(gain(a + (b - a) * u) - (ga + (gb - ga) * u)));
		if (deep > 0 && b - a > least && far > near) { const m = (a + b) / 2, gm = gain(m); between(a, ga, m, gm, deep - 1); between(m, gm, b, gb, deep - 1); } else out.push([b, gb]);
	};
	out.push([0, gain(0)]); for (let i = 1; i < own.length; i++) between(own[i - 1], gain(own[i - 1]), own[i], gain(own[i]), 9);
	const l = []; for (const p of out) { // a point on the straight way between its neighbours says nothing
		while (l.length > 1) { const [a, ga] = l.at(-2), [b, gb] = l.at(-1); if (Math.abs(ga + (p[1] - ga) * (b - a) / (p[0] - a) - gb) > near * .02) break; l.pop(); } l.push(p);
	}
	return l.every((p) => Math.abs(p[1] - l[0][1]) <= near * .02) ? null : l;
}

// --- what Roblox can't do ---
/** What is left to do to the pitch of a voice whose length and pitch go apart, as a factor. */
const shiftOf = (v) => round(2 ** (v.stretch.pitch / 12) / v.stretch.speed, 5);
/** For one clip: [[a sentence, whether baking helps], …]. */
function lostIn(s, c, chain, voices) {
	const l = [], fx = (r) => names(onOf(r).map((f) => FX[f.kind].name)), panned = (r) => r.pan || r.lines.pan?.length || movesOf(r).some((m) => m.to.some(([k]) => k === "pan")), pans = panned(c) || voices.some((v) => v.pan !== 0) || chain.some(panned) || panned(s.master);
	/** What moves by itself on a clip, a track, a bus or the master, and who is listened to there. Volume as a line goes over as points. */
	const moving = (r, whose) => {
		const called = (k) => k === "volume" ? "Volume" : k === "pitch" ? "Pitch" : `${paramOf(r.fx, r.mods, k)?.[1]} of ${FX[r.fx.find((f) => f.id === k.split(".")[0])?.kind]?.name ?? MODS[r.mods.find((m) => m.id === k.split(".")[0])?.kind]?.name}`;
		const on = new Set([...onOf(r), ...movesOf(r)].map((x) => x.id)), lines = Object.keys(r.lines).filter((k) => k === "pitch" || on.has(k.split(".")[0])), mods = movesOf(r).filter((m) => m.to.some(([k, n]) => n !== 0 && k !== "pan" && (!k.includes(".") || on.has(k.split(".")[0]))));
		if (lines.length) l.push([`The automation of ${whose} is missing there: ${names(lines.map(called))}.`, true]);
		if (mods.length) l.push([`The modulation of ${whose} is missing there: ${mods.map((m) => `${MODS[m.kind].name} on ${names(m.to.filter(([k]) => k !== "pan").map(([k]) => called(k)))}`).join("; ")}.`, true]);
		for (const t of listened(s, [r])) l.push([`Something on ${whose} listens to ${t.kind === "bus" ? "the bus" : "the track"} “${clean(t.name, 60)}”. That is missing there; baked, it stays as it is here.`, true]);
	}, whoseOf = (t) => `${t.kind === "bus" ? "the bus" : "its track"} “${clean(t.name, 60)}”`;
	if (c.reverse) l.push(["It is played backwards. Roblox can't do that, so it is left out there.", true]);
	const other = voices.filter((v) => v.stretch).map((v) => shiftOf(v)).filter((x) => x !== 1);
	if (other.some((x) => x < ROBLOX.shift[0] || x > ROBLOX.shift[1])) l.push(["Its length is changed far more than its pitch. Roblox can only make up for one octave, so its pitch is wrong there.", true]);
	else if (other.length) l.push(["Its length is changed without its pitch. Roblox does that in its own way, which sounds a little different.", true]);
	if (c.side !== "both") l.push([`Only its ${c.side} side is played here. Roblox plays both.`, true]);
	if (onOf(c).length) l.push([`Its effects are missing there: ${fx(c)}.`, true]);
	for (const t of chain) if (onOf(t).length) l.push([`The effects of ${whoseOf(t)} are missing there: ${fx(t)}.`, true]);
	if (onOf(s.master).length) l.push([`The effects of the master are missing there: ${fx(s.master)}.`, true]);
	moving(c, "this clip"); for (const t of chain) moving(t, whoseOf(t)); moving(s.master, "the master");
	for (const t of chain) for (const x of t.sends) { const b = x.volume > SILENT && s.tracks.find((y) => y.id === x.to); if (b) l.push([`What ${whoseOf(t)} sends to the bus “${clean(b.name, 60)}” is missing there${fx(b) ? `: ${fx(b)}` : ""}.`, true]); }
	if (voices.some((v) => v.rate > ROBLOX.speed)) l.push(["It is played more than 20 times as fast. Roblox stops at 20.", true]);
	if (pans) l.push(["Left and right are left out: in the game it comes from where the character is.", false]);
	return l;
}
/** How long the effects a clip goes through ring on after it, in seconds: by its longest way, sends too. */
export function ringOf(s, c) { const way = (id) => { const t = s.tracks.find((x) => x.id === id); return t ? tailOf(t.fx) + Math.max(way(t.out), ...t.sends.filter((x) => x.volume > SILENT).map((x) => way(x.to))) : tailOf(s.master.fx); }; return Math.min(30, (tailOf(c.fx) + way(c.track)) / RATE); }
const calledOf = (s, c) => clean(c.name) || clean(s.files.find((f) => f.id === c.file)?.name ?? s.patterns.find((p) => p.id === c.pattern)?.name) || "Sound";

/** How many of one sound are heard at the same time at most; one that rings past the end of a loop meets the next pass. */
function together(list, loop) {
	const ends = []; for (const e of list) for (let k = 0; k < (loop > 0 ? Math.min(12, Math.ceil(e.length / loop) + 1) : 1); k++) ends.push([e.start + k * loop, 1], [e.start + k * loop + e.length, -1]);
	ends.sort((a, b) => a[0] - b[0] || a[1] - b[1]); let n = 0, most = 1; for (const [, d] of ends) most = Math.max(most, n += d); return most;
}

/**
 * The sound design as plain data; times in seconds, counted from the animation's first moment (`from` in the document).
 * o: part ("work", as the keys are exported, or "all"), mixed (one sound with everything in it).
 * { name, mark (markOf), fps, from, length, loop, mixed, voices, sounds, notes, silent }. A voice: { key, clip, name, sound (a file's id), soundName, roblox (its id there, or null), start, frame, hit, hitFrame, trim: [from, to] inside the
 * sound, length, speed (PlaybackSpeed), pitch (what is left to do to the pitch, as a factor; 1 = nothing), reverse, volume (1 = as it is; the loudest it gets), points: null or [[seconds after its start, volume], …], pan,
 * side, fadeIn, fadeOut: null or { length, curve }, track, group, baked, exact: true or the sentences on what Roblox can't do, bake: whether baking helps }.
 * `sounds`: each used sound once, with what is known of it; `notes`: what holds for all; `silent`: what isn't heard, and why. Mixed: `print` is the fingerprint of the mix as it is now.
 */
export function layoutOf(doc, { part = "work", mixed = false } = {}) {
	const s = soundOf(doc), { fps, loop } = doc.comp, range = rangeOf(doc, part), a = range.from * RATE, b = range.to * RATE, voices = [], notes = [], silent = [], tracks = new Map(s.tracks.map((t) => [t.id, t])), files = new Map(s.files.map((f) => [f.id, f]));
	const base = { name: clean(doc.meta?.name, 90) || "Animation", mark: markOf(doc), fps, from: range.from, length: round(range.to - range.from, 6), loop: loop === true, mixed }, frame = (x) => round(x * fps / RATE, 3);
	const labels = new Map(), taken = new Set(), label = (f) => { if (!labels.has(f.id)) { const n = clean(f.name, 80) || "Sound"; let k = n; for (let i = 2; taken.has(k.toLowerCase()); i++) k = `${n} ${i}`; taken.add(k.toLowerCase()); labels.set(f.id, k); } return labels.get(f.id); };
	let past = 0, before = 0, gains = 0, ring = 0;
	for (const c of s.clips) {
		if (!mixed && voices.length > ROBLOX.voices) break; // too many already: whyNot says so
		const t = tracks.get(c.track), chain = chainOf(s, c.track), called = calledOf(s, c), why = c.mute ? "The clip is muted." : !heard(s, t) ? "Its track is muted, or another one is on solo." : null;
		if (why) { if (c.at < b && endOf(c) > a) silent.push({ clip: c.id, name: called, why }); continue; }
		const all = voicesOf(s, c, fps).map((v) => ({ v, length: v.stop === null ? v.length : Math.min(v.length, v.stop - v.start) })).filter(({ v, length }) => length > 0 && v.start < b - .5 && v.start + length > a + .5); if (!all.length) continue;
		const loud = all.filter(({ v }) => v.volume > SILENT); if (!loud.length || chain.some((x) => !x.lines.volume?.length && x.volume <= SILENT) || s.master.volume <= SILENT) { silent.push({ clip: c.id, name: called, why: "Its volume is at the very bottom." }); continue; }
		const lost = lostIn(s, c, chain, loud.map((x) => x.v)), whose = { clip: c.id, track: clean(t.name), group: c.group }, mark = lost.some((x) => x[1]) ? clipPrint(s, c, fps) : null, baked = mark && s.files.find((f) => f.source?.place === BAKED && f.source.title === mark); ring = Math.max(ring, ringOf(s, c));
		if (baked && !mixed) { // the whole clip as one sound, with all it goes through in it
			const cut = Math.max(0, a - c.at), start = c.at + cut - a, hit = Math.max(start, hitOf(s, c) - a), left = lost.filter((x) => !x[1]).map((x) => x[0]); if (cut) before++; if (c.at + baked.frames > b + 480) past++;
			voices.push({ key: c.id, ...whose, name: called, sound: baked.id, soundName: label(baked), roblox: baked.roblox, start: sec(start), frame: frame(start), hit: sec(hit), hitFrame: frame(hit), trim: [sec(cut), sec(baked.frames)], length: sec(baked.frames - cut), speed: 1, pitch: 1, reverse: false, volume: 1, points: null, pan: 0, side: "both", fadeIn: null, fadeOut: null, baked: true, exact: left.length ? left : true, bake: false }); continue;
		}
		for (const { v, length } of loud) {
			const f = files.get(v.file), gain = loudness(s, c, chain, v), cut = Math.max(0, a - v.start), long = length - cut, start = v.start + cut - a, hit = Math.max(start, v.hit - a);
			const places = [c.at + c.fadeIn, endOf(c) - c.fadeOut, endOf(c), ...(c.lines.volume ?? []).map((p) => c.at + p[0]), ...[s.master, ...chain].flatMap((x) => (x.lines.volume ?? []).map((p) => p[0]))].map((x) => x - v.start - cut);
			const points = pointsOf((n) => gain(n + cut), long, places), most = points ? Math.max(...points.map((p) => p[1])) : gain(cut); if (most <= 0) continue;
			const begin = v.reverse ? v.to - cut * v.rate : v.from + cut * v.rate, end = begin + (v.reverse ? -1 : 1) * long * v.rate, sentences = lost.map((x) => x[0]); if (most > ROBLOX.volume) sentences.push("It is more than 10 times as loud as its file. Roblox stops at 10.");
			if (cut) before++; if (v.start + length > b + 480) past++; gains += most;
			voices.push({ key: v.key, ...whose, name: called, sound: f.id, soundName: label(f), roblox: f.roblox, start: sec(start), frame: frame(start), hit: sec(hit), hitFrame: frame(hit), trim: [sec(Math.max(0, Math.min(begin, end))), sec(Math.min(f.frames, Math.max(begin, end)))], length: sec(long), speed: round(v.rate, 6), pitch: v.stretch ? shiftOf(v) : 1, reverse: v.reverse,
				volume: round(most, 5), points: points && points.map(([x, g]) => [sec(x), round(g, 5)]), pan: round(v.pan, 2), side: v.side, fadeIn: c.fadeIn ? { length: sec(c.fadeIn), curve: c.fadeInCurve } : null, fadeOut: c.fadeOut ? { length: sec(c.fadeOut), curve: c.fadeOutCurve } : null, baked: false, exact: sentences.length ? sentences : true, bake: lost.some((x) => x[1]) });
		}
	}
	voices.sort((x, y) => x.start - y.start || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
	if (mixed) {
		const now = mixPrint(doc, range), good = s.master.roblox !== null && s.master.robloxOf === now, end = round(voices.reduce((n, v) => Math.max(n, v.start + v.length), base.length) + ring, 6);
		if (s.master.roblox !== null && !good) notes.push("The mixed sound that was uploaded is no longer what you hear here. Save it again and upload the new one.");
		if (!voices.length) return { ...base, print: now, voices: [], sounds: [], notes, silent };
		const exact = ["Left and right are left out: in the game it comes from where the character is.", "When the animation runs faster or slower, the whole sound gets higher or lower with it."];
		const v = { key: "mix", clip: null, track: "", group: null, name: base.name, sound: "mix", soundName: "Mix", roblox: good ? s.master.roblox : null, start: 0, frame: 0, hit: 0, hitFrame: 0, trim: [0, end], length: end, speed: 1, pitch: 1, reverse: false, volume: 1, points: null, pan: 0, side: "both", fadeIn: null, fadeOut: null, baked: true, exact, bake: false };
		return { ...base, print: now, voices: [v], sounds: [{ id: "mix", name: "Mix", roblox: v.roblox, length: end, uses: 1, together: base.loop ? together([v], base.length) : 1, source: null, baked: true }], notes, silent };
	}
	if (base.loop && past) notes.push(`${say(past, "sound runs", "sounds run")} past the end of the loop. In Roblox ${past === 1 ? "it rings" : "they ring"} on into the next pass; here the loop cuts ${past === 1 ? "it" : "them"} off.`);
	if (before) notes.push(`${say(before, "sound has", "sounds have")} already begun when the animation starts, so ${before === 1 ? "it starts" : "they start"} in the middle.`);
	if (s.master.limiter && gains > 1 && voices.length > 1) notes.push("The limiter is left out. Where many loud sounds meet, Roblox can be louder than here.");
	const through = new Map(); for (const c of s.clips) { const n = voices.filter((v) => v.clip === c.id).length; if (n) for (const t of chainOf(s, c.track)) through.set(t, (through.get(t) ?? 0) + n); } const shared = [...through].filter(([, n]) => n > 1).flatMap(([t]) => onOf(t)).concat(voices.length > 1 ? onOf(s.master) : []);
	if (shared.some((f) => f.kind === "comp" || f.kind === "dist" || Object.hasOwn(DYNAMICS, f.kind))) notes.push("A compressor or distortion on a track, a bus or the master works on all its sounds together. Only one mixed sound has it exactly as here; baked clips come close.");
	const by = new Map(); for (const v of voices) if (by.has(v.sound)) by.get(v.sound).push(v); else by.set(v.sound, [v]);
	const sounds = [...by].map(([id, mine]) => { const f = files.get(id); return { id, name: mine[0].soundName, roblox: f.roblox, length: sec(f.frames), uses: mine.length, together: together(mine, base.loop ? base.length : 0), source: f.source, baked: f.source?.place === BAKED }; });
	return { ...base, voices, sounds, notes, silent };
}

/** The sounds without an id: [{ id (a file's, or "mix"), name, uses, length, baked }]. They stay silent in the game until they have one. */
export const missingOf = (doc, o) => layoutOf(doc, o).sounds.filter((x) => x.roblox === null).map(({ id, name, uses, length, baked }) => ({ id, name, uses, length, baked }));

/** What there is to bake: clips that Roblox can't play as they are here, the same ones together. [{ print, clips, name, why, from, to (samples), tail (seconds that still ring), file: the baked sound's record or null }]. */
export function bakesOf(doc, { part = "work" } = {}) {
	const s = soundOf(doc), { from, to } = rangeOf(doc, part), by = new Map();
	for (const c of s.clips) {
		if (c.mute || c.at >= to * RATE || endOf(c) <= from * RATE || !heard(s, s.tracks.find((t) => t.id === c.track))) continue;
		const chain = chainOf(s, c.track), voices = voicesOf(s, c, doc.comp.fps).filter((v) => v.volume > SILENT), why = voices.length ? lostIn(s, c, chain, voices).filter((x) => x[1]).map((x) => x[0]) : []; if (!why.length) continue;
		const mark = clipPrint(s, c, doc.comp.fps), had = by.get(mark); if (had) { had.clips.push(c.id); continue; }
		const last = Math.max(endOf(c), ...voices.map((v) => v.start + (v.stop === null ? v.length : Math.min(v.length, v.stop - v.start))));
		by.set(mark, { print: mark, clips: [c.id], name: calledOf(s, c), why, from: c.at, to: Math.ceil(last), tail: ringOf(s, c), file: s.files.find((f) => f.source?.place === BAKED && f.source.title === mark) ?? null });
	}
	return [...by.values()];
}
/** Baked sounds that fit nothing any more, because the clip was changed after it. */
export function oldBakes(doc) { const s = soundOf(doc), all = s.files.filter((f) => f.source?.place === BAKED); if (!all.length) return all; const now = new Set(s.clips.map((c) => clipPrint(s, c, doc.comp.fps))); return all.filter((f) => !now.has(f.source.title)); }
/** Why a sound can't be uploaded as it is, in a sentence; null when it can. */
export const tooBig = (seconds, bytes) => seconds >= UPLOAD.seconds ? "It is longer than the 7 minutes Roblox takes." : bytes >= UPLOAD.bytes ? "It is larger than the 20 MB Roblox takes. Turn it into an MP3 or OGG first." : null;

// --- ids and suggestions ---
/** The id in what somebody typed or pasted: a number, rbxassetid://…, a link to create.roblox.com or roblox.com. null when there is none. */
export function readId(text) {
	const t = String(text ?? "").trim(), m = /^(?:rbxassetid:\/\/)?(\d{1,16})$/i.exec(t) ?? /^(?:https?:\/\/)?(?:www\.|create\.)?roblox\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:store\/asset|marketplace\/asset|dashboard\/creations\/store|dashboard\/assets|library|catalog|asset)\/(\d{1,16})(?:[/?#]|$)/i.exec(t) ?? /^(?:https?:\/\/)?(?:www\.|assetgame\.|create\.)?roblox\.com\/asset\/?\?(?:[^#]*&)?id=(\d{1,16})(?:[&#]|$)/i.exec(t);
	const n = m ? Number(m[1]) : 0; return Number.isSafeInteger(n) && n > 0 ? n : null;
}
/** The sounds with an id in the owner's list (library.md of the roblox-sound skill: tables with Name, Id, Length, …): [{ id, name, group, length (s, or null), notes }]. */
export function readLibrary(markdown) {
	const out = [], seen = new Set(); let head = null;
	for (const row of String(markdown).slice(0, 4e6).split("\n")) {
		if (!row.trimStart().startsWith("|")) { head = null; continue; } const cells = row.trim().replace(/^\||\|$/g, "").split("|").map((c) => clean(c, 600)); if (cells.every((c) => /^[:\- ]*$/.test(c))) continue;
		if (!head) { const at = (...w) => cells.findIndex((c) => w.some((x) => c.toLowerCase().startsWith(x))); head = { name: at("name"), id: at("id"), length: at("length"), group: at("class", "creator"), notes: at("moments", "notes", "mood") }; continue; }
		if (head.name < 0 || head.id < 0) continue; const cell = (k) => head[k] < 0 ? "" : cells[head[k]] ?? "", ids = cell("id").match(/(?<!\d)\d{6,16}(?!\d)/g) ?? [], lengths = cell("length").match(/\d+(?:\.\d+)?/g) ?? [];
		ids.forEach((id, i) => { const n = Number(id); if (seen.has(n) || !Number.isSafeInteger(n)) return; seen.add(n); out.push({ id: n, name: cell("name"), group: cell("group"), length: Number(lengths[lengths.length === ids.length ? i : 0] ?? 0) || null, notes: cell("notes") }); });
	}
	return out;
}
const DULL = new Set("the and with for from sound sounds sfx fx effect effects audio file final new mix loop take wav mp3 ogg free sample hit one two big small very not into over after".split(" "));
const wordsOf = (t) => [...new Set(String(t ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z]{3,}/g) ?? [])].map((w) => w.length > 4 ? w.replace(/(?:ing|es|s)$/, "") : w).filter((w) => !DULL.has(w));
/** Sounds that already have an id and could stand in for this one, the best first: [{ id, name, length, score, why }]. Only ever a suggestion: nobody has listened to it. */
export function suggest(file, library, most = 3) {
	const own = wordsOf(file.name), more = wordsOf(`${file.source?.title ?? ""} ${file.tags ?? ""}`).filter((w) => !own.includes(w)), long = file.frames ? file.frames / RATE : null, out = []; if (!own.length && !more.length) return out;
	for (const x of library) {
		const name = wordsOf(x.name), rest = wordsOf(`${x.group} ${x.notes}`), hits = [], count = (list, w) => { let n = 0; for (const word of list) { const g = name.includes(word) ? 1 : rest.includes(word) ? .5 : 0; if (g) { n += g * w; hits.push(word); } } return n; };
		const words = (count(own, 1) + count(more, .4)) / (own.length + more.length * .4); if (words <= 0) continue; const near = long && x.length ? Math.min(long, x.length) / Math.max(long, x.length) : .3, score = words * .75 + near * .25; if (score < .25) continue;
		out.push({ id: x.id, name: x.name, length: x.length, score: round(score, 3), why: `${hits.length === 1 ? "the word" : "the words"} ${hits.join(", ")}${x.length ? `; ${x.length} s long${long ? `, yours is ${round(long, 2)} s` : ""}` : ""}` });
	}
	const seen = new Set(); return out.sort((x, y) => y.score - x.score || x.id - y.id).filter((x) => !seen.has(x.name) && seen.add(x.name)).slice(0, most);
}
