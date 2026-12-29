// What can be typed into a number field and into the time of the timeline: sums (45+10, 90/2, +=5) and times (a frame, 1.5 s, 0:00:01:30, +12, -5).
// A small reader of its own, never eval: only digits, a point, + - * / and brackets, and both the text and the brackets in it have a limit.

/** The longest text that is read, and how deep brackets and signs may go. */
export const LONGEST = 200, DEEPEST = 24;

/** The value of a sum, or null when it isn't one. `now` is the field's present value, for +=5, -=5, *=2 and /=2. */
export function readSum(text, now = 0) {
	if (typeof text !== "string" || text.length > LONGEST) return null;
	const lead = /^\s*([-+*/])=/.exec(text), s = lead ? text.slice(lead[0].length) : text;
	let at = 0, bad = false, deep = 0;
	const peek = () => { while (at < s.length && (s[at] === " " || s[at] === "\t")) at++; return s[at]; };
	const no = () => { bad = true; return 0; };
	const work = (op, a, b) => op === "+" ? a + b : op === "-" ? a - b : op === "*" ? a * b : a / b;
	const chain = (part, ops) => { let v = part(); while (!bad && ops.includes(peek() ?? "none")) { const op = s[at++]; v = work(op, v, part()); } return v; };
	function one() {
		const c = peek();
		if (c === "+" || c === "-" || c === "(") {
			if (++deep > DEEPEST) return no();
			at++; let v;
			if (c === "(") { v = sum(); if (peek() !== ")") return no(); at++; } else v = c === "-" ? -one() : one();
			deep--; return v;
		}
		const n = /^(?:\d+\.?\d*|\.\d+)/.exec(s.slice(at)); if (!n) return no();
		at += n[0].length; return Number(n[0]);
	}
	const times = () => chain(one, "*/"), sum = () => chain(times, "+-");
	const v = sum(); if (bad || peek() !== undefined) return null;
	const all = lead ? work(lead[1], now, v) : v; return Number.isFinite(all) ? all + 0 : null;
}

/**
* A typed time in seconds, or null when it isn't one. A whole number is a frame, a number with a point or an "s" is seconds, 0:00:01:30 is read
* as the timeline writes it (frames last). With + or - in front it counts from `now`. It may lie outside the animation; the caller keeps it inside.
*/
export function readTime(text, { fps, now }) {
	const m = typeof text === "string" && text.length <= 40 ? /^\s*([-+]?)\s*(?:(\d+)|(\d*\.\d+|\d+\.?)\s*s?|(\d+(?::\d{1,3}){1,3}))\s*$/i.exec(text) : null; if (!m) return null;
	let frames;
	if (m[2] !== undefined) frames = Number(m[2]);
	else if (m[4] !== undefined) { const p = m[4].split(":").map(Number), last = p.pop(); frames = p.reduce((a, x) => a * 60 + x, 0) * Math.max(1, Math.round(fps)) + last; }
	else frames = Math.round(Number(m[3]) * fps);
	const t = m[1] ? (Math.round(now * fps) + (m[1] === "-" ? -frames : frames)) / fps : frames / fps;
	return Number.isFinite(t) ? t : null;
}

// --- between two keys ---
/** The key times on both sides of t, one at t left out: [before, after], or null when one side has none. */
export function sides(times, t) {
	let a = -Infinity, b = Infinity;
	for (const x of times) if (Math.abs(x - t) > 1e-6) { if (x < t) a = Math.max(a, x); else b = Math.min(b, x); }
	return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
}
/** a at 0, b at 1, straight in between and past both; the ends exactly, so that no rounding is left in them. */
export const mixed = (a, b, p) => p === 0 ? a : p === 1 ? b : a + (b - a) * p;
