// What the layers of the synthesiser sound like before their loudness is shaped (docs/180-synth.md): waves without folding back, noise in colours, ringing bodies, clicks, crackles, pulses. Pure; all chance comes from a seed.
// Everything is made as a whole, not in blocks: a made sound is rendered once and is then a file like any other.
export const RATE = 48000, STEP = 16;
const { PI, sin, cos, exp, log, sqrt, abs, min, max, floor, ceil, round } = Math, TAU = 2 * PI;

/** Chance from a seed: the same numbers in the same order every time (mulberry32). */
export function chance(seed) { let a = seed | 0; return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/** A seed out of a seed and a word. */
export function seedOf(seed, word) { let h = 0x811c9dc5 ^ seed; for (const c of word) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); return (h ^ h >>> 12) >>> 0; }

// --- waves without folding back ------------------------------------------------------------------------------------------------------------------------
const SIZE = 4096, SINE = Float64Array.from({ length: SIZE + 1 }, (_, i) => sin(TAU * i / SIZE)), PARTIALS = [512, 362, 256, 181, 128, 90, 64, 45, 32, 22, 16, 11, 8, 5, 4, 3, 2, 1], tables = {};
/** One round of a wave with so many partials, for each step of half an octave: the highest partial then always lies between 14 and 28 kHz, and what folds back lies above hearing. */
function tablesOf(form) {
	return tables[form] ??= PARTIALS.map((most) => {
		const t = new Float64Array(SIZE + 1); for (let h = 1; h <= most; h++) { const a = form === "saw" ? 2 / PI / h : h & 1 ? 8 / PI / PI / h / h * (h & 2 ? -1 : 1) : 0; if (a) for (let i = 0, k = 0; i < SIZE; i++, k = k + h & SIZE - 1) t[i] += a * SINE[k]; } t[SIZE] = t[0]; return t;
	});
}
const at = (t, p) => { const x = (p - floor(p)) * SIZE, i = floor(x); return t[i] + (t[i + 1] - t[i]) * (x - i); };

/** `p`: the layer's settings; `n` samples; `ratio`: how much higher than its pitch it is, one value every STEP samples; `next`: chance. Fills L and R; true when both sides are the same. */
function tone(p, n, ratio, next, L, R) {
	const count = p.voices, form = p.form, t = form === 0 ? null : tablesOf(form === 1 ? "triangle" : "saw"), w = p.pulse / 100, fall = exp(-4.6 / (p.fmTime * RATE / 1000) * STEP), gain = 1 / sqrt(count);
	for (let v = 0; v < count; v++) {
		const side = count > 1 ? 2 * v / (count - 1) - 1 : 0, f = p.freq * 2 ** (side * p.detune / 1200) / RATE, pan = (v & 1 ? -side : side) * p.wide / 100, gl = gain * cos((pan + 1) * PI / 4), gr = gain * sin((pan + 1) * PI / 4); let a = count > 1 ? next() : 0, m = count > 1 ? next() : 0, index = p.fm;
		for (let i = 0, c = 0; i < n; i += STEP, c++) {
			const f0 = min(.45, f * ratio[c]), f1 = min(.45, f * ratio[c + 1]), e = min(n, i + STEP), deep = min(index, max(0, (.44 / f0 - 1) / p.ratio - 1)) / TAU, reach = f0 * (1 + deep * TAU * p.ratio); index *= fall; let k = 0; if (t) while (k < PARTIALS.length - 1 && PARTIALS[k] * reach > .58) k++; const tab = t ? t[k] : SINE;
			for (let j = i; j < e; j++) { const inc = f0 + (f1 - f0) * (j - i) / STEP; const q = deep > 0 ? a + deep * at(SINE, m) : a, y = form === 2 ? at(tab, q) - at(tab, q + w) : at(tab, q); L[j] += gl * y; R[j] += gr * y; a += inc; if (a >= 1) a -= 1; if (deep > 0) { m += inc * p.ratio; if (m >= 1) m -= floor(m); } }
		}
	}
	return count === 1 || p.wide === 0;
}
function sub(p, n, ratio, next, L, R) {
	const f = p.freq / RATE, h = p.harm / 100; let a = 0; for (let i = 0; i < n; i++) { const c = i >> 4, r = ratio[c] + (ratio[c + 1] - ratio[c]) * (i - c * STEP) / STEP; L[i] = at(SINE, a) + h * (.5 * at(SINE, 2 * a) + .35 * at(SINE, 3 * a)); a += min(.2, f * r); if (a >= 1) a -= 1; } R.set(L); return true;
}

