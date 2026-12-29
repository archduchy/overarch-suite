// .fbx and .blend files: the Blender on this PC, started unseen, turns a copy in its own memory into a .glb. The file is untrusted, a .blend can even
// carry programs: Blender starts with its factory settings, without the owner's add-ons, with scripts inside files switched off, and with folders of its
// own for everything it wants to keep. It writes into a folder of this app, never beside the file. The owner's own open Blender is never touched: only
// the process started here is ended, by a stop, by the time limit, or when Armature goes away. Simulations in a .blend write where the file says: the
// script (blender-convert.py) first gives up the right to write anywhere but in its own folder.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), cp = require("node:child_process");
const { LIMITS, Refused } = require("../shared/glb.mjs");

const OLDEST = [4, 2], MINUTES = 10, BIGGEST = 2048 * 1048576, JOB = /^job-[0-9a-f]{16}$/, GB = (n) => `${(n / 1073741824).toFixed(1)} GB`;
/** Whether this file needs Blender. */
const wants = (file) => [".fbx", ".blend"].includes(path.extname(file).toLowerCase());
/** For sorting: the newest first. */
const order = (a, b) => b[0] - a[0] || b[1] - a[1];

/** The newest Blender on this PC: { exe, version }, or null. Looked up each time, so one installed meanwhile is found. */
function find(env = process.env) {
	const places = env.R6ANIM_BLENDER ? [env.R6ANIM_BLENDER] : [...new Set([env.ProgramW6432, env.ProgramFiles, "C:\\Program Files"].filter(Boolean))].map((p) => path.join(p, "Blender Foundation")), found = [];
	for (const place of places) {
		let names = []; try { names = fs.readdirSync(place); } catch { continue; }
		for (const n of names) {
			const m = /^Blender (\d+)\.(\d+)$/i.exec(n), exe = path.join(place, n, "blender.exe");
			if (m && fs.statSync(exe, { throwIfNoEntry: false })?.isFile()) found.push({ exe, version: [Number(m[1]), Number(m[2])] });
		}
	}
	return found.sort((a, b) => order(a.version, b.version))[0] ?? null;
}

/** How many bytes are in a folder, all the way down. */
async function weight(dir) { let n = 0; for (const e of await fs.promises.readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])) if (e.isFile()) n += (await fs.promises.stat(path.join(e.parentPath, e.name)).catch(() => null))?.size ?? 0; return n; }

