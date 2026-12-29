// Why was dragging keys in the Value graph slow with 100 bones and 6,300 keys? The same drag with parts of the drawing left out, the page's own profile of one drag, and ways of drawing the same lines timed by themselves.
// Most of the time was the painting that comes after the page's own work, in another process: 300 dashed lines are 93,000 dashes, and each selected key had four drawings of its own. Run it on an older app folder to see it.
module.exports = async (h) => {
	const S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), J = JSON.stringify; await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	const gpu = h.electron.app.getGPUFeatureStatus(); h.note(`canvas ${gpu["2d_canvas"]}, compositing ${gpu.gpu_compositing}, raster ${gpu.rasterization}`);
	await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
	await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`); await h.press(`[data-twirl="${id}"]`); await h.nap(400);
	await h.js(`(()=>{const P=CanvasRenderingContext2D.prototype,own={};window.__off=new Set();const side=(c)=>c.canvas.isConnected?"seen":"base";for(const n of ["stroke","fill","fillRect","fillText","setLineDash","drawImage"]){own[n]=P[n];P[n]=function(...a){if(__off.has(n+":"+side(this)))return n==="setLineDash"?own[n].call(this,[]):undefined;return own[n].apply(this,a)}}return 1})()`);
	const t = await h.js(`__animator.store.doc.tracks["${id}_b50.rotation.x"][10].t`), q = (a, p) => a.length ? +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : null;
	const run = async (name, off, steps = 40) => {
		await h.js(`(__off=new Set(${J(off)}),1)`); const from = await h.js(`__animator.graph.keyXY("${id}_b50.rotation.x",${t})`); await h.mouse("mouseMoved", ...from); await h.nap(60); await h.mouse("mousePressed", ...from); await h.nap(60);
		await h.js(`(()=>{const s=__animator.store,o=window.__f=[];let l=performance.now(),d=s.doc;window.__run=true;const t=()=>{const n=performance.now();o.push([n-l,s.doc!==d]);d=s.doc;l=n;if(window.__run)requestAnimationFrame(t)};requestAnimationFrame(()=>{l=performance.now();requestAnimationFrame(t)})})()`);
		for (let i = 1; i <= steps; i++) { await h.mouse("mouseMoved", from[0], from[1] + 60 * Math.sin(i / steps * 4.7), { down: true }); await h.nap(8); }
		const f = (await h.js("(window.__run=false,window.__f)")).filter((x) => x[1]).map((x) => x[0]); await h.mouse("mouseReleased", ...from); await h.nap(120); await h.store("s.undo()"); await h.nap(200); h.note(`${name.padEnd(44)} ${String(f.length).padStart(3)} moved, middle ${q(f, .5)} p95 ${q(f, .95)} ms`);
	};
	const every = (keys) => h.store(`s.setSelection({keys:${keys ? "Object.entries(s.doc.tracks).flatMap(([id,l])=>l.map(k=>({id,t:k.t})))" : "[]"},layer:${J(id)},props:Object.keys(s.doc.tracks)})`), stop = ["stroke:base", "fill:base", "fillRect:base", "fillText:base"];
	for (const keys of [true, false]) {
		await every(keys); await h.key("Shift+F3"); await h.nap(300); await h.press("[data-graph=value]"); await h.nap(400); const w = keys ? "all keys: " : "one key: ";
		await run(w + "as it is", []); await run(w + "lines without dashes", ["setLineDash:base"]); await run(w + "no lines", ["stroke:base"]); await run(w + "no fills", ["fill:base"]); await run(w + "nothing drawn in the graph", stop); await run(w + "nothing drawn in the timeline", ["stroke:seen", "fill:seen", "fillRect:seen", "fillText:seen"]); await run(w + "nothing drawn at all", [...stop, "stroke:seen", "fill:seen", "fillRect:seen", "fillText:seen"]);
		await h.send("Profiler.enable"); await h.send("Profiler.setSamplingInterval", { interval: 300 }); await h.send("Profiler.start"); await run(w + "with the profile on", []); const { profile: p } = await h.send("Profiler.stop"), by = new Map(p.nodes.map((n) => [n.id, n])), up = new Map(), own = {}, all = {}; for (const n of p.nodes) for (const k of n.children ?? []) up.set(k, n.id);
		p.samples.forEach((x, i) => { const d = p.timeDeltas[i] / 1000, name = (k) => { const c = by.get(k).callFrame; return `${c.functionName || "?"}:${c.lineNumber + 1}`; }; own[name(x)] = (own[name(x)] ?? 0) + d; const had = new Set(); for (let k = x; k; k = up.get(k)) { const n = name(k); if (!had.has(n)) { had.add(n); all[n] = (all[n] ?? 0) + d; } } });
		const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v.toFixed(0)}`).join(" | "); h.note("   own: " + top(own, 16)); h.note("   with what it calls: " + top(all, 40));
		await h.key("Shift+F3"); await h.nap(300);
	}
	// the lines by themselves: 300 curves of 20 waves on a canvas nobody sees; reading one pixel waits until they are painted
	h.note(J(await h.js(`(()=>{const W=1200,H=330,out={};
		const make=(o)=>{const c=document.createElement("canvas");c.width=W;c.height=H;return c.getContext("2d",o)};const cols=["#e55","#5e5","#55e","#ee5","#5ee","#e5e","#eee","#999"],dash=[[],[7,4],[2,4]];
		const line=(p,b,a)=>{p.moveTo(-3,H/2);for(let k=0;k<20;k++){const xa=14+k*58,xb=xa+58,ya=H/2+(k%2?a:-a)+b%5,yb=H/2+(k%2?-a:a)+b%5;if(!k)p.lineTo(xa,ya);p.bezierCurveTo(xa+19,ya,xb-19,yb,xb,yb)}};
		const each=(c,d)=>{for(let b=0;b<100;b++)for(let a=0;a<3;a++){c.strokeStyle=cols[b%8];c.setLineDash(d?dash[a]:[]);c.beginPath();line(c,b,a===1?140:70);c.stroke()}};
		const batch=(c,d)=>{for(let k=0;k<8;k++)for(let a=0;a<3;a++){c.strokeStyle=cols[k];c.setLineDash(d?dash[a]:[]);c.beginPath();for(let b=k;b<100;b+=8)line(c,b,a===1?140:70);c.stroke()}};
		const marks=(c,g)=>{c.setLineDash([]);for(let b=0;b<300;b+=g){c.beginPath();for(let n=b;n<Math.min(300,b+g);n++)for(let k=0;k<21;k++)c.rect(10+k*58,H/2+(k%2?100:-100)+n%5,7,7);c.fillStyle="#222";c.fill();c.strokeStyle="#e55";c.stroke()}};
		for(const [kind,o] of [["usual",{}],["read often",{willReadFrequently:true}]]){const c=make(o);c.lineWidth=1.5;c.lineJoin="round";
			for(const [n,f] of [["each, dashes",()=>each(c,1)],["each, whole",()=>each(c,0)],["together, dashes",()=>batch(c,1)],["together, whole",()=>batch(c,0)],["marks each",()=>marks(c,1)],["marks together",()=>marks(c,40)]]){const ms=[];for(let r=0;r<6;r++){c.clearRect(0,0,W,H);c.getImageData(0,0,1,1);const a=performance.now();f();c.getImageData(0,0,1,1);ms.push(performance.now()-a)}ms.sort((a,b)=>a-b);out[kind+": "+n]=+ms[2].toFixed(1)}}
		return out})()`)));
	h.check("measured", true);
};