// --- noise ---------------------------------------------------------------------------------------------------------------------------------------------
/** One colour of noise as a function that gives the next value. Pink: Paul Kellet's filter, within half a dB of 3 dB an octave. */
export function noiseOf(colour, next) {
	const white = () => 2 * next() - 1; if (colour === 0) return white;
	if (colour === 2) { let y = 0; return () => y = .996 * y + .09 * white(); }
	let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, last = 0; const pink = () => { const w = white(); a = .99886 * a + w * .0555179; b = .99332 * b + w * .0750759; c = .969 * c + w * .153852; d = .8665 * d + w * .3104856; e = .55 * e + w * .5329522; f = -.7616 * f - w * .016898; const o = a + b + c + d + e + f + g + w * .5362; g = w * .115926; return o * .2; };
	return colour === 1 ? pink : () => { const o = pink(), v = o - last; last = o; return v; };
}
function noise(p, n, ratio, next, L, R) {
	const w = p.wide / 100, k = 1 / sqrt((1 - w) ** 2 + w * w), one = next, two = chance(floor(next() * 4294967296));
	if (p.colour === 4) {
		let phase = 1, a = 0, b = 0; for (let i = 0; i < n; i++) { phase += min(1, p.held * ratio[i >> 4] / RATE); if (phase >= 1) { phase -= 1; a = 2 * one() - 1; b = 2 * two() - 1; } L[i] = a; R[i] = k * ((1 - w) * a + w * b); } return w === 0;
	}
	const x = noiseOf(p.colour, one), y = noiseOf(p.colour, two); if (w === 0) { for (let i = 0; i < n; i++) L[i] = x(); R.set(L); return true; } for (let i = 0; i < n; i++) { const v = x(); L[i] = v; R[i] = k * ((1 - w) * v + w * y()); } return false;
}

