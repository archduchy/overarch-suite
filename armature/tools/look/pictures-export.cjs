// Pictures of the ways out of the app: the File section with its blue button, and the export window for Roblox and for a video, in both themes and two sizes of window: to be judged by eye. Run: tools/harness/run.sh app tools/look/pictures-export.cjs <name>
module.exports = async (h) => {
	const X = require("../tests/lib-export.cjs")(h), { K, P } = X; await h.js("window.__animator.quiet=true;0"); await X.fresh({ [P]: [K(0, 0), K(.5, 60), K(1, 0)] }, { fps: 30, length: 1, loop: false, workArea: [0, 1] });
	const ready = () => h.until(`!document.querySelector('[data-export="go"]').disabled`, 30000), shut = async () => { await h.key("Escape"); await h.nap(300); };
	for (const [w, t] of [[1280, 800], [800, 600]]) for (const x of ["dark", "light"]) {
		h.win.setContentSize(w, t); await h.js(`Look.theme("${x}")`); await h.nap(500); await h.js(`document.querySelector('[data-panel="file"]')?.scrollIntoView({block:"start"})`); await h.nap(200); await h.shot(`file-${w}-${x}`);
		await X.open(); await X.set({ kind: "roblox" }); await ready(); await h.nap(300); await h.shot(`roblox-${w}-${x}`); await h.js(`document.querySelector('[data-export="kind"]').focus()`); await X.set({ kind: "mp4" }); await h.nap(300); await h.shot(`video-${w}-${x}`); await shut();
		await X.menu("/^Close the Loop/"); await h.nap(300); await h.shot(`notice-${w}-${x}`); await h.key("Ctrl+z"); await h.nap(200);
	}
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); for (const x of ["dark", "light"]) { await h.js(`Look.theme("${x}")`); await h.nap(500); await h.js(`document.querySelector('[data-panel="file"]')?.scrollIntoView({block:"start"})`); await h.nap(4000); await h.shot(`file-1600-${x}`); } await h.send("Emulation.clearDeviceMetricsOverride");
	h.check("the pictures are taken", true);
};
