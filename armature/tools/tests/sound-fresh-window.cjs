// What someone new to the Sound view stumbled over, by hand in the window: room for the effects in the mixer, presets, a small window, New Bus… for a track, taking a bounce back, buttons that stay where they are, names and lines that use the room there is. Never a sound.
const J = JSON.stringify;
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S, sound, wait, past } = X, { attempt: part } = require("./lib.cjs")(h); await h.js("window.__animator.quiet=true;0"); const faults = await X.faults(), size = async (w, hh) => { h.win.setContentSize(w, hh); await wait(500); }; await size(1600, 1000); await X.open();
	const attempt = async (what, fn) => { for (let i = 0; i < 3 && (await items()).length; i++) { await h.key("Escape"); await wait(250); } await part(what, fn); }; // a menu that a fault left open is no fault of the next part
	const items = () => h.js(`[...document.querySelectorAll(".menu .item")].filter(e=>e.getClientRects().length).map(e=>e.textContent.trim())`), right = async (p) => { await h.click(...p, { button: "right" }); await wait(300); };
	const pick = async (text) => { if (!await h.js(`(()=>{document.querySelectorAll("[data-t]").forEach(b=>delete b.dataset.t);const b=[...document.querySelectorAll(".menu .item")].find(b=>b.textContent.trim().startsWith(${J(text)})&&b.getClientRects().length);b?.setAttribute("data-t","");return !!b})()`)) throw new Error(`no ${text} in the menu: ${J(await items())}`); await X.press("[data-t]"); await wait(250); };
	const box = (q) => h.js(`(()=>{const r=document.querySelector(${J(q)})?.getBoundingClientRect();return r&&r.width?[r.left,r.top,r.width,r.height].map(Math.round):null})()`), clip = async (id) => (await sound()).clips.find((c) => c.id === id), lies = (c) => J([c.at, c.from, c.length, c.reverse, c.speed, c.pitch]);
	const [f1, f2] = [await X.wav("Stone.wav", { length: 1 }), await X.wav("Glass.wav", { length: 1, pitch: 1900 })]; void f2;
	const ids = await h.js(`(async()=>{const hub=${S},E=hub.edits;hub.setPref("snap",false);for(const n of ["Whooshes","Footsteps","Impacts","Sword"])hub.edit(d=>E.addTrack(d,{name:n}),"t");return hub.sound().tracks.map(t=>t.id)})()`), [t1, t2] = ids;
	const at = await X.at(24000, t1); await X.drop([f1], at.x, at.y); await h.until(`${S}.sound().clips.length===1`, 8000); await wait(400);
	const [a, b] = await h.js(`(()=>{const hub=${S},E=hub.edits,a=hub.sound().clips[0];hub.edit(d=>E.setClip(E.addClip(d,{file:a.file,track:${J(t2)},at:60000,length:20000,from:6000}).doc,[a.id],{volume:-4,pan:15}),"two");const b=hub.sound().clips.find(c=>c.id!==a.id);hub.edit(d=>E.reverse(d,[b.id],true),"turn");return [a.id,b.id]})()`);
	const on = async (id) => { const p = await X.box(id); return [(p.x + p.right) / 2, p.y + 12]; };

	await attempt("the buttons of the bar", async () => {
		const places = () => h.js(`[...document.querySelectorAll(".sv-bar .sv-b,.sv-bar button")].filter(e=>e.getClientRects().length).map(e=>Math.round(e.getBoundingClientRect().left))`), q = (name) => h.js(`(()=>{document.querySelectorAll("[data-t]").forEach(b=>delete b.dataset.t);[...document.querySelectorAll(".sv-bar button")].find(b=>b.textContent.startsWith(${J(name)}))?.setAttribute("data-t","")})()`), was = await places();
		for (const name of ["Keyframes", "Sound Keys"]) { await q(name); await X.press("[data-t]"); await wait(250); h.check(`${name}: nothing beside it moves`, J(await places()) === J(was), [was, await places()]); await q(name); await X.press("[data-t]"); await wait(250); }
	});
	await attempt("a preset", async () => {
		await h.click(...await on(a)); await wait(400); await X.panel("clip"); await h.js(`(async()=>{await window.sounds.savePresets([${S}.edits.toPreset(${S}.doc(),${J(a)},"Calm")]);return 0})()`);
		await X.panel("library"); await X.button("library", "Presets"); await wait(500); const row = `[data-panel="library"] [aria-label="Presets"] [role="option"]`; await X.press(row); const before = await clip(b); await h.click(...await on(b)); await wait(500);
		h.check("choosing the clip for it leaves the presets open", await h.js(`${S}.prefs.panel`) === "library" && !!await X.centre(row), await h.js(`${S}.prefs.panel`)); if (await h.js(`${S}.prefs.panel`) !== "library") { await X.panel("library"); await X.button("library", "Presets"); await wait(400); await X.press(row); }
		const n = await past(); await X.button("library", "Apply to Chosen"); const now = await clip(b); h.check("Apply to Chosen: volume and pan", now.volume === -4 && now.pan === 15 && await past() === n + 1, now); h.check("and its place, length, trim and Reverse are as they were", before.reverse && lies(now) === lies(before), [lies(before), lies(now)]); h.check("the button says so", /length, trim, speed and direction stay/.test(await h.js(`document.querySelector("[data-t]").title`)));
	});
	await attempt("a track goes to a new bus", async () => {
		await right(await X.centre(".sv-head .sv-name", .3)); await pick("Goes To"); await pick("New Bus…"); const s = await sound(), t = s.tracks.find((x) => x.out); h.check("there was none, and now it goes through one", !!t && s.tracks.find((x) => x.id === t.out)?.kind === "bus", s.tracks.map((x) => [x.name, x.out])); await h.key("Ctrl+z"); await wait();
	});
	await attempt("a bounce is taken back", async () => {
		const before = lies(await clip(b)); await right(await on(b)); await pick("Effects and Tools"); await pick("Bounce"); await h.until(`${S}.sound().clips.every(c=>c.id!==${J(b)})`, 8000); await wait(400); const s = await sound(), made = s.clips.find((c) => c.id !== a); h.check("one clip for it", s.clips.length === 2 && !!made, s.clips.length);
		await right(await on(made.id)); await pick("Effects and Tools"); h.check("its menu has Undo the Bounce", (await items()).includes("Undo the Bounce"), await items()); await pick("Undo the Bounce"); const back = await clip(b); h.check("and the clip is back", back && lies(back) === before && (await sound()).clips.length === 2, [before, back]);
	});
	await attempt("the mixer", async () => {
		await h.js(`(()=>{const hub=${S},E=hub.edits;for(const k of ["eq","reverb","comp"])hub.edit(d=>E.addFx(d,{track:${J(t1)}},k),"fx")})()`); await X.panel("mixer"); await wait(400);
		const names = await h.js(`[...document.querySelectorAll(".sp-strip .sp-name")].map(e=>[e.value,e.scrollWidth-e.clientWidth])`); h.check("the names of the tracks are there whole", names.length >= 4 && names.every((x) => x[1] <= 0), names);
		const whole = await h.js(`(()=>{const o=document.querySelector(".sp-rack").getBoundingClientRect();return [...document.querySelectorAll(".sp-strip")].filter(e=>{const r=e.getBoundingClientRect();return r.left>=o.left-1&&r.right<=o.right+1}).length})()`); h.check("at least four strips are there whole", whole >= 4, whole);
		await X.press(`[data-strip="${t1}"] .sp-fxb`); await wait(400); let fx = await box(".sp-mixfx"); h.check("three effects get most of the height of the panel", fx?.[3] >= 220, [fx, await box('[data-panel="mixer"]')]); h.check("with the strip they belong to beside them", !!await box(`[data-strip="${t1}"]`), await box(`[data-strip="${t1}"]`));
		await size(800, 500); fx = await box(".sp-mixfx"); const all = await box('[data-panel="mixer"]'); h.check("in a small window they fill the panel", fx?.[3] >= all[3] * .8, [fx, all]); await X.press(".sp-mixfx .sp-back"); h.check("and Back shows the strips again", !!await box(".sp-strips") && !await box(".sp-mixfx"));
	});
	await attempt("a small window", async () => {
		for (const p of ["mixer", "clip"]) { await X.panel(p); await wait(300); const m = await box(".sv-main"); h.check(`800x500, ${p}: the tracks have the most of the width`, m[2] >= 320, m); } const w = await box(".sv-window") ?? await box(".sv-main"); h.check("and two tracks' height", w[3] >= 112, w); await size(1600, 1000);
	});
	await attempt("the page Lines", async () => {
		await h.js(`(()=>{const hub=${S},E=hub.edits;hub.edit(d=>E.setLine(d,{track:${J(t1)}},"volume",[[0,0,"line"],[40000,-9,"line"]]),"line")})()`); await X.panel("mixer"); await h.js(`${S}.design("lines",{track:${J(t1)}})`); await wait(500); const one = await box(".sl-row[data-line] canvas"), page = await box(".sl-page"); h.check("one line uses the height there is", one?.[3] >= Math.min(200, page[3] * .5), [one, page]);
		const line = async () => (await sound()).tracks.find((t) => t.id === t1).lines.volume, n = (await line()).length; await h.click(one[0] + one[2] * .8, one[1] + one[3] - 6); await wait(250); const l = await line(); h.check("a click near its foot is a low point", l.length === n + 1 && l.at(-1)[1] < -40, l); const two = one[3]; await h.js(`(()=>{const hub=${S},E=hub.edits;hub.edit(d=>E.setLine(d,{track:${J(t1)}},"pan",[[0,0,"line"]]),"line")})()`); await wait(300); const now = await box(".sl-row[data-line] canvas"); h.check("two share it", now[3] < two && now[3] >= 84, [two, now]);
	});
	const f = await faults(); h.check("no faults in the page", f.length === 0, f);
};
