"use strict";
// Claude's ops of 1.2.0, one line for each: base.op("name", require("./name-op.cjs")), a module as shake-op.cjs is one: { check, apply, text, summary? } (docs/120-contract.md, 5).
// check(raw, { refuse, only, finite, scene }) gives the op, apply(doc, op, refuse) the document, text(doc, op) what it can change, as text.
module.exports = (base) => {
	// one line for each op
	base.op("link", require("./link-op.cjs"));
	base.op("keyEase", require("./keys-op.cjs"));
	base.op("anchor", require("./anchor-op.cjs"));
	for (const n of require("./effect-op.cjs").NAMES) base.op(n, require("./effect-op.cjs").op);
	base.op("sound", require("./sound-op.cjs"));
	for (const n of ["camera", "removeCamera"]) base.op(n, require("./camera-op.cjs"));
};
