// Sound view > To Roblox Studio… (docs/roblox-sound.md): the sounds with their ids, what Roblox can't copy and baking it, and the file for Studio. What is typed here is kept in the document at once, as one step to undo each.
// Files go the way every export goes (window.results): the owner picks the place, a half file that never counts, no path from here.
import { app } from "./app.js";
import { RATE, soundOf } from "../../shared/sound.mjs";
import { mixdown } from "../../shared/sound-engine.mjs";
import { writeWav } from "../../shared/sound-wav.mjs";
import { namer } from "../../shared/sound-out.mjs";
import { sequence } from "../../shared/roblox.mjs";
import { BAKED, UPLOAD, rangeOf, layoutOf, bakesOf, tooBig, readId, readLibrary, suggest } from "../../shared/sound-roblox.mjs";
import { write, whyNot } from "../../shared/sound-roblox-file.mjs";
import { CURVES, SET_LIMITS, setSettings, setWhy, folderOf, writeSet } from "../../shared/sound-roblox-set.mjs";
import { soundsReady } from "./sound-export.js";
import { prepare, PRIORITIES } from "./to-roblox.js";
import { openSendToStudio } from "./send-to-studio.js";

const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const say = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`, tidy = (v) => String(+v.toFixed(2));
class Stopped extends Error { }
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
/** What it was left with, until the program ends. */
const last = { part: "work", mixed: false, priority: "Action" };
export const RULES = `Roblox takes ${UPLOAD.kinds.map((k) => k.toUpperCase()).join(", ").replace(/, ([^,]*)$/, " and $1")}, less than 20 MB and 7 minutes. ${UPLOAD.month} uploads in 30 days are free, ${UPLOAD.monthVerified.toLocaleString("en-US")} with a verified account. Upload only what you have the rights to. A new sound is private: give your game permission to use it, or it stays silent there. (As of ${new Date(`${UPLOAD.read}T12:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}.)`;
const STEPS = ["In Roblox Studio:", "1. Drag the file from its folder into the 3D view, then move the folder it makes from Workspace to ReplicatedStorage.", "2. Right-click the animation in that folder > Save / Export > Save to Roblox… and copy the ID it gets.", "3. Click the folder and paste the ID into its attribute AnimationId. From then on every player hears the sounds whenever a character plays the animation."];
const STEPS_BARE = [STEPS[0], STEPS[1], "2. Click the folder and paste the ID of your published animation into its attribute AnimationId."];

let library = null;
/** The sounds that have an id already; an empty list when there is no such list on this PC. */
const known = () => library ??= (async () => { const read = window.sounds.robloxLibrary; return read ? readLibrary(await read()) : []; })().catch((e) => { console.warn("no suggestions:", e.message); library = null; return []; });

/** One sound as a WAV that Roblox takes: 24 bit where it fits, else 16. { bytes } or { why }. */
function wavOf(channels) {
	const seconds = channels[0].length / RATE; if (seconds >= UPLOAD.seconds) return { why: tooBig(seconds, 0) };
	const bits = 44 + channels[0].length * channels.length * 3 + 200 < UPLOAD.bytes ? 24 : 16, bytes = writeWav(channels, { bits }); return { bytes, why: tooBig(seconds, bytes.length) };
}
const shaOf = async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
/** Both sides the same: one is enough, and half as large. */
const slim = ([l, r]) => { for (let i = 0; i < l.length; i++) if (Math.abs(l[i] - r[i]) > 1e-6) return [l, r]; return [l]; };

/**
 * What goes into the file for Studio, for the button here and for Claude's export_file (sound-claude.js): { layout, keys (null: without the animation), bare (why, in words), missing (sounds without an id) } or { why }.
 * o: part ("work" | "all"), mixed. step(0 to 1) may throw to stop it.
 */
export async function planFile(doc, { part, mixed, ends = false }, step) {
	const layout = layoutOf(doc, { part, mixed }), why = whyNot(layout); if (why) return { why };
	const missing = layout.sounds.filter((x) => x.roblox === null); if (app.isScene(doc)) return { layout, keys: null, bare: "A scene holds no Roblox animation, so only the sounds are in it.", missing };
	const p = await prepare(doc, { part, parts: "used", sounds: true, ends }, step); return { layout, keys: p.why ? null : p.result, bare: p.why ? `Only the sounds are in it. ${p.why}` : "", missing };
}
/** Writes it, in pieces of about a megabyte: send(bytes). priority: a name of PRIORITIES. */
export async function writeFile(doc, plan, priority, send, check = () => { }) {
	const text = new TextEncoder(), animation = plan.keys && sequence(plan.keys, { name: doc.meta.name, loop: doc.comp.loop, priority: PRIORITIES.find(([n]) => n === priority)[1] }); let some = "";
	for (const piece of write(plan.layout, animation)) { some += piece; if (some.length > 1 << 20) { await send(text.encode(some)); some = ""; await breathe(); check(); } }
	await send(text.encode(some)); check();
}
export const stepsFor = (plan) => (plan.bare ? STEPS_BARE : STEPS).join("\n");

/** Opens it. Resolves when it is closed. */
export async function openToRoblox(hub) {
	if (document.querySelector("[data-dialog=\"sound-roblox\"]")) return;
	const doc0 = hub.doc(); if (!soundOf(doc0).clips.length) { await hub.message("To Roblox Studio", "There is no sound in this project yet."); return; }
	const list = await known(); if (hub.doc() !== doc0) return;
	const back = make("div", "modal"), box = make("div", "dialog rbx-dialog"); box.dataset["dialog"] = "sound-roblox"; box.append(make("h2", "", "To Roblox Studio")); const middle = make("div", "rbx-mid"); // scrolls; the buttons below it stay in sight
	const { comp } = doc0, cut = comp.workArea[0] > 0 || comp.workArea[1] < comp.length, scene = app.isScene(doc0); if (!cut) last.part = "work";
	const row = (label, name, choices, value) => { const r = make("div", "row"), l = make("label", "lbl", label), s = make("select", "view-select"); s.dataset["rbx"] = name; s.id = l.htmlFor = `rbx-${name}`; for (const [v, text] of choices) { const o = make("option", "", text); o.value = v; s.append(o); } s.value = value; r.append(l, s); middle.append(r); s.addEventListener("change", () => { last[name] = name === "mixed" ? s.value === "mix" : s.value; draw(); }); return r; };
	row("Sounds", "mixed", [["each", "Separate Sounds"], ["mix", "One Mixed Sound"]], last.mixed ? "mix" : "each");
	row("Frames", "part", [["work", `Work Area (${Math.round(comp.workArea[0] * comp.fps)} to ${Math.round(comp.workArea[1] * comp.fps)})`], ["all", `All (0 to ${Math.round(comp.length * comp.fps)})`]], last.part).hidden = !cut;
	row("Priority", "priority", PRIORITIES.map(([n]) => [n, n]), last.priority).hidden = scene;
	const about = make("div", "hint rbx-about"), body = make("div", "rbx-body"), notes = make("div", "hint rbx-notes"), meter = make("div", "meter"), fill = make("i"), says = make("div", "hint rbx-says"); says.setAttribute("role", "status"); meter.append(fill); meter.hidden = true; meter.setAttribute("role", "progressbar"); meter.setAttribute("aria-label", "Progress");
	const rules = make("div", "hint rbx-rules", RULES), buttons = make("div", "row buttons"), go = make("button", "btn", "Export for Roblox Studio…"), direct = make("button", "btn", "Send to Studio…"), no = make("button", "btn", "Cancel"); direct.title = "Puts the sounds straight into a place that is open in Roblox Studio, without a file"; go.title = "Makes one file with the sounds and when each one plays, to drag into Roblox Studio"; direct.dataset["rbx"] = "send"; go.dataset["rbx"] = "save"; no.dataset["rbx"] = "cancel"; buttons.append(go, direct, no); middle.append(about, body, notes, rules); box.append(middle, meter, says, buttons);

	let job = null, layout = null;
	const tell = (text) => { says.textContent = text; }, step = (share, text) => { fill.style.setProperty("--p", `${(100 * share).toFixed(1)}%`); meter.setAttribute("aria-valuenow", String(Math.round(100 * share))); if (text) tell(text); };
	/** Something that takes a while: everything rests but Cancel, which ends it. */
	const working = async (what, run) => {
		if (job) return null; const mine = job = { stop: false }, check = () => { if (mine.stop) throw new Stopped(); }; lock(); meter.hidden = false; step(0, what);
		try { return await run(check); } catch (e) { if (e instanceof Stopped || e.message === "This export was stopped.") said("Stopped. Nothing was kept."); else { console.error(e); said(e.message); } return null; } finally { job = null; meter.hidden = true; if (box.isConnected) draw(); }
	};
	const lock = () => { for (const n of box.querySelectorAll("button,select,input")) if (n !== no && !n.matches(".modal-close")) n.disabled = true; };

	/** An id that was typed, pasted or taken from a suggestion. */
	const setId = (x, text) => {
		const id = text.trim() === "" ? null : readId(text); if (id === null && text.trim() !== "") return false;
		if (id === x.roblox) return true;
		if (x.id === "mix") hub.edit((d) => hub.edits.setMaster(d, { roblox: id, robloxOf: id === null ? "" : layout.print }), "Roblox id"); else hub.edit((d) => hub.edits.setFile(d, x.id, { roblox: id }), "Roblox id");
		return true;
	};
	/** One sound: its name, how often it is used, its id, and what could stand in for it. */
	const soundRow = (x) => {
		const r = make("div", "rbx-sound"), top = make("div", "rbx-line"), name = make("span", "rbx-name", x.id === "mix" ? "The Mixed Sound" : x.name), use = make("span", "rbx-use", `${x.baked && x.id !== "mix" ? "baked, " : ""}${x.uses > 1 ? `${x.uses} times, ` : ""}${tidy(x.length)} s`), id = make("input", "txt hk-search"), bad = make("div", "err"); // hk-search: the id is kept at once, so closing has nothing to ask about
		id.type = "text"; id.spellcheck = false; id.placeholder = "No ID yet"; id.value = x.roblox === null ? "" : String(x.roblox); id.setAttribute("aria-label", `Roblox ID of ${name.textContent}`); id.title = "The number, rbxassetid://… or the link from create.roblox.com"; id.dataset["id"] = x.id; name.title = name.textContent;
		const take = () => { if (!setId(x, id.value)) { id.classList.add("bad"); bad.textContent = "That is no ID. Paste the number, rbxassetid:// with the number, or the link from create.roblox.com."; } else { id.classList.remove("bad"); bad.textContent = ""; } };
		id.addEventListener("change", take); id.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); take(); } });
		top.append(name, use, id); r.append(top, bad);
		const f = x.roblox === null && !x.baked ? soundOf(hub.doc()).files.find((y) => y.id === x.id) : null, could = f ? suggest(f, list) : [];
		if (could.length) {
			const l = make("div", "rbx-could"); l.append(make("span", "hint", "Suggestions:"));
			for (const s of could) { const b = make("button", "btn", s.name); b.title = `Use ${s.id}: ${s.why}. Chosen by name and length only, so listen to it in Studio first.`; b.setAttribute("aria-label", `Use the suggestion ${s.name} for ${x.name}`); b.addEventListener("click", () => setId(x, String(s.id))); l.append(b); }
			r.append(l);
		}
		return r;
	};
	const bakeRow = (b) => {
		const r = make("div", "rbx-bake"), text = make("div", "rbx-why"), name = make("div", "rbx-name", `${b.name}${b.clips.length > 1 ? ` (${b.clips.length} clips)` : ""}`), sentences = make("div", "hint", b.file ? "Baked: the sound has all of it in it now." : b.why.join(" ")); text.append(name, sentences); r.append(text);
		if (!b.file) { const go = make("button", "btn", "Bake…"); go.title = "Make one sound of it with everything in it, to upload"; go.setAttribute("aria-label", `Bake ${b.name}`); go.addEventListener("click", () => void bake([b])); r.append(go); } return r;
	};
	const head = (text, button) => { const h = make("div", "rbx-head"); h.append(make("h3", "", text)); if (button) h.append(button); return h; };

	function draw() {
		const doc = hub.doc(), { mixed, part } = last, focus = document.activeElement?.dataset?.["id"]; layout = layoutOf(doc, { part, mixed }); const bakes = mixed ? [] : bakesOf(doc, { part }), open = bakes.filter((b) => !b.file), why = whyNot(layout), missing = layout.sounds.filter((x) => x.roblox === null).length;
		about.textContent = mixed ? "Everything baked into one sound: it sounds as it does here, but gets higher or lower when the animation runs at another speed." : "Each sound by itself: stays right at any speed, and the same sounds can be used in other animations.";
		body.replaceChildren();
		if (!why) {
			let button = null; if (mixed) { button = make("button", "btn", "Export the Mixed Sound…"); button.dataset["rbx"] = "mix"; button.addEventListener("click", () => void saveMix()); }
			body.append(head(mixed ? "Sound and ID" : `Sounds and IDs${missing ? ` (${missing} without)` : ""}`, button)); const l = make("div", "rbx-list"); l.append(...layout.sounds.map(soundRow)); body.append(l);
			if (bakes.length) { let all = null; if (open.length > 1) { all = make("button", "btn", "Bake All…"); all.dataset["rbx"] = "bake-all"; all.addEventListener("click", () => void bake(open)); } body.append(head("What Roblox can't copy", all)); const m = make("div", "rbx-list"); m.append(...bakes.map(bakeRow)); body.append(m); }
		}
		const plain = [...new Set(layout.voices.flatMap((v) => v.exact === true || v.bake ? [] : v.exact))]; notes.textContent = [...mixed ? [] : plain, ...layout.notes].join("\n");
		if (why) tell(why); else if (!says.textContent || says.dataset["auto"] === "1") { tell(missing ? `${say(missing, "sound has", "sounds have")} no ID yet and ${missing === 1 ? "stays" : "stay"} silent until ${missing === 1 ? "it has" : "they have"} one. You can also paste ${missing === 1 ? "it" : "them"} in Studio later.` : ""); says.dataset["auto"] = "1"; }
		for (const n of box.querySelectorAll("button,select,input")) n.disabled = false; go.disabled = direct.disabled = !!why; if (job) lock();
		if (focus) [...body.querySelectorAll("input")].find((n) => n.dataset["id"] === focus)?.focus();
	}
	const said = (text) => { says.dataset["auto"] = "0"; tell(text); };

	/** Mixes from `from` to `to` (samples) and what rings on. */
	const mix = (doc, audio, from, to, tail, only, check, moved) => mixdown({ sound: soundOf(doc), fps: doc.comp.fps, audio, from, to, tail, only, progress: async (p) => { moved(p); await breathe(); check(); return true; } });
	const ready = async (doc, check) => { const { audio, lost } = await soundsReady(doc, check); if (lost.length) throw new Error(`${lost.join(" ")} Find it first (Sound view > Library).`); return audio; };
	/** Clips with everything they go through, each as one WAV; then they are known to the document, waiting for their id. */
	const bake = (wanted) => working("Baking…", async (check) => {
		const doc = hub.doc(), audio = await ready(doc, check), names = namer(), one = wanted.length === 1, made = [], calls = wanted.map((b) => names(b.name));
		const got = await window.results.begin(one ? "wav" : "clips", one ? calls[0] : `${doc.meta.name} for Roblox`, { path: null, tab: -1 }, { for: "roblox" }); if (!got) { said(""); return; }
		try {
			for (const [i, b] of wanted.entries()) {
				const sides = slim(await mix(doc, audio, b.from, b.to, b.tail, { clip: b.clips[0] }, check, (p) => step((i + p) / wanted.length, `Baking ${b.name}…`))), { bytes, why } = wavOf(sides); if (why) throw new Error(`${b.name}: ${why}`);
				if (one) await window.results.write(got.id, bytes, null); else await window.results.sound(got.id, `${calls[i]}.wav`, bytes, null); made.push({ b, bytes, frames: sides[0].length, channels: sides.length, sha: await shaOf(bytes) }); check();
			}
			const end = await window.results.end(got.id), where = (i) => one ? `${end.folder}\\${end.name}` : `${end.folder}\\${end.name}\\${calls[i]}.wav`;
			hub.edit((d) => { for (const [i, m] of made.entries()) { d = hub.edits.addFile(d, { sha: m.sha, name: m.b.name, ext: "wav", frames: m.frames, channels: m.channels, path: where(i), source: { place: BAKED, title: m.b.print, author: "", license: "", credit: "", url: "" } }).doc; } return d; }, one ? "bake a sound for Roblox" : "bake sounds for Roblox");
			said(`${one ? `${end.name} is` : `${say(made.length, "sound")} are in the folder ${end.name}`} in ${end.folder}. Upload ${one ? "it" : "them"} to Roblox and paste ${one ? "its ID" : "their IDs"} above.`);
		} catch (e) { await window.results.stop(got.id).catch((x) => console.warn("the half file:", x.message)); throw e; }
	});
	const saveMix = () => working("Mixing…", async (check) => {
		const doc = hub.doc(), now = layoutOf(doc, { part: last.part, mixed: true }), range = rangeOf(doc, last.part), audio = await ready(doc, check); const got = await window.results.begin("wav", `${doc.meta.name} Mix`, { path: null, tab: -1 }, { for: "roblox" }); if (!got) { said(""); return; }
		try {
			const from = Math.round(range.from * RATE), to = Math.round(range.to * RATE), sides = slim(await mix(doc, audio, from, to, Math.max(0, now.voices[0].length - (to - from) / RATE), null, check, (p) => step(p, "Mixing…"))), { bytes, why } = wavOf(sides); if (why) throw new Error(why);
			await window.results.write(got.id, bytes, null); check(); const end = await window.results.end(got.id); said(`${end.name} is in ${end.folder}. Upload it to Roblox and paste its ID above.`);
		} catch (e) { await window.results.stop(got.id).catch((x) => console.warn("the half file:", x.message)); throw e; }
	});

	/** The file for Studio: the animation with its keys, the sounds, the timings and what plays them. */
	const save = () => working("Working out the keys…", async (check) => {
		const doc = hub.doc(), plan = await planFile(doc, last, (done) => { check(); step(done, `Working out the keys… ${Math.floor(100 * done)} %`); }); check(); if (plan.why) throw new Error(plan.why);
		const got = await window.results.begin("roblox", doc.meta.name, { path: null, tab: -1 }, { for: "roblox" }); if (!got) { said(""); return; }
		let end;
		try {
			await writeFile(doc, plan, last.priority, (b) => window.results.write(got.id, b, null), check); end = await window.results.end(got.id);
		} catch (e) { await window.results.stop(got.id).catch((x) => console.warn("the half file:", x.message)); throw e; }
		return { end, plan };
	});

	await new Promise((resolve) => {
		let gone = false; const off = [hub.on("doc", () => { if (!job && box.isConnected) draw(); }), hub.on("tab", () => done())];
		const done = () => { if (gone) return; gone = true; if (job) job.stop = true; for (const f of off) f(); back.remove(); resolve(); };
		const leave = () => { if (job) job.stop = true; else done(); };
		go.addEventListener("click", async () => {
			const r = await save(); if (!r) return; done();
			const text = [`In ${r.end.folder}`, r.end.other ? `The name you picked was taken or in use, so it is called ${r.end.name}.` : "", r.plan.bare, r.plan.missing.length ? `${say(r.plan.missing.length, "sound has", "sounds have")} no ID yet: paste ${r.plan.missing.length === 1 ? "it" : "them"} here and export again, or in Studio into Asset of the AudioPlayer in the folder Sounds.` : "", "", stepsFor(r.plan)].filter((x, i) => x || i === 4).join("\n");
			if (await app.showMessage(`Exported ${r.end.name}`, text, ["Show in Folder", "Close"], 1) === "Show in Folder") await window.results.show();
		});
		direct.addEventListener("click", async () => { const text = await openSendToStudio(hub, last); if (text === false || gone) return; done(); await app.showMessage("Sent to Roblox Studio", text, ["Close"]); });
		no.addEventListener("click", leave);
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") leave(); });
		says.dataset["auto"] = "1"; draw(); back.append(box); document.body.append(back); (body.querySelector("input:placeholder-shown") ?? go).focus();
	});
}

