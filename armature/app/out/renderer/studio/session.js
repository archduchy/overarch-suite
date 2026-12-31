// Open where you left off, the page's part (main/session.cjs keeps the list): after the rescued copies are dealt with, the files that were open come back, each at its time,
// with the timeline's zoom and scroll; then a file the program was started with, in front. From then on main hears of every change, a moment later.
import { app } from "./app.js";
import { recovery } from "./recovery.js";
import { putView, viewOf } from "./flat-stage.js";

/** ms: how long after a change main hears of it, how long a file may take before the others go first, and how long everything must have been open before the start counts as good. */
const WHEN = { quiet: 700, slow: 800, safe: 10000 };
const kept = window.sessions, nap = (ms) => new Promise((r) => setTimeout(r, ms)), names = (l) => l.map(([name, why]) => `${name}\n${why}`).join("\n\n");
let started = false, on = true, timer = 0, sent = "", asking = false, safe = 0;

// ---- what is open
/** Files that aren't open yet, by their number at main: { k: the place of last time, front: the tab that is in front only until this one comes }; and the places of those that are open. */
const waiting = new Map(), places = new WeakMap();
/** What is open and what is on its way, so that nothing is lost when the program closes before a slow drive has answered. Main knows the path and the time of what is on its way. */
const state = () => {
	const now = app.tabs.active(), list = app.tabs.list().filter((t) => t.path !== null).map((t) => ({ t, k: places.get(t), f: { path: t.path, time: t.store.time, stage: app.isFlat(t.store.doc) ? viewOf(t.store) : null } })); let first = null;
	for (const [i, w] of waiting) {
		const x = { k: w.k, f: { waiting: i } }, before = list.findLastIndex((y) => y.k < w.k), after = list.findIndex((y) => y.k > w.k); if (w.front === now) first = x;
		list.splice(before >= 0 ? before + 1 : after >= 0 ? after : list.length, 0, x);
	}
	return { files: list.map((x) => x.f), active: list.findIndex((x) => first ? x === first : x.t === now), view: first ? null : app.timeline.view() };
};
function report() { clearTimeout(timer); timer = 0; if (!started) return; const s = state(), key = JSON.stringify(s); if (key === sent) return; sent = key; void kept.keep(s).catch((x) => { sent = ""; console.warn("session:", x.message); }); }
const plan = () => { if (started && !timer && !app.isPlaying()) timer = setTimeout(report, WHEN.quiet); };
app.tabs.on("list", plan); app.tabs.on("switch", plan); app.store.on("time", plan); app.onPlayingChange(plan);
for (const e of ["pointerup", "wheel", "keyup", "change"]) addEventListener(e, plan, { capture: true, passive: true });
addEventListener("blur", report); addEventListener("pagehide", report); document.addEventListener("visibilitychange", () => { if (document.hidden) report(); });

