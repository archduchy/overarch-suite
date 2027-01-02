// File > Export…: the window that asks what to make, with a small picture of how it will look, then the progress and the result.
import { app } from "./app.js";
import * as shots from "./shots.js";
import { video, series, sheet, easel, EASEL, gridOf, SHEET, Stopped, canSound, noSound } from "./encode.js";
import { SOUNDS, BITS, isSound, isWav, hasSound, planSound, ringing, soundsReady, videoSound, wavSays, writeSounds } from "./sound-export.js";
import { answerClaude } from "./sound-claude.js";
import { wasCut } from "./flat-pixels.js";
import { isPixel } from "../../shared/pixel.mjs";
import { hold as holdPictures } from "./flat-pictures.js";
import { prepare, save, STEPS, PARTS, PRIORITIES } from "./to-roblox.js";

const TITLE = "Export";
const KINDS = { mp4: "Video (MP4)", webm: "Video (WebM)", series: "Pictures (PNG Series)", sheet: "Sprite Sheet (PNG)", easel: "For Easel (Folder)", roblox: "For Roblox Studio (.rbxmx)", ...SOUNDS };
const SIZES = [["1920x1080", "1920 × 1080"], ["1280x720", "1280 × 720"], ["3840x2160", "3840 × 2160 (4K)"], ["1080x1920", "1080 × 1920 (Tall)"], ["1080x1080", "1080 × 1080 (Square)"]];
const CELLS = [["64x64", "64 × 64"], ["128x128", "128 × 128"], ["256x256", "256 × 256"], ["512x512", "512 × 512"]];
const VIEWS = { camera: "Camera", now: "As Shown Now", front: "Front", left: "Left", top: "Top", "three-quarter": "From the Corner" };
const RATES = [60, 30, 24, 12];
const MOST = 8192; // pixels on a side
const isVideo = (kind) => kind === "mp4" || kind === "webm";
const say = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`, tidy = (n) => String(+n.toFixed(2));

/** What was picked last: once for each kind of file that is made, the rest for all. */
const first = (kind) => ({ size: kind === "sheet" ? "256x256" : "1920x1080", w: kind === "sheet" ? "256" : "1920", h: kind === "sheet" ? "256" : "1080", rate: kind === "sheet" ? "12" : "own", back: isVideo(kind) ? "app" : "none" });
/** The same for a 2D project: the size of its stage and its own background, until something else is picked. */
const flatFirst = () => ({ size: null, w: "", h: "", rate: "own", back: "app" });
const inSpace = Object.fromEntries(Object.keys(KINDS).map((k) => [k, first(k)])), inFlat = Object.fromEntries(Object.keys(KINDS).map((k) => [k, flatFirst()]));
/** In pixel mode the sizes are whole multiples of the stage: "x4" is four times as large. */
const inPixels = Object.fromEntries(Object.keys(KINDS).map((k) => [k, flatFirst()])), TIMES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32];
const all = { kind: "mp4", view: null, part: "work", colour: "#ffffff", grid: false, shadow: true, columns: "", priority: "Action", parts: "used", sound: true, events: true, bits: "24", tail: true };

/** The format picked last for each kind of file that is open: an animation made for Roblox and a scene's video don't get in each other's way. */
const kinds = {}, SORTS = ["space", "scene", "flat", "pixels"], sortOf = (doc) => isPixel(doc) ? "pixels" : app.isFlat(doc) ? "flat" : scene(doc) ? "scene" : "space";

const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const options = (select, list, value) => { select.replaceChildren(...list.map(([v, text]) => { const o = make("option", "", text); o.value = v; return o; })); select.value = list.some(([v]) => v === value) ? value : list[0][0]; return select.value; };

const scene = (doc) => app.isScene(doc);
const settings = (doc) => isPixel(doc) ? inPixels : app.isFlat(doc) ? inFlat : inSpace;
const timesSize = (doc, n) => [doc.stage.width, doc.stage.height].map((v) => isVideo(all.kind) ? n * v + n * v % 2 : n * v);
/** The stage's size as a picture's; a video needs even sides. */
const stageSize = (doc) => [doc.stage.width, doc.stage.height].map((n) => isVideo(all.kind) ? n + n % 2 : n);
const grounds = (doc) => { if (all.kind === "easel") return [["none", "See-Through"]]; if (isPixel(doc) && !isVideo(all.kind)) return doc.stage.background !== null ? [["app", "As in the Project"], ["none", "See-Through"]] : [["none", "See-Through"]]; const clear = isVideo(all.kind) ? [] : [["none", "See-Through"]], own = ["own", "Own Colour"]; return !app.isFlat(doc) ? [["app", "As in the App"], own, ...clear] : doc.stage.background !== null ? [["app", "As in the Project"], own, ...clear] : [...clear, own]; };
/** What is picked, or the first of the list when that is not in it. */
const groundOf = (doc) => { const { back } = settings(doc)[all.kind], list = grounds(doc); return list.some(([v]) => v === back) ? back : list[0][0]; };
/** A video of a small stage is made large enough to watch; pictures and sheets come at their own size. */
const pixelSize = (doc) => { if (!isVideo(all.kind)) return "x1"; const n = Math.floor(1080 / Math.max(doc.stage.width, doc.stage.height)); return `x${TIMES.findLast((t) => t <= n) ?? 1}`; };
const sizeOf = (doc) => all.kind === "easel" ? "x1" : settings(doc)[all.kind].size ?? (isPixel(doc) ? pixelSize(doc) : null) ?? (all.kind === "sheet" && Math.max(doc.stage.width, doc.stage.height) > 512 ? "256x256" : "stage");

/** The settings as something to draw with, or a sentence about what does not work. */
function plan(doc, view) {
	// first of all: a file for Roblox has no size, so what stands in the hidden fields for width and height must not matter
	if (all.kind === "roblox") return { kind: all.kind, w: 1280, h: 720, fps: doc.comp.fps, ...shots.timesOf(doc.comp, all.part, doc.comp.fps), view: scene(doc) ? "now" : "three-quarter", background: window.Look.css("--v3-bg"), grid: false, shadow: true, bad: new Set(), says: "" };
	if (isSound(all.kind)) { const s = planSound(doc, { ...all, bits: Number(all.bits) }); return { kind: all.kind, w: 1280, h: 720, bad: new Set(), ...s, count: Math.max(1, Math.round(s.seconds ?? 1)) }; }
	const me = settings(doc)[all.kind], flat = app.isFlat(doc), size = sizeOf(doc), ground = groundOf(doc), { comp } = doc, whole = (s) => /^\d{1,5}$/.test(s.trim()) ? Number(s) : NaN;
	const [w, h] = size === "own" ? [whole(me.w), whole(me.h)] : size === "stage" ? stageSize(doc) : size[0] === "x" ? timesSize(doc, Number(size.slice(1))) : size.split("x").map(Number), fps = all.kind === "easel" ? EASEL.fps : me.rate === "own" ? comp.fps : Number(me.rate), bad = new Set();
	const pixel = isPixel(doc), least = pixel && !isVideo(all.kind) ? 1 : 16, good = (n) => n >= least && n <= MOST;
	if (!good(w)) bad.add("w"); if (!good(h)) bad.add("h");
	if (bad.size) return { bad, why: `Width and height are whole numbers from ${least} to ${MOST}.` };
	if (pixel && (w < doc.stage.width || h < doc.stage.height)) return { bad: new Set([w < doc.stage.width ? "w" : "", h < doc.stage.height ? "h" : ""]), why: `Pixel art can't be made smaller than its stage: ${doc.stage.width} × ${doc.stage.height} at least.` };
	if (isVideo(all.kind) && (w % 2 || h % 2)) return { bad: new Set([w % 2 ? "w" : "", h % 2 ? "h" : ""]), why: "A video needs an even width and height." };
	const times = shots.timesOf(comp, all.part, fps), asked = all.columns.trim(), columns = asked === "" ? null : whole(asked);
	const out = { kind: all.kind, w, h, fps, ...times, view, columns, background: ground === "none" ? null : ground === "own" ? all.colour : flat ? doc.stage.background : window.Look.css("--v3-bg"), grid: all.grid, shadow: all.shadow, sound: isVideo(all.kind) && all.sound, bad };
	if (all.kind === "easel") {
		const sw = EASEL.columns * w, sh = Math.ceil(times.count / EASEL.columns) * h; if (sw > SHEET.side || sh > SHEET.side || sw * sh > SHEET.all) return { bad, why: `The sheet would be ${sw} × ${sh}, which is too large. Pick a shorter work area.` };
		return { ...out, colors: doc.stage.colors, says: `${say(times.count, "picture")} at 12 a second: a sheet, its .json and a GIF` };
	}
	if (all.kind !== "sheet") return { ...out, says: `${say(times.count, "picture")}, ${tidy(times.count / fps)} s` };
	if (columns !== null && !(columns >= 1)) return { bad: new Set(["columns"]), why: "Columns is a whole number from 1, or empty: then the sheet is about square." };
	const { across, down } = gridOf(times.count, columns), sw = across * w, sh = down * h;
	if (sw > SHEET.side || sh > SHEET.side || sw * sh > SHEET.all) return { bad, why: `The sheet would be ${sw} × ${sh}, which is too large. Pick a smaller size or a lower frame rate.` };
	return { ...out, says: `${say(times.count, "picture")}, ${across} across and ${down} down: ${sw} × ${sh}` };
}

