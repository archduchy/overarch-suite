// The gear of the Settings button can be seen in both themes: at rest, under the pointer (where the glass has a light of its own) and in the light theme also while Settings is open (in dark that blue is the kit's own, unchanged).
module.exports = async (h) => {
	const { attempt } = require("./lib-studio.cjs")(h);
	const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; }, con = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
	/** How far the strongest points of the drawn icon stand off the button round it: the middle of the best twentieth, so that one stray point counts for nothing. */
	const seen = async () => {
		const r = await h.js(`(()=>{const r=document.querySelector("#gear svg").getBoundingClientRect();return {x:Math.floor(r.left)-2,y:Math.floor(r.top)-2,width:Math.ceil(r.width)+4,height:Math.ceil(r.height)+4}})()`), b = (await h.win.webContents.capturePage(r)).toBitmap(), px = [];
		for (let i = 0; i < b.length; i += 4) px.push([b[i + 2], b[i + 1], b[i]]);
		const ground = [...px].sort((x, y) => lum(x) - lum(y))[px.length >> 1], c = px.map((p) => con(p, ground)).sort((x, y) => y - x); return +c[Math.floor(c.length / 40)].toFixed(2);
	};
	await attempt("gear", async () => {
		const away = async () => { await h.mouse("mouseMoved", 500, 400); await h.nap(700); }, over = async () => { await h.mouse("mouseMoved", ...await h.at("#gear")); await h.nap(700); };
		for (const t of ["dark", "light"]) {
			await h.js(`Look.theme("${t}")`); await away(); const rest = await seen(); h.check(`${t}: at rest the gear stands out (7 at least)`, rest >= 7, rest);
			await over(); const under = await seen(); h.check(`${t}: under the pointer too`, under >= 7 && await h.js(`document.querySelector("#gear").matches(":hover")`), under); await h.shot("gear-" + t);
			if (t === "light") { await h.press("#gear"); await h.nap(800); await over(); const on = await seen(); h.check(`${t}: and blue while Settings is open (3 at least)`, on >= 3, on); await h.shot("gear-on-" + t); await h.press("#gear"); await h.nap(700); }
		}
		await h.js(`Look.theme("dark")`); await away();
	});
};
