// Pictures of what 1.1.0 brought, in both themes: Open Recent, Open Save…, a menu that scrolls, folded sections, the Shake panel with its plain number. Run it through locked.sh.
module.exports = async (h) => {
	const L = require("../tests/lib-shake.cjs")(h), { fs, path } = h, { fresh, K, choose, press } = L, J = JSON.stringify, dir = process.env.R6ANIM_DIR;
	const base = await h.doc(), put = async (name) => { const f = path.join(dir, name, name + ".r6anim"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, J({ ...base, schema: 2, meta: { ...base.meta, name } })); await h.key("Ctrl+Shift+O"); await h.nap(1200); await h.type(name); await h.nap(300); await h.key("Enter"); await h.nap(700); };
	const menu = async (m) => { await h.press(`[data-menu="${m}"]`); await h.nap(500); }, shut = async () => { for (let i = 0; i < 3; i++) await h.key("Escape"); await h.nap(400); };
	for (const n of ["Walk", "Sword swing", "A very long name that goes on and on and on until it no longer fits in any menu at all"]) await put(n);
	const was = h.win.getContentSize();
	for (const theme of ["dark", "light"]) {
		await h.js(`Look.theme(${J(theme)})`); await h.nap(700);
		await menu("File"); await h.mouse("mouseMoved", ...await h.at('[data-command="openRecent"]')); await h.nap(700); await h.shot(`${theme}-1-recent`); await shut();
		await h.key("Ctrl+Shift+O"); await h.nap(1500); await h.shot(`${theme}-2-saves`); await shut();
		h.win.setContentSize(1100, 460); await h.nap(400); await menu("Animation"); await h.shot(`${theme}-3-scrolls`); await shut(); h.win.setContentSize(...was); await h.nap(400);
		await fresh({ "RightShoulder.rotation.pitch": [K(0, 0), K(1, 60)] }); await choose("RightShoulder"); await menu("Animation"); await h.shot(`${theme}-4-animation-menu`); await h.press('[data-command="addShake"]'); await h.nap(400); await h.shot(`${theme}-5-shake`);
		for (const p of ["file", "pose", "note"]) await h.click(...await h.at(`[data-panel="${p}"] h2`)); await h.nap(300); await h.shot(`${theme}-6-folded`);
		await h.click(...await h.at('[data-panel="effects"] h2')); await h.js(`document.querySelector('[data-panel="pose"] h2').focus()`); await h.key("Tab"); await h.nap(300); await h.shot(`${theme}-7-shake-folded`); for (const p of ["file", "pose", "note", "shake"]) await h.click(...await h.at(`[data-panel="${p}"] h2`));
	}
};
