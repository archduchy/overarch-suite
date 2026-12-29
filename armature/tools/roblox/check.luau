-- The proof in Roblox Studio: plays every animation of a place made by place.mjs on Studio's own R6 character and measures the parts against Armature's.
-- place.mjs puts it into the place; in its Edit view (MCP: execute_luau): return require(game.ServerStorage.Check:Clone())()
-- Nothing is uploaded: the clips are only registered for this session.
return function()
	assert(game.PlaceId == 0 and game.ServerStorage:FindFirstChild("Proof"), "wrong place")
	local Http, Clips = game:GetService("HttpService"), game:GetService("AnimationClipProvider")
	local PARTS = { "Torso", "Head", "Right Arm", "Left Arm", "Right Leg", "Left Leg" }
	local function angle(a, b) local _, t = a.Rotation:ToObjectSpace(b.Rotation):ToAxisAngle() return math.deg(math.abs(t)) end
	local out = {}
	for _, folder in game.ServerStorage.Proof:GetChildren() do
		-- a new character each time: outside a running game a joint that is not moved keeps what the last animation left
		local rig = game:GetObjects("rbxasset://models/Thumbnails/Mannequins/R6.rbxm")[1]
		for _, d in rig:GetDescendants() do if d:IsA("LuaSourceContainer") then d:Destroy() end end
		rig.Name = "ProofRig" rig.Parent = workspace
		local root = rig.HumanoidRootPart root.Anchored = true root.CFrame = CFrame.new(0, 3, 0)
		local human = rig:FindFirstChildOfClass("Humanoid") local animator = human:FindFirstChildOfClass("Animator") or Instance.new("Animator", human)
		local motors = {} for _, m in rig:GetDescendants() do if m:IsA("Motor6D") then motors[m.Part1.Name] = m end end
		local seq, want = folder:FindFirstChildOfClass("KeyframeSequence"), Http:JSONDecode(require(folder.Expected:Clone()))
		local anim = Instance.new("Animation") anim.AnimationId = Clips:RegisterAnimationClip(seq)
		local track = animator:LoadAnimation(anim) local waited = os.clock() while track.Length == 0 and #seq:GetKeyframes() > 1 and os.clock() - waited < 10 do task.wait() end
		track:Play(0, 1, 0)
		local far, turned, looks, partFar, partTurned, atJumps, when, late = 0, 0, 0, 0, 0, 0, 0, 0
		for n, row in want.at do
			local t = row[1] if t >= track.Length and track.Looped then continue end
			local near = false for _, j in want.jumps do if t < j and j - t < .000105 or math.abs(j - t) < 1e-6 then near = true end end
			if near then atJumps += 1 continue end
			track.TimePosition = t animator:StepAnimations(0)
			if math.abs(track.TimePosition - t) > 1e-3 then late += 1 end
			local at = { HumanoidRootPart = root.CFrame }
			for i, part in PARTS do
				local m = motors[part] at[part] = at[m.Part0.Name] * m.C0 * m.Transform * m.C1:Inverse()
				local cf = CFrame.new(table.unpack(row[i + 1]))
				local d, a = (at[part].Position - cf.Position).Magnitude, angle(at[part], cf)
				if d > far then far = d end if a > turned then turned = a when = t end
				partFar = math.max(partFar, (rig[part].Position - cf.Position).Magnitude) partTurned = math.max(partTurned, angle(rig[part].CFrame, cf))
			end
			looks += 1 if n % 40 == 0 then task.wait() end
		end
		table.insert(out, { name = folder.Name, looks = looks, atJumps = atJumps, late = late, length = track.Length, looped = track.Looped, priority = track.Priority.Name, keys = #seq:GetKeyframes(), studs = far, degrees = turned, at = when, partStuds = partFar, partDegrees = partTurned, saidStuds = want.worst.place, saidDegrees = want.worst.turn })
		rig:Destroy()
	end
	return Http:JSONEncode(out)
end
