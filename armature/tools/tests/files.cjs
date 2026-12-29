// New, open, save, old and damaged files, and closing with unsaved work.
module.exports = async (h) => {
	const { fs, path } = h; const root = process.env.R6ANIM_DIR; const P = (...a) => path.join(root, ...a);
	const olds = []; for (const d of fs.readdirSync(root)) for (const f of fs.readdirSync(P(d))) if (/\.r6anim$/.test(f)) olds.push(P(d, f));
	// waits for what should happen instead of a fixed time: on a busy PC a file can take a second
	const opened = (f) => h.until(`!!document.querySelector(".modal")||__animator.file.path()===${JSON.stringify(f)}`, 8000), saved = () => h.until("!__animator.store.dirty", 5000);
	const open = async (f) => { h.queue.open.push(f); await h.key("Ctrl+o"); await opened(f); await h.nap(60); };
	const closeMsg = async () => { const m = await h.modal(); if (m.length) { await h.key("Escape"); await h.nap(60); } return m; };
	let i = 0;
	for (const f of olds) {
		i++; const bytes = fs.readFileSync(f);
		await open(f); const m = await closeMsg(); const s = await h.st();
		h.check(`saved animation ${i} opens, clean`, s.path === f && !s.dirty && !m.length, [m, await h.js("Object.values(__animator.store.doc.tracks).reduce((n,t)=>n+t.length,0)")]);
		const d1 = await h.doc();
		await h.store("s.apply(d=>({...d,meta:{...d.meta,note:'x'}}),'t')"); await h.key("Ctrl+s"); await saved();
		const s2 = await h.st(); const j = JSON.parse(fs.readFileSync(f, "utf8"));
		h.check(`saved animation ${i} saves and keeps its keys`, !s2.dirty && JSON.stringify(j.tracks) === JSON.stringify(d1.tracks) && j.meta.note === "x", s2.dirty);
		fs.writeFileSync(f, bytes);
	}
	// new from nothing, named
	await h.key("Ctrl+n"); await h.nap(200);
	let m = await h.modal(); let s = await h.st(); h.note(["Ctrl+N", m, s.tabs.length, s.title]);
	if (m.length) { await h.js(`document.querySelector(".modal input")?.select()`); await h.type("Test One"); await h.key("Enter"); await h.nap(300); }
	s = await h.st(); h.note(["after name", s.title, s.path && path.relative(root, s.path)]);
	await h.store(`s.setSelection({keys:[],layer:"Neck",props:[]})`); await h.key("Shift+k");
	h.check("edit marks the tab unsaved", (await h.st()).dirty);
	await h.key("Ctrl+s"); await saved(); m = await h.modal(); h.note(["Ctrl+S", m]);
	if (m.length) { await h.js(`document.querySelector(".modal input")?.select()`); await h.type("Test One"); await h.key("Enter"); await h.nap(300); }
	s = await h.st(); h.check("saved", !s.dirty && s.path && fs.existsSync(s.path), s.path && path.relative(root, s.path));
	// save as
	const as = P("Other", "Other.r6anim"); fs.mkdirSync(P("Other")); h.queue.save.push(as); await h.key("Ctrl+Shift+s"); await opened(as); await h.nap(100);
	h.check("Save As writes the new file", fs.existsSync(as), [await closeMsg(), (await h.st()).title]);
	// damaged and odd files
	const good = JSON.parse(fs.readFileSync(as, "utf8")); const bad = P("Bad"); fs.mkdirSync(bad);
	const mk = (n, x) => { const f = path.join(bad, n + ".r6anim"); fs.writeFileSync(f, typeof x === "string" || Buffer.isBuffer(x) ? x : JSON.stringify(x)); return f; };
	const key = (t, v = 0, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true, ...o });
	const T = (x) => ({ ...good, tracks: { "Neck.rotation.pitch": x } });
	const cases = {
		empty: "", half: JSON.stringify(good).slice(0, 400), nulls: Buffer.alloc(600), text: "hello", array: [], number: "5", nullj: "null",
		noTracks: { ...good, tracks: undefined }, noComp: { ...good, comp: undefined }, noMeta: { ...good, meta: undefined },
		tracksArray: { ...good, tracks: [] }, trackObj: { ...good, tracks: { "Neck.rotation.pitch": {} } }, badId: { ...good, tracks: { "Tail.rotation.pitch": [key(0)] } },
		proto: JSON.stringify(good).replace('"tracks":{', '"tracks":{"__proto__":[],'),
		unsorted: T([key(1), key(0)]), dupe: T([key(0), key(0)]), neg: T([key(-1), key(1)]), past: T([key(0), key(50)]), nanv: T([key(0, null)]), strv: T([key(0, "5")]),
		badInterp: T([key(0, 0, { outInterp: "wobble" })]), noEase: T([{ t: 0, v: 5 }, { t: 1, v: 20 }]),
		fps0: { ...good, comp: { ...good.comp, fps: 0 } }, len0: { ...good, comp: { ...good.comp, length: 0 } }, lenNeg: { ...good, comp: { ...good.comp, length: -2 } },
		lenHuge: { ...good, comp: { ...good.comp, length: 1e9, workArea: [0, 1e9] } }, fpsHuge: { ...good, comp: { ...good.comp, fps: 1e7 } }, wa: { ...good, comp: { ...good.comp, workArea: [5, 1] } },
		schema9: { ...good, schema: 9 }, bom: "\uFEFF" + JSON.stringify(good), huge: T([key(0, 1e300), key(1, -1e300)]), weapon: { ...good, weapon: "banana" }, marker: { ...good, markers: [{ t: 1 }] }, note5: { ...good, meta: { ...good.meta, note: 5 } }
	};
	const before = (await h.st()).tabs.length;
	for (const [n, x] of Object.entries(cases)) {
		const f = mk(n, x); const raw = fs.readFileSync(f); const t0 = Date.now();
		await open(f); const ms = Date.now() - t0; const msg = await h.modal(); const st = await h.st(); const opened = st.path === f;
		await h.key("Escape"); await h.nap(30); if ((await h.modal()).length) { await h.press(".modal button"); }
		const alive = await h.js("1+1") === 2;
		h.check(`file "${n}": handled`, alive && (opened || msg.length > 0) && raw.equals(fs.readFileSync(f)) && ms < 6000, `${opened ? "OPENS" : "refused"}${st.dirty ? " dirty" : ""} ${ms}ms ${(msg[0] ?? "").replace(bad, "").slice(0, 230).replace(/\n/g, " ")}`);
		if (opened) { await h.key("End"); await h.key("Home"); await h.key(" "); await h.nap(60); await h.key(" "); h.queue.box.push(1); await h.key("Ctrl+w"); await h.until(`!__animator.tabs.list().some(t=>t.path===${JSON.stringify(f)})&&!document.querySelector(".modal")`, 8000); if ((await h.modal()).length) h.note([n, "modal left", await h.modal()]); }
	}
	h.note(["tabs before/after", before, (await h.st()).tabs.length]);
	h.note(["boxes", h.seen.box.slice(-3)]);
};