const eyesOf = (doc) => [...app.camScene(doc) ? ["camera"] : [], "now", ...scene(doc) ? [] : ["front", "left", "top", "three-quarter"]];
/** What another shape than the camera's 16:9 does to its picture: the height stays. Null where it is seen whole, or not through the camera. */
const shapeSays = (v, { w, h }) => { const off = w / h - 16 / 9; return !(v === "camera" || v === "now" && app.camera.source() === "layer") || Math.abs(off) < .02 ? null : off < 0 ? "This size is narrower than the camera's 16:9 frame, so the left and right sides of its picture are cut off." : "This size is wider than the camera's 16:9 frame, so it shows more at the left and right sides."; };
const eyeOf = (doc) => { const eyes = eyesOf(doc), want = all.view ?? eyes[0]; return eyes.includes(want) ? want : eyes[0]; };
const fits = (doc, kind) => isSound(kind) ? hasSound(doc) : kind === "easel" ? isPixel(doc) : kind !== "roblox" || !scene(doc);
/** The formats offered for this file, in order: an animation is mostly made for Roblox, so that comes first. A scene has it too, to say why it can't be. */
const formats = (doc) => { const list = Object.keys(KINDS).filter((k) => k === "roblox" ? !app.isFlat(doc) : fits(doc, k)); return scene(doc) ? list : ["roblox", ...list.filter((k) => k !== "roblox")]; };
/** The one the window opens with. One that doesn't fit this file isn't forgotten by that. */
const formatOf = (doc) => { const k = kinds[sortOf(doc)]; return k !== undefined && fits(doc, k) ? k : formats(doc)[0]; };

