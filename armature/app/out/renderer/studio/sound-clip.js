// The chosen clip in numbers, and its effects. Several chosen clips: a number they don't share shows as a dash, and a change goes to all of them.
import { CURVES, RATE, SILENT, endOf, hitOf, soundOf } from "../../shared/sound.mjs";
import { button, choice, createFxList, el, menuOn, mixed, moveMenu, nameField, numberBox, rangeOf, select } from "./sound-fx-panel.js";
import { eachOf } from "./sound-keys.js";
import { layoutOf } from "../../shared/sound-roblox.mjs";
import { savePreset } from "./sound-library.js";

const MS = RATE / 1000, CURVE_WORDS = { power: "Equal Power", line: "Straight", smooth: "Smooth", fast: "Fast", slow: "Slow" };

/** The chosen clips, the one that was chosen first in front: it leads when they are moved. */
export function chosenClips(sound, selection) { const by = new Map(sound.clips.map((c) => [c.id, c])); return [...selection].map((id) => by.get(id)).filter(Boolean); }

/** What Roblox can't do with these clips as they are now, in sentences; "" when it plays them as they are here. */
export function robloxSays(doc, clips) {
	const s = soundOf(doc), ids = new Set(clips.map((c) => c.id)), { voices } = layoutOf({ ...doc, sound: { ...s, clips: s.clips.filter((c) => ids.has(c.id)) } }, { part: "all" }), lost = [...new Set(voices.flatMap((v) => v.exact === true ? [] : v.exact))];
	return lost.length ? `In Roblox: ${lost.join(" ")}${voices.some((v) => v.bake) ? " Bake it under To Roblox Studio, then it sounds there as it does here." : ""}` : "";
}

/**
 * The numbers and switches of the chosen clips, for the Clip panel and the card Edit Sound (sound-card.js): both are made of the same parts. `clips()`: the chosen ones now. Each part puts its row into `body`, and `show()` brings all up to date.
 */
export function createFields(hub, body, clips) {
	const shows = [], edits = () => hub.edits, ids = () => clips().map((c) => c.id), alone = { alone: true }, moving = () => ({ alone: true, mode: hub.prefs.overlap }), run = (fn, label) => hub.edit(fn, label);
	const row = (label, tip, ...parts) => { const r = el("div", "sp-field"), l = el("span", "sp-label", label), box = el("div", "sp-values"); l.title = tip; box.append(...parts); r.append(l, box); body.append(r); return r; };
	// every number knows how to show itself from the chosen clips
	const num = (o, get, edit) => {
		const show = () => { if (!clips().length) return; const m = mixed(clips(), get); box.set(m.value, m.mixed); };
		const box = numberBox(hub, { ...o, edit(d, v) { queueMicrotask(show); return edit(d, ids(), v); } }); shows.push(show); return box.el; // shown again after an edit that was refused or held back (a locked track, the end of the recording), so the number never says what isn't so
	};
	const same = (get) => { const m = mixed(clips(), get); return m.mixed ? null : m.value; };
	const act = (text, tip, go) => button("btn sp-small", text, tip, go);
	const toggle = (text, tip, key, edit) => {
		const b = act(text, tip, () => { const on = same(key) !== true; run((d) => edit(d, ids(), on), text.toLowerCase()); });
		shows.push(() => { const v = same(key); b.classList.toggle("on", v === true); b.classList.toggle("sp-some", v === null); b.setAttribute("aria-pressed", v === null ? "mixed" : String(v)); }); return b;
	};
	/** A number that lines and modulators can move too: the right click on its row says what moves it, and it is marked as long as something does. */
	const movable = (key, r) => {
		const number = r.querySelector(".num"); menuOn(r, (at) => moveMenu(hub, { clip: ids() }, key, at, { number }));
		shows.push(() => number.classList.toggle("sp-moved", clips().some((c) => rangeOf(c, key).moved))); return r;
	};
	// a place or a length: in frames and in ms, both the same
	const fps = () => hub.doc().comp.fps, LONG = 3600000;
	const times = (label, tip, get, edit) => row(label, tip,
		num({ label: `${label}, frame`, tip: `${tip}, in frames`, step: .1, decimals: 2, suffix: " f", min: 0, max: LONG * fps() / 1000 }, (c) => Number((get(c) * fps() / RATE).toFixed(4)), (d, i, v) => edit(d, i, Math.round(v * RATE / fps()))),
		num({ label: `${label}, ms`, tip: `${tip}, in thousandths of a second`, step: 1, decimals: 1, suffix: " ms", min: 0, max: LONG }, (c) => get(c) / MS, (d, i, v) => edit(d, i, Math.round(v * MS))));
	return {
		row, num, same, act, toggle, times, run, ids, show() { for (const f of shows) f(); }, shows,
		volume: (...more) => movable("volume", row("Volume", "How loud, in dB", num({ label: "Volume", step: .2, decimals: 1, suffix: " dB", min: SILENT, max: 24, rest: 0 }, (c) => c.volume, (d, i, v) => edits().setClip(d, i, { volume: v }, alone)), ...more)),
		pan: () => movable("pan", row("Pan", "Left (-100) to right (100)", num({ label: "Pan", step: .5, decimals: 0, min: -100, max: 100, rest: 0 }, (c) => c.pan, (d, i, v) => edits().setClip(d, i, { pan: v }, alone)))),
		pitch: (...more) => movable("pitch", row("Pitch", "Higher or lower, in half tones", num({ label: "Pitch", tip: "Higher or lower, in half tones (st). Drag it, with Ctrl for fine steps, or click to type", step: .05, decimals: 2, suffix: " st", min: -48, max: 48, rest: 0 }, (c) => c.pitch, (d, i, v) => edits().setSpeed(d, i, { pitch: v }, alone)), ...more)),
		speed: (...more) => row("Speed", "1 is as recorded. The hit stays where it is", num({ label: "Speed", step: .005, decimals: 2, suffix: "×", min: .05, max: 20, rest: 1 }, (c) => c.speed, (d, i, v) => edits().setSpeed(d, i, { speed: v }, alone)), ...more),
		keep: () => toggle("Keep Pitch", "Speed changes without the pitch changing", (c) => c.keepPitch, (d, i, on) => edits().setClip(d, i, { keepPitch: on }, alone)),
		reverse: () => toggle("Reverse", "Play it backwards", (c) => c.reverse, (d, i, on) => edits().reverse(d, i, { on, alone: true })),
		mute: () => toggle("Mute", "Not heard, but still there", (c) => c.mute, (d, i, on) => edits().setClip(d, i, { mute: on }, alone)),
		fade(key, ...more) { const label = key === "fadeIn" ? "Fade In" : "Fade Out"; return row(label, `How long the sound ${key === "fadeIn" ? "comes in" : "goes out"}`, num({ label, step: 1, decimals: 0, suffix: " ms", min: 0, max: 3600000, rest: 0 }, (c) => c[key] / MS, (d, i, v) => edits().setFades(d, i, { [key]: Math.round(v * MS) }, alone)), ...more); },
		start: () => times("Start", "Where the clip begins", (c) => c.at, (d, i, at) => edits().moveTo(d, i, at, moving())),
		/** The end moves, the start stays; it can't get longer than the recording is. */
		length: () => times("Length", "How long the clip is. Shorter cuts off its end", (c) => c.length, (d, i, n) => eachOf(d, i, (x, id) => { const c = soundOf(x).clips.find((y) => y.id === id); return c ? edits().trim(x, id, "end", c.at + Math.max(1, n), moving()) : { doc: x }; }))
	};
}

