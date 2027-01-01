// Roblox's binary files (.rbxm, .rbxl) as the things in them, as far as an animation needs them. Pure; only reads. The file comes from outside: nothing in it is believed before it is counted, and only the pieces that matter are unpacked.
const MAGIC = [0x3c, 0x72, 0x6f, 0x62, 0x6c, 0x6f, 0x78, 0x21, 0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a];
export const isBinary = (b) => b.length >= 8 && MAGIC.slice(0, 8).every((v, i) => b[i] === v);
const fail = (t) => { throw new Error(t); }, BROKEN = "this file is broken: it ends too early or has something in it that can't be";
/** An LZ4 block. Stops as soon as `most` bytes are there. */
export function unlz4(src, size, most = size) {
	const end = Math.min(size, most), out = new Uint8Array(end); let i = 0, o = 0;
	while (i < src.length && o < end) {
		const token = src[i++]; let n = token >> 4; if (n === 15) { let b; do { if (i >= src.length) fail(BROKEN); b = src[i++]; n += b; } while (b === 255); }
		if (i + n > src.length || o + n > size) fail(BROKEN); const take = Math.min(n, end - o); out.set(src.subarray(i, i + take), o); i += n; o += take; if (o >= end || i >= src.length) break;
		if (i + 2 > src.length) fail(BROKEN); const back = src[i] | src[i + 1] << 8; i += 2; if (!back || back > o) fail(BROKEN); n = (token & 15) + 4; if (n === 19) { let b; do { if (i >= src.length) fail(BROKEN); b = src[i++]; n += b; } while (b === 255); }
		if (o + n > size) fail(BROKEN); for (const stop = Math.min(end, o + n); o < stop; o++) out[o] = out[o - back];
	}
	if (o !== end) fail(BROKEN); return out;
}
/** A reader that never goes past the end. */
function over(b) {
	const view = new DataView(b.buffer, b.byteOffset, b.byteLength), utf = new TextDecoder(); let at = 0; const take = (n) => { if (!(n >= 0) || at + n > b.length) fail(BROKEN); const from = at; at += n; return from; };
	const four = (n) => { const from = take(n * 4), l = new Uint32Array(n); for (let i = 0; i < n; i++) l[i] = (b[from + i] << 24 | b[from + n + i] << 16 | b[from + 2 * n + i] << 8 | b[from + 3 * n + i]) >>> 0; return l; }, whole = (n) => Array.from(four(n), (v) => v >>> 1 ^ -(v & 1)), turn = new DataView(new ArrayBuffer(4));
	return {
		left: () => b.length - at, byte: () => b[take(1)], u32: () => view.getUint32(take(4), true), f32: () => view.getFloat32(take(4), true), raw: () => { const n = view.getUint32(take(4), true), from = take(n); return b.subarray(from, from + n); }, text() { return utf.decode(this.raw()); }, skip: take,
		four, floats: (n) => Array.from(four(n), (v) => { turn.setUint32(0, (v >>> 1 | v << 31) >>> 0); return turn.getFloat32(0); }), refs: (n) => { let sum = 0; return whole(n).map((d) => sum += d); }
	};
}
/** The 24 turns that stand in a file as one number. */
const AXIS = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
function square(id) { const x = AXIS[Math.floor((id - 1) / 6)], y = AXIS[(id - 1) % 6]; if (!x || !y) fail(BROKEN); const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]; return [0, 1, 2].flatMap((i) => [x[i], y[i], z[i]]); }
/** The values of one property for n things, or null for a kind no animation has. */
function values(r, type, n) {
	if (type === 1) return Array.from({ length: n }, () => r.raw()); if (type === 2) return Array.from({ length: n }, () => r.byte() !== 0); if (type === 3) return Array.from(r.four(n), (v) => v >>> 1 ^ -(v & 1)); if (type === 4) return r.floats(n); if (type === 0x12) return Array.from(r.four(n));
	if (type === 0x10) { const turns = Array.from({ length: n }, () => { const id = r.byte(); return id ? square(id) : Array.from({ length: 9 }, () => r.f32()); }), x = r.floats(n), y = r.floats(n), z = r.floats(n); return turns.map((t, i) => [x[i], y[i], z[i], ...t]); }
	return null;
}
/**
 * The things in a file whose kind is in `kinds`, and all the things they lie in: [{ cls, props, up, kids }], in the order of the file. wanted: { property: true }.
 * o: most (things), depth, unpacked (bytes), unzstd(bytes, most): unpacks the newer way of packing, where there is one.
 */
