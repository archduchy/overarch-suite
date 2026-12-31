// The assets folder beside a file: what an imported model or picture is kept as, under its fingerprint. One shelf for models, one for pictures.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const isId = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
const print = (b) => crypto.createHash("sha256").update(b).digest("hex");
const stat = (p) => { try { return fs.statSync(p); } catch { return null; } };

/** ends: the endings its files can have; endOf(bytes): the one these bytes get; most: bytes of one file; root(): the animations folder; allowed(file): whether the page may have to do with that scene.
 * room: how many picked bytes wait in memory; beyond that the oldest whose file is still as it was are remembered only by their place. */
function shelf({ ends, endOf, most, root, allowed, room = Infinity }) {
	/** Files picked since the app started that are in no assets folder yet, and where the others were last seen. */
	const waiting = new Map(), seen = new Map(), like = new Map(), from = new Map();
	const face = (file) => { const s = stat(file); return s?.isFile() ? `${s.size} ${s.mtimeMs}` : null; }, saw = (id, file) => { seen.set(id, file); like.set(id, face(file)); };
	const folderOf = (scene) => path.join(path.dirname(scene), "assets");
	const good = (file, id) => {
		const s = stat(file);
		if (!s?.isFile() || s.size > most) return null;
		const b = fs.readFileSync(file);
		return print(b) === id ? b : null;
	};
	/** The bytes with this fingerprint: beside the scene, just picked, where they were last seen, or beside any scene in the animations folder. */
	const find = (id, scene) => {
		const at = (file) => { const b = good(file, id); if (b) saw(id, file); return b; };
		const inside = (folder) => { for (const e of ends) { const b = at(path.join(folder, id + e)); if (b) return b; } return null; };
		const near = allowed(scene) ? inside(folderOf(scene)) : null;
		if (near) return near;
		if (waiting.has(id)) return waiting.get(id);
		const last = seen.has(id) ? at(seen.get(id)) : null;
		if (last) return last;
		let all = []; try { all = fs.readdirSync(root(), { withFileTypes: true }); } catch (e) { if (e.code !== "ENOENT") throw e; }
		for (const d of all) if (d.isDirectory()) { const b = inside(path.join(root(), d.name, "assets")); if (b) return b; }
		return null;
	};
	/** For showing it: as `find`, but a file that lies beside the scene and isn't what it was any more is said to be damaged, not gone. */
	const read = (id, scene) => { const b = find(id, scene); if (!b && allowed(scene) && ends.some((e) => stat(path.join(folderOf(scene), id + e))?.isFile())) throw new Error("Its file in the assets folder is damaged."); return b; };
	/** Everything a scene uses is put in the assets folder beside it. Gives the ones that are nowhere to be found. */
	const keep = (scene, ids) => {
		const lost = [], folder = folderOf(scene);
		for (const id of new Set(ids)) {
			const places = ends.map((e) => path.join(folder, id + e));
			if (places.includes(seen.get(id)) && like.get(id) !== null && face(seen.get(id)) === like.get(id)) { waiting.delete(id); continue; }
			let to = places.find((p) => good(p, id));
			if (!to) {
				const bytes = find(id, scene);
				if (!bytes) { lost.push(id); continue; }
				to = path.join(folder, id + endOf(bytes));
				fs.mkdirSync(folder, { recursive: true });
				const half = `${to}.${crypto.randomBytes(4).toString("hex")}.tmp`;
				try { fs.writeFileSync(half, bytes, { flag: "wx" }); fs.renameSync(half, to); } catch (e) { fs.rmSync(half, { force: true }); throw e; }
			}
			saw(id, to); waiting.delete(id);
		}
		return lost;
	};
	/** Where a file was last seen, when that is not beside a scene in the animations folder, the only place `find` looks through after a new start; else null. */
	const away = (id) => { const f = seen.get(id); if (!f) return null; const p = path.relative(root(), f), parts = p.split(path.sep); return !path.isAbsolute(p) && parts.length === 3 && parts[0] !== ".." && parts[1] === "assets" ? null : f; };
	/** Takes in picked bytes: { id, fresh } (fresh: no scene can be using it yet). */
	const take = (bytes, file = null) => { const id = print(bytes), fresh = !waiting.has(id); waiting.set(id, bytes); if (file) from.set(id, [file, face(file)]); if (room < Infinity) lighten(id); return { id, fresh }; };
	/** Memory for the newest ones; `file` has to be named for that. A place inside an assets folder that `keep` knows stays the better one. */
	const lighten = (newest) => { let all = 0; for (const b of waiting.values()) all += b.length; for (const [id, b] of [...waiting]) { if (all <= room) return; const f = from.get(id); if (id === newest && b.length <= room || !f || f[1] === null || face(f[0]) !== f[1]) continue; saw(id, f[0]); waiting.delete(id); all -= b.length; } };
	return { find, read, keep, take, away, picked: (id) => waiting.get(id) ?? null, names: (id) => ends.map((e) => id + e), drop: (id) => { if (isId(id)) { waiting.delete(id); from.delete(id); } } };
}
module.exports = { shelf, isId, stat };
