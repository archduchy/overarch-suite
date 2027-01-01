// Mixes the sound of a document (docs/130-contract.md, B): one engine for playing, scrubbing, WAV and video, so what is heard is what comes out. Pure, for the worker, the page and plain node.
// It works in blocks of BLOCK samples on a count of its own that never goes back ("run"); a list says which place of the timeline each run is, so a loop goes round while the tails of the effects ring on.
// The ways a sound goes (`out`, sends, and what an effect listens to) are a graph without circles: each track runs after all that goes to it or is listened to by it. Where two ways of different lateness meet, the earlier one waits (Delay).
// Lines and modulators are worked out for the end of each block, at the place of the timeline that is just there, and everything goes there in a straight line: exactly in time, whatever comes late behind it.
// What the limiter and a distortion are late by is taken out by reading that much ahead: `late` below is always "how much later than here it comes out at the end".
import { SILENT, soundOf, voicesOf, spanOf, endOf, heard, isWide, routeOf, fadeAt, lineAt, panOf, gainOf } from "./sound.mjs";
import { movesOf, sumOf, bendOf, MOST } from "./sound-fx.mjs";
import "./sound-kinds.mjs";
import { RATE, BLOCK, LIMIT_LATE, read, readBent, Stretch, Chain, Limiter, lateOf, tailOf, memoryOf, ownOf, loadOf } from "./sound-dsp.mjs";
export { RATE, BLOCK } from "./sound-dsp.mjs";

/** The ramp of a sound that starts or ends in its middle; how long a change of the document takes to go over; the most a start in the middle runs up, and the most it does for effects that say themselves how far back they remember; how many ms of work that may be. */
const RAMP = 48, OVER = 256, RUN_UP = 3 * RATE, FAR = 15 * RATE, WAIT = 200, BUCKET = 16;

// --- the sounds as they are read: at the speed, the pitch and in the direction of a voice ------------------------------------------------------------
const PAGE = 2048, PAGES = 8000; // up to 128 MB of what was worked out is kept, so a loop costs next to nothing the second time
const kept = new Set(), spare = []; let clock = 0;
function room() { const old = [...kept].sort((a, b) => a.used - b.used).slice(0, PAGES >> 2); for (const p of old) { kept.delete(p); p.of.pages.delete(p.i); if (spare.length < 64 && p.R) spare.push([p.L, p.R]); } }
/** A sound worked out bit by bit, as it is asked for: `make(from, n, L, R)`. */
class Stream {
	constructor(two, make) { this.two = two; this.make = make; this.pages = new Map(); }
	page(i) {
		let p = this.pages.get(i); if (!p) { if (kept.size >= PAGES) room(); const [L, R] = this.two && spare.length ? spare.pop() : [new Float32Array(PAGE), this.two ? new Float32Array(PAGE) : null]; this.make(i * PAGE, PAGE, L, R); p = { of: this, i, L, R, used: 0 }; this.pages.set(i, p); kept.add(p); }
		p.used = ++clock; return p;
	}
}
const streams = new WeakMap(), sides = new WeakMap();
const stream = (audio, key, make) => { let all = streams.get(audio); if (!all) streams.set(audio, all = new Map()); let s = all.get(key); if (!s) { if (all.size > 400) for (const [k, x] of all) if (x.pages.size === 0) all.delete(k); all.set(key, s = make()); } return s; };
/** One side of a sound with two, as a sound of its own. */
function sideOf(audio, side) { if (side === "both" || audio.channels.length < 2) return audio; let s = sides.get(audio); if (!s) sides.set(audio, s = audio.channels.map((c) => ({ channels: [c], frames: audio.frames }))); return s[side === "left" ? 0 : 1]; }

/** The stretched form of a sound; what was worked out of it is kept in pages. */
const stretched = (audio, { speed, pitch }, file) => stream(audio, `s|${speed}|${pitch}|${file.anchors}`, () => { const x = new Stretch(audio, speed, pitch, file.marks), s = new Stream(audio.channels.length > 1, (m, n, L, R) => x.read(m, n, L, R)); s.frames = x.frames; return s; });
const WINDOW = 16384, BESIDE = 256;
/** A stretched sound to be read at a speed that changes: only the stretch around the place that is read is laid out, never the whole sound, which can be hours long. */
class Laid {
	constructor(pages) { this.pages = pages; this.at = new Map(); }
	/** A sound of its own with what lies around p, and the place it begins at. Above twice the speed it is read from halves of itself (sound-dsp.mjs): then it is as much longer, and begins where all of its halves have a sample. */
	around(p, rate) {
		const fast = Math.abs(rate), level = fast >= 2 ? Math.min(12, Math.floor(Math.log2(fast))) : 0, by = 2 ** level, long = Math.max(WINDOW, 1024 * by), { frames, two } = this.pages, i = Math.max(0, Math.min(Math.floor(p / long), Math.floor((frames - 1) / long))), had = this.at.get(level); if (had?.i === i) return had;
		const from = Math.max(0, i * long - BESIDE * by), n = Math.min(frames, (i + 1) * long + BESIDE * by) - from, channels = Array.from({ length: two ? 2 : 1 }, () => new Float32Array(n));
		for (let k = Math.floor(from / PAGE); k * PAGE < from + n; k++) { const { L, R } = this.pages.page(k), a = Math.max(from, k * PAGE), b = Math.min(from + n, (k + 1) * PAGE); channels[0].set(L.subarray(a - k * PAGE, b - k * PAGE), a - from); if (two) channels[1].set(R.subarray(a - k * PAGE, b - k * PAGE), a - from); }
		const now = { i, from, audio: { channels, frames: n } }; this.at.set(level, now); return now;
	}
}
const PIECE = 8, bents = new WeakMap();
/** A voice under a pitch line: the place in its sound is known for every sample (`bend.place`), and between two that are PIECE apart it goes in a straight line. `first`: the sample of the timeline its own first one lies on. Kept with its clip. */
function bentStream(c, v, audio, first, file) {
	let all = bents.get(c); if (!all) bents.set(c, all = new Map()); const key = JSON.stringify([v.key, v.start, v.from, v.to, v.rate, v.stretch, file.anchors]), had = all.get(key); if (had?.audio === audio) return had.stream;
	const two = audio.channels.length > 1, by = v.stretch ? v.stretch.speed : 1, laid = v.stretch ? new Laid(stretched(audio, v.stretch, file)) : null, { place } = v.bend;
	const stream = new Stream(two, (m, n, L, R) => { let p = place(first + m) / by; for (let i = 0; i < n; i += PIECE) { const q = place(first + m + i + PIECE) / by, rate = (q - p) / PIECE; if (laid) { const near = laid.around(p, rate); readBent(near.audio, p - near.from, rate, PIECE, L, R, i); } else readBent(audio, p, rate, PIECE, L, R, i); p = q; } }); all.set(key, { audio, stream }); return stream;
}

