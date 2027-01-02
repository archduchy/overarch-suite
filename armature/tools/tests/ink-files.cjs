// Drawings in a file: saved and opened again, projects of 0.6.0, a save that fails or is broken off, Save As, and that scenes stay what they were.
const J = JSON.stringify;
const { messageOf, DAMAGED } = require("./lib-message.cjs");
module.exports = async (h) => {
	const D = require("./lib-ink.cjs")(h), { check, fs, path } = h, { seen, like, attempt, tool, set, line, click, pen, cels, whole } = D, root = D.dir, read = (f) => fs.readFileSync(f, "utf8");
	const R = [255, 0, 0], strip = (x) => x.replace(/"modified": "[^"]*"/, "");
	let file, text;
	await attempt("round trip", async () => {
		await D.project("Book", 200, 100, { background: "#ffffff" }); await D.zoom(200); await tool("brush"); await set("size", 7); await set("ink", "#ff0000"); await line([20, 20], [90, 20], [90, 80], [20, 80], [20, 20]); await pen([[110, 20, .2], [180, 70, .9]]); await h.store("s.setTime(.5)"); await h.key("F6"); await tool("eraser"); await line([20, 50], [60, 50]); await tool("fill"); await set("ink", "#3366cc"); await h.store("s.setTime(1)"); await h.key("F6"); await click(60, 40);
		file = path.join(root, "Book", "Book.r6draw"); await D.save(); text = read(file); const d = await h.doc(), pix = await whole(), j = JSON.parse(text);
		check("the file says that drawings are in it", j.schema === 2 && j.kind === "draw" && j.layers[0].kind === "drawing" && j.layers[0].cels.length === 3 && j.layers[0].cels[2].art.at(-1).tool === "fill", J([j.schema, j.layers[0].cels.map((c) => c.art.map((a) => a.tool))]));
		check("one stroke is one line of it", text.split("\n").filter((l) => /"points"|"shape"/.test(l)).length === d.layers[0].cels.reduce((n, c) => n + c.art.length, 0), text.slice(0, 900)); check("no picture files are made for it", !fs.existsSync(path.join(root, "Book", "assets")), fs.readdirSync(path.join(root, "Book")));
		await h.key("Ctrl+w"); await h.until("!__animator.store.doc.stage", 4000); check("it opens again", await D.load(file) === null); check("with every stroke", J((await h.doc()).layers) === J(d.layers)); await D.zoom(200); await h.store("s.setTime(1)"); await h.store("s.setSelection({keys:[],layer:null,props:[]})"); await h.nap(80);
		const again = await whole(); await h.store("s.setTime(0)"); await h.nap(60); await h.store("s.setTime(1)"); check("and shows the same picture", again === await whole() && like((await seen([60, 40]))[0], [51, 102, 204], 0) && like((await seen([20, 25]))[0], R, 0), J([pix, again]));
		await h.store(`s.apply(d=>({...d,comp:{...d.comp,loop:true}}),"x");s.apply(d=>({...d,comp:{...d.comp,loop:false}}),"y")`); await D.save(); check("saved again it is the same file", strip(read(file)) === strip(text));
	});
	await attempt("0.6.0", async () => {
		const png = D.quarters(40, 20), id = D.print(png), old = D.text("Old", [D.layer("p1", id, 40, 20)], { statics: { "p1.position.x": 50, "p1.position.y": 50 }, tracks: { "p1.rotation": [D.K(0, 0), D.K(1, 90)] } }), f = D.put("Old", old, { [`${id}.png`]: png });
		check("a project of 0.6.0 opens", await D.load(f) === null && (await h.doc()).layers.length === 1); await h.store(`s.apply(d=>({...d,comp:{...d.comp,loop:true}}),"x");s.apply(d=>({...d,comp:{...d.comp,loop:false}}),"y")`); await D.save(); const j = JSON.parse(read(f)), o = JSON.parse(old); const same = (k) => J(j[k]) === J(o[k]); check("saved without a drawing it stays a file 0.6.0 can open, everything in it as it was", j.schema === 1 && ["kind", "comp", "stage", "layers", "tracks", "markers"].every(same) && j.statics["p1.position.x"] === 50 && !/cels/.test(J(j)), read(f).slice(0, 400));
		await D.zoom(200); await tool("brush"); await set("size", 10); await set("ink", "#ff0000"); await line([120, 50], [180, 50]); await D.save(); check("with one it is a file of 0.6.1", JSON.parse(read(f)).schema === 2); await h.key("Ctrl+z"); await D.save(); check("and without it again one of 0.6.0", JSON.parse(read(f)).schema === 1, J((await D.layers())));
	});
	await attempt("a failed save", async () => {
		await D.load(file); await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>t.path===${J(file)}).id)`); await h.nap(150); await D.zoom(200); await h.store("s.setTime(0)"); await tool("brush"); await set("ink", "#00a000"); await line([100, 90], [180, 90]); const good = read(file), P = fs.promises, real = { rename: P.rename, open: P.open };
		const stays = async (name) => { await h.key("Ctrl+s"); await h.until(`!!document.querySelector(".modal")||!__animator.store.dirty`, 9000); await h.nap(100); const m = (await h.modal()).join(" "); if (m) await h.key("Enter"); await h.nap(100); check(`${name}: the last good file is untouched, the work still open`, read(file) === good && await h.js("__animator.store.dirty") === true && fs.readdirSync(path.dirname(file)).join() === "Book.r6draw", J([m, fs.readdirSync(path.dirname(file))])); check(`${name}: and the app says so`, m.length > 5 && m.length < 600, m); };
		try {
			P.rename = async (a, b) => { if (String(b) === file) throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" }); return real.rename.call(P, a, b); }; await stays("the file can't be put in place"); P.rename = real.rename;
			P.open = async (p, ...a) => { const t = await real.open.call(P, p, ...a); if (!String(p).includes("Book.r6draw") || a[0] !== "wx") return t; return new Proxy(t, { get(o, k) { if (k === "writeFile") return async (x) => { await o.writeFile(String(x).slice(0, 500), "utf8"); throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); }; const v = o[k]; return typeof v === "function" ? v.bind(o) : v; } }); }; await stays("the disk fills up half way");
		} finally { P.rename = real.rename; P.open = real.open; }
		await D.save(); check("the next save works", read(file) !== good && JSON.parse(read(file)).layers[0].cels[0].art.length === JSON.parse(good).layers[0].cels[0].art.length + 1 && !(await h.js("__animator.store.dirty")));
		fs.writeFileSync(path.join(path.dirname(file), ".Book.r6draw.1-2-3.tmp"), read(file).slice(0, 300)); const before = J((await h.doc()).layers); await h.key("Ctrl+w"); await h.until(`__animator.file.path()!==${J(file)}`, 4000); check("what a crash left behind half written does not matter", await D.load(file) === null && J((await h.doc()).layers) === before && !(await h.modal()).length); fs.rmSync(path.join(path.dirname(file), ".Book.r6draw.1-2-3.tmp"), { force: true });
	});
	await attempt("save as", async () => {
		const to = path.join(root, "Other", "Other.r6draw"); fs.mkdirSync(path.dirname(to), { recursive: true }); h.queue.save.push(to); const was = J((await h.doc()).layers), mine = read(file); await h.key("Ctrl+Shift+s"); await h.until(`__animator.file.path()===${J(to)}`, 5000); await h.nap(150); check("Save As takes the drawings along", J(JSON.parse(read(to)).layers) === was && read(file) === mine, J(await h.modal()));
	});
	await attempt("beside", async () => {
		await D.newScene("Room"); await h.press("[data-action=new-box]"); await D.save(); const r = JSON.parse(read(path.join(root, "Room", "Room.r6scene"))); check("a scene's file knows nothing of drawings", r.schema === 2 && r.kind === "scene" && !("stage" in r) && !/cels/.test(J(r)));
		const f = path.join(root, "Odd2", "Odd2.r6scene"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, J({ ...r, layers: [{ id: "d1", kind: "drawing", name: "x", parent: null, visible: true, locked: false, cels: [] }] })); const m = await D.load(f); const M1 = messageOf(h), seen = m === null ? null : await M1.look(); check("a scene with a drawing in it is refused", seen && DAMAGED.test(seen.text) && /drawing|kind/.test(seen.fault), seen); if (seen) check("Close closes the message", await M1.close());
	});
};
