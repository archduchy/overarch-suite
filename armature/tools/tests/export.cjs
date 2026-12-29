// 0.5.0, File > Export… of a scene: the window, MP4 and WebM read back by ffprobe, ffmpeg and the runtime itself, a PNG series and a sprite sheet, with a red box that is there in one picture only.
module.exports = async (h) => {
	const X = require("./lib-export.cjs")(h), { attempt, newScene, select, path, fs } = { ...X, path: h.path, fs: h.fs }, J = JSON.stringify, f = (n) => path.join(X.out, n);
	const N = 25, AT = 7, FPS = 24; let box;
	const only = (l) => l.map((p, i) => X.red(p, p.length % 4 === 0 && p.length === 16 * 9 * 4 ? 4 : 3) > .02 ? i : -1).filter((i) => i >= 0);
	h.note("ffprobe and ffmpeg: " + X.has);
	await attempt("the window", async () => {
		await newScene("Flash"); await h.press('[data-action="new-box"]'); await h.nap(100); box = (await h.st()).sel.layer;
		const key = (t, v) => ({ t, v, inInterp: "hold", outInterp: "hold", inEase: { speed: 0, influence: 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: false });
		await h.store(`s.apply(d=>({...d,comp:{...d.comp,fps:${FPS},length:1,loop:false,workArea:[0,1]},layers:d.layers.map(l=>l.id===${J(box)}?{...l,color:"#ff0000"}:l),statics:{...d.statics,${J(box + ".scale.x")}:3,${J(box + ".scale.y")}:4,${J(box + ".scale.z")}:3},tracks:{...d.tracks,${J(box + ".position.z")}:${J([key(0, 5000), key(AT / FPS, 0), key((AT + 1) / FPS, 5000)])}}}),"k")`);
		await h.store(`s.setTime(${AT}/${FPS});s.setSelection({keys:[],layer:null,props:[]})`);
		const before = J(await h.doc()), undo = (await h.st()).undo; await X.open();
		h.check("it offers MP4 first, the whole scene, Full HD, the scene's own rate", J([await X.get("kind"), await X.get("size"), await X.get("rate"), await X.get("part")]) === J(["mp4", "1920x1080", "own", null]), await X.says()); h.check("it says how much comes out", await X.says() === "25 pictures, 1.04 s", await X.says());
		const pic = () => h.js(`(async()=>{const c=document.querySelector(".export-pic"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let r=0,clear=0;for(let i=0;i<d.length;i+=4){if(d[i]>110&&d[i+1]<70&&d[i+2]<70)r++;if(d[i+3]===0)clear++}return[r/(d.length/4),clear/(d.length/4),c.width/c.height]})()`);
		await h.nap(300); const p = await pic(); h.check("the small picture shows the moment shown, with the box", p[0] > .02 && p[1] === 0 && Math.abs(p[2] - 16 / 9) < .02, p); await h.shot("dialog-dark");
		h.check("a video can't be see-through", !await h.js(`[...document.querySelector('[data-export="back"]').options].some(o=>o.value==="none")`)); await X.set({ kind: "series" }); await h.nap(200); const q = await pic(); h.check("a PNG series is see-through at first, and the picture shows it", await X.get("back") === "none" && q[1] > .5, q);
		await X.set({ kind: "sheet" }); h.check("a sheet: small pictures, 12 a second", J([await X.get("size"), await X.get("rate")]) === J(["256x256", "12"]) && await X.says() === "13 pictures, 4 across and 4 down: 1024 × 1024", await X.says()); await h.nap(200); await h.shot("dialog-sheet-dark");
		await X.set({ columns: "13" }); h.check("in one row", await X.says() === "13 pictures, 13 across and 1 down: 3328 × 256", await X.says()); await X.set({ columns: "0" }); h.check("no columns can't be", await h.js(`document.querySelector('[data-export="go"]').disabled`), await X.says()); await X.set({ columns: "", size: "own", w: "8000", h: "8000" }); h.check("a giant sheet is refused before it starts", /too large/.test(await X.says()) && await h.js(`document.querySelector('[data-export="go"]').disabled`), await X.says()); await X.set({ size: "256x256" });
		await X.set({ kind: "mp4", size: "own", w: "641", h: "360" }); h.check("an odd width is no video", /even/.test(await X.says()), await X.says()); await X.set({ w: "15" }); h.check("15 is too small", /from 16 to 8192/.test(await X.says())); await X.set({ size: "1920x1080" });
		await h.press('[data-export="cancel"]'); await h.nap(150); h.check("Cancel: nothing asked, nothing made, nothing changed", !(await h.modal()).length && !h.seen.save.length && !X.list().length && J(await h.doc()) === before && (await h.st()).undo === undo);
		await X.open(); await h.key("Escape"); await h.nap(150); h.check("Escape closes it too", !(await h.modal()).length); await X.open(); await X.go(); await h.nap(300); h.check("no place picked: nothing made", !X.list().length && h.seen.save.length === 1, h.seen.save); h.check("the dialog has the scene's name", /Flash\.mp4$/.test(h.seen.save[0]?.defaultPath ?? ""));
	});
	const film = async (kind, codec, name) => {
		const said = await X.make({ kind, size: "1280x720" }, f(name)); h.check(`${kind}: done, and it says where`, said.includes(`Exported ${name}`) && said.includes(X.out) && /25 pictures, 1\.04 s, 1280 × 720/.test(said), said); h.check(`${kind}: only the file is there`, J(X.list()) === J([name]), X.list());
		if (X.has) { const p = X.probe(f(name)); h.check(`${kind}: ffprobe reads 25 pictures, 1.04 s, 1280 x 720`, p.codec === codec && p.w === 1280 && p.h === 720 && p.frames === N && Math.abs(p.length - N / FPS) < .02 && p.err === "", p); const l = X.pictures(f(name), 160, 90); h.check(`${kind}: the box is in picture ${AT} only`, l.length === N && J(only(l)) === J([AT]), [l.length, only(l)]); }
		const v = await X.play(f(name), [.1, (AT + .5) / FPS, .9]); h.check(`${kind}: the runtime plays it, and the box is there when it should be`, v.w === 1280 && v.h === 720 && Math.abs(v.length - N / FPS) < .02 && v.red[0] === 0 && v.red[1] > .02 && v.red[2] === 0, v); fs.renameSync(f(name), path.join(X.out, "..", name));
	};
	await attempt("mp4", () => film("mp4", "h264", "Flash.mp4")); await attempt("webm", () => film("webm", "vp9", "Flash.webm"));
	await attempt("series", async () => {
		const said = await X.make({ kind: "series", size: "own", w: "320", h: "180", shadow: false }, X.out); h.check("series: a folder with its name", said.includes("Exported Flash") && J(X.list()) === J(["Flash"]), said); const l = X.list(f("Flash")); h.check("series: 25 numbered pictures", l.length === N && l[0] === "Flash 0001.png" && l[N - 1] === "Flash 0025.png", l.slice(0, 3));
		const all = l.map((n) => X.image(path.join(f("Flash"), n))); h.check("series: each 320 x 180", all.every((p) => p.w === 320 && p.h === 180)); const seen = all.map((p, i) => X.red(p.b, 4) > .02 ? i : -1).filter((i) => i >= 0); h.check(`series: the box is in picture ${AT} only`, J(seen) === J([AT]), seen);
		const p = all[AT].b; h.check("series: see-through round the box, solid on it", p[3] === 0 && all[0].b.every((v) => v === 0) && p.some((v, i) => i % 4 === 3 && v === 255), [p[3]]);
		const again = await X.make({ kind: "series" }, X.out); h.check("series: a second one goes beside the first", again.includes("Exported Flash 2") && J(X.list()) === J(["Flash", "Flash 2"]) && /taken or in use/.test(again), again);
	});
	await attempt("sheet", async () => {
		const said = await X.make({ kind: "sheet", size: "128x128", rate: "own", columns: "" }, f("Sheet.png")); h.check("sheet: done", said.includes("Exported Sheet.png"), said); const s = X.image(f("Sheet.png")); h.check("sheet: 5 by 5 pictures of 128", s.w === 640 && s.h === 640, [s.w, s.h]);
		const seen = Array.from({ length: N }, (_, i) => X.red(X.part(s, i % 5 * 128, Math.floor(i / 5) * 128, 128, 128).b, 4) > .02 ? i : -1).filter((i) => i >= 0); h.check(`sheet: the box is in picture ${AT} only`, J(seen) === J([AT]), seen);
	});
	await attempt("rate and part", async () => {
		await h.store(`s.apply(d=>({...d,comp:{...d.comp,workArea:[${AT}/${FPS},12/${FPS}]}}),"k")`); await X.open(); h.check("with a work area it takes that", await X.get("part") === "work"); await X.set({ kind: "mp4", size: "own", w: "320", h: "180", rate: "12" }); h.check("6 frames of 24 are 3 pictures at 12", await X.says() === "3 pictures, 0.25 s", await X.says()); await X.set({ part: "all" }); h.check("all of it", await X.says() === "13 pictures, 1.08 s", await X.says()); await X.set({ part: "work", rate: "60" });
		h.queue.save.push(f("Part.mp4")); await X.go(); const said = await X.end(); if (X.has) { const p = X.probe(f("Part.mp4")), l = X.pictures(f("Part.mp4"), 160, 90); h.check("60 a second out of 24: 13 pictures, the box in the first three", p.frames === 13 && J(only(l)) === J([0, 1, 2]), [p, only(l), said]); }
	});
	await attempt("sizes", async () => {
		await h.store(`s.apply(d=>({...d,comp:{...d.comp,workArea:[0,3/${FPS}]}}),"k")`);
		for (const kind of ["mp4", "webm"]) for (const [w, hh, must] of [[3840, 2160, true], [1080, 1920, true], [16, 16, false], [5120, 2880, false], [8192, 8192, false]]) {
			const n = `${kind} ${w}.${kind}`, t = Date.now(), m = await X.make({ kind, part: "work", rate: "own", size: "own", w: String(w), h: String(hh) }, f(n)), made = m.includes("Exported " + n), p = made && X.has ? X.probe(f(n)) : null;
			h.check(`${kind} ${w} x ${hh}: ${must ? "" : "a sound file, or a sentence and no file"}`, made ? !p || p.w === w && p.h === hh && p.frames === 4 && p.err === "" : !must && /did not work/.test(m) && !fs.existsSync(f(n)), [m.split("\n").slice(0, 2), p, Date.now() - t]);
		}
	});
	h.check("the scene is as it was, and nothing half is left", (await h.doc()).layers.length >= 1 && !fs.readdirSync(X.out).some((n) => /half/.test(n)), fs.readdirSync(X.out));
};
