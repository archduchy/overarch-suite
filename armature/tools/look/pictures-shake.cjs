// Pictures of the Shake panel (0.11.0) in both themes, wide and narrow, and what sticks out of it. Run it through locked.sh.
module.exports = async (h) => {
	const L = require("../tests/lib-shake.cjs")(h), { fs, path } = h, { fresh, K, choose, press, type } = L, J = JSON.stringify;
	const size = async (w, ht) => { await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await h.nap(500); };
	const shot = async (n) => { await h.js(`document.querySelector('[data-panel="shake"]').scrollIntoView({block:"end"})`); await h.nap(400); fs.writeFileSync(path.join(process.env.R6T_OUT, n + ".png"), Buffer.from((await h.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
	const out = async (n) => { const o = await h.js(`(()=>{const p=document.querySelector('[data-panel="shake"]'),b=p.getBoundingClientRect(),l=[];for(const e of p.querySelectorAll("*")){if(!e.offsetParent)continue;const r=e.getBoundingClientRect();if(r.right>b.right-9.5||r.left<b.left-.5+(e.closest(".shake-fold")?0:9.5)||(e.scrollWidth>e.clientWidth+1&&!e.matches(".shake-name")&&e.clientWidth>0&&getComputedStyle(e).display!=="inline"))l.push(e.tagName+"."+e.className+" "+(e.dataset.shake??e.textContent.slice(0,20))+" "+[r.left-b.left,b.right-r.right,e.scrollWidth-e.clientWidth].map(Math.round))}return l})()`); h.check(`nothing sticks out: ${n}`, o.length === 0, o); };
	for (const [name, w, ht] of [["wide", 1600, 1000], ["narrow", 640, 700]]) {
		await size(w, ht);
		await fresh({ "RightShoulder.rotation.pitch": [K(0, 0), K(1, 60)] });
		for (const theme of ["dark", "light"]) { await h.js(`Look.theme(${J(theme)})`); await h.nap(700); await choose("RightShoulder"); await shot(`${name}-${theme}-1-none`); await press("add"); await type("amplitude", 1000); await press("amplitude-keys"); await shot(`${name}-${theme}-2-added`); await out(`${name} ${theme}`); await press("axes"); await type("frequency", 25); await type("rotation-X-size", 359.9); await shot(`${name}-${theme}-3-axes`); await out(`${name} ${theme}, open`); await press("axes"); await press("remove"); }
	}
};
