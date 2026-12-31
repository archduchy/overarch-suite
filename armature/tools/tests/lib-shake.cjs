// Helpers for the tests of Shake (shared/shake.mjs, studio/effects-controls.js).
const J = JSON.stringify;
module.exports = (h) => {
	const P = require("./lib-pull.cjs")(h);
	const panel = () => h.js(`(()=>{const p=document.querySelector('[data-panel="effects"]'),q=(k)=>{const n=p.querySelector('[data-shake="'+k+'"]');return n&&n.offsetParent?n:null},t=(k)=>q(k)?.textContent??null,o={name:p.querySelector(".shake-name").textContent};
for(const n of p.querySelectorAll("[data-shake]"))if(n.offsetParent)o[n.dataset.shake]=n.getAttribute("role")==="switch"?n.getAttribute("aria-checked")==="true":n.classList.contains("stopwatch")?n.classList.contains("on"):n.classList.contains("btn")?!n.disabled:n.textContent;o.hint=p.querySelector(".shake-hint")?.offsetParent?p.querySelector(".shake-hint").textContent:"";return o})()`);
	/** The middle of a control of the panel, scrolled into view first. */
	const at = (k) => h.js(`(async()=>{const n=document.querySelector('[data-panel="effects"] [data-shake="${k}"]');if(!n||!n.offsetParent)throw new Error("not there: ${k}");n.scrollIntoView({block:"nearest"});await new Promise(r=>setTimeout(r,60));const r=n.getBoundingClientRect();return[r.x+r.width/2,r.y+r.height/2]})()`);
	const press = async (k) => { const [x, y] = await at(k); await h.click(x, y); await h.nap(80); };
	const type = async (k, v) => { await press(k); await h.key("Ctrl+a"); await h.type(String(v)); await h.key("Enter"); await h.nap(80); };
	const scrub = async (k, dx) => { const [x, y] = await at(k); await h.drag([x, y], [x + dx, y], { steps: 8 }); await h.nap(80); };
	const choose = (layer, more = {}) => h.store(`s.setSelection({keys:[],props:[],layer:${J(layer)},...${J(more)}})`).then(() => h.nap(60));
	/** What is seen of these numbers at a time, and what the keys say. */
	const seen = (ids, t) => h.js(`(async()=>{const m=await import("../shared/shake.mjs"),{app}=await import("./studio/app.js"),d=app.store.doc;return ${J(ids)}.map(i=>[m.shownAt(d,i,${t}),app.valueAt(d,i,${t})])})()`);
	/** Shakes rows without the panel. o: changes of the record, amplitude and frequency. */
	const shake = (rows, o = {}) => h.js(`(async()=>{const m=await import("../shared/shake.mjs"),{app}=await import("./studio/app.js"),o=${J(o)};app.store.apply(d=>{let n=m.add(d,${J(rows)},{seed:o.seed??7,loop:o.loop??false});n=m.edit(n,${J(rows)},s=>({...s,...o.rec}));const st={...n.statics};for(const r of ${J(rows)}){if(o.amplitude!==undefined)st[m.ampOf(r)]=o.amplitude;if(o.frequency!==undefined)st[m.freqOf(r)]=o.frequency}return{...n,statics:st}},"test shake")})()`).then(() => h.nap(80));
	return { ...P, panel, at, press, type, scrub, choose, seen, shake };
};
