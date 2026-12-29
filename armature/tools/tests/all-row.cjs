// The "All" row on top of the timeline: one diamond for each time any shown part has a key, and it is a key like any other (item 1 of docs/qol/armature.md).
module.exports = async (h) => {
	const { K, B, fresh, attempt, track, P, Y, menu } = require("./lib.cjs")(h), J = JSON.stringify, F = (n) => n / 60, L = "LeftShoulder.rotation.pitch", H = "RightHip.rotation.pitch";
	const frames = async (id) => (await track(id)).map((k) => +(k.t * 60).toFixed(3)), steps = () => h.js(`(async()=>(await import("./assets/index-BarETlm1.js")).tabs.active().store.past.length)()`);
	const at = (f, row = "All") => h.js(`__animator.timeline.diamondXY(${J(row)},${F(f)})`), px = async () => (await h.js("__animator.timeline.timeX(1)-__animator.timeline.timeX(0)")) / 60, picked = async () => (await h.st()).sel.keys.map((k) => `${k.id}@${Math.round(k.t * 60)}`).sort();
	const pose = () => fresh({ [P]: [K(0, 0), K(F(20), 40, B), K(F(60), 5)], [L]: [K(0, 0), K(F(20), 20)], [H]: [K(F(40), 7)] });
	const top = () => h.js(`(()=>{const o=document.querySelector(".tl-outline").getBoundingClientRect(),r=document.querySelector(".tl-row.all")?.getBoundingClientRect();return r?[r.top-o.top,r.height,document.elementFromPoint(r.left+60,r.top+11)?.closest(".tl-row")?.dataset.row]:null})()`);

	await attempt("click", async () => {
		await pose(); h.check("All is the first row", (await h.js("__animator.timeline.rows()"))[0] === "All" && J(await top()) === '[0,22,"All"]', await top());
		await h.click(...await at(20)); h.check("a click takes every key at that time and no other", J(await picked()) === J([L + "@20", P + "@20"].sort()), await picked());
		await h.click(...await at(40)); h.check("a time with a key on only one part works", J(await picked()) === J([H + "@40"]), await picked());
		await h.click(...await at(20), { mods: "Shift" }); h.check("Shift adds a pose", (await picked()).length === 3, await picked()); await h.click(...await at(40), { mods: "Shift" }); h.check("and takes it out", (await picked()).length === 2, await picked());
		h.check("no diamond where no part has a key", await at(30) === null);
		const look = async () => { const [x, y] = await at(20); await h.mouse("mouseMoved", x, y + 200); await h.nap(120); return h.js(`(()=>{const c=document.querySelector(".tl-right canvas"),r=c.getBoundingClientRect(),k=c.width/r.width,n=Math.round(14*k);return [...c.getContext("2d").getImageData(Math.round((${x}-r.left)*k-n/2),Math.round((${y}-r.top)*k-n/2),n,n).data].join()})()`); };
		await h.store("s.setSelection({keys:[],layer:null,props:[]})"); const none = await look(); await h.store(`s.setSelection({keys:[{id:${J(P)},t:${F(20)}}],layer:null,props:[]})`); const some = await look(); await h.store(`s.setSelection({keys:[{id:${J(P)},t:${F(20)}},{id:${J(L)},t:${F(20)}}],layer:null,props:[]})`); const every = await look();
		h.check("a pose chosen in part looks different from one chosen whole and from one not chosen", new Set([none, some, every]).size === 3, [none === some, some === every, none === every]);
	});
	await attempt("drag", async () => {
		await pose(); const u = await steps(), a = await at(20), w = await px(); await h.drag(a, [a[0] + 10 * w, a[1]]); h.check("dragging it moves all its keys by the same frames, no other", J([await frames(P), await frames(L), await frames(H)]) === "[[0,30,60],[0,30],[40]]", [await frames(P), await frames(L), await frames(H)]);
		h.check("one undo step", await steps() === u + 1); await h.key("Ctrl+z"); h.check("undo puts it back", J([await frames(P), await frames(L)]) === "[[0,20,60],[0,20]]");
		await h.click(...await at(20)); await h.key("F9"); const [p, l] = [await track(P), await track(L)]; h.check("Easy Ease acts on the whole pose", p[1].inInterp === "bezier" && l[1].inInterp === "bezier", [p[1], l[1]]); await h.key("Ctrl+z");
		await h.click(...await at(20)); await h.key("Ctrl+c"); await h.store(`s.setTime(${F(50)})`); await h.key("Ctrl+v"); h.check("copied and pasted as a whole", J([await frames(P), await frames(L)]) === "[[0,20,50,60],[0,20,50]]", [await frames(P), await frames(L)]); await h.key("Ctrl+z");
		await h.click(...await at(20)); await h.key("Delete"); h.check("deleted as a whole", J([await frames(P), await frames(L)]) === "[[0,60],[0]]", [await frames(P), await frames(L)]);
		await pose(); await h.click(...await at(0)); for (const f of [20, 40, 60]) await h.click(...await at(f), { mods: "Shift" }); const s = await at(60); await h.mouse("mouseMoved", ...s); await h.mouse("mousePressed", ...s, { mods: "Alt" }); for (let i = 1; i <= 8; i++) { await h.mouse("mouseMoved", s[0] + 60 * w * i / 8, s[1], { mods: "Alt", down: true }); await h.nap(16); } await h.mouse("mouseReleased", s[0] + 60 * w, s[1], { mods: "Alt" }); await h.nap(80);
		h.check("Alt+drag stretches whole poses", J([await frames(P), await frames(L), await frames(H)]) === "[[0,40,120],[0,40],[80]]", [await frames(P), await frames(L), await frames(H)]);
	});
	await attempt("box", async () => {
		await pose(); const a = await at(20), b = await at(40), c = await h.js(`__animator.timeline.keyXY(${J(P)},${F(20)})`); await h.drag([a[0] - 20, a[1] + 1], [b[0] + 20, a[1] + 2]); h.check("a box in the row takes the poses in it", J(await picked()) === J([H + "@40", L + "@20", P + "@20"].sort()), await picked());
		await h.drag([c[0] - 20, c[1] - 9], [c[0] + 20, c[1] + 9]); h.check("a box over a part takes that part's key only", J(await picked()) === J([P + "@20"]), await picked());
		await h.drag([c[0] - 20, c[1] + 4], [c[0] + 20, a[1] - 6]); h.check("also when it ends over All", !(await picked()).includes(H + "@20") && (await picked()).includes(P + "@20"), await picked());
	});
	await attempt("solo and shy", async () => {
		await pose(); await h.press('[data-solo="LeftShoulder"]'); await h.click(...await at(20)); h.check("with a part on Solo a pose is that part's keys", J(await picked()) === J([L + "@20"]), await picked()); h.check("a time of a hidden part has no diamond", await at(40) === null); await h.press('[data-solo="LeftShoulder"]');
		await h.press('[data-shy="LeftShoulder"]'); await h.press('[data-action="hide-shy"]'); await h.click(...await at(20)); h.check("a shy part that is hidden isn't in it", J(await picked()) === J([P + "@20"]), await picked()); await h.press('[data-action="hide-shy"]'); await h.press('[data-shy="LeftShoulder"]');
		await h.press('[data-twirl="RightShoulder"]'); await h.click(...await at(20)); h.check("an open part counts once", J(await picked()) === J([L + "@20", P + "@20"].sort()), await picked()); await h.press('[data-twirl="RightShoulder"]');
	});
	await attempt("scrolling", async () => {
		await pose(); await h.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 560, deviceScaleFactor: 1, mobile: false }); await h.nap(200); await h.press('[data-twirl="RightShoulder"]'); const a = await at(20); await h.mouse("mouseWheel", a[0], a[1] + 40, { dx: 0, dy: 300 }); await h.nap(150);
		const down = await h.js(`document.querySelector(".tl-outline").scrollTop`); h.check("All stays on top while the rows scroll", down > 0 && J(await top()) === '[0,22,"All"]' && J(await at(20)) === J(a), [down, await top()]); await h.click(...a); h.check("and a click there takes the pose, not the row beneath", (await picked()).length === 2, await picked());
		await h.press('[data-twirl="RightShoulder"]'); await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.nap(200);
	});
	await attempt("separate rows", async () => {
		await pose(); await menu("/Separate Axis Rows/").catch(async () => { await h.press(".menu-title", "View"); await menu("/Separate Axis Rows/"); }); await h.nap(100); await h.click(...await at(20)); h.check("with a row for each axis too, also of folded parts", (await picked()).length === 2, await picked()); await h.press(".menu-title", "View"); await menu("/Separate Axis Rows/");
	});
	await attempt("nothing", async () => {
		await fresh({}); h.check("without keys the row is there and empty", (await h.js("__animator.timeline.rows()"))[0] === "All" && await at(0) === null);
		await h.press(".tl-row.all .name", null, 0, { count: 2 }); h.check("a double-click says that there are no keys", /no keys yet/.test(await h.notice()), await h.notice());
	});
	await attempt("scene", async () => {
		const S = require("./lib-studio.cjs")(h); await S.newScene("AllRow"); h.check("an empty scene has no All row", !(await h.js("__animator.timeline.rows()")).includes("All"), await h.js("__animator.timeline.rows()"));
		const M = require("./lib-models.cjs"); await S.bring(S.file("AllRow.glb", M.chain({ n: 4 }))); await h.press('[data-action="new-box"]'); await h.nap(100); const [box, model] = (await h.doc()).layers.map((l) => l.id).sort((a, b) => (b[0] === "o") - (a[0] === "o")), ids = [`${box}.position.x`, `${model}_b1.rotation.x`];
		await h.store(`s.apply(d=>({...d,tracks:{${ids.map((i) => `${J(i)}:${J([K(0, 0), K(F(20), 1)])}`)}}}),"k")`); await h.nap(80); await h.click(...await at(20)); h.check("in a scene every layer counts, a folded model's bones too", J(await picked()) === J(ids.map((i) => i + "@20").sort()), await picked());
		const a = await at(20), w = await px(); await h.drag(a, [a[0] + 10 * w, a[1]]); h.check("and they move together", J([await frames(ids[0]), await frames(ids[1])]) === "[[0,30],[0,30]]", [await frames(ids[0]), await frames(ids[1])]);
	});
};
