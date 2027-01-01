-- The CurveAnimation with every kind of curve that tools/tests/roblox-files/curves.rbxm holds, and how Roblox plays it (docs/roblox.md, "Curves"). Runs in Roblox Studio, not with lune.
-- 1. A throwaway place with a folder ServerStorage.ImportProof: lune run tools/roblox/import-place.luau <files.json> test-runs/roblox/armature-proof-import.rbxl
--    then powershell -File tools/roblox/studio.ps1 -Start -Place test-runs\roblox\armature-proof-import.rbxl
-- 2. Send this whole file through the Roblox Studio MCP (execute_luau, Edit view, that Studio's id). It puts CurveProof into ImportProof (the old one there goes), plays it on Studio's own R6 character, only registered for the
--    session, and returns for the Right Arm's place, at moments between keys: how far Roblox is from the curve itself (offCurve) and from straight lines between thirtieths of a second (offThirtieths). Expected: the second is near 0.
-- 3. To make the file again: right-click CurveProof > Save to File… as curves.rbxm. Same keys; the bytes need not be the same.
-- 4. The proof of the import with it: node tools/roblox/import.mjs
assert(game.PlaceId == 0, "only in the throwaway place")
local home = game:GetService("ServerStorage"):FindFirstChild("ImportProof")
assert(home, "wrong place: no ServerStorage.ImportProof")
local Clips = game:GetService("AnimationClipProvider")
local MODE = Enum.KeyInterpolationMode

local function make(class: string, name: string, parent: Instance?): any
	local one = Instance.new(class)
	one.Name = name
	one.Parent = parent
	return one
end
-- rows: { time, value, mode, slope in, slope out }
local function floats(name: string, parent: Instance, rows: { any }): any
	local curve = make("FloatCurve", name, parent)
	for _, r in rows do
		local key = FloatCurveKey.new(r[1], r[2], r[3])
		if r[4] then
			key.LeftTangent, key.RightTangent = r[4], r[5]
		end
		curve:InsertKey(key)
	end
	return curve
end

local old = home:FindFirstChild("CurveProof")
if old then
	old:Destroy()
end
local clip = Instance.new("CurveAnimation")
clip.Name = "CurveProof"
clip.Loop = true
clip.Priority = Enum.AnimationPriority.Action2
local torso = make("Folder", "Torso", make("Folder", "HumanoidRootPart", clip))
local arm, head = make("Folder", "Right Arm", torso), make("Folder", "Head", torso)

-- the arm: angles (order ZXY) and places, all three modes, slopes of its own, a first key later than 0, no curve for place Z
local angles = make("EulerRotationCurve", "Rotation", arm)
angles.RotationOrder = Enum.RotationOrder.ZXY
floats("X", angles, { { 0, 0.3, MODE.Cubic }, { 1, 1, MODE.Cubic, 0, 0 } })
floats("Y", angles, { { 0, 0.5, MODE.Linear } })
floats("Z", angles, { { 0, -0.8, MODE.Linear } })
local place = make("Vector3Curve", "Position", arm)
local x = floats("X", place, { { 0, 0, MODE.Linear }, { 0.5, 1.25, MODE.Cubic, 2, -3 }, { 1.5, -2, MODE.Constant }, { 2, 5, MODE.Linear } })
local y = floats("Y", place, { { 0.1, 7, MODE.Cubic }, { 1, 9, MODE.Cubic }, { 1.4, 3, MODE.Cubic }, { 2, 4, MODE.Linear } })

-- the head: whole turns. SetKeys fails through execute_luau, InsertKey works
local turns = make("RotationCurve", "Rotation", head)
for _, r in { { 0, CFrame.Angles(0.1, 0.2, 0.3), MODE.Linear }, { 1, CFrame.Angles(-1, 0.5, 0), MODE.Cubic, 1.5, 2.5 }, { 2, CFrame.Angles(1, -0.5, 0.4), MODE.Cubic }, { 3, CFrame.Angles(0, 0, 1), MODE.Constant }, { 4, CFrame.Angles(0, 0, 2), MODE.Linear } } do
	local key = RotationCurveKey.new(r[1], r[2], r[3])
	if r[4] then
		key.LeftTangent, key.RightTangent = r[4], r[5]
	end
	turns:InsertKey(key)
end

local events = make("MarkerCurve", "Hit", clip)
events:InsertMarkerAtTime(0.25, "left")
events:InsertMarkerAtTime(0.75, "right")
clip.Parent = home

local rig = game:GetObjects("rbxasset://models/Thumbnails/Mannequins/R6.rbxm")[1]
for _, d in rig:GetDescendants() do
	if d:IsA("LuaSourceContainer") then
		d:Destroy()
	end
end
rig.Parent = workspace
local rows, worstCurve, worstThirtieths = {}, 0, 0
local fine, fault = pcall(function()
	rig.HumanoidRootPart.Anchored = true
	local joint: Motor6D
	for _, m in rig:GetDescendants() do
		if m:IsA("Motor6D") and m.Part1 and m.Part1.Name == "Right Arm" then
			joint = m
		end
	end
	local human = rig:FindFirstChildOfClass("Humanoid")
	local animator = human:FindFirstChildOfClass("Animator") or Instance.new("Animator", human)
	local animation = Instance.new("Animation")
	animation.AnimationId = Clips:RegisterAnimationClip(clip)
	local track = animator:LoadAnimation(animation)
	local since = os.clock()
	while track.Length == 0 and os.clock() - since < 1 do
		task.wait()
	end
	track:Play(0, 1, 0)
	local function at(t: number): Vector2
		return Vector2.new(x:GetValueAtTime(t), y:GetValueAtTime(t))
	end
	-- round a cubic way, round the jump at the Constant key, round a key between two thirtieths
	for _, span in { { 1.36, 0.0025, 22 }, { 1.955, 0.003, 18 }, { 0.48, 0.004, 12 } } do
		for n = 0, span[3] - 1 do
			local t = span[1] + n * span[2]
			track.TimePosition = t
			animator:StepAnimations(0)
			local p = joint.Transform.Position
			local played, before = Vector2.new(p.X, p.Y), math.floor(t * 30 + 1e-6) / 30
			local straight = at(before):Lerp(at(before + 1 / 30), (t - before) * 30)
			worstCurve = math.max(worstCurve, (played - at(t)).Magnitude)
			worstThirtieths = math.max(worstThirtieths, (played - straight).Magnitude)
			table.insert(rows, { t, p.X, p.Y })
		end
	end
end)
rig:Destroy()
assert(fine, fault)
return { offCurve = worstCurve, offThirtieths = worstThirtieths, rows = rows }
