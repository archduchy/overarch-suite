// Reading .obj models. An .obj becomes the same kind of .glb as every other model (packObj), so the page and saved scenes know only that one form.
// Untrusted like every model file: every number and index is checked, too much of anything is refused with one sentence. Its colours and pictures
// are other files beside it; when one of those can't be used the model still comes in, and a note says what is missing.
import { LIMITS, Refused, besidePath, pictureInfo, joinGlb } from "./glb.mjs";

const no = (why) => { throw new Refused(why); };
const LINE = 4 * 1048576, MTL = 16 * 1048576, FAN_OVER = 256, LIBS = 100;

/** A typed list that grows. */
class Grow {
	constructor(Type) { this.a = new Type(1024); this.n = 0; }
	push(x) { if (this.n === this.a.length) { const b = new this.a.constructor(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = x; }
	bytes() { return new Uint8Array(this.a.buffer, 0, this.n * this.a.BYTES_PER_ELEMENT); }
}

/** Calls `fn(word, rest, number of the line)` for every line that says something; a "\" at the end carries on in the next line. */
function eachLine(bytes, fn) {
	let at = 0, nr = 0, held = [], size = 0;
	const d = new TextDecoder("utf-8");
	while (at < bytes.length) {
		let end = bytes.indexOf(10, at); if (end < 0) end = bytes.length;
		nr++;
		if (end - at + size > LINE) no(`This model file can't be read: line ${nr} is far too long.`);
		let s = d.decode(bytes.subarray(at, end)).trim(); at = end + 1;
		// a remark may end in a "\" of its own ("# from C:\models\"): the next line is not part of it
		if (!held.length && s[0] === "#") continue;
		const on = s.endsWith("\\");
		if (on || held.length) {
			held.push(on ? s.slice(0, -1) : s); size += s.length + 1;
			if (on && at < bytes.length) continue;
			s = held.join(" ").trim(); held = []; size = 0;
		}
		if (s === "" || s[0] === "#") continue;
		const m = /\s/.exec(s);
		fn(m ? s.slice(0, m.index) : s, m ? s.slice(m.index + 1).trim() : "", nr);
	}
}

/** The file a line of an .obj or .mtl names, or null: at that place under the model's folder, else by its bare name right beside the model (such files often name a folder of another PC). `why(text)` hears why not. */
function sideFile(name, readBeside, room, why) {
	const plain = name.replace(/^"(.*)"$/, "$1").replace(/\\/g, "/"), tries = [plain, plain.split("/").pop()];
	let said = "";
	for (const t of new Set(tries)) {
		try { return readBeside(besidePath(t.split("/").map(encodeURIComponent).join("/")), room); } catch (e) { if (!(e instanceof Refused)) throw e; said = e.message; }
	}
	why?.(said); return null;
}

/** The file name in a "map_…" line, behind its options. */
function mapName(rest) {
	const w = rest.split(/\s+/); let i = 0;
	while (i < w.length - 1 && /^-[a-z]+$/i.test(w[i])) {
		const o = w[i++].toLowerCase();
		if (o === "-mm") i += 2;
		else if (o === "-o" || o === "-s" || o === "-t") for (let k = 0; k < 3 && i < w.length - 1 && Number.isFinite(Number(w[i])); k++) i++;
		else i++;
	}
	return w.slice(i).join(" ");
}

function readMaterials(bytes, into) {
	let m = null;
	eachLine(bytes, (word, rest) => {
		if (word === "newmtl") { if (into.size >= LIMITS.meshes) { m = null; return; } into.set(rest, m = { color: null, alpha: 1, glow: null, rough: .8, metal: 0, map: "", glowMap: "", normalMap: "", cut: "" }); return; }
		if (!m) return;
		const n = rest.split(/\s+/).map(Number), one = (or) => Number.isFinite(n[0]) ? Math.min(1, Math.max(0, n[0])) : or, three = () => n.length >= 3 && n.slice(0, 3).every((x) => x >= 0 && x <= 1000) ? n.slice(0, 3) : n.length === 1 && n[0] >= 0 && n[0] <= 1000 ? [n[0], n[0], n[0]] : null;
		switch (word.toLowerCase()) {
			case "kd": m.color = three() ?? m.color; break;
			case "ke": m.glow = three() ?? m.glow; break;
			case "d": m.alpha = one(m.alpha); break;
			case "tr": m.alpha = 1 - one(1 - m.alpha); break;
			case "ns": if (n[0] >= 0) m.rough = 1 - Math.sqrt(Math.min(n[0], 1000) / 1000); break;
			case "pr": m.rough = one(m.rough); break;
			case "pm": m.metal = one(m.metal); break;
			case "map_kd": m.map = mapName(rest); break;
			case "map_ke": m.glowMap = mapName(rest); break;
			case "map_d": m.cut = mapName(rest); break;
			case "norm": case "map_kn": m.normalMap = mapName(rest); break;
		}
	});
}

/** How much looking for a good cut one file may cost; past it, and past FAN_OVER corners, a face is cut as a fan, so a made-up file can't keep the app busy. `dents`: a face with a dent was. */
const budget = { left: 0, dents: false };
/** Cuts a face with many corners into triangles, also one with a dent. `P(k)` gives corner k's place; calls `cut(a, b, c)`. */
function triangulate(n, P, normal, cut) {
	if (n === 3) return cut(0, 1, 2);
	const [nx, ny, nz] = normal.map(Math.abs), u = nx > ny && nx > nz ? 1 : 0, v = nz >= nx && nz >= ny ? 1 : 2, X = [], Y = [];
	for (let k = 0; k < n; k++) { const p = P(k); X.push(p[u]); Y.push(p[v]); }
	let area = 0; for (let k = 0, j = n - 1; k < n; j = k++) area += X[j] * Y[k] - X[k] * Y[j];
	const s = area < 0 ? -1 : 1, side = (a, b, c) => s * ((X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]));
	const left = Array.from({ length: n }, (_, k) => k);
	if (n <= FAN_OVER && budget.left > 0) for (let tries = 0, i = 0; left.length > 3 && tries < left.length;) {
		const m = left.length; budget.left -= m;
		const a = left[(i + m - 1) % m], b = left[i % m], c = left[(i + 1) % m];
		let ear = side(a, b, c) > 0;
		for (let k = 0; ear && k < m; k++) { const q = left[k]; if (q !== a && q !== b && q !== c && side(a, b, q) >= 0 && side(b, c, q) >= 0 && side(c, a, q) >= 0) ear = false; }
		if (ear) { cut(a, b, c); left.splice(i % m, 1); tries = 0; } else { i = (i + 1) % m; tries++; }
		i %= left.length;
	}
	for (let k = 1; k + 1 < left.length; k++) { if (left.length > 3 && side(left[0], left[k], left[k + 1]) < 0) budget.dents = true; cut(left[0], left[k], left[k + 1]); }
}

/** One .glb with everything in it, and what is missing, from an .obj. `readBeside(parts, room)` gives the bytes of a file in the model's folder or refuses. */
export function packObj(bytes, readBeside) {
	if (bytes.length > LIMITS.file) no(`This model is larger than ${Math.round(LIMITS.file / 1048576)} MB, which is too big.`);
	budget.left = 3e8; budget.dents = false;
	if (bytes.subarray(0, 4096).includes(0)) no("This is not a 3D model: an .obj model is a text file, and this one is not.");
	const V = new Grow(Float32Array), T = new Grow(Float32Array), N = new Grow(Float32Array), C = new Grow(Float32Array);
	const libs = [], groups = new Map(), smooth = new Map(); let group = null, material = "", soft = 0, triangles = 0, points = 0, faces = 0, uvs = false;
	const bad = (nr, what) => no(`This model file is damaged: line ${nr} ${what}.`);
	const put = (into, rest, n, least, nr) => {
		const w = rest.split(/\s+/);
		if (w.length < least) bad(nr, "is not complete");
		for (let k = 0; k < n; k++) { const x = k < w.length ? Number(w[k]) : 0; if (!(Math.abs(x) < 1e12)) bad(nr, "has something that is not a number"); into.push(x); }
		if (into.n / n > LIMITS.points) no(`This model has more than ${LIMITS.points / 1e6} million points, which is too many.`);
		return w;
	};
	const groupOf = () => {
		if (groups.has(material)) return groups.get(material);
		if (groups.size >= LIMITS.meshes) no(`This model has more than ${LIMITS.meshes} materials, which is too many.`);
		const g = { name: material, p: new Grow(Float32Array), n: new Grow(Float32Array), t: new Grow(Float32Array), c: new Grow(Float32Array), index: new Grow(Uint32Array), own: new Grow(Uint8Array), keys: new Grow(Int32Array), table: new Int32Array(1024).fill(-1) };
		groups.set(material, g);
		return g;
	};
	const spot = (g, a, b, c) => { let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791); h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d); return (h ^ h >>> 13) & g.table.length - 1; };
	/** The number of a corner in its group; the same corner is kept once. `n` below 0: no normal of its own, it gets the faces' one. */
	const corner = (g, p, t, n) => {
		let i = spot(g, p, t, n), K = g.keys.a;
		for (let e; (e = g.table[i]) >= 0; i = i + 1 & g.table.length - 1) if (K[e * 3] === p && K[e * 3 + 1] === t && K[e * 3 + 2] === n) return e;
		const e = g.keys.n / 3;
		if (++points > LIMITS.points) no(`This model has more than ${LIMITS.points / 1e6} million points, which is too many.`);
		g.table[i] = e; g.keys.push(p); g.keys.push(t); g.keys.push(n); g.own.push(n < 0 ? 1 : 0);
		for (let k = 0; k < 3; k++) { g.p.push(V.a[p * 3 + k]); g.n.push(n < 0 ? 0 : N.a[n * 3 + k]); }
		g.t.push(t < 0 ? 0 : T.a[t * 2]); g.t.push(t < 0 ? 0 : 1 - T.a[t * 2 + 1]);
		if (e * 2 > g.table.length) {
			g.table = new Int32Array(g.table.length * 4).fill(-1); K = g.keys.a;
			for (let x = 0; x <= e; x++) { let j = spot(g, K[x * 3], K[x * 3 + 1], K[x * 3 + 2]); while (g.table[j] >= 0) j = j + 1 & g.table.length - 1; g.table[j] = x; }
		}
		return e;
	};
	const face = (rest, nr) => {
		const w = rest.split(/\s+/), n = w.length, ps = [], ts = [], ns = [];
		if (n < 3) return; // a line or a dot: nothing to show
		const at = (x, list, size) => { const i = Number(x), all = list.n / size, k = i < 0 ? all + i : i - 1; if (!Number.isInteger(i) || i === 0 || k < 0 || k >= all) bad(nr, "points to something that is not there"); return k; };
		faces++;
		const own = soft ? -(2 * soft + 1) : -(2 * faces + 2);
		for (const c of w) { const [p, t, m] = c.split("/"); ps.push(at(p, V, 3)); ts.push(t ? at(t, T, 2) : -1); ns.push(m ? at(m, N, 3) : own); if (t) uvs = true; }
		triangles += n - 2;
		if (triangles > LIMITS.triangles) no(`This model has more than ${LIMITS.triangles / 1e6} million triangles, which is too many.`);
		const P = (k) => { const p = ps[k] * 3; return [V.a[p], V.a[p + 1], V.a[p + 2]]; }, normal = [0, 0, 0];
		for (let k = 0, j = n - 1; k < n; j = k++) { const a = P(j), b = P(k); normal[0] += (a[1] - b[1]) * (a[2] + b[2]); normal[1] += (a[2] - b[2]) * (a[0] + b[0]); normal[2] += (a[0] - b[0]) * (a[1] + b[1]); }
		const g = group ??= groupOf(), made = ps.map((p, k) => corner(g, p, ts[k], ns[k]));
		made.forEach((e, k) => { if (ns[k] < 0) for (let c = 0; c < 3; c++) g.n.a[e * 3 + c] += normal[c]; });
		triangulate(n, P, normal, (a, b, c) => { g.index.push(made[a]); g.index.push(made[b]); g.index.push(made[c]); });
	};
	eachLine(bytes, (word, rest, nr) => {
		switch (word) {
			case "v": { const w = put(V, rest, 3, 3, nr); if (w.length >= 6 && C.n === V.n - 3) for (let k = 3; k < 6; k++) { const x = Math.min(1, Math.max(0, Number(w[k]) || 0)); C.push(x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); } break; }
			case "vt": put(T, rest, 2, 1, nr); break;
			case "vn": put(N, rest, 3, 3, nr); break;
			case "f": face(rest, nr); break;
			case "s": { const k = rest === "off" || rest === "0" ? 0 : 1; if (k && !smooth.has(rest)) smooth.set(rest, smooth.size + 1); soft = k && smooth.get(rest); break; }
			case "usemtl": material = rest; group = null; break;
			case "mtllib": if (libs.length < LIBS) libs.push(rest); break;
		}
	});
	const used = [...groups.values()].filter((g) => g.index.n);
	if (!used.length) no("There is nothing to show in this model: it has no faces.");

	// colours and pictures, from the files beside it
	// what is looked for and read there has an end too: a made-up file could name thousands, or the same large one again and again
	const notes = [], materials = new Map(), lost = []; let reason = "", names = LIBS, toRead = LIMITS.file * 2;
	for (const l of new Set(libs)) {
		const whole = sideFile(l, readBeside, MTL);
		if (whole) { readMaterials(whole, materials); continue; }
		for (const one of l.split(/\s+/)) { if (names-- <= 0) break; const b = l === one ? null : sideFile(one, readBeside, MTL, (x) => { reason = x; }); if (b) readMaterials(b, materials); else lost.push(one); }
	}
	if (lost.length) notes.push(`its colours are missing, because ${lost.length === 1 ? `the file "${lost[0].slice(0, 80)}" is` : `${lost.length} files are`} ${reason ? `refused: ${reason.replace(/\.$/, "")}` : "not next to it"}`);
	if (budget.dents) notes.push("some faces with dents may be drawn wrong");
	let size = 0, room = LIMITS.file; const parts = [], json = { asset: { version: "2.0", generator: "Armature" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [] }], materials: [], accessors: [], bufferViews: [], images: [], textures: [], samplers: [{}] };
	const view = (b) => { json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: b.length }); parts.push({ bytes: b, at: size }); size += b.length + (4 - b.length % 4) % 4; return json.bufferViews.length - 1; };
	const list = (g, type, componentType, per) => { json.accessors.push({ bufferView: view(g.bytes()), componentType, count: g.n / per, type }); return json.accessors.length - 1; };
	const pictures = new Map(), left = []; let pixels = 0;
	const picture = (name) => {
		if (!name) return undefined;
		if (!pictures.has(name)) {
			const b = json.images.length + left.length < LIMITS.images && toRead > 0 ? sideFile(name, readBeside, room) : null, i = b && pictureInfo(b);
			const fits = i && i.w > 0 && i.h > 0 && i.w <= LIMITS.imageSide && i.h <= LIMITS.imageSide && pixels + i.w * i.h <= LIMITS.imagePixels;
			toRead -= b?.length ?? 0;
			if (fits) { pixels += i.w * i.h; room -= b.length; json.images.push({ name: name.split(/[\\/]/).pop().slice(0, LIMITS.name), mimeType: i.mime, bufferView: view(b) }); json.textures.push({ source: json.images.length - 1, sampler: 0 }); pictures.set(name, json.textures.length - 1); }
			else { left.push(name.split(/[\\/]/).pop().slice(0, 60)); pictures.set(name, null); }
		}
		const t = pictures.get(name);
		return t === null ? undefined : { index: t };
	};
	const coloured = C.n === V.n;
	for (const g of used) {
		for (let e = 0; e < g.own.n; e++) if (g.own.a[e]) { const i = e * 3, A = g.n.a, l = Math.hypot(A[i], A[i + 1], A[i + 2]); if (l > 0) { A[i] /= l; A[i + 1] /= l; A[i + 2] /= l; } else A[i + 1] = 1; }
		if (coloured) for (let e = 0; e < g.own.n; e++) for (let c = 0; c < 3; c++) g.c.push(C.a[g.keys.a[e * 3] * 3 + c]);
		const m = materials.get(g.name), map = uvs ? picture(m?.map) : undefined, glowMap = uvs ? picture(m?.glowMap) : undefined, base = map || coloured && !m ? [1, 1, 1] : m?.color ?? [.8, .8, .8];
		json.materials.push({
			name: g.name.slice(0, LIMITS.name) || undefined, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...base.map((x) => Math.min(1, x)), m?.alpha ?? 1], metallicFactor: m?.metal ?? 0, roughnessFactor: m?.rough ?? .8, baseColorTexture: map },
			emissiveFactor: m?.glow ?? (glowMap ? [1, 1, 1] : undefined), emissiveTexture: glowMap, normalTexture: uvs ? picture(m?.normalMap) : undefined,
			alphaMode: (m?.alpha ?? 1) < 1 ? "BLEND" : map && m.cut && m.cut === m.map ? "MASK" : undefined
		});
		json.meshes[0].primitives.push({ material: json.materials.length - 1, indices: list(g.index, "SCALAR", 5125, 1), attributes: { POSITION: list(g.p, "VEC3", 5126, 3), NORMAL: list(g.n, "VEC3", 5126, 3), ...uvs ? { TEXCOORD_0: list(g.t, "VEC2", 5126, 2) } : {}, ...coloured ? { COLOR_0: list(g.c, "VEC3", 5126, 3) } : {} } });
	}
	if (left.length) notes.push(`${left.length === 1 ? "the picture" : `${left.length} pictures`} ${left.slice(0, 3).join(", ")}${left.length > 3 ? " …" : ""} ${left.length === 1 ? "is" : "are"} not there or can't be read (PNG, JPEG and WebP can)`);
	json.buffers = [{ byteLength: size }];
	return { bytes: joinGlb(json, parts, size), notes };
}