// --- what is kept: the window's settings over a restart, and each file's last export (the main process keeps both; where it went never comes here) ---
const TEXT = { size: /^(own|stage|x\d{1,2}|\d{2,4}x\d{2,4})$/, w: /^.{0,8}$/, h: /^.{0,8}$/, rate: /^(own|60|30|24|12)$/, back: /^(app|own|none)$/ };
const OURS = { kind: (v) => Object.hasOwn(KINDS, v), view: (v) => v === null || Object.hasOwn(VIEWS, v), part: (v) => v === "work" || v === "all", colour: (v) => /^#[0-9a-f]{6}$/i.test(v), grid: (v) => typeof v === "boolean", shadow: (v) => typeof v === "boolean", columns: (v) => /^.{0,8}$/.test(v), priority: (v) => PRIORITIES.some(([name]) => name === v), parts: (v) => Object.hasOwn(PARTS, v), sound: (v) => typeof v === "boolean", events: (v) => typeof v === "boolean", bits: (v) => Object.hasOwn(BITS, v), tail: (v) => typeof v === "boolean" };
/** Takes over what is a setting and in its form; whatever else is in there is left alone. */
const putOurs = (o) => { for (const [k, ok] of Object.entries(OURS)) if (o && Object.hasOwn(o, k) && (typeof o[k] === "string" || typeof o[k] === "boolean" || k === "view" && o[k] === null) && ok(o[k])) all[k] = o[k]; };
const putKind = (me, o) => { for (const [k, form] of Object.entries(TEXT)) if (o && (typeof o[k] === "string" && form.test(o[k]) || k === "size" && o[k] === null && "size" in o)) me[k] = o[k]; };
const STORES = { space: inSpace, flat: inFlat, pixels: inPixels }, whole = () => structuredClone({ all, kinds, ...STORES });
/** Up to 1.7.0 there was one format for all kinds of file: then that one counts for each. */
const putWhole = (o) => { putOurs(o?.all); for (const n of SORTS) { const k = o?.kinds ? o.kinds[n] : o?.all?.kind; if (typeof k === "string" && OURS.kind(k)) kinds[n] = k; } for (const [n, s] of Object.entries(STORES)) for (const k of Object.keys(KINDS)) putKind(s[k], o?.[n]?.[k]); if (inSpace[all.kind].size === null) inSpace[all.kind].size = first(all.kind).size; };
let loaded = null; const load = () => loaded ??= window.results.settings().then(putWhole, (e) => console.warn("export settings:", e.message));
/** `kind`: the format to keep as the last one, when the window was opened with another from outside. */
const keep = (kind = all.kind) => window.results.keep({ ...whole(), all: { ...all, kind } }).catch((e) => console.warn("export settings:", e.message));
/** One export's settings, for the next time. */
const picked = (doc) => structuredClone({ ...all, view: eyeOf(doc), mine: settings(doc)[all.kind] });
const sourceOf = (tab) => ({ path: tab.path, tab: tab.id });

/** Asks what to make. Gives the plan, or null. `given`: the format to begin with; what is picked then is not remembered, so that the next export from the menu begins where the last one from there left off. */
function choose(store, lost, given) {
	const doc = store.doc, scene = app.isScene(doc), flat = app.isFlat(doc), mine = settings(doc), eyes = eyesOf(doc);
	const back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = "export"; box.append(make("h2", "", TITLE));
	const pic = make("canvas", "export-pic"); pic.setAttribute("role", "img"); pic.setAttribute("aria-label", "How it will look"); box.append(pic);
	const row = (label, ...inside) => { const r = make("div", "row"), l = make("label", "lbl", label); r.append(l, ...inside); box.append(r); if (inside[0].matches("input,select")) { inside[0].id = `export-${inside[0].dataset["export"]}`; l.htmlFor = inside[0].id; } return r; };
	const pick = (key) => { const s = make("select", "view-select"); s.dataset["export"] = key; return s; }, field = (key, name) => { const i = make("input", "txt"); i.type = "text"; i.dataset["export"] = key; if (name) i.setAttribute("aria-label", name); return i; };
	const tick = (key, text) => { const l = make("label", "export-tick"), i = make("input"); i.type = "checkbox"; i.dataset["export"] = key; i.checked = all[key]; l.append(i, text); i.addEventListener("change", () => { all[key] = i.checked; read(); }); return l; };
	const use = (k) => { all.kind = k; if (!given) kinds[sortOf(doc)] = k; };
	all.kind = given ?? formatOf(doc); const kind = pick("kind"), size = pick("size"), w = field("w", "Width"), h = field("h", "Height"), rate = pick("rate"), view = pick("view"), part = pick("part"), columns = field("columns"), ground = pick("back"), colour = make("input", "colour");
	colour.type = "color"; colour.dataset["export"] = "colour"; colour.title = "Colour"; colour.value = all.colour; columns.placeholder = "Automatic"; columns.value = all.columns;
	const priority = pick("priority"), limbs = pick("parts"); row("Format", kind); const orders = row("Priority", priority), limb = row("Body Parts", limbs), views = row("View", view); const sizes = row("Size", size), own = row("Width, Height", w, make("span", "", "×"), h); const rates = row("Frame Rate", rate), parts = row("Frames", part), cols = row("Columns", columns), loop = make("input"); loop.type = "checkbox"; loop.dataset["export"] = "loop"; loop.checked = doc.comp.loop; loop.title = "The same as Loop in the Composition Settings, which changes with it when you export"; const loops = row("Loop", loop);
	const backs = row("Background", ground, colour), shows = row("Show", tick("shadow", "Shadow"), tick("grid", "Grid"));
	const heard = hasSound(doc), bits = pick("bits"), depth = row("Quality", bits), tails = row("At the End", tick("tail", "Let the Sound Ring Out")), withSound = row("Sound", tick("sound", "With the Sound")), events = row("Sounds", tick("events", "An Event for Each Sound"));
	options(bits, Object.entries(BITS), all.bits);
	const hint = make("div", "hint export-says"); hint.setAttribute("role", "status"); const steps = make("div", "hint export-steps"); steps.append(...STEPS.split("\n").map((line) => make("p", "", line))); steps.dataset["export"] = "steps"; box.append(hint, steps);
	const { comp } = doc, n = Math.round(comp.length * comp.fps), [a, b] = comp.workArea.map((t) => Math.round(t * comp.fps));
	options(kind, formats(doc).map((k) => [k, KINDS[k]]), all.kind);
	const eye = { value: options(view, eyes.map((v) => [v, VIEWS[v]]), all.view ?? eyes[0]) };
	const cut = a > 0 || b < n; parts.hidden = !cut; options(part, [["work", `Work Area (${a} to ${b})`], ["all", `All (0 to ${n})`]], cut ? all.part : "work");
	options(priority, PRIORITIES.map(([name]) => [name, name]), all.priority); options(limbs, Object.entries(PARTS), all.parts);
	/** The fields that differ from one kind of file to the next. */
	const fill = () => {
		const me = mine[all.kind], list = isPixel(doc) ? TIMES.filter((t) => timesSize(doc, t).every((v) => v <= MOST)).map((t) => [`x${t}`, `${timesSize(doc, t).join(" × ")}${t === 1 ? " (the Stage)" : ` (${t} Times)`}`]) : [...flat ? [["stage", `${stageSize(doc).join(" × ")} (the Stage)`]] : [], ...all.kind === "sheet" ? CELLS : SIZES];
		const shown = options(size, [...list, ["own", "Other Size"]], flat ? sizeOf(doc) : me.size); if (!flat) me.size = shown; w.value = me.w; h.value = me.h;
		me.rate = options(rate, [["own", `${tidy(comp.fps)} (as in the ${flat ? "project" : scene ? "scene" : "animation"})`], ...RATES.filter((r) => r !== comp.fps).map((r) => [String(r), String(r)])], me.rate);
		const picked = options(ground, grounds(doc), groundOf(doc)); if (!flat) me.back = picked;
	};
	let now = null, waiting = 0;
	const draw = () => {
		waiting = 0; if (!box.isConnected || !now?.at) return;
		const room = [512, 200], fit = Math.min(room[0] / now.w, room[1] / now.h), k = Math.min(2, window.devicePixelRatio), cw = Math.max(1, Math.round(now.w * fit)), ch = Math.max(1, Math.round(now.h * fit));
		Object.assign(pic.style, { width: `${cw}px`, height: `${ch}px` }); pic.width = Math.round(cw * k); pic.height = Math.round(ch * k); pic.classList.toggle("clear", now.background === null);
		const t = Math.min(now.at(now.count - 1), Math.max(now.at(0), store.time));
		pic.getContext("2d").drawImage(shots.camera(shots.subject(now.kind === "roblox" && !scene ? { ...doc, weapon: null } : doc), { ...now, w: pic.width, h: pic.height })(t), 0, 0);
	};
	/** For Roblox the keys are worked out while the window is open; the newest wish wins, the others stop. */
	let wish = 0; const worked = new Map();
	const work = async () => {
		const key = `${all.part} ${all.parts} ${all.events}`, mine = ++wish, tell = (o) => { now = { ...now, why: undefined, ...o, priority: PRIORITIES.find(([name]) => name === all.priority)[1] }; hint.textContent = now.why ?? now.says; go.disabled = !!now.why || !now.result; steps.hidden = !!now.why; };
		if (!worked.has(key)) {
			tell({ says: "Working out the keys…" });
			try { worked.set(key, await prepare(doc, { part: all.part, parts: all.parts, sounds: all.events }, (done) => { if (mine !== wish) throw new Stopped(); hint.textContent = `Working out the keys… ${Math.floor(100 * done)} %`; })); } catch (e) { if (e instanceof Stopped) return; console.error(e); worked.set(key, { why: `The keys could not be worked out: ${e.message}` }); }
			if (mine !== wish) return;
		}
		tell(worked.get(key));
	};
	/** How long a WAV rings on is listened to while the window is open, once for each part of it. */
	const rung = new Map(), listen = async () => {
		const p = now, key = `${all.kind} ${all.part}`, mine = wish, stop = () => { if (mine !== wish) throw new Stopped(); };
		try { if (!rung.has(key)) { const { audio } = await soundsReady(doc, stop); rung.set(key, await ringing(doc, p, audio, stop)); } } catch (e) { if (e instanceof Stopped) return; throw e; }
		if (mine !== wish) return; for (const [i, n] of rung.get(key).entries()) p.wavs[i].end = n; p.says = hint.textContent = wavSays(p);
	};
	const able = new Map();
	const read = () => {
		const forEasel = all.kind === "easel", forRoblox = all.kind === "roblox", forSound = isSound(all.kind), set = forEasel || forRoblox || forSound; sizes.hidden = rates.hidden = backs.hidden = set; own.hidden = size.value !== "own" || set; orders.hidden = limb.hidden = loops.hidden = !forRoblox || scene; pic.hidden = forRoblox && scene || forSound; steps.hidden = !forRoblox; views.hidden = shows.hidden = flat || forRoblox || forSound; parts.hidden = !cut || all.kind === "credits"; depth.hidden = tails.hidden = !isWav(all.kind); withSound.hidden = !heard || !isVideo(all.kind); events.hidden = !heard || !forRoblox || scene; cols.hidden = all.kind !== "sheet"; colour.hidden = ground.value !== "own";
		now = plan(doc, eye.value);
		// whether this PC can write a video's sound is tried once, beside the open window
		if (!now.why && !withSound.hidden && all.sound) { const can = able.get(all.kind); if (can === undefined) { const asked = all.kind; able.set(asked, null); void canSound(asked).then((yes) => { able.set(asked, yes); if (box.isConnected) read(); }); } else if (can === false) now = { ...now, why: noSound(all.kind) }; }
		w.classList.toggle("bad", now.bad.has("w")); h.classList.toggle("bad", now.bad.has("h")); columns.classList.toggle("bad", now.bad.has("columns"));
		wish++; if (forRoblox) void work(); else hint.textContent = [now.why ?? now.says, ...now.why || forSound ? [] : [...set || flat ? [] : [shapeSays(eye.value, now)].filter(Boolean), ...lost]].join("\n"); if (!forRoblox) go.disabled = !!now.why; if (now.wavs && now.tail && !now.why) void listen();
		waiting ||= requestAnimationFrame(draw);
	};
	const buttons = make("div", "row buttons"), go = make("button", "btn", "Export…"), no = make("button", "btn", "Cancel"); go.dataset["export"] = "go"; no.dataset["export"] = "cancel"; buttons.append(go, no); box.append(buttons);
	const on = (n, what, put) => n.addEventListener(what, () => { put(); read(); });
	on(kind, "change", () => { use(kind.value); fill(); }); on(view, "change", () => { all.view = eye.value = view.value; }); on(part, "change", () => { all.part = part.value; });
	on(bits, "change", () => { all.bits = bits.value; });
	on(priority, "change", () => { all.priority = priority.value; }); on(limbs, "change", () => { all.parts = limbs.value; });
	on(size, "change", () => { const me = mine[all.kind]; if (size.value === "own" && me.size !== "own") [w.value, h.value] = [me.w, me.h] = sizeOf(doc) === "stage" ? stageSize(doc).map(String) : sizeOf(doc)[0] === "x" ? timesSize(doc, Number(sizeOf(doc).slice(1))).map(String) : sizeOf(doc).split("x"); me.size = size.value; });
	on(rate, "change", () => { mine[all.kind].rate = rate.value; }); on(ground, "change", () => { mine[all.kind].back = ground.value; }); on(colour, "input", () => { all.colour = colour.value; });
	on(w, "input", () => { mine[all.kind].w = w.value; }); on(h, "input", () => { mine[all.kind].h = h.value; }); on(columns, "input", () => { all.columns = columns.value; });
	fill();
	return new Promise((resolve) => {
		const done = (v) => { wish++; back.remove(); resolve(v); }, start = () => { if (go.disabled) return; use(all.kind); done({ ...now, loop: loop.checked }); };
		go.addEventListener("click", start); no.addEventListener("click", () => done(null));
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && e.target !== no && !e.target.matches("select")) { e.preventDefault(); start(); } else if (e.key === "Escape") done(null); });
		back.append(box); read(); document.body.append(back); kind.focus();
	});
}

