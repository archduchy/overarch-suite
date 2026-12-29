// Scrubbing a 100-bone model, five times: only the frames in which the time really moved count. speed.cjs' "middle" mostly sees the empty frames between them.
module.exports = async (h) => {
	const S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs");
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
	await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
	await h.press(`[data-twirl="${id}"]`); await h.nap(500); const all = [];
	if (process.env.R6T_BONE) { await h.store(`s.setSelection({keys:[],layer:"${id}_b${process.env.R6T_BONE}",props:[]})`); await h.nap(300); } // with a bone selected: its lines, and since 0.9.0 the dots and the chain
	if (process.env.R6T_SHAKE) await h.js(`(async()=>{const m=await import("../shared/shake.mjs"),{app}=await import("./studio/app.js");app.store.apply(d=>m.add(d,["${id}",...Array.from({length:100},(_,i)=>"${id}_b"+i)]),"shake")})()`); // 0.11.0: the model and all its bones shaken
	h.note("working out where everything is, middle of 300: " + await h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js"),d=b.store.doc,l=[];for(let i=0;i<300;i++){const t=(i*37%300)/300*d.comp.length,n=performance.now();b.sceneAt(d,new Map(),t);l.push(performance.now()-n)}l.sort((x,y)=>x-y);return l[150].toFixed(2)+" ms, 95 % under "+l[285].toFixed(2)})()`));
	const os = require("node:os"), busy = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return [a[0] + t - c.times.idle, a[1] + t]; }, [0, 0]); // the whole PC, so that a slow run can be told from a busy PC
	for (let r = 0; r < 5; r++) {
		const b0 = busy();
		await h.js(`(()=>{const o=window.__f=[];let l=performance.now(),t0=__animator.store.time;window.__run=true;window.__t=l;const t=()=>{const n=performance.now(),c=__animator.store.time;o.push([n-l,c!==t0]);t0=c;l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(()=>{l=performance.now();requestAnimationFrame(t)})})()`);
		const c = await h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`);
		await h.drag([c[0] + 40, c[1] + 9], [c[0] + c[2] - 60, c[1] + 9], { steps: 150, gap: 8 }); const f = await h.js("(window.__run=false,window.__f)"), b1 = busy(), load = Math.round(100 * (b1[0] - b0[0]) / (b1[1] - b0[1]));
		const q = (a, p) => { a = a.map((x) => x[0]).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : "-"; }, moved = f.filter((x) => x[1]), idle = f.filter((x) => !x[1]), sum = f.reduce((s, x) => s + x[0], 0);
		h.note(`total ${sum.toFixed(0)} ms, ${f.length} frames, mean ${(sum / f.length).toFixed(1)}; the time moved: ${moved.length} frames, middle ${q(moved, .5)} p95 ${q(moved, .95)} worst ${q(moved, 1)}; PC ${load} % busy; nothing new: ${idle.length}, middle ${q(idle, .5)}`);
	}
	h.check("measured", true);
};
