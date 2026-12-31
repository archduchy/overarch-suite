// Models made by the Blender on this PC, against what Blender itself says about them. They are made once, hidden, into test-runs/blender/<version>.
const cp = require("child_process");
module.exports = async (h) => {
	const S = require("./lib-studio.cjs")(h), { fs, path } = h, { attempt } = S, ROOT = path.join(__dirname, "..", ".."), home = "C:/Program Files/Blender Foundation";
	const versions = (process.env.R6T_BLENDER || "5.2,4.4").split(","), py = path.join(__dirname, "blender-models.py");
	/** The points drawn for the model on top, part by part, in the model's own place. */
	const drawn = () => h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js"),k=b.layerKinds.get("model"),seen=[],root={add(g){seen.push(g)},remove(){}},doc=b.store.doc,l=doc.layers[0],f={t:b.store.time,nulls:{[l.id]:b.nullLocal(doc,l.id,b.store.time)}};k.draw(root,doc,f);const g=seen[0];g.updateMatrixWorld(true);const out={};g.traverse(o=>{if(!o.isMesh)return;if(o.isSkinnedMesh)o.skeleton.update();const v=new b.Vector3(),P=o.geometry.attributes.position,a=out[o.name]??=[];for(let i=0;i<P.count;i++){if(o.isSkinnedMesh)o.getVertexPosition(i,v);else v.fromBufferAttribute(P,i);v.applyMatrix4(o.matrixWorld);a.push([v.x,v.y,v.z])}});k.clear(root);return out})()`);
	/** The largest distance from any point of a to the nearest point of b. */
	const far = (a, b) => { let m = 0; for (const p of a) { let d = Infinity; for (const q of b) { const e = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (e < d) d = e; } if (d > m) m = d; } return Math.sqrt(m); };
	const compare = (got, want) => { const o = {}; let worst = 0, n = 0; const names = Object.keys(want); for (const k of names) { const g = got[k]; if (!g) { o[k] = "not drawn"; worst = Infinity; continue; } const d = Math.max(far(g, want[k]), far(want[k], g)); o[k] = +d.toFixed(6); worst = Math.max(worst, d); n += want[k].length; } if (Object.keys(got).length !== names.length) { o.names = Object.keys(got); worst = Infinity; } return { worst: worst === Infinity ? "not all drawn" : +worst.toFixed(6), points: n, parts: o }; };
	for (const v of versions) {
		const dir = path.join(ROOT, "test-runs", "blender", v), exe = `${home}/Blender ${v}/blender.exe`;
		if (!fs.existsSync(path.join(dir, "odd.json"))) {
			if (!fs.existsSync(exe)) { h.check(`Blender ${v} is on this PC`, false, exe); continue; }
			cp.spawnSync(exe, ["-b", "--factory-startup", "--python-exit-code", "1", "--python", py, "--", dir], { windowsHide: true, timeout: 110000 });
		}
		await attempt("models of " + v, async () => {
			await S.newScene("Blender " + v.replace(".", " "));
			for (const name of ["rigged", "parented", "textured", "odd"]) for (const f of [`${name}.glb`, `${name}/${name}.gltf`]) {
				const said = JSON.parse(fs.readFileSync(path.join(dir, name + ".json"), "utf8")), no = await S.tryBring(path.join(dir, f)), what = `Blender ${said.blender}, ${path.basename(f)}`;
				h.check(`${what}: comes in`, !no, no ?? (await h.notice())); if (no) { await h.key("Enter"); await h.nap(100); continue; }
				const d = await h.doc(), l = d.layers[0], zero = Object.fromEntries(["position", "rotation", "scale"].flatMap((p) => ["x", "y", "z"].map((c) => [`${l.id}.${p}.${c}`, p === "scale" ? 1 : 0]))); await S.statics(zero); await h.nap(60);
				const rest = compare(await drawn(), said.rest); h.check(`${what}: its points at rest are Blender's`, rest.worst < 1e-3, rest);
				for (const [i, p] of said.poses.entries()) {
					const o = {}; let lost = 0; for (const [n, r] of Object.entries(p.rows)) { const b = l.bones.findIndex((x) => x.name === n); if (b < 0) { lost++; continue; } for (const k of ["rotation", "position"]) ["x", "y", "z"].forEach((c, j) => { o[`${l.id}_b${b}.${k}.${c}`] = r[k][j]; }); }
					const zeros = Object.fromEntries(l.bones.flatMap((_, b) => ["rotation", "position"].flatMap((k) => ["x", "y", "z"].map((c) => [`${l.id}_b${b}.${k}.${c}`, 0])))); await S.statics({ ...zeros, ...o }); await h.nap(60);
					const got = compare(await drawn(), p.points), moved = far(Object.values(p.points).flat(), Object.values(said.rest).flat()); h.check(`${what}: posed (${i + 1}) its points are Blender's`, !lost && got.worst < 2e-3 && moved > .05, { ...got, lost });
				}
				if (name === "textured") h.check(`${what}: its picture is on it`, await h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js"),m=[];b.viewport;const k=b.layerKinds.get("model"),root={add(g){m.push(g)},remove(){}},doc=b.store.doc,l=doc.layers[0];k.draw(root,doc,{t:0,nulls:{[l.id]:b.nullLocal(doc,l.id,0)}});let ok=false;m[0].traverse(o=>{if(o.isMesh)ok=o.material.map?.image?.width===32});k.clear(root);return ok})()`));
				await h.press(`[data-name="${l.id}"]`); await h.key("Delete"); await h.nap(100);
			}
		});
	}
};