/** What is set for a set of versions: [its name in Roblox, label, step, tip]. */
const SET_ROWS = [
	["Volume", "Volume", .1, "How loud every one of them is: 1 as it is, 2 twice as much (6 dB)"], ["MostAtOnce", "At Once, at Most", 1, "When more would play, the oldest one stops"], ["PitchSpread", "Pitch Spread (half tones)", .1, "Each time up to this much higher or lower, on top of the versions"],
	["VolumeSpread", "Volume Spread (dB)", .5, "Each time up to this much louder or quieter"], ["Nearest", "Nearest (studs)", 1, "Up to here it is as loud as it is"], ["Farthest", "Farthest (studs)", 10, "From here on it is silent, unless the curve is Natural"]
];
/** One way to call it, for the script of the game. `name`: the folder's name. */
const callOf = (name) => `local Sounds = require(game:GetService("ReplicatedStorage")[${JSON.stringify(folderOf(name))}].SoundSet)\nSounds.play(character.PrimaryPart) -- from there, for this player\nSounds.play() -- without a place, for menus`;
/**
 * A set of versions for Roblox Studio (studio/sound-more/versions.js): the WAVs to upload, their ids, how they are played, and the file. sounds: [{ name, channels }]; kept: { ids: Map from a sound's own sum to its id, settings }, so that
 * it is all there again when the window is opened the next time. Resolves when it is closed.
 */