export function readBinary(b, kinds, wanted, o) {
	if (!isBinary(b) || b.length < 32 || !MAGIC.every((v, i) => b[i] === v)) fail("this is no Roblox model file (.rbxm or .rbxmx)"); const view = new DataView(b.buffer, b.byteOffset, b.byteLength); if (view.getUint16(14, true) !== 0) fail("this Roblox file is of a newer kind than Armature knows");
	const byId = new Map(), types = new Map(), list = [], name = new TextDecoder("latin1"); let at = 32, total = 0, ended = false, tied = false;
	while (!ended) {
		if (at + 16 > b.length) fail(BROKEN); const kind = name.decode(b.subarray(at, at + 4)), packed = view.getUint32(at + 4, true), size = view.getUint32(at + 8, true), from = at + 16, body = b.subarray(from, from + (packed || size)); at = from + (packed || size); if (at > b.length) fail(BROKEN);
		if (kind === "END\0") { ended = true; continue; } if (!["INST", "PROP", "PRNT"].includes(kind)) continue;
		// LZ4 makes at most 255 bytes of one: a size past that is a lie, and nothing is set aside for it
		const zstd = packed && body[0] === 0x28 && body[1] === 0xb5 && body[2] === 0x2f && body[3] === 0xfd, all = () => { total += size; if (total > o.unpacked) fail("this file is too large once it is unpacked"); if (!packed) return body; if (!zstd) return size > packed * 255 ? fail(BROKEN) : unlz4(body, size); if (!size) fail(BROKEN); if (!o.unzstd) fail("this file is packed in a newer way than can be read here"); let u = null; try { u = o.unzstd(body, size); } catch { fail(BROKEN); } if (u.length !== size) fail(BROKEN); return u; };
		if (kind === "INST") {
			const r = over(all()), id = r.u32(), cls = r.text(); r.byte(); const n = r.u32(); if (types.has(id)) fail(BROKEN); if (list.length + n > o.most) fail("this file has too many things in it"); const mine = r.refs(n).map((ref) => { if (byId.has(ref)) fail(BROKEN); const x = { cls, props: {}, up: null, kids: [] }; byId.set(ref, x); list.push(x); return x; }); types.set(id, { cls, mine, has: new Set() });
		} else if (kind === "PROP") {
			// the beginning says whose it is and which: most of a file is of no use here and stays packed
			if (packed && !zstd && size > 400) { const r = over(unlz4(body, size, 400)), t = types.get(r.u32()); if (!t) fail(BROKEN); const prop = r.text(); if (!takes(t.cls, prop)) continue; if (t.has.has(prop)) fail(BROKEN); }
			const r = over(all()), t = types.get(r.u32()), prop = r.text(); if (!t) fail(BROKEN); if (!takes(t.cls, prop) || !r.left()) continue; if (t.has.has(prop)) fail(BROKEN); t.has.add(prop); const v = values(r, r.byte(), t.mine.length); if (v) t.mine.forEach((x, i) => { x.props[prop] = v[i]; });
		} else {
			const r = over(all()); r.byte(); const n = r.u32(); if (n > list.length) fail(BROKEN); const kids = r.refs(n), ups = r.refs(n); tied = true;
			kids.forEach((k, i) => { const x = byId.get(k), u = ups[i] === -1 ? null : byId.get(ups[i]); if (!x || u === undefined || x.up) fail(BROKEN); x.up = u; u?.kids.push(x); });
		}
	}
	if (list.length && !tied) fail(BROKEN); for (const x of list) { let n = 0; for (let u = x.up; u; u = u.up) if (u === x) fail(BROKEN); else if (++n > o.depth) fail("this file is nested too deep"); } return list;
	function takes(cls, prop) { return prop === "Name" || kinds.has(cls) && wanted.has(prop); }
}
