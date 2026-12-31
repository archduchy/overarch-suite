// Mixes the sound of a document (docs/130-contract.md, B): one engine for playing, scrubbing, WAV and video, so what is heard is what comes out. Pure, for the worker, the page and plain node.
// It works in blocks of BLOCK samples on a count of its own that never goes back ("run"); a list says which place of the timeline each run is, so a loop goes round while the tails of the effects ring on.
// What the limiter and a distortion are late by is taken out by reading that much ahead: `late` below is always "how much later than here it comes out at the end".
import { SILENT, soundOf, voicesOf, spanOf, endOf, heard, fadeAt, lineAt, panOf, gainOf } from "./sound.mjs";
import { RATE, BLOCK, LIMIT_LATE, read, Stretch, Chain, Limiter, lateOf, tailOf } from "./sound-dsp.mjs";
export { RATE, BLOCK } from "./sound-dsp.mjs";

/** The ramp of a sound that starts or ends in its middle; how long a change of the document takes to go over; the most a start in the middle runs up. */
const RAMP = 48, OVER = 256, RUN_UP = 3 * RATE, BUCKET = 16;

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

// --- from clips to voices ----------------------------------------------------------------------------------------------------------------------------
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b), bare = (fx) => JSON.stringify(fx.map(({ id, ...f }) => f));
/** Whether b goes on with the same sound where a stops, at the same speed: a cut, whatever else was changed since. A vary of the pitch turns each piece round its own hit, so those don't fit together. */
function goesOn(a, b) {
	if (endOf(a) !== b.at || a.file !== b.file || a.pattern !== b.pattern || a.pitch !== b.pitch || a.vary?.pitch || b.vary?.pitch) return false; if (a.pattern !== null) return Math.abs(a.from + a.length - b.from) < .01;
	return a.speed === b.speed && a.keepPitch === b.keepPitch && a.reverse === b.reverse && a.side === b.side && Math.abs(a.reverse ? b.from + spanOf(b) - a.from : a.from + spanOf(a) - b.from) < .01;
}
/** Whether nothing at all was changed since the cut: then the two are played as the one they were, bit for bit. */
function untouched(a, b) {
	if (a.volume !== b.volume || a.pan !== b.pan || a.fadeOut || b.fadeIn || !same(a.vary, b.vary) || a.fx.length !== b.fx.length || a.fx.length && bare(a.fx) !== bare(b.fx)) return false; const by = b.at - a.at;
	for (const k of ["volume", "pan"]) { const x = a.lines[k] ?? [], y = b.lines[k] ?? []; if (x.length !== y.length || x.some((p, i) => p[0] !== y[i][0] + by || p[1] !== y[i][1] || p[2] !== y[i][2])) return false; } return true;
}
/** Everything one track plays: { clips, strands, at: Map of buckets with the voices in them, lates }. A strand is a clip, or several that were one: its voices, and its effects. */
function build(clips, files, patterns, fps, mute) {
	const list = clips.filter((c) => mute || !c.mute).map((c, i) => [c, i]).sort((a, b) => a[0].at - b[0].at || a[1] - b[1]), strands = [], ends = new Map(), out = { clips, fps, files: new Map(), patterns: new Map(), byKey: new Map(), at: new Map(), lates: [], some: false };
	for (const [c] of list) {
		const before = ends.get(c.at)?.find((s) => !s.next && goesOn(s.c, c)); let s;
		if (before && untouched(before.c, c)) { const a = before.c; s = before; s.c = { ...a, length: a.length + c.length, from: a.reverse ? c.from : a.from, fadeOut: c.fadeOut, fadeOutCurve: c.fadeOutCurve }; const l = ends.get(c.at); l.splice(l.indexOf(s), 1); }
		else { s = { key: c.id, c, next: false, joined: false, fx: c.fx, late: lateOf(c.fx) }; strands.push(s); if (before && c.file !== null && !before.c.fadeOut) { before.next = true; s.joined = true; } }
		const e = endOf(s.c); if (ends.has(e)) ends.get(e).push(s); else ends.set(e, [s]);
	}
	for (const s of strands) {
		const { c } = s, p = c.pattern === null ? null : patterns.get(c.pattern), ids = p ? [...new Set(p.rows.map((r) => r.file))] : c.file === null ? [] : [c.file]; if (p) out.patterns.set(p.id, p); for (const id of ids) out.files.set(id, files.get(id));
		s.volume = c.lines.volume?.length ? c.lines.volume : null; s.pan = c.lines.pan?.length ? c.lines.pan : null; s.end = endOf(c); let any = false;
		for (const v of voicesOf({ files: ids.map((id) => files.get(id)?.rec).filter(Boolean), patterns: p ? [p] : [] }, c, fps)) { const x = voice(v, s, files.get(v.file)); if (!x) continue; any = true; for (let b = x.first >> BUCKET, z = x.end - 1 >> BUCKET; b <= z; b++) { const l = out.at.get(b); if (l) l.push(x); else out.at.set(b, [x]); } }
		if (any) { out.some = true; if (s.fx.length) out.byKey.set(s.key, s); if (!out.lates.includes(s.late)) out.lates.push(s.late); }
	}
	return out;
}
/** Whether a sound that starts at this frame starts there by itself: it is all but silent before, so a ramp would only blunt its hit. */
function sharp(audio, at, dir) { let was = 0, is = 0; for (const x of audio.channels) { for (let i = 1; i <= RAMP; i++) was = Math.max(was, Math.abs(x[at - dir * i] ?? 0)); for (let i = 0; i < 480; i++) is = Math.max(is, Math.abs(x[at + dir * i] ?? 0)); } return was <= 1e-3 || was <= .04 * is; }
/** A voice ready to be read: which samples of the timeline it has, and for each of them the sample of its source. */
function voice(v, s, file) {
	const whole = file?.audio; if (!whole || gainOf(v.volume) === 0 && !s.volume || v.volume === -Infinity) return null;
	const audio = sideOf(whole, v.side), one = audio.channels.length < 2, back = v.reverse, first = Math.ceil(v.start - 1e-6), dir = back ? -1 : 1; let last = Math.ceil(v.start + v.length - 1e-6), src, off, way = dir;
	if (v.stretch) { const { speed, pitch } = v.stretch; src = stream(audio, `s|${speed}|${pitch}|${file.anchors}`, () => { const x = new Stretch(audio, speed, pitch, file.marks); return new Stream(!one, (m, n, L, R) => x.read(m, n, L, R)); }); off = back ? Math.round(v.to / speed + v.start) : Math.round(v.from / speed - v.start); }
	else if (Math.abs(v.rate - 1) < 1e-9) { src = null; off = back ? Math.round(v.to + v.start) : Math.round(v.from - v.start); }
	else { const rate = v.rate * dir, p = back ? v.to - (first - v.start) * v.rate : v.from + (first - v.start) * v.rate; src = stream(audio, `r|${rate}|${p}`, () => new Stream(!one, (m, n, L, R) => read(audio, p + m * rate, rate, n, L, R))); off = -first; way = 1; }
	// in its middle: there is a sample of it right before the first, or right after the last, that isn't played. Read fast, a start a few frames in can have none before it: then it begins as the whole file does.
	// A clip has whole samples, so a whole file can end up to one step short of its end; that is no cut either
	const place = (t) => back ? v.to - (t - v.start) * v.rate : v.from + (t - v.start) * v.rate, was = place(first - 1), near = Math.max(.5, v.rate - 1e-6), fileClip = s.c.file !== null;
	const begins = back ? v.to < audio.frames - .5 && was < audio.frames - .5 : v.from > .5 && was > -1e-6, ends = back ? v.from > near : v.to < audio.frames - near; let out = ends && !(fileClip && s.c.fadeOut >= RAMP);
	if (v.stop !== null) { const e = Math.round(v.stop); if (e < last) { last = e; out = true; } } if (last <= first) return null; const next = fileClip && s.next, m = panOf(v.pan, one).map((x) => x * gainOf(v.volume));
	return { s, src, X: audio.channels[0], Y: audio.channels[1] ?? null, frames: audio.frames, one, off, way, first, last, end: next ? last + RAMP : last, in: s.joined || begins && !(fileClip && s.c.fadeIn >= RAMP) && !sharp(audio, Math.round(back ? v.to : v.from), dir), out: out && !next, next, volume: v.volume, pan: v.pan, m };
}

