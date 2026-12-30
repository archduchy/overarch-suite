module.exports = async (h) => {
	const { K, B, fresh, attempt, track, select, menu, P } = require("./lib.cjs")(h);
	await attempt("alt", async () => {
		await fresh({}); const y = await h.js("__animator.timeline.rulerY()"), x = await h.js("__animator.timeline.timeX(0.5)");
		await h.drag([x, y], [x + 60, y], { steps: 6, during: async () => { await h.key("Alt"); } }); const open = await h.js(`document.querySelectorAll(".menu-title.open,.menu-title.on,#menubar [aria-expanded=true],#menus [aria-expanded=true]").length`);
		h.check("Alt during a drag opens no menu", open === 0, open); await h.key("Escape");
	});
	await attempt("scrub edge", async () => {
		await fresh({}, { length: 10, workArea: [0, 10] }); for (let i = 0; i < 6; i++) await h.key("="); await h.key("Home"); await h.nap(60);
		const y = await h.js("__animator.timeline.rulerY()"), x = await h.js("__animator.timeline.timeX(0.02)"); const r = await h.js(`document.querySelector(".tl-right canvas").getBoundingClientRect().right`); const seq = []; await h.mouse("mouseMoved", x, y); await h.mouse("mousePressed", x, y, { button: "left" });
		for (const at of [r - 2, r + 24, r + 25, r + 26, r + 27]) { await h.mouse("mouseMoved", at, y, { button: "left", buttons: 1 }); await h.nap(60); seq.push((await h.st()).time); }
		await h.mouse("mouseReleased", r + 27, y, { button: "left" }); h.check("scrubbing past the right edge scrolls gently", seq[4] - seq[0] < 0.2 && seq[4] > seq[0], seq);
	});
	await attempt("solo", async () => {
		await fresh({}); await h.store(`s.apply(d=>({...d,weapon:"sword"}),"w")`); await h.nap(80); await h.press(`[data-solo="Weapon"]`); await h.nap(60); const one = await h.js("__animator.timeline.rows().length");
		await h.store(`s.apply(d=>({...d,weapon:null}),"w")`); await h.nap(80); const n = await h.js("__animator.timeline.rows().length"); h.check("a solo on a row that is gone hides nothing", one >= 1 && n >= 6, [one, n]);
		await h.store("s.undo()"); await h.nap(60); await h.press(`[data-solo="Weapon"]`);
	});
	await attempt("name dialog", async () => {
		await h.key("Ctrl+n"); await h.nap(200); await h.js(`document.querySelector(".modal input").select()`); await h.type("ViaCancel"); await h.key("Tab"); await h.key("Tab"); await h.key("Enter"); await h.nap(300);
		h.check("Enter on Cancel makes no new animation", !h.fs.existsSync(h.path.join(process.env.R6ANIM_DIR, "ViaCancel")), await h.modal());
	});
	await attempt("play drag", async () => {
		await fresh({ [P]: [K(0, 0)] }); await h.store(`s.setTime(0)`); await select("RightShoulder"); await h.key("p"); await h.nap(80); await h.key(" "); await h.nap(100);
		const g = await h.js(`__animator.gizmoHandle("Y")`); await h.mouse("mouseMoved", g.x, g.y); await h.mouse("mousePressed", g.x, g.y, { button: "left" }); await h.nap(500);
		for (let i = 1; i <= 5; i++) await h.mouse("mouseMoved", g.x + g.dx * 8 * i, g.y + g.dy * 8 * i, { button: "left", buttons: 1 });
		await h.mouse("mouseReleased", g.x + g.dx * 40, g.y + g.dy * 40, { button: "left" }); await h.nap(80); const t = (await h.st()).time; const d = await h.doc(); const ks = Object.entries(d.tracks).filter(([k]) => k.includes("slide")).flatMap(([, v]) => v.map((k) => k.t));
		h.check("grabbing a handle while playing edits the frame shown", Object.keys(d.statics).some((k) => k.includes("slide")) || ks.some((x) => x > 0 && Math.abs(x - t) < 1e-6), [t, ks, d.statics]);
	});
	await attempt("close with settings open", async () => {
		const f = await fresh({}); await h.key("Ctrl+k"); await h.nap(200); await h.js(`document.querySelector('[data-comp="length"]').select()`); await h.type("7");
		h.electron.app.on("will-quit", (e) => e.preventDefault()); h.queue.box.push(0, 1, 1, 1, 1, 1, 1, 1); h.win.close(); await h.until?.("false", 900).catch(() => {}); await h.nap(300).catch(() => {});
		h.check("Save on closing keeps what was typed in Composition Settings", JSON.parse(h.fs.readFileSync(f)).comp.length === 7, JSON.parse(h.fs.readFileSync(f)).comp.length);
	});
};
