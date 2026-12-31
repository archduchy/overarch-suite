// How long the pictures take while a sound is dragged: a sound of five minutes, and a file with 1000 clips on 20 tracks, over the Sound view and over the keyframes. Only right when nothing else runs (tools/look/locked.sh --alone).
const J = JSON.stringify, D = require("./lib-drag.cjs");
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S, V, RATE, sound, wait } = X, P = D.page(h), L = P.LANE, { attempt } = require("./lib.cjs")(h); await h.js("window.__animator.quiet=true;0"); h.win.setContentSize(1600, 950); await wait(300); await X.open(); await h.js(`${S}.setPref("snap",true);${S}.setPref("panel","library")`);
	/** Moves the mouse once for each picture, 150 times, and measures the time between pictures and the work of each move with the drawing it causes. */
	const measure = (place) => h.js(`(async()=>{const r=${place}.getBoundingClientRect(),at=(i)=>[r.left+20+(r.width-60)*(.5-.5*Math.cos(i/24)),r.top+Math.min(r.height-20,70+(i%40))],next=()=>new Promise(requestAnimationFrame),gaps=[],work=[];let last=await next();
		for(let i=0;i<150;i++){const [x,y]=at(i),e=document.elementFromPoint(x,y),t=performance.now();e.dispatchEvent(new DragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:window.__d,clientX:x,clientY:y}));const half=performance.now()-t;const now=await next(),u=performance.now();await new Promise(k=>{const c=new MessageChannel();c.port1.onmessage=k;c.port2.postMessage(0)});work.push(half+performance.now()-u);gaps.push(now-last);last=now}
		const mid=(l,p)=>[...l].sort((a,b)=>a-b)[Math.floor(l.length*p)];return {gap:[mid(gaps,.5),mid(gaps,.95),Math.max(...gaps)].map(v=>+v.toFixed(1)),work:[mid(work,.5),mid(work,.95),Math.max(...work)].map(v=>+v.toFixed(1))}})()`);
	const both = async (what, name) => {
		await h.press('[data-tab="sound"]'); await wait(300); await P.take(name); await P.heard(); await wait(300); const a = await measure(`document.querySelector(".sv-main")`); await h.press('[data-tab="timeline"]'); await wait(400); const b = await measure(`document.querySelector(".tl-right")`); await P.end(); await wait(100);
		h.note(J({ what, sound: a, timeline: b })); for (const [k, m] of [["Sound view", a], ["timeline", b]]) h.check(`${what}, ${k}: 95 of 100 pictures need less than half of a sixtieth of a second`, m.work[1] < 8.3, m);
	};
	await attempt("a long sound", async () => { await h.store("s.apply(d=>({...d,comp:{...d.comp,length:60,workArea:[0,60]}}),\"k\")"); await h.js(`${V}.zoom("fit")`); await both("a sound of five minutes", "Long"); });
	await attempt("many clips", async () => {
		const f = await X.wav("Many.wav", { hit: .1, length: .5 }), to = await (async () => { await h.press('[data-tab="sound"]'); await wait(200); return X.at(RATE); })(); await X.drop([f], to.x, to.free); await h.until(`${S}.sound().clips.length===1`, 20000);
		await h.js(`${S}.edit((d)=>{const edits=${S}.edits;let x=d;while(x.sound.tracks.length<20)x=edits.addTrack(x,{}).doc;const t=x.sound.tracks.map(k=>k.id),c=x.sound.clips[0],clips=Array.from({length:1000},(_,i)=>({...c,id:"c"+(i+1000),track:t[i%20],at:Math.floor(i/20)*48000}));return{doc:{...x,sound:{...x.sound,clips}}}},"many");${V}.zoom("fit")`); await wait(600); h.check("a thousand clips", (await sound()).clips.length === 1000, (await sound()).clips.length); await both("1000 clips on 20 tracks", "Boom");
	});
};
module.exports.before = ({ dir }) => D.library(dir, [{ name: "Boom", seconds: 1.5, hit: .3 }, { name: "Long", seconds: 300, hit: .3 }]);
