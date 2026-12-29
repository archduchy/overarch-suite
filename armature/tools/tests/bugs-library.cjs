module.exports = async (h) => {
	const { K, fresh, attempt } = require("./lib.cjs")(h); const root = process.env.R6ANIM_DIR, { path, fs } = h; const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
	const J = async (tool, a) => { const r = await h.mcp(tool, a); let v = null; try { v = JSON.parse(r.text); } catch { } return { err: r.isError ? r.text.slice(0, 220) : null, v }; };
	await attempt("take save as", async () => {
		const m = (await J("new_animation", { name: "Kick" })).v.path, t = (await J("new_take", { of: m })).v.path; h.queue.open.push(t); await h.key("Ctrl+o"); await h.nap(300);
		h.queue.save.push(m); await h.key("Ctrl+Shift+s"); await h.nap(400); const a = read(m).meta; h.check("a take saved over its master is a master", a.takeOf === null && a.take === null && a.name === "Kick", [a.name, a.takeOf, a.take, await h.modal()]);
		await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"n"}}),"note")`); await h.key("Ctrl+s"); await h.nap(300); const b = read(m).meta; h.check("and stays one on the next save", b.takeOf === null && b.note === "n", [b.takeOf, b.note]);
		const d = h.seen.save?.at(-1); h.check("Save As starts in the animation's own folder", !!d && path.dirname(d.defaultPath) === path.dirname(t), d?.defaultPath);
		h.check("the take itself is untouched", read(t).meta.take === 1 && read(t).meta.takeOf === "Kick", read(t).meta.take);
	});
	await attempt("take save", async () => {
		const m = (await J("new_animation", { name: "Jab" })).v.path, t = (await J("new_take", { of: m })).v.path; h.queue.open.push(t); await h.key("Ctrl+o"); await h.nap(300); await h.store(`s.apply(d=>({...d,meta:{...d.meta,note:"n"}}),"note")`); await h.key("Ctrl+s"); await h.nap(300); const a = read(t).meta; h.check("a take saved with Ctrl+S stays a take", a.take === 1 && a.takeOf === "Jab" && a.note === "n", a);
	});
	await attempt("long name", async () => { const m = (await J("new_animation", { name: "L".repeat(97) })).v.path; const r = await J("new_take", { of: m }); h.check("the longest names can have takes", !r.err, r.err?.slice(-120)); const x = await J("new_animation", { name: "L".repeat(101) }); h.check("a name over 100 characters is still refused", !!x.err, x.err); });
	await attempt("outside", async () => { const r = await J("edit_animation", { path: path.join(root, "..", "x.r6anim"), ops: [] }), q = await J("edit_animation", { path: path.join(root, "A", "..", "..", "A", "A.r6anim"), ops: [] }); h.check("paths outside the folder are still refused", !!r.err && !!q.err, [r.err, q.err]); });
	await attempt("layout", async () => {
		const off = await h.js(`(()=>{const s=document.querySelector("#side").getBoundingClientRect();return [...document.querySelectorAll("#side .panel .btn")].filter(b=>b.offsetParent&&b.getBoundingClientRect().right>s.right).map(b=>b.textContent)})()`); h.check("every File button is inside the panel", off.length === 0, off); await h.shot("file-panel");
		for (let i = 0; i < 24; i++) await fresh({}); const v = await h.js(`(()=>{const s=document.querySelector(".tab-strip"),t=s.querySelector(".tab.on").getBoundingClientRect(),r=s.getBoundingClientRect();return [Math.round(t.left),Math.round(t.right),Math.round(r.right),s.querySelectorAll(".tab").length,s.scrollWidth>s.clientWidth]})()`); h.check("the tab just opened is in view", v[0] >= -1 && v[1] <= v[2] + 1 && v[4], v);
	});
	await attempt("too big", async () => {
		const f = await fresh({}); const n = await h.js(`(()=>{const e={speed:0.123456789012,influence:33.333333333333336},ks=[];for(let i=0;i<=7200;i++)ks.push({t:i/120,v:Math.sin(i*7.31)*33.123456789,inInterp:"bezier",outInterp:"bezier",inEase:e,outEase:e,continuous:true});const ids=[];for(const p of ["Neck","RightShoulder","LeftShoulder","RightHip","LeftHip"])for(const c of ["rotation.pitch","rotation.yaw","rotation.roll","slide.forward","slide.up","slide.out"])ids.push(p+"."+c);__animator.store.apply(d=>({...d,comp:{...d.comp,fps:120,length:60,workArea:[0,60]},tracks:Object.fromEntries(ids.map(i=>[i,ks]))}),"big");return ks.length*ids.length})()`);
		await h.key("Ctrl+s"); await h.until("!__animator.store.dirty||!!document.querySelector('.modal')", 40000); const size = h.fs.statSync(f).size, m = await h.modal(), dirty = (await h.st()).dirty;
		h.check("a save too big to open again is refused, and the tab stays unsaved", size < 52428800 && dirty && /too big to open again/.test(m.join()), { keys: n, size, dirty, m });
		await h.store("s.undo()"); if (size > 52428800) h.fs.rmSync(f);
	});
};
