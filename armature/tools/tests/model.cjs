// An own 3D model in a scene: import, bones as rows, rings, keys, undo, save, open, Auto Key, assets, missing files.
module.exports = async (h) => {
	const { attempt, menu, track, select } = require("./lib.cjs")(h); const M = require("./lib-models.cjs"); const { fs, path } = h, dir = process.env.R6ANIM_DIR, src = path.join(dir, "..", "models"); fs.mkdirSync(src, { recursive: true });
	const near = (a, b, e = 1e-3) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < e), at = (r) => h.js(`(__animator.partCF(${JSON.stringify(r)})??{}).p`);
	const file = (name, bytes) => { const f = path.join(src, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); return f; };
	const bring = async (f) => { h.queue.open.push(f); const n = await h.js("__animator.store.doc.layers?.length??0"); await menu("/Import 3D Model/"); await h.until(`__animator.store.doc.layers?.length>${n}||!!document.querySelector(".modal")`, 15000); await h.nap(150); const m = await h.modal(); if (m.length) throw new Error("refused: " + m); };
	const newScene = async (name) => { await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type(name); await h.key("Enter"); await h.until(`__animator.store.doc.layers&&__animator.store.doc.meta.name===${JSON.stringify(name)}`, 5000); await h.nap(150); };
	const rows = () => h.js(`[...document.querySelectorAll("[data-name]")].map(e=>e.textContent)`);
	const scenePath = (n) => path.join(dir, n, n + ".r6scene");
	let saved = null;
	const diff = (a, b, p = "") => { if (JSON.stringify(a) === JSON.stringify(b)) return []; if (typeof a !== "object" || typeof b !== "object" || !a || !b) return [[p, a, b]]; const ks = [...new Set([...Object.keys(a), ...Object.keys(b)])], out = ks.flatMap((k) => diff(a[k], b[k], p + "/" + k)); return out.length ? out : [[p + " order", Object.keys(a), Object.keys(b)]]; };
	await attempt("import", async () => {
		await newScene("Arm"); await bring(file("Robot Arm.glb", M.chain()));
		const d = await h.doc(), l = d.layers[0]; h.check("a .glb from File > Import 3D Model… becomes a layer with its bones", l.kind === "model" && l.name === "Robot Arm" && l.bones.map((b) => b.name).join() === "Bone 1,Bone 2" && l.bones[1].parent === 0, l);
		h.check("the open dialog offered .glb and .gltf", JSON.stringify(h.seen.open.at(-1).filters).includes('"glb","gltf"'));
		h.check("it is drawn", await h.js("__animator.sceneObjects()") === 1); h.check("its bones are rows under it", (await rows()).join() === "Robot Arm,Bone 1,Bone 2", await rows());
		h.check("the model is selected and says what came in", (await h.st()).sel.layer === l.id && /2 bones/.test(await h.notice()), await h.notice()); h.check("bone 2 stands 2 above bone 1", near(await at(`${l.id}_b1`), [0, 2, 0]), await at(`${l.id}_b1`));
		await h.key("Ctrl+z"); h.check("undo takes the import back in one step", (await h.doc()).layers.length === 0 && await h.js("__animator.sceneObjects()") === 0); await h.key("Ctrl+Shift+z"); await h.nap(200); h.check("redo brings it back", (await h.doc()).layers.length === 1 && await h.js("__animator.sceneObjects()") === 1);
	});
	await attempt("bend", async () => {
		await h.store(`s.apply(d=>({...d,statics:{...d.statics,"m1_b1.rotation.z":90}}),"k")`); await h.nap(100);
		// the model faces the other way (180 about Y), so bone 2 turned 90 about Z leans to +x and its tip lies 2 along it
		h.check("bone 2 keeps its place when it turns", near(await at("m1_b1"), [0, 2, 0]), await at("m1_b1"));
		const p = await h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js");const k=b.layerKinds.get("model");const seen=[];const root={add(g){seen.push(g)},remove(){}};const doc=b.store.doc;const l=doc.layers[0];const f={t:b.store.time,nulls:{[l.id]:b.nullLocal(doc,l.id,b.store.time)}};k.draw(root,doc,f);const g=seen[0];g.updateMatrixWorld(true);const out={};g.traverse(o=>{if(o.isSkinnedMesh){o.skeleton.update();const v=new b.Vector3();const P=o.geometry.attributes.position;let best=null;for(let i=0;i<P.count;i++){if(P.getX(i)===.5&&P.getY(i)===4&&P.getZ(i)===.5){o.getVertexPosition(i,v);v.applyMatrix4(o.matrixWorld);best=[v.x,v.y,v.z];break}}out.skin=best}else if(o.isMesh){const v=new b.Vector3(0,0,0).applyMatrix4(o.matrixWorld);out.tip=[v.x,v.y,v.z]}});k.clear(root);return out})()`);
		h.check("a corner of the bent skin is where it should be", near(p.skin, [2, 2.5, -.5]), p); h.check("a part hung on the bone goes along", near(p.tip, [2, 2, 0]), p.tip);
		await h.key("Ctrl+z");
	});
	await attempt("rings and keys", async () => {
		await h.press('[data-name="m1_b1"]'); h.check("a click on a bone's row selects the bone", (await h.st()).sel.layer === "m1_b1");
		h.check("the Layer panel shows the bone's own values and no Parent", await h.js(`(()=>{const p=document.querySelector("[data-layer-body]");return p.textContent.includes("Bone 2")&&p.textContent.includes("Rotation")&&!p.textContent.includes("Parent")})()`));
		await h.store(`s.setSelection({keys:[],layer:"m1_b1",props:["m1_b1.rotation"]});s.apply(d=>({...d,tracks:{...d.tracks,...Object.fromEntries(["x","y","z"].map(c=>["m1_b1.rotation."+c,[{t:0,v:0,inInterp:"linear",outInterp:"linear",inEase:{speed:0,influence:33.33},outEase:{speed:0,influence:33.33},continuous:true}]]))}}),"k");s.setTime(1)`); await h.nap(150);
		const g = await h.js(`__animator.gizmoHandle("Z")`); if (!g) throw new Error("no ring"); await h.drag([g.x, g.y], [g.x + g.dx * 90, g.y + g.dy * 90], { steps: 10 }); const k = await track("m1_b1.rotation.z");
		h.check("a ring turned at 1 s makes a key there", k.length === 2 && k[1].t === 1 && Math.abs(k[1].v) > 20, k.map((x) => [x.t, x.v])); await h.key("Ctrl+z"); h.check("one undo takes the whole drag back", (await track("m1_b1.rotation.z")).length === 1); await h.key("Ctrl+Shift+z");
		await h.store(`s.setSelection({keys:[{id:"m1_b1.rotation.z",t:1}],layer:"m1_b1",props:[]})`); await h.key("F9"); h.check("Easy Ease works on a bone's key", (await track("m1_b1.rotation.z"))[1].inInterp === "bezier");
		for (const [row, name] of [["m1_b1", "bone"], ["m1", "model"]]) {
			await h.press(`[data-name="${row}"]`); await h.press('[data-handles="move"]'); await h.nap(120); const a = await h.js(`__animator.gizmoHandle("Y")`), was = await at(row), mode = (await h.js("__animator.gizmo()"))?.mode; if (!a) throw new Error("no arrow on the " + name); await h.drag([a.x, a.y], [a.x + a.dx * 40, a.y + a.dy * 40], { steps: 8 }); const now = await at(row);
			h.check(`dragging an arrow moves the ${name} that way and no other`, mode === "translate" && now[1] - was[1] > .05 && Math.abs(now[0] - was[0]) < 1e-3 && Math.abs(now[2] - was[2]) < 1e-3, [was, now]); await h.key("Ctrl+z"); h.check(`one undo puts the ${name} back`, near(await at(row), was)); await h.press('[data-handles="rotate"]');
		}
		await h.press('[data-twirl="m1"]'); h.check("the bones fold away", !(await rows()).includes("Bone 1"), await rows()); await select("m1"); await h.key("u"); await h.nap(100); h.check("U on the model shows the bones that have keys", (await rows()).includes("Bone 2") && !(await rows()).includes("Bone 1"), await rows());
	});
	await attempt("auto key", async () => {
		await h.store("s.setTime(0.5)"); const on = await h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js");const a=document.querySelector('[data-keying="auto"]');return a.classList.contains("rec")||a.getAttribute("aria-checked")==="true"})()`); if (!on) await h.press('[data-keying="auto"]');
		await h.js(`__animator.applyGizmo("m1_b0",[Math.cos(.2),0,0,Math.sin(.2)])`); const k = await track("m1_b0.rotation.z"); h.check("Auto Key records a bone", k.length > 0 && k.some((x) => x.t === .5), k); await h.js(`__animator.applyGizmoMove("m1",[1,0,0])`); h.check("and leaves the model's own place alone", (await track("m1.position.x")).length === 0 && (await h.doc()).statics["m1.position.x"] === 1);
		await h.key("Ctrl+z"); await h.key("Ctrl+z"); if (!on) await h.press('[data-keying="auto"]');
	});
	await attempt("copy, delete, rename", async () => {
		await h.store(`s.setTime(1.5);s.setSelection({keys:[{id:"m1_b1.rotation.z",t:1}],layer:"m1_b1",props:[]})`); await h.key("Ctrl+c"); await h.key("Ctrl+v"); h.check("a bone's key can be copied and pasted at another time", (await track("m1_b1.rotation.z")).map((k) => k.t).join() === "0,1,1.5", (await track("m1_b1.rotation.z")).map((k) => k.t)); await h.key("Ctrl+z");
		await h.press('[data-name="m1_b1"]'); await h.key("Delete"); await h.nap(80); h.check("Delete on a bone's row deletes nothing", (await h.doc()).layers[0].bones.length === 2 && (await track("m1_b1.rotation.z")).length === 2); const was = JSON.stringify(await h.doc()); await h.key("Enter"); await h.type("Zzz"); await h.key("Enter"); await h.nap(80); h.check("a bone keeps its name from the file", JSON.stringify(await h.doc()) === was && (await rows()).includes("Bone 2"), await rows());
		await h.press('[data-name="m1"]'); await h.key("Shift+F3"); await h.nap(100); await h.store(`s.setSelection({keys:[],layer:"m1_b1",props:["m1_b1.rotation.z"]})`); await h.nap(100); h.check("the graph shows a bone's curve", Array.isArray(await h.js(`__animator.graph.keyXY("m1_b1.rotation.z",1)`)), await h.js(`__animator.graph.keyXY("m1_b1.rotation.z",1)`)); await h.key("Shift+F3");
	});
	await attempt("save and open", async () => {
		await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(200); const f = scenePath("Arm"), a = path.join(dir, "Arm", "assets"), was = await h.doc(); saved = f;
		const txt = fs.readFileSync(f, "utf8"); // F9 above made an ease of one side only (1.2.0), which is schema 4; without it a scene with a model is schema 2 (old-models)
		h.check("the scene is saved as schema 4 for its one-sided ease, with the model's fingerprint only", JSON.parse(txt).schema === 4 && /"across":/.test(txt) && txt.length < 20000, [JSON.parse(txt).schema, txt.length]);
		h.check("the model is copied beside it", fs.readdirSync(a).join() === was.layers[0].asset + ".glb" && fs.readFileSync(path.join(a, fs.readdirSync(a)[0])).equals(M.chain()), fs.readdirSync(a)); fs.rmSync(path.join(src, "Robot Arm.glb"));
		await h.key("Ctrl+w"); await h.nap(300); h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f)}&&__animator.sceneObjects()===1`, 8000); const now = await h.doc();
		h.check("closed and opened again it is the same, down to every key", JSON.stringify(now) === JSON.stringify(was), diff(was, now)); h.check("and it is drawn again", await h.js("__animator.sceneObjects()") === 1); h.check("and has nothing to save", !(await h.st()).dirty);
		await h.store(`s.setTime(1)`); const p = await at("m1_b1"); h.check("with its bones where they were", near(p, [0, 2, 0]), p);
		await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"x"}}),"k")`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.store("s.undo()"); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000);
		const back = JSON.parse(fs.readFileSync(f, "utf8")), old = JSON.parse(txt); delete back.meta.modified; delete old.meta.modified; delete back.meta.ownerEdited; delete old.meta.ownerEdited; h.check("saved again it is the same file", JSON.stringify(back) === JSON.stringify(old));
	});
	await attempt("two and parenting", async () => {
		await bring(file("Hat.glb", M.chain({ n: 1, len: 1 }))); const d = await h.doc(); h.check("a second model gets its own number", d.layers.map((l) => l.id).join() === "m2,m1", d.layers.map((l) => l.id));
		await h.store(`s.apply(d=>({...d,statics:{...d.statics,"m1.position.x":3,"m1.scale.x":2,"m1.scale.y":2,"m1.scale.z":2}}),"k")`); await h.nap(100); h.check("Scale makes a model and its bones larger", near(await at("m1_b1"), [3, 4, 0]), await at("m1_b1"));
		const s = await h.js(`(()=>{const e=document.querySelector("[data-scene=parent]");const o=[...e.options].find(x=>/Robot Arm/.test(x.textContent));if(!o)return null;e.value=o.value;e.dispatchEvent(new Event("change",{bubbles:true}));return o.textContent})()`); await h.nap(100); const e = await h.doc();
		h.check("a model can hang from another and stays where it is", s && e.layers[0].parent?.layer === "m1" && near(await at("m2"), [0, 0, 0]), [s, await at("m2")]);
		await h.key("Ctrl+Alt+Shift+y"); await h.nap(80); h.check("a null beside it still works", (await h.doc()).layers[0].kind === "null");
		await h.press('[data-name="m1"]'); await h.key("Delete"); await h.nap(100); const g = await h.doc(); h.check("deleting a model takes its bones' keys along", !g.layers.some((l) => l.id === "m1") && !Object.keys({ ...g.tracks, ...g.statics }).some((k) => /^m1[._]/.test(k)), Object.keys(g.tracks)); h.check("and what hung from it stays", g.layers.some((l) => l.id === "m2" && l.parent === null));
		await h.key("Ctrl+z"); await h.nap(100); h.check("undo brings all of it back", (await h.doc()).tracks["m1_b1.rotation.z"]?.length === 2);
	});
	await attempt("save as", async () => {
		const to = path.join(dir, "Arm", "Arm take 2.r6scene"), other = path.join(dir, "Elsewhere", "Elsewhere.r6scene"); fs.mkdirSync(path.dirname(other), { recursive: true }); h.queue.save.push(other); await h.key("Ctrl+Shift+s"); await h.until(`__animator.file.path()===${JSON.stringify(other)}`, 5000); await h.nap(300); void to;
		h.check("Save As into another folder brings both models along", fs.readdirSync(path.join(dir, "Elsewhere", "assets")).length === 2 && !fs.readdirSync(path.join(dir, "Elsewhere", "assets")).some((x) => x.endsWith(".tmp")), fs.readdirSync(path.join(dir, "Elsewhere", "assets")));
	});
	await attempt("no room for the model", async () => {
		await newScene("Blocked"); const a = path.join(dir, "Blocked", "assets"); fs.writeFileSync(a, "in the way"); await bring(file("Blocked.glb", M.chain({ n: 3 }))); await h.key("Ctrl+s"); await h.until("!!document.querySelector('.modal')", 5000); const m = (await h.modal()).join(" "); h.check("when the model can't be stored the app says so and the scene stays unsaved", /not its model/.test(m) && await h.js("__animator.store.dirty"), m.slice(0, 200));
		await h.key("Enter"); fs.rmSync(a); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); h.check("and the next save stores it", !(await h.st()).dirty && fs.readdirSync(a).length === 1); await h.key("Ctrl+w"); await h.nap(200);
	});
	await attempt("from an animation", async () => {
		await h.key("Ctrl+w"); await h.nap(200); const n = (await h.st()).tabs.length; const kind = await h.js("__animator.tabs.list().find(t=>t.kind==='animation')?.id"); if (kind) await h.js(`__animator.tabs.switchTo(${kind})`); else { h.queue.open.push(fs.readdirSync(dir).map((x) => path.join(dir, x, x + ".r6anim")).find((x) => fs.existsSync(x))); await h.key("Ctrl+o"); await h.nap(600); }
		const before = await h.doc(); await bring(file("Prop.glb", M.chain({ edit: (j) => { delete j.skins; delete j.nodes[2].skin; delete j.meshes[0].primitives[0].attributes.JOINTS_0; delete j.meshes[0].primitives[0].attributes.WEIGHTS_0; return j; } }))); const d = await h.doc();
		h.check("importing while an animation is shown makes a new scene and leaves the animation alone", d.kind === "scene" && d.meta.name === "Prop Scene" && !before.layers, d.meta.name); h.check("a model without a skeleton comes in as one row", d.layers[0].bones.length === 0); void n;
		await h.key("Ctrl+s"); await h.nap(400); if ((await h.modal()).length) { await h.key("Enter"); await h.until("!document.querySelector('.modal')", 4000); } await h.nap(300); h.check("its first save stores the model too", fs.existsSync(path.join(dir, "Prop Scene", "assets", d.layers[0].asset + ".glb")));
	});
	await attempt("very large and small", async () => {
		await newScene("Sizes"); await bring(file("Tower.glb", M.chain({ len: 100, side: 25 }))); let d = await h.doc(); h.check("a huge model comes in about 5 studs tall and says so", Math.abs(d.statics["m1.scale.y"] * 200.6 - 5) < .05 && /very large/.test(await h.notice()), [d.statics["m1.scale.y"], await h.notice()]);
		await bring(file("Ant.glb", M.chain({ len: .01, side: .002, edit: (j) => { j.nodes[3].scale = [.001, .001, .001]; return j; } }))); d = await h.doc(); h.check("so does a tiny one", d.statics["m2.scale.y"] > 100, d.statics["m2.scale.y"]);
	});
	await attempt("missing", async () => {
		const f = path.join(dir, "Gone", "Gone.r6scene"); fs.mkdirSync(path.dirname(f), { recursive: true }); const d = JSON.parse(fs.readFileSync(saved, "utf8")); d.layers[0].asset = "0".repeat(64); d.meta.name = "Gone"; fs.writeFileSync(f, JSON.stringify(d));
		h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f)}`, 5000); await h.nap(400); h.check("a scene whose model is gone opens with a box in its place and its keys", await h.js("__animator.sceneObjects()") === 1 && (await track("m1_b1.rotation.z")).length === 2);
		await h.js(`__animator.applyGizmoMove("m1",[1,2,3])`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); h.check("and can still be saved", /missing/.test(await h.notice()) && JSON.parse(fs.readFileSync(f, "utf8")).tracks["m1_b1.rotation.z"].length === 2, await h.notice()); await select("m1_b1"); h.check("its bones have no rings then", await h.js("__animator.gizmo()") === null);
	});
	await attempt("claude", async () => {
		const r = await h.mcp("read_animation", { path: saved, summaryOnly: true }); h.check("Claude can read a scene with a model", !r.isError && r.text.includes('"model"'), r.text.slice(0, 160));
		const p = await h.mcp("render_frames", { path: saved, frames: [0, 60], view: "front", size: 128 }); const e = await h.mcp("render_frames", { path: scenePath("Sizes"), frames: [0, 60], view: "front", size: 128 }); h.check("and see it", !p.isError && p.images === 1 && !e.isError && p.imageData !== e.imageData, [p.text.slice(0, 160), e.text.slice(0, 100)]);
	});
	await attempt("picture", async () => {
		await newScene("Picture"); await bring(file("Snake.glb", M.chain({ n: 6, len: 1, side: .4 }))); await h.store(`s.apply(d=>({...d,statics:{...d.statics,...Object.fromEntries([0,1,2,3,4,5].map(i=>["m1_b"+i+".rotation.z",i%2?-35:25]))}}),"k")`); await select("m1_b3"); await h.nap(500); h.note("picture: " + await h.shot("posed-model"));
	});
	h.check("no errors in the window", !h.results.console.some((x) => /error/i.test(x.slice(0, 8))), h.results.console.slice(0, 5));
};
