// File > Export… in pixel mode: whole sizes only, every pixel a chosen colour or see-through, and the folder for Easel, judged by Easel's own checks (only read) where it is on this PC.
const J = JSON.stringify, { spawnSync } = require("node:child_process");
module.exports = async (h) => {
	const P = require("./lib-pixel.cjs")(h), X = require("./lib-export.cjs")(h), { check, fs, path } = h, { attempt, tool, colour, line, click, judge, count } = P, f = (n) => path.join(X.out, n);
	const L = ["#101018", "#ff0000", "#00a000", "#0000ff"], [K, R, G, B] = L, img = (p, k = 1, list = L) => { const i = X.image(p); return judge(i.b, i.w, i.h, list, k); };
	const into = async (name, o) => { const d = f(name); fs.mkdirSync(d, { recursive: true }); await X.open(); await X.set(o); h.queue.open.push(d); await X.go(); const m = await X.end(); return { m, d, sub: fs.readdirSync(d).map((n) => path.join(d, n)) }; };
	await P.pixels("Hop", 24, 16); await P.colours(L); await h.store("s.apply(d=>({...d,comp:{...d.comp,fps:12,length:1,loop:true,workArea:[0,1]}}),'c')"); await tool("brush"); await colour(R); await line([5.5, 5.5], [15.5, 11.5]);
	for (let i = 1; i < 6; i++) { await h.store(`s.setTime(${i}/6)`); await h.key("F7"); await colour(L[i % 4]); await click(4.5 + i, 4.5); await line([5.5, 8.5 + i % 3], [12.5, 5.5]); }
	await attempt("sizes", async () => {
		await X.open(); const opts = await h.js(`[...document.querySelectorAll('[data-dialog="export"] [data-export="size"] option')].map(o=>o.value)`), kinds = await h.js(`[...document.querySelectorAll('[data-dialog="export"] [data-export="kind"] option')].map(o=>o.value)`); check("whole multiples of the stage, and Easel among the kinds", opts.includes("x1") && opts.includes("x4") && !opts.includes("1920x1080") && kinds.includes("easel"), J([opts, kinds]));
		await X.set({ kind: "series", size: "own", w: "20", h: "10" }); check("smaller than the stage is refused in words", /smaller than its stage/.test(await X.says()), await X.says()); await h.key("Escape"); await h.nap(150);
	});
	await attempt("pictures and sheet", async () => {
		for (const k of [1, 4]) { const { d, m } = await into(`s${k}`, { kind: "series", size: `x${k}`, rate: "own" }), one = fs.readdirSync(d)[0], l = fs.readdirSync(path.join(d, one)).sort(), all = l.map((n) => img(path.join(d, one, n), k)); check(`a series ${k} times as large: 12 pictures, all hard pixels in chosen colours`, l.length === 12 && all.every((p) => p.ok && p.w === 24 * k), J([l.length, m, all.map((p) => [p.off, p.soft, p.uneven]).slice(0, 3)])); }
		await X.make({ kind: "sheet", size: "x2", rate: "own", columns: "4" }, f("sheet.png")); const s = img(f("sheet.png"), 2); check("a sprite sheet too", s.ok && s.w === 4 * 48 && s.h === 3 * 32, J([s.w, s.h, s.off, s.soft, s.uneven]));
		const odd = await into("own", { kind: "series", size: "own", w: "100", h: "70", rate: "own" }), one = fs.readdirSync(odd.d)[0], p = img(path.join(odd.d, one, fs.readdirSync(path.join(odd.d, one))[0])); check("a size of one's own: as large as whole pixels allow, in the middle", p.ok && p.px[0] === null && count(p, R) % 16 === 0 && count(p, R) > 0, J([p.off, p.soft, count(p, R)]));
	});
	await attempt("video", async () => {
		const m = await X.make({ kind: "mp4", size: "x8", rate: "own", back: "own", colour: "#ffffff" }, f("Hop.mp4")).catch((e) => String(e)); check("an mp4 is made", /Exported/.test(m), m); if (X.has) { const q = X.probe(f("Hop.mp4")); check("192 × 128, 12 a second, 12 pictures", q.w === 192 && q.h === 128 && q.frames === 12, J(q)); }
	});
	await attempt("for Easel", async () => {
		const before = J(await h.doc()), { m, d } = await into("easel", { kind: "easel" }), dirs = fs.readdirSync(d), name = dirs[0], files = fs.readdirSync(path.join(d, name)).sort(); check("one folder with a sheet, its .json and a GIF, named after it", dirs.length === 1 && name === "Hop" && J(files) === J(["Hop_1x.gif", "Hop_sheet.json", "Hop_sheet.png"]), J([dirs, files, m]));
		const at = (n) => path.join(d, name, name + n), meta = JSON.parse(fs.readFileSync(at("_sheet.json"), "utf8")), s = img(at("_sheet.png")); check("the sheet: 8 across at its own size, every pixel chosen or see-through", s.ok && s.w === 8 * 24 && s.h === 2 * 16, J([s.w, s.h, s.off, s.soft]));
		check("the .json says what is in it", meta.name === "Hop" && meta.frame_w === 24 && meta.frame_h === 16 && meta.columns === 8 && meta.frames === 12 && meta.scale === 1 && meta.fps === 12 && meta.duration_ms.length === 12 && J(meta.duration_ms.slice(0, 4)) === "[80,80,90,80]" && meta.total_ms === 1000, J(meta).slice(0, 300)); const used = new Set(s.px.filter(Boolean).map((c) => J([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))))); check("with exactly the colours that are used", meta.palette.length === used.size && meta.palette.every((c) => used.has(J(c))), J(meta.palette));
		check("the project is unchanged", J(await h.doc()) === before); const again = await into("easel", { kind: "easel" }); const n2 = fs.readdirSync(d).find((x) => x !== name); check("made again: a second folder, its files named after it, the first one untouched", fs.readdirSync(d).length === 2 && fs.readdirSync(path.join(d, n2)).every((x) => x.startsWith(n2 + "_")) && fs.readdirSync(path.join(d, name)).length === 3, J([n2, fs.readdirSync(path.join(d, n2)), again.m]));
		const real = fs.renameSync, third = f("easel3"); let got = null; fs.renameSync = (a, b) => { if (!got && String(b).startsWith(third) && !/_(sheet|1x)/.test(b)) { got = b; fs.mkdirSync(path.join(b, "somebody's"), { recursive: true }); } return real(a, b); };
		const m3 = await into("easel3", { kind: "easel" }).finally(() => { fs.renameSync = real; }), n3 = fs.readdirSync(third).find((x) => x !== "Hop"); check("the name was taken while it was made: the folder, its files and the name in the .json go together", !!n3 && fs.readdirSync(path.join(third, n3)).every((x) => x.startsWith(n3 + "_")) && JSON.parse(fs.readFileSync(path.join(third, n3, n3 + "_sheet.json"), "utf8")).name === n3 && fs.readdirSync(path.join(third, "Hop")).length === 1, J([n3, m3.m]));
		const easel = "D:/claude/pixel art animation testing/tools/pipeline"; if (!fs.existsSync(path.join(easel, "pixelcheck.py"))) { check("Easel's own checks can run", false, path.join(easel, "pixelcheck.py")); return; }
		const code = `import sys,json
sys.dont_write_bytecode=True; sys.path=[p for p in sys.path if p]
sys.path.insert(0,sys.argv[1])
import numpy as np
from PIL import Image
import pixelcheck as pc
base=sys.argv[2]; m=json.load(open(base+"_sheet.json")); s=np.asarray(Image.open(base+"_sheet.png").convert("RGBA")); w,h=m["frame_w"],m["frame_h"]
f=[s[(k//m["columns"])*h:(k//m["columns"]+1)*h,(k%m["columns"])*w:(k%m["columns"]+1)*w].copy() for k in range(m["frames"])]
keys=pc.palette_keys(m["palette"]); r=[pc.frame_report(x,keys) for x in f]; v=pc.verify_export(base+"_1x.gif",f,1,keys,m["duration_ms"])
print(json.dumps({"hard":all(x["hard_alpha"] for x in r),"partial":sum(x["partial_alpha_px"] for x in r),"off":sum(x["off_palette_colours"] for x in r),"edge":sum(x["edge_px"] for x in r),"gif":v},default=str))`;
		const run = (b) => { const r = spawnSync("python", ["-E", "-c", code, easel, b], { encoding: "utf8", windowsHide: true, timeout: 60000 }); try { return JSON.parse(r.stdout); } catch { return { err: String(r.stderr).slice(-600) }; } }, v = run(at(""));
		check("Easel's own frame check: hard alpha, only its palette, nothing at the edge", v.hard === true && v.partial === 0 && v.off === 0 && v.edge === 0, J(v).slice(0, 500)); check("Easel's own export check reads the GIF back as the same pictures and times", v.gif?.ok === true && v.gif.px_differ === 0 && v.gif.durations_ok !== false, J(v.gif ?? v.err));
		check("nothing was said about the edge", !/touches the edge/.test(m), m); await h.store("s.setTime(0)"); await colour(G); await click(0.5, 7.5); const e = await into("edge", { kind: "easel" }); check("something at the edge of the stage is said", /In 2 pictures something touches the edge/.test(e.m), e.m); check("and Easel finds the same", run(path.join(e.d, "Hop", "Hop")).edge > 0);
	});
	await attempt("255 colours in a GIF", async () => {
		const many = Array.from({ length: 255 }, (_, i) => "#" + (i * 66051 % 16777216).toString(16).padStart(6, "0")); await P.pixels("Many", 64, 48); await P.colours(many); const png = P.M.png(60, 44, (x, y) => { const c = parseInt(many[(y * 60 + x) * 7 % 255].slice(1), 16); return [c >> 16, c >> 8 & 255, c & 255, (x + y) % 9 ? 255 : 0]; }); h.queue.open.push([P.pic("many.png", png)]); await h.press("[data-action=import-picture]"); await h.nap(500); check("a picture in the project's own colours asks nothing", (await h.modal()).length === 0);
		const { d, m } = await into("many", { kind: "easel" }), g = path.join(d, "Many", "Many_1x.gif"), s = img(path.join(d, "Many", "Many_sheet.png"), 1, many); check("exported", s.ok && s.px.filter(Boolean).length > 1000, m); const i = await h.js(`(async()=>{const b=await createImageBitmap(new Blob([Uint8Array.from(atob("${fs.readFileSync(g).toString("base64")}"),c=>c.charCodeAt(0))],{type:"image/gif"})),c=new OffscreenCanvas(64,48),x=c.getContext("2d");x.drawImage(b,0,0);return btoa(Array.from(x.getImageData(0,0,64,48).data,v=>String.fromCharCode(v)).join(""))})()`).catch((e) => String(e));
		const q = judge(Buffer.from(i, "base64"), 64, 48, many), first = []; for (let y = 0; y < 48; y++) for (let x = 0; x < 64; x++) first.push(s.px[y * s.w + x]); check("the browser reads the GIF's first picture exactly as the sheet has it", J(q.px) === J(first), i.slice(0, 200));
	});
	await attempt("a smooth project has none of it", async () => {
		await P.project("Smooth", 100, 50); await P.tool("brush"); await P.line([20, 20], [60, 20]); await X.open(); check("no Easel among the kinds", !(await h.js(`[...document.querySelectorAll('[data-dialog="export"] [data-export="kind"] option')].map(o=>o.value)`)).includes("easel")); await h.key("Escape"); await h.nap(100);
	});
};
