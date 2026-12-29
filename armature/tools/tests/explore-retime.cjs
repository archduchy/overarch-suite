// Pictures only: the two windows of the retiming commands, one of them with its refusal, the menu of a key, the Animation menu and a notice, dark and light. No checks.
module.exports = async (h) => {
	const L = require("./lib.cjs")(h), { fresh, select, K, P } = L, both = async (n) => { await h.nap(500); await h.shot(n + "-dark"); await h.js(`document.documentElement.classList.toggle("light")`); await h.nap(500); await h.shot(n + "-light"); await h.js(`document.documentElement.classList.toggle("light")`); };
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
	const go = async (name, id) => { await h.press(`[data-menu="${name}"]`); await h.nap(80); await h.press(`[data-command="${id}"]`); await h.nap(100); }, set = (f, v) => h.js(`(()=>{const e=document.querySelector('.dialog [data-flat="${f}"]');e.value="${v}";e.dispatchEvent(new Event("input",{bubbles:true}))})()`);
	await fresh({ [P]: [K(0, 10), K(.2, 40), K(.8, -20), K(1, 10)] }, { fps: 25, length: 1, workArea: [0, 1] }); await select("RightShoulder", [0, .2, .8, 1].map((t) => ({ id: P, t }))); await h.store("s.setTime(.2)");
	await go("Animation", "insertFrames"); await both("frames"); await set("way", "out"); await set("count", "20"); await both("frames-refused"); await h.key("Escape");
	await go("Animation", "mirrorLater"); await both("later"); await set("by", "99"); await both("later-bad"); await set("by", "13"); await h.key("Enter"); await both("notice-later");
	await h.press('[data-menu="Animation"]'); await both("menu"); await h.key("Escape"); await go("Animation", "closeLoop"); await both("notice-loop");
	const b = await h.js(`(()=>{const b=document.querySelector(".tl-right canvas").getBoundingClientRect();return [b.left,b.top,b.height]})()`);
	for (let y = 30, there = false; y < b[2] && !there; y += 6) { for (const type of ["mouseDown", "mouseUp"]) h.win.webContents.sendInputEvent({ type, button: "right", x: Math.round(b[0] + 8), y: Math.round(b[1] + y), clickCount: 1 }); await h.nap(60); there = await h.js(`!!document.querySelector(".key-menu")`); }
	await both("key-menu"); h.check("pictures made", true);
};
