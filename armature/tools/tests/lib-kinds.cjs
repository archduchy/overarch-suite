// A new file of each kind, for tests that look at all three.
module.exports = (h) => {
	const D = require("./lib-draw.cjs")(h), X = require("./lib.cjs")(h), S = require("./lib-studio.cjs")(h); let n = 0;
	return { kinds: async (kind) => { if (kind === "anim") await X.fresh({}); else if (kind === "flat") await D.project("Kinds " + n++, 64, 64); else await S.newScene("Kinds " + n++); await h.until(`(()=>{const d=window.__animator.store.doc,k=d.stage!==undefined?"flat":d.kind==="scene"?"scene":"anim";return k==="${kind}"})()`, 8000); await h.nap(200); } };
};
