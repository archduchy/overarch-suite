// Reading .glb / .gltf models. Our own code, for both sides: the main process packs a chosen file into one .glb (packModel), the window's
// sandboxed page reads the geometry (readModel). A model file is untrusted: every count, offset and index is checked before it is used, and
// anything not understood is refused with one sentence (Refused). Nothing here touches the disk or the network.

export const LIMITS = {
	file: 256 * 1048576, json: 64 * 1048576, nodes: 20000, bones: 512, meshes: 5000, points: 5e6, triangles: 10e6,
	views: 200000, images: 256, imageSide: 8192, imagePixels: 100e6, name: 200
};
export class Refused extends Error {}
export const no = (why) => { throw new Refused(why); };
export const broken = (what) => no(`This model file is damaged: ${what}.`);
const isObj = (x) => typeof x === "object" && x !== null && !Array.isArray(x);
export const whole = (x) => Number.isSafeInteger(x) && x >= 0;
/** A list of objects in the file, or []. */
export const list = (x, what) => x === undefined ? [] : Array.isArray(x) && x.every(isObj) ? x : broken(`${what} is not a list`);
/** An entry of a list by its number. */
export const pickFrom = (all, i, what) => whole(i) && i < all.length ? all[i] : broken(`it points to ${what} that is not there`);
export const numbers = (x, n, or, what) => x === undefined ? or : Array.isArray(x) && x.length === n && x.every((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e12) ? x : broken(`${what} is not ${n} numbers`);
const number = (x, or, what) => x === undefined ? or : typeof x === "number" && Number.isFinite(x) && Math.abs(x) < 1e12 ? x : broken(`${what} is not a number`);
const mb = (n) => `${Math.round(n / 1048576)} MB`;
export const cleanName = (x, or) => typeof x === "string" && x.trim() ? x.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, LIMITS.name) : or;

// --- the container -------------------------------------------------------------------------------------------------------------------

const MAGIC = 0x46546c67, JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
export const viewOf = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
export const isGlb = (b) => b.length >= 12 && viewOf(b).getUint32(0, true) === MAGIC;

