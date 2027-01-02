// Folders of sounds (main/sound-folders.cjs): what is taken from a folder and what is left out, its limits, and the handlers behind the library's Folders tab, without a window. Alone: `node tools/tests/sound-folder.cjs`.
const J = JSON.stringify, fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { spawnSync } = require("node:child_process"), { tone } = require("./lib-drag.cjs");
async function run(check, root) {
	const F = require(path.join(root, "main/sound-folders.cjs")), S = require(path.join(root, "main/sounds.cjs")), base = fs.mkdtempSync(path.join(os.tmpdir(), `armature folders ${process.pid} `)) /* whose it is: one of a running process is in use */, mark = (f, flag) => spawnSync("attrib", [flag, f], { windowsHide: true });
	const put = (name, bytes) => { const f = path.join(base, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); return f; };
	let pitch = 100; const wav = (name, p = pitch += 7) => put(name, tone(.05 + (p % 40) / 1000, 0, p));
	let still = async () => { }; // until nothing is found out or written any more
	try {
		// a name with signs cmd would read, and letters outside the code page
		const lib = path.join(base, "lib & %TEMP% ^ ünï 音"), at = (n) => path.join(path.basename(lib), n);
		wav(at("a.wav"), 111); wav(at("sub/b.WAV")); wav(at("sub/deeper/c.wav")); wav(at("sub/copy of a.wav"), 111); put(at("fake.wav"), Buffer.from("this is a text with a sound's name, longer than a header")); put(at("notes.txt"), "x");
		wav(at(".dot/d.wav")); wav(at("hidden folder/e.wav")); wav(at("system folder/f.wav")); wav(at("sub/hidden.wav")); wav("outside/g.wav");
		mark(path.join(lib, "hidden folder"), "+h"); mark(path.join(lib, "system folder"), "+s"); mark(path.join(lib, "sub", "hidden.wav"), "+h");
		fs.symlinkSync(path.join(base, "outside"), path.join(lib, "junction"), "junction"); fs.symlinkSync(lib, path.join(lib, "sub", "loop"), "junction");
		const began = Date.now(), got = await F.scan([lib], S.kindOf), took = Date.now() - began, names = got.sounds.map((s) => s.name).sort(), said = got.said.join(" ");
		check("the sounds, subfolders too, the second of two that are the same marked as its copy", J(names) === J(["a", "b", "c", "copy of a"]) && J(got.sounds.filter((s) => s.twin).map((s) => [s.name, s.twin.name])) === J([["copy of a", "a"]]), names); check("the row says so, no sentence does", !/twice|cop(y|ies)/.test(said), said);
		check("a file with a sound's name that is none is named", /Not in the list, because there is no sound in it: fake\.wav\./.test(said), said);
		check("what was left out, and why, in one sentence", got.said[0] === "Not in the list: 1 file that is not a sound file, 4 hidden or system items, 2 links (links are not followed).", got.said[0]);
		check("a link that leads round in a circle holds nothing up", took < 8000 && !/did not tell/.test(said), [took, said]);
		check("the subfolder is told", got.sounds.find((s) => s.name === "c").sub === path.join("sub", "deeper"), got.sounds);

		const small = (o) => F.scan([lib], S.kindOf, undefined, { ...F.MOST, ...o });
		const deep = await small({ depth: 1 }); check("too deep is left out and said", !deep.sounds.some((s) => s.name === "c") && /1 folder more than 1 levels deep/.test(deep.said[0]), deep.said);
		const few = await small({ sounds: 2 }); check("only so many sounds", few.sounds.length === 2 && /over the limit of 2 sounds/.test(few.said[0]), [few.sounds.length, few.said]);
		const light = await small({ together: 12000 }); check("only so much together", light.sounds.reduce((n, s) => n + s.size, 0) <= 12000 && light.sounds.length < 3 && /over the limit/.test(light.said[0]), light.sounds);
		const big = await small({ file: 100 }); check("too large files", big.sounds.length === 0 && /files over 0 MB/.test(big.said[0]), big.said);
		const looked = await small({ looked: 2 }); check("it stops looking after so many", /stopped after 2 items/.test(looked.said.join(" ")), looked.said);
		const asked = Date.now(), none = await F.scan([path.join(base, "not there")], S.kindOf); check("a folder that is gone is told as gone", J(none.gone) === "[0]" && none.sounds.length === 0, none); check("at once", Date.now() - asked < 4000 && !/did not tell/.test(none.said.join()), [Date.now() - asked, none.said]);

		// an MP3 behind a tag that is longer than the first piece
		const frame = Buffer.alloc(417); frame.set([0xff, 0xfb, 0x90, 0x00]); const tag = Buffer.alloc(10 + 200000); tag.write("ID3"); tag[3] = 3; const n = 200000; tag.set([n >> 21 & 127, n >> 14 & 127, n >> 7 & 127, n & 127], 6);
		const mp3 = put("tagged/song.mp3", Buffer.concat([tag, frame, frame, frame])); check("an MP3 behind a long tag is one", await F.kindAt(mp3, S.kindOf, fs.statSync(mp3).size) === "mp3");

		// 2,000 files: the program stays awake, and Cancel ends it
		const many = path.join(base, "many"); for (let i = 0; i < 2000; i++) { const b = tone(.01, 0, 300); b.writeUInt32LE(i + 1, 44); put(`many/${i % 20}/${i}.wav`, b); }
		let last = Date.now(), worst = 0, used = process.cpuUsage(), cpu = 0; /* ms of processor time in the longest block: near 0, the program waited for Windows */ const beat = setInterval(() => { const n = Date.now() - last, u = process.cpuUsage(used); if (n > worst) { worst = n; cpu = Math.round((u.user + u.system) / 1000); } last = Date.now(); used = process.cpuUsage(); }, 10), t0 = Date.now(); let all; try { all = await F.scan([many], S.kindOf); } finally { clearInterval(beat); } // also when it fails: the timer alone would keep the program running for ever
		check("2,000 files are all found", all.sounds.length === 2000, [all.sounds.length, all.said]); check("and the program is never held up for long", worst < 250, { worst, cpu, took: Date.now() - t0 });
		// a busy PC: Windows takes 300 ms to start a program, and holds the thread that starts it for so long
		const cp = require("node:child_process"), inner = cp.ChildProcess.prototype.spawn; let here = 0; cp.ChildProcess.prototype.spawn = function (...a) { here++; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); return inner.apply(this, a); };
		try { last = Date.now(); worst = 0; const again = setInterval(() => { worst = Math.max(worst, Date.now() - last); last = Date.now(); }, 10); let slowly; try { slowly = await F.scan([lib], S.kindOf); } finally { clearInterval(again); } check("also not when Windows is slow to start the program that is asked for hidden files", worst < 250 && here === 0 && slowly.said[0] === got.said[0], { worst, startedHere: here, said: slowly.said[0] }); } finally { cp.ChildProcess.prototype.spawn = inner; }
		const job = { cancelled: false, kills: new Set(), looked: 0, found: 0 }, going = F.scan([many], S.kindOf, job); let over = false; const ended = () => { over = true; }; going.then(ended, ended); while (job.found < 50 && !over) await new Promise((r) => setTimeout(r, 2)); job.cancelled = true; check("Cancel ends it", await going === null && job.found < 2000, job.found);

		// behind the library: the handlers, sound.json, and the disk left alone
		const h = new Map(), call = (name, ...a) => h.get(name)(...a), file = path.join(base, "profile", "sound.json");
		let now = null; const start = () => { h.clear(); now = S.registerSounds({ handle: (c, fn) => h.set(c, fn), showOpen: async () => [path.join(base, "tagged")], root: () => base, granted: () => false, notes: () => file }); };
		start(); await call("sounds:saveSettings", { waves: false });
		const a = put("one.wav", tone(.05, 0, 500)), is = await call("folders:which", [lib, a, path.join(lib, "junction"), "", "relative", path.join(base, "not there")]);
		check("which dropped things are folders: a link and a file are not", J(is) === J([true, false, false, false, false, false]), is);
		check("files alone add nothing", await call("folders:add", [a]) === null);
		const settled = async () => { const end = Date.now() + 20000; while (await call("folders:progress") !== null) { if (Date.now() > end) throw new Error("still finding out after 20 s"); await new Promise((r) => setTimeout(r, 20)); } return call("folders:view"); }, same = (v) => J([v.folders, v.sounds, v.said]);
		still = async () => { await settled(); await now.folders.flush(); };
		const added = await call("folders:add", [lib, a]), view = await settled(), notes = () => JSON.parse(fs.readFileSync(file, "utf8"));
		check("a folder is added, its place remembered beside the settings", added.sounds.some((s) => s.name === "b") && view.sounds.length === 4 && J(notes().folders) === J([lib]) && notes().settings.waves === false, [view.said, notes()]);
		await call("folders:add", [lib.toUpperCase()]); await settled(); check("the same folder once", notes().folders.length === 1, notes().folders);
		await call("folders:pick"); const picked = await settled(); check("Add Folder… adds the chosen one", picked.folders.length === 2 && picked.sounds.length === 5 && notes().folders.length === 2, picked);
		const b = picked.sounds.find((s) => s.name === "b"), taken = await call("folders:take", b.id); check("a sound is handed over by its number", taken.name === "b" && taken.ext === "wav" && taken.bytes.length > 44 && taken.path === path.join(lib, "sub", "b.WAV"), [taken.name, taken.refused, taken.path]);
		await call("sounds:saveSettings", { waves: true }); check("saving the settings keeps the folders", notes().folders.length === 2);
		await settled(); await now.folders.flush(); start(); const again = await call("folders:list", false); check("after a start they are there", again.folders.length === 2 && again.sounds.length === 5, again.folders); await settled();
		wav(at("new.wav")); check("a new file is seen by Refresh", (await call("folders:list", false)).sounds.length === 5 && (await call("folders:list", true)).sounds.length === 6); await settled();
		const tree = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => [path.join(d, e.name), ...e.isDirectory() ? tree(path.join(d, e.name)) : []]), before = J(tree(lib)), left = await call("folders:remove", again.folders[0].id);
		check("Remove from Library takes it and its sounds out of the list", left.folders.length === 1 && left.sounds.length === 1 && J(notes().folders) === J([path.join(base, "tagged")]), left);
		check("and touches nothing on the disk", J(tree(lib)) === before);
		check("a number that is gone says so", /Refresh/.test((await call("folders:take", b.id)).refused ?? ""), (await call("folders:take", b.id)).name);
		// what is said of each folder is its own, and stopping says so and keeps what was there
		fs.mkdirSync(path.join(base, "none")); put("text/a.txt", "x"); const mixed = await F.scan([lib, path.join(base, "none"), path.join(base, "text"), path.join(base, "outside")], S.kindOf);
		check("each folder has its own sentences", mixed.by.length === 4 && /fake\.wav/.test(mixed.by[0].join()) && J(mixed.by[1]) === J(['"none" is empty.']) && /^"text" has no sounds in it\./.test(mixed.by[2][0]) && !/fake|hidden|links/.test(mixed.by[2].join()) && !mixed.by[3].length, mixed.by);
		const stopped = async (ask) => { const going = ask(); await call("folders:cancel"); while (await call("folders:progress") === null && await Promise.race([going.then(() => false), new Promise((r) => setTimeout(r, 1, true))])); await call("folders:cancel"); return going; };
		await settled(); const kept = J(notes().folders), list = await call("folders:list", false), no = await stopped(() => call("folders:add", [many])); check("a stopped adding says which folder was not added", no.cancelled === true && J(no.names) === J(["many"]), no); check("and the library is as it was", J(notes().folders) === kept && same(await settled()) === same(list));
		const re = await stopped(() => call("folders:list", true)); check("a stopped Refresh says so, the list stays", re.cancelled === true && same(await settled()) === same(list), re);
		const strict = await call("folders:add", [path.join(base, "text"), path.join(base, "none"), path.join(base, "outside")], true); check("where only sounds are wanted, folders without one are not added, and told", J(strict.without.map((f) => f.name)) === J(["text", "none"]) && /no sounds/.test(strict.without[0].said[0]) && strict.added.length === 1 && J(notes().folders) === J([...JSON.parse(kept), path.join(base, "outside")]) && strict.folders.every((f) => !["text", "none"].includes(f.name)), [strict, notes().folders]);
		await settled(); await now.folders.flush(); fs.rmSync(path.join(path.dirname(file), "sound-folders.json")); start(); const first = await stopped(() => call("folders:list", false)); check("stopped at the first look: the folders are there, and why no sounds are", first.stopped === true && first.folders.length === 2 && !first.sounds.length && /Refresh/.test(first.said[0]), first); check("one of them can be taken out all the same", (await call("folders:remove", first.folders[1].id)).folders.length === 1); await call("folders:list", true);
		// a folder that was deleted from the disk; one whose own place is gone too may be on a drive that is away
		wav("trash/t.wav"); wav("far/away/u.wav"); await call("folders:add", [path.join(base, "trash"), path.join(base, "far/away")]); const then = notes().folders; fs.rmSync(path.join(base, "trash"), { recursive: true }); fs.renameSync(path.join(base, "far"), path.join(base, "far 2"));
		const after = await call("folders:list", false); check("a folder deleted from the disk leaves the list with its sounds, and its name is told", J(after.dropped) === J(["trash"]) && after.folders.every((f) => f.name !== "trash") && after.sounds.every((s) => s.name !== "t") && J(notes().folders) === J(then.filter((p) => path.basename(p) !== "trash")), [after, notes().folders]);
		check("told once", (await call("folders:list", false)).dropped === undefined); check("a folder whose place can't be seen stays", (await call("folders:list", true)).folders.some((f) => f.name === "away") && notes().folders.includes(path.join(base, "far/away"))); fs.renameSync(path.join(base, "far 2"), path.join(base, "far")); check("and its sounds are back with it", (await call("folders:list", true)).sounds.some((s) => s.name === "u"));
		fs.rmSync(path.join(base, "far/away"), { recursive: true }); await settled(); await now.folders.flush(); start(); const late = await call("folders:list", false); check("deleted while the program was closed: gone at the next start", J(late.dropped) === J(["away"]) && !notes().folders.includes(path.join(base, "far/away")), late);
		const { lookAt } = require(path.join(root, "main/dropped.cjs")); if (lookAt) { const to = await lookAt(path.join(lib, "junction")); check("a dropped link to a folder is told as one", /^It is a link to a folder\..*drop the folder itself/i.test(to.why), to); }
		fs.mkdirSync(path.join(base, "bare")); put("words/a.txt", "x"); fs.mkdirSync(path.join(base, "was")); const sad = await F.scan([path.join(base, "bare"), path.join(base, "words"), path.join(base, "was", "gone")], S.kindOf);
		check("empty, without sounds and gone are said plainly", J(sad.said.slice(0, 3)) === J(['"bare" is empty.', '"words" has no sounds in it.', '"gone" is not there at the moment.']), sad.said);
	} finally { await still().catch((e) => check("it comes to rest at the end", false, e.message)); /* what is written later would make the folder anew */ for (const n of ["hidden folder", "system folder", "sub/hidden.wav"]) mark(path.join(base, "lib & %TEMP% ^ ünï 音", n), "-h"); mark(path.join(base, "lib & %TEMP% ^ ünï 音", "system folder"), "-s"); for (const n of ["sub/loop", "junction"]) { const link = path.join(base, "lib & %TEMP% ^ ünï 音", n); if (fs.lstatSync(link, { throwIfNoEntry: false })) fs.unlinkSync(link); } /* the links first: Electron's rmSync walks round the loop */ fs.rmSync(base, { recursive: true, force: true }); }
}
module.exports = async (h) => { await run((n, ok, got) => h.check(n, !!ok, got), path.join(process.env.R6T_APP, "out")); };
if (require.main === module) void require("./lib-alone.cjs")(run, path.join(__dirname, process.argv[2] ?? "../../app/out"));
