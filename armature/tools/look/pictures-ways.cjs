// Pictures of importing through Blender and of animated models (0.5.1). Not a test. R6T_THEME=light or dark.
module.exports = async (h) => {
	const W = require("../tests/lib-ways.cjs")(h), { fs, path } = h, dir = W.use("5.2"), size = (w, ht, k) => h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: k, mobile: false });
	await h.js(`Look.theme(${JSON.stringify(process.env.R6T_THEME ?? "dark")})`); await size(1600, 1000, 1); await h.nap(900);
	const shot = async (n) => { await h.nap(520); fs.writeFileSync(path.join(process.env.R6T_OUT, n + ".png"), Buffer.from((await h.send("Page.captureScreenshot", { format: "png" })).data, "base64")); }, step = (n, fn) => W.attempt(n, async () => { await fn(); h.check(n, true); });
	await step("1-converting, 2-choose", async () => { await W.newScene("Stage"); await W.send(path.join(dir, "walker.fbx")); await h.until(`!!document.querySelector('[data-dialog="converting"]')`, 5000); await shot("1-converting"); await h.key("Escape"); await shot("1-stop-question"); await h.press('[data-message="Cancel"]'); await W.end(0); await shot("2-choose"); await h.press('[data-animation="pick"]'); await shot("2-choose-list"); await h.key("Escape"); await h.nap(300); if (!await W.shows("animations")) throw new Error("Escape in the list closed the window"); await W.choose("Bend"); await W.end(0); await shot("2-notice"); });
	await step("3-imported", async () => { await h.store("s.setTime(.5)"); await shot("3-imported"); await h.press('[data-twirl]').catch(() => {}); await shot("3-rows"); });
	await step("4-crane", async () => { await W.get(path.join(dir, "crane.blend")); await h.store("s.setTime(1)"); await shot("4-crane"); });
	await step("5-refused", async () => { const f = path.join(W.src, "Bad file.blend"); fs.writeFileSync(f, "hello"); await W.get(f); await shot("5-refused"); await h.key("Enter"); await h.nap(200); process.env.R6ANIM_BLENDER = W.src; await W.get(path.join(dir, "walker.fbx")); await shot("5-no-blender"); await h.key("Enter"); W.use("5.2"); });
	await step("6-menu", async () => { await h.press('[data-menu="File"]'); await shot("6-file-menu"); await h.key("Escape"); });
	await size(800, 500, 1); await W.send(path.join(dir, "walker.glb")); await W.end(2); await shot("7-small-choose"); await h.key("Escape");
};
