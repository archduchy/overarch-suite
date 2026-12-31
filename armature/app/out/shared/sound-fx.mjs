// The effects of the Sound tab as a list: what each is called and what it can be set to. For both sides; numbers only. How they sound: sound-dsp.mjs.
// A parameter: [id, name, least, most, first, unit, "log" when its slider goes in steps of loudness or pitch, or a list of words for a choice (the number is the place in it)].
const eq = (n, name, f) => [[`f${n}`, `${name} Frequency`, 20, 20000, f, "Hz", "log"], [`g${n}`, `${name} Gain`, -24, 24, 0, "dB"], [`q${n}`, `${name} Width`, .1, 12, n === 1 || n === 4 ? .7 : 1, "", "log"]];
export const FX = {
	eq: { name: "EQ", icon: "sliders", params: [...eq(1, "Low", 120), ...eq(2, "Low Mid", 500), ...eq(3, "High Mid", 2500), ...eq(4, "High", 8000)] },
	lowcut: { name: "Low Cut", icon: "sliders", params: [["freq", "Frequency", 20, 20000, 120, "Hz", "log"], ["slope", "Slope", 0, 2, 1, "", ["12 dB", "24 dB", "48 dB"]], ["q", "Resonance", .3, 12, .7, "", "log"]] },
	highcut: { name: "High Cut", icon: "sliders", params: [["freq", "Frequency", 20, 20000, 6000, "Hz", "log"], ["slope", "Slope", 0, 2, 1, "", ["12 dB", "24 dB", "48 dB"]], ["q", "Resonance", .3, 12, .7, "", "log"]] },
	comp: { name: "Compressor", icon: "sliders", params: [["threshold", "Threshold", -60, 0, -18, "dB"], ["ratio", "Ratio", 1, 20, 4, ": 1", "log"], ["attack", "Attack", .1, 200, 10, "ms", "log"], ["release", "Release", 5, 2000, 120, "ms", "log"], ["knee", "Knee", 0, 24, 6, "dB"], ["gain", "Make-up Gain", -12, 36, 0, "dB"], ["mix", "Mix", 0, 100, 100, "%"]] },
	dist: { name: "Distortion", icon: "sliders", params: [["shape", "Shape", 0, 3, 0, "", ["Soft", "Hard", "Fold", "Bit Crush"]], ["drive", "Drive", 0, 48, 12, "dB"], ["tone", "Tone", 200, 20000, 12000, "Hz", "log"], ["gain", "Output", -36, 12, -6, "dB"], ["mix", "Mix", 0, 100, 100, "%"]] },
	delay: { name: "Delay", icon: "sliders", params: [["time", "Time", 1, 2000, 250, "ms", "log"], ["feedback", "Feedback", 0, 95, 35, "%"], ["cut", "High Cut", 200, 20000, 6000, "Hz", "log"], ["side", "Side to Side", 0, 1, 0, "", ["Off", "On"]], ["mix", "Mix", 0, 100, 25, "%"]] },
	reverb: { name: "Reverb", icon: "sliders", params: [["size", "Size", 0, 100, 45, "%"], ["decay", "Decay", .1, 12, 1.4, "s", "log"], ["before", "Pre-Delay", 0, 250, 12, "ms"], ["damp", "High Cut", 500, 20000, 7000, "Hz", "log"], ["low", "Low Cut", 20, 2000, 150, "Hz", "log"], ["width", "Width", 0, 100, 100, "%"], ["mix", "Mix", 0, 100, 20, "%"]] },
	width: { name: "Stereo Width", icon: "sliders", params: [["width", "Width", 0, 200, 100, "%"], ["swap", "Swap Sides", 0, 1, 0, "", ["Off", "On"]]] }
};
export const FX_MOST = 12;
/** A new effect of this kind with its first settings. */
export const newFx = (id, kind) => ({ id, kind, on: true, ...Object.fromEntries(FX[kind].params.map(([p, , , , first]) => [p, first])) });
