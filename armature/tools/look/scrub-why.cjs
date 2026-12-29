// Why are some frames slow while scrubbing 100 bones? Twelve scrubs with the page's own profiler on: for every frame over 28 ms, what ran in it.
module.exports = async (h) => {
	const S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs");
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
	await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
	await h.press(`[data-twirl="${id}"]`); await h.nap(500);
	await h.send("Profiler.enable"); await h.send("Profiler.setSamplingInterval", { interval: 400 });
	for (let r = 0; r < Number(process.env.SCRUBS || 12); r++) {
		await h.send("Profiler.start");
		const mark = await h.js(`(()=>{function scrubMark(){const t=performance.now();while(performance.now()-t<6);return t}return scrubMark()})()`);
		await h.js(`(()=>{const o=window.__f=[];let l=performance.now(),t0=__animator.store.time;window.__run=true;const t=()=>{const n=performance.now(),c=__animator.store.time;o.push([l,n-l,c!==t0]);t0=c;l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(()=>{l=performance.now();requestAnimationFrame(t)})})()`);
		const c = await h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`);
		await h.drag([c[0] + 40, c[1] + 9], [c[0] + c[2] - 60, c[1] + 9], { steps: 150, gap: 8 }); const f = await h.js("(window.__run=false,window.__f)");
		const { profile } = await h.send("Profiler.stop"), node = new Map(profile.nodes.map((n) => [n.id, n])), up = new Map(); for (const n of profile.nodes) for (const k of n.children ?? []) up.set(k, n.id);
		let at = profile.startTime; const s = profile.samples.map((x, i) => (at += profile.timeDeltas[i], [at / 1000, x])), first = s.find(([, x]) => node.get(x).callFrame.functionName === "scrubMark"); if (!first) { h.note("no mark"); continue; }
		const shift = first[0] - mark, name = (x) => { const o = []; for (let k = x; k && o.length < 4; k = up.get(k)) { const n = node.get(k).callFrame.functionName || "?"; if (n !== "?" && n !== "(root)") o.push(n); } return o.join("<"); };
		const moved = f.filter((x) => x[2]).map((x) => x[1]).sort((a, b) => a - b), slow = f.filter((x) => x[1] > 28);
		h.note(`${r + 1}: middle ${moved[moved.length >> 1]?.toFixed(1)} p95 ${moved[Math.floor(moved.length * .95)]?.toFixed(1)}, ${slow.length} slow`);
		for (const [t, ms, m] of slow) { const own = {}, inside = s.map(([a, x], i) => [a - shift, x, i ? a - s[i - 1][0] : 0]).filter(([a]) => a > t && a <= t + ms); for (const [, x, d] of inside) { const n = name(x); own[n] = (own[n] ?? 0) + d; } h.note(`   ${ms.toFixed(0)} ms${m ? "" : " (nothing new)"}: ` + Object.entries(own).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, d]) => `${n} ${d.toFixed(1)}`).join(" | ")); }
	}
	h.check("measured", true);
};