/** What only one clip, or one track (with all that goes to it), lets through, when a part is written by itself. Mute and solo don't count for it. */
function letThrough(sound, only) { if (!only) return null; const by = new Map(sound.tracks.map((t) => [t.id, t])), track = only.clip ? sound.clips.find((c) => c.id === only.clip)?.track : only.track; return (t) => { for (let x = t, n = 0; x && n < 600; x = by.get(x.out), n++) if (x.id === track) return true; return false; }; }

class Node {
	constructor(fx) { this.chain = new Chain(fx); this.L = new Float64Array(BLOCK); this.R = new Float64Array(BLOCK); this.fed = false; this.idle = Infinity; this.strands = new Map(); this.l = 0; this.r = 0; this.less = 0; this.fx = new Map(); }
	/** Ready to be added to. */
	open() { if (!this.fed) { this.L.fill(0); this.R.fill(0); this.fed = true; } return this; }
	/** Its effects, also while only their tail is left. False: nothing to hear. */
	run() {
		const { chain } = this; if (this.fed) this.idle = 0; else if (this.idle !== Infinity) this.idle += BLOCK; if (chain.empty) { const f = this.fed; if (!f) this.idle = Infinity; return f; }
		if (this.idle === Infinity) return false; if (this.idle > chain.tail) { chain.reset(); this.idle = Infinity; return false; } this.open(); chain.run(this.L, this.R); return true;
	}
	tell() { const v = this.chain.less((id, db) => { if (db < (this.fx.get(id) ?? 0)) this.fx.set(id, db); }); if (v < this.less) this.less = v; }
}

