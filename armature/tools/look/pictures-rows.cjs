// Pictures of the timeline's "All" row and its right-click menus (0.12.0). R6T_THEME=light or dark. Not a test.
module.exports = async (h) => {
	const { K, B, fresh, attempt, P, Y } = require("../tests/lib.cjs")(h), S = require("../tests/lib-studio.cjs")(h), M = require("../tests/lib-models.cjs"), { fs, path } = h, J = JSON.stringify, L = "LeftShoulder.rotation.pitch", H = "RightHip.rotation.pitch";
	await h.js(`Look.theme(${J(process.env.R6T_THEME ?? "dark")})`); const size = (w, ht) => h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await size(1200, 760); await h.nap(500);
	const shot = async (n) => { await h.nap(500); fs.writeFileSync(path.join(process.env.R6T_OUT, n + ".png"), Buffer.from((await h.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
	const at = (t, row = "All") => h.js(`__animator.timeline.diamondXY(${J(row)},${t})`), right = async (p) => { await h.click(...p, { button: "right" }); await h.nap(100); };
	await attempt("rows", async () => {
		await fresh({ [P]: [K(0, 0), K(.4, 40, B), K(1, 5, B), K(1.5, 9)], [Y]: [K(0, 5), K(1, 5)], [L]: [K(0, 0), K(.4, 20, { outInterp: "hold" }), K(1.2, 4)], [H]: [K(.7, 7), K(1.5, 1)] }, {}, { markers: [{ t: .7, name: "hit", note: "", length: 0 }] });
		await shot("01-all-row"); await h.click(...await at(.4)); await shot("02-pose-selected"); await h.press('[data-twirl="RightShoulder"]'); await h.click(...await h.js(`__animator.timeline.diamondXY("LeftShoulder",.4)`)); await shot("03-part-of-a-pose-selected");
		await right(await at(.4)); await shot("04-menu-key"); await h.key("Escape"); const p = await at(1.2); await right([p[0] + 60, p[1] + 22 * 5]); await shot("05-menu-empty-space"); await h.key("Escape"); await right(await h.js("__animator.timeline.markerXY(0)")); await shot("06-menu-marker"); await h.key("Escape");
		await right(await h.at('[data-name="LeftHip"]')); await shot("07-menu-name-without-keys"); await h.key("Escape"); await size(1000, 560); await h.nap(200); const a = await at(.4); await h.mouse("mouseWheel", a[0], a[1] + 40, { dx: 0, dy: 33 }); await shot("08-scrolled-under-all"); await size(1200, 760);
		const b = await at(.4); await h.mouse("mouseMoved", ...b); await h.mouse("mousePressed", b[0] - 20, b[1]); for (let i = 1; i < 8; i++) { await h.mouse("mouseMoved", b[0] - 20 + i * 40, b[1] + 1, { down: true }); await h.nap(20); } await shot("09-box-in-all"); await h.mouse("mouseReleased", b[0] + 260, b[1] + 1);
	});
	await attempt("scene", async () => { await S.newScene("Rows"); await S.bring(S.file("Rows.glb", M.chain({ n: 4 }))); await h.press('[data-action="new-box"]'); await h.nap(100); await h.store(`s.apply(d=>({...d,tracks:Object.fromEntries(d.layers.map((l,i)=>[l.id+".position.x",[{t:0},{t:.5+i/4}].map(k=>({...k,v:k.t,inInterp:"linear",outInterp:"linear",inEase:{speed:0,influence:33.33},outEase:{speed:0,influence:33.33},continuous:true}))]))}),"k")`); await shot("10-scene"); });
	h.check("pictures made", fs.readdirSync(process.env.R6T_OUT).filter((f) => /^\d\d-.*png$/.test(f)).length === 10);
};
