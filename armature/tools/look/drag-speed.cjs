// How quick a drag is on a model of 100 bones: a ring of one bone, and (since 0.9.0) the dot at the end, with 2, 20 and all 100 bones bending. Only frames in which the doc changed count.
module.exports = async (h) => {
	const S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), os = require("node:os");
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
	if (process.env.R6T_KEYS) await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
	await h.press(`[data-twirl="${id}"]`); await h.js(`(()=>{const c=__animator.camera;c.set({...c.values(),orientation:[0,0,0],rotation:[0,0,0],poi:[0,5,0],position:[2,6,-24]})})()`);
	const busy = () => os.cpus().reduce((a, c) => { const t = Object.values(c.times).reduce((x, y) => x + y, 0); return [a[0] + t - c.times.idle, a[1] + t]; }, [0, 0]), q = (a, p) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : "-";
	const run = async (name, from, to) => {
		await h.mouse("mouseMoved", from[0], from[1]); await h.nap(60); await h.mouse("mousePressed", from[0], from[1]); await h.nap(40); const b0 = busy();
		await h.js(`(()=>{const o=window.__f=[];let l=performance.now(),d=__animator.store.doc;window.__run=true;const t=()=>{const n=performance.now(),c=__animator.store.doc;o.push([n-l,c!==d]);d=c;l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(()=>{l=performance.now();requestAnimationFrame(t)})})()`);
		for (let i = 1; i <= 150; i++) { const k = Math.sin(i / 150 * Math.PI * 1.5); await h.mouse("mouseMoved", from[0] + to[0] * k, from[1] + to[1] * k, { down: true }); await h.nap(8); }
		const f = await h.js("(window.__run=false,window.__f)"), b1 = busy(), own = process.env.R6T_OWN && await h.js(`(()=>{const p=__animator.studio.pulls;if(!p)return null;const s=__animator.store,a=[];for(let i=0;i<40;i++){s.setTime(i%2/24);const t=performance.now();p.place();a.push(performance.now()-t)}s.setTime(0);return a.sort((x,y)=>x-y)[20]})()`); await h.mouse("mouseReleased", from[0], from[1]); await h.nap(100); await h.store("s.undo()"); await h.nap(100);
		const moved = f.filter((x) => x[1]).map((x) => x[0]); h.note(`${name}: ${moved.length} frames in which it moved, middle ${q(moved, .5)} p95 ${q(moved, .95)} worst ${q(moved, 1)} ms; PC ${Math.round(100 * (b1[0] - b0[0]) / (b1[1] - b0[1]))} % busy${own ? `; the dots ${own.toFixed(2)} ms` : ""}`); return moved.length;
	};
	const pick = async (b) => { await h.store(`s.setSelection({keys:[],layer:"${id}_b${b}",props:[]})`); await h.nap(250); }; let least = 999;
	for (let r = 0; r < 3; r++) {
		await pick(50); const g = await h.js(`__animator.gizmoHandle("X")`); await h.js(`(()=>{const c=__animator.camera;c.set({...c.values(),position:[${process.env.R6T_KEYS ? "2,6,-24" : "14,8,-20"}]})})()`); await h.nap(100); Object.assign(g, await h.js(`__animator.gizmoHandle("X")`));
		const near = await h.js(`Math.min(999,...(__animator.studio.pulls?.dots()??[]).map(d=>Math.hypot(d.x-${g.x},d.y-${g.y})))`); if (near < 12) h.check("the ring is grabbed beside the dots", false, near); // a dot wins over a ring
		least = Math.min(least, await run("ring of bone 51", [g.x, g.y], [g.dx * 60, g.dy * 60]));
		if (!await h.js("!!__animator.studio.pulls")) continue;
		for (const n of [2, 20, 100]) { await pick(99); await h.js("(()=>{const c=__animator.camera;c.set({...c.values(),position:[2,6,-24]})})()"); await h.js(`__animator.studio.pulls.setCount(__animator.store.doc.layers[0],99,${n})`); await h.nap(100); const d = (await h.js("__animator.studio.pulls.dots()")).find((x) => x.id === `end:${id}_b99`); least = Math.min(least, await run(`dot, ${n} bones`, [d.x, d.y], n === 2 ? [6, 5] : [90, 160])); }
	}
	h.check("every drag moved it in many frames", least > 15, least);
};
