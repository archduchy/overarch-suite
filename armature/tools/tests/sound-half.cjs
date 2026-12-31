// A half folder of sounds: what takes it away again removes only the files this app put in, also at the start after a crash. Something the owner put in stays. Without a window: `node tools/tests/sound-half.cjs`.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
async function run(check, root) {
	const { registerExport } = require(path.join(root, "main/export.cjs")), base = fs.mkdtempSync(path.join(os.tmpdir(), "armature-half-")), kept = path.join(base, "settings"), into = path.join(base, "out"), u8 = (s) => new Uint8Array(Buffer.from(s)); fs.mkdirSync(kept); fs.mkdirSync(into);
	const open = () => { const calls = {}; const x = registerExport({ handle: (n, f) => { calls[n] = f; }, showSave: async () => null, showOpen: async () => into, ask: async () => 1, named: (s) => s, folder: () => into, notes: () => path.join(kept, "export.json"), memory: () => path.join(kept, "exports.json"), granted: () => true, reveal: () => {} }); return { calls, x }; };
	const half = () => fs.readdirSync(into).filter((n) => /\.half$/.test(n)), list = path.join(kept, "export.json.sounds"), begin = async (a) => { const j = await a.calls["export:begin"]("tracks", "Walk", { path: null, tab: 1 }, {}); for (const n of ["Feet.wav", "Start Times.csv"]) await a.calls["export:sound"](j.id, n, u8("RIFF"), null); return j; };
	try {
		let a = open(), j = await begin(a); await a.calls["export:stop"](j.id); await new Promise((r) => setTimeout(r, 300)); check("stopped: the half folder and the list are gone", !half().length && !fs.existsSync(list), [half(), fs.readdirSync(kept)]);
		j = await begin(a); fs.writeFileSync(path.join(into, half()[0], "mine.wav"), "owner"); await a.calls["export:stop"](j.id); await new Promise((r) => setTimeout(r, 300));
		let h = half(); check("stopped with something of the owner's in it: only that stays", h.length === 1 && fs.readdirSync(path.join(into, h[0])).join() === "mine.wav", h.map((n) => fs.readdirSync(path.join(into, n)))); fs.rmSync(path.join(into, h[0]), { recursive: true });
		// a crash: the note and the list stay as they are, and the app starts again
		a = open(); j = await begin(a); const at = path.join(into, half()[0]); await a.calls["export:sound"](j.id, "Feet 2.wav", u8("x"), null); const crash = `${at.slice(0, -14)}.89abcdef.half`; fs.cpSync(at, crash, { recursive: true }); fs.writeFileSync(path.join(kept, "export.json"), JSON.stringify({ half: crash, folder: into }));
		open(); check("after a crash the half folder goes", !fs.existsSync(crash) && !fs.existsSync(list), fs.existsSync(crash) && fs.readdirSync(crash));
		fs.mkdirSync(crash); for (const n of ["Feet.wav", "mine.txt", "mine.wav"]) fs.writeFileSync(path.join(crash, n), "x"); fs.writeFileSync(list, "Feet.wav\n..\\..\\settings\\export.json\n"); fs.writeFileSync(path.join(kept, "export.json"), JSON.stringify({ half: crash, folder: into }));
		open(); check("after a crash what the owner put in stays, and a changed list reaches nothing else", fs.readdirSync(crash).join() === "mine.txt,mine.wav" && fs.existsSync(path.join(kept, "export.json")), fs.readdirSync(crash)); await a.calls["export:stop"](j.id); await new Promise((r) => setTimeout(r, 300));
		a = open(); j = await begin(a); const end = await a.calls["export:end"](j.id); check("finished: the folder has its name, no list is left", fs.existsSync(path.join(into, end.name, "Feet.wav")) && !fs.existsSync(list), end);
	} finally { fs.rmSync(base, { recursive: true, force: true }); }
}
module.exports = async (h) => run(h.check, path.join(process.env.R6T_APP, "out"));
if (require.main === module) { let bad = 0; run((n, ok, got) => { if (!ok) bad++; console.log(`${ok ? "ok " : "BAD"} ${n}${ok ? "" : ` ${JSON.stringify(got)}`}`); }, path.resolve(__dirname, "../../app/out")).then(() => process.exit(bad ? 1 : 0), (e) => { console.error(e); process.exit(1); }); }
