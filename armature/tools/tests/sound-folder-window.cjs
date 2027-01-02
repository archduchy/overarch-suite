// Folders dropped on the sound part (docs/150-sounds-dragged.md): into the library, never onto a track; search, preview, drag to a track, the strip under the keyframes, Add Folder…, Remove from Library; the document stays as it was.
const J = JSON.stringify, D = require("./lib-drag.cjs");
module.exports = async (h) => {
	const X = require("./lib-sound.cjs")(h), { S, V, RATE, sound, wait } = X, P = D.page(h), { attempt } = require("./lib.cjs")(h); await h.js("window.__animator.quiet=true;0"); const faults = await X.faults(); h.win.setContentSize(1500, 950); await wait(300);
	const dir = h.path.join(X.dir, "..", "folders"), put = (name, pitch, length = .6) => { const f = h.path.join(dir, name); h.fs.mkdirSync(h.path.dirname(f), { recursive: true }); h.fs.writeFileSync(f, D.tone(length, .05, pitch)); return f; };
	put("Hits/Punch.wav", 200); put("Hits/Kick.wav", 260); put("Hits/soft/Tap.wav", 320); h.fs.writeFileSync(h.path.join(dir, "Hits", "fake.wav"), "this is a text with a sound's name, longer than a header");
	put("Air/Whoosh.wav", 380); put("Third/Bell.wav", 440); const single = put("Alone.wav", 500); h.fs.mkdirSync(h.path.join(dir, "Bare"), { recursive: true });
	const lib = '[data-panel="library"]', rows = () => h.js(`[...document.querySelectorAll('${lib} [data-pane=folders] .sp-row .sp-title')].map(e=>e.textContent).sort().join()`), said = () => h.js(`document.querySelector('${lib} [data-pane=folders] .sp-source:not([hidden])')?.textContent??""`), dirs = () => h.js(`[...document.querySelectorAll('${lib} [data-pane=folders] .sp-dir .sp-title')].map(e=>e.textContent).join()`), path = () => h.js(`[...document.querySelectorAll('${lib} [data-pane=folders] .sp-crumb')].map(e=>e.textContent).join("/")`);
	/** An item of the menu behind the last button of the Folders tab. */
	const item = async (text) => { await h.press(`${lib} [data-pane=folders] button[title^="More:"]`); await wait(250); await h.js(`[...document.querySelectorAll(".menu:not(.leaving) [role^=menuitem]")].find(e=>e.textContent.trim()===${JSON.stringify(text)}).setAttribute("data-item","")`); await h.press("[data-item]"); await wait(250); };
	const home = async () => { await h.js(`document.querySelector('${lib} [data-pane=folders] .sp-crumb').click()`); await wait(); return dirs(); }, enter = async (name) => { await h.js(`[...document.querySelectorAll('${lib} [data-pane=folders] .sp-dir')].find(r=>r.querySelector(".sp-title").textContent===${J(name)}).click()`); await wait(); };
	const shows = (list) => h.until(`[...document.querySelectorAll('${lib} [data-pane=folders] .sp-row .sp-title')].map(e=>e.textContent).sort().join()===${J(list)}`, 20000), centre = async (q) => h.js(`(()=>{const r=document.querySelector(${J(q)}).getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
	const untouched = async () => { const s = await sound(); return s.files.length === 0 && s.clips.length === 0 && s.tracks.length === 0; };
	await X.open(); await h.js(`${S}.setPref("snap",false);${S}.setPref("panel","mixer")`); await h.store("s.apply(d=>({...d,comp:{...d.comp,length:6,workArea:[0,6]}}),\"k\")"); await h.js(`${V}.zoom("fit")`); await wait();

	await attempt("a folder on the Sound view", async () => {
		const before = await X.past(), to = await X.at(2 * RATE); await X.drop([h.path.join(dir, "Hits")], to.x, to.y); await shows("Kick,Punch,soft");
		h.check("the library opens at Folders, in the folder that came", await h.js(`${S}.prefs.panel`) === "library" && await path() === "Folders/Hits" && await dirs() === "soft", [await path(), await dirs()]);
		h.check("what was left out is said", /Not in the list, because there is no sound in it: fake\.wav\./.test(await said()), await said()); h.check("nothing is on a track, and the document is as it was", await untouched() && await X.past() === before);
		await enter("soft"); h.check("the subfolder holds its own sound", await rows() === "Tap" && await path() === "Folders/Hits/soft", [await rows(), await path()]);
	});
	await attempt("several, and files with them", async () => {
		await X.panel("library"); const p = await centre(`${lib} [data-pane=folders] .sp-list`); await X.drop([h.path.join(dir, "Air"), h.path.join(dir, "Third"), h.path.join(dir, "Bare")], ...p); await shows("Air,Bare,Hits,Third");
		h.check("dropped on the library: all of them, each under its name", await dirs() === "Hits,Air,Third,Bare" && await path() === "Folders" && await untouched(), await dirs()); h.check("an empty folder is said plainly", /"Bare" is empty\./.test(await said()), await said());
		await enter("Air"); h.check("a folder shows only its sounds", await rows() === "Whoosh"); await home();
	});
	await attempt("search and preview", async () => {
		await X.typeIn(`${lib} [data-pane=folders] .sp-search`, "soft"); h.check("search goes through all folders, by name and by subfolder, and says where the sound lies", await rows() === "Tap" && await h.js(`document.querySelector('${lib} [data-pane=folders] .sp-under').textContent`) === "Hits\\soft", await rows()); await h.js(`(()=>{const i=document.querySelector('${lib} [data-pane=folders] .sp-search');i.value="";i.dispatchEvent(new Event("input"))})()`); await wait(); await enter("Hits");
		await h.js(`(()=>{[...document.querySelectorAll('${lib} [data-pane=folders] .sp-row')].find(r=>r.querySelector(".sp-title").textContent==="Punch").querySelector(".sp-play").click()})()`); await h.until(`[...document.querySelectorAll('${lib} [data-pane=folders] .sp-row')].some(r=>r.querySelector(".sp-title").textContent==="Punch"&&r.querySelector(".sp-long").textContent==="600 ms")`, 8000); h.check("a sound can be heard, and shows its length then", await untouched());
	});
	await attempt("dragged to a track", async () => {
		const to = await X.at(2 * RATE); await P.take("Kick"); await P.over(to.x, to.y); await P.heard(); await wait(); const g = await P.view(); h.check("shown as its clip", g && g.clips.length === 1 && g.name === "Kick" && g.wave, g); await P.drop(to.x, to.y); await h.until(`${S}.sound().clips.length===1`, 8000);
		const s = await sound(); h.check("that clip comes, as one undo step", s.clips[0].at === g.clips[0].at && s.files[0].name === "Kick", s.clips);
	});
	await attempt("on the strip under the keyframes", async () => {
		await h.press('[data-tab="timeline"]'); await wait(400); const n = (await sound()).clips.length, p = await centre(".tl-lane"); await X.drop([h.path.join(dir, "Hits", "soft"), single], ...p); await h.until(`${S}.sound().clips.length===${n + 1}`, 20000); await wait(600);
		const s = await sound(); h.check("the file goes onto a track as before, the folder does not", s.clips.length === n + 1 && s.files.some((f) => f.name === "Alone") && !s.files.some((f) => f.name === "Tap"), s.files.map((f) => f.name));
		h.check("and it is said where the folder went", await h.until(`/library of the Sound tab/.test(document.body.innerText)`, 8000) && !(await h.modal()).length); await X.open(); h.check("it is there", /(^|,)soft(,|$)/.test(await home()), await dirs());
	});
	await attempt("Add Folder…, Refresh, Remove from Library", async () => {
		put("Picked/Chime.wav", 560); h.queue.open.push(h.path.join(dir, "Picked")); await h.press(`${lib} [data-pane=folders] button[title^="Add Folder"]:not([hidden])`); await shows("Chime"); h.check("the chosen folder is added, and open", await path() === "Folders/Picked", await path());
		put("Picked/Gong.wav", 620); await item("Refresh"); await shows("Chime,Gong"); h.check("Refresh sees the new file", true);
		await item("Remove from Library"); await shows("Air,Bare,Hits,Third,soft"); h.check("gone from the library, the files stay", h.fs.existsSync(h.path.join(dir, "Picked", "Gong.wav")) && !/Chime/.test(await rows()));
		const notes = JSON.parse(h.fs.readFileSync(h.path.join(process.env.R6ANIM_DIR, "..", "profile", "sound.json"), "utf8")); h.check("the folders are remembered in sound.json", notes.folders.length === 5 && !notes.folders.some((f) => f.endsWith("Picked")), notes.folders);
		h.fs.rmSync(h.path.join(dir, "Third"), { recursive: true }); await h.js(`window.dispatchEvent(new Event("focus"));0`); const gone = await h.until(`![...document.querySelectorAll('${lib} [data-pane=folders] .sp-dir .sp-title')].some(c=>c.textContent==="Third")`, 8000), told = await h.js(`document.querySelector("[data-notice]").textContent`);
		h.check("a folder deleted in Explorer is gone on coming back, with its sound, and it is said", gone && await dirs() === "Hits,Air,Bare,soft" && told === '"Third" was deleted or moved, so it is no longer in the library.', [await dirs(), await rows(), told]);
	});
	h.check("no faults", !(await faults()).length, await faults()); await h.shot("folders");
};