// --- from clips to voices ----------------------------------------------------------------------------------------------------------------------------
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b), bare = (fx) => JSON.stringify(fx.map(({ id, ...f }) => f));
/** Whether b goes on with the same sound where a stops, at the same speed: a cut, whatever else was changed since. A vary of the pitch turns each piece round its own hit, so those don't fit together. */
function goesOn(a, b) {
	if (endOf(a) !== b.at || a.file !== b.file || a.pattern !== b.pattern || a.pitch !== b.pitch || a.vary?.pitch || b.vary?.pitch) return false; if (a.pattern !== null) return Math.abs(a.from + a.length - b.from) < .01;
	const one = a.mods.length && bendOf(a) !== null && untouched(a, b) ? { ...a, length: a.length + b.length } : null, behind = one ? spanOf(one) - spanOf(a) : spanOf(b); // a modulator of the pitch counts from the start of the clip that was cut, not from the cut
	if (one === null && (bendOf(a) !== null || bendOf(b) !== null) && Math.abs((bendOf(a)?.rate(a.length) ?? 1) - (bendOf(b)?.rate(0) ?? 1)) > 1e-6) return false;
	return a.speed === b.speed && a.keepPitch === b.keepPitch && a.reverse === b.reverse && a.side === b.side && Math.abs(a.reverse ? b.from + behind - a.from : a.from + spanOf(a) - b.from) < .01;
}
/** The lines and modulators of a clip with its effects and modulators named by their place in the lists: a piece that was cut off has them under other names. */
function named(c) { const by = new Map([...c.fx.map((f, i) => [f.id, `x${i}`]), ...c.mods.map((m, i) => [m.id, `m${i}`])]), key = (k) => { const [id, p] = k.split("."); return p === undefined ? k : `${by.get(id)}.${p}`; }; return { mods: JSON.stringify(c.mods.map(({ id, to, ...m }) => [m, to.map(([k, v]) => [key(k), v])])), lines: new Map(Object.entries(c.lines).filter(([, l]) => l.length).map(([k, l]) => [key(k), l])) }; }
/** Whether nothing at all was changed since the cut: then the two are played as the one they were, bit for bit. */
function untouched(a, b) {
	if (a.volume !== b.volume || a.pan !== b.pan || a.fadeOut || b.fadeIn || !same(a.vary, b.vary) || a.fx.length !== b.fx.length || a.fx.length && bare(a.fx) !== bare(b.fx)) return false; const by = b.at - a.at, x = named(a), y = named(b);
	return x.mods === y.mods && x.lines.size === y.lines.size && [...x.lines].every(([k, l]) => { const m = y.lines.get(k); return m && m.length === l.length && l.every((p, i) => p[0] === m[i][0] + by && p[1] === m[i][1] && p[2] === m[i][2]); });
}
/** Everything one track plays: { clips, strands, at: Map of buckets with the voices in them, lates }. A strand is a clip, or several that were one: its voices, and its effects. */
function build(clips, files, patterns, fps, mute) {
	const list = clips.filter((c) => mute || !c.mute).map((c, i) => [c, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]), strands = [], ends = new Map(), out = { clips, fps, files: new Map(), patterns: new Map(), byKey: new Map(), at: new Map(), lates: [], some: false, led: [] };
	for (const [c] of list) {
		const before = ends.get(c.at)?.find((s) => !s.next && goesOn(s.c, c)); let s;
		if (before && untouched(before.c, c)) { const a = before.c; s = before; s.c = { ...a, length: a.length + c.length, from: a.reverse ? c.from : a.from, fadeOut: c.fadeOut, fadeOutCurve: c.fadeOutCurve }; const l = ends.get(c.at); l.splice(l.indexOf(s), 1); }
		else { s = { key: c.id, c, next: false, joined: false, fx: c.fx, late: lateOf(c.fx), own: c.fx.length > 0 || c.mods.some((m) => m.on) }; strands.push(s); if (before && c.file !== null && !before.c.fadeOut) { before.next = true; s.joined = true; } }
		const e = endOf(s.c); if (ends.has(e)) ends.get(e).push(s); else ends.set(e, [s]);
	}
	for (const s of strands) {
		const { c } = s, p = c.pattern === null ? null : patterns.get(c.pattern), ids = p ? [...new Set(p.rows.map((r) => r.file))] : c.file === null ? [] : [c.file]; if (p) out.patterns.set(p.id, p); for (const id of ids) out.files.set(id, files.get(id));
		s.volume = c.lines.volume?.length ? c.lines.volume : null; s.pan = c.lines.pan?.length ? c.lines.pan : null; s.end = endOf(c); let any = false;
		for (const v of voicesOf({ files: ids.map((id) => files.get(id)?.rec).filter(Boolean), patterns: p ? [p] : [] }, c, fps)) { const x = voice(v, s, files.get(v.file)); if (!x) continue; any = true; for (let b = x.first >> BUCKET, z = x.end - 1 >> BUCKET; b <= z; b++) { const l = out.at.get(b); if (l) l.push(x); else out.at.set(b, [x]); } }
		if (any) { out.some = true; if (s.own) out.byKey.set(s.key, s); if (c.mods.length || c.fx.some((f) => f.from) || Object.keys(c.lines).some((k) => k.includes("."))) out.led.push(s); if (!out.lates.includes(s.late)) out.lates.push(s.late); }
	}
	return out;
}
/** Whether a sound that starts at this frame starts there by itself: it is all but silent before, so a ramp would only blunt its hit. */
function sharp(audio, at, dir) { let was = 0, is = 0; for (const x of audio.channels) { for (let i = 1; i <= RAMP; i++) was = Math.max(was, Math.abs(x[at - dir * i] ?? 0)); for (let i = 0; i < 480; i++) is = Math.max(is, Math.abs(x[at + dir * i] ?? 0)); } return was <= 1e-3 || was <= .04 * is; }
/** A voice ready to be read: which samples of the timeline it has, and for each of them the sample of its source. */
function voice(v, s, file) {
	const whole = file?.audio; if (!whole || gainOf(v.volume) === 0 && !s.volume || v.volume === -Infinity) return null;
	const audio = sideOf(whole, v.side), one = audio.channels.length < 2, back = v.reverse, first = Math.ceil(v.start - 1e-6), dir = back ? -1 : 1; let last = Math.ceil(v.start + v.length - 1e-6), src, off, way = dir;
	if (v.bend) { src = bentStream(s.c, v, audio, first, file); off = -first; way = 1; }
	else if (v.stretch) { const { speed } = v.stretch; src = stretched(audio, v.stretch, file); off = back ? Math.round(v.to / speed + v.start) : Math.round(v.from / speed - v.start); }
	else if (Math.abs(v.rate - 1) < 1e-9) { src = null; off = back ? Math.round(v.to + v.start) : Math.round(v.from - v.start); }
	else { const rate = v.rate * dir, p = back ? v.to - (first - v.start) * v.rate : v.from + (first - v.start) * v.rate; src = stream(audio, `r|${rate}|${p}`, () => new Stream(!one, (m, n, L, R) => read(audio, p + m * rate, rate, n, L, R))); off = -first; way = 1; }
	// in its middle: there is a sample of it right before the first, or right after the last, that isn't played. Read fast, a start a few frames in can have none before it: then it begins as the whole file does.
	// A clip has whole samples, so a whole file can end up to one step short of its end; that is no cut either
	const place = v.bend ? v.bend.place : (t) => back ? v.to - (t - v.start) * v.rate : v.from + (t - v.start) * v.rate, was = place(first - 1), near = Math.max(.5, (v.bend ? v.bend.rate(last) : v.rate) - 1e-6), fileClip = s.c.file !== null;
	const begins = back ? v.to < audio.frames - .5 && was < audio.frames - .5 : v.from > .5 && was > -1e-6, ends = back ? v.from > near : v.to < audio.frames - near; let out = ends && !(fileClip && s.c.fadeOut >= RAMP);
	if (v.stop !== null) { const e = Math.round(v.stop); if (e < last) { last = e; out = true; } } if (last <= first) return null; const next = fileClip && s.next, m = panOf(v.pan, one).map((x) => x * gainOf(v.volume));
	return { s, src, X: audio.channels[0], Y: audio.channels[1] ?? null, frames: audio.frames, one, off, way, first, last, end: next ? last + RAMP : last, in: s.joined || begins && !(fileClip && s.c.fadeIn >= RAMP) && !sharp(audio, Math.round(back ? v.to : v.from), dir), out: out && !next, next, volume: v.volume, pan: v.pan, m };
}

/** What only one clip, or one track (with all that goes to it), lets through, when a part is written by itself. Mute and solo don't count for it. */
function letThrough(sound, only) { if (!only) return null; const by = new Map(sound.tracks.map((t) => [t.id, t])), track = only.clip ? sound.clips.find((c) => c.id === only.clip)?.track : only.track; return (t) => { for (let x = t, n = 0; x && n < 600; x = by.get(x.out), n++) if (x.id === track) return true; return false; }; }