// ---- opening
/** Opens them once nothing else of the app opens or saves a file. */
async function openAll(list) { for (; ;) { const bad = await app.files.openGot(list); if (bad) return bad; await nap(200); } }
/** Until nothing is being typed or asked. */
const idle = async () => { while (document.querySelector(".modal, .veil") || document.activeElement?.matches?.("input:not([type=range]), textarea, select")) await nap(200); };
/** They have been open for a while and the program still runs. */
const good = () => { clearTimeout(safe); safe = setTimeout(() => void kept.opened().catch((x) => { console.warn("session:", x.message); app.timeline.notice("Armature could not note that this start went well. Your files may stay closed at the next one.", 15000); }), WHEN.safe); };
async function askedFor() {
	if (asking || !started) return; asking = true;
	try { for (let l; (l = await kept.asked()).length;) { const bad = await openAll(l.map((f) => ({ name: f.name, read: () => kept.read(f.i) }))); good(); if (bad.length) await app.showMessage("Open", names(bad)); } } finally { asking = false; }
}
async function reopen(got) {
	const before = app.tabs.active(), fresh = before.path === null && !before.store.dirty, reads = got.files.map((f) => { const p = kept.read(f.i); p.catch(() => { }); return p; }), tabs = [];
	const item = (f, k) => ({ name: f.name, read: () => reads[k], opened: (t) => { tabs[k] = t; places.set(t, k); t.store.setTime(f.time); if (f.stage && app.isFlat(t.store.doc)) putView(t.store, f.stage); } });
	got.files.forEach((f, k) => waiting.set(f.i, { k }));
	// what takes long comes later, so that a slow drive doesn't hold up the rest
	const quick = await Promise.all(reads.map((p) => Promise.race([p.then(() => true, () => true), nap(WHEN.slow).then(() => false)]))), all = got.files.map(item);
	const bad = await openAll(all.filter((_, k) => quick[k])); got.files.forEach((f, k) => { if (quick[k]) waiting.delete(f.i); });
	if (!fresh) app.tabs.switchTo(before.id); else if (tabs[got.active]) app.tabs.switchTo(tabs[got.active].id);
	if (got.view && fresh) app.timeline.view(got.view);
	/** A tab that comes later stands where it stood: after the nearest one before it, or before the nearest one after it. */
	const place = (t, k) => {
		const l = app.tabs.tabs, open = (i) => tabs[i] && l.includes(tabs[i]); let i = k - 1, to = 0; while (i >= 0 && !open(i)) i--; let j = k + 1; if (i < 0) while (j < got.files.length && !open(j)) j++;
		if (i < 0 && j >= got.files.length) return; l.splice(l.indexOf(t), 1); to = i >= 0 ? l.indexOf(tabs[i]) + 1 : l.indexOf(tabs[j]); l.splice(to, 0, t); app.tabs.emit("list");
	};
	const last = got.files[got.active]; if (fresh && last && waiting.has(last.i)) waiting.get(last.i).front = app.tabs.active();
	let front = app.tabs.active(); // while the owner hasn't gone to another tab, the one that was in front may still come to the front
	return { bad, late: async () => {
		const more = []; for (const [k, x] of all.entries()) if (!quick[k]) {
			await reads[k].catch(() => { }); await idle(); const shown = app.tabs.active(), blank = shown.path === null && !shown.store.dirty;
			more.push(...await openAll([{ ...x, opened: (t) => {
				x.opened(t); place(t, k); if (blank || k === got.active && fresh && shown === front) { front = t; if (k === got.active && got.view) app.timeline.view(got.view); } else if (app.tabs.list().includes(shown)) app.tabs.switchTo(shown.id);
			} }]));
			waiting.delete(got.files[k].i);
		}
		return more;
	} };
}
const missing = (bad) => { if (bad.length) app.timeline.notice(bad.length === 1 ? `${bad[0][0]} was open last time and can't be opened now` : `${bad.length} files that were open last time can't be opened now`, 12000, () => void app.showMessage("Open Where You Left Off", names(bad)), "Click to see why"); };
const begun = (async () => {
	await recovery.begun; let got; try { got = await kept.start(recovery.restored); } catch (e) { console.warn("session:", e.message); started = true; return; }
	let late = null; const bad = [];
	if (got.damaged) app.timeline.notice("The list of files that were open is damaged. They are under Open Recent.", 15000);
	else if (got.unkept) app.timeline.notice("Armature can't write its list of open files, so they won't come back at the next start.", 15000);
	if (got.held.length) app.timeline.notice("Armature didn't get through its last start, so your files stay closed this time. They are under Open Recent", 15000, () => void app.showMessage("Open Where You Left Off", `These files were open last time:\n\n${got.held.join("\n")}\n\nOne of them may have stopped Armature. Open them one at a time to find out which.`), "Click to see which files");
	if (got.files.length) { const r = await reopen(got); bad.push(...r.bad); late = r.late; }
	started = true; missing(bad); good(); await askedFor(); plan();
	if (late) { const more = await late(); if (more.length) missing([...bad, ...more]); plan(); }
})();
kept.onAsked(() => void askedFor());

// ---- Settings
kept.on().then((v) => { on = v; }, () => { });
const S = window.Suite; window.Look.cards.push(() => S.card("Start", [S.row("Open Where You Left Off", S.toggle(on, (v) => { on = v; void kept.on(v).then(() => { sent = ""; report(); }).catch((e) => app.showMessage("Settings", e.message)); }, "Open Where You Left Off"), "The files that were open come back, each at its time.")]));

export const session = { WHEN, begun, started: () => started, state, report };
