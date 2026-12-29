// Taking many keys at once, and the right-click menus of the timeline (items 3 and 4 of docs/qol/armature.md).
module.exports = async (h) => {
	const { K, B, fresh, attempt, track, select, P, Y } = require("./lib.cjs")(h), J = JSON.stringify, F = (n) => n / 60, L = "LeftShoulder.rotation.pitch", H = "RightHip.rotation.pitch";
	const picked = async () => (await h.st()).sel.keys.map((k) => `${k.id}@${Math.round(k.t * 60)}`).sort(), is = async (name, want) => { const g = await picked(); h.check(name, J(g) === J([...want].sort()), g); }, frames = async (id) => (await track(id)).map((k) => +(k.t * 60).toFixed(3)), steps = () => h.js(`(async()=>(await import("./assets/index-BarETlm1.js")).tabs.active().store.past.length)()`);
	const at = (f, row = "RightShoulder") => h.js(`__animator.timeline.diamondXY(${J(row)},${F(f)})`), time = (f) => h.store(`s.setTime(${F(f)})`), pose = (extra) => fresh({ [P]: [K(0, 0), K(F(20), 40, B), K(F(60), 0)], [Y]: [K(0, 5), K(F(60), 5)], [L]: [K(0, 0), K(F(20), 20)], [H]: [K(F(40), 7)] }, {}, extra);
	const place = async (f, y) => [await h.js(`__animator.timeline.timeX(${F(f)})`), y], canvas = () => h.js(`document.querySelector(".tl-right").getBoundingClientRect().top`), open = () => h.js(`[...document.querySelectorAll(".key-menu:not(.leaving) button")].map(b=>[b.dataset.keyMenu,b.disabled,b.querySelector(".key").textContent,b.firstChild.textContent])`);
	const right = async (p) => { await h.click(...p, { button: "right" }); await h.nap(60); return open(); }, choose = async (id) => { await h.press(`.key-menu:not(.leaving) [data-key-menu="${id}"]`); await h.nap(80); }, name = (part) => h.at(`[data-name="${part}"]`), ids = (m) => m.map((x) => x[0]), byId = (m, id) => m.find((x) => x[0] === id);
	const free = async (f) => { const c = await canvas(), n = await h.js("__animator.timeline.rows().length"); return place(f, c + 40 + 22 * n + 8); };

	await attempt("a part", async () => {
		await pose(); await h.press('[data-name="RightShoulder"]', null, 0, { count: 2 }); await is("a double-click on a name takes all keys of the part", [P + "@0", P + "@20", P + "@60", Y + "@0", Y + "@60"]); h.check("the part keeps the handles", (await h.st()).sel.layer === "RightShoulder");
		await h.press('[data-name="LeftHip"]', null, 0, { count: 2 }); await is("a part without keys gives none", []); h.check("and says so", /no keys yet/.test(await h.notice()), await h.notice());
		await h.press(".tl-row.all .name", null, 0, { count: 2 }); h.check("on All: every key", (await picked()).length === 8, await picked());
	});
	await attempt("before and after", async () => {
		await pose(); await time(20); await h.key("Shift+["); await is("Shift+[ takes all keys before the playhead, and those on it", [P + "@0", P + "@20", Y + "@0", L + "@0", L + "@20"]); await h.key("Shift+]"); await is("Shift+] all after it, and those on it", [P + "@20", P + "@60", Y + "@60", L + "@20", H + "@40"]);
		await time(21); await h.key("Shift+["); h.check("between keys: none is on both sides", (await picked()).length === 5, await picked()); await h.key("Shift+]"); await is("the other side", [P + "@60", Y + "@60", H + "@40"]);
		await time(61); await h.key("Shift+]"); h.check("none there: the selection stays and a notice says so", (await picked()).length === 3 && /no key after/.test(await h.notice()), [await picked(), await h.notice()]);
		await h.press('[data-shy="LeftShoulder"]'); await h.press('[data-action="hide-shy"]'); await time(20); await h.key("Shift+["); await is("a hidden part is left out", [P + "@0", P + "@20", Y + "@0"]); await h.press('[data-action="hide-shy"]'); await h.press('[data-shy="LeftShoulder"]');
		await h.press(".menu-title", "Edit"); const m = await h.js(`[...document.querySelectorAll(".menu-item")].map(e=>e.textContent).filter(t=>/Before|After|Equal/.test(t))`); h.check("all three are in the Edit menu with their keys", m.length === 3 && m.some((t) => /Before Playhead.*Shift\+\[/.test(t)) && m.some((t) => /After Playhead.*Shift\+\]/.test(t)), m); await h.key("Escape");
	});
	await attempt("a key's menu", async () => {
		await pose(); let m = await right(await at(20)); h.check("a key's menu has the old entries and the new ones", ["deleteKeys", "cut", "copy", "duplicate", "easyEase", "toggleHold", "selectBefore", "selectAfter", "selectEqual"].every((i) => ids(m).includes(i)), ids(m)); const known = await h.js(`(async()=>Object.keys(__animator.timeline??{}).length)()`); h.check("an entry whose command doesn't exist isn't there, none is nameless", m.every((x) => x[3].trim() && x[3] !== x[0]), [m, known]);
		h.check("each shows its key", byId(m, "copy")[2] === "Ctrl+C" && byId(m, "easyEase")[2] === "F9" && byId(m, "selectBefore")[2] === "", m); await choose("selectBefore"); await is("Select Previous: this row, up to this key", [P + "@0", P + "@20", Y + "@0"]);
		await right(await at(20)); await choose("selectAfter"); await is("Select Following", [P + "@20", P + "@60", Y + "@60"]); await right(await at(0)); await choose("selectEqual"); await is("Select Equal: where the row has the same value", [P + "@0", P + "@60", Y + "@0", Y + "@60"]); await right(await at(20)); await choose("selectEqual"); await is("a value that is there once", [P + "@20"]);
		await right(await at(20, "All")); await choose("selectBefore"); h.check("on All it works on whole poses", (await picked()).length === 5, await picked());
	});
	await attempt("empty space", async () => {
		await pose(); let m = await right(await free(30)); h.check("empty space has a menu", J(ids(m)) === J(["paste", "addMarker", "workAreaStartHere", "workAreaEndHere", "selectBefore", "selectAfter"]), ids(m)); await h.key("Escape"); h.check("Escape closes it", !(await open()).length); await right(await free(30)); await h.click(...await free(70)); h.check("so does a click elsewhere", !(await open()).length);
		await right(await free(30)); await choose("addMarker"); h.check("a marker comes where the pointer was", Math.round((await h.doc()).markers[0]?.t * 60) === 30, (await h.doc()).markers); m = await right(await free(30)); h.check("where one is already it is grey", byId(m, "addMarker")[1] === true, m); await h.key("Escape");
		const u = await steps(); await right(await free(12)); await choose("workAreaStartHere"); await right(await free(90)); await choose("workAreaEndHere"); h.check("the work area begins and ends there, a step each", J((await h.doc()).comp.workArea.map((t) => Math.round(t * 60))) === "[12,90]" && await steps() === u + 2, (await h.doc()).comp);
		await right(await free(30)); await choose("selectBefore"); h.check("keys before that place", (await picked()).length === 5, await picked()); await h.click(...await at(20)); await h.key("Ctrl+c"); await right(await free(33)); await choose("paste"); h.check("Paste Here", J(await frames(P)) === "[0,20,33,60]", await frames(P));
		const none = await right(await free(100)); h.check("nothing after it: grey", byId(none, "selectAfter")[1] === true && byId(none, "selectBefore")[1] === false, none); await h.key("Escape");
	});
	await attempt("ruler and marker", async () => {
		await pose({ markers: [{ t: .5, name: "hit", note: "", length: 0 }] }); const c = await canvas(); let m = await right(await place(50, c + 9)); h.check("the ruler's menu", J(ids(m)) === J(["addMarker", "workAreaStartHere", "workAreaEndHere"]), ids(m)); await h.key("Escape");
		m = await right(await h.js("__animator.timeline.markerXY(0)")); h.check("a marker's menu", J(ids(m)) === J(["editMarker", "deleteMarker", "workAreaStartHere", "workAreaEndHere"]), ids(m)); await choose("editMarker"); h.check("Edit Marker opens its window", await h.js(`!!document.querySelector('[data-dialog="marker"]')`)); await h.key("Escape"); await h.nap(300);
		const u = await steps(); await right(await h.js("__animator.timeline.markerXY(0)")); await choose("deleteMarker"); h.check("Delete Marker, one step", !(await h.doc()).markers.length && await steps() === u + 1);
	});
	await attempt("a name", async () => {
		await pose(); let m = await right(await name("LeftShoulder")); h.check("a name's menu", ["partKeys", "copyPose", "solo"].every((i) => ids(m).includes(i)), ids(m)); h.check("the part is selected with it", (await h.st()).sel.layer === "LeftShoulder"); await choose("partKeys"); await is("Select All Keys", [L + "@0", L + "@20"]);
		await right(await name("LeftShoulder")); await choose("solo"); h.check("Solo", J(await h.js("__animator.timeline.rows()")) === '["All","LeftShoulder"]', await h.js("__animator.timeline.rows()")); m = await right(await name("LeftShoulder")); h.check("then it is called Stop Solo", byId(m, "solo")[3] === "Stop Solo", m); await choose("solo"); h.check("and all are back", (await h.js("__animator.timeline.rows()")).length > 5);
		m = await right(await name("LeftHip")); h.check("without keys Select All Keys is grey", byId(m, "partKeys")[1] === true, m); await h.key("Escape");
		await time(10); const d = J(await h.doc()), v = await h.js(`(async()=>{const b=await import("./assets/index-BarETlm1.js");return b.valueAt(__animator.store.doc,${J(P)},${F(10)})})()`); await right(await name("RightShoulder")); await choose("copyPose"); h.check("Copy Pose changes nothing", J(await h.doc()) === d && /^Copied the pose of Right Arm/.test(await h.notice()), await h.notice());
		await time(50); await h.key("Ctrl+v"); const k = (await track(P)).find((x) => Math.round(x.t * 60) === 50); h.check("pasted elsewhere the part stands as it stood, between keys too", k && Math.abs(k.v - v) < 1e-6 && J(await frames(L)) === "[0,20]", [k, v]);
		await time(20); await right(await h.at(".tl-row.all .name")); await choose("copyPose"); await time(80); await h.key("Ctrl+v"); h.check("on All: the whole pose", (await frames(L)).includes(80) && (await frames("LeftHip.rotation.pitch")).includes(80), await frames(L));
	});
	await attempt("hotkeys kept", async () => {
		const km = await h.js(`document.querySelectorAll(".key-menu:not(.leaving)").length`); h.check("no menu is left open", km === 0);
	});
};