/** A way on which the sound waits d samples, so that it comes together with what is later. What is added to `inL` and `inR` in a block comes out of L and R. */
class Delay {
	constructor(to, d) { this.to = to; this.d = d; const n = 2 ** Math.ceil(Math.log2(d + BLOCK)); this.l = new Float64Array(n); this.r = new Float64Array(n); this.w = 0; this.left = 0; this.fed = false; this.on = false; this.inL = new Float64Array(BLOCK); this.inR = new Float64Array(BLOCK); this.L = new Float64Array(BLOCK); this.R = new Float64Array(BLOCK); this.pair = [this.L, this.R]; }
	open() { if (!this.fed) { this.inL.fill(0); this.inR.fill(0); this.fed = true; } return this; }
	/** Whether anything may come out of it in this block. */
	run() {
		if (!this.fed && this.left <= 0) return this.on = false; const { l, r, w, d, inL, inR, L, R } = this, n = l.length - 1; if (!this.fed) { inL.fill(0); inR.fill(0); }
		for (let i = 0; i < BLOCK; i++) { const a = w + i & n, b = w + i - d & n; l[a] = inL[i]; r[a] = inR[i]; L[i] = l[b]; R[i] = r[b]; } this.w = w + BLOCK & n; this.left = this.fed ? d : this.left - BLOCK; this.fed = false; return this.on = true;
	}
}
const { abs, max, min, exp, log, floor } = Math, DB = 20 / Math.LN10;
/** How loud a sound is, from 0 (at `least`) to 1 (at `most`), for a Follow Loudness: a value at the end of each block. It runs ahead as far as what it listens to; who asks is later, so the last values are kept. */
class Ear {
	constructor(m, late, env = 0) { this.m = m; this.late = late; this.env = env; this.v = new Float64Array(2 ** Math.ceil(Math.log2(late / BLOCK + 4))); this.w = 0; }
	run(s, t, ear) {
		const { attack, release, least, most } = this.m.values, up = exp(-1 / (attack.at(t, ear.hear) * RATE / 1000)), down = exp(-1 / (release.at(t, ear.hear) * RATE / 1000)), a = least.at(t, ear.hear), b = most.at(t, ear.hear); let e = this.env;
		if (s === null) { e *= down ** BLOCK; if (e < 1e-9) e = 0; } else { const [L, R] = s; for (let i = 0; i < BLOCK; i++) { const x = max(abs(L[i]), abs(R[i])); e = x + (e - x) * (x > e ? up : down); } } this.env = e;
		const db = e > 1e-9 ? DB * log(e) : -200; this.v[this.w = this.w + 1 & this.v.length - 1] = b > a ? min(1, max(0, (db - a) / (b - a))) : db >= b ? 1 : 0;
	}
	/** Its value `back` blocks before the last. */
	at(back) { const n = this.v.length - 1, i = min(n - 1, max(0, floor(back))), u = min(1, max(0, back - i)), a = this.v[this.w - i & n]; return a + (this.v[this.w - i - 1 & n] - a) * u; }
}

class Node {
	constructor(fx) { this.on = false; this.pair = null; this.lines = null; this.ears = null; this.gain = 0; this.was = NaN; this.bad = null; this.chain = new Chain(fx); this.L = new Float64Array(BLOCK); this.R = new Float64Array(BLOCK); this.fed = false; this.idle = Infinity; this.strands = new Map(); this.l = 0; this.r = 0; this.less = 0; this.fx = new Map(); }
	/** Ready to be added to. */
	open() { if (!this.fed) { this.L.fill(0); this.R.fill(0); this.fed = true; } return this; }
	/** What it listens to and sends late, by the key of the way. */
	line(key, to, d) { this.lines ??= new Map(); let l = this.lines.get(key); if (!l) this.lines.set(key, l = new Delay(to, d)); return l; }
	/** Both channels as what an effect listens to. */
	get both() { return this.pair ??= [this.L, this.R]; }
	/** Its effects, also while only their tail is left. False: nothing to hear. */
	run(lead, when) {
		const { chain } = this; if (this.fed) this.idle = 0; else if (this.idle !== Infinity) this.idle += BLOCK; if (chain.empty) { const f = this.fed; if (!f) this.idle = Infinity; return f; }
		if (this.idle === Infinity) return false; if (this.idle > chain.tail) { chain.reset(); this.idle = Infinity; return false; } this.open(); chain.run(this.L, this.R, lead, when); return true;
	}
	tell() { this.chain.broken((id) => { (this.bad ??= new Set()).add(id); }); const v = this.chain.less((id, db) => { if (db < (this.fx.get(id) ?? 0)) this.fx.set(id, db); }); if (v < this.less) this.less = v; }
}

/** The longest what went into a record's effects counts, wherever its lines and modulators take them: each parameter that moves stands where that is longest. `of`: ownOf counts only those that say it themselves. */
export function ringOf(r, of = memoryOf) {
	let n = of(r.fx); if (n === 0 || !r.mods.length && !Object.keys(r.lines).some((k) => k.includes("."))) return n; const moves = movesOf(r); if (moves === null) return n;
	n = 0; for (const f of r.fx) { const l = moves.fx.get(f.id); if (!l) { n += of([f]); continue; } const q = { ...f }; for (const [k, v] of l) { let best = -1, at = q[k]; for (const x of v.ends()) { const ring = of([{ ...f, [k]: x }]); if (ring > best) { best = ring; at = x; } } q[k] = at; } n += of([q]); } return n;
}
const upTo = (list, k) => lateOf(list.slice(k)), FADES = new Set(["env", "lfo"]);
/** How long ago the last clip began, for what counts from there on a track, a bus (of all that goes to it) and the master: `starts` in order. Before the first: -Infinity. */
const ago = (starts) => (t) => { let a = 0, b = starts.length; while (a < b) { const m = a + b >> 1; if (starts[m] <= t) a = m + 1; else b = m; } return a === 0 ? -Infinity : t - starts[a - 1]; };
/**
 * What leads a clip, a track or the master while it plays; null when nothing does. `late`: how late the record's input comes out at the end, `zero`: where on the timeline its lines count from, `a(id)`: how late a track comes out that is listened to.
 * { zero, late, out: how late its output is, moves, at: effect -> lateness there, sides: effect -> [track, samples it waits], ears: [{ id, from, late, values }] }
 */
function leadOf(r, late, zero, since, a) {
	const moves = r.mods.length || Object.keys(r.lines).some((k) => k.includes(".")) ? movesOf(r, since) : null, listens = r.fx.some((f) => f.on && f.from); if (moves === null && !listens) return null; const at = new Map(), sides = new Map(); let l = late;
	for (const f of r.fx) { at.set(f.id, l); if (f.on && f.from) sides.set(f.id, [f.from, a(f.from) - l]); l -= lateOf([f]); } return { zero, late, out: l, moves, at, sides: sides.size ? sides : null, ears: (moves?.follows ?? []).map((m) => ({ id: m.id, from: m.from, values: m.values, late: m.from ? a(m.from) : late })) };
}
/** How long what a record's Follows have heard goes on counting. */
const followed = (r) => { let n = 0; for (const m of r.mods) if (m.on && m.kind === "follow") n = Math.max(n, (m.attack + m.release) * RATE / 1000 * 6); return n; };
/** How far back a record remembers: [what its effects say themselves, the rest]. And how far a start in the middle runs up for that. */
const pastOf = (r) => { const own = ringOf(r, ownOf); return [own, ringOf(r) - own + followed(r)]; }, runUpOf = ([own, rest]) => Math.min(FAR, own + Math.min(RUN_UP, rest)), plus = (a, b) => [a[0] + b[0], a[1] + b[1]];
/** How long a run-up may be so that playing starts quickly: `all` is [[what a second of it costs in ms, how long it would be], …], and together they stay under WAIT as long as each has its 3 s. By what effects cost in general and never by the clock: the same document begins the same everywhere. */
function quickest(all) { let left = WAIT * RATE, cost = all.reduce((n, x) => n + x[0], 0); for (const [c, n] of [...all].sort((a, b) => a[1] - b[1])) { if (cost * n > left) return Math.max(RUN_UP, Math.floor(left / cost)); left -= c * n; cost -= c; } return FAR; }
/** Ids in an order in which each comes before all it feeds; otherwise as they are. What goes round in a circle (only while one document goes over into another) comes last. */
function inOrder(ids, feeds) {
	const left = new Map(ids.map((id) => [id, 0])), place = new Map(ids.map((id, i) => [id, i])), to = new Map(ids.map((id) => [id, [...new Set(feeds(id))].filter((x) => left.has(x))])); for (const l of to.values()) for (const x of l) left.set(x, left.get(x) + 1);
	const free = ids.filter((id) => left.get(id) === 0), out = []; while (free.length) { let k = 0; for (let i = 1; i < free.length; i++) if (place.get(free[i]) < place.get(free[k])) k = i; const [id] = free.splice(k, 1); out.push(id); for (const x of to.get(id)) { const n = left.get(x) - 1; left.set(x, n); if (n === 0) free.push(x); } }
	if (out.length < ids.length) { const had = new Set(out); for (const id of ids) if (!had.has(id)) out.push(id); } return out;
}

/**
 * `audio(fileId)`: { channels: [Float32Array, (Float32Array)], frames } at 48,000, or null while it isn't there (then it is silent; call update again when it is).
 * `only`: { track } or { clip }: nothing else is heard. `until`: nothing that starts at or after this sample.
 */
