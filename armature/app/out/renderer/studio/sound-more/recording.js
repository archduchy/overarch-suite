// The page "Record" (docs/180-files.md): the microphone while the animation plays. Takes are cut from what came by the clock of the output, evened out by the delay, and are kept by takes.js until they are put in or thrown away.
// The microphone is asked for only after Record is pressed here, and closed again when the recording ends.
import { app } from "../app.js";
import { el, button, choice, fill, makeSwitch, press, select, showSwitch, sureToDelete, tellDeleted, WAY_BACK, withFoot } from "../sound-fx-panel.js";
import { RATE, frameSample } from "../../../shared/sound.mjs";
import { LATEST, PROBES, EVERY, delayIn, pieceOf, probes, takesOf, waitFor, wholeOf } from "../../../shared/sound-more/recording.mjs";
import { takes } from "./takes.js";
import { passOf } from "../sound-clock.js";
import { SoundClock } from "../sound-play.js";

const MOST = 15 * 60 * RATE, KEPT = 400e6, /* ms between two writes to the disk while it records */ OFTEN = 1000, /* ms the output may take to start or stand still, and then the microphone to give something */ PATIENCE = 5000, nap = (ms) => new Promise((r) => setTimeout(r, ms)), secs = (n) => `${(n / RATE).toFixed(2)} s`;
const WHY = { NotAllowedError: "The microphone may not be used. Allow it in Windows under Privacy & security, Microphone: also \"Let desktop apps access your microphone\".", NotFoundError: "No microphone was found. Plug one in, then press Record again.", NotReadableError: "The microphone can't be opened. Another program may be holding it." };
/** What was chosen last, from the settings file: each value is checked, whoever wrote it. */
const chosenIn = (p) => { const o = p && typeof p === "object" ? p : {}, delays = {}; if (o.delays && typeof o.delays === "object") for (const [k, v] of Object.entries(o.delays).slice(-20)) if (Number.isFinite(v) && v >= 0 && v <= 500) delays[k.slice(0, 200)] = v; return { input: typeof o.input === "string" ? o.input.slice(0, 200) : "", stereo: o.stereo === true, count: [0, 3, 5].includes(o.count) ? o.count : 3, trim: o.trim !== false, again: o.again === true, delays }; };

const NOTHING = { still: "the sound output does not start, and a take is timed by it. Plug in headphones or a loudspeaker, or choose another output in Windows, then press Record again.", stopped: "the sound output stopped, and a take is timed by it. Press Record again, or choose another output in Windows.", silent: "the microphone gives no sound. Choose another one, or plug it in again." };
/** One recording: the microphone and an output that runs beside the app's own, whose count tells when what was heard. */
async function listen({ input, stereo, quiet, onLevel, onEnd }) {
	const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...input ? { deviceId: { exact: input } } : {}, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: stereo ? 2 : 1 }, sampleRate: { ideal: RATE } } }), track = stream.getAudioTracks()[0], /* held until the end: while the output doesn't run yet, the browser clears away a microphone's source that nobody holds, and the recorder hears nothing from then on */ wires = []; let ctx = null;
	const close = async () => { track.onended = null; for (const t of stream.getTracks()) t.stop(); for (const n of wires.splice(0)) n.disconnect(); const c = ctx; ctx = null; if (c && c.state !== "closed") await c.close(); };
	try {
		ctx = new AudioContext({ sampleRate: RATE, latencyHint: "interactive", ...quiet ? { sinkId: { type: "none" } } : {} }); await ctx.audioWorklet.addModule(new URL("./recording-worklet.js", import.meta.url)); const c = ctx, src = c.createMediaStreamSource(stream), node = new AudioWorkletNode(c, "armature-recorder", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: stereo ? 2 : 1, channelCountMode: "explicit" }), clock = new SoundClock(), parts = []; let size = 0, given = 0;
		wires.push(src, node); src.connect(node).connect(c.destination); node.port.onmessage = ({ data }) => { let top = 0; for (const ch of data.channels) for (const v of ch) { const a = Math.abs(v); if (a > top) top = a; } onLevel(top); if (size < MOST) { parts.push(data); size += data.n; } }; track.onended = () => onEnd("The microphone was unplugged. What it recorded until then is kept.");
		return {
			ctx: c, close, label: track.label, guess: ((c.outputLatency || c.baseLatency || 0) + (track.getSettings().latency || .01)) * 1000, full: () => size >= MOST, clear() { parts.length = 0; size = given = 0; },
			/** Waits until the first sound came, or `off()`: a new output can stand still for half a second and longer before it runs, and nothing is recorded until then. Says why when nothing will come. */
			async begun(off) {
				let fault = null; if (c.state !== "running") c.resume().catch((e) => { fault = e; }); const look = waitFor(PATIENCE);
				while (size === 0 && !off()) {
					if (fault) throw fault; const why = look(performance.now(), c.currentTime, size);
					if (why) { await nap(100); /* what came while the window was held up is handed over first */ if (size === 0 && look(performance.now(), c.currentTime, size) === why) throw new Error(NOTHING[why]); } await nap(10);
				}
			},
			/** The parts that came since this was last asked. */
			since() { const l = parts.slice(given); given = parts.length; return l; },
			/** Which frame of its count is heard now: the same way the player finds it, so what the browser gets wrong is wrong in both and goes away. */
			heard() { const t = performance.now(), end = c.currentTime * RATE, s = c.getOutputTimestamp?.(); if (s && s.contextTime > 0 && s.performanceTime > 0) clock.pair(s.performanceTime, s.contextTime * RATE); else clock.pair(t, end - (c.outputLatency || c.baseLatency || 0) * RATE); return clock.at(t, end + 512); },
			/** All that came, in one piece; where nothing came there is silence. */
			all: () => wholeOf(parts, stereo ? 2 : 1)
		};
	} catch (e) { await close(); throw e; }
}

