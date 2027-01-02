// The timeline's zoom stands at the left end of its strip, with a magnifying glass (1.9.0): its place at every size and over the sounds, the playhead at 0 that runs through there, the glass.
const J = JSON.stringify;
module.exports = async (h) => {
	const L = require("./lib-shake.cjs")(h), { attempt, fresh, K } = L, size = require("./lib-size.cjs")(h), rows = Object.fromEntries(["pitch", "yaw", "roll"].map((a) => [`RightShoulder.rotation.${a}`, [K(0, 0), K(.5, 20), K(1, 0)]]));
	const place = () => h.js(`(()=>{const R=(n)=>{const r=n.getBoundingClientRect();return{l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width}},n=[...document.querySelectorAll(".tl-right")].find(n=>n.offsetParent),a=R(n),i=n.querySelector(".tl-zoom input"),s=R(i),g=n.querySelector(".tl-zoom svg"),o=document.querySelector(".tl-outline"),b=R(o),box=R(i.parentElement),lane=parseFloat(getComputedStyle(n).getPropertyValue("--tl-lane"))||0,c=(x,y)=>document.elementFromPoint(x,y);
		return{area:a,slider:s,box,glass:g&&R(g),hidden:g?.getAttribute("aria-hidden"),strip:[b.t+o.clientHeight,a.b-lane],lane,tip:i.title,hit:c(s.l+s.w/2,(s.t+s.b)/2)===i,name:g?.parentElement.getAttribute("aria-label")}})()`);
	const zoom = () => h.js(`Number(document.querySelector(".tl-zoom input").value)`), time = () => h.js(`__animator.store.time`), low = (t) => t <= 600;
	const whole = (what, p, t) => {
		h.check(`${what}: glass and slider at the left end, the glass 12 from the names`, p.glass && Math.abs(p.glass.l - p.area.l - 12) <= 1 && p.slider.l - p.glass.r >= 4 && p.slider.l - p.glass.r <= 8 && p.slider.r < p.area.r - 4 && Math.abs(p.glass.w - (low(t) ? 11 : 14)) < .6, p);
		h.check(`${what}: in the strip and nowhere else, whole and free for the mouse`, p.hit && p.box.t >= p.strip[0] - .6 && p.box.b <= p.strip[1] + .6 && p.glass && p.glass.t >= p.strip[0] && p.glass.b <= p.strip[1], p);
	};
	await attempt("its place", async () => {
		for (const [w, t] of [[1600, 1000], [1280, 860], [1000, 700], [800, 600], [800, 500]]) { await size(w, t); await fresh(rows); await h.key("u"); await h.nap(200); const p = await place(); whole(`${w} x ${t}`, p, t); if (w === 1280 || w === 800) for (const c of ["dark", "light"]) { await h.js(`Look.theme("${c}")`); await h.nap(450); h.note(h.path.basename(await h.shot(`zoom-${w}x${t}-${c}`))); } await h.js(`Look.theme("dark")`); }
		await size(1280, 860); await h.js(`document.querySelector(".tl-left").style.width="560px";dispatchEvent(new Event("resize"))`); await h.nap(300); whole("the names 560 wide", await place(), 860); await h.js(`document.querySelector(".tl-left").style.width="";dispatchEvent(new Event("resize"))`); await h.nap(300);
	});
	await attempt("the playhead at 0", async () => {
		await fresh(rows); await h.key("u"); await h.nap(150); const p = await place(), x = p.area.l + 14, mid = (p.strip[0] + p.strip[1]) / 2, clip = { x: Math.round(p.box.l), y: Math.ceil(p.box.t), width: Math.floor(p.box.w), height: Math.floor(p.box.b - p.box.t) };
		const shot = async (t) => { await h.store(`s.setTime(${t})`); await h.nap(200); return (await h.win.webContents.capturePage(clip)).toBitmap(); }, a = await shot(0), b = await shot(1); let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 6) n++; h.check("its line doesn't show through the zoom", a.length > 0 && n === 0, n);
		const line = await h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent);__animator.store.setTime(0);return c.width/c.clientWidth})()`); await h.nap(150); h.note(J(line));
		for (const [what, y] of [["in the ruler", p.area.t + 10], ["in the rows, just above the strip", p.strip[0] - 3]]) { await h.store("s.setTime(0)"); await h.nap(120); await h.drag([x, y], [x + 200, y], { steps: 6 }); await h.nap(120); h.check(`${what} it is taken at 0 as before`, await time() > .05, await time()); }
		await h.store("s.setTime(0)"); await h.nap(120); const z = await zoom(); await h.drag([p.slider.l + 6, mid], [p.slider.l + p.slider.w * .6, mid], { steps: 6 }); await h.nap(120); h.check("in the strip the slider is taken, the time stays", z === 0 && await zoom() > .4 && await time() === 0, [z, await zoom(), await time()]);
	});
	await attempt("the glass", async () => {
		const p = await place(); h.check("the slider keeps its tip; the picture is none for a screen reader, its button has a name", p.tip === "Zoom the timeline (= - \\)" && p.hidden === "true" && p.name === "Show the whole animation", p); const was = await zoom(); await h.click((p.glass.l + p.glass.r) / 2, (p.glass.t + p.glass.b) / 2); await h.nap(150); h.check("a click on it shows the whole animation", was > .4 && await zoom() === 0, [was, await zoom()]);
		await h.js("document.activeElement?.blur()"); await h.key("="); await h.nap(120); const more = await zoom(); await h.key("\\"); await h.nap(120); h.check("the keys zoom as before", more > 0 && await zoom() === 0, [more, await zoom()]);
	});
	await attempt("over the sounds", async () => {
		const S = await require("./lib-strip.cjs")(h); await size(1280, 860); await S.fresh(); await S.front("timeline"); await h.nap(300); const p = await place(); h.check("there are sounds under the strip", p.lane > 20, p.lane); whole("over the sounds", p, 860); h.note(h.path.basename(await h.shot("zoom-sounds"))); await size(800, 500); const q = await place(); whole("over the sounds, 800 x 500", q, 500);
	});
};
