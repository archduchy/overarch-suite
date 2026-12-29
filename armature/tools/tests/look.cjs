// The suite's look, as measured sizes and colours (the K numbers: "D:\claude\claude app\docs\keystone-reference.md"; what applies here: docs/look.md).
module.exports = async (h) => {
	const { fresh, attempt, B, K, select } = require("./lib.cjs")(h), { fs, path } = h;
	const css = (sel, p, pseudo) => h.js(`getComputedStyle(document.querySelector(${JSON.stringify(sel)}),${JSON.stringify(pseudo ?? null)})[${JSON.stringify(p)}]`);
	const rect = (sel, i = 0) => h.js(`(()=>{const r=document.querySelectorAll(${JSON.stringify(sel)})[${i}]?.getBoundingClientRect();return r&&{x:r.x,y:r.y,w:r.width,h:r.height,r:r.right,b:r.bottom,cx:r.x+r.width/2,cy:r.y+r.height/2}})()`);
	const near = (a, b, d = .6) => Math.abs(a - b) <= d, is = (n, got, want) => h.check(n, got === want, got === want ? undefined : { got, want });
	const px = async (x, y) => { const png = await h.electron.nativeImage.createFromBuffer(Buffer.from((await h.send("Page.captureScreenshot", { format: "png", clip: { x, y, width: 1, height: 1, scale: 1 } })).data, "base64")), b = png.toBitmap(); return "#" + [b[2], b[1], b[0]].map((v) => v.toString(16).padStart(2, "0")).join(""); };
	const alike = (a, b, d = 6) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= d);
	const rest = () => h.nap(520), esc = async () => { await h.key("Escape"); await rest(); };
	const kept = () => JSON.parse(fs.readFileSync(path.join(h.electron.app.getPath("userData"), "look.json"), "utf8"));
	// a control's own text on its own ground: at least 4.5 to 1 (3 for the quiet ones that are off)
	const contrast = (sel) => h.js(`(()=>{const P=c=>{const o=document.createElement("canvas").getContext("2d",{willReadFrequently:true});o.fillStyle=c;o.fillRect(0,0,1,1);return [...o.getImageData(0,0,1,1).data]};const L=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(c[0])+.7152*f(c[1])+.0722*f(c[2])};
		const out=[];for(const e of document.querySelectorAll(${JSON.stringify(sel)})){if(!e.offsetParent||!e.textContent.trim()||e.disabled||e.closest("[aria-disabled=true],:disabled"))continue;const chain=[];for(let n=e;n;n=n.parentElement)chain.push(P(getComputedStyle(n).backgroundColor));let g=[0,0,0];for(const c of chain.reverse()){const a=c[3]/255;g=g.map((v,i)=>v*(1-a)+c[i]*a)}const a=L(P(getComputedStyle(e).color)),b=L(g);out.push([e.textContent.trim().slice(0,20),+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)])}return out.sort((x,y)=>x[1]-y[1])[0]??["nothing",99]})()`);
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.nap(500);

	await attempt("start", async () => {
		await h.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] }); await h.nap(100);
		is("K3 starts dark, also on a light Windows", await h.js("document.documentElement.className.includes('dark')&&!document.documentElement.className.includes('light')"), true);
		await h.send("Emulation.setEmulatedMedia", { features: [] });
		is("K1 dark page", await css("body", "backgroundColor"), "rgb(17, 17, 21)"); is("K1 dark cards", await css("#side", "backgroundColor"), "rgb(26, 26, 32)"); is("K1 dark ink", await css("body", "color"), "rgb(241, 241, 245)");
		const f = await h.js("(()=>{const c=getComputedStyle(document.body);return [c.fontSize,c.lineHeight,c.fontFamily.startsWith('-apple-system'),c.letterSpacing]})()"); h.check("K5 type 14 px, 1.45, the suite's fonts", f[0] === "14px" && near(parseFloat(f[1]), 20.3) && f[2], f);
	});
	await attempt("bar", async () => {
		const bar = await rect(".tbar"), top = await rect(".top"), mark = await rect(".wlogo .mark"), word = await rect(".wlogo svg:not(.mark)"), logo = await rect(".wlogo"), l = [];
		h.check("K8 title bar 42 high, the second row 34, one block", bar.h === 42 && near(top.h, 34) && bar.y === 0 && near(top.y, 42), [bar.h, top.h]);
		h.check("K9 the logo stands in the middle of the window", near(logo.cx, 800, 1), logo.cx); h.check("K9 mark 16, gap 6.35, lettering 15 high", mark.w === 16 && near(word.x - mark.r, 6.35, .1) && word.h === 15, [mark.w, word.x - mark.r, word.h]);
		is("K9 lettering in the ink", await css(".wlogo", "color"), await css("body", "color")); h.check("K10 its lettering stands on 27", near(word.b, 27, 6.1) && word.y > 8, [word.y, word.b]);
		is("K11 no version number in the bar", /\d+\.\d+/.test(await h.js("document.querySelector('.chrome').textContent")), false);
		for (const [id, c] of [["#wmin", "rgb(254, 188, 46)"], ["#wzoom", "rgb(40, 200, 64)"], ["#wclose", "rgb(255, 95, 87)"]]) l.push({ ...(await rect(id)), c: await css(id, "backgroundColor") === c });
		h.check("K12 yellow, green, red, 12 wide, 8 apart, red at the right", l.every((x) => x.c && x.w === 12) && l[1].x - l[0].r === 8 && l[2].x - l[1].r === 8, l.map((x) => [x.x, x.w, x.c]));
		const pill = await rect(".lights"), fs0 = await rect("#wfull"); h.check("K12 their pill is 70 wide", pill.w === 70, pill.w); h.check("K14 full screen 26, 8 left of them", fs0.w === 26 && pill.x - fs0.r === 8, [fs0.w, pill.x - fs0.r]);
		is("K13 no signs on them at rest", await css("#wclose svg", "opacity"), "0"); await h.mouse("mouseMoved", l[0].cx, l[0].cy); await h.nap(80); is("K13 signs under the pointer", await css("#wclose svg", "opacity"), "1"); await h.mouse("mouseMoved", 700, 500);
		h.check("K15 the free part of the bar drags, its controls don't", await css(".chrome", "appRegion") === "drag" && (await h.js(`[...document.querySelectorAll(".chrome button,.filetabs,.menus")].every(e=>{for(let n=e;n;n=n.parentElement){const a=getComputedStyle(n).appRegion;if(a==="no-drag")return true;if(a==="drag")return false}})`)));
		h.check("K16 the menus are a pill in the middle", near((await rect(".menus")).cx, 800, 1) && await css(".menus", "borderRadius") === "99px", (await rect(".menus")).cx); h.check("K17 the gear stands right of them, 30 wide", (await rect("#gear")).w === 30 && (await rect("#gear")).r <= 1600 && (await rect("#gear")).x > (await rect(".menus")).r);
		h.check("the open file stands at the left end", (await rect(".filetabs")).x === 14 && (await rect(".filetabs")).r < logo.x, await rect(".filetabs"));
		const named = await h.js(`[...document.querySelectorAll("button")].filter(b=>b.offsetParent&&!b.textContent.trim()&&!b.title&&!b.getAttribute("aria-label")).map(b=>b.className)`); h.check("every button without words has a name", named.length === 0, named);
	});
	await attempt("window buttons", async () => {
		await h.press("#wmin"); await h.press("#wzoom"); await h.nap(150); const big = await h.js("document.body.classList.contains('maxed')"); await h.press("#wzoom"); await h.nap(150);
		h.check("yellow minimises, green zooms and zooms back", big && !await h.js("document.body.classList.contains('maxed')") && h.win.did.join() === "minimize,maximize,unmaximize", h.win.did); h.win.did.length = 0;
		await h.press("#wfull"); await h.nap(200); const on = await h.js("document.body.classList.contains('fs')"); await esc(); h.check("K14 full screen by its button, Escape leaves it", on && !await h.js("document.body.classList.contains('fs')") && h.win.did.join() === "fullscreen true,fullscreen false", h.win.did); h.win.did.length = 0;
		await h.key("F11"); await h.nap(200); is("F11 stays Custom View 1, as its shortcut list says", h.win.did.length, 0);
	});
	const parts = async (t) => {
		const dark = t === "dark"; await fresh({ "RightShoulder.rotation.pitch": [K(0, 0, B), K(.5, 30, B), K(1, -20, B)] }); await select("RightShoulder"); await h.nap(200);
		h.check(t + " K29 the parts are cards, corners 16", (await h.js(`["#viewport","#side","#bottom"].map(s=>getComputedStyle(document.querySelector(s)).borderRadius).join()`)) === "16px,16px,16px");
		const c = await rect(".tl-right canvas"), v = await rect("#viewport"), ink = async (n) => h.js(`Look.css(${JSON.stringify(n)})`);
		h.check(t + " the timeline takes its colours from the theme", alike(await px(c.x + 200, c.b - 40), await ink("--tl-bg")), [await px(c.x + 200, c.b - 40), await ink("--tl-bg")]); h.check(t + " the 3D view too", alike(await px(v.r - 30, v.y + 60), await ink("--v3-bg"), 40), [await px(v.r - 30, v.y + 60), await ink("--v3-bg")]);
		h.check(t + " rows and canvas stand on the same lines", (await h.js(`(()=>{const t=document.querySelector(".tl-right canvas").getBoundingClientRect().top+40;return [...document.querySelectorAll(".tl-row")].every((r,i)=>Math.abs(r.getBoundingClientRect().top-t-i*22)<.6)})()`)));
		for (const [n, s, least] of [["panels", "#side .btn,#side .seg button,#side .lbl,#side h2,#side .num,#side .takes-hint,#side .mcp-state", 4.5], ["timeline", "#bottom .btn,#bottom .seg button,#bottom .name,#bottom .num,.tl-time", 4.5], ["menus and tabs", ".menu-title,.tab-name,.tab-kind", 4.5], ["buttons over the view", ".vp-toolbar button", 4.5]]) { const w = await contrast(s); h.check(`${t} ${n} can be read (${least} to 1)`, w[1] >= least, w); }
		h.check(t + " K21 dense buttons are pills, 24 high", (await rect("#side .btn")).h === 24 && await css("#side .btn", "borderRadius") === "99px", (await rect("#side .btn")).h); is(t + " K27 lists are drawn by the app", await css("#side select", "appearance"), "none");
		await h.press(".menu-title", "File"); const m = await rect(".menu-list:not([hidden])"), title = await rect(".menu-title.open"); h.check(t + " K28 a menu: corners 13, under its title", await css(".menu-list:not([hidden])", "borderRadius") === "13px" && near(m.x, title.x - 4, 1) && m.y >= title.b, [m.x, title.x]);
		const w1 = await contrast(".menu-list:not([hidden]) .menu-label"); h.check(t + " its words can be read", w1[1] >= 4.5, w1); await h.key("ArrowDown"); await h.nap(480); const act = await rect(".menu-item.active"), hl = await rect(".menu-list:not([hidden]) .hl"); h.check(t + " the light lies on the chosen line", near(act.y, hl.y, 1) && near(act.h, hl.h, 1), [act.y, hl.y]); await esc();
		await h.js(`document.querySelector('[data-command="compSettings"]').click()`); await rest(); const d = await rect(".modal .dialog"), ok = await rect('[data-comp="ok"]'), no = await rect('[data-comp="cancel"]'), x = await rect(".modal-close");
		h.check(t + " K32 a dialog: 560 wide, 9 of 100 down, corners 16", d.w === 560 && near(d.y, 90, 1) && await css(".modal .dialog", "borderRadius") === "16px", [d.w, d.y]); is(t + " K32 its veil", await css(".modal", "backgroundColor", "::before"), "rgba(0, 0, 0, 0.55)");
		h.check(t + " K33 Cancel, then the blue one at the right", no.r < ok.x && await css('[data-comp="ok"]', "backgroundColor") === (dark ? "rgb(75, 118, 255)" : "rgb(47, 91, 255)"), [no.r, ok.x]); h.check(t + " K32 the word Close at the top right", await h.js("document.querySelector('.modal-close').textContent") === "Close" && x.r <= d.r - 16 && x.y < d.y + 30);
		const w2 = await contrast(".dialog .lbl,.dialog h2,.dialog .btn:not(.primary),.dialog input,.dialog .hint"); h.check(t + " its words can be read", w2[1] >= 4.5, w2); await h.press(".modal-close"); await rest(); is(t + " Close closes it", (await h.modal()).length, 0);
		is(t + " nothing of it is left on the page", await h.js("document.querySelectorAll('.leaving,.rim,.modal-ghost').length"), 0);
	};
	await attempt("dark", () => parts("dark"));
	await attempt("settings", async () => {
		is("K4 no switch for the theme outside Settings", await h.js(`[...document.querySelectorAll("button")].some(b=>/^(light|dark)$/i.test(b.textContent.trim()))`), false);
		await h.press("#gear"); await rest(); h.check("K17 the gear is blue while Settings is open", await css("#gear", "color") === "rgb(75, 118, 255)", await css("#gear", "color")); const words = await h.js("document.querySelector('.scroller').innerText"); h.check("Settings holds the theme and the motion", /dark/i.test(words) && /light/i.test(words) && /motion/i.test(words), words);
		await h.js("document.activeElement.blur()"); await h.key("Shift+k"); await h.key("Delete"); is("the app's keys rest while Settings is open", (await h.st()).dirty, false); const t0 = await h.js("__animator.commands.playing()"); await h.key(" "); is("Space does not play behind it", await h.js("__animator.commands.playing()"), t0);
		await h.press(".scroller .seg button", "Light"); await rest(); is("K2 light page", await css("body", "backgroundColor"), "rgb(245, 245, 247)"); is("the choice is kept", kept().theme, "light"); await esc(); is("Escape closes Settings", await h.js("document.body.classList.contains('settings')"), false); h.check("and nothing else: the layer is still chosen", (await h.st()).sel.layer === "RightShoulder", (await h.st()).sel);
	});
	await attempt("light", () => parts("light"));
	await attempt("light 3D", async () => { const g = await h.js(`["x","y","z"].map(a=>Look.css("--v3-"+a))`); h.check("X, Y and Z stay red, green and blue in light", parseInt(g[0].slice(1, 3), 16) > 150 && parseInt(g[1].slice(3, 5), 16) > 110 && parseInt(g[2].slice(5, 7), 16) > 150, g); });
	await attempt("first paint", async () => {
		const seen = []; const on = (_e, m, p) => { if (m === "Page.frameNavigated" || m === "Runtime.consoleAPICalled") seen.push(p.args?.[0]?.value ?? m); }; h.win.webContents.debugger.on("message", on); await h.send("Page.enable"); await h.send("Runtime.enable");
		const { identifier } = await h.send("Page.addScriptToEvaluateOnNewDocument", { source: `new MutationObserver((l,o)=>{if(document.body){console.log("body with "+document.documentElement.className);o.disconnect()}}).observe(document,{childList:true,subtree:true})` });
		h.win.webContents.reload(); await h.nap(500); await h.until("window.__animator&&window.__animator.ready", 60000); await h.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }); h.win.webContents.debugger.off("message", on);
		h.check("K41 the theme is there before anything is drawn", seen.some((s) => String(s).startsWith("body with light")), seen);
	});
	await attempt("reduced motion", async () => {
		await h.press("#gear"); await rest(); await h.press(".scroller [role=switch]:not([data-keying])"); await h.nap(100); is("K40 less motion is kept", kept().reduced, true); await h.press("#gear"); await h.nap(60); await h.js(`document.querySelector('[data-command="compSettings"]').click()`); await h.nap(40);
		is("K40 with it a dialog is simply there", await h.js("document.getAnimations().filter(a=>a.effect.target.closest('.modal')).length"), 0); await h.key("Escape"); await h.nap(40); is("and simply gone", await h.js("document.querySelectorAll('.modal,.modal-ghost').length"), 0); await h.press("#gear"); await h.nap(60); await h.press(".scroller [role=switch]:not([data-keying])"); await h.press("#gear"); await rest(); is("and back", kept().reduced, false);
	});
	await attempt("lists", async () => {
		await fresh({ "RightShoulder.rotation.pitch": [K(0, 0, B), K(.5, 30, B)] }); await h.press("[data-play-speed]"); await rest(); const n = await h.js("document.querySelectorAll('body>.menu .item').length"); h.check("K27 a list opens as the suite's menu", n === 3, n); await h.press("body>.menu .item", "½×"); await rest(); is("a choice in it counts", await h.js("__animator.commands.speed()"), .5);
		await h.press("[data-play-speed]"); await rest(); await h.press("body>.menu .item", "1×"); await rest(); await h.press("[data-play-speed]"); await rest(); await esc(); is("Escape closes only the list", await h.js("document.querySelectorAll('body>.menu').length"), 0);
	});
	for (const [w, ht, k] of [[800, 500, 1], [800, 500, 1.5], [700, 480, 1.5]]) await attempt(`small ${w}-${k}`, async () => {
		const tag = `${w} x ${ht} at ${k * 100} %`; await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: k, mobile: false }); await h.nap(400);
		const cut = await h.js(`(()=>{const s=document.querySelector("#side").getBoundingClientRect(),v=document.querySelector("#viewport").getBoundingClientRect(),o=[];for(const e of document.querySelectorAll("#side .btn,#side .seg button,#side select,#side .num,#side .mcp-state")){const r=e.getBoundingClientRect();if(r.width&&(r.right>s.right-4||r.left<s.left||e.scrollWidth>e.clientWidth+1))o.push(e.textContent.slice(0,20))}for(const e of document.querySelectorAll(".vp-toolbar button")){const r=e.getBoundingClientRect();if(r.width&&(r.right>v.right||r.bottom>v.bottom))o.push(e.textContent)}return o})()`); h.check(tag + ": no button or status is cut off", cut.length === 0, cut);
		const t = await rect(".filetabs"), l = await rect(".wlogo"), f = await rect("#wfull"); h.check(tag + ": files, logo and buttons don't touch", t.r <= l.x && l.r <= f.x, [t.r, l.x, l.r, f.x]); const wide = await h.js("[document.documentElement.scrollWidth,innerWidth,document.body.scrollHeight,innerHeight]"); h.check(tag + ": nothing sticks out of the window", wide[0] <= wide[1] && wide[2] <= wide[3], wide);
		await h.press(".menu-title", "File"); const m = await rect(".menu-list:not([hidden])"); h.check(tag + ": a menu stays inside", m.x >= 0 && m.r <= w && m.b <= ht, m); await esc();
		await h.js(`document.querySelector('[data-command="keyboardShortcuts"]').click()`); await rest(); const d = await rect(".modal .dialog"); h.check(tag + ": the biggest dialog stays inside", d.x >= 0 && d.r <= w && d.b <= ht + 1, d); await esc();
	});
	// what can be pressed can be pressed on its whole width: nothing lies over it, and nothing beside it reaches into it
	const covered = () => h.js(`(()=>{const o=[];for(const e of document.querySelectorAll("button,select,.tl-time,.num,.menu-title,.tab,#side input,#bottom input")){if(!e.offsetParent||e.disabled||getComputedStyle(e).visibility==="hidden")continue;const r=e.getBoundingClientRect();if(r.width<8||r.height<8)continue;
		let box={left:0,top:0,right:innerWidth,bottom:innerHeight};for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const c=getComputedStyle(p);if(!/auto|scroll/.test(c.overflowX+c.overflowY))continue;const q=p.getBoundingClientRect();box={left:Math.max(box.left,q.left),top:Math.max(box.top,q.top),right:Math.min(box.right,q.right),bottom:Math.min(box.bottom,q.bottom)}}
		const y=(r.top+r.bottom)/2,at=[r.left+5,(r.left+r.right)/2,r.right-5].map(x=>{if(x<box.left||x>box.right||y<box.top||y>box.bottom)return "";const t=document.elementFromPoint(x,y);return t&&(t===e||e.contains(t)||t.contains(e))?"":(t?t.className||t.tagName:"outside")}).filter(Boolean);
		if(at.length)o.push((e.textContent.trim()||e.title||e.className).slice(0,20)+" < "+at.join(","))}return o})()`);
	for (const [w, ht, k] of [[1600, 1000, 1], [1067, 667, 1.5], [800, 500, 1], [700, 480, 1.5]]) await attempt(`reach ${w}-${k}`, async () => {
		await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: k, mobile: false }); await fresh({ "RightShoulder.rotation.pitch": [K(0, 0, B), K(.5, 130, B), K(1, -120.5, B)] }); await select("RightShoulder"); await rest(); const tag = `${w} x ${ht} at ${k * 100} %: everything can be pressed on its whole width`;
		for (const what of ["frames", "timecode"]) { let c = await covered(); h.check(`${tag} (${what})`, c.length === 0, c); await h.key("Shift+F3"); await rest(); c = await covered(); h.check(`${tag} (${what}, graph)`, c.length === 0, c); await h.key("Shift+F3"); await h.press(".tl-time"); await rest(); }
	});
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
	await attempt("bar of the right column", async () => { is("K36 no scroll bar of the browser's own", await h.js("(()=>{const s=document.querySelector('#side');return s.offsetWidth-s.clientWidth})()") <= 10, true); is("K36 ten wide, its track clear", (await css("#side", "width", "::-webkit-scrollbar")) + (await css("#side", "backgroundColor", "::-webkit-scrollbar-track")), "10pxrgba(0, 0, 0, 0)"); });
	await attempt("words", async () => { const old = await h.js(`(()=>{const o=[];const w=document.createTreeWalker(document.body,4);while(w.nextNode()){const t=w.currentNode.data;if(/[●◆◇▶◀■✓✎⚠◷◡▸▾]|\\.\\.\\.|^×$/.test(t)&&!w.currentNode.parentElement.closest("script"))o.push(t.trim().slice(0,40))}return o})()`); h.check("K45 no typed signs for icons, no three dots", old.length === 0, old); });
	const errors = h.results.console.filter((c) => /^(3|error)/i.test(c)); h.check("no errors in the window", errors.length === 0, errors);
};
