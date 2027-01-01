"use strict";
// The short answer of Claude's tool sample_pose about the feet of R6 characters: how high each one is, where it stands and how far it drifts while it stands. Reads only.
const LEGS = ["Right Leg", "Left Leg"], COLUMNS = ["frame", ...["right", "left"].flatMap((s) => [`${s} height`, `${s} x`, `${s} z`])], round = (v) => Number(v.toFixed(3)) + 0;
/** frames: whole numbers, in the order asked. at(frame): { part: { p, r } } of one body. */
async function feetOf(frames, at) {
	const { BODY, NEAR, corners } = await import("../shared/checks.mjs"), seen = frames.map((f) => { const w = at(f); return LEGS.map((leg) => { const c = corners(w[leg], BODY[leg]), d = BODY[leg][1] / 2, { p, r } = w[leg]; return { c, height: Math.min(...c.map((q) => q[1])), x: p[0] - r[1] * d, z: p[2] - r[7] * d }; }); });
	const out = { columns: COLUMNS, frames: seen.map((two, n) => [frames[n], ...two.flatMap((f) => [round(f.height), round(f.x), round(f.z)])]) };
	LEGS.forEach((leg, l) => {
		const heights = seen.map((two) => two[l].height), find = (v) => heights.indexOf(v), low = Math.min(...heights), high = Math.max(...heights), stands = []; let now = null;
		for (let n = 0; n < frames.length; n++) {
			if (heights[n] > NEAR) { now = null; continue; }
			// the corners that are on the ground both times: a foot that only rolls over its tip, or turns where it stands, does not drift
			const on = now ? seen[n][l].c.map((c, i) => [seen[n - 1][l].c[i], c]).filter(([a, b]) => a[1] - heights[n - 1] < .02 && b[1] - heights[n] < .02) : [];
			if (!on.length) stands.push(now = { from: frames[n], to: frames[n], drift: [0, 0], most: 0 }); else { now.to = frames[n]; for (const [i, k] of [[0, 0], [1, 2]]) now.drift[i] += on.reduce((s, [a, b]) => s + b[k] - a[k], 0) / on.length; now.most = Math.max(now.most, Math.hypot(...now.drift)); }
		}
		out[leg] = { lowest: { height: round(low), frame: frames[find(low)] }, highest: { height: round(high), frame: frames[find(high)] }, stands: stands.map((s) => ({ ...s, drift: s.drift.map(round), most: round(s.most) })) };
	});
	return out;
}
/** For the description of the tool. */
const HELP = " feet: true gives only the feet, in a short answer, and without frames at every frame: a row of numbers for each frame {height of its lowest corner over the ground, x and z of the middle of its sole}, and for each leg its lowest and highest moment and stands: from which frame to which it stands, with its drift [x, z] over the ground from there to there and the most it was away.";
module.exports = { feetOf, HELP };
