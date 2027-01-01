// Stand-ins for the edits of routing and lines (area `edits`, shared/sound-edit.mjs), for the tests of the window part only: used where the app has none yet. Self-contained, because the window test sends it into the page as text.
module.exports = function stand({ edits, sound: S, fx: F }) {
	if (edits.addMod) return edits;
	const { soundOf, withSound, wrongIn, lineAt, LIMITS } = S, { FX, MODS, newFx, newMod, paramOf } = F, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
	const put = (doc, sound, more) => { const why = wrongIn(sound); return why ? { doc, note: why } : { doc: withSound(doc, sound), ...more }; }, free = (l, c) => { let n = 1; while (l.some((x) => x.id === `${c}${n}`)) n++; return `${c}${n}`; };
	const on = (doc, t, fn, more) => { const s = soundOf(doc), ids = t.clip ? [t.clip].flat() : null; return put(doc, t.master ? { ...s, master: { ...s.master, ...fn(s.master) } } : t.track ? { ...s, tracks: s.tracks.map((x) => x.id === t.track ? { ...x, ...fn(x) } : x) } : { ...s, clips: s.clips.map((x) => ids.includes(x.id) ? { ...x, ...fn(x) } : x) }, more); };
	const range = (r, key) => { if (LIMITS[key]) return LIMITS[key]; const p = paramOf(r.fx, r.mods, key); return [p[2], p[3]]; }, withLine = (r, key, l) => { const { [key]: _, ...rest } = r.lines; return { lines: l?.length ? { ...rest, [key]: l } : rest }; };
	const own = {
		setLine: (d, t, key, l) => on(d, t, (r) => withLine(r, key, l)),
		addPoint(d, t, key, at, value, shape) {
			let index; const r = on(d, t, (r) => { const l = [...r.lines[key] ?? []], n = Math.round(at), i = l.findLastIndex((p) => p[0] <= n), [a, b] = range(r, key), [id, k] = key.split("."), set = k ? [...r.fx, ...r.mods].find((x) => x.id === id)[k] : 0, p = [n, clamp(value ?? lineAt(l, n) ?? set, a, b), shape ?? l[i]?.[2] ?? "line"]; if (l[i]?.[0] === n) l[index = i] = p; else l.splice(index = i + 1, 0, p); return withLine(r, key, l); }); return { ...r, index };
		},
		movePoint: (d, t, key, i, { at, value, shape }) => on(d, t, (r) => { const l = r.lines[key], [a, b] = range(r, key); return withLine(r, key, l.map((p, n) => n !== i ? p : [at === undefined ? p[0] : clamp(Math.round(at), (l[i - 1]?.[0] ?? -1e9) + 1, (l[i + 1]?.[0] ?? 1e12) - 1), value === undefined ? p[1] : clamp(value, a, b), shape ?? p[2]])); }),
		removePoint: (d, t, key, i) => on(d, t, (r) => withLine(r, key, r.lines[key].filter((_, n) => n !== i))),
		addMod(d, t, kind) { let id; const r = on(d, t, (r) => { id = free(r.mods, "m"); return { mods: [...r.mods, newMod(id, kind)] }; }); return { ...r, mod: id }; },
		setMod: (d, t, id, v) => on(d, t, (r) => ({ mods: r.mods.map((m) => m.id === id ? { ...m, ...v } : m) })),
		removeMod: (d, t, id) => on(d, t, (r) => ({ mods: r.mods.filter((m) => m.id !== id).map((m) => ({ ...m, to: m.to.filter((x) => !x[0].startsWith(`${id}.`)) })), lines: Object.fromEntries(Object.entries(r.lines).filter(([k]) => !k.startsWith(`${id}.`))) })),
		setTarget: (d, t, id, key, n) => on(d, t, (r) => ({ mods: r.mods.map((m) => m.id !== id ? m : { ...m, to: n === null ? m.to.filter((x) => x[0] !== key) : m.to.some((x) => x[0] === key) ? m.to.map((x) => x[0] === key ? [key, n] : x) : [...m.to, [key, n]] }) })),
		setListen: (d, t, id, from) => on(d, t, (r) => ({ fx: r.fx.map((x) => x.id === id ? { ...x, from } : x), mods: r.mods.map((x) => x.id === id ? { ...x, from } : x) })),
		setSend: (d, id, { to, ...v }) => on(d, { track: id }, (r) => ({ sends: r.sends.some((x) => x.to === to) ? r.sends.map((x) => x.to === to ? { ...x, ...v } : x) : [...r.sends, { to, volume: 0, before: false, ...v }] })),
		removeSend: (d, id, to) => on(d, { track: id }, (r) => ({ sends: r.sends.filter((x) => x.to !== to) })),
		addReturn(d, { kind, tracks }) { const a = edits.addTrack(d, { kind: "bus", name: FX[kind].name }); let r = on(a.doc, { track: a.track }, () => ({ fx: [{ ...newFx("x1", kind), mix: 100 }] })); for (const id of tracks) r = own.setSend(r.doc, id, { to: a.track }); return { ...r, track: a.track }; },
		duck(d, { target, by, amount }) { let id; const r = on(d, { track: target }, (r) => { id = free(r.fx, "x"); return { fx: [...r.fx, { ...newFx(id, "comp"), threshold: -3 * amount, from: by }] }; }); return { ...r, fx: id }; },
		groupTracks(d, ids) { const a = edits.addTrack(d, { kind: "bus" }); let r = a; for (const id of ids) r = edits.setTrack(r.doc, id, { out: a.track }); return { ...r, track: a.track }; }
	};
	return { ...edits, ...own };
};
