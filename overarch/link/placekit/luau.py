"""The Luau a session runs in Studio for the places tools. Everything here is text: nothing in this file talks to Studio.

A piece of a dump is one line: PLACES1 <list|texts> <place id> <piece>/<pieces> <crc32 of the packed data> <z|b> <base64>.
z: packed with zstd first; b: only base64, because Studio could not pack it."""
from __future__ import annotations

import json

PIECE_SIZE = 90_000     # execute_luau cuts an answer at about 100,000 characters
SERVICES = ("Workspace", "ReplicatedStorage", "ReplicatedFirst", "ServerScriptService", "ServerStorage", "StarterPlayer", "StarterGui", "StarterPack", "Lighting", "SoundService",
            "MaterialService", "TextChatService", "Teams", "Chat", "VoiceChatService", "Players", "HttpService", "TestService")
# The settings a script can read. What only the file holds (Technology, MaterialService's names ...) is compared between files only.
SETTINGS = {
    "Workspace": "AirDensity AirTurbulenceIntensity AllowThirdPartySales ClientAnimatorThrottling FallenPartsDestroyHeight GlobalWind Gravity ModelStreamingMode PrimalPhysicsSolver Retargeting "
                 "SignalBehavior StreamOutBehavior StreamingEnabled StreamingIntegrityMode StreamingMinRadius StreamingTargetRadius",
    "Terrain": "WaterColor WaterReflectance WaterTransparency WaterWaveSize WaterWaveSpeed",
    "Lighting": "Ambient Brightness ClockTime ColorShift_Bottom ColorShift_Top EnvironmentDiffuseScale EnvironmentSpecularScale ExposureCompensation FogColor FogEnd FogStart GeographicLatitude "
                "GlobalShadows LightingStyle OutdoorAmbient PrioritizeLightingQuality ShadowSoftness",
    "Atmosphere": "Color Decay Density Glare Haze Offset",
    "Sky": "CelestialBodiesShown MoonAngularSize MoonTextureId SkyboxBk SkyboxDn SkyboxFt SkyboxLf SkyboxRt SkyboxUp StarCount SunAngularSize SunTextureId",
    "Clouds": "Color Cover Density Enabled",
    "BloomEffect": "Enabled Intensity Size Threshold",
    "BlurEffect": "Enabled Size",
    "ColorCorrectionEffect": "Brightness Contrast Enabled Saturation TintColor",
    "ColorGradingEffect": "Enabled TonemapperPreset",
    "DepthOfFieldEffect": "Enabled FarIntensity FocusDistance InFocusRadius NearIntensity",
    "SunRaysEffect": "Enabled Intensity Spread",
    "SoundService": "AmbientReverb CharacterSoundsUseNewApi DefaultListenerLocation DistanceFactor DopplerScale RespectFilteringEnabled RolloffScale",
    "SoundGroup": "Volume",
    "StarterPlayer": "AllowCustomAnimations AutoJumpEnabled CameraMaxZoomDistance CameraMinZoomDistance CameraMode CharacterJumpHeight CharacterJumpPower CharacterMaxSlopeAngle "
                     "CharacterUseJumpPower CharacterWalkSpeed DevCameraOcclusionMode DevComputerCameraMovementMode DevComputerMovementMode DevTouchCameraMovementMode DevTouchMovementMode "
                     "EnableMouseLockOption HealthDisplayDistance LoadCharacterAppearance NameDisplayDistance UserEmotesEnabled",
    "StarterGui": "ScreenOrientation ShowDevelopmentGui",
    "TextChatService": "ChatVersion CreateDefaultCommands CreateDefaultTextChannels",
    "ChatWindowConfiguration": "BackgroundColor3 BackgroundTransparency Enabled FontFace HeightScale HorizontalAlignment TextColor3 TextSize TextStrokeColor3 TextStrokeTransparency "
                               "VerticalAlignment WidthScale",
    "ChatInputBarConfiguration": "AutocompleteEnabled BackgroundColor3 BackgroundTransparency Enabled FontFace KeyboardKeyCode PlaceholderColor3 TextColor3 TextSize TextStrokeColor3 "
                                 "TextStrokeTransparency",
    "BubbleChatConfiguration": "AdorneeName BackgroundColor3 BackgroundTransparency BubbleDuration BubblesSpacing Enabled FontFace LocalPlayerStudsOffset MaxBubbles MaxDistance MinimizeDistance "
                               "TailVisible TextColor3 TextSize VerticalStudsOffset",
    "Team": "AutoAssignable TeamColor",
    "Players": "BubbleChat CharacterAutoLoads ClassicChat RespawnTime",
    "HttpService": "HttpEnabled",
    "VoiceChatService": "DefaultDistanceAttenuation EnableDefaultVoice UseAudioApi",
}