function parseJson(bytes) {
	if (bytes.length > LIMITS.json) no(`This model's description is larger than ${mb(LIMITS.json)}, which is too big to read.`);
	let json;
	try { json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { broken("its description can't be read"); }
	if (!isObj(json) || !isObj(json.asset)) broken("its description is not a glTF one");
	const v = /^(\d+)\.(\d+)$/.exec(String(json.asset.version));
	if (!v || v[1] !== "2" || (json.asset.minVersion !== undefined && json.asset.minVersion !== "2.0")) no("This model uses another version of glTF. Only glTF 2.0 can be read; saving it again in Blender gives that.");
	return json;
}

/** The two parts of a .glb: its description and its data (empty when it has none). */
export function splitGlb(bytes) {
	if (!isGlb(bytes)) broken("it does not start like a .glb file");
	const v = viewOf(bytes), size = v.getUint32(8, true);
	if (v.getUint32(4, true) !== 2) no("This model uses another version of glTF. Only glTF 2.0 can be read; saving it again in Blender gives that.");
	if (size > bytes.length || size < 20) broken("it is shorter than it says, so it was cut off");
	let at = 12, json = null, bin = null;
	while (at + 8 <= size) {
		const n = v.getUint32(at, true), kind = v.getUint32(at + 4, true);
		if (n > size - at - 8) broken("a part of it is longer than the file");
		const part = bytes.subarray(at + 8, at + 8 + n);
		if (json === null) { if (kind !== JSON_CHUNK) broken("its description is missing"); json = parseJson(part); }
		else if (kind === BIN_CHUNK && bin === null) bin = part;
		at += 8 + n + (4 - n % 4) % 4;
	}
	if (json === null) broken("its description is missing");
	return { json, bin: bin ?? new Uint8Array(0) };
}

export function joinGlb(json, parts, size) {
	const text = new TextEncoder().encode(JSON.stringify(json)), a = text.length + (4 - text.length % 4) % 4, b = size + (4 - size % 4) % 4;
	const total = 12 + 8 + a + (size > 0 ? 8 + b : 0);
	if (total > LIMITS.file) no(`This model is larger than ${mb(LIMITS.file)}, which is too big.`);
	const out = new Uint8Array(total), v = viewOf(out);
	v.setUint32(0, MAGIC, true); v.setUint32(4, 2, true); v.setUint32(8, total, true); v.setUint32(12, a, true); v.setUint32(16, JSON_CHUNK, true);
	out.fill(0x20, 20, 20 + a); out.set(text, 20);
	if (size > 0) { v.setUint32(20 + a, b, true); v.setUint32(24 + a, BIN_CHUNK, true); for (const p of parts) out.set(p.bytes, 28 + a + p.at); }
	return out;
}

function fromDataUri(uri) {
	const m = /^data:[^,]*?(;base64)?,/i.exec(uri);
	if (!m || !m[1]) broken("data written inside it can't be read");
	const text = uri.slice(m[0].length);
	if (text.length > LIMITS.file * 1.4) no(`This model is larger than ${mb(LIMITS.file)}, which is too big.`);
	try { const s = atob(text), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; } catch { return broken("data written inside it can't be read"); }
}

/**
* Whether an address inside a .gltf is a plain file beside it: "part.bin", "textures/skin.png". Never a web address, a drive, a path
* from the top or one that goes up. Gives the parts of the path, or refuses.
*/
export function besidePath(uri) {
	let p; try { p = decodeURIComponent(uri); } catch { return broken("a file name in it can't be read"); }
	const shown = JSON.stringify(p.slice(0, 80));
	if (/^[a-z][a-z0-9+.-]+:/i.test(p) || p.startsWith("//")) no(`This model wants ${shown} from somewhere else. Only files in the model's own folder are read.`);
	const parts = p.split("/").filter((x) => x !== "" && x !== ".");
	if (p === "" || p.length > 1000 || p.startsWith("/") || /[\\:*?"<>|\u0000-\u001f]/.test(p) || parts.length === 0 || parts.some((x) => x === ".." || /[. ]$/.test(x))) no(`This model wants the file ${shown}, which is not inside the model's own folder. Only files in there are read.`);
	return parts;
}

/**
* One .glb with everything in it, from a .glb or a .gltf. `readBeside(parts, room)` gives the bytes of a file in the model's folder (it
* refuses by itself). A .glb that needs no other file comes back as it is.
*/
export function packModel(bytes, readBeside) {
	if (bytes.length > LIMITS.file) no(`This model is larger than ${mb(LIMITS.file)}, which is too big.`);
	const glb = isGlb(bytes), { json, bin } = glb ? splitGlb(bytes) : { json: parseJson(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes), bin: null };
	const buffers = list(json.buffers, "its data"), images = list(json.images, "its list of pictures"), views = list(json.bufferViews, "its data list");
	if (images.length > LIMITS.images) no(`This model has more than ${LIMITS.images} pictures, which is too many.`);
	if (buffers.length > 1000) no("This model is spread over more than 1000 files, which is too many.");
	const outside = (x) => typeof x.uri === "string";
	if (glb && !buffers.some(outside) && !images.some(outside)) return bytes;
	let size = 0; const parts = [], seen = new Map();
	const add = (b) => { const at = size; parts.push({ bytes: b, at }); size += b.length + (4 - b.length % 4) % 4; if (size > LIMITS.file) no(`This model is larger than ${mb(LIMITS.file)} with its files, which is too big.`); return at; };
	const fetchOf = (uri) => { if (/^data:/i.test(uri)) return fromDataUri(uri); const p = besidePath(uri), k = p.join("/"); if (!seen.has(k)) seen.set(k, readBeside(p, LIMITS.file - size)); return seen.get(k); };
	const at = buffers.map((b, i) => {
		const data = outside(b) ? fetchOf(b.uri) : glb && i === 0 ? bin : broken("a part of its data is missing");
		if (!whole(b.byteLength) || b.byteLength > data.length) broken("a data file is shorter than it says");
		return { at: add(data.subarray(0, b.byteLength)), n: b.byteLength };
	});
	const newViews = views.map((v) => {
		const b = pickFrom(at, v.buffer, "data"), from = v.byteOffset ?? 0;
		if (!whole(from) || !whole(v.byteLength) || from + v.byteLength > b.n) broken("it points outside its data");
		return { ...v, buffer: 0, byteOffset: b.at + from };
	});
	const newImages = images.map((im) => {
		if (!outside(im)) return im;
		const data = fetchOf(im.uri), { uri, ...rest } = im;
		newViews.push({ buffer: 0, byteOffset: add(data), byteLength: data.length });
		return { ...rest, name: im.name ?? (/^data:/i.test(uri) ? undefined : uri.slice(0, LIMITS.name)), mimeType: pictureInfo(data)?.mime ?? im.mimeType ?? "unknown", bufferView: newViews.length - 1 };
	});
	const out = { ...json, buffers: size > 0 ? [{ byteLength: size }] : undefined, bufferViews: newViews.length ? newViews : undefined, images: newImages.length ? newImages : undefined };
	return joinGlb(out, parts, size);
}

// --- pictures: kind and size from the first bytes, before anything decodes them ---------------------------------------------------------

export function pictureInfo(b) {
	if (b.length < 30) return null;
	const v = viewOf(b), four = (i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
	if (v.getUint32(0) === 0x89504e47 && four(12) === "IHDR") return { mime: "image/png", w: v.getUint32(16), h: v.getUint32(20) };
	if (four(0) === "RIFF" && four(8) === "WEBP") {
		if (four(12) === "VP8 ") return { mime: "image/webp", w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff };
		if (four(12) === "VP8L") { const x = v.getUint32(21, true); return { mime: "image/webp", w: (x & 0x3fff) + 1, h: (x >>> 14 & 0x3fff) + 1 }; }
		if (four(12) === "VP8X") return { mime: "image/webp", w: 1 + (v.getUint32(24, true) & 0xffffff), h: 1 + (v.getUint32(26, true) >>> 8) };
		return null;
	}
	if (b[0] !== 0xff || b[1] !== 0xd8) return null;
	for (let i = 2; i + 9 < b.length;) {
		if (b[i] !== 0xff) return null;
		const m = b[i + 1];
		if (m === 0xff) { i++; continue; }
		if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { mime: "image/jpeg", h: v.getUint16(i + 5), w: v.getUint16(i + 7) };
		if (m === 0xd9 || m === 0xda) return null;
		i += 2 + (m === 0x01 || m >= 0xd0 && m <= 0xd7 ? 0 : v.getUint16(i + 2));
	}
	return null;
}

// --- small matrix helpers: 16 numbers, column by column, as glTF writes them ------------------------------------------------------------

export const UNIT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
	const o = new Array(16);
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
	return o;
}
export const apply = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
export function fromParts(t, q, s) {
	const n = Math.hypot(...q) || 1, [x, y, z, w] = q.map((v) => v / n);
	return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
		2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, t[0], t[1], t[2], 1];
}

// --- the model --------------------------------------------------------------------------------------------------------------------------

export const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
export const KINDS = { 5120: [1, "getInt8", 127], 5121: [1, "getUint8", 255], 5122: [2, "getInt16", 32767], 5123: [2, "getUint16", 65535], 5125: [4, "getUint32", 0], 5126: [4, "getFloat32", 0] };
const KNOWN = new Set(["KHR_mesh_quantization", "KHR_texture_transform", "KHR_materials_unlit", "KHR_materials_emissive_strength", "EXT_texture_webp"]);
/** What a model may ask for that Armature leaves out; `leftOut` says so. */
const IGNORED = /^KHR_materials_(?!variants)|^KHR_lights_punctual$|^KHR_xmp|^KHR_node_visibility$/;

function checkExtensions(json) {
	const need = json.extensionsRequired ?? [], used = json.extensionsUsed ?? [];
	if (!Array.isArray(need) || !Array.isArray(used)) broken("its list of extensions can't be read");
	const has = (x) => need.includes(x) || used.includes(x);
	if (has("KHR_draco_mesh_compression")) no("This model is compressed with Draco, which Armature can't read. Save it again without compression (in Blender: export as glTF with Compression off).");
	if (has("EXT_meshopt_compression") || has("KHR_meshopt_compression")) no("This model is compressed with Meshopt, which Armature can't read. Save it again without compression.");
	if (need.includes("KHR_texture_basisu")) no("This model's pictures are in the KTX2 format, which Armature can't read. Save it again with PNG or JPEG pictures.");
	const other = need.find((x) => !KNOWN.has(x) && !IGNORED.test(x));
	if (other !== undefined) no(`This model needs "${String(other).slice(0, 60)}", which Armature can't read.`);
}

/** Notes for the owner on what a model needs and Armature doesn't show. */
export function leftOut(json) {
	const need = (Array.isArray(json.extensionsRequired) ? json.extensionsRequired : []).filter((x) => typeof x === "string" && !KNOWN.has(x) && IGNORED.test(x));
	return [need.some((x) => x.startsWith("KHR_materials_")) && "some of its surface effects are not shown", need.includes("KHR_lights_punctual") && "its lights are left out", need.includes("KHR_node_visibility") && "parts it hides are shown"].filter(Boolean);
}

/** Everything in a .glb the app draws and poses. Throws Refused with a sentence for the owner. */
export function readModel(bytes) {
	if (bytes.length > LIMITS.file) no(`This model is larger than ${mb(LIMITS.file)}, which is too big.`);
	const { json, bin } = splitGlb(bytes);
	checkExtensions(json);
	const nodes = list(json.nodes, "its list of objects"), meshes = list(json.meshes, "its list of meshes"), skins = list(json.skins, "its list of skeletons"), accessors = list(json.accessors, "its data list");
	const views = list(json.bufferViews, "its data list"), buffers = list(json.buffers, "its data"), materials = list(json.materials, "its list of materials");
	const textures = list(json.textures, "its list of textures"), images = list(json.images, "its list of pictures"), samplers = list(json.samplers, "its list of textures");
	if (nodes.length > LIMITS.nodes) no(`This model has ${nodes.length} objects; the most Armature takes is ${LIMITS.nodes}.`);
	if (images.length > LIMITS.images) no(`This model has ${images.length} pictures; the most Armature takes is ${LIMITS.images}.`);
	if (Math.max(accessors.length, views.length, meshes.length, materials.length, textures.length, samplers.length) > LIMITS.views) no("This model has far too many parts to read.");
	if (buffers.some((b) => b.uri !== undefined) || buffers.length > 1) broken("its data is not inside it");
	const room = buffers.length === 0 ? 0 : whole(buffers[0].byteLength) && buffers[0].byteLength <= bin.length ? buffers[0].byteLength : broken("its data is shorter than it says, so it was cut off");
	const span = (i) => {
		const v = pickFrom(views, i, "data"), at = v.byteOffset ?? 0;
		if (v.extensions?.EXT_meshopt_compression || v.extensions?.KHR_meshopt_compression) no("This model is compressed with Meshopt, which Armature can't read. Save it again without compression.");
		if (v.buffer !== 0 || !whole(at) || !whole(v.byteLength) || at + v.byteLength > room) broken("it points outside its data");
		if (v.byteStride !== undefined && !(whole(v.byteStride) && v.byteStride >= 4 && v.byteStride <= 252)) broken("its data is laid out wrongly");
		return { at, n: v.byteLength, stride: v.byteStride };
	};

	/** The numbers behind an accessor, each only once. `ints`: indices and joints, kept whole. */
	const data = viewOf(bin), read = new Map(); let points = 0;
	const values = (i, types, kinds, what, ints = false) => {
		const key = `${i} ${ints}`, a = pickFrom(accessors, i, what), done = read.get(key);
		if (!types.includes(a.type) || !kinds.includes(a.componentType)) broken(`the form of ${what} is not allowed`);
		if (done) return done;
		if (a.sparse !== undefined) no("This model stores part of its data in the \"sparse\" way, which Armature can't read. Saving it again in Blender fixes that.");
		if (a.bufferView === undefined) broken(`there is no data for ${what}`);
		const v = span(a.bufferView), n = SIZES[a.type], [w, get, max] = KINDS[a.componentType], count = a.count, from = a.byteOffset ?? 0, step = v.stride ?? n * w;
		if (!whole(count) || count < 1 || !whole(from) || step < n * w) broken(`the length of ${what} is wrong`);
		if (count > (ints ? LIMITS.triangles * 3 : LIMITS.points)) no(`This model has more than ${LIMITS.points / 1e6} million points, which is too many.`);
		if (from + (count - 1) * step + n * w > v.n) broken(`the place of ${what} is outside its data`);
		points += count * n; if (points > LIMITS.points * 16) no("This model holds more data than Armature takes.");
		const out = ints ? new Uint32Array(count * n) : new Float32Array(count * n), start = bin.byteOffset + v.at + from, norm = a.normalized === true && max > 0;
		const straight = step === n * w && start % w === 0 && (a.componentType === 5126 ? Float32Array : a.componentType === 5125 ? Uint32Array : a.componentType === 5123 ? Uint16Array : a.componentType === 5121 ? Uint8Array : null);
		if (straight) out.set(new straight(bin.buffer, start, count * n));
		else for (let k = 0, o = 0; k < count; k++) for (let c = 0; c < n; c++) out[o++] = data[get](v.at + from + k * step + c * w, true);
		if (norm && !ints) for (let k = 0; k < out.length; k++) out[k] = Math.max(-1, out[k] / max);
		if (!ints) for (let k = 0; k < out.length; k++) if (!(Math.abs(out[k]) < 1e12)) broken(`there is something that is not a number in ${what}`);
		const r = { data: out, count, size: n };
		read.set(key, r);
		return r;
	};

	// objects: a tree, each with one parent at most
	const parent = new Int32Array(nodes.length).fill(-1);
	nodes.forEach((n, i) => {
		if (n.children !== undefined && !Array.isArray(n.children)) broken("its tree of objects can't be read");
		for (const c of n.children ?? []) { pickFrom(nodes, c, "an object"); if (parent[c] !== -1 || c === i) broken("an object hangs from two others"); parent[c] = i; }
	});
	const local = nodes.map((n) => n.matrix !== undefined ? numbers(n.matrix, 16, UNIT, "an object's place").slice() : fromParts(numbers(n.translation, 3, [0, 0, 0], "an object's place"), numbers(n.rotation, 4, [0, 0, 0, 1], "an object's turn"), numbers(n.scale, 3, [1, 1, 1], "an object's size")));
	const order = [], stack = [];
	for (let i = nodes.length - 1; i >= 0; i--) if (parent[i] === -1) stack.push(i);
	while (stack.length) { const i = stack.pop(); order.push(i); const c = nodes[i].children ?? []; for (let k = c.length - 1; k >= 0; k--) stack.push(c[k]); }
	if (order.length !== nodes.length) broken("its tree of objects goes round in a circle");

	// what the file's scene shows
	const scenes = list(json.scenes, "its list of scenes"), inScene = new Uint8Array(nodes.length);
	if (scenes.length) { const s = pickFrom(scenes, json.scene ?? 0, "a scene"); if (s.nodes !== undefined && !Array.isArray(s.nodes)) broken("its scene can't be read"); for (const i of s.nodes ?? []) { pickFrom(nodes, i, "an object"); inScene[i] = 1; } }
	else for (let i = 0; i < nodes.length; i++) if (parent[i] === -1) inScene[i] = 1;
	for (const i of order) if (parent[i] >= 0 && inScene[parent[i]]) inScene[i] = 1;
	const drawn = order.filter((i) => inScene[i] && nodes[i].mesh !== undefined);

	// bones: every joint of a skeleton that is used, parents before children
	const jointsOf = skins.map((s) => { if (!Array.isArray(s.joints) || s.joints.length === 0) broken("a skeleton has no bones"); s.joints.forEach((j) => pickFrom(nodes, j, "a bone")); if (new Set(s.joints).size !== s.joints.length) broken("a skeleton names a bone twice"); return s.joints; });
	const isBone = new Uint8Array(nodes.length);
	for (const i of drawn) if (nodes[i].skin !== undefined) for (const j of pickFrom(jointsOf, nodes[i].skin, "a skeleton")) isBone[j] = 1;
	// and the loose objects that an animation moves, as withMovers (moves.mjs) wrote down when the file came in
	const movers = json.extras?.armatureMovers;
	if (Array.isArray(movers)) for (const i of movers) { pickFrom(nodes, i, "an object"); if (inScene[i]) isBone[i] = 1; }
	const bones = [], boneAt = new Int32Array(nodes.length).fill(-1), above = new Int32Array(nodes.length).fill(-1), rel = new Array(nodes.length), rest = [];
	for (const i of order) {
		const up = parent[i], m = up === -1 || isBone[up] ? local[i] : mul(rel[up], local[i]);
		rel[i] = m; above[i] = up === -1 ? -1 : isBone[up] ? boneAt[up] : above[up];
		if (!isBone[i]) continue;
		boneAt[i] = bones.length; bones.push({ name: cleanName(nodes[i].name, `Bone ${bones.length + 1}`), node: i, parent: above[i] }); rest.push(m);
	}
	if (bones.length > LIMITS.bones) no(`This model has ${bones.length} bones; the most Armature takes is ${LIMITS.bones}.`);
	const world = []; bones.forEach((b, i) => world.push(b.parent < 0 ? rest[i] : mul(world[b.parent], rest[i])));

	// pictures and materials
	let pixels = 0; const pictures = new Map(), usedImages = [];
	const picture = (i) => {
		if (pictures.has(i)) return pictures.get(i);
		const im = pickFrom(images, i, "a picture"), v = span(im.bufferView), b = bin.subarray(v.at, v.at + v.n), info = pictureInfo(b);
		if (!info) no(`A picture in this model (${cleanName(im.name, `number ${i + 1}`)}) is not a PNG, JPEG or WebP one, so Armature can't read it.`);
		if (!(info.w > 0 && info.h > 0) || info.w > LIMITS.imageSide || info.h > LIMITS.imageSide) no(`A picture in this model is ${info.w} × ${info.h}; the most Armature takes is ${LIMITS.imageSide} × ${LIMITS.imageSide}.`);
		pixels += info.w * info.h; if (pixels > LIMITS.imagePixels) no("This model's pictures are too large together. Make them smaller and import it again.");
		usedImages.push({ mime: info.mime, w: info.w, h: info.h, bytes: b }); pictures.set(i, usedImages.length - 1);
		return usedImages.length - 1;
	};
	const texture = (info, what) => {
		if (info === undefined) return null;
		if (!isObj(info)) broken(`${what} can't be read`);
		const t = pickFrom(textures, info.index, "a texture"), source = t.extensions?.EXT_texture_webp?.source ?? t.source;
		if (source === undefined) { if (t.extensions?.KHR_texture_basisu) no("This model's pictures are in the KTX2 format, which Armature can't read. Save it again with PNG or JPEG pictures."); return null; }
		const s = t.sampler === undefined ? {} : pickFrom(samplers, t.sampler, "a texture setting"), x = isObj(info.extensions?.KHR_texture_transform) ? info.extensions.KHR_texture_transform : null, uv = x?.texCoord ?? info.texCoord ?? 0;
		return { image: picture(source), uv: uv === 0 || uv === 1 ? uv : 0, wrapS: s.wrapS ?? 10497, wrapT: s.wrapT ?? 10497, near: s.magFilter === 9728,
			move: x ? { offset: numbers(x.offset, 2, [0, 0], what), scale: numbers(x.scale, 2, [1, 1], what), turn: number(x.rotation, 0, what) } : null };
	};
	const plain = { name: "", color: [1, 1, 1, 1], metal: 0, rough: .8, glow: [0, 0, 0], map: null, glowMap: null, normalMap: null, normalScale: 1, alpha: "OPAQUE", cutoff: .5, twoSided: false, unlit: false };
	const madeMaterials = [plain], materialAt = new Map();
	const material = (i) => {
		if (i === undefined) return 0;
		if (materialAt.has(i)) return materialAt.get(i);
		const m = pickFrom(materials, i, "a material"), p = isObj(m.pbrMetallicRoughness) ? m.pbrMetallicRoughness : {}, strong = Math.min(20, Math.max(0, number(m.extensions?.KHR_materials_emissive_strength?.emissiveStrength, 1, "a material")));
		madeMaterials.push({
			name: cleanName(m.name, ""), color: numbers(p.baseColorFactor, 4, [1, 1, 1, 1], "a colour"), metal: number(p.metallicFactor, 1, "a material"), rough: number(p.roughnessFactor, 1, "a material"),
			glow: numbers(m.emissiveFactor, 3, [0, 0, 0], "a colour").map((v) => v * strong), map: texture(p.baseColorTexture, "a texture"), glowMap: texture(m.emissiveTexture, "a texture"), normalMap: texture(m.normalTexture, "a texture"),
			normalScale: number(m.normalTexture?.scale, 1, "a texture"), alpha: ["MASK", "BLEND"].includes(m.alphaMode) ? m.alphaMode : "OPAQUE", cutoff: number(m.alphaCutoff, .5, "a material"), twoSided: m.doubleSided === true, unlit: isObj(m.extensions?.KHR_materials_unlit)
		});
		materialAt.set(i, madeMaterials.length - 1);
		return madeMaterials.length - 1;
	};

	// geometry
	let triangles = 0, corners = 0; const made = new Map(), shapes = [];
	const F = [5126], N = [5120, 5121, 5122, 5123, 5126];
	const primitive = (p, needSkin) => {
		if (p.extensions?.KHR_draco_mesh_compression) no("This model is compressed with Draco, which Armature can't read. Save it again without compression (in Blender: export as glTF with Compression off).");
		if (Array.isArray(p.targets) && p.targets.length) no("This model has face shapes (shape keys), which Armature can't use yet. Remove them in Blender and export it again.");
		const mode = p.mode ?? 4, a = p.attributes;
		if (!isObj(a)) broken("a mesh has no points");
		if (mode !== 4 && mode !== 5 && mode !== 6 || a.POSITION === undefined) return null;
		const pos = values(a.POSITION, ["VEC3"], N, "its points"), n = pos.count;
		const extra = (id, types, kinds, what, ints) => { if (id === undefined) return null; const r = values(id, types, kinds, what, ints); if (r.count !== n) broken(`the number of ${what} does not match its points`); return r; };
		let index = p.indices === undefined ? null : values(p.indices, ["SCALAR"], [5121, 5123, 5125], "its triangles", true).data;
		if (index) for (let k = 0; k < index.length; k++) if (index[k] >= n) broken("a triangle points to a point that is not there");
		const len = index ? index.length : n;
		if (mode !== 4) {
			const at = (k) => index ? index[k] : k, out = new Uint32Array(Math.max(0, len - 2) * 3);
			for (let k = 0; k + 2 < len; k++) { const f = mode === 6 ? [0, k + 1, k + 2] : k % 2 ? [k + 1, k, k + 2] : [k, k + 1, k + 2]; for (let c = 0; c < 3; c++) out[k * 3 + c] = at(f[c]); }
			index = out;
		} else if (len % 3) { if (index) index = index.subarray(0, len - len % 3); else { index = new Uint32Array(n - n % 3); for (let k = 0; k < index.length; k++) index[k] = k; } }
		const count = (index ? index.length : n) / 3;
		if (count < 1) return null;
		const color = extra(a.COLOR_0, ["VEC3", "VEC4"], [5121, 5123, 5126], "its colours");
		let joints = null, weights = null;
		if (needSkin > 0) {
			if (a.JOINTS_0 === undefined || a.WEIGHTS_0 === undefined) broken("a mesh with a skeleton does not say which bones move it");
			const sets = [];
			for (let s = 0; s < 8 && a[`JOINTS_${s}`] !== undefined && a[`WEIGHTS_${s}`] !== undefined; s++) sets.push([extra(a[`JOINTS_${s}`], ["VEC4"], [5121, 5123], "its bones", true).data, extra(a[`WEIGHTS_${s}`], ["VEC4"], [5121, 5123, 5126], "its bone strengths").data]);
			joints = new Uint16Array(n * 4); weights = new Float32Array(n * 4);
			const all = [];
			for (let k = 0; k < n; k++) {
				all.length = 0;
				for (const [j, w] of sets) for (let c = 0; c < 4; c++) { const s = w[k * 4 + c]; if (s <= 0) continue; if (j[k * 4 + c] >= needSkin) broken("a point hangs from a bone that is not there"); all.push([j[k * 4 + c], s]); }
				if (sets.length > 1) all.sort((x, y) => y[1] - x[1]);
				let sum = 0; const top = Math.min(4, all.length); for (let c = 0; c < top; c++) sum += all[c][1];
				if (sum <= 0) { weights[k * 4] = 1; continue; }
				for (let c = 0; c < top; c++) { joints[k * 4 + c] = all[c][0]; weights[k * 4 + c] = all[c][1] / sum; }
			}
		}
		shapes.push({ count: n, triangles: count, position: pos.data, normal: extra(a.NORMAL, ["VEC3"], N, "its normals")?.data ?? null, uv: extra(a.TEXCOORD_0, ["VEC2"], N, "its texture places")?.data ?? null, uv1: extra(a.TEXCOORD_1, ["VEC2"], N, "its texture places")?.data ?? null, color: color?.data ?? null, colorSize: color?.size ?? 0, index, joints, weights });
		return { shape: shapes.length - 1, material: material(p.material) };
	};
	const parts = [];
	for (const i of drawn) {
		const node = nodes[i], mesh = pickFrom(meshes, node.mesh, "a mesh"), skin = node.skin === undefined ? null : jointsOf[node.skin], key = `${node.mesh} ${skin ? skin.length : 0}`;
		if (!made.has(key)) made.set(key, list(mesh.primitives, "a mesh").map((p) => primitive(p, skin ? skin.length : 0)).filter(Boolean));
		for (const p of made.get(key)) {
			triangles += shapes[p.shape].triangles; corners += shapes[p.shape].count;
			if (triangles > LIMITS.triangles || corners > LIMITS.points * 2) no(`This model has more than ${LIMITS.triangles / 1e6} million triangles, which is too many.`);
			parts.push({ ...p, name: cleanName(node.name, ""), bone: skin ? -1 : above[i], place: rel[i], skin: skin ? node.skin : null });
			if (parts.length > LIMITS.meshes) no(`This model is made of more than ${LIMITS.meshes} pieces, which is too many. Join some of them in Blender.`);
		}
	}
	if (parts.length === 0) no("There is nothing to show in this model: it has no meshes.");
	const usedSkins = skins.map((s, i) => {
		if (!parts.some((p) => p.skin === i)) return null;
		const joints = jointsOf[i], bind = s.inverseBindMatrices === undefined ? null : values(s.inverseBindMatrices, ["MAT4"], F, "its skeleton");
		if (bind && bind.count < joints.length) broken("its skeleton is not complete");
		return { bones: joints.map((j) => boneAt[j]), bind: joints.map((_, k) => bind ? Array.from(bind.data.subarray(k * 16, k * 16 + 16)) : UNIT) };
	});

	// how large it is as it stands
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], grow = (p) => { for (let c = 0; c < 3; c++) { if (p[c] < min[c]) min[c] = p[c]; if (p[c] > max[c]) max[c] = p[c]; } };
	for (const p of parts) {
		const s = shapes[p.shape], P = s.position;
		if (p.skin === null) { const m = p.bone < 0 ? p.place : mul(world[p.bone], p.place); for (let k = 0; k < s.count; k++) grow(apply(m, P[k * 3], P[k * 3 + 1], P[k * 3 + 2])); continue; }
		const k0 = usedSkins[p.skin], ms = k0.bones.map((b, j) => mul(world[b], k0.bind[j]));
		for (let k = 0; k < s.count; k++) { const q = [0, 0, 0]; for (let c = 0; c < 4; c++) { const w = s.weights[k * 4 + c]; if (w > 0) { const r = apply(ms[s.joints[k * 4 + c]], P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); q[0] += w * r[0]; q[1] += w * r[1]; q[2] += w * r[2]; } } grow(q); }
	}
	if (![...min, ...max].every((v) => Math.abs(v) < 1e9)) broken("its size is not a number");
	return { bones, rest, parts, shapes, skins: usedSkins, materials: madeMaterials, images: usedImages, min, max, triangles, animations: list(json.animations, "its animations").length };
}
