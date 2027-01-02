// Files dropped on the window (main/dropped.cjs, studio/dropped.js), as Chromium brings them: animations and scenes, models, pictures, series, and everything that has to stay out.
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), { attempt, dir } = D, { fs, path } = h, J = JSON.stringify, base = await h.doc(), out = path.join(dir, "..", "dropped"); fs.mkdirSync(out, { recursive: true });
	await h.js("__animator.studio.session.begun");
	const body = (name, o = {}) => J({ ...base, schema: 2, meta: { ...base.meta, name }, ...o }), put = (name, b) => { const f = path.join(out, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); return f; };
	const ev = (type, files, x = 500, y = 350) => h.send("Input.dispatchDragEvent", { type, x, y, data: { items: [], files, dragOperationsMask: 1 } });
	const drop = async (...files) => { await ev("dragEnter", files); await ev("dragOver", files); await ev("drop", files); await h.nap(350); };
	const tabs = async () => (await h.st()).tabs.map((t) => t.path && path.basename(t.path)), said = async () => (await h.modal()).join("\n"), shut = async () => { await h.key("Escape"); await h.nap(200); }, box = (ms = 8000) => h.until(`!!document.querySelector(".modal")`, ms), layers = () => h.js("(__animator.store.doc.layers??[]).length");
	const effect = async (files) => { await h.js(`(window.__fx=null,window.__see??=(addEventListener("dragover",e=>{window.__fx=e.dataTransfer.dropEffect}),1))`); await ev("dragEnter", files); await ev("dragOver", files); await h.nap(60); const v = await h.js("window.__fx"); await ev("dragCancel", files); return v; };

	await attempt("animations", async () => {
		const a = put("Kick.r6anim", body("Kick")), b = put("Spin.r6anim", body("Spin")), was = fs.readFileSync(a, "utf8"); h.check("the pointer says that it can be dropped", await effect([a]) === "copy", await effect([a]));
		await drop(a, b); await h.until(`__animator.tabs.list().filter(t=>t.path).length===2`, 6000); const t = await tabs(); h.check("two animations open in two tabs", t.includes("Kick.r6anim") && t.includes("Spin.r6anim") && !(await said()), [t, await said()]);
		await drop(a); h.check("one that is open is only shown", (await tabs()).length === t.length && path.basename((await h.st()).path) === "Kick.r6anim", await tabs()); h.check("the file stays as it was", fs.readFileSync(a, "utf8") === was);
		await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:3}}),"x")`); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 5000); h.check("and can be saved again, as after Open", JSON.parse(fs.readFileSync(a, "utf8")).comp.length === 3);
		h.check("it is on the recent list", (await h.js("files.recent()")).some((p) => p === a));
	});
	await attempt("refused", async () => {
		const n = (await tabs()).length, one = async (what, f, want) => { await drop(...[].concat(f)); const got = await box(4000); const s = await said(); h.check(what, got && want.test(s) && (await tabs()).length === n, s); await shut(); };
		fs.mkdirSync(path.join(out, "Folder.r6anim"), { recursive: true }); await one("a folder", path.join(out, "Folder.r6anim"), /Folder\.r6anim\n"Folder\.r6anim" is empty\. Of a folder Armature takes only the sounds: open it and drop its other files themselves\./);
		const on = path.join(out, "On"); fs.symlinkSync(path.join(out, "Folder.r6anim"), on, "junction"); await one("a link to a folder", on, /On\nIt is a link to a folder\. Links are not followed: drop the folder itself\./); fs.rmSync(on, { force: true, recursive: true });
		await one("a wrong kind, in one sentence", put("notes.txt", "hello"), /notes\.txt\nArmature takes animations/); await one("a program", put("x.exe", "MZ"), /Armature takes/); await one("a shortcut", put("Kick.r6anim.lnk", "L"), /It is a shortcut/);
		await one("a damaged animation", put("Bad.r6anim", "{nope"), /Bad\.r6anim is damaged and can't be read\./); await one("a scene's name on an animation of another kind", put("Odd.r6scene", "[]"), /Odd\.r6scene is damaged and can't be read\./); await one("an empty file", put("Empty.r6anim", ""), /Empty\.r6anim is damaged and can't be read\./);
		const big = put("Big.r6anim", ""); fs.truncateSync(big, 60 * 1048576); await one("one that is too large", big, /60 MB, which is too large/); fs.rmSync(big);
		await one("a picture on an animation", D.pic("a.png", D.quarters(8, 8)), /a\.png\nPictures go into a 2D project/);
		let link = path.join(out, "Link.r6anim"), says = /It is a link to another place/; try { fs.symlinkSync(path.join(out, "Kick.r6anim"), link, "file"); } catch { fs.symlinkSync(path.join(out, "Folder.r6anim"), link, "junction"); says = /It is a link to a folder/; h.check("a link to a file can be made (Windows developer mode)", false); } await one("a link", link, says); fs.rmSync(link, { force: true, recursive: true });
		await one("several at once: one window", [put("n1.txt", "a"), put("n2.txt", "a")], /n1\.txt[^]*n2\.txt/);
		const good = put("Fine.r6anim", body("Fine")); await drop(put("n3.txt", "a"), good); await box(); h.check("a good one among them opens all the same", /n3\.txt/.test(await said()) && !/Fine/.test(await said()) && (await tabs()).includes("Fine.r6anim"), [await said(), await tabs()]); await shut();
		const url = await h.js("location.href"); h.check("the window never went to a dropped file", /index\.html/.test(url), url.slice(-40));
	});
	await attempt("made up by the page", async () => {
		const r = await h.js(`dropped.look([new File(["{}"],"C:\\\\Windows\\\\win.ini.r6anim")])`); h.check("a file without a place on this PC", r.items.length === 1 && /not a file on this PC/.test(r.items[0].why), r);
		const no = (code) => h.js(`${code}.then(()=>"done",e=>e.message)`); h.check("a path instead of a file gives nothing", /not a file on this PC/.test((await h.js(`dropped.look(["C:\\\\Windows\\\\win.ini"])`)).items[0].why)); h.check("numbers that aren't waiting", /no longer waiting/.test(await no("dropped.doc(99,0)")) && /no longer waiting/.test(await no("dropped.model(1,-1)")) && /no longer waiting/.test(await no("dropped.pictures(99)")));
		const { lookAt } = require(path.join(process.env.R6T_APP, "out/main/dropped.cjs")); for (const p of ["\\\\.\\PhysicalDrive0", "\\\\?\\C:\\x.r6anim", "\\\\.\\pipe\\x.r6anim", "C:\\a.r6anim:hidden", "a.r6anim", "C:\\a\0.r6anim"]) h.check(`never touched: ${J(p)}`, /not an ordinary file/.test((await lookAt(p)).why), await lookAt(p));
	});
	await attempt("changed between the look and the reading", async () => {
		const f = put("Swap.r6anim", body("Swap")), n = (await tabs()).length, fp = fs.promises, open = fp.open; fp.open = async (p, ...a) => { if (String(p) === f) { fp.open = open; fs.writeFileSync(f, body("Another", { comp: { ...base.comp, length: 9 } })); } return open.call(fp, p, ...a); };
		try { await drop(f); await box(); } finally { fp.open = open; } h.check("an animation: said, and not opened", /It was changed while it was being read/.test(await said()) && (await tabs()).length === n, await said()); await shut();
		await D.newScene("Swap Room"); const m = D.file("swap.glb", D.M.chain()), l = await layers(), sync = fs.openSync; fs.openSync = (p, ...a) => { if (String(p) === m) { fs.openSync = sync; fs.writeFileSync(m, Buffer.concat([D.M.chain(), Buffer.alloc(8)])); } return sync(p, ...a); };
		try { await drop(m); await box(); } finally { fs.openSync = sync; } h.check("a model: said, and not taken in", /changed while it was being read/.test(await said()) && await layers() === l, await said()); await shut();
	});
	await attempt("a drive that doesn't answer", async () => {
		const fp = fs.promises, real = fp.lstat; let asked = 0, wake; const never = new Promise((r) => { wake = r; }); fp.lstat = (p, ...a) => String(p).startsWith("\\\\nowhere\\") ? (asked++, never) : real.call(fp, p, ...a);
		try {
			const { lookAt } = require(path.join(process.env.R6T_APP, "out/main/dropped.cjs")), t = Date.now(), all = await Promise.all([1, 2].map((i) => lookAt(`\\\\nowhere\\share\\f${i}.r6anim`))); h.check("given up after 4 seconds, in one sentence", all.every((x) => /doesn't answer/.test(x.why)) && Date.now() - t < 7000, [all, Date.now() - t]);
			const t2 = Date.now(), again = await lookAt("\\\\nowhere\\share\\f3.r6anim"); h.check("and not asked again meanwhile", again.slow && Date.now() - t2 < 500 && asked === 2, [again, asked]); wake(null); await h.nap(50);
		} finally { fp.lstat = real; }
	});
	await attempt("models", async () => {
		await D.newScene("Drop Room"); const a = D.file("chain.glb", D.M.chain()), n = await layers(); await drop(a); await h.until(`__animator.store.doc.layers.length>${n}`, 20000); h.check("a model on a scene is imported, in one step", await layers() === n + 1 && !(await said()), [await layers(), await said()]);
		await h.key("Ctrl+z"); await h.nap(150); h.check("which one undo takes back", await layers() === n); await drop(D.file("bad.glb", Buffer.from("glTF nonsense"))); await box(); h.check("a damaged one is refused in one sentence", /bad\.glb|model/i.test(await said()) && await layers() === n, await said()); await shut();
		await drop(a, D.file("second.glb", D.M.chain())); await h.until(`__animator.store.doc.layers.length>=${n + 2}`, 20000); h.check("two models at once", await layers() === n + 2, await layers());
	});
	await attempt("pictures and series", async () => {
		await D.project("Drop Stage", 200, 100); const a = D.pic("one.png", D.quarters(40, 20)), b = D.pic("two.png", D.quarters(20, 20)); let n = await layers(); await drop(a); await h.until(`__animator.store.doc.layers.length>${n}`, 15000); h.check("a picture on a stage", await layers() === n + 1 && !(await said()), await said());
		await drop(b, D.pic("fake.png", Buffer.from("not a picture"))); await box(); h.check("a file that only says it is a picture stays out, the other comes in", /fake\nThis is not a PNG/.test(await said()) && await layers() === n + 2, [await said(), await layers()]); await shut();
		const set = [1, 2, 3, 10].map((i) => D.pic(`run/walk_${i}.png`, D.quarters(30, 30))); D.pic("run/walk_4.png", D.quarters(30, 30)); n = await layers(); await drop(...set); await box(); h.check("numbered pictures: asks what they are", /These 4 pictures are numbered/.test(await said()), await said());
		await h.press(".modal button", "Frames of One Drawing"); await h.until(`!!document.querySelector('[data-dialog="series"]')`, 20000); await h.nap(500); const s = await said(); h.check("the window of Import Series, with the four that were dropped and no other", /^4 pictures, 30 × 30$/m.test(s) && /^Numbers 4, 5, 6, 7, 8, 9 are missing/m.test(s), s); await shut(); h.check("Cancel there changes nothing", await layers() === n);
		await drop(...set); await box(); await h.press(".modal button", "Separate Pictures"); await h.until(`__animator.store.doc.layers.length>=${n + 4}`, 20000); h.check("or as four pictures", await layers() === n + 4, await layers()); await h.nap(200); if (await said()) await shut();
		await drop(...set); await box(); await h.press(".modal button", "Cancel"); await h.nap(200); h.check("or not at all", await layers() === n + 4);
	});
	await attempt("while something is open", async () => {
		const f = put("Later.r6anim", body("Later")), n = (await tabs()).length; await h.key("Ctrl+Alt+n"); await box(); h.check("the pointer says no", await effect([f]) === "none"); await drop(f); h.check("a dialog: nothing happens", (await tabs()).length === n && (await h.modal()).length === 1, [await tabs(), await h.modal()]); await shut();
		await drop(f); await h.until(`__animator.tabs.list().some(t=>/Later/.test(t.path??""))`, 5000); h.check("and afterwards it works again", (await tabs()).includes("Later.r6anim"));
	});
};
