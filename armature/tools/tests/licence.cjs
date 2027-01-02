// Help > Licence: the files beside the program, here in a folder made for it, and opening is a stand-in that only writes down what it was asked. No program is opened.
const J = JSON.stringify, path = require("node:path"), fs = require("node:fs"), asked = []; let wrong = "";
const dir = (out) => path.join(out, "program"), FILES = ["LICENSE.txt", "THIRD-PARTY-NOTICES.md"];
module.exports = async (h) => {
	const { attempt } = require("./lib.cjs")(h), at = (n) => path.join(dir(process.env.R6T_OUT), n), took = () => asked.splice(0).map((p) => path.relative(dir(process.env.R6T_OUT), p));
	const help = async () => { await h.press('[data-menu="Help"]'); await h.nap(350); return h.js(`(()=>{const l=document.querySelector('[data-menu-list="Help"]'),f=[...l.children].find(e=>e.textContent),r=f.getBoundingClientRect(),o=l.getBoundingClientRect();const left=(e)=>{const g=document.createRange();g.selectNodeContents(e);return g.getBoundingClientRect().left};return{first:f.textContent,even:Math.abs(left(f)-left([...l.children].filter(e=>e.textContent)[1]))<1,rows:l.querySelectorAll('[data-command="licence"]').length,seen:r.top>=o.top&&r.bottom<=o.bottom&&r.bottom<=innerHeight,tip:f.title}})()`); };
	const reload = async () => { await h.js("window.__old=1"); h.win.webContents.reload(); await h.nap(300); await h.until("window.__old===undefined&&!!window.__animator?.ready", 40000); await h.nap(300); };
	await attempt("both files are there", async () => {
		for (const [w, t] of [[1280, 800], [800, 600]]) for (const x of ["dark", "light"]) { h.win.setContentSize(w, t); await h.js(`Look.theme("${x}")`); await h.nap(500); const m = await help(); h.check(`Licence is the first line of Help, in sight and in line with the rest, ${w}, ${x}`, m.first === "Licence" && m.rows === 1 && m.seen && m.even, m); await h.shot(`help-${w}-${x}`); await h.key("Escape"); await h.nap(250); }
		await help(); await h.press('[data-command="licence"]'); await h.nap(300); let got = took(); h.check("a click opens the licence, then the notices, once each", J(got) === J(FILES), got); h.check("and closes the menu", !await h.js(`document.querySelector('[data-menu="Help"]').classList.contains("open")`));
		await help(); await h.key("ArrowDown"); await h.key("Enter"); await h.nap(300); got = took(); h.check("by the keys too", J(got) === J(FILES), got);
	});
	await attempt("something is missing", async () => {
		wrong = "No application is associated"; await help(); await h.press('[data-command="licence"]'); await h.nap(300); const said = await h.notice(); h.check("one that Windows can't open is said, and the other is still opened", took().length === 2 && /could not be opened: No application/.test(said), said); wrong = "";
		fs.rmSync(at(FILES[1])); await help(); await h.press('[data-command="licence"]'); await h.nap(300); let got = took(); h.check("without the notices: the licence alone", J(got) === J(FILES.slice(0, 1)), got);
		await reload(); const m = await help(); h.check("the entry is there without the notices", m.first === "Licence", m); await h.key("Escape"); await h.nap(250);
		fs.rmSync(at(FILES[0])); await help(); await h.press('[data-command="licence"]'); await h.nap(300); h.check("gone since the start: said, nothing opened", took().length === 0 && /no longer there/.test(await h.notice()), await h.notice());
		fs.writeFileSync(at(FILES[1]), "x"); await reload(); const n = await help(); h.check("without the licence there is no entry, also with the notices there", n.rows === 0 && /^First Steps/.test(n.first), n); await h.key("ArrowDown"); await h.key("Enter"); await h.nap(200); h.check("and no file opens, only the first steps", took().length === 0 && await h.js(`!!document.querySelector('[data-dialog="first-steps"]')`));
	});
};
module.exports.before = ({ OUT }) => {
	fs.mkdirSync(dir(OUT), { recursive: true }); for (const n of FILES) fs.writeFileSync(path.join(dir(OUT), n), "made by the test"); process.execPath = path.join(dir(OUT), "Armature.exe");
	const { shell } = require("electron"), stand = async (p) => { asked.push(p); return wrong; }; shell.openPath = stand; if (shell.openPath !== stand || path.dirname(process.execPath) !== dir(OUT)) throw new Error("opening can't be replaced, so this test doesn't run");
};
