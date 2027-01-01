"use strict";
// Reads one Roblox file, or what Roblox Studio said about one animation, and makes Armature's animations of it, in a process of its own (roblox-import.cjs starts it and ends it): nothing large holds anything up, and what is made to
// harm takes only this process with it. Not a thread: ending one of those now and then takes the whole program down (Node 24).
// In: first { bytes } or { json }, then { show: n } or { make: n, base, fps, text }. Out, one for each: { list }, { animation }, { name, loop, priority, markers, report, notes, and text or doc }, or always { why }.
const fs = require("node:fs"), path = require("node:path"), zlib = require("node:zlib"), { createRequire } = require("node:module"), { docFrom } = require("./roblox-import.cjs");
const ODD = "this file can't be read: it is broken, or of a newer kind than Armature knows", SAID = "Roblox Studio answered in a way that Armature doesn't know";
/** The sentence of a refusal, before it a few words of ours. What the engine itself says is no sentence for a person: that goes to the log. */
const sentence = (e, words = "") => { if (e?.constructor === Error && !e.code) return words + e.message; console.error("roblox file:", e); return ODD; };
const CORE = ["core/curves.ts", "core/layer-defs.ts", "core/props.ts", "core/parse-util.ts", "core/doc.ts", "core/rig.ts"]; let sums = null;
/** The sums about a body, and how a file is written, out of index.js. That one can't be loaded here, it would start the app: these of its source files become functions of their own. */
function sumsOf() {
	if (sums) return sums; const main = path.join(__dirname, "index.js"), all = fs.readFileSync(main, "utf8"), heads = [...all.matchAll(/^\/\/ (?:src|node_modules)\/.*$/gm)], cut = (n) => { const i = heads.findIndex((m) => m[0] === `// src/${n}`); if (i < 0) throw new TypeError(`index.js has no ${n}`); return all.slice(heads[i].index, heads[i + 1]?.index); };
	return sums = new Function("require", `${CORE.map(cut).join("\n")}\nreturn { poseFromWorld, restPose, poseAt, poseToWorld, serialize };`)(createRequire(main));
}
/** Gives the answer to one message after the other. */
function reader() {
	let found = []; const first = {
		bytes: (R, m) => { found = R.fromFile(m.bytes, (b, most) => zlib.zstdDecompressSync(b, { maxOutputLength: most })); return { list: found.map(({ read, ...about }) => about) }; },
		json: (R, m) => { let got; try { got = JSON.parse(m.json); } catch (e) { console.error("roblox studio:", e.message); return { why: SAID }; } if (got?.why !== undefined || got?.no !== undefined) return { why: typeof got.why === "string" ? got.why.slice(0, 2000) : SAID, no: got.no }; const a = R.checked(got?.animation ?? null); found = [{ read: () => a }]; return { list: [{ name: a.name }] }; }
	};
	return async (m) => {
		const R = await import("../shared/roblox-read.mjs"); let a; try { if (m.bytes) return first.bytes(R, m); if (m.json !== undefined) return first.json(R, m); a = found[m.show ?? m.make].read(); if (m.show !== undefined) return { animation: a }; } catch (e) { return { why: sentence(e) }; }
		try {
			const kit = sumsOf(), { doc, report, notes } = await docFrom(a, { fps: m.fps, base: () => m.base, at: kit }), text = kit.serialize(doc); if (Buffer.byteLength(text) > R.LIMITS.file) throw new Error(`it would be a file of more than ${R.LIMITS.file / 1048576} MB, which Armature doesn't open or save`);
			return { name: a.name, loop: a.loop, priority: a.priority, markers: doc.markers.length, report, notes, ...m.text ? { text } : { doc } };
		} catch (e) { return { why: sentence(e, "It could not be made into an animation: ") }; }
	};
}
if (process.parentPort) { const answer = reader(); process.parentPort.on("message", async (e) => process.parentPort.postMessage(await answer(e.data))); } else if (require.main === module) { const answer = reader(); process.on("message", async (m) => process.send(await answer(m))); }
module.exports = { reader, sumsOf };
