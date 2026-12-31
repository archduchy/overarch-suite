// The look effects of 2D layers (1.2.0) in files: PNG series, sprite sheet, video and the folder for Easel show what the window shows.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-look.cjs")(h), X = require("./lib-export.cjs")(h), { check, fs, path } = h, { attempt, page } = D, f = (n) => path.join(X.out, n); await D.project("Look", 200, 120); await D.start();
	const series = async (name, o) => { const d = f(name); fs.mkdirSync(d); const m = await X.make({ kind: "series", ...o }, d), all = []; const walk = (q) => fs.readdirSync(q, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(path.join(q, e.name)) : all.push(path.join(q, e.name))); walk(d); return { m, l: all.sort() }; };
	const put = (fx, more = "") => page(`const s=__animator.store,line=(a,b)=>[{t:0,v:a,inInterp:"linear",outInterp:"linear"},{t:1,v:b,inInterp:"linear",outInterp:"linear"}],d=LK.doc(200,120,[LK.drawing("a",LK.figure(.4)),LK.drawing("b",[LK.box("#20a060",-15,-15,30,30)])],{fx:${J(fx)},statics:{"a.position.x":50,"a.position.y":62,"b.position.y":60},tracks:{"b.position.x":line(110,170),"b.rotation":line(0,90)}});s.apply(x=>({...x,comp:{fps:10,length:1,loop:false,workArea:[0,1]},layers:d.layers,tracks:d.tracks,statics:d.statics,effects:d.effects${more}}),"t")`);
	/** What the app draws at t, as bytes. */
	const drawn = async (t, k = 1) => Buffer.from(await page(`const im=LK.get(LK.draw(__animator.store.doc,{t:${t},zoom:${k}}));let s="";for(let i=0;i<im.data.length;i+=32768)s+=String.fromCharCode(...im.data.subarray(i,i+32768));return btoa(s)`), "base64");
	/** a: from a file by X.image, whose colours are already times their alpha; b: from the canvas, whose aren't. */
	const far = (a, b) => { let most = 0; for (let i = 0; i < a.length; i += 4) { most = Math.max(most, Math.abs(a[i + 3] - b[i + 3])); for (let k = 0; k < 3; k++) most = Math.max(most, Math.abs(a[i + k] - b[i + k] * b[i + 3] / 255)); } return +most.toFixed(2); };
	const all = { a: [["outline", { width: 3 }], ["dropShadow", {}], ["hueSaturation", { hue: 30 }]], b: [["glow", {}], ["tint", { amount: .5 }], ["brightnessContrast", { contrast: 1.2 }], ["blur", { radius: 2 }]] };
	await put(all);
	await attempt("series and sheet", async () => {
		const { m, l } = await series("one", { size: "stage", rate: "own", back: "none" }), d = []; for (const i of [0, 4, 9]) d.push(far(X.image(l[i]).b, await drawn(i / 10))); check("each picture is what the app draws at that moment", l.length === 11 && d.every((v) => v <= 2), J([m, d]));
		const big = await series("big", { size: "own", w: "600", h: "360", rate: "own", back: "none" }), q = far(X.image(big.l[4]).b, await drawn(.4, 3)); check("three times as large as well", q <= 2, q);
		check("the glow is in it, half see-through", (() => { const p = X.image(l[0]).b, a = p[(60 * 200 + 131) * 4 + 3]; return a > 20 && a < 235; })());
		await X.make({ kind: "sheet", size: "stage", rate: "own", columns: "4", back: "none" }, f("sheet.png")); const s = X.image(f("sheet.png")), e = far(X.part(s, 0, 120, 200, 120).b, await drawn(.4)); check("a sprite sheet has the same in its cell", e <= 2, e);
		check("nothing is kept when an export is done", await page("return K.looksNow().count") <= 2, J(await page("return K.looksNow()")));
	});
	await attempt("video", async () => {
		const m = await X.make({ kind: "webm", size: "stage", rate: "own" }, f("Film.webm")); check("webm: made", /Exported/.test(m), m); if (X.has) { const l = X.pictures(f("Film.webm"), 200, 120), p = l[0], at = (x, y) => [...p.subarray((y * 200 + x) * 3, (y * 200 + x) * 3 + 3)]; h.note(J([at(110, 60), at(130, 60)])); check("with the glow beside the box", l.length === 11 && at(130, 60)[1] > at(195, 10)[1] - 60 && J(at(130, 60)) !== J(at(195, 10)), J([l.length, at(130, 60), at(195, 10)])); }
	});
	await attempt("claude's strip", async () => { const ok = await page(`const {flatStrip}=await import(new URL("studio/shots.js",location.href)),a=await flatStrip(__animator.store.doc,[0,5],120),d={...__animator.store.doc};delete d.effects;const b=await flatStrip(d,[0,5],120);return [a.length>1000,a!==b]`); check("Claude's strip shows them", J(ok) === "[true,true]", J(ok)); });
	await attempt("easel", async () => {
		const C = ["#000000", "#ffffff", "#20a060", "#ff0000"]; await D.pixels("Pix", 40, 30); await page(`const s=__animator.store,d=LK.doc(40,30,[LK.drawing("a",[LK.box("#ff0000",10,10,8,6)])],{stage:{pixel:true,colors:${J(C)}},fx:{a:[["outline",{width:1}],["dropShadow",{distance:4}],["glow",{}]]}});s.apply(x=>({...x,comp:{fps:10,length:.3,loop:false,workArea:[0,.3]},stage:{...x.stage,colors:${J(C)}},layers:d.layers,tracks:d.tracks,statics:d.statics,effects:d.effects}),"t")`); await h.nap(100);
		const p = await D.shot(0), n = { white: D.count(p, "#ffffff"), black: D.count(p, "#000000"), red: D.count(p, "#ff0000") }; check("pixel mode: outline and shadow in whole pixels", p.ok && n.red === 48 && n.white === 28 && n.black > 10, J([n, p.off, p.soft]));
		const d = f("easel"); fs.mkdirSync(d); await X.open(); await X.set({ kind: "easel" }); h.queue.open.push(d); await X.go(); const m = await X.end(), pngs = [], walk = (q) => fs.readdirSync(q, { withFileTypes: true }).forEach((e) => e.isDirectory() ? walk(path.join(q, e.name)) : /\.png$/.test(e.name) && pngs.push(path.join(q, e.name))); walk(d); const im = pngs.length ? X.image(pngs[0]) : null; const has = im ? D.judge(im.b, im.w, im.h, C) : null; check("its pictures have them, crisp", !!has && has.off === 0 && has.soft === 0 && D.count(has, "#ffffff") >= 28 && D.count(has, "#000000") > 10, J([m, pngs.length, has && [has.w, has.h, has.off, has.soft]]));
	});
};
