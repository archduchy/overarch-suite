// The sums of both bundles without a window: some of their source files as functions of their own, with the files beside them (as shake-whole.cjs does it). For tests that run in plain node.
const path = require("node:path"), fs = require("node:fs"), { pathToFileURL } = require("node:url"), { createRequire } = require("node:module");
/** `parts`: names of source files; `names`: what to hand out, "$name" for one that may be missing. */
function piece(file, parts, names, given = {}) {
	const text = fs.readFileSync(file, "utf8"), all = [...text.matchAll(/^\/\/ (?:src|node_modules)\/.*$/gm)].map((m) => [m[0].slice(7), m.index]), cut = (n) => { const i = all.findIndex(([x]) => x === n); if (i < 0) throw new Error("not in the bundle: " + n); return text.slice(all[i][1], all[i + 1]?.[1]); };
	const out = names.map((n) => n[0] === "$" ? `${n.slice(1)}: typeof ${n.slice(1)} === "undefined" ? undefined : ${n.slice(1)}` : n);
	// what the bundle takes from app/out/shared by an import line, under the names it gives it
	for (const [, l, from] of text.matchAll(/^import \{([^}]*)\} from "(\.[^"]*\/shared\/[^"]+)";/gm)) { const m = require(path.resolve(path.dirname(file), from)); for (const n of l.split(",")) { const [a, b = a] = n.trim().split(" as "); given = { [b]: m[a], ...given }; } }
	return new Function(...Object.keys(given), `${parts.map(cut).join("\n")}\nreturn { ${out.join(", ")} };`)(...Object.values(given));
}
/** root: app/out of the version to look at. Gives { M (main), W (window), own (the files beside), copy (a safety copy's text), side(B): from now on the files beside belong to that bundle }. */
async function open(root) {
	const own = {}; for (const n of ["shake", "retime", "kinds", "flat", "twin", "roblox", "base", "links", "anchor", "anchor-spots", "anchor-fit"]) if (fs.existsSync(path.join(root, "shared", `${n}.mjs`))) own[n] = await import(pathToFileURL(path.join(root, "shared", `${n}.mjs`)).href);
	const main = path.join(root, "main/index.js"), core = ["core/curves.ts", "core/layer-defs.ts", "core/props.ts", "core/parse-util.ts", "core/doc.ts"], both = ["serialize", "parseScene", "serializeScene", "layerKinds", "layerDefs", "propIds", "hasProp", "valueAt", "setValue", "nullLocal", "cfMul", "poseAt", "poseToWorld", "sceneAt", "setParent", "removeLayer", "nextNumber", "shownAt", "setShown", "$baseTorso", "poseFromWorld", "restPose"];
	const M = piece(main, [...core, "core/rig.ts", "core/reduce.ts", "core/ops.ts", "core/camera.ts", "core/scene-eval.ts", "core/scene-ops.ts", "core/weapons.ts"], [...both, "parse: parse$2", "applyOps", "applySceneOps"], { require: createRequire(main) });
	const W = piece(path.join(root, "renderer/assets/index-BarETlm1.js"), [...core, "core/rig.ts", "core/nav.ts", "core/camera.ts", "core/scene-eval.ts", "core/scene-posing.ts", "core/posing.ts", "core/presets.ts", "core/pose-keys.ts", "core/clip.ts", "core/mirror.ts"], [...both, "parse", "newDoc", "newScene: newScene$1", "isAngle", "propLabel", "keyGroups", "copyKeys", "pasteKeys", "duplicateKeys", "poseLayer", "mirrorClip", "mirrorPose: mirrorPose$1", "mirrorId", "keyIds", "keyWholePose", "recordKeys", "toggleStopwatch", "layerFrame", "gizmoLocal", "sceneGizmoLocal", "setRotation", "setSceneRotation"]);
	const side = (B) => { own.kinds.register(B.layerKinds, { cfMul: B.cfMul, nullLocal: B.nullLocal, valueAt: B.valueAt, setValue: B.setValue, layerDefs: B.layerDefs, torsoAt: B.baseTorso, poseToWorld: B.poseToWorld, poseFromWorld: B.poseFromWorld, restPose: B.restPose }); return B; }; side(M); side(W);
	const auto = fs.readFileSync(path.join(root, "renderer/studio/recovery.js"), "utf8"), line = (n) => { const i = auto.indexOf(n); if (i < 0) throw new Error("not in recovery.js: " + n); return auto.slice(i, auto.indexOf("\n", i)); }, from = auto.indexOf("export function* pieces");
	const pieces = new Function("app", `const S = JSON.stringify, ITEMS = ${auto.match(/ITEMS = (\d+)/)[1]};\n${line("const text = (doc)")}\n${line("const keyOut = ")}\n${auto.slice(from, auto.indexOf("\n}", from) + 2).replace("export ", "")}\nreturn pieces;`)({ isFlat: (d) => !!d.stage, isScene: (d) => d.kind === "scene", serialize: W.serialize, serializeScene: W.serializeScene, layerKinds: W.layerKinds });
	return { M, W, own, side, copy: (doc) => [...pieces(doc)].join("") };
}
module.exports = { piece, open };
