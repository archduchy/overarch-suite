// Pictures of the camera of an animation (1.6.0), in both themes: none yet, looked through, moving with the view, left again, and the bar in a narrow window. Run it through tools/look/locked.sh.
module.exports = async (h) => {
	const { K, fresh, attempt, select, P } = require("../tests/lib-studio.cjs")(h), J = JSON.stringify, was = h.win.getContentSize();
	for (const theme of ["dark", "light"]) await attempt(theme, async () => {
		await h.js(`Look.theme(${J(theme)})`); await h.nap(700); const shot = async (n) => { await h.nap(450); await h.shot(`${theme}-${n}`); }; await fresh({ [P]: [K(0, 0), K(1, 90)] }); await shot("1-none");
		await h.press('[data-camera="look"]'); await h.press('[data-camera="key"]'); await shot("2-through"); await h.press('[data-camera="lock"]'); await shot("3-moves"); h.win.setContentSize(1000, 620); await shot("4-narrow"); await h.key("Escape"); await shot("5-left"); h.win.setContentSize(...was); await h.nap(300);
		await select(null); await h.js(`import("./assets/index-BarETlm1.js").then(a=>{const c=a.animCamAt(a.store.doc,0).camera.cf.p;a.viewport.setCamera({...a.camera.get(),position:[c[0]+7,c[1]+2.5,c[2]-1],poi:[c[0]*.6,c[1]*.9,c[2]*.6]})})`); await shot("6-its-drawing");
		const n = await h.js(`(()=>{const r=document.querySelector('[data-name="cam"]').getBoundingClientRect();return [r.left+12,r.top+r.height/2]})()`); await h.click(...n, { button: "right" }); await shot("7-row-menu"); await h.key("Escape"); await h.nap(150);
		h.win.setContentSize(800, 500); await h.nap(300); await h.press('[data-camera="look"]'); await shot("8-smallest"); h.win.setContentSize(...was); await h.nap(300); const X = require("../tests/lib-export.cjs")(h); await X.open(); await X.set({ kind: "mp4", view: "camera", size: "own", w: "360", h: "640" }); await shot("9-tall-export"); await X.set({ size: "1280x720" }); await h.key("Escape"); await h.store(`s.apply(d=>{const[k]=d.tracks["cam.zoom"];return{...d,tracks:{...d.tracks,"cam.zoom":[k,{...k,t:1,v:20}]}}},"a second key");s.setSelection({layer:"cam",props:["cam.zoom"],keys:[]})`); await h.key("Shift+F3"); await shot("10-graph"); await h.key("Shift+F3"); await h.nap(500);
	});
};
