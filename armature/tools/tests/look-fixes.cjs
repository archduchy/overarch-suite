// Tests of dialogs, questions, menus and the window itself.
module.exports = async (h) => {
	const { fresh, attempt, B, K, select, menu, P } = require("./lib.cjs")(h); const { fs, path } = h, dir = process.env.R6ANIM_DIR;
	const look = require(path.join(process.env.R6T_APP, "out/main/look.js"));
	const tr = { [P]: [K(0, 0, B), K(.5, 30, B), K(1, -20, B)] }, foc = () => h.js(`(()=>{const a=document.activeElement;return a.tagName+"."+a.className+"|"+JSON.stringify({...a.dataset})})()`);
	const ask = (text) => { const q = { got: "open" }; q.p = look.ask({ title: "Claude asks", text, buttons: ["Allow", "Don't Allow"], cancel: 1, focus: 1 }).then((v) => q.got = v); return q; };
	const deny = async (q) => { for (let i = 0; i < 4 && q.got === "open"; i++) { if (await h.js(`!!document.querySelector('[data-dialog="message"]')`)) await h.press('[data-dialog="message"] [data-message="Don\'t Allow"]'); await h.nap(300); } };
	const shut = async () => { for (let i = 0; i < 4 && (await h.modal()).length; i++) { await h.key("Escape"); await h.nap(300); } };
	const count = () => h.js(`__animator.store.doc.tracks["${P}"]?.length??0`);
	const change = (n) => h.store(`s.apply(d=>({...d,comp:{...d.comp,length:${n}}}),"x")`);
	const toClose = () => h.js(`document.querySelector(".modal .modal-close").focus()`);
	const boxes = () => h.seen.box.filter((b) => b.windows);

	await attempt("1 Enter on Close: composition", async () => {
		await fresh(tr); await menu(/Composition Settings/); await h.nap(500); await h.key("Ctrl+a"); await h.type("TABBED"); await toClose(); await h.key("Enter"); await h.nap(300);
		h.check("1 Enter on Close closes Composition Settings and applies nothing", (await h.doc()).meta.name !== "TABBED" && !(await h.modal()).length, (await h.doc()).meta.name); await shut();
	});
	await attempt("1 Enter on Close: velocity", async () => {
		await fresh(tr); await select("RightShoulder", [{ id: P, t: .5 }]); await h.key("Ctrl+Shift+k"); await h.nap(500); const n = (await h.modal()).length, old = JSON.stringify((await h.doc()).tracks);
		await h.js(`(()=>{const i=[...document.querySelectorAll(".modal input")].find(i=>i.type!=="checkbox"&&!i.disabled);i.value="77"})()`); await toClose(); await h.key("Enter"); await h.nap(300);
		h.check("1 Enter on Close in Keyframe Velocity changes nothing", n === 1 && JSON.stringify((await h.doc()).tracks) === old && !(await h.modal()).length, n); await shut();
	});
	await attempt("1 Enter on Close: new", async () => {
		await h.key("Ctrl+n"); await h.nap(500); await h.type("MadeByClose"); await toClose(); await h.key("Enter"); await h.nap(700);
		h.check("1 Enter on Close in New Animation makes no file", !fs.existsSync(path.join(dir, "MadeByClose"))); await shut();
	});
	await attempt("2 menu", async () => {
		h.queue.page = true; await fresh(tr); await h.key("Ctrl+a"); await h.press(".menu-title", "Edit"); await h.nap(500); const q = ask("over a menu"); await h.nap(600); let act = "";
		h.check("2 an open menu closes when a question comes", await h.js(`!document.querySelector(".menu-list:not([hidden])")`));
		for (let i = 0; i < 25 && act !== "deleteKeys"; i++) { await h.key("ArrowDown", 1, { wait: 10 }); act = await h.js(`document.querySelector(".menu-item.active")?.dataset.command`); } await h.key("Enter"); await h.nap(300);
		h.check("2 no menu command runs behind a question; Enter answers it", await count() === 3 && q.got === 1, { left: await count(), got: q.got }); await deny(q); await h.key("Escape");
	});
	await attempt("2 list and right click", async () => {
		await fresh(tr); await h.press(".tl-speed"); await h.nap(500); let q = ask("over a list"); await h.nap(600); await h.key("ArrowDown"); await h.key("Enter"); await h.nap(300);
		h.check("2 Enter answers the question, not the list behind it", q.got === 1, q.got); await deny(q); await h.key("Escape");
		const at = await h.js(`(()=>{const r=document.querySelector(".tl-right").getBoundingClientRect();return [r.left,r.top]})()`); await h.key("Ctrl+a"); const keys = await h.js(`(()=>{const g=__animator.timeline?.keyPoints?.();return g??null})()`); h.note(["key points", !!keys, at]);
	});
	await attempt("2 shortcuts", async () => {
		await fresh(tr); await menu(/Keyboard Shortcuts/); await h.nap(500); const q = ask("over the shortcuts"); await h.nap(600); await h.key("Escape"); await h.nap(300);
		h.check("2 a question over Keyboard Shortcuts takes Escape", q.got === 1, q.got); await deny(q); await shut();
	});
	await attempt("5 focus", async () => {
		await fresh(tr); await menu(/Composition Settings/); await h.nap(500); const a = await foc(), q = ask("over a dialog"); await h.nap(600); await h.key("Escape"); await q.p; await h.nap(100); const b = await foc();
		h.check("5 the field under a question has the keyboard again", a === b && a.startsWith("INPUT"), [a, b]); await h.key("Escape"); await h.nap(300); h.check("5 Escape then closes the dialog under it", !(await h.modal()).length); await shut();
	});
	await attempt("3 hanging page", async () => {
		await fresh(tr); await change(1.5); const n = boxes().length; h.queue.box.push(2);
		await h.js(`addEventListener("keydown",function b(e){if(e.key==="w"&&e.ctrlKey){removeEventListener("keydown",b);const t=performance.now();while(performance.now()-t<4500);}})`);
		await h.key("Ctrl+w"); await h.nap(2200); h.check("3 the page doesn't ask again what Windows' box has asked", boxes().length === n + 1 && !(await h.modal()).length, { boxes: boxes().length - n, page: await h.modal() }); await shut(); h.queue.box.length = 0;
	});
	await attempt("4 minimised", async () => {
		await fresh(tr); await change(1.5); h.win.low = true; h.win.raised = []; h.win.close(); await h.nap(700);
		h.check("4 the question about unsaved work brings a minimised window up", h.win.raised.join() === "restore,focus" && (await h.modal()).length === 1, h.win.raised); h.win.low = false; await shut();
	});
	await attempt("6 quick click", async () => {
		h.queue.page = false; await fresh(tr); const t = await h.js(`(()=>{const r=[...document.querySelectorAll(".menu-title")].find(e=>e.textContent==="Edit").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
		const click = async (p) => { await h.mouse("mouseMoved", ...p); await h.mouse("mousePressed", ...p); await h.mouse("mouseReleased", ...p); };
		for (const ms of [40, 120, 250, 350]) {
			await select("RightShoulder"); await h.nap(500); await click(t); const t0 = Date.now(), it = await h.js(`(()=>{const l=[...document.querySelectorAll(".menu-list:not([hidden]) .menu-item")].at(-1),r=l.getBoundingClientRect();return [r.x+60,r.y+r.height/2,l.textContent]})()`);
			await h.nap(Math.max(0, ms - (Date.now() - t0))); await click(it); await h.nap(300); h.check(`6 the last line of Edit takes a click ${ms} ms after the menu was opened`, (await h.modal()).length === 1, { layer: (await h.st()).sel.layer }); await h.nap(300); await h.key("Escape"); await h.nap(300);
		}
		await fresh(tr); const s = await h.at(".tl-speed"), v0 = await h.js(`document.querySelector(".tl-speed").value`); await click(s); await h.nap(60); const last = await h.js(`(()=>{const l=[...document.querySelectorAll("body>.menu .item")].at(-1),r=l.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`); await click(last); await h.nap(700);
		h.check("6 a list takes a quick click too", (await h.js(`document.querySelector(".tl-speed").value`)) !== v0 && !await h.js(`!!document.querySelector("body>.menu")`), v0);
		await h.key("Ctrl+,"); await menu(/Composition Settings/); await h.js(`document.querySelector('.modal [data-comp="cancel"]')`); await shut();
	});
	await attempt("7 crash", async () => {
		await fresh(tr); const n = boxes().length; h.queue.box.push((q) => q.buttons.indexOf("Open It Again")); const loaded = new Promise((r) => h.win.webContents.once("did-finish-load", () => r(true)));
		h.expectCrash(); h.win.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 }); const again = await Promise.race([loaded, h.nap(4000)]);
		h.check("7 a page that stopped: Windows' box says so and opens it again", boxes().length === n + 1 && again === true, boxes().slice(n)); if (!again) h.win.webContents.reload(); await h.until("!!window.__animator?.store", 8000); h.check("unsaved work is offered again", await h.until(`!!document.querySelector('[data-dialog="recovery"]')`, 5000)); await h.nap(500);
		h.check("7 the page that opens again offers the unsaved work (0.7.0)", (await h.modal()).length === 1 && /Unsaved work was found/.test((await h.modal())[0]), await h.modal()); await h.js(`document.querySelector('[data-recovery="later"]')?.click()`); await h.nap(400);
		await fresh(tr); await change(1.5); h.queue.page = true; h.win.close(); await h.nap(700); h.check("7 afterwards closing asks about unsaved work again", !h.win.isDestroyed() && (await h.modal()).length === 1); await shut();
		const m = boxes().length; let end; h.queue.box.push(() => new Promise((r) => end = r)); h.win.emit("unresponsive"); h.win.emit("unresponsive"); await h.nap(200); h.check("7 a page that hangs: Windows' box asks once to wait or close", boxes().length === m + 1 && boxes().at(-1).buttons.length === 2, boxes().slice(m));
		h.win.emit("responsive"); await h.nap(100); h.check("7 and the box goes when the page answers again", h.seen.gone?.length === 1); end?.(0); await h.nap(100); h.check("7 the window is still there", !h.win.isDestroyed()); h.queue.box.length = 0;
	});
	await attempt("11 answers", async () => {
		const q = ask("answers"); await h.nap(600); const e = { sender: { id: -1 }, senderFrame: {} }; for (let id = 1; id < 60; id++) h.electron.ipcMain.emit("look:answer", e, { id, at: 0 }); await h.nap(100); h.check("11 an answer from another page is not taken", q.got === "open", q.got); await deny(q);
		const real = { sender: h.win.webContents, senderFrame: h.win.webContents.mainFrame }, q2 = ask("numbers"); await h.nap(600); for (let id = 1; id < 60; id++) h.electron.ipcMain.emit("look:answer", real, { id, at: 7 }); await h.nap(100); h.check("11 the number of a button that isn't there counts as Cancel", q2.got === 1, q2.got); await shut();
	});
	await attempt("12 size", async () => {
		const a = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1280, height: 1000 }], p = look.placeFor({ x: 0, y: 0, width: 1e12, height: 1e12 }, a, a[0]); h.check("12 a kept size is never larger than the screens together", p.width === 3200 && p.height === 1040, p);
		const o = look.placeFor({ x: 1900, y: 5, width: 1200, height: 800 }, a, a[0]); h.check("12 a usual place stays as it was", o.x === 1900 && o.y === 5 && o.width === 1200 && o.height === 800, o);
	});
};