def literal(s: str | bytes) -> str:
    """A Luau text in quotes, whatever bytes it holds."""
    raw = s.encode("utf-8") if isinstance(s, str) else s
    out = []
    for c in raw:
        out.append({34: '\\"', 92: "\\\\", 10: "\\n", 13: "\\r", 9: "\\t"}.get(c) or (chr(c) if 32 <= c < 127 else f"\\{c:03d}"))
    return '"' + "".join(out) + '"'


# The sums are the ones of Python's zlib: crc32 and adler32.
SUMS = '''local CRC = table.create(256)
for i = 0, 255 do
	local c = i
	for _ = 1, 8 do
		c = if bit32.band(c, 1) == 1 then bit32.bxor(0xEDB88320, bit32.rshift(c, 1)) else bit32.rshift(c, 1)
	end
	CRC[i + 1] = c
end
local function sums(s: string): (number, number)
	local bytes, n = buffer.fromstring(s), #s
	local crc, a, b = 0xFFFFFFFF, 1, 0
	for from = 0, n - 1, 4096 do
		for i = from, math.min(from + 4096, n) - 1 do
			local x = buffer.readu8(bytes, i)
			crc = bit32.bxor(CRC[bit32.band(bit32.bxor(crc, x), 255) + 1], bit32.rshift(crc, 8))
			a += x
			b += a
		end
		a %= 65521
		b %= 65521
	end
	return bit32.bnot(crc), b * 65536 + a
end
'''

WALK = '''local clock = os.clock()
local function rest()
	if os.clock() - clock > 0.3 then
		task.wait()
		clock = os.clock()
	end
end
local ESCAPE = { ["%"] = "%25", ["/"] = "%2F", ["#"] = "%23" }
local function children(parent: Instance, path: string): { { any } }
	local seen, out = {}, {}
	for _, child in parent:GetChildren() do
		if child.Archivable then
			local name = child.Name
			seen[name] = (seen[name] or 0) + 1
			local own = string.gsub(name, "[%%/#]", ESCAPE) .. (if seen[name] > 1 then "#" .. seen[name] else "")
			table.insert(out, { child, path .. "/" .. own })
		end
	end
	return out
end
'''