// --- bodies that ring ------------------------------------------------------------------------------------------------------------------------------------
const MEMBRANE = [1, 1.593, 2.136, 2.295, 2.653, 2.917, 3.156, 3.5, 3.6, 4.059, 4.15, 4.61], CHURCH = [.5, 1, 1.2, 1.5, 2, 2.5, 2.67, 3, 4, 5.33, 6.67, 8];
const more = (list, k, by) => k < list.length ? list[k] : list.at(-1) + (k - list.length + 1) * by, bar = (k) => (k + 1.5) ** 2 / 2.25;
/** For each material: the ratio of overtone k to the lowest, how much quieter the high ones are struck, how much sooner they die. Plates, bars, glass and skins as in textbooks; what makes none of them perfect is "Irregularity". */
const MATERIALS = [
	{ of: (k) => (1 + .42 * k) ** 1.35, tilt: .1, damp: 0 }, { of: (k) => (1 + .5 * k) ** 1.25 * (k & 1 ? 1.07 : 1), tilt: 0, damp: -.1 }, { of: (k) => more(CHURCH, k, 1.37), tilt: .35, damp: .1 }, { of: (k) => ((k + 2) / 2) ** 2, tilt: .25, damp: .2 },
	{ of: (k) => k % 3 === 2 ? bar(floor(k * .67)) * .71 : bar(floor(k * .67)), tilt: .55, damp: .5 }, { of: (k) => 1 + .47 * k, tilt: .2, damp: .5 }, { of: (k) => more(MEMBRANE, k, .31), tilt: .8, damp: .35 }
];
/** The overtones of a body: [Hz, ring time in s, loudness]. */
export function overtones(p, next) {
	const m = MATERIALS[p.what], out = []; for (let k = 0; k < p.modes; k++) { const loose = p.odd / 100, r = m.of(k) * (k ? 1 + loose * .22 * (2 * next() - 1) : 1), hz = p.freq * r, lowest = p.freq * m.of(0), a = (.15 + .85 * abs(sin((k + 1) * PI * p.place / 100))) * (k + 1) ** -m.tilt * (1 - loose * .7 * next()); out.push([hz, p.ring / 1000 * min(1, (lowest / hz) ** max(0, p.damp / 100 + m.damp)) * (1 + .3 * loose * (next() - .5)), a]); }
	return out;
}
function ring(p, n, ratio, next, L, R, until) {
	// what it is struck with: one smooth push as long as the two touch, which is what makes it bright or dull; or noise for as long as it is scraped
	const width = max(2, p.touch * RATE / 1000), push = min(n, ceil(width) + 1), rub = p.rub / 100, long = rub > 0 ? min(n, until) : push, x = new Float64Array(long); let sum = 0; for (let i = 0; i < push; i++) sum += x[i] = i < width ? (1 - cos(TAU * (i + .5) / width)) / 2 : 0; for (let i = 0; i < push; i++) x[i] *= (1 - rub) / sum;
	if (rub > 0) { const soft = exp(-TAU * min(.45, 600 / (width / RATE * 48000) / 48)), g = .06 * rub; let y = 0, grab = 1, to = 1; for (let i = 0; i < long; i++) { if (i % 192 === 0) to = next() ** 2; grab += (to - grab) * .01; y = soft * y + (1 - soft) * (2 * next() - 1); x[i] += g * y * grab / sqrt(1 - soft + .02); } }
	let moves = false, top = 0; for (let c = 0; c * STEP < n + STEP; c++) { if (ratio[c] !== ratio[0]) moves = true; top = max(top, ratio[c]); } const two = p.beat > 0, w = p.wide / 100;
	for (const [hz, time, loud] of overtones(p, next)) {
		const split = two ? p.beat * (.4 + .6 * next()) : 0, lean = w * (2 * next() - 1); for (let s = 0; s < (two ? 2 : 1); s++) {
			const f = hz + s * split; if (f * top > .45 * RATE || f < 12) continue; const r = exp(-6.908 / (time * RATE)), pan = s ? -lean : lean, gl = loud * cos((pan + 1) * PI / 4), gr = loud * sin((pan + 1) * PI / 4); let a = TAU * f / RATE, c = r * cos(a * ratio[0]), d = r * sin(a * ratio[0]), u = 0, v = 0;
			for (let i = 0; i < n; i += STEP) {
				if (moves) { const b = a * ratio[i >> 4]; c = r * cos(b); d = r * sin(b); } const e = min(n, i + STEP);
				for (let j = i; j < e; j++) { const t = c * u - d * v + (j < long ? x[j] : 0); v = d * u + c * v; u = t; L[j] += gl * v; R[j] += gr * v; }
				if (i > long && u * u + v * v < 1e-16) break;
			}
		}
	}
	return w === 0;
}

