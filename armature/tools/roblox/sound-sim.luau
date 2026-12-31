-- Runs the player of the sounds (app/out/shared/sound-roblox-player.mjs) without Roblox: with parts, animations and a mixer made up here and a clock that this file moves. What it can show is
-- whether the right sounds are handed over, once, for the right moment, at any speed; how long Roblox itself takes is measured in Studio (docs/roblox-sound.md).
-- lune run sound-sim.luau <player.luau> <cases.json>  ->  one line of JSON. Made and called by tools/tests/sound-roblox.cjs.
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local process = require("@lune/process")
local serde = require("@lune/serde")

local source = fs.readFile(process.args[1])
local cases = serde.decode("json", fs.readFile(process.args[2]))

local function signal()
	local list = {}
	local s = {}
	function s:Connect(fn)
		local c = { Connected = true }
		list[c] = fn
		function c:Disconnect()
			c.Connected = false
			list[c] = nil
		end
		return c
	end
	function s:Fire(...)
		local now = {}
		for _, fn in list do
			table.insert(now, fn)
		end
		for _, fn in now do
			fn(...)
		end
	end
	function s:Count()
		local n = 0
		for _ in list do
			n += 1
		end
		return n
	end
	return s
end

local function vector(x)
	return setmetatable({ x = x, Magnitude = math.abs(x) }, {
		__sub = function(a, b)
			return vector(a.x - b.x)
		end,
	})
end

