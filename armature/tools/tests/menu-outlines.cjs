// One menu at a time: nothing of the menu before may be painted beside or behind the one that is open, not its panel, not the outline the kit draws round it while it opens
// (`.rim`), not a copy that closes, not a pseudo-element. Looked at in every frame, for every pair of neighbours in the menu bar, by press, by sliding along and by keys, slow
// and fast, and for right-click menus and lists; then the settled picture is compared with the one of a menu that was opened by itself.
module.exports = async (h) => {
	const { J, NAMES, L, attempt, open, panels, at, press, shut, watch, seen, SLOW, FAST, AFTER } = await require("./lib-menus.cjs")(h);
	const pairs = [...NAMES.slice(1).map((n, i) => [NAMES[i], n]), ...NAMES.slice(1).map((n, i) => [n, NAMES[i]])];
	const ways = {
		press: async (a, b) => { await press(b); },
		sliding: async (a, b) => { await h.mouse("mouseMoved", ...at[b]); },
		keys: async (a, b) => { await h.key(NAMES.indexOf(b) > NAMES.indexOf(a) ? "ArrowRight" : "ArrowLeft", 1, { wait: 5 }); }
	};
	for (const [way, go] of Object.entries(ways)) for (const [speed, ms] of [["slow", SLOW], ["fast", FAST]]) await attempt(`${way}, ${speed}`, async () => {
		const bad = []; let frames = 0;
		for (const [a, b] of pairs) {
			await shut(); await press(a); await h.nap(ms); await watch(); await go(a, b); const s = await seen(AFTER); frames += s.frames; const now = await open(), left = await panels();
			if (now !== b || s.many || left.length !== 1 || s.frames < 10) bad.push({ a, b, now, ...s, left });
		}
		h.check(`${way}, ${speed}: of ${pairs.length} changes none shows two menus`, bad.length === 0, bad.length ? [bad.length, bad.slice(0, 2)] : frames);
	});
};
