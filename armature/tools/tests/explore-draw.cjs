// pictures for the eye: both themes, work screen, dialogs, narrow window, missing picture
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), P = "p2";
	const shade = D.M.png(400, 300, (x, y) => { const r = Math.hypot(x - 200, y - 150); return r < 140 ? [240, 180 - (r >> 1), 60, 255] : [0, 0, 0, 0]; }), hill = D.M.png(960, 260, (x, y) => y > 90 + 60 * Math.sin(x / 120) ? [70, 140, 90, 255] : [0, 0, 0, 0]);
	const both = async (n) => { await h.nap(700); await h.settled(); await h.nap(300); await h.shot(n + "-dark"); await h.js(`document.documentElement.classList.toggle("light")`); await h.nap(500); await h.shot(n + "-light"); await h.js(`document.documentElement.classList.toggle("light")`); await h.nap(300); };
	await D.menu("/^New 2D Project/"); await D.fill("draw", { name: "Sunrise" }); await both("new"); await h.key("Escape"); await h.nap(200);
	await D.project("Sunrise", 960, 540, { background: "#a8d4f0", rate: 24 }); await both("empty");
	await D.bring(D.pic("Sun.png", shade), D.pic("Hill.png", hill)); await h.js(`(()=>{const n=document.querySelector('.tl-row [data-parent]');})()`);
	await D.statics({ "p1.position.x": 480, "p1.position.y": 250, "p2.position.y": 420, "p2.position.x": 480, "p1.rotation": 14 });
	await h.store(`s.apply(d=>({...d,tracks:{"p1.position.y":[${JSON.stringify(D.K(0, 420))},${JSON.stringify(D.K(1.5, 180, D.B))}]}}),"k");s.setTime(1.5)`);
	const names = await D.layers(); await D.select("p1"); await both("work");
	await h.press("[data-action=stage-settings]"); await both("settings"); await h.key("Escape"); await h.nap(200);
	await h.press('[data-lock="p2"]'); await h.press('[data-eye="p1"]'); await h.store(`s.apply(d=>({...d,layers:[...d.layers,{id:"p3",kind:"picture",name:"Bird",parent:null,asset:"${"ab".repeat(32)}",w:200,h:120,visible:true,locked:false}],statics:{...d.statics,"p3.position.x":760,"p3.position.y":130}}),"k")`); await h.nap(300); await both("flags");
	const X = require("./lib-export.cjs")(h); await X.open(); await both("export"); await h.key("Escape"); await h.nap(200);
	h.check("wide", true, JSON.stringify(await h.js(`[...document.querySelectorAll("[data-file],[data-action],.flat-zoom,.tl-row .name")].filter(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1).map(e=>[e.dataset.file??e.dataset.action??e.className,e.textContent.slice(0,40),e.scrollWidth,e.clientWidth])`)));
	h.win.setContentSize(940, 600); await h.nap(500); await both("small");
	h.check("narrow", false, JSON.stringify([names, await h.js(`[innerWidth,innerHeight,...[...document.querySelectorAll("[data-file],[data-action],.flat-zoom,.tl-row .name")].filter(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1).map(e=>[e.dataset.file??e.dataset.action??e.className,e.textContent.slice(0,40),e.scrollWidth,e.clientWidth])]`)]));
};
