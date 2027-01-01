// What lies on top of something else at the edges of the lower panel: the x of a tab beside its name, the timeline's zoom slider under the last row in sight.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-shake.cjs")(h), { attempt, fresh, K } = L, size = async (w, t) => { await (w ? h.send("Emulation.setDeviceMetricsOverride", { width: w, height: t, deviceScaleFactor: 1, mobile: false }) : h.send("Emulation.clearDeviceMetricsOverride")); await h.nap(300); };
	const rows = Object.fromEntries(["RightShoulder", "LeftShoulder", "RightHip", "LeftHip", "Neck"].flatMap((j) => ["pitch", "yaw", "roll"].map((a) => [`${j}.rotation.${a}`, [K(0, 0), K(.5, 20), K(1, 0)]])));
	await attempt("the x of a tab", async () => {
		await fresh(rows); const ids = await h.js(`[...document.querySelectorAll(".dock-tab")].filter(t=>t.offsetParent).map(t=>t.dataset.tab)`), over = []; h.check("there are tabs with an x", ids.length >= 4, ids);
		for (const id of ids) {
			const c = await h.js(`(()=>{const r=document.querySelector('[data-tab="${id}"]').getBoundingClientRect();return[r.left+10,r.top+r.height/2]})()`); await h.mouse("mouseMoved", ...c); await h.nap(60);
			const r = await h.js(`(()=>{const t=document.querySelector('[data-tab="${id}"]'),g=document.createRange();g.selectNodeContents(t.querySelector(".dock-name"));const n=g.getBoundingClientRect(),x=t.querySelector(".dock-x").getBoundingClientRect(),b=t.getBoundingClientRect();return{name:n.right,x:x.left,seen:x.width>0,end:b.right-x.right}})()`); if (!r.seen || r.x < r.name || r.end < 0) over.push([id, r]);
		}
		h.check("while the mouse is on a tab its x stands beside the whole name", over.length === 0, over); await h.mouse("mouseMoved", 600, 200);
	});
	await attempt("the zoom slider", async () => {
		const look = () => h.js(`(()=>{const T=__animator.timeline,z=document.querySelector(".tl-zoom input").getBoundingClientRect(),c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect(),o=document.querySelector(".tl-outline"),b=o.getBoundingClientRect(),over=[];let seen=0;
			for(const id of ${J(Object.keys(rows))})for(const t of [0,.5,1]){const p=T.keyXY(id,t);if(!p)continue;seen++;/* what is seen of the key: it is cut off where the rows end */if(Math.min(p[1]+6,b.top+o.clientHeight)>z.top-3)over.push([id,t,p[1],z.top])}
			// the strip itself, without the playhead's line at its left: one colour, nothing of a row is drawn into it
			const v=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent),d=v.height/c.height,y0=Math.ceil((b.top+o.clientHeight-c.top+2)*d),n=Math.max(0,v.height-y0),px=n?new Uint32Array(v.getContext("2d").getImageData(Math.round(40*d),y0,v.width-Math.round(40*d),n).data.buffer):[];let drawn=n?0:-1;for(const q of px)if(q!==px[0])drawn++;
			const last=[...document.querySelectorAll(".tl-row")].at(-1).getBoundingClientRect();return{seen,over,drawn,slider:[z.top,z.bottom],canvas:c.bottom,list:b.top+o.clientHeight,last:last.bottom,left:last.bottom-(b.top+o.clientHeight),scroll:o.scrollTop}})()`);
		for (const [w, t] of [[1600, 1000], [1280, 700], [800, 500]]) {
			await size(w, t); await fresh(rows); await h.js(`document.querySelector(".tl-outline").scrollTop=0`); await h.nap(150); await h.key("u"); await h.nap(200); const bad = []; let seen = 0, r = null;
			for (let y = 0; y < 400; y += 9) { await h.js(`document.querySelector(".tl-outline").scrollTop=${y}`); await h.nap(40); r = await look(); seen += r.seen; if (r.over.length || r.drawn) bad.push([y, r.over[0], r.drawn]); if (r.scroll < y) break; }
			h.check(`${w} x ${t}: wherever the rows are scrolled, no key lies under the slider`, seen > 0 && bad.length === 0, { seen, bad: bad.slice(0, 3), r }); h.check(`${w} x ${t}: scrolled to the end the last row is whole, in the list and beside it`, r.last <= r.list + .6 && r.last <= r.slider[0], r); h.check(`${w} x ${t}: the slider is whole, in the middle of its strip`, Math.abs((r.slider[0] + r.slider[1]) / 2 - (r.list + r.canvas) / 2) <= 1 && r.list < r.slider[0] && r.canvas > r.slider[1], r);
		}
		await size(1600, 1000); await fresh(rows); await h.key("u"); await h.nap(200); const at = await h.js(`(()=>{const z=document.querySelector(".tl-zoom input").getBoundingClientRect(),v=()=>__animator.timeline.view?.();return[z.left+z.width/2,z.top+z.height/2]})()`), was = await h.js(`document.querySelector(".tl-zoom input").value`);
		await h.mouse("mousePressed", ...at); await h.mouse("mouseReleased", ...at); await h.nap(100); h.check("the slider still zooms", was === "0" && Number(await h.js(`document.querySelector(".tl-zoom input").value`)) > .3, was); await size(0, 0);
	});
};
