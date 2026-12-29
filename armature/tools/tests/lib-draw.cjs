// Helpers for the tests of the 2D project (0.6.0 on).
const J = JSON.stringify;
module.exports = (h) => {
	const S = require("./lib-studio.cjs")(h), M = require("./lib-models.cjs"), { fs, path } = h, crypto = require("node:crypto");
	const print = (b) => crypto.createHash("sha256").update(b).digest("hex");
	const R = [255, 0, 0, 255], G = [0, 255, 0, 255], Y = [255, 255, 0, 255], U = [0, 0, 255, 255];
	/** A picture of four flat quarters: red, green over blue, yellow. */
	const quarters = (w, ht, o = {}) => M.png(w, ht, (x, y) => (y < ht / 2 ? x < w / 2 ? o.a ?? R : G : x < w / 2 ? U : Y));
	const plain = (w, ht, c) => M.png(w, ht, () => c);
	const pic = (name, bytes) => { const f = path.join(S.dir, "..", "pictures", name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); return f; };
	/** File > New 2D Project… filled in. */
	const project = async (name, w = 200, ht = 100, o = {}) => {
		await S.menu("/^New 2D Project/"); if (!await h.until(`!!document.querySelector('[data-dialog="draw"]')`, 4000)) throw new Error("no window for a new project");
		await fill("draw", { name, size: "own", w: String(w), h: String(ht), back: o.background ? "own" : "none", ...o.background ? { colour: o.background } : {}, rate: String(o.rate ?? 30) });
		await h.press('[data-dialog="draw"] [data-flat="ok"]'); if (!await h.until(`__animator.store.doc.stage&&__animator.store.doc.meta.name===${J(name)}`, 5000)) throw new Error("no project: " + await h.modal()); await h.nap(150);
	};
	const fill = async (d, o) => { for (const [k, v] of Object.entries(o)) await h.js(`(()=>{const n=document.querySelector('[data-dialog="${d}"] [data-flat="${k}"]');n.value=${J(v)};if(n.value!==${J(v)})throw new Error("no such choice: ${k} ${v}");n.dispatchEvent(new Event("input",{bubbles:true}));n.dispatchEvent(new Event("change",{bubbles:true}))})()`); await h.nap(60); };
	/** File > Import Pictures…; gives the message when there is one, else null. */
	const bring = async (...files) => { const n = await h.js("__animator.store.doc.layers.length"); h.queue.open.push(files); await h.press("[data-action=import-picture]"); await h.until(`__animator.store.doc.layers.length>${n}||!!document.querySelector(".modal")`, 30000); await h.nap(250); const m = await h.modal(); return m.length ? m.join("\n") : null; };
	const zoom = async (v) => { await h.js(`(()=>{const n=document.querySelector(".flat-zoom");n.value=${J(String(v))};n.dispatchEvent(new Event("change"))})()`); await h.nap(120); };
	/** Where a point of the stage is on the page. */
	const at = (x, y) => h.js(`__animator.studio.flat.stageAt(${x},${y})`);
	const holds = () => h.js("__animator.studio.flat.holdsAt()");
	const hold = async (x, y) => (await holds()).holds.find((s) => s.x === x && s.y === y).at;
	/** The colours the window shows at points of the stage (the middle of that pixel). */
	const seen = async (...pts) => { await h.nap(80); return h.js(`(()=>{const c=document.querySelector(".flat-stage canvas"),b=c.getBoundingClientRect(),k=c.width/b.width,g=c.getContext("2d");return ${J(pts)}.map(([x,y])=>{const p=__animator.studio.flat.stageAt(x+.5,y+.5);return [...g.getImageData(Math.floor((p[0]-b.left)*k),Math.floor((p[1]-b.top)*k),1,1).data].slice(0,3)})})()`); };
	const like = (a, b, e = 6) => a.length >= 3 && [0, 1, 2].every((i) => Math.abs(a[i] - b[i]) <= e);
	const statics = (o) => h.store(`s.apply(d=>({...d,statics:{...d.statics,...${J(o)}}}),"set")`);
	const val = (id) => h.js(`(()=>{const d=__animator.store.doc,k=d.tracks[${J(id)}];return k?.length?k.map(x=>[+x.t.toFixed(4),x.v]):d.statics[${J(id)}]})()`);
	const layers = () => h.js("__animator.store.doc.layers.map(l=>l.name)");
	const save = async () => { await h.key("Ctrl+s"); await h.until("!__animator.store.dirty||!!document.querySelector('.modal')", 6000); await h.nap(120); };
	/** Opens a file through Ctrl+O; gives the message or null. */
	const load = async (f) => { h.queue.open.push(f); await h.key("Ctrl+o"); await h.until(`!!document.querySelector(".modal")||__animator.file.path()===${J(f)}`, 8000); await h.nap(200); const m = await h.modal(); return m.length ? m.join("\n") : null; };
	/** A 2D project's file as Armature writes it, with these layers. */
	const text = (name, layers = [], o = {}) => J({ schema: 1, kind: "draw", meta: { name, author: "owner", ownerEdited: false, note: "", created: "2026-12-27T05:00:00.000Z", modified: "2026-12-27T05:00:00.000Z" }, comp: { fps: 30, length: 2, loop: false, workArea: [0, 2] }, stage: { width: 200, height: 100, background: null, pixel: false }, layers, tracks: {}, statics: {}, markers: [], ...o });
	const layer = (id, asset, w, ht, o = {}) => ({ id, kind: "picture", name: id, parent: null, asset, w, h: ht, visible: true, locked: false, ...o });
	const put = (name, body, files = {}) => { const d = path.join(S.dir, name); fs.mkdirSync(path.join(d, "assets"), { recursive: true }); for (const [n, b] of Object.entries(files)) fs.writeFileSync(path.join(d, "assets", n), b); const f = path.join(d, name + ".r6draw"); fs.writeFileSync(f, body); return f; };
	return { ...S, M, print, R, G, Y, U, quarters, plain, pic, project, fill, bring, zoom, at, holds, hold, seen, like, statics, val, layers, save, load, text, layer, put };
};
