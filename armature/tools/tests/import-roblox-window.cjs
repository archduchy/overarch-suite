// File > Import from Roblox…, the window: what it shows in a low window, with a file that can't be read, with files dropped on it and across its three ways, and its button in the Files panel. Open Studio is the stand-in.
const path = require("node:path"), PLAN = (out) => path.join(out, "studio-plan.json");
module.exports = async (h) => {
	const { fs, nap } = h, J = JSON.stringify, OUT = process.env.R6T_OUT, dir = path.join(OUT, "files"); fs.mkdirSync(dir, { recursive: true });
	const put = (n, b) => { const f = path.join(dir, n); fs.writeFileSync(f, b); return f; }, model = (...c) => `<roblox version="4">${c.join("")}</roblox>`;
	const pose = (name, turn, kids = "") => { const c = Math.cos(turn), s = Math.sin(turn), v = { X: 0, Y: 0, Z: 0, R00: 1, R01: 0, R02: 0, R10: 0, R11: c, R12: -s, R20: 0, R21: s, R22: c }; return `<Item class="Pose" referent="p"><Properties><string name="Name">${name}</string><CoordinateFrame name="CFrame">${Object.entries(v).map(([k, x]) => `<${k}>${x}</${k}>`).join("")}</CoordinateFrame></Properties>${kids}</Item>`; };
	const clip = (name, times = [0, .5, 1]) => `<Item class="KeyframeSequence" referent="s"><Properties><string name="Name">${name}</string><bool name="Loop">false</bool><token name="Priority">2</token></Properties>${times.map((k) => `<Item class="Keyframe" referent="k"><Properties><float name="Time">${k}</float></Properties>${pose("HumanoidRootPart", 0, pose("Torso", 0, pose("Right Arm", k)))}</Item>`).join("")}</Item>`;
	const pack = put("Pack.rbxmx", model(clip("Wave"), clip("Kick"), clip("Nod"))), one = put("Wave.rbxmx", model(clip("Wave"))), zero = put("Zero.rbxmx", model(clip("Nothing", []))), bad = put("Broken.rbxmx", "hello"), notes = put("notes.txt", "x");
	const big = put("Big.rbxmx", model(...Array.from({ length: 40 }, (_, i) => clip(`A very long animation name, number ${i}, that goes on and on`))));
	const still = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1], row = (name) => ({ name, where: `ServerStorage.${name}`, kind: "keyframes", parts: ["Torso", "Right Arm"], length: .5, keys: 2 });
	fs.writeFileSync(PLAN(OUT), J({ lists: [[{ id: "a", mode: "Edit", name: "Arena (placeId: 11)", placeId: 11 }, { id: "b", mode: "Edit", name: "Lobby (placeId: 22)", placeId: 22 }]], answer: { list: [row("Punch"), row("Dash")], ids: [], count: 2, idCount: 0, animation: { name: "Punch", loop: false, priority: 2, frames: [[0, { Torso: still }, []]] } } }));

	const D = `document.querySelector('.modal [data-dialog="import-roblox"]')`;
	const quiet = async () => { await h.until(`!${D}||${D}.getAttribute("aria-busy")!=="true"`, 8000); await nap(120); };
	const shut = async () => { for (let i = 0; i < 3 && await h.js(`!!document.querySelector(".modal")`); i++) { await h.key("Escape"); await nap(250); } };
	const open = async () => { await shut(); await h.js(`[...document.querySelectorAll(".menu-item")].find(e=>/Import from Roblox/.test(e.textContent)).click()`); await h.until(`!!${D}`, 5000); await quiet(); };
	const choose = async (f) => { h.queue.open.push(f); await h.press(`[data-dialog="import-roblox"] [data-import="file"]`); await nap(100); await quiet(); };
	const way = async (w) => { await h.press(`[data-dialog="import-roblox"] [data-way="${w}"]`); await nap(100); await quiet(); };
	const drop = async (...files) => { for (const type of ["dragEnter", "dragOver", "drop"]) await h.send("Input.dispatchDragEvent", { type, x: 300, y: 250, data: { items: [], files, dragOperationsMask: 1 } }); await nap(700); await quiet(); };
	const seen = () => h.js(`(()=>{const d=${D};if(!d)return null;const q=(s)=>d.querySelector(s);return{rows:d.querySelectorAll(".rbx-found .rbx-place").length,ticked:[...d.querySelectorAll(".rbx-found input:checked")].map(i=>+i.value),go:!q('[data-import="go"]').disabled,says:q(".rbx-says").textContent,hints:[...d.querySelectorAll(".rbx-found .hint")].map(n=>n.textContent),picked:q(".rbx-places input:checked")?.value??null,places:d.querySelectorAll(".rbx-places input").length}})()`);
	/* a first import takes the untouched empty tab's place, so the new ids are counted, not the tabs */
	const ids = () => h.js(`__animator.tabs.list().map(t=>t.id)`), came = async (before) => (await ids()).filter((i) => !before.includes(i)).length;
	/* the window goes when all it was asked for has come in; with a refusal it stays, and then nothing counts as come */
	const bring = async () => { await h.press(`[data-dialog="import-roblox"] [data-import="go"]`); return h.until(`!${D}`, 8000); };
	const step = async (name, fn) => { try { await fn(); } catch (e) { h.check(`${name}: the step ran through`, false, String(e).slice(0, 300)); } await shut().catch(() => { }); };
	const size = async (w, ht) => { h.win.setContentSize(w, ht); await nap(600); return h.js(`[innerWidth,innerHeight]`); };

	await step("button", async () => {
		const view = await size(1600, 900), b = await h.js(`(()=>{const b=document.querySelector('[data-file="importRoblox"]'),r=document.createRange();r.selectNodeContents(b);return[Math.round(r.getBoundingClientRect().width),Math.round(b.getBoundingClientRect().width)]})()`);
		h.check("1: “Import from Roblox…” stays inside its button at 1600 wide (text, button)", b[0] <= b[1] - 8, { view, text: b[0], button: b[1] });
	});
	await step("low", async () => {
		const min = h.win.getMinimumSize(), view = await size(...min), fit = () => h.js(`(()=>{const d=${D},low=(n)=>Math.round(d.querySelector('[data-import="'+n+'"]').getBoundingClientRect().bottom),l=d.querySelector(".rbx-found");return{view:innerHeight,go:low("go"),cancel:low("cancel"),box:d.scrollHeight-d.clientHeight,list:[l.clientHeight,l.scrollHeight]}})()`);
		await open(); await choose(big); let f = await fit(); h.check("2: 40 animations in the smallest window: Import and Cancel are in sight, the list scrolls", f.go <= f.view && f.cancel <= f.view && f.box <= 0 && f.list[1] > f.list[0] && f.list[0] >= 40, { window: view, ...f });
		await h.shot("low-dark"); await h.js(`document.documentElement.classList.add("light")`); await nap(300); await h.shot("low-light"); await h.js(`document.documentElement.classList.remove("light")`);
		await way("place"); await h.js(`${D}.querySelectorAll(".rbx-places input")[1].click()`); await quiet(); f = await fit(); h.check("2: the same with two open places and their list", f.go <= f.view && f.cancel <= f.view, f);
		await way("id"); await way("file"); f = await fit(); h.check("2: and after going through the ways", f.go <= f.view && f.box <= 0, f);
		await size(1280, 800);
	});
	await step("what may come in", async () => {
		const min = h.win.getMinimumSize(), line = () => h.js(`(()=>{const d=${D},n=[...d.querySelectorAll(".hint")].find(e=>e.textContent==="Import only animations you made or have permission to use.");if(!n)return null;const r=n.getBoundingClientRect(),o=d.getBoundingClientRect(),g=document.createRange();g.selectNodeContents(n);return{lines:g.getClientRects().length,seen:r.height>0&&r.top>=o.top&&r.bottom<=Math.min(o.bottom,innerHeight)}})()`), ok = (l) => l?.lines === 1 && l.seen;
		for (const [w, t] of [[1280, 800], [800, 600], min]) { await size(w, t); await open(); for (const v of ["file", "place", "id"]) { await way(v); const l = await line(); h.check(`what may be imported is said in one line, ${w}x${t}, ${v}`, ok(l), l); if (t !== min[1]) for (const x of ["dark", "light"]) { await h.js(`Look.theme("${x}")`); await nap(300); await h.shot(`right-${w}-${v}-${x}`); } } await way("file"); await choose(big); const l = await line(); h.check(`and with a long list, ${w}x${t}`, ok(l), l); if (t === 600) await h.shot("right-800-list"); }
		await h.js(`Look.theme("dark")`); await size(1280, 800);
	});
	await step("bad file", async () => {
		await open(); await choose(pack); await choose(bad); let s = await seen(); h.check("3: a bad file after a good one: the list is gone and Import is off", s.rows === 0 && !s.go, { rows: s.rows, importOn: s.go });
		h.check("3: and the error names the file chosen in Windows' dialog", s.says.includes("Broken.rbxmx"), s.says);
		await choose(pack); await drop(bad); s = await seen(); h.check("3: a bad file dropped on the window: list gone, Import off, file named", s.rows === 0 && !s.go && s.says.includes("Broken.rbxmx"), { rows: s.rows, importOn: s.go, says: s.says });
	});
	await step("drop", async () => {
		await open(); await drop(pack); let s = await seen(); h.check("4: a model file dropped on the open window is loaded", s.rows === 3 && await h.js(`document.querySelectorAll(".modal").length`) === 1, { rows: s.rows, says: s.says });
		await drop(notes); s = await seen(); h.check("4: another kind of file: said, and the list stays", s.rows === 3 && /notes\.txt/.test(s.says), { rows: s.rows, says: s.says });
		await way("id"); await drop(one); s = await seen(); h.check("4: dropped while another way is chosen: it goes to From a File", s.rows === 1 && s.go, { rows: s.rows, importOn: s.go });
		await shut(); await drop(pack); if (!await h.until(`document.querySelectorAll('.rbx-found .rbx-place').length===3`, 10000)) throw new Error("the drop opened no window"); await quiet(); await drop(one); await h.until(`document.querySelectorAll('.rbx-found .rbx-place').length===1`, 5000); s = await seen(); h.check("4: and in a window that a drop opened", s?.rows === 1, { rows: s?.rows });
	});
	await step("no keys", async () => {
		await open(); await choose(zero); const s = await seen(); h.check("5: an animation without keys says so", /no keys/i.test(s.hints[0] ?? "") && !/R6/.test(s.hints[0] ?? "") && !s.go, s.hints[0]);
	});
	await step("ways", async () => {
		await open(); await choose(pack); await h.js(`[0,2].forEach(i=>${D}.querySelectorAll(".rbx-found input")[i].click())`); await way("id"); await way("file"); let s = await seen(); h.check("6: the file's list and ticks are kept across the ways", s.rows === 3 && J(s.ticked) === "[0,2]", { rows: s.rows, ticked: s.ticked });
		let n = await ids(), done = await bring(); h.check("6: and what was kept comes in", done && await came(n) === 2, { done, came: await came(n), says: (await seen())?.says });
		await open(); await choose(pack); await h.js(`[0,2].forEach(i=>${D}.querySelectorAll(".rbx-found input")[i].click())`);
		await way("place"); await h.js(`${D}.querySelectorAll(".rbx-places input")[1].click()`); await quiet(); const was = await seen(); await way("id"); await way("place"); s = await seen(); h.check("6: the places, the picked one and its list are kept", was.picked && s.picked === was.picked && s.places === 2 && s.rows === 2, { picked: [was.picked, s.picked], rows: s.rows });
		await way("file"); s = await seen(); h.check("6: the file's list is there after a place was read", s.rows === 3 && J(s.ticked) === "[0,2]", { rows: s.rows, ticked: s.ticked });
		n = await ids(); done = await bring(); h.check("6: and still comes in after the place was read (needs main to keep older lists)", done && await came(n) === 2, { done, came: await came(n), says: (await seen())?.says });
	});

	await step("7: two with the same name", async () => {
		const twins = put("Twins.rbxmx", model(clip("Wave").replace(">2</token>", ">1</token>"), clip("Wave").replace(">2</token>", ">1</token>"))); await open(); await choose(twins); await h.press(`[data-dialog="import-roblox"] [data-import="all"]`);
		// the app refuses the first one when it opens it
		await h.js(`import(new URL("studio/app.js",location.href).href).then(({app})=>{const real=app.files.openGot;app.files.openGot=async(l)=>{app.files.openGot=real;const bad=await real(l.slice(1));return[[l[0].name,"Refused for the test."],...bad]}})`);
		await h.press(`[data-dialog="import-roblox"] [data-import="go"]`); await h.until(`/Refused for the test/.test(document.querySelector(".modal")?.textContent??"")`, 8000); const says = await h.js(`document.querySelector(".modal").textContent`); h.check("7: one is refused, and the other's notes are still told", /Did not come in: Refused for the test\./.test(says) && /Its priority in Roblox is Movement/.test(says) && (says.match(/Wave/g) ?? []).length === 2, says);
	});
};
module.exports.before = ({ OUT }) => { process.env.R6ANIM_STUDIO = path.join(__dirname, "lib-studio-stand-in.cjs"); process.env.STAND_IN = PLAN(OUT); };
