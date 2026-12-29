// Helpers for the tests of pixel mode (0.6.2 on), over lib-ink.cjs.
const J = JSON.stringify;
module.exports = (h) => {
	const D = require("./lib-ink.cjs")(h);
	/** File > New 2D Project… with the style Pixel Art. */
	const pixels = async (name, w = 24, ht = 16, o = {}) => {
		await D.menu("/^New 2D Project/"); if (!await h.until(`!!document.querySelector('[data-dialog="draw"]')`, 4000)) throw new Error("no window for a new project");
		await D.fill("draw", { name, style: "pixel" }); await D.fill("draw", { size: "own", w: String(w), h: String(ht), back: o.background ? "own" : "none", ...o.background ? { colour: o.background } : {}, ...o.rate ? { rate: String(o.rate) } : {} });
		await h.press('[data-dialog="draw"] [data-flat="ok"]'); if (!await h.until(`__animator.store.doc.stage&&__animator.store.doc.meta.name===${J(name)}`, 5000)) throw new Error("no project: " + await h.modal()); await h.js("__animator.studio.flat.setSize(1)"); await h.nap(150);
	};
	const colours = async (list) => { await h.store(`s.apply(d=>({...d,stage:{...d.stage,colors:${J(list)}}}),"colours")`); await h.nap(60); };
	/** The stage at its own size as the app draws it at t: every pixel, and what is wrong with any: { w, h, px: "#rrggbb" or null, off: pixels in no chosen colour, soft: pixels that are half see-through }. */
	const shot = async (t = null) => { const r = await h.js(`(async()=>{const {paint}=await import(new URL("studio/flat-paint.js",location.href)),d=__animator.store.doc,s=d.stage,c=new OffscreenCanvas(s.width,s.height),g=c.getContext("2d",{willReadFrequently:true});paint(g,d,${t === null ? "__animator.store.time" : t},[1,0,0,1,0,0]);return btoa(Array.from(g.getImageData(0,0,s.width,s.height).data,(v)=>String.fromCharCode(v)).join(""))+"|"+s.width+"|"+s.height+"|"+(s.colors??[]).join()})()`), [b, w, ht, list] = r.split("|"); return judge(Buffer.from(b, "base64"), Number(w), Number(ht), list.split(",")); };
	/** The same for a picture that was read back from a file: { w, h, b }. k: how many times larger it is. */
	const judge = (b, w, ht, list, k = 1) => {
		const chosen = new Set(list), px = []; let off = 0, soft = 0, uneven = 0;
		for (let i = 0; i < w * ht; i++) { const a = b[4 * i + 3], c = a ? "#" + b.subarray(4 * i, 4 * i + 3).toString("hex") : null; px.push(c); if (a && !chosen.has(c)) off++; if (a && a !== 255) soft++; }
		if (k > 1) { for (let y = 0; y < ht; y++) for (let x = 0; x < w; x++) if (px[y * w + x] !== px[(y - y % k) * w + x - x % k]) uneven++; }
		return { w, h: ht, px, off, soft, uneven, ok: off === 0 && soft === 0 && uneven === 0 };
	};
	/** A picture as rows of letters: "." see-through, a = the first colour of `list`, and so on. */
	const rows = (p, list, box = [0, 0, p.w, p.h]) => { const out = []; for (let y = box[1]; y < box[3]; y++) { let s = ""; for (let x = box[0]; x < box[2]; x++) { const c = p.px[y * p.w + x]; s += c === null ? "." : list.includes(c) ? String.fromCharCode(97 + list.indexOf(c)) : "?"; } out.push(s); } return out; };
	const count = (p, c) => p.px.filter((x) => x === c).length;
	/** Pixels of the window that are neither a chosen colour nor what is behind the stage: read along the stage's own area. */
	const shown = async (list) => { await h.nap(100); return h.js(`(()=>{const c=document.querySelector(".flat-stage canvas"),b=c.getBoundingClientRect(),k=c.width/b.width,s=__animator.store.doc.stage,a=__animator.studio.flat.stageAt(0,0),e=__animator.studio.flat.stageAt(s.width,s.height),x=Math.round((a[0]-b.left)*k),y=Math.round((a[1]-b.top)*k),w=Math.round((e[0]-a[0])*k),h=Math.round((e[1]-a[1])*k),d=c.getContext("2d").getImageData(x,y,w,h).data,z=w/s.width,all={};let uneven=0;const at=(u,v)=>{const i=4*(v*w+u);return d[i]<<16|d[i+1]<<8|d[i+2]},back=new Set(__pxback??[]);for(let v=0;v<h;v++)for(let u=0;u<w;u++){const n=at(u,v),t="#"+n.toString(16).padStart(6,"0");all[t]=(all[t]??0)+1;if(!${J(list)}.includes(t))continue;const m=at(u-u%z,v-v%z);if(m!==n)uneven++}return {z,all,uneven}})()`.replace("new Set(__pxback??[])", "0")); };
	const colour = async (c) => { await h.press(`.swatch[data-colour="${c}"]`); await h.nap(50); };
	return { ...D, pixels, colours, shot, judge, rows, count, shown, colour };
};