/** The window while it runs. `stopped()` tells whether the owner wants it to end. */
function progress(name, count, one = "Picture") {
	const back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = "exporting"; box.append(make("h2", "", `Exporting ${name}`));
	const bar = make("div", "meter"), fill = make("i"), text = make("div", "hint export-says", "Getting ready…"), buttons = make("div", "row buttons"), stop = make("button", "btn", "Stop");
	bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", "Progress"); bar.append(fill); stop.dataset["export"] = "stop"; buttons.append(stop); box.append(bar, text, buttons);
	let off = false, asking = false, began = 0, t0 = 0;
	stop.addEventListener("click", () => { off = true; });
	box.addEventListener("keydown", async (e) => {
		e.stopPropagation(); if (e.key !== "Escape" || asking) return;
		// Escape and a press beside the window come easily by accident; the Stop button does not
		asking = true; const v = await app.showMessage("Stop the export?", "Nothing of it is kept then.", ["Stop", "Cancel"], 1); asking = false; if (v === "Stop") off = true;
	});
	back.append(box); document.body.append(back); stop.focus();
	return {
		stopped: () => off, close: () => back.remove(),
		step(n) {
			const now = performance.now(); if (n <= began) { began = n; t0 = now; } else if (n === 1) t0 = now; began = n;
			const left = n > 9 ? (now - t0) / (n - 1) * (count - n) / 1000 : NaN;
			fill.style.setProperty("--p", `${(100 * n / count).toFixed(1)}%`); bar.setAttribute("aria-valuenow", String(Math.round(100 * n / count)));
			text.textContent = n === count ? "Finishing the file…" : `${one} ${n} of ${count}${left > 1 ? left > 90 ? `, about ${Math.round(left / 60)} min left` : `, about ${Math.round(left)} s left` : ""}`;
		}
	};
}

