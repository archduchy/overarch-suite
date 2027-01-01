// "Send to Studio…" without a window and without Studio: main/studio-link.cjs against a stand-in for Studio's program (lib-studio-stand-in.cjs), what the text looks like whatever the names in the animation are, and what it does in a
// made-up place (lune). Alone: `node tools/tests/studio-link.cjs`.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { pathToFileURL } = require("node:url"), { execFileSync } = require("node:child_process"), J = JSON.stringify;
const STAND = path.join(__dirname, "lib-studio-stand-in.cjs"), nap = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { if (e.code === "ESRCH") return false; throw e; } };
const lune = (() => { const at = path.join(os.homedir(), ".rokit/tool-storage/lune-org/lune"); if (!fs.existsSync(at)) return null; return fs.readdirSync(at).map((v) => path.join(at, v, "lune.exe")).filter((f) => fs.existsSync(f)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1) ?? null; })();

/** Luau without its literals: strings become "", long ones too, comments go. Throws where a literal isn't closed. */
function bare(code) {
	let o = "", i = 0; const long = (at) => /^\[(=*)\[/.exec(code.slice(at, at + 60));
	while (i < code.length) {
		const c = code[i], two = code.slice(i, i + 2);
		if (two === "--") { const l = long(i + 2); if (l) { const e = code.indexOf(`]${l[1]}]`, i); if (e < 0) throw new Error("a comment isn't closed"); i = e + l[0].length; } else { const e = code.indexOf("\n", i); const t = code.slice(i, e < 0 ? code.length : e); o += t; i += t.length; } continue; } // comments stay: nothing of the document may be there either
		if (c === '"' || c === "'") { let k = i + 1; while (code[k] !== c) { if (k >= code.length || code[k] === "\n") throw new Error("a string isn't closed"); k += code[k] === "\\" ? 2 : 1; } o += '""'; i = k + 1; continue; }
		if (c === "`") throw new Error("a string with places to fill"); const l = c === "[" ? long(i) : null; if (l) { const e = code.indexOf(`]${l[1]}]`, i); if (e < 0) throw new Error("a long string isn't closed"); o += '""'; i = e + l[0].length; continue; }
		o += c; i++;
	}
	return o;
}
/** The long strings of a text: the sources that are sent along. */
const longs = (code) => [...code.matchAll(/^\t(Layout|SoundPlayer|Start) = \[(=*)\[\n([\s\S]*?)\]\2\],$/gm)].map((m) => ({ key: m[1], text: m[3] }));

async function run(check, root, out) {
	const dir = fs.mkdtempSync(path.join(out, "studio-link-")), { createStudioLink, findProgram, luauOf, WHY } = require(path.join(root, "main/studio-link.cjs")), load = (n) => import(pathToFileURL(path.join(root, "shared", n)).href), S = await load("sound.mjs"), F = await load("sound-roblox-file.mjs"), B = await load("sound-roblox.mjs");
	const warn = console.warn; console.warn = () => { }; // the reasons it notes for the log are what is provoked here
	const place = (id, name, more = {}) => ({ id, mode: "Edit", name: `${name} (placeId: ${more.placeId ?? 11})`, persistedToCloud: true, placeId: 11, state: "- Current Studio Mode: Edit\n- Available DataModels: Edit", ...more }), A = place("aaaa", "Arena"), A2 = place("bbbb", "Arena", { placeId: 22, name: "Arena (placeId: 22)" }), PLAY = place("cccc", "Lobby", { mode: "Play", placeId: 33 });
	const file = (id, name, more = {}) => S.make("file", { id, sha: id.at(-1).repeat(64), name, ext: "wav", frames: 48000, channels: 1, hits: [[4800, 1]], ...more });
	const sounds = (name = "Slash", o = {}) => ({ name, created: "2026-12-30T10:00:00.000Z", fps: 30, length: 4, loop: false, workArea: [0, 4], sound: S.out({ ...S.soundOf({}), files: o.files ?? [file("f1", o.sound ?? "Whoosh", o.file)], tracks: [S.make("track", { id: "t1", name: o.track ?? "Track" })], clips: [S.make("clip", { id: "c1", track: "t1", at: 0, from: 0, file: "f1", length: 48000, name: o.clip ?? "" })] }) });
	const docOf = (s) => ({ kind: "animation", meta: { name: s.name, created: s.created }, comp: { fps: s.fps, length: s.length, loop: s.loop, workArea: s.workArea } });
	let n = 0; const pids = [], stuck = [];
	/** A link to a stand-in with this plan. calls(): what it was asked. */
	const setUp = (plan, limits = {}, make = luauOf) => { const f = path.join(dir, `plan-${++n}.json`); fs.writeFileSync(f, J(plan)); const link = createStudioLink({ find: async () => ({ file: process.execPath, args: [STAND], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", STAND_IN: f } }), make, limits: { start: 15000, list: 15000, send: 15000, end: 400, again: 20, ...limits } }); return { link, calls: () => fs.existsSync(`${f}.log`) ? fs.readFileSync(`${f}.log`, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [], f }; };
	const ran = (t) => t.calls().filter((c) => c.params?.name === "execute_luau"), used = (t) => new Set(t.calls().map((c) => c.pid));
	/** All programs it started are gone. */
	const ended = async (t) => { const l = [...used(t)]; pids.push(...l); const from = performance.now(); while (l.some(alive) && performance.now() - from < 8000) await nap(50); if (l.some(alive)) stuck.push(l); return l.length > 0 && !l.some(alive); };

	// --- listing ---
	{
		const t = setUp({ lists: [[]] }), r = await t.link.list(); check("no place open, or Studio doesn't allow it: said, with what to do", r.why === WHY.none && /Enable Studio as MCP server/.test(r.why), r); check("the program is ended after it", await ended(t) && used(t).size === 1); check("nothing it asks of us is done", t.calls().some((c) => c.id === "s1" && c.error?.code === -32601));
		const u = setUp({ lists: [[], [A]] }), q = await u.link.list(); check("a Studio that is known only a moment later is found", q.places?.length === 1, q); await ended(u);
		const m = createStudioLink({ find: async () => null, make: luauOf }); check("the program isn't there: said", (await m.list()).why === WHY.missing); const x = createStudioLink({ find: async () => ({ file: path.join(dir, "none.exe"), args: [] }), make: luauOf }); check("it can't be started: said", (await x.list()).why === WHY.start);
		const v = setUp({ lists: [[A, A2, PLAY, place("dddd", "x", { name: "C:\\maps\\Hall.rbxlx", placeId: 0 }), place("eeee", "<b>\u0000\u202e\n1", { placeId: "7" })]] }), l = (await v.link.list()).places; await ended(v);
		check("two of one name are told apart; no id of Studio reaches the page", l.length === 5 && l[0].name === "Arena" && l[1].name === "Arena" && l[0].where === "Place 11" && l[1].where === "Place 22" && !J(l).includes("aaaa") && new Set(l.map((p) => p.key)).size === 5, l); check("one that is being played says so", l[2].playing && !l[0].playing); check("a file and an odd name", l[3].name === "C:\\maps\\Hall.rbxlx" && l[3].where === "A file on this PC" && l[4].name === "<b> 1" && l[4].where === "A file on this PC", [l[3], l[4]]);
		check("nothing is run by listing", !ran(v).length);
	}
	// --- sending ---
	const listed = async (plan, limits) => { const t = setUp(plan, limits), r = await t.link.list(); return { ...t, places: r.places }; };
	// a busy Studio leaves out for a moment which file it has open
	const F1 = { id: "ffff", mode: "Edit", name: "Hall.rbxlx", file: "C:\\maps\\Hall.rbxlx" }, { file: _, ...F0 } = F1;
	{ const t = await listed({ lists: [[F1], [F0], [F0], [F1]] }), r = await t.link.send(t.places[0].key, sounds(), {}); check("a place that doesn't name its file for a moment is waited for", r.done && ran(t).length === 1, r); await ended(t); }
	{ const t = await listed({ lists: [[F1], [F0]] }), r = await t.link.send(t.places[0].key, sounds(), {}); check("one that never names it again isn't taken for the same", r.why === WHY.changed && !ran(t).length && await ended(t), r); }
	{ const t = await listed({ lists: [[F1], [F0], [{ ...F1, file: "C:\\maps\\Other.rbxlx" }]] }), r = await t.link.send(t.places[0].key, sounds(), {}); check("nor one that names another file afterwards", r.why === WHY.changed && !ran(t).length && await ended(t), r); }
	{
		const t = await listed({ lists: [[A, A2, PLAY]] }), r = await t.link.send(t.places[1].key, sounds(), {}), c = ran(t); check("sent: what was made, and what has no id yet", J(r) === J({ done: { folder: "ReplicatedStorage.Slash", sounds: 1, without: ["Whoosh"], animation: false, replaced: false } }), r);
		check("with several places listed, only the picked one ever gets a call", c.length === 1 && c[0].params.arguments.studio_id === "bbbb" && t.calls().every((x) => x.method !== "tools/call" || x.params.name === "list_roblox_studios" && J(x.params.arguments) === "{}" || x === c[0] || x.params.arguments.studio_id === "bbbb"), c.map((x) => x.params.arguments.studio_id)); check("in the place itself, never in a test that runs", c[0].params.arguments.datamodel_type === "Edit");
		const s = sounds(), doc = { kind: "animation", meta: { name: s.name, created: s.created }, comp: { fps: 30, length: 4, loop: false, workArea: [0, 4] }, sound: S.parse(s.sound, { fail: (e) => { throw new Error(e); } }) }; check("the text is the one Claude gets from sound_layout, to the letter", c[0].params.arguments.code === F.soundLayout(doc, { luau: true }).luau);
		check("listing and sending are two programs, both ended", used(t).size === 2 && await ended(t)); check("only these two tools are ever used", new Set(t.calls().filter((x) => x.method === "tools/call").map((x) => x.params.name)).size === 2);
	}
	for (const [what, lists, why] of [["closed between listing and sending", [[A, A2], [A2]], WHY.gone], ["all closed", [[A], []], WHY.gone], ["played meanwhile", [[A], [{ ...A, mode: "Play" }]], WHY.playing], ["a mode nobody knows", [[A], [{ ...A, mode: undefined }]], WHY.playing], ["another place under the same id", [[A], [{ ...A2, id: "aaaa" }]], WHY.changed]]) { const t = await listed({ lists }), r = await t.link.send(t.places[0].key, sounds(), {}); check(`${what}: said, nothing sent, ended`, r.why === why && !ran(t).length && await ended(t), r); }
	{
		const t = await listed({ lists: [[PLAY]] }), r = await t.link.send(t.places[0].key, sounds(), {}); check("one that was being played from the start gets nothing", r.why === WHY.playing && !ran(t).length); check("a key that was never given: nothing is started", (await t.link.send("aaaa", sounds(), {})).why === WHY.gone && used(t).size === 2); const old = t.places[0].key; await t.link.list(); check("a key of an earlier list counts no more", (await t.link.send(old, sounds(), {})).why === WHY.gone); await ended(t);
	}
	// --- everything that can go wrong with the program ---
	// short only for the step that stays silent: the others, and the start of the program itself, take as long as this PC needs
	const soon = { hello: { start: 6000 }, list: { list: 1500 }, run: { send: 1500 } };
	for (const at of ["hello", "list"]) for (const [how, why] of [["never", WHY.slow], ["broken", WHY.odd], ["die", WHY.ended], ["error", WHY.odd], ...at === "list" ? [["refuse", WHY.odd]] : []]) { const t = setUp({ lists: [[A]], [at]: how }, how === "never" ? soon[at] : {}), r = await t.link.list(); check(`${at}: ${how}: a sentence, and the program is gone`, r.why === why && await ended(t), r); }
	{ const t = setUp({ lists: [[A]], hello: "late", list: "late" }), r = await t.link.list(); check("late, but in time: fine", r.places?.length === 1 && await ended(t), r); }
	for (const l of ["no json", "null", "{}", J({ studios: [{ name: "x" }] }), J({ studios: [A, A] }), J({ studios: [null] })]) { const t = setUp({ lists: l }), r = await t.link.list(); check(`a list that is none (${l.slice(0, 24)}): refused`, r.why === WHY.odd && await ended(t), r); }
	for (const [how, why] of [["never", WHY.unsure], ["broken", WHY.unsure], ["die", WHY.unsure], ["error", WHY.unsure]]) { const t = await listed({ lists: [[A]], run: how }, how === "never" ? soon.run : {}), r = await t.link.send(t.places[0].key, sounds(), {}); check(`while it was sent: ${how}: it says that it isn't sure`, r.why === why && ran(t).length === 1 && await ended(t), r); }
	{ const t = await listed({ lists: [[A]], run: "refuse" }), r = await t.link.send(t.places[0].key, sounds(), {}); check("Studio refuses: its own words, on one line", /^Roblox Studio answered: Not allowed here now /.test(r.why) && !/[\0\n]/.test(r.why), r); await ended(t); }
	for (const [answer, want] of [[{ why: "ReplicatedStorage has something else called Slash." }, /something else/], ["nil", /on their way/], ["[]", /on their way/]]) { const t = await listed({ lists: [[A]], answer }), r = await t.link.send(t.places[0].key, sounds(), {}); check(`the answer ${J(answer).slice(0, 30)}: no success is claimed`, want.test(r.why ?? ""), r); await ended(t); }
	{ const t = await listed({ lists: [[A]] }); const r = await Promise.allSettled([t.link.send(t.places[0].key, { ...sounds(), fps: "30" }, {}), t.link.send(t.places[0].key, { ...sounds(), sound: { files: [{ id: "f1" }] } }, {})]); check("sounds that can't be read: refused before anything is started", r.every((x) => x.status === "rejected") && used(t).size === 1, r); const none = await t.link.send(t.places[0].key, { ...sounds(), sound: {} }, {}); check("no sound at all: the same sentence as for the file", /No sound is heard/.test(none.why) && used(t).size === 1, none); await ended(t); }
	// --- stopping ---
	{
		const t = setUp({ lists: [[A]], list: "never" }), p = t.link.list(); for (let i = 0; i < 200 && !t.calls().some((c) => c.params?.name); i++) await nap(20); const second = await t.link.list(); t.link.stop(); const r = await p; check("Cancel ends it at once, and only one errand at a time", r.why === WHY.stopped && second.why === WHY.busy && await ended(t), [r, second]);
		const u = await listed({ lists: [[A]], run: "never" }), q = u.link.send(u.places[0].key, sounds(), {}); for (let i = 0; i < 200 && !ran(u).length; i++) await nap(20); u.link.stop(); check("Cancel after it was sent: no promise that nothing happened", (await q).why === WHY.unsure && await ended(u));
		const v = setUp({ lists: [[A]], list: "never", stays: true }), w = v.link.list(); for (let i = 0; i < 200 && !v.calls().some((c) => c.params?.name); i++) await nap(20); v.link.quit(); await w; check("Armature closes: the program is ended, also one that doesn't go by itself", await ended(v));
		const y = setUp({ lists: [[A]], stays: true }); await y.link.list(); check("one that doesn't go by itself is ended a moment after its answer", await ended(y)); check("no program is left of all these tests", pids.length > 30 && !stuck.length, stuck);
	}
	// --- finding the program ---
	{
		const base = path.join(dir, "Local"), put = (v, name, t) => { const d = path.join(base, "Roblox", "Versions", v); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, name); fs.writeFileSync(f, ""); fs.utimesSync(f, t, t); return f; }; put("version-1a", "StudioMCP.exe", 1000); const newest = put("version-2b", "StudioMCP.exe", 3000); put("version-3c", "RobloxPlayerBeta.exe", 4000); put("other", "StudioMCP.exe", 5000);
		const r = await findProgram({ LOCALAPPDATA: base }); check("the newest one that Roblox installed", r?.file === newest && r.args.length === 0, r); check("none there: null", await findProgram({ LOCALAPPDATA: path.join(dir, "nothing") }) === null);
	}
	console.warn = warn;

	// --- the text, whatever the names are ---
	{
		const BAD = "BADWORD", hostile = [`"${BAD}`, `\\"${BAD}`, `\\\\"..${BAD}..\\\\"`, `'${BAD}'`, `\n${BAD}()\n`, `\r${BAD}\r\n--`, `\u2028${BAD}\u2029`, `\0${BAD}\0"`, "`${" + BAD + "}`", "{" + BAD + "}", `--[[${BAD}]]`, `--[==[ ${BAD}`, `\\u{22}${BAD}`, `\\z ${BAD}`, `\\${BAD}\\`, `\ud800${BAD}"\udc00`, `</string>${BAD}<`, `]]>${BAD}`, "a".repeat(5000) + `"${BAD}`, `${"\\".repeat(1999)}"${BAD}`, `x${"\\\"".repeat(1500)}${BAD}`, ...Array.from({ length: 12 }, (_, k) => `]${"=".repeat(k)}]${BAD}[${"=".repeat(k)}[`), Array.from({ length: 30 }, (_, k) => `]${"=".repeat(k)}]`).join(BAD), `]${"=".repeat(3)}`, "]", "\\", '"', "", " "];
		const full = (o) => ({ files: [file("f1", o.sound, o.file)], tracks: [S.make("track", { id: "t1", name: o.track })], clips: [S.make("clip", { id: "c1", track: "t1", at: 0, from: 0, file: "f1", length: 48000, name: o.clip })], patterns: [], master: S.make("master", {}) }), whole = (name, o) => ({ ...sounds(), name, sound: full(o) }); // not even read as a file is: the text has to be safe by itself
		let bad = [], layouts = []; for (const h of hostile) {
			const s = whole(h, { sound: h, track: h, clip: h, file: { roblox: 5, source: { place: h, title: h, author: h, license: h, credit: h, url: h } } }); let r; try { r = F.soundLayout({ ...docOf(s), sound: s.sound }, { luau: true }); } catch (e) { bad.push([h.slice(0, 40), e.message]); continue; }
			try { const code = r.luau, l = longs(code); if (bare(code).includes(BAD)) bad.push([h.slice(0, 40), "outside a literal"]); if (l.length !== 3) bad.push([h.slice(0, 40), `${l.length} sources`]); if (bare(l[0].text).includes(BAD)) bad.push([h.slice(0, 40), "outside a literal in the layout"]); if (bare(code) !== bare((await luauOf(sounds("Plain", { sound: "Plain", track: "T", clip: "C", file: { roblox: 5, source: { place: "a", title: "b", author: "c", license: "d", credit: "e", url: "f" } } }), {})).luau) && B.clean(h)) bad.push([h.slice(0, 40), "the code around the literals is another one"]); layouts.push({ h, code, layout: l[0].text }); } catch (e) { bad.push([h.slice(0, 40), e.message]); }
		}
		check(`${hostile.length} hostile names, each in every place a name goes: nothing of them stands outside a literal, also not in a comment`, !bad.length && layouts.length === hostile.length, bad.slice(0, 8)); check("the check itself sees a name that got out", bare(`local a = "x" ${BAD}`).includes(BAD) && bare(`-- ${BAD}`).includes(BAD) && !bare(`local a = [=[ ${BAD}]] ]=]`).includes(BAD));
		const L = B.layoutOf({ kind: "animation", meta: { name: "x", created: "c" }, comp: { fps: 30, length: 4, loop: false, workArea: [0, 4] }, sound: S.parse(sounds().sound, { fail: (e) => { throw new Error(e); } }) }); let threw = 0; for (const v of ["1 } os.exit() --", NaN, Infinity, null, { toFixed: () => "x" }]) try { F.buildText({ ...L, voices: [{ ...L.voices[0], start: v }] }); } catch { threw++; } check("a number that is none gets no text at all", threw === 5, threw);
		if (lune) {
			fs.writeFileSync(path.join(dir, "cases.json"), J(layouts.map((x) => ({ code: x.code, layout: x.layout, name: B.clean(x.h, 90) || "Animation" })))); fs.writeFileSync(path.join(dir, "names.luau"), `local fs, luau, serde, process = require("@lune/fs"), require("@lune/luau"), require("@lune/serde"), require("@lune/process")\nlocal wrong = {}\nfor i, c in serde.decode("json", fs.readFile(process.args[1] .. "/cases.json")) do\n\tlocal fine, e = pcall(function()\n\t\tluau.compile(c.code)\n\t\tlocal got = luau.load(luau.compile(c.layout), { environment = {}, injectGlobals = false })()\n\t\tassert(got.Name == c.name, "another name")\n\t\tassert(#got.Voices == 1 and #got.Voices[1].Sound > 0, "another layout")\n\tend)\n\tif not fine then\n\t\ttable.insert(wrong, { i, tostring(e) })\n\tend\nend\nprint(serde.encode("json", { wrong = wrong }))\n`);
			const r = JSON.parse(execFileSync(lune, ["run", path.join(dir, "names.luau"), dir], { windowsHide: true, timeout: 60000 }).toString()); check("Luau itself reads every one of them, and gets the name back as it is", Object.keys(r.wrong).length === 0, r.wrong);
		} else console.log("skipped, not on this PC: lune");
	}
	if (lune) await inPlace(check, dir, luauOf, sounds, file);
	fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

/** The text run in a made-up place (studio-place.luau): twice, beside a foreign folder, when something fails halfway, while it is played. */
async function inPlace(check, dir, luauOf, sounds, file) {
	const one = (await luauOf(sounds("Slash", { file: { roblox: 111 } }), {})).luau, two = (await luauOf(sounds("Slash", { sound: "Punch" }), {})).luau, other = (await luauOf({ ...sounds("Slash"), created: "2026-12-30T11:00:00.000Z" }, {})).luau; for (const [n, t] of Object.entries({ one, two, other })) fs.writeFileSync(path.join(dir, `${n}.luau`), t);
	let r; try { r = JSON.parse(execFileSync(lune, ["run", path.join(__dirname, "studio-place.luau"), dir], { windowsHide: true, timeout: 60000 }).toString()); } catch (e) { check("the made-up place", false, `${e.stdout ?? ""}${e.stderr ?? ""}` || e.message); return; }
	for (const [name, ok, got] of r) check(`in a place: ${name}`, ok === true, got);
}

if (require.main === module) {
	let good = 0, all = 0; const check = (name, ok, got) => { all++; if (ok) good++; else console.log(`BAD  ${name}`, got === undefined ? "" : (typeof got === "string" ? got : J(got))?.slice(0, 1500)); if (process.argv.includes("-v") && ok) console.log(`ok   ${name}`); };
	const out = path.join(__dirname, "../../test-runs/plain"); fs.mkdirSync(out, { recursive: true });
	run(check, path.join(__dirname, "../../app/out"), out).then(() => { console.log(`${good}/${all}`); process.exitCode = good === all ? 0 : 1; }, (e) => { console.error(e); process.exitCode = 1; });
}
module.exports = async (h) => run((n, ok, got) => h.check(n, ok, got), path.join(process.env.R6T_APP, "out"), process.env.R6T_OUT);
