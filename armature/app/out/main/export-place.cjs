"use strict";
// Where an export of Claude's may go when the call names a folder: inside the animations folder, nowhere else on this PC. Pure looks; the folder itself is made by the export.
const fs = require("node:fs"), path = require("node:path"), NAME = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))[^<>:"/\\|?*\x00-\x1f]{1,100}$/i;
/** The full path of `folder` (a full path, or one below the animations folder). Throws a sentence when it is somewhere else. */
function exportFolder(root, folder) {
	const no = (why) => { throw new Error(`the folder ${folder} can't be used: ${why}`); }, whole = path.isAbsolute(folder); if (/^[\\/]/.test(folder)) no("give a full path such as C:\\..., or a path below the animations folder");
	const to = path.resolve(root, folder), below = path.relative(path.resolve(root), to), parts = folder.split(/[\\/]/).filter(Boolean).slice(whole ? 1 : 0); if (below === ".." || below.startsWith(`..${path.sep}`) || path.isAbsolute(below)) no(`exports go inside the animations folder (${root})`);
	if (!below) no("name a folder inside the animations folder, not that folder itself"); for (const p of parts) if (p === "." || p === ".." || !NAME.test(p) || /[. ]$/.test(p)) no(`"${p}" is no plain folder name`);
	// what is there already may be a link that leads out: the nearest folder that exists has to be inside as well
	let near = to; for (;;) { try { if (!fs.statSync(near).isDirectory()) no(`${near} is a file`); break; } catch (e) { if (e.code !== "ENOENT") throw e; try { fs.lstatSync(near); } catch (x) { if (x.code !== "ENOENT") throw x; near = path.dirname(near); continue; } no(`${near} is a link that leads nowhere`); } }
	const real = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(near)); if (real === ".." || real.startsWith(`..${path.sep}`) || path.isAbsolute(real)) no("a link in it leads out of the animations folder"); return to;
}
module.exports = { exportFolder };
