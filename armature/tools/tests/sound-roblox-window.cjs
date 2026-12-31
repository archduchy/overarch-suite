// Sound view > To Roblox Studio… in the real window: ids typed and refused, baking a clip that Roblox can't copy, the mixed sound, the file for Studio, undo, and stopping halfway. Never a sound, never the network.
module.exports = async (h) => {
	const X = require("./lib-export.cjs")(h), { attempt, K, P } = X, { fs, path } = h, J = JSON.stringify, f = (n) => path.join(X.out, n), D = `document.querySelector('[data-dialog="sound-roblox"]')`;
	const get = (name) => import(require("node:url").pathToFileURL(path.join(process.env.R6T_APP, "out", "shared", name)).href), W = await get("sound-wav.mjs"), S = await get("sound.mjs"), R = await get("sound-roblox.mjs");
	const RATE = 48000, N = 12000, x = new Float32Array(N); for (let i = 0; i < 400; i++) x[3000 + i] = .7 * Math.exp(-i / 90) * Math.cos(i * .35);
	const wav = Buffer.from(W.writeWav([x], { bits: 24 })), sha = require("node:crypto").createHash("sha256").update(wav).digest("hex");
	const clip = (o) => S.make("clip", { track: "t1", file: "f1", length: N, ...o }), sound = (clips) => ({ ...S.soundOf({}), files: [S.make("file", { id: "f1", sha, name: "Click <b>&", ext: "wav", frames: N, channels: 1, hits: [[3000, 1]] })], tracks: [S.make("track", { id: "t1", name: "Clicks" })], clips });
	const start = async (clips) => {
		await X.fresh({ [P]: [K(0, 0), K(1, 40)] }, { fps: 30, length: 2, workArea: [0, 2] });
		await h.js(`(async()=>{const A=await import(new URL("./studio/sound-audio.js",document.querySelector('script[type="module"]').src.replace(/assets\\/.*/,"")).href);const b=Uint8Array.from(atob(${J(wav.toString("base64"))}),c=>c.charCodeAt(0));await A.addBytes(${J(sha)},b,"wav");if(!document.querySelector('link[href*="sound-roblox"]')){const l=document.createElement("link");l.rel="stylesheet";l.href="./look/sound-roblox.css";document.head.append(l)}})()`);
		await h.store(`s.apply(d=>({...d,sound:${J(sound(clips))}}),"k")`); await h.nap(200);
	};
	const open = async () => { await h.js("void window.__animator.studio.sound.toRoblox()"); if (!await h.until(`!!${D}`, 5000)) throw new Error("no window: " + await h.modal()); await h.nap(600); };
	/** The window as a picture for somebody to look at, dark and light. */
	const pictures = async (name) => { for (const theme of ["dark", "light"]) { await h.js(`Look.theme(${J(theme)})`); await h.nap(400); h.note(`picture: ${path.basename(await h.shot(`sounds to roblox ${name} ${theme}`))}`); } await h.js("Look.theme(\"dark\")"); await h.nap(300); };
	const says = () => h.js(`${D}?.querySelector(".rbx-says").textContent`), type = (id, v) => h.js(`(()=>{const n=${D}.querySelector('[data-id="${id}"]');n.focus();n.value=${J(v)};n.dispatchEvent(new Event("change",{bubbles:true}))})()`);
	const pick = (name, v) => h.js(`(()=>{const n=${D}.querySelector('[data-rbx="${name}"]');n.value=${J(v)};n.dispatchEvent(new Event("change",{bubbles:true}))})()`), press = (sel, text) => h.press(`[data-dialog="sound-roblox"] ${sel}`, text), files = async () => (await h.doc()).sound.files;
	const idle = () => h.until(`!${D}?.querySelector(".meter:not([hidden])")`, 60000);
	await attempt("ids", async () => {
		await start([clip({ id: "c1", at: 9600 })]); await open(); const text = await h.js(`${D}.innerText`); h.check("the sound stands there with its name as it is, and without an id", text.includes("Click <b>&") && /1 without/.test(text) && /1 sound has no ID yet/.test(text), text);
		h.note(`linked: ${await h.js(`!!document.querySelector('link[href$="sound-roblox.css"]')`)}, library joined: ${await h.js("typeof window.sounds.robloxLibrary")}`);
		await pictures("ids");
		await type("f1", "https://evil.example/123"); h.check("what is no id is refused with a sentence", /That is no ID/.test(await h.js(`${D}.querySelector(".err").textContent`)) && (await files())[0].roblox === null);
		await type("f1", " rbxassetid://9114223170 "); h.check("a pasted id is kept in the document", (await files())[0].roblox === 9114223170); h.check("the line about missing ids is gone", !/no ID yet/.test(await says()), await says());
		const box = await h.js(`(()=>{const b=${D},r=b.getBoundingClientRect();return{over:[...b.querySelectorAll("*")].filter(n=>n.offsetParent&&!n.closest(".meter")&&n.getBoundingClientRect().right>r.right+1).length,wide:b.scrollWidth-b.clientWidth,h:r.height,win:innerHeight}})()`); h.check("nothing sticks out of the window", box.over === 0 && box.wide <= 0 && box.h < box.win, box);
		await press('[data-rbx="cancel"]'); await h.nap(400); await h.key("Ctrl+z"); h.check("undo takes the id away again", (await files())[0].roblox === null);
	});
	await attempt("the file", async () => {
		await start([clip({ id: "c1", at: 9600 })]); await open(); await type("f1", "9114223170"); const to = f("Arm sounds.rbxmx"); h.queue.save.push(to); await press('[data-rbx="save"]'); const said = await X.end(); h.check("it says what to do in Studio", /ReplicatedStorage/.test(said) && /AnimationId/.test(said), said);
		const t = fs.readFileSync(to, "utf8"); h.check("animation, sound with its id, timings and player are in the file", t.includes('class="KeyframeSequence"') && t.includes("<uri>rbxassetid://9114223170</uri>") && t.includes("Click &lt;b&gt;&amp;amp;") === false && t.includes("Click &lt;b&gt;&amp;") && t.includes("Hit = 0.2625") && t.includes("Sounds.start"), t.slice(0, 400));
		{ // the same document on the disk, through Claude's tool: letter for letter the same file
			const where = JSON.parse((await h.mcp("new_animation", { name: "Same", ops: [] })).text).path; const saved = await h.js(`(async()=>{const {app}=await import(new URL("./studio/app.js",document.querySelector('script[type="module"]').src.replace(/assets\\/.*/,"")).href);return app.serialize(window.__animator.store.doc)})()`); fs.writeFileSync(where, saved); let r = JSON.parse((await h.mcp("export_file", { path: where, what: "roblox" })).text); for (let i = 0; r.running && i < 60; i++) { await h.nap(300); r = JSON.parse((await h.mcp("export_status", {})).text); }
			h.check("export_file roblox: into Exports beside the document, the same file as the button's", r.path && path.dirname(r.path) === path.join(path.dirname(where), "Exports") && fs.readFileSync(r.path, "utf8") === t && /ReplicatedStorage/.test(r.about) && !r.missing, r);
			const d = JSON.parse(saved); d.sound.files[0].roblox = null; fs.writeFileSync(where, J(d)); r = JSON.parse((await h.mcp("export_file", { path: where, what: "roblox", priority: "Movement", mixed: true })).text); for (let i = 0; r.running && i < 60; i++) { await h.nap(300); r = JSON.parse((await h.mcp("export_status", {})).text); }
			const u = r.path ? fs.readFileSync(r.path, "utf8") : ""; h.check("mixed, with a priority: said that it has no id, beside the first file", /no Roblox id/.test((r.missing ?? []).join()) && u.includes('<token name="Priority">1</token>') && u.includes("Mixed = true") && fs.readdirSync(path.dirname(r.path)).length === 2, r); const no = await h.mcp("export_file", { path: where, what: "wav", mixed: true }); h.check("mixed is refused for anything else", no.isError && no.text.startsWith("refused: "), no.text);
		}
		h.check("no half file is left", !fs.readdirSync(X.out).some((n) => /half/.test(n)));
	});
	await attempt("baking", async () => {
		await start([clip({ id: "c1", at: 9600, reverse: true }), clip({ id: "c2", at: 48000 })]); await open(); h.check("what Roblox can't copy is said, with Bake beside it", /played backwards/.test(await h.js(`${D}.querySelector(".rbx-bake").innerText`)));
		const to = f("Back.wav"); h.queue.save.push(to); await press(".rbx-bake .btn"); await idle(); await h.nap(300); const l = await files(), b = l.find((x) => x.source?.place === R.BAKED); h.check("the baked sound is known to the document, by its place and its fingerprint", !!b && b.path === to && b.sha === require("node:crypto").createHash("sha256").update(fs.readFileSync(to)).digest("hex"), { l, says: await says() });
		const r = W.readWav(new Uint8Array(fs.readFileSync(to))), c = r.channels[0]; let top = 0; for (let i = 0; i < c.length; i++) if (Math.abs(c[i]) > Math.abs(c[top])) top = i; h.check("it is the clip backwards: as long, with its peak at the mirrored place", c.length === N && Math.abs(top - (N - 1 - 3000)) <= 1, { n: c.length, top });
		h.check("the list has it now, waiting for its id", /Baked/.test(await h.js(`${D}.querySelector(".rbx-bake").innerText`)) && !!await h.js(`!!${D}.querySelector('[data-id="${b?.id}"]')`)); await pictures("baked"); await type(b.id, "123456789"); const a = R.layoutOf(await h.doc()).voices[0]; h.check("the id goes to the baked sound, and the layout plays that one", a.roblox === 123456789 && a.baked && a.start === .2, a);
		await press('[data-rbx="cancel"]');
	});
	await attempt("several at once, and stopping", async () => {
		await start([clip({ id: "c1", at: 9600, reverse: true }), clip({ id: "c2", at: 48000, reverse: true, volume: -6 })]); await open(); h.queue.open.push(X.out); await press('[data-rbx="bake-all"]'); await idle(); await h.nap(300); const said = await says(), made = (await files()).filter((x) => x.source?.place === R.BAKED);
		h.check("both are baked into one folder, under names of their own", made.length === 2 && made.every((x) => fs.existsSync(x.path)) && made[0].path !== made[1].path && path.dirname(made[0].path) === path.dirname(made[1].path), { said, made }); await press('[data-rbx="cancel"]'); await h.nap(300);
		await start([clip({ id: "c1", at: 9600, reverse: true })]); await open(); await h.js(`(()=>{const p=${D}.querySelector(".rbx-bake .btn");const M=new MutationObserver(()=>{if(!${D}.querySelector(".meter").hidden){M.disconnect();${D}.querySelector('[data-rbx="cancel"]').click()}});M.observe(${D}.querySelector(".meter"),{attributes:true})})()`); const to = f("Never.wav"); h.queue.save.push(to); await press(".rbx-bake .btn"); await idle(); await h.nap(500);
		h.check("Cancel while it works ends it: no file, no half file, the window stays", !fs.existsSync(to) && !fs.readdirSync(X.out).some((n) => /half/.test(n)) && /Stopped/.test(await says()) && (await files()).length === 1, await says()); h.queue.save.length = 0; await press('[data-rbx="cancel"]');
	});
	await attempt("mixed", async () => {
		await start([clip({ id: "c1", at: 9600 }), clip({ id: "c2", at: 48000 })]); await open(); await pick("mixed", "mix"); const to = f("Mix.wav"); h.queue.save.push(to); await press('[data-rbx="mix"]'); await idle(); await h.nap(200); const r = W.readWav(new Uint8Array(fs.readFileSync(to))); h.check("the mixed sound is as long as the animation", r.channels[0].length === 2 * RATE, { n: r.channels[0].length, says: await says() });
		await type("mix", "555666777"); const m = (await h.doc()).sound.master; h.check("its id is kept with the fingerprint of this mix", m.roblox === 555666777 && m.robloxOf === R.layoutOf(await h.doc(), { mixed: true }).print, m);
		await h.store(`s.apply(d=>({...d,sound:{...d.sound,clips:d.sound.clips.map(c=>({...c,volume:-3}))}}),"k")`); await h.nap(200); h.check("after a change it asks for the new mix", /no longer what you hear/.test(await h.js(`${D}.querySelector(".rbx-notes").textContent`)) && await h.js(`${D}.querySelector('[data-id="mix"]').value`) === ""); await pick("mixed", "each"); await press('[data-rbx="cancel"]');
	});
	await attempt("nothing there", async () => { await start([]); await h.js("void window.__animator.studio.sound.toRoblox()"); await h.nap(400); h.check("without a sound it says so", /no sound in this project/i.test((await h.modal()).join(" "))); await h.press(".modal .buttons button", "OK"); });
};