export function createMixer({ sound, fps, audio, only = null, until = Infinity }) {
	let near = 0, plan = null, old = null, next = null, over = 0, latest = null; const nodes = new Map(), limiter = new Limiter(); let master = null, run = 0, out = 0, held = 0, segs = [], loop = null, quiet = Infinity, stepL = 0, stepR = 0, lean = false;
	const outL = new Float32Array(BLOCK), outR = new Float32Array(BLOCK), env = new Float64Array(BLOCK), G = new Float64Array(8), A = new Float64Array(4), B = new Float64Array(4), gains = Array.from({ length: 4 }, () => new Float64Array(BLOCK)), blank = Float64Array.of(0, 0, 0, 0), told = new Set();

	// ---- the plan: what of the last one is still true is kept, so an edit costs only what it touched
	function compile(s, rate) {
		const was = latest, files = new Map(), marks = new Map(), patterns = new Map(s.patterns.map((p) => [p.id, p])), mark = (id, hit) => { if (hit === null) return; if (!marks.has(id)) marks.set(id, new Set()); marks.get(id).add(hit); };
		const lists = new Map(s.tracks.map((t) => [t.id, []])); for (const c of s.clips) { lists.get(c.track)?.push(c); if (c.keepPitch && c.file !== null) mark(c.file, c.hit); } for (const p of s.patterns) for (const r of p.rows) if (r.keepPitch) mark(r.file, r.hit);
		for (const f of s.files) { const a = audio(f.id) ?? null, m = marks.has(f.id) ? [...marks.get(f.id)].sort((x, y) => x - y) : [], key = m.join(), o = was?.files.get(f.id); files.set(f.id, o && o.rec === f && o.audio === a && o.key === key ? o : { rec: f, audio: a, key, marks: [...f.hits.map((h) => h[0]), ...m], anchors: `${key}|${f.hits.map((h) => h[0]).join()}` }); }
		const wide = isWide(s), by = new Map(s.tracks.map((t) => [t.id, t])), alone = only && (only.clip ? s.clips.find((c) => c.id === only.clip)?.track : only.track), route = wide ? routeOf(s, alone ?? null) : null, through = wide ? null : letThrough(s, only), lateAll = lateOf(s.master.fx) + LIMIT_LATE, tracks = new Map(), after = (t) => { let n = lateAll; for (let x = t.out && by.get(t.out); x; x = x.out && by.get(x.out)) n += lateOf(x.fx); return n; }, ring = (t) => { for (let x = t; x; x = x.out && by.get(x.out)) if (memoryOf(x.fx) > 0) return true; return memoryOf(s.master.fx) > 0; };
		const solo = s.tracks.some((t) => t.solo), gate = (t) => wide ? route.heard.has(t.id) || route.listened.has(t.id) : through ? through(t) : t.kind === "bus" ? !t.mute : solo || t.mute || t.out ? heard(s, t) : true; let late = lateAll, led = false;
		// how late each track's output comes out at the end: as late as the latest of all ways on from it, those to an effect that listens among them
		const asks = new Map(), ends = new Map(), ask = (r, start, owner) => { r.fx.forEach((f, k) => { if (f.on && f.from) put(f.from, () => start() - lateOf(r.fx) + upTo(r.fx, k), owner); }); for (const m of r.mods) if (m.on && m.from) put(m.from, start, owner); }, put = (from, fn, owner) => { if (!asks.has(from)) asks.set(from, []); asks.get(from).push([fn, owner]); };
		const waysOf = (t) => [[t.out, null], ...t.sends.map((x) => [x.to, x])].filter(([to]) => route.open(t, to)), inLate = (id) => id === null ? lateAll : ends.get(id) + lateOf(by.get(id).fx);
		if (wide) {
			ask(s.master, () => lateAll, null); for (const t of s.tracks) if (gate(t)) { ask(t, () => inLate(t.id), t.id); for (const c of lists.get(t.id)) if (!c.mute || only?.clip === c.id) ask(c, () => inLate(t.id) + lateOf(c.fx), t.id); }
			const feeds = (id) => [...waysOf(by.get(id)).map((w) => w[0]), ...(asks.get(id) ?? []).map((x) => x[1])]; for (const id of inOrder(s.tracks.map((t) => t.id), feeds).reverse()) { const t = by.get(id); let n = -1; for (const [to] of waysOf(t)) n = Math.max(n, inLate(to)); for (const [fn] of asks.get(id) ?? []) n = Math.max(n, fn()); ends.set(id, n < 0 ? after(t) : n); }
		}
		const starts = new Map(), startsOf = (ids) => [...new Set(ids.flatMap((id) => { let l = starts.get(id); if (!l) starts.set(id, l = lists.get(id).filter((c) => !c.mute).map((c) => c.at)); return l; }))].sort((a, b) => a - b), sinceOf = (r, ids) => r.mods.some((m) => m.on && FADES.has(m.kind)) ? ago(startsOf(ids())) : undefined, goesTo = (t) => s.tracks.filter((x) => { for (let y = x; y; y = y.out && by.get(y.out)) if (y === t) return true; return false; }).map((x) => x.id);
		for (const t of s.tracks) {
			const o = was?.tracks.get(t.id); let content = null;
			if (t.kind === "sound") { let l = lists.get(t.id); if (only?.clip && (!wide || t.id === alone)) l = l.filter((c) => c.id === only.clip); const p = o?.content; content = p && p.fps === rate && p.clips.length === l.length && p.clips.every((c, i) => c === l[i]) && [...p.files].every(([id, f]) => files.get(id) === f) && [...p.patterns].every(([id, x]) => patterns.get(id) === x) ? p : build(l, files, patterns, rate, !!only?.clip && (!wide || t.id === alone)); }
			const own = lateOf(t.fx), a = wide ? ends.get(t.id) : after(t), lead = leadOf(t, a + own, 0, sinceOf(t, () => t.kind === "sound" ? [t.id] : goesTo(t)), (id) => ends.get(id)), g = through && t.kind === "bus" ? true : gate(t), x = { rec: t, content, out: t.out, gate: g, after: a, src: a + own, rings: wide || lead !== null || ring(t) || !!content?.byKey.size, lead, leads: null, early: null, ways: null, bare: null, A: null, B: null, run: NaN, flat: t.lines.volume?.length || t.lines.pan?.length || lead?.moves?.volume || lead?.moves?.pan ? null : panOf(t.pan, false).map((v) => v * (g ? gainOf(t.volume) : 0)) };
			if (content?.led.length) { x.leads = new Map(); for (const z of content.led) { const l = leadOf(z.c, x.src + z.late, z.c.at, undefined, (id) => ends.get(id)); if (l) { x.leads.set(z.key, l); led ||= l.moves !== null; if (l.sides || l.ears.some((m) => m.from)) { const span = pastOf(z.c); (x.early ??= []).push({ z, from: z.c.at - runUpOf(span), span }); } } } } led ||= !!lead?.moves;
			if (wide) x.ways = g ? waysOf(t).map(([to, send]) => { const d = a - inLate(to); return { to, d, key: `${to}|${d}`, before: send !== null && send.before, gain: send === null ? 1 : gainOf(send.volume), main: send === null }; }) : [];
			for (const n of content?.lates ?? []) late = Math.max(late, x.src + n); late = Math.max(late, x.src);
			tracks.set(t.id, !wide && !lead && !x.leads && o && !o.ways && !o.lead && !o.leads && o.rec === t && o.content === content && o.gate === g && o.after === a && o.src === x.src ? o : x);
		}
		const deep = (t) => { let n = 0; for (let x = t; x.out && by.has(x.out); x = by.get(x.out)) n++; return n; }, order = [...s.tracks.filter((t) => t.kind === "sound"), ...s.tracks.filter((t) => t.kind === "bus").map((t) => [t, deep(t)]).sort((a, b) => b[1] - a[1]).map((x) => x[0])].map((t) => t.id);
		const feeds = wide ? new Map(s.tracks.map((t) => [t.id, [...tracks.get(t.id).ways.map((w) => w.to), ...(asks.get(t.id) ?? []).map((x) => x[1])]])) : null, { lines } = s.master, lead = leadOf(s.master, lateAll, 0, sinceOf(s.master, () => s.tracks.map((t) => t.id)), (id) => ends.get(id)), moved = lines.volume?.length || lead?.moves?.volume ? lines.volume?.length ? lines.volume : [] : null;
		// what listens at a distance: the sound of a track that waits first
		const waits = new Map(), wait = (l) => { for (const [id, d] of l?.sides?.values() ?? []) if (d > 0) { if (!waits.has(id)) waits.set(id, new Set()); waits.get(id).add(d); } }; if (wide) { wait(lead); for (const x of tracks.values()) { if (!x.gate) continue; wait(x.lead); for (const l of x.leads?.values() ?? []) wait(l); } }
		return latest = { sound: s, fps: rate, own: ownOf(s.master.fx) > 0 || s.tracks.some((t) => ownOf(t.fx) > 0) || s.clips.some((c) => c.fx.length > 0 && ownOf(c.fx) > 0), files, tracks, order: wide ? inOrder(order, (id) => feeds.get(id)) : order, feeds, waits, lead, moved, run: NaN, gain: 0, master: s.master, volume: gainOf(s.master.volume), led: led || !!lead?.moves || moved !== null, late };
	}
	function adopt(p, jump) {
		if (!jump && plan) { old = plan; over = OVER; } else { old = null; over = 0; } plan = p; plan.all = old ? [...p.order.filter((id) => p.tracks.get(id).content), ...old.order.filter((id) => !p.tracks.has(id)), ...p.order.filter((id) => !p.tracks.get(id).content)] : p.order; if (old && (p.feeds || old.feeds)) { const on = (q, id) => q.feeds?.get(id) ?? (q.tracks.has(id) ? [q.tracks.get(id).out] : []), both = plan.all; plan.all = inOrder(both, (id) => [...on(p, id), ...on(old, id)]); }
		if (jump) { plan.run = NaN; for (const t of plan.tracks.values()) t.run = NaN; return; } for (const [id, n] of nodes) { const t = p.tracks.get(id); if (!t) continue; n.chain.set(t.rec.fx); if (t.content) for (const [k, s] of n.strands) { const x = t.content.byKey.get(k); if (x) s.chain.set(x.fx); } }
		master?.chain.set(p.master.fx); limiter.set(p.master.limiter ? p.master.ceiling : null, false);
	}

	// ---- which place of the timeline a run is: segs of { run, at, end (run), pass, first }
	const segAfter = (s) => { const n = { run: s.end, at: Math.round(loop.from), end: 0, pass: s.pass + 1, first: false, was: s.at + (s.end - s.run) }; n.end = Math.max(n.run + 1, Math.round(loop.from + ++loop.k * loop.length) + loop.base); return n; };
	const reach = (r) => { while (segs.at(-1).end <= r) segs.push(segAfter(segs.at(-1))); };
	const segAt = (r) => { reach(r); for (let i = segs.length - 1; i > 0; i--) if (segs[i].run <= r) return segs[i]; return segs[0]; };
	const good = (l) => l && Number.isFinite(l.length) && l.length >= 16;
	const begin = (sample) => { segs = [{ run: 0, at: sample, end: Infinity, pass: 0, first: true, was: 0 }]; if (loop) { if (sample >= loop.from + loop.length) segs[0].at = Math.round(loop.from); loop.base = -segs[0].at; loop.k = 1; segs[0].end = Math.round(loop.from + loop.length) + loop.base; } };
	/** The pieces of the timeline under this block for something that comes out `late` samples later. A piece: place t for n samples from o on; k: how long ago the loop began here. `gone`: a sound that ran over the loop's end rings on for a ramp. */
	const cache = new Map();
	function pieces(late) {
		let l = cache.get(late); if (l) return l; l = []; const from = run + late, to = from + BLOCK; reach(to);
		for (const s of segs) { const a = s.first ? from : Math.max(from, s.run), b = Math.min(to, s.end); if (a >= b) continue; const k = s.first ? Infinity : a - s.run; l.push({ o: a - from, n: b - a, t: s.at + (a - s.run), k, gone: false, lim: s.at, was: s.was }); if (k < RAMP) l.push({ o: a - from, n: Math.min(b - a, RAMP - k), t: s.was + k, k, gone: true, lim: s.was, was: 0 }); }
		cache.set(late, l); return l;
	}

	// ---- one voice into a pair of buffers
	/** The voice's gains at a place of the timeline, with its clip's lines. */
	function level(v, t, to, add) { const { s } = v, at = t - s.c.at, a = s.volume ? lineAt(s.volume, at) : 0, g = a <= SILENT || v.volume <= SILENT ? 0 : gainOf(v.volume + a), m = panOf(s.pan || add !== null ? Math.max(-100, Math.min(100, v.pan + (s.pan ? lineAt(s.pan, at) : 0) + (add !== null ? MOST.pan * sumOf(add, at, ear.hear) : 0))) : v.pan, v.one); for (let i = 0; i < 4; i++) to[i] = m[i] * g; }
	function lay(v, X, Y, j, way, n, o, L, R, c, shaped) {
		const a = G[0], d = G[3], da = G[4], dd = G[7];
		if (da === 0 && dd === 0 && G[5] === 0 && G[6] === 0 && !shaped) {
			if (!Y) { for (let i = 0; i < n; i++, j += way) { const x = X[j]; L[o + i] += a * x; R[o + i] += d * x; } return; }
			const b = G[1], e = G[2]; if (b === 0 && e === 0) { for (let i = 0; i < n; i++, j += way) { L[o + i] += a * X[j]; R[o + i] += d * Y[j]; } return; }
			for (let i = 0; i < n; i++, j += way) { const x = X[j], y = Y[j]; L[o + i] += a * x + e * y; R[o + i] += b * x + d * y; } return;
		}
		const b = G[1], e = G[2], db = G[5], de = G[6]; for (let i = 0; i < n; i++, j += way) { const w = shaped ? env[o + i] : 1, u = c + i, x = X[j] * w; if (Y) { const y = Y[j] * w; L[o + i] += (a + da * u) * x + (e + de * u) * y; R[o + i] += (b + db * u) * x + (d + dd * u) * y; } else { L[o + i] += (a + da * u) * x; R[o + i] += (d + dd * u) * x; } }
	}
	function sing(v, p, L, R, w, dw, pan) {
		let a = Math.max(p.t, v.first); const b = Math.min(p.t + p.n, v.end); if (a >= b || p.gone && v.first >= p.lim) return; const { s } = v, { c } = s, o = p.o - p.t, inside = !p.gone && v.first < p.lim && p.k < RAMP;
		const shaped = w !== 1 || dw !== 0 || p.gone || inside || v.in && a < v.first + RAMP || v.out && b > v.last - RAMP || b > v.last || c.fadeIn > 0 && a < c.at + c.fadeIn || c.fadeOut > 0 && b > s.end - c.fadeOut;
		if (shaped) for (let t = a; t < b; t++) {
			let g = w + dw * (o + t); const k = p.k + t - p.t; if (p.gone) g *= 1 - (k + .5) / RAMP; else if (inside && k < RAMP) g *= (k + .5) / RAMP; if (v.in && t < v.first + RAMP) g *= (t - v.first + .5) / RAMP; if (t >= v.last) g *= 1 - (t - v.last + .5) / RAMP; else if (v.out && t >= v.last - RAMP) g *= (v.last - t - .5) / RAMP;
			if (c.fadeIn > 0 && t < c.at + c.fadeIn) g *= fadeAt(c.fadeInCurve, (t - c.at) / c.fadeIn); if (c.fadeOut > 0 && t > s.end - c.fadeOut) g *= fadeAt(c.fadeOutCurve, (s.end - t) / c.fadeOut); env[o + t] = g;
		}
		const lines = s.volume || s.pan || pan !== null; if (!lines) { G.set(v.m); G.fill(0, 4); }
		while (a < b) {
			// lines are worked out every BLOCK samples of the timeline, whatever the engine's own blocks are, and go straight from one to the next
			let z = b, zero = a & -BLOCK; if (pan !== null) { zero = p.t; ear.e = p.o; level(v, p.t, A, pan); ear.e = p.o + p.n; level(v, p.t + p.n, B, pan); for (let i = 0; i < 4; i++) { G[i] = A[i]; G[4 + i] = (B[i] - A[i]) / p.n; } } else if (lines) { const from = a & -BLOCK; z = Math.min(z, from + BLOCK); level(v, from, A, null); level(v, from + BLOCK, B, null); for (let i = 0; i < 4; i++) { G[i] = A[i]; G[4 + i] = (B[i] - A[i]) / BLOCK; } }
			let j = v.off + v.way * a;
			if (!v.src) { const n = z - a; let skip = 0, m = n; if (v.way > 0) { if (j < 0) skip = Math.min(n, -j); m = Math.min(n, v.frames - j); } else { if (j >= v.frames) skip = Math.min(n, j - v.frames + 1); m = Math.min(n, j + 1); } if (m > skip) lay(v, v.X, v.Y, j + v.way * skip, v.way, m - skip, o + a + skip, L, R, a - zero + skip, shaped); a = z; continue; }
			while (a < z) { const i = Math.floor(j / PAGE), q = j - i * PAGE, n = Math.min(z - a, v.way > 0 ? PAGE - q : q + 1), page = v.src.page(i); lay(v, page.L, page.R, q, v.way, n, o + a, L, R, a - zero, shaped); a += n; j += v.way * n; }
		}
	}
	/** All voices of a track under this block, times a weight that goes from w on by dw a sample. */
	function gather(t, node, w, dw) {
		for (const late of t.content.lates) for (const p of pieces(t.src + late)) for (let b = p.t >> BUCKET, first = b, z = p.t + p.n - 1 >> BUCKET; b <= z; b++) {
			const l = t.content.at.get(b); if (l) for (const v of l) {
				if (v.s.late !== late || v.first >= p.t + p.n || v.end <= p.t || b > first && v.first >> BUCKET !== b || v.first >= until) continue; let to = node;
				let pan = null; if (v.s.own) { to = node.strands.get(v.s.key); if (!to) node.strands.set(v.s.key, to = new Node(v.s.fx)); const l = t.leads?.get(v.s.key); if (l?.moves?.pan) { pan = l.moves.pan; ear.of = to.ears; ear.late = l.late; } } to.open(); sing(v, p, to.L, to.R, w, dw, pan);
			}
		}
	}

	// ---- one track out into its bus or the master
	/** Adds a track's gains for each sample of the block to `gains`, times a weight. */
	function fill(t, w, dw) {
		if (t.flat) { for (let c = 0; c < 4; c++) { const g = gains[c], f = t.flat[c]; if (f !== 0) for (let i = 0; i < BLOCK; i++) g[i] += f * (w + dw * i); } return; } if (!t.gate) return; if (t.lead?.moves && (t.lead.moves.volume || t.lead.moves.pan)) { drift(t, w, dw); return; }
		const { rec } = t, at = (x, to) => { const a = rec.lines.volume ? lineAt(rec.lines.volume, x) : 0, g = a <= SILENT ? 0 : gainOf(rec.volume <= SILENT ? SILENT : rec.volume + a), m = panOf(rec.lines.pan ? Math.max(-100, Math.min(100, rec.pan + lineAt(rec.lines.pan, x))) : rec.pan, false); for (let i = 0; i < 4; i++) to[i] = m[i] * g; };
		for (const p of pieces(t.after)) {
			if (p.gone) continue; for (let a = p.t; a < p.t + p.n;) { const from = a & -BLOCK, z = Math.min(p.t + p.n, from + BLOCK); at(from, A); at(from + BLOCK, B); for (let c = 0; c < 4; c++) { const g = gains[c], d = (B[c] - A[c]) / BLOCK; for (let x = a; x < z; x++) { const i = p.o + x - p.t; g[i] += (A[c] + d * (x - from)) * (w + dw * i); } } a = z; }
			if (p.k < RAMP) { at(p.lim, A); at(p.was, B); for (let i = p.o; i < p.o + Math.min(p.n, RAMP - p.k); i++) for (let c = 0; c < 4; c++) gains[c][i] += (B[c] - A[c]) * (1 - (p.k + i - p.o + .5) / RAMP) * (w + dw * i); } // the loop goes round: no jump in the line
		}
	}
	/** The same while modulators move the volume or the pan: straight from where it was at the end of the last block to where it is at the end of this one. */
	function drift(t, w, dw) {
		const { rec, lead } = t, { volume, pan } = lead.moves, at = (e, to) => { const x = place(t.after, e); ear.e = e; const a = (rec.lines.volume ? lineAt(rec.lines.volume, x) : 0), g = a <= SILENT || rec.volume <= SILENT ? 0 : gainOf(rec.volume + a + (volume ? MOST.volume * sumOf(volume, x, ear.hear) : 0)), m = panOf(Math.max(-100, Math.min(100, rec.pan + (rec.lines.pan ? lineAt(rec.lines.pan, x) : 0) + (pan ? MOST.pan * sumOf(pan, x, ear.hear) : 0))), false); for (let i = 0; i < 4; i++) to[i] = m[i] * g; };
		ear.of = nodes.get(rec.id)?.ears ?? null; ear.late = t.after; t.A ??= new Float64Array(4); t.B ??= new Float64Array(4); if (t.run !== run + BLOCK) { if (t.run === run) { const x = t.A; t.A = t.B; t.B = x; } else at(0, t.A); at(BLOCK, t.B); t.run = run + BLOCK; }
		for (let c = 0; c < 4; c++) { const g = gains[c], a = t.A[c], d = (t.B[c] - a) / BLOCK; if (a !== 0 || d !== 0) for (let i = 0; i < BLOCK; i++) g[i] += (a + d * i) * (w + dw * i); }
	}
	const goal = (id) => { const t = id && (plan.tracks.get(id) ?? old?.tracks.get(id)); return t ? nodeOf(id, t) : master; };
	function send(node, id, measure) {
		const to = goal(id).open(), { L, R } = node, [ll, lr, rl, rr] = gains; let l = node.l, r = node.r;
		for (let i = 0; i < BLOCK; i++) { const x = L[i], y = R[i], a = ll[i] * x + rl[i] * y, b = lr[i] * x + rr[i] * y; to.L[i] += a; to.R[i] += b; if (measure) { if (a > l) l = a; else if (-a > l) l = -a; if (b > r) r = b; else if (-b > r) r = -b; } } node.l = l; node.r = r;
	}
	function sendFlat(node, id, [ll, lr, rl, rr]) {
		const to = goal(id).open(), { L, R } = node, TL = to.L, TR = to.R; let l = node.l, r = node.r; const both = lr !== 0 || rl !== 0;
		for (let i = 0; i < BLOCK; i++) { const x = L[i], y = R[i], a = both ? ll * x + rl * y : ll * x, b = both ? lr * x + rr * y : rr * y; TL[i] += a; TR[i] += b; if (a > l) l = a; else if (-a > l) l = -a; if (b > r) r = b; else if (-b > r) r = -b; } node.l = l; node.r = r;
	}
	const nodeOf = (id, t) => { let n = nodes.get(id); if (!n) nodes.set(id, n = new Node(t.rec.fx)); return n; };

	// ---- what leads: places of the timeline, loudness that is followed, what effects listen to
	/** The place of the timeline e samples into this block for what comes out `late` samples later. At the end of a block: where it got to, not where a loop jumps to there. */
	function place(late, e) { const r = run + late + e, s = segAt(e > 0 ? r - 1 : r); return s.at + (r - s.run); }
	/** Who asks a Follow Loudness: the Ears there are, how late what it moves is, and how far into the block. */
	const ear = { of: null, late: 0, e: 0, hear: (id) => { const x = ear.of?.get(id); return x ? x.at((BLOCK - ear.e + x.late - ear.late) / BLOCK) : 0; } }, hush = [new Float64Array(BLOCK), new Float64Array(BLOCK)]; let now = null, mine = null;
	/** What the track `id` gives in this block behind its effects, d samples late; null when it is silent. */
	const giving = (id, d) => { const n = nodes.get(id); if (!n) return null; if (d <= 0) return n.on ? n.both : null; const l = n.lines?.get(`|${d}`); return l?.on ? l.pair : null; };
	/** Before a node's effects run: its Ears take in this block, and an effect that listens keeps it awake. */
	function ready(n, lead, wake) {
		now = lead; mine = n; if (lead === null) return; if (lead.ears.length) { n.ears ??= new Map(); ear.of = n.ears; for (const m of lead.ears) { let x = n.ears.get(m.id); if (!x || x.late !== m.late) n.ears.set(m.id, x = new Ear(m, m.late, x?.env)); x.m = m; ear.late = m.late; ear.e = BLOCK; x.run(m.from ? giving(m.from, 0) : n.fed ? n.both : null, place(m.late, BLOCK) - lead.zero, ear); } }
		if (wake && lead.sides && !n.fed) for (const [id, d] of lead.sides.values()) if (giving(id, d)) { n.open(); break; }
	}
	/** Before each effect: what it listens to, and where its parameters go. */
	const lead = (slot) => {
		const s = now?.sides?.get(slot.id), l = now?.moves?.fx.get(slot.id); slot.side = s ? giving(s[0], s[1]) ?? hush : null; if (!l) { if (slot.q !== null && !slot.dying) slot.still(); return; } if (slot.dying) return;
		const late = now.at.get(slot.id); ear.of = mine.ears; ear.late = late; slot.move(l, place(late, 0) - now.zero, place(late, BLOCK) - now.zero, ear);
	};
	/** At which sample an effect that begins now does so: `line` is the row it is in, whose input is `late` samples late and whose places count from `zero`. */
	let line = null, lateIn = 0, zero = 0; const when = (slot) => { let l = lateIn; for (const s of line.slots) { if (s === slot) break; if (!s.dying) l -= s.wait; } return place(l, 0) - zero; }, here = (n, late, from) => { line = n.chain; lateIn = late; zero = from; };
	/** A clip's volume as its modulators move it, before its effects. */
	function swell(n, l) {
		const at = (e) => { ear.of = n.ears; ear.late = l.late; ear.e = e; return gainOf(Math.max(SILENT + 1e-9, MOST.volume * sumOf(l.moves.volume, place(l.late, e) - l.zero, ear.hear))); }, a = n.was === run ? n.gain : at(0), b = n.gain = at(BLOCK), d = (b - a) / BLOCK, { L, R } = n; for (let i = 0; i < BLOCK; i++) { const g = a + d * i; L[i] *= g; R[i] *= g; } n.was = run + BLOCK;
	}
	/** The master's volume at the start and the end of this block, into V. */
	const V = new Float64Array(2); function loud(p) { if (p.moved === null) { V[0] = V[1] = p.volume; return; } if (p.run !== run + BLOCK) { const at = (e) => { const x = place(LIMIT_LATE, e), a = lineAt(p.moved, x) ?? 0, { moves = null } = p.lead ?? {}; ear.of = master.ears; ear.late = LIMIT_LATE; ear.e = e; return a <= SILENT || p.master.volume <= SILENT ? 0 : gainOf(p.master.volume + a + (moves?.volume ? MOST.volume * sumOf(moves.volume, x, ear.hear) : 0)); }; p.was = p.run === run ? p.gain : at(0); p.gain = at(BLOCK); p.run = run + BLOCK; } V[0] = p.was; V[1] = p.gain; }

	// ---- sends: a track out on all its ways
	const waysOf = (t) => t.ways ?? (t.bare ??= t.gate ? [{ to: t.out, d: 0, key: `${t.out}|0`, before: false, gain: 1, main: true }] : []);
	/** Adds the sound of a node on all ways of t, times a weight. */
	function part(n, t, w, dw) {
		const ways = waysOf(t); let have = false; for (const way of ways) {
			if (!way.before && !have) { for (const g of gains) g.fill(0); fill(t, w, dw); have = true; } if (way.gain === 0 && !way.main) continue; const to = way.d > 0 ? n.line(way.key, way.to, way.d).open() : goal(way.to).open(), { L, R } = n, TL = way.d > 0 ? to.inL : to.L, TR = way.d > 0 ? to.inR : to.R, k = way.gain;
			if (way.before) { for (let i = 0; i < BLOCK; i++) { const g = k * (w + dw * i); TL[i] += g * L[i]; TR[i] += g * R[i]; } continue; }
			const [ll, lr, rl, rr] = gains; let l = n.l, r = n.r; for (let i = 0; i < BLOCK; i++) { const x = L[i], y = R[i], a = ll[i] * x + rl[i] * y, b = lr[i] * x + rr[i] * y; TL[i] += k * a; TR[i] += k * b; if (way.main) { if (a > l) l = a; else if (-a > l) l = -a; if (b > r) r = b; else if (-b > r) r = -b; } } n.l = l; n.r = r;
		}
	}
	/** What waits on its way out of a node. True while there is any of it. */
	function flush(n) { let some = false; if (n.lines !== null) for (const l of n.lines.values()) if (l.run()) { some = true; if (l.to === undefined) continue; const to = goal(l.to).open(), { L, R } = l; for (let i = 0; i < BLOCK; i++) { to.L[i] += L[i]; to.R[i] += R[i]; } } return some; }
	/** The same for what is listened to from afar. */
	function tap(n, id) { const p = plan.waits.get(id), q = over ? old.waits.get(id) : undefined; for (const l of [p, q]) if (l) for (const d of l) { const x = n.line(`|${d}`, undefined, d); if (n.on && !x.fed) { x.open(); x.inL.set(n.L); x.inR.set(n.R); } } }

	/** The next BLOCK samples into outL and outR. */
	function block() {
		if (next && over === 0) { adopt(next, false); next = null; } cache.clear(); const du = over ? 1 / OVER : 0, u = over ? 1 - over / OVER : 1; master ??= new Node(plan.master.fx);
		for (const id of plan.all) {
			const t = plan.tracks.get(id), o = over ? old.tracks.get(id) ?? null : null, now = t ?? o; if (!t?.gate && !o?.gate || lean && (!now.rings || wakes !== null && run < -near - wakes.get(id))) { const n = nodes.get(id); if (n) { n.on = false; if (!flush(n)) nodes.delete(id); } continue; }
			const n = nodeOf(id, now), steady = !over || t === o;
			if (now.content) {
				if (steady || t && o && t.content === o.content && t.src === o.src) { if (now.content.some) gather(now, n, 1, 0); } else { if (o?.content) gather(o, n, 1 - u, -du); if (t?.content) gather(t, n, u, du); }
				// a clip that listens has heard the other track already when it begins
			if (now.early) for (const { z, from } of now.early) { const p = place(now.src + z.late, BLOCK); if (p > from && p < z.c.at + BLOCK && z.c.at < until) { let s = n.strands.get(z.key); if (!s) n.strands.set(z.key, s = new Node(z.fx)); s.open(); } }
			for (const [k, s] of n.strands) { const l = now.leads?.get(k) ?? null; ready(s, l, false); if (l?.moves?.volume && s.fed) swell(s, l); if (!s.chain.empty) { const z = now.content.byKey.get(k); here(s, now.src + (z?.late ?? 0), z?.c.at ?? 0); } if (s.run(s.chain.empty ? null : lead, when)) { s.tell(); for (const [f, db] of s.fx) if (db < (n.fx.get(f) ?? 0)) n.fx.set(f, db); s.fx.clear(); if (s.bad) { for (const f of s.bad) (n.bad ??= new Set()).add(f); s.bad = null; } n.open(); const { L, R } = n, { L: l, R: r } = s; for (let i = 0; i < BLOCK; i++) { L[i] += l[i]; R[i] += r[i]; } } else n.strands.delete(k); s.fed = false; }
			}
			ready(n, now.lead, true); here(n, now.src, 0); const on = n.on = n.run(n.chain.empty ? null : lead, when); n.fed = false; if (on && !n.chain.empty) n.tell(); const wide = plan.feeds !== null || over > 0 && old.feeds !== null; if (wide) tap(n, id); if (!on) { flush(n); continue; }
			if (wide) { if (steady || !o && !t.content) part(n, now, 1, 0); else { if (o) part(n, o, 1 - u, -du); if (t) part(n, t, u, du); } flush(n); continue; }
			if (steady && now.flat) { sendFlat(n, now.out, now.flat); continue; } const clear = () => { for (const g of gains) g.fill(0); }; clear();
			if (steady) { fill(now, 1, 0); send(n, now.out, true); } else if (t && o && t.out === o.out) { fill(o, 1 - u, -du); fill(t, u, du); send(n, t.out, true); } else if (!o && !t.content) { fill(t, 1, 0); send(n, t.out, true); } // a new bus: what goes to it comes in by itself
			else { if (o) { fill(o, 1 - u, -du); send(n, o.out, true); clear(); } if (t) { fill(t, u, du); send(n, t.out, true); } }
		}
		if (over) { over -= BLOCK; if (over <= 0) { over = 0; for (const id of nodes.keys()) if (!plan.tracks.has(id)) nodes.delete(id); plan.all = plan.order; } }
		const m = master; ready(m, plan.lead, true); here(m, lateOf(plan.master.fx) + LIMIT_LATE, 0); const on = m.run(m.chain.empty ? null : lead, when); m.fed = false; if (on) { if (!m.chain.empty) m.tell(); quiet = 0; const { L, R } = m;
			if (plan.moved !== null || old?.moved) { const v = old && u < 1 ? old : plan; loud(v); const a = V[0], da = (V[1] - a) / BLOCK; loud(plan); const b = V[0], db = (V[1] - b) / BLOCK; for (let i = 0; i < BLOCK; i++) { const x = a + da * i, y = b + db * i, g = v === plan ? y : x + (y - x) * (u + du * i); L[i] *= g; R[i] *= g; } }
			else { const a = old && u < 1 ? old.volume : plan.volume, b = plan.volume; for (let i = 0; i < BLOCK; i++) { const g = a === b ? b : a + (b - a) * (u + du * i); L[i] *= g; R[i] *= g; } } } else { quiet += BLOCK; m.L.fill(0); m.R.fill(0); } if (!over) old = null;
		// begun in the middle of something: the jump from silence is taken off, and that is gone within 2 ms; a hit on the very first sample stays as it is
		const at = run + LIMIT_LATE; if (at < 96 && at + BLOCK >= 0) { const { L, R } = m; for (let i = 0; i < BLOCK; i++) { const k = at + i; if (k === -1) { stepL = L[i]; stepR = R[i]; } else if (k >= 0 && k < 96 && (stepL !== 0 || stepR !== 0)) { const g = (1 + Math.cos(Math.PI * k / 96)) / 2; L[i] -= stepL * g; R[i] -= stepR * g; quiet = 0; } } }
		if (quiet > 4 * BLOCK && limiter.below === 0) { outL.fill(0); outR.fill(0); } else { limiter.run(m.L, m.R); let l = m.l, r = m.r; for (let i = 0; i < BLOCK; i++) { const x = outL[i] = m.L[i], y = outR[i] = m.R[i], a = x < 0 ? -x : x, b = y < 0 ? -y : y; if (a > l) l = a; if (b > r) r = b; } m.l = l; m.r = r; }
		run += BLOCK;
	}

	/** How long before a place what is heard there may have begun, with every way it can have gone. With effects that say themselves how far back they remember, `wakes` says for each track how long before the place it begins: none runs longer than it has to. */
	let wakes = null; function reachOf(sample) {
		const { master: m, tracks, feeds } = plan, end = pastOf(m), had = new Map(), recent = sample - RUN_UP >> BUCKET, all = [[m.fx, runUpOf(end)]], far = new Map();
		const on = (id) => { if (id === null) return end; if (had.has(id)) return had.get(id); had.set(id, [0, 0]); const t = tracks.get(id); let n = [0, 0]; for (const x of feeds?.get(id) ?? [t.out]) { const o = on(x); n = [Math.max(n[0], o[0]), Math.max(n[1], o[1])]; } n = plus(n, pastOf(t.rec)); had.set(id, n); return n; };
		for (const [id, t] of tracks) {
			if (!t.gate) continue; let n = runUpOf(on(id)); const clips = new Set(); if (t.content?.byKey.size) for (let b = sample - FAR >> BUCKET; b <= sample >> BUCKET; b++) for (const v of t.content.at.get(b) ?? []) if (v.s.own && v.first < sample && !clips.has(v.s)) { const x = plus(on(id), pastOf(v.s.c)); if (b >= recent || x[0] > 0) { n = Math.max(n, runUpOf(x)); clips.add(v.s); } }
			if (t.early) for (const { z, from, span } of t.early) if (from < sample && z.c.at + z.c.length > sample) n = Math.max(n, runUpOf(plus(on(id), span))); far.set(id, n); all.push([t.rec.fx, n]); for (const c of clips) all.push([c.fx, n]);
		}
		if (!plan.own) return Math.max(runUpOf(end), ...far.values()); const most = quickest(all.map(([fx, n]) => [loadOf(fx), n])); wakes = new Map([...far].map(([id, n]) => [id, Math.min(most, n)])); return Math.min(most, Math.max(runUpOf(end), ...far.values()));
	}

	const mixer = {
		/** From the next block on, over 5 ms; effects keep their state by their id. */
		update(s, rate = plan.fps) { next = compile(s ?? soundOf({}), rate); },
		/** To this place, with nothing left of before. Effects with a tail get up to 3 s of run-up, those that say themselves how far back they remember up to 15 s (`runUp: false`: none, for scrubbing). */
		seek(sample, { runUp = true } = {}) {
			sample = Math.round(sample); if (next) { adopt(next, true); next = null; } else adopt(plan, true); nodes.clear(); master = new Node(plan.master.fx); limiter.reset(); limiter.set(plan.master.limiter ? plan.master.ceiling : null, true); quiet = Infinity; stepL = stepR = 0; begin(sample); sample = segs[0].at;
			near = plan.late + 1024; wakes = null; let far = 0; if (runUp && (plan.feeds || plan.led || plan.own)) far = reachOf(sample); else if (runUp) { far = memoryOf(plan.master.fx); for (const t of plan.tracks.values()) { if (!t.gate) continue; far = Math.max(far, memoryOf(t.rec.fx)); if (t.content?.byKey.size) for (let b = sample - RUN_UP >> BUCKET; b <= sample >> BUCKET; b++) for (const v of t.content.at.get(b) ?? []) if (v.s.fx.length && v.first < sample) far = Math.max(far, memoryOf(v.s.fx)); } }
			far = Math.ceil(Math.min(near + Math.min(plan.feeds || plan.led || plan.own ? FAR : RUN_UP, far), Math.max(0, sample) + plan.late + 2 * BLOCK) / BLOCK) * BLOCK; if (plan.led) far += (sample % BLOCK + BLOCK) % BLOCK; run = -far; while (run < 0) { lean = run < -near; block(); } lean = false; out = 0; held = run; mixer.meters(); // what moves is worked out at the same places of the timeline wherever it was begun
		},
		/** Round and round between two places, which needn't be whole: pass k starts at round(from + k * length). length null: straight on. While it plays: from about 10 ms from now on. */
		loop(from, length = null) {
			const l = { from, length, base: 0, k: 1 }; if (!good(l)) { if (loop) { const r = run + plan.late + 2 * BLOCK, s = segAt(r); segs.length = segs.indexOf(s) + 1; s.end = Infinity; loop = null; } return; }
			if (loop && loop.from === from && loop.length === length) return; const r = run + plan.late + 2 * BLOCK, s = segAt(r), t = s.at + (r - s.run); segs.length = segs.indexOf(s) + 1; loop = l; l.base = r - t; s.end = Math.max(r, Math.round(from + length) + l.base);
		},
		/** The next n samples. `at`: where on the timeline the first of them is; `run`: how many came before since the last seek. */
		render(n) {
			const left = new Float32Array(n), right = new Float32Array(n), first = segAt(out), r = { left, right, at: first.at + (out - first.run), run: out, pass: first.pass };
			for (let i = 0; i < n;) { if (held === 0) { block(); held = BLOCK; } const k = Math.min(n - i, held), a = BLOCK - held; if (k === BLOCK) { left.set(outL, i); right.set(outR, i); } else { left.set(outL.subarray(a, a + k), i); right.set(outR.subarray(a, a + k), i); } i += k; held -= k; out += k; } while (segs.length > 1 && segs[0].end < out - RATE) segs.shift(); return r;
		},
		/** Where on the timeline the runs from `from` on are, n of them: [{ run, at, pass }], one for each time the loop goes round. */
		places(from, n) { reach(from + n); return segs.filter((s) => (s.first || s.run < from + n) && s.end > from).map((s) => { const a = s.first ? from : Math.max(from, s.run); return { run: a, at: s.at + (a - s.run), pass: s.pass }; }); },
		/** The loudest of each track (after its volume) and of what comes out since the last call, and how many dB compressors and limiter took away (0 or less). `fx`: the same for each compressor, by "track.effect". `broken`: the effects ("track.effect", "master.effect") that gave something that is no number, each told once; they began anew and were silent there. */
		meters() {
			const tracks = {}, fx = {}, broken = [], tell = (id, n) => { if (n.bad) { for (const k of n.bad) { const x = `${id}.${k}`; if (!told.has(x)) { told.add(x); broken.push(x); } } n.bad = null; } for (const [k, db] of n.fx) if (db < 0) fx[`${id}.${k}`] = db; n.fx.clear(); }; for (const [id, n] of nodes) { tracks[id] = [n.l, n.r, n.less]; n.l = n.r = n.less = 0; tell(id, n); }
			const m = master, took = limiter.took(); if (!m) return { tracks, master: [0, 0, 0], fx, broken }; const v = [m.l, m.r, Math.min(took, m.less)]; m.l = m.r = m.less = 0; tell("master", m); return { tracks, master: v, fx, broken };
		},
		get late() { return plan.late; }
	};
	plan = compile(sound ?? soundOf({}), fps); adopt(plan, true); mixer.seek(0, { runUp: false }); return mixer;
}

/**
 * Everything between two samples as [left, right]. `tail`: seconds after `to` in which what has begun rings on, but nothing new begins. `progress(share)` is awaited after each piece; when it says false, null comes back.
 */
export async function mixdown({ sound, fps, audio, from = 0, to, only = null, tail = 0, progress = null }) {
	from = Math.round(from); to = Math.round(to); const n = Math.max(1, to - from + Math.round(tail * RATE)), L = new Float32Array(n), R = new Float32Array(n), m = createMixer({ sound, fps, audio, only, until: tail > 0 ? to : Infinity }); m.seek(from);
	for (let i = 0; i < n;) { const k = Math.min(16384, n - i), r = m.render(k); L.set(r.left, i); R.set(r.right, i); i += k; if (progress && await progress(i / n) === false) return null; } return [L, R];
}
