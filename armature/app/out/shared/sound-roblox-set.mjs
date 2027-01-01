// A set of sounds for Roblox Studio (docs/180-versions.md): versions of one sound in one folder, with a module that plays them in turn without repeats. As .rbxmx text. Pure.
// Names come from a document, so they are untrusted: they go into the file only through `xml` and `attributes`, and never into Luau. SET is the same for every set; what differs are the attributes beside it.
import { clean } from "./sound-roblox.mjs";
import { xml, attributes } from "./sound-roblox-file.mjs";

/** How the volume falls with the distance: [Roblox's name, ours, what it does]. The sums are in sound-more/versions-distance.mjs. */
export const CURVES = [["InverseTapered", "Natural, Then Silent", "Falls as in real life, and is silent at the farthest distance"], ["Inverse", "Natural", "Falls as in real life and is never quite silent"], ["LinearSquared", "Soft", "Falls fast at first, then slowly to silence"], ["Linear", "Even", "Falls by the same amount with every stud"]];
/** What can be set: [least, most, first]. Spread in half tones and dB up and down; on top of the versions, so a little is enough. */
export const SET_LIMITS = { Volume: [0, 10, 1], Nearest: [0, 10000, 8], Farthest: [1, 100000, 100], PitchSpread: [0, 12, .5], VolumeSpread: [0, 12, 1], MostAtOnce: [1, 32, 6] };
export const SET_SETTINGS = { ...Object.fromEntries(Object.entries(SET_LIMITS).map(([k, l]) => [k, l[2]])), Curve: CURVES[0][0] };
/** Settings with every number inside its range; what is not one is the first value. */
export function setSettings(given = {}) {
	const o = {}; for (const [k, [a, b, first]] of Object.entries(SET_LIMITS)) { const v = given[k]; o[k] = typeof v === "number" && Number.isFinite(v) ? Math.min(b, Math.max(a, k === "MostAtOnce" ? Math.round(v) : v)) : first; } o.Farthest = Math.max(o.Nearest + 1, o.Farthest); o.Curve = CURVES.some(([n]) => n === given.Curve) ? given.Curve : CURVES[0][0]; return o;
}

