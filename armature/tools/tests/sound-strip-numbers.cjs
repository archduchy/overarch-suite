// A sound that was changed under the keyframes, measured everywhere it goes: its length on the strip, its drawn waveform, the sound of the exported video, and what Roblox Studio is told; and that the sound's file stays as it is, byte for byte.
const J = JSON.stringify;
module.exports = async (h) => {
	const T = await require("./lib-strip.cjs")(h), { X, S, L, RATE, sha, bytes, wait, clip, part, card } = T, { attempt } = require("./lib.cjs")(h), { fs, path } = h, R = await X.get("sound-roblox.mjs"), E = require("./lib-export.cjs")(h); await T.front("timeline");
	const near = (a, b, by) => Math.abs(a - b) <= by, type = (name, text) => X.typeIn(`.sound-card [aria-label="${name}"]`, text), open = async () => { const p = await part(0); await h.click(...p); await h.click(...p, { count: 2 }); await wait(250); }, button = async (text) => { await h.js(`(()=>{document.querySelectorAll("[data-t]").forEach(e=>delete e.dataset.t);[...document.querySelectorAll(".sound-card button")].find(e=>e.textContent===${J(text)}).setAttribute("data-t","")})()`); await X.press("[data-t]"); };
	/** One sound alone on the timeline, from 1 s on. */
	const one = async () => { await T.fresh(); await h.js(`${S}.edit((d)=>${S}.edits.removeClips(d,${S}.sound().clips.slice(1).map((c)=>c.id)),"one")`); await wait(); await open(); };
	/** Where the loudest column of the drawn waveform is, in samples from the start of the clip. */
	const drawn = async () => { const c = await clip(0), b = await h.js(`${L}.box(${J(c.id)})`), px = (await T.at(0)).px, x = await h.js(`(()=>{const c=document.querySelector(".tl-lane canvas"),r=c.getBoundingClientRect(),k=c.width/r.width,x0=Math.round((${b.x}-r.left)*k)+1,w=Math.round((${b.right - b.x})*k)-2,y0=Math.round((${b.body}-r.top)*k)+1,n=Math.round((${b.low - b.body})*k)-2,d=c.getContext("2d").getImageData(x0,y0,w,n).data,g=(x,y)=>{const i=(y*w+x)*4;return d[i]+d[i+1]+d[i+2]},base=g(w-3,2);let best=0,at=0;for(let x=8*k|0;x<w-8*k;x++){let s=0;for(let y=0;y<n;y++)if(Math.abs(g(x,y)-base)>60)s++;if(s>best){best=s;at=x}}return [(at+1)/k,best]})()`); return { at: x[0] / px, tall: x[1], px }; };
	const loudest = (l) => { let m = 0, at = 0; for (let i = 0; i < l.length; i++) if (Math.abs(l[i]) > m) { m = Math.abs(l[i]); at = i; } return { at, loud: m }; }, end = (l, over = .002) => { for (let i = l.length - 1; i > 0; i--) if (Math.abs(l[i]) > over) return i; return 0; };
	const video = async (kind) => { const to = path.join(E.out, `Strip.${kind}`); fs.rmSync(to, { force: true }); const said = await E.make({ kind, sound: true, size: "own", w: "320", h: "180" }, to); if (!said.includes("Exported")) throw new Error(`no video: ${said}`); return X.read(to); };

	const CASES = [
		["as it came in", async () => {}, { length: 1, speed: 1, hit: .25, exact: true }],
		["an octave higher", () => type("Pitch", "12"), { length: .5, speed: 2, hit: .125, exact: true }],
		["five half tones lower", () => type("Pitch", "-5"), { length: 2 ** (5 / 12), speed: 2 ** (-5 / 12), hit: .25 * 2 ** (5 / 12), exact: true }],
		["half as fast", () => type("Speed", "0.5"), { length: 2, speed: .5, hit: .5, exact: true }],
		["twice as fast with its pitch kept", async () => { await type("Speed", "2"); await button("Keep Pitch"); }, { length: .5, hit: .125, exact: false }],
		["shortened at both ends", async () => { await X.typeIn('.sound-card [aria-label="Length, ms"]', "500"); }, { length: .5, speed: 1, hit: .25, exact: true }]
	];
	for (const [name, change, want] of CASES) await attempt(name, async () => {
		await one(); await change(); await wait(300); const c = await clip(0), hit = c.at + want.hit * RATE, d = await drawn(); h.check(`${name}: the length`, near(c.length, want.length * RATE, 2), c); h.check(`${name}: the strip is as long`, await h.js(`(()=>{const b=${L}.box(${J(c.id)});return (b.right-b.x)})()`).then((w) => near(w / d.px, c.length, 1 / d.px)));
		h.check(`${name}: the drawn click is where the heard one is`, near(d.at, want.hit * RATE, 3 / d.px) && d.tall > 3, [d, want.hit * RATE]);
		const v = R.layoutOf(await h.doc(), { part: "all" }).voices; h.check(`${name}: Roblox plays it from the same time, as long and as fast`, v.length === 1 && (want.speed === undefined ? true : near(v[0].start, c.at / RATE, 1e-4) && near(v[0].length, c.length / RATE, 1e-4) && near(v[0].speed, want.speed, 1e-3)), v[0]); h.check(`${name}: and ${want.exact ? "nothing is missing there" : "what is missing there is said"}`, (v[0].exact === true) === want.exact && (want.exact ? !/In Roblox/.test(await card()) : /In Roblox: .+/.test(await card())), [v[0].exact, (await card()).slice(-200)]);
		if (!X.has) { h.note("no ffmpeg here: the video is not measured"); return; }
		const l = await video("mp4"), p = loudest(l); h.note(`${name}: in the video the click is ${p.at - hit} samples from its place, the last sound at ${end(l)}`); h.check(`${name}: in the exported video the click is at its time, within 2 ms`, near(p.at, hit, 96) && p.loud > .15, [p, hit]); h.check(`${name}: and nothing sounds outside the clip`, end(l) < c.at + c.length + 480 && l.slice(0, Math.max(0, c.at - 480)).every((x) => Math.abs(x) < .01), end(l));
	});
	await attempt("the sound itself", async () => {
		const f = (await T.sound()).files[0]; h.check("its entry names the same bytes, as long as at first", f.sha === sha && f.frames === RATE, f); await h.key("Escape"); await h.key("Ctrl+Shift+s"); await h.until(`!!document.querySelector(".modal input")`, 8000); await h.type("Strip"); await h.key("Enter"); await h.until("!!__animator.file.path()", 8000); await wait(400);
		const kept = path.join(path.dirname(await h.js("__animator.file.path()")), "assets", `${sha}.wav`); h.check("what is saved beside the animation is the sound as it came in", fs.existsSync(kept) && Buffer.compare(fs.readFileSync(kept), bytes) === 0, kept);
		h.check("the file on the disk is untouched", Buffer.compare(fs.readFileSync(path.join(X.dir, "Hit.wav")), bytes) === 0);
	});
	const bad = await T.faults(); h.check("no faults in the page", bad.length === 0, bad);
};
