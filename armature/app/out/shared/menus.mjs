// What stands in the menu bar: the groups of each menu, the lists beside an entry, what is left out because this kind of file can never do it, and why an entry is grey.
// The names of the entries and their keys are the bundle's (COMMAND_MENU, keymap_default); an entry may stand in one menu only, but for `also`. Without a page: tools/tests/menu-tree.cjs.

/** A list beside its entry. */
const beside = (key, name, ...groups) => ({ key, name, groups }), also = (id) => ({ also: id });
/** Each menu is a list of groups, with a thin line between two of them. */
export const TREE = {
	File: [
		["new", "newScene", "newDraw"], ["open", "openRecent", "openSave"], ["save", "saveAs", "saveNextTake"],
		["importModel", "importPicture", "importSeries", "importSounds", "importJson", "importRoblox"], ["exportResult", "exportAgain", "soundsToRoblox"], ["closeTab"]
	],
	Edit: [
		["undo", "redo"], ["cut", "copy", "paste", "pasteToSelected", "pasteMirrored", "duplicate", "deleteKeys"],
		["selectAllKeys", "selectAllLayers", "selectBefore", "selectAfter", "selectEqual", "deselect"],
		[beside("tools", "Tools", ["toolSelect", "toolBrush", "toolEraser", "toolFill", "toolPick", "toolHand"], ["brushSmaller", "brushLarger"], ["stageFit"])], ["keyboardShortcuts"]
	],
	Composition: [["compSettings", "stageSettings"], ["addMarker"], ["workAreaStartHere", "workAreaEndHere"]],
	Layer: [
		[beside("new", "New", ["newCamera"], ["newNull", "newBox", "newBall", "newPlane", "newLight"], ["newDrawing"])],
		["renameLayer", "duplicateLayer", beside("order", "Order", ["bringToFront", "bringForward", "sendBackward", "sendToBack"])],
		["revealRotation", "revealSlide", "revealScale", "anchorTool", "toggleHandleSpace"], ["turnBack", "placeBack", "sizeBack", "anchorToMiddle", "anchorReset"],
		["linkSwitch", "unlinkHold", "linkAll"], ["revealKeyed", "revealChanged", "selectOtherSide"]
	],
	Effect: [
		["effectsControls", "effectsList", "effectsLast"], ["effectsShake", "effectsSway", "effectsOvershoot", "effectsBounce"], ["effectsDelay", "effectsSteps", "effectsSmooth", "effectsLoop"],
		["effectsBlur", "effectsGlow", "effectsDropShadow", "effectsOutline", "effectsTint", "effectsBrightnessContrast", "effectsHueSaturation"],
		[beside("part", "Effects of the Selected Part", ["effectsCopy", "effectsPaste", "effectsPasteOriginal", "effectsPasteSame"], ["effectsSave", "effectsImport"], ["effectsKeys", "effectsClear"])]
	],
	Animation: [
		["newFrame", "duplicateFrame", "holdLonger", "holdShorter", "deleteFrame"], ["toggleAutoKey", "keyPose", "mirrorPose"],
		["easyEase", "easyEaseIn", "easyEaseOut", "linearKeys", "autoBezier", "toggleHold",
			beside("keys", "More about Keys", ["keyVelocity", "keyInterpolation"], ["pasteEase", "reverseKeys"], ["nudgeBack", "nudgeForward", "nudgeBack10", "nudgeForward10"])],
		["inBetween", "addShake", "closeLoop", "mirrorLater"], [beside("time", "Time", ["insertFrame", "removeFrame"], ["insertFrames"])]
	],
	View: [
		["play", beside("speed", "Speed", ["speedFull", "speedHalf", "speedQuarter"]), beside("go", "Go To", ["prevItem", "nextItem"], ["frameBack", "frameForward", "back10", "forward10"], ["goStart", "goEnd", "goWorkAreaStart", "goWorkAreaEnd"], ["typeTime"])],
		["toggleGraph", "toggleSound", beside("sound", "Sound View", ["toggleWaveforms", "toggleTimelineSounds", "toggleSoundKeyframes"])], ["zoomIn", "zoomOut", "zoomFit"],
		[beside("camera", "Camera", ["viewFront", "viewCustom1", "viewActive", "lookThroughCamera"], ["lookAtPart"], ["cycleCamera"])],
		["showPath", "hidePart", "showAllParts"], ["toggleOnionSkin", "onionSettings"], ["togglePresets", "toggleSplitRows"]
	],
	Window: [["workspaces", "saveWorkspace", "manageWorkspaces", "resetLayout"], ["maximizePanel", "panelTabs"]], // its panels follow: they come and go
	Help: [["firstSteps", "mouseHelp", also("keyboardShortcuts")], ["whatsNew"]]
};
/** The lists beside an entry, by their key. */
export const besides = () => Object.entries(TREE).flatMap(([menu, groups]) => groups.flat().filter((x) => x.groups).map((x) => ({ menu, ...x })));
/** Every command of a menu in its order, what is in its lists too. */
export const inMenu = (menu) => TREE[menu].flat().flatMap((x) => x.groups ? x.groups.flat() : typeof x === "string" ? [x] : []);

