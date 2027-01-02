// Autosave, the page's part (docs/plan-next.md): when a tab has unsaved work, a copy of it goes to main (main/recovery.cjs) a moment after the last change, in small
// slices so that nothing stutters; and what an earlier run left behind is offered when the app starts.
import { app } from "./app.js";
import { takes } from "./sound-more/takes.js";
import { assetsIn } from "../../shared/curves2d.mjs";

/** ms: quiet after a change, the longest wait while changes go on, the longest wait for a mouse button; bytes a second more is waited for; ms of work at a time. */
const WHEN = { quiet: 1500, most: 10000, held: 20000, perSecond: 1048576, slice: 4 }, PART = 262144, ITEMS = 50;
const kept = window.copies, S = JSON.stringify, make = (tag, cls = "", text = "") => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const kindOf = (doc) => app.isFlat(doc) ? "draw" : app.isScene(doc) ? "scene" : "animation";
const text = (doc) => app.isScene(doc) ? app.serializeScene(doc) : app.serialize(doc);
const keyOut = (k, i, track) => ({ t: k.t, v: k.v, inInterp: k.inInterp, outInterp: k.outInterp, inEase: { speed: k.inEase.speed, influence: k.inEase.influence, ...app.layerKinds.base.easeOut(track, i, "in") }, outEase: { speed: k.outEase.speed, influence: k.outEase.influence, ...app.layerKinds.base.easeOut(track, i, "out") }, continuous: k.continuous, ...k.auto === true ? app.layerKinds.base.keyOut(k, {}) : {} });

/** The doc's text piece by piece: what the app itself would write, without the line breaks, with its long parts (keys, frames of drawings) in small bits. */
export function* pieces(doc) {
	const thin = { ...doc, tracks: {}, ...doc.layers ? { layers: doc.layers.map((l) => l.cels ? { ...l, cels: [] } : l) } : {} }, out = JSON.parse(text(thin)); let first = true;
	out.schema = app.layerKinds.base.schema(doc, app.isFlat(doc) ? app.layerKinds.flat.schema(doc) : out.schema); // the thin one has lost what its keys and drawings ask for
	for (const [k, v] of Object.entries(out)) {
		yield `${first ? "{" : ","}${S(k)}:`; first = false;
		if (k === "tracks") {
			let a = "{"; for (const [id, keys] of Object.entries(doc.tracks)) { yield `${a}${S(id)}:[`; a = ","; for (let i = 0; i < keys.length; i += ITEMS) yield (i ? "," : "") + S(keys.slice(i, i + ITEMS).map((k, j) => keyOut(k, i + j, keys))).slice(1, -1); yield "]"; }
			yield a === "{" ? "{}" : "}";
		} else if (k === "layers" && doc.layers.some((l) => l.cels)) {
			for (const [i, l] of v.entries()) {
				yield i ? "," : "["; const { cels } = doc.layers[i]; if (!cels) { yield S(l); continue; }
				let b = "{"; for (const [f, x] of Object.entries(l)) {
					if (f !== "cels") { yield `${b}${S(f)}:${S(x)}`; b = ","; continue; }
					yield `${b}"cels":[`; b = ",";
					for (const [c, { t, art }] of cels.entries()) { yield `${c ? "," : ""}{"t":${S(t)},"art":[`; for (let j = 0; j < art.length; j += ITEMS) yield (j ? "," : "") + S(art.slice(j, j + ITEMS)).slice(1, -1); yield "]}"; }
					yield "]";
				}
				yield "}";
			}
			yield "]";
		} else yield S(v);
	}
	yield "}";
}

// ---- when
/** For each tab with unsaved work: the doc its last copy holds, when the first change after that came and the last one, and how large the copy was. */
const tabs = new Map(), listening = new WeakSet(); let started = false, busy = false, freed = [], timer = 0, held = false, hurry = 0, told = false, off = 0;
const times = [];
addEventListener("pointerdown", () => { held = true; }, true); for (const e of ["pointerup", "pointercancel", "blur"]) addEventListener(e, () => { held = false; }, true);
const isOpen = (id) => app.tabs.list().find((t) => t.id === id);

