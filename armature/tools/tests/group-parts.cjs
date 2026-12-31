// Several parts of a character at once (1.2.0): the torso takes its limbs along, limbs turn about their own joints, keys, undo, Escape, the split rows, opening again.
module.exports = async (h) => {
	const S = require("./lib-several.cjs")(h), { attempt, choose, chosen, J, V } = S, { sub, len } = V, near = (a, b, e = 1e-5) => a.every((v, i) => Math.abs(v - b[i]) < e);
	const PART = { Root: "Torso", Neck: "Head", RightShoulder: "Right Arm", LeftShoulder: "Left Arm", RightHip: "Right Leg", LeftHip: "Left Leg" }, all = async (ids) => { const c = await S.all(ids.map((x) => PART[x])); return Object.fromEntries(ids.map((x) => [x, c[PART[x]]])); };
	const P = ["Root", "Neck", "RightShoulder", "LeftShoulder", "RightHip", "LeftHip"], val = (id) => h.js(`(()=>{const d=__animator.store.doc,k=d.tracks[${J(id)}];return k?.length?k.at(-1).v:d.statics[${J(id)}]??0})()`);
	await h.js(`(()=>{const b=document.querySelector("[data-handles=space]");if(!/World/.test(b.textContent))b.click()})()`);
	await attempt("arms together", async () => {
		await S.fresh(); await S.eye([6, 5, -12], [0, 3, 0]); await S.autoKey(false); await choose(["RightShoulder", "LeftShoulder"]); await h.key("r"); await h.nap(80); const a = await all(P), was = J(await h.doc()), n = await S.steps(); await S.grab("X", 60); const b = await all(P);
		h.check("both arms turn by the same angle", V.turned(b.RightShoulder.r, a.RightShoulder.r) > 1 && Math.abs(V.turned(b.RightShoulder.r, a.RightShoulder.r) - V.turned(b.LeftShoulder.r, a.LeftShoulder.r)) < 1e-3, [V.turned(b.RightShoulder.r, a.RightShoulder.r), V.turned(b.LeftShoulder.r, a.LeftShoulder.r)]); h.check("nothing else does", near(b.Root.r, a.Root.r) && near(b.LeftHip.r, a.LeftHip.r)); h.check("one step", await S.steps() === n + 1); await h.key("Ctrl+z"); await h.nap(60); h.check("undone", J(await h.doc()) === was);
		await S.grab("X", 60, async () => { await S.esc(); await h.nap(30); }); h.check("Escape puts both back, the choice stays", J(await h.doc()) === was && (await chosen()).length === 2); await h.key("p"); await h.nap(60); await S.grab("Y", 40); const c = await all(P); h.check("both slide the same way", len(sub(c.LeftShoulder.p, a.LeftShoulder.p)) > .05 && near(sub(c.LeftShoulder.p, a.LeftShoulder.p), sub(c.RightShoulder.p, a.RightShoulder.p))); await h.key("Ctrl+z"); await h.nap(60);
	});
	await attempt("the whole character", async () => {
		await h.key("Ctrl+Shift+a"); await h.key("p"); await h.nap(80); const a = await all(P), limbs = J(await Promise.all(["LeftHip.offset.x", "LeftHip.slide.x", "Neck.rotation.x"].map(val))); await S.grab("X", 60); let b = await all(P); const d = P.map((p) => sub(b[p].p, a[p].p)); h.check("all parts go together, once", len(d[0]) > .1 && d.every((x) => near(x, d[0], 1e-4)), d); h.check("the limbs' own numbers stay", J(await Promise.all(["LeftHip.offset.x", "LeftHip.slide.x", "Neck.rotation.x"].map(val))) === limbs); await h.key("Ctrl+z"); await h.nap(60);
		await h.key("r"); await h.nap(60); await S.grab("Y", 60); b = await all(P); h.check("turned as one", Math.abs(len(sub(b.Neck.p, b.LeftHip.p)) - len(sub(a.Neck.p, a.LeftHip.p))) < 1e-4 && V.turned(b.Neck.r, a.Neck.r) > 1); await h.key("Ctrl+z"); await h.nap(60);
	});
	await attempt("keys", async () => {
		await S.autoKey(true); await h.js("__animator.store.setTime(.5)"); await h.nap(60); await choose(["RightHip", "LeftHip"]); await h.key("r"); await h.nap(60); await S.grab("X", 50); const t = await h.js(`Object.entries(__animator.store.doc.tracks).filter(([k,v])=>/Hip/.test(k)&&v.length).map(([k])=>k.split(".")[0])`); h.check("Auto Key: keys on both legs", new Set(t).size === 2 && !t.some((x) => !/Hip/.test(x)), t); await S.autoKey(false);
		await h.js("__animator.store.setTime(.8)"); await h.nap(60); const was = J(await h.doc()); await S.grab("X", 50); const r = J(await h.doc()) === was; h.note(`Auto Key off, away from the keys: ${r ? "refused" : "changed"}`);
		const f = await h.js(`(async()=>{const {app}=await import("./studio/app.js"),d=app.store.doc;return JSON.parse(JSON.stringify(d)).schema??null})()`); h.note(`schema ${f}`);
	});
};
