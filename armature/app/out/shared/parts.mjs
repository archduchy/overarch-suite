// The features of 1.2.0 that hang on shared/base.mjs: one line for each, and nowhere else. What a part object holds: docs/120-contract.md.
// The order here doesn't matter; the order in the file and in the timeline is base.mjs's.
import { part as anchor } from "./anchor.mjs";
import { autoBezier } from "./auto-bezier.mjs";
import { effects } from "./effects.mjs";
import { links } from "./links.mjs";

export const PARTS = [
	links,
	effects,
	anchor,
	autoBezier
];
