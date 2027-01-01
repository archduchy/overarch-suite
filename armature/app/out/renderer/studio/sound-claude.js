// The window's half of Claude's sound tools (main/sound-tools.cjs): reads a sound that only the window can decode, and makes an export from the text of a file. The owner's tabs, time and choice stay as they are.
import { app } from "./app.js";
import * as shots from "./shots.js";
import { hold } from "./flat-pictures.js";
import { video, series, canSound, noSound } from "./encode.js";
import { movingGif } from "./claude-views.js";
import { prepare, save, PRIORITIES, STEPS } from "./to-roblox.js";
import { addBytes, forget } from "./sound-audio.js";
import { usedFiles } from "../../shared/sound-out.mjs";
import { hasSound, isSound, planSound, videoSound, wavSays, writeSounds } from "./sound-export.js";
import { planFile, writeFile, stepsFor } from "./sound-to-roblox.js";

const own = () => window.sounds, bare = (s) => s.replace(/^\uFEFF/, "");
/** A sound that no open document uses doesn't stay in memory. */
const letGo = (sha) => { if (!app.tabs.list().some((t) => t.store.doc.sound?.files.some((f) => f.sha === sha))) forget(sha); };
async function decode({ sha, ext, bytes }) { try { const a = await addBytes(sha, bytes, ext); return { frames: a.frames, channels: a.channels.length, hits: a.hits }; } finally { letGo(sha); } }

/** The samples of a sound that only the window can read, for the main program's worker. `most`: samples of all channels together; the file decides how long it is, not what was said about it. */
async function samples({ sha, ext, bytes, most }) { try { const { channels } = await addBytes(sha, bytes, ext); if (channels[0].length * channels.length > most) throw new Error(`it is longer than the ${Math.round(most / 96000 / 60)} minutes that can be worked on here`); return { channels }; } finally { letGo(sha); } }

/** Everything the document plays, from beside the file that Claude named. */
async function soundsOf(doc, job) {
	const got = new Map(), lost = [];
	for (const f of usedFiles(doc)) {
		try { const b = await own().ofJob(job, f.sha); if (!b) throw new Error("the sound file is missing"); const a = await addBytes(f.sha, b, f.ext); got.set(f.id, { channels: a.channels, frames: a.frames }); } catch (e) { lost.push(`${f.name} is not in it: ${e.message.replace(/\.$/, "")}.`); } finally { letGo(f.sha); }
	}
	return { audio: (id) => got.get(id) ?? null, lost };
}
async function make(q) {
	const text = bare(q.docText), scene = app.isSceneText(text), r = scene ? app.parseScene(text) : app.parse(text); if (!r.ok) throw new Error(`the file could not be read: ${r.error}`);
	const { doc } = r, { results } = window, send = (b, at) => results.write(q.job, b, at), check = () => { }; let told = 0;
	const step = (count) => (n) => { const now = performance.now(); if (now - told > 500) { told = now; void own().progress(q.job, Math.min(1, n / count)); } };
	if (q.kind === "roblox" && !hasSound(doc)) {
		const p = await prepare(doc, { part: q.part, parts: "used", sounds: false, ends: q.ends }, step(1)); if (p.why) throw new Error(p.why); await save(doc, { ...p, priority: PRIORITIES.find(([n]) => n === q.priority)[1] }, (b) => send(b, null), step(p.result.times.length));
		return { ...await results.end(q.job), says: `${p.says}\n${STEPS}`, lost: [] };
	}
	if (q.kind === "roblox") {
		const p = await planFile(doc, { part: q.part, mixed: q.mixed, ends: q.ends }, step(1)); if (p.why) throw new Error(p.why); await writeFile(doc, p, q.priority, (b) => send(b, null));
		return { ...await results.end(q.job), says: [`${p.keys ? "The animation, " : ""}${p.layout.sounds.length} ${p.layout.sounds.length === 1 ? "sound" : "sounds"}, their timings and what plays them. ${p.bare}`.trim(), stepsFor(p)].join("\n"), lost: p.missing.map((x) => `${x.name} has no Roblox id yet and stays silent.`) };
	}
	if (isSound(q.kind)) {
		const p = planSound(doc, { kind: q.kind, part: q.part, bits: q.bits, tail: q.tail }); if (p.why) throw new Error(p.why); const heard = p.wavs ? await soundsOf(doc, q.job) : { audio: null, lost: [] };
		await writeSounds(doc, { ...p, kind: q.kind }, { audio: heard.audio, check, step: step(p.seconds ?? 1), send, sound: (name, b, at) => results.sound(q.job, name, b, at) });
		return { ...await results.end(q.job), says: p.wavs ? wavSays(p) : p.says, lost: heard.lost };
	}
	const flat = app.isFlat(doc), even = (n) => n + n % 2, film = q.kind === "mp4" || q.kind === "webm", small = q.kind === "gif", side = (n) => film ? Math.max(16, even(n)) : n, w = q.w ?? (flat ? side(doc.stage.width) : small ? 480 : 1280), h = q.h ?? (flat ? side(doc.stage.height) : small ? 270 : 720), fps = q.fps ?? (small ? Math.min(25, doc.comp.fps) : doc.comp.fps), times = shots.timesOf(doc.comp, q.part, fps), loud = film && q.heard && hasSound(doc);
	if (loud && !await canSound(q.kind)) throw new Error(noSound(q.kind)); const heard = loud ? await soundsOf(doc, q.job) : { audio: null, lost: [] }, free = flat ? hold(doc) : null;
	try {
		// the precomps are the ones on the disk, not what is open in the owner's tabs
		const missing = await shots.ready(doc), anims = new Map(Object.entries(q.anims ?? {}).map(([src, t]) => [src, app.parse(bare(t))]).filter(([, a]) => a.ok).map(([src, a]) => [src, a.doc]));
		const shoot = shots.camera({ doc, scene: app.isScene(doc), anims }, { w, h, view: q.view, background: q.clear && q.kind === "series" ? null : flat ? doc.stage.background ?? "#ffffff" : window.Look.css("--v3-bg"), grid: false, shadow: true });
		if (small) await movingGif({ w, h, fps, ...times, shoot, send, check, step: step(times.count) }); else if (q.kind === "series") await series({ ...times, shoot, check, step: step(times.count), picture: (b) => results.picture(q.job, b) });
		else await video(q.kind, { w, h, fps, ...times, shoot, send, check, step: step(times.count), again: () => results.again(q.job), sound: loud ? videoSound(doc, heard.audio, { from: times.at(0), count: times.count, fps }) : null });
		return { ...await results.end(q.job), says: `${times.count} pictures, ${+(times.count / fps).toFixed(2)} s, ${w} × ${h}${film ? loud ? ", with sound" : ", without sound" : ""}`, lost: [...missing, ...heard.lost] };
	} finally { free?.(); shots.tidy(); }
}
/** `alone(work)`: runs it while the owner exports nothing, or refuses. */
export const answerClaude = (q, alone) => q.what === "decode" ? decode(q) : q.what === "samples" ? samples(q) : q.what === "export" ? alone(() => make(q)) : Promise.reject(new Error("the window does not know this question"));
