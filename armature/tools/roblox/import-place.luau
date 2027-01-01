-- A throwaway place full of other people's animations, for the proof of "Import from Roblox…": lune run tools/roblox/import-place.luau <files.json> <place.rbxl>
-- files.json: a list of .rbxm and .rbxmx. They are read by lune (rbx-dom), not by Armature's own reader, so the two are measured against each other. tools/roblox/import.mjs does the rest.
local fs, process, serde, roblox = require("@lune/fs"), require("@lune/process"), require("@lune/serde"), require("@lune/roblox")
local files, to = serde.decode("json", fs.readFile(process.args[1])), process.args[2]
local game = roblox.Instance.new("DataModel")
local proof = roblox.Instance.new("Folder")
proof.Name = "ImportProof"
local n = 0
for i, file in files do
	local folder = roblox.Instance.new("Folder")
	folder.Name = `F{i}`
	for _, one in roblox.deserializeModel(fs.readFile(file)) do
		for _, d in { one, table.unpack(one:GetDescendants()) } do
			if d.ClassName == "KeyframeSequence" or d.ClassName == "CurveAnimation" then
				d.Parent = folder
				n += 1
			end
		end
	end
	folder.Parent = proof
end
local id = roblox.Instance.new("Animation")
id.Name = "By Id"
id.AnimationId = "rbxassetid://507771019"
id.Parent = proof
proof.Parent = game:GetService("ServerStorage")
game:GetService("Workspace")
fs.writeFile(to, roblox.serializePlace(game))
print(n, "animations in", to)
