// Pictures of the dots at the ends of limbs (0.9.0). Not a test. R6T_THEME=light or dark. Run it through locked.sh.
module.exports = async (h) => {
	const L = require("../tests/lib-pull.cjs")(h), M = require("../tests/lib-models.cjs"), { fs, path } = h, { attempt, fresh, drag, select, eye } = L;
	await h.js(`Look.theme(${JSON.stringify(process.env.R6T_THEME ?? "dark")})`); await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.nap(900);
	const shot = async (n) => { await h.nap(520); fs.writeFileSync(path.join(process.env.R6T_OUT, n + ".png"), Buffer.from((await h.send("Page.captureScreenshot", { format: "png" })).data, "base64")); }, step = (n, fn) => attempt(n, async () => { await fn(); h.check(n, true); });
	await step("1-character", async () => { await fresh({}); await shot("1-four-dots"); const r = await drag("RightShoulder", [[90, -110]], { hold: true }); await shot("1-while-dragging"); await h.mouse("mouseReleased", ...r.at); await h.nap(80); await shot("1-after"); });
	await step("2-model", async () => {
		await L.newScene("Arm"); await L.bring(L.file("Arm.glb", M.chain({ n: 3, len: 1.5, side: .2, edit: (j) => { j.nodes[1].translation = [0, 1.6, .25]; j.nodes[2].translation = [0, 1.5, -.25]; return j; } }))); await eye([4, 3, -8], [0, 1.8, 0]); await select("m1"); await shot("2-model-selected");
		await drag("end:m1_b1", [[90, 70]]); await shot("2-pulled-with-diamond"); await h.js(`document.querySelector('[data-scene="pull"]').scrollIntoView({block:"center"})`); await shot("2-panel");
	});
};
