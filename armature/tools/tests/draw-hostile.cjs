// A 2D project or a picture from someone else: what is damaged or made to harm is refused with one sentence, and nothing else happens.
const J = JSON.stringify, zlib = require("node:zlib");
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), { check, fs, path } = h, { attempt, M } = D, good = D.quarters(40, 20), id = D.print(good);
	const state = () => h.js(`(()=>{const s=__animator.store;return JSON.stringify([s.doc,s.dirty,s.canUndo(),__animator.tabs.list().length,window.hurt??null])})()`);
	const asked = []; h.win.webContents.session.webRequest.onBeforeRequest((d, cb) => { if (!/^(file|devtools|data|blob):/.test(d.url)) asked.push(d.url); cb({}); });
	await D.project("Safe"); let n = 0;
	const bad = async (name, body, want) => { const f = D.put(`Bad${n++}`, body), was = await state(), m = await D.load(f); if (m) await h.key("Enter"); await h.nap(80); check(`not opened: ${name}`, m !== null && want.test(m) && await state() === was && fs.readFileSync(f, "utf8") === String(body), (m ?? "opened").replace(/\s+/g, " ").slice(0, 260)); };
	const change = (fn) => { const d = JSON.parse(D.text("X", [D.layer("p1", id, 40, 20)])); return J(fn(d) ?? d); };

	await attempt("files", async () => {
		await bad("empty", "", /r6draw/); await bad("cut off", change(() => { }).slice(0, 200), /r6draw/); await bad("not a project", "{}", /./);
		await bad("made by a newer Armature", change((d) => { d.schema = 4; d.layers.push({ id: "d1", kind: "sound", cels: [] }); }), /newer Armature/); await bad("pixel mode without its colours", change((d) => { d.schema = 3; d.stage.pixel = true; }), /stage\.colors/); await bad("a schema of 0", change((d) => { d.schema = 0; }), /schema/);
		await bad("no stage", change((d) => { delete d.stage; }), /stage/); for (const [k, v] of [["width", 0], ["width", 1e9], ["height", 10.5], ["height", "100"], ["background", "url(http://x/y.png)"], ["background", "red"], ["pixel", 1], ["extra", 1]]) await bad(`stage ${k} ${v}`, change((d) => { d.stage[k] = v; }), /stage/);
		await bad("a stage that is a list", change((d) => { d.stage = []; }), /stage/); await bad("a fingerprint that is a path", change((d) => { d.layers[0].asset = "../../secret"; }), /fingerprint/); await bad("a fingerprint that is an address", change((d) => { d.layers[0].asset = "https://example.com/a.png"; }), /fingerprint/);
		await bad("a size of 0", change((d) => { d.layers[0].w = 0; }), /whole numbers/); await bad("a size of a billion", change((d) => { d.layers[0].h = 1e9; }), /whole numbers/); await bad("visible: 'yes'", change((d) => { d.layers[0].visible = "yes"; }), /true or false/);
		await bad("a field nobody knows", change((d) => { d.layers[0].script = "alert(1)"; }), /script/); await bad("a box of a scene", change((d) => { d.layers[0] = { id: "o1", kind: "object", name: "Box", parent: null, shape: "box", color: "#ffffff" }; }), /pictures and drawings only|2D project/); await bad("a null", change((d) => { d.layers[0] = { id: "n1", kind: "null", name: "N", parent: null }; }), /pictures and drawings only/);
		await bad("301 layers", change((d) => { d.layers = Array.from({ length: 301 }, (_, i) => D.layer(`p${i + 1}`, id, 40, 20)); }), /300 layers/); await bad("a name of 5000 letters", change((d) => { d.layers[0].name = "x".repeat(5000); }), /200 letters/); await bad("two layers with one id", change((d) => { d.layers.push(d.layers[0]); }), /./);
		await bad("hanging from itself", change((d) => { d.layers[0].parent = { layer: "p1" }; }), /./); await bad("two that hang from each other", change((d) => { d.layers = [D.layer("p1", id, 4, 4, { parent: { layer: "p2" } }), D.layer("p2", id, 4, 4, { parent: { layer: "p1" } })]; }), /./);
		await bad("a value for nothing", change((d) => { d.statics["p9.position.x"] = 1; }), /p9/); await bad("a value that is no number", change((d) => { d.statics["p1.position.x"] = "1"; }), /./); await bad("a value past all numbers", change(() => { }).replace('"statics":{}', '"statics":{"p1.position.x":1e999}'), /./); await bad("an own __proto__", change(() => { }).replace('"statics":{}', '"statics":{"__proto__.x":1}'), /./);
		const sc = path.join(D.dir, "Odd", "Odd.r6scene"); fs.mkdirSync(path.dirname(sc), { recursive: true }); fs.writeFileSync(sc, J({ schema: 2, kind: "scene", meta: JSON.parse(D.text("x")).meta, comp: JSON.parse(D.text("x")).comp, layers: [D.layer("p1", id, 40, 20)], tracks: {}, statics: {}, markers: [] })); const m = await D.load(sc); check("a picture in a 3D scene's file is refused", /belongs in a 2D project/.test(m ?? ""), m ?? "opened"); if (m) await h.key("Enter");
	});
	await attempt("harmless", async () => {
		const name = `<img src=x onerror="window.hurt=1"><script>window.hurt=1</script>`, f = D.put("Tags", D.text("Tags", [D.layer("p1", id, 40, 20, { name })], { statics: { "p1.position.x": 1e300, "p1.scale.x": 1e300, "p1.rotation": 1e300, "p1.opacity": -5, "p1.scale.y": 0 } }), { [`${id}.png`]: good });
		check("a name full of code is only a name", await D.load(f) === null && await h.js("window.hurt") === undefined && (await D.layers())[0] === name); await h.nap(300); check("numbers past all sense draw nothing and break nothing", await h.js("__animator.studio.flat.stageAt(0,0).every(Number.isFinite)") === true && !(await h.modal()).length); await D.select("p1"); await h.nap(150); await h.click(...await D.at(50, 50)); check("nor does picking there", !(await h.modal()).length);
		// the file under a picture's fingerprint is another one
		const g = D.put("Swapped", D.text("Swapped", [D.layer("p1", "cd".repeat(32), 40, 20)]), { [`${"cd".repeat(32)}.png`]: good }); await D.load(g); await h.nap(300); check("a file that is not the picture it says is not shown", await h.js(`__animator.studio.flat.look("${"cd".repeat(32)}").state`) === "lost");
		const d2 = path.join(D.dir, "Linked"); const l = D.put("Linked", D.text("Linked", [D.layer("p1", "ef".repeat(32), 40, 20)])); fs.mkdirSync(path.join(d2, "assets", `${"ef".repeat(32)}.png`), { recursive: true }); check("a folder in a picture's place is no picture", await D.load(l) === null); await h.nap(200);
		check("nothing was asked of another computer", asked.length === 0, asked.slice(0, 3));
	});
	await attempt("pictures", async () => {
		await D.load(path.join(D.dir, "Safe", "Safe.r6draw")); await h.js(`__animator.tabs.switchTo(__animator.tabs.list().find(t=>/Safe/.test(t.path)).id)`); await h.nap(150);
		const refuse = async (name, file, bytes, want) => { const was = await state(), m = await D.bring(D.pic(file, bytes)); if (m) await h.key("Enter"); await h.nap(80); check(`not taken in: ${name}`, m !== null && want.test(m) && await state() === was, (m ?? "taken in").replace(/\s+/g, " ").slice(0, 240)); };
		await refuse("an empty file", "a.png", Buffer.alloc(0), /./); await refuse("text called .png", "b.png", Buffer.from("hello, this is no picture at all"), /PNG, JPG or WebP/); await refuse("an SVG with a script", "c.png", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><script>window.hurt=1</script></svg>`), /PNG, JPG or WebP/); await refuse("a web page called .jpg", "d.jpg", Buffer.from("<html><script>1</script></html>"), /PNG, JPG or WebP/);
		await refuse("a PNG cut in half", "e.png", good.subarray(0, 50), /./); await refuse("a PNG that says 60000 × 60000", "f.png", M.png(4, 4, () => D.R, [60000, 60000]), /too large|most|at most|pixels/); await refuse("a PNG that says 0 × 0", "g.png", M.png(4, 4, () => D.R, [0, 0]), /./); await refuse("one of 8000 × 8000", "h.png", M.png(4, 4, () => D.R, [8000, 8000]), /pixels|large/);
		const cut = Buffer.from(good); cut[60] ^= 255; cut[61] ^= 255; await refuse("a PNG with broken insides", "i.png", cut, /./).catch(() => { });
		await refuse("a JPG that is only its start", "j.jpg", Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), /./); await refuse("a WebP that is only its start", "k.webp", Buffer.from("RIFF\x00\x00\x00\x00WEBPVP8 ", "latin1"), /./);
		const heavy = path.join(D.dir, "..", "pictures", "heavy.png"); fs.writeFileSync(heavy, good); fs.truncateSync(heavy, 65 * 1048576); const was = await state(), m = await D.bring(heavy); if (m) await h.key("Enter"); check("not taken in: a file of 65 MB", /64 MB/.test(m ?? "") && await state() === was, m ?? "taken in"); fs.rmSync(heavy);
		const two = await D.bring(D.pic("ok.png", good), D.pic("no.png", Buffer.from("nope nope nope nope"))); check("good ones come in although one is refused, and only that is named", /no\n/.test(two ?? "") && !/ok\n/.test(two ?? "") && (await D.layers()).join() === "ok", J([two, await D.layers()])); await h.key("Enter"); await h.key("Ctrl+z"); check("nothing ran", await h.js("window.hurt") === undefined && asked.length === 0, asked);
	});
	await attempt("memory", async () => {
		// four pictures that say 45 million points each: more than all open projects may hold together
		const row = Buffer.alloc(1 + 6000 * 4), crcs = M.png(1, 1, () => D.R); void crcs; const big = (c) => bigPng(6000, 7500, c, row), ids = [], files = {};
		for (let i = 0; i < 4; i++) { const b = big(i * 40 + 20), k = D.print(b); ids.push(k); files[`${k}.png`] = b; }
		const f = D.put("Heavy", D.text("Heavy", ids.map((k, i) => D.layer(`p${i + 1}`, k, 6000, 7500))), files); const t0 = Date.now(); check("a project with far too many points opens", await D.load(f) === null); await h.until(`__animator.store.doc.layers.every(l=>__animator.studio.flat.look(l.asset).state!=="loading")`, 60000);
		const s = await h.js(`[__animator.store.doc.layers.map(l=>__animator.studio.flat.look(l.asset).state),__animator.studio.flat.heldNow()]`); check("what does not fit is left out, the rest is there", s[0].filter((x) => x === "ready").length === 3 && s[0].filter((x) => x === "full").length === 1 && s[1].room <= 1.5e8, J([s, Date.now() - t0]));
		const w = await h.js(`[...document.querySelectorAll("[data-warning]")].filter(n=>!n.hidden).map(n=>n.title)`); check("and its row says why", w.length === 1 && /too many large pictures/.test(w[0]), J(w));
		await h.js(`__animator.tabs.list().filter(t=>/Heavy/.test(t.path??"")).length`); await h.key("Ctrl+w"); await h.nap(400); check("closed, all of it is let go", (await h.js("__animator.studio.flat.heldNow()")).room < 1e6, J(await h.js("__animator.studio.flat.heldNow()")));
	});
};
const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ c >>> 8; return (c ^ 0xffffffff) >>> 0; };
/** A large picture of one colour that is small as a file. */
function bigPng(w, h, shade, row) {
	row.fill(shade); row[0] = 0; for (let i = 4; i < row.length; i += 4) row[i] = 255; const raw = Buffer.concat(Array.from({ length: h }, () => row.subarray(0, 1 + w * 4)));
	const chunk = (n, d) => { const b = Buffer.concat([Buffer.from(n), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o; }, head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}