// --- many small ones ----------------------------------------------------------------------------------------------------------------------------------
/** At most so many samples of small sounds in one layer: with more they are made shorter, so no recipe can take for ever. */
const MANY = 12e6;
const spread = (pan) => [cos((pan + 1) * PI / 4) * Math.SQRT2, sin((pan + 1) * PI / 4) * Math.SQRT2];
/** A short burst of noise that dies away. */
function burst(L, R, from, long, a, pan, next) { const [gl, gr] = spread(pan), e = min(L.length, from + long), by = exp(-5.5 / long); let g = a; for (let i = max(0, from); i < e; i++, g *= by) { const v = g * (2 * next() - 1); L[i] += gl * v; R[i] += gr * v; } }
/** One round of a wave under a bell: a push and a pull, so nothing is left over below hearing. `from` needn't be whole. */
function tick(L, R, from, long, a, pan) { const [gl, gr] = spread(pan), b = ceil(from), e = min(L.length, ceil(from + long)); for (let i = max(0, b); i < e; i++) { const u = (i - from) / long, v = a * sin(TAU * u) * (1 - cos(TAU * u)) / 1.3; L[i] += gl * v; R[i] += gr * v; } }
function click(p, n, ratio, next, L, R) {
	const long = max(3, p.long * RATE / 1000); if (p.kind === 0) { tick(L, R, 0, long, 1, 0); return true; } if (p.kind === 1) { burst(L, R, 0, ceil(long), 1, 0, next); return true; }
	const over = p.over * RATE / 1000; for (let k = 0; k < p.count; k++) { const place = k === 0 ? 0 : next() ** 1.3 * over; burst(L, R, round(place), ceil(long * (.35 + .65 * next())), (k === 0 ? 1 : .35 + .65 * next()) * (1 - .5 * place / over), (2 * next() - 1) * .35, next); } return false;
}
const STEPS5 = [0, 2, 4, 7, 9], onScale = (st) => { const o = floor(st / 12), r = st - 12 * o; let best = 0; for (const s of [...STEPS5, 12]) if (abs(s - r) < abs(best - r)) best = s; return 12 * o + best; };
/** One tiny sound of a kind at `from`, `long` samples, its pitch f in Hz. */
function grain(kind, L, R, from, long, f, a, pan, next) {
	const [gl, gr] = spread(pan), e = min(L.length, from + long), w = TAU * min(.42 * RATE, f) / RATE, by = exp(-6 / long); let g = a;
	if (kind === 0) { const q = .55, s = Math.tan(w / 2), a1 = 1 / (1 + s * (s + q)), a2 = s * a1, a3 = s * a2; let x = 0, y = 0; for (let i = from; i < e; i++, g *= by) { const v3 = 2 * next() - 1 - y, v1 = a1 * x + a2 * v3, v2 = y + a2 * x + a3 * v3; x = 2 * v1 - x; y = 2 * v2 - y; const v = g * q * v1 * 1.6; L[i] += gl * v; R[i] += gr * v; } return; }
	let p = 0, m = 0, h = 1; const soft = kind === 2 ? max(8, long * .08) : kind === 4 ? 40 : 3, fall = exp(-18 / long), bright = TAU * min(.42 * RATE, f * (kind === 4 ? 3.5 : 1.83)) / RATE;
	for (let i = from, k = 0; i < e; i++, k++, g *= by) {
		const up = k < soft ? k / soft : 1; let v; switch (kind) {
			case 1: p += min(2.6, w * (1 + 2.5 * h)); h *= fall; v = sin(p) * .8 + (k < 24 ? (2 * next() - 1) * .8 : 0); break;
			case 2: p += w * (1 + .55 * k / long); v = sin(p); break;
			case 3: p += w; m += bright; v = .6 * sin(p) + .4 * sin(m) + (k < 20 ? (2 * next() - 1) * .6 : 0); break;
			default: p += w; m += bright; h *= fall; v = sin(p + 1.3 * h * sin(m)); }
		v *= g * up; L[i] += gl * v; R[i] += gr * v;
	}
}
function grains(p, n, ratio, next, L, R) {
	const T = n / RATE, c = p.clump / 100, most = min(3000, p.rate * max(1, 2 ** p.grow)), long = max(12, min(p.long * RATE / 1000, MANY / max(1, most * T))), slow = glide(chance(floor(next() * 4294967296)), 3.1); let t = 0;
	while (true) {
		t += -log(1 - next()) / most; const from = floor(t * RATE); if (from >= n) break; const now = min(3000, p.rate * 2 ** (p.grow * from / n)), gate = slow(t), dense = now / most * (1 - c + c * 2.4 * gate ** 3), yes = next(), u = next(), v = next(), w = next(), z = next(); if (yes > dense) continue;
		let st = (u + v - 1) * p.range * 6; if (p.of === 4) st = onScale(st); const f = max(40, min(17000, p.freq * ratio[from >> 4] * 2 ** (st / 12))); grain(p.of, L, R, from, ceil(long * (.5 + .5 * z)), f, .12 + .88 * w ** 2.2, (2 * next() - 1) * p.wide / 100, next);
	}
	return p.wide === 0;
}
function pulses(p, n, ratio, next, L, R) {
	const long = max(3, min(p.long * RATE / 1000, MANY / max(1, min(4000, p.rate * 8) * n / RATE))), rough = p.rough / 100; let t = 0; while (t < n) { const f = min(4000, max(.2, p.rate * ratio[floor(t) >> 4])); if (rough < 1) tick(L, R, t, long, 1 - rough, 0); if (rough > 0) burst(L, R, floor(t), ceil(long), rough, 0, next); t += RATE / f * max(.1, 1 + p.jitter / 100 * 1.7 * (next() - .5)); } return true;
}
/** Chance that glides: from one value to the next, `rate` times a second, 0 to 1. Asked for times that only go forward. */
export function glide(next, rate) { let k = 0, a = next(), b = next(); return (t) => { const x = t * rate; while (x >= k + 1) { k++; a = b; b = next(); } const u = x - k, s = u * u * (3 - 2 * u); return a + (b - a) * s; }; }

export const MAKE = { tone, noise, ring, click, sub, grains, pulses };
