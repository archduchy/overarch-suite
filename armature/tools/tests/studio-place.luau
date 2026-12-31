-- A made-up place for the text that "Send to Studio…" runs (tools/tests/studio-link.cjs): lune run studio-place.luau <folder with one.luau, two.luau, other.luau> -> [[check, fine, what it was]]. What Studio itself does
-- with Ctrl+Z is tried in Studio (docs/roblox-sound.md); here it is about what stands there after each run, also after one that fails halfway.
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local process = require("@lune/process")
local serde = require("@lune/serde")

local dir = process.args[1]
local results = {}
local function check(name, fine, got)
	table.insert(results, { name, fine == true, if fine == true then "" else serde.encode("json", if got == nil then "nothing" else got) })
end

local breaks: string? = nil -- the class whose parenting fails
local function new(class)
	local own = { ClassName = class, Name = class, Asset = "", Parent = nil }
	local kids, attributes, me = {}, {}, newproxy(true)
	local methods = {}
	function methods.GetChildren()
		return table.clone(kids)
	end
	function methods.GetAttribute(_, k)
		return attributes[k]
	end
	function methods.SetAttribute(_, k, v)
		attributes[k] = v
	end
	function methods.IsA(_, c)
		return c == class
	end
	function methods.GetFullName()
		return (if own.Parent then own.Parent:GetFullName() .. "." else "") .. own.Name
	end
	local meta = getmetatable(me)
	function meta.__index(_, k)
		if k == "Kids" then
			return kids
		end
		if methods[k] then
			return methods[k]
		end
		return own[k]
	end
	function meta.__newindex(_, k, v)
		if k == "Parent" then
			if v and breaks == own.Name then
				breaks = nil -- once
				error("made to fail")
			end
			if own.Parent then
				table.remove(own.Parent.Kids, table.find(own.Parent.Kids, me))
			end
			if v then
				table.insert(v.Kids, me)
			end
		end
		own[k] = v
	end
	return me
end

local storage = new("ReplicatedStorage")
local history = { open = nil :: string?, steps = {}, taken = false }
function history:TryBeginRecording(name)
	if self.taken then
		return nil
	end
	assert(self.open == nil, "a step in a step")
	self.open = name
	return name
end
function history:FinishRecording(step, how)
	assert(self.open == step, "not this step")
	self.open = nil
	table.insert(self.steps, how)
end
local edit = true
local services = {
	ReplicatedStorage = storage,
	ChangeHistoryService = history,
	RunService = {
		IsEdit = function()
			return edit
		end,
	},
}
local game = {
	GetService = function(_, name)
		return assert(services[name], "no such service: " .. name)
	end,
}
local environment = { game = game, Instance = { new = new }, Enum = { RunContext = { Client = "Client" }, FinishRecordingOperation = { Commit = "Commit", Cancel = "Cancel" } } }
local function run(name)
	return luau.load(luau.compile(fs.readFile(`{dir}/{name}.luau`)), { environment = environment })()
end
local function find(parent, name)
	for _, child in parent.Kids do
		if child.Name == name then
			return child
		end
	end
	return nil
end
--- Everything there with its marks: what must be the same afterwards.
local function face(i, deep: string?)
	local at = deep or ""
	local out = { `{at}{i.ClassName} {i.Name} {i.Asset} {#(i.Source or "")} {i:GetAttribute("Volume")} {i:GetAttribute("AnimationId")} {i:GetAttribute("MadeFor")}` }
	for _, child in i.Kids do
		table.insert(out, face(child, at .. " "))
	end
	if deep == nil or #out > 1 then
		local first = table.remove(out, 1)
		table.sort(out)
		table.insert(out, 1, first)
	end
	return table.concat(out, "\n")
end

