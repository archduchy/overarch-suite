// The card "Edit Sound": all there is to change about the chosen sounds, in one place beside them, for the strip under the keyframes (sound-lane.js) and the Sound view. Its numbers are those of the Clip panel (sound-clip.js), its
// buttons the actions of the menus (sound-keys.js). It changes the chosen clips, so it follows when others are chosen, and goes when none is left.
import { dock } from "./dock.js";
import { clamp } from "./sound-draw.js";
import { soundsReady } from "./sound-export.js";
import { createFields, robloxSays } from "./sound-clip.js";
import { button, el, iconButton, setIcon } from "./sound-fx-panel.js";
import { mixdown } from "../../shared/sound-engine.mjs";
import { RATE, endOf, soundOf } from "../../shared/sound.mjs";
import { onlyClips } from "../../shared/sound-more/bounce.mjs";

const EDGE = 8, RINGS = .5, SOON = 150; // RINGS: seconds in which an effect may ring on when a sound is played alone
/** The settings of a clip as it came in; its place, its length as far as speed doesn't change it, and its effects stay. */
const PLAIN = { volume: 0, pan: 0, mute: false }, AS_RECORDED = { speed: 1, pitch: 0, keepPitch: false };

/** `act`: the actions of sound-keys.js. */
export function createCard(hub, act) {
	const root = el("div", "sound-card"), head = el("div", "sound-card-head"), name = el("span", "sound-card-name"), body = el("div", "sp-root sound-card-body"); root.hidden = true; root.tabIndex = -1; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "Edit Sound");
	let clips = [], shown = false, back = null, off = false, home = null, moved = null, said = 0;
	const { edits } = hub, chosen = () => hub.sound().clips.filter((c) => hub.selection.has(c.id)), lone = { alone: true };

	// ---- what is in it
	const play = iconButton("play", "Play this sound alone", () => void (sounding ? quiet() : alone())), shut = iconButton("x", "Close (Esc)", () => close(true)); head.append(name, play, shut); root.append(head, body);
	const fields = createFields(hub, body, () => clips), step = (icon, tip, by) => iconButton(icon, tip, () => act.pitch(by)), keep = fields.keep();
	const locked = el("p", "sp-hint", "Its track is locked. Unlock it in the Sound tab to change this sound."); body.prepend(locked);
	fields.pitch(step("minus", "A half tone lower", -1), step("plus", "A half tone higher", 1)); const speed = fields.speed(keep); fields.volume(fields.mute()); fields.pan(); fields.fade("fadeIn"); fields.fade("fadeOut"); fields.start(); fields.length();
	const reverse = fields.reverse(), roblox = el("p", "sp-hint sound-card-roblox"), acts = el("div", "sp-acts"), small = (text, tip, run) => button("btn sp-small", text, tip, run);
	const split = small("Split at Playhead", "", () => act.cut()), reset = small("Reset", "Pitch, speed, volume, pan, fades and direction as they were when it came in. Place and effects stay", () => hub.edit((d) => {
		const idsOf = (list) => list.map((c) => c.id), ids = idsOf(clips), sounds = idsOf(clips.filter((c) => c.file !== null)), patterns = idsOf(clips.filter((c) => c.file === null)); let note; const go = (r) => { d = r.doc; note ??= r.note; };
		go(edits.setClip(d, ids, PLAIN, lone)); go(edits.vary(d, ids, null, lone)); if (patterns.length) go(edits.setSpeed(d, patterns, { pitch: 0 }, lone)); if (sounds.length) { go(edits.reverse(d, sounds, { on: false, ...lone })); go(edits.setSpeed(d, sounds, AS_RECORDED, lone)); } // in this order: speed keeps the hit at its time, so it has to be where it was
		go(edits.setFades(d, ids, { fadeIn: 0, fadeOut: 0, fadeInCurve: "power", fadeOutCurve: "power" }, lone)); return { doc: d, note };
	}, "reset sound"));
	const more = small("Open Sound", "The Sound tab, with effects and everything else", () => { const pattern = clips.some((c) => c.pattern !== null); close(); dock.show("sound"); hub.panel(pattern ? "pattern" : "clip"); });
	acts.append(reverse, split, small("Duplicate", "Once more, right behind it", () => act.duplicate()), small("Delete", "Takes it out of the timeline. The sound file stays", () => act.remove()), reset, more); body.append(acts, roblox);

	const splitNow = () => { const at = hub.sample(), can = clips.some((c) => c.at < at && endOf(c) > at); split.disabled = !can; split.title = can ? "Two sounds out of one, where the playhead is" : "Put the playhead inside the sound first"; };
	const calledOf = (c) => c.name || (c.file !== null ? hub.sound().files.find((f) => f.id === c.file)?.name : hub.sound().patterns.find((p) => p.id === c.pattern)?.name) || "Sound";
	function refresh() {
		if (!shown) return; clips = chosen(); if (!clips.length) { close(); return; }
		name.textContent = clips.length === 1 ? calledOf(clips[0]) : `${clips.length} sounds`; name.title = clips.map(calledOf).slice(0, 12).join("\n"); fields.show(); splitNow();
		const bar = hub.sound().tracks.filter((t) => t.lock).map((t) => t.id), sounds = clips.every((c) => c.file !== null); locked.hidden = !clips.some((c) => bar.includes(c.track)); speed.hidden = reverse.hidden = !sounds;
		clearTimeout(said); said = setTimeout(() => { if (!shown) return; const text = robloxSays(hub.doc(), clips); roblox.textContent = text; roblox.hidden = !text; place(); }, SOON); place();
	}

	// ---- this sound alone
	let sounding = null;
	const quiet = () => { if (!sounding) return; clearTimeout(sounding.timer); sounding = null; hub.endPreview(); setIcon(play, "play", "Play this sound alone"); };
	/** From the start, or from `from` seconds on after something was changed while it sounds. */
	async function alone(from = 0) {
		if (sounding) clearTimeout(sounding.timer); const mine = sounding = { at: performance.now() - from * 1000, timer: 0 }; setIcon(play, "pause", "Stop");
		const doc = hub.doc(), s = soundOf(doc), ids = new Set(clips.map((c) => c.id)), list = s.clips.filter((c) => ids.has(c.id)), first = Math.min(...list.map((c) => c.at)), last = Math.max(...list.map(endOf)), only = { ...doc, sound: onlyClips(s, [...ids]) };
		if (hub.playing()) hub.toggle();
		try {
			const { audio, lost } = await soundsReady(only), got = await mixdown({ sound: only.sound, fps: doc.comp.fps, audio, from: first, to: last, tail: RINGS, progress: async () => { await new Promise((r) => setTimeout(r)); return sounding === mine; } }); if (!got || sounding !== mine) return;
			if (lost.length) hub.notice(lost.join(" ")); const frames = got[0].length, now = from ? Math.min(frames, Math.round((performance.now() - mine.at) * RATE / 1000)) : 0; if (!from) mine.at = performance.now(); hub.preview({ channels: got, frames }, { from: now });
			mine.timer = setTimeout(() => { if (sounding === mine) quiet(); }, (frames - now) / RATE * 1000 + 200);
		} catch (e) { if (sounding === mine) quiet(); hub.notice(`This sound could not be played: ${e.message}`); }
	}
	let soon = 0; const changed = () => { if (!sounding) return; clearTimeout(soon); soon = setTimeout(() => { if (sounding) void alone(Math.max(.001, (performance.now() - sounding.at) / 1000)); }, SOON); };

	// ---- where it is: above the timeline so that it covers no keyframe, or beside what was clicked in the Sound view; once it was dragged, where it was put
	const ceiling = () => (document.querySelector(".chrome")?.getBoundingClientRect().bottom ?? 0) + EDGE;
	function place() {
		const at = moved ?? home; if (!at || !shown) return; const top = ceiling(); root.style.maxHeight = `${Math.max(120, innerHeight - top - EDGE)}px`; const w = root.offsetWidth, h = root.offsetHeight, y = at.bottom !== undefined ? at.bottom - h : at.y;
		root.style.left = `${Math.round(clamp(at.x, EDGE, Math.max(EDGE, innerWidth - w - EDGE)))}px`; root.style.top = `${Math.round(clamp(y, top, Math.max(top, innerHeight - h - EDGE)))}px`;
	}
	head.addEventListener("pointerdown", (e) => {
		if (e.button !== 0 || e.target.closest("button")) return; e.preventDefault(); const r = root.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top; head.setPointerCapture(e.pointerId);
		const go = (n) => { if (n.pointerId !== e.pointerId) return; moved = { x: n.clientX - dx, y: n.clientY - dy }; place(); }, end = () => { for (const [t, f] of on) head.removeEventListener(t, f); }, on = [["pointermove", go], ["pointerup", end], ["pointercancel", end]]; for (const [t, f] of on) head.addEventListener(t, f);
	});
	window.addEventListener("resize", place);

	// ---- opening and closing
	/** `place`: the point that was clicked; or `above`: a height to stay above, with `x`. `quiet`: only because a sound was clicked. Then the keyboard stays where it is, and nothing opens when the card was closed by hand before. */
	function open({ place: at = null, above = null, x = 0, quiet: soft = false } = {}) {
		if (soft && off || !chosen().length) return; off = false; home = above !== null ? { x, bottom: above - EDGE } : at ? { x: at.x + EDGE, y: at.y + EDGE } : { x: innerWidth / 2, y: innerHeight / 3 };
		if (!shown) { shown = true; root.hidden = false; back = document.activeElement; } refresh(); if (!soft) { if (!root.contains(document.activeElement)) back = document.activeElement; root.focus({ preventScroll: true }); }
	}
	function close(byHand = false) {
		if (!shown) return; off = byHand; shown = false; quiet(); clearTimeout(said); const inside = root.contains(document.activeElement); root.hidden = true; clips = [];
		if (inside) { if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus({ preventScroll: true }); else document.activeElement?.blur?.(); } back = null;
	}
	const typing = (t) => t instanceof Element && !root.contains(t) && t.closest("input,textarea,select,[contenteditable]") !== null;
	document.addEventListener("keydown", (e) => { if (!shown || e.key !== "Escape" || e.defaultPrevented || typing(e.target) || document.querySelector(".modal,.menu:not(.leaving)")) return; e.preventDefault(); e.stopPropagation(); close(true); });
	root.addEventListener("keydown", (e) => {
		if ((e.key === "Enter" || e.key === " ") && e.target.closest("button")) { e.stopPropagation(); return; } if (e.key !== "Tab" || e.ctrlKey || e.altKey) return;
		const all = [...root.querySelectorAll("button,input,select,[tabindex='0']")].filter((n) => !n.disabled && n.offsetParent !== null && n.tabIndex >= 0), i = all.indexOf(document.activeElement), to = e.shiftKey ? i <= 0 ? all.at(-1) : null : i === all.length - 1 || i < 0 ? all[0] : null; if (to) { e.preventDefault(); e.stopPropagation(); to.focus(); }
	});
	hub.on("doc", () => { refresh(); changed(); }); hub.on("selection", () => { const was = clips; refresh(); if (sounding && !(was.length === clips.length && was.every((c, i) => c.id === clips[i].id))) quiet(); }); hub.on("time", () => { if (shown) splitNow(); }); hub.on("tab", () => close()); hub.on("shown", () => close()); hub.on("view", () => { if (!hub.prefs.lane && !hub.active()) close(); }); // the strip is hidden: no button for sounds nobody sees
	document.body.append(root);
	return { open, close, get shown() { return shown; }, get sounding() { return sounding !== null; }, el: root };
}
