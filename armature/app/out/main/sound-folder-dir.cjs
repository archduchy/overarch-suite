"use strict";
// Asks `dir` for the marks of files (sound-folder-look.cjs), in a thread of its own: Windows holds the thread that starts a program until it has started, a tenth of a second or more each on a busy PC, and the program's own thread has the window
// to serve. A question is { n, file, line, env, ms, most }, its answer { n, out: what came, or null when it failed or took too long }; { n, stop: true } ends one.
const { parentPort } = require("node:worker_threads"), { execFile } = require("node:child_process"), going = new Map();
parentPort.on("message", ({ n, stop, file, line, env, ms, most }) => {
	if (stop) { going.get(n)?.kill(); return; }
	going.set(n, execFile(file, ["/d", "/u", "/c", line], { env, windowsVerbatimArguments: true, windowsHide: true, encoding: "buffer", timeout: ms, maxBuffer: most }, (e, out) => { going.delete(n); parentPort.postMessage({ n, out: e && e.code !== 1 ? null : out }); })); // 1: nothing with that mark
});