function changed(tab) {
	if (!started) return;
	if (!tab.store.dirty) { if (tabs.delete(tab.id)) { off++; void kept.clear(tab.id).catch((x) => console.warn("recovery:", x.message)); } return; }
	let m = tabs.get(tab.id); if (!m) tabs.set(tab.id, m = { doc: null, since: 0, last: 0, size: 0 });
	if (m.doc === tab.store.doc) return;
	m.last = performance.now(); if (!m.since) m.since = m.last; plan();
}
const due = (m) => { if (m.soon) return 0; const most = m.since + WHEN.most + m.size / WHEN.perSecond * 1000; return Math.min(Math.max(m.last + WHEN.quiet, m.since + m.size / WHEN.perSecond * 1000), most); };
const waiting = () => [...tabs].filter(([id, m]) => m.since && isOpen(id)).sort((a, b) => due(a[1]) - due(b[1]))[0];
function plan() { if (timer || busy || !started) return; const w = waiting(); if (w) timer = setTimeout(go, Math.max(30, due(w[1]) - performance.now())); }
const free = () => { busy = false; for (const r of freed.splice(0)) r(); };
async function go() {
	timer = 0; const w = waiting(); if (!w || busy) return; const [id, m] = w, now = performance.now();
	if (now < due(m) - 5) return plan();
	if (held && now < m.since + WHEN.held + WHEN.most) { timer = setTimeout(go, 250); return; } // never in the middle of a drag
	busy = true; try { await copy(isOpen(id), m); } finally { free(); plan(); }
}
/** Waits until the page has nothing to do; half a second at most, since playing never leaves it alone. */
let wake = null; const idle = () => new Promise((r) => { wake = r; requestIdleCallback(r, { timeout: 500 }); });
/** Lets the page do what waits, without a timer. */
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

async function copy(tab, m) {
	const doc = tab.store.doc, was = { since: m.since, last: m.last }, path = tab.path, mine = off, soon = m.soon; m.since = 0; m.soon = false; let size = 0, worst = 0, work = 0;
	try {
		const n = await kept.begin(tab.id); let buf = "", it = null, more = true;
		while (more) {
			if (!hurry) await (soon || document.hidden ? breathe() : idle()); const t0 = performance.now(), send = [];
			it ??= pieces(doc);
			while (hurry || performance.now() - t0 < WHEN.slice) { const p = it.next(); if (p.done) { more = false; break; } buf += p.value; if (buf.length >= PART) { send.push(buf); buf = ""; if (!hurry) break; } }
			if (!more && buf) send.push(buf);
			const took = performance.now() - t0; worst = Math.max(worst, took); work += took;
			for (const s of send) { size += s.length; if (!await kept.part(n, s)) { m.since ||= was.since; return; } }
			if (mine !== off && !tabs.has(tab.id)) return;
		}
		const lost = await kept.end(n, { name: app.tabName(tab), kind: kindOf(doc), path, ...assets(doc) });
		if (lost === null) { m.since ||= was.since; return; }
		m.doc = doc; m.size = size; if (tab.store.doc !== doc && !m.since) m.since = m.last = performance.now(); // undone meanwhile, back to what the copy before held
		times.push({ size, worst, work }); if (times.length > 50) times.shift(); told &&= lost.length > 0;
		if (lost.length && !told) { told = true; app.timeline.notice("A model, picture or sound in this file is not in the safety copy: it is too large, or another program is using it. Save the file to keep it.", 12000); }
	} catch (e) {
		m.since = performance.now(); m.last = m.since + 8000; // again later
		if (!told) { told = true; app.timeline.notice(`Armature can't keep a safety copy of your unsaved work: ${/ENOSPC/.test(e.message) ? "the disk is full" : e.message}. Save often.`, 15000); }
	}
}
const assets = (doc) => ({ models: (doc.layers ?? []).filter((l) => l.kind === "model").map((l) => l.asset), pictures: app.isFlat(doc) ? [...new Set(doc.layers.flatMap(assetsIn))] : [], sounds: [...new Set((doc.sound?.files ?? []).filter((f) => f.path === null).map((f) => f.sha))] }); // a linked sound stays where it is
/** Windows signs out, or the window is asked to close: everything that has no copy yet gets one now, without slices. True: everything unsaved is in its copy. */
async function hurried() {
	if (!started) return; hurry++; try { wake?.(); while (busy) await new Promise((r) => freed.push(r)); busy = true; clearTimeout(timer); timer = 0; for (const [id, m] of [...tabs]) if (m.since && isOpen(id)) await copy(isOpen(id), m); return ![...tabs.values()].some((m) => m.since); } finally { hurry--; free(); plan(); }
}
kept.onHurry(hurried);
// The owner goes to another program: Windows and Chromium give a covered or minimised window little time and slow its timers, so what has no copy yet gets one now; in slices
// while the window can still be seen, at once when it can't, because then nothing can stutter.
addEventListener("blur", () => { for (const m of tabs.values()) if (m.since) m.soon = true; clearTimeout(timer); timer = 0; void go(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) void hurried(); });
function watch() {
	const open = app.tabs.list(); for (const id of [...tabs.keys()]) if (!open.some((t) => t.id === id)) { tabs.delete(id); off++; void kept.clear(id).catch((x) => console.warn("recovery:", x.message)); }
	for (const t of open) { if (!listening.has(t.store)) { listening.add(t.store); t.store.on("doc", () => changed(t)); t.store.on("dirty", () => changed(t)); } changed(t); }
}
app.tabs.on("list", watch);

