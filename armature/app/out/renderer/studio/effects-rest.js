// While a part is dragged, its effects that show other moments than the playhead's (Delay, Smooth, Loop and so on) rest: the part follows the pointer, and is worked out from its keyframes.
// The view draws `shown(doc)` and a drag is worked out from it; what is kept is `kept(start, next)`, with every effect as it was (docs/120-contract.md, 1).
import { app } from "./app.js";
import * as base from "../../shared/base.mjs";
import { stackOf } from "../../shared/effects.mjs";
import { rowFor } from "../../shared/shake.mjs";

let rows = null;
/** A drag of these rows begins. True when something rests now: then the view has to be drawn anew before the drag looks where things are. */
export function restBegin(doc, dragged) {
	rows = null; if (base.rested(doc, dragged) === doc) return false; rows = dragged;
	const names = [...new Set([...new Set(dragged.map((r) => rowFor(doc, r)))].flatMap((r) => stackOf(doc, r)).filter((e) => e.on && e.k?.rests).map((e) => e.title))];
	app.timeline.notice(`${names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} ${names.length === 1 ? "rests" : "rest"} while you drag`, 3000); return true; // kept for a moment: the first step of the drag would take it away
}
/** The drag is over. True when something rested. */
export function restEnd() { const was = rows !== null; rows = null; return was; }
export const resting = () => rows !== null;
/** The document as the view shows it now. */
export const shown = (doc) => rows === null ? doc : base.rested(doc, rows);
/** What a drag made of `shown(start)`, with the effects of `start`. */
export function kept(start, next) {
	const from = shown(start); if (from === start) return next; if (next === from) return start; if (next.effects === from.effects) return { ...next, effects: start.effects };
	const off = new Set(Object.entries(start.effects).flatMap(([r, l]) => l.filter((e, i) => from.effects[r]?.[i] !== e).map((e) => `${r}#${e.id}`)));
	return { ...next, effects: Object.fromEntries(Object.entries(next.effects ?? {}).map(([r, l]) => [r, l.map((e) => off.has(`${r}#${e.id}`) ? { ...e, on: true } : e)])) };
}
