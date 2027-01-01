// Auto Key as a switch in the timeline's bar (0.7.0): on it makes a property's first key by itself, off it makes no new key, for every kind of layer; remembered; undo; what is keyed on purpose.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), M = require("./lib-models.cjs"), { attempt, fresh, K, P, Y, R, track, select, autoKey, newScene, bring, near } = { ...require("./lib-studio.cjs")(h) }, check = (n, ok, got) => h.check(n, ok, got === undefined || typeof got === "string" ? got : J(got));
	const sw = '[data-keying="auto"]', on = () => h.js(`document.querySelector('${sw}').getAttribute("aria-checked")`), at = (t) => h.store(`s.setTime(${t})`), undo = () => h.store("return s.current().past.length"), note = async () => (await h.notice()) || "";
	const same = async (fn) => { const a = J(await h.doc()), u = await undo(); await fn(); await h.nap(60); return { same: J(await h.doc()) === a, steps: await undo() - u, note: await note() }; };
	const three = (a, b) => ({ [P]: [K(0, a), K(1, b)], [Y]: [K(0, 0), K(1, 0)], [R]: [K(0, 0), K(1, 0)] }), turn = (l, a) => h.js(`__animator.applyGizmo(${J(l)},[${Math.cos(a / 2)},${Math.sin(a / 2)},0,0])`), times = async (id) => (await track(id)).map((k) => +k.t.toFixed(3));
	const refused = (r) => r.same && r.steps === 0 && /^Not changed: .* has keys, but none at this time, and Auto Key is off\./.test(r.note);

	await attempt("the switch", async () => {
		await fresh({}); check("on by default, a switch, in the timeline's bar beside Hide Shy", await on() === "true" && await h.js(`(()=>{const b=document.querySelector('${sw}');return b.getAttribute("role")==="switch"&&b.closest(".tl-head")!==null&&b.parentElement.nextElementSibling.matches(".tl-hide-shy")&&document.querySelectorAll('${sw}').length===1})()`));
		check("its tip says what on and off do", await h.js(`(()=>{const t=document.querySelector(".tl-auto").title;return t.startsWith("Auto Key is on (Shift+A)")&&/\\nOn: /.test(t)&&/\\nOff: no new keys/.test(t)})()`), await h.js(`document.querySelector(".tl-auto").title`));
		const x = () => h.js(`(()=>{const b=document.querySelector('${sw}'),c=getComputedStyle(b,"::after");return [new DOMMatrix(c.transform).e,getComputedStyle(b).backgroundColor]})()`), a = await x(); await h.press(sw); await h.js(`Promise.all(document.querySelector('${sw}').getAnimations({subtree:true}).map(a=>a.finished)).then(()=>true)`); const b = await x(); // the knob's way is over when its transition says so
		check("a press turns it off: the knob goes to the other side, not only the colour", await on() === "false" && a[0] === 12 && b[0] === 0 && a[1] !== b[1], [a, b]); check("and the space key still plays", await h.js(`document.activeElement!==document.querySelector('${sw}')`));
		await h.press(".tl-auto"); check("its word can be pressed too", await on() === "true"); await h.key("Shift+a"); check("Shift+A does the same", await on() === "false"); check("the menu shows it", await h.js(`(()=>{const m=document.querySelector('[data-command="toggleAutoKey"]');return m!==null&&!m.classList.contains("disabled")&&!m.disabled})()`));
		check("remembered", await h.js(`JSON.parse(localStorage.getItem("r6anim.editPrefs")).autoKey`) === false); h.win.webContents.reload(); await h.nap(300); await h.until("window.__animator?.ready", 20000); await h.nap(300); check("off after a new start", await on() === "false");
		await h.js(`localStorage.setItem("r6anim.editPrefs",'{"splitRows":false}')`); h.win.webContents.reload(); await h.nap(300); await h.until("window.__animator?.ready", 20000); await h.nap(300); check("settings that don't have it yet: on", await on() === "true");
	});
	await attempt("room in the bar", async () => {
		await fresh({}); for (const [w, ht] of [[1600, 1000], [1067, 628], [800, 500], [620, 480], [533, 333]]) for (const clock of ["frames", "timecode"]) {
			await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await h.nap(250); await h.js(`document.querySelector(".tl-time").click()`); await h.nap(60);
			const l = await h.js(`(()=>{const c=document.querySelector(".tl-head").getBoundingClientRect(),q=[...document.querySelectorAll(".tl-head>*,.tl-head .tl-play>*,.tl-head .switch")].filter(e=>e.offsetParent).map(e=>[e.className,e.getBoundingClientRect(),e.scrollWidth>e.clientWidth+1]);return {out:q.filter(([n,r,cut])=>r.left<c.left||r.right>c.right-1||cut).map(([n,r])=>[n,Math.round(r.right-c.right)]),wide:Math.round(c.width),on:!!document.querySelector('${sw}').offsetParent}})()`);
			check(`${w} x ${ht}: everything in the bar fits (${clock}), the column is no wider than in 0.6.2`, !l.out.length && l.on && l.wide <= (w <= 640 ? 340 : 380), l);
		}
		await h.send("Emulation.clearDeviceMetricsOverride", {}); await h.nap(200);
	});
	await attempt("R6, on", async () => {
		await fresh({}); await autoKey(true); await at(.5); const u = await undo(); await turn("RightShoulder", .5); check("a part without keys gets one at 0 and one here", J(await times(P)) === "[0,0.5]", await times(P)); check("one undo step", await undo() - u === 1); await h.key("Ctrl+z"); check("undo takes it back", (await track(P)).length === 0);
		await fresh(three(0, 40)); await at(.5); await turn("RightShoulder", .5); check("a part with keys gets one between them", J(await times(P)) === "[0,0.5,1]", await times(P));
	});
	await attempt("R6, off", async () => {
		await fresh({}); await autoKey(false); await at(.5); let u = await undo(); await turn("RightShoulder", .5); let d = await h.doc(); check("a part without keys takes the pose and gets no key", !d.tracks[P] && Math.abs(d.statics[P]) > 1 && await undo() - u === 1, [d.tracks[P], d.statics[P]]); await h.key("Ctrl+z"); check("undo", !(await h.doc()).statics[P]);
		await fresh(three(0, 40)); await at(1); u = await undo(); await turn("RightShoulder", .5); const k = await track(P); check("on a key, that key changes and no other", J(k.map((x) => x.t)) === "[0,1]" && k[0].v === 0 && Math.abs(k[1].v - 40) > 1 && await undo() - u === 1, k.map((x) => [x.t, x.v])); await h.key("Ctrl+z"); check("undo", (await track(P))[1].v === 40);
		await at(.5); const r = await same(() => turn("RightShoulder", .5)); check("between keys nothing changes, and it is said", refused(r) && r.note.includes("Right Arm Rotation"), r);
		await at(.25); await h.nap(50); const q = await same(() => h.js(`__animator.applyGizmoMove("RightShoulder",[.3,0,0])`)); check("another property of the same part, without keys, can change there", !q.same && q.steps === 1 && !Object.keys((await h.doc()).tracks).some((x) => x.includes("slide")), [q.steps, Object.keys((await h.doc()).tracks)]);
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await at(1); await h.js(`__animator.applyGizmo("RightShoulder",[${Math.cos(.2)},0,${Math.sin(.2)},0])`); const t = (await h.doc()).tracks, other = [Y, R].filter((i) => t[i]); check("an axis without keys in a keyed row: it starts there, the rest of the animation stays", other.length > 0 && other.every((i) => t[i].length === 2 && t[i][0].v === 0), other.map((i) => t[i].map((x) => [x.t, x.v])));
	});
	await attempt("dragging a ring, off", async () => {
		await fresh(three(0, 40)); await autoKey(false); await select("RightShoulder"); await h.key("r"); await at(.5); await h.nap(100); const g0 = await h.js(`__animator.gizmoHandle("X")`), r = await same(() => D.pull("X", 40)); check("a ring turned between keys: the part stays, one word, no undo step", refused(r), r); const g1 = await h.js(`__animator.gizmoHandle("X")`); await autoKey(true); check("turned on, the word goes", !await note(), await note()); await autoKey(false); check("and the ring stands where it was", near([g1.x, g1.y], [g0.x, g0.y], 1), [g0, g1]);
		await at(1); const u = await undo(); await D.pull("X", 40); const k = await track(P); check("on a key the ring turns it, one undo step", k.length === 2 && k[1].v !== 40 && await undo() - u === 1, k.map((x) => [x.t, x.v]));
	});
	await attempt("number fields, off", async () => {
		await fresh(three(0, 40)); await autoKey(false); await h.press('[data-twirl="RightShoulder"]'); await select("RightShoulder"); await h.key("r"); await at(.5); await h.nap(100); const f = `[data-field^="RightShoulder.rotation"]`, text = () => h.js(`document.querySelector('${f}').textContent`), was = await text();
		const typed = await same(async () => { await h.press(f); await h.key("Ctrl+a"); await h.type("77"); await h.key("Enter"); }); check("a number typed between keys goes back, with the word", refused(typed) && await text() === was, [typed, was, await text()]);
		const p = await h.at(f), pulled = await same(() => h.drag(p, [p[0] + 60, p[1]], { steps: 6 })); check("a number pulled too", refused(pulled) && await text() === was, [pulled, await text()]);
		await at(1); await h.nap(60); await h.press(f); await h.key("Ctrl+a"); await h.type("77"); await h.key("Enter"); await h.nap(80); check("on a key it counts", Object.values((await h.doc()).tracks).some((t) => t.length === 2 && t[1].v === 77), (await track(P)).map((x) => x.v));
	});
	await attempt("on purpose, off", async () => {
		await fresh(three(0, 40)); await autoKey(false); await at(.5); await select("RightShoulder"); await h.nap(80); await h.press('[data-nav="key"][data-id~="RightShoulder.rotation.pitch"]'); let t = await times(P); check("the diamond in the row sets a key", J(t) === "[0,0.5,1]", t); await turn("RightShoulder", .5); const k = await track(P); check("and then the pose goes into it", k.length === 3 && Math.abs(k[1].v - 20) > 1 && k[0].v === 0 && k[2].v === 40, k.map((x) => [x.t, x.v]));
		await fresh({}); await at(.5); await h.press('[data-keying="pose"]'); check("Key Pose", J(await times(P)) === "[0.5]", await times(P)); 		await fresh(three(0, 40)); await select("RightShoulder", [{ id: P, t: 1 }]); await h.key("Ctrl+c"); await at(.5); await h.key("Ctrl+v"); await h.nap(80); check("paste", (await times(P)).includes(.5), await times(P));
	});
	await attempt("separate rows, off", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await autoKey(false); await D.menu("/Separate Axis Rows|Separate/"); const split = await h.js(`JSON.parse(localStorage.getItem("r6anim.editPrefs")).splitRows`); await at(.5); await h.js(`__animator.applyGizmoMove("RightShoulder",[.3,0,0])`); await h.press('[data-twirl="RightShoulder"]'); await h.nap(80); await h.press(`[data-stopwatch="${Y}"]`); check("a stopwatch makes a key", (await times(Y)).length === 1, await times(Y)); check("with a row for each axis, each stands for itself", split === true && !Object.keys((await h.doc()).tracks).some((x) => x.includes("slide")), split); const r = await same(() => turn("RightShoulder", .5)); check("and a keyed one is left alone between keys", refused(r), r); await D.menu("/Separate Axis Rows|Separate/");
	});
	await attempt("the hand", async () => {
		await fresh({}, {}, { handTrack: [{ t: 0, hand: "right" }, { t: 1, hand: "left" }], weapon: "sword" }); await autoKey(false); await h.press('[data-twirl="Weapon"]'); await h.nap(80); const seen = await h.js(`!!document.querySelector("[data-hand]")`); check("a sword has a hand switch", seen); await at(.5); const r = await same(() => h.press("[data-hand]")); check("the hand between its keys stays", refused(r), r);
	});

	const put = (tracks, statics = {}) => h.store(`s.apply(d=>({...d,tracks:{...d.tracks,...${J(tracks)}},statics:{...Object.fromEntries(Object.entries(d.statics).filter(([k])=>!(k in ${J(tracks)}))),...${J(statics)}}}),"k")`);
	/** A layer moved by `move`, whose property `id` moves with it: off without keys, on a key, between keys; then on. `records`: whether Auto Key makes the first key by itself. */
	const kind = async (name, id, move, records, ids = [id]) => {
		const val = (d, x) => d.tracks[x]?.map((k) => [+k.t.toFixed(3), k.v]) ?? d.statics[x], all = await h.js(`Object.fromEntries(${J(ids)}.map(i=>[i,__animator.store.doc.statics[i]??0]))`), v0 = all[id];
		await autoKey(false); await at(.5); let u = await undo(); await move(); let d = await h.doc(); check(`${name}, off, no keys: it moves, no key`, !d.tracks[id] && d.statics[id] !== v0 && await undo() - u === 1, [val(d, id), v0, await undo() - u]); await h.key("Ctrl+z");
		await put(Object.fromEntries(ids.map((x) => [x, [K(0, 0), K(1, 1)].map((k) => ({ ...k, v: all[x] }))]))); const r = await same(move); check(`${name}, off, between keys: stays, with the word`, refused(r), r);
		await at(1); u = await undo(); await move(); d = await h.doc(); check(`${name}, off, on a key: that key`, d.tracks[id].length === 2 && d.tracks[id][0].v === v0 && d.tracks[id][1].v !== v0 && await undo() - u === 1, val(d, id)); await h.key("Ctrl+z");
		await autoKey(true); await at(.5); await move(); d = await h.doc(); check(`${name}, on, between keys: a key here`, d.tracks[id].length === 3 && d.tracks[id][1].t === .5, val(d, id)); await h.key("Ctrl+z"); await h.key("Ctrl+z");
		await move(); d = await h.doc(); check(`${name}, on, no keys: ${records ? "a key at 0 and one here" : "no key, as in 0.6.2"}`, records ? d.tracks[id]?.length === 2 : !d.tracks[id], val(d, id)); await h.key("Ctrl+z");
	}, axes = (x) => ["x", "y", "z"].map((a) => `${x}.position.${a}`), go = (x) => () => h.js(`__animator.applyGizmoMove(${J(x)},[1.5,2.5,.5])`);
	await attempt("scene", async () => {
		await newScene("Room"); await bring(D.file("Arm.glb", M.chain({ n: 3 })));
		await kind("model", "m1.position.x", go("m1"), false, axes("m1")); await kind("bone", "m1_b1.rotation.x", () => h.js(`__animator.applyGizmo("m1_b1",[${Math.cos(.2)},${Math.sin(.2)},0,0])`), true, ["x", "y", "z"].map((a) => `m1_b1.rotation.${a}`));
		await h.press("[data-action=new-box]"); await h.nap(80); let id = (await h.st()).sel.layer; await kind("box", `${id}.position.x`, go(id), true, axes(id)); await h.press("[data-action=new-light]"); await h.nap(80); id = (await h.st()).sel.layer; await kind("light", `${id}.position.x`, go(id), true, axes(id));
		await h.press("[data-action=new-null]"); await h.nap(80); id = (await h.st()).sel.layer; await kind("null", `${id}.position.x`, go(id), false, axes(id)); await h.js(`document.querySelector('[data-command="newCamera"]').click()`); await h.nap(150); id = (await h.st()).sel.layer; await kind("camera", `${id}.position.x`, go(id), false, axes(id));
		check("still a scene that opens", await h.js(`import("./assets/index-BarETlm1.js").then(b=>b.parseScene(b.serializeScene(__animator.store.doc)).ok)`));
	});
	await attempt("2D", async () => {
		await D.project("Flat", 300, 200); await D.bring(D.pic("q.png", D.quarters(80, 40))); await select("p1"); const p = await h.js(`(()=>{const d=__animator.store.doc;return [d.statics["p1.position.x"]??0,d.statics["p1.position.y"]??0]})()`);
		await kind("picture", "p1.position.x", async () => { await select("p1"); await h.nap(60); await h.drag(await D.at(p[0], p[1]), await D.at(p[0] + 30, p[1] + 10), { steps: 6 }); }, true, ["p1.position.x", "p1.position.y"]);
		check("the switch is there in a 2D project", await h.js(`document.querySelector('${sw}').offsetParent!==null`));
	});
	await attempt("Claude and files", async () => {
		const make = async (name) => { const r = await h.mcp("new_animation", { name }); return JSON.parse(r.text).path; }, op = async (path) => { const e = async (t, v) => h.mcp("edit_animation", { path, ops: [{ op: "key", prop: P, t, v }] }); for (const [t, v] of [[0, 0], [1, 40], [.5, 77]]) await e(t, v); return JSON.parse(h.fs.readFileSync(h.path.resolve(process.env.R6ANIM_DIR, path), "utf8")).tracks[P].map((k) => [k.t, k.v]); };
		await autoKey(false); const no = J(await op(await make("Claude Off"))); await autoKey(true); const yes = J(await op(await make("Claude On"))); check("Claude's keys are set whatever the switch says", no === yes && no === "[[0,0],[0.5,77],[1,40]]", [no, yes]);
		const f = await fresh(three(0, 40)), was = h.fs.readFileSync(f, "utf8"); await autoKey(false); await at(.5); await turn("RightShoulder", .5); await h.nap(60); check("a refused pose leaves the file saved", !(await h.st()).dirty && h.fs.readFileSync(f, "utf8") === was);
		const text = () => h.js(`import("./assets/index-BarETlm1.js").then(b=>b.serialize(__animator.store.doc))`), a = await text(); await autoKey(true); check("the switch is not in the file", await text() === a && !/autoKey/i.test(a));
	});
};
