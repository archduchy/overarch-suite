// The recorded takes of all open files (docs/180-files.md): what the page "Record" shows, what the question before closing asks about, and the same on the disk from the moment it is recorded (main/takes.cjs), so that a crash loses none.
// It is there from the start, also when the page "Record" was never opened: takes of an earlier run come back into it.
import { app } from "../app.js";
import { pieceOf, soundIn } from "../../../shared/sound-more/recording.mjs";
import { addMade } from "../../../shared/sound-more/files-edit.mjs";

const disk = window.copies, AGAIN = 5000;
let hub = null, list = [], count = 0, running = null; const lastTracks = new WeakMap(); /* of each file: track ids count in every one anew */ const recordings = new Set(), watching = new Set();
const tabOf = (id) => app.tabs.list().find((t) => t.id === id), trimmed = () => hub.prefs.recording?.trim !== false;
/** A take belongs to the file it was recorded for. It is in there as long as the file has its sound, so undoing counts. */
const of = (tab) => list.filter((t) => t.tab === tab.id), isIn = (t, tab) => t.sha !== null && (tab.store.doc.sound?.files.some((f) => f.sha === t.sha) ?? false), left = (tab) => of(tab).filter((t) => !isIn(t, tab));
/** What of a take is put in: [from, to]. */
const partOf = (t) => trimmed() ? t.part ??= soundIn(t.channels) : [0, t.channels[0].length];

// ---- on the disk: one thing after the other for each recording; what fails (a full disk) is tried again, and said once
async function work(r) {
	if (r.busy) return r.busy; clearTimeout(r.later); r.failed = false;
	return r.busy = (async () => {
		while (r.queue.length) try { await r.queue[0](r); r.queue.shift(); r.told = false; } catch (e) {
			r.failed = true; r.later = setTimeout(() => void work(r), AGAIN); if (!r.told) { r.told = true; app.timeline.notice(`This recording can't be kept safe on the disk: ${/ENOSPC/.test(e.message) ? "the disk is full" : e.message}. It is only in memory until you put it in and save.`, 15000); } break;
		}
	})().finally(() => { r.busy = null; if (r.queue.length && !r.failed) void work(r); }); // what came in just as it ended
}
const later = (r, fn) => { r.queue.push(fn); return work(r); };
const kindOf = (d) => app.isFlat(d) ? "draw" : app.isScene(d) ? "scene" : "animation";
/** What a left-over take is opened with: a document in no file that nobody changed has no safety copy, so it goes along as it is; any other has its file or a copy, and for when that is gone there is an empty one as long as this one. */
function whatIs(tab) {
	const { doc, dirty } = tab.store, name = app.tabName(tab); let d = doc; if (tab.path !== null || dirty) { d = app.isScene(doc) && !app.isFlat(doc) ? app.newScene(name) : app.newDoc(name); const { fps, length, loop, workArea } = doc.comp; d = { ...d, comp: { ...d.comp, fps, length, loop, workArea } }; }
	return { name, kind: kindOf(doc), path: tab.path, text: app.isScene(d) ? app.serializeScene(d) : app.serialize(d), as: kindOf(d) };
}
function throwAway(r) { recordings.delete(r); r.queue = []; clearTimeout(r.later); void (r.busy ?? Promise.resolve()).then(() => { r.queue = []; clearTimeout(r.later); return r.id === null ? undefined : disk.takesDrop(r.id); }).catch((e) => console.warn("takes:", e.message)); }
/** A new recording for this tab; `about`: how its takes are found again without the page (`head` in main/takes.cjs). */
function begin(tab, about) {
	const r = { id: null, tab: tab.id, path: tab.path, queue: [], busy: null, later: 0, failed: false, told: false }, what = { ...whatIs(tab), ...about, number: count + 1 }; recordings.add(r); void later(r, async () => { r.id = await disk.takesBegin(r.tab, what); });
	return {
		/** parts: as the recorder gave them, { frame, n, channels }; those without a gap between them go in one piece. */
		sound(parts, marks) {
			for (let i = 0; i < parts.length;) {
				let k = i + 1, n = parts[i].n; while (k < parts.length && parts[k].frame === parts[i].frame + n) n += parts[k++].n; const all = parts.slice(i, k), channels = all[0].channels.map((_, c) => { const out = new Float32Array(n); for (const p of all) out.set(p.channels[c] ?? p.channels[0], p.frame - all[0].frame); return out; }), some = marks; marks = [];
				void later(r, () => disk.takesSound(r.id, all[0].frame, channels, some)); i = k;
			}
		},
		/** It is over: these are its takes, [{ at, from, length, channels }]; none: nothing of it is kept. Comes back when they are on the disk, or can't be; the page shows them then. */
		async end(takes, { delay, measured }) {
			if (!takes.length || !tabOf(r.tab)) { throwAway(r); return; } const named = takes.map((t) => ({ ...t, name: t.name ?? `Take ${++count}` })); list.push(...named.map((t, k) => ({ tab: r.tab, sha: null, saved: false, name: t.name, channels: t.channels, at: t.at, delay, measured, part: null, rec: r, k }))); app.recordedTakes.changed();
			await later(r, () => disk.takesEnd(r.id, named.map(({ name, at, from, length }) => ({ name, at, from, length }))));
		}
	};
}
/** After anything that may matter: which takes are in, and in a saved file; files that were closed. */
function changed() {
	const gone = list.filter((t) => !tabOf(t.tab)); if (gone.length) { list = list.filter((t) => !gone.includes(t)); for (const r of new Set(gone.map((t) => t.rec))) throwAway(r); }
	for (const r of recordings) { const tab = tabOf(r.tab); if (tab && tab.path !== r.path) { r.path = tab.path; const what = whatIs(tab); void later(r, () => disk.takesDoc(r.id, what)); } }
	for (const t of list) { if (t.sha === null) continue; const tab = tabOf(t.tab), is = isIn(t, tab), saved = tab.store.dirty ? t.saved && is : is; if (saved !== t.saved || t.sha !== t.told) { t.saved = saved; t.told = t.sha; const now = { sha: t.sha, saved }; void later(t.rec, () => disk.takesState(t.rec.id, t.k, now)); } }
	app.recordedTakes.changed(); for (const fn of watching) fn();
}
/** Gives what brings it back: on the disk as a recording of its own, as the one it was part of may be thrown away, and in the list where it was. That gives false when its file was closed meanwhile. */
function remove(t) {
	const at = list.indexOf(t); list = list.filter((x) => x !== t); if (list.some((x) => x.rec === t.rec)) void later(t.rec, () => disk.takesState(t.rec.id, t.k, { gone: true })); else throwAway(t.rec); changed();
	return async () => {
		const tab = tabOf(t.tab), n = t.channels[0].length; if (!tab) return false; const r = begin(tab, { delay: t.delay, samples: 0, measured: t.measured, loop: null, keep: null, start: 0, round: true, trim: trimmed() }); r.sound([{ frame: 0, n, channels: t.channels }], []);
		const kept = r.end([{ name: t.name, at: t.at, from: 0, length: n, channels: t.channels }], t), own = list.pop(); own.sha = t.sha; list.splice(at, 0, own); changed(); await kept; return true;
	};
}

