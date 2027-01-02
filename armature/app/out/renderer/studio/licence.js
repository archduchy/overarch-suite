// Help > Licence: whether the menu has it, and opening the two files (main/licence.cjs).
import { app } from "./app.js";
let there = false; window.licence.there().then((yes) => { there = yes; }, (e) => console.error(e));
export const licence = {
	/** The program has its licence beside it. */
	there: () => there,
	open: () => window.licence.open().catch((e) => app.timeline.notice(e.message, 7000))
};
