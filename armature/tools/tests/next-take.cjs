// File > Save as Next Take (Ctrl+Alt+Shift+S): the number, what stays as it was, scenes, a new animation, two programs at once, loose files.
module.exports = async (h) => {
	const X = require("./lib-studio.cjs")(h), { attempt } = X, { fs, path } = h, J = JSON.stringify, dir = process.env.R6ANIM_DIR, base = await h.doc();
	const body = (name, o = {}) => J({ ...base, schema: 2, meta: { ...base.meta, name, takeOf: null, take: null, ...o } }), at = (...a) => path.join(dir, ...a), read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
	const put = (name, files) => { fs.mkdirSync(at(name), { recursive: true }); for (const [f, t] of Object.entries(files)) fs.writeFileSync(at(name, f), t); return at(name, `${name}.r6anim`); };
	const open = async (f) => { h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`!!document.querySelector(".modal")||__animator.file.path()===${J(f)}`, 8000); await h.nap(80); };
	const take = async () => { const was = (await h.st()).path; await h.key("Ctrl+Alt+Shift+s"); await h.until(`!!document.querySelector(".modal")||__animator.file.path()!==${J(was)}`, 8000); await h.nap(120); return h.st(); };
	const edit = (n) => h.store(`s.apply(d=>({...d,comp:{...d.comp,length:${n}}}),"length")`), list = (n) => fs.readdirSync(at(n)).filter((f) => /\.r6anim$/.test(f)).sort();

	await attempt("numbers", async () => {
		const f = put("Leap", { "Leap.r6anim": body("Leap"), "Leap take 1.r6anim": "one", "Leap take 4.r6anim": "four", "Leap take 04.r6anim": "odd", "Leap take x.r6anim": "odd", "Leaper take 9.r6anim": "odd" }); await open(f);
		const before = fs.readFileSync(f, "utf8"); await edit(3.5); let s = await take();
		h.check("above the highest number, the gap stays a gap", s.path === at("Leap", "Leap take 5.r6anim") && !fs.existsSync(at("Leap", "Leap take 2.r6anim")), [s.path && path.basename(s.path), await h.modal()]);
		const t = read(s.path); h.check("the take holds the change and says whose take it is", t.comp.length === 3.5 && t.meta.takeOf === "Leap" && t.meta.take === 5 && t.meta.name === "Leap take 5" && t.meta.ownerEdited === true, t.meta);
		h.check("the animation itself is as it was, and so are the other takes", fs.readFileSync(f, "utf8") === before && fs.readFileSync(at("Leap", "Leap take 1.r6anim"), "utf8") === "one" && fs.readFileSync(at("Leap", "Leap take 4.r6anim"), "utf8") === "four");
		h.check("you go on in the take: one tab, nothing unsaved, undo still there, a notice", !s.dirty && s.undo && s.title.startsWith("Leap take 5") && /Saved as Leap take 5/.test(await h.notice()), [s.title, s.dirty, s.undo, await h.notice()]);
		await edit(3); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); h.check("Ctrl+S then writes the take", read(at("Leap", "Leap take 5.r6anim")).comp.length === 3 && fs.readFileSync(f, "utf8") === before);
		s = await take(); h.check("from a take on to the next one", path.basename(s.path) === "Leap take 6.r6anim", s.path); fs.rmSync(s.path); await open(at("Leap", "Leap take 5.r6anim")); s = await take(); h.check("the number of a take that was thrown away doesn't come again", path.basename(s.path) === "Leap take 7.r6anim", s.path);
		h.check("nothing half is left in the folder", !fs.readdirSync(at("Leap")).some((n) => /tmp/.test(n)), fs.readdirSync(at("Leap")));
	});
	await attempt("another program takes the number first", async () => {
		const f = put("Race", { "Race.r6anim": body("Race") }); await open(f);
		// the moment between counting and making the file: another program is there first, three times
		const link = fs.promises.link; let n = 0; fs.promises.link = async (a, b) => { if (/Race take \d+\.r6anim$/.test(b) && n < 3) { n++; fs.writeFileSync(b, "theirs"); } return link(a, b); };
		let s; try { s = await take(); } finally { fs.promises.link = link; }
		h.check("the next free one is taken, the others' files stay whole", path.basename(s.path) === "Race take 4.r6anim" && [1, 2, 3].every((i) => fs.readFileSync(at("Race", `Race take ${i}.r6anim`), "utf8") === "theirs") && read(s.path).meta.take === 4, [s.path, n]);
	});
	await attempt("scenes, 2D and new", async () => {
		await X.newScene("Hall"); await h.key("Ctrl+Alt+Shift+s"); let said = ""; for (let i = 0; i < 60 && !/Takes are/.test(said); i++) { await h.nap(50); said = await h.notice(); } // read at once: a notice goes away by itself
		await h.nap(300); let s = await h.st(); h.check("a scene: takes are for animations", s.path === at("Hall", "Hall.r6scene") && /Takes are for animations/.test(said) && fs.readdirSync(at("Hall")).length === 1, [said, fs.readdirSync(at("Hall"))]);
		h.check("and there is no take beside it", !fs.existsSync(at("Hall", "Hall take 1.r6scene")));
		await h.js(`import(new URL("assets/index-BarETlm1.js",location.href).href).then(({tabs})=>{for(const t of tabs.list())tabs.close(t.id)})`); await h.nap(200); s = await h.st(); h.check("an animation without a file", s.path === null, s.path);
		await h.key("Ctrl+Alt+Shift+s"); await h.until(`!!document.querySelector(".modal input")`, 4000); h.check("asks for its name first", /Save Animation/.test((await h.modal()).join()), await h.modal()); await h.key("Escape"); await h.nap(150); h.check("Cancel saves nothing", (await h.st()).path === null);
		await h.key("Ctrl+Alt+Shift+s"); await h.until(`!!document.querySelector(".modal input")`, 4000); await h.type("Fresh One"); await h.key("Enter"); await h.until("__animator.file.path()!==null", 6000); await h.nap(100); s = await h.st(); h.check("and saves it as the animation", s.path === at("Fresh One", "Fresh One.r6anim") && list("Fresh One").length === 1, s.path);
		s = await take(); h.check("the next time it is take 1", path.basename(s.path) === "Fresh One take 1.r6anim", s.path);
	});
	await attempt("a file outside the animations folder", async () => {
		const out = path.join(dir, "..", "loose"); fs.mkdirSync(out, { recursive: true }); const f = path.join(out, "Kick.r6anim"); fs.writeFileSync(f, body("Kick")); await open(f);
		let s = await take(); h.check("its take goes beside it", s.path === path.join(out, "Kick take 1.r6anim") && !fs.existsSync(path.join(out, "takes.json")), [s.path, fs.readdirSync(out)]); s = await take(); h.check("and the next after it", path.basename(s.path) === "Kick take 2.r6anim", s.path);
		fs.rmSync(out, { recursive: true }); await h.key("Ctrl+Alt+Shift+s"); await h.until(`!!document.querySelector(".modal")`, 5000); const m = (await h.modal()).join(); h.check("its folder is gone: said in one sentence", /is no longer there\. Save the animation somewhere else/.test(m), m); await h.key("Escape"); await h.nap(100); h.check("and the tab stays as it was", path.basename((await h.st()).path) === "Kick take 2.r6anim");
	});
	await attempt("the page can't name a place", async () => {
		const no = (code) => h.js(`${code}.then(()=>"done",e=>e.message)`), t = J(body("X"));
		h.check("a file that isn't open", /refusing to write/.test(await no(`files.nextTake(${J(at("Leap", "Leap.r6anim") + "x")},${t})`)) && /refusing|text/.test(await no(`files.nextTake("C:\\\\Windows\\\\x.r6anim",${t})`)) && /must be text/.test(await no(`files.nextTake(null,${t})`)));
		h.check("a scene's text", /Takes are for animations/.test(await no(`files.nextTake(${J(at("Leap", "Leap.r6anim"))},'{"kind":"scene","schema":1}')`)));
	});
};
