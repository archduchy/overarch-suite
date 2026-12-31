// 100 bones, measured: importing, moving through time, an edit, folding the rows open, saving. The numbers are in the notes of the run.
module.exports = async (h) => {
	const { attempt, menu } = require("./lib.cjs")(h); const M = require("./lib-models.cjs"); const { fs, path } = h, f = path.join(process.env.R6ANIM_DIR, "..", "Hundred.glb");
	await attempt("hundred", async () => {
		fs.writeFileSync(f, M.chain({ n: 100, len: .1, side: .3, sides: 40 })); await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type("Hundred"); await h.key("Enter"); await h.until(`__animator.store.doc.meta.name==="Hundred"`, 5000); await h.nap(200);
		h.queue.open.push(f); const t0 = Date.now(); await menu("/Import 3D Model/"); const ok = await h.until("__animator.store.doc.layers.length===1", 30000), took = Date.now() - t0; h.check("100 bones and 48,000 triangles come in", ok && (await h.doc()).layers[0].bones.length === 100, took + " ms");
		h.check("so many bones start folded", await h.js(`document.querySelectorAll("[data-name]").length`) === 1);
		await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["m1_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:k*d.comp.length/20,v:(k%2?4:-4)*(c==="y"?1:.5),inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`); await h.nap(400);
		const run = (code, n) => h.js(`(async()=>{const o=[];for(let i=0;i<${n};i++){const t=performance.now();${code};o.push(performance.now()-t);await new Promise(r=>requestAnimationFrame(r))}o.sort((a,b)=>a-b);return [o[o.length>>1],o[o.length-1]].map(x=>+x.toFixed(1))})()`);
		const s = "const s=__animator.store;", move = await run(`${s}s.setTime(s.doc.comp.length*((i*7)%60)/60)`, 40), edit = await run(`${s}s.apply(d=>({...d,statics:{...d.statics,"m1.position.x":i}}),"k")`, 20);
		await h.press('[data-twirl="m1"]'); await h.nap(300); h.check("unfolded, there is a row for each", await h.js(`document.querySelectorAll("[data-name]").length`) === 101); const open = await run(`${s}s.setTime(s.doc.comp.length*((i*7)%60)/60)`, 40), ring = await run(`${s}s.setTime(1);__animator.applyGizmo("m1_b50",[Math.cos(i/100),0,0,Math.sin(i/100)])`, 20);
		const t1 = Date.now(); await h.key("Ctrl+s"); await h.until("!__animator.store.dirty", 10000); const save = Date.now() - t1; const size = fs.statSync(await h.js("__animator.file.path()")).size;
		h.note(`100 bones, 48,012 triangles, 6,300 keys (middle / worst, ms): import ${took}; another time ${move}; an edit ${edit}; another time with all rows open ${open}; a ring's step with all rows open ${ring}; save ${save}, file ${Math.round(size / 1024)} KB`);
		h.check("another time is drawn within a frame at 30 a second", move[0] < 33, move); h.check("also with all rows open", open[0] < 33, open); h.check("a step of a ring is drawn within a frame at 30 a second", ring[0] < 33, ring); h.check("saving takes less than 1 s", save < 1000, save);
	});
};