/** `closing`: the last moment before the file closes: on a track of its own, muted when it lies over another take; all of them are one step. */
async function use(t, closing = null) {
	const tab = tabOf(t.tab), lastTrack = lastTracks.get(tab), [a, z] = partOf(t), free = hub.sound().tracks.some((x) => x.id === lastTrack && !x.lock), got = await hub.made({ name: t.name, channels: pieceOf(t.channels, a, z - a), by: "recording", version: 1, data: { delay: t.delay, measured: t.measured, trimmed: trimmed() } }, closing ? { tab, label: "put in takes", group: closing.group, edit(doc, record) { const r = addMade(doc, record, { at: t.at + a, fresh: true }); return r.file && closing.mute ? { ...r, doc: hub.edits.setClip(r.doc, r.clips, { mute: true }).doc } : r; } } : { tab, at: t.at + a, ...free ? { track: lastTrack } : { fresh: true }, label: "put in take" });
	if (got) { t.sha = hub.sound().files.find((f) => f.id === got.file).sha; lastTracks.set(tab, hub.sound().clips.find((c) => c.id === got.clips[0])?.track); changed(); } return got !== null;
}
/** The takes of a left-over (main/recovery.cjs, by its number) belong to this tab from now on. `copy`: the left-over stays as it is, and these are recordings of their own. Gives { left: how many are not in
 * the file, lost: how many the disk lost, broken: how many it lost a part of }. */
async function bring(n, tab, { copy = false } = {}) {
	let lost = 0, broken = 0; try { for (let i = 0, one; (one = await disk.takesRead(n, i)) !== null; i++) { // one after the other: a long one takes much memory
		lost += one.lost; broken += one.takes.filter((t) => t.broken).length; if (!one.takes.length) continue; const id = copy ? null : await disk.takesAdopt(n, i, tab.id);
		count = Math.max(count, ...one.takes.map((t) => Number(/^Take (\d{1,6})$/.exec(t.name)?.[1] ?? 0)));
		if (copy) { let at = 0; const parts = one.takes.map((t) => { const from = at; at += t.channels[0].length; return { frame: from, n: t.channels[0].length, channels: t.channels, from }; }), r = begin(tab, { delay: one.delay, samples: 0, measured: one.measured, loop: null, keep: null, start: 0, round: true, trim: trimmed() }); r.sound(parts, []); await r.end(one.takes.map((t, k) => ({ at: t.at, from: parts[k].from, length: parts[k].n, channels: t.channels })), one); continue; }
		const r = { id, tab: tab.id, path: tab.path, queue: [], busy: null, later: 0, failed: false, told: false }; recordings.add(r); const what = whatIs(tab); void later(r, () => disk.takesDoc(r.id, what));
		list.push(...one.takes.map((t) => ({ tab: tab.id, sha: t.sha, saved: t.saved, told: t.sha, name: t.name, channels: t.channels, at: t.at, delay: one.delay, measured: one.measured, part: null, rec: r, k: t.k })));
	} } finally { changed(); } return { left: left(tab).length, lost, broken };
}

export const takes = {
	of, isIn, left, partOf, use, remove, begin, bring, size: () => list.reduce((n, t) => n + t.channels.length * t.channels[0].length * 4, 0), on: (fn) => { watching.add(fn); },
	/** The recording that runs: { tab, stop(why), ended }; null for none. */
	runs(r) { running = r; app.recordedTakes.changed(); }
};
/** Once, when the Sound view is made. */
export function startTakes(h) {
	hub = h; Object.assign(app.recordedTakes, {
		waits: (tab) => running?.tab === tab.id || left(tab).length > 0,
		async settle(tab) { const r = running; if (r?.tab === tab.id) { r.stop("Stopped, because the file was being closed."); await r.ended; } return left(tab).length; },
		async keep(tab) { const group = {}, put = []; for (const t of left(tab)) { const [a, z] = partOf(t), from = t.at + a, to = t.at + z; if (!await use(t, { group, mute: put.some(([b, c]) => from < c && to > b) })) return false; put.push([from, to]); } return true; }
	});
	const look = () => { if (list.length || recordings.size) changed(); }; app.tabs.on("list", look); app.store.on("doc", look); app.store.on("dirty", look);
}
