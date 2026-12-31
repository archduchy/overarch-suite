// 1.2.0: the kinds of keys and Auto Bezier's eases alone, without the window (app/out/shared/auto-bezier.mjs). The numbers of After Effects: docs/120-keys.md.
const J = JSON.stringify;
module.exports = async (h) => {
	const A = await import(require("node:url").pathToFileURL(h.path.join(process.env.R6T_APP, "out/shared/auto-bezier.mjs")).href), { check } = h;
	const E = (speed = 0, influence = 33.33) => ({ speed, influence }), K = (t, v, o = {}) => ({ t, v, inInterp: "linear", outInterp: "linear", inEase: E(), outEase: E(), continuous: true, ...o }), all = (tr) => tr.map((_, i) => i), SIXTH = { across: A.SPREAD }; // what an ease set now says of a straight side across from it (one-side-math.cjs)
	const eases = (tr) => tr.map((k) => [k.inEase.speed, k.outEase.speed].map((v) => Number(v.toFixed(6)))), near = (a, b) => J(a) === J(b);
	const doc = (tr) => ({ tracks: { a: tr } }), after = (was, tr) => A.autoBezier.edited(doc(was), doc(tr)).tracks.a, frozen = (x) => { Object.values(x).forEach((v) => v && typeof v === "object" && frozen(v)); return Object.freeze(x); };
	const line = frozen([K(0, 0), K(1, 10), K(4, 100), K(5, 20)]), auto = frozen(A.toAuto(line, all(line)));
	check("the speeds After Effects gives (uneven neighbours, both ends)", near(eases(auto), [[10, 10], [25, 25], [2.5, 2.5], [-80, -80]]), eases(auto));
	check("a sixth of the way on both sides, both bezier, continuous, marked last", auto.every((k) => k.inEase.influence === A.SPREAD && k.outEase.influence === A.SPREAD && k.inInterp === "bezier" && k.outInterp === "bezier" && k.continuous && k.auto === true && Object.keys(k).at(-1) === "auto"));
	check("a turning point goes with its neighbours, as in After Effects", near(eases(A.toAuto([K(0, 0), K(2, 50), K(3, 20)], [1]))[1], [6.666667, 6.666667]));
	check("a key alone stands still", near(eases(A.toAuto([K(1, 5)], [0])), [[0, 0]]));
	// kinds
	const kinds = (tr) => tr.map((_, i) => A.kindOf(tr, i)), cut = A.setKind(line, [1], "hold");
	check("every kind is told apart", near(kinds(line), Array(4).fill("linear")) && near(kinds(auto), Array(4).fill("auto")) && A.kindOf(cut, 1) === "hold");
	for (const kind of ["linear", "bezier", "continuous", "auto", "hold"]) for (const from of ["linear", "bezier", "continuous", "auto", "hold"]) { const a = frozen(A.setKind(line, all(line), from)), b = A.setKind(a, [1, 2], kind); check(`${from} to ${kind}`, A.kindOf(b, 1) === kind && A.kindOf(b, 2) === kind && (kind === "linear" && from !== "linear" && from !== "hold" ? near([b[0], b[3]], [{ ...a[0], outEase: { ...a[0].outEase, ...SIXTH } }, { ...a[3], inEase: { ...a[3].inEase, ...SIXTH } }]) : b[0] === a[0] && b[3] === a[3]), [kinds(b), b[0], b[3]]); check(`${from} to ${kind}, again: nothing more`, near(A.setKind(b, [1, 2], kind), b)); }
	const half = frozen([K(0, 0), K(1, 10, { inInterp: "bezier" }), K(4, 100)]); check("one side eased, the other straight: no name fits", A.kindOf(half, 1) === null && A.sharedKind({ a: half }, [{ id: "a", t: 1 }]) === null);
	check("the side at an end doesn't count", A.kindOf([K(0, 0, { outInterp: "bezier", continuous: false }), K(1, 5)], 0) === "bezier");
	check("mixed keys share no kind, equal ones do", A.sharedKind({ a: half }, [{ id: "a", t: 0 }, { id: "a", t: 1 }]) === null && A.sharedKind({ a: half }, [{ id: "a", t: 0 }, { id: "a", t: 4 }]) === "linear" && A.sharedKind({}, [{ id: "Weapon.hand", t: 0 }]) === null);
	const b = A.setKind(half, [1], "bezier")[1]; check("to Bezier: the eased side stays, the straight one gets the speed it has", near([b.inEase, b.outEase, b.continuous], [E(0), { ...E(30), ...SIXTH }, false]), b);
	const c = A.setKind(line, [1], "continuous")[1]; check("to Continuous: one speed, the slope past the key", near([c.inEase, c.outEase, c.continuous], [{ ...E(25), ...SIXTH }, { ...E(25), ...SIXTH }, true]), c);
	const m = A.setKind([K(0, 0), K(1, 10, { inInterp: "bezier", outInterp: "bezier", inEase: E(4, 50), outEase: E(8, 20), continuous: false }), K(4, 100)], [1], "continuous")[1]; check("two eased sides meet in the middle and keep how far they reach", near([m.inEase, m.outEase], [{ ...E(6, 50), ...SIXTH }, { ...E(6, 20), ...SIXTH }]), m);
	check("Linear takes the mark off", !("auto" in A.toLinear(auto, [1])[1]) && near(A.toLinear(auto, [1])[2], { ...auto[2], inEase: { ...auto[2].inEase, ...SIXTH } }));
	const flip = A.flipHold(auto, [1, 2]); check("Hold and back is Auto Bezier", flip[1].outInterp === "hold" && !("auto" in flip[1]) && near(A.flipHold(flip, [1, 2]), auto) && A.kindOf(A.flipHold(cut, [1, 2]), 1) === "auto" && A.kindOf(A.flipHold(cut, [1, 2]), 2) === "hold");
	check("Ctrl+click: linear to auto, all else to linear", A.clicked({ a: line }, [{ id: "a", t: 1 }]) === "auto" && A.clicked({ a: auto }, [{ id: "a", t: 1 }]) === "linear" && A.clicked({ a: cut }, [{ id: "a", t: 1 }]) === "linear" && A.clicked({ a: half }, [{ id: "a", t: 0 }, { id: "a", t: 1 }]) === "linear");
	// after edits
	const v = (tr, i, o) => frozen(tr.map((k, n) => n === i ? { ...k, ...o } : k)), renewed = (tr) => near(tr, A.toAuto(tr, all(tr)));
	check("a value beside it changed", renewed(after(auto, v(auto, 2, { v: 40 }))) && eases(after(auto, v(auto, 2, { v: 40 })))[1][0] === 10);
	check("moved in time", renewed(after(auto, v(auto, 1, { t: 2 })))); check("a neighbour deleted", renewed(after(auto, frozen(auto.filter((_, i) => i !== 2)))));
	const fresh = after(auto, frozen([auto[0], K(.5, 3), ...auto.slice(1)])); check("a new key beside it: the auto ones follow, the new one stays linear", A.kindOf(fresh, 1) === "linear" && [0, 2, 3, 4].every((i) => A.isAuto(fresh[i])) && eases(fresh)[2][0] === Number((97 / 3.5).toFixed(6)), eases(fresh));
	const byHand = (k, o) => ({ ...A.ordinary(k), ...o }), pulled = frozen(auto.map((k, i) => i === 1 ? byHand(k, { outEase: E(3, 50), continuous: false }) : k)), done = after(auto, pulled); check("one eased by hand without the mark stays as it is, its neighbours stay auto", done[1] === pulled[1] && A.isAuto(done[0]) && A.isAuto(done[2]));
	check("ordinary() takes the mark off and nothing else", !("auto" in A.ordinary(auto[1])) && J({ ...A.ordinary(auto[1]), auto: true }) === J(auto[1]) && A.ordinary(line[0]) === line[0]);
	check("a mark with other eases is put right", renewed(after(auto, v(auto, 1, { inEase: E(9), outEase: E(9) }))));
	// curves kept over a changed value: the auto keys as they were, a straight neighbour stays straight, an eased one eased
	const mixed = frozen([K(0, 0), auto[1], K(5, 3), K(6, 9)]), bent = mixed.map((k, i) => i === 3 ? k : { ...k, inInterp: "bezier", outInterp: "bezier", inEase: E(7, 40), outEase: E(7, 40), continuous: false }), held = A.keptBeside(mixed, bent);
	check("kept curves: auto keys stay, and no straight side beside one is bent", held[1] === mixed[1] && held[0].outInterp === "linear" && held[2].inInterp === "linear" && held[2].outInterp === "bezier" && held[3] === mixed[3], held); check("without an auto key kept curves are left alone", A.keptBeside(line, bent) === bent && A.keptBeside(mixed, mixed) === mixed);
	check("one side made straight or held: ordinary", !("auto" in after(auto, v(auto, 1, { outInterp: "hold" }))[1]) && !("auto" in after(auto, v(auto, 1, { inInterp: "linear" }))[1]));
	const same = doc(auto); check("nothing to do gives the very same document", A.autoBezier.edited(same, same) === same && ((d) => A.autoBezier.edited(same, d) === d)(doc([...auto])) && ((d) => A.autoBezier.edited(doc(line), d) === d)(doc([...line])));
	for (const [name, tr] of [["value", v(auto, 2, { v: 40 })], ["hand", pulled], ["hold", v(auto, 1, { outInterp: "hold" })]]) { const x = doc(auto), once = A.autoBezier.edited(x, doc(tr)); check(`twice is as once (${name})`, A.autoBezier.edited(x, once) === once); }
	check("odd numbers don't break it", [[K(0, 0), K(1e-12, 5)], [K(0, -1e300), K(1, 1e300)]].every((tr) => A.toAuto(tr, [0, 1]).every((k) => Number.isFinite(k.inEase.speed))) && A.autoBezier.edited({ tracks: {} }, { tracks: { constructor: auto } }).tracks.constructor === auto);
};
