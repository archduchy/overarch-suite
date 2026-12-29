// How much of the work the window shows: the 3D view, the timeline, and which rows of the right column are whole without scrolling. Not a test: numbers for comparing versions.
module.exports = async (h) => {
	const { K, B, fresh, select } = require("../tests/lib.cjs")(h), S = require("../tests/lib-studio.cjs")(h);
	const size = async (w, ht) => { await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await h.nap(400); };
	const look = () => h.js(`(()=>{const R=(s)=>{const r=document.querySelector(s).getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]};const side=document.querySelector("#side"),b=side.getBoundingClientRect();side.scrollTop=0;
		const rows=[...side.querySelectorAll(".panel h2,.panel .row,.panel .takes,.panel textarea,.panel .mcp-hint")].filter(e=>e.offsetParent&&e.getBoundingClientRect().height>0);const whole=rows.filter(e=>e.getBoundingClientRect().bottom<=b.bottom+.5),last=whole.at(-1);
		const label=(e)=>e&&(e.closest(".panel").dataset.panel+": "+(e.querySelector(".lbl,.btn")??e).textContent.trim().slice(0,24));
		return {view:R("#viewport"),side:R("#side"),bottom:R("#bottom"),whole:whole.length,of:rows.length,last:label(last),content:side.scrollHeight,panels:[...side.querySelectorAll(".panel")].filter(p=>p.offsetParent).map(p=>p.dataset.panel+" "+Math.round(p.getBoundingClientRect().height)).join(", "),tlRows:Math.floor((document.querySelector(".tl-right").getBoundingClientRect().height-40)/22)}})()`);
	await fresh({ "RightShoulder.rotation.pitch": [K(0, 0, B), K(1, 30, B)] }); await select("RightShoulder");
	for (const [w, ht] of [[1600, 1000], [1600, 961], [1067, 667], [1067, 628], [800, 500], [800, 461]]) { await size(w, ht); h.note(JSON.stringify([`animation ${w}x${ht}`, await look()])); }
	await size(1600, 1000); await S.newScene("Room"); await h.js(`document.querySelector('[data-command="newCamera"]').click()`); await h.nap(300); h.note(JSON.stringify(["scene 1600x1000", await look()]));
	if (process.env.R6T_ROWS) h.note(JSON.stringify(await h.js(`[...document.querySelectorAll("#side .panel *")].filter(e=>e.offsetParent).map(e=>{const r=e.getBoundingClientRect();return [e.tagName+"."+e.className,Math.round(r.y),Math.round(r.height),e.children.length?"":e.textContent.slice(0,18)]})`)));
	h.check("measured", true);
};