export async function openSetToRoblox(hub, { name, sounds, kept }) {
	if (document.querySelector("[data-dialog=\"sound-roblox-set\"]")) return;
	const list = []; for (const x of sounds) { const sides = slim(x.channels), { bytes, why } = wavOf(sides); list.push({ name: x.name, length: sides[0].length / RATE, bytes, why, sha: await shaOf(bytes) }); }
	const back = make("div", "modal"), box = make("div", "dialog rbx-dialog"); box.dataset["dialog"] = "sound-roblox-set"; const middle = make("div", "rbx-mid"); middle.append(make("div", "hint rbx-about", `${say(list.length, "version")} with a small script that plays them in a random order, all once before any comes again. Upload the sounds, paste their IDs here, then export the file for Studio.`));
	const head = make("div", "rbx-head"), title = make("h3", ""), wavs = make("button", "btn", "Export the Sounds…"), rows = make("div", "rbx-list"), second = make("div", "rbx-head"), grid = make("div", "rbx-set"), says = make("div", "hint rbx-says"), buttons = make("div", "row buttons"), go = make("button", "btn", "Export for Roblox Studio…"), no = make("button", "btn", "Cancel"); says.setAttribute("role", "status"); wavs.title = "One folder with a WAV of each, to upload"; go.title = "Makes one file with the versions and the script that plays them, to drag into Roblox Studio"; wavs.dataset["rbx"] = "wavs"; go.dataset["rbx"] = "save"; no.dataset["rbx"] = "cancel"; head.append(title, wavs); second.append(make("h3", "", "How It Plays")); buttons.append(go, no); middle.append(head, rows, second, grid, make("div", "hint rbx-rules", RULES)); box.append(make("h2", "", `${name} to Roblox Studio`), middle, says, buttons);
	const counted = () => { const n = list.filter((x) => !kept.ids.has(x.sha)).length; title.textContent = `Sounds and IDs${n ? ` (${n} without)` : ""}`; return n; };
	for (const x of list) {
		const r = make("div", "rbx-sound"), line = make("div", "rbx-line"), called = make("span", "rbx-name", x.name), id = make("input", "txt hk-search"), bad = make("div", "err", x.why ?? ""); called.title = x.name; id.type = "text"; id.spellcheck = false; id.placeholder = "No ID yet"; id.value = String(kept.ids.get(x.sha) ?? ""); id.setAttribute("aria-label", `Roblox ID of ${x.name}`); id.title = "The number, rbxassetid://… or the link from create.roblox.com"; id.dataset["id"] = x.name;
		const take = () => { const text = id.value.trim(), n = text === "" ? null : readId(text), wrong = n === null && text !== ""; id.classList.toggle("bad", wrong); bad.textContent = wrong ? "That is no ID. Paste the number, rbxassetid:// with the number, or the link from create.roblox.com." : x.why ?? ""; if (!wrong) { if (n === null) kept.ids.delete(x.sha); else kept.ids.set(x.sha, n); counted(); } };
		id.addEventListener("change", take); id.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); take(); } }); line.append(called, make("span", "rbx-use", `${tidy(x.length)} s`), id); r.append(line, bad); rows.append(r);
	}
	const fields = new Map(), shown = () => { const now = setSettings(kept.settings); for (const [k, f] of fields) f.value = String(now[k]); }, change = (k, v) => { kept.settings = setSettings({ ...setSettings(kept.settings), [k]: v }); shown(); };
	for (const [k, label, step, tip] of SET_ROWS) { const l = make("label", "", label), f = make("input", "txt hk-search"); f.type = "number"; [f.min, f.max] = SET_LIMITS[k].map(String); f.step = String(step); l.title = tip; f.dataset["set"] = k; f.addEventListener("change", () => change(k, f.value.trim() === "" ? NaN : Number(f.value))); fields.set(k, f); l.append(f); grid.append(l); }
	{ const l = make("label", "", "Curve"), f = make("select", "view-select"); f.dataset["set"] = "Curve"; l.title = "How it gets quieter with the distance. The page Distance lets you hear it"; for (const [v, text, tip] of CURVES) { const o = make("option", "", text); o.value = v; o.title = tip; f.append(o); } f.addEventListener("change", () => change("Curve", f.value)); fields.set("Curve", f); l.append(f); grid.append(l); } shown(); counted();

	let job = null; const working = async (run) => {
		if (job) return null; const mine = job = { stop: false }, check = () => { if (mine.stop) throw new Stopped(); }; go.disabled = wavs.disabled = true;
		try { return await run(check); } catch (e) { if (e instanceof Stopped || e.message === "This export was stopped.") says.textContent = "Stopped. Nothing was kept."; else { console.error(e); says.textContent = e.message; } return null; } finally { job = null; go.disabled = wavs.disabled = false; }
	};
	/** One export from begin to end; a half one is thrown away. */
	const out = async (kind, called, fillIt) => { const got = await window.results.begin(kind, called, { path: null, tab: -1 }, { for: "roblox" }); if (!got) return null; try { await fillIt(got.id); return await window.results.end(got.id); } catch (e) { await window.results.stop(got.id).catch((x) => console.warn("the half file:", x.message)); throw e; } };
	await new Promise((resolve) => {
		let gone = false; const off = hub.on("tab", () => done()), done = () => { if (gone) return; gone = true; if (job) job.stop = true; off(); back.remove(); resolve(); }, leave = () => { if (job) job.stop = true; else done(); };
		wavs.addEventListener("click", () => void working(async (check) => { const big = list.find((x) => x.why); if (big) throw new Error(`${big.name}: ${big.why}`); const end = await out("clips", `${name} for Roblox`, async (id) => { for (const x of list) { await window.results.sound(id, `${x.name}.wav`, x.bytes, null); check(); } }); says.textContent = end ? `${say(list.length, "sound")} ${list.length === 1 ? "is" : "are"} in the folder ${end.name} in ${end.folder}. Upload ${list.length === 1 ? "it" : "them"} to Roblox and paste ${list.length === 1 ? "its ID" : "their IDs"} above.` : ""; }));
		go.addEventListener("click", async () => {
			const end = await working(async (check) => { const given = list.map((x) => ({ name: x.name, length: x.length, roblox: kept.ids.get(x.sha) ?? null })), why = setWhy(given); if (why) throw new Error(why); return out("roblox", name, async (id) => { await window.results.write(id, new TextEncoder().encode(writeSet({ name, sounds: given, settings: kept.settings })), null); check(); }); }); if (!end) return; const missing = counted(); done();
			const text = [`In ${end.folder}`, end.other ? `The name you picked was taken or in use, so it is called ${end.name}.` : "", missing ? `${say(missing, "sound has", "sounds have")} no ID yet and ${missing === 1 ? "is" : "are"} left out when it plays: paste ${missing === 1 ? "it" : "them"} here and export again, or in Studio into the attribute AssetId of the sound in the folder Sounds.` : "", "", "In Roblox Studio:", "1. Drag the file from its folder into the 3D view, then move the folder it makes from Workspace to ReplicatedStorage.", "2. In a LocalScript:", callOf(name), "3. Click the folder to change how it plays: volume, spread, distance and how many at once are attributes."].filter((x, i) => x || i === 3).join("\n");
			if (await app.showMessage(`Exported ${end.name}`, text, ["Show in Folder", "Close"], 1) === "Show in Folder") await window.results.show();
		});
		no.addEventListener("click", leave); box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") leave(); }); back.append(box); document.body.append(back); (rows.querySelector("input:placeholder-shown") ?? go).focus();
	});
}
