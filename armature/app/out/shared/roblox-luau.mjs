// The texts that run in an open Roblox Studio place for Claude's tools send_to_studio and read_from_studio (main/studio-tools.cjs) and for the window Import from Roblox (main/roblox-import.cjs). Pure. Names and numbers of a document go in as JSON in one string that nothing in it can end, never as Luau.
import { JOINTS } from "./roblox.mjs";
import { LIMITS } from "./roblox-read.mjs";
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
/** What the texts below share: one animation as `checked` (roblox-read.mjs) takes it, and what a list says about one. Luau gives false where a key has no slope. Nothing in the place is made or changed: a channel without a curve is only looked for. */
const READ = `local function short(v: number): number
	return math.round(v * 1e6) / 1e6
end
local function named(parent: any, name: string, class: string, last: boolean?): any
	local found = nil
	for _, child in parent:GetChildren() do
		if child.Name == name and child:IsA(class) and (last or found == nil) then
			found = child
		end
	end
	return found
end
local function keys(curve: any): { any }
	local list = {}
	for _, key in if curve then curve:GetKeys() else {} do
		local value: any = key.Value
		if typeof(value) == "CFrame" then
			value = { select(4, value:GetComponents()) }
		end
		table.insert(list, { key.Time, value, key.Interpolation.Value, key.LeftTangent or false, key.RightTangent or false })
	end
	return list
end
local function axes(curve: any): { any }
	return { keys(named(curve, "X", "FloatCurve")), keys(named(curve, "Y", "FloatCurve")), keys(named(curve, "Z", "FloatCurve")) }
end
local HANGS: { [string]: string } = { Torso = "HumanoidRootPart", Head = "Torso", ["Right Arm"] = "Torso", ["Left Arm"] = "Torso", ["Right Leg"] = "Torso", ["Left Leg"] = "Torso" }
-- how many of the parts it hangs on are right above this folder; -1: Studio passes over it (roblox-read.mjs, "fits")
local function fits(folder: any, clip: any): number
	local on, found, deep, up = HANGS[folder.Name], 0, 0, folder.Parent
	if on == nil then
		return 0
	end
	while up ~= clip do
		if found == deep and up.Name == on then
			found += 1
			on = HANGS[up.Name] or ""
		end
		deep += 1
		up = up.Parent
	end
	return if deep - found <= 1 then found else -1
end
local function curvesOf(one: any): { [string]: any }
	local all, best = {}, {}
	for _, folder in one:GetDescendants() do
		if folder:IsA("Folder") then
			local place, angles, turn = named(folder, "Position", "Vector3Curve", true), named(folder, "Rotation", "EulerRotationCurve", true), named(folder, "Rotation", "RotationCurve", true)
			local fit = if place or angles or turn then fits(folder, one) else -1
			if fit > (best[folder.Name] or -1) then
				best[folder.Name] = fit
				all[folder.Name] = { p = if place then axes(place) else false, e = if angles then axes(angles) else false, order = if angles then angles.RotationOrder.Value else 0, q = if turn then keys(turn) else false }
			end
		end
	end
	return all
end
-- a pose moves a joint only when it lies in the pose of the part that joint hangs on; anywhere else Roblox passes over it
local function counts(pose: any): boolean
	local on = HANGS[pose.Name]
	return on == nil or pose.Parent ~= nil and pose.Parent:IsA("Pose") and pose.Parent.Name == on
end
local function take(pose: any, into: any)
	local row = { pose.CFrame:GetComponents() }
	for i, v in row do
		row[i] = short(v)
	end
	table.insert(row, pose.EasingStyle.Value)
	table.insert(row, pose.EasingDirection.Value)
	table.insert(row, pose.Weight)
	if counts(pose) then
		into[pose.Name] = row
	end
	for _, sub in pose:GetSubPoses() do
		if sub:IsA("Pose") then
			take(sub, into)
		end
	end
end
local function about(one: any): any
	local parts, times, count, length = {}, {}, 0, 0
	local function at(t: number)
		if not times[t] then
			times[t] = true
			count += 1
			length = math.max(length, t)
		end
	end
	if one:IsA("KeyframeSequence") then
		for n, frame in one:GetKeyframes() do
			at(frame.Time)
			if n <= 50 then
				for _, pose in frame:GetDescendants() do
					if pose:IsA("Pose") and pose.Weight > 0 and counts(pose) then
						parts[pose.Name] = true
					end
				end
			end
		end
	else
		for name, curves in curvesOf(one) do
			parts[name] = true
			for _, list in { curves.q or {}, unpack(curves.p or {}) } do
				for _, key in list do
					at(key[1])
				end
			end
			for _, list in curves.e or {} do
				for _, key in list do
					at(key[1])
				end
			end
		end
	end
	local names = {}
	for name in parts do
		if #names < 60 then
			table.insert(names, name)
		end
	end
	return { name = one.Name, kind = if one:IsA("KeyframeSequence") then "keyframes" else "curves", keys = count, length = length, parts = names }
end
local function read(one: any): any
	local result: any = { name = one.Name, loop = one.Loop, priority = one.Priority.Value }
	if one:IsA("KeyframeSequence") then
		local all = one:GetKeyframes()
		if #all > ${LIMITS.frames} then
			return { why = "This animation has more than ${LIMITS.frames.toLocaleString("en-US")} keyframes." }
		end
		local frames = {}
		for _, frame in all do
			local poses, marks = { HumanoidRootPart = false }, {}
			for _, pose in frame:GetPoses() do
				take(pose, poses)
			end
			for _, mark in frame:GetMarkers() do
				table.insert(marks, { mark.Name, mark.Value })
			end
			table.insert(frames, { frame.Time, poses, marks })
		end
		result.frames = frames
	else
		local marks = {}
		for _, curve in one:GetChildren() do
			if curve:IsA("MarkerCurve") then
				for _, mark in curve:GetMarkers() do
					table.insert(marks, { mark.Time, curve.Name, mark.Value })
				end
			end
		end
		result.curves = curvesOf(one)
		result.curves.HumanoidRootPart = result.curves.HumanoidRootPart or { p = false, e = false, order = 0, q = false }
		result.marks = marks
	end
	return { animation = result }
end
`;
/**
 * Studio hands on at most 100,000 letters of an answer: a longer text is cut off, and instead of a longer table only "[Complex Table]" comes (tried in Studio, 2026-12-31). So what these texts read goes as JSON, packed, in pieces:
 * { piece, size, hash }. Every piece is one run that reads all of it again, as nothing is kept in Studio; the hash says whether it is still the same. studio-link.cjs (`read`) puts them together. page: from 0.
 */
