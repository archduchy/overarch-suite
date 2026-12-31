// The six weapon models are kept as text and read when a weapon is first shown (1.4.0): each comes whole, the second time too, and none is read before.
const J = JSON.stringify;
module.exports = async (h) => {
	const { fresh } = require("./lib-studio.cjs")(h);
	// points, triangles and the size of what is drawn, as 1.3.0 had them
	const WAS = { sword: [1132, 578, 0.9856, 5.6, 0.672], katana: [1747, 747, 0.8058, 5.5934, 0.6554], greatsword: [768, 466, 1.3312, 8, 0.715], wand: [4103, 7840, 0.1523, 2.809, 0.1517], staff: [18521, 29888, 0.9244, 7.3193, 0.4446], grimoire: [9916, 13224, 1.3986, 0.5551, 1.8917] };
	await h.js(`(()=>{const p=JSON.parse;window.__read=[];JSON.parse=function(t,...a){if(typeof t==="string"&&t.length>40000)__read.push(t.length);return p.call(this,t,...a)}})()`);
	const shown = (id) => h.js(`(async()=>{const {app,THREE}=await import("./studio/app.js"),b=new THREE.Box3();let points=0,triangles=0;for(const o of app.viewport.parts().objects("Weapon"))o.traverse(m=>{if(!m.isMesh)return;const g=m.geometry;points+=g.attributes.position.count;triangles+=(g.index?g.index.count:g.attributes.position.count)/3;g.computeBoundingBox();b.union(g.boundingBox)});return [points,triangles,...b.getSize(new THREE.Vector3()).toArray().map(n=>Math.round(n*1e4)/1e4)]})()`);
	const put = async (id) => { await h.store(`s.apply(d=>({...d,weapon:${J(id)}}),"w")`); await h.until(`!!__animator.partCF("Weapon")`, 15000); await h.nap(400); };
	await fresh({}, {}, { weapon: null }); await h.nap(300); h.check("without a weapon no model is read", (await h.js("__read.length")) === 0, await h.js("__read"));
	const got = {}; for (const id of ["sword", "katana", "greatsword", "wand", "staff", "grimoire"]) { await put(id); got[id] = await shown(id); h.check(`${id}: whole, as before`, J(got[id]) === J(WAS[id]), got[id]); }
	h.check("each was read once", (await h.js("__read.length")) === 6, await h.js("__read")); await put("staff"); h.check("shown again: the same, and not read again", J(await shown("staff")) === J(got.staff) && (await h.js("__read.length")) === 6);
	h.note(J(got));
};
