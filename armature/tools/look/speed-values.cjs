// How quick the Graph tab is with 1 and with 30 parts, each with 63 keyframes: playing, scrubbing and dragging one key, in the Value and the Easing graph. The same script runs on an older version. Numbers only:
// the time between pictures in which something moved, and the page's own work for each of them.
module.exports = async (h) => {
	const S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), J = JSON.stringify; await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.send("Performance.enable");
	await S.newScene("Thirty"); await S.bring(S.file("Thirty.glb", M.chain({ n: 30, len: .1, side: .3 }))); const id = (await h.doc()).layers[0].id, A = `${id}_b15.rotation.y`;
	await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:30},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:Math.round(k*d.comp.length/20*d.comp.fps)/d.comp.fps,v:(k%2?4:-4)*(c==="y"?1:.5)+i/50,inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`); await h.nap(300);
	const work = async () => (await h.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value * 1000, q = (a, p) => a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null; let least = 999; const all = {};
	const watch = async (name, fn) => {
		const w0 = await work(); await h.js(`(()=>{const s=__animator.store,o=window.__f=[];let l=performance.now(),d=s.doc,t0=s.time;window.__run=true;const t=()=>{const n=performance.now();o.push([n-l,s.doc!==d||s.time!==t0]);d=s.doc;t0=s.time;l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(()=>{l=performance.now();requestAnimationFrame(t)})})()`); await fn();
		const f = await h.js("(window.__run=false,window.__f)"), w1 = await work(), moved = f.filter((x) => x[1]).map((x) => x[0]); least = Math.min(least, moved.length); (all[name] ??= []).push([(w1 - w0) / Math.max(1, moved.length), q(moved, .5), q(moved, .95)]);
	};
	const drag = async (from, to) => { await h.mouse("mouseMoved", ...from); await h.nap(60); await h.mouse("mousePressed", ...from); await h.nap(40); await watch.now(async () => { for (let i = 1; i <= 120; i++) { const k = Math.sin(i / 120 * Math.PI * 1.5); await h.mouse("mouseMoved", from[0] + to[0] * k, from[1] + to[1] * k, { down: true }); await h.nap(8); } }); await h.mouse("mouseReleased", ...from); await h.nap(120); };
	const run = (name, from, to) => { watch.now = (fn) => watch(name, fn); return drag(from, to); };
	await h.key("Shift+F3"); await h.nap(300); h.note(`the tab opens with: ${await h.js("__animator.graph.mode()")}`);
	for (let round = 0; round < 3; round++) for (const n of [1, 30]) for (const m of ["transition", "value"]) {
		await h.store(`s.setSelection({keys:[],layer:"${id}_b15",props:${n === 1 ? "[]" : "Object.keys(s.doc.tracks)"}})`); await h.press(`[data-graph=${m}]`); await h.nap(300); const name = (x) => `${m === "value" ? "Value" : "Easing"}, ${n} part${n > 1 ? "s" : ""}: ${x}`; await h.js("document.activeElement?.blur()");
		await h.store("s.setTime(0)"); await h.key("Space"); await h.nap(150); await watch(name("playing"), () => h.nap(1500)); await h.key("Space"); await h.nap(150); await h.store("s.setTime(0)"); await h.nap(80);
		const [x, y, w] = await h.js(`(()=>{const c=document.querySelector(".graph-plot canvas").getBoundingClientRect();return [c.left,c.top,c.width]})()`); await run(name("scrubbing"), [x + 40, y + 9], [w - 120, 0]);
		const p = await h.js(`__animator.graph.keyXY("${A}",__animator.store.doc.tracks["${A}"][10].t)`); if (!p) { h.check(name("there is a key to drag"), false); continue; } const was = await h.store("return s.current().past.length"); await run(name("dragging one key"), p, m === "value" ? [0, 60] : [60, 0]); if (await h.store("return s.current().past.length") > was) { await h.store("s.undo()"); await h.nap(150); }
	}
	const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1]; for (const [name, l] of Object.entries(all)) h.note(`${name.padEnd(38)} work ${mid(l.map((x) => x[0])).toFixed(1)} ms a picture, pictures every ${mid(l.map((x) => x[1]))} ms, p95 ${mid(l.map((x) => x[2]))} ms`);
	h.check("everything moved in many pictures", least > 15, least);
};
