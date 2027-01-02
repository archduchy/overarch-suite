let electron = require("electron");
// src/preload/index.ts
/** Main answers { ok, value } or { ok: false, error }, so the page sees main's own message, not Electron's wrapper. */
async function call(channel, ...args) {
	const r = await electron.ipcRenderer.invoke(channel, ...args);
	if (!r.ok) throw new Error(r.error);
	return r.value;
}
var keymap = electron.ipcRenderer.sendSync("keymap:get");
electron.contextBridge.exposeInMainWorld("keymap", {
	get: () => keymap,
	save: async (base, work) => {
		const r = await call("keymap:save", base, work);
		keymap = r;
		return r;
	}
});
var askHandler = null;
electron.ipcRenderer.on("look:ask", (_e, q) => {
	if (!askHandler || !electron.ipcRenderer.sendSync("look:seen", q.id)) return;
	askHandler(q).then((at) => electron.ipcRenderer.send("look:answer", { id: q.id, at }), () => electron.ipcRenderer.send("look:answer", { id: q.id }));
});
var lookWindow = null;
electron.ipcRenderer.on("look:window", () => lookWindow?.());
electron.contextBridge.exposeInMainWorld("look", {
	start: electron.ipcRenderer.sendSync("look:get"),
	state: () => call("look:state"),
	window: (what) => call("look:window", what),
	edit: (what) => call("look:edit", what),
	keep: (o) => call("look:keep", o),
	onWindow: (fn) => {
		lookWindow = fn;
	},
	onAsk: (fn) => {
		askHandler = fn;
		electron.ipcRenderer.send("look:ready");
	}
});
var closeHandler = null;
electron.ipcRenderer.on("files:close-request", () => closeHandler?.());
var reloadHandler = null;
electron.ipcRenderer.on("files:reload", (_e, r) => {
	const p = r?.path;
	if (typeof p === "string" && p !== "") reloadHandler?.(p);
});
var changedHandlers = /* @__PURE__ */ new Set();
electron.ipcRenderer.on("files:changed", (_e, r) => {
	const p = r?.path;
	if (typeof p === "string" && p !== "") for (const fn of [...changedHandlers]) fn(p);
});
var openHandler = null;
electron.ipcRenderer.on("files:open-request", (_e, r) => {
	const p = r?.path;
	if (typeof p === "string" && p !== "") openHandler?.(p);
});
electron.contextBridge.exposeInMainWorld("files", {
	open: () => call("files:open"),
	openPath: (p) => call("files:openPath", p),
	show: (p) => call("files:show", p),
	save: (p, text) => call("files:save", p, text),
	saveAs: (name, text, from = null) => call("files:saveAs", name, text, from),
	nextTake: (from, text) => call("files:nextTake", from, text),
	create: (name, text, kind = "animation") => call("files:create", name, text, kind),
	readAnim: (rel) => call("files:readAnim", rel),
	pickAnimation: () => call("files:pickAnimation"),
	openAnim: (rel) => call("files:openAnim", rel),
	libraryNames: () => call("files:libraryNames"),
	recent: () => call("files:recent"),
	importJson: () => call("files:import"),
	takes: (p) => call("files:takes", p),
	root: () => call("files:root"),
	confirmUnsaved: (name, action, takes, changed) => call("files:confirm", name, action, takes, changed),
	setOpenFiles: (list) => electron.ipcRenderer.send("files:openFiles", (Array.isArray(list) ? list : []).map((f) => ({
		path: typeof f?.path === "string" && f.path !== "" ? f.path : null,
		dirty: f?.dirty === true,
		takes: f?.takes === true,
		tab: f?.tab,
		name: f?.name
	}))),
	onCloseRequest: (fn) => {
		closeHandler = fn;
	},
	onReload: (fn) => {
		reloadHandler = fn;
	},
	onChanged: (fn) => {
		changedHandlers.add(fn);
		return () => {
			changedHandlers.delete(fn);
		};
	},
	onOpenRequest: (fn) => {
		openHandler = fn;
	},
	closeNow: () => electron.ipcRenderer.send("files:closeNow")
});
electron.contextBridge.exposeInMainWorld("assets", {
	importModel: () => call("assets:import"),
	convert: (n) => call("assets:convert", n),
	converting: () => call("assets:converting"),
	stop: () => call("assets:stop"),
	drop: (id) => call("assets:drop", id),
	read: (scene, id) => call("assets:read", scene, id),
	keep: (scene, ids) => call("assets:keep", scene, ids)
});
electron.contextBridge.exposeInMainWorld("drawings", {
	pick: () => call("pictures:pick"),
	series: () => call("pictures:series"),
	next: (n, i) => call("pictures:next", n, i),
	drop: (id) => call("pictures:drop", id),
	read: (project, id) => call("pictures:read", project, id),
	keep: (project, ids) => call("pictures:keep", project, ids)
});
/** Help > Licence (main/licence.cjs): whether the program has its licence beside it, and opening it. */
electron.contextBridge.exposeInMainWorld("licence", {
	there: () => call("licence:there"),
	open: () => call("licence:open")
});
/** Import from Roblox… (main/roblox-import.cjs): animations out of a file, an open place or by id, as a list; `make` turns one of the newest list into a new animation's text. */
electron.contextBridge.exposeInMainWorld("robloxImport", {
	file: () => call("roblox:file"),
	places: () => call("roblox:places"),
	place: (key) => call("roblox:place", key),
	id: (key, text) => call("roblox:id", key, text),
	make: (turn, n) => call("roblox:make", turn, n),
	stop: () => call("roblox:stop"),
	close: () => call("roblox:close")
});
/** The sounds straight into a place that is open in Roblox Studio (main/studio-link.cjs): the open places, sending to one of them by its key, ending either. */
electron.contextBridge.exposeInMainWorld("studioLink", {
	list: () => call("studio:list"),
	send: (key, sounds, o) => call("studio:send", key, sounds, o),
	stop: () => call("studio:stop")
});
/** Sound files and the owner's own library Foley (main/sounds.cjs, main/foley.cjs): what comes back has the fingerprint that was asked for. */
var soundHandler = null;
electron.ipcRenderer.on("mcp:sound", (_e, q) => {
	const id = q?.id, say = (o) => electron.ipcRenderer.send("mcp:soundAnswer", { id, ...o });
	(async () => {
		if (!soundHandler) throw new Error("the app is not ready yet");
		return soundHandler(q);
	})().then((value) => say({ ok: true, value }), (e) => say({ ok: false, error: e instanceof Error ? e.message : String(e) }));
});
electron.contextBridge.exposeInMainWorld("sounds", {
	pick: () => call("sounds:pick"),
	read: (doc, file) => call("sounds:read", doc, file),
	/** A sound made in the app, as the bytes of a WAV: { id, name, ext }. */
	made: (name, bytes) => call("sounds:made", name, bytes),
	record: () => call("sounds:record"),
	keep: (doc, list) => call("sounds:keep", doc, list),
	drop: (id) => call("sounds:drop", id),
	find: (doc, file) => call("sounds:find", doc, file),
	settings: () => call("sounds:settings"),
	saveSettings: (o) => call("sounds:saveSettings", o),
	robloxLibrary: () => call("sounds:robloxLibrary"),
	presets: () => call("sounds:presets"),
	savePresets: (list) => call("sounds:savePresets", list),
	/** Claude's sound tools (main/sound-tools.cjs): what the page answers, the sounds of the document it works on, how far it is. */
	onClaude: (fn) => {
		soundHandler = fn;
	},
	ofJob: (id, sha) => call("sounds:ofJob", id, sha),
	progress: (id, part) => call("sounds:progress", id, part),
	/** Folders of sounds in the library (main/sound-folders.cjs). Dropped ones are named by Windows, never by the page. */
	folders: {
		which: (files) => call("folders:which", Array.from(files, placeOf)),
		add: (files, only) => call("folders:add", Array.from(files, placeOf), only),
		pick: () => call("folders:pick"),
		list: (again) => call("folders:list", again),
		/** The list as it is at this moment, and the small waveform of one sound (main/sound-folders.cjs says what comes). */
		view: () => call("folders:view"),
		wave: (id) => call("folders:wave", id),
		keepWave: (id, columns, seconds) => call("folders:keepWave", id, columns, seconds),
		remove: (id) => call("folders:remove", id),
		progress: () => call("folders:progress"),
		cancel: () => call("folders:cancel"),
		/** One sound of a folder, as a list: like `pick`, for the same way in. */
		take: async (id) => [await call("folders:take", id)]
	},
	foley: {
		state: () => call("foley:state"),
		search: (o) => call("foley:search", o),
		/** One sound of the library, as a list: like `pick`, for the same way in. */
		take: async (id) => [await call("foley:take", id)],
		choose: () => call("foley:choose")
	}
});
/** Files dropped on the window: where one lies is asked of Windows here and goes straight to main; the page gets numbers and names. A file a page made up has no place. */
var placeOf = (f) => {
	try {
		return electron.webUtils.getPathForFile(f);
	} catch {
		return "";
	}
};
electron.contextBridge.exposeInMainWorld("dropped", {
	look: (files) => call("drop:look", Array.from(files, placeOf)),
	doc: (n, i) => call("drop:doc", n, i),
	model: (n, i) => call("drop:model", n, i),
	roblox: (n, i) => call("drop:roblox", n, i),
	pictures: (n) => call("drop:pictures", n),
	sounds: (n) => call("drop:sounds", n),
	series: (n) => call("drop:series", n),
	preset: (n, i) => call("drop:preset", n, i)
});
/** The owner's presets of effects (main/presets.cjs): a file goes by its plain name, never by a path. */
electron.contextBridge.exposeInMainWorld("effectPresets", {
	list: () => call("fx:list"),
	save: (text, replace = false) => call("fx:save", text, replace),
	rename: (file, name) => call("fx:rename", file, name),
	remove: (file) => call("fx:remove", file),
	back: (undo) => call("fx:back", undo),
	import: () => call("fx:import"),
	export: (file) => call("fx:export", file),
	showExported: () => call("fx:showExported"),
	show: (file = null) => call("fx:show", file)
});
/** Open where the owner left off, and files the app is started with (main/session.cjs): by number, never by a path the page names. */
electron.contextBridge.exposeInMainWorld("sessions", {
	on: (on = null) => call("session:on", on),
	start: (skip) => call("session:start", skip),
	asked: () => call("session:asked"),
	read: (i) => call("session:read", i),
	opened: () => call("session:opened"),
	keep: (o) => call("session:keep", o),
	onAsked: (cb) => electron.ipcRenderer.on("session:asked", () => cb())
});
/** Open Recent and Open Save… (main/saves.cjs): what is found goes by number. */
electron.contextBridge.exposeInMainWorld("saves", {
	recent: () => call("saves:recent"),
	forget: () => call("saves:forget"),
	list: () => call("saves:list"),
	read: (turn, i) => call("saves:read", turn, i)
});
var hurryHandler = null;
/** n: main waits for the copies (main/crash-save.cjs) and wants to hear when they are made, and whether everything is in them. */
electron.ipcRenderer.on("recovery:now", async (_e, n) => { const whole = await hurryHandler?.(); if (n !== undefined) electron.ipcRenderer.send("recovery:hurried", n, whole === true); });
electron.contextBridge.exposeInMainWorld("copies", {
	start: () => call("recovery:start"),
	shown: () => call("recovery:shown"),
	begin: (tab) => call("recovery:begin", tab),
	part: (n, text) => call("recovery:part", n, text),
	end: (n, about) => call("recovery:end", n, about),
	clear: (tab) => call("recovery:clear", tab),
	left: () => call("recovery:left"),
	take: (n, copy = false) => call("recovery:take", n, copy),
	drop: (n, butTakes = false) => call("recovery:drop", n, butTakes),
	takesBegin: (tab, about) => call("recovery:takes-begin", tab, about),
	takesSound: (id, frame, channels, marks) => call("recovery:takes-sound", id, frame, channels, marks),
	takesEnd: (id, takes) => call("recovery:takes-end", id, takes),
	takesDoc: (id, about) => call("recovery:takes-doc", id, about),
	takesState: (id, k, state) => call("recovery:takes-state", id, k, state),
	takesDrop: (id) => call("recovery:takes-drop", id),
	takesRead: (n, i) => call("recovery:takes-read", n, i),
	takesAdopt: (n, i, tab) => call("recovery:takes-adopt", n, i, tab),
	onHurry: (fn) => {
		hurryHandler = fn;
	}
});
electron.contextBridge.exposeInMainWorld("results", {
	begin: (kind, name, source, set) => call("export:begin", kind, name, source, set),
	last: (source) => call("export:last", source),
	repeat: (name, source) => call("export:repeat", name, source),
	settings: () => call("export:settings"),
	keep: (o) => call("export:keep", o),
	write: (id, bytes, at) => call("export:write", id, bytes, at),
	picture: (id, bytes) => call("export:picture", id, bytes),
	file: (id, which, bytes) => call("export:file", id, which, bytes),
	sound: (id, name, bytes, at) => call("export:sound", id, name, bytes, at),
	again: (id) => call("export:again", id),
	end: (id) => call("export:end", id),
	stop: (id) => call("export:stop", id),
	show: () => call("export:show")
});
electron.contextBridge.exposeInMainWorld("mcp", {
	status: () => call("mcp:status"),
	copySetup: () => call("mcp:copySetup")
});
electron.contextBridge.exposeInMainWorld("presets", {
	read: () => call("presets:read"),
	write: (text) => call("presets:write", text),
	aside: () => call("presets:aside")
});
var renderHandler = null;
var rectHandler = null;
var answer = (id, run) => {
	run().then((value) => electron.ipcRenderer.send("mcp:answer", {
		id,
		ok: true,
		value
	}), (e) => electron.ipcRenderer.send("mcp:answer", {
		id,
		ok: false,
		error: e instanceof Error ? e.message : String(e)
	}));
};
var idOf = (r) => {
	const id = r?.id;
	return typeof id === "number" ? id : null;
};
electron.ipcRenderer.on("mcp:render", (_e, r) => {
	const id = idOf(r);
	if (id === null) return;
	const o = r;
	answer(id, async () => {
		if (!renderHandler) throw new Error("the app is not ready to draw yet");
		const anims = {};
		if (o.anims && typeof o.anims === "object") {
			for (const [k, v] of Object.entries(o.anims)) if (typeof v === "string") anims[k] = v;
		}
		return renderHandler({
			docText: String(o.docText ?? ""),
			anims,
			frames: Array.isArray(o.frames) ? o.frames : [],
			view: o.view,
			size: Number(o.size)
		});
	});
});
electron.ipcRenderer.on("mcp:snapshot-rect", (_e, r) => {
	const id = idOf(r);
	if (id === null) return;
	const area = r.area;
	answer(id, async () => {
		if (!rectHandler) throw new Error("the app is not ready to show yet");
		if (area !== "viewport" && area !== "timeline" && area !== "window") throw new Error("unknown area");
		return rectHandler(area);
	});
});
var layoutHandler = null;
electron.ipcRenderer.on("mcp:layout", (_e, r) => {
	const id = idOf(r);
	if (id === null) return;
	answer(id, async () => {
		if (!layoutHandler) throw new Error("the app is not ready to show yet");
		return layoutHandler(r.ask);
	});
});
electron.contextBridge.exposeInMainWorld("layouts", {
	start: electron.ipcRenderer.sendSync("layout:get"),
	keep: (all) => call("layout:keep", all),
	onAsk: (fn) => {
		layoutHandler = fn;
	}
});
var doneHandler = null;
electron.ipcRenderer.on("mcp:snapshot-done", () => doneHandler?.());
electron.contextBridge.exposeInMainWorld("pictures", {
	onRender: (fn) => {
		renderHandler = fn;
	},
	onSnapshotRect: (fn) => {
		rectHandler = fn;
	},
	onSnapshotDone: (fn) => {
		doneHandler = fn;
	}
});
