// Model files are untrusted: what is refused is refused with one sentence and nothing changed; and which ways of writing a model are read right.
const { messageOf, DAMAGED, NEWER } = require("./lib-message.cjs");
module.exports = async (h) => {
	const { attempt, menu } = require("./lib.cjs")(h); const M = require("./lib-models.cjs"); const { fs, path } = h, dir = process.env.R6ANIM_DIR, src = path.join(dir, "..", "models"); fs.mkdirSync(src, { recursive: true });
	const file = (name, bytes) => { const f = path.join(src, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); return f; };
	const state = () => h.js(`(()=>{const s=__animator.store;return JSON.stringify([s.doc,s.dirty,s.canUndo(),__animator.tabs.list().length,__animator.sceneObjects()])})()`);
	let n = 0;
	const offer = async (f) => { h.queue.open.push(f); const c = await h.js("__animator.store.doc.layers.length"); await menu("/Import 3D Model/"); await h.until(`__animator.store.doc.layers.length>${c}||!!document.querySelector(".modal")`, 20000); await h.nap(60); };
	const M1 = messageOf(h);
	const refuse = async (name, bytes, want, beside) => {
		const f = beside ?? file(`bad${n++}.${bytes[0] === 123 ? "gltf" : "glb"}`, bytes), was = await state(); await offer(f); const seen = await M1.look(), gone = seen && await M1.close();
		// a damaged model: the plain sentence, and the fault in the tooltip; anything else stands in the message itself
		const said = seen && (seen.fault ? /This model file is damaged\. Export it again/.test(seen.text) && want.test(`${seen.text} ${seen.fault}`) : want.test(seen.text)); h.check(`refused: ${name}`, said && gone && await state() === was, seen ? `${seen.text} | ${seen.fault}`.slice(0, 400) : "nothing was said");
	};
	const take = async (name, bytes, ok = async () => true) => { const f = typeof bytes === "string" ? bytes : file(`good${n++}.${bytes[0] === 123 ? "gltf" : "glb"}`, bytes); await offer(f); const m = await h.modal(); if (m.length) { h.check(`read: ${name}`, false, m.join(" ").slice(0, 260)); await h.key("Enter"); await h.nap(60); return; } h.check(`read: ${name}`, await ok(), await h.notice()); await h.key("Ctrl+z"); await h.nap(60); };
	const edit = (fn, o = {}) => M.chain({ ...o, edit: (j, b) => { fn(j, b); return j; } });
	const text = (j) => Buffer.from(JSON.stringify(j));
	const asGltf = (fn, o = {}) => { const { json, bin } = M.chain({ ...o, form: "parts" }); json.buffers[0].uri = "data:application/octet-stream;base64," + bin.toString("base64"); fn?.(json, bin); return text(json); };
	const part = (fn) => h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js");const o=[];const root={add(g){g.updateMatrixWorld(true);g.traverse(x=>{if(x.isMesh)o.push(x)})},remove(){}};const doc=b.store.doc,l=doc.layers[0],k=b.layerKinds.get("model");k.draw(root,doc,{t:0,nulls:{[l.id]:b.nullLocal(doc,l.id,0)}});const r=(${fn})(o,b);k.clear(root);return r})()`);
	await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type("Refuse"); await h.key("Enter"); await h.until(`__animator.store.doc.layers&&__animator.store.doc.meta.name==="Refuse"`, 5000); await h.nap(200);

	await attempt("not supported", async () => {
		await refuse("Draco", edit((j) => { j.extensionsUsed = j.extensionsRequired = ["KHR_draco_mesh_compression"]; }), /compressed with Draco/);
		await refuse("Draco on one mesh only", edit((j) => { j.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: {} } }; }), /compressed with Draco/);
		await refuse("Meshopt", edit((j) => { j.extensionsUsed = j.extensionsRequired = ["EXT_meshopt_compression"]; }), /compressed with Meshopt/);
		await refuse("face shapes", edit((j) => { j.meshes[0].primitives[0].targets = [{ POSITION: 0 }]; }), /face shapes/);
		await refuse("an unknown needed extension", edit((j) => { j.extensionsRequired = ["ACME_magic"]; }), /ACME_magic/);
		await refuse("KTX2 pictures", edit((j) => { j.extensionsRequired = ["KHR_texture_basisu"]; }), /KTX2/);
		await refuse("sparse data", edit((j) => { j.accessors[0].sparse = { count: 1 }; }), /sparse/);
		await refuse("glTF 1.0", edit((j) => { j.asset.version = "1.0"; }), /another version/);
		await refuse("a model with nothing to show", edit((j) => { delete j.nodes[2].mesh; delete j.nodes[2].skin; delete j.nodes[3].mesh; }), /nothing to show/);
	});
	await attempt("broken", async () => {
		const good = M.chain();
		await refuse("an empty file", Buffer.alloc(0), /damaged/); await refuse("text that is no model", Buffer.from("hello there"), /damaged/); await refuse("half a file", good.subarray(0, good.length >> 1), /cut off/);
		const a = Buffer.from(good); a.writeUInt32LE(0xfffffff0, 12); await refuse("a part longer than the file", a, /longer than the file/);
		await refuse("a description that is not JSON", (() => { const b = Buffer.from(good); b[20] = 88; return b; })(), /description can't be read/);
		await refuse("a view past the end", edit((j) => { j.bufferViews[1].byteLength = 1e9; }), /outside its data/); await refuse("a negative offset", edit((j) => { j.bufferViews[1].byteOffset = -4; }), /outside its data/);
		await refuse("an offset that is not whole", edit((j) => { j.accessors[0].byteOffset = 1.5; }), /length of its points is wrong/); await refuse("more points than there is data", edit((j) => { j.accessors[0].count = 100000; }), /outside its data/);
		await refuse("a billion points", edit((j) => { j.accessors[0].count = 1e9; }), /million points|outside/); await refuse("a stride of 0", edit((j) => { j.bufferViews[1].byteStride = 0; }), /laid out wrongly/);
		await refuse("a triangle with a point that is not there", edit((j, b) => { j.meshes[0].primitives[0].indices = b.u16([0, 1, 9999], "SCALAR"); j.buffers = b.json({}).buffers; }), /triangle points to a point/);
		await refuse("a point on a bone that is not there", edit((j, b) => { j.meshes[0].primitives[0].attributes.JOINTS_0 = b.u8(Array(48).fill([7, 0, 0, 0]).flat(), "VEC4"); j.buffers = b.json({}).buffers; }), /bone that is not there/);
		await refuse("not a number in its points", edit((j, b) => { j.meshes[0].primitives[0].attributes.POSITION = b.f32(Array(144).fill(NaN), "VEC3"); j.buffers = b.json({}).buffers; }), /not a number/);
		await refuse("objects that go round in a circle", edit((j) => { j.nodes[3].children = [0]; j.scenes[0].nodes = [2]; }), /circle/); await refuse("an object under two others", edit((j) => { j.nodes[2].children = [1]; }), /two others/);
		await refuse("an object that is not there", edit((j) => { j.nodes[1].children = [77]; }), /not there/); await refuse("a skeleton that is too short", edit((j, b) => { j.skins[0].inverseBindMatrices = b.f32(M.T(0, 0, 0), "MAT4"); j.buffers = b.json({}).buffers; }), /not complete/);
		await refuse("a mesh list that is no list", edit((j) => { j.meshes = { length: 3 }; }), /not a list/); await refuse("a skeleton with no bones", edit((j) => { j.skins[0].joints = []; }), /no bones/);
	});
	await attempt("too much", async () => {
		await refuse("600 bones", M.chain({ n: 600, len: .1, side: .02 }), /600 bones; the most .* 512/); await refuse("30,000 objects", edit((j) => { for (let i = 0; i < 30000; i++) j.nodes.push({}); }), /objects; the most/);
		await refuse("a picture that says it is 60000 wide", M.chain({ picture: M.png(4, 4, () => [1, 2, 3, 255], [60000, 60000]) }), /60000 × 60000; the most/); await refuse("a picture that is not one", M.chain({ picture: Buffer.alloc(100, 65) }), /not a PNG, JPEG or WebP/);
		await refuse("a damaged picture", M.chain({ picture: Buffer.concat([M.png(4, 4, () => [1, 2, 3, 255]).subarray(0, 40), Buffer.alloc(60)]) }), /picture in this model is damaged/);
		await refuse("one small mesh shown 6,000 times", edit((j) => { for (let i = 0; i < 6000; i++) { j.nodes.push({ mesh: 1 }); j.scenes[0].nodes.push(j.nodes.length - 1); } }), /pieces/);
		const big = path.join(src, "big.glb"); fs.writeFileSync(big, ""); fs.truncateSync(big, 300 * 1048576); await refuse("a file of 300 MB", null, /300 MB; the most .* 256 MB/, big); fs.rmSync(big);
	});
	await attempt("other files", async () => {
		const secret = file("secret.bin", Buffer.alloc(100000, 7)), inside = "model"; void secret;
		const with_ = (uri, name) => { const p = M.chain({ form: "parts" }); p.json.buffers[0].uri = uri; return [file(path.join(inside, name), text(p.json)), p]; };
		for (const [name, uri, want] of [["up and out", "../secret.bin", /not inside the model's own folder/], ["up and out, written in code", "%2e%2e/secret.bin", /not inside/], ["up in the middle", "a/../../secret.bin", /not inside/], ["backslashes", "..\\secret.bin", /not inside/], ["a drive", "C:/Windows/win.ini", /not inside/], ["from the top", "/Windows/win.ini", /not inside/], ["another computer", "//server/share/x.bin", /somewhere else/], ["a web address", "https://example.com/x.bin", /somewhere else/], ["a file: address", "file:///C:/Windows/win.ini", /somewhere else/], ["a hidden stream", "x.bin:zone", /not inside|somewhere else/], ["a device", "CON", /not inside|not there|not a file/], ["a file that is not there", "none.bin", /not there/], ["a folder", ".", /not inside/]]) await refuse(`a file that is ${name}`, null, want, with_(uri, `out${n++}.gltf`)[0]);
		const j = path.join(src, "elsewhere"); fs.mkdirSync(j, { recursive: true }); fs.copyFileSync(path.join(src, "secret.bin"), path.join(j, "s.bin")); fs.symlinkSync(j, path.join(src, inside, "link"), "junction"); await refuse("a link that leads out of the folder", null, /not inside/, with_("link/s.bin", "link.gltf")[0]);
		{ const p = M.chain({ form: "parts" }); p.json.buffers[0].uri = "parts/my data.bin".replace(" ", "%20"); fs.mkdirSync(path.join(src, inside, "parts"), { recursive: true }); fs.writeFileSync(path.join(src, inside, "parts", "my data.bin"), p.bin); fs.writeFileSync(path.join(src, inside, "skin.png"), M.png(8, 8, () => [0, 200, 0, 255])); p.json.images = [{ uri: "skin.png" }]; await take("a .gltf with a data file and a picture beside it", file(path.join(inside, "good.gltf"), text(p.json)), () => part("o=>o.some(m=>m.material.map?.image?.width===8)")); fs.writeFileSync(path.join(src, inside, "parts", "my data.bin"), p.bin.subarray(0, 100)); await refuse("a data file that is too short", null, /shorter than it says/, path.join(src, inside, "good.gltf")); }
		await take("a .gltf with everything inside it", asGltf()); await refuse("a .glb that wants a web picture", edit((x) => { x.images = [{ uri: "http://127.0.0.1:9/x.png" }]; }), /somewhere else/);
	});
	await attempt("ways to write it", async () => {
		const first = (x) => part(`o=>{const g=o.find(m=>${x}).geometry;return {n:g.index?g.index.count:g.attributes.position.count,p:[...g.attributes.position.array.slice(0,9)],w:g.attributes.skinWeight?[...g.attributes.skinWeight.array.slice(0,4)]:null,c:g.attributes.color?[...g.attributes.color.array.slice(0,4)]:null}}`);
		const redo = (fn) => edit((j, b) => { fn(j, b, j.meshes[0].primitives[0]); j.buffers = b.json({}).buffers; });
		await take("points without a list of triangles", redo((j, b, p) => { p.attributes = { POSITION: b.f32([0, 0, 0, 1, 0, 0, 0, 1, 0], "VEC3") }; delete p.indices; delete j.nodes[2].skin; }), async () => (await first("!m.isSkinnedMesh&&m.geometry.attributes.position.count===3")).n === 3);
		await take("a strip of triangles", redo((j, b, p) => { p.attributes = { POSITION: b.f32([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], "VEC3") }; delete p.indices; p.mode = 5; delete j.nodes[2].skin; }), async () => (await first("m.geometry.attributes.position.count===4")).n === 6);
		await take("a fan of triangles", redo((j, b, p) => { p.attributes = { POSITION: b.f32([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], "VEC3") }; delete p.indices; p.mode = 6; delete j.nodes[2].skin; }), async () => (await first("m.geometry.attributes.position.count===4")).n === 6);
		await take("points and strengths as small whole numbers", redo((j, b, p) => { j.extensionsUsed = j.extensionsRequired = ["KHR_mesh_quantization"]; p.attributes.WEIGHTS_0 = b.u8(Array(48).fill([255, 0, 0, 0]).flat(), "VEC4", { normalized: true }); p.attributes.COLOR_0 = b.u8(Array(48).fill([255, 0, 51, 255]).flat(), "VEC4", { normalized: true }); }), async () => { const r = await first("m.isSkinnedMesh"); return r.w[0] === 1 && Math.abs(r.c[2] - .2) < 1e-6; });
		await take("points laid out with gaps", redo((j, b, p) => { const a = new Float32Array(9 * 2); [[0, 0, 0], [2, 0, 0], [0, 2, 0]].forEach((v, i) => { a.set(v, i * 6); a.set([9, 9, 9], i * 6 + 3); }); const v = b.raw(Buffer.from(a.buffer), { byteStride: 24 }); b.accessors.push({ bufferView: v, componentType: 5126, count: 3, type: "VEC3" }); p.attributes = { POSITION: b.accessors.length - 1 }; delete p.indices; delete j.nodes[2].skin; }), async () => (await first("m.geometry.attributes.position.count===3")).p.join() === "0,0,0,2,0,0,0,2,0");
		await take("two sets of bones on a point keep the strongest four", redo((j, b, p) => { p.attributes.WEIGHTS_0 = b.f32(Array(48).fill([.1, .1, .1, .1]).flat(), "VEC4"); p.attributes.JOINTS_1 = b.u8(Array(48).fill([1, 1, 0, 0]).flat(), "VEC4"); p.attributes.WEIGHTS_1 = b.f32(Array(48).fill([.6, 0, 0, 0]).flat(), "VEC4"); }), async () => { const r = await first("m.isSkinnedMesh"); return Math.abs(r.w.reduce((a, x) => a + x) - 1) < 1e-6 && Math.abs(r.w[0] - .6 / .9) < 1e-6; });
		await take("see-through, cut-out, two-sided and unlit materials", edit((j) => { j.materials[0] = { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, .4] }, doubleSided: true }; j.materials[1] = { alphaMode: "MASK", alphaCutoff: .3, extensions: { KHR_materials_unlit: {} } }; }), () => part("o=>{const a=o.find(m=>m.isSkinnedMesh).material,b=o.find(m=>!m.isSkinnedMesh).material;return a.transparent&&a.opacity===.4&&a.side===2&&b.isMeshBasicMaterial&&b.alphaTest===.3}"));
		await take("odd names", edit((j) => { j.nodes[0].name = "x\u0000<img src=x onerror=alert(1)>".padEnd(5000, "y"); j.nodes[1].name = 7; }), () => h.js(`__animator.store.doc.layers[0].bones[0].name.length===200&&__animator.store.doc.layers[0].bones[1].name==="Bone 2"&&!document.querySelector("img[src=x]")`));
	});
	await attempt("scene files", async () => {
		const f = path.join(dir, "Forged", "Forged.r6scene"); fs.mkdirSync(path.dirname(f), { recursive: true }); const d = await h.doc(), id = "a".repeat(64), model = { id: "m1", kind: "model", name: "M", parent: null, asset: id, bones: [{ name: "b", node: 0, parent: null }] };
		const open = async (name, l, want, more = {}, says = DAMAGED) => { fs.writeFileSync(f, JSON.stringify({ ...d, schema: 2, layers: l, ...more })); h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`!!document.querySelector(".modal")`, 4000); const seen = await M1.look(); h.check(`a scene file with ${name} does not open`, seen && says.test(seen.text) && want.test(seen.fault), seen); if (seen) h.check(`${name}: Close closes the message`, await M1.close()); };
		await open("a path as its model", [{ ...model, asset: "../../secret" }], /fingerprint/); await open("a bone under a later one", [{ ...model, bones: [{ name: "b", node: 0, parent: 1 }, { name: "c", node: 1, parent: null }] }], /bone before it/); await open("a field nobody knows", [{ ...model, run: 1 }], /run/); await open("two rows of one name", [model, { id: "m1_b0", kind: "null", name: "N", parent: null }], /duplicate layer id/); await open("a key on a bone that is not there", [model], /unknown track property/, { tracks: { "m1_b5.rotation.x": [] } }); await open("a kind nobody knows", [{ ...model, kind: "ghost" }], /precomp, null or camera/); await open("a schema nobody knows", [model], /unsupported schema 7/, { schema: 7 }, NEWER); await open("schema 3, the one with shakes, but no shakes", [model], /shakes is missing/, { schema: 3 });
		const r = await h.js(`Promise.all([["..\\\\..\\\\x"],["${id}"],[7]].map(([i])=>window.assets.read(null,i).then(x=>x===null?"nothing":"bytes",e=>"refused")))`); h.check("the page can only ask for models by fingerprint", r.join() === "refused,nothing,refused", r); const k = await h.js(`window.assets.keep(${JSON.stringify(path.join(src, "x.r6scene"))},["${id}"]).then(()=>"kept",()=>"refused")`); h.check("and only beside a scene it opened or saved", k === "refused", k);
	});
	await attempt("random damage", async () => {
		const { readModel, Refused } = await import(require("url").pathToFileURL(path.join(__dirname, "../../app/out/shared/glb.mjs")).href); const good = M.chain({ n: 3 }), odd = []; let s = 1, no = 0, slow = 0; const rnd = () => (s = s * 48271 % 2147483647) / 2147483647;
		for (let i = 0; i < 5000; i++) { const b = Buffer.from(good), json = b.readUInt32LE(12); for (let k = 1 + Math.floor(rnd() * 4); k > 0; k--) b[Math.floor(rnd() < .7 ? 20 + rnd() * json : rnd() * b.length)] = rnd() < .5 ? 48 + Math.floor(rnd() * 10) : Math.floor(rnd() * 256); const t = Date.now(); try { readModel(b); } catch (e) { if (e instanceof Refused) no++; else odd.push(e.message); } slow = Math.max(slow, Date.now() - t); }
		h.check("5,000 randomly damaged models are read or refused, never anything else", odd.length === 0 && no > 1000 && slow < 1000, { refused: no, odd: odd.slice(0, 3), slowest: slow });
	});
	h.check("no errors in the window", !h.results.console.some((x) => /error/i.test(x.slice(0, 8))), h.results.console.slice(0, 5));
};
