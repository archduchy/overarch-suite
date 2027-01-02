-- Runs the calls of a match, or the codes in front of the cameras, under Lune with stand-ins instead of Studio.
--   lune run places_match_standin.luau match <folder with call-NN.luau> <place id>       writes answer-NN.txt beside them
--   lune run places_match_standin.luau codes <codes-on.luau or camera-N.luau> <end.luau> prints where each board lies in its picture
local fs, roblox, serde, process = require("@lune/fs"), require("@lune/roblox"), require("@lune/serde"), require("@lune/process")
local luau, task = require("@lune/luau"), require("@lune/task")

if process.args[1] == "codes" then
	local place = roblox.Instance.new("DataModel")
	local workspace = place:GetService("Workspace")
	local camera = roblox.Instance.new("Camera")
	camera.FieldOfView = 60
	camera.Parent = workspace
	workspace.CurrentCamera = camera
	local bound, unbound = nil, 0
	local run = { BindToRenderStep = function(_, _, _, f) bound = f end, UnbindFromRenderStep = function() unbound += 1 end }
	local game = { GetService = function(_, name) return if name == "RunService" then run else place:GetService(name) end }
	local Enum = setmetatable({ RenderPriority = { Camera = { Value = 200 } } }, { __index = roblox.Enum })
	local env = { game = game, workspace = workspace, Enum = Enum, Instance = roblox.Instance, Vector3 = roblox.Vector3, Vector2 = roblox.Vector2,
		CFrame = roblox.CFrame, Color3 = roblox.Color3, UDim2 = roblox.UDim2, task = { delay = function(_, f) f() end } }
	local function go(file)
		return luau.load(fs.readFile(file), { debugName = file, environment = env })()
	end
	local said, out = go(process.args[2]), {}
	if bound then
		bound()
	end
	local folder = workspace:FindFirstChild("PlacesShotCodes")
	for _, board in folder:GetChildren() do
		local cells = {}
		for _, cell in board:FindFirstChildOfClass("SurfaceGui"):FindFirstChildOfClass("Frame"):GetChildren() do
			table.insert(cells, { cell.Position.X.Offset, cell.Position.Y.Offset })
		end
		local at, size = board.CFrame, board.Size
		local corners = {}
		for _, x in { -0.5, 0.5 } do -- on the front face, as somebody in front of it sees left and right
			local p = at * roblox.CFrame.new(-x * size.X, 0.5 * size.Y, -0.5 * size.Z)
			local q = at * roblox.CFrame.new(-x * size.X, -0.5 * size.Y, -0.5 * size.Z)
			table.insert(corners, { p.X, p.Y, p.Z })
			table.insert(corners, { q.X, q.Y, q.Z })
		end
		local look = at.LookVector
		table.insert(out, { name = board.Name, corners = corners, cells = cells, faces = { look.X, look.Y, look.Z } })
	end
	local held = { camera.CFrame.X, camera.CFrame.Y, camera.CFrame.Z, camera.FieldOfView }
	local kept = folder.Archivable
	go(process.args[3])
	print(serde.encode("json", { said = said, boards = out, held = held, archivable = kept, gone = workspace:FindFirstChild("PlacesShotCodes") == nil, unbound = unbound, fov = camera.FieldOfView }))
	return
end

local folder = process.args[2]
local kinds = { MessageError = { Name = "MessageError" }, MessageWarning = { Name = "MessageWarning" }, MessageOutput = { Name = "MessageOutput" } }
local function side(client: boolean)
	local listeners = {}
	local function send(kind, message)
		for f in table.clone(listeners) do
			f(message, kind)
		end
	end
	local human = { WalkSpeed = 16, Health = 100, RootPart = { Position = { X = 1 } } }
	local character = { FindFirstChildOfClass = function() return human end }
	local player = { Character = character }
	local services = {
		Players = { LocalPlayer = if client then player else nil, GetPlayers = function() return { player } end, MaxPlayers = 12 },
		HttpService = { JSONEncode = function(_, v) return serde.encode("json", v) end },
		LogService = { MessageOut = { Connect = function(_, f)
			listeners[f] = true
			return { Disconnect = function() listeners[f] = nil end }
		end } },
	}
	local workspace = { Name = "Workspace", FindFirstChild = function(_, name) return if name == "Barn" then {} else nil end }
	return { game = { PlaceId = tonumber(process.args[3]), PlaceVersion = 12, GetService = function(_, n) return services[n] end }, workspace = workspace,
		Enum = { MessageType = kinds }, _G = {}, task = task, os = os, warn = function(m) send(kinds.MessageWarning, m) end,
		fail = function(m) send(kinds.MessageError, m) end, print = function() end }
end
local sides = { server = side(false), client = side(true) }
for _, name in fs.readDir(folder) do
	local n = string.match(name, "^call%-(%d+)%.luau$")
	if n then
		local source = fs.readFile(folder .. "/" .. name)
		local which = string.match(source, 'local RUN, CALL, SIDE = "%x+", %d+, "(%a+)"')
		fs.writeFile(folder .. "/answer-" .. n .. ".txt", luau.load(source, { debugName = name, environment = sides[which] })())
	end
end
