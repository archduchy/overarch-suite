// Select, Razor, Slip and Draw in the Sound view's bar: one joined bar with the chosen one lit, an icon before each name. Where the bar is narrow the names give way before the icons, never the other way round. The switches beside them have bodies: sound-switches.cjs.
const J = JSON.stringify, TOOLS = [["select", "Select", "v"], ["razor", "Razor", "c"], ["slip", "Slip", "y"], ["draw", "Draw", "p"]], THREE = ["Guide Lines", "Waveforms", "Scrub Sound"], BEFORE = { 1280: [], 1000: THREE, 800: [...THREE, "Snap", "Sound Keys"] };
module.exports = async (h) => {
	const Y = require("./lib-sound.cjs")(h), { S, wait } = Y, { attempt, fresh, K, P } = require("./lib.cjs")(h), { path } = h; await h.js("window.__animator.quiet=true;0"); const faults = await Y.faults();
	const seen = () => h.js(`[...document.querySelectorAll(".sv-tools>button")].map(b=>{const i=getComputedStyle(b,"::before"),r=b.getBoundingClientRect(),n=b.querySelector(".sv-tool-name"),w=n?.getBoundingClientRect();return {tool:b.dataset.tool,text:b.textContent,label:b.getAttribute("aria-label"),title:b.title,on:b.getAttribute("aria-pressed"),lit:b.classList.contains("on"),there:r.width>0,name:w?.width>0,icon:/^url\\(/.test(i.maskImage)&&parseFloat(i.width)>=10?i.maskImage:null,gap:w?.width?w.left-r.left-parseFloat(getComputedStyle(b).paddingLeft)-parseFloat(i.width):null,whole:b.scrollWidth<=b.clientWidth+1,slider:!!b.querySelector(".switch")}})`);
	h.win.setContentSize(1920, 900); await wait(300); await fresh({ [P]: [K(0, 0), K(2, 30)] }, { fps: 30, length: 4, workArea: [0, 4] }); await Y.open(); await h.js(`${S}.setPref("panel","")`); await wait(400);
	await attempt("how they look", async () => {
		const s = await seen(); h.check("one joined bar of four, each with its icon before its name", J(s.map((x) => x.text)) === J(TOOLS.map((t) => t[1])) && s.every((x) => x.there && x.name && x.icon && x.gap >= 3 && x.whole) && new Set(s.map((x) => x.icon)).size === 4 && await h.js(`document.querySelector(".sv-tools").classList.contains("seg")`), s); h.check("no slider in them", s.every((x) => !x.slider));
		h.check("the tip says the name, what it does and the key", s.every((x, i) => x.title.startsWith(`${x.text}: `) && x.title.endsWith(`(${TOOLS[i][2].toUpperCase()})`) && x.label === x.text), s.map((x) => x.title));
	});
	await attempt("one is chosen", async () => {
		const only = async (t) => (await seen()).every((x) => (x.on === "true") === (x.tool === t) && x.lit === (x.tool === t)) && await h.js(`${S}.tool`) === t;
		for (const [t, name] of [...TOOLS].reverse()) { await h.click(...await Y.centre(`.sv-tools [data-tool=${t}]`)); await wait(150); const one = await only(t); await h.click(...await Y.centre(`.sv-tools [data-tool=${t}]`)); await wait(150); h.check(`${name}: a click lights it alone, a second one changes nothing`, one && await only(t)); }
		for (const [t, name, key] of [...TOOLS].reverse()) { await h.key(key); await wait(150); h.check(`${name}: its key ${key.toUpperCase()} too`, await only(t)); }
	});
	// from the pixels the window paints: the chosen one's ground against the joined bar's own, and its icon and name on it
	await attempt("the chosen one is clear", async () => {
		const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; }, ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
		const pixel = async (x, y) => { const img = await h.win.webContents.capturePage({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 }), [b, g, r] = img.toBitmap(); return [r, g, b]; };
		for (const theme of ["dark", "light"]) {
			await h.js(`Look.theme(${J(theme)});0`); const got = [];
			for (const [t] of TOOLS) {
				await h.js(`${S}.setTool(${J(t)});0`); await wait(700);
				const spots = await h.js(`[...document.querySelectorAll(".sv-tools>button")].map(b=>{const r=b.getBoundingClientRect(),c=document.createElement("canvas").getContext("2d",{willReadFrequently:true});c.fillStyle=getComputedStyle(b).color;c.fillRect(0,0,1,1);return {tool:b.dataset.tool,x:r.left+3,y:r.top+r.height/2,ink:[...c.getImageData(0,0,1,1).data].slice(0,3)}})`);
				const on = spots.find((s) => s.tool === t), other = spots.find((s) => s.tool !== t), ground = await pixel(on.x, on.y), bar = await pixel(other.x, other.y); got.push({ tool: t, ground: +ratio(ground, bar).toFixed(2), words: +ratio(on.ink, ground).toFixed(2) });
			}
			h.note(`${theme}: chosen ground against the bar's ${got.map((x) => x.ground).join(" ")}, its icon and name on it ${got.map((x) => x.words).join(" ")}`); h.check(`${theme}: the chosen tool's ground has at least 3 to 1 against the bar's`, got.every((x) => x.ground >= 3), got); h.check(`${theme}: its icon and name have at least 4.5 to 1 on it`, got.every((x) => x.words >= 4.5), got);
		}
		await h.js(`Look.theme("dark");${S}.setTool("select");0`); await wait(200);
	});
	await attempt("where it is narrow", async () => {
		const bad = [], where = []; for (let w = 1920; w >= 800; w -= 40) { h.win.setContentSize(w, 720); await wait(250); const s = await seen(), names = s.filter((x) => x.name).length, there = s.filter((x) => x.there), all = await h.js(`(()=>{const b=document.querySelector(".sv-bar"),R=b.getBoundingClientRect();return [[...b.querySelectorAll(":scope>*,.seg button")].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.right<=R.right+.5}),b.scrollWidth<=b.clientWidth]})()`); where.push([w, names]); if (there.length !== 4 || ![0, 4].includes(names) || !s.every((x) => x.icon && x.whole) || !all.every(Boolean)) bad.push([w, names, all, s.map((x) => [x.there, x.whole])]); }
		h.check("1920 to 800 wide: all four with their icons, all names or none, and nothing cut off", !bad.length, bad); const first = where.findIndex((x) => x[1] === 0); h.check("the names go once, and stay away", where[0][1] === 4 && first > 0 && where.slice(first).every((x) => x[1] === 0), where); h.note(`names down to ${where[first - 1]?.[0]}`);
		for (const w of [1280, 1000, 800]) { h.win.setContentSize(w, 720); await wait(400); const gone = await h.js(`[...document.querySelectorAll(".sv-bar>.btn,.sv-panels button")].filter(b=>!b.getClientRects().length&&!b.matches(".sv-tool-now,.sv-more")).map(b=>b.getAttribute("aria-label")??b.textContent)`); h.check(`${w} wide: no more in the list than before the buttons had bodies, besides Export…`, gone.every((x) => BEFORE[w].includes(x) || w < 1280 && x === "Export…"), gone); h.note(`${w}: in the list: ${gone.join(", ") || "nothing"}`); for (const theme of ["dark", "light"]) { await h.js(`Look.theme(${J(theme)});0`); await wait(250); h.note(path.basename(await h.shot(`sound bar ${w} ${theme}`))); } await h.js(`Look.theme("dark");0`); }
	});
	const wrong = await faults(); h.check("no fault in the page", !wrong?.length, wrong);
};
