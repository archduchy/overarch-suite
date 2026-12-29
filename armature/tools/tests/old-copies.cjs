// Autosave: what 0.7.0, 0.8.0 and 0.9.0 left behind after a crash (old-copies.json, recorded with those versions; never record it again to make this pass) is read, offered,
// restored with its model and picture, and tidied up.
const J = JSON.stringify;
module.exports = async (h) => {
	const R = require("./lib-recovery.cjs")(h), { check, fs, path } = h, old = JSON.parse(fs.readFileSync(path.join(__dirname, "old-copies.json"), "utf8")); await h.js("__animator.studio.recovery.begun");
	for (const [version, files] of Object.entries(old)) await R.attempt(version, async () => {
		await R.clean(); for (const [f, b] of files) { const to = path.join(R.home, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, Buffer.from(b, "base64")); }
		await R.again(); const l = await R.left(); check("all three are offered, none as damaged or older", J(l.map((x) => x.name).sort()) === J(["Room", "Sketch", "t0"]) && l.every((x) => x.says.length === 2) && !/damaged|can't be read|later version/.test((await h.modal()).join()), J([l, await h.modal()])); await R.go(); await R.settled();
		const d = (await R.docs()).filter((t) => t.dirty); check("all three open again", d.length === 3 && d.some((t) => t.doc.comp.length === 4), J(d.map((t) => [t.doc.meta.name, t.doc.comp.length]))); await h.js(`__animator.tabs.switchTo(${J(d.find((t) => t.doc.meta.name === "Room").id)})`); await h.nap(600); check("the model is there", !!await h.js(`__animator.partCF("m1_b1")??null`) && !/could not be found/.test(await h.js("document.body.innerText")));
		const runs = files.map(([f]) => f.split("/")[0]).filter((x) => x.startsWith("run-")); check("the old folders are gone, this run has its own copies", runs.every((r) => !fs.existsSync(path.join(R.home, r))) && R.copies().length === 3, J(R.runs())); check("the model and the picture stay as long as they are used", R.assets().length === 2, J(R.assets()));
		await R.clean(); check("and nothing stays when all is closed", !R.copies().length && !R.assets().length, J([R.copies().map((c) => c.f), R.assets()]));
	});
};
