// The texts that run in an open Roblox Studio place for Claude's tools send_to_studio and read_from_studio (main/studio-tools.cjs). Pure. Names and numbers of a document go in as JSON in one string that nothing in it can end, never as Luau.
import { JOINTS } from "./roblox.mjs";
const long = (s) => { let n = 0; while (s.includes(`]${"=".repeat(n)}]`) || s.endsWith(`]${"=".repeat(n)}`)) n++; const e = "=".repeat(n); return `[${e}[\n${s}]${e}]`; }, short = (v) => { const n = Math.fround(v); return Math.abs(n) < 1e-9 ? 0 : Number(n.toPrecision(7)); };
/** The longest text that is sent; what is longer goes as a file (export_file, roblox). Studio took 4,000,000 in under two seconds (tools/roblox/claude-send.cjs --big, 2026-12-30). */
export const MOST = 3000000;
/** b: what bake() gave. o: name, mark (which animation it is), loop, priority (its number). The sequence comes into ServerStorage.Armature; only one that was made for the same animation is replaced. */
export function sendText(b, o) {
	const layers = JOINTS.filter((j) => b.poses[j.layer]), data = { name: o.name, mark: o.mark, loop: o.loop, priority: o.priority, parts: layers.map((j) => j.part), times: b.times.map(short), poses: layers.map((j) => b.poses[j.layer].map(({ p, r }) => [...p, ...r].map(short))), marks: b.marks.map((m) => [b.times.indexOf(m.t) + 1, m.name, m.note ?? ""]) };
	return `local data = game:GetService("HttpService"):JSONDecode(${long(JSON.stringify(data))})
if not game:GetService("RunService"):IsEdit() then
	return { why = "The place is being played. Stop that first." }
end
local storage = game:GetService("ServerStorage")
local history = game:GetService("ChangeHistoryService")
local folder: any = nil
for _, child in storage:GetChildren() do
	if child.Name == "Armature" then
		if not child:IsA("Folder") or child:GetAttribute("MadeBy") ~= "Armature" then
			return { why = "ServerStorage has something else called Armature. It was left as it is. Rename it and send again." }
		end
		folder = child
	end
end
local old: any = nil
if folder then
	for _, child in folder:GetChildren() do
		if child.Name == data.name then
			if not child:IsA("KeyframeSequence") or child:GetAttribute("MadeFor") ~= data.mark then
				return { why = "ServerStorage.Armature has another animation called " .. data.name .. ". It was left as it is. Rename it, or send yours under another name." }
			end
			old = child
		end
	end
end
local made = Instance.new("KeyframeSequence")
made.Name = data.name
made.Loop = data.loop
for _, priority in Enum.AnimationPriority:GetEnumItems() do
	if priority.Value == data.priority then
		made.Priority = priority
	end
end
made:SetAttribute("MadeBy", "Armature")
made:SetAttribute("MadeFor", data.mark)
local frames: { any } = {}
for n, t in data.times do
	local frame = Instance.new("Keyframe")
	frame.Time = t
	local root = Instance.new("Pose")
	root.Name = "HumanoidRootPart"
	root.Weight = 0
	root.Parent = frame
	local torso = Instance.new("Pose")
	torso.Name = "Torso"
	torso.Weight = 0
	torso.Parent = root
	for i, part in data.parts do
		local pose = torso
		if part ~= "Torso" then
			pose = Instance.new("Pose")
			pose.Name = part
		end
		pose.CFrame = CFrame.new(unpack(data.poses[i][n]))
		pose.Weight = 1
		if part ~= "Torso" then
			pose.Parent = torso
		end
	end
	frame.Parent = made
	frames[n] = frame
end
for _, mark in data.marks do
	local event = Instance.new("KeyframeMarker")
	event.Name = mark[2]
	event.Value = mark[3]
	event.Parent = frames[mark[1]]
end
-- Studio's MCP server records each call as one step for Ctrl+Z by itself, and only one can be recorded at a time: then there is none of our own.
local step = history:TryBeginRecording("Armature animation", "Animation from Armature")
local fresh = folder == nil
local fine, fault = pcall(function()
	if fresh then
		folder = Instance.new("Folder")
		folder.Name = "Armature"
		folder:SetAttribute("MadeBy", "Armature")
	end
	if old then
		old.Parent = nil
	end
	made.Parent = folder
	folder.Parent = storage
end)
if not fine then
	pcall(function()
		made.Parent = nil
		if old then
			old.Parent = folder
		end
		if fresh and folder then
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
return { where = made:GetFullName(), keyframes = #made:GetKeyframes(), replaced = old ~= nil }
`;
}
/** Lists the animations of a place (find: null), or reads the one at that place in the tree. Changes nothing. */
export function readText(find = null) {
	return `local find = ${find === null ? "nil" : `game:GetService("HttpService"):JSONDecode(${long(JSON.stringify([find]))})[1]`} :: string?
local found: { any } = {}
for _, home in { "Workspace", "ReplicatedStorage", "ServerStorage", "ServerScriptService", "ReplicatedFirst", "StarterPlayer", "StarterPack", "StarterGui" } do
	for _, child in game:GetService(home :: any):GetDescendants() do
		if child:IsA("KeyframeSequence") then
			table.insert(found, child)
		end
	end
end
if find == nil then
	local list = {}
	for n, one in found do
		if n > 200 then
			break
		end
		local frames, length = one:GetKeyframes(), 0
		for _, frame in frames do
			length = math.max(length, (frame :: any).Time)
		end
		table.insert(list, { name = one.Name, where = one:GetFullName(), keyframes = #frames, length = length })
	end
	return { count = #found, list = list }
end
local these = {}
for _, one in found do
	if one:GetFullName() == find then
		table.insert(these, one)
	end
end
if #these ~= 1 then
	return { why = if #these == 0 then "There is no animation (KeyframeSequence) at that place in the tree." else "There are " .. #these .. " animations with exactly that name and place. Rename one of them." }
end
local one = these[1]
local frames = {}
local function short(v: number): number
	return math.round(v * 1e6) / 1e6
end
local function take(pose: any, into: any)
	local row = { pose.CFrame:GetComponents() }
	for i, v in row do
		row[i] = short(v)
	end
	table.insert(row, pose.EasingStyle.Value)
	table.insert(row, pose.EasingDirection.Value)
	table.insert(row, pose.Weight)
	into[pose.Name] = row
	for _, sub in pose:GetSubPoses() do
		if sub:IsA("Pose") then
			take(sub, into)
		end
	end
end
if #one:GetKeyframes() > 20000 then
	return { why = "This animation has more than 20,000 keyframes." }
end
for _, frame in one:GetKeyframes() do
	local poses, marks = { HumanoidRootPart = false }, {}
	for _, pose in (frame :: any):GetPoses() do
		take(pose, poses)
	end
	for _, mark in (frame :: any):GetMarkers() do
		table.insert(marks, { mark.Name, mark.Value })
	end
	table.insert(frames, { (frame :: any).Time, poses, marks })
end
return { animation = { name = one.Name, loop = one.Loop, priority = one.Priority.Value, frames = frames } }
`;
}
