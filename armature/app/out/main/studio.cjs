// The main process's part of what lives beside the bundles: choosing a model file, and the assets folder next to a scene.
// The page never names a path here: it gets a fingerprint for a file the owner picked in the dialog, and asks for things by fingerprint.
const fs = require("node:fs"), path = require("node:path");
const { shelf, isId, stat } = require("./shelf.cjs"), { lookAt, PICTURE, PICTURE_ENDS } = require("../shared/pictures.mjs");
const { packModel, readModel, LIMITS, Refused } = require("../shared/glb.mjs"), { packObj } = require("../shared/obj.mjs");
const { family, inOrder, numberOf, SERIES } = require("../shared/series.mjs"), { assetsIn } = require("../shared/curves2d.mjs");
const { withMovers } = require("../shared/moves.mjs"), { converter, wants } = require("./blender.cjs");
const { setRest, hasRest, fitScale, allBones, boneRow } = require("../shared/kinds.mjs");

/** Reads a file named inside a .gltf, .obj or .mtl: only a real file that lies in the model's own folder (or below), links followed. */
function besideReader(folder) {
	const top = fs.realpathSync.native(folder);
	return (parts, room) => {
		const shown = parts.join("/"); let real;
		try { real = fs.realpathSync.native(path.join(top, ...parts)); } catch { throw new Refused(`This model needs the file "${shown}" next to it, and that is not there. Put it back, or export the model as one .glb file.`); }
		const rel = path.relative(top, real);
		if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) throw new Refused(`This model wants the file "${shown}", which is not inside the model's own folder. Only files in there are read.`);
		const s = stat(real);
		if (!s?.isFile()) throw new Refused(`This model needs the file "${shown}" next to it, and that is not a file.`);
		if (s.size > room) throw new Refused(`This model is larger than ${Math.round(LIMITS.file / 1048576)} MB with its files, which is too big.`);
		return fs.readFileSync(real);
	};
}

/** One .glb with everything in it, from the .glb, .gltf or .obj the owner picked: its bytes, and notes on what an .obj lacks. Throws Refused with a sentence. `read`: how the file itself is read. */
function readPicked(file, read = (f) => fs.readFileSync(f)) {
	const s = stat(file);
	if (!s?.isFile()) throw new Refused("That file is no longer there.");
	if (s.size > LIMITS.file) throw new Refused(`This model is ${Math.round(s.size / 1048576)} MB; the most Armature takes is ${Math.round(LIMITS.file / 1048576)} MB.`);
	const bytes = read(file, LIMITS.file), beside = besideReader(path.dirname(file));
	return path.extname(file).toLowerCase() === ".obj" ? packObj(bytes, beside) : { bytes: withMovers(packModel(bytes, beside)), notes: [] };
}

/** What Claude's tools need of models; filled in by registerAssets. */
const forClaude = { know: () => null, picture: () => null, load: () => [], add: async () => null, bones: () => ({}), keep: async () => [] };

