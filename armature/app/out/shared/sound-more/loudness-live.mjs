// Measures what plays, for the pages that are in sight (sound-worker.js). Made only while one is; otherwise nothing of this runs.
import { Meter } from "./loudness.mjs";
import { POINTS, Sides, Spectrum, balanceOf, curveOf } from "./spectrum.mjs";

/** `loud`: the meters; `spec`: the curve ({ octaves, tilt }). `read()` gives { loud, curve, bands, together, mono } with what was asked for, and is meant for about 30 times a second. */
export class Live {
	constructor({ loud = false, spec = null }) { this.meter = loud ? new Meter() : null; this.spec = spec ? new Spectrum() : null; this.sides = new Sides(); this.set({ spec }); }
	set({ spec }) { this.how = spec; }
	reset() { this.meter?.reset(); this.spec?.reset(); this.sides.reset(); }
	add(L, R) { this.meter?.run(L, R); this.spec?.add(L, R); this.sides.add(L, R); }
	read() { const power = this.spec?.power(); return { loud: this.meter?.read() ?? null, bands: power ? balanceOf(power) : null, curve: power ? curveOf(power, { octaves: this.how.octaves, tilt: this.how.tilt, to: new Float32Array(POINTS) }) : null, ...this.sides.read() }; }
}
