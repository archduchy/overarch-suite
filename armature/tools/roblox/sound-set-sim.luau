-- Runs the module of a set of sounds (app/out/shared/sound-roblox-set.mjs) without Roblox: instances, a clock and chance made up here. Shows what is played, in what order, and what is left over; not how it sounds.
-- lune run sound-set-sim.luau <set.luau> <cases.json>  ->  one line of JSON. Called by tools/tests/sound-roblox-set.cjs.
local fs = require("@lune/fs")
local luau = require("@lune/luau")
local process = require("@lune/process")
local serde = require("@lune/serde")
local source = fs.readFile(process.args[1])
local cases = serde.decode("json", fs.readFile(process.args[2]))

local function run(case)
	local now, heard, warned, delayed, problems, at = 0, {}, {}, {}, {}, 0
	local base = {}
	local function make(class)
		local o = { ClassName = class, Name = class, children = {}, attributes = {} }
		local self = {}
		return setmetatable(self, {
			__index = function(_, k)
				if k == "Parent" then
					return o.parent
				end
				return if o[k] ~= nil then o[k] else base[k]
			end,
			__newindex = function(_, k, v)
				if o.gone then
					table.insert(problems, class .. " is gone and was changed: " .. k)
				end
				if k == "Parent" then
					local place = o.parent and table.find(o.parent.children, self)
					if place then
						table.remove(o.parent.children, place)
					end
					o.parent = v
					if v then
						table.insert(v.children, self)
					end
				else
					o[k] = v
				end
			end,
		})
	end
	function base:IsA(class)
		return self.ClassName == class
	end
	function base:WaitForChild(name)
		for _, c in self.children do
			if c.Name == name then
				return c
			end
		end
		error("nothing called " .. name)
	end
	function base:GetChildren()
		return table.clone(self.children)
	end
	function base:GetAttribute(name)
		return self.attributes[name]
	end
	function base:GetPropertyChangedSignal()
		return { Connect = function() end }
	end
	function base:Clone()
		local c = make(self.ClassName)
		for _, k in { "Name", "Asset" } do
			c[k] = self[k]
		end
		for k, v in self.attributes do
			c.attributes[k] = v
		end
		return c
	end
	function base:Destroy()
		self.Parent = nil
		self.gone = true
	end
	function base:Play()
		if self.on then
			table.insert(problems, "started while it still played: " .. self.Name)
		end
		local wire = self.children[1]
		local to = wire and wire.TargetInstance
		if not to or not to.Parent then
			table.insert(problems, "goes nowhere: " .. self.Name)
		end
		self.on = {
			name = self.Name,
			at = now,
			speed = self.PlaybackSpeed,
			volume = self.Volume,
			to = to.ClassName,
			part = to.Parent.Name,
			curve = to.DistanceAttenuationMode,
			bounds = to.DistanceAttenuationBounds,
		}
		table.insert(heard, self.on)
	end
	function base:Stop()
		if self.on then
			self.on.stopped = now
			self.on = nil
		end
	end
	local world, camera, services = make("Workspace"), make("Camera"), {}
	local function place(x)
		return setmetatable({ x = x }, {
			__sub = function(a, b)
				return { Magnitude = math.abs(a.x - b.x) }
			end,
		})
	end
	camera.CFrame = { Position = place(0) }
	camera.Parent = world
	world.CurrentCamera = camera
	for _, n in { "SoundService", "RunService", "HttpService", "ContentProvider" } do
		services[n] = make(n)
	end
	services.RunService.IsClient = function()
		return not case.server
	end
	services.HttpService.GenerateGUID = function()
		return "GUID"
	end
	services.ContentProvider.PreloadAsync = function() end
	local folder, list, script = make("Folder"), make("Folder"), make("ModuleScript")
	folder.Name, list.Name = "Punch", "Sounds"
	for k, v in case.attributes or {} do
		folder.attributes[k] = v
	end
	list.Parent, script.Parent = folder, folder
	for _, s in case.sounds do
		local p = make("AudioPlayer")
		p.Name, p.Asset = s.name, s.asset
		p.attributes.Length = s.length
		p.attributes.AssetId = s.id
		p.Parent = list
	end
	local function share()
		at += 1
		return case.chance[(at - 1) % #case.chance + 1]
	end
	local env = {
		game = {
			GetService = function(_, n)
				return services[n]
			end,
		},
		workspace = world,
		script = script,
		warn = function(t)
			table.insert(warned, t)
		end,
		task = {
			spawn = function(fn)
				fn()
			end,
			delay = function(s, fn)
				table.insert(delayed, { at = now + s, fn = fn })
			end,
		},
		Instance = { new = make },
		Random = {
			new = function()
				return {
					NextInteger = function(_, a, b)
						return a + math.floor(share() * (b - a + 1))
					end,
					NextNumber = function(_, a, b)
						return a + share() * (b - a)
					end,
				}
			end,
		},
		NumberRange = {
			new = function(a, b)
				return { a, b }
			end,
		},
		Enum = { DistanceAttenuationMode = { InverseTapered = "InverseTapered", Inverse = "Inverse", LinearSquared = "LinearSquared", Linear = "Linear" } },
	}
	local set = luau.load(luau.compile(source), { debugName = "SoundSet", environment = env, injectGlobals = true })()
	local given, most = {}, 0
	local function busy()
		local n = 0
		for _, v in heard do
			if not v.stopped then
				n += 1
			end
		end
		return n
	end
	local function go(to)
		table.sort(delayed, function(a, b)
			return a.at < b.at
		end)
		while delayed[1] and delayed[1].at <= to do
			local d = table.remove(delayed, 1)
			now = d.at
			d.fn()
		end
		now = to
	end
	for i = 1, case.times do
		local part
		if case.apart then
			part = make("Part")
			part.Name = "P"
			part.Position = place(case.apart)
			part.Parent = world
		end
		table.insert(given, set.play(part) or "")
		most = math.max(most, busy())
		go(now + case.every)
	end
	if case.stop then
		set.stop()
	else
		go(now + 100)
	end
	local rig = services.SoundService.children[1]
	return { given = given, heard = heard, warned = warned, problems = problems, most = most, left = busy(), players = if rig then #rig.children else 0 }
end

local out = {}
for name, case in cases do
	local ok, result = pcall(run, case)
	out[name] = if ok then result else { failed = tostring(result) }
end
print(serde.encode("json", out))
