// The two scripts that stand in Roblox Studio beside the sounds of an animation (docs/roblox-sound.md): PLAYER plays them, STARTER switches it on. Only text, the same for every
// animation; what is different is in the Layout beside it (sound-roblox.mjs). No backtick, no ${ in here. tools/roblox/sound-sim.luau runs it against a clock of its own.
export const PLAYER = String.raw`--!strict
-- Plays the sounds of an animation made in Armature, in time with it, for every character that plays it.
--
--	local Sounds = require(game:GetService("ReplicatedStorage").YOUR_FOLDER.SoundPlayer)
--	Sounds.start("rbxassetid://0") -- the id of your published animation
--
-- Those two lines go into a LocalScript. The script Start in this folder does the same by itself with the folder's attribute AnimationId.
-- Animations are copied to every player by Roblox. So each player listens to all characters and plays the sounds alone: no remotes, nothing for the server to do.
--
-- Attributes of the folder (change them there, they are read at the start):
--	Volume		1 is as loud as in Armature
--	Nearest		up to this many studs a sound is at its full volume
--	Farthest	from this many studs on nothing is heard
--	WhenStopped	what happens to a sound when the animation is stopped early: "ring", "fade", "cut", or "auto" (rings out once its hit was heard and it is soon over, else it fades)
--	FadeTime	how long that fade is, in seconds
--	FollowSpeed	true: the sounds get faster and higher with the animation; false: they keep their pitch, and only their hits move
--	Delay		seconds that all sounds come later (below 0: earlier)

local ContentProvider = game:GetService("ContentProvider")
local HttpService = game:GetService("HttpService")
local RunService = game:GetService("RunService")
local SoundService = game:GetService("SoundService")

export type Voice = {
	Sound: string, -- its name in the folder Sounds
	Start: number, -- where it starts in the animation, in seconds
	Hit: number, -- where its hit is heard in the animation: this is what stays on the picture when the animation runs slower or faster
	From: number, -- the part of the sound that is played, in seconds
	To: number,
	Speed: number, -- PlaybackSpeed
	Volume: number,
	Shift: number?, -- a change of pitch beside the speed
	Points: { number }?, -- the volume as it goes on: seconds after the start, volume, seconds, volume, ...; straight in between
	Clip: string?, -- its names in Armature, only to read
	Track: string?,
}
type Layout = { Name: string, Length: number, Loop: boolean, Mixed: boolean, Voices: { Voice }, Pool: { [string]: number } }
type Player = {
	audio: AudioPlayer,
	wire: Wire,
	voice: Voice?, -- nil: free
	run: Run?,
	pass: number,
	index: number,
	at: number, -- when it starts, by the mixer's clock (as if from the beginning of the voice)
	begins: number, -- when it is first heard: later than "at" when it was joined in its middle
	hit: number,
	ends: number,
	rate: number,
	action: number?,
	fadeAt: number?,
	fadeFor: number,
}
type Order = { index: number, lead: number }
type Pass = { cursor: number, played: { [number]: boolean } }
type Emitter = { emitter: AudioEmitter, part: BasePart, users: number }
type Run = {
	track: AnimationTrack,
	animator: Animator,
	part: BasePart,
	offset: number, -- the mixer's time at which the animation was (or would have been) at 0
	speed: number,
	raw: number,
	seen: number,
	begun: boolean,
	joined: boolean,
	stood: number, -- where it stood still, counted through all passes
	first: number,
	passes: { [number]: Pass },
	order: { Order },
	reach: number,
}

local folder = script.Parent :: Instance
local layout: Layout = (require :: any)(folder:WaitForChild("Layout"))
local templates = folder:WaitForChild("Sounds")

-- Sounds are handed to the mixer this much ahead (seconds). It then starts them on the exact sample, whatever the frame rate.
local AHEAD = 0.12
-- The animation's place is only known once a frame, and the mixer's clock may go in steps: what is read of it is never too late, but often a little too early.
-- So the latest that was seen counts: up to it at once, back only slowly.
local UP, DOWN = 0.5, 0.02
-- More than this apart (seconds): somebody moved the animation, or the game stood still.
local JUMP = 0.12
-- What was handed over is moved when the animation has come this far out of step with it meanwhile (seconds), as long as it doesn't start in the next moment.
local SLIP, SOON = 0.006, 0.03
-- A sound that should have started already is still played from its beginning when it is no later than this.
local LATE = 0.1
local LONG = 1
local MOST = 24

local Sounds = {}
-- Set this to be told of each sound as it is handed to the mixer: its name, the mixer's time at which it is heard, and the body part it comes from.
Sounds.onPlay = nil :: ((name: string, at: number, part: BasePart) -> ())?

local volume, nearest, farthest, whenStopped, fadeTime, followSpeed, delay = 1, 8, 100, "auto", 0.15, false, 0
local ids: { [string]: boolean } = {}
local runs: { [AnimationTrack]: Run } = {}
local pools: { [string]: { Player } } = {}
local busy: { Player } = {}
local emitters: { [BasePart]: Emitter } = {}
local watched: { [Animator]: RBXScriptConnection } = {}
local connections: { RBXScriptConnection } = {}
local stepping: RBXScriptConnection? = nil
local rig: Folder? = nil
local listener: AudioListener? = nil
local group = ""

local function readSettings()
	local function number(name: string, usual: number): number
		local value = folder:GetAttribute(name)
		return if type(value) == "number" and value == value then value else usual
	end
	volume = math.max(0, number("Volume", 1))
	nearest = math.max(0, number("Nearest", 8))
	farthest = math.max(nearest + 1, number("Farthest", 100))
	fadeTime = math.max(0, number("FadeTime", 0.15))
	delay = number("Delay", 0)
	local how = folder:GetAttribute("WhenStopped")
	whenStopped = if how == "ring" or how == "fade" or how == "cut" then how else "auto"
	followSpeed = layout.Mixed or folder:GetAttribute("FollowSpeed") == true
end

-- "rbxassetid://123", "123" and "https://www.roblox.com/asset/?id=123" are the same animation. Any other id (one for tests in Studio) counts as it is.
local function bare(id: string): string
	if string.match(id, "^%d+$") then
		return id
	end
	return string.match(id, "^rbxassetid://(%d+)") or string.match(id, "[?&]id=(%d+)") or id
end

-- ---- the sounds: players made ahead and used again; two of the same sound at the same time need two of them

local function connect(from: Instance, to: Instance): Wire
	local wire = Instance.new("Wire")
	wire.SourceInstance = from
	wire.TargetInstance = to
	wire.Parent = to
	return wire
end

local function keyOf(voice: Voice): string
	return if voice.Shift then voice.Sound .. "|" .. voice.Shift else voice.Sound
end

local function makePlayer(voice: Voice): Player?
	local template = templates:FindFirstChild(voice.Sound)
	if not rig or not template or not template:IsA("AudioPlayer") then
		return nil
	end
	local audio = template:Clone() :: AudioPlayer
	if audio.Asset == "" then
		local id = template:GetAttribute("AssetId")
		if type(id) ~= "string" or id == "" then
			return nil -- it has no id yet
		end
		audio.Asset = id
	end
	audio.AutoPlay = false
	audio.Looping = false
	audio.Parent = rig
	local last: Instance = audio
	if voice.Shift then
		local shifter = Instance.new("AudioPitchShifter")
		shifter.Pitch = voice.Shift
		shifter.Parent = audio
		connect(audio, shifter)
		last = shifter
	end
	local wire = Instance.new("Wire")
	wire.SourceInstance = last
	wire.Parent = audio
	return { audio = audio, wire = wire, voice = nil, run = nil, pass = 0, index = 0, at = 0, begins = 0, hit = 0, ends = 0, rate = 1, action = nil, fadeAt = nil, fadeFor = 0 }
end

local function takePlayer(voice: Voice): Player?
	local key = keyOf(voice)
	local pool = pools[key]
	if not pool then
		pool = {}
		pools[key] = pool
	end
	for _, player in pool do
		if not player.voice then
			return player
		end
	end
	if #pool >= MOST then
		return nil
	end
	local made = makePlayer(voice)
	if made then
		table.insert(pool, made)
	end
	return made
end

local function takeEmitter(part: BasePart): Emitter
	local had = emitters[part]
	if had then
		had.users += 1
		return had
	end
	local emitter = Instance.new("AudioEmitter")
	emitter.Name = "ArmatureSounds"
	emitter.AudioInteractionGroup = group
	emitter.DistanceAttenuationMode = Enum.DistanceAttenuationMode.InverseTapered
	emitter.DistanceAttenuationBounds = NumberRange.new(nearest, farthest)
	emitter.Parent = part
	local made = { emitter = emitter, part = part, users = 1 }
	emitters[part] = made
	return made
end

local function dropEmitter(part: BasePart)
	local had = emitters[part]
	if had then
		had.users -= 1
		if had.users <= 0 then
			emitters[part] = nil
			had.emitter:Destroy()
		end
	end
end

local function release(player: Player)
	local run = player.run
	player.voice = nil
	player.run = nil
	player.action = nil
	player.fadeAt = nil
	player.wire.TargetInstance = nil
	local place = table.find(busy, player)
	if place then
		busy[place] = busy[#busy]
		busy[#busy] = nil
	end
	if run then
		dropEmitter(run.part)
	end
end

local function volumeAt(voice: Voice, after: number): number
	local points = voice.Points
	if not points then
		return voice.Volume
	end
	local count = #points
	if after <= points[1] then
		return points[2]
	elseif after >= points[count - 1] then
		return points[count]
	end
	local low, high = 1, count // 2
	while high - low > 1 do
		local middle = (low + high) // 2
		if points[middle * 2 - 1] <= after then
			low = middle
		else
			high = middle
		end
	end
	local t0, v0, t1, v1 = points[low * 2 - 1], points[low * 2], points[high * 2 - 1], points[high * 2]
	return if t1 > t0 then v0 + (v1 - v0) * (after - t0) / (t1 - t0) else v1
end

local function setVolume(player: Player, now: number, frame: number)
	local voice = player.voice :: Voice
	-- half a frame on: the value stands until the next frame
	local loud = volumeAt(voice, (math.max(now + frame / 2, player.begins) - player.at) * player.rate) * volume
	if player.fadeAt then
		loud *= if player.fadeFor > 0 then math.clamp(1 - (now - player.fadeAt) / player.fadeFor, 0, 1) else 0
	end
	player.audio.Volume = math.clamp(loud, 0, 10)
end

-- ---- one animation on one character

local function whereAt(run: Run, now: number): number
	return (now - run.offset) * run.speed
end

-- In which order the voices have to be handed over. By their hits, so it is another one when the speed is another.
local function sortVoices(run: Run)
	local order: { Order } = table.create(#layout.Voices)
	run.reach = 0
	for index, voice in layout.Voices do
		local before = (voice.Hit - voice.Start) / (if followSpeed then run.speed else 1)
		local lead = voice.Hit - before * run.speed
		order[index] = { index = index, lead = lead }
		run.reach = math.max(run.reach, -lead)
	end
	table.sort(order, function(a, b)
		return if a.lead == b.lead then a.index < b.index else a.lead < b.lead
	end)
	run.order = order
end

local function tooFar(part: BasePart): boolean
	local camera = workspace.CurrentCamera
	return camera ~= nil and (camera.CFrame.Position - part.Position).Magnitude > farthest + 30
end

local function placeVoice(run: Run, pass: number, index: number, length: number, now: number)
	local voice = layout.Voices[index]
	local rate = if followSpeed then run.speed else 1
	local playback = math.min(voice.Speed * rate, 20)
	local before = (voice.Hit - voice.Start) / rate
	local long = (voice.To - voice.From) / playback
	local at = run.offset + (pass * length + voice.Hit) / run.speed - before + delay
	local late = now - at
	local inside = 0
	if late > 0 then
		if late < before or layout.Mixed then
			inside = late -- its hit is still to come (or it is everything in one): the part that is missed is left out, so the rest is right
		elseif late <= LATE and not run.joined then
			at = now
		elseif long >= LONG then
			inside = late
		else
			return
		end
		if long - inside < 0.05 then
			return
		end
	end
	if tooFar(run.part) then
		return
	end
	local player = takePlayer(voice)
	if not player then
		return
	end
	local audio = player.audio
	local from = voice.From + inside * playback
	player.voice = voice
	player.run = run
	player.pass = pass
	player.index = index
	player.at = at
	player.begins = at + inside
	player.hit = at + before
	player.ends = at + long
	player.rate = rate
	player.fadeAt = nil
	table.insert(busy, player)
	player.wire.TargetInstance = takeEmitter(run.part).emitter
	audio.PlaybackSpeed = playback
	audio.PlaybackRegion = NumberRange.new(from, voice.To)
	audio.TimePosition = from
	setVolume(player, now, 0)
	if at > now then
		player.action = audio:Play(at)
	else
		player.action = nil
		audio:Play()
	end
	if Sounds.onPlay then
		Sounds.onPlay(voice.Sound, math.max(at, now), run.part)
	end
end

-- Takes back what was handed over but has not started yet.
local function takeBack(run: Run, now: number)
	for i = #busy, 1, -1 do
		local player = busy[i]
		if player.run == run and player.action and player.at > now and player.audio:Cancel(player.action) then
			player.audio:Stop() -- Cancel takes back the time only: without this it would play at once
			local pass = run.passes[player.pass]
			if pass then
				pass.played[player.index] = nil
			end
			release(player)
		end
	end
	for _, pass in run.passes do
		pass.cursor = 1
	end
end

-- The game lost time (a slow frame) after sounds were handed over: those that haven't started yet get their new time.
local function moveAhead(run: Run, now: number)
	for _, player in busy do
		if player.run == run and player.action and player.at > now + SOON then
			local before = player.hit - player.at
			local at = math.max(run.offset + (player.pass * run.track.Length + (player.voice :: Voice).Hit) / run.speed - before + delay, now + SOON)
			if math.abs(at - player.at) > SLIP and player.audio:Cancel(player.action) then
				player.audio:Stop() -- as in takeBack
				player.action = player.audio:Play(at)
				player.ends += at - player.at
				player.at, player.begins, player.hit = at, at, at + before
			end
		end
	end
end

local function hush(player: Player, now: number, seconds: number)
	if seconds <= 0 then
		player.audio:Stop()
		release(player)
	elseif not player.fadeAt then
		player.fadeAt = now
		player.fadeFor = seconds
		player.ends = math.min(player.ends, now + seconds)
	end
end

local function finish(run: Run, now: number, gone: boolean)
	runs[run.track] = nil
	local length = if run.track.Length > 0 then run.track.Length else layout.Length
	local natural = run.speed > 0 and not run.track.Looped and whereAt(run, now) >= length - 0.1 * run.speed
	if natural and not gone then
		return -- it came to its end: everything rings out
	end
	takeBack(run, now)
	for i = #busy, 1, -1 do
		local player = busy[i]
		if player.run == run then
			if gone or whenStopped == "cut" then
				hush(player, now, 0)
			elseif whenStopped == "fade" or layout.Mixed and whenStopped == "auto" then
				hush(player, now, fadeTime)
			elseif whenStopped == "auto" and (now < player.hit or player.ends - now > 2) then
				hush(player, now, fadeTime)
			end
		end
	end
end

local function jumpTo(run: Run, raw: number, now: number)
	takeBack(run, now)
	run.offset = now - raw / run.speed
	run.first = 0
	run.passes = {}
	run.joined = true
	-- long ones are joined again at the new place, so what is left of them from before has to go; short ones ring out
	for i = #busy, 1, -1 do
		local player = busy[i]
		if player.run == run and (layout.Mixed or player.ends - player.at >= LONG) then
			hush(player, now, 0.03)
		end
	end
end

local function advance(run: Run, now: number)
	local track = run.track
	if not track.IsPlaying then
		finish(run, now, false)
		return
	end
	local length = track.Length
	if length <= 0 then
		return -- the animation is still loading
	end
	local speed, raw = track.Speed, track.TimePosition
	if speed <= 0 then
		-- It stands still (or runs backwards): what has started rings out, nothing new starts.
		if run.begun and run.speed > 0 then
			takeBack(run, now)
			run.stood = if track.Looped then raw + math.round((whereAt(run, now) - raw) / length) * length else raw
			run.speed = 0
			if layout.Mixed then
				for i = #busy, 1, -1 do
					if busy[i].run == run then
						hush(busy[i], now, 0.03)
					end
				end
			end
		end
		run.raw, run.seen = raw, now
		return
	end
	if not run.begun or run.speed <= 0 then
		local again = run.begun
		run.begun = true
		run.speed = speed
		sortVoices(run)
		run.offset = now - raw / speed
		if again and not layout.Mixed then
			-- goes on where it stood: every sound whose hit has been is done, and so is one that was heard already while it stood
			local number = 0
			local on = raw - run.stood % length
			if math.abs(on) <= JUMP * speed then
				number = run.stood // length
				run.offset = now - (run.stood + on) / speed
			else
				run.first = 0
				run.passes = {}
			end
			local pass = run.passes[number] or { cursor = 1, played = {} } :: Pass
			for index, voice in layout.Voices do
				if voice.Hit <= raw then
					pass.played[index] = true
				end
			end
			run.passes[number] = pass
		else
			run.first = 0
			run.passes = {}
			run.joined = raw > LATE * speed
		end
	else
		if speed ~= run.speed then
			local place = whereAt(run, now)
			takeBack(run, now)
			run.speed = speed
			run.offset = now - place / speed
			sortVoices(run)
			if followSpeed then
				for _, player in busy do
					if player.run == run and not player.fadeAt and player.voice then
						local done = (now - player.at) * player.rate
						player.audio.PlaybackSpeed = math.min(player.voice.Speed * speed, 20)
						player.at = now - done / speed
						player.begins = math.min(player.begins, now)
						player.ends = player.at + (player.voice.To - player.voice.From) / (player.voice.Speed * speed)
						player.rate = speed
					end
				end
			end
		end
		local expected = whereAt(run, now)
		local pass = if track.Looped then math.round((expected - raw) / length) else 0
		local off = (pass * length + raw - expected) / speed
		local on = if track.Looped then (raw - run.raw) % length else raw - run.raw
		if off < -JUMP and on >= 0 and on <= (now - run.seen) * speed then
			-- one very slow frame: nobody moved the animation, it only lost time. What was heard already stays heard.
			run.offset -= off
			moveAhead(run, now)
		elseif math.abs(off) > JUMP then
			jumpTo(run, raw, now)
		else
			run.offset -= off * (if off < 0 then UP else DOWN)
			moveAhead(run, now)
		end
	end
	run.raw, run.seen = raw, now

	local ahead = (now + AHEAD - delay - run.offset) * speed
	local last = if track.Looped then (ahead + run.reach) // length else 0
	local order = run.order
	for number = run.first, last do
		local pass = run.passes[number]
		if not pass then
			pass = { cursor = 1, played = {} }
			run.passes[number] = pass
		end
		while pass.cursor <= #order do
			local entry = order[pass.cursor]
			if number * length + entry.lead > ahead then
				break
			end
			pass.cursor += 1
			if not pass.played[entry.index] and layout.Voices[entry.index].Start < length then
				pass.played[entry.index] = true
				placeVoice(run, number, entry.index, length, now)
			end
		end
		-- a pass that is over is forgotten, one second after it: until then a change of the speed may look at it again
		if number == run.first and (number + 1) * length < ahead - speed and pass.cursor > #order then
			run.passes[number] = nil
			run.first = number + 1
		end
	end
	if ahead > length then
		run.joined = false
	end
end

local function step(frame: number)
	local now = SoundService:GetMixerTime()
	for _, run in runs do
		advance(run, now)
	end
	for i = #busy, 1, -1 do
		local player = busy[i]
		if now >= player.ends + 0.05 then
			if player.fadeAt then
				player.audio:Stop()
			end
			release(player)
		else
			setVolume(player, now, frame)
		end
	end
	if stepping and next(runs) == nil and #busy == 0 then
		stepping:Disconnect()
		stepping = nil
	end
end

-- ---- which characters play it

local function partOf(animator: Animator): BasePart?
	local model = animator:FindFirstAncestorWhichIsA("Model")
	if not model then
		return nil
	end
	local root: Instance? = model.PrimaryPart or model:FindFirstChild("HumanoidRootPart") or model:FindFirstChildWhichIsA("BasePart", true)
	return if root and root:IsA("BasePart") then root :: BasePart else nil
end

local function onPlayed(animator: Animator, track: AnimationTrack)
	local animation = track.Animation
	if not animation or not ids[bare(animation.AnimationId)] then
		return
	end
	local part = partOf(animator)
	if not part then
		return
	end
	local now = SoundService:GetMixerTime()
	local had = runs[track]
	if had then
		finish(had, now, false)
	end
	local run: Run =
		{ track = track, animator = animator, part = part, offset = now, speed = 0, raw = 0, seen = now, begun = false, joined = false, stood = 0, first = 0, passes = {}, order = {}, reach = 0 }
	runs[track] = run
	if not stepping then
		stepping = RunService.PostSimulation:Connect(step)
	end
	advance(run, now) -- at once, so a sound at the very beginning doesn't wait for the next frame
end

local function watch(thing: Instance)
	if not thing:IsA("Animator") then
		return
	end
	local animator = thing :: Animator
	if watched[animator] then
		return
	end
	watched[animator] = animator.AnimationPlayed:Connect(function(track)
		onPlayed(animator, track)
	end)
	for _, track in animator:GetPlayingAnimationTracks() do
		onPlayed(animator, track)
	end
end

local function unwatch(thing: Instance)
	if not thing:IsA("Animator") then
		return
	end
	local animator = thing :: Animator
	local connection = watched[animator]
	if not connection then
		return
	end
	connection:Disconnect()
	watched[animator] = nil
	local now = SoundService:GetMixerTime()
	for _, run in runs do
		if run.animator == animator then
			finish(run, now, true)
		end
	end
end

local function preload()
	local all, missing, names = {}, {}, {}
	for name, count in layout.Pool do
		names[name] = count
	end
	for _, voice in layout.Voices do
		local key = keyOf(voice)
		if not pools[key] then
			pools[key] = {}
			for _ = 1, math.clamp((names[voice.Sound] or 1) + 1, 1, 8) do
				local made = makePlayer(voice)
				if made then
					table.insert(pools[key], made)
					table.insert(all, made.audio)
				elseif not table.find(missing, voice.Sound) then
					table.insert(missing, voice.Sound)
				end
			end
		end
	end
	if #missing > 0 then
		warn(layout.Name .. ": no sound id yet for " .. table.concat(missing, ", ") .. ". Paste it into Asset of the AudioPlayer with that name in the folder Sounds.")
	end
	if #all > 0 then
		task.spawn(function()
			ContentProvider:PreloadAsync(all, function(id: string, status: any)
				if status == Enum.AssetFetchStatus.Failure then
					warn(layout.Name .. ": the sound " .. id .. " could not be loaded. Does this game have permission to use it?")
				end
			end)
		end)
	end
end

-- Listens to every character for this animation. Give each id only once; more ids of the same animation can be added by more calls.
function Sounds.start(id: string | number, output: Instance?)
	assert(RunService:IsClient(), "The sounds of an animation are played by each player: call start from a LocalScript.")
	ids[bare(tostring(id))] = true
	if rig then
		for animator in watched do
			for _, track in animator:GetPlayingAnimationTracks() do
				if not runs[track] then
					onPlayed(animator, track)
				end
			end
		end
		return
	end
	readSettings()
	-- An own pair of ears and an own group: the sounds are heard exactly once, however the game has set up its own sound.
	group = "Armature " .. HttpService:GenerateGUID(false)
	local made = Instance.new("Folder")
	made.Name = "Sounds of " .. layout.Name
	made.Parent = SoundService
	rig = made
	local ears = Instance.new("AudioListener")
	ears.AudioInteractionGroup = group
	ears.Parent = workspace.CurrentCamera
	listener = ears
	local out: Instance = output or Instance.new("AudioDeviceOutput")
	if not output then
		out.Parent = made
	end
	connect(ears, out).Parent = made
	preload()
	table.insert(
		connections,
		workspace:GetPropertyChangedSignal("CurrentCamera"):Connect(function()
			if listener and workspace.CurrentCamera then
				listener.Parent = workspace.CurrentCamera
			end
		end)
	)
	table.insert(connections, workspace.DescendantAdded:Connect(watch))
	table.insert(connections, workspace.DescendantRemoving:Connect(unwatch))
	for _, thing in workspace:GetDescendants() do
		watch(thing)
	end
end

-- Ends everything and removes what start made.
function Sounds.stop()
	for _, connection in connections do
		connection:Disconnect()
	end
	for _, connection in watched do
		connection:Disconnect()
	end
	if stepping then
		stepping:Disconnect()
	end
	for _, had in emitters do
		had.emitter:Destroy()
	end
	if listener then
		listener:Destroy()
	end
	if rig then
		rig:Destroy()
	end
	ids, runs, pools, busy, emitters, watched, connections, stepping, rig, listener = {}, {}, {}, {}, {}, {}, {}, nil, nil, nil
end

return Sounds
`;

export const STARTER = String.raw`--!strict
-- Switches the sounds on for this player. Put the id of your published animation into the attribute AnimationId of this folder, and the folder into ReplicatedStorage.
local folder = script.Parent :: Instance
local id = folder:GetAttribute("AnimationId")
if (type(id) == "string" and id ~= "") or type(id) == "number" then
	(require :: any)(folder:WaitForChild("SoundPlayer")).start(id)
else
	warn(folder.Name .. ": put the id of your published animation into the attribute AnimationId of the folder, or the sounds stay silent.")
end
`;
