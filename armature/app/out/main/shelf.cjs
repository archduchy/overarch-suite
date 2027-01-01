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
	// What is looked for and put down is written once, as steps (generators): `steps` has them done at once, `calmly` lets everything else go on meanwhile.
	/** Step: the bytes of this file when they have this fingerprint, else null. */
	const good = { now: (file, id) => { const s = stat(file); if (!s?.isFile() || s.size > most) return null; const b = fs.readFileSync(file); return print(b) === id ? b : null; },
		async calm(file, id) { const s = stat(file); if (!s?.isFile() || s.size > most) return null; const b = await fs.promises.readFile(file), h = crypto.createHash("sha256"); for (let i = 0; i < b.length; i += 4194304) { h.update(b.subarray(i, i + 4194304)); await new Promise(setImmediate); } return h.digest("hex") === id ? b : null; } };
	/**
	 * Step: these bytes as this file, whole and on the disk before it has its name: a side file, flushed, then renamed. Whoever is told that it is done may let go of the last copy. (Windows writes changes of names down in order, so what is deleted
	 * after that can't be gone while the new name is missing.) Another program that holds the new file for a moment (a virus scanner) is waited for, a second at most, as when a document is saved.
	 */
	const held = (e, n) => { if (!["EPERM", "EBUSY", "EACCES"].includes(e.code) || n >= 20) throw e; }, rest = { force: true, maxRetries: 3, retryDelay: 20 }, halfOf = (to) => `${to}.${crypto.randomBytes(4).toString("hex")}.tmp`, put = {
		now(to, bytes) { const half = halfOf(to); try { const h = fs.openSync(half, "wx"); try { fs.writeFileSync(h, bytes); fs.fsyncSync(h); } finally { fs.closeSync(h); } for (let n = 1; ; n++) try { fs.renameSync(half, to); return; } catch (e) { held(e, n); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); } } catch (e) { fs.rmSync(half, rest); throw e; } },
		async calm(to, bytes) { const half = halfOf(to); try { const h = await fs.promises.open(half, "wx"); try { await h.writeFile(bytes); await h.sync(); } finally { await h.close(); } for (let n = 1; ; n++) try { await fs.promises.rename(half, to); return; } catch (e) { held(e, n); await new Promise((r) => setTimeout(r, 50)); } } catch (e) { await fs.promises.rm(half, rest); throw e; } } };
	const steps = (g) => { for (let r = g.next(); ;) { if (r.done) return r.value; const [step, ...a] = r.value; r = g.next(step.now(...a)); } };
	const calmly = async (g) => { for (let r = g.next(); ;) { if (r.done) return r.value; const [step, ...a] = r.value; r = g.next(await step.calm(...a)); } };
	/** The bytes with this fingerprint: beside the scene, just picked, where they were last seen, or beside any scene in the animations folder. */
	function* search(id, scene) {
		const at = function* (file) { const b = yield [good, file, id]; if (b) saw(id, file); return b; };
		const inside = function* (folder) { for (const e of ends) { const b = yield* at(path.join(folder, id + e)); if (b) return b; } return null; };
		const near = allowed(scene) ? yield* inside(folderOf(scene)) : null;
		if (near) return near;
		if (waiting.has(id)) return waiting.get(id);
		const last = seen.has(id) ? yield* at(seen.get(id)) : null;
		if (last) return last;
		let all = []; try { all = fs.readdirSync(root(), { withFileTypes: true }); } catch (e) { if (e.code !== "ENOENT") throw e; }
		for (const d of all) if (d.isDirectory()) { const b = yield* inside(path.join(root(), d.name, "assets")); if (b) return b; }
		return null;
	}
	const find = (id, scene) => steps(search(id, scene));
	/** For showing it: as `find`, but a file that lies beside the scene and isn't what it was any more is said to be damaged, not gone. */
	const read = (id, scene) => { const b = find(id, scene); if (!b && allowed(scene) && ends.some((e) => stat(path.join(folderOf(scene), id + e))?.isFile())) throw new Error("Its file in the assets folder is damaged."); return b; };
	/** One thing a scene uses, in the assets folder beside it. False when it is nowhere to be found. */
	function* placed(scene, id) {
		const folder = folderOf(scene), places = ends.map((e) => path.join(folder, id + e));
		if (places.includes(seen.get(id)) && like.get(id) !== null && face(seen.get(id)) === like.get(id)) { waiting.delete(id); return true; }
		let to = null; for (const p of places) if (yield [good, p, id]) { to = p; break; }
		if (!to) {
			const bytes = yield* search(id, scene); if (!bytes) return false;
			to = path.join(folder, id + endOf(bytes)); fs.mkdirSync(folder, { recursive: true }); yield [put, to, bytes];
		}
		saw(id, to); waiting.delete(id); return true;
	}
	/** Everything a scene uses is put in the assets folder beside it. Gives the ones that are nowhere to be found. At once, so nothing else goes on meanwhile: for when the page is gone. Else `store`. */
	const keep = (scene, ids) => [...new Set(ids)].filter((id) => !steps(placed(scene, id)));
	/** The same while everything else goes on, a few files at a time, one call after the other. After a fault no new file is begun; it is thrown once those that were begun are done. */
	let line = Promise.resolve();
	const store = (scene, ids) => {
		const all = [...new Set(ids)], lost = new Set(), run = async () => {
			let next = 0, fault = null; const one = async () => { while (next < all.length && !fault) { const id = all[next++]; try { if (!await calmly(placed(scene, id))) lost.add(id); } catch (e) { fault ??= e; } } };
			await Promise.all(Array.from({ length: 4 }, one)); if (fault) throw fault; return all.filter((id) => lost.has(id));
		};
		const mine = line.then(run); line = mine.catch(() => { /* whoever asked is told */ }); return mine;
	};
	/** Where a file was last seen, when that is not beside a scene in the animations folder, the only place `find` looks through after a new start; else null. */
	const away = (id) => { const f = seen.get(id); if (!f) return null; const p = path.relative(root(), f), parts = p.split(path.sep); return !path.isAbsolute(p) && parts.length === 3 && parts[0] !== ".." && parts[1] === "assets" ? null : f; };
	/** Takes in picked bytes: { id, fresh } (fresh: no scene can be using it yet). */
	const take = (bytes, file = null) => { const id = print(bytes), fresh = !waiting.has(id); waiting.set(id, bytes); if (file) from.set(id, [file, face(file)]); if (room < Infinity) lighten(id); return { id, fresh }; };
	/** Memory for the newest ones; `file` has to be named for that. A place inside an assets folder that `keep` knows stays the better one. */
	const lighten = (newest) => { let all = 0; for (const b of waiting.values()) all += b.length; for (const [id, b] of [...waiting]) { if (all <= room) return; const f = from.get(id); if (id === newest && b.length <= room || !f || f[1] === null || face(f[0]) !== f[1]) continue; saw(id, f[0]); waiting.delete(id); all -= b.length; } };
	return { find, read, keep, store, take, away, picked: (id) => waiting.get(id) ?? null, names: (id) => ends.map((e) => id + e), drop: (id) => { if (isId(id)) { waiting.delete(id); from.delete(id); } } };
}
module.exports = { shelf, isId, stat };
