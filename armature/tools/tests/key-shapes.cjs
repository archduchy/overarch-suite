// The keys in the timeline: whole pixels, one height, a middle line, darker halves where nothing moves, and the playhead exactly on them. Compared pixel by pixel with the numbers of the plan.
const REACH = { // how far a half reaches, from the middle row outwards
	1: { L: 1, n: 6, linear: [6, 5, 4, 3, 2, 1, 0], bezier: [1, 1, 2, 3, 4, 5, 6], auto: [6, 6, 6, 5, 5, 4, 2], hold: 5 },
	1.25: { L: 1, n: 8, linear: [8, 7, 6, 5, 4, 3, 2, 1, 0], bezier: [1, 1, 2, 3, 4, 5, 6, 7, 8], auto: [8, 8, 8, 7, 7, 6, 6, 4, 2], hold: 7 },
	1.5: { L: 2, n: 9, linear: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0], bezier: [2, 2, 2, 3, 4, 5, 6, 7, 8, 9], auto: [9, 9, 9, 8, 8, 7, 7, 6, 4, 2], hold: 7 },
	1.75: { L: 2, n: 10, linear: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], bezier: [2, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10], auto: [10, 10, 10, 9, 9, 9, 8, 7, 6, 5, 2], hold: 8 },
	2: { L: 2, n: 12, linear: [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], bezier: [2, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], auto: [12, 12, 12, 12, 11, 11, 10, 10, 9, 8, 7, 5, 3], hold: 10 }
};
const KINDS = ["linear", "bezier", "auto", "hold"];
/** The rows of a key by that table. */
function rowsOf(i, o, D) { const T = REACH[D], out = [], e = (k, d) => k === "hold" ? T.hold : T[k][d]; for (let r = 0; r < 2 * T.n + T.L; r++) { const d = r < T.n ? T.n - r : r < T.n + T.L ? 0 : r - T.n - T.L + 1; out.push([e(i, d), e(o, d)]); } return out; }
/** The whole picture of a key by the plan's rules: names of colours, null where the row shows. The edge = every pixel within L of the shape. */
function picture(k, state, D) {
	const { L, n } = REACH[D], S = 2 * n + 3 * L, rows = rowsOf(k.i, k.o, D), px = Array.from({ length: S }, () => Array(S).fill(null)), sel = state === "yes", full = sel ? "--tl-key-sel" : "--tl-key", dim = sel ? "--tl-key-sel-dim" : "--tl-key-dim", fill = [];
	rows.forEach(([a, b], r) => { for (let x = -a; x < L + b; x++) fill.push([x + n + L, r + L, x < 0 ? k.di ? dim : full : x >= L ? k.do ? dim : full : state === "part" ? "--tl-key-sel" : k.di && k.do ? dim : full]); });
	for (const [x, y] of fill) for (let i = -L; i <= L; i++) for (let j = -L; j <= L; j++) px[y + j][x + i] = state === "no" ? "--tl-key-line" : "--tl-key-sel-line";
	for (const [x, y, c] of fill) px[y][x] = c; return px;
}
/** `real`: the program itself runs at this scale (key-shapes-125.cjs and so on). Otherwise the page only plays it, and at 125 and 175 % such a page is shown a little stretched: what reaches the screen is looked at in the real runs. */
module.exports = async (h, real = 0) => {
	const { K, fresh, attempt, select, P, Y, R } = require("./lib.cjs")(h), J = JSON.stringify;
	const size = (D, w = 1600, ht = 1000) => h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: real ? 0 : D, mobile: false }).then(() => h.nap(250));
	const theme = async (t) => { await h.js(`Look.theme(${J(t)})`); await h.nap(120); };
	const names = ["--tl-key", "--tl-key-dim", "--tl-key-sel", "--tl-key-sel-dim", "--tl-key-line", "--tl-key-sel-line", "--tl-cti"];
	const colours = () => h.js(`(()=>{const s=getComputedStyle(document.documentElement);return Object.fromEntries(${J(names)}.map(n=>[n,s.getPropertyValue(n).trim()]))})()`);
	/** Pixels of the timeline's canvas round (client x, y), as #rrggbb, S by S, and where they start. */
	const grab = (x, y, L, n) => h.js(`(()=>{const c=document.querySelector(".tl-right>canvas"),b=c.getBoundingClientRect(),D=devicePixelRatio,X=Math.round((${x}-b.left)*D-${L}/2+1e-6)-${n}-${L},Y=Math.round((${y}-.5-b.top)*D-${L}/2+1e-6)-${n}-${L},S=${2 * n + 3 * L},d=c.getContext("2d").getImageData(X,Y,S,S).data,o=[];for(let r=0;r<S;r++){const l=[];for(let q=0;q<S;q++){const i=(r*S+q)*4;l.push("#"+[d[i],d[i+1],d[i+2]].map(v=>v.toString(16).padStart(2,"0")).join(""))}o.push(l)}return o})()`);
	const atKey = (id, t) => h.js(`__animator.timeline.keyXY(${J(id)},${t})`), atRow = (row, t) => h.js(`__animator.timeline.diamondXY(${J(row)},${t})`);
	/** Compares a key on the screen with the picture made from the plan. "" or the first difference. */
	async function compare(p, k, state, D, c) {
		const { L, n } = REACH[D], want = picture(k, state, D), got = await grab(p[0], p[1], L, n), bad = [];
		want.forEach((l, y) => l.forEach((w, x) => { const g = got[y][x]; if (w ? g !== c[w] : Object.values(c).includes(g) && g !== c["--tl-key-line"]) bad.push(`${x},${y}: ${g} for ${w}`); })); return bad.length ? `${bad.length}: ${bad[0]}` : "";
	}
	/** A piece of the page as it is shown (client px), enlarged with hard pixels, as a file to look at; and its pixels. */
	async function shown(D, r, name, zoom) {
		const s = await h.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }), img = h.electron.nativeImage.createFromBuffer(Buffer.from(s.data, "base64")), { width: W } = img.getSize(), b = img.toBitmap();
		const x0 = Math.round(r[0] * D), y0 = Math.round(r[1] * D), w = Math.round(r[2] * D), ht = Math.round(r[3] * D), out = Buffer.alloc(w * ht * zoom * zoom * 4);
		for (let y = 0; y < ht * zoom; y++) for (let x = 0; x < w * zoom; x++) b.copy(out, (y * w * zoom + x) * 4, ((y0 + Math.floor(y / zoom)) * W + x0 + Math.floor(x / zoom)) * 4, ((y0 + Math.floor(y / zoom)) * W + x0 + Math.floor(x / zoom)) * 4 + 4);
		h.fs.writeFileSync(h.path.join(process.env.R6T_OUT, name + ".png"), h.electron.nativeImage.createFromBitmap(out, { width: w * zoom, height: ht * zoom }).toPNG()); return { b, W, x0, y0 };
	}

	const plain = real ? async () => {} : attempt; // what one scale is enough for
	const scales = real ? [real] : [1, 1.25, 1.5, 1.75, 2]; if (real) { await size(real); h.check(`the program runs at ${real * 100} %`, await h.js("devicePixelRatio") === real, await h.js("devicePixelRatio")); }
	await plain("the shapes themselves", async () => {
		const got = await h.js(`(async()=>{const m=await import("./studio/key-shapes.js"),o={};for(const D of [1,1.25,1.5,1.75,2]){o[D]={size:m.keysSize(D)};for(const i of ${J(KINDS)})for(const u of ${J(KINDS)})o[D][i+" "+u]=m.keysRows(i,u,D)}return o})()`);
		for (const D of [1, 1.25, 1.5, 1.75, 2]) {
			const T = REACH[D], bad = []; for (const i of KINDS) for (const o of KINDS) { const g = got[D][i + " " + o]; if (J(g) !== J(rowsOf(i, o, D))) bad.push([i, o, g]); if (g.length !== 2 * T.n + T.L || J(g) !== J([...g].reverse()) || g.some(([a, b]) => a < 0 || b < 0)) bad.push([i, o, "not one height, upright or closed"]); }
			h.check(`${D * 100} %: all 16 pairs of halves have the plan's rows, ${2 * T.n + T.L} pixels high, the same up and down`, !bad.length && got[D].size.L === T.L && got[D].size.n === T.n, bad.slice(0, 2));
		}
		const near = await h.js(`(async()=>{const m=await import("./studio/key-shapes.js");return [.9,1.1,2.25,2.5,3].map(D=>["linear","bezier","auto","hold"].every(k=>m.keysRows(k,k,D).every(([a,b])=>Number.isInteger(a)&&a>=0&&a===b)))})()`); h.check("odd scales (90, 110, 225, 250, 300 %) give whole pixels too", near.every(Boolean), near);
	});

	// three kinds are made by hand; the round one comes with Auto Bezier (test auto-bezier)
	const three = ["linear", "bezier", "hold"], pairs = three.flatMap((i) => three.map((o) => [i, o])), T = (j) => 0.1 + j * 0.14;
	const row = (from) => pairs.map((_, j) => pairs[(j + from) % 9]).map(([i, o], j) => K(T(j), (j * 17) % 40, { inInterp: i, outInterp: o }));
	const dims = (keys, j) => ({ i: keys[j].inInterp, o: keys[j].outInterp, di: j === 0 || keys[j - 1].outInterp === "hold", do: j === keys.length - 1 });
	for (const t of ["dark", "light"]) for (const D of scales) await attempt(`round ${D} ${t}`, async () => {
		await size(D); await theme(t); const ease = { speed: 0, influence: 100 / 6 }, auto = { inInterp: "bezier", outInterp: "bezier", inEase: ease, outEase: ease, auto: true }, keys = [K(T(0), 5, auto), K(T(1), 5, auto), K(T(2), 5, { outInterp: "hold" }), K(T(3), 5, auto)]; await fresh({ [P]: keys }, {}, { schema: 4 }); await h.store("s.setTime(1.6)"); await h.nap(80);
		const c = await colours(), bad = [], want = [{ di: true, do: false }, { di: false, do: false }, null, { di: true, do: true }]; for (const [state, chosen] of [["no", []], ["yes", keys.map((k) => ({ id: P, t: k.t }))]]) { await select("RightShoulder", chosen); await h.nap(80); for (const j of [0, 1, 3]) { const e = await compare(await atKey(P, keys[j].t), { i: "auto", o: "auto", ...want[j] }, state, D, c); if (e) bad.push([state, j, e]); } }
		h.check(`${D * 100} % ${t}: Auto Bezier keys are round, pixel by pixel`, !bad.length, bad.slice(0, 3));
	});
	for (const t of ["dark", "light"]) for (const D of scales) await attempt(`on the screen ${D} ${t}`, async () => {
		await size(D); await theme(t); const keys = row(0); await fresh({ [P]: keys }); await h.store("s.setTime(1.6)"); await h.nap(80); const c = await colours(), bad = [];
		for (const [state, chosen] of [["no", []], ["yes", keys.map((k) => ({ id: P, t: k.t }))]]) { await select("RightShoulder", chosen); await h.nap(80); for (let j = 0; j < keys.length; j++) { const e = await compare(await atKey(P, keys[j].t), dims(keys, j), state, D, c); if (e) bad.push([state, pairs[j].join("-"), e]); } }
		h.check(`${D * 100} % ${t}: nine pairs, free and selected, are what the plan draws, pixel by pixel`, !bad.length, bad.slice(0, 3));
		// what the page shows is the canvas itself, not a stretched copy
		const p = await atKey(P, keys[4].t), { L, n } = REACH[D], S = 2 * n + 3 * L, inside = await grab(p[0], p[1], L, n), a = await atKey(P, keys[0].t), z = await atKey(P, keys[8].t);
		const { b, W } = await shown(D, [a[0] - 14, a[1] - 11 - 22, z[0] - a[0] + 28, 44], `keys ${D * 100} ${t}`, Math.max(2, Math.round(6 / D))), hex = (x, y) => { const i = (y * W + x) * 4; return "#" + [b[i + 2], b[i + 1], b[i]].map((v) => v.toString(16).padStart(2, "0")).join(""); };
		if (!real && D % .5) return; let best = 1e9; for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { const X = Math.round(p[0] * D) - n - L + dx, Y0 = Math.round(p[1] * D) - n - L + dy; let off = 0; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (hex(X + x, Y0 + y) !== inside[y][x]) off++; best = Math.min(best, off); }
		h.check(`${D * 100} % ${t}: the window shows those pixels as they are`, best === 0, best);
	});
	if (real) await attempt("odd widths", async () => {
		await theme("dark"); const bad = []; for (const D of scales) for (const w of [1601, 1602, 1603, 1605]) { await size(D, w, 1001); const keys = row(0); if (!bad.length && w === 1601) await fresh({ [P]: keys }); await h.nap(120); const r = await h.js(`(async()=>{const c=document.querySelector(".tl-right>canvas");const b=await new Promise(ok=>{const o=new ResizeObserver(l=>{o.disconnect();const s=l[0].devicePixelContentBoxSize[0];ok([s.inlineSize,s.blockSize])});o.observe(c,{box:"device-pixel-content-box"})});return [c.width,c.height,...b]})()`); if (r[0] !== r[2] || r[1] !== r[3]) bad.push([D, w, r]); }
		h.check("the canvas has as many pixels as it covers, at odd window sizes too", !bad.length, bad);
	});

	await plain("darker halves", async () => {
		await size(1); const D = 1;
		for (const t of ["dark", "light"]) {
			await theme(t); const c = await colours(), bad = [], see = async (what, p, k, state = "no") => { const e = p ? await compare(p, k, state, D, c) : "not on the screen"; if (e) bad.push([what, e]); };
			const L = "linear", E = "bezier", H = "hold";
			await fresh({ [P]: [K(0.2, 0), K(0.5, 10), K(0.8, 5, { outInterp: H }), K(1.1, 9), K(1.4, 0)] }); await h.store("s.setTime(1.8)"); await h.nap(80);
			await see("first", await atKey(P, 0.2), { i: L, o: L, di: 1, do: 0 }); await see("middle", await atKey(P, 0.5), { i: L, o: L, di: 0, do: 0 }); await see("before a hold", await atKey(P, 0.8), { i: L, o: H, di: 0, do: 0 }); await see("after a hold", await atKey(P, 1.1), { i: L, o: L, di: 1, do: 0 }); await see("last", await atKey(P, 1.4), { i: L, o: L, di: 0, do: 1 });
			await fresh({ [P]: [K(0.5, 10, { outInterp: E, inInterp: E })] }); await h.store("s.setTime(1.8)"); await h.nap(80); await see("alone", await atKey(P, 0.5), { i: E, o: E, di: 1, do: 1 }); await select("RightShoulder", [{ id: P, t: 0.5 }]); await h.nap(80); await see("alone, selected", await atKey(P, 0.5), { i: E, o: E, di: 1, do: 1 }, "yes");
			// two channels in one row: the shape comes from the one that moves
			await fresh({ [P]: [K(0.2, 0, { outInterp: E }), K(0.6, 9, { inInterp: E, outInterp: H }), K(1, 3)], [Y]: [K(0.6, 0, { inInterp: H, outInterp: L }), K(1, 9, { inInterp: L, outInterp: E }), K(1.3, 4, { inInterp: E })], ["LeftHip.rotation.pitch"]: [K(0.1, 0), K(1.3, 8), K(1.5, 1)] }); await h.store("s.setTime(1.8)"); await h.nap(80);
			await see("two: eased comes in, the other starts here", await atKey(P, 0.6), { i: E, o: E, di: 0, do: 0 }); // out: hold and linear differ
			await see("two: only the second one moves", await atKey(P, 1), { i: L, o: E, di: 0, do: 0 }); await see("two: the last", await atKey(Y, 1.3), { i: E, o: L, di: 0, do: 1 });
			await see("All: the first moment", await atRow("All", 0.1), { i: L, o: L, di: 1, do: 0 }); await see("All: a last beside a middle", await atRow("All", 1.3), { i: E, o: L, di: 0, do: 0 }); await see("All: the last moment", await atRow("All", 1.5), { i: L, o: L, di: 0, do: 1 });
			await select("RightShoulder", [{ id: P, t: 1 }]); await h.nap(80); await see("partly selected", await atKey(P, 1), { i: L, o: E, di: 0, do: 0 }, "part");
			h.check(`${t}: halves are dark where nothing moves, in single rows, shared rows and All`, !bad.length, bad);
		}
		const before = J((await h.doc()).tracks); await h.nap(100); h.check("nothing of it is in the animation", J((await h.doc()).tracks) === before && !/dim|live/i.test(before), null);
	});

	await attempt("the playhead stands on the keys", async () => {
		await theme("dark"); const c = await colours(), odd = Array.from({ length: 40 }, (_, i) => (2 + i * 3 - (i % 3 === 1)) / 60); let n = 0; const bad = [];
		for (const D of scales) {
			await size(D); await fresh({ [P]: odd.map((t) => K(t, 0)) }); await h.key("+"); await h.nap(60);
			const l = await h.js(`(async()=>{const s=__animator.store,c=document.querySelector(".tl-right>canvas"),x=c.getContext("2d"),D=devicePixelRatio,L=Math.max(1,Math.round(D)),out=[],hex=(d,i)=>"#"+[d[i],d[i+1],d[i+2]].map(v=>v.toString(16).padStart(2,"0")).join("");for(const t of ${J(odd)}){s.setTime(t);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const p=__animator.timeline.keyXY(${J(P)},t),b=c.getBoundingClientRect();if(!p||p[0]<b.left+12||p[0]>b.right-12)continue;const y=Math.round((p[1]-b.top)*D),y0=Math.round((p[1]-b.top+9)*D),a=x.getImageData(0,y0,c.width,1).data,k=x.getImageData(0,Math.round((p[1]-b.top-.5)*D-L/2),c.width,1).data,cti=[],fill=[];for(let i=0;i<c.width;i++){if(hex(a,i*4)===${J(c["--tl-cti"])})cti.push(i)}let i=cti[0];const own=(j)=>[${J(c["--tl-key"])},${J(c["--tl-key-dim"])}].includes(hex(k,j*4));let q=i,w=i;while(own(q-1))q--;while(own(w+1))w++;out.push([t,cti.length,q-i,w-i-(L-1)])}return out})()`);
			for (const [t, wide, a, b] of l) { n++; if (wide !== REACH[D].L || -a !== REACH[D].n || b !== REACH[D].n) bad.push([D, t, wide, a, b]); }
		}
		h.check("at odd times and every scale the line is as wide as the middle of the key and stands exactly on it", n >= scales.length * 30 && !bad.length, [n, bad.slice(0, 4)]);
		if (real) return; await size(1); await fresh({ [P]: [K(0.5, 0), K(1, 9), K(1.5, 0)] }); await h.store("s.setTime(1)"); await h.nap(80); const e = await compare(await atKey(P, 1), { i: "linear", o: "linear", di: 0, do: 0 }, "no", 1, c); h.check("the line goes under the key", !e, e);
	});

	await plain("the mouse on a key", async () => {
		await size(1); await theme("dark"); const c = await colours(); await fresh({ [P]: [K(0.5, 0), K(1, 9), K(1.5, 0)] }); await h.store("s.setTime(0.2)"); const p = await atKey(P, 1), edge = async () => (await grab(p[0], p[1], 1, 6))[7][0];
		const a = await edge(); await h.mouse("mouseMoved", p[0] + 3, p[1]); await h.nap(80); const b = await edge(); await h.mouse("mouseMoved", p[0] + 40, p[1]); await h.nap(80); const d = await edge(); h.check("its edge takes the selection's colour while the mouse is on it, and only then", a === c["--tl-key-line"] && b === c["--tl-key-sel"] && d === a, [a, b, d]);
		const hits = []; for (const [dx, dy] of [[6.6, 0], [-6.6, 0], [0, 7.6], [8.6, 0], [-8.6, 0], [0, 9.4]]) { await select("RightShoulder"); await h.click(p[0] + dx, p[1] + dy); hits.push((await h.st()).sel.keys.length); } h.check("it is taken at 7 px to the side and 8 px up and down, no further", J(hits) === "[1,1,1,0,0,0]", hits);
	});
	await plain("close together", async () => {
		await size(1); await theme("dark"); const c = await colours(); await fresh({ [P]: Array.from({ length: 30 }, (_, i) => K(0.5 + i / 60 / 2, i % 2 * 9)) }); await h.store("s.setTime(0.1)"); await h.nap(80); const a = await atKey(P, 0.5 + 10 / 120), px = await grab(a[0], a[1], 1, 6);
		h.check("keys that overlap keep their whole middle row: no edge cuts into a neighbour", px[7].every((v) => v === c["--tl-key"]), px[7]); await shown(1, [a[0] - 60, a[1] - 11, 150, 22], "keys close", 6);
	});
	await plain("the owner's two rows", async () => {
		// "keys of one animation look different": a preset on some of the keys, then two rows beside each other
		await size(1.25); await theme("dark"); const v = [0, 0.2, 0.5, 0.75, 1.1, 1.4]; await fresh({ [P]: v.map((t, i) => K(t, i % 2 * 30)), ["LeftShoulder.rotation.pitch"]: v.map((t, i) => K(t, i % 2 * -30)) });
		await select("RightShoulder", v.slice(1, 4).map((t) => ({ id: P, t }))); await h.key("F9"); await h.nap(100); await select("LeftShoulder", [{ id: "LeftShoulder.rotation.pitch", t: 0.5 }]); await h.nap(120);
		const heights = []; const c = await colours(), k = (await h.doc()).tracks[P]; for (let j = 0; j < v.length; j++) heights.push(await compare(await atKey(P, v[j]), { i: k[j].inInterp, o: k[j].outInterp, di: j === 0, do: j === 5 }, "no", 1.25, c)); h.check("after Easy Ease on some of them, all keys of the row still have one height and the plan's shapes", heights.every((e) => !e) && k.some((q) => q.outInterp === "bezier") && k.some((q) => q.outInterp === "linear"), heights);
		const p = await atKey(P, 0), q = await atKey("LeftShoulder.rotation.pitch", 1.4), y = Math.min(p[1], q[1]) - 12; await shown(1.25, [p[0] - 12, y, q[0] - p[0] + 24, Math.abs(p[1] - q[1]) + 24], "two rows", 4);
	});
};
