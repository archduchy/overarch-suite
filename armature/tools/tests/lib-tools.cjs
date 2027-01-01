// Claude's tools as the running program offers them, in plain node and without a window: the main program's own server on a port of this test, with a key and an animations folder of its own. What the window would do (pictures, exports) is a stand-in the test gives.
const path = require("node:path"), fs = require("node:fs"), os = require("node:os"), crypto = require("node:crypto"), { createRequire } = require("node:module");
/** root: app/out. more: what stands in for the window ({ sounds, render, … }). Gives { dir, tools() the list as sent, ask(tool, args) { bad, text, json }, close() }. */
async function open(root, more = {}) {
	const file = path.join(root, "main/index.js"), text = fs.readFileSync(file, "utf8"), end = text.indexOf("// src/main/page-ask.ts"), real = createRequire(file); if (end < 0) throw new Error("the main program is cut up in another way now");
	const none = new Proxy(function () { }, { get: (_, k) => k === Symbol.toPrimitive ? () => "" : none, apply: () => none, construct: () => none });
	const P = new Function("require", "exports", "module", "__dirname", "__filename", `${text.slice(0, end)}\nreturn { startMcp, serialize, serializeScene, parse: parse$2, poseAt, poseToWorld, layerKinds, own: { cfMul, nullLocal, valueAt, setValue, layerDefs, torsoAt: baseTorso, poseToWorld, poseFromWorld, restPose } };`)((n) => n === "electron" ? none : real(n), {}, {}, path.dirname(file), file);
	real("../shared/kinds.mjs").register(P.layerKinds, P.own); real("./ops-120.cjs")(P.layerKinds.base); // as the last lines of the main program do
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-tools-")), token = crypto.randomBytes(32).toString("hex"), put = (name, doc, ext) => { const to = path.join(dir, name, name + ext); fs.mkdirSync(path.dirname(to)); fs.writeFileSync(to, doc); return { ok: true, path: to }; };
	const server = await P.startMcp({ version: "test", root: () => dir, openFiles: () => ({ files: [], active: null }), gameRoot: () => dir, luneExe: () => path.join(dir, "none.exe"), create: async (name, doc) => put(name, P.serialize(doc), ".r6anim"), createScene: async (name, doc) => put(name, P.serializeScene(doc), doc.stage ? ".r6draw" : ".r6scene"),
		newTake: async (of, doc) => { const to = of.replace(/\.r6anim$/, " take 1.r6anim"); fs.writeFileSync(to, P.serialize(doc)); return { ok: true, path: to }; }, write: async (to, doc) => { fs.writeFileSync(to, doc.kind === "scene" ? P.serializeScene(doc) : P.serialize(doc)); return { ok: true, path: to }; }, ...more }, { port: 0, token });
	const send = async (method, params) => { const r = await fetch(`http://127.0.0.1:${server.port}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result; };
	return {
		dir, P, tools: async () => (await send("tools/list", {})).tools,
		async ask(name, args = {}) { const r = await send("tools/call", { name, arguments: args }), t = r.content?.[0]?.text ?? ""; let json = null; if (!r.isError) try { json = JSON.parse(t); } catch { json = null; } return { bad: !!r.isError, text: t, json }; },
		async close() { await server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
	};
}
module.exports = { open };
