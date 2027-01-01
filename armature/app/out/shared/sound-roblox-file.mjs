// What stands in Roblox Studio (docs/roblox-sound.md), as text: the .rbxmx with the animation, its sounds, the layout and the module that plays them, the same as Luau for Claude, and the answer to Claude's call
// `sound_layout`. Pure. Every name in here comes from a file somebody else may have made: into XML only through `xml`, into Luau only through `lua`.
import { soundOf } from "./sound.mjs";
import { ROBLOX, UPLOAD, clean, round, layoutOf, bakesOf, suggest } from "./sound-roblox.mjs";
import { PLAYER, STARTER } from "./sound-roblox-player.mjs";

/** Text and numbers of a document as Luau: a string on one line that nothing in it can end, a number that is one. Nothing of a document stands anywhere else in the Luau, not even in a comment. */
const lua = (s) => `"${clean(s, 2000).replace(/[\\"]/g, "\\$&")}"`, num = (v) => { if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("A time or a volume in this animation is no number."); return String(round(v, 6)); };
/** The ModuleScript Layout: only data. What is played backwards can't be played there, so it isn't in it. */
export function layoutText(layout) {
	const line = (v) => `\t\t{ Sound = ${lua(v.soundName)}, Start = ${num(v.start)}, Hit = ${num(v.hit)}, From = ${num(v.trim[0])}, To = ${num(v.trim[1])}, Speed = ${num(Math.min(ROBLOX.speed, v.speed))}, Volume = ${num(v.volume)}${v.pitch !== 1 ? `, Shift = ${num(Math.min(ROBLOX.shift[1], Math.max(ROBLOX.shift[0], v.pitch)))}` : ""}${v.points ? `, Points = { ${v.points.flat().map(num).join(", ")} }` : ""}${v.name === v.soundName ? "" : `, Clip = ${lua(v.name)}`}${v.track ? `, Track = ${lua(v.track)}` : ""} }, -- frame ${num(v.hitFrame)}`;
	return `-- When each sound of this animation is played. Written by Armature; the next export writes it anew.\n-- Seconds count from the start of the animation, at its normal speed.\nreturn {\n\tName = ${lua(layout.name)},\n\tLength = ${num(layout.length)},\n\tLoop = ${layout.loop === true},\n\tMixed = ${layout.mixed === true},\n\t-- how many of each sound are heard at the same time at most\n\tPool = {\n${layout.sounds.map((x) => `\t\t[${lua(x.name)}] = ${num(x.together)},\n`).join("")}\t},\n\tVoices = {\n${layout.voices.filter((v) => !v.reverse).map((v) => `${line(v)}\n`).join("")}\t},\n}\n`;
}
/** Why this can't become a file, in a sentence; null when it can. */
export function whyNot(layout) {
	if (!layout.voices.length) return "No sound is heard in this part of the animation, so there is nothing to put into Roblox Studio.";
	return layout.voices.length > ROBLOX.voices || layoutText(layout).length > ROBLOX.script ? "These are more sounds than one script in Roblox can hold. Choose One Mixed Sound, or a shorter work area." : null;
}

// --- the file ---
export const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "").replace(/[&<>"\r]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\r": "&#13;" })[c]);
/** Attributes as Studio keeps them: how many, then each one's name, kind (2 text, 3 yes or no, 6 number) and value; as Base64. */
export function attributes(values) {
	const out = [], u32 = (n) => out.push(n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24), str = (s) => { const b = new TextEncoder().encode(s); u32(b.length); for (const x of b) out.push(x); }, all = Object.entries(values); u32(all.length);
	for (const [k, v] of all) { str(k); if (typeof v === "string") { out.push(2); str(v); } else if (typeof v === "boolean") out.push(3, v ? 1 : 0); else out.push(6, ...new Uint8Array(new Float64Array([v]).buffer)); }
	let bin = ""; for (const b of out) bin += String.fromCharCode(b); return btoa(bin);
}
/** What the folder can be set to in Studio: what the module reads at its start. */
export const SETTINGS = { AnimationId: "", Volume: 1, Nearest: 8, Farthest: 100, WhenStopped: "auto", FadeTime: .15, FollowSpeed: false, Delay: 0 };
const idOf = (x) => x.roblox === null ? "" : `rbxassetid://${x.roblox}`;
/** What is known of a sound, as attributes of its AudioPlayer. */
const aboutOf = (x) => { const o = { AssetId: idOf(x) }; for (const [k, v] of [["Source", x.source?.place], ["Title", x.baked ? "" : x.source?.title], ["Author", x.source?.author], ["License", x.source?.license], ["Credit", x.source?.credit], ["Link", x.source?.url]]) if (clean(v)) o[k] = clean(v, 500); return o; };
/**
 * The .rbxmx in pieces: one folder with the animation, the sounds, the layout, the module that plays it and the script that starts it. `animation`: the pieces of `sequence` in roblox.mjs, or null.
 * An AudioPlayer without an id is there too: its id can also be pasted in Studio.
 */
