// The keys of the Sound view in words: the one list that Edit > Keyboard Shortcuts… and Help > Mouse… both show. They are fixed, so they are only read there. The keys themselves are in sound-keys.js,
// sound-pattern.js and sound-hand.js; tools/tests/sound-key-list.cjs holds this list against them, in both directions.

/** What a key does: `keys` as the app writes chords, `act` the name keyAction gives (with its step, in the order of the keys), `part` where it works when that is not the whole view. */
export const SOUND_KEYS = [
	{ keys: ["Left", "Right"], act: ["step -1", "step 1"], does: "Move the playhead 1 frame" },
	{ keys: ["Shift+Left", "Shift+Right"], act: ["step -5", "step 5"], does: "Move the playhead 5 frames" },
	{ keys: ["Up", "Down"], act: ["before", "after"], does: "Go to the start or end of a sound before, or after" },
	{ keys: ["V"], act: ["select"], does: "Select: choose and move sounds" },
	{ keys: ["C"], act: ["razor"], does: "Razor: cut where you click" },
	{ keys: ["Y"], act: ["slip"], does: "Slip: move the sound inside its clip" },
	{ keys: ["P"], act: ["draw"], does: "Draw: paint the chosen sound" },
	{ keys: ["S"], act: ["snap"], does: "Snap on or off" },
	{ keys: ["Enter"], act: ["place"], does: "Put the sound chosen in the library at the playhead" },
	{ keys: ["Alt+Left", "Alt+Right"], act: ["nudge -1", "nudge 1"], does: "Move the chosen sounds 1 frame" },
	{ keys: ["Alt+Shift+Left", "Alt+Shift+Right"], act: ["nudge -5", "nudge 5"], does: "Move the chosen sounds 5 frames" },
	{ keys: ["Ctrl+Alt+Left", "Ctrl+Alt+Right"], act: ["nudgeMs -1", "nudgeMs 1"], does: "Move the chosen sounds 1 ms" },
	{ keys: ["Ctrl+K"], act: ["cut"], does: "Cut at the playhead" },
	{ keys: ["Q"], act: ["trimStart"], does: "Cut off what is before the playhead and close up" },
	{ keys: ["W"], act: ["trimEnd"], does: "Cut off what is after the playhead and close up" },
	{ keys: ["Shift+Delete"], act: ["ripple"], does: "Delete the chosen sounds and close up" },
	{ keys: ["Ctrl+B"], act: ["duplicate"], does: "A copy right behind the chosen sounds" },
	{ keys: ["Shift+D"], act: ["fades"], does: "Fade the ends, or one sound into the next" },
	{ keys: ["M"], act: ["mute"], does: "Mute the chosen sounds, or hear them again" },
	{ keys: ["Ctrl+G"], act: ["group"], does: "Group the chosen sounds" },
	{ keys: ["Ctrl+Shift+G"], act: ["ungroup"], does: "Ungroup them" },
	{ keys: ["Ctrl+L"], act: ["link"], does: "Link the chosen sounds, or unlink them" },
	{ keys: ["Escape"], part: "drag", does: "While you drag: put everything back" },
	{ keys: ["Left", "Right", "Up", "Down"], part: "pattern", does: "On a step of a pattern: go to the step beside it" },
	{ keys: ["Space", "Enter"], part: "pattern", does: "On a step of a pattern: switch it on or off" },
	{ keys: ["Delete", "Backspace"], part: "pattern", does: "On a step of a pattern: switch it off" }
];
/** What a held key changes about the mouse. `mean`: what `meaning` in sound-hand.js calls a drag that only comes with the key; the others hold while the drag goes on. */
export const SOUND_HANDS = [
	{ input: "Alt-drag a sound", mean: "copy", does: "Make a copy and move that" },
	{ input: "Alt+Shift-drag a sound", mean: "slip", does: "Move the sound inside its clip" },
	{ input: "Ctrl-drag an edge of a sound", mean: "ripple", does: "Shorten or lengthen it, and what comes after moves along" },
	{ input: "Ctrl-click a volume or pan line", mean: "addPoint", does: "Add a point, and drag it on" },
	{ input: "Ctrl or Shift-click a sound", does: "Add it to the chosen ones, or take it away" },
	{ input: "Hold Alt while you drag", does: "Nothing snaps" },
	{ input: "Hold Shift while you drag a sound", does: "It moves only sideways, or only to another track" },
	{ input: "Hold Shift in the ruler", does: "The playhead stops at keys and markers" },
	{ input: "Hold Ctrl while you drag a sound", does: "The sounds after it make room" },
	{ input: "Razor, Shift-click", does: "Cut all tracks there" }
];
/** What stands over the keys in Keyboard Shortcuts. */
export const SOUND_NOTE = "These work while the Sound tab is used, and can't be changed. Copy, Paste, Duplicate, Delete and Select All have their usual keys there, and are about the chosen sounds.";
