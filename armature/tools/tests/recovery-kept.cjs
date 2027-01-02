// Autosave: what must never be lost without a word: copies that can't be read for a moment, copies of a later version, copies nobody was shown yet, the state after an
// undo, and the models and pictures of a restored file. First the part in main by itself, with folders and a clock of its own, then through the window.
const J = JSON.stringify, DAY = 864e5;
module.exports = async (h) => {
	const R = require("./lib-recovery.cjs")(h), { check, fs, path } = h, { attempt, K, P } = R, crypto = require("node:crypto"), at = (f) => path.join(process.env.R6T_APP, "out/main", f);
	const { registerRecovery, LIMIT } = require(at("recovery.cjs")), { shelf } = require(at("shelf.cjs")), { era } = require(at("../shared/base.mjs")), base = path.join(process.env.R6T_OUT, "alone"); fs.mkdirSync(base, { recursive: true });
	/** Holds a file as a virus scanner may: nobody else can read or delete it until it is let go. */
	const hold = (f) => { const d = fs.openSync(f, fs.constants.O_RDWR | 0x10000000); return () => fs.closeSync(d); };
	const files = (d) => { try { return fs.readdirSync(d, { recursive: true }).filter((f) => /\.(copy|bin)$/.test(f)).map((f) => f.replace(/^.*[\\/]/, "")).sort(); } catch { return []; } };
	/** The part in main as if the program had just started; now: the PC's clock. */
	const app = (name, { now = Date.now, knows = () => true } = {}) => {
		const calls = {}, make = (e) => shelf({ ends: [e], endOf: () => e, most: 1e9, root: () => path.join(base, "animations"), allowed: (s) => typeof s === "string" }), shelves = { models: make(".glb"), pictures: make(".png") }, home = path.join(base, name);
		const r = registerRecovery({ handle: (n, f) => { calls[n.slice(9)] = f; }, home: () => home, shelves, knows, grant() { }, now });
		return { ...calls, r, shelves, home, begin2: calls.begin, start: async (shown = true) => { const v = await calls.start(), all = Array.isArray(v) ? { left: v, went: [] } : v; if (shown) await calls.shown?.(); return all; },
			save: async (tab, text, o = {}) => { const n = await calls.begin(tab); await calls.part(n, text); return calls.end(n, { name: `T${tab}`, kind: "animation", path: null, models: [], pictures: [], ...o }); } };
	};
	/** A run that ended by force: what `fn` saved stays. */
	const crashed = async (name, fn, o) => { const a = app(name, o); await a.start(false); const v = await fn(a); a.r.gone(); return v; };
	const where = (name, f) => { const d = path.join(base, name); return path.join(d, fs.readdirSync(d, { recursive: true }).find((x) => x.endsWith(f))); };
	const M = Buffer.from("a model"), withModel = (a, text = "{\"a\":1}") => a.save(1, text, { kind: "scene", models: [a.shelves.models.take(M).id] });

	await attempt("a copy that is held", async () => {
		await crashed("held", withModel); const f = where("held", ".copy"), let1 = hold(f); let a = app("held"), l = (await a.start()).left; const was = files(a.home);
		check("it isn't called damaged", l.length === 1 && l[0].why === "now" && !l[0].name, J(l)); check("its model isn't swept", was.some((x) => x.endsWith(".bin")), J(was)); a.r.done(); check("nor when the window closes", files(a.home).length === 2, J(files(a.home))); let1();
		// the scanner is done, but the page still says OK to what it was told
		a = app("held"); const again = hold(f); l = (await a.start()).left; again(); for (const x of l) await a.drop(x.n); check("OK doesn't throw it away", files(a.home).length === 2, J(files(a.home))); a.r.done();
		a = app("held"); l = (await a.start()).left; const got = l[0]?.name ? await a.take(l[0].n) : null; check("at the next start it is offered, with its model", l.length === 1 && got?.text === "{\"a\":1}" && got.lost === 0 && !!a.shelves.models.find(crypto.createHash("sha256").update(M).digest("hex"), null), J(l)); await a.drop(l[0].n); check("thrown away then, nothing stays", !files(a.home).length, J(files(a.home)));
	});
	await attempt("held for a moment only", async () => {
		await crashed("moment", withModel); const free = hold(where("moment", ".copy")); setTimeout(free, 450); const a = app("moment"), t = performance.now(), { left } = await a.start(); check("it is asked again and offered", left.length === 1 && left[0].name === "T1", J([left, performance.now() - t]));
	});
	await attempt("many are held", async () => {
		await crashed("many", async (a) => { for (let i = 1; i <= 8; i++) await a.save(i, `{"a":${i}}`); }); const d = path.join(base, "many"), free = fs.readdirSync(d, { recursive: true }).filter((x) => x.endsWith(".copy")).map((x) => hold(path.join(d, x))); const t = performance.now(), { left } = await app("many").start(), ms = performance.now() - t; free.forEach((x) => x());
		check("eight of them don't make the start wait eight times", left.length === 8 && ms < 2500, J([left.length, ms]));
	});
	await attempt("the newest of two is held", async () => {
		await crashed("two", async (a) => { await a.save(1, "{\"a\":1}"); await a.save(1, "{\"a\":2}"); }); const f = where("two", "1-2.copy"), free = hold(f); let a = app("two"), l = (await a.start()).left; check("the older one is offered, and said to be older", l.length === 1 && l[0].name === "T1" && l[0].older === "now", J(l)); check("it is the older one", (await a.take(l[0].n)).text === "{\"a\":1}"); free(); await a.drop(l[0].n); check("the newer one stays when the older goes", J(files(a.home)) === J(["1-2.copy"]), J(files(a.home))); a.r.gone();
		a = app("two"); l = (await a.start()).left; check("and is offered next", l.length === 1 && (await a.take(l[0].n)).text === "{\"a\":2}", J(l)); await a.drop(l[0].n);
		await crashed("two", async (b) => { await b.save(1, "{\"a\":3}"); await b.save(1, "{\"a\":4}"); }); fs.truncateSync(where("two", "1-2.copy"), 5); a = app("two"); l = (await a.start()).left; check("the newest is damaged: said too", l.length === 1 && l[0].older === "damaged", J(l)); await a.drop(l[0].n); check("and that one goes along", !files(a.home).length);
	});
	await attempt("held after it was offered", async () => {
		await crashed("after", async (a) => { await a.save(1, "{\"a\":1}"); await a.save(1, "{\"a\":2}"); }); const a = app("after"), l = (await a.start()).left, free = hold(where("after", "1-2.copy")); let e = null, v = null; try { v = await a.take(l[0].n); } catch (x) { e = x.message; } free();
		check("never the older one in its place without a word", !v && /can't be read right now/.test(e), J([v, e])); check("nothing is gone, and a second try works", files(a.home).length === 2 && (await a.take(l[0].n)).text === "{\"a\":2}");
	});
	await attempt("a copy of a later version", async () => {
		await crashed("later", withModel); const f = where("later", ".copy"), t = fs.readFileSync(f, "utf8"), i = t.lastIndexOf("\n"); fs.writeFileSync(f, t.slice(0, i) + "\n" + J({ armature: era() + 1, other: "words" })); const a = app("later"), l = (await a.start()).left;
		check("it is known as one", l.length === 1 && l[0].why === "later", J(l)); await a.drop(l[0].n); a.r.done(); check("it and its model stay", files(a.home).length === 2, J(files(a.home)));
	});
	await attempt("days", async () => {
		const T0 = Date.UTC(2026, 11, 1); let t = T0; const now = () => t; const left = async (name, shown) => { const a = app(name, { now }), l = (await a.start(shown)).left; a.r.gone(); return l.length; };
		await crashed("days", withModel, { now }); t = T0 + 400 * DAY; check("400 days without opening the app: still offered", await left("days") === 1); t += DAY; check("a day after that: offered", await left("days") === 1); for (let i = 0; i < 28; i++) { t += DAY; if (await left("days") !== 1) { check(`offered on day ${i + 2}`, false); break; } } t += 1.5 * DAY; check("after 30 days of being offered it goes", await left("days") === 0 && !files(path.join(base, "days")).length, J(files(path.join(base, "days"))));
		t = T0; await crashed("clock", withModel, { now }); await left("clock"); t = T0 + 5000 * DAY; check("a clock that jumps ahead makes nothing old", await left("clock") === 1); t = T0 - 5000 * DAY; check("nor one that jumps back", await left("clock") === 1); t = T0 + DAY; check("nor the way back", await left("clock") === 1);
		t = T0; await crashed("unseen", withModel, { now }); for (let i = 0; i < 12; i++) { t += 6 * DAY; await left("unseen", false); } check("days on which nobody saw the question don't count", await left("unseen", false) === 1);
		t = T0; await crashed("spoilt", withModel, { now }); await left("spoilt"); const f = path.join(base, "spoilt", "offered.json"); for (const x of ["", "[]", "{\"high\":-5,\"days\":{}}", "{\"high\":1,\"days\":null}", "nonsense"]) { fs.writeFileSync(f, x); t += 40 * DAY; check(`the note about days reads ${x || "nothing"}: nothing goes`, await left("spoilt") === 1); }
	});
	await attempt("too large together", async () => {
		const T0 = Date.UTC(2026, 11, 1); let t = T0; const now = () => t, all = LIMIT.all, big = (n) => J({ a: "x".repeat(1000), n }), one = async (n, name) => { t += 1000; await crashed("large", (a) => a.save(1, big(n), { name }), { now }); };
		try {
			await one(1, "A"); await one(2, "B"); await one(3, "C"); LIMIT.all = 1500; let a = app("large", { now }), v = await a.start(); check("what nobody was shown yet stays, however large", v.left.length === 3 && !v.went.length, J(v)); a.r.gone();
			LIMIT.all = all; await one(4, "D"); LIMIT.all = 1500; a = app("large", { now }); v = await a.start(); check("then the ones left for later go, and are named", J(v.left.map((x) => x.name)) === J(["D"]) && J(v.went) === J(["C", "B", "A"]), J(v)); a.r.gone();
			a = app("large", { now }); v = await a.start(); check("the last one never goes for its size", v.left.length === 1 && !v.went.length, J(v));
		} finally { LIMIT.all = all; }
	});
	await attempt("files kept somewhere else", async () => {
		const far = path.join(base, "far", "S", "S.r6scene"), home = path.join(base, "animations", "S", "S.r6scene"); for (const f of [far, home]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, "{}"); }
		await crashed("else", async (a) => { const { id } = a.shelves.models.take(M); a.shelves.models.keep(far, [id]); check("said: nothing is lost", J(await a.save(2, "{\"a\":2}", { kind: "scene", models: [id] })) === "[]"); }); const a = app("else", { knows: () => false }), l = (await a.start()).left; await a.take(l[0].n); check("a new scene with a model kept beside a scene elsewhere has it again", !!a.shelves.models.find(crypto.createHash("sha256").update(M).digest("hex"), null), J(files(a.home)));
		const N = Buffer.from("another model"); await crashed("else2", async (b) => { const { id } = b.shelves.models.take(N); b.shelves.models.keep(home, [id]); await b.save(2, "{\"a\":2}", { kind: "scene", models: [id] }); }); check("one beside a scene in the animations folder is not kept twice", !files(path.join(base, "else2")).some((x) => x.endsWith(".bin")), J(files(path.join(base, "else2"))));
		fs.rmSync(path.join(path.dirname(home), "assets"), { recursive: true }); const b = app("else2"), m = (await b.start()).left, got = await b.take(m[0].n); check("one that is nowhere any more is counted", got.lost === 1, J(got));
	});

	// ---- through the window
	await h.js("__animator.studio.recovery.begun"); const modal = async () => (await h.modal()).join("\n");
	await attempt("window: held", async () => {
		await R.clean(); await R.fresh({ [P]: [K(0, 0), K(.5, 30)] }); await R.edit(3); await R.settled(); await R.edit(4); await R.settled(); const all = R.copies().sort((x, y) => x.f.localeCompare(y.f, "en", { numeric: true })), free = hold(all[1].file);
		try { await R.again(); let l = await R.left(); check("the older copy is offered with a word about the newer", l.length === 1 && l[0].says.some((x) => /newer copy can't be read right now/i.test(x)), J(l)); await R.go(); check("it opens", (await h.doc()).comp.length === 3); } finally { free(); }
		check("the newer copy is still there", fs.existsSync(all[1].file)); await R.again(); let l = await R.left(); check("next time both are offered", l.length === 2, J(l)); await R.go(); const d = await R.docs(); check("and the newer work is back", d.some((t) => t.doc.comp.length === 4), J(d.map((t) => t.doc.comp.length))); await R.clean();
		const f = R.plant({ name: "Held" }, await h.js("__animator.studio.recovery.text(__animator.store.doc)")), free2 = hold(f); try { await R.again(); check("one that can't be read at all: said, not called damaged", /can't be read right now/.test(await modal()) && !/damaged/.test(await modal()) && await R.label() === "Close", await modal()); await R.go(); } finally { free2(); } check("Close leaves it", fs.existsSync(f)); await R.again(); l = await R.left(); check("and it is offered next time", l.length === 1 && l[0].name === "Held", J(l)); await R.clean();
	});
	await attempt("window: undo while a copy is written", async () => {
		await R.clean(); await R.fresh({ [P]: [K(0, 0), K(.5, 30)] }); await R.edit(3); await R.settled(); const n = R.copies().length; await R.edit(7);
		// the undo comes in the middle: main holds the last answer back until it is done
		const put = fs.promises.open; let wait = null; fs.promises.open = async (p, ...a) => { if (/recovery/.test(String(p)) && !wait) { wait = h.js("__animator.store.undo()"); await wait; await h.nap(50); } return put.call(fs.promises, p, ...a); };
		try { await h.until("__animator.studio.recovery.times.length>0", 100); for (let i = 0; i < 100 && !wait; i++) await h.nap(100); } finally { fs.promises.open = put; } check("the undo came while it was written", !!wait && (await h.doc()).comp.length === 3, n);
		const ok = await R.settled(8000), last = R.copies().sort((x, y) => x.f.localeCompare(y.f, "en", { numeric: true })).at(-1); check("the newest copy is what the window shows", ok && JSON.parse(last.body).comp.length === 3, J([ok, JSON.parse(last.body).comp.length]));
	});
	await attempt("window: a model kept elsewhere", async () => {
		await R.clean(); const out = path.join(process.env.R6T_OUT, "outside", "Far"), f = path.join(out, "Far.r6scene"); await R.newScene("Far"); await R.tryBring(R.file("Far.glb", R.M.chain({ n: 2, len: 1.5 }))); fs.mkdirSync(out, { recursive: true }); h.queue.save.push(f); await h.key("Ctrl+Shift+s"); if (!await h.until(`__animator.file.path()===${J(f)}&&!__animator.store.dirty`, 6000)) throw new Error("not saved outside: " + await modal()); check("the model lies beside it", fs.readdirSync(path.join(out, "assets")).length === 1);
		// a new scene that uses the same model, never saved
		const layer = await h.js("JSON.parse(JSON.stringify(__animator.store.doc.layers[0]))"); await R.newScene("Near"); await h.store(`s.apply(d=>({...d,layers:[...d.layers,${J(layer)}]}),"model")`); await R.settled(); check("its copy has the model with it", R.assets().length === 1, J(R.assets()));
		// after a crash the app no longer knows the place outside: the shelf in main forgets it only with the program, so the file itself goes
		fs.rmSync(path.join(out, "assets"), { recursive: true }); await R.again(); await R.go(); const d = await h.doc(); check("restored with its model", d.meta.name === "Near" && d.layers.length === 1 && !!await h.js(`__animator.partCF("m1_b1")??null`), J([d.meta.name, await modal()])); check("no word about anything missing", !/could not be found/.test(await h.js("document.body.innerText")));
		// a scene that is no longer on the list of recent ones: its copy names a place the app may not go to
		await R.settled(); const c = R.copies().at(-1); await R.clean(); R.plant({ name: "Off the List", kind: "scene", path: path.join(process.env.R6T_OUT, "nowhere", "X.r6scene"), models: c.about.models }, c.body); fs.mkdirSync(path.join(R.home, "assets"), { recursive: true }); fs.writeFileSync(path.join(R.home, "assets", `${c.about.models[0]}.bin`), fs.readFileSync(path.join(R.src, "Far.glb")));
		await R.again(); check("a file the app may not go to opens as a new one", /opens as a new file/.test(J(await R.left()))); await R.go(); check("with its model", (await h.doc()).layers.length === 1 && !!await h.js(`__animator.partCF("m1_b1")??null`), await modal()); await R.clean();
		// and when a model is nowhere: said
		const none = "9".repeat(64); R.plant({ name: "Gone", kind: "scene", models: [none] }, c.body.replaceAll(c.about.models[0], none)); await R.again(); await R.go(); check("a model that is nowhere is said", /Restored, but a model or picture in it could not be found/.test(await h.js("document.body.innerText")), await modal()); await R.clean();
	});
};
