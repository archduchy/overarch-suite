// What the graphics card is asked for in every frame, counted, not timed: the layers and blurred passes a scrubbed frame needs. docs/look.md, "Speed".
module.exports = async (h) => {
	const S = require("./lib-studio.cjs")(h), M = require("./lib-models.cjs"), { attempt } = require("./lib.cjs")(h);
	await h.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }); await h.nap(500);
	const dbg = h.win.webContents.debugger, canvas = () => h.js(`(()=>{const c=[...document.querySelectorAll(".tl-right canvas")].find(c=>c.offsetParent).getBoundingClientRect();return [c.left,c.top,c.width]})()`);
	const trace = async (act) => {
		const n = {}; let ended; const over = new Promise((r) => { ended = r; }), hear = (_e, m, p) => { if (m === "Tracing.dataCollected") for (const x of p.value) n[x.name] = (n[x.name] ?? 0) + (x.ph === "X"); if (m === "Tracing.tracingComplete") ended(); };
		dbg.on("message", hear); await h.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["viz", "cc", "gpu"], excludedCategories: ["*"] } }); await act(); await h.send("Tracing.end"); await over; dbg.off("message", hear); return n;
	};
	// the layers a drawing asks for on the side ("SaveLayer"): one for every mask, blur or see-through group
	// two kinds have nothing to read, in every version: a canvas (it is drawn by its own code, not by the page) and a layer without a size
	const node = async (l) => { if (!l.backendNodeId) return "no element"; try { const { nodeName, attributes: a = [] } = (await h.send("DOM.describeNode", { backendNodeId: l.backendNodeId })).node, i = a.indexOf("class"); return nodeName + (i < 0 ? "" : " " + a[i + 1]); } catch (e) { return "can't be asked any more: " + e.message; } };
	const noPicture = (l, name) => !l.width || !l.height || /^CANVAS\b/.test(name);
	const sideLayers = async () => {
		let layers = []; const hear = (_e, m, p) => { if (m === "LayerTree.layerTreeDidChange" && p.layers) layers = p.layers; }; dbg.on("message", hear); await h.send("DOM.enable"); await h.send("LayerTree.enable"); await h.store("s.setTime(s.time+.1)"); await h.nap(500); let n = 0, read = 0, wrong = null;
		// one picture as a whole: when a layer went while they were read (a notice that fades: seen, 386 x 109), all are read again from the list as it is then, and a note says which one went
		for (let turn = 0; turn < 5; turn++) { const list = layers; n = read = 0; wrong = null; for (const l of list.filter((l) => l.drawsContent)) { try { const { snapshotId } = await h.send("LayerTree.makeSnapshot", { layerId: l.layerId }), { commandLog } = await h.send("LayerTree.snapshotCommandLog", { snapshotId }); read++; n += commandLog.filter((c) => /^saveLayer/i.test(c.method)).length; await h.send("LayerTree.releaseSnapshot", { snapshotId }); } catch (e) { const name = await node(l); if (!noPicture(l, name)) { wrong = [e.message, l.width, l.height, name]; break; } } } if (!wrong) break; await h.nap(200); if (layers === list) break; /* nothing changed: it can't be read, and that is the answer */ h.note(["a layer went while they were read, all are read again", wrong]); }
		h.check("every drawn layer can be read", !wrong && read > 0, wrong);
		await h.send("LayerTree.disable"); dbg.off("message", hear); return { n, read };
	};
	await attempt("100 bones", async () => {
		await S.newScene("Hundred"); await S.bring(S.file("Hundred.glb", M.chain({ n: 100, len: .1, side: .3, sides: 40 }))); const id = (await h.doc()).layers[0].id;
		await h.js(`__animator.store.apply(d=>({...d,tracks:Object.fromEntries(Array.from({length:100},(_,i)=>["${id}_b"+i+".rotation.x",[0,1].map(t=>({t,v:t*4,inInterp:"linear",outInterp:"linear",inEase:{speed:0,influence:33.33},outEase:{speed:0,influence:33.33},continuous:false}))]))}),"k")`);
		await h.press(`[data-twirl="${id}"]`); await h.nap(500); const c = await canvas();
		for (const t of ["dark", "light"]) {
			await h.js(`window.Look?.theme("${t}")`); await h.nap(600); h.check(`${t}: no notice is on its way out`, await h.until(`!document.querySelector(".toast.leaving")`, 5000));
			const css = await h.js(`(()=>{const m=[],b=[];for(const e of document.querySelectorAll("body *")){if(!e.getClientRects().length||e.closest(".toasts"))continue;for(const p of [null,"::before","::after"]){const s=getComputedStyle(e,p);if(p&&s.content==="none")continue;if(s.maskImage!=="none"&&e.closest(".tl-outline"))m.push(e.className+(p??""));if(s.backdropFilter!=="none")b.push(e.className+(p??""))}}return {rows:document.querySelectorAll(".tl-row").length,m:m.length,b}})()`);
			h.check(`${t}: no icon in the timeline's rows is a mask`, css.rows > 50 && css.m === 0, css); h.check(`${t}: nothing on the work screen but a passing notice blurs what is under it`, css.b.length === 0, css.b);
			const side = await sideLayers(); h.check(`${t}: the page asks for few layers on the side (under 60)`, side.read > 0 && side.n < 60, side);
			const n = await trace(() => h.drag([c[0] + 40, c[1] + 9], [c[0] + c[2] - 60, c[1] + 9], { steps: 60, gap: 16 })), frames = n["DirectRenderer::DrawFrame"] ?? 0, passes = (n["DirectRenderer::DrawRenderPass"] ?? 0) / frames;
			h.check(`${t}: scrubbing draws the window in one pass a frame`, frames > 10 && passes < 1.1, { frames, passes: +passes.toFixed(2) });
		}
	});
};
