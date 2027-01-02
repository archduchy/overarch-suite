// Escape while something is dragged with the mouse: a marker, the work area, a layer's bar, a frame of a drawing, a handle or a dot in the graph, a box that selects. Everything is as it was before the drag,
// nothing more happens until the button is let go, and the next drag works. Keys that are moved, copied or stretched: together.cjs and graph-drag.cjs.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-ink.cjs")(h), S = require("./lib-studio.cjs")(h), { K, B, fresh, attempt } = require("./lib.cjs")(h), P = "RightShoulder.rotation.pitch", L = "LeftShoulder.rotation.pitch";
	const active = (code) => h.js(`(async()=>{const s=(await import("./assets/index-BarETlm1.js")).tabs.active().store;return ${code}})()`), T = (what) => h.js(`__animator.timeline.${what}`), G = (what) => h.js(`__animator.graph.${what}`);
	/** All that Escape has to leave alone. */
	const now = async () => { const s = await h.st(); return { doc: J(await h.doc()), sel: J(s.sel), steps: await active("s.past.length"), redo: s.redo, dirty: s.dirty, time: s.time }; };
	const other = (a, b) => Object.keys(a).filter((k) => a[k] !== b[k]), short = (l, a, b) => l.map((k) => k === "doc" ? "doc" : [k, a[k], b[k]]);
	const graph = async (mode) => { if (await h.js(`!!document.querySelector(".graph-plot canvas")?.getClientRects().length`) !== !!mode) await h.key("Shift+F3"); await h.nap(150); if (mode) { await h.press(`[data-graph=${mode}]`); await h.nap(200); } };
	const move = async (a, b, from, to, o) => { for (let i = 1; i <= 6; i++) { const f = from + (to - from) * i / 6; await h.mouse("mouseMoved", a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, { ...o, down: true }); await h.nap(16); } await h.nap(40); };
	/**
	 * from: gives the two ends of the drag, asked for anew each time. what: "doc" or "sel", what this drag changes. set: the selection before it. A press on a bar or a frame selects its layer as a click
	 * does, which is no part of the drag: `press` says so, and that selection has to stay.
	 */
	const drag = async (say, from, { what = "doc", set, press = false, mods = "" }) => {
		const o = { mods }, begin = async () => { await h.store(`s.setSelection(${J(set)})`); await h.nap(60); };
		// one step that can be redone: a drag that was given up must not cost it either
		await h.store("s.apply(d=>({...d,comp:{...d.comp,loop:!d.comp.loop}}),'loop')"); await h.key("Ctrl+z"); await begin(); const was = await now(); await active("(window.__was=s.doc,1)"); h.check(`${say}: there is a step to redo before it`, was.redo >= 1, was.redo);

		let [a, b] = await from(); await h.mouse("mouseMoved", ...a, o); await h.nap(40); await h.mouse("mousePressed", ...a, o); await h.nap(40); const down = await now(), first = other(was, down); h.check(`${say}: the press changes nothing${press ? " but the selected layer" : ""}`, press ? first.every((k) => k === "sel") : !first.length, short(first, was, down));
		await move(a, b, 0, 1, o); const mid = await now(); h.check(`${say}: it moves with the mouse`, mid[what] !== down[what], short(other(down, mid), down, mid));
		await h.key("Escape"); await h.nap(80); let s = await now(), l = other(down, s); h.check(`${say}, Escape: document, selection, steps, redo, time and the mark for unsaved work are as before`, !l.length, short(l, down, s)); h.check(`${say}, Escape: it is the very same document`, await active("s.doc===window.__was"));
		await move(a, b, 1, 1.6, o); s = await now(); l = other(down, s); h.check(`${say}, the mouse goes on: nothing happens`, !l.length, short(l, down, s));
		await h.mouse("mouseReleased", a[0] + (b[0] - a[0]) * 1.6, a[1] + (b[1] - a[1]) * 1.6, o); await h.nap(100); s = await now(); l = other(down, s); h.check(`${say}, the button is let go: nothing happens`, !l.length, short(l, down, s));
		await h.mouse("mouseMoved", a[0] + (b[0] - a[0]) * .5, a[1] + (b[1] - a[1]) * .5); await h.nap(60); s = await now(); l = other(down, s); h.check(`${say}, the mouse back over it: nothing happens`, !l.length, short(l, down, s));

		await begin(); [a, b] = await from(); await h.drag(a, b, { ...o, steps: 6 }); await h.nap(60); s = await now(); h.check(`${say}, dragged again: ${what === "doc" ? "one step" : "selected, no step"}, the same as the first time`, s[what] === mid[what] && s.steps === was.steps + (what === "doc" ? 1 : 0), [s[what] === mid[what], s.steps - was.steps]);
		if (what === "doc") { await h.key("Ctrl+z"); await h.nap(60); h.check(`${say}: and one step back`, (await now()).doc === was.doc); }

		// before the mouse has moved 3 pixels it is no drag yet: Escape takes the selection away, as ever
		await begin(); [a] = await from(); await h.mouse("mouseMoved", ...a, o); await h.mouse("mousePressed", ...a, o); await h.mouse("mouseMoved", a[0] + 1, a[1] + 1, { ...o, down: true }); await h.nap(40); const held = (await h.st()).sel; await h.key("Escape"); await h.nap(80);
		const none = (x) => !x.keys.length && x.layer === null && !x.props.length, sel = (await h.st()).sel; h.check(`${say}, Escape before it moves: nothing is selected any more`, !none(held) && none(sel), [held, sel]); await h.mouse("mouseReleased", a[0] + 1, a[1] + 1, o); await h.nap(80); s = await now(); h.check(`${say}: and nothing was changed`, s.doc === was.doc && s.steps === was.steps, s.steps - was.steps);
	};
	const by = (dx, dy = 0) => (p) => { if (!p) throw new Error("not to be seen"); return [p, [p[0] + dx, p[1] + dy]]; }, arm = { keys: [{ id: P, t: 1 }], layer: "RightShoulder", props: [] };
	const pose = () => fresh({ [P]: [K(0, 0, B), K(.5, 40, B), K(1, 5, B)], [L]: [K(.5, 20, B), K(1.5, 0, B)] }, { workArea: [.4, 1.2] }, { markers: [{ t: .7, name: "Hit", length: 0, note: "" }, { t: 1.4, name: "Long", length: .2, note: "" }] });

	await attempt("marker", async () => {
		await graph(null); await pose(); await drag("a marker", async () => by(70)(await T("markerXY(0)")), { set: arm }); await drag("a marker with a length", async () => by(-60)(await T("markerXY(1)")), { set: arm });
	});
	await attempt("work area", async () => {
		await graph(null); await pose(); const y = await T("workAreaY()"), x = async (t, d) => [await T(`timeX(${t})`) + d, y];
		await drag("the start of the work area", async () => by(50)(await x(.4, 1)), { set: arm }); await drag("the end of the work area", async () => by(60)(await x(1.2, -1)), { set: arm }); await drag("the whole work area", async () => by(50)(await x(.8, 0)), { set: arm });
	});
	await attempt("layer bar", async () => {
		await graph(null); await S.newScene("Bars"); await h.store(`s.apply(d=>({...d,layers:[{id:"p1",kind:"precomp",name:"Walk",parent:null,src:"Walk/Walk.r6anim",start:.2,look:"player"},{id:"p2",kind:"precomp",name:"Run",parent:null,src:"Run/Run.r6anim",start:0,look:"player"},...d.layers]}),"p")`); await h.nap(200);
		await drag("a layer's bar", async () => by(60)(await T(`barXY("p1")`)), { set: { keys: [], layer: "p2", props: [] }, press: true });
	});
	await attempt("frame", async () => {
		await graph(null); await D.project("Frames", 200, 100, { background: "#ffffff" }); await h.store(`s.apply(d=>({...d,comp:{...d.comp,fps:10,length:2,workArea:[0,2]}}),"len")`); await D.tool("brush"); await D.set("size", 10);
		for (const [i, t] of [0, 5, 9].entries()) { await h.store(`s.setTime(${t}/10)`); await h.nap(60); if (i) await h.key("F7"); await D.line([20, 20 + 30 * i], [60, 20 + 30 * i]); }
		const id = await h.js("__animator.store.doc.layers[0].id"), starts = async () => (await D.cels()).map(([t]) => Math.round(t * 10)); h.check("three frames", J(await starts()) === "[0,5,9]", await starts()); await h.store("s.setTime(.2)");
		const row = (await T("rows()")).indexOf(id), y = await T("rulerY()") - 10 + 40 + row * 22 + 11, x = (n) => T(`timeX(${n}/10)`), picked = { keys: [], layer: id, props: [] };
		await drag("a frame", async () => [[await x(7), y], [await x(6), y]], { set: picked, press: true }); await drag("a frame past another one", async () => [[await x(2), y], [await x(13), y]], { set: picked, press: true }); await drag("the end of a frame", async () => [[await x(9) - 2, y], [await x(12) - 2, y]], { set: picked, press: true });
		await h.store(`s.setSelection({keys:[],layer:null,props:[]})`); await h.drag([await x(7), y], [await x(6), y], { during: async () => { await h.key("Escape"); await h.nap(60); } }); h.check("a frame of a layer that was not selected: the press selects it, as a click does, and Escape leaves it so", (await h.st()).sel.layer === id && J(await starts()) === "[0,5,9]", [(await h.st()).sel, await starts()]);
	});
	await attempt("graph", async () => {
		const one = { keys: [{ id: P, t: .5 }], layer: "RightShoulder", props: [] }; await pose(); await h.store(`s.setSelection(${J(one)})`); await graph("value"); await drag("a handle in the Value graph", async () => by(18, -40)(await G(`handleXY("${P}",.5,"out")`)), { set: one }); await drag("a handle on the other side", async () => by(-18, 30)(await G(`handleXY("${P}",.5,"in")`)), { set: one });
		await graph("speed"); await drag("a handle in the Speed graph", async () => by(18, -40)(await G(`handleXY("${P}",.5,"out")`)), { set: one }); await graph("transition"); await drag("a dot in the Transition graph", async () => by(16, -24)(await G(`transitionXY("out")`)), { set: one }); await graph(null);
	});
	/** Keep a canvas' picture under a name; and where two of them differ: [left, top, right, bottom] in the canvas, then how many pixels and by how much at most, or null. A box that is left standing would be seen here. */
	const keep = (n, sel) => h.js(`(()=>{const c=document.querySelector(${J(sel)});(window.__pics??={})[${J(n)}]=c.getContext("2d").getImageData(0,0,c.width,c.height);return 1})()`);
	const differ = (a, b) => h.js(`(()=>{const x=__pics[${J(a)}],y=__pics[${J(b)}],w=x.width;let many=0,most=0;if(w!==y.width||x.height!==y.height)return "another size";let r=null;for(let i=0;i<x.data.length;i+=4)if(x.data[i]!==y.data[i]||x.data[i+1]!==y.data[i+1]||x.data[i+2]!==y.data[i+2]){const n=i/4,X=n%w,Y=(n-X)/w;many++;for(const k of [0,1,2])most=Math.max(most,Math.abs(x.data[i+k]-y.data[i+k]));r=r?[Math.min(r[0],X),Math.min(r[1],Y),Math.max(r[2],X),Math.max(r[3],Y)]:[X,Y,X,Y]}return r&&[...r,many,most]})()`);
	await attempt("box", async () => {
		await graph(null); await pose(); const round = (p) => [[p[0] - 24, p[1] - 9], [p[0] + 24, p[1] + 9]];
		const left = async (say, canvas, from) => {
			await h.store(`s.setSelection(${J(arm)})`); await h.nap(60); const [a, b] = await from(), place = async () => [await T("timeX(0)"), await T("timeX(1)"), await T(`keyXY("${P}",.5)`)], size = await h.js(`(()=>{const b=document.querySelector(${J(canvas)}).getBoundingClientRect();return [b.left,b.top,b.right,b.bottom].map(Math.round)})()`);
			// reading a canvas a few times is enough to change how Chromium draws it from then on (small differences all over): so read it, and have it drawn anew, until that is over. No drag yet: `alone` is what this changed
			await h.mouse("mouseMoved", ...b); await h.nap(150); const was = await place(); await keep("first", canvas); for (let i = 0; i < 5; i++) { await h.store(`s.setSelection({keys:[],layer:null,props:[]})`); await h.nap(80); await keep("before", canvas); await h.store(`s.setSelection(${J(arm)})`); await h.nap(80); await keep("before", canvas); } const alone = await differ("first", "before"); await h.drag(a, b, { during: async () => { await keep("mid", canvas); await h.key("Escape"); await h.nap(80); } }); await h.nap(150); await keep("after", canvas);
			const mid = await differ("before", "mid"), rest = await differ("before", "after"); h.check(`${say}: no box is left standing`, mid !== null && rest === null, { mid, rest, alone, was, now: await place(), drag: [a, b], size });
		};
		const lines = async () => round(await T(`keyXY("${P}",.5)`)); await drag("a box in the timeline", lines, { what: "sel", set: arm }); await drag("a box with Shift, which adds", lines, { what: "sel", set: arm, mods: "Shift" }); await left("a box in the timeline", ".tl-right canvas", lines);
		await h.store(`s.setSelection(${J(arm)})`); await graph("value"); const plot = async () => { const p = await G(`toScreen(.5,40)`); return [[p[0] - 24, p[1] - 14], [p[0] + 24, p[1] + 20]]; }; await drag("a box in the graph", plot, { what: "sel", set: arm }); await drag("a box in the graph with Shift", plot, { what: "sel", set: arm, mods: "Shift" });
		// the plot is 267 pixels high for this comparison: at exactly 271 one row of pixels is 1 of 255 levels apart after Escape, with no box there (faults-armature.md)
		const high = (css) => h.js(`(()=>{document.getElementById("plot-high")?.remove();const s=document.createElement("style");s.id="plot-high";s.textContent=${J(css)};if(s.textContent)document.head.append(s);return document.querySelector(".graph-plot").clientHeight})()`);
		const now = await high(".graph-plot{flex:none;height:267px}"); await h.nap(150); if (now !== 267) throw new Error(`the graph is ${now} pixels high instead of 267`); await left("a box in the graph", ".graph-plot canvas", plot); await high(""); await graph(null);
	});
};
