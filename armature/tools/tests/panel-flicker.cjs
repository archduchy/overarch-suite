// While an edge between two panels is dragged, what is drawn in them never shows empty, stretched or too small, not for a single picture on the screen.
// A canvas that gets a new size is cleared at that moment. The page is laid out after the turn for drawing (requestAnimationFrame), and only then do size watchers hear of it: one that
// clears there and draws in the next turn shows nothing in between. So every picture is looked at where nothing of the app can change it any more: in the last round of size watchers before it is shown.
const J = JSON.stringify;

/** In the page: look(selectors) begins to watch these canvases, done() gives what was seen. */
const watcher = () => {
	const small = document.createElement("canvas"), g = small.getContext("2d", { willReadFrequently: true }); small.width = 160; small.height = 90;
	/** How many points of a small copy have anything on them. */
	const painted = (c) => { g.clearRect(0, 0, 160, 90); if (c.width && c.height) g.drawImage(c, 0, 0, 160, 90); const d = g.getImageData(0, 0, 160, 90).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; };
	const one = (c) => { const r = c.getBoundingClientRect(), p = c.parentElement?.getBoundingClientRect(), k = devicePixelRatio; return { on: c.isConnected, w: r.width, h: r.height, off: [c.width - r.width * k, c.height - r.height * k], gap: p ? [p.right - r.right, p.bottom - r.bottom] : [0, 0], painted: painted(c) }; };
	/** The width a style rule with @container goes by, for this canvas: inside the padding and the scroll bar of the nearest container. */
	const roomOf = (c) => { let e = c.parentElement; while (e && getComputedStyle(e).containerType === "normal") e = e.parentElement; if (!e) return null; const s = getComputedStyle(e); return e.getBoundingClientRect().width - (e.offsetWidth - e.clientWidth) - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); };
	// how often a canvas is drawn: the keyframes empty the whole of theirs once each time; the 3D view empties its buffers a fixed number of times for each drawing, so there it is compared with a picture at rest
	const drawn = new Map(), ways = new Map(), once = (kind, name, whole) => { const was = kind.prototype[name]; kind.prototype[name] = function (...a) { if (drawn.has(this.canvas) && whole(a)) { const n = drawn.get(this.canvas) + 1; drawn.set(this.canvas, n); if (name === "clearRect") told(this.canvas, n); } return was.apply(this, a); }; };
	// by which functions the keyframes were drawn in a picture, and how often that way when it was more than once
	const told = (c, n) => { const way = new Error().stack.split("\n").slice(4, 9).map((l) => l.trim().replace(/^at /, "").replace(/\(?file:.*\//, "")).join(" < "); if (n === 1) c.firstWay = way; else { const both = `${c.firstWay} THEN ${way}`; ways.set(both, (ways.get(both) ?? 0) + 1); } };
	once(CanvasRenderingContext2D, "clearRect", ([x, y]) => x === 0 && y === 0); once(WebGL2RenderingContext, "clear", () => true);
	let now = null;
	window.__look = (selectors) => {
		const list = selectors.flatMap((q) => [...document.querySelectorAll(q)].map((c, i) => ({ c, name: `${q} ${i + 1}` }))).filter(({ c }) => c.offsetParent !== null && c.getBoundingClientRect().width > 0);
		// watchers are called in rounds, each only for elements lying deeper than those of the round before. Each probe wakes the next, deeper one; they lie deeper than anything of the app, so they take no round from it
		drawn.clear(); ways.clear(); for (const { c } of list) drawn.set(c, 0);
		const host = document.createElement("div"), probes = []; host.style.cssText = "position:fixed;left:0;top:0;width:9px;height:9px;visibility:hidden;pointer-events:none"; let at = host; for (let i = 0; i < 70; i++) { const d = document.createElement("div"); at.append(d); at = d; if (i >= 64) probes.push(d); } document.body.append(host);
		const s = now = { list, frames: [], turns: 0, going: true, made: [], same: {} }, wide = () => `${1 + s.turns % 2}px`;
		s.watchers = probes.map((d, i) => { const o = new ResizeObserver(() => { if (!s.going) return; if (i + 1 < probes.length) probes[i + 1].style.width = wide(); else if (s.turns) s.frames.push(list.map(({ c }) => { const o = one(c); o.drawn = drawn.get(c); o.page = innerWidth; o.room = roomOf(c); drawn.set(c, 0); return o; })); }); o.observe(d); return o; });
		// what is made anew in the right column, and where. A text that is written again as it was is made anew too: told apart, for it is mended elsewhere
		const side = new MutationObserver((l) => { for (const m of l) {
			const at = `${m.target.closest("[data-panel]")?.dataset.panel ?? "side"}: ${m.target.localName}.${m.target.className}`, text = (n) => n.length === 1 && n[0].nodeType === 3 ? n[0].data : null, now = text(m.addedNodes);
			if (now !== null && now === text(m.removedNodes)) s.same[at] = (s.same[at] ?? 0) + 1; else for (const n of m.addedNodes) s.made.push([at, n.nodeType === 3 ? n.data : n.outerHTML?.slice(0, 80), `picture ${s.frames.length}`]);
		} }); side.observe(document.getElementById("side"), { childList: true, subtree: true }); s.watchers.push(side);
		const turn = () => { if (!s.going) return; s.turns++; probes[0].style.width = wide(); requestAnimationFrame(turn); }; requestAnimationFrame(turn); s.end = () => { s.going = false; drawn.clear(); for (const o of s.watchers) o.disconnect(); host.remove(); };
		return list.map((x) => x.name);
	};
	window.__looked = () => {
		const s = now; s.end(); now = null;
		return { turns: s.turns, frames: s.frames.length, made: s.made, same: s.same, ways: [...ways], seen: s.list.map(({ name }, i) => {
			// at rest: the first picture, for the mouse only moves a moment later. Not asked for between two pictures: there the 3D view's canvas has nothing in it
			const rest = s.frames[0][i], all = s.frames.map((f) => f[i]), count = (fn) => all.filter(fn).length, far = (k) => Math.max(0, ...all.map((f) => Math.abs(f.off[k])));
			// an edge that lies between two pixels of the screen makes up to one of them; a whole one is a picture of another size
			const other = (f) => Math.abs(f.off[0]) >= .99 || Math.abs(f.off[1]) >= .99, back = (k) => { let n = 0, way = 0; for (let j = 1; j < all.length; j++) { const d = all[j][k] - all[j - 1][k]; if (Math.abs(d) < .01) continue; if (way && Math.sign(d) !== way) n++; way = Math.sign(d); } return n; };
			// the steps in width against the way most of them go: [picture, from, to, the page's width before and after, the container's width before and after]
			const jumps = (l) => { const steps = l.slice(1).map((f, j) => [j + 1, l[j].w, f.w, [l[j].page, f.page], [l[j].room, f.room]]).filter(([, a, b]) => Math.abs(b - a) >= .01), up = steps.filter(([, a, b]) => b > a), down = steps.filter(([, a, b]) => b < a); return up.length > down.length ? down : up; };
			// what a single drawing counts: in the 3D view that of a picture at rest, elsewhere one
			const each = name.startsWith("#viewport") ? Math.min(...all.slice(1, 4).map((f) => f.drawn)) : 1;
			return { name, each, twice: count((f, j) => j > 0 && f.drawn > each), rest: { painted: rest.painted, off: rest.off }, sizes: new Set(all.map((f) => `${f.w} ${f.h}`)).size, gone: count((f) => !f.on), empty: rest.painted ? count((f) => !f.painted) : 0, stretched: count(other), far: [far(0), far(1)], short: count((f) => [0, 1].some((k) => Math.abs(rest.gap[k]) <= 1 && f.gap[k] > 1)), gap: [0, 1].map((k) => Math.max(0, ...all.map((f) => f.gap[k]))), back: [back("w"), back("h")], jumps: jumps(all), page: [Math.min(...all.map((f) => f.page)), Math.max(...all.map((f) => f.page))] };
		}) };
	};
	return 0;
};
/** In the page: two canvases of the test's own, one drawn a turn late and one at once. Some pictures go by before the size changes, as before every drag. The first must be found empty, the second never, or the test itself is blind. */
const control = async () => {
	const box = document.createElement("div"); box.style.cssText = "position:fixed;left:0;top:0;width:100px;height:40px;opacity:0;pointer-events:none"; const made = ["late", "once"].map((id) => { const d = document.createElement("div"), c = document.createElement("canvas"); c.dataset.control = id; c.style.cssText = "display:block;width:100%;height:20px"; d.append(c); box.append(d); return c; }); document.body.append(box);
	const draw = (c) => { c.width = Math.round(c.clientWidth * devicePixelRatio); c.height = Math.round(c.clientHeight * devicePixelRatio); return () => c.getContext("2d").fillRect(0, 0, c.width, c.height); }, watchers = made.map((c, i) => { const o = new ResizeObserver(() => { const fill = draw(c); if (i) fill(); else requestAnimationFrame(fill); }); o.observe(c); return o; }), turn = () => new Promise((r) => requestAnimationFrame(r));
	for (let i = 0; i < 3; i++) await turn(); window.__look(["[data-control]"]); for (let i = 0; i < 3; i++) await turn(); for (let i = 0; i < 20; i++) { await turn(); box.style.width = `${101 + i}px`; } await turn(); await turn(); const r = window.__looked(); for (const o of watchers) o.disconnect(); box.remove(); return r;
};

/** `real`: the program itself runs at this scale (panel-flicker-125.cjs). Otherwise the page only plays it, and then the browser doesn't say how many pixels a canvas really covers. */
module.exports = async (h, real = 0) => {
	const L = require("./lib.cjs")(h), { attempt, fresh, K, select } = L, X = require("./lib-sound.cjs")(h), { S } = X, W = require("./lib-dock.cjs")(h), { dock, seen, reset } = W;
	await h.js(`(${watcher})()`); await h.js("window.__animator.quiet=true;0"); const faults = await X.faults();
	const scale = async (k) => { await h.send("Emulation.setDeviceMetricsOverride", { width: 1500, height: 950, deviceScaleFactor: real ? 0 : k, mobile: false }); await h.nap(300); };
	/** Drags from `from` by so much, one way, and says what the canvases showed meanwhile. */
	const pulled = (name, canvases, from, [dx, dy], { steps = 40, once = null } = {}) => watched(name, canvases, () => h.drag(from, [from[0] + dx, from[1] + dy], { steps }), { once });
	const watched = async (name, canvases, act, { least = 10, once = null } = {}) => {
		await h.nap(250); const names = await h.js(`window.__look(${J(canvases)})`); await h.nap(60); await act(); await h.nap(120); const r = await h.js("window.__looked()"), bad = (k) => r.seen.filter((c) => c[k]), tell = (k, more) => bad(k).map((c) => [c.name, `${c[k]} of ${r.frames}`, c[more]]);
		h.note([name, r.turns, r.frames, r.seen.map((c) => [c.name, c.rest.painted, c.sizes, c.empty, c.stretched, c.far, c.short, c.back, c.twice])]);
		h.check(`${name}: canvases to look at, each drawn as large as it is shown before the edge moves`, names.length > 0 && r.seen.some((c) => c.rest.painted) && r.seen.every((c) => c.rest.off.every((v) => Math.abs(v) < .99)), r.seen.map((c) => [c.name, c.rest]));
		h.check(`${name}: every picture was looked at, and the edge moved`, r.frames >= 20 && r.turns - r.frames <= 1 && r.seen.some((c) => c.sizes >= least), [r.turns, r.frames, r.seen.map((c) => [c.name, c.sizes])]);
		h.check(`${name}: never empty`, !bad("empty").length, tell("empty")); h.check(`${name}: never stretched`, !bad("stretched").length, tell("stretched", "far")); h.check(`${name}: never smaller than its panel`, !bad("short").length, tell("short", "gap"));
		const counted = r.seen.filter((c) => c.name.startsWith(KEYS) || VIEW.includes(c.name.slice(0, -2))); if (counted.length) h.check(`${name}: drawn once in a picture`, counted.every((c) => c.each > 0 && !c.twice), counted.map((c) => [c.name, c.each, `${c.twice} of ${r.frames}`]).concat(r.ways));
		// `once`: canvases in a panel that is laid out in another way from a certain width on, by design; there they take the other width in a single picture, the one in which the page ("page") or the panel's container ("room") goes over that width
		const over = ([, , , page, room]) => { const [a, b] = once.of === "page" ? page : room; return a < once.at !== b < once.at; }, by = (c) => once !== null && c.name.startsWith(once.q);
		h.check(`${name}: the same canvases stay, and no size goes back while the mouse goes one way${once ? `, but for one change of layout at ${once.at} pixels` : ""}`, r.seen.every((c) => !c.gone && (by(c) ? c.jumps.length === 1 && over(c.jumps[0]) : !c.back[0] && !c.back[1])), r.seen.map((c) => [c.name, c.gone, c.back, c.jumps, c.page]));
		h.check(`${name}: nothing in the right column is made anew`, r.made.length === 0 && !Object.keys(r.same).length, [r.made.length, r.made.slice(0, 6), r.same]);
	};
	/** Where the lines beside the view are. */
	const right = async () => { const v = (await seen()).view; return [v[0] + v[2] + 3, v[1] + v[3] / 2]; }, below = async () => { const v = (await seen()).view; return [v[0] + v[2] / 3, v[1] + v[3] + 3]; };
	const grip = async (q) => { const p = await h.js(`(()=>{const r=document.querySelector(${J(q)}).getBoundingClientRect();return r.height?[r.left+r.width/2,r.top+r.height/3]:null})()`); if (!p) throw new Error(`no edge to take: ${q}`); return p; };
	const moving = { "RightShoulder.rotation.pitch": [K(0, 0), K(.4, 90), K(.8, -40), K(1.5, 60)] }, VIEW = "#viewport>canvas,#viewport>div>canvas", KEYS = ".tl-right>canvas", TRACKS = ".sv-main canvas";

	/** An animation with one sound of a second on it. */
	const sounding = async () => { await reset(); await fresh(moving, { length: 6, workArea: [0, 6] }); await h.js(`(async()=>{const c=Float32Array.from({length:48000},(_,i)=>.5*Math.sin(i/12)*(i%12000<6000?1:.3));await ${S}.made({name:"Base",channels:[c,c.slice()],by:"recording",version:1,data:{}},{at:48000});return 0})()`); await h.nap(150); return (await X.sound()).clips[0].id; };
	await attempt("the test itself", async () => { await scale(1); const r = await h.js(`(${control})()`), of = (i) => [r.seen[i].sizes, r.seen[i].empty]; h.check("a canvas drawn a turn late is found empty, one drawn at once never", r.seen.length === 2 && of(0)[0] >= 10 && of(0)[1] >= 10 && of(1)[0] >= 10 && of(1)[1] === 0, [r.turns, r.frames, r.seen]); });
	// 125 % is set while the program runs, as when its window is moved to another screen: everything has to take that scale on
	for (const k of real ? [real] : [1, 1.25]) await attempt(`view and timeline at ${k * 100} %`, async () => {
		const list = [VIEW, KEYS]; await scale(k); h.check(`${k * 100} %: the page has that scale`, await h.js("devicePixelRatio") === k, await h.js("devicePixelRatio")); await reset(); await fresh(moving); await select("RightShoulder"); if (k === 1 || real) await pulled("the edge beside the view", list, await right(), [-120, 0]); await pulled(`${k * 100} %, the edge under the view`, list, await below(), [0, -120]);
		await pulled(`${k * 100} %, one pixel at a time`, list, await below(), [0, 30], { steps: 30 }); await reset(); await scale(1);
	});
	await attempt("the window", async () => {
		await reset(); await fresh(moving); await select("RightShoulder"); await h.send("Emulation.clearDeviceMetricsOverride"); h.win.setContentSize(1350, 900); await h.nap(300);
		// under 1400 pixels the right column is narrower (look/app.css): all sizes are on one side of that, or the view would rightly get wider once. The page comes out 16 wider than the size asked for here, so 1390 would be over it
		const shrink = async () => { for (let i = 1; i <= 25; i++) { h.win.setContentSize(1350 - i * 6, 900 - i * 4); await h.nap(20); } }; await watched("the window itself", [VIEW, KEYS], shrink); await sounding(); await X.open(); h.win.setContentSize(1350, 900); await watched("the window itself, with Sound in front", [VIEW, TRACKS], shrink); h.win.setContentSize(1500, 950); await scale(1);
	});
	await attempt("the window over 1400 pixels", async () => {
		await reset(); await fresh(moving); await select("RightShoulder"); await h.send("Emulation.clearDeviceMetricsOverride"); h.win.setContentSize(1460, 900); await h.nap(300);
		// under 1400 pixels the right column takes 80 less, and the view gets them in one picture
		await watched("the window from 1460 to 1335 pixels", [VIEW, KEYS], async () => { for (let i = 1; i <= 25; i++) { h.win.setContentSize(1460 - i * 5, 900); await h.nap(20); } }, { once: { q: VIEW, at: 1400, of: "page" } }); h.win.setContentSize(1500, 950); await scale(1);
	});
	await attempt("the graph by itself", async () => {
		await reset(); await fresh(moving); await select("RightShoulder"); await dock(`d.moveTo(["graph"],{group:"timeline",side:"right"})`); await h.nap(200); const t = (await seen()).timeline; await pulled("the edge between timeline and graph", [KEYS, ".graph-plot canvas"], [t[0] + t[2] + 3, t[1] + t[3] / 2], [80, 0]); await reset();
	});
	await attempt("the strip of sounds", async () => {
		await sounding(); await h.js(`(${S}.setPref("lane",true),0)`); await X.more(9); await dock(`(d.show("timeline"),0)`); await h.nap(250); await pulled("the edge over the timeline, with sounds under the keyframes", [KEYS, ".tl-lane canvas"], await below(), [0, -140]); await reset();
	});
	await attempt("the sound's tracks", async () => {
		await sounding(); await X.open(); await h.js(`(${S}.panel("mixer"),0)`); await pulled("Sound: the edge over it", [TRACKS, VIEW], await below(), [0, -140]); await pulled("Sound: the edge beside the column", [VIEW], await right(), [-100, 0]);
		await pulled("Sound: the heads", [TRACKS], await grip(".sv-grip-heads"), [70, 0]); await pulled("Sound: the strip at the right", [TRACKS], await grip(".sv-grip-strip"), [-90, 0]);
		const high = (await X.sound()).tracks[0].height; await watched("Sound: the height of a track", [TRACKS], async () => { const p = await grip(".sv-lower"); await h.drag(p, [p[0], p[1] + 50], { steps: 25 }); }, { least: 1 }); const tall = (await X.sound()).tracks[0].height; h.check("Sound: the height of a track: it did change", tall > high + 40, [high, tall]); await reset();
	});
	await attempt("the pages in the strip", async () => {
		const id = await sounding(); await X.open(); const b = await below(); await h.drag(b, [b[0], b[1] - 160], { steps: 4 }); await h.js(`(${S}.select([${J(id)}]),0)`);
		let wide = -90; for (const [page, q] of [["synth", ".sy-wave"], ["whoosh", ".wh-graph"], ["grains", ".gr-map"], ["loudness", ".ms-meters,.ms-minute"], ["spectrum", ".ms-plot"]]) { await h.js(`(${S}.design(${J(page)}${page === "grains" ? `,{clip:${J(id)}}` : ""}),0)`); await h.nap(500); await pulled(`${page}: the strip`, [TRACKS, q], await grip(".sv-grip-strip"), [wide, 0], { once: q.startsWith(".ms-") ? { q, at: 620, of: "room" } : null }); wide = -wide; } await reset(); // to and fro, or the strip comes to its limit. From 620 pixels on, loudness and spectrum stand in two columns (sound-more-measure.css)
	});
	await attempt("the editors", async () => {
		const id = await sounding(); await X.open(); await h.js(`(${S}.edit((d)=>({doc:${S}.edits.setLine(d,{clip:${J(id)}},"volume",[[0,0,"line"],[24000,-9,"line"]]).doc}),"lines"),0)`);
		for (const [page, q] of [["wave", ".sw-stage canvas"], ["spectrogram", ".sg-view canvas"], ["lines", ".sl-plot canvas"]]) { await reset(); await dock(`(d.show("sound"),0)`); await h.js(`(${S}.design(${J(page)},{clip:${J(id)}}),0)`); await h.nap(900); await pulled(`Sound, ${page}: the edge over it`, [q], await below(), [0, -140]); await pulled(`Sound, ${page}: the edge beside it`, [q], await beside(), [-100, 0]); } await reset();
	});
	/** With the column as high as the window, the line beside it changes the width of what is under the view too. */
	async function beside() { await dock(`(d.moveTo(["side"],{edge:"right"}),0)`); await h.nap(200); return right(); }
	await attempt("a 2D project", async () => { await reset(); await require("./lib-draw.cjs")(h).project("Flicker"); await pulled("2D: the edge beside the stage", [".flat-stage canvas"], await right(), [-120, 0]); await pulled("2D: the edge under it", [".flat-stage canvas"], await below(), [0, -120]); await reset(); });
	await h.send("Emulation.clearDeviceMetricsOverride"); h.check("no faults", !(await faults()).length, await faults());
};