function registerAssets({ handle, showOpen, root, granted, converting }) {
	const blender = converter({ home: converting }); let picked = null, count = 0;
	const allowed = (scene) => typeof scene === "string" && path.isAbsolute(scene) && granted(scene);
	const models = shelf({ ends: [".glb"], endOf: () => ".glb", most: LIMITS.file, root, allowed }), { find } = models;
	const pictures = shelf({ ends: PICTURE_ENDS.map((e) => `.${e}`), endOf: (b) => `.${lookAt(b).kind}`, most: PICTURE.file, root, allowed });
	handle("assets:import", async () => {
		const file = await showOpen({ title: "Import 3D Model", properties: ["openFile"], filters: [{ name: "3D models", extensions: ["glb", "gltf", "obj", "fbx", "blend"] }] });
		return file ? takeModel(file) : null;
	});
	const takeModel = (file, read) => {
		const name = path.basename(file, path.extname(file));
		if (wants(file)) { picked = { n: ++count, file, name }; return { name, convert: picked.n }; }
		return hand(file, name, () => readPicked(file, read));
	};
	/** Gives the page a model that was picked: its bytes, or the sentence why not. */
	const hand = async (file, name, read) => {
		try {
			const got = await read(); if (!got) return null;
			const taken = models.take(got.bytes), i = brought.indexOf(taken.id); if (i >= 0) brought.splice(i, 1); // the person's now: Claude's next ones don't push it out
			return { name, ...taken, bytes: got.bytes, notes: got.notes };
		} catch (e) {
			if (e instanceof Refused) return { name, refused: e.message };
			throw new Error(`"${path.basename(file)}" could not be read: ${e.code === "EACCES" || e.code === "EPERM" ? "Windows does not allow it" : e.message}`);
		}
	};
	/** The picked .fbx or .blend goes through Blender, which takes a while. Null when it was stopped. */
	handle("assets:convert", async (n) => {
		if (!picked || picked.n !== n) throw new Error("That file is no longer waiting. Pick it again.");
		const { file, name } = picked; picked = null;
		return hand(file, name, async () => { const got = await blender.convert(file); return got && { bytes: withMovers(packModel(got.bytes, () => { throw new Refused("This model needs files that did not come along."); })), notes: got.notes }; });
	});
	/** How far it is: "start", "open", "write", "read", or null. */
	handle("assets:converting", async () => blender.step());
	handle("assets:stop", async () => { picked = null; blender.stop(); });
	/** The page looked at a picked model and refused it, or left it out: forget it. */
	handle("assets:drop", async (id) => models.drop(id));
	handle("assets:read", async (scene, id) => { if (!isId(id)) throw new Error("not a model's fingerprint"); return models.read(id, scene); });
	/** After a scene was saved by the page. */
	const kept = (on) => async (scene, ids) => {
		if (!allowed(scene)) throw new Error("that scene is not a file this window opened or saved");
		if (!Array.isArray(ids) || ids.length > 10000 || !ids.every(isId)) throw new Error("not a list of fingerprints");
		return on.store(scene, ids);
	};
	handle("assets:keep", kept(models));

	// pictures of a 2D project: the files come in as they are, only their first bytes are read here
	handle("pictures:pick", async () => {
		const files = await showOpen({ title: "Import Pictures", properties: ["openFile", "multiSelections"], filters: [{ name: "Pictures", extensions: ["png", "jpg", "jpeg", "webp"] }] });
		return files?.length ? takePictures(files) : null;
	});
	const plainRead = (f) => fs.readFileSync(f), takePictures = (files, read = plainRead) => {
		if (files.length > PICTURE.count) return [{ name: `${files.length} pictures`, refused: `At most ${PICTURE.count} pictures come in at a time.` }];
		let room = 4 * PICTURE.file;
		return files.map((file) => {
			const name = path.basename(file, path.extname(file)), s = stat(file);
			try {
				if (!s?.isFile()) throw new Refused("That file is no longer there.");
				if (s.size > PICTURE.file) throw new Refused(`This picture is ${Math.round(s.size / 1048576)} MB; the most Armature takes is ${PICTURE.file / 1048576} MB.`);
				if ((room -= s.size) < 0) throw new Refused("These pictures are too much at once. Import this one by itself.");
				const bytes = read(file, PICTURE.file), look = lookAt(bytes);
				return { name, ...look, ...pictures.take(bytes), bytes };
			} catch (e) {
				return { name, refused: e instanceof Refused ? e.message : `It could not be read: ${e.code === "EACCES" || e.code === "EPERM" ? "Windows does not allow it" : e.message}` };
			}
		});
	};
	/** A series: one picked file stands for all that are numbered like it in its folder. Gives { n, count, name, missing, far }; the page asks for the pictures one by one. */
	let run = null;
	handle("pictures:series", async () => {
		const files = await showOpen({ title: "Import Picture Series: pick one of its pictures", properties: ["openFile", "multiSelections"], filters: [{ name: "Pictures", extensions: ["png", "jpg", "jpeg", "webp"] }] });
		if (!files?.length) return null; run = null;
		const folder = path.dirname(files[0]); let names = files.filter((f) => path.dirname(f) === folder).map((f) => path.basename(f));
		// links and folders that are named like a picture stay out
		if (names.length === 1) try { names = [...new Set([names[0], ...family(names[0], fs.readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name))])]; } catch (e) { return { refused: `The other pictures of this series can't be listed: ${e.message}` }; }
		return takeSeries(folder, names);
	});
	const takeSeries = (folder, names, read = plainRead) => {
		if (names.length > SERIES.count) return { refused: `There are ${names.length} pictures in this series, and at most ${SERIES.count} come in at a time. Pick a part of them.` };
		const { files: all, missing, far } = inOrder(names), one = numberOf(all[0].file), name = (one?.stem || path.basename(folder)).replace(/[\s_.-]+$/, "") || "Series";
		run = { n: ++count, folder, all, read, room: SERIES.bytes }; return { n: run.n, count: all.length, name: name.slice(0, 200), missing, far };
	};
	/** Picture i of the series: { file, at, id, fresh, bytes }, or { file, at, refused, last: no more after it }. */
	handle("pictures:next", async (n, i) => {
		if (!run || run.n !== n || !Number.isSafeInteger(i) || !run.all[i]) throw new Error("That series is no longer waiting. Pick it again.");
		const { file, at } = run.all[i], from = path.join(run.folder, file), s = stat(from);
		try {
			if (!s?.isFile()) throw new Refused("That file is no longer there.");
			if (s.size > PICTURE.file) throw new Refused(`This picture is ${Math.round(s.size / 1048576)} MB; the most Armature takes is ${PICTURE.file / 1048576} MB.`);
			if (s.size > run.room) return { file, at, last: true, refused: "These pictures are too much at once." }; run.room -= s.size;
			const bytes = run.read(from, PICTURE.file); lookAt(bytes); return { file, at, ...pictures.take(bytes), bytes };
		} catch (e) { return { file, at, refused: e instanceof Refused ? e.message : `It could not be read: ${e.code === "EACCES" || e.code === "EPERM" ? "Windows does not allow it" : e.message}` }; }
	});
	handle("pictures:drop", async (id) => pictures.drop(id));
	handle("pictures:read", async (project, id) => { if (!isId(id)) throw new Error("not a picture's fingerprint"); return pictures.read(id, project); });
	handle("pictures:keep", kept(pictures));

	// Claude's tools: only models that are in the animations folder already (or picked by the owner), named by their fingerprint
	const known = new Map(), mine = (scene) => scene.layers.filter((l) => l.kind === "model");
	/** A model's bones and the Scale it comes in with, or null when its file is missing or can't be read. */
	forClaude.know = (id) => {
		if (known.has(id) && hasRest(id)) return known.get(id);
		const bytes = isId(id) ? find(id, null) : null;
		if (!bytes) return null;
		let m; try { m = readModel(bytes); } catch { return null; }
		setRest(id, m); known.set(id, { bones: m.bones, scale: fitScale(m) });
		return known.get(id);
	};
	/** The size of a picture that is in the animations folder, or null. */
	forClaude.picture = (id) => { const bytes = isId(id) ? pictures.find(id, null) : null; try { return bytes && lookAt(bytes); } catch { return null; } };
	/** For add_model: the file is read as strictly as one the person picked, and waits until a scene that uses it is written. At most 8 of them wait. Null when it was stopped. */
	const brought = [];
	forClaude.add = async (file) => {
		let got; try { if (wants(file)) { const c = await blender.convert(file); if (!c) return null; got = { bytes: withMovers(packModel(c.bytes, () => { throw new Refused("This model needs files that did not come along."); })), notes: c.notes }; } else got = readPicked(file); } catch (e) { if (e instanceof Refused) throw e; throw new Error(`"${path.basename(file)}" could not be read: ${e.code === "EACCES" || e.code === "EPERM" ? "Windows does not allow it" : e.message}`); }
		const m = readModel(got.bytes), { id, fresh } = models.take(got.bytes); setRest(id, m); known.set(id, { bones: m.bones, scale: fitScale(m) }); if (fresh) { brought.push(id); if (brought.length > 8) models.drop(brought.shift()); }
		return { asset: id, name: path.basename(file, path.extname(file)), size: m.max.map((v, i) => Number((v - m.min[i]).toFixed(3))), scale: fitScale(m), triangles: m.triangles, bones: m.bones.map((b, i) => ({ bone: `b${i}`, name: b.name, parent: b.parent === null || b.parent < 0 ? null : `b${b.parent}` })), ...got.notes.length ? { notes: got.notes } : {} };
	};
	/** Learns the bones of a scene's models; a sentence for each that is missing. */
	forClaude.load = (scene) => mine(scene).filter((l) => !forClaude.know(l.asset)).map((l) => `${l.id}: the model file of ${l.name} is missing, so its bones have no place`);
	forClaude.bones = (scene, frame) => Object.fromEntries(mine(scene).flatMap((l) => (allBones(scene, l, frame) ?? []).map((cf, i) => [boneRow(l, i), cf])));
	forClaude.keep = async (file, scene) => {
		const all = scene.stage ? scene.layers.filter((l) => assetsIn(l).length) : mine(scene);
		if (scene.stage) try { const lost = await pictures.store(file, [...new Set(all.flatMap(assetsIn))]); return lost.length ? [`saved, but the picture file of ${all.filter((l) => assetsIn(l).some((id) => lost.includes(id))).map((l) => l.name).join(", ")} is missing`] : []; } catch (e) { return [`the project was saved, but not its pictures: ${e.message}`]; }
		try { const lost = await models.store(file, all.map((l) => l.asset)); return lost.length ? [`saved, but the model file of ${all.filter((l) => lost.includes(l.asset)).map((l) => l.name).join(", ")} is missing`] : []; } catch (e) { return [`the scene was saved, but not its model: ${e.message}`]; }
	};
	return { stop: () => { picked = null; blender.stop(); }, busy: () => blender.step() !== null, shelves: { models, pictures }, take: { model: takeModel, pictures: takePictures, series: takeSeries } };
}
module.exports = { registerAssets, readPicked, forClaude };