export const PAGE = {
	id: "recording", text: "Record", tip: "Record a microphone while the animation plays",
	create(host, hub) {
		let now = chosenIn(hub.prefs.recording), mode = "sound", punch = null, run = null, seen = false; const root = el("div", "smr"), quiet = () => window.__animator.quiet === true;
		const keep = (o) => { now = { ...now, ...o }; hub.setPref("recording", now); draw(); }, field = (text, ...c) => { const f = el("div", "sp-field"), v = el("div", "sp-values"); v.append(...c); f.append(el("span", "sp-label", text), v); return f; };
		const num = (label, tip, { suffix, decimals, step, min = 0, max }, set) => { const f = app.numberField({ value: 0, step, decimals, suffix, min, max, onChange: set, onEditStart: () => set }); f.el.title = tip; f.el.setAttribute("aria-label", label); return f; };
		const modes = choice("What is recorded", [["sound", "Sound", "Record a sound while the animation plays"], ["delay", "Delay Test", "Measure how late this microphone is, so that takes lie where you made them"]], (v) => { mode = v; draw(); }), list = select("Microphone", [["", "Windows' choice"]], (v) => keep({ input: v }));
		const width = choice("Channels", [[false, "Mono", "One channel: right for one microphone"], [true, "Stereo", "Two channels"]], (v) => keep({ stereo: v })), counts = select("Count-in, shown and never heard", [["0", "None"], ["3", "3 seconds"], ["5", "5 seconds"]], (v) => keep({ count: Number(v) }));
		const late = num("Delay in milliseconds", "How much later than you the microphone is. Takes are moved earlier by this much. The delay test measures it", { suffix: " ms", decimals: 1, step: .5, max: 500 }, (v) => keep({ delays: { ...now.delays, [now.input]: v } })), lateHint = el("span", "sp-hint");
		const cut = makeSwitch("Punch", "On: keeps only the part between In and Out; playing starts a second before it", () => { if (punch) punch = null; else { const l = hub.sound().clips.filter((c) => hub.selection.has(c.id)), at = hub.sample(); punch = l.length ? [Math.min(...l.map((c) => c.at)), Math.max(...l.map((c) => c.at + c.length))] : [at, at + RATE]; } draw(); });
		const inAt = num("In, in seconds", "Where the part that is kept begins", { suffix: " s", decimals: 2, step: .02, max: 86400 }, (v) => { punch = [Math.round(v * RATE), Math.max(punch[1], Math.round(v * RATE) + 4800)]; draw(); }), outAt = num("Out, in seconds", "Where it ends", { suffix: " s", decimals: 2, step: .02, max: 86400 }, (v) => { punch = [Math.min(punch[0], Math.max(0, Math.round(v * RATE) - 4800)), Math.max(4800, Math.round(v * RATE))]; draw(); });
		const again = makeSwitch("Loop", "On: it goes round and round, one take for each time, until you stop. Off: it stops at the end of the work area", () => keep({ again: !now.again })), trim = makeSwitch("Trim Silence", "On: the silence before and after a take is left out when it is put in", () => keep({ trim: !now.trim })), go = button("btn", "Record", "Record: asks for the microphone, counts in, then plays from the playhead. Stop with this button or Space", () => { if (run) run.stop(); else void record(); });
		const level = el("div", "smr-level"), bar = el("i"), figure = el("div", "smr-count"), says = el("p", "smr-says"), rows = el("ul", "smr-takes"), none = el("p", "sp-hint", "No takes yet. They stay with this file until you put them in or delete them. Closing it asks about those that are not in it."); level.append(bar); level.setAttribute("role", "meter"); level.setAttribute("aria-label", "Level"); level.title = "How loud the microphone is"; says.setAttribute("role", "status"); figure.setAttribute("aria-hidden", "true"); figure.hidden = true; rows.setAttribute("aria-label", "Takes");
		const acts = el("div", "smr-go"), punchRow = field("Keep only", cut, inAt.el, outAt.el), countRow = field("Count-in", counts), trimRow = field("Takes", again, trim), test = el("p", "sp-hint", "Turn the loudspeaker on, hold the microphone to it, and press Record. Five short sounds are played."); acts.append(go, level); root.append(modes.el, field("Microphone", list), field("Channels", width.el), countRow, punchRow, field("Delay", late.el, lateHint), trimRow, test, rows, none); withFoot(host, [root], [figure, says, acts]);

		const tell = (text) => { says.textContent = text; }, shownLevel = (top) => { const db = 20 * Math.log10(Math.max(top, 1e-6)), x = Math.max(0, Math.min(1, 1 + db / 60)); bar.style.transform = `scaleX(${x.toFixed(3)})`; level.classList.toggle("high", db > -9 && db <= -1); level.classList.toggle("over", db > -1); level.setAttribute("aria-valuenow", db.toFixed(0)); level.setAttribute("aria-valuemin", "-60"); level.setAttribute("aria-valuemax", "0"); };
		function draw() {
			const tab = app.tabs.active(), own = takes.of(tab), busy = run !== null, d = now.delays[now.input]; modes.set(mode); width.set(now.stereo); counts.value = String(now.count); if (list.value !== now.input) { if (![...list.options].some((o) => o.value === now.input)) list.append(Object.assign(el("option", undefined, "The one from last time"), { value: now.input })); list.value = now.input; } showSwitch(trim, now.trim); showSwitch(again, now.again); showSwitch(cut, punch !== null); inAt.el.hidden = outAt.el.hidden = punch === null; if (punch) { inAt.set(punch[0] / RATE); outAt.set(punch[1] / RATE); }
			late.set(d ?? 0); lateHint.textContent = d === undefined ? "Guessed. The delay test measures it." : ""; countRow.hidden = punchRow.hidden = trimRow.hidden = mode === "delay"; test.hidden = mode !== "delay"; go.textContent = busy ? "Stop" : "Record"; press(go, busy); for (const e of root.querySelectorAll("button,select")) if (e !== go && !rows.contains(e)) e.disabled = busy; none.hidden = own.length > 0;
			rows.replaceChildren(...own.map((t) => { const used = takes.isIn(t, tab), li = el("li", `smr-take${used ? " on" : ""}`), [a, z] = takes.partOf(t), name = el("span", "smr-name", t.name); name.title = used ? `${t.name}: put in` : t.name; li.append(name, el("span", "smr-long", secs(z - a)), button("btn sp-small", "Listen", "Hear this take by itself", () => { const c = pieceOf(t.channels, a, z - a); hub.preview({ channels: c, frames: z - a }); }), button("btn sp-small", used ? "Put in Again" : "Put in", "Into the timeline, where it was recorded", () => void takes.use(t)), button("btn sp-small", "Delete", "Delete this take. Asks first", (e) => void drop(t, e.detail === 0))); return li; }));
		}
		/** `byKey`: from the keyboard, so the focus goes back to the same button, or that of the take that is in its place now. */
		async function drop(t, byKey) {
			const tab = app.tabs.active(), i = takes.of(tab).indexOf(t), sure = await sureToDelete(hub, t.name, takes.isIn(t, tab) ? `${WAY_BACK} What you put in stays.` : WAY_BACK);
			if (sure && takes.of(tab).includes(t)) { hub.endPreview(); const back = takes.remove(t); tellDeleted(hub, t.name, async () => { const there = await back(); if (!there) hub.notice(`${t.name} can't be brought back, because its file was closed.`); return there; }); } if (byKey) (rows.children[Math.min(i, rows.children.length - 1)]?.lastElementChild ?? go).focus();
		}
		/** The list of microphones has names only once one was allowed. */
		async function names() { const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId && !["default", "communications"].includes(d.deviceId)); fill(list, [["", "Windows' choice"], ...all.map((d, i) => [d.deviceId, d.label || `Microphone ${i + 1}`])]); list.value = now.input; draw(); }

		async function record() {
			if (mode === "sound" && app.playSpeed() !== 1) { tell("Set the play speed to full first: a take has to be as long as what it is for."); return; } if (takes.size() > KEPT) { tell("The takes fill too much memory. Put in or delete some first."); return; }
			const mine = run = { off: false, why: "", stop(why = "") { mine.off = true; mine.why ||= why; }, /* when its takes are there */ ended: null }; let mic = null; hub.endPreview(); if (app.isPlaying()) hub.toggle(); tell("Asking for the microphone…"); draw();
			try {
				await window.sounds.record(); const open = () => listen({ input: now.input, stereo: now.stereo, quiet: quiet(), onLevel: shownLevel, onEnd: (why) => mine.stop(why) }); try { mic = await open(); } catch (e) { if (e.name !== "OverconstrainedError" || !now.input) throw e; tell("The microphone from last time is not there. Windows' choice is used."); keep({ input: "" }); await window.sounds.record(); mic = await open(); }
				await names(); tell("Get ready…"); await mic.begun(() => mine.off); if (mode === "delay") await measure(mic, mine); else { let done; mine.ended = new Promise((r) => { done = r; }); try { await takeDown(mic, mine); } finally { takes.runs(null); done(); } }
			} catch (e) { tell(WHY[e.name] ?? `Nothing was recorded: ${e.message}`); } finally { await mic?.close(); run = null; figure.hidden = true; shownLevel(0); draw(); }
		}
		async function measure(mic, mine) {
			const all = probes(), b = mic.ctx.createBuffer(1, all.length, RATE), s = mic.ctx.createBufferSource(); b.copyToChannel(all, 0); s.buffer = b; s.connect(mic.ctx.destination); await nap(300); const at = mic.ctx.currentTime + .1; s.start(at); tell("Listening to the test sounds…");
			const end = performance.now() + (((PROBES - 1) * EVERY + LATEST) / RATE + .4) * 1000; while (performance.now() < end && !mine.off) await nap(50); if (mine.off) { s.stop(); tell(mine.why || "Stopped. The delay is as it was."); return; }
			const got = mic.all(), r = got ? delayIn(got.channels[0], Math.round(at * RATE) - got.first) : { why: "The microphone gave nothing." }; if (r.why) { tell(r.why); return; } const ms = Math.round(r.delay / RATE * 10000) / 10; keep({ delays: { ...now.delays, [now.input]: ms } }); tell(`Measured: this microphone is ${ms.toFixed(1)} ms late. Takes are moved earlier by that much.${ms > 120 ? " That is a lot, as with Bluetooth: with a cable you hear yourself in time." : ""}`);
		}
		async function takeDown(mic, mine) {
			const store = hub.store(), mineTab = app.tabs.active(), tab = mineTab.id, doc = store.doc, { workArea, fps, loop } = doc.comp, pass = passOf(workArea, fps, loop), round = now.again, from = pass.starts((punch ? Math.max(0, punch[0] - RATE) : hub.sample()) / RATE), start = frameSample(from, fps), known = now.delays[now.input];
			if (punch && (punch[0] >= pass.from + pass.length || punch[1] <= pass.from)) { tell("In and Out lie outside the work area, so they are never played."); return; } for (let i = now.count; i > 0 && !mine.off; i--) { figure.hidden = false; figure.textContent = String(i); tell("Get ready…"); const t = performance.now() + 1000; while (performance.now() < t && !mine.off) await nap(20); } figure.hidden = true;
			if (mine.off || hub.store() !== store) { tell(mine.why || "Stopped before it began."); return; } takes.runs({ tab, stop: mine.stop, ended: mine.ended }); mic.clear(); for (let i = 0; i < 8; i++) { mic.heard(); await nap(15); } store.setTime(from / fps); if (!app.isPlaying()) hub.toggle(); tell(punch ? "Recording. Only what is between In and Out is kept." : "Recording.");
			const marks = [], p = hub.player, delay = known ?? mic.guess, cut = { loop: { from: pass.from, length: pass.length }, keep: punch, start }, kept = takes.begin(mineTab, { ...cut, delay: Math.round(delay * 10) / 10, samples: Math.round(delay * RATE / 1000), measured: known !== undefined, round, trim: now.trim }); let turns = 0, was = -1, sent = 0, next = performance.now() + OFTEN, ticked = mic.ctx.currentTime, moved = performance.now(); const begin = performance.now();
			const flush = () => { kept.sound(mic.since(), marks.slice(sent)); sent = marks.length; next = performance.now() + OFTEN; };
			while (app.isPlaying() && !mine.off && hub.store() === store && !mic.full()) {
				const frame = mic.heard(), h = p.playing ? p.now() : null; if (frame !== null) {
					// with a measured delay the sound's own place counts; the setting for a late picture is in the guess, but not in what was measured
					if (h) marks.push({ frame, sample: h.sample - (known === undefined ? 0 : p.settings.delay * RATE / 1000), pass: h.pass }); else if (!p.playing || performance.now() - begin > 2500) { const s = frameSample(Math.round(store.time * fps), fps); if (s < was) turns++; was = s; marks.push({ frame, sample: s, pass: turns, stepped: true }); }
				}
				if (mic.ctx.currentTime > ticked) { ticked = mic.ctx.currentTime; moved = performance.now(); } else if (performance.now() - moved > PATIENCE) mine.stop("The sound output stopped. What was recorded until then is kept.");
				// the app plays the work area again and again; without Loop the second time round is not recorded
				if (!round && marks.length && (marks.at(-1).pass !== marks[0].pass || punch && marks.at(-1).sample > punch[1] + 4800)) break; if (performance.now() > next) flush(); await nap(12);
			}
			if (hub.store() === store) { if (app.isPlaying()) hub.toggle(); store.setTime(from / fps); /* ready for the next take */ } await nap(delay + 120); flush(); const got = mic.all(), sets = got ? takesOf(marks, { ...cut, delay: Math.round(delay * RATE / 1000), first: got.first, frames: got.channels[0].length }).filter((t) => round || t.pass === marks[0].pass) : [];
			const mades = sets.map((t) => ({ at: t.at, from: t.from, length: t.length, channels: got.channels.map((c) => c.slice(t.from, t.from + t.length)) })); await kept.end(mades, { delay: Math.round(delay * 10) / 10, measured: known !== undefined });
			const silent = mades.length > 0 && mades.every((t) => t.channels.every((c) => c.every((v) => Math.abs(v) < 1e-4))); tell(mine.why || (!sets.length ? "Nothing was recorded: it was too short." : silent ? "Recorded, but there is only silence. Is the microphone switched on?" : mic.full() ? "Stopped after 15 minutes, the most one recording can be." : sets.length > 1 ? `${sets.length} takes, one for each time round.` : `${takes.of(mineTab).at(-1)?.name ?? "The take"} is ready.`));
		}
		hub.on("tab", draw); takes.on(draw);
		draw();
		return { show(yes) { seen = yes; if (!yes && run) run.stop("Stopped, because the page was closed."); if (yes) draw(); }, key(e) { if (seen && run && e.key === "Escape") { run.stop(); return true; } return false; } };
	}
};
