// The list of sounds that already have an id on Roblox, for suggestions (docs/roblox-sound.md): library.md of the skill `roblox-sound` in the owner's own Claude folder. Only read, never written, and never by a path from the page.
// Not everybody has it: without it there are simply no suggestions.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const MOST = 4 * 1048576, PLACE = () => path.join(os.homedir(), ".claude", "skills", "roblox-sound", "library.md");

/** The text of the list, or "" when there is none. `file` only for tests. */
async function readRobloxLibrary(file = PLACE()) {
	let stat; try { stat = await fs.promises.stat(file); } catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return ""; throw new Error(`The list of sounds with an id could not be read: ${e.code}`); }
	if (!stat.isFile() || stat.size > MOST) return "";
	try { return await fs.promises.readFile(file, "utf8"); } catch (e) { throw new Error(`The list of sounds with an id could not be read: ${e.code}`); }
}
/** For the window: `window.sounds.robloxLibrary()`. */
function registerSoundRoblox({ handle }) { handle("sounds:robloxLibrary", () => readRobloxLibrary()); }
module.exports = { readRobloxLibrary, registerSoundRoblox };
