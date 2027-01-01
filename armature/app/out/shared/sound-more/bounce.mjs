// Bouncing (docs/180-files.md): chosen clips, a track or a bus, worked out through their effects into one new sound. Pure: what is mixed is a document's sound made for it, so the engine that plays is the one that bounces.
import { LIMITS, RATE, endOf, make, voicesOf } from "../sound.mjs";
import { createMixer } from "../sound-engine.mjs";

/** What still rings after the end is kept: at most this long, until so much silence; what is quieter than QUIET counts as silence. */
const PIECE = 16384, TAIL = 30 * RATE, STILL = 3 * RATE, QUIET = 10 ** (-110 / 20), AHEAD = 256, DARK = "zDark", FREE = "zFree";
const own = (key) => key !== "volume" && key !== "pan", dark = () => make("track", { id: DARK, name: DARK, kind: "bus", volume: LIMITS.volume[0], mute: false });
/** A track's effects with what moves them, but without its fader: volume, pan, their lines, and what modulators do to them stay with the track. */
const bare = (t) => ({ ...t, volume: 0, pan: 0, mute: false, solo: false, out: null, sends: [], lines: Object.fromEntries(Object.entries(t.lines).filter(([k]) => own(k))), mods: t.mods.map((m) => ({ ...m, to: m.to.filter(([k]) => own(k)) })) });
/** Whether an effect or a modulator of a clip or a track goes by the sound of another track. */
export const listening = (r) => [...r.fx, ...r.mods].some((x) => typeof x.from === "string");
const heardBy = (r, name) => ({ ...r, fx: r.fx.map((x) => typeof x.from === "string" ? { ...x, from: name(x.from) } : x), mods: r.mods.map((x) => typeof x.from === "string" ? { ...x, from: name(x.from) } : x) });
/** The tracks and buses whose sound comes to this bus, by their way out or a send. */
export function into(s, bus) { const all = new Set([bus]); for (let n = -1; n !== all.size;) { n = all.size; for (const t of s.tracks) if (t.out !== null && all.has(t.out) || t.sends.some((x) => all.has(x.to))) all.add(t.id); } all.delete(bus); return all; }

/** When something in it listens to another track, that one plays along unheard, as it is in the document. */
function withUnheard(s, tracks, clips, master = null) {
	if (![...tracks, ...clips, ...master ? [master] : []].some(listening)) return { tracks, clips, master };
	const z = (id) => `z${id}`, solo = s.tracks.some((t) => t.solo && t.kind === "sound"), ghosts = s.tracks.map((t) => heardBy({ ...t, id: z(t.id), solo: false, mute: t.mute || solo && t.kind === "sound" && !t.solo, out: t.out === null ? DARK : z(t.out), sends: t.sends.map((x) => ({ ...x, to: z(x.to) })) }, z));
	return { tracks: [dark(), ...tracks.map((t) => heardBy(t, z)), ...ghosts], clips: [...clips.map((c) => heardBy(c, z)), ...s.clips.map((c) => heardBy({ ...c, id: z(c.id), track: z(c.track) }, z))], master: master && heardBy(master, z) };
}
/** The sound with these clips alone in it, heard through all they go through, the master too, whatever is muted or on solo. What something on that way listens to sounds as always, only unheard: a ducked clip is ducked here too. */
export function onlyClips(s, ids) { const own = new Set(ids); return { ...s, ...withUnheard(s, s.tracks.map((t) => ({ ...t, mute: false, solo: false })), s.clips.filter((c) => own.has(c.id)).map((c) => c.mute ? { ...c, mute: false } : c), s.master) }; }

/**
 * What to mix, and from where to where. `what`: { clips: ids, through: "clip" } only the clips' own effects; "track": also those of their one track, before its fader; "mix": all they go through up to the master; or { bus: id }: everything
 * that comes to a bus, through it and its fader. The master is never in it. Gives { sound, from, to, clips }, or { why }.
 */
