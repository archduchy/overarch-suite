// The review's findings, ghosts with a weapon, a clash in the shortcuts file, and the new name.
module.exports = async (h) => {
	const { K, P, fresh, attempt, select } = require("./lib.cjs")(h); const { fs, path } = h; const root = process.env.R6ANIM_DIR; const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
	const J = async (tool, a) => { const r = await h.mcp(tool, a); let v = null; try { v = JSON.parse(r.text); } catch { } return { err: r.isError ? r.text.slice(0, 2000) : null, v }; };
	await attempt("undo after save as", async () => {
		const m = (await J("new_animation", { name: "Walk" })).v.path, t = (await J("new_take", { of: m })).v.path, as = path.join(path.dirname(m), "Walk v2.r6anim"); h.queue.open.push(t); await h.key("Ctrl+o"); await h.nap(300);
		await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"n"}}),"note")`); h.queue.save.push(as); await h.key("Ctrl+Shift+s"); await h.nap(400); await h.key("Ctrl+z"); await h.key("Ctrl+s"); await h.nap(400);
		const a = read(as).meta; h.check("undo after Save As does not bring the take mark back", a.takeOf === null && a.take === null && a.name === "Walk v2" && a.note !== "n", a);
	});
	await attempt("drag back", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); const g = "globalThis.__g={}"; await h.js(g + ";1");
		const before = (await h.st()).dirty; await h.store("const d=s.doc;globalThis.__d=d;s.apply(x=>({...x,markers:[{t:1,name:'a',duration:0}]}),'x',__g);s.apply(()=>__d,'x',__g)"); const mid = (await h.st()).dirty;
		await h.store("s.apply(x=>({...x,markers:[{t:1,name:'a',duration:0}]}),'x')"); await h.store("s.apply(x=>({...x,markers:[]}),'y',__g);s.apply(x=>({...x,markers:[{t:1,name:'a',duration:0}]}),'y',__g)"); const end = (await h.st()).dirty;
		h.check("a drag back to its start leaves a saved file saved", !before && !mid, [before, mid]); h.check("and an unsaved one unsaved", end === true, end); await h.store("s.undo()");
	});
	await attempt("near twin", async () => {
		const there = (p) => fs.existsSync(path.dirname(p)) && fs.readdirSync(path.dirname(p)).includes(path.basename(p));
		const m = (await J("new_animation", { name: "Twin" })).v.path, near = path.join(path.dirname(m), "Twin .r6anim"), far = path.join(root, "Twin2", "Twin2 .r6anim");
		const r = await J("new_animation", { name: "Twin2", path: far }); h.check("Claude: a file name with a space at its end is not made", !there(far), [r.err, r.v?.path]);
		// a guard, passes on the untouched app too: Save As may write such a name (the owner chose it), Claude's tools leave it alone
		fs.copyFileSync(m, near); const was = fs.readFileSync(near, "utf8"), q = await J("edit_animation", { path: near, ops: [{ op: "note", text: "x" }] });
		h.check("Claude: a file with a space at the end of its name is refused and not changed", !!q.err && /^refused/.test(q.err) && fs.readFileSync(near, "utf8") === was, q.err);
	});
	await attempt("typed dialog", async () => {
		const other = (await J("new_animation", { name: "Asked" })).v.path; await fresh({ [P]: [K(0, 0), K(1, 40)] }); const mine = (await h.st()).path; const title = (p) => h.until(`__animator.file.path()===${JSON.stringify(p)}`, 4000);
		await h.store(`s.apply(d=>({...d,markers:[{t:0.2,name:"hit",note:"",length:0}]}),"m")`); await h.nap(150); const xy = await h.js("__animator.timeline.markerXY(0)"); const box = `document.querySelector('[data-dialog="marker"] textarea')`;
		const dialog = async () => { await h.click(xy[0], xy[1], { count: 2 }); await h.until(`!!${box}`, 4000); };
		await dialog(); await h.js(`${box}.focus()`); await h.type("typed note"); await J("open_in_app", { path: other }); await h.nap(500);
		const held = [await h.js(`${box}?.value??null`), (await h.st()).path === mine]; if (held[0] !== null) await h.press('[data-marker="ok"]'); const went = await title(other); const id = `__animator.tabs.list().find(t=>t.path===${JSON.stringify(mine)}).id`;
		await h.js(`__animator.tabs.switchTo(${id})`); await h.nap(200); const note = (await h.doc()).markers[0]?.note;
		h.check("a note typed in the Marker dialog is not lost when Claude opens a file", held[0] === "typed note" && held[1] && note === "typed note", [held, note]); h.check("and that file opens once the dialog is done", went && held[1], went);
		await dialog(); await J("open_in_app", { path: other }); h.check("a dialog with nothing typed holds nothing up (guard)", await title(other)); await h.js(`__animator.tabs.switchTo(${id})`); await h.nap(200);
	});
	await attempt("ghost", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 60)] }); await h.store(`s.apply(d=>({...d,weapon:"sword"}),"w");s.setTime(0.5)`); await h.nap(200);
		const toggle = () => h.js(`[...document.querySelectorAll(".menu-item")].find(e=>e.textContent.includes("Onion Skin")&&!e.textContent.includes("Settings")).click()`); await toggle(); await h.nap(600);
		const g = await h.js(`["Weapon","Right Arm"].map(p=>["before","after"].map(s=>!!__animator.onionGhost(s,1,p)))`); h.check("ghosts show the weapon", g[0][0] && g[0][1], g); await h.shot("ghost-weapon"); await toggle();
	});
	await attempt("keys clash", async () => {
		const km = path.join(h.electron.app.getPath("userData"), "keymap.json"); const f = read(km); f.play = "M"; f.addMarker = "M"; fs.writeFileSync(km, JSON.stringify(f, null, 2));
		const open = async () => { await h.press('.menu-title[data-menu="Edit"]'); await h.press('.menu-item[data-command="keyboardShortcuts"]'); }; const save = async () => { await h.press('[data-hotkeys="save"]'); await h.nap(400); return h.js(`document.querySelector('[data-hotkeys="error"]')?.textContent ?? "(closed)"`); };
		await open(); await h.press('[data-hotkey-row="revealSlide"] [data-hotkey-clear]'); await save(); if (!(await h.modal()).length) await open();
		await h.press('[data-hotkey-row="revealRotation"] [data-hotkey-set]'); await h.key("m"); await h.nap(600); await h.press("[data-hotkey-replace]"); const r = await save(); const g = read(km);
		h.check("a clash that never ran does not block the shortcuts dialog", r === "(closed)" && g.revealRotation === "M", [r, g.play, g.addMarker, g.revealRotation]); await h.key("Escape");
	});
	await attempt("name", async () => {
		const s = await J("status", {}); const all = await h.js("document.title+' '+document.body.innerText"); h.check("the window says Armature", /Armature$/.test(await h.js("document.title")) && !/R6 Animator/i.test(all.replace(/r6-animator/g, "")), [await h.js("document.title"), s.v?.app]);
	});
};
