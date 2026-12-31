// How quick a drag of several objects at once is (1.2.0): 2, 10 and 100 boxes, all chosen, an arrow and a ring pulled. Only frames in which the doc changed count.
// R6T_AUTO=1: Auto Key on. R6T_KEYS=1: keys on every box. R6T_ONE=1: only one chosen. R6T_MODELS=1: a parent for every second box. R6T_PROFILE=1: what takes the time.
module.exports = async (h) => {
	const S = require("../tests/lib-several.cjs")(h), env = process.env;
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	const q = (a, p) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN, K = (t, v) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
	for (const n of (env.R6T_N ?? "2,10,100").split(",").map(Number)) {
		const ids = await S.boxes("Speed " + n, n); await S.autoKey(!!env.R6T_AUTO);
		if (env.R6T_KEYS) await h.js(`(()=>{const K=${K.toString()};__animator.store.apply(d=>{const tracks={...d.tracks},statics={...d.statics};for(const id of ${JSON.stringify(ids)})for(const c of ["position.x","position.y","position.z","rotation.x","rotation.y","rotation.z"]){const v=statics[id+"."+c]??0;delete statics[id+"."+c];tracks[id+"."+c]=[0,.5,1,1.5].map((t,i)=>K(t,v+i*.1))}return {...d,tracks,statics}},"k");__animator.store.setTime(1)})()`);
		if (env.R6T_ONE) await S.choose([ids[0]]); else await S.choose(ids);
		for (const [key, axis] of [["p", "X"], ["r", "Y"]]) {
			await h.key(key); await h.nap(150); const g = await h.js(`__animator.gizmoHandle("${axis}")`); if (!g) { h.note(`${n} ${key}: no handle`); continue; }
			await h.mouse("mouseMoved", g.x, g.y); await h.nap(60); await h.mouse("mousePressed", g.x, g.y); await h.nap(40); if (env.R6T_PROFILE) { await h.send("Profiler.enable"); await h.send("Profiler.start"); }
			// what one move costs the page: from the mouse's event to the end of the picture after it
			await h.js(`(()=>{const o=window.__f=[],w=window.__w=[];let l=performance.now(),d=__animator.store.doc;window.__run=true;window.__pm=(e)=>{const t0=performance.now();queueMicrotask(()=>0);window.__t0??=t0};window.addEventListener("pointermove",window.__pm,true);const t=()=>{const n=performance.now(),c=__animator.store.doc;o.push([n-l,c!==d]);if(c!==d&&window.__t0){const s=window.__t0;const ch=new MessageChannel();ch.port1.onmessage=()=>w.push(performance.now()-s);ch.port2.postMessage(0)}window.__t0=undefined;d=c;l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(t)})()`);
			for (let i = 1; i <= 90; i++) { const k = Math.sin(i / 90 * Math.PI * 1.5) * 60; await h.mouse("mouseMoved", g.x + g.dx * k, g.y + g.dy * k, { down: true }); await h.nap(8); }
			const [f, w] = await h.js("(window.__run=false,window.removeEventListener('pointermove',window.__pm,true),[window.__f,window.__w])"), prof = env.R6T_PROFILE && (await h.send("Profiler.stop")).profile;
			const moved = await h.js(`(()=>{const s=__animator.store,b=s.current().past.at(-1);return b?1:0})()`); await h.mouse("mouseReleased", g.x, g.y); await h.nap(100); await h.store("s.undo()"); await h.nap(80);
			const m = f.filter((x) => x[1]).map((x) => x[0]); h.note(`${n} objects, ${key === "p" ? "move" : "turn"}: ${m.length} pictures, between them middle ${q(m, .5)?.toFixed(1)} p95 ${q(m, .95)?.toFixed(1)}; work per picture middle ${q(w, .5)?.toFixed(1)} p95 ${q(w, .95)?.toFixed(1)} ms`); h.check(`${n} ${key}: it moved`, m.length > 5 && moved);
			if (prof) {
				const by = new Map(prof.nodes.map((x) => [x.id, x])), up = new Map(), total = new Map(), self = new Map(); prof.nodes.forEach((x) => (x.children ?? []).forEach((c) => up.set(c, x.id))); prof.samples.forEach((s, i) => self.set(s, (self.get(s) ?? 0) + prof.timeDeltas[i] / 1000));
				const nm = (x) => `${x.callFrame.functionName || "(" + (x.callFrame.lineNumber + 1) + ")"}@${x.callFrame.url.split("/").pop().slice(0, 8)}`; for (const [s, ms] of self) { const had = new Set(); for (let x = s; x !== undefined; x = up.get(x)) { const k = nm(by.get(x)); if (!had.has(k)) { had.add(k); total.set(k, (total.get(k) ?? 0) + ms); } } }
				h.note("  " + [...total].filter(([k]) => !/^\(root\)|idle/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, ms]) => `${k} ${(ms / m.length).toFixed(2)}`).join(", "));
			}
		}
	}
};
