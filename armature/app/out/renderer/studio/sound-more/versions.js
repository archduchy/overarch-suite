// The page "Versions" (docs/180-versions.md): from the chosen clips of one sound many that belong together and are never the same. They are heard one after the other, kept or thrown away, and go out as files, as clips or to Roblox Studio.
// What is set here is a recipe (shared/sound-more/versions.mjs) that lasts as long as its document is open; the document itself changes with Make Clips alone, one step to undo.
import { app } from "../app.js";
import { RATE, soundOf } from "../../../shared/sound.mjs";
import { mixdown } from "../../../shared/sound-engine.mjs";
import { writeWav } from "../../../shared/sound-wav.mjs";
import { namer } from "../../../shared/sound-out.mjs";
import { AMOUNTS, MOST, LINKS, chance, newSet, withCount, withLayer, again, fresh, marked, chosenOf, alike, wordsOf, missing, takeOf, nameOf, bagOf } from "../../../shared/sound-more/versions.mjs";
import { placeVersions } from "../../../shared/sound-more/versions-edit.mjs";
import { el, button, iconButton, setIcon, press, select, fill, nameField, withFoot } from "../sound-fx-panel.js";
import { soundsReady } from "../sound-export.js";
import { openSetToRoblox } from "../sound-to-roblox.js";

/** [what, name, unit, step, decimals, tip] */
const FIELDS = [
	["pitch", "Pitch", " st", .05, 1, "Each version is up to this many half tones higher or lower. 1 is what most footsteps and punches bear"], ["volume", "Volume", " dB", .05, 1, "Each version is up to this much louder or quieter"],
	["start", "Timing", " ms", .5, 0, "Each layer comes up to this much early or late, so the layers never meet in quite the same way"], ["tone", "Filter", " oct", .02, 1, "Each version is a little darker or thinner, by a filter that moves up to this many octaves"],
	["leave", "Leave Out", " %", .5, 0, "In this many of a hundred versions a layer is left out. One is always heard"]
];
const GAP = .3, breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
class Stopped extends Error { }