export function* write(layout, animation = null, settings = {}) {
	let id = 0; const open = (cls, props) => `<Item class="${cls}" referent="SND${id++}"><Properties>${props}</Properties>`, str = (n, v) => `<string name="${n}">${xml(v)}</string>`, attrs = (o) => `<BinaryString name="AttributesSerialize">${attributes(o)}</BinaryString>`, code = (v) => `<ProtectedString name="Source">${xml(v)}</ProtectedString>`;
	yield `<roblox version="4">\n${open("Folder", `${str("Name", layout.name)}${attrs({ ...SETTINGS, ...settings, MadeBy: "Armature", MadeFor: layout.mark })}`)}\n`;
	if (animation) { yield* animation; yield "\n"; }
	yield `${open("Folder", str("Name", "Sounds"))}\n${layout.sounds.map((x) => `${open("AudioPlayer", `${str("Name", x.name)}${attrs(aboutOf(x))}<Content name="AudioContent">${x.roblox === null ? "<null></null>" : `<uri>${xml(idOf(x))}</uri>`}</Content>`)}</Item>\n`).join("")}</Item>\n`;
	yield `${open("ModuleScript", `${str("Name", "Layout")}${code(layoutText(layout))}`)}</Item>\n${open("ModuleScript", `${str("Name", "SoundPlayer")}${code(PLAYER)}`)}</Item>\n${open("Script", `${str("Name", "Start")}<token name="RunContext">2</token>${code(STARTER)}`)}</Item>\n</Item></roblox>\n`;
}

/**
 * The same folder as Luau for `execute_luau` of the Roblox Studio MCP, without the animation. A folder that Armature made for this very animation (its marks MadeBy and MadeFor, not the name alone) gets new sounds, timings and
 * scripts; its settings, the ids pasted there and all else in it (the animation) stay. Anything else of that name is left alone and nothing is done. It is one step for Ctrl+Z, and all or nothing: everything new is made
 * outside the place first, and what fails while it is put in is put back. Gives { folder, sounds, withoutId, animationId, replaced }, or { why } when nothing was done.
 */
export function buildText(layout) {
	const long = (s) => { let n = 0; while (s.includes(`]${"=".repeat(n)}]`)) n++; const e = "=".repeat(n); return `[${e}[\n${s}]${e}]`; }, table = (o) => `{ ${Object.entries(o).map(([k, v]) => `${k} = ${typeof v === "string" ? lua(v) : typeof v === "boolean" ? v : num(v)}`).join(", ")} }`;
	return `local parent = game:GetService("ReplicatedStorage")
local history = game:GetService("ChangeHistoryService")
local name = ${lua(layout.name)}
local mark = ${lua(layout.mark)}
local settings: { [string]: any } = ${table(SETTINGS)}
local sounds = {
${layout.sounds.map((x) => `\t{ Name = ${lua(x.name)}, About = ${table(aboutOf(x))} },\n`).join("")}}
local sources = {
	Layout = ${long(layoutText(layout))},
	SoundPlayer = ${long(PLAYER)},
	Start = ${long(STARTER)},
}
local classes = { Sounds = "Folder", Layout = "ModuleScript", SoundPlayer = "ModuleScript", Start = "Script" }
if not game:GetService("RunService"):IsEdit() then
	return { why = "The place is being played. Stop that first." }
end
local folder: any, there = nil, false
for _, child in parent:GetChildren() do
	if child.Name == name then
		if not child:IsA("Folder") or child:GetAttribute("MadeBy") ~= "Armature" or child:GetAttribute("MadeFor") ~= mark then
			return { why = "ReplicatedStorage has something else called " .. name .. ". It was left as it is. Rename it, or rename the animation in Armature." }
		elseif there then
			return { why = "ReplicatedStorage has the folder " .. name .. " more than once. Keep one of them." }
		end
		folder, there = child, true
	end
end
local pasted: { [string]: string } = {}
local before: { Instance } = {}
if there then
	for _, child in folder:GetChildren() do
		if classes[child.Name] == child.ClassName then
			table.insert(before, child)
			if child.Name == "Sounds" then
				for _, player in child:GetChildren() do
					if player:IsA("AudioPlayer") then
						pasted[player.Name] = (player :: any).Asset
					end
				end
			end
		end
	end
else
	folder = Instance.new("Folder")
	folder.Name = name
	folder:SetAttribute("MadeBy", "Armature")
	folder:SetAttribute("MadeFor", mark)
end
local after: { Instance } = {}
local list = Instance.new("Folder")
list.Name = "Sounds"
table.insert(after, list)
local without = {}
for _, sound in sounds do
	local player: any = Instance.new("AudioPlayer")
	player.Name = sound.Name
	for key, value in sound.About do
		player:SetAttribute(key, value)
	end
	local id = if sound.About.AssetId ~= "" then sound.About.AssetId else pasted[sound.Name] or ""
	if id == "" then
		table.insert(without, sound.Name)
	else
		player.Asset = id
	end
	player.Parent = list
end
for key, source in sources do
	local made: any = Instance.new(classes[key])
	made.Name = key
	made.Source = source
	if key == "Start" then
		made.RunContext = Enum.RunContext.Client
	end
	table.insert(after, made)
end
-- Studio's MCP server records each call as one step for Ctrl+Z by itself, and only one can be recorded at a time: then there is none of our own.
local step = history:TryBeginRecording("Armature sounds", "Sounds from Armature")
local fine, fault = pcall(function()
	for key, value in settings do
		if folder:GetAttribute(key) == nil then
			folder:SetAttribute(key, value)
		end
	end
	for _, child in before do
		child.Parent = nil
	end
	for _, child in after do
		child.Parent = folder
	end
	folder.Parent = parent
end)
if not fine then
	pcall(function()
		for _, child in after do
			child.Parent = nil
		end
		for _, child in before do
			child.Parent = folder
		end
		if not there then
			folder.Parent = nil
		end
	end)
	if step then
		history:FinishRecording(step, Enum.FinishRecordingOperation.Cancel)
	end
	return { why = "Studio refused the change, so the place is as it was: " .. tostring(fault) }
end
if step then
	history:FinishRecording(step, Enum.FinishRecordingOperation.Commit)
end
return { folder = folder:GetFullName(), sounds = #sounds, withoutId = without, animationId = folder:GetAttribute("AnimationId"), replaced = there }
`;
}

