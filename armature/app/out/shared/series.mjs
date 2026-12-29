// A numbered series of pictures (walk_01.png, walk_02.png, …): which files belong together, in what order, and which numbers are missing (0.6.2).
export const SERIES = { count: 1000, bytes: 256 * 1048576 };
/** "walk_07b.png" → { stem: "walk_", n: 7, tail: "b", end: ".png" }, or null without a number. The last number counts. */
export function numberOf(file) {
	const dot = file.lastIndexOf("."), m = /^(.*?)(\d+)(\D*)$/su.exec(dot > 0 ? file.slice(0, dot) : file); if (!m || m[2].length > 15) return null;
	return { stem: m[1], n: Number(m[2]), tail: m[3], end: dot > 0 ? file.slice(dot).toLowerCase() : "" };
}
const key = (x) => `${x.stem.toLowerCase()}/${x.tail.toLowerCase()}/${x.end}`;
/** Of the files in a folder those of the same series as this one. */
export function family(file, all) { const me = numberOf(file); return me ? all.filter((f) => { const x = numberOf(f); return x !== null && key(x) === key(me); }) : [file]; }
/**
 * Files in the order they are shown: { files: [{ file, at }], missing: [numbers], far }. at: the place in the series, counted from 0; numbers that go up in even
 * steps (10, 20, 30) have nothing missing. far: the numbers jump too much to be one series, so the files follow each other.
 */
export function inOrder(files) {
	const got = files.map((file) => ({ file, x: numberOf(file) })), one = got.every((g) => g.x !== null && key(g.x) === key(got[0].x)), byName = (a, b) => a.file.localeCompare(b.file, "en", { numeric: true });
	got.sort((a, b) => one && a.x.n !== b.x.n ? a.x.n - b.x.n : byName(a, b));
	const plain = (far) => ({ files: got.map(({ file }, at) => ({ file, at })), missing: [], far }); if (!one || got.some((g, i) => i > 0 && g.x.n === got[i - 1].x.n)) return plain(false);
	const first = got[0].x.n; let step = 0; for (const g of got) { let a = g.x.n - first, b = step; while (b) [a, b] = [b, a % b]; step = a; }
	const places = got.map((g) => step ? (g.x.n - first) / step : 0); if (places.at(-1) >= 2 * got.length + 50) return plain(true);
	const have = new Set(places), missing = []; for (let i = 0; i < places.at(-1); i++) if (!have.has(i)) missing.push(first + i * step);
	return { files: got.map(({ file }, i) => ({ file, at: places[i] })), missing, far: false };
}