/** `again`: what the main process gave to repeat an export; then it ends with a line in the timeline instead of a window, unless something went differently. */
async function run(doc, p, tab, again = null, lost = []) {
	const got = again ?? await window.results.begin(p.kind, p.name ?? doc.meta.name, p.name ? { path: null, tab: -1 } : sourceOf(tab), picked(doc)); if (!got) return;
	const { id } = got, roblox = p.kind === "roblox", sounds = isSound(p.kind), bar = progress(got.name, roblox ? p.result.times.length : p.count, roblox ? "Key" : sounds ? "Second" : "Picture"); let end = null, wrong = null, edge = 0, missing = []; wasCut();
	const check = () => { if (bar.stopped()) throw new Stopped(); };
	app.viewport.rest(true);
	try {
		if (!roblox && !sounds) await shots.ready(doc); check();
		// a sound that is missing is named afterwards; the rest is exported
		const heard = isWav(p.kind) || p.sound && hasSound(doc) ? await soundsReady(doc, check) : null; if (heard) missing = heard.lost;
		const job = { ...p, sound: heard && !sounds ? videoSound(doc, heard.audio, { from: p.at(0), count: p.count, fps: p.fps }) : null, shoot: roblox || sounds ? null : shots.camera(shots.subject(doc), p), check, step: bar.step, send: (b, at) => window.results.write(id, b, at), picture: (b) => window.results.picture(id, b), again: () => window.results.again(id), name: got.name, file: (which, b) => window.results.file(id, which, b) };
		if (roblox) await save(doc, p, job.send, (n) => { bar.step(n); check(); }); else if (sounds) await writeSounds(doc, p, { audio: heard?.audio, check, step: (n) => bar.step(Math.min(n, p.count)), send: job.send, sound: (name, b, at) => window.results.sound(id, name, b, at) }).then(() => { if (p.wavs) p.says = wavSays(p); }); else if (p.kind === "easel") ({ edge } = await easel(job)); else await (p.kind === "series" ? series(job) : p.kind === "sheet" ? sheet(job) : video(p.kind, job)); check();
		end = await window.results.end(id);
	} catch (e) { await window.results.stop(id).catch((x) => console.warn("export:", x.message)); if (!(e instanceof Stopped)) wrong = e; } finally { app.viewport.rest(false); shots.tidy(); bar.close(); }
	if (wrong) { if (wrong.message !== "This export was stopped.") await app.showMessage("The export did not work", wrong.message); return; }
	if (!end) { app.timeline.notice("The export was stopped"); return; }
	const cut = wasCut();
	if (again && !cut && !edge && !lost.length && !missing.length) { app.timeline.notice(`Exported ${end.name} again${roblox ? "" : `: ${p.says}`}, in ${end.folder}`, 8000, () => void window.results.show(), "Show in Folder", "Show in Folder"); return; }
	const text = [cut ? "A frame of this project holds more than Armature can draw, so a part of it is left out." : "", edge ? `In ${say(edge, "picture")} something touches the edge of the stage. Easel's own check wants the edge free.` : "", roblox ? "" : `${p.says}${p.kind === "sheet" || sounds ? "" : `, ${p.w} × ${p.h}`}`, ...missing, `In ${end.folder}`, end.other ? `The name you picked was taken or in use, so it is called ${end.name}.` : "", ...again && !sounds ? lost : [], roblox ? `\n${STEPS}` : ""].filter(Boolean).join("\n");
	if (await app.showMessage(`Exported ${end.name}`, text, ["Show in Folder", "Close"], 1) === "Show in Folder") await window.results.show();
}