export function planBounce(s, fps, what) {
	const by = new Map(s.tracks.map((t) => [t.id, t])); let clips, tracks, mine;
	if (what.bus) {
		const b = by.get(what.bus), ways = into(s, what.bus); if (b?.kind !== "bus") return { why: "That bus is not there any more." }; mine = s.clips.filter((c) => !c.mute && ways.has(c.track) && !by.get(c.track).mute); clips = s.clips; if (!mine.length) return { why: "Nothing is heard on this bus." };
		tracks = [dark(), ...s.tracks.map((t) => t === b ? { ...b, out: null, sends: [], mute: false, solo: false } : { ...t, solo: false, out: t.out ?? DARK })];
	} else {
		const ids = new Set(what.clips); clips = s.clips.filter((c) => ids.has(c.id)); if (!clips.length) return { why: "Choose a clip first." }; const used = new Set(clips.map((c) => c.track));
		if (what.through === "clip") { tracks = [make("track", { id: FREE, name: FREE })]; clips = clips.map((c) => ({ ...c, track: FREE, mute: false })); } else {
			clips = clips.map((c) => c.mute ? { ...c, mute: false } : c); if (what.through === "track") { if (used.size !== 1) return { why: "Those clips are on several tracks." }; tracks = [bare(by.get([...used][0]))]; } else tracks = s.tracks.filter((t) => t.kind === "bus" || used.has(t.id)).map((t) => ({ ...t, solo: false, mute: t.kind === "bus" && t.mute }));
		}
		mine = clips; ({ tracks, clips } = withUnheard(s, tracks, clips));
	}
	const sound = { ...s, tracks, clips, master: make("master", { limiter: false }) }; let from = Infinity, to = 0;
	for (const c of mine) { from = Math.min(from, c.at); to = Math.max(to, endOf(c)); if (c.vary !== null || c.pattern !== null) for (const v of voicesOf(sound, c, fps)) from = Math.min(from, Math.floor(v.start)); }
	return { sound, from: Math.max(0, from), to, clips: mine.map((c) => c.id) };
}

/** Mixes a plan. `audio(fileId)`: as for the engine. `step(0..1)`: now and then; what it gives is waited for, and false stops (then null is given). Gives { channels: [left, right], from }, the tail
 * with it, the silence at its end cut off. Some effects ring a few samples ahead of a hit: when they do, the sound begins that much earlier. */
export async function renderBounce({ sound, from, to }, { fps, audio, step = null }) {
	const m = createMixer({ sound, fps, audio, until: to }), pieces = [], ahead = Math.min(from, AHEAD), n = to - from + ahead; let size = 0, last = 0, still = 0; m.seek(from - ahead);
	for (let i = 0; i < n || i < n + TAIL && still < STILL;) {
		const k = i < n ? Math.min(PIECE, n - i) : PIECE, r = m.render(k), L = r.left.slice(), R = r.right.slice(); let q = k; while (q > 0 && Math.abs(L[q - 1]) < QUIET && Math.abs(R[q - 1]) < QUIET) q--;
		pieces.push([L, R]); if (q) { last = size + q; still = k - q; } else still += k; size += k; i += k; if (step && await step(Math.min(1, i / n)) === false) return null;
	}
	let skip = 0; if (pieces.length) { const [L, R] = pieces[0]; while (skip < ahead && Math.abs(L[skip]) < QUIET && Math.abs(R[skip]) < QUIET) skip++; }
	const out = [new Float32Array(last), new Float32Array(last)]; let at = 0; for (const [L, R] of pieces) { if (at >= last) break; const k = Math.min(L.length, last - at); out[0].set(k < L.length ? L.subarray(0, k) : L, at); out[1].set(k < R.length ? R.subarray(0, k) : R, at); at += k; } return { channels: out.map((c) => c.subarray(Math.min(skip, last))), from: from - ahead + skip };
}
/** One channel when both are the same. */
export const narrow = ([L, R]) => { for (let i = 0; i < L.length; i++) if (L[i] !== R[i]) return [L, R]; return [L]; };