DUMP = '''-- Reads only: %(about)s
-- Run it once for each piece: change PIECE, leave the rest. Save every answer as it is.
local PIECE = 1
local SIZE = %(size)d
local STAMP = %(stamp)s -- the list these numbers belong to
local WANTED = %(wanted)s -- numbers in that list
local SERVICES = %(services)s
local SETTINGS = %(settings)s

%(sums)s
%(walk)s
local Http, Encoding = game:GetService("HttpService"), game:GetService("EncodingService")

local function number(v: number): string
	return if v == v and math.abs(v) < 1e15 and v %% 1 == 0 then string.format("%%d", v) else string.format("%%.5g", v)
end
local function value(v: any): string?
	local kind = typeof(v)
	if kind == "string" then
		return v
	elseif kind == "boolean" then
		return tostring(v)
	elseif kind == "number" then
		return number(v)
	elseif kind == "EnumItem" then
		return tostring(v.Value)
	elseif kind == "Color3" then
		return number(v.R) .. ", " .. number(v.G) .. ", " .. number(v.B)
	elseif kind == "Vector3" then
		return number(v.X) .. ", " .. number(v.Y) .. ", " .. number(v.Z)
	elseif kind == "Vector2" then
		return number(v.X) .. ", " .. number(v.Y)
	elseif kind == "NumberRange" then
		return number(v.Min) .. ", " .. number(v.Max)
	elseif kind == "UDim2" then
		return table.concat({ number(v.X.Scale), number(v.X.Offset), number(v.Y.Scale), number(v.Y.Offset) }, ", ")
	elseif kind == "UDim" then
		return number(v.Scale) .. ", " .. number(v.Offset)
	elseif kind == "BrickColor" then
		return tostring(v.Number)
	elseif kind == "Content" then
		return v.Uri or ""
	elseif kind == "Font" then
		return v.Family .. ", " .. v.Weight.Value .. ", " .. v.Style.Name
	end
	return nil
end

local KEY = STAMP .. " " .. (WANTED or "list")
local function piece(made: any): string
	local pieces = math.ceil(#made.all / SIZE)
	if PIECE >= pieces then
		_G.PlacesDump = nil
	end
	if PIECE > pieces then
		return "PLACES1 none: there are only " .. pieces .. " pieces."
	end
	return string.format("PLACES1 %%s %%d %%d/%%d %%08x %%s ", if WANTED then "texts" else "list", game.PlaceId, PIECE, pieces, made.crc, made.how)
		.. string.sub(made.all, (PIECE - 1) * SIZE + 1, PIECE * SIZE)
end
local before = _G.PlacesDump -- made for the piece before this one, so all pieces are of one moment
if PIECE > 1 and before and before.key == KEY then
	return piece(before)
end

local rows, sources, settings, unread = {}, {}, {}, {}
local function keep(one: Instance, path: string)
	local got = {}
	for name in string.gmatch(SETTINGS[one.ClassName] or "", "%%S+") do
		local ok, v = pcall(function()
			return (one :: any)[name]
		end)
		local text = if ok then value(v) else nil
		if text then
			got[name] = text
		else
			table.insert(unread, path .. "." .. name)
		end
	end
	for name, v in one:GetAttributes() do
		local text = value(v)
		if text then
			got["@" .. name] = text
		else
			table.insert(unread, path .. ".@" .. name)
		end
	end
	table.insert(settings, { path, one.ClassName, got })
end
local DEEP = { Lighting = true, SoundService = true, MaterialService = true, StarterPlayer = true, TextChatService = true, Teams = true, VoiceChatService = true, Chat = true }
local function walk(parent: Instance, path: string, deep: boolean)
	rest()
	for _, pair in children(parent, path) do
		local child, way = pair[1], pair[2]
		if child:IsA("LuaSourceContainer") then
			local source = (child :: any).Source
			local crc, adler = sums(source)
			local script = child:IsA("BaseScript")
			table.insert(sources, source)
			table.insert(rows, { way, child.ClassName, if script then not (child :: any).Disabled else true, if script then (child :: any).RunContext.Name else "Legacy", #source, crc, adler })
		elseif deep or (child.ClassName == "Terrain" and parent == workspace) then
			keep(child, way)
		end
		walk(child, way, deep)
	end
end
for _, name in SERVICES do
	local found, service = pcall(function()
		return game:GetService(name)
	end)
	if found then
		keep(service, name)
		walk(service, name, DEEP[name] == true)
	else
		table.insert(unread, name)
	end
end

local id = {}
for i, row in rows do
	id[i] = row[1] .. " " .. row[6] .. " " .. row[7]
end
local stamp = string.format("%%08x", (sums(table.concat(id, "\\n"))))
local data
if WANTED then
	if stamp ~= STAMP then
		return "PLACES1 changed: a script was changed since the list was made. Make the list again."
	end
	local parts = {}
	for from, to in string.gmatch(WANTED, "(%%d+)%%-(%%d+)") do
		for i = tonumber(from) :: number, tonumber(to) :: number do
			table.insert(parts, i .. " " .. #sources[i] .. "\\n" .. sources[i])
		end
	end
	data = table.concat(parts)
else
	data = Http:JSONEncode({
		stamp = stamp,
		version = game.PlaceVersion,
		running = game:GetService("RunService"):IsRunning(),
		rows = rows,
		settings = settings,
		unread = unread,
	})
end
local packed, how = buffer.fromstring(data), "b"
local could, zipped = pcall(function()
	return Encoding:CompressBuffer(packed, Enum.CompressionAlgorithm.Zstd)
end)
if could then
	packed, how = zipped, "z"
end
local crc = sums(buffer.tostring(packed))
_G.PlacesDump = { key = KEY, all = buffer.tostring(Encoding:Base64Encode(packed)), crc = crc, how = how }
return piece(_G.PlacesDump)
'''


