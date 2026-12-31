"use strict";
// How the panels stand, the main process's part: layout.json in the settings folder, and Claude's tool that reads and sets it. What a layout is, and what a broken file still
// gives, is in shared/layout.mjs. A file that couldn't be read whole is kept beside it as layout.unread.json before it is written over, so nothing of it is gone for good.
const fs = require("node:fs"), path = require("node:path");
const { readKept } = require("../shared/layout.mjs");
const MOST = 2e6;

/** file(): layout.json. sync: electron.ipcMain, for the page's first question, answered before it draws anything. ok(event): whether it comes from our window. */
function registerLayout({ handle, sync, ok, file }) {
	let text = null, unread = false;
	/** The file that couldn't be read goes to layout.unread.json. Until that has worked, nothing is written over it. */
	const aside = () => { fs.copyFileSync(file(), path.join(path.dirname(file()), "layout.unread.json")); unread = false; };
	function read() {
		let raw = null, lost = []; const f = file();
		try { if (fs.statSync(f).size > MOST) lost = ["the file is too big"]; else { text = fs.readFileSync(f, "utf8"); raw = JSON.parse(text); } } catch (e) { if (e.code !== "ENOENT") lost = [e instanceof SyntaxError ? "the file is not JSON" : e.message]; }
		const r = readKept(raw); lost = [...lost, ...r.lost];
		if (lost.length) { console.warn("layout.json:", lost.join("; ")); unread = true; try { aside(); } catch (e) { console.warn("layout.unread.json:", e.message); } }
		return { kept: r.kept, lost, ...lost.length ? { aside: !unread } : {} };
	}
	sync.on("layout:get", (e) => { e.returnValue = ok(e) ? read() : null; });
	/** The page hands over all of it; it is built anew from what is right in it. */
	handle("layout:keep", async (raw) => {
		const { kept, lost } = readKept(raw); if (lost.length) throw new Error(`The layout was not saved: ${lost[0]}.`);
		const s = JSON.stringify(kept); if (s === text && !unread) return true;
		if (unread) try { aside(); } catch (e) { if (e.code !== "ENOENT") throw new Error(`the old layout.json can't be read or copied (${e.message}), so it was left as it is.`); unread = false; }
		const f = file(), t = `${f}.${process.pid}.tmp`;
		fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(t, s); fs.renameSync(t, f); text = s; return true;
	});
}

const ABOUT = "How the panels of the app's window are laid out: reads it, and changes it when told what to change. Without arguments it only reads. The answer has the workspaces, every panel "
	+ "(id, name, open, inSight, its place in pixels) and the layout itself: { tree, closed, order, tabs }. A tree is { row:[..], sizes } side by side, { col:[..], sizes } one above the other, or "
	+ "{ tabs:[panel ids], on } a group with one panel in front; a size is a share or { px }. graph and layers are inside timeline, and the sections of the right column inside side, as long as "
	+ "the tree doesn't name them. Change it only when the owner asks for it: it is their window. Files and animations are not touched.";
/** `tool`: how the server gets its tools; `z`: its schemas; `ask`: a question to the page. */
function layoutTool(tool, z, ask) {
	const word = () => z.string().min(1).max(60).optional();
	tool("layout", ABOUT, {
		workspace: word().describe("switch to this workspace: Standard, Animate, Draw 2D, Sound, Small screen or one the owner saved"),
		reset: z.boolean().optional().describe("put the workspace back as it was saved"),
		layout: z.record(z.string(), z.unknown()).optional().describe("a whole layout, as this tool gives it"),
		move: z.object({ panel: z.string().max(60), to: z.string().max(60).optional(), side: z.enum(["left", "right", "top", "bottom", "tab"]) }).optional().describe("one panel: left of, right of, above (top), below (bottom) or as a tab with the panel `to`; without `to` at that edge of the window"),
		show: word().describe("open this panel and bring it to the front"), hide: word().describe("close this panel"),
		saveAs: word().describe("save the layout as a workspace of this name; one of the owner's with that name is not replaced")
	}, async (a) => ({ content: [{ type: "text", text: JSON.stringify(await ask(a)) }] }));
}
module.exports = { registerLayout, layoutTool };
