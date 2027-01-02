// Tests of Escape, the window's buttons, presses beside a dialog, the open files and what is drawn.
module.exports = async (h) => {
	const { fresh, attempt, B, K, select, menu, P } = require("./lib.cjs")(h); const { fs, path } = h;
	const tr = { [P]: [K(0, 0, B), K(.5, 30, B), K(1, -20, B)] }, foc = () => h.js(`(()=>{const a=document.activeElement;return a.tagName+"."+a.className+"#"+a.id})()`);
	const shut = async () => { for (let i = 0; i < 4 && (await h.modal()).length; i++) { await h.key("Escape"); await h.nap(300); } };
	const size = async (w, ht) => { await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await h.nap(400); };
	const theme = async (t) => { await h.js(`Look.theme("${t}")`); await h.nap(200); };
	const lum = `const lum=(c)=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b},con=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};`;
	const inFull = async (run) => { await h.press("#wfull"); await h.nap(300); h.win.did.length = 0; await run(); await h.nap(300); const left = h.win.did.slice(); if (h.win.whole) h.win.setFullScreen(false); await h.nap(200); return left; };

	await attempt("8 picture from Settings", async () => {
		await size(1600, 1000); await fresh(tr); await h.nap(500); const shot = async () => h.electron.nativeImage.createFromBuffer(Buffer.from((await h.mcp("snapshot", { area: "window" })).imageData, "base64")).toBitmap();
		const a = await shot(); await h.press("#gear"); await h.nap(700); const b = await shot(); let d = 0, n = 0; for (let i = 0; i < Math.min(a.length, b.length); i += 4) { n++; if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) > 12) d++; }
		h.check("8 Claude's picture out of Settings is the work itself, finished (under 1 % of the points differ)", d / n < .01, +(d / n * 100).toFixed(2)); await h.nap(500);
	});
	await attempt("9 Escape", async () => {
		await fresh(tr); await select("RightShoulder"); await h.unfold("camera.numbers"); let left = await inFull(async () => { await h.press('[data-panel="camera"] [data-field="position.x"]'); await h.nap(200); await h.key("Escape"); }); h.check("9 Escape in a number field only leaves the field", !left.length, left);
		await select("RightShoulder"); const v0 = JSON.stringify((await h.doc()).tracks); left = await inFull(async () => { await h.nap(300); const g = await h.js(`__animator.gizmoHandle("X")`); await h.drag([g.x, g.y], [g.x + 30, g.y + 30], { during: async () => { await h.key("Escape"); await h.nap(100); } }); });
		h.check("9 Escape in the middle of a drag does not leave full screen; the turn is taken back", !left.length && JSON.stringify((await h.doc()).tracks) === v0, left);
		left = await inFull(async () => { await h.press('[data-panel="note"] textarea, .panel textarea'); await h.type("x"); await h.key("Escape"); }); h.check("9 Escape in the note only takes the text back", !left.length && !(await h.doc()).meta.note, left);
		left = await inFull(async () => { await h.key("Escape"); }); h.check("9 Escape with nothing to cancel still leaves full screen", left.join() === "fullscreen false", left);
	});
	await attempt("10 focus", async () => {
		await fresh(tr); const got = []; for (const b of ["#wzoom", "#wzoom", "#wfull", "#wfull"]) { await h.press(b); await h.nap(200); got.push(await foc()); } await h.press("#gear"); await h.nap(700); await h.press("#gear"); await h.nap(700); got.push(await foc());
		h.check("10 a click on a window button or the gear leaves the keyboard with the timeline", got.every((f) => f.startsWith("BODY")), got);
	});
	await attempt("K33", async () => {
		const beside = async () => { await h.settled(); await h.click(30, 500); await h.nap(400); };
		await fresh(tr); await menu(/Composition Settings/); await h.nap(500); await beside(); h.check("K33 a press beside a dialog closes it", !(await h.modal()).length); await shut();
		await menu(/Composition Settings/); await h.nap(500); await h.key("Ctrl+a"); await h.type("Typed"); await beside(); let m = await h.modal(); h.check("K33 asks first when something was typed", m.length === 2 && /lose what you typed/.test(m[1]), m);
		if (m.length === 2) { await h.key("Enter"); await h.nap(300); h.check("K33 Enter keeps writing: the text and the keyboard are still there", (await h.modal()).length === 1 && await h.js(`document.activeElement.value`) === "Typed", await foc()); await beside(); await h.press('[data-message="Close It"]'); await h.nap(400); h.check("K33 Close It closes and changes nothing", !(await h.modal()).length && (await h.doc()).meta.name !== "Typed"); } await shut();
		await h.key("Ctrl+n"); await h.nap(500); await beside(); h.check("K33 New Animation closes on a press beside it", !(await h.modal()).length); await shut();
		await menu(/Keyboard Shortcuts/); await h.nap(500); await beside(); h.check("K33 Keyboard Shortcuts too", !(await h.modal()).length); await shut();
		await menu(/Keyboard Shortcuts/); await h.nap(500); await h.press('[data-hotkey-row="revealRotation"] [data-hotkey-clear]'); await beside(); m = await h.modal(); h.check("K33 but asks when a shortcut was changed", m.length === 2 && /lose what you typed/.test(m[1]), m.length); await h.key("Escape"); await h.nap(300); await shut();
		h.queue.page = true; await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:1.4}}),"x")`); await h.key("Ctrl+w"); await h.nap(600); await beside(); h.check("K33 beside the question about unsaved work is Cancel: the tab and the work stay", !(await h.modal()).length && (await h.st()).dirty); h.queue.page = false; await shut();
	});
	await attempt("K16", async () => {
		await fresh(tr); await fresh(tr); const ids = (await h.st()).tabs.length; const r = await h.js(`(async()=>{const t=[...document.querySelectorAll("[data-tab]")],p=()=>{const r=document.querySelector(".tab-strip .patch")?.getBoundingClientRect();return r?[Math.round(r.left),Math.round(r.width)]:null},box=(e)=>{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.width)]};const from=box(document.querySelector(".tab.on")),first=t[0].dataset.tab;t[0].click();const seen=[];for(let i=0;i<40;i++){await new Promise(requestAnimationFrame);seen.push(p()?.[0])}await new Promise(r=>setTimeout(r,500));return {n:t.length,from,to:box(document.querySelector('[data-tab="'+first+'"]')),end:p(),seen}})()`);
		const way = r.seen.filter((x) => x !== null && x !== undefined && x < r.from[0] - 2 && x > r.to[0] + 2).length; h.check("K16 the light patch glides from one open file to the next and ends under it", r.n > 1 && way >= 3 && r.end?.join() === r.to.join(), { ...r, seen: way, ids });
	});
	await attempt("M1", async () => {
		await fresh(tr); for (const t of ["dark", "light"]) { await theme(t); await h.press('[data-handles="move"]'); await h.nap(700); const c = await h.js(`["[data-handles=move]","[data-tool=unified]"].map(s=>{const e=document.querySelector(s);return e?getComputedStyle(e).backgroundColor+(e.classList.contains("on")?" on":""):"none"})`); h.check(`M1 one of several: the chosen one is grey or white, not blue (${t})`, c.every((x) => { const m = x.match(/[\d.]+/g)?.map(Number); return / on$/.test(x) && m && Math.abs(m[2] - m[0]) < 16 && m.length === 3; }), c); }
		await h.press('[data-handles="rotate"]'); await theme("dark");
	});
	await attempt("M2 M6 L2 L12 nothing cut or broken", async () => {
		for (const [w, ht] of [[1600, 1000], [1067, 667], [800, 500]]) { await size(w, ht); const bad = await h.js(`(()=>{const lines=(e)=>{const g=document.createRange();g.selectNodeContents(e);let n=0,end=-1e9;for(const r of [...g.getClientRects()].filter(r=>r.width>1).sort((a,b)=>a.top-b.top)){if(r.top>=end-3){n++;end=r.bottom}else end=Math.max(end,r.bottom)}return n};const out=[],s=document.querySelector("[data-field=view]"),c=document.createElement("canvas").getContext("2d"),st=getComputedStyle(s);c.font=st.fontWeight+" "+st.fontSize+" "+st.fontFamily;const need=c.measureText("Active Camera").width,room=s.clientWidth-parseFloat(st.paddingLeft)-parseFloat(st.paddingRight);if(need>room)out.push("Active Camera "+need.toFixed(1)+" > "+room+" of "+[...s.parentNode.children].map(e=>Math.round(e.getBoundingClientRect().width))+" "+st.flex);for(const e of document.querySelectorAll("#side .lbl,#side .btn,#side .seg button,.vp-toolbar button")){if(!e.offsetParent||!e.textContent.trim())continue;const n=lines(e);if(n>1||e.scrollWidth>e.clientWidth+1)out.push(e.textContent.trim()+" "+n)}return out})()`); h.check(`M2 M6 L2 every label and button of the right column on one line, uncut (${w}x${ht})`, !bad.length, bad); }
		await size(1600, 1000);
	});
	await attempt("M3 selected keys", async () => {
		for (const t of ["dark", "light"]) { await theme(t); const c = await h.js(`(()=>{${lum}const s=getComputedStyle(document.documentElement),rgb=(n)=>{const v=s.getPropertyValue(n).trim();if(!/^#/.test(v))return null;return [1,3,5].map(i=>parseInt(v.slice(i,i+2),16))},R=(a,b)=>{const x=rgb(a),y=rgb(b);return x&&y?+con(x,y).toFixed(2):0};return Object.fromEntries(["--tl-sel-layer","--tl-sel-prop"].map(r=>[r,{key:R("--tl-key-sel",r),edge:R("--tl-key-sel-line",r),part:Math.max(R("--tl-key",r),R("--tl-key-sel-line",r))}]).concat([["other key",{key:R("--tl-key-sel","--tl-key")}]]))})()`); const rows = [c["--tl-sel-layer"], c["--tl-sel-prop"]];
			h.check(`M3 a selected key stands out from its highlighted row (${t}): its edge or body at least 4.5, both at least 2.9, partly selected 3, and unlike an unselected one`, rows.every((r) => Math.max(r.key, r.edge) >= 4.5 && Math.min(r.key, r.edge) >= 2.9 && r.part >= 3) && c["other key"].key >= 1.35, c); } await theme("dark");
	});
	await attempt("M4 notice", async () => {
		for (const [w, ht] of [[1600, 1000], [1067, 667]]) { await size(w, ht); await fresh(tr); await menu(/Composition Settings/); await h.nap(600); await h.js(`document.querySelector("[data-notice]").textContent="A line of news that comes while a dialog is open, about as long as the usual ones"`); await h.nap(600); const r = await h.js(`(()=>{const R=(e)=>{const r=e?.getBoundingClientRect();return r&&r.width?[r.left,r.top,r.right,r.bottom].map(Math.round):null};return {n:R([...document.querySelectorAll(".toast")].find(e=>e.textContent)),d:R(document.querySelector(".modal .dialog"))}})()`);
			h.check(`M4 a notice doesn't lie over an open dialog (${w}x${ht})`, !!r.n && !!r.d && (r.n[2] <= r.d[0] || r.n[0] >= r.d[2] || r.n[3] <= r.d[1] || r.n[1] >= r.d[3]), r); await shut(); } await size(1600, 1000);
	});
	await attempt("M5 room", async () => {
		await fresh(tr); await select("RightShoulder"); await h.nap(200); const r = await h.js(`(()=>{document.querySelector("#side").scrollTop=0;const R=(s)=>document.querySelector(s).getBoundingClientRect(),b=R("#side"),tabs=(()=>{const t=R("#bottom"),e=[...document.querySelectorAll(".dock-strip")].map(x=>x.getBoundingClientRect()).find(q=>q.height&&q.left<t.right&&q.right>t.left&&Math.abs(q.bottom-t.top)<2);return e?Math.round(e.height):0})(),rows=[...document.querySelectorAll("#side .panel .row")].filter(e=>e.offsetParent&&e.getBoundingClientRect().height>0&&e.getBoundingClientRect().bottom<=b.bottom+.5).map(e=>e.textContent.trim());return {view:Math.round(R("#viewport").height),strip:tabs,lines:Math.floor((R(".tl-right").height-40+tabs)/22),weapon:rows.some(t=>t.startsWith("Weapon"))}})()`);
		h.check("M5 at 1600x1000 the right column shows everything down to Weapon, as 0.2.1 did, the 3D view is 537 high and the timeline has 15 rows, as 0.2.1 in a window of that size, but for the strip of tabs over it since 1.3.0, 24 high", r.weapon && r.view >= 537 && r.lines >= 15 && r.strip <= 24, r);
	});
	await attempt("L6 lists", async () => {
		await fresh(tr); const gap = {}; await h.press(".menu-title", "File"); await h.nap(500); gap.File = await h.js(`document.querySelector(".menu-list:not([hidden])").getBoundingClientRect().top-document.querySelector(".menu-title.open").getBoundingClientRect().bottom`); await h.key("Escape"); await h.nap(300);
		for (const s of ["[data-field=view]", ".tl-speed"]) { await h.press(s); await h.nap(600); gap[s] = await h.js(`(()=>{const m=document.querySelector("body>.menu:not(.leaving)").getBoundingClientRect(),r=document.querySelector(${JSON.stringify(s)}).getBoundingClientRect();return Math.min(Math.abs(m.top-r.bottom),Math.abs(r.top-m.bottom))})()`); await h.key("Escape"); await h.nap(300); }
		h.check("L6 every list opens 4 px from its field", Object.values(gap).every((g) => Math.abs(g - 4) <= 1), gap);
	});
	await attempt("L11 gaps", async () => {
		const gap = {}, get = async (k) => { await h.nap(500); gap[k] = await h.js(`(()=>{const b=document.querySelector(".modal .buttons"),n=[...b.parentElement.children].filter(e=>e!==b&&!e.classList.contains("modal-close")&&e.offsetParent&&e.getBoundingClientRect().height>0&&(b.compareDocumentPosition(e)&2)).at(-1);return Math.round(b.getBoundingClientRect().top-n.getBoundingClientRect().bottom)})()`); await shut(); };
		await fresh(tr); await menu(/Composition Settings/); await get("composition"); await menu(/^Add Marker|Marker/); if ((await h.modal()).length) await get("marker"); await select("RightShoulder", [{ id: P, t: .5 }]); await h.key("Ctrl+Shift+k"); await get("velocity"); await h.key("Ctrl+n"); await get("new"); h.check("L11 the same gap above the buttons of every dialog (within 6 px)", Math.max(...Object.values(gap)) - Math.min(...Object.values(gap)) <= 6, gap);
	});
	await attempt("L1 L3 L5", async () => {
		await fresh(tr); h.check("L1 Key Pose has its diamond", await h.js(`(()=>{const i=document.querySelector("[data-keying=pose] .ico");return !!i&&getComputedStyle(i,"::before").maskImage.startsWith("url")})()`));
		const eye = await h.js(`(()=>{const e=document.querySelector(".tl-switch"),s=getComputedStyle(e,"::before");return [s.width,getComputedStyle(e).color]})()`); h.check("L5 the switches' icons are 14 wide", eye[0] === "14px", eye);
	});
};