/** `home`: the folder conversions happen in (made when needed, gone afterwards). */
function converter({ home }) {
	let job = null;
	const drop = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).then(() => fs.promises.rmdir(home()).catch(() => {}), (e) => console.warn("left from a conversion:", e.message));
	/** What a power cut or a crash left behind: only folders with a name given here. */
	const tidy = async () => { let names = []; try { names = await fs.promises.readdir(home()); } catch { return; } for (const n of names) if (JOB.test(n) && path.join(home(), n) !== job?.dir) await drop(path.join(home(), n)); };
	tidy();

	function stop() { const j = job; if (!j || j.over) return; j.over = "stopped"; j.child?.kill(); }

	/** { bytes, notes }, or null when it was stopped. Throws Refused with a sentence. */
	async function convert(file) {
		if (job) throw new Refused("Another file is still being brought in.");
		const kind = path.extname(file).toLowerCase(), s = fs.statSync(file, { throwIfNoEntry: false });
		if (!s?.isFile()) throw new Refused("That file is no longer there.");
		if (s.size > BIGGEST) throw new Refused(`This file is ${GB(s.size)}; the most Armature takes is ${GB(BIGGEST)}.`);
		const blender = find();
		if (!blender) throw new Refused(`Armature needs Blender to open ${kind} files, and Blender is not on this PC. Install it, or save the model as .glb in the program it comes from.`);
		if (order(OLDEST, blender.version) < 0) throw new Refused(`Armature needs Blender ${OLDEST.join(".")} or newer to open ${kind} files; this PC has ${blender.version.join(".")}. Install a newer one, or save the model as .glb.`);
		const dir = path.join(home(), `job-${crypto.randomBytes(8).toString("hex")}`), at = (n) => path.join(dir, n), j = job = { dir, step: "start", over: null, child: null, version: blender.version.join(".") };
		try {
			for (const n of ["config", "scripts", "extensions", "data", "temp"]) await fs.promises.mkdir(at(n), { recursive: true });
			await fs.promises.writeFile(at("convert.py"), fs.readFileSync(path.join(__dirname, "blender-convert.py")));
			// Without its rights Blender can't reach other computers, also not for this very file: from a share or a mapped drive it gets a copy
			let real = file; try { real = fs.realpathSync.native(file); } catch { /* as it is */ }
			const far = /^\\\\(?!\?\\[A-Za-z]:)/.test(real) || /^[\\/]{2}(?![?.][\\/])/.test(file), from = far ? at("file" + kind) : file; if (far) await fs.promises.copyFile(file, from);
			if (j.over) return null;
			const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BLENDER|PYTHON|OCIO|CYCLES|ELECTRON|R6ANIM)/i.test(k)));
			Object.assign(env, { BLENDER_USER_RESOURCES: dir, BLENDER_USER_CONFIG: at("config"), BLENDER_USER_SCRIPTS: at("scripts"), BLENDER_USER_EXTENSIONS: at("extensions"), BLENDER_USER_DATAFILES: at("data"), TEMP: at("temp"), TMP: at("temp") });
			const args = ["-b", "--factory-startup", "--disable-autoexec", "--offline-mode", "-noaudio", "--python-exit-code", "3", "--python", at("convert.py"), "--", from, at("model.glb"), at("said.json")];
			// a small file can make Blender fill the disk: the folder of the job is looked at while it runs
			const limit = Number(process.env.R6ANIM_BLENDER_LIMIT) || MINUTES * 60000, code = await new Promise((resolve, reject) => {
				const child = j.child = cp.spawn(blender.exe, args, { cwd: dir, env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] }); let tail = "", line = "";
				const timer = setTimeout(() => { if (!j.over) { j.over = "late"; child.kill(); } }, limit);
				const look = setInterval(async () => { if (!j.over && await weight(dir) > BIGGEST * 2 && !j.over) { j.over = "large"; child.kill(); } }, 1000);
				child.stdin.on("error", () => {});
				child.stdout.setEncoding("utf8").on("data", (t) => { const all = (line + t).split(/\r?\n/); line = all.pop().slice(-500); for (const l of all) { const m = /^@armature (\w+)/.exec(l); if (m) j.step = m[1]; } tail = (tail + t).slice(-4000); });
				child.stderr.setEncoding("utf8").on("data", (t) => { tail = (tail + t).slice(-4000); });
				child.once("spawn", () => { if (j.over) child.kill(); });
				child.once("error", (e) => { clearTimeout(timer); clearInterval(look); reject(e); });
				child.once("close", (c) => { clearTimeout(timer); clearInterval(look); if (c && !j.over) console.warn(`Blender ended with ${c}:`, tail); resolve(c); });
			});
			if (j.over === "stopped") return null;
			if (j.over === "late") throw new Refused(`Blender was not done after ${Math.max(1, Math.round(limit / 60000))} minutes, so it was stopped. Try a simpler file, or save the model as .glb in Blender itself.`);
			if (j.over === "large") throw new Refused("This file became far too large when Blender read it, so it was stopped.");
			j.step = "read";
			let said = {}; try { said = JSON.parse(await fs.promises.readFile(at("said.json"), "utf8")); } catch { /* it never got that far */ }
			if (said.why === "nothing") throw new Refused(`There is nothing to show in this file: ${kind === ".blend" ? "no object in it is visible in Blender" : "it has no meshes"}.`);
			if (said.why === "network") throw new Refused(`This file points to another computer${said.host ? ` (${said.host})` : ""}. Blender would contact it just by opening the file, so it was not opened. Make its paths local in Blender, or save the model as .glb there.`);
			if (said.why === "open drive") throw new Refused("This file is on a drive where Windows can't keep Blender from changing files. Copy it to a disk of this PC, then import it from there.");
			if (said.why === "unsafe") throw new Refused(`Blender ${j.version} could not be shut off from your other files, so this one was not opened. Save the model as .glb in Blender itself.`);
			const size = (await fs.promises.stat(at("model.glb")).catch(() => null))?.size ?? 0;
			if (code !== 0 || said.ok !== true || size === 0) throw new Refused(kind === ".blend" ? `Blender ${j.version} could not open this file. It may be damaged, or saved by a newer Blender.` : `Blender ${j.version} could not read this file. It may be damaged, or not a real .fbx file.`);
			if (size > LIMITS.file) throw new Refused(`This model is ${Math.round(size / 1048576)} MB once it is read; the most Armature takes is ${Math.round(LIMITS.file / 1048576)} MB.`);
			const bytes = await fs.promises.readFile(at("model.glb"));
			if (j.over) return null;
			const left = Array.isArray(said.left) ? said.left : [];
			return { bytes, notes: [left.includes("shapes") ? "its face shapes were left out" : "", left.includes("surface") ? "movement of its surfaces (cloth, waves, hooks) was left out" : "", left.includes("fluid") ? "its smoke or liquid was left out" : "", left.includes("network") ? "its files on other computers were left out" : "", left.includes("beside") ? "the files that lay beside it were left out" : "", left.includes("actions") ? "its other animations were left out" : ""].filter(Boolean) };
		} catch (e) {
			if (j.over === "stopped") return null;
			if (e instanceof Refused) throw e;
			if (e.code === "ENOSPC") throw new Refused(`The disk ${path.parse(dir).root} is full, so the file could not be read. Make room, then try again.`);
			if (e.syscall === "copyfile") throw new Refused(`This file could not be copied from the other computer: ${e.message}`);
			throw new Refused(`Blender ${j.version} could not be started: ${e.message}`);
		} finally { j.over ??= "done"; job = null; drop(dir); }
	}
	return { convert, stop, step: () => job?.step ?? null, tidy };
}
module.exports = { converter, find, wants };
