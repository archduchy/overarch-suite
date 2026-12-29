// What the review of 1.0.0 found, one part each: Escape in the Shake panel, the arrow keys in a precomp's Start, commands with several parts chosen, Delete after a click on empty
// graph space. (The rows of a shake: shake-whole.cjs. Files on a slow drive: session.cjs.)
const J = JSON.stringify;
module.exports = async (h) => {
	const Z = require("./lib-shake.cjs")(h), V = require("./lib-view.cjs")(h), { attempt, fresh, K, P, Y, track, select, newScene, autoKey, near } = require("./lib-studio.cjs")(h), check = (n, ok, got) => h.check(n, !!ok, got === undefined || typeof got === "string" ? got : J(got));
	const undo = () => h.store("return s.current().past.length"), at = (t) => h.store(`s.setTime(${t})`).then(() => h.nap(60)), doc = async () => J(await h.doc()), L = "LeftShoulder.rotation.pitch", LY = "LeftShoulder.rotation.yaw", A = "RightShoulder.shakeAmplitude", F = "RightShoulder.shakeFrequency", LA = "LeftShoulder.shakeAmplitude", LF = "LeftShoulder.shakeFrequency";
	/** Several parts at once, as Ctrl+click on their names leaves them; the last one is the one with the handles. */
	const several = (props, last) => h.store(`s.setSelection({keys:[],layer:${J(last)},props:${J(props)}})`).then(() => h.nap(80)), value = (id, t) => h.js(`import("./studio/app.js").then(({app})=>app.valueAt(app.store.doc,${J(id)},${t}))`);
	const two = async () => { await fresh({ [P]: [K(0, 10), K(1, 50)], [L]: [K(0, 1), K(1, 2)] }); await autoKey(true); await Z.shake(["RightShoulder"], { amplitude: 100, frequency: 4, seed: 3 }); await Z.shake(["LeftShoulder"], { amplitude: 30, frequency: 9, seed: 5 }); await at(.5); };
	const keyed = () => h.store(`s.apply(d=>{const st={...d.statics};delete st[${J(A)}];return{...d,statics:st,tracks:{...d.tracks,[${J(A)}]:[${J(K(0, 100))},${J(K(1, 40))}]}}},"k")`).then(() => h.nap(60));
	const all = () => h.js(`[...document.querySelectorAll('[data-panel="shake"] .num[data-shake]')].filter(n=>n.offsetParent).map(n=>n.dataset.shake)`);

	await attempt("Escape in the Shake panel", async () => {
		await two(); await Z.choose("RightShoulder"); if ((await all()).length < 9) await Z.press("axes"); // the single axes are folded away at first
		for (const [say, ready] of [["one part", () => Z.choose("RightShoulder")], ["two parts", () => several([P, L], "LeftShoulder")], ["one part with keys", async () => { await keyed(); await Z.choose("RightShoulder"); }], ["two parts, one with keys", () => several([P, L], "LeftShoulder")]]) {
			await ready(); const list = await all(); check(`${say}: the panel has its fields`, list.length >= 9 && ["amplitude", "frequency", "seed"].every((k) => list.includes(k)), list); const bad = [];
			for (const k of list) {
				const was = await doc(), u = await undo(); await Z.press(k); await h.key("ArrowUp"); await h.key("ArrowUp"); await h.nap(50); const changed = await doc() !== was; await h.key("Escape"); await h.nap(60); if (!changed || await doc() !== was || await undo() !== u) bad.push([k, "arrows", changed, await doc() === was, await undo() - u]);
				if (await h.js(`!!document.querySelector("input.num-edit")`)) { await h.key("Escape"); await h.nap(40); }
			}
			check(`${say}: arrows, then Escape: every field as it was, nothing to undo`, !bad.length, bad);
		}
		await two(); await several([P, L], "LeftShoulder"); const was = await doc(), u = await undo();
		await Z.scrub("amplitude", 20); const d = await h.doc(); check("dragged: both parts have it, one step", d.statics[A] === d.statics[LA] && d.statics[A] !== 100 && await undo() - u === 1, [d.statics[A], d.statics[LA], await undo() - u]); await h.key("Ctrl+z"); await h.nap(60); check("and one undo gives each its own back", await doc() === was);
	});
	await attempt("Reset in the Shake panel", async () => {
		await two(); await several([P, L], "LeftShoulder"); const reset = async (k) => { const [x, y] = await Z.at(k); await h.click(x, y, { button: "right" }); await h.nap(120); const there = await h.js(`(()=>{const b=document.querySelector('[data-number-menu="reset"]');return b?!b.disabled&&b.getAttribute("aria-disabled")!=="true":null})()`); if (there) await h.js(`document.querySelector('[data-number-menu="reset"]').click()`); else await h.key("Escape"); await h.nap(100); return there; };
		const u = await undo(); await reset("amplitude"); let d = await h.doc(); check("the strength goes back to 100 %, for both parts, in one step", d.statics[A] === 100 && d.statics[LA] === 100 && await undo() - u === 1, [d.statics[A], d.statics[LA], await undo() - u]); await reset("frequency"); d = await h.doc(); check("the speed to 6", d.statics[F] === 6 && d.statics[LF] === 6, [d.statics[F], d.statics[LF]]);
		const was = await doc(); check("a seed has nothing to go back to", !await reset("seed") && await doc() === was);
	});
	await attempt("the arrow keys in a precomp's Start", async () => {
		await newScene("Start"); await h.store(`s.apply(d=>({...d,layers:[{id:"p1",kind:"precomp",name:"Walk",parent:null,src:"Walk/Walk.r6anim",start:0,look:"player"},...d.layers]}),"p")`); await select("p1"); await h.nap(150); const f = '[data-scene="start"].num', start = async () => (await h.doc()).layers.find((l) => l.id === "p1").start, frame = 1 / (await h.doc()).comp.fps;
		await h.js(`document.querySelector(${J(f)}).focus()`); const t = (await h.st()).time; for (let i = 0; i < 3; i++) { await h.key("ArrowUp"); await h.nap(60); } check("three times up are three frames, and the field keeps the keys", near([await start()], [3 * frame], 1e-6) && (await h.st()).time === t && await h.js(`document.activeElement?.closest('[data-scene="start"]')!==null`), [await start() / frame, (await h.st()).time - t]);
		await h.store(`s.apply(d=>({...d,layers:d.layers.map(l=>l.id==="p1"?{...l,start:0.5}:l)}),"q")`); await h.nap(100); const shown = await h.js(`document.querySelector(${J(f)}).textContent`); await h.key("Ctrl+z"); await h.nap(100); check("the field still follows what else changes it", shown !== await h.js(`document.querySelector(${J(f)}).textContent`), shown);
	});
	await attempt("several parts chosen", async () => {
		await fresh({ [P]: [K(0, 10), K(1, 50)], [Y]: [K(0, 5), K(1, 5)], [L]: [K(0, 20), K(1, 30)], [LY]: [K(0, 8), K(1, 8)] }); await autoKey(true); await at(.5); await several([P, L], "LeftShoulder"); let u = await undo(); await h.key("Alt+r"); await h.nap(80); check("Alt+R: both arms straight, one step", (await Promise.all([P, Y, L, LY].map((id) => value(id, .5)))).every((v) => Math.abs(v) < 1e-9) && await undo() - u === 1, [await value(P, .5), await value(L, .5), await undo() - u]); await h.key("Ctrl+z"); await h.nap(60);
		u = await undo(); await h.key("h"); await h.nap(80); check("H: both are hidden, nothing to undo", J((await V.hidden()).sort()) === J(["LeftShoulder", "RightShoulder"]) && await undo() === u, await V.hidden()); await h.key("h"); await h.nap(80); check("H again: both are back", !(await V.hidden()).length, await V.hidden());
		await select("LeftShoulder"); await h.key("h"); await h.nap(60); await several([P, L], "LeftShoulder"); await h.key("h"); await h.nap(80); check("one hidden, one not: H hides the other too", (await V.hidden()).length === 2, await V.hidden()); await h.key("Alt+h"); await h.nap(60);
		u = await undo(); const before = await doc(); await h.key("Shift+e"); await h.nap(100); await h.js(`(()=>{const r=document.querySelector(".between-slide");r.value=0;r.dispatchEvent(new Event("input",{bubbles:true}))})()`); await h.nap(60); check("Shift+E: the slider says how many and moves both, one step", /2 parts/.test(await h.js(`document.querySelector(".between-what").textContent`)) && near([await value(P, .5), await value(L, .5)], [10, 20], 1e-9) && await undo() - u === 1, [await h.js(`document.querySelector(".between-what").textContent`), await value(P, .5), await value(L, .5)]); await h.key("Escape"); await h.nap(60); check("and Escape puts both back", await undo() === u && await doc() === before);
	});
	await attempt("several layers chosen", async () => {
		await newScene("Several"); await autoKey(false); for (const b of ["new-box", "new-ball"]) { await h.press(`[data-action="${b}"]`); await h.nap(100); } const [a, b] = (await h.doc()).layers.filter((l) => l.kind === "object").map((l) => l.id), X = [a, b].map((i) => i + ".position.x"), S = [a, b].map((i) => i + ".scale.x");
		await h.store(`s.apply(d=>({...d,statics:{...d.statics,${J(X[0])}:3,${J(X[1])}:4,${J(S[0])}:2,${J(S[1])}:5}}),"k")`); await several(X, b); let u = await undo(); await h.key("Alt+p"); await h.nap(80); let d = await h.doc(); check("Alt+P: both back to the middle, one step", X.every((i) => !d.statics[i]) && await undo() - u === 1, X.map((i) => d.statics[i])); u = await undo(); await h.key("Alt+s"); await h.nap(80); d = await h.doc(); check("Alt+S: both full size, one step", S.every((i) => (d.statics[i] ?? 1) === 1) && await undo() - u === 1, S.map((i) => d.statics[i]));
		const n = d.layers.length; await several(X, b); u = await undo(); await h.key("Ctrl+d"); await h.nap(150); d = await h.doc(); const ids = await h.js(`import("./studio/app.js").then(({app})=>[...app.chosenRows(app.store.doc,app.store.selection)])`); check("Ctrl+D: both twice, in one step, and the copies are chosen", d.layers.length === n + 2 && await undo() - u === 1 && ids.length === 2 && !ids.includes(a) && !ids.includes(b), [d.layers.map((l) => l.name), ids]); await h.key("Ctrl+z"); await h.nap(80); check("one undo takes both away", (await h.doc()).layers.length === n);
	});
	await attempt("Delete after a click on empty graph space", async () => {
		await newScene("Graph"); await autoKey(false); await h.press('[data-action="new-box"]'); await h.nap(100); const a = (await h.st()).sel.layer, x = a + ".position.x"; await h.store(`s.apply(d=>({...d,tracks:{...d.tracks,${J(x)}:[${J(K(0, 0))},${J(K(.5, 1))},${J(K(1, 0))}]}}),"k")`); await h.click(...await h.at(`[data-name="${a}"]`)); await h.nap(80); await h.key("Shift+F3"); await h.nap(150);
		const n = (await h.doc()).layers.length;
		// above the time after the last key there is no key and no move: that is empty in all three graphs (the space between two keys isn't: it is their move, and a click there chooses both)
		for (const m of ["transition", "value", "speed"]) {
			await h.click(...await h.at(`[data-name="${a}"]`)); await h.nap(60); await h.press(`[data-graph=${m}]`); await h.nap(120); const [px, y] = await h.js(`(()=>{const c=document.querySelector(".graph-plot canvas").getBoundingClientRect(),x=__animator.graph.toScreen(1.5,0)[0];return [x,c.bottom-14,c.left,c.right]})()`), was = await doc(), u = await undo();
			await h.click(px, y); await h.nap(100); const sel = (await h.st()).sel; check(`${m}: the click chooses no key`, !sel.keys.length, sel.keys); await h.js(`import("./studio/app.js").then(({app})=>{app.timeline.notice("");return 1})`); const quiet = await h.notice(); await h.key("Delete"); await h.nap(120); const said = await h.notice(); check(`${m}: Delete changes nothing, and says why`, await doc() === was && await undo() === u && !/No key is selected/.test(quiet) && /No key is selected/.test(said), [quiet, said, await undo() - u]);
		}
		check("the layer is still there with its keys", (await h.doc()).layers.length === n && (await track(x)).length === 3, [(await h.doc()).layers.map((l) => l.id), (await track(x)).map((k) => k.t)]); await h.key("Shift+F3");
	});
};