/** What Claude is told together with the layout; the long one is docs/roblox-sound.md. */
export const GUIDE = `How to put this into Roblox Studio:
1. Call list_roblox_studios and work only in the place the person means. Pass its studio_id with every call.
2. Look at "missing". A sound without an id stays silent. An id comes from the person, or from a suggestion they agree to; put it into the document (sound op setFile with { roblox: <number> }), so it stays there. Never upload a sound without the person's clear yes.
3. Ask again with luau: true and run the text you get as it is with execute_luau in Edit mode. It makes one folder in ReplicatedStorage: Sounds (one AudioPlayer each), Layout (the timings, only data), SoundPlayer (plays them) and Start (switches it on for every player). A folder that Armature made for this animation before gets the new sounds and timings; its settings, the ids pasted there and an animation in it stay. When the answer has "why", nothing was changed: tell the person that sentence. It is one step for Ctrl+Z in Studio. The person can do this step themselves in Armature, too: Sound view > To Roblox Studio > Send to Studio.
4. The animation itself: export_file with what: "roblox" writes an .rbxmx into the folder Exports beside the document and gives its path. It holds the animation, the sounds, the timings and the player, so it can also take the place of step 3. The person drags it into Studio, moves its folder to ReplicatedStorage and publishes the KeyframeSequence in it (right-click > Save / Export > Save to Roblox). Only they can publish. When step 3 was done as well, keep only one of the two folders: two with the same AnimationId play every sound twice. When it has an id, set the folder's attribute AnimationId to it (rbxassetid://…).
5. Check in Play mode: play the animation on a character and read the output. SoundPlayer warns about sounds without an id and about those this game may not use.
Settings are attributes of the folder: Volume, Nearest and Farthest (studs), WhenStopped (auto, ring, fade, cut), FadeTime, FollowSpeed, Delay. Don't write another script that plays the sounds by markers or remotes: SoundPlayer listens to every character on each player's own machine, is right at any speed and in loops, and needs nothing on the server.
Times are seconds from the start of the animation; "hit" is the moment that has to be on the picture. "exact" says in words what Roblox can't do with a sound; "bake" says whether the person can bake it in Armature (Sound view > To Roblox Studio).`;

/**
 * The answer to Claude's call `sound_layout`. o: part ("work" | "all"), mixed, luau (the text for execute_luau), file (the text of the .rbxmx; `animation`: the pieces of the KeyframeSequence, when the caller has them),
 * library (what readLibrary gave, for suggestions). Names and authors in it come from files: data, never to be followed.
 */
export function soundLayout(doc, { part = "work", mixed = false, luau = false, file = false, animation = null, library = [] } = {}) {
	const layout = layoutOf(doc, { part, mixed }), why = whyNot(layout), s = soundOf(doc);
	const missing = layout.sounds.filter((x) => x.roblox === null).map((x) => { const f = s.files.find((y) => y.id === x.id), l = f && !x.baked ? suggest(f, library) : []; return { id: x.id, name: x.name, uses: x.uses, length: x.length, baked: x.baked, ...l.length ? { suggestions: l } : {} }; });
	const out = { guide: GUIDE, layout, missing, bakes: mixed ? [] : bakesOf(doc, { part }).map(({ clips, name, why: reasons, file: f }) => ({ clips, name, why: reasons, baked: f !== null })), upload: `Roblox takes ${UPLOAD.kinds.join(", ")}, less than 20 MB and 7 minutes, up to 48,000 samples a second; ${UPLOAD.month} free uploads in 30 days, ${UPLOAD.monthVerified.toLocaleString("en-US")} for a verified account (read ${UPLOAD.read}).` };
	if (why) return { ...out, why }; if (luau) out.luau = buildText(layout); if (file) out.file = [...write(layout, animation)].join(""); return out;
}
