// A new PC: the save folder isn't there when Armature starts. It is made by the first save and by nothing before it: not by opening, looking, Claude's reading or a save that is called off. save-folder.cjs is about which folder it is.
module.exports = async (h) => {
	const { fs, path } = h, { attempt } = require("./lib.cjs")(h), root = process.env.R6ANIM_DIR, docs = path.join(process.env.R6T_OUT, "Documents"), there = () => fs.readdirSync(docs, { recursive: true }), none = (what) => h.check(`${what}: nothing is made`, there().length === 0, there());
	await attempt("before the first save", async () => {
		none("the start"); await h.key("Ctrl+o"); await h.nap(300); h.check("Open starts in Documents, as the folder isn't there", h.seen.open.at(-1)?.defaultPath === docs, h.seen.open.at(-1)); none("Open");
		await h.key("Ctrl+Shift+o"); await h.until(`!!document.querySelector(".modal")`); await h.nap(400); none("Open Save"); await h.key("Escape"); await h.nap(300); const r = await h.mcp("list_animations"); h.check("Claude sees an empty list", !r.isError && r.text === "[]", r.text); none("Claude's look");
	});
	await attempt("a new animation", async () => {
		await h.key("Ctrl+s"); await h.until(`!!document.querySelector(".modal input")`, 4000); await h.key("Escape"); await h.nap(300); none("a first save that is called off");
		await h.key("Ctrl+s"); await h.until(`!!document.querySelector(".modal input")`, 4000); await h.key("Ctrl+a"); await h.type("First"); await h.key("Enter"); await h.until(`!!__animator.file.path()`, 8000); const at = await h.js("__animator.file.path()"); h.check("the first save makes the folder, with the file in it", at === path.join(root, "First", "First.r6anim") && fs.existsSync(at), [at, there()]);
		await h.key("Ctrl+o"); await h.nap(300); h.check("and Open starts there now", h.seen.open.at(-1)?.defaultPath === root, h.seen.open.at(-1)?.defaultPath);
	});
	await attempt("one from elsewhere, saved under another name", async () => {
		const first = fs.readFileSync(path.join(root, "First", "First.r6anim")), from = path.join(process.env.R6T_OUT, "elsewhere", "Kick.r6anim"); fs.mkdirSync(path.dirname(from)); fs.writeFileSync(from, first); fs.rmSync(path.join(docs, "R6 Animator"), { recursive: true });
		h.queue.open.push(from); await h.key("Ctrl+o"); await h.until(`__animator.file.path()===${JSON.stringify(from)}`, 8000); await h.nap(200); const asked = h.seen.save.length; await h.key("Ctrl+Shift+s"); await h.nap(500); const s = h.seen.save.at(-1); h.check("Save As starts in the save folder", h.seen.save.length === asked + 1 && path.dirname(s.defaultPath) === root, s); h.check("Documents itself stays, empty as it is", fs.existsSync(docs)); none("Save As that is called off"); await h.key("Ctrl+Shift+s"); await h.nap(500); h.check("a second one right after it: asked again, Documents still there", h.seen.save.length === asked + 2 && fs.existsSync(docs)); none("the second one");
		const to = path.join(root, "Kick 2.r6anim"); h.queue.save.push(to); await h.key("Ctrl+Shift+s"); h.check("one that is saved makes it", await h.until(`__animator.file.path()===${JSON.stringify(to)}`, 8000) && fs.existsSync(to), there());
		await h.key("Ctrl+Shift+s"); await h.nap(500); h.check("another one that is called off takes nothing away", fs.existsSync(to), there()); h.check("the one from elsewhere is as it was", fs.readFileSync(from).equals(first));
	});
};
module.exports.before = ({ OUT, fs, path }) => { const docs = path.join(OUT, "Documents"); fs.mkdirSync(docs, { recursive: true }); process.env.R6ANIM_DIR = path.join(docs, "R6 Animator", "Animations"); };