def dump(stamp: str | None = None, wanted: str | None = None) -> str:
    """The list of a place's scripts and settings, or with `wanted` ("1-20 25-25") the texts of these numbers of the list."""
    return DUMP % {
        "about": "the texts of the scripts that no copy has yet." if wanted else "every script with its length and checksums, and the settings of the services.",
        "size": PIECE_SIZE, "stamp": literal(stamp or ""), "wanted": literal(wanted) if wanted else "nil :: string?", "sums": SUMS, "walk": WALK,
        "services": "{ " + ", ".join(literal(s) for s in SERVICES) + " }",
        "settings": "{\n" + "".join(f"\t{k} = {literal(v)},\n" for k, v in SETTINGS.items()) + "}"}


# ---- the way back ------------------------------------------------------------------------------------------------------------
BACK = '''-- Puts %(n)d script%(s)s of %(where)s back to how %(copy)s has %(them)s.
-- First run it as it is: it only checks and says what it would do. Then set WRITE to true and run it again.
-- A script that is not exactly what %(now)s says is left alone.
-- Ctrl+Z in Studio takes away only scripts that were made again, never the texts: the way back for those is the copy %(now)s.
local WRITE = false
local PLACE = %(place)d

%(sums)s
%(walk)s
-- path, class, length and crc32 now, length and crc32 after, { { from, how many bytes go, what comes instead } }
local CHANGES = {
%(changes)s}
-- path, class, enabled, run context, text: scripts that are gone now
local MISSING = {
%(missing)s}

if game.PlaceId ~= PLACE then
	return "Nothing changed: this is place " .. game.PlaceId .. ", not " .. PLACE .. "."
end
if game:GetService("RunService"):IsRunning() then
	return "Nothing changed: a playtest is running."
end
local Editor, History = game:GetService("ScriptEditorService"), game:GetService("ChangeHistoryService")
local function find(path: string): Instance?
	local at: Instance?, way = nil, nil
	for own in string.gmatch(path, "[^/]+") do
		if not at then
			local ok, service = pcall(function()
				return game:GetService(own)
			end)
			at, way = if ok then service else nil, own
		else
			way ..= "/" .. own
			local hit = nil
			for _, pair in children(at, string.sub(way, 1, #way - #own - 1)) do
				if pair[2] == way then
					hit = pair[1]
				end
			end
			at = hit
		end
		if not at then
			return nil
		end
	end
	return at
end
local function is(s: string, length: number, crc: number): boolean
	return #s == length and (sums(s)) == crc
end
local function after(old: string, row: { any }): string?
	if not is(old, row[3], row[4]) then
		return nil
	end
	local out, at = {}, 1
	for _, cut in row[7] do
		table.insert(out, string.sub(old, at, cut[1] - 1))
		table.insert(out, cut[3])
		at = cut[1] + cut[2]
	end
	table.insert(out, string.sub(old, at))
	local new = table.concat(out)
	return if is(new, row[5], row[6]) then new else nil
end

local said, ready, make = {}, {}, {}
for _, row in CHANGES do
	rest()
	local one = find(row[1])
	if not one then
		table.insert(said, "LEFT ALONE, not there: " .. row[1])
	elseif one.ClassName ~= row[2] then
		table.insert(said, "LEFT ALONE, it is a " .. one.ClassName .. " now: " .. row[1])
	elseif is((one :: any).Source, row[5], row[6]) then
		table.insert(said, "is back already: " .. row[1])
	elseif not after((one :: any).Source, row) then
		table.insert(said, "LEFT ALONE, somebody changed it since the copy: " .. row[1])
	else
		table.insert(ready, { one, row })
	end
end
for _, row in MISSING do
	local up, name = string.match(row[1], "^(.*)/([^/]+)$")
	local parent = if up then find(up) else nil
	if not parent then
		table.insert(said, "LEFT ALONE, its parent is not there: " .. row[1])
	elseif find(row[1]) then
		table.insert(said, "LEFT ALONE, something with that name is there: " .. row[1])
	else
		table.insert(make, { parent, name, row })
	end
end
if not WRITE then
	for _, x in ready do
		table.insert(said, "would be put back: " .. x[2][1])
	end
	for _, x in make do
		table.insert(said, "would be made again: " .. x[3][1])
	end
	table.insert(said, "Nothing changed yet. Set WRITE to true to do it.")
	return table.concat(said, "\\n")
end
if #ready + #make == 0 then
	table.insert(said, "Nothing changed.")
	return table.concat(said, "\\n")
end
local recording = History:TryBeginRecording("Scripts back to a copy") -- nil inside execute_luau, which records the whole call itself
for _, x in ready do
	local one, row, new = x[1], x[2], nil
	local ok, why = pcall(function()
		Editor:UpdateSourceAsync(one, function(old: string): string?
			new = after(old, row)
			return new
		end)
	end)
	if not ok then
		table.insert(said, "FAILED: " .. row[1] .. ": " .. tostring(why))
	elseif not new or not is(one.Source, row[5], row[6]) then
		table.insert(said, "FAILED, its text is not what it should be: " .. row[1])
	else
		table.insert(said, "put back: " .. row[1])
	end
end
for _, x in make do
	local row, one = x[3], nil :: any
	local ok, why = pcall(function()
		one = Instance.new(row[2])
		one.Name = string.gsub(string.gsub(x[2], "#%%d+$", ""), "%%%%(%%x%%x)", function(h)
			return string.char(tonumber(h, 16) :: number)
		end)
		if one:IsA("BaseScript") then
			one.Enabled = row[3]
			one.RunContext = (Enum.RunContext :: any)[row[4]]
		end
		local long = #row[5] >= 200000 -- Source takes no longer text, the editor does
		if not long then
			one.Source = row[5]
		end
		one.Parent = x[1]
		if long then
			Editor:UpdateSourceAsync(one, function(): string?
				return row[5]
			end)
		end
		if one.Source ~= row[5] then
			error("its text is not what it should be", 0)
		end
	end)
	if not ok and one then
		one:Destroy()
	end
	table.insert(said, if ok then "made again: " .. row[1] else "FAILED: " .. row[1] .. ": " .. tostring(why))
end
if recording then
	History:FinishRecording(recording, Enum.FinishRecordingOperation.Commit)
end
return table.concat(said, "\\n")
'''


