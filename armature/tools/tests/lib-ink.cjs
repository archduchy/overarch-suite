// Helpers for the tests of drawing in a 2D project (0.6.1 on), over lib-draw.cjs.
const J = JSON.stringify;
module.exports = (h) => {
	const D = require("./lib-draw.cjs")(h);
	const tool = async (name) => { await h.press(`[data-tool=${name}]`); await h.nap(50); };
	const set = async (what, v) => { await h.js(`(()=>{const n=document.querySelector('.flat-tools [data-flat="${what}"]');${what === "size" ? "n.focus();" : ""}n.value=${J(String(v))};${what === "size" ? `n.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))` : `n.dispatchEvent(new Event("input",{bubbles:true}));n.dispatchEvent(new Event("change",{bubbles:true}))`}})()`); await h.nap(50); };
	/** A line with the mouse through points of the stage. */
	const line = async (...pts) => {
		const p = []; for (const q of pts) p.push(await D.at(...q)); await h.mouse("mouseMoved", ...p[0]); await h.mouse("mousePressed", ...p[0]);
		for (let i = 1; i < p.length; i++) for (let k = 1; k <= 6; k++) await h.mouse("mouseMoved", p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k / 6, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k / 6, { down: true });
		await h.nap(30); await h.mouse("mouseReleased", ...p.at(-1)); await h.nap(60);
	};
	const click = async (x, y) => { await h.click(...await D.at(x, y)); await h.nap(100); };
	/** The same with a pen: points as [x, y, pressure 0 to 1]. */
	const pen = async (pts, o = {}) => {
		const b = o.eraser ? { button: "none", buttons: 32 } : { button: "left", buttons: 1 }, send = (type, p, f) => h.send("Input.dispatchMouseEvent", { type, x: p[0], y: p[1], pointerType: "pen", force: f, clickCount: 1, ...b, ...type === "mouseReleased" ? { buttons: 0 } : {} });
		const at = []; for (const [x, y] of pts) at.push(await D.at(x, y));
		await send("mousePressed", at[0], pts[0][2]);
		for (let i = 1; i < at.length; i++) for (let k = 1; k <= 6; k++) await send("mouseMoved", [0, 1].map((n) => at[i - 1][n] + (at[i][n] - at[i - 1][n]) * k / 6), pts[i - 1][2] + (pts[i][2] - pts[i - 1][2]) * k / 6);
		await h.nap(30); await send("mouseReleased", at.at(-1), 0); await h.nap(80);
	};
	/** Every pixel of the stage as the window shows it, as one number. */
	const whole = async () => { await h.nap(120); return h.js(`(()=>{const c=document.querySelector(".flat-stage canvas"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let a=0;for(let i=0;i<d.length;i++)a=(Math.imul(a,31)+d[i])|0;return a})()`); };
	/** The frames of the drawing: when each begins and how many strokes it has. */
	const cels = (i = 0) => h.js(`__animator.store.doc.layers.filter(l=>l.kind==="drawing")[${i}]?.cels.map(c=>[+c.t.toFixed(4),c.art.length])`);
	const last = () => h.js(`(()=>{const l=__animator.store.doc.layers.find(l=>l.id===__animator.store.selection.layer);return l?.cels?.flatMap(c=>c.art).at(-1)})()`);
	/** Strokes put into the picked drawing's frame i without the pointer: n lines over the stage. */
	const many = (n, w, ht, size = 4) => h.js(`(()=>{let s=7;const r=()=>(s=(s*1103515245+12345)%2147483648)/2147483648;return Array.from({length:${n}},()=>{let p=[Math.round(r()*${w}*100),Math.round(r()*${ht}*100)];for(let k=0;k<20;k++)p.push(Math.round((r()-.5)*1600),Math.round((r()-.5)*1600));return {tool:"brush",color:"#"+Math.floor(r()*16777215).toString(16).padStart(6,"0"),size:${size},points:p.join(" ")}})})()`);
	const notice = () => h.js(`[...document.querySelectorAll(".notice,.toast,[data-notice]")].filter(n=>n.offsetParent).map(n=>n.textContent).join("|")`);
	return { ...D, tool, set, line, click, pen, whole, cels, last, many, notice };
};
