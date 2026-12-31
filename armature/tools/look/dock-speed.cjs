// Free layout: whether the 3D view and the timeline are as quick as before it. The same movements in the start look and, where there is a dock, in another layout; then a line dragged.
// Run on two app folders in turns, alone on the PC: `for a in app-before app app-before app; do bash tools/harness/run.sh $a tools/look/dock-speed.cjs speed-$a; done`. About 40 s each. Numbers only.
module.exports = async (h) => {
	const { K, B, fresh, attempt, select } = require("../tests/lib.cjs")(h), rows = {}; await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.send("Performance.enable"); await h.nap(500);
	const busy = async () => (await h.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000;
	const measure = async (name, fn) => {
		await h.nap(250); await h.js(`(()=>{const o=window.__f=[];let l=0;window.__run=true;const t=()=>{const n=performance.now();if(l)o.push(n-l);l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(t)})()`); const b0 = await busy(); await fn(); const b1 = await busy(), f = (await h.js("(window.__run=false,window.__f)")).sort((a, b) => a - b), q = (p) => +f[Math.min(f.length - 1, Math.floor(f.length * p))].toFixed(1);
		rows[name] = { frames: f.length, middle: q(.5), p95: q(.95), over50: f.filter((x) => x > 50).length, work: +((b1 - b0) / f.length).toFixed(2) };
	};
	const round = async (tag) => {
		await h.store("s.setTime(0)"); await measure(`${tag}: playback`, async () => { await h.key(" "); await h.nap(2000); await h.key(" "); }); const c = await h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`);
		await measure(`${tag}: scrubbing`, () => h.drag([c[0] + 40, c[1] + 25], [c[0] + c[2] - 80, c[1] + 25], { steps: 120, gap: 8 })); await measure(`${tag}: timeline scroll`, async () => { for (let i = 0; i < 80; i++) { await h.mouse("mouseWheel", c[0] + 300, c[1] + 120, { dx: 0, dy: (i % 20 < 10 ? 1 : -1) * 60 }); await h.nap(8); } });
		await h.store("s.setTime(0.5)"); await select("RightShoulder"); await h.nap(200); const g = await h.js(`(()=>{for(const a of ["X","Y","Z"]){const g=__animator.gizmoHandle(a);if(g)return g}return null})()`); if (g) await measure(`${tag}: ring drag`, () => h.drag([g.x, g.y], [g.x + g.dx * 80, g.y + g.dy * 80], { steps: 90, gap: 8 }));
	};
	const tracks = {}; for (const l of ["RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Neck", "Root"]) for (const [i, p] of ["pitch", "yaw", "roll"].entries()) tracks[`${l}.rotation.${p}`] = Array.from({ length: 13 }, (_, k) => K(k / 6, (k % 2 ? 24 : -16) / (i + 1), B));
	await attempt("speed", async () => {
		await fresh(tracks); await h.js(`[...document.querySelectorAll("[data-twirl]")].forEach((_,i)=>document.querySelectorAll("[data-twirl]")[i]?.click())`); await round("start look");
		if (await h.js("!!__animator.studio.dock")) {
			const D = "__animator.studio.dock", lines = await h.js(`(()=>{const s=document.getElementById("stage").getBoundingClientRect();return [s.left+300,s.bottom+3]})()`); await measure("a line dragged", () => h.drag(lines, [lines[0], lines[1] - 160], { steps: 100, gap: 8 }));
			await h.js(`(()=>{const d=${D};d.reset();d.moveTo(["graph"],{group:"timeline",side:"right"});d.moveTo(["note"],{group:"view",side:"left"})})()`); await h.nap(300); await round("another layout");
		}
	});
	h.note(rows); h.check("measured", Object.keys(rows).length >= 4, Object.keys(rows)); console.log(JSON.stringify(rows));
};
