// Does autosave (0.7.0) make the window stutter? Safety copies are made one after the other, without a pause (the app itself waits at least 1.5 s), while the time moves with every
// picture and a small change comes every 400 ms. The same on a version without autosave gives the numbers to compare with. ms between two pictures; 16.7 is every one of them.
module.exports = async (h) => {
	const S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), D = require("../tests/lib-ink.cjs")(h), J = JSON.stringify, five = Number(process.env.R6T_STROKES ?? 5000), secs = 8;
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	const has = await h.js(`(async()=>{for(let i=0;i<20&&!__animator.studio?.recovery;i++)await new Promise(r=>setTimeout(r,50));const r=__animator.studio?.recovery;if(!r)return false;await r.begun;return true})()`);
	const run = async (name, on) => {
		if (has) await h.js(`Object.assign(__animator.studio.recovery.WHEN,${on ? "{quiet:0,most:0,perSecond:1e12}" : "{quiet:1e9,most:1e9}"})`); if (has) { if (on) await h.js(`dispatchEvent(new Event("blur"))`); await h.nap(1500); } // the timer of the run before was set for never
		const r = await h.js(`(async()=>{const R=__animator.studio?.recovery,st=__animator.store,o=[],n0=${has}?R.times.length:0;if(${has})R.times.length=0;let l=performance.now(),t0=l,e=0,i=0;while(l-t0<${secs * 1000}){st.setTime((i++%40)/st.doc.comp.fps);if(l-e>400){e=l;st.apply(d=>({...d,comp:{...d.comp,length:d.comp.length===2?2.5:2}}),"len")}await new Promise(requestAnimationFrame);const n=performance.now();o.push(n-l);l=n}return {o:o.slice(5),times:${has}?R.times.slice():[]}})()`);
		const f = r.o.sort((a, b) => a - b), q = (p) => +f[Math.min(f.length - 1, Math.floor(f.length * p))].toFixed(1), t = r.times, most = (k) => t.length ? +Math.max(...t.map((x) => x[k])).toFixed(1) : 0;
		h.note(`${name}: ${J({ frames: f.length, middle: q(.5), p95: q(.95), p99: q(.99), worst: q(1), over34: f.filter((x) => x > 34).length, copies: t.length, MB: +(most("size") / 1048576).toFixed(2), slice: most("worst"), work: most("work") })}`); return { t, f };
	};
	await D.project("Heavy", 1920, 1080, { background: "#ffffff", rate: 24 }); await D.tool("brush"); await D.set("size", 12); await D.click(20, 20); const items = await D.many(five, 1920, 1080, 6);
	await h.js(`(()=>{const it=${J(items)};__animator.store.apply(d=>({...d,layers:d.layers.map(l=>({...l,cels:Array.from({length:24},(_,k)=>({t:k/24,art:it.slice(k*${Math.ceil(five / 24)},(k+1)*${Math.ceil(five / 24)})}))}))}),"cels")})()`); await h.nap(800); await run("warm-up", false);
	for (let i = 0; i < 2; i++) { if (has) await run(`${five} strokes, no copies`, false); const { t } = await run(`${five} strokes, ${has ? "copies all the time" : "no autosave"}`, true); if (has) h.check("copies were made meanwhile", t.length >= 2, t.length); }
	await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
	await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
	await h.press(`[data-twirl="${id}"]`); await h.nap(800); await run("warm-up", false);
	for (let i = 0; i < 2; i++) { if (has) await run("100 bones, no copies", false); const { t } = await run(`100 bones, ${has ? "copies all the time" : "no autosave"}`, true); if (has) h.check("copies were made meanwhile", t.length >= 2, t.length); }
};
