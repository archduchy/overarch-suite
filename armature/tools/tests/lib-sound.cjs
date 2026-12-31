// Helpers for the window tests of the Sound view: test sounds with a click whose place is known, real files of every kind made by ffmpeg, dropping them as from Explorer, and where the click is in what comes out.
const { spawnSync } = require("node:child_process"), J = JSON.stringify, RATE = 48000;
module.exports = (h) => {
	const { fs, path } = h, dir = path.join(process.env.R6ANIM_DIR, "..", "sounds"), S = "window.__animator.studio.sound", V = `${S}.view`; fs.mkdirSync(dir, { recursive: true });
	const get = (name) => import(require("node:url").pathToFileURL(path.join(process.env.R6T_APP, "out", "shared", name)).href), wait = (n = 150) => h.nap(n);
	const run = (exe, args) => { const r = spawnSync(exe, args, { maxBuffer: 1 << 29, windowsHide: true }); return r.error ? null : r; }, has = !!run("ffmpeg", ["-version"]) && !!run("ffprobe", ["-version"]);
	/** A click `t` seconds after its hit: a falling tone, so its place can be found to a part of a sample. */
	const click = (t, pitch = 2700) => t < 0 || t > .012 ? 0 : .7 * Math.exp(-t * 420) * Math.cos(2 * Math.PI * pitch * t);
	/** A WAV with its click at `hit` seconds. */
	const wav = async (name, { rate = RATE, hit = .25, length = 1, pitch } = {}) => { const W = await get("sound-wav.mjs"), n = Math.round(length * rate), x = Float32Array.from({ length: n }, (_, i) => click(i / rate - hit, pitch)), f = path.join(dir, name); fs.writeFileSync(f, Buffer.from(W.writeWav([x], { rate, bits: 24 }))); return f; };
	/** The same as another kind of file, made by ffmpeg. */
	const coded = (from, name, args) => { const f = path.join(dir, name), r = run("ffmpeg", ["-y", "-v", "error", "-i", from, ...args, f]); if (!r || r.status !== 0) throw new Error(`ffmpeg made no ${name}: ${r?.stderr}`); return f; };
	/** Where the click is in `l`, near sample `about`, to a part of a sample: the best fit of its shape. */
	const place = (l, about, { pitch, within = 6000 } = {}) => { const shape = Float32Array.from({ length: 480 }, (_, i) => click(i / RATE, pitch)), fit = (s) => { let n = 0; for (let i = 0; i < shape.length; i++) n += (l[s + i] ?? 0) * shape[i]; return n; }; let s = 0, best = -Infinity; for (let k = Math.max(1, Math.round(about) - within); k < about + within; k++) { const v = fit(k); if (v > best) { best = v; s = k; } } const a = fit(s - 1), c = fit(s + 1); return s + (a - c) / (2 * (a - 2 * best + c) || 1); };
	/** Files from Explorer: over a place, then let go there. */
	const ev = (type, files, x, y) => h.send("Input.dispatchDragEvent", { type, x, y, data: { items: [], files, dragOperationsMask: 1 } });
	const drop = async (files, x, y, over) => { await ev("dragEnter", files, x, y); await ev("dragOver", files, x, y); if (over) { await wait(80); await over(); } await ev("drop", files, x, y); };
	const sound = () => h.js(`${S}.sound()`), past = () => h.store("return s.current().past.length");
	const centre = (q, fx = .5, fy = .5) => h.js(`(()=>{const e=document.querySelector(${J(q)});if(!e)return null;e.scrollIntoView({block:"nearest",inline:"nearest"});const r=e.getBoundingClientRect();return r.width&&r.height?[r.left+r.width*${fx},r.top+r.height*${fy}]:null})()`);
	const press = async (q, o) => { if (!await centre(q)) throw new Error(`not to be seen: ${q}`); await wait(); const p = await centre(q), under = await h.js(`(()=>{const e=document.elementFromPoint(${p[0]},${p[1]});return document.querySelector(${J(q)}).contains(e)?"":e?.className||e?.tagName||"nothing"})()`); if (under) throw new Error(`${q} lies under: ${under}`); await h.click(...p, o); await wait(); };
	const button = async (panel, text) => { await h.js(`(()=>{document.querySelectorAll("[data-t]").forEach(b=>delete b.dataset.t);[...document.querySelectorAll('[data-panel="${panel}"] button')].find(b=>b.textContent===${J(text)}&&b.getBoundingClientRect().width)?.setAttribute("data-t","")})()`); await press("[data-t]"); };
	const typeIn = async (q, text) => { await press(q); await h.key("Ctrl+a"); await h.type(text); await h.key("Enter"); await wait(); };
	/** A panel, by its button in the bar; "" closes the one that is open. */
	const panel = async (name) => { const now = await h.js(`${S}.prefs.panel`); if (now !== name) await press(`[data-panel-button="${name || now}"]`); if (name && !await centre(`[data-panel="${name}"]`)) throw new Error(`the panel ${name} is not shown`); };
	const at = (sample, track) => h.js(`${V}.at(${sample}${track ? `,${J(track)}` : ""})`), box = (id) => h.js(`${V}.place(${J(id)})`);
	const open = async () => { await h.press('[data-tab="sound"]'); await wait(400); if (!await h.js(`${S}.active()`)) throw new Error("the Sound view didn't open"); };
	/** What the page noted as faults, from now on. */
	const faults = async () => { await h.js(`window.__faults=[];addEventListener("error",(e)=>window.__faults.push(e.message));addEventListener("unhandledrejection",(e)=>window.__faults.push(String(e.reason?.stack??e.reason)));0`); return () => h.js("window.__faults"); };
	/** The sound of a file as ffmpeg reads it, laid out by its own time stamps from the first picture on. */
	const read = (f) => { const r = run("ffmpeg", ["-v", "error", "-i", f, "-vn", "-af", "aresample=async=1:min_hard_comp=0.0001:first_pts=0", "-f", "f32le", "-ar", String(RATE), "-ac", "1", "-"]); return new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + r.stdout.length)); };
	/** The times of all pictures of a video, in seconds, as its own stamps say. */
	const stamps = (f) => JSON.parse(run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time", "-of", "json", f]).stdout).frames.map((x) => Number(x.pts_time)).sort((a, b) => a - b);
	/** How many points of the words beside a snap line are painted, `y` down from the top of the tracks' canvas. */
	const pill = (y) => h.js(`(()=>{const c=document.querySelector(".sv-main canvas:nth-of-type(2)"),k=c.width/c.getBoundingClientRect().width,s=document.createElement("canvas").getContext("2d");s.fillStyle=getComputedStyle(document.documentElement).getPropertyValue("--sv-snap");s.fillRect(0,0,1,1);const w=s.getImageData(0,0,1,1).data,d=c.getContext("2d").getImageData(0,Math.round(${y}*k),c.width,Math.round(16*k)).data;let n=0;for(let i=0;i<d.length;i+=4)if(d[i+3]>250&&Math.abs(d[i]-w[0])+Math.abs(d[i+1]-w[1])+Math.abs(d[i+2]-w[2])<12)n++;return n})()`);
	/** So many empty, locked tracks at the end. */
	const more = (n) => h.js(`${S}.edit((d)=>{let x=d;for(let i=0;i<${n};i++){const r=${S}.edits.addTrack(x,{});x=${S}.edits.setTrack(r.doc,r.track,{lock:true}).doc}return {doc:x}},"tracks")`);
	return { pill, more, S, V, RATE, dir, has, run, get, wait, wav, coded, place, drop, ev, sound, past, centre, press, button, typeIn, panel, at, box, open, faults, read, stamps };
};
