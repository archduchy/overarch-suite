// The 2D project's file: saved and opened again, beside R6 files, Save As, questions on closing, what is missing, and Claude's tools.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), { check, fs, path } = h, { attempt, val } = D, root = D.dir;
	const read = (f) => fs.readFileSync(f, "utf8"), bytes = D.quarters(40, 20), id = D.print(bytes), q = D.pic("quarters.png", bytes);
	const box = () => h.seen.box.length, tabs = () => h.js("__animator.tabs.list().map(t=>[t.path,t.active])");

	await D.fresh(); // the animation the later ones are copied from
	await attempt("save", async () => {
		await D.project("Trip", 300, 150, { background: "#102030", rate: 24 }); await D.bring(q); const f = path.join(root, "Trip", "Trip.r6draw");
		await D.statics({ "p1.position.x": 50, "p1.opacity": 80, "p1.rotation": 12.5 }); await h.store(`s.setTime(1)`); await h.press('[data-eye="p1"]'); await h.press('[data-lock="p1"]');
		await h.js(`[...document.querySelectorAll("[data-stopwatch]")].length`); await h.store(`s.apply(d=>({...d,tracks:{"p1.scale.x":[${J(D.K(0, 1))},${J(D.K(1, 2, D.B))}]},statics:Object.fromEntries(Object.entries(d.statics).filter(([k])=>k!=="p1.scale.x"))}),"keys")`);
		await D.save(); const t = read(f), d = await h.doc();
		check("saving puts the picture beside the project, as it came", fs.existsSync(path.join(root, "Trip", "assets", `${id}.png`)) && fs.readFileSync(path.join(root, "Trip", "assets", `${id}.png`)).equals(bytes));
		check("nothing half written is left", fs.readdirSync(path.join(root, "Trip")).sort().join() === "Trip.r6draw,assets" && fs.readdirSync(path.join(root, "Trip", "assets")).length === 1, J(fs.readdirSync(path.join(root, "Trip"))));
		await h.key("Ctrl+w"); await h.until("!__animator.store.doc.stage", 4000); check("a saved project closes without a question", !(await h.js("!!__animator.store.doc.stage")));
		check("it opens again", await D.load(f) === null); const e = await h.doc(); check("with everything as it was", J(e.layers) === J(d.layers) && J(e.tracks) === J(d.tracks) && J(e.statics) === J(d.statics) && J(e.stage) === J(d.stage) && J(e.comp) === J(d.comp), J([e.layers, e.stage]));
		check("not shown as changed", !(await h.js("__animator.store.dirty")));
		await h.store(`s.apply(d=>({...d,comp:{...d.comp,loop:true}}),"x");s.apply(d=>({...d,comp:{...d.comp,loop:false}}),"y")`); await D.save(); const strip = (x) => x.replace(/"modified": "[^"]*"/, ""); check("and saved again it is the same file", strip(read(f)) === strip(t));
	});
	await attempt("save as", async () => {
		const to = path.join(root, "Copy", "Copy.r6draw"); fs.mkdirSync(path.dirname(to)); h.queue.save.push(to); await h.key("Ctrl+Shift+s"); await h.until(`__animator.file.path()===${J(to)}`, 5000); await h.nap(200);
		check("Save As takes the picture along", fs.existsSync(to) && fs.existsSync(path.join(root, "Copy", "assets", `${id}.png`)), J(await h.modal())); check("the window for it offers 2D projects", /r6draw/.test(J(h.seen.save.at(-1).filters)) && /2D/.test(h.seen.save.at(-1).title), J(h.seen.save.at(-1)));
		const was = read(to); h.queue.save.push(path.join(root, "Copy", "Copy.r6scene")); await h.key("Ctrl+Shift+s"); await h.nap(600); const m = (await h.modal()).join(" "); const f2 = path.join(root, "Copy", "Copy.r6scene"); check("it can't become a scene by its name", !fs.existsSync(f2) || !/"draw"/.test(read(f2)), J([m, fs.readdirSync(path.join(root, "Copy")), h.seen.save.at(-1).defaultPath])); if (m) await h.key("Escape"); check("and the project is untouched", read(to) === was);
	});
	await attempt("beside", async () => {
		const p = path.join(root, "Copy", "Copy.r6draw"); if (await h.js("__animator.file.path()") !== p) await D.load(p);
		const flat = J(await h.doc()), a = await D.fresh({ [`RightShoulder.rotation.pitch`]: [D.K(0, 0), D.K(1, 40)] }), at = read(a), ad = J(await h.doc()), kind = await h.js("document.body.classList.contains('flat')");
		check("an animation beside it shows the 3D view again", kind === false && await h.js(`!document.querySelector(".flat-stage").offsetParent&&!!document.querySelector(".vp-toolbar>.seg").offsetParent&&__animator.store.doc.layers===undefined`) === true);
		await h.store(`s.setTime(.5)`); await D.scene?.(); const pose = await h.js(`JSON.stringify(__animator.partCF("RightShoulder"))`);
		const sw = async (f) => { await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>t.path===${J(f)}).id)`); await h.nap(200); };
		await sw(p); check("the 2D project is as it was", J(await h.doc()) === flat && await h.js("document.body.classList.contains('flat')") === true);
		await D.statics({ "p1.position.y": 11 }); await h.press('[data-lock="p1"]'); await sw(a); check("changing it changes nothing in the animation", J(await h.doc()) === ad && !(await h.js("__animator.store.dirty")) && read(a) === at && await h.js(`JSON.stringify(__animator.partCF("RightShoulder"))`) === pose, J([pose]));
		await h.key("Ctrl+z"); await sw(p); check("undo in one doesn't reach the other", await val("p1.position.y") === 11);
		await D.save(); await sw(a); await h.key("Ctrl+s"); await h.nap(300); check("nor does saving", JSON.parse(read(a)).kind === undefined || JSON.parse(read(a)).kind !== "draw");
		await D.newScene("Room"); await h.press("[data-action=new-box]"); await h.nap(100); check("a scene has its own buttons again", await h.js(`!document.querySelector(".flat-head").offsetParent&&__animator.store.doc.layers.length`) === 1); const room = J(await h.doc()); await sw(p); await sw(path.join(root, "Room", "Room.r6scene")); check("and stays what it was", J(await h.doc()) === room); await D.save();
		const r = JSON.parse(read(path.join(root, "Room", "Room.r6scene"))); check("a scene's file knows nothing of a stage", r.kind === "scene" && !("stage" in r) && r.schema === 2, J(Object.keys(r)));
		await sw(p);
	});
	await attempt("guards", async () => {
		const n = await h.js("__animator.store.doc.layers.length"); await h.key("Ctrl+Alt+Shift+y"); await h.key("Ctrl+Alt+Shift+c"); await h.js(`__animator.commands.run?.("newBox")`).catch(() => { }); await h.nap(100); check("nulls, cameras and boxes stay out of a 2D project, also by key", await h.js("__animator.store.doc.layers.length") === n && !(await h.modal()).length);
	});
	await attempt("closing", async () => {
		const p = path.join(root, "Copy", "Copy.r6draw"); await D.statics({ "p1.position.x": 77 }); let n = box(); h.queue.box.push(2); await h.key("Ctrl+w"); await h.nap(500); let m = (await h.modal()).join(" "); check("closing with unsaved work asks", box() > n || /save/i.test(m), J([m, h.seen.box.at(-1)]));
		if (m) await h.press(".modal .buttons button", "Cancel"); await h.nap(200); check("Cancel keeps it open and changed", await h.js("__animator.store.dirty") === true && await val("p1.position.x") === 77);
		n = box(); h.win.close(); await h.nap(900); m = (await h.modal()).join(" "); check("closing the window asks too", !h.win.isDestroyed() && (box() > n || /save|unsaved/i.test(m)), J([m, h.seen.box.at(-1)])); if ((await h.modal()).length) await h.press(".modal .buttons button", "Cancel");
		await h.nap(200); await D.save(); check("saved, the change is in the file", JSON.parse(read(p)).statics["p1.position.x"] === 77);
	});
	await attempt("missing", async () => {
		const f = D.put("Lost", D.text("Lost", [D.layer("p1", "ab".repeat(32), 40, 20)], { tracks: { "p1.rotation": [D.K(0, 0), D.K(1, 90)] } })), was = read(f); check("a project whose picture is gone opens", await D.load(f) === null); await h.nap(300);
		const c = (await D.seen([15, 7]))[0], w = await h.js(`(()=>{const n=document.querySelector('[data-warning="p1"]');return n&&!n.hidden?n.title||n.getAttribute("aria-label")||"shown":null})()`); check("a grey box stands for it, with a word in its row", D.like(c, [85, 85, 95], 3) || D.like(c, [196, 196, 206], 3), J(c)); check("the row says why", /missing/.test(w ?? ""), J(w));
		check("its numbers and keys are kept", (await val("p1.rotation")).length === 2 && await val("p1.scale.x") === 1 && await val("p1.opacity") === 100, J(await val("p1.scale.x")));
		await D.statics({ "p1.position.x": 100, "p1.position.y": 50 }); await D.save(); check("saving says so and keeps the rest", /missing/.test(await h.notice() ?? ""), J(await h.notice())); check("the keys are in the file", JSON.parse(read(f)).tracks["p1.rotation"].length === 2 && read(f) !== was);
		const g = D.put("Found", D.text("Found", [D.layer("p1", id, 40, 20)])); check("a picture kept beside another project is found there", await D.load(g) === null); await D.statics({ "p1.position.x": 100, "p1.position.y": 50 }); await D.zoom(100); await h.key("Escape"); await h.until("__animator.studio.flat.look(__animator.store.doc.layers[0].asset).state==='ready'", 4000); const s = await D.seen([82, 42]); check("and drawn", D.like(s[0], D.R, 0), J(s)); await D.save(); check("and kept beside this one from now on", fs.existsSync(path.join(root, "Found", "assets", `${id}.png`)));
	});
	await attempt("claude", async () => {
		// since 0.6.1 Claude's tools take 2D projects (claude-2d.cjs); the owner's own stay the owner's
		const p = path.join(root, "Copy", "Copy.r6draw"), was = read(p), r = await h.mcp("read_animation", { path: p }), e = await h.mcp("edit_animation", { path: p, ops: [{ op: "comp", length: 1 }] });
		check("Claude can read a 2D project", !r.isError && /"kind":"2d"/.test(r.text), r.text.slice(0, 200)); check("and may not change one of the owner's", e.isError === true && e.text.length < 400, e.text.slice(0, 200));
		check("and the file is untouched", read(p) === was); const l = await h.mcp("list_animations", {}); check("the list has it", !l.isError && /Copy\.r6draw/.test(l.text), l.text.slice(0, 200));
	});
	await attempt("import undone", async () => {
		await D.project("Again", 200, 100); const b2 = D.plain(12, 12, D.G), k2 = D.print(b2), as = path.join(root, "Again", "assets", `${k2}.png`); await D.bring(D.pic("green.png", b2)); await h.key("Ctrl+z"); check("undo takes an imported picture away again", (await h.doc()).layers.length === 0); await D.save(); check("and its file is not kept", !fs.existsSync(as));
		await h.key("Ctrl+Shift+z"); await D.zoom(100); await h.key("Escape"); check("redo brings it back, drawn", D.like((await D.seen([100, 50]))[0], D.G, 0)); await D.save(); check("and saving keeps it then", fs.existsSync(as) && fs.readFileSync(as).equals(b2) && !(await h.modal()).length, await h.modal());
		await D.bring(D.pic("green two.png", b2)); await D.save(); check("the same picture twice is stored once", fs.readdirSync(path.dirname(as)).length === 1 && (await D.layers()).length === 2, J([fs.readdirSync(path.dirname(as)), await D.layers()]));
	});
	await attempt("mid drag", async () => {
		await D.autoKey(false); const me = path.join(root, "Again", "Again.r6draw"), other = path.join(root, "Copy", "Copy.r6draw"); if (!await h.js(`__animator.tabs.list().some(t=>t.path===${J(other)})`)) { await D.load(other); await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>t.path===${J(me)}).id)`); await h.nap(200); }
		await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>t.path===${J(me)}).id)`); await h.nap(200); await D.select("p1"); await h.nap(80); let was = null;
		await h.drag(await D.at(100, 50), await D.at(140, 70), { steps: 6, during: async () => { await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>t.path===${J(other)}).id)`); await h.nap(150); was = J(await h.doc()); await h.mouse("mouseMoved", ...await D.at(20, 20), { down: true }); await h.nap(50); } });
		check("changing the tab in the middle of a drag moves nothing in the other project", J(await h.doc()) === was); await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>t.path===${J(me)}).id)`); await h.nap(200); const x = [await val("p1.position.x"), await val("p2.position.x"), (await h.doc()).layers.length]; check("and leaves this one whole", x.every(Number.isFinite) && x[2] === 2, J(x)); await D.save();
	});
	await attempt("held", async () => {
		await h.js(`(()=>{for(const t of __animator.tabs.list())if(t.path&&t.path.endsWith(".r6draw")){__animator.tabs.close?.(t.id)}})()`).catch(() => { }); await h.nap(300); const left = await h.js(`__animator.tabs.list().filter(t=>/r6draw$/.test(t.path??"")).length`), held = await h.js("__animator.studio.flat.heldNow()"); check("closed projects let go of their pictures", left > 0 || held.count === 0 && held.room === 0, J([left, held]));
	});
	await attempt("a stored picture that was damaged since", async () => { // 0.6.2, after the review
		const { fs, path } = h, root = path.join(process.env.R6ANIM_DIR, "..", "shelf"), { shelf } = require(path.join(process.env.R6T_APP, "out/main/shelf.cjs")), S = shelf({ ends: [".bin"], endOf: () => ".bin", most: 1e6, root: () => root, allowed: () => true });
		for (const n of ["one", "two"]) fs.mkdirSync(path.join(root, n), { recursive: true }); const one = path.join(root, "one", "one.r6draw"), two = path.join(root, "two", "two.r6draw"), b = Buffer.from("the picture"), { id } = S.take(b), at = (n) => path.join(root, n, "assets", id + ".bin");
		const first = [S.keep(one, [id]), S.keep(one, [id])].flat().length; fs.writeFileSync(at("one"), "not"); const lost = S.keep(one, [id]); h.check("is not taken for the whole one when the project is saved again", first === 0 && lost[0] === id, [first, lost]);
		fs.mkdirSync(path.dirname(at("two")), { recursive: true }); fs.writeFileSync(at("two"), b); h.check("and comes back from another project that has it", S.keep(one, [id]).length === 0 && fs.readFileSync(at("one")).equals(b));
	});
};