def back(place: int, where: str, copy: str, now: str, changes: list, missing: list) -> str:
    n = len(changes) + len(missing)
    row = lambda path, cls, a, b, c, d, cuts: "\t{ %s, %s, %d, %d, %d, %d, {%s} },\n" % (  # noqa: E731
        literal(path), literal(cls), a, b, c, d, ", ".join("{ %d, %d, %s }" % (at, cut, literal(new)) for at, cut, new in cuts))
    return BACK % {"n": n, "s": "" if n == 1 else "s", "them": "it" if n == 1 else "them", "where": where, "copy": copy, "now": now, "place": place, "sums": SUMS, "walk": WALK,
                   "changes": "".join(row(*c) for c in changes),
                   "missing": "".join("\t{ %s, %s, %s, %s, %s },\n" % (literal(p), literal(c), "true" if on else "false", literal(ctx), literal(src)) for p, c, on, ctx, src in missing)}


# ---- cameras ------------------------------------------------------------------------------------------------------------------
BOARDS = '''-- Puts a small black and white code low in front of each camera, so every picture shows which camera took it.
-- Not saved with the place (Archivable is false). Run the end script after the last picture.
local CAMERAS = { -- number, position, looks at, field of view, code (1 is white)
%(cameras)s}
%(hold)s
local old = workspace:FindFirstChild("PlacesShotCodes")
if old then
	old:Destroy()
end
local folder = Instance.new("Folder")
folder.Name = "PlacesShotCodes"
folder.Archivable = false
for _, c in CAMERAS do
	local at = CFrame.lookAt(c[2], c[3])
	local high = 2 * math.tan(math.rad((c[4] or workspace.CurrentCamera.FieldOfView) / 2)) -- what the camera sees in height, 1 stud away
	local board = Instance.new("Part")
	board.Name = "Code" .. c[1]
	board.Anchored, board.CanCollide, board.CanQuery, board.CanTouch, board.CastShadow = true, false, false, false, false
	board.Transparency = 1
	board.Size = Vector3.new(0.48, 0.09, 0.001) * high
	board.CFrame = at * CFrame.new(0, -0.43 * high, -1) * CFrame.Angles(0, math.pi, 0)
	local gui = Instance.new("SurfaceGui")
	gui.Face = Enum.NormalId.Front
	gui.AlwaysOnTop, gui.LightInfluence = false, 0 -- screen_capture leaves out what is always on top
	gui.SizingMode, gui.CanvasSize = Enum.SurfaceGuiSizingMode.FixedSize, Vector2.new(480, 90)
	local ground = Instance.new("Frame")
	ground.Size, ground.BorderSizePixel, ground.BackgroundColor3 = UDim2.fromScale(1, 1), 0, Color3.new()
	ground.Parent = gui
	for i = 1, #c[5] do
		if string.sub(c[5], i, i) == "1" then
			local cell = Instance.new("Frame")
			cell.Size, cell.BorderSizePixel, cell.BackgroundColor3 = UDim2.fromOffset(30, 30), 0, Color3.new(1, 1, 1)
			cell.Position = UDim2.fromOffset(30 + (i - 1) %% 14 * 30, 15 + (i - 1) // 14 * 30)
			cell.Parent = ground
		end
	end
	gui.Parent = board
	board.Parent = folder
end
folder.Parent = workspace
return %(done)s
'''
HOLD = '''local CAMERA = 1 -- change this for each picture
local Run = game:GetService("RunService")
pcall(Run.UnbindFromRenderStep, Run, "PlacesShot")
local now = nil
for _, c in CAMERAS do
	now = if c[1] == CAMERA then c else now
end
if not now then
	return "There is no camera " .. CAMERA .. "."
end
Run:BindToRenderStep("PlacesShot", Enum.RenderPriority.Camera.Value + 2, function()
	local cam = workspace.CurrentCamera
	cam.CameraType = Enum.CameraType.Scriptable
	cam.FieldOfView = now[4] or 70
	cam.CFrame = CFrame.lookAt(now[2], now[3])
end)
'''
END = '''-- Takes the codes away again%(more)s.
%(hold)slocal folder = workspace:FindFirstChild("PlacesShotCodes")
if folder then
	folder:Destroy()
end
return "gone"
'''
END_PLAY = '''local Run = game:GetService("RunService")
pcall(Run.UnbindFromRenderStep, Run, "PlacesShot")
task.delay(0.5, function() -- later, because the tool puts back the camera type it saw when the call began
	workspace.CurrentCamera.CameraType = Enum.CameraType.Custom
	workspace.CurrentCamera.FieldOfView = 70
end)
'''