let busy = false;
/** Claude's exports use the same stage and the same place in the main program, so never both at once. */
window.sounds.onClaude((q) => answerClaude(q, async (work) => {
	if (busy || document.querySelector("[data-dialog=\"export\"], [data-dialog=\"exporting\"]")) throw new Error("the owner is exporting something in the app; try again when that is done");
	busy = "claude"; try { return await work(); } finally { busy = false; }
}));
/** One export at a time; the project's pictures stay in memory while it lasts. */
async function alone(work) {
	if (busy === "claude") { app.timeline.notice("Claude is exporting something just now. Try again when it is done."); return; }
	if (busy || document.querySelector(".modal")) return;
	busy = true; let letGo = null;
	try {
		const tab = app.tabs.active(), doc = tab.store.doc;
		if (window.__animator.commands.playing()) app.store.setTime(app.store.time); // whatever moves the time stops playing
		letGo = holdPictures(doc); await load(); await work(tab, doc, await shots.ready(doc));
	} catch (e) { await app.showMessage(TITLE, e.message); } finally { busy = false; letGo?.(); }
}
async function ask(tab, _, lost, given) {
	const before = all.kind; try { await asked(tab, lost, given, before); } finally { if (given) all.kind = before; }
}
async function asked(tab, lost, given, before) {
	const doc = tab.store.doc, p = await choose(tab.store, lost, given); void keep(given ? before : undefined); if (!p) { shots.tidy(); return; }
	if (p.kind !== "roblox" || p.loop === doc.comp.loop) return run(doc, p, tab);
	// the switch is the animation's own Loop: one step to undo, and the file is written with it
	const looped = (d) => ({ ...d, comp: { ...d.comp, loop: p.loop } }); tab.store.apply(looped, p.loop ? "turn loop on" : "turn loop off"); await run(looped(doc), p, tab);
}
export const exportResult = () => alone((tab, doc, lost) => ask(tab, doc, lost));
/** Export… in the Sound view: the same window, at WAV. */
export const exportSound = () => alone((tab, doc, lost) => ask(tab, doc, lost, "wav"));
/** From the Sound view: one track, or some clips, as WAV without the window, with the quality picked there last. Export Again goes on repeating what the window made. */
const apart = (kind, part, mine) => alone(async (tab, doc) => {
	const p = planSound(doc, { kind, part, bits: Number(all.bits), tail: all.tail }), wavs = (p.wavs ?? []).filter(mine); if (p.why || !wavs.length) { await app.showMessage(TITLE, kind === "tracks" ? "Nothing is heard on this track in the work area." : "These clips are not heard, so there is nothing to export."); return; }
	const seconds = wavs.reduce((n, w) => n + w.to - w.from, 0) / 48000, one = wavs.length === 1; await run(doc, { ...p, kind: one ? "wav" : kind, wavs, short: true, w: 0, h: 0, name: one ? wavs[0].name : doc.meta.name, count: Math.max(1, Math.round(seconds)) }, tab);
});
export const exportTrack = (id) => apart("tracks", "work", (w) => w.only.track === id), exportClips = (ids) => { const some = new Set(ids); return apart("clips", "all", (w) => some.has(w.only.clip)); };