export function createClipPanel(host, hub) {
	const root = el("div", "sp-root sp-clip-panel"); root.dataset.panel = "clip"; root.hidden = true; host.append(root);
	let shown = false, clips = [];
	const edits = () => hub.edits, alone = { alone: true }, moving = () => ({ alone: true, mode: hub.prefs.overlap });
	const none = el("p", "sp-hint", "Choose a clip in the timeline to change its pitch, speed, volume and fades here. To shorten it, drag its left or right edge."), body = el("div", "sp-body");
	root.append(none, body);
	const fields = createFields(hub, body, () => clips), { row, num, same, act, times, run, ids, shows } = fields;

	const head = el("div", "sp-head"), name = nameField("Name of the clip", (v) => run((d) => edits().setClip(d, ids(), { name: v }, alone), "rename clip")), many = el("h3"); head.append(many, name.el); body.append(head);

	const keep = fields.keep(), back = fields.reverse();
	fields.volume();
	for (const [key, label] of [["fadeIn", "Fade In"], ["fadeOut", "Fade Out"]]) {
		const curveKey = `${key}Curve`, curve = select(`${label} curve`, [...CURVES.map((v) => [v, CURVE_WORDS[v]]), ["", "–"]], (v) => { if (v) run((d) => edits().setFades(d, ids(), { [curveKey]: v }, alone), `${label.toLowerCase()} curve`); });
		fields.fade(key, curve);
		shows.push(() => { curve.value = same((c) => c[curveKey]) ?? ""; curve.lastElementChild.hidden = curve.value !== ""; });
	}
	fields.pan(); fields.pitch(); const speedRow = fields.speed(); row("", "", keep, back, fields.mute());
	const side = choice("Side", [["both", "Both"], ["left", "Left", "Only the left side of the recording"], ["right", "Right", "Only the right side of the recording"]], (v) => run((d) => edits().setClip(d, ids(), { side: v }, alone), "side"));
	const sideRow = row("Side", "Which side of a stereo sound is used", side.el); shows.push(() => side.set(same((c) => c.side)));

	const vary = (key, value) => (d, i) => {
		const next = { pitch: clips[0]?.vary?.pitch ?? 0, volume: clips[0]?.vary?.volume ?? 0, [key]: value };
		return edits().vary(d, i, next.pitch || next.volume ? next : null, alone);
	};
	const roll = act("Roll Again", "Draw other random numbers", () => { const v = clips[0]?.vary; if (v) run((d) => edits().vary(d, ids(), { pitch: v.pitch, volume: v.volume }, alone), "roll again"); });
	row("Random Pitch", "Each clip moves up or down by at most this", num({ label: "Random pitch", step: .05, decimals: 2, suffix: " st", min: 0, max: 24, rest: 0 }, (c) => c.vary?.pitch ?? 0, (d, i, v) => vary("pitch", v)(d, i)));
	row("Random Volume", "Each clip gets louder or quieter by at most this", num({ label: "Random volume", step: .1, decimals: 1, suffix: " dB", min: 0, max: 24, rest: 0 }, (c) => c.vary?.volume ?? 0, (d, i, v) => vary("volume", v)(d, i)), roll);
	shows.push(() => { roll.disabled = !clips.some((c) => c.vary); });

	fields.start(); fields.length();
	const roblox = el("p", "sp-hint"); let said = 0; const robloxNow = () => { clearTimeout(said); said = setTimeout(() => { roblox.textContent = clips.length ? robloxSays(hub.doc(), clips) : ""; roblox.hidden = !roblox.textContent; }, 150); };
	times("Hit At", "Where its hit is heard. A change moves the clip", (c) => hitOf(hub.sound(), c), (d, i, at) => edits().placeHit(d, i, at, moving()));
	const setHit = act("Set Hit at Playhead", "The hit of this sound is what is heard at the playhead", () => { const c = clips[0], at = hub.sample(); if (c) run((d) => edits().setHitAt(d, c.id, at), "set hit"); });
	const hitRow = row("", "", setHit);

	const tools = el("div", "sp-acts"), atHits = act("Cut at Hits", "Cut it in front of every hit", () => run((d) => edits().cutAtHits(d, ids(), alone), "cut at hits"));
	const sides = act("Left and Right on Two Tracks", "The two sides of the recording as two linked clips", () => run((d) => edits().separateSides(d, ids(), alone), "left and right on two tracks"));
	const unique = act("Make Unique", "A pattern of their own for these clips: changing it leaves the others as they are", () => run((d) => edits().makeUnique(d, ids(), alone), "make unique"));
	const naming = nameField("Name of the preset", (v) => { naming.el.hidden = true; save.hidden = false; const c = clips[0]; if (c) void savePreset(hub, c.id, v); }, "sp-preset-name");
	const save = act("Save as Preset", "Keep this clip, with all its settings, for later", () => { const c = clips[0]; if (!c) return; save.hidden = true; naming.el.hidden = false; naming.set(""); naming.el.value = c.name || hub.sound().files.find((f) => f.id === c.file)?.name || "Preset"; naming.el.focus(); naming.el.select(); });
	naming.el.hidden = true; naming.el.addEventListener("blur", () => { naming.el.hidden = true; save.hidden = false; });
	tools.append(atHits, sides, unique, save, naming.el); body.append(tools, roblox);

	const fx = createFxList(hub, () => clips.length ? { clip: ids() } : null, { title: "Effects on this clip only" }), whole = button("sp-whole", "For the whole track", "", () => { const c = clips[0]; if (c) hub.trackEffects(c.track); }); fx.el.firstElementChild.after(whole); body.append(fx.el);

	function refresh() {
		if (!shown) return;
		clips = chosenClips(hub.sound(), hub.selection); none.hidden = clips.length > 0; body.hidden = !clips.length;
		if (!clips.length) return;
		const one = clips.length === 1 ? clips[0] : null, sounds = clips.every((c) => c.file !== null), at = hub.sample();
		name.el.hidden = !one; many.textContent = one ? "This clip" : `${clips.length} clips`; if (one) { name.set(one.name); name.el.placeholder = hub.sound().files.find((f) => f.id === one.file)?.name ?? hub.sound().patterns.find((p) => p.id === one.pattern)?.name ?? ""; }
		fields.show(); robloxNow();
		for (const part of [speedRow, keep, back, sideRow, hitRow]) part.hidden = !sounds;
		const stereo = clips.some((c) => hub.sound().files.find((f) => f.id === c.file)?.channels === 2); sideRow.hidden = sides.hidden = !sounds || !stereo;
		atHits.hidden = !sounds; unique.hidden = clips.every((c) => c.pattern === null);
		setHit.disabled = !one || at < one.at || at >= endOf(one); setHit.title = setHit.disabled ? "Put the playhead inside one chosen clip first" : "The hit of this sound is what is heard at the playhead";
		fx.el.querySelector("h3").textContent = one ? "Effects on this clip only" : "Effects on these clips only"; whole.title = `Opens the Mixer at the effects of ${hub.sound().tracks.find((t) => t.id === clips[0].track).name}, which all clips on it go through`;
		fx.refresh();
	}
	hub.on("doc", refresh); hub.on("selection", refresh);
	hub.on("time", () => { if (shown && clips.length === 1) { const at = hub.sample(); setHit.disabled = at < clips[0].at || at >= endOf(clips[0]); } });
	hub.on("tab", refresh); hub.on("audio", refresh);

	root.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.closest("button")) e.stopPropagation(); });
	return { show(on) { if (on === shown) return; shown = on; root.hidden = !on; if (on) refresh(); }, refresh, key: () => false };
}
