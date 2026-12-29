// File > Export… from a 2D project: the stage at its own size, point for point, in every kind of file.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), X = require("./lib-export.cjs")(h), { check, fs, path } = h, { attempt, R, G, Y, U, like } = D, f = (n) => path.join(X.out, n);
	const at = (p, x, y) => [...p.b.subarray((y * p.w + x) * 4, (y * p.w + x) * 4 + 4)], hold = (t, v) => D.K(t, v, { inInterp: "hold", outInterp: "hold", continuous: false });
	const series = async (name, o) => { const d = f(name); fs.mkdirSync(d); const m = await X.make({ kind: "series", ...o }, d); const all = []; const walk = (q) => fs.readdirSync(q, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(path.join(q, e.name)) : all.push(path.join(q, e.name))); walk(d); return { m, l: all.sort() }; };
	await D.project("Show", 200, 100); await D.bring(D.pic("quarters.png", D.quarters(40, 20))); await D.bring(D.pic("dot.png", D.plain(10, 10, R)));
	await h.store(`s.apply(d=>({...d,comp:{fps:10,length:1,loop:false,workArea:[0,1]},tracks:{"p2.position.x":[${J(hold(0, 20))},${J(hold(.5, 180))}]},statics:{...d.statics,"p1.position.x":100,"p1.position.y":50,"p2.position.y":10}}),"k")`);
	await attempt("window", async () => {
		await X.open(); check("the size of the stage is offered, and taken by itself", await X.get("size") === "stage" && /200 × 100/.test(await h.js(`document.querySelector('[data-export="size"]').selectedOptions[0].textContent`)), await X.get("size"));
		check("no camera, shadow or grid to choose", J([await X.get("view"), await X.get("shadow"), await X.get("grid")]) === J([null, null, null]), J([await X.get("view"), await X.get("shadow"), await X.get("grid")])); await h.shot("export-dark"); await h.key("Escape"); await h.nap(200);
		check("closing it leaves the stage as it was", like((await D.seen([82, 42]))[0], R, 0));
	});
	await attempt("series", async () => {
		const { m, l } = await series("one", { size: "stage", rate: "own", back: "none" }); check("a series has a picture for every moment", l.length === 11 && /11 pictures/.test(m), J([m, l.length])); const p = X.image(l[0]), q = X.image(l[5]);
		check("at the size of the stage", p.w === 200 && p.h === 100, J([p.w, p.h])); check("every quarter on its own pixels, to the edge", J([[80, 40], [99, 49], [100, 40], [119, 49], [80, 50], [99, 59], [100, 50], [119, 59]].map((a) => at(p, ...a))) === J([R, R, G, G, U, U, Y, Y])); check("see-through where nothing is", J([[79, 50], [120, 50], [100, 39], [0, 0], [199, 99]].map((a) => at(p, ...a)[3])) === "[0,0,0,0,0]", J(at(p, 79, 50)));
		check("what moves is where its keys say", at(p, 20, 10)[3] === 255 && at(p, 180, 10)[3] === 0 && at(q, 180, 10)[3] === 255 && at(q, 20, 10)[3] === 0);
		await D.statics({ "p1.opacity": 50 }); const h1 = await series("half", { size: "stage", rate: "own", back: "none" }), a = at(X.image(h1.l[0]), 85, 45); check("half see-through stays half see-through, its colour as it was", Math.abs(a[3] - 128) <= 1 && Math.abs(a[0] - a[3]) <= 1 && a[1] === 0, J(a)); /* nativeImage gives colours times see-through */ await h.key("Ctrl+z");
	});
	await attempt("background", async () => {
		await h.press("[data-action=stage-settings]"); await h.nap(200); await D.fill("stage", { back: "own", colour: "#336699" }); await h.press('[data-dialog="stage"] [data-flat="ok"]'); await h.nap(150);
		const g = f("wide.png"), m = await X.make({ kind: "sheet", size: "own", w: "300", h: "100", rate: "own", columns: "4", back: "scene" }, g).catch(async (e) => { await h.key("Escape"); return String(e); }), backs = await (async () => { await X.open(); const v = await h.js(`[...document.querySelector('[data-export="back"]').options].map(o=>[o.value,o.textContent])`); await h.key("Escape"); await h.nap(150); return v; })(); h.note([m, backs]);
		const v = backs.find(([, t]) => /Project/.test(t))[0]; await X.make({ kind: "sheet", size: "own", w: "300", h: "150", rate: "own", columns: "4", back: v }, f("wide2.png")); const p = X.part(X.image(f("wide2.png")), 0, 0, 300, 150); check("its own background fills the picture", J(at(p, 1, 1)) === J([51, 102, 153, 255]) && J(at(p, 150, 20)) === J([51, 102, 153, 255]), J([at(p, 1, 1)]));
		check("made larger, everything grows about the middle", like(at(p, 130, 65), R) && like(at(p, 170, 85), Y) && like(at(p, 117, 75), [51, 102, 153]) && like(at(p, 30, 15), R), J([at(p, 130, 65), at(p, 30, 15)]));
		await X.make({ kind: "sheet", size: "own", w: "100", h: "100", rate: "own", columns: "4", back: v }, f("tall.png")); const t = X.part(X.image(f("tall.png")), 0, 0, 100, 100); check("another shape shows the whole stage", like(at(t, 45, 47), R) && like(at(t, 10, 30), R, 40), J([at(t, 45, 47), at(t, 10, 30), at(t, 50, 5)]));
	});
	await attempt("video", async () => {
		for (const k of ["mp4", "webm"]) { const m = await X.make({ kind: k, size: "stage", rate: "own" }, f("Show." + k)); check(`${k}: made`, /Exported/.test(m), m); if (X.has) { const p = X.probe(f("Show." + k)), l = X.pictures(f("Show." + k), 200, 100), red = (b, x, y) => { const i = (y * 200 + x) * 3; return b[i] > 150 && b[i + 1] < 110; }; check(`${k}: the right pictures at the right moments`, p.w === 200 && p.h === 100 && p.err === "" && l.length === 11 && red(l[2], 20, 10) && !red(l[2], 180, 10) && red(l[7], 180, 10) && !red(l[7], 20, 10), J([p, l.length])); } }
	});
	await attempt("odd", async () => {
		await h.press("[data-action=stage-settings]"); await h.nap(200); await D.fill("stage", { size: "own", w: "201", h: "101" }); await h.press('[data-dialog="stage"] [data-flat="ok"]'); await h.nap(150); check("the stage can change its size later", J([(await h.doc()).stage.width, (await h.doc()).stage.height]) === "[201,101]");
		await X.open(); await X.set({ kind: "mp4", size: "stage" }); const s = await X.says(); await h.key("Escape"); await h.nap(150); const m = await X.make({ kind: "mp4", size: "stage", rate: "own" }, f("Odd.mp4")); check("an odd size makes a video all the same", /Exported/.test(m), J([s, m])); if (X.has && fs.existsSync(f("Odd.mp4"))) { const p = X.probe(f("Odd.mp4")); check("with an even number of points", p.w % 2 === 0 && p.h % 2 === 0 && p.frames === 11, J(p)); }
		await h.key("Ctrl+z");
	});
	await attempt("hidden and missing", async () => {
		await h.press('[data-eye="p1"]'); await h.store(`s.apply(d=>({...d,layers:[...d.layers,{id:"p3",kind:"picture",name:"Gone",parent:null,asset:"${"ab".repeat(32)}",w:50,h:50,visible:true,locked:false}],statics:{...d.statics,"p3.position.x":100,"p3.position.y":50}}),"k")`); await h.nap(300);
		check("a missing one is a grey box on the stage", !like((await D.seen([80, 70]))[0], [51, 102, 153])); await X.open(); await h.until(`/Gone/.test(document.querySelector('[data-dialog="export"] .export-says').textContent)`, 4000); check("the window names what will be left out", /Gone/.test(await X.says()), await X.says()); await h.key("Escape"); await h.nap(150);
		const { l } = await series("rest", { size: "stage", rate: "own", back: "none" }), p = X.image(l[0]); check("hidden and missing pictures are not in it", at(p, 85, 45)[3] === 0 && at(p, 80, 70)[3] === 0 && at(p, 20, 10)[3] === 255, J([at(p, 85, 45), at(p, 80, 70), at(p, 20, 10)]));
	});
	await attempt("beside", async () => {
		await D.newScene("Room"); await X.open(); check("a scene's export has its own choices again", await X.get("view") !== null && await X.get("size") !== "stage" && !(await h.js(`[...document.querySelector('[data-export="size"]').options].some(o=>o.value==="stage")`)), J([await X.get("view"), await X.get("size")])); await h.key("Escape");
	});
	await attempt("pictures that are let go meanwhile", async () => { // 0.6.2, after the review: Claude may change a project, or its tab may be closed, while it is exported
		await D.project("Held", 80, 60); await D.bring(D.pic("held.png", D.quarters(40, 30))); const r = await h.js(`(async()=>{const F=await import(new URL("studio/flat-pictures.js",location.href)),d=__animator.store.doc,id=F.assetsOf(d)[0],go=F.hold(d);__animator.store.apply(x=>({...x,layers:[]}),"away");F.settled([]);const b=F.heldNow().count,kept=F.look(id).state;go();return{id:!!id,kept,gone:b-F.heldNow().count}})()`);
		check("they stay until the export is done, and go then", r.id && r.kept === "ready" && r.gone === 1, J(r));
	});
};
