// pictures for the eye: drawing in both themes: tools, frames in the timeline and the panel, ghosts, brush ring, a small window
module.exports = async (h) => {
	const D = require("./lib-ink.cjs")(h), J = JSON.stringify;
	const both = async (n) => { await h.nap(500); await h.shot(n + "-dark"); await h.js(`document.documentElement.classList.toggle("light")`); await h.nap(500); await h.shot(n + "-light"); await h.js(`document.documentElement.classList.toggle("light")`); await h.nap(300); };
	const circle = (x, y, rx, ry, n = 24) => Array.from({ length: n + 1 }, (_, i) => [x + rx * Math.cos(i * 2 * Math.PI / n), y + ry * Math.sin(i * 2 * Math.PI / n)]);
	await D.project("Bounce", 960, 540, { background: "#ffffff", rate: 24 }); await D.tool("brush"); await D.set("size", 10); await D.set("ink", "#203040"); await both("empty");
	await D.line([60, 480], [900, 480]); await h.press("[data-action=new-drawing]");
	for (const [i, [x, y, a, b]] of [[200, 140, 60, 60], [330, 260, 52, 68], [460, 430, 76, 44], [590, 250, 52, 68], [720, 130, 60, 60]].entries()) {
		if (i) { await h.store(`s.setTime(${i * 6}/24)`); await h.key("F7"); } await D.tool("brush"); await D.set("ink", "#203040"); await D.line(...circle(x, y, a, b)); await D.tool("fill"); await D.set("ink", "#ff8a3d"); await D.click(x, y);
	}
	await D.tool("brush"); await h.store("s.setTime(12/24)"); await h.press("[data-action=ghosts]"); await h.mouse("mouseMoved", ...await D.at(600, 420)); await both("ghosts");
	await h.press("[data-action=ghosts]"); await D.tool("select"); await h.nap(100); await both("select"); await D.tool("eraser"); await D.set("size", 60); await h.mouse("mouseMoved", ...await D.at(460, 430)); await both("eraser");
	await D.tool("brush"); await D.set("size", 40); await D.set("ink", "#3366cc"); await D.pen(Array.from({ length: 41 }, (_, i) => [80 + 20 * i, 90 + 45 * Math.sin(i / 4), .5 + .45 * Math.sin(i / 3)])); await both("pen");
	const wide = `[...document.querySelectorAll("[data-tool],[data-action],.flat-zoom,.tl-row .name,.flat-size")].filter(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1).map(e=>[e.dataset.tool??e.dataset.action??e.className,e.textContent.slice(0,40),e.scrollWidth,e.clientWidth])`, bar = `(()=>{const r=n=>{const b=document.querySelector(n)?.getBoundingClientRect();return b&&[b.left,b.top,b.right,b.bottom].map(Math.round)};return [innerWidth,innerHeight,r("#viewport"),r(".vp-toolbar"),r(".flat-tools"),r(".flat-zoom")]})()`;
	h.note(J([await h.js(wide), await h.js(bar)])); h.win.setContentSize(940, 600); await h.nap(600); await both("small"); h.note(J([await h.js(wide), await h.js(bar)])); h.check("made", true);
};