export const SET = String.raw`--!strict
-- Plays the sounds of this folder in turn: every one comes once before any comes again, never the same twice in a row, each time a little different. Made by Armature.
--
--	local Punch = require(game:GetService("ReplicatedStorage").YOUR_FOLDER.SoundSet)
--	Punch.play(character.PrimaryPart) -- from that part, for this player
--	Punch.play() -- without a place, for menus
--
-- Call it in a LocalScript, on the machine of every player who is to hear it, at the moment the hit is shown: then no sound waits for the network.
--
-- Attributes of the folder (change them there, they are read each time):
--	Volume		1 is as loud as the files
--	PitchSpread	up to this many half tones higher or lower
--	VolumeSpread	up to this many dB louder or quieter
--	MostAtOnce	so many are heard at the same time; one more stops the oldest
--	Nearest		up to this many studs a sound is at its full volume
--	Farthest	from this many studs on nothing is heard (but with the curve Inverse)
--	Curve		InverseTapered, Inverse, LinearSquared or Linear
-- A sound without an id is left out: paste the id into Asset of its AudioPlayer in the folder Sounds.

local ContentProvider = game:GetService("ContentProvider")
local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local SoundService = game:GetService("SoundService")

type Voice = {
	audio: AudioPlayer,
	wire: Wire,
	emitter: AudioEmitter?,
	sound: number,
	busy: boolean,
	turn: number, -- counts up with every start, so a late clean-up never ends a newer sound
}

local folder = script.Parent :: Instance
local sounds: { AudioPlayer } = {}
local pools: { { Voice } } = {}
local playing: { Voice } = {} -- the oldest first
local bag: { number } = {}
local last = 0
local chance = Random.new()
local rig: Folder? = nil
local output: AudioDeviceOutput? = nil
local group = ""

local curves = {
	InverseTapered = Enum.DistanceAttenuationMode.InverseTapered,
	Inverse = Enum.DistanceAttenuationMode.Inverse,
	LinearSquared = Enum.DistanceAttenuationMode.LinearSquared,
	Linear = Enum.DistanceAttenuationMode.Linear,
}

local Set = {}

local function number(name: string, usual: number, least: number, most: number): number
	local value = folder:GetAttribute(name)
	return if type(value) == "number" and value == value then math.clamp(value, least, most) else usual
end

local function connect(from: Instance, to: Instance?, parent: Instance): Wire
	local wire = Instance.new("Wire")
	wire.SourceInstance = from
	wire.TargetInstance = to
	wire.Parent = parent
	return wire
end

-- Own ears and an own group: the sounds are heard exactly once, however the game has set up its own sound.
local function begin()
	local made = Instance.new("Folder")
	made.Name = "Sounds of " .. folder.Name
	made.Parent = SoundService
	group = "Armature " .. HttpService:GenerateGUID(false)
	local out = Instance.new("AudioDeviceOutput")
	out.Parent = made
	local ears = Instance.new("AudioListener")
	ears.AudioInteractionGroup = group
	ears.Parent = workspace.CurrentCamera
	connect(ears, out, made)
	workspace:GetPropertyChangedSignal("CurrentCamera"):Connect(function()
		if workspace.CurrentCamera then
			ears.Parent = workspace.CurrentCamera
		end
	end)
	rig, output = made, out
	local without: { string } = {}
	local all: { any } = {}
	for _, template in folder:WaitForChild("Sounds"):GetChildren() do
		if template:IsA("AudioPlayer") then
			local audio = template:Clone() :: AudioPlayer
			local id = template:GetAttribute("AssetId")
			if audio.Asset == "" and type(id) == "string" then
				audio.Asset = id
			end
			if audio.Asset == "" then
				table.insert(without, audio.Name)
			else
				audio.AutoPlay = false
				audio.Looping = false
				table.insert(sounds, audio)
				table.insert(pools, {})
				table.insert(all, audio)
			end
		end
	end
	if #without > 0 then
		warn(folder.Name .. ": no sound id yet for " .. table.concat(without, ", ") .. ". Paste it into Asset of the AudioPlayer with that name in the folder Sounds.")
	end
	if #all > 0 then
		task.spawn(function()
			ContentProvider:PreloadAsync(all)
		end)
	end
end

local function nextSound(): number
	local count = #sounds
	if #bag == 0 then
		for i = 1, count do
			bag[i] = i
		end
		for i = count, 2, -1 do
			local j = chance:NextInteger(1, i)
			bag[i], bag[j] = bag[j], bag[i]
		end
		if count > 1 and bag[count] == last then
			local j = chance:NextInteger(1, count - 1)
			bag[count], bag[j] = bag[j], bag[count]
		end
	end
	last = table.remove(bag) :: number
	return last
end

local function release(voice: Voice)
	voice.busy = false
	voice.turn += 1
	voice.audio:Stop()
	voice.wire.TargetInstance = nil
	if voice.emitter then
		voice.emitter:Destroy()
		voice.emitter = nil
	end
	local place = table.find(playing, voice)
	if place then
		table.remove(playing, place)
	end
end

local function take(sound: number): Voice
	for _, voice in pools[sound] do
		if not voice.busy then
			return voice
		end
	end
	local audio = sounds[sound]:Clone() :: AudioPlayer
	audio.Parent = rig
	local voice: Voice = { audio = audio, wire = connect(audio, nil, audio), emitter = nil, sound = sound, busy = false, turn = 0 }
	table.insert(pools[sound], voice)
	return voice
end

-- Plays the next sound. Gives its name, or nil when nothing is heard: no sound has an id, or the part is too far away.
function Set.play(part: BasePart?): string?
	assert(RunService:IsClient(), "A set of sounds is played by each player: call play from a LocalScript.")
	if not rig then
		begin()
	end
	if #sounds == 0 then
		return nil
	end
	local nearest = number("Nearest", 8, 0, 10000)
	local farthest = math.max(nearest + 1, number("Farthest", 100, 1, 100000))
	local curve = folder:GetAttribute("Curve")
	local camera = workspace.CurrentCamera
	if part and camera and curve ~= "Inverse" and (camera.CFrame.Position - part.Position).Magnitude > farthest then
		return nil
	end
	while #playing >= number("MostAtOnce", 6, 1, 32) do
		release(playing[1])
	end
	local voice = take(nextSound())
	local audio = voice.audio
	local pitch, loud = number("PitchSpread", 0.5, 0, 12), number("VolumeSpread", 1, 0, 12)
	local speed = 2 ^ (chance:NextNumber(-pitch, pitch) / 12)
	audio.PlaybackSpeed = speed
	audio.Volume = math.clamp(number("Volume", 1, 0, 10) * 10 ^ (chance:NextNumber(-loud, loud) / 20), 0, 10)
	audio.TimePosition = 0
	if part then
		local emitter = Instance.new("AudioEmitter")
		emitter.AudioInteractionGroup = group
		emitter.DistanceAttenuationMode = (curves :: any)[curve] or curves.InverseTapered
		emitter.DistanceAttenuationBounds = NumberRange.new(nearest, farthest)
		emitter.Parent = part
		voice.emitter = emitter
		voice.wire.TargetInstance = emitter
	else
		voice.wire.TargetInstance = output
	end
	voice.busy = true
	voice.turn += 1
	table.insert(playing, voice)
	audio:Play()
	local turn = voice.turn
	local long = audio:GetAttribute("Length")
	-- a little longer than the sound, because it may still have to load
	task.delay((if type(long) == "number" then long else 10) / speed + 0.5, function()
		if voice.turn == turn then
			release(voice)
		end
	end)
	return audio.Name
end

-- Ends all that is heard now.
function Set.stop()
	while #playing > 0 do
		release(playing[1])
	end
end

return Set
`;

