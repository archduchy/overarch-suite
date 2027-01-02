// Helpers for the tests of the sounds under the keyframes: one sound of a second with a click whose place is known, two tracks with clips, keyframes above them, and where a clip's parts are on the screen.
const J = JSON.stringify, L = "window.__animator.studio.lane";
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S, RATE, sound, wait } = X, { fs } = h; await h.js("window.__animator.quiet=true;0"); const faults = await X.faults(); h.win.setContentSize(1500, 950); await wait(300);
	const file = await X.wav("Hit.wav", { hit: .25, length: 1 }), bytes = fs.readFileSync(file), sha = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
	const first = await h.js(`(()=>{const r=document.querySelector(".tl-right").getBoundingClientRect();return [r.left+r.width/3,r.top+60]})()`); await X.drop([file], ...first); await h.until(`${S}.sound().files.length===1`, 8000);
	const run = (id) => h.js(`import("./studio/app.js").then(({app})=>app.runCommand(${J(id)},app.commandCtx))`), K = (t, v) => ({ t, v, ease: "linear" });
	/** Two tracks: A (1 s at 1 s) and B (half a second at 2.5 s) on the first, C (1 s at 1 s) on the second. Keyframes at 0, 1 and 2 s, six seconds long. */
	const fresh = async () => {
		await h.js(`document.activeElement?.blur?.();(()=>{const hub=${S},{edits}=hub;hub.select([]);hub.setPref("snap",false);hub.setPref("overlap","layer");hub.setPref("lane",true);hub.edit((doc)=>{let d=hub.sound().tracks.reduce((x,t)=>edits.removeTrack(edits.setTrack(x,t.id,{lock:false}).doc,t.id).doc,doc);const f=hub.sound().files[0].id;d=edits.addTrack(d,{name:"Steps"}).doc;d=edits.addTrack(d,{name:"Hits"}).doc;
			const [a,b]=d.sound.tracks.map((t)=>t.id);for(const c of [{track:a,at:48000,length:48000},{track:a,at:120000,length:24000},{track:b,at:48000,length:48000}])d=edits.addClip(d,{file:f,...c}).doc;return {doc:{...d,comp:{...d.comp,fps:30,length:6,workArea:[0,6]},markers:[]}}},"set up");hub.select([])})()`);
		await h.store(`s.setTime(0);s.setSelection({keys:[],layer:null,props:[]})`); await wait();
	};
	const clip = async (i) => (await sound()).clips[i], sel = () => h.js(`[...${S}.selection]`), at = (n, t) => h.js(`${L}.at(${n}${t ? `,${J(t)}` : ""})`), px = async () => (await at(0)).px;
	/** Where a part of clip `i` is: its name strip, its two edges, its two upper corners, its volume line. */
	const part = async (i, which = "name") => { const b = await h.js(`${L}.box(${J((await clip(i)).id)})`), mid = (b.x + b.right) / 2, low = b.low - 5; return { name: [mid, b.top + 11.5], in: [b.x + 2, low], out: [b.right - 2, low], fadeIn: [b.x + 4, b.top + 4], fadeOut: [b.right - 4, b.top + 4] }[which]; };
	const drag = async (a, [dx, dy = 0], o) => { await h.drag(a, [a[0] + dx, a[1] + dy], { steps: 6, ...o }); await wait(); }, seconds = async (s) => s * RATE * await px();
	const front = async (tab) => { await h.press(`[data-tab="${tab}"]`); await wait(300); }, card = () => h.js(`(()=>{const e=document.querySelector(".sound-card");return !e||e.hidden?null:e.innerText})()`);
	/** A menu by right click, as its rows; `pick` presses the row with that text, one after another where a row opens another list: "Pitch and Speed > Louder". */
	const menu = async (p, pick) => {
		await h.click(...p, { button: "right" }); await wait(250); const rows = await h.js(`[...document.querySelectorAll(".menu:not(.leaving) [role^=menuitem]")].map(e=>({text:e.textContent.trim(),off:e.disabled||e.getAttribute("aria-disabled")==="true"}))`); if (!pick) { await h.key("Escape"); await wait(200); return rows; }
		for (const word of pick.split(" > ")) { const q = await h.js(`(()=>{const e=[...document.querySelectorAll(".menu:not(.leaving) [role^=menuitem]")].find(e=>e.textContent.trim().startsWith(${J(word)}));if(!e)return null;e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`); if (!q) throw new Error(`not in the menu: ${word} of ${pick} (${rows.map((r) => r.text).join(" | ")})`); await h.click(...q); await wait(300); } return rows;
	};
	const keysOf = () => h.store("return JSON.stringify([s.doc.tracks,s.doc.statics,s.selection])");
	return { X, S, L, RATE, sha, bytes, sound, wait, faults, run, fresh, clip, sel, at, px, part, drag, seconds, front, card, menu, keysOf, past: X.past, K };
};