local function run(case)
	-- One second of the world is one second of the mixer; what the script sees of the mixer goes in steps, as a real one's blocks do.
	local real, block = 0, case.block or 1024 / 48000
	local function mixer()
		return 1000 + math.floor(real / block) * block
	end
	local alive, heard, problems, warned = {}, {}, {}, {}
	local seed = case.seed or 1
	local function chance()
		seed = (seed * 16807) % 2147483647
		return seed / 2147483647
	end

	local base = {}
	base.__index = base
	local function make(class)
		local o = setmetatable({ ClassName = class, Name = class, children = {}, attributes = {} }, base)
		alive[o] = true
		return setmetatable({}, {
			__index = function(self, k)
				if k == "Parent" then
					return o.parent
				end
				return o[k]
			end,
			__newindex = function(self, k, v)
				if k == "Parent" then
					if o.parent then
						o.parent.children[self] = nil
					end
					o.parent = v
					if v then
						v.children[self] = true
					end
					return
				end
				if k == "TimePosition" and class == "AnimationTrack" then
					o.jumped = true
				end
				if k == "PlaybackSpeed" and o.voice then
					o.voice.speed = v
				end
				if k == "Volume" and o.voice then
					o.voice.volume = v
				end
				o[k] = v
			end,
		})
	end
	function base:IsA(class)
		return self.ClassName == class or class == "BasePart" and self.ClassName == "Part"
	end
	function base:FindFirstChild(name)
		for c in self.children do
			if c.Name == name then
				return c
			end
		end
		return nil
	end
	base.WaitForChild = base.FindFirstChild
	function base:FindFirstChildWhichIsA(class)
		for c in self.children do
			if c:IsA(class) then
				return c
			end
		end
		return nil
	end
	function base:FindFirstAncestorWhichIsA(class)
		local p = self.Parent
		while p do
			if p:IsA(class) then
				return p
			end
			p = p.Parent
		end
		return nil
	end
	function base:GetAttribute(name)
		return self.attributes[name]
	end
	function base:SetAttribute(name, v)
		self.attributes[name] = v
	end
	function base:GetDescendants()
		local all = {}
		local function add(x)
			for c in x.children do
				table.insert(all, c)
				add(c)
			end
		end
		add(self)
		return all
	end
	function base:Destroy()
		if self.gone then
			return
		end
		self.gone = true
		self.Parent = nil
		if self.voice then
			self.voice.ended = self.voice.ended or real
			self.voice = nil
		end
		for c in table.clone(self.children) do
			c:Destroy()
		end
	end
	function base:Clone()
		local c = make(self.ClassName)
		for _, k in { "Name", "Asset", "Volume" } do
			c[k] = self[k]
		end
		for k, v in self.attributes do
			c.attributes[k] = v
		end
		return c
	end
	-- the mixer: what was handed over is heard at its time, or at once
	function base:Play(at)
		if self.gone then
			table.insert(problems, "a player that is gone was started")
		end
		if at and at < mixer() then
			table.insert(problems, "handed over for a time that has passed")
		end
		if self.voice and not self.voice.ended and self.voice.at + (self.voice.to - self.voice.from) / self.voice.speed > real + 0.001 then
			table.insert(problems, "a player that still played was started again: " .. self.Name)
		end
		local wire
		for c in self.children do
			if c.ClassName == "Wire" then
				wire = c
			end
		end
		local emitter = wire and wire.TargetInstance
		if not emitter or not emitter.Parent then
			table.insert(problems, "a sound goes nowhere: " .. self.Name)
		end
		local starts = if at then at - 1000 else real
		local voice = {
			name = self.Name,
			at = starts,
			told = at == nil,
			from = self.TimePosition,
			to = self.PlaybackRegion.Max,
			speed = self.PlaybackSpeed,
			first = self.Volume,
			part = emitter and emitter.Parent and emitter.Parent.Name or "",
			group = emitter and emitter.AudioInteractionGroup,
		}
		self.voice = voice
		table.insert(heard, voice)
		return if at then #heard else nil
	end
	function base:Cancel(id)
		local voice = heard[id]
		if voice.at <= real or voice.cancelled then
			return false
		end
		voice.at = real -- as measured in Studio: only the time is taken back, and it plays at once unless Stop follows
		voice.loose = true
		return true
	end
	function base:Stop()
		if self.voice and self.voice.loose and self.voice.at >= real then
			self.voice.cancelled = true
			self.voice = nil
		elseif self.voice then
			self.voice.ended = self.voice.ended or real
		end
	end

	local world = make("Workspace")
	world.DescendantAdded, world.DescendantRemoving = signal(), signal()
	local camera = make("Camera")
	camera.CFrame = { Position = vector(0) }
	camera.Parent = world
	world.CurrentCamera = camera
	function base:GetPropertyChangedSignal()
		return signal()
	end

	local services = { SoundService = make("SoundService"), RunService = make("RunService"), HttpService = make("HttpService"), ContentProvider = make("ContentProvider") }
	services.SoundService.GetMixerTime = mixer
	services.RunService.IsClient = function()
		return true
	end
	services.RunService.PostSimulation = signal()
	services.HttpService.GenerateGUID = function()
		return "GUID"
	end
	services.ContentProvider.PreloadAsync = function() end

	local folder = make("Folder")
	for k, v in case.attributes or {} do
		folder:SetAttribute(k, v)
	end
	local layout, sounds, script = make("ModuleScript"), make("Folder"), make("ModuleScript")
	layout.Name, sounds.Name = "Layout", "Sounds"
	layout.Parent, sounds.Parent, script.Parent = folder, folder, folder
	local names = {}
	for _, voice in case.layout.Voices do
		if not names[voice.Sound] then
			names[voice.Sound] = true
			local p = make("AudioPlayer")
			p.Name = voice.Sound
			p.Asset = if case.missing == voice.Sound then "" else "rbxassetid://1"
			p.Parent = sounds
		end
	end

	-- characters, each with an animation that goes on by the length of each frame
	local function character(name, x)
		local model = make("Model")
		model.Name = name
		local part = make("Part")
		part.Name = name
		part.Position = vector(x)
		part.Parent = model
		model.PrimaryPart = part
		local animator = make("Animator")
		animator.AnimationPlayed = signal()
		animator.tracks = {}
		function animator:GetPlayingAnimationTracks()
			return animator.tracks
		end
		animator.Parent = model
		model.Parent = world
		world.DescendantAdded:Fire(animator)
		return animator
	end
	local function play(animator, id, speed, from)
		local track = make("AnimationTrack")
		local animation = make("Animation")
		animation.AnimationId = id
		track.Animation, track.IsPlaying, track.Length, track.Looped, track.Speed, track.TimePosition = animation, true, case.layout.Length, case.layout.Loop, speed, from or 0
		table.insert(animator.tracks, track)
		animator.AnimationPlayed:Fire(track)
		return track
	end

	local env = {
		game = {
			GetService = function(_, name)
				return services[name]
			end,
		},
		workspace = world,
		script = script,
		require = function()
			return case.layout
		end,
		warn = function(...)
			table.insert(warned, table.concat({ ... }, " "))
		end,
		task = {
			spawn = function(fn)
				fn()
			end,
		},
		Instance = { new = make },
		NumberRange = {
			new = function(a, b)
				return { Min = a, Max = b }
			end,
		},
		Enum = { DistanceAttenuationMode = { InverseTapered = 1 }, AssetFetchStatus = { Failure = 1 } },
	}
	local module = luau.load(luau.compile(source), { debugName = "SoundPlayer", environment = env, injectGlobals = true })()
	module.start("rbxassetid://123")

	local tracks, people, starts = {}, {}, {}
	for i = 1, case.people or 1 do
		people[i] = character("P" .. i, (i - 1) * (case.apart or 5))
	end
	local events = case.events
	local e, stalled = 1, false
	local moved = {}
	while real < case.time do
		while events[e] and events[e].at <= real do
			local ev = events[e]
			e += 1
			local track = tracks[ev.who or 1]
			if ev.kind == "play" then
				table.insert(starts, real - (ev.from or 0) / (ev.speed or 1))
				tracks[ev.who or 1] = play(people[ev.who or 1], ev.id or "http://www.roblox.com/asset/?id=123", ev.speed or 1, ev.from)
			elseif ev.kind == "speed" then
				track.Speed = ev.speed
			elseif ev.kind == "stop" then
				track.IsPlaying = false
			elseif ev.kind == "jump" then
				track.TimePosition = ev.to
			elseif ev.kind == "die" then
				world.DescendantRemoving:Fire(people[ev.who or 1])
				people[ev.who or 1].Parent:Destroy()
				track.IsPlaying = false
			elseif ev.kind == "end" then
				module.stop()
			end
		end
		local lost = 0
		local dt = 1 / (case.fps or 60) * (1 + (chance() - 0.5) * (case.jitter or 0.5))
		if case.hitch and chance() < case.hitch then
			dt += 0.05
			lost = case.lose or 0 -- in Studio the animation doesn't make up for a slow frame
		end
		if case.stall and real >= case.stall.at and not stalled then
			stalled = true -- one very slow frame; the animation only makes up for some of it
			dt += case.stall.long
			lost = case.stall.long - (case.stall.made or 0)
		end
		real += dt
		for i, track in tracks do
			if track.IsPlaying then
				local t = track.TimePosition + (dt - lost) * track.Speed
				if track.Looped then
					t %= track.Length
				elseif t >= track.Length then
					t = track.Length
					track.IsPlaying = false
				end
				track.TimePosition = t
			end
			-- where the animation is, for whoever looks at the result: the time, the place and the speed of each frame
			moved[i] = moved[i] or {}
			table.insert(moved[i], { real, track.TimePosition, if track.IsPlaying then track.Speed else 0 })
		end
		services.RunService.PostSimulation:Fire(dt)
	end
	local voices = {}
	for _, v in heard do
		if not v.cancelled then
			table.insert(voices, v)
		end
	end
	local players = 0
	for _, x in services.SoundService:GetDescendants() do
		if x.ClassName == "AudioPlayer" then
			players += 1
		end
	end
	return { starts = starts, voices = voices, moved = if case.trace then moved else nil, problems = problems, warned = warned, players = players, stepping = services.RunService.PostSimulation:Count(), left = #services.SoundService:GetDescendants() }
end

local out = {}
for name, case in cases do
	local ok, result = pcall(run, case)
	out[name] = if ok then result else { failed = tostring(result) }
end
print(serde.encode("json", out))
