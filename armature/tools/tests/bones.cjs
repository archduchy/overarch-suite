// 0.4.0, working with a model: a click on a bone, the bone lines, scale handles, a bone as a parent, ghosts.
module.exports = async (h) => {
	const L = require("./lib-studio.cjs")(h), M = require("./lib-models.cjs"), { attempt, near, at, file, bring, newScene, autoKey, pull, statics, select } = L;
	const B = `(await import("./assets/index-BarETlm1.js"))`;
	const sel = async () => (await h.st()).sel.layer, screen = (r) => h.js(`__animator.screenOf(${JSON.stringify(r)})`), clickRow = async (r) => { const [x, y] = await screen(r); await h.click(x, y); await h.nap(60); };
	/** The bone lines: how many corners, and the selected bone's own colour among them. */
	const lines = () => h.js(`(async()=>{const b=${B};let s=null;b.viewport.stage().traverse(o=>{if(o.name==="bones")s=o});if(!s)return null;let v=true;for(let x=s;x;x=x.parent)v=v&&x.visible;const c=s.geometry.getAttribute("color"),k=new Set();for(let i=0;i<c.count;i++)k.add([c.getX(i),c.getY(i),c.getZ(i)].map(x=>x.toFixed(3)).join());const p=s.geometry.getAttribute("position");return{n:c.count,colours:k.size,visible:v,first:[p.getX(0),p.getY(0),p.getZ(0)]}})()`);
	const linear = (list) => list.map(([t, v]) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true }));
	const tracks = (o) => h.store(`s.apply(d=>({...d,tracks:{...d.tracks,...${JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, linear(v)])))}}}),"k")`);
	await attempt("a pose far from the rest", async () => {
		await newScene("Far"); await bring(file("Far.glb", M.chain({ n: 4, len: 1.2, side: .3 }))); await autoKey(false); const none = () => h.store(`s.setSelection({keys:[],layer:null,props:[]})`);
		await none(); await h.nap(80); const old = await screen("m1_b3"); await h.click(...old); await h.nap(60); h.check("at rest a click takes the model", await sel() === "m1", await sel());
		await statics({ "m1_b1.position.x": 4 }); await none(); await h.nap(120); const now = await screen("m1_b3"); await h.click(...now); await h.nap(60); h.check("bent far away, a click where it is now takes it", Math.hypot(now[0] - old[0], now[1] - old[1]) > 60 && await sel() === "m1", [old, now, await sel()]);
		await none(); await h.nap(60); await h.click(...old); await h.nap(60); h.check("and a click where it was does not", await sel() === null, await sel());
		const n = await h.js(`(async()=>{const b=${B},P=b.SkinnedMesh.prototype,was=P.computeBoundingSphere;let n=0;P.computeBoundingSphere=function(){n++;return was.call(this)};try{for(let i=0;i<12;i++){__animator.store.setTime(i/24);await new Promise(r=>requestAnimationFrame(r))}}finally{P.computeBoundingSphere=was}return n})()`); h.check("drawing another time does not measure every point again", n === 0, n);
	});
	await attempt("picking", async () => {
		await newScene("Pick"); await bring(file("Arm.glb", M.chain({ n: 4, len: 1.2, side: .3 }))); await autoKey(false);
		await h.store(`s.setSelection({keys:[],layer:null,props:[]})`); await h.nap(80);
		h.check("no bone lines while nothing is selected", await lines() === null);
		await clickRow("m1_b2"); h.check("the first click takes the whole model", await sel() === "m1", await sel());
		const l = await lines(); h.check("the selected model shows its bones", l?.visible && l.n === 4 * 24 && l.colours === 1, l);
		for (const r of ["m1_b0", "m1_b1", "m1_b2", "m1_b3"]) { await clickRow(r); h.check(`a click on the joint of ${r} takes that bone`, await sel() === r, await sel()); }
		h.check("the selected bone's lines have a colour of their own", (await lines()).colours === 2, await lines());
		// between two joints, on the skin: the bone that moves that skin
		for (let i = 0; i < 3; i++) { const a = await screen(`m1_b${i}`), b = await screen(`m1_b${i + 1}`); await h.click(a[0] * .45 + b[0] * .55, a[1] * .45 + b[1] * .55); await h.nap(60); h.check(`a click on the skin above joint ${i + 1} takes bone ${i + 1}`, await sel() === `m1_b${i}`, await sel()); }
		await statics({ "m1_b1.rotation.z": 70, "m1_b2.rotation.x": 40 }); await h.nap(80);
		for (const r of ["m1_b2", "m1_b3", "m1_b1"]) { await clickRow(r); h.check(`also when it is bent: ${r}`, await sel() === r, await sel()); }
		h.check("the lines follow the bones", near((await lines()).first, await at("m1_b0"), 1e-4), [await lines(), await at("m1_b0")]);
		const a = await screen("m1_b3"); await h.mouse("mouseMoved", a[0], a[1]).catch(() => {}); await clickRow("m1_b3"); const m0 = (await h.js("__animator.handles()")).mode; await h.click(a[0], a[1], { button: "right" }); await h.nap(60);
		h.check("a right-click on the selected bone switches its handles", (await h.js("__animator.handles()")).mode !== m0); await h.click(a[0], a[1], { button: "right" }); await h.nap(60);
		await h.click(...await h.js(`(()=>{const r=document.querySelector("#viewport canvas").getBoundingClientRect();return[r.left+12,r.bottom-12]})()`)); await h.nap(60); h.check("a click beside it clears the selection and the lines", await sel() === null && await lines() === null, await sel());
		await clickRow("m1_b2"); h.check("then a click takes the whole model again", await sel() === "m1", await sel());
	});
	await attempt("scale", async () => {
		await select("m1"); await h.key("s"); await h.nap(80); const g = await h.js("__animator.gizmo()"); h.check("S gives scale handles on the model", g?.mode === "scale" && g.layer === "m1", g);
		h.check("the button Scale is there and chosen", await h.js(`(()=>{const b=document.querySelector('[data-handles="scale"]');return b.offsetWidth>0&&/\\(S\\)/.test(b.textContent)&&b.classList.contains("on")||b.getAttribute("aria-pressed")==="true"||b.className+b.outerHTML})()`));
		const val = () => h.js(`(async()=>{const b=${B};return["x","y","z"].map(c=>b.valueAt(b.store.doc,"m1.scale."+c,b.store.time))})()`), was = await val();
		await pull("Y", 40); const now = await val(); h.check("pulling the green box makes it taller and nothing else", now[1] > was[1] + .05 && near([now[0], now[2]], [was[0], was[2]]), [was, now]);
		await h.key("Ctrl+z"); h.check("one undo takes it back", near(await val(), was), await val());
		const p0 = await at("m1"); const c = await h.js(`__animator.gizmoHandle("XYZ")`); await h.drag([c.x, c.y], [c.x + 30, c.y - 30], { steps: 8 }); const all = await val(); h.check("the middle box changes all three alike", Math.abs(all[0] - was[0]) > .01 && near([all[1] / was[1], all[2] / was[2]], [all[0] / was[0], all[0] / was[0]], 1e-3), all); h.check("its place stays", near(await at("m1"), p0)); await h.key("Ctrl+z");
		await statics({ "m1.scale.x": -1 }); await h.nap(60); await pull("X", 40); const neg = await val(); h.check("a mirrored model stays mirrored", neg[0] < -1.01 || neg[0] < 0 && neg[0] > -.99, neg); await h.key("Ctrl+z"); await h.key("Ctrl+z");
		await select("m1_b1"); await h.nap(60); h.check("a bone has no scale handles: it keeps its rings", (await h.js("__animator.gizmo()"))?.mode === "rotate"); await h.key("s"); await h.nap(60); h.check("and S says why", /only models and objects/i.test(await h.notice()), await h.notice());
		await h.key("r"); h.check("R brings the rings back", (await h.js("__animator.handles()")).mode === "rotate");
	});
	await attempt("a bone as a parent", async () => {
		await h.key("Ctrl+Alt+Shift+y"); await h.nap(120); const id = await sel(); await statics({ [`${id}.position.x`]: 1, [`${id}.position.y`]: 2, [`${id}.position.z`]: .5, [`${id}.rotation.y`]: 30, "m1.scale.x": 1.5, "m1.scale.y": 2, "m1.scale.z": .75 });
		const cf = () => h.js(`__animator.partCF(${JSON.stringify(id)})`), was = await cf();
		const opts = await h.js(`[...document.querySelector('[data-scene="parent"]').options].map(o=>o.textContent)`); h.check("the Parent list offers the model and each of its bones", ["Arm", "Arm > Bone 1", "Arm > Bone 4"].every((x) => opts.includes(x)), opts);
		await h.js(`(()=>{const s=document.querySelector('[data-scene="parent"]');s.value="m1:b2";s.dispatchEvent(new Event("change"))})()`); await h.nap(80);
		const now = await cf(); h.check("it is linked to the bone", JSON.stringify((await h.doc()).layers.find((l) => l.id === id).parent) === '{"layer":"m1","part":"b2"}'); h.check("and stands exactly where it was", near(now.p, was.p, 1e-3) && near(now.r, was.r, 1e-3), [was, now]);
		const rel = async () => { const b = await h.js(`(async()=>{const b=${B};const c=__animator.partCF("m1_b2"),n=__animator.partCF(${JSON.stringify(id)});const u=await import("./studio/../../shared/kinds.mjs");return b.cfMul(b.cfInvAffine(u.unsized(c)),n)})()`); return [...b.p, ...b.r]; }, r0 = await rel();
		await statics({ "m1_b1.rotation.z": -25, "m1_b2.rotation.y": 60, "m1.position.x": 3 }); const moved = await cf(); h.check("it goes along when the bones and the model move", !near(moved.p, was.p, .1), moved.p); h.check("and keeps its place on the bone", near(await rel(), r0, 1e-3), [r0, await rel()]);
		h.check("the size of the model is not handed on", near([0, 1, 2].map((c) => Math.hypot(moved.r[c], moved.r[3 + c], moved.r[6 + c])), [1, 1, 1], 1e-6), moved.r);
		const err = await h.js(`(async()=>{const b=${B};const o=[...document.querySelectorAll('[data-parent="m1"] option')].map(x=>x.value);return o})()`); h.check("the model can't hang from what hangs on its own bone", !err.includes(id), err);
		await h.js(`(()=>{const s=document.querySelector('[data-scene="parent"]');s.value="";s.dispatchEvent(new Event("change"))})()`); await h.nap(60); const free = await cf(); h.check("taken off again it stays where it is", near(free.p, moved.p, 1e-3) && near(free.r, moved.r, 1e-3), [moved, free]); await h.key("Ctrl+z"); await h.nap(50);
		// saved, closed, opened: the same, also before and without the model file
		await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); await h.nap(150); const f = h.path.join(L.dir, "Pick", "Pick.r6scene"), text = h.fs.readFileSync(f, "utf8"); await h.key("Ctrl+w"); await h.nap(250); h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f)}&&__animator.sceneObjects()===2`, 8000); await h.nap(100);
		h.check("opened again it hangs from the bone in the same place", near((await cf()).p, moved.p, 1e-3), [moved.p, (await cf()).p]); h.check("the file names the bone", text.includes('"part": "b2"') || text.includes('"part":"b2"'));
		const bad = JSON.parse(text); bad.layers.find((l) => l.id === id).parent.part = "b9"; const r = await h.js(`(async()=>{const b=${B};return b.parseScene(${JSON.stringify(JSON.stringify(bad))})})()`); h.check("a file that names a bone the model does not have is refused with a sentence", !r.ok && /does not have/.test(r.error), r.error);
		bad.layers.find((l) => l.id === id).parent.part = "Head"; const r2 = await h.js(`(async()=>{const b=${B};return b.parseScene(${JSON.stringify(JSON.stringify(bad))})})()`); h.check("so is a body part on a model", !r2.ok, r2.error);
		const f2 = h.path.join(L.dir, "Gone", "Gone.r6scene"), lost = JSON.parse(text); lost.layers.find((l) => l.kind === "model").asset = "0".repeat(64); h.fs.mkdirSync(h.path.dirname(f2), { recursive: true }); h.fs.writeFileSync(f2, JSON.stringify(lost)); h.queue.open.push(f2); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f2)}&&__animator.sceneObjects()===2`, 8000); await h.nap(100); await select(id);
		h.check("without the model file it still opens, hangs from the model's place and warns", (await h.js(`document.querySelector('[data-warning="${id}"]')?.title??""`)).includes("bones"), await h.js(`document.querySelector('[data-warning="${id}"]')?.title??"none"`));
		h.check("the Parent list still names the bone", await h.js(`document.querySelector('[data-scene="parent"]').selectedOptions[0]?.textContent`) === "Arm > Bone 3"); await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"y"}}),"k")`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); h.check("and saving keeps the link", JSON.stringify(JSON.parse(h.fs.readFileSync(f2, "utf8")).layers.find((l) => l.id === id).parent) === '{"layer":"m1","part":"b2"}');
		
	});
	await attempt("ghosts", async () => {
		await newScene("Ghost"); await bring(file("Arm2.glb", M.chain({ n: 3 }))); await tracks({ "m1_b1.rotation.z": [[0, 0], [.5, 40], [1, 80], [1.5, 20]], "m1.position.x": [[.25, 0], [1.75, 2]] }); await select("m1"); await h.store("s.setTime(1)");
		await h.nap(80); if (!(await h.js("__animator.onion()")).on) await L.menu("/Onion SkinO?$/"); await h.nap(80); let o = await h.js("__animator.onion()");
		h.check("Onion Skin is on", o.on, o); h.check("a ghost stands at the key before and the key after, of any bone or of the model", JSON.stringify([o.before, o.after]) === "[[0.5],[1.5]]" && o.shown, o);
		const ghosts = () => h.js(`(async()=>{const b=${B};let g=null;b.viewport.stage().traverse(o=>{if(o.name==="onion")g=o});const out=[];for(const c of g.children){if(!c.visible)continue;const bones=[];c.traverse(o=>{if(o.isBone)bones.push([...o.matrixWorld.elements].slice(12,15))});let m=null;c.traverse(o=>{m??=o.material});out.push({bones,colour:m?.color.getHex(),opacity:m?.opacity})}return{shown:g.visible,out}})()`);
		const g = await ghosts(), t0 = await at("m1_b2"); await h.store("s.setTime(0.5)"); const p1 = await at("m1_b2"); await h.store("s.setTime(1.5)"); const p2 = await at("m1_b2"); await h.store("s.setTime(1)");
		h.check("each ghost has the pose of its own time", g.out.length === 2 && near(g.out[0].bones[2], p1, 1e-3) && near(g.out[1].bones[2], p2, 1e-3) && !near(p1, t0, .1), [g, p1, p2]); h.check("in the two colours of the app's ghosts, see-through", g.out[0].colour !== g.out[1].colour && g.out.every((x) => x.opacity < .5), g.out.map((x) => [x.colour, x.opacity]));
		await select("m1_b1"); await h.nap(60); o = await h.js("__animator.onion()"); h.check("also while one of its bones is selected", o.before.length === 1 && o.after.length === 1, o); await h.click(...await screen("m1_b2")); h.check("a ghost never takes a click", (await sel()).startsWith("m1"));
		await h.store(`s.setSelection({keys:[],layer:null,props:[]})`); await h.nap(60); h.check("nothing selected: no ghosts", (await ghosts()).out.length === 0 && !(await h.js("__animator.onion()")).shown, await ghosts());
		await select("m1"); await L.menu("/Onion SkinO?$/"); await h.nap(60); h.check("off: no ghosts", (await ghosts()).out.length === 0);
	});
};
