// Help > Licence: LICENSE.txt and THIRD-PARTY-NOTICES.md, which lie beside the program, in the programs Windows has for such files. Without the licence there is no entry; without the notices it opens the licence alone.
const fs = require("node:fs"), path = require("node:path");
const LICENCE = "LICENSE.txt", NOTICES = "THIRD-PARTY-NOTICES.md";

/** `open`: Windows' own opening of a file; it answers with what went wrong, or "". `exe`: the program. */
function registerLicence({ handle, open, exe = () => process.execPath }) {
	const at = (name) => path.join(path.dirname(exe()), name), there = (name) => fs.existsSync(at(name));
	handle("licence:there", async () => there(LICENCE));
	handle("licence:open", async () => {
		const wrong = []; for (const name of [LICENCE, NOTICES].filter(there)) { const why = await open(at(name)); if (why) wrong.push(`${at(name)} could not be opened: ${why}`); }
		if (!there(LICENCE)) wrong.unshift(`${at(LICENCE)} is no longer there.`); if (wrong.length) throw new Error(wrong.join("\n"));
	});
}
module.exports = { registerLicence };
