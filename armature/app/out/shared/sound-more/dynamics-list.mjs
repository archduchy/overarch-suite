// Gate, transient shaper, multiband, saturation and the like: what each effect is called and can be set to, in the shape of sound-fx.mjs (docs/180-contract.md). How they sound: dynamics.mjs.
// `tip`: what the effect is for; `tips`: one for each of its controls. Both for the window.
const band = (n, name, t, u, g) => [[`t${n}`, `${name} Threshold`, -60, 0, t, "dB"], [`u${n}`, `${name} Lift Below`, -80, 0, u, "dB"], [`g${n}`, `${name} Gain`, -24, 24, g, "dB"]];
const bandTips = (n, name) => ({ [`t${n}`]: `${name} louder than this are turned down`, [`u${n}`]: `${name} quieter than this are lifted up. All the way left: no lift`, [`g${n}`]: `How loud the ${name.toLowerCase()} are afterwards` });
export const LIST = {
	gate: {
		name: "Gate / Expander", icon: "sliders", listens: true, tip: "Turns down what is quieter than the threshold: noise and room between hits, or a long tail. It can open by the sound of another track",
		params: [["threshold", "Threshold", -80, 0, -38, "dB"], ["ratio", "Ratio", 1, 50, 10, ": 1", "log"], ["range", "Range", -90, 0, -48, "dB"], ["attack", "Attack", .05, 100, .5, "ms", "log"], ["hold", "Hold", 10, 1000, 40, "ms", "log"], ["release", "Release", 5, 2000, 140, "ms", "log"], ["hyst", "Hysteresis", 0, 18, 4, "dB"]],
		tips: { threshold: "Louder than this, the gate is open and the sound passes unchanged", ratio: "How steeply it closes below the threshold. 2 : 1 is a gentle expander, 10 : 1 and more a gate", range: "The most it turns the sound down when it is closed", attack: "How long it takes to open", hold: "How long it stays open after the sound fell below the threshold", release: "How long it takes to close by the whole range", hyst: "How far below the threshold the sound has to fall before the gate closes. More of it stops fluttering" }
	},
	transient: {
		name: "Transient Shaper", icon: "sliders", tip: "More or less punch at the start of every hit, and more or less of what rings after it, no matter how loud the sound is",
		params: [["attack", "Attack", -15, 15, 6, "dB"], ["sustain", "Sustain", -15, 15, -3, "dB"], ["length", "Attack Length", 1, 100, 15, "ms", "log"], ["ring", "Sustain Length", 30, 1500, 300, "ms", "log"], ["gain", "Output", -24, 12, 0, "dB"]],
		tips: { attack: "How much louder or quieter the start of each hit gets", sustain: "How much louder or quieter the body and the tail after each hit get", length: "How long the start of a hit is", ring: "How long after a hit the tail is held up or pulled down", gain: "How loud it is afterwards" }
	},
	multiband: {
		name: "Multiband Compressor", icon: "sliders", tip: "Evens out lows, mids and highs each by itself: what is loud is turned down, what is quiet is lifted up. Turned up it gives a dense, bright, hyped sound",
		params: [["amount", "Amount", 0, 100, 60, "%"], ["low", "Low Crossover", 40, 800, 140, "Hz", "log"], ["high", "High Crossover", 1000, 12000, 2500, "Hz", "log"], ...band(1, "Low", -22, -40, 1), ...band(2, "Mid", -24, -42, 0), ...band(3, "High", -30, -46, 3), ["ratio", "Ratio Down", 1, 50, 4, ": 1", "log"], ["lift", "Ratio Up", 1, 10, 2.5, ": 1", "log"], ["attack", "Attack", .5, 200, 10, "ms", "log"], ["release", "Release", 5, 2000, 130, "ms", "log"]],
		tips: { amount: "How much of all this is done. 0 leaves the sound as it was", low: "Where the lows end and the mids begin", high: "Where the mids end and the highs begin", ...bandTips(1, "Lows"), ...bandTips(2, "Mids"), ...bandTips(3, "Highs"), ratio: "How strongly what is loud is turned down", lift: "How strongly what is quiet is lifted up, by 24 dB at most", attack: "How fast it turns down. The lows take twice as long, the highs half as long", release: "How fast it comes back and lifts up. The lows take twice as long, the highs half as long" }
	},
	saturation: {
		name: "Saturation", icon: "sliders", tip: "Warmth, body and grit from tape, a tube or a hard circuit. The loudness stays about the same, so you hear the colour and not the volume",
		params: [["shape", "Shape", 0, 2, 0, "", ["Tape", "Tube", "Hard"]], ["drive", "Drive", 0, 36, 12, "dB"], ["cut", "High Cut", 1000, 20000, 16000, "Hz", "log"], ["level", "Loudness", 0, 1, 0, "", ["Kept", "As Driven"]], ["gain", "Output", -24, 12, 0, "dB"], ["mix", "Mix", 0, 100, 100, "%"]],
		tips: { shape: "Tape: soft, the highs give in first. Tube: warm, with even overtones. Hard: edgy and bright", drive: "How hard the sound is pushed into it", cut: "Takes the top off the saturated sound", level: "Kept: as loud as it came in, however hard it is driven. As Driven: it gets as loud as the drive makes it", gain: "How loud it is afterwards", mix: "How much of the saturated sound is heard, against the plain one" }
	},
	exciter: {
		name: "Exciter", icon: "sliders", tip: "Makes new highs out of the highs that are there, so that a dull sound gets sparkle and bite. An EQ can only turn up what is there already",
		params: [["freq", "Above", 800, 12000, 2500, "Hz", "log"], ["drive", "Harmonics", 0, 36, 18, "dB"], ["mix", "Amount", 0, 100, 35, "%"]],
		tips: { freq: "Only what is above this makes new highs", drive: "How rich the new highs are", mix: "How much of them is added. The sound itself stays as it is" }
	},
	sub: {
		name: "Low End Enhancer", icon: "sliders", tip: "Weight for hits and creatures: a tone an octave below the lows, and overtones that let the lows be heard on phones and small speakers",
		params: [["freq", "Lows Up To", 40, 250, 110, "Hz", "log"], ["sub", "Octave Below", 0, 100, 45, "%"], ["harm", "Overtones", 0, 100, 35, "%"], ["low", "Original Lows", -24, 12, 0, "dB"], ["gain", "Output", -24, 12, 0, "dB"]],
		tips: { freq: "Only what is below this makes new lows and overtones", sub: "How much of the tone an octave below is added. It needs large speakers or headphones to be heard", harm: "How much of the overtones is added. They are what small speakers can play", low: "How loud the lows of the sound itself are. Turn them down for small speakers", gain: "How loud it is afterwards" }
	},
	ducker: {
		name: "Ducker", icon: "sliders", listens: true, tip: "Makes room: turns this down while another track or bus is heard. Choose which one it listens to, else it does nothing. Take it to set every step by hand; Duck… in the mixer is the quick way",
		params: [["amount", "Amount", 0, 48, 12, "dB"], ["threshold", "Threshold", -80, 0, -40, "dB"], ["attack", "Attack", 1, 500, 15, "ms", "log"], ["hold", "Hold", 0, 2000, 60, "ms"], ["release", "Release", 10, 5000, 300, "ms", "log"]],
		tips: { amount: "How much quieter this gets", threshold: "How loud the other sound has to be. 6 dB above this, the whole amount is taken away", attack: "How long it takes to go down", hold: "How long it stays down after the other sound is over", release: "How long it takes to come back" }
	},
	deess: {
		name: "De-esser / Dynamic EQ", icon: "sliders", tip: "Turns one range of tones down only while it is too loud: hiss, harsh scrapes, a ringing tone. With a Range above 0 it turns it up instead",
		params: [["shape", "Shape", 0, 1, 0, "", ["Band", "All Above"]], ["freq", "Frequency", 40, 16000, 6500, "Hz", "log"], ["q", "Width", .3, 12, 1.2, "", "log"], ["threshold", "Threshold", -70, 0, -34, "dB"], ["ratio", "Ratio", 1, 20, 4, ": 1", "log"], ["range", "Range", -24, 12, -12, "dB"], ["attack", "Attack", .1, 100, 1.5, "ms", "log"], ["release", "Release", 5, 1000, 70, "ms", "log"], ["hear", "Hear", 0, 1, 0, "", ["Result", "What It Changes"]]],
		tips: { shape: "Band: only the tones round the frequency. All Above: everything above it", freq: "The tones it works on", q: "How narrow the band is. Higher is narrower", threshold: "Only when these tones are louder than this something happens", ratio: "How strongly they are changed", range: "The most they are turned down, or up when it is above 0", attack: "How fast it starts", release: "How fast it stops", hear: "What It Changes: only the part that is taken away or added, to find the right place" }
	},
	clipper: {
		name: "Clipper", icon: "sliders", tip: "Cuts off the tips of the wave so that a hit gets louder and denser without a limiter's pumping. Nothing comes out above the ceiling",
		params: [["drive", "Input", -12, 24, 4, "dB"], ["ceiling", "Ceiling", -24, 0, -1, "dB"], ["soft", "Softness", 0, 100, 30, "%"], ["mix", "Mix", 0, 100, 100, "%"]],
		tips: { drive: "How far the sound is pushed up into the ceiling", ceiling: "The loudest it can get, with Mix at 100%", soft: "0: a hard edge. Higher: it bends gently before the ceiling", mix: "How much of the clipped sound is heard, against the plain one" }
	}
};
