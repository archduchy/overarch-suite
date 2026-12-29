// A bone's keys in the timeline: made with the rings, seen in the bone's own row, clicked, dragged. And the import notice over the ruler.
module.exports = async (h) => {
	const S = require("./lib-studio.cjs")(h), M = require("./lib-models.cjs"), { attempt, track, rows, colours, at } = S;
	await attempt("keys on bone rows", async () => {
		await S.newScene("Keys"); await S.bring(S.file("Snake.glb", M.chain({ n: 6, len: 1, side: .3 }))); h.check("Auto Key is on", await S.autoKey(true));
		h.check("before anything is posed no row has a key", Object.keys((await h.doc()).tracks).length === 0);
		for (const [t, px] of [[0, 60], [.5, -50], [1.5, 70]]) for (const b of [1, 3]) { await h.store(`s.setTime(${t})`); await h.press(`[data-name="m1_b${b}"]`); await h.nap(60); await S.pull("Z", px); }
		const id = "m1_b1.rotation.z", k = await track(id); h.check("three poses make three keys on the bone", k.map((x) => x.t).join() === "0,0.5,1.5", k.map((x) => [x.t, x.v]));
		await h.store("s.setTime(1);s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(150);
		const names = await rows(); h.check("the bones' rows are open", names.length === 7, names);
		const rowY = async (r) => h.js(`(()=>{const b=document.querySelector('[data-name="${r}"]').closest(".tl-row").getBoundingClientRect();return b.top+b.height/2})()`);
		for (const b of [1, 3]) for (const t of [0, .5, 1.5]) {
			const p = await h.js(`__animator.timeline.keyXY("m1_b${b}.rotation.z",${t})`), x = await h.js(`__animator.timeline.timeX(${t})`), y = await rowY(`m1_b${b}`); if (!p) { h.check(`bone ${b + 1}: a key at ${t} s has a place`, false); continue; }
			const here = await colours(p[0], p[1]), empty = await colours(await h.js(`__animator.timeline.timeX(${t}+.2)`), p[1]);
			h.check(`bone ${b + 1}: its key at ${t} s is drawn at that time in its own row`, Math.abs(p[0] - x) < 1 && Math.abs(p[1] - y) < 2 && here.length > empty.length && here.some(([c]) => !empty.some(([d]) => d === c)), { p, x, y, here: here.slice(0, 3), empty: empty.slice(0, 3) });
		}
		const other = await colours(await h.js("__animator.timeline.timeX(.5)"), await rowY("m1_b2")); h.check("a bone that was not posed shows none there", other.length <= 2, other);
		let p = await h.js(`__animator.timeline.keyXY("${id}",.5)`); await h.click(...p); let s = (await h.st()).sel; h.check("a click on it selects the bone's key", s.layer === "m1_b1" && s.keys.length === 3 && s.keys.every((x) => x.t === .5 && x.id.startsWith("m1_b1.rotation.")), s);
		const lit = await colours(p[0], p[1]); h.check("a selected key looks different", lit[0][0] !== (await colours(...await h.js(`__animator.timeline.keyXY("m1_b3.rotation.z",.5)`)))[0][0], lit.slice(0, 2));
		const was = k[1].v, to = await h.js("__animator.timeline.timeX(1)"); await h.drag(p, [to, p[1]], { steps: 10 }); const now = await track(id); h.check("dragged in its row it moves to that time with its value", now.map((x) => x.t).join() === "0,1,1.5" && now[1].v === was, now.map((x) => [x.t, x.v]));
		h.check("the other bone's keys stay", (await track("m1_b3.rotation.z")).map((x) => x.t).join() === "0,0.5,1.5"); await h.key("Ctrl+z"); h.check("one undo puts it back", (await track(id)).map((x) => x.t).join() === "0,0.5,1.5");
		await h.store("s.setTime(.5);s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(200); await h.shot("keys");
	});
	await attempt("the notice", async () => {
		await S.newScene("Notice"); await S.bring(S.file("Snake.glb", M.chain({ n: 6, len: 1, side: .3 }))); const t0 = Date.now(), text = await h.notice(); h.check("the import says what came in", /6 bones/.test(text), text);
		const b = await h.js(`(()=>{const a=document.querySelector("[data-notice]").getBoundingClientRect(),c=document.querySelector(".tl-right canvas").getBoundingClientRect();return {l:a.left,r:a.right,t:a.top,b:a.bottom,ct:c.top,cr:c.right}})()`), y = await h.js("__animator.timeline.rulerY()"), x = (b.l + b.r) / 2;
		h.note(`the notice covers ${Math.round(b.l)}-${Math.round(b.r)} x ${Math.round(b.t - b.ct)}-${Math.round(b.b - b.ct)} of the timeline; the ruler's line is at ${Math.round(y - b.ct)}`);
		const all = await h.js(`(()=>{const a=document.querySelector("[data-notice]").getBoundingClientRect();return ["#side","#bottom",".chrome"].filter(s=>{const r=document.querySelector(s).getBoundingClientRect();return a.left<r.right&&a.right>r.left&&a.top<r.bottom&&a.bottom>r.top})})()`); h.check("it covers no part of the timeline, its ruler, the right column or the bar", all.length === 0 && b.b <= b.ct, [all, b]);
		await h.store("s.setTime(0)"); await h.click(x, y); const t = (await h.st()).time, want = await h.js(`(()=>{const T=__animator.timeline,a=T.timeX(0),b=T.timeX(1);return (${x}-a)/(b-a)})()`); h.check("a click on the ruler still moves the time while it is there", Math.abs(t - Math.min(want, 2)) < .02, [t, want]);
		h.check("the notice is still there then", /6 bones/.test(await h.notice())); await h.until(`!document.querySelector("[data-notice]").textContent`, 14000); const took = Date.now() - t0; h.check("it goes away by itself within 10 s", !(await h.notice()) && took < 10500, took);
	});
};