local r = run("one")
local folder = find(storage, "Slash")
check("the folder with its four parts", folder and #folder.Kids == 4 and find(folder, "Start").RunContext == "Client" and #find(folder, "Layout").Source > 100 and find(folder, "Sounds").Kids[1].Asset == "rbxassetid://111", face(storage))
check("the answer", r.folder == "ReplicatedStorage.Slash" and r.sounds == 1 and #r.withoutId == 0 and r.animationId == "" and r.replaced == false, r)
check("marked as ours, for this animation, with its settings", folder:GetAttribute("MadeBy") == "Armature" and #folder:GetAttribute("MadeFor") > 20 and folder:GetAttribute("Nearest") == 8 and folder:GetAttribute("FollowSpeed") == false)

folder:SetAttribute("Volume", 0.5)
folder:SetAttribute("AnimationId", "rbxassetid://9")
local keys = new("KeyframeSequence")
keys.Name = "Slash"
keys.Parent = folder
local own = new("StringValue")
own.Name = "Layout"
own.Parent = folder
r = run("two")
check("sent again: the same folder, its settings, the animation and what isn't ours stay", r.replaced == true and find(storage, "Slash") == folder and #storage.Kids == 1 and #folder.Kids == 6 and folder:GetAttribute("Volume") == 0.5 and r.animationId == "rbxassetid://9" and find(folder, "Slash") == keys and own.Parent == folder, face(storage))
check("and only the new sounds are there", #find(folder, "Sounds").Kids == 1 and find(folder, "Sounds").Kids[1].Name == "Punch" and r.withoutId[1] == "Punch", face(storage))
find(folder, "Sounds").Kids[1].Asset = "rbxassetid://77"
r = run("two")
check("an id that was pasted there stays", find(folder, "Sounds").Kids[1].Asset == "rbxassetid://77" and #r.withoutId == 0, r)
check("each time one step for Ctrl+Z", #history.steps == 3 and table.concat(history.steps, " ") == "Commit Commit Commit" and history.open == nil, history.steps)

for _, part in { "Sounds", "Layout", "SoundPlayer", "Start" } do
	local before = face(storage)
	breaks = part
	r = run("one")
	breaks = nil
	check(`{part} can't be put in: said, and the place is as it was`, type(r.why) == "string" and string.find(r.why, "as it was", 1, true) ~= nil and face(storage) == before and history.steps[#history.steps] == "Cancel" and history.open == nil, { r, before, face(storage) })
end

local function refused(name, words)
	local before, steps = face(storage), #history.steps
	r = run("one")
	check(name, type(r.why) == "string" and string.find(r.why, words, 1, true) ~= nil and r.folder == nil and face(storage) == before and #history.steps == steps, r)
end
edit = false
refused("being played: refused, nothing changed", "being played")
edit = true
history.taken = true -- as Studio's MCP server does it: it has begun a step around the call
local many = #history.steps
r = run("two")
check("inside a step that is there already: done, without one of our own", r.replaced == true and #history.steps == many and history.open == nil, r)
local was = face(storage)
breaks = "Start"
r = run("one")
check("and what fails there is put back, too", type(r.why) == "string" and face(storage) == was and #history.steps == many, r)
history.taken = false
local copy = new("Folder")
copy.Name = "Slash"
copy:SetAttribute("MadeBy", "Armature")
copy:SetAttribute("MadeFor", folder:GetAttribute("MadeFor"))
copy.Parent = storage
refused("our folder twice: refused, both stay", "more than once")
copy.Parent = nil
folder.Parent = nil
for _, case in {
	{ "a folder of the same name that isn't ours", new("Folder"), nil, nil },
	{ "something else of the same name", new("ModuleScript"), "Armature", nil },
	{ "one that Armature made for another animation", new("Folder"), "Armature", "other" },
	{ "one with our mark for this animation, but not made by Armature", new("Folder"), nil, folder:GetAttribute("MadeFor") },
} do
	local it = case[2]
	it.Name = "Slash"
	it:SetAttribute("MadeBy", case[3])
	it:SetAttribute("MadeFor", case[4])
	it.Parent = storage
	refused(`{case[1]}: it stays, nothing is done, and it is said`, "something else")
	it.Parent = nil
end
breaks = "Slash"
local before = face(storage)
r = run("one")
check("a new folder that can't be put in: nothing is left", type(r.why) == "string" and face(storage) == before and #storage.Kids == 0, r)
run("one")
local first = storage.Kids[1]
r = run("other")
check("another animation of the same name doesn't take this one's folder", type(r.why) == "string" and #storage.Kids == 1 and storage.Kids[1] == first, r)
print(serde.encode("json", results))