// ---- what an earlier run left
const WORD = { animation: "Animation", scene: "Scene", draw: "2D project" }, two = (n) => String(n).padStart(2, "0"), day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${d.getHours() % 12 || 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}`; };
/** Why a newer copy than the one offered isn't there to be had, and why there is none at all (`look` in main/recovery.cjs). */
const OLDER = { now: "A newer copy can't be read right now, so this is the one before it. The newer one is kept and offered again next time.", later: "A newer copy was made by a later version of Armature, so this is the one before it. The newer one is kept.", damaged: "The newest copy can't be read any more, so this is the one before it." };
const NONE = {
	damaged: (one, n) => one ? `${n} is damaged and can't be restored.` : `${n} are damaged and can't be restored.`,
	now: (one, n) => one ? `${n} can't be read right now, maybe because another program is using it. It is kept and offered again next time.` : `${n} can't be read right now, maybe because another program is using them. They are kept and offered again next time.`,
	later: (one, n) => one ? `${n} was made by a later version of Armature. It is kept for that version.` : `${n} were made by a later version of Armature. They are kept for that version.`
};
const WHERE = { never: () => "It was never saved.", back: (l) => l.path, newer: (l) => `${l.path}\nThat file was saved later than this, so this opens as a new file beside it.`, gone: (l) => `${l.path}\nThat file is no longer there, so this opens as a new one.`, strange: (l) => `${l.path}\nThis opens as a new file.` };

/** What recordings take on the disk. */
const room = (n) => n < 1048576 ? "less than 1 MB" : n < 1073741824 ? `${Math.round(n / 1048576)} MB` : `${(n / 1073741824).toFixed(1)} GB`;
/** Which to restore and which to delete: a list of [number, restore]; null for Later. */
function choose(all, went) {
	const good = all.filter((l) => !l.why), bad = all.filter((l) => l.why === "damaged"), back = make("div", "modal"), box = make("div", "dialog"); box.dataset["dialog"] = "recovery"; box.append(make("h2", "", "Unsaved work was found"));
	if (good.length) box.append(make("div", "msg", `Armature closed before ${good.length === 1 ? "this was" : "these were"} saved. It kept ${good.length === 1 ? "a copy" : "copies"}.`));
	const rows = make("div", "left-list"), want = new Map(good.map((l) => [l.n, true])); box.append(rows);
	const gone = make("div", "hint"), go = make("button", "btn", ""), later = make("button", "btn", "Later"); go.dataset["recovery"] = "go"; later.dataset["recovery"] = "later"; gone.dataset["recovery"] = "gone"; gone.setAttribute("role", "status");
	const single = good.length === 1, files = (n) => `${n} ${n === 1 ? "File" : "Files"}`;
	const read = () => { const yes = [...want.values()].filter(Boolean).length, no = want.size - yes, names = good.filter((l) => !want.get(l.n)).map((l) => l.name); gone.textContent = no ? `Deleted for good: ${names.slice(0, 5).join(", ")}${no > 5 ? ` and ${no - 5} more` : ""}.` : ""; go.textContent = !want.size ? "Close" : single ? "Restore" : [yes && `Restore ${files(yes)}`, no && `Delete ${files(no)}`].filter(Boolean).join(", "); go.classList.toggle("danger", want.size > 0 && !yes); go.classList.toggle("primary", !want.size || yes > 0); };
	for (const l of good) {
		const row = make("div", "left-row"), says = make("div", "left-says"), seg = make("div", "seg"); row.dataset["left"] = String(l.n); seg.setAttribute("role", "group"); seg.setAttribute("aria-label", l.name);
		const where = make("div", "hint"); where.append(...WHERE[l.state](l).split(/(?<=[\\/])/).flatMap((x, i) => i ? [document.createElement("wbr"), x] : x)); // a long path breaks after a folder
		says.append(make("b", "", l.name), make("div", "hint", `${WORD[l.kind]}, ${day(l.time)}`), where); if (l.path) where.title = l.path; if (l.older) says.append(make("div", "hint", OLDER[l.older])); if (l.lacks) says.append(make("div", "hint", "It was saved, but not all of its sounds, models and pictures got beside it. Restore it and save it once more.")); if (l.takes) says.append(make("div", "hint", `With ${l.takes === 1 ? "a recorded take" : `${l.takes} recorded takes`}${l.alone && l.lacks ? "" : ` that ${l.takes === 1 ? "is" : "are"} not in it yet`} (${room(l.size)}).`));
		if (single) { // one file: its own two buttons do it, and the window has no third
			const away = make("button", "btn danger", "Delete"), two = make("div", "left-do"); away.dataset["recovery"] = "delete"; two.append(away, go); row.append(says, two); rows.append(row);
			away.addEventListener("click", async () => { if (await app.showMessage(`Delete the copy of ${l.name}?`, "It can't be brought back.", ["Delete", "Cancel"], 1) !== "Delete") return; want.set(l.n, false); go.click(); }); break;
		}
		const both = [["Restore", true], ["Delete", false]].map(([name, v]) => { const b = make("button", v ? "on" : "", name); b.type = "button"; b.setAttribute("aria-pressed", String(v)); b.addEventListener("click", () => { want.set(l.n, v); window.Look.choose(seg, b); both.forEach((x) => x.setAttribute("aria-pressed", String(x === b))); read(); }); return b; });
		seg.append(...both); row.append(says, seg); rows.append(row);
	}
	const more = good.length ? " more" : ""; for (const [why, say] of Object.entries(NONE)) { const n = all.filter((l) => l.why === why).length; if (n) box.append(make("div", box.childElementCount > 2 || good.length ? "hint" : "msg", say(n === 1, n === 1 ? `One${more} copy` : `${n}${more} copies`))); }
	if (went.length) box.append(make("div", "hint", `Together the copies took more than 1 GB, so the oldest you had left for later went: ${went.slice(0, 5).join(", ")}${went.length > 5 ? ` and ${went.length - 5} more` : ""}.`));
	if (!good.length && bad.length) box.append(make("div", "hint", bad.length === 1 ? "The damaged copy is deleted when you close this." : "The damaged copies are deleted when you close this."));
	if (good.length || bad.length < all.length) box.append(make("div", "hint", `Copies you leave for later are kept for at least 30 days.${good.some((l) => l.takes) ? " Recorded takes stay until you restore or delete them." : ""}`));
	const buttons = make("div", "row buttons"); if (single) buttons.append(later); else if (good.length) buttons.append(go, later); else buttons.append(go); later.dataset["leave"] = ""; if (good.length > 1) box.append(gone); box.append(buttons); back.append(box);
	return new Promise((resolve) => {
		const done = (v) => { back.remove(); resolve(v); };
		go.addEventListener("click", () => done([...want, ...bad.map((l) => [l.n, false])])); later.addEventListener("click", () => done(null));
		box.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") good.length ? done(null) : go.click(); });
		document.body.append(back); read(); go.focus(); void kept.shown().catch((x) => console.warn("recovery:", x.message));
	});
}

let gaps = 0, voices = 0, mute = 0, cracked = 0;
/** The recorded takes of a left-over, into this tab. False: they could not be had. The file is open all the same, so only that is said, and the recordings stay for the next start. */
async function speak(l, tab, copy = false) {
	try { const { left, lost, broken } = await takes.bring(l.n, tab, { copy }); voices += left; mute += lost; cracked += broken; return true; }
	catch (e) { await app.showMessage(`${l.name} is open, but without its recorded ${l.takes === 1 ? "take" : "takes"}`, `${e.message}\n\n${l.takes === 1 ? "It is" : "They are"} kept, and offered again at the next start.`); return false; }
}
/** The files whose work came back from a copy: they are open already, or something newer than they are is (session.js). */
const restored = [];
async function restore(l) {
	const got = await kept.take(l.n), read = (text, draw) => app.isSceneText(text) || draw ? app.parseScene(text, { trimPastEnd: true, draw }) : app.parse(text, { trimPastEnd: true }); gaps += got.lost; let r = got.text === null ? null : read(got.text, got.kind === "draw"), { path } = got;
	if (got.alone) { // only recorded takes: their file as it is, or a new one when that is gone or can't be opened
		if (!r?.ok) { r = read(got.bare, got.as === "draw"); path = null; } if (!r.ok) throw new Error(r.error); const tab = path && app.tabs.byPath(path) || app.tabs.open(r.doc, path, { dirty: got.lacks && path !== null }); if (path) restored.push(path); if (await speak(l, tab)) await kept.drop(l.n); return tab;
	}
	if (!r.ok) throw new Error(r.error); if (path && app.tabs.byPath(path)) path = null; const tab = app.tabs.open(r.doc, path, { dirty: true });
	// the old copy goes only when this run has its own
	const m = tabs.get(tab.id); while (busy) await new Promise((x) => freed.push(x)); busy = true; try { await copy(tab, m); } finally { free(); plan(); }
	if (l.path) restored.push(l.path); const all = !got.takes || await speak(l, tab, !m.doc); if (m.doc) await kept.drop(l.n, !all); return tab;
}
async function offer({ left: all, went }) {
	const v = await choose(all, went); if (!v) return; let first = null;
	for (const [n, yes] of v) {
		const l = all.find((x) => x.n === n); if (!yes) { await kept.drop(n); continue; }
		try { const t = await restore(l); first ??= t; } catch (e) { await app.showMessage(`Could not restore ${l.name}`, `${e.message}\n\nThe copy is kept, and offered again at the next start.`); }
	}
	if (first) { app.tabs.switchTo(first.id); const bad = [gaps && "a model or picture in it could not be found. Save it to keep the rest.", mute && "a recorded take was damaged on the disk and could not be brought back.", cracked && "part of a recorded take was damaged on the disk. It is silent there."].filter(Boolean); bad.length ? app.timeline.notice(`Restored, but ${bad.join(" Also, ")}`, 15000) : app.timeline.notice(voices ? `Restored. ${voices === 1 ? "The recorded take is" : "The recorded takes are"} in the Sound view, under Make, on the page Record.` : "Restored. Save it to keep it.", voices ? 15000 : 8000); }
}
const begun = (async () => {
	await app.viewport.firstFrame;
	let old; try { old = await kept.start(); started = true; } catch (e) { app.timeline.notice(`Armature can't keep safety copies: ${e.message}`, 15000); return; }
	watch(); if (old.left.length) await offer(old);
})();
export const recovery = { pieces, text, times, begun, restored, WHEN, started: () => started, now: () => [...tabs].map(([id, m]) => ({ id, copied: !busy && m.doc !== null && m.doc === isOpen(id)?.store.doc, size: m.size })) };
