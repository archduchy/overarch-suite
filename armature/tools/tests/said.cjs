// What doesn't work is said, not passed over: a damaged list of open files, a folder that can't be read (saves, picture series), a model whose file is damaged, what a model
// needs and Armature leaves out, a limb that can't get to the pointer, a picture that would have to be slanted.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-pull.cjs")(h), M = require("./lib-models.cjs"), P = require("./lib-pixel.cjs")(h), { fs, path } = h, { attempt, file, bring, newScene, eye, select, autoKey, dot, drag, under, V } = L, dir = process.env.R6ANIM_DIR;
	const notice = () => h.notice().then((x) => x ?? ""), refused = (what) => Object.assign(new Error(`EPERM: operation not permitted, scandir '${what}'`), { code: "EPERM" });
	/** While `f` runs, reading the folder `at` fails as it does without the right to. */
	const shut = async (at, f) => {
		const same = (d) => path.resolve(String(d)) === path.resolve(at), was = [fs.promises.readdir, fs.readdirSync]; let hit = 0;
		fs.promises.readdir = async (d, ...o) => { if (same(d)) { hit++; throw refused(d); } return was[0].call(fs.promises, d, ...o); }; fs.readdirSync = (d, ...o) => { if (same(d)) { hit++; throw refused(d); } return was[1].call(fs, d, ...o); };
		try { await f(); } finally { [fs.promises.readdir, fs.readdirSync] = was; } h.check(`the closed folder ${path.basename(at)} was asked for`, hit > 0, hit);
	};

	await attempt("a damaged session.json", async () => {
		h.check("the start goes through", await h.until("__animator.studio.session.started()", 30000)); await h.nap(300);
		h.check("a notice says that the list of open files is damaged, and where the files are", /list of files that were open is damaged.*Open Recent/.test(await notice()), await notice());
	});
	await attempt("a save folder that can't be read", async () => {
		const at = path.join(dir, "Closed"); fs.mkdirSync(at, { recursive: true }); const hint = () => h.js(`document.querySelector('[data-dialog="saves"]')?.textContent??""`);
		const open = async () => { await h.key("Ctrl+Shift+O"); await h.until(`document.querySelectorAll(".save-row").length>0`, 8000); await h.nap(200); return hint(); }, away = async () => { await h.key("Escape"); await h.until(`!document.querySelector('[data-dialog="saves"]')`, 5000); };
		const well = await open(); await away(); h.check("nothing is said while all can be read", !/can't be read/.test(well), well.slice(-300));
		await shut(at, async () => { const t = await open(); await away(); h.check("one that can't is counted, and the others are listed", /One folder or file can't be read and is missing here/.test(t), t.slice(-300)); });
	});
	await attempt("a picture series in a folder that can't be listed", async () => {
		await P.pixels("Series", 16, 16); const at = path.join(dir, "..", "series-closed"); fs.mkdirSync(at, { recursive: true }); for (const n of [1, 2]) fs.writeFileSync(path.join(at, `walk_${n}.png`), M.png(8, 8, () => [255, 0, 0, 255]));
		await shut(at, async () => { h.queue.open.push([path.join(at, "walk_1.png")]); await h.press("[data-action=import-series]"); await h.until(`!!document.querySelector('[data-dialog="series"],[data-dialog="message"]')`, 20000); const m = (await h.modal()).join("\n"); h.check("the reason is said, instead of one picture as the series", /other pictures of this series can't be listed: EPERM/.test(m), m); await h.key("Escape"); await h.nap(200); });
	});
	await attempt("a picture that would have to be slanted", async () => {
		const pic = (id, name) => ({ id, kind: "drawing", name, parent: null, cels: [], visible: true, locked: false }), link = async (to) => { await h.js(`(()=>{const s=document.querySelector('[data-parent="kid"]'),o=[...s.options].find(o=>o.textContent===${J(to)});s.value=o.value;s.dispatchEvent(new Event("change",{bubbles:true}))})()`); await h.nap(150); };
		const scene = async (scale) => { await h.store(`s.apply(d=>({...d,layers:[${J(pic("kid", "Kid"))},${J(pic("dad", "Dad"))}],tracks:{},statics:{"kid.rotation":30,"dad.scale.x":${scale[0]},"dad.scale.y":${scale[1]}}}),"k")`); await h.nap(200); };
		await scene([200, 200]); const before = await notice(); await link("Dad"); h.check("under one that is larger all over nothing has to be said", (await h.doc()).layers[0].parent !== null && await notice() === before, await notice());
		await scene([200, 100]); await link("Dad"); h.check("under one that is only wider the picture's new shape is said", (await h.doc()).layers[0].parent !== null && /Kid changes its shape under this parent/.test(await notice()), [await notice(), (await h.doc()).layers[0].parent]);
	});
	const arm = (edit) => M.chain({ n: 3, len: 1.5, side: .2, edit: (j) => { j.nodes[1].translation = [0, 1.6, .25]; j.nodes[2].translation = [0, 1.5, -.25]; j.nodes[2].children = [4]; edit?.(j); return j; } });
	await attempt("what a model needs and Armature leaves out", async () => {
		await newScene("Glass"); await bring(file("glass.glb", arm((j) => { j.extensionsUsed = j.extensionsRequired = ["KHR_materials_clearcoat"]; }))); h.check("its surface effects are named in the notice", /some of its surface effects are not shown/.test(await notice()), await notice());
		await newScene("Plain"); await bring(file("plain.glb", arm((j) => { j.extensionsUsed = ["KHR_materials_clearcoat"]; }))); h.check("one that can do without them isn't", !/surface effects/.test(await notice()), await notice());
		await newScene("Colours"); await bring(file("cube.obj", "mtllib nowhere.mtl\no A\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl X\nf 1 2 3\n")); h.check("an .obj without its colours says which file is missing", /its colours are missing, because the file "nowhere\.mtl" is not next to it/.test(await notice()), await notice());
	});
	await attempt("a limb whose bones are scaled unevenly", async () => {
		await newScene("Uneven"); await bring(file("uneven.glb", arm((j) => { j.nodes[0].scale = [1.3, .8, 1]; }))); await eye([1, 3, -12], [0, 2, 0]); await autoKey(true); await select("m1_b1"); await h.nap(120);
		const go = async (px, o) => { const h0 = (await dot("end:m1_b1")).end, r = await drag("end:m1_b1", px, o), w = await under(...r.at, h0); return { miss: V.len(V.sub((await dot("end:m1_b1")).end, w)) }; }, look = () => h.js(`[...document.querySelectorAll("#pulls .dot")].map(m=>m.getAttribute("class")).join()`);
		const was = await notice(), near = await go([[50, 40]]); h.check("within its reach the end is at the pointer, and nothing is said", near.miss < .03 && await notice() === was, [near, await notice()]);
		let seen = ""; await drag("end:m1_b1", [[400, -300]], { each: async () => { seen = await look(); } }); h.check("beyond it the dot has another outline and a notice says why", /short/.test(seen) && /can't get all the way there/.test(await notice()), [seen, await notice()]); h.check("let go, the dot is as before", !/short/.test(await look()), await look());
	});
	await attempt("a model whose file is damaged", async () => {
		await newScene("Whole"); await bring(file("good.glb", arm())); const id = await h.js("__animator.store.doc.layers.find(l=>l.kind==='model').asset"), print = (b) => require("crypto").createHash("sha256").update(b).digest("hex"), words = Buffer.from("glTF but nothing more than these words"), whole = J(await h.doc());
		const put = async (name, as, bytes, says) => {
			const at = path.join(dir, name), scene = path.join(at, `${name}.r6scene`); fs.mkdirSync(path.join(at, "assets"), { recursive: true }); fs.writeFileSync(path.join(at, "assets", `${as}.glb`), bytes); fs.writeFileSync(scene, whole.replaceAll(id, as));
			h.queue.open.push(scene); await h.key("Ctrl+o"); for (let i = 0; i < 100 && (await h.st()).path !== scene; i++) await h.nap(100); for (let i = 0; i < 100 && !says.test(await notice()); i++) await h.nap(100); return [await notice(), await h.modal(), (await h.st()).path];
		};
		const odd = await put("Odd", print(words), words, /can't be shown: ./); h.check("a file that is no model: the scene opens, and a notice says why it isn't seen", odd[1].length === 0 && /Odd\.r6scene$/.test(odd[2]) && /A model can't be shown: ./.test(odd[0]), odd);
		const cut = arm(), hurt = Buffer.from(cut); hurt[hurt.length - 9] ^= 255; const bad = await put("Hurt", print(Buffer.concat([cut, words])), hurt, /is damaged/);
		h.check("a file that isn't what it was: the notice says that it is damaged", bad[1].length === 0 && /Hurt\.r6scene$/.test(bad[2]) && /A model can't be shown: Its file in the assets folder is damaged\./.test(bad[0]), bad);
	});
};
module.exports.before = ({ OUT, fs, path }) => fs.writeFileSync(path.join(OUT, "profile", "session.json"), '{"on":true,"files":[{"path":"C:\\\\cut');
