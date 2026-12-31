// The owner's own sound library app Foley, read from here (docs/130-contract.md, F): searching its index and taking a sound out of it. Nothing of Foley's is ever written.
// Its index is a SQLite file in WAL mode, which even a plain read-only opening would touch (it needs the -shm file beside it). So it is opened as `immutable`: SQLite then
// takes no lock and makes no file. The price: it doesn't notice when Foley writes meanwhile. So the file's size and time are compared before and after every question; when they
// changed the index is opened anew and asked again. What the index says is not trusted: every field is checked, and a file counts only as sounds.cjs reads any named place.
const fs = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");
const { linkable } = require("./sounds.cjs");

/** Where Foley keeps its index: beside this program when both came with the suite, else in the owner's own folder. */
const beside = (exe) => path.join(path.dirname(exe), "..", "Foley", "data", "index.db"), firstOf = (list) => list.find((f) => fs.existsSync(f)) ?? list.at(-1);
const HOME = "D:\\claude\\foley\\data\\index.db", TYPES = ["wav", "mp3", "ogg", "flac", "m4a", "aac", "opus"], MOST = 500;
/** Foley's groups of licences by what they ask for: nothing; the author's name; else anything, also "unknown". */
const GROUPS = ["cc0", "free", "own", "credit", "other", "limited", "unknown"], ONLY = { free: ["cc0", "free", "own"], credit: ["cc0", "free", "own", "credit"] };