/** Ctrl+Shift+E: what this file was exported as last, once more, without the window. The window comes when there was nothing yet, or when it can't be done that way now. */
export const exportAgain = () => alone(async (tab, doc, lost) => {
	const last = await window.results.last(sourceOf(tab)); if (!last) return ask(tab, doc, lost);
	/** Puts settings in place and gives what was there. */
	const swap = (o) => { const was = whole(); for (const n of SORTS) kinds[n] = o.kinds[n]; for (const [n, s] of Object.entries(STORES)) Object.assign(s, structuredClone(o[n])); Object.assign(all, o.all); return was; };
	const was = whole(); let p = null, why = null;
	if (!Object.hasOwn(KINDS, last.kind) || !fits(doc, last.kind)) why = "This file can't be exported the way it was last time any more.";
	else {
		const me = settings(doc)[last.kind]; if (!app.isFlat(doc)) me.size = first(last.kind).size;
		putOurs(last.set); kinds[sortOf(doc)] = all.kind = last.kind; putKind(me, last.set?.mine);
		if (!sizeFits(doc)) { me.size = app.isFlat(doc) ? null : first(all.kind).size; why = "The size of the last time doesn't fit this file any more."; } else { p = plan(doc, eyeOf(doc)); why = p.why ?? null; }
	}
	const theirs = swap(was); // the window keeps its own settings, unless it opens because of this export
	const instead = async (reason) => { await app.showMessage("Export Again", `${reason}\nThe export window opens now, with the settings of the last time.`); const given = isSound(last.kind) && fits(doc, last.kind) ? last.kind : undefined; swap(given ? { ...theirs, kinds: was.kinds, all: { ...theirs.all, kind: was.all.kind } } : theirs); return ask(tab, doc, lost, given); }; // a sound may come from the Sound view, which leaves the remembered format alone
	if (why) return instead(why);
	if (p.kind === "roblox") {
		const { part, parts, priority, events } = theirs.all; app.timeline.notice("Working out the keys…");
		let keys; try { keys = await prepare(doc, { part, parts, sounds: events }, () => { }); } finally { app.timeline.notice(null); }
		if (keys.why || !keys.result) return instead(keys.why ?? "The keys could not be worked out.");
		p = { ...p, ...keys, priority: PRIORITIES.find(([name]) => name === priority)[1] };
	}
	const got = await window.results.repeat(doc.meta.name, sourceOf(tab)); if (got?.gone) return instead(got.gone);
	if (got) await run(doc, p, tab, got, lost); else shots.tidy();
});
/** A size from the list this file has now, or its own. */
function sizeFits(doc) {
	const { size } = settings(doc)[all.kind]; if (isSound(all.kind) || all.kind === "roblox" || all.kind === "easel" || size === "own" || size === null && app.isFlat(doc)) return true;
	if (isPixel(doc)) return TIMES.some((t) => `x${t}` === size && timesSize(doc, t).every((v) => v <= MOST));
	return size === "stage" ? app.isFlat(doc) : (all.kind === "sheet" ? CELLS : SIZES).some(([v]) => v === size);
}