def boards(cameras: list[dict], play: bool) -> str:
    """cameras: {"n", "at": [x, y, z], "look": [x, y, z], "fov"?, "code": "0101..."}"""
    v = lambda p: "Vector3.new(%s)" % ", ".join(f"{x:g}" for x in p)  # noqa: E731
    rows = "".join('\t{ %d, %s, %s, %s, "%s" },\n' % (c["n"], v(c["at"]), v(c["look"]), f"{c['fov']:g}" if c.get("fov") else "false", c["code"]) for c in cameras)
    return BOARDS % {"cameras": rows, "hold": HOLD if play else "", "done": '"camera " .. CAMERA .. " is held"' if play else '"the codes are there, field of view " .. workspace.CurrentCamera.FieldOfView'}


def boards_end(play: bool) -> str:
    return END % {"more": " and lets the camera go" if play else "", "hold": END_PLAY if play else ""}


# ---- a scripted match ----------------------------------------------------------------------------------------------------------
MATCH = '''-- %(about)s
local RUN, CALL, SIDE = %(run)s, %(call)d, %(side)s
local Players, Http = game:GetService("Players"), game:GetService("HttpService")
local player = Players.LocalPlayer or Players:GetPlayers()[1]
local character = player and player.Character
local human = character and character:FindFirstChildOfClass("Humanoid")
local root = human and human.RootPart
local lines = {}
local function say(row: { [string]: any })
	table.insert(lines, "MATCH1 " .. RUN .. " " .. CALL .. " " .. Http:JSONEncode(row))
end
local function plain(v: any): any
	return if type(v) == "number" and v ~= v then "not a number" elseif type(v) == "number" or type(v) == "boolean" then v else tostring(v)
end
local function try(f: () -> any): (boolean, any)
	local ok, v = pcall(f)
	return ok, if ok then v else tostring(v)
end
%(body)sreturn table.concat(lines, "\\n")
'''
RECORD = '''local old = _G.PlacesMatch
if old then
	old.on = false
end
local rec = { run = RUN, on = true, began = os.clock(), seen = {}, log = {}, kinds = 0, lost = 0 }
_G.PlacesMatch = rec
rec.link = game:GetService("LogService").MessageOut:Connect(function(message, kind)
	if not rec.on then
		rec.link:Disconnect()
	elseif kind == Enum.MessageType.MessageError or kind == Enum.MessageType.MessageWarning then
		local key = kind.Name .. string.sub(message, 1, 400)
		local had = rec.log[key]
		if had then
			had.n += 1
		elseif rec.kinds < 200 then
			rec.kinds += 1
			rec.log[key] = { kind = if kind == Enum.MessageType.MessageError then "error" else "warning", text = string.sub(message, 1, 400), n = 1, at = os.clock() - rec.began }
		else
			rec.lost += 1
		end
	end
end)
local function measure(name: string, every: number, f: () -> any)
	rec.seen[name] = {}
	task.spawn(function()
		while rec.on and #rec.seen[name] < 2000 do
			local ok, v = pcall(f)
			table.insert(rec.seen[name], { math.round((os.clock() - rec.began) * 100) / 100, if ok and type(v) == "number" and v == v then v else false })
			task.wait(every)
		end
	end)
end
%(measures)ssay({ kind = "began", side = SIDE, place = game.PlaceId, version = game.PlaceVersion })
'''
COLLECT = '''local rec = _G.PlacesMatch
if rec and rec.run == RUN then
	rec.on = false
	for name, seen in rec.seen do
		say({ kind = "numbers", side = SIDE, name = name, seen = seen })
	end
	for _, row in rec.log do
		say({ kind = "log", side = SIDE, what = row.kind, text = row.text, n = row.n, at = row.at })
	end
	say({ kind = "ended", side = SIDE, seconds = os.clock() - rec.began, lost = rec.lost })
else
	say({ kind = "no record", side = SIDE })
end
'''


