// Helpers for tests with models, objects and lights in scenes (0.2.1 on).
module.exports = (h) => {
	const lib = require("./lib.cjs")(h), { fs, path } = h, dir = process.env.R6ANIM_DIR, src = path.join(dir, "..", "models"); fs.mkdirSync(src, { recursive: true });
	const near = (a, b, e = 1e-3) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < e);
	/** Where a row's own middle is in the world. */
	const at = (r) => h.js(`(__animator.partCF(${JSON.stringify(r)})??{}).p`);
	const file = (name, bytes) => { const f = path.join(src, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); return f; };
	/** File > Import 3D Model… with this file as the answer. Gives the refusal's text, or null when it came in. */
	const tryBring = async (f) => { h.queue.open.push(f); const n = await h.js("__animator.store.doc.layers?.length??0"); await lib.menu("/Import 3D Model/"); await h.until(`__animator.store.doc.layers?.length>${n}||!!document.querySelector(".modal")`, 30000); await h.nap(200); const m = await h.modal(); return m.length ? m.join(" ") : null; };
	const bring = async (f) => { const m = await tryBring(f); if (m) throw new Error("refused: " + m); };
	const newScene = async (name) => { await h.key("Ctrl+Alt+n"); await h.nap(300); await h.type(name); await h.key("Enter"); await h.until(`__animator.store.doc.layers&&__animator.store.doc.meta.name===${JSON.stringify(name)}`, 5000); await h.nap(150); };
	const rows = () => h.js(`[...document.querySelectorAll("[data-name]")].map(e=>e.textContent)`);
	const autoKey = async (want) => { const on = () => h.js(`(()=>{const b=document.querySelector('[data-keying="auto"]');return b.classList.contains("rec")||b.getAttribute("aria-checked")==="true"})()`); if (await on() !== want) { await h.press('[data-keying="auto"]'); await h.nap(60); } return await on() === want; };
	/** Turn a ring, or pull an arrow or a scale box, of what is selected by `px` pixels on screen. */
	const pull = async (axis, px) => { const g = await h.js(`__animator.gizmoHandle(${JSON.stringify(axis)})`); if (!g) throw new Error("no handle " + axis); await h.drag([g.x, g.y], [g.x + g.dx * px, g.y + g.dy * px], { steps: 10 }); };
	const statics = (o) => h.store(`s.apply(d=>({...d,statics:{...d.statics,...${JSON.stringify(o)}}}),"k")`);
	/** What the timeline shows on its canvas: the colours round a point of the window. */
	const colours = (x, y, r = 4) => h.js(`(()=>{const c=document.querySelector(".tl-right canvas"),b=c.getBoundingClientRect(),k=c.width/b.width,d=c.getContext("2d").getImageData(Math.round((${x}-b.left-${r})*k),Math.round((${y}-b.top-${r})*k),Math.round(${2 * r}*k),Math.round(${2 * r}*k)).data,o={};for(let i=0;i<d.length;i+=4){const n=[d[i],d[i+1],d[i+2]].join();o[n]=(o[n]??0)+1}return Object.entries(o).sort((a,b)=>b[1]-a[1])})()`);
	return { ...lib, near, at, src, dir, file, bring, tryBring, newScene, rows, autoKey, pull, statics, colours };
};
