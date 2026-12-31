// The ready-made presets for the movement effects, in the form of a preset file (docs/120-contract.md, 2.5). Sizes in studs and degrees, for 3D; times in seconds from the playhead.
// A strength with keys begins at 0: what stands before the first key is what that key says, so anything else would shake long before the hit.
const key = (t, v, soft = 0) => ({ t, v, inInterp: soft ? "bezier" : "linear", outInterp: "linear", inEase: { speed: 0, influence: soft || 33.33 }, outEase: { speed: 0, influence: 33.33 }, continuous: !soft });
const axes = (x, y, z) => [[x, 1], [y, 1], [z, 1]];
const shake = (name, tip, speed, position, rotation, amount) => ({
	format: "armature-effects", version: 1, name, tip, app: "1.2.0", space: "3d", width: null, fps: 60,
	effects: [{ kind: "shake", on: true, name: null, position: axes(...position), rotation: axes(...rotation), seed: 1, loop: false, values: { ...amount ? {} : { amount: 1 }, speed }, keys: amount ? { amount } : {} }]
});
export const MOVE_PRESETS = [
	shake("Hand Tremble", "A hand or an arm that isn't quite still", 8, [.02, .02, .02], [1.5, 1, 1.5]),
	shake("Camera Hit", "A short, hard knock, for a blow that lands", 14, [.15, .25, .1], [1.2, .8, 1.5], [key(0, 0), key(.02, 1), key(.17, .35), key(.45, 0, 60)]),
	shake("Explosion", "A big jolt that dies away in a second and a half", 11, [.5, .6, .3], [3, 2, 4], [key(0, 0), key(.03, 1), key(.25, .55), key(1.4, 0, 60)]),
	shake("Handheld Camera", "The slow, small drift of a camera held by hand", .7, [.06, .08, .03], [.5, .6, .25])
];
