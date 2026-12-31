// Helpers for the tests of .fbx and .blend files and of animations inside models. The files are made once by the Blender on this PC, hidden.
const cp = require("child_process");
module.exports = (h) => {
	const S = require("./lib-studio.cjs")(h), { fs, path } = h, ROOT = path.join(__dirname, "..", ".."), J = JSON.stringify, home = "C:/Program Files/Blender Foundation", base = path.join(ROOT, "test-runs", "blender");
	/** The folder with the files a version made, and from then on only this version is found by the program. */
	const use = (v) => {
		const dir = path.join(base, v, "moves-62"), exe = `${home}/Blender ${v}/blender.exe`, only = path.join(base, "only-" + v), link = path.join(only, "Blender " + v);
		if (!fs.existsSync(exe)) throw new Error(`Blender ${v} is not here`);
		if (!fs.existsSync(path.join(dir, "made.json"))) { // several sets may start at once: each makes its own, the first one done stays
			const mine = `${dir}-${process.pid}`, r = cp.spawnSync(exe, ["-b", "--factory-startup", "--python-exit-code", "1", "--python", path.join(__dirname, "blender-moves.py"), "--", mine, dir], { windowsHide: true, timeout: 300000 }); if (r.status !== 0) throw new Error("the files could not be made: " + String(r.stderr).slice(-300));
			try { fs.renameSync(mine, dir); } catch { fs.rmSync(mine, { recursive: true, force: true }); }
		}
		fs.mkdirSync(only, { recursive: true }); if (!fs.existsSync(link)) try { fs.symlinkSync(path.dirname(exe), link, "junction"); } catch (e) { if (!fs.existsSync(link)) throw e; }
		process.env.R6ANIM_BLENDER = only; return dir;
	};
	const layers = () => h.js("__animator.store.doc.layers?.length??0"), shows = (d) => h.js(`!!document.querySelector('[data-dialog="${d}"]')`);
	/** Picks a file in File > Import 3D Model… and does not wait. */
	const send = async (f) => { h.queue.open.push(f); await S.menu("/Import 3D Model/"); };
	/** Waits for the end: null when it came in, the refusal's text, or "pick" when it asks which animation. */
	const end = async (n, ms = Number(process.env.R6T_BLENDER_MS || 60000)) => { // on a PC that is busy with other work Blender can take more than a minute to start
		await h.until(`__animator.store.doc.layers?.length>${n}||!!document.querySelector('[data-dialog="animations"]')||(!!document.querySelector(".modal")&&!document.querySelector('[data-dialog="converting"]'))`, ms); await h.nap(120);
		if (await shows("animations")) return "pick"; const m = await h.modal(); return m.length ? m.join(" ") : null;
	};
	const choices = () => h.js(`[...document.querySelector('[data-animation="pick"]').options].map(o=>o.textContent)`);
	const choose = async (name) => { await h.js(`(()=>{const s=document.querySelector('[data-animation="pick"]');s.value=[...s.options].find(o=>o.textContent.startsWith(${J(name)})).value;s.dispatchEvent(new Event("change",{bubbles:true}))})()`); await h.press('[data-animation="go"]'); };
	/** Imports a file; `pick`: the animation when it asks. Gives the refusal's text or null. */
	const get = async (f, pick) => { const n = await layers(); await send(f); let r = await end(n); if (r === "pick") { await choose(pick ?? "None"); r = await end(n); } await h.nap(150); return r; };
	/** The points drawn for the model on top at a time, by the name of the object they belong to; without the layer's own place and size. */
	const drawn = (t) => h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js"),k=b.layerKinds.get("model"),seen=[],root={add(g){seen.push(g)},remove(){}},was={...b.store.doc,layers:b.store.doc.layers.slice(0,1)},id=was.layers[0].id,o={...was.statics};for(const p of ["position","rotation","scale"])for(const a of "xyz")o[id+"."+p+"."+a]=p==="scale"?1:0;const doc={...was,statics:o},f={t:${t},nulls:{[id]:b.nullLocal(doc,id,${t})}};k.draw(root,doc,f);const g=seen[0];g.updateMatrixWorld(true);const out={};g.traverse(o=>{if(!o.isMesh)return;if(o.isSkinnedMesh)o.skeleton.update();let n=o;while(!n.name&&n.parent)n=n.parent;const v=new b.Vector3(),P=o.geometry.attributes.position,a=out[n.name]??=[];for(let i=0;i<P.count;i++){if(o.isSkinnedMesh)o.getVertexPosition(i,v);else v.fromBufferAttribute(P,i);v.applyMatrix4(o.matrixWorld);a.push([v.x,v.y,v.z])}});k.clear(root);return out})()`);
	const far = (a, b) => { let m = 0; for (const p of a) { let d = Infinity; for (const q of b) { const e = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (e < d) d = e; } if (d > m) m = d; } return Math.sqrt(m); };
	/** Compares both ways, object by object: the largest distance, as a part of the model's size. */
	const compare = (got, want) => {
		const all = Object.values(want).flat(), size = Math.max(...[0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])) - Math.min(...all.map((p) => p[k])))), parts = {}; let worst = 0;
		for (const k of Object.keys(want)) { const g = got[k]; if (!g) return { worst: 9, missing: k, names: Object.keys(got) }; const d = Math.max(far(g, want[k]), far(want[k], g)) / size; parts[k] = +d.toFixed(5); worst = Math.max(worst, d); }
		if (Object.keys(got).length !== Object.keys(want).length) return { worst: 9, names: Object.keys(got) };
		return { worst: +worst.toFixed(5), parts };
	};
	const said = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, n + ".json"), "utf8"));
	/** The folder conversions happen in: what is in it now. */
	const jobs = () => { try { return fs.readdirSync(path.join(h.electron.app.getPath("userData"), "converting")); } catch { return []; } };
	/** How many of the Blenders this program started still run. */
	const born = [], spawn = cp.spawn; cp.spawn = (...a) => { const c = spawn.apply(cp, a); if (/blender\.exe$/i.test(a[0])) born.push(c); return c; };
	const alive = (c) => { if (!c.pid || c.exitCode !== null || c.signalCode !== null) return false; try { process.kill(c.pid, 0); return true; } catch { return false; } }, running = () => born.filter(alive).length;
	const wait = async (fn, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await fn()) return true; await h.nap(100); } return false; };
	/** How many keys and rows with keys the layer on top has. */
	const keys = () => h.js(`(()=>{const d=__animator.store.doc,id=d.layers[0].id;const t=Object.entries(d.tracks).filter(([k,v])=>(k===id||k.startsWith(id+"_")||k.startsWith(id+"."))&&v.length);return{rows:t.length,keys:t.reduce((n,[,v])=>n+v.length,0),length:d.comp.length,fps:d.comp.fps,first:Math.min(...t.map(([,v])=>v[0].t)),last:Math.max(...t.map(([,v])=>v.at(-1).t))}})()`);
	return { ...S, ROOT, base, use, layers, shows, send, end, choices, choose, get, drawn, far, compare, said, jobs, running, wait, keys };
};
