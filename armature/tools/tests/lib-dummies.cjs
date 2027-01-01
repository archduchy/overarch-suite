// Stand-ins for the features of 1.2.0, for tests only: a switch row that unlinks ("links"), two effects with a row of their own, an anchor, the mark of a key. As plain as can be: they prove that
// shared/base.mjs asks every part at every place, not how the real ones work. bare() takes the real ones out, start() puts these in their place, stop() takes these out, back() brings the real ones back. One function that stands alone, so a test can also run it in the page: `(${dummies})(base)`.
function dummies(base) {
	const own = (o, k) => o !== undefined && Object.hasOwn(o, k), val = (doc, id, t) => base.after(doc, id, t, 0), SIX = ["Root", "Neck", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"], calls = {}, told = (n) => { calls[n] = (calls[n] ?? 0) + 1; };
	const without = (o, rows) => { const n = Object.fromEntries(Object.entries(o).filter(([k]) => !rows.includes(k))); return Object.keys(n).length ? n : undefined; }, set = (doc, f, v) => { const { [f]: _, ...d } = doc; return v === undefined ? d : { ...d, [f]: v }; };
	const other = (r) => /^(Right|Left)(Shoulder|Hip)$/.test(r) ? r.startsWith("Right") ? `Left${r.slice(5)}` : `Right${r.slice(4)}` : null, first = (doc, id, v) => id in doc.statics || doc.tracks[id]?.length ? doc : { ...doc, statics: { ...doc.statics, [id]: v } };
	/** What a part with an entry per row does when layers and keys go, come or are copied. rowsOf(doc, row): its rows there with their first values. */
	const common = (field, rowsOf) => ({
		out: (v) => Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)),
		removed(doc, rows) { told("removed"); const gone = rows.flatMap((r) => Object.keys(rowsOf(doc, r))), cut = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !gone.includes(k))); return { ...set(doc, field, without(doc[field], rows)), tracks: cut(doc.tracks), statics: cut(doc.statics) }; },
		duplicated(doc, map) { told("duplicated"); const add = Object.entries(map).filter(([a]) => own(doc[field], a)); return add.length ? { ...doc, [field]: { ...doc[field], ...Object.fromEntries(add.map(([a, b]) => [b, structuredClone(doc[field][a])])) } } : doc; },
		carried(doc, refs) { told("carried"); const rows = [...new Set(refs.map((r) => r.id.split(".")[0]))].filter((r) => own(doc[field], r) && refs.some((x) => own(rowsOf(doc, r), x.id))); return rows.length ? Object.fromEntries(rows.map((r) => [r, doc[field][r]])) : undefined; },
		pasted(doc, data, target) { told("pasted"); for (const [r, v] of Object.entries(data)) { const to = target(`${r}.rotation.pitch`)?.split(".")[0]; if (!to || own(doc[field], to)) continue; doc = { ...doc, [field]: { ...doc[field], [to]: v } }; for (const [id, n] of Object.entries(rowsOf(doc, to))) doc = first(doc, id, n); } return doc; },
		mirrored(data, swap) { told("mirrored"); return Object.fromEntries(Object.entries(data).map(([r, v]) => [other(r) ?? r, v])); },
		otherSide(doc, a, b, info) { told("otherSide"); if (!own(info.before[field], a) || !info.keyed) return doc; doc = { ...doc, [field]: { ...doc[field], [b]: info.before[field][a] } }; for (const [id, n] of Object.entries(rowsOf(doc, b))) doc = first(doc, id, n); return doc; },
		looped(doc, info) { told("looped"); return doc; }, settle(doc, was, how) { told("settle"); return doc; }
	});
	const cached = (make) => { const by = new WeakMap(); return (v, defs) => { let m = by.get(v); if (!m) by.set(v, m = new WeakMap()); let l = m.get(defs); if (!l) m.set(defs, l = make(v, defs)); return l; }; };
	const linkDefs = cached((v, defs) => defs.map((l) => own(v, l.id) ? { ...l, props: [...l.props, { id: "linked", label: "Linked", channels: [] }] } : l)), linkRow = (doc, r) => ({ [`${r}.linked`]: 1 });
	const links = {
		name: "links", field: "links", isId: (id) => id.endsWith(".linked"), defs: (doc, defs) => doc.links === undefined ? defs : linkDefs(doc.links, defs), has: (doc, id) => id.endsWith(".linked") && own(doc.links, id.slice(0, -7)),
		rule: () => ({ hold: true, graph: false, label: "Linked", on: [0, 1], field: { step: 1, decimals: 0, suffix: "", min: 0, max: 1 }, rest: 1 }),
		parse(raw, { fail, scene }) { if (scene) fail("links: only a character has them"); for (const k of Object.keys(raw)) if (!SIX.includes(k)) fail(`links names ${k}, which can't be unlinked`); return raw; },
		filled(v, tracks, statics) { for (const r of Object.keys(v)) if (!tracks[`${r}.linked`]?.length && !(`${r}.linked` in statics)) statics = { ...statics, [`${r}.linked`]: 1 }; return statics; },
		check(doc, fail) { told("check"); for (const [id, l] of Object.entries(doc.tracks)) if (id.endsWith(".linked")) l.forEach((k, i) => { if (k.inInterp !== "hold" || k.outInterp !== "hold") fail(`tracks.${id}[${i}] must be a Hold key`); }); },
		/** Unlinked since the last key with 0: the part stays where the torso was then. */
		hangs(doc, t, h) { let out = null; for (const r of SIX) if (r !== "Root" && own(doc.links, r) && val(doc, `${r}.linked`, t) === 0) { const k = (doc.tracks[`${r}.linked`] ?? []).filter((x) => x.t <= t + 1e-9); let at = k.length ? k[k.length - 1].t : 0; for (let i = k.length - 1; i >= 0 && k[i].v === 0; i--) at = k[i].t; (out ??= {})[r] = h.torsoAt(at); } return out; },
		moves: (doc, row) => row !== "Root" && own(doc.links, row) ? { keys: [...(doc.tracks[`${row}.linked`] ?? []).map((k) => k.t), ...Object.entries(doc.tracks).filter(([id]) => /^(Root|Body)\./.test(id)).flatMap(([, l]) => l.map((k) => k.t))], jumps: [] } : null,
		lost: (doc) => doc.links ? ["A sentence of the stand-in."] : [], ...common("links", linkRow)
	};
	const FX = /\.fx[1-9]\d{0,4}[A-Z][A-Za-z]{0,30}$/, fxRow = (doc, r) => Object.fromEntries((doc.effects?.[r] ?? []).filter((e) => e.id).map((e) => [`${r}.${e.id}Amount`, 1])), fxDefs = cached((v, defs) => defs.map((l) => own(v, l.id) ? { ...l, props: [...l.props, ...v[l.id].filter((e) => e.id).map((e) => ({ id: `${e.id}Amount`, label: `${e.kind} Amount`, channels: [] }))] } : l));
	const effects = {
		name: "effects", field: "effects", isId: (id) => FX.test(id), defs: (doc, defs) => doc.effects === undefined ? defs : fxDefs(doc.effects, defs), has: (doc, id) => FX.test(id) && own(fxRow(doc, id.split(".")[0]), id),
		rule: () => ({ label: "Amount", field: { step: .01, decimals: 2, suffix: "", min: 0, max: 100 }, rest: 1 }),
		parse(raw, { defs, fail }) { for (const k of Object.keys(raw)) if (!defs.some((l) => l.id === k)) fail(`effects names ${k}, which is not in this file`); return raw; },
		filled(v, tracks, statics) { for (const r of Object.keys(v)) for (const [id, n] of Object.entries(fxRow({ effects: v }, r))) if (!tracks[id]?.length && !(id in statics)) statics = { ...statics, [id]: n }; return statics; }, ...common("effects", fxRow)
	};
	const anchor = { name: "anchor", offset: (doc, l) => { told("offset"); return l.anchor ?? null; } };
	/** A made-up rule: the speed of a marked key is its number. */
	const auto = { name: "auto", edited(before, after) { told("edited"); let tracks = null; for (const [id, l] of Object.entries(after.tracks)) if (l !== before.tracks[id] && l.some((k) => k.auto && k.inEase.speed !== k.v)) (tracks ??= { ...after.tracks })[id] = l.map((k) => k.auto ? { ...k, inEase: { ...k.inEase, speed: k.v }, outEase: { ...k.outEase, speed: k.v } } : k); return tracks ? { ...after, tracks } : after; } };
	const kinds = { up: { value: (f, x, id, t) => x.spot(id)?.group === "rotation" && x.spot(id).axis === 0 ? f(t) + 10 * t * x.at("amount", t) : f(t), times: (x, from, to) => ({ keys: [(from + to) / 2], jumps: [] }) }, late: { value: (f, x, id, t) => f(t - .25 * x.at("amount", t)), rests: true } };
	const op = { check: (raw, { refuse, only }) => { only(raw, "unlink", ["op", "layer"]); if (!SIX.includes(raw.layer)) refuse(`there is no part ${raw.layer}`); return raw; }, apply: (doc, o) => first({ ...doc, links: { ...doc.links, [o.layer]: { after: 10 } } }, `${o.layer}.linked`, 0), text: (doc, o) => JSON.stringify([doc.links?.[o.layer], doc.statics[`${o.layer}.linked`]]), summary: (doc) => doc.links ? { links: doc.links } : {} };
	// Claude's real ops for these features stay, but say nothing about a document while the stand-ins are there: its links and effects are the stand-ins' own
	const SAYS = ["link", "anchor", "addEffect", "setEffect", "moveEffect", "removeEffect", "copyEffects", "applyPreset", "effectsToKeys"];
	return { calls, all: [links, effects, anchor, auto], links, effects, anchor, auto, kinds, op, real: [], quieted: [], bare() { for (const n of SAYS) { const o = base.opOf(n); if (o?.summary || o?.sampled) { this.quieted.push([n, o]); base.op(n, { ...o, summary: undefined, sampled: undefined }); } } for (const n of ["links", "effects", "anchor", "auto", "sound", "camera"]) { const p = base.part(n); if (p) { this.real.push(p); base.drop(n); } } }, start() { this.bare(); for (const p of [links, effects, anchor, auto]) base.use(p); for (const [n, k] of Object.entries(kinds)) base.kind(n, k); base.op("unlink", op); }, stop() { for (const p of [links, effects, anchor, auto]) base.drop(p.name); }, back() { for (const p of this.real.splice(0)) base.use(p); for (const [n, o] of this.quieted.splice(0)) base.op(n, o); } };
}
module.exports = dummies;
