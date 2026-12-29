// Mirror Pose, Paste and Duplicate on eased keys: curves follow the new values, nothing swings between two equal keys.
module.exports = async (h) => {
	const { K, B, P, fresh, attempt, track, select } = require("./lib.cjs")(h);
	const k = (t, v, speed) => K(t, v, { ...B, inEase: { speed, influence: 33.33 }, outEase: { speed, influence: 33.33 } });
	const { fs, path } = h; let n = 0; const FR = [0, 5, 10, 15, 20, 25, 30];
	// what the app itself would play: saved, then sampled by its own server
	const sample = async (file, joint, axis) => { await h.key("Ctrl+s"); await h.nap(400); const d = path.join(process.env.R6ANIM_DIR, "S" + ++n), at = path.join(d, `S${n}.r6anim`); fs.mkdirSync(d); fs.copyFileSync(file, at); file = at; const r = await h.mcp("sample_pose", { path: file, frames: FR }); if (r.isError) throw new Error(r.text.slice(0, 180)); const v = JSON.parse(r.text); return (v.frames ?? v).map((f) => +(+(f.joints ?? f.pose.joints)[joint].angles[axis]).toFixed(2)); };
	await attempt("still arm", async () => {
		const f = await fresh({ [P]: [k(0, 0, 180), k(0.5, 90, 180), k(1, 180, 180)] }, { fps: 30, length: 1, workArea: [0, 1] }); const was = await sample(f, "RightShoulder", 0);
		await h.store("s.setTime(0.5)"); await h.key("Ctrl+m"); await h.nap(150); const keys = await track(P), now = await sample(f, "RightShoulder", 0);
		h.check("Mirror Pose: an arm between two equal keys stays still", keys[0].v === 0 && keys[1].v === 0 && now.slice(0, 4).every((v) => Math.abs(v) < 0.01), { was, now, keys: keys.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]) });
		h.check("and goes straight on to the next key", now[4] >= 0 && now[5] >= now[4] && now[6] >= now[5], now);
		await h.key("Ctrl+z"); const back = await track(P); h.check("one undo brings the pose back", back.length === 3 && back[1].v === 90 && back[1].outEase.speed === 180, back.map((x) => [x.t, x.v, x.outEase.speed]));
	});
	await attempt("turned torso", async () => {
		const T = "Root.rotation.yaw"; await fresh({ [T]: [k(0, 0, 90), k(0.5, 45, 90), k(1, 90, 90)] }, { fps: 30, length: 1, workArea: [0, 1] });
		await h.store("s.setTime(0.5)"); await h.key("Ctrl+m"); await h.nap(150); const keys = await track(T);
		h.check("Mirror Pose: a turned torso keeps its straight move, the other way", keys[1].v === -45 && Math.abs(keys[0].outEase.speed + 90) < 0.5 && Math.abs(keys[1].inEase.speed + 90) < 0.5, keys.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]));
	});
	// a guard, passes on the untouched app too: holds stay holds and a pose without keys is only flipped
	await attempt("held", async () => {
		const H = { inInterp: "hold", outInterp: "hold" }; await fresh({ [P]: [K(0, 10, H), K(0.5, 50, H), K(1, 20, H)] }); await h.store("s.setTime(0.5)"); await h.key("Ctrl+m"); await h.nap(150); const keys = await track(P), left = await track("LeftShoulder.rotation.pitch");
		h.check("held keys stay held, the other arm gets the pose", keys.every((x) => x.outInterp === "hold") && keys[1].v === 0 && left.some((x) => Math.abs(x.t - 0.5) < 1e-6 && x.v === 50), [keys.map((x) => [x.t, x.v, x.outInterp]), left.map((x) => [x.t, x.v])]);
	});
	const paste = async (from, at) => { await select("RightShoulder", [{ id: P, t: from }]); await h.key("Ctrl+c"); await h.store(`s.setTime(${at})`); await h.key("Ctrl+v"); await h.nap(150); };
	await attempt("paste", async () => {
		const two = { fps: 30, length: 1, workArea: [0, 1] }; const f = await fresh({ [P]: [k(0, 40, -138), k(1, -40, -80)] }, two);
		await paste(1, 0); const keys = await track(P), now = await sample(f, "RightShoulder", 0);
		h.check("Paste: an arm between two equal keys stays still", keys.length === 2 && now.every((v) => Math.abs(v + 40) < 0.01), { now, keys: keys.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]) });
		await fresh({ [P]: [k(0, 40, -138), k(0.5, -40, -80)] }, two); await select("RightShoulder", [{ id: P, t: 0.5 }]); await h.key("Ctrl+d"); await h.nap(150); const d = await track(P);
		h.check("Duplicate: still between the key and its copy, the move before it as it was", d.length === 3 && d[1].outEase.speed === 0 && d[2].inEase.speed === 0 && d[0].outEase.speed === -138 && d[1].inEase.speed === -80, d.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]));
	});
	await attempt("paste between", async () => {
		const L = { fps: 30, length: 2, workArea: [0, 2] }; const f = await fresh({ [P]: [k(0, 40, -138), k(1, -40, -80), k(2, -30, 0)] }, L); await paste(2, 0); const keys = await track(P), now = await sample(f, "RightShoulder", 0);
		h.check("Paste over a key: the move to a near value does not swing past it", keys[0].v === -30 && now.every((v) => v <= -29.99 && v >= -40.01), { now, keys: keys.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]) });
		await fresh({ [P]: [k(0, 40, -138), k(0.5, -40, -80)] }, L); await select("RightShoulder", [{ id: P, t: 0 }, { id: P, t: 0.5 }]); await h.key("Ctrl+c"); await h.store("s.setTime(1)"); await h.key("Ctrl+v"); await h.nap(150); const b = await track(P);
		h.check("a move pasted as a whole keeps its own ease (guard)", b.length === 4 && b[2].outEase.speed === -138 && b[3].inEase.speed === -80, b.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]));
	});
	// guards, pass on the untouched app too: a paste changes no other curve, and a swing drawn on purpose stays
	await attempt("paste keeps", async () => {
		const two = { fps: 30, length: 2, workArea: [0, 2] }; await fresh({ [P]: [k(0, 40, -138), k(0.5, -40, -80)] }, two); await paste(0, 1); const a = await track(P);
		h.check("Paste after the last key: the curve before it is untouched", a.length === 3 && a[2].v === 40 && a[0].outEase.speed === -138 && a[1].inEase.speed === -80, a.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]));
		await fresh({ [P]: [k(0, 10, 90), k(0.5, 10, 90)] }, two); await select("RightShoulder", [{ id: P, t: 0 }, { id: P, t: 0.5 }]); await h.key("Ctrl+c"); await h.store("s.setTime(1)"); await h.key("Ctrl+v"); await h.nap(150); const b = await track(P);
		h.check("Paste: a swing drawn between equal keys is pasted as it is", b.length === 4 && b[0].outEase.speed === 90 && b[1].inEase.speed === 90 && b[2].outEase.speed === 90 && b[3].inEase.speed === 90, b.map((x) => [x.t, x.v, x.inEase.speed, x.outEase.speed]));
	});
};
