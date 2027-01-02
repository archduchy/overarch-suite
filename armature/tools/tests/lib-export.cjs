// Helpers for the tests of File > Export…: driving its window, and reading the files back without the app: with ffprobe and ffmpeg where they are, and in a window of its own.
const { spawnSync } = require("node:child_process"), J = JSON.stringify;
module.exports = (h) => {
	const L = require("./lib-studio.cjs")(h), { fs, path } = h, out = path.join(process.env.R6T_OUT, "exports"); fs.mkdirSync(out, { recursive: true });
	const run = (exe, args) => { const r = spawnSync(exe, args, { maxBuffer: 1 << 29, windowsHide: true }); return r.error ? null : r; };
	const has = !!run("ffprobe", ["-version"]) && !!run("ffmpeg", ["-version"]);
	const open = async () => { await L.menu("/^Export…/"); if (!await h.until(`!!document.querySelector('[data-dialog="export"] canvas')`, 20000)) throw new Error("no export window: " + await h.modal()); await h.nap(120); };
	const set = async (o) => { for (const [k, v] of Object.entries(o)) { await h.js(`(()=>{const n=document.querySelector('[data-dialog="export"] [data-export="${k}"]');if(n.type==="checkbox"){if(n.checked!==${J(v)})n.click();return}n.value=${J(v)};if(n.value!==${J(String(v))})throw new Error("no such choice: ${k} ${v}");n.dispatchEvent(new Event("input",{bubbles:true}));n.dispatchEvent(new Event("change",{bubbles:true}))})()`); } await h.nap(80); };
	const get = (k) => h.js(`(()=>{const n=document.querySelector('[data-dialog="export"] [data-export="${k}"]');return n&&n.offsetParent?n.type==="checkbox"?n.checked:n.value:null})()`);
	const says = () => h.js(`document.querySelector('[data-dialog="export"] .export-says').textContent`);
	const go = async () => { if (await get("kind") === "roblox" && !await h.until(`!document.querySelector('[data-dialog="export"] [data-export="go"]').disabled`, 60000)) throw new Error("not to be exported: " + await says()); await h.press('[data-dialog="export"] [data-export="go"]'); };
	/** Waits for the end: the title and text of the message, or "" when it was stopped. The message is closed. */
	const end = async (ms = 60000) => {
		// between the windows there are moments with none: the end is a message, or nothing at all for a second
		for (let t = Date.now(), quiet = 0; Date.now() - t < ms && quiet < 10; await h.nap(100)) { const d = await h.js(`document.querySelector('[data-dialog="message"]')?"message":document.querySelector(".modal")?"busy":""`); if (d === "message") break; quiet = d ? 0 : quiet + 1; }
		const m = (await h.modal()).join("\n"); const has = await h.js(`[...document.querySelectorAll(".modal .buttons button")].map(b=>b.textContent)`), end = has.includes("Close") ? "Close" : null; if (m && !end) throw new Error("not a message: " + m); if (m) await h.press(".modal .buttons button", end); await h.nap(150); return m;
	};
	/** Exports what is open. `to`: the file (for a series the folder it goes in). */
	const make = async (o, to) => { await open(); await set(o); h.queue[o.kind === "series" ? "open" : "save"].push(to); await go(); return end(); };
	const probe = (f) => { const r = run("ffprobe", ["-v", "error", "-count_frames", "-show_streams", "-show_format", "-of", "json", f]), j = JSON.parse(r.stdout || "{}"), s = j.streams?.[0] ?? {}; return { codec: s.codec_name, w: s.width, h: s.height, frames: Number(s.nb_read_frames), length: Number(j.format?.duration), rate: s.avg_frame_rate, err: String(r.stderr).slice(0, 200) }; };
	/** All pictures of a video, small, as bytes in red, green, blue. */
	const pictures = (f, w, hh) => { const r = run("ffmpeg", ["-v", "error", "-i", f, "-fps_mode", "passthrough", "-vf", `scale=${w}:${hh}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]), n = w * hh * 3, l = []; for (let i = 0; i + n <= r.stdout.length; i += n) l.push(r.stdout.subarray(i, i + n)); return l; };
	/** How much of a picture (0 to 1) is clearly red. */
	const red = (p, step = 3) => { let n = 0; for (let i = 0; i < p.length; i += step) if (p[i] > 110 && p[i + 1] < 70 && p[i + 2] < 70) n++; return n / (p.length / step); };
	const image = (f) => { const i = h.electron.nativeImage.createFromPath(f), s = i.getSize(), b = i.toBitmap(), o = Buffer.alloc(b.length); for (let k = 0; k < b.length; k += 4) { o[k] = b[k + 2]; o[k + 1] = b[k + 1]; o[k + 2] = b[k]; o[k + 3] = b[k + 3]; } return { w: s.width, h: s.height, b: o }; };
	const part = (p, x, y, w, hh) => { const o = Buffer.alloc(w * hh * 4); for (let r = 0; r < hh; r++) p.b.copy(o, r * w * 4, ((y + r) * p.w + x) * 4, ((y + r) * p.w + x + w) * 4); return { w, h: hh, b: o }; };
	/** The same file by the app's own runtime, as any page would play it: its length and size, and how red it is at these times. */
	const play = async (f, times) => {
		const w = new h.electron.BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { backgroundThrottling: false } }), page = path.join(out, "play.html"); fs.writeFileSync(page, "<video muted preload=auto></video>");
		try {
			await w.loadFile(page);
			return await w.webContents.executeJavaScript(`(async()=>{const v=document.querySelector("video");v.src=${J(require("node:url").pathToFileURL(f).href)};await new Promise((r,x)=>{v.onloadeddata=r;v.onerror=()=>x(new Error("can't be played: "+v.error?.message))});const o={w:v.videoWidth,h:v.videoHeight,length:v.duration,red:[]};
			const c=document.createElement("canvas");c.width=160;c.height=90;const g=c.getContext("2d",{willReadFrequently:true});for(const t of ${J(times)}){v.currentTime=t;await new Promise(r=>v.onseeked=r);await new Promise(r=>setTimeout(r,60));let k=0;try{g.drawImage(v,0,0,160,90);const d=g.getImageData(0,0,160,90).data;for(let i=0;i<d.length;i+=4)if(d[i]>110&&d[i+1]<70&&d[i+2]<70)k++}catch(e){k=String(e)}o.red.push(typeof k==="string"?k:k/14400)}return o})()`);
		} catch (e) { return { err: String(e).slice(0, 200) }; } finally { w.destroy(); }
	};
	const list = (d = out) => fs.readdirSync(d).filter((n) => n !== "play.html").sort();
	return { ...L, out, has, open, set, get, says, go, end, make, probe, pictures, red, image, part, play, list };
};