// A file is an animation of the R6 character ("anim"), a 3D scene ("scene") or a 2D project ("flat").
export const kindOf = (doc) => doc.stage !== undefined ? "flat" : doc.kind === "scene" ? "scene" : "anim";
const only = (kinds, ...ids) => ids.map((id) => [id, kinds]);
const FITS = new Map([
	...only(["anim"], "mirrorPose", "keyPose", "pasteMirrored", "mirrorLater", "linkSwitch", "unlinkHold", "linkAll", "selectOtherSide", "saveNextTake"),
	...only(["scene"], "newNull", "newBox", "newBall", "newPlane", "newLight"),
	...only(["flat"], "importPicture", "importSeries", "newDrawing", "toolSelect", "toolBrush", "toolEraser", "toolFill", "toolPick", "toolHand", "stageFit", "brushSmaller", "brushLarger", "stageSettings", "newFrame", "duplicateFrame", "deleteFrame", "holdLonger", "holdShorter", "bringForward", "sendBackward", "bringToFront", "sendToBack"),
	...only(["anim", "scene"], "newCamera", "toggleHandleSpace", "cycleCamera", "viewFront", "viewCustom1", "viewActive", "lookThroughCamera", "lookAtPart", "showPath", "hidePart", "showAllParts"),
	...only(["scene", "flat"], "renameLayer", "duplicateLayer", "anchorTool", "anchorToMiddle", "anchorReset", "revealScale", "sizeBack")
]);
/** Whether this kind of file can ever do it. What only lacks something chosen stays in its menu, grey. */
export const inKind = (id, kind) => FITS.get(id)?.includes(kind) ?? true;

const KEYS = new Set(["cut", "copy", "nudgeBack", "nudgeForward", "nudgeBack10", "nudgeForward10", "easyEase", "easyEaseIn", "easyEaseOut", "toggleHold", "keyVelocity", "reverseKeys", "linearKeys", "keyInterpolation", "autoBezier", "selectEqual", "mirrorLater"]);
const CHOSEN = new Set(["renameLayer", "duplicateLayer", "turnBack", "placeBack", "sizeBack", "bringForward", "sendBackward", "bringToFront", "sendToBack", "hidePart", "addShake", "linkSwitch", "unlinkHold", "effectsCopy", "effectsSave"]);
const SAYS = {
	undo: "Nothing to undo", redo: "Nothing to bring back", newCamera: "This animation has its camera already", linkAll: "Every part is linked", showAllParts: "No part is hidden", deselect: "Nothing is selected",
	selectBefore: "No key stands before the playhead", selectAfter: "No key stands after the playhead", inBetween: "There are no keys yet", effectsKeys: "Nothing chosen has an effect that can become keys", effectsClear: "Nothing chosen has an effect",
	newFrame: "Make a drawing first", duplicateFrame: "Make a drawing first", deleteFrame: "Make a drawing first", holdLonger: "Make a drawing first", holdShorter: "Make a drawing first", effectsLast: "No effect was applied yet"
};
/**
* Why an entry is grey, as a line for its tooltip. `now`: { kind, keys: some are selected, layer: one is, clip: keys were copied, unseen: the keyframes are hidden }.
* undefined: nothing more to say than what the entry does.
*/
export function whyGrey(id, now) {
	const part = now.kind === "anim" ? "a part" : now.kind === "scene" ? "a layer" : "a picture or a drawing"; if (now.unseen) return "The keyframes are hidden";
	if (KEYS.has(id)) return "Select a key first"; if (CHOSEN.has(id)) return `Select ${part} first`; if (SAYS[id]) return SAYS[id];
	switch (id) {
		case "deleteKeys": case "duplicate": return now.kind === "anim" ? "Select a key first" : `Select a key or ${part} first`;
		case "paste": case "pasteMirrored": return "Copy a key first";
		case "pasteToSelected": return now.clip ? `Select ${part} that the copied keys fit` : "Copy a key first";
		case "pasteEase": return now.clip ? "Select a key first" : "Copy a key first";
		case "selectOtherSide": return "Select an arm or a leg first";
		case "anchorToMiddle": case "anchorReset": return now.kind === "scene" ? "Select a model, an object or a null first" : "Select a picture or a drawing first";
		case "effectsPaste": case "effectsPasteOriginal": case "effectsPasteSame": return now.layer ? "Copy an effect first" : `Select ${part} first`;
	}
}
