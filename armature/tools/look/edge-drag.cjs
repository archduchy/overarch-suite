// What a hand feels while the edge between two panels is dragged, in numbers that do not jump. The middle time between pictures does: a screen with many pictures a second has empty ones between two moves of the mouse, and when
// about half are empty the middle is now an empty one, now a full one (dock-speed.cjs). Here instead, for a mouse that moves by the clock and not when the program is ready for it:
//   late   ms from each move of the mouse to the end of the picture that has it (middle, 95 of 100, worst)      shown  pictures a second in which the edge really stood somewhere else
//   gap    ms between two such pictures (95 of 100, worst)      page   ms the page worked in the whole drag      cpu  ms of processor time of the page and of the graphics process      busy  % of the whole PC
// Run on versions in turns, alone on the PC: `bash tools/look/edge-turns.sh <rounds> <app folder> <app folder> ...`. With R6T_RECORD=1 one more drag of each part is recorded: <part>.cpuprofile, with the functions that took longest in the notes.
const os = require("os");
module.exports = async (h) => {
	const { K, B, fresh, attempt } = require("../tests/lib.cjs")(h), S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), rows = [], LONG = 2400, FAR = 160, EACH = 8;
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.send("Performance.enable"); await h.send("Profiler.enable"); await h.nap(500);
	const page = async () => (await h.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000;
	const cpu = () => { const l = h.electron.app.getAppMetrics(), of = (t) => l.filter((p) => p.type === t).reduce((s, p) => s + (p.cpu.cumulativeCPUUsage ?? NaN) * 1000, 0); return [of("Tab"), of("GPU")]; };
	const pc = () => os.cpus().reduce((s, c) => { const a = Object.values(c.times).reduce((x, y) => x + y, 0); return [s[0] + a, s[1] + a - c.times.idle]; }, [0, 0]);
	const q = (l, p) => { const a = [...l].sort((x, y) => x - y); return a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null; };
	await h.js(`(()=>{
		const d=window.__edge={on:false},stage=document.getElementById("stage"),{port1,port2}=new MessageChannel();let waiting=[],batch=[];
		addEventListener("pointermove",(e)=>{if(d.on)for(const c of e.getCoalescedEvents().length?e.getCoalescedEvents():[e])waiting.push(c.timeStamp)},true);
		port1.onmessage=()=>{const now=performance.now();for(const t of batch)d.late.push(now-t);batch=[];d.pictures.push([now,stage.offsetWidth,stage.offsetHeight])};
		const turn=()=>{if(!d.on)return;batch.push(...waiting);waiting=[];port2.postMessage(0);requestAnimationFrame(turn)};
		d.start=()=>{d.late=[];d.pictures=[];waiting=[];batch=[];d.on=true;requestAnimationFrame(turn)};d.stop=()=>{d.on=false;return {late:d.late,pictures:d.pictures}};
	})()`);
	/** To and fro at an even speed, 2 times each way; the place of the mouse goes by the clock. */
	const drag = async ([x, y], dir, time = LONG) => {
		const at = (ms) => { const u = ms / LONG * 2 % 1, s = -FAR * (u < .5 ? 2 * u : 2 - 2 * u); return dir === "x" ? [x + s, y] : [x, y + s]; };
		await h.mouse("mouseMoved", x, y); await h.nap(40); await h.mouse("mousePressed", x, y); await h.mouse("mouseMoved", ...at(60), { down: true }); await h.nap(150);
		const p0 = await page(), c0 = cpu(), l0 = pc(), sent = []; await h.js("__edge.start()"); const t0 = performance.now(); let n = 0;
		for (;;) { const ms = performance.now() - t0; if (ms >= time) break; const due = Math.floor(ms / EACH); if (due > n) { n = due; sent.push(h.mouse("mouseMoved", ...at(60 + ms), { down: true })); } await h.nap(1); }
		await Promise.all(sent); const long = performance.now() - t0, r = await h.js("__edge.stop()"), p1 = await page(), c1 = cpu(), l1 = pc(); await h.mouse("mouseReleased", x, y); await h.nap(250);
		const all = r.pictures, moved = all.filter((p, i) => i && (p[1] !== all[i - 1][1] || p[2] !== all[i - 1][2])), gaps = moved.slice(1).map((p, i) => p[0] - moved[i][0]), every = all.slice(1).map((p, i) => p[0] - all[i][0]);
		return { late: [q(r.late, .5), q(r.late, .95), q(r.late, 1)], shown: +(moved.length / long * 1000).toFixed(1), gap: [q(gaps, .5), q(gaps, .95), q(gaps, 1)], page: Math.round(p1 - p0), cpu: [Math.round(c1[0] - c0[0]), Math.round(c1[1] - c0[1])], moves: sent.length, pictures: all.length, empty: all.length - moved.length, oldMiddle: q(every, .5), long: Math.round(long), busy: Math.round((l1[1] - l0[1]) / (l1[0] - l0[0]) * 100) };
	};
	const edges = async (tag) => {
		const box = () => h.js(`(()=>{const s=document.getElementById("stage").getBoundingClientRect();return [s.left,s.top,s.right,s.bottom]})()`);
		for (const [name, dir, of] of [["under the view", "y", (s) => [s[0] + 300, s[3] + 3]], ["beside the view", "x", (s) => [s[2] + 3, s[1] + 200]]]) {
			await drag(of(await box()), dir, LONG / 2); // the first one is not counted: code is still being made ready
			for (let i = 0; i < 2; i++) rows.push({ part: `${tag}, ${name}`, ...await drag(of(await box()), dir) });
			if (!process.env.R6T_RECORD) continue;
			await h.send("Profiler.setSamplingInterval", { interval: 200 }); await h.send("Profiler.start"); const last = await drag(of(await box()), dir), { profile } = await h.send("Profiler.stop");
			h.fs.writeFileSync(h.path.join(process.env.R6T_OUT, `${tag}-${dir}.cpuprofile`), JSON.stringify(profile)); const own = new Map(), by = new Map(profile.nodes.map((n) => [n.id, n]));
			profile.samples.forEach((id, i) => { const f = by.get(id).callFrame, k = `${f.functionName || "?"}:${f.url.split("/").pop()}:${f.lineNumber + 1}`; own.set(k, (own.get(k) ?? 0) + profile.timeDeltas[i] / 1000); });
			h.note(`recorded ${tag}, ${name} (${last.shown} shown a second): ${[...own].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(", ")}`);
		}
	};
	const tracks = {}; for (const l of ["RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Neck", "Root"]) for (const [i, p] of ["pitch", "yaw", "roll"].entries()) tracks[`${l}.rotation.${p}`] = Array.from({ length: 13 }, (_, k) => K(k / 6, (k % 2 ? 24 : -16) / (i + 1), B));
	await attempt("normal", async () => { await fresh(tracks); await h.js(`[...document.querySelectorAll("[data-twirl]")].forEach((_,i)=>document.querySelectorAll("[data-twirl]")[i]?.click())`); await h.nap(500); await edges("normal"); });
	await attempt("hundred", async () => {
		await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
		await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
		await h.press(`[data-twirl="${id}"]`); await h.nap(500); await edges("100 bones");
	});
	for (const r of rows) h.check(`${r.part}: the edge moved and every move was seen`, r.shown > 1 && r.late[0] !== null, r);
	h.fs.writeFileSync(h.path.join(process.env.R6T_OUT, "edge.json"), JSON.stringify(rows));
};
