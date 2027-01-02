// Out of sight the browser gives the page Windows' lowest priority, and on a busy PC an export took many times as long. While one runs the page keeps the normal priority; afterwards it gets back what it had.
// The window is really hidden here and the priority really taken by the browser: `before` takes the test host's switch against that out. Only the minimised window is played (h.win.low), with the priority set by the test.
const os = require("node:os"), J = JSON.stringify, NORMAL = 0, LOWEST = 19;
module.exports = async (h) => {
	const X = require("./lib-export.cjs")(h), { attempt } = X, { path, fs } = h, f = (n) => path.join(X.out, n), page = () => h.win.webContents.getOSProcessId(), now = () => os.getPriority(page());
	const sets = [], real = os.setPriority; os.setPriority = (...a) => { sets.push(a); return real.apply(os, a); };
	const wait = async (is, ms = 10000) => { for (const t = Date.now(); Date.now() - t < ms; await h.nap(5)) if (is()) return true; return is(); }, stays = async (want, ms = 1000) => { const all = new Set(); for (const t = Date.now(); Date.now() - t < ms; await h.nap(5)) all.add(now()); return all.size === 1 && all.has(want); };
	const seen = (on) => h.send("Emulation.setFocusEmulationEnabled", { enabled: on }), hide = async () => { await seen(false); h.win.hide(); }; // the test host makes every page believe it is looked at
	const away = async () => { await hide(); if (!await wait(() => now() === LOWEST)) throw new Error("the browser did not take the priority away: " + now()); }, back = async () => { h.win.showInactive(); await seen(true); if (!await wait(() => now() === NORMAL)) throw new Error("the browser did not give the priority back: " + now()); };
	/** The program's own writer, without a video: what the page calls when an export begins. */
	const begin = async (name) => { h.queue.save.push(f(name)); return (await h.js(`results.begin("mp4","A",{path:null,tab:-1},{})`)).id; }, raised = () => sets.some(([id, n]) => id === page() && n === NORMAL);
	h.win.webContents.setBackgroundThrottling(true); // as in the real window; the test host's is always at full speed
	await attempt("out of sight without an export", async () => { h.check("in sight: normal", now() === NORMAL, now()); await away(); h.check("out of sight: the lowest, and it stays", await stays(LOWEST), now()); h.check("nobody changed it but the browser", sets.length === 0, [...sets]); await back(); });
	await attempt("begun out of sight", async () => {
		await away(); sets.length = 0; const id = await begin("Begun.mp4"); h.check("normal as soon as it has begun", now() === NORMAL && raised(), [now(), [...sets]]); await h.js(`results.write(${id},new Uint8Array(1000),null)`); h.check("and while it runs", await stays(NORMAL), now());
		await h.js(`results.end(${id})`); h.check("the lowest again when it is done", now() === LOWEST && fs.statSync(f("Begun.mp4")).size === 1000, now()); h.check("and it stays: nobody looks any more", await stays(LOWEST), now()); await back();
	});
	await attempt("back in sight before the end", async () => { await away(); const id = await begin("Back.mp4"); await back(); await h.js(`results.end(${id})`); h.check("in sight the page keeps the normal priority", await stays(NORMAL), now()); });
	await attempt("stopped, or gone wrong", async () => {
		await away(); let id = await begin("Stop.mp4"); const a = now(); await h.js(`results.stop(${id})`); h.check("stopped: the lowest again", a === NORMAL && now() === LOWEST, [a, now()]);
		id = await begin("Wrong.mp4"); const b = now(), said = await h.js(`results.write(${id},"no bytes",null).then(()=>"written",(e)=>e.message)`); h.check("a fault while writing: the lowest again", b === NORMAL && said !== "written" && now() === LOWEST, [b, said, now()]);
		sets.length = 0; h.queue.save.push(path.join(X.out, "not there", "x.mp4")); const no = await h.js(`results.begin("mp4","A",{path:null,tab:-1},{}).then(()=>"begun",(e)=>e.message)`); h.check("it could not even begin: the lowest again", /no longer there/.test(no) && now() === LOWEST && raised(), [no, now(), [...sets]]); await back();
	});
	await attempt("a minimised window", async () => {
		h.win.low = true; real(page(), LOWEST); let id = await begin("Low.mp4"); const a = now(); await h.js(`results.end(${id})`); h.check("minimised: normal while it runs, the lowest afterwards", a === NORMAL && now() === LOWEST, [a, now()]);
		id = await begin("Up.mp4"); const b = now(); h.win.low = false; await h.js(`results.end(${id})`); h.check("restored meanwhile: it stays normal", b === NORMAL && now() === NORMAL, [b, now()]); real(page(), NORMAL);
	});
	await attempt("a real video, out of sight in the middle", async () => {
		await X.newScene("Long"); await h.press('[data-action="new-box"]'); const length = (s) => h.store(`s.apply(d=>({...d,comp:{...d.comp,fps:30,length:60,loop:false,workArea:[0,${s}]}}),"k")`), running = () => h.until(`/^Picture ([2-9]|\\d\\d)/.test(document.querySelector('[data-dialog="exporting"] .export-says')?.textContent??"")`, 30000), size = { kind: "mp4", size: "1920x1080" };
		await length(60); await X.open(); await X.set(size); h.queue.save.push(f("Long.mp4")); await X.go(); if (!await running()) throw new Error("did not start: " + await h.modal()); h.check("in sight: normal", now() === NORMAL, now());
		for (const time of ["first", "second"]) { sets.length = 0; await hide(); const up = await wait(raised); h.check(`out of sight for the ${time} time: raised again`, up && await stays(NORMAL), [up, now(), [...sets]]); await back(); }
		h.check("it is still running", await h.js(`!!document.querySelector('[data-dialog="exporting"]')`)); sets.length = 0; await hide(); await wait(raised); await h.js(`document.querySelector('[data-export="stop"]').click()`); const over = await h.until(`!document.querySelector(".modal")`, 20000); h.check("stopped out of sight: the lowest again", over && raised() && now() === LOWEST, [over, now(), [...sets]]); await back();
		await length(4); await X.open(); await X.set(size); h.queue.save.push(f("Short.mp4")); await X.go(); if (!await running()) throw new Error("did not start: " + await h.modal()); sets.length = 0; await hide(); const up = await wait(raised), done = await h.until(`!!document.querySelector('[data-dialog="message"]')`, 60000), said = (await h.modal()).join(); h.check("finished out of sight: the lowest again", up && done && /Exported Short\.mp4/.test(said) && await stays(LOWEST), [up, said, now()]);
		await back(); await h.press(".modal .buttons button", "Close"); if (X.has) { const p = X.probe(f("Short.mp4")); h.check("all pictures are in the video", p.err === "" && p.frames === 121, p); }
	});
	await attempt("the page's process is gone", async () => {
		const { registerExport } = require(path.join(process.env.R6T_APP, "out/main/export.cjs")), dir = f("gone"), said = [], warn = console.warn; fs.mkdirSync(dir); const ended = require("node:child_process").spawnSync("cmd", ["/c", "exit"], { windowsHide: true }).pid;
		const open = (id) => { const on = {}; let asked = 0; const x = registerExport({ handle: (n, fn) => { on[n] = fn; }, showSave: async () => path.join(dir, "A.mp4"), showOpen: async () => null, ask: async () => 0, named: (n) => n, folder: () => dir, notes: () => path.join(dir, "export.json"), memory: () => path.join(dir, "exports.json"), granted: () => true, reveal() { }, page: { pid: () => { asked++; return id(); }, hidden: () => true } }); return { on, x, asked: () => asked }; };
		console.warn = (...a) => { said.push(a.join(" ")); };
		try {
			for (const [what, id] of [["no process", () => 0], ["one that has ended", () => ended]]) { said.length = 0; const e = open(id), j = await e.on["export:begin"]("mp4", "A"), n = e.asked(); await h.nap(1000); h.check(`${what}: it is said once, then nobody looks any more`, said.length === 1 && /priority of the page/.test(said[0]) && e.asked() === n, [[...said], n, e.asked()]); await e.on["export:write"](j.id, new Uint8Array(5), null); h.check(`${what}: the export goes on`, (await e.on["export:end"](j.id)).name.startsWith("A") && said.length === 1, [...said]); }
			said.length = 0; let id = page(); real(id, LOWEST); const e = open(() => id), j = await e.on["export:begin"]("mp4", "A"), a = now(); id = 0; await wait(() => said.length > 0, 5000); await h.nap(700); e.x.stop(j.id); h.check("gone in the middle: said once, and nothing is given back to another process", a === NORMAL && said.length === 1 && now() === NORMAL, [a, [...said], now()]);
		} finally { console.warn = warn; }
	});
	os.setPriority = real;
};
module.exports.before = () => require("electron").app.commandLine.removeSwitch("disable-renderer-backgrounding");
