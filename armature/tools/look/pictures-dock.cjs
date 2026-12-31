// Pictures of the free layout, in dark and light: `bash tools/harness/run.sh app tools/look/pictures-dock.cjs pictures-dock`. They are looked at, not compared.
module.exports = async (h) => {
	const L = require("../tests/lib-shake.cjs")(h), W = require("../tests/lib-dock.cjs")(h), { attempt, fresh, K, choose } = L, { dock, reset, grip, spot, tab, D } = W, wait = (n = 700) => h.nap(n);
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(500);
	for (const theme of ["dark", "light"]) await attempt(theme, async () => {
		await h.js(`Look.theme("${theme}")`); await fresh({ "RightShoulder.rotation.pitch": [K(0, 0), K(1, 60)], "Neck.rotation.yaw": [K(0, 0), K(.5, 30)] }); await reset(); await choose("RightShoulder"); await wait(); await h.shot(`${theme}-1-start`);
		await dock("d.tabs()"); await wait(); await h.shot(`${theme}-2-tabs`); await dock(`d.moveTo(["graph"],{group:"timeline",side:"right"})`); await dock(`d.moveTo(["effects"],{group:"view",side:"left"})`); await wait(); await h.shot(`${theme}-3-pulled-apart`);
		await dock(`(d.reset(),d.use("Small screen"))`).catch(() => null); await wait(); await h.shot(`${theme}-4-small-screen`); await dock(`d.use("Standard")`); await reset(); const from = await grip("side"), to = await spot("timeline", 60, .5); await h.drag(from, to, { steps: 5, during: async () => { await wait(); await h.shot(`${theme}-5-dragging`); } }); await reset();
		await h.press(".tl-comp"); await wait(); await h.shot(`${theme}-6-length-and-rate`); await h.key("Escape"); await h.press('[data-menu="Window"]'); await wait(); await h.shot(`${theme}-7-window-menu`); await h.key("Escape"); await h.key("Ctrl+k"); await wait(); await h.shot(`${theme}-8-composition-settings`); await h.key("Escape"); void tab; void D;
	});
};
