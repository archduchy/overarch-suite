-- Runs a dump under Lune with a real place file instead of Studio.
--   lune run places_standin.luau <place file> <dump.luau> <out folder> [zstd|none]
local fs, roblox, serde, process = require("@lune/fs"), require("@lune/roblox"), require("@lune/serde"), require("@lune/process")
local luau, task = require("@lune/luau"), require("@lune/task")
local real = roblox.deserializePlace(fs.readFile(process.args[1]))
local none = { GetChildren = function() return {} end, GetAttributes = function() return {} end }
local services = {
	HttpService = { ClassName = "HttpService", HttpEnabled = true, GetChildren = none.GetChildren, GetAttributes = none.GetAttributes, JSONEncode = function(_, v) return serde.encode("json", v) end },
	EncodingService = {
		CompressBuffer = function(_, b)
			assert(process.args[4] ~= "none", "no packing here")
			return buffer.fromstring(serde.compress("zstd", buffer.tostring(b)))
		end,
	},
	RunService = { IsRunning = function() return false end },
}
-- Lune has no base64 of its own
local ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
services.EncodingService.Base64Encode = function(_, b)
	local out, n = {}, buffer.len(b)
	for i = 0, n - 1, 3 do
		local x = buffer.readu8(b, i) * 65536 + (if i + 1 < n then buffer.readu8(b, i + 1) else 0) * 256 + (if i + 2 < n then buffer.readu8(b, i + 2) else 0)
		local c = function(s) local k = bit32.band(bit32.rshift(x, s), 63) + 1 return string.sub(ABC, k, k) end
		table.insert(out, c(18) .. c(12) .. (if i + 1 < n then c(6) else "=") .. (if i + 2 < n then c(0) else "="))
	end
	return buffer.fromstring(table.concat(out))
end
local game = { PlaceId = tonumber(process.args[5] or "100002"), PlaceVersion = 7, GetService = function(_, name) return services[name] or real:GetService(name) end }
local source = fs.readFile(process.args[2])
local n, piece, shared = 1, 1, {}
repeat
	local code = string.gsub(source, "local PIECE = 1", "local PIECE = " .. piece, 1)
	local run = luau.load(code, { debugName = "dump", environment = { game = game, workspace = real:GetService("Workspace"), task = task, typeof = typeof, buffer = buffer, bit32 = bit32, _G = shared,
		Enum = { CompressionAlgorithm = { Zstd = 1 } } } })
	local said = run()
	fs.writeFile(process.args[3] .. "/piece-" .. piece .. ".txt", said)
	local of = string.match(said, "^PLACES1 %a+ %d+ %d+/(%d+)")
	if not of then
		print(string.sub(said, 1, 200))
		process.exit(1)
	end
	n = tonumber(of) :: number
	piece += 1
until piece > n
print(n .. " pieces")
