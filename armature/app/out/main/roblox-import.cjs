"use strict";
// Animations out of Roblox (docs/roblox.md, "Import"): from a file (.rbxm, .rbxmx), from a place that is open in Roblox Studio, or by an id, which that open Studio loads. For the window (studio/import-roblox.js) and for Claude's tools
// (studio-tools.cjs). Everything that is read is data from outside: shared/roblox-read.mjs checks it. Nothing in a place changes, and nobody's sign-in is read or asked for: what Studio may not load stays closed.
const fs = require("node:fs"), path = require("node:path"), { fork } = require("node:child_process");
const ENDS = [".rbxm", ".rbxmx"], read = () => import("../shared/roblox-read.mjs"), rest = () => new Promise((r) => setImmediate(r));
const text = (v, n) => typeof v === "string" ? v.replace(/[\s\0-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, n) : "", sure = (v) => Number.isFinite(v) && v >= 0 ? v : 0, UNKNOWN = "Roblox Studio answered in a way that Armature doesn't know.";
const say = (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`, upper = (s) => s[0].toUpperCase() + s.slice(1), sentence = (s) => /[.!?]$/.test(s) ? upper(s) : `${upper(s)}.`;
/** The sentences of studio-link.cjs are about sending; for reading they say the same without it. */
const reading = (r) => r.why ? { ...r, why: r.why.replace(/ Nothing was sent\./, "").replace("and send again", "and try again").trim() } : r;
const STOPPED = "Stopped.", PRIORITY = { 0: "Idle", 1: "Movement", 2: "Action", 3: "Action2", 4: "Action3", 5: "Action4", 1000: "Core" };
const CLOSED = "Roblox doesn't let the person who is signed in to Roblox Studio use this animation: it belongs to somebody else and isn't public, or it was taken down. Ask its maker for the file (in Studio: right-click the animation, Save to File…).";

/** The longest one answer of the reading process may take (ms), the memory it may have (MB), and how long it stays when nothing more is asked of it (ms). The largest files of the owner's take a second and a third of it. */
const SLOWEST = 60000, ROOM = 1024, IDLE = 20000;
/** The process that reads: Electron's own kind in the app, a plain one in tests. Electron's hands a limit of memory on to the engine only this way. */
function starts(file = path.join(__dirname, "roblox-reader.cjs")) {
	const room = `--max-old-space-size=${ROOM}`; if (process.type !== "browser") { const p = fork(file, [], { execArgv: [room], serialization: "advanced" }); return { on: (e, f) => p.on(e, f), send: (m) => p.send(m), kill: () => p.kill() }; }
	const p = require("electron").utilityProcess.fork(file, [], { execArgv: [`--js-flags=${room}`], serviceName: "Armature file reader" }); return { on: (e, f) => p.on(e, f), send: (m) => p.postMessage(m), kill: () => { if (!p.kill()) p.once("spawn", () => p.kill()); } }; // before it is up, Electron's kill does nothing
}
/**
 * What a file or an answer of Studio has; first: { bytes } or { json }. All of it is read, and made into animations, in a process of its own (roblox-reader.cjs). That ends when nobody asked for a while; the next question starts it again.
 * list(): what shared/roblox-read.mjs says about each, with show() (the animation as it was read) and make(o) (see `docFrom`; text: true gives its file's text, else its document). stop(): what is asked now ends with "Stopped.". end(): all
 * of it is let go. Every promise fails with a sentence.
 */
function reads(first) {
	let p = null, waits = null, idle = null, turn = Promise.resolve();
	const over = (why) => { const was = p, w = waits; p = waits = null; clearTimeout(idle); clearTimeout(w?.timer); was?.kill(); w?.no(new Error(why)); };
	const send = (m, slow) => new Promise((yes, no) => { if (!p) { no(new Error(STOPPED)); return; } waits = { yes, no, timer: setTimeout(() => over(slow), SLOWEST) }; p.send(m); });
	const start = async () => {
		const mine = p = starts(); let up = false; const died = (what, e) => { if (p !== mine) return; console.error(`roblox file: the reader ${what}`, e); over(up ? "this file can't be read: it is broken, or takes more memory than Armature gives to one" : "the part of Armature that reads it did not start. Start Armature again and try once more"); };
		mine.on("spawn", () => { up = true; }); mine.on("error", (e) => died("failed", e)); mine.on("exit", (code) => died("ended", code)); mine.on("message", (m) => { if (p !== mine || !waits) return; const w = waits; waits = null; clearTimeout(w.timer); w.yes(m); });
		const r = await send(first, "this file takes too long to read"); if (r.why) { over(""); throw Object.assign(new Error(r.why), { no: r.no }); } return r.list;
	};
	const ask = (run) => { const one = turn.then(async () => { clearTimeout(idle); if (!first) throw new Error("this list is no longer the newest. Look again"); try { return await run(); } finally { if (p) idle = setTimeout(() => over(""), IDLE); } }); turn = one.catch(() => { }); return one; };
	const answer = (m, slow) => ask(async () => { if (!p) await start(); const r = await send(m, slow); if (r.why) throw new Error(r.why); return r; });
	return {
		list: () => ask(async () => (await start()).map((x, n) => ({ ...x, show: async () => (await answer({ show: n }, "this file takes too long to read")).animation, make: (o) => answer({ make: n, base: o.base(o.name, o.weapon ?? null, o.author, `Imported from Roblox: ${x.name}.`), fps: o.fps, text: o.text === true }, "it takes too long to make an animation of this") }))),
		stop: () => over(STOPPED), end: () => { first = null; over(STOPPED); }
	};
}
/** The animations of a file's bytes: { list, end }, see `reads`. Whoever asks calls end() when done. */
async function inFile(bytes) { const r = reads({ bytes: new Uint8Array(bytes) }); try { return { list: await r.list(), end: r.end }; } catch (e) { r.end(); throw e; } }
/** An id out of what somebody types or pastes: digits, rbxassetid://…, or a link to roblox.com. Null when there is none. */
function idOf(typed) {
	const s = typeof typed === "string" ? typed.trim().slice(0, 2000) : "", m = /^(\d{1,16})$/.exec(s) ?? /^rbxassetid:\/\/(\d{1,16})$/i.exec(s) ?? (/^(https?:\/\/)?([a-z0-9-]+\.)*roblox\.com\//i.test(s) ? /[?&]id=(\d{1,16})(?!\d)/i.exec(s) ?? /\/(\d{1,16})(?=[/?#]|$)/.exec(s) : null); return m ? m[1].replace(/^0+(?=\d)/, "") : null;
}
/** What an open place has: { list: [{ name, where, nth, kind, rig, length, keys }], ids: [{ name, where, id }], more } or { why }. link: studio-link's `read`. */
async function inPlace(link, key) {
	const { rigOf } = await read(), { readText } = await import("../shared/roblox-luau.mjs"), r = reading(await link.read(key, (page) => readText(null, null, page))); if (r.why) return r; if (!Array.isArray(r.got?.list)) return { why: UNKNOWN }; const seen = new Map();
	const list = r.got.list.slice(0, 200).map((x) => { const where = text(x?.where, 1000), raw = typeof x?.where === "string" ? x.where : "", nth = (seen.get(raw) ?? 0) + 1; seen.set(raw, nth); return { name: text(x?.name, 100) || "Animation", where, raw, nth, kind: x?.kind === "curves" ? "curves" : "keyframes", rig: rigOf((Array.isArray(x?.parts) ? x.parts : []).filter((p) => typeof p === "string")), length: sure(x?.length), keys: sure(x?.keys) }; });
	const ids = (Array.isArray(r.got.ids) ? r.got.ids : []).slice(0, 200).flatMap((x) => { const id = idOf(x?.id); return id ? [{ name: text(x?.name, 100) || "Animation", where: text(x?.where, 1000), id }] : []; }); return { list, ids, more: Math.max(0, sure(r.got.count) - list.length) + Math.max(0, sure(r.got.idCount) - ids.length) };
}
/** What Studio said about one animation (r: what link.read gave, as text): { one, of, end } (see `reads`) or { why }. begun(of) is called as soon as it can be stopped. */
async function given(r, begun, closed = () => "") { if (r.why) return { why: r.why }; const of = reads({ json: r.got }); begun?.(of); try { const [one] = await of.list(); return { one, of, end: of.end }; } catch (e) { of.end(); return { why: closed(e.no) || sentence(reading({ why: text(e.message, 400) }).why) }; } }
/** One animation of an open place. */
async function fromPlace(link, key, where, nth, begun) { const { readText } = await import("../shared/roblox-luau.mjs"); return given(reading(await link.read(key, (page) => readText(where, nth, page), true)), begun); }
/** One animation by its id. */
async function byId(link, key, id, begun) { const { loadText } = await import("../shared/roblox-luau.mjs"); return given(reading(await link.read(key, (page) => loadText(id, true, page), true)), begun, (no) => no === undefined ? "" : refused(no, id)); }
const refused = (no, id) => no === "kind" ? `The id ${id} belongs to something else, not to an animation.` : no === "closed" ? CLOSED : `Roblox Studio could not load the animation ${id}. Check the number, and that Studio is signed in and online.`;
/** What a list says about the animation with this id: { item } or { why }. */
async function aboutId(link, key, id) {
	const R = await read(), { loadText } = await import("../shared/roblox-luau.mjs"), r = reading(await link.read(key, (page) => loadText(id, false, page))); if (r.why) return r; const { got } = r; if (got?.no) return { why: refused(got.no, id) };
	if (typeof got?.name !== "string") return { why: UNKNOWN }; return { item: { name: text(got.name, 100) || `Animation ${id}`, where: `id ${id}`, id, kind: got.kind === "curves" ? "curves" : "keyframes", rig: R.rigOf((Array.isArray(got.parts) ? got.parts : []).filter((p) => typeof p === "string")), length: sure(got.length), keys: sure(got.keys) } };
}

/**
 * An animation that was read (shared/roblox-read.mjs, `checked`) as one of Armature's; the reading process does this. o: { name, author, fps (or none: its own), weapon, base(name, weapon, author, note): an empty animation, at: { poseFromWorld, restPose, poseAt, poseToWorld } }.
 * Gives { doc, report, notes }: notes are sentences about what didn't come along or came otherwise.
 */
async function docFrom(anim, o) {
	const { docOf } = await import("../shared/roblox-doc.mjs"), { doc: got, report } = await docOf(anim, { fps: o.fps, base: o.base(o.name, o.weapon ?? null, o.author, `Imported from Roblox: ${anim.name}.`), kit: o.at }, rest), { fps, length } = got.comp, marks = [], notes = [], inside = anim.marks.filter((m) => m.t <= anim.length + 1e-4), late = anim.marks.length - inside.length, { bent, eased } = anim.odd;
	for (const m of inside) { const t = Math.min(length, Math.round(m.t * fps) / fps), one = marks.find((x) => Math.abs(x.t - t) < .5 / fps); if (!one) marks.push({ t, name: m.name, note: m.note, length: 0 }); else { one.name = `${one.name}, ${m.name}`.slice(0, 100); one.note = [one.note, m.note].filter(Boolean).join("; ").slice(0, 1000); } }
	if (report.baked.length) notes.push(`${report.baked.length === 6 ? "It has" : `${report.baked.join(", ")} ${report.baked.length === 1 ? "has" : "have"}`} a key at nearly every frame, so the keys were set anew; the motion is the same.`);
	if (report.added) notes.push(`${say(report.added, "key was", "keys were")} added where Roblox moves between two keys in another way than Armature.`);
	if (anim.others.length) notes.push(`Left out, because an R6 character has no such parts: ${anim.others.slice(0, 20).join(", ")}${anim.others.length > 20 ? ", …" : ""}.`); if (marks.length < inside.length) notes.push("Events on the same frame became one marker.");
	if (late) notes.push(`${say(late, "event")} after the end ${late === 1 ? "was" : "were"} left out: Roblox never gets there.`); if (bent.length) notes.push(`Some turns of ${bent.join(", ")} also stretch or skew, which a body part can't. The nearest real turn was taken.`);
	if (eased.length) notes.push(`Some keys of ${eased.join(", ")} move on in a way that Armature doesn't know. They came in as Linear.`);
	if (anim.priority !== null && PRIORITY[anim.priority] && anim.priority !== 2) notes.push(`Its priority in Roblox is ${PRIORITY[anim.priority]}. Armature doesn't keep it: choose it again in File > Export… (For Roblox Studio).`); notes.push(...report.warnings.map((w) => sentence(w)));
	return { doc: { ...got, comp: { ...got.comp, loop: anim.loop }, markers: marks.sort((x, y) => x.t - y.t) }, report, notes };
}

/** For the window: `window.robloxImport`. o: { handle, showOpen, link, lookAt, readSlow, allowed, make: what docFrom takes as base, called(name): a name a file may have }. The newest list of each way (file, place, id) stays here until the window closes, older ones are let go; the page picks by the list's turn and a number. */
function registerRobloxImport({ handle, showOpen, link, readSlow, lookAt, allowed, make, called }) {
	let turn = 0, stopped = 0; const lists = new Map(), now = new Set(), drop = (way) => { lists.get(way)?.end?.(); lists.delete(way); };
	const list = (way, l, more = 0, end) => { drop(way); turn++; lists.set(way, { turn, items: l, end }); return { turn, more, items: l.map(({ name, where, kind, rig, length, keys, why, id, known }) => ({ name, where, kind, rig, length, keys, ...why ? { why: sentence(why) } : {}, ...id && !known ? { id } : {} })) }; };
	/** x.stop() is called when the person stops before `run` is through. */
	const during = async (x, run) => { now.add(x); try { return await run(); } finally { now.delete(x); } }, unlessStopped = (p) => { let no; const end = new Promise((_, n) => { no = n; }); return during({ stop: () => no(new Error(STOPPED)) }, () => Promise.race([p, end])); };
	/** What a file has. A refusal names the file, never its folder. */
	const file = async (p, stat) => {
		const no = (why) => ({ file: path.basename(p), why }); let r = null; drop("file");
		try {
			const { LIMITS } = await read(); r = reads({ bytes: new Uint8Array(await unlessStopped(readSlow(p, stat, LIMITS.text, 20000))) }); const l = await during(r, () => r.list()); if (!l.length) { r.end(); return no("There is no animation in this file. In Roblox Studio, right-click the animation itself (a KeyframeSequence or CurveAnimation) and choose Save to File…"); }
			return { file: path.basename(p), ...list("file", l.map((x) => ({ ...x, get: async () => ({ one: x, of: r }) })), 0, r.end) };
		} catch (e) { r?.end(); return no(e.code === "ENOENT" ? "The file is no longer there." : e.code ? `The file could not be read: ${allowed(e)}.` : sentence(e.message)); }
	};
	handle("roblox:file", async () => { const p = await showOpen({ title: "Import from Roblox", filters: [{ name: "Roblox model (.rbxm, .rbxmx)", extensions: ["rbxm", "rbxmx"] }], properties: ["openFile"] }); if (!p) return null; let got; try { got = await unlessStopped(lookAt(p, true)); } catch (e) { return { file: path.basename(p), why: sentence(e.message) }; } return got.why ? { ...got, file: path.basename(p) } : file(p, got.stat); });
	handle("roblox:places", async () => reading(await link.list()));
	/** get of one that Studio gives: what reads its answer can be stopped from the beginning. */
	const asked = (run) => async () => { let of = null; try { return await run((x) => { of = x; now.add(x); }); } finally { now.delete(of); } };
	handle("roblox:place", async (key) => {
		const r = await inPlace(link, key); if (r.why) return r;
		return list("place", [...r.list.map((x) => ({ ...x, get: asked((begun) => fromPlace(link, key, x.raw, x.nth, begun)) })), ...r.ids.map((x) => ({ ...x, kind: "id", rig: "", length: 0, keys: 0, get: asked((begun) => byId(link, key, x.id, begun)) }))], r.more);
	});
	handle("roblox:id", async (key, typed) => { const id = idOf(typed); if (!id) return { why: "That is no animation id. Type its number, or paste its link from roblox.com." }; const r = await aboutId(link, key, id); return r.why ? r : list("id", [{ ...r.item, known: true, get: asked((begun) => byId(link, key, id, begun)) }]); });
	/** One picked animation as the text of a new one: { name, doc, notes, loop, markers } or { why }. */
	handle("roblox:make", async (n, i) => {
		const x = Number.isSafeInteger(i) ? [...lists.values()].find((l) => l.turn === n)?.items[i] : null, mine = stopped; if (!x) return { why: "This list is no longer the newest. Look again." }; let r = null;
		try { r = await x.get(); if (mine !== stopped) return { why: STOPPED }; if (r.why) return { why: r.why }; const name = called(r.one.name), m = await during(r.of, () => r.one.make({ ...make, name, author: "owner", text: true })); return { name, doc: m.text, notes: m.notes, loop: m.loop, markers: m.markers }; } catch (e) { return { why: sentence(e.message) }; } finally { r?.end?.(); }
	});
	const stop = () => { stopped++; link.stop(); for (const x of [...now]) x.stop(); };
	handle("roblox:stop", stop); /** The window is closed: nothing of it stays. */ handle("roblox:close", () => { for (const way of [...lists.keys()]) drop(way); });
	return { file };
}
module.exports = { registerRobloxImport, docFrom, inFile, inPlace, fromPlace, byId, idOf, starts, ENDS };
