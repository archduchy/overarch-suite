// The menus by their numbers, without a window: everything is in them once, short enough for a small screen, and only what the kind of file can do (shared/menus.mjs).
const { readFileSync } = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");
const APP = process.env.R6T_APP ?? path.join(__dirname, "..", "..", "app"), part = (text, a, b) => { const i = text.indexOf(a); if (i < 0) throw new Error(`not there: ${a}`); return text.slice(i, text.indexOf(b, i) + b.length); };
/** The bundle's own list of the entries: their names and menus, with the small makers above it. */
const entries = (file) => { const t = readFileSync(path.join(APP, file), "utf8").replace(/\r\n/g, "\n"), list = part(t, "var COMMAND_MENU = {", "\n};"), makers = [...new Set([...list.matchAll(/: (\w+)\(/g)].map((m) => m[1]))].map((n) => part(t, `var ${n} = (`, "\n});")); return new Function(`${makers.join("\n")}\n${list}\nreturn COMMAND_MENU;`)(); };
const ROW = 29.55, LINE = 9, HEAD = 26.5;
module.exports = async (h) => {
	const M = await import(pathToFileURL(path.join(APP, "out/shared/menus.mjs"))), C = entries("out/main/index.js"), J = JSON.stringify;
	const all = Object.keys(M.TREE).flatMap((m) => M.inMenu(m).map((id) => [id, m])), ids = Object.keys(C);
	h.check("every command stands in the menus exactly once", ids.length > 100 && J(all.map((a) => a[0]).sort()) === J([...ids].sort()), { missing: ids.filter((i) => !all.some((a) => a[0] === i)), twice: all.filter(([i], n) => all.findIndex((a) => a[0] === i) !== n), unknown: all.filter(([i]) => !C[i]) });
	h.check("in the menu that the keys' window names", all.every(([id, m]) => C[id].menu === m), all.filter(([id, m]) => C[id]?.menu !== m));
	const height = (groups, kind) => { let n = 10, any = false; for (const g of groups) { const on = g.filter((x) => x.groups ? x.groups.flat().some((i) => M.inKind(i, kind)) : x.also || M.inKind(x, kind)); if (!on.length) continue; const head = C[g[0]]?.head; n += on.length * ROW + (head ? HEAD : any ? LINE : 0); any = true; } return n; };
	const tall = []; for (const kind of ["anim", "scene", "flat"]) { for (const [m, g] of Object.entries(M.TREE)) tall.push([m, kind, Math.round(height(g, kind))]); for (const b of M.besides()) tall.push([b.name, kind, Math.round(height(b.groups, kind))]); }
	h.check("no menu is longer than 600 px, Effect not longer than 680", tall.every(([m, , t]) => t <= (m === "Effect" ? 680 : 600)), tall.filter((t) => t[2] > 600)); h.note(J(tall.filter((t) => t[2] > 450)));
	h.check("an animation has nothing of drawing, a 2D project nothing of arms and the camera", ["toolBrush", "newFrame", "newBox"].every((i) => !M.inKind(i, "anim")) && ["mirrorPose", "linkSwitch", "viewFront", "newBox"].every((i) => !M.inKind(i, "flat")) && ["newBox", "viewFront"].every((i) => M.inKind(i, "scene")) && !M.inKind("mirrorPose", "scene"));
	h.check("what only lacks something chosen stays", ["easyEase", "renameLayer", "undo", "deleteKeys"].every((i) => M.inKind(i, "flat")));
	h.check("the kind of a file", J([{ kind: "scene", stage: {} }, { kind: "scene" }, {}].map(M.kindOf)) === '["flat","scene","anim"]');
	const now = { kind: "anim", keys: false, layer: false, clip: false, unseen: false }, W = (id, o) => M.whyGrey(id, { ...now, ...o });
	h.check("a grey entry says what it needs", W("easyEase") === "Select a key first" && W("paste") === "Copy a key first" && W("turnBack") === "Select a part first" && W("turnBack", { kind: "flat" }) === "Select a picture or a drawing first" && W("pasteToSelected", { clip: true }) === "Select a part that the copied keys fit" && W("easyEase", { unseen: true }) === "The keyframes are hidden" && W("play") === undefined);
	const named = (id) => C[id].label; h.check("Delete is the last of its group", Object.values(M.TREE).every((gs) => gs.every((g) => { const i = g.findIndex((x) => typeof x === "string" && /^Delete|^Clear/.test(named(x))); return i < 0 || i === g.length - 1; })));
};
if (require.main === module) { let bad = 0; module.exports({ check: (n, ok, more) => { console.log(`${ok ? "PASS" : "FAIL"}  ${n}${ok || more === undefined ? "" : "  " + JSON.stringify(more)}`); if (!ok) bad++; }, note: (s) => console.log("      " + s) }).then(() => process.exit(bad ? 1 : 0), (e) => { console.error(e); process.exit(1); }); }
