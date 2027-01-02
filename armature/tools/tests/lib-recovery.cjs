// Helpers for the tests of autosave: the copies on disk, and a new start of the page in the same program.
const J = JSON.stringify;
module.exports = (h) => {
	const D = require("./lib-draw.cjs")(h), { fs, path } = h, crypto = require("node:crypto"), home = path.join(process.env.R6T_OUT, "profile", "recovery");
	const runs = () => { try { return fs.readdirSync(home).filter((d) => d.startsWith("run-")).sort(); } catch { return []; } };
	/** Every copy there is: [folder, file name, the text, the line about it]. */
	const copies = () => runs().flatMap((d) => fs.readdirSync(path.join(home, d)).filter((f) => /\.copy$/.test(f)).map((f) => { const file = path.join(home, d, f), t = fs.readFileSync(file, "utf8"), at = t.lastIndexOf("\n"); let about = null; try { about = JSON.parse(t.slice(at + 1)); } catch { /* damaged */ } return { dir: d, f, file, body: t.slice(0, at), about }; }));
	const halves = () => runs().flatMap((d) => fs.readdirSync(path.join(home, d)).filter((f) => /half/.test(f)));
	/** The same content, whatever the order of its fields; else where it differs. */
	const differs = (a, b, at = "") => { if (Object.is(a, b)) return null; if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${at}: ${J(a)} / ${J(b)}`; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = differs(a[k], b[k], `${at}.${k}`); if (d) return d; } return null; };
	const assets = () => { try { return fs.readdirSync(path.join(home, "assets")); } catch { return []; } };
	/** Waits until every unsaved tab has its copy on disk. */
	const settled = (ms = 15000) => h.until(`(()=>{const n=__animator.studio.recovery.now(),d=__animator.tabs.list().filter(t=>t.dirty).length;return n.length===d&&n.every(x=>x.copied)})()`, ms);
	/** The page starts anew, as after a crash; main keeps running. */
	const again = async () => { const t = `t${Math.random()}`; await h.js(`window.__old=${J(t)}`); h.win.webContents.reload(); await h.nap(300); if (!await h.until(`window.__old===undefined&&window.__animator?.ready&&!!__animator.studio?.recovery`, 40000)) throw new Error("the page did not come back"); await h.until(`!!document.querySelector('[data-dialog="recovery"]')||__animator.studio.recovery.started()`, 8000); await h.nap(300); };
	const left = () => h.js(`[...document.querySelectorAll('[data-dialog="recovery"] .left-row')].map(r=>({n:+r.dataset.left,name:r.querySelector("b").textContent,says:[...r.querySelectorAll(".hint")].map(x=>x.textContent)}))`);
	const go = async () => { await h.press('[data-recovery="go"]'); await h.until(`!document.querySelector('[data-dialog="recovery"]')`, 4000); await h.nap(600); };
	const later = async () => { await h.press(await h.js(`!!document.querySelector('[data-recovery="later"]')`) ? '[data-recovery="later"]' : '[data-recovery="go"]'); await h.nap(300); };
	const pick = (name, what) => h.js(`[...[...document.querySelectorAll(".left-row")].find(r=>r.querySelector("b").textContent===${J(name)}).querySelectorAll("button")].find(b=>b.textContent===${J(what)}).click()`);
	const label = () => h.js(`document.querySelector('[data-recovery="go"]')?.textContent??null`);
	const docs = () => h.js(`JSON.parse(JSON.stringify(__animator.tabs.list().map(t=>{__animator.tabs.switchTo(t.id);return {id:t.id,path:t.path,dirty:t.dirty,doc:__animator.store.doc}})))`);
	/** A copy written by hand into an old run's folder. */
	const plant = (o, body, name = "1-1.copy", dir = "run-20261226-120000-00000001") => { const d = path.join(home, dir); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, name), b = Buffer.from(body); fs.writeFileSync(f, Buffer.concat([b, Buffer.from("\n" + J({ armature: 1, name: "Planted", kind: "animation", path: null, time: Date.now() - 60000, models: [], pictures: [], sha256: crypto.createHash("sha256").update(b).digest("hex"), ...o }))])); return f; };
	/** Closes every tab without saving and throws every left-over away. */
	const clean = async () => { for (const l of await left()) await h.js(`copies.drop(${l.n})`); if (await label() !== null) await later(); await h.js(`import(new URL("assets/index-BarETlm1.js",location.href).href).then(({tabs})=>{for(const t of tabs.list())tabs.close(t.id)})`); await h.nap(300); };
	const edit = (n) => h.store(`s.apply(d=>({...d,comp:{...d.comp,length:${n}}}),"length")`);
	return { ...D, home, runs, copies, halves, differs, assets, settled, again, left, go, later, pick, label, docs, plant, clean, edit };
};
