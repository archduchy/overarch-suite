// Dragging keys in the Value graph of a model with 100 bones draws and works out only what the drag changes, with the same result as ever; and many curves in a low graph stay readable (1.0.0).
module.exports = async (h) => {
	const { K, B, fresh, attempt } = require("./lib.cjs")(h), S = require("./lib-studio.cjs")(h), M = require("./lib-models.cjs"), J = JSON.stringify, near = (a, b) => Math.abs(a - b) < 1e-6;
	const steps = () => h.js(`(async()=>(await import("./assets/index-BarETlm1.js")).tabs.active().store.past.length)()`), frames = () => h.js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)))))");
	// every line drawn on the graph's own hidden picture is counted, whoever draws it; and how often the selection is told anew
	await h.js(`(()=>{const P=CanvasRenderingContext2D.prototype,own=P.stroke;window.__n={lines:0,sel:0};P.stroke=function(...a){if(!this.canvas.isConnected)__n.lines++;return own.apply(this,a)};return 1})()`);
	/** The graph's picture as it is, and how much of it differs from another one. */
	const keep = (n) => h.js(`(()=>{const c=document.querySelector(".graph-plot canvas");(window.__pics??={})[${J(n)}]=c.getContext("2d").getImageData(0,0,c.width,c.height).data;return c.width*c.height})()`);
	const differ = (a, b) => h.js(`(()=>{const x=__pics[${J(a)}],y=__pics[${J(b)}];if(x.length!==y.length)return -1;let n=0;for(let i=0;i<x.length;i+=4)if(Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])>24)n++;return n})()`);
	const anew = async () => { await h.press("[data-graph=speed]"); await frames(); await h.press("[data-graph=value]"); await frames(); };
	const frozen = `(()=>{const f=(o)=>{if(o&&typeof o==="object"&&!Object.isFrozen(o)){Object.freeze(o);Object.values(o).forEach(f)}};const s=__animator.store;f(s.doc);window.__was=s.doc;window.__text=JSON.stringify(s.doc);return 1})()`;
	let id = null;
	const bones = async () => {
		await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3 }))); id = (await h.doc()).layers[0].id;
		await h.js(`(()=>{const e={speed:0,influence:33.33};__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["x","y","z"].map(c=>["${id}_b"+i+".rotation."+c,Array.from({length:21},(_,k)=>({t:Math.round(k*d.comp.length/20*d.comp.fps)/d.comp.fps,v:(k%2?4:-4)*(c==="y"?1:.5)+i/50,inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true}))])).flat())}),"k")})()`);
		await h.store(`s.setSelection({keys:[],layer:"${id}_b50",props:Object.keys(s.doc.tracks)})`); await h.key("Shift+F3"); await h.press("[data-graph=value]"); await h.nap(300); await h.js(`(async()=>{(await import("./assets/index-BarETlm1.js")).tabs.active().store.on("selection",()=>__n.sel++)})()`);
	};
	const one = () => `${id}_b50.rotation.y`, timeOf = (i) => h.js(`__animator.store.doc.tracks["${one()}"][${i}].t`), at = async (i) => h.js(`__animator.graph.keyXY("${one()}",${await timeOf(i)})`);
	/** Drag from p by (dx, dy) in ten steps; what each step cost, seen while the button is still down. */
	const pull = async (p, dx, dy, during) => {
		await h.mouse("mouseMoved", ...p); await frames(); await h.mouse("mousePressed", ...p); await frames(); await h.mouse("mouseMoved", p[0] + dx * .3, p[1] + dy * .3, { down: true }); await frames(); await h.js("(__n.lines=0,__n.sel=0,1)");
		for (let i = 4; i <= 10; i++) { await h.mouse("mouseMoved", p[0] + dx * i / 10, p[1] + dy * i / 10, { down: true }); await frames(); }
		const n = await h.js("({...__n,...__animator.graph.drawn?.()})"); await during?.(); await h.mouse("mouseReleased", p[0] + dx, p[1] + dy); await frames(); return n;
	};
	// the character first: the helper that writes a file for a test takes the animation open at the start as its pattern
	await attempt("crowded", async () => {
		const L = ["Neck", "Root", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"], T = {}; for (const [i, l] of L.entries()) for (const [j, p] of ["pitch", "yaw", "roll"].entries()) T[`${l}.rotation.${p}`] = Array.from({ length: 6 }, (_, k) => K(k * .3 + i * .04, Math.sin(k * 1.7 + i + j * 2) * 35, B));
		await fresh(T); const was = h.win.getContentSize(), name = async (l, mods = "") => { await h.click(...await h.at(`[data-name="${l}"]`), { mods }); await h.nap(60); }; await name("Neck"); await name("LeftHip", "Shift"); await h.key("Shift+F3"); await h.press("[data-graph=value]");
		// how much of the plot shows a part's own full colour: enough of every part, most of the one clicked last
		const full = () => h.js(`(()=>{const c=document.querySelector(".graph-plot canvas"),x=c.getContext("2d"),d=x.getImageData(0,20,c.width,c.height-20).data,o={},probe=document.createElement("canvas").getContext("2d");for(const p of __animator.graph.parts()){probe.fillStyle=getComputedStyle(document.documentElement).getPropertyValue(p.colour).trim();probe.fillRect(0,0,1,1);const [r,g,b]=probe.getImageData(0,0,1,1).data;let n=0;for(let i=0;i<d.length;i+=4)if(Math.abs(d[i]-r)+Math.abs(d[i+1]-g)+Math.abs(d[i+2]-b)<12)n++;o[p.layer]=n}return o})()`);
		for (const [w, ht, low] of [[1600, 1000, false], [940, 600, true]]) {
			h.win.setContentSize(w, ht); await h.nap(350); await frames(); const n = await full(), lead = n.LeftHip, rest = Object.entries(n).filter(([l]) => l !== "LeftHip").map((x) => x[1]), how = await h.js("__animator.graph.drawn?.()");
			h.check(`${w} wide: ${low ? "crowded, and still " : ""}every part in its full colour`, how?.crowded === low && rest.every((x) => x > 200) && lead > 200, [n, how]); if (low) h.check("there the part clicked last has the most of it", rest.every((x) => x < lead), n);
		}
		await name("Neck", "Ctrl"); await name("Neck", "Ctrl"); const n = await full(); h.check("another part clicked: now that one has the most, and none loses its colour", Object.entries(n).every(([l, x]) => l === "Neck" || x > 200 && x < n.Neck), n);
		await name("Neck"); h.check("one part alone is never held back", (await h.js("__animator.graph.drawn?.()"))?.crowded === false); h.win.setContentSize(...was); await h.nap(200);
	});
	await attempt("buttons and units", async () => {
		const P = "RightShoulder.rotation.pitch", was = h.win.getContentSize(), bad = []; await fresh({ [P]: [K(0, 0), K(1, 40)] }); await h.click(...await h.at('[data-name="RightShoulder"]')); await h.nap(80);
		for (const w of [1600, 1366, 1280, 1200, 1100, 940]) { h.win.setContentSize(w, 760); await h.nap(300); for (const m of ["transition", "value", "speed"]) {
			await h.press(`[data-graph=${m}]`); await frames(); const out = await h.js(`(()=>{const o=document.querySelector(".graph").getBoundingClientRect();return [...document.querySelectorAll(".graph-foot .btn,.graph-foot .seg button")].filter(b=>b.offsetParent&&(()=>{const c=b.getBoundingClientRect();return c.left<o.left-1||c.right>o.right+1||[c.left+3,c.right-3].some(x=>document.elementFromPoint(x,(c.top+c.bottom)/2)?.closest("button")!==b)})()).map(b=>b.textContent||b.title)})()`); if (out.length) bad.push([w, m, out]); } }
		h.win.setContentSize(...was); await h.nap(300); h.check("every button is whole, from end to end, in all three graphs from 940 to 1600 wide", !bad.length, bad);
		await h.press("[data-graph=value]"); const tip = async (id) => { const p = await h.js(`__animator.graph.keyXY(${J(id)},0)`); if (!p) return null; await h.mouse("mouseMoved", p[0] + 1, p[1]); await frames(); return h.js(`document.querySelector("#graph-tip")?.textContent`); };
		await require("./lib-shake.cjs")(h).shake(["RightShoulder"]); const ids = ["RightShoulder.shakeAmplitude", "RightShoulder.shakeFrequency"]; await h.store(`s.apply(d=>({...d,tracks:{...d.tracks,[${J(ids[0])}]:${J([K(0, 80), K(1, 20)])},[${J(ids[1])}]:${J([K(0, 6), K(1, 12)])}}}),"k")`); await h.press("[data-graph=fit]"); await frames();
		const said = [await tip(P), await tip(ids[0]), await tip(ids[1])]; h.check("the values of a shake say what they are: the strength a plain number, the speed so many a second", /: 0°$/.test(said[0]) && /: 0.8$/.test(said[1]) && /: 6\/s$/.test(said[2]), said);
		await h.key("Shift+F3"); await h.nap(100);
	});
	await attempt("one key of 6,300", async () => {
		await bones(); await h.js(frozen); const u = await steps(), p = await at(10), t = await timeOf(10), per = (await h.js("__animator.graph.view()")).pxPerUnit, n = await pull(p, 0, 30, () => keep("during"));
		h.check("a step of the drag draws a few lines, not those of all 300 curves", n.lines <= 7 * 8, n); h.check("one curve is drawn anew", n.curves === 1, n); h.check("the lanes of the Transition graph aren't worked out for it", n.lanes === false, n); h.check("the selection isn't told anew while the same key is held", n.sel === 0, n);
		const r = await h.js(`(()=>{const d=__animator.store.doc,w=__was,id="${one()}",a=w.tracks[id],b=d.tracks[id];return {others:Object.keys(w.tracks).every(k=>k===id||d.tracks[k]===w.tracks[k])&&Object.keys(d.tracks).length===300,rest:b.length===a.length&&a.every((k,i)=>i===10||JSON.stringify(k)===JSON.stringify(b[i])),key:{...b[10],v:0},was:{...a[10],v:0},dv:b[10].v-a[10].v,start:JSON.stringify(w)===__text,sel:__animator.store.selection.keys}})()`);
		h.check("the key goes where the pointer is", Math.abs(r.dv + 30 / per) < 1e-6 && J(r.key) === J(r.was), [r.dv, 30 / per]); h.check("and nothing else changes, not even the copy the drag began with", r.others && r.rest && r.start, r); h.check("the key stays selected", r.sel.length === 1 && r.sel[0].id === one() && near(r.sel[0].t, t), r.sel); h.check("one undo step", (await steps()) === u + 1);
		await keep("after"); await anew(); await keep("anew"); const d = [await differ("after", "anew"), await differ("during", "anew")]; h.check("after the drag the graph is what a new drawing of it is", d[0] === 0, d); h.check("and while dragging it looks the same but for what lies over what", d[1] >= 0 && d[1] < 1500, d);
		await h.key("Ctrl+z"); h.check("undo puts back the very same document", await h.js("__animator.store.doc===__was"));
	});
	await attempt("another selection while a key is held", async () => {
		// a key of another curve becomes selected (as a shortcut can do) while the pointer stands still: the picture kept for the drag has to show it
		await h.js(frozen); const p = await at(10), other = `${id}_b2.rotation.y`; await pull(p, 0, 30, async () => { await frames(); await keep("one"); await h.store(`s.setSelection({...s.selection,keys:[...s.selection.keys,...s.doc.tracks["${other}"].map(k=>({id:"${other}",t:k.t}))]})`); await frames(); await keep("more"); const d = await differ("one", "more"); h.check("keys selected in the middle of a drag are drawn as selected at once", d > 20, d); });
		await h.key("Ctrl+z"); h.check("undone", await h.js("__animator.store.doc===__was"));
	});
	await attempt("Escape in a drag", async () => {
		await h.click(...await at(10)); await frames(); await h.js(frozen); const u = await steps(), sel = J((await h.st()).sel), p = await at(10); let mid = null; await pull(p, 0, 30, async () => { mid = await h.js("__animator.store.doc===__was"); await h.key("Escape"); await h.nap(60); });
		h.check("Escape in the middle of a drag puts the key back and leaves it selected, nothing to undo", mid === false && await h.js("__animator.store.doc===__was") && await steps() === u && J((await h.st()).sel) === sel, [mid, await steps() - u, (await h.st()).sel.keys]); await keep("back"); await anew(); await keep("anew"); h.check("and the graph shows it as it was", await differ("back", "anew") === 0);
	});
	await attempt("sideways", async () => {
		const p = await at(10), t = await timeOf(10), g = await h.js("__animator.graph.view()"), fps = (await h.doc()).comp.fps, dx = Math.round(g.pxPerSec * 3 / fps), dt = Math.round(dx / g.pxPerSec * fps) / fps; await h.js(frozen); await pull(p, dx, 0);
		const r = await h.js(`({k:__animator.store.doc.tracks["${one()}"][10],sel:__animator.store.selection.keys,same:JSON.stringify(__was)===__text})`); h.check("sideways the key moves by whole frames and the selection goes with it", dt > 0 && near(r.k.t, t + dt) && r.sel.length === 1 && near(r.sel[0].t, r.k.t) && r.same, [r, dt]);
		await h.key("Ctrl+z"); await frames(); await keep("undone"); await anew(); await keep("anew"); h.check("undone, the graph shows it as it was", await differ("undone", "anew") === 0 && await h.js("__animator.store.doc===__was"));
	});
	await attempt("all keys", async () => {
		await h.store(`s.setSelection({...s.selection,keys:Object.entries(s.doc.tracks).flatMap(([id,l])=>l.map(k=>({id,t:k.t})))})`); await frames(); await h.js(frozen); const u = await steps(), per = (await h.js("__animator.graph.view()")).pxPerUnit, n = await pull(await at(10), 0, -20);
		const r = await h.js(`(()=>{const d=__animator.store.doc,dv=Object.entries(__was.tracks).flatMap(([id,l])=>l.map((k,i)=>d.tracks[id][i].v-k.v)),t=Object.entries(__was.tracks).every(([id,l])=>l.every((k,i)=>d.tracks[id][i].t===k.t));return {n:dv.length,lo:Math.min(...dv),hi:Math.max(...dv),t,sel:__animator.store.selection.keys.length,same:JSON.stringify(__was)===__text}})()`);
		h.check("all 6,300 keys go up together", r.n === 6300 && Math.abs(r.lo - 20 / per) < 1e-6 && Math.abs(r.hi - 20 / per) < 1e-6 && r.t && r.sel === 6300 && r.same, [r, 20 / per]); h.check("one undo step", (await steps()) === u + 1); h.check("the selection isn't told anew at each step", n.sel === 0, n); await h.key("Ctrl+z"); h.check("undo", await h.js("__animator.store.doc===__was"));
	});
};