function create(host, hub) {
	const states = new WeakMap(), state = () => { const t = app.tabs.active(); let s = states.get(t); if (!s) states.set(t, s = { set: null, layer: null, pattern: "{name}_{n}", kept: { ids: new Map(), settings: {} } }); return s; };
	let shown = false, turn = 0, now = null, busy = null, heard = { sound: null, layers: null, by: new Map() };
	const clipOf = (id) => hub.sound().clips.find((c) => c.id === id), nameOfClip = (c) => !c ? "gone" : c.name || (c.file ? hub.sound().files.find((f) => f.id === c.file)?.name : hub.sound().patterns.find((p) => p.id === c.pattern)?.name) || "Sound";
	const layerNames = (set) => set.layers.map((l) => nameOfClip(clipOf(l.clip))), title = (set) => layerNames(set).find((n) => n !== "gone") ?? "Sound", put = (set, s = state()) => { if (set !== s.set) { s.set = set; draw(); } };

	// ---- what is seen
	const take = button("btn sp-small", "Use Chosen Clips", "Make versions of the clips that are chosen on the timeline: all layers of one sound", () => {
		const s = state(), r = newSet(hub.sound(), [...hub.selection], { seed: Math.floor(chance(0, app.tabs.active().id, ...[...hub.selection].sort()) * 2 ** 32), count: s.set?.takes.length ?? 6 }); if (r.why) { hub.notice(r.why); return; } s.layer = null; quiet(); put(r.set);
	}), from = el("span", "sp-title vr-from"), head = el("div", "sp-head"); head.append(from, take);
	const hint = el("p", "sp-hint"), body = el("div", "sp-body");
	/** A number of the recipe. While it is dragged everything is worked out from where the drag began, and it stays with the file it began in, whichever is in front at the end. */
	const field = ([, label, suffix, step, decimals, tip], o) => {
		let held = null; const here = () => { const s = state(); return { s, set: s.set }; }, to = (at, v) => put(o.edit(at.set, v, at.s), at.s), n = app.numberField({ value: 0, step, decimals, suffix, min: o.min ?? 0, max: o.max, rest: () => o.rest, onScrubStart: () => { held = here(); }, onScrubEnd: () => { held = null; }, onScrubCancel: () => { if (held) put(held.set, held.s); held = null; }, onChange: (v) => to(held ?? here(), v), onEditStart: () => { const was = here(); return (v) => to(was, v); } });
		n.el.title = tip; n.el.setAttribute("aria-label", label); const box = el("div", "sp-field vr-field"); box.append(el("span", "sp-label", label), n.el); box.title = tip; return { box, n };
	};
	const count = field([null, "How Many", "", .1, 0, `How many versions: 1 to ${MOST}. Fewer takes those away first that you threw away, kept ones last`], { min: 1, max: MOST, rest: 6, edit: (set, v) => withCount(set, v) });
	const which = select("Which layer the amounts below are for", [["", "All Layers"]], (v) => { state().layer = v === "" ? null : Number(v); draw(); }), whichBox = el("div", "sp-field vr-field"); whichBox.append(el("span", "sp-label", "Change"), which);
	const amounts = FIELDS.map((f) => [f[0], field(f, { max: AMOUNTS[f[0]][0], rest: AMOUNTS[f[0]][1], edit: (set, v, s) => withLayer(set, s.layer, { [f[0]]: v }) })]);
	const lock = button("btn sp-small", "Lock", "This layer stays as it is in every version", () => { const s = state(); put(withLayer(s.set, s.layer, { lock: !s.set.layers[s.layer].lock })); }), link = select("Layers with the same letter change together: both higher, both later", [["", "Moves Alone"], ...LINKS.map((l) => [l, `Moves with ${l}`])], (v) => { const s = state(); put(withLayer(s.set, s.layer, { link: v || null })); });
	const other = button("btn sp-small", "Other Sounds…", "Sounds that may take this layer's place, such as a few different hits", (e, b) => {
		const s = state(), own = clipOf(s.set.layers[s.layer].clip)?.file, files = hub.sound().files.filter((f) => f.id !== own); if (!files.length) { hub.notice("There is no other sound in this project yet. Bring one in first."); return; }
		window.Suite.menu(b, files.slice(0, 60).map((f) => { const pool = s.set.layers[s.layer].pool, on = pool.includes(f.id); return { text: f.name, on, run: () => put(withLayer(s.set, s.layer, { pool: on ? pool.filter((x) => x !== f.id) : [...pool, f.id] })) }; }));
	}), one = el("div", "sp-acts"); one.append(lock, link, other);
	const values = el("div", "vr-values"); values.append(count.box, whichBox, ...amounts.map(([, f]) => f.box));
	const all = button("btn sp-small", "Play All", "Hear them one after the other", () => now !== null ? quiet() : void play(chosenOf(state().set))), shuffled = button("btn sp-small", "Play Shuffled", "Hear them as the game will play them: in a random order, all once before any comes again", () => {
		const set = state().set, l = chosenOf(set); let n = 0; const next = bagOf(l.length, (a, b) => a + Math.floor(chance(set.seed, "bag", turn, n++) * (b - a + 1))); void play(Array.from({ length: Math.min(24, Math.max(2, 2 * l.length)) }, () => l[next() - 1]));
	}), anew = button("btn sp-small", "New Ones", "Make all of them again, but for those you kept", () => { quiet(); put(fresh(state().set)); }), acts = el("div", "sp-acts"); acts.append(all, shuffled, anew);
	const list = el("div", "vr-list"); list.setAttribute("role", "list"); const rows = [];
	const pattern = nameField("How they are called. {n} is the number, {nn} the number with a zero before it, {name} the sound's name", (v) => { state().pattern = v; draw(); }, "vr-pattern"), sample = el("span", "sp-hint vr-sample"), named = el("div", "sp-field"); named.append(el("span", "sp-label", "Names"), pattern.el);
	const files = button("btn sp-small", "Make Files…", "Save each version as a WAV, all in one folder", () => void makeFiles()), clips = button("btn sp-small", "Make Clips", "Put them on the timeline behind everything else on their tracks, layer by layer. One step to undo", makeClips), roblox = button("btn sp-small", "Versions to Roblox Studio…", "Brings all versions into Roblox Studio as one folder, with a small script that plays them in turn", () => void toRoblox()), out = el("div", "sp-acts"); out.append(files, clips, roblox);
	const says = el("p", "sp-hint vr-says"); says.setAttribute("role", "status"); body.append(values, one, acts, list, named, sample); const [, low] = withFoot(host, [head, hint, body], [says, out]); host.classList.add("vr-page");

	const row = (i) => {
		const r = el("div", "vr-row"), n = el("span", "vr-n"), words = el("span", "vr-words"), b = { play: iconButton("play", "Play", () => now === i ? quiet() : void play([i])), keep: iconButton("star", "Keep", () => { const s = state().set; put(marked(s, i, s.takes[i].state === "keep" ? "open" : "keep")); }), again: iconButton("refresh", "Make this one again; the others stay", () => { put(again(state().set, i)); void play([i]); }), out: iconButton("x", "Remove", () => { const s = state().set; if (now === i) quiet(); put(marked(s, i, s.takes[i].state === "out" ? "open" : "out")); }) };
		r.setAttribute("role", "listitem"); r.append(b.play, n, words, b.keep, b.again, b.out); list.append(r); return { r, n, words, b };
	};
	function marks() { for (const [i, x] of rows.entries()) { const on = now === i; x.r.classList.toggle("vr-now", on); setIcon(x.b.play, on ? "pause" : "play", on ? "Stop" : `Play version ${i + 1}`); } all.textContent = now === null ? "Play All" : "Stop"; }
	function draw() {
		if (!shown) return; const { set, layer, pattern: p } = state(), can = hub.selection.size > 0; take.disabled = !can || busy !== null; body.hidden = low.hidden = !set; from.textContent = set ? `${title(set)}${set.layers.length > 1 ? ` (${set.layers.length} layers)` : ""}` : "No sound chosen";
		const gone = set && missing(hub.sound(), set); hint.hidden = !!set && !gone; hint.textContent = gone || "Choose all clips of one sound on the timeline, such as the three layers of a punch, then press Use Chosen Clips."; if (!set) { marks(); return; }
		const names = layerNames(set), l = layer === null ? null : set.layers[layer], open = set.layers.filter((x) => !x.lock); fill(which, [["", set.layers.length > 1 ? "All Layers" : "The Sound"], ...set.layers.length > 1 || l ? names.map((n, i) => [String(i), `${i + 1}. ${n}${set.layers[i].lock ? " (locked)" : ""}`]) : []]); which.value = layer === null ? "" : String(layer);
		count.n.set(set.takes.length); for (const [k, f] of amounts) { const of = l ? [l] : open.length ? open : set.layers; f.n.set(of[0][k]); const differs = of.some((x) => x[k] !== of[0][k]); f.n.el.classList.toggle("sp-mixed", differs); if (differs && !f.n.el.querySelector("input")) f.n.el.textContent = "–"; f.box.classList.toggle("sp-off", l ? l.lock : !open.length); }
		one.hidden = !l; if (l) { press(lock, l.lock); lock.textContent = l.lock ? "Locked" : "Lock"; link.value = l.link ?? ""; other.hidden = !clipOf(l.clip)?.file; other.textContent = l.pool.length ? `${l.pool.length} Other Sound${l.pool.length === 1 ? "" : "s"}…` : "Other Sounds…"; }
		while (rows.length < set.takes.length) rows.push(row(rows.length)); while (rows.length > set.takes.length) rows.pop().r.remove(); const same = new Set(alike(set));
		set.takes.forEach((t, i) => { const { r, n, words, b } = rows[i], w = wordsOf(set, i, names); n.textContent = String(i + 1); words.textContent = same.has(i) ? "Like another one" : names.length === 1 ? w.slice(names[0].length + 2) : w.replaceAll("\n", " · "); words.title = same.has(i) ? `There is too little to change for ${set.takes.length} different ones: raise an amount or take fewer.\n${w}` : w; r.dataset.state = t.state; press(b.keep, t.state === "keep"); press(b.out, t.state === "out"); b.out.title = t.state === "out" ? "Put Back" : "Remove"; b.again.disabled = t.state === "out"; });
		const some = chosenOf(set); pattern.set(p); sample.textContent = some.length ? `${called(set, 1)}${some.length > 1 ? `, ${called(set, 2)} …` : ""}` : "Every version is removed."; for (const b of [files, clips, roblox, all, shuffled]) b.disabled = !some.length || busy !== null; shuffled.disabled ||= some.length < 2; anew.disabled = busy !== null || set.takes.every((t) => t.state === "keep");
		if (same.size && !says.textContent) tell(`${same.size === 1 ? "One is" : `${same.size} are`} too much like another one. Raise an amount, or take fewer.`, true); else if (!same.size && says.dataset.auto) tell(""); marks();
	}
	const tell = (text, auto = false) => { says.textContent = text; if (auto) says.dataset.auto = "1"; else delete says.dataset.auto; }, called = (set, n) => nameOf(state().pattern, n, chosenOf(set).length, title(set));
	/** What they are called together: the pattern without its number. */
	const together = (set) => state().pattern.replaceAll("{name}", () => title(set)).replace(/\{n+\}/g, "").replace(/^[\s_.-]+|[\s_.-]+$/g, "") || title(set);

	// ---- what is heard
	/** One version mixed: { channels, frames }. Kept until the document or the recipe changes. */
	async function mixed(i, check) {
		const { set } = state(), sound = hub.sound(), doc = hub.doc(), key = set.takes[i].key; if (heard.sound !== sound || heard.layers !== set.layers) heard = { sound, layers: set.layers, by: new Map() }; const store = heard.by; if (store.has(key)) return store.get(key);
		const t = takeOf(doc, set, i); if (!t) throw new Error(missing(sound, set) ?? "There is nothing to hear in this version."); const { audio, lost } = await soundsReady({ ...doc, sound: t.sound }, check); if (lost.length) throw new Error(lost.join(" ")); check();
		const channels = await mixdown({ sound: soundOf({ sound: t.sound }), fps: doc.comp.fps, audio, from: t.from, to: t.to, tail: t.tail, progress: async () => { await breathe(); check(); return true; } }), a = { channels: ends(channels), frames: 0 }; a.frames = a.channels[0].length; store.set(key, a); return a;
	}
	/** Without the silence that is left when nothing rings any more. */
	const ends = ([l, r]) => { let n = l.length; while (n > 1 && Math.abs(l[n - 1]) < 3e-5 && Math.abs(r[n - 1]) < 3e-5) n--; return [l.slice(0, n), r.slice(0, n)]; };
	function quiet() { turn++; if (now !== null) { now = null; hub.endPreview(); } marks(); }
	async function play(which) {
		quiet(); const mine = turn, check = () => { if (mine !== turn || !shown) throw new Stopped(); };
		try { for (const i of which) { now = i; marks(); const a = await mixed(i, check); check(); hub.preview(a); await new Promise((r) => setTimeout(r, (a.frames / RATE + (which.length > 1 ? GAP : .05)) * 1000)); check(); } } catch (e) { if (!(e instanceof Stopped)) { console.warn(`a version: ${e.message}`); tell(e.message); } } finally { if (mine === turn) { now = null; marks(); } }
	}

	// ---- what comes of them
	/** All that are left, mixed: [{ name, channels }]; null when it was stopped or failed, which is said. */
	async function working(what, run) {
		if (busy) return null; quiet(); const tab = app.tabs.active(), mine = busy = { tab }, check = () => { if (busy !== mine || app.tabs.active() !== tab) throw new Stopped(); }; tell(what); draw();
		try { return await run(check); } catch (e) { if (e instanceof Stopped || e.message === "This export was stopped.") tell("Stopped. Nothing was kept."); else { console.error(e); tell(e.message); } return null; } finally { if (busy === mine) busy = null; draw(); }
	}
	async function everyOne(check) { const { set } = state(), some = chosenOf(set), name = namer(), l = []; for (const [n, i] of some.entries()) { tell(`Mixing ${n + 1} of ${some.length}…`); l.push({ name: name(called(set, n + 1)), channels: (await mixed(i, check)).channels }); await breathe(); check(); } return l; }
	const makeFiles = () => working("Mixing…", async (check) => {
		const made = await everyOne(check), got = await window.results.begin("clips", together(state().set), { path: null, tab: -1 }, {}); if (!got) { tell(""); return; }
		try { for (const m of made) { await window.results.sound(got.id, `${m.name}.wav`, writeWav(m.channels, { bits: 24 }), null); check(); } const end = await window.results.end(got.id); tell(`${made.length} file${made.length === 1 ? " is" : "s are"} in the folder ${end.name} in ${end.folder}.`); says.append(" ", button("btn sp-small", "Show in Folder", "Open it in Explorer", () => void window.results.show())); } catch (e) { await window.results.stop(got.id).catch((x) => console.warn("the half folder:", x.message)); throw e; }
	});
	function makeClips() { const { set, pattern: p } = state(), name = p.replaceAll("{name}", () => title(set)), r = hub.edit((d) => placeVersions(d, set, { name }), "versions"); if (r?.clips?.length) { hub.select(r.clips); tell(`${chosenOf(set).length} versions are on the timeline now, behind everything else on their tracks.`); } }
	const toRoblox = async () => { const s = state(), sounds = await working("Mixing…", everyOne); if (!sounds) return; tell(""); await openSetToRoblox(hub, { name: together(s.set), sounds, kept: s.kept }); };

	for (const ev of ["selection", "doc"]) hub.on(ev, () => draw()); hub.on("tab", () => { quiet(); tell(""); draw(); });
	return { show(yes) { shown = yes; if (yes) draw(); else quiet(); }, open(what) { if (what?.clips) { const r = newSet(hub.sound(), what.clips, {}); if (r.why) hub.notice(r.why); else { state().layer = null; quiet(); put(r.set); } } }, get set() { return state().set; } };
}
export const versions = { id: "versions", text: "Versions", tip: "Many versions of one sound, so that it never sounds the same twice", create };
/** The line in the menu of chosen clips. */
export const clipLines = (hub, ids) => [{ text: "Make Versions…", run: () => hub.design("versions", { clips: ids }) }];
