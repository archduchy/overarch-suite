// The colours of a moving GIF: at most 255 for the whole of it, found in some of its pictures. With few colours each stays exactly as it is, with more they are put together where they are close.

/** see(pixels) as often as wanted, then colours() once; numbers(pixels) gives each pixel its number, 1 for the first colour (0 is see-through and not used). Pixels: RGBA. */
export function gifColours(most = 255) {
	const exact = new Map(), sums = new Float64Array(32768 * 4); let few = true, list = null, near = null;
	const cell = (r, g, b) => (r >> 3) << 10 | (g >> 3) << 5 | b >> 3;
	return {
		see(d) {
			for (let i = 0; i < d.length; i += 4) { const k = cell(d[i], d[i + 1], d[i + 2]) * 4; sums[k]++; sums[k + 1] += d[i]; sums[k + 2] += d[i + 1]; sums[k + 3] += d[i + 2]; if (few) { const c = d[i] << 16 | d[i + 1] << 8 | d[i + 2]; if (!exact.has(c)) { exact.set(c, exact.size + 1); few = exact.size <= most; } } }
		},
		colours() {
			if (few) list = [...exact.keys()].map((c) => [c >> 16, c >> 8 & 255, c & 255]);
			else {
				exact.clear(); const all = []; for (let k = 0; k < 32768; k++) { const n = sums[4 * k]; if (n) all.push({ n, c: [1, 2, 3].map((i) => sums[4 * k + i] / n) }); }
				// the box whose colours differ most, weighed by how much of the pictures it is, is cut in two at its middle
				const box = (l) => { let axis = 0, width = 0, n = 0; for (let a = 0; a < 3; a++) { let lo = 255, hi = 0; for (const x of l) { lo = Math.min(lo, x.c[a]); hi = Math.max(hi, x.c[a]); } if (hi - lo > width) { width = hi - lo; axis = a; } } for (const x of l) n += x.n; return { l, axis, n, worth: l.length > 1 ? width * Math.sqrt(n) : 0 }; }, boxes = [box(all)];
				while (boxes.length < most) { let at = 0; for (let i = 1; i < boxes.length; i++) if (boxes[i].worth > boxes[at].worth) at = i; const b = boxes[at]; if (!b.worth) break; b.l.sort((x, y) => x.c[b.axis] - y.c[b.axis]); let i = 0, n = 0; while (i < b.l.length - 1 && n < b.n / 2) n += b.l[i++].n; boxes.splice(at, 1, box(b.l.slice(0, i)), box(b.l.slice(i))); }
				list = boxes.map((b) => [0, 1, 2].map((a) => Math.round(b.l.reduce((s, x) => s + x.c[a] * x.n, 0) / b.n)));
			}
			near = new Uint8Array(32768); return list;
		},
		numbers(d) {
			const out = new Uint8Array(d.length / 4);
			for (let i = 0, k = 0; i < d.length; i += 4, k++) {
				if (few) { const e = exact.get(d[i] << 16 | d[i + 1] << 8 | d[i + 2]); if (e) { out[k] = e; continue; } } const c = cell(d[i], d[i + 1], d[i + 2]);
				if (!near[c]) { const m = [(c >> 10 << 3) + 4, ((c >> 5 & 31) << 3) + 4, ((c & 31) << 3) + 4]; let best = Infinity; list.forEach((x, j) => { const w = 3 * (x[0] - m[0]) ** 2 + 6 * (x[1] - m[1]) ** 2 + (x[2] - m[2]) ** 2; if (w < best) { best = w; near[c] = j + 1; } }); } out[k] = near[c];
			}
			return out;
		}
	};
}
/** How long each picture stays, in hundredths of a second as GIF has it; together as long as the whole. */
export const gifWaits = (count, fps) => Array.from({ length: count }, (_, i) => Math.max(2, Math.round((i + 1) * 100 / fps) - Math.round(i * 100 / fps)));