/** Names that are all different, as they stand in the folder. */
function namesOf(sounds) { const had = new Set(); return sounds.map((x) => { const first = clean(x.name, 80) || "Sound"; let n = first; for (let i = 2; had.has(n.toLowerCase()); i++) n = `${first} ${i}`; had.add(n.toLowerCase()); return n; }); }
/** Why this can't become a set, in a sentence; null when it can. */
export const setWhy = (sounds) => !sounds.length ? "There is no version left to put into Roblox Studio. Keep one first." : sounds.length > 200 ? "A set holds 200 sounds at most." : sounds.some((x) => x.roblox !== null && (!Number.isSafeInteger(x.roblox) || x.roblox <= 0)) ? "One of the IDs is no number." : null;
/** What the folder is called in Studio. */
export const folderOf = (name) => clean(name, 90) || "Sounds";
/** The .rbxmx: one folder with the sounds and the module. sounds: [{ name, roblox (its id, or null), length (s) }], the settings as in SET_SETTINGS. A sound without an id is there too: its id can be pasted in Studio. */
export function writeSet({ name, sounds, settings }) {
	const why = setWhy(sounds); if (why) throw new Error(why); let id = 0; const names = namesOf(sounds), open = (cls, props) => `<Item class="${cls}" referent="SND${id++}"><Properties>${props}</Properties>`, str = (v) => `<string name="Name">${xml(v)}</string>`, attrs = (o) => `<BinaryString name="AttributesSerialize">${attributes(o)}</BinaryString>`, idOf = (x) => x.roblox === null ? "" : `rbxassetid://${x.roblox}`;
	return `<roblox version="4">\n${open("Folder", `${str(folderOf(name))}${attrs({ ...setSettings(settings), MadeBy: "Armature" })}`)}\n${open("Folder", str("Sounds"))}\n${sounds.map((x, i) => `${open("AudioPlayer", `${str(names[i])}${attrs({ AssetId: idOf(x), Length: Math.round(x.length * 1000) / 1000 })}<Content name="AudioContent">${x.roblox === null ? "<null></null>" : `<uri>${idOf(x)}</uri>`}</Content>`)}</Item>\n`).join("")}</Item>\n${open("ModuleScript", `${str("SoundSet")}<ProtectedString name="Source">${xml(SET)}</ProtectedString>`)}</Item>\n</Item></roblox>\n`;
}
