// the numbers behind dragging a limb (shared/pull.mjs), over many small steps: no jump anywhere, bones keep their lengths, and a model's bones of any
// turn, size and mirroring end where they should. Whether something jumps: with four times as many steps the largest turn in one step must become much smaller.
// Part 1: the limb by itself, and which bones bend; 2 and 3: bones whose sizes differ along x, y and z, so that they shear.
module.exports = async (h, part) => {
	const dir = h.path.resolve(__dirname, "../../app/out/shared"), P = require(h.path.join(dir, "pull.mjs")), K = require(h.path.join(dir, "kinds.mjs")), { sub, len, add, mul, unit, spin, by, turn } = P.math;
	let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, some = (s) => [0, 0, 0].map(() => (rnd() * 2 - 1) * s), ang = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.reduce((s, v, i) => s + v * b[i], 0)))), breathe = () => h.nap(0);
	const place = (pts, t) => { const p = [pts[0]]; t.forEach((q, i) => p.push(add(p[i], spin(q, sub(pts[i + 1], pts[i]))))); return p; }, whole = (pts) => pts.slice(1).reduce((s, p, i) => s + len(sub(p, pts[i])), 0);
	const chains = {
		"an R6 limb": [[0, 0, 0], [0, -1.5, 0]], "a straight arm": [[0, 0, 0], [0, -1, 0], [0, -2, 0]], "a bent arm": [[0, 0, 0], [.3, -1, .2], [0, -1.8, 0]], "two unlike bones": [[0, 0, 0], [0, -1.3, .1], [0, -2, 0]], "a folded arm": [[0, 0, 0], [0, -1, 0], [0, -.3, 0]],
		"four straight bones": [[0, 0, 0], [0, -1, 0], [0, -2, 0], [0, -3, 0], [0, -4, 0]], "five bent bones": [[0, 0, 0], [.2, -1, 0], [0, -2, .3], [.1, -2.8, 0], [0, -3.5, .2], [0, -4, 0]], "a zigzag": [[0, 0, 0], [.5, -1, 0], [-.5, -2, 0], [.4, -3, 0], [0, -4, 0]],
		"a closed ring": [[0, 0, 0], [1, 0, 0], [1, -1, 0], [0, -1, 0], [0, 0, 0]], "a hundred bones": Array.from({ length: 101 }, (_, i) => [0, -i * .1, 0])
	};
	const along = (...a) => (t) => { const k = t * (a.length - 1), i = Math.min(a.length - 2, Math.floor(k)); return add(a[i], sub(a[i + 1], a[i]), k - i); };
	const paths = (pts) => {
		const R = whole(pts), e = pts.at(-1), o = pts[0], u = unit(sub(e, o)) ?? [0, -1, 0], then = (at, k, f) => (t) => t < k ? add(e, sub(at, e), t / k) : f(t - k), round = 2 * Math.PI / .8, out = {
			"through the joint": along(e, add(o, u, -1.5 * R)), "just past the joint": along(e, add(add(o, u, -1.5 * R), [.004 * R, 0, .002 * R])), "from side to side": along(e, [R, 0, 0], [-R, 1e-3 * R, 0]), "straight out of reach": along(e, add(o, u, 3 * R)), "onto the joint and back": along(e, o, e),
			"round it out of reach": then([0, -2 * R, 0], .2, (t) => [Math.sin(t * round) * 2 * R, -Math.cos(t * round) * 2 * R, 0]), "round it within reach": then([0, -.7 * R, 0], .2, (t) => [0, -Math.cos(t * round) * .7 * R, Math.sin(t * round) * .7 * R]),
			"about the joint, very close": then([.05 * R, 0, 0], .3, (t) => [.05 * R * Math.cos(t * 30), .05 * R * Math.sin(t * 20), .03 * R * Math.sin(t * 11)])
		};
		for (let i = 0; i < 6; i++) out[`any way ${i + 1}`] = along(e, some(R), some(R), some(1.3 * R), some(.2 * R), some(R));
		return out;
	};
	if (part === 1) for (const [name, pts] of Object.entries(chains)) {
		const R = whole(pts), big = pts.length > 50, bad = []; let fastest = 0, where = "", stretch = 0;
		for (const [path, f] of Object.entries(paths(pts))) {
			const run = (n) => {
				const p = P.pulling(pts, [0, 0, 1], [0, 0, 1]); let was = null, most = 0, step = 0, prev = f(0);
				for (let i = 0; i <= n; i++) { const t = f(i / n), r = p.to(t); step = Math.max(step, len(sub(t, prev))); prev = t; if (was) for (let k = 0; k < was.length; k++) { const a = ang(r.turns[k], was[k]); if (!(a <= most)) most = a; } was = r.turns; stretch = Math.max(stretch, len(sub(place(pts, was).at(-1), r.end)) / R); }
				return { most, rate: most / (step / R) };
			};
			const n = big ? 400 : 1500, a = run(n), b = run(4 * n); await breathe();
			if (!(b.most < .6 * a.most) && a.most > 1e-6 || !Number.isFinite(b.most)) bad.push([path, a.most, b.most]); if (b.rate > fastest) { fastest = b.rate; where = path; }
		}
		h.check(`${name}: no jump on any of 14 ways`, bad.length === 0, bad); h.check(`${name}: turns at most 22 rad for each length of the limb the pointer moves, ends where it says`, fastest < 22 && stretch < 1e-6, { fastest, where, stretch });
	}
	// the way there doesn't matter: a target reached by a detour gives the pose of going straight there
	if (part === 1) for (const [name, pts] of Object.entries(chains)) { if (name === "a closed ring") continue; const R = whole(pts); let most = 0; for (let k = 0; k < 8; k++) { const to = add(pts[0], unit(some(1)), R * (.4 + .5 * rnd())), a = P.pulling(pts, [0, 0, 1], [0, 0, 1]), b = P.pulling(pts, [0, 0, 1], [0, 0, 1]), f = along(pts.at(-1), add(pts[0], unit(some(1)), R * .8), add(pts[0], unit(some(1)), R * .8), to), away = unit(sub(pts.at(-1), pts[0])), far = P.math.dot(away, unit(sub(to, pts[0]))); if (far < -.6) continue; let r; for (let i = 0; i <= 400; i++) r = a.to(f(i / 400)); const s = b.once(to); r.turns.forEach((q, i) => most = Math.max(most, ang(q, s.turns[i]))); } h.check(`${name}: a detour ends in the pose of the straight way`, most < 1e-3, most); await breathe(); }

	// bones of a model: any turns at rest and now, slides, sizes the same or not along x, y and z, mirrored; worked out here once more from the bones' own turns
	const matrix = ([w, x, y, z]) => [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], quat = (r) => { const q = [1 + r[0] + r[4] + r[8], r[7] - r[5], r[2] - r[6], r[3] - r[1]]; const n = Math.hypot(...q); return n > .1 ? q.map((v) => v / n) : other(r); };
	const other = (r) => { let best = null, least = 9; for (const a of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) { const t = turn(a, 2), m = mulR(matrix(t), r), tr = m[0] + m[4] + m[8]; if (-tr < least) { least = -tr; best = [t, m]; } } const q = [1 + best[1][0] + best[1][4] + best[1][8], best[1][7] - best[1][5], best[1][2] - best[1][6], best[1][3] - best[1][1]], n = Math.hypot(...q); return by(P.math.back(best[0]), q.map((v) => v / n)); };
	const mulR = (a, b) => { const r = []; for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) r.push(a[i] * b[j] + a[i + 1] * b[j + 3] + a[i + 2] * b[j + 6]); return r; }, on = (c, p) => [0, 1, 2].map((i) => c.p[i] + c.r[3 * i] * p[0] + c.r[3 * i + 1] * p[1] + c.r[3 * i + 2] * p[2]), times = (a, b) => ({ p: on(a, b.p), r: mulR(a.r, b.r) }), any = () => turn(unit(some(1)), rnd() * 3), sized = (q, s) => matrix(q).map((v, i) => v * s[i % 3]);
	const kinds = { "sizes all the same": () => { const s = .5 + rnd(); return [s, s, s]; }, "mirrored": (i) => { const s = .7 + .6 * rnd(); return [i === 1 ? -s : s, s, s]; }, "sizes that differ along x, y and z": (i) => i === 0 ? [1.3, .8, 1] : [1, 1, 1], "sizes that differ on every bone": () => [1.3, 1, 1] };
	/** The nearest to `to` that the end of the limb gets anywhere, looked for without the correction: all over first, then ever closer round the best. */
	let own = 77; const dice = (s) => [0, 0, 0].map(() => ((own = own * 48271 % 2147483647) / 2147483647 - .5) * 2 * s);
	const nearest = (limb, p, to, R) => { let best = Infinity, from = [0, 0, 0], step = .15 * R; const look = (v) => { const e = len(sub(limb.reached(p.once(add(limb.pts[0], v)).turns), to)) / R; if (e < best) { best = e; from = v; } }; for (let z = 0; z < 3000; z++) look(dice(1.2 * R)); for (let z = 0; z < 4000; z++) { look(add(from, dice(step))); if (z % 80 === 79) step *= .8; } return best; };
	let n = 0; for (const [name, size] of Object.entries(kinds).filter((_, i) => part === Math.max(1, i))) {
		let worst = 0, still = 0, count = 0; const beyond = []; const jumps = [], plain = [], middle = (a) => a.sort((x, y) => x - y)[a.length >> 1];
		for (let k = 0; k < 40; k++) {
			const many = 3 + k % 4, asset = `test-${n++}`, bones = Array.from({ length: many }, (_, i) => ({ name: `b${i}`, node: i, parent: i - 1 })), rest = bones.map((_, i) => ({ p: i ? mul(unit(some(1)), .6 + rnd()) : some(1), r: sized(any(), size(i)) }));
			K.setRest(asset, { bones, rest: rest.map(({ p, r }) => [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, ...p, 1]) });
			const l = { asset, bones: bones.map((b) => ({ node: b.node, parent: b.parent })) }, now = bones.map(() => ({ p: some(.2), r: matrix(turn(unit(some(1)), rnd() * 1.2)) })), i = many - 2, limb = P.limbOf(l, i, 2 + k % 2, (b) => now[b], quat), at = (turns) => { let c = null; const own = new Map(turns.map((t) => [t.bone, t.q])), out = []; for (let b = 0; b < many; b++) { c = times(c ?? { p: [0, 0, 0], r: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, rest[b]); c = times(c, own.has(b) ? { p: now[b].p, r: matrix(own.get(b)) } : now[b]); out.push(c.p); } return out; };
			const was = at([]), R = whole(limb.pts), p = P.pulling(limb.pts, limb.way), least = R * .55; still = Math.max(still, len(sub(limb.pts.at(-1), was[many - 1])));
			for (let m = 0; m < 3; m++) { const to = add(limb.pts[0], unit(some(1)), least + .3 * R * rnd()), once = p.once(to), end = (g) => at(limb.turned(g.turns)), got = P.mender(limb, true)(once), is = end(got); if (len(sub(got.end, to)) > 1e-6 * R) continue; count++; const miss = len(sub(is[many - 1], to)) / R; plain.push(len(sub(end(once)[many - 1], to)) / R); if (miss > 1e-6) { const near = nearest(limb, p, to, R); worst = Math.max(worst, miss - near); beyond.push([miss, near]); } still = Math.max(still, len(sub(is[limb.bones[0]], was[limb.bones[0]]))); }
			// the same bones along a way of small steps, a part of it out of reach
			if (k < 12) { const f = along(limb.pts.at(-1), ...[1, 1, .3, 1.4, .6].map((v) => add(limb.pts[0], some(v * R)))), run = (n) => { const p = P.pulling(limb.pts, limb.way, [0, 0, 1]), mend = P.mender(limb); let before = null, most = 0; for (let i = 0; i <= n; i++) { const t = limb.turned(mend(p.to(f(i / n))).turns).map((x) => x.q); if (before) t.forEach((q, j) => { const a = ang(q, before[j]); if (!(a <= most)) most = a; }); before = t; } return most; }, a = run(1500), b = run(6000); // a limb that only turns fast there turns less from step to step the finer they are; a jump stays as wide
				if (!(b < .6 * a) && !(run(24000) < .4 * a)) jumps.push([k, a, b]); await breathe(); }
			K.dropRest(asset);
		}
		// bones that shear when they turn change their lengths a little, so a place at the edge of their reach may be missed: then nothing is nearer
		const shears = name.startsWith("sizes that"); h.check(`${name}: the end of the bone comes to the place, the first joint stays`, count > 60 && still < 1e-9 && (shears ? worst < 1e-3 && beyond.length < count / 5 && middle(plain) > .01 : !beyond.length), { worst, still, beyond, count, withoutMending: [middle(plain), plain.at(-1)] }); h.check(`${name}: no jump on the way`, jumps.length === 0, jumps);
	}
	if (part !== 1) return;
	// which bones bend by themselves
	const rig = (list) => { const asset = `rig-${n++}`; K.setRest(asset, { bones: list.map((b, i) => ({ node: i, parent: b[0] })), rest: list.map((b) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...b[1], 1]) }); return P.rigOf(K.restFor({ asset, bones: list.map((b, i) => ({ node: i, parent: b[0] })) })); };
	// hips; spine, chest, head; left clavicle, upper arm, lower arm, hand, two fingers; left upper leg, lower leg, foot, toe
	const man = rig([[-1, [0, 3, 0]], [0, [0, .6, 0]], [1, [0, .8, 0]], [2, [0, .7, 0]], [2, [.2, .4, 0]], [4, [.5, 0, 0]], [5, [1.1, 0, -.05]], [6, [1, 0, .05]], [7, [.3, 0, .1]], [7, [.3, 0, -.1]], [0, [.4, -.2, 0]], [10, [0, -1.3, .05]], [11, [0, -1.3, -.05]], [12, [0, -.1, .4]]]), ends = P.endsOf(man);
	h.check("a figure: dots at the lower arm and lower leg, not at every finger", ends.includes(6) && ends.includes(11) && !ends.includes(8) && !ends.includes(9), ends); h.check("its arm bends two bones, without the clavicle", JSON.stringify(P.chainOf(man, 6).bones) === "[5,6]", P.chainOf(man, 6)); h.check("its leg bends two bones", JSON.stringify(P.chainOf(man, 11).bones) === "[10,11]", P.chainOf(man, 11));
	h.check("a straight knee goes to the front, a straight elbow to the back", P.wayOf(man, [10, 11], 11)[2] > .9 && P.wayOf(man, [5, 6], 6)[2] < -.9, [P.wayOf(man, [10, 11], 11), P.wayOf(man, [5, 6], 6)]);
};
