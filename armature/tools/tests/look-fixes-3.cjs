// The current file's tab in a small window, the end of the ruler, the zoom slider over the last row's keys, the name in the velocity dialog, and where a list stands (docs/findings.md).
module.exports = async (h) => {
	const { fresh, attempt, B, K, P } = require("./lib.cjs")(h), { fs, path } = h, tr = { [P]: [K(0, 0, B), K(.5, 30, B), K(1, -20, B)] };
	const size = async (w, ht) => { await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await h.nap(400); };
	const at = () => h.js(`(()=>{const s=document.querySelector(".tab-strip"),o=s.querySelector(".tab.on"),r=o.getBoundingClientRect(),b=s.getBoundingClientRect();return {tab:[r.left,r.right].map(Math.round),strip:[b.left,b.right].map(Math.round),whole:r.width>0&&r.left>=b.left-1&&r.right<=b.right+1,name:o.textContent.trim().slice(0,30),room:s.scrollWidth-s.clientWidth}})()`);
	const tab = async (i) => { await h.js(`document.querySelectorAll("[data-tab]")[${i}].click()`); await h.nap(700); };

	await attempt("N1", async () => {
		await size(1600, 1000); const first = await fresh(tr); const files = [0, 1, 2, 3].map((i) => { const f = path.join(path.dirname(first), `Sword swing number ${i + 1}.r6anim`); fs.copyFileSync(first, f); return f; });
		const open = async (f) => { h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(f)}`, 8000); await h.nap(700); };
		for (const f of files.slice(0, 3)) await open(f);
		for (const [w, ht] of [[1067, 667], [800, 500], [700, 480]]) { await size(w, ht); const a = await at(); h.check(`N1 ${w} x ${ht}: the current tab is whole after the window got smaller`, a.whole && a.room > 0, a); }
		await open(files[3]); let a = await at(); h.check("N1 a file just opened has its tab whole", a.whole, a);
		const n = await h.js(`document.querySelectorAll("[data-tab]").length`), bad = []; for (const i of [0, n - 1, 1, n - 2, 0, 2]) { await tab(i); a = await at(); if (!a.whole) bad.push([i, a]); } h.check("N1 whole after every switch", n >= 5 && !bad.length, bad);
		await tab(n - 1); await h.js(`document.querySelectorAll("[data-tab-close]")[0].click()`); await h.nap(700); a = await at(); h.check("N1 whole after another file was closed", a.whole, a);
		await h.key("Ctrl+w"); await h.nap(700); a = await at(); h.check("N1 whole after the current file was closed", a.whole, a);
		await size(1067, 667); await size(700, 480); a = await at(); h.check("N1 whole after the window grew and shrank", a.whole, a);
		await tab(0); await h.js(`document.querySelector(".tab-strip").scrollLeft=9999`); const far = await h.js(`document.querySelector(".tab-strip").scrollLeft`); await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:1.4}}),"x")`); await h.nap(300);
		h.check("N1 a strip scrolled by hand stays there while you work", far > 0 && await h.js(`document.querySelector(".tab-strip").scrollLeft`) === far, far); await h.store("s.undo()");
	});
	await attempt("L3", async () => {
		await size(1600, 1000); await fresh(tr);
		await h.js(`(()=>{const P=CanvasRenderingContext2D.prototype,o=P.fillText;window.__t=[];P.fillText=function(s,x,y,...r){if(y===7&&this.textAlign==="center"){const w=this.measureText(s).width/2;window.__t.push([s,x+w,this.canvas.isConnected?this.canvas.clientWidth:this.canvas.width/this.getTransform().a])}return o.call(this,s,x,y,...r)};window.__back=()=>{P.fillText=o}})()`);
		const cut = async (what) => { const l = await h.js("window.__t.splice(0)"), bad = l.filter(([, r, w]) => r > w - 3); h.check(`L3 ${what}: no number is cut at the end of the ruler`, l.length > 5 && !bad.length, { drawn: l.length, bad: bad.slice(0, 4) }); };
		const c = await h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect();return [c.left,c.top,c.width,c.height]})()`);
		const zoom = async () => { for (let i = 0; i < 24; i++) { await h.mouse("mouseWheel", c[0] + 200, c[1] + 120, { dx: 0, dy: i < 14 ? -60 : 60, mods: "Alt" }); await h.nap(40); } };
		await zoom(); await cut("timeline, zooming"); await h.key("\\"); await h.key("Shift+F3"); await h.nap(300); await h.press('[data-graph="value"]'); await h.nap(300); await zoom(); await cut("graph, zooming"); await h.key("Shift+F3"); await h.js("window.__back()");
	});
	await attempt("N2", async () => {
		await fresh(tr); await size(800, 500); await h.mouse("mouseMoved", 400, 200); await h.js(`document.querySelector(".tl-outline").scrollTop=9999`); await h.nap(500); // the row "All" on top makes them one more than fit: the last is scrolled into sight
		const r = await h.js(`(()=>{const c=document.querySelector(".tl-right").getBoundingClientRect(),rows=__animator.timeline.rows().length;return {rows,from:c.top+40+rows*22-16-document.querySelector(".tl-outline").scrollTop,x:c.left,w:c.width,bottom:c.bottom}})()`), band = { x: r.x, y: r.from, width: r.w - 14, height: 10, scale: 1 };
		const shot = async () => h.electron.nativeImage.createFromBuffer(Buffer.from((await h.send("Page.captureScreenshot", { format: "png", clip: band })).data, "base64")).toBitmap(), a = await shot(); await h.js(`document.querySelector(".tl-zoom").style.visibility="hidden"`); await h.nap(200); const b = await shot(); await h.js(`document.querySelector(".tl-zoom").style.visibility=""`);
		let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) n++;
		h.check("N2 800 x 500: the zoom slider covers next to nothing of the last row's keys (under 40 points of the strip they stand in)", r.rows === 7 && a.length > 0 && r.from + 10 < r.bottom && n < 40, { ...r, covered: n }); await size(1600, 1000);
	});
	await attempt("N4", async () => {
		await size(1600, 1000); await fresh({ ...tr, "RightShoulder.rotation.pitch": [K(0, 0, B), K(.5, 30, B)] }); await h.store(`s.setSelection({keys:[{id:"RightShoulder.rotation.pitch",t:0.5}],layer:"RightShoulder",props:["RightShoulder.rotation.pitch"]})`); await h.key("Ctrl+Shift+k"); await h.nap(400);
		const t = await h.js(`document.querySelector('[data-dialog="velocity"] h2')?.textContent`); h.check("N4 the velocity dialog names the property as the graph does", t === "Keyframe Velocity: Right Arm Rotation Pitch", t); await h.key("Escape"); await h.nap(400);
	});
	await attempt("L6", async () => {
		await size(1600, 1000); await fresh(tr);
		for (const sel of ['[data-field="view"]', '[data-field="weapon"]', "[data-play-speed]"]) {
			await h.click(...await h.at(sel)); await h.nap(700); const r = await h.js(`(()=>{const f=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(),m=document.querySelector("body>.menu")?.getBoundingClientRect();return m&&[f.top,f.bottom,m.top,m.bottom]})()`);
			h.check(`L6 ${sel}: its list stands 4 from the field, below or above`, !!r && Math.min(Math.abs(r[2] - r[1] - 4), Math.abs(r[0] - r[3] - 4)) <= .6, r); await h.key("Escape"); await h.nap(400);
		}
	});
	// the second review: a press on a dialog that is still opening pressed the button that would be there; the first key press after it was lost; a right click beside a dialog closed it
	await attempt("N5", async () => {
		await size(1600, 1000); await fresh(tr); const rect = (e) => `(()=>{const r=${e}.getBoundingClientRect();return [r.left,r.top].map(Math.round)})()`, n = `document.querySelector("[data-notice]")`;
		await h.js(`${n}.textContent="A line of news that is still there when Settings open"`); await h.nap(500); const before = await h.js(rect(n)); await h.press("#gear"); await h.nap(700); const at = await h.js(rect(n));
		const left = await h.js(`new Promise((f)=>{${n}.textContent="";setTimeout(()=>{const c=document.querySelector(".toast.leaving");f(c&&${rect("c")})},0)})`); await h.press("#gear"); await h.nap(500);
		h.check("N5 a notice that moved for Settings closes where it stood last", !!left && before.join() !== at.join() && left.join() === at.join(), { before, at, left });
	});

	await attempt("R", async () => {
		await size(1600, 1000); const mid = (sel) => h.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`), quick = async (p) => { await h.mouse("mousePressed", ...p); await h.mouse("mouseReleased", ...p); };
		const look = require(path.join(process.env.R6T_APP, "out/main/look.js")), open = `document.querySelector('[data-command="compSettings"]').click()`, loop = () => h.js(`document.querySelector('[data-comp="loop"]').checked`); h.queue.page = true;
		// a press is quick while the dialog still opens; on a busy PC that is over before the press comes, so the opening takes ten times as long here
		const pace = async (n) => { await h.send("Animation.enable"); await h.send("Animation.setPlaybackRate", { playbackRate: n }); };
		for (const ms of [0, 60, 150]) { await fresh(tr); let got = "open"; look.ask({ title: "Claude asks", text: "Take " + ms, buttons: ["Allow", "Don't Allow"], cancel: 1, focus: 1 }).then((v) => got = v); await h.until(`!!document.querySelector('[data-message="Allow"]')`, 3000); await h.nap(ms); await quick(await mid('[data-message="Allow"]')); await h.nap(300); const then = got; if (got === "open") await quick(await mid('[data-message="Allow"]')); await h.nap(800); h.check(`R1 a press ${ms} ms after a question began to open answers nothing, the next one does`, then === "open" && got === 0, [then, got]); }
		const f = await fresh(tr); await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:1.4}}),"x")`); await pace(.1); await h.key("Ctrl+w", 1, { wait: 0 }); await h.until(`!!document.querySelector('[data-message="Cancel"]')`, 3000); await quick(await mid(`[data-message="Don't Save"]`)); await pace(1); await h.nap(600);
		h.check("R1 closing a changed file: a quick press on Don't Save's place loses nothing", (await h.modal()).length === 1 && (await h.js("__animator.file.path()")) === f && (await h.st()).dirty); await h.key("Escape"); await h.nap(500); h.queue.page = false;
		await fresh(tr); await pace(.1); await h.js(open); await quick(await mid('[data-comp="cancel"]')); await pace(1); await h.nap(600); h.check("R1 the dialog stays", (await h.modal()).length === 1); await h.js(`document.querySelector('[data-comp="loop"]').focus()`); const a = await loop(); await h.key(" "); await h.nap(100); h.check("R2 the first Space after a quick press counts", await loop() !== a);
		await h.click(40, 500, { button: "right" }); await h.nap(400); h.check("R3 a right click beside a dialog leaves it alone", (await h.modal()).length === 1); await h.key("Escape"); await h.nap(500);
	});
};
