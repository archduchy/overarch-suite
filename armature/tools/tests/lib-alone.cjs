// A test without a window, run alone by node: prints each check, and never hangs without a word. When nothing was checked for `quiet` ms, or the program goes on after the last check, it says where and why, is red, and ends.
const J = JSON.stringify, AFTER = 10000; // ms for what is still written at the end
module.exports = (run, root, quiet = 120000) => {
	let last = "the start", timer = null; const bad = (...a) => { process.exitCode = 1; console.log("BAD ", ...a); }, left = () => process.getActiveResourcesInfo().join(", ");
	const over = (ms, why) => { clearTimeout(timer); timer = setTimeout(() => { bad(`${why()}. Still open: ${left()}`); process.exit(1); }, ms); }, going = () => over(quiet, () => `it hangs: nothing for ${quiet / 1000} s after "${last}"`); going();
	return run((n, ok, got) => { last = n; going(); if (ok) console.log("ok  ", n); else bad(n, J(got)?.slice(0, 700) ?? ""); }, root).catch((e) => bad(e.stack.slice(0, 1500))).finally(() => { over(AFTER, () => `it is over, but something keeps the program running`); timer.unref(); });
};
