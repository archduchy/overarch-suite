"use strict";
// The button "Send to Studio…" (studio/send-to-studio.js, docs/roblox-sound.md): the sounds of an animation straight into a place that is open in Roblox Studio and that the person picked. Studio brings a program for this,
// StudioMCP.exe, which talks MCP over its input and output. It is started only when the page asks, does one errand and is ended; it opens no port here, and nothing of Studio's settings is touched.
// What the page can do is only this: list the open places, and have the one text of sound-roblox-file.mjs (the same that Claude gets from sound_layout) run in the place that was picked from the last list. The page can't send a text:
// it sends the sounds, they are read here as strictly as those of a file, and the text is made here. What Studio answers is data from outside: checked, cut short, never followed.
const fs = require("node:fs"), path = require("node:path"), zlib = require("node:zlib"), { promisify } = require("node:util"), { spawn, execFile } = require("node:child_process");

const EXE = "StudioMCP.exe", LIMITS = { start: 20000, list: 10000, send: 60000, end: 3000, again: 700 }, MOST = 8 * 1024 * 1024, UNPACKED = 64 * 1024 * 1024, TRIES = 4;
const WHY = {
	moved: "It was changed in Roblox Studio while it was read. Try again.",
	much: "This is more than Armature reads out of Roblox Studio. Save it as a file there (right-click, Save to File…) and import that.",
	missing: "The program that Roblox Studio brings for this was not found on this PC. Start Roblox Studio once, so it can update itself, and try again.",
	none: "No open place was found. Open your place in Roblox Studio first. If it is open, Studio doesn't allow this yet: in Studio, open Assistant > … > Manage MCP Servers and switch on Enable Studio as MCP server.",
	start: "The program that Roblox Studio brings for this could not be started.",
	slow: "Roblox Studio didn't answer in time. Nothing was sent.",
	ended: "The connection to Roblox Studio broke off. Nothing was sent.",
	odd: "Roblox Studio answered in a way that Armature doesn't know. Nothing was sent.",
	gone: "This place is no longer open in Roblox Studio. Nothing was sent.",
	changed: "Another place is open there now. Nothing was sent. Look again and pick the place.",
	playing: "This place is being played. Stop that in Roblox Studio and send again. Nothing was sent.",
	busy: "Armature is still talking to Roblox Studio.",
	stopped: "Stopped. Nothing was sent.",
	unsure: "The sounds were on their way when the connection ended, so look in ReplicatedStorage whether they arrived. Ctrl+Z in Studio takes them back."
};
/** Something that ends the errand with a sentence for the person. `what`: a name in WHY. */
class Fault extends Error { constructor(what, more = "") { super(WHY[what]); this.what = what; this.more = more; } }
/** Studio gives a list back as { "1": …, "2": … }, and an empty one as {} (tried in Studio, tools/roblox/studio-send.mjs): lists again, all the way down. */
const lists = (v) => { if (v === null || typeof v !== "object") return v; if (Array.isArray(v)) return v.map(lists); const k = Object.keys(v); if (k.every((x, i) => x === String(i + 1))) return k.map((x) => lists(v[x])); return Object.fromEntries(k.map((x) => [x, lists(v[x])])); };
const text = (v, most) => typeof v === "string" ? v.replace(/[\s\0-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, most) : "";

/** The program, where Roblox installs it: beside the newest Studio, else beside the folder that Studio itself noted in the registry. Null when it isn't there. */
async function findProgram(env = process.env) {
	const homes = [env.LOCALAPPDATA, env["ProgramFiles(x86)"], env.ProgramFiles].filter(Boolean).map((p) => path.join(p, "Roblox", "Versions")), found = [];
	const look = async (file) => { try { const s = await fs.promises.stat(file); if (s.isFile()) found.push({ file, at: s.mtimeMs }); } catch (e) { if (!["ENOENT", "ENOTDIR"].includes(e.code)) console.warn("studio:", e.message); } };
	for (const home of homes) {
		let names = []; try { names = await fs.promises.readdir(home); } catch (e) { if (!["ENOENT", "ENOTDIR"].includes(e.code)) console.warn("studio:", e.message); }
		for (const n of names) if (/^version-[0-9a-z]+$/i.test(n)) await look(path.join(home, n, EXE));
	}
	if (!found.length && env.SystemRoot) {
		const said = await new Promise((r) => execFile(path.join(env.SystemRoot, "System32", "reg.exe"), ["query", "HKCU\\Software\\Roblox\\RobloxStudio", "/v", "ContentFolder"], { windowsHide: true, timeout: 5000 }, (e, out) => r(e ? "" : out))), m = /ContentFolder\s+REG_SZ\s+(\S.*?)\s*$/m.exec(said);
		if (m && /^[a-z]:[\\/]/i.test(m[1])) await look(path.join(m[1], "..", EXE));
	}
	return found.length ? { file: found.sort((a, b) => b.at - a.at)[0].file, args: [] } : null;
}

/** The program at work: { ask(method, params, ms), tool(name, given, ms, before), stop(fault), end() }. */
function talkTo({ file, args, env }, limits, alive) {
	const p = spawn(file, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], shell: false, ...env ? { env } : {} }), waiting = new Map(); let rest = "", last = "", count = 0, over = null;
	const fail = (fault) => { if (over) return; over = fault; for (const w of waiting.values()) { clearTimeout(w.timer); w.no(fault); } waiting.clear(); };
	const write = (o) => { if (!p.stdin.destroyed && p.stdin.writable) p.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`); };
	p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8"); p.stderr.on("data", (d) => { last = (last + d).slice(-500); });
	p.on("error", (e) => { console.warn("studio:", e.message); fail(new Fault(p.pid ? "ended" : "start", e.message)); });
	p.stdin.on("error", (e) => fail(new Fault("ended", e.message))); // it went away while something was written
	p.on("close", (code) => fail(new Fault("ended", `it ended with ${code}. ${last}`)));
	p.stdout.on("data", (d) => {
		if (over) return; rest += d; if (rest.length > MOST) { fail(new Fault("odd", "too much")); return; }
		for (let i; !over && (i = rest.indexOf("\n")) >= 0;) {
			const line = rest.slice(0, i).trim(); rest = rest.slice(i + 1); if (!line) continue;
			let m; try { m = JSON.parse(line); } catch (e) { fail(new Fault("odd", e.message)); return; } if (m === null || typeof m !== "object") { fail(new Fault("odd", "no message")); return; }
			if (typeof m.method === "string") { if (m.id !== undefined) write(m.method === "ping" ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: "not offered" } }); continue; } // nothing it asks of us is done
			const w = waiting.get(m.id); if (!w) continue; waiting.delete(m.id); clearTimeout(w.timer); if (m.error || m.result === null || typeof m.result !== "object") w.no(new Fault("odd", text(m.error?.message, 300))); else w.yes(m.result);
		}
	});
	const ask = (method, params, ms) => new Promise((yes, no) => { if (over) { no(over); return; } const id = ++count, timer = setTimeout(() => fail(new Fault("slow", method)), ms); waiting.set(id, { yes, no, timer }); write({ id, method, params }); });
	const mine = {
		pid: p.pid,
		async hello() { await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Armature", version: "1" } }, limits.start); write({ method: "notifications/initialized" }); },
		/** The text a tool answers with, and whether it is a refusal. */
		async tool(name, given, ms) { const r = await ask("tools/call", { name, arguments: given }, ms), t = Array.isArray(r.content) ? r.content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n") : null; if (t === null) throw new Fault("odd", "no text"); return { bad: r.isError === true, text: t }; },
		stop: (what) => fail(new Fault(what)),
		/** Its input is closed, which ends it by itself; if it doesn't go it is ended. now: no waiting, the app is closing. */
		end(now = false) {
			fail(new Fault("ended")); if (p.exitCode !== null || p.signalCode !== null || !p.pid) return; if (now) { p.kill(); return; }
			p.stdin.end(); const t = setTimeout(() => p.kill(), limits.end); t.unref(); p.once("exit", () => clearTimeout(t));
		}
	};
	if (p.pid) { alive.add(mine); p.once("exit", () => alive.delete(mine)); } return mine;
}

/** What `list_roblox_studios` says, checked. [{ id, name, where, playing, file, face }]; face and file: what must still be the same when something is sent. */
function placesIn(said) {
	let o; try { o = JSON.parse(said); } catch (e) { throw new Fault("odd", e.message); } if (!Array.isArray(o?.studios)) throw new Fault("odd", "no list");
	const seen = new Set(); return o.studios.slice(0, 100).map((s) => {
		if (typeof s?.id !== "string" || !s.id || s.id.length > 200 || seen.has(s.id)) throw new Fault("odd", "a place without an id of its own"); seen.add(s.id);
		const place = Number.isSafeInteger(s.placeId) && s.placeId > 0 ? s.placeId : 0, file = text(s.file, 400), full = text(s.name, 300), name = full.replace(/ \(placeId: \d+\)$/, "").slice(0, 120) || "A place without a name";
		return { id: s.id, name, where: place ? `Place ${place}` : file && file !== full ? file : "A file on this PC", playing: s.mode !== "Edit", file, face: JSON.stringify([full, place]) };
	});
}

/**
 * find: gives { file, args, env } or null. make(sounds, o): the text to run, { luau } or { why }. One errand at a time.
 * list(): { places: [{ key, name, where, playing }] } or { why }. send(key, sounds, o): { done: { folder, sounds, without, animation, replaced } } or { why }. stop(): ends what is going on. quit(): the app is closing.
 */
function createStudioLink({ find = findProgram, make, limits: given = {} }) {
	const limits = { ...LIMITS, ...given }; let now = null, known = new Map(), turn = 0; const alive = new Set();
	/** One errand: the program is started, does it, and is ended, whatever happens. */
	const errand = async (work) => {
		if (now) return { why: WHY.busy }; const mine = now = { talk: null, sent: "", stopped: false };
		const still = () => { if (mine.stopped) throw new Fault("stopped"); };
		try {
			const at = await find(); still(); if (!at) throw new Fault("missing"); mine.talk = talkTo(at, limits, alive); await mine.talk.hello(); return await work(mine.talk, mine, still);
		} catch (e) {
			if (!(e instanceof Fault)) throw e; if (e.more) console.warn("studio:", e.what, e.more);
			return { why: mine.sent || e.message };
		} finally { mine.talk?.end(); now = null; }
	};
	const places = async (talk) => { const r = await talk.tool("list_roblox_studios", {}, limits.list); if (r.bad) throw new Fault("odd", text(r.text, 300)); return placesIn(r.text); };
	/** What an answer in pieces says (roblox-luau.mjs, `inPieces`): first is the first one, more(page) asks for the next. */
	const whole = async (first, more) => {
		const { size, hash } = first; let all = ""; if (!Number.isSafeInteger(size) || size < 1 || typeof hash !== "string") throw new Fault("odd", "no piece"); if (size > MOST) throw new Fault("much");
		for (let n = 0, p = first; ; p = await more(++n)) { if (p?.hash !== hash || p.size !== size) throw new Fault("moved"); if (typeof p.piece !== "string" || !p.piece) throw new Fault("odd", "an empty piece"); all += p.piece; if (all.length >= size) break; }
		if (all.length !== size) throw new Fault("odd", "too long"); let text; try { text = (await promisify(zlib.zstdDecompress)(Buffer.from(all, "base64"), { maxOutputLength: UNPACKED })).toString("utf8"); } catch (e) { throw new Fault(e.code === "ERR_BUFFER_TOO_LARGE" ? "much" : "odd", e.message); } return text;
	};
	/** Runs one text in the place that was picked, if it is still that place and isn't being played. { got: what it gave back, unchecked } or { why }. asText: an answer in pieces is given as the JSON it is. */
	const inside = async (key, luau, changes, asText = false) => {
		const want = known.get(key); if (!want) return { why: WHY.gone };
		return errand(async (talk, mine, still) => {
			const look = async () => { const x = (await places(talk)).find((x) => x.id === want.id); if (!x) throw new Fault("gone"); if (x.face !== want.face) throw new Fault("changed"); return x; };
			let is = await look(); for (let n = 1; n < TRIES && want.file && !is.file; n++) { await new Promise((r) => setTimeout(r, limits.again)); still(); is = await look(); } // while it is busy, Studio may not say which file it has open
			if (want.file && is.file !== want.file) throw new Fault("changed"); if (is.playing) throw new Fault("playing");
			still(); const run = (code) => talk.tool("execute_luau", { studio_id: want.id, datamodel_type: "Edit", code, timeout: Math.ceil(limits.send / 2000) }, limits.send), pieces = typeof luau === "function";
			mine.sent = changes; const r = await run(pieces ? luau(0) : luau); mine.sent = "";
			if (r.bad) return { why: `Roblox Studio answered: ${text(r.text, 300)}${changes ? " Look whether something changed there; Ctrl+Z in Studio takes it back." : ""}` };
			let got; try { got = lists(JSON.parse(r.text)); } catch (e) { console.warn("studio:", e.message); return { why: changes || WHY.odd }; }
			if (pieces) got = await whole(got, async (n) => { still(); const q = await run(luau(n)); if (q.bad) throw new Fault("odd", text(q.text, 300)); try { return lists(JSON.parse(q.text)); } catch (e) { throw new Fault("odd", e.message); } }); if (pieces && asText) return { got }; if (pieces) try { got = JSON.parse(got); } catch (e) { throw new Fault("odd", e.message); } return typeof got?.why === "string" ? { why: text(got.why, 400) } : { got };
		});
	};
	return {
		list: () => errand(async (talk, mine, still) => {
			let l = []; for (let n = 0; n < TRIES && !l.length; n++) { if (n) await new Promise((r) => setTimeout(r, limits.again)); still(); l = await places(talk); } // right after its start it may not know every Studio yet
			turn++; known = new Map(l.map((x, i) => [`${turn}-${i}`, x])); if (!l.length) throw new Fault("none"); return { places: [...known].map(([key, x]) => ({ key, name: x.name, where: x.where, playing: x.playing })) };
		}),
		async send(key, sounds, o) {
			if (!known.has(key)) return { why: WHY.gone }; const made = await make(sounds, o); if (made.why) return { why: made.why }; const r = await inside(key, made.luau, WHY.unsure); if (r.why) return r; const { got } = r;
			if (typeof got?.folder !== "string" || !Number.isInteger(got.sounds)) return { why: WHY.unsure };
			return { done: { folder: text(got.folder, 300), sounds: got.sounds, without: Array.isArray(got.withoutId) ? got.withoutId.slice(0, 500).map((x) => text(x, 100)) : [], animation: text(got.animationId, 100) !== "", replaced: got.replaced === true } };
		},
		/** For Claude's tools (studio-tools.cjs) and Import from Roblox (roblox-import.cjs): a text of shared/roblox-luau.mjs, never one from outside. changes: what to say when the connection ends while it runs, or "" when it changes nothing. Gives { got } (unchecked) or { why }. */
		run: (key, luau, changes) => inside(key, luau, changes),
		/** For a text that reads and whose answer can be long: make(page) is that text. Gives { got } (unchecked; asText: its JSON, for the process that reads it) or { why }. */
		read: (key, make, asText) => inside(key, make, "", asText),
		stop() { if (!now) return; now.stopped = true; now.talk?.stop("stopped"); },
		quit() { if (now) now.stopped = true; for (const t of alive) t.end(true); }
	};
}

const finite = (v, a, b) => typeof v === "number" && v >= a && v <= b;
/** The text for Studio from what the page sent, read as strictly as a file: { luau } or { why }. sounds: { name, created, fps, length, loop, workArea, sound }. */
async function luauOf(sounds, o) {
	const S = await import("../shared/sound.mjs"), { soundLayout } = await import("../shared/sound-roblox-file.mjs"), fail = (t) => { throw new Error(t); }, w = sounds?.workArea;
	if (typeof sounds?.name !== "string" || !["string", "undefined"].includes(typeof sounds.created) || !finite(sounds.fps, 1, 1000) || !finite(sounds.length, 0, 1e6) || !Array.isArray(w) || !finite(w[0], 0, 1e6) || !finite(w[1], w[0], 1e6)) fail("These sounds can't be read.");
	const doc = { meta: { name: sounds.name, created: sounds.created }, comp: { fps: sounds.fps, length: sounds.length, loop: sounds.loop === true, workArea: [w[0], w[1]] }, sound: S.parse(sounds.sound, { fail }) }, got = soundLayout(doc, { part: o?.part === "all" ? "all" : "work", mixed: o?.mixed === true, luau: true });
	return got.why ? { why: got.why } : { luau: got.luau };
}

/** For the window: `window.studioLink`. stand: in a test the stand-in for Studio's program (tools/tests/lib-studio-stand-in.cjs), or null for none; a test never reaches the real one. */
function registerStudioLink({ handle, stand }) {
	const o = { make: luauOf, ...stand !== undefined ? { find: async () => stand && { file: "node", args: [stand] } } : {} }, link = createStudioLink(o), mine = createStudioLink(o), { quit } = link; // Claude's own, so that neither takes the other's list of places away
	link.forClaude = mine; link.quit = () => { quit(); mine.quit(); };
	handle("studio:list", () => link.list()); handle("studio:send", (key, sounds, o) => link.send(key, sounds, o)); handle("studio:stop", () => link.stop()); return link;
}
module.exports = { createStudioLink, registerStudioLink, findProgram, luauOf, WHY };
