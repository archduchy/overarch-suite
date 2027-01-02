"use strict";
// The owner's presets of effects, the main process's part: one .r6fx file each in effect-presets\ of the settings folder. The page names a preset by its file's plain name, which is looked for in the
// folder as it is now; it never names a place. Before one is changed, renamed or deleted its file goes to old\ there. What a preset may hold is said in shared/presets.mjs.
const fs = require("node:fs"), path = require("node:path");
const P = require("../shared/presets.mjs"), { lookAt, readSlow, words, allowed } = require("./dropped.cjs");
const OLD = 200, CHANGED = "That preset is no longer there. The list was read again.";

/** folder(): where they are. write(path, text): writes a file whole or not at all. */
function openPresets({ folder, write }) {
	const old = () => path.join(folder(), "old"); let line = Promise.resolve();
	/** One change after the other. */
	const turn = (fn) => { const p = line.then(fn, fn); line = p.catch(() => { }); return p; };
	const isOurs = (f) => typeof f === "string" && f.length <= 200 && path.basename(f) === f && !/[\\/:*?"<>|\u0000-\u001f]/.test(f) && path.extname(f).toLowerCase() === P.EXT && !f.startsWith(".");
	const names = async () => { try { return (await fs.promises.readdir(folder(), { withFileTypes: true })).filter((d) => d.isFile() && isOurs(d.name)).map((d) => d.name); } catch (e) { if (e.code === "ENOENT") return []; throw e; } };
	const read = async (file) => {
		const at = path.join(folder(), file), s = await lookAt(at); if (s.why) return { file, why: s.why.replace(/ Drop .*$/, "") }; if (s.stat.size > BigInt(P.LIMITS.bytes)) return { file, why: "It is larger than 1 MB." };
		try { const r = P.parse(words(await readSlow(at, s.stat, P.LIMITS.bytes, 10000))); return r.ok ? { file, preset: r.preset, time: Number(s.stat.mtimeMs) } : { file, why: r.error }; } catch (e) { return { file, why: `It could not be read: ${allowed(e)}.` }; }
	};
	/** All that are there, by name: { items: [{ file, preset, time }], bad: [{ file, why }], more }. */
	const list = async () => {
		const all = (await names()).sort(), got = [], now = all.slice(0, P.LIMITS.files); for (let i = 0; i < now.length; i += 32) got.push(...await Promise.all(now.slice(i, i + 32).map(read)));
		return { items: got.filter((x) => x.preset).sort((a, b) => a.preset.name.localeCompare(b.preset.name, "en", { numeric: true, sensitivity: "base" })), bad: got.filter((x) => !x.preset), more: all.length - now.length };
	};
	/** Puts a file away; gives the name it has in old\. */
	const away = async (file) => {
		await fs.promises.mkdir(old(), { recursive: true }); const stem = path.basename(file, path.extname(file)), when = new Date().toISOString().replace(/[:.]/g, "-"); let to; for (let n = 1; ; n++) { to = `${stem} ${when}${n > 1 ? ` ${n}` : ""}${P.EXT}`; try { await fs.promises.copyFile(path.join(folder(), file), path.join(old(), to), fs.constants.COPYFILE_EXCL); break; } catch (e) { if (e.code !== "EEXIST" || n > 50) throw e; } }
		const by = (f) => /(\d{4}-\d\d-\d\dT[\d-]+Z)( \d+)?\.r6fx$/i.exec(f)?.[1] ?? "", l = (await fs.promises.readdir(old())).filter(by).sort((a, b) => by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0); for (const f of l.slice(0, Math.max(0, l.length - OLD))) if (f !== to) await fs.promises.rm(path.join(old(), f), { force: true }).catch(() => { });
		return to;
	};
	const present = async (file) => { if (!isOurs(file) || !(await names()).includes(file)) throw new Error(CHANGED); return file; };
	/** The file that already stands for this name, by the name in it or its own. */
	const holder = async (name, but = null) => { const { items, bad } = await list(); const f = P.fileName(name); return items.find((x) => x.file !== but && (P.sameName(x.preset.name, name) || P.sameName(x.file, f)))?.file ?? bad.find((x) => x.file !== but && P.sameName(x.file, f))?.file ?? null; };
	const checked = (preset) => { const r = P.parse(typeof preset === "string" ? preset : JSON.stringify(preset)); if (!r.ok) throw new Error(r.error); return r.preset; };
	const store = async (preset) => { await fs.promises.mkdir(folder(), { recursive: true }); const file = P.fileName(preset.name); await write(path.join(folder(), file), P.write(preset)); return file; };
	const many = async () => { if ((await names()).length >= P.LIMITS.files) throw new Error(`${P.LIMITS.files.toLocaleString("en-US")} presets are the most.`); };
	const builtIn = (name) => P.BUILT.some((b) => P.sameName(b.name, name));
	return {
		list, folder,
		/** { file }, or { exists: its file } when there is one of this name and `replace` isn't said, or { built: true }. */
		save: (preset, replace = false) => turn(async () => { const p = checked(preset); if (builtIn(p.name)) return { built: true }; const was = await holder(p.name); if (was && replace !== true) return { exists: was }; if (was) await away(was); else await many(); const file = await store(p); if (was && was !== file && !P.sameName(was, file)) await fs.promises.rm(path.join(folder(), was), { force: true }); return { file }; }),
		rename: (file, name) => turn(async () => {
			await present(file); const bad = P.wrongName(name); if (bad) throw new Error(bad); const x = await read(file); if (!x.preset) throw new Error(x.why); const to = name.trim(); if (to === x.preset.name) return { file }; if (builtIn(to)) return { built: true }; const was = await holder(to, file); if (was) return { exists: was };
			await away(file); const now = await store({ ...x.preset, name: to }); if (!P.sameName(now, file)) await fs.promises.rm(path.join(folder(), file), { force: true }); return { file: now };
		}),
		/** { undo }: what `back` takes to bring it back. */
		remove: (file) => turn(async () => { await present(file); const undo = await away(file); await fs.promises.rm(path.join(folder(), file)); return { undo }; }),
		back: (undo) => turn(async () => { if (!isOurs(undo)) throw new Error(CHANGED); let text; try { text = await fs.promises.readFile(path.join(old(), undo), "utf8"); } catch { throw new Error("That preset is no longer kept."); } const p = checked(text), taken = (await list()).items.map((x) => x.preset.name); return { file: await store({ ...p, name: P.freeName(p.name, (n) => builtIn(n) || taken.some((t) => P.sameName(t, n)) || false) }) }; }),
		/** The text of a preset from elsewhere: { name, file } or { why }. */
		take: (text) => turn(async () => { const r = P.parse(text); if (!r.ok) return { why: r.error }; await many(); const { items, bad } = await list(), taken = (n) => builtIn(n) || items.some((x) => P.sameName(x.preset.name, n) || P.sameName(x.file, P.fileName(n))) || bad.some((x) => P.sameName(x.file, P.fileName(n))), name = P.freeName(r.preset.name, taken); return { name, file: await store({ ...r.preset, name }) }; }),
		text: async (file) => { await present(file); const x = await read(file); if (!x.preset) throw new Error(x.why); return { name: x.preset.name, text: P.write(x.preset) }; },
		present,
		/** By name, at once, for Claude's op: the preset, or null. */
		named(name) { const b = P.BUILT.find((x) => P.sameName(x.name, name)); if (b) return b; for (const x of this.all()) if (P.sameName(x.name, name)) return x; return null; },
		all() { let l; try { l = fs.readdirSync(folder(), { withFileTypes: true }).filter((d) => d.isFile() && isOurs(d.name)).map((d) => d.name).sort().slice(0, P.LIMITS.files); } catch { return []; } return l.flatMap((f) => { try { const at = path.join(folder(), f); if (fs.lstatSync(at).size > P.LIMITS.bytes) return []; const r = P.parse(words(fs.readFileSync(at))); return r.ok ? [r.preset] : []; } catch { return []; } }); }
	};
}
let mine = null;
/** For Claude's op applyPreset: a preset by its name, or null; and all names. */
const named = (name) => mine ? mine.named(name) : P.BUILT.find((b) => P.sameName(b.name, name)) ?? null, namesOf = () => [...P.BUILT, ...mine?.all() ?? []].map((p) => p.name);

/** showOpen(opts), showSave(opts): the dialogs. reveal(path): shows it in its folder. */
function registerPresets({ handle, folder, write, showOpen, showSave, reveal }) {
	const p = mine = openPresets({ folder, write }); let exported = null;
	const filters = [{ name: "Armature Effect Preset", extensions: ["r6fx"] }], short = (f) => path.basename(f).slice(0, 80);
	const bring = async (file, stat) => { const s = stat ? { stat } : await lookAt(file); if (s.why) return { why: s.why.replace(/ Drop .*$/, "") }; if (s.stat.size > BigInt(P.LIMITS.bytes)) return { why: "It is larger than 1 MB." }; try { return await p.take(words(await readSlow(file, s.stat, P.LIMITS.bytes, 20000))); } catch (e) { return { why: e.message }; } };
	handle("fx:list", () => p.list());
	handle("fx:save", (preset, replace) => { if (typeof preset !== "string" || preset.length > P.LIMITS.bytes) throw new Error("That is no preset."); return p.save(preset, replace === true); });
	handle("fx:rename", (file, name) => p.rename(file, name)); handle("fx:remove", (file) => p.remove(file)); handle("fx:back", (undo) => p.back(undo));
	handle("fx:import", async () => { const files = await showOpen({ title: "Import Preset", properties: ["openFile", "multiSelections"], filters }); if (!files) return null; const out = []; for (const f of files.slice(0, 200)) out.push({ from: short(f), ...await bring(f) }); return out; });
	handle("fx:export", async (file) => { const { name, text } = await p.text(file); const to = await showSave({ title: "Export Preset", defaultPath: P.fileName(name), filters }); if (!to) return null; const at = path.extname(to).toLowerCase() === P.EXT ? to : to + P.EXT; if (path.dirname(path.resolve(at)).toLowerCase() === path.resolve(p.folder()).toLowerCase()) throw new Error("That is the folder the presets are in already. Pick another one."); await write(at, text); exported = at; return short(at); });
	handle("fx:showExported", () => { if (exported) reveal(exported, true); });
	handle("fx:show", async (file) => { await fs.promises.mkdir(p.folder(), { recursive: true }); reveal(file == null ? p.folder() : path.join(p.folder(), await p.present(file)), file != null); });
	return { bring };
}
module.exports = { registerPresets, openPresets, named, namesOf };
