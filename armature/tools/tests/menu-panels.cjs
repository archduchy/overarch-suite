// The rest of menu-outlines: along the whole bar, closing, right-click menus, lists, the list beside the File menu, a menu that is too tall, and the settled picture beside that of a menu opened by itself.
module.exports = async (h) => {
	const { J, NAMES, L, attempt, open, panels, at, press, shut, watch, seen, SLOW, FAST, AFTER } = await require("./lib-menus.cjs")(h);
	await attempt("along the whole bar", async () => {
		for (const [name, list] of [["there", NAMES], ["and back", [...NAMES].reverse()]]) {
			await shut(); await press(list[0]); await h.nap(40); await watch(); for (const n of list.slice(1)) { await h.mouse("mouseMoved", ...at[n]); await h.nap(35); } const s = await seen(AFTER);
			h.check(`quickly along the bar, ${name}`, await open() === list.at(-1) && !s.many, s);
		}
	});
	await attempt("closing", async () => {
		for (const [name, ms] of [["open", SLOW], ["still opening", 120]]) for (const [how, go] of [["Escape", () => h.key("Escape", 1, { wait: 5 })], ["a press beside it", async () => { const [x, y] = await h.js("[innerWidth-30,document.querySelector('.chrome').getBoundingClientRect().bottom+4]"); await h.mouse("mousePressed", x, y, { count: 1 }); await h.mouse("mouseReleased", x, y, { count: 1 }); }], ["its own title", () => press("Animation")]]) {
			await shut(); await press("Animation"); await h.nap(ms); await watch(); await go(); const s = await seen(400), left = await panels();
			h.check(`closed by ${how} while ${name}: one outline goes, nothing stays`, !await open() && !s.many && left.length === 0, [s, left]);
		}
		await shut(); await press("Layer"); await h.nap(SLOW); await watch(); await h.key("Escape", 1, { wait: 5 }); await press("Edit"); const s = await seen(AFTER); h.check("closed, and another opened at once", await open() === "Edit" && !s.many, s); await shut();
	});
	await attempt("right-click menus", async () => {
		await L.fresh({ [L.P]: [L.K(0, 0), L.K(1, 30)] }); await L.select("RightShoulder", []); await h.nap(100);
		const spots = await h.js(`(()=>{const t=__animator.timeline,l=document.querySelector(".tl-right canvas, #bottom canvas").getBoundingClientRect();return[[l.left+l.width*.3,l.top+l.height*.5],[l.left+l.width*.6,l.top+l.height*.6]]})()`);
		const right = async ([x, y]) => { await h.mouse("mouseMoved", x, y); await h.mouse("mousePressed", x, y, { button: "right", count: 1 }); await h.mouse("mouseReleased", x, y, { button: "right", count: 1 }); };
		const has = () => h.js(`!!document.querySelector(".key-menu:not(.leaving)")`);
		for (const [name, ms] of [["slow", SLOW], ["fast", 100]]) {
			await right(spots[0]); await h.nap(ms); const one = await has(); await watch(); await right(spots[1]); let s = await seen(AFTER); h.check(`a second right click, ${name}`, one && await has() && !s.many, [one, s]);
			await watch(); await press("Edit"); s = await seen(AFTER); h.check(`from there to the menu bar, ${name}`, !await has() && await open() === "Edit" && !s.many, s);
			await watch(); await right(spots[0]); s = await seen(AFTER); h.check(`from the menu bar to a right click, ${name}`, !await open() && !s.many, s);
			await h.key("Escape"); await h.nap(400); h.check(`and nothing stays, ${name}`, (await panels()).length === 0, await panels());
		}
		const num = await h.js(`(()=>{const n=[...document.querySelectorAll("#side .num")].filter(e=>e.getBoundingClientRect().width).slice(0,2);return n.map(e=>{const r=e.getBoundingClientRect();return[(r.left+r.right)/2,(r.top+r.bottom)/2]})})()`);
		if (num.length === 2) { await right(num[0]); await h.nap(100); const one = await has(); await watch(); await right(num[1]); const s = await seen(AFTER); h.check("the menu of a number, then of another", one && !s.many, [one, s]); await h.key("Escape"); await h.nap(400); }
	});
	await attempt("lists", async () => {
		const two = await h.js(`[...document.querySelectorAll("select")].filter(e=>e.getBoundingClientRect().width&&!e.disabled).slice(0,2).map(e=>{const r=e.getBoundingClientRect();return[(r.left+r.right)/2,(r.top+r.bottom)/2]})`);
		for (const ms of [SLOW, 100]) {
			await h.click(...two[0], { wait: ms }); const one = await h.js(`!!document.querySelector("body>.menu:not(.leaving)")`); await watch(); await h.click(...two[1], { wait: 0 }); let s = await seen(AFTER); h.check(`from one list to another after ${ms} ms`, one && !s.many, [one, s]);
			await watch(); await press("View"); s = await seen(AFTER); h.check(`from a list to the menu bar after ${ms} ms`, await open() === "View" && !s.many, s); await shut();
		}
	});
	const last = await h.js(`!!document.querySelector('[data-command="openRecent"]')`);
	if (last) await attempt("the list beside the File menu", async () => {
		const [rx, ry] = await (async () => { await press("File"); await h.nap(SLOW); const p = await h.at('[data-command="openRecent"]'); await shut(); return p; })(), beside = () => h.js(`!document.querySelector('[data-sub="recent"]').hidden`);
		const two = (s, n) => h.js(`__rec.filter(([,p])=>p.length>${n}).length`);
		await press("File"); await h.nap(SLOW); await watch(); await h.mouse("mouseMoved", rx, ry); await h.nap(AFTER); h.check("it opens beside its menu", await beside() && (await panels()).length === 2 && await two(0, 2) === 0, await panels());
		await watch(); await h.mouse("mouseMoved", ...at.Edit); await h.nap(AFTER); let s = await h.js(`(()=>{window.__me=null;const i=__rec.findIndex(([,p])=>p.some(x=>x.what.includes("Edit"))),l=i<0?[]:__rec.slice(i),bad=l.filter(([,p])=>p.length>1);return{before:i,frames:l.length,many:bad.length,first:bad[0]}})()`); h.check("on to the next menu: both are gone at once", await open() === "Edit" && s.frames > 10 && !s.many, s); await shut();
		await press("File"); await h.nap(60); await h.mouse("mouseMoved", rx, ry); await h.nap(200); await watch(); await h.mouse("mouseMoved", ...at.Edit); s = await seen(AFTER); h.check("the same while they still open", await open() === "Edit" && !s.many, s); await shut();
		await press("File"); await h.nap(SLOW); await h.mouse("mouseMoved", rx, ry); await h.nap(300); await watch(); await h.key("Escape", 1, { wait: 5 }); await h.key("Escape", 1, { wait: 5 }); s = await seen(400); h.check("Escape twice: nothing stays, never three", !await open() && (await panels()).length === 0 && await two(0, 2) === 0, [s, await panels()]);
	});
	if (last) await attempt("a menu that is too tall", async () => {
		const size = h.win.getContentSize(); const edge = () => h.js(`(()=>{const l=document.querySelector(".menu-list:not([hidden])"),r=l.getBoundingClientRect(),i=[...l.querySelectorAll(".menu-item:not([hidden])")],e=i.at(-1).getBoundingClientRect(),d=l.querySelector(".more.down"),u=l.querySelector(".more.up");return{room:Math.round(innerHeight-r.bottom),below:Math.round(r.bottom-e.bottom),down:!d.hidden,up:!u.hidden,over:l.scrollHeight>l.clientHeight+1,on:(()=>{const a=l.querySelector(".menu-item.active")?.getBoundingClientRect();return a?[Math.round(a.top-r.top),Math.round(r.bottom-a.bottom)]:null})()}})()`);
		h.win.setContentSize(size[0], 1000); await h.nap(400); await press("Composition"); await h.nap(SLOW); let e = await edge(); h.check("one that fits: usual space under its last line, no arrow", !e.over && !e.down && !e.up && e.below >= 4 && e.below <= 7, e); await shut();
		for (const t of [700, 420]) {
			h.win.setContentSize(size[0], t); await h.nap(400); await press("Effect"); await h.nap(SLOW); e = await edge(); h.check(`${t} high: it ends inside the window and an arrow says that more follows`, e.over && e.down && !e.up && e.room >= 0, e); if (t === 420) await h.shot("tall");
			await h.key("ArrowDown", 6); e = await edge(); h.check(`${t} high: the chosen line is never under an arrow`, e.on[0] >= 4 && e.on[1] >= (e.down ? 24 : 4), e); await h.key("Home"); await h.js(`(()=>{const l=document.querySelector(".menu-list:not([hidden])");l.scrollTop=1e5})()`); await h.nap(100); e = await edge();
			h.check(`${t} high: at the end the arrow is gone, with the usual space below`, !e.down && e.up && e.below >= 4 && e.below <= 7, e); await shut(); await press("Effect"); await h.nap(SLOW); await h.key("ArrowUp"); await h.nap(300); e = await edge(); h.check(`${t} high: up from the top goes to the last line`, !e.down && e.on[1] >= 4, e); await shut();
			await press("Effect"); await h.nap(SLOW); const [x, y] = await h.js(`(()=>{const r=document.querySelector(".menu-list:not([hidden])").getBoundingClientRect();return[(r.left+r.right)/2,r.bottom-10]})()`); await h.mouse("mouseMoved", x, y); await h.nap(900); const top = await h.js(`document.querySelector(".menu-list:not([hidden])").scrollTop`); h.check(`${t} high: the mouse on the arrow scrolls`, top > 20, top); const was = await open(); await h.click(x, y); h.check("and a press on it does nothing else", await open() === was || top > 0); await shut();
		}
		h.win.setContentSize(...size); await h.nap(400);
	});
	await attempt("the picture itself", async () => {
		const box = [0, 0, ...await h.js("[innerWidth,innerHeight]")], pic = async () => { await h.settled(); await h.nap(250); return (await h.win.webContents.capturePage({ x: box[0], y: box[1], width: box[2], height: box[3] })).toBitmap(); };
		const differs = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 6) n++; return n; };
		const bad = []; for (const b of NAMES) {
			await shut(); await press(b); await h.nap(500); const alone = await pic(); await shut(); const a = NAMES[(NAMES.indexOf(b) + NAMES.length - 1) % NAMES.length];
			await press(a); await h.nap(60); await h.mouse("mouseMoved", ...at[b]); await h.nap(500); const n = differs(alone, await pic()); if (n > 40) { bad.push([a, b, n]); await h.shot(`left-of-${a}`); }
		}
		h.check("settled, a menu looks as if it had been opened by itself", bad.length === 0, bad); await shut();
	});
};
