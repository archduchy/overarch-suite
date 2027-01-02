// Folders of sounds in the library of the Sound tab (docs/150-sounds-dragged.md). Their places are remembered in sound.json; what was in them last is kept in a file of its own beside it, so that a start shows it at once and only what changed
// is looked up. Nothing on the disk is ever changed, and no link or junction is followed. The page gets names and numbers, and asks for a sound by its number.
const fs = require("node:fs"), path = require("node:path");
const { wait, rootOf, allowed: said } = require("./dropped.cjs"), { ready, walk, marks, sift, ask, check, scan, kindAt, isDeleted, MOST, WAIT, HASH } = require("./sound-folder-look.cjs"), { wavWave, waves, keeper, isWave, isLong } = require("./sound-folder-waves.cjs");

const DRAWN = 40 * 1048576, SHOWN = 250, AGAIN = 700; // a file the page reads for its waveform is at most this large; ms until names are shown though Windows is still asked what is hidden, and between two lists while something is found out
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), small = (p) => p.toLowerCase(), titleOf = (p) => path.basename(p) || p;

/** `notes`: sound.json (get, put); `dir()`: the settings folder. `takeNamed(file, name)`: one sound as `pick` gives it, `readNamed(file)`: its bytes, `kindOf(bytes)`; `noSound`: what is said of a file that is none. */
function registerFolders({ handle, showOpen, notes, dir, takeNamed, readNamed, kindOf, noSound }) {
	const ids = new Map(), files = new Map(), facts = new Map(), parts = new Map(), pictures = waves(() => path.join(dir(), "sound-waves.json")); let last = 0, rev = 0, line = Promise.resolve();
	/** `listed`: the library as it was looked through last; `part`: what is found so far while it is looked through. `job`: that look, `later`: what is found out in the background after it. `dropped`: names to be told once; `bad`: files that are no sounds. `begun`: it was looked through since the start; `stops`: how often Cancel was pressed; `soon`: looks that wait for their turn. */
	let listed = null, part = null, job = null, later = null, dropped = [], bad = [], begun = false, stops = 0, soon = 0;
	const idOf = (key) => { let id = ids.get(key); if (!id) ids.set(key, id = ++last); return id; }, folderId = (p) => idOf(`folder ${small(p)}`), kept = () => notes.get().folders;
	const inTurn = (fn) => { const p = line.then(fn); line = p.catch(() => { }); return p; };

	// ---- what the page gets
	/** A list for the page, its sounds by number; `got`: as `sift` gives it, for these places. */
	const viewOf = (roots, got) => {
		for (const s of got.sounds) s.top = roots[s.root]; const numbers = new Map(), idIn = (s) => { let id = numbers.get(s); if (!id) { numbers.set(s, id = idOf(`${small(roots[s.root])}>${s.key}`)); files.set(id, s); } return id; };
		const sounds = got.sounds.map((s) => ({ id: idIn(s), folder: folderId(roots[s.root]), name: s.name, sub: s.sub, ...s.online ? { online: true } : {}, ...s.twin ? { twin: idIn(s.twin) } : {} }));
		return { folders: roots.map((p, n) => ({ id: folderId(p), name: titleOf(p), path: p, gone: got.gone.includes(n), said: got.by[n] })), sounds, said: got.said, bad: got.bad.map((b) => ({ ...b, top: roots[b.root] })) };
	};
	const show = ({ bad: none = [], ...view }) => { listed = view; bad = none; part = null; rev++; const there = new Set(view.sounds.map((s) => s.id)); for (const id of files.keys()) if (!there.has(id)) files.delete(id); return view; };
	/** What is known now. `more`: it goes on changing; `progress` tells when. */
	const now = () => { const view = part ?? listed ?? unread(), names = dropped; dropped = []; return { ...view, rev, more: Boolean(job || later || soon), ...names.length ? { dropped: names } : {} }; };
	const unread = () => ({ folders: kept().map((p) => ({ id: folderId(p), name: titleOf(p), path: p, gone: false, said: [] })), sounds: [], said: [] });

	// ---- remembered from the last time
	const memory = keeper(() => path.join(dir(), "sound-folders.json"), { from: recall, now: remember });
	/** Each folder with its files: [name, size, time, kind ("" unknown, 0 no sound), short print, print, only online]. */
	function remember() {
		const roots = kept(), out = new Map(roots.map((p) => [small(p), { path: p, said: listed?.folders.find((f) => f.id === folderId(p))?.said ?? [], dirs: new Map() }]));
		for (const s of [...(listed?.sounds ?? []).map((x) => files.get(x.id)), ...bad]) { const at = out.get(small(s.top)), k = facts.get(s.key) ?? {}; if (!at) continue; if (!at.dirs.has(s.sub)) at.dirs.set(s.sub, []); at.dirs.get(s.sub).push([path.basename(s.file), k.size ?? 0, k.mtime ?? 0, k.kind === null ? 0 : k.kind ?? "", k.quick ?? "", k.print ?? "", s.online ? 1 : 0]); }
		return { v: 1, roots: [...out.values()].map((r) => ({ path: r.path, said: r.said, dirs: [...r.dirs] })) };
	}
	/** Only names in the folders that are in the library count, and no name leads out of them: this file is text like any other. */
	function recall(j) {
		if (j?.v !== 1 || !Array.isArray(j.roots)) throw new Error("not a list of folders"); const roots = kept(), sounds = [], none = [], by = roots.map(() => []), first = new Map(), plain = (n) => typeof n === "string" && n !== "" && n !== "." && n !== ".." && !/[\\/:\0]/.test(n); let any = false;
		for (const r of j.roots) {
			const n = roots.findIndex((p) => small(p) === small(String(r?.path))); if (n < 0 || !Array.isArray(r.dirs)) continue; any = true; by[n] = (Array.isArray(r.said) ? r.said : []).filter((t) => typeof t === "string");
			for (const [sub, list] of r.dirs) {
				if (typeof sub !== "string" || sub !== "" && !sub.split("\\").every(plain) || !Array.isArray(list)) continue;
				for (const [name, size, mtime, kind, quick, print, online] of list) {
					if (!plain(name) || !Number.isFinite(size) || !Number.isFinite(mtime) || sounds.length >= MOST.sounds) continue; const file = path.join(roots[n], sub, name), key = small(file), ext = path.extname(name);
					if (mtime) facts.set(key, { size, mtime, ...kind === 0 ? { kind: null } : kind ? { kind: String(kind) } : {}, ...quick ? { quick: String(quick) } : {}, ...print ? { print: String(print) } : {} }); const s = { root: n, top: roots[n], file, key, name: path.basename(name, ext).slice(0, 200) || "Sound", ext, sub, size, away: true, online: online === 1, twin: null };
					if (kind === 0) { none.push(s); continue; } s.twin = first.get(key) ?? (print ? first.get(print) : undefined) ?? null; if (!s.twin) { first.set(key, s); if (print) first.set(print, s); } sounds.push(s);
				}
			}
		}
		if (any) show(viewOf(roots, { sounds, by, said: by.flat(), gone: [], bad: none })); // not one of them is opened by itself before Windows was asked again which are only online
	}

	// ---- looking
	/** The list of what is known of these places, for the page. */
	const list = async (roots) => viewOf(roots, await sift(roots.map((p) => parts.get(small(p))), facts)), allSeen = () => kept().every((p) => parts.has(small(p)));
	const stopLater = () => { if (later) later.cancelled = true; later = null; };
	/** Looks through the places in `again` for the names in them; the others stay as they are. Gives the list of `roots`, or null when it was cancelled. Names found so far can be had meanwhile, so that they show and play while a slow drive goes on. */
	const look = async (roots, again) => {
		stopLater(); const mine = job = { cancelled: false, kills: new Set(), looked: 0, found: 0 }, slow = new Set(), had = new Map(parts), places = new Set(again.map(small)); let done = false; if (roots.length) ready();
		/** One that was listed before stays as it was until all of it was seen. */
		const partly = async () => {
			const was = listed ?? unread(), old = new Set(was.folders.map((f) => f.id)), there = roots.filter((p) => { const at = parts.get(small(p)); return at && (at.whole || !old.has(folderId(p))); }); if (!there.length) return;
			const { bad: _, ...view } = await list(there); if (done || mine.cancelled) return; const ready = new Map(view.folders.map((f) => [f.id, { ...f, said: [] }])), rest = was.folders.filter((f) => !ready.has(f.id)), ids = new Set(rest.map((f) => f.id));
			part = { folders: [...was.folders.map((f) => ready.get(f.id) ?? f), ...[...ready.values()].filter((f) => !old.has(f.id))], sounds: [...was.sounds.filter((s) => ids.has(s.folder)), ...view.sounds], said: [] }; rev++;
		};
		const showing = (async () => { for (await sleep(SHOWN); !done && !mine.cancelled; await sleep(AGAIN)) await partly(); })();
		try {
			for (const p of roots) {
				const key = small(p), seen = parts.has(key); if (seen && !places.has(key)) continue; // one that was seen before keeps its old list until the new one is whole
				const at = { walked: null, marks: undefined }; at.walked = await walk(p, mine, MOST, slow, (walked) => { at.walked = walked; if (!seen) parts.set(key, at); }); if (mine.cancelled) break;
				if (at.walked.dirs.length) at.marks = await marks(at.walked, mine); if (mine.cancelled) break; at.whole = true; parts.set(key, at);
			}
			if (mine.cancelled) { parts.clear(); for (const [k, v] of had) parts.set(k, v); return null; }
			return await list(roots);
		} finally { done = true; job = null; if (part) { part = null; rev++; } showing.catch((e) => console.warn(`The sounds found so far could not be shown: ${e.message}`)); }
	};
	/** After the names: what each file is, in the background. The list changes with it, not more often than the page can follow. `sizes`: only files of these sizes are looked at. */
	const findOut = (sizes) => {
		stopLater(); if (!listed || !allSeen()) return; const mine = later = { cancelled: false, used: new Set() }, roots = kept(), sounds = listed.sounds.map((s) => files.get(s.id)).filter((s) => !sizes || sizes.has(facts.get(s.key)?.size)); let at = performance.now();
		const tellAll = async () => { const view = await list(roots); if (!mine.cancelled) show(view); at = performance.now(); };
		void (async () => {
			let wish = null; const changed = () => { if (performance.now() - at > AGAIN) wish ??= tellAll().finally(() => { wish = null; }); };
			mine.changed = changed; await check(sounds, facts, kindOf, mine, changed); await wish; if (mine.cancelled) return; await tellAll(); const there = new Set([...files.values(), ...bad].map((s) => s.key)); for (const key of facts.keys()) if (!there.has(key)) facts.delete(key); memory.changed();
		})().catch((e) => console.warn(`What the sounds of the folders are could not be found out: ${e.message}`)).finally(() => { if (later !== mine) return; later = null; rev++; if (mine.used.size) again(mine.used); });
	};
	/** Something was found out about one file while it was used: those of the same size may be copies of it. */
	const learned = (k) => { if (later) { later.used.add(k.size); later.changed?.(); } else again(new Set([k.size])); };
	const again = (sizes) => behind(async () => { if (later) for (const n of sizes) later.used.add(n); else findOut(sizes); });
	const behind = (fn) => { soon++; inTurn(fn).catch((e) => console.warn(`The folders of sounds could not be looked at: ${e.message}`)).finally(() => { soon--; }); };
	/** The folders that were deleted from the disk are forgotten, and their names told once. */
	const forget = async () => {
		const lost = [], slow = new Set(); for (const f of listed?.folders ?? []) if (await isDeleted(f.path, slow)) lost.push(f); if (!lost.length) return;
		const gone = new Set(lost.map((f) => f.id)), places = new Set(lost.map((f) => small(f.path))); await notes.put({ folders: kept().filter((p) => !places.has(small(p))) }); for (const p of places) parts.delete(p);
		/* as it is by now: one may have been taken out meanwhile */ dropped.push(...lost.map((f) => f.name)); without(gone); if (later) findOut(); memory.changed();
	};
	const without = (gone) => show({ folders: listed.folders.filter((f) => !gone.has(f.id)), sounds: listed.sounds.filter((s) => !gone.has(s.folder)), said: [] });
	/** Whether one of these sounds is one, as far as that can be told without fetching it. */
	const anyReal = async (sounds) => { for (const s of sounds.slice(0, 50)) try { const { k, here } = await ask(s, facts); if (!here) return true; k.kind ??= await wait(rootOf(s.file), kindAt(s.file, kindOf, k.size), WAIT); if (k.kind) return true; } catch { return true; } /* what can't be looked at now is added, and the list says why it can't be read */ return sounds.length > 50; };

	// ---- what the page asks for
	/** `only`: a folder without a sound is not added; `without` tells of it. */
	const add = (paths, only = false, asked = stops) => inTurn(async () => {
		await memory.read(); const had = kept(), fresh = [];
		for (const p of paths) if (![...had, ...fresh].some((x) => small(x) === small(p))) fresh.push(p);
		if (had.length + fresh.length > MOST.folders) return { refused: `The library holds at most ${MOST.folders} folders. Remove one first.` };
		let next = asked === stops ? await look([...had, ...fresh], paths) : null; /* Cancel was pressed while it waited for its turn */ if (!next) { findOut(); return { cancelled: true, names: fresh.map(titleOf) }; } begun = true; const bare = [];
		if (only) for (const p of fresh) { const mine = new Set([folderId(p)]); if (!await anyReal(next.sounds.filter((s) => mine.has(s.folder)).map((s) => files.get(s.id)))) bare.push(p); }
		if (bare.length) next = await list([...had, ...fresh]); const gone = new Set(bare.map(folderId)), left = next.folders.filter((f) => gone.has(f.id)).map(({ name, said }) => ({ name, said }));
		await notes.put({ folders: [...had, ...fresh.filter((p) => !bare.includes(p))] }); for (const p of bare) parts.delete(small(p)); show(bare.length ? await list(kept()) : next); await forget(); findOut(); memory.changed();
		return { ...now(), added: [...new Set(paths.map(folderId))].filter((id) => !gone.has(id)), without: left };
	});
	/** Whether each of these dropped places is a folder (a link to one is not: it goes the way of files, which refuses links). */
	const which = (paths) => Promise.all(paths.map(async (p) => {
		if (typeof p !== "string" || !/^([A-Za-z]:[\\/]|\\\\[^?.\\])/.test(p) || p.includes("\0")) return false;
		try { return (await wait(rootOf(p), fs.promises.lstat(p), WAIT)).isDirectory(); } catch (e) { if (["ENOENT", "EACCES", "EPERM", "SLOW"].includes(e.code)) return false; throw e; } // what can't be looked at is a file, whose way in says why
	}));
	const foldersOf = async (paths) => { if (!Array.isArray(paths) || paths.length > 5000) throw new Error("not a list of dropped things"); const is = await which(paths); return { is, folders: paths.filter((_, i) => is[i]).map((p) => path.resolve(p)) }; };
	handle("folders:which", async (paths) => (await foldersOf(paths)).is);
	handle("folders:add", async (paths, only) => { const { folders } = await foldersOf(paths); return folders.length ? add(folders, only === true) : null; });
	handle("folders:pick", async () => { const chosen = await showOpen({ title: "Add Folder of Sounds", properties: ["openDirectory", "multiSelections"] }); return chosen?.length ? add(chosen.map((p) => path.resolve(p))) : null; });
	/** One look through everything, in its turn. Stopped then, all stays as it was. */
	const renew = async () => { const next = await look(kept(), kept()); if (!next) { if (listed) findOut(); return false; } show(next); await forget(); findOut(); memory.changed(); return true; };
	/**
	 * What is in the library; `again`: looked through anew. At a start the list of the last time is given at once and looked through behind it; when there is none, it is looked through now, and stopped then, the folders are there and their sounds
	 * are not.
	 */
	handle("folders:list", (again) => inTurn(async () => {
		await memory.read(); if (again === true) { begun = true; return await renew() ? now() : listed ? { cancelled: true } : stopped(); }
		if (!listed) { begun = true; return await renew() ? now() : stopped(); }
		const going = forget(); if (begun) { await going; return now(); }
		begun = true; await Promise.race([going, sleep(SHOWN)]); behind(async () => { await going; await renew(); }); return { ...now(), more: true }; // a drive that is slow to answer doesn't hold up the list
	}));
	const stopped = () => ({ ...unread(), rev, stopped: true, said: ["Looking through the folders was stopped, so their sounds are not in the list. Refresh, in the … menu beside the search, looks again."] });
	/** The list as it is at this moment, also while folders are looked through. */
	handle("folders:view", async () => now());
	/** Out of the library; the files on the disk stay as they are. */
	handle("folders:remove", (id) => inTurn(async () => {
		const gone = kept().filter((p) => folderId(p) === id); stopLater(); await notes.put({ folders: kept().filter((p) => folderId(p) !== id) }); for (const p of gone) parts.delete(small(p));
		if (!listed) return { ...unread(), rev }; if (allSeen()) { show(await list(kept())); findOut(); } else without(new Set([id])); memory.changed(); return now();
	}));
	/** How far looking is (`busy`), or that something is still found out behind the list; null when all is known. `rev` changes with the list. */
	handle("folders:progress", async () => job ? { busy: true, looked: job.looked, found: job.found, rev } : later || soon ? { busy: false, looked: 0, found: 0, rev } : null);
	handle("folders:cancel", async () => { stops++; if (!job) return; job.cancelled = true; for (const child of job.kills) child.kill(); });

	/** Why a sound may not be opened: since the folder was looked through, a folder above it may have become a link that leads out of it. */
	const leadsOut = async (s) => {
		const real = (p) => wait(rootOf(p), fs.promises.realpath(p), WAIT); try { const top = small(await real(s.top)), at = small(await real(s.file)); return at === path.join(top, path.relative(small(s.top), s.key)) ? "" : "It lies behind a link now. Links are not followed."; } catch (e) { if (e.code === "ENOENT") return "It is no longer there."; if (e.code === "SLOW") return `${rootOf(s.file)} doesn't answer.`; return `It could not be read: ${said(e)}.`; }
	};
	handle("folders:take", async (id) => {
		const s = files.get(id); if (!s) return { name: "Sound", refused: "That sound is no longer in the list. Choose Refresh in the … menu beside the search." }; const why = await leadsOut(s); if (why) return { name: s.name, refused: why };
		const r = await takeNamed(s.file, s.name); if (r.id || r.refused === noSound) await note(s, r); else if (s.online && !r.gone) r.refused = "It is only online, and could not be fetched."; return r;
	});
	/** A file that was read whole is known, without reading it again: what it is, and its print. */
	const note = async (s, r) => { const far = s.online; s.away = s.online = false; const at = parts.get(small(s.top))?.marks; at?.away.delete(s.key); const { k } = await ask(s, facts), was = J(k); if (r.id) { if (k.size === r.bytes.length) { k.kind = r.ext; k.print = r.id; } } else k.kind = null; if (far || J(k) !== was) learned(k); };
	const J = JSON.stringify;
	/**
	 * The waveform of a sound: { columns, seconds } when it is known or can be read here; { bytes, ext } when the page has to decode it, which then gives it back (`folders:keepWave`); { wait: true } while it isn't known yet whether the file lies on
	 * this PC; null for one that gets none before it is played: it is only online, very large, or no sound. Never fetches a file.
	 */
	handle("folders:wave", async (id) => {
		await pictures.read(); const s = files.get(id); if (!s) return null; try { return await waveOf(s); } catch (e) { if (e.code !== "ENOENT") console.warn(`The waveform of a sound could not be drawn: ${said(e)}`); return null; } // playing it says why
	});
	const waveOf = async (s) => {
		let k = facts.get(s.key); const had = k && pictures.get(s.key, k); if (had) return had.columns.length ? had : null;
		const at = parts.get(small(s.top)); if (!at || at.marks === undefined) return { wait: true }; if (s.away || await leadsOut(s)) return null;
		const drive = rootOf(s.file), now = await ask(s, facts); k = now.k; if (!now.here || k.kind === null || k.size > MOST.file) return null; if (k.kind === undefined) { k.kind = await wait(drive, kindAt(s.file, kindOf, k.size), WAIT); if (k.kind === null) { learned(k); return null; } }
		const mine = k.kind === "wav" ? await wait(drive, wavWave(s.file, k.size), HASH) : null; if (mine) return pictures.put(s.key, k, mine); if (k.size > DRAWN) return null;
		const got = await readNamed(s.file); return got.bytes ? { bytes: got.bytes, ext: k.kind } : null;
	};
	/** The page read a sound for its waveform, or the owner heard it. `columns` null: nothing can be drawn of it. */
	handle("folders:keepWave", async (id, columns, seconds) => {
		if (columns !== null && !isWave(columns) || !isLong(seconds)) throw new Error("not a waveform"); await pictures.read(); const s = files.get(id), k = s && facts.get(s.key); if (k) pictures.put(s.key, k, { columns: columns ?? new Uint8Array(0), seconds });
	});
	/** Writes at once what is still to be written. */
	return { flush: () => Promise.all([memory.flush(), pictures.flush()]) };
}
module.exports = { registerFolders, scan, kindAt, MOST };
