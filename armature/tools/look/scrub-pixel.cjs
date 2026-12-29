// Speed of pixel mode (0.6.2): scrubbing 24 frames of 200 strokes on 256 x 256 with ghosts, one more stroke on a frame of 5,000, and the largest stage. Milliseconds the page works on one picture.
module.exports = async (h) => {
	const P = require("../tests/lib-pixel.cjs")(h), J = JSON.stringify; await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	const cost = async (name, code, n = 24) => h.note(name + ": " + await h.js(`(async()=>{const l=[];for(let i=0;i<${n};i++){const t=performance.now();${code};await new Promise(r=>requestAnimationFrame(()=>{const c=new MessageChannel();c.port1.onmessage=r;c.port2.postMessage(0)}));l.push(performance.now()-t)}l.sort((a,b)=>a-b);return "middle "+l[l.length>>1].toFixed(1)+", worst "+l.at(-1).toFixed(1)})()`));
	for (const [w, ht] of [[256, 256], [1024, 1024]]) {
		await P.pixels("S" + w, w, ht); await P.tool("brush"); await h.press("[data-action=new-drawing]"); const id = (await h.doc()).layers[0].id;
		const cels = []; for (let i = 0; i < 24; i++) cels.push({ t: i / 12, art: await P.many(200, w, ht, 3) }); await h.store(`s.apply(d=>({...d,layers:d.layers.map(l=>({...l,cels:${J(cels)}}))}),"x")`);
		await cost(`${w}: first time over 24 frames`, "__animator.store.setTime(i/12)"); await cost(`${w}: scrubbing`, "__animator.store.setTime(i%24/12)", 72); await h.press("[data-action=ghosts]"); await cost(`${w}: with ghosts`, "__animator.store.setTime(i%24/12)", 72); await h.press("[data-action=ghosts]");
		await h.store("s.setTime(0)"); const more = await P.many(5000, w, ht, 3); await h.js(`window.__m=${J(more)};0`); await cost(`${w}: 5,000 strokes at once`, `__animator.store.apply(d=>({...d,layers:d.layers.map(l=>({...l,cels:l.cels.map((c,k)=>k?c:{...c,art:window.__m})}))}),"y")`, 1);
		await cost(`${w}: one more stroke`, `__animator.store.apply(d=>({...d,layers:d.layers.map(l=>({...l,cels:l.cels.map((c,k)=>k?c:{...c,art:[...c.art,window.__m[i]]})}))}),"z")`);
	}
	h.check("measured", true);
};
