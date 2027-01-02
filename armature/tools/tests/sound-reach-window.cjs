// The main button of every panel and page of Sound is in sight without scrolling, in a large, a middle and the smallest window; what is above it scrolls. So do the windows To Roblox Studio. Make stands no higher than Measure. In Project shows more than what is chosen. Never a sound.
const J = JSON.stringify;
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S, wait } = X, { attempt } = require("./lib.cjs")(h), { path } = h; await h.js("window.__animator.quiet=true;0"); const faults = await X.faults(); h.win.setContentSize(1416, 868); await wait(300); await X.open();
	const key = (t, v) => ({ t, v, inInterp: "bezier", outInterp: "bezier", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: true });
	await h.store(`s.apply((d)=>({...d,comp:{...d.comp,length:6,workArea:[0,6]},tracks:{...d.tracks,"RightShoulder.rotation.pitch":${J([[0, 0], [.5, 0], [.8, 120], [2, 120], [2.3, -20], [4, -20]].map(([t, v]) => key(t, v)))}}}),"animate")`);
	await h.js(`(async()=>{const hub=${S};for(const [k,n] of ["Kick","Snare","Hat","Step","Thud","Swish","Clang","Wind","Creak","Drop"].entries())await hub.made({name:n,channels:[new Float32Array(9000).map((_,i)=>Math.sin(i/(9+k))*Math.exp(-i/900))],by:"recording",version:1,data:{}},{at:0});return 0})()`);
	const clip = await h.js(`${S}.sound().clips[0].id`);
	/** A button by its words: is all of it in the window and in its panel, and is it what the mouse would hit? Nothing was scrolled for it. */
	const reach = (root, text) => h.js(`(()=>{const r=document.querySelector(${J(root)});if(!r)return {why:"no "+${J(root)}};const l=[...r.querySelectorAll("button,label")].filter(b=>b.getBoundingClientRect().width),b=l.find(b=>b.textContent.trim()===${J(text)})??l.find(b=>b.textContent.trim().startsWith(${J(text)}));if(!b)return {why:"no button",there:[...r.querySelectorAll("button")].filter(b=>b.getBoundingClientRect().width).map(b=>b.textContent).slice(0,30)};const a=b.getBoundingClientRect(),p=r.getBoundingClientRect(),hit=(y)=>{const e=document.elementFromPoint(a.left+a.width/2,y);return !!e&&(b.contains(e)||e.contains(b)&&e.tagName==="LABEL")};return {ok:a.bottom<=innerHeight+.5&&a.bottom<=p.bottom+.5&&a.top>=p.top-.5&&a.right<=p.right+.5&&hit(a.top+2)&&hit(a.bottom-2),at:[a.top,a.bottom].map(Math.round),panel:[p.top,p.bottom].map(Math.round)}})()`);
	const PAGES = [["synth", ["Play", "Add at Playhead"]], ["whoosh", ["Play", "Add This"]], ["grains", ["Play", "Add at Playhead"]], ["recording", ["Record"]], ["loudness", ["Measure"]], ["spectrum", ["Measure"]], ["distance", ["Listen From There"]], ["versions", ["Make Clips"]]], SIZES = [[1416, 868], [916, 568], [800, 600]];

	for (const [w, high] of SIZES) await attempt(`${w} x ${high}`, async () => {
		h.win.setContentSize(w, high); await wait(400); const tall = {};
		for (const [id, buttons] of PAGES) {
			await h.js(`${S}.select([${J(clip)}]);void ${S}.design(${J(id)}${id === "grains" ? `,{clip:${J(clip)}}` : ""});0`); await wait(id === "whoosh" ? 900 : 400);
			if (id === "versions" && !await h.js(`[...document.querySelectorAll('[data-page="versions"] button')].some(b=>b.textContent==="Make Clips"&&b.getBoundingClientRect().width)`)) { await h.js(`[...document.querySelectorAll('[data-page="versions"] button')].find(b=>b.textContent==="Use Chosen Clips").click();0`); await wait(300); }
			tall[id] = await h.js(`(()=>{const r=document.querySelector(".sv-strip").getBoundingClientRect(),m=document.querySelector('[data-page="${id}"]').closest(".sp-root").getBoundingClientRect();return [Math.round(m.top-r.top),Math.round(m.height)]})()`);
			for (const text of buttons) { const r = await reach(`[data-page="${id}"]`, text); h.check(`${w} x ${high}: ${id}, ${text} is in sight`, r.ok, r); }
			if (high !== 868) h.note(path.basename(await h.shot(`reach ${id} ${w}`)));
		}
		h.check(`${w} x ${high}: Make is as high as Measure and begins where it does`, J(tall.synth) === J(tall.loudness) && tall.synth[0] === 0, tall);
		await h.js(`void ${S}.panel("library");0`); await wait(300);
		await X.button("library", "Find"); await wait(300); { const r = await reach('[data-panel="library"]', "Import…"); h.check(`${w} x ${high}: Library, Find: Import… is in sight`, r.ok, r); } { const r = await reach('[data-panel="library"]', "Put at Playhead"); h.check(`${w} x ${high}: Library, Find: Put at Playhead is in sight, also before a sound is chosen`, r.ok, r); }
		await X.button("library", "In Project"); await wait(300); await h.js(`document.querySelector('[data-pane="project"] .sp-row').dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));0`); await wait(200);
		{ const r = await reach('[data-panel="library"]', "Put at Playhead"); h.check(`${w} x ${high}: Library, In Project: Put at Playhead is in sight`, r.ok, r); }
		const rows = await h.js(`(()=>{const l=document.querySelector('[data-pane="project"] .sp-row').parentElement;let b=l;while(!/auto|scroll/.test(getComputedStyle(b).overflowY))b=b.parentElement;const r=b.getBoundingClientRect();return [...b.querySelectorAll(".sp-row")].filter(e=>{const a=e.getBoundingClientRect();return a.top>=r.top-.5&&a.bottom<=Math.min(r.bottom,innerHeight)+.5}).length})()`);
		h.check(`${w} x ${high}: In Project with a chosen sound, ${high === 868 ? "4 or more" : "2 or more"} of the 10 sounds are seen whole`, rows >= (high === 868 ? 4 : 2), rows); h.note(path.basename(await h.shot(`in project ${w}`)));
		h.check(`${w} x ${high}: In Project has no To Roblox Studio of its own`, !await h.js(`[...document.querySelectorAll('[data-panel="library"] button')].some(b=>b.textContent==="To Roblox Studio…")`));
		await h.js(`void ${S}.toRoblox();0`); const D = '[data-dialog="sound-roblox"]'; if (!await h.until(`!!document.querySelector('${D}')`, 5000)) throw new Error("no window for Roblox"); await wait(500);
		for (const q of ["save", "send", "cancel"]) { const r = await h.js(`(()=>{const d=document.querySelector('${D}'),b=d.querySelector('[data-rbx="${q}"]');if(!b)return null;const a=b.getBoundingClientRect(),p=d.getBoundingClientRect(),e=document.elementFromPoint(a.left+a.width/2,a.bottom-2);return {ok:a.width>0&&a.bottom<=p.bottom&&b.contains(e),text:b.textContent,at:[a.top,a.bottom,p.bottom].map(Math.round)}})()`); if (r || q !== "send") h.check(`${w} x ${high}: To Roblox Studio, ${q} is in sight`, r?.ok, r); }
		h.note(path.basename(await h.shot(`to roblox ${w}`))); await h.press(`${D} [data-rbx="cancel"]`); await wait(400);
	});
	h.check("no faults", (await faults()).length === 0, await faults());
};