def match_call(run: str, call: int, side: str, steps: list[tuple[int, dict]], measures=(), first=False, last=False) -> str:
    """One execute_luau text: the recorder's start, some steps after one another, or the recorder's end."""
    body = []
    if first:
        body.append(RECORD % {"measures": "".join(f"measure({literal(m['name'])}, {m.get('every', 1):g}, function()\n\treturn {m['value']}\nend)\n" for m in measures)})
    for n, s in steps:
        do = s["do"]
        if do == "wait":
            body.append(f"task.wait({s['seconds']:g})\nsay({{ kind = \"step\", step = {n} }})\n")
        elif do == "run":
            body.append(f"do\n\tlocal ok, v = try(function()\n{s['code']}\n\tend)\n\tsay({{ kind = \"step\", step = {n}, ok = ok, said = if ok then nil else v }})\nend\n")
        elif do == "until":
            body.append(f"do\n\tlocal from, ok, v = os.clock(), false, nil\n\trepeat\n\t\tok, v = try(function()\n\t\t\treturn {s['when']}\n\t\tend)\n\t\tif not (ok and v) then\n\t\t\ttask.wait(0.1)\n"
                        f"\t\tend\n\tuntil (ok and v) or os.clock() - from > {s['seconds']:g}\n"
                        f"\tsay({{ kind = \"until\", step = {n}, came = ok and v and true or false, took = os.clock() - from, said = if ok then nil else v }})\nend\n")
        elif do == "check":
            body.append(f"do\n\tlocal ok, v = try(function()\n\t\treturn {s['value']}\n\tend)\n\tsay({{ kind = \"check\", step = {n}, ok = ok, value = plain(v) }})\nend\n")
    if last:
        body.append(COLLECT)
    about = "Begins to write down numbers and errors." if first else "Ends it and gives back what was written down." if last else "Steps " + ", ".join(str(n) for n, _ in steps) + " of the plan."
    return MATCH % {"about": about, "run": literal(run), "call": call, "side": literal(side), "body": "".join(body)}


def ranges(numbers: list[int]) -> str:
    out: list[list[int]] = []
    for n in sorted(numbers):
        if out and out[-1][1] == n - 1:
            out[-1][1] = n
        else:
            out.append([n, n])
    return " ".join(f"{a}-{b}" for a, b in out)


def as_json(x) -> str:
    return json.dumps(x, ensure_ascii=False)
