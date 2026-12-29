// Models the tests make themselves, as .glb or .gltf bytes. Nothing here comes from outside.
const zlib = require("zlib");
function crc(b) { let c, t = 0xffffffff; for (const x of b) { c = (t ^ x) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1; t = t >>> 8 ^ c; } return (t ^ 0xffffffff) >>> 0; }
/** A PNG of w × h; paint(x, y) gives [r, g, b, a]. `say` writes another size into its header. */
function png(w, h, paint, say = [w, h]) {
	const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(paint(x, y)).copy(raw, y * (w * 4 + 1) + 1 + x * 4);
	const chunk = (n, d) => { const b = Buffer.concat([Buffer.from(n), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o; };
	const head = Buffer.alloc(13); head.writeUInt32BE(say[0]); head.writeUInt32BE(say[1], 4); head[8] = 8; head[9] = 6;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** Collects data: b.f32([...], "VEC3") gives an accessor's number. */
function builder() {
	const parts = [], views = [], accessors = []; let at = 0;
	const raw = (buf, extra = {}) => { views.push({ buffer: 0, byteOffset: at, byteLength: buf.length, ...extra }); parts.push(buf); at += buf.length; const p = (4 - at % 4) % 4; if (p) { parts.push(Buffer.alloc(p)); at += p; } return views.length - 1; };
	const acc = (arr, type, componentType, extra = {}) => { const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]; accessors.push({ bufferView: raw(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)), componentType, count: arr.length / n, type, ...extra }); return accessors.length - 1; };
	return { raw, views, accessors, f32: (a, t) => acc(Float32Array.from(a), t, 5126), u8: (a, t, x) => acc(Uint8Array.from(a), t, 5121, x), u16: (a, t, x) => acc(Uint16Array.from(a), t, 5123, x), u32: (a, t) => acc(Uint32Array.from(a), t, 5125),
		json: (j) => ({ asset: { version: "2.0" }, scene: 0, ...j, accessors, bufferViews: views, buffers: [{ byteLength: at }] }), bin: () => Buffer.concat(parts) };
}
function glb(json, bin) {
	let t = Buffer.from(JSON.stringify(json)); t = Buffer.concat([t, Buffer.alloc((4 - t.length % 4) % 4, 32)]);
	const h = Buffer.alloc(20); h.write("glTF"); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + t.length + (bin.length ? 8 + bin.length : 0), 8); h.writeUInt32LE(t.length, 12); h.write("JSON", 16);
	const b = Buffer.alloc(8); b.writeUInt32LE(bin.length); b.write("BIN\0", 4);
	return bin.length ? Buffer.concat([h, t, b, bin]) : Buffer.concat([h, t]);
}
/** A box's 24 points, normals, texture places and triangles, from corner a to corner b. */
function box(a, b) {
	const P = [], N = [], U = [], I = [];
	for (let ax = 0; ax < 3; ax++) for (const s of [0, 1]) {
		const u = (ax + 1) % 3, v = (ax + 2) % 3, k = P.length / 3, n = [0, 0, 0]; n[ax] = s ? 1 : -1;
		for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const p = [0, 0, 0]; p[ax] = s ? b[ax] : a[ax]; p[u] = x ? b[u] : a[u]; p[v] = y ? b[v] : a[v]; P.push(...p); N.push(...n); U.push(x, y); }
		I.push(...(s ? [k, k + 1, k + 2, k, k + 2, k + 3] : [k, k + 2, k + 1, k, k + 3, k + 2]));
	}
	return { P, N, U, I };
}
const T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
/**
* A chain of `n` bones, each `len` above the one before, with a box round each bone and a little ball-like box ("tip") hung on the last
* bone without a skeleton. `edit(json, builder)` changes it before it is written.
*/
function chain({ n = 2, len = 2, side = .5, edit, form = "glb", sides = 1, picture } = {}) {
	const b = builder(), P = [], N = [], U = [], I = [], J = [], W = [];
	for (let i = 0; i < n; i++) for (let s = 0; s < sides; s++) {
		const y0 = i * len + len * s / sides, m = box([-side, y0, -side], [side, y0 + len / sides, side]), k = P.length / 3;
		P.push(...m.P); N.push(...m.N); U.push(...m.U); I.push(...m.I.map((x) => x + k)); for (let q = 0; q < 24; q++) { J.push(i, 0, 0, 0); W.push(1, 0, 0, 0); }
	}
	const tip = box([-.3, 0, -.3], [.3, .6, .3]), pic = b.raw(picture ?? png(16, 16, (x, y) => (x >> 2) + (y >> 2) & 1 ? [240, 120, 40, 255] : [250, 230, 90, 255]));
	const wide = P.length / 3 > 65535, prim = { attributes: { POSITION: b.f32(P, "VEC3"), NORMAL: b.f32(N, "VEC3"), TEXCOORD_0: b.f32(U, "VEC2"), JOINTS_0: n > 256 ? b.u16(J, "VEC4") : b.u8(J, "VEC4"), WEIGHTS_0: b.f32(W, "VEC4") }, indices: wide ? b.u32(I, "SCALAR") : b.u16(I, "SCALAR"), material: 0 };
	const hat = { attributes: { POSITION: b.f32(tip.P, "VEC3"), NORMAL: b.f32(tip.N, "VEC3") }, indices: b.u16(tip.I, "SCALAR"), material: 1 };
	const bones = Array.from({ length: n }, (_, i) => ({ name: `Bone ${i + 1}`, translation: [0, i ? len : 0, 0], ...(i < n - 1 ? { children: [i + 1] } : { children: [n + 1] }) }));
	const json = b.json({
		scenes: [{ nodes: [0, n] }], nodes: [...bones, { name: "Body", mesh: 0, skin: 0 }, { name: "Tip", mesh: 1, translation: [0, len, 0] }],
		meshes: [{ primitives: [prim] }, { primitives: [hat] }], skins: [{ joints: bones.map((_, i) => i), inverseBindMatrices: b.f32(bones.flatMap((_, i) => T(0, -i * len, 0)), "MAT4") }],
		materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }, { pbrMetallicRoughness: { baseColorFactor: [.1, .4, .9, 1], metallicFactor: 1 } }],
		textures: [{ source: 0, sampler: 0 }], samplers: [{ magFilter: 9728 }], images: [{ bufferView: pic, mimeType: "image/png" }]
	});
	const e = edit?.(json, b) ?? json;
	return form === "parts" ? { json: e, bin: b.bin() } : glb(e, b.bin());
}
module.exports = { png, builder, glb, box, chain, T };
