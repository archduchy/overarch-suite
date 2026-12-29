// Signing out of Windows, restarting or shutting down (0.3.1): Windows asks the window first (query-session-end), and unsaved work is asked about like on closing.
// The event is only played here; tools/look/ending.cjs sends the finished program Windows' own messages.
module.exports = async (h) => {
	const { fresh, attempt, B, K, P } = require("./lib.cjs")(h), tr = { [P]: [K(0, 0, B), K(.5, 30, B)] }, { fs } = h;
	const ends = async () => { const e = { stopped: false, reasons: ["shutdown"], preventDefault() { this.stopped = true; } }; h.win.emit("query-session-end", e); await h.nap(700); return e.stopped; };
	const change = async (n) => { await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:${n}}}),"x")`); await h.nap(200); }, len = (f) => JSON.parse(fs.readFileSync(f, "utf8")).comp.length;
	const asked = async () => (await h.modal()).filter((t) => /Save changes to/.test(t)), press = (b) => h.press(`[data-dialog="message"] [data-message="${b}"]`);
	h.queue.page = true;
	await attempt("nothing unsaved", async () => { await fresh(tr); h.check("nothing unsaved: Windows may go on, without a question", !await ends() && !(await h.modal()).length); });
	await attempt("cancel", async () => {
		const f = await fresh(tr); await change(3); h.check("unsaved work: Windows has to wait", await ends()); let q = await asked(); h.check("and the page asks to save it", q.length === 1, q);
		h.check("Windows asking twice brings one question", await ends() && (await asked()).length === 1); await press("Cancel"); await h.nap(500); const s = await h.st();
		h.check("Cancel: the program and the work stay, the file is as it was", !h.win.isDestroyed() && s.dirty && !(await h.modal()).length && (await h.doc()).comp.length === 3 && len(f) === 2, { dirty: s.dirty, file: len(f) });
		h.check("the next time it asks again", await ends() && (await asked()).length === 1); await press("Cancel"); await h.nap(500);
		h.win.low = true; h.win.raised = []; await ends(); h.check("a minimised window is brought up for the question", h.win.raised.includes("restore") && (await asked()).length === 1, h.win.raised); h.win.low = false; await press("Cancel"); await h.nap(500); await h.key("Ctrl+s"); await h.nap(500);
	});
	await attempt("typed", async () => {
		await fresh(tr); await h.key("Ctrl+k"); await h.nap(300); await h.js(`document.querySelector('[data-comp="length"]').select()`); await h.type("7"); await h.nap(300);
		h.check("something typed in an open dialog counts as unsaved", await ends() && (await asked()).length === 1); await press("Cancel"); await h.nap(500); await h.key("Escape"); await h.nap(500);
	});
	await attempt("two files", async () => {
		const a = await fresh(tr); await change(3); const b = await fresh(tr); await change(4); const c = await fresh(tr); h.electron.app.on("will-quit", (e) => e.preventDefault());
		h.check("two unsaved files behind a saved one: Windows has to wait", await ends()); const one = (await asked())[0]; await press("Save"); await h.nap(900); const two = (await asked())[0]; h.check("each file is asked about by its name", !!one && !!two && one !== two, [one, two]);
		const mid = [len(a), len(b)]; await press("Don't Save").catch(() => { }); await h.nap(900);
		h.check("Save wrote the first, Don't Save left the other, and then the program closes by itself, so that Windows goes on", h.win.isDestroyed() && mid.filter((x) => x > 2).length === 1 && [len(a), len(b)].join() === mid.join() && len(c) === 2, { files: [len(a), len(b), len(c)], gone: h.win.isDestroyed() });
	});
};
