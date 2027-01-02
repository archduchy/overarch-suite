// The read-me's features, done with synthetic mouse and keyboard.
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
module.exports = async (h) => {
	const count = async () => h.js(`Object.values(__animator.store.doc.tracks).reduce((n,t)=>n+t.length,0)`);
	const times = async () => h.js(`[...new Set(Object.values(__animator.store.doc.tracks).flat().map(k=>+k.t.toFixed(4)))].sort((a,b)=>a-b)`);
	// pose with a ring
	const arm = await h.js(`__animator.screenOf("Right Arm")`);
	await h.click(...arm);
	let s = await h.st();
	h.check("click on the right arm selects it", s.sel.layer === "RightShoulder", s.sel.layer);
	const ring = await h.js(`(()=>{for(const a of ["X","Y","Z"]){const g=__animator.gizmoHandle(a);if(g)return {a,g}}return null})()`);
	h.note(ring);
	h.check("a ring is on screen", !!ring);
	const start = await h.doc();
	const autoKey = await h.js(`document.querySelector("[data-auto-key],[data-action=auto-key]")?.outerHTML.slice(0,300) ?? null`);
	h.note(["auto key button", autoKey]);
	const at = ring.g.at ?? ring.g;
	const dragRing = async (dx, dy) => { const p = await h.js(`(()=>{const g=__animator.gizmoHandle(${JSON.stringify(ring.a)});return g&&[g.x,g.y]})()`); await h.drag(p, [p[0] + dx, p[1] + dy]); };
	await dragRing(60, 40);
	let d = await h.doc();
	h.check("ring drag changes the arm and is one undo step", JSON.stringify(d) !== JSON.stringify(start) && (await h.st()).undo, { tracks: d.tracks, statics: d.statics });
	await h.key("Ctrl+z");
	d = await h.doc();
	h.check("Ctrl+Z puts it all back", JSON.stringify(d) === JSON.stringify(start) && !(await h.st()).undo);
	await h.key("Ctrl+y");
	const redo1 = await count();
	h.note(["keys after Ctrl+Y", redo1, "statics", (await h.doc()).statics]);
	if ((await h.st()).redo) { await h.key("Ctrl+Shift+z"); h.note("Ctrl+Shift+Z needed for redo: " + (await count())); }
	// second pose, later
	const tx = await h.js(`[__animator.timeline.timeX(1),__animator.timeline.rulerY()]`);
	await h.click(...tx);
	s = await h.st();
	h.check("click on the ruler moves the playhead to 1 s", near(s.time, 1, 0.02), s.time);
	await dragRing(-80, 60);
	h.note(["key times", await times(), "count", await count()]);
	const auto0 = await h.js(`(()=>{const m=[...document.querySelectorAll(".menu-item")].find(e=>/Auto Key/.test(e.textContent));return m?m.innerText:null})()`);
	h.note(["auto key menu", auto0]);
	await h.key("Shift+k");
	const kp = await times();
	h.check("Shift+K keys the whole pose at the playhead", kp.some((t) => near(t, s.time, 1e-3)), kp);
	const n1 = await count();
	await h.shot("features-1");
	// Delete at the playhead
	await h.store(`s.setSelection({keys:[],layer:"RightShoulder",props:[]})`);
	await h.key("Delete");
	h.check("Delete removes the arm's keys at the playhead", await count() < n1, [n1, await count()]);
	await h.key("Ctrl+z");
	h.check("undo brings them back", await count() === n1);
	// key selection through the timeline
	const dia = await h.js(`__animator.timeline.diamondXY("RightShoulder",__animator.store.time) ?? __animator.timeline.rows()`);
	h.note(["diamond", dia]);
	if (typeof dia[0] === "number") {
		await h.click(...dia);
		s = await h.st();
		h.check("click on a key selects it", s.sel.keys.length > 0, s.sel.keys.length);
		await h.key("Ctrl+c"); await h.key("Home"); await h.key("Ctrl+v");
		h.check("Ctrl+C, Home, Ctrl+V pastes at 0", (await times()).includes(0), await times());
		await h.key("Ctrl+z");
		const d2 = await h.js(`__animator.timeline.diamondXY("RightShoulder",1)`);
		await h.click(...d2);
		const before = await count();
		const sel = (await h.st()).sel.keys.length;
		await h.key("Ctrl+x");
		h.check("Ctrl+X removes the selected keys", await count() === before - sel, [before, sel, await count()]);
		await h.store("s.setTime(1.5)");
		await h.key("Ctrl+v");
		h.check("paste after cut puts the same number back", await count() === before && (await times()).some((t) => near(t, 1.5)), [await count(), await times()]);
		s = await h.st();
		h.check("pasted keys are selected", s.sel.keys.length === sel, s.sel.keys.length);
		await h.key("F9");
		const e = await h.js(`Object.values(__animator.store.doc.tracks).flat().filter(k=>Math.abs(k.t-1.5)<1e-6).map(k=>[k.inInterp,k.outInterp,k.in,k.out])[0]`);
		h.check("F9 eases the keys", JSON.stringify(e).includes("bezier"), e);
		await h.key("Alt+ArrowRight");
		h.check("Alt+Right moves keys one frame", (await times()).some((t) => near(t, 1.5 + 1 / 60, 1e-3)), await times());
		const from = await h.js(`(()=>{const t=__animator.store.selection.keys[0].t;return [__animator.timeline.diamondXY("RightShoulder",t),__animator.timeline.timeX(1.8)]})()`);
		await h.drag(from[0], [from[1], from[0][1]]);
		h.check("dragging the diamond moves the keys", (await times()).some((t) => Math.abs(t - 1.8) < 0.05), await times());
	}
	// position handles
	await h.key("Home");
	await h.click(...await h.js(`__animator.screenOf("Head")`));
	await h.key("p");
	h.note(["mode after P", await h.js("__animator.handles()")]);
	await h.press("[data-action=play]"); await h.nap(500);
	let playing = await h.js("[__animator.commands.playing(),__animator.store.time]");
	h.check("Play button runs the time", playing[0] && playing[1] > 0.2, playing);
	await h.key(" ");
	playing = await h.js("[__animator.commands.playing(),__animator.store.time]");
	h.check("Space stops", !playing[0], playing);
	// graph editor
	await h.click(...await h.js(`__animator.screenOf("Right Arm")`));
	await h.key("Shift+F3"); await h.nap(100); await h.press("[data-graph=transition]"); await h.nap(100);
	const g = await h.js(`({mode:__animator.graph.mode(),shown:__animator.graph.shown(),tr:__animator.graph.transition(),a:__animator.graph.transitionXY("out"),b:__animator.graph.transitionXY("in")})`);
	h.note(["graph", g]);
	await h.shot("features-graph");
	if (g.a) {
		const pre = JSON.stringify((await h.doc()).tracks);
		await h.drag(g.a, [g.a[0] + 50, g.a[1] - 10]);
		h.check("dragging a yellow dot changes the ease", JSON.stringify((await h.doc()).tracks) !== pre, await h.js(`__animator.graph.transition()`));
	}
	await h.key("Shift+F3");
	// undo everything, redo everything
	const end = JSON.stringify(await h.doc());
	let u = 0; while ((await h.st()).undo && u < 80) { await h.key("Ctrl+z", 1, { wait: 5 }); u++; }
	const zero = JSON.stringify(await h.doc());
	let r = 0; while ((await h.st()).redo && r < 80) { await h.store("s.redo()"); r++; }
	h.check("undo to the start gives the empty animation", zero === JSON.stringify(start), u);
	h.check("redo to the end gives the same animation", JSON.stringify(await h.doc()) === end, r);
};
