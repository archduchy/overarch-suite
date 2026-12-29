// A GIF with exactly the project's colours: whole pictures, see-through or not, one after the other for ever. Numbers as in shared/pixel.mjs: 0 is see-through.

/** GIF's own packing: codes that stand for longer and longer runs. */
function pack(d, bits) {
	const out = [], clear = 1 << bits, end = clear + 1, next = new Int32Array(4096 * (clear + 1)); let size = bits + 1, free = end + 1, buffer = 0, held = 0;
	const put = (code) => { buffer |= code << held; held += size; while (held >= 8) { out.push(buffer & 255); buffer >>>= 8; held -= 8; } };
	put(clear); let at = d[0];
	for (let i = 1; i < d.length; i++) {
		const k = at * (clear + 1) + d[i], known = next[k]; if (known) { at = known; continue; }
		put(at); if (free < 4096) { next[k] = free; if (free++ === 1 << size) size++; } else { put(clear); next.fill(0); size = bits + 1; free = end + 1; }
		at = d[i];
	}
	put(at); put(end); if (held) out.push(buffer & 255); return out;
}
/** pictures: numbers of each pixel, w × h; colours: [[r, g, b], …], at most 255; waits: hundredths of a second for each picture. */
export function gif({ w, h, colours, pictures, waits }) {
	let bits = 2; while (1 << bits < colours.length + 1) bits++;
	const parts = [], two = (n) => [n & 255, n >> 8], table = new Uint8Array(3 << bits); colours.forEach((c, i) => table.set(c, 3 * (i + 1)));
	const add = (...b) => parts.push(Uint8Array.from(b));
	add(...[..."GIF89a"].map((c) => c.charCodeAt(0)), ...two(w), ...two(h), 0xf0 | bits - 1, 0, 0); parts.push(table);
	add(0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
	pictures.forEach((d, i) => {
		add(0x21, 0xf9, 4, 2 << 2 | 1, ...two(waits[i]), 0, 0, 0x2c, 0, 0, 0, 0, ...two(w), ...two(h), 0, bits);
		const data = pack(d, bits); for (let k = 0; k < data.length; k += 255) { const b = data.slice(k, k + 255); add(b.length, ...b); } add(0);
	});
	add(0x3b); const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let k = 0; for (const p of parts) { all.set(p, k); k += p.length; } return all;
}
