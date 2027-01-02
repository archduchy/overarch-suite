// X, Y, Z on every axis field (1.2.0, docs/120-axis.md): the letter names the axis the number really moves in the 3D view; then every place that has such fields.
const J = JSON.stringify;
module.exports = async (h) => {
	const D = require("./lib-draw.cjs")(h), M = require("./lib-models.cjs"), L = require("./lib-axis-labels.cjs")(h);
	const { attempt, fresh, K, P, select, newScene, bring, near, statics, menu } = require("./lib-studio.cjs")(h);
	const size = async (w, ht) => { await h.send("Emulation.setDeviceMetricsOverride", { width: w, height: ht, deviceScaleFactor: 1, mobile: false }); await h.nap(400); };
	const theme = async (t) => { await h.js(`Look.theme("${t}")`); await h.nap(200); };
	const cf = (name) => h.js(`(()=>{const c=__animator.partCF(${J(name)});return c&&{p:[...c.p],r:[...c.r]}})()`);
	/** How wide, high and deep what is drawn of a layer is. */
	const drawn = (layer) => h.js(`(async()=>{const {app,THREE}=await import("./studio/app.js"),b=new THREE.Box3();for(const o of app.viewport.parts().objects(${J(layer)}))b.expandByObject(o);return b.getSize(new THREE.Vector3()).toArray()})()`);
	const cols = (r) => [0, 1, 2].map((i) => [r[i], r[3 + i], r[6 + i]]);
	/** The turn from a to b as axis times degrees, in the world (own: in a's own axes). */
	const turn = (a, b, own) => {
		const A = cols(a), B = cols(b), unit = (v) => v.map((x) => x / Math.hypot(...v)), R = [0, 1, 2].map((i) => [0, 1, 2].map((j) => [0, 1, 2].reduce((s, k) => s + (own ? unit(A[i])[k] * unit(B[j])[k] : unit(B[k])[i] * unit(A[k])[j]), 0)));
		const angle = Math.acos(Math.max(-1, Math.min(1, (R[0][0] + R[1][1] + R[2][2] - 1) / 2))), w = [R[2][1] - R[1][2], R[0][2] - R[2][0], R[1][0] - R[0][1]], n = Math.hypot(...w) || 1;
		return w.map((x) => x / n * angle * 180 / Math.PI);
	};
	const AT = { x: 0, y: 1, z: 2 };
	const along = (v, letter, sign, how) => v.every((x, i) => Math.abs(x - (i === AT[letter] ? sign * how : 0)) < .02);
	const against = [];
	/** Sets one number to `by` from how it is, and says what the part did. */
	const move = async (name, id, by, kind, own = false) => {
		const was = kind === "size" ? await drawn(name) : await cf(name), before = await h.js(`(async()=>{const {app}=await import("./studio/app.js");return app.valueAt(app.store.doc,${J(id)},0)})()`);
		await statics({ [id]: before + by }); await h.nap(60); const now = kind === "size" ? await drawn(name) : await cf(name); await statics({ [id]: before });
		if (kind === "move") return now.p.map((x, i) => x - was.p[i]);
		if (kind === "size") return now.map((x, i) => x - was[i]);
		return turn(was.r, now.r, own);
	};
	/** The letter of each number is the axis it moves along or turns about; sign -1: a positive number goes against the arrow. */
	const truth = async (what, name, ids, kind, signs, own) => {
		for (const [i, id] of ids.entries()) {
			const [letter, sign] = [signs[i].at(-1), signs[i].startsWith("-") ? -1 : 1], how = kind === "turn" ? 10 : 1, got = await move(name, id, how, kind, own);
			const said = await h.js(`(async()=>(await import("../shared/axes.mjs")).axisOf(${J(id)}))()`);
			h.check(`${what}: ${id} is ${letter.toUpperCase()}${sign < 0 ? " (+ goes against the arrow)" : ""}`, said === letter && along(got, letter, sign, how), J([said, got.map((x) => +x.toFixed(3))]));
			if (sign < 0) against.push(`${what} ${id}`);
		}
	};
	const R6 = [["Head", "Neck", 1], ["Torso", "Root", 1], ["Right Arm", "RightShoulder", 1], ["Left Arm", "LeftShoulder", -1], ["Right Leg", "RightHip", 1], ["Left Leg", "LeftHip", -1]];

	await attempt("truth: R6", async () => {
		await fresh({});
		for (const [part, joint, side] of R6) {
			await truth(part, part, ["pitch", "yaw", "roll"].map((c) => `${joint}.rotation.${c}`), "turn", ["x", side < 0 ? "-y" : "y", side < 0 ? "-z" : "z"]);
			if (joint !== "Root") await truth(part, part, ["out", "up", "forward"].map((c) => `${joint}.slide.${c}`), "move", [side < 0 ? "-x" : "x", "y", "-z"]);
		}
		await truth("Torso", "Torso", ["Body.Side", "Body.Lift", "Body.Forward", "Body.Air"], "move", ["x", "y", "-z", "y"]);
	});
	await attempt("truth: weapon", async () => {
		for (const hand of ["right", "left"]) {
			await fresh({}, {}, { weapon: "katana", handTrack: hand === "left" ? [{ t: 0, hand }] : [] }); await h.until(`!!__animator.partCF("Weapon")`, 15000);
			// the weapon's numbers go along the grip's axes, which the arm carries: measured in the grip's own frame
			const grip = await cf("Weapon"), own = (v) => cols(grip.r).map((c) => c.reduce((n, x, i) => n + x * v[i], 0));
			for (const [i, c] of ["x", "y", "z"].entries()) {
				const moved = own(await move("Weapon", `Weapon.offset.${c}`, 1, "move")), turned = await move("Weapon", `Weapon.rotation.${["pitch", "yaw", "roll"][i]}`, 10, "turn", true);
				const flip = hand === "left" ? [c === "x" ? -1 : 1, c === "x" ? 1 : -1] : [1, 1];
				h.check(`weapon in the ${hand} hand: offset ${c} is ${c.toUpperCase()}${flip[0] < 0 ? " (against the arrow)" : ""}`, along(moved, c, flip[0], 1), J(moved.map((x) => +x.toFixed(3))));
				h.check(`weapon in the ${hand} hand: its turn ${["pitch", "yaw", "roll"][i]} is ${c.toUpperCase()}${flip[1] < 0 ? " (against the arrow)" : ""}`, along(turned, c, flip[1], 10), J(turned.map((x) => +x.toFixed(3))));
				if (flip[0] < 0) against.push(`weapon in the ${hand} hand, offset ${c}`); if (flip[1] < 0) against.push(`weapon in the ${hand} hand, turn ${c}`);
			}
		}
	});
	await attempt("truth: scene", async () => {
		await newScene("Axes"); const ids = {};
		for (const [k, sel] of [["null", "new-null"], ["box", "new-box"], ["light", "new-light"], ["cam", "new-camera"]]) { await h.press(`[data-action="${sel}"]`); await h.nap(120); ids[k] = await h.store("return s.selection.layer"); }
		await bring(D.file("Chain.glb", M.chain({ n: 3, len: 1 }))); await h.nap(200);
		const xyz = (l, p) => ["x", "y", "z"].map((c) => `${l}.${p}.${c}`), plain = ["x", "y", "z"];
		const came = await h.js(`__animator.store.doc.statics["m1.rotation.y"]??0`); h.note("an imported model is turned " + came + " about Y"); await statics({ "m1.rotation.y": 0, [`${ids.box}.position.x`]: 4, [`${ids.null}.position.x`]: -4 });
		for (const [what, l] of [["null", ids.null], ["box", ids.box], ["model", "m1"], ["model bone", "m1_b1"]]) { await truth(what, l, xyz(l, "position"), "move", plain); await truth(what, l, xyz(l, "rotation"), "turn", plain); }
		await truth("light", ids.light, xyz(ids.light, "position"), "move", plain); await truth("box", ids.box, xyz(ids.box, "scale"), "size", plain);
		const c = ids.cam; await truth("camera", c, xyz(c, "position"), "move", plain);
		for (const two of [false, true]) {
			await h.store(`s.apply(d=>({...d,layers:d.layers.map(l=>l.id===${J(c)}?{...l,twoNode:${two}}:l)}),"nodes")`);
			for (const p of ["orientation", "rotation"]) await truth(`${two ? "two" : "one"}-node camera`, c, xyz(c, p), "turn", ["-x", "-y", "-z"], true);
		}
		h.note("turns or goes against the arrow: " + against.join(", "));
	});

	const twirlAll = () => h.js(`(async()=>{for(let i=0;i<8;i++){const t=[...document.querySelectorAll(".tl-rows [data-twirl]:not(.open)")];if(!t.length)break;t.forEach(e=>e.click());await new Promise(r=>setTimeout(r,120))}})()`);
	const big = async () => { const ids = await h.js(`[...new Set([...document.querySelectorAll(".num[data-axis]")].map(e=>e.dataset.sceneField??(e.closest(".tl-row")?e.dataset.field:null)).filter(Boolean))]`); await statics(Object.fromEntries(ids.map((id) => [id, -1234.56]))); await h.nap(150); };
	const sizes = async (where, least) => { for (const [w, ht] of [[1600, 1000], [800, 500], [620, 500]]) for (const t of ["dark", "light"]) { await size(w, ht); await theme(t); await L.labelled(`${where}, ${w}x${ht} ${t}`, least); } await size(1600, 1000); await theme("dark"); };
	const split = async () => { await menu("/Separate Axis Rows/"); await h.nap(200); };

	await attempt("an animation", async () => {
		await h.unfold("camera.numbers"); await size(1600, 1000); await fresh({}); await select("RightShoulder"); await h.nap(100); await twirlAll();
		await L.labelled("timeline, merged rows, and the camera", 24);
		const order = await h.js(`[...document.querySelectorAll('.tl-row[data-row="RightShoulder.slide"] .num,.tl-row[data-row="Body.position"] .num')].map(e=>e.dataset.field+"="+e.dataset.axis)`);
		h.check("an arm's place and the torso's stand as X, Y, Z (the file's order is its own)", J(order) === J(["Body.Side=X", "Body.Lift=Y", "Body.Forward=Z", "Body.Air=Y", "RightShoulder.slide.out=X", "RightShoulder.slide.up=Y", "RightShoulder.slide.forward=Z"]), J(order));
		const tab = []; await h.js(`document.querySelector('.tl-rows [data-field="RightShoulder.slide.out"]').focus()`); for (let i = 0; i < 2; i++) { await h.key("Tab"); tab.push(await h.js(`document.activeElement.dataset.field??document.activeElement.className`)); } h.check("Tab goes the way that is seen", J(tab) === J(["RightShoulder.slide.up", "RightShoulder.slide.forward"]), J(tab));
		await statics({ "RightShoulder.slide.forward": .25, "RightShoulder.slide.out": .75 }); h.check("each number stays with its own channel", await h.js(`["out","up","forward"].map(c=>document.querySelector('.tl-rows [data-field="RightShoulder.slide.'+c+'"]').textContent).join()`) === "0.75,0.00,0.25");
		// the letter is part of the field: a drag that starts on it changes the number, in one step
		const undo = () => h.store("return s.current().past.length"), was = await undo(), x = await h.js(`(()=>{const e=document.querySelector('[data-panel="camera"] [data-field="position.x"]');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return [r.left+7,r.top+r.height/2]})()`), v0 = await h.js(`__animator.camera.values().position[0]`);
		await h.drag(x, [x[0] + 20, x[1]]); const v1 = await h.js(`__animator.camera.values().position[0]`); h.check("a drag that starts on the letter drags the number", Math.abs(v1 - v0 - 1) < .06 && await undo() === was, J([v0, v1]));
		const y = await h.js(`(()=>{const e=document.querySelector('.tl-rows [data-field="RightShoulder.slide.out"]');e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return [r.left+5,r.top+r.height/2]})()`), u = await undo(); await h.drag(y, [y[0] + 20, y[1]]); h.check("and in the timeline, one undo step", await undo() === u + 1, J([u, await undo()]));
		await h.press('[data-panel="camera"] [data-field="position.x"]'); await h.nap(80); const typing = await h.js(`(()=>{const i=document.querySelector("input.num-edit");return [i?.getAttribute("aria-label"),i?.parentElement.getAttribute("role"),i&&i.scrollWidth<=i.clientWidth]})()`); h.check("the box for typing has the name", J(typing) === J(["Camera Position X", null, true]), J(typing)); await h.key("Escape"); await h.nap(80);
		await h.js(`(()=>{const c=__animator.camera.values();__animator.camera.set({...c,poi:[-1234.56,-1234.56,-1234.56],position:[-1234.56,-1234.56,-1234.56],orientation:[-1234.56,-1234.56,-1234.56],rotation:[-1234.56,-1234.56,-1234.56]})})()`); await big();
		await sizes("an animation with -1234.56 everywhere", 24); await h.js(`document.querySelector("#side").scrollTop=0`);
		await split(); await twirlAll(); await L.labelled("timeline, a row for each axis", 24);
		const rows = await h.js(`[...document.querySelectorAll('.tl-row[data-row^="RightShoulder.slide."]')].map(e=>e.dataset.row.split(".")[2])`); h.check("the rows of an arm's place: Out, Up, Forward", J(rows) === J(["out", "up", "forward"]), J(rows)); await split();
	});
	await attempt("shake", async () => {
		await fresh({}); await select("RightShoulder"); await h.nap(100); await h.press('[data-shake="add"]'); await h.nap(100); await h.press('[data-shake="axes"]'); await h.nap(150);
		await L.labelled("Shake, single axes", 12); await h.js(`document.querySelector('[data-panel="effects"]').scrollIntoView()`); await sizes("Shake", 12);
	});
	await attempt("a scene", async () => {
		await newScene("Fields"); for (const a of ["new-null", "new-box", "new-light", "new-camera"]) { await h.press(`[data-action="${a}"]`); await h.nap(120); }
		await bring(D.file("Chain.glb", M.chain({ n: 3, len: 1 })));
		await h.store(`s.apply(d=>({...d,layers:[{id:"p1",kind:"precomp",name:"Walk",parent:null,src:"Inside/Inside.r6anim",start:0,look:"player"},...d.layers.filter(l=>l.kind!=="precomp")]}),"p")`); await h.nap(300);
		const layers = await h.js("__animator.store.doc.layers.map(l=>[l.id,l.kind])"); h.check("the scene has one of each", ["null", "camera", "object", "model", "precomp"].every((k) => layers.some((l) => l[1] === k)), J(layers));
		for (const [id, kind] of [...layers, ["m1_b1", "bone"]]) { await select(id); await h.nap(120); await L.labelled(`scene, Layer panel of the ${kind} ${id}`, kind === "precomp" ? 3 : 3); }
		await twirlAll(); await L.labelled("scene, timeline", 30); await big(); await sizes("a scene with -1234.56 everywhere", 30);
		await split(); await twirlAll(); await L.labelled("scene, a row for each axis", 30); await split();
	});
	await attempt("2D", async () => {
		await D.project("Flat", 200, 100); await D.bring(D.pic("a.png", D.quarters(8, 8))); const id = await h.js("__animator.store.doc.layers[0].id"); await select(id); await h.nap(120); await twirlAll();
		await L.labelled("2D", 6); await big(); await sizes("2D with -1234.56", 6);
		await h.press('[data-shake="add"]'); await h.nap(100); await h.press('[data-shake="axes"]'); await h.nap(150); await L.labelled("2D Shake", 4);
		await menu("/Stage Settings/"); await h.nap(400); await L.labelled("Stage Settings", 0); await h.key("Escape"); await h.nap(300);
	});
	await attempt("dialogs", async () => {
		await fresh({ [P]: [K(0, 0), K(1, 40)] }); await menu("/Composition Settings/"); await h.nap(400); await L.labelled("Composition Settings", 0); await h.key("Escape"); await h.nap(300);
		await select("RightShoulder", [{ id: P, t: 1 }]); await h.key("Ctrl+Shift+k"); await h.nap(400); await L.labelled("Keyframe Velocity", 0); await h.key("Escape"); await h.nap(300);
	});
	await attempt("graph", async () => {
		const k = (v) => [K(0, 0), K(1, v)], tracks = {}; for (const c of ["out", "up", "forward"]) tracks[`RightShoulder.slide.${c}`] = k(1); for (const c of ["Side", "Lift", "Forward", "Air"]) tracks[`Body.${c}`] = k(1);
		await fresh(tracks); await h.key("Shift+F3"); await h.nap(500); await h.press("[data-graph=value]"); await h.nap(200);
		await h.store(`s.setSelection({keys:[],layer:"RightShoulder",props:["RightShoulder.slide.forward","RightShoulder.slide.up","RightShoulder.slide.out"]})`); await h.nap(300);
		const chips = () => h.js(`[...document.querySelectorAll(".graph-head .chip")].map(e=>e.textContent)`), one = await chips();
		h.check("graph: an arm's curves are named X, Y, Z, with their own words", J(one.filter((w) => !/Rotation/.test(w))) === J(["Right Arm Slide X (Out)", "Right Arm Slide Y (Up)", "Right Arm Slide Z (Forward)"]), J(one));
		const colours = await h.js(`(async()=>{const m=await import("./studio/graph-draw.js");return ["a.slide.out","a.slide.up","a.slide.forward","Body.Side","Body.Lift","Body.Forward"].map(m.axisVar)})()`); h.check("graph: X red, Y green, Z blue", J(colours) === J(["--cv-red", "--cv-green", "--cv-blue", "--cv-red", "--cv-green", "--cv-blue"]), J(colours));
		await h.store(`s.setSelection({keys:[],layer:"Root",props:["Body.Lift","Body.Forward","Body.Side","Body.Air"]})`); await h.nap(300); const body = (await chips()).filter((w) => !/Rotation/.test(w));
		h.check("graph: the torso's", ["X (Side)", "Y (Lift)", "Z (Forward)", "Y (Air)"].every((w, i) => body[i]?.endsWith(w)) && body.length === 4, J(body));
		await h.store(`s.setSelection({keys:[],layer:"Root",layers:["RightShoulder"],props:["Body.Forward","RightShoulder.slide.out"]})`); await h.nap(300); const two = (await chips()).join(" / "); h.check("graph, two parts: the axes are named too", /Position Z \(Forward\)/.test(two) && /Position X \(Out\)/.test(two), two);
	});
	await attempt("colours", async () => {
		await fresh({}); await select("RightShoulder");
		for (const t of ["dark", "light"]) {
			await theme(t);
			const got = await h.js(`(()=>{const c=document.createElement("canvas");c.width=c.height=1;const g=c.getContext("2d",{willReadFrequently:true}),root=getComputedStyle(document.documentElement),v=(n)=>root.getPropertyValue(n).trim()||getComputedStyle(document.body).getPropertyValue(n).trim();
				const paint=(...cs)=>{g.clearRect(0,0,1,1);for(const x of cs){g.fillStyle=x;g.fillRect(0,0,1,1)}return [...g.getImageData(0,0,1,1).data].slice(0,3)},lum=(x)=>{const [r,gg,b]=x.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*gg+.0722*b},con=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
				const card=v("--card"),rows=["--tl-prop","--tl-layer","--tl-sel-prop","--tl-sel-layer"].map(v),out={};for(const a of ["x","y","z"]){const ink=paint(v("--axis-"+a));out[a]=Math.min(...[paint(card,v("--ctl")),paint(card,v("--ctlh")),...rows.map(r=>paint(r)),...rows.map(r=>paint(r,v("--ctl")))].map(bg=>+con(ink,bg).toFixed(2)))}return out})()`);
			h.check(`the three letters can be read on fields and rows, ${t} (4.5 : 1 or better)`, Object.values(got).every((r) => r >= 4.5), J(got));
		}
		await theme("dark");
	});
	await attempt("pictures", async () => {
		await size(1600, 1000); for (const t of ["dark", "light"]) {
			await theme(t); await fresh({}); if (await h.js(`document.querySelector(".tl-graph-btn,[data-action=graph]")?.classList.contains("on")??!!document.querySelector(".graph")?.offsetParent`)) await h.key("Shift+F3"); await h.press('[data-panel="camera"] [data-action="reset"]'); await select("RightShoulder"); await twirlAll(); await h.nap(300); await h.shot(`anim-${t}`); await h.press('[data-shake="add"]'); await h.press('[data-shake="axes"]'); await h.js(`document.querySelector('[data-panel="effects"]').scrollIntoView()`); await h.nap(300); await h.shot(`shake-${t}`);
			await size(800, 500); await h.nap(300); await h.shot(`narrow-${t}`); await size(620, 500); await h.shot(`narrowest-${t}`); await size(1600, 1000);
		}
	});
};
