// The sounds under the keyframes, worked on there with a real pointer: moving, both ends, fades, other tracks, snapping, Alt, Escape, several, grouped, locked, zoomed, Delete; that each is one undo step; and that no keyframe is ever touched.
const J = JSON.stringify;
module.exports = async (h) => {
	const T = await require("./lib-strip.cjs")(h), { S, L, RATE, sound, wait, clip, sel, part, drag, seconds, at, px, past, keysOf } = T, { attempt } = require("./lib.cjs")(h); await T.front("timeline");
	const near = async (a, b, by = 1.6) => Math.abs(a - b) <= by / await px();
	/** One drag: what it did, that it is one step, that undo takes it back whole, and that the keyframes are as they were. */
	const once = async (name, from, way, test, o) => {
		const before = await sound(), n = await past(), keys = await keysOf(); await drag(from, way, o); const after = await sound(), ok = await test(after, before); h.check(name, ok === true, ok); h.check(`${name}: one step, no keyframe touched`, await past() === n + 1 && await keysOf() === keys, [await past() - n]);
		await h.key("Ctrl+z"); await wait(); h.check(`${name}: undone whole`, J((await sound()).clips) === J(before.clips) && (await sound()).tracks.length === before.tracks.length, (await sound()).clips.map((c) => [c.at, c.length])); await h.key("Ctrl+Shift+z"); await wait(); h.check(`${name}: and done again`, J((await sound()).clips) === J(after.clips));
	};
	await h.store(`s.apply(d=>({...d,tracks:{...d.tracks,"RightShoulder.rotation.pitch":[0,1,2,2.8].map((t)=>({t,v:t*20,ease:"linear"}))}}),"keys")`);

	for (const theme of ["dark", "light"]) await attempt(`gestures, ${theme}`, async () => {
		await h.js(`Look.theme(${J(theme)})`); await T.fresh(); const s1 = await seconds(.5), is = (x, want) => near(x, want).then((ok) => ok || [x, want]);
		await once("drag moves it in time", await part(0), [s1], (a) => is(a.clips[0].at, 1.5 * RATE)); await T.fresh();
		await once("the right end shortens it", await part(0, "out"), [-s1], async (a) => a.clips[0].at === RATE && is(a.clips[0].length, .5 * RATE)); await T.fresh();
		await once("the left end shortens it, the rest stays in time", await part(0, "in"), [s1], async (a) => { const c = a.clips[0]; return c.at + c.length === 2 * RATE && Math.abs(c.from - (c.at - RATE)) <= 1 && is(c.at, 1.5 * RATE); }); await T.fresh();
		await once("pulled out again it gets longer", await part(1, "out"), [await seconds(.25)], async (a) => is(a.clips[1].length, .75 * RATE)); await T.fresh();
		await once("the left corner fades in", await part(0, "fadeIn"), [s1], async (a) => a.clips[0].fadeOut === 0 && is(a.clips[0].fadeIn, .5 * RATE)); await T.fresh();
		await once("the right corner fades out", await part(0, "fadeOut"), [-s1], async (a) => a.clips[0].fadeIn === 0 && is(a.clips[0].fadeOut, .5 * RATE)); await T.fresh();
		const two = (await sound()).tracks[1].id; await once("down to the other track", await part(1), [0, 40], (a) => a.clips.find((c) => c.at === 120000).track === two || a.clips.map((c) => [c.track, c.at])); await T.fresh();
		await once("below the last one: a new track", await part(2), [0, (await at(0)).free - (await part(2))[1]], (a) => a.tracks.length === 3 && a.clips.find((c) => c.at === RATE && c.track === a.tracks[2].id) !== undefined || [a.tracks.length]);
	});
	await attempt("the clip that is chosen", async () => {
		await T.fresh(); const n = await past(); await h.click(...await part(0)); await wait(); h.check("a click chooses, changes nothing", J(await sel()) === J([(await clip(0)).id]) && await past() === n); const y = async (v) => { const b = await h.js(`${L}.box(${J((await clip(0)).id)})`); return [(b.x + b.right) / 2, b.body + 4 + (1 - .72) * (b.low - b.body - 8)]; };
		await once("its line is the volume", await y(), [0, 6], (a) => a.clips[0].volume < -3 && a.clips[0].at === RATE || a.clips[0]); await T.fresh(); await h.click(...await part(0)); await h.click(...await part(1), { mods: "Ctrl" }); await wait(); h.check("Ctrl adds", (await sel()).length === 2);
		await once("several move together", await part(0), [await seconds(.5)], async (a, b) => a.clips[1].at - b.clips[1].at === a.clips[0].at - b.clips[0].at && await near(a.clips[0].at, 1.5 * RATE) || a.clips.map((c) => c.at));
		await T.fresh(); await h.click(...await part(0)); await h.click(...await part(1), { mods: "Ctrl" }); await once("several are shortened together", await part(0, "out"), [-await seconds(.25)], async (a, b) => a.clips[0].length - b.clips[0].length === a.clips[1].length - b.clips[1].length && await near(a.clips[0].length, .75 * RATE) || a.clips.map((c) => c.length));
		const p = await at(4.5 * RATE, (await sound()).tracks[0].id), q = await at(.5 * RATE, (await sound()).tracks[1].id); await h.click(p.x, p.y); await wait(); h.check("a click beside them chooses none", (await sel()).length === 0); await h.drag([p.x, p.y], [q.x, q.y], { steps: 5 }); await wait(); h.check("a box over them chooses all", (await sel()).length === 3, await sel());
	});
	await attempt("groups", async () => {
		await T.fresh(); const ids = (await sound()).clips.map((c) => c.id); await h.js(`${S}.edit((d)=>${S}.edits.group(d,[${J(ids[0])},${J(ids[2])}]),"group")`); await wait(); await once("a group moves as one", await part(0), [await seconds(.5)], async (a) => a.clips[0].at === a.clips[2].at && await near(a.clips[0].at, 1.5 * RATE) && a.clips[1].at === 120000 || a.clips.map((c) => c.at));
		await T.fresh(); await h.js(`${S}.edit((d)=>({doc:{...d,sound:{...d.sound,clips:d.sound.clips.map((c,i)=>i===1?c:{...c,link:"l1"})}}}),"link")`); await wait(); await once("linked sounds are shortened together", await part(0, "out"), [-await seconds(.5)], async (a) => a.clips[0].length === a.clips[2].length && await near(a.clips[0].length, .5 * RATE) && a.clips[1].length === 24000 || a.clips.map((c) => c.length));
		await T.fresh(); await h.js(`${S}.edit((d)=>({doc:{...d,sound:{...d.sound,clips:d.sound.clips.map((c,i)=>i===1?c:{...c,link:"l1"})}}}),"link")`); await wait(); await once("and faded together", await part(0, "fadeIn"), [await seconds(.25)], (a) => a.clips[0].fadeIn > 0 && a.clips[0].fadeIn === a.clips[2].fadeIn || a.clips.map((c) => c.fadeIn));
	});
	await attempt("snapping and Alt", async () => {
		await T.fresh(); await h.js(`${S}.setPref("snap",true)`); await once("near a keyframe the end snaps to it", await part(1, "out"), [-(await seconds(.2)) + 3], (a) => a.clips[1].length + a.clips[1].at === 2.8 * RATE || a.clips[1]); await T.fresh(); await h.js(`${S}.setPref("snap",true)`);
		await once("a move snaps with its start, its end or its hit", await part(1), [-(await seconds(.5)) + 3], (a) => [2 * RATE, 2 * RATE - 12000, 2 * RATE - 24000].includes(a.clips[1].at) || a.clips[1].at); await T.fresh(); await h.js(`${S}.setPref("snap",true)`); const line = () => h.js(`document.querySelector(".tl-lane-tip:not([hidden])")?.textContent??""`); let said = ""; const alt = (type, modifiers) => h.send("Input.dispatchKeyEvent", { type, modifiers, key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18 }), a = await part(1), by = -(await seconds(.5)) + 3; await h.drag(a, [a[0] + by, a[1]], { steps: 5, during: async () => { await alt("rawKeyDown", 1); said = await line(); } }); await alt("keyUp", 0); await wait(); const free = (await clip(1)).at; h.check("with Alt it goes where the pointer is", free !== 2 * RATE && await near(free, 2 * RATE + 3 / await px()), free); h.check("the time is written beside it while it is dragged, and gone after", /\d/.test(said) && await line() === "", said); await h.js(`${S}.setPref("snap",false)`);
		await T.fresh(); await once("taken with Alt it is copied", await part(1), [await seconds(1)], async (x) => x.clips.length === 4 && x.clips[1].at === 120000 && await near(x.clips[3].at, 3.5 * RATE) || x.clips.map((c) => c.at), { mods: "Alt" });
	});
	await attempt("Escape", async () => {
		await T.fresh(); for (const which of ["name", "in", "out", "fadeIn"]) { const before = J((await sound()).clips), n = await past(), a = await part(0, which), by = which === "out" ? -60 : 60; await h.drag(a, [a[0] + by, a[1]], { steps: 4, during: async () => { h.check(`${which}: it follows while it is held`, J((await sound()).clips) !== before); await h.key("Escape"); } }); await wait(); h.check(`${which}: Escape puts it back`, J((await sound()).clips) === before, [await past() - n]); }
	});
	await attempt("a locked track", async () => {
		await T.fresh(); const t = (await sound()).tracks[0].id; await h.js(`${S}.edit((d)=>${S}.edits.setTrack(d,${J(t)},{lock:true}),"lock")`); await wait(); const before = J((await sound()).clips); for (const which of ["name", "in", "out", "fadeIn", "fadeOut"]) await drag(await part(0, which), [50]); h.check("nothing on it moves, shortens or fades", J((await sound()).clips) === before); await h.key("Delete"); await wait(); h.check("nor goes with Delete", (await sound()).clips.length === 3);
	});
	await attempt("zoomed", async () => {
		const wheel = async (dy, n, mods) => { const r = await h.js(`(()=>{const r=document.querySelector(".tl-right>canvas").getBoundingClientRect();return [r.left+r.width*.3,r.top+r.height/2]})()`); for (let i = 0; i < n; i++) await h.mouse("mouseWheel", ...r, { dx: 0, dy, mods }); await wait(300); };
		await T.fresh(); const p0 = await px(); await wheel(-240, 6, "Ctrl"); let p1 = await px(); if (p1 === p0) { await wheel(-240, 6, "Alt"); p1 = await px(); } h.check("the timeline is zoomed in", p1 > p0 * 1.5, [p0, p1]); const c = await clip(0), r = await h.js(`(()=>{const r=document.querySelector(".tl-lane").getBoundingClientRect();return [r.left,r.right]})()`), b = await h.js(`${L}.box(${J(c.id)})`); h.note(`zoomed in: clip from ${b.x - r[0]} to ${b.right - r[0]} of ${r[1] - r[0]}`);
		const which = b.right < r[1] - 4 ? "out" : "in"; await once("zoomed in an end goes finely", await part(0, which), [which === "out" ? -20 : 20], async (a) => await near(Math.abs(a.clips[0].length - RATE), 20 / p1) || a.clips[0].length); await h.key("Ctrl+z"); await wait();
		if (b.right > r[1] || b.x < r[0]) { const a = [Math.min(r[1] - 60, Math.max(r[0] + 40, (Math.max(b.x, r[0]) + Math.min(b.right, r[1])) / 2)), b.top + 11]; await once("a clip that goes out of sight is moved by what is seen of it", a, [-30], async (x) => await near(RATE - x.clips[0].at, 30 / p1) || x.clips[0].at); await h.key("Ctrl+z"); await wait(); }
		const from = await part(0, which), t0 = (await at(0)).x; await h.drag(from, [which === "out" ? r[1] - 3 : r[0] + 3, from[1]], { steps: 5, during: async () => { await wait(700); } }); await wait(); h.check("held at the side the timeline goes on", (await at(0)).x !== t0, [t0, (await at(0)).x]);
		await wheel(240, 14, "Ctrl"); if (await px() >= p1) await wheel(240, 14, "Alt"); await T.fresh(); const p2 = await px(); h.check("and zoomed out again", p2 < p1, [p1, p2]); await once("zoomed out a small clip is moved too", await part(1), [20], async (a) => await near(a.clips[1].at - 120000, 20 / p2) || a.clips[1].at);
	});
	await attempt("Delete", async () => {
		await T.fresh(); const key = await h.js(`(()=>{const t=window.__animator.timeline;return t.keyXY("RightShoulder.rotation.pitch",1)??t.diamondXY("RightShoulder",1)})()`), K = () => h.store("return (s.doc.tracks[\"RightShoulder.rotation.pitch\"]??[]).length"), n = await K(), p = [key.x ?? key[0], key.y ?? key[1]];
		await h.click(...p); await wait(); const picked = await h.store("return s.selection.keys.length"); h.check("a keyframe is chosen", picked > 0, [key, picked]); await h.click(...await part(0)); await wait(); h.check("a click on a sound leaves it chosen", await h.store("return s.selection.keys.length") === picked); await h.key("Delete"); await wait(); h.check("Delete after a press on the strip takes the sound alone", (await sound()).clips.length === 2 && await K() === n, [(await sound()).clips.length, await K()]);
		await h.key("Delete"); await wait(); h.check("and once more nothing", (await sound()).clips.length === 2 && await K() === n, [(await sound()).clips.length, await K()]); await h.key("Ctrl+z"); await wait(); h.check("undo brings the sound back", (await sound()).clips.length === 3);
		await h.click(...await part(0)); await wait(); await h.click(...p); await wait(); await h.key("Delete"); await wait(); h.check("Delete after a press on a keyframe takes the keyframe alone", (await sound()).clips.length === 3 && await K() === n - 1, [(await sound()).clips.length, await K()]); await h.key("Ctrl+z"); await wait(); h.check("back", await K() === n);
	});
	await attempt("without sounds", async () => {
		await T.fresh(); const plain = await h.js(`(()=>{const d=structuredClone(window.__animator.store.doc);delete d.sound;return d})()`); await h.store(`s.apply(()=>(${J(plain)}),"plain")`); await wait(); const keys = await keysOf(), n = await past();
		h.check("no strip", await h.js(`${L}.height()`) === 0); await h.key("Delete"); await wait(); h.check("nothing of it changes", await keysOf() === keys && await past() === n && !await h.store("return !!s.doc.sound"), [await keysOf() === keys, await past() - n]);
	});
	const bad = await T.faults(); h.check("no faults in the page", bad.length === 0, bad);
};
