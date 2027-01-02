// What edge-turns.sh measured: node tools/look/edge-sum.cjs [file]   Per part and number the middle of the runs of each version, with the lowest and the highest run, so that it shows whether the versions lie apart or over each other.
// One value a run: the middle of its drags. Every version took its turn in every round, so the PC's load is shown beside it.
const rows = require("fs").readFileSync(process.argv[2] ?? "test-runs/edge-turns.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
const mid = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; }, by = (l, f) => l.reduce((m, x) => m.set(f(x), [...(m.get(f(x)) ?? []), x]), new Map());
const SEEN = { "late, middle ms": (r) => r.late[0], "late, 95 of 100": (r) => r.late[1], "late, worst": (r) => r.late[2], "shown a second": (r) => r.shown, "gap, 95 of 100": (r) => r.gap[1], "gap, worst": (r) => r.gap[2], "page, ms in all": (r) => r.page, "page, ms a picture shown": (r) => r.page / (r.shown * r.long / 1000), "cpu of the page": (r) => r.cpu[0], "cpu of graphics": (r) => r.cpu[1], "old middle (jumps)": (r) => r.oldMiddle, "empty pictures %": (r) => r.empty / r.pictures * 100, "PC busy %": (r) => r.busy };
for (const [part, l] of by(rows, (r) => r.part)) {
	console.log(`\n${part}`);
	for (const [name, f] of Object.entries(SEEN)) console.log("  " + name.padEnd(26) + [...by(l, (r) => r.v)].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([v, all]) => { const runs = [...by(all, (r) => r.r).values()].map((x) => mid(x.map(f))); return `${v} ${mid(runs).toFixed(1)} (${Math.min(...runs).toFixed(1)} to ${Math.max(...runs).toFixed(1)}, ${runs.length})`.padEnd(46); }).join(""));
}
