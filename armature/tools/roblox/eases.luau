-- How Roblox goes from one pose to the next, for shared/roblox-read.mjs `eased`: every easing style and direction, measured on Studio's own R6 character in a throwaway place (tools/roblox/studio.ps1).
-- In its Edit view (MCP: execute_luau) as it is. Gives { "style direction" = { how far at 0.25, 0.5, 0.75 of the way } }. Nothing is uploaded: the clips are only registered for this session. Run on 2026-12-30; the results stand in tools/tests/claude-roblox.cjs.
assert(game.PlaceId == 0, "wrong place")
local clips = game:GetService("AnimationClipProvider")
local out = {}
for _, style in Enum.PoseEasingStyle:GetEnumItems() do
	for _, direction in Enum.PoseEasingDirection:GetEnumItems() do
		local rig = game:GetObjects("rbxasset://models/Thumbnails/Mannequins/R6.rbxm")[1]
		for _, d in rig:GetDescendants() do
			if d:IsA("LuaSourceContainer") then
				d:Destroy()
			end
		end
		rig.Parent = workspace
		rig.HumanoidRootPart.Anchored = true
		local human = rig:FindFirstChildOfClass("Humanoid")
		local animator = human:FindFirstChildOfClass("Animator") or Instance.new("Animator", human)
		local seq = Instance.new("KeyframeSequence")
		for n = 0, 1 do
			local frame, root, torso, head = Instance.new("Keyframe"), Instance.new("Pose"), Instance.new("Pose"), Instance.new("Pose")
			frame.Time, root.Name, torso.Name, head.Name = n, "HumanoidRootPart", "Torso", "Head"
			root.Weight, torso.Weight = 0, 0
			head.CFrame, head.EasingStyle, head.EasingDirection = CFrame.new(n, 0, 0), style, direction
			head.Parent, torso.Parent, root.Parent, frame.Parent = torso, root, frame, seq
		end
		local anim = Instance.new("Animation")
		anim.AnimationId = clips:RegisterAnimationClip(seq)
		local track = animator:LoadAnimation(anim)
		local since = os.clock()
		while track.Length == 0 and os.clock() - since < 10 do
			task.wait()
		end
		track:Play(0, 1, 0)
		local neck: any = rig.Torso.Neck
		local row = {}
		for i, t in { 0.25, 0.5, 0.75 } do
			track.TimePosition = t
			animator:StepAnimations(0)
			row[i] = math.round(neck.Transform.Position.X * 1000) / 1000
		end
		out[style.Name .. " " .. style.Value .. " / " .. direction.Name .. " " .. direction.Value] = row
		rig:Destroy()
	end
end
return out
