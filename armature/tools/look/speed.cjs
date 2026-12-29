// How quick the moving parts are: playback, scrubbing, timeline scroll and zoom, dragging a graph handle and a ring, with a normal animation and with a
// 100-bone model. Numbers only. Per action: the time between frames (middle, 95 of 100, worst, how many over 50 ms) and the page's own work per frame.
module.exports = async (h) => {
	const { K, B, fresh, attempt, select } = require("../tests/lib.cjs")(h), S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), { fs, path } = h, rows = {};
	if (await h.js("!!window.Look")) await h.js(`Look.theme(${JSON.stringify(process.env.R6T_THEME ?? "dark")})`);
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.send("Performance.enable"); await h.nap(600);
	const busy = async () => (await h.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000;
	const measure = async (name, fn) => {
		await h.nap(300); await h.js(`(()=>{const o=window.__f=[];let l=performance.now();window.__run=true;const t=()=>{const n=performance.now();o.push(n-l);l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(()=>{l=performance.now();requestAnimationFrame(t)})})()`);
		const b0 = await busy(); await fn(); const b1 = await busy(), f = (await h.js("(window.__run=false,window.__f)")).sort((a, b) => a - b), q = (p) => +f[Math.min(f.length - 1, Math.floor(f.length * p))].toFixed(1);
		rows[name] = { frames: f.length, middle: q(.5), p95: q(.95), worst: q(1), over50: f.filter((x) => x > 50).length, work: +((b1 - b0) / f.length).toFixed(2) };
	};
	const canvas = () => h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`);
	const wheel = async (x, y, n, o) => { for (let i = 0; i < n; i++) { await h.mouse("mouseWheel", x, y, { dx: 0, dy: (i % 20 < 10 ? 1 : -1) * 60, ...o }); await h.nap(8); } };
	const all = async (tag, layer, graphs) => {
		await h.store("s.setTime(0)"); await measure(`${tag}: playback, 2 s`, async () => { await h.key(" "); await h.nap(2000); await h.key(" "); });
		let c = await canvas(); await measure(`${tag}: scrubbing`, () => h.drag([c[0] + 40, c[1] + 9], [c[0] + c[2] - 60, c[1] + 9], { steps: 150, gap: 8 }));
		await measure(`${tag}: timeline scroll`, () => wheel(c[0] + 300, c[1] + 150, 100)); await measure(`${tag}: timeline zoom`, () => wheel(c[0] + 300, c[1] + 150, 100, { mods: "Alt" })); await h.key("\\");
		await h.store("s.setTime(0.5)"); await select(layer); await h.nap(200);
		const g = await h.js(`(()=>{for(const a of ["X","Y","Z"]){const g=__animator.gizmoHandle(a);if(g)return g}return null})()`); if (g) await measure(`${tag}: ring drag`, () => h.drag([g.x, g.y], [g.x + g.dx * 90, g.y + g.dy * 90], { steps: 100, gap: 8 })); else h.note(tag + ": no ring");
		await h.store("s.setTime(0.5)"); await h.key("Shift+F3"); await h.nap(300);
		await graphs(async (id, t) => { await h.press('[data-graph="value"]'); await h.store(`s.setSelection({keys:[{id:${JSON.stringify(id)},t:${t}}],layer:${JSON.stringify(layer)},props:[${JSON.stringify(id)}]})`); await h.nap(300); const p = await h.js(`__animator.graph.keyXY(${JSON.stringify(id)},${t})`); if (!p) { h.note(tag + ": no graph key"); return; } await measure(`${tag}: graph key drag`, () => h.drag(p, [p[0], p[1] - 60], { steps: 100, gap: 8 })); });
		await h.key("Shift+F3");
	};
	const tracks = {}; for (const l of ["RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Neck", "Root"]) for (const [i, p] of ["pitch", "yaw", "roll"].entries()) tracks[`${l}.rotation.${p}`] = Array.from({ length: 13 }, (_, k) => K(k / 6, (k % 2 ? 24 : -16) / (i + 1), B));
	await attempt("normal", async () => { await fresh(tracks); await h.js(`[...document.querySelectorAll("[data-twirl]")].forEach((_,i)=>document.querySelectorAll("[data-twirl]")[i]?.click())`); await all("normal", "RightShoulder", (f) => f("RightShoulder.rotation.pitch", 1)); });
	await attempt("hundred", async () => {
		await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
		await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
		await h.press(`[data-twirl="${id}"]`); await h.nap(500); const t = await h.js(`__animator.store.doc.tracks["${id}_b5.rotation.x"][10].t`); await all("100 bones", id + "_b5", (f) => f(id + "_b5.rotation.x", t));
	});
	h.check("everything was measured", Object.keys(rows).length === (process.env.R6T_ONLY ? 6 : 12), Object.keys(rows).length); for (const [k, v] of Object.entries(rows)) h.note(`${k.padEnd(26)} middle ${v.middle}  p95 ${v.p95}  worst ${v.worst}  over50 ${v.over50}/${v.frames}  work ${v.work}`); fs.writeFileSync(path.join(process.env.R6T_OUT, "speed.json"), JSON.stringify(rows, null, 1));
};
