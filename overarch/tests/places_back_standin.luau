-- Runs a put-back Luau under Lune on a real place file instead of Studio. Prints one JSON: what it said without and with WRITE,
-- and the scripts afterwards.
--   lune run places_back_standin.luau <place file> <put-back.luau> <place id> [script to change first] [script to delete first] [held: another recording runs, as inside execute_luau]
local fs, roblox, serde, process = require("@lune/fs"), require("@lune/roblox"), require("@lune/serde"), require("@lune/process")
local luau, task = require("@lune/luau"), require("@lune/task")
local game = roblox.deserializePlace(fs.readFile(process.args[1]))
local function at(way: string)
	local one = game
	for own in string.gmatch(way, "[^/]+") do
		one = one:FindFirstChild(own)
	end
	return one
end
if (process.args[4] or "") ~= "" then
	local one = at(process.args[4])
	one.Source ..= "\n-- somebody was here"
end
if (process.args[5] or "") ~= "" then
	at(process.args[5]):Destroy()
end
local recorded = 0
-- a new script as Studio has it: setting Source fails from 200,000 characters on
local real = {}
local function new(class: string)
	local one, stand = roblox.Instance.new(class), {}
	real[stand] = one
	return setmetatable(stand, {
		__index = function(_, k)
			local v = one[k]
			return if type(v) == "function" then function(_, ...) return v(one, ...) end else v
		end,
		__newindex = function(_, k, v)
			if k == "Source" and #v >= 200000 then
				error(`Unable to assign property Source. Provided string length ({#v}) is greater than or equal to max length (200000)`)
			end
			one[k] = v
		end,
	})
end
local services = {
	RunService = { IsRunning = function() return false end },
	ChangeHistoryService = { TryBeginRecording = function()
		if process.args[6] == "held" then
			return nil
		end
		recorded += 1
		return "r"
	end, FinishRecording = function() recorded += 10 end },
	ScriptEditorService = { UpdateSourceAsync = function(_, one, f)
		one = real[one] or one
		local new = f(one.Source)
		if new then
			one.Source = new
		end
	end },
}
local function all()
	local out = {}
	for _, one in game:GetDescendants() do
		if one.ClassName == "Script" or one.ClassName == "LocalScript" or one.ClassName == "ModuleScript" then
			out[one:GetFullName()] = serde.hash("sha256", one.Source)
		end
	end
	return out
end
local stand = { PlaceId = tonumber(process.args[3]), GetService = function(_, name) return services[name] or game:GetService(name) end }
local env = { game = stand, task = task, buffer = buffer, bit32 = bit32, typeof = typeof, Instance = { new = new },
	Enum = { FinishRecordingOperation = { Commit = 1 }, RunContext = roblox.Enum.RunContext } }
local source = fs.readFile(process.args[2])
local before = all()
local look = luau.load(source, { debugName = "back", environment = env })()
local between = all()
local write = luau.load((string.gsub(source, "local WRITE = false", "local WRITE = true", 1)), { debugName = "back", environment = env })()
local after, changed = all(), {}
local untouched = true
for k, v in before do
	untouched = untouched and between[k] == v
end
for k, v in after do
	if before[k] ~= v then
		changed[k] = v
	end
end
print(serde.encode("json", { look = look, write = write, untouched = untouched, changed = changed, recorded = recorded }))
