// Autosave: copies are made, go again, and are offered and restored when the page starts anew. The finished program ended by force: tools/look/crash.cjs.
const J = JSON.stringify;
module.exports = async (h) => {
	const R = require("./lib-recovery.cjs")(h), { check, fs, path } = h, { attempt, K, P } = R, tr = { [P]: [K(0, 0), K(.5, 30)] }, read = (f) => fs.readFileSync(f, "utf8");
	await h.js("__animator.studio.recovery.begun");

	await attempt("made", async () => {
		const f = await R.fresh(tr), was = read(f); check("a saved file has no copy", !R.copies().length); await R.edit(3); const t0 = Date.now(); check("a changed one has a copy soon", await R.settled(6000)); h.note(`copy after ${Date.now() - t0} ms`);
		const [c] = R.copies(); check("one copy, whole, with what it is and where it was saved", R.copies().length === 1 && c.about?.kind === "animation" && c.about.path === f && JSON.parse(c.body).comp.length === 3 && Math.abs(c.about.time - Date.now()) < 8000, J([R.copies().map((x) => x.f), c?.about])); check("the owner's file is untouched", read(f) === was && fs.readdirSync(path.dirname(f)).every((x) => !/copy|half/.test(x)));
		await R.edit(4); await R.settled(); await R.edit(5); await R.settled(); await R.edit(6); await R.settled(); check("the two newest are kept", R.copies().length === 2 && R.copies().map((x) => JSON.parse(x.body).comp.length).sort().join() === "5,6", J(R.copies().map((x) => x.f)));
		await h.key("Ctrl+s"); await h.until("!__animator.store.dirty"); await h.nap(300); check("saving takes the copies away, and the empty folder", !R.copies().length && !R.runs().length, J(R.runs()));
		await R.edit(7); await R.settled(); await h.key("Ctrl+z"); await h.nap(200); const d = (await h.st()).dirty; h.note(`undo back to the saved state: dirty ${d}`); await R.settled(); check("there is a copy exactly while there is unsaved work", (R.copies().length > 0) === d);
	});
	await attempt("held", async () => {
		await R.clean(); await R.fresh(tr); await h.mouse("mouseMoved", 500, 300); await h.mouse("mousePressed", 500, 300, { button: "middle" }); await R.edit(3); await h.nap(2600); check("nothing is copied while a mouse button is down", !R.copies().length); await h.mouse("mouseReleased", 500, 300, { button: "middle" }); check("but right after", await R.settled(3000) && R.copies().length === 1);
	});
	await attempt("steady", async () => {
		await R.clean(); await R.fresh(tr); const t0 = Date.now(); let at = 0; for (let i = 0; Date.now() - t0 < 13000 && !at; i++) { await R.edit(2 + i % 50 / 10 + .1); await h.nap(120); if (R.copies().length) at = Date.now() - t0; } check("work that never pauses is copied after 10 seconds", at > 8000 && at < 12500, at);
	});
	await attempt("the window is left", async () => {
		await R.clean(); await R.fresh(tr); const soon = async (what, code) => { await R.edit(3 + Math.random()); await h.nap(100); const n = R.copies().map((c) => c.f).join(), t0 = Date.now(); await h.js(code); let took = 0; for (let i = 0; i < 80 && !took; i++) { if (R.copies().map((c) => c.f).join() !== n) took = Date.now() - t0; else await h.nap(20); } check(`${what}: copied at once, not after 1.5 s`, took > 0 && took < 900, took); };
		await soon("another program comes to the front", `dispatchEvent(new Event("blur")),0`); await h.nap(300);
		await soon("the window is minimised", `(()=>{Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});document.dispatchEvent(new Event("visibilitychange"));delete document.hidden})()`);
	});
	await attempt("closing a tab", async () => {
		await R.clean(); await R.fresh(tr); await R.edit(3); await R.settled(); h.queue.box.push(1); await h.key("Ctrl+w"); await h.nap(700); check("Don't Save for a tab takes its copies away", !R.copies().length, J([R.copies().length, h.seen.box.at(-1)?.buttons]));
	});
	await attempt("restore", async () => {
		await R.clean(); const f = await R.fresh(tr), was = read(f); await R.edit(3.5);
		await R.newScene("Never Saved Room"); if ((await h.st()).path) fs.rmSync((await h.st()).path, { force: true }); await h.press("[data-action=new-box]"); await h.nap(150);
		await R.project("Never Saved Drawing", 300, 200); await h.nap(100); const picture = R.pic("q.png", R.quarters(40, 20)); await R.bring(picture); await R.statics({ "p1.position.x": 77 });
		const all = (await R.docs()).filter((t) => t.dirty); check("three unsaved files, each with a copy", all.length === 3 && await R.settled() && new Set(R.copies().map((c) => c.f.split("-")[0])).size === 3, J([all.length, R.copies().map((c) => c.f)]));
		check("a picture that is in no assets folder is kept too", R.assets().length === 1, J(R.assets())); const runs = R.runs();
		await R.again(); const l = await R.left(); check("the next start offers all three", l.length === 3 && await R.label() === "Restore 3 Files", J([l, await R.label()])); check("with kind and time in AM or PM", l.every((x) => /^(Animation|Scene|2D project), \d{4}-\d\d-\d\d \d{1,2}:\d\d (AM|PM)$/.test(x.says[0])), J(l)); check("and where it was saved", l.some((x) => x.says[1].startsWith(f)) && l.some((x) => /Room[^]*no longer there/.test(x.says[1])), J(l.map((x) => x.says[1])));
		await h.shot("offer"); await h.send("Emulation.setDeviceMetricsOverride", { width: 800, height: 500, deviceScaleFactor: 1, mobile: false }); await h.nap(300);
		const fit = await h.js(`(()=>{const d=document.querySelector('[data-dialog="recovery"]'),b=document.querySelector('[data-recovery="go"]').getBoundingClientRect(),l=d.querySelector(".left-list");return {inside:b.bottom<=d.getBoundingClientRect().bottom&&b.bottom<=innerHeight,one:d.scrollHeight<=d.clientHeight+1,list:l.scrollHeight>l.clientHeight,tall:l.clientHeight}})()`); check("in the smallest window only the list scrolls, the buttons stay in sight", fit.inside && fit.one && fit.tall > 60, J(fit)); await h.shot("offer-small"); await h.send("Emulation.clearDeviceMetricsOverride", {}); await h.nap(200);
		check("nothing is taken away before an answer", J(R.runs()) === J(runs)); fs.rmSync(picture); await R.go(); const back = await R.docs(), bare = (d) => ({ ...d, schema: 0, meta: { ...d.meta, modified: 0, ownerEdited: 0 } });
		check("all three are open again, unsaved", back.filter((t) => t.dirty).length === 3 && back.length === 3, J(back.map((t) => [t.path, t.dirty, t.doc.meta.name])));
		for (const a of all) { const b = back.find((x) => x.doc.meta.name === a.doc.meta.name), d = b ? R.differs(bare(a.doc), bare(b.doc)) : "not there"; check(`${a.doc.meta.name} is exactly as it was`, d === null, d); }
		check("the one from a file is tied to that file, which is untouched", back.find((b) => b.doc.comp.length === 3.5)?.path === f && read(f) === was); check("the scene was never saved, the project was", back.filter((b) => b.path === null).length === 1 && back.find((b) => b.doc.stage).path.endsWith("Never Saved Drawing.r6draw"), J(back.map((b) => b.path)));
		check("the old copies are gone, the new run has its own", R.runs().length === 1 && R.runs()[0] !== runs[0] && new Set(R.copies().map((c) => c.f.split("-")[0])).size === 3, J([runs, R.runs()]));
		const d = back.find((b) => b.doc.stage); await h.js(`__animator.tabs.switchTo(${d.id})`); await h.nap(600); check("the picture is seen again", !(await h.js(`document.body.innerText`)).includes("picture file is missing") && R.assets().length === 1);
		h.queue.save.push(path.join(R.dir, "Back", "Back.r6draw")); fs.mkdirSync(path.join(R.dir, "Back"), { recursive: true }); await h.key("Ctrl+Shift+s"); await h.until("!__animator.store.dirty", 6000); await h.nap(400); check("and is saved beside the file", fs.existsSync(path.join(R.dir, "Back", "Back.r6draw")) && fs.readdirSync(path.join(R.dir, "Back", "assets")).length === 1); check("then its copy goes", !R.assets().length, J(R.assets()));
	});
	await attempt("model", async () => {
		await R.clean(); await R.newScene("Model Room"); const f = R.file("chain.glb", R.M.chain()); const no = await R.tryBring(f); if (no) throw new Error(no);
		await h.store(`s.apply(d=>({...d,statics:{...d.statics,"m1.position.x":5}}),"x")`); await R.settled(); const p = (await h.st()).path; check("a model in no assets folder is kept", R.assets().length === (p && fs.existsSync(path.join(path.dirname(p), "assets")) ? 0 : 1), J([p, R.assets()]));
		await R.again(); await R.go(); check("and is drawn again after a restart", await h.until(`!!__animator.partCF("m1_b1")`, 8000) && (await h.doc()).statics["m1.position.x"] === 5, J(await h.js(`__animator.partCF("m1_b1")??null`)));
	});
	await attempt("choices", async () => {
		await R.clean(); for (const [n, l] of [["One", 3], ["Two", 4], ["Three", 5]]) { await R.fresh(tr, {}, {}); await h.store(`s.apply(d=>({...d,meta:{...d.meta,name:${J(n)}},comp:{...d.comp,length:${l}}}),"x")`); } await R.settled(); const names = (await R.docs()).filter((t) => t.dirty).length; await R.again(); const l = await R.left(); check("three to choose from", names === 3 && l.length === 3, J(l.map((x) => x.name)));
		await h.key("Escape"); await h.nap(300); check("Escape is Later: nothing opens, nothing is lost", !(await R.left()).length && (await R.docs()).every((t) => !t.dirty) && R.copies().length >= 3); await R.again(); const m = await R.left(); check("and they are offered again", m.length === 3);
		await R.pick(m[0].name, "Delete"); check("the button says what it will do", await R.label() === "Restore 2 Files, Delete 1 File", await R.label()); const goes = () => h.js(`document.querySelector('[data-recovery="gone"]')?.textContent??null`); check("and the window names what is deleted", await goes() === `Deleted for good: ${m[0].name}.`, await goes()); for (const x of m) await R.pick(x.name, "Delete"); check("all three are named", await goes() === `Deleted for good: ${m.map((x) => x.name).join(", ")}.`, await goes()); check("throwing all away is red", await R.label() === "Delete 3 Files" && await h.js(`document.querySelector('[data-recovery="go"]').classList.contains("danger")`)); await R.pick(m[1].name, "Restore"); check("one back", await R.label() === "Restore 1 File, Delete 2 Files", await R.label()); await R.go();
		const d = (await R.docs()).filter((t) => t.dirty); check("only the wanted one is open", d.length === 1, J(d.map((t) => t.doc.comp.length))); await R.settled(); await R.again(); check("and only it is left", (await R.left()).length === 1, J(await R.left())); for (const x of await R.left()) await R.pick(x.name, "Delete"); await h.nap(300); await h.press('.modal [data-message="Delete"]'); await h.nap(600); check("then nothing", !R.copies().length); await R.again(); check("and a start without left-overs asks nothing", await R.label() === null);
	});
	await attempt("the file meanwhile", async () => {
		await R.clean(); const saved = await R.fresh(tr); await R.edit(3); await R.settled(); const gone = await R.fresh(tr); await R.edit(4); await R.settled(); const same = await R.fresh(tr); await R.edit(5); await R.settled();
		const s = R.copies().find((c) => c.about.path === same); fs.writeFileSync(same, s.body); fs.rmSync(gone); await h.nap(50); const j = JSON.parse(read(saved)); j.comp.length = 9; fs.writeFileSync(saved, J(j)); const late = new Date(Date.now() + 5000); fs.utimesSync(saved, late, late); const now = read(saved);
		await R.again(); const l = await R.left(); check("work that is in the file already is not offered", l.length === 2, J(l)); check("it says that the file was saved later, or is gone", l.some((x) => /saved later than this/.test(x.says[1])) && l.some((x) => /no longer there/.test(x.says[1])), J(l.map((x) => x.says[1]))); await R.go();
		const d = (await R.docs()).filter((t) => t.dirty); check("both open as new files, so that nothing is saved over", d.length === 2 && d.every((t) => t.path === null) && read(saved) === now && !fs.existsSync(gone), J(d.map((t) => t.path)));
	});
	await attempt("signing out", async () => {
		await R.clean(); await R.fresh(tr); await R.edit(3); await R.fresh(tr); await R.edit(4); h.queue.page = true; const e = { preventDefault() { } }, t0 = Date.now(); h.win.emit("query-session-end", e); for (let i = 0; i < 100 && R.copies().length < 2; i++) await h.nap(10); const ms = Date.now() - t0; check("when Windows signs out, everything is copied at once", R.copies().length === 2 && ms < 1000, ms); await h.until(`!!document.querySelector('[data-dialog="message"]')`); await h.press('[data-dialog="message"] [data-message="Cancel"]'); await h.nap(300); h.queue.page = false; check("the copies stay when the window stays", R.copies().length === 2);
	});
	await attempt("closing", async () => {
		await R.clean(); await R.fresh(tr); await R.edit(3); await R.fresh(tr); await R.edit(4); await R.settled(); h.electron.app.on("will-quit", (e) => e.preventDefault()); h.queue.box.push(1, 2); h.win.close(); await h.nap(2000); check("Don't Save for one and Cancel for the next: both are still kept", R.copies().length === 2 && !h.win.isDestroyed(), J([R.copies().length, h.seen.box.slice(-2)])); h.queue.box.push(1, 1); h.win.close(); await h.nap(2500); check("when every question is answered the window closes and nothing is left", h.win.isDestroyed() && !R.runs().length && !R.assets().length, J([h.win.isDestroyed(), R.runs(), R.assets()]));
	});
};
