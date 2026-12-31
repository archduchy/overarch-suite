-- The proof of the sounds in Roblox Studio: plays the animations of the place that sound-place.mjs made, with the module as it was exported, and measures when each sound really runs.
-- In a running playtest, on the client (MCP: execute_luau, Client): return require(game.ReplicatedStorage.SoundCheck)({ folder = "Loop", time = 26, play = { { at = 0.2, speed = 1 } } })
-- Nobody hears it: everything goes through a fader at 0. Nothing is uploaded: the animation is only registered for this session.
-- o: folder; time (s); play: a list of { at, speed, stop (when), from, changes = { { when, speed }, ... }, rig = 1 or 2 }; settings: attributes of the folder; server: the animation is played by the server on a character of its own.
local Clips, Http, RunService, SoundService = game:GetService("AnimationClipProvider"), game:GetService("HttpService"), game:GetService("RunService"), game:GetService("SoundService")

return function(o)
	assert(game.PlaceId == 0 and game.ReplicatedStorage:FindFirstChild("Once"), "wrong place")
	local folder = game.ReplicatedStorage[o.folder]:Clone()
	folder.Start:Destroy()
	for name, value in o.settings or {} do
		folder:SetAttribute(name, value)
	end
	folder.Parent = game.ReplicatedStorage
	local layout, Sounds = require(folder.Layout), require(folder.SoundPlayer)
	local id = Clips:RegisterAnimationClip(folder:FindFirstChildOfClass("KeyframeSequence"))

	local device, fader, wire = Instance.new("AudioDeviceOutput"), Instance.new("AudioFader"), Instance.new("Wire")
	fader.Volume = 0
	wire.SourceInstance, wire.TargetInstance = fader, device
	device.Parent, fader.Parent, wire.Parent = SoundService, SoundService, SoundService

	local rigs = {}
	if not o.server then
		for i = 1, 2 do
			local rig = Instance.new("Model")
			rig.Name = "ProofRig" .. i
			local function part(name, at, size)
				local p = Instance.new("Part")
				p.Name, p.Size, p.CFrame, p.CanCollide = name, size, CFrame.new(at + Vector3.new(i * 6, 3, 0)), false
				p.Anchored = name == "HumanoidRootPart"
				p.Parent = rig
				return p
			end
			local root, torso, arm = part("HumanoidRootPart", Vector3.zero, Vector3.new(2, 2, 1)), part("Torso", Vector3.zero, Vector3.new(2, 2, 1)), part("Right Arm", Vector3.new(1.5, 0, 0), Vector3.new(1, 2, 1))
			for _, m in { { "RootJoint", root, torso, CFrame.identity, CFrame.identity }, { "Right Shoulder", torso, arm, CFrame.new(1, 0.5, 0), CFrame.new(-0.5, 0.5, 0) } } do
				local joint = Instance.new("Motor6D")
				joint.Name, joint.Part0, joint.Part1, joint.C0, joint.C1 = m[1], m[2], m[3], m[4], m[5]
				joint.Parent = m[2]
			end
			rig.PrimaryPart = root
			local control = Instance.new("AnimationController")
			control.Parent = rig
			Instance.new("Animator").Parent = control
			rig.Parent = workspace
			rigs[i] = rig
		end
		workspace.CurrentCamera.CFrame = CFrame.new(9, 6, 20)
	end

	local told = {}
	Sounds.onPlay = function(name, at, part)
		table.insert(told, { name, at, part.Parent.Name })
	end
	Sounds.start(id, fader)
	local ours = SoundService["Sounds of " .. layout.Name]
	local waited = os.clock()
	for _, x in ours:GetDescendants() do
		while x:IsA("AudioPlayer") and not x.IsReady and os.clock() - waited < 10 do
			task.wait()
		end
	end

	-- what is seen of the sounds and the animations in each frame
	local voices, state, frames, gaps = {}, {}, {}, {}
	local tracks = {}
	local begun = os.clock()
	local seen, longest = begun, 0 -- the longest frame, in ms
	local watching = RunService.PostSimulation:Connect(function()
		local now, mixer = os.clock(), SoundService:GetMixerTime()
		table.insert(gaps, { now, mixer - now })
		longest = math.max(longest, math.round((now - seen) * 1000))
		seen = now
		for i, track in tracks do
			table.insert(frames[i], { now, track.TimePosition, if track.IsPlaying then track.Speed else 0 })
		end
		for _, x in ours:GetDescendants() do
			if x:IsA("AudioPlayer") then
				local had, from, at = state[x], x.PlaybackRegion.Min, x.TimePosition
				local runs = x.IsPlaying and at > from
				if runs and (not had or not had.runs or at < had.at or from ~= had.from) then
					local out: any = nil
					for _, w in x:GetDescendants() do
						if w:IsA("Wire") and w.TargetInstance and w.TargetInstance:IsA("AudioEmitter") then
							out = w.TargetInstance.Parent.Parent.Name
						end
					end
					table.insert(voices, { name = x.Name, starts = mixer - (at - from) / x.PlaybackSpeed, from = from, speed = x.PlaybackSpeed, who = out, volume = x.Volume })
					had = { voice = voices[#voices] }
				end
				had = had or {}
				if had.voice and had.runs and not runs then
					had.voice.ended = mixer
				end
				had.runs, had.at, had.from = runs, at, from
				state[x] = had
			end
		end
	end)

	if o.server then
		-- the server plays it on its own character; here it arrives as an animation of somebody else
		local rig = workspace:WaitForChild("ServerRig", 10)
		local animator = rig:FindFirstChildWhichIsA("Animator", true)
		rigs[1] = rig
		frames[1] = {}
		animator.AnimationPlayed:Connect(function(track)
			tracks[1] = track
		end)
		workspace:SetAttribute("Ready", true)
		task.wait(o.time)
	else
		local animation = Instance.new("Animation")
		animation.AnimationId = id
		for i, p in o.play do
			local animator = rigs[p.rig or 1]:FindFirstChildWhichIsA("Animator", true)
			local track = animator:LoadAnimation(animation)
			local since = os.clock()
			while track.Length == 0 and os.clock() - since < 10 do
				task.wait()
			end
			track.Looped = layout.Loop
			frames[i] = {}
			task.delay(p.at, function()
				track:Play(0, 1, p.speed)
				if p.from then
					track.TimePosition = p.from
				end
				tracks[i] = track
			end)
			for _, c in p.changes or {} do
				task.delay(p.at + c[1], function()
					track:AdjustSpeed(c[2])
				end)
			end
			if p.stop then
				task.delay(p.at + p.stop, function()
					track:Stop(o.fade or 0)
				end)
			end
		end
		task.wait(o.time)
	end
	watching:Disconnect()
	local left = {}
	Sounds.stop()
	for _, x in { workspace, SoundService } do
		for _, y in x:GetDescendants() do
			if (y:IsA("AudioEmitter") or y:IsA("AudioListener") or y:IsA("AudioPlayer")) and y ~= fader then
				table.insert(left, y.Name)
			end
		end
	end
	for _, x in { device, fader, wire, folder, rigs[1], rigs[2] } do
		if x.Name ~= "ServerRig" then
			x:Destroy()
		end
	end

	-- The mixer goes in steps of 1024 samples that come a little unevenly: half a step after the middle of what was read is where it really is. When the PC is too busy it loses a step,
	-- so only what was read within a second of a moment counts for it.
	local function clockAt(mixer: number): number
		local near, all = {}, {}
		for _, g in gaps do
			table.insert(all, g[2])
			if math.abs(g[1] + g[2] - mixer) < 1 then
				table.insert(near, g[2])
			end
		end
		if #near < 10 then
			near = all
		end
		table.sort(near)
		return near[math.ceil(#near / 2)] + 512 / 48000
	end
	local lowest, highest = math.huge, -math.huge
	for _, g in gaps do
		lowest, highest = math.min(lowest, g[2]), math.max(highest, g[2])
	end
	local uneven = math.round((highest - lowest) * 1e4) / 10

	-- how far the animation is from the picture that belongs to each hit, when that hit is heard
	local out = {}
	local by = {}
	for _, v in layout.Voices do
		by[v.Sound] = v
	end
	for i, list in frames do
		local name = "ProofRig" .. (if o.play and o.play[i] then o.play[i].rig or 1 else 1)
		local row = { names = "", errors = {}, counted = 0, odd = {} }
		table.insert(out, row)
		for _, v in voices do
			if v.who ~= name and v.who ~= "ServerRig" then
				continue
			end
			row.names ..= string.sub(v.name, 1, 1)
			local plan = by[v.name]
			local hit = v.starts + (plan.Hit - plan.Start) - (v.from - plan.From) / v.speed - clockAt(v.starts)
			local place
			for n = 2, #list do
				local a, b = list[n - 1], list[n]
				if a[1] <= hit and b[1] >= hit and a[3] > 0 and b[3] > 0 then
					place = if b[2] >= a[2] then a[2] + (b[2] - a[2]) * (hit - a[1]) / (b[1] - a[1]) else a[2] + (hit - a[1]) * a[3]
					local off = place - plan.Hit
					if layout.Loop then
						off -= math.round(off / layout.Length) * layout.Length
					end
					table.insert(row.errors, off / a[3] * 1000)
					if math.abs(off / a[3]) > 0.02 then
						table.insert(row.odd, { v.name, math.round(off / a[3] * 1e4) / 10, math.round((hit - begun) * 1000) / 1000 })
					end
					break
				end
			end
		end
		local worst, sum, whole = 0, 0, 0
		for _, e in row.errors do
			worst = math.max(worst, math.abs(e))
			whole += math.abs(e)
			sum += e
		end
		local n = #row.errors
		-- how even they are: how far each is from the middle one
		table.sort(row.errors)
		local middle, away = row.errors[math.ceil(n / 2)] or 0, {}
		for i, e in row.errors do
			away[i] = math.abs(e - middle)
		end
		table.sort(away)
		row.even = { middle = math.round(middle * 10) / 10, half = math.round((away[math.ceil(n / 2)] or 0) * 10) / 10, nine = math.round((away[math.ceil(n * 0.9)] or 0) * 10) / 10, most = math.round((away[n] or 0) * 10) / 10 }
		row.errors = nil
		row.counted, row.worst, row.mean, row.lean = n, math.round(worst * 10) / 10, math.round(whole / math.max(1, n) * 10) / 10, math.round(sum / math.max(1, n) * 10) / 10
		if #row.names > 24 then
			local many = {}
			for c in string.gmatch(row.names, ".") do
				many[c] = (many[c] or 0) + 1
			end
			row.twice = string.find(row.names, "WW") ~= nil or string.find(row.names, "SS") ~= nil or string.find(row.names, "BB") ~= nil
			row.names = many
		end
		row.frames = #list
		row.odd = { table.unpack(row.odd, 1, 5) }
	end
	local ends = {}
	for _, v in voices do
		if #voices < 12 then
			table.insert(ends, { v.name, math.round((v.starts - clockAt(v.starts) - begun) * 1000) / 1000, v.ended and math.round((v.ended - clockAt(v.ended) - begun) * 1000) / 1000, v.speed, math.round(v.from * 1000) / 1000 })
		end
	end
	return Http:JSONEncode({ result = out, voices = ends, handed = #told, left = left, uneven = uneven, longest = longest })
end
