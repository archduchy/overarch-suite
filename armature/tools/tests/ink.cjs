// Drawing in a 2D project: brush, eraser, fill, pen and mouse, what one step of undo is, and a pointer that is taken away. Frames: ink-frames.cjs.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-ink.cjs")(h), { check } = h, { seen, like, attempt, tool, set, line, click, pen, cels, last, whole } = D;
	const W = [255, 255, 255], R = [255, 0, 0], B = [0, 0, 255], G = [0, 160, 0];

	await attempt("brush", async () => {
		await D.project("Ink", 200, 100, { background: "#ffffff" }); await D.zoom(200);
		check("the tools stand over the stage, and a new 2D project has the brush in hand", await h.js(`[...document.querySelectorAll(".flat-tools [data-tool]")].map(b=>[b.dataset.tool,b.classList.contains("on"),!!b.offsetParent,!!(b.title||b.getAttribute("aria-label"))]).join()`) === "select,false,true,true,brush,true,true,true,eraser,false,true,true,fill,false,true,true,pick,false,true,true,hand,false,true,true");
		await h.key("b"); check("B takes the brush", await h.js("__animator.studio.flat.tool().name") === "brush"); await set("size", 10); await set("ink", "#ff0000");
		await line([20, 50], [120, 50]);
		let c = await seen([15, 50], [20, 50], [70, 46], [70, 54], [70, 44], [70, 56], [124, 50], [127, 50]);
		check("a stroke gives the pixels under it and no others", [W].concat(R, [], []).length > 0 && like(c[0], R, 250) && like(c[1], R, 0) && like(c[2], R, 0) && like(c[3], R, 0) && like(c[4], W, 0) && like(c[5], W, 0) && like(c[7], W, 0), J(c));
		check("round at its ends: 5 pixels further, no more", like((await seen([14, 50]))[0], W, 0) && like((await seen([16, 50]))[0], R, 90), J(await seen([14, 50], [16, 50], [123, 50], [125, 50])));
		check("it made a drawing for itself, picked", J(await cels()) === "[[0,1]]" && await h.js(`(()=>{const s=__animator.store,l=s.doc.layers[0];return l.kind==="drawing"&&s.selection.layer===l.id})()`) === true, J(await cels()));
		await h.key("Ctrl+z"); check("one undo takes the stroke and the drawing made for it", (await h.doc()).layers.length === 0 && like((await seen([70, 50]))[0], W, 0));
		await h.key("Ctrl+Shift+z"); check("redo brings both back", J(await cels()) === "[[0,1]]" && like((await seen([70, 50]))[0], R, 0));
		await set("ink", "#0000ff"); await line([60, 20], [60, 80]); c = await seen([60, 50], [60, 25], [50, 50]); check("a second stroke lies on top, in the same frame", like(c[0], B, 0) && like(c[1], B, 0) && like(c[2], R, 0) && J(await cels()) === "[[0,2]]", J(c));
		await click(150, 20); c = await seen([150, 20], [150, 23], [150, 27]); check("a click is a dot", like(c[0], B, 0) && like(c[1], B, 0) && like(c[2], W, 0), J(c));
		check("a mouse has no pressure, so none is kept", await h.js(`__animator.store.doc.layers[0].cels[0].art.every(i=>!("press" in i))`) === true);
		await h.key("]"); const up = await h.js("__animator.studio.flat.tool().size"); await h.key("["); check("[ and ] change the size", up === 15 && await h.js("__animator.studio.flat.tool().size") === 10, up);
	});
	await attempt("eraser", async () => {
		await h.key("e"); await set("size", 20); await line([100, 30], [100, 70]);
		let c = await seen([100, 50], [92, 50], [88, 50], [108, 50], [115, 50]); check("the eraser takes away what is under it, down to the background", like(c[0], W, 0) && like(c[1], W, 0) && like(c[2], R, 0) && like(c[3], W, 0) && like(c[4], R, 0), J(c));
		await h.key("Ctrl+z"); check("undo puts it back", like((await seen([100, 50]))[0], R, 0)); await h.key("Ctrl+Shift+z");
		await h.key("b"); check("brush and eraser keep their own size", await h.js("__animator.studio.flat.tool().size") === 10);
	});
	await attempt("fill", async () => {
		await D.project("Fill", 200, 100, { background: "#ffffff" }); await D.zoom(200); await tool("brush"); await set("size", 6); await set("ink", "#000000");
		await line([30, 20], [90, 20], [90, 80], [30, 80], [30, 20]);
		await h.key("g"); await set("ink", "#ff0000"); await click(60, 50);
		let c = await seen([60, 50], [35, 25], [85, 75], [60, 20], [20, 50], [100, 50], [34, 50], [32, 50]); check("the fill colours the place inside the lines and nothing outside", [R, R, R, [0, 0, 0], W, W].every((w, i) => like(c[i], w, 0)), J(c));
		const edge = await seen(...Array.from({ length: 12 }, (_, i) => [24 + i, 50])); check("no light seam between line and fill", edge.slice(6).every((p) => p[1] < 40 && p[2] < 40), J(edge));
		check("it is one step", J(await cels()) === "[[0,2]]" && (await last()).tool === "fill");
		await set("ink", "#0000ff"); await click(60, 50); check("another colour replaces it", like((await seen([60, 50]))[0], B, 0) && J(await cels()) === "[[0,2]]", J(await cels()));
		await click(60, 50); check("the same colour again changes nothing", J(await cels()) === "[[0,2]]");
		await h.key("Ctrl+z"); await tool("eraser"); await set("size", 6); await line([5, 95], [25, 95]); await h.key("g"); await set("ink", "#0000ff"); await click(60, 50); check("the same right after the eraser", like((await seen([60, 50]))[0], B, 0) && J(await cels()) === "[[0,3]]", J(await cels())); await h.key("Ctrl+z"); await h.key("Ctrl+z"); await click(60, 50);
		await click(150, 50); c = await seen([150, 50], [5, 5], [60, 50], [30, 50]); check("outside the lines it fills up to them", like(c[0], B, 0) && like(c[1], B, 0) && like(c[3], [0, 0, 0], 0), J(c));
		await h.key("Ctrl+z"); await set("ink", "#00a000"); await click(60, 20); c = await seen([60, 20], [30, 50], [60, 50], [150, 50]); check("a click on a line recolours the line", like(c[0], G, 0) && like(c[1], G, 0) && like(c[2], B, 0) && like(c[3], W, 0), J(c));
		await tool("brush"); await set("ink", "#000000"); await line([60, 25], [60, 75]); await h.key("g"); await set("ink", "#ff0000"); await click(45, 50);
		c = await seen([45, 50], [75, 50], [60, 50]); check("a filled place cut in two by a line: only this half changes, the line stays in front", like(c[0], R, 0) && like(c[1], B, 0) && like(c[2], [0, 0, 0], 0), J(c));
	});
	await attempt("pen", async () => {
		await D.project("Pen", 200, 100, { background: "#ffffff" }); await D.zoom(200); await tool("brush"); await set("size", 40); await set("ink", "#ff0000");
		await pen([[20, 50, .1], [100, 50, .5], [180, 50, 1]]);
		const wide = async (x) => (await seen(...Array.from({ length: 60 }, (_, i) => [x, 20 + i]))).filter((p) => p[1] < 128).length, w = [await wide(30), await wide(100), await wide(170)];
		check("pressing harder draws thicker", w[0] > 5 && w[0] < 14 && w[1] > 19 && w[1] < 26 && w[2] > 34 && w[2] <= 41, J(w));
		const it = await last(); check("the pressure is kept with the points", !!it.press && it.press.split(" ").length === it.points.split(" ").length / 2, J([it.press?.slice(0, 60)]));
		await h.key("Ctrl+z"); const arc = Array.from({ length: 13 }, (_, i) => [100 + 60 * Math.cos(Math.PI + i * Math.PI / 12), 90 + 60 * Math.sin(Math.PI + i * Math.PI / 12), .5 + .04 * (i % 3)]); await pen(arc); await h.nap(100);
		const ring = await seen(...Array.from({ length: 100 }, (_, i) => { const a = Math.PI * (1.1 + .8 * i / 99), r = 60 + (i % 5 - 2) * 4; return [Math.round(99.5 + r * Math.cos(a)), Math.round(89.5 + r * Math.sin(a))]; })); check("a bend drawn with the pen has no gaps in it", ring.every((c) => c[0] >= 253 && c[1] <= 2 && c[2] <= 2), J(ring.filter((c) => c[1] > 2 || c[0] < 253).slice(0, 5)));
		await h.key("Ctrl+z"); await h.key("Ctrl+Shift+z"); await line([20, 90], [180, 90]); check("the mouse after it draws in full width", !(await last()).press && like((await seen([100, 75]))[0], R, 0));
	});
	await attempt("taken away", async () => {
		await D.project("Away", 200, 100, { background: "#ffffff" }); await D.zoom(200); await tool("brush"); await set("size", 10); await set("ink", "#ff0000");
		const a = await D.at(100, 50), size = await h.js("[innerWidth,innerHeight]");
		await h.mouse("mousePressed", ...a); await h.mouse("mouseMoved", a[0], a[1] - 60, { down: true }); await h.mouse("mouseMoved", a[0], -40, { down: true }); await h.mouse("mouseMoved", size[0] + 90, -40, { down: true }); await h.nap(50); await h.mouse("mouseReleased", size[0] + 90, -40); await h.nap(100);
		let c = await seen([100, 40], [100, 5], [50, 50]); check("a stroke that leaves the window ends with the button, the part on the stage is there", J(await cels()) === "[[0,1]]" && like(c[0], R, 0) && like(c[1], R, 0) && like(c[2], W, 0), J([await cels(), c]));
		await h.mouse("mouseMoved", ...await D.at(40, 50)); await h.nap(60); check("and the pointer coming back draws nothing", J(await cels()) === "[[0,1]]" && like((await seen([40, 50]))[0], W, 0));
		const cut = (type) => h.js(`(()=>{const d=document.querySelector(".flat-stage"),p=__animator.studio.flat.stageAt(20,20),q=__animator.studio.flat.stageAt(60,20),e=(t,at,o)=>d.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:77,pointerType:"mouse",button:0,buttons:1,clientX:at[0],clientY:at[1],pressure:.5,...o}));e("pointerdown",p);e("pointermove",q);e(${J(type)},q);e("pointermove",__animator.studio.flat.stageAt(20,90))})()`);
		await cut("pointercancel"); c = await seen([40, 20], [20, 60]); check("a stroke broken off by Windows is kept as far as it went", J(await cels()) === "[[0,2]]" && like(c[0], R, 0) && like(c[1], W, 0), J([await cels(), c]));
		await cut("lostpointercapture"); check("and one whose pointer was taken by something else", J(await cels()) === "[[0,3]]", J(await cels()));
		await h.js(`(()=>{const d=document.querySelector(".flat-stage"),p=__animator.studio.flat.stageAt(150,20);d.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerId:78,pointerType:"mouse",button:0,buttons:1,clientX:p[0],clientY:p[1]}))})()`);
		await D.newScene("Beside"); await h.nap(300); const other = await h.doc(); await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>/Away/.test(t.path)).id)`); await h.nap(200); const n = (await cels())[0][1];
		check("another file opened in the middle of a stroke: it stays in its own file", n === 4 && !other.stage, J(n));
	});
	await attempt("refuse", async () => {
		await D.project("No", 200, 100, { background: "#ffffff" }); await tool("eraser"); await click(50, 50); check("the eraser with no drawing makes none", (await h.doc()).layers.length === 0);
		await tool("brush"); await click(50, 50); const id = await h.js("__animator.store.doc.layers[0].id"); await h.press(`[data-eye="${id}"]`); await click(80, 50); check("a hidden drawing is not drawn on", J(await cels()) === "[[0,1]]", J(await cels()));
		await h.press(`[data-eye="${id}"]`); await h.store(`s.apply(d=>({...d,layers:d.layers.map(l=>({...l,locked:true}))}),"lock")`); await click(80, 50); check("nor a locked one", J(await cels()) === "[[0,1]]");
	});
	await attempt("moved layer", async () => {
		await D.project("Moved", 200, 100, { background: "#ffffff" }); await D.zoom(200); await tool("brush"); await set("size", 10); await set("ink", "#ff0000"); await line([80, 50], [120, 50]);
		const id = await h.js("__animator.store.doc.layers[0].id"); await D.statics({ [id + ".rotation"]: 90, [id + ".scale.x"]: 2, [id + ".scale.y"]: 2, [id + ".position.x"]: 60 });
		let c = await seen([60, 50], [60, 15], [60, 85], [52, 50], [47, 50]); check("a drawing turned, scaled and moved shows there", like(c[0], R, 0) && like(c[1], R, 0) && like(c[2], R, 0) && like(c[3], R, 0) && like(c[4], W, 0), J(c));
		await set("ink", "#0000ff"); await line([120, 20], [170, 20]); c = await seen([120, 20], [145, 20], [170, 20], [145, 12], [145, 7]); check("drawing on it lands under the pointer", like(c[0], B, 0) && like(c[1], B, 0) && like(c[2], B, 0) && like(c[3], B, 0) && like(c[4], W, 0), J(c));
		await tool("select"); await h.key("Escape"); await click(145, 20); check("a click with Select picks a drawing where it has ink", await h.js("__animator.store.selection.layer") === id);
		await h.key("Escape"); await click(190, 90); check("and not where it is empty", await h.js("__animator.store.selection.layer") === null);
		await click(145, 20); await h.drag(await D.at(145, 20), await D.at(145, 60), { steps: 6 }); c = await seen([145, 60], [145, 20]); check("dragging it moves it", like(c[0], B, 0) && like(c[1], W, 0), J(c));
	});
	await attempt("200 strokes", async () => {
		await D.project("Undo", 400, 300, { background: "#ffffff" }); await D.zoom(100); await tool("brush"); await click(5, 5); const before = await whole();
		const items = await D.many(200, 400, 300);
		await h.js(`(()=>{const s=__animator.store,it=${J(items)};for(const x of it){x.tool=Math.abs(x.points.length)%7===0?"eraser":x.tool;if(x.tool==="eraser")delete x.color;s.apply(d=>({...d,layers:d.layers.map(l=>({...l,cels:l.cels.map(c=>({...c,art:[...c.art,x]}))}))}),"draw")}})()`);
		const full = await whole(); await h.js("(()=>{for(let i=0;i<200;i++)__animator.store.undo()})()"); const back = await whole(); check("200 strokes undone give the picture from before", back === before && full !== before, J([before, full, back]));
		await h.js("(()=>{for(let i=0;i<200;i++)__animator.store.redo()})()"); check("and redone the same picture as before", await whole() === full && J(await cels()) === "[[0,201]]", J(await cels()));
		for (let i = 0; i < 12; i++) await h.key("Ctrl+z"); for (let i = 0; i < 12; i++) await h.key("Ctrl+Shift+z"); check("also one at a time with the keys", await whole() === full);
		await h.nap(300); const px = () => h.js(`(()=>{const c=document.querySelector(".flat-stage canvas"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;if(!window.__a){window.__a=d;return null}let n=0,m=0;for(let i=0;i<d.length;i++){const e=Math.abs(d[i]-window.__a[i]);if(e){n++;m=Math.max(m,e)}}window.__a=null;return [n,m]})()`);
		await px(); await h.js("__animator.studio.flat.forget()"); await h.store("s.setTime(.5)"); await h.nap(400); const diff = await px(); check("and drawn anew from nothing: no point differs by more than a rounding", diff[1] <= 3, J(diff));
	});
};
