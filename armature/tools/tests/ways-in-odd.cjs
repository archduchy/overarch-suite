// 0.5.1, after the review: .blend scenes that are more than the keys of their actions, simulations that keep files beside the .blend, paths to other computers, hostile and very long animations.
module.exports = async (h) => {
	const W = require("./lib-ways.cjs")(h), { path, fs } = h, { attempt } = W, net = require("net"), GOOD = .004, v = process.env.R6T_ODD || "5.2", dir = W.use(v), src = path.join(W.src, "odd"), clean = () => W.wait(() => W.jobs().length === 0);
	fs.mkdirSync(src, { recursive: true }); const copy = (n) => { fs.copyFileSync(path.join(dir, n), path.join(src, n)); return path.join(src, n); };
	const all = (d) => JSON.stringify(fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const p = path.join(e.parentPath, e.name), s = fs.statSync(p); return [p, s.size, s.mtimeMs]; }).sort());
	await attempt("scenes", async () => {
		for (const [file, note] of [["road.blend"], ["cycles.blend"], ["both.blend", /its other animations were left out/], ["slow.blend"], ["slow.fbx"]]) {
			const name = file.split(".")[0], want = W.said(dir, name), moments = want.moves[""]; await W.newScene(file.replace(".", " ")); const no = await W.get(path.join(dir, file)), k = no ? null : await W.keys(), says = await h.notice(), r = []; if (!no) for (const m of moments) r.push(W.compare(await W.drawn(m.t), m.points).worst);
			h.check(`${file}: comes in as its scene plays, as long as it plays`, !no && r.every((x) => x < GOOD) && Math.abs(k.last - want.length) < .02 && k.length >= want.length - .001, { no, r, length: k?.length, want: want.length, k }); if (note) h.check(`${file}: and a sentence says what was left out`, note.test(String(says)), says); if (no) await h.key("Enter");
		}
	});
	await attempt("several animations", async () => {
		for (const name of ["idle", "stashed", "pushed", "two", "camera", "sword"]) for (const pick of ["Walk", "Run"]) {
			const want = W.said(dir, name).moves[pick], r = []; await W.newScene(`${name} ${pick}`); const no = await W.get(path.join(dir, name + ".blend"), pick), says = await h.notice(); if (no) await h.key("Enter"); else for (const m of want) r.push(W.compare(await W.drawn(m.t), m.points).worst);
			h.check(`${name}.blend: ${pick} can be picked and comes in as Blender plays it`, !no && r.length === 3 && r.every((x) => x < GOOD) && !/left out/.test(String(says)), { no, r, says });
		}
	});
	await attempt("pictures and shares", async () => {
		const C = require(path.join(process.env.R6T_APP, "out/main/blender.cjs")).converter({ home: () => path.join(W.src, "straight") }), images = (b) => { const n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(28 + n); return (j.images ?? []).map((i) => { const v = j.bufferViews[i.bufferView]; return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength).length; }); };
		for (const n of ["chance.blend", "chance.fbx"]) { const r = await C.convert(path.join(dir, n)).catch((e) => e); h.check(`${n}: a picture that by chance holds what looks like such a path comes in whole`, r.bytes && images(r.bytes).length === 1 && images(r.bytes)[0] > 60 && r.notes.length === 0, [r.message, r.notes, r.bytes && images(r.bytes)]); }
		const share = "\\\\localhost\\" + dir[0] + "$" + path.resolve(dir).slice(2); if (!fs.existsSync(share)) throw new Error("this PC does not share its own disk: " + share);
		for (const n of ["crane.blend", "walker.fbx"]) { const r = await C.convert(path.join(share, n)).catch((e) => e); h.check(`${n} from a share on the network comes in`, r.bytes?.length > 5000 && r.notes.length === 0, [r.message, r.notes]); }
		await h.nap(500); h.check("and nothing of it is left", !fs.existsSync(path.join(W.src, "straight")) || fs.readdirSync(path.join(W.src, "straight")).length === 0);
	});
	await attempt("simulations", async () => {
		await W.newScene("Simulations"); for (const n of ["cloth.blend", "smoke.blend", "smoke-far.blend"]) copy(n);
		// what an older run of the simulation left: made with other settings, so Blender would throw it away
		const cache = path.join(src, "blendcache_cloth"), away = dir + "-elsewhere"; fs.mkdirSync(cache, { recursive: true }); for (let i = 1; i < 13; i++) fs.writeFileSync(path.join(cache, `436C6F7468_${String(i).padStart(6, "0")}_00.bphys`), "old");
		for (const n of ["cloth.blend", "smoke.blend", "smoke-far.blend"]) { const a = all(src), b = all(away), r = await W.get(path.join(src, n)); h.check(`${n}: comes in, and not a file beside it or elsewhere is made, changed or removed`, r === null && all(src) === a && all(away) === b && await clean(), [r, all(src) === a, all(away) === b, W.jobs()]); if (r) await h.key("Enter"); }
	});
	await attempt("other computers", async () => {
		let asked = 0; const pipes = ["\\library.blend", "\\far.png", ""].map((n) => net.createServer((s) => { asked++; s.on("error", () => {}); s.destroy(); }).listen("\\\\.\\pipe\\armature-test" + n)); await h.nap(200);
		try {
			await new Promise((r) => net.connect("\\\\.\\pipe\\armature-test\\far.png").on("close", r).on("error", r)); await W.wait(() => asked === 1); h.check("(the test hears it when somebody asks)", asked === 1, asked); asked = 0; await W.newScene("Far");
			for (const n of ["far.blend", "far-packed.blend"]) { const r = await W.get(copy(n)); h.check(`${n}: refused with a sentence, and nobody was asked`, /points to another computer \(localhost\)/.test(r) && asked === 0 && await clean(), [r, asked]); await h.key("Enter"); await h.nap(150); }
			const r = await W.get(copy("far.fbx")), says = await h.notice(); h.check("far.fbx: comes in without what is there, and nobody was asked", r === null && asked === 0 && /its files on other computers were left out/.test(String(says)), [r, asked, says]);
		} finally { for (const p of pipes) p.close(); }
	});
	await attempt("memory and rights", async () => {
		// the script by itself, on a file that would like to write and to start something: the process can't
		const say = path.join(W.src, "tries.txt").replace(/\\/g, "/"), s = fs.readFileSync(path.join(process.env.R6T_APP, "out/main/blender-convert.py"), "utf8"), i = s.indexOf("try: convert()"), job = path.join(W.src, "job"), code = path.join(W.src, "tries.py"); fs.mkdirSync(job, { recursive: true }); const low = fs.mkdtempSync(path.join(require("os").tmpdir(), "armature-low-")); // on C:, where the owner may set such a label
		 require("child_process").execFileSync("icacls", [low, "/setintegritylevel", "(OI)(CI)L"], { windowsHide: true });
		fs.writeFileSync(code, s.slice(0, i) + `\nimport subprocess\nlock_down(${JSON.stringify(job)})\nr=[]\ndef tries(f):\n    try: f(); r.append("could")\n    except BaseException as e: r.append(type(e).__name__)\ntries(lambda: open(${JSON.stringify(say)},"w").write("x"))\ntries(lambda: os.remove(${JSON.stringify(code.replace(/\\/g, "/"))}))\ntries(lambda: subprocess.run(["cmd.exe","/c","exit"]))\ntries(lambda: open(os.path.join(${JSON.stringify(job)},"in.txt"),"w").write("x"))\ntries(lambda: open(os.path.join(${JSON.stringify(low)},"in.txt"),"w").write("x"))\nprint("TRIED",r,can_write_beside(${JSON.stringify(say)}),flush=True)\nos._exit(0)\n`);
		const out = await new Promise((done) => { const c = require("child_process").spawn(path.join(process.env.R6ANIM_BLENDER, "Blender " + v, "blender.exe"), ["-b", "--factory-startup", "--python", code, "--", "a.blend", "b.glb", "c.json"], { windowsHide: true }); let t = ""; c.stdout.on("data", (d) => t += d); c.stderr.on("data", (d) => t += d); c.on("close", () => done(t)); });
		fs.rmSync(low, { recursive: true, force: true });
		const tried = /TRIED \[(.*?)\] (\w+)/.exec(out), t = tried?.[1].replace(/'/g, "").split(", ") ?? []; h.check("that Blender can write in its own folder only, not even in one that is open to programs with low rights, remove nothing, and start no program", t[0] === "PermissionError" && t[1] === "PermissionError" && /Error$/.test(t[2]) && t[3] === "could" && t[4] === "PermissionError" && tried[2] === "False" && !fs.existsSync(say) && fs.existsSync(code), tried?.[0] ?? out.slice(-600));
	});
	await attempt("hostile and long animations", async () => {
		const r = await h.js(`(async()=>{const V=await import("../shared/moves.mjs"),G=await import("../shared/glb.mjs"),{app}=await import("./studio/app.js"),out={};
			const zig=new Float64Array(216000).map((_,i)=>(i%2?1:-1)*i);let t=performance.now();const k=V.keysFrom(zig,60,.1);out.zig=[k.length,Math.round(performance.now()-t)];
			const n=1e6,ch=30000,bin=new Uint8Array(4*n+12*n),f=new Float32Array(bin.buffer);for(let i=0;i<n;i++)f[i]=i/1e3;
			const json={asset:{version:"2.0"},nodes:[{}],accessors:[{bufferView:0,componentType:5126,count:n,type:"SCALAR"},{bufferView:1,componentType:5126,count:n,type:"VEC3"}],bufferViews:[{buffer:0,byteLength:4*n},{buffer:0,byteOffset:4*n,byteLength:12*n}],animations:[{samplers:[{input:0,output:1}],channels:Array.from({length:ch},()=>({sampler:0,target:{node:0,path:"translation"}}))}]};
			t=performance.now();try{V.readMoves({json,bin});out.many="read"}catch(e){out.many=e instanceof G.Refused?"refused":String(e)}out.manyMs=Math.round(performance.now()-t);
			const ax=[.12,.98,-.16],l=Math.hypot(...ax),spin=s=>{const a=s*Math.PI/2;return[...ax.map(x=>x/l*Math.sin(a)),Math.cos(a)]},N=49,times=new Float32Array(N).map((_,i)=>i/24),q=new Float32Array(4*N);for(let i=0;i<N;i++)q.set(spin(i/24),4*i);
			const id=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],m=await V.keysOf({nodes:[{}]},{bones:[{node:0,parent:-1}],rest:[id],max:[1,1,1],min:[0,0,0]},{name:"s",start:0,length:2,nodes:new Map([[0,{rotation:{times,v:q,n:4,how:"LINEAR"}}]])},60,app.anglesNear);
			const value=(a,t)=>{const r=m.rows.find(r=>r.axis===a&&r.prop==="rotation");if(!r)return 0;if(!r.keys)return r.value;const K=r.keys;let i=0;while(i<K.length-2&&K[i+1].t<=t+1e-9)i++;const A=K[i],B=K[i+1],d=B.t-A.t,u=(t-A.t)/d,w=1-u;return w*w*w*A.v+3*w*w*u*(A.v+A.outEase.speed*d/3)+3*w*u*u*(B.v-B.inEase.speed*d/3)+u*u*u*B.v};
			const mul=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]],one=(k,d)=>{const o=[0,0,0,Math.cos(d*Math.PI/360)];o[k]=Math.sin(d*Math.PI/360);return o};
			let worst=0;for(let f=0;f<=120;f++){const t=f/60,g=mul(mul(one(0,value("x",t)),one(1,value("y",t))),one(2,value("z",t))),w=spin(t);worst=Math.max(worst,2*Math.acos(Math.min(1,Math.abs(g[0]*w[0]+g[1]*w[1]+g[2]*w[2]+g[3]*w[3])))*180/Math.PI)}out.worst=+worst.toFixed(3);out.keys=m.count;return out})()`);
		h.check("numbers that never settle don't hold the window up", r.zig[1] < 3000, r.zig); h.check("many channels on one long list are refused at once", r.many === "refused" && r.manyMs < 3000, [r.many, r.manyMs]); h.check("a tilted spin at 24 pictures a second stays within .4 degrees in a scene of 60", r.worst < .4, [r.worst, r.keys]);
	});
};
