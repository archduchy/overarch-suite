// The Sound view's panels with real input: the clip's numbers, the effects, the mixer, the pattern's steps and the library's "In Project". Nothing is heard (the player is quiet),
// and nothing needs Foley: its pane only has to say what it found. The sound is a short tone made in the page.
const J = JSON.stringify;
module.exports = async (h) => {
	const S = "window.__animator.studio.sound", sound = () => h.js(`${S}.sound()`), wait = () => h.nap(150);
	const centre = (sel, fx = .5, fy = .5) => h.js(`(()=>{const e=document.querySelector(${J(sel)});if(!e)return null;e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect();return r.width&&r.height?[r.left+r.width*${fx},r.top+r.height*${fy}]:null})()`);
	const click = async (sel, o) => { let p = await centre(sel); if (!p) throw new Error(`not to be seen: ${sel}`); await wait(); p = await centre(sel); /* what was scrolled into sight is there a moment later; a list would close on the scroll */ const under = await h.js(`(()=>{const e=document.elementFromPoint(${p[0]},${p[1]});return document.querySelector(${J(sel)}).contains(e)?"":e?.className||e?.tagName||"nothing"})()`); if (under) throw new Error(`${sel} lies under: ${under}`); await h.click(...p, o); await wait(); };
	const button = async (panel, text) => { await h.js(`(()=>{document.querySelectorAll("[data-t]").forEach(b=>delete b.dataset.t);[...document.querySelectorAll('[data-panel="${panel}"] button')].find(b=>b.textContent===${J(text)}&&b.getBoundingClientRect().width)?.setAttribute("data-t","")})()`); await click("[data-t]"); };
	const typeIn = async (sel, text) => { await click(sel); await h.key("Ctrl+a"); await h.type(text); await h.key("Enter"); await wait(); };
	const undoSteps = () => h.store("return s.current().past.length");
	const open = async (name) => { await h.js(`${S}.panel(${J(name)})`); await wait(); h.check(`${name}: the panel is shown`, !!await centre(`[data-panel="${name}"]`)); };
	const attempt = async (name, fn) => { try { await fn(); } catch (e) { h.check(`${name}: ran to its end`, false, e.message); } };

	await h.js(`window.__animator.quiet=true;0`); await h.press('[data-tab="sound"]'); await h.nap(400);
	const got = await h.js(`(async()=>{const n=24000,b=new DataView(new ArrayBuffer(44+n*2)),w=(o,t)=>[...t].forEach((c,i)=>b.setUint8(o+i,c.charCodeAt(0)));
		w(0,"RIFF");b.setUint32(4,36+n*2,true);w(8,"WAVEfmt ");b.setUint32(16,16,true);b.setUint16(20,1,true);b.setUint16(22,1,true);b.setUint32(24,48000,true);b.setUint32(28,96000,true);b.setUint16(32,2,true);b.setUint16(34,16,true);w(36,"data");b.setUint32(40,n*2,true);
		for(let i=0;i<n;i++)b.setInt16(44+i*2,i<2400?0:Math.round(Math.sin(i/8)*20000*Math.exp(-(i-2400)/6000)),true);
		const bytes=new Uint8Array(b.buffer),id=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(v=>v.toString(16).padStart(2,"0")).join("");
		return ${S}.importFiles([{name:"Tone",ext:"wav",id,bytes}],{at:48000})})()`);
	await wait(); let s = await sound(); h.check("a tone is in the file and on a track", got.length === 1 && s.clips.length === 1 && s.tracks.length === 1, [got, s.clips.length]);
	const clip = () => sound().then((x) => x.clips[0]);

	await attempt("clip", async () => {
		await open("clip"); await h.js(`${S}.select([])`); await wait(); h.check("clip: without a chosen clip it says what to do", await h.js(`/Choose a clip/.test(document.querySelector('[data-panel="clip"] .sp-hint').textContent)`));
		await h.js(`${S}.select([${J((await clip()).id)}])`); await wait();
		const u = await undoSteps(); await typeIn('[data-panel="clip"] [aria-label="Volume"]', "-6"); h.check("clip: a typed volume, one step", (await clip()).volume === -6 && await undoSteps() - u === 1, [(await clip()).volume, await undoSteps() - u]);
		await button("clip", "Reverse"); h.check("clip: Reverse", (await clip()).reverse === true);
		await typeIn('[data-panel="clip"] [aria-label="Start, ms"]', "500"); h.check("clip: its start typed in ms", (await clip()).at === 24000, (await clip()).at);
		await button("clip", "Add Effect"); await h.press(".menu .item", "EQ"); await wait(); let c = await clip(); h.check("clip: an effect from the menu", c.fx.length === 1 && c.fx[0].kind === "eq", c.fx);
		const fold = () => h.js(`document.querySelector('[data-panel="clip"] .sp-fold').getAttribute("aria-expanded")`); h.check("clip: what was just added is open", await fold() === "true"); await click('[data-panel="clip"] .sp-fold'); h.check("clip: a click closes it", await fold() === "false" && !await centre('[data-panel="clip"] canvas.sp-eq')); await click('[data-panel="clip"] .sp-fold'); h.check("clip: opened, it has a curve and sliders", !!await centre('[data-panel="clip"] canvas.sp-eq') && await h.js(`document.querySelectorAll('[data-panel="clip"] .sp-slider').length`) >= 8);
		const from = await centre('[data-panel="clip"] [data-param="g2"] input', .5), v = await undoSteps(); await h.drag(from, [from[0] + 30, from[1]], { steps: 5 }); await wait(); c = await clip(); h.check("clip: a slider dragged is one step", c.fx[0].g2 > 0 && await undoSteps() - v === 1, [c.fx[0].g2, await undoSteps() - v]);
	});

	await attempt("mixer", async () => {
		await open("mixer"); const t = (await sound()).tracks[0].id, strip = `[data-panel="mixer"] [data-strip="${t}"]`;
		await button("mixer", "Add Bus"); s = await sound(); const bus = s.tracks.find((x) => x.kind === "bus"); h.check("mixer: a bus with its strip", !!bus && !!await centre(`[data-strip="${bus?.id}"]`));
		await h.press(`${strip} button`, "M"); await wait(); h.check("mixer: mute", (await sound()).tracks.find((x) => x.id === t).mute === true);
		const f = await centre(`${strip} .sp-fader`), u = await undoSteps(); await h.drag(f, [f[0], f[1] + 20], { steps: 5 }); await wait(); const low = (await sound()).tracks.find((x) => x.id === t).volume; h.check("mixer: the fader dragged down is quieter, one step", low < 0 && await undoSteps() - u === 1, [low, await undoSteps() - u]);
		await h.js(`document.querySelector(${J(`${strip} .sp-fader`)}).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))`); await wait(); h.check("mixer: double click is 0 dB", (await sound()).tracks.find((x) => x.id === t).volume === 0);
	});

	await attempt("pattern", async () => {
		await open("pattern"); await button("pattern", "New Pattern"); s = await sound(); h.check("pattern: a new one", s.patterns.length === 1);
		await button("pattern", "Add Sound"); await h.press(".menu .item", "Tone"); await wait(); const row = () => sound().then((x) => x.patterns[0].rows[0]); h.check("pattern: a row for the sound", !!await row());
		const step = (i) => `[data-panel="pattern"] .sp-step[data-i="${i}"]`, on = async () => (await row()).steps.map((x) => x.i);
		const u = await undoSteps(); await h.drag(await centre(step(0)), await centre(step(3)), { steps: 3 }); await wait(); h.check("pattern: dragged across, four steps on, one step to undo", J(await on()) === "[0,1,2,3]" && await undoSteps() - u === 1, [await on(), await undoSteps() - u]);
		await click(step(1), { button: "right" }); h.check("pattern: the right button switches off", J(await on()) === "[0,2,3]", await on());
		await h.js(`document.querySelector(${J(step(4))}).focus()`); await h.key(" "); await wait(); h.check("pattern: the space bar on a step switches it, and nothing plays", J(await on()) === "[0,2,3,4]" && !await h.js(`${S}.playing()`), await on());
		await centre('[data-panel="pattern"] canvas.sp-graph'); /* moved to the first steps: the names of the rows stand over what is moved along */ await h.js(`document.querySelector('[data-panel="pattern"] .sp-grid').scrollLeft=0`); await wait(); const g = await h.js(`(()=>{const r=document.querySelector('[data-panel="pattern"] canvas.sp-graph').getBoundingClientRect();return[r.left,r.top+r.height*.2]})()`); await h.drag([g[0] + 11, g[1]], [g[0] + 55, g[1]], { steps: 4 }); await wait(); let r = await row(); h.check("pattern: the graph drawn over the steps sets their volume, only where a step is on", r.steps.find((x) => x.i === 0).volume > 0 && r.steps.find((x) => x.i === 2).volume > 0 && J(await on()) === "[0,2,3,4]", r.steps);
		const n = (await sound()).clips.length; await button("pattern", "Put in Timeline"); h.check("pattern: put in the timeline", (await sound()).clips.length === n + 1);
		await button("pattern", "Draw with This"); h.check("pattern: Draw with This takes the draw tool", await h.js(`${S}.tool`) === "draw"); await h.js(`${S}.setTool("select")`);
	});

	await attempt("library", async () => {
		await open("library"); await h.nap(800); h.check("library: the search says what it found, or why not", await h.js(`[...document.querySelectorAll('[data-pane="find"] .sp-hint')].some(e=>e.textContent.trim())||document.querySelectorAll('[data-pane="find"] .sp-row').length>0`));
		// the words in the empty search box: with the same words typed in, the box has nothing to scroll sideways
		const was = h.win.getContentSize(); for (const [w, hh] of [[800, 500], [1000, 720], [1280, 720]]) { h.win.setContentSize(w, hh); await h.nap(300); const f = await h.js(`(()=>{const i=document.querySelector('[data-pane="find"] .sp-search');i.value=i.placeholder;const got={words:i.placeholder,need:i.scrollWidth,room:i.clientWidth};i.value="";return got})()`); h.check(`library: ${w}x${hh}: the search box's words fit whole`, f.room > 0 && f.need <= f.room, f); h.note(`search box at ${w}x${hh}: needs ${f.need}, has ${f.room}`); } h.win.setContentSize(...was); await h.nap(300);
		h.check("library: only what is seen is drawn", await h.js(`document.querySelectorAll('[data-pane="find"] .sp-row').length`) < 80);
		await button("library", "In Project"); h.check("library: the sound of this file, with its uses and no Roblox id", await h.js(`(()=>{const r=document.querySelector('[data-pane="project"] .sp-row');return !!r&&/Tone/.test(r.textContent)&&/no id/.test(r.textContent)})()`));
		await click('[data-pane="project"] .sp-row'); await typeIn('[data-pane="project"] .sp-roblox', "rbxassetid://123456"); h.check("library: a Roblox id typed", (await sound()).files[0].roblox === 123456, (await sound()).files[0].roblox);
		h.check("library: what Draw paints with is the chosen sound", await h.js(`${S}.panels.library.chosen()?.from`) === "file");
	});

	await attempt("typed, then another row", async () => {
		await open("pattern"); const F = '[data-panel="pattern"]', count = await h.js(`document.querySelectorAll('${F} .sp-line[data-row]').length`); await button("pattern", "Add Sound"); await h.press(".menu .item", "Tone"); await wait();
		const rows = async () => (await sound()).patterns[0].rows; h.check("pattern: a second row", (await rows()).length === count + 1); const [a, b] = await rows(), head = (r) => `${F} .sp-line[data-row="${r.id}"] .sp-rowhead`, field = await h.js(`(()=>{document.querySelectorAll("[data-n]").forEach(e=>delete e.dataset.n);const e=[...document.querySelectorAll('${F} .sp-nums [aria-label="Volume"]')].find(e=>e.getBoundingClientRect().width);return !!e&&!!e.closest(".sp-rowbar")})()`);
		h.note(`the numbers stand ${field ? "under the grid" : "in the row"}`); const pick = async (r) => { const p = await centre(head(r), .02, .5); await h.click(p[0], p[1]); await wait(); }, type = async (r, text) => { const sel = field ? `${F} .sp-rowbar [aria-label="Volume"]` : `${F} .sp-line[data-row="${r.id}"] .sp-nums [aria-label="Volume"]`; await click(sel); await h.key("Ctrl+a"); await h.type(text); };
		await pick(a); await type(a, "-7"); await pick(b); let [x, y] = await rows(); h.check("pattern: a typed number stays with its row when another one is chosen", x.volume === -7 && y.volume === b.volume, [x.volume, y.volume]);
		await pick(a); await type(a, "-9"); await click(`${F} .sp-line[data-row="${b.id}"] .sp-step[data-i="6"]`); [x, y] = await rows(); h.check("pattern: and when a step of another row is clicked, which is set as well", x.volume === -9 && y.volume === b.volume && y.steps.some((s) => s.i === 6), [x.volume, y.volume, y.steps]);
	});

	await attempt("output", async () => {
		const state = () => h.js(`${S}.player.state`), space = async (ms) => { await h.js(`document.activeElement?.blur();0`); await h.key(" "); await h.nap(ms); };
		h.allow(/no device at all/); await h.js(`${S}.player.close();window.__out=window.AudioContext;window.AudioContext=class{constructor(){throw new Error("no device at all")}};0`); await space(1500); h.check("output: without one it says so, and the animation still plays", await state() === "failed" && await h.js(`${S}.playing()`), await state()); await space(300);
		await h.js(`window.AudioContext=window.__out;0`); await space(1500); h.check("output: when it is back the next Play has sound", await state() !== "failed" && await h.js(`!!${S}.player.now()`), await state()); await space(300);
	});

	await attempt("memory", async () => {
		const sha = (await sound()).files[0].sha, there = () => h.js(`import(new URL("studio/sound-audio.js",location.href)).then(m=>m.audioFor({sha:${J(sha)}}).state)`), tabs = `(await import(new URL("studio/app.js",location.href))).app.tabs`; h.check("memory: the sound of an open file is there", await there() === "ready", await there());
		await h.js(`(async()=>{const t=${tabs};window.__was=t.active().id;t.open(structuredClone({...t.active().store.doc,sound:undefined}),null);return 0})()`); await wait(); h.check("memory: also while another tab is in front", await there() === "ready", await there());
		await h.js(`(async()=>{${tabs}.close(window.__was);return 0})()`); await wait(); h.check("memory: closed, it is let go", await there() === "loading", await there());
	});

	await h.shot("sound-panels");
	for (const [w, hh] of [[800, 500], [1400, 900]]) { h.win.setContentSize(w, hh); await h.nap(300); for (const name of ["library", "clip", "mixer", "pattern"]) { await open(name); h.check(`${name} at ${w}×${hh}: nothing sticks out to the side`, await h.js(`(()=>{const e=document.querySelector('[data-panel="${name}"]');return e.scrollWidth<=e.clientWidth+1})()`)); await h.shot(`sound-${name}-${w}`); } }
};