// ---- what was typed, as Foley understands it (app/store.py: stems, forms, match), so both find the same
function stems(w) { for (const end of ["ing", "ies", "es", "ed", "s", "y"]) if (w.endsWith(end) && [...w].length - end.length >= (end === "s" ? 3 : 4) && !w.endsWith("ss")) return [w, w.slice(0, -end.length)]; return [w]; }
function forms(w) { const s = stems(w).at(-1), short = s.endsWith("e") ? s.slice(0, -1) : s, last = [...s].at(-1); return [...new Set([w, s, `${s}s`, `${s}es`, `${short}e`, `${short}ed`, `${short}ing`, `${short}y`, `${short}ies`, `${s}${last}ed`, `${s}${last}ing`])].sort(); }
/** Two full-text questions: what to find, what to leave out. */
function match(text) {
	const find = [], leave = [];
	for (const [, minus, tag, phrase, word] of [...text.toLowerCase().matchAll(/(?:(?<!\S)(-))?(tag:)?(?:"([^"]*)"|(\S+))/gu)].slice(0, 12)) {
		const words = (phrase || word || "").replaceAll("_", " ").match(/[\p{L}\p{N}]+/gu) ?? []; if (!words.length) continue; const col = tag ? "tags : " : "";
		const parts = phrase ? [`${col}"${words.join(" ")}"`] : words.map((t) => minus ? `${col}(${forms(t).map((s) => `"${s}"`).join(" OR ")})` : `${col}(${stems(t).map((s) => `"${s}"*`).join(" OR ")})`);
		if (minus) leave.push(`(${parts.join(" AND ")})`); else find.push(...parts);
	}
	return [find.join(" AND "), leave.join(" OR ")];
}

/** While a file is open Windows lets nobody replace it, so it is let go when nobody asks for a moment (ms): Foley may want to build it anew. */
const REST = 1500;
const text = (v, most) => typeof v === "string" ? v.replace(/[\s\0-\x1f\x7f]+/g, " ").trim().slice(0, most) : "";
/** Title, author, link and licence as Foley's own list of credits has them; "" when there is nobody to name. */
function creditLine(r) {
	if (!(r.author || r.url) || !r.lic) return ""; const title = r.title || r.name;
	return `${title.includes('"') ? title : `"${title}"`}${r.author ? ` by ${r.author}` : ""}${r.url ? `, ${r.url}` : ""} (${r.lic})`;
}
const FIELDS = "f.id, f.path, f.name, f.title, f.ext, f.seconds, f.tags, f.author, f.url, f.lic, f.grp, f.others";
/** The id of a sound that is in Roblox already, when its link or its notes name one. */
const robloxOf = (...all) => { for (const t of all) { const m = typeof t === "string" && /(?:rbxassetid:\/\/|\broblox\.com\/(?:[a-z-]+\/)*(?:asset|library|catalog)\/(?:\?id=)?)(\d{4,15})\b/i.exec(t); if (m && Number(m[1]) > 0) return Number(m[1]); } return null; };
/** A row of the index in our words; null for one that is none of our sounds. */
function soundIn(r) {
	if (!r || !Number.isSafeInteger(r.id)) return null; const ext = text(r.ext, 10).toLowerCase().replace(/^\./, ""); if (!TYPES.includes(ext) || !linkable(r.path)) return null;
	const o = { name: text(r.name, 500) || path.basename(r.path), title: text(r.title, 500), author: text(r.author, 500), url: text(r.url, 2000), lic: text(r.lic, 500) };
	return { id: r.id, name: o.title || o.name, seconds: typeof r.seconds === "number" && r.seconds >= 0 && r.seconds < 1e6 ? r.seconds : null, tags: text(r.tags, 2000).split("|").map((t) => t.trim()).filter(Boolean).slice(0, 40),
		author: o.author, license: o.lic, group: GROUPS.includes(r.grp) ? r.grp : "unknown", credit: creditLine(o).slice(0, 2000), url: /^https?:\/\//i.test(o.url) ? o.url : "", place: "Foley", title: o.title || o.name, roblox: robloxOf(r.url, r.others) };
}

/** Foley's index at the place `where()` gives. */
function foleyIndex(where) {
	let db = null, seen = "", dead = null, idle = null, last = { key: null, seen: "", ids: [] }, ours = { seen: "", all: new Map() }, sieve = null; const asked = new Map();
	const face = () => { const f = where(), of = (p) => { try { const s = fs.statSync(p, { bigint: true }); return s.isFile() ? `${s.size} ${s.mtimeNs}` : null; } catch (e) { if (e.code === "ENOENT" || e.code === "ENOTDIR") return null; throw e; } }, a = of(f); return a === null ? null : `${f} ${a} ${of(`${f}-wal`)}`; };
	const close = () => { clearTimeout(idle); asked.clear(); const d = db; db = null; try { d?.close(); } catch (e) { console.warn("foley:", e.message); } };
	const NONE = "Foley's list of sounds was not found on this PC.";
	const open = (now) => {
		close(); const { DatabaseSync } = require("node:sqlite"), u = pathToFileURL(where()); u.search = "?mode=ro&immutable=1";
		db = new DatabaseSync(u, { readOnly: true, allowExtension: false }); seen = now; db.exec("PRAGMA query_only=1; PRAGMA trusted_schema=0; PRAGMA cache_size=-32000; PRAGMA mmap_size=0"); db.function("is_ours", (id) => sieve(id) ? 1 : 0);
	};
	/** Asks, and again when the file changed meanwhile. Throws a sentence. */
	const ask = (work) => {
		for (let n = 0; ; n++) {
			let now; try { now = face(); } catch (e) { throw new Error(`Foley's list of sounds could not be read: ${e.message}`); } if (now === null) { close(); throw new Error(NONE); } dead = null;
			try { if (!db || now !== seen) open(now); const got = work((sql) => { let s = asked.get(sql); if (!s) asked.set(sql, s = db.prepare(sql)); return s; }); if (face() === now) { clearTimeout(idle); idle = setTimeout(close, REST); idle.unref(); return got; } } catch (e) { dead = e; }
			close(); if (n < 2) continue; console.warn("foley:", dead?.message ?? "changing all the time");
			throw new Error(!dead ? "Foley is just bringing its list up to date. Try again in a moment." : /no such (table|column)/.test(dead.message) ? "This list of sounds is not one of Foley's, or from another version of it." : `Foley's list of sounds could not be read: ${dead.message}`);
		}
	};
	const OURS = `f.hidden=0 AND f.lead=1 AND f.type='sound' AND lower(ltrim(f.ext,'.')) IN (${TYPES.map((t) => `'${t}'`).join(",")})`;
	/** Our sounds by number, with what a search filters by. Kept until the index changes: so a search never has to read the rows of the many pictures and models its words are in too. */
	const all = (q) => { if (ours.seen !== seen) ours = { seen, all: new Map(q(`SELECT f.id AS id, f.seconds AS seconds, f.grp AS grp FROM files f WHERE ${OURS}`).all().map((r) => [r.id, [typeof r.seconds === "number" ? r.seconds : null, r.grp]])) }; return ours.all; };
	return {
		close,
		/** { found, count, why } */
		state() { try { return { found: true, count: ask((q) => { q("SELECT rowid FROM words LIMIT 1").get(); return all(q).size; }), why: "" }; } catch (e) { return { found: false, count: 0, why: e.message }; } },
		/**
		* text: as typed in Foley (words, "two words", -without, tag:word). tags: each has to be there. longest: seconds. only: "free" (no name to be named) or "credit" (free, or for naming the
		* author), or a list of Foley's own groups. from, most: which part of the list. Order as in Foley: the best match first, without words by name.
		*/
		search(o) {
			const no = (what) => { throw new Error(`not a search: ${what}`); }; if (!o || typeof o !== "object") no("nothing asked"); for (const [k, v] of Object.entries(o)) if (v !== undefined && !["text", "tags", "longest", "only", "from", "most"].includes(k)) no(k);
			const { text: typed = "", tags: marks = [], longest = null, only = null, from = 0, most = 100 } = o, tags = marks ?? []; if (typeof typed !== "string" || typed.length > 500) no("text"); if (!Array.isArray(tags) || tags.length > 12 || !tags.every((t) => typeof t === "string" && t.length <= 100)) no("tags");
			if (longest !== null && !(typeof longest === "number" && longest >= 0)) no("longest"); if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(most) || most < 1 || most > MOST) no("from, most");
			const groups = only === null || only === "" || only === "all" ? null : Array.isArray(only) ? only : Object.hasOwn(ONLY, only) ? ONLY[only] : [only]; if (groups && !groups.every((g) => GROUPS.includes(g))) no("only");
			const [find, leave] = match(typed), marked = tags.map((t) => match(`tag:"${t.replaceAll('"', " ")}"`)[0]).filter(Boolean); if (typed.trim() && !find && !leave) return { total: 0, sounds: [] };
			const wanted = [find, ...marked].filter(Boolean).join(" AND "), args = !wanted ? leave ? [leave] : [] : [leave ? `(${wanted}) NOT (${leave})` : wanted];
			const sql = wanted ? "SELECT rowid AS id FROM words WHERE words MATCH ? AND is_ours(rowid) ORDER BY bm25(words, 10, 6, 4, 2, 1), rowid" : `SELECT f.id AS id FROM files f WHERE ${OURS} AND is_ours(f.id)${leave ? " AND f.id NOT IN (SELECT rowid FROM words WHERE words MATCH ?)" : ""} ORDER BY coalesce(nullif(f.title,''), f.name) COLLATE NOCASE, f.id`;
			// the whole order once, then only the rows of this part: the next part of the same question costs nothing more
			const key = JSON.stringify([sql, args, longest, groups]);
			const ids = (q) => {
				const mine = all(q); sieve = (id) => { const s = mine.get(Number(id)); return !!s && (longest === null || s[0] !== null && s[0] <= longest) && (!groups || groups.includes(s[1])); };
				return q(sql).all(...args).map((r) => r.id);
			};
			return ask((q) => {
				if (last.key !== key || last.seen !== seen) last = { key, seen, ids: ids(q) };
				const row = q(`SELECT ${FIELDS} FROM files f WHERE f.id=?`); return { total: last.ids.length, sounds: last.ids.slice(from, from + most).map((id) => soundIn(row.get(id))).filter(Boolean).map(({ title, ...s }) => s) };
			});
		},
		/** One sound and where it lies; null when the index has no such sound. */
		one(id) { if (!Number.isSafeInteger(id) || id < 0) throw new Error("not a sound of Foley's"); return ask((q) => { const r = q(`SELECT ${FIELDS} FROM files f WHERE f.id=? AND ${OURS}`).get(id), s = soundIn(r); return s && { ...s, path: r.path }; }); }
	};
}

/** `sounds`: what registerSounds gave. `showOpen`: Windows' dialog. `home`: Foley's own place, for tests. */
function registerFoley({ handle, sounds, showOpen, home = HOME, exe = process.execPath }) {
	const usual = () => firstOf([beside(exe), home]), index = foleyIndex(() => sounds.notes.get().foley ?? usual());
	/** A sound of the index as `pick` gives one, with where it is from. */
	const take = async (id) => {
		const s = index.one(id); if (!s) return { name: "Sound", refused: "Foley has no such sound any more. Search again." };
		const got = await sounds.takeNamed(s.path, s.name); if (got.refused) return { name: s.name, refused: got.gone ? "Foley knows this sound, but its file is no longer there." : got.refused };
		return { ...got, roblox: s.roblox, source: { place: "Foley", title: s.title, author: s.author, license: s.license, credit: s.credit, url: s.url } };
	};
	handle("foley:state", async () => index.state());
	handle("foley:search", async (o) => index.search(o));
	handle("foley:take", take);
	/** The owner shows where Foley's index lies, when it isn't at its usual place. Gives the state then, or null. */
	handle("foley:choose", async () => {
		const file = await showOpen({ title: "Where is Foley's list of sounds? Pick index.db in Foley's data folder", properties: ["openFile"], filters: [{ name: "Foley's list", extensions: ["db"] }] }); if (!file) return null;
		const other = foleyIndex(() => file), s = other.state(); other.close(); if (!s.found) return s; await sounds.notes.put({ foley: path.resolve(file).toLowerCase() === path.resolve(usual()).toLowerCase() ? null : path.resolve(file) }); return index.state();
	});
	return { search: (o) => index.search(o), state: () => index.state(), take, stop: () => index.close() };
}
module.exports = { registerFoley, foleyIndex, match, creditLine, HOME };