/**
 * `audio(fileId)`: { channels: [Float32Array, (Float32Array)], frames } at 48,000, or null while it isn't there (then it is silent; call update again when it is).
 * `only`: { track } or { clip }: nothing else is heard. `until`: nothing that starts at or after this sample.
 */
export function createMixer({ sound, fps, audio, only = null, until = Infinity }) {
	let plan = null, old = null, next = null, over = 0, latest = null; const nodes = new Map(), limiter = new Limiter(); let master = null, run = 0, out = 0, held = 0, segs = [], loop = null, quiet = Infinity, stepL = 0, stepR = 0, lean = false;
	const outL = new Float32Array(BLOCK), outR = new Float32Array(BLOCK), env = new Float64Array(BLOCK), G = new Float64Array(8), A = new Float64Array(4), B = new Float64Array(4), gains = Array.from({ length: 4 }, () => new Float64Array(BLOCK)), blank = Float64Array.of(0, 0, 0, 0);

	// ---- the plan: what of the last one is still true is kept, so an edit costs only what it touched
	function compile(s, rate) {
		const was = latest, files = new Map(), marks = new Map(), patterns = new Map(s.patterns.map((p) => [p.id, p])), mark = (id, hit) => { if (hit === null) return; if (!marks.has(id)) marks.set(id, new Set()); marks.get(id).add(hit); };
		const lists = new Map(s.tracks.map((t) => [t.id, []])); for (const c of s.clips) { lists.get(c.track)?.push(c); if (c.keepPitch && c.file !== null) mark(c.file, c.hit); } for (const p of s.patterns) for (const r of p.rows) if (r.keepPitch) mark(r.file, r.hit);
		for (const f of s.files) { const a = audio(f.id) ?? null, m = marks.has(f.id) ? [...marks.get(f.id)].sort((x, y) => x - y) : [], key = m.join(), o = was?.files.get(f.id); files.set(f.id, o && o.rec === f && o.audio === a && o.key === key ? o : { rec: f, audio: a, key, marks: [...f.hits.map((h) => h[0]), ...m], anchors: `${key}|${f.hits.map((h) => h[0]).join()}` }); }
		const by = new Map(s.tracks.map((t) => [t.id, t])), through = letThrough(s, only), lateAll = lateOf(s.master.fx) + LIMIT_LATE, tracks = new Map(), after = (t) => { let n = lateAll; for (let x = t.out && by.get(t.out); x; x = x.out && by.get(x.out)) n += lateOf(x.fx); return n; }, ring = (t) => { for (let x = t; x; x = x.out && by.get(x.out)) if (tailOf(x.fx) > 0) return true; return tailOf(s.master.fx) > 0; };
		const solo = s.tracks.some((t) => t.solo), gate = (t) => through ? through(t) : t.kind === "bus" ? !t.mute : solo || t.mute || t.out ? heard(s, t) : true; let late = lateAll;
		for (const t of s.tracks) {
			const o = was?.tracks.get(t.id); let content = null;
			if (t.kind === "sound") { let l = lists.get(t.id); if (only?.clip) l = l.filter((c) => c.id === only.clip); const p = o?.content; content = p && p.fps === rate && p.clips.length === l.length && p.clips.every((c, i) => c === l[i]) && [...p.files].every(([id, f]) => files.get(id) === f) && [...p.patterns].every(([id, x]) => patterns.get(id) === x) ? p : build(l, files, patterns, rate, !!only?.clip); }
			const own = lateOf(t.fx), a = after(t), g = through && t.kind === "bus" ? true : gate(t), x = { rec: t, content, out: t.out, gate: g, after: a, src: a + own, rings: ring(t) || !!content?.byKey.size, flat: t.lines.volume?.length || t.lines.pan?.length ? null : panOf(t.pan, false).map((v) => v * (g ? gainOf(t.volume) : 0)) };
			for (const n of content?.lates ?? []) late = Math.max(late, x.src + n); late = Math.max(late, x.src);
			tracks.set(t.id, o && o.rec === t && o.content === content && o.gate === g && o.after === a && o.src === x.src ? o : x);
		}
		const deep = (t) => { let n = 0; for (let x = t; x.out && by.has(x.out); x = by.get(x.out)) n++; return n; }, order = [...s.tracks.filter((t) => t.kind === "sound"), ...s.tracks.filter((t) => t.kind === "bus").map((t) => [t, deep(t)]).sort((a, b) => b[1] - a[1]).map((x) => x[0])].map((t) => t.id);
		return latest = { sound: s, fps: rate, files, tracks, order, master: s.master, volume: gainOf(s.master.volume), late };
	}
	function adopt(p, jump) {
		if (!jump && plan) { old = plan; over = OVER; } else { old = null; over = 0; } plan = p; plan.all = old ? [...p.order.filter((id) => p.tracks.get(id).content), ...old.order.filter((id) => !p.tracks.has(id)), ...p.order.filter((id) => !p.tracks.get(id).content)] : p.order;
		if (jump) return; for (const [id, n] of nodes) { const t = p.tracks.get(id); if (!t) continue; n.chain.set(t.rec.fx); if (t.content) for (const [k, s] of n.strands) { const x = t.content.byKey.get(k); if (x) s.chain.set(x.fx); } }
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
	function level(v, t, to) { const { s } = v, at = t - s.c.at, a = s.volume ? lineAt(s.volume, at) : 0, g = a <= SILENT || v.volume <= SILENT ? 0 : gainOf(v.volume + a), m = panOf(s.pan ? Math.max(-100, Math.min(100, v.pan + lineAt(s.pan, at))) : v.pan, v.one); for (let i = 0; i < 4; i++) to[i] = m[i] * g; }
	function lay(v, X, Y, j, way, n, o, L, R, c, shaped) {
		const a = G[0], d = G[3], da = G[4], dd = G[7];
		if (da === 0 && dd === 0 && G[5] === 0 && G[6] === 0 && !shaped) {
			if (!Y) { for (let i = 0; i < n; i++, j += way) { const x = X[j]; L[o + i] += a * x; R[o + i] += d * x; } return; }
			const b = G[1], e = G[2]; if (b === 0 && e === 0) { for (let i = 0; i < n; i++, j += way) { L[o + i] += a * X[j]; R[o + i] += d * Y[j]; } return; }
			for (let i = 0; i < n; i++, j += way) { const x = X[j], y = Y[j]; L[o + i] += a * x + e * y; R[o + i] += b * x + d * y; } return;
		}
		const b = G[1], e = G[2], db = G[5], de = G[6]; for (let i = 0; i < n; i++, j += way) { const w = shaped ? env[o + i] : 1, u = c + i, x = X[j] * w; if (Y) { const y = Y[j] * w; L[o + i] += (a + da * u) * x + (e + de * u) * y; R[o + i] += (b + db * u) * x + (d + dd * u) * y; } else { L[o + i] += (a + da * u) * x; R[o + i] += (d + dd * u) * x; } }
	}
	function sing(v, p, L, R, w, dw) {
		let a = Math.max(p.t, v.first); const b = Math.min(p.t + p.n, v.end); if (a >= b || p.gone && v.first >= p.lim) return; const { s } = v, { c } = s, o = p.o - p.t, inside = !p.gone && v.first < p.lim && p.k < RAMP;
		const shaped = w !== 1 || dw !== 0 || p.gone || inside || v.in && a < v.first + RAMP || v.out && b > v.last - RAMP || b > v.last || c.fadeIn > 0 && a < c.at + c.fadeIn || c.fadeOut > 0 && b > s.end - c.fadeOut;
		if (shaped) for (let t = a; t < b; t++) {
			let g = w + dw * (o + t); const k = p.k + t - p.t; if (p.gone) g *= 1 - (k + .5) / RAMP; else if (inside && k < RAMP) g *= (k + .5) / RAMP; if (v.in && t < v.first + RAMP) g *= (t - v.first + .5) / RAMP; if (t >= v.last) g *= 1 - (t - v.last + .5) / RAMP; else if (v.out && t >= v.last - RAMP) g *= (v.last - t - .5) / RAMP;
			if (c.fadeIn > 0 && t < c.at + c.fadeIn) g *= fadeAt(c.fadeInCurve, (t - c.at) / c.fadeIn); if (c.fadeOut > 0 && t > s.end - c.fadeOut) g *= fadeAt(c.fadeOutCurve, (s.end - t) / c.fadeOut); env[o + t] = g;
		}
		const lines = s.volume || s.pan; if (!lines) { G.set(v.m); G.fill(0, 4); }
		while (a < b) {
			// lines are worked out every BLOCK samples of the timeline, whatever the engine's own blocks are, and go straight from one to the next
			let z = b; if (lines) { const from = a & -BLOCK; z = Math.min(z, from + BLOCK); level(v, from, A); level(v, from + BLOCK, B); for (let i = 0; i < 4; i++) { G[i] = A[i]; G[4 + i] = (B[i] - A[i]) / BLOCK; } }
			let j = v.off + v.way * a;
			if (!v.src) { const n = z - a; let skip = 0, m = n; if (v.way > 0) { if (j < 0) skip = Math.min(n, -j); m = Math.min(n, v.frames - j); } else { if (j >= v.frames) skip = Math.min(n, j - v.frames + 1); m = Math.min(n, j + 1); } if (m > skip) lay(v, v.X, v.Y, j + v.way * skip, v.way, m - skip, o + a + skip, L, R, (a & BLOCK - 1) + skip, shaped); a = z; continue; }
			while (a < z) { const i = Math.floor(j / PAGE), q = j - i * PAGE, n = Math.min(z - a, v.way > 0 ? PAGE - q : q + 1), page = v.src.page(i); lay(v, page.L, page.R, q, v.way, n, o + a, L, R, a & BLOCK - 1, shaped); a += n; j += v.way * n; }
		}
	}
	/** All voices of a track under this block, times a weight that goes from w on by dw a sample. */
	function gather(t, node, w, dw) {
		for (const late of t.content.lates) for (const p of pieces(t.src + late)) for (let b = p.t >> BUCKET, first = b, z = p.t + p.n - 1 >> BUCKET; b <= z; b++) {
			const l = t.content.at.get(b); if (l) for (const v of l) {
				if (v.s.late !== late || v.first >= p.t + p.n || v.end <= p.t || b > first && v.first >> BUCKET !== b || v.first >= until) continue; let to = node;
				if (v.s.fx.length) { to = node.strands.get(v.s.key); if (!to) node.strands.set(v.s.key, to = new Node(v.s.fx)); } to.open(); sing(v, p, to.L, to.R, w, dw);
			}
		}
	}

	// ---- one track out into its bus or the master
	/** Adds a track's gains for each sample of the block to `gains`, times a weight. */
	function fill(t, w, dw) {
		if (t.flat) { for (let c = 0; c < 4; c++) { const g = gains[c], f = t.flat[c]; if (f !== 0) for (let i = 0; i < BLOCK; i++) g[i] += f * (w + dw * i); } return; } if (!t.gate) return;
		const { rec } = t, at = (x, to) => { const a = rec.lines.volume ? lineAt(rec.lines.volume, x) : 0, g = a <= SILENT ? 0 : gainOf(rec.volume <= SILENT ? SILENT : rec.volume + a), m = panOf(rec.lines.pan ? Math.max(-100, Math.min(100, rec.pan + lineAt(rec.lines.pan, x))) : rec.pan, false); for (let i = 0; i < 4; i++) to[i] = m[i] * g; };
		for (const p of pieces(t.after)) {
			if (p.gone) continue; for (let a = p.t; a < p.t + p.n;) { const from = a & -BLOCK, z = Math.min(p.t + p.n, from + BLOCK); at(from, A); at(from + BLOCK, B); for (let c = 0; c < 4; c++) { const g = gains[c], d = (B[c] - A[c]) / BLOCK; for (let x = a; x < z; x++) { const i = p.o + x - p.t; g[i] += (A[c] + d * (x - from)) * (w + dw * i); } } a = z; }
			if (p.k < RAMP) { at(p.lim, A); at(p.was, B); for (let i = p.o; i < p.o + Math.min(p.n, RAMP - p.k); i++) for (let c = 0; c < 4; c++) gains[c][i] += (B[c] - A[c]) * (1 - (p.k + i - p.o + .5) / RAMP) * (w + dw * i); } // the loop goes round: no jump in the line
		}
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

	/** The next BLOCK samples into outL and outR. */
	function block() {
		if (next && over === 0) { adopt(next, false); next = null; } cache.clear(); const du = over ? 1 / OVER : 0, u = over ? 1 - over / OVER : 1; master ??= new Node(plan.master.fx);
		for (const id of plan.all) {
			const t = plan.tracks.get(id), o = over ? old.tracks.get(id) ?? null : null, now = t ?? o; if (!t?.gate && !o?.gate || lean && !now.rings) { const n = nodes.get(id); if (n) nodes.delete(id); continue; }
			const n = nodeOf(id, now), steady = !over || t === o;
			if (now.content) {
				if (steady || t && o && t.content === o.content && t.src === o.src) { if (now.content.some) gather(now, n, 1, 0); } else { if (o?.content) gather(o, n, 1 - u, -du); if (t?.content) gather(t, n, u, du); }
				for (const [k, s] of n.strands) { if (s.run()) { s.tell(); for (const [f, db] of s.fx) if (db < (n.fx.get(f) ?? 0)) n.fx.set(f, db); s.fx.clear(); n.open(); const { L, R } = n, { L: l, R: r } = s; for (let i = 0; i < BLOCK; i++) { L[i] += l[i]; R[i] += r[i]; } } else n.strands.delete(k); s.fed = false; }
			}
			const on = n.run(); n.fed = false; if (!on) continue; if (!n.chain.empty) n.tell();
			if (steady && now.flat) { sendFlat(n, now.out, now.flat); continue; } const clear = () => { for (const g of gains) g.fill(0); }; clear();
			if (steady) { fill(now, 1, 0); send(n, now.out, true); } else if (t && o && t.out === o.out) { fill(o, 1 - u, -du); fill(t, u, du); send(n, t.out, true); } else if (!o && !t.content) { fill(t, 1, 0); send(n, t.out, true); } // a new bus: what goes to it comes in by itself
			else { if (o) { fill(o, 1 - u, -du); send(n, o.out, true); clear(); } if (t) { fill(t, u, du); send(n, t.out, true); } }
		}
		if (over) { over -= BLOCK; if (over <= 0) { over = 0; for (const id of nodes.keys()) if (!plan.tracks.has(id)) nodes.delete(id); plan.all = plan.order; } }
		const m = master, on = m.run(); m.fed = false; if (on) { if (!m.chain.empty) m.tell(); quiet = 0; const { L, R } = m, a = old && u < 1 ? old.volume : plan.volume, b = plan.volume; for (let i = 0; i < BLOCK; i++) { const g = a === b ? b : a + (b - a) * (u + du * i); L[i] *= g; R[i] *= g; } } else { quiet += BLOCK; m.L.fill(0); m.R.fill(0); } if (!over) old = null;
		// begun in the middle of something: the jump from silence is taken off, and that is gone within 2 ms; a hit on the very first sample stays as it is
		const at = run + LIMIT_LATE; if (at < 96 && at + BLOCK >= 0) { const { L, R } = m; for (let i = 0; i < BLOCK; i++) { const k = at + i; if (k === -1) { stepL = L[i]; stepR = R[i]; } else if (k >= 0 && k < 96 && (stepL !== 0 || stepR !== 0)) { const g = (1 + Math.cos(Math.PI * k / 96)) / 2; L[i] -= stepL * g; R[i] -= stepR * g; quiet = 0; } } }
		if (quiet > 4 * BLOCK && limiter.below === 0) { outL.fill(0); outR.fill(0); } else { limiter.run(m.L, m.R); let l = m.l, r = m.r; for (let i = 0; i < BLOCK; i++) { const x = outL[i] = m.L[i], y = outR[i] = m.R[i], a = x < 0 ? -x : x, b = y < 0 ? -y : y; if (a > l) l = a; if (b > r) r = b; } m.l = l; m.r = r; }
		run += BLOCK;
	}

	const mixer = {
		/** From the next block on, over 5 ms; effects keep their state by their id. */
		update(s, rate = plan.fps) { next = compile(s ?? soundOf({}), rate); },
		/** To this place, with nothing left of before. Effects with a tail get up to 3 s of run-up (`runUp: false`: none, for scrubbing). */
		seek(sample, { runUp = true } = {}) {
			sample = Math.round(sample); if (next) { adopt(next, true); next = null; } else adopt(plan, true); nodes.clear(); master = new Node(plan.master.fx); limiter.reset(); limiter.set(plan.master.limiter ? plan.master.ceiling : null, true); quiet = Infinity; stepL = stepR = 0; begin(sample); sample = segs[0].at;
			const near = plan.late + 1024; let far = 0; if (runUp) { far = tailOf(plan.master.fx); for (const t of plan.tracks.values()) { if (!t.gate) continue; far = Math.max(far, tailOf(t.rec.fx)); if (t.content?.byKey.size) for (let b = sample - RUN_UP >> BUCKET; b <= sample >> BUCKET; b++) for (const v of t.content.at.get(b) ?? []) if (v.s.fx.length && v.first < sample) far = Math.max(far, tailOf(v.s.fx)); } }
			far = Math.ceil(Math.min(near + Math.min(RUN_UP, far), Math.max(0, sample) + plan.late + 2 * BLOCK) / BLOCK) * BLOCK; run = -far; while (run < 0) { lean = run < -near; block(); } lean = false; out = 0; held = 0; mixer.meters();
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
		/** The loudest of each track (after its volume) and of what comes out since the last call, and how many dB compressors and limiter took away (0 or less). `fx`: the same for each compressor, by "track.effect". */
		meters() {
			const tracks = {}, fx = {}, tell = (id, n) => { for (const [k, db] of n.fx) if (db < 0) fx[`${id}.${k}`] = db; n.fx.clear(); }; for (const [id, n] of nodes) { tracks[id] = [n.l, n.r, n.less]; n.l = n.r = n.less = 0; tell(id, n); }
			const m = master, took = limiter.took(); if (!m) return { tracks, master: [0, 0, 0], fx }; const v = [m.l, m.r, Math.min(took, m.less)]; m.l = m.r = m.less = 0; tell("master", m); return { tracks, master: v, fx };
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
