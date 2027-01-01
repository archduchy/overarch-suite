// Two animations that hold the same: the same sounds, clips and tracks, with the same ids, as every new file counts them anew. What a page of the Sound view begins in one and ends in the other shows here.
const J = JSON.stringify;
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S, wait } = X; await h.js("window.__animator.quiet=true;0"); const faults = await X.faults(); h.win.setContentSize(1400, 900); await wait(300); await X.open(); await h.js(`${S}.setPref("snap",false)`);
	const tone = (name, top, data, where) => h.js(`(async()=>{const c=new Float32Array(48000);for(let i=0;i<48000;i++)c[i]=${top}*Math.sin(i/12)*(i%12000<6000?1:.3);return ${S}.made({name:${J(name)},channels:[c,c.slice()],by:"recording",version:1,data:${J(data)}},${J(where)})})()`), ids = [];
	const fill = async () => { await h.store(`s.apply(d=>({...d,comp:{...d.comp,length:6,workArea:[0,6]}}),"longer")`); await tone("Base", .5, {}, { at: 48000 }); ids.push(await h.js(`import("./studio/app.js").then(m=>m.app.tabs.active().id)`)); };
	await fill(); await h.key("Ctrl+n"); if (!await h.until("document.querySelectorAll('.modal').length===1", 5000)) throw new Error("no name was asked for"); await h.key("Ctrl+a"); await h.type("Second"); await h.key("Enter"); if (!await h.until("__animator.tabs.list().length===2", 8000)) throw new Error("no second file"); await wait(400); if (!await h.js(`${S}.active()`)) await X.open(); await fill();
	/** Brings the first (0) or the second (1) to the front; `turn` is the same as text, for the middle of a script. */
	const turn = (n) => `__animator.tabs.switchTo(${ids[n]})`, go = async (n) => { await h.js(`(${turn(n)},0)`); await wait(250); };
	const a = await h.js(`(async()=>{${turn(0)};const a=JSON.stringify(${S}.sound());${turn(1)};return [a,JSON.stringify(${S}.sound())]})()`); await wait(300); h.check("both files hold the same, with the same ids", a[0] === a[1] && JSON.parse(a[0]).clips.length === 1, a);
	/** What was said since, in the small notices. */
	await h.js(`(()=>{const was=${S}.notice;window.__said=[];${S}.notice=(t,...r)=>{window.__said.push(t);return was(t,...r)};return 0})()`); const said = () => h.js("window.__said.splice(0)");
	const mark = (q, text) => h.js(`(()=>{document.querySelectorAll("[data-t]").forEach(b=>delete b.dataset.t);const b=[...document.querySelectorAll(${J(`${q} button`)})].find(b=>b.textContent===${J(text)}&&b.getBoundingClientRect().width);if(!b)return false;b.setAttribute("data-t","");return !b.disabled})()`);
	const button = async (q, text) => { if (!await mark(q, text)) throw new Error(`no button to press: ${text}`); await X.press("[data-t]"); };
	/** Presses a button and brings the other file to the front before anything of it is ready. */
	const pressAndTurn = async (q, text, n) => { if (!await mark(q, text)) throw new Error(`no button to press: ${text}`); await h.js(`(document.querySelector("[data-t]").click(),${turn(n)},0)`); await wait(250); };
	return { ...X, faults, ids, turn, go, said, mark, button, pressAndTurn, design: (id, what) => h.js(`(${S}.design(${J(id)}${what ? `,${J(what)}` : ""}),0)`), choose: (...l) => h.js(`(${S}.select(${J(l)}),0)`), count: async () => { const s = await X.sound(); return [s.files.length, s.clips.length]; } };
};
