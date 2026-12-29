// K43: could maximise and full screen grow over 440 ms without native code? Numbers only, on the unseen window: how far the page is behind when the window is sized step by step,
// and how long the other way (a second window with a picture of the page) needs before anything can move.
module.exports = async (h) => {
	const W = h.win, { K, B, fresh, select } = require("../tests/lib.cjs")(h), mid = (a, q = .5) => +[...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))].toFixed(1);
	await fresh({ "RightShoulder.rotation.pitch": [K(0, 0, B), K(1, 30, B)] }); await select("RightShoulder"); const B0 = { x: -32000, y: -32000, width: 1200, height: 800 }, B1 = { x: -32000, y: -32000, width: 1920, height: 1040 };
	W.setBounds(B0); await h.nap(600); const ease = (t) => { let a = 0, b = 1; const f = (u, p, q) => 3 * (1 - u) ** 2 * u * p + 3 * (1 - u) * u * u * q + u ** 3; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (f(m, .35, .15) < t) a = m; else b = m; } return f((a + b) / 2, 0, 1); };
	const late = [], caught = [], steps = [], still = [];
	for (let n = 0; n < 6; n++) {
		const [from, to] = n % 2 ? [B1, B0] : [B0, B1]; await h.js(`(()=>{const me=window.__me={};window.__s=[];const f=(t)=>{window.__s.push([performance.timeOrigin+performance.now(),innerWidth,innerHeight]);if(window.__me===me)requestAnimationFrame(f)};requestAnimationFrame(f)})()`);
		const set = [], t0 = Date.now(); for (;;) { const t = Math.min(1, (Date.now() - t0) / 440), k = ease(t), w = Math.round(from.width + (to.width - from.width) * k), ht = Math.round(from.height + (to.height - from.height) * k); W.setBounds({ x: -32000, y: -32000, width: w, height: ht }); const now = performance.timeOrigin + performance.now(), c = W.getContentBounds(); set.push([now, c.width, c.height]); if (t >= 1) break; await h.nap(8); }
		await h.nap(500); const got = await h.js("(window.__me=null,window.__s)"); steps.push(set.length); const end = got.find((g) => Math.abs(g[1] - set.at(-1)[1]) <= 1 && Math.abs(g[2] - set.at(-1)[2]) <= 1); still.push(end ? end[0] - t0 - 440 : 999);
		const during = got.filter((g) => g[0] >= t0 && g[0] <= t0 + 460); let ok = 0; for (const g of during) { const s = set.filter((x) => x[0] <= g[0]).at(-1); if (s) { const d = Math.max(Math.abs(s[1] - g[1]), Math.abs(s[2] - g[2])); late.push(d); if (d <= 1) ok++; } } caught.push(100 * ok / Math.max(1, during.length));
		h.note(["run", n, "sizes set", set.length, "frames drawn by the page", during.length, "frames at the window's size %", Math.round(caught.at(-1))]);
	}
	h.note(["step by step: pixels the page is behind the window, middle and 95 of 100", mid(late), mid(late, .95), "late at the end, ms", mid(still)]);
	W.setBounds(B1); await h.nap(500); const cap = [], show = []; for (let i = 0; i < 6; i++) { let t = performance.now(); const img = await W.webContents.capturePage(); cap.push(performance.now() - t); t = performance.now(); const o = new h.electron.BrowserWindow({ x: -32000, y: -32000, width: 1920, height: 1040, frame: false, show: false, focusable: false, skipTaskbar: true, transparent: true }); await o.loadURL("data:text/html," + encodeURIComponent(`<body style="margin:0"><img id=i>`)); await o.webContents.executeJavaScript(`new Promise(r=>{const i=document.getElementById("i");i.onload=()=>i.decode().then(()=>requestAnimationFrame(()=>requestAnimationFrame(r)));i.src=${JSON.stringify("data:image/jpeg;base64," + img.toJPEG(92).toString("base64"))}})`); show.push(performance.now() - t); o.destroy(); }
	h.note(["with a picture in a second window: ms for the picture, ms until the second window shows it", mid(cap), mid(show), "at 60 frames a second one frame is 16.7"]);
	h.check("measured", late.length > 20, late.length);
};