const inPieces = (body, page) => `${READ}local function answer(): any
${body}end
local Encoding = game:GetService("EncodingService")
local text = buffer.fromstring(game:GetService("HttpService"):JSONEncode(answer()))
local all = buffer.tostring(Encoding:Base64Encode(Encoding:CompressBuffer(text, Enum.CompressionAlgorithm.Zstd, 3)))
return { piece = string.sub(all, ${page * PIECE + 1}, ${(page + 1) * PIECE}), size = #all, hash = buffer.tostring(Encoding:Base64Encode(Encoding:ComputeBufferHash(text, Enum.HashAlgorithm.Sha256))) }
`;
/** How many letters a piece has. */
export const PIECE = 90000;
const given = (v) => `game:GetService("HttpService"):JSONDecode(${long(JSON.stringify([v]))})[1]`;
/**
 * Lists the animations of a place (find: null), or reads the one at that place in the tree; nth: which of several with the same name and place, else there may be only one. Changes nothing.
 * The list also has the Animation objects that only hold an id, each id once: { name, where, id }.
 */
export function readText(find = null, nth = null, page = 0) {
	return inPieces(`local find = ${find === null ? "nil" : given(find)} :: string?
local nth = ${Number.isSafeInteger(nth) ? nth : "nil"} :: number?
local found: { any }, ids: { any }, known = {}, {}, {}
for _, home in { "Workspace", "ReplicatedStorage", "ServerStorage", "ServerScriptService", "ReplicatedFirst", "StarterPlayer", "StarterPack", "StarterGui", "Lighting" } do
	for _, child in game:GetService(home :: any):GetDescendants() do
		if child:IsA("KeyframeSequence") or child:IsA("CurveAnimation") then
			table.insert(found, child)
		elseif find == nil and child:IsA("Animation") then
			local id = child.AnimationId:match("^rbxassetid://(%d+)$") or child.AnimationId:match("^https?://www%.roblox%.com/asset/?%?id=(%d+)$")
			if id and not known[id] then
				known[id] = true
				table.insert(ids, { name = child.Name, where = child:GetFullName(), id = id })
			end
		end
	end
end
if find == nil then
	local list = {}
	for n, one in found do
		if n > ${LIMITS.found} then
			break
		end
		local row = about(one)
		row.where = one:GetFullName()
		table.insert(list, row)
	end
	return { count = #found, list = list, idCount = #ids, ids = { unpack(ids, 1, ${LIMITS.found}) } }
end
local these = {}
for _, one in found do
	if one:GetFullName() == find then
		table.insert(these, one)
	end
end
if #these == 0 then
	return { why = "There is no animation at that place in the tree." }
elseif nth == nil and #these > 1 then
	return { why = "There are " .. #these .. " animations with exactly that name and place. Rename one of them." }
end
local one = these[nth or 1]
if not one then
	return { why = "This animation is no longer there. Look again." }
end
return read(one)
`, page);
}
/**
 * Asks the open Studio, and so whoever is signed in there, for an animation by its id; it is not put into the place. id: digits. Measured in Studio: one's own, those of one's groups, Roblox's own and every public one come;
 * somebody else's that isn't public is refused.
 */
export function loadText(id, whole = true, page = 0) {
	return inPieces(`local id = ${given(id)}
local named, info = pcall(function()
	return game:GetService("MarketplaceService"):GetProductInfo(tonumber(id) :: number)
end)
if named and info.AssetTypeId ~= 24 then
	return { no = "kind" }
end
local fine, one = pcall(function()
	return game:GetService("AnimationClipProvider"):GetAnimationClipAsync("rbxassetid://" .. id)
end)
if not fine or not one then
	return { no = if named then "closed" else "unknown", said = tostring(one) }
end
local result = ${whole ? "read(one)" : "about(one)"}
local name = if named then tostring(info.Name) else "Animation " .. id
if result.animation then
	result.animation.name = name
else
	result.name = name
end
return result
`, page);
}
